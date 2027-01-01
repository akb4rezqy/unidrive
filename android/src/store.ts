import { useSyncExternalStore } from 'react'
import Native from './native/NativeUniDrive'
import type { User } from './api'

/** A value every screen can read, which redraws them when it changes. */
export function createStore<T>(value: T) {
  const listeners = new Set<() => void>()
  const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
  const get = () => value
  return { get, subscribe, set(next: T) { value = next; listeners.forEach((f) => f()) }, use: () => useSyncExternalStore(subscribe, get) }
}

export type Session = {
  server: string | null; access: string | null; refresh: string | null; user: User | null
  theme: 'light' | 'dark' | null; layout: 'grid' | null; lock: boolean; google: number
  suggested: string; version: string
}
export const session = createStore<Session | null>(null)

export async function loadSession() {
  const s = JSON.parse(await Native.load())
  session.set({ ...s, user: s.user ? JSON.parse(s.user) : null, lock: s.lock === 'yes', google: Number(s.google ?? 0) })
}

/** Kotlin keeps the session encrypted on the phone and uses the same one for its transfers. */
export function updateSession(patch: Partial<Omit<Session, 'suggested' | 'version'>>) {
  const now = session.get()
  if (!now) return Promise.resolve()
  session.set({ ...now, ...patch })
  const text: Record<string, string | null> = {}
  for (const [key, value] of Object.entries(patch)) {
    text[key] = key === 'user' ? (value ? JSON.stringify(value) : null) : key === 'lock' ? (value ? 'yes' : null) : value ? String(value) : null
  }
  return Native.save(JSON.stringify(text))
}
export const forgetLogin = () => updateSession({ access: null, refresh: null, user: null, lock: false, google: 0 })

export type Transfer = { id: string; upload: boolean; name: string; state: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'; done: number; total: number; error: string | null }
export const transfers = createStore<Transfer[]>([])
export const sharedFiles = createStore<string[]>([])

export function listen() {
  const readShared = () => Native.shared().then((text) => sharedFiles.set(JSON.parse(text))).catch(() => undefined)
  const take = (text: string) => {
    const before = transfers.get(), now: Transfer[] = JSON.parse(text)
    transfers.set(now)
    const failed = now.find((t) => t.state === 'failed' && before.some((b) => b.id === t.id && b.state !== 'failed'))
    if (failed) say(`${failed.name}: ${failed.error || 'the transfer failed.'}`)
  }
  const subs = [Native.onTransfers(take), Native.onShared(readShared)]
  Native.transfers().then((text) => transfers.set(JSON.parse(text)))
  readShared()
  return () => subs.forEach((s) => s.remove())
}

export const toast = createStore<{ text: string } | null>(null)
export const say = (text: string) => toast.set({ text })
export const fail = (e: unknown) => say((e as Error).message || 'Something went wrong.')
