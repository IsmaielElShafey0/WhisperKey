import { useEffect, useRef, useState } from 'react'
import { useDictation } from './useDictation'
import { DEFAULT_SETTINGS, type AppState, type Settings } from '@core/types'
import { countWords } from '@core/text'
import { languageLabel } from '@core/models'
import './pill.css'

/** Long words would push the pill wider than the window it lives in. */
function clip(word: string, max = 22): string {
  return word.length > max ? `${word.slice(0, max - 1)}…` : word
}

function formatElapsed(seconds: number): string {
  const total = Math.floor(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function prettyKeys(accelerator: string): string {
  return accelerator
    .split('+')
    .map((part) => (part === 'Control' ? 'Ctrl' : part === 'Super' ? 'Win' : part))
    .join(' + ')
}

function Glyph({ name }: { name: 'check' | 'alert' | 'wand' | 'enter' }): JSX.Element {
  return (
    <svg className={`glyph glyph--${name}`} viewBox="0 0 24 24" aria-hidden="true">
      {name === 'check' && <path d="M6.5 12.5 10.5 16.5 17.5 8" />}
      {name === 'alert' && <path d="M12 7v6.5M12 16.9v.1" />}
      {name === 'wand' && <path d="M5 19 14.5 9.5M16.5 4v3M15 5.5h3M18.5 11v2.5M17.25 12.25h2.5" />}
      {name === 'enter' && <path d="M17.5 6v5a2.5 2.5 0 0 1-2.5 2.5H7M10 10.5 7 13.5l3 3" />}
    </svg>
  )
}

/** The last two seconds of the microphone, newest on the right. */
function Wave({ levels, live }: { levels: number[]; live: boolean }): JSX.Element {
  return (
    <div className={live ? 'wave wave--live' : 'wave'} aria-hidden="true">
      {levels.map((level, index) => (
        <span
          key={index}
          style={{
            height: `${live ? 3 + Math.min(1, level * 1.25) * 25 : 3}px`,
            opacity: live ? 0.35 + (index / levels.length) * 0.65 : 0.3
          }}
        />
      ))}
    </div>
  )
}

function Spinner(): JSX.Element {
  return (
    <svg className="spinner" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" />
    </svg>
  )
}

function IconButton({
  label,
  onClick,
  kind
}: {
  label: string
  onClick: () => void
  kind: 'stop' | 'close'
}): JSX.Element {
  return (
    <button
      type="button"
      className={`pill__icon pill__icon--${kind}`}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {kind === 'stop' ? (
          <rect x="7.5" y="7.5" width="9" height="9" rx="2" />
        ) : (
          <path d="M7.5 7.5l9 9M16.5 7.5l-9 9" />
        )}
      </svg>
    </button>
  )
}

/** Buttons the expanded card offers, in the order they matter. */
function actions(state: AppState): Array<{ label: string; primary?: boolean; run: () => void }> {
  const list: Array<{ label: string; primary?: boolean; run: () => void }> = []
  if (state.canRetry)
    list.push({ label: 'Retry audio', primary: true, run: () => window.whisperkey.retry() })
  if (state.pendingInsert)
    list.push({ label: 'Insert', primary: true, run: () => window.whisperkey.insert() })
  if (state.resultText && (state.pendingInsert || state.canRetry))
    list.push({ label: 'Copy', run: () => void window.whisperkey.copy(state.resultText) })
  if (state.canRetry || state.pendingInsert || state.phase === 'choosing')
    list.push({
      label: state.canRetry ? 'Discard audio' : 'Cancel',
      run: () => window.whisperkey.cancel()
    })
  return list
}

export default function PillOverlay(): JSX.Element | null {
  const { state, levels, elapsed } = useDictation()
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)

  useEffect(() => {
    void window.whisperkey.getSettings().then(setSettings)
    return window.whisperkey.onSettings(setSettings)
  }, [])

  // The window is anchored to the screen edge the person chose; so is the capsule.
  useEffect(() => {
    document.body.classList.toggle('pill-top', settings.pillPosition === 'top')
  }, [settings.pillPosition])

  // The window passes clicks through except over the capsule, so it has to say
  // when the pointer arrives and leaves. Tracking moves on the whole document
  // also covers the capsule being swapped for a card under a still pointer.
  const inside = useRef(false)
  useEffect(() => {
    const report = (now: boolean): void => {
      if (now === inside.current) return
      inside.current = now
      window.whisperkey.pointer(now)
    }
    const onMove = (event: MouseEvent): void =>
      report(event.target instanceof Element && !!event.target.closest('.pill'))
    const onLeave = (): void => report(false)
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseleave', onLeave)
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseleave', onLeave)
    }
  }, [])
  useEffect(() => {
    // Hidden again: the main process has made the window click-through.
    if (state.phase === 'idle') inside.current = false
  }, [state.phase])

  if (state.phase === 'idle') return null

  const correcting = state.purpose.startsWith('correction')
  const cancel = (): void => window.whisperkey.cancel()
  const buttons = actions(state)
  // The capsule only grows when there is something to choose or act on.
  const expanded = state.phase === 'choosing' || state.canRetry || state.pendingInsert
  const keys = prettyKeys(correcting ? settings.correctionHotkey : settings.hotkey)

  if (!expanded) {
    if (state.phase === 'starting' || state.phase === 'recording') {
      const live = state.phase === 'recording'
      return (
        <div className={`pill pill--${state.phase}`} role="status" aria-live="polite">
          <span className={live ? 'rec rec--live' : 'rec'} aria-hidden="true" />
          <Wave levels={levels} live={live} />
          <span className="pill__label">{live ? state.message : 'Starting…'}</span>
          {live && !correcting && <span className="pill__time">{formatElapsed(elapsed)}</span>}
          <span className="pill__divider" aria-hidden="true" />
          {live && (
            <IconButton
              kind="stop"
              label="Finish recording"
              onClick={() => window.whisperkey.finish()}
            />
          )}
          <IconButton kind="close" label="Cancel (Esc)" onClick={cancel} />
        </div>
      )
    }

    if (state.phase === 'stopping' || state.phase === 'transcribing') {
      return (
        <div className="pill pill--busy" role="status" aria-live="polite">
          <Spinner />
          <span className="pill__label">{state.message}</span>
          <span className="pill__divider" aria-hidden="true" />
          <IconButton kind="close" label="Cancel (Esc)" onClick={cancel} />
        </div>
      )
    }

    if (state.phase === 'waiting') {
      return (
        <div className="pill pill--waiting" role="status" aria-live="polite">
          <Glyph name="wand" />
          <span className="swap">
            <span className="swap__word">{clip(state.target || 'the word')}</span>
            <span className="pill__muted">{keys}, then say the new word</span>
          </span>
          <span className="pill__divider" aria-hidden="true" />
          <IconButton kind="close" label="Cancel (Esc)" onClick={cancel} />
        </div>
      )
    }

    if (state.phase === 'done') {
      const words = countWords(state.resultText)
      return (
        <div className="pill pill--done" role="status" aria-live="polite">
          <Glyph name="check" />
          {correcting && state.target && state.resultText ? (
            <span className="swap">
              <span className="swap__old">{clip(state.target, 16)}</span>
              <span className="pill__muted">to</span>
              <span className="swap__word">{clip(state.resultText, 18)}</span>
            </span>
          ) : (
            <>
              <span className="pill__label">{state.message}</span>
              {words > 0 && state.purpose === 'dictate' && (
                <span className="pill__muted">
                  {words} {words === 1 ? 'word' : 'words'}
                  {state.polished ? ', cleaned up' : ''}
                </span>
              )}
            </>
          )}
          <span className="pill__divider" aria-hidden="true" />
          <IconButton kind="close" label="Dismiss" onClick={cancel} />
        </div>
      )
    }

    return (
      <div className="pill pill--error" role="alert">
        <Glyph name="alert" />
        <span className="pill__label">{state.message || 'Something went wrong'}</span>
        <span className="pill__divider" aria-hidden="true" />
        <IconButton kind="close" label="Dismiss" onClick={cancel} />
      </div>
    )
  }

  return (
    <div className="pill pill--card" role="status" aria-live="polite">
      <div className="pill__row">
        <Glyph name={state.phase === 'error' ? 'alert' : state.pendingInsert ? 'enter' : 'wand'} />
        <span className="pill__label">{state.message}</span>
        {state.language !== 'auto' && (
          <span className="pill__badge">{languageLabel(state.language)}</span>
        )}
      </div>

      {state.target && state.phase !== 'choosing' && (
        <span className="pill__hint">Replacing “{clip(state.target, 28)}”</span>
      )}
      {state.hint && <span className="pill__hint">{state.hint}</span>}

      {state.phase === 'choosing' && (
        <div className="pill__choices">
          {state.candidates.map((candidate, index) => (
            <button
              type="button"
              className="pill__choice"
              key={candidate.start + ':' + candidate.end}
              onClick={() => window.whisperkey.choose(index)}
              title={'Ctrl + Alt + ' + (index + 1)}
            >
              <span className="pill__index">{index + 1}</span>
              <span dir="auto">{candidate.context}</span>
            </button>
          ))}
        </div>
      )}

      {buttons.length > 0 && (
        <div className="pill__actions">
          {buttons.map((button) => (
            <button
              type="button"
              key={button.label}
              className={button.primary ? 'pill__button pill__button--primary' : 'pill__button'}
              onClick={button.run}
            >
              {button.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
