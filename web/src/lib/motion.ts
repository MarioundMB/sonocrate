import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { coverUrl } from './api'
import { spectrum } from './audio'
import { usePlayer } from './player'
import { settings, useSettings } from './settings'

/** Ruhig heißt: Systemeinstellung „Bewegung reduzieren“ oder der Schalter in der App. */
export const calm = () => settings().motion === 'ruhig' || matchMedia('(prefers-reduced-motion: reduce)').matches

export function useMotionFlag() {
  const motion = useSettings((s) => s.motion)
  useLayoutEffect(() => { document.documentElement.dataset.motion = motion }, [motion])
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Lässt ein Cover von `from` an seinen neuen Platz `to` fliegen, während `change` die Ansicht wechselt. */
export function morph(from: Element | null | undefined, change: () => void, to: string) {
  if (!from || calm() || !document.startViewTransition) return change()
  const start = from as HTMLElement
  start.style.viewTransitionName = 'cover'
  let end: HTMLElement | null = null
  const vt = document.startViewTransition(async () => {
    start.style.viewTransitionName = ''
    change()
    for (let i = 0; i < 25 && !(end = document.querySelector<HTMLElement>(to)); i++) await wait(12)
    if (end) end.style.viewTransitionName = 'cover'
  })
  vt.finished.finally(() => { if (end) end.style.viewTransitionName = '' })
}

/** Lädt ein Bild vor, wartet aber nie lange. */
export const preloadCover = (id?: string) => {
  const src = coverUrl(id, 640)
  if (!src) return Promise.resolve()
  const img = new Image()
  img.src = src
  return Promise.race([img.decode().catch(() => {}), wait(350)])
}

/** Schreibt den Bass als --beat (0 bis 1) an das Element. Ohne Klangkette übernimmt eine CSS-Animation. */
export function useBeat(ref: RefObject<HTMLElement | null>) {
  const playing = usePlayer((s) => s.playing)
  useEffect(() => {
    if (!playing || calm()) return
    let id = 0
    let level = 0
    const frame = () => {
      const bars = spectrum(12)
      if (bars && ref.current) {
        level += ((bars[1]! + bars[2]! + bars[3]!) / 3 - level) * 0.25
        ref.current.style.setProperty('--beat', level.toFixed(3))
      }
      id = requestAnimationFrame(frame)
    }
    frame()
    return () => cancelAnimationFrame(id)
  }, [playing, ref])
}

type Direction = 'left' | 'right' | 'up' | 'down'
/** Wischgesten. Das Element folgt dem Finger und federt zurück, wenn es nicht weit genug war. */
export function useSwipe(on: Partial<Record<Direction, () => void>>) {
  const start = useRef<{ x: number; y: number; axis?: 'x' | 'y' } | null>(null)
  const moved = useRef(false)
  const follow = (el: HTMLElement, x: number, y: number) => {
    el.style.transition = 'none'
    el.style.translate = `${x}px ${y}px`
  }
  const release = (el: HTMLElement) => {
    el.style.transition = 'translate .35s cubic-bezier(.3, 1.5, .5, 1)'
    el.style.translate = ''
  }
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      moved.current = false
      if (e.pointerType === 'mouse' && e.button !== 0) return
      start.current = { x: e.clientX, y: e.clientY }
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const s = start.current
      if (!s) return
      const dx = e.clientX - s.x
      const dy = e.clientY - s.y
      if (!s.axis) {
        if (Math.hypot(dx, dy) < 8) return
        s.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
        moved.current = true
        e.currentTarget.setPointerCapture(e.pointerId)
      }
      const x = s.axis === 'x' && (dx < 0 ? on.left : on.right) ? dx * 0.7 : 0
      const y = s.axis === 'y' && (dy < 0 ? on.up : on.down) ? dy * 0.7 : 0
      follow(e.currentTarget, x, y)
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const s = start.current
      start.current = null
      if (!s?.axis) return
      release(e.currentTarget)
      const d = s.axis === 'x' ? e.clientX - s.x : e.clientY - s.y
      if (Math.abs(d) < 56) return
      on[s.axis === 'x' ? (d < 0 ? 'left' : 'right') : d < 0 ? 'up' : 'down']?.()
    },
    onPointerCancel(e: PointerEvent<HTMLElement>) {
      if (start.current?.axis) release(e.currentTarget)
      start.current = null
    },
    /** Nach dem Wischen soll kein Klick mehr auslösen. */
    onClickCapture(e: React.MouseEvent) {
      if (moved.current) { e.preventDefault(); e.stopPropagation() }
      moved.current = false
    },
  }
}

/** Ist der Text zu lang für seinen Platz? Liefert die Strecke in px, sonst 0. */
export function useOverflow(ref: RefObject<HTMLElement | null>, text: string) {
  const [px, setPx] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setPx(Math.max(0, el.scrollWidth - el.clientWidth))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, text])
  return px
}
