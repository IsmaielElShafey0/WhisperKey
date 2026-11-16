import type { ReactNode } from 'react'

/** One setting: what it is on the left, the control that changes it on the right. */
export default function Row({
  label,
  hint,
  children,
  stack = false,
  sub = false,
  htmlFor
}: {
  label: ReactNode
  hint?: ReactNode
  children?: ReactNode
  /** Put the control under the text, for wide controls. */
  stack?: boolean
  /** Indent under the setting this one depends on. */
  sub?: boolean
  htmlFor?: string
}): JSX.Element {
  return (
    <div className={'row' + (stack ? ' row--stack' : '') + (sub ? ' row--sub' : '')}>
      <div className="row__text">
        {htmlFor ? (
          <label className="row__label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span className="row__label">{label}</span>
        )}
        {hint && <span className="row__hint">{hint}</span>}
      </div>
      {children && (stack ? children : <div className="row__control">{children}</div>)}
    </div>
  )
}
