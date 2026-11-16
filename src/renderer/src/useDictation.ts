import { useEffect, useRef, useState } from 'react'
import { CaptureController } from '@core/capture'
import { MediaRecorderRecorder } from '@core/recorder'
import { INITIAL_STATE, type AppState, type CaptureCommand } from '@core/types'
import { play } from './feedback'

/** How many recent level samples the pill's waveform shows. */
export const WAVE_SAMPLES = 28
const SAMPLE_MS = 60

export function useDictation(): {
  state: AppState
  levels: number[]
  elapsed: number
} {
  const [state, setState] = useState<AppState>(INITIAL_STATE)
  const [levels, setLevels] = useState<number[]>(() => new Array(WAVE_SAMPLES).fill(0))
  const [elapsed, setElapsed] = useState(0)
  const command = useRef<CaptureCommand | null>(null)
  useEffect(() => {
    let meterTimer: ReturnType<typeof setInterval> | null = null
    let limitTimer: ReturnType<typeof setTimeout> | null = null
    let previousPhase = INITIAL_STATE.phase
    const clearMeter = (): void => {
      if (meterTimer) clearInterval(meterTimer)
      if (limitTimer) clearTimeout(limitTimer)
      meterTimer = null
      limitTimer = null
      setLevels(new Array(WAVE_SAMPLES).fill(0))
    }
    const cue = (type: Parameters<typeof play>[0]): void => {
      if (command.current?.soundFeedback) play(type, command.current.soundVolume)
    }
    const controller = new CaptureController({
      create: (failed) => new MediaRecorderRecorder(command.current?.microphoneId, failed),
      ready: (id) => {
        const started = Date.now()
        clearMeter()
        meterTimer = setInterval(() => {
          const level = controller.level()
          setLevels((list) => [...list.slice(1), level])
          setElapsed((Date.now() - started) / 1000)
          // The main window's dial mirrors the microphone while it is open.
          window.whisperkey.level(level)
        }, SAMPLE_MS)
        limitTimer = setTimeout(() => void controller.stop(id), 10 * 60000)
        cue('start')
        window.whisperkey.recording(id)
      },
      completed: (id, audio) => {
        clearMeter()
        window.whisperkey.level(0)
        cue('stop')
        void window.whisperkey
          .transcribe({
            id,
            buffer: audio.bytes.buffer as ArrayBuffer,
            mimeType: audio.mimeType,
            seconds: audio.seconds,
            peak: audio.peak,
            voicedMs: audio.voicedMs
          })
          .catch(() =>
            window.whisperkey.recordingError(id, 'The app could not process this recording.')
          )
      },
      failed: (id, message) => {
        clearMeter()
        window.whisperkey.level(0)
        window.whisperkey.recordingError(id, message)
      }
    })
    const off = [
      window.whisperkey.onCapture((c) => {
        clearMeter()
        command.current = c
        setElapsed(0)
        void controller.start(c.id)
      }),
      window.whisperkey.onStop((id) => void controller.stop(id)),
      window.whisperkey.onCancel((id) => {
        controller.cancel(id)
        clearMeter()
        window.whisperkey.level(0)
      }),
      window.whisperkey.onState((s) => {
        setState(s)
        if (s.phase !== previousPhase) {
          if (s.phase === 'done') cue('done')
          if (s.phase === 'error') cue('error')
        }
        previousPhase = s.phase
      })
    ]
    window.whisperkey.ready()
    return () => {
      controller.cancel()
      clearMeter()
      off.forEach((fn) => fn())
    }
  }, [])
  return { state, levels, elapsed }
}
