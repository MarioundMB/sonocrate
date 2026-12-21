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
