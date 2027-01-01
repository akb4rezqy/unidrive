import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { InviteDialog } from './Share'
import Dialog from '../Dialog'
import Thumbnail from '../Thumbnail'
import { DATES, NO_FILTER, SIZES, TYPES, isFiltered, matches, within, type Filter } from '../filter'
import { api, download, formatBytes, formatDate, uploadFile, type FileItem, type Folder } from '../api'

type Kind = 'folder' | 'image' | 'video' | 'pdf' | 'archive' | 'doc'
const kindOf = (m: string): Kind => (m.startsWith('image/') ? 'image' : m.startsWith('video/') ? 'video' : m === 'application/pdf' ? 'pdf' : /zip|rar|7z|tar|gzip/.test(m) ? 'archive' : 'doc')

const PATHS: Record<Kind, string> = {
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  image: 'M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 16l5-5 3 3 3-3 5 5M9 9a1.5 1.5 0 1 0 0-.01',
  video: 'M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM10 9.5v5l4.5-2.5z',
  pdf: 'M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v4h4',
  archive: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM10 4v4h4V4M10 12h4v4h-4z',
  doc: 'M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v4h4M9.5 13h5M9.5 16.5h5',
}
const Tile = ({ kind }: { kind: Kind }) => (
  <span className={`tile ${kind}`} aria-hidden="true">
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[kind]} /></svg>
  </span>
)
const Ico = ({ d }: { d: string }) => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
)
const ICON = {
  search: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM20 20l-3.8-3.8',
  upload: 'M12 16V5m0 0-4 4m4-4 4 4M4 20h16',
  folderPlus: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 11v5M9.5 13.5h5',
  download: 'M12 4v11m0 0 4-4m-4 4-4-4M4 20h16',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 1 0-5.7-5.7L12 6.6M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 1 0 5.7 5.7L12 17.4',
  invite: 'M15 19a6 6 0 0 0-12 0M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M16 11h6',
  rename: 'M17 3.5a2.1 2.1 0 0 1 3 3L8 18.5l-4 1 1-4z',
  trash: 'M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7',
  open: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  info: 'M12 11v6M12 7.5h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  pin: 'M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10zM12 11.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  grid: 'M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  filter: 'M4 6h16M7 12h10M10 18h4',
  extract: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM12 8v7m0 0-3-3m3 3 3-3',
  moveAccount: 'M4 8h13m0 0-3.5-3.5M17 8l-3.5 3.5M20 16H7m0 0 3.5 3.5M7 16l3.5-3.5',
}

type MenuItem = { label: string; icon: string; danger?: boolean; sep?: boolean; run: () => void }
function RowMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [openMenu, setOpenMenu] = useState(false)
  const ref = useRef<HTMLSpanElement>(null); const menu = useRef<HTMLSpanElement>(null)
  // On a card at the left edge the menu would start outside the screen.
  useLayoutEffect(() => {
    if (!openMenu || !menu.current || !ref.current) return
    const left = ref.current.getBoundingClientRect().right - menu.current.offsetWidth - 8
    const edge = ref.current.closest('.content')?.getBoundingClientRect().left ?? 0
    if (left < edge) menu.current.style.right = `${left - edge}px`
    menu.current.scrollIntoView({ block: 'nearest' })
  }, [openMenu])
  useEffect(() => {
    if (!openMenu) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpenMenu(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenMenu(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [openMenu])
  if (!items.length) return <span />
  return (
    <span className="acts" ref={ref}>
      <button className="iconbtn" aria-label={label} aria-haspopup="menu" aria-expanded={openMenu} onClick={() => setOpenMenu((v) => !v)}>⋯</button>
      {openMenu && (
        <span className="menu" role="menu" ref={menu}>
          {items.map((item) => (
            <Fragment key={item.label}>
              {item.sep && <span className="sep" />}
              <button role="menuitem" className={item.danger ? 'danger' : undefined} onClick={() => { setOpenMenu(false); item.run() }}>
                <Ico d={item.icon} />{item.label}
              </button>
            </Fragment>
          ))}
        </span>
      )}
    </span>
  )
}

const pick = <T extends string>(options: readonly (readonly [T, string])[], value: string | null) => options.find(([key]) => key === value)?.[0] ?? options[0][0]

export default function Files() {
  const [sp, setSp] = useSearchParams()
  const folderId = sp.get('folder'); const q = sp.get('q') ?? ''
  const type = pick(TYPES, sp.get('type')); const date = pick(DATES, sp.get('date')); const size = pick(SIZES, sp.get('size'))
  const filter = useMemo<Filter>(() => ({ type, date, size }), [type, date, size]); const filtered = isFiltered(filter)
  const [filterOpen, setFilterOpen] = useState(false)
  const [grid, setGrid] = useState(() => localStorage.getItem('ud_layout') === 'grid')
  const [folders, setFolders] = useState<Folder[]>([]); const [loaded, setLoaded] = useState<FileItem[]>([])
  const [sel, setSel] = useState<Set<string>>(new Set()); const [msg, setMsg] = useState(''); const [loading, setLoading] = useState(true)
  const [progress, setProgress] = useState<Record<string, number>>({}); const [newFolder, setNewFolder] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [renaming, setRenaming] = useState<{ kind: 'files' | 'folders'; id: string; name: string } | null>(null)
  const [confirming, setConfirming] = useState<{ text: string; run: () => Promise<void> } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const [inviting, setInviting] = useState<{ type: 'file' | 'folder'; id: string; name: string } | null>(null)
  const [moving, setMoving] = useState<FileItem[] | null>(null)
  const [movingFolder, setMovingFolder] = useState<FileItem[] | null>(null)
  const togglePin = async (f: Folder) => {
    try {
      const r = await api<{ pinned: boolean }>(`/folders/${f.id}/pin`, { method: 'PATCH' })
      toast(r.pinned ? `"${f.name}" pinned.` : `"${f.name}" unpinned.`)
      load()
    } catch (e) { fail(e) }
  }
  const doMoveFolder = async (folderId: string | null, name: string) => {
    if (!movingFolder) return
    try {
      await api('/files/batch', { method: 'PATCH', json: { fileIds: movingFolder.map((f) => f.id), folderId } })
      toast(`${movingFolder.length} file(s) moved to ${name}.`)
      setMovingFolder(null); setSel(new Set()); load()
    } catch (e) { fail(e) }
  }
  const [moveAccounts, setMoveAccounts] = useState<{ id: string; email: string; provider: string }[]>([])
  const [moveBusy, setMoveBusy] = useState(false)
  const openMove = async (filesToMove: FileItem[]) => {
    setMoving(filesToMove)
    try {
      const r = await api<{ accounts: { id: string; email: string; provider: string }[] }>('/storage/summary')
      setMoveAccounts(r.accounts.filter((a) => a.provider === 'google_drive'))
    } catch (e) { fail(e) }
  }
  const doMove = async (accountId: string, email: string) => {
    if (!moving) return
    setMoveBusy(true)
    let moved = 0; let failed = 0; let firstError = ''; let warning = ''
    for (const f of moving) {
      // Compare by id, not email: shared-pool accounts all read
      // "Shared pool" to non-admin users, so email matching never skips.
      if (f.connectedAccount?.id === accountId) continue
      try {
        const r = await api<{ warning?: string }>(`/files/${f.id}/move-account`, { method: 'POST', json: { accountId } })
        if (r.warning) warning = r.warning
        moved++
      } catch (e) { failed++; if (!firstError) firstError = (e as Error).message }
    }
    setMoveBusy(false); setMoving(null); setSel(new Set()); load()
    toast(warning || (failed ? `${moved} file(s) moved to ${email}, ${failed} failed${firstError ? `: ${firstError}` : '.'}` : `${moved} file(s) moved to ${email}.`))
  }
  const [details, setDetails] = useState<{ title: string; rows: [string, string][] } | null>(null)
  const [extracting, setExtracting] = useState<FileItem | null>(null)
  const [extractJob, setExtractJob] = useState<{
    id: string; status: 'queued' | 'running' | 'completed' | 'failed'; phase: string
    totalFiles: number; extractedFiles: number; totalBytes: string; extractedBytes: string
    folderName: string | null; error: string | null
  } | null>(null)
  const extractBusy = extractJob?.status === 'queued' || extractJob?.status === 'running'
  const isExtractable = (f: FileItem) => /\.(zip|tar|tar\.gz|tgz)$/i.test(f.name)
  const startExtract = async () => {
    if (!extracting) return
    try {
      const r = await api<{ job: NonNullable<typeof extractJob> }>(`/files/${extracting.id}/extract`, { method: 'POST' })
      setExtractJob(r.job)
    } catch (e) { fail(e) }
  }
  const toast = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 4000) }
  const fail = (e: unknown) => toast((e as Error).message)

  const turn = useRef(0)
  const load = useCallback(async () => {
    const mine = ++turn.current
    try {
      // A filter also looks in the folders inside this one, so it needs every file.
      const filesPath = q ? `/files?q=${encodeURIComponent(q)}` : folderId && !filtered ? `/files?folderId=${folderId}` : '/files'
      const [f, fl] = await Promise.all([api<{ folders: Folder[] }>('/folders?all=1'), api<{ files: FileItem[] }>(filesPath)])
      if (mine !== turn.current) return
      setFolders(f.folders)
      // Backend returns every file when folderId is empty, so filter the root here.
      setLoaded(q ? fl.files : filtered ? within(fl.files, f.folders, folderId) : folderId ? fl.files : fl.files.filter((x) => !x.folderId))
      setSel(new Set())
    } catch (e) { if (mine === turn.current) fail(e) } finally { if (mine === turn.current) setLoading(false) }
  }, [folderId, q, filtered])
  useEffect(() => { setLoading(true); load() }, [load])
  useEffect(() => { setSel(new Set()) }, [filter])
  const files = useMemo(() => (filtered ? loaded.filter((f) => matches(f, filter)) : loaded), [loaded, filter, filtered])
  const setFilter = (next: Filter) => setSp({ ...(folderId ? { folder: folderId } : {}), ...(q ? { q } : {}), ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== 'any')) }, { replace: true })
  const switchLayout = () => { localStorage.setItem('ud_layout', grid ? 'list' : 'grid'); setGrid(!grid) }
  useEffect(() => {
    if (!extractJob || !extractBusy) return
    const timer = setInterval(async () => {
      try {
        const r = await api<{ job: NonNullable<typeof extractJob> }>(`/files/extract/${extractJob.id}`)
        setExtractJob(r.job)
        if (r.job.status === 'completed') {
          toast(`Extracted ${r.job.extractedFiles} file(s) to "${r.job.folderName}".`)
          setExtracting(null); setExtractJob(null); load()
        } else if (r.job.status === 'failed') {
          toast(r.job.error ?? 'Archive extraction failed.')
          setExtracting(null); setExtractJob(null); load()
        }
      } catch (e) { fail(e) }
    }, 1500)
    return () => clearInterval(timer)
  }, [extractJob, extractBusy, load])


  const shownFolders = useMemo(() => {
    if (q || filtered) return []
    const ids = new Set(folders.map((f) => f.id))
    return folders.filter((f) => (folderId ? f.parentId === folderId : !f.parentId || !ids.has(f.parentId)))
  }, [folders, folderId, q, filtered])

  const pathOf = (id: string | null) => {
    const path: string[] = []; let cur = folders.find((f) => f.id === id)
    while (cur) { path.unshift(cur.name); cur = folders.find((f) => f.id === cur!.parentId) }
    return path.join(' / ') || 'All files'
  }
  const crumbs = useMemo(() => {
    const path: Folder[] = []; let cur = folders.find((f) => f.id === folderId)
    while (cur) { path.unshift(cur); cur = folders.find((f) => f.id === cur!.parentId) }
    return path
  }, [folders, folderId])

  const open = (id: string | null) => setSp(id ? { folder: id } : {})
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })

  const onUpload = async (list: FileList | null) => {
    if (!list?.length) return
    const arr = Array.from(list)
    for (const file of arr) {
      try { await uploadFile(file, folderId, (p) => setProgress((s) => ({ ...s, [file.name]: p }))) }
      catch (e) { toast(`${file.name}: ${(e as Error).message}`) }
      setProgress((s) => { const { [file.name]: _, ...rest } = s; return rest })
    }
    if (input.current) input.current.value = ''
    load()
  }

  const createFolder = async (name: string) => {
    setNewFolder(null)
    if (!name.trim()) return
    try { await api('/folders', { method: 'POST', json: { name: name.trim(), parentId: folderId } }); load() } catch (e) { fail(e) }
  }
  const doRename = async (name: string) => {
    if (!renaming) return
    const { kind, id, name: current } = renaming
    setRenaming(null)
    if (!name.trim() || name.trim() === current) return
    try { await api(`/${kind}/${id}`, { method: 'PATCH', json: { name: name.trim() } }); load() } catch (e) { fail(e) }
  }
  const removeFolder = (f: Folder) => setConfirming({
    text: `Move folder “${f.name}” and its contents to trash?`,
    run: async () => { try { await api(`/folders/${f.id}`, { method: 'DELETE' }); load() } catch (e) { fail(e) } },
  })
  const removeFiles = (ids: string[]) => setConfirming({
    text: ids.length === 1 ? 'Move this file to trash?' : `Move ${ids.length} files to trash?`,
    run: async () => { try { await api('/files/batch', { method: 'DELETE', json: { fileIds: ids } }); load() } catch (e) { fail(e) } },
  })
  const share = async (f: FileItem) => {
    try {
      const r = await api<{ url: string }>(`/files/${f.id}/share`, { method: 'POST' })
      await navigator.clipboard.writeText(r.url).catch(() => undefined)
      toast(`Public link copied: ${r.url}`)
    } catch (e) { fail(e) }
  }
  const preview = async (f: FileItem) => {
    try { window.open((await api<{ url: string }>(`/files/${f.id}/preview-token`, { method: 'POST' })).url, '_blank') } catch (e) { fail(e) }
  }
  const save = (f: FileItem) => download(`/files/${f.id}/download`, f.name).catch(fail)
  const saveZip = () => download('/files/batch-download', 'unidrive-download.zip', { method: 'POST', json: { fileIds: [...sel] } }).catch(fail)

  const fileDetails = (f: FileItem) => setDetails({
    title: f.name,
    rows: [
      ['Type', f.mimeType],
      ['Size', `${formatBytes(f.sizeBytes)} (${Number(f.sizeBytes).toLocaleString('en-US')} bytes)`],
      ['Uploaded', new Date(f.createdAt).toLocaleString('en-US')],
      ['Folder', pathOf(f.folderId)],
      ['Stored on', f.connectedAccount ? `${f.connectedAccount.email} (${f.connectedAccount.provider === 's3' ? 'S3' : 'Google Drive'})` : '—'],
      ['Access', f.shared ? 'Shared with you (read-only)' : 'Owned by you'],
    ],
  })
  const folderDetails = async (f: Folder) => {
    const descendants = new Set<string>()
    let frontier = [f.id]
    while (frontier.length) {
      const kids = folders.filter((x) => x.parentId && frontier.includes(x.parentId)).map((x) => x.id)
      frontier = kids.filter((id) => !descendants.has(id))
      frontier.forEach((id) => descendants.add(id))
    }
    let contents = '—'
    try {
      const r = await api<{ files: FileItem[] }>(`/files?folderId=${f.id}`)
      const size = r.files.reduce((sum, x) => sum + Number(x.sizeBytes), 0)
      contents = `${r.files.length} file(s) directly inside, ${formatBytes(size)}${descendants.size ? `, ${descendants.size} subfolder(s)` : ''}`
    } catch { /* keep dash */ }
    setDetails({
      title: f.name,
      rows: [
        ['Type', 'Folder'],
        ['Contents', contents],
        ['Last modified', new Date(f.updatedAt).toLocaleString('en-US')],
        ['Location', crumbs.length ? crumbs.map((c) => c.name).join(' / ') : 'All files'],
        ['Access', f.shared ? 'Shared with you (read-only)' : 'Owned by you'],
      ],
    })
  }

  const uploading = Object.entries(progress)
  const title = q ? `Results for “${q}”` : crumbs.at(-1)?.name ?? 'All files'

  return (
    <main className="page">
      <div className="toolbar">
        <div className="toolbar-row">
          <h2 title={title}>{title}</h2>
          <form className="search" onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get('q') as string; setSp({ ...(v ? { q: v } : {}), ...Object.fromEntries(Object.entries(filter).filter(([, x]) => x !== 'any')) }) }} role="search">
            <Ico d={ICON.search} />
            <input type="search" name="q" key={q} defaultValue={q} placeholder="Search files" aria-label="Search files" />
          </form>
          <span className="viewbtns">
            <button className={`btn ghost sm${filtered ? ' on' : ''}`} aria-expanded={filterOpen || filtered} onClick={() => { if (filtered) setFilter(NO_FILTER); setFilterOpen(!(filterOpen || filtered)) }}><Ico d={ICON.filter} />Filter</button>
            <button className="btn ghost sm" aria-label={grid ? 'Show as list' : 'Show as grid'} title={grid ? 'Show as list' : 'Show as grid'} onClick={switchLayout}><Ico d={grid ? ICON.list : ICON.grid} /></button>
          </span>
          <button className="btn ghost sm" onClick={() => setNewFolder('')}><Ico d={ICON.folderPlus} />New folder</button>
          <button className="btn sm" onClick={() => input.current?.click()}><Ico d={ICON.upload} />Upload</button>
          <input ref={input} type="file" multiple hidden onChange={(e) => onUpload(e.target.files)} />
        </div>
        {(filterOpen || filtered) && (
          <div className="filters" role="group" aria-label="Filter files">
            <select aria-label="Type" value={type} onChange={(e) => setFilter({ ...filter, type: e.target.value as Filter['type'] })}>{TYPES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <select aria-label="Uploaded" value={date} onChange={(e) => setFilter({ ...filter, date: e.target.value as Filter['date'] })}>{DATES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <select aria-label="Size" value={size} onChange={(e) => setFilter({ ...filter, size: e.target.value as Filter['size'] })}>{SIZES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            {filtered && <button className="btn ghost sm" onClick={() => setFilter(NO_FILTER)}>Clear</button>}
            {filtered && !loading && <span className="muted small" role="status">{files.length === 1 ? '1 file' : `${files.length} files`}{q ? '' : crumbs.length ? ' here and in the folders inside' : ' in all folders'}</span>}
          </div>
        )}
        <div className="crumbs">
          <button onClick={() => open(null)}>All files</button>
          {crumbs.map((c) => <span key={c.id}>/ <button onClick={() => open(c.id)}>{c.name}</button></span>)}
        </div>
      </div>

      {!folderId && !q && !filtered && folders.some((f) => f.pinnedAt && !f.shared) && (
        <div className="pinned-grid">
          {folders.filter((f) => f.pinnedAt && !f.shared)
            .sort((a, b) => String(a.pinnedAt).localeCompare(String(b.pinnedAt)))
            .slice(0, 4)
            .map((f) => (
              <button key={f.id} className="pinned-card" onClick={() => open(f.id)} title={f.name}>
                <Tile kind="folder" />
                <span className="pinned-name">{f.name}</span>
                <span className="muted small">{formatDate(f.updatedAt)}</span>
              </button>
            ))}
        </div>
      )}

      {sel.size > 0 && (
        <div className="selbar" role="toolbar" aria-label="Actions for selected files">
          <span className="count">{sel.size} selected</span>
          <button className="btn ghost sm" onClick={saveZip}><Ico d={ICON.download} />Download ZIP</button>
          <button className="btn ghost sm" onClick={() => setMovingFolder(files.filter((f) => sel.has(f.id) && !f.shared))}><Ico d={ICON.open} />Move to folder</button>
          <button className="btn ghost sm" onClick={() => openMove(files.filter((f) => sel.has(f.id) && !f.shared))}><Ico d={ICON.moveAccount} />Move to account</button>
          <button className="btn ghost sm danger" onClick={() => removeFiles([...sel])}><Ico d={ICON.trash} />Move to trash</button>
          <button className="btn ghost sm" onClick={() => setSel(new Set())}>Clear</button>
        </div>
      )}
      {uploading.map(([name, p]) => (
        <div key={name} className="card" style={{ padding: 12 }}><div className="small">Uploading {name} — {p}%</div><div className="bar"><div style={{ width: `${p}%` }} /></div></div>
      ))}

      <div className={`list${grid ? ' grid' : ''}${dragging ? ' dragging' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false) }}
        onDrop={(e) => { e.preventDefault(); setDragging(false); onUpload(e.dataTransfer.files) }}>
        {newFolder !== null && (
          <div className="item wide">
            <span />
            <Tile kind="folder" />
            <input autoFocus type="text" value={newFolder} placeholder="Folder name" aria-label="New folder name"
              onChange={(e) => setNewFolder(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') createFolder(newFolder); if (e.key === 'Escape') setNewFolder(null) }} />
            <span className="meta" /><span className="meta" />
            <span className="acts"><button className="btn sm" onClick={() => createFolder(newFolder)}>Create</button></span>
          </div>
        )}
        {shownFolders.map((f) => (
          <div className="item folder-item" key={f.id}>
            <span className="check" />
            <Tile kind="folder" />
            <span className="main">
              <button className="name" onClick={() => open(f.id)} title={f.name}>{f.name}</button>
              <span className="submeta">{f.shared ? 'Shared folder' : 'Folder'} · {formatDate(f.updatedAt)}</span>
            </span>
            <span className="meta">{f.shared ? 'Shared' : 'Folder'}</span>
            <span className="meta">{formatDate(f.updatedAt)}</span>
            <RowMenu label={`Actions for folder ${f.name}`} items={[
              { label: 'Open', icon: ICON.open, run: () => open(f.id) },
              { label: 'Details', icon: ICON.info, run: () => folderDetails(f) },
              ...(!f.shared ? [
                { label: f.pinnedAt ? 'Unpin' : 'Pin', icon: ICON.pin, run: () => togglePin(f) },
                { label: 'Invite', icon: ICON.invite, run: () => setInviting({ type: 'folder' as const, id: f.id, name: f.name }) },
                { label: 'Rename', icon: ICON.rename, run: () => setRenaming({ kind: 'folders' as const, id: f.id, name: f.name }) },
                { label: 'Delete', icon: ICON.trash, danger: true, sep: true, run: () => removeFolder(f) },
              ] : []),
            ]} />
          </div>
        ))}
        {grid && shownFolders.length > 0 && files.length > 0 && <span className="newline" />}
        {files.map((f) => (
          <div className={`item${sel.has(f.id) ? ' selected' : ''}`} key={f.id}>
            <span className="check">
              <input type="checkbox" checked={sel.has(f.id)} onChange={() => toggle(f.id)} aria-label={`Select ${f.name}`} disabled={f.shared} />
            </span>
            <button className="picture" tabIndex={-1} aria-hidden="true" onClick={() => preview(f)}><Thumbnail file={f}><Tile kind={kindOf(f.mimeType)} /></Thumbnail></button>
            <span className="main">
              <button className="name" onClick={() => preview(f)} title={f.name}>{f.name}</button>
              <span className="submeta">{formatBytes(f.sizeBytes)} · {formatDate(f.createdAt)}{f.shared ? ' · Shared' : ''}</span>
              {(q || filtered) && f.folderId && <span className="where" title={pathOf(f.folderId)}>in {pathOf(f.folderId)}</span>}
            </span>
            <span className="meta">{formatBytes(f.sizeBytes)}</span>
            <span className="meta">{formatDate(f.createdAt)}</span>
            <RowMenu label={`Actions for ${f.name}`} items={[
              { label: 'Download', icon: ICON.download, run: () => save(f) },
              { label: 'Details', icon: ICON.info, run: () => fileDetails(f) },
              ...(!f.shared ? [
                ...(isExtractable(f) ? [{ label: 'Extract archive', icon: ICON.extract, run: () => { setExtractJob(null); setExtracting(f) } }] : []),
                { label: 'Copy link', icon: ICON.link, run: () => share(f) },
                { label: 'Invite', icon: ICON.invite, run: () => setInviting({ type: 'file' as const, id: f.id, name: f.name }) },
                { label: 'Rename', icon: ICON.rename, run: () => setRenaming({ kind: 'files' as const, id: f.id, name: f.name }) },
                { label: 'Move to folder', icon: ICON.open, run: () => setMovingFolder([f]) },
                { label: 'Move to account', icon: ICON.moveAccount, run: () => openMove([f]) },
                { label: 'Delete', icon: ICON.trash, danger: true, sep: true, run: () => removeFiles([f.id]) },
              ] : []),
            ]} />
          </div>
        ))}
        {!loading && shownFolders.length === 0 && files.length === 0 && newFolder === null && (
          <div className="empty">
            <h3>{q || filtered ? 'No matching files' : 'This folder is empty'}</h3>
            <p className="muted">{filtered ? 'Change or clear the filter.' : q ? 'Try a different search.' : 'Drag files here or choose Upload.'}</p>
          </div>
        )}
        {loading && shownFolders.length === 0 && files.length === 0 && <div className="empty"><p className="muted">Loading…</p></div>}
      </div>

      {renaming && (
        <Dialog title="Rename" onClose={() => setRenaming(null)}>
          <form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); doRename(new FormData(e.currentTarget).get('name') as string) }}>
            <div className="field">
              <label htmlFor="rename-name">New name</label>
              <input id="rename-name" name="name" type="text" autoFocus defaultValue={renaming.name} onFocus={(e) => e.target.select()} />
            </div>
            <div className="dialog-actions">
              <button type="button" className="btn ghost sm" onClick={() => setRenaming(null)}>Cancel</button>
              <button type="submit" className="btn sm">Rename</button>
            </div>
          </form>
        </Dialog>
      )}
      {confirming && (
        <Dialog title="Move to trash?" onClose={() => setConfirming(null)}>
          <p className="muted">{confirming.text}</p>
          <div className="dialog-actions">
            <button className="btn ghost sm" onClick={() => setConfirming(null)}>Cancel</button>
            <button className="btn danger-solid sm" autoFocus onClick={async () => { const run = confirming.run; setConfirming(null); await run() }}>Move to trash</button>
          </div>
        </Dialog>
      )}
      {details && (
        <Dialog title="Details" onClose={() => setDetails(null)}>
          <div style={{ display: 'grid', gap: 14 }}>
            <strong style={{ overflowWrap: 'anywhere' }}>{details.title}</strong>
            <dl className="details">
              {details.rows.map(([k, v]) => (
                <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
              ))}
            </dl>
            <div className="dialog-actions">
              <button className="btn sm" autoFocus onClick={() => setDetails(null)}>Done</button>
            </div>
          </div>
        </Dialog>
      )}
      {moving && (
        <Dialog title="Move to account" onClose={() => setMoving(null)}>
          <div style={{ display: 'grid', gap: 14 }}>
            <p className="muted">Move <strong>{moving.length === 1 ? moving[0].name : `${moving.length} files`}</strong> to:</p>
            {moveAccounts.length === 0 && <p className="muted">No other Google account connected.</p>}
            {moveAccounts.map((a, i) => {
              // Shared-pool accounts are masked to the same label for
              // non-admin users; number them so they can be told apart.
              const label = a.email === 'Shared pool' ? `Shared pool account ${i + 1}` : a.email
              const current = moving.length === 1 && moving[0].connectedAccount?.id === a.id
              return (
                <button key={a.id} className="btn ghost" disabled={moveBusy || current} onClick={() => doMove(a.id, label)}>{moveBusy ? 'Moving…' : current ? `${label} (current)` : label}</button>
              )
            })}
            <p className="muted small">The file is copied to the target account, then the original is moved to that account's trash. Large files take a while.</p>
            <div className="dialog-actions">
              <button className="btn ghost sm" onClick={() => setMoving(null)}>Cancel</button>
            </div>
          </div>
        </Dialog>
      )}
      {movingFolder && (
        <Dialog title="Move to folder" onClose={() => setMovingFolder(null)}>
          <div style={{ display: 'grid', gap: 10 }}>
            <p className="muted">Move <strong>{movingFolder.length === 1 ? movingFolder[0].name : `${movingFolder.length} files`}</strong> to:</p>
            <button className="btn ghost" onClick={() => doMoveFolder(null, 'All files')}>All files (root)</button>
            {folders.filter((f) => !f.shared).map((f) => {
              // Show the full path so nested folders with the same name
              // in different parents can be told apart.
              const parts = [f.name]; let cur = folders.find((x) => x.id === f.parentId)
              while (cur) { parts.unshift(cur.name); cur = folders.find((x) => x.id === cur!.parentId) }
              const label = parts.join(' / ')
              return <button key={f.id} className="btn ghost" onClick={() => doMoveFolder(f.id, label)}>{label}</button>
            })}
            <div className="dialog-actions">
              <button className="btn ghost sm" onClick={() => setMovingFolder(null)}>Cancel</button>
            </div>
          </div>
        </Dialog>
      )}
      {extracting && (
        <Dialog title="Extract archive" onClose={() => { setExtracting(null); if (extractBusy) toast('Extraction continues in the background.') }}>
          <div style={{ display: 'grid', gap: 14 }}>
            <p className="muted">
              Extract <strong>{extracting.name}</strong> into a new folder here. The folder structure inside the archive is kept, and the archive itself stays where it is.
            </p>
            {extractJob && (
              <div style={{ display: 'grid', gap: 8 }}>
                <div className="small">
                  {extractJob.phase === 'downloading' ? 'Downloading archive…' : extractJob.phase === 'inspecting' ? 'Checking archive…' : `Extracting ${extractJob.extractedFiles} of ${extractJob.totalFiles} file(s)`}
                </div>
                <div className="bar"><div style={{ width: `${extractJob.totalBytes === '0' ? 5 : Math.min(100, Number(BigInt(extractJob.extractedBytes) * 100n / BigInt(extractJob.totalBytes)))}%` }} /></div>
                <div className="muted small">{formatBytes(extractJob.extractedBytes)} of {formatBytes(extractJob.totalBytes)}</div>
              </div>
            )}
            <div className="dialog-actions">
              <button className="btn ghost sm" onClick={() => { setExtracting(null); if (extractBusy) toast('Extraction continues in the background.') }}>{extractBusy ? 'Close' : 'Cancel'}</button>
              {!extractBusy && <button className="btn sm" autoFocus onClick={startExtract}>Extract</button>}
            </div>
          </div>
        </Dialog>
      )}
      {inviting && <InviteDialog target={inviting} onClose={() => setInviting(null)} onDone={toast} />}
      {msg && <div className="alert ok toast" role="status">{msg}</div>}
    </main>
  )
}
