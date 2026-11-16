import { useMemo, useState } from 'react'
import type { Settings, TranscriptEntry } from '@core/types'
import { countWords } from '@core/text'
import EntryRow from '../components/EntryRow'
import Icon from '../components/Icon'
import { useToast } from '../components/Toast'
import { groupByDay, matchRanges, number } from '../format'

interface HistoryViewProps {
  history: TranscriptEntry[]
  settings: Settings
  onChange: (history: TranscriptEntry[]) => void
  onOpenSettings: () => void
}

export default function HistoryView({
  history,
  settings,
  onChange,
  onOpenSettings
}: HistoryViewProps): JSX.Element {
  const toast = useToast()
  const [query, setQuery] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)

  const entries = useMemo(
    () =>
      query.trim()
        ? history.filter(
            (e) =>
              matchRanges(e.text, query).length > 0 ||
              (!!e.raw && matchRanges(e.raw, query).length > 0)
          )
        : history,
    [history, query]
  )
  const groups = useMemo(() => groupByDay(entries), [entries])

  async function remove(entry: TranscriptEntry): Promise<void> {
    try {
      onChange(await window.whisperkey.deleteHistory(entry.id))
      toast({
        message: 'Transcript deleted',
        action: {
          label: 'Undo',
          run: () => void window.whisperkey.restoreHistory([entry]).then(onChange)
        }
      })
    } catch {
      toast({ message: 'The transcript could not be deleted. Try again.', tone: 'error' })
    }
  }

  async function clearAll(): Promise<void> {
    const removed = history
    setConfirmClear(false)
    try {
      onChange(await window.whisperkey.deleteHistory())
      toast({
        message: `${number(removed.length)} transcripts deleted`,
        action: {
          label: 'Undo',
          run: () => void window.whisperkey.restoreHistory(removed).then(onChange)
        },
        duration: 8000
      })
    } catch {
      toast({ message: 'History could not be cleared. Try again.', tone: 'error' })
    }
  }

  async function exportAll(): Promise<void> {
    const result = await window.whisperkey.exportHistory()
    if (result.error) toast({ message: result.error, tone: 'error' })
    else if (result.path)
      toast({
        message: 'History exported',
        action: { label: 'Show file', run: () => window.whisperkey.reveal(result.path!) }
      })
  }

  function copy(entry: TranscriptEntry): void {
    void window.whisperkey.copy(entry.text)
    toast({ message: 'Copied' })
  }

  const words = useMemo(() => entries.reduce((sum, e) => sum + countWords(e.text), 0), [entries])

  return (
    <main className="view">
      <div className="section">
        <div className="inline">
          <label className="search">
            <Icon name="search" />
            <span className="visually-hidden">Search history</span>
            <input
              className="input"
              type="search"
              aria-label="Search history"
              spellCheck={false}
              placeholder="Search your words"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => event.key === 'Escape' && setQuery('')}
            />
          </label>
          <button
            type="button"
            className="button"
            onClick={() => void exportAll()}
            disabled={!history.length}
            title="Save every transcript to a text or Markdown file"
          >
            <Icon name="export" />
            Export
          </button>
        </div>
        <div className="section__head">
          <span className="section__note">
            {query
              ? `${number(entries.length)} of ${number(history.length)} match`
              : `${number(history.length)} ${history.length === 1 ? 'transcript' : 'transcripts'}, ${number(words)} words`}
          </span>
          {history.length > 0 && !confirmClear && (
            <button
              type="button"
              className="button button--small button--quiet"
              onClick={() => setConfirmClear(true)}
            >
              <Icon name="trash" />
              Clear all
            </button>
          )}
        </div>
        {confirmClear && (
          <div className="confirm" role="alertdialog" aria-label="Delete all transcripts">
            <span className="confirm__text">
              Delete all {number(history.length)} transcripts from this computer?
            </span>
            <button
              type="button"
              className="button button--small button--quiet"
              onClick={() => setConfirmClear(false)}
            >
              Keep
            </button>
            <button
              type="button"
              className="button button--small button--danger"
              onClick={() => void clearAll()}
            >
              Delete all
            </button>
          </div>
        )}
      </div>

      {!settings.historyEnabled && (
        <div className="banner">
          <Icon name="pause" />
          <span className="banner__text">
            <strong>History is paused</strong>
            New dictations are pasted but not saved here.
          </span>
          <button type="button" className="button button--small" onClick={onOpenSettings}>
            Settings
          </button>
        </div>
      )}

      {entries.length === 0 ? (
        <div className="empty">
          <Icon name={query ? 'search' : 'history'} />
          <strong>{query ? 'No matches' : 'No transcripts yet'}</strong>
          <span>
            {query
              ? 'Nothing close to that either. Try a shorter word.'
              : 'Everything you dictate is kept here, on this computer, so you can copy it again later.'}
          </span>
        </div>
      ) : (
        <div>
          {groups.map((group) => (
            <section key={group.day} aria-label={group.day}>
              <h2 className="day">
                {group.day}
                <span>
                  {group.entries.length} {group.entries.length === 1 ? 'entry' : 'entries'}
                </span>
              </h2>
              <ul className="list">
                {group.entries.map((entry) => (
                  <EntryRow
                    key={entry.id}
                    entry={entry}
                    query={query}
                    onCopy={copy}
                    onDelete={(e) => void remove(e)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </main>
  )
}
