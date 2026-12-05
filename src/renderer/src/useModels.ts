import { useEffect, useState } from 'react'
import { UNKNOWN_MODELS, type ModelAvailability } from '@core/types'

/** Which models the saved key can use, kept current as the key is checked or changed. */
export function useModels(): ModelAvailability {
  const [models, setModels] = useState<ModelAvailability>(UNKNOWN_MODELS)
  useEffect(() => {
    let live = true
    void window.whisperkey
      .getModels()
      .then((value) => live && setModels(value))
      .catch(() => undefined)
    const off = window.whisperkey.onModels(setModels)
    return () => {
      live = false
      off()
    }
  }, [])
  return models
}
