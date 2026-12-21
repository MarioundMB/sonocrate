import { spawn } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { parseFile, selectCover } from 'music-metadata'
import { SourceError, type Media } from '../source.ts'
import type { Row } from './db.ts'
import { ALBUM_IMAGE, imageType, shrink, withoutDisc } from './images.ts'
import type { Chosen } from './chosen.ts'
import type { Online } from './online.ts'
import { AUDIO } from './formats.ts'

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

/** Cover aus dem Ordner oder aus der Datei, verkleinert und auf der Platte gemerkt. */
export class Covers {
  private busy = new Map<string, Promise<Buffer | null>>()
  private slots = 3
  private waiting: (() => void)[] = []

  constructor(private db: DatabaseSync, private cache: string, private chosen: Chosen, private online?: Online) {}

  /** Hinter `~` steht, welche Fassung gemeint ist. `~0` zeigt immer das ursprüngliche Bild. */
  async get(address: string, wanted: number): Promise<Media> {
    const size = wanted <= 96 ? 96 : wanted <= 320 ? 320 : 640
    const [id = '', version] = address.split('~')
    if (version !== '0' && this.chosen.has(id)) {
      const file = this.chosen.file(id)
      const s = await stat(file).catch(() => null)
      if (s) return this.serve(`${id}-wahl-${Math.floor(s.mtimeMs)}-${size}.jpg`, size, () => readFile(file))
    }
    if (/^ar-[0-9a-f]{16}$/.test(id)) {
      const file = await this.online?.artistImage(id)
      const s = file && (await stat(file).catch(() => null))
      if (s) return this.serve(`${id}-${Math.floor(s.mtimeMs)}-${size}.jpg`, size, () => readFile(file))
      // Kein eigenes Bild, dann das Cover eines seiner Alben.
      const album = this.db.prepare('SELECT coverArt FROM artists WHERE id = ?').get(id)?.coverArt as string | undefined
      if (!album) throw notFound()
      return this.get(version === '0' ? `${album}~0` : album, wanted)
    }
    const albumId = id.startsWith('so-') ? (this.db.prepare('SELECT albumId FROM songs WHERE id = ?').get(id)?.albumId as string | undefined) : id
    if (id !== albumId && version !== '0' && albumId && this.chosen.has(albumId)) return this.get(albumId, wanted)
    if (!albumId || !/^al-[0-9a-f]{16}$/.test(albumId)) throw notFound()
    const songs = this.songsOf(albumId)
    if (!songs.length) throw notFound()
    const name = `${albumId}-${Math.max(...songs.map((s) => s.mtime))}-b-${size}.jpg`
    return this.serve(name, size, () => this.find(albumId, songs))
  }

  private async serve(name: string, size: number, load: () => Promise<Uint8Array | null>): Promise<Media> {
    let job = this.busy.get(name)
    if (!job) {
      job = this.make(join(this.cache, name), load, size).finally(() => this.busy.delete(name))
      this.busy.set(name, job)
    }
    const image = await job
    if (!image) throw notFound()
    return { status: 200, headers: { 'content-type': imageType(image)!, 'content-length': String(image.length) }, body: Readable.from([image]) }
  }

  private async make(file: string, load: () => Promise<Uint8Array | null>, size: number): Promise<Buffer | null> {
    const cached = await readFile(file).catch(() => null)
    if (cached) return cached
    if (this.slots === 0) await new Promise<void>((r) => this.waiting.push(r))
    else this.slots--
    try {
      const source = await load()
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

  private songsOf = (albumId: string) =>
    this.db.prepare('SELECT path, mtime, hasCover FROM songs WHERE albumId = ? AND missing = 0 ORDER BY hasCover DESC, disc, track LIMIT 20').all(albumId) as Row[]
  /** Das Bild, das ohne eine Wahl zu sehen wäre, in voller Größe */
  original = (albumId: string) => this.find(albumId, this.songsOf(albumId))

  /** Teilen sich mehrere Alben einen Ordner, sagt das Bild darin nichts über das einzelne Album. */
  private shared(dir: string, albumId: string): boolean {
    const prefix = dir.endsWith('/') ? dir : `${dir}/`
    return !!this.db.prepare("SELECT 1 FROM songs WHERE missing = 0 AND albumId <> ?1 AND substr(path, 1, length(?2)) = ?2 AND instr(substr(path, length(?2) + 1), '/') = 0 LIMIT 1").get(albumId, prefix)
  }

  private async find(albumId: string, songs: Row[]): Promise<Uint8Array | null> {
    let leftover: string | null = null
    const dirs = songs.map((s) => dirname(s.path))
    for (const dir of new Set([...dirs, ...dirs.map(withoutDisc)])) {
      const names = await readdir(dir).catch(() => [] as string[])
      const hit = names.filter((n) => ALBUM_IMAGE.test(n)).sort()[0]
      if (hit && !this.shared(dir, albumId)) return readFile(join(dir, hit))
      if (hit) leftover ??= join(dir, hit)
    }
    const song = songs.find((s) => s.hasCover)
    if (!song) {
      const loaded = this.online && (await readFile(this.online.imageFile(albumId)).catch(() => null))
      return loaded || (leftover ? readFile(leftover) : null)
    }
    const { common } = await parseFile(song.path).catch(() => ({ common: { picture: undefined } }))
    return selectCover(common.picture)?.data ?? null
  }
}
