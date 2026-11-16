/**
 * Whisper was trained on subtitles, so silence, breathing or a keyboard can come
 * back as "Thank you." or "ترجمة نانسي قنقر" — text nobody said. These checks
 * keep that out of the person's document. Pure functions, no platform APIs.
 */
import { countWords } from './text'

export interface Segment {
  text: string
  noSpeechProb?: number
  avgLogprob?: number
  compressionRatio?: number
}

/**
 * Level the recorder reports for a voice rather than room noise (RMS × 4, about
 * -40 dBFS). Low enough for a real whisper once Chromium's gain control has
 * lifted it, well above a noise-suppressed quiet room.
 */
export const VOICE_LEVEL = 0.04
/** Below this the input was effectively silent: muted, unplugged or the wrong device. */
export const MUTE_LEVEL = 0.012
/** Less voiced time than this is a tap of the key, not a sentence. */
export const MIN_VOICED_MS = 150

/** Phrases Whisper is known to invent on silence, compared after `canonical`. */
const PHANTOMS = new Set(
  [
    'you',
    'bye',
    'the end',
    'thank you',
    'thank you very much',
    'thanks for watching',
    'thank you for watching',
    'thank you so much for watching',
    'thanks for watching see you next time',
    'please subscribe',
    'subscribe to my channel',
    'like and subscribe',
    'subtitles by the Amara.org community',
    'music',
    'applause',
    'silence',
    'ترجمة نانسي قنقر',
    'اشتركوا في القناة',
    'شكرا للمشاهدة',
    'شكرا على المشاهدة',
    'شكرا لكم على المشاهدة',
    'موسيقى',
    'продолжение следует',
    'спасибо за просмотр',
    'untertitel im auftrag des zdf fur funk 2017',
    'sous titrage societe radio canada',
    'ご視聴ありがとうございました',
    '字幕由Amara.org社区提供'
  ].map(canonical)
)

/** Lowercase, no accents, Arabic marks or punctuation, single spaces. */
export function canonical(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ًͯ-ٰٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Whisper's own silence rule: probably no speech, and not confident in the words. */
function silent(segment: Segment): boolean {
  return (segment.noSpeechProb ?? 0) > 0.6 && (segment.avgLogprob ?? 0) < -1
}

/**
 * A stock phrase with Whisper's own doubt behind it. Little voiced time alone is
 * evidence only for a phrase of three words or more: "Thanks for watching"
 * cannot fit in a fraction of a second of speech, but a real "Bye." or a quick
 * "Thank you." can.
 */
function inventedPhrase(
  text: string,
  noSpeechProb: number | undefined,
  voicedMs?: number
): boolean {
  const phrase = canonical(text)
  if (!PHANTOMS.has(phrase)) return false
  if ((noSpeechProb ?? 0) > 0.3) return true
  return countWords(phrase) >= 3 && voicedMs !== undefined && voicedMs < 600
}

/**
 * The transcript with invented segments removed. Speech followed by silence often
 * gains a closing "Thank you."; the words before it are kept.
 */
export function stripPhantoms(
  text: string,
  segments: Segment[] | undefined,
  voicedMs?: number
): string {
  // Without segment detail there is no confidence to go on, only voiced time.
  if (!segments?.length) return inventedPhrase(text, undefined, voicedMs) ? '' : text
  const keep = segments.filter(
    (s) => !silent(s) && !inventedPhrase(s.text, s.noSpeechProb, voicedMs)
  )
  if (keep.length === segments.length) return text
  return keep
    .map((s) => s.text)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}
