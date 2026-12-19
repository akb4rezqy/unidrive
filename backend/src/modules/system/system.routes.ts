import { Router } from 'express'
import { z } from 'zod'
import path from 'path'
import fs from 'fs'
import { requireAdmin, requireAuth } from '../../middleware/auth.middleware.js'
import { prisma } from '../../config/prisma.js'
import { decryptText, encryptText } from '../../utils/crypto.js'
import Busboy from 'busboy'

export const systemRouter = Router()

// Everything under /system changes or exposes instance-wide state, so it is admin-only.
systemRouter.use(requireAuth, requireAdmin)


systemRouter.get('/admin-settings', async (req, res, next) => {
  try {
    const [setting, quotaSetting, sharedPoolSetting] = await Promise.all([
      prisma.appSetting.findUnique({ where: { key: 'registration_open' } }),
      prisma.appSetting.findUnique({ where: { key: 'registration_quota' } }),
      prisma.appSetting.findUnique({ where: { key: 'shared_pool' } }),
    ])
    const users = await prisma.user.findMany({ orderBy: { createdAt: 'asc' }, select: { id: true, name: true, email: true, role: true, storageQuotaBytes: true, createdAt: true } })
    const usage = await prisma.file.groupBy({ by: ['userId'], where: { status: 'active' }, _sum: { sizeBytes: true } })
    const usageByUser = new Map(usage.map((row) => [row.userId, row._sum.sizeBytes ?? 0n]))
    return res.json({
      registrationOpen: setting ? setting.value === 'true' : null,
      registrationQuota: quotaSetting ? Number(quotaSetting.value) : null,
      sharedPool: sharedPoolSetting?.value === 'true',
      users: users.map((user) => ({
        ...user,
        storageQuotaBytes: user.storageQuotaBytes?.toString() ?? null,
        usedBytes: (usageByUser.get(user.id) ?? 0n).toString(),
        createdAt: user.createdAt.toISOString(),
      })),
    })
  } catch (error) {
    return next(error)
  }
})

systemRouter.put('/admin-settings', async (req, res, next) => {
  try {
    const body = z.object({
      registrationOpen: z.boolean().optional(),
      registrationQuota: z.number().int().positive().max(100000).nullable().optional(),
      sharedPool: z.boolean().optional(),
    }).parse(req.body)
    if (body.registrationOpen !== undefined) {
      await prisma.appSetting.upsert({
        where: { key: 'registration_open' },
        create: { key: 'registration_open', value: String(body.registrationOpen) },
        update: { value: String(body.registrationOpen) },
      })
    }
    if (body.registrationQuota !== undefined) {
      if (body.registrationQuota === null) {
        await prisma.appSetting.deleteMany({ where: { key: 'registration_quota' } })
      } else {
        await prisma.appSetting.upsert({
          where: { key: 'registration_quota' },
          create: { key: 'registration_quota', value: String(body.registrationQuota) },
          update: { value: String(body.registrationQuota) },
        })
      }
    }
    if (body.sharedPool !== undefined) {
      await prisma.appSetting.upsert({
        where: { key: 'shared_pool' },
        create: { key: 'shared_pool', value: String(body.sharedPool) },
        update: { value: String(body.sharedPool) },
      })
    }
    return res.json({ status: 'ok', registrationOpen: body.registrationOpen, registrationQuota: body.registrationQuota, sharedPool: body.sharedPool })
  } catch (error) {
    return next(error)
  }
})

systemRouter.patch('/users/:id/quota', async (req, res, next) => {
  try {
    const body = z.object({ quotaGb: z.number().positive().max(100000).nullable() }).parse(req.body)
    const user = await prisma.user.update({
      where: { id: String(req.params.id) },
      data: { storageQuotaBytes: body.quotaGb === null ? null : BigInt(Math.round(body.quotaGb * 1024 ** 3)) },
      select: { id: true, storageQuotaBytes: true },
    })
    return res.json({ status: 'ok', userId: user.id, storageQuotaBytes: user.storageQuotaBytes?.toString() ?? null })
  } catch (error) {
    return next(error)
  }
})

systemRouter.get('/google-config', async (req, res, next) => {
  try {
    const config = await prisma.providerConfig.findFirst({
      where: { userId: null, provider: 'google_drive', status: 'active' },
      orderBy: { createdAt: 'desc' }
    })

    const defaultRedirect = `${req.protocol}://${req.get('host')}/connected-accounts/google/callback`

    if (!config) {
      return res.json({
        exists: false,
        defaultRedirectUri: defaultRedirect
      })
    }

    let clientId = ''
    try {
      clientId = decryptText(config.clientIdEncrypted)
    } catch {
      clientId = ''
    }

    return res.json({
      exists: true,
      clientId,
      redirectUri: config.redirectUri,
      hasSecret: !!config.clientSecretEncrypted,
      defaultRedirectUri: defaultRedirect
    })
  } catch (error) {
    return next(error)
  }
})

systemRouter.post('/google-config', async (req, res, next) => {
  try {
    const { clientId, clientSecret, redirectUri } = req.body

    if (!clientId) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'Client ID is required.' })
    }

    const defaultRedirect = `${req.protocol}://${req.get('host')}/connected-accounts/google/callback`
    const finalRedirectUri = redirectUri || defaultRedirect

    const scopes = [
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile',
    ]

    // Disable old global active config
    await prisma.providerConfig.updateMany({
      where: { userId: null, provider: 'google_drive', status: 'active' },
      data: { status: 'disabled' }
    })

    // Retrieve the old config to see if we need to reuse the secret if it was not provided in the request
    let finalSecret = clientSecret
    if (!finalSecret) {
      const oldConfig = await prisma.providerConfig.findFirst({
        where: { userId: null, provider: 'google_drive', status: 'disabled' },
        orderBy: { createdAt: 'desc' }
      })
      if (oldConfig) {
        try {
          finalSecret = decryptText(oldConfig.clientSecretEncrypted)
        } catch {
          // ignore
        }
      }
    }

    if (!finalSecret) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'Client Secret is required for first-time setup.' })
    }

    const config = await prisma.providerConfig.create({
      data: {
        userId: null,
        provider: 'google_drive',
        clientIdEncrypted: encryptText(clientId),
        clientSecretEncrypted: encryptText(finalSecret),
        redirectUri: finalRedirectUri,
        scopes,
        status: 'active'
      }
    })

    return res.status(201).json({
      status: 'success',
      message: 'Global Google OAuth configuration updated successfully.',
      id: config.id
    })
  } catch (error) {
    return next(error)
  }
})

systemRouter.get('/backup', (req, res, next) => {
  try {
    const dbPath = getDatabaseFilePath()
    if (!fs.existsSync(dbPath)) {
      return res.status(404).json({ code: 'NOT_FOUND', message: 'Database file not found.' })
    }
    res.setHeader('Content-Disposition', 'attachment; filename=unidrive-backup.db')
    res.setHeader('Content-Type', 'application/octet-stream')
    const fileStream = fs.createReadStream(dbPath)
    fileStream.pipe(res)
  } catch (error) {
    return next(error)
  }
})

systemRouter.post('/restore', (req, res, next) => {
  try {
    const contentType = req.headers['content-type']
    if (!contentType?.includes('multipart/form-data')) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'multipart/form-data required.' })
    }

    const busboy = Busboy({ headers: req.headers, limits: { files: 1 } })
    let fileReceived = false

    busboy.on('file', (name, fileStream, info) => {
      fileReceived = true
      const dbPath = getDatabaseFilePath()
      const tempDbPath = dbPath + '.tmp'
      const writeStream = fs.createWriteStream(tempDbPath)

      fileStream.pipe(writeStream)

      writeStream.on('finish', async () => {
        try {
          // Disconnect prisma client first to release database lock
          await prisma.$disconnect()

          // Replace old database file with restored database file
          fs.renameSync(tempDbPath, dbPath)

          res.json({
            status: 'success',
            message: 'Database restored successfully. Server will restart in 2 seconds.'
          })

          // Graceful exit after response is sent
          setTimeout(() => {
            console.log('Database restored. Exiting to allow PM2 restart.')
            process.exit(0)
          }, 2000)

        } catch (err: any) {
          if (fs.existsSync(tempDbPath)) {
            try { fs.unlinkSync(tempDbPath) } catch {}
          }
          console.error('Failed to restore database:', err)
          return res.status(500).json({
            code: 'RESTORE_FAILED',
            message: 'Failed to restore database.',
            error: err.message
          })
        }
      })

      writeStream.on('error', (err) => {
        if (fs.existsSync(tempDbPath)) {
          try { fs.unlinkSync(tempDbPath) } catch {}
        }
        console.error('Write error on temp DB:', err)
        return res.status(500).json({
          code: 'WRITE_ERROR',
          message: 'Failed to write temporary database file.',
          error: err.message
        })
      })
    })

    busboy.on('error', (err) => {
      console.error('Busboy error:', err)
      if (!res.headersSent) {
        next(err)
      }
    })

    busboy.on('finish', () => {
      if (!fileReceived && !res.headersSent) {
        return res.status(400).json({ code: 'BAD_REQUEST', message: 'No file uploaded.' })
      }
    })

    req.pipe(busboy)
  } catch (error) {
    return next(error)
  }
})

function getDatabaseFilePath(): string {
  const dbUrl = process.env.DATABASE_URL || 'file:./dev.db'
  let cleanPath = dbUrl.replace(/^(sqlite|file):/, '')

  if (cleanPath.includes('?')) {
    cleanPath = cleanPath.split('?')[0]
  }

  if (!path.isAbsolute(cleanPath)) {
    let baseDir = path.resolve(process.cwd(), 'prisma')
    if (!fs.existsSync(baseDir)) {
      baseDir = path.resolve(process.cwd(), 'backend', 'prisma')
    }
    if (!fs.existsSync(baseDir)) {
      baseDir = path.resolve(process.cwd(), '..', 'backend', 'prisma')
    }
    return path.resolve(baseDir, cleanPath)
  }

  return cleanPath
}
