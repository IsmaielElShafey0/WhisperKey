import { useSyncExternalStore } from 'react'
import { SPEECH_MAX_PARTS, speechParts } from '@core/speech'

/**
 * Reads text aloud through Groq's voices, one reading at a time for the whole
 * window. Long text is fetched part by part; the next part loads while the
 * current one plays, so there is no gap between them.
 */
export interface SpeakerState {
  /** Which button started the reading in progress. */
  id: string | null
  phase: 'idle' | 'loading' | 'playing'
}

const IDLE: SpeakerState = { id: null, phase: 'idle' }
let state: SpeakerState = IDLE
let run = 0
let context: AudioContext | null = null
let player: AudioBufferSourceNode | null = null
const listeners = new Set<() => void>()

function set(next: SpeakerState): void {
  state = next
  listeners.forEach((listener) => listener())
}

export function stopSpeaking(): void {
  run++
  try {
    player?.stop()
  } catch {
    /* already finished */
  }
  player = null
  if (state.phase !== 'idle') window.whisperkey.stopSpeaking()
  set(IDLE)
}

/**
 * Decoded and played with WebAudio, like the sound cues, so the page's
 * content-security policy never has to allow media from blob: addresses.
 */
async function play(audio: ArrayBuffer, volume: number): Promise<void> {
  if (!context) context = new AudioContext()
  if (context.state === 'suspended') await context.resume()
  let buffer: AudioBuffer
  try {
    buffer = await context.decodeAudioData(audio.slice(0))
  } catch {
    throw new Error('The audio Groq sent could not be played.')
  }
  const source = context.createBufferSource()
  const gain = context.createGain()
  gain.gain.value = volume
  source.buffer = buffer
  source.connect(gain).connect(context.destination)
  player = source
  await new Promise<void>((resolve) => {
    source.onended = () => resolve()
    source.start()
  })
}

export interface SpeakOutcome {
  error?: string
  /** The text was longer than one reading allows, so only its start was read. */
  shortened?: boolean
}

/** Read `text` aloud. Resolves when the reading ends, is stopped, or fails. */
export async function speakText(id: string, text: string, volume = 1): Promise<SpeakOutcome> {
  stopSpeaking()
  const all = speechParts(text)
  const parts = all.slice(0, SPEECH_MAX_PARTS)
  if (!parts.length) return {}
  const mine = ++run
  set({ id, phase: 'loading' })
  const fetchPart = (index: number): ReturnType<typeof window.whisperkey.speak> | null =>
    index < parts.length ? window.whisperkey.speak(parts[index]) : null
  try {
    let pending = fetchPart(0)
    for (let i = 0; pending; i++) {
      const reply = await pending
      if (mine !== run) return {}
      if (reply.stopped) break
      if (reply.error || !reply.audio)
        return { error: [reply.error ?? 'Reading aloud failed.', reply.hint].filter(Boolean).join(' ') }
      pending = fetchPart(i + 1)
      // A part that fails while the one before it is still playing is reported
      // when its turn comes, not as an unhandled rejection.
      pending?.catch(() => undefined)
      set({ id, phase: 'playing' })
      await play(reply.audio, volume)
      if (mine !== run) return {}
    }
    return { shortened: all.length > parts.length }
  } catch (error) {
    return mine === run
      ? { error: error instanceof Error ? error.message : 'Reading aloud failed.' }
      : {}
  } finally {
    if (mine === run) {
      player = null
      set(IDLE)
    }
  }
}

export function useSpeaker(): SpeakerState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
    () => IDLE
  )
}
