export interface ModelOption {
  id: string
  label: string
  note: string
  /** Short facts shown as chips beside the name. */
  tags?: string[]
}

/**
 * Speech-to-text models Groq serves on the free tier. Groq hosts no Arabic-only
 * speech model: Whisper Large v3 is its strongest for Arabic, and the dialect
 * setting tunes it further.
 */
export const MODELS: ModelOption[] = [
  {
    id: 'whisper-large-v3',
    label: 'Whisper Large v3',
    note: 'Most accurate. The one to use for Arabic, dialects and mixed Arabic and English.',
    tags: ['Best for Arabic', 'Translates']
  },
  {
    id: 'whisper-large-v3-turbo',
    label: 'Whisper Large v3 Turbo',
    note: 'About twice as fast. A little less accurate on Arabic dialects and names.',
    tags: ['Fastest']
  }
]

/** The only Groq speech model that can translate into English. */
export const TRANSLATION_MODEL = 'whisper-large-v3'

/** Groq chat models suited to rewriting a transcript, most careful first. */
export const AI_MODELS: ModelOption[] = [
  {
    id: 'openai/gpt-oss-120b',
    label: 'GPT-OSS 120B',
    note: 'Most careful, and the strongest with Arabic and mixed Arabic and English.',
    tags: ['Best for Arabic']
  },
  {
    id: 'openai/gpt-oss-20b',
    label: 'GPT-OSS 20B',
    note: 'About twice as fast. Good for short messages.',
    tags: ['Fastest']
  },
  {
    id: 'qwen/qwen3.8-27b',
    label: 'Qwen 3.8 27B',
    note: 'A second opinion with strong multilingual writing. Groq lists it as a preview.',
    tags: ['Preview']
  }
]

/** Models Groq has shut down, and what replaces each. */
export const RETIRED_MODELS: Record<string, string> = {
  'llama-3.3-70b-versatile': 'openai/gpt-oss-120b',
  'llama-3.1-8b-instant': 'openai/gpt-oss-20b',
  'qwen/qwen3-32b': 'openai/gpt-oss-120b',
  'qwen/qwen3.6-27b': 'qwen/qwen3.8-27b',
  'moonshotai/kimi-k2-instruct-0905': 'openai/gpt-oss-120b',
  'meta-llama/llama-4-scout-17b-16e-instruct': 'openai/gpt-oss-120b',
  'meta-llama/llama-4-maverick-17b-128e-instruct': 'openai/gpt-oss-120b',
  'distil-whisper-large-v3-en': 'whisper-large-v3-turbo'
}

export interface VoiceModel extends ModelOption {
  /** `ar` reads Arabic script; `en` reads everything else. */
  language: 'ar' | 'en'
  voices: Array<{ id: string; label: string }>
}

/** Groq's text-to-speech models. The Arabic one is its only Arabic-specific model. */
export const VOICE_MODELS: VoiceModel[] = [
  {
    id: 'canopylabs/orpheus-arabic-saudi',
    label: 'Orpheus Arabic',
    note: 'Reads Arabic aloud in a Saudi voice.',
    language: 'ar',
    voices: [
      { id: 'noura', label: 'Noura' },
      { id: 'lulwa', label: 'Lulwa' },
      { id: 'aisha', label: 'Aisha' },
      { id: 'abdullah', label: 'Abdullah' },
      { id: 'fahad', label: 'Fahad' },
      { id: 'sultan', label: 'Sultan' }
    ]
  },
  {
    id: 'canopylabs/orpheus-v1-english',
    label: 'Orpheus English',
    note: 'Reads English aloud.',
    language: 'en',
    voices: [
      { id: 'hannah', label: 'Hannah' },
      { id: 'autumn', label: 'Autumn' },
      { id: 'diana', label: 'Diana' },
      { id: 'austin', label: 'Austin' },
      { id: 'daniel', label: 'Daniel' },
      { id: 'troy', label: 'Troy' }
    ]
  }
]

export function voiceModel(language: 'ar' | 'en'): VoiceModel {
  return VOICE_MODELS.find((m) => m.language === language) ?? VOICE_MODELS[0]
}

/** A model id as Groq writes them: letters, digits and `. _ - / :`. */
export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._/:-]{0,99}$/

/** Ids on a key that are not chat models, so they are never offered for clean-up. */
const NOT_CHAT = /whisper|orpheus|tts|guard|safeguard|embed|rerank|moderation/i

/**
 * Chat models a key offers beyond the ones listed above, so a model Groq adds
 * tomorrow can be chosen without waiting for an update.
 */
export function extraChatModels(available: string[] | null | undefined): ModelOption[] {
  if (!available) return []
  const known = new Set(AI_MODELS.map((m) => m.id))
  return available
    .filter((id) => MODEL_ID.test(id) && !known.has(id) && !NOT_CHAT.test(id) && !RETIRED_MODELS[id])
    .sort()
    .map((id) => ({ id, label: modelLabel(id), note: 'Also on your key. Not tested with WhisperKey.' }))
}

/** A readable name for any model id: "meta/some-model-70b" becomes "Some Model 70B". */
export function modelLabel(id: string): string {
  const known = [...MODELS, ...AI_MODELS, ...VOICE_MODELS].find((m) => m.id === id)
  if (known) return known.label
  return id
    .slice(id.lastIndexOf('/') + 1)
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) =>
      /^\d/.test(part) || part.length <= 3 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)
    )
    .join(' ')
}

/**
 * The model to use in place of `wanted` when a key does not offer it: the first
 * of `options` the key has, or simply the first other option when the key's
 * list is unknown.
 */
export function fallbackModel(
  wanted: string,
  options: ModelOption[],
  available?: string[] | null
): string | null {
  const others = options.map((m) => m.id).filter((id) => id !== wanted)
  if (!available) return others[0] ?? null
  return others.find((id) => available.includes(id)) ?? null
}

export interface LanguageOption {
  code: string
  label: string
}

/** Forcing a language is faster and more accurate than letting Whisper guess. */
export const LANGUAGES: LanguageOption[] = [
  { code: 'auto', label: 'Auto-detect' },
  { code: 'en', label: 'English' },
  { code: 'ar', label: 'Arabic' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'nl', label: 'Dutch' },
  { code: 'ru', label: 'Russian' },
  { code: 'tr', label: 'Turkish' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ur', label: 'Urdu' },
  { code: 'fa', label: 'Persian' },
  { code: 'id', label: 'Indonesian' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh', label: 'Chinese' }
]

export function languageLabel(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.label ?? code.toUpperCase()
}
