import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, constants, copyFile, link, mkdir, readdir, realpath, stat, unlink } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { norm, transaction, type Row } from './db.ts'
import { inside, type Folders } from './folders.ts'
import { ALBUM_IMAGE, withoutDisc } from './images.ts'
import type { Names } from './names.ts'
import { artistDir } from './online.ts'
import { readSong, VARIOUS, walk, type Found } from './scanner.ts'
import { artistNames, plainTitle } from './transfers.ts'
import { UserError } from './users.ts'

/** So lange muss ein Ordner ruhen. Lidarr räumt fertige Downloads meist in wenigen Minuten selbst ein und hat damit Vorrang. */
const SETTLED = 15 * 60_000
const DAY = 86_400_000
/** Endungen und Ordnernamen, an denen man laufende Downloads erkennt */
const PARTIAL = /\.(part|partial|!qb|!ut|bc!|crdownload|aria2|tmp|incomplete)$/i
const BUSY_DIR = /(^|[\\/])(incomplete|_unpack_[^\\/]*|__admin__)([\\/]|$)/i

const run = promisify(execFile)
const letters = (s: string) => norm(s).replace(/[^\p{L}\p{N}]+/gu, '') || norm(s)
/** Als Ordner- oder Dateiname auf jedem System erlaubt, auch über eine Windows-Freigabe */
export const safeName = (s: string) =>
  [...s.replace(/[\u0000-\u001f\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ')].slice(0, 80).join('').replace(/^[.\s]+|[.\s]+$/g, '') || '_'

export interface InboxStatus {
  path: string; target: string; running: boolean; lastRun: number | null; error: string | null
  /** Songs in Ordnern, in denen gerade noch etwas passiert */
  waiting: number
  /** Lag schon da, als der Ordner ausgewählt wurde */
  old: number
  known: number
  placed: { artist: string; album: string; songs: number; at: number }[]
  problems: { path: string; note: string }[]
}

/**
 * Räumt fertige Downloads in den Musikordner ein. Die Downloads selbst bleiben, wo sie sind.
 * Liegt beides auf derselben Platte, entsteht nur ein zweiter Verweis auf dieselbe Datei und kein doppelter Platzbedarf.
 */
export class Inbox {
  private job: Promise<void> | null = null
  private stopped = false
  private waiting = 0
  private lastRun: number | null = null
  private error: string | null = null

  constructor(private db: DatabaseSync, private folders: Folders, private names: Names, private scan: () => Promise<void>, private settled = SETTLED) {}

  private config = () => this.db.prepare('SELECT path, target FROM inbox').get() as { path: string; target: string } | undefined

  status(): InboxStatus | null {
    const cfg = this.config()
    if (!cfg) return null
    const n = (state: string) => (this.db.prepare('SELECT count(*) AS n FROM inbox_files WHERE state = ?').get(state) as Row).n as number
    return {
      ...cfg, running: !!this.job, lastRun: this.lastRun, error: this.error, waiting: this.waiting, old: n('old'), known: n('known'),
      placed: this.db.prepare("SELECT artist, album, count(*) AS songs, max(at) AS at FROM inbox_files WHERE state = 'placed' GROUP BY artist, album ORDER BY at DESC LIMIT 5").all() as any,
      problems: this.db.prepare("SELECT path, note FROM inbox_files WHERE state = 'problem' ORDER BY at DESC, path LIMIT 50").all() as any,
    }
  }

  /** Was beim Auswählen schon im Ordner liegt, bleibt erst einmal liegen. Sonst käme die Sammlung von Jahren auf einmal. */
  async configure(path: unknown, target: unknown): Promise<void> {
    if (typeof target !== 'string' || !this.folders.list().includes(target)) throw new UserError('Wähle einen deiner Musikordner als Ziel')
    await writable(target)
    const real = await this.folders.check(path)
    for (const music of this.folders.list()) {
      const m = await realpath(music).catch(() => music)
      if (inside(real, m) || inside(m, real)) throw new UserError(`Download-Ordner und Musikordner (${music}) dürfen nicht ineinander liegen`)
    }
    await this.job
    if (this.config()?.path !== real) {
      const files = await walk(real)
      transaction(this.db, () => {
        this.db.exec('DELETE FROM inbox_files')
        for (const f of files) this.note(f, 'old')
      })
    }
    transaction(this.db, () => {
      this.db.exec('DELETE FROM inbox')
      this.db.prepare('INSERT INTO inbox VALUES (?, ?)').run(real, target)
    })
    this.error = null
    this.waiting = 0
  }
  async remove() {
    await this.job
    this.db.exec('DELETE FROM inbox; DELETE FROM inbox_files')
  }
  /** Nimmt sich auch vor, was schon da lag oder beim letzten Mal nicht ging. */
  again(old: boolean) {
    this.db.prepare(`DELETE FROM inbox_files WHERE state = 'problem' ${old ? "OR state = 'old'" : ''}`).run()
  }

  run(): Promise<void> {
    if (this.stopped || !this.config()) return Promise.resolve()
    this.job ??= this.work().then(() => { this.error = null; this.lastRun = Date.now() }, (err) => { this.error = (err as Error).message }).finally(() => { this.job = null })
    return this.job
  }
  async stop() {
    this.stopped = true
    await this.job
  }

  private note(f: Found, state: 'old' | 'known' | 'placed' | 'problem', more: { note?: string; artist?: string; album?: string } = {}) {
    this.db.prepare('INSERT OR REPLACE INTO inbox_files VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(f.path, f.mtime, f.size, state, more.note ?? null, more.artist ?? null, more.album ?? null, Date.now())
  }

  private async work() {
    const { path, target } = this.config()!
    if (!this.folders.list().includes(target)) throw new Error(`${target} ist kein Musikordner mehr. Wähle das Ziel neu aus.`)
    const files = await walk(path).catch((err: NodeJS.ErrnoException) => { throw new Error(err.code === 'ENOENT' ? `${path} gibt es nicht mehr` : `${path} ist nicht lesbar. Prüfe die Rechte.`) })
    const seen = new Map((this.db.prepare('SELECT path, mtime, size FROM inbox_files').all() as Row[]).map((r) => [r.path as string, r]))
    const byDir = Map.groupBy(files, (f) => withoutDisc(dirname(f.path)))
    const ready: Found[][] = []
    let waiting = 0
    for (const [dir, all] of byDir) {
      const fresh = all.filter((f) => { const s = seen.get(f.path); return !s || s.mtime !== f.mtime || s.size !== f.size })
      if (!fresh.length) continue
      if (await this.busy(dir, path, all)) waiting += fresh.length
      else ready.push(fresh)
    }
    this.waiting = waiting
    this.forget(new Set(files.map((f) => f.path)))
    if (!ready.length) return
    await writable(target)
    // Erst nachsehen, was inzwischen auf anderem Weg angekommen ist.
    await this.scan()
    let placed = 0
    for (const group of ready) {
      if (this.stopped) break
      placed += await this.sort(group, target, byDir)
    }
    if (placed && !this.stopped) await this.scan()
  }

  /** Alte Einträge zu Dateien, die es nicht mehr gibt */
  private forget(there: Set<string>) {
    for (const r of this.db.prepare('SELECT path FROM inbox_files WHERE at < ?').all(Date.now() - 30 * DAY)) if (!there.has(r.path as string)) this.db.prepare('DELETE FROM inbox_files WHERE path = ?').run(r.path!)
  }

  private async busy(dir: string, root: string, files: Found[]): Promise<boolean> {
    if (BUSY_DIR.test(dir.slice(root.length))) return true
    for (const d of new Set([dir, ...files.map((f) => dirname(f.path))])) {
      // Direkt im Download-Ordner liegt Verschiedenes nebeneinander. Dort zählt nur die Datei selbst.
      const names = await readdir(d).catch(() => [] as string[])
      if (d !== root ? names.some((n) => PARTIAL.test(n)) : files.some((f) => names.some((n) => PARTIAL.test(n) && n.startsWith(basename(f.path))))) return true
    }
    for (const f of files) {
      const s = await stat(f.path).catch(() => null)
      // ctime ändert sich bei jedem Schreiben, auch wenn ein Programm das Dateidatum zurückstellt.
      if (!s || Date.now() - s.ctimeMs < this.settled) return true
    }
    return false
  }

  private async sort(files: Found[], target: string, byDir: Map<string, Found[]>): Promise<number> {
    const songs: { f: Found; r: Row }[] = []
    for (const f of files) {
      try {
        const r = await readSong(f)
        if (r.artist === 'Unbekannter Künstler') this.note(f, 'problem', { note: 'In der Datei steht kein Künstler' })
        else if (!(await complete(f.path, r.duration))) this.note(f, 'problem', { note: 'Die Datei ist unvollständig oder beschädigt' })
        else songs.push({ f, r })
      } catch {
        this.note(f, 'problem', { note: 'Die Datei lässt sich nicht lesen' })
      }
    }
    let placed = 0
    const albums = Map.groupBy(songs, (s) => norm(s.r.tagAlbum ?? ''))
    for (const list of albums.values()) {
      if (this.stopped) return placed
      const first = list[0]!.r
      const mains = new Set(list.map((s) => norm(this.names.resolve(s.r.mainArtist))))
      const tagged = list.find((s) => s.r.tagAlbumArtist)?.r.tagAlbumArtist as string | undefined
      const artist = this.names.resolve(tagged ?? (first.tagAlbum && mains.size > 1 ? VARIOUS : first.mainArtist))
      const album = (first.tagAlbum as string | null) ?? 'Einzelne Songs'
      const missing = list.filter(({ f, r }) => {
        if (!this.has(r)) return true
        this.note(f, 'known', { artist, album })
        return false
      })
      if (!missing.length) continue
      const home = this.home(artist, album, first.tagAlbum ? list.find((s) => s.r.year)?.r.year : null, target)
      const discs = new Set(list.map((s) => s.r.disc ?? 1)).size > 1
      for (const { f, r } of missing) {
        const dir = discs ? join(home, `CD ${r.disc ?? 1}`) : home
        try {
          await mkdir(dir, { recursive: true })
          // Ein Verweis im Musikordner könnte nach draußen führen.
          if (!inside(await realpath(dir), await realpath(target))) throw new Error('Der Zielordner führt aus dem Musikordner heraus')
          const ext = extname(f.path)
          const name = safeName(basename(f.path, ext))
          if (!(await place(f.path, join(dir, name + ext.toLowerCase())))) {
            this.note(f, 'problem', { note: `In ${dir} liegt schon eine andere Datei mit diesem Namen` })
            continue
          }
          await place(f.path.slice(0, -ext.length) + '.lrc', join(dir, `${name}.lrc`)).catch(() => false)
          this.note(f, 'placed', { artist, album })
          placed++
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code
          if (code === 'ENOSPC') throw new Error('Auf der Platte ist kein Platz mehr')
          this.note(f, 'problem', { note: code === 'EACCES' || code === 'EPERM' ? `Sonocrate darf in ${dir} nichts speichern oder die Datei nicht lesen. Prüfe die Rechte.` : (err as Error).message })
        }
      }
      // Das Cover nur, wenn der Ordner allein diesem Album gehört
      const from = withoutDisc(dirname(files[0]!.path))
      if (first.tagAlbum && albums.size === 1 && from !== this.config()?.path && byDir.get(from)?.length === files.length) {
        const image = (await readdir(from).catch(() => [] as string[])).filter((n) => ALBUM_IMAGE.test(n)).sort()[0]
        if (image && !(await readdir(home).catch(() => [] as string[])).some((n) => ALBUM_IMAGE.test(n))) await place(join(from, image), join(home, image.toLowerCase())).catch(() => false)
      }
    }
    return placed
  }

  /** Gibt es den Song schon? Entweder genau diese Datei oder derselbe Titel auf demselben Album, auch wenn Lidarr die Angaben darin geändert hat. */
  private has(r: Row): boolean {
    if (this.db.prepare('SELECT 1 FROM songs WHERE missing = 0 AND size = ? AND abs(duration - ?) < 0.5 LIMIT 1').get(r.size, r.duration)) return true
    const mine = new Set([r.mainArtist, ...artistNames(r.artist)].flatMap((n) => this.names.all(n)).map(norm))
    return (this.db.prepare('SELECT title, artist, mainArtist, tagAlbum, track FROM songs WHERE missing = 0 AND abs(duration - ?) <= 3').all(r.duration) as Row[]).some((s) =>
      letters(s.title) === letters(r.title) && plainTitle(s.tagAlbum ?? '') === plainTitle(r.tagAlbum ?? '') && (!s.track || !r.track || s.track === r.track) &&
      [s.mainArtist, ...artistNames(s.artist)].some((n) => mine.has(norm(n))))
  }

  /** Der Ordner für ein Album: ein vorhandener, wenn es ihn gibt, sonst „Künstler/Album (Jahr)“. */
  private home(artist: string, album: string, year: number | null | undefined, target: string): string {
    const id = this.names.idOf(artist)
    const paths = (this.db.prepare('SELECT s.path, a.name FROM songs s JOIN albums a ON a.id = s.albumId WHERE a.artistId = ? AND s.missing = 0').all(id) as { path: string; name: string }[]).filter((p) => inside(p.path, target))
    let top: string | null = null
    for (const name of this.names.all(artist)) top ??= artistDir(name, paths.map((p) => p.path), [target])
    const here = [...new Set(paths.filter((p) => norm(p.name) === norm(album)).map((p) => withoutDisc(dirname(p.path))))]
    if (here.length === 1 && here[0] !== target && here[0] !== top) {
      const others = this.db.prepare('SELECT 1 FROM songs WHERE missing = 0 AND substr(path, 1, length(?1)) = ?1 AND album <> ?2 LIMIT 1').get(`${here[0]}/`, album)
      if (!others) return here[0]!
    }
    return join(top ?? join(target, safeName(artist)), safeName(year ? `${album} (${year})` : album))
  }
}

async function writable(dir: string) {
  await access(dir, constants.W_OK | constants.X_OK).catch((err: NodeJS.ErrnoException) => {
    throw new UserError(err.code === 'EROFS' ? `${dir} ist nur zum Lesen eingebunden. Nimm in Docker das „:ro“ weg.` : `Sonocrate darf in ${dir} nichts speichern. Der Ordner muss für die Nutzer-ID 1000 beschreibbar sein.`)
  })
}

/** Lässt sich der Song bis zum Ende abspielen? Manche Programme legen halbe Dateien schon in voller Größe an. */
async function complete(file: string, seconds: number): Promise<boolean> {
  const out = await run('ffmpeg', ['-v', 'quiet', '-nostats', '-progress', 'pipe:1', '-i', file, '-map', '0:a:0', '-f', 'null', '-'], { maxBuffer: 20_000_000 }).catch((err) => (err.code === 'ENOENT' ? null : { stdout: '' }))
  if (!out) return true
  const last = [...out.stdout.matchAll(/out_time_us=(\d+)/g)].at(-1)?.[1]
  return Number(last ?? 0) / 1e6 >= seconds * 0.8
}

/** Legt `from` unter `to` ab. Überschreibt nie: `false`, wenn dort schon etwas anderes liegt. */
async function place(from: string, to: string): Promise<boolean> {
  try {
    await link(from, to)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return same(from, to)
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw err
  }
  // Andere Platte, oder die Datei gehört jemand anderem: kopieren. Erst unter verstecktem Namen, damit nie eine halbe Datei zu sehen ist.
  const temp = join(dirname(to), `.${randomUUID()}.tmp`)
  try {
    await copyFile(from, temp, constants.COPYFILE_EXCL)
    try {
      await link(temp, to)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return await same(from, to)
      // Manche Dateisysteme kennen keine Verweise.
      await copyFile(temp, to, constants.COPYFILE_EXCL)
    }
    return true
  } finally {
    await unlink(temp).catch(() => {})
  }
}
const same = async (a: string, b: string) => (await stat(a)).size === (await stat(b)).size
