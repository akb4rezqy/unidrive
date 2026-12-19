import { prisma } from '../../config/prisma.js'

// Shared pool: when the admin turns it on, regular users upload into the
// admin's connected accounts instead of connecting their own. Files stay
// owned by (and only visible to) the uploading user; only the physical
// storage is the admin's.
export async function sharedPoolEnabled() {
  const setting = await prisma.appSetting.findUnique({ where: { key: 'shared_pool' } })
  return setting?.value === 'true'
}

export async function poolOwnerIds(userId: string): Promise<string[]> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
  if (!user || user.role === 'admin' || !(await sharedPoolEnabled())) return [userId]
  const admins = await prisma.user.findMany({ where: { role: 'admin' }, select: { id: true } })
  return [userId, ...admins.map((admin) => admin.id)]
}
