import { useEffect, useMemo, useRef, useState } from 'react'
import type { DictionaryRule, Settings } from '@core/types'
import { vocabularyFit, vocabularyTerms } from '@core/context'
import { arabicPrimer } from '@core/arabic'
import Icon from '../components/Icon'
import { useToast } from '../components/Toast'

interface DictionaryViewProps {
  settings: Settings
  onSave: (patch: Partial<Settings>) => Promise<string | null>
}

function splitTerms(prompt: string): string[] {
  return prompt
    .split(/[,،\n;]+/u)
    .map((t) => t.trim())
    .filter(Boolean)
}

const blank = (): DictionaryRule => ({ from: '', to: '' })

export default function DictionaryView({ settings, onSave }: DictionaryViewProps): JSX.Element {
  const toast = useToast()
  const terms = useMemo(() => splitTerms(settings.prompt), [settings.prompt])
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLInputElement>(null)

  const saved = JSON.stringify(settings.dictionary)
  const [rules, setRules] = useState<DictionaryRule[]>(settings.dictionary)
  useEffect(() => setRules(settings.dictionary), [saved])
  const dirty = JSON.stringify(rules.filter((r) => r.from.trim() || r.to.trim())) !== saved

  // What actually reaches Whisper: a prompt of about 220 bytes per recording.
  const allTerms = vocabularyTerms(settings)
  // The Arabic dialect sentence shares the same budget, exactly as the engine sends it.
  const { prompt, kept: fitting } = vocabularyFit(
    settings,
    settings.translate
      ? ''
      : arabicPrimer({
          language: settings.language,
          mixed: settings.languagePreset === 'mixed',
          dialect: settings.arabicDialect
        })
  )
  const used = Math.min(1, new TextEncoder().encode(prompt).length / 220)

  async function setTerms(next: string[]): Promise<void> {
    const error = await onSave({ prompt: next.join(', ') })
    if (error) toast({ message: error, tone: 'error' })
  }

  function addTerms(raw: string): void {
    const fresh = splitTerms(raw).filter(
      (t) => !terms.some((existing) => existing.toLocaleLowerCase() === t.toLocaleLowerCase())
    )
    setDraft('')
    if (fresh.length) void setTerms([...terms, ...fresh])
  }

  async function saveRules(): Promise<void> {
    const kept = rules
      .map((r) => ({ from: r.from.trim(), to: r.to.trim() }))
      .filter((r) => r.from || r.to)
    if (kept.some((r) => !r.from || !r.to)) {
      toast({
        message: 'Fill in both sides of every replacement, or remove the empty ones.',
        tone: 'error'
      })
      return
    }
    const error = await onSave({ dictionary: kept })
    toast(error ? { message: error, tone: 'error' } : { message: 'Replacements saved' })
  }

  const update = (index: number, patch: Partial<DictionaryRule>): void =>
    setRules((list) => list.map((r, i) => (i === index ? { ...r, ...patch } : r)))

  return (
    <main className="view">
      <section className="section" aria-labelledby="vocab-title">
        <div className="section__head">
          <h2 className="section__title" id="vocab-title">
            Words to recognize
          </h2>
          <span className="section__note">{terms.length ? `${terms.length} words` : ''}</span>
        </div>
        <p className="section__note">
          Names, products and jargon Whisper should hear and spell your way. Type a word and press
          Enter.
        </p>
        <div className="chips" onClick={() => input.current?.focus()}>
          {terms.map((term) => (
            <span key={term} className={fitting.includes(term) ? 'chip' : 'chip chip--out'} dir="auto">
              {term}
              <button
                type="button"
                aria-label={`Remove ${term}`}
                onClick={(event) => {
                  event.stopPropagation()
                  void setTerms(terms.filter((t) => t !== term))
                }}
              >
                <Icon name="close" />
              </button>
            </span>
          ))}
          <input
            ref={input}
            className="chips__input"
            aria-label="Add a word to recognize"
            dir="auto"
            value={draft}
            placeholder={terms.length ? 'Add another' : 'For example: Rafeeq, Groq, Ismaiel'}
            onChange={(event) => {
              const value = event.target.value
              if (/[,،;]/u.test(value)) addTerms(value)
              else setDraft(value)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && draft.trim()) {
                event.preventDefault()
                addTerms(draft)
              }
              if (event.key === 'Backspace' && !draft && terms.length)
                void setTerms(terms.slice(0, -1))
            }}
            onBlur={() => draft.trim() && addTerms(draft)}
            onPaste={(event) => {
              const text = event.clipboardData.getData('text')
              if (/[,،;\n]/u.test(text)) {
                event.preventDefault()
                addTerms(draft + text)
              }
            }}
          />
        </div>
        {allTerms.length > 0 && (
          <div className="budget">
            <div className="budget__bar" aria-hidden="true">
              <span style={{ width: `${Math.round(used * 100)}%` }} />
            </div>
            <span>
              {fitting.length === allTerms.length
                ? `All ${allTerms.length} hints fit in each request, including the spellings below.`
                : `${fitting.length} of ${allTerms.length} hints fit in each request. Dashed words are left out; put the important ones first.`}
            </span>
          </div>
        )}
      </section>

      <section className="section" aria-labelledby="rules-title">
        <div className="section__head">
          <h2 className="section__title" id="rules-title">
            Replacements
          </h2>
          <span className="section__note">{rules.length ? `${rules.length} of 100` : ''}</span>
        </div>
        <p className="section__note">
          When Whisper writes the word on the left, WhisperKey types the one on the right. Whole
          words only, applied once.
        </p>
        <div className="rules">
          {rules.length > 0 && (
            <div className="rules__head" aria-hidden="true">
              <span>Whisper writes</span>
              <span />
              <span>Type instead</span>
              <span />
            </div>
          )}
          {rules.map((rule, index) => (
            <div className="rule" key={index}>
              <input
                className="input"
                dir="auto"
                aria-label={`Replacement ${index + 1}: what Whisper writes`}
                value={rule.from}
                maxLength={100}
                placeholder="rafeek"
                onChange={(event) => update(index, { from: event.target.value })}
              />
              <span className="rule__arrow" aria-hidden="true">
                <Icon name="arrowRight" />
              </span>
              <input
                className="input"
                dir="auto"
                aria-label={`Replacement ${index + 1}: what to type instead`}
                value={rule.to}
                maxLength={100}
                placeholder="Rafeeq"
                onChange={(event) => update(index, { to: event.target.value })}
              />
              <button
                type="button"
                className="button button--icon button--quiet"
                aria-label={`Remove replacement ${index + 1}`}
                onClick={() => setRules((list) => list.filter((_, i) => i !== index))}
              >
                <Icon name="trash" />
              </button>
            </div>
          ))}
          {rules.length === 0 && (
            <div className="empty">
              <Icon name="replace" />
              <strong>No replacements yet</strong>
              <span>Add one for a name Whisper keeps getting wrong.</span>
            </div>
          )}
        </div>
        <div className="actions">
          <button
            type="button"
            className="button button--small"
            disabled={rules.length >= 100}
            onClick={() => setRules((list) => [...list, blank()])}
          >
            <Icon name="plus" />
            Add replacement
          </button>
          {dirty && (
            <>
              <button
                type="button"
                className="button button--small button--quiet"
                onClick={() => setRules(settings.dictionary)}
              >
                Discard changes
              </button>
              <button
                type="button"
                className="button button--small button--primary"
                onClick={() => void saveRules()}
              >
                Save replacements
              </button>
            </>
          )}
        </div>
      </section>
    </main>
  )
}
