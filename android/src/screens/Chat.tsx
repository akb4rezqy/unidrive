import { useEffect, useRef, useState } from 'react'
import { AppState, FlatList, KeyboardAvoidingView, TextInput, View } from 'react-native'
import { api, formatTime } from '../api'
import { useBack, useData } from '../hooks'
import { fail, session } from '../store'
import { Busy, Button, Empty, Header, IconButton, Row, Text, useTheme } from '../ui'

type Person = { id: string; name: string; email: string }
type Message = { id: string; fromUserId: string; body: string; createdAt: string }

/** Asks again every few seconds while the app is in front, one request at a time. */
function usePolling(run: () => Promise<unknown>, key: string) {
  const latest = useRef(run); latest.current = run
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>, stopped = false
    const next = () => { timer = setTimeout(async () => { if (AppState.currentState === 'active') await latest.current().catch(() => undefined); if (!stopped) next() }, 4000) }
    next()
    return () => { stopped = true; clearTimeout(timer) }
  }, [key])
}

export default function Chat() {
  const { data, setData, error, load } = useData(() => api<{ conversations: { user: Person; lastMessage: Message | null }[] }>('/chat/conversations').then((r) => r.conversations))
  const [open, setOpen] = useState<Person | null>(null)
  usePolling(async () => { if (!open) setData((await api('/chat/conversations')).conversations) }, open?.id ?? '')
  if (open) return <Talk key={open.id} person={open} onClose={() => { setOpen(null); load() }} />
  return (
    <>
      <Header title="Chat" />
      {!data ? (error ? <Empty title="Could not load" text={error}><Button look="ghost" label="Try again" onPress={load} /></Empty> : <Busy />) : (
        <FlatList data={data} keyExtractor={(x) => x.user.id} ListEmptyComponent={<Empty title="Nobody else here yet" text="People who have an account on this server appear here." />}
          renderItem={({ item }) => <Row title={item.user.name} sub={item.lastMessage?.body ?? 'No messages yet'} onPress={() => setOpen(item.user)} />} />
      )}
    </>
  )
}

function Talk({ person, onClose }: { person: Person; onClose: () => void }) {
  const { c } = useTheme()
  const me = session.use()?.user?.id
  const [messages, setMessages] = useState<Message[] | null>(null); const [error, setError] = useState('')
  const [draft, setDraft] = useState(''); const [sending, setSending] = useState(false)
  const turn = useRef(0)
  useBack(() => { onClose(); return true })
  const load = async () => {
    const mine = ++turn.current
    const r = await api<{ messages: Message[] }>(`/chat/with/${person.id}`)
    if (mine === turn.current) { setMessages(r.messages); setError('') }
  }
  useEffect(() => { load().catch((e) => setError(e.message)) }, []) // eslint-disable-line
  usePolling(load, person.id)
  const send = async () => {
    const body = draft.trim()
    if (!body || sending) return
    setSending(true)
    try {
      const { message } = await api<{ message: Message }>('/chat', { method: 'POST', json: { toUserId: person.id, body } })
      turn.current++
      setDraft(''); setMessages((m) => [...(m ?? []).filter((x) => x.id !== message.id), message])
    } catch (e) { fail(e) } finally { setSending(false) }
  }
  return (
    <>
      <Header title={person.name} onBack={onClose} />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        {!messages ? <View style={{ flex: 1 }}>{error ? <Empty title="Could not load" text={error} /> : <Busy />}</View> : messages.length === 0 ? <View style={{ flex: 1 }}><Empty title="No messages yet" text="Say hello." /></View> : (
          <FlatList inverted data={[...messages].reverse()} keyExtractor={(m) => m.id} contentContainerStyle={{ padding: 16, gap: 8 }} renderItem={({ item }) => {
            const mine = item.fromUserId === me
            return (
              <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '80%', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: mine ? c.primary : c.hover }}>
                <Text selectable color={mine ? '#fff' : undefined}>{item.body}</Text>
                <Text look="small" color={mine ? 'rgba(255,255,255,.85)' : c.muted} style={{ fontSize: 11, lineHeight: 15 }}>{formatTime(item.createdAt)}</Text>
              </View>
            )
          }} />
        )}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, paddingLeft: 12, paddingRight: 4, paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.border }}>
          <TextInput accessibilityLabel="Message" placeholder={`Message ${person.name}…`} placeholderTextColor={c.muted} cursorColor={c.link} value={draft} onChangeText={setDraft} multiline style={{ flex: 1, minHeight: 44, maxHeight: 120, fontSize: 16, color: c.text, borderWidth: 1, borderColor: c.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10 }} />
          <IconButton icon="send" label="Send" color={draft.trim() && !sending ? c.link : c.muted} onPress={send} />
        </View>
      </KeyboardAvoidingView>
    </>
  )
}
