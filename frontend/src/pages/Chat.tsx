import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type User } from '../api'

type ChatUser = { id: string; name: string; email: string }
type Message = { id: string; fromUserId: string; toUserId: string; body: string; createdAt: string }
type Conversation = { user: ChatUser; lastMessage: Message | null }

export default function Chat() {
  const [me, setMe] = useState<User | null>(null)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [active, setActive] = useState<ChatUser | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [msg, setMsg] = useState('')
  const bottomRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef<ChatUser | null>(null)
  activeRef.current = active

  const loadConversations = useCallback(() =>
    api<{ conversations: Conversation[] }>('/chat/conversations').then((r) => setConversations(r.conversations)).catch((e) => setMsg(e.message)), [])

  const loadMessages = useCallback((userId: string) =>
    api<{ messages: Message[] }>(`/chat/with/${userId}`).then((r) => setMessages(r.messages)).catch((e) => setMsg(e.message)), [])

  useEffect(() => {
    api<{ user: User }>('/auth/me').then((r) => setMe(r.user)).catch(() => undefined)
    loadConversations()
    const t = window.setInterval(() => {
      loadConversations()
      if (activeRef.current) loadMessages(activeRef.current.id)
    }, 3000)
    return () => window.clearInterval(t)
  }, [loadConversations, loadMessages])

  useEffect(() => { bottomRef.current?.scrollIntoView({ block: 'end' }) }, [messages.length, active?.id])

  const open = (user: ChatUser) => { setActive(user); setMessages([]); loadMessages(user.id) }

  const send = async () => {
    const body = draft.trim()
    if (!body || !active) return
    setDraft('')
    try {
      const r = await api<{ message: Message }>('/chat', { method: 'POST', json: { toUserId: active.id, body } })
      setMessages((m) => [...m, r.message]); loadConversations()
    } catch (e) { setMsg((e as Error).message); setDraft(body) }
  }

  return (
    <main className="page">
      <div className="head">
        <div style={{ display: 'grid', gap: 8 }}><h2>Chat</h2><p className="muted">Messages between registered users on this server.</p></div>
      </div>
      {msg && <div className="alert" role="alert">{msg}</div>}
      <div className="notes-layout">
        <div className="list notes-list">
          {conversations.length === 0 && <div className="empty">No other registered users yet.</div>}
          {conversations.map((c) => (
            <button key={c.user.id} className={`item note-item${c.user.id === active?.id ? ' selected' : ''}`} onClick={() => open(c.user)}>
              <span className="note-item-title">{c.user.name}</span>
              <span className="muted note-item-meta">{c.user.email}</span>
              <span className="muted note-item-preview">{c.lastMessage ? c.lastMessage.body : 'No messages yet'}</span>
            </button>
          ))}
        </div>
        <div className="card chat-panel">
          {active ? (
            <>
              <div className="chat-head"><strong>{active.name}</strong><span className="muted">{active.email}</span></div>
              <div className="chat-messages">
                {messages.length === 0 && <div className="empty">No messages yet. Say hello.</div>}
                {messages.map((m) => (
                  <div key={m.id} className={`chat-bubble${m.fromUserId === me?.id ? ' mine' : ''}`}>
                    <div>{m.body}</div>
                    <div className="chat-time">{new Date(m.createdAt).toLocaleString('en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}</div>
                  </div>
                ))}
                <div ref={bottomRef} />
              </div>
              <div className="chat-compose">
                <input value={draft} placeholder={`Message ${active.name}...`} onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') send() }} />
                <button className="btn sm" disabled={!draft.trim()} onClick={send}>Send</button>
              </div>
            </>
          ) : (
            <div className="empty">Pick a user on the left to start chatting.</div>
          )}
        </div>
      </div>
    </main>
  )
}
