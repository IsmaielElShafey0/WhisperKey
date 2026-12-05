import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_SETTINGS, type Settings, type TextSnapshot } from '../src/core/types'
import {
  correctionContext,
  outputMatchesLanguage,
  sameSnapshot,
  fitPrompt,
  vocabularyFit,
  vocabularyPrompt,
  vocabularyTerms
} from '../src/core/context'
import {
  applyDictionary,
  countWords,
  formatCommands,
  parseCorrectionCommand,
  removeFillers,
  secondPassRules,
  withSentenceSpace
} from '../src/core/text'
import { canonical, stripPhantoms } from '../src/core/quality'
import { acceptPolish, polish, polishMessages, PolishError, reasoningOptions } from '../src/core/polish'
import {
  ARABIC_DIALECTS,
  arabicDialect,
  arabicNumerals,
  arabicPrimer,
  arabicPunctuation,
  isArabic,
  removeArabicFillers,
  tidyArabic
} from '../src/core/arabic'
import {
  AI_MODELS,
  MODELS,
  RETIRED_MODELS,
  extraChatModels,
  fallbackModel,
  modelLabel
} from '../src/core/models'
import { SPEECH_LIMIT, speak, speechLanguage, speechParts, SpeechError } from '../src/core/speech'
import { formatHistory } from '../src/core/export'
import { highlight, matchRanges } from '../src/renderer/src/format'
import { dayKey } from '../src/main/store'
import { findCandidates, normalize } from '../src/core/match'
import { CaptureController } from '../src/core/capture'
import { migrateSettings, mergeSettings } from '../src/core/settings'
import { DictationEngine, type EngineAdapters } from '../src/main/engine'
import { Store } from '../src/main/store'
import { pasteIntoTarget, pasteIntoWindow } from '../src/main/injector'
import {
  checkApiKey,
  describeFailure,
  retryAfter,
  transcribe,
  TranscribeError
} from '../src/core/transcribe'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import SessionPanel from '../src/renderer/src/components/SessionPanel'
import HomeView from '../src/renderer/src/views/HomeView'
import SettingsView, { keySummary } from '../src/renderer/src/views/SettingsView'
import HistoryView from '../src/renderer/src/views/HistoryView'
import DictionaryView from '../src/renderer/src/views/DictionaryView'
import Onboarding from '../src/renderer/src/views/Onboarding'
import { INITIAL_STATE, EMPTY_STATS } from '../src/core/types'
import { stopOnRelease } from '../src/core/gesture'
const tick = () => new Promise<void>((r) => setImmediate(r))
const snapshot = (
  text: string,
  selected = '',
  at = selected ? text.indexOf(selected) : text.length
): TextSnapshot => ({
  hwnd: '123',
  runtimeId: '1.2.3',
  text,
  start: at,
  end: at + selected.length,
  selected,
  culture: 'en-US',
  editable: true
})
const settings = (patch: Partial<Settings> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  apiKey: 'test-key',
  dictionary: [],
  ...patch
})
function fixture(
  initial = snapshot('hello world'),
  patch: Partial<Settings> = {},
  responses: Array<string | Error> = ['new text']
) {
  let current = structuredClone(initial),
    config = settings(patch)
  const requests: any[] = [],
    events: any[] = [],
    history: any[] = []
  let pasted = 0
  const deps: EngineAdapters = {
    settings: () => config,
    read: async (hwnd) => (hwnd === current.hwnd ? structuredClone(current) : null),
    select: async (expected, c) => {
      assert.ok(sameSnapshot(expected, current), 'selection target changed')
      current = { ...current, start: c.start, end: c.end, selected: c.text }
      return structuredClone(current)
    },
    paste: async (text, target) => {
      if (!sameSnapshot(target, current))
        return { sent: false, verified: false, reason: 'Destination changed.' }
      pasted++
      current = {
        ...current,
        text: current.text.slice(0, current.start) + text + current.text.slice(current.end),
        start: current.start + text.length,
        end: current.start + text.length,
        selected: ''
      }
      return { sent: true, verified: true, after: structuredClone(current) }
    },
    pasteInto: async (text, hwnd) => {
      if (hwnd !== current.hwnd)
        return { sent: false, verified: false, reason: 'You moved to another window.' }
      pasted++
      current = {
        ...current,
        text: current.text.slice(0, current.start) + text + current.text.slice(current.end),
        start: current.start + text.length,
        end: current.start + text.length,
        selected: ''
      }
      return { sent: true, verified: false, direct: true }
    },
    transcribe: async (input, options) => {
      requests.push({ input, options })
      const value = responses.shift() ?? 'new text'
      if (value instanceof Error) throw value
      return { text: value, ms: 123 }
    },
    history: (e) => history.push(e),
    copy: (text) => events.push(['copy', text]),
    state: () => undefined,
    capture: (c) => events.push(['start', c.id]),
    stop: (id) => events.push(['stop', id]),
    cancelCapture: (id) => events.push(['cancel', id]),
    pad: (text) => events.push(['pad', text])
  }
  const engine = new DictationEngine(deps)
  return {
    engine,
    deps,
    requests,
    events,
    history,
    get current() {
      return current
    },
    set current(v) {
      current = v
    },
    get pasted() {
      return pasted
    },
    setConfig(p: Partial<Settings>) {
      config = { ...config, ...p }
    },
    async record(kind: 'dictate' | 'pad' | 'correct' = 'dictate') {
      engine.begin(kind, '123')
      await tick()
      await engine.audio({
        id: engine.state.sessionId!,
        buffer: new Uint8Array([1, 2, 3]).buffer,
        mimeType: 'audio/webm',
        seconds: 1
      })
    }
  }
}
test('selected Arabic word controls language even with English dictation preference', () => {
  const c = correctionContext(
    snapshot('سأزور القاهرة غدا', 'القاهرة'),
    settings({ language: 'en' })
  )
  assert.equal(c.language, 'ar')
  assert.match(c.prompt, /القاهرة/)
})
test('selected English word in an Arabic sentence stays English', () => {
  assert.equal(
    correctionContext(snapshot('افتح الملف في GitHub الآن', 'GitHub'), settings()).language,
    'en'
  )
})
test('nearby sentence controls target lookup; explicit override takes precedence', () => {
  const t = snapshot('Hello world.\nسأزور القاهرة غدا')
  assert.equal(correctionContext(t, settings()).language, 'ar')
  assert.equal(correctionContext(t, settings({ correctionLanguage: 'en' })).language, 'en')
})
test('culture disambiguates scripts and context is bounded', () => {
  const s = { ...snapshot('Bonjour à tous', 'Bonjour'), culture: 'fr-FR' }
  assert.equal(correctionContext(s, settings()).language, 'fr')
  assert.ok(correctionContext(snapshot('س'.repeat(5000)), settings()).prompt.length <= 400)
  assert.equal(outputMatchesLanguage('Thursday', 'ar'), false)
  assert.ok(new TextEncoder().encode(fitPrompt('مرحبا '.repeat(500))).length <= 220)
})

test('clipboard restoration preserves text, formatting and images together', async () => {
  let formats = ['text/plain', 'text/html', 'text/rtf', 'image/png'],
    text = 'original',
    restored: any
  const image = { fixture: true }
  ;(globalThis as any).__electronTest = {
    clipboard: {
      availableFormats: () => formats,
      readText: () => text,
      readHTML: () => '<b>original</b>',
      readRTF: () => '{rtf}',
      readImage: () => image,
      writeText: (t: string) => {
        text = t
        formats = ['text/plain']
      },
      write: (d: any) => {
        restored = d
      },
      clear: () => {
        restored = {}
      }
    }
  }
  ;(globalThis as any).__pasteTest = async () => ({ sent: true, verified: true })
  const r = await pasteIntoTarget('new', snapshot(''), false)
  assert.equal(r.verified, true)
  assert.deepEqual(restored, { text: 'original', html: '<b>original</b>', rtf: '{rtf}', image })
})
test('unknown clipboard formats are preserved without attempting injection', async () => {
  let writes = 0,
    sent = 0
  ;(globalThis as any).__electronTest = {
    clipboard: { availableFormats: () => ['FileNameW'], writeText: () => writes++ }
  }
  ;(globalThis as any).__pasteTest = async () => {
    sent++
    return { sent: true, verified: true }
  }
  const r = await pasteIntoTarget('new', snapshot(''), false)
  assert.equal(r.sent, false)
  assert.equal(writes, 0)
  assert.equal(sent, 0)
})
test('a newer clipboard copy is not overwritten during restoration', async () => {
  let text = 'original',
    restored = false
  ;(globalThis as any).__electronTest = {
    clipboard: {
      availableFormats: () => ['text/plain'],
      readText: () => text,
      writeText: (t: string) => (text = t),
      write: () => {
        restored = true
      }
    }
  }
  ;(globalThis as any).__pasteTest = async () => {
    text = 'copied during transcription'
    return { sent: false, verified: false }
  }
  await pasteIntoTarget('new', snapshot(''), false)
  assert.equal(restored, false)
  assert.equal(text, 'copied during transcription')
})
test('cancelling undo before selection prevents another mutation', async () => {
  const f = fixture(snapshot('hello world', 'world'), {}, ['everyone'])
  await f.record('correct')
  let resolve!: (s: TextSnapshot) => void
  f.deps.read = () => new Promise((r) => (resolve = r))
  const undo = f.engine.undo()
  f.engine.cancel()
  resolve(f.current)
  await undo
  assert.equal(f.pasted, 1)
  assert.equal(f.current.text, 'hello everyone')
})
test('Arabic normalized diacritics and letters match without losing token offsets', () => {
  assert.equal(normalize('إسماعيل'), normalize('اسماعيل'))
  const list = findCandidates('قابلت مُحَمَّد اليوم', 'محمد', 12)
  assert.equal(list[0].text, 'مُحَمَّد')
  assert.equal(list[0].start, 6)
})
test('repeated words rank near the caret and partial words require confirmation', () => {
  const list = findCandidates('Tuesday then Friday then Tuesday', 'Tuesday', 2)
  assert.equal(list.length, 2)
  assert.equal(list[0].start, 0)
  assert.equal(findCandidates('concatenate', 'cat', 0).length, 0)
})
test('dictionary replacement has Unicode boundaries, longest matches, and no chaining', () => {
  assert.equal(
    applyDictionary('cat cats a', [
      { from: 'cat', to: 'dog' },
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' }
    ]),
    'dog cats b'
  )
  assert.equal(applyDictionary('اسماعيل جاء', [{ from: 'اسماعيل', to: 'إسماعيل' }]), 'إسماعيل جاء')
})
test('explicit formatting and single-sentence corrections parse in both languages', () => {
  assert.equal(formatCommands('Hello new paragraph World'), 'Hello\n\nWorld')
  assert.equal(formatCommands('مرحبا سطر جديد أهلا'), 'مرحبا\nأهلا')
  assert.deepEqual(parseCorrectionCommand('Replace Tuesday with Thursday.'), {
    target: 'Tuesday',
    replacement: 'Thursday'
  })
  assert.deepEqual(parseCorrectionCommand('استبدل الثلاثاء بكلمة الخميس'), {
    target: 'الثلاثاء',
    replacement: 'الخميس'
  })
  assert.equal(parseCorrectionCommand('We should replace things with care'), null)
})
test('old settings migrate gestures without overwriting preferences', () => {
  assert.equal(migrateSettings({ holdToTalk: false }).recordingMode, 'toggle')
  assert.throws(() => mergeSettings(settings(), { correctionHotkey: DEFAULT_SETTINGS.hotkey }))
  assert.throws(() => mergeSettings(settings(), { dictionary: [{ from: '', to: 'x' }] }))
})
test('selected correction uses sentence context and verifies insertion', async () => {
  const f = fixture(snapshot('سأزور القاهرة غدا', 'القاهرة'), { language: 'en' }, ['الإسكندرية.'])
  await f.record('correct')
  assert.equal(f.requests[0].options.language, 'ar')
  assert.match(f.requests[0].options.prompt, /سأزور/)
  assert.equal(f.current.text, 'سأزور الإسكندرية غدا')
  assert.equal(f.engine.state.message, 'Pasted')
  assert.equal(f.engine.state.canUndo, true)
  f.engine.shutdown()
})
test('two-stage correction switches to target language for the replacement', async () => {
  const f = fixture(snapshot('افتح GitHub الآن'), {}, ['GitHub', 'GitLab'])
  await f.record('correct')
  assert.equal(f.engine.state.phase, 'waiting')
  assert.equal(f.engine.state.target, 'GitHub')
  await f.record('correct')
  assert.equal(f.requests[1].options.language, 'en')
  assert.equal(f.current.text, 'افتح GitLab الآن')
  f.engine.shutdown()
})
test('wrong replacement script remains recoverable and never pastes', async () => {
  const f = fixture(snapshot('موعد الثلاثاء', 'الثلاثاء'), {}, ['Thursday'])
  await f.record('correct')
  assert.equal(f.pasted, 0)
  assert.equal(f.engine.state.canRetry, true)
  f.engine.shutdown()
})
test('ambiguous occurrences await a choice before replacing', async () => {
  const f = fixture(snapshot('Tuesday then Tuesday', '', 0), {}, ['Tuesday', 'Thursday'])
  await f.record('correct')
  assert.equal(f.engine.state.phase, 'choosing')
  assert.equal(f.pasted, 0)
  await f.engine.chooseCandidate(1)
  assert.equal(f.engine.state.phase, 'waiting')
  await f.record('correct')
  assert.equal(f.current.text, 'Tuesday then Thursday')
  f.engine.shutdown()
})
test('single-sentence correction works without a second recording', async () => {
  const f = fixture(snapshot('Meet Tuesday'), { oneShotCorrection: true }, [
    'Replace Tuesday with Thursday'
  ])
  await f.record('correct')
  assert.equal(f.current.text, 'Meet Thursday')
  assert.equal(f.requests.length, 1)
  f.engine.shutdown()
})
test('a changed field holds a correction but never blocks ordinary dictation', async () => {
  const f = fixture(snapshot('hello world', 'world'), {}, ['everyone'])
  f.deps.transcribe = async () => {
    f.current = { ...f.current, runtimeId: 'other-field' }
    return { text: 'everyone', ms: 20 }
  }
  await f.record('correct')
  assert.equal(f.pasted, 0)
  assert.equal(f.engine.state.pendingInsert, true)
  assert.equal(f.engine.state.message, 'Ready to insert')
  f.engine.shutdown()

  // Dictation inserts at the cursor, so a document that moved while Groq was
  // thinking is no reason to withhold the text.
  const g = fixture(snapshot('hello'))
  g.deps.transcribe = async () => {
    g.current = { ...g.current, runtimeId: 'other-field' }
    return { text: ' world', ms: 20 }
  }
  await g.record()
  assert.equal(g.pasted, 1)
  assert.equal(g.engine.state.pendingInsert, false)
  assert.equal(g.engine.state.message, 'Pasted')
  assert.equal(g.current.text, 'helloworld')
  g.engine.shutdown()
})

test('dictation into another window is held until it is inserted deliberately', async () => {
  const f = fixture(snapshot('hello'))
  f.engine.begin('dictate', 'a-different-window')
  await tick()
  await f.engine.audio({
    id: f.engine.state.sessionId!,
    buffer: new Uint8Array([1, 2, 3]).buffer,
    mimeType: 'audio/webm',
    seconds: 1
  })
  assert.equal(f.pasted, 0)
  assert.equal(f.engine.state.pendingInsert, true)
  assert.equal(f.engine.state.message, 'Ready to insert')
  f.engine.shutdown()
})

test('dictation pastes without any UI Automation snapshot of the destination', async () => {
  const f = fixture()
  f.deps.read = async () => {
    assert.fail('dictation must not read the document')
  }
  await f.record()
  assert.equal(f.pasted, 1)
  assert.equal(f.engine.state.message, 'Pasted')
  f.engine.shutdown()
})
test('cancelled transcription cannot paste or append history when it resolves late', async () => {
  const f = fixture()
  let resolve!: (value: any) => void
  f.deps.transcribe = () =>
    new Promise((r) => {
      resolve = r
    })
  f.engine.begin('dictate', '123')
  await tick()
  const work = f.engine.audio({
    id: f.engine.state.sessionId!,
    buffer: new ArrayBuffer(4),
    mimeType: 'audio/webm',
    seconds: 1
  })
  await tick()
  f.engine.cancel()
  resolve({ text: 'late', ms: 10 })
  await work
  assert.equal(f.pasted, 0)
  assert.equal(f.history.length, 0)
  assert.equal(f.engine.state.phase, 'idle')
})
test('retry resubmits the same audio and discards it after success', async () => {
  const f = fixture(snapshot(''), {}, [new Error('offline'), 'hello'])
  await f.record()
  assert.equal(f.engine.state.canRetry, true)
  await f.engine.retry()
  assert.equal(f.engine.state.phase, 'done')
  assert.equal(f.engine.state.canRetry, false)
  assert.deepEqual(f.requests[0].input.bytes, f.requests[1].input.bytes)
  assert.equal(f.pasted, 1)
  f.engine.shutdown()
})
test('clipboard-only and saved-only modes report the actual outcome', async () => {
  const f = fixture(snapshot(''), { autoPaste: false }, ['hello'])
  await f.record()
  assert.equal(f.pasted, 0)
  assert.equal(f.engine.state.message, 'Copied')
  f.engine.shutdown()
  const g = fixture(snapshot(''), { autoPaste: false, copyToClipboard: false }, ['hello'])
  await g.record()
  assert.equal(g.engine.state.message, 'Saved')
  assert.equal(
    g.events.some((e) => e[0] === 'copy'),
    false
  )
  g.engine.shutdown()
})
test('an app Windows cannot read still replaces the selected word', async () => {
  const f = fixture(snapshot('moved to Tuesday', 'Tuesday'), {}, ['Thursday.'])
  f.deps.read = async () => {
    throw new Error('This app does not expose its text to Windows.')
  }
  await f.record('correct')
  assert.equal(f.engine.state.phase, 'done')
  assert.equal(f.engine.state.message, 'Replaced')
  assert.match(f.engine.state.hint, /does not expose its text/)
  assert.match(f.engine.state.hint, /own Undo/)
  // Sentence punctuation invented around a single spoken word is dropped.
  assert.equal(f.current.text, 'moved to Thursday')
  assert.equal(f.pasted, 1)
  f.engine.shutdown()
})
test('dictation pad never injects into another app', async () => {
  const f = fixture()
  await f.record('pad')
  assert.equal(f.pasted, 0)
  assert.ok(f.events.some((e) => e[0] === 'pad'))
  f.engine.shutdown()
})
test('undo is scoped to the verified replacement and unchanged document', async () => {
  const f = fixture(snapshot('hello world', 'world'), {}, ['everyone'])
  await f.record('correct')
  await f.engine.undo()
  assert.equal(f.current.text, 'hello world')
  f.engine.shutdown()
  const g = fixture(snapshot('hello world', 'world'), {}, ['everyone'])
  await g.record('correct')
  g.current = { ...g.current, text: g.current.text + '!' }
  await g.engine.undo()
  assert.equal(g.current.text, 'hello everyone!')
  assert.equal(g.pasted, 1)
  g.engine.shutdown()
})
test('release during microphone startup is remembered, and duplicate stop is ignored', async () => {
  let ready!: () => void,
    stops = 0,
    completed = 0
  const controller = new CaptureController({
    create: () => ({
      start: () =>
        new Promise<void>((r) => {
          ready = r
        }),
      stop: async () => {
        stops++
        return { bytes: new Uint8Array([1]), mimeType: 'audio/webm', seconds: 1 }
      },
      cancel: () => undefined,
      level: () => 0,
      isRecording: () => true
    }),
    ready: () => undefined,
    completed: () => completed++,
    failed: (m) => assert.fail(m)
  })
  const work = controller.start('1')
  await controller.stop('1')
  ready()
  await work
  await controller.stop('1')
  assert.equal(stops, 1)
  assert.equal(completed, 1)
  controller.cancel()
})
test('cancel during microphone startup suppresses all later callbacks', async () => {
  let resolve!: () => void,
    ready = 0,
    complete = 0,
    cancel = 0
  const controller = new CaptureController({
    create: () => ({
      start: () =>
        new Promise<void>((r) => {
          resolve = r
        }),
      stop: async () => {
        throw new Error('should not stop')
      },
      cancel: () => cancel++,
      level: () => 0,
      isRecording: () => false
    }),
    ready: () => ready++,
    completed: () => complete++,
    failed: () => assert.fail()
  })
  const work = controller.start('1')
  controller.cancel()
  resolve()
  await work
  assert.equal(ready, 0)
  assert.equal(complete, 0)
  assert.equal(cancel, 1)
})
test('store encrypts legacy keys, preserves history, and obeys retention', () => {
  const dir = mkdtempSync(join(tmpdir(), 'whisperkey-test-'))
  ;(globalThis as any).__electronTest = {
    app: { getPath: () => dir },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from('sealed:' + s),
      decryptString: (b: Buffer) => b.toString().replace(/^sealed:/, '')
    }
  }
  try {
    const file = join(dir, 'whisperkey.json')
    writeFileSync(
      file,
      JSON.stringify({
        settings: { apiKey: 'legacy-secret', holdToTalk: false },
        history: [{ id: 'old', text: 'keep me', at: Date.now() - 8 * 86400000, ms: 0, seconds: 1 }]
      })
    )
    const store = new Store()
    assert.equal(store.settings.apiKey, 'legacy-secret')
    assert.equal(store.history.length, 1)
    const disk = readFileSync(file, 'utf8')
    assert.ok(!disk.includes('legacy-secret'))
    assert.ok(JSON.parse(disk).encryptedApiKey)
    store.update({ historyRetentionDays: 7 })
    assert.equal(store.history.length, 0)
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).history.length, 0)
    assert.equal(new Store().settings.apiKey, 'legacy-secret')
    assert.equal(existsSync(file + '.tmp'), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('corrupt store is preserved instead of being silently replaced', () => {
  const dir = mkdtempSync(join(tmpdir(), 'whisperkey-corrupt-'))
  ;(globalThis as any).__electronTest = { app: { getPath: () => dir } }
  try {
    const file = join(dir, 'whisperkey.json')
    writeFileSync(file, 'not JSON')
    const store = new Store()
    assert.throws(() => store.update({ soundFeedback: false }))
    assert.equal(readFileSync(file, 'utf8'), 'not JSON')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('Groq request includes language and context; no real network is used', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async (_url, init) => {
    const form = init!.body as FormData
    assert.equal(form.get('language'), 'ar')
    assert.equal(form.get('prompt'), 'سأزور القاهرة')
    return new Response(JSON.stringify({ text: 'الإسكندرية' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  }
  try {
    const result = await transcribe(
      { bytes: new Uint8Array([1]), mimeType: 'audio/webm' },
      { apiKey: 'fixture', language: 'ar', prompt: 'سأزور القاهرة' }
    )
    assert.equal(result.text, 'الإسكندرية')
  } finally {
    globalThis.fetch = original
  }
})
test('provider failures include actionable retry hints', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response('{}', { status: 429 })
  try {
    await assert.rejects(
      transcribe({ bytes: new Uint8Array([1]), mimeType: 'audio/webm' }, { apiKey: 'fixture' }),
      (e: unknown) =>
        e instanceof TranscribeError && e.status === 429 && e.hint.includes('retrying')
    )
  } finally {
    globalThis.fetch = original
  }
})
test('screens render all core controls and explicit outcomes without running a browser', () => {
  const s = settings(),
    state = { ...INITIAL_STATE, phase: 'error' as const, message: 'Offline', canRetry: true }
  const panel = renderToStaticMarkup(React.createElement(SessionPanel, { state }))
  assert.match(panel, /Retry audio/)
  assert.match(panel, /Discard audio/)
  const home = renderToStaticMarkup(
    React.createElement(HomeView, {
      state,
      settings: s,
      history: [],
      stats: { ...EMPTY_STATS, days: {} },
      hotkeys: { dictation: true, correction: true, holdAvailable: true, escape: false },
      pad: '',
      setPad: () => {},
      onNavigate: () => {}
    })
  )
  assert.match(home, /Ctrl \+ Alt \+ X/)
  assert.match(home, /Ctrl \+ Shift \+ Space/)
  assert.match(home, /Dictation pad/)
  assert.match(home, /Retry audio/)
  const history = renderToStaticMarkup(
    React.createElement(HistoryView, {
      history: [{ id: 'a', text: 'Hello Rafeeq', at: Date.now(), ms: 500, seconds: 2, outcome: 'Pasted' }],
      settings: s,
      onChange: () => {},
      onOpenSettings: () => {}
    })
  )
  assert.match(history, /Search history/)
  assert.match(history, /Export/)
  assert.match(history, /Today/)
  const dictionary = renderToStaticMarkup(
    React.createElement(DictionaryView, {
      settings: settings({ prompt: 'Rafeeq, Groq', dictionary: [{ from: 'rafeek', to: 'Rafeeq' }] }),
      onSave: async () => null
    })
  )
  for (const label of ['Words to recognize', 'Replacements', 'Rafeeq', 'Groq', 'rafeek'])
    assert.ok(dictionary.includes(label), label)
  const view = renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings: s,
      onSave: async () => null,
      visible: true,
      busy: false
    })
  )
  for (const label of [
    'Test microphone',
    'Correction language',
    'Privacy and storage',
    'Hold only',
    'Remove filler words',
    'AI clean-up',
    'Translate to English',
    'Check key'
  ])
    assert.ok(view.includes(label), label)
  const setup = renderToStaticMarkup(
    React.createElement(Onboarding, {
      settings: settings({ apiKey: '', onboarded: false }),
      state: INITIAL_STATE,
      onSave: async () => null
    })
  )
  assert.match(setup, /Connect Groq/)
  assert.match(setup, /Get a free key/)
})

test('gesture modes distinguish quick taps from holds at the configured threshold', () => {
  assert.equal(stopOnRelease('hold', 50, 350), true)
  assert.equal(stopOnRelease('toggle', 1000, 350), false)
  assert.equal(stopOnRelease('both', 349, 350), false)
  assert.equal(stopOnRelease('both', 350, 350), true)
  assert.equal(stopOnRelease('both', 500, 600), false)
})
test('a fresh recording starts during the previous success state and remains stoppable', async () => {
  const f = fixture(snapshot(''), {}, ['one', 'two'])
  await f.record()
  assert.equal(f.engine.state.phase, 'done')
  const started = f.engine.begin('dictate', '123')
  assert.equal(started, true)
  f.engine.stop()
  assert.equal(f.engine.state.phase, 'stopping')
  assert.equal(f.events.filter((e) => e[0] === 'stop').length, 1)
  f.engine.shutdown()
})
test('selected correction retains its purpose when context arrives after audio and then retries', async () => {
  const f = fixture(snapshot('hello world', 'world'), {}, [new Error('offline'), 'everyone'])
  let resolve!: (s: TextSnapshot) => void
  f.deps.read = () => new Promise((r) => (resolve = r))
  f.engine.begin('correct', '123')
  const work = f.engine.audio({
    id: f.engine.state.sessionId!,
    buffer: new ArrayBuffer(4),
    mimeType: 'audio/webm',
    seconds: 1
  })
  resolve(f.current)
  await work
  await f.engine.retry()
  assert.equal(f.current.text, 'hello everyone')
  assert.equal(f.engine.state.phase, 'done')
  f.engine.shutdown()
})
test('one-shot retry does not insert the entire command as replacement text', async () => {
  const f = fixture(snapshot('Meet Tuesday'), { oneShotCorrection: true }, [
    'Replace Tuesday with Thursday',
    'Replace Tuesday with Thursday'
  ])
  const paste = f.deps.paste
  let attempt = 0
  f.deps.paste = async (...args) => {
    if (!attempt++) throw new Error('clipboard busy')
    return paste(...args)
  }
  await f.record('correct')
  assert.equal(f.engine.state.canRetry, true)
  await f.engine.retry()
  assert.equal(f.current.text, 'Meet Thursday')
  f.engine.shutdown()
})
test('timeout is actionable and failed audio expires after five minutes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture()
  try {
    f.deps.transcribe = async (_input, options) =>
      new Promise((_resolve, reject) => {
        options.signal!.addEventListener('abort', () => reject(new Error('aborted')))
      })
    f.engine.begin('dictate', '123')
    const work = f.engine.audio({
      id: f.engine.state.sessionId!,
      buffer: new ArrayBuffer(4),
      mimeType: 'audio/webm',
      seconds: 1
    })
    await tick()
    t.mock.timers.tick(45001)
    await work
    assert.equal(f.engine.state.message, 'Transcription timed out')
    assert.equal(f.engine.state.canRetry, true)
    t.mock.timers.tick(300001)
    assert.equal(f.engine.state.canRetry, false)
  } finally {
    f.engine.shutdown()
    t.mock.timers.reset()
  }
})
test('same-text clipboard copying is detected by the Windows sequence number', async () => {
  let text = 'original',
    restored = false
  ;(globalThis as any).__clipboardSequence = 1
  ;(globalThis as any).__electronTest = {
    clipboard: {
      availableFormats: () => ['text/plain'],
      readText: () => text,
      writeText: (s: string) => {
        text = s
      },
      write: () => {
        restored = true
      }
    }
  }
  ;(globalThis as any).__pasteTest = async () => {
    ;(globalThis as any).__clipboardSequence = 2
    return { sent: true, verified: true }
  }
  await pasteIntoTarget('new', snapshot(''), false)
  assert.equal(restored, false)
  ;(globalThis as any).__clipboardSequence = 0
})
test('ordinary dictation pastes with a plain Ctrl+V and puts the clipboard back', async () => {
  let text = 'original'
  const keys: number[] = []
  ;(globalThis as any).__clipboardSequence = 1
  ;(globalThis as any).__electronTest = {
    clipboard: {
      availableFormats: () => ['text/plain'],
      readText: () => text,
      writeText: (t: string) => (text = t),
      write: (d: any) => (text = d.text)
    }
  }
  ;(globalThis as any).__user32 = { keybdEvent: (vk: number) => keys.push(vk) }
  ;(globalThis as any).__foreground = '123'
  try {
    const sent = await pasteIntoWindow('new', '123', false)
    assert.equal(sent.sent, true)
    assert.equal(sent.direct, true)
    assert.ok(keys.includes(0x56), 'V was pressed')
    assert.equal(text, 'original')
    // A different window in front means the words wait rather than land wrongly.
    ;(globalThis as any).__foreground = '999'
    const held = await pasteIntoWindow('new', '123', false)
    assert.equal(held.sent, false)
  } finally {
    ;(globalThis as any).__user32 = null
    ;(globalThis as any).__foreground = undefined
    ;(globalThis as any).__clipboardSequence = 0
  }
})
test('disabled history with clipboard and paste off does not claim saved text', async () => {
  const f = fixture(snapshot(''), {
    autoPaste: false,
    copyToClipboard: false,
    historyEnabled: false
  })
  await f.record()
  assert.equal(f.engine.state.message, 'Ready to copy')
  f.engine.shutdown()
})

// ---------------------------------------------------------------------------
// 0.3.0: clean-up, silence handling, AI polish, stats, search, export.

test('filler words are removed without touching meaningful words', () => {
  assert.equal(removeFillers('improve it uh, a lot. Uh, see any way'), 'improve it a lot. See any way')
  assert.equal(removeFillers('I want, um, a lot.'), 'I want a lot.')
  assert.equal(removeFillers('So, uh, I think so'), 'So I think so')
  assert.equal(removeFillers('done, um.'), 'done.')
  assert.equal(removeFillers('Uh... okay'), 'Okay')
  assert.equal(removeFillers('Um.'), '')
  assert.equal(removeFillers('uh-huh, the Ummah and a hum'), 'uh-huh, the Ummah and a hum')
  assert.equal(removeFillers("she said 'um' twice"), "she said 'um' twice")
  assert.equal(removeFillers('مرحبا كيف حالك'), 'مرحبا كيف حالك')
  assert.equal(removeFillers('Er ist hier'), 'Er ist hier')
})

test('finished sentences get a trailing space and words are counted in any script', () => {
  assert.equal(withSentenceSpace('Hello there.'), 'Hello there. ')
  assert.equal(withSentenceSpace('هل أنت هنا؟'), 'هل أنت هنا؟ ')
  assert.equal(withSentenceSpace('no punctuation'), 'no punctuation')
  assert.equal(countWords('Hello, world! مرحبا بكم'), 4)
  assert.equal(countWords('你好世界'), 4)
  assert.equal(countWords(''), 0)
})

test('the vocabulary prompt keeps whole terms, in priority order, within the byte budget', () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ from: 'x' + i, to: 'Spelling' + i }))
  const s = settings({ prompt: 'Rafeeq, Groq\nIsmaiel', dictionary: many })
  const fit = vocabularyFit(s, 'العربية والإنجليزية. Arabic and English.')
  assert.deepEqual(fit.kept.slice(0, 3), ['Rafeeq', 'Groq', 'Ismaiel'])
  assert.ok(new TextEncoder().encode(fit.prompt).length <= 220)
  assert.ok(fit.prompt.endsWith('Arabic and English.'))
  // Every kept term appears whole, and nothing else does.
  const list = fit.prompt.slice(0, fit.prompt.indexOf('.')).split(', ')
  assert.deepEqual(list, fit.kept)
  assert.equal(vocabularyPrompt(settings({ prompt: 'a, A, b' })), 'a, b.')
  assert.deepEqual(vocabularyTerms(settings({ prompt: '', dictionary: [{ from: 'x', to: 'Y' }] })), ['Y'])
})

test('phantom phrases on silence are dropped; real speech and deliberate thanks are kept', () => {
  const silent = { text: ' Thank you.', noSpeechProb: 0.9, avgLogprob: -1.4 }
  const speech = { text: ' Send the report today.', noSpeechProb: 0.01, avgLogprob: -0.2 }
  assert.equal(stripPhantoms('Thank you.', [silent], 3000), '')
  assert.equal(
    stripPhantoms('Send the report today. Thank you.', [speech, silent], 3000),
    'Send the report today.'
  )
  // A clearly spoken "Thank you" stays.
  assert.equal(
    stripPhantoms('Thank you.', [{ text: ' Thank you.', noSpeechProb: 0.02, avgLogprob: -0.1 }], 900),
    'Thank you.'
  )
  assert.equal(stripPhantoms('ترجمة نانسي قنقر', undefined, 100), '')
  assert.equal(stripPhantoms('ترجمة نانسي قنقر', undefined, undefined), 'ترجمة نانسي قنقر')
  assert.equal(canonical('[Music]'), 'music')
})

test('AI clean-up replies are accepted only when they still read as the same words', () => {
  const said = 'um so I think we should uh move the meeting to thursday'
  assert.equal(
    acceptPolish(said, 'So I think we should move the meeting to Thursday.'),
    'So I think we should move the meeting to Thursday.'
  )
  assert.equal(
    acceptPolish(said, '<transcript>\nI think we should move the meeting to Thursday.\n</transcript>'),
    'I think we should move the meeting to Thursday.'
  )
  assert.equal(acceptPolish('what is the capital of France', 'The capital of France is Paris.'), null)
  assert.equal(
    acceptPolish('what is the capital of France', 'Here is the cleaned text: What is the capital of France?'),
    null
  )
  assert.equal(
    acceptPolish('أريد أن أنقل الاجتماع إلى يوم الخميس', 'I want to move the meeting to Thursday.'),
    null
  )
  assert.equal(acceptPolish(said, ''), null)
  // Ordinary fixes survive: contractions, a corrected verb in a full sentence, digits.
  assert.equal(acceptPolish('i wanna go home now', 'I want to go home now.'), 'I want to go home now.')
  assert.equal(
    acceptPolish(
      'yesterday he go to the office early and then we review the whole plan together',
      'Yesterday he went to the office early, and then we reviewed the whole plan together.'
    ),
    'Yesterday he went to the office early, and then we reviewed the whole plan together.'
  )
  assert.equal(acceptPolish('meet at three thirty', 'Meet at 3:30.'), 'Meet at 3:30.')
  // A summary that drops most of what was said is refused.
  assert.equal(
    acceptPolish(
      'first we need the budget numbers then the hiring plan and finally the launch timeline for march',
      'We need the budget.'
    ),
    null
  )
  const messages = polishMessages('hello', {
    language: 'ar',
    vocabulary: ['Rafeeq'],
    instructions: 'Use British spelling'
  })
  assert.match(messages[0].content, /Never translate/)
  assert.match(messages[0].content, /Arabic/)
  assert.match(messages[0].content, /Rafeeq/)
  assert.match(messages[0].content, /British spelling/)
  assert.equal(messages[1].content, '<transcript>\nhello\n</transcript>')
})

test('settings from older or damaged files load with defaults instead of locking the store', () => {
  const loaded = migrateSettings({
    model: 'whisper-retired',
    aiModel: 'not a model id!',
    dictionary: [
      { from: 'ok', to: 'OK' },
      { from: '', to: 'bad' }
    ],
    holdThresholdMs: 9999,
    apiKey: 'gsk_x'
  } as any)
  assert.equal(loaded.model, DEFAULT_SETTINGS.model)
  assert.equal(loaded.aiModel, DEFAULT_SETTINGS.aiModel)
  assert.equal(loaded.holdThresholdMs, DEFAULT_SETTINGS.holdThresholdMs)
  assert.deepEqual(loaded.dictionary, [{ from: 'ok', to: 'OK' }])
  assert.equal(loaded.onboarded, true)
  assert.equal(migrateSettings({}).onboarded, false)
  assert.equal(migrateSettings({ onboarded: true }).onboarded, true)
  assert.notEqual(
    migrateSettings({ hotkey: 'Control+Alt+X', correctionHotkey: 'Control+Alt+X' }).correctionHotkey,
    'Control+Alt+X'
  )
  assert.throws(() => mergeSettings(settings(), { aiModel: 'no such model!' }), /clean-up model/)
  assert.throws(() => mergeSettings(settings(), { pillPosition: 'left' as any }))
})

test('overlapping fuzzy candidates are offered once per place in the document', () => {
  const list = findCandidates('Restart the server now, then the servers later', 'the server', 0)
  assert.ok(list.length >= 1)
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++)
      assert.ok(list[i].end <= list[j].start || list[j].end <= list[i].start, 'candidates overlap')
})

function payload(engine: DictationEngine, extra: Record<string, number> = {}) {
  return {
    id: engine.state.sessionId!,
    buffer: new Uint8Array([1, 2, 3]).buffer,
    mimeType: 'audio/webm',
    seconds: 2,
    ...extra
  }
}

test('a muted microphone is reported without uploading, and Retry sends it anyway', async () => {
  const f = fixture(snapshot(''), {}, ['hello'])
  f.engine.begin('dictate', '123')
  await tick()
  await f.engine.audio(payload(f.engine, { peak: 0.001, voicedMs: 0 }))
  assert.equal(f.requests.length, 0)
  assert.equal(f.engine.state.message, 'Nothing was heard')
  assert.equal(f.engine.state.canRetry, true)
  await f.engine.retry()
  assert.equal(f.requests.length, 1)
  assert.equal(f.engine.state.phase, 'done')
  f.engine.shutdown()
})

test('a recording with no voice is held back unless silence skipping is off', async () => {
  const f = fixture(snapshot(''), {}, ['hello'])
  f.engine.begin('dictate', '123')
  await tick()
  await f.engine.audio(payload(f.engine, { peak: 0.2, voicedMs: 50 }))
  assert.equal(f.requests.length, 0)
  assert.equal(f.engine.state.message, 'No speech detected')
  f.engine.shutdown()
  const g = fixture(snapshot(''), { skipSilence: false }, ['hello'])
  g.engine.begin('dictate', '123')
  await tick()
  await g.engine.audio(payload(g.engine, { peak: 0.2, voicedMs: 50 }))
  assert.equal(g.requests.length, 1)
  g.engine.shutdown()
})

test('a phantom "Thank you." on silence is never pasted but stays copyable', async () => {
  const f = fixture(snapshot(''))
  f.deps.transcribe = async () => ({
    text: 'Thank you.',
    ms: 10,
    segments: [{ text: ' Thank you.', noSpeechProb: 0.92, avgLogprob: -1.3 }]
  })
  f.engine.begin('dictate', '123')
  await tick()
  await f.engine.audio(payload(f.engine, { peak: 0.3, voicedMs: 400 }))
  assert.equal(f.pasted, 0)
  assert.equal(f.engine.state.message, 'No speech detected')
  assert.equal(f.engine.state.resultText, 'Thank you.')
  f.engine.shutdown()
})

test('dictation drops fillers, pastes a trailing space, and keeps history clean', async () => {
  const f = fixture(snapshot(''), {}, ['Uh, send it today.'])
  let pasted = ''
  f.deps.pasteInto = async (text) => {
    pasted = text
    return { sent: true, verified: false, direct: true }
  }
  await f.record()
  assert.equal(pasted, 'Send it today. ')
  assert.equal(f.history[0].text, 'Send it today.')
  assert.equal(f.engine.state.resultText, 'Send it today.')
  f.engine.shutdown()
})

test('AI clean-up rewrites dictation, keeps the original, and falls back on failure', async () => {
  const f = fixture(
    snapshot(''),
    { aiCleanup: true, dictionary: [{ from: 'rafik', to: 'Rafeeq' }] },
    ['so i told rafik that we ship tomorrow']
  )
  const seen: string[] = []
  f.deps.polish = async (text, options) => {
    seen.push(text)
    assert.equal(options.model, DEFAULT_SETTINGS.aiModel)
    assert.ok(options.vocabulary?.includes('Rafeeq'))
    return { text: 'So I told rafik that we ship tomorrow.', ms: 5 }
  }
  await f.record()
  assert.equal(seen[0], 'so i told Rafeeq that we ship tomorrow')
  assert.equal(f.history[0].text, 'So I told Rafeeq that we ship tomorrow.')
  assert.equal(f.history[0].raw, 'so i told Rafeeq that we ship tomorrow')
  assert.equal(f.engine.state.polished, true)
  f.engine.shutdown()

  const g = fixture(snapshot(''), { aiCleanup: true }, ['please ship the build tonight'])
  g.deps.polish = async () => {
    throw new Error('could not reach Groq')
  }
  await g.record()
  assert.equal(g.history[0].text, 'please ship the build tonight')
  assert.match(g.engine.state.hint, /AI clean-up was skipped because could not reach Groq/)
  assert.equal(g.engine.state.phase, 'done')
  g.engine.shutdown()
})

test('short dictations skip AI clean-up', async () => {
  let calls = 0
  const f = fixture(snapshot(''), { aiCleanup: true }, ['Yes please.'])
  f.deps.polish = async (text) => {
    calls++
    return { text, ms: 1 }
  }
  await f.record()
  assert.equal(calls, 0)
  f.engine.shutdown()
})

test('a dropped connection is retried once automatically', async () => {
  const f = fixture(snapshot(''), {}, [
    new TranscribeError('Could not reach Groq.', 0, 'Check your internet connection.'),
    'hello there'
  ])
  await f.record()
  assert.equal(f.requests.length, 2)
  assert.equal(f.engine.state.phase, 'done')
  f.engine.shutdown()
  const g = fixture(snapshot(''), {}, [
    new TranscribeError('Groq rejected the API key.', 401, 'Check the key.'),
    'never'
  ])
  await g.record()
  assert.equal(g.requests.length, 1)
  assert.equal(g.engine.state.phase, 'error')
  g.engine.shutdown()
})

test('translation uses the full model and the translations endpoint option', async () => {
  const f = fixture(
    snapshot(''),
    { translate: true, model: 'whisper-large-v3-turbo', language: 'ar' },
    ['Hello']
  )
  await f.record()
  assert.equal(f.requests[0].options.translate, true)
  assert.equal(f.requests[0].options.model, 'whisper-large-v3')
  assert.equal(f.requests[0].options.language, 'en')
  assert.equal(f.history[0].model, 'whisper-large-v3')
  f.engine.shutdown()
})

test('a verified correction can be undone for five minutes, then the shortcut is released', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(snapshot('hello world', 'world'), {}, ['everyone'])
  try {
    await f.record('correct')
    assert.equal(f.engine.state.canUndo, true)
    t.mock.timers.tick(300001)
    assert.equal(f.engine.state.canUndo, false)
  } finally {
    f.engine.shutdown()
    t.mock.timers.reset()
  }
})

test('usage totals count each dictation once, skip corrections, and survive paused history', () => {
  const dir = mkdtempSync(join(tmpdir(), 'whisperkey-stats-'))
  ;(globalThis as any).__electronTest = {
    app: { getPath: () => dir },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(s),
      decryptString: (b: Buffer) => b.toString()
    }
  }
  try {
    const file = join(dir, 'whisperkey.json')
    writeFileSync(
      file,
      JSON.stringify({
        settings: {},
        history: [{ id: 'old', text: 'one two three', at: Date.now() - 86400000, ms: 0, seconds: 2 }]
      })
    )
    const store = new Store()
    assert.equal(store.stats.words, 3)
    const entry = {
      id: 'n1',
      text: 'four five',
      at: Date.now(),
      ms: 1,
      seconds: 1.5,
      purpose: 'dictate' as const
    }
    store.recordUsage(entry)
    store.recordUsage(entry)
    store.recordUsage({ ...entry, id: 'c1', text: 'Thursday', purpose: 'correction-replacement' })
    assert.equal(store.stats.words, 5)
    assert.equal(store.stats.sessions, 2)
    assert.equal(store.stats.days[dayKey(Date.now())], 2)
    store.update({ historyEnabled: false })
    store.recordUsage({ ...entry, id: 'n2', text: 'six' })
    assert.equal(store.stats.words, 6)
    assert.equal(new Store().stats.words, 6)
    store.update({ historyEnabled: true })
    store.addHistory({ id: 'b', text: 'b', at: 2000, ms: 0, seconds: 0 })
    store.addHistory({ id: 'a', text: 'a', at: 3000, ms: 0, seconds: 0 })
    const removed = store.history.find((e) => e.id === 'b')!
    store.deleteHistory('b')
    store.restoreHistory([removed])
    const ids = store.history.map((e) => e.id)
    assert.ok(ids.includes('b'))
    assert.deepEqual(ids, [...store.history].sort((x, y) => y.at - x.at).map((e) => e.id))
    store.saveWindow({ x: 10, y: 20, width: 480, height: 700 })
    assert.deepEqual(new Store().windowBounds, { x: 10, y: 20, width: 480, height: 700 })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('verbose Groq replies carry segments and language; translations hit their own endpoint', async () => {
  const original = globalThis.fetch
  const urls: string[] = []
  globalThis.fetch = async (url, init) => {
    urls.push(String(url))
    const form = init!.body as FormData
    assert.equal(form.get('response_format'), 'verbose_json')
    if (String(url).endsWith('translations')) assert.equal(form.get('language'), null)
    return new Response(
      JSON.stringify({
        text: ' Hi ',
        language: 'arabic',
        segments: [{ text: ' Hi', no_speech_prob: 0.1, avg_logprob: -0.3, compression_ratio: 1.2 }]
      }),
      { status: 200 }
    )
  }
  try {
    const audio = { bytes: new Uint8Array([1]), mimeType: 'audio/webm' }
    const result = await transcribe(audio, { apiKey: 'k', language: 'auto' })
    assert.equal(result.text, 'Hi')
    assert.equal(result.language, 'ar')
    assert.deepEqual(result.segments, [
      { text: ' Hi', noSpeechProb: 0.1, avgLogprob: -0.3, compressionRatio: 1.2 }
    ])
    const translated = await transcribe(audio, { apiKey: 'k', language: 'ar', translate: true })
    assert.equal(translated.language, 'en')
    assert.ok(urls[0].endsWith('/audio/transcriptions'))
    assert.ok(urls[1].endsWith('/audio/translations'))
  } finally {
    globalThis.fetch = original
  }
})

test('provider replies that are not JSON, and short rate limits, are handled as retryable', async () => {
  const original = globalThis.fetch
  const audio = { bytes: new Uint8Array([1]), mimeType: 'audio/webm' }
  try {
    globalThis.fetch = async () => new Response('<html>bad gateway</html>', { status: 200 })
    await assert.rejects(
      transcribe(audio, { apiKey: 'k' }),
      (e: unknown) => e instanceof TranscribeError && e.transient
    )
    globalThis.fetch = async () =>
      new Response('{}', { status: 429, headers: { 'retry-after': '2' } })
    await assert.rejects(
      transcribe(audio, { apiKey: 'k' }),
      (e: unknown) => e instanceof TranscribeError && e.retryAfterMs === 2000 && e.transient
    )
    globalThis.fetch = async () =>
      new Response('{}', { status: 429, headers: { 'retry-after': '60' } })
    await assert.rejects(
      transcribe(audio, { apiKey: 'k' }),
      (e: unknown) => e instanceof TranscribeError && !e.transient
    )
    assert.equal(retryAfter(null), undefined)
  } finally {
    globalThis.fetch = original
  }
})

test('an API key check reports success or the provider reason, and spends no audio', async () => {
  const original = globalThis.fetch
  try {
    globalThis.fetch = async (url) => {
      assert.ok(String(url).endsWith('/models'))
      return new Response('{"data":[]}', { status: 200 })
    }
    assert.deepEqual(await checkApiKey('gsk_good'), {
      ok: true,
      message: 'Connected to Groq.',
      models: []
    })
    globalThis.fetch = async () =>
      new Response('{"error":{"message":"Invalid API Key"}}', { status: 401 })
    const bad = await checkApiKey('gsk_bad')
    assert.equal(bad.ok, false)
    assert.match(bad.message, /rejected the API key/)
    assert.equal((await checkApiKey('  ')).ok, false)
  } finally {
    globalThis.fetch = original
  }
})

test('the polish client sends reasoning limits only to reasoning models', async () => {
  const original = globalThis.fetch
  const bodies: any[] = []
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(String(init!.body)))
    return new Response(
      JSON.stringify({ choices: [{ message: { content: 'Ship it tonight, please.' } }] }),
      { status: 200 }
    )
  }
  try {
    const a = await polish('ship it tonight please', { apiKey: 'k', model: 'llama-3.3-70b-versatile' })
    assert.equal(a.text, 'Ship it tonight, please.')
    await polish('ship it tonight please', { apiKey: 'k', model: 'openai/gpt-oss-120b' })
    assert.equal(bodies[0].reasoning_effort, undefined)
    assert.equal(bodies[1].reasoning_effort, 'low')
    assert.equal(bodies[1].include_reasoning, false)
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: 'The weather tomorrow is sunny.' } }] }),
        { status: 200 }
      )
    await assert.rejects(
      polish('what is the weather tomorrow', { apiKey: 'k', model: 'llama-3.1-8b-instant' }),
      /changed too much/
    )
  } finally {
    globalThis.fetch = original
  }
})

test('history exports oldest first, grouped by day, as text or Markdown', () => {
  const day = 86400000
  const base = new Date(2026, 9, 18, 9, 30).getTime()
  const entries = [
    { id: '2', text: 'Second', at: base + day, ms: 0, seconds: 0 },
    { id: '1', text: 'First', at: base, ms: 0, seconds: 0 }
  ]
  const text = formatHistory(entries, false, base + 2 * day)
  assert.ok(text.indexOf('First') < text.indexOf('Second'))
  assert.match(text, /^WhisperKey history\n/)
  assert.match(text, /2 entries/)
  const md = formatHistory(entries, true, base + 2 * day)
  assert.match(md, /^# WhisperKey history/)
  assert.equal((md.match(/^## /gm) ?? []).length, 2)
  assert.match(md, /\*\*\d{1,2}:\d{2}/)
})

test('history search forgives typos and Arabic spelling variants', () => {
  assert.ok(matchRanges('Ask Rafeeq about it', 'rafiq').length > 0)
  assert.ok(matchRanges('Ask Rafeeq about the dashboard', 'rafiq dashbord').length > 0)
  assert.equal(matchRanges('Ask Rafeeq about it', 'zebra').length, 0)
  assert.ok(matchRanges('قابلت إسماعيل اليوم', 'اسماعيل').length > 0)
  assert.deepEqual(matchRanges('the cat and the cat', 'cat'), [
    [4, 7],
    [16, 19]
  ])
  const parts = highlight('Ask Rafeeq now', 'rafiq')
  assert.deepEqual(
    parts.filter((p) => p.hit).map((p) => p.text),
    ['Rafeeq']
  )
})

// ---------------------------------------------------------------------------
// Fixes from the 0.3.0 code review.

test('a lone "um" is a filler only in English; German and Portuguese keep it', () => {
  assert.equal(removeFillers('Wir treffen uns um 3 Uhr.', false), 'Wir treffen uns um 3 Uhr.')
  assert.equal(removeFillers('Es geht um die Sache', false), 'Es geht um die Sache')
  assert.equal(removeFillers('Eu tenho um carro.', false), 'Eu tenho um carro.')
  assert.equal(removeFillers('Um dia eu volto.', false), 'Um dia eu volto.')
  // Unambiguous hesitations still go in any language.
  assert.equal(removeFillers('Also, uh, wir gehen. Umm, ja.', false), 'Also wir gehen. Ja.')
  assert.equal(removeFillers('So, um, yes', true), 'So yes')
})

test('dictation keeps "um" unless the language is English', async () => {
  const f = fixture(snapshot(''), { language: 'de' }, ['Wir treffen uns um 3 Uhr.'])
  await f.record()
  assert.equal(f.history[0].text, 'Wir treffen uns um 3 Uhr.')
  f.engine.shutdown()
  const g = fixture(snapshot(''), { language: 'en' }, ['So um we ship today.'])
  await g.record()
  assert.equal(g.history[0].text, 'So we ship today.')
  g.engine.shutdown()
  // Automatic language with no detection reported: the word is kept.
  const h = fixture(snapshot(''), { language: 'auto' }, ['Eu tenho um carro.'])
  await h.record()
  assert.equal(h.history[0].text, 'Eu tenho um carro.')
  h.engine.shutdown()
})

test('the second dictionary pass keeps case fixes and still refuses chains', () => {
  assert.deepEqual(secondPassRules([{ from: 'groq', to: 'Groq' }]), [{ from: 'groq', to: 'Groq' }])
  assert.deepEqual(
    secondPassRules([
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' }
    ]),
    [{ from: 'a', to: 'b' }]
  )
})

test('short real words survive the phantom filter; long stock phrases need voice', () => {
  const clear = { noSpeechProb: 0.04, avgLogprob: -0.2 }
  assert.equal(stripPhantoms('Bye.', [{ text: ' Bye.', ...clear }], 300), 'Bye.')
  assert.equal(stripPhantoms('You.', [{ text: ' You.', ...clear }], 250), 'You.')
  assert.equal(stripPhantoms('Bye.', undefined, 300), 'Bye.')
  assert.equal(
    stripPhantoms('Thanks for watching!', [{ text: ' Thanks for watching!', ...clear }], 300),
    ''
  )
  assert.equal(stripPhantoms('Subtitles by the Amara.org community', undefined, 100), '')
  assert.equal(stripPhantoms('字幕由Amara.org社区提供', undefined, 100), '')
})

test('a correction to a short stock word is applied, not dropped as silence', async () => {
  const f = fixture(snapshot('hello yo there', 'yo'))
  f.deps.transcribe = async () => ({
    text: 'You.',
    ms: 5,
    segments: [{ text: ' You.', noSpeechProb: 0.02, avgLogprob: -0.1 }]
  })
  f.engine.begin('correct', '123')
  await tick()
  await f.engine.audio(payload(f.engine, { peak: 0.4, voicedMs: 260 }))
  assert.equal(f.current.text, 'hello You there')
  f.engine.shutdown()
})

test('undo still expires when its five minutes end during another operation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(snapshot('hello world', 'world'), {}, ['everyone'])
  try {
    await f.record('correct')
    assert.equal(f.engine.state.canUndo, true)
    // An undo that is still waiting on the field when the timer fires.
    f.deps.read = (_hwnd, signal) =>
      new Promise((resolve) => signal?.addEventListener('abort', () => resolve(null)))
    const pending = f.engine.undo()
    t.mock.timers.tick(300001)
    assert.equal(f.engine.state.canUndo, true)
    f.engine.cancel()
    await pending
    t.mock.timers.tick(1001)
    assert.equal(f.engine.state.canUndo, false)
  } finally {
    f.engine.shutdown()
    t.mock.timers.reset()
  }
})

test('the clipboard keeps the words without the trailing space that was pasted', async () => {
  const f = fixture(snapshot(''), {}, ['Ship it today.'])
  await f.record()
  assert.ok(f.events.some((e) => e[0] === 'copy' && e[1] === 'Ship it today.'))
  f.engine.shutdown()
  const g = fixture(snapshot(''), { copyToClipboard: false }, ['Ship it today.'])
  await g.record()
  assert.equal(
    g.events.some((e) => e[0] === 'copy'),
    false
  )
  g.engine.shutdown()
})

test('a quick, clearly spoken "Thank you." is kept; doubtful stock phrases are not', () => {
  const clear = { noSpeechProb: 0.02, avgLogprob: -0.15 }
  assert.equal(stripPhantoms('Thank you.', [{ text: ' Thank you.', ...clear }], 450), 'Thank you.')
  assert.equal(stripPhantoms('Thank you.', undefined, 450), 'Thank you.')
  assert.equal(
    stripPhantoms('Thank you.', [{ text: ' Thank you.', noSpeechProb: 0.5, avgLogprob: -0.4 }], 450),
    ''
  )
})

test('a cough during a correction does not paste an invented "Thank you."', async () => {
  const f = fixture(snapshot('hello world', 'world'))
  f.deps.transcribe = async () => ({
    text: 'Thank you.',
    ms: 5,
    segments: [{ text: ' Thank you.', noSpeechProb: 0.92, avgLogprob: -1.4 }]
  })
  f.engine.begin('correct', '123')
  await tick()
  await f.engine.audio(payload(f.engine, { peak: 0.3, voicedMs: 250 }))
  assert.equal(f.pasted, 0)
  assert.equal(f.current.text, 'hello world')
  assert.equal(f.engine.state.message, 'No speech detected')
  f.engine.shutdown()
})

test('inserting a held result reports the attempt, so a repeat failure is visible', async () => {
  const f = fixture(snapshot('hello'))
  const states: string[] = []
  f.deps.state = (s) => states.push(s.phase + ':' + s.message)
  f.engine.begin('dictate', 'a-different-window')
  await tick()
  await f.engine.audio(payload(f.engine, { peak: 0.3, voicedMs: 900 }))
  assert.equal(f.engine.state.message, 'Ready to insert')
  states.length = 0
  await f.engine.insertPending()
  assert.deepEqual(states, ['transcribing:Inserting…', 'done:Ready to insert'])
  assert.equal(f.engine.state.pendingInsert, true)
  f.engine.shutdown()
})

// 0.4.0: models per key, Arabic handling, read-aloud -------------------------

test('retired models move to their replacements and new ids from a key are accepted', () => {
  const old = migrateSettings({
    aiModel: 'llama-3.3-70b-versatile',
    model: 'distil-whisper-large-v3-en'
  } as any)
  assert.equal(old.aiModel, 'openai/gpt-oss-120b')
  assert.equal(old.model, 'whisper-large-v3-turbo')
  assert.equal(migrateSettings({ aiModel: 'llama-3.1-8b-instant' } as any).aiModel, 'openai/gpt-oss-20b')
  // A model Groq adds after this build shipped can still be chosen.
  assert.equal(mergeSettings(settings(), { aiModel: 'meta/next-model-90b' }).aiModel, 'meta/next-model-90b')
  assert.throws(() => mergeSettings(settings(), { aiModel: 'llama-3.3-70b-versatile' }), /clean-up model/)
  assert.throws(() => mergeSettings(settings(), { arabicDialect: 'klingon' }), /dialect/)
  assert.throws(() => mergeSettings(settings(), { voiceArabic: 'hannah' }), /Arabic voice/)
  assert.equal(migrateSettings({ arabicDialect: 'nope', arabicNumerals: 'roman' } as any).arabicDialect, 'auto')
  assert.equal(DEFAULT_SETTINGS.model, 'whisper-large-v3')
  assert.ok(AI_MODELS.some((m) => m.id === DEFAULT_SETTINGS.aiModel))
  for (const id of Object.keys(RETIRED_MODELS))
    assert.ok(![...MODELS, ...AI_MODELS].some((m) => m.id === id), id)
})

test('a key lists the models it can use, and the pickers fall back by that list', async () => {
  const original = globalThis.fetch
  try {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: 'whisper-large-v3', active: true },
            { id: 'openai/gpt-oss-20b' },
            { id: 'retired-thing', active: false },
            { id: 'meta/next-model-90b', active: true },
            { id: 'canopylabs/orpheus-arabic-saudi', active: true },
            { id: 'meta-llama/llama-prompt-guard-2-22m', active: true }
          ]
        }),
        { status: 200 }
      )
    const check = await checkApiKey('gsk_good')
    assert.deepEqual(check.models, [
      'whisper-large-v3',
      'openai/gpt-oss-20b',
      'meta/next-model-90b',
      'canopylabs/orpheus-arabic-saudi',
      'meta-llama/llama-prompt-guard-2-22m'
    ])
    const ids = check.models!
    assert.equal(fallbackModel('whisper-large-v3-turbo', MODELS, ids), 'whisper-large-v3')
    assert.equal(fallbackModel('openai/gpt-oss-120b', AI_MODELS, ids), 'openai/gpt-oss-20b')
    assert.equal(fallbackModel('whisper-large-v3', MODELS, ids), null)
    // With no list to go by, the next model in order is tried.
    assert.equal(fallbackModel('openai/gpt-oss-120b', AI_MODELS, null), 'openai/gpt-oss-20b')
    // Voices, guards and speech models are never offered for clean-up.
    assert.deepEqual(
      extraChatModels(ids).map((m) => m.id),
      ['meta/next-model-90b']
    )
    assert.equal(modelLabel('meta/next-model-90b'), 'Next Model 90B')
    const summary = keySummary({ ids, checkedAt: 1 })!
    assert.match(summary.can, /Whisper Large v3, 2 clean-up models and the Arabic voice/)
    assert.match(summary.cannot, /Whisper Large v3 Turbo/)
    assert.match(summary.cannot, /Orpheus English/)
    assert.equal(keySummary({ ids: null, checkedAt: 0 }), null)
  } finally {
    globalThis.fetch = original
  }
})

test('provider replies that mean "this model is gone" are told apart from other failures', () => {
  const gone = describeFailure(
    400,
    '{"error":{"message":"The model `llama-3.3-70b-versatile` has been decommissioned and is no longer supported.","code":"model_decommissioned"}}'
  )
  assert.equal(gone.model, true)
  assert.equal(
    describeFailure(404, '{"error":{"message":"The model `x` does not exist or you do not have access to it."}}').model,
    true
  )
  assert.ok(!describeFailure(401, '{"error":{"message":"Invalid API Key"}}').model)
  assert.ok(!describeFailure(429, '{"error":{"message":"Rate limit reached for model `x`"}}').model)
  assert.ok(!describeFailure(400, '{"error":{"message":"file must be one of the supported types"}}').model)
  const terms = describeFailure(
    400,
    '{"error":{"message":"The model `canopylabs/orpheus-arabic-saudi` requires terms acceptance.","code":"model_terms_required"}}'
  )
  assert.ok(!terms.model)
  assert.match(terms.message, /terms/)
})

test('a speech model missing from the key is replaced once, and the person is told', async () => {
  const f = fixture(snapshot(''), { model: 'whisper-large-v3-turbo' }, [
    new TranscribeError('That model is not available on your Groq key.', 404, 'x', undefined, true),
    'hello from the other model'
  ])
  await f.record()
  assert.deepEqual(
    f.requests.map((r) => r.options.model),
    ['whisper-large-v3-turbo', 'whisper-large-v3']
  )
  assert.equal(f.history[0].text, 'hello from the other model')
  assert.equal(f.history[0].model, 'whisper-large-v3')
  assert.match(f.engine.state.hint, /Turbo is not available on your key, so Whisper Large v3 was used/)
  assert.equal(f.engine.state.phase, 'done')
  f.engine.shutdown()

  // The key's own list decides: with nothing else on it, the failure stands.
  const g = fixture(snapshot(''), { model: 'whisper-large-v3-turbo' }, [
    new TranscribeError('That model is not available on your Groq key.', 404, 'x', undefined, true)
  ])
  g.deps.available = () => ['openai/gpt-oss-120b']
  await g.record()
  assert.equal(g.requests.length, 1)
  assert.equal(g.engine.state.phase, 'error')
  g.engine.shutdown()

  // Only one model can translate, so translation has no stand-in.
  const h = fixture(snapshot(''), { translate: true }, [
    new TranscribeError('That model is not available on your Groq key.', 404, 'x', undefined, true)
  ])
  await h.record()
  assert.equal(h.requests.length, 1)
  assert.equal(h.engine.state.phase, 'error')
  h.engine.shutdown()
})

test('a clean-up model missing from the key hands over to the next one', async () => {
  const f = fixture(snapshot(''), { aiCleanup: true, aiModel: 'qwen/qwen3.8-27b' }, [
    'please ship the build tonight'
  ])
  const tried: string[] = []
  f.deps.polish = async (_text, options) => {
    tried.push(options.model)
    if (options.model === 'qwen/qwen3.8-27b')
      throw new PolishError('that clean-up model is not available on your key', true)
    return { text: 'Please ship the build tonight.', ms: 4 }
  }
  await f.record()
  assert.deepEqual(tried, ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b'])
  assert.equal(f.history[0].text, 'Please ship the build tonight.')
  assert.match(f.engine.state.hint, /Qwen 3.8 27B is not available on your key, so GPT-OSS 120B cleaned this up/)
  f.engine.shutdown()

  // When the key's list already shows the model is gone, the failing request is skipped.
  const g = fixture(snapshot(''), { aiCleanup: true, aiModel: 'qwen/qwen3.8-27b', model: 'whisper-large-v3-turbo' }, [
    'please ship the build tonight'
  ])
  const asked: string[] = []
  g.deps.available = () => ['openai/gpt-oss-20b', 'whisper-large-v3']
  g.deps.polish = async (_text, options) => {
    asked.push(options.model)
    return { text: 'Please ship the build tonight.', ms: 4 }
  }
  await g.record()
  assert.deepEqual(asked, ['openai/gpt-oss-20b'])
  assert.deepEqual(
    g.requests.map((r) => r.options.model),
    ['whisper-large-v3']
  )
  assert.equal(g.history[0].model, 'whisper-large-v3')
  assert.match(g.engine.state.hint, /Turbo is not available on your key.*GPT-OSS 20B cleaned this up/)
  g.engine.shutdown()
})

test('the Arabic dialect primes Whisper only when Arabic is expected', async () => {
  const egyptian = arabicDialect('egyptian').primer
  assert.ok(egyptian)
  assert.equal(arabicPrimer({ language: 'ar', mixed: false, dialect: 'egyptian' }), egyptian)
  assert.equal(arabicPrimer({ language: 'auto', mixed: false, dialect: 'egyptian' }), '')
  assert.equal(arabicPrimer({ language: 'en', mixed: false, dialect: 'egyptian' }), '')
  assert.equal(arabicPrimer({ language: 'ar', mixed: false, dialect: 'auto' }), '')
  assert.equal(
    arabicPrimer({ language: 'auto', mixed: true, dialect: 'auto' }),
    'العربية والإنجليزية. Arabic and English.'
  )
  assert.equal(
    arabicPrimer({ language: 'auto', mixed: true, dialect: 'egyptian' }),
    egyptian + ' Arabic and English.'
  )
  // Every primer leaves most of the 220-byte prompt for the person's own vocabulary.
  for (const d of ARABIC_DIALECTS) assert.ok(Buffer.byteLength(d.primer) <= 64, d.id)

  const f = fixture(snapshot(''), { language: 'ar', languagePreset: 'ar', arabicDialect: 'egyptian', prompt: 'رفيق' }, [
    'انا رايح الشغل'
  ])
  await f.record()
  assert.equal(f.requests[0].options.language, 'ar')
  assert.equal(f.requests[0].options.prompt, 'رفيق. ' + egyptian)
  f.engine.shutdown()

  const g = fixture(snapshot(''), { arabicDialect: 'egyptian' }, ['hello there'])
  await g.record()
  assert.equal(g.requests[0].options.prompt, '')
  g.engine.shutdown()

  const t = fixture(snapshot(''), { language: 'ar', arabicDialect: 'gulf', translate: true }, ['hello'])
  await t.record()
  assert.equal(t.requests[0].options.prompt, '')
  t.engine.shutdown()
})

test('Arabic punctuation follows Arabic words and leaves English, numbers and links alone', () => {
  assert.equal(arabicPunctuation('كيف حالك?'), 'كيف حالك؟')
  assert.equal(arabicPunctuation('ذهبت إلى السوق, ثم عدت; وبعدها نمت.'), 'ذهبت إلى السوق، ثم عدت؛ وبعدها نمت.')
  assert.equal(arabicPunctuation('هل تستخدم WhatsApp?'), 'هل تستخدم WhatsApp؟')
  assert.equal(arabicPunctuation('اشتريت iPhone, MacBook وساعة'), 'اشتريت iPhone, MacBook وساعة')
  assert.equal(arabicPunctuation('السعر 3,000 جنيه, تمام'), 'السعر 3,000 جنيه، تمام')
  assert.equal(arabicPunctuation('افتح https://example.com/a?b=1 الآن'), 'افتح https://example.com/a?b=1 الآن')
  assert.equal(arabicPunctuation('مرحبا ، كيف الحال ؟'), 'مرحبا، كيف الحال؟')
  assert.equal(arabicPunctuation('Hello, how are you?'), 'Hello, how are you?')
  assert.equal(arabicPunctuation('قال: نعم. Is it ready?'), 'قال: نعم. Is it ready?')
})

test('numerals in Arabic text can be written one way throughout', () => {
  assert.equal(arabicNumerals('عندي ٣ كتب و۴ أقلام', 'western'), 'عندي 3 كتب و4 أقلام')
  assert.equal(arabicNumerals('عندي 3 كتب و 25 قلم', 'arabic'), 'عندي ٣ كتب و ٢٥ قلم')
  assert.equal(arabicNumerals('استخدم GPT4 على example.com/v2 الساعة 3:30', 'arabic'), 'استخدم GPT4 على example.com/v2 الساعة ٣:٣٠')
  assert.equal(arabicNumerals('عندي 3 كتب', 'keep'), 'عندي 3 كتب')
  // English text is never touched, whatever the setting.
  assert.equal(tidyArabic('I have 3 books, right?', { punctuation: true, numerals: 'arabic' }), 'I have 3 books, right?')
  assert.equal(tidyArabic('عندي 3 كتب, صح?', { punctuation: true, numerals: 'arabic' }), 'عندي ٣ كتب، صح؟')
  assert.equal(tidyArabic('عندي 3 كتب, صح?', { punctuation: false, numerals: 'keep' }), 'عندي 3 كتب, صح?')
  assert.equal(isArabic('ذهبت إلى GitHub اليوم'), true)
  assert.equal(isArabic('I said مرحبا to him'), false)
})

test('drawn-out Arabic hesitations are removed; real words that look similar are kept', () => {
  assert.equal(removeArabicFillers('اممم أنا رايح الشغل'), 'أنا رايح الشغل')
  assert.equal(removeArabicFillers('كنت، اممم، عايز أقول حاجة'), 'كنت عايز أقول حاجة')
  assert.equal(removeArabicFillers('خلصت الشغل آآآ.'), 'خلصت الشغل.')
  assert.equal(removeArabicFillers('أمم كثيرة اتحدت'), 'أمم كثيرة اتحدت')
  assert.equal(removeArabicFillers('آه طبعا'), 'آه طبعا')
  assert.equal(removeArabicFillers('الأمم المتحدة'), 'الأمم المتحدة')
  assert.equal(removeArabicFillers('اممم'), '')
})

test('dictated Arabic is tidied locally, and the dictionary still has the last word', async () => {
  const f = fixture(
    snapshot(''),
    { language: 'ar', arabicNumerals: 'arabic', dictionary: [{ from: '٣', to: 'ثلاثة' }] },
    ['اممم عندي 3 أسئلة, هل أنت جاهز?']
  )
  await f.record()
  assert.equal(f.history[0].text, 'عندي ثلاثة أسئلة، هل أنت جاهز؟')
  f.engine.shutdown()

  const g = fixture(snapshot(''), { arabicPunctuation: false, removeFillers: false }, [
    'اممم عندي 3 أسئلة, هل أنت جاهز?'
  ])
  await g.record()
  assert.equal(g.history[0].text, 'اممم عندي 3 أسئلة, هل أنت جاهز?')
  g.engine.shutdown()

  // A clean-up model that answers with Latin marks is corrected too.
  const h = fixture(snapshot(''), { aiCleanup: true, language: 'ar', arabicDialect: 'egyptian' }, [
    'انا رايح الشغل دلوقتي وهرجع بالليل'
  ])
  h.deps.polish = async (_text, options) => {
    assert.equal(options.dialect, 'egyptian')
    return { text: 'أنا رايح الشغل دلوقتي, وهرجع بالليل.', ms: 3 }
  }
  await h.record()
  assert.equal(h.history[0].text, 'أنا رايح الشغل دلوقتي، وهرجع بالليل.')
  h.engine.shutdown()
})

test('clean-up is told to keep Arabic as spoken, and each model family to answer directly', async () => {
  const arabic = polishMessages('انا رايح الشغل', { language: 'ar', dialect: 'egyptian' })[0].content
  assert.match(arabic, /Never turn dialect into Modern Standard Arabic/)
  assert.match(arabic, /The speaker uses Egyptian Arabic\./)
  assert.match(arabic, /tashkeel/)
  // Detected from the text itself when the language was left on auto.
  assert.match(polishMessages('قال hello', {})[0].content, /For Arabic text/)
  assert.doesNotMatch(polishMessages('ship it tonight', { language: 'en' })[0].content, /Arabic text/)
  assert.deepEqual(reasoningOptions('qwen/qwen3.8-27b'), { reasoning_effort: 'none' })
  assert.deepEqual(reasoningOptions('openai/gpt-oss-20b'), { reasoning_effort: 'low', include_reasoning: false })
  assert.deepEqual(reasoningOptions('meta/next-model-90b'), {})
  assert.equal(
    acceptPolish('ship it tonight please', '<think>The user wants punctuation.</think>\nShip it tonight, please.'),
    'Ship it tonight, please.'
  )
  const original = globalThis.fetch
  globalThis.fetch = async () =>
    new Response('{"error":{"message":"The model `qwen/qwen3.8-27b` does not exist or you do not have access to it.","code":"model_not_found"}}', { status: 404 })
  try {
    await assert.rejects(
      polish('ship it tonight please', { apiKey: 'k', model: 'qwen/qwen3.8-27b' }),
      (e: unknown) => e instanceof PolishError && e.modelUnavailable
    )
  } finally {
    globalThis.fetch = original
  }
})

test('long text is read in parts that break at sentence ends and never exceed the limit', () => {
  assert.deepEqual(speechParts('  Hello   there.  '), ['Hello there.'])
  assert.deepEqual(speechParts(''), [])
  const long = Array.from({ length: 12 }, (_, i) => `This is sentence number ${i + 1} of the text.`).join(' ')
  const parts = speechParts(long)
  assert.ok(parts.length > 1)
  for (const part of parts) {
    assert.ok(part.length <= SPEECH_LIMIT, String(part.length))
    assert.match(part, /\.$/)
  }
  assert.equal(parts.join(' '), long)
  const unbroken = 'ا'.repeat(450)
  assert.deepEqual(
    speechParts(unbroken).map((p) => p.length),
    [200, 200, 50]
  )
  assert.equal(speechLanguage('مرحبا بك في WhisperKey'), 'ar')
  assert.equal(speechLanguage('Hello مرحبا there friend'), 'en')
})

test('reading aloud sends Arabic to the Arabic voice and explains its limits', async () => {
  const original = globalThis.fetch
  const bodies: any[] = []
  const options = { apiKey: 'k', voiceArabic: 'noura', voiceEnglish: 'troy' }
  try {
    globalThis.fetch = async (url, init) => {
      assert.ok(String(url).endsWith('/audio/speech'))
      bodies.push(JSON.parse(String(init!.body)))
      return new Response(new Uint8Array([82, 73, 70, 70]), {
        status: 200,
        headers: { 'Content-Type': 'audio/wav' }
      })
    }
    const ar = await speak('مرحبا بك', options)
    assert.equal(ar.bytes.byteLength, 4)
    assert.equal(ar.mimeType, 'audio/wav')
    await speak('Hello there', options)
    assert.deepEqual(bodies[0], {
      model: 'canopylabs/orpheus-arabic-saudi',
      input: 'مرحبا بك',
      voice: 'noura',
      response_format: 'wav'
    })
    assert.equal(bodies[1].model, 'canopylabs/orpheus-v1-english')
    assert.equal(bodies[1].voice, 'troy')
    await assert.rejects(speak('x'.repeat(201), options), /too long/)
    await assert.rejects(speak('hi', { ...options, apiKey: '' }), /No API key/)
    globalThis.fetch = async () => new Response('{}', { status: 429 })
    await assert.rejects(
      speak('Hello', options),
      (e: unknown) => e instanceof SpeechError && /limit/.test(e.message) && /100 a day/.test(e.hint)
    )
    globalThis.fetch = async () =>
      new Response('{"error":{"message":"The model does not exist or you do not have access to it."}}', { status: 404 })
    await assert.rejects(speak('Hello', options), /Orpheus English is not available on your Groq key/)
  } finally {
    globalThis.fetch = original
  }
})

test('the new screens show the language switch, Arabic settings, models and voices', () => {
  const s = settings({ language: 'ar', languagePreset: 'ar', arabicDialect: 'egyptian', aiCleanup: true })
  const home = renderToStaticMarkup(
    React.createElement(HomeView, {
      state: INITIAL_STATE,
      settings: s,
      history: [{ id: 'a', text: 'مرحبا', at: Date.now(), ms: 500, seconds: 2, outcome: 'Pasted' }],
      stats: { ...EMPTY_STATS, days: {} },
      hotkeys: { dictation: true, correction: true, holdAvailable: true, escape: false },
      pad: 'مرحبا',
      setPad: () => {},
      onNavigate: () => {},
      onSave: async () => null
    })
  )
  assert.match(home, /I am speaking/)
  assert.match(home, /aria-pressed="true"[^>]*>العربية</)
  assert.match(home, /Whisper Large v3 · Egyptian dialect · AI clean-up/)
  assert.match(home, /Read aloud/)
  assert.match(home, /Listen/)
  const french = renderToStaticMarkup(
    React.createElement(HomeView, {
      state: INITIAL_STATE,
      settings: settings({ language: 'fr' }),
      history: [],
      stats: { ...EMPTY_STATS, days: {} },
      hotkeys: { dictation: true, correction: true, holdAvailable: true, escape: false },
      pad: '',
      setPad: () => {},
      onNavigate: () => {}
    })
  )
  assert.match(french, /aria-pressed="true"[^>]*>French</)
  const view = renderToStaticMarkup(
    React.createElement(SettingsView, { settings: s, onSave: async () => null, visible: true, busy: false })
  )
  for (const label of [
    'Dialect',
    'Egyptian · مصري',
    'Arabic punctuation',
    'Numbers in Arabic text',
    'Whisper Large v3 Turbo',
    'GPT-OSS 120B',
    'GPT-OSS 20B',
    'Qwen 3.8 27B',
    'Best for Arabic',
    'Arabic reading voice',
    'English reading voice',
    'Noura',
    'Microphone and voice'
  ])
    assert.ok(view.includes(label), label)
  assert.ok(!view.includes('Llama'), 'retired models are not offered')
  // A dialect with the language on auto says why it is not in use.
  const idle = renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings: settings({ arabicDialect: 'gulf' }),
      onSave: async () => null,
      visible: true,
      busy: false
    })
  )
  assert.match(idle, /Not in use yet/)
  const setup = renderToStaticMarkup(
    React.createElement(Onboarding, {
      settings: settings({ onboarded: false, language: 'ar', languagePreset: 'ar' }),
      state: INITIAL_STATE,
      onSave: async () => null
    })
  )
  assert.match(setup, /Choose your language/)
  assert.match(setup, /Which Arabic\?/)
  assert.match(setup, /Arabic and English/)
})
