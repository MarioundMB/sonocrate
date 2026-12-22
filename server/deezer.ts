import { loose } from './library/db.ts'
import type { CreditData } from './library/credits.ts'
import type { LookupItem } from './lidarr.ts'
import { DiscoverError, type DiscoverAlbum, type DiscoverArtist, type DiscoverGroup } from './musicbrainz.ts'
import type { Store } from './store.ts'

/**
 * Zweite Datenbank neben MusicBrainz, vor allem für Regionales wie rumänische Musik. Braucht keinen Schlüssel.
 * Lidarr versteht ihre IDs nicht, deshalb tragen sie hier ein „dz-“ davor und werden nie an Lidarr geschickt.
 */

const DAY = 86_400_000
const FRESH = 7 * DAY
/** Erlaubt sind 50 Abfragen in 5 Sekunden. */
const GAP = 120
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const year = (date?: string) => Number(/^[12]\d{3}/.exec(date ?? '')?.[0]) || undefined
export const deezerId = (id: unknown): string | null => /^dz-(\d{1,12})$/.exec(String(id))?.[1] ?? null
/** Ohne Bild steht in der Adresse eine leere Stelle, dahinter kommt nur ein grauer Platzhalter. */
const picture = (url?: string) => (url?.startsWith('https://') && !/\/images\/\w+\/\//.test(url) ? url : undefined)
const KIND: Record<string, DiscoverGroup['kind']> = { album: 'album', ep: 'ep', single: 'single', compile: 'compilation' }
const TYPE: Record<string, string> = { album: 'Album', ep: 'EP', single: 'Single', compile: 'Sammlung' }
const group = (a: any, size: 'cover_medium' | 'cover_big' = 'cover_medium'): DiscoverGroup => ({
  id: `dz-${a.id}`, title: a.title, year: year(a.release_date), kind: KIND[a.record_type] ?? 'other', cover: picture(a[size]) ?? '',
})

export class Deezer {
  private tail: Promise<unknown> = Promise.resolve()
  constructor(private store: Store, private url: string) {}

  private async get(path: string): Promise<any> {
    const key = `deezer:${path}`
    const known = this.store.cached(key)
    if (known && Date.now() - known.at < FRESH) return known.data
    try {
      const data = await this.load(path)
      this.store.cache(key, data)
      return data
    } catch (err) {
      if (known && !(err instanceof DiscoverError && err.status === 404)) return known.data
      throw err
    }
  }
  private async load(path: string): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      const turn = this.tail
      this.tail = turn.then(() => wait(GAP))
      await turn
      let data: any
      try {
        const res = await fetch(`${this.url}/${path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
        if (!res.ok) throw new DiscoverError(`Deezer meldet HTTP ${res.status}`)
        data = await res.json()
      } catch (err) {
        throw err instanceof DiscoverError ? err : new DiscoverError('Deezer ist nicht erreichbar')
      }
      // Fehler kommen mit HTTP 200.
      if (!data?.error) return data
      if (data.error.code === 800) throw new DiscoverError('Deezer kennt diesen Eintrag nicht', 404)
      if (data.error.code !== 4 || attempt === 2) throw new DiscoverError(data.error.code === 4 ? 'Deezer ist gerade überlastet. Versuch es gleich noch einmal.' : 'Deezer hat die Abfrage abgelehnt', data.error.code === 4 ? 503 : 502)
      await wait(2000)
    }
  }

  async search(text: string): Promise<LookupItem[]> {
    const q = encodeURIComponent(text)
    const [artists, albums, tracks] = await Promise.all([this.get(`search/artist?q=${q}&limit=6`), this.get(`search/album?q=${q}&limit=18`), this.get(`search/track?q=${q}&limit=25`)])
    // Songs, deren Album nicht ohnehin dasteht, jeder nur einmal
    const seen = new Set<string>((albums.data ?? []).map((a: any) => String(a.id)))
    const songs = (tracks.data ?? []).filter((t: any) => {
      const key = `${loose(t.artist?.name ?? '')}|${loose(t.title ?? '')}`
      return t.album?.id && !seen.has(String(t.album.id)) && !seen.has(key) && seen.add(key) && seen.add(String(t.album.id))
    }).slice(0, 10)
    return [
      ...(artists.data ?? []).map((a: any) => ({ kind: 'artist' as const, foreignId: `dz-${a.id}`, title: a.name, artist: a.name, cover: picture(a.picture_medium), inLidarr: false })),
      ...(albums.data ?? []).map((a: any) => ({ kind: 'album' as const, foreignId: `dz-${a.id}`, title: a.title, artist: a.artist?.name ?? '', albumType: TYPE[a.record_type], cover: picture(a.cover_medium), inLidarr: false })),
      ...songs.map((t: any) => ({ kind: 'album' as const, foreignId: `dz-${t.album.id}`, title: t.title, artist: t.artist?.name ?? '', albumType: 'Song', from: loose(t.album.title ?? '') === loose(t.title) ? undefined : t.album.title, cover: picture(t.album.cover_medium), inLidarr: false })),
    ]
  }

  async artist(id: string): Promise<DiscoverArtist & { cover?: string }> {
    const a = await this.get(`artist/${id}`)
    const list: any[] = []
    let total = 0
    for (let index = 0; index < 300; index += 100) {
      const page = await this.get(`artist/${id}/albums?limit=100&index=${index}`)
      total = page.total ?? list.length
      list.push(...(page.data ?? []))
      if (!page.data?.length || list.length >= total) break
    }
    // Dasselbe Album steht oft mehrfach da, etwa mit und ohne Kennzeichnung für derbe Texte.
    const groups = [...new Map(list.map((x) => group(x)).map((g) => [`${loose(g.title)}|${g.kind}|${g.year}`, g])).values()]
    groups.sort((x, y) => (y.year ?? 0) - (x.year ?? 0) || x.title.localeCompare(y.title))
    return { id: `dz-${a.id}`, name: a.name, cover: picture(a.picture_big), groups, more: total > list.length }
  }

  async album(id: string): Promise<DiscoverAlbum & { barcode?: string; artists: string[] }> {
    const [a, tracks] = await Promise.all([this.get(`album/${id}`), this.get(`album/${id}/tracks?limit=300`)])
    const artist = a.artist?.name ?? ''
    const discs = Map.groupBy<number, any>(tracks.data ?? [], (t) => t.disk_number ?? 1)
    return {
      ...group(a, 'cover_big'), artist, artistId: a.artist?.id ? `dz-${a.artist.id}` : undefined, date: a.release_date || undefined, label: a.label || undefined,
      barcode: /^\d{8,14}$/.test(a.upc ?? '') ? a.upc : undefined,
      artists: [...new Set<string>([artist, ...(a.contributors ?? []).map((c: any) => c.name)].filter(Boolean))],
      discs: [...discs].sort(([x], [y]) => x - y).map(([, list]) => ({
        tracks: list.map((t, i) => ({
          number: String(t.track_position ?? i + 1), title: t.title, artist: t.artist?.name && t.artist.name !== artist ? t.artist.name : undefined, seconds: t.duration || undefined,
        })),
      })),
    }
  }

  /**
   * Derselbe Künstler wie bei MusicBrainz. Der Name allein reicht nicht, Namensvettern sind häufig:
   * Mindestens eine Veröffentlichung muss übereinstimmen.
   */
  async twin(name: string, titles: string[], same: (a: string, b: string) => boolean): Promise<(DiscoverArtist & { cover?: string }) | null> {
    const { data = [] } = await this.get(`search/artist?q=${encodeURIComponent(name)}&limit=25`)
    const near = data.filter((a: any) => loose(a.name) === loose(name)).sort((a: any, b: any) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0)).slice(0, 3)
    for (const a of near) {
      const artist = await this.artist(String(a.id))
      if (artist.groups.some((g) => titles.some((t) => same(g.title, t)))) return artist
    }
    return null
  }
  /**
   * Der Künstler mit genau diesem Namen. Gleichnamige sind häufig, dann zählt der mit den meisten Fans.
   * `sure`: nur, wenn kein anderer in Frage kommt. Nötig, sobald ohne Nachfrage etwas übernommen wird.
   */
  async find(names: string[], sure = false): Promise<{ id: string; picture?: string } | null> {
    for (const name of names.slice(0, 5)) {
      const { data = [] } = await this.get(`search/artist?q=${encodeURIComponent(name)}&limit=25`)
      const [first, second] = data.filter((a: any) => loose(a.name) === loose(name)).sort((a: any, b: any) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0))
      if (first && !(sure && second && (second.nb_fan ?? 0) * 10 > (first.nb_fan ?? 0))) return { id: `dz-${first.id}`, picture: picture(first.picture_xl) }
    }
    return null
  }
  /** Die Veröffentlichung zu einem Song, oft eine Single */
  async songAlbum(q: { title: string; artists: string[] }, same: (a: string, b: string) => boolean): Promise<{ id: string; title: string; artist: string } | null> {
    for (const name of q.artists.slice(0, 3)) {
      const { data = [] } = await this.get(`search/track?q=${encodeURIComponent(`${name} ${q.title}`)}&limit=25`)
      const hit = data.find((t: any) => same(t.title ?? '', q.title) && loose(t.artist?.name ?? '') === loose(name) && t.album?.id)
      if (hit) return { id: `dz-${hit.album.id}`, title: hit.album.title, artist: hit.artist.name }
    }
    return null
  }
  /** Alle Künstler eines Songs. Producer kennt Deezer hier nicht. */
  async credits(q: { title: string; artists: string[]; seconds: number }, same: (a: string, b: string) => boolean): Promise<CreditData | null> {
    for (const name of q.artists.slice(0, 2)) {
      const { data = [] } = await this.get(`search/track?q=${encodeURIComponent(`${name} ${q.title}`)}&limit=25`)
      const hit = data.find((t: any) => same(t.title ?? '', q.title) && loose(t.artist?.name ?? '') === loose(name) && Math.abs((t.duration ?? 0) - q.seconds) <= 5)
      if (!hit) continue
      const track = await this.get(`track/${hit.id}`)
      const all = (track.contributors ?? []).filter((c: any) => c?.name) as { name: string; role?: string }[]
      const guests = all.filter((c) => /feat/i.test(c.role ?? ''))
      const main = all.filter((c) => !guests.includes(c))
      if (!main.length) return null
      const list = [...main, ...guests]
      return { others: [], source: 'Deezer', main: list.map((c, i) => ({ name: c.name, join: i === list.length - 1 ? '' : i === main.length - 1 ? ' feat. ' : ', ' })) }
    }
    return null
  }
  /** Cover zu einem Album, nur wenn Titel und Künstler stimmen */
  async albumCover(title: string, names: string[]): Promise<string | null> {
    for (const name of names.slice(0, 3)) {
      const { data = [] } = await this.get(`search/album?q=${encodeURIComponent(`${name} ${title}`)}&limit=25`)
      const hit = data.find((a: any) => loose(a.title) === loose(title) && names.some((n) => loose(n) === loose(a.artist?.name ?? '')) && picture(a.cover_xl))
      if (hit) return hit.cover_xl
    }
    return null
  }
  /** Bildadresse zu einem Eintrag aus der Auswahl von Hand */
  async image(kind: 'album' | 'artist', id: string): Promise<string | null> {
    const x = await this.get(`${kind}/${id}`)
    return picture(kind === 'album' ? x.cover_xl : x.picture_xl) ?? null
  }
}
