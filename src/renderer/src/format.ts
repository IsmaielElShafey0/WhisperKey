import { languageLabel, modelLabel } from '@core/models'
import { editDistance, normalize, tokenize } from '@core/match'
import type { TranscriptEntry, UsageStats } from '@core/types'

/** Accelerator part as printed on a keycap. */
export function keyLabel(part: string): string {
  if (part === 'Control') return 'Ctrl'
  if (part === 'Super') return 'Win'
  if (part === 'Return') return 'Enter'
  return part
}

/** "Control+Shift+Space" → "Ctrl + Shift + Space", for screen readers and titles. */
export function prettyKeys(accelerator: string): string {
  return accelerator.split('+').map(keyLabel).join(' + ')
}

export function relativeTime(at: number, now = Date.now()): string {
  const seconds = Math.round((now - at) / 1000)
  if (seconds < 45) return 'Just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? 'Yesterday' : `${days} days ago`
}

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' })
const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
const shortDay = new Intl.DateTimeFormat(undefined, { weekday: 'narrow' })

export function clock(at: number): string {
  return time.format(at)
}

function startOfDay(at: number): number {
  const d = new Date(at)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** "Today", "Yesterday", "Monday", or a full date for anything older than a week. */
export function dayHeading(at: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86400000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return weekday.format(at)
  return longDate.format(at)
}

export function groupByDay(
  entries: TranscriptEntry[],
  now = Date.now()
): Array<{ day: string; entries: TranscriptEntry[] }> {
  const groups: Array<{ day: string; entries: TranscriptEntry[] }> = []
  for (const entry of entries) {
    const day = dayHeading(entry.at, now)
    const last = groups[groups.length - 1]
    if (last?.day === day) last.entries.push(entry)
    else groups.push({ day, entries: [entry] })
  }
  return groups
}

export function dayKey(at: number): string {
  const d = new Date(at)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** The last seven days of word counts, oldest first, ending today. */
export function lastWeek(
  stats: UsageStats,
  now = Date.now()
): Array<{ key: string; label: string; words: number; today: boolean }> {
  return Array.from({ length: 7 }, (_, i) => {
    const at = now - (6 - i) * 86400000
    const key = dayKey(at)
    return { key, label: shortDay.format(at), words: stats.days[key] ?? 0, today: i === 6 }
  })
}

export function number(value: number): string {
  return Math.round(value).toLocaleString()
}

/** Speaking time saved against typing at 40 words per minute, in rounded minutes or hours. */
export function timeSaved(stats: UsageStats): string {
  const minutes = Math.max(0, stats.words / 40 - stats.seconds / 60)
  if (minutes < 1) return '<1 min'
  if (minutes < 90) return `${Math.round(minutes)} min`
  return `${(minutes / 60).toFixed(minutes < 600 ? 1 : 0)} h`
}

export function outcomeLabel(entry: TranscriptEntry): string {
  return entry.outcome ?? 'Saved'
}

export function languageName(code?: string): string {
  return !code || code === 'auto' ? '' : languageLabel(code)
}

export function modelName(model?: string): string {
  if (!model) return ''
  if (model === 'whisper-large-v3-turbo') return 'Turbo'
  if (model === 'whisper-large-v3') return 'Large v3'
  return modelLabel(model)
}

type Range = [number, number]

function merge(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  const out: Range[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else out.push([r[0], r[1]])
  }
  return out
}

/**
 * Where `query` appears in `text`. An exact match wins; otherwise every word of
 * the query must be close to a word in the text — a letter or two off, a prefix,
 * or the same Arabic word written with a different alef or teh marbuta — so a
 * typo still finds the transcript. Empty when it does not match.
 */
export function matchRanges(text: string, query: string): Range[] {
  const q = query.trim()
  if (!q) return []
  const lower = text.toLocaleLowerCase(),
    needle = q.toLocaleLowerCase()
  const exact: Range[] = []
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + needle.length))
    exact.push([at, at + needle.length])
  if (exact.length) return exact
  const words = q
    .split(/\s+/u)
    .map(normalize)
    .filter((w) => w.length >= 3)
  if (!words.length) return []
  const tokens = tokenize(text).map((t) => ({ ...t, norm: normalize(t.raw) }))
  const hits: Range[] = []
  for (const word of words) {
    const near = tokens.filter((t) => {
      if (!t.norm) return false
      if (t.norm.startsWith(word)) return true
      const longest = Math.max(t.norm.length, word.length)
      const allowed = longest <= 4 ? 1 : Math.floor(longest * 0.34)
      return Math.abs(t.norm.length - word.length) <= allowed && editDistance(t.norm, word) <= allowed
    })
    if (!near.length) return []
    hits.push(...near.map((t): Range => [t.start, t.end]))
  }
  return merge(hits)
}

/** `text` cut into plain and highlighted parts. */
export function highlight(text: string, query: string): Array<{ text: string; hit: boolean }> {
  const ranges = matchRanges(text, query)
  if (!ranges.length) return [{ text, hit: false }]
  const parts: Array<{ text: string; hit: boolean }> = []
  let at = 0
  for (const [start, end] of ranges) {
    if (start > at) parts.push({ text: text.slice(at, start), hit: false })
    parts.push({ text: text.slice(start, end), hit: true })
    at = end
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false })
  return parts
}
