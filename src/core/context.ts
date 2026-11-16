import type { Settings, TextSnapshot } from './types'
/**
 * Whisper reads at most 224 prompt tokens, and a token is never shorter than one
 * UTF-8 byte, so a 220-byte budget can never be cut off by the provider.
 */
const PROMPT_BYTES = 220
const encoder = new TextEncoder()
const bytes = (s: string): number => encoder.encode(s).length
/** A conservative byte budget also stays below Whisper's 224-token prompt limit. */
export function fitPrompt(text: string): string {
  const chars = Array.from(text)
  let used = 0,
    result = ''
  for (let i = chars.length - 1; i >= 0; i--) {
    const size = bytes(chars[i])
    if (used + size > PROMPT_BYTES) break
    used += size
    result = chars[i] + result
  }
  return result.trim()
}
/** Vocabulary terms, then dictionary spellings, each once, in the order they matter. */
export function vocabularyTerms(settings: Settings): string[] {
  const seen = new Set<string>()
  return [
    ...settings.prompt.split(/[,،\n;]+/u),
    ...settings.dictionary.map((rule) => rule.to)
  ]
    .map((term) => term.trim())
    .filter((term) => {
      const key = term.toLocaleLowerCase()
      if (!term || seen.has(key)) return false
      seen.add(key)
      return true
    })
}
/**
 * The dictation prompt, and which terms made it in. Whole terms only, so a long
 * dictionary can no longer push the person's own vocabulary out of the budget
 * or cut a name in half.
 */
export function vocabularyFit(settings: Settings, closing = ''): { prompt: string; kept: string[] } {
  const budget = PROMPT_BYTES - (closing ? bytes(closing) + 1 : 0)
  const kept: string[] = []
  let used = 0
  for (const term of vocabularyTerms(settings)) {
    const size = bytes(term) + (kept.length ? 2 : 0)
    if (used + size > budget - 1) continue
    kept.push(term)
    used += size
  }
  const list = kept.length ? kept.join(', ') + '.' : ''
  return { prompt: [list, closing].filter(Boolean).join(' '), kept }
}
export function vocabularyPrompt(settings: Settings, closing = ''): string {
  return vocabularyFit(settings, closing).prompt
}
export function sentenceContext(text: string, caret: number, limit = 280): string {
  const at = Math.max(0, Math.min(text.length, caret))
  const before = text.slice(Math.max(0, at - limit), at),
    after = text.slice(at, at + limit)
  const left = Math.max(
    before.lastIndexOf('\n'),
    before.lastIndexOf('.'),
    before.lastIndexOf('؟'),
    before.lastIndexOf('!')
  )
  const right = after.search(/[\n.!؟]/u)
  return (before.slice(left + 1) + (right < 0 ? after : after.slice(0, right + 1)))
    .trim()
    .slice(0, limit)
}
function scriptLanguage(text: string, fallback: string): string {
  const letters = text.match(/\p{L}/gu) ?? []
  if (!letters.length) return 'auto'
  const count = (p: RegExp): number => letters.filter((c) => p.test(c)).length / letters.length
  if (count(/\p{Script=Arabic}/u) > 0.65) return ['fa', 'ur'].includes(fallback) ? fallback : 'ar'
  if (count(/\p{Script=Latin}/u) > 0.65)
    return ['es', 'fr', 'de', 'it', 'pt', 'nl', 'tr', 'id'].includes(fallback) ? fallback : 'en'
  if (count(/[\p{Script=Hiragana}\p{Script=Katakana}]/u) > 0.1) return 'ja'
  if (count(/\p{Script=Han}/u) > 0.65) return fallback === 'ja' ? 'ja' : 'zh'
  if (count(/\p{Script=Hangul}/u) > 0.65) return 'ko'
  if (count(/\p{Script=Cyrillic}/u) > 0.65) return fallback === 'uk' ? 'uk' : 'ru'
  if (count(/\p{Script=Devanagari}/u) > 0.65) return 'hi'
  return 'auto'
}
export function correctionContext(
  snapshot: TextSnapshot | null,
  settings: Settings,
  target = ''
): { language: string; prompt: string } {
  const nearby = snapshot ? sentenceContext(snapshot.text, snapshot.start) : ''
  const culture = snapshot?.culture?.split('-')[0] ?? 'auto'
  const fallback = settings.language !== 'auto' ? settings.language : culture
  const selected = target || snapshot?.logicalSelected || snapshot?.selected || ''
  const language =
    settings.correctionLanguage !== 'context'
      ? settings.correctionLanguage
      : scriptLanguage(selected, fallback) !== 'auto'
        ? scriptLanguage(selected, fallback)
        : scriptLanguage(nearby, fallback) !== 'auto'
          ? scriptLanguage(nearby, fallback)
          : fallback || 'auto'
  const vocab = [settings.prompt, ...settings.dictionary.map((r) => r.to)]
    .filter(Boolean)
    .join(', ')
    .slice(0, 100)
  return { language, prompt: fitPrompt([vocab, nearby, selected].filter(Boolean).join('\n')) }
}
export function outputMatchesLanguage(text: string, language: string): boolean {
  const detected = scriptLanguage(text, language)
  if (detected === 'auto' || language === 'auto') return true
  if (['ar', 'fa', 'ur'].includes(language)) return ['ar', 'fa', 'ur'].includes(detected)
  if (language === 'en') return detected === 'en'
  return true
}
export function sameSnapshot(a: TextSnapshot, b: TextSnapshot, selection = true): boolean {
  return (
    a.hwnd === b.hwnd &&
    a.runtimeId === b.runtimeId &&
    a.text === b.text &&
    (!selection || (a.start === b.start && a.end === b.end && a.selected === b.selected))
  )
}
