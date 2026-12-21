import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Kind, LookupItem } from './lidarr.ts'

export type Decision = 'pending' | 'approved' | 'declined' | 'failed'

export interface RequestRow {
  id: number
  kind: Kind
  foreignId: string
  title: string
  artist: string
  year: number | null
  cover: string | null
  username: string
  decision: Decision
  error: string | null
  createdAt: number
}

export class Store {
  private db: DatabaseSync

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true })
    // Bis Dezember 2026 hieß das Projekt Plattenkiste.
    for (const end of ['', '-wal', '-shm']) {
      const [old, now] = [join(dataDir, `plattenkiste.db${end}`), join(dataDir, `sonocrate.db${end}`)]
      if (existsSync(old) && !existsSync(now)) renameSync(old, now)
    }
    this.db = new DatabaseSync(join(dataDir, 'sonocrate.db'))
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        foreignId TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        year INTEGER,
        cover TEXT,
        username TEXT NOT NULL,
        decision TEXT NOT NULL,
        error TEXT,
        createdAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      -- Antworten von MusicBrainz
      CREATE TABLE IF NOT EXISTS discover (path TEXT PRIMARY KEY, json TEXT NOT NULL, at INTEGER NOT NULL);
    `)
    this.db.prepare('DELETE FROM discover WHERE at < ?').run(Date.now() - 90 * 86_400_000)
  }

  list(): RequestRow[] {
    return this.db.prepare('SELECT * FROM requests ORDER BY createdAt DESC, id DESC').all() as unknown as RequestRow[]
  }
  get(id: number): RequestRow | undefined {
    return this.db.prepare('SELECT * FROM requests WHERE id = ?').get(id) as unknown as RequestRow | undefined
  }
  byForeignId(foreignId: string): RequestRow | undefined {
    return this.db.prepare('SELECT * FROM requests WHERE foreignId = ?').get(foreignId) as unknown as RequestRow | undefined
  }
  countPending(username: string): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS n FROM requests WHERE username = ? AND decision = 'pending'")
      .get(username) as { n: number }
    return row.n
  }
  add(item: LookupItem, username: string): RequestRow {
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO requests (kind, foreignId, title, artist, year, cover, username, decision, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(item.kind, item.foreignId, item.title, item.artist, item.year ?? null, item.cover ?? null, username, Date.now())
    return this.get(Number(lastInsertRowid))!
  }
  decide(id: number, decision: Decision, error: string | null = null): RequestRow {
    this.db.prepare('UPDATE requests SET decision = ?, error = ? WHERE id = ?').run(decision, error, id)
    return this.get(id)!
  }
  remove(id: number): void {
    this.db.prepare('DELETE FROM requests WHERE id = ?').run(id)
  }
  cached(path: string): { data: unknown; at: number } | null {
    const row = this.db.prepare('SELECT json, at FROM discover WHERE path = ?').get(path) as { json: string; at: number } | undefined
    return row ? { data: JSON.parse(row.json), at: row.at } : null
  }
  cache(path: string, data: unknown): void {
    this.db.prepare('INSERT INTO discover VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET json = excluded.json, at = excluded.at').run(path, JSON.stringify(data), Date.now())
  }
  setting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    return row?.value ?? null
  }
  setSetting(key: string, value: string): void {
    this.db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').run(key, value)
  }
  close(): void {
    this.db.close()
  }
}
