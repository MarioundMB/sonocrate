import { createServer, type Server } from 'node:http'

/** Nachbau der benutzten Lidarr-Endpunkte. Heruntergeladen wird hier nichts. */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const color = (hex: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="${hex}"/></svg>`)}`

const CATALOG = [
  { artist: 'Marla Venn', albums: [['Kleine Fluchten (Live)', 2026, 'Album'], ['Fahrtwind', 2025, 'Single']] },
  { artist: 'Velvet Antenna', albums: [['Signal Lost', 2026, 'Album'], ['Static Bloom', 2023, 'Album'], ['Dial Tone', 2022, 'EP']] },
  { artist: 'Nordlicht Kollektiv', albums: [['Mitternachtssonne', 2026, 'Album']] },
  { artist: 'Hafenkante', albums: [['Ebbe', 2024, 'Album'], ['Flut', 2025, 'Album']] },
] as const

let next = 0
const catalogArtists: any[] = []
const catalogAlbums: any[] = []
for (const { artist, albums } of CATALOG) {
  const a = { artistName: artist, foreignArtistId: uuid(++next), images: [{ coverType: 'poster', remoteUrl: color('#334155') }] }
  catalogArtists.push(a)
  for (const [title, year, albumType] of albums)
    catalogAlbums.push({ title, albumType, releaseDate: `${year}-03-01T00:00:00Z`, foreignAlbumId: uuid(++next), images: [], artist: a })
}

/** Alles, was die App an Lidarr geschickt hat. Die Tests schauen hier hinein. */
export const calls: { method: string; path: string; body: any }[] = []
/** Schalter für die Tests: Plugin mit Deezer an, Singles im Profil erlaubt */
export const lidarrState = { deezer: false, singles: false }
let libArtists: any[] = []
let libAlbums: any[] = []
let queue: any[] = []
export function resetLidarr() {
  calls.length = 0
  libArtists = []
  libAlbums = []
  queue = []
  lidarrState.deezer = lidarrState.singles = false
}

const addArtist = (body: any) => {
  const found = libArtists.find((a) => a.foreignArtistId === body.foreignArtistId)
  if (found) return found
  if (!(body.rootFolderPath || body.path) || !body.qualityProfileId || !body.metadataProfileId) return null
  const artist = { ...body, id: libArtists.length + 1, statistics: { trackFileCount: 0, percentOfTracks: 0 } }
  libArtists.push(artist)
  return artist
}

function finishLater(album: any) {
  queue.push({ albumId: album.id, artistId: album.artistId })
  setTimeout(() => {
    queue = queue.filter((q) => q.albumId !== album.id)
    album.statistics = { trackFileCount: 10, percentOfTracks: 100 }
  }, 20_000).unref()
}

function search(album: any) {
  album.lastSearchTime = new Date().toISOString()
  finishLater(album)
}

export function startLidarr(port: number): Promise<Server> {
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    const url = new URL(req.url!, 'http://x')
    const path = url.pathname.replace('/api/v1', '')
    const q = url.searchParams
    const body = raw ? JSON.parse(raw) : undefined
    const send = (data: unknown, status = 200) => {
      res.statusCode = status
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(data))
    }
    if (req.headers['x-api-key'] !== 'mock-key') return send({ error: 'Unauthorized' }, 401)
    if (req.method !== 'GET') calls.push({ method: req.method!, path, body })

    const term = (q.get('term') ?? '').toLowerCase()
    const mbid = term.startsWith('lidarr:') ? term.slice(7) : null
    switch (`${req.method} ${path.replace(/\/\d+$/, '/:id')}`) {
      case 'GET /artist/lookup':
        return send(catalogArtists.filter((a) => (mbid ? a.foreignArtistId === mbid : a.artistName.toLowerCase().includes(term)))
          .map((a) => ({ ...a, ...libArtists.find((l) => l.foreignArtistId === a.foreignArtistId) })))
      case 'GET /album/lookup':
        return send(catalogAlbums.filter((a) => (mbid ? a.foreignAlbumId === mbid : `${a.title} ${a.artist.artistName}`.toLowerCase().includes(term)))
          .map((a) => ({ ...a, ...libAlbums.find((l) => l.foreignAlbumId === a.foreignAlbumId) })))
      case 'GET /system/status': return send({ appName: 'Lidarr', version: '2.9.0' })
      case 'GET /rootfolder': return send([{ id: 1, path: '/music' }])
      case 'GET /qualityprofile': return send([{ id: 1, name: 'Lossless' }])
      case 'GET /metadataprofile': return send([{ id: 1, name: 'Standard', primaryAlbumTypes: ['Album', 'EP', 'Single'].map((name) => ({ albumType: { name }, allowed: name === 'Album' || lidarrState.singles })) }])
      case 'GET /metadata': return send([{ implementation: 'XbmcMetadata', implementationName: 'Kodi', enable: false }, ...(lidarrState.deezer ? [{ implementation: 'DeezerMetadataProxy', implementationName: 'Deezer', enable: true }, { implementation: 'MixedMetadataProxy', implementationName: 'MetaMix', enable: true }] : [])])
      case 'GET /queue': return send({ page: 1, records: queue })
      case 'GET /artist': return send(libArtists.filter((a) => !q.get('mbId') || a.foreignArtistId === q.get('mbId')))
      case 'GET /artist/:id': return send(libArtists.find((a) => a.id === Number(path.split('/')[2])))
      case 'PUT /artist/:id': return send(Object.assign(libArtists.find((a) => a.id === Number(path.split('/')[2])), body))
      case 'GET /album':
        return send(libAlbums.filter((a) => (!q.get('foreignAlbumId') || a.foreignAlbumId === q.get('foreignAlbumId')) && (!q.get('artistId') || a.artistId === Number(q.get('artistId')))))
      case 'POST /artist': {
        const artist = addArtist(body)
        return artist ? send(artist, 201) : send([{ errorMessage: 'Profil fehlt' }], 400)
      }
      case 'POST /album': {
        if (body.foreignAlbumId.endsWith('@deezer') && !lidarrState.deezer) return send({ message: 'No proxy available' }, 500)
        const known = libArtists.some((a) => a.foreignArtistId === body.artist?.foreignArtistId)
        const artist = addArtist(body.artist)
        if (!artist) return send([{ errorMessage: 'Profil fehlt' }], 400)
        const album = { ...body, id: libAlbums.length + 1, artistId: artist.id, statistics: { trackFileCount: 0, percentOfTracks: 0 } }
        libAlbums.push(album)
        // Wie das echte Lidarr: Bei einem neuen Künstler bleibt der Suchwunsch liegen.
        if (known && body.addOptions?.searchForNewAlbum) search(album)
        return send(album, 201)
      }
      case 'PUT /album/monitor': return send([], 202)
      case 'POST /command':
        if (body.name === 'AlbumSearch') libAlbums.filter((a) => body.albumIds.includes(a.id)).forEach(search)
        return send({ id: 1 }, 201)
      default: return send({ message: `Mock kennt ${req.method} ${path} nicht` }, 404)
    }
  })
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)))
}

export const catalog = { artists: catalogArtists, albums: catalogAlbums }
