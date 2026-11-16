import Icon, { Mark } from './Icon'

export default function TitleBar({
  paused,
  onResume
}: {
  /** Shortcuts were paused from the tray. */
  paused?: boolean
  onResume?: () => void
}): JSX.Element {
  return (
    <header className="titlebar">
      <span className="brand">
        <Mark />
        WhisperKey
        {paused && (
          <button
            type="button"
            className="titlebar__status"
            onClick={onResume}
            title="Shortcuts are paused. Click to resume them."
          >
            Paused
          </button>
        )}
      </span>
      <div className="titlebar__actions">
        <button
          type="button"
          className="titlebar__button"
          aria-label="Minimize"
          onClick={() => window.whisperkey.minimize()}
        >
          <Icon name="minus" />
        </button>
        <button
          type="button"
          className="titlebar__button titlebar__button--close"
          aria-label="Close to tray"
          title="Close to tray. WhisperKey keeps listening for its shortcuts."
          onClick={() => window.whisperkey.close()}
        >
          <Icon name="close" />
        </button>
      </div>
    </header>
  )
}
