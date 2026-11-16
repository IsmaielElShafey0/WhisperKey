import { useEffect, useState } from 'react'
import Keys from './Keys'

interface HotkeyFieldProps {
  value: string
  label: string
  onChange: (accelerator: string) => void
}

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta'])

/** Turn a KeyboardEvent's physical key into an Electron accelerator token. */
function keyToken(event: KeyboardEvent): string | null {
  const { code } = event
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code
  const named: Record<string, string> = {
    Space: 'Space',
    Enter: 'Return',
    Backquote: '`',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Insert: 'Insert',
    Delete: 'Delete',
    Tab: 'Tab'
  }
  return named[code] ?? null
}

function modifiers(event: KeyboardEvent): string[] {
  const parts: string[] = []
  if (event.ctrlKey) parts.push('Control')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  if (event.metaKey) parts.push('Super')
  return parts
}

function toAccelerator(event: KeyboardEvent): string | null {
  const key = keyToken(event)
  if (!key) return null
  const parts = modifiers(event)
  // A bare letter would hijack normal typing, so require a modifier for
  // anything that is not a function key.
  if (parts.length === 0 && !/^F\d+$/.test(key)) return null
  parts.push(key)
  return parts.join('+')
}

export default function HotkeyField({ value, label, onChange }: HotkeyFieldProps): JSX.Element {
  const [listening, setListening] = useState(false)
  const [held, setHeld] = useState<string[]>([])

  useEffect(() => {
    if (!listening) return
    window.whisperkey.suspendHotkeys(true)
    return () => window.whisperkey.suspendHotkeys(false)
  }, [listening])

  useEffect(() => {
    if (!listening) {
      setHeld([])
      return
    }
    const onKey = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      if (event.type === 'keyup') {
        setHeld(modifiers(event))
        return
      }
      if (event.key === 'Escape') {
        setListening(false)
        return
      }
      // Show the modifiers as they go down; a modifier alone is not a shortcut.
      setHeld(modifiers(event))
      if (MODIFIER_KEYS.has(event.key)) return
      const accelerator = toAccelerator(event)
      if (!accelerator) return
      window.whisperkey.suspendHotkeys(false)
      onChange(accelerator)
      setListening(false)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
    }
  }, [listening, onChange])

  return (
    <button
      type="button"
      className={listening ? 'hotkey hotkey--listening' : 'hotkey'}
      aria-label={listening ? `Press a new shortcut for ${label}` : `${label}. Change shortcut`}
      onClick={() => setListening((current) => !current)}
      onBlur={() => setListening(false)}
    >
      {listening ? (
        held.length ? (
          <>
            <Keys combo={held.join('+')} small />
            <span className="hotkey__prompt">now a key</span>
          </>
        ) : (
          <span className="hotkey__prompt">Press the new shortcut. Esc cancels.</span>
        )
      ) : (
        <>
          <Keys combo={value} small />
          <span className="hotkey__edit">Change</span>
        </>
      )}
    </button>
  )
}
