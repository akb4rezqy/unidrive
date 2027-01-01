import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../../config/prisma.js'
import { requireAuth, type AuthRequest } from '../../middleware/auth.middleware.js'

export const notesRouter = Router()
notesRouter.use(requireAuth)

const noteSchema = z.object({
  title: z.string().trim().max(191).default(''),
  body: z.string().max(200_000).default(''),
})

function serialize(note: { id: string; title: string; body: string; createdAt: Date; updatedAt: Date }) {
  return { id: note.id, title: note.title, body: note.body, createdAt: note.createdAt.toISOString(), updatedAt: note.updatedAt.toISOString() }
}

notesRouter.get('/', async (req: AuthRequest, res, next) => {
  try {
    const notes = await prisma.note.findMany({ where: { userId: req.user!.id }, orderBy: { updatedAt: 'desc' } })
    return res.json({ notes: notes.map(serialize) })
  } catch (error) { return next(error) }
})

notesRouter.post('/', async (req: AuthRequest, res, next) => {
  try {
    const body = noteSchema.parse(req.body)
    const note = await prisma.note.create({ data: { userId: req.user!.id, title: body.title, body: body.body } })
    return res.status(201).json({ note: serialize(note) })
  } catch (error) { return next(error) }
})

notesRouter.patch('/:id', async (req: AuthRequest, res, next) => {
  try {
    const body = noteSchema.partial().parse(req.body)
    const existing = await prisma.note.findFirst({ where: { id: String(req.params.id), userId: req.user!.id } })
    if (!existing) return res.status(404).json({ error: 'Note not found' })
    const note = await prisma.note.update({ where: { id: existing.id }, data: body })
    return res.json({ note: serialize(note) })
  } catch (error) { return next(error) }
})

notesRouter.delete('/:id', async (req: AuthRequest, res, next) => {
  try {
    const existing = await prisma.note.findFirst({ where: { id: String(req.params.id), userId: req.user!.id } })
    if (!existing) return res.status(404).json({ error: 'Note not found' })
    await prisma.note.delete({ where: { id: existing.id } })
    return res.json({ ok: true })
  } catch (error) { return next(error) }
})
