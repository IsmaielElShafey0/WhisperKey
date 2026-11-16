import { VOICE_LEVEL } from './quality'

export interface RecordedAudio {
  bytes: Uint8Array
  mimeType: string
  seconds: number
  /** Loudest level seen, 0..1, on the same scale as `level()`. */
  peak: number
  /** Milliseconds that sounded like a voice. */
  voicedMs: number
}
export interface Recorder {
  start(): Promise<void>
  stop(): Promise<RecordedAudio>
  cancel(): void
  level(): number
  isRecording(): boolean
}
/** Whisper hears 16 kHz mono; 32 kb/s Opus is transparent for speech and uploads fast. */
const BITRATE = 32000
/** How often the voice detector samples the input. */
const SAMPLE_MS = 50
export class MediaRecorderRecorder implements Recorder {
  private stream: MediaStream | null = null
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private context: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private frame = new Float32Array(1024)
  private recording = false
  private cancelled = false
  private startedAt = 0
  private sampler: ReturnType<typeof setInterval> | null = null
  private peak = 0
  private voicedMs = 0
  constructor(
    private deviceId = '',
    private onFailure: (message: string) => void = () => undefined
  ) {}
  isRecording(): boolean {
    return this.recording
  }
  async start(): Promise<void> {
    this.cancelled = false
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(this.deviceId ? { deviceId: { exact: this.deviceId } } : {}),
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })
      if (this.cancelled) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      this.stream = stream
      stream.getAudioTracks().forEach((track) =>
        track.addEventListener('ended', () => {
          if (!this.cancelled) {
            this.cancel()
            this.onFailure('Microphone disconnected. Reconnect it or choose another microphone.')
          }
        })
      )
      this.context = new AudioContext()
      await this.context.resume()
      if (this.cancelled) {
        this.cleanup()
        return
      }
      this.analyser = this.context.createAnalyser()
      this.analyser.fftSize = 1024
      this.context.createMediaStreamSource(stream).connect(this.analyser)
      const mimeType = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4'
      ].find((t) => MediaRecorder.isTypeSupported(t))
      this.recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: BITRATE
      })
      this.chunks = []
      this.recorder.ondataavailable = (e) => {
        if (e.data.size && !this.cancelled) this.chunks.push(e.data)
      }
      this.recorder.onerror = () => {
        this.cancel()
        this.onFailure('Microphone recording failed. Try another input device.')
      }
      this.recorder.start(250)
      this.startedAt = Date.now()
      this.recording = true
      this.peak = 0
      this.voicedMs = 0
      this.sampler = setInterval(() => {
        const level = this.level()
        if (level > this.peak) this.peak = level
        if (level >= VOICE_LEVEL) this.voicedMs += SAMPLE_MS
      }, SAMPLE_MS)
    } catch (e) {
      this.cleanup()
      throw e
    }
  }
  async stop(): Promise<RecordedAudio> {
    const recorder = this.recorder
    if (!recorder || !this.recording) throw new Error('The microphone was not ready. Record again.')
    this.recording = false
    const peak = this.peak,
      voicedMs = this.voicedMs
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.cancel()
        reject(new Error('The microphone did not finish recording. Try again.'))
      }, 3000)
      recorder.onerror = () => {
        clearTimeout(timeout)
        this.cancel()
        reject(new Error('Recording failed.'))
      }
      recorder.onstop = () => {
        clearTimeout(timeout)
        const seconds = (Date.now() - this.startedAt) / 1000,
          mimeType = recorder.mimeType || 'audio/webm'
        const blob = new Blob(this.chunks, { type: mimeType })
        this.chunks = []
        this.cleanup()
        void blob
          .arrayBuffer()
          .then(
            (buffer) =>
              resolve({ bytes: new Uint8Array(buffer), mimeType, seconds, peak, voicedMs }),
            reject
          )
      }
      try {
        recorder.stop()
      } catch (e) {
        clearTimeout(timeout)
        this.cleanup()
        reject(e)
      }
    })
  }
  cancel(): void {
    this.cancelled = true
    this.chunks = []
    this.cleanup()
  }
  private cleanup(): void {
    this.recording = false
    if (this.sampler) clearInterval(this.sampler)
    this.sampler = null
    try {
      if (this.recorder?.state !== 'inactive') this.recorder?.stop()
    } catch {}
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.recorder = null
    this.analyser = null
    void this.context?.close().catch(() => undefined)
    this.context = null
  }
  /** Loudness right now, 0..1: RMS amplitude scaled so ordinary speech fills the meter. */
  level(): number {
    return measure(this.analyser, this.frame)
  }
}

function measure(analyser: AnalyserNode | null, frame: Float32Array<ArrayBuffer>): number {
  if (!analyser) return 0
  analyser.getFloatTimeDomainData(frame)
  let sum = 0
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i]
  return Math.min(1, Math.sqrt(sum / frame.length) * 4)
}

/**
 * Opens the microphone only to show how loud it is, for setup and the Settings
 * test. Unlike the recorder it keeps no audio at all.
 */
export class MicrophoneMeter {
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private frame = new Float32Array(1024)
  private stopped = false
  constructor(
    private deviceId = '',
    private onFailure: (message: string) => void = () => undefined
  ) {}
  async start(): Promise<void> {
    this.stopped = false
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(this.deviceId ? { deviceId: { exact: this.deviceId } } : {}),
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    })
    if (this.stopped) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    this.stream = stream
    stream.getAudioTracks().forEach((track) =>
      track.addEventListener('ended', () => {
        if (this.stopped) return
        this.stop()
        this.onFailure('Microphone disconnected. Reconnect it or choose another microphone.')
      })
    )
    this.context = new AudioContext()
    await this.context.resume()
    if (this.stopped) {
      this.stop()
      return
    }
    this.analyser = this.context.createAnalyser()
    this.analyser.fftSize = 1024
    this.context.createMediaStreamSource(stream).connect(this.analyser)
  }
  level(): number {
    return measure(this.analyser, this.frame)
  }
  stop(): void {
    this.stopped = true
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.analyser = null
    void this.context?.close().catch(() => undefined)
    this.context = null
  }
}
