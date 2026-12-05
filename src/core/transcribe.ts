/**
 * Groq speech-to-text client. Groq exposes an OpenAI-compatible endpoint, so
 * this same file works unchanged against OpenAI by swapping `baseUrl`.
 * Uses only fetch/FormData/Blob, which exist on Node 18+, Chromium and
 * React Native alike.
 */
import type { Segment } from './quality'

export const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1'

/** Groq rejects uploads over 25 MB. Roughly 3+ hours of Opus audio. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024

const UNREACHABLE = 'Could not reach Groq.'

export interface TranscribeInput {
  /** Raw encoded audio (webm/opus, m4a, wav, mp3 ...). */
  bytes: Uint8Array
  /** MIME type the recorder produced, e.g. `audio/webm;codecs=opus`. */
  mimeType: string
}

export interface TranscribeOptions {
  apiKey: string
  model?: string
  /** ISO-639-1 code, or `auto` to let Whisper detect. */
  language?: string
  /** Vocabulary hint: names, jargon, spellings you want preserved. */
  prompt?: string
  /** Translate the speech into English instead of transcribing it. */
  translate?: boolean
  baseUrl?: string
  signal?: AbortSignal
}

export interface TranscribeResult {
  text: string
  /** Round-trip latency in milliseconds. */
  ms: number
  /** Language Whisper detected, as an ISO-639-1 code, when it reported one. */
  language?: string
  segments?: Segment[]
}

export class TranscribeError extends Error {
  readonly status: number
  readonly hint: string
  /** How long the provider asked us to wait before trying again, if it said. */
  readonly retryAfterMs?: number
  /** The key cannot use this model: retired, renamed or not on the account. Another model may work. */
  readonly modelUnavailable: boolean
  constructor(
    message: string,
    status: number,
    hint: string,
    retryAfterMs?: number,
    modelUnavailable = false
  ) {
    super(message)
    this.name = 'TranscribeError'
    this.status = status
    this.hint = hint
    this.retryAfterMs = retryAfterMs
    this.modelUnavailable = modelUnavailable
  }
  /** Worth one automatic retry: a dropped connection, a server fault or a short rate limit. */
  get transient(): boolean {
    if (this.status === 0) return this.message === UNREACHABLE && this.hint !== 'Cancelled.'
    if (this.status === 429) return (this.retryAfterMs ?? Infinity) <= 4000
    return this.status >= 500
  }
}

function extensionFor(mimeType: string): string {
  const m = mimeType.toLowerCase()
  if (m.includes('webm')) return 'webm'
  if (m.includes('ogg')) return 'ogg'
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'm4a'
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3'
  if (m.includes('flac')) return 'flac'
  return 'wav'
}

/** Whisper reports the detected language by name in verbose output. */
const LANGUAGE_NAMES: Record<string, string> = {
  english: 'en',
  arabic: 'ar',
  spanish: 'es',
  french: 'fr',
  german: 'de',
  italian: 'it',
  portuguese: 'pt',
  dutch: 'nl',
  russian: 'ru',
  turkish: 'tr',
  hindi: 'hi',
  urdu: 'ur',
  persian: 'fa',
  indonesian: 'id',
  japanese: 'ja',
  korean: 'ko',
  chinese: 'zh'
}

export function languageCode(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined
  const v = value.trim().toLowerCase()
  if (/^[a-z]{2}$/.test(v)) return v
  return LANGUAGE_NAMES[v]
}

export function retryAfter(header: string | null): number | undefined {
  if (!header) return undefined
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const at = Date.parse(header)
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined
}

export interface Failure {
  message: string
  hint: string
  /** The model itself is the problem, so a different one is worth trying. */
  model?: boolean
}

const MODEL_GONE =
  /model.{0,80}(does not exist|not found|decommissioned|no longer (supported|available)|deprecated|do not have access|not available)/is

export function describeFailure(status: number, body: string): Failure {
  let detail = body.slice(0, 400)
  let code = ''
  try {
    const parsed = JSON.parse(body)
    detail = parsed?.error?.message ?? detail
    code = typeof parsed?.error?.code === 'string' ? parsed.error.code : ''
  } catch {
    /* not JSON, keep the raw body */
  }

  if (/terms/i.test(code) || /requires terms acceptance|accept the terms/i.test(detail)) {
    return {
      message: 'Groq needs this model’s terms accepted first.',
      hint: 'Open the model once in the Groq console playground and accept its terms, then try again.'
    }
  }
  if (
    status !== 401 &&
    status !== 429 &&
    status < 500 &&
    (/^model_(not_found|decommissioned|not_active|deactivated)/.test(code) || MODEL_GONE.test(detail))
  ) {
    return {
      message: 'That model is not available on your Groq key.',
      hint: 'Choose another model in Settings.',
      model: true
    }
  }

  if (status === 401) {
    return {
      message: 'Groq rejected the API key.',
      hint: 'Check the key in Settings — it should start with gsk_.'
    }
  }
  if (status === 403) {
    return {
      message: 'Groq refused this request.',
      hint: 'Your Groq account or region may not have access. Check console.groq.com.'
    }
  }
  if (status === 404) {
    return {
      message: 'That model is not available on your Groq key.',
      hint: 'Choose another model in Settings.',
      model: true
    }
  }
  if (status === 429) {
    return {
      message: 'Groq rate limit reached.',
      hint: 'Wait before retrying the same audio. Your recording is temporarily kept in memory.'
    }
  }
  if (status === 413) {
    return {
      message: 'Recording too large to upload.',
      hint: 'Keep a single recording under 25 MB.'
    }
  }
  if (status >= 500) {
    return {
      message: `Groq server error (${status}).`,
      hint: 'Groq is having trouble. Try again shortly.'
    }
  }
  return {
    message: detail || `Request failed (${status}).`,
    hint: 'Check your settings and try again.'
  }
}

interface VerbosePayload {
  text?: string
  language?: string
  segments?: Array<{
    text?: string
    no_speech_prob?: number
    avg_logprob?: number
    compression_ratio?: number
  }>
}

export async function transcribe(
  input: TranscribeInput,
  options: TranscribeOptions
): Promise<TranscribeResult> {
  if (!options.apiKey) {
    throw new TranscribeError('No API key set.', 0, 'Paste your Groq API key in Settings.')
  }
  if (input.bytes.byteLength === 0) {
    throw new TranscribeError(
      'Nothing was recorded.',
      0,
      'Hold the hotkey a moment longer while you speak.'
    )
  }
  if (input.bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new TranscribeError(
      'Recording too large to upload.',
      413,
      'Keep a single recording under 25 MB.'
    )
  }

  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
  const form = new FormData()
  // Copy into a fresh ArrayBuffer so a pooled/offset Buffer view uploads correctly.
  const buffer = input.bytes.slice().buffer as ArrayBuffer
  form.append(
    'file',
    new Blob([buffer], { type: input.mimeType }),
    `speech.${extensionFor(input.mimeType)}`
  )
  form.append('model', options.model ?? 'whisper-large-v3')
  // Verbose output carries the per-segment confidence that tells real speech
  // from the phrases Whisper invents on silence.
  form.append('response_format', 'verbose_json')
  form.append('temperature', '0')
  // The translation endpoint only accepts English as its language.
  if (!options.translate && options.language && options.language !== 'auto')
    form.append('language', options.language)
  if (options.prompt?.trim()) form.append('prompt', options.prompt.trim())

  const startedAt = Date.now()
  let response: Response
  try {
    response = await fetch(
      `${baseUrl}/audio/${options.translate ? 'translations' : 'transcriptions'}`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${options.apiKey}` },
        body: form,
        signal: options.signal
      }
    )
  } catch (cause) {
    throw new TranscribeError(
      UNREACHABLE,
      0,
      cause instanceof Error && cause.name === 'AbortError'
        ? 'Cancelled.'
        : 'Check your internet connection.'
    )
  }

  if (!response.ok) {
    const failure = describeFailure(response.status, await response.text())
    throw new TranscribeError(
      failure.message,
      response.status,
      failure.hint,
      retryAfter(response.headers.get('retry-after')),
      !!failure.model
    )
  }

  let payload: VerbosePayload
  try {
    payload = (await response.json()) as VerbosePayload
  } catch {
    throw new TranscribeError(
      'Groq sent a reply WhisperKey could not read.',
      502,
      'Try again in a moment.'
    )
  }
  const segments = Array.isArray(payload.segments)
    ? payload.segments.map((s) => ({
        text: typeof s.text === 'string' ? s.text : '',
        noSpeechProb: s.no_speech_prob,
        avgLogprob: s.avg_logprob,
        compressionRatio: s.compression_ratio
      }))
    : undefined
  return {
    text: (payload.text ?? '').trim(),
    ms: Date.now() - startedAt,
    language: options.translate ? 'en' : languageCode(payload.language),
    segments
  }
}

export interface KeyCheck {
  ok: boolean
  message: string
  /** Every model id the key can use, when Groq answered. */
  models?: string[]
}

/**
 * Ask Groq whether a key works and which models it can use, without spending
 * any audio quota. The list is what the model pickers trust: a model missing
 * from it is not shown as available, whatever this build expected.
 */
export async function checkApiKey(
  apiKey: string,
  options: { baseUrl?: string; signal?: AbortSignal } = {}
): Promise<KeyCheck> {
  const key = apiKey.trim()
  if (!key) return { ok: false, message: 'Paste your Groq API key first.' }
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
  let response: Response
  try {
    response = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: options.signal
    })
  } catch {
    return { ok: false, message: 'Could not reach Groq. Check your internet connection.' }
  }
  if (response.ok) {
    let models: string[] | undefined
    try {
      const payload = (await response.json()) as { data?: Array<{ id?: unknown; active?: unknown }> }
      if (Array.isArray(payload.data))
        models = payload.data
          .filter((m) => typeof m?.id === 'string' && m.active !== false)
          .map((m) => m.id as string)
    } catch {
      /* a key that answers 200 works; the list is a bonus */
    }
    return { ok: true, message: 'Connected to Groq.', models }
  }
  const { message, hint } = describeFailure(response.status, await response.text())
  return { ok: false, message: `${message} ${hint}` }
}
