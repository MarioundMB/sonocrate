import { spawn } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { parseFile, selectCover } from 'music-metadata'
import { SourceError, type Media } from '../source.ts'
import type { Row } from './db.ts'
import { AUDIO } from './scanner.ts'

const notFound = () => new SourceError('Datei nicht gefunden', 70)

/** Original mit Range, damit der Browser spulen kann. */
export async function original(file: string, suffix: string, range?: string): Promise<Media> {
  const s = await stat(file).catch(() => null)
  if (!s?.isFile()) throw notFound()
  const headers: Record<string, string> = {
    'content-type': AUDIO[suffix] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'last-modified': s.mtime.toUTCString(),
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? '')
  if (!m || (!m[1] && !m[2])) return { status: 200, headers: { ...headers, 'content-length': String(s.size) }, body: createReadStream(file) }
  const start = m[1] ? Number(m[1]) : Math.max(0, s.size - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(Number(m[2]), s.size - 1) : s.size - 1
  if (start > end) return { status: 416, headers: { 'content-range': `bytes */${s.size}` }, body: null }
  return {
    status: 206,
    headers: { ...headers, 'content-range': `bytes ${start}-${end}/${s.size}`, 'content-length': String(end - start + 1) },
    body: createReadStream(file, { start, end }),
  }
}

/** Wandelt beim Abspielen in MP3 um. Bricht ab, sobald niemand mehr zuhört. */
export async function transcode(file: string, kbit: number, offset: number, signal: AbortSignal): Promise<Media> {
  if (!(await stat(file).catch(() => null))?.isFile()) throw notFound()
  const args = ['-v', 'error', '-nostdin', ...(offset ? ['-ss', String(offset)] : []), '-i', file,
    '-map', '0:a:0', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', `${kbit}k`, '-f', 'mp3', 'pipe:1']
  const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise<void>((ok, fail) => {
    child.once('spawn', ok)
    child.once('error', () => fail(new SourceError('Umwandeln geht nicht: ffmpeg fehlt auf dem Server', 0)))
  })
  if (signal.aborted) child.kill('SIGKILL')
  signal.addEventListener('abort', () => child.kill('SIGKILL'), { once: true })
  return { status: 200, headers: { 'content-type': 'audio/mpeg' }, body: child.stdout }
}

const FOLDER_IMAGE = /^(cover|folder|front|album|albumart)\.(jpe?g|png|webp)$/i

function imageType(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png'
  if (b[0] === 0x52 && b[8] === 0x57) return 'image/webp'
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif'
  return null
}

function shrink(image: Uint8Array, size: number): Promise<Buffer> {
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

/** Cover aus dem Ordner oder aus der Datei, verkleinert und auf der Platte gemerkt. */
export class Covers {
  private busy = new Map<string, Promise<Buffer | null>>()
  private slots = 3
  private waiting: (() => void)[] = []

  constructor(private db: DatabaseSync, private root: string, private cache: string) {}

  async get(id: string, wanted: number): Promise<Media> {
    const size = wanted <= 96 ? 96 : wanted <= 320 ? 320 : 640
    const albumId = id.startsWith('so-') ? (this.db.prepare('SELECT albumId FROM songs WHERE id = ?').get(id)?.albumId as string | undefined) : id
    if (!albumId || !/^al-[0-9a-f]{16}$/.test(albumId)) throw notFound()
    const songs = this.db.prepare('SELECT path, mtime, hasCover FROM songs WHERE albumId = ? AND missing = 0 ORDER BY hasCover DESC, disc, track LIMIT 20').all(albumId) as Row[]
    if (!songs.length) throw notFound()
    const name = `${albumId}-${Math.max(...songs.map((s) => s.mtime))}-${size}.jpg`
    let job = this.busy.get(name)
    if (!job) {
      job = this.make(join(this.cache, name), songs, size).finally(() => this.busy.delete(name))
      this.busy.set(name, job)
    }
    const image = await job
    if (!image) throw notFound()
    return { status: 200, headers: { 'content-type': imageType(image)!, 'content-length': String(image.length) }, body: Readable.from([image]) }
  }

  private async make(file: string, songs: Row[], size: number): Promise<Buffer | null> {
    const cached = await readFile(file).catch(() => null)
    if (cached) return cached
    if (this.slots === 0) await new Promise<void>((r) => this.waiting.push(r))
    else this.slots--
    try {
      const source = await this.find(songs)
      if (!source || !imageType(source)) return null
      // Ohne ffmpeg kommt das Bild in Originalgröße. Das wird nicht gemerkt.
      const small = await shrink(source, size).catch(() => null)
      if (!small) return Buffer.from(source)
      await mkdir(this.cache, { recursive: true })
      const temp = `${file}.${process.pid}.tmp`
      await writeFile(temp, small).then(() => rename(temp, file)).catch(() => {})
      return small
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.slots++
    }
  }

  private async find(songs: Row[]): Promise<Uint8Array | null> {
    for (const dir of new Set(songs.map((s) => dirname(join(this.root, s.path))))) {
      const names = await readdir(dir).catch(() => [] as string[])
      const hit = names.filter((n) => FOLDER_IMAGE.test(n)).sort()[0]
      if (hit) return readFile(join(dir, hit))
    }
    const song = songs.find((s) => s.hasCover)
    if (!song) return null
    const { common } = await parseFile(join(this.root, song.path)).catch(() => ({ common: { picture: undefined } }))
    return selectCover(common.picture)?.data ?? null
  }
}
