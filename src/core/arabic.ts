/**
 * Arabic-specific handling. Groq hosts no Arabic-only speech model, so the gains
 * come from steering Whisper and tidying what it returns: a dialect primer in the
 * prompt, Arabic punctuation, the numeral style, and Arabic hesitation sounds.
 * Pure functions, no platform APIs.
 */

export interface ArabicDialect {
  id: string
  label: string
  /** The dialect's own name, shown beside the English one. */
  native: string
  /**
   * A short sentence in the dialect. Whisper reads its prompt as the text that
   * came just before, so it carries on in the same spelling and vocabulary
   * instead of rewriting everyday speech as formal Arabic.
   */
  primer: string
  /** How to describe the dialect to the clean-up model. */
  name: string
}

export const ARABIC_DIALECTS: ArabicDialect[] = [
  { id: 'auto', label: 'Any Arabic', native: '', primer: '', name: '' },
  {
    id: 'msa',
    label: 'Modern Standard',
    native: 'الفصحى',
    primer: 'هذا نص باللغة العربية الفصحى.',
    name: 'Modern Standard Arabic'
  },
  {
    id: 'egyptian',
    label: 'Egyptian',
    native: 'مصري',
    primer: 'ده كلام بالمصري زي ما بنقوله.',
    name: 'Egyptian Arabic'
  },
  {
    id: 'gulf',
    label: 'Gulf',
    native: 'خليجي',
    primer: 'هذا كلام خليجي مثل ما نقوله.',
    name: 'Gulf Arabic'
  },
  {
    id: 'levantine',
    label: 'Levantine',
    native: 'شامي',
    primer: 'هاد حكي شامي متل ما منحكي.',
    name: 'Levantine Arabic'
  },
  {
    id: 'iraqi',
    label: 'Iraqi',
    native: 'عراقي',
    primer: 'هذا حچي عراقي مثل ما نحچي.',
    name: 'Iraqi Arabic'
  },
  {
    id: 'maghrebi',
    label: 'Maghrebi',
    native: 'مغاربي',
    primer: 'هاد الهضرة بالدارجة كيما كنهضرو.',
    name: 'Maghrebi Arabic (Darija)'
  }
]

export function arabicDialect(id: string): ArabicDialect {
  return ARABIC_DIALECTS.find((d) => d.id === id) ?? ARABIC_DIALECTS[0]
}

const MIXED = 'Arabic and English.'
const MIXED_PLAIN = 'العربية والإنجليزية. ' + MIXED

/**
 * The closing words of the Whisper prompt for Arabic dictation. Empty unless the
 * person said they speak Arabic: an Arabic prompt would pull English speech
 * towards Arabic letters.
 */
export function arabicPrimer(options: {
  language: string
  mixed: boolean
  dialect: string
}): string {
  const primer = arabicDialect(options.dialect).primer
  if (options.mixed) return primer ? `${primer} ${MIXED}` : MIXED_PLAIN
  return options.language === 'ar' ? primer : ''
}

const ARABIC_LETTER = /\p{Script=Arabic}/u

/**
 * Mostly Arabic, counted by words rather than letters: one long English name
 * ("WhatsApp", "WhisperKey") must not outweigh the Arabic sentence around it.
 */
export function isArabic(text: string): boolean {
  const words = text.match(/\p{L}[\p{L}\p{M}\p{N}'’_-]*/gu) ?? []
  if (!words.length) return false
  return words.filter((word) => ARABIC_LETTER.test(word)).length / words.length >= 0.5
}

export function hasArabic(text: string): boolean {
  return ARABIC_LETTER.test(text)
}

const TO_ARABIC: Record<string, string> = { ',': '،', ';': '؛', '?': '؟' }

/**
 * Whisper often closes Arabic sentences with Latin punctuation. Swap a comma,
 * semicolon or question mark for its Arabic form when the word before it is
 * Arabic, and close up the space Whisper sometimes leaves in front. English
 * words inside the same text keep their own punctuation, and "3,000" is a
 * number, not a pause.
 */
export function arabicPunctuation(text: string): string {
  if (!hasArabic(text)) return text
  let out = ''
  let sentence = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const next = text[i + 1] ?? ''
    if (c === '،' || c === '؛' || c === '؟') out = out.replace(/[ \t]+$/, '') + c
    else if (c === ',' || c === ';' || c === '?') {
      const inNumber = c === ',' && /\d/.test(text[i - 1] ?? '') && /\d/.test(next)
      // A comma follows its own word; a question mark or semicolon belongs to
      // the whole sentence, and never sits inside a web address.
      const arabic =
        !inNumber &&
        (c === ','
          ? wordBeforeIsArabic(text, i)
          : (!next || /[\s"'”’»)\]]/u.test(next)) && isArabic(text.slice(sentence, i)))
      out = arabic ? out.replace(/[ \t]+$/, '') + TO_ARABIC[c] : out + c
    } else out += c
    if (/[.!?؟\n]/u.test(c)) sentence = i + 1
  }
  return out
}

function wordBeforeIsArabic(text: string, at: number): boolean {
  for (let i = at - 1; i >= 0 && i >= at - 40; i--) {
    if (text[i] === '\n') return false
    if (/\p{L}/u.test(text[i])) return ARABIC_LETTER.test(text[i])
  }
  return false
}

export type NumeralStyle = 'keep' | 'western' | 'arabic'

const EASTERN = '٠١٢٣٤٥٦٧٨٩'
const PERSIAN = '۰۱۲۳۴۵۶۷۸۹'

/**
 * Write digits one way throughout. `western` turns ١٢٣ into 123 everywhere.
 * `arabic` turns 123 into ١٢٣, except inside anything written in Latin letters
 * (GPT4, a web address, an email), which would no longer work or read right.
 */
export function arabicNumerals(text: string, style: NumeralStyle): string {
  if (style === 'western')
    return text.replace(/[٠-٩۰-۹]/g, (d) =>
      String(EASTERN.includes(d) ? EASTERN.indexOf(d) : PERSIAN.indexOf(d))
    )
  if (style !== 'arabic' || !/\d/.test(text)) return text
  return text.replace(/[^\s]+/gu, (token) =>
    /[A-Za-z]/.test(token) ? token : token.replace(/\d/g, (d) => EASTERN[Number(d)])
  )
}

/**
 * Arabic hesitation sounds as Whisper writes them: "اممم", "آآآ", "آهه". Kept
 * narrow on purpose. "آه" can mean yes, "يعني" is a real word, "ام" is "mother"
 * and "أمم" is "nations", so only the drawn-out forms count.
 */
const FILLER_ARABIC =
  /([،,]\s*)?(?<![\p{L}\p{N}\p{M}])(?:[اأإآ]م{3,}|[اأإآ]{3,}م*|[اأإآ]+ه{2,})(?![\p{L}\p{N}\p{M}])(\s*(?:\.\.\.|…|[،,])+)?[ \t]*/gu

export function removeArabicFillers(text: string): string {
  if (!/[اأإآ]م{3}|[اأإآ]{3}|[اأإآ]ه{2}/u.test(text)) return text
  const result = text
    .replace(FILLER_ARABIC, (match, _lead, _trail, at: number) => {
      const before = text.slice(0, at).replace(/\s+$/u, '')
      const after = text.slice(at + match.length)
      if (!before || /[.!?؟…\n]$/u.test(before)) return ''
      return /^[.!?؟]/u.test(after) ? '' : ' '
    })
    .replace(/ {2,}/g, ' ')
    .replace(/[ \t]+([.!?؟،])/gu, '$1')
    .trim()
  return /[\p{L}\p{N}]/u.test(result) ? result : ''
}

export interface ArabicOptions {
  punctuation: boolean
  numerals: NumeralStyle
}

/** The local Arabic tidy-up, applied only to text that contains Arabic. */
export function tidyArabic(text: string, options: ArabicOptions): string {
  if (!hasArabic(text)) return text
  let value = options.punctuation ? arabicPunctuation(text) : text
  if (isArabic(value)) value = arabicNumerals(value, options.numerals)
  return value
}
