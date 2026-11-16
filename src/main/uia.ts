import { app } from 'electron'
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { TextSnapshot, PasteResult, Candidate } from '../core/types'
function scriptPath(): string {
  const packaged = join(process.resourcesPath ?? '', 'uia.ps1')
  return existsSync(packaged) ? packaged : join(app.getAppPath(), 'resources', 'uia.ps1')
}
export interface BridgeResult {
  ok: boolean
  reason?: string
  snapshot?: TextSnapshot
  sent?: boolean
  verified?: boolean
  candidates?: Candidate[]
}
type Mode = 'read' | 'find' | 'select' | 'paste'
const POWERSHELL_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA']
/** One request may take this long before the helper is considered stuck. */
const REQUEST_MS = 8000
/** Loading UI Automation and compiling the native helper takes about a second. */
const STARTUP_MS = 15000
/** An idle helper exits after this long; the next correction starts a new one. */
const IDLE_MS = 10 * 60000
const NO_ANSWER = 'This app did not respond to text access.'

/**
 * A long-lived PowerShell process that answers UI Automation requests.
 * Starting PowerShell, loading UI Automation and compiling the native helper
 * cost about 1.2 s; a correction makes up to four requests, so paying that once
 * instead of four times is most of the wait. Requests run one at a time.
 */
class Bridge {
  private child: ChildProcessWithoutNullStreams | null = null
  private ready: Promise<boolean> | null = null
  private onReady: ((ok: boolean) => void) | null = null
  private buffer = ''
  private sequence = 0
  private pending: { id: number; finish: (result: BridgeResult) => void } | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private idle: ReturnType<typeof setTimeout> | null = null

  request(mode: Mode, hwnd: string, data: unknown, signal?: AbortSignal): Promise<BridgeResult> {
    const run = this.queue.then(() => this.send(mode, hwnd, data, signal))
    this.queue = run.catch(() => undefined)
    return run
  }

  stop(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    const child = this.child
    this.child = null
    this.ready = null
    this.onReady?.(false)
    this.onReady = null
    this.pending?.finish({ ok: false, reason: NO_ANSWER })
    this.pending = null
    try {
      child?.kill()
    } catch {}
  }

  private start(): Promise<boolean> {
    const child = spawn(
      'powershell.exe',
      [...POWERSHELL_ARGS, '-File', scriptPath(), '-Mode', 'serve'],
      { windowsHide: true }
    )
    this.child = child
    this.buffer = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.receive(child, chunk))
    child.stderr.resume()
    child.stdin.on('error', () => undefined)
    child.on('error', () => this.exited(child))
    child.on('exit', () => this.exited(child))
    this.ready = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        if (this.child === child) this.stop()
        resolve(false)
      }, STARTUP_MS)
      this.onReady = (ok) => {
        clearTimeout(timer)
        this.onReady = null
        resolve(ok)
      }
    })
    return this.ready
  }

  private receive(child: ChildProcessWithoutNullStreams, chunk: string): void {
    if (this.child !== child) return
    this.buffer += chunk
    let newline: number
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (!line) continue
      let message: BridgeResult & { id?: number; ready?: boolean }
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (message.ready) this.onReady?.(true)
      else if (message.ok === false && message.id === undefined && this.onReady)
        // The helper could not load UI Automation at all.
        this.onReady(false)
      else if (this.pending && message.id === this.pending.id) {
        const { id: _id, ...result } = message
        this.pending.finish(result)
      }
    }
  }

  private exited(child: ChildProcessWithoutNullStreams): void {
    if (this.child !== child) return
    this.child = null
    this.ready = null
    this.onReady?.(false)
    this.pending?.finish({ ok: false, reason: NO_ANSWER })
    this.pending = null
  }

  private async send(
    mode: Mode,
    hwnd: string,
    data: unknown,
    signal?: AbortSignal
  ): Promise<BridgeResult> {
    if (signal?.aborted) return { ok: false, reason: 'Cancelled.' }
    if (this.idle) clearTimeout(this.idle)
    const ready = await (this.child && this.ready ? this.ready : this.start())
    const child = this.child
    // A helper that will not start is no reason to give up: answer this one
    // request the old way, with a process of its own.
    if (!ready || !child) return runOnce(mode, hwnd, data, signal)
    if (signal?.aborted) return { ok: false, reason: 'Cancelled.' }
    return new Promise<BridgeResult>((resolve) => {
      const id = ++this.sequence
      let done = false
      const finish = (result: BridgeResult): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        if (this.pending?.id === id) this.pending = null
        this.armIdle()
        resolve(result)
      }
      // Stopping a request half way is only safe by stopping the process, as
      // the one-shot helper did; the next request starts a fresh one.
      const abort = (): void => {
        finish({ ok: false, reason: 'Cancelled.' })
        if (this.child === child) this.stop()
      }
      const timer = setTimeout(() => {
        finish({ ok: false, reason: NO_ANSWER })
        if (this.child === child) this.stop()
      }, REQUEST_MS)
      signal?.addEventListener('abort', abort, { once: true })
      this.pending = { id, finish }
      child.stdin.write(JSON.stringify({ id, mode, hwnd, data }) + '\n')
    })
  }

  private armIdle(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = setTimeout(() => this.stop(), IDLE_MS)
    this.idle.unref?.()
  }
}

/** One request, one process: the fallback when the long-lived helper is unavailable. */
function runOnce(
  mode: Mode,
  hwnd: string,
  data: unknown,
  signal?: AbortSignal
): Promise<BridgeResult> {
  return new Promise((resolve) => {
    const child = execFile(
      'powershell.exe',
      [...POWERSHELL_ARGS, '-File', scriptPath(), '-Mode', mode, '-Hwnd', hwnd],
      {
        windowsHide: true,
        timeout: REQUEST_MS,
        encoding: 'utf8',
        maxBuffer: 3 * 1024 * 1024,
        signal
      },
      (error, stdout) => {
        try {
          resolve(JSON.parse(stdout.trim()))
        } catch {
          resolve({
            ok: false,
            reason: signal?.aborted
              ? 'Cancelled.'
              : error
                ? NO_ANSWER
                : 'Could not inspect this text field.'
          })
        }
      }
    )
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(JSON.stringify(data))
  })
}

const bridge = new Bridge()

export function runBridge(
  mode: Mode,
  hwnd: string,
  data: unknown = {},
  signal?: AbortSignal
): Promise<BridgeResult> {
  if (!hwnd || hwnd === '0' || process.platform !== 'win32')
    return Promise.resolve({ ok: false, reason: 'No editable destination available.' })
  return bridge.request(mode, hwnd, data, signal)
}
/** Stop the helper process, if one is running. */
export function shutdownBridge(): void {
  bridge.stop()
}
export async function readTarget(hwnd: string, signal?: AbortSignal): Promise<TextSnapshot | null> {
  const result = await runBridge('read', hwnd, {}, signal)
  // Throw rather than return null so the caller can tell the person what the
  // application actually said. Chromium-based apps answer 'Unsupported
  // Pattern' here: they never expose their text to UI Automation.
  if (!result.ok) throw new Error(readable(result.reason))
  return result.snapshot ?? null
}

/** Turn the helper's raw failure into something worth showing. */
function readable(reason?: string): string {
  if (reason && /unsupported pattern/i.test(reason))
    return 'This app does not expose its text to Windows.'
  if (reason && /Exception calling/i.test(reason))
    return 'This app did not answer Windows text access.'
  return reason || 'This app did not answer Windows text access.'
}
export async function selectTarget(
  expected: TextSnapshot,
  candidate: Candidate,
  signal?: AbortSignal
): Promise<TextSnapshot> {
  const result = await runBridge('select', expected.hwnd, { expected, candidate }, signal)
  if (!result.ok || !result.snapshot)
    throw new Error(result.reason || 'The text changed. Select it again.')
  return { ...result.snapshot, logicalSelected: candidate.text }
}
export async function findTargetCandidates(
  expected: TextSnapshot,
  spoken: string,
  signal?: AbortSignal
): Promise<Candidate[]> {
  const result = await runBridge('find', expected.hwnd, { expected, spoken }, signal)
  if (!result.ok) throw new Error(result.reason || 'The destination changed.')
  return result.candidates ?? []
}
export async function sendPaste(
  expected: TextSnapshot,
  text: string,
  signal?: AbortSignal
): Promise<PasteResult> {
  const result = await runBridge('paste', expected.hwnd, { expected, text }, signal)
  return {
    sent: !!result.sent,
    verified: !!result.verified,
    after: result.snapshot,
    reason: result.reason
  }
}
