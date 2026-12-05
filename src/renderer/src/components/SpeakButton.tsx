import { speakText, stopSpeaking, useSpeaker } from '../useSpeaker'
import Icon from './Icon'
import { useToast } from './Toast'

/** Read a transcript aloud: Arabic in the Arabic voice, everything else in the English one. */
export default function SpeakButton({
  id,
  text,
  label = false,
  quiet = true
}: {
  /** Tells this button's reading apart from every other one on screen. */
  id: string
  text: string
  /** Show "Listen" beside the icon. */
  label?: boolean
  quiet?: boolean
}): JSX.Element {
  const toast = useToast()
  const speaker = useSpeaker()
  const active = speaker.id === id && speaker.phase !== 'idle'
  const loading = active && speaker.phase === 'loading'
  const name = active ? 'Stop reading' : 'Read aloud'

  async function toggle(): Promise<void> {
    if (active) {
      stopSpeaking()
      return
    }
    const outcome = await speakText(id, text)
    if (outcome.error) toast({ message: outcome.error, tone: 'error' })
    else if (outcome.shortened) toast({ message: 'Only the first part was read, to stay inside Groq’s free limits.' })
  }

  return (
    <button
      type="button"
      className={
        'button button--small' + (label ? '' : ' button--icon') + (quiet ? ' button--quiet' : '')
      }
      aria-label={name}
      aria-busy={loading || undefined}
      aria-pressed={active}
      title={name}
      onClick={() => void toggle()}
    >
      <Icon name={active ? 'stop' : 'speaker'} className={loading ? 'icon--pulse' : undefined} />
      {label && (active ? 'Stop' : 'Listen')}
    </button>
  )
}
