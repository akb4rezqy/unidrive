import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { api, download, formatBytes } from '../api'
import { useAuth } from '../App'

type AdminUser = { id: string; name: string; email: string; role: string; storageQuotaBytes: string | null; usedBytes: string }
type Settings = { registrationOpen: boolean | null; registrationQuota: number | null; sharedPool: boolean; users: AdminUser[] }
type GConf = { exists: boolean; clientId?: string; redirectUri?: string; hasSecret?: boolean; defaultRedirectUri: string }

export default function Admin() {
  const { user } = useAuth()
  const [s, setS] = useState<Settings | null>(null); const [g, setG] = useState<GConf | null>(null); const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    try { const [a, c] = await Promise.all([api<Settings>('/system/admin-settings'), api<GConf>('/system/google-config')]); setS(a); setG(c) }
    catch (e) { setMsg((e as Error).message) }
  }, [])
  useEffect(() => { if (user.role === 'admin') load() }, [load, user.role])
  if (user.role !== 'admin') return <Navigate to="/" replace />

  const put = async (body: object, ok: string) => { try { await api('/system/admin-settings', { method: 'PUT', json: body }); setMsg(ok); load() } catch (e) { setMsg((e as Error).message) } }
  const saveQuota = async (u: AdminUser, v: string) => {
    const quotaGb = v.trim() === '' ? null : Number(v)
    if (quotaGb !== null && !(quotaGb > 0)) return setMsg('Quota must be a number greater than 0 (GB).')
    try { await api(`/system/users/${u.id}/quota`, { method: 'PATCH', json: { quotaGb } }); setMsg(`Quota for ${u.email} saved.`); load() } catch (e) { setMsg((e as Error).message) }
  }
  const saveGoogle = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    try { await api('/system/google-config', { method: 'POST', json: { clientId: f.clientId, clientSecret: f.clientSecret || undefined, redirectUri: f.redirectUri || undefined } }); setMsg('Google configuration saved.'); load() }
    catch (err) { setMsg((err as Error).message) }
  }
  const restore = async (file: File | undefined) => {
    if (!file) return
    if (!window.confirm('Restore the database from this file? All current data will be replaced and the server will restart.')) return
    const form = new FormData(); form.append('file', file)
    try { await api('/system/restore', { method: 'POST', body: form }); setMsg('Database restored. The server will restart in a few seconds.') } catch (e) { setMsg((e as Error).message) }
  }

  return (
    <main className="page">
      <div style={{ display: 'grid', gap: 8 }}><h2>Admin</h2><p className="muted">Settings for this whole UniDrive instance. Visible to admins only.</p></div>
      {msg && <div className="alert ok" role="status">{msg}</div>}

      {s && <section className="cards">
        <div className="card">
          <h3>Registration</h3>
          <label className="row-actions"><input type="checkbox" checked={s.registrationOpen ?? true} onChange={(e) => put({ registrationOpen: e.target.checked }, 'Registration setting saved.')} /> Allow new accounts</label>
          <form className="field" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get('quota')).trim(); put({ registrationQuota: v ? Number(v) : null }, 'Account limit saved.') }}>
            <label htmlFor="q">Max user accounts</label>
            <div className="row-actions"><input id="q" name="quota" type="text" inputMode="numeric" defaultValue={s.registrationQuota ?? ''} placeholder="No limit" style={{ width: 160 }} /><button className="btn ghost sm">Save</button></div>
          </form>
        </div>
        <div className="card">
          <h3>Shared pool</h3>
          <label className="row-actions"><input type="checkbox" checked={s.sharedPool} onChange={(e) => put({ sharedPool: e.target.checked }, 'Shared pool updated.')} /> Users store files in the admin’s accounts</label>
          <p className="small muted">Files stay owned by and visible only to the uploader. Only the storage space is shared.</p>
        </div>
        <div className="card">
          <h3>Database backup</h3>
          <div className="row-actions">
            <button className="btn ghost sm" onClick={() => download('/system/backup', 'unidrive-backup.db').catch((e) => setMsg(e.message))}>Download backup</button>
            <label className="btn ghost sm" style={{ cursor: 'pointer' }}>Restore from file<input type="file" hidden onChange={(e) => restore(e.target.files?.[0])} /></label>
          </div>
        </div>
      </section>}

      {g && <form className="card" onSubmit={saveGoogle} style={{ maxWidth: 640 }}>
        <h3>Google OAuth</h3>
        <div className="field"><label htmlFor="cid">Client ID</label><input id="cid" name="clientId" type="text" required defaultValue={g.clientId ?? ''} /></div>
        <div className="field"><label htmlFor="cs">Client secret{g.hasSecret ? ' (leave blank to keep the current one)' : ''}</label><input id="cs" name="clientSecret" type="password" required={!g.hasSecret} autoComplete="off" /></div>
        <div className="field"><label htmlFor="ru">Redirect URI</label><input id="ru" name="redirectUri" type="text" defaultValue={g.redirectUri ?? g.defaultRedirectUri} /></div>
        <button className="btn sm" style={{ justifySelf: 'start' }}>Save configuration</button>
      </form>}

      {s && <section style={{ display: 'grid', gap: 12 }}>
        <h3>Users and quotas</h3>
        <div className="list">
          {s.users.map((u) => (
            <div className="item item-row" key={u.id}>
              <span className="name" style={{ cursor: 'default' }}>{u.name}<span className="muted small"> · {u.email}</span></span>
              <span className="muted small">{u.role === 'admin' ? 'Admin' : 'User'}</span>
              <span className="muted small">{formatBytes(u.usedBytes)} used</span>
              <form className="row-actions" onSubmit={(e) => { e.preventDefault(); saveQuota(u, String(new FormData(e.currentTarget).get('gb'))) }}>
                <input name="gb" type="text" inputMode="decimal" aria-label={`Quota for ${u.email} in GB`} placeholder="No limit" defaultValue={u.storageQuotaBytes ? (Number(u.storageQuotaBytes) / 1024 ** 3).toString() : ''} style={{ width: 100, height: 34, padding: '4px 10px' }} />
                <span className="muted small">GB</span><button className="btn ghost sm">Save</button>
              </form>
            </div>
          ))}
        </div>
      </section>}
    </main>
  )
}
