import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'

/** Nachbau der benutzten Subsonic-Endpunkte mit erfundener Musik. Nur für Entwicklung und Tests. */

const USERS: Record<string, { password: string; admin: boolean }> = {
  demo: { password: 'demo', admin: true },
  gast: { password: 'gast', admin: false },
}

export const ARTISTS: [name: string, genre: string, albums: [title: string, year: number, tracks: string[]][]][] = [
  ['Nordlicht Kollektiv', 'Electronic', [
    ['Polarstation', 2024, ['Ankunft', 'Unter Null', 'Funkstille', 'Schneeblind', 'Morgen um vier', 'Rückweg']],
    ['Kaltes Neon', 2021, ['Leuchtreklame', 'Linie 9', 'Regen auf Glas', 'Nachtschicht', 'Kaltes Neon']],
  ]],
  ['Marla Venn', 'Indie', [
    ['Kleine Fluchten', 2025, ['Balkon', 'Postkarten', 'Halb so wild', 'Umzugskartons', 'Sonntag, spät', 'Fahrtwind', 'Kleine Fluchten']],
    ['Zimmer 14', 2022, ['Check-in', 'Dünne Wände', 'Minibar', 'Zimmer 14']],
  ]],
  ['The Copper Foxes', 'Rock', [
    ['Rust & Honey', 2023, ['Backroad Gospel', 'Honey', 'Seven Dollar Guitar', 'Rust', 'Last Diner Open']],
  ]],
  ['Oktavia Brandt Trio', 'Jazz', [
    ['Blaue Stunde', 2019, ['Viertel nach neun', 'Blaue Stunde', 'Samt', 'Der lange Heimweg']],
  ]],
  ['DJ Umlaut', 'House', [
    ['Ä Ö Ü', 2024, ['Äther', 'Ölfilm', 'Übermorgen', 'Doppelpunkt']],
  ]],
  ['Sable Harbor', 'Ambient', [
    ['Tidelines', 2020, ['Low Water', 'Salt Lines', 'Harbor Lights', 'Fog Signal', 'High Water']],
  ]],
]

const PALETTE = ['#c2410c', '#0f766e', '#7c3aed', '#1d4ed8', '#be185d', '#4d7c0f', '#b45309', '#0e7490']
const DURATION = 24

type Song = Record<string, any>
const albums: any[] = []
const artists: any[] = []
const songs: Song[] = []
let starred = new Map<string, string>()
let playlists: { id: string; name: string; comment: string; owner: string; songs: string[]; changed: string }[] = []
export const scrobbles: { id: string; submission: string }[] = []

ARTISTS.forEach(([name, genre, list], ai) => {
  const artistId = `ar-${ai + 1}`
  artists.push({ id: artistId, name, albumCount: list.length, coverArt: `al-${ai + 1}-1` })
  list.forEach(([title, year, tracks], bi) => {
    const id = `al-${ai + 1}-${bi + 1}`
    albums.push({
      id, name: title, artist: name, artistId, year, genre, coverArt: id, songCount: tracks.length,
      duration: tracks.length * DURATION, created: `${year}-05-0${bi + 1}T10:00:00Z`,
    })
    tracks.forEach((t, ti) =>
      songs.push({
        id: `so-${ai + 1}-${bi + 1}-${ti + 1}`, title: t, album: title, albumId: id, artist: name, artistId,
        track: ti + 1, year, genre, coverArt: id, duration: DURATION, suffix: 'flac', contentType: 'audio/flac',
        bitRate: 912, replayGain: { trackGain: -9 + ((ti * 5 + ai) % 10), trackPeak: 0.6 }, playCount: (ti * 7 + ai * 3) % 40,
      }),
    )
  })
})

export function resetNavidrome() {
  starred = new Map([['so-2-1-1', '2026-11-02T10:00:00Z'], ['so-1-1-2', '2026-11-20T10:00:00Z'], ['so-3-1-2', '2026-12-01T10:00:00Z']])
  playlists = [
    { id: 'pl-1', name: 'Feierabend', comment: 'Runterkommen nach der Schicht', owner: 'demo', songs: ['so-4-1-2', 'so-6-1-1', 'so-2-1-3', 'so-1-2-3'], changed: '2026-12-10T10:00:00Z' },
    { id: 'pl-2', name: 'Autobahn', comment: '', owner: 'demo', songs: ['so-3-1-1', 'so-5-1-3', 'so-1-1-1', 'so-3-1-5', 'so-2-1-6'], changed: '2026-12-14T10:00:00Z' },
  ]
  scrobbles.length = 0
}
resetNavidrome()

const withStar = <T extends { id: string }>(x: T) => (starred.has(x.id) ? { ...x, starred: starred.get(x.id) } : x)
const song = (id: string) => withStar(songs.find((s) => s.id === id)! as Song & { id: string })
const playlistInfo = (p: (typeof playlists)[number]) => ({
  id: p.id, name: p.name, comment: p.comment, owner: p.owner, public: false, songCount: p.songs.length,
  duration: p.songs.length * DURATION, changed: p.changed, coverArt: p.songs[0] ? song(p.songs[0]).coverArt : undefined,
})

/** Kurzer, ruhiger Akkord als WAV. Die Tonhöhe hängt vom Song ab. */
const wavs = new Map<string, Buffer>()
function wav(id: string): Buffer {
  const cached = wavs.get(id)
  if (cached) return cached
  const rate = 8000
  const n = rate * DURATION
  const seed = [...id].reduce((a, c) => a + c.charCodeAt(0), 0)
  const root = 196 * 2 ** ((seed % 12) / 12)
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) {
    const t = i / rate
    const env = Math.min(1, t * 4, (DURATION - t) * 4)
    const v = Math.sin(6.283 * root * t) + 0.6 * Math.sin(6.283 * root * 1.26 * t) + 0.5 * Math.sin(6.283 * root * 1.5 * t)
    buf.writeInt16LE(Math.round(v * env * 4000), 44 + i * 2)
  }
  wavs.set(id, buf)
  return buf
}

function coverSvg(id: string): string {
  const i = Math.max(0, albums.findIndex((a) => a.id === id))
  const a = PALETTE[i % PALETTE.length]
  const b = PALETTE[(i + 3) % PALETTE.length]
  const shapes = [
    `<circle cx="150" cy="150" r="95" fill="${b}"/><circle cx="150" cy="150" r="45" fill="${a}"/>`,
    `<path d="M0 220 L100 90 L170 180 L220 120 L300 230 V300 H0Z" fill="${b}"/>`,
    [0, 1, 2, 3, 4].map((k) => `<rect x="${30 + k * 50}" y="${60 + ((k * 47) % 110)}" width="28" height="300" fill="${b}"/>`).join(''),
    `<rect x="70" y="70" width="160" height="160" transform="rotate(45 150 150)" fill="${b}"/>`,
  ][i % 4]
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300" width="300" height="300"><rect width="300" height="300" fill="${a}"/>${shapes}</svg>`
}

const shuffle = <T>(x: T[]) => [...x].map((v) => [Math.random(), v] as const).sort((a, b) => a[0] - b[0]).map((v) => v[1])
const list = (q: URLSearchParams, k: string) => q.getAll(k)
class SubsonicError extends Error {
  constructor(public code: number, message: string) { super(message) }
}
const must = <T>(v: T | undefined): T => {
  if (!v) throw new SubsonicError(70, 'data not found')
  return v
}

function handle(method: string, q: URLSearchParams, user: string): object {
  const id = q.get('id') ?? ''
  switch (method) {
    case 'ping': return {}
    case 'getUser': return { user: { username: user, adminRole: USERS[user]!.admin } }
    case 'getAlbumList2': {
      const type = q.get('type')
      let out = albums
      if (type === 'newest') out = [...albums].sort((a, b) => b.created.localeCompare(a.created))
      if (type === 'recent') out = albums.slice(1, 7)
      if (type === 'frequent') out = [...albums].reverse()
      if (type === 'random') out = shuffle(albums)
      if (type === 'alphabeticalByName') out = [...albums].sort((a, b) => a.name.localeCompare(b.name))
      if (type === 'byGenre') out = albums.filter((a) => a.genre === q.get('genre'))
      const off = Number(q.get('offset') ?? 0)
      return { albumList2: { album: out.slice(off, off + Number(q.get('size') ?? 10)).map(withStar) } }
    }
    case 'getAlbum': {
      const a = must(albums.find((x) => x.id === id))
      return { album: { ...withStar(a), song: songs.filter((s) => s.albumId === id).map((s) => song(s.id)) } }
    }
    case 'getArtists': {
      const idx = new Map<string, any[]>()
      for (const a of artists) idx.set(a.name[0], [...(idx.get(a.name[0]) ?? []), a])
      return { artists: { index: [...idx].sort().map(([name, artist]) => ({ name, artist })) } }
    }
    case 'getArtist': {
      const a = must(artists.find((x) => x.id === id))
      return { artist: { ...withStar(a), album: albums.filter((x) => x.artistId === id).map(withStar) } }
    }
    case 'getArtistInfo2': return { artistInfo2: { biography: 'Erfundener Beispieltext für die Entwicklung.', similarArtist: artists.filter((a) => a.id !== id).slice(0, 4) } }
    case 'getTopSongs': {
      const top = songs.filter((s) => s.artist === q.get('artist')).sort((a, b) => b.playCount - a.playCount)
      return { topSongs: { song: top.slice(0, Number(q.get('count') ?? 10)).map((s) => song(s.id)) } }
    }
    case 'getSimilarSongs2': return { similarSongs2: { song: shuffle(songs).slice(0, 12).map((s) => song(s.id)) } }
    case 'getRandomSongs': return { randomSongs: { song: shuffle(songs).slice(0, Number(q.get('size') ?? 10)).map((s) => song(s.id)) } }
    case 'getGenres': return { genres: { genre: ARTISTS.map(([, g]) => ({ value: g, albumCount: albums.filter((a) => a.genre === g).length, songCount: songs.filter((s) => s.genre === g).length })) } }
    case 'getStarred2': return { starred2: {
      song: songs.filter((s) => starred.has(s.id)).map((s) => song(s.id)),
      album: albums.filter((a) => starred.has(a.id)).map(withStar), artist: artists.filter((a) => starred.has(a.id)).map(withStar) } }
    case 'search3': {
      const term = (q.get('query') ?? '').toLowerCase()
      const hit = (...s: string[]) => s.some((x) => x.toLowerCase().includes(term))
      return { searchResult3: {
        artist: artists.filter((a) => hit(a.name)), album: albums.filter((a) => hit(a.name, a.artist)).map(withStar),
        song: songs.filter((s) => hit(s.title, s.artist, s.album)).slice(Number(q.get('songOffset') ?? 0), Number(q.get('songOffset') ?? 0) + Number(q.get('songCount') ?? 20)).map((s) => song(s.id)) } }
    }
    case 'getPlaylists': return { playlists: { playlist: playlists.map(playlistInfo) } }
    case 'getPlaylist': {
      const p = must(playlists.find((x) => x.id === id))
      return { playlist: { ...playlistInfo(p), entry: p.songs.map(song) } }
    }
    case 'createPlaylist': {
      const p = { id: `pl-${Date.now()}`, name: q.get('name') ?? 'Neu', comment: '', owner: user, songs: list(q, 'songId'), changed: new Date().toISOString() }
      playlists.push(p)
      return { playlist: playlistInfo(p) }
    }
    case 'updatePlaylist': {
      const p = must(playlists.find((x) => x.id === q.get('playlistId')))
      if (q.get('name')) p.name = q.get('name')!
      const drop = new Set(list(q, 'songIndexToRemove').map(Number))
      p.songs = p.songs.filter((_, i) => !drop.has(i)).concat(list(q, 'songIdToAdd'))
      return {}
    }
    case 'deletePlaylist': playlists = playlists.filter((p) => p.id !== id); return {}
    case 'star': case 'unstar':
      for (const k of ['id', 'albumId', 'artistId'])
        for (const v of list(q, k)) method === 'star' ? starred.set(v, new Date().toISOString()) : starred.delete(v)
      return {}
    case 'scrobble': scrobbles.push({ id, submission: q.get('submission') ?? 'true' }); return {}
    case 'getLyricsBySongId': {
      const s = song(id)
      const line = [`Beispielzeile eins aus „${s.title}“`, 'Hier steht sonst dein Songtext', 'Er läuft mit der Musik mit', 'Und springt beim Antippen', 'Ende der Beispielzeilen']
      return { lyricsList: { structuredLyrics: [{ lang: 'de', synced: true, line: line.map((value, i) => ({ start: i * 4000 + 1000, value })) }] } }
    }
    default: throw new SubsonicError(0, `Mock kennt ${method} nicht`)
  }
}

export function startNavidrome(port: number): Promise<Server> {
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x')
    const q = url.searchParams
    const method = url.pathname.replace('/rest/', '').replace(/\.view$/, '')
    const json = (body: object) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ 'subsonic-response': { status: 'ok', version: '1.16.1', type: 'navidrome', openSubsonic: true, ...body } }))
    }
    const user = q.get('u') ?? ''
    const expected = USERS[user] && createHash('md5').update(USERS[user].password + q.get('s')).digest('hex')
    if (!expected || expected !== q.get('t')) return json({ status: 'failed', error: { code: 40, message: 'Wrong username or password' } })

    if (method === 'getCoverArt') {
      res.setHeader('Content-Type', 'image/svg+xml')
      return res.end(coverSvg(q.get('id') ?? ''))
    }
    if (method === 'stream' && songs.some((s) => s.id === q.get('id'))) {
      const data = wav(q.get('id')!)
      const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '')
      res.setHeader('Content-Type', 'audio/wav')
      res.setHeader('Accept-Ranges', 'bytes')
      if (!m) { res.setHeader('Content-Length', data.length); return res.end(data) }
      const from = Number(m[1])
      const to = m[2] ? Number(m[2]) : data.length - 1
      res.statusCode = 206
      res.setHeader('Content-Range', `bytes ${from}-${to}/${data.length}`)
      res.setHeader('Content-Length', to - from + 1)
      return res.end(data.subarray(from, to + 1))
    }
    try {
      json(handle(method, q, user))
    } catch (err) {
      json({ status: 'failed', error: { code: err instanceof SubsonicError ? err.code : 0, message: (err as Error).message } })
    }
  })
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)))
}
