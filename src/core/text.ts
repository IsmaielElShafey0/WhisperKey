import type { DictionaryRule } from './types'
const escape = (s: string): string => s.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
export function applyDictionary(text: string, rules: DictionaryRule[]): string {
  const valid = rules
    .filter((r) => r.from.trim() && r.to.trim())
    .sort((a, b) => b.from.length - a.from.length)
  if (!valid.length) return text
  const pattern = new RegExp(
    '(?<![\\p{L}\\p{N}\\p{M}_])(?:' +
      valid.map((r) => escape(r.from.trim())).join('|') +
      ')(?![\\p{L}\\p{N}\\p{M}_])',
    'giu'
  )
  return text.replace(
    pattern,
    (value) =>
      valid.find((r) => r.from.trim().toLocaleLowerCase() === value.toLocaleLowerCase())?.to ??
      value
  )
}
/**
 * Rules safe to run a second time over text a language model rewrote: a rule
 * whose source is another rule's result would chain one substitution into the
 * next, which a single pass never does. A rule that only fixes its own case
 * ("groq" to "Groq") stays, since running it again changes nothing.
 */
export function secondPassRules(rules: DictionaryRule[]): DictionaryRule[] {
  const key = (value: string): string => value.trim().toLocaleLowerCase()
  return rules.filter(
    (rule) => !rules.some((other) => other !== rule && key(other.to) === key(rule.from))
  )
}
export function formatCommands(text: string): string {
  return text
    .replace(
      /(?<![\p{L}\p{N}])(?:new paragraph|فقرة جديدة|فقره جديده)(?![\p{L}\p{N}])[.,،]?\s*/giu,
      '\n\n'
    )
    .replace(/(?<![\p{L}\p{N}])(?:new line|سطر جديد)(?![\p{L}\p{N}])[.,،]?\s*/giu, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
}
export function parseCorrectionCommand(
  text: string
): { target: string; replacement: string } | null {
  const value = text.trim().replace(/[.!؟。]+$/u, '')
  const en = /^replace\s+(.+?)\s+with\s+(.+)$/iu.exec(value)
  const ar = /^(?:استبدل|بدل|بدّل)\s+(.+?)\s+(?:بـ?\s+|بكلمة\s+)(.+)$/u.exec(value)
  const m = en ?? ar
  return m && m[1].length <= 100 && m[2].length <= 200
    ? { target: m[1].trim(), replacement: m[2].trim() }
    : null
}

/**
 * Hesitation sounds Whisper sometimes writes out: uh, uhh, uhm, umm, erm, and
 * "um" in English. Deliberately narrow: "ah", "hmm" and "mhm" can be meant,
 * "er" is a real word in German and Dutch, "uh-huh" means yes, and a single
 * "um" is everyday German ("um 3 Uhr") and Portuguese ("um carro").
 */
const FILLER_ENGLISH =
  /([,;:]\s*)?(?<![\p{L}\p{N}\p{M}'’-])(u+h+m*|u+m+|e+r+m+)(?![\p{L}\p{N}\p{M}'’-])(\s*(?:\.\.\.|…|[,;:])+)?/giu
const FILLER_ANY =
  /([,;:]\s*)?(?<![\p{L}\p{N}\p{M}'’-])(u+h+m*|u+m{2,}|e+r+m+)(?![\p{L}\p{N}\p{M}'’-])(\s*(?:\.\.\.|…|[,;:])+)?/giu
/** Marks a word that now starts a sentence and needs a capital letter. */
const CAPITAL = '\u0000'

/**
 * `english` decides whether a lone "um" counts as a filler. Pass false unless
 * the transcript is known to be English.
 */
export function removeFillers(text: string, english = true): string {
  if (!/(?:^|[^\p{L}])(?:u+h|u+m|e+r+m)/iu.test(text)) return text
  const result = text
    .replace(english ? FILLER_ENGLISH : FILLER_ANY, (match, _lead, word: string, _trail, offset: number) => {
      const before = text.slice(0, offset).replace(/\s+$/u, '')
      const after = text.slice(offset + match.length)
      // A filler that opened a sentence hands its capital letter to the next word.
      if (!before || /[.!?؟…\n]$/u.test(before))
        return word[0] === word[0].toUpperCase() ? CAPITAL : ''
      // "done, um." keeps its full stop; "want, um, a lot" closes up to one space.
      return /^\s*[.!?؟]/u.test(after) ? '' : ' '
    })
    .replace(/\u0000\s*(\p{Ll})/gu, (_m, letter: string) => letter.toLocaleUpperCase())
    .replace(/\u0000\s*/gu, '')
    .replace(/ {2,}/g, ' ')
    .trim()
  // Nothing but hesitation was said.
  return /[\p{L}\p{N}]/u.test(result) ? result : ''
}

/** A finished sentence gets a trailing space so the next dictation does not run into it. */
export function withSentenceSpace(text: string): string {
  return /[.!?…؟:;]["'”’)\]]?$/u.test(text) ? text + ' ' : text
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu

/** Words in any script; each Chinese or Japanese character counts as one. */
export function countWords(text: string): number {
  const cjk = text.match(CJK)?.length ?? 0
  const words = text.replace(CJK, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’_-]*/gu)?.length ?? 0
  return words + cjk
}
