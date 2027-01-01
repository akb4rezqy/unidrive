// A small stand-in for a UniDrive server: the answers the app needs, with made-up data.
const http = require('http'), fs = require('fs'), crypto = require('crypto')
const LOG = process.env.MOCK_LOG
const log = (line) => LOG && fs.appendFileSync(LOG, line + '\n')
if (LOG) fs.writeFileSync(LOG, '')
const day = (n) => new Date(Date.UTC(2026, 11, n, 9)).toISOString()
const account = { id: 'acc1', email: 'storage@example.com', provider: 'google_drive' }
const folders = ['Documents', 'Photos', 'Projects'].map((name, i) => ({ id: 'f' + (i + 1), name, parentId: null, updatedAt: day(16 + i), pinnedAt: i === 0 ? day(20) : null }))
folders.push({ id: 'f4', name: 'Bali', parentId: 'f2', updatedAt: day(20), pinnedAt: null })
const pdf = (() => {
  const text = 'BT /F1 28 Tf 72 700 Td (Quarterly report) Tj ET'
  const parts = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R 3 0 R]/Count 2>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${text.length}>>stream\n${text}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  let out = '%PDF-1.4\n'; const at = []
  parts.forEach((p, i) => { at.push(out.length); out += `${i + 1} 0 obj${p}endobj\n` })
  const xref = out.length
  return Buffer.from(out + `xref\n0 6\n0000000000 65535 f \n${at.map((a) => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`)
})()
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAKAAAAB4BAMAAACHjORcAAAAMFBMVEXHwsifwsjHpMifpMh3wshPwsh3pMhPpMjHhsifhsjHaMifaMh3hshPhsh3aMhPaMg+OIM4AAAAaUlEQVR42u3YwQnAIAxA0Vi6/wBO5QSdwQWKDiCUHAQpvBwlvEsuH8uIZUZf396W24srNg8QCAQCgUDgQfB+krGU3HMUIBAIBAKBwM/6qsn6auoLCAQCgUAgcEN9+fsCAoFAIBAI/DM4AVeJGxPDNRJxAAAAAElFTkSuQmCC', 'base64')
const big = crypto.createHash('sha256').update('x').digest().toString('hex').repeat(50000)
// A photo as a camera makes it: 3 MB, lying on its side, with a small green copy at the start. The big one is red.
const photo = Buffer.concat([Buffer.from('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', 'base64'), Buffer.alloc(3e6)])
const files = [
  { id: 'a1', name: 'quarterly-report.pdf', mimeType: 'application/pdf', data: pdf },
  { id: 'a2', name: 'team-photo.png', mimeType: 'image/png', data: png },
  { id: 'a3', name: 'server-backup.bin', mimeType: 'application/octet-stream', data: Buffer.from(big) },
  { id: 'a4', name: 'camera.jpg', mimeType: 'image/jpeg', data: photo },
].map((f, i) => ({ ...f, folderId: null, createdAt: day(19 - i), connectedAccount: account }))
const view = ({ data, ...f }) => ({ ...f, sizeBytes: String(data.length) })
const user = { id: 'u1', name: 'Demo', email: 'demo@example.com', role: 'admin' }
// The first access token is already old, so the app has to renew it on its first transfer.
let access = 'access-1'
const sessions = {}
const ada = { id: 'u2', name: 'Ada', email: 'ada@example.com' }
const notes = [{ id: 'n1', title: 'Packing list', body: 'Charger\nPassport', updatedAt: day(18) }]
const messages = [{ id: 'm1', fromUserId: 'u2', toUserId: 'u1', body: 'Did the backup finish?', createdAt: day(19) }]
let trash = [], sent = [], apiKeys = [], mode = 'most_available', admin = { registrationOpen: false, registrationQuota: null, sharedPool: false }
let cutDownload = true, loseChunk = true

const body = async (req) => { const parts = []; for await (const p of req) parts.push(p); return Buffer.concat(parts) }

function stream(req, res, file, kind) {
  const total = file.data.length, range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '')
  const from = range ? +range[1] : 0, to = range && range[2] ? Math.min(+range[2], total - 1) : total - 1
  const head = { 'Content-Type': file.mimeType, 'Accept-Ranges': 'bytes', 'Content-Length': to - from + 1, 'Content-Disposition': `${kind}; filename="${file.name}"; filename*=UTF-8''${encodeURIComponent(file.name)}` }
  if (range) head['Content-Range'] = `bytes ${from}-${to}/${total}`
  res.writeHead(range ? 206 : 200, head)
  const part = file.data.subarray(from, to + 1)
  // Once, the line drops in the middle of the big file.
  if (file.id === 'a3' && !range && cutDownload) { cutDownload = false; log('CUT download'); res.write(part.subarray(0, part.length / 2), () => setTimeout(() => res.destroy(), 300)); return }
  res.end(part)
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  if (!url.pathname.startsWith('/api/')) { res.writeHead(404); return res.end() }
  const p = url.pathname.slice(4), key = `${req.method} ${p}`, data = await body(req)
  const json = (value, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)) }
  const input = () => JSON.parse(data.toString() || '{}')
  if (req.headers.range) log(`RANGE ${p} ${req.headers.range}`)
  log(`${key}${url.search} ${(req.headers['content-type'] || '').startsWith('application/json') ? data.toString().slice(0, 300) : data.length}`)
  let m
  if (key === 'GET /health') return json({ status: 'ok' })
  if (key === 'GET /auth/registration') return json({ open: false })
  if (key === 'GET /auth/google/url') return json({ url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test' })
  if (key === 'POST /auth/login') return input().password === 'correct-horse' ? json({ accessToken: access, refreshToken: 'refresh-1', user }) : json({ code: 'AUTH_INVALID_CREDENTIALS', message: 'Invalid email or password.' }, 401)
  if (key === 'POST /auth/refresh') { if (input().refreshToken !== 'refresh-1') return json({ message: 'Invalid refresh token.' }, 401); return json({ accessToken: access }) }
  if ((m = /^GET \/files\/preview\/(\w+)$/.exec(key))) return stream(req, res, files.find((f) => f.id === m[1]), 'inline')
  if (key === 'POST /test/expire') { access = 'access-' + Date.now(); return json({ ok: true }) }
  if (req.headers.authorization !== `Bearer ${access}`) return json({ code: 'AUTH_REQUIRED', message: 'Authentication required.' }, 401)

  if (key === 'GET /auth/me') return json({ user })
  if (key === 'POST /auth/logout') return json({ ok: true })
  if (key === 'GET /folders') return json({ folders })
  if (key === 'GET /files') { const f = url.searchParams.get('folderId'), q = (url.searchParams.get('q') || '').toLowerCase(); return json({ files: files.filter((x) => (!f || x.folderId === f) && x.name.toLowerCase().includes(q)).map(view) }) }
  if ((m = /^POST \/files\/(\w+)\/preview-token$/.exec(key))) return json({ path: `/api/files/preview/${m[1]}`, url: `http://${req.headers.host}/api/files/preview/${m[1]}` }, 201)
  if ((m = /^POST \/files\/(\w+)\/share$/.exec(key))) return json({ url: `http://${req.headers.host}/public/files/abc` })
  // The server has a small picture of one photo only; the app makes the other itself.
  if ((m = /^GET \/files\/(\w+)\/thumbnail$/.exec(key))) return m[1] === 'a2' ? stream(req, res, files.find((f) => f.id === 'a2'), 'inline') : json({ message: 'This file has no thumbnail.' }, 404)
  if ((m = /^GET \/files\/(\w+)\/download$/.exec(key))) return stream(req, res, files.find((f) => f.id === m[1]), 'attachment')
  if (key === 'POST /files/batch-download') { res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="unidrive-download.zip"' }); return res.end('PK-test') }
  const add = (name, mimeType, folderId, content) => { files.unshift({ id: 'n' + files.length, name, mimeType, folderId: folderId || null, createdAt: new Date().toISOString(), connectedAccount: account, data: content }); log(`STORED ${name} ${content.length} ${folderId || 'root'} ${crypto.createHash('sha256').update(content).digest('hex')}`) }
  if (key === 'POST /uploads') {
    const text = data.toString('latin1'), edge = text.slice(0, text.indexOf('\r\n')), fields = {}
    let order = []
    for (const part of text.split(edge).slice(1, -1)) {
      const cut = part.indexOf('\r\n\r\n'), name = / name="([^"]+)"/.exec(part.slice(0, cut))[1]
      fields[name] = part.slice(cut + 4, -2); order.push(name)
    }
    if (order.indexOf('file') !== order.length - 1) return json({ message: 'sizeBytes field must be sent before file field.' }, 400)
    const content = Buffer.from(fields.file, 'latin1')
    if (String(content.length) !== fields.sizeBytes) return json({ message: 'Wrong size.' }, 400)
    add(Buffer.from(fields.fileName, 'latin1').toString(), fields.mimeType, fields.folderId, content)
    return json({ files: [] }, 201)
  }
  if (key === 'POST /uploads/resumable/init') { const id = 's' + Object.keys(sessions).length; sessions[id] = { ...input(), got: Buffer.alloc(0) }; return json({ sessionId: id, provider: 'google_drive', offset: 0 }, 201) }
  if ((m = /^GET \/uploads\/resumable\/status\/(\w+)$/.exec(key))) { const s = sessions[m[1]]; return json({ status: s.got.length === +s.sizeBytes ? 'completed' : 'uploading', offset: String(s.got.length) }) }
  if ((m = /^PUT \/uploads\/resumable\/chunk\/(\w+)$/.exec(key))) {
    const s = sessions[m[1]], r = /bytes (\d+)-(\d+)\/(\d+)/.exec(req.headers['content-range'])
    if (+r[1] !== s.got.length || data.length !== r[2] - r[1] + 1) return json({ message: `Unexpected chunk at ${r[1]}, have ${s.got.length}.` }, 400)
    s.got = Buffer.concat([s.got, data])
    // Once, a chunk arrives but its answer is lost.
    if (loseChunk) { loseChunk = false; log('LOST chunk answer'); return res.destroy() }
    if (s.got.length < +s.sizeBytes) return json({ status: 'uploading', offset: String(s.got.length) })
    add(s.fileName, s.mimeType, s.folderId, s.got)
    return json({ status: 'completed' }, 201)
  }
  const take = (ids) => files.filter((f) => ids.includes(f.id))
  const drop = (list, from) => list.forEach((f) => from.splice(from.indexOf(f), 1))
  if (key === 'POST /folders') { folders.push({ id: 'f' + (folders.length + 1), ...input(), updatedAt: new Date().toISOString(), pinnedAt: null }); return json({}, 201) }
  if ((m = /^PATCH \/folders\/(\w+)\/pin$/.exec(key))) { const f = folders.find((x) => x.id === m[1]); f.pinnedAt = f.pinnedAt ? null : day(21); return json({ pinned: !!f.pinnedAt }) }
  if ((m = /^PATCH \/folders\/(\w+)$/.exec(key))) { Object.assign(folders.find((x) => x.id === m[1]), input()); return json({}) }
  if ((m = /^DELETE \/folders\/(\w+)$/.exec(key))) { drop(folders.filter((x) => x.id === m[1]), folders); return json({}) }
  if (key === 'PATCH /files/batch') { take(input().fileIds).forEach((f) => { f.folderId = input().folderId }); return json({}) }
  if (key === 'DELETE /files/batch') { const gone = take(input().fileIds); drop(gone, files); trash.push(...gone.map((f) => ({ ...f, deletedAt: day(22) }))); return json({}) }
  if (key === 'GET /files/trash') return json({ files: trash.map(view) })
  if (key === 'POST /files/batch/restore') { const back = trash.filter((f) => input().fileIds.includes(f.id)); files.push(...back); trash = trash.filter((f) => !back.includes(f)); return json({ restored: back.length, failed: [] }) }
  if (key === 'DELETE /files/batch/permanent') { const n = trash.length; trash = trash.filter((f) => !input().fileIds.includes(f.id)); return json({ deleted: n - trash.length }) }
  if ((m = /^PATCH \/files\/(\w+)$/.exec(key))) { Object.assign(files.find((x) => x.id === m[1]), input()); return json({}) }
  if (key === 'POST /notes') { const note = { id: 'n' + (notes.length + 1), ...input(), updatedAt: new Date().toISOString() }; notes.unshift(note); return json({ note }, 201) }
  if ((m = /^PATCH \/notes\/(\w+)$/.exec(key))) { const note = Object.assign(notes.find((x) => x.id === m[1]), input(), { updatedAt: new Date().toISOString() }); return json({ note }) }
  if ((m = /^DELETE \/notes\/(\w+)$/.exec(key))) { drop(notes.filter((x) => x.id === m[1]), notes); return json({}) }
  if (key === 'GET /chat/with/u2') return json({ messages })
  if (key === 'POST /chat') { const message = { id: 'm' + (messages.length + 1), fromUserId: 'u1', toUserId: 'u2', body: input().body, createdAt: new Date().toISOString() }; messages.push(message); return json({ message }, 201) }
  if (key === 'POST /invites') { const i = input(); sent.push({ id: 'i1', ...i, status: 'accepted', target: [...folders, ...files].find((x) => x.id === i.targetId), createdAt: day(22), user: ada }); return json({}, 201) }
  if (key === 'PATCH /storage/routing-policy') { mode = input().mode; return json({ policy: { mode } }) }
  if (key === 'POST /api-keys') { apiKeys.push({ id: 'k1', name: input().name, keyPrefix: 'ud_abc', status: 'active', lastUsedAt: null, expiresAt: input().expiresAt }); return json({ secret: 'ud_abc_secret' }, 201) }
  if (key === 'PUT /system/admin-settings') { Object.assign(admin, input()); return json({}) }
  const fixed = {
    'GET /storage/summary': { totalBytes: '16106127360', usedBytes: '5368709120', availableBytes: '10737418240', accounts: [{ ...account, totalBytes: '16106127360', usedBytes: '5368709120', availableBytes: '10737418240' }] },
    'GET /storage/routing-policy': { policy: { mode } },
    'GET /connected-accounts/google/connect-url': { url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test' },
    'GET /invites': { sent, received: [{ id: 'i9', email: user.email, role: 'viewer', status: 'accepted', targetType: 'folder', target: { name: 'Team files' }, createdAt: day(14), user: ada }] }, 'GET /invites/users': { users: [ada] }, 'GET /files/shared-links': { shares: [] },
    'GET /notes': { notes },
    'GET /chat/conversations': { conversations: [{ user: ada, lastMessage: messages.at(-1) }] },
    'GET /api-keys': { apiKeys }, 'GET /audit-logs': { logs: [{ id: 'l1', action: 'CREATE_FOLDER', metadata: { name: 'Projects' }, createdAt: day(18) }] },
    'GET /system/google-config': { exists: true, clientId: 'test', hasSecret: true, redirectUri: 'https://example.com/api/auth/google/callback', defaultRedirectUri: 'https://example.com/api/auth/google/callback' }, 'GET /system/backup': { tables: {} },
    'GET /system/admin-settings': { ...admin, users: [{ ...user, storageQuotaBytes: null, usedBytes: '5368709120' }, { ...ada, role: 'user', storageQuotaBytes: '10737418240', usedBytes: '1048576' }] },
  }
  if (fixed[key]) return json(fixed[key])
  log(`MISSING ${key}`)
  json({ message: 'Not in the mock.' }, 404)
}).listen(5020, '0.0.0.0', () => console.log('mock UniDrive on 5020'))
