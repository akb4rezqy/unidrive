import { useEffect, useRef, useState } from 'react'
import { Appearance, AppState, Keyboard, Linking, Pressable, StatusBar, View, useColorScheme } from 'react-native'
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context'
import { api, type Login, type User } from './api'
import { FolderPicker } from './folders'
import { useBack } from './hooks'
import Native from './native/NativeUniDrive'
import Admin from './screens/Admin'
import Chat from './screens/Chat'
import Files from './screens/Files'
import Notes from './screens/Notes'
import Settings from './screens/Settings'
import Shared from './screens/Shared'
import { ServerScreen, SignIn, keepLogin } from './screens/SignIn'
import Storage from './screens/Storage'
import Transfers, { TransferLine } from './screens/Transfers'
import Trash from './screens/Trash'
import { forgetLogin, listen, loadSession, say, session, sharedFiles, updateSession } from './store'
import { Button, Confirm, Header, Icon, List, Logo, Page, Row, Text, Theme, Toast, palettes, useTheme, type IconName } from './ui'

const LOCK_AFTER = 60_000
const GOOGLE_WAIT = 15 * 60_000

export default function App() {
  const s = session.use()
  useEffect(() => { loadSession().catch((e) => say(e.message)); return listen() }, [])
  // The choice also reaches the parts drawn by Android itself: the viewer, dialogs and the keyboard.
  useEffect(() => { if (s) Appearance.setColorScheme(s.theme ?? 'unspecified') }, [s?.theme, !s]) // eslint-disable-line
  const phone = useColorScheme()
  const dark = (s?.theme ?? phone) === 'dark'
  const c = palettes[dark ? 'dark' : 'light']
  return (
    <SafeAreaProvider>
      <Theme.Provider value={{ c, dark }}>
        <StatusBar barStyle={dark || (s && !s.user) ? 'light-content' : 'dark-content'} />
        <View style={{ flex: 1, backgroundColor: c.bg }}>{s && <Gate />}</View>
      </Theme.Provider>
    </SafeAreaProvider>
  )
}

function Gate() {
  const s = session.use()!
  const insets = useSafeAreaInsets()
  const signedIn = !!(s.server && s.refresh && s.user)
  const google = useGoogleReturn()
  const [locked, setLocked] = useState(signedIn && s.lock)
  const left = useRef(0)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') left.current = Date.now()
      else if (state === 'active' && left.current) {
        if (session.get()?.lock && Date.now() - left.current > LOCK_AFTER) setLocked(true)
        left.current = 0
      }
    })
    return () => sub.remove()
  }, [])
  useEffect(() => { if (signedIn) api<{ user: User }>('/auth/me').then((r) => updateSession({ user: r.user })).catch(() => undefined) }, [signedIn])
  return (
    <>
      {!s.server ? <ServerScreen /> : !signedIn ? <SignIn google={google} /> : locked ? <Locked onOpen={() => setLocked(false)} /> : <Home />}
      <Toast bottom={insets.bottom + (signedIn && !locked ? 140 : 20)} />
    </>
  )
}

/** Finishes a Google sign-in that this app started, when the browser hands the address back. */
function useGoogleReturn() {
  const [error, setError] = useState('')
  useEffect(() => {
    const take = async (url: string | null) => {
      const s = session.get()
      if (!url || !s?.server || !url.startsWith(`${s.server}/google-auth?`)) return
      if (s.user || Date.now() - s.google > GOOGLE_WAIT) return
      await updateSession({ google: 0 })
      const value = (key: string) => { const m = new RegExp(`[?&]${key}=([^&#]*)`).exec(url); return m ? decodeURIComponent(m[1]) : null }
      const token = value('token')
      if (!token) return setError(value('reason') === 'registration_disabled' ? 'Registration is closed on this server.' : 'Google sign-in failed. Try again.')
      try { await keepLogin(await api<Login>('/auth/google/exchange', { method: 'POST', json: { token } })); setError('') } catch (e) { setError((e as Error).message) }
    }
    Linking.getInitialURL().then(take)
    const sub = Linking.addEventListener('url', (e) => take(e.url))
    return () => sub.remove()
  }, [])
  return error
}

function Locked({ onOpen }: { onOpen: () => void }) {
  const { c } = useTheme()
  const unlock = async () => { if (await Native.unlock()) onOpen() }
  useEffect(() => { unlock() }, []) // eslint-disable-line
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, padding: 24 }}>
      <Logo size={56} color={c.link} /><Text look="heading">UniDrive is locked</Text><Button label="Unlock" onPress={unlock} />
    </View>
  )
}

type Tab = 'files' | 'shared' | 'notes' | 'chat' | 'more'
type Sub = 'transfers' | 'trash' | 'storage' | 'settings' | 'admin'
const TABS: [Tab, string][] = [['files', 'Files'], ['shared', 'Shared'], ['notes', 'Notes'], ['chat', 'Chat'], ['more', 'More']]

function Home() {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  const waiting = sharedFiles.use()
  const [tab, setTab] = useState<Tab>('files'); const [page, setPage] = useState<Sub | null>(null); const [typing, setTyping] = useState(false)
  useBack(() => { if (tab === 'files') return false; if (page) setPage(null); else setTab('files'); return true }, tab !== 'files')
  useEffect(() => { const subs = [Keyboard.addListener('keyboardDidShow', () => setTyping(true)), Keyboard.addListener('keyboardDidHide', () => setTyping(false))]; return () => subs.forEach((x) => x.remove()) }, [])
  const back = () => setPage(null)
  const show = (p: Sub) => { setTab('more'); setPage(p) }
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1, display: tab === 'files' ? 'flex' : 'none' }}><Files active={tab === 'files'} /></View>
      {tab !== 'files' && <View style={{ flex: 1 }}>
        {tab === 'shared' ? <Shared /> : tab === 'notes' ? <Notes /> : tab === 'chat' ? <Chat />
          : page === 'transfers' ? <Transfers onBack={back} /> : page === 'trash' ? <Trash onBack={back} /> : page === 'storage' ? <Storage onBack={back} />
          : page === 'settings' ? <Settings onBack={back} /> : page === 'admin' ? <Admin onBack={back} /> : <More onOpen={setPage} />}
      </View>}
      {!typing && page !== 'transfers' && <TransferLine onPress={() => show('transfers')} />}
      {!typing && (
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', paddingBottom: insets.bottom, borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.bg }}>
          {TABS.map(([key, label]) => {
            const on = key === tab
            return (
              <Pressable key={key} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: on }} onPress={() => { setTab(key); setPage(null) }} android_ripple={{ color: c.hover, borderless: true }} style={{ flex: 1, height: 58, alignItems: 'center', justifyContent: 'center', gap: 3 }}>
                <Icon name={key} size={22} color={on ? c.link : c.muted} /><Text look="small" color={on ? c.link : c.muted} maxFontSizeMultiplier={1.2} style={{ fontSize: 12, lineHeight: 15, fontWeight: on ? '600' : '400' }}>{label}</Text>
              </Pressable>
            )
          })}
        </View>
      )}
      {waiting.length > 0 && <FolderPicker title="Upload to UniDrive" text={waiting.length === 1 ? `Choose a folder for “${waiting[0]}”.` : `Choose a folder for ${waiting.length} files.`}
        onClose={() => { Native.dropShared(); sharedFiles.set([]) }} onPick={(id, name) => { Native.uploadShared(id); sharedFiles.set([]); say(`Uploading to ${name}.`) }} />}
    </View>
  )
}

function More({ onOpen }: { onOpen: (p: Sub) => void }) {
  const { c } = useTheme()
  const user = session.use()!.user!
  const [asking, setAsking] = useState(false)
  const pages: [Sub, string, IconName][] = [['transfers', 'Transfers', 'transfers'], ['trash', 'Trash', 'trash'], ['storage', 'Storage', 'storage'], ['settings', 'Settings', 'settings'], ...(user.role === 'admin' ? [['admin', 'Admin', 'admin'] as [Sub, string, IconName]] : [])]
  const signOut = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => undefined); await forgetLogin() }
  return (
    <>
      <Header title="More" />
      <Page>
        <View><Text look="heading">{user.name}</Text><Text look="small" muted>{user.email}</Text></View>
        <List>{pages.map(([key, label, icon]) => <Row key={key} left={<Icon name={icon} color={c.muted} />} title={label} onPress={() => onOpen(key)} right={<View style={{ paddingRight: 8 }}><Icon name="next" size={18} color={c.muted} /></View>} />)}</List>
        <Button look="danger" icon="signOut" label="Sign out" onPress={() => setAsking(true)} />
      </Page>
      {asking && <Confirm onClose={() => setAsking(false)} ask={{ title: 'Sign out?', text: 'Transfers that are still running will stop.', yes: 'Sign out', run: signOut }} />}
    </>
  )
}
