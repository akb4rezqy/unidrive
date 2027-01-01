import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { api, type Folder } from './api'
import { useData } from './hooks'
import { fail } from './store'
import { Busy, Button, Buttons, List, Notice, Prompt, Row, Sheet, Text, Tile } from './ui'

/** Folder names from the top down, so two folders with the same name can be told apart. */
export function pathOf(folders: Folder[], id: string | null) {
  const path: Folder[] = []
  let cur = folders.find((f) => f.id === id)
  while (cur && !path.includes(cur)) { const parent: string | null = cur.parentId; path.unshift(cur); cur = folders.find((f) => f.id === parent) }
  return path
}

export function FolderPicker({ title, text, onPick, onClose }: { title: string; text: string; onPick: (id: string | null, name: string) => void; onClose: () => void }) {
  const { data, error, load } = useData(() => api<{ folders: Folder[] }>('/folders?all=1').then((r) => r.folders.filter((f) => !f.shared)))
  const [naming, setNaming] = useState(false)
  const rows = useMemo(() => (data ?? []).map((f) => ({ id: f.id, name: pathOf(data!, f.id).map((x) => x.name).join(' / ') })).sort((a, b) => a.name.localeCompare(b.name)), [data])
  const create = async (name: string) => {
    try { await api('/folders', { method: 'POST', json: { name, parentId: null } }); await load() } catch (e) { fail(e) }
  }
  if (naming) return <Prompt title="New folder" label="Folder name" yes="Create" onDone={create} onClose={() => setNaming(false)} />
  return (
    <Sheet title={title} onClose={onClose}>
      <Text muted>{text}</Text>
      {error ? <Notice bad text={error} /> : !data ? <Busy /> : (
        <List>
          <Row left={<Tile kind="folder" />} title="All files" sub="Not in a folder" onPress={() => onPick(null, 'All files')} />
          {rows.map((f) => <Row key={f.id} left={<Tile kind="folder" />} title={f.name} onPress={() => onPick(f.id, f.name)} />)}
        </List>
      )}
      <View><Buttons><Button look="ghost" icon="folderPlus" label="New folder" onPress={() => setNaming(true)} /><Button look="ghost" label="Cancel" onPress={onClose} /></Buttons></View>
    </Sheet>
  )
}
