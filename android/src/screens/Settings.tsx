import { useEffect, useState } from 'react'
import { api, formatDate, formatTime } from '../api'
import { useData } from '../hooks'
import Native from '../native/NativeUniDrive'
import { fail, say, session, updateSession } from '../store'
import { Busy, Button, Buttons, Card, Choices, Confirm, Field, Header, List, Notice, Page, Row, Section, Sheet, Text, Toggle, useTheme } from '../ui'

type Key = { id: string; name: string; keyPrefix: string; status: string; lastUsedAt: string | null; expiresAt: string | null }
type Log = { id: string; action: string; metadata: unknown; createdAt: string }
const actionLabel: Record<string, string> = {
  CREATE_FOLDER: 'Created folder', UPDATE_FOLDER: 'Updated folder', DELETE_FOLDER: 'Deleted folder', UPDATE_FILE: 'Updated file', MOVE_FILES: 'Moved files',
  TRASH_FILE: 'Moved file to trash', RESTORE_FILE: 'Restored file', PERMANENT_DELETE_FILE: 'Permanently deleted file', UPLOAD_FILE: 'Uploaded file',
}
const nameIn = (m: unknown) => { try { return ((typeof m === 'string' ? JSON.parse(m) : m) as { name?: string } | null)?.name ?? '' } catch { return '' } }

export default function Settings({ onBack }: { onBack: () => void }) {
  const { c } = useTheme()
  const s = session.use()!
  const { data, error, load } = useData(async () => {
    const [k, l] = await Promise.all([api<{ apiKeys: Key[] }>('/api-keys'), api<{ logs: Log[] }>('/audit-logs')])
    return { keys: k.apiKeys, logs: l.logs }
  })
  const [canLock, setCanLock] = useState(false); const [adding, setAdding] = useState(false); const [secret, setSecret] = useState(''); const [revoking, setRevoking] = useState<Key | null>(null); const [all, setAll] = useState(false)
  useEffect(() => { Native.canLock().then(setCanLock) }, [])
  // Turning the lock on or off both need the person's own fingerprint or screen lock.
  const setLock = async (lock: boolean) => { if (await Native.unlock()) updateSession({ lock }) }
  return (
    <>
      <Header title="Settings" onBack={onBack} />
      <Page onRefresh={load}>
        <Choices label="Appearance" value={s.theme ?? 'system'} onChange={(v) => updateSession({ theme: v === 'system' ? null : v })} options={[['system', 'Same as the phone'], ['light', 'Light'], ['dark', 'Dark']]} />
        <Section title="Security">
          {canLock || s.lock ? <Toggle label="Lock the app" hint="Ask for your fingerprint or screen lock to open UniDrive" value={s.lock} onChange={setLock} /> : <Text muted>Set a screen lock on this phone to be able to lock the app.</Text>}
        </Section>
        {!!error && <Notice bad text={error} />}
        {!data ? !error && <Busy /> : <>
          <Section title="API keys">
            <Text muted>For uploading from other apps and scripts.</Text>
            {data.keys.length > 0 && <List>{data.keys.map((k) => (
              <Row key={k.id} title={k.name} sub={`${k.keyPrefix}… · ${k.status === 'revoked' ? 'Revoked' : k.expiresAt ? `Until ${formatDate(k.expiresAt)}` : 'Active'} · ${k.lastUsedAt ? `Used ${formatDate(k.lastUsedAt)}` : 'Never used'}`} lines={2}
                right={k.status !== 'revoked' && <Button look="danger" label="Revoke" onPress={() => setRevoking(k)} />} />
            ))}</List>}
            <Button look="ghost" icon="plus" label="Create API key" onPress={() => setAdding(true)} />
          </Section>
          <Section title="Activity">
            {data.logs.length === 0 ? <Text muted>No activity yet.</Text> : <List>{data.logs.slice(0, all ? undefined : 8).map((l) => <Row key={l.id} title={`${actionLabel[l.action] ?? l.action}${nameIn(l.metadata) ? `: ${nameIn(l.metadata)}` : ''}`} sub={formatTime(l.createdAt)} />)}</List>}
            {!all && data.logs.length > 8 && <Button look="ghost" label="Show all" onPress={() => setAll(true)} />}
          </Section>
        </>}
        <Text look="small" muted style={{ textAlign: 'center' }}>UniDrive {s.version}{'\n'}{s.server}</Text>
      </Page>
      {adding && <KeySheet onClose={() => setAdding(false)} onDone={(text) => { setAdding(false); setSecret(text); load() }} />}
      {!!secret && (
        <Sheet title="Save your API key now" onClose={() => undefined}>
          <Text muted>This key is shown only once.</Text>
          <Card style={{ backgroundColor: c.surface }}><Text selectable style={{ fontFamily: 'monospace' }}>{secret}</Text></Card>
          <Buttons><Button look="ghost" label="Close" onPress={() => setSecret('')} /><Button label="Copy and close" onPress={() => { Native.copy(secret); setSecret(''); say('API key copied.') }} /></Buttons>
        </Sheet>
      )}
      {revoking && <Confirm onClose={() => setRevoking(null)} ask={{ title: 'Revoke this API key?', yes: 'Revoke', text: `Apps using “${revoking.name}” stop working immediately.`, run: () => api(`/api-keys/${revoking.id}`, { method: 'DELETE' }).then(load).catch(fail) }} />}
    </>
  )
}

function KeySheet({ onClose, onDone }: { onClose: () => void; onDone: (secret: string) => void }) {
  const [name, setName] = useState(''); const [days, setDays] = useState<'0' | '30' | '90' | '365'>('0'); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const create = async () => {
    setBusy(true); setError('')
    try { onDone((await api<{ secret: string }>('/api-keys', { method: 'POST', json: { name: name.trim(), expiresAt: days === '0' ? null : new Date(Date.now() + Number(days) * 864e5).toISOString() } })).secret) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <Sheet title="Create API key" onClose={onClose}>
      <Field label="Key name" placeholder="Backup script" maxLength={191} value={name} onChangeText={setName} />
      <Choices label="Expires" value={days} onChange={setDays} options={[['0', 'Never'], ['30', 'In 30 days'], ['90', 'In 90 days'], ['365', 'In one year']]} />
      {!!error && <Notice bad text={error} />}
      <Buttons><Button look="ghost" label="Cancel" onPress={onClose} /><Button label="Create" busy={busy} disabled={!name.trim()} onPress={create} /></Buttons>
    </Sheet>
  )
}
