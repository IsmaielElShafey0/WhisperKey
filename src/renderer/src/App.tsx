import { useCallback, useEffect, useState } from 'react'
import {
  DEFAULT_SETTINGS,
  EMPTY_STATS,
  INITIAL_STATE,
  type AppState,
  type HotkeyStatus,
  type Settings,
  type TranscriptEntry,
  type UsageStats
} from '@core/types'
import HomeView from './views/HomeView'
import HistoryView from './views/HistoryView'
import DictionaryView from './views/DictionaryView'
import SettingsView from './views/SettingsView'
import Onboarding from './views/Onboarding'
import TitleBar from './components/TitleBar'
import Icon from './components/Icon'
import { ToastProvider } from './components/Toast'

export type Page = 'home' | 'history' | 'dictionary' | 'settings'

const PAGES: Array<[Page, string]> = [
  ['home', 'Home'],
  ['history', 'History'],
  ['dictionary', 'Dictionary'],
  ['settings', 'Settings']
]

const NO_HOTKEY_TROUBLE: HotkeyStatus = {
  dictation: true,
  correction: true,
  holdAvailable: true,
  escape: false,
  paused: false
}

const PAD_KEY = 'whisperkey.pad'
function storedPad(): string {
  try {
    return localStorage.getItem(PAD_KEY) ?? ''
  } catch {
    return ''
  }
}

export default function App(): JSX.Element {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [state, setState] = useState<AppState>(INITIAL_STATE)
  const [history, setHistory] = useState<TranscriptEntry[]>([])
  const [stats, setStats] = useState<UsageStats>(EMPTY_STATS)
  const [hotkeys, setHotkeys] = useState<HotkeyStatus>(NO_HOTKEY_TROUBLE)
  const [page, setPage] = useState<Page>('home')
  const [pad, setPad] = useState(storedPad)
  const [notice, setNotice] = useState('')
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    void Promise.all([
      window.whisperkey.getSettings(),
      window.whisperkey.getHistory(),
      window.whisperkey.getState(),
      window.whisperkey.getHotkeyStatus(),
      window.whisperkey.getWarning(),
      window.whisperkey.getStats()
    ])
      .then(([loadedSettings, loadedHistory, loadedState, loadedHotkeys, warning, loadedStats]) => {
        setSettings(loadedSettings)
        setHistory(loadedHistory)
        setState(loadedState)
        setHotkeys(loadedHotkeys)
        setNotice(warning)
        setStats(loadedStats)
        setLoaded(true)
      })
      .catch(() => {
        setNotice('WhisperKey could not load its settings. Restart the app.')
        setLoaded(true)
      })

    const off = [
      window.whisperkey.onState(setState),
      window.whisperkey.onHistory(setHistory),
      window.whisperkey.onSettings(setSettings),
      window.whisperkey.onHotkeyStatus(setHotkeys),
      window.whisperkey.onStats(setStats),
      window.whisperkey.onNavigate((target) => {
        if (PAGES.some(([id]) => id === target)) setPage(target as Page)
      }),
      window.whisperkey.onPad((text) =>
        setPad((current) => (current ? current.replace(/\s*$/, '') + '\n' + text : text))
      )
    ]
    // Now that navigation is subscribed, pick up a page the tray asked for while
    // this window was still starting.
    void window.whisperkey
      .takePage()
      .then((target) => {
        if (target && PAGES.some(([id]) => id === target)) setPage(target as Page)
      })
      .catch(() => undefined)
    return () => off.forEach((fn) => fn())
  }, [])

  // The pad survives closing the window and restarting the app.
  useEffect(() => {
    try {
      if (pad) localStorage.setItem(PAD_KEY, pad)
      else localStorage.removeItem(PAD_KEY)
    } catch {}
  }, [pad])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.ctrlKey || event.altKey || event.shiftKey) return
      const index = Number(event.key) - 1
      if (index >= 0 && index < PAGES.length) {
        event.preventDefault()
        setPage(PAGES[index][0])
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const save = useCallback(async (patch: Partial<Settings>): Promise<string | null> => {
    try {
      const result = await window.whisperkey.setSettings(patch)
      setSettings(result.settings)
      return result.error
    } catch {
      return 'Could not save settings. Try again.'
    }
  }, [])

  if (!loaded) return <div className="app" />

  const busy = ['starting', 'recording', 'stopping', 'transcribing'].includes(state.phase)
  const setup = !settings.onboarded

  return (
    <ToastProvider>
      <div className="app">
        <TitleBar paused={hotkeys.paused} onResume={() => window.whisperkey.pauseHotkeys(false)} />

        {!setup && (
          <nav className="nav" aria-label="Main navigation">
            {PAGES.map(([id, label], index) => (
              <button
                type="button"
                key={id}
                className="nav__tab"
                aria-current={page === id ? 'page' : undefined}
                title={`${label} (Ctrl + ${index + 1})`}
                onClick={() => setPage(id)}
              >
                {label}
              </button>
            ))}
          </nav>
        )}

        {notice && (
          <div className="banner banner--notice" role="alert">
            <Icon name="alert" />
            <span className="banner__text">{notice}</span>
            <button
              type="button"
              className="button button--small button--icon button--quiet"
              aria-label="Dismiss notice"
              onClick={() => setNotice('')}
            >
              <Icon name="close" />
            </button>
          </div>
        )}

        {setup ? (
          <Onboarding settings={settings} state={state} hotkeys={hotkeys} onSave={save} />
        ) : page === 'home' ? (
          <HomeView
            state={state}
            settings={settings}
            history={history}
            stats={stats}
            hotkeys={hotkeys}
            pad={pad}
            setPad={setPad}
            onNavigate={setPage}
            onSave={save}
          />
        ) : page === 'history' ? (
          <HistoryView
            history={history}
            settings={settings}
            onChange={setHistory}
            onOpenSettings={() => setPage('settings')}
          />
        ) : page === 'dictionary' ? (
          <DictionaryView settings={settings} onSave={save} />
        ) : (
          <SettingsView settings={settings} onSave={save} visible busy={busy} hotkeys={hotkeys} />
        )}
      </div>
    </ToastProvider>
  )
}
