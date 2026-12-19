import { useEffect, useRef, type ReactNode } from 'react'

export default function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} className="dialog" onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose() }}>
      <div style={{ display: 'grid', gap: 20 }}>
        <h3>{title}</h3>
        {children}
      </div>
    </dialog>
  )
}
