import { existsSync } from 'node:fs'
import { opendir, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { transaction } from './db.ts'
import { AUDIO } from './formats.ts'
import { UserError } from './users.ts'

export const inside = (path: string, dir: string) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep)
const UNKNOWN = 'Diesen Ordner gibt es in der Liste nicht'
const SYSTEM = ['/proc', '/sys', '/dev', '/run', '/etc']

/** Inhalt eines Ordners: Unterordner als volle Pfade, dazu die ersten Musikdateien als Wegweiser */
export interface Browse { path: string | null; parent: string | null; folders: string[]; songs: string[]; songCount: number }

const explain = (err: NodeJS.ErrnoException) =>
  err.code === 'ENOENT' || err.code === 'ENOTDIR' ? 'Diesen Ordner gibt es hier nicht'
    : err.code === 'EACCES' || err.code === 'EPERM' ? 'Dieser Ordner ist nicht lesbar. Prüfe die Rechte.' : err.message

/** Die Musikordner. Ein Admin wählt sie in der App aus, MUSIC_DIR liefert höchstens den ersten. */
export class Folders {
  constructor(private db: DatabaseSync, private dataDir: string) {}

  list(): string[] {
    return this.db.prepare('SELECT path FROM folders ORDER BY added, path').all().map((r) => r.path as string)
  }

  /** Übernimmt MUSIC_DIR genau einmal. */
  seed(path: string): void {
    if (!this.db.prepare('INSERT OR IGNORE INTO seeded VALUES (?)').run(path).changes) return
    if (this.list().some((f) => inside(path, f) || inside(f, path))) return
    // Vor allen anderen, denn er war zuerst da.
    this.db.prepare('INSERT INTO folders VALUES (?, 0)').run(path)
  }

  async add(input: unknown): Promise<void> {
    const path = await this.check(input)
    await this.overlap(path)
    this.db.prepare('INSERT OR IGNORE INTO folders VALUES (?, ?)').run(path, Date.now())
  }

  async replace(from: unknown, to: unknown): Promise<void> {
    if (!this.list().includes(String(from))) throw new UserError(UNKNOWN)
    const old = String(from)
    const path = await this.check(to)
    if (path === old) return
    await this.overlap(path, old)
    transaction(this.db, () => {
      this.db.prepare('UPDATE folders SET path = ? WHERE path = ?').run(path, old)
      this.db.prepare('UPDATE inbox SET target = ? WHERE target = ?').run(path, old)
      // Dieselbe Musik unter neuem Pfad: So bleiben die Songs dieselben und müssen nicht neu gelesen werden.
      // Was dort doch nicht liegt, merkt der nächste Durchlauf.
      if (!inside(path, old) && !inside(old, path))
        this.db.prepare('UPDATE OR IGNORE songs SET path = ?1 || substr(path, length(?2) + 1) WHERE substr(path, 1, length(?2) + 1) = ?2 || \'/\'').run(path, old)
    })
  }

  private async overlap(path: string, except?: string): Promise<void> {
    const inbox = this.db.prepare('SELECT path FROM inbox').get()?.path as string | undefined
    if (inbox && (inside(path, inbox) || inside(inbox, path))) throw new UserError(`Musikordner und Download-Ordner (${inbox}) dürfen nicht ineinander liegen`)
    for (const known of this.list()) {
      if (known === except) continue
      const real = await realpath(known).catch(() => known)
      if (real === path) throw new UserError('Dieser Ordner ist schon dabei')
      if (inside(path, real)) throw new UserError(`Dieser Ordner liegt in ${known} und ist damit schon dabei`)
      if (inside(real, path)) throw new UserError(`In diesem Ordner liegt schon ${known}. Songs wären dann doppelt.`)
    }
  }

  remove(path: unknown): void {
    if (!this.db.prepare('DELETE FROM folders WHERE path = ?').run(String(path)).changes) throw new UserError(UNKNOWN)
  }

  /** Unterordner zum Auswählen. Ohne Pfad geht es im Container bei den eingebundenen Ordnern los. */
  async browse(input: unknown): Promise<Browse> {
    if (!input) {
      const mounts = await this.mounts()
      if (mounts) return { path: null, parent: null, folders: mounts, songs: [], songCount: 0 }
    }
    const path = resolve(typeof input === 'string' && isAbsolute(input) ? input : '/')
    try {
      const entries = await readdir(path, { withFileTypes: true })
      const names = await Promise.all(entries.map(async (e) => {
        if (e.name.startsWith('.') || e.name === '@eaDir') return null
        const full = join(path, e.name)
        const dir = e.isDirectory() || (e.isSymbolicLink() && (await stat(full).then((s) => s.isDirectory(), () => false)))
        return dir && !SYSTEM.includes(full) ? full : null
      }))
      const songs = entries.filter((e) => !e.isDirectory() && !e.name.startsWith('.') && extname(e.name).slice(1).toLowerCase() in AUDIO)
        .map((e) => e.name).sort((a, b) => a.localeCompare(b, 'de', { numeric: true }))
      const folders = names.filter((n) => n !== null).sort((a, b) => a.localeCompare(b, 'de', { numeric: true })).slice(0, 2000)
      return { path, parent: path === '/' || (await this.mounts())?.includes(path) ? null : dirname(path), folders, songs: songs.slice(0, 30), songCount: songs.length }
    } catch (err) {
      throw new UserError(explain(err as NodeJS.ErrnoException))
    }
  }

  async check(input: unknown): Promise<string> {
    if (typeof input !== 'string' || !isAbsolute(input.trim())) throw new UserError('Gib einen vollständigen Pfad an, der mit / beginnt')
    let path: string
    try {
      path = await realpath(resolve(input.trim()))
      await (await opendir(path)).close()
    } catch (err) {
      throw new UserError(explain(err as NodeJS.ErrnoException))
    }
    const data = await realpath(this.dataDir).catch(() => resolve(this.dataDir))
    if (path === '/' || SYSTEM.some((s) => inside(path, s)) || inside(path, data)) throw new UserError('Das ist ein Systemordner. Wähle einen Ordner mit Musik.')
    return path
  }

  /** Von außen eingebundene Ordner. `null` außerhalb eines Containers. */
  private async mounts(): Promise<string[] | null> {
    if (!existsSync('/.dockerenv') && !existsSync('/run/.containerenv')) return null
    const text = await readFile('/proc/self/mountinfo', 'utf8').catch(() => '')
    const data = await realpath(this.dataDir).catch(() => resolve(this.dataDir))
    const found: string[] = []
    for (const line of text.split('\n')) {
      // Leerzeichen und Ähnliches stehen dort oktal, etwa \040
      const path = line.split(' ')[4]?.replace(/\\([0-7]{3})/g, (_, n) => String.fromCharCode(parseInt(n, 8)))
      if (!path || path === '/' || SYSTEM.some((s) => inside(path, s)) || inside(path, data)) continue
      if (await stat(path).then((s) => s.isDirectory(), () => false)) found.push(path)
    }
    return [...new Set(found)].sort()
  }
}
