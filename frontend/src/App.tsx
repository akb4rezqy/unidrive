import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom'
import { api, session, type User } from './api'
import { Login, Register } from './pages/Auth'
import Files from './pages/Files'
import Trash from './pages/Trash'
import Notes from './pages/Notes'
import Chat from './pages/Chat'
import Storage from './pages/Storage'
import Share from './pages/Share'
import Settings from './pages/Settings'
import Admin from './pages/Admin'
import { GoogleAuth, GoogleConnected, PublicFile } from './pages/Misc'

type Ctx = { user: User; logout: () => Promise<void> }
const AuthCtx = createContext<Ctx>(null as unknown as Ctx)
export const useAuth = () => useContext(AuthCtx)

export function LogoMark() {
  return (
    <i>
      <svg width="19" height="19" viewBox="0 0 32 32" aria-hidden="true">
        <path d="M6 4h5.5v13.2a4.5 4.5 0 0 0 9 0V4H26v13.2a10 10 0 0 1-20 0z" fill="currentColor" />
        <rect x="13.2" y="4" width="5.6" height="3.2" fill="currentColor" opacity=".45" />
      </svg>
    </i>
  )
}

const navIcon = (d: string) => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
)
const NAV = [
  { to: '/', label: 'Files', end: true, icon: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' },
  { to: '/shared', label: 'Shared', icon: 'M8 12a3 3 0 1 0 0-.01M16 5.5a3 3 0 1 0 0-.01M16 18.5a3 3 0 1 0 0-.01M10.7 10.8l2.6-3.6M10.7 13.2l2.6 3.6' },
  { to: '/notes', label: 'Notes', icon: 'M6 3h9l5 5v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v6h6M9 13h6M9 17h6' },
  { to: '/chat', label: 'Chat', icon: 'M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z' },
  { to: '/trash', label: 'Trash', icon: 'M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7' },
  { to: '/storage', label: 'Storage', icon: 'M12 3c4.97 0 9 1.34 9 3s-4.03 3-9 3-9-1.34-9-3 4.03-3 9-3zM3 6v12c0 1.66 4.03 3 9 3s9-1.34 9-3V6M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3' },
  { to: '/settings', label: 'Settings', icon: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' },
  { to: '/admin', label: 'Admin', adminOnly: true, icon: 'M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z' },
]

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem('ud_theme')
    return saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches
  })
  const toggle = () => {
    const next = !dark
    setDark(next)
    localStorage.setItem('ud_theme', next ? 'dark' : 'light')
    document.documentElement.dataset.theme = next ? 'dark' : 'light'
  }
  const icon = dark
    ? 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'
    : 'M20 13.5A8.5 8.5 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5z'
  return (
    <button className="theme-btn" onClick={toggle} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}>
      {navIcon(icon)}{compact ? (dark ? 'Light' : 'Dark') : (dark ? 'Light mode' : 'Dark mode')}
    </button>
  )
}

function Shell({ user, onLogout, children }: { user: User; onLogout: () => Promise<void>; children: ReactNode }) {
  const links = NAV.filter((item) => !item.adminOnly || user.role === 'admin')
  return (
    <AuthCtx.Provider value={{ user, logout: onLogout }}>
      <div className="shell">
        <aside className="sidebar">
          <span className="brand"><LogoMark />UniDrive</span>
          <nav className="side-links" aria-label="Main">
            {links.map((item) => <NavLink key={item.to} to={item.to} end={item.end}>{navIcon(item.icon)}{item.label}</NavLink>)}
          </nav>
          <div className="side-foot">
            <span className="who" title={user.email}>{user.email}</span>
            <button className="btn ghost sm" onClick={onLogout}>Sign out</button>
          </div>
        </aside>
        <div className="content">{children}</div>
        <nav className="bottomnav" aria-label="Main">
          {links.map((item) => <NavLink key={item.to} to={item.to} end={item.end}>{navIcon(item.icon)}{item.label}</NavLink>)}
        </nav>
      </div>
    </AuthCtx.Provider>
  )
}

export default function App() {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)
  const nav = useNavigate()

  useEffect(() => {
    const drop = () => setUser(null)
    window.addEventListener('ud-logout', drop)
    if (!session.access) setReady(true)
    else api<{ user: User }>('/auth/me').then((r) => setUser(r.user)).catch(() => undefined).finally(() => setReady(true))
    return () => window.removeEventListener('ud-logout', drop)
  }, [])

  const logout = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => undefined); session.clear(); setUser(null); nav('/login') }
  if (!ready) return null

  return (
    <Routes>
      <Route path="/public/files/:token" element={<PublicFile />} />
      <Route path="/google-auth" element={<GoogleAuth onLogin={setUser} />} />
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login onLogin={setUser} />} />
      <Route path="/register" element={user ? <Navigate to="/" replace /> : <Register onLogin={setUser} />} />
      {user ? (
        <>
          <Route path="/" element={<Shell user={user} onLogout={logout}><Files /></Shell>} />
          <Route path="/shared" element={<Shell user={user} onLogout={logout}><Share /></Shell>} />
          <Route path="/settings" element={<Shell user={user} onLogout={logout}><Settings /></Shell>} />
          <Route path="/admin" element={<Shell user={user} onLogout={logout}><Admin /></Shell>} />
          <Route path="/notes" element={<Shell user={user} onLogout={logout}><Notes /></Shell>} />
          <Route path="/chat" element={<Shell user={user} onLogout={logout}><Chat /></Shell>} />
          <Route path="/trash" element={<Shell user={user} onLogout={logout}><Trash /></Shell>} />
          <Route path="/storage" element={<Shell user={user} onLogout={logout}><Storage /></Shell>} />
          <Route path="/google-connected" element={<Shell user={user} onLogout={logout}><GoogleConnected /></Shell>} />
        </>
      ) : null}
      <Route path="*" element={<Navigate to={user ? '/' : '/login'} replace />} />
    </Routes>
  )
}
