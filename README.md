# WhisperKey 0.4.0

Windows dictation with Groq Whisper. Hold a shortcut in any app, talk, let go, and your words are typed at the cursor. You can also fix a single word by voice, keep a dictation pad, and search everything you said.

<p align="center">
  <img src="docs/home.png" width="270" alt="Home, with the record dial, the two shortcuts and the language switch">
  <img src="docs/history.png" width="270" alt="History, grouped by day, with search and export">
  <img src="docs/settings.png" width="270" alt="Settings, on the Speech section, with the models this key can use">
</p>

<p align="center"><sub>Home, History and Settings. The transcripts shown are samples.</sub></p>

## Install or update

Run `release/WhisperKey Setup 0.4.0.exe`. Quit the running copy from its tray menu first, because the installer cannot replace a running app.
Building an installer does not update an installed copy.

Settings, history and the encrypted API key carry over from earlier versions. A model Groq has shut down moves to its replacement, and any other setting that is no longer valid falls back to its default instead of making the settings file unreadable.

## What changed in 0.4.0

Models now follow your key.

- Groq shut down Llama 3.3 70B and Llama 3.1 8B in August 2026. 0.3.0 used the first as its default clean-up model, so AI clean-up had been skipping itself on every dictation. Settings saved with either model move to GPT-OSS 120B or GPT-OSS 20B.
- The clean-up models are GPT-OSS 120B, GPT-OSS 20B and Qwen 3.8 27B. Any other chat model your key offers shows up in the same list, so a model Groq adds later needs no update.
- "Check key" asks Groq which models the key can use and marks each one "On your key" or "Not on your key". The check spends no audio or token quota. WhisperKey repeats it at start-up and when you open the window.
- If the speech or clean-up model you chose is missing from the key, WhisperKey uses the next one once and says so beside the result. Translation has no stand-in, because only Whisper Large v3 translates.

Arabic gets its own section.

- Groq hosts no Arabic-only speech model. Whisper Large v3 is its most accurate for Arabic and stays the default.
- Dialect can be Modern Standard, Egyptian, Gulf, Levantine, Iraqi or Maghrebi. WhisperKey ends Whisper's prompt with one sentence in that dialect, and Whisper then spells everyday speech as you said it instead of rewriting it as formal Arabic. It applies when "I speak" is Arabic, or Arabic and English.
- A comma, semicolon or question mark after an Arabic word becomes ، ؛ ؟. English words, numbers such as 3,000 and web addresses keep their own.
- Numbers in Arabic text can stay as heard, always be 123, or always be ١٢٣. Anything with Latin letters in it, such as GPT4 or a link, is left alone.
- Filler removal covers drawn-out Arabic hesitations such as "اممم" and "آآآ". It leaves "آه", "يعني" and "أمم" alone, because those are words.
- AI clean-up is told to keep your dialect, add no vowel marks, use Arabic punctuation and leave English words in Latin letters.
- The speaker button on a transcript or the dictation pad reads it aloud. Arabic goes to Orpheus Arabic, a Saudi voice and Groq's one Arabic-specific model. Everything else goes to Orpheus English. Each has six voices. Groq caps a request at 200 characters and a free key at about 100 readings a day, so one click reads at most six parts.

Everyday use is quicker.

- Home has an "I am speaking" switch with four choices, Auto, Arabic, English, and Arabic with English. The tray menu has the same four.
- Settings shows each model as a card with what it is good at. Microphone, sound cues and reading voices share one Audio section.
- First-run setup asks which language you speak, and which Arabic.
- An open History entry names the speech model that transcribed it.

## What changed in 0.3.0

Dictation is cleaner before it reaches your document.

- Filler words ("uh", "umm", "erm") are removed locally. A lone "um" is removed only in English, because it is an ordinary word in German ("um 3 Uhr") and Portuguese ("um carro"). "uh-huh", quoted words and German "er" are left alone.
- A dictation that ends a sentence gets a trailing space, so the next one does not run into it. History keeps the words without the space.
- Silent recordings are not uploaded. A muted microphone gets its own message, and so does a key tap with no voice. Retry sends the recording anyway.
- The stock phrases Whisper invents on silence ("Thank you.", "Thanks for watching", "ترجمة نانسي قنقر") are dropped using Whisper's own per-segment confidence. A clearly spoken "Thank you" or "Bye" still goes through, and corrections are never filtered this way.
- Optional AI clean-up sends the transcript to a Groq chat model to fix punctuation and grammar. Every reply is checked against what you said and discarded if it adds new content (an answer to a dictated question), drops most of your words (a summary) or changes language (a translation). History keeps the original.
- Optional translation to English uses Whisper's translation endpoint.
- A dropped connection, a Groq server error or a short rate limit is retried once automatically.
- Recordings upload at 32 kb/s Opus, about a quarter of the previous size, which Whisper cannot tell apart for speech.
- Vocabulary hints now fit by whole terms in priority order. Before, a long dictionary could push your own vocabulary out of the 220-byte prompt or cut a name in half.

Word correction is faster and more reliable.

- Windows text access now runs in one long-lived helper instead of a new PowerShell process per step. Each step took about 1.2 s and now takes 10 to 80 ms after the first.
- Fixed a bug where "find by voice" failed whenever the spoken word also appeared inside a longer word, such as "Tuesday" next to "Tuesdays". The old helper stored its results in `$matches`, which PowerShell overwrites on every `-match`.
- Repeated choices for the same place in the document are offered once.

The app is easier to live with.

- Escape is no longer held globally after an error once the pill has gone. Retry stays in the main window and the tray.
- Ctrl + Alt + Z for undo is released five minutes after a correction.
- The transparent area around the pill no longer swallows clicks meant for the app underneath.
- After a monitor, resolution or scaling change, an old result no longer reappears and stays on screen.
- The tray icon shows when WhisperKey is recording or paused. The tray menu can pause the shortcuts, open History or Settings, and retry or insert the last result.
- The main window remembers its size and position, and the dictation pad keeps its text across restarts.

The interface was redesigned, staying black and white like 0.1.0.

- Four pages: Home, History, Dictionary and Settings (Ctrl + 1 to 4).
- Home has the record dial, whose ring traces your voice while you speak, the shortcuts as keycaps, the dictation pad, recent transcripts and a seven-day word chart.
- History groups transcripts by day. Search tolerates typos and Arabic spelling variants, so "rafiq" finds "Rafeeq" and "اسماعيل" finds "إسماعيل". Delete and Clear all can be undone. Export saves a text or Markdown file.
- Dictionary edits vocabulary as chips and replacements as two-column rows, and shows which hints fit in each request.
- Settings has seven sections with a jump bar, an API key check that spends no audio quota, and one language picker instead of two.
- First run walks through connecting Groq, checking the microphone and trying the shortcut in a practice box.
- The pill has a live waveform, a timer, a Finish button and clearer success, error and choice states. It can sit at the top or bottom of the screen.
- New keycap app icon and softer sound cues.

## Dictate

- Hold **Ctrl + Shift + Space** while you talk and release to finish, or tap it to start and tap again to finish. Settings offers Hold only, Tap, or Hold or tap.
- Wait for the ready cue before speaking. A release or cancel during microphone startup is remembered.
- **Esc** cancels while WhisperKey is visibly busy. The pill also has Cancel and Finish buttons for apps that own Escape.
- The microphone on Home records into the dictation pad. It never pastes into another app.
- Each recording is limited to ten minutes. A transcription request times out after 45 seconds.

## Correct a word

Select the word in any app, press **Ctrl + Alt + X** and say the replacement. The selected word's language decides, so an English name in an Arabic paragraph can stay English.

When Windows can read the field, WhisperKey verifies the selection and the result, and **Ctrl + Alt + Z** undoes the correction for five minutes. When it cannot, the replacement is pasted over your selection and the app's own Undo reverses it. The pill says which happened.

Without a selection, press **Ctrl + Alt + X**, say the word to fix, then speak its replacement. WhisperKey searches the field through Windows UI Automation with fuzzy matching for Arabic marks and spelling variants. Repeated or uncertain matches show numbered choices ranked near the cursor; click one or press **Ctrl + Alt + 1 to 8**.

Finding a word needs an app that exposes its text to Windows, such as Notepad, WordPad, Word and ordinary Windows text fields. Chromium-based apps (Chrome, Edge, VS Code, Slack, Discord) do not, so select the word yourself there.

With one-sentence commands turned on you can say "Replace Tuesday with Thursday" or "استبدل الثلاثاء بكلمة الخميس".

## Insertion and recovery

Dictation pastes into the window that was in front when recording started: clipboard, Ctrl + V, done. It needs no UI Automation, so it works in browsers, terminals and everything else. If a different window is in front when the text arrives, the result waits and **Ctrl + Alt + Enter** inserts it once you return.

Word replacement stays guarded because it overwrites a selection. It checks the window, field, text and selection before and after pasting, and holds the replacement if anything moved.

Failed audio stays in memory for five minutes so Retry can use it. Discard, a new recording or quitting releases it.

With "Keep result on clipboard" off, WhisperKey restores your previous clipboard (text, HTML, RTF and images) and never overwrites something you copied in the meantime.

## Privacy

Audio goes to Groq to be transcribed, with your vocabulary hints and the dialect sentence. With AI clean-up on, the transcript also goes to Groq's chat endpoint. Text you ask to hear goes to Groq's speech endpoint. For corrections, a short excerpt around the selected word goes with the audio; the whole document never leaves the computer.

History, the dictation pad and usage totals stay on this computer. The API key is encrypted with Windows. History holds up to 500 entries, and you can pause it or keep it for 1, 7, 30 or 90 days.

## Development and verification

```powershell
npm install
npm run typecheck
npm test
npm run build
npm run dist
```

The tests use fake audio, provider, native and clipboard adapters and server-render the React screens. They never record from a microphone, call Groq, control other apps or insert text for real.

Live speech accuracy, the effect of each dialect sentence, read-aloud, AI clean-up quality and compatibility with specific apps still need a person to check. The model list comes from Groq's documentation as of November 2026, and "Check key" shows what your own key can use.

The source before each redesign is archived under `.backups/`, which is excluded from packaging.

## Structure

- `src/core/`: recording, silence and phantom-phrase checks, AI clean-up, language context, phrase matching, gestures, settings and text processing. `models.ts` lists the Groq models and their replacements, `arabic.ts` holds the dialects, punctuation and numerals, and `speech.ts` reads text aloud.
- `src/main/engine.ts`: sessions, cancellation, retries, model fallback, the clean-up pipeline, correction workflow, insertion and undo.
- `src/main/uia.ts` and `resources/uia.ps1`: the long-lived UI Automation helper for reading, finding, selecting and verified pasting.
- `src/main/store.ts`: atomic settings, history, usage totals and window position, with the protected API key.
- `src/renderer/`: the main window (Home, History, Dictionary, Settings, first-run setup) and the floating pill.

Windows x64 only. Elevated apps and exclusive fullscreen apps may block input or overlays.

## License

Free for personal and other non-commercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You may not sell it or use it for any commercial purpose.
