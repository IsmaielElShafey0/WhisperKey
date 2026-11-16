/**
 * The handful of user32 calls the app needs, loaded once through koffi
 * (a prebuilt binary — no compiler required).
 *
 * Everything here degrades to a no-op when koffi is unavailable, so the rest
 * of the app can call these without guarding every use.
 */

declare const require: (id: string) => any

type KeybdEvent = (vk: number, scan: number, flags: number, extra: number) => void
type GetAsyncKeyState = (vk: number) => number

interface User32 {
  keybdEvent: KeybdEvent
  getAsyncKeyState: GetAsyncKeyState
  getForegroundWindow: () => number | bigint
  getClipboardSequenceNumber: () => number
  getWindowRect: (
    hwnd: number | bigint,
    rect: { left: number; top: number; right: number; bottom: number }
  ) => number
}

let cached: User32 | null = null
let attempted = false

export function user32(): User32 | null {
  if (attempted) return cached
  attempted = true
  if (process.platform !== 'win32') return null

  try {
    const koffi = require('koffi')
    const lib = koffi.load('user32.dll')
    koffi.struct('WhisperRect', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' })
    cached = {
      keybdEvent: lib.func(
        'void __stdcall keybd_event(uint8 bVk, uint8 bScan, uint32 dwFlags, uintptr dwExtraInfo)'
      ) as KeybdEvent,
      getAsyncKeyState: lib.func(
        'int16 __stdcall GetAsyncKeyState(int nVirtKey)'
      ) as GetAsyncKeyState,
      getForegroundWindow: lib.func('uintptr __stdcall GetForegroundWindow()'),
      getClipboardSequenceNumber: lib.func('uint32 __stdcall GetClipboardSequenceNumber()'),
      getWindowRect: lib.func('int __stdcall GetWindowRect(uintptr hWnd, _Out_ WhisperRect *rect)')
    }
  } catch (error) {
    console.warn('koffi unavailable — hold-to-talk and fast pasting are disabled:', error)
    cached = null
  }
  return cached
}

export function foregroundWindow(): string {
  return String(user32()?.getForegroundWindow() ?? 0)
}
export function clipboardSequence(): number {
  return user32()?.getClipboardSequenceNumber() ?? 0
}
export function foregroundBounds(): { x: number; y: number; width: number; height: number } | null {
  const lib = user32()
  if (!lib) return null
  const rect = { left: 0, top: 0, right: 0, bottom: 0 }
  if (!lib.getWindowRect(lib.getForegroundWindow(), rect)) return null
  return {
    x: rect.left,
    y: rect.top,
    width: rect.right - rect.left,
    height: rect.bottom - rect.top
  }
}

/** True when the physical key is down right now. */
export function isKeyDown(virtualKey: number): boolean {
  const lib = user32()
  if (!lib) return false
  // The high bit of the returned SHORT means "currently down".
  return (lib.getAsyncKeyState(virtualKey) & 0x8000) !== 0
}
