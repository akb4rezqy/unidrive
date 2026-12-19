import { useCallback, useEffect, useRef, useState } from 'react'
import Dialog from '../Dialog'
import { api, formatDate } from '../api'

type Note = { id: string; title: string; body: string; createdAt: string; updatedAt: string }

export default function Notes() {
  const [notes, setNotes] = useState<Note[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [msg, setMsg] = useState('')
  const [savedAt, setSavedAt] = useState('')
  const [confirming, setConfirming] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  const load = useCallback(async () => {
    try {
      const r = await api<{ notes: Note[] }>('/notes')
      setNotes(r.notes)
      return r.notes
    } catch (e) { setMsg((e as Error).message); return [] }
  }, [])

  useEffect(() => { load() }, [load])

  const open = (note: Note) => { setActiveId(note.id); setTitle(note.title); setBody(note.body); setSavedAt('') }

  const create = async () => {
    try {
      const r = await api<{ note: Note }>('/notes', { method: 'POST', json: { title: '', body: '' } })
      setNotes((n) => [r.note, ...n]); open(r.note)
    } catch (e) { setMsg((e as Error).message) }
  }

  const save = useCallback(async (id: string, t: string, b: string) => {
    try {
      const r = await api<{ note: Note }>(`/notes/${id}`, { method: 'PATCH', json: { title: t, body: b } })
      setNotes((n) => [r.note, ...n.filter((x) => x.id !== id)])
      setSavedAt(`Saved ${formatDate(r.note.updatedAt)}`)
    } catch (e) { setMsg((e as Error).message) }
  }, [])

  const edit = (t: string, b: string) => {
    setTitle(t); setBody(b)
    if (!activeId) return
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => save(activeId, t, b), 700)
  }

  const remove = async () => {
    if (!activeId) return
    setConfirming(false)
    try {
      await api(`/notes/${activeId}`, { method: 'DELETE' })
      setNotes((n) => n.filter((x) => x.id !== activeId))
      setActiveId(null); setTitle(''); setBody('')
    } catch (e) { setMsg((e as Error).message) }
  }

  return (
    <main className="page">
      <div className="head">
        <div style={{ display: 'grid', gap: 8 }}><h2>Notes</h2><p className="muted">Your notes, saved on this server and synced to your account.</p></div>
        <div className="row-actions"><button className="btn sm" onClick={create}>New note</button></div>
      </div>
      {msg && <div className="alert" role="alert">{msg}</div>}
      <div className="notes-layout">
        <div className="list notes-list">
          {notes.length === 0 && <div className="empty">No notes yet. Create your first one.</div>}
          {notes.map((n) => (
            <button key={n.id} className={`item note-item${n.id === activeId ? ' selected' : ''}`} onClick={() => open(n)}>
              <span className="note-item-title">{n.title.trim() || 'Untitled'}</span>
              <span className="muted note-item-meta">{formatDate(n.updatedAt)}</span>
              <span className="muted note-item-preview">{n.body.trim().split('\n')[0] || 'Empty note'}</span>
            </button>
          ))}
        </div>
        <div className="card notes-editor">
          {activeId ? (
            <>
              <input className="note-title" value={title} placeholder="Title" onChange={(e) => edit(e.target.value, body)} />
              <textarea className="note-body" value={body} placeholder="Write your note..." onChange={(e) => edit(title, e.target.value)} />
              <div className="row-actions" style={{ justifyContent: 'space-between' }}>
                <span className="muted">{savedAt}</span>
                <button className="btn ghost sm danger" onClick={() => setConfirming(true)}>Delete note</button>
              </div>
            </>
          ) : (
            <div className="empty">Pick a note on the left, or create a new one.</div>
          )}
        </div>
      </div>
      {confirming && (
        <Dialog title="Delete this note?" onClose={() => setConfirming(false)}>
          <p className="muted">This note will be permanently deleted.</p>
          <div className="dialog-actions">
            <button className="btn ghost sm" onClick={() => setConfirming(false)}>Cancel</button>
            <button className="btn danger-solid sm" autoFocus onClick={remove}>Delete</button>
          </div>
        </Dialog>
      )}
    </main>
  )
}
