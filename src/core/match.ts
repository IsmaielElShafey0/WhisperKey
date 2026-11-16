/**
 * Finding the word a person just said inside text that is already on screen.
 *
 * This has to be forgiving. The word being corrected is usually one Whisper got
 * wrong in the first place, and reading it back aloud can produce a third
 * spelling again — so an exact string comparison would fail most of the time.
 *
 * Pure string work, no platform APIs, so it is testable on its own and carries
 * over to any future mobile version.
 */

/** Arabic diacritics, which speech-to-text emits inconsistently. */
const ARABIC_MARKS = /[\u064b-\u065f\u0670\u0640]/g

/** Everything that could wrap a word without being part of it. */
const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu

export function normalize(value: string): string {
  return (
    value
      .toLowerCase()
      .normalize('NFKD')
      // Latin accents: strip the combining marks NFKD just split off.
      .replace(/[̀-ͯ]/g, '')
      .replace(ARABIC_MARKS, '')
      // Alef, teh marbuta and alef maqsura vary by writer and by transcription.
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(EDGE_PUNCTUATION, '')
      .trim()
  )
}

export interface Token {
  /** The word exactly as it appears in the document. */
  raw: string
  start: number
  end: number
}

export function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  const pattern = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’_-]*/gu
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    tokens.push({ raw: match[0], start: match.index, end: match.index + match[0].length })
  }
  return tokens
}

/** Levenshtein distance, capped implicitly by the strings' lengths. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length

  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  let current = new Array<number>(b.length + 1)

  for (let i = 1; i <= a.length; i++) {
    current[0] = i
    for (let j = 1; j <= b.length; j++) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, substitution)
    }
    ;[previous, current] = [current, previous]
  }
  return previous[b.length]
}

/**
 * How wrong a word may be and still count. Short words get almost no slack —
 * "on" and "in" are one edit apart but are not the same word.
 */
function tolerance(length: number): number {
  if (length <= 3) return 0
  if (length <= 5) return 1
  return Math.floor(length * 0.34)
}

/** All plausible occurrences, ranked by confidence then distance from the caret. */
export function findCandidates(
  text: string,
  spoken: string,
  caret: number
): import('./types').Candidate[] {
  const target = normalize(spoken)
  if (!target || target.length > 120) return []
  const tokens = tokenize(text)
  const words = target.split(/\s+/).length
  const matches: import('./types').Candidate[] = []
  for (const size of [words, words - 1, words + 1].filter((n) => n > 0 && n <= 8)) {
    for (let i = 0; i + size <= tokens.length; i++) {
      const start = tokens[i].start,
        end = tokens[i + size - 1].end
      const raw = text.slice(start, end),
        candidate = normalize(raw)
      if (
        Math.abs(candidate.length - target.length) >
        tolerance(Math.max(candidate.length, target.length))
      )
        continue
      const distance = editDistance(candidate, target)
      if (distance > tolerance(Math.max(candidate.length, target.length))) continue
      matches.push({
        text: raw,
        start,
        end,
        score: 1 - distance / Math.max(candidate.length, target.length),
        context: text.slice(Math.max(0, start - 35), Math.min(text.length, end + 35))
      })
    }
  }
  const best = Math.max(...matches.map((m) => m.score))
  const ranked = matches
    .filter((m) => m.score >= best - 0.035)
    .sort((a, b) => b.score - a.score || Math.abs(a.start - caret) - Math.abs(b.start - caret))
  // Neighbouring window sizes find the same place twice ("server" and "the
  // server"); offer each place in the document once, at its best reading.
  const chosen: import('./types').Candidate[] = []
  for (const m of ranked) {
    if (chosen.some((c) => m.start < c.end && c.start < m.end)) continue
    chosen.push(m)
    if (chosen.length === 8) break
  }
  return chosen
}
