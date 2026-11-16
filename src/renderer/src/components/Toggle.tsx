interface ToggleProps {
  /** Accessible name; the visible label lives in the surrounding row. */
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
}

export default function Toggle({ label, checked, disabled, onChange }: ToggleProps): JSX.Element {
  return (
    <span className="toggle">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="toggle__track" aria-hidden="true">
        <span className="toggle__thumb" />
      </span>
    </span>
  )
}
