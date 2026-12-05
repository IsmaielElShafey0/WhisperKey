export type Language = string
export type RecordingMode = 'hold' | 'toggle' | 'both'
export type PillPosition = 'bottom' | 'top'
export type NumeralStyle = 'keep' | 'western' | 'arabic'
export interface DictionaryRule {
  from: string
  to: string
}
export interface Settings {
  apiKey: string
  model: string
  language: Language
  languagePreset: 'auto' | 'ar' | 'en' | 'mixed'
  /** Which Arabic the person speaks; primes Whisper to keep it as spoken. See core/arabic. */
  arabicDialect: string
  /** Write ، ؛ ؟ after Arabic words instead of the Latin marks Whisper often returns. */
  arabicPunctuation: boolean
  /** Digits in Arabic text: as transcribed, always 123, or always ١٢٣. */
  arabicNumerals: NumeralStyle
  /** Use Whisper's translation endpoint: speak any language, get English. */
  translate: boolean
  hotkey: string
  holdToTalk: boolean
  recordingMode: RecordingMode
  holdThresholdMs: number
  voiceCorrection: boolean
  correctionHotkey: string
  correctionLanguage: string
  oneShotCorrection: boolean
  prompt: string
  dictionary: DictionaryRule[]
  formattingCommands: boolean
  /** Drop "um", "uh" and similar hesitations locally, before anything is pasted. */
  removeFillers: boolean
  /** Rewrite punctuation and grammar with a Groq language model. Off by default. */
  aiCleanup: boolean
  aiModel: string
  aiInstructions: string
  /** Add a space after a dictation that ends a sentence, so the next one does not run on. */
  appendSpace: boolean
  /** Do not upload recordings that contain no speech. */
  skipSilence: boolean
  autoPaste: boolean
  copyToClipboard: boolean
  launchAtLogin: boolean
  soundFeedback: boolean
  soundVolume: number
  microphoneId: string
  /** Read-aloud voices, one per Groq voice model. */
  voiceArabic: string
  voiceEnglish: string
  pillPosition: PillPosition
  historyEnabled: boolean
  historyRetentionDays: number
  /** First-run setup was completed or skipped. */
  onboarded: boolean
}
export const DEFAULT_SETTINGS: Settings = {
  apiKey: '',
  model: 'whisper-large-v3',
  language: 'auto',
  languagePreset: 'auto',
  arabicDialect: 'auto',
  arabicPunctuation: true,
  arabicNumerals: 'keep',
  translate: false,
  hotkey: 'Control+Shift+Space',
  holdToTalk: true,
  recordingMode: 'both',
  holdThresholdMs: 350,
  voiceCorrection: true,
  correctionHotkey: 'Control+Alt+X',
  correctionLanguage: 'context',
  oneShotCorrection: false,
  prompt: '',
  dictionary: [],
  formattingCommands: false,
  removeFillers: true,
  aiCleanup: false,
  aiModel: 'openai/gpt-oss-120b',
  aiInstructions: '',
  appendSpace: true,
  skipSilence: true,
  autoPaste: true,
  copyToClipboard: true,
  launchAtLogin: false,
  soundFeedback: true,
  soundVolume: 0.7,
  microphoneId: '',
  voiceArabic: 'noura',
  voiceEnglish: 'hannah',
  pillPosition: 'bottom',
  historyEnabled: true,
  historyRetentionDays: 0,
  onboarded: false
}
export type Phase =
  | 'idle'
  | 'starting'
  | 'recording'
  | 'stopping'
  | 'transcribing'
  | 'waiting'
  | 'choosing'
  | 'done'
  | 'error'
export type Purpose = 'dictate' | 'pad' | 'correction-target' | 'correction-replacement'
export interface HotkeyStatus {
  dictation: boolean
  correction: boolean
  holdAvailable: boolean
  escape: boolean
  /** Shortcuts were paused from the tray menu. */
  paused?: boolean
}
export interface Candidate {
  text: string
  start: number
  end: number
  score: number
  context: string
}
export interface AppState {
  phase: Phase
  sessionId: string | null
  purpose: Purpose
  message: string
  hint: string
  language: string
  target: string
  candidates: Candidate[]
  canRetry: boolean
  canUndo: boolean
  resultText: string
  pendingInsert: boolean
  /** The result was rewritten by the AI clean-up step. */
  polished?: boolean
}
export const INITIAL_STATE: AppState = {
  phase: 'idle',
  sessionId: null,
  purpose: 'dictate',
  message: 'Ready',
  hint: '',
  language: 'auto',
  target: '',
  candidates: [],
  canRetry: false,
  canUndo: false,
  resultText: '',
  pendingInsert: false,
  polished: false
}
export interface CaptureCommand {
  id: string
  microphoneId: string
  soundFeedback: boolean
  soundVolume: number
}
export interface AudioPayload {
  id: string
  buffer: ArrayBuffer
  mimeType: string
  seconds: number
  /** Loudest level seen while recording, 0..1. Absent from older capture code. */
  peak?: number
  /** Milliseconds that sounded like a voice rather than room noise. */
  voicedMs?: number
}
export interface TranscriptEntry {
  id: string
  text: string
  at: number
  ms: number
  seconds: number
  outcome?: string
  language?: string
  model?: string
  /** What Whisper heard, kept only when AI clean-up changed it. */
  raw?: string
  purpose?: Purpose
}
/** Which models the saved key can use, as Groq last reported. */
export interface ModelAvailability {
  /** Model ids on the key, or null when Groq has not been asked yet or could not be reached. */
  ids: string[] | null
  checkedAt: number
  error?: string
}
export const UNKNOWN_MODELS: ModelAvailability = { ids: null, checkedAt: 0 }
/** Running totals. Counts only, never content. */
export interface UsageStats {
  words: number
  sessions: number
  /** Seconds of recorded speech. */
  seconds: number
  /** Words per local calendar day, YYYY-MM-DD, for the last 60 days. */
  days: Record<string, number>
  since: number
}
export const EMPTY_STATS: UsageStats = { words: 0, sessions: 0, seconds: 0, days: {}, since: 0 }
/** Local-only UI Automation snapshot. Never persist or send it wholesale to a provider. */
export interface TextSnapshot {
  hwnd: string
  runtimeId: string
  text: string
  start: number
  end: number
  selected: string
  culture: string
  editable: boolean
  logicalSelected?: string
}
export interface PasteResult {
  sent: boolean
  verified: boolean
  /** Sent as a plain Ctrl+V, without a UI Automation check of the result. */
  direct?: boolean
  reason?: string
  after?: TextSnapshot
}
