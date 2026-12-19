import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, session, type User } from '../api'
import { LogoMark } from '../App'

type Props = { onLogin: (u: User) => void }

function AuthLayout({ title, lead, children }: { title: string; lead: string; children: React.ReactNode }) {
  return (
    <div className="auth">
      <section className="auth-hero">
        <span className="brand"><LogoMark />UniDrive</span>
        <div style={{ display: 'grid', gap: 24 }}>
          <h1>All your storage, in one place.</h1>
          <p>{lead}</p>
        </div>
        <span className="small" style={{ opacity: .85 }}>Google Drive and S3 pooled into one file space.</span>
      </section>
      <section className="auth-form"><div style={{ display: 'grid', gap: 24, width: 'min(100%, 400px)' }}><h2>{title}</h2>{children}</div></section>
    </div>
  )
}

function useAuthForm(path: string, onLogin: Props['onLogin']) {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const nav = useNavigate()
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError('')
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    try {
      const r = await api<{ accessToken: string; refreshToken: string; user: User }>(path, { method: 'POST', json: f })
      session.set(r.accessToken, r.refreshToken); onLogin(r.user); nav('/')
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return { error, busy, submit }
}

async function googleLogin(setError: (m: string) => void) {
  try { window.location.href = (await api<{ url: string }>('/auth/google/url')).url }
  catch (e) { setError((e as Error).message) }
}

export function Login({ onLogin }: Props) {
  const { error, busy, submit } = useAuthForm('/auth/login', onLogin)
  const [gErr, setGErr] = useState('')
  const [open, setOpen] = useState(false)
  useEffect(() => { api<{ open: boolean }>('/auth/registration').then((r) => setOpen(r.open)).catch(() => undefined) }, [])
  return (
    <AuthLayout title="Sign in to UniDrive" lead="Upload once, store it on whichever account still has room.">
      <form onSubmit={submit} style={{ display: 'grid', gap: 20 }}>
        {(error || gErr) && <div className="alert" role="alert">{error || gErr}</div>}
        <div className="field"><label htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="email" /></div>
        <div className="field"><label htmlFor="password">Password</label><input id="password" name="password" type="password" required autoComplete="current-password" /></div>
        <button className="btn" disabled={busy}>{busy ? 'Working…' : 'Sign in'}</button>
      </form>
      <div className="divider">or</div>
      <button className="btn ghost" onClick={() => googleLogin(setGErr)}>Continue with Google</button>
      {open && <p className="muted small">No account yet? <Link to="/register">Create one</Link></p>}
    </AuthLayout>
  )
}

export function Register({ onLogin }: Props) {
  const { error, busy, submit } = useAuthForm('/auth/register', onLogin)
  const [closed, setClosed] = useState(false)
  useEffect(() => { api<{ open: boolean }>('/auth/registration').then((r) => setClosed(!r.open)).catch(() => undefined) }, [])
  return (
    <AuthLayout title="Create account" lead="The first account on this instance becomes the admin.">
      {closed ? <div className="alert">Registration is closed on this server. <Link to="/login">Back to sign in</Link></div> : (
        <form onSubmit={submit} style={{ display: 'grid', gap: 20 }}>
          {error && <div className="alert" role="alert">{error}</div>}
          <div className="field"><label htmlFor="name">Name</label><input id="name" name="name" type="text" required minLength={2} autoComplete="name" /></div>
          <div className="field"><label htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="email" /></div>
          <div className="field"><label htmlFor="password">Password (at least 8 characters)</label><input id="password" name="password" type="password" required minLength={8} autoComplete="new-password" /></div>
          <button className="btn" disabled={busy}>{busy ? 'Working…' : 'Create account'}</button>
        </form>
      )}
      <p className="muted small">Already have an account? <Link to="/login">Sign in</Link></p>
    </AuthLayout>
  )
}
