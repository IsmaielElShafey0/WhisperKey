import { modelLabel, type ModelOption } from '@core/models'
import Icon from './Icon'

interface ModelPickerProps {
  /** Accessible name for the group, and the radio group's form name. */
  label: string
  name: string
  value: string
  options: ModelOption[]
  /** Models the key offers beyond the listed ones. */
  extra?: ModelOption[]
  /** Model ids the saved key can use, or null when Groq has not been asked. */
  available: string[] | null
  /** What will run instead when the chosen model is not on the key. */
  standIn?: string | null
  onChange: (id: string) => void
}

/**
 * Every model on offer with what it is good at, and whether the saved key can
 * actually use it. Groq retires and adds models often, so the list says what is
 * true for this key today rather than what this build shipped with.
 */
export default function ModelPicker({
  label,
  name,
  value,
  options,
  extra = [],
  available,
  standIn,
  onChange
}: ModelPickerProps): JSX.Element {
  const listed = [...options, ...extra]
  // A model chosen earlier that is no longer listed still shows, so it can be seen and changed.
  const all = listed.some((m) => m.id === value)
    ? listed
    : [...listed, { id: value, label: modelLabel(value), note: 'Chosen earlier.' }]
  return (
    <div className="models" role="radiogroup" aria-label={label}>
      {all.map((model, index) => {
        const chosen = model.id === value
        const missing = !!available && !available.includes(model.id)
        return (
          <label
            key={model.id}
            className={
              'model' + (chosen ? ' model--on' : '') + (missing ? ' model--missing' : '')
            }
          >
            <input
              type="radio"
              name={name}
              value={model.id}
              checked={chosen}
              onChange={() => onChange(model.id)}
            />
            <span className="model__mark" aria-hidden="true" />
            <span className="model__text">
              <span className="model__name">
                {model.label}
                {model.tags?.map((tag) => (
                  <span className="tag" key={tag}>
                    {tag}
                  </span>
                ))}
                {index >= options.length && model.id !== value && <span className="tag">New</span>}
              </span>
              <span className="model__note">{model.note}</span>
              {chosen && missing && (
                <span className="model__warn">
                  <Icon name="alert" />
                  {standIn
                    ? `Not on your key, so ${modelLabel(standIn)} is used instead.`
                    : 'Not on your key. Choose another model.'}
                </span>
              )}
            </span>
            {available && (
              <span className="model__state">
                {missing ? (
                  'Not on your key'
                ) : (
                  <>
                    <Icon name="check" />
                    On your key
                  </>
                )}
              </span>
            )}
          </label>
        )
      })}
    </div>
  )
}
