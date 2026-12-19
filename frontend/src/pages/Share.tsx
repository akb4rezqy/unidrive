import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, formatBytes, formatDate } from '../api'
import Dialog from '../Dialog'

type Target = { id: string; name: string; type: 'file' | 'folder'; mimeType?: string; sizeBytes?: string }
type Invite = { id: string; email: string; role: 'viewer' | 'editor'; status: string; targetType: string; target: Target | null; createdAt: string; user: { name: string } | null }
type Link = { id: string; url: string | null; createdAt: string; expiresAt: string | null; file: { id: string; name: string; sizeBytes: string } }

const roleLabel = { viewer: 'Viewer', editor: 'Editor' }
const statusLabel: Record<string, string> = { pending: 'Pending sign-up', accepted: 'Active', revoked: 'Revoked' }

export function InviteDialog({ target, onClose, onDone }: { target: { type: 'file' | 'folder'; id: string; name: string }; onClose: () => void; onDone: (m: string) => void }) {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const [users, setUsers] = useState<{ id: string; name: string; email: string }[] | null>(null)
  useEffect(() => { api<{ users: { id: string; name: string; email: string }[] }>('/invites/users').then((r) => setUsers(r.users)).catch(() => setUsers([])) }, [])
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError('')
    const f = Object.fromEntries(new FormData(e.currentTarget)) as { email: string; role: string }
    try { await api('/invites', { method: 'POST', json: { ...f, targetType: target.type, targetId: target.id } }); onDone(`“${target.name}” shared with ${f.email}.`); onClose() }
    catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return (
    <Dialog title={`Share “${target.name}”`} onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'grid', gap: 16 }}>
        {error && <div className="alert" role="alert">{error}</div>}
        <div className="field"><label htmlFor="inv-email">Recipient</label>
          {users === null
            ? <select id="inv-email" disabled><option>Loading users…</option></select>
            : users.length
              ? <select id="inv-email" name="email" required autoFocus>{users.map((u) => <option key={u.id} value={u.email}>{u.name} ({u.email})</option>)}</select>
              : <p className="muted small">No other registered users yet. Ask them to create an account first.</p>}
        </div>
        <div className="field"><label htmlFor="inv-role">Access</label>
          <select id="inv-role" name="role" defaultValue="viewer"><option value="viewer">Viewer</option><option value="editor">Editor</option></select></div>
        <p className="muted small">{target.type === 'folder' ? 'The recipient also sees everything inside, including subfolders.' : 'The recipient sees this file in their All files.'}</p>
        <button className="btn" disabled={busy || !users?.length}>{busy ? 'Sending…' : 'Share'}</button>
      </form>
    </Dialog>
  )
}

export default function Share() {
  const [sent, setSent] = useState<Invite[]>([]); const [received, setReceived] = useState<Invite[]>([]); const [links, setLinks] = useState<Link[]>([]); const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    try {
      const [i, l] = await Promise.all([api<{ sent: Invite[]; received: Invite[] }>('/invites'), api<{ shares: Link[] }>('/files/shared-links')])
      setSent(i.sent); setReceived(i.received); setLinks(l.shares)
    } catch (e) { setMsg((e as Error).message) }
  }, [])
  useEffect(() => { load() }, [load])

  const revoke = async (i: Invite) => {
    if (!window.confirm(`Revoke ${i.email}’s access to “${i.target?.name ?? 'this item'}”?`)) return
    try { await api(`/invites/${i.id}`, { method: 'DELETE' }); load() } catch (e) { setMsg((e as Error).message) }
  }
  const disable = async (l: Link) => {
    if (!window.confirm(`Disable the public link for “${l.file.name}”?`)) return
    try { await api(`/files/${l.file.id}/share`, { method: 'DELETE' }); load() } catch (e) { setMsg((e as Error).message) }
  }
  const copy = async (url: string) => { await navigator.clipboard.writeText(url).catch(() => undefined); setMsg('Link copied.') }

  return (
    <main className="page">
      <div style={{ display: 'grid', gap: 8 }}><h2>Shared</h2><p className="muted">Manage who can open your files and folders. To share something new, use the Files page.</p></div>
      {msg && <div className="alert ok" role="status">{msg}</div>}

      <section style={{ display: 'grid', gap: 12 }}>
        <h3>Public links</h3>
        <div className="list">
          {links.map((l) => (
            <div className="item item-row" key={l.id}>
              <span className="name" style={{ cursor: 'default' }}>{l.file.name}</span>
              <span className="muted small">{formatBytes(l.file.sizeBytes)}</span>
              <span className="muted small">{l.expiresAt ? `Until ${formatDate(l.expiresAt)}` : 'No expiry'}</span>
              <span className="acts">{l.url && <button className="btn ghost sm" onClick={() => copy(l.url!)}>Copy link</button>}<button className="btn ghost sm danger" onClick={() => disable(l)}>Disable</button></span>
            </div>
          ))}
          {links.length === 0 && <div className="empty"><p className="muted">No public links yet. Use Link on a file to create one.</p></div>}
        </div>
      </section>

      <section style={{ display: 'grid', gap: 12 }}>
        <h3>Shared by me</h3>
        <div className="list">
          {sent.map((i) => (
            <div className="item item-row" key={i.id}>
              <span className="name" style={{ cursor: 'default' }}>{i.target?.name ?? 'Deleted item'}<span className="muted small"> · {i.targetType === 'folder' ? 'Folder' : 'File'}</span></span>
              <span className="small">{i.user?.name ? `${i.user.name} (${i.email})` : i.email}</span>
              <span className="muted small">{roleLabel[i.role]}</span>
              <span className="muted small">{statusLabel[i.status] ?? i.status}</span>
              <span className="acts"><button className="btn ghost sm danger" onClick={() => revoke(i)}>Revoke access</button></span>
            </div>
          ))}
          {sent.length === 0 && <div className="empty"><p className="muted">You have not shared anything with other users yet.</p></div>}
        </div>
      </section>

      <section style={{ display: 'grid', gap: 12 }}>
        <h3>Shared with me</h3>
        <div className="list">
          {received.map((i) => (
            <div className="item item-row" key={i.id}>
              <span className="name" style={{ cursor: 'default' }}>{i.target?.name ?? 'Item unavailable'}<span className="muted small"> · {i.targetType === 'folder' ? 'Folder' : 'File'}</span></span>
              <span className="muted small">{roleLabel[i.role]}</span>
              <span className="muted small">{formatDate(i.createdAt)}</span>
            </div>
          ))}
          {received.length === 0 && <div className="empty"><p className="muted">Nothing has been shared with you yet. Shared items appear in Files.</p></div>}
        </div>
      </section>
    </main>
  )
}
