import type { Navidrome } from '../navidrome.ts'
import type { Session } from '../session.ts'
import { norm, transaction, type Row } from './db.ts'
import type { Library } from './library.ts'

export interface ImportResult { playlists: number; skipped: number; stars: number; plays: number; missing: string[] }

const key = (...parts: (string | undefined)[]) => parts.map((p) => norm(p ?? '')).join('\u0000')
const PAGE = 500

/**
 * Übernimmt Playlists, Favoriten und Hörzähler eines Navidrome-Nutzers.
 * Mehrfach ausführen schadet nicht: Vorhandene Playlists bleiben, Zähler steigen nie doppelt.
 */
export async function importNavidrome(library: Library, user: string, nd: Navidrome, session: Session): Promise<ImportResult> {
  const { db } = library
  const exact = new Map<string, Row>()
  const loose = new Map<string, Row[]>()
  for (const s of db.prepare('SELECT id, title, artist, album, duration FROM songs WHERE missing = 0').all() as Row[]) {
    exact.set(key(s.artist, s.album, s.title), s)
    const k = key(s.artist, s.title)
    loose.set(k, [...(loose.get(k) ?? []), s])
  }
  const missing = new Set<string>()
  const find = (s: any): string | null => {
    const hit = exact.get(key(s.artist, s.album, s.title)) ??
      loose.get(key(s.artist, s.title))?.find((x) => Math.abs(x.duration - (s.duration ?? 0)) <= 3)
    if (!hit) missing.add(`${s.artist} – ${s.title}`)
    return hit?.id ?? null
  }
  const time = (s: unknown) => (typeof s === 'string' && Date.parse(s)) || Date.now()

  // Erst alles holen, dann in einem Rutsch schreiben.
  const lists = (await nd.call<any>('getPlaylists', session)).playlists?.playlist ?? []
  const full = []
  for (const l of lists) if (l.owner === session.username) full.push((await nd.call<any>('getPlaylist', session, { id: l.id })).playlist)
  const starred = (await nd.call<any>('getStarred2', session)).starred2 ?? {}
  const played: any[] = []
  for (let offset = 0; ; offset += PAGE) {
    const page = (await nd.call<any>('search3', session, { query: '', artistCount: '0', albumCount: '0', songCount: String(PAGE), songOffset: String(offset) })).searchResult3?.song ?? []
    played.push(...page.filter((s: any) => s.playCount > 0))
    if (page.length < PAGE) break
  }

  const result: ImportResult = { playlists: 0, skipped: 0, stars: 0, plays: 0, missing: [] }
  const mine = new Set((db.prepare('SELECT name FROM playlists WHERE owner = ?').all(user) as Row[]).map((r) => r.name))
  for (const l of full) {
    if (mine.has(l.name)) { result.skipped++; continue }
    library.createPlaylist(user, l.name, (l.entry ?? []).map(find).filter(Boolean) as string[], l.comment ?? '')
    result.playlists++
  }
  transaction(db, () => {
    const star = db.prepare('INSERT OR IGNORE INTO stars VALUES (?, ?, ?, ?)')
    const add = (kind: string, id: unknown, at: unknown) => { if (typeof id === 'string') result.stars += Number(star.run(user, kind, id, time(at)).changes) }
    for (const s of starred.song ?? []) add('song', find(s), s.starred)
    const album = db.prepare('SELECT id FROM albums WHERE search = ?')
    for (const a of starred.album ?? []) add('album', album.get(norm(`${a.name} ${a.artist}`))?.id, a.starred)
    const artist = db.prepare('SELECT id FROM artists WHERE search = ?')
    for (const a of starred.artist ?? []) add('artist', artist.get(norm(a.name))?.id, a.starred)
    const play = db.prepare('INSERT INTO plays VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET count = max(count, excluded.count), last = max(last, excluded.last)')
    for (const s of played) {
      const id = find(s)
      if (id) { play.run(user, id, s.playCount, time(s.played)); result.plays++ }
    }
  })
  result.missing = [...missing].sort()
  return result
}
