import { keyLabel, prettyKeys } from '../format'

/** A shortcut drawn as keycaps, read aloud as "Ctrl + Shift + Space". */
export default function Keys({
  combo,
  small = false
}: {
  combo: string
  small?: boolean
}): JSX.Element {
  return (
    <span className={small ? 'keys keys--small' : 'keys'} role="img" aria-label={prettyKeys(combo)}>
      {combo.split('+').map((part, i) => (
        <kbd key={part + i} aria-hidden="true">
          {keyLabel(part)}
        </kbd>
      ))}
    </span>
  )
}
