import { createServer, type Server } from 'node:http'
import { BARCODES } from './deezer.ts'
import { catalog } from './lidarr.ts'

/** Nachbau der benutzten MusicBrainz-Aufrufe, mit denselben Künstlern und IDs wie das nachgebaute Lidarr. */

const release = (id: string) => id.replace(/^0{8}/, '11111111')
const group = (a: any) => ({
  id: a.foreignAlbumId, title: a.title, 'primary-type': a.albumType, 'secondary-types': a.title.includes('Live') ? ['Live'] : [],
  'first-release-date': a.releaseDate.slice(0, 10), disambiguation: '',
})
const credits = (a: any) => [{ name: a.artistName, joinphrase: '', artist: { id: a.foreignArtistId, name: a.artistName } }]

/** Früherer Name, der nur noch auf alten Veröffentlichungen steht, wie bei jemandem, der sich umbenannt hat */
const FORMER = { name: 'TJ_Kante', now: 'Hafenkante' }

/** Aufnahmen mit Rollen. Die erste passt zur Testmusik, bei der zweiten steht der Producer in der Datei als Künstler. */
const person = (name: string) => ({ id: `p-${name}`, name })
const rel = (type: string, name: string, attributes: string[] = []) => ({ type, attributes, 'target-type': 'artist', 'target-credit': '', artist: person(name) })
export const RECORDINGS: Record<string, any> = {
  '22222222-0000-4000-8000-000000000001': {
    id: '22222222-0000-4000-8000-000000000001', title: 'Nachtschicht', length: 2000,
    'artist-credit': [{ name: 'Kante', joinphrase: ' feat. ', artist: person('Kante') }, { name: 'Mira Sol', joinphrase: '', artist: person('Mira Sol') }],
    relations: [rel('producer', 'Beatwerk'), rel('producer', 'Karla', ['co']), rel('mix', 'Ole Pult'), { type: 'performance', 'target-type': 'work', attributes: [], work: { title: 'Nachtschicht', relations: [rel('composer', 'Kante'), rel('lyricist', 'Kante')] } }],
  },
}

export const mbCalls: { path: string; agent: string }[] = []
/** Auf `true` antwortet alles mit 503, wie bei zu vielen Anfragen. */
export const mbState = { busy: false }

export function startMusicBrainz(port: number): Promise<Server> {
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x')
    mbCalls.push({ path: url.pathname + url.search, agent: req.headers['user-agent'] ?? '' })
    const send = (data: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    if (mbState.busy) return send({ error: 'rate limit' }, 503)
    const [kind, id] = url.pathname.replace('/ws/2/', '').split('/')
    const q = url.searchParams
    if (kind === 'release' && !id) {
      const hit = Object.entries(BARCODES).find(([code]) => q.get('query')!.includes(`barcode:${code}`))
      return send({ releases: hit ? [{ id: 'x', 'release-group': { id: hit[1] } }] : [] })
    }
    if (kind === 'artist' && !id) {
      const name = (q.get('dismax') ? q.get('query')! : /"(.*?)"/.exec(q.get('query') ?? '')?.[1] ?? '').toLowerCase()
      return send({ count: 1, artists: catalog.artists.filter((a) => a.artistName.toLowerCase().includes(name)).map((a) => ({ id: a.foreignArtistId, name: a.artistName, score: 100 })) })
    }
    if (kind === 'artist') {
      const a = catalog.artists.find((x) => x.foreignArtistId === id)
      return a ? send({ id, name: a.artistName, type: 'Group', area: { name: 'Germany' }, 'life-span': { begin: '2019-04', end: null, ended: false }, disambiguation: '' }) : send({ error: 'Not Found' }, 404)
    }
    const credited = /^creditname:"(.*?)"$/.exec(q.get('query') ?? '')?.[1]
    if (credited !== undefined) {
      const albums = credited.toLowerCase() === FORMER.name.toLowerCase() ? catalog.albums.filter((a) => a.artist.artistName === FORMER.now) : []
      return send({ [`${kind}s`]: albums.map((a) => ({ ...group(a), 'artist-credit': [{ ...credits(a.artist)[0], name: FORMER.name }] })) })
    }
    if (kind === 'release-group' && q.get('dismax')) {
      const words = q.get('query')!.toLowerCase().split(/\s+/)
      return send({ 'release-groups': catalog.albums.filter((a) => words.some((w) => `${a.artist.artistName} ${a.title}`.toLowerCase().includes(w))).slice(0, 12).map((a) => ({ ...group(a), 'artist-credit': credits(a.artist) })) })
    }
    if (kind === 'release-group' && q.get('query')) {
      const all = [...q.get('query')!.matchAll(/(\w+):"((?:[^"\\]|\\.)*)"/g)].map((m) => [m[1]!, m[2]!.toLowerCase()] as const)
      const [titles, names] = [all.filter(([f]) => f === 'releasegroup').map(([, v]) => v), all.filter(([f]) => f !== 'releasegroup').map(([, v]) => v)]
      return send({ 'release-groups': catalog.albums.filter((a) => titles.includes(a.title.toLowerCase()) && names.includes(a.artist.artistName.toLowerCase())).map((a) => ({ ...group(a), 'artist-credit': credits(a.artist) })) })
    }
    if (kind === 'recording' && id) return RECORDINGS[id] ? send(RECORDINGS[id]) : send({ error: 'Not Found' }, 404)
    if (kind === 'recording') {
      const asked = [...q.get('query')!.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!)
      const own = Object.values(RECORDINGS).filter((x: any) => asked.includes(x.title) && x['artist-credit'].some((c: any) => asked.includes(c.name)))
      if (own.length) return send({ recordings: own.map((x: any) => ({ id: x.id, title: x.title, length: x.length, 'artist-credit': x['artist-credit'] })) })
      // Songs heißen hier „<Album>, Teil 3“
      const [title, ...names] = [...q.get('query')!.matchAll(/(?<!status):"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!)
      const a = catalog.albums.find((x) => title!.startsWith(`${x.title}, Teil`) && names.includes(x.artist.artistName))
      return send({ recordings: a ? [{ id: 'r', title, 'artist-credit': credits(a.artist), releases: [
        { id: 's', title: 'Bunter Mix', status: 'Official', date: '2001', 'artist-credit': [{ name: 'Various Artists' }], 'release-group': { id: 'mix', 'primary-type': 'Album', 'secondary-types': ['Compilation'] } },
        { id: release(a.foreignAlbumId), title: a.title, status: 'Official', date: a.releaseDate.slice(0, 10), 'artist-credit': credits(a.artist), 'release-group': { id: a.foreignAlbumId, title: a.title, 'primary-type': a.albumType } },
      ] }] : [] })
    }
    if (kind === 'release-group' && !id) {
      const all = catalog.albums.filter((a) => a.artist.foreignArtistId === q.get('artist')).map((a) => ({ ...group(a), 'artist-credit': [{ ...credits(a.artist)[0], name: a.artist.artistName === FORMER.now ? FORMER.name : a.artist.artistName }] }))
      return send({ 'release-group-count': all.length, 'release-group-offset': 0, 'release-groups': all.slice(Number(q.get('offset') ?? 0)) })
    }
    if (kind === 'release-group') {
      const a = catalog.albums.find((x) => x.foreignAlbumId === id)
      return a ? send({ ...group(a), 'artist-credit': credits(a.artist), releases: [
        { id: 'bonus', title: a.title, status: 'Official', date: '2030-01-01' }, { id: 'raub', title: a.title, status: 'Bootleg', date: '1990' },
        { id: release(id!), title: a.title, status: 'Official', date: a.releaseDate.slice(0, 10) },
      ] }) : send({ error: 'Not Found' }, 404)
    }
    if (kind === 'release') {
      const a = catalog.albums.find((x) => release(x.foreignAlbumId) === id)
      if (!a) return send({ error: 'Not Found' }, 404)
      const count = a.albumType === 'Single' ? 1 : a.albumType === 'EP' ? 4 : 9
      return send({
        id, title: a.title, 'label-info': [{ label: { name: 'Hafenklang' } }],
        media: [{ position: 1, title: '', tracks: Array.from({ length: count }, (_, i) => ({
          position: i + 1, number: String(i + 1), title: `${a.title}, Teil ${i + 1}`, length: i === 1 ? null : 180_000 + i * 11_000,
          'artist-credit': i === 2 ? [{ name: a.artist.artistName, joinphrase: ' feat. ' }, { name: 'Gast', joinphrase: '' }] : credits(a.artist),
          recording: { length: 200_000 },
        })) }],
      })
    }
    return send({ error: 'Not Found' }, 404)
  })
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)))
}
