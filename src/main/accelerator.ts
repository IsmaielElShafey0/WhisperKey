/**
 * Turns an Electron accelerator ("Control+Shift+Space") into the Windows
 * virtual-key codes behind it, so the app can ask whether the user is still
 * holding the hotkey down.
 *
 * globalShortcut only reports key presses — there is no release event — so
 * push-to-talk has to watch the keys itself.
 */
import { isKeyDown } from './win32'

/** Each token maps to the keys that satisfy it; either Windows key will do. */
const MODIFIERS: Record<string, number[]> = {
  control: [0x11], // VK_CONTROL
  ctrl: [0x11],
  commandorcontrol: [0x11],
  cmdorctrl: [0x11],
  shift: [0x10], // VK_SHIFT
  alt: [0x12], // VK_MENU
  option: [0x12],
  altgr: [0x12],
  super: [0x5b, 0x5c], // VK_LWIN, VK_RWIN
  meta: [0x5b, 0x5c],
  command: [0x5b, 0x5c],
  cmd: [0x5b, 0x5c]
}

const NAMED_KEYS: Record<string, number> = {
  space: 0x20,
  return: 0x0d,
  enter: 0x0d,
  tab: 0x09,
  backspace: 0x08,
  escape: 0x1b,
  esc: 0x1b,
  up: 0x26,
  down: 0x28,
  left: 0x25,
  right: 0x27,
  home: 0x24,
  end: 0x23,
  pageup: 0x21,
  pagedown: 0x22,
  insert: 0x2d,
  delete: 0x2e,
  // OEM keys, in the order HotkeyField emits them.
  '`': 0xc0,
  '-': 0xbd,
  '=': 0xbb,
  '[': 0xdb,
  ']': 0xdd,
  '\\': 0xdc,
  ';': 0xba,
  "'": 0xde,
  ',': 0xbc,
  '.': 0xbe,
  '/': 0xbf
}

function tokenToKeys(token: string): number[] | null {
  const key = token.toLowerCase()

  const modifier = MODIFIERS[key]
  if (modifier) return modifier

  if (/^[a-z]$/.test(key)) return [key.toUpperCase().charCodeAt(0)]
  if (/^[0-9]$/.test(key)) return [0x30 + Number(key)]

  const functionKey = /^f([1-9]|1[0-9]|2[0-4])$/.exec(key)
  if (functionKey) return [0x70 + Number(functionKey[1]) - 1]

  const named = NAMED_KEYS[key]
  return named === undefined ? null : [named]
}

/**
 * Virtual keys for every part of the accelerator. Returns null when any part
 * cannot be mapped, so callers fall back to press-to-toggle rather than
 * watching the wrong keys.
 */
export function acceleratorKeys(accelerator: string): number[][] | null {
  if (!accelerator) return null
  const groups: number[][] = []
  for (const token of accelerator.split('+')) {
    const keys = tokenToKeys(token.trim())
    if (!keys) return null
    groups.push(keys)
  }
  return groups.length > 0 ? groups : null
}

/** True while every part of the accelerator is still held down. */
export function allKeysDown(groups: number[][]): boolean {
  return groups.every((group) => group.some(isKeyDown))
}
