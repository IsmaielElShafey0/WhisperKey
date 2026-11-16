interface SegmentedProps<T extends string> {
  label: string
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
}

/** Two to four mutually exclusive choices, all visible at once. */
export default function Segmented<T extends string>({
  label,
  value,
  options,
  onChange
}: SegmentedProps<T>): JSX.Element {
  return (
    <span className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          aria-pressed={option.value === value}
          onClick={() => option.value !== value && onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </span>
  )
}
