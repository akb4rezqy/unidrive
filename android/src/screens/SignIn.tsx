import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { api, type Login } from '../api'
import Native from '../native/NativeUniDrive'
import { session, updateSession } from '../store'
import { Button, Field, Logo, Notice, Text } from '../ui'

export const keepLogin = (r: Login) => updateSession({ access: r.accessToken, refresh: r.refreshToken, user: r.user, google: 0 })

function Layout({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 + insets.bottom }}>
        <View style={{ backgroundColor: '#1b4dd8', paddingTop: insets.top + 36, paddingBottom: 32, paddingHorizontal: 24, gap: 18 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><Logo /><Text color="#fff" look="heading" style={{ fontSize: 20 }}>UniDrive</Text></View>
          <Text color="#fff" look="title" style={{ fontSize: 26, lineHeight: 32 }}>{title}</Text>
          <Text color="rgba(255,255,255,.9)">{text}</Text>
        </View>
        <View style={{ padding: 24, gap: 18, width: '100%', maxWidth: 480, alignSelf: 'center' }}>{children}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

export function ServerScreen() {
  const s = session.use()!
  const [address, setAddress] = useState(s.suggested); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const go = async () => {
    setBusy(true); setError('')
    try { await updateSession({ server: await Native.checkServer(address.trim()) }) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <Layout title="Connect to your server" text="UniDrive runs on your own server. Enter the address you use in the browser.">
      <Field label="Server address" placeholder="https://drive.example.com" value={address} onChangeText={setAddress} autoCapitalize="none" autoCorrect={false} keyboardType="url" returnKeyType="go" onSubmitEditing={go} />
      {!!error && <Notice bad text={error} />}
      <Button label="Continue" busy={busy} disabled={!address.trim()} onPress={go} />
    </Layout>
  )
}

export function SignIn({ google }: { google: string }) {
  const s = session.use()!
  const [creating, setCreating] = useState(false); const [open, setOpen] = useState(false)
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  useEffect(() => { api<{ open: boolean }>('/auth/registration').then((r) => setOpen(r.open)).catch(() => undefined) }, [])
  const ready = email.trim() && password && (!creating || (name.trim().length > 1 && password.length >= 8))
  const go = async () => {
    if (!ready || busy) return
    setBusy(true); setError('')
    try { await keepLogin(await api<Login>(creating ? '/auth/register' : '/auth/login', { method: 'POST', json: { email: email.trim(), password, ...(creating ? { name: name.trim() } : {}) } })) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  const withGoogle = async () => {
    setError('')
    try {
      const { url } = await api<{ url: string }>('/auth/google/url')
      // Only a sign-in that was started here may finish here.
      await updateSession({ google: Date.now() })
      await Native.browse(url)
    } catch (e) { setError((e as Error).message) }
  }
  return (
    <Layout title={creating ? 'Create account' : 'Sign in'} text={s.server!.replace('https://', '')}>
      {!!(error || google) && <Notice bad text={error || google} />}
      {creating && <Field label="Name" autoComplete="name" value={name} onChangeText={setName} />}
      <Field label="Email" autoComplete="email" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} value={email} onChangeText={setEmail} />
      <Field label={creating ? 'Password (at least 8 characters)' : 'Password'} autoComplete={creating ? 'new-password' : 'current-password'} secureTextEntry value={password} onChangeText={setPassword} returnKeyType="go" onSubmitEditing={go} />
      <Button label={creating ? 'Create account' : 'Sign in'} busy={busy} disabled={!ready} onPress={go} />
      <Button look="ghost" label="Continue with Google" onPress={withGoogle} />
      {s.google > 0 && !google && <Text look="small" muted>If the browser stays on the UniDrive website after Google, open this app’s info in Android settings, choose “Open by default”, allow the link, and try again.</Text>}
      {(open || creating) && <Button look="ghost" label={creating ? 'I already have an account' : 'Create an account'} onPress={() => { setCreating(!creating); setError('') }} />}
      <Button look="ghost" label="Use another server" onPress={() => updateSession({ server: null, google: 0 })} />
    </Layout>
  )
}
