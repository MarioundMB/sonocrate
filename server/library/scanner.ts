import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { opendir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { parseFile, type ICommonTagsResult } from 'music-metadata'
import { inside } from './folders.ts'
import { AUDIO } from './formats.ts'
import { lineOf, tagCredits, type CreditData } from './credits.ts'
import type { Names } from './names.ts'
import { loose, makeId, norm, sortKey, transaction, type Row, type Value } from './db.ts'

export const VARIOUS = 'Verschiedene Künstler'
const PARALLEL = 4
const BATCH = 100

export interface ScanStatus {
  scanning: boolean
  /** Neue oder geänderte Dateien in diesem Durchlauf */
  done: number
  total: number
  lastScan: number | null
  /** Warum der letzte Durchlauf abgebrochen ist */
  error: string | null
  /** Dateien, die sich nicht lesen ließen */
  broken: { path: string; reason: string }[]
}

export interface Found { path: string; mtime: number; size: number }

/** Alle Musikdateien unter `root`. Verweise auf Ordner werden verfolgt, aber nie im Kreis. */
export async function walk(root: string): Promise<Found[]> {
  const out: Found[] = []
  const seen = new Set<string>()
  const visit = async (dir: string, top: boolean): Promise<void> => {
    const real = await realpath(dir)
    if (seen.has(real)) return
    seen.add(real)
    let handle
    try {
      handle = await opendir(dir)
    } catch (err) {
      if (top) throw err
      return
    }
    for await (const entry of handle) {
      if (entry.name.startsWith('.') || entry.name === '@eaDir') continue
      const full = join(dir, entry.name)
      const isAudio = extname(entry.name).slice(1).toLowerCase() in AUDIO
      if (entry.isDirectory()) await visit(full, false)
      else if (entry.isSymbolicLink() || (entry.isFile() && isAudio)) {
        const s = await stat(full).catch(() => null)
        if (s?.isDirectory()) await visit(full, false)
        else if (s?.isFile() && isAudio) out.push({ path: full, mtime: Math.floor(s.mtimeMs), size: s.size })
      }
    }
  }
  await visit(root, true)
  return out
}

function lyricsText(tags: ICommonTagsResult): string | null {
  const l = tags.lyrics?.[0]
  if (!l) return null
  if (l.syncText?.some((x) => x.timestamp)) return l.syncText.map((x) => `[${stamp(x.timestamp ?? 0)}]${x.text}`).join('\n')
  return l.text ?? null
}
const stamp = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${((ms / 1000) % 60).toFixed(2).padStart(5, '0')}`

const run = promisify(execFile)
async function exactDuration(file: string): Promise<number> {
  const viaTags = await parseFile(file, { duration: true, skipCovers: true }).then((m) => m.format.duration, () => 0)
  if (viaTags) return viaTags
  const probe = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).catch(() => null)
  return Number(probe?.stdout.trim()) || 0
}

export async function readSong(f: Found): Promise<Row> {
  const { common: c, format } = await parseFile(f.path)
  // Manche Formate, etwa Opus, nennen ihre Länge nicht im Kopf. Ohne Länge ginge kein Spulen.
  const duration = format.duration || (await exactDuration(f.path))
  const file = basename(f.path, extname(f.path))
  const artist = c.artist?.trim() || c.albumArtist?.trim() || 'Unbekannter Künstler'
  const title = c.title?.trim() || file.replace(/^\d{1,3}[\s._-]+/, '')
  const main = (c.artists?.[0] ?? artist).replace(/\s+[([]?(feat\.?|ft\.?|featuring)\s.*$/i, '').trim() || artist
  return {
    path: f.path, mtime: f.mtime, size: f.size, title, titled: c.title?.trim() ? 1 : 0, artist, mainArtist: main,
    tagAlbum: c.album?.trim() || null,
    tagAlbumArtist: c.albumArtist?.trim() || (c.compilation ? VARIOUS : null),
    track: c.trackNumber ?? null, disc: c.discNumber ?? null, year: c.year ?? null, genre: c.genres?.[0]?.trim() || null,
    duration, suffix: extname(f.path).slice(1).toLowerCase(),
    bitRate: format.bitrate ? Math.round(format.bitrate / 1000) : null,
    gain: c.replayGainTrackGain?.dB ?? null, peak: c.replayGainTrackPeak?.ratio ?? null,
    hasCover: c.picture?.length ? 1 : 0, lyrics: lyricsText(c),
    copyright: [c.copyright, c.license].filter(Boolean).join(' ').trim().slice(0, 500) || null,
    mbAlbum: c.mbReleaseGroupId ?? null, mbArtist: c.mbArtistId?.[0] ?? null, mbAlbumArtist: c.mbAlbumArtistId?.[0] ?? null,
    // Mit dem Deezer-Plugin schreibt Lidarr hier eigene IDs hinein.
    mbRecording: /^[0-9a-f-]{36}$/i.test(c.mbRecordingId ?? '') ? c.mbRecordingId!.toLowerCase() : null, tagCredits: tagCredits(c),
  }
}

const COLUMNS = [
  'path', 'mtime', 'size', 'title', 'artist', 'mainArtist', 'tagAlbum', 'tagAlbumArtist', 'track', 'disc', 'year', 'genre',
  'duration', 'suffix', 'bitRate', 'gain', 'peak', 'hasCover', 'lyrics', 'copyright',
  'mbAlbum', 'mbArtist', 'mbAlbumArtist', 'mbRecording', 'tagCredits', 'titled',
]

export class Scanner {
  status: ScanStatus = { scanning: false, done: 0, total: 0, lastScan: null, error: null, broken: [] }
  private running: Promise<void> | null = null
  private stopped = false
  private again = false
  private grouped = false
  /** Läuft nach jedem gelungenen Durchlauf */
  onDone: (changed: boolean) => void = () => {}
  /** Ordner, die sich beim letzten Durchlauf nicht lesen ließen, mit Grund */
  readonly folderErrors = new Map<string, string>()

  constructor(private db: DatabaseSync, private folders: () => string[], private names: Names) {}

  /** Nach einer Änderung an den Ordnern: Ein laufender Durchlauf kennt sie noch nicht, danach folgt ein neuer. */
  rescan() {
    if (this.running) this.again = true
    else void this.scan()
  }

  /** Führt etwas aus, während garantiert kein Durchlauf mitschreibt. */
  async pause<T>(fn: () => Promise<T>): Promise<T> {
    while (this.running) await this.running
    const job = fn()
    this.running = job.then(() => {}, () => {}).finally(() => this.release())
    return job
  }

  /** Läuft schon einer, bekommt man denselben. */
  scan(): Promise<void> {
    this.running ??= this.run()
      .catch((err: NodeJS.ErrnoException) => {
        this.status.error = err.message
      })
      .finally(() => {
        this.status.scanning = false
        this.release()
      })
    return this.running
  }

  private release() {
    this.running = null
    if (!this.again || this.stopped) return
    this.again = false
    void this.scan()
  }

  async stop() {
    this.stopped = true
    await this.running
  }

  private async run() {
    this.status = { ...this.status, scanning: true, done: 0, total: 0, error: null }
    const folders = this.folders()
    for (const path of this.folderErrors.keys()) if (!folders.includes(path)) this.folderErrors.delete(path)
    const files: Found[] = []
    const known = new Map(
      this.db.prepare('SELECT id, path, mtime, size, missing FROM songs').all().map((r) => [r.path as string, r as Row]),
    )
    // Fällt ein Ordner aus, etwa weil die Festplatte fehlt, bleiben seine Songs stehen und die anderen laufen weiter.
    const failed: string[] = []
    for (const folder of folders) {
      const found = await walk(folder).catch((err: NodeJS.ErrnoException) =>
        err.code === 'ENOENT' ? 'Dieser Ordner existiert nicht' : err.code === 'EACCES' ? 'Dieser Ordner ist nicht lesbar. Prüfe die Rechte.' : err.message)
      const problem = typeof found === 'string' ? found
        : !found.length && [...known.values()].some((r) => !r.missing && inside(r.path, folder)) ? 'Dieser Ordner ist plötzlich leer. Ist die Festplatte eingebunden? Seine Songs bleiben in der Liste.' : null
      if (problem) {
        failed.push(folder)
        this.folderErrors.set(folder, problem)
      } else {
        this.folderErrors.delete(folder)
        // Einzeln, denn push(...) scheitert bei sehr vielen Dateien.
        for (const f of found as Found[]) files.push(f)
      }
    }

    const paths = new Set(files.map((f) => f.path))
    const gone = [...known.values()].filter((r) => !r.missing && !paths.has(r.path) && !failed.some((f) => inside(r.path, f)))
    const back = files.filter((f) => known.get(f.path)?.missing)
    const work = files.filter((f) => {
      const k = known.get(f.path)
      return !k || k.mtime !== f.mtime || k.size !== f.size
    })
    this.status.total = work.length
    const broken = new Map(this.status.broken.filter((b) => paths.has(b.path)).map((b) => [b.path, b]))

    transaction(this.db, () => {
      const mark = this.db.prepare('UPDATE songs SET missing = ? WHERE path = ?')
      for (const r of gone) mark.run(1, r.path)
      for (const f of back) mark.run(0, f.path)
    })

    let changed = gone.length + back.length
    let ready: Row[] = []
    const flush = () => {
      if (!ready.length) return
      const rows = ready
      ready = []
      changed += rows.length
      transaction(this.db, () => rows.forEach((r) => this.save(r)))
    }
    let next = 0
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      while (next < work.length && !this.stopped) {
        const f = work[next++]!
        try {
          // Erst lesen, dann einsortieren: `ready` kann sich während des Wartens ändern.
          const row = await readSong(f)
          ready.push(row)
          broken.delete(f.path)
        } catch (err) {
          broken.set(f.path, { path: f.path, reason: (err as Error).message })
        }
        this.status.done++
        if (ready.length >= BATCH) flush()
      }
    }))
    flush()
    // Einmal je Start auch ohne neue Dateien, damit nach einem Update alles nach den neuen Regeln geordnet ist.
    if (changed || !this.grouped) this.rebuild()
    this.grouped = true
    this.status.broken = [...broken.values()].slice(0, 200)
    this.status.lastScan = Date.now()
    if (!this.stopped) this.onDone(changed > 0)
  }

  private save(r: Row) {
    const search = norm(`${r.title} ${r.artist} ${r.tagAlbum ?? ''}`)
    const values = COLUMNS.map((c) => r[c] as Value)
    // Verschoben oder umbenannt? Dann behält der Song seine ID und damit Favoriten und Playlists.
    const old = this.db.prepare('SELECT id FROM songs WHERE path = ?').get(r.path) ??
      this.db.prepare(
        `SELECT id FROM songs WHERE (missing = 1 OR EXISTS (SELECT 1 FROM json_each(?) f WHERE substr(songs.path, 1, length(f.value) + 1) = f.value || '/')) AND title = ? AND artist = ? AND tagAlbum IS ? AND track IS ? AND abs(duration - ?) < 1.5 LIMIT 1`,
      ).get(JSON.stringify([...this.folderErrors.keys()]), r.title, r.artist, r.tagAlbum, r.track, r.duration)
    if (old) {
      this.db.prepare(`UPDATE songs SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')}, search = ?, missing = 0 WHERE id = ?`)
        .run(...values, search, old.id as string)
    } else {
      this.db.prepare(`INSERT INTO songs (id, created, search, ${COLUMNS.join(', ')}) VALUES (?, ?, ?, ${COLUMNS.map(() => '?').join(', ')})`)
        .run(`so-${randomUUID().slice(0, 18)}`, Math.min(r.mtime, Date.now()), search, ...values)
    }
  }

  /** Ordnet alles neu, ohne Dateien zu lesen, etwa nachdem Künstler zusammengelegt wurden. */
  regroup = () => this.pause(async () => this.rebuild())

  /** Leitet Alben und Künstler neu aus den Songs ab. */
  private rebuild() {
    const songs = this.db.prepare(
      'SELECT s.id, path, title, artist, mainArtist, tagAlbum, tagAlbumArtist, track, year, genre, duration, created, tagCredits, c.data AS credits FROM songs s LEFT JOIN song_credits c ON c.songId = s.id WHERE missing = 0',
    ).all() as Row[]

    // Ohne Albumkünstler im Tag entscheidet der Ordner: mehrere Künstler darin heißt Sampler.
    const folderKey = (s: Row) => {
      const dir = dirname(s.path).replace(/[\\/](cd|disc|disk)\s*\d+$/i, '')
      return `${dir}\u0000${norm(s.tagAlbum ?? '')}`
    }
    const folders = new Map<string, Set<string>>()
    for (const s of songs) if (!s.tagAlbumArtist) {
      const key = folderKey(s)
      folders.set(key, (folders.get(key) ?? new Set()).add(norm(this.names.resolve(s.mainArtist))))
    }

    interface AlbumDraft { id: string; name: string; artist: string; artistId: string; songs: Row[] }
    const albums = new Map<string, AlbumDraft>()
    const artists = new Map<string, { name: string; albums: AlbumDraft[] }>()
    const ids = new Map<string, string>()
    const artistId = (raw: string) => {
      const name = this.names.resolve(raw)
      const id = makeId('ar', norm(name))
      if (!artists.has(id)) artists.set(id, { name, albums: [] })
      return id
    }
    for (const s of songs) {
      const tagged = s.tagAlbumArtist ?? (s.tagAlbum && folders.get(folderKey(s))!.size > 1 ? VARIOUS : s.mainArtist)
      const artist = this.names.resolve(tagged)
      const name = s.tagAlbum ?? 'Einzelne Songs'
      // Gleichnamige Alben eines Künstlers werden eins, auch wenn die Dateien verschiedene Namen von ihm tragen.
      const key = `${norm(artist)}\u0000${norm(name)}`
      const id = ids.get(key) ?? makeId('al', norm(tagged), norm(name))
      ids.set(key, id)
      let album = albums.get(id)
      if (!album) {
        album = { id, name, artist, artistId: artistId(artist), songs: [] }
        albums.set(id, album)
        artists.get(album.artistId)!.albums.push(album)
      }
      album.songs.push(s)
      s.albumId = id
      s.artistId = artistId(s.mainArtist)
      s.album = name
    }
    // Wer irgendwo allein als Künstler steht, ist sicher einer. Danach richtet sich, ob „A & B“ zwei Leute sind.
    const data = new Map<string, CreditData>()
    for (const s of songs) if (s.credits) data.set(s.id, JSON.parse(s.credits))
    const people = new Set([...songs.flatMap((s) => [s.mainArtist, s.tagAlbumArtist ?? '']), ...[...data.values()].flatMap((d) => d.main.map((m) => m.name))].filter(Boolean).map(loose))
    const behind = new Map<string, Set<string>>()
    const line = new Map<string, { id: string; name: string; join: string; shown: number }[]>()
    for (const s of songs) {
      const { main, hidden, others } = lineOf(s as any, data.get(s.id) ?? null, (n) => people.has(loose(n)))
      const all = [...main.map((m) => ({ ...m, shown: 1 })), ...hidden.map((name) => ({ name, join: '', shown: 0 }))]
      behind.set(s.id, new Set(others.map((o) => `${artistId(o.name)}|${o.role}`)))
      const seen = new Set<string>()
      line.set(s.id, all.map((m) => ({ ...m, name: this.names.resolve(m.name), id: artistId(m.name) })).filter((m) => !seen.has(m.id) && seen.add(m.id)))
    }
    const common = (values: any[]) => {
      const n = new Map<any, number>()
      for (const v of values) if (v) n.set(v, (n.get(v) ?? 0) + 1)
      return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
    }

    transaction(this.db, () => {
      this.db.exec('DELETE FROM albums; DELETE FROM artists; DELETE FROM song_artists; DELETE FROM song_people')
      const song = this.db.prepare('UPDATE songs SET albumId = ?, artistId = ?, album = ?, search = ? WHERE id = ?')
      const person = this.db.prepare('INSERT INTO song_people VALUES (?, ?, ?)')
      const credit = this.db.prepare('INSERT INTO song_artists VALUES (?, ?, ?, ?, ?, ?)')
      for (const s of songs) {
        const shown = this.names.shown(s.artist)
        const all = line.get(s.id)!
        song.run(s.albumId, s.artistId, s.album, norm(`${s.title} ${s.artist} ${shown === s.artist ? '' : shown} ${all.map((a) => a.name).filter((n) => !s.artist.includes(n)).join(' ')} ${s.tagAlbum ?? ''}`), s.id)
        for (const x of behind.get(s.id)!) { const at = x.indexOf('|'); person.run(s.id, x.slice(0, at), x.slice(at + 1)) }
        all.forEach((a, ord) => credit.run(s.id, ord, a.id, a.name, a.join, a.shown))
      }
      const album = this.db.prepare('INSERT INTO albums VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      for (const a of albums.values()) {
        album.run(
          a.id, a.name, a.artist, a.artistId, common(a.songs.map((s) => s.year)), common(a.songs.map((s) => s.genre)),
          Math.max(...a.songs.map((s) => s.created)), a.songs.length, a.songs.reduce((n, s) => n + s.duration, 0),
          sortKey(a.name), norm(`${a.name} ${this.names.all(a.artist).join(' ')}`),
        )
      }
      const artist = this.db.prepare('INSERT INTO artists VALUES (?, ?, ?, ?, ?, ?)')
      const firstAlbum = new Map<string, string>()
      for (const s of songs) for (const id of [s.artistId, ...line.get(s.id)!.map((a) => a.id)]) if (!firstAlbum.has(id)) firstAlbum.set(id, s.albumId)
      for (const [id, a] of artists) artist.run(id, a.name, sortKey(a.name), norm(this.names.all(a.name).join(' ')), a.albums.length, a.albums[0]?.id ?? firstAlbum.get(id) ?? null)
    })
  }
}
