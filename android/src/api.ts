import { forgetLogin, say, session, updateSession } from './store'

export type User = { id: string; name: string; email: string; role: 'admin' | 'user' }
export type Folder = { id: string; name: string; parentId: string | null; shared?: boolean; updatedAt: string; pinnedAt?: string | null }
export type FileItem = { id: string; name: string; mimeType: string; sizeBytes: string; folderId: string | null; createdAt: string; deletedAt?: string | null; shared?: boolean; connectedAccount?: { id: string; email: string; provider: string } }
export type Login = { accessToken: string; refreshToken: string; user: User }

type Options = { method?: string; json?: unknown }

async function send(path: string, { method = 'GET', json }: Options, token: string | null) {
  const server = session.get()?.server
  const stop = new AbortController()
  // A phone that changes networks can leave a request hanging for good.
  const timer = setTimeout(() => stop.abort(), 60_000)
  try {
    const res = await fetch(`${server}/api${path}`, {
      method, signal: stop.signal, credentials: 'omit',
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: json === undefined ? undefined : JSON.stringify(json),
    })
    return { status: res.status, ok: res.ok, data: await res.json().catch(() => ({})) }
  } catch {
    throw new Error('Could not reach the server. Check your connection.')
  } finally { clearTimeout(timer) }
}

let renewing: Promise<string | null> | null = null
/** Gives a fresh access token, or null when the server no longer accepts this sign-in. */
function renew() {
  renewing ??= (async () => {
    const refreshToken = session.get()?.refresh
    if (!refreshToken) return null
    const res = await send('/auth/refresh', { method: 'POST', json: { refreshToken } }, null)
    if (res.ok) { await updateSession({ access: res.data.accessToken }); return res.data.accessToken as string }
    if (res.status === 401 || res.status === 403) return null
    throw new Error(res.data.message ?? 'The server could not renew your sign-in. Try again.')
  })().finally(() => { renewing = null })
  return renewing
}

export async function api<T = any>(path: string, options: Options = {}): Promise<T> {
  const token = session.get()?.access ?? null
  let res = await send(path, options, token)
  if (res.status === 401 && token) {
    const fresh = await renew()
    if (fresh) res = await send(path, options, fresh)
    if (res.status === 401 && session.get()?.access) { await forgetLogin(); say('Your sign-in has ended. Sign in again.') }
  }
  if (!res.ok) throw new Error(res.data.message ?? `The server answered with an error (${res.status}).`)
  return res.data
}

export function formatBytes(value: string | number | null | undefined) {
  const n = Number(value ?? 0)
  if (!n) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1)
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const two = (n: number) => String(n).padStart(2, '0')
export const formatDate = (iso: string) => { const d = new Date(iso); return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}` }
export const formatTime = (iso: string) => { const d = new Date(iso); return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${two(d.getHours())}:${two(d.getMinutes())}` }
