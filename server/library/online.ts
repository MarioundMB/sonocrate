import { randomUUID } from 'node:crypto'
import { constants, copyFile, mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { parseFile, selectCover } from 'music-metadata'
import { norm, type Row } from './db.ts'
import { inside } from './folders.ts'
import type { FindCredits } from './credits.ts'
import type { Chosen } from './chosen.ts'
import { ALBUM_IMAGE, ARTIST_IMAGE, clearlyDifferent, imageType, toJpeg, withoutDisc } from './images.ts'

export interface OnlineOptions {
  /** Fehlende Cover und Künstlerbilder laden */
  images: boolean
  /** Bilder zusätzlich als Datei in den Musikordner legen */
  saveImages: boolean
  lyrics: boolean
  /** Cover mit dem offiziellen vergleichen und eindeutig falsche ersetzen */
  fixCovers: boolean
  /** Künstler, Producer und Songwriter zu den Songs nachschlagen */
  credits: boolean
}
/** Ein Bild zur Auswahl. `key` sagt dem Server, woher er es holt. */
export interface CoverOption { key: string; title: string; note: string; image: string }
export interface OnlineSources {
  options(q: { kind: 'album' | 'artist'; title: string; artist: string; names?: string[]; mbid?: string; query?: string }): Promise<CoverOption[]>
  /** Lädt ein Bild aus der Auswahl. Unbekannte Schlüssel ergeben `null`. */
  pick(key: string): Promise<Uint8Array | null>
  /** `missing`: Es gibt noch gar kein Cover. Dann darf es auch aus einer weniger genauen Quelle kommen. */
  albumImage(q: { title: string; artist: string; names?: string[]; mbid?: string; missing?: boolean }): Promise<Uint8Array | null>
  artistImage(q: { name: string; names?: string[]; mbid?: string }): Promise<Uint8Array | null>
  credits?: FindCredits
  lyrics(q: { title: string; artist: string; album?: string; seconds: number }): Promise<string | null>
}
export interface OnlineStatus { running: boolean; done: number; total: number; found: number; saved: number; fixed: number; error: string | null }

const DAY = 86_400_000
const squash = (s: string) => norm(s).replace(/[^\p{L}\p{N}]+/gu, '')
const VARIOUS = 'Verschiedene Künstler'

/**
 * Ergänzt, was in der Bibliothek fehlt: Cover, Künstlerbilder und Songtexte.
 * Im Musikordner legt sie höchstens neue Bilder ab, und nur wenn ein Admin das einschaltet. Vorhandenes bleibt unberührt.
 */
export class Online {
  status: OnlineStatus = { running: false, done: 0, total: 0, found: 0, saved: 0, fixed: 0, error: null }
  private job: Promise<void> | null = null
  private again = false
  private stopped = false
  private last = 0
  private asking = new Map<string, Promise<string | null>>()

  constructor(private db: DatabaseSync, private folders: () => string[], private dir: string, private sources: OnlineSources, readonly options: () => OnlineOptions,
    private chosen: Chosen, private original: (albumId: string) => Promise<Uint8Array | null>, private namesOf: (artist: string) => string[], private identityOf: (artistId: string) => string | undefined = () => undefined) {}

  imageFile = (id: string) => join(this.dir, `${id}.jpg`)

  /** Nach jedem Einlesen. Ohne neue Songs reicht ein Durchgang am Tag. */
  afterScan(changed: boolean) {
    if (changed || Date.now() - this.last > DAY) this.start()
  }
  start() {
    if (this.stopped || !(this.options().images || this.options().saveImages || this.options().fixCovers)) return
    if (this.job) { this.again = true; return }
    this.job = this.run().catch((err) => { this.status.error = (err as Error).message }).finally(() => {
      this.job = null
      this.status.running = false
      if (this.again && !this.stopped) { this.again = false; this.start() }
    })
  }
  stop() { this.stopped = true }

  private async run() {
    this.last = Date.now()
    const songs = this.db.prepare(
      'SELECT path, albumId, artistId, hasCover, mbAlbum, mbArtist, mbAlbumArtist, tagAlbum FROM songs WHERE missing = 0 ORDER BY disc, track',
    ).all() as Row[]
    const albums = this.db.prepare('SELECT id, name, artist, artistId FROM albums ORDER BY created DESC').all() as Row[]
    const artists = this.db.prepare('SELECT id, name FROM artists WHERE albumCount > 0 AND name NOT IN (?, ?)').all(VARIOUS, 'Unbekannter Künstler') as Row[]
    const byAlbum = Map.groupBy(songs, (s) => s.albumId as string)
    const byArtist = Map.groupBy(songs, (s) => s.artistId as string)
    const perDir = new Map<string, Set<string>>()
    for (const s of songs) perDir.set(dirname(s.path), (perDir.get(dirname(s.path)) ?? new Set()).add(s.albumId))

    this.status = { running: true, done: 0, total: albums.length + artists.length, found: 0, saved: 0, fixed: 0, error: null }
    const blocked = new Set<string>()
    let failures = 0
    /** Holt ein Bild und merkt sich auch, wenn es keines gibt. */
    const fetchOnce = async (id: string, load: () => Promise<Uint8Array | null>): Promise<Uint8Array | null> => {
      if (!this.options().images || failures >= 3) return null
      const known = this.db.prepare('SELECT at FROM no_image WHERE id = ?').get(id) as { at: number } | undefined
      if (known && Date.now() - known.at < 30 * DAY) return null
      try {
        const raw = await load()
        const image = raw && imageType(raw) ? await toJpeg(raw, 1200) : null
        if (this.stopped) return null
        failures = 0
        if (!image) {
          this.db.prepare('INSERT INTO no_image VALUES (?, ?) ON CONFLICT DO UPDATE SET at = excluded.at').run(id, Date.now())
          return null
        }
        await mkdir(this.dir, { recursive: true })
        await writeFile(this.imageFile(id), image)
        this.status.found++
        return image
      } catch (err) {
        // Einzelne Aussetzer überspringen. Nach dreien hintereinander ist der Dienst wohl weg, dann beim nächsten Mal.
        if (++failures >= 3) this.status.error = `Bilder laden geht gerade nicht: ${(err as Error).message}`
        return null
      }
    }
    const save = async (dir: string | null, name: string, image: Uint8Array | null) => {
      if (!image || !dir || !this.options().saveImages) return
      const folder = this.folders().find((f) => inside(dir, f))
      if (!folder || blocked.has(folder)) return
      try {
        if (await this.place(join(dir, name), image)) this.status.saved++
      } catch (err) {
        blocked.add(folder)
        const code = (err as NodeJS.ErrnoException).code
        this.status.error = code === 'EROFS' ? `${folder} ist nur zum Lesen eingebunden. Bilder landen deshalb nur in Sonocrate.`
          : code === 'EACCES' || code === 'EPERM' ? `Sonocrate darf in ${folder} nichts speichern. Prüfe die Rechte.` : `In ${folder} ließ sich kein Bild speichern: ${(err as Error).message}`
      }
    }

    for (const a of albums) {
      if (this.stopped) return
      const mine = byAlbum.get(a.id) ?? []
      this.status.done++
      if (!mine.length || !mine.some((s) => s.tagAlbum)) continue
      const dirs = [...new Set(mine.map((s) => dirname(s.path)))]
      const mbid = mine.find((s) => s.mbAlbum)?.mbAlbum as string | undefined
      const artist = a.artist === VARIOUS ? 'Various Artists' : a.artist
      if (this.options().fixCovers && failures < 3) await this.check(a.id, a.name, artist, mbid).then(() => { failures = 0 }, () => { failures++ })
      if (this.stopped) return
      const alone = (d: string) => [...(perDir.get(d) ?? [])].every((id) => id === a.id)
      // Ein Bild in einem Ordner mit mehreren Alben gehört nicht sicher zu diesem.
      if (await hasImage([...dirs, ...dirs.map(withoutDisc)].filter(alone), ALBUM_IMAGE)) continue
      let image: Uint8Array | null = await readFile(this.chosen.has(a.id) ? this.chosen.file(a.id) : this.imageFile(a.id)).catch(() => null)
      const covered = mine.find((s) => s.hasCover)
      if (!image && covered && this.options().saveImages) image = await embedded(covered.path)
      if (!image && !covered) image = await fetchOnce(a.id, () => this.sources.albumImage({
        title: a.name, artist, names: this.namesOf(artist), mbid, missing: true,
      }))
      if (this.stopped) return
      // Nur in Ordner, die allein diesem Album gehören. In einem Sammelordner träfe das Bild auch fremde Songs.
      const homes = [...new Set(dirs.map(withoutDisc))]
      const home = homes.length === 1 && !this.folders().includes(homes[0]!) && [homes[0]!, ...dirs].every(alone) ? homes[0]! : null
      await save(home, 'cover.jpg', image)
    }
    for (const a of artists) {
      if (this.stopped) return
      this.status.done++
      const home = artistDir(a.name, this.pathsOf(a.id), this.folders())
      if (home && (await hasImage([home], ARTIST_IMAGE))) continue
      const albumTag = this.db.prepare('SELECT mbAlbumArtist AS id FROM songs JOIN albums a ON a.id = songs.albumId WHERE a.artistId = ? AND mbAlbumArtist IS NOT NULL LIMIT 1').get(a.id) as { id: string } | undefined
      const image = (await readFile(this.chosen.has(a.id) ? this.chosen.file(a.id) : this.imageFile(a.id)).catch(() => null)) ?? (await fetchOnce(a.id, () => this.sources.artistImage({
        name: a.name, names: this.namesOf(a.name), mbid: this.identityOf(a.id) ?? albumTag?.id ?? (byArtist.get(a.id) ?? []).find((s) => s.mbArtist)?.mbArtist,
      })))
      if (this.stopped) return
      await save(home, 'artist.jpg', image)
    }
  }

  /** Einmal je Album: Passt das Cover zu dem, das MusicBrainz dafür kennt? Nur klare Fälle werden ersetzt, und nur in Sonocrate. */
  private async check(id: string, title: string, artist: string, mbid?: string) {
    if (this.chosen.has(id) || this.db.prepare('SELECT 1 FROM cover_checks WHERE id = ?').get(id)) return
    const shown = await this.original(id)
    if (!shown || !imageType(shown)) return
    const official = await this.sources.albumImage({ title, artist, names: this.namesOf(artist), mbid })
    if (this.stopped) return
    if (official && imageType(official) && (await clearlyDifferent(shown, official).catch(() => false))) {
      const image = await toJpeg(official, 1200)
      if (image && !this.stopped) {
        await this.chosen.set(id, image, 'auto')
        this.status.fixed++
      }
    }
    if (!this.stopped) this.db.prepare('INSERT OR IGNORE INTO cover_checks VALUES (?, ?)').run(id, Date.now())
  }

  /** Legt eine Datei an, überschreibt aber nie eine vorhandene. */
  private async place(target: string, data: Uint8Array): Promise<boolean> {
    await mkdir(this.dir, { recursive: true })
    const temp = join(this.dir, `${randomUUID()}.tmp`)
    await writeFile(temp, data)
    try {
      await copyFile(temp, target, constants.COPYFILE_EXCL)
      return true
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false
      throw err
    } finally {
      await unlink(temp).catch(() => {})
    }
  }

  private pathsOf(artistId: string): string[] {
    return this.db.prepare('SELECT s.path FROM songs s JOIN albums a ON a.id = s.albumId WHERE a.artistId = ? AND s.missing = 0 LIMIT 200').all(artistId).map((r) => r.path as string)
  }
  /** Bild eines Künstlers: erst aus seinem Ordner, sonst das geladene. */
  async artistImage(id: string): Promise<string | null> {
    const artist = this.db.prepare('SELECT name FROM artists WHERE id = ?').get(id) as { name: string } | undefined
    if (!artist) return null
    const home = artistDir(artist.name, this.pathsOf(id), this.folders())
    const own = home && (await readdir(home).catch(() => [])).filter((n) => ARTIST_IMAGE.test(n)).sort()[0]
    return own ? join(home, own) : this.imageFile(id)
  }

  /** Nach einer neuen Zuordnung: Das bisher geladene Bild gehört vielleicht jemand anderem. Eigene Bilder bleiben. */
  async renew(id: string) {
    const how = this.db.prepare('SELECT how FROM chosen_covers WHERE id = ?').get(id)?.how
    if (how === 'hand') return
    if (how) await this.chosen.remove(id)
    await unlink(this.imageFile(id)).catch(() => {})
    this.db.prepare('DELETE FROM no_image WHERE id = ?').run(id)
    const mbid = this.identityOf(id)
    if (!mbid) return this.start()
    const own = await this.artistImage(id)
    if (!this.options().images || !own || own !== this.imageFile(id)) return
    const name = this.db.prepare('SELECT name FROM artists WHERE id = ?').get(id)?.name as string
    const raw = await this.sources.artistImage({ name, names: this.namesOf(name), mbid })
    const image = raw && imageType(raw) ? await toJpeg(raw, 1200) : null
    // Über `chosen`, damit sich die Adresse ändert und kein Gerät das alte Bild weiter zeigt.
    if (image && !this.stopped && this.identityOf(id) === mbid) await this.chosen.set(id, image, 'auto')
  }

  /** Songtext aus dem Netz. Auch „gibt es nicht“ wird für zwei Wochen gemerkt. */
  async lyrics(id: string): Promise<string | null> {
    if (!this.options().lyrics) return null
    const known = this.db.prepare('SELECT text, at FROM online_lyrics WHERE songId = ?').get(id) as { text: string | null; at: number } | undefined
    if (known && (known.text || Date.now() - known.at < 14 * DAY)) return known.text
    let job = this.asking.get(id)
    if (!job) {
      const s = this.db.prepare('SELECT title, artist, tagAlbum, duration FROM songs WHERE id = ?').get(id) as Row
      job = this.sources.lyrics({ title: s.title, artist: s.artist, album: s.tagAlbum ?? undefined, seconds: s.duration }).then((text) => {
        if (!this.stopped) this.db.prepare('INSERT INTO online_lyrics VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET text = excluded.text, at = excluded.at').run(id, text, Date.now())
        return text
      }, () => null).finally(() => this.asking.delete(id))
      this.asking.set(id, job)
    }
    return job
  }
}

async function hasImage(dirs: string[], pattern: RegExp): Promise<boolean> {
  for (const d of new Set(dirs)) if ((await readdir(d).catch(() => [] as string[])).some((n) => pattern.test(n))) return true
  return false
}
async function embedded(path: string): Promise<Uint8Array | null> {
  const { common } = await parseFile(path).catch(() => ({ common: { picture: undefined } }))
  const data = selectCover(common.picture)?.data
  return data && imageType(data) ? toJpeg(data, 1200) : null
}

/** Der Ordner, der so heißt wie der Künstler. Ohne so einen Ordner gibt es keinen sicheren Platz für sein Bild. */
export function artistDir(name: string, paths: string[], folders: string[]): string | null {
  const wanted = squash(name)
  if (!wanted) return null
  for (const path of paths) {
    const root = folders.find((f) => inside(path, f))
    for (let dir = dirname(path); root && dir !== root && inside(dir, root); dir = dirname(dir)) if (squash(basename(dir)) === wanted) return dir
  }
  return null
}
