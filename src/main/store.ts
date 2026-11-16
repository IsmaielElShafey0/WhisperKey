import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  DEFAULT_SETTINGS,
  EMPTY_STATS,
  type Settings,
  type TranscriptEntry,
  type UsageStats
} from '../core/types'
import { mergeSettings, migrateSettings } from '../core/settings'
import { countWords } from '../core/text'
export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}
interface Persisted {
  settings: Settings
  history: TranscriptEntry[]
  stats: UsageStats
  window?: WindowBounds
}
const MAX_HISTORY = 500
const STATS_DAYS = 60
/** Local calendar day, so "today" means the person's today. */
export function dayKey(at: number): string {
  const d = new Date(at)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}
function validEntry(e: TranscriptEntry): boolean {
  return !!e && typeof e.text === 'string' && typeof e.id === 'string' && Number.isFinite(e.at)
}
function readStats(raw: unknown): UsageStats {
  const s = (raw ?? {}) as Partial<UsageStats>
  const number = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0
  const days: Record<string, number> = {}
  if (s.days && typeof s.days === 'object')
    for (const [key, value] of Object.entries(s.days))
      if (/^\d{4}-\d{2}-\d{2}$/.test(key)) days[key] = number(value)
  return {
    words: number(s.words),
    sessions: number(s.sessions),
    seconds: number(s.seconds),
    days,
    since: number(s.since)
  }
}
function readBounds(raw: unknown): WindowBounds | undefined {
  const b = raw as Partial<WindowBounds> | undefined
  const values = [b?.x, b?.y, b?.width, b?.height]
  if (!b || !values.every((v) => typeof v === 'number' && Number.isFinite(v))) return undefined
  return { x: b.x!, y: b.y!, width: b.width!, height: b.height! }
}
export class Store {
  private file = join(app.getPath('userData'), 'whisperkey.json')
  private data: Persisted = {
    settings: { ...DEFAULT_SETTINGS },
    history: [],
    stats: { ...EMPTY_STATS, days: {} }
  }
  private encryptedKey = ''
  private locked = false
  /** Entries already counted, so re-delivering a held result is not counted twice. */
  private counted = new Set<string>()
  warning = ''
  constructor() {
    if (!existsSync(this.file)) return
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'))
      this.encryptedKey = typeof parsed.encryptedApiKey === 'string' ? parsed.encryptedApiKey : ''
      let apiKey = typeof parsed.settings?.apiKey === 'string' ? parsed.settings.apiKey : ''
      if (this.encryptedKey) {
        try {
          apiKey = safeStorage.decryptString(Buffer.from(this.encryptedKey, 'base64'))
        } catch {
          this.warning = 'The saved key could not be unlocked. Enter your API key again.'
          apiKey = ''
        }
      }
      const history: TranscriptEntry[] = Array.isArray(parsed.history)
        ? parsed.history.filter(validEntry).slice(0, MAX_HISTORY)
        : []
      this.data = {
        settings: migrateSettings({ ...parsed.settings, apiKey }),
        history,
        stats: parsed.stats ? readStats(parsed.stats) : this.statsFrom(history),
        window: readBounds(parsed.window)
      }
      if (
        (apiKey && !this.encryptedKey) ||
        this.history.length !== this.data.history.length ||
        !parsed.stats
      )
        this.write()
    } catch {
      this.locked = true
      this.warning =
        'The settings file could not be loaded. It has been preserved; close the app and repair whisperkey.json before saving.'
    }
  }
  /** Earlier versions kept no totals; start them from the history that exists. */
  private statsFrom(history: TranscriptEntry[]): UsageStats {
    const stats: UsageStats = { ...EMPTY_STATS, days: {}, since: Date.now() }
    for (const entry of history) this.tally(stats, entry)
    return stats
  }
  private tally(stats: UsageStats, entry: TranscriptEntry): void {
    if (entry.purpose?.startsWith('correction')) return
    const words = countWords(entry.text)
    stats.words += words
    stats.sessions += 1
    stats.seconds += Number.isFinite(entry.seconds) ? entry.seconds : 0
    const key = dayKey(entry.at)
    stats.days[key] = (stats.days[key] ?? 0) + words
    if (!stats.since || entry.at < stats.since) stats.since = entry.at
  }
  get settings(): Settings {
    return this.data.settings
  }
  get history(): TranscriptEntry[] {
    const days = this.settings.historyRetentionDays
    return this.data.history.filter((e) => !days || e.at >= Date.now() - days * 86400000)
  }
  get stats(): UsageStats {
    return this.data.stats
  }
  get windowBounds(): WindowBounds | undefined {
    return this.data.window
  }
  update(patch: Partial<Settings>): Settings {
    const old = this.data
    this.data = {
      ...this.data,
      settings: mergeSettings(this.settings, patch),
      history: this.history
    }
    try {
      this.write()
      return this.settings
    } catch (e) {
      this.data = old
      throw e
    }
  }
  /** Count a finished dictation. Totals are kept even while history is paused. */
  recordUsage(entry: TranscriptEntry): UsageStats {
    if (this.counted.has(entry.id)) return this.stats
    this.counted.add(entry.id)
    const old = this.data.stats
    const next: UsageStats = { ...old, days: { ...old.days } }
    this.tally(next, entry)
    const keep = Object.keys(next.days).sort().slice(-STATS_DAYS)
    next.days = Object.fromEntries(keep.map((k) => [k, next.days[k]]))
    this.data.stats = next
    try {
      this.write()
    } catch (e) {
      this.data.stats = old
      throw e
    }
    return this.stats
  }
  addHistory(entry: TranscriptEntry): TranscriptEntry[] {
    if (!this.settings.historyEnabled) return this.history
    const old = this.data.history
    this.data.history = [entry, ...this.history.filter((e) => e.id !== entry.id)].slice(
      0,
      MAX_HISTORY
    )
    try {
      this.write()
    } catch (e) {
      this.data.history = old
      throw e
    }
    return this.history
  }
  /** Put deleted entries back where they were, newest first. */
  restoreHistory(entries: TranscriptEntry[]): TranscriptEntry[] {
    const valid = entries.filter(validEntry)
    if (!valid.length) return this.history
    const old = this.data.history
    const ids = new Set(valid.map((e) => e.id))
    this.data.history = [...this.history.filter((e) => !ids.has(e.id)), ...valid]
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX_HISTORY)
    try {
      this.write()
    } catch (e) {
      this.data.history = old
      throw e
    }
    return this.history
  }
  deleteHistory(id?: string): TranscriptEntry[] {
    const old = this.data.history
    this.data.history = id ? this.history.filter((e) => e.id !== id) : []
    try {
      this.write()
    } catch (e) {
      this.data.history = old
      throw e
    }
    return this.history
  }
  pruneExpired(): boolean {
    if (this.history.length === this.data.history.length) return false
    const old = this.data.history
    this.data.history = this.history
    try {
      this.write()
      return true
    } catch (e) {
      this.data.history = old
      throw e
    }
  }
  /** Remember where the main window was. Best effort: losing it costs nothing. */
  saveWindow(bounds: WindowBounds): void {
    if (this.locked) return
    this.data.window = bounds
    try {
      this.write()
    } catch {}
  }
  private write(): void {
    if (this.locked) throw new Error(this.warning)
    let encrypted = this.encryptedKey
    if (this.settings.apiKey) {
      if (!safeStorage.isEncryptionAvailable())
        throw new Error('Windows could not protect the API key. Settings were not saved.')
      encrypted = safeStorage.encryptString(this.settings.apiKey).toString('base64')
    } else if (!this.warning) encrypted = ''
    const persisted = {
      version: 3,
      settings: { ...this.settings, apiKey: '' },
      encryptedApiKey: encrypted,
      history: this.history,
      stats: this.data.stats,
      ...(this.data.window ? { window: this.data.window } : {})
    }
    mkdirSync(dirname(this.file), { recursive: true })
    const temporary = this.file + '.tmp'
    writeFileSync(temporary, JSON.stringify(persisted, null, 2), 'utf8')
    renameSync(temporary, this.file)
    this.encryptedKey = encrypted
  }
}
