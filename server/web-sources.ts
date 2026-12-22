import type { Deezer } from './deezer.ts'
import { loose } from './library/db.ts'
import type { CoverOption, OnlineSources } from './library/online.ts'
import { DiscoverError, type MusicBrainz } from './musicbrainz.ts'

const AGENT = 'Sonocrate/0.1 ( https://github.com/MarioundMB/sonocrate )'
const MAX_IMAGE = 20_000_000

async function ask(url: string, ms: number): Promise<Response | null> {
  const res = await fetch(url, { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(ms) })
  if (res.status === 404 || res.status === 400) return null
  if (!res.ok) throw new Error(`${new URL(url).host} meldet HTTP ${res.status}`)
  return res
}
async function image(url: string): Promise<Uint8Array | null> {
  const res = await ask(url, 30_000)
  if (!res || Number(res.headers.get('content-length')) > MAX_IMAGE) return null
  const data = new Uint8Array(await res.arrayBuffer())
  return data.length <= MAX_IMAGE ? data : null
}
const same = (a: string, b: string) => loose(a) === loose(b)
const nothing = (err: unknown) => {
  if (err instanceof DiscoverError && err.status === 404) return null
  throw err
}
const plainTitle = (s: string) => loose(s.replace(/\s*[([][^)\]]*[)\]]|\s+-\s+.*(remaster|version|edit|mix).*$/gi, '')) || loose(s)

/** Alles, was die eigene Bibliothek aus dem Internet ergänzen kann. */
export function webSources(mb: MusicBrainz, urls: { coverart: string; lrclib: string }, lidarrImage: (mbid: string) => Promise<string | undefined>, deezer?: Deezer): OnlineSources {
  /** Künstlerbilder hat MusicBrainz nicht, aber einen Verweis zu Wikimedia Commons, oft über Wikidata. */
  async function commons(mbid: string): Promise<string | null> {
    const links = await mb.links(mbid)
    let file = links.image && /\/File:(.+)$/.exec(links.image)?.[1]
    const entity = links.wikidata && /Q\d+/.exec(links.wikidata)?.[0]
    if (!file && entity) {
      const res = await ask(`https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=${entity}&property=P18&format=json`, 15_000)
      const name = ((await res?.json()) as any)?.claims?.P18?.[0]?.mainsnak?.datavalue?.value
      if (typeof name === 'string') file = encodeURIComponent(name.replaceAll(' ', '_'))
    }
    return file ? `https://commons.wikimedia.org/wiki/Special:FilePath/${file}?width=1000` : null
  }
  return {
    async credits(q) {
      // Ein Remix hat andere Beteiligte als das Original.
      const kind = (s: string) => /\b(remix|live|acoustic|instrumental|cover|karaoke)\b/i.exec(s)?.[1]?.toLowerCase()
      const sameTitle = (a: string, b: string) => plainTitle(a) === plainTitle(b) && kind(a) === kind(b)
      // Bei kleinen Veröffentlichungen kennt Deezer oft wenigstens die Künstler.
      return (await mb.credits(q, sameTitle)) ?? (await deezer?.credits(q, sameTitle).catch(nothing)) ?? null
    },
    async albumImage({ title, artist, names, mbid, missing }) {
      const id = mbid ?? (await mb.findAlbum(title, names ?? [artist], same).catch(nothing))
      const official = id ? await image(`${urls.coverart}/release-group/${id}/front-1200`) : null
      if (official || !missing || !deezer) return official
      const url = await deezer.albumCover(title, names ?? [artist]).catch(nothing)
      return url ? image(url) : null
    },
    async artistImage({ name, names, mbid }) {
      const dz = mbid?.startsWith('dz-') ? mbid.slice(3) : null
      if (dz) {
        const url = await deezer?.image('artist', dz).catch(nothing)
        return url ? image(url) : null
      }
      const id = mbid ?? (await mb.find(names ?? [name], same).catch(nothing))
      if (id) {
        // Lidarr hat meist schönere Bilder. Ist es nicht da, geht es ohne.
        const fromLidarr = await lidarrImage(id).catch(() => undefined)
        const first = fromLidarr && (await image(fromLidarr).catch(() => null))
        if (first) return first
        const url = await commons(id).catch(nothing)
        const second = url && (await image(url))
        if (second) return second
      }
      const last = (await deezer?.find(names ?? [name], true).catch(nothing))?.picture
      return last ? image(last) : null
    },
    async options({ kind, title, artist, names, mbid, query }) {
      const more: CoverOption[] = ((await deezer?.search(query || (kind === 'album' ? `${artist === 'Verschiedene Künstler' ? '' : artist} ${title}`.trim() : title)).catch(() => [])) ?? [])
        .filter((x) => x.kind === kind && x.cover).slice(0, 8)
        .map((x) => ({ key: `deezer-${kind}:${x.foreignId.slice(3)}`, title: x.title, note: kind === 'album' ? `${x.artist} · Deezer` : 'Deezer', image: x.cover! }))
      if (kind === 'album') {
        const main = query ? undefined : (mbid ?? (await mb.findAlbum(title, artist === 'Verschiedene Künstler' ? ['Various Artists'] : (names ?? [artist]), same).catch(nothing)) ?? undefined)
        const [editions, found] = [main ? await mb.editions(main).catch(nothing) : null, await mb.searchAlbums(query || `${artist} ${title}`)]
        const option = (type: string, id: string, name: string, note: string): CoverOption => ({ key: `${type}:${id}`, title: name, note, image: `${urls.coverart}/${type}/${id}/front-250` })
        return [
          ...(main ? [option('release-group', main, title, 'Offizielles Cover')] : []),
          ...(editions ?? []).slice(0, 15).map((e) => option('release', e.id, e.title, e.note || 'Andere Auflage')),
          ...found.filter((g) => g.id !== main).map((g) => option('release-group', g.id, g.title, [g.artist, g.year].filter(Boolean).join(' · '))),
          ...more,
        ]
      }
      const found = await mb.searchArtists(query || title)
      // Wer inzwischen anders heißt, taucht unter seinem alten Namen in der Suche nicht auf.
      const known = query ? undefined : (mbid ?? (await mb.find(names ?? [title], same).catch(nothing)) ?? undefined)
      const people = known && !found.some((p) => p.id === known) ? [{ id: known, name: title, note: undefined }, ...found] : found
      const list: CoverOption[] = []
      for (const p of people.slice(0, 4)) {
        const [a, b] = await Promise.all([lidarrImage(p.id).catch(() => undefined), commons(p.id).catch(() => null)])
        if (a) list.push({ key: `lidarr:${p.id}`, title: p.name, note: p.note ?? 'Lidarr', image: a })
        if (b) list.push({ key: `commons:${p.id}`, title: p.name, note: p.note ?? 'Wikimedia', image: b })
      }
      return [...list, ...more]
    },
    async pick(key) {
      const [, dz, number] = /^deezer-(album|artist):(\d{1,12})$/.exec(key) ?? []
      if (dz && number) {
        const url = await deezer?.image(dz as 'album' | 'artist', number)
        return url ? image(url) : null
      }
      const [, type, id] = /^(release-group|release|lidarr|commons):([0-9a-f-]{36})$/i.exec(key) ?? []
      if (!type || !id) return null
      const url = type === 'lidarr' ? await lidarrImage(id) : type === 'commons' ? await commons(id) : `${urls.coverart}/${type}/${id}/front-1200`
      return url ? image(url) : null
    },
    async lyrics({ title, artist, album, seconds }) {
      const q = new URLSearchParams({ track_name: title, artist_name: artist, ...(album && { album_name: album }), duration: String(Math.round(seconds)) })
      const text = (r: any) => (r?.instrumental ? null : (r?.syncedLyrics || r?.plainLyrics || null))
      const exact = await ask(`${urls.lrclib}/api/get?${q}`, 8000)
      if (exact) return text(await exact.json())
      const list = await ask(`${urls.lrclib}/api/search?${new URLSearchParams({ track_name: title, artist_name: artist })}`, 8000)
      const hits = ((await list?.json()) as any[] ?? []).filter((r) =>
        Math.abs(r.duration - seconds) <= 3 && plainTitle(r.trackName ?? r.name ?? '') === plainTitle(title) && loose(r.artistName ?? '').includes(loose(artist).split(/ feat|, | & /)[0]!))
      return text(hits.find((r) => r.syncedLyrics) ?? hits[0])
    },
  }
}
