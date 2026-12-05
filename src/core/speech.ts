/**
 * Read text aloud with Groq's Orpheus voices. Arabic script goes to the Arabic
 * model, everything else to the English one. Both take at most 200 characters
 * a request and return WAV, so longer text is cut at sentence ends and played
 * part by part. Uses only fetch, so it runs in Node, Chromium and React Native.
 */
import { DEFAULT_BASE_URL, describeFailure } from './transcribe'
import { isArabic } from './arabic'
import { voiceModel } from './models'

/** Orpheus rejects input longer than this. */
export const SPEECH_LIMIT = 200
/** A free key allows about 100 voice requests a day, so one click is capped. */
export const SPEECH_MAX_PARTS = 6

const BREAKS = [/(?<=[.!?؟…])\s+/u, /(?<=[،,;؛:])\s+/u, /\s+/u]

function pieces(text: string, limit: number, tier = 0): string[] {
  if (text.length <= limit) return [text]
  if (tier >= BREAKS.length) {
    // One unbroken run longer than the limit: cut by whole characters.
    const chars = Array.from(text)
    const out: string[] = []
    for (let i = 0; i < chars.length; i += limit) out.push(chars.slice(i, i + limit).join(''))
    return out
  }
  return text.split(BREAKS[tier]).flatMap((piece) => pieces(piece, limit, tier + 1))
}

/** `text` in parts of at most `limit` characters, broken at the calmest place available. */
export function speechParts(text: string, limit = SPEECH_LIMIT): string[] {
  const clean = text.replace(/\s+/gu, ' ').trim()
  if (!clean) return []
  const parts: string[] = []
  let current = ''
  for (const piece of pieces(clean, limit)) {
    if (!piece) continue
    if (current && current.length + 1 + piece.length > limit) {
      parts.push(current)
      current = piece
    } else current = current ? current + ' ' + piece : piece
  }
  if (current) parts.push(current)
  return parts
}

export function speechLanguage(text: string): 'ar' | 'en' {
  return isArabic(text) ? 'ar' : 'en'
}

export interface SpeakOptions {
  apiKey: string
  voiceArabic: string
  voiceEnglish: string
  baseUrl?: string
  signal?: AbortSignal
}

export interface SpeakResult {
  bytes: Uint8Array
  mimeType: string
  model: string
}

export class SpeechError extends Error {
  readonly hint: string
  constructor(message: string, hint: string) {
    super(message)
    this.name = 'SpeechError'
    this.hint = hint
  }
}

/** One part, at most `SPEECH_LIMIT` characters, as WAV audio. */
export async function speak(text: string, options: SpeakOptions): Promise<SpeakResult> {
  const input = text.trim()
  if (!options.apiKey) throw new SpeechError('No API key set.', 'Add your Groq API key in Settings.')
  if (!input) throw new SpeechError('There is nothing to read.', '')
  if (Array.from(input).length > SPEECH_LIMIT)
    throw new SpeechError('That is too long to read in one go.', 'Read it in shorter parts.')
  const language = speechLanguage(input)
  const model = voiceModel(language)
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
  let response: Response
  try {
    response = await fetch(`${baseUrl}/audio/speech`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${options.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model.id,
        input,
        voice: language === 'ar' ? options.voiceArabic : options.voiceEnglish,
        response_format: 'wav'
      }),
      signal: options.signal
    })
  } catch (cause) {
    throw new SpeechError(
      'Could not reach Groq.',
      cause instanceof Error && cause.name === 'AbortError' ? 'Stopped.' : 'Check your internet connection.'
    )
  }
  if (!response.ok) {
    const failure = describeFailure(response.status, await response.text())
    if (response.status === 429)
      throw new SpeechError(
        'Groq’s read-aloud limit was reached.',
        'A free key allows a few readings a minute and about 100 a day. Try again later.'
      )
    throw new SpeechError(
      failure.model ? `${model.label} is not available on your Groq key.` : failure.message,
      failure.model ? 'Groq lists it as a preview, so it may not be on every account yet.' : failure.hint
    )
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!bytes.byteLength) throw new SpeechError('Groq sent no audio.', 'Try again in a moment.')
  return { bytes, mimeType: response.headers.get('content-type') || 'audio/wav', model: model.id }
}
