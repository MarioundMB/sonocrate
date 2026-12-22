import type { DatabaseSync } from 'node:sqlite'
import type { ICommonTagsResult } from 'music-metadata'
import { loose, type Row } from './db.ts'

/** Wer an einem Song beteiligt ist und in welcher Rolle. */

export interface Credit { name: string; role: string; /** Genauer, etwa das Instrument */ note?: string }
/** Ein Künstler in der Songzeile. `join` steht zwischen ihm und dem nächsten, etwa „ feat. “. */
export interface Main { name: string; join: string }
/** Was eine Datenbank zu einem Song weiß */
export interface CreditData { main: Main[]; others: Credit[]; source: 'MusicBrainz' | 'Deezer' }
export type FindCredits = (q: { title: string; artists: string[]; seconds: number; recording?: string }) => Promise<CreditData | null>
export interface CreditStatus { running: boolean; done: number; total: number; error: string | null }

const DAY = 86_400_000
/** So bald lohnt sich ein neuer Versuch, wenn niemand etwas wusste. */
const RETRY = 90 * DAY
const GUEST = /\s*[([]?\s*\b(?:feat\.?|ft\.?|featuring)\s+/i
const closed = (s: string) => (/[([]/.test(s) ? s : s.replace(/[)\]]+\s*$/, '')).trim()

/** Rollen aus den Tags der Datei */
export function tagCredits(c: ICommonTagsResult): string | null {
  const roles = [['producer', c.producers], ['composer', c.composers], ['lyricist', c.lyricists], ['writer', c.writers], ['arranger', c.arrangers], ['remixer', c.remixers], ['mix', c.mixers], ['engineer', c.engineers]] as const
  const others = roles.flatMap(([role, names]) => (names ?? []).flatMap((n) => n.split(/\s*;\s*/)).map((n) => n.trim()).filter(Boolean).map((name) => ({ name: name.slice(0, 200), role })))
  const artists = (c.artists ?? []).map((s) => s.trim()).filter(Boolean)
  return artists.length > 1 || others.length ? JSON.stringify({ artists, others }) : null
}

/**
 * Zerlegt „A, B feat. C“ in einzelne Künstler. Namen wie „Earth, Wind & Fire“ oder „Tyler, The Creator“ bleiben heil:
 * Getrennt wird vor dem „feat.“ nur, wenn jeder Teil für sich als Künstler bekannt ist.
 */
export function splitArtists(text: string, known: (name: string) => boolean): Main[] {
  const at = GUEST.exec(text)
  const cut = (part: string, free: boolean, sep: string): Main[] => {
    const whole = closed(part)
    if (!whole) return []
    const pieces = whole.split(/(\s*[,;]\s*|\s+(?:&|x|vs\.?|und|and)\s+|\s*\/\s*)/i)
    const names = pieces.filter((_, i) => i % 2 === 0).map((s) => s.trim())
    if (names.length < 2 || names.some((n) => !n) || !(names.every(known) || (free && !known(whole)))) return [{ name: whole, join: sep }]
    return names.map((name, i) => ({ name, join: i === names.length - 1 ? sep : pieces[i * 2 + 1]!.replace(/^\s*;\s*$/, ', ') }))
  }
  if (!at) return cut(text, false, '')
  const rest = text.slice(at.index + at[0].length).split(new RegExp(GUEST, 'gi')).join(', ')
  return [...cut(text.slice(0, at.index), false, ' feat. '), ...cut(rest, true, '')]
}

interface Line { main: Main[]; /** Gäste, die schon im Titel stehen und deshalb in der Zeile fehlen dürfen */ hidden: string[]; others: Credit[] }

/** Führt Datei und Datenbank zusammen. */
export function lineOf(s: { title: string; artist: string; tagCredits?: string | null }, data: CreditData | null, known: (name: string) => boolean): Line {
  const tag = s.tagCredits ? (JSON.parse(s.tagCredits) as { artists: string[]; others: Credit[] }) : { artists: [], others: [] }
  const listed = new Set(tag.artists.map(loose))
  const fromFile = splitArtists(s.artist, (n) => listed.has(loose(n)) || known(n))
  // Manche Programme schreiben ins Feld „Künstler“ nur den ersten und die übrigen ins Mehrfachfeld.
  for (const name of tag.artists.flatMap((a) => splitArtists(a, known)).map((a) => a.name)) {
    if (loose(s.artist).includes(loose(name)) || fromFile.some((m) => loose(m.name) === loose(name))) continue
    if (fromFile.length) fromFile.at(-1)!.join ||= ', '
    fromFile.push({ name, join: '' })
  }
  const others = [...(data?.others ?? [])]
  for (const c of tag.others) if (!others.some((o) => loose(o.name) === loose(c.name) && o.role === c.role)) others.push(c)
  let main = fromFile
  // Kennt die Datenbank niemanden, der in der Datei steht, meint sie wohl einen anderen Song.
  if (data?.main.some((m) => loose(s.artist).includes(loose(m.name)))) {
    main = data.main.map((m) => ({ ...m }))
    const behind = new Set(others.map((o) => loose(o.name)))
    for (const m of fromFile) {
      // Wer laut Datenbank nur produziert oder geschrieben hat, gehört nicht in die Künstlerzeile.
      if (behind.has(loose(m.name)) || main.some((x) => loose(x.name) === loose(m.name))) continue
      // Ein zweiter Name desselben Künstlers ist kein weiterer Künstler. Nur echte Zusätze übernehmen.
      if (m === fromFile[0]) continue
      if (splitArtists(m.name, (n) => main.some((x) => loose(x.name) === loose(n))).length > 1) continue
      main.at(-1)!.join ||= ', '
      main.push({ name: m.name, join: '' })
    }
  }
  const inTitle = GUEST.exec(s.title)
  const hidden = inTitle ? splitArtists(`x feat. ${s.title.slice(inTitle.index + inTitle[0].length).replace(/[)\]].*$/, '')}`, known).slice(1).map((m) => m.name) : []
  return { main, hidden: hidden.filter((n) => !main.some((m) => loose(m.name) === loose(n))), others }
}

/** Fragt im Hintergrund nach, wer an den Songs beteiligt ist. An den Dateien ändert sich nichts. */
export class Credits {
  status: CreditStatus = { running: false, done: 0, total: 0, error: null }
  private stopped = false
  private asking = new Map<string, Promise<void>>()
  /** Neue Angaben, die noch nicht in Songzeilen und Künstlerseiten stehen */
  private fresh = 0
  private applied = Date.now()

  constructor(private db: DatabaseSync, private find: FindCredits | null, private wanted: () => boolean, private namesOf: (artist: string) => string[], private apply: () => Promise<void>) {
    // Vielleicht wurde vor dem letzten Übernehmen beendet.
    if (db.prepare('SELECT 1 FROM song_credits WHERE data IS NOT NULL LIMIT 1').get()) this.fresh = 1
  }

  data(songId: string): CreditData | null {
    const row = this.db.prepare('SELECT data FROM song_credits WHERE songId = ?').get(songId)
    return row?.data ? JSON.parse(row.data as string) : null
  }
  private open = (tail = '') => this.db.prepare(`SELECT s.id, s.title, s.artist, s.mainArtist, s.duration, s.mbRecording FROM songs s LEFT JOIN song_credits c ON c.songId = s.id
    WHERE s.missing = 0 AND s.titled = 1 AND s.mainArtist <> 'Unbekannter Künstler' AND (c.songId IS NULL OR (c.data IS NULL AND c.at < ?)) ${tail}`)

  start() {
    if (this.status.running || this.stopped || !this.find || !this.wanted()) return
    const songs = this.open('ORDER BY s.mbRecording IS NULL, s.created DESC').all(Date.now() - RETRY) as Row[]
    if (!songs.length) { void this.settle().catch(() => {}); return }
    this.status = { running: true, done: 0, total: songs.length, error: null }
    void (async () => {
      let failures = 0
      for (const s of songs) {
        if (this.stopped || !this.wanted()) return
        try {
          await this.load(s)
          failures = 0
        } catch (err) {
          // Einzelne Aussetzer überspringen. Nach dreien hintereinander geht es nach dem nächsten Einlesen weiter.
          if (++failures >= 3) { this.status.error = (err as Error).message; return }
        }
        this.status.done++
        // Jedes Übernehmen lädt die Ansichten aller Geräte neu, deshalb gesammelt.
        if (Date.now() - this.applied > 3 * 60_000) await this.settle()
      }
    })().catch(() => {}).finally(async () => {
      if (!this.stopped) await this.settle().catch(() => {})
      this.status.running = false
    })
  }
  /** Neue Angaben in Künstlerseiten und Songzeilen übernehmen */
  private async settle() {
    if (!this.fresh) return
    this.fresh = 0
    this.applied = Date.now()
    await this.apply()
  }
  private load(s: Row): Promise<void> {
    const running = this.asking.get(s.id)
    if (running) return running
    const job = (async () => {
      const names = [...new Set([s.mainArtist, ...this.namesOf(s.mainArtist)])] as string[]
      const data = await this.find!({ title: s.title, artists: names, seconds: s.duration, recording: s.mbRecording ?? undefined })
      if (this.stopped) return
      this.db.prepare('INSERT INTO song_credits SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM songs WHERE id = ?1) ON CONFLICT DO UPDATE SET data = excluded.data, at = excluded.at').run(s.id, data ? JSON.stringify(data) : null, Date.now())
      if (data) this.fresh++
    })().finally(() => this.asking.delete(s.id))
    this.asking.set(s.id, job)
    return job
  }
  /** Jemand schaut sich gerade diesen Song an, also kommt er vor allen anderen dran. */
  async now(songId: string) {
    if (!this.find || !this.wanted() || this.stopped) return
    const s = this.open('AND s.id = ?').get(Date.now() - RETRY, songId) as Row | undefined
    if (!s) return
    await this.load(s)
    await this.settle()
  }
  stop() { this.stopped = true }
}
