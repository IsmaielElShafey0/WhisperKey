/** A small line-icon set drawn on a 24-unit grid, so nothing is fetched. */
const PATHS = {
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
    </>
  ),
  check: <path d="M5 12.5 10 17.5 19 7" />,
  close: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  minus: <path d="M6 12h12" />,
  plus: <path d="M12 6v12M6 12h12" />,
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </>
  ),
  trash: (
    <path d="M4.5 7h15M9.5 7V5h5v2M6.5 7l1 12.5h9l1-12.5M10.5 11v5M13.5 11v5" />
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="M15.5 15.5 20 20" />
    </>
  ),
  export: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />,
  undo: <path d="M9 7 4.5 11.5 9 16M5 11.5h9.5a5 5 0 0 1 0 10H12" />,
  retry: <path d="M19 12a7 7 0 1 1-2.05-4.95M19 4.5V9h-4.5" />,
  stop: <rect x="7" y="7" width="10" height="10" rx="2" />,
  pause: <path d="M9 6.5v11M15 6.5v11" />,
  play: <path d="M8.5 6.5v11l9-5.5z" />,
  enter: <path d="M19 5.5v6a3 3 0 0 1-3 3H6M9.5 11 6 14.5 9.5 18" />,
  wand: <path d="M4.5 19.5 15 9M16.5 3v3.5M14.75 4.75h3.5M19.5 11v3M18 12.5h3M9 3.5v2M8 4.5h2" />,
  alert: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v5.5M12 16.4v.1" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5M12 7.6v.1" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15.5" r="3.5" />
      <path d="M10.5 13 19 4.5M16 7.5l2.5 2.5M14 9.5l2 2" />
    </>
  ),
  external: <path d="M14 5h5v5M19 5l-8 8M17 14v4a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 5 18V8.5A1.5 1.5 0 0 1 6.5 7H10" />,
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.75" />
    </>
  ),
  eyeOff: (
    <path d="M4 4l16 16M10 6a9.6 9.6 0 0 1 2-.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4M6.6 7.6A16 16 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.4-1.1M9.9 10a2.75 2.75 0 0 0 3.9 3.9" />
  ),
  arrowRight: <path d="M5 12h14M13.5 6.5 19 12l-5.5 5.5" />,
  folder: <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.5 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.5-3.5-8.5s1-5.9 3.5-8.5z" />
    </>
  ),
  history: (
    <>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v3.5H8" />
      <path d="M12 8v4.5l3 1.8" />
    </>
  ),
  replace: <path d="M4.5 8h11M12 4.5 15.5 8 12 11.5M19.5 16h-11M12 12.5 8.5 16l3.5 3.5" />,
  speaker: (
    <>
      <path d="M4.5 9.5h3l4-3.5v12l-4-3.5h-3z" />
      <path d="M15 9a4.2 4.2 0 0 1 0 6M17.5 6.5a7.8 7.8 0 0 1 0 11" />
    </>
  )
} as const

export type IconName = keyof typeof PATHS

export default function Icon({
  name,
  label,
  className
}: {
  name: IconName
  /** Present only when the icon carries meaning on its own. */
  label?: string
  className?: string
}): JSX.Element {
  return (
    <svg
      className={className ? 'icon ' + className : 'icon'}
      viewBox="0 0 24 24"
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
    >
      {PATHS[name]}
    </svg>
  )
}

/** The WhisperKey mark: a keycap with a microphone on its face. */
export function Mark({ className = 'brand__mark' }: { className?: string }): JSX.Element {
  return (
    <svg className={className} viewBox="0 0 48 48" aria-hidden="true">
      <rect x="1.5" y="1.5" width="45" height="45" rx="10" fill="#262626" stroke="rgba(255,255,255,0.35)" />
      <rect x="6" y="3.5" width="36" height="35" rx="7.5" fill="#000" />
      <rect x="20.5" y="9.5" width="7" height="14" rx="3.5" fill="#fff" />
      <path
        d="M16 20.5a8 8 0 0 0 16 0M24 28.5v4"
        fill="none"
        stroke="#fff"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
    </svg>
  )
}
