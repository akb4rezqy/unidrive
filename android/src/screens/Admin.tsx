import { useState } from 'react'
import { api, formatBytes } from '../api'
import { useData } from '../hooks'
import Native from '../native/NativeUniDrive'
import { fail, say } from '../store'
import { Busy, Button, Buttons, Empty, Field, Header, List, Notice, Page, Row, Section, Sheet, Text, Toggle } from '../ui'

type Person = { id: string; name: string; email: string; role: string; storageQuotaBytes: string | null; usedBytes: string }
type Data = { registrationOpen: boolean | null; registrationQuota: number | null; sharedPool: boolean; users: Person[] }
type Google = { clientId?: string; redirectUri?: string; hasSecret?: boolean; defaultRedirectUri: string }

export default function Admin({ onBack }: { onBack: () => void }) {
  const { data, error, load } = useData(async () => {
    const [s, google] = await Promise.all([api<Data>('/system/admin-settings'), api<Google>('/system/google-config')])
    return { ...s, google }
  })
  const [limit, setLimit] = useState<'accounts' | Person | null>(null); const [google, setGoogle] = useState(false)
  const put = async (json: object, done: string) => { try { await api('/system/admin-settings', { method: 'PUT', json }); say(done); await load() } catch (e) { fail(e) } }
  return (
    <>
      <Header title="Admin" onBack={onBack} />
      {!data ? (error ? <Empty title="Could not load" text={error}><Button look="ghost" label="Try again" onPress={load} /></Empty> : <Busy />) : (
        <Page onRefresh={load}>
          <Section title="Accounts">
            <Toggle label="Allow new accounts" value={data.registrationOpen ?? true} onChange={(v) => put({ registrationOpen: v }, 'Registration setting saved.')} />
            <Toggle label="Shared pool" hint="Users store files in the admin’s accounts. Files stay visible only to the person who uploaded them." value={data.sharedPool} onChange={(v) => put({ sharedPool: v }, 'Shared pool updated.')} />
            <List><Row title="Most user accounts" sub={data.registrationQuota ? String(data.registrationQuota) : 'No limit'} onPress={() => setLimit('accounts')} /></List>
          </Section>
          <Section title="Users and quotas">
            <List>{data.users.map((u) => <Row key={u.id} lines={2} title={`${u.name} · ${u.email}`} sub={`${u.role === 'admin' ? 'Admin' : 'User'} · ${formatBytes(u.usedBytes)} used · ${u.storageQuotaBytes ? `limit ${formatBytes(u.storageQuotaBytes)}` : 'no limit'}`} onPress={() => setLimit(u)} />)}</List>
          </Section>
          <Section title="Google sign-in and Drive">
            <Text muted>{data.google.clientId ? 'Configured.' : 'Not configured yet.'}</Text>
            <Button look="ghost" label="Edit Google OAuth" onPress={() => setGoogle(true)} />
          </Section>
          <Section title="Database backup">
            <Text muted>Restoring a backup is only possible on the web.</Text>
            <Button look="ghost" icon="download" label="Download backup" onPress={() => { Native.download('/system/backup', 'unidrive-backup.json', null); say('Downloading the backup.') }} />
          </Section>
        </Page>
      )}
      {limit && data && <LimitSheet key={limit === 'accounts' ? limit : limit.id} person={limit === 'accounts' ? null : limit} now={data.registrationQuota} onClose={() => setLimit(null)} onDone={() => { setLimit(null); load() }} />}
      {google && data && <GoogleSheet now={data.google} onClose={() => setGoogle(false)} onDone={() => { setGoogle(false); load() }} />}
    </>
  )
}

function LimitSheet({ person, now, onClose, onDone }: { person: Person | null; now: number | null; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState(person ? (person.storageQuotaBytes ? String(Number(person.storageQuotaBytes) / 1024 ** 3) : '') : now ? String(now) : '')
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const save = async () => {
    const n = value.trim() ? Number(value.trim().replace(',', '.')) : null
    if (n !== null && !(n > 0 && (person || Number.isInteger(n)))) return setError(person ? 'Enter a number greater than 0.' : 'Enter a whole number greater than 0.')
    setBusy(true)
    try {
      if (person) await api(`/system/users/${person.id}/quota`, { method: 'PATCH', json: { quotaGb: n } })
      else await api('/system/admin-settings', { method: 'PUT', json: { registrationQuota: n } })
      say('Limit saved.'); onDone()
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <Sheet title={person ? `Space for ${person.name}` : 'Most user accounts'} onClose={onClose}>
      <Field label={person ? 'Limit in GB (blank for no limit)' : 'Number of accounts (blank for no limit)'} keyboardType={person ? 'decimal-pad' : 'number-pad'} value={value} onChangeText={setValue} placeholder="No limit" />
      {!!error && <Notice bad text={error} />}
      <Buttons><Button look="ghost" label="Cancel" onPress={onClose} /><Button label="Save" busy={busy} onPress={save} /></Buttons>
    </Sheet>
  )
}

function GoogleSheet({ now, onClose, onDone }: { now: Google; onClose: () => void; onDone: () => void }) {
  const [id, setId] = useState(now.clientId ?? ''); const [secret, setSecret] = useState(''); const [uri, setUri] = useState(now.redirectUri ?? now.defaultRedirectUri)
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true); setError('')
    try { await api('/system/google-config', { method: 'POST', json: { clientId: id.trim(), clientSecret: secret.trim() || undefined, redirectUri: uri.trim() || undefined } }); say('Google configuration saved.'); onDone() } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  const plain = { autoCapitalize: 'none', autoCorrect: false } as const
  return (
    <Sheet title="Google OAuth" onClose={onClose}>
      <Field label="Client ID" value={id} onChangeText={setId} {...plain} />
      <Field label={now.hasSecret ? 'Client secret (blank keeps the current one)' : 'Client secret'} value={secret} onChangeText={setSecret} secureTextEntry {...plain} />
      <Field label="Redirect URI" value={uri} onChangeText={setUri} keyboardType="url" {...plain} />
      {!!error && <Notice bad text={error} />}
      <Buttons><Button look="ghost" label="Cancel" onPress={onClose} /><Button label="Save" busy={busy} disabled={!id.trim() || (!now.hasSecret && !secret.trim())} onPress={save} /></Buttons>
    </Sheet>
  )
}
