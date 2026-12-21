import { spawn } from 'node:child_process'

/** Dateinamen, die als Cover eines Albums oder als Bild eines Künstlers gelten */
export const ALBUM_IMAGE = /^(cover|folder|front|album|albumart)\.(jpe?g|png|webp)$/i
export const ARTIST_IMAGE = /^(artist|folder|poster)\.(jpe?g|png|webp)$/i
/** „Album/CD 2“ gehört zu „Album“ */
export const withoutDisc = (dir: string) => dir.replace(/[\\/](cd|disc|disk)\s*\d+$/i, '')

export function imageType(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png'
  if (b[0] === 0x52 && b[8] === 0x57) return 'image/webp'
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif'
  return null
}

export function shrink(image: Uint8Array, size: number): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-vf', `scale='min(${size},iw)':-2`, '-q:v', '3', '-f', 'mjpeg', 'pipe:1'],
      { stdio: ['pipe', 'pipe', 'ignore'] })
    const parts: Buffer[] = []
    child.once('error', fail)
    child.stdout.on('data', (d) => parts.push(d))
    child.stdin.on('error', () => {})
    child.once('close', (code) => (code === 0 && parts.length ? ok(Buffer.concat(parts)) : fail(new Error('ffmpeg'))))
    child.stdin.end(image)
  })
}

/** Als JPEG, höchstens `size` breit. Ohne ffmpeg bleibt ein vorhandenes JPEG, wie es ist. */
export const toJpeg = (image: Uint8Array, size: number): Promise<Uint8Array | null> =>
  shrink(image, size).catch(() => (imageType(image) === 'image/jpeg' ? image : null))

/** Winzige Fassung eines Bildes, 16 × 16 Farbpunkte */
function tiny(image: Uint8Array): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-vf', 'scale=16:16:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'] })
    const parts: Buffer[] = []
    child.once('error', fail)
    child.stdout.on('data', (d) => parts.push(d))
    child.stdin.on('error', () => {})
    child.once('close', () => { const all = Buffer.concat(parts); all.length === 768 ? ok(all) : fail(new Error('ffmpeg')) })
    child.stdin.end(image)
  })
}

/**
 * Zeigen zwei Bilder deutlich Verschiedenes? Bewusst vorsichtig: Andere Größe, Helligkeit oder
 * Kompression zählt nicht, erst wenn Farben und Aufbau beide nicht passen.
 */
export async function clearlyDifferent(a: Uint8Array, b: Uint8Array): Promise<boolean> {
  const [x, y] = await Promise.all([tiny(a), tiny(b)])
  let gap = 0
  for (let i = 0; i < x.length; i++) gap += Math.abs(x[i]! - y[i]!)
  if (gap / x.length < 38) return false
  const light = (p: Buffer) => Array.from({ length: 256 }, (_, i) => 0.3 * p[i * 3]! + 0.59 * p[i * 3 + 1]! + 0.11 * p[i * 3 + 2]!)
  const [l, m] = [light(x), light(y)]
  const mean = (v: number[]) => v.reduce((n, k) => n + k, 0) / v.length
  const [ml, mm] = [mean(l), mean(m)]
  let both = 0, sl = 0, sm = 0
  l.forEach((v, i) => { both += (v - ml) * (m[i]! - mm); sl += (v - ml) ** 2; sm += (m[i]! - mm) ** 2 })
  const alike = sl && sm ? both / Math.sqrt(sl * sm) : 0
  return alike < 0.55
}
