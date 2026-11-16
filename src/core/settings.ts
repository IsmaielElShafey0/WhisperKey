import { DEFAULT_SETTINGS, type DictionaryRule, type Settings } from './types'
import { AI_MODELS, LANGUAGES, MODELS } from './models'

type Key = keyof Settings

/** Per-field rules. Each returns an error message, or null when the value is acceptable. */
const RULES: Partial<Record<Key, (value: never) => string | null>> = {
  recordingMode: (v: string) =>
    ['hold', 'toggle', 'both'].includes(v) ? null : 'Choose a recording mode.',
  languagePreset: (v: string) =>
    ['auto', 'ar', 'en', 'mixed'].includes(v) ? null : 'Choose a language preset.',
  language: (v: string) =>
    LANGUAGES.some((l) => l.code === v) ? null : 'Choose a supported language.',
  correctionLanguage: (v: string) =>
    v === 'context' || LANGUAGES.some((l) => l.code === v) ? null : 'Choose a correction language.',
  model: (v: string) => (MODELS.some((m) => m.id === v) ? null : 'Choose a supported model.'),
  aiModel: (v: string) =>
    AI_MODELS.some((m) => m.id === v) ? null : 'Choose a supported clean-up model.',
  holdThresholdMs: (v: number) =>
    Number.isFinite(v) && v >= 150 && v <= 800 ? null : 'Tap threshold must be 150–800 ms.',
  historyRetentionDays: (v: number) =>
    [0, 1, 7, 30, 90].includes(v) ? null : 'Choose a history retention period.',
  soundVolume: (v: number) =>
    Number.isFinite(v) && v >= 0 && v <= 1 ? null : 'Choose a volume between 0 and 100%.',
  pillPosition: (v: string) =>
    ['bottom', 'top'].includes(v) ? null : 'Choose where the status pill appears.',
  dictionary: (v: DictionaryRule[]) =>
    Array.isArray(v) && v.length <= 100 && v.every(validRule)
      ? null
      : 'Use up to 100 dictionary rules, each up to 100 characters.',
  apiKey: (v: string) => (v.length <= 512 ? null : 'The API key is too long.'),
  prompt: (v: string) => (v.length <= 2000 ? null : 'Vocabulary is limited to 2,000 characters.'),
  aiInstructions: (v: string) =>
    v.length <= 600 ? null : 'Clean-up instructions are limited to 600 characters.',
  hotkey: (v: string) => (v && v.length <= 80 ? null : 'Choose a dictation shortcut.'),
  correctionHotkey: (v: string) => (v && v.length <= 80 ? null : 'Choose a correction shortcut.'),
  microphoneId: (v: string) => (v.length <= 512 ? null : 'Choose a microphone.')
}

function validRule(r: DictionaryRule): boolean {
  return (
    !!r &&
    typeof r.from === 'string' &&
    typeof r.to === 'string' &&
    !!r.from.trim() &&
    !!r.to.trim() &&
    r.from.length <= 100 &&
    r.to.length <= 100
  )
}

function check(key: Key, value: unknown): string | null {
  if (typeof value !== typeof DEFAULT_SETTINGS[key]) return 'Invalid setting: ' + key
  const rule = RULES[key] as ((value: unknown) => string | null) | undefined
  return rule ? rule(value) : null
}

function finish(next: Settings): Settings {
  next.apiKey = next.apiKey.trim()
  next.dictionary = next.dictionary.map((r) => ({ from: r.from.trim(), to: r.to.trim() }))
  next.holdToTalk = next.recordingMode !== 'toggle'
  return next
}

/** Apply a change from the settings screen. Anything invalid is refused with a reason. */
export function mergeSettings(current: Settings, patch: Partial<Settings>): Settings {
  const next = { ...current }
  for (const key of Object.keys(DEFAULT_SETTINGS) as Key[]) {
    if (patch[key] === undefined) continue
    const problem = check(key, patch[key])
    if (problem) throw new Error(problem)
    Object.assign(next, { [key]: patch[key] })
  }
  if (next.hotkey === next.correctionHotkey && next.voiceCorrection)
    throw new Error('Dictation and correction need different shortcuts.')
  return finish(next)
}

/**
 * Load settings written by any earlier version. Unlike `mergeSettings` this never
 * throws: a value that is no longer valid — a retired model, a malformed rule —
 * falls back to its default instead of making the whole file unreadable.
 */
export function migrateSettings(raw: Partial<Settings>): Settings {
  const next: Settings = { ...DEFAULT_SETTINGS }
  const source = (raw ?? {}) as Record<string, unknown>
  for (const key of Object.keys(DEFAULT_SETTINGS) as Key[]) {
    const value = source[key]
    if (value === undefined) continue
    if (key === 'dictionary' && Array.isArray(value)) {
      next.dictionary = (value as DictionaryRule[]).filter(validRule).slice(0, 100)
      continue
    }
    if (!check(key, value)) Object.assign(next, { [key]: value })
  }
  if (source.recordingMode === undefined)
    next.recordingMode = source.holdToTalk === false ? 'toggle' : 'both'
  // People upgrading from a version without first-run setup have already set up.
  if (source.onboarded === undefined) next.onboarded = !!next.apiKey.trim()
  if (next.hotkey === next.correctionHotkey) {
    next.correctionHotkey =
      DEFAULT_SETTINGS.correctionHotkey !== next.hotkey
        ? DEFAULT_SETTINGS.correctionHotkey
        : 'Control+Alt+C'
  }
  return finish(next)
}
