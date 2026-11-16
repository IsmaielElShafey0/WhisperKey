/**
 * Puts transcribed text into another application.
 *
 * Two routes, deliberately different:
 *
 * - `pasteIntoTarget` is the guarded one. It re-reads the destination through
 *   UI Automation and refuses to paste unless the window, control, text and
 *   selection are still exactly what they were. Word replacement needs that,
 *   because it overwrites a selection and has to be undoable.
 *
 * - `pasteIntoWindow` is ordinary dictation, restored to the 0.1.0 behaviour:
 *   clipboard, Ctrl+V, done. It only checks that the window that was in front
 *   when recording started is still in front, so text cannot land in the wrong
 *   application. It needs no UI Automation, which is why it works in browsers,
 *   terminals and every other app that never exposed its text to Windows.
 */
import { clipboard, type Data } from 'electron'
import { execFile } from 'node:child_process'
import { sendPaste } from './uia'
import { clipboardSequence, foregroundWindow, isKeyDown, user32 } from './win32'
import type { PasteResult, TextSnapshot } from '../core/types'

const VK_SHIFT = 0x10
const VK_CONTROL = 0x11
const VK_MENU = 0x12
const VK_V = 0x56
const KEYEVENTF_KEYUP = 0x0002

/** Restore only formats we can round-trip together in Electron 33's atomic write. */
const supported = new Set(['text/plain', 'text/html', 'text/rtf', 'image/png', 'text/bookmark'])

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

interface ClipboardHandover {
  restore: () => void
  blocked: string | null
}

/**
 * Take the clipboard over for `text`, returning the undo. `blocked` is set when
 * the clipboard holds something we could not put back afterwards.
 */
function claimClipboard(text: string, keepOnClipboard: boolean): ClipboardHandover {
  const formats = clipboard.availableFormats()
  if (!keepOnClipboard && formats.some((f) => !supported.has(f))) {
    return {
      restore: () => undefined,
      blocked:
        'Your clipboard contains a format that cannot be restored. Copy the result when ready.'
    }
  }
  const previous: Data = {}
  if (formats.includes('text/plain')) previous.text = clipboard.readText()
  if (formats.includes('text/html')) previous.html = clipboard.readHTML()
  if (formats.includes('text/rtf')) previous.rtf = clipboard.readRTF()
  if (formats.includes('image/png')) previous.image = clipboard.readImage()
  if (formats.includes('text/bookmark')) {
    const bookmark = clipboard.readBookmark()
    previous.bookmark = bookmark.title
    previous.text = bookmark.url
  }
  clipboard.writeText(text)
  const sequence = clipboardSequence()
  const owned = clipboard.availableFormats().sort().join('|')
  return {
    blocked: null,
    restore: () => {
      // Only put the old contents back if nothing else has copied since.
      if (
        keepOnClipboard ||
        clipboardSequence() !== sequence ||
        clipboard.readText() !== text ||
        clipboard.availableFormats().sort().join('|') !== owned
      )
        return
      if (formats.length) clipboard.write(previous)
      else clipboard.clear()
    }
  }
}

export async function pasteIntoTarget(
  text: string,
  expected: TextSnapshot,
  keepOnClipboard: boolean,
  signal?: AbortSignal
): Promise<PasteResult> {
  if (!text || signal?.aborted) return { sent: false, verified: false, reason: 'Cancelled.' }
  const handover = claimClipboard(text, keepOnClipboard)
  if (handover.blocked) return { sent: false, verified: false, reason: handover.blocked }
  try {
    return await sendPaste(expected, text, signal)
  } finally {
    handover.restore()
  }
}

function sendKeysViaPowerShell(keys: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${keys}')`
      ],
      { windowsHide: true, timeout: 8000 },
      (error) => (error ? reject(error) : resolve())
    )
  })
}

/**
 * Wait for the shortcut's own modifiers to come back up. Holding the hotkey
 * would otherwise turn the synthetic Ctrl+V into Ctrl+Shift+V.
 */
async function waitForModifiers(): Promise<void> {
  const lib = user32()
  if (!lib) return
  const deadline = Date.now() + 1200
  while (isKeyDown(VK_SHIFT) || isKeyDown(VK_CONTROL) || isKeyDown(VK_MENU)) {
    if (Date.now() > deadline) return
    await sleep(20)
  }
}

async function pressCtrlV(): Promise<void> {
  const lib = user32()
  if (!lib) {
    await sendKeysViaPowerShell('^v')
    return
  }
  const { keybdEvent } = lib
  // Release anything still held so the paste is a plain one.
  keybdEvent(VK_SHIFT, 0, KEYEVENTF_KEYUP, 0)
  keybdEvent(VK_MENU, 0, KEYEVENTF_KEYUP, 0)
  keybdEvent(VK_CONTROL, 0, 0, 0)
  keybdEvent(VK_V, 0, 0, 0)
  await sleep(20)
  keybdEvent(VK_V, 0, KEYEVENTF_KEYUP, 0)
  keybdEvent(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0)
}

/**
 * Paste into whatever `hwnd` had focus when the recording started. No UI
 * Automation, so no application is excluded and nothing is held back because a
 * document changed while the words were being transcribed.
 */
export async function pasteIntoWindow(
  text: string,
  hwnd: string,
  keepOnClipboard: boolean,
  signal?: AbortSignal
): Promise<PasteResult> {
  if (!text || signal?.aborted) return { sent: false, verified: false, reason: 'Cancelled.' }

  const handover = claimClipboard(text, keepOnClipboard)
  if (handover.blocked) return { sent: false, verified: false, reason: handover.blocked }

  try {
    await waitForModifiers()
    if (signal?.aborted) return { sent: false, verified: false, reason: 'Cancelled.' }

    // Only meaningful when koffi loaded; without it we cannot read the
    // foreground window at all and fall back to 0.1.0's unconditional paste.
    const current = user32() ? foregroundWindow() : hwnd
    if (hwnd && hwnd !== '0' && current !== '0' && current !== hwnd) {
      return {
        sent: false,
        verified: false,
        reason: 'You moved to another window. Return to it and insert the result.'
      }
    }

    // Give Windows a beat to publish the new clipboard contents before Ctrl+V.
    await sleep(40)
    await pressCtrlV()
    // The destination reads the clipboard asynchronously; restoring too soon
    // would paste the old contents instead.
    await sleep(500)
    return { sent: true, verified: false, direct: true }
  } catch {
    return {
      sent: false,
      verified: false,
      reason: 'Windows would not accept the paste keystroke. The result is ready to copy.'
    }
  } finally {
    handover.restore()
  }
}
