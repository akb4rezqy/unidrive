import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, formatDate } from '../api'
import Dialog from '../Dialog'
import { ThemeToggle } from '../App'

type Key = { id: string; name: string; keyPrefix: string; status: string; lastUsedAt: string | null; expiresAt: string | null; createdAt: string }
type Log = { id: string; action: string; entityType: string; metadata: unknown; createdAt: string }

const actionLabel: Record<string, string> = {
  CREATE_FOLDER: 'Created folder', UPDATE_FOLDER: 'Updated folder', DELETE_FOLDER: 'Deleted folder',
  UPDATE_FILE: 'Updated file', MOVE_FILES: 'Moved files', TRASH_FILE: 'Moved file to trash',
  RESTORE_FILE: 'Restored file', PERMANENT_DELETE_FILE: 'Permanently deleted file', UPLOAD_FILE: 'Uploaded file', DELETE_FOLDER_: 'Deleted folder',
}
function detail(m: unknown) {
  try { const o = typeof m === 'string' ? JSON.parse(m) : m; return (o as { name?: string } | null)?.name ?? '' } catch { return '' }
}

export default function Settings() {
  const [keys, setKeys] = useState<Key[]>([]); const [logs, setLogs] = useState<Log[]>([]); const [msg, setMsg] = useState(''); const [secret, setSecret] = useState('')
  const load = useCallback(async () => {
    try {
      const [k, l] = await Promise.all([api<{ apiKeys: Key[] }>('/api-keys'), api<{ logs: Log[] }>('/audit-logs')])
      setKeys(k.apiKeys); setLogs(l.logs)
    } catch (e) { setMsg((e as Error).message) }
  }, [])
  useEffect(() => { load() }, [load])

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form); const exp = f.get('expiresAt') as string
    try {
      const r = await api<{ secret: string }>('/api-keys', { method: 'POST', json: { name: f.get('name'), expiresAt: exp ? new Date(exp).toISOString() : null } })
      setSecret(r.secret); form.reset(); load()
    } catch (err) { setMsg((err as Error).message) }
  }
  const revoke = async (k: Key) => {
    if (!window.confirm(`Revoke API key “${k.name}”? Apps using it will stop working immediately.`)) return
    try { await api(`/api-keys/${k.id}`, { method: 'DELETE' }); load() } catch (e) { setMsg((e as Error).message) }
  }

  return (
    <main className="page">
      <div style={{ display: 'grid', gap: 8 }}><h2>Settings</h2><p className="muted">API keys for uploading from other apps, and your account activity.</p></div>
      {msg && <div className="alert ok" role="status">{msg}</div>}

      <section style={{ display: 'grid', gap: 12 }}>
        <h3>Appearance</h3>
        <div className="card" style={{ maxWidth: 420 }}>
          <ThemeToggle />
        </div>
      </section>

      <section style={{ display: 'grid', gap: 12 }}>
        <h3>API key</h3>
        <form onSubmit={create} className="row-actions" style={{ alignItems: 'end' }}>
          <div className="field" style={{ width: 260 }}><label htmlFor="k-name">Key name</label><input id="k-name" name="name" type="text" required maxLength={191} placeholder="Backup script" /></div>
          <div className="field" style={{ width: 200 }}><label htmlFor="k-exp">Expires (optional)</label><input id="k-exp" name="expiresAt" type="date" style={{ height: 44, padding: '8px 16px', border: '1px solid var(--border)', borderRadius: 4, font: 'inherit', background: 'var(--bg)', color: 'var(--text)' }} /></div>
          <button className="btn sm" style={{ height: 44 }}>Create API key</button>
        </form>
        <div className="list">
          {keys.map((k) => (
            <div className="item item-row" key={k.id}>
              <span className="name" style={{ cursor: 'default' }}>{k.name}</span>
              <code className="small" style={{ fontFamily: 'var(--mono)' }}>{k.keyPrefix}…</code>
              <span className="muted small">{k.lastUsedAt ? `Used ${formatDate(k.lastUsedAt)}` : 'Never used'}</span>
              <span className="muted small">{k.status === 'revoked' ? 'Revoked' : k.expiresAt ? `Until ${formatDate(k.expiresAt)}` : 'Active'}</span>
              <span className="acts">{k.status !== 'revoked' && <button className="btn ghost sm danger" onClick={() => revoke(k)}>Revoke</button>}</span>
            </div>
          ))}
          {keys.length === 0 && <div className="empty"><p className="muted">No API keys yet.</p></div>}
        </div>
        <p className="muted small">Send multipart uploads to <code style={{ fontFamily: 'var(--mono)' }}>POST /api/v1/uploads</code> with the API key header. Scope: files:upload.</p>
      </section>

      <section style={{ display: 'grid', gap: 12 }}>
        <h3>Activity</h3>
        <div className="list">
          {logs.map((l) => (
            <div className="item item-row" key={l.id}>
              <span className="name" style={{ cursor: 'default' }}>{actionLabel[l.action] ?? l.action}</span>
              <span className="muted small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{detail(l.metadata)}</span>
              <span className="muted small">{new Date(l.createdAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</span>
            </div>
          ))}
          {logs.length === 0 && <div className="empty"><p className="muted">No activity yet. Your last 100 actions show up here.</p></div>}
        </div>
      </section>

      {secret && (
        <Dialog title="Save your API key now" onClose={() => setSecret('')}>
          <p className="muted">This key is shown only once. After you close this dialog, you cannot see it again.</p>
          <code style={{ fontFamily: 'var(--mono)', wordBreak: 'break-all', background: 'var(--surface)', padding: 12, borderRadius: 4, fontSize: 13 }}>{secret}</code>
          <button className="btn" onClick={async () => { await navigator.clipboard.writeText(secret).catch(() => undefined); setMsg('API key copied.'); setSecret('') }}>Copy and close</button>
        </Dialog>
      )}
    </main>
  )
}
