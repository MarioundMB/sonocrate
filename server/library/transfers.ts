import type { DatabaseSync } from 'node:sqlite'
import { SourceError } from '../source.ts'
import type { ListedPlaylist } from '../playlist-file.ts'
import { loose, norm, transaction, type Row } from './db.ts'
import type { Library } from './library.ts'

export interface FoundAlbum { id: string; title: string; artist: string; /** Steht nur bei Deezer, Lidarr kann es nicht laden. Die ID beginnt dann mit „dz-“. */ only?: boolean }
export type FindAlbum = (q: { title: string; artists: string[]; album?: string; albumArtists: string[] }) => Promise<FoundAlbum | null>
export interface TransferAlbum { id: string; title: string; artist: string; songs: number }
export interface Transfer {
  id: string; name: string; total: number; found: number
  /** So viele Songs warten noch darauf, dass ihr Album herausgesucht wird */
  searching: number
  albums: TransferAlbum[]
  /** `deezer`: Dort gibt es das Album, nur Lidarr kann es nicht laden */
  unknown: { title: string; artist: string; deezer?: string }[]
  /** Fehlende Alben von allein anfragen */
  auto: boolean
}

/** So lange gilt „nicht gefunden“. Neue Songs stehen bei MusicBrainz oft erst nach Wochen. */
const RETRY = 15 * 86_400_000

/** Ohne „(Remastered 2011)“, „- Radio Edit“ und „feat. X“ */
export const plainTitle = (s: string) =>
  loose(s.replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+[^-]*(remaster|version|edit|mix|live|mono|stereo|acoustic|akustik)[^-]*$/i, '').replace(/\s+(feat|ft)\.?\s.*$/i, '')) || loose(s)
/** Eine Akustikfassung ist eine eigene Aufnahme, egal ob „- Acoustic“ oder „(Acoustic)“ dahinter steht. */
export const sameVersion = (a: string, b: string) => /acoustic|akustik/i.test(a) === /acoustic|akustik/i.test(b)
/** „A, B“ kann zwei Künstler meinen oder einer sein wie „Tyler, The Creator“. Deshalb gelten beide Lesarten. */
export const artistNames = (s = '') => [...new Set([s, ...s.split(/;|\s+(?:feat|ft)\.?\s+/i), ...s.split(/[;,&]|\s+(?:feat|ft)\.?\s+/i)].map((x) => x.trim()).filter(Boolean))]

/**
 * Playlists von anderen Diensten. Vorhandene Songs kommen sofort in die Playlist,
 * fehlende merkt sie sich samt Platz und setzt sie ein, sobald sie auf dem Server liegen.
 */
export class Transfers {
  private running = false
  private stopped = false

  constructor(private db: DatabaseSync, private library: Library, private findAlbum: FindAlbum | null, private wanted: () => boolean) {}

  create(owner: string, lists: ListedPlaylist[]): string[] {
    const index = this.index()
    const all = this.library.names.all.bind(this.library.names)
    const ids = lists.map(({ name, songs }) => {
      const hits = songs.map((s) => match(index, s, all))
      const id = this.library.createPlaylist(owner, name, hits.filter((x) => x !== null))
      transaction(this.db, () => {
        const add = this.db.prepare('INSERT INTO transfer_songs (playlistId, ord, songId, title, artist, album, albumArtist, seconds) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        songs.forEach((s, i) => add.run(id, i, hits[i]!, s.title, s.artist, s.album ?? null, s.albumArtist ?? null, s.seconds ?? null))
      })
      return id
    })
    this.search()
    return ids
  }

  /** Nach jedem Einlesen: Ist etwas angekommen, worauf eine Playlist wartet? */
  arrive() {
    const open = this.db.prepare('SELECT rowid, * FROM transfer_songs WHERE songId IS NULL ORDER BY playlistId, ord').all() as Row[]
    if (!open.length) return
    const index = this.index()
    transaction(this.db, () => {
      for (const row of open) {
        const songId = match(index, { title: row.title, artist: row.artist, album: row.album ?? undefined, seconds: row.seconds ?? undefined }, (n) => this.library.names.all(n))
        if (!songId) continue
        this.db.prepare('UPDATE transfer_songs SET songId = ? WHERE rowid = ?').run(songId, row.rowid)
        // Hinter den nächsten Vorgänger, der noch in der Playlist steht. So bleibt die Reihenfolge, auch wenn jemand umgeräumt hat.
        const list = this.library.playlistSongIds(row.playlistId)
        const before = this.db.prepare('SELECT songId FROM transfer_songs WHERE playlistId = ? AND ord < ? AND songId IS NOT NULL ORDER BY ord DESC').all(row.playlistId, row.ord) as Row[]
        const at = before.map((b) => list.lastIndexOf(b.songId)).find((i) => i >= 0) ?? -1
        list.splice(at + 1, 0, songId)
        this.library.writeSongs(row.playlistId, list)
      }
    })
  }

  /** Sucht im Hintergrund zu jedem fehlenden Song das Album. */
  search() {
    if (this.running || !this.findAlbum || !this.wanted()) return
    this.running = true
    void this.work().catch(() => {}).finally(() => { this.running = false })
  }
  /** Es gibt eine neue Quelle: Alles, was bisher unbekannt war, noch einmal suchen */
  retry() {
    this.db.prepare('UPDATE transfer_songs SET searched = 0 WHERE songId IS NULL AND mbAlbum IS NULL').run()
    this.search()
  }
  /** Auf Knopfdruck: noch einmal nach allem suchen, was in dieser Playlist unbekannt ist */
  again(user: string, id: string) {
    this.get(user, id) // wirft, wenn sie jemand anderem gehört
    this.db.prepare('UPDATE transfer_songs SET searched = 0 WHERE playlistId = ? AND songId IS NULL AND mbAlbum IS NULL').run(id)
    this.search()
  }
  stop() { this.stopped = true }

  private async work() {
    let failures = 0
    const names = (s: string) => [...new Set(artistNames(s).flatMap((n) => this.library.names.all(n)))]
    while (!this.stopped && failures < 3 && this.wanted()) {
      const row = this.db.prepare('SELECT rowid, * FROM transfer_songs WHERE songId IS NULL AND (searched = 0 OR (mbAlbum IS NULL AND searched < ?)) ORDER BY rowid LIMIT 1').get(Date.now() - RETRY) as Row | undefined
      if (!row) return
      try {
        const album = await this.findAlbum!({ title: row.title, artists: names(row.artist), album: row.album ?? undefined, albumArtists: names(row.albumArtist ?? row.artist) })
        if (this.stopped) return
        failures = 0
        this.db.prepare('UPDATE transfer_songs SET searched = ?, mbAlbum = ?, deezer = ?, foundTitle = ?, foundArtist = ? WHERE rowid = ?').run(Date.now(), album && !album.only ? album.id : null, album?.only ? album.id : null, album?.title ?? null, album?.artist ?? null, row.rowid)
      } catch {
        // Der Dienst hakt gerade. Beim nächsten Einlesen geht es an dieser Stelle weiter.
        failures++
      }
    }
  }

  get(user: string, id: string): Transfer {
    const list = this.db.prepare('SELECT id, name FROM playlists WHERE id = ? AND owner = ?').get(id, user) as Row | undefined
    const rows = this.db.prepare('SELECT * FROM transfer_songs WHERE playlistId = ? ORDER BY ord').all(id) as Row[]
    if (!list || !rows.length) throw new SourceError('Übertragung nicht gefunden', 70)
    const albums = new Map<string, TransferAlbum>()
    for (const r of rows) if (!r.songId && r.mbAlbum) {
      const a = albums.get(r.mbAlbum) ?? { id: r.mbAlbum, title: r.foundTitle, artist: r.foundArtist, songs: 0 }
      a.songs++
      albums.set(r.mbAlbum, a)
    }
    const open = rows.filter((r) => !r.songId)
    const waits = (r: Row) => !r.searched || (!r.mbAlbum && r.searched < Date.now() - RETRY)
    return {
      auto: !!this.db.prepare('SELECT 1 FROM transfer_auto WHERE playlistId = ?').get(id),
      id, name: list.name, total: rows.length, found: rows.length - open.length,
      searching: open.filter(waits).length,
      albums: [...albums.values()].sort((a, b) => b.songs - a.songs || a.artist.localeCompare(b.artist)),
      unknown: open.filter((r) => !waits(r) && !r.mbAlbum).map((r) => ({ title: r.title, artist: r.artist, ...(r.deezer && { deezer: r.deezer }) })),
    }
  }
  setAuto(user: string, id: string, on: boolean) {
    this.get(user, id) // wirft, wenn sie jemand anderem gehört
    this.db.prepare(on ? 'INSERT OR IGNORE INTO transfer_auto VALUES (?)' : 'DELETE FROM transfer_auto WHERE playlistId = ?').run(id)
  }
  autos = () => this.db.prepare('SELECT t.playlistId AS id, p.owner FROM transfer_auto t JOIN playlists p ON p.id = t.playlistId').all() as { id: string; owner: string }[]
  list(user: string): { id: string; name: string; total: number; found: number }[] {
    return this.db.prepare(`SELECT p.id, p.name, count(*) AS total, count(t.songId) AS found FROM transfer_songs t JOIN playlists p ON p.id = t.playlistId
      WHERE p.owner = ? GROUP BY p.id ORDER BY p.changed DESC`).all(user) as any
  }

  private index() {
    const index = new Map<string, Row[]>()
    for (const s of this.db.prepare('SELECT id, title, artist, mainArtist, album, duration FROM songs WHERE missing = 0').all() as Row[]) {
      const k = plainTitle(s.title)
      index.set(k, [...(index.get(k) ?? []), s])
    }
    return index
  }
}

function match(index: Map<string, Row[]>, s: { title: string; artist: string; album?: string; seconds?: number }, all: (name: string) => string[]): string | null {
  const names = new Set(artistNames(s.artist).flatMap(all).map(loose))
  const hits = (index.get(plainTitle(s.title)) ?? []).filter((x) => sameVersion(x.title, s.title) && [x.mainArtist, ...artistNames(x.artist)].some((n) => names.has(loose(n))))
  // Gleicher Titel, aber deutlich andere Länge ist meist eine andere Aufnahme.
  const near = s.seconds ? hits.filter((x) => Math.abs(x.duration - s.seconds!) <= 12) : hits
  const score = (x: Row) => (norm(x.title) === norm(s.title) ? 2 : 0) + (s.album && norm(x.album ?? '') === norm(s.album) ? 1 : 0)
  return near.sort((a, b) => score(b) - score(a))[0]?.id ?? null
}
