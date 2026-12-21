import { norm } from './library/db.ts'
import type { OnlineSources } from './library/online.ts'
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
const same = (a: string, b: string) => norm(a) === norm(b)
const nothing = (err: unknown) => {
  if (err instanceof DiscoverError && err.status === 404) return null
  throw err
}
const plainTitle = (s: string) => norm(s.replace(/\s*[([][^)\]]*[)\]]|\s+-\s+.*(remaster|version|edit|mix).*$/gi, '')) || norm(s)

/** Alles, was die eigene Bibliothek aus dem Internet ergänzen kann. */
export function webSources(mb: MusicBrainz, urls: { coverart: string; lrclib: string }, lidarrImage: (mbid: string) => Promise<string | undefined>): OnlineSources {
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
    async albumImage({ title, artist, mbid }) {
      const id = mbid ?? (await mb.findAlbum(title, artist, same).catch(nothing))
      return id ? image(`${urls.coverart}/release-group/${id}/front-1200`) : null
    },
    async artistImage({ name, mbid }) {
      const id = mbid ?? (await mb.find(name, same).catch(nothing))
      if (!id) return null
      // Lidarr hat meist schönere Bilder. Ist es nicht da, geht es ohne.
      const fromLidarr = await lidarrImage(id).catch(() => undefined)
      const first = fromLidarr && (await image(fromLidarr).catch(() => null))
      if (first) return first
      const url = await commons(id).catch(nothing)
      return url ? image(url) : null
    },
    async lyrics({ title, artist, album, seconds }) {
      const q = new URLSearchParams({ track_name: title, artist_name: artist, ...(album && { album_name: album }), duration: String(Math.round(seconds)) })
      const text = (r: any) => (r?.instrumental ? null : (r?.syncedLyrics || r?.plainLyrics || null))
      const exact = await ask(`${urls.lrclib}/api/get?${q}`, 8000)
      if (exact) return text(await exact.json())
      const list = await ask(`${urls.lrclib}/api/search?${new URLSearchParams({ track_name: title, artist_name: artist })}`, 8000)
      const hits = ((await list?.json()) as any[] ?? []).filter((r) =>
        Math.abs(r.duration - seconds) <= 3 && plainTitle(r.trackName ?? r.name ?? '') === plainTitle(title) && norm(r.artistName ?? '').includes(norm(artist).split(/ feat|, | & /)[0]!))
      return text(hits.find((r) => r.syncedLyrics) ?? hits[0])
    },
  }
}
