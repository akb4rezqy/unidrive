import { Router } from 'express'
import { google } from 'googleapis'
import { z } from 'zod'
import { prisma } from '../../config/prisma.js'
import { poolOwnerIds } from '../system/pool.js'
import { sharedWithMe } from '../invites/shared-access.js'
import { requireAuth, type AuthRequest } from '../../middleware/auth.middleware.js'
import { getAuthedGoogleClient, ensureGoogleAppFolder, setGoogleFileTrashed } from '../google/google.service.js'
import { createAuditLog } from '../../utils/audit.js'

export const folderRouter = Router()
folderRouter.use(requireAuth)

const defaultFolderColor = '#3b82f6'
const defaultFolderIconUrl = 'https://api.iconify.design/lucide/folder.svg'
const iconUrlSchema = z.string().url().regex(/^https:\/\/api\.iconify\.design\/lucide[:/]/).max(2048)
const colorSchema = z.string().regex(/^(#[0-9a-fA-F]{6}|text-[a-z]+-[0-9]+)$/).max(64)

const createSchema = z.object({
  name: z.string().min(1).max(255),
  color: colorSchema.optional(),
  iconUrl: iconUrlSchema.nullable().optional(),
  parentId: z.string().nullable().optional(),
})

function serializeFolder(folder: { id: string; name: string; color: string; iconUrl?: string | null; parentId?: string | null; providerFolderId?: string | null; createdAt: Date; updatedAt: Date }) {
  return { ...folder, providerFolderId: folder.providerFolderId ?? null, createdAt: folder.createdAt.toISOString(), updatedAt: folder.updatedAt.toISOString() }
}

async function ensureProviderFolderIds(
  folders: Array<{ id: string; name: string; parentId: string | null; providerFolderId: string | null }>,
  userId: string
) {
  const foldersWithoutId = folders.filter((f) => !f.providerFolderId)
  if (foldersWithoutId.length === 0) return

  const ownerIds = await poolOwnerIds(userId)
  const connectedAccount = await prisma.connectedAccount.findFirst({
    where: { userId: { in: ownerIds }, provider: 'google_drive', status: 'connected' },
    orderBy: { createdAt: 'asc' }
  })
  if (!connectedAccount) return

  try {
    const auth = await getAuthedGoogleClient(connectedAccount)
    const drive = google.drive({ version: 'v3', auth })
    const appFolderId = await ensureGoogleAppFolder(connectedAccount)

    for (const folder of foldersWithoutId) {
      try {
        let parentGoogleId = appFolderId
        if (folder.parentId) {
          const parentFolder = await prisma.folder.findFirst({
            where: { id: folder.parentId, userId }
          })
          if (parentFolder?.providerFolderId) {
            parentGoogleId = parentFolder.providerFolderId
          }
        }

        const driveFolder = await drive.files.create({
          requestBody: {
            name: folder.name,
            mimeType: 'application/vnd.google-apps.folder',
            parents: [parentGoogleId]
          },
          fields: 'id'
        })

        const gId = driveFolder.data.id ?? null
        if (gId) {
          await prisma.folder.update({
            where: { id: folder.id },
            data: { providerFolderId: gId, connectedAccountId: connectedAccount.id }
          })
          folder.providerFolderId = gId
        }
      } catch (error) {
        console.error(`Failed self-healing for folder ${folder.id}:`, error)
      }
    }
  } catch (error) {
    console.error('Failed self-healing Google Drive auth:', error)
  }
}

folderRouter.get('/', async (req: AuthRequest, res, next) => {
  try {
    const query = z.object({ parentId: z.string().nullable().optional(), all: z.string().optional() }).parse(req.query)
    const shared = await sharedWithMe(req.user!.id)
    const folders = await prisma.folder.findMany({
      where: {
        deletedAt: null,
        // At the recipient's root, a shared folder shows even when its real
        // parent folder was not shared with them.
        OR: query.all === '1' || query.parentId
          ? [{ userId: req.user!.id }, ...(shared.folderIds.length ? [{ id: { in: shared.folderIds } }] : [])]
          : [{ userId: req.user!.id, parentId: null }, ...(shared.folderIds.length ? [{ id: { in: shared.folderIds } }] : [])],
        ...(query.all === '1' || !query.parentId ? {} : { parentId: query.parentId }),
      },
      select: { id: true, userId: true, name: true, color: true, iconUrl: true, parentId: true, providerFolderId: true, createdAt: true, updatedAt: true, pinnedAt: true },
      orderBy: { updatedAt: 'desc' },
    })
    await ensureProviderFolderIds(folders.filter((folder) => folder.userId === req.user!.id), req.user!.id)
    return res.json({ folders: folders.map((folder) => ({ ...serializeFolder(folder), shared: folder.userId !== req.user!.id })) })
  } catch (error) {
    return next(error)
  }
})

folderRouter.get('/recent', async (req: AuthRequest, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit ?? 4), 4)
    const folders = await prisma.folder.findMany({
      where: { userId: req.user!.id, deletedAt: null },
      select: { id: true, name: true, color: true, iconUrl: true, parentId: true, providerFolderId: true, createdAt: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: limit,
    })
    await ensureProviderFolderIds(folders, req.user!.id)
    return res.json({ folders: folders.map(serializeFolder) })
  } catch (error) {
    return next(error)
  }
})

folderRouter.post('/', async (req: AuthRequest, res, next) => {
  try {
    const body = createSchema.parse(req.body)
    let parentFolder = null
    if (body.parentId) {
      parentFolder = await prisma.folder.findFirstOrThrow({
        where: { id: body.parentId, userId: req.user!.id, deletedAt: null }
      })
    }

    // A subfolder lives on its parent folder's account; a root folder goes
    // to the first connected account.
    const ownerIds = await poolOwnerIds(req.user!.id)
    const connectedAccount = parentFolder?.connectedAccountId
      ? await prisma.connectedAccount.findFirst({ where: { id: parentFolder.connectedAccountId, userId: { in: ownerIds }, provider: 'google_drive', status: 'connected' } })
      : await prisma.connectedAccount.findFirst({ where: { userId: { in: ownerIds }, provider: 'google_drive', status: 'connected' }, orderBy: { createdAt: 'asc' } })

    let providerFolderId: string | null = null
    if (connectedAccount) {
      // No silent fallback to a database-only folder: if Drive rejects the
      // create, the request fails and no row is left behind to diverge.
      const auth = await getAuthedGoogleClient(connectedAccount)
      const drive = google.drive({ version: 'v3', auth })

      let googleParentId = await ensureGoogleAppFolder(connectedAccount)
      if (parentFolder?.providerFolderId && parentFolder.connectedAccountId === connectedAccount.id) {
        googleParentId = parentFolder.providerFolderId
      }

      const driveFolder = await drive.files.create({
        requestBody: {
          name: body.name,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [googleParentId]
        },
        fields: 'id'
      })
      providerFolderId = driveFolder.data.id ?? null
      if (!providerFolderId) throw new Error('Google Drive did not return a folder id.')
    }

    const folder = await prisma.folder.create({
      data: {
        userId: req.user!.id,
        name: body.name,
        color: body.color ?? defaultFolderColor,
        iconUrl: body.iconUrl ?? defaultFolderIconUrl,
        parentId: body.parentId ?? null,
        providerFolderId,
        connectedAccountId: connectedAccount?.id ?? null
      },
      select: { id: true, name: true, color: true, iconUrl: true, parentId: true, providerFolderId: true, createdAt: true, updatedAt: true },
    })
    await createAuditLog(req.user!.id, 'CREATE_FOLDER', 'folder', folder.id, { name: folder.name })
    return res.status(201).json({ folder: serializeFolder(folder) })
  } catch (error) {
    return next(error)
  }
})

folderRouter.patch('/:id', async (req: AuthRequest, res, next) => {
  try {
    const body = createSchema.partial().parse(req.body)
    const folderId = String(req.params.id)
    if (body.parentId === folderId) return res.status(400).json({ code: 'FOLDER_INVALID_PARENT', message: 'Folder cannot be moved into itself.' })

    const folderRecord = await prisma.folder.findFirstOrThrow({
      where: { id: folderId, userId: req.user!.id, deletedAt: null },
      include: { connectedAccount: true }
    })

    if (body.parentId) {
      await prisma.folder.findFirstOrThrow({ where: { id: body.parentId, userId: req.user!.id, deletedAt: null } })
      const folders = await prisma.folder.findMany({ where: { userId: req.user!.id, deletedAt: null }, select: { id: true, parentId: true } })
      const descendantIds = new Set<string>([folderId])
      let changed = true
      while (changed) {
        changed = false
        for (const folder of folders) {
          if (folder.parentId && descendantIds.has(folder.parentId) && !descendantIds.has(folder.id)) {
            descendantIds.add(folder.id)
            changed = true
          }
        }
      }
      if (descendantIds.has(body.parentId)) return res.status(400).json({ code: 'FOLDER_INVALID_PARENT', message: 'Folder cannot be moved into itself or a child folder.' })
    }

    // Rename/move on Drive first and let failures fail the request; a
    // database-only rename is exactly how web and Drive drift apart.
    if (body.name && folderRecord.providerFolderId && folderRecord.connectedAccount) {
      const auth = await getAuthedGoogleClient(folderRecord.connectedAccount)
      const drive = google.drive({ version: 'v3', auth })
      await drive.files.update({
        fileId: folderRecord.providerFolderId,
        requestBody: { name: body.name }
      })
    }

    if (body.parentId !== undefined && folderRecord.providerFolderId && folderRecord.connectedAccount) {
      const newParent = body.parentId
        ? await prisma.folder.findFirst({ where: { id: body.parentId, userId: req.user!.id } })
        : null
      // A folder cannot physically move into another account's folder; that
      // placement stays virtual in the database, same as pooled files.
      const sameAccount = !newParent || newParent.connectedAccountId === folderRecord.connectedAccountId
      if (sameAccount) {
        const auth = await getAuthedGoogleClient(folderRecord.connectedAccount)
        const drive = google.drive({ version: 'v3', auth })

        const newGoogleParentId = newParent?.providerFolderId ?? await ensureGoogleAppFolder(folderRecord.connectedAccount)
        const fileInfo = await drive.files.get({ fileId: folderRecord.providerFolderId, fields: 'parents' })
        const previousParents = fileInfo.data.parents?.join(',')

        await drive.files.update({
          fileId: folderRecord.providerFolderId,
          addParents: newGoogleParentId,
          removeParents: previousParents,
          fields: 'id, parents'
        })
      }
    }

    const folder = await prisma.folder.updateMany({
      where: { id: folderId, userId: req.user!.id, deletedAt: null },
      data: { ...(body.name ? { name: body.name } : {}), ...(body.color ? { color: body.color } : {}), ...(body.iconUrl !== undefined ? { iconUrl: body.iconUrl } : {}), ...(body.parentId !== undefined ? { parentId: body.parentId } : {}) },
    })
    if (folder.count === 0) return res.status(404).json({ code: 'FOLDER_NOT_FOUND', message: 'Folder not found.' })
    const updated = await prisma.folder.findFirstOrThrow({
      where: { id: folderId, userId: req.user!.id },
      select: { id: true, name: true, color: true, iconUrl: true, parentId: true, providerFolderId: true, createdAt: true, updatedAt: true },
    })
    await createAuditLog(req.user!.id, 'UPDATE_FOLDER', 'folder', updated.id, { name: updated.name, updates: body })
    return res.json({ folder: serializeFolder(updated) })
  } catch (error) {
    return next(error)
  }
})

// Pin a folder to the top of the file list. At most four pinned folders
// per user; pinning a fifth is rejected so the grid stays one row.
folderRouter.patch('/:id/pin', async (req: AuthRequest, res, next) => {
  try {
    const folder = await prisma.folder.findFirstOrThrow({ where: { id: String(req.params.id), userId: req.user!.id, deletedAt: null } })
    if (folder.pinnedAt) {
      await prisma.folder.update({ where: { id: folder.id }, data: { pinnedAt: null } })
      return res.json({ ok: true, pinned: false })
    }
    const pinnedCount = await prisma.folder.count({ where: { userId: req.user!.id, deletedAt: null, pinnedAt: { not: null } } })
    if (pinnedCount >= 4) {
      return res.status(400).json({ code: 'PIN_LIMIT', message: 'You can pin at most 4 folders. Unpin one first.' })
    }
    await prisma.folder.update({ where: { id: folder.id }, data: { pinnedAt: new Date() } })
    return res.json({ ok: true, pinned: true })
  } catch (error) { return next(error) }
})

folderRouter.delete('/:id', async (req: AuthRequest, res, next) => {
  try {
    const rootId = String(req.params.id)
    const root = await prisma.folder.findFirstOrThrow({ where: { id: rootId, userId: req.user!.id, deletedAt: null }, include: { connectedAccount: true } })
    const folders = await prisma.folder.findMany({ where: { userId: req.user!.id, deletedAt: null }, select: { id: true, parentId: true } })
    const folderIds = new Set<string>([root.id])
    let changed = true
    while (changed) {
      changed = false
      for (const folder of folders) {
        if (folder.parentId && folderIds.has(folder.parentId) && !folderIds.has(folder.id)) {
          folderIds.add(folder.id)
          changed = true
        }
      }
    }

    // Trash the Drive folder too; its contents follow it into Drive trash.
    if (root.providerFolderId && root.connectedAccount) {
      await setGoogleFileTrashed(root.connectedAccount, root.providerFolderId, true)
    }
    const deletedAt = new Date()
    await prisma.$transaction([
      prisma.file.updateMany({ where: { userId: req.user!.id, status: 'active', folderId: { in: [...folderIds] } }, data: { status: 'deleted', deletedAt } }),
      prisma.folder.updateMany({ where: { id: { in: [...folderIds] }, userId: req.user!.id }, data: { deletedAt } }),
    ])

    await createAuditLog(req.user!.id, 'DELETE_FOLDER', 'folder', root.id, { name: root.name })
    return res.json({ status: 'ok' })
  } catch (error) {
    return next(error)
  }
})
