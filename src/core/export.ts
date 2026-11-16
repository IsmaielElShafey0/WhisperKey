import type { TranscriptEntry } from './types'

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric'
})
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })

/**
 * History as a document a person would want to read: oldest first, grouped by
 * day, one paragraph per dictation. Markdown when the file name asks for it.
 */
export function formatHistory(
  entries: TranscriptEntry[],
  markdown: boolean,
  now = Date.now()
): string {
  const ordered = [...entries].sort((a, b) => a.at - b.at)
  const lines: string[] = [
    markdown ? '# WhisperKey history' : 'WhisperKey history',
    `Exported ${dayFormat.format(now)}, ${ordered.length} ${
      ordered.length === 1 ? 'entry' : 'entries'
    }.`
  ]
  let day = ''
  for (const entry of ordered) {
    const heading = dayFormat.format(entry.at)
    if (heading !== day) {
      day = heading
      lines.push('', markdown ? `## ${heading}` : heading)
    }
    const time = timeFormat.format(entry.at)
    const text = entry.text.replace(/\r\n?/g, '\n').trim()
    lines.push('', markdown ? `**${time}** ${text}` : `${time}  ${text}`)
  }
  return lines.join('\n') + '\n'
}
