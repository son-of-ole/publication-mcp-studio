import { useCallback, useEffect, useRef, useState } from 'react'

export type PublicationHookState<T> = {
  data: T | null
  error: Error | null
  isLoading: boolean
  refetch(): Promise<void>
}

/** Stable query identity even when the caller uses an inline options object. */
function identity(value: unknown): string {
  return JSON.stringify(value, (_key, entry) => {
    if (!entry || Array.isArray(entry) || typeof entry !== 'object') return entry
    return Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)))
  })
}
export function useRequest<T>(
  options: unknown,
  enabled: boolean,
  load: (signal: AbortSignal) => Promise<T>,
): PublicationHookState<T> {
  const key = enabled ? identity(options) : null
  const [state, setState] = useState<{
    key: string
    data: T | null
    error: Error | null
    isLoading: boolean
  } | null>(null)
  const active = useRef<AbortController | null>(null)
  const loader = useRef(load)
  useEffect(() => {
    loader.current = load
  })
  const refetch = useCallback(async () => {
    if (!key) return
    active.current?.abort()
    const current = new AbortController()
    active.current = current
    setState((previous) => ({
      key,
      data: previous?.key === key ? previous.data : null,
      error: null,
      isLoading: true,
    }))
    try {
      const data = await loader.current(current.signal)
      if (!current.signal.aborted) setState({ key, data, error: null, isLoading: false })
    } catch (error) {
      if (!current.signal.aborted)
        setState({
          key,
          data: null,
          isLoading: false,
          error: error instanceof Error ? error : new Error('Could not read the publication.'),
        })
    }
  }, [key])
  useEffect(() => {
    if (key) void refetch()
    else setState(null)
    return () => {
      active.current?.abort()
    }
  }, [key, refetch])
  const current = state?.key === key ? state : null
  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    isLoading: current?.isLoading ?? Boolean(key),
    refetch,
  }
}
