import { useEffect, useRef, useState, type ReactNode } from 'react'
import { blob, type FileItem } from './api'

// Pictures already fetched, so that switching views or folders does not fetch them again.
const found = new Map<string, string>()
const waiting: (() => void)[] = []
let running = 0

async function fetchPicture(id: string) {
  if (running >= 4) await new Promise<void>((go) => waiting.push(go))
  running++
  try {
    if (!found.has(id)) found.set(id, URL.createObjectURL(await blob(`/files/${id}/thumbnail`)))
    return found.get(id)!
  } catch { return null } finally { running--; waiting.shift()?.() }
}

/** A small picture of a photo or video, or `children` while there is none. */
export default function Thumbnail({ file, children }: { file: FileItem; children: ReactNode }) {
  const wanted = /^(image|video)\//.test(file.mimeType)
  const [src, setSrc] = useState(found.get(file.id) ?? null)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!wanted || src || !ref.current) return
    let here = true; let again: ReturnType<typeof setTimeout> | undefined
    const load = async (retry: boolean) => {
      if (!here) return
      const url = await fetchPicture(file.id)
      if (!here) return
      if (url) setSrc(url)
      // Google needs a moment to make the picture of a file that was just uploaded.
      else if (retry && Date.now() - Date.parse(file.createdAt) < 120_000) again = setTimeout(() => load(false), 6000)
    }
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      seen.disconnect(); load(true)
    }, { rootMargin: '200px' })
    seen.observe(ref.current)
    return () => { here = false; seen.disconnect(); clearTimeout(again) }
  }, [file.id]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span className={`thumb${src ? ' has-picture' : ''}`} ref={ref}>
      {src ? <img src={src} alt="" decoding="async" onError={() => setSrc(null)} /> : children}
      {src && file.mimeType.startsWith('video/') && <svg className="play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>}
    </span>
  )
}
