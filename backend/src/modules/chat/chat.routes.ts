import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../../config/prisma.js'
import { requireAuth, type AuthRequest } from '../../middleware/auth.middleware.js'

export const chatRouter = Router()
chatRouter.use(requireAuth)

const sendSchema = z.object({ toUserId: z.string().min(1), body: z.string().trim().min(1).max(4000) })

function serialize(m: { id: string; fromUserId: string; toUserId: string; body: string; createdAt: Date }) {
  return { id: m.id, fromUserId: m.fromUserId, toUserId: m.toUserId, body: m.body, createdAt: m.createdAt.toISOString() }
}

// Conversation list: every other user with the latest message either way.
chatRouter.get('/conversations', async (req: AuthRequest, res, next) => {
  try {
    const me = req.user!.id
    const [users, messages] = await Promise.all([
      prisma.user.findMany({ where: { id: { not: me }, status: 'active' }, select: { id: true, name: true, email: true }, orderBy: { name: 'asc' } }),
      prisma.message.findMany({ where: { OR: [{ fromUserId: me }, { toUserId: me }] }, orderBy: { createdAt: 'desc' }, take: 500 }),
    ])
    const latest = new Map<string, (typeof messages)[number]>()
    for (const m of messages) {
      const other = m.fromUserId === me ? m.toUserId : m.fromUserId
      if (!latest.has(other)) latest.set(other, m)
    }
    return res.json({
      conversations: users.map((u) => ({ user: u, lastMessage: latest.has(u.id) ? serialize(latest.get(u.id)!) : null })),
    })
  } catch (error) { return next(error) }
})

chatRouter.get('/with/:userId', async (req: AuthRequest, res, next) => {
  try {
    const me = req.user!.id
    const other = String(req.params.userId)
    const messages = await prisma.message.findMany({
      where: { OR: [{ fromUserId: me, toUserId: other }, { fromUserId: other, toUserId: me }] },
      orderBy: { createdAt: 'asc' },
      take: 500,
    })
    return res.json({ messages: messages.map(serialize) })
  } catch (error) { return next(error) }
})

chatRouter.post('/', async (req: AuthRequest, res, next) => {
  try {
    const body = sendSchema.parse(req.body)
    if (body.toUserId === req.user!.id) return res.status(400).json({ error: 'You cannot message yourself' })
    const recipient = await prisma.user.findFirst({ where: { id: body.toUserId, status: 'active' } })
    if (!recipient) return res.status(404).json({ error: 'User not found' })
    const message = await prisma.message.create({ data: { fromUserId: req.user!.id, toUserId: body.toUserId, body: body.body } })
    return res.status(201).json({ message: serialize(message) })
  } catch (error) { return next(error) }
})
