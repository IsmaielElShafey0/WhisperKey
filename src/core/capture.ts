import type { Recorder, RecordedAudio } from './recorder'
/** Keeps early release/cancellation requests while getUserMedia is still opening. */
export class CaptureController {
  private active: {
    id: string
    recorder: Recorder
    stopRequested: boolean
    stage: 'starting' | 'recording' | 'stopping'
    timer: ReturnType<typeof setTimeout>
  } | null = null
  constructor(
    private callbacks: {
      create(failed: (message: string) => void): Recorder
      ready(id: string): void
      completed(id: string, audio: RecordedAudio): void
      failed(id: string, message: string): void
    }
  ) {}
  async start(id: string): Promise<void> {
    this.cancel()
    const failed = (message: string): void => {
      if (this.active?.id !== id) return
      this.cancel()
      this.callbacks.failed(id, message)
    }
    const capture = {
      id,
      recorder: this.callbacks.create(failed),
      stopRequested: false,
      stage: 'starting' as 'starting' | 'recording' | 'stopping',
      timer: setTimeout(
        () => failed('Microphone startup timed out. Check microphone access.'),
        10000
      )
    }
    this.active = capture
    try {
      await capture.recorder.start()
      if (this.active !== capture) return
      clearTimeout(capture.timer)
      capture.stage = 'recording'
      this.callbacks.ready(id)
      if (capture.stopRequested) await this.stop(id)
    } catch (e) {
      failed(e instanceof Error ? e.message : 'Microphone access failed.')
    }
  }
  async stop(id: string): Promise<void> {
    const capture = this.active
    if (!capture || capture.id !== id || capture.stage === 'stopping') return
    if (capture.stage === 'starting') {
      capture.stopRequested = true
      return
    }
    capture.stage = 'stopping'
    try {
      const audio = await capture.recorder.stop()
      if (this.active !== capture) return
      this.active = null
      this.callbacks.completed(id, audio)
    } catch (e) {
      if (this.active !== capture) return
      this.cancel()
      this.callbacks.failed(id, e instanceof Error ? e.message : 'Recording failed.')
    }
  }
  cancel(id?: string): void {
    if (!this.active || (id && this.active.id !== id)) return
    const capture = this.active
    this.active = null
    clearTimeout(capture.timer)
    capture.recorder.cancel()
  }
  level(): number {
    return this.active?.recorder.level() ?? 0
  }
}
