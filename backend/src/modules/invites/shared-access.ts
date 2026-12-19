import { prisma } from '../../config/prisma.js'

// Direct sharing: an invite gives the receiving account access to the file
// or folder (and everything inside a folder) in their own All Files,
// without a public link. Access is read-only; owner-only actions keep
// checking userId on the row itself.
export async function sharedWithMe(userId: string) {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } })
  if (!me) return { fileIds: [] as string[], folderIds: [] as string[] }
  const invites = await prisma.workspaceInvite.findMany({
    where: { inviteeEmail: me.email, revokedAt: null },
    select: { targetType: true, targetId: true },
  })
  const fileIds = invites.filter((invite) => invite.targetType === 'file').map((invite) => invite.targetId)
  const folderIds = new Set(invites.filter((invite) => invite.targetType === 'folder').map((invite) => invite.targetId))

  // Expand to descendant folders so nested contents are visible too.
  let frontier = [...folderIds]
  while (frontier.length > 0) {
    const children = await prisma.folder.findMany({
      where: { parentId: { in: frontier }, deletedAt: null },
      select: { id: true },
    })
    frontier = children.map((child) => child.id).filter((id) => !folderIds.has(id))
    for (const id of frontier) folderIds.add(id)
  }
  return { fileIds, folderIds: [...folderIds] }
}

export function fileAccessWhere(userId: string, shared: { fileIds: string[]; folderIds: string[] }) {
  return {
    OR: [
      { userId },
      ...(shared.fileIds.length ? [{ id: { in: shared.fileIds } }] : []),
      ...(shared.folderIds.length ? [{ folderId: { in: shared.folderIds } }] : []),
    ],
  }
}
