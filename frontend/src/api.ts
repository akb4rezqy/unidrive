export const API = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:4000'

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

export type User = { id: string; name: string; email: string; role: 'admin' | 'user' }
export type Folder = { id: string; name: string; parentId: string | null; shared?: boolean; updatedAt: string; pinnedAt?: string | null }
export type FileItem = { id: string; name: string; mimeType: string; sizeBytes: string; folderId: string | null; createdAt: string; deletedAt?: string | null; shared?: boolean; connectedAccount?: { id: string; email: string; provider: string } }

const store = {
  get access() { return localStorage.getItem('ud_access') },
  get refresh() { return localStorage.getItem('ud_refresh') },
  set(a: string, r?: string) { localStorage.setItem('ud_access', a); if (r) localStorage.setItem('ud_refresh', r) },
  clear() { localStorage.removeItem('ud_access'); localStorage.removeItem('ud_refresh') },
}
export const session = store

async function refreshAccess() {
  if (!store.refresh) return false
  const res = await fetch(`${API}/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: store.refresh }) })
  if (!res.ok) return false
  store.set((await res.json()).accessToken)
  return true
}

async function raw(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const headers = new Headers(init.headers)
  if (store.access) headers.set('Authorization', `Bearer ${store.access}`)
  if (init.body && typeof init.body === 'string') headers.set('Content-Type', 'application/json')
  const res = await fetch(`${API}${path}`, { ...init, headers })
  if (res.status === 401 && retry && (await refreshAccess())) return raw(path, init, false)
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    if (res.status === 401) { store.clear(); window.dispatchEvent(new Event('ud-logout')) }
    throw new ApiError(res.status, data.code ?? 'ERROR', data.message ?? 'Something went wrong.')
  }
  return res
}

export async function api<T = any>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {}
  const res = await raw(path, json !== undefined ? { ...rest, body: JSON.stringify(json) } : rest)
  return res.json()
}

export const blob = async (path: string) => (await raw(path)).blob()

export async function download(path: string, fallbackName: string, init?: RequestInit & { json?: unknown }) {
  const { json, ...rest } = init ?? {}
  const res = await raw(path, json !== undefined ? { ...rest, body: JSON.stringify(json) } : rest)
  const blob = await res.blob()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = fallbackName; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

// Large files go through the resumable endpoint in 8 MB chunks: the direct
// endpoint buffers the whole file in backend memory and stalls on big videos.
export async function uploadFile(file: File, folderId: string | null, onProgress: (pct: number) => void) {
  if (file.size > 8 * 1024 * 1024) {
    const init = await api<{ sessionId: string; provider: string }>('/uploads/resumable/init', {
      method: 'POST',
      json: { fileName: file.name, mimeType: file.type || 'application/octet-stream', sizeBytes: String(file.size), folderId },
    })
    if (init.provider === 'google_drive') {
      const CHUNK = 8 * 1024 * 1024
      for (let start = 0; start < file.size; start += CHUNK) {
        const end = Math.min(start + CHUNK, file.size)
        let lastError: unknown
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            await api(`/uploads/resumable/chunk/${init.sessionId}`, {
              method: 'PUT',
              headers: { 'Content-Range': `bytes ${start}-${end - 1}/${file.size}` },
              body: file.slice(start, end),
            })
            lastError = undefined
            break
          } catch (e) { lastError = e }
        }
        if (lastError) throw lastError
        onProgress(Math.round((end / file.size) * 100))
      }
      return
    }
  }
  return uploadDirect(file, folderId, onProgress)
}

function uploadDirect(file: File, folderId: string | null, onProgress: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const form = new FormData()
    // Backend membaca field metadata sebelum field file, jadi urutan ini wajib.
    form.append('sizeBytes', String(file.size))
    form.append('fileName', file.name)
    form.append('mimeType', file.type || 'application/octet-stream')
    if (folderId) form.append('folderId', folderId)
    form.append('file', file)
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${API}/uploads`)
    xhr.setRequestHeader('Authorization', `Bearer ${store.access}`)
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100))
    xhr.onload = () => {
      if (xhr.status < 300) return resolve()
      let msg = 'Upload failed.'
      try { msg = JSON.parse(xhr.responseText).message ?? msg } catch { /* ignore */ }
      reject(new Error(msg))
    }
    xhr.onerror = () => reject(new Error('Could not connect to the server.'))
    xhr.send(form)
  })
}

export function formatBytes(value: string | number | null | undefined) {
  const n = Number(value ?? 0)
  if (!n) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1)
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}
export const formatDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
