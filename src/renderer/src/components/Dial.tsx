import { useEffect, useRef } from 'react'
import type { Phase } from '@core/types'
import Icon from './Icon'

const TICKS = 60
const SIZE = 184
const CENTER = SIZE / 2
/** Ticks start just outside the 112 px orb. */
const INNER = 66
const REST = 2.5
const REACH = 17

function point(i: number, radius: number): [number, number] {
  const angle = (i / TICKS) * Math.PI * 2 - Math.PI / 2
  return [CENTER + radius * Math.cos(angle), CENTER + radius * Math.sin(angle)]
}

type Mode = 'idle' | 'live' | 'busy' | 'done'

function modeOf(phase: Phase): Mode {
  if (phase === 'starting' || phase === 'recording') return 'live'
  if (phase === 'stopping' || phase === 'transcribing') return 'busy'
  if (phase === 'done') return 'done'
  return 'idle'
}

/**
 * The record button and its bezel: sixty ticks that rest as a quiet ring and,
 * while recording, trace the last three seconds of your voice around the dial —
 * newest at twelve o'clock. While Groq works, a highlight circles it instead.
 */
export default function Dial({
  phase,
  disabled,
  label,
  onPress
}: {
  phase: Phase
  disabled?: boolean
  label: string
  onPress: () => void
}): JSX.Element {
  const svg = useRef<SVGSVGElement>(null)
  const mode = modeOf(phase)
  const modeRef = useRef(mode)
  modeRef.current = mode

  useEffect(() => {
    const lines = Array.from(svg.current?.querySelectorAll('line') ?? [])
    if (!lines.length) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const history = new Array<number>(TICKS).fill(0)
    let latest = 0,
      smooth = 0,
      head = 0,
      sweep = 0,
      glow = 0,
      previous: Mode = modeRef.current,
      last = 0,
      frame = 0
    const off = window.whisperkey.onLevel((level) => {
      latest = level
    })
    const set = (i: number, length: number, opacity: number): void => {
      const [x1, y1] = point(i, INNER)
      const [x2, y2] = point(i, INNER + length)
      const line = lines[i]
      line.setAttribute('x1', x1.toFixed(2))
      line.setAttribute('y1', y1.toFixed(2))
      line.setAttribute('x2', x2.toFixed(2))
      line.setAttribute('y2', y2.toFixed(2))
      line.setAttribute('opacity', opacity.toFixed(3))
    }
    const draw = (time: number): void => {
      frame = requestAnimationFrame(draw)
      if (time - last < 45) return
      last = time
      const current = modeRef.current
      if (current !== previous) {
        if (current === 'done') glow = 1
        if (current === 'live') history.fill(0)
        previous = current
      }
      if (current === 'live') {
        // Rise fast, fall slower, so syllables read as shapes rather than flicker.
        smooth = latest > smooth ? latest : smooth * 0.72 + latest * 0.28
        head = (head + 1) % TICKS
        history[head] = smooth
        latest *= 0.6
        for (let i = 0; i < TICKS; i++) {
          const level = reduce ? smooth : history[(head - i + TICKS) % TICKS]
          set(i, REST + level * REACH, 0.3 + level * 0.7)
        }
        return
      }
      if (current === 'busy') {
        sweep = (sweep + (reduce ? 0 : 1.6)) % TICKS
        for (let i = 0; i < TICKS; i++) {
          const distance = Math.min(Math.abs(i - sweep), TICKS - Math.abs(i - sweep))
          const near = Math.max(0, 1 - distance / 9)
          set(i, REST + near * near * 8, 0.22 + near * 0.78)
        }
        return
      }
      glow = current === 'done' ? glow * 0.93 : 0
      for (let i = 0; i < TICKS; i++) set(i, REST + glow * 4, 0.24 + glow * 0.6)
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      off()
    }
  }, [])

  const icon = mode === 'live' ? 'stop' : 'mic'
  return (
    <div className={`dial dial--${mode}`}>
      <svg ref={svg} className="dial__ticks" viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
        {Array.from({ length: TICKS }, (_, i) => {
          const [x1, y1] = point(i, INNER)
          const [x2, y2] = point(i, INNER + REST)
          return (
            <line
              key={i}
              x1={x1.toFixed(2)}
              y1={y1.toFixed(2)}
              x2={x2.toFixed(2)}
              y2={y2.toFixed(2)}
              opacity={0.24}
            />
          )
        })}
      </svg>
      <button
        type="button"
        className="dial__orb"
        onClick={onPress}
        disabled={disabled}
        aria-label={label}
        title={label}
      >
        <Icon name={icon} />
      </button>
    </div>
  )
}
