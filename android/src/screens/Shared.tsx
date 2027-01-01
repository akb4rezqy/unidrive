import { useEffect, useState } from 'react'
import { api, formatBytes, formatDate } from '../api'
import { useData } from '../hooks'
import Native from '../native/NativeUniDrive'
import { fail, say } from '../store'
import { Busy, Button, Buttons, Choices, Confirm, Empty, Header, IconButton, List, Menu, Notice, Page, Row, Section, Sheet, Text, Tile, kindOf, useTheme, type Question } from '../ui'

export type Target = { type: 'file' | 'folder'; id: string; name: string }
type Role = 'viewer' | 'editor'
type Invite = { id: string; email: string; role: Role; status: string; targetType: string; target: { name: string; mimeType?: string } | null; createdAt: string; user: { name: string } | null }
type Link = { id: string; url: string | null; expiresAt: string | null; file: { id: string; name: string; sizeBytes: string } }
const roleLabel = { viewer: 'Viewer', editor: 'Editor' }
const statusLabel: Record<string, string> = { pending: 'Pending sign-up', accepted: 'Active', revoked: 'Revoked' }

export default function Shared() {
  const { c } = useTheme()
  const { data, error, load } = useData(async () => {
    const [i, l] = await Promise.all([api<{ sent: Invite[]; received: Invite[] }>('/invites'), api<{ shares: Link[] }>('/files/shared-links')])
    return { ...i, links: l.shares }
  })
  const [ask, setAsk] = useState<Question | null>(null); const [link, setLink] = useState<Link | null>(null)
  const remove = (path: string) => api(path, { method: 'DELETE' }).then(load).catch(fail)
  const tile = (i: Invite) => <Tile kind={i.targetType === 'folder' ? 'folder' : kindOf(i.target?.mimeType ?? '')} />
  return (
    <>
      <Header title="Shared" />
      {!data ? (error ? <Empty title="Could not load" text={error}><Button look="ghost" label="Try again" onPress={load} /></Empty> : <Busy />) : (
        <Page onRefresh={load}>
          <Section title="Shared with me">
            {data.received.length === 0 ? <Text muted>Nothing has been shared with you yet. Shared items appear in Files.</Text> : <List>{data.received.map((i) => <Row key={i.id} left={tile(i)} title={i.target?.name ?? 'Item unavailable'} sub={`${roleLabel[i.role]} · ${formatDate(i.createdAt)}`} />)}</List>}
          </Section>
          <Section title="Shared by me">
            {data.sent.length === 0 ? <Text muted>You have not shared anything with other users yet.</Text> : <List>{data.sent.map((i) => (
              <Row key={i.id} left={tile(i)} title={i.target?.name ?? 'Deleted item'} sub={`${i.user?.name ?? i.email} · ${roleLabel[i.role]} · ${statusLabel[i.status] ?? i.status}`}
                right={<IconButton icon="close" color={c.muted} label={`Revoke access to ${i.target?.name ?? 'this item'}`} onPress={() => setAsk({ title: 'Revoke access?', yes: 'Revoke access', text: `${i.email} will no longer be able to open “${i.target?.name ?? 'this item'}”.`, run: () => remove(`/invites/${i.id}`) })} />} />
            ))}</List>}
          </Section>
          <Section title="Public links">
            {data.links.length === 0 ? <Text muted>No public links yet. Use “Copy public link” on a file to create one.</Text> : <List>{data.links.map((l) => (
              <Row key={l.id} title={l.file.name} sub={`${formatBytes(l.file.sizeBytes)} · ${l.expiresAt ? `Until ${formatDate(l.expiresAt)}` : 'No expiry'}`} right={<IconButton icon="dots" color={c.muted} label={`Actions for the link to ${l.file.name}`} onPress={() => setLink(l)} />} />
            ))}</List>}
          </Section>
        </Page>
      )}
      {link && <Menu title={link.file.name} onClose={() => setLink(null)} actions={[
        ...(link.url ? [{ label: 'Copy link', icon: 'link' as const, run: () => { Native.copy(link.url!); say('Link copied.') } }] : []),
        { label: 'Disable link', icon: 'trash', danger: true, run: () => setAsk({ title: 'Disable this link?', yes: 'Disable link', text: `People with the link will no longer be able to open “${link.file.name}”.`, run: () => remove(`/files/${link.file.id}/share`) }) },
      ]} />}
      {ask && <Confirm ask={ask} onClose={() => setAsk(null)} />}
    </>
  )
}

export function InviteSheet({ target, onClose }: { target: Target; onClose: () => void }) {
  const [users, setUsers] = useState<{ id: string; name: string; email: string }[] | null>(null)
  const [email, setEmail] = useState<string | null>(null); const [role, setRole] = useState<Role>('viewer')
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  useEffect(() => { api('/invites/users').then((r) => setUsers(r.users)).catch((e) => { setUsers([]); setError(e.message) }) }, [])
  const share = async () => {
    setBusy(true); setError('')
    try { await api('/invites', { method: 'POST', json: { email, role, targetType: target.type, targetId: target.id } }); say(`“${target.name}” shared with ${email}.`); onClose() } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <Sheet title={`Share “${target.name}”`} onClose={onClose}>
      {!!error && <Notice bad text={error} />}
      {!users ? <Busy /> : users.length === 0 ? !error && <Text muted>No other registered users yet. Ask them to create an account first.</Text> : <>
        <Choices label="Share with" value={email} onChange={setEmail} options={users.map((u) => [u.email, `${u.name} (${u.email})`])} />
        <Choices label="Access" value={role} onChange={setRole} options={[['viewer', 'Viewer'], ['editor', 'Editor']]} />
        {target.type === 'folder' && <Text look="small" muted>They also see everything inside, including subfolders.</Text>}
      </>}
      <Buttons><Button look="ghost" label="Cancel" onPress={onClose} /><Button label="Share" busy={busy} disabled={!email} onPress={share} /></Buttons>
    </Sheet>
  )
}
