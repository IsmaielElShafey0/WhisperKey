/**
 * Short tones marking each stage of a dictation.
 *
 * These matter most when the pill cannot be seen at all — over a game running
 * in exclusive fullscreen, nothing can draw on top, but sound still gets
 * through. Tones are synthesised with WebAudio so there are no asset files and
 * nothing is fetched. Each note is a soft struck tone — a sine with a quiet
 * octave above it and a natural decay — rather than a flat beep.
 */

type Cue = 'start' | 'stop' | 'done' | 'error'

interface Tone {
  hz: number
  /** Seconds from the start of the cue. */
  at: number
  /** How long the note rings, in milliseconds. */
  ms: number
}

/** Quiet enough to sit under a game, distinct enough to tell apart. */
const VOLUME = 0.08

const CUES: Record<Cue, Tone[]> = {
  // Rising: the microphone is open.
  start: [
    { hz: 659.25, at: 0, ms: 110 },
    { hz: 987.77, at: 0.065, ms: 160 }
  ],
  // Falling: recording finished, now transcribing.
  stop: [
    { hz: 987.77, at: 0, ms: 100 },
    { hz: 659.25, at: 0.06, ms: 150 }
  ],
  // Bright and short: the words arrived.
  done: [
    { hz: 1318.5, at: 0, ms: 90 },
    { hz: 1760, at: 0.055, ms: 200 }
  ],
  // Low and slower: something needs a look.
  error: [
    { hz: 392, at: 0, ms: 160 },
    { hz: 311.13, at: 0.14, ms: 240 }
  ]
}

let context: AudioContext | null = null

function audio(): AudioContext | null {
  try {
    if (!context) context = new AudioContext()
    // The pill window never receives a click, so the context can start
    // suspended on some Chromium builds.
    if (context.state === 'suspended') void context.resume()
    return context
  } catch {
    return null
  }
}

export function play(cue: Cue, volume = 0.7): void {
  const ctx = audio()
  if (!ctx || volume <= 0) return
  const peak = VOLUME * volume

  for (const tone of CUES[cue]) {
    const startAt = ctx.currentTime + 0.01 + tone.at
    const endAt = startAt + tone.ms / 1000

    // A fast attack and exponential fall reads as a chime; ramping from zero
    // avoids the click a hard-started sine makes.
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, startAt)
    gain.gain.linearRampToValueAtTime(peak, startAt + 0.008)
    gain.gain.exponentialRampToValueAtTime(0.0001, endAt)
    gain.connect(ctx.destination)

    for (const [multiple, level] of [
      [1, 1],
      [2, 0.18]
    ] as const) {
      const oscillator = ctx.createOscillator()
      oscillator.type = 'sine'
      oscillator.frequency.value = tone.hz * multiple
      const partial = ctx.createGain()
      partial.gain.value = level
      oscillator.connect(partial).connect(gain)
      oscillator.start(startAt)
      oscillator.stop(endAt + 0.02)
    }
  }
}
