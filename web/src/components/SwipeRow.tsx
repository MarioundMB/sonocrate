import { useRef, type CSSProperties, type PointerEvent, type ReactNode } from 'react'

interface Action { icon: ReactNode; run: () => void; /** Die Zeile verschwindet danach */ gone?: boolean }
const ENOUGH = 76

/** Zeile zum Wischen: nach rechts und links liegt je eine Aktion. Nur mit dem Finger, mit der Maus gibt es Knöpfe. */
export function SwipeRow({ left, right, className = '', style, children }: {
  left?: Action; right?: Action; className?: string; style?: CSSProperties; children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number; id: number; on: boolean } | null>(null)
  const swallow = useRef(false)

  const show = (dx: number) => {
    const el = box.current!
    const row = el.lastElementChild as HTMLElement
    const armed = Math.abs(dx) >= ENOUGH
    if (armed && !el.classList.contains('armed')) navigator.vibrate?.(12)
    el.classList.toggle('armed', armed)
    el.classList.toggle('swiping-right', dx > 0)
    el.classList.toggle('swiping-left', dx < 0)
    row.style.transition = 'none'
    // Hinter der Schwelle wird es zäher.
    row.style.translate = `${Math.sign(dx) * (Math.min(Math.abs(dx), ENOUGH) + Math.max(0, Math.abs(dx) - ENOUGH) * 0.35)}px 0`
  }
  const settle = (to = '') => {
    const el = box.current
    const row = el?.lastElementChild as HTMLElement | undefined
    if (!el || !row) return
    row.style.transition = 'translate .32s cubic-bezier(.2, .9, .3, 1)'
    row.style.translate = to
    setTimeout(() => { if (!start.current) el.classList.remove('armed', 'swiping-left', 'swiping-right') }, 300)
  }
  const end = (e: PointerEvent, done: boolean) => {
    const s = start.current
    start.current = null
    if (!s?.on) return
    const dx = e.clientX - s.x
    const action = dx > 0 ? right : left
    if (!done || !action || Math.abs(dx) < ENOUGH) return settle()
    settle(action.gone ? '-100% 0' : '')
    if (action.gone) setTimeout(action.run, 180)
    else action.run()
  }
  return (
    <div
      ref={box} className={`swipe ${className}`} style={style}
      onPointerDown={(e) => {
        swallow.current = false
        if (e.pointerType === 'mouse' || !e.isPrimary || (e.target as HTMLElement).closest('.grip')) return
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false }
      }}
      onPointerMove={(e) => {
        const s = start.current
        if (!s || s.id !== e.pointerId) return
        const dx = e.clientX - s.x
        if (!s.on) {
          const dy = Math.abs(e.clientY - s.y)
          if (Math.max(Math.abs(dx), dy) < 10) return
          if (dy > Math.abs(dx) || !(dx > 0 ? right : left)) { start.current = null; return }
          s.on = true
          swallow.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
        }
        show((dx > 0 ? right : left) ? dx : 0)
      }}
      onPointerUp={(e) => end(e, true)} onPointerCancel={(e) => end(e, false)}
      // Nach dem Wischen soll der Song nicht auch noch starten.
      onClickCapture={(e) => { if (swallow.current) { e.preventDefault(); e.stopPropagation(); swallow.current = false } }}
    >
      {right && <span className="swipe-hint right" aria-hidden="true">{right.icon}</span>}
      {left && <span className="swipe-hint left" aria-hidden="true">{left.icon}</span>}
      {children}
    </div>
  )
}
