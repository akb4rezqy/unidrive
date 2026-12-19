import { useCallback, useEffect, useState } from 'react'
import Dialog from '../Dialog'
import { api, formatBytes, formatDate, type FileItem } from '../api'

export default function Trash() {
  const [files, setFiles] = useState<FileItem[]>([]); const [sel, setSel] = useState<Set<string>>(new Set()); const [msg, setMsg] = useState(''); const [confirming, setConfirming] = useState(false)
  const load = useCallback(() => api<{ files: FileItem[] }>('/files/trash').then((r) => { setFiles(r.files); setSel(new Set()) }).catch((e) => setMsg(e.message)), [])
  useEffect(() => { load() }, [load])
  const ids = sel.size ? [...sel] : files.map((f) => f.id)
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const restore = async () => {
    try { const r = await api<{ restored: number; failed: unknown[] }>('/files/batch/restore', { method: 'POST', json: { fileIds: ids } }); setMsg(`${r.restored} file(s) restored.`); load() } catch (e) { setMsg((e as Error).message) }
  }
  const purge = async () => {
    setConfirming(false)
    try { const r = await api<{ deleted: number }>('/files/batch/permanent', { method: 'DELETE', json: { fileIds: ids } }); setMsg(`${r.deleted} file(s) permanently deleted.`); load() } catch (e) { setMsg((e as Error).message) }
  }
  return (
    <main className="page">
      <div className="head">
        <div style={{ display: 'grid', gap: 8 }}><h2>Trash</h2><p className="muted">Deleted files stay on the storage account until you delete them permanently.</p></div>
        <div className="row-actions">
          <button className="btn ghost sm" disabled={!files.length} onClick={restore}>{sel.size ? 'Restore selected' : 'Restore all'}</button>
          <button className="btn ghost sm danger" disabled={!files.length} onClick={() => setConfirming(true)}>{sel.size ? 'Delete selected permanently' : 'Empty trash'}</button>
        </div>
      </div>
      {msg && <div className="alert ok" role="status">{msg}</div>}
      <div className="list">
        {files.map((f) => (
          <div className={`item trash-item${sel.has(f.id) ? ' selected' : ''}`} key={f.id}>
            <span className="check always"><input type="checkbox" checked={sel.has(f.id)} onChange={() => toggle(f.id)} aria-label={`Select ${f.name}`} /></span>
            <span className="main">
              <span className="name" style={{ cursor: 'default' }} title={f.name}>{f.name}</span>
              <span className="submeta">{formatBytes(f.sizeBytes)} · Deleted {f.deletedAt ? formatDate(f.deletedAt) : ''}</span>
            </span>
            <span className="meta">{formatBytes(f.sizeBytes)}</span>
            <span className="meta">Deleted {f.deletedAt ? formatDate(f.deletedAt) : ''}</span>
          </div>
        ))}
        {files.length === 0 && <div className="empty"><h3>Trash is empty</h3><p className="muted">Files you delete will appear here.</p></div>}
      </div>
      {confirming && (
        <Dialog title="Delete permanently?" onClose={() => setConfirming(false)}>
          <p className="muted">Permanently delete {ids.length} file(s)? This cannot be undone.</p>
          <div className="dialog-actions">
            <button className="btn ghost sm" onClick={() => setConfirming(false)}>Cancel</button>
            <button className="btn danger-solid sm" autoFocus onClick={purge}>Delete permanently</button>
          </div>
        </Dialog>
      )}
    </main>
  )
}
