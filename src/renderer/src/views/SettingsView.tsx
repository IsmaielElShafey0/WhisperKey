import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  AI_MODELS,
  LANGUAGES,
  MODELS,
  TRANSLATION_MODEL,
  VOICE_MODELS,
  extraChatModels,
  fallbackModel,
  voiceModel
} from '@core/models'
import { ARABIC_DIALECTS, arabicDialect } from '@core/arabic'
import { speaksArabic, spokenPatch, spokenValue } from '@core/settings'
import { MicrophoneMeter } from '@core/recorder'
import type { HotkeyStatus, ModelAvailability, NumeralStyle, Settings } from '@core/types'
import HotkeyField from '../components/HotkeyField'
import Icon from '../components/Icon'
import ModelPicker from '../components/ModelPicker'
import Row from '../components/Row'
import Segmented from '../components/Segmented'
import SpeakButton from '../components/SpeakButton'
import Toggle from '../components/Toggle'
import { useToast } from '../components/Toast'
import { play } from '../feedback'
import { useModels } from '../useModels'

interface SettingsViewProps {
  settings: Settings
  onSave: (patch: Partial<Settings>) => Promise<string | null>
  visible: boolean
  busy: boolean
  hotkeys?: HotkeyStatus
}

const GROQ_KEYS_URL = 'https://console.groq.com/keys'

const RETENTION: Array<[number, string]> = [
  [0, 'Until I delete it'],
  [1, '1 day'],
  [7, '7 days'],
  [30, '30 days'],
  [90, '90 days']
]

const SECTIONS: Array<[string, string]> = [
  ['speech', 'Speech'],
  ['arabic', 'Arabic'],
  ['audio', 'Audio'],
  ['shortcuts', 'Shortcuts'],
  ['cleanup', 'Clean-up'],
  ['corrections', 'Corrections'],
  ['privacy', 'Privacy'],
  ['system', 'System']
]

/** A sentence each voice can be judged by. The Arabic one carries its vowel marks, as Groq advises. */
const SAMPLE = {
  ar: 'مَرْحَبًا، هَذَا صَوْتِي. سَأَقْرَأُ لَكَ مَا تُمْلِيهِ.',
  en: 'Hello, this is my voice. I will read back what you dictate.'
}

const METER_BARS = 24

function Meter({ level }: { level: number }): JSX.Element {
  const lit = Math.round(Math.min(1, level * 1.4) * METER_BARS)
  return (
    <div
      className="meter"
      role="meter"
      aria-label="Microphone input level"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(level * 100)}
    >
      {Array.from({ length: METER_BARS }, (_, i) => (
        <span key={i} className={i < lit ? 'on' : undefined} />
      ))}
    </div>
  )
}

function fill(value: number, min: number, max: number): CSSProperties {
  return { '--fill': `${((value - min) / (max - min)) * 100}%` } as CSSProperties
}

function list(items: string[]): string {
  if (items.length < 2) return items.join('')
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1]
}

/** What the saved key can and cannot use, in one sentence each. */
export function keySummary(models: ModelAvailability): { can: string; cannot: string } | null {
  const ids = models.ids
  if (!ids) return null
  const has = (id: string): boolean => ids.includes(id)
  const speech = MODELS.filter((m) => has(m.id))
  const cleanup = AI_MODELS.filter((m) => has(m.id)).length + extraChatModels(ids).length
  const voices = VOICE_MODELS.filter((m) => has(m.id))
  const can: string[] = []
  if (speech.length === MODELS.length) can.push('both speech models')
  else if (speech.length) can.push(speech[0].label)
  if (cleanup) can.push(`${cleanup} clean-up ${cleanup === 1 ? 'model' : 'models'}`)
  if (voices.length === VOICE_MODELS.length) can.push('the Arabic and English voices')
  else if (voices.length) can.push(`the ${voices[0].language === 'ar' ? 'Arabic' : 'English'} voice`)
  const missing = [...MODELS, ...AI_MODELS, ...VOICE_MODELS].filter((m) => !has(m.id))
  return {
    can: can.length ? `This key can use ${list(can)}.` : 'This key cannot use any model WhisperKey knows.',
    cannot: missing.length ? `Not on this key: ${list(missing.map((m) => m.label))}.` : ''
  }
}

export default function SettingsView({
  settings,
  onSave,
  visible,
  busy,
  hotkeys
}: SettingsViewProps): JSX.Element {
  const toast = useToast()
  const models = useModels()
  const [apiKey, setApiKey] = useState(settings.apiKey)
  const [revealKey, setRevealKey] = useState(false)
  const [keyStatus, setKeyStatus] = useState<{ ok: boolean; message: string } | null>(null)
  const [checking, setChecking] = useState(false)
  const [instructions, setInstructions] = useState(settings.aiInstructions)
  const [threshold, setThreshold] = useState(settings.holdThresholdMs)
  const [volume, setVolume] = useState(settings.soundVolume)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [testing, setTesting] = useState(false)
  const [meter, setMeter] = useState(0)
  const [micMessage, setMicMessage] = useState('')
  const [version, setVersion] = useState('')
  const [active, setActive] = useState(SECTIONS[0][0])
  const mic = useRef<MicrophoneMeter | null>(null)
  const view = useRef<HTMLElement>(null)
  const bar = useRef<HTMLElement>(null)

  useEffect(() => setApiKey(settings.apiKey), [settings.apiKey])
  useEffect(() => setInstructions(settings.aiInstructions), [settings.aiInstructions])
  useEffect(() => setThreshold(settings.holdThresholdMs), [settings.holdThresholdMs])
  useEffect(() => setVolume(settings.soundVolume), [settings.soundVolume])

  const refresh = (): void => {
    void navigator.mediaDevices
      .enumerateDevices()
      .then((list) => setDevices(list.filter((device) => device.kind === 'audioinput')))
      .catch(() => setMicMessage('Microphones could not be listed.'))
  }

  const stopTest = (): void => {
    mic.current?.stop()
    mic.current = null
    setTesting(false)
    setMeter(0)
  }

  useEffect(() => {
    refresh()
    void window.whisperkey.getInfo().then((info) => setVersion(info.version))
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', refresh)
      mic.current?.stop()
    }
  }, [])

  // A recording owns the microphone, and a hidden page must not keep it open.
  useEffect(() => {
    if (!visible || busy) stopTest()
  }, [visible, busy])
  useEffect(() => {
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') stopTest()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    if (!testing) return
    const timer = setInterval(() => setMeter(mic.current?.level() ?? 0), 60)
    const end = setTimeout(() => {
      stopTest()
      setMicMessage('Test finished after 30 seconds. Nothing was recorded or uploaded.')
    }, 30000)
    return () => {
      clearInterval(timer)
      clearTimeout(end)
    }
  }, [testing])

  // Keep the section being read in view in the bar, which scrolls when it is narrow.
  useEffect(() => {
    bar.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  async function testMic(): Promise<void> {
    if (testing) {
      stopTest()
      setMicMessage('')
      return
    }
    setMicMessage('Opening the microphone…')
    setTesting(true)
    const recorder = new MicrophoneMeter(settings.microphoneId, (message) => {
      stopTest()
      setMicMessage(message)
    })
    mic.current = recorder
    const timeout = setTimeout(() => {
      if (mic.current === recorder) {
        stopTest()
        setMicMessage('The microphone did not open. Check that Windows allows microphone access.')
      }
    }, 10000)
    try {
      await recorder.start()
      if (mic.current !== recorder) return
      setMicMessage('Speak normally and watch the bars. Nothing is recorded.')
      refresh()
    } catch (e) {
      if (mic.current === recorder) {
        stopTest()
        setMicMessage(e instanceof Error ? e.message : 'Microphone access failed.')
      }
    } finally {
      clearTimeout(timeout)
    }
  }

  async function apply(patch: Partial<Settings>): Promise<boolean> {
    const error = await onSave(patch)
    if (error) toast({ message: error, tone: 'error' })
    return !error
  }

  async function saveKey(test: boolean): Promise<void> {
    const key = apiKey.trim()
    if (key !== settings.apiKey && !(await apply({ apiKey: key }))) return
    if (!test) return
    setChecking(true)
    setKeyStatus(null)
    try {
      setKeyStatus(await window.whisperkey.testKey(key))
    } catch {
      setKeyStatus({ ok: false, message: 'The key could not be checked. Try again.' })
    } finally {
      setChecking(false)
    }
  }

  const keyChanged = apiKey.trim() !== settings.apiKey
  const summary = settings.apiKey && !keyChanged ? keySummary(models) : null
  const extra = extraChatModels(models.ids)
  const spoken = spokenValue(settings)
  const arabic = speaksArabic(settings)
  const dialect = arabicDialect(settings.arabicDialect)
  const saveThreshold = (): void => {
    if (threshold !== settings.holdThresholdMs) void apply({ holdThresholdMs: threshold })
  }
  const saveVolume = (): void => {
    if (volume !== settings.soundVolume) void apply({ soundVolume: volume })
  }
  const jump = (id: string): void => {
    setActive(id)
    view.current?.querySelector('#' + id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  // Light up the section being read, so the bar doubles as a "you are here".
  const spy = (): void => {
    const root = view.current
    if (!root) return
    const top = root.getBoundingClientRect().top + 56
    let current = SECTIONS[0][0]
    for (const [id] of SECTIONS) {
      const el = root.querySelector('#' + id)
      if (el && el.getBoundingClientRect().top <= top) current = id
    }
    if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4)
      current = SECTIONS[SECTIONS.length - 1][0]
    setActive(current)
  }

  return (
    <main className="view" ref={view} onScroll={spy}>
      <nav className="jump" aria-label="Settings sections" ref={bar}>
        {SECTIONS.map(([id, label]) => (
          <button
            type="button"
            key={id}
            aria-current={active === id ? 'location' : undefined}
            onClick={() => jump(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {busy && (
        <div className="banner" role="status">
          <Icon name="info" />
          <span className="banner__text">
            Finish or cancel the current recording to change settings.
          </span>
        </div>
      )}

      <fieldset className="fields" disabled={busy}>
        <section className="group" id="speech" aria-labelledby="speech-title">
          <h2 className="group__title" id="speech-title">
            Speech
          </h2>
          <Row
            stack
            label="API key"
            htmlFor="api-key"
            hint={
              <>
                Free at{' '}
                <button
                  type="button"
                  className="link"
                  onClick={() => window.whisperkey.openExternal(GROQ_KEYS_URL)}
                >
                  console.groq.com/keys
                </button>
                . Kept on this computer with Windows encryption.
              </>
            }
          >
            <div className="inline">
              <input
                id="api-key"
                className="input input--mono"
                type={revealKey ? 'text' : 'password'}
                value={apiKey}
                placeholder="gsk_…"
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => {
                  setApiKey(event.target.value)
                  setKeyStatus(null)
                }}
                onKeyDown={(event) => event.key === 'Enter' && void saveKey(true)}
                onBlur={() => keyChanged && void saveKey(false)}
              />
              <button
                type="button"
                className="button button--icon"
                aria-label={revealKey ? 'Hide key' : 'Show key'}
                title={revealKey ? 'Hide key' : 'Show key'}
                onClick={() => setRevealKey((on) => !on)}
              >
                <Icon name={revealKey ? 'eyeOff' : 'eye'} />
              </button>
              <button
                type="button"
                className={keyChanged ? 'button button--primary' : 'button'}
                disabled={checking || !apiKey.trim()}
                onClick={() => void saveKey(true)}
              >
                {checking ? 'Checking…' : keyChanged ? 'Save and check' : 'Check key'}
              </button>
            </div>
            {keyStatus && !keyStatus.ok && (
              <p className="error-text" role="status">
                <Icon name="alert" />
                {keyStatus.message}
              </p>
            )}
            {summary ? (
              <div className="keycheck" role="status">
                <p className="status-line status-line--good">
                  <Icon name="check" />
                  Connected to Groq. {summary.can}
                </p>
                {summary.cannot && <p className="status-line">{summary.cannot}</p>}
              </div>
            ) : (
              keyStatus?.ok && (
                <p className="status-line status-line--good" role="status">
                  <Icon name="check" />
                  {keyStatus.message}
                </p>
              )
            )}
            {!summary && !keyStatus && settings.apiKey && !keyChanged && models.error && (
              <p className="status-line" role="status">
                <Icon name="info" />
                The key has not been checked yet: {models.error}
              </p>
            )}
          </Row>
          <Row
            stack
            label="Speech model"
            hint="Groq has no Arabic-only speech model. Whisper Large v3 is its best for Arabic, and the Arabic section below tunes it to your dialect."
          >
            <ModelPicker
              label="Speech model"
              name="speech-model"
              value={settings.model}
              options={MODELS}
              available={models.ids}
              standIn={fallbackModel(settings.model, MODELS, models.ids)}
              onChange={(model) => void apply({ model })}
            />
          </Row>

          <Row
            label="I speak"
            htmlFor="language"
            hint="Choosing your language is faster and more accurate than detecting it."
          >
            <select
              id="language"
              className="input"
              value={spoken}
              disabled={settings.translate}
              onChange={(event) => void apply(spokenPatch(event.target.value))}
            >
              <option value="auto">Detect automatically</option>
              <option value="mixed">Arabic and English together</option>
              {LANGUAGES.filter((language) => language.code !== 'auto').map((language) => (
                <option key={language.code} value={language.code}>
                  {language.label}
                </option>
              ))}
            </select>
          </Row>
          <Row
            label="Translate to English"
            hint={
              models.ids && !models.ids.includes(TRANSLATION_MODEL)
                ? 'Needs Whisper Large v3, which is not on your key.'
                : 'Speak any language and WhisperKey types English. Always uses Whisper Large v3.'
            }
          >
            <Toggle
              label="Translate to English"
              checked={settings.translate}
              onChange={(translate) => void apply({ translate })}
            />
          </Row>
        </section>

        <section className="group" id="arabic" aria-labelledby="arabic-title">
          <h2 className="group__title" id="arabic-title">
            Arabic <bdi className="group__native">العربية</bdi>
          </h2>
          <Row
            label="Dialect"
            htmlFor="dialect"
            hint="Starts Whisper off with a sentence in your dialect, so everyday speech is written the way you said it instead of being turned into formal Arabic."
          >
            <select
              id="dialect"
              className="input"
              value={settings.arabicDialect}
              onChange={(event) => void apply({ arabicDialect: event.target.value })}
            >
              {ARABIC_DIALECTS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.native ? `${option.label} · ${option.native}` : option.label}
                </option>
              ))}
            </select>
          </Row>
          {dialect.primer && !arabic && !settings.translate && (
            <div className="row row--sub note">
              <Icon name="info" />
              <span className="banner__text">
                Not in use yet. The dialect applies when “I speak” is Arabic, or Arabic and English.
              </span>
              <button
                type="button"
                className="button button--small"
                onClick={() => void apply(spokenPatch('ar'))}
              >
                Use Arabic
              </button>
            </div>
          )}
          <Row
            label="Arabic punctuation"
            hint={
              <>
                Writes <bdi>،</bdi> <bdi>؛</bdi> <bdi>؟</bdi> after Arabic words in place of the Latin
                marks Whisper often returns. English words keep theirs.
              </>
            }
          >
            <Toggle
              label="Arabic punctuation"
              checked={settings.arabicPunctuation}
              onChange={(arabicPunctuation) => void apply({ arabicPunctuation })}
            />
          </Row>
          <Row label="Numbers in Arabic text" hint="English text is never changed.">
            <Segmented<NumeralStyle>
              label="Numbers in Arabic text"
              value={settings.arabicNumerals}
              options={[
                { value: 'keep', label: 'As heard' },
                { value: 'western', label: '123' },
                { value: 'arabic', label: '١٢٣' }
              ]}
              onChange={(arabicNumerals) => void apply({ arabicNumerals })}
            />
          </Row>
          <p className="group__intro">
            Arabic hesitation sounds such as <bdi>“اممم”</bdi> are removed with the other filler words,
            and AI clean-up is told to keep your dialect, never to add vowel marks, and to leave
            English words in Latin letters.
          </p>
        </section>

        <section className="group" id="audio" aria-labelledby="audio-title">
          <h2 className="group__title" id="audio-title">
            Microphone and voice
          </h2>
          <Row stack label="Input device" htmlFor="microphone-select">
            <select
              id="microphone-select"
              className="input"
              value={settings.microphoneId}
              onChange={(event) => {
                stopTest()
                void apply({ microphoneId: event.target.value })
              }}
            >
              <option value="">Windows default microphone</option>
              {devices
                .filter(
                  (device) =>
                    device.deviceId !== 'default' && device.deviceId !== 'communications'
                )
                .map((device, index) => (
                  <option value={device.deviceId} key={device.deviceId}>
                    {device.label || 'Microphone ' + (index + 1)}
                  </option>
                ))}
              {settings.microphoneId &&
                !devices.some((device) => device.deviceId === settings.microphoneId) && (
                  <option value={settings.microphoneId}>Selected microphone is disconnected</option>
                )}
            </select>
            <div className="inline">
              <button type="button" className="button" onClick={() => void testMic()}>
                <Icon name={testing ? 'stop' : 'mic'} />
                {testing ? 'Stop test' : 'Test microphone'}
              </button>
              <Meter level={meter} />
            </div>
            {micMessage && (
              <p className="row__hint" role="status">
                {micMessage}
              </p>
            )}
          </Row>
          <Row label="Sound cues" hint="A soft tone when the microphone opens and when text arrives.">
            <Toggle
              label="Sound cues"
              checked={settings.soundFeedback}
              onChange={(soundFeedback) => void apply({ soundFeedback })}
            />
          </Row>
          {settings.soundFeedback && (
            <Row sub label="Volume" htmlFor="volume">
              <input
                id="volume"
                className="slider"
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={volume}
                style={fill(volume, 0, 1)}
                onChange={(event) => setVolume(Number(event.target.value))}
                onPointerUp={saveVolume}
                onKeyUp={saveVolume}
              />
              <span className="slider__value">{Math.round(volume * 100)}%</span>
              <button
                type="button"
                className="button button--small button--icon"
                aria-label="Play a sample cue"
                title="Play a sample cue"
                onClick={() => play('start', volume)}
              >
                <Icon name="speaker" />
              </button>
            </Row>
          )}
          {VOICE_MODELS.map((model) => {
            const field = model.language === 'ar' ? 'voiceArabic' : 'voiceEnglish'
            const missing = !!models.ids && !models.ids.includes(model.id)
            return (
              <Row
                key={model.id}
                label={model.language === 'ar' ? 'Arabic reading voice' : 'English reading voice'}
                htmlFor={field}
                hint={
                  missing
                    ? `${model.label} is not on your key. Groq lists it as a preview.`
                    : model.language === 'ar'
                      ? 'Groq’s one Arabic-only model. The speaker button on a transcript reads it back, in a Saudi voice.'
                      : 'Reads back everything that is not Arabic.'
                }
              >
                <select
                  id={field}
                  className="input input--short"
                  value={settings[field]}
                  onChange={(event) => void apply({ [field]: event.target.value })}
                >
                  {voiceModel(model.language).voices.map((voice) => (
                    <option key={voice.id} value={voice.id}>
                      {voice.label}
                    </option>
                  ))}
                </select>
                <SpeakButton
                  id={'sample-' + model.language}
                  text={SAMPLE[model.language]}
                  quiet={false}
                />
              </Row>
            )
          })}
        </section>

        <section className="group" id="shortcuts" aria-labelledby="shortcuts-title">
          <h2 className="group__title" id="shortcuts-title">
            Shortcuts
          </h2>
          <p className="group__intro">
            Esc cancels while WhisperKey is busy. Ctrl + Alt + Enter inserts a held result, and Ctrl + Alt
            + Z undoes the last verified correction.
          </p>
          <Row label="Dictate anywhere" hint="Types what you say at the cursor.">
            <HotkeyField
              label="Dictate anywhere"
              value={settings.hotkey}
              onChange={(hotkey) => void apply({ hotkey })}
            />
          </Row>
          <Row
            label="Shortcut gesture"
            hint={
              settings.recordingMode === 'hold'
                ? 'Hold while you talk, release to finish.'
                : settings.recordingMode === 'toggle'
                  ? 'Tap once to start, again to finish.'
                  : 'Hold while you talk, or tap to go hands-free.'
            }
          >
            <Segmented
              label="Shortcut gesture"
              value={settings.recordingMode}
              options={[
                { value: 'both', label: 'Hold or tap' },
                { value: 'hold', label: 'Hold only' },
                { value: 'toggle', label: 'Tap' }
              ]}
              onChange={(recordingMode) => void apply({ recordingMode })}
            />
          </Row>
          {settings.recordingMode === 'both' && (
            <Row
              sub
              label="Tap length"
              htmlFor="threshold"
              hint="A press shorter than this starts hands-free recording."
            >
              <input
                id="threshold"
                className="slider"
                type="range"
                min="150"
                max="800"
                step="50"
                value={threshold}
                style={fill(threshold, 150, 800)}
                onChange={(event) => setThreshold(Number(event.target.value))}
                onPointerUp={saveThreshold}
                onKeyUp={saveThreshold}
              />
              <span className="slider__value">{threshold} ms</span>
            </Row>
          )}
          {settings.voiceCorrection && (
            <Row label="Correct a word" hint="Replaces the selected word, or finds the one you say.">
              <HotkeyField
                label="Correct a word"
                value={settings.correctionHotkey}
                onChange={(correctionHotkey) => void apply({ correctionHotkey })}
              />
            </Row>
          )}
        </section>

        <section className="group" id="cleanup" aria-labelledby="cleanup-title">
          <h2 className="group__title" id="cleanup-title">
            Clean-up
          </h2>
          <Row
            label="Remove filler words"
            hint={
              <>
                Drops “um”, “uh” and <bdi>“اممم”</bdi> before anything is pasted.
              </>
            }
          >
            <Toggle
              label="Remove filler words"
              checked={settings.removeFillers}
              onChange={(removeFillers) => void apply({ removeFillers })}
            />
          </Row>
          <Row label="Space after sentences" hint="Keeps one dictation from running into the next.">
            <Toggle
              label="Space after sentences"
              checked={settings.appendSpace}
              onChange={(appendSpace) => void apply({ appendSpace })}
            />
          </Row>
          <Row label="Skip silent recordings" hint="When no voice is heard, nothing is sent or pasted.">
            <Toggle
              label="Skip silent recordings"
              checked={settings.skipSilence}
              onChange={(skipSilence) => void apply({ skipSilence })}
            />
          </Row>
          <Row
            label="Spoken line breaks"
            hint={
              <>
                Say “new line” or “new paragraph”, or <bdi>“سطر جديد”</bdi> and{' '}
                <bdi>“فقرة جديدة”</bdi>.
              </>
            }
          >
            <Toggle
              label="Spoken line breaks"
              checked={settings.formattingCommands}
              onChange={(formattingCommands) => void apply({ formattingCommands })}
            />
          </Row>
          <Row
            label="AI clean-up"
            hint="A Groq language model fixes punctuation and grammar without changing your words. It adds about half a second, and History keeps what you actually said."
          >
            <Toggle
              label="AI clean-up"
              checked={settings.aiCleanup}
              onChange={(aiCleanup) => void apply({ aiCleanup })}
            />
          </Row>
          {settings.aiCleanup && (
            <>
              <Row sub stack label="Clean-up model">
                <ModelPicker
                  label="Clean-up model"
                  name="cleanup-model"
                  value={settings.aiModel}
                  options={AI_MODELS}
                  extra={extra}
                  available={models.ids}
                  standIn={fallbackModel(settings.aiModel, AI_MODELS, models.ids)}
                  onChange={(aiModel) => void apply({ aiModel })}
                />
              </Row>
              <Row
                sub
                stack
                label="Your instructions"
                htmlFor="ai-instructions"
                hint="Optional. For example: use British spelling, or write numbers as digits."
              >
                <textarea
                  id="ai-instructions"
                  className="input"
                  rows={2}
                  dir="auto"
                  maxLength={600}
                  value={instructions}
                  placeholder="Use British spelling."
                  onChange={(event) => setInstructions(event.target.value)}
                  onBlur={() =>
                    instructions !== settings.aiInstructions &&
                    void apply({ aiInstructions: instructions })
                  }
                />
              </Row>
            </>
          )}
        </section>

        <section className="group" id="corrections" aria-labelledby="corrections-title">
          <h2 className="group__title" id="corrections-title">
            Corrections
          </h2>
          <Row
            label="Voice correction"
            hint="Select a word and say its replacement, or say the word to find it. Finding needs an app that lets Windows read its text, such as Word or Notepad."
          >
            <Toggle
              label="Voice correction"
              checked={settings.voiceCorrection}
              onChange={(voiceCorrection) => void apply({ voiceCorrection })}
            />
          </Row>
          {settings.voiceCorrection && (
            <>
              <Row
                sub
                label="Correction language"
                htmlFor="correction-language"
                hint="The selected word decides by default, so an English name in Arabic text stays English."
              >
                <select
                  id="correction-language"
                  className="input"
                  value={settings.correctionLanguage}
                  onChange={(event) => void apply({ correctionLanguage: event.target.value })}
                >
                  <option value="context">Follow the selected word</option>
                  {LANGUAGES.filter((language) => language.code !== 'auto').map((language) => (
                    <option key={language.code} value={language.code}>
                      {language.label}
                    </option>
                  ))}
                </select>
              </Row>
              <Row
                sub
                label="One-sentence commands"
                hint={
                  <>
                    “Replace Tuesday with Thursday”, or <bdi>“استبدل الثلاثاء بكلمة الخميس”</bdi>.
                  </>
                }
              >
                <Toggle
                  label="One-sentence commands"
                  checked={settings.oneShotCorrection}
                  onChange={(oneShotCorrection) => void apply({ oneShotCorrection })}
                />
              </Row>
            </>
          )}
        </section>

        <section className="group" id="privacy" aria-labelledby="privacy-title">
          <h2 className="group__title" id="privacy-title">
            Privacy and storage
          </h2>
          <p className="group__intro">
            Audio goes to Groq to be transcribed, with your hint words
            {settings.aiCleanup ? '; with AI clean-up on, the transcript goes too' : ''}. Text you ask
            to hear is sent to Groq to be read. History and statistics never leave this computer.
          </p>
          <Row label="Paste into the active app" hint="Off copies the result instead of typing it.">
            <Toggle
              label="Paste into the active app"
              checked={settings.autoPaste}
              onChange={(autoPaste) => void apply({ autoPaste })}
            />
          </Row>
          <Row label="Keep result on clipboard" hint="Off puts back whatever you had copied before.">
            <Toggle
              label="Keep result on clipboard"
              checked={settings.copyToClipboard}
              onChange={(copyToClipboard) => void apply({ copyToClipboard })}
            />
          </Row>
          <Row label="Save history" hint="Off stops new entries; existing ones stay until deleted.">
            <Toggle
              label="Save history"
              checked={settings.historyEnabled}
              onChange={(historyEnabled) => void apply({ historyEnabled })}
            />
          </Row>
          <Row
            sub
            label="Keep history for"
            htmlFor="retention"
            hint="Up to 500 entries. Failed audio is held in memory for five minutes so Retry can use it."
          >
            <select
              id="retention"
              className="input"
              value={settings.historyRetentionDays}
              onChange={(event) => void apply({ historyRetentionDays: Number(event.target.value) })}
            >
              {RETENTION.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Row>
        </section>

        <section className="group" id="system" aria-labelledby="system-title">
          <h2 className="group__title" id="system-title">
            System
          </h2>
          <Row label="Start with Windows" hint="Opens quietly in the system tray.">
            <Toggle
              label="Start with Windows"
              checked={settings.launchAtLogin}
              onChange={(launchAtLogin) => void apply({ launchAtLogin })}
            />
          </Row>
          {hotkeys && (
            <Row
              label="Pause shortcuts"
              hint="Hands the shortcuts back to other apps, for a game or a presentation."
            >
              <Toggle
                label="Pause shortcuts"
                checked={!!hotkeys.paused}
                onChange={(value) => window.whisperkey.pauseHotkeys(value)}
              />
            </Row>
          )}
          <Row label="Status pill" hint="Where the recording status appears on screen.">
            <Segmented
              label="Status pill position"
              value={settings.pillPosition}
              options={[
                { value: 'bottom', label: 'Bottom' },
                { value: 'top', label: 'Top' }
              ]}
              onChange={(pillPosition) => void apply({ pillPosition })}
            />
          </Row>
          <div className="about">
            <span>WhisperKey {version}</span>
            <span>Changes are saved as you make them.</span>
          </div>
        </section>
      </fieldset>
    </main>
  )
}
