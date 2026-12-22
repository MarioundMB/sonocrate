import { loose } from './library/db.ts'
import type { Credit, CreditData } from './library/credits.ts'
import type { Store } from './store.ts'

/**
 * Künstler, Alben und Titellisten aus MusicBrainz. Lidarr benutzt dieselben IDs,
 * deshalb lässt sich alles, was man hier sieht, direkt anfragen.
 */

export class DiscoverError extends Error {
  constructor(message: string, public status = 502) { super(message) }
}

export interface DiscoverArtist { id: string; name: string; note?: string; type?: string; country?: string; from?: string; to?: string; groups: DiscoverGroup[]; more: boolean }
/** Ein Album, unabhängig von seinen Auflagen. Bei MusicBrainz heißt das „release group“. */
export interface DiscoverGroup { id: string; title: string; year?: number; kind: 'album' | 'ep' | 'single' | 'live' | 'compilation' | 'other'; cover: string }
export interface DiscoverAlbum extends DiscoverGroup {
  artist: string; artistId?: string; date?: string; label?: string
  discs: { title?: string; tracks: { number: string; title: string; artist?: string; seconds?: number }[] }[]
}

const DAY = 86_400_000
const FRESH = 14 * DAY
const GAP = 1100
const MAX_WAITING = 25
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const cover = (id: string, size: 250 | 500) => `https://coverartarchive.org/release-group/${id}/front-${size}`
const year = (date?: string) => Number(/^\d{4}/.exec(date ?? '')?.[0]) || undefined

function group(g: any, size: 250 | 500 = 250): DiscoverGroup {
  const second: string[] = g['secondary-types'] ?? []
  const first = String(g['primary-type'] ?? '').toLowerCase()
  return {
    id: g.id, title: g.title, year: year(g['first-release-date']), cover: cover(g.id, size),
    kind: second.includes('Live') ? 'live' : second.includes('Compilation') ? 'compilation' : second.length ? 'other'
      : first === 'album' || first === 'ep' || first === 'single' ? first : 'other',
  }
}
const credit = (list: any[] = []) => list.map((c) => `${c.name ?? c.artist?.name ?? ''}${c.joinphrase ?? ''}`).join('')

/**
 * Ein Titel, wie ihn die Dienste schreiben, und ohne Zusätze: „Fallout (Reimagined)“ und „Fallout“, „EYES CLOSED - Rock“ und „EYES CLOSED“.
 * MusicBrainz sucht wörtlich und fände sonst nichts.
 */
const spellings = (s: string) => [...new Set([s, s.replace(/\s*[([][^)\]]*[)\]]/g, ''), s.replace(/\s+-\s+[^-]*$/, '')].map((x) => x.trim()).filter(Boolean))]

/** Wörtliche Suche nach genau diesem Text */
const quote = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`

export class MusicBrainz {
  private tail: Promise<unknown> = Promise.resolve()
  private waiting = 0
  private last = 0
  private running = new Map<string, Promise<any>>()

  /** `gap`: MusicBrainz erlaubt im Schnitt eine Anfrage je Sekunde und sperrt sonst alle. */
  constructor(private store: Store, private url: string, private gap = GAP) {}

  /** Aus dem Speicher, wenn frisch. Ist MusicBrainz weg, hilft auch ein alter Stand. */
  private async get<T = any>(path: string, fresh = false): Promise<T> {
    const known = this.store.cached(path)
    if (!fresh && known && Date.now() - known.at < FRESH) return known.data as T
    let job = this.running.get(path)
    if (!job) {
      job = this.queued(path).then((data) => {
        this.store.cache(path, data)
        return data
      }).finally(() => this.running.delete(path))
      this.running.set(path, job)
    }
    return job.catch((err) => {
      if (known && !(err instanceof DiscoverError && err.status === 404)) return known.data
      throw err
    })
  }

  private queued(path: string): Promise<any> {
    if (this.waiting >= MAX_WAITING) return Promise.reject(new DiscoverError('Gerade fragen zu viele. Versuch es gleich noch einmal.', 503))
    this.waiting++
    const job = this.tail.then(async () => {
      for (let attempt = 0; ; attempt++) {
        await wait(Math.max(0, this.last + this.gap - Date.now()))
        this.last = Date.now()
        const data = await this.fetch(path)
        if (data !== 'busy') return data
        if (attempt === 2) throw new DiscoverError('MusicBrainz ist gerade überlastet. Versuch es gleich noch einmal.', 503)
        await wait(this.gap * 2)
      }
    }).finally(() => { this.waiting-- })
    this.tail = job.catch(() => {})
    return job
  }

  private async fetch(path: string): Promise<any> {
    let res: Response
    try {
      res = await fetch(`${this.url}/ws/2/${path}${path.includes('?') ? '&' : '?'}fmt=json`, {
        // MusicBrainz verlangt eine Kontaktadresse.
        headers: { 'User-Agent': 'Sonocrate/0.1 ( https://github.com/MarioundMB/sonocrate )', Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      })
      if (res.status === 503 || res.status === 429) return 'busy'
      if (res.status === 404 || res.status === 400) throw new DiscoverError('MusicBrainz kennt diesen Eintrag nicht', 404)
      if (!res.ok) throw new DiscoverError(`MusicBrainz meldet HTTP ${res.status}`)
      return await res.json()
    } catch (err) {
      throw err instanceof DiscoverError ? err : new DiscoverError('MusicBrainz ist nicht erreichbar')
    }
  }

  /**
   * Sucht zu einem Namen aus der Bibliothek den passenden Eintrag. Nur bei gleichem Namen, sonst lieber keinen.
   * Manche haben sich umbenannt. Dann hilft, welcher Name auf ihren alten Veröffentlichungen steht.
   */
  async find(name: string | string[], same: (a: string, b: string) => boolean): Promise<string> {
    const names = [name].flat().slice(0, 5)
    for (const n of names) {
      const { artists = [] } = await this.get(`artist?query=${encodeURIComponent(`artist:${quote(n)} OR alias:${quote(n)}`)}&limit=10`)
      const hit = artists.find((a: any) => same(a.name, n)) ?? artists.find((a: any) => (a.aliases ?? []).some((x: any) => same(x.name, n)))
      if (hit) return hit.id
    }
    for (const n of names) for (const [kind, list] of [['release-group', 'release-groups'], ['recording', 'recordings']] as const) {
      const found = await this.get(`${kind}?query=${encodeURIComponent(`creditname:${quote(n)}`)}&limit=50`)
      const votes = new Map<string, number>()
      for (const g of found[list] ?? []) for (const c of g['artist-credit'] ?? [])
        if (c.artist?.id && same(c.name ?? '', n)) votes.set(c.artist.id, (votes.get(c.artist.id) ?? 0) + 1)
      const best = [...votes].sort((a, b) => b[1] - a[1])[0]
      if (best) return best[0]
    }
    throw new DiscoverError(`MusicBrainz kennt „${names[0]}“ nicht`, 404)
  }
  /** Alle Namen, unter denen jemand etwas veröffentlicht hat */
  async names(id: string): Promise<string[]> {
    const a = await this.get(`artist/${id}?inc=aliases`)
    const page = await this.get(`release-group?artist=${id}&inc=artist-credits&limit=100`)
    const credits = (page['release-groups'] ?? []).flatMap((g: any) => g['artist-credit'] ?? []).filter((c: any) => c.artist?.id === id).map((c: any) => c.name)
    return [...new Set<string>([a.name, ...(a.aliases ?? []).map((x: any) => x.name), ...credits].filter(Boolean))]
  }

  /**
   * Wer an einer Aufnahme beteiligt ist. Ohne ID wird sie gesucht, dann müssen Titel, Künstler und Länge passen.
   * Läuft am Zwischenspeicher vorbei, denn das Ergebnis merkt sich die Bibliothek selbst.
   */
  async credits(q: { title: string; artists: string[]; seconds: number; recording?: string }, same: (a: string, b: string) => boolean): Promise<CreditData | null> {
    const lost = (err: unknown) => { if (err instanceof DiscoverError && err.status === 404) return null; throw err }
    const load = (id: string) => this.queued(`recording/${id}?inc=artist-credits+artist-rels+work-rels+work-level-rels`).catch(lost)
    let r = q.recording ? await load(q.recording) : null
    if (!r) {
      const names = q.artists.slice(0, 5)
      const by = names.flatMap((n) => [`artist:${quote(n)}`, `artistname:${quote(n)}`, `creditname:${quote(n)}`]).join(' OR ')
      const { recordings = [] } = await this.queued(`recording?query=${encodeURIComponent(`(${spellings(q.title).map((t) => `recording:${quote(t)}`).join(' OR ')}) AND (${by})`)}&limit=25`)
      const near = (x: any) => (x.length ? Math.abs(x.length / 1000 - q.seconds) : 99)
      const hit = recordings.filter((x: any) => same(x.title, q.title) && near(x) <= 5 && (x['artist-credit'] ?? []).some((c: any) => names.some((n) => same(c.name ?? '', n) || same(c.artist?.name ?? '', n))))
        .sort((a: any, b: any) => near(a) - near(b))[0]
      r = hit && (await load(hit.id))
    }
    if (!r) return null
    // Wer sich umbenannt hat, behält den Namen, unter dem er in der Bibliothek steht.
    const mine = (c: any) => q.artists.some((n) => [c.name, c.artist?.name].some((x) => loose(x ?? '') === loose(n)))
    const main = (r['artist-credit'] ?? []).map((c: any) => ({ name: mine(c) ? q.artists[0]! : String(c.name ?? c.artist?.name ?? ''), join: String(c.joinphrase ?? '') })).filter((m: any) => m.name)
    const people = (list: any[] = []) => list.filter((x) => x['target-type'] === 'artist' && x.artist?.name)
    const relations = [...people(r.relations), ...(r.relations ?? []).filter((x: any) => x.work).flatMap((x: any) => people(x.work.relations))]
    const others = new Map<string, Credit>()
    for (const x of relations) {
      const name = String(x['target-credit'] || x.artist.name)
      const note = (x.attributes ?? []).join(', ') || undefined
      const known = others.get(`${x.type}|${name}`)
      if (known) known.note = [known.note, note].filter(Boolean).join(', ') || undefined
      else others.set(`${x.type}|${name}`, { name, role: String(x.type), ...(note && { note }) })
    }
    return { main, others: [...others.values()].slice(0, 100), source: 'MusicBrainz' }
  }

  async findAlbum(title: string, artist: string | string[], same: (a: string, b: string) => boolean): Promise<string> {
    const names = [artist].flat().slice(0, 5)
    const by = names.flatMap((n) => [`artist:${quote(n)}`, `artistname:${quote(n)}`, `creditname:${quote(n)}`]).join(' OR ')
    const found = await this.get(`release-group?query=${encodeURIComponent(`releasegroup:${quote(title)} AND (${by})`)}&limit=10`)
    const hit = (found['release-groups'] ?? []).find((g: any) =>
      same(g.title, title) && names.some((n) => same(credit(g['artist-credit']), n) || g['artist-credit']?.some((c: any) => same(c.artist?.name ?? '', n) || same(c.name ?? '', n))))
    if (!hit) throw new DiscoverError(`MusicBrainz kennt „${title}“ nicht`, 404)
    return hit.id
  }

  /**
   * Dasselbe Album, das eine andere Datenbank nennt: am Strichcode, sonst an Titel, Künstler und Art.
   * `fresh` fragt auch dann neu, wenn die letzte Antwort noch im Speicher liegt. Vielleicht hat es gerade jemand eingetragen.
   */
  async match(q: { title: string; artists: string[]; kind: DiscoverGroup['kind']; barcode?: string }, same: (a: string, b: string) => boolean, fresh = false): Promise<string | null> {
    if (q.barcode) {
      // Mal mit, mal ohne führende Null
      const codes = [...new Set([q.barcode, q.barcode.replace(/^0+/, '')])].map((c) => `barcode:${c}`).join(' OR ')
      const { releases = [] } = await this.get(`release?query=${encodeURIComponent(codes)}&limit=5`, fresh)
      const hit = releases.find((r: any) => r['release-group']?.id)
      if (hit) return hit['release-group'].id
    }
    const names = q.artists.slice(0, 5)
    const by = names.flatMap((n) => [`artist:${quote(n)}`, `artistname:${quote(n)}`, `creditname:${quote(n)}`]).join(' OR ')
    const found = await this.get(`release-group?query=${encodeURIComponent(`(${spellings(q.title).map((t) => `releasegroup:${quote(t)}`).join(' OR ')}) AND (${by})`)}&limit=25`, fresh)
    // Eine Single heißt oft wie das Album. Lieber nichts finden als das Falsche laden.
    const short = (kind: string) => ['single', 'ep'].includes(kind)
    const hit = (found['release-groups'] ?? []).find((g: any) => same(g.title, q.title) && short(group(g).kind) === short(q.kind)
      && names.some((n) => same(credit(g['artist-credit']), n) || g['artist-credit']?.some((c: any) => same(c.artist?.name ?? '', n) || same(c.name ?? '', n))))
    return hit?.id ?? null
  }

  /**
   * Das Album zu einem Song. Bevorzugt ein richtiges Studioalbum, auch wenn nur die Single genannt ist.
   * `null`, wenn sich nichts Passendes findet.
   */
  async albumOf(q: { title: string; artists: string[]; album?: string; albumArtists: string[] }, same: (a: string, b: string) => boolean): Promise<{ id: string; title: string; artist: string } | null> {
    const by = (list: any[] = [], names: string[]) => list.some((c) => names.some((n) => same(c.name ?? '', n) || same(c.artist?.name ?? '', n))) || names.some((n) => same(credit(list), n))
    const any = (fields: string[], values: string[]) => `(${values.flatMap((n) => fields.map((f) => `${f}:${quote(n)}`)).join(' OR ')})`
    const who = (names: string[]) => any(['artist', 'artistname', 'creditname'], names.slice(0, 6))
    const result = (g: any, list: any[]) => ({ id: g.id as string, title: g.title as string, artist: credit(list) })
    const titled = (title: string, wanted: string[]) => wanted.some((w) => same(title, w))
    /** Album vor EP vor Single, bei gleicher Art der genaueste Titel */
    const pick = (groups: any[], wanted: string[]) => {
      const kind = (g: any) => (g['primary-type'] === 'Album' ? 0 : g['primary-type'] === 'EP' ? 1 : 2)
      const exact = (g: any) => (loose(g.title) === loose(wanted[0]!) ? 0 : 1)
      return groups.filter((g) => titled(g.title, wanted)).sort((x, y) => kind(x) - kind(y) || exact(x) - exact(y))[0]
    }
    const albums = q.album ? spellings(q.album) : []
    const titles = spellings(q.title)
    let fallback: { id: string; title: string; artist: string } | null = null
    if (q.album) {
      const found = await this.get(`release-group?query=${encodeURIComponent(`${any(['releasegroup'], albums)} AND ${who(q.albumArtists)}`)}&limit=25`)
      const hit = pick((found['release-groups'] ?? []).filter((g: any) => by(g['artist-credit'], q.albumArtists)), albums)
      if (hit && ['Album', 'EP'].includes(hit['primary-type'])) return result(hit, hit['artist-credit'])
      if (hit) fallback = result(hit, hit['artist-credit'])
    }
    const found = await this.get(`recording?query=${encodeURIComponent(`${any(['recording'], titles)} AND ${who(q.artists)} AND status:official`)}&limit=50`)
    const rank = (g: any) => ((g['secondary-types'] ?? []).length ? 3 : ({ Album: 0, EP: 1, Single: 2 } as Record<string, number>)[g['primary-type']] ?? 4)
    const options = (found.recordings ?? []).filter((r: any) => titled(r.title, titles) && by(r['artist-credit'], q.artists))
      .flatMap((r: any) => (r.releases ?? []).filter((x: any) => x['release-group']?.id)
        // Sampler mit vielen Künstlern lädt niemand für einen einzigen Song.
        .filter((x: any) => !x['artist-credit'] || by(x['artist-credit'], q.artists))
        .map((x: any) => ({ g: { title: x.title, ...x['release-group'] }, date: x.date || '9999', credit: x['artist-credit'] ?? r['artist-credit'] })))
      .sort((a: any, b: any) => rank(a.g) - rank(b.g) || a.date.localeCompare(b.date))
    const best = options[0]
    if (best && (rank(best.g) < 2 || !fallback)) return result(best.g, best.credit)
    if (fallback) return fallback
    // Letzter Versuch: alles durchsehen, was der Künstler veröffentlicht hat. Findet ungewöhnliche Schreibweisen wie „iF_i_FaLL“.
    for (const name of [...new Set([...q.albumArtists, ...q.artists])].slice(0, 3)) {
      const { artists = [] } = await this.get(`artist?query=${encodeURIComponent(`artist:${quote(name)} OR alias:${quote(name)}`)}&limit=10`)
      for (const a of artists.filter((x: any) => same(x.name, name) || (x.aliases ?? []).some((y: any) => same(y.name, name))).slice(0, 2)) {
        const page = await this.get(`release-group?artist=${a.id}&inc=artist-credits&limit=100`)
        const groups = page['release-groups'] ?? []
        const hit = (albums.length && pick(groups, albums)) || pick(groups, titles)
        if (hit) return result(hit, hit['artist-credit'] ?? [{ name: a.name }])
      }
    }
    return null
  }

  /** Freie Suche, für die Auswahl von Hand */
  async searchAlbums(text: string): Promise<{ id: string; title: string; artist: string; year?: number }[]> {
    const found = await this.get(`release-group?query=${encodeURIComponent(text)}&dismax=true&limit=12`)
    return (found['release-groups'] ?? []).map((g: any) => ({ id: g.id, title: g.title, artist: credit(g['artist-credit']), year: year(g['first-release-date']) }))
  }
  async searchArtists(text: string, limit = 5): Promise<{ id: string; name: string; note?: string }[]> {
    const found = await this.get(`artist?query=${encodeURIComponent(text)}&dismax=true&limit=${limit}`)
    return (found.artists ?? []).map((a: any) => ({ id: a.id, name: a.name, note: [a.disambiguation, a.area?.name].filter(Boolean).join(', ') || undefined }))
  }
  /** Die einzelnen Auflagen eines Albums. Oft hat jede ein eigenes Cover. */
  async editions(id: string): Promise<{ id: string; title: string; note: string }[]> {
    const g = await this.get(`release-group/${id}?inc=artist-credits+releases`)
    return (g.releases ?? []).map((x: any) => ({ id: x.id, title: x.title, note: [x.date?.slice(0, 4), x.country, x.disambiguation].filter(Boolean).join(' · ') }))
  }

  /** Verweise eines Künstlers auf Bilder und Wikidata */
  async links(id: string): Promise<{ image?: string; wikidata?: string }> {
    const { relations = [] } = await this.get(`artist/${id}?inc=url-rels`)
    const url = (type: string) => relations.find((r: any) => r.type === type)?.url?.resource as string | undefined
    return { image: url('image'), wikidata: url('wikidata') }
  }

  async artist(id: string): Promise<DiscoverArtist> {
    const a = await this.get(`artist/${id}`)
    const groups: DiscoverGroup[] = []
    let total = 0
    for (let offset = 0; offset < 300; offset += 100) {
      const page = await this.get(`release-group?artist=${id}&release-group-status=website-default&limit=100&offset=${offset}`)
      total = page['release-group-count'] ?? 0
      groups.push(...(page['release-groups'] ?? []).map((g: any) => group(g)))
      if (offset + 100 >= total) break
    }
    groups.sort((x, y) => (y.year ?? 0) - (x.year ?? 0) || x.title.localeCompare(y.title))
    return {
      id: a.id, name: a.name, note: a.disambiguation || undefined, type: a.type ?? undefined, country: a.area?.name ?? undefined,
      from: a['life-span']?.begin ?? undefined, to: a['life-span']?.end ?? undefined, groups, more: total > groups.length,
    }
  }

  async album(id: string): Promise<DiscoverAlbum> {
    const g = await this.get(`release-group/${id}?inc=artist-credits+releases`)
    // Die erste offizielle Auflage. Spätere haben oft Bonustitel, die nicht jeder erwartet.
    const releases = [...(g.releases ?? [])].sort((a: any, b: any) =>
      Number(b.status === 'Official') - Number(a.status === 'Official') || (a.date || '9999').localeCompare(b.date || '9999'))
    const r = releases[0] ? await this.get(`release/${releases[0].id}?inc=recordings+labels+artist-credits`) : null
    const artist = credit(g['artist-credit'])
    return {
      ...group(g, 500), artist, artistId: g['artist-credit']?.[0]?.artist?.id, date: g['first-release-date'] || undefined,
      label: r?.['label-info']?.map((l: any) => l.label?.name).find(Boolean),
      discs: (r?.media ?? []).map((m: any) => ({
        title: m.title || undefined,
        tracks: (m.tracks ?? []).map((t: any) => {
          const by = credit(t['artist-credit'] ?? t.recording?.['artist-credit'])
          const ms = t.length ?? t.recording?.length
          return { number: String(t.number ?? t.position ?? ''), title: t.title, artist: by && by !== artist ? by : undefined, seconds: ms ? Math.round(ms / 1000) : undefined }
        }),
      })),
    }
  }
}
