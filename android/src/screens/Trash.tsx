import { useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'
import { api, formatBytes, formatDate, type FileItem } from '../api'
import { useBack, useData } from '../hooks'
import { fail, say } from '../store'
import { Busy, Button, Confirm, Empty, Header, Icon, Row, Tile, kindOf, useTheme } from '../ui'

export default function Trash({ onBack }: { onBack: () => void }) {
  const { c } = useTheme()
  const { data, error, load } = useData(() => api<{ files: FileItem[] }>('/files/trash').then((r) => r.files))
  const [sel, setSel] = useState<Set<string>>(new Set()); const [asking, setAsking] = useState(false); const [pulling, setPulling] = useState(false); const [busy, setBusy] = useState(false)
  useBack(() => { if (!sel.size) return false; setSel(new Set()); return true }, sel.size > 0)
  // Only files that are on screen: "all" never touches something the person has not seen.
  const ids = (data ?? []).map((f) => f.id).filter((id) => !sel.size || sel.has(id))
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n })
  const act = async (work: () => Promise<string>) => { setBusy(true); try { say(await work()); setSel(new Set()); await load() } catch (e) { fail(e) } finally { setBusy(false) } }
  const files = (n: number) => (n === 1 ? '1 file' : `${n} files`)
  return (
    <>
      <Header title="Trash" onBack={onBack} />
      {!data ? (error ? <Empty title="Could not load" text={error}><Button look="ghost" label="Try again" onPress={load} /></Empty> : <Busy />) : <>
        <FlatList data={data} extraData={sel} keyExtractor={(f) => f.id} refreshControl={<RefreshControl refreshing={pulling} colors={[c.link]} progressBackgroundColor={c.surface} onRefresh={async () => { setPulling(true); await load(); setPulling(false) }} />}
          ListEmptyComponent={<Empty title="Trash is empty" text="Files you delete appear here. They take up space until you delete them permanently." />}
          renderItem={({ item: f }) => <Row title={f.name} sub={`${formatBytes(f.sizeBytes)}${f.deletedAt ? ` · Deleted ${formatDate(f.deletedAt)}` : ''}`} selected={sel.has(f.id)} onPress={() => toggle(f.id)}
            left={sel.has(f.id) ? <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}><Icon name="check" size={16} color="#fff" width={2.6} /></View> : <Tile kind={kindOf(f.mimeType)} />} />} />
        {data.length > 0 && <View style={{ flexDirection: 'row', gap: 10, padding: 12, borderTopWidth: 1, borderTopColor: c.border }}>
          <Button style={{ flex: 1 }} look="ghost" disabled={busy} label={sel.size ? `Restore ${sel.size}` : 'Restore all'} onPress={() => act(async () => `${files((await api('/files/batch/restore', { method: 'POST', json: { fileIds: ids } })).restored)} restored.`)} />
          <Button style={{ flex: 1 }} look="danger" disabled={busy} label={sel.size ? `Delete ${sel.size}` : 'Empty trash'} onPress={() => setAsking(true)} />
        </View>}
      </>}
      {asking && <Confirm onClose={() => setAsking(false)} ask={{ title: 'Delete permanently?', yes: 'Delete permanently', text: `${files(ids.length)} will be deleted for good. This cannot be undone.`, run: () => act(async () => `${files((await api('/files/batch/permanent', { method: 'DELETE', json: { fileIds: ids } })).deleted)} deleted permanently.`) }} />}
    </>
  )
}
