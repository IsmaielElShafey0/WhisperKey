import type { AppState } from '@core/types'
import { languageName } from '../format'
import Icon, { type IconName } from './Icon'

interface SessionPanelProps {
  state: AppState
  onCopy?: (text: string) => void
}

function iconFor(state: AppState): IconName {
  if (state.phase === 'error') return 'alert'
  if (state.phase === 'done') return state.pendingInsert ? 'enter' : 'check'
  if (state.phase === 'choosing' || state.phase === 'waiting') return 'replace'
  return 'mic'
}

/** Mark the matched word inside its surrounding sentence. */
function Context({ context, word }: { context: string; word: string }): JSX.Element {
  const at = context.toLocaleLowerCase().indexOf(word.toLocaleLowerCase())
  if (at < 0) return <>{context}</>
  return (
    <>
      {context.slice(0, at)}
      <mark>{context.slice(at, at + word.length)}</mark>
      {context.slice(at + word.length)}
    </>
  )
}

/**
 * What happened to the last recording and what can still be done about it:
 * which word is being replaced, which occurrences are on offer, the result and
 * its recovery actions. The floating pill shows the same state in brief.
 */
export default function SessionPanel({ state, onCopy }: SessionPanelProps): JSX.Element {
  const correcting = state.purpose.startsWith('correction')
  const language = languageName(state.language)
  const copy = (): void => {
    void window.whisperkey.copy(state.resultText)
    onCopy?.(state.resultText)
  }
  return (
    <section className="session" aria-label="Last recording">
      <div className="session__head">
        <Icon name={iconFor(state)} />
        <span className="session__message" role="status" aria-live="polite">
          {state.message}
        </span>
        {state.polished && (
          <span className="tag" title="Punctuation and filler words were tidied by AI clean-up">
            <Icon name="wand" />
            Cleaned up
          </span>
        )}
        {language && <span className="tag">{language}</span>}
      </div>

      {state.target && state.phase === 'done' && correcting && state.resultText ? (
        <p className="swap">
          <bdi className="swap__from">{state.target}</bdi>
          <span className="muted">became</span>
          <bdi className="swap__to">{state.resultText}</bdi>
        </p>
      ) : (
        state.target &&
        state.phase !== 'choosing' && (
          <p className="swap">
            <span className="muted">Replacing</span>
            <bdi className="swap__target">{state.target}</bdi>
          </p>
        )
      )}

      {state.hint && <p className="session__hint">{state.hint}</p>}

      {state.resultText && !(correcting && state.phase === 'done') && (
        <p className="session__result" dir="auto">
          {state.resultText}
        </p>
      )}

      {state.phase === 'choosing' && (
        <div className="choices">
          {state.candidates.map((candidate, index) => (
            <button
              type="button"
              className="choice"
              key={candidate.start + ':' + candidate.end}
              onClick={() => window.whisperkey.choose(index)}
              title={'Ctrl + Alt + ' + (index + 1)}
            >
              <kbd aria-hidden="true">{index + 1}</kbd>
              <span className="choice__context" dir="auto">
                <Context context={candidate.context} word={candidate.text} />
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="actions">
        {state.canRetry && (
          <button
            type="button"
            className="button button--primary button--small"
            onClick={() => window.whisperkey.retry()}
          >
            <Icon name="retry" />
            Retry audio
          </button>
        )}
        {state.pendingInsert && (
          <button
            type="button"
            className="button button--primary button--small"
            onClick={() => window.whisperkey.insert()}
            title="Return to the original field, then press Ctrl + Alt + Enter"
          >
            <Icon name="enter" />
            Insert in original field
          </button>
        )}
        {state.resultText && (
          <button type="button" className="button button--small" onClick={copy}>
            <Icon name="copy" />
            Copy result
          </button>
        )}
        {state.canUndo && (
          <button
            type="button"
            className="button button--small"
            onClick={() => window.whisperkey.undo()}
            title="Return to the unchanged field, then press Ctrl + Alt + Z"
          >
            <Icon name="undo" />
            Undo correction
          </button>
        )}
        {!['idle', 'done'].includes(state.phase) && (
          <button
            type="button"
            className="button button--small button--quiet"
            onClick={() => window.whisperkey.cancel()}
          >
            {state.canRetry ? 'Discard audio' : 'Cancel'}
          </button>
        )}
        {state.phase === 'done' && (
          <button
            type="button"
            className="button button--small button--quiet"
            onClick={() => window.whisperkey.cancel()}
          >
            Dismiss
          </button>
        )}
      </div>
    </section>
  )
}
