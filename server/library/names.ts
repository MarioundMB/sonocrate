import type { DatabaseSync } from 'node:sqlite'
import { makeId, norm, type Row } from './db.ts'

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Künstler mit mehreren Namen. Ein Admin legt fest, welcher alte Name zu welchem Künstler gehört. In den Dateien ändert sich nichts. */
export class Names {
  private links = new Map<string, { name: string; target: string }>()
  private patterns: { find: RegExp; target: string }[] = []

  constructor(private db: DatabaseSync) { this.load() }

  private load() {
    this.links = new Map(this.db.prepare('SELECT id, name, target FROM artist_names').all().map((r) => [r.id as string, { name: r.name as string, target: r.target as string }]))
    // Nur als ganzer Name in einer Aufzählung: „TJ, X“ und „X feat. TJ“, aber nicht „TJs Band“.
    this.patterns = [...this.links.values()].map(({ name, target }) => ({
      target, find: new RegExp(`(^|[,;&]\\s*|\\b(?:feat|ft)\\.?\\s+)${escape(name)}(?=\\s*(?:$|[,;&]|[([]?(?:feat|ft)\\b))`, 'giu'),
    }))
  }

  idOf = (name: string) => makeId('ar', norm(name))
  /** Der Name, unter dem ein Künstler geführt wird */
  resolve = (name: string) => this.links.get(this.idOf(name))?.target ?? name
  /** Führt eine alte Künstler-ID zum heutigen Eintrag */
  resolveId = (id: string) => { const l = this.links.get(id); return l ? this.idOf(l.target) : id }
  /** Künstlerangabe eines Songs, wie sie angezeigt wird */
  shown = (text: string) => this.patterns.reduce((s, p) => s.replace(p.find, (_m, before: string) => before + p.target), text)
  /** Alle Namen eines Künstlers, der heutige zuerst */
  all(name: string): string[] {
    const target = this.resolve(name)
    return [target, ...this.aliases(this.idOf(target)).map((a) => a.name)]
  }
  aliases = (id: string) => [...this.links].filter(([, l]) => this.idOf(l.target) === id).map(([old, l]) => ({ id: old, name: l.name }))

  link(from: { id: string; name: string }, target: string) {
    // Wer schon auf den alten Namen zeigte, zieht mit um. So entstehen keine Ketten.
    for (const a of this.aliases(from.id)) this.db.prepare('UPDATE artist_names SET target = ? WHERE id = ?').run(target, a.id)
    this.db.prepare('INSERT INTO artist_names VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET target = excluded.target').run(from.id, from.name, target)
    this.load()
  }
  unlink(id: string) {
    this.db.prepare('DELETE FROM artist_names WHERE id = ?').run(id)
    this.load()
  }

  /** Merkt sich, wer jemand bei MusicBrainz ist. Dort heißt er womöglich ganz anders. */
  remember(id: string, mbid: string) {
    this.db.prepare('INSERT INTO artist_mb VALUES (?, ?) ON CONFLICT DO UPDATE SET mbid = excluded.mbid').run(id, mbid)
  }
  /** Künstler der Bibliothek zu einer MusicBrainz-ID */
  byMbid(mbid: string): string[] {
    const rows = this.db.prepare(`SELECT artistId AS id FROM artist_mb WHERE mbid = ?1
      UNION SELECT a.artistId FROM songs s JOIN albums a ON a.id = s.albumId WHERE s.mbAlbumArtist = ?1 AND s.missing = 0`).all(mbid) as Row[]
    return [...new Set(rows.map((r) => this.resolveId(r.id)))]
  }
}
