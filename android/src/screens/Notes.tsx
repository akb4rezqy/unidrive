import { useEffect, useRef, useState } from 'react'
import { FlatList, KeyboardAvoidingView, RefreshControl, TextInput, View } from 'react-native'
import { api, formatDate } from '../api'
import { useBack, useData } from '../hooks'
import { fail } from '../store'
import { Busy, Button, Confirm, Empty, Header, IconButton, Row, Text, useTheme } from '../ui'

type Note = { id: string; title: string; body: string; updatedAt: string }

export default function Notes() {
  const { c } = useTheme()
  const { data, setData, error, load } = useData(() => api<{ notes: Note[] }>('/notes').then((r) => r.notes))
  const [open, setOpen] = useState<Note | null>(null); const [pulling, setPulling] = useState(false)
  const create = async () => { try { const { note } = await api<{ note: Note }>('/notes', { method: 'POST', json: { title: '', body: '' } }); setData((n) => [note, ...(n ?? [])]); setOpen(note) } catch (e) { fail(e) } }
  if (open) return <Editor key={open.id} note={open} onClose={() => setOpen(null)} onSaved={(note) => setData((n) => [note, ...(n ?? []).filter((x) => x.id !== note.id)])} onDeleted={() => { setData((n) => (n ?? []).filter((x) => x.id !== open.id)); setOpen(null) }} />
  return (
    <>
      <Header title="Notes" right={<IconButton icon="plus" label="New note" onPress={create} />} />
      {!data ? (error ? <Empty title="Could not load" text={error}><Button look="ghost" label="Try again" onPress={load} /></Empty> : <Busy />) : (
        <FlatList data={data} keyExtractor={(n) => n.id} refreshControl={<RefreshControl refreshing={pulling} colors={[c.link]} progressBackgroundColor={c.surface} onRefresh={async () => { setPulling(true); await load(); setPulling(false) }} />}
          ListEmptyComponent={<Empty title="No notes yet" text="Notes are saved on your server."><Button label="New note" icon="plus" onPress={create} /></Empty>}
          renderItem={({ item }) => <Row title={item.title.trim() || 'Untitled'} sub={`${formatDate(item.updatedAt)} · ${item.body.trim().split('\n')[0] || 'Empty note'}`} onPress={() => setOpen(item)} />} />
      )}
    </>
  )
}

function Editor({ note, onClose, onSaved, onDeleted }: { note: Note; onClose: () => void; onSaved: (n: Note) => void; onDeleted: () => void }) {
  const { c } = useTheme()
  const [title, setTitle] = useState(note.title); const [body, setBody] = useState(note.body)
  const [state, setState] = useState(''); const [asking, setAsking] = useState(false)
  const saved = useRef({ title: note.title, body: note.body })
  const latest = useRef({ title, body }); latest.current = { title, body }
  const saving = useRef<Promise<boolean> | null>(null); const deleted = useRef(false)
  const dirty = () => !deleted.current && (latest.current.title !== saved.current.title || latest.current.body !== saved.current.body)

  /** One save at a time, so an older text can never arrive after a newer one. */
  const save = async (): Promise<boolean> => {
    if (saving.current) await saving.current
    if (!dirty()) return true
    const text = latest.current
    saving.current = (async () => {
      try {
        setState('Saving…')
        const r = await api<{ note: Note }>(`/notes/${note.id}`, { method: 'PATCH', json: text })
        saved.current = text; onSaved(r.note); setState('Saved')
        return true
      } catch (e) { setState('Not saved'); fail(e); return false } finally { saving.current = null }
    })()
    return saving.current
  }
  useEffect(() => { if (!dirty()) return; setState(''); const t = setTimeout(save, 700); return () => clearTimeout(t) }, [title, body]) // eslint-disable-line
  useEffect(() => () => { if (dirty()) save() }, []) // eslint-disable-line
  // A note that could not be saved stays open, so nothing typed is lost.
  const leave = async () => { if (await save()) onClose() }
  useBack(() => { leave(); return true })
  const remove = async () => { try { await saving.current; await api(`/notes/${note.id}`, { method: 'DELETE' }); deleted.current = true; onDeleted() } catch (e) { fail(e) } }
  return (
    <>
      <Header title="Note" onBack={leave} right={<><Text look="small" muted>{state}</Text><IconButton icon="trash" label="Delete note" onPress={() => setAsking(true)} /></>} />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={{ flex: 1, paddingHorizontal: 16 }}>
          <TextInput accessibilityLabel="Title" placeholder="Title" placeholderTextColor={c.muted} cursorColor={c.link} value={title} onChangeText={setTitle} style={{ fontSize: 20, fontWeight: '600', color: c.text, paddingVertical: 14, paddingHorizontal: 0 }} />
          <TextInput accessibilityLabel="Note" placeholder="Write your note…" placeholderTextColor={c.muted} cursorColor={c.link} value={body} onChangeText={setBody} multiline textAlignVertical="top" style={{ flex: 1, fontSize: 16, lineHeight: 24, color: c.text, paddingHorizontal: 0, paddingBottom: 16 }} />
        </View>
      </KeyboardAvoidingView>
      {asking && <Confirm ask={{ title: 'Delete this note?', text: 'This note will be permanently deleted.', yes: 'Delete', run: remove }} onClose={() => setAsking(false)} />}
    </>
  )
}
