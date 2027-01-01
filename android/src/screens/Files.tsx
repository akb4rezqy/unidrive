import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FlatList, Image, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { api, formatBytes, formatDate, formatTime, type FileItem, type Folder } from '../api'
import { DATES, NO_FILTER, SIZES, TYPES, isFiltered, matches, within, type Filter } from '../filter'
import { FolderPicker, pathOf } from '../folders'
import { useBack } from '../hooks'
import Native from '../native/NativeUniDrive'
import { fail, say, session, transfers, updateSession } from '../store'
import { Bar, Busy, Button, Buttons, Choices, Confirm, Empty, Header, Icon, IconButton, Menu, Notice, Prompt, Row, Sheet, Text, Tile, kindOf, useTheme, type Action, type Question } from '../ui'
import { InviteSheet, type Target } from './Shared'

type Job = { id: string; status: 'queued' | 'running' | 'completed' | 'failed'; phase: string; totalFiles: number; extractedFiles: number; totalBytes: string; extractedBytes: string; folderName: string | null; error: string | null }
type Entry = { folder: Folder; file?: undefined } | { file: FileItem; folder?: undefined } | { folder?: undefined; file?: undefined }
type Open =
  | { kind: 'folderMenu'; folder: Folder } | { kind: 'fileMenu'; file: FileItem } | { kind: 'newFolder' } | { kind: 'filter' }
  | { kind: 'rename'; path: 'files' | 'folders'; id: string; name: string } | { kind: 'ask'; ask: Question }
  | { kind: 'details'; title: string; rows: [string, string][] } | { kind: 'invite'; target: Target }
  | { kind: 'toFolder'; files: FileItem[] } | { kind: 'toAccount'; files: FileItem[] } | { kind: 'extract'; file: FileItem }

const nameIn = (options: readonly (readonly [string, string])[], key: string) => options.find(([k]) => k === key)![1]
const count = (n: number) => (n === 1 ? '1 file' : `${n} files`)

export default function Files({ active }: { active: boolean }) {
  const { c } = useTheme()
  const [folderId, setFolderId] = useState<string | null>(null)
  const [searching, setSearching] = useState(false); const [typed, setTyped] = useState(''); const [q, setQ] = useState('')
  const [folders, setFolders] = useState<Folder[]>([]); const [loaded, setLoaded] = useState<FileItem[] | null>(null); const [error, setError] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set()); const [pulling, setPulling] = useState(false)
  const [filter, setFilter] = useState<Filter>(NO_FILTER); const filtered = isFiltered(filter)
  const files = useMemo(() => (loaded && filtered ? loaded.filter((f) => matches(f, filter)) : loaded), [loaded, filter, filtered])
  const [open, setOpen] = useState<Open | null>(null)
  const close = () => setOpen(null)
  const turn = useRef(0)

  const load = async () => {
    const mine = ++turn.current
    try {
      // A filter also looks in the folders inside this one, so it needs every file.
      const path = q ? `/files?q=${encodeURIComponent(q)}` : folderId && !filtered ? `/files?folderId=${folderId}` : '/files'
      const [a, b] = await Promise.all([api<{ folders: Folder[] }>('/folders?all=1'), api<{ files: FileItem[] }>(path)])
      if (mine !== turn.current) return
      // The server returns every file when no folder is named, so the top level is picked out here.
      const shown = q ? b.files : filtered ? within(b.files, a.folders, folderId) : folderId ? b.files : b.files.filter((f) => !f.folderId)
      setFolders(a.folders); setLoaded(shown); setError('')
      setSel((s) => new Set(shown.filter((f) => s.has(f.id)).map((f) => f.id)))
    } catch (e) { if (mine === turn.current) setError((e as Error).message) }
  }
  useEffect(() => { setLoaded(null); load() }, [folderId, q, filtered]) // eslint-disable-line
  useEffect(() => setSel(new Set()), [folderId, q, filter])
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 350); return () => clearTimeout(t) }, [typed])
  const shownBefore = useRef(active)
  useEffect(() => { if (active && !shownBefore.current) load(); shownBefore.current = active }, [active]) // eslint-disable-line
  // A finished upload shows up without pulling the list down.
  const uploaded = transfers.use().filter((t) => t.upload && t.state === 'done').length
  const before = useRef(uploaded)
  useEffect(() => { if (uploaded > before.current) load(); before.current = uploaded }, [uploaded]) // eslint-disable-line

  const crumbs = useMemo(() => pathOf(folders, folderId), [folders, folderId])
  const stopSearch = () => { setSearching(false); setTyped(''); setQ('') }
  const go = (id: string | null) => { setFilter(NO_FILTER); setFolderId(id) }
  const up = () => go(crumbs.length > 1 ? crumbs[crumbs.length - 2].id : null)
  useBack(() => {
    if (sel.size) { setSel(new Set()); return true }
    if (searching) { stopSearch(); return true }
    if (filtered) { setFilter(NO_FILTER); return true }
    if (folderId) { up(); return true }
    return false
  }, active)

  const shownFolders = useMemo(() => {
    if (q || filtered) return []
    const ids = new Set(folders.map((f) => f.id))
    return folders.filter((f) => (folderId ? f.parentId === folderId : !f.parentId || !ids.has(f.parentId)))
  }, [folders, folderId, q, filtered])
  const pinned = folderId || q || filtered ? [] : folders.filter((f) => f.pinnedAt && !f.shared).sort((a, b) => String(a.pinnedAt).localeCompare(String(b.pinnedAt))).slice(0, 4)
  const grid = session.use()?.layout === 'grid'
  const { width } = useWindowDimensions()
  const columns = grid ? Math.max(2, Math.floor(width / 170)) : 1
  // Empty places after the last folder let the files start on a new line of the grid.
  const gap = files?.length ? (columns - (shownFolders.length % columns)) % columns : 0
  const entries: Entry[] = files ? [...shownFolders.map((folder) => ({ folder })), ...Array.from({ length: gap }, () => ({})), ...files.map((file) => ({ file }))] : []
  const chosen = (files ?? []).filter((f) => sel.has(f.id))

  const act = async (work: () => Promise<unknown>, done?: string) => { try { await work(); if (done) say(done); await load() } catch (e) { fail(e) } }
  const toggle = (f: FileItem) => { if (!f.shared) setSel((s) => { const n = new Set(s); if (!n.delete(f.id)) n.add(f.id); return n }) }
  const press = (f: FileItem) => (sel.size ? toggle(f) : Native.preview(f.id, f.name, f.mimeType))
  const upload = async () => { try { const n = await Native.pickAndUpload(folderId); if (n) say(`Uploading ${count(n)}.`) } catch (e) { fail(e) } }
  const download = (f: FileItem) => { Native.download(`/files/${f.id}/download`, f.name, null); say(`Downloading “${f.name}”.`) }
  const zip = () => { Native.download('/files/batch-download', 'unidrive-download.zip', JSON.stringify({ fileIds: [...sel] })); setSel(new Set()); say('Downloading a ZIP file.') }
  const trash = (ids: string[]) => setOpen({ kind: 'ask', ask: { title: 'Move to trash?', yes: 'Move to trash', text: ids.length === 1 ? 'You can restore this file from Trash.' : `You can restore these ${ids.length} files from Trash.`, run: () => act(() => api('/files/batch', { method: 'DELETE', json: { fileIds: ids } }), `${count(ids.length)} moved to trash.`) } })
  const link = (f: FileItem) => act(async () => { Native.copy((await api<{ url: string }>(`/files/${f.id}/share`, { method: 'POST' })).url) }, 'Public link copied. Anyone with it can open the file.')

  const fileDetails = (f: FileItem) => setOpen({
    kind: 'details', title: f.name, rows: [
      ['Type', f.mimeType], ['Size', formatBytes(f.sizeBytes)], ['Uploaded', formatTime(f.createdAt)],
      ['Folder', pathOf(folders, f.folderId).map((x) => x.name).join(' / ') || 'All files'],
      ['Stored on', f.connectedAccount ? `${f.connectedAccount.email} (${f.connectedAccount.provider === 's3' ? 'S3' : 'Google Drive'})` : '—'],
      ['Access', f.shared ? 'Shared with you (read-only)' : 'Owned by you'],
    ],
  })
  const folderDetails = async (f: Folder) => {
    let contents = '—'
    try {
      const r = await api<{ files: FileItem[] }>(`/files?folderId=${f.id}`)
      const inside = folders.filter((x) => x.parentId === f.id).length
      contents = `${count(r.files.length)}, ${formatBytes(r.files.reduce((sum, x) => sum + Number(x.sizeBytes), 0))}${inside ? `, ${inside} ${inside === 1 ? 'folder' : 'folders'}` : ''}`
    } catch { /* the rest is still useful */ }
    setOpen({ kind: 'details', title: f.name, rows: [
      ['Type', 'Folder'], ['Directly inside', contents], ['Last modified', formatTime(f.updatedAt)],
      ['Location', pathOf(folders, f.parentId).map((x) => x.name).join(' / ') || 'All files'], ['Access', f.shared ? 'Shared with you (read-only)' : 'Owned by you'],
    ] })
  }
  const folderActions = (f: Folder): Action[] => [
    { label: 'Open', icon: 'files', run: () => go(f.id) },
    { label: 'Details', icon: 'info', run: () => folderDetails(f) },
    ...(f.shared ? [] : [
      { label: f.pinnedAt ? 'Unpin' : 'Pin', icon: 'pin', run: () => act(() => api(`/folders/${f.id}/pin`, { method: 'PATCH' })) },
      { label: 'Invite', icon: 'invite', run: () => setOpen({ kind: 'invite', target: { type: 'folder', id: f.id, name: f.name } }) },
      { label: 'Rename', icon: 'rename', run: () => setOpen({ kind: 'rename', path: 'folders', id: f.id, name: f.name }) },
      { label: 'Move to trash', icon: 'trash', danger: true, run: () => setOpen({ kind: 'ask', ask: { title: 'Move to trash?', yes: 'Move to trash', text: `“${f.name}” and everything in it will be moved to trash.`, run: () => act(() => api(`/folders/${f.id}`, { method: 'DELETE' })) } }) },
    ] satisfies Action[]),
  ]
  const fileActions = (f: FileItem): Action[] => [
    { label: 'Download', icon: 'download', run: () => download(f) },
    { label: 'Details', icon: 'info', run: () => fileDetails(f) },
    ...(f.shared ? [] : [
      ...(/\.(zip|tar|tar\.gz|tgz)$/i.test(f.name) ? [{ label: 'Extract archive', icon: 'extract', run: () => setOpen({ kind: 'extract', file: f }) } satisfies Action] : []),
      { label: 'Copy public link', icon: 'link', run: () => link(f) },
      { label: 'Invite', icon: 'invite', run: () => setOpen({ kind: 'invite', target: { type: 'file', id: f.id, name: f.name } }) },
      { label: 'Rename', icon: 'rename', run: () => setOpen({ kind: 'rename', path: 'files', id: f.id, name: f.name }) },
      { label: 'Move to folder', icon: 'files', run: () => setOpen({ kind: 'toFolder', files: [f] }) },
      { label: 'Move to account', icon: 'move', run: () => setOpen({ kind: 'toAccount', files: [f] }) },
      { label: 'Move to trash', icon: 'trash', danger: true, run: () => trash([f.id]) },
    ] satisfies Action[]),
  ]

  const filterButton = <IconButton icon="filter" label="Filter files" color={filtered ? c.link : undefined} onPress={() => setOpen({ kind: 'filter' })} />
  const where = (f: FileItem) => ((q || filtered) && f.folderId ? pathOf(folders, f.folderId).map((x) => x.name).join(' / ') : '')

  return (
    <View style={{ flex: 1 }}>
      {searching ? <SearchBar value={typed} onChange={setTyped} onClose={stopSearch}>{filterButton}</SearchBar> : (
        <Header title={crumbs.at(-1)?.name ?? 'Files'} onBack={folderId ? up : undefined} right={<>
          <IconButton icon="search" label="Search files" onPress={() => setSearching(true)} />
          {filterButton}
          <IconButton icon={grid ? 'list' : 'grid'} label={grid ? 'Show as list' : 'Show as grid'} onPress={() => updateSession({ layout: grid ? null : 'grid' })} />
          <IconButton icon="folderPlus" label="New folder" onPress={() => setOpen({ kind: 'newFolder' })} />
        </>} />
      )}
      {crumbs.length > 1 && !q && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 10, alignItems: 'center' }}>
          {[{ id: null, name: 'All files' }, ...crumbs.slice(0, -1)].map((f) => (
            <Pressable key={f.id ?? 'top'} accessibilityRole="button" onPress={() => go(f.id)} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 6, gap: 6 }}>
              <Text look="small" color={c.link}>{f.name}</Text><Icon name="next" size={14} color={c.muted} />
            </Pressable>
          ))}
        </ScrollView>
      )}
      {filtered && (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 6, borderBottomWidth: 1, borderBottomColor: c.border, backgroundColor: c.surface }}>
          <View style={{ flex: 1, paddingVertical: 8 }}>
            <Text look="small" style={{ fontWeight: '500' }}>{[filter.type !== 'any' && nameIn(TYPES, filter.type), filter.date !== 'any' && nameIn(DATES, filter.date), filter.size !== 'any' && nameIn(SIZES, filter.size)].filter(Boolean).join(' · ')}</Text>
            {files && <Text look="small" muted>{`${count(files.length)}${q ? '' : folderId ? ' here and in the folders inside' : ' in all folders'}`}</Text>}
          </View>
          <IconButton icon="close" label="Clear filter" color={c.muted} onPress={() => setFilter(NO_FILTER)} />
        </View>
      )}
      {error && !files ? <Empty title="Files could not be loaded" text={error}><Button look="ghost" label="Try again" onPress={load} /></Empty> : !files ? <Busy /> : (
        <FlatList key={columns} numColumns={columns} columnWrapperStyle={columns > 1 ? { paddingHorizontal: 10 } : undefined} data={entries} keyExtractor={(e, i) => (e.folder ? `d${e.folder.id}` : e.file ? `f${e.file.id}` : `e${i}`)} keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 96 }} extraData={sel}
          refreshControl={<RefreshControl refreshing={pulling} colors={[c.link]} progressBackgroundColor={c.surface} onRefresh={async () => { setPulling(true); await load(); setPulling(false) }} />}
          ListHeaderComponent={<>
            {!!error && <View style={{ padding: 12 }}><Notice bad text={error} /></View>}
            {pinned.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ padding: 16, paddingBottom: 12, gap: 10 }}>
                {pinned.map((f) => (
                  <Pressable key={f.id} accessibilityRole="button" accessibilityLabel={`Pinned folder ${f.name}`} onPress={() => go(f.id)} android_ripple={{ color: c.hover }}
                    style={{ width: 150, padding: 14, gap: 6, borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface }}>
                    <Tile kind="folder" /><Text look="strong" numberOfLines={1}>{f.name}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
          </>}
          ListEmptyComponent={<Empty title={q || filtered ? 'No matching files' : folderId ? 'This folder is empty' : 'No files yet'} text={filtered ? 'Change or clear the filter.' : q ? 'Try a different search.' : 'Press Upload to add files from this phone.'} />}
          renderItem={({ item: { folder, file } }) => grid ? (
            <View style={{ width: `${100 / columns}%`, padding: 6 }}>
              {folder ? <FolderCell folder={folder} onPress={sel.size ? undefined : () => go(folder.id)} onMenu={() => setOpen({ kind: 'folderMenu', folder })} />
                : file && <FileCell file={file} where={where(file)} selected={sel.has(file.id)} onPress={() => press(file)} onLongPress={() => toggle(file)} onMenu={sel.size ? undefined : () => setOpen({ kind: 'fileMenu', file })} />}
            </View>
          ) : folder ? (
            <Row left={<Slot><Tile kind="folder" /></Slot>} title={folder.name} sub={`${folder.shared ? 'Shared with you' : 'Folder'} · ${formatDate(folder.updatedAt)}`}
              onPress={sel.size ? undefined : () => go(folder.id)} right={<IconButton icon="dots" label={`Actions for folder ${folder.name}`} color={c.muted} onPress={() => setOpen({ kind: 'folderMenu', folder })} />} />
          ) : file ? (
            <Row left={<Slot>{sel.has(file.id) ? <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}><Icon name="check" size={16} color="#fff" width={2.6} /></View> : <Picture file={file} icon={26} style={{ width: 40, height: 40, borderRadius: 5 }} />}</Slot>}
              title={file.name} sub={`${formatBytes(file.sizeBytes)} · ${formatDate(file.createdAt)}${file.shared ? ' · Shared with you' : ''}${where(file) ? ` · ${where(file)}` : ''}`} selected={sel.has(file.id)}
              onLongPress={() => toggle(file)} onPress={() => press(file)}
              right={!sel.size && <IconButton icon="dots" label={`Actions for ${file.name}`} color={c.muted} onPress={() => setOpen({ kind: 'fileMenu', file })} />} />
          ) : null} />
      )}
      {sel.size > 0 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 4, minHeight: 56, borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.surface }}>
          <Text look="strong" style={{ flex: 1 }}>{sel.size} selected</Text>
          <IconButton icon="download" label="Download as ZIP" onPress={zip} />
          <IconButton icon="files" label="Move to folder" onPress={() => setOpen({ kind: 'toFolder', files: chosen })} />
          <IconButton icon="move" label="Move to account" onPress={() => setOpen({ kind: 'toAccount', files: chosen })} />
          <IconButton icon="trash" label="Move to trash" color={c.error} onPress={() => trash([...sel])} />
          <IconButton icon="close" label="Clear selection" onPress={() => setSel(new Set())} />
        </View>
      ) : !searching && (
        <View style={{ position: 'absolute', right: 16, bottom: 16, borderRadius: 8, elevation: 4, backgroundColor: c.primary }}><Button icon="upload" label="Upload" onPress={upload} style={{ minHeight: 52, paddingHorizontal: 20, borderRadius: 8 }} /></View>
      )}

      {open?.kind === 'folderMenu' && <Menu title={open.folder.name} actions={folderActions(open.folder)} onClose={close} />}
      {open?.kind === 'fileMenu' && <Menu title={open.file.name} actions={fileActions(open.file)} onClose={close} />}
      {open?.kind === 'filter' && (
        <Sheet title="Filter files" onClose={close}>
          <Choices label="Type" value={filter.type} options={TYPES} onChange={(type) => setFilter({ ...filter, type })} />
          <Choices label="Uploaded" value={filter.date} options={DATES} onChange={(date) => setFilter({ ...filter, date })} />
          <Choices label="Size" value={filter.size} options={SIZES} onChange={(size) => setFilter({ ...filter, size })} />
          <Buttons>{filtered && <Button look="ghost" label="Clear" onPress={() => { setFilter(NO_FILTER); close() }} />}<Button label="Show files" onPress={close} /></Buttons>
        </Sheet>
      )}
      {open?.kind === 'newFolder' && <Prompt title="New folder" label="Folder name" yes="Create" onClose={close} onDone={(name) => act(() => api('/folders', { method: 'POST', json: { name, parentId: folderId } }))} />}
      {open?.kind === 'rename' && <Prompt title="Rename" label="New name" initial={open.name} yes="Rename" onClose={close} onDone={(name) => { if (name !== open.name) act(() => api(`/${open.path}/${open.id}`, { method: 'PATCH', json: { name } })) }} />}
      {open?.kind === 'ask' && <Confirm ask={open.ask} onClose={close} />}
      {open?.kind === 'details' && (
        <Sheet title={open.title} onClose={close}>
          {open.rows.map(([k, v]) => <View key={k}><Text look="small" muted>{k}</Text><Text selectable>{v}</Text></View>)}
          <Buttons><Button label="Done" onPress={close} /></Buttons>
        </Sheet>
      )}
      {open?.kind === 'invite' && <InviteSheet target={open.target} onClose={close} />}
      {open?.kind === 'toFolder' && <FolderPicker title="Move to folder" text={open.files.length === 1 ? `Where should “${open.files[0].name}” go?` : `Where should these ${open.files.length} files go?`} onClose={close}
        onPick={(id, name) => { close(); setSel(new Set()); act(() => api('/files/batch', { method: 'PATCH', json: { fileIds: open.files.map((f) => f.id), folderId: id } }), `${count(open.files.length)} moved to ${name}.`) }} />}
      {open?.kind === 'toAccount' && <AccountSheet files={open.files} onClose={close} onDone={() => { close(); setSel(new Set()); load() }} />}
      {open?.kind === 'extract' && <ExtractSheet file={open.file} onClose={close} onDone={() => { close(); load() }} />}
    </View>
  )
}

const Slot = ({ children }: { children: ReactNode }) => <View style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>{children}</View>

/** Pictures already found, so that scrolling back does not blink. */
const found = new Map<string, string>()

/** A small version of a photo or video, or the icon of its kind. */
function Picture({ file, icon, style }: { file: FileItem; icon: number; style: { width: number | '100%'; height: number | '100%'; borderRadius?: number } }) {
  const kind = kindOf(file.mimeType)
  const [uri, setUri] = useState(found.get(file.id) ?? null)
  useEffect(() => {
    if ((kind !== 'image' && kind !== 'video') || found.has(file.id)) return
    let here = true
    // Only the server can make a picture of a video: size 0 says not to read the file itself.
    // Photos that only fly past while scrolling are not fetched.
    const t = setTimeout(async () => {
      const at = await Native.thumbnail(file.id, kind === 'image' ? Number(file.sizeBytes) : 0).catch(() => null)
      if (at) found.set(file.id, at)
      if (here) setUri(at)
    }, 200)
    return () => { here = false; clearTimeout(t) }
  }, [file.id, file.sizeBytes, kind])
  // Android may clear its cache at any time; the icon comes back then.
  if (uri) {
    const play = Math.min(36, icon)
    return (
      <View style={[style, { alignItems: 'center', justifyContent: 'center' }]}>
        <Image source={{ uri }} style={[StyleSheet.absoluteFill, { borderRadius: style.borderRadius }]} resizeMode="cover" fadeDuration={120} accessibilityLabel={`Picture of ${file.name}`} onError={() => { found.delete(file.id); setUri(null) }} />
        {kind === 'video' && <View style={{ width: play, height: play, borderRadius: play / 2, backgroundColor: 'rgba(0,0,0,.55)', alignItems: 'center', justifyContent: 'center' }}><Icon name="play" size={play * 0.6} color="#fff" width={2.4} /></View>}
      </View>
    )
  }
  return <Tile kind={kind} size={icon} />
}

function FolderCell({ folder, onPress, onMenu }: { folder: Folder; onPress?: () => void; onMenu: () => void }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: 8, overflow: 'hidden', backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
      <Pressable accessibilityRole="button" disabled={!onPress} onPress={onPress} android_ripple={{ color: c.hover }} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingLeft: 12 }}>
        <Tile kind="folder" size={24} /><Text look="strong" numberOfLines={1} style={{ flex: 1 }}>{folder.name}</Text>
      </Pressable>
      <IconButton icon="dots" label={`Actions for folder ${folder.name}`} color={c.muted} onPress={onMenu} />
    </View>
  )
}

function FileCell({ file, where, selected, onPress, onLongPress, onMenu }: { file: FileItem; where: string; selected: boolean; onPress: () => void; onLongPress: () => void; onMenu?: () => void }) {
  const { c } = useTheme()
  return (
    <View style={{ borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: selected ? c.link : c.border, backgroundColor: selected ? c.selected : c.bg }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${file.name}`} accessibilityState={{ selected }} onPress={onPress} onLongPress={onLongPress} android_ripple={{ color: c.hover, foreground: true }}
        style={{ aspectRatio: 1.15, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface }}>
        <Picture file={file} icon={48} style={{ width: '100%', height: '100%' }} />
        {selected && <View style={{ position: 'absolute', top: 8, left: 8, width: 26, height: 26, borderRadius: 13, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}><Icon name="check" size={16} color="#fff" width={2.6} /></View>}
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 10, minHeight: 50 }}>
        <View style={{ flex: 1 }}><Text look="small" numberOfLines={1} style={{ fontWeight: '500' }}>{file.name}</Text><Text look="small" muted numberOfLines={1} style={{ fontSize: 12, lineHeight: 16 }}>{formatBytes(file.sizeBytes)}{file.shared ? ' · Shared' : ''}{where ? ` · ${where}` : ''}</Text></View>
        {onMenu ? <IconButton icon="dots" label={`Actions for ${file.name}`} color={c.muted} onPress={onMenu} /> : <View style={{ width: 10 }} />}
      </View>
    </View>
  )
}

function SearchBar({ value, onChange, onClose, children }: { value: string; onChange: (v: string) => void; onClose: () => void; children: ReactNode }) {
  const { c } = useTheme()
  const top = useSafeAreaInsets().top
  return (
    <View style={{ paddingTop: top, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: c.border, backgroundColor: c.bg }}>
      <IconButton icon="back" label="Close search" onPress={onClose} />
      <TextInput autoFocus accessibilityLabel="Search files" placeholder="Search files" placeholderTextColor={c.muted} cursorColor={c.link} value={value} onChangeText={onChange} returnKeyType="search" style={{ flex: 1, height: 56, fontSize: 17, color: c.text }} />
      {!!value && <IconButton icon="close" label="Clear search" onPress={() => onChange('')} />}
      {children}
    </View>
  )
}

function AccountSheet({ files, onClose, onDone }: { files: FileItem[]; onClose: () => void; onDone: () => void }) {
  const [accounts, setAccounts] = useState<{ id: string; email: string; provider: string }[] | null>(null)
  const [error, setError] = useState(''); const [at, setAt] = useState<number | null>(null)
  useEffect(() => { api('/storage/summary').then((r) => setAccounts(r.accounts.filter((a: { provider: string }) => a.provider === 'google_drive'))).catch((e) => setError(e.message)) }, [])
  const move = async (id: string, label: string) => {
    let moved = 0, failed = 0, note = ''
    for (const [i, f] of files.entries()) {
      if (f.connectedAccount?.id === id) continue
      setAt(i + 1)
      try { const r = await api<{ warning?: string }>(`/files/${f.id}/move-account`, { method: 'POST', json: { accountId: id } }); moved++; note ||= r.warning ?? '' } catch (e) { failed++; note ||= (e as Error).message }
    }
    say(failed ? `${count(moved)} moved to ${label}, ${failed} failed: ${note}` : note || `${count(moved)} moved to ${label}.`)
    onDone()
  }
  return (
    <Sheet title="Move to account" onClose={at ? () => undefined : onClose}>
      <Text muted>{files.length === 1 ? `“${files[0].name}” is` : 'The files are'} copied to the other account, then the originals go to that account’s trash. Large files take a while.</Text>
      {!!error && <Notice bad text={error} />}
      {at ? <><Text>{`Moving ${at} of ${files.length}…`}</Text><Bar value={(at / files.length) * 100} /></> : !accounts && !error ? <Busy /> : accounts?.map((a, i) => {
        // People who are not admins see every shared account under one name.
        const label = a.email === 'Shared pool' ? `Shared pool account ${i + 1}` : a.email
        const current = files.every((f) => f.connectedAccount?.id === a.id)
        return <Button key={a.id} look="ghost" disabled={current} label={current ? `${label} (current)` : label} onPress={() => move(a.id, label)} />
      })}
      {accounts?.length === 0 && <Text muted>No Google account is connected.</Text>}
      {!at && <Buttons><Button look="ghost" label="Cancel" onPress={onClose} /></Buttons>}
    </Sheet>
  )
}

function ExtractSheet({ file, onClose, onDone }: { file: FileItem; onClose: () => void; onDone: () => void }) {
  const [job, setJob] = useState<Job | null>(null)
  const busy = job?.status === 'queued' || job?.status === 'running'
  const start = async () => { try { setJob((await api<{ job: Job }>(`/files/${file.id}/extract`, { method: 'POST' })).job) } catch (e) { fail(e) } }
  useEffect(() => {
    if (!job) return
    if (job.status === 'completed') { say(`Extracted ${count(job.extractedFiles)} to “${job.folderName}”.`); onDone(); return }
    if (job.status === 'failed') { say(job.error ?? 'The archive could not be extracted.'); onDone(); return }
    const t = setTimeout(async () => { try { setJob((await api<{ job: Job }>(`/files/extract/${job.id}`)).job) } catch (e) { fail(e); setJob({ ...job }) } }, 1500)
    return () => clearTimeout(t)
  }, [job]) // eslint-disable-line
  const leave = () => { if (busy) say('Extraction continues on the server.'); onClose() }
  return (
    <Sheet title="Extract archive" onClose={leave}>
      <Text muted>{`The contents of “${file.name}” go into a new folder next to it. The archive stays where it is.`}</Text>
      {job && <View style={{ gap: 8 }}>
        <Text look="small">{job.phase === 'downloading' ? 'Reading the archive…' : job.phase === 'inspecting' ? 'Checking the archive…' : `Extracting ${job.extractedFiles} of ${job.totalFiles} files`}</Text>
        <Bar value={Number(job.totalBytes) ? (Number(job.extractedBytes) / Number(job.totalBytes)) * 100 : 5} />
      </View>}
      <Buttons><Button look="ghost" label={busy ? 'Close' : 'Cancel'} onPress={leave} />{!busy && <Button label="Extract" onPress={start} />}</Buttons>
    </Sheet>
  )
}
