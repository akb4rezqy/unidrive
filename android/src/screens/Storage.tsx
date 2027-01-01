import { useState } from 'react'
import { api, formatBytes } from '../api'
import { useData, useForeground } from '../hooks'
import Native from '../native/NativeUniDrive'
import { fail, say } from '../store'
import { Bar, Busy, Button, Buttons, Card, Choices, Confirm, Empty, Field, Header, Notice, Page, Section, Sheet, Text, Toggle } from '../ui'

type Account = { id: string; provider: string; email: string; totalBytes: string | null; usedBytes: string }
type Summary = { totalBytes: string; usedBytes: string; availableBytes: string; accounts: Account[] }
type Mode = 'most_available' | 'round_robin' | 'priority'
const percent = (used: string, total: string | null) => (Number(total) ? (Number(used) / Number(total)) * 100 : 0)

export default function Storage({ onBack }: { onBack: () => void }) {
  const { data, setData, error, load } = useData(async () => {
    const [s, p] = await Promise.all([api<Summary>('/storage/summary'), api<{ policy: { mode: Mode } }>('/storage/routing-policy')])
    return { ...s, mode: p.policy.mode }
  })
  const [syncing, setSyncing] = useState(false); const [s3, setS3] = useState(false); const [leaving, setLeaving] = useState<Account | null>(null)
  // Connecting Google Drive happens in the browser; the new account is here on return.
  useForeground(load)
  const connect = async () => { try { await Native.browse((await api<{ url: string }>('/connected-accounts/google/connect-url')).url) } catch (e) { fail(e) } }
  const sync = async () => {
    setSyncing(true)
    try {
      const r = await api<{ results: Record<string, number>[]; errors: { message: string }[] }>('/files/sync-google', { method: 'POST', json: {} })
      const sum = (...keys: string[]) => r.results.reduce((n, x) => n + keys.reduce((m, k) => m + (x[k] ?? 0), 0), 0)
      say(`Sync done: ${sum('created', 'foldersCreated')} added, ${sum('updated', 'foldersUpdated')} updated, ${sum('deleted', 'foldersDeleted')} removed.${r.errors.length ? ` Failed for ${r.errors.length}: ${r.errors[0].message}` : ''}`)
      await load()
    } catch (e) { fail(e) } finally { setSyncing(false) }
  }
  const setMode = async (mode: Mode) => {
    const old = data?.mode
    setData((d) => d && { ...d, mode })
    try { await api('/storage/routing-policy', { method: 'PATCH', json: { mode } }); say('Upload rule saved.') } catch (e) { fail(e); if (old) setData((d) => d && { ...d, mode: old }) }
  }
  return (
    <>
      <Header title="Storage" onBack={onBack} />
      {!data ? (error ? <Empty title="Could not load" text={error}><Button look="ghost" label="Try again" onPress={load} /></Empty> : <Busy />) : (
        <Page onRefresh={load}>
          <Card>
            <Text look="title">{formatBytes(data.availableBytes)} free</Text>
            <Bar value={percent(data.usedBytes, data.totalBytes)} />
            <Text look="small" muted>{formatBytes(data.usedBytes)} used of {formatBytes(data.totalBytes)}</Text>
          </Card>
          <Section title="Accounts">
            {data.accounts.length === 0 && <Text muted>Connect Google Drive or an S3 bucket to start uploading.</Text>}
            {data.accounts.map((a) => (
              <Card key={a.id}>
                <Text look="strong" numberOfLines={2}>{a.email}</Text>
                <Bar value={percent(a.usedBytes, a.totalBytes)} />
                <Text look="small" muted>{a.provider === 's3' ? 'S3 bucket' : 'Google Drive'} · {formatBytes(a.usedBytes)} used{a.totalBytes ? ` of ${formatBytes(a.totalBytes)}` : ', no limit'}</Text>
                {a.email !== 'Shared pool' && <Button look="danger" label="Disconnect" style={{ alignSelf: 'flex-start' }} onPress={() => setLeaving(a)} />}
              </Card>
            ))}
            <Button label="Connect Google Drive" onPress={connect} />
            <Button look="ghost" label="Connect S3 bucket" onPress={() => setS3(true)} />
            {data.accounts.some((a) => a.provider === 'google_drive' && a.email !== 'Shared pool') && <Button look="ghost" label="Sync Drive" busy={syncing} onPress={sync} />}
          </Section>
          <Choices label="Where new files go" value={data.mode} onChange={setMode} options={[['most_available', 'Most free space'], ['round_robin', 'Round robin'], ['priority', 'Priority order']]} />
          <Text look="small" muted>Files uploaded into a folder follow that folder’s account.</Text>
        </Page>
      )}
      {leaving && <Confirm onClose={() => setLeaving(null)} ask={{ title: 'Disconnect this account?', yes: 'Disconnect', text: `Files on ${leaving.email} will no longer appear in UniDrive.`, run: () => api(`/connected-accounts/${leaving.id}`, { method: 'DELETE' }).then(load).catch(fail) }} />}
      {s3 && <S3Sheet onClose={() => setS3(false)} onDone={() => { setS3(false); say('S3 bucket connected.'); load() }} />}
    </>
  )
}

function S3Sheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ name: '', bucket: '', region: '', endpoint: '', accessKeyId: '', secretAccessKey: '', gb: '' })
  const [pathStyle, setPathStyle] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const field = (key: keyof typeof v, label: string, more: object = {}) => <Field label={label} value={v[key]} autoCapitalize="none" autoCorrect={false} onChangeText={(t) => setV((x) => ({ ...x, [key]: t }))} {...more} />
  const gb = v.gb.trim().replace(',', '.')
  const submit = async () => {
    if (gb && !(Number(gb) > 0)) return setError('The space limit must be a number greater than 0.')
    setBusy(true); setError('')
    const t = (s: string) => s.trim()
    try {
      await api('/connected-accounts/s3', { method: 'POST', json: { name: t(v.name), bucket: t(v.bucket), region: t(v.region), endpoint: t(v.endpoint), accessKeyId: t(v.accessKeyId), secretAccessKey: t(v.secretAccessKey), forcePathStyle: pathStyle, quotaBytes: gb ? String(Math.round(Number(gb) * 1024 ** 3)) : null } })
      onDone()
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <Sheet title="Connect S3 bucket" onClose={onClose}>
      {field('name', 'Account name', { autoCapitalize: 'sentences' })}{field('bucket', 'Bucket')}{field('region', 'Region', { placeholder: 'ap-southeast-1' })}
      {field('endpoint', 'Endpoint (leave blank for AWS S3)', { keyboardType: 'url' })}{field('accessKeyId', 'Access key ID')}{field('secretAccessKey', 'Secret access key', { secureTextEntry: true })}
      {field('gb', 'Space limit in GB (optional)', { keyboardType: 'decimal-pad', placeholder: 'No limit' })}
      <Toggle label="Use path-style addresses" hint="Common for MinIO and custom endpoints" value={pathStyle} onChange={setPathStyle} />
      {!!error && <Notice bad text={error} />}
      <Buttons><Button look="ghost" label="Cancel" onPress={onClose} /><Button label="Connect bucket" busy={busy} disabled={![v.name, v.bucket, v.region, v.accessKeyId, v.secretAccessKey].every((x) => x.trim())} onPress={submit} /></Buttons>
    </Sheet>
  )
}
