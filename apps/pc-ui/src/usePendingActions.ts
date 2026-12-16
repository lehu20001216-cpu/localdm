import { useCallback, useEffect, useRef, useState } from 'react'

export type PendingActionsController = {
  isPending: (key: string) => boolean
  runLocked: <T>(key: string, task: () => Promise<T>) => Promise<T | undefined>
  fireLocked: (key: string, task: () => Promise<unknown>) => void
}

/**
 * Tracks in-flight async commands by action key and blocks duplicate concurrent dispatches
 * until the active promise settles (resolve or reject).
 */
export function usePendingActions(): PendingActionsController {
  const inflightRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const isPending = useCallback((key: string) => pendingKeys.has(key), [pendingKeys])

  const runLocked = useCallback(async <T,>(key: string, task: () => Promise<T>): Promise<T | undefined> => {
    if (inflightRef.current.has(key)) return undefined
    inflightRef.current.add(key)
    setPendingKeys(new Set(inflightRef.current))
    try {
      return await task()
    } finally {
      inflightRef.current.delete(key)
      if (mountedRef.current) {
        setPendingKeys(new Set(inflightRef.current))
      }
    }
  }, [])

  const fireLocked = useCallback((key: string, task: () => Promise<unknown>): void => {
    void runLocked(key, task).catch(() => {})
  }, [runLocked])

  return { isPending, runLocked, fireLocked }
}
