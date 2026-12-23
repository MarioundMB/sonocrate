import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import { Jellyfin, JellyfinError, type JellyfinLogin, type JellyfinUser } from '../jellyfin.ts'
import type { Chosen } from './chosen.ts'
import { makeId, type Row } from './db.ts'
import { toJpeg } from './images.ts'
import { UserError } from './users.ts'

interface Secrets { hide: (text: string) => string; show: (text: string) => string | null }
const LOST = 'Jellyfin hat die Verbindung beendet. Verbinde dich neu.'

/**
 * Anzeigename und Profilbild. Ist ein Jellyfin-Konto verbunden, gleicht sich beides ab: Was hier geändert wird,
 * geht zu Jellyfin (nur das Bild), und was dort neu ist, kommt her. Das Bild liegt wie jedes andere in `chosen`.
 */
export class Profiles {
  private jobs = new Map<string, Promise<unknown>>()
  private looked = new Map<string, number>()
  private codes = new Map<string, { secret: string; url: string; until: number }>()

  constructor(private db: DatabaseSync, private chosen: Chosen, private secrets: Secrets, private address: () => string | null) {}

  private key = (username: string) => makeId('us', username.toLowerCase())
  private client = (url: string, username: string) => new Jellyfin(url, `sonocrate-${createHash('sha1').update(username.toLowerCase()).digest('hex').slice(0, 16)}`)
  private link = (username: string) => this.db.prepare('SELECT * FROM jellyfin_links WHERE username = ?').get(username) as Row | undefined

  of(username: string): { name: string | null; picture: string | null } {
    const id = this.key(username)
    return { name: (this.db.prepare('SELECT name FROM users WHERE username = ?').get(username)?.name as string | null) ?? null, picture: this.chosen.has(id) ? this.chosen.coverId(id) : null }
  }
  setName(username: string, name: string) {
    const clean = name.trim().replace(/\s+/g, ' ')
    if (clean.length > 40 || /\p{Cc}/u.test(clean)) throw new UserError('Der Name darf höchstens 40 Zeichen haben')
    this.db.prepare('UPDATE users SET name = ? WHERE username = ?').run(clean || null, username)
    this.chosen.onChange()
  }
  /** Alles zu einem Nutzer läuft nacheinander, sonst überholen sich Holen und Schicken. */
  private queue<T>(username: string, fn: () => Promise<T>): Promise<T> {
    const id = username.toLowerCase()
    const job = (this.jobs.get(id) ?? Promise.resolve()).catch(() => {}).then(fn)
    const tail = job.catch(() => {}).finally(() => { if (this.jobs.get(id) === tail) this.jobs.delete(id) })
    this.jobs.set(id, tail)
    return job
  }

  /** `null` entfernt das Bild. Klappt der Weg zu Jellyfin gerade nicht, holt ihn der nächste Abgleich nach. */
  async setPicture(username: string, jpeg: Uint8Array | null): Promise<void> {
    await this.queue(username, async () => {
      const id = this.key(username)
      await (jpeg ? this.chosen.set(id, jpeg, 'hand') : this.chosen.remove(id))
      this.db.prepare('UPDATE jellyfin_links SET pending = 1 WHERE username = ?').run(username)
    })
    // Antwortet Jellyfin nicht, soll hier niemand darauf warten.
    let limit: ReturnType<typeof setTimeout> | undefined
    await Promise.race([this.queue(username, () => this.exchange(username)).catch(() => {}), new Promise<void>((ok) => { limit = setTimeout(ok, 4000) })])
    clearTimeout(limit)
  }
  /** Vor dem Löschen eines Nutzers. In Jellyfin ändert sich dabei nichts. */
  async forget(username: string) {
    await this.unlink(username)
    if (this.chosen.has(this.key(username))) await this.chosen.remove(this.key(username))
  }

  // --- Jellyfin -----------------------------------------------------------------

  account(username: string): { name: string; error: string | null; pending: boolean; lost: boolean } | null {
    const l = this.link(username)
    return l ? { name: l.name, error: l.error, pending: !!l.pending, lost: l.error === LOST } : null
  }
  private needUrl() {
    const url = this.address()
    if (!url) throw new UserError('Jellyfin ist noch nicht eingerichtet. Das macht ein Admin unter „Server und Nutzer“.')
    return url
  }
  async login(username: string, name: string, password: string) {
    const url = this.needUrl()
    await this.connect(username, url, await this.client(url, username).login(name, password))
  }
  async quickStart(username: string): Promise<{ code: string }> {
    const url = this.needUrl()
    const { code, secret } = await this.client(url, username).quickStart()
    this.codes.set(username.toLowerCase(), { secret, url, until: Date.now() + 10 * 60_000 })
    return { code }
  }
  async quickFinish(username: string): Promise<boolean> {
    const id = username.toLowerCase()
    const open = this.codes.get(id)
    if (!open || open.until < Date.now() || open.url !== this.address()) throw new JellyfinError('Der Code ist abgelaufen. Hol dir einen neuen.', 410)
    const login = await this.client(open.url, username).quickFinish(open.secret)
    // Zwei Fragen können sich überschneiden, verbunden wird nur einmal.
    if (!login || this.codes.get(id) !== open) return !!login
    this.codes.delete(id)
    await this.connect(username, open.url, login)
    return true
  }
  /** Beim Verbinden gelten Name und Bild aus Jellyfin. Fehlt dort ein Bild, bekommt Jellyfin das von hier. */
  private connect(username: string, url: string, { token, user }: JellyfinLogin) {
    return this.queue(username, async () => {
      const old = this.link(username)
      this.db.prepare('INSERT INTO jellyfin_links (username, url, userId, name, token, tag, pending, error) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL) ON CONFLICT DO UPDATE SET url = excluded.url, userId = excluded.userId, name = excluded.name, token = excluded.token, tag = NULL, pending = excluded.pending, error = NULL')
        .run(username, url, user.id, user.name, this.secrets.hide(token), !user.tag && this.chosen.has(this.key(username)) ? 1 : 0)
      const before = old && this.secrets.show(old.token)
      if (before && before !== token) void this.client(old.url, username).logout(before)
      this.db.prepare('UPDATE users SET name = ? WHERE username = ?').run(user.name.slice(0, 40), username)
      this.chosen.onChange()
      await this.exchange(username)
    })
  }
  unlink(username: string): Promise<void> {
    return this.queue(username, async () => {
      const l = this.link(username)
      if (!l) return
      this.db.prepare('DELETE FROM jellyfin_links WHERE username = ?').run(username)
      const token = this.secrets.show(l.token)
      if (token) await this.client(l.url, username).logout(token)
    })
  }
  /** Die Adresse gilt nicht mehr, also auch keine Verbindung dorthin. */
  async unlinkAll() {
    await Promise.all((this.db.prepare('SELECT username FROM jellyfin_links').all() as Row[]).map((l) => this.unlink(l.username)))
  }

  /** Öffnet jemand die App, ist sein Bild höchstens eine Minute alt. */
  look(username: string) {
    const id = username.toLowerCase()
    if (Date.now() - (this.looked.get(id) ?? 0) < 60_000 || !this.link(username)) return
    this.looked.set(id, Date.now())
    void this.queue(username, () => this.exchange(username)).catch(() => {})
  }
  async syncAll() {
    for (const l of this.db.prepare('SELECT username FROM jellyfin_links').all() as Row[]) await this.queue(l.username, () => this.exchange(l.username)).catch(() => {})
  }

  private async exchange(username: string): Promise<void> {
    const l = this.link(username)
    if (!l || l.error === LOST) return
    const note = (error: string | null) => this.db.prepare('UPDATE jellyfin_links SET error = ? WHERE username = ?').run(error, username)
    const token = this.secrets.show(l.token)
    if (!token) return void note(LOST)
    let seen: string | null = l.tag
    try {
      const jellyfin = this.client(l.url, username)
      const id = this.key(username)
      let now: JellyfinUser = await jellyfin.me(token)
      seen = now.tag
      if (l.pending) {
        const jpeg = this.chosen.has(id) ? await readFile(this.chosen.file(id)) : null
        if (jpeg || now.tag) await jellyfin.setPicture(l.userId, token, jpeg)
        now = await jellyfin.me(token)
      } else if (now.tag !== l.tag) {
        const image = now.tag ? await jellyfin.picture(l.userId, token) : null
        const jpeg = image && (await toJpeg(image, 640))
        if (image && !jpeg) throw new JellyfinError('Das Bild in Jellyfin lässt sich nicht lesen')
        if (jpeg) await this.chosen.set(id, jpeg, 'hand')
        else if (l.tag && this.chosen.has(id)) await this.chosen.remove(id)
      }
      // Umbenannt in Jellyfin: Das gilt auch hier, solange niemand hier einen anderen Namen eingetragen hat.
      if (now.name !== l.name && this.of(username).name === l.name) {
        this.db.prepare('UPDATE users SET name = ? WHERE username = ?').run(now.name.slice(0, 40), username)
        this.chosen.onChange()
      }
      this.db.prepare('UPDATE jellyfin_links SET tag = ?, name = ?, pending = 0, error = NULL WHERE username = ?').run(now.tag, now.name, username)
    } catch (err) {
      if (!(err instanceof JellyfinError)) throw err
      note(err.status === 401 ? LOST : err.message)
      // Ein Verbot bleibt eins. Es bei jedem Abgleich neu zu versuchen, bringt nichts, und das Bild von hier soll bleiben.
      if (err.status === 403) this.db.prepare('UPDATE jellyfin_links SET pending = 0, tag = ? WHERE username = ?').run(seen, username)
    }
  }
}
