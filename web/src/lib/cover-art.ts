import { tr } from './i18n'
/** Zeichnet Playlist-Bilder. Alles entsteht auf dem Gerät, zum Server geht nur das fertige Bild. */

export const PALETTES = [
  { name: tr('Glut'), a: '#ff8a1f', b: '#8c1c2e' }, { name: tr('Abend'), a: '#ff5d73', b: '#3b1d6e' }, { name: tr('Nacht'), a: '#3d6bff', b: '#0c1033' },
  { name: tr('Meer'), a: '#19c3b2', b: '#0b3a5e' }, { name: tr('Wald'), a: '#8bc34a', b: '#12392b' }, { name: tr('Flieder'), a: '#c58bff', b: '#3a2470' },
  { name: tr('Beton'), a: '#8f98a3', b: '#22262b' }, { name: tr('Tinte'), a: '#3a3a3a', b: '#050505' },
] as const
export const PATTERNS = { verlauf: tr('Verlauf'), rillen: tr('Schallplatte'), wellen: tr('Wellen'), balken: tr('Pegel'), punkte: tr('Punkte'), cover: tr('Cover'), foto: tr('Foto') } as const
export type Pattern = keyof typeof PATTERNS

export interface Art { pattern: Pattern; palette: number; seed: number; text: string; covers: HTMLImageElement[]; photo: ImageBitmap | null }

/** Immer dieselben Zufallszahlen zu einer Zahl, damit die Vorschau beim Tippen nicht springt */
const dice = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }

/** Füllt eine Fläche mit der Mitte des Bildes. */
function fill(c: CanvasRenderingContext2D, img: HTMLImageElement | ImageBitmap, x: number, y: number, size: number) {
  const [w, h] = img instanceof HTMLImageElement ? [img.naturalWidth, img.naturalHeight] : [img.width, img.height]
  const side = Math.min(w, h)
  c.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, x, y, size, size)
}

export function draw(canvas: HTMLCanvasElement, art: Art) {
  const c = canvas.getContext('2d')!
  const S = canvas.width
  const { a, b } = PALETTES[art.palette]!
  const rnd = dice(art.seed)
  const angle = rnd() * Math.PI * 2
  const [dx, dy] = [Math.cos(angle) * S * 0.6, Math.sin(angle) * S * 0.6]
  const g = c.createLinearGradient(S / 2 - dx, S / 2 - dy, S / 2 + dx, S / 2 + dy)
  g.addColorStop(0, a)
  g.addColorStop(1, b)
  c.globalAlpha = 1
  c.fillStyle = g
  c.fillRect(0, 0, S, S)
  const picture = art.pattern === 'foto' ? !!art.photo : art.pattern === 'cover' && art.covers.length > 0

  if (art.pattern === 'verlauf') {
    for (let i = 0; i < 3; i++) {
      const [x, y, r] = [rnd() * S, rnd() * S, S * (0.35 + rnd() * 0.4)]
      const glow = c.createRadialGradient(x, y, 0, x, y, r)
      glow.addColorStop(0, `${i % 2 ? b : a}cc`)
      glow.addColorStop(1, `${i % 2 ? b : a}00`)
      c.fillStyle = glow
      c.fillRect(0, 0, S, S)
    }
  } else if (art.pattern === 'rillen') {
    const [x, y] = [S * (0.55 + rnd() * 0.4), S * (0.1 + rnd() * 0.35)]
    c.fillStyle = '#0b0b0bd9'
    c.beginPath(); c.arc(x, y, S * 0.62, 0, 7); c.fill()
    c.strokeStyle = '#ffffff1c'
    c.lineWidth = S / 400
    for (let r = S * 0.24; r < S * 0.61; r += S * 0.014) { c.beginPath(); c.arc(x, y, r, 0, 7); c.stroke() }
    c.fillStyle = a
    c.beginPath(); c.arc(x, y, S * 0.2, 0, 7); c.fill()
    c.fillStyle = b
    c.beginPath(); c.arc(x, y, S * 0.025, 0, 7); c.fill()
  } else if (art.pattern === 'wellen') {
    c.fillStyle = '#ffffff1f'
    for (let i = 0; i < 6; i++) {
      const [base, high, wide, off] = [S * (0.2 + i * 0.13), S * (0.04 + rnd() * 0.06), S * (0.09 + rnd() * 0.08), rnd() * 7]
      c.beginPath(); c.moveTo(0, S)
      for (let x = 0; x <= S; x += S / 100) c.lineTo(x, base + Math.sin(x / wide + off) * high)
      c.lineTo(S, S); c.fill()
    }
  } else if (art.pattern === 'balken') {
    const n = 11
    const w = S / (n * 1.6 + 0.6)
    for (let i = 0; i < n; i++) {
      const h = S * (0.12 + rnd() * 0.5)
      c.fillStyle = '#ffffff38'
      c.beginPath(); c.roundRect(w * 0.6 + i * w * 1.6, S * 0.4 - h / 2, w, h, w / 2); c.fill()
    }
  } else if (art.pattern === 'punkte') {
    const n = 12
    const [fx, fy] = [rnd() * n, rnd() * n]
    c.fillStyle = '#ffffff4d'
    for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) {
      const r = Math.max(0.06, 0.46 - Math.hypot(i - fx, k - fy) * 0.045)
      c.beginPath(); c.arc(((i + 0.5) * S) / n, ((k + 0.5) * S) / n, (r * S) / n, 0, 7); c.fill()
    }
  } else if (art.pattern === 'cover' && picture) {
    const start = Math.floor(rnd() * art.covers.length)
    const n = art.covers.length >= 9 ? 3 : art.covers.length >= 4 ? 2 : 1
    for (let i = 0; i < n * n; i++) fill(c, art.covers[(start + i) % art.covers.length]!, (i % n) * (S / n), Math.floor(i / n) * (S / n), S / n)
  } else if (art.photo && picture) fill(c, art.photo, 0, 0, S)

  const text = art.text.trim()
  if (!text) return
  // Heller Text braucht unten immer einen dunklen Grund, egal welches Bild dahinter liegt.
  const shade = c.createLinearGradient(0, S * 0.35, 0, S)
  shade.addColorStop(0, '#0000')
  shade.addColorStop(1, picture ? '#000000d9' : '#00000080')
  c.fillStyle = shade
  c.fillRect(0, 0, S, S)
  c.fillStyle = '#fff'
  c.textBaseline = 'alphabetic'
  const pad = S * 0.08
  let size = S * 0.17
  let lines: string[] = []
  for (; size > S * 0.05; size *= 0.92) {
    c.font = `900 ${size}px "Figtree Variable", system-ui, sans-serif`
    lines = ['']
    for (const word of text.split(/\s+/)) {
      const next = `${lines.at(-1)} ${word}`.trim()
      if (c.measureText(next).width <= S - pad * 2) lines[lines.length - 1] = next
      else lines.push(word)
    }
    lines = lines.filter(Boolean)
    if (lines.length <= 3 && lines.every((l) => c.measureText(l).width <= S - pad * 2)) break
  }
  lines.slice(0, 4).forEach((l, i, all) => c.fillText(l, pad, S - pad - (all.length - 1 - i) * size * 1.02, S - pad * 2))
}

/** Bilder der Songs, einmal je Album. Was nicht lädt, fehlt einfach. */
export const loadCovers = async (urls: string[]) => (await Promise.all(urls.map((url) => new Promise<HTMLImageElement | null>((ok) => {
  const img = new Image()
  // Sonst dürfte das fertige Bild in der App nicht wieder ausgelesen werden.
  img.crossOrigin = 'anonymous'
  img.onload = () => ok(img)
  img.onerror = () => ok(null)
  img.src = url
})))).filter((x) => x !== null)
