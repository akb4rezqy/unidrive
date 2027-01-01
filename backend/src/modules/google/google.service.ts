import { google } from 'googleapis'
import type { ConnectedAccount, ProviderConfig } from '@prisma/client'
import { prisma } from '../../config/prisma.js'
import { decryptText, encryptText } from '../../utils/crypto.js'

const googleDriveFolderMimeType = 'application/vnd.google-apps.folder'
const appFolderName = 'unidrive'

export function createOAuthClient(config: ProviderConfig) {
  return new google.auth.OAuth2(decryptText(config.clientIdEncrypted), decryptText(config.clientSecretEncrypted), config.redirectUri)
}

export async function getAuthedGoogleClient(account: ConnectedAccount) {
  if (!account.accessTokenEncrypted || !account.refreshTokenEncrypted || !account.tokenExpiresAt) throw new Error('Google account tokens are missing.')
  if (!account.providerConfigId) throw new Error('Google provider config is missing.')
  const config = await prisma.providerConfig.findUniqueOrThrow({ where: { id: account.providerConfigId } })
  const client = createOAuthClient(config)
  client.setCredentials({
    access_token: decryptText(account.accessTokenEncrypted),
    refresh_token: decryptText(account.refreshTokenEncrypted),
    expiry_date: account.tokenExpiresAt.getTime(),
  })

  if (account.tokenExpiresAt.getTime() < Date.now() + 60_000) {
    const result = await client.refreshAccessToken()
    const credentials = result.credentials
    if (credentials.access_token) {
      await prisma.connectedAccount.update({
        where: { id: account.id },
        data: {
          accessTokenEncrypted: encryptText(credentials.access_token),
          tokenExpiresAt: new Date(credentials.expiry_date ?? Date.now() + 3600_000),
        },
      })
      client.setCredentials(credentials)
    }
  }

  return client
}

export async function syncGoogleQuota(accountId: string) {
  const account = await prisma.connectedAccount.findUniqueOrThrow({ where: { id: accountId } })
  const auth = await getAuthedGoogleClient(account)
  const drive = google.drive({ version: 'v3', auth })
  const about = await drive.about.get({ fields: 'storageQuota,user' })
  const quota = about.data.storageQuota
  const total = quota?.limit ? BigInt(quota.limit) : null
  const used = quota?.usage ? BigInt(quota.usage) : 0n
  return prisma.storageAccount.upsert({
    where: { connectedAccountId: accountId },
    create: {
      connectedAccountId: accountId,
      totalBytes: total,
      usedBytes: used,
      availableBytes: total === null ? null : total - used,
      trashBytes: quota?.usageInDriveTrash ? BigInt(quota.usageInDriveTrash) : null,
      lastSyncedAt: new Date(),
    },
    update: {
      totalBytes: total,
      usedBytes: used,
      availableBytes: total === null ? null : total - used,
      trashBytes: quota?.usageInDriveTrash ? BigInt(quota.usageInDriveTrash) : null,
      lastSyncedAt: new Date(),
    },
  })
}

function escapeDriveQueryValue(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

export async function ensureGoogleAppFolder(account: ConnectedAccount) {
  const auth = await getAuthedGoogleClient(account)
  const drive = google.drive({ version: 'v3', auth })
  const findFolder = async (name: string) => {
    const result = await drive.files.list({
      q: `name = '${escapeDriveQueryValue(name)}' and mimeType = '${googleDriveFolderMimeType}' and 'root' in parents and trashed = false`,
      spaces: 'drive',
      fields: 'files(id,name)',
      pageSize: 1,
    })
    return result.data.files?.[0]?.id ?? null
  }
  let folderId = await findFolder(appFolderName)
  folderId = folderId ?? (await drive.files.create({
    requestBody: { name: appFolderName, mimeType: googleDriveFolderMimeType, parents: ['root'] },
    fields: 'id',
  })).data.id ?? null

  if (!folderId) throw new Error('Failed to create Google Drive app folder.')
  return folderId
}

// Moves a file out of a Drive folder the app no longer tracks, so sync can still find it.
export async function moveGoogleFileToAppFolder(account: ConnectedAccount, fileId: string) {
  const appFolderId = await ensureGoogleAppFolder(account)
  await moveGoogleFileToFolder(account, fileId, appFolderId)
}

// Physical move inside Drive. A virtual-folder move that only updates the
// database is undone by the next sync, which trusts the Drive parent.
export async function moveGoogleFileToFolder(account: ConnectedAccount, fileId: string, targetParentId: string) {
  const auth = await getAuthedGoogleClient(account)
  const drive = google.drive({ version: 'v3', auth })
  const metadata = await drive.files.get({ fileId, fields: 'parents' })
  const parents = metadata.data.parents ?? []
  if (parents.includes(targetParentId) && parents.length === 1) return
  await drive.files.update({ fileId, addParents: targetParentId, removeParents: parents.join(','), fields: 'id' })
}

export function isGoogleNotFound(error: unknown) {
  const err = error as { code?: number; status?: number; response?: { status?: number } }
  return err?.code === 404 || err?.status === 404 || err?.response?.status === 404
}

export async function setGoogleFileTrashed(account: ConnectedAccount, fileId: string, trashed: boolean) {
  const auth = await getAuthedGoogleClient(account)
  const drive = google.drive({ version: 'v3', auth })
  try {
    await drive.files.update({ fileId, requestBody: { trashed }, fields: 'id,trashed' })
  } catch (error) {
    // Trashing something already permanently gone from Drive is done, not an
    // error; otherwise the web row can never be deleted. Untrashing a gone
    // file still fails so restore reports it instead of pretending.
    if (trashed && isGoogleNotFound(error)) return
    throw error
  }
}

export type GoogleAppFolderSyncResult = {
  accountId: string
  created: number
  updated: number
  deleted: number
  foldersCreated: number
  foldersUpdated: number
  foldersDeleted: number
}

type DriveFileMetadata = {
  id: string
  name: string
  mimeType: string
  sizeBytes: bigint
  parentId: string
}

export async function syncGoogleAppFolderFiles(accountId: string, userId: string): Promise<GoogleAppFolderSyncResult> {
  const account = await prisma.connectedAccount.findFirstOrThrow({ where: { id: accountId, userId, provider: 'google_drive', status: 'connected' } })
  const auth = await getAuthedGoogleClient(account)
  const drive = google.drive({ version: 'v3', auth })
  const appFolderId = await ensureGoogleAppFolder(account)

  // Import the folder tree first: a folder made directly in Drive under
  // the app folder used to be invisible here, and files inside it never
  // synced. Walk down level by level from the app folder only, so the
  // rest of the Drive account is never listed.
  const knownFolders = await prisma.folder.findMany({
    where: { connectedAccountId: account.id, providerFolderId: { not: null } },
    select: { id: true, userId: true, name: true, parentId: true, providerFolderId: true, deletedAt: true }
  })
  const knownByProviderId = new Map(knownFolders.map((f) => [f.providerFolderId!, f]))
  const dbIdByProviderId = new Map<string, string>()
  const seenProviderIds = new Set<string>()
  let foldersCreated = 0
  let foldersUpdated = 0

  let frontier = [appFolderId]
  while (frontier.length > 0) {
    const children: Array<{ id: string; name: string; parentId: string }> = []
    for (let i = 0; i < frontier.length; i += 50) {
      const chunk = frontier.slice(i, i + 50)
      const parentsQuery = chunk.map((id) => `'${id}' in parents`).join(' or ')
      let folderPageToken: string | undefined
      do {
        const response = await drive.files.list({
          q: `(${parentsQuery}) and mimeType = '${googleDriveFolderMimeType}' and trashed = false`,
          spaces: 'drive',
          fields: 'nextPageToken,files(id,name,parents)',
          pageSize: 1000,
          pageToken: folderPageToken,
        })
        for (const folder of response.data.files ?? []) {
          const parentId = folder.parents?.find((id) => chunk.includes(id))
          if (folder.id && folder.name && parentId) children.push({ id: folder.id, name: folder.name, parentId })
        }
        folderPageToken = response.data.nextPageToken ?? undefined
      } while (folderPageToken)
    }

    const nextFrontier: string[] = []
    for (const child of children) {
      if (seenProviderIds.has(child.id)) continue
      seenProviderIds.add(child.id)
      const known = knownByProviderId.get(child.id)
      // Shared pool: another user's folder on this account, or a folder
      // this user already trashed in the web, is not ours to import,
      // rename, or resurrect. Its whole subtree stays out of this sync.
      if (known && (known.userId !== userId || known.deletedAt !== null)) continue
      const parentDbId = child.parentId === appFolderId ? null : (dbIdByProviderId.get(child.parentId) ?? null)
      if (!known) {
        const createdFolder = await prisma.folder.create({
          data: { userId, parentId: parentDbId, connectedAccountId: account.id, provider: 'google_drive', providerFolderId: child.id, name: child.name },
          select: { id: true }
        })
        dbIdByProviderId.set(child.id, createdFolder.id)
        foldersCreated += 1
      } else {
        dbIdByProviderId.set(child.id, known.id)
        // Renames and moves done directly in Drive win, same as files.
        if (known.name !== child.name || known.parentId !== parentDbId) {
          await prisma.folder.update({ where: { id: known.id }, data: { name: child.name, parentId: parentDbId } })
          foldersUpdated += 1
        }
      }
      nextFrontier.push(child.id)
    }
    frontier = nextFrontier
  }

  // An own folder on this account that is no longer under the app folder
  // was deleted or moved out in Drive; mirror that instead of keeping a
  // ghost folder whose files all read as deleted.
  const missingFolderIds = knownFolders
    .filter((f) => f.userId === userId && f.deletedAt === null && !seenProviderIds.has(f.providerFolderId!))
    .map((f) => f.id)
  let foldersDeleted = 0
  if (missingFolderIds.length > 0) {
    const result = await prisma.folder.updateMany({ where: { id: { in: missingFolderIds }, userId }, data: { deletedAt: new Date() } })
    foldersDeleted = result.count
  }

  const userFolders = [...dbIdByProviderId.entries()].map(([providerFolderId, id]) => ({ id, providerFolderId, connectedAccountId: account.id }))
  const parentIds = [appFolderId, ...userFolders.map((f) => f.providerFolderId)]

  const driveFiles: DriveFileMetadata[] = []
  let pageToken: string | undefined

  const parentsQuery = parentIds.map((id) => `'${id}' in parents`).join(' or ')
  const q = `(${parentsQuery}) and mimeType != '${googleDriveFolderMimeType}' and trashed = false`

  do {
    const response = await drive.files.list({
      q,
      spaces: 'drive',
      fields: 'nextPageToken,files(id,name,mimeType,size,parents)',
      pageSize: 1000,
      pageToken,
    })
    for (const file of response.data.files ?? []) {
      if (!file.id || !file.name || !file.mimeType) continue
      const parentId = file.parents?.[0] ?? appFolderId
      driveFiles.push({ id: file.id, name: file.name, mimeType: file.mimeType, sizeBytes: BigInt(file.size ?? 0), parentId })
    }
    pageToken = response.data.nextPageToken ?? undefined
  } while (pageToken)

  const existingFiles = await prisma.file.findMany({ where: { connectedAccountId: account.id, provider: 'google_drive' } })
  const existingByProviderId = new Map(existingFiles.map((file) => [file.providerFileId, file]))
  const driveFileIds = new Set(driveFiles.map((file) => file.id))
  let created = 0
  let updated = 0
  let deleted = 0

  const folderIdMap = new Map(userFolders.map((f) => [f.providerFolderId, f.id]))

  for (const driveFile of driveFiles) {
    let dbFolderId = driveFile.parentId === appFolderId ? null : (folderIdMap.get(driveFile.parentId) ?? null)
    const existing = existingByProviderId.get(driveFile.id)
    // Shared pool: another user's file on this account is not ours to
    // claim, move, or resurrect.
    if (existing && existing.userId !== userId) continue
    // A folder record belongs to one account; a file pooled on another
    // account cannot physically sit in it, so its virtual placement in
    // the database wins over the app-folder parent seen here.
    if (dbFolderId === null && existing?.folderId) {
      const placed = await prisma.folder.findFirst({ where: { id: existing.folderId, userId, deletedAt: null }, select: { connectedAccountId: true } })
      if (placed && placed.connectedAccountId !== account.id) dbFolderId = existing.folderId
    }
    if (!existing) {
      await prisma.file.create({
        data: { userId, connectedAccountId: account.id, provider: 'google_drive', providerFileId: driveFile.id, name: driveFile.name, mimeType: driveFile.mimeType, sizeBytes: driveFile.sizeBytes, status: 'active', folderId: dbFolderId },
      })
      created += 1
      continue
    }

    // A row the user trashed stays trashed even if an older copy is still
    // untrashed in Drive; sync must not resurrect it.
    if (existing.status === 'deleted') continue
    const needsUpdate = existing.name !== driveFile.name || existing.mimeType !== driveFile.mimeType || existing.sizeBytes !== driveFile.sizeBytes || existing.status !== 'active' || existing.deletedAt !== null || existing.folderId !== dbFolderId
    if (needsUpdate) {
      await prisma.file.update({
        where: { id: existing.id },
        data: { name: driveFile.name, mimeType: driveFile.mimeType, sizeBytes: driveFile.sizeBytes, status: 'active', deletedAt: null, folderId: dbFolderId },
      })
      updated += 1
    }
  }

  const missingActiveIds = existingFiles.filter((file) => file.userId === userId && file.status === 'active' && !driveFileIds.has(file.providerFileId)).map((file) => file.id)
  if (missingActiveIds.length > 0) {
    const result = await prisma.file.updateMany({ where: { id: { in: missingActiveIds }, userId }, data: { status: 'deleted', deletedAt: new Date() } })
    deleted = result.count
  }

  await syncGoogleQuota(account.id).catch(() => undefined)
  return { accountId: account.id, created, updated, deleted, foldersCreated, foldersUpdated, foldersDeleted }
}
