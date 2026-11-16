import type { RecordingMode } from './types'

export function stopOnRelease(mode: RecordingMode, heldMs: number, thresholdMs: number): boolean {
  return mode === 'hold' || (mode === 'both' && heldMs >= thresholdMs)
}
