import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { API, api, formatBytes, session, type User } from '../api'
import { LogoMark } from '../App'

export function GoogleAuth({ onLogin }: { onLogin: (u: User) => void }) {
  const [sp] = useSearchParams(); const nav = useNavigate(); const token = sp.get('token')
  const [error, setError] = useState(token ? '' : sp.get('reason') === 'registration_disabled' ? 'Registration is closed on this server.' : 'Google sign-in failed. Try again.')
  useEffect(() => {
    if (!token) return
    api<{ accessToken: string; refreshToken: string; user: User }>('/auth/google/exchange', { method: 'POST', json: { token } })
      .then((r) => { session.set(r.accessToken, r.refreshToken); onLogin(r.user); nav('/', { replace: true }) })
      .catch((e) => setError(e.message))
  }, [token])
  return <div className="pub"><div className="card">{error ? <><h3>Could not sign in</h3><p className="muted">{error}</p><Link className="btn" to="/login">Back to sign in</Link></> : <p>Finishing Google sign-in…</p>}</div></div>
}

export function GoogleConnected() {
  const [sp] = useSearchParams(); const ok = sp.get('status') === 'success'
  return (
    <main className="page"><div className="card" style={{ maxWidth: 520 }}>
      <h3>{ok ? 'Google Drive connected' : 'Google Drive connection failed'}</h3>
      <p className="muted">{ok ? 'Space on this account is now part of your storage.' : 'Check the Google OAuth configuration on the server, then try again.'}</p>
      <Link className="btn" style={{ justifySelf: 'start' }} to="/storage">View storage</Link>
    </div></main>
  )
}

type Shared = { name: string; mimeType: string; sizeBytes: string }
export function PublicFile() {
  const { token } = useParams(); const [file, setFile] = useState<Shared | null>(null); const [error, setError] = useState('')
  useEffect(() => {
    fetch(`${API}/public/files/${token}`).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.message); setFile(d.file) }).catch((e) => setError(e.message))
  }, [token])
  const base = `${API}/public/files/${token}`
  return (
    <div className="pub"><div className="card">
      <span className="brand" style={{ color: 'var(--text)' }}><LogoMark />UniDrive</span>
      {error ? <><h3>File not found</h3><p className="muted">This link has been disabled or has expired.</p></> : file && <>
        <h3 style={{ wordBreak: 'break-word' }}>{file.name}</h3>
        <p className="muted small">{formatBytes(file.sizeBytes)} · {file.mimeType}</p>
        {file.mimeType.startsWith('image/') && <img src={`${base}/preview`} alt={file.name} />}
        {file.mimeType.startsWith('video/') && <video src={`${base}/preview`} controls />}
        <div className="row-actions">
          <a className="btn" href={`${base}/download`}>Download file</a>
          {(file.mimeType === 'application/pdf') && <a className="btn ghost" href={`${base}/preview`} target="_blank" rel="noreferrer">Open preview</a>}
        </div>
      </>}
    </div></div>
  )
}
