import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  shell,
  Tray
} from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dayKey, Store } from './store'
import { DictationEngine } from './engine'
import { foregroundWindow, foregroundBounds, user32 } from './win32'
import { acceleratorKeys, allKeysDown } from './accelerator'
import { pasteIntoTarget, pasteIntoWindow } from './injector'
import { readTarget, selectTarget, findTargetCandidates, shutdownBridge } from './uia'
import { checkApiKey, transcribe, type KeyCheck } from '../core/transcribe'
import { polish } from '../core/polish'
import { speak, SpeechError, SPEECH_LIMIT } from '../core/speech'
import { languageLabel } from '../core/models'
import { QUICK_LANGUAGES, spokenPatch, spokenValue } from '../core/settings'
import { formatHistory } from '../core/export'
import { stopOnRelease } from '../core/gesture'
import {
  INITIAL_STATE,
  UNKNOWN_MODELS,
  type AppState,
  type AudioPayload,
  type CaptureCommand,
  type HotkeyStatus,
  type ModelAvailability,
  type Settings,
  type TranscriptEntry
} from '../core/types'

/** The floating pill's fixed geometry, and its distance from the screen edge. */
const PILL_WIDTH = 480,
  PILL_HEIGHT = 240,
  PILL_MARGIN = 80,
  PILL_MARGIN_TOP = 16
/** The main window's preferred and smallest sizes. */
const WINDOW_WIDTH = 480,
  WINDOW_HEIGHT = 720,
  WINDOW_MIN_WIDTH = 420,
  WINDOW_MIN_HEIGHT = 560

let store: Store, engine: DictationEngine
let mainWindow: BrowserWindow | null = null,
  pillWindow: BrowserWindow | null = null,
  tray: Tray | null = null
let quitting = false,
  pillReady = false,
  pillShown = false,
  pendingCapture: CaptureCommand | null = null,
  pendingStop: string | null = null
let hideTimer: ReturnType<typeof setTimeout> | null = null,
  rebuildTimer: ReturnType<typeof setTimeout> | null = null
let releaseTimer: ReturnType<typeof setInterval> | null = null
/** Shortcuts are briefly released while a shortcut field listens for a new combination. */
let suspended = false
/** Shortcuts were paused from the tray menu, until resumed or the app restarts. */
let paused = false
let activeArea: Electron.Rectangle | null = null
let lastExport = ''
/** Which models the saved key can use, as Groq last listed them. */
let availability: ModelAvailability = UNKNOWN_MODELS
let availabilityFor = ''
let modelCheck: Promise<ModelAvailability> | null = null
/** The reading in progress, so Stop and a new reading can end it. */
let speaking: AbortController | null = null
/** The main window's page has mounted and listens for navigation. */
let mainListening = false
/** A page the tray asked for before the main window was listening. */
let pendingPage: string | null = null
/** The pill was on screen when it had to be rebuilt, so the new one shows too. */
let restorePill = false
/** What the pill last reported, so background updates do not bring it back. */
let lastReport = { phase: 'idle', session: null as string | null, message: '' }
let status: HotkeyStatus = {
  dictation: false,
  correction: false,
  holdAvailable: false,
  escape: false,
  paused: false
}
const auxiliary = new Set<string>()
const icons: Record<'idle' | 'recording' | 'paused', Electron.NativeImage | null> = {
  idle: null,
  recording: null,
  paused: null
}
function send(window: BrowserWindow | null, channel: string, value?: unknown): void {
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
    try {
      window.webContents.send(channel, value)
    } catch {}
  }
}
function broadcast(channel: string, value: unknown): void {
  send(mainWindow, channel, value)
  send(pillWindow, channel, value)
}
function load(window: BrowserWindow, page: string): void {
  const dev = process.env.ELECTRON_RENDERER_URL
  if (dev) void window.loadURL(dev + '/' + page + '.html')
  else void window.loadFile(join(__dirname, '../renderer/' + page + '.html'))
}
/** The saved bounds if they still land on a connected display; otherwise a fitted default. */
function initialBounds(): Electron.Rectangle {
  const saved = store.windowBounds
  if (saved) {
    const area = screen.getDisplayMatching(saved).workArea
    const visible =
      saved.x < area.x + area.width - 80 &&
      saved.x + saved.width > area.x + 80 &&
      saved.y >= area.y - 8 &&
      saved.y < area.y + area.height - 80
    if (visible)
      return {
        x: saved.x,
        y: saved.y,
        width: Math.max(WINDOW_MIN_WIDTH, Math.min(saved.width, area.width)),
        height: Math.max(WINDOW_MIN_HEIGHT, Math.min(saved.height, area.height))
      }
  }
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const width = Math.min(WINDOW_WIDTH, area.width)
  const height = Math.max(
    Math.min(WINDOW_HEIGHT, area.height - 48),
    Math.min(WINDOW_MIN_HEIGHT, area.height)
  )
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height
  }
}
function rememberBounds(w: BrowserWindow): void {
  if (w.isDestroyed() || w.isMinimized() || w.isMaximized()) return
  store.saveWindow(w.getNormalBounds())
}
function createMain(): BrowserWindow {
  mainListening = false
  const w = new BrowserWindow({
    ...initialBounds(),
    minWidth: WINDOW_MIN_WIDTH,
    minHeight: WINDOW_MIN_HEIGHT,
    show: false,
    frame: false,
    backgroundColor: '#000000',
    title: 'WhisperKey',
    icon: join(app.getAppPath(), 'resources/app.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })
  w.once('ready-to-show', () => w.show())
  w.on('close', (e) => {
    rememberBounds(w)
    if (!quitting) {
      e.preventDefault()
      w.hide()
    }
  })
  w.on('hide', () => rememberBounds(w))
  w.webContents.on('render-process-gone', () => {
    if (!quitting) {
      mainListening = false
      suspended = false
      applyHotkeys()
      w.webContents.reload()
    }
  })
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  load(w, 'index')
  return w
}
function showMain(page?: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createMain()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  void refreshModels()
  // A page still starting up has not subscribed yet; it asks for this when it has.
  if (page && mainListening) send(mainWindow, 'navigate', page)
  else if (page) pendingPage = page
}
function createPill(): BrowserWindow {
  pillReady = false
  pillShown = false
  const w = new BrowserWindow({
    width: PILL_WIDTH,
    height: PILL_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false
    }
  })
  w.setAlwaysOnTop(true, 'screen-saver')
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  // Most of the window is transparent. Clicks there go to the app underneath;
  // the pill takes them back while the pointer is over the capsule itself.
  w.setIgnoreMouseEvents(true, { forward: true })
  w.webContents.on('render-process-gone', () => {
    if (quitting) return
    engine.interrupted()
    pendingCapture = null
    pendingStop = null
    setTimeout(rebuildPill, 100)
  })
  load(w, 'pill')
  return w
}
function rebuildPill(): void {
  if (quitting) return
  if (['starting', 'recording', 'stopping', 'transcribing'].includes(engine.state.phase)) {
    rebuildTimer = setTimeout(rebuildPill, 1000)
    return
  }
  const stale = pillWindow
  // Only a pill that was on screen comes back; a finished result that already
  // left the screen must not reappear just because a display changed.
  const visible = pillShown
  pillWindow = createPill()
  restorePill = visible
  if (stale && !stale.isDestroyed()) stale.destroy()
}
function showPill(): void {
  if (hideTimer) clearTimeout(hideTimer)
  hideTimer = null
  if (!pillWindow || pillWindow.isDestroyed()) pillWindow = createPill()
  const area = activeArea ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const top = store.settings.pillPosition === 'top'
  // Set the size along with the position on every show. On a fractionally
  // scaled display (125%, 150%) Electron re-rounds the window's height each
  // time it is shown, which grew the window a pixel or two per recording and
  // walked the bottom-anchored capsule off the screen.
  pillWindow.setBounds({
    x: Math.round(area.x + (area.width - PILL_WIDTH) / 2),
    // 0.1.0's resting place: clear of the taskbar, well above the bottom edge.
    y: Math.round(
      top ? area.y + PILL_MARGIN_TOP : area.y + area.height - PILL_HEIGHT - PILL_MARGIN
    ),
    width: PILL_WIDTH,
    height: PILL_HEIGHT
  })
  pillWindow.setAlwaysOnTop(false)
  pillWindow.setAlwaysOnTop(true, 'screen-saver')
  pillWindow.showInactive()
  pillShown = true
}
function hidePill(rebind = true): void {
  if (hideTimer) clearTimeout(hideTimer)
  hideTimer = null
  pillWindow?.hide()
  pillWindow?.setIgnoreMouseEvents(true, { forward: true })
  if (!pillShown) return
  pillShown = false
  // A finished or failed state no longer on screen must not keep Escape.
  if (rebind) bindAuxiliary(engine.state)
}
function stopWatching(): void {
  if (releaseTimer) clearInterval(releaseTimer)
  releaseTimer = null
}
function watch(accelerator: string, started: boolean): void {
  const keys = acceleratorKeys(accelerator)
  if (!keys || !user32()) return
  const id = engine.state.sessionId,
    at = Date.now(),
    mode = store.settings.recordingMode,
    threshold = store.settings.holdThresholdMs
  if (!allKeysDown(keys)) {
    if (started && mode === 'hold') engine.stop()
    return
  }
  releaseTimer = setInterval(() => {
    if (allKeysDown(keys)) return
    stopWatching()
    if (started && id === engine.state.sessionId && stopOnRelease(mode, Date.now() - at, threshold))
      engine.stop()
  }, 20)
}
function shortcut(kind: 'dictate' | 'correct'): void {
  if (releaseTimer || suspended || paused) return
  const bounds = foregroundBounds()
  activeArea = bounds
    ? screen.getDisplayMatching(screen.screenToDipRect(null, bounds)).workArea
    : null
  const started = engine.begin(kind, foregroundWindow())
  watch(kind === 'correct' ? store.settings.correctionHotkey : store.settings.hotkey, started)
}
const LIVE = ['starting', 'recording', 'stopping', 'transcribing', 'waiting', 'choosing']
/** The only pages the app will open in the browser. */
const EXTERNAL = [
  'https://console.groq.com/keys',
  'https://console.groq.com/playground',
  'https://console.groq.com/settings/limits'
]
function bindAuxiliary(state: AppState): void {
  for (const key of auxiliary) globalShortcut.unregister(key)
  auxiliary.clear()
  const bind = (key: string, fn: () => void): boolean => {
    try {
      if (globalShortcut.register(key, fn)) {
        auxiliary.add(key)
        return true
      }
    } catch {}
    return false
  }
  // Escape belongs to the person's other apps except while WhisperKey is visibly
  // busy. A result that has left the screen keeps its Retry and Insert in the
  // main window and the tray, but no longer takes Escape away from everything else.
  const needsEscape =
    LIVE.includes(state.phase) ||
    (pillShown && (state.phase === 'error' || state.pendingInsert))
  // Paused means every WhisperKey shortcut, not just the two main ones.
  const off = suspended || paused
  status.escape = needsEscape && !off ? bind('Escape', () => engine.cancel()) : false
  if (!off) {
    if (state.canUndo) bind('Control+Alt+Z', () => void engine.undo())
    if (state.pendingInsert) bind('Control+Alt+Return', () => void engine.insertPending())
    if (state.phase === 'choosing')
      state.candidates.forEach((_, i) =>
        bind('Control+Alt+' + (i + 1), () => void engine.chooseCandidate(i))
      )
  }
  broadcast('hotkeys:changed', status)
}
function applyHotkeys(): void {
  globalShortcut.unregisterAll()
  auxiliary.clear()
  stopWatching()
  const bind = (key: string, fn: () => void): boolean => {
    try {
      return globalShortcut.register(key, fn)
    } catch {
      return false
    }
  }
  const off = suspended || paused
  status = {
    // While paused, report the shortcuts as healthy: nothing is wrong with them.
    dictation: paused || (!off && bind(store.settings.hotkey, () => shortcut('dictate'))),
    correction:
      !store.settings.voiceCorrection ||
      paused ||
      (!off && bind(store.settings.correctionHotkey, () => shortcut('correct'))),
    holdAvailable: !!user32() && !!acceleratorKeys(store.settings.hotkey),
    escape: false,
    paused
  }
  bindAuxiliary(engine?.state ?? INITIAL_STATE)
  refreshTray()
}
function setPaused(value: boolean): void {
  paused = value
  // A recording or a correction waiting for its replacement could never finish
  // without the shortcuts, so pausing ends it. A finished or failed result stays:
  // its Insert and Retry live in the main window and the tray, not on a shortcut.
  if (paused && LIVE.includes(engine.state.phase)) engine.cancel()
  applyHotkeys()
}
/**
 * Show the pill for `state` and schedule its exit. Every finished state clears
 * itself, as it did in 0.1.0. Nothing pins the overlay open: Retry, Insert and
 * Undo stay in the main window and the tray menu, and their shortcuts stay
 * bound, so the pill is only ever a report. An offered action gets longer on
 * screen, never forever.
 */
function presentPill(state: AppState): void {
  showPill()
  if (state.phase === 'done')
    hideTimer = setTimeout(hidePill, state.pendingInsert ? 8000 : 2500)
  if (state.phase === 'error') hideTimer = setTimeout(hidePill, state.canRetry ? 8000 : 6000)
}
function updateState(state: AppState): void {
  broadcast('state:changed', state)
  // Expiry timers change a finished state long after it left the screen (the
  // held audio expires, Undo lapses). Those quiet updates must not bring the
  // pill back; a new phase, session or message does.
  const news =
    state.phase !== lastReport.phase ||
    state.sessionId !== lastReport.session ||
    state.message !== lastReport.message
  lastReport = { phase: state.phase, session: state.sessionId, message: state.message }
  if (state.phase === 'idle') hidePill(false)
  else if (news || pillShown) presentPill(state)
  bindAuxiliary(state)
  refreshTray()
}
function trayIcon(): Electron.NativeImage | null {
  const phase = engine?.state.phase
  if (paused) return icons.paused ?? icons.idle
  if (phase === 'starting' || phase === 'recording') return icons.recording ?? icons.idle
  return icons.idle
}
/** The language choices, one click from the tray. A recording in progress keeps its language. */
function languageMenu(): Electron.MenuItemConstructorOptions[] {
  const current = spokenValue(store.settings)
  const busy = ['starting', 'recording', 'stopping', 'transcribing'].includes(
    engine?.state.phase ?? 'idle'
  )
  const items: Electron.MenuItemConstructorOptions[] = QUICK_LANGUAGES.map((option) => ({
    label: option.name,
    type: 'radio',
    checked: current === option.value,
    enabled: !busy,
    click: () => void saveSettings(spokenPatch(option.value))
  }))
  if (!QUICK_LANGUAGES.some((option) => option.value === current))
    items.push({ label: languageLabel(current), type: 'radio', checked: true, enabled: !busy })
  return items
}
function refreshTray(): void {
  if (!tray || !store) return
  const state = engine?.state ?? INITIAL_STATE
  const label = paused ? 'Shortcuts paused' : state.message
  const icon = trayIcon()
  if (icon) tray.setImage(icon)
  tray.setToolTip('WhisperKey — ' + label)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label, enabled: false },
      { type: 'separator' },
      { label: 'Open WhisperKey', click: () => showMain('home') },
      { label: 'History', click: () => showMain('history') },
      { label: 'Settings', click: () => showMain('settings') },
      { type: 'separator' },
      { label: 'I speak', submenu: languageMenu() },
      {
        label: 'Copy last transcript',
        enabled: store.history.length > 0,
        click: () => clipboard.writeText(store.history[0]?.text ?? '')
      },
      {
        label: 'Retry last recording',
        visible: state.canRetry,
        click: () => void engine.retry()
      },
      {
        label: 'Insert pending result',
        visible: state.pendingInsert,
        click: () => void engine.insertPending()
      },
      {
        label: 'Undo last correction',
        visible: state.canUndo,
        click: () => void engine.undo()
      },
      {
        label: 'Cancel',
        visible: state.phase !== 'idle' && state.phase !== 'done',
        click: () => engine.cancel()
      },
      { type: 'separator' },
      {
        label: 'Pause shortcuts',
        type: 'checkbox',
        checked: paused,
        click: (item) => setPaused(item.checked)
      },
      {
        label: 'Quit WhisperKey',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ])
  )
}
/** Record what a key check found, when it was the saved key that was checked. */
function noteModels(key: string, result: KeyCheck): void {
  if (!key || key !== store.settings.apiKey) return
  availabilityFor = key
  availability = result.ok
    ? { ids: result.models ?? null, checkedAt: Date.now() }
    : { ids: null, checkedAt: Date.now(), error: result.message }
  broadcast('models:changed', availability)
}
/**
 * Ask Groq which models the saved key can use. Free: it spends no audio or
 * token quota. One request at a time, and at most one every ten minutes unless forced.
 */
function refreshModels(force = false): Promise<ModelAvailability> {
  const key = store.settings.apiKey
  if (!key) {
    availability = UNKNOWN_MODELS
    availabilityFor = ''
    broadcast('models:changed', availability)
    return Promise.resolve(availability)
  }
  // Opening the window asks again only when the last answer is old or missing,
  // so a start without a connection heals itself the next time someone looks.
  const fresh = availabilityFor === key && Date.now() - availability.checkedAt < 600000
  if (!force && fresh && availability.ids) return Promise.resolve(availability)
  if (modelCheck) return modelCheck
  modelCheck = checkApiKey(key, { signal: AbortSignal.timeout(10000) })
    .then((result) => {
      noteModels(key, result)
      return availability
    })
    .catch(() => availability)
    .finally(() => {
      modelCheck = null
    })
  return modelCheck
}
/** Apply a settings change from any surface: the window or the tray. */
function saveSettings(patch: Partial<Settings>): { settings: Settings; error: string | null } {
  const previous = store.settings
  try {
    if (['starting', 'recording', 'stopping', 'transcribing'].includes(engine.state.phase))
      throw new Error('Finish or cancel the current recording before changing settings.')
    const next = store.update(patch)
    if (patch.launchAtLogin !== undefined)
      app.setLoginItemSettings({ openAtLogin: next.launchAtLogin, args: ['--hidden'] })
    applyHotkeys()
    if (
      (patch.hotkey !== undefined && !status.dictation) ||
      (patch.correctionHotkey !== undefined && !status.correction) ||
      (patch.voiceCorrection === true && !status.correction)
    ) {
      store.update(previous)
      applyHotkeys()
      throw new Error('That shortcut is unavailable. The previous shortcut was restored.')
    }
    if (!next.voiceCorrection && engine.state.purpose.startsWith('correction')) engine.cancel()
    if (next.apiKey !== previous.apiKey) void refreshModels(true)
    broadcast('settings:changed', store.settings)
    broadcast('history:changed', store.history)
    refreshTray()
    return { settings: store.settings, error: null }
  } catch (e) {
    return {
      settings: store.settings,
      error: e instanceof Error ? e.message : 'Could not save settings.'
    }
  }
}
function recordHistory(entry: TranscriptEntry): void {
  try {
    broadcast('stats:changed', store.recordUsage(entry))
  } catch {}
  broadcast('history:changed', store.addHistory(entry))
  refreshTray()
}
function ipc(): void {
  ipcMain.handle('settings:get', () => store.settings)
  ipcMain.handle('settings:warning', () => store.warning)
  ipcMain.handle('settings:set', (_e, patch: Partial<Settings>) => saveSettings(patch))
  ipcMain.handle('key:test', async (_e, key?: string) => {
    const value = (typeof key === 'string' ? key : store.settings.apiKey).trim()
    const result = await checkApiKey(value, { signal: AbortSignal.timeout(10000) })
    noteModels(value, result)
    return result
  })
  ipcMain.handle('models:get', () => availability)
  ipcMain.handle('models:refresh', () => refreshModels(true))
  // Read one short part aloud. Only the main window may ask, and a new request
  // or Stop ends the one before it.
  ipcMain.handle('speech:speak', async (e, text: unknown) => {
    if (e.sender.id !== mainWindow?.webContents.id) return { error: 'Not available here.' }
    if (typeof text !== 'string' || !text.trim() || Array.from(text.trim()).length > SPEECH_LIMIT)
      return { error: 'There is nothing to read.' }
    speaking?.abort()
    const controller = new AbortController()
    speaking = controller
    try {
      const result = await speak(text, {
        apiKey: store.settings.apiKey,
        voiceArabic: store.settings.voiceArabic,
        voiceEnglish: store.settings.voiceEnglish,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)])
      })
      return { audio: result.bytes.slice().buffer, mimeType: result.mimeType }
    } catch (error) {
      if (controller.signal.aborted) return { stopped: true }
      return error instanceof SpeechError
        ? { error: error.message, hint: error.hint }
        : { error: 'Reading aloud failed.', hint: 'Try again in a moment.' }
    } finally {
      if (speaking === controller) speaking = null
    }
  })
  ipcMain.on('speech:stop', () => speaking?.abort())
  ipcMain.handle('hotkeys:get', () => status)
  ipcMain.on('hotkeys:suspend', (_e, value: boolean) => {
    suspended = !!value
    applyHotkeys()
  })
  ipcMain.on('hotkeys:pause', (_e, value: boolean) => setPaused(!!value))
  ipcMain.handle('state:get', () => engine.state)
  ipcMain.handle('stats:get', () => store.stats)
  ipcMain.handle('history:get', () => store.history)
  ipcMain.handle('history:delete', (_e, id?: string) => {
    const h = store.deleteHistory(typeof id === 'string' ? id : undefined)
    broadcast('history:changed', h)
    refreshTray()
    return h
  })
  ipcMain.handle('history:restore', (_e, entries: TranscriptEntry[]) => {
    const h = store.restoreHistory(Array.isArray(entries) ? entries.slice(0, 500) : [])
    broadcast('history:changed', h)
    refreshTray()
    return h
  })
  ipcMain.handle('history:export', async () => {
    const entries = store.history
    if (!entries.length) return { path: null, error: 'There is nothing to export yet.' }
    const options: Electron.SaveDialogOptions = {
      title: 'Export history',
      defaultPath: join(app.getPath('documents'), `WhisperKey history ${dayKey(Date.now())}.txt`),
      filters: [
        { name: 'Text', extensions: ['txt'] },
        { name: 'Markdown', extensions: ['md'] }
      ]
    }
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { path: null }
    try {
      await writeFile(
        result.filePath,
        formatHistory(entries, /\.md$/i.test(result.filePath)),
        'utf8'
      )
      lastExport = result.filePath
      return { path: result.filePath }
    } catch (e) {
      return {
        path: null,
        error: e instanceof Error ? 'The file could not be written: ' + e.message : 'Export failed.'
      }
    }
  })
  ipcMain.on('file:reveal', (_e, path: string) => {
    if (path && path === lastExport) shell.showItemInFolder(path)
  })
  ipcMain.handle('clipboard:write', (_e, text: string) => {
    if (typeof text === 'string' && text.length < 1000000) clipboard.writeText(text)
  })
  ipcMain.handle('app:info', () => ({ version: app.getVersion() }))
  // The main page calls this once it has subscribed to navigation.
  ipcMain.handle('navigate:take', (e) => {
    if (e.sender.id !== mainWindow?.webContents.id) return null
    mainListening = true
    const page = pendingPage
    pendingPage = null
    return page
  })
  ipcMain.on('dictation:toggle', () => {
    activeArea = mainWindow ? screen.getDisplayMatching(mainWindow.getBounds()).workArea : null
    engine.begin('pad', '0')
  })
  ipcMain.on('session:cancel', () => engine.cancel())
  ipcMain.on('session:stop', () => engine.stop())
  ipcMain.on('session:retry', () => void engine.retry())
  ipcMain.on('session:insert', () => void engine.insertPending())
  ipcMain.on('session:undo', () => void engine.undo())
  ipcMain.on('session:choose', (_e, index: number) => {
    if (Number.isInteger(index)) void engine.chooseCandidate(index)
  })
  ipcMain.on('capture:ready', (e) => {
    if (e.sender.id !== pillWindow?.webContents.id) return
    pillReady = true
    send(pillWindow, 'state:changed', engine.state)
    // A rebuilt pill returns only if the old one was on screen, with the same
    // exit timer a fresh report would get.
    if (restorePill && engine.state.phase !== 'idle') presentPill(engine.state)
    restorePill = false
    bindAuxiliary(engine.state)
    if (pendingCapture) {
      send(pillWindow, 'capture:start', pendingCapture)
      pendingCapture = null
    }
    if (pendingStop) {
      send(pillWindow, 'capture:stop', pendingStop)
      pendingStop = null
    }
  })
  ipcMain.on('pill:pointer', (e, inside: boolean) => {
    if (e.sender.id !== pillWindow?.webContents.id) return
    pillWindow.setIgnoreMouseEvents(!inside, { forward: true })
  })
  ipcMain.on('capture:recording', (e, id: string) => {
    if (e.sender.id === pillWindow?.webContents.id) engine.recording(id)
  })
  // The pill measures the microphone; the main window's dial mirrors it while it is on screen.
  ipcMain.on('capture:level', (e, level: number) => {
    if (e.sender.id !== pillWindow?.webContents.id || typeof level !== 'number') return
    if (mainWindow?.isVisible() && !mainWindow.isMinimized()) send(mainWindow, 'capture:level', level)
  })
  ipcMain.on('capture:error', (e, p: { id: string; message: string }) => {
    if (e.sender.id === pillWindow?.webContents.id) engine.recorderFailed(p.id, p.message)
  })
  ipcMain.handle('audio:transcribe', async (e, p: AudioPayload) => {
    if (e.sender.id !== pillWindow?.webContents.id || !(p?.buffer instanceof ArrayBuffer)) return
    await engine.audio(p)
  })
  ipcMain.on('window:minimize', () => mainWindow?.minimize())
  ipcMain.on('window:close', () => mainWindow?.hide())
  ipcMain.on('window:show', () => showMain())
  ipcMain.on('external:open', (_e, url: string) => {
    if (EXTERNAL.includes(url)) void shell.openExternal(url)
  })
}
function loadIcons(): void {
  const file = (name: string): Electron.NativeImage | null => {
    const image = nativeImage.createFromPath(join(app.getAppPath(), 'resources', name))
    return image.isEmpty() ? null : image
  }
  icons.idle = file('tray.png')
  icons.recording = file('tray-recording.png')
  icons.paused = file('tray-paused.png')
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => showMain())
  app.whenReady().then(() => {
    store = new Store()
    const retentionTimer = setInterval(() => {
      try {
        if (store.pruneExpired()) broadcast('history:changed', store.history)
      } catch {}
    }, 60000)
    retentionTimer.unref()
    engine = new DictationEngine({
      settings: () => store.settings,
      read: readTarget,
      select: selectTarget,
      find: findTargetCandidates,
      paste: pasteIntoTarget,
      pasteInto: pasteIntoWindow,
      transcribe,
      polish,
      available: () => (availabilityFor === store.settings.apiKey ? availability.ids : null),
      copy: (text) => clipboard.writeText(text),
      history: recordHistory,
      state: updateState,
      capture: (command) => {
        showPill()
        if (pillReady) send(pillWindow, 'capture:start', command)
        else pendingCapture = command
      },
      stop: (id) => {
        if (pillReady) send(pillWindow, 'capture:stop', id)
        else pendingStop = id
      },
      cancelCapture: (id) => {
        pendingCapture = null
        pendingStop = null
        stopWatching()
        send(pillWindow, 'capture:cancel', id)
      },
      pad: (text) => send(mainWindow, 'pad:append', text)
    })
    ipc()
    app.on('web-contents-created', (_e, contents) => {
      contents.session.setPermissionRequestHandler((wc, permission, callback) => {
        callback(
          permission === 'media' &&
            [mainWindow?.webContents.id, pillWindow?.webContents.id].includes(wc.id)
        )
      })
    })
    pillWindow = createPill()
    loadIcons()
    tray = new Tray(icons.idle ?? nativeImage.createEmpty())
    tray.on('click', () => showMain())
    applyHotkeys()
    void refreshModels()
    app.setLoginItemSettings({ openAtLogin: store.settings.launchAtLogin, args: ['--hidden'] })
    const onDisplayChange = (): void => {
      activeArea = null
      if (rebuildTimer) clearTimeout(rebuildTimer)
      rebuildTimer = setTimeout(rebuildPill, 900)
    }
    screen.on('display-metrics-changed', onDisplayChange)
    screen.on('display-added', onDisplayChange)
    screen.on('display-removed', onDisplayChange)
    if (!process.argv.includes('--hidden')) showMain()
  })
  app.on('window-all-closed', () => undefined)
  app.on('before-quit', () => {
    quitting = true
    engine?.shutdown()
    speaking?.abort()
    stopWatching()
    shutdownBridge()
    if (hideTimer) clearTimeout(hideTimer)
    if (rebuildTimer) clearTimeout(rebuildTimer)
  })
  app.on('will-quit', () => globalShortcut.unregisterAll())
}
