import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, constants, copyFile, link, lstat, mkdir, readdir, realpath, rmdir, stat, unlink } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { norm, transaction, type Row } from './db.ts'
import { inside, type Folders } from './folders.ts'
import { guess } from './guess.ts'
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
  path: string; target: string; remove: boolean; running: boolean; lastRun: number | null; error: string | null
  /** Songs in Ordnern, in denen gerade noch etwas passiert */
  waiting: number
  /** Lag schon da, als der Ordner ausgewählt wurde */
  old: number
  known: number
  /** Ordner, aus denen Sonocrate nichts entfernen darf */
  locked: string[]
  placed: { artist: string; album: string; songs: number; at: number }[]
  problems: { path: string; note: string }[]
}

/**
 * Räumt fertige Downloads in den Musikordner ein und nimmt sie danach aus dem Download-Ordner, wenn `remove` an ist.
 * Gelöscht wird immer erst in einem zweiten Schritt und nur, was nachweislich in der Bibliothek liegt (`tidy`).
 */
export class Inbox {
  private job: Promise<void> | null = null
  private stopped = false
  private waiting = 0
  private lastRun: number | null = null
  private error: string | null = null
  private locked = new Set<string>()
  private stamp = ''
  private unmatched = new Set<string>()
  private sounds = new Map<string, string | null>()
  /** In diesem Durchlauf abgelegt. In der Datenbank stehen sie erst nach dem nächsten Einlesen. */
  private arrived: Row[] = []

  constructor(private db: DatabaseSync, private folders: Folders, private names: Names, private scan: () => Promise<void>, private settled = SETTLED) {}

  private config = () => this.db.prepare('SELECT path, target, remove FROM inbox').get() as { path: string; target: string; remove: number } | undefined

  status(): InboxStatus | null {
    const cfg = this.config()
    if (!cfg) return null
    const n = (state: string) => (this.db.prepare('SELECT count(*) AS n FROM inbox_files WHERE state = ?').get(state) as Row).n as number
    return {
      ...cfg, remove: !!cfg.remove, locked: [...this.locked], running: !!this.job, lastRun: this.lastRun, error: this.error, waiting: this.waiting, old: n('old'), known: n('known'),
      placed: this.db.prepare("SELECT artist, album, count(*) AS songs, max(at) AS at FROM inbox_files WHERE state = 'placed' GROUP BY artist, album ORDER BY at DESC LIMIT 5").all() as any,
      problems: this.db.prepare("SELECT path, note FROM inbox_files WHERE note IS NOT NULL ORDER BY at DESC, path LIMIT 50").all() as any,
    }
  }

  /** Was beim Auswählen schon im Ordner liegt, wird nicht gleich einsortiert. Nur was es in der Bibliothek schon gibt, räumt `tidy` weg. Sonst käme die Sammlung von Jahren auf einmal. */
  async configure(path: unknown, target: unknown): Promise<void> {
    if (typeof target !== 'string' || !this.folders.list().includes(target)) throw new UserError('Wähle einen deiner Musikordner als Ziel')
    await writable(target)
    const real = await this.folders.check(path)
    for (const music of this.folders.list()) {
      const m = await realpath(music).catch(() => music)
      if (inside(real, m) || inside(m, real)) throw new UserError(`Download-Ordner und Musikordner (${music}) dürfen nicht ineinander liegen`)
    }
    await this.job
    const remove = this.config()?.remove ?? 1
    if (this.config()?.path !== real) {
      const files = await walk(real)
      transaction(this.db, () => {
        this.db.exec('DELETE FROM inbox_files')
        for (const f of files) this.note(f, 'old')
      })
    }
    transaction(this.db, () => {
      this.db.exec('DELETE FROM inbox')
      this.db.prepare('INSERT INTO inbox (path, target, remove) VALUES (?, ?, ?)').run(real, target, remove)
    })
    this.error = null
    this.waiting = 0
  }
  setRemove(on: boolean) {
    this.db.prepare('UPDATE inbox SET remove = ?').run(on ? 1 : 0)
    this.locked.clear()
  }
  async remove() {
    await this.job
    this.db.exec('DELETE FROM inbox; DELETE FROM inbox_files')
  }
  /** Nimmt sich auch vor, was schon da lag oder beim letzten Mal nicht ging. */
  again(old: boolean) {
    this.db.prepare(`DELETE FROM inbox_files WHERE note IS NOT NULL ${old ? "OR state = 'old'" : ''}`).run()
  }

  /** `now`: Jemand hat auf „Jetzt nachsehen“ getippt. Dann reicht eine Minute Ruhe, unfertige Downloads bleiben trotzdem außen vor. */
  run(now = false): Promise<void> {
    if (this.stopped || !this.config()) return Promise.resolve()
    this.job ??= this.work(now ? Math.min(this.settled, 60_000) : this.settled).then(() => { this.error = null; this.lastRun = Date.now() }, (err) => { this.error = (err as Error).message }).finally(() => { this.job = null })
    return this.job
  }
  async stop() {
    this.stopped = true
    await this.job
  }

  private note(f: Found, state: 'old' | 'known' | 'placed' | 'problem', more: { note?: string; artist?: string; album?: string } = {}) {
    this.db.prepare('INSERT OR REPLACE INTO inbox_files VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(f.path, f.mtime, f.size, state, more.note ?? null, more.artist ?? null, more.album ?? null, Date.now())
  }

  private async work(settled: number) {
    const { path, target } = this.config()!
    if (!this.folders.list().includes(target)) throw new Error(`${target} ist kein Musikordner mehr. Wähle das Ziel neu aus.`)
    const files = await walk(path).catch((err: NodeJS.ErrnoException) => { throw new Error(err.code === 'ENOENT' ? `${path} gibt es nicht mehr` : `${path} ist nicht lesbar. Prüfe die Rechte.`) })
    const seen = new Map((this.db.prepare('SELECT path, mtime, size, state, note FROM inbox_files').all() as Row[]).map((r) => [r.path as string, r]))
    const byDir = Map.groupBy(files, (f) => withoutDisc(dirname(f.path)))
    const ready: Found[][] = []
    // Was schon einmal dran war und noch im Download-Ordner liegt, auch das von vor der Auswahl
    const rest: Found[] = []
    let waiting = 0
    for (const [dir, all] of byDir) {
      const fresh = all.filter((f) => { const s = seen.get(f.path); return !s || s.mtime !== f.mtime || s.size !== f.size })
      const left = this.config()?.remove ? all.filter((f) => { const s = seen.get(f.path); return s && !fresh.includes(f) && !s.note && s.state !== 'problem' }) : []
      if (!fresh.length && !left.length) continue
      if (await this.partial(dir, path, all)) { waiting += fresh.length; continue }
      // Direkt im Download-Ordner liegt Verschiedenes nebeneinander. Dort wartet jede Datei nur auf sich selbst.
      for (const group of dir === path ? fresh.map((f) => [f]) : fresh.length ? [fresh] : []) {
        if (await this.moving(group, settled)) waiting += group.length
        else ready.push(group)
      }
      // Hier zählt das Dateidatum. Geänderte Rechte sollen das Aufräumen nicht aufhalten.
      rest.push(...left.filter((f) => Date.now() - f.mtime >= settled || f.mtime > Date.now()))
    }
    this.waiting = waiting
    this.forget(new Set(files.map((f) => f.path)))
    if (!ready.length && !rest.length) return
    if (ready.length) await writable(target)
    // Erst nachsehen, was inzwischen auf anderem Weg angekommen ist.
    await this.scan()
    let placed = 0
    this.arrived = []
    // Verlustfreies zuerst, damit bei doppelten Downloads die bessere Fassung ankommt.
    const rank = (g: Found[]) => Number(LOSSLESS.has(extname(g[0]!.path).slice(1).toLowerCase()))
    for (const group of ready.sort((a, b) => rank(b) - rank(a))) {
      if (this.stopped) break
      placed += await this.sort(group, target, byDir)
    }
    if (placed && !this.stopped) await this.scan()
    await this.tidy([...ready.flat(), ...rest])
  }

  /** Entfernt Downloads, die es in der Bibliothek gibt. Im Zweifel bleibt die Datei liegen. */
  private async tidy(files: Found[]) {
    this.locked.clear()
    const state = this.db.prepare('SELECT state, note FROM inbox_files WHERE path = ?')
    const root = await realpath(this.config()!.path)
    // Altes ohne Gegenstück erst wieder lesen, wenn sich in der Bibliothek etwas getan hat.
    const stamp = JSON.stringify(this.db.prepare('SELECT count(*) AS n, max(mtime) AS m, sum(size) AS s FROM songs WHERE missing = 0').get())
    if (stamp !== this.stamp) { this.stamp = stamp; this.unmatched.clear() }
    for (const f of files) {
      // Der Schalter kann sich während des Laufs ändern.
      if (this.stopped || !this.config()?.remove) return
      const row = state.get(f.path)
      if (!row || row.note || row.state === 'problem' || this.unmatched.has(f.path)) continue
      const dir = dirname(f.path)
      if (this.locked.has(dir)) continue
      const keep = (note: string) => this.db.prepare('UPDATE inbox_files SET note = ? WHERE path = ?').run(note, f.path)
      try {
        const s = await lstat(f.path)
        if (!s.isFile() || !inside(await realpath(f.path), root)) { keep('Nur ein Verweis auf einen anderen Ordner, blieb deshalb liegen'); continue }
        if (Math.floor(s.mtimeMs) !== f.mtime || s.size !== f.size) continue
        if (!(await access(dir, constants.W_OK | constants.X_OK).then(() => true, () => false))) { this.locked.add(dir); continue }
        const r = await this.read(f)
        const twin = await this.twin(r)
        if (!twin && row.state === 'old') { this.unmatched.add(f.path); continue }
        if (!twin) { keep('Liegt nicht mehr in deiner Bibliothek, blieb deshalb liegen'); continue }
        if (better(r, twin)) { keep('Schon in deiner Bibliothek, aber dieser Download hat die bessere Qualität'); continue }
        const other = await stat(twin.path)
        // Dieselbe Datei auf zwei Wegen, etwa über einen Verweis: Löschen träfe das einzige Exemplar.
        if (inside(await realpath(twin.path), root) || (other.ino === s.ino && s.nlink < 2)) { keep('Musikordner und Download sind dieselbe Datei'); continue }
        await unlink(f.path)
        await this.sweep(f, twin.path, root)
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') this.locked.add(dir)
        // Alles andere versucht der nächste Durchlauf noch einmal.
      }
    }
  }

  /** Songtext und Cover, die mit umgezogen sind, und danach leere Ordner. Alles Übrige bleibt. */
  private async sweep(f: Found, twin: string, root: string) {
    const lrc = (p: string) => p.slice(0, -extname(p).length) + '.lrc'
    if (await equal(lrc(f.path), lrc(twin))) await unlink(lrc(f.path)).catch(() => {})
    const album = withoutDisc(dirname(f.path))
    if (album !== this.config()?.path && inside(album, this.config()!.path) && !(await walk(album).catch(() => [f])).length) {
      const home = withoutDisc(dirname(twin))
      const there = (await readdir(home).catch(() => [] as string[])).filter((n) => ALBUM_IMAGE.test(n))
      for (const n of await readdir(album).catch(() => [] as string[])) if (ALBUM_IMAGE.test(n))
        for (const t of there) if (await equal(join(album, n), join(home, t))) { await unlink(join(album, n)).catch(() => {}); break }
    }
    // rmdir scheitert von selbst, sobald noch etwas darin liegt.
    for (let dir = await realpath(dirname(f.path)); dir !== root && inside(dir, root); dir = dirname(dir)) if (!(await rmdir(dir).then(() => true, () => false))) return
  }

  /** Alte Einträge zu Dateien, die es nicht mehr gibt */
  private forget(there: Set<string>) {
    for (const r of this.db.prepare('SELECT path FROM inbox_files WHERE at < ?').all(Date.now() - 30 * DAY)) if (!there.has(r.path as string)) this.db.prepare('DELETE FROM inbox_files WHERE path = ?').run(r.path!)
  }

  /** Läuft in diesem Ordner noch ein Download? */
  private async partial(dir: string, root: string, files: Found[]): Promise<boolean> {
    if (BUSY_DIR.test(dir.slice(root.length))) return true
    for (const d of new Set([dir, ...files.map((f) => dirname(f.path))])) {
      // Direkt im Download-Ordner liegt Verschiedenes nebeneinander. Dort zählt nur die Datei selbst.
      const names = await readdir(d).catch(() => [] as string[])
      if (d !== root ? names.some((n) => PARTIAL.test(n)) : files.some((f) => names.some((n) => PARTIAL.test(n) && n.startsWith(basename(f.path))))) return true
    }
    return false
  }
  private async moving(files: Found[], settled: number): Promise<boolean> {
    for (const f of files) {
      const s = await stat(f.path).catch(() => null)
      // ctime ändert sich bei jedem Schreiben, auch wenn ein Programm das Dateidatum zurückstellt.
      if (!s || Date.now() - s.ctimeMs < settled) return true
    }
    return false
  }

  private async sort(files: Found[], target: string, byDir: Map<string, Found[]>): Promise<number> {
    const songs: { f: Found; r: Row }[] = []
    for (const f of files) {
      try {
        const r = await this.read(f)
        // Erst nachsehen, ob es ihn schon gibt. Dafür braucht es nicht unbedingt Angaben in der Datei.
        if (r.artist === UNKNOWN && (await this.twin(r))) this.note(f, 'known')
        else if (r.artist === UNKNOWN) this.note(f, 'problem', { note: 'Weder in der Datei noch im Namen steht ein Künstler, und derselbe Song ist nicht in deiner Bibliothek' })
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
      const missing: typeof list = []
      for (const song of list) {
        if (this.arrived.some((s) => this.alike(song.r, s)) || (await this.twin(song.r))) this.note(song.f, 'known', { artist, album })
        else missing.push(song)
      }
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
          const to = join(dir, name + ext.toLowerCase())
          if (!(await (r.guessed ? placeTagged(f.path, to, r) : place(f.path, to)))) {
            this.note(f, 'problem', { note: `In ${dir} liegt schon eine andere Datei mit diesem Namen` })
            continue
          }
          await place(f.path.slice(0, -ext.length) + '.lrc', join(dir, `${name}.lrc`)).catch(() => false)
          this.note(f, 'placed', { artist, album })
          this.arrived.push(r)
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
  private async twin(r: Row): Promise<Row | null> {
    const there = async (s: Row) => (await stat(s.path).catch(() => null))?.size === s.size
    for (const s of this.db.prepare(`SELECT ${TWIN} FROM songs WHERE missing = 0 AND size = ? AND abs(duration - ?) < 0.5`).all(r.size, r.duration) as Row[]) if (await equal(r.path, s.path)) return s
    // Derselbe Ton mit anderen Angaben, etwa weil Lidarr sie beim Einräumen nachgetragen hat
    const near = (this.db.prepare(`SELECT ${TWIN} FROM songs WHERE missing = 0 AND suffix = ? AND abs(duration - ?) < 0.3 AND abs(coalesce(bitRate, 0) - ?) <= 3 ORDER BY abs(size - ?) LIMIT 40`).all(r.suffix, r.duration, r.bitRate ?? 0, r.size) as Row[])
    if (near.length) {
      const sound = await this.sound(r.path, r.mtime)
      for (const s of near) if (sound && (await there(s)) && (await this.sound(s.path, s.mtime)) === sound) return s
    }
    const hits = (this.db.prepare(`SELECT ${TWIN} FROM songs WHERE missing = 0 AND abs(duration - ?) <= 3`).all(r.duration) as Row[]).filter((s) => this.alike(r, s) || (r.untagged && this.named(r, s)))
    // Gibt es ihn mehrfach, zählt die beste Fassung.
    hits.sort((a, b) => Number(better(b, a)) - Number(better(a, b)))
    for (const s of hits) if (await there(s)) return s
    return null
  }

  /** Prüfsumme nur über den Ton, ohne Angaben und Cover. Je Datei einmal, denn dafür muss sie ganz gelesen werden. */
  private async sound(path: string, mtime: number): Promise<string | null> {
    const key = `${path}\u0000${mtime}`
    let known = this.sounds.get(key)
    if (known === undefined) {
      known = await soundOf(path)
      if (this.sounds.size > 5000) this.sounds.clear()
      this.sounds.set(key, known)
    }
    return known
  }

  /** Angaben aus der Datei. Fehlt der Künstler, helfen Ordner- und Dateiname. */
  private async read(f: Found): Promise<Row> {
    const r = await readSong(f)
    if (r.artist !== UNKNOWN) return r
    r.untagged = true
    const g = guess(f.path, this.config()?.path ?? dirname(f.path))
    if (!g.artist || !g.title || letters(g.artist).length < 2) return r
    return { ...r, guessed: true, artist: g.artist, mainArtist: g.artist, title: r.titled ? r.title : g.title, tagAlbum: r.tagAlbum ?? g.album ?? null, track: r.track ?? g.track ?? null, disc: r.disc ?? g.disc ?? null, year: r.year ?? g.year ?? null }
  }

  /** Für Dateien ohne Angaben: Titel am Ende des Dateinamens, Künstler irgendwo im Pfad und dieselbe Länge */
  private named(r: Row, s: Row): boolean {
    if (Math.abs(s.duration - r.duration) > 1.5) return false
    const root = this.config()?.path ?? ''
    const file = letters(basename(r.path, extname(r.path)))
    const path = letters(r.path.slice(root.length))
    const title = letters(s.title)
    const fits = title.length >= 4 ? file.endsWith(title) : file.replace(/^\d+/, '') === title
    return fits && this.names.all(s.mainArtist).some((n) => letters(n).length >= 3 && path.includes(letters(n)))
  }

  /** Derselbe Song, auch bei leicht anderer Schreibweise */
  private alike(r: Row, s: Row): boolean {
    if (Math.abs(s.duration - r.duration) > 3 || letters(s.title) !== letters(r.title) || plainTitle(s.tagAlbum ?? '') !== plainTitle(r.tagAlbum ?? '') || (s.track && r.track && s.track !== r.track)) return false
    const mine = new Set([r.mainArtist, ...artistNames(r.artist)].flatMap((n) => this.names.all(n)).map(norm))
    return [s.mainArtist, ...artistNames(s.artist)].some((n) => mine.has(norm(n)))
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

const TWIN = 'path, mtime, size, duration, title, artist, mainArtist, tagAlbum, track, suffix, bitRate'
const LOSSLESS = new Set(['flac', 'wav', 'aif', 'aiff', 'ape', 'wv', 'dsf'])
/** Klingt `a` deutlich besser als `b`? */
function better(a: Row, b: Row): boolean {
  const [x, y] = [LOSSLESS.has(a.suffix), LOSSLESS.has(b.suffix)]
  return x !== y ? x : (a.bitRate ?? 0) > (b.bitRate ?? 0) * 1.2
}

/** Gleicher Inhalt, Byte für Byte */
async function equal(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map((p) => stat(p).catch(() => null)))
  if (!x || !y || x.size !== y.size) return false
  if (x.ino === y.ino && x.dev === y.dev) return true
  const [h, i] = await Promise.all([a, b].map(async (p) => { const hash = createHash('sha256'); await pipeline(createReadStream(p), hash); return hash.digest('hex') }))
  return h === i
}

const UNKNOWN = 'Unbekannter Künstler'
/** `null`, wenn ffmpeg fehlt oder die Datei nicht lesen kann */
const soundOf = (file: string) => run('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-c', 'copy', '-f', 'md5', '-']).then((r) => /MD5=(\w+)/.exec(r.stdout)?.[1] ?? null, () => null)

/**
 * Legt eine Datei ohne Angaben mit den erratenen ab. Nur in der neuen Datei, der Ton wird unverändert übernommen.
 * Ohne sie stünde der Song in der Bibliothek unter „Unbekannter Künstler“.
 */
async function placeTagged(from: string, to: string, r: Row): Promise<boolean> {
  if (await stat(to).catch(() => null)) return (await soundOf(from)) === (await soundOf(to))
  const temp = join(dirname(to), `.${randomUUID()}${extname(to)}`)
  const tags = Object.entries({ title: r.title, artist: r.artist, album: r.tagAlbum, track: r.track, disc: r.disc, date: r.year }).flatMap(([k, v]) => (v ? ['-metadata', `${k}=${v}`] : []))
  const write = (map: string[]) => run('ffmpeg', ['-v', 'error', '-y', '-i', from, ...map, '-c', 'copy', '-id3v2_version', '3', ...tags, temp])
  try {
    // Erst mit eingebettetem Cover. Manche Formate nehmen es so nicht an.
    await write(['-map', '0']).catch(() => write(['-map', '0:a:0']))
    const sound = await soundOf(from)
    if (!sound || sound !== (await soundOf(temp))) throw new Error('Die Angaben ließen sich nicht ergänzen')
    return await place(temp, to)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Zum Ergänzen der Angaben fehlt ffmpeg')
    throw err instanceof Error && 'stderr' in err ? new Error('Die Angaben ließen sich nicht ergänzen') : err
  } finally {
    await unlink(temp).catch(() => {})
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
