import { createHash, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Row } from './db.ts'
import { UserError } from './users.ts'

const DAY = 86_400_000
/** So lange gilt eine Einladung. */
export const INVITE_DAYS = 7
const MAX_OPEN = 50
const GONE = 'Diese Einladung gilt nicht mehr. Lass dir eine neue schicken.'
/** In der Datenbank steht nur der Abdruck. Wer sie liest, kann damit niemanden einladen. */
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex')

export interface Invite { id: string; note: string | null; createdBy: string; created: number; expires: number }

/** Einladungen: Jede gilt einmal und nur, solange der Admin dahinter noch Admin ist. */
export class Invites {
  constructor(private db: DatabaseSync) {}

  private open = (tail: string, ...args: (string | number)[]) => this.db.prepare(`SELECT i.* FROM invites i JOIN users u ON u.username = i.createdBy AND u.isAdmin = 1
    WHERE i.usedAt IS NULL AND i.expires > ? ${tail}`).all(Date.now(), ...args) as Row[]
  private show = (r: Row): Invite => ({ id: r.id, note: r.note, createdBy: r.createdBy, created: r.created, expires: r.expires })

  list = () => this.open('ORDER BY i.created DESC').map(this.show)

  /** Das Token gibt es nur dieses eine Mal. */
  create(createdBy: string, note: string | null): Invite & { token: string } {
    this.db.prepare('DELETE FROM invites WHERE expires < ?').run(Date.now() - 30 * DAY)
    if (this.list().length >= MAX_OPEN) throw new UserError('Es sind schon zu viele Einladungen offen')
    const token = randomBytes(24).toString('base64url')
    const id = randomBytes(8).toString('hex')
    const now = Date.now()
    this.db.prepare('INSERT INTO invites (id, hash, note, createdBy, created, expires) VALUES (?, ?, ?, ?, ?, ?)').run(id, hashOf(token), note, createdBy, now, now + INVITE_DAYS * DAY)
    return { id, note, createdBy, created: now, expires: now + INVITE_DAYS * DAY, token }
  }
  remove(id: string): void {
    this.db.prepare('DELETE FROM invites WHERE id = ? AND usedAt IS NULL').run(id)
  }
  check(token: string): Invite {
    const [row] = this.open('AND i.hash = ?', hashOf(token))
    if (!row) throw new UserError(GONE)
    return this.show(row)
  }
  /** Muss in derselben Transaktion laufen wie das Anlegen des Kontos. Sonst könnten zwei gleichzeitig dieselbe Einladung nutzen. */
  use(token: string, username: string): void {
    this.check(token)
    this.db.prepare('UPDATE invites SET usedAt = ?, usedBy = ? WHERE hash = ?').run(Date.now(), username, hashOf(token))
  }
}
