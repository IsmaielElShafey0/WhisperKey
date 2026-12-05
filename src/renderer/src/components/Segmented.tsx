interface SegmentedProps<T extends string> {
  label: string
  value: T
  options: Array<{ value: T; label: string; title?: string }>
  disabled?: boolean
  /** Stretch across the row with equal segments. */
  wide?: boolean
  onChange: (value: T) => void
}

/** Two to five mutually exclusive choices, all visible at once. */
export default function Segmented<T extends string>({
  label,
  value,
  options,
  disabled,
  wide,
  onChange
}: SegmentedProps<T>): JSX.Element {
  return (
    <span className={wide ? 'segmented segmented--wide' : 'segmented'} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          aria-pressed={option.value === value}
          disabled={disabled}
          title={option.title}
          onClick={() => option.value !== value && onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </span>
  )
}
