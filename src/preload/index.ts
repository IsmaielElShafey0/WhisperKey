import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppState,
  AudioPayload,
  CaptureCommand,
  HotkeyStatus,
  ModelAvailability,
  Settings,
  TranscriptEntry,
  UsageStats
} from '../core/types'
const subscribe = <T>(channel: string, handler: (value: T) => void): (() => void) => {
  const listener = (_event: unknown, value: T): void => handler(value)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}
export interface SpeechReply {
  audio?: ArrayBuffer
  mimeType?: string
  error?: string
  hint?: string
  /** A newer request or Stop ended this one. */
  stopped?: boolean
}
export interface WhisperKeyApi {
  getSettings(): Promise<Settings>
  getWarning(): Promise<string>
  setSettings(patch: Partial<Settings>): Promise<{ settings: Settings; error: string | null }>
  /** Check a key with Groq without spending audio quota. Omit it to check the saved key. */
  testKey(key?: string): Promise<{ ok: boolean; message: string; models?: string[] }>
  /** Which models the saved key can use, as Groq last listed them. */
  getModels(): Promise<ModelAvailability>
  /** Ask Groq again. Free: no audio or token quota is spent. */
  refreshModels(): Promise<ModelAvailability>
  /** One part of at most 200 characters, read aloud by Groq, as WAV audio. */
  speak(text: string): Promise<SpeechReply>
  stopSpeaking(): void
  getState(): Promise<AppState>
  getHotkeyStatus(): Promise<HotkeyStatus>
  suspendHotkeys(value: boolean): void
  pauseHotkeys(value: boolean): void
  getStats(): Promise<UsageStats>
  getHistory(): Promise<TranscriptEntry[]>
  deleteHistory(id?: string): Promise<TranscriptEntry[]>
  restoreHistory(entries: TranscriptEntry[]): Promise<TranscriptEntry[]>
  exportHistory(): Promise<{ path: string | null; error?: string }>
  reveal(path: string): void
  copy(text: string): Promise<void>
  getInfo(): Promise<{ version: string }>
  /** The page the tray asked for before this window was listening, if any. */
  takePage(): Promise<string | null>
  toggleDictation(): void
  cancel(): void
  finish(): void
  retry(): void
  insert(): void
  undo(): void
  choose(index: number): void
  ready(): void
  recording(id: string): void
  level(value: number): void
  /** The pointer entered or left the pill's capsule. */
  pointer(inside: boolean): void
  recordingError(id: string, message: string): void
  transcribe(payload: AudioPayload): Promise<void>
  minimize(): void
  close(): void
  show(): void
  openExternal(url: string): void
  onSettings(handler: (s: Settings) => void): () => void
  onModels(handler: (m: ModelAvailability) => void): () => void
  onState(handler: (s: AppState) => void): () => void
  onHotkeyStatus(handler: (s: HotkeyStatus) => void): () => void
  onHistory(handler: (h: TranscriptEntry[]) => void): () => void
  onStats(handler: (s: UsageStats) => void): () => void
  onLevel(handler: (level: number) => void): () => void
  onNavigate(handler: (page: string) => void): () => void
  onPad(handler: (text: string) => void): () => void
  onCapture(handler: (command: CaptureCommand) => void): () => void
  onStop(handler: (id: string) => void): () => void
  onCancel(handler: (id: string) => void): () => void
}
const api: WhisperKeyApi = {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  getWarning: () => ipcRenderer.invoke('settings:warning'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  testKey: (key) => ipcRenderer.invoke('key:test', key),
  getModels: () => ipcRenderer.invoke('models:get'),
  refreshModels: () => ipcRenderer.invoke('models:refresh'),
  speak: (text) => ipcRenderer.invoke('speech:speak', text),
  stopSpeaking: () => ipcRenderer.send('speech:stop'),
  getState: () => ipcRenderer.invoke('state:get'),
  getHotkeyStatus: () => ipcRenderer.invoke('hotkeys:get'),
  suspendHotkeys: (value) => ipcRenderer.send('hotkeys:suspend', value),
  pauseHotkeys: (value) => ipcRenderer.send('hotkeys:pause', value),
  getStats: () => ipcRenderer.invoke('stats:get'),
  getHistory: () => ipcRenderer.invoke('history:get'),
  deleteHistory: (id) => ipcRenderer.invoke('history:delete', id),
  restoreHistory: (entries) => ipcRenderer.invoke('history:restore', entries),
  exportHistory: () => ipcRenderer.invoke('history:export'),
  reveal: (path) => ipcRenderer.send('file:reveal', path),
  copy: (text) => ipcRenderer.invoke('clipboard:write', text),
  getInfo: () => ipcRenderer.invoke('app:info'),
  takePage: () => ipcRenderer.invoke('navigate:take'),
  toggleDictation: () => ipcRenderer.send('dictation:toggle'),
  cancel: () => ipcRenderer.send('session:cancel'),
  finish: () => ipcRenderer.send('session:stop'),
  retry: () => ipcRenderer.send('session:retry'),
  insert: () => ipcRenderer.send('session:insert'),
  undo: () => ipcRenderer.send('session:undo'),
  choose: (index) => ipcRenderer.send('session:choose', index),
  ready: () => ipcRenderer.send('capture:ready'),
  recording: (id) => ipcRenderer.send('capture:recording', id),
  level: (value) => ipcRenderer.send('capture:level', value),
  pointer: (inside) => ipcRenderer.send('pill:pointer', inside),
  recordingError: (id, message) => ipcRenderer.send('capture:error', { id, message }),
  transcribe: (payload) => ipcRenderer.invoke('audio:transcribe', payload),
  minimize: () => ipcRenderer.send('window:minimize'),
  close: () => ipcRenderer.send('window:close'),
  show: () => ipcRenderer.send('window:show'),
  openExternal: (url) => ipcRenderer.send('external:open', url),
  onSettings: (h) => subscribe('settings:changed', h),
  onModels: (h) => subscribe('models:changed', h),
  onState: (h) => subscribe('state:changed', h),
  onHotkeyStatus: (h) => subscribe('hotkeys:changed', h),
  onHistory: (h) => subscribe('history:changed', h),
  onStats: (h) => subscribe('stats:changed', h),
  onLevel: (h) => subscribe('capture:level', h),
  onNavigate: (h) => subscribe('navigate', h),
  onPad: (h) => subscribe('pad:append', h),
  onCapture: (h) => subscribe('capture:start', h),
  onStop: (h) => subscribe('capture:stop', h),
  onCancel: (h) => subscribe('capture:cancel', h)
}
contextBridge.exposeInMainWorld('whisperkey', api)
