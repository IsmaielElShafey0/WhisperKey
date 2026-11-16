import type { WhisperKeyApi } from './index'

declare global {
  interface Window {
    whisperkey: WhisperKeyApi
  }
}

export {}
