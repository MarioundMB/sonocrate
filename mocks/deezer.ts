import { createServer, type Server } from 'node:http'
import { catalog } from './lidarr.ts'

/** Nachbau der benutzten Deezer-Aufrufe. Doina Lunca steht nur hier, Hafenkante auch bei MusicBrainz. */

const image = (id: number, size: number) => `https://cdn-images.dzcdn.net/images/cover/${id}aa/${size}x${size}-000000-80-0-0.jpg`
const covers = (id: number) => ({ cover_medium: image(id, 250), cover_big: image(id, 500), cover_xl: image(id, 1000) })
const artist = (id: number, name: string, nb_fan: number, empty = false) => {
  const url = (size: number) => (empty ? `https://cdn-images.dzcdn.net/images/artist//${size}x${size}-000000-80-0-0.jpg` : image(id, size))
  return { id, name, nb_fan, picture_medium: url(250), picture_big: url(500), picture_xl: url(1000), type: 'artist' }
}
export const deezerArtists = [artist(501, 'Doina Lunca', 4200), artist(502, 'Doina Luncă', 3, true), artist(503, 'Hafenkante', 90)]
const [doina, , kante] = deezerArtists as [any, any, any]
export const deezerAlbums = [
  { id: 9001, title: 'Drumul spre casă', record_type: 'album', release_date: '2021-05-07', upc: '5941234567890', label: 'Casa de Discuri', artist: doina, ...covers(9001) },
  { id: 9002, title: 'Lună plină', record_type: 'single', release_date: '2024-02-02', upc: '', label: 'Casa de Discuri', artist: doina, ...covers(9002) },
  { id: 9003, title: 'Lună plină', record_type: 'single', release_date: '2024-02-02', upc: '', label: 'Casa de Discuri', artist: doina, ...covers(9003) },
  { id: 9004, title: 'Ebbe', record_type: 'album', release_date: '2024-03-01', upc: '', label: 'Hafenklang', artist: kante, ...covers(9004) },
  { id: 9005, title: 'Gezeiten (Deluxe)', record_type: 'album', release_date: '2025-03-01', upc: '4006381333931', label: 'Hafenklang', artist: kante, ...covers(9005) },
]
/** Strichcode, den auch das nachgebaute MusicBrainz kennt */
export const BARCODES: Record<string, string> = { '4006381333931': catalog.albums.find((a) => a.title === 'Flut')!.foreignAlbumId }
export const deezerCalls: string[] = []
export const deezerState = { quota: 0 }

const flat = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export function startDeezer(port: number): Promise<Server> {
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x')
    deezerCalls.push(url.pathname + url.search)
    const send = (data: unknown) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
    if (deezerState.quota > 0) { deezerState.quota--; return send({ error: { type: 'Exception', message: 'Quota limit exceeded', code: 4 } }) }
    const [kind, id, sub] = url.pathname.slice(1).split('/')
    const words = flat(url.searchParams.get('q') ?? '').split(/\s+/)
    const has = (s: string) => words.every((w) => flat(s).includes(w))
    const page = (list: any[]) => send({ data: list, total: list.length })
    if (kind === 'search' && id === 'artist') return page(deezerArtists.filter((a) => has(a.name)))
    if (kind === 'search' && id === 'album') return page(deezerAlbums.filter((a) => has(`${a.artist.name} ${a.title}`)).map(({ upc: _u, label: _l, release_date: _r, ...a }) => a))
    if (kind === 'search' && id === 'track' && has('Doina Lunca Duet')) return page([{ id: 7001, title: 'Duet', duration: 2, artist: doina, album: { id: 9002, title: 'Duet' } }])
    if (kind === 'search' && id === 'track') return page(deezerAlbums.flatMap((a) => (a.record_type === 'single' ? [a.title] : [1, 2, 3, 4].map((n) => `${a.title}, Teil ${n}`))
      .filter((t) => has(`${a.artist.name} ${t}`)).map((title) => ({ title, artist: a.artist, album: { id: a.id, title: a.title } }))))
    if (kind === 'track') return send(Number(id) === 7001 ? { id: 7001, title: 'Duet', duration: 2, contributors: [{ name: 'Doina Lunca', role: 'Main' }, { name: 'Vali Codru', role: 'Main' }, { name: 'Nelu', role: 'Featured' }] } : { error: { type: 'DataException', message: 'no data', code: 800 } })
    const none = { error: { type: 'DataException', message: 'no data', code: 800 } }
    if (kind === 'artist' && sub === 'albums') return page(deezerAlbums.filter((a) => a.artist.id === Number(id)).slice(Number(url.searchParams.get('index'))))
    if (kind === 'artist') return send(deezerArtists.find((a) => a.id === Number(id)) ?? none)
    const album = deezerAlbums.find((a) => a.id === Number(id))
    if (!album) return send(none)
    if (sub === 'tracks') return page(Array.from({ length: album.record_type === 'single' ? 1 : 4 }, (_, i) => ({
      id: i, title: `${album.title}, Teil ${i + 1}`, duration: 180 + i, track_position: (i % 2) + 1, disk_number: album.id === 9001 && i > 1 ? 2 : 1, artist: i === 1 ? { name: 'Gast' } : album.artist,
    })))
    return send({ ...album, contributors: [album.artist] })
  })
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)))
}
