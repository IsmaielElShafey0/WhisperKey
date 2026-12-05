import {
  INITIAL_STATE,
  type AppState,
  type AudioPayload,
  type Candidate,
  type CaptureCommand,
  type PasteResult,
  type Purpose,
  type Settings,
  type TextSnapshot,
  type TranscriptEntry
} from '../core/types'
import {
  correctionContext,
  outputMatchesLanguage,
  sameSnapshot,
  vocabularyPrompt,
  vocabularyTerms
} from '../core/context'
import { findCandidates } from '../core/match'
import { AI_MODELS, MODELS, TRANSLATION_MODEL, fallbackModel, modelLabel } from '../core/models'
import { arabicPrimer, hasArabic, removeArabicFillers, tidyArabic } from '../core/arabic'
import { MIN_VOICED_MS, MUTE_LEVEL, stripPhantoms } from '../core/quality'
import type { PolishOptions, PolishResult } from '../core/polish'
import {
  applyDictionary,
  countWords,
  formatCommands,
  parseCorrectionCommand,
  removeFillers,
  secondPassRules,
  withSentenceSpace
} from '../core/text'
import { TranscribeError, type TranscribeOptions, type TranscribeResult } from '../core/transcribe'

export interface EngineAdapters {
  settings(): Settings
  read(hwnd: string, signal?: AbortSignal): Promise<TextSnapshot | null>
  select(target: TextSnapshot, candidate: Candidate, signal?: AbortSignal): Promise<TextSnapshot>
  find?(target: TextSnapshot, spoken: string, signal?: AbortSignal): Promise<Candidate[]>
  paste(
    text: string,
    target: TextSnapshot,
    keep: boolean,
    signal?: AbortSignal
  ): Promise<PasteResult>
  /**
   * Plain Ctrl+V into the window that was in front when recording started.
   * Ordinary dictation uses this so no application, and no document that moved
   * while Groq was thinking, can hold the text back.
   */
  pasteInto(text: string, hwnd: string, keep: boolean, signal?: AbortSignal): Promise<PasteResult>
  transcribe(
    input: { bytes: Uint8Array; mimeType: string },
    options: TranscribeOptions
  ): Promise<TranscribeResult>
  /** Optional AI clean-up. Without it, the setting has no effect. */
  polish?(text: string, options: PolishOptions): Promise<PolishResult>
  /** Model ids the key can use, as Groq last listed them; null when unknown. */
  available?(): string[] | null
  history(entry: TranscriptEntry): void
  copy(text: string): void
  state(state: AppState): void
  capture(command: CaptureCommand): void
  stop(id: string): void
  cancelCapture(id: string): void
  pad(text: string): void
}
interface Session {
  id: string
  hwnd: string
  purpose: Purpose
  abort: AbortController
  target: TextSnapshot | null
  targetPromise: Promise<TextSnapshot | null>
  payload?: AudioPayload
  started: number
  proposedReplacement?: string
  audioPurpose?: Purpose
  /** Why Windows could not read this application's text, if it could not. */
  readError?: string
  /** The last attempt was held back as silence; a retry sends it regardless. */
  silent?: boolean
  force?: boolean
}
interface Result {
  text: string
  /** The transcript before AI clean-up, when clean-up changed it. */
  raw?: string
  language?: string
  /** The speech model that answered, when it was not the one in Settings. */
  model?: string
}
const TIMEOUT_MS = 45000
const POLISH_TIMEOUT_MS = 8000
const AUDIO_EXPIRY_MS = 300000
/** A verified correction can be undone for this long; then Ctrl+Alt+Z is released. */
const UNDO_MS = 300000

/** A provider error saying the key cannot use that model, from either client. */
const modelUnavailable = (error: unknown): boolean =>
  !!error && typeof error === 'object' && (error as { modelUnavailable?: unknown }).modelUnavailable === true

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true }
    )
  })
}

export class DictationEngine {
  state: AppState = { ...INITIAL_STATE }
  private session: Session | null = null
  private correctionTarget: TextSnapshot | null = null
  private undoReceipt: { before: TextSnapshot; after: TextSnapshot; replacement: string } | null =
    null
  private undoTimer: ReturnType<typeof setTimeout> | null = null
  private expiry: ReturnType<typeof setTimeout> | null = null
  private sequence = 0
  private operationBusy = false
  private operationAbort: AbortController | null = null
  private pendingResult: Result | null = null
  constructor(private deps: EngineAdapters) {}
  private update(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch }
    this.deps.state(this.state)
  }
  private valid(s: Session): boolean {
    return this.session === s && !s.abort.signal.aborted
  }
  private clearExpiry(): void {
    if (this.expiry) clearTimeout(this.expiry)
    this.expiry = null
  }
  private armExpiry(): void {
    this.clearExpiry()
    this.expiry = setTimeout(() => {
      const s = this.session
      if (s?.payload && this.state.phase === 'error') {
        s.payload = undefined
        this.update({
          canRetry: false,
          hint: 'The temporary audio expired after five minutes. Record again.'
        })
      }
    }, AUDIO_EXPIRY_MS)
    this.expiry.unref?.()
  }
  private setUndo(receipt: DictationEngine['undoReceipt']): void {
    if (this.undoTimer) clearTimeout(this.undoTimer)
    this.undoTimer = null
    this.undoReceipt = receipt
    if (!receipt) return
    const expire = (): void => {
      if (this.undoReceipt !== receipt) return
      // Mid-paste or mid-undo: look again shortly rather than leaving Ctrl+Alt+Z
      // bound for the rest of the session.
      if (this.operationBusy) {
        this.undoTimer = setTimeout(expire, 1000)
        this.undoTimer.unref?.()
        return
      }
      this.undoTimer = null
      this.undoReceipt = null
      this.update({ canUndo: false })
    }
    this.undoTimer = setTimeout(expire, UNDO_MS)
    this.undoTimer.unref?.()
  }
  begin(kind: 'dictate' | 'pad' | 'correct', hwnd: string): boolean {
    if (this.operationBusy) return false
    if (['starting', 'recording'].includes(this.state.phase)) {
      this.stop()
      return false
    }
    if (['stopping', 'transcribing'].includes(this.state.phase)) return false
    const target =
      kind === 'correct' && this.state.phase === 'waiting' ? this.correctionTarget : null
    this.session?.abort.abort()
    this.clearExpiry()
    this.pendingResult = null
    this.correctionTarget = target
    const settings = this.deps.settings()
    const s: Session = {
      id: String(++this.sequence),
      hwnd,
      purpose:
        kind === 'correct' ? (target ? 'correction-replacement' : 'correction-target') : kind,
      abort: new AbortController(),
      target,
      started: Date.now(),
      targetPromise: Promise.resolve(target)
    }
    this.session = s
    this.update({
      ...INITIAL_STATE,
      phase: 'starting',
      sessionId: s.id,
      purpose: s.purpose,
      message: 'Starting microphone…',
      canUndo: !!this.undoReceipt
    })
    if (!settings.apiKey) {
      this.update({
        phase: 'error',
        message: 'Add your API key in Settings.',
        hint: 'Then return here and try the shortcut.'
      })
      return false
    }
    // Only corrections need a text snapshot. Dictation pastes straight into the
    // focused window, so reading the document would only add a delay and a way
    // to fail in applications that never exposed their text.
    s.targetPromise =
      kind !== 'correct'
        ? Promise.resolve(null)
        : target
          ? Promise.resolve(target)
          : this.deps.read(hwnd, s.abort.signal).catch((error: unknown) => {
              s.readError = error instanceof Error ? error.message : undefined
              return null
            })
    void s.targetPromise.then((t) => {
      if (!this.valid(s)) return
      s.target = t
      // A selection is the word to replace. So is an application Windows
      // cannot read: searching its text is impossible, but pasting over what
      // the person selected is not, so take the replacement straight away.
      if (kind === 'correct' && (t?.selected || !t?.editable))
        s.purpose = 'correction-replacement'
      const context =
        kind === 'correct'
          ? correctionContext(t, this.deps.settings())
          : { language: settings.translate ? 'en' : settings.language }
      this.update({
        purpose: s.purpose,
        language: context.language,
        target: t?.selected ?? '',
        ...(kind === 'correct' && !t?.editable
          ? {
              hint:
                (s.readError ?? 'Windows cannot read this app.') +
                ' Say the replacement for the text you selected.'
            }
          : {}),
        ...(this.state.phase === 'recording' ? { message: this.listeningMessage(s.purpose) } : {})
      })
    })
    this.deps.capture({
      id: s.id,
      microphoneId: settings.microphoneId,
      soundFeedback: settings.soundFeedback,
      soundVolume: settings.soundVolume
    })
    return true
  }
  private listeningMessage(purpose: Purpose): string {
    return purpose === 'correction-target'
      ? 'Say the word to fix'
      : purpose === 'correction-replacement'
        ? 'Say the replacement'
        : 'Listening'
  }
  recording(id: string): void {
    if (this.session?.id !== id || this.state.phase !== 'starting') return
    this.update({ phase: 'recording', message: this.listeningMessage(this.session.purpose) })
  }
  stop(): void {
    const s = this.session
    if (s && ['starting', 'recording'].includes(this.state.phase)) {
      this.update({ phase: 'stopping', message: 'Finishing recording…' })
      this.deps.stop(s.id)
    }
  }
  cancel(): void {
    const id = this.session?.id
    this.session?.abort.abort()
    this.operationAbort?.abort()
    this.session = null
    this.correctionTarget = null
    this.pendingResult = null
    this.clearExpiry()
    if (id) this.deps.cancelCapture(id)
    this.update({ ...INITIAL_STATE, canUndo: !!this.undoReceipt, message: 'Cancelled' })
  }
  recorderFailed(id: string, message: string): void {
    if (this.session?.id !== id) return
    this.session.abort.abort()
    this.update({
      phase: 'error',
      message,
      hint: 'Check the microphone in Settings, then record again.',
      canRetry: false
    })
  }
  async audio(payload: AudioPayload): Promise<void> {
    const s = this.session
    if (
      !s ||
      s.id !== payload.id ||
      !this.valid(s) ||
      !['starting', 'recording', 'stopping'].includes(this.state.phase)
    )
      return
    if (
      !Number.isFinite(payload.seconds) ||
      payload.seconds < 0.15 ||
      payload.buffer.byteLength === 0
    ) {
      this.update({
        phase: 'error',
        message: 'Recording too short',
        hint: 'Wait for the listening sound, then speak.'
      })
      return
    }
    if (payload.buffer.byteLength > 25 * 1024 * 1024) {
      this.update({
        phase: 'error',
        message: 'Recording too large',
        hint: 'Use shorter recordings.'
      })
      return
    }
    s.payload = payload
    await this.process(s)
  }
  async retry(): Promise<void> {
    const s = this.session
    if (this.operationBusy || this.state.phase !== 'error' || !s?.payload) return
    // Retrying something held back as silence means "send it anyway".
    s.force = !!s.silent
    await this.process(s)
  }
  /** Hold a recording back as silence, keeping it so Retry can send it regardless. */
  private silence(s: Session, message: string, hint: string, text = ''): void {
    s.silent = true
    this.update({ phase: 'error', message, hint, canRetry: !!s.payload, resultText: text })
    this.armExpiry()
  }
  private async transcribeOnce(
    s: Session,
    input: { bytes: Uint8Array; mimeType: string },
    options: TranscribeOptions
  ): Promise<TranscribeResult> {
    try {
      return await this.deps.transcribe(input, options)
    } catch (error) {
      if (!(error instanceof TranscribeError) || !error.transient || !this.valid(s)) throw error
      this.update({ message: 'Retrying…', hint: 'Groq did not answer. Trying once more.' })
      await wait(Math.min(error.retryAfterMs ?? 700, 4000), options.signal!)
      if (!this.valid(s) || options.signal?.aborted) throw error
      this.update({ message: 'Transcribing…', hint: 'Esc cancels before insertion.' })
      return await this.deps.transcribe(input, options)
    }
  }
  private async process(s: Session): Promise<void> {
    if (!s.payload || !this.valid(s)) return
    s.purpose = s.audioPurpose ?? s.purpose
    s.proposedReplacement = undefined
    const force = !!s.force
    s.force = false
    s.silent = false
    this.clearExpiry()
    const settings = this.deps.settings()
    // Nothing to send: save the upload, the quota and the person's document
    // from whatever Whisper would invent for an empty recording.
    if (settings.skipSilence && !force && s.payload.peak !== undefined) {
      if (s.payload.peak < MUTE_LEVEL) {
        this.silence(
          s,
          'Nothing was heard',
          'If you spoke, check that the right microphone is selected and not muted. Retry sends this recording anyway.'
        )
        return
      }
      if ((s.payload.voicedMs ?? Infinity) < MIN_VOICED_MS) {
        this.silence(
          s,
          'No speech detected',
          'Nothing was sent to Groq. Retry sends this recording anyway.'
        )
        return
      }
    }
    this.update({
      phase: 'transcribing',
      message: 'Transcribing…',
      hint: 'Esc cancels before insertion.',
      canRetry: false,
      resultText: ''
    })
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS)
    try {
      s.target = await s.targetPromise
      if (!this.valid(s)) return
      s.audioPurpose ??= s.purpose
      const correcting = s.purpose.startsWith('correction')
      // Blind: no usable snapshot. Finding a word by voice needs one, but
      // replacing a selection does not — that is a plain paste, and it works
      // in every application.
      const blind = correcting && (!s.target || !s.target.editable)
      if (blind) s.purpose = 'correction-replacement'
      const translate = !correcting && settings.translate
      const context = correcting
        ? correctionContext(s.target, settings)
        : {
            language: translate ? 'en' : settings.language,
            prompt: vocabularyPrompt(
              settings,
              translate
                ? ''
                : arabicPrimer({
                    language: settings.language,
                    mixed: settings.languagePreset === 'mixed',
                    dialect: settings.arabicDialect
                  })
            )
          }
      this.update({ language: context.language, purpose: s.purpose })
      const signal = AbortSignal.any([s.abort.signal, timeout.signal])
      const input = { bytes: new Uint8Array(s.payload.buffer), mimeType: s.payload.mimeType }
      const request = { ...context, translate, apiKey: settings.apiKey, signal }
      const wanted = translate ? TRANSLATION_MODEL : settings.model
      const onKey = this.deps.available?.() ?? null
      let model = wanted
      let modelNote = ''
      const standIn = (other: string): void => {
        model = other
        modelNote = `${modelLabel(wanted)} is not available on your key, so ${modelLabel(other)} was used. Choose a model in Settings.`
      }
      // Only one model can translate, so translation has no stand-in; plain
      // dictation does. When the key's list already shows the chosen model is
      // gone, skip the request that would fail.
      const known = !translate && onKey && !onKey.includes(wanted) ? fallbackModel(wanted, MODELS, onKey) : null
      if (known) standIn(known)
      let result: TranscribeResult
      try {
        result = await this.transcribeOnce(s, input, { ...request, model })
      } catch (error) {
        const other =
          !translate && model === wanted && modelUnavailable(error) && this.valid(s)
            ? fallbackModel(wanted, MODELS, onKey)
            : null
        if (!other) throw error
        standIn(other)
        result = await this.transcribeOnce(s, input, { ...request, model })
      }
      if (!this.valid(s)) return
      const heard = result.text.trim()
      // A correction is one short, deliberately spoken word, so a brief voice is
      // no evidence of an invented phrase there; Whisper's own doubt still is.
      let text = force
        ? heard
        : stripPhantoms(heard, result.segments, correcting ? undefined : s.payload.voicedMs)
      if (!text) {
        if (heard)
          this.silence(
            s,
            'No speech detected',
            'Whisper returned only a stock phrase it invents for silence, so nothing was pasted. Retry keeps whatever comes back.',
            heard
          )
        else
          this.silence(
            s,
            'No speech was recognized',
            'Speak closer to the microphone. Retry sends this recording again.'
          )
        return
      }
      if (s.purpose === 'correction-target' && s.target) {
        const command = settings.oneShotCorrection ? parseCorrectionCommand(text) : null
        if (command) {
          text = command.target
          s.proposedReplacement = command.replacement
        }
        const needle = text.replace(/^[\s"“”]+|[\s.!?؟،"“”]+$/gu, '')
        const exact = this.deps.find ? await this.deps.find(s.target, needle, s.abort.signal) : []
        if (!this.valid(s)) return
        const candidates = exact.length
          ? exact
          : findCandidates(s.target.text, text, s.target.start)
        if (!candidates.length)
          throw new Error(
            'Word not found. Select the word manually, then use the correction shortcut.'
          )
        this.update({ candidates })
        if (candidates.length > 1 || !candidates[0].score || candidates[0].score < 1) {
          s.payload = undefined
          this.update({
            phase: 'choosing',
            message: 'Choose the word to replace',
            hint: 'Use the numbered choices below. Esc cancels.'
          })
          return
        }
        await this.chooseCandidate(0)
        return
      }
      if (correcting) {
        text = applyDictionary(text, settings.dictionary)
        // Remove automatic sentence-ending punctuation from an isolated word replacement.
        if (blind || (s.target?.selected && !/[.!?؟،]$/u.test(s.target.selected)))
          text = text.replace(/[.!?؟،]+$/u, '')
        if (!outputMatchesLanguage(text, context.language))
          throw new Error(
            'The replacement language does not match. Choose the correction language and retry.'
          )
        await this.deliver(s, { text, model, note: modelNote || undefined }, result.ms)
        return
      }
      const language = context.language !== 'auto' ? context.language : result.language
      const prepared = this.prepare(text, settings, force, language)
      if (!prepared) {
        this.silence(
          s,
          'Only hesitation was heard',
          'Nothing was pasted. Retry sends this recording again.',
          text
        )
        return
      }
      const final = await this.cleanup(s, prepared, settings, language)
      if (!this.valid(s)) return
      const note = [modelNote, final.note].filter(Boolean).join(' ') || undefined
      await this.deliver(s, { ...final, note, language, model }, result.ms)
    } catch (error) {
      if (!this.valid(s)) return
      this.update({
        phase: 'error',
        message: timeout.signal.aborted
          ? 'Transcription timed out'
          : error instanceof Error
            ? error.message
            : 'Transcription failed',
        hint:
          error instanceof TranscribeError
            ? error.hint
            : 'Retry uses the same audio. Discard removes it from memory.',
        canRetry: !!s.payload
      })
      this.armExpiry()
    } finally {
      clearTimeout(timer)
    }
  }
  /** The local, instant steps: hesitations out, personal spellings in, spoken line breaks. */
  private prepare(
    text: string,
    settings: Settings,
    keepEverything: boolean,
    language?: string
  ): string {
    // A lone "um" is a filler only in English; in German or Portuguese it is a word.
    let value =
      settings.removeFillers && !keepEverything ? removeFillers(text, language === 'en') : text
    if (settings.removeFillers && !keepEverything && hasArabic(value))
      value = removeArabicFillers(value)
    // Arabic marks and numerals first, so the person's own dictionary has the last word.
    value = this.tidy(value, settings)
    value = applyDictionary(value, settings.dictionary)
    if (settings.formattingCommands) value = formatCommands(value)
    return value.trim()
  }
  private tidy(text: string, settings: Settings): string {
    return tidyArabic(text, {
      punctuation: settings.arabicPunctuation,
      numerals: settings.arabicNumerals
    })
  }
  /** Optional AI clean-up. Any failure keeps the local result and says why. */
  private async cleanup(
    s: Session,
    text: string,
    settings: Settings,
    language?: string
  ): Promise<{ text: string; raw?: string; note?: string }> {
    if (!settings.aiCleanup || !this.deps.polish || countWords(text) < 4) return { text }
    this.update({ message: 'Cleaning up…', hint: 'Esc cancels before insertion.' })
    const polish = this.deps.polish
    let timeout = AbortSignal.timeout(POLISH_TIMEOUT_MS)
    const run = (model: string): Promise<PolishResult> =>
      polish(text, {
        apiKey: settings.apiKey,
        model,
        language,
        dialect: settings.arabicDialect,
        instructions: settings.aiInstructions,
        vocabulary: vocabularyTerms(settings),
        signal: AbortSignal.any([s.abort.signal, timeout])
      })
    const wanted = settings.aiModel
    const onKey = this.deps.available?.() ?? null
    let model = wanted
    let note: string | undefined
    const standIn = (other: string): void => {
      model = other
      note = `${modelLabel(wanted)} is not available on your key, so ${modelLabel(other)} cleaned this up. Choose a clean-up model in Settings.`
    }
    // The chosen model left this key: use the next one rather than skip the step.
    const known = onKey && !onKey.includes(wanted) ? fallbackModel(wanted, AI_MODELS, onKey) : null
    if (known) standIn(known)
    try {
      let result: PolishResult
      try {
        result = await run(model)
      } catch (error) {
        const other =
          model === wanted && modelUnavailable(error) && this.valid(s)
            ? fallbackModel(wanted, AI_MODELS, onKey)
            : null
        if (!other) throw error
        standIn(other)
        timeout = AbortSignal.timeout(POLISH_TIMEOUT_MS)
        result = await run(other)
      }
      const polished = applyDictionary(
        this.tidy(result.text, settings),
        secondPassRules(settings.dictionary)
      )
      return polished === text ? { text, note } : { text: polished, raw: text, note }
    } catch (error) {
      const reason = timeout.aborted
        ? 'it took too long'
        : error instanceof Error
          ? error.message
          : 'it failed'
      return { text, note: `AI clean-up was skipped because ${reason}.` }
    }
  }
  async chooseCandidate(index: number): Promise<void> {
    if (this.operationBusy) return
    const s = this.session,
      candidate = this.state.candidates[index]
    if (!s?.target || !candidate || !this.valid(s)) return
    this.operationBusy = true
    try {
      const selected = await this.deps.select(s.target, candidate, s.abort.signal)
      if (!this.valid(s)) return
      s.target = selected
      s.targetPromise = Promise.resolve(selected)
      this.correctionTarget = selected
      const context = correctionContext(selected, this.deps.settings())
      if (s.proposedReplacement) {
        const replacement = applyDictionary(s.proposedReplacement, this.deps.settings().dictionary)
        if (!outputMatchesLanguage(replacement, context.language))
          throw new Error('Select the word and dictate its replacement in the same language.')
        s.purpose = 'correction-replacement'
        this.update({
          purpose: s.purpose,
          language: context.language,
          target: selected.logicalSelected ?? selected.selected,
          candidates: []
        })
        await this.deliver(s, { text: replacement }, 0)
      } else {
        s.payload = undefined
        this.update({
          phase: 'waiting',
          message: 'Say the replacement',
          hint: 'Use the correction shortcut again. Esc cancels.',
          target: selected.logicalSelected ?? selected.selected,
          language: context.language,
          candidates: [],
          canRetry: false
        })
      }
    } catch (e) {
      if (this.valid(s))
        this.update({
          phase: 'error',
          message: e instanceof Error ? e.message : 'Selection failed',
          hint: 'Select the word manually and try again.',
          canRetry: !!s.payload,
          candidates: []
        })
      if (this.valid(s) && s.payload) this.armExpiry()
    } finally {
      this.operationBusy = false
    }
  }
  private async deliver(
    s: Session,
    result: Result & { note?: string },
    ms: number
  ): Promise<void> {
    if (!this.valid(s)) return
    const settings = this.deps.settings()
    const text = result.text
    // A finished sentence gets a trailing space so the next dictation does not
    // run into it. History and the clipboard keep the words alone.
    const output =
      s.purpose === 'dictate' && settings.appendSpace ? withSentenceSpace(text) : text
    let outcome = settings.historyEnabled ? 'Saved' : 'Ready to copy',
      hint = result.note ?? ''
    let pending = false
    if (s.purpose === 'pad') {
      this.deps.pad(text)
      outcome = 'Added to dictation pad'
    } else if (s.purpose === 'correction-replacement' && s.target) {
      // Replacing a selection Windows can see overwrites known text and has to
      // be undoable, so this route stays guarded: the field is re-checked
      // before and after the paste.
      this.operationBusy = true
      let pasted: PasteResult
      try {
        pasted = await this.deps.paste(text, s.target, settings.copyToClipboard, s.abort.signal)
      } finally {
        this.operationBusy = false
      }
      if (!this.valid(s)) return
      outcome = pasted.verified ? 'Pasted' : pasted.sent ? 'Paste attempted' : 'Ready to insert'
      hint =
        pasted.reason ||
        (pasted.sent && !pasted.verified ? 'Check the destination before pasting again.' : '')
      pending = !pasted.sent
      if (pending) this.pendingResult = result
      if (pasted.verified && pasted.after)
        this.setUndo({ before: s.target, after: pasted.after, replacement: text })
    } else if (settings.autoPaste || s.purpose === 'correction-replacement') {
      // Ordinary dictation inserts at the cursor, and a replacement in an app
      // Windows cannot read overwrites the person's own selection. Both undo
      // with the target application's own Undo, so both paste straight into
      // the window that was in front when recording started.
      const replacing = s.purpose === 'correction-replacement'
      this.operationBusy = true
      let pasted: PasteResult
      try {
        pasted = await this.deps.pasteInto(
          output,
          s.hwnd,
          settings.copyToClipboard,
          s.abort.signal
        )
      } finally {
        this.operationBusy = false
      }
      if (!this.valid(s)) return
      outcome = pasted.sent ? (replacing ? 'Replaced' : 'Pasted') : 'Ready to insert'
      if (pasted.sent && replacing)
        hint =
          (s.readError ? s.readError + ' ' : '') +
          'The replacement was pasted over your selection, so use this app’s own Undo to reverse it.'
      pending = !pasted.sent
      if (pending) {
        hint = pasted.reason ?? 'Return to the field you were typing in, then insert the result.'
        this.pendingResult = result
        if (settings.copyToClipboard) this.deps.copy(text)
      } else if (settings.copyToClipboard && output !== text) {
        // The paste needed the trailing space; the clipboard keeps the words alone.
        this.deps.copy(text)
      }
    } else if (settings.copyToClipboard) {
      this.deps.copy(text)
      outcome = 'Copied'
    }
    if (!this.valid(s)) return
    try {
      this.deps.history({
        id: s.id + '-' + s.started,
        text,
        at: s.started,
        ms,
        seconds: s.payload?.seconds ?? 0,
        outcome,
        language: result.language ?? this.state.language,
        model:
          result.model ??
          (settings.translate && !s.purpose.startsWith('correction')
            ? TRANSLATION_MODEL
            : settings.model),
        purpose: s.purpose,
        ...(result.raw ? { raw: result.raw } : {})
      })
    } catch {
      if (outcome === 'Saved') outcome = 'Ready to copy'
      hint = (hint ? hint + ' ' : '') + 'History could not be saved; copy the result below.'
    }
    s.payload = undefined
    this.correctionTarget = null
    this.update({
      phase: 'done',
      message: outcome,
      hint,
      resultText: text,
      pendingInsert: pending,
      canRetry: false,
      canUndo: !!this.undoReceipt,
      candidates: [],
      polished: !!result.raw,
      ...(result.language ? { language: result.language } : {})
    })
  }
  async insertPending(): Promise<void> {
    const pending = this.pendingResult,
      s = this.session
    if (!pending || !s || this.operationBusy || !this.valid(s)) return
    this.pendingResult = null
    // Report the attempt, so a second "Ready to insert" reads as news and the
    // person sees why the text is still waiting.
    this.update({ phase: 'transcribing', message: 'Inserting…', hint: '' })
    try {
      await this.deliver(s, pending, 0)
    } catch (e) {
      if (this.valid(s)) {
        this.pendingResult = pending
        this.update({
          phase: 'done',
          message: 'Ready to copy',
          hint: e instanceof Error ? e.message : 'Insertion failed.',
          pendingInsert: true
        })
      }
    }
  }
  async undo(): Promise<void> {
    if (
      this.operationBusy ||
      ['starting', 'recording', 'stopping', 'transcribing'].includes(this.state.phase)
    )
      return
    const receipt = this.undoReceipt
    if (!receipt) return
    this.operationBusy = true
    const controller = new AbortController()
    this.operationAbort = controller
    this.update({
      phase: 'transcribing',
      message: 'Undoing correction…',
      hint: 'Esc cancels before insertion.'
    })
    try {
      const current = await this.deps.read(receipt.after.hwnd, controller.signal)
      if (controller.signal.aborted) return
      if (!current || !sameSnapshot(current, receipt.after))
        throw new Error('The document or cursor changed. Undo was not applied.')
      const candidate: Candidate = {
        text: receipt.replacement,
        start: receipt.before.start,
        end: receipt.before.start + receipt.replacement.length,
        score: 1,
        context: ''
      }
      const selected = await this.deps.select(current, candidate, controller.signal)
      if (controller.signal.aborted) return
      const result = await this.deps.paste(
        receipt.before.selected,
        selected,
        this.deps.settings().copyToClipboard,
        controller.signal
      )
      if (controller.signal.aborted) return
      this.setUndo(null)
      this.update({
        phase: 'done',
        canUndo: false,
        message: result.verified
          ? 'Correction undone'
          : result.sent
            ? 'Undo attempted'
            : 'Undo not applied',
        hint: result.reason ?? ''
      })
    } catch (e) {
      if (!controller.signal.aborted)
        this.update({
          phase: 'done',
          message: e instanceof Error ? e.message : 'Undo unavailable',
          hint: 'Return to the unchanged document, or use its own undo command.'
        })
    } finally {
      this.operationBusy = false
      this.operationAbort = null
    }
  }
  shutdown(): void {
    this.cancel()
    this.setUndo(null)
  }
  interrupted(): void {
    this.cancel()
    this.update({
      phase: 'error',
      message: 'Recording interrupted',
      hint: 'The audio window restarted. Record again when ready.'
    })
  }
}
