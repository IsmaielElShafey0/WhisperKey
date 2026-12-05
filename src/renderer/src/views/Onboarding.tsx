import { useEffect, useRef, useState } from 'react'
import { MicrophoneMeter } from '@core/recorder'
import type { AppState, HotkeyStatus, Settings } from '@core/types'
import { ARABIC_DIALECTS } from '@core/arabic'
import { QUICK_LANGUAGES, speaksArabic, spokenPatch, spokenValue } from '@core/settings'
import Icon, { Mark } from '../components/Icon'
import Keys from '../components/Keys'

interface OnboardingProps {
  settings: Settings
  state: AppState
  hotkeys?: HotkeyStatus
  onSave: (patch: Partial<Settings>) => Promise<string | null>
}

const GROQ_KEYS_URL = 'https://console.groq.com/keys'
type Step = 0 | 1 | 2 | 3

function Bars({ level }: { level: number }): JSX.Element {
  const lit = Math.round(Math.min(1, level * 1.4) * 24)
  return (
    <div className="meter" aria-hidden="true">
      {Array.from({ length: 24 }, (_, i) => (
        <span key={i} className={i < lit ? 'on' : undefined} />
      ))}
    </div>
  )
}

/**
 * First run: connect Groq, say which language you speak, hear the microphone,
 * then dictate once into a box right here, with the same shortcut that works
 * in every other app.
 */
export default function Onboarding({
  settings,
  state,
  hotkeys,
  onSave
}: OnboardingProps): JSX.Element {
  const [step, setStep] = useState<Step>(settings.apiKey ? 1 : 0)
  const [key, setKey] = useState(settings.apiKey)
  const [checking, setChecking] = useState(false)
  const [keyError, setKeyError] = useState('')
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [level, setLevel] = useState(0)
  const [heard, setHeard] = useState(false)
  const [micError, setMicError] = useState('')
  const [practice, setPractice] = useState('')
  const [listening, setListening] = useState(true)
  const mic = useRef<MicrophoneMeter | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)

  async function connect(): Promise<void> {
    const value = key.trim()
    setChecking(true)
    setKeyError('')
    try {
      const result = await window.whisperkey.testKey(value)
      if (!result.ok) {
        setKeyError(result.message)
        return
      }
      const error = await onSave({ apiKey: value })
      if (error) setKeyError(error)
      else setStep(1)
    } finally {
      setChecking(false)
    }
  }

  // Listen to the microphone while its step is open and on screen, for a minute
  // at most. Closing the window only hides it, so hiding stops the meter too.
  useEffect(() => {
    if (step !== 2 || !listening) return
    let stopped = false
    const recorder = new MicrophoneMeter(settings.microphoneId, (message) => setMicError(message))
    mic.current = recorder
    setMicError('')
    const cap = setTimeout(() => setListening(false), 60000)
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') setListening(false)
    }
    document.addEventListener('visibilitychange', onVisibility)
    void navigator.mediaDevices
      .enumerateDevices()
      .then((list) => setDevices(list.filter((d) => d.kind === 'audioinput')))
      .catch(() => undefined)
    recorder
      .start()
      .then(() => {
        if (stopped) return
        void navigator.mediaDevices
          .enumerateDevices()
          .then((list) => setDevices(list.filter((d) => d.kind === 'audioinput')))
      })
      .catch((e: unknown) => {
        if (!stopped) setMicError(e instanceof Error ? e.message : 'The microphone did not open.')
      })
    const timer = setInterval(() => {
      const value = recorder.level()
      setLevel(value)
      if (value > 0.12) setHeard(true)
    }, 60)
    return () => {
      stopped = true
      clearInterval(timer)
      clearTimeout(cap)
      document.removeEventListener('visibilitychange', onVisibility)
      recorder.stop()
      mic.current = null
      setLevel(0)
    }
  }, [step, settings.microphoneId, listening])

  useEffect(() => {
    if (step === 3) box.current?.focus()
  }, [step])

  const tried = step === 3 && practice.trim().length > 0
  const spoken = spokenValue(settings)
  const finish = (): void => void onSave({ onboarded: true })
  const status = (index: Step): string =>
    index < step ? 'step step--done' : index === step ? 'step step--active' : 'step step--pending'

  return (
    <main className="view">
      <div className="welcome">
        <div>
          <Mark className="welcome__mark" />
        </div>
        <div>
          <h1 className="welcome__title">Talk instead of typing, in any app.</h1>
          <p className="welcome__lede">
            Hold a shortcut, say what you want to write, and let go. WhisperKey types it where your
            cursor is. Four short steps and you are set up.
          </p>
        </div>

        <ol className="steps">
          <li className={status(0)}>
            <div className="step__marker">
              <span className="step__number">{step > 0 ? <Icon name="check" /> : 1}</span>
            </div>
            <div className="step__body">
              <h2 className="step__title">Connect Groq</h2>
              {step === 0 ? (
                <>
                  <p className="step__text">
                    Groq runs Whisper, the speech model that turns your voice into text. A free key
                    takes about a minute and stays on this computer.
                  </p>
                  <div className="inline">
                    <input
                      className="input input--mono"
                      type="password"
                      aria-label="Groq API key"
                      placeholder="Paste your key, gsk_…"
                      spellCheck={false}
                      autoComplete="off"
                      value={key}
                      onChange={(event) => {
                        setKey(event.target.value)
                        setKeyError('')
                      }}
                      onKeyDown={(event) => event.key === 'Enter' && key.trim() && void connect()}
                    />
                    <button
                      type="button"
                      className="button button--primary"
                      disabled={!key.trim() || checking}
                      onClick={() => void connect()}
                    >
                      {checking ? 'Checking…' : 'Connect'}
                    </button>
                  </div>
                  {keyError && (
                    <p className="error-text" role="alert">
                      <Icon name="alert" />
                      {keyError}
                    </p>
                  )}
                  <div className="actions">
                    <button
                      type="button"
                      className="button button--small"
                      onClick={() => window.whisperkey.openExternal(GROQ_KEYS_URL)}
                    >
                      <Icon name="external" />
                      Get a free key
                    </button>
                  </div>
                </>
              ) : (
                <p className="step__text">Connected.</p>
              )}
            </div>
          </li>

          <li className={status(1)}>
            <div className="step__marker">
              <span className="step__number">{step > 1 ? <Icon name="check" /> : 2}</span>
            </div>
            <div className="step__body">
              <h2 className="step__title">Choose your language</h2>
              {step === 1 ? (
                <>
                  <p className="step__text">
                    Telling WhisperKey what you speak is faster and more accurate than letting it
                    guess, above all for short sentences.
                  </p>
                  <div className="choices choices--grid" role="group" aria-label="Language you speak">
                    {QUICK_LANGUAGES.map((option) => (
                      <button
                        type="button"
                        key={option.value}
                        className="choice choice--pick"
                        aria-pressed={spoken === option.value}
                        onClick={() => void onSave(spokenPatch(option.value))}
                      >
                        <strong>{option.label}</strong>
                        <span>{option.name}</span>
                      </button>
                    ))}
                  </div>
                  {speaksArabic(settings) && (
                    <label className="step__field">
                      <span className="step__text">
                        Which Arabic? WhisperKey then writes your dialect as you say it.
                      </span>
                      <select
                        className="input"
                        aria-label="Arabic dialect"
                        value={settings.arabicDialect}
                        onChange={(event) => void onSave({ arabicDialect: event.target.value })}
                      >
                        {ARABIC_DIALECTS.map((dialect) => (
                          <option key={dialect.id} value={dialect.id}>
                            {dialect.native ? `${dialect.label} · ${dialect.native}` : dialect.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="actions">
                    <button type="button" className="button button--primary" onClick={() => setStep(2)}>
                      Continue
                    </button>
                  </div>
                </>
              ) : (
                step > 1 && (
                  <p className="step__text">
                    {QUICK_LANGUAGES.find((option) => option.value === spoken)?.name ?? 'Chosen'}.
                  </p>
                )
              )}
            </div>
          </li>

          <li className={status(2)}>
            <div className="step__marker">
              <span className="step__number">{step > 2 ? <Icon name="check" /> : 3}</span>
            </div>
            <div className="step__body">
              <h2 className="step__title">Check your microphone</h2>
              {step === 2 && (
                <>
                  <p className="step__text">Say a few words. The bars should move as you speak.</p>
                  <select
                    className="input"
                    aria-label="Microphone"
                    value={settings.microphoneId}
                    onChange={(event) => void onSave({ microphoneId: event.target.value })}
                  >
                    <option value="">Windows default microphone</option>
                    {devices
                      .filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications')
                      .map((device, index) => (
                        <option key={device.deviceId} value={device.deviceId}>
                          {device.label || 'Microphone ' + (index + 1)}
                        </option>
                      ))}
                  </select>
                  <Bars level={level} />
                  {micError && (
                    <p className="error-text" role="alert">
                      <Icon name="alert" />
                      {micError}
                    </p>
                  )}
                  <div className="actions">
                    <button
                      type="button"
                      className={heard ? 'button button--primary' : 'button'}
                      onClick={() => setStep(3)}
                    >
                      {heard ? 'It hears me' : 'Continue'}
                    </button>
                    {!listening && (
                      <button
                        type="button"
                        className="button button--quiet"
                        onClick={() => setListening(true)}
                      >
                        <Icon name="mic" />
                        Listen again
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </li>

          <li className={status(3)}>
            <div className="step__marker">
              <span className="step__number">4</span>
            </div>
            <div className="step__body">
              <h2 className="step__title">Try it here</h2>
              {step === 3 && (
                <>
                  <p className="step__text">
                    With the cursor in the box, hold <Keys combo={settings.hotkey} small /> and say a
                    sentence. Let go when you finish.
                  </p>
                  {hotkeys && !hotkeys.dictation && !hotkeys.paused && (
                    <p className="error-text" role="alert">
                      <Icon name="alert" />
                      Another app is using this shortcut. Finish setup, then choose a different one
                      in Settings.
                    </p>
                  )}
                  <textarea
                    ref={box}
                    className="input pad"
                    aria-label="Practice box"
                    dir="auto"
                    rows={3}
                    value={practice}
                    placeholder="Your words appear here."
                    onChange={(event) => setPractice(event.target.value)}
                  />
                  <p className="row__hint" role="status" aria-live="polite">
                    {tried
                      ? 'That is all there is to it. The same shortcut works in every app.'
                      : state.phase === 'recording'
                        ? 'Listening… let go when you finish.'
                        : state.phase === 'transcribing'
                          ? 'Turning speech into text…'
                          : state.phase === 'error'
                            ? state.message
                            : 'A quick tap starts hands-free recording; tap again to finish.'}
                  </p>
                  <div className="actions">
                    <button
                      type="button"
                      className={tried ? 'button button--primary' : 'button'}
                      onClick={finish}
                    >
                      {tried ? 'Start using WhisperKey' : 'Finish setup'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </li>
        </ol>

        <div className="welcome__foot">
          <span className="section__note">You can change all of this later in Settings.</span>
          <button type="button" className="button button--small button--quiet" onClick={finish}>
            Skip setup
          </button>
        </div>
      </div>
    </main>
  )
}
