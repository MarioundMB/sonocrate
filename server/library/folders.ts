import { existsSync } from 'node:fs'
import { opendir, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { UserError } from './users.ts'

export const inside = (path: string, dir: string) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep)
const SYSTEM = ['/proc', '/sys', '/dev', '/run', '/etc']

const explain = (err: NodeJS.ErrnoException) =>
  err.code === 'ENOENT' || err.code === 'ENOTDIR' ? 'Diesen Ordner gibt es hier nicht'
    : err.code === 'EACCES' || err.code === 'EPERM' ? 'Dieser Ordner ist nicht lesbar. Prüfe die Rechte.' : err.message

/** Die Musikordner: einer steht fest in MUSIC_DIR, weitere trägt ein Admin ein. */
export class Folders {
  constructor(private db: DatabaseSync, readonly main: string, private dataDir: string) {}

  list(): string[] {
    const extra = this.db.prepare('SELECT path FROM folders ORDER BY added, path').all().map((r) => r.path as string)
    return [this.main, ...extra.filter((p) => p !== this.main)]
  }

  async add(input: unknown): Promise<void> {
    const path = await this.check(input)
    for (const known of this.list()) {
      const real = await realpath(known).catch(() => known)
      if (real === path) throw new UserError('Dieser Ordner ist schon dabei')
      if (inside(path, real)) throw new UserError(`Dieser Ordner liegt in ${known} und ist damit schon dabei`)
      if (inside(real, path)) throw new UserError(`In diesem Ordner liegt schon ${known}. Songs wären dann doppelt.`)
    }
    this.db.prepare('INSERT OR IGNORE INTO folders VALUES (?, ?)').run(path, Date.now())
  }

  remove(path: unknown): void {
    if (path === this.main) throw new UserError('Dieser Ordner ist mit MUSIC_DIR festgelegt')
    if (!this.db.prepare('DELETE FROM folders WHERE path = ?').run(String(path)).changes) throw new UserError('Diesen Ordner gibt es in der Liste nicht')
  }

  /** Unterordner zum Auswählen. Ohne Pfad geht es im Container bei den eingebundenen Ordnern los. */
  async browse(input: unknown): Promise<{ path: string | null; parent: string | null; folders: string[] }> {
    if (!input) {
      const mounts = await this.mounts()
      if (mounts) return { path: null, parent: null, folders: mounts }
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
      const folders = names.filter((n) => n !== null).sort((a, b) => a.localeCompare(b, 'de', { numeric: true })).slice(0, 2000)
      return { path, parent: path === '/' || (await this.mounts())?.includes(path) ? null : dirname(path), folders }
    } catch (err) {
      throw new UserError(explain(err as NodeJS.ErrnoException))
    }
  }

  private async check(input: unknown): Promise<string> {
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
