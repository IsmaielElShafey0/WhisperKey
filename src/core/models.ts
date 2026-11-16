export interface ModelOption {
  id: string
  label: string
  note: string
}

/** Speech-to-text models Groq serves on the free tier. */
export const MODELS: ModelOption[] = [
  {
    id: 'whisper-large-v3',
    label: 'Whisper Large v3',
    note: 'Most accurate, best for Arabic and other non-English speech.'
  },
  {
    id: 'whisper-large-v3-turbo',
    label: 'Whisper Large v3 Turbo',
    note: 'Faster and cheaper, slightly less accurate. Cannot translate.'
  }
]

/** The only Groq speech model that can translate into English. */
export const TRANSLATION_MODEL = 'whisper-large-v3'

/** Groq production chat models suited to rewriting a transcript. */
export const AI_MODELS: ModelOption[] = [
  {
    id: 'llama-3.3-70b-versatile',
    label: 'Llama 3.3 70B',
    note: 'Balanced: careful edits, usually well under a second.'
  },
  {
    id: 'openai/gpt-oss-120b',
    label: 'GPT-OSS 120B',
    note: 'Most careful with mixed Arabic and English. A little slower.'
  },
  {
    id: 'llama-3.1-8b-instant',
    label: 'Llama 3.1 8B',
    note: 'Fastest. Best for short English messages.'
  }
]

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
