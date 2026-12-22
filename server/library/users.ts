import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import type { Session } from '../session.ts'
import { SourceError, type User } from '../source.ts'
import { transaction, type Row } from './db.ts'

const derive = promisify(scrypt) as (p: string, salt: Buffer, len: number) => Promise<Buffer>
export const MIN_PASSWORD = 8

export class UserError extends Error {}

export class Users {
  constructor(private db: DatabaseSync) {}

  needsAdmin = () => !this.db.prepare('SELECT 1 FROM users WHERE isAdmin = 1').get()
  list = () =>
    (this.db.prepare('SELECT username, isAdmin, created, email FROM users ORDER BY username').all() as Row[])
      .map((u) => ({ username: u.username as string, isAdmin: !!u.isAdmin, created: u.created as number, email: u.email as string | null }))

  private row = (username: string) => this.db.prepare('SELECT * FROM users WHERE username = ?').get(username) as Row | undefined

  private async secret(password: string) {
    if (password.length < MIN_PASSWORD) throw new UserError(`Das Passwort braucht mindestens ${MIN_PASSWORD} Zeichen`)
    const salt = randomBytes(16)
    return { salt: salt.toString('hex'), hash: (await derive(password, salt, 32)).toString('hex'), tokenKey: randomBytes(24).toString('hex') }
  }

  /**
   * `first` legt den ersten Admin an und schlägt fehl, sobald es schon jemanden gibt.
   * `claim` läuft in derselben Transaktion. Wirft es, entsteht kein Konto.
   */
  async create(username: string, password: string, isAdmin: boolean, first = false, more: { email?: string | null; claim?: (name: string) => void } = {}): Promise<User> {
    const name = username.trim()
    if (!/^[\p{L}\p{N}._@ -]{1,40}$/u.test(name)) throw new UserError('Der Name darf Buchstaben, Zahlen, Leerzeichen und . _ @ - enthalten')
    const email = more.email?.trim() || null
    if (email && (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new UserError('Das ist keine gültige E-Mail-Adresse')
    const s = await this.secret(password)
    transaction(this.db, () => {
      if (first && !this.needsAdmin()) throw new UserError('Die Einrichtung ist schon abgeschlossen')
      // Anmelden geht mit beidem, deshalb darf auch kein Name wie die Adresse eines anderen lauten.
      const taken = this.db.prepare('SELECT 1 FROM users WHERE username = ?1 OR email = ?1')
      if (taken.get(name)) throw new UserError('Diesen Namen gibt es schon')
      if (email && taken.get(email)) throw new UserError('Mit dieser E-Mail-Adresse gibt es schon ein Konto')
      this.db.prepare('INSERT INTO users (username, isAdmin, salt, hash, tokenKey, created, email) VALUES (?, ?, ?, ?, ?, ?, ?)').run(name, isAdmin ? 1 : 0, s.salt, s.hash, s.tokenKey, Date.now(), email)
      more.claim?.(name)
    })
    return { username: name, isAdmin }
  }

  async verify(username: string, password: string): Promise<Row> {
    const user = this.row(username) ?? (username.includes('@') ? (this.db.prepare('SELECT * FROM users WHERE email = ?').get(username) as Row | undefined) : undefined)
    // Auch bei unbekannten Namen rechnen, damit die Dauer nichts verrät.
    const hash = await derive(password, Buffer.from(user?.salt ?? '00'.repeat(16), 'hex'), 32)
    if (!user || !timingSafeEqual(hash, Buffer.from(user.hash, 'hex'))) throw new SourceError('Benutzername oder Passwort stimmt nicht', 40)
    return user
  }

  async login(username: string, password: string): Promise<{ session: Session; user: User }> {
    const u = await this.verify(username, password)
    return {
      session: { username: u.username, salt: '', token: u.tokenKey, issuedAt: Date.now() },
      user: { username: u.username, isAdmin: !!u.isAdmin },
    }
  }

  check(session: Session): User {
    const u = this.row(session.username)
    if (!u || u.tokenKey !== session.token) throw new SourceError('Nicht angemeldet', 40)
    return { username: u.username, isAdmin: !!u.isAdmin }
  }

  /** Meldet dabei alle Geräte dieses Nutzers ab. */
  async setPassword(username: string, password: string) {
    const s = await this.secret(password)
    const r = this.db.prepare('UPDATE users SET salt = ?, hash = ?, tokenKey = ? WHERE username = ?').run(s.salt, s.hash, s.tokenKey, username)
    if (!r.changes) throw new UserError('Diesen Nutzer gibt es nicht')
  }

  private keepAdmin(username: string) {
    const other = this.db.prepare('SELECT 1 FROM users WHERE isAdmin = 1 AND username <> ?').get(username)
    if (!other) throw new UserError('Es muss mindestens einen Admin geben')
  }
  setAdmin(username: string, isAdmin: boolean) {
    if (!isAdmin) this.keepAdmin(username)
    this.db.prepare('UPDATE users SET isAdmin = ? WHERE username = ?').run(isAdmin ? 1 : 0, username)
  }
  remove(username: string) {
    this.keepAdmin(username)
    this.db.prepare('DELETE FROM users WHERE username = ?').run(username)
  }
}
