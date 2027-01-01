import type { FileItem } from './api'

// The website has the same file in frontend/src/filter.ts.
export const TYPES = [['any', 'Any type'], ['image', 'Photos'], ['video', 'Videos'], ['audio', 'Audio'], ['pdf', 'PDFs'], ['doc', 'Documents'], ['archive', 'Archives'], ['other', 'Other']] as const
export const DATES = [['any', 'Any time'], ['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['365', 'Last year']] as const
export const SIZES = [['any', 'Any size'], ['small', 'Under 1 MB'], ['medium', '1 to 100 MB'], ['large', 'Over 100 MB']] as const
export type Filter = { type: (typeof TYPES)[number][0]; date: (typeof DATES)[number][0]; size: (typeof SIZES)[number][0] }
export const NO_FILTER: Filter = { type: 'any', date: 'any', size: 'any' }
export const isFiltered = (f: Filter) => f.type !== 'any' || f.date !== 'any' || f.size !== 'any'

const MB = 1024 * 1024

export function typeOf({ name, mimeType: m }: Pick<FileItem, 'name' | 'mimeType'>): Filter['type'] {
  if (/^(image|video|audio)\//.test(m)) return m.split('/')[0] as 'image' | 'video' | 'audio'
  // Some uploads arrive without a proper type, so the end of the name counts too.
  const end = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
  if (m === 'application/pdf' || end === 'pdf') return 'pdf'
  if (/^(zip|rar|7z|tar|gz|tgz|bz2|xz|zst)$/.test(end) || /zip|rar|7z|tar$|compressed/.test(m)) return 'archive'
  if (/^(jpe?g|png|gif|webp|heic|heif|avif|bmp|svg|tiff?)$/.test(end)) return 'image'
  if (/^(mp4|mov|mkv|webm|avi|3gp|m4v)$/.test(end)) return 'video'
  if (/^(mp3|m4a|wav|flac|ogg|opus|aac)$/.test(end)) return 'audio'
  if (/^text\/|msword|ms-excel|ms-powerpoint|officedocument|opendocument|rtf|epub|google-apps/.test(m) || /^(docx?|xlsx?|pptx?|od[tsp]|txt|md|csv|rtf|epub)$/.test(end)) return 'doc'
  return 'other'
}

export function matches(file: FileItem, f: Filter, now = new Date()) {
  if (f.type !== 'any' && typeOf(file) !== f.type) return false
  if (f.date !== 'any') {
    // Whole days: "Today" starts at midnight, "Last 7 days" six days before that.
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (Number(f.date) - 1))
    if (new Date(file.createdAt) < from) return false
  }
  const size = Number(file.sizeBytes)
  return f.size === 'any' || (f.size === 'small' ? size < MB : f.size === 'large' ? size > 100 * MB : size >= MB && size <= 100 * MB)
}

/** The files a filter finds: in the open folder and in every folder inside it. */
export function within(files: FileItem[], folders: { id: string; parentId: string | null }[], folderId: string | null) {
  if (!folderId) return files
  const inside = new Set([folderId])
  for (let before = 0; before !== inside.size;) {
    before = inside.size
    for (const f of folders) if (f.parentId && inside.has(f.parentId)) inside.add(f.id)
  }
  return files.filter((f) => f.folderId && inside.has(f.folderId))
}
