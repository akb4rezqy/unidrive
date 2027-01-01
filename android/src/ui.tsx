import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text as RNText, TextInput, View, type StyleProp, type TextInputProps, type TextProps, type ViewStyle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Path, Rect } from 'react-native-svg'
import { toast } from './store'

const light = { bg: '#ffffff', surface: '#f6f8fc', hover: '#eef3fb', text: '#1c2433', muted: '#5c6980', border: '#e2e8f2', primary: '#1b4dd8', link: '#1b4dd8', error: '#d92d20', selected: '#e8edfb', shade: 'rgba(16,32,64,.45)' }
const dark: typeof light = { bg: '#0a0f1c', surface: '#121a2a', hover: '#182238', text: '#f4f7ff', muted: '#9aa7bd', border: '#24304a', primary: '#1b4dd8', link: '#6ea8ff', error: '#ff7a6e', selected: '#15234a', shade: 'rgba(0,0,0,.6)' }
export const palettes = { light, dark }
export const Theme = createContext({ c: light, dark: false })
export const useTheme = () => useContext(Theme)

export const ICON = {
  files: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  shared: 'M9 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 5.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 18.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM8.6 10.5l6.8-3.6M8.6 13.5l6.8 3.6',
  notes: 'M6 3h9l5 5v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v6h6M9 13h6M9 17h6',
  chat: 'M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z',
  trash: 'M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7',
  storage: 'M12 3c4.97 0 9 1.34 9 3s-4.03 3-9 3-9-1.34-9-3 4.03-3 9-3zM3 6v12c0 1.66 4.03 3 9 3s9-1.34 9-3V6M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM8 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  admin: 'M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z',
  more: 'M4 6h16M4 12h16M4 18h16',
  search: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM20 20l-3.8-3.8',
  upload: 'M12 16V5m0 0-4 4m4-4 4 4M4 20h16',
  folderPlus: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 11v5M9.5 13.5h5',
  download: 'M12 4v11m0 0 4-4m-4 4-4-4M4 20h16',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 1 0-5.7-5.7L12 6.6M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 1 0 5.7 5.7L12 17.4',
  invite: 'M15 19a6 6 0 0 0-12 0M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M16 11h6',
  rename: 'M17 3.5a2.1 2.1 0 0 1 3 3L8 18.5l-4 1 1-4z',
  info: 'M12 11v6M12 7.5h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  pin: 'M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10zM12 11.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  extract: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM12 8v7m0 0-3-3m3 3 3-3',
  move: 'M4 8h13m0 0-3.5-3.5M17 8l-3.5 3.5M20 16H7m0 0 3.5 3.5M7 16l3.5-3.5',
  back: 'M19 12H5m0 0 6-6m-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  dots: 'M12 6h.01M12 12h.01M12 18h.01',
  grid: 'M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
  play: 'M8 5v14l11-7z',
  filter: 'M4 6h16M7 12h10M10 18h4',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  plus: 'M12 5v14M5 12h14',
  send: 'M4 12l16-8-6 16-3-6z',
  transfers: 'M8 4v15m0 0-4-4m4 4 4-4M16 20V5m0 0-4 4m4-4 4 4',
  signOut: 'M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M15 8l4 4-4 4M19 12H9',
}
export type IconName = keyof typeof ICON

export function Icon({ name, size = 22, color, width = 1.8 }: { name: IconName; size?: number; color?: string; width?: number }) {
  const { c } = useTheme()
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color ?? c.text} strokeWidth={name === 'dots' ? 2.6 : width} strokeLinecap="round" strokeLinejoin="round">
      <Path d={ICON[name]} />
    </Svg>
  )
}
export const Logo = ({ size = 28, color = '#fff' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 32 32">
    <Path d="M6 4h5.5v13.2a4.5 4.5 0 0 0 9 0V4H26v13.2a10 10 0 0 1-20 0z" fill={color} />
    <Rect x="13.2" y="4" width="5.6" height="3.2" fill={color} opacity={0.45} />
  </Svg>
)

const KIND = {
  folder: { d: ICON.files, light: '#b8860b', dark: '#e0b040' },
  image: { d: 'M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 16l5-5 3 3 3-3 5 5M9 9a1.5 1.5 0 1 0 0-.01', light: '#1e7d46', dark: '#4cc07e' },
  video: { d: 'M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM10 9.5v5l4.5-2.5z', light: '#c0362c', dark: '#f0786e' },
  pdf: { d: 'M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v4h4', light: '#d9480f', dark: '#ff8f5c' },
  archive: { d: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM10 4v4h4V4M10 12h4v4h-4z', light: '#6741d9', dark: '#a78bfa' },
  doc: { d: 'M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v4h4M9.5 13h5M9.5 16.5h5', light: '#1b4dd8', dark: '#6ea8ff' },
}
export const kindOf = (m: string): keyof typeof KIND => (m.startsWith('image/') ? 'image' : m.startsWith('video/') ? 'video' : m === 'application/pdf' ? 'pdf' : /zip|rar|7z|tar|gzip/.test(m) ? 'archive' : 'doc')
export function Tile({ kind, size = 26 }: { kind: keyof typeof KIND; size?: number }) {
  const theme = useTheme()
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={theme.dark ? KIND[kind].dark : KIND[kind].light} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <Path d={KIND[kind].d} />
    </Svg>
  )
}

type Look = 'body' | 'title' | 'heading' | 'strong' | 'small'
const looks = StyleSheet.create({
  body: { fontSize: 15, lineHeight: 21 }, title: { fontSize: 22, lineHeight: 28, fontWeight: '600', letterSpacing: -0.3 },
  heading: { fontSize: 16, lineHeight: 22, fontWeight: '600' }, strong: { fontSize: 15, lineHeight: 21, fontWeight: '500' }, small: { fontSize: 13, lineHeight: 18 },
})
export function Text({ look = 'body', muted, color, style, ...rest }: TextProps & { look?: Look; muted?: boolean; color?: string }) {
  const { c } = useTheme()
  return <RNText {...rest} style={[looks[look], { color: color ?? (muted ? c.muted : c.text) }, style]} />
}

export function Button({ label, onPress, icon, look = 'solid', busy, disabled, style }: { label: string; onPress: () => void; icon?: IconName; look?: 'solid' | 'ghost' | 'danger' | 'dangerSolid'; busy?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
  const { c, dark: isDark } = useTheme()
  const solid = look === 'solid' || look === 'dangerSolid'
  const color = solid ? '#fff' : look === 'danger' ? c.error : c.text
  const fill = look === 'solid' ? c.primary : look === 'dangerSolid' ? '#d92d20' : c.bg
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }} disabled={disabled || busy} onPress={onPress}
      android_ripple={{ color: solid || isDark ? 'rgba(255,255,255,.2)' : 'rgba(27,77,216,.1)' }}
      style={[styles.button, { backgroundColor: fill, borderColor: solid ? fill : c.border, opacity: disabled ? 0.45 : 1 }, style]}>
      {busy ? <ActivityIndicator size="small" color={color} /> : icon && <Icon name={icon} size={18} color={color} />}
      <Text look="strong" color={color} numberOfLines={1} style={{ flexShrink: 1 }}>{label}</Text>
    </Pressable>
  )
}
export function IconButton({ icon, label, onPress, color }: { icon: IconName; label: string; onPress: () => void; color?: string }) {
  const { c } = useTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} android_ripple={{ color: c.border, borderless: true, radius: 22 }} style={styles.iconButton}>
      <Icon name={icon} color={color} />
    </Pressable>
  )
}

export function Field({ label, style, ...rest }: TextInputProps & { label: string }) {
  const { c } = useTheme()
  const [focus, setFocus] = useState(false)
  return (
    <View style={{ gap: 6 }}>
      <Text look="small" muted>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={c.muted} cursorColor={c.link} selectionColor={c.link} {...rest}
        onFocus={(e) => { setFocus(true); rest.onFocus?.(e) }} onBlur={(e) => { setFocus(false); rest.onBlur?.(e) }}
        style={[styles.input, { color: c.text, backgroundColor: c.bg, borderColor: focus ? c.link : c.border }, style]} />
    </View>
  )
}
/** One choice out of a few, all in view. */
export function Choices<T extends string>({ label, value, options, onChange }: { label: string; value: T | null; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  const { c } = useTheme()
  return (
    <View style={{ gap: 6 }} accessibilityRole="radiogroup">
      <Text look="small" muted>{label}</Text>
      <View style={[styles.box, { borderColor: c.border }]}>
        {options.map(([key, text], i) => (
          <Pressable key={key} accessibilityRole="radio" accessibilityState={{ checked: key === value }} onPress={() => onChange(key)} android_ripple={{ color: c.hover }}
            style={[styles.choice, i > 0 && { borderTopWidth: 1, borderTopColor: c.border }]}>
            <Text style={{ flex: 1 }}>{text}</Text>
            {key === value && <Icon name="check" size={20} color={c.link} width={2.2} />}
          </Pressable>
        ))}
      </View>
    </View>
  )
}
export function Toggle({ label, value, onChange, hint }: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
  const { c } = useTheme()
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value }} onPress={() => onChange(!value)} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 48 }}>
      <View style={{ flex: 1 }}><Text>{label}</Text>{hint && <Text look="small" muted>{hint}</Text>}</View>
      <View style={{ width: 44, height: 26, borderRadius: 13, padding: 3, backgroundColor: value ? c.primary : c.border, alignItems: value ? 'flex-end' : 'flex-start' }}>
        <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff' }} />
      </View>
    </Pressable>
  )
}

export function Bar({ value }: { value: number }) {
  const { c } = useTheme()
  return <View style={{ height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: c.border }}><View style={{ height: 6, borderRadius: 3, width: `${Math.max(0, Math.min(100, value))}%`, backgroundColor: c.link }} /></View>
}
export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme()
  return <View style={[styles.box, { padding: 16, gap: 12, borderColor: c.border, backgroundColor: c.bg }, style]}>{children}</View>
}
export function Notice({ text, bad }: { text: string; bad?: boolean }) {
  const { c } = useTheme()
  return <View accessibilityRole="alert" style={[styles.box, { paddingVertical: 10, paddingHorizontal: 14, borderColor: bad ? c.error : c.border, backgroundColor: c.surface }]}><Text look="small">{text}</Text></View>
}
export function Empty({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return <View style={{ paddingVertical: 40, paddingHorizontal: 24, alignItems: 'center', gap: 8 }}><Text look="heading" style={{ textAlign: 'center' }}>{title}</Text>{text && <Text muted style={{ textAlign: 'center' }}>{text}</Text>}{children}</View>
}
export const Busy = () => { const { c } = useTheme(); return <ActivityIndicator style={{ padding: 40 }} color={c.link} size="large" /> }

/** A line in a list: picture, two lines of text, and something to press at the end. */
export function Row({ left, title, sub, right, onPress, onLongPress, selected, lines = 1, label }: { left?: ReactNode; title: string; sub?: string; right?: ReactNode; onPress?: () => void; onLongPress?: () => void; selected?: boolean; lines?: number; label?: string }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border, backgroundColor: selected ? c.selected : c.bg }}>
      <Pressable disabled={!onPress && !onLongPress} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={label} accessibilityState={selected === undefined ? undefined : { selected }} onPress={onPress} onLongPress={onLongPress} android_ripple={{ color: c.hover }}
        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 11, paddingLeft: 16, paddingRight: right ? 4 : 16, minHeight: 60 }}>
        {left}
        <View style={{ flex: 1 }}>
          <Text look="strong" numberOfLines={lines}>{title}</Text>
          {!!sub && <Text look="small" muted numberOfLines={lines > 1 ? 3 : 1}>{sub}</Text>}
        </View>
      </Pressable>
      {right && <View style={{ paddingRight: 8 }}>{right}</View>}
    </View>
  )
}

export function Header({ title, onBack, backLabel = 'Back', right }: { title: string; onBack?: () => void; backLabel?: string; right?: ReactNode }) {
  const { c } = useTheme()
  const top = useSafeAreaInsets().top
  return (
    <View style={{ paddingTop: top, backgroundColor: c.bg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border }}>
      <View style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingLeft: onBack ? 4 : 16, paddingRight: 6, gap: 4 }}>
        {onBack && <IconButton icon="back" label={backLabel} onPress={onBack} />}
        <Text look="title" accessibilityRole="header" numberOfLines={1} style={{ flex: 1, fontSize: onBack ? 19 : 22 }}>{title}</Text>
        {right}
      </View>
    </View>
  )
}
/** A page of cards that scrolls and can be pulled down to load again. */
export function Page({ children, onRefresh, flush }: { children: ReactNode; onRefresh?: () => Promise<unknown>; flush?: boolean }) {
  const { c } = useTheme()
  const [busy, setBusy] = useState(false)
  const pull = async () => { setBusy(true); try { await onRefresh?.() } finally { setBusy(false) } }
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={flush ? { paddingBottom: 24 } : { padding: 16, gap: 18, paddingBottom: 32 }}
        refreshControl={onRefresh && <RefreshControl refreshing={busy} onRefresh={pull} colors={[c.link]} progressBackgroundColor={c.surface} />}>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
export const Section = ({ title, children }: { title: string; children: ReactNode }) => <View style={{ gap: 10 }}><Text look="heading" accessibilityRole="header">{title}</Text>{children}</View>
export function List({ children }: { children: ReactNode }) {
  const { c } = useTheme()
  return <View style={[styles.box, { borderColor: c.border }]}>{children}</View>
}

/** A sheet from the bottom of the screen, for menus, questions and short forms. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <Modal transparent visible animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: c.shade }}>
        <Pressable accessibilityLabel="Close" style={StyleSheet.absoluteFill} onPress={() => { Keyboard.dismiss(); onClose() }} />
        <View style={{ backgroundColor: c.bg, borderTopLeftRadius: 14, borderTopRightRadius: 14, maxHeight: '85%', width: '100%', maxWidth: 560, alignSelf: 'center' }}>
          <Text look="heading" accessibilityRole="header" numberOfLines={2} style={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 12 }}>{title}</Text>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 20 + insets.bottom, gap: 14 }}>{children}</ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}
export type Action = { label: string; icon: IconName; danger?: boolean; run: () => void }
export function Menu({ title, actions, onClose }: { title: string; actions: Action[]; onClose: () => void }) {
  const { c } = useTheme()
  return (
    <Sheet title={title} onClose={onClose}>
      <View style={{ marginHorizontal: -20 }}>
        {actions.map((a) => (
          <Pressable key={a.label} accessibilityRole="button" android_ripple={{ color: c.hover }} onPress={() => { onClose(); a.run() }} style={{ flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 50, paddingHorizontal: 20 }}>
            <Icon name={a.icon} size={21} color={a.danger ? c.error : c.muted} /><Text color={a.danger ? c.error : undefined}>{a.label}</Text>
          </Pressable>
        ))}
      </View>
    </Sheet>
  )
}
export function Buttons({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 10 }}>{children}</View>
}
export type Question = { title: string; text: string; yes: string; run: () => unknown }
export function Confirm({ ask, onClose }: { ask: Question; onClose: () => void }) {
  return (
    <Sheet title={ask.title} onClose={onClose}>
      <Text muted>{ask.text}</Text>
      <Buttons><Button look="ghost" label="Cancel" onPress={onClose} /><Button look="dangerSolid" label={ask.yes} onPress={() => { onClose(); ask.run() }} /></Buttons>
    </Sheet>
  )
}
/** Asks for one line of text, such as a name. */
export function Prompt({ title, label, initial = '', yes, onDone, onClose }: { title: string; label: string; initial?: string; yes: string; onDone: (v: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(initial)
  const input = useRef<TextInput>(null)
  // Android shows the keyboard only once the sheet's own window is there.
  useEffect(() => { const t = setTimeout(() => input.current?.focus(), 150); return () => clearTimeout(t) }, [])
  const { c } = useTheme()
  const done = () => { if (value.trim()) { onClose(); onDone(value.trim()) } }
  return (
    <Sheet title={title} onClose={onClose}>
      <TextInput ref={input} accessibilityLabel={label} placeholder={label} placeholderTextColor={c.muted} value={value} onChangeText={setValue} onSubmitEditing={done} returnKeyType="done" cursorColor={c.link} style={[styles.input, { color: c.text, borderColor: c.link }]} />
      <Buttons><Button look="ghost" label="Cancel" onPress={onClose} /><Button label={yes} disabled={!value.trim()} onPress={done} /></Buttons>
    </Sheet>
  )
}

export function Toast({ bottom }: { bottom: number }) {
  const { c, dark: isDark } = useTheme()
  const now = toast.use()
  useEffect(() => {
    if (!now) return
    const t = setTimeout(() => toast.set(null), 2500 + now.text.length * 45)
    return () => clearTimeout(t)
  }, [now])
  if (!now) return null
  return (
    <Pressable onPress={() => toast.set(null)} accessibilityLiveRegion="polite" style={{ position: 'absolute', left: 12, right: 12, bottom, padding: 14, borderRadius: 8, backgroundColor: isDark ? c.hover : c.text, borderWidth: isDark ? 1 : 0, borderColor: c.border, elevation: 6 }}>
      <Text color="#fff" look="small">{now.text}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: { minHeight: 44, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 6, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, overflow: 'hidden' },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 6, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16 },
  box: { borderWidth: 1, borderRadius: 8, overflow: 'hidden' },
  choice: { flexDirection: 'row', alignItems: 'center', minHeight: 46, paddingHorizontal: 14, paddingVertical: 8 },
})
