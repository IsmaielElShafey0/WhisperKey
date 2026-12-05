import { useState } from 'react'
import type { TranscriptEntry } from '@core/types'
import { clock, highlight, languageName, modelName, outcomeLabel, relativeTime } from '../format'
import Icon, { type IconName } from './Icon'
import SpeakButton from './SpeakButton'

function outcomeIcon(outcome: string): IconName {
  if (/paste|insert/i.test(outcome)) return 'check'
  if (/cop/i.test(outcome)) return 'copy'
  if (/replac/i.test(outcome)) return 'replace'
  if (/pad/i.test(outcome)) return 'mic'
  return 'history'
}

/** One transcript: the words first, then what happened to them, then actions on hover. */
export default function EntryRow({
  entry,
  query = '',
  relative = false,
  onCopy,
  onDelete
}: {
  entry: TranscriptEntry
  query?: string
  /** "3 min ago" instead of a clock time, for the short list on Home. */
  relative?: boolean
  onCopy: (entry: TranscriptEntry) => void
  onDelete?: (entry: TranscriptEntry) => void
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const [original, setOriginal] = useState(false)
  const outcome = outcomeLabel(entry)
  const language = languageName(entry.language)
  return (
    <li className={open ? 'entry entry--open' : 'entry'}>
      <button
        type="button"
        className="entry__text"
        dir="auto"
        aria-expanded={open}
        onClick={() => {
          // Let people select text in an open entry without it closing.
          if (open && window.getSelection()?.toString()) return
          setOpen((value) => !value)
        }}
      >
        {highlight(entry.text, query).map((part, i) =>
          part.hit ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>
        )}
      </button>
      <div className="entry__meta">
        <span title={new Date(entry.at).toLocaleString()}>
          {relative ? relativeTime(entry.at) : clock(entry.at)}
        </span>
        <span>
          <Icon name={outcomeIcon(outcome)} />
          {outcome}
        </span>
        {language && <span>{language}</span>}
        {open && entry.model && !entry.purpose?.startsWith('correction') && (
          <span title="The speech model that transcribed this">{modelName(entry.model)}</span>
        )}
        {entry.raw && (
          <button
            type="button"
            className="link"
            aria-expanded={original}
            onClick={() => setOriginal((value) => !value)}
          >
            {original ? 'Hide original' : 'Cleaned up'}
          </button>
        )}
        {!!entry.ms && <span title="Time Groq took to answer">{(entry.ms / 1000).toFixed(1)} s</span>}
      </div>
      {original && entry.raw && (
        <p className="entry__original" dir="auto">
          {entry.raw}
        </p>
      )}
      <div className="entry__actions">
        <SpeakButton id={'entry-' + entry.id} text={entry.text} />
        <button
          type="button"
          className="button button--small button--icon button--quiet"
          aria-label="Copy transcript"
          title="Copy"
          onClick={() => onCopy(entry)}
        >
          <Icon name="copy" />
        </button>
        {onDelete && (
          <button
            type="button"
            className="button button--small button--icon button--quiet"
            aria-label="Delete transcript"
            title="Delete"
            onClick={() => onDelete(entry)}
          >
            <Icon name="trash" />
          </button>
        )}
      </div>
    </li>
  )
}
