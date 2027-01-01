import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import type { ConnectedAccount, File, Folder } from '@prisma/client'
import { google } from 'googleapis'
import tarStream from 'tar-stream'
import yauzl from 'yauzl'
import { prisma } from '../../config/prisma.js'
import { createAuditLog } from '../../utils/audit.js'
import { ensureGoogleAppFolder, getAuthedGoogleClient, setGoogleFileTrashed, syncGoogleQuota } from '../google/google.service.js'
import { buildS3ObjectKey, createS3Client, deleteS3Object, getS3ConfigForAccount, syncS3Quota, uploadS3Object } from '../s3/s3.service.js'
import { poolOwnerIds } from '../system/pool.js'
import { selectAccount, userQuotaExceeded } from '../uploads/upload.routes.js'

export type ArchiveKind = 'zip' | 'tar' | 'tar.gz'

type ArchiveFile = File & { connectedAccount: ConnectedAccount }
type ArchiveEntry = {
  path: string
  directory: boolean
  sizeBytes: bigint
}
type ExtractJob = {
  id: string
  userId: string
  fileId: string
  archiveName: string
  status: 'queued' | 'running' | 'completed' | 'failed'
  phase: 'downloading' | 'inspecting' | 'extracting' | 'done'
  totalFiles: number
  extractedFiles: number
  totalBytes: string
  extractedBytes: string
  folderId: string | null
  folderName: string | null
  error: string | null
  createdAt: number
  finishedAt: number | null
}

const MAX_ARCHIVE_BYTES = 4n * 1024n * 1024n * 1024n
const MAX_EXTRACTED_BYTES = 5n * 1024n * 1024n * 1024n
const MAX_ENTRIES = 10_000
const jobs = new Map<string, ExtractJob>()

export class ArchiveExtractError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message)
  }
}

export function archiveKind(file: Pick<File, 'name' | 'mimeType'>): ArchiveKind | null {
  const name = file.name.toLowerCase()
  if (name.endsWith('.zip')) return 'zip'
  if (name.endsWith('.tar.gz') || name.endsWith('.tgz')) return 'tar.gz'
  if (name.endsWith('.tar')) return 'tar'
  if (file.mimeType === 'application/zip' || file.mimeType === 'application/x-zip-compressed') return 'zip'
  if (file.mimeType === 'application/x-tar') return 'tar'
  if (file.mimeType === 'application/gzip' && name.endsWith('.gz')) return 'tar.gz'
  return null
}

export function normalizeArchivePath(rawPath: string) {
  if (!rawPath || rawPath.includes('\0')) throw new ArchiveExtractError(400, 'ARCHIVE_INVALID_PATH', 'The archive contains an invalid file path.')
  const path = rawPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
  if (!path || path.startsWith('/') || /^[a-zA-Z]:\//.test(path)) {
    throw new ArchiveExtractError(400, 'ARCHIVE_INVALID_PATH', 'The archive contains an absolute file path.')
  }
  const segments = path.split('/').filter((segment) => segment !== '' && segment !== '.')
  if (
    segments.length === 0 ||
    segments.length > 32 ||
    segments.some((segment) => segment === '..' || segment.length > 255 || /[\u0000-\u001f\u007f]/.test(segment))
  ) {
    throw new ArchiveExtractError(400, 'ARCHIVE_INVALID_PATH', `The archive contains an unsafe file path: ${rawPath}`)
  }
  return segments.join('/')
}

function isArchiveMetadata(path: string) {
  return path === '__MACOSX' || path.startsWith('__MACOSX/') || path.endsWith('/.DS_Store') || path === '.DS_Store'
}

function validateEntries(entries: ArchiveEntry[]) {
  if (entries.length > MAX_ENTRIES) {
    throw new ArchiveExtractError(400, 'ARCHIVE_TOO_MANY_ENTRIES', `Archives with more than ${MAX_ENTRIES.toLocaleString('en-US')} entries cannot be extracted here.`)
  }
  const totalBytes = entries.reduce((sum, entry) => sum + (entry.directory ? 0n : entry.sizeBytes), 0n)
  if (totalBytes > MAX_EXTRACTED_BYTES) {
    throw new ArchiveExtractError(400, 'ARCHIVE_EXTRACTED_TOO_LARGE', 'The extracted files would exceed the 5 GB extraction limit.')
  }
  return totalBytes
}

async function inspectZip(path: string) {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true, validateEntrySizes: true }, (error, zipFile) => {
      if (error || !zipFile) reject(error ?? new Error('Could not open ZIP archive.'))
      else resolve(zipFile)
    })
  })
  const entries: ArchiveEntry[] = []
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on('entry', (entry: yauzl.Entry) => {
        try {
          if (entry.generalPurposeBitFlag & 0x1) {
            throw new ArchiveExtractError(400, 'ARCHIVE_ENCRYPTED', 'Password-protected archives cannot be extracted here.')
          }
          const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000
          if (unixMode === 0o120000) {
            throw new ArchiveExtractError(400, 'ARCHIVE_LINK_ENTRY', 'Archives containing symbolic links cannot be extracted here.')
          }
          const normalized = normalizeArchivePath(entry.fileName)
          if (!isArchiveMetadata(normalized)) {
            entries.push({
              path: normalized,
              directory: entry.fileName.endsWith('/') || unixMode === 0o040000,
              sizeBytes: BigInt(entry.uncompressedSize),
            })
          }
          zip.readEntry()
        } catch (error) {
          reject(error)
        }
      })
      zip.on('end', resolve)
      zip.on('error', reject)
      zip.readEntry()
    })
  } finally {
    zip.close()
  }
  return entries
}

async function inspectTar(path: string, gzipped: boolean) {
  const entries: ArchiveEntry[] = []
  const extract = tarStream.extract()
  const source = createReadStream(path)
  const input = gzipped ? source.pipe(createGunzip()) : source
  const done = new Promise<void>((resolve, reject) => {
    extract.on('entry', (header, stream, next) => {
      try {
        const normalized = normalizeArchivePath(header.name)
        if (header.type === 'symlink' || header.type === 'link') {
          throw new ArchiveExtractError(400, 'ARCHIVE_LINK_ENTRY', 'Archives containing links cannot be extracted here.')
        }
        if (!isArchiveMetadata(normalized)) {
          if (header.type === 'directory') {
            entries.push({ path: normalized, directory: true, sizeBytes: 0n })
          } else if (!header.type || header.type === 'file') {
            entries.push({ path: normalized, directory: false, sizeBytes: BigInt(header.size ?? 0) })
          } else {
            throw new ArchiveExtractError(400, 'ARCHIVE_UNSUPPORTED_ENTRY', `The archive contains an unsupported entry: ${header.name}`)
          }
        }
        stream.on('end', next)
        stream.resume()
      } catch (error) {
        reject(error)
      }
    })
    extract.on('finish', resolve)
    extract.on('error', reject)
    input.on('error', reject)
  })
  input.pipe(extract)
  await done
  return entries
}

export async function inspectArchive(path: string, kind: ArchiveKind) {
  const entries = kind === 'zip' ? await inspectZip(path) : await inspectTar(path, kind === 'tar.gz')
  return { entries, totalBytes: validateEntries(entries) }
}

const mimeTypes: Record<string, string> = {
  avif: 'image/avif', bmp: 'image/bmp', css: 'text/css', csv: 'text/csv', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', gif: 'image/gif',
  gz: 'application/gzip', htm: 'text/html', html: 'text/html', jpeg: 'image/jpeg', jpg: 'image/jpeg',
  js: 'text/javascript', json: 'application/json', m4a: 'audio/mp4', md: 'text/markdown', mkv: 'video/x-matroska',
  mov: 'video/quicktime', mp3: 'audio/mpeg', mp4: 'video/mp4', pdf: 'application/pdf', png: 'image/png',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  rar: 'application/vnd.rar', svg: 'image/svg+xml', tar: 'application/x-tar', txt: 'text/plain',
  wav: 'audio/wav', webm: 'video/webm', webp: 'image/webp', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xml: 'application/xml',
  zip: 'application/zip', '7z': 'application/x-7z-compressed',
}

function mimeTypeFor(name: string) {
  const extension = name.split('.').pop()?.toLowerCase() ?? ''
  return mimeTypes[extension] ?? 'application/octet-stream'
}

function archiveBaseName(name: string) {
  return name.replace(/\.(tar\.gz|tgz|tar|zip)$/i, '').replace(/[\\/]+/g, '-').trim().slice(0, 240) || 'Extracted archive'
}

async function uniqueFolderName(userId: string, parentId: string | null, wanted: string) {
  const siblings = await prisma.folder.findMany({
    where: { userId, parentId, deletedAt: null },
    select: { name: true },
  })
  const names = new Set(siblings.map((folder) => folder.name))
  if (!names.has(wanted)) return wanted
  for (let index = 2; ; index += 1) {
    const candidate = `${wanted.slice(0, 245)} (${index})`
    if (!names.has(candidate)) return candidate
  }
}

class Extraction {
  private folderByPath = new Map<string, Folder>()
  private fileNamesByFolder = new Map<string, Set<string>>()
  private reservedBytesByAccount = new Map<string, bigint>()
  private googleClients = new Map<string, ReturnType<typeof google.drive>>()
  private appFolders = new Map<string, string>()
  readonly usedAccountIds = new Set<string>()

  constructor(private userId: string, private destination: Folder | null) {
    if (destination) this.folderByPath.set('', destination)
  }

  private async driveFor(account: ConnectedAccount) {
    let drive = this.googleClients.get(account.id)
    if (!drive) {
      drive = google.drive({ version: 'v3', auth: await getAuthedGoogleClient(account) })
      this.googleClients.set(account.id, drive)
    }
    return drive
  }

  private async appFolderFor(account: ConnectedAccount) {
    let folderId = this.appFolders.get(account.id)
    if (!folderId) {
      folderId = await ensureGoogleAppFolder(account)
      this.appFolders.set(account.id, folderId)
    }
    return folderId
  }

  async createFolder(name: string, parent: Folder | null) {
    const ownerIds = await poolOwnerIds(this.userId)
    const account = parent?.connectedAccountId
      ? await prisma.connectedAccount.findFirst({
          where: { id: parent.connectedAccountId, userId: { in: ownerIds }, provider: 'google_drive', status: 'connected' },
        })
      : await prisma.connectedAccount.findFirst({
          where: { userId: { in: ownerIds }, provider: 'google_drive', status: 'connected' },
          orderBy: { createdAt: 'asc' },
        })

    let providerFolderId: string | null = null
    if (account) {
      const drive = await this.driveFor(account)
      const googleParentId = parent?.providerFolderId && parent.connectedAccountId === account.id
        ? parent.providerFolderId
        : await this.appFolderFor(account)
      const created = await drive.files.create({
        requestBody: { name, mimeType: 'application/vnd.google-apps.folder', parents: [googleParentId] },
        fields: 'id',
      })
      providerFolderId = created.data.id ?? null
      if (!providerFolderId) throw new Error(`Google Drive did not return an id for folder "${name}".`)
    }

    return prisma.folder.create({
      data: {
        userId: this.userId,
        name,
        color: '#3b82f6',
        iconUrl: 'https://api.iconify.design/lucide/folder.svg',
        parentId: parent?.id ?? null,
        providerFolderId,
        connectedAccountId: account?.id ?? null,
      },
    })
  }

  async folderForPath(path: string) {
    if (!path) {
      if (!this.destination) throw new Error('Extraction destination is not ready.')
      return this.destination
    }
    const existing = this.folderByPath.get(path)
    if (existing) return existing
    const segments = path.split('/')
    const parentPath = segments.slice(0, -1).join('/')
    const parent = await this.folderForPath(parentPath)
    const folder = await this.createFolder(segments.at(-1)!, parent)
    this.folderByPath.set(path, folder)
    return folder
  }

  private uniqueFileName(folderId: string, wanted: string) {
    const names = this.fileNamesByFolder.get(folderId) ?? new Set<string>()
    this.fileNamesByFolder.set(folderId, names)
    if (!names.has(wanted)) {
      names.add(wanted)
      return wanted
    }
    const dot = wanted.lastIndexOf('.')
    const stem = dot > 0 ? wanted.slice(0, dot) : wanted
    const extension = dot > 0 ? wanted.slice(dot) : ''
    for (let index = 2; ; index += 1) {
      const candidate = `${stem.slice(0, 245)} (${index})${extension}`
      if (!names.has(candidate)) {
        names.add(candidate)
        return candidate
      }
    }
  }

  async uploadEntry(entry: ArchiveEntry, stream: Readable) {
    const segments = entry.path.split('/')
    const folder = await this.folderForPath(segments.slice(0, -1).join('/'))
    const name = this.uniqueFileName(folder.id, segments.at(-1)!)
    const mimeType = mimeTypeFor(name)

    if (await userQuotaExceeded(this.userId, entry.sizeBytes)) {
      stream.destroy()
      throw new ArchiveExtractError(400, 'USER_QUOTA_EXCEEDED', 'Your storage quota is full. Ask the admin to raise it.')
    }
    const account = await selectAccount(
      this.userId,
      entry.sizeBytes,
      this.reservedBytesByAccount,
      folder.connectedAccountId,
      true,
    )
    if (!account) {
      stream.destroy()
      throw new ArchiveExtractError(400, 'NO_ACCOUNT_WITH_ENOUGH_SPACE', `No connected storage account has enough space for "${entry.path}".`)
    }
    this.reservedBytesByAccount.set(account.id, (this.reservedBytesByAccount.get(account.id) ?? 0n) + entry.sizeBytes)
    this.usedAccountIds.add(account.id)

    let counted = 0n
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        counted += BigInt(chunk.length)
        callback(null, chunk)
      },
    })
    const body = stream.pipe(counter)

    if (account.provider === 's3') {
      const config = await getS3ConfigForAccount(account.id)
      const provisional = await prisma.file.create({
        data: {
          userId: this.userId,
          connectedAccountId: account.id,
          folderId: folder.id,
          provider: 's3',
          providerFileId: 'pending',
          name,
          mimeType,
          sizeBytes: entry.sizeBytes,
          status: 'uploading',
        },
        include: { connectedAccount: true },
      })
      const providerFileId = buildS3ObjectKey(config, this.userId, provisional.id, name)
      try {
        await uploadS3Object(config, providerFileId, body, mimeType)
        if (counted !== entry.sizeBytes) throw new Error(`Extracted size mismatch for "${entry.path}".`)
        await prisma.file.update({ where: { id: provisional.id }, data: { providerFileId, status: 'active' } })
      } catch (error) {
        await deleteS3Object({ ...provisional, providerFileId }).catch(() => undefined)
        await prisma.file.delete({ where: { id: provisional.id } }).catch(() => undefined)
        throw error
      }
      return
    }

    const drive = await this.driveFor(account)
    const googleParentId = folder.providerFolderId && folder.connectedAccountId === account.id
      ? folder.providerFolderId
      : await this.appFolderFor(account)
    const uploaded = await drive.files.create({
      requestBody: { name, parents: [googleParentId] },
      media: { mimeType, body },
      fields: 'id,name,mimeType,size',
    })
    const providerFileId = uploaded.data.id
    if (!providerFileId) throw new Error(`Google Drive did not return an id for "${entry.path}".`)
    try {
      if (counted !== entry.sizeBytes) throw new Error(`Extracted size mismatch for "${entry.path}".`)
      await prisma.file.create({
        data: {
          userId: this.userId,
          connectedAccountId: account.id,
          folderId: folder.id,
          provider: 'google_drive',
          providerFileId,
          name: uploaded.data.name ?? name,
          mimeType: uploaded.data.mimeType ?? mimeType,
          sizeBytes: entry.sizeBytes,
        },
      })
    } catch (error) {
      await setGoogleFileTrashed(account, providerFileId, true).catch(() => undefined)
      throw error
    }
  }
}

async function downloadArchive(file: ArchiveFile, destinationPath: string) {
  let stream: Readable
  if (file.provider === 's3') {
    const config = await getS3ConfigForAccount(file.connectedAccountId)
    const client = createS3Client(config)
    const response = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: file.providerFileId }))
    if (!response.Body) throw new Error('The archive could not be downloaded from S3.')
    stream = response.Body as Readable
  } else {
    const drive = google.drive({ version: 'v3', auth: await getAuthedGoogleClient(file.connectedAccount) })
    const response = await drive.files.get(
      { fileId: file.providerFileId, alt: 'media' },
      { responseType: 'stream' },
    )
    stream = response.data as unknown as Readable
  }

  let counted = 0n
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      counted += BigInt(chunk.length)
      if (counted > MAX_ARCHIVE_BYTES) {
        callback(new ArchiveExtractError(400, 'ARCHIVE_TOO_LARGE', 'Archives larger than 4 GB cannot be extracted here.'))
        return
      }
      callback(null, chunk)
    },
  })
  await pipeline(stream, counter, createWriteStream(destinationPath, { flags: 'wx', mode: 0o600 }))
  if (counted !== file.sizeBytes) throw new Error('The downloaded archive size does not match its stored size.')
}

async function extractZip(path: string, entries: ArchiveEntry[], extraction: Extraction, job: ExtractJob) {
  const expected = new Map(entries.map((entry) => [entry.path, entry]))
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true, validateEntrySizes: true }, (error, zipFile) => {
      if (error || !zipFile) reject(error ?? new Error('Could not open ZIP archive.'))
      else resolve(zipFile)
    })
  })
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on('entry', (zipEntry: yauzl.Entry) => {
        void (async () => {
          const normalized = normalizeArchivePath(zipEntry.fileName)
          const entry = expected.get(normalized)
          if (!entry || isArchiveMetadata(normalized)) {
            zip.readEntry()
            return
          }
          if (entry.directory) {
            await extraction.folderForPath(entry.path)
          } else {
            const stream = await new Promise<Readable>((resolveStream, rejectStream) => {
              zip.openReadStream(zipEntry, (error, readStream) => {
                if (error || !readStream) rejectStream(error ?? new Error(`Could not read "${entry.path}" from the archive.`))
                else resolveStream(readStream)
              })
            })
            await extraction.uploadEntry(entry, stream)
            job.extractedFiles += 1
            job.extractedBytes = (BigInt(job.extractedBytes) + entry.sizeBytes).toString()
          }
          zip.readEntry()
        })().catch(reject)
      })
      zip.on('end', resolve)
      zip.on('error', reject)
      zip.readEntry()
    })
  } finally {
    zip.close()
  }
}

async function extractTar(path: string, gzipped: boolean, entries: ArchiveEntry[], extraction: Extraction, job: ExtractJob) {
  const expected = new Map(entries.map((entry) => [entry.path, entry]))
  const extract = tarStream.extract()
  const source = createReadStream(path)
  const input = gzipped ? source.pipe(createGunzip()) : source
  const done = new Promise<void>((resolve, reject) => {
    extract.on('entry', (header, stream, next) => {
      void (async () => {
        const normalized = normalizeArchivePath(header.name)
        const entry = expected.get(normalized)
        if (!entry || isArchiveMetadata(normalized)) {
          stream.on('end', next)
          stream.resume()
          return
        }
        if (entry.directory) {
          await extraction.folderForPath(entry.path)
          stream.on('end', next)
          stream.resume()
          return
        }
        await extraction.uploadEntry(entry, stream as unknown as Readable)
        job.extractedFiles += 1
        job.extractedBytes = (BigInt(job.extractedBytes) + entry.sizeBytes).toString()
        next()
      })().catch(reject)
    })
    extract.on('finish', resolve)
    extract.on('error', reject)
    input.on('error', reject)
  })
  input.pipe(extract)
  await done
}

async function runExtraction(job: ExtractJob, file: ArchiveFile, kind: ArchiveKind) {
  const directory = await mkdtemp(join(tmpdir(), 'unidrive-extract-'))
  const archivePath = join(directory, 'archive')
  try {
    job.status = 'running'
    job.phase = 'downloading'
    await downloadArchive(file, archivePath)

    job.phase = 'inspecting'
    const { entries, totalBytes } = await inspectArchive(archivePath, kind)
    job.totalFiles = entries.filter((entry) => !entry.directory).length
    job.totalBytes = totalBytes.toString()
    if (await userQuotaExceeded(job.userId, totalBytes)) {
      throw new ArchiveExtractError(400, 'USER_QUOTA_EXCEEDED', 'Your storage quota does not have room for the extracted files.')
    }

    const parent = file.folderId
      ? await prisma.folder.findFirst({ where: { id: file.folderId, userId: job.userId, deletedAt: null } })
      : null
    const destinationName = await uniqueFolderName(job.userId, parent?.id ?? null, archiveBaseName(file.name))
    const destination = await new Extraction(job.userId, null).createFolder(destinationName, parent)
    job.folderId = destination.id
    job.folderName = destination.name
    job.phase = 'extracting'

    const extraction = new Extraction(job.userId, destination)
    if (kind === 'zip') await extractZip(archivePath, entries, extraction, job)
    else await extractTar(archivePath, kind === 'tar.gz', entries, extraction, job)

    for (const accountId of extraction.usedAccountIds) {
      const account = await prisma.connectedAccount.findUnique({ where: { id: accountId }, select: { provider: true } })
      if (account?.provider === 's3') syncS3Quota(accountId).catch(() => undefined)
      else syncGoogleQuota(accountId).catch(() => undefined)
    }
    await createAuditLog(job.userId, 'EXTRACT_ARCHIVE', 'file', file.id, {
      name: file.name,
      folderId: destination.id,
      files: job.extractedFiles,
      bytes: job.extractedBytes,
    })
    job.status = 'completed'
    job.phase = 'done'
  } catch (error) {
    job.status = 'failed'
    job.phase = 'done'
    job.error = error instanceof Error ? error.message : 'Archive extraction failed.'
    if (job.extractedFiles > 0) {
      job.error += ` ${job.extractedFiles} file(s) were extracted before it failed.`
    }
  } finally {
    job.finishedAt = Date.now()
    await rm(directory, { recursive: true, force: true }).catch(() => undefined)
  }
}

function pruneJobs() {
  const cutoff = Date.now() - 60 * 60_000
  for (const [id, job] of jobs) {
    if (job.finishedAt && job.finishedAt < cutoff) jobs.delete(id)
  }
}

export function startArchiveExtraction(file: ArchiveFile) {
  pruneJobs()
  const kind = archiveKind(file)
  if (!kind) {
    throw new ArchiveExtractError(400, 'ARCHIVE_UNSUPPORTED', 'Only ZIP, TAR, TAR.GZ, and TGZ archives can be extracted here.')
  }
  if (file.sizeBytes > MAX_ARCHIVE_BYTES) {
    throw new ArchiveExtractError(400, 'ARCHIVE_TOO_LARGE', 'Archives larger than 4 GB cannot be extracted here.')
  }
  const active = [...jobs.values()].find((job) => job.status === 'queued' || job.status === 'running')
  if (active) {
    if (active.userId === file.userId && active.fileId === file.id) return active
    throw new ArchiveExtractError(409, 'ARCHIVE_EXTRACTION_BUSY', 'Another archive is being extracted. Try again when it finishes.')
  }

  const job: ExtractJob = {
    id: crypto.randomUUID(),
    userId: file.userId,
    fileId: file.id,
    archiveName: file.name,
    status: 'queued',
    phase: 'downloading',
    totalFiles: 0,
    extractedFiles: 0,
    totalBytes: '0',
    extractedBytes: '0',
    folderId: null,
    folderName: null,
    error: null,
    createdAt: Date.now(),
    finishedAt: null,
  }
  jobs.set(job.id, job)
  void runExtraction(job, file, kind)
  return job
}

export function getArchiveExtractionJob(userId: string, jobId: string) {
  pruneJobs()
  const job = jobs.get(jobId)
  return job?.userId === userId ? job : null
}
