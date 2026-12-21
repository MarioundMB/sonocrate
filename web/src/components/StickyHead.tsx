import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Schmale Kopfzeile mit Titel. Erscheint, sobald der große Kopf aus dem Bild gescrollt ist. */
export function StickyHead({ title, children }: { title: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const hero = ref.current?.parentElement?.querySelector('.actions')
    if (!hero) return
    const io = new IntersectionObserver(([e]) => setShown(!e!.isIntersecting && e!.boundingClientRect.top < 200), { root: ref.current!.closest('.main') })
    io.observe(hero)
    return () => io.disconnect()
  }, [])
  return (
    <div className="sticky" ref={ref}>
      <div className={shown ? 'shown' : ''} inert={!shown}>{children}<b>{title}</b></div>
    </div>
  )
}
