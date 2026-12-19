import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, formatBytes } from '../api'
import Dialog from '../Dialog'

type Account = { id: string; provider: string; email: string; totalBytes: string | null; usedBytes: string; availableBytes: string | null }
type Summary = { totalBytes: string; usedBytes: string; availableBytes: string; accounts: Account[] }
type Policy = { mode: 'most_available' | 'round_robin' | 'priority' }

const modes: Record<Policy['mode'], string> = { most_available: 'Most free space', round_robin: 'Round robin', priority: 'Priority order' }

export default function Storage() {
  const [s, setS] = useState<Summary | null>(null); const [mode, setMode] = useState<Policy['mode']>('most_available'); const [msg, setMsg] = useState('')
  const [s3Open, setS3Open] = useState(false); const [s3Err, setS3Err] = useState(''); const [s3Busy, setS3Busy] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const load = useCallback(async () => {
    try {
      const [sum, pol] = await Promise.all([api<Summary>('/storage/summary'), api<{ policy: Policy }>('/storage/routing-policy')])
      setS(sum); setMode(pol.policy.mode)
    } catch (e) { setMsg((e as Error).message) }
  }, [])
  useEffect(() => { load() }, [load])

  const connect = async () => { try { window.location.href = (await api<{ url: string }>('/connected-accounts/google/connect-url')).url } catch (e) { setMsg((e as Error).message) } }
  // Sync imports whatever is in the app folder on Drive right now:
  // files moved there by hand, renames, and deletions done in Drive.
  const syncDrive = async () => {
    setSyncing(true)
    try {
      const r = await api<{ results: { created: number; updated: number; deleted: number; foldersCreated: number; foldersUpdated: number; foldersDeleted: number }[]; errors: { accountId: string; message: string }[] }>('/files/sync-google', { method: 'POST', json: {} })
      const sum = (k: 'created' | 'updated' | 'deleted' | 'foldersCreated' | 'foldersUpdated' | 'foldersDeleted') => r.results.reduce((n, x) => n + x[k], 0)
      const added = sum('created') + sum('foldersCreated'); const changed = sum('updated') + sum('foldersUpdated'); const removed = sum('deleted') + sum('foldersDeleted')
      setMsg(`Sync done: ${added} added, ${changed} updated, ${removed} removed.${r.errors.length ? ` ${r.errors.length} account(s) failed: ${r.errors[0].message}` : ''}`)
      load()
    } catch (e) { setMsg((e as Error).message) } finally { setSyncing(false) }
  }
  const disconnect = async (a: Account) => {
    if (!window.confirm(`Disconnect ${a.email}? Files on this account will no longer appear in UniDrive.`)) return
    try { await api(`/connected-accounts/${a.id}`, { method: 'DELETE' }); load() } catch (e) { setMsg((e as Error).message) }
  }
  const setPolicy = async (m: Policy['mode']) => {
    setMode(m)
    try { await api('/storage/routing-policy', { method: 'PATCH', json: { mode: m } }); setMsg('Upload rule saved.') } catch (e) { setMsg((e as Error).message) }
  }
  const addS3 = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setS3Busy(true); setS3Err('')
    const f = new FormData(e.currentTarget)
    const gb = String(f.get('quotaGb') ?? '').trim()
    try {
      await api('/connected-accounts/s3', { method: 'POST', json: {
        name: f.get('name'), bucket: f.get('bucket'), region: f.get('region'), endpoint: f.get('endpoint') || '',
        accessKeyId: f.get('accessKeyId'), secretAccessKey: f.get('secretAccessKey'),
        forcePathStyle: f.get('forcePathStyle') === 'on', quotaBytes: gb ? String(Math.round(Number(gb) * 1024 ** 3)) : null,
      } })
      setS3Open(false); setMsg('S3 bucket connected.'); load()
    } catch (err) { setS3Err((err as Error).message) } finally { setS3Busy(false) }
  }
  const pct = (used: string, total: string | null) => (total && Number(total) ? Math.min(100, (Number(used) / Number(total)) * 100) : 0)

  return (
    <main className="page">
      <div className="head">
        <div style={{ display: 'grid', gap: 8 }}>
          <h2>Storage</h2>
          {s && <p className="muted">{formatBytes(s.usedBytes)} used of {formatBytes(s.totalBytes)} · {formatBytes(s.availableBytes)} free</p>}
        </div>
        <div className="row-actions">{s?.accounts.some((a) => a.provider === 'google_drive' && a.email !== 'Shared pool') && <button className="btn ghost sm" onClick={syncDrive} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync Drive'}</button>}<button className="btn ghost sm" onClick={() => setS3Open(true)}>Connect S3 bucket</button><button className="btn sm" onClick={connect}>Connect Google Drive</button></div>
      </div>
      {msg && <div className="alert ok" role="status">{msg}</div>}
      {s && <div className="bar" role="progressbar" aria-valuenow={Math.round(pct(s.usedBytes, s.totalBytes))} aria-valuemin={0} aria-valuemax={100}><div style={{ width: `${pct(s.usedBytes, s.totalBytes)}%` }} /></div>}

      <div className="cards">
        {s?.accounts.map((a) => (
          <div className="card" key={a.id}>
            <div><h3>{a.email}</h3><span className="muted small">{a.provider === 's3' ? 'S3 bucket' : 'Google Drive'}</span></div>
            <div className="bar"><div style={{ width: `${pct(a.usedBytes, a.totalBytes)}%` }} /></div>
            <p className="small muted">{formatBytes(a.usedBytes)} used{a.totalBytes ? ` of ${formatBytes(a.totalBytes)}` : ' (unlimited)'}</p>
            {a.email !== 'Shared pool' && <button className="btn ghost sm danger" style={{ justifySelf: 'start' }} onClick={() => disconnect(a)}>Disconnect</button>}
          </div>
        ))}
        {s && s.accounts.length === 0 && <div className="card"><h3>No accounts connected</h3><p className="muted">Connect Google Drive to start uploading.</p></div>}
      </div>

      <div className="card" style={{ maxWidth: 480, boxShadow: 'none' }}>
        <div className="field"><label htmlFor="mode">Choose upload destination account</label>
          <select id="mode" value={mode} onChange={(e) => setPolicy(e.target.value as Policy['mode'])}>
            {Object.entries(modes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
        <p className="small muted">Applies to new files in the root. Files inside a folder follow that folder’s account.</p>
      </div>
      {s3Open && (
        <Dialog title="Connect S3 bucket" onClose={() => setS3Open(false)}>
          <form onSubmit={addS3} style={{ display: 'grid', gap: 14 }}>
            {s3Err && <div className="alert" role="alert">{s3Err}</div>}
            <div className="field"><label htmlFor="s-name">Account name</label><input id="s-name" name="name" type="text" required placeholder="Backup Wasabi" /></div>
            <div className="field"><label htmlFor="s-bucket">Bucket</label><input id="s-bucket" name="bucket" type="text" required /></div>
            <div className="field"><label htmlFor="s-region">Region</label><input id="s-region" name="region" type="text" required placeholder="ap-southeast-1" /></div>
            <div className="field"><label htmlFor="s-ep">Endpoint (leave blank for AWS S3)</label><input id="s-ep" name="endpoint" type="text" placeholder="https://s3.example.com" /></div>
            <div className="field"><label htmlFor="s-ak">Access key ID</label><input id="s-ak" name="accessKeyId" type="text" required autoComplete="off" /></div>
            <div className="field"><label htmlFor="s-sk">Secret access key</label><input id="s-sk" name="secretAccessKey" type="password" required autoComplete="off" /></div>
            <div className="field"><label htmlFor="s-q">Space limit (GB, optional)</label><input id="s-q" name="quotaGb" type="text" inputMode="decimal" placeholder="No limit" /></div>
            <label className="row-actions small"><input type="checkbox" name="forcePathStyle" /> Use path-style (common for MinIO and custom endpoints)</label>
            <button className="btn" disabled={s3Busy}>{s3Busy ? 'Testing connection…' : 'Connect bucket'}</button>
          </form>
        </Dialog>
      )}
    </main>
  )
}
