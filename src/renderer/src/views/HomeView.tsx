import type {
  AppState,
  HotkeyStatus,
  Settings,
  TranscriptEntry,
  UsageStats
} from '@core/types'
import { countWords } from '@core/text'
import { languageLabel, modelLabel } from '@core/models'
import { arabicDialect } from '@core/arabic'
import { QUICK_LANGUAGES, speaksArabic, spokenPatch, spokenValue } from '@core/settings'
import Dial from '../components/Dial'
import EntryRow from '../components/EntryRow'
import Icon from '../components/Icon'
import Keys from '../components/Keys'
import Segmented from '../components/Segmented'
import SessionPanel from '../components/SessionPanel'
import SpeakButton from '../components/SpeakButton'
import { useToast } from '../components/Toast'
import { lastWeek, number, prettyKeys, timeSaved } from '../format'
import type { Page } from '../App'

interface HomeViewProps {
  state: AppState
  settings: Settings
  history: TranscriptEntry[]
  stats: UsageStats
  hotkeys: HotkeyStatus
  pad: string
  setPad: (text: string) => void
  onNavigate: (page: Page) => void
  /** Lets Home change the spoken language without a trip to Settings. */
  onSave?: (patch: Partial<Settings>) => Promise<string | null>
}

/** What a recording made right now would use, in a few words. */
function setup(settings: Settings): string {
  const parts = [settings.translate ? 'Whisper Large v3' : modelLabel(settings.model)]
  const dialect = arabicDialect(settings.arabicDialect)
  if (!settings.translate && speaksArabic(settings) && dialect.native)
    parts.push(`${dialect.label} dialect`)
  if (settings.aiCleanup) parts.push('AI clean-up')
  return parts.join(' · ')
}

function gesture(mode: Settings['recordingMode']): string {
  if (mode === 'hold') return 'Hold while you talk'
  if (mode === 'toggle') return 'Tap to start, tap to finish'
  return 'Hold to talk, or tap to start'
}

const LIVE = ['starting', 'recording']
const BUSY = ['stopping', 'transcribing']

export default function HomeView({
  state,
  settings,
  history,
  stats,
  hotkeys,
  pad,
  setPad,
  onNavigate,
  onSave
}: HomeViewProps): JSX.Element {
  const toast = useToast()
  const spoken = spokenValue(settings)
  // The four everyday choices, plus whichever other language Settings has chosen.
  const languages = QUICK_LANGUAGES.some((option) => option.value === spoken)
    ? QUICK_LANGUAGES
    : [...QUICK_LANGUAGES, { value: spoken, label: languageLabel(spoken), name: languageLabel(spoken) }]

  async function speakIn(value: string): Promise<void> {
    const error = await onSave?.(spokenPatch(value))
    if (error) toast({ message: error, tone: 'error' })
  }
  const live = LIVE.includes(state.phase)
  const busy = BUSY.includes(state.phase)
  const correcting = state.purpose.startsWith('correction')
  const showPanel = ['done', 'error', 'waiting', 'choosing'].includes(state.phase)
  const week = lastWeek(stats)
  const weekWords = week.reduce((sum, day) => sum + day.words, 0)
  const tallest = Math.max(1, ...week.map((day) => day.words))
  const padWords = countWords(pad)

  // Outcomes are reported in the panel below; the stage only speaks while it is working.
  const status = live || busy ? state.message : 'Ready'
  const sub = live
    ? state.purpose === 'pad'
      ? 'Recording into the dictation pad'
      : correcting
        ? 'Correcting a word in the app you were using'
        : 'Dictating into the app you were using'
    : busy
      ? 'Press Esc to cancel before anything is pasted'
      : settings.apiKey
        ? 'Click to record into the dictation pad'
        : 'Connect Groq in Settings to start'

  function copy(text: string, what = 'Copied'): void {
    void window.whisperkey.copy(text)
    toast({ message: what })
  }

  return (
    <main className="view">
      {!settings.apiKey && (
        <div className="banner banner--signal" role="alert">
          <Icon name="key" />
          <span className="banner__text">
            <strong>Connect Groq to start dictating</strong>
            WhisperKey needs a free Groq API key to turn speech into text.
          </span>
          <button
            type="button"
            className="button button--small"
            onClick={() => onNavigate('settings')}
          >
            Add key
          </button>
        </div>
      )}

      {hotkeys.paused ? (
        <div className="banner" role="status">
          <Icon name="pause" />
          <span className="banner__text">
            <strong>Shortcuts are paused</strong>
            Other apps receive {prettyKeys(settings.hotkey)} until you resume.
          </span>
          <button
            type="button"
            className="button button--small"
            onClick={() => window.whisperkey.pauseHotkeys(false)}
          >
            Resume
          </button>
        </div>
      ) : (
        (!hotkeys.dictation || !hotkeys.correction) && (
          <div className="banner" role="alert">
            <Icon name="alert" />
            <span className="banner__text">
              <strong>
                {!hotkeys.dictation
                  ? `Another app is using ${prettyKeys(settings.hotkey)}`
                  : `Another app is using ${prettyKeys(settings.correctionHotkey)}`}
              </strong>
              Choose a different shortcut so WhisperKey can hear it.
            </span>
            <button
              type="button"
              className="button button--small"
              onClick={() => onNavigate('settings')}
            >
              Change
            </button>
          </div>
        )
      )}

      <section className="stage" aria-label="Dictation">
        <Dial
          phase={state.phase}
          disabled={!settings.apiKey || busy}
          label={live ? 'Finish recording' : 'Record into the dictation pad'}
          onPress={() => window.whisperkey.toggleDictation()}
        />
        <p className="stage__status" aria-live="polite">
          {status}
        </p>
        <p className="stage__sub">
          {sub}
          {(live || busy) && (
            <>
              {' '}
              <button type="button" className="link" onClick={() => window.whisperkey.cancel()}>
                Cancel
              </button>
            </>
          )}
        </p>
        <div className="shortcuts">
          <Keys combo={settings.hotkey} />
          <span>{gesture(settings.recordingMode)}, in any app</span>
          {settings.voiceCorrection && (
            <>
              <Keys combo={settings.correctionHotkey} />
              <span>Select a word, then say its replacement</span>
            </>
          )}
        </div>
        {!hotkeys.holdAvailable && settings.recordingMode !== 'toggle' && (
          <p className="stage__sub">Hold detection is unavailable here, so tap to start and stop.</p>
        )}
        {settings.apiKey && (
          <div className="speaking">
            <span className="speaking__label" id="speaking-label">
              {settings.translate ? 'Translating to English' : 'I am speaking'}
            </span>
            {!settings.translate && (
              <Segmented
                label="Language you are speaking"
                wide
                value={spoken}
                disabled={live || busy || !onSave}
                options={languages.map((option) => ({
                  value: option.value,
                  label: option.label,
                  title: option.name
                }))}
                onChange={(value) => void speakIn(value)}
              />
            )}
            <button
              type="button"
              className="link speaking__setup"
              title="Change the model, dialect and clean-up in Settings"
              onClick={() => onNavigate('settings')}
            >
              {setup(settings)}
            </button>
          </div>
        )}
      </section>

      {showPanel && <SessionPanel state={state} onCopy={() => toast({ message: 'Copied' })} />}

      <section className="section" aria-labelledby="pad-title">
        <div className="section__head">
          <h2 className="section__title" id="pad-title">
            Dictation pad
          </h2>
          <span className="section__note">
            {padWords
              ? `${number(padWords)} ${padWords === 1 ? 'word' : 'words'}`
              : 'Review before you paste'}
          </span>
        </div>
        <textarea
          className="input pad"
          aria-label="Dictation pad"
          dir="auto"
          rows={3}
          value={pad}
          placeholder="Click the microphone above and speak. Your words land here to edit and copy."
          onChange={(event) => setPad(event.target.value)}
        />
        {pad && (
          <div className="pad__foot">
            <span>Kept on this computer until you clear it.</span>
            <div className="actions">
              <button
                type="button"
                className="button button--small button--quiet"
                onClick={() => setPad('')}
              >
                Clear
              </button>
              <SpeakButton id="pad" text={pad} label />
              <button type="button" className="button button--small" onClick={() => copy(pad)}>
                <Icon name="copy" />
                Copy text
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="section" aria-labelledby="recent-title">
        <div className="section__head">
          <h2 className="section__title" id="recent-title">
            Recent
          </h2>
          {history.length > 3 && (
            <button type="button" className="link section__note" onClick={() => onNavigate('history')}>
              All {number(history.length)} in History
            </button>
          )}
        </div>
        {history.length === 0 ? (
          <div className="empty">
            <Icon name="mic" />
            <strong>Nothing dictated yet</strong>
            <span>
              Put your cursor in any app and use {prettyKeys(settings.hotkey)}. What you say is typed
              there and listed here.
            </span>
          </div>
        ) : (
          <ul className="list">
            {history.slice(0, 3).map((entry) => (
              <EntryRow key={entry.id} entry={entry} relative onCopy={(e) => copy(e.text)} />
            ))}
          </ul>
        )}
        {!settings.historyEnabled && (
          <p className="section__note">History is paused, so new dictations are not listed.</p>
        )}
      </section>

      {stats.words > 0 && (
        <section className="section" aria-labelledby="week-title">
          <div className="section__head">
            <h2 className="section__title" id="week-title">
              This week
            </h2>
            <span className="section__note">Words per day</span>
          </div>
          <div
            className="week"
            role="img"
            aria-label={`${number(weekWords)} words in the last seven days`}
          >
            {week.map((day) => (
              <div key={day.key} className={day.today ? 'week__day week__day--today' : 'week__day'}>
                <span
                  className="week__bar"
                  style={{ height: `${Math.round((day.words / tallest) * 64)}px` }}
                  title={`${number(day.words)} words`}
                />
                <span className="week__label">{day.label}</span>
              </div>
            ))}
          </div>
          <div className="figures">
            <span>
              <b>{number(weekWords)}</b>words this week
            </span>
            <span>
              <b>{number(stats.words)}</b>in total
            </span>
            <span>
              <b>{timeSaved(stats)}</b>saved over typing
            </span>
          </div>
        </section>
      )}
    </main>
  )
}
