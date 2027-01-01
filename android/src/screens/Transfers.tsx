import { View } from 'react-native'
import { formatBytes } from '../api'
import Native from '../native/NativeUniDrive'
import { fail, transfers, type Transfer } from '../store'
import { Bar, Button, Empty, Header, Icon, IconButton, List, Page, Row, useTheme } from '../ui'

const going = (t: Transfer) => t.state === 'waiting' || t.state === 'running'
const percent = (t: Transfer) => (t.total > 0 ? Math.round((t.done / t.total) * 100) : 0)
function describe(t: Transfer) {
  if (t.state === 'waiting') return 'Waiting'
  if (t.state === 'running') return t.total > 0 ? `${percent(t)}% · ${formatBytes(t.done)} of ${formatBytes(t.total)}` : formatBytes(t.done)
  if (t.state === 'failed') return t.error || 'Failed'
  if (t.state === 'cancelled') return 'Cancelled'
  return t.upload ? 'Uploaded' : 'Saved in Downloads/UniDrive'
}

export default function Transfers({ onBack }: { onBack: () => void }) {
  const { c } = useTheme()
  const list = transfers.use()
  return (
    <>
      <Header title="Transfers" onBack={onBack} />
      <Page>
        {list.length === 0 ? <Empty title="No transfers" text="Uploads and downloads appear here. They keep going when you leave the app." /> : <List>{[...list].reverse().map((t) => (
          <View key={t.id}>
            <Row left={<Icon name={t.upload ? 'upload' : 'download'} color={t.state === 'failed' ? c.error : c.muted} />} title={t.name} sub={describe(t)} lines={2}
              onPress={!t.upload && t.state === 'done' ? () => { Native.openDownloaded(t.id).catch(fail) } : undefined} right={going(t) && <IconButton icon="close" label={`Cancel ${t.name}`} color={c.muted} onPress={() => Native.cancel(t.id)} />} />
            {t.state === 'running' && <View style={{ paddingHorizontal: 16, paddingBottom: 12, paddingTop: 6 }}><Bar value={percent(t)} /></View>}
          </View>
        ))}</List>}
        {list.some((t) => !going(t)) && <Button look="ghost" label="Clear finished" onPress={() => Native.clearFinished()} />}
      </Page>
    </>
  )
}

/** One line above the tabs while something is moving. */
export function TransferLine({ onPress }: { onPress: () => void }) {
  const { c } = useTheme()
  const active = transfers.use().filter(going)
  if (!active.length) return null
  const now = active.find((t) => t.state === 'running') ?? active[0]
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.surface }}>
      <Row label="Show transfers" left={<Icon name={now.upload ? 'upload' : 'download'} color={c.link} />} title={now.name} sub={`${describe(now)}${active.length > 1 ? ` · ${active.length - 1} more` : ''}`} onPress={onPress} />
    </View>
  )
}
