import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, BackHandler } from 'react-native'
import { fail } from './store'

/** Runs on the phone's back button. Return true when the press was used. The newest screen is asked first. */
export function useBack(handle: () => boolean, on = true) {
  const latest = useRef(handle)
  useEffect(() => { latest.current = handle })
  useEffect(() => {
    if (!on) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => latest.current())
    return () => sub.remove()
  }, [on])
}

/** Loads data for a screen and keeps the newest answer. `error` is set only while there is nothing to show. */
export function useData<T>(read: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const turn = useRef(0)
  const latest = useRef(read)
  useEffect(() => { latest.current = read })
  const load = useCallback(async () => {
    const mine = ++turn.current
    try {
      const next = await latest.current()
      if (mine === turn.current) { setData(next); setError('') }
    } catch (e) {
      if (mine === turn.current) setError((e as Error).message)
    }
  }, [])
  useEffect(() => { load(); return () => { turn.current = -1e9 } }, [load])
  // With a list already on screen, a failed reload is only worth a short message.
  useEffect(() => { if (error && data !== null) { fail(new Error(error)); setError('') } }, [error, data])
  return { data, setData, error, load }
}

export function useForeground(run: () => void) {
  const latest = useRef(run)
  useEffect(() => { latest.current = run })
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') latest.current() })
    return () => sub.remove()
  }, [])
}
