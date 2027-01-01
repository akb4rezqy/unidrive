import { Router } from 'express'
import { google } from 'googleapis'
import { z } from 'zod'
import { prisma } from '../../config/prisma.js'
import { sharedWithMe, fileAccessWhere } from '../invites/shared-access.js'
import { env } from '../../config/env.js'
import { requireAuth, type AuthRequest } from '../../middleware/auth.middleware.js'
import { hashToken, randomToken } from '../../utils/crypto.js'
import { getAuthedGoogleClient, isGoogleNotFound, moveGoogleFileToAppFolder, moveGoogleFileToFolder, setGoogleFileTrashed, ensureGoogleAppFolder, syncGoogleAppFolderFiles, syncGoogleQuota } from '../google/google.service.js'
import { deleteS3Object, syncS3Quota, createS3Client, getS3ConfigForAccount } from '../s3/s3.service.js'
import { streamProviderFile } from './stream-file.js'
import { sendThumbnail } from './thumbnail.js'
import { googleDownloadExportMimeTypes, normalizeHeaders, withExtension } from './stream-google-file.js'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import { Readable } from 'node:stream'
import { ZipArchive } from 'archiver'
import { createAuditLog } from '../../utils/audit.js'
import { ArchiveExtractError, getArchiveExtractionJob, startArchiveExtraction } from './extract-archive.js'



export const fileRouter = Router()

fileRouter.get('/preview/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token)
    const preview = await prisma.filePreviewToken.findFirst({
      where: { tokenHash: hashToken(token), expiresAt: { gt: new Date() } },
      include: { file: { include: { connectedAccount: true } } },
    })
    if (!preview || preview.file.status !== 'active') return res.status(404).json({ code: 'PREVIEW_NOT_FOUND', message: 'Preview token not found.' })
    return streamProviderFile(preview.file, req.headers.range, res, { disposition: 'inline' })
  } catch (error) {
    return next(error)
  }
})

// Keep the Drive parent in step with the virtual folder. Folders belong to
// one connected account, so a file pooled elsewhere stays in its app folder
// and sync preserves its virtual placement instead.
async function moveFilePhysically(file: { provider: string; providerFileId: string; connectedAccount: any }, userId: string, folderId: string | null) {
  if (file.provider === 's3') return
  if (!folderId) {
    await moveGoogleFileToAppFolder(file.connectedAccount, file.providerFileId)
    return
  }
  const folder = await prisma.folder.findFirst({ where: { id: folderId, userId, deletedAt: null } })
  if (folder?.providerFolderId && folder.connectedAccountId === file.connectedAccount.id) {
    await moveGoogleFileToFolder(file.connectedAccount, file.providerFileId, folder.providerFolderId)
  }
}

fileRouter.use(requireAuth)

fileRouter.get('/', async (req: AuthRequest, res, next) => {
  try {
    const query = z.object({
      folderId: z.string().optional(),
      q: z.string().trim().max(255).optional(),
      kind: z.enum(['image', 'video', 'pdf', 'doc', 'archive']).optional(),
      accountId: z.string().optional(),
      minSize: z.coerce.number().optional(),
      maxSize: z.coerce.number().optional(),
      startDate: z.string().datetime().optional(),
      endDate: z.string().datetime().optional()
    }).parse(req.query)

    const typeFilters: Record<string, string[]> = {
      image: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml'],
      video: ['video/mp4', 'video/mpeg', 'video/ogg', 'video/quicktime', 'video/webm'],
      pdf: ['application/pdf'],
      doc: ['application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain'],
      archive: ['application/zip', 'application/x-rar-compressed', 'application/x-tar', 'application/x-7z-compressed']
    }

    const shared = await sharedWithMe(req.user!.id)
    const where: any = {
      ...fileAccessWhere(req.user!.id, shared),
      status: 'active',
      ...(query.folderId ? { folderId: query.folderId } : {}),
      ...(query.q ? { name: { contains: query.q } } : {}),
      ...(query.accountId ? { connectedAccountId: query.accountId } : {}),
      ...(query.kind ? { mimeType: { in: typeFilters[query.kind] || [] } } : {}),
      ...(query.minSize !== undefined || query.maxSize !== undefined ? {
        sizeBytes: {
          ...(query.minSize !== undefined ? { gte: BigInt(query.minSize) } : {}),
          ...(query.maxSize !== undefined ? { lte: BigInt(query.maxSize) } : {})
        }
      } : {}),
      ...(query.startDate || query.endDate ? {
        createdAt: {
          ...(query.startDate ? { gte: new Date(query.startDate) } : {}),
          ...(query.endDate ? { lte: new Date(query.endDate) } : {})
        }
      } : {})
    }

    const files = await prisma.file.findMany({
      where,
      include: {
        connectedAccount: { select: { id: true, email: true, provider: true } },
        folder: { select: { id: true, name: true } }
      },
      orderBy: { createdAt: 'desc' }
    })
    return res.json({ files: files.map((file) => ({ ...file, shared: file.userId !== req.user!.id, sizeBytes: file.sizeBytes.toString() })) })
  } catch (error) {
    return next(error)
  }
})

const batchFileSchema = z.object({ fileIds: z.array(z.string().min(1)).min(1).max(100) })

fileRouter.patch('/batch', async (req: AuthRequest, res, next) => {
  try {
    const body = batchFileSchema.extend({ folderId: z.string().nullable().optional() }).parse(req.body)
    if (body.folderId) await prisma.folder.findFirstOrThrow({ where: { id: body.folderId, userId: req.user!.id, deletedAt: null } })
    const moving = await prisma.file.findMany({ where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'active' }, include: { connectedAccount: true } })
    for (const file of moving) await moveFilePhysically(file, req.user!.id, body.folderId ?? null)
    const result = await prisma.file.updateMany({ where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'active' }, data: { folderId: body.folderId ?? null } })
    await createAuditLog(req.user!.id, 'MOVE_FILES', 'file', undefined, { count: result.count, folderId: body.folderId })
    return res.json({ status: 'ok', moved: result.count })
  } catch (error) {
    return next(error)
  }
})

fileRouter.delete('/batch', async (req: AuthRequest, res, next) => {
  try {
    const body = batchFileSchema.parse(req.body)
    const files = await prisma.file.findMany({ where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'active' }, include: { connectedAccount: true } })
    for (const file of files) {
      if (file.provider === 'google_drive') await setGoogleFileTrashed(file.connectedAccount, file.providerFileId, true)
    }
    const result = await prisma.file.updateMany({
      where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'active' },
      data: { status: 'deleted', deletedAt: new Date() }
    })
    for (const f of files) {
      await createAuditLog(req.user!.id, 'TRASH_FILE', 'file', f.id, { name: f.name })
    }
    return res.json({ status: 'ok', deleted: result.count })
  } catch (error) {
    return next(error)
  }
})

fileRouter.get('/trash', async (req: AuthRequest, res, next) => {
  try {
    const query = z.object({ q: z.string().trim().max(255).optional() }).parse(req.query)
    const files = await prisma.file.findMany({
      where: {
        userId: req.user!.id,
        status: 'deleted',
        ...(query.q ? { name: { contains: query.q } } : {})
      },
      include: {
        connectedAccount: { select: { id: true, email: true, provider: true } },
        folder: { select: { id: true, name: true } }
      },
      orderBy: { deletedAt: 'desc' }
    })
    return res.json({ files: files.map((file) => ({ ...file, shared: file.userId !== req.user!.id, sizeBytes: file.sizeBytes.toString() })) })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/batch/restore', async (req: AuthRequest, res, next) => {
  try {
    const body = batchFileSchema.parse(req.body)
    const files = await prisma.file.findMany({
      where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'deleted' },
      include: { connectedAccount: true, folder: { select: { deletedAt: true } } }
    })
    const restoredIds: string[] = []
    const failed: Array<{ fileId: string; message: string }> = []

    for (const file of files) {
      try {
        // Folders can't be restored, so files from a deleted folder come back at the root.
        const folderDeleted = Boolean(file.folder?.deletedAt)
        if (file.provider === 'google_drive') await setGoogleFileTrashed(file.connectedAccount, file.providerFileId, false)
        if (folderDeleted && file.provider === 'google_drive') await moveGoogleFileToAppFolder(file.connectedAccount, file.providerFileId)
        await prisma.file.update({ where: { id: file.id }, data: { status: 'active', deletedAt: null, ...(folderDeleted ? { folderId: null } : {}) } })
        restoredIds.push(file.id)
        await createAuditLog(req.user!.id, 'RESTORE_FILE', 'file', file.id, { name: file.name })
      } catch (error) {
        console.error(`Failed to restore file ${file.id}:`, error instanceof Error ? error.message : error)
        failed.push({ fileId: file.id, message: 'This file could not be restored from its storage account.' })
      }
    }

    if (restoredIds.length === 0 && failed.length > 0) {
      return res.status(400).json({ code: 'FILES_RESTORE_FAILED', message: 'No files were restored.', restored: 0, restoredIds, failed })
    }
    return res.json({ status: 'ok', restored: restoredIds.length, restoredIds, failed })
  } catch (error) {
    return next(error)
  }
})

fileRouter.delete('/batch/permanent', async (req: AuthRequest, res, next) => {
  try {
    const body = batchFileSchema.parse(req.body)
    const files = await prisma.file.findMany({
      where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'deleted' },
      include: { connectedAccount: true }
    })
    const deletedIds: string[] = []
    const syncedAccountIds = new Set<string>()
    const failed: Array<{ fileId: string; message: string }> = []

    for (const file of files) {
      try {
        if (file.provider === 's3') {
          await deleteS3Object(file)
        } else {
          const auth = await getAuthedGoogleClient(file.connectedAccount)
          const drive = google.drive({ version: 'v3', auth })
          await drive.files.delete({ fileId: file.providerFileId })
        }
        deletedIds.push(file.id)
        syncedAccountIds.add(file.connectedAccountId)
        await createAuditLog(req.user!.id, 'PERMANENT_DELETE_FILE', 'file', file.id, { name: file.name })
      } catch (error) {
        // Already permanently gone from Drive (e.g. trash emptied there):
        // drop the row instead of leaving it stuck in the Recycle Bin.
        if (isGoogleNotFound(error)) {
          deletedIds.push(file.id)
          syncedAccountIds.add(file.connectedAccountId)
          await createAuditLog(req.user!.id, 'PERMANENT_DELETE_FILE', 'file', file.id, { name: file.name, alreadyGone: true })
        } else {
          failed.push({ fileId: file.id, message: error instanceof Error ? error.message : 'Delete failed' })
        }
      }
    }

    if (deletedIds.length > 0) {
      await prisma.file.deleteMany({
        where: { id: { in: deletedIds }, userId: req.user!.id }
      })
    }

    for (const accountId of syncedAccountIds) {
      const account = files.find((file) => file.connectedAccountId === accountId)?.connectedAccount
      if (account?.provider === 's3') {
        await syncS3Quota(accountId).catch(() => undefined)
      } else {
        await syncGoogleQuota(accountId).catch(() => undefined)
      }
    }

    if (deletedIds.length === 0 && failed.length > 0) {
      return res.status(400).json({ code: 'FILES_DELETE_FAILED', message: 'No files were permanently deleted.', deleted: 0, failed })
    }
    return res.json({ status: 'ok', deleted: deletedIds.length, failed })
  } catch (error) {
    return next(error)
  }
})

fileRouter.get('/shared-links', async (req: AuthRequest, res, next) => {
  try {
    const shares = await prisma.fileShare.findMany({
      where: { userId: req.user!.id, enabled: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      include: { file: { include: { connectedAccount: { select: { email: true, provider: true } }, folder: { select: { id: true, name: true } } } } },
      orderBy: { createdAt: 'desc' },
    })
    return res.json({
      shares: shares.filter((share) => share.file.status === 'active').map((share) => {
        const url = share.token ? `${env.FRONTEND_URL}/public/files/${share.token}` : null
        return {
          id: share.id,
          url,
          createdAt: share.createdAt.toISOString(),
          expiresAt: share.expiresAt?.toISOString() ?? null,
          file: { ...share.file, sizeBytes: share.file.sizeBytes.toString() },
        }
      })
    })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/sync-google', async (req: AuthRequest, res, next) => {
  try {
    const body = z.object({ connectedAccountId: z.string().min(1).optional() }).parse(req.body ?? {})
    const accounts = await prisma.connectedAccount.findMany({
      where: { userId: req.user!.id, provider: 'google_drive', status: 'connected', ...(body.connectedAccountId ? { id: body.connectedAccountId } : {}) },
      select: { id: true },
    })

    // One broken account (expired token, Drive error) must not block
    // syncing the rest; report it alongside the accounts that synced.
    const results = []
    const errors: { accountId: string; message: string }[] = []
    for (const account of accounts) {
      try {
        results.push(await syncGoogleAppFolderFiles(account.id, req.user!.id))
      } catch (error) {
        errors.push({ accountId: account.id, message: error instanceof Error ? error.message : 'Sync failed.' })
      }
    }

    return res.json({
      status: 'ok',
      results,
      errors,
    })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/:id/extract', async (req: AuthRequest, res, next) => {
  try {
    const file = await prisma.file.findFirst({
      where: { id: String(req.params.id), userId: req.user!.id, status: 'active' },
      include: { connectedAccount: true },
    })
    if (!file) return res.status(404).json({ code: 'FILE_NOT_FOUND', message: 'File not found.' })
    const job = startArchiveExtraction(file)
    return res.status(202).json({ job })
  } catch (error) {
    if (error instanceof ArchiveExtractError) {
      return res.status(error.status).json({ code: error.code, message: error.message })
    }
    return next(error)
  }
})

fileRouter.get('/extract/:jobId', async (req: AuthRequest, res) => {
  const job = getArchiveExtractionJob(req.user!.id, String(req.params.jobId))
  if (!job) return res.status(404).json({ code: 'EXTRACT_JOB_NOT_FOUND', message: 'Extraction job not found.' })
  return res.json({ job })
})

fileRouter.get('/:id', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id }, include: { connectedAccount: { select: { id: true, email: true, provider: true } }, folder: { select: { id: true, name: true } } } })
    return res.json({ file: { ...file, sizeBytes: file.sizeBytes.toString() } })
  } catch (error) {
    return next(error)
  }
})

fileRouter.patch('/:id', async (req: AuthRequest, res, next) => {
  try {
    const body = z.object({ name: z.string().min(1).max(255).optional(), folderId: z.string().nullable().optional() }).parse(req.body)
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id }, include: { connectedAccount: true } })
    const drive = file.provider === 's3' ? null : google.drive({ version: 'v3', auth: await getAuthedGoogleClient(file.connectedAccount) })
    if (body.folderId) await prisma.folder.findFirstOrThrow({ where: { id: body.folderId, userId: req.user!.id, deletedAt: null } })
    if (body.name && drive) await drive.files.update({ fileId: file.providerFileId, requestBody: { name: body.name } })
    if (body.folderId !== undefined && body.folderId !== file.folderId) await moveFilePhysically(file, req.user!.id, body.folderId)
    const updated = await prisma.file.update({ where: { id: file.id }, data: { ...(body.name ? { name: body.name } : {}), ...(body.folderId !== undefined ? { folderId: body.folderId } : {}) }, include: { connectedAccount: { select: { id: true, email: true, provider: true } }, folder: { select: { id: true, name: true } } } })
    await createAuditLog(req.user!.id, 'UPDATE_FILE', 'file', updated.id, { name: updated.name, updates: body })
    return res.json({ file: { ...updated, sizeBytes: updated.sizeBytes.toString() } })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/:id/share', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id, status: 'active' } })
    const existingShare = await prisma.fileShare.findFirst({ where: { fileId: file.id, userId: req.user!.id, enabled: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, orderBy: { createdAt: 'desc' } })

    let shareId = existingShare?.id
    let token = existingShare?.token
    if (!existingShare) {
      token = randomToken(32)
      const share = await prisma.fileShare.create({ data: { fileId: file.id, userId: req.user!.id, token, tokenHash: hashToken(token) } })
      shareId = share.id
    }

    return res.status(existingShare ? 200 : 201).json({ url: `${env.FRONTEND_URL}/public/files/${token}`, shareId })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/:id/public-permission', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id }, include: { connectedAccount: true } })
    if (file.provider !== 'google_drive') {
      return res.status(400).json({ code: 'UNSUPPORTED_PROVIDER', message: 'Only Google Drive files can be made public.' })
    }
    const auth = await getAuthedGoogleClient(file.connectedAccount)
    const drive = google.drive({ version: 'v3', auth })
    // Explicit, user-initiated sharing: anyone with the link can view, not edit.
    await drive.permissions.create({
      fileId: file.providerFileId,
      requestBody: {
        role: 'reader',
        type: 'anyone'
      }
    })
    const metadata = await drive.files.get({ fileId: file.providerFileId, fields: 'webViewLink,webContentLink' })
    return res.json({ status: 'ok', url: metadata.data.webViewLink ?? metadata.data.webContentLink })
  } catch (error: any) {
    return res.status(500).json({ code: 'GOOGLE_API_ERROR', message: error.message || 'Failed to update Google Drive permissions.' })
  }
})

fileRouter.delete('/:id/public-permission', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id }, include: { connectedAccount: true } })
    if (file.provider !== 'google_drive') {
      return res.status(400).json({ code: 'UNSUPPORTED_PROVIDER', message: 'Only Google Drive files can be made public.' })
    }
    const auth = await getAuthedGoogleClient(file.connectedAccount)
    const drive = google.drive({ version: 'v3', auth })
    // Making a file public had no way back in the web; remove only the
    // anyone-with-the-link grant, named people keep their access.
    const permissions = await drive.permissions.list({ fileId: file.providerFileId, fields: 'permissions(id,type)' })
    let revoked = 0
    for (const permission of permissions.data.permissions ?? []) {
      if (permission.type === 'anyone' && permission.id) {
        await drive.permissions.delete({ fileId: file.providerFileId, permissionId: permission.id })
        revoked += 1
      }
    }
    return res.json({ status: 'ok', revoked })
  } catch (error: any) {
    return res.status(500).json({ code: 'GOOGLE_API_ERROR', message: error.message || 'Failed to update Google Drive permissions.' })
  }
})

fileRouter.delete('/:id/share', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    await prisma.fileShare.updateMany({ where: { fileId, userId: req.user!.id, enabled: true }, data: { enabled: false } })
    return res.json({ status: 'ok' })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/:id/preview-token', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const shared = await sharedWithMe(req.user!.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, ...fileAccessWhere(req.user!.id, shared), status: 'active' } })
    const token = randomToken(32)
    await prisma.filePreviewToken.create({ data: { fileId: file.id, userId: req.user!.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 10 * 60_000) } })
    const path = `/api/files/preview/${token}`
    return res.status(201).json({ path, url: `${req.protocol}://${req.get('host')}${path}` })
  } catch (error) {
    return next(error)
  }
})

fileRouter.get('/:id/view-url', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const shared = await sharedWithMe(req.user!.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, ...fileAccessWhere(req.user!.id, shared) }, include: { connectedAccount: true } })
    if (file.provider === 's3') return res.json({ url: null })
    const auth = await getAuthedGoogleClient(file.connectedAccount)
    const drive = google.drive({ version: 'v3', auth })
    const metadata = await drive.files.get({ fileId: file.providerFileId, fields: 'webViewLink,webContentLink' })
    return res.json({ url: metadata.data.webViewLink ?? metadata.data.webContentLink })
  } catch (error) {
    return next(error)
  }
})

// Move a file to another connected Google account: stream it from the
// source account into the target account's app folder, point the row at
// the new copy, then trash the original. The virtual folder placement is
// kept; sync preserves it when the folder lives on a different account.
fileRouter.post('/:id/move-account', async (req: AuthRequest, res, next) => {
  try {
    const body = z.object({ accountId: z.string().min(1) }).parse(req.body)
    const file = await prisma.file.findFirstOrThrow({
      where: { id: String(req.params.id), userId: req.user!.id, status: 'active' },
      include: { connectedAccount: true },
    })
    if (file.provider !== 'google_drive') {
      return res.status(400).json({ code: 'UNSUPPORTED_PROVIDER', message: 'Only Google Drive files can move between accounts.' })
    }
    if (file.connectedAccountId === body.accountId) {
      return res.status(400).json({ code: 'SAME_ACCOUNT', message: 'The file is already on that account.' })
    }
    // Google-native files (Docs, Sheets, ...) have no media download; they
    // would need an export, which changes the format. Refuse up front
    // instead of failing mid-stream with a raw Drive error.
    if (file.mimeType.startsWith('application/vnd.google-apps.')) {
      return res.status(400).json({ code: 'GOOGLE_NATIVE_FILE', message: 'Google Docs/Sheets files cannot move between accounts yet.' })
    }
    const target = await prisma.connectedAccount.findFirst({
      where: { id: body.accountId, userId: file.connectedAccount.userId, provider: 'google_drive', status: 'connected' },
    })
    if (!target) return res.status(404).json({ code: 'ACCOUNT_NOT_FOUND', message: 'Target account not found.' })

    // Check the target actually has room before streaming the whole file
    // through the server; a full account otherwise fails only at the end.
    const quota = await syncGoogleQuota(target.id).catch(() => null)
    if (quota?.availableBytes != null && file.sizeBytes > quota.availableBytes) {
      return res.status(400).json({ code: 'INSUFFICIENT_SPACE', message: 'The target account does not have enough free space for this file.' })
    }

    const sourceDrive = google.drive({ version: 'v3', auth: await getAuthedGoogleClient(file.connectedAccount) })
    const targetDrive = google.drive({ version: 'v3', auth: await getAuthedGoogleClient(target) })
    const download = await sourceDrive.files.get(
      { fileId: file.providerFileId, alt: 'media' },
      { responseType: 'stream' },
    )
    const appFolderId = await ensureGoogleAppFolder(target)
    const uploaded = await targetDrive.files.create({
      requestBody: { name: file.name, parents: [appFolderId] },
      media: { mimeType: file.mimeType, body: download.data as unknown as Readable },
      fields: 'id,size',
    })
    if (!uploaded.data.id) throw new Error('Upload to target account returned no file id.')
    try {
      await prisma.file.update({
        where: { id: file.id },
        data: { connectedAccountId: target.id, providerFileId: uploaded.data.id },
      })
    } catch (error) {
      // The row still points at the original, so the copy just uploaded
      // is an orphan that sync would import as a duplicate. Remove it.
      await setGoogleFileTrashed(target, uploaded.data.id, true).catch(() => undefined)
      throw error
    }
    // If trashing the original fails, the leftover copy sits in the source
    // app folder and sync re-imports it as a duplicate file. Retry once,
    // then tell the caller instead of swallowing it.
    let warning: string | undefined
    try {
      await setGoogleFileTrashed(file.connectedAccount, file.providerFileId, true)
    } catch {
      try {
        await setGoogleFileTrashed(file.connectedAccount, file.providerFileId, true)
      } catch {
        warning = 'File moved, but the original could not be trashed on the source account and may reappear as a duplicate after sync.'
      }
    }
    syncGoogleQuota(file.connectedAccountId).catch(() => undefined)
    syncGoogleQuota(target.id).catch(() => undefined)
    return res.json({ ok: true, account: { id: target.id, email: target.email }, ...(warning ? { warning } : {}) })
  } catch (error) { return next(error) }
})

fileRouter.get('/:id/download', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const shared = await sharedWithMe(req.user!.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, ...fileAccessWhere(req.user!.id, shared) }, include: { connectedAccount: true } })
    return streamProviderFile(file, req.headers.range, res, { disposition: 'attachment' })
  } catch (error) {
    return next(error)
  }
})

fileRouter.get('/:id/thumbnail', async (req: AuthRequest, res, next) => {
  try {
    const shared = await sharedWithMe(req.user!.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: String(req.params.id), ...fileAccessWhere(req.user!.id, shared), status: 'active' }, include: { connectedAccount: true } })
    return await sendThumbnail(file, res)
  } catch (error) {
    return next(error)
  }
})

fileRouter.delete('/:id', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id, status: 'active' }, include: { connectedAccount: true } })
    if (file.provider === 'google_drive') await setGoogleFileTrashed(file.connectedAccount, file.providerFileId, true)
    await prisma.file.update({ where: { id: file.id }, data: { status: 'deleted', deletedAt: new Date() } })
    await createAuditLog(req.user!.id, 'TRASH_FILE', 'file', file.id, { name: file.name })
    return res.json({ status: 'ok' })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/batch-download', async (req: AuthRequest, res, next) => {
  try {
    const body = batchFileSchema.parse(req.body)
    const files = await prisma.file.findMany({
      where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'active' },
      include: { connectedAccount: true }
    })
    if (files.length === 0) return res.status(404).json({ code: 'FILES_NOT_FOUND', message: 'No files found.' })

    res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', 'attachment; filename="unidrive-download.zip"')

    const archive = new ZipArchive({ zlib: { level: 9 } })
    archive.on('error', (err: any) => {
      throw err
    })
    archive.pipe(res)

    for (const file of files) {
      try {
        let stream: Readable
        let fileName = file.name
        if (file.provider === 's3') {
          const config = await getS3ConfigForAccount(file.connectedAccountId)
          const client = createS3Client(config)
          const response = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: file.providerFileId }))
          stream = response.Body as Readable
        } else {
          const auth = await getAuthedGoogleClient(file.connectedAccount)
          const headers = normalizeHeaders(await auth.getRequestHeaders())
          const exportTarget = googleDownloadExportMimeTypes[file.mimeType]
          if (exportTarget) {
            fileName = withExtension(file.name, exportTarget.extension)
          }
          const url = exportTarget
            ? `https://www.googleapis.com/drive/v3/files/${file.providerFileId}/export?mimeType=${encodeURIComponent(exportTarget.mimeType)}`
            : `https://www.googleapis.com/drive/v3/files/${file.providerFileId}?alt=media`
          const response = await fetch(url, { headers })
          if (!response.ok || !response.body) continue
          stream = Readable.fromWeb(response.body as any)
        }
        archive.append(stream, { name: fileName })
      } catch (err) {
        console.error(`Failed to add file ${file.name} to zip:`, err)
      }
    }

    await archive.finalize()
  } catch (error) {
    return next(error)
  }
})
