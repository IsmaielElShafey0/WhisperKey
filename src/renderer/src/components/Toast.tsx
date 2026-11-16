import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'

export interface ToastOptions {
  message: string
  action?: { label: string; run: () => void }
  tone?: 'normal' | 'error'
  /** Milliseconds on screen. Errors stay a little longer by default. */
  duration?: number
}
interface Item extends ToastOptions {
  id: number
}

const ToastContext = createContext<(options: ToastOptions) => void>(() => undefined)

/** Short confirmations — "Copied", "Transcript deleted · Undo" — at the foot of the window. */
export function useToast(): (options: ToastOptions) => void {
  return useContext(ToastContext)
}

export function ToastProvider({ children }: { children: ReactNode }): JSX.Element {
  const [items, setItems] = useState<Item[]>([])
  const sequence = useRef(0)
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())

  const dismiss = useCallback((id: number) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setItems((list) => list.filter((item) => item.id !== id))
  }, [])

  const toast = useCallback(
    (options: ToastOptions) => {
      const id = ++sequence.current
      // One message at a time reads best in a small window; the newest wins.
      setItems((list) => {
        list.forEach((item) => clearTimeout(timers.current.get(item.id)))
        return [{ ...options, id }]
      })
      const duration =
        options.duration ?? (options.tone === 'error' ? 6000 : options.action ? 5000 : 2200)
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), duration)
      )
    },
    [dismiss]
  )

  useEffect(() => () => timers.current.forEach((timer) => clearTimeout(timer)), [])

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={item.tone === 'error' ? 'toast toast--error' : 'toast'}>
            <span className="toast__text">{item.message}</span>
            {item.action && (
              <button
                type="button"
                className="button button--small"
                onClick={() => {
                  item.action!.run()
                  dismiss(item.id)
                }}
              >
                {item.action.label}
              </button>
            )}
            <button
              type="button"
              className="button button--small button--icon button--quiet"
              aria-label="Dismiss"
              onClick={() => dismiss(item.id)}
            >
              <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
              </svg>
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
