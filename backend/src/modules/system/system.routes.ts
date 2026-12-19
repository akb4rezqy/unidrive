import { Router } from 'express'
import { z } from 'zod'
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

// Backup is a JSON dump of every table (the database is MySQL, there is no
// database file to download). Restore replaces all rows with the dump.
async function listTables(): Promise<string[]> {
  const rows = await prisma.$queryRawUnsafe<{ TABLE_NAME: string }[]>(
    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME <> '_prisma_migrations' ORDER BY TABLE_NAME",
  )
  return rows.map((r) => r.TABLE_NAME)
}

systemRouter.get('/backup', async (req, res, next) => {
  try {
    const tables: Record<string, unknown[]> = {}
    for (const table of await listTables()) {
      tables[table] = await prisma.$queryRawUnsafe<unknown[]>('SELECT * FROM `' + table + '`')
    }
    const payload = JSON.stringify({ app: 'unidrive', version: 1, exportedAt: new Date().toISOString(), tables },
      (_key, value) => (typeof value === 'bigint' ? { __bigint: value.toString() } : value))
    res.setHeader('Content-Disposition', 'attachment; filename=unidrive-backup.json')
    res.setHeader('Content-Type', 'application/json')
    return res.send(payload)
  } catch (error) { return next(error) }
})

systemRouter.post('/restore', (req, res, next) => {
  const contentType = req.headers['content-type']
  if (!contentType?.includes('multipart/form-data')) {
    return res.status(400).json({ code: 'BAD_REQUEST', message: 'multipart/form-data required.' })
  }
  const busboy = Busboy({ headers: req.headers, limits: { files: 1, fileSize: 100 * 1024 * 1024 } })
  let received = false
  busboy.on('file', (_name, fileStream) => {
    received = true
    let truncated = false
    const chunks: Buffer[] = []
    fileStream.on('limit', () => { truncated = true })
    fileStream.on('data', (chunk: Buffer) => chunks.push(chunk))
    fileStream.on('end', async () => {
      try {
        if (truncated) {
          return res.status(400).json({ code: 'BAD_BACKUP', message: 'Backup file is larger than 100 MB.' })
        }
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'), (_key, value) =>
          value && typeof value === 'object' && '__bigint' in value ? BigInt(value.__bigint) : value)
        if (parsed?.app !== 'unidrive' || !parsed.tables || typeof parsed.tables !== 'object' || Array.isArray(parsed.tables)) {
          return res.status(400).json({ code: 'BAD_BACKUP', message: 'That file is not a UniDrive backup.' })
        }
        // Validate the whole dump before deleting anything: every current
        // table must be present, and every row may only name real columns.
        // Column names come from the file, so this also keeps them out of
        // the INSERT statements unless they exist in the schema.
        const tables = await listTables()
        const columnRows = await prisma.$queryRawUnsafe<{ TABLE_NAME: string; COLUMN_NAME: string }[]>(
          "SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()",
        )
        const columnsByTable = new Map<string, Set<string>>()
        for (const r of columnRows) {
          if (!columnsByTable.has(r.TABLE_NAME)) columnsByTable.set(r.TABLE_NAME, new Set())
          columnsByTable.get(r.TABLE_NAME)!.add(r.COLUMN_NAME)
        }
        const entries: [string, Record<string, unknown>[]][] = []
        for (const table of tables) {
          const rows = (parsed.tables as Record<string, unknown>)[table]
          if (!Array.isArray(rows)) {
            return res.status(400).json({ code: 'BAD_BACKUP', message: `Backup is missing table ${table}.` })
          }
          const knownColumns = columnsByTable.get(table) ?? new Set<string>()
          for (const row of rows) {
            if (!row || typeof row !== 'object' || Array.isArray(row)) {
              return res.status(400).json({ code: 'BAD_BACKUP', message: `Backup table ${table} contains an invalid row.` })
            }
            for (const column of Object.keys(row)) {
              if (!knownColumns.has(column)) {
                return res.status(400).json({ code: 'BAD_BACKUP', message: `Backup table ${table} has unknown column ${column}.` })
              }
            }
          }
          entries.push([table, rows as Record<string, unknown>[]])
        }
        // One transaction on one connection: FOREIGN_KEY_CHECKS is a
        // session setting, so it only holds inside the transaction, and a
        // failure halfway rolls the deletes back instead of leaving the
        // database half empty.
        await prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0')
          try {
            for (const [table, rows] of entries) {
              await tx.$executeRawUnsafe('DELETE FROM `' + table + '`')
              for (const row of rows) {
                const columns = Object.keys(row)
                if (!columns.length) continue
                const placeholders = columns.map(() => '?').join(', ')
                await tx.$executeRawUnsafe(
                  'INSERT INTO `' + table + '` (' + columns.map((c) => '`' + c + '`').join(', ') + ') VALUES (' + placeholders + ')',
                  ...columns.map((c) => typeof row[c] === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(row[c] as string) ? new Date(row[c] as string) : typeof row[c] === 'object' && row[c] !== null && !(row[c] instanceof Date) && !Buffer.isBuffer(row[c]) ? JSON.stringify(row[c]) : row[c]),
                )
              }
            }
          } finally {
            await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1')
          }
        }, { maxWait: 10000, timeout: 120000 })
        return res.json({ status: 'success', message: 'Backup restored.' })
      } catch (err: any) {
        console.error('Restore failed:', err)
        if (!res.headersSent) return res.status(500).json({ code: 'RESTORE_FAILED', message: 'Failed to restore backup.', error: err.message })
      }
    })
  })
  busboy.on('error', (err) => { if (!res.headersSent) next(err) })
  busboy.on('finish', () => {
    if (!received && !res.headersSent) res.status(400).json({ code: 'BAD_REQUEST', message: 'No backup file received.' })
  })
  req.pipe(busboy)
})

