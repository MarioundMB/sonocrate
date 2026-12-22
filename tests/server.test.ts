import { mkdtempSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { calls, catalog, lidarrState, resetLidarr, startLidarr } from '../mocks/lidarr.ts'
import { deezerAlbums, deezerCalls, deezerState, startDeezer } from '../mocks/deezer.ts'
import { mbCalls, mbState, startMusicBrainz } from '../mocks/musicbrainz.ts'
import { resetNavidrome, startNavidrome } from '../mocks/navidrome.ts'
import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'

let navidrome: Server
let lidarr: Server
let musicbrainz: Server
let deezer: Server
let app: FastifyInstance
const port = (s: Server) => (s.address() as AddressInfo).port
const make = (extra: Record<string, string> = {}) =>
  buildApp(
    loadConfig({
      NAVIDROME_URL: `http://127.0.0.1:${port(navidrome)}/`,
      LIDARR_URL: `http://127.0.0.1:${port(lidarr)}`,
      LIDARR_API_KEY: 'mock-key',
      MUSICBRAINZ_URL: `http://127.0.0.1:${port(musicbrainz)}`,
      DEEZER_URL: `http://127.0.0.1:${port(deezer)}`,
      DATA_DIR: mkdtempSync(join(tmpdir(), 'pk-')),
      ...extra,
    }),
  )

beforeAll(async () => {
  navidrome = await startNavidrome(0)
  lidarr = await startLidarr(0)
  musicbrainz = await startMusicBrainz(0)
  deezer = await startDeezer(0)
})
afterAll(() => {
  navidrome.close()
  lidarr.close()
  musicbrainz.close()
  deezer.close()
})
beforeEach(async () => {
  resetNavidrome()
  resetLidarr()
  app = await make()
  return () => app.close()
})

const login = async (name: string, on = app) => {
  const res = await on.inject({ method: 'POST', url: '/api/login', payload: { username: name, password: name } })
  expect(res.statusCode).toBe(200)
  return { cookie: `${res.cookies[0]!.name}=${res.cookies[0]!.value}` }
}
const album = (title: string) => catalog.albums.find((a) => a.title === title)!.foreignAlbumId as string
const ask = (headers: object, foreignId: string, kind = 'album', on = app) =>
  on.inject({ method: 'POST', url: '/api/requests', headers: headers as any, payload: { kind, foreignId } })

describe('Anmeldung', () => {
  it('lehnt falsche Passwörter ab und sperrt nach acht Versuchen', async () => {
    const bad = () => app.inject({ method: 'POST', url: '/api/login', payload: { username: 'demo', password: 'x' } })
    for (let i = 0; i < 8; i++) expect((await bad()).statusCode).toBe(401)
    expect((await bad()).statusCode).toBe(429)
  })
  it('gibt weder Passwort noch Token an den Browser', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/login', payload: { username: 'demo', password: 'demo' } })
    expect(res.json()).toEqual({ username: 'demo', isAdmin: true, lidarr: true, source: 'navidrome', canImport: false, demo: false })
    expect(res.cookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Lax' })
    expect(Buffer.from(res.cookies[0]!.value, 'base64url').toString()).not.toContain('demo')
  })
  it('verlangt eine gültige Sitzung', async () => {
    for (const url of ['/api/me', '/api/rest/getPlaylists', '/api/rest/stream?id=so-1-1-1', '/api/requests'])
      expect((await app.inject({ url, headers: { cookie: 'sonocrate=kaputt' } })).statusCode).toBe(401)
  })
})

describe('Navidrome-Proxy', () => {
  it('liefert Daten und ignoriert fremde Zugangsparameter', async () => {
    const headers = await login('gast')
    const res = await app.inject({ url: '/api/rest/getAlbum?id=al-1-1&u=demo&t=x&s=y', headers })
    expect(res.json().album.name).toBe('Polarstation')
  })
  it('reicht Range-Anfragen durch, damit Spulen klappt', async () => {
    const headers = { ...(await login('demo')), range: 'bytes=100-199' }
    const res = await app.inject({ url: '/api/rest/stream?id=so-1-1-1', headers })
    expect(res.statusCode).toBe(206)
    expect(res.rawPayload.length).toBe(100)
    expect(res.headers['content-range']).toMatch(/^bytes 100-199\//)
  })
  it('liefert auch SVG-Cover aus', async () => {
    const res = await app.inject({ url: '/api/rest/getCoverArt?id=al-1-1&size=96', headers: await login('demo') })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('image/svg+xml')
  })
  it('meldet 404 bei fehlenden Songs statt JSON als Audio', async () => {
    const headers = await login('demo')
    expect((await app.inject({ url: '/api/rest/stream?id=nix', headers })).statusCode).toBe(404)
  })
  it('sperrt unbekannte Endpunkte und schreibende Aufrufe per GET', async () => {
    const headers = await login('demo')
    for (const m of ['createUser', 'deletePlaylist?id=pl-1', 'star?id=so-1-1-1'])
      expect((await app.inject({ url: `/api/rest/${m}`, headers })).statusCode).toBe(404)
  })
  it('hängt mehrere Songs an eine Playlist an', async () => {
    const headers = await login('demo')
    await app.inject({ method: 'POST', url: '/api/rest/updatePlaylist', headers, payload: { playlistId: 'pl-1', songIdToAdd: ['so-1-1-1', 'so-1-1-2'] } })
    const res = await app.inject({ url: '/api/rest/getPlaylist?id=pl-1', headers })
    expect(res.json().playlist.entry).toHaveLength(6)
  })
})

describe('Lidarr-Anfragen', () => {
  it('schickt Anfragen von Admins sofort weiter und überwacht nur dieses Album', async () => {
    const headers = await login('demo')
    const res = await ask(headers, album('Signal Lost'))
    expect(res.statusCode).toBe(201)
    expect(res.json().decision).toBe('approved')
    const post = calls.find((c) => c.path === '/album')!
    expect(post.body).toMatchObject({
      monitored: true,
      addOptions: { searchForNewAlbum: true },
      artist: { rootFolderPath: '/music', qualityProfileId: 1, metadataProfileId: 1, addOptions: { monitor: 'none' } },
    })
    const list = await app.inject({ url: '/api/requests', headers })
    expect(list.json().items[0].status).toBe('searching')
  })
  it('hält Anfragen von Gästen zurück, bis ein Admin freigibt', async () => {
    const guest = await login('gast')
    const admin = await login('demo')
    const row = (await ask(guest, album('Ebbe'))).json()
    expect(row.status).toBe('pending')
    expect(calls).toHaveLength(0)
    const approve = (headers: object) => app.inject({ method: 'POST', url: `/api/requests/${row.id}/approve`, headers: headers as any })
    expect((await approve(guest)).statusCode).toBe(403)
    expect((await approve(admin)).json().decision).toBe('approved')
    expect(calls.map((c) => c.path)).toContain('/album')
  })
  it('zeigt Gästen nur die eigenen Anfragen', async () => {
    await ask(await login('demo'), album('Flut'))
    const res = await app.inject({ url: '/api/requests', headers: await login('gast') })
    expect(res.json().items).toEqual([])
  })
  it('verhindert doppelte und ungültige Anfragen', async () => {
    const headers = await login('demo')
    const [a, b] = await Promise.all([ask(headers, album('Flut')), ask(headers, album('Flut'))])
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409])
    expect((await ask(headers, '../../system/shutdown')).statusCode).toBe(400)
  })
  it('sucht erneut, wenn das Album schon in Lidarr ist', async () => {
    const headers = await login('demo')
    const row = (await ask(headers, album('Flut'))).json()
    await app.inject({ method: 'DELETE', url: `/api/requests/${row.id}`, headers })
    calls.length = 0
    await ask(headers, album('Flut'))
    expect(calls.map((c) => c.path)).toEqual(['/album/monitor', '/command'])
  })
  it('fügt ganze Künstler hinzu', async () => {
    const headers = await login('demo')
    const id = catalog.artists.find((a) => a.artistName === 'Hafenkante')!.foreignArtistId
    await ask(headers, id, 'artist')
    expect(calls[0]).toMatchObject({ path: '/artist', body: { addOptions: { monitor: 'all', searchForMissingAlbums: true } } })
  })
  it('meldet einen falschen API-Key und lässt sich ohne Lidarr betreiben', async () => {
    const off = await make({ LIDARR_API_KEY: 'falsch' })
    const res = await ask(await login('demo', off), album('Flut'), 'album', off)
    expect(res.statusCode).toBe(502)
    expect(res.json().error).toContain('API-Key')
    await off.close()
    const none = await make({ LIDARR_URL: '' })
    expect((await none.inject({ url: '/api/me', headers: await login('demo', none) })).json().lidarr).toBe(false)
    await none.close()
  })
})

describe('Lidarr in der App einrichten', () => {
  const put = (headers: object, payload: object, on = app) => on.inject({ method: 'PUT', url: '/api/lidarr/config', headers: headers as any, payload })
  it('verbindet, übernimmt sofort und lässt sich wieder trennen', async () => {
    const on = await make({ LIDARR_URL: '', LIDARR_API_KEY: '' })
    const admin = await login('demo', on)
    const guest = await login('gast', on)
    const url = `http://127.0.0.1:${port(lidarr)}/`
    const me = async (h: object) => (await on.inject({ url: '/api/me', headers: h as any })).json().lidarr
    expect(await me(guest)).toBe(false)
    expect((await put(guest, { url, apiKey: 'mock-key' }, on)).statusCode).toBe(403)
    expect((await put(admin, { url, apiKey: 'falsch' }, on)).json().error).toContain('API-Key')
    expect((await put(admin, { url: 'file:///etc/passwd', apiKey: 'x' }, on)).statusCode).toBe(400)
    const test = await on.inject({ method: 'POST', url: '/api/lidarr/test', headers: admin, payload: { url, apiKey: 'mock-key' } })
    expect(test.json()).toMatchObject({ version: '2.9.0', rootFolders: ['/music'], qualityProfiles: [{ id: 1, name: 'Lossless' }] })
    expect((await put(admin, { url, apiKey: 'mock-key', autoApprove: true }, on)).statusCode).toBe(200)
    expect(await me(guest)).toBe(true)
    const config = await on.inject({ url: '/api/lidarr/config', headers: admin })
    expect(config.json()).toMatchObject({ connected: true, fromEnv: false, autoApprove: true })
    expect(config.body).not.toContain('mock-key')
    expect((await ask(guest, album('Ebbe'), 'album', on)).json().decision).toBe('approved')
    // Schlüssel behalten geht nur bei gleicher Adresse
    expect((await put(admin, { url }, on)).statusCode).toBe(200)
    expect((await put(admin, { url: 'http://127.0.0.1:1' }, on)).json().error).toBe('Der API-Key fehlt')
    await on.inject({ method: 'DELETE', url: '/api/lidarr/config', headers: admin })
    expect(await me(guest)).toBe(false)
    expect((await on.inject({ url: '/api/requests', headers: guest })).statusCode).toBe(404)
    await on.close()
  })
  it('trennt auch ein Lidarr aus der .env', async () => {
    const admin = await login('demo')
    await app.inject({ method: 'DELETE', url: '/api/lidarr/config', headers: admin })
    expect((await app.inject({ url: '/api/me', headers: admin })).json().lidarr).toBe(false)
  })
})

describe('Anmeldung der Handy-App', () => {
  const origin = 'http://localhost'
  it('gibt getrennte Token für Daten und Medien', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/login', payload: { username: 'demo', password: 'demo' }, headers: { 'x-sonocrate-app': '1', origin } })
    expect(res.cookies).toEqual([])
    expect(res.headers['access-control-allow-origin']).toBe(origin)
    const { token, mediaToken } = res.json()
    const as = (t: string) => ({ authorization: `Bearer ${t}` })
    expect((await app.inject({ url: '/api/me', headers: as(token) })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/me', headers: as(mediaToken) })).statusCode).toBe(401)
    const song = (t: string) => app.inject({ url: `/api/rest/stream?id=so-1-1-1&auth=${t}` })
    expect((await song(mediaToken)).statusCode).toBe(200)
    expect((await song(token)).statusCode).toBe(401)
    expect((await app.inject({ url: '/api/me', headers: { cookie: `sonocrate=${token}` } })).statusCode).toBe(401)
  })
  it('lässt nur die App von außen zu und nie mit Cookies', async () => {
    const pre = (from: string) => app.inject({ method: 'OPTIONS', url: '/api/me', headers: { origin: from, 'access-control-request-method': 'GET' } })
    const ok = await pre(origin)
    expect(ok.statusCode).toBe(204)
    expect(ok.headers['access-control-allow-credentials']).toBeUndefined()
    expect((await pre('https://boese.example')).headers['access-control-allow-origin']).toBeUndefined()
  })
})

describe('Ansehen vor dem Anfragen', () => {
  const get = async (h: object, path: string, on = app) => on.inject({ url: `/api/discover/${path}`, headers: h as any })
  const artist = (name: string) => catalog.artists.find((a) => a.artistName === name)!.foreignArtistId as string
  it('zeigt Künstler mit allen Alben und dem Stand', async () => {
    const h = await login('demo')
    await ask(h, album('Static Bloom'))
    const res = (await get(h, `artist/${artist('Velvet Antenna')}`)).json()
    expect(res).toMatchObject({ name: 'Velvet Antenna', country: 'Germany', from: '2019-04', requested: null, more: false })
    expect(res.groups.map((g: any) => [g.title, g.year, g.kind])).toEqual([['Signal Lost', 2026, 'album'], ['Static Bloom', 2023, 'album'], ['Dial Tone', 2022, 'ep']])
    expect(res.groups[1]).toMatchObject({ requested: 'approved', inLidarr: true, libraryId: null })
    expect(res.groups[0]).toMatchObject({ requested: null, inLidarr: false })
  })
  it('zeigt Titelliste und Laufzeiten der ersten offiziellen Auflage', async () => {
    const res = (await get(await login('gast'), `album/${album('Ebbe')}`)).json()
    expect(res).toMatchObject({ title: 'Ebbe', artist: 'Hafenkante', artistId: artist('Hafenkante'), year: 2024, label: 'Hafenklang' })
    expect(res.discs[0].tracks).toHaveLength(9)
    expect(res.discs[0].tracks[0]).toEqual({ number: '1', title: 'Ebbe, Teil 1', seconds: 180 })
    expect(res.discs[0].tracks[1].seconds).toBe(200)
    expect(res.discs[0].tracks[2].artist).toBe('Hafenkante feat. Gast')
  })
  it('erkennt, was schon in der Bibliothek steht', async () => {
    const h = await login('gast')
    const id = (await get(h, 'find?artist=nordlicht%20kollektiv')).json().id
    expect(id).toBe(artist('Nordlicht Kollektiv'))
    expect((await get(h, 'find?artist=Nordlicht')).statusCode).toBe(404)
    const own = catalog.albums.find((a) => a.title === 'Mitternachtssonne')!
    own.title = 'Polarstation (Deluxe Edition)'
    const fresh = await make()
    const res = (await get(await login('gast', fresh), `artist/${id}`, fresh)).json()
    own.title = 'Mitternachtssonne'
    expect(res.groups[0].libraryId).toBe('al-1-1')
    await fresh.close()
  })
  it('fragt MusicBrainz nur einmal, meldet sich mit Namen und übersteht Ausfälle', async () => {
    const h = await login('gast')
    const url = `artist/${artist('Hafenkante')}`
    mbCalls.length = 0
    await Promise.all([get(h, url), get(h, url)])
    await get(h, url)
    expect(mbCalls).toHaveLength(2)
    expect(mbCalls[0]!.agent).toMatch(/^Sonocrate\/\S+ \( https:\/\/\S+ \)$/)
    mbState.busy = true
    expect((await get(h, url)).statusCode).toBe(200)
    const other = await get(h, `artist/${artist('Marla Venn')}`)
    mbState.busy = false
    expect(other.statusCode).toBe(503)
    expect(other.json().error).toContain('überlastet')
  })
  it('zeigt über Deezer, was MusicBrainz nicht kennt', async () => {
    const h = await login('gast')
    const items = (await get(h, 'search?term=doina%20lunca')).json().items
    expect(items.map((i: any) => [i.kind, i.foreignId, i.title])).toEqual([
      ['artist', 'dz-501', 'Doina Lunca'], ['artist', 'dz-502', 'Doina Luncă'],
      ['album', 'dz-9001', 'Drumul spre casă'], ['album', 'dz-9002', 'Lună plină'], ['album', 'dz-9003', 'Lună plină'],
    ])
    // Leere Bilder sind bei Deezer graue Platzhalter.
    expect(items[1].cover).toBeUndefined()
    // Aus der Bibliothek: Kennt MusicBrainz den Künstler nicht, geht es zu Deezer, dort zum bekannteren Namensvetter.
    expect((await get(h, 'find?artist=Doina%20Lunca')).json()).toEqual({ id: 'dz-501' })
    expect((await get(h, 'find?artist=Hafenkante')).json().id).toBe(artist('Hafenkante'))
    expect((await get(h, 'find?in=deezer&artist=Hafenkante')).json()).toEqual({ id: 'dz-503' })
    const a = (await get(h, 'artist/dz-501')).json()
    expect(a.groups.map((g: any) => [g.title, g.year, g.kind])).toEqual([['Lună plină', 2024, 'single'], ['Drumul spre casă', 2021, 'album']])
    const b = (await get(h, 'album/dz-9001')).json()
    expect(b).toMatchObject({ artist: 'Doina Lunca', artistId: 'dz-501', label: 'Casa de Discuri', year: 2021, libraryId: null })
    expect(b.discs.map((d: any) => d.tracks.length)).toEqual([2, 2])
    expect(b.discs[0].tracks[1]).toEqual({ number: '2', title: 'Drumul spre casă, Teil 2', artist: 'Gast', seconds: 181 })
  })
  it('findet zu Deezer-Alben den Eintrag für Lidarr, aber nie einen falschen', async () => {
    const h = await login('demo')
    expect((await get(h, 'match/dz-9004')).json()).toEqual({ id: album('Ebbe'), requested: null })
    // Anderer Titel, gleicher Strichcode
    expect((await get(h, 'match/dz-9005')).json().id).toBe(album('Flut'))
    expect((await get(h, 'match/dz-9001')).json()).toEqual({ id: null, requested: null })
    // Eine Single, die so heißt wie das Album
    const ebbe = deezerAlbums.find((x) => x.id === 9004)!
    ebbe.record_type = 'single'
    const fresh = await make()
    expect((await get(await login('demo', fresh), 'match/dz-9004', fresh)).json().id).toBeNull()
    ebbe.record_type = 'album'
    await fresh.close()
    // Nochmal prüfen fragt wirklich neu.
    mbCalls.length = 0
    await get(h, 'match/dz-9001')
    expect(mbCalls).toHaveLength(0)
    await get(h, 'match/dz-9001?fresh=1')
    expect(mbCalls.length).toBeGreaterThan(0)
    // Lidarr versteht diese IDs nicht, also geht so etwas nie an ihn.
    calls.length = 0
    expect((await ask(h, 'dz-9001')).statusCode).toBe(422)
    expect((await ask(h, 'dz-501', 'artist')).statusCode).toBe(400)
    expect(calls.filter((c) => c.path === '/album')).toHaveLength(0)
  })
  it('legt MusicBrainz und Deezer zusammen, ohne etwas doppelt zu zeigen', async () => {
    const h = await login('gast')
    const a = (await get(h, `artist/${artist('Hafenkante')}`)).json()
    expect(a.deezer).toBe('dz-503')
    expect(a.groups.filter((g: any) => g.title === 'Ebbe')).toHaveLength(1)
    expect(a.groups.find((g: any) => g.title === 'Gezeiten (Deluxe)').id).toBe('dz-9005')
    // Kein gemeinsames Album: vielleicht nur ein Namensvetter, dann bleibt er weg.
    expect((await get(h, `artist/${artist('Marla Venn')}`)).json().deezer).toBeUndefined()
  })
  it('findet einzelne Songs und fragt Deezer-Treffer direkt aus der Suche an', async () => {
    const fresh = await make()
    const h = await login('demo', fresh)
    const items = (await get(h, 'search?term=hafenkante%20teil%203', fresh)).json().items
    expect(items).toMatchObject([
      { kind: 'album', foreignId: 'dz-9004', title: 'Ebbe, Teil 3', albumType: 'Song', from: 'Ebbe', requested: null },
      { kind: 'album', foreignId: 'dz-9005', title: 'Gezeiten (Deluxe), Teil 3', from: 'Gezeiten (Deluxe)' },
    ])
    const row = await ask(h, 'dz-9004', 'album', fresh)
    expect(row.statusCode).toBe(201)
    expect(row.json()).toMatchObject({ foreignId: album('Ebbe'), title: 'Ebbe' })
    expect((await get(h, 'search?term=hafenkante%20teil%203', fresh)).json().items[0].requested).toBe('approved')
    expect((await ask(h, 'dz-9004', 'album', fresh)).statusCode).toBe(409)
    await fresh.close()
  })
  const bulk = async (h: object, id: string, kind: string) => {
    const res = await app.inject({ method: 'POST', url: `/api/discover/artist/${id}/request`, headers: h as any, payload: { kind } })
    if (res.statusCode !== 202) return res
    for (;;) {
      const s = (await get(h, `artist/${id}/request`)).json()[kind]
      if (!s.running) return s
      await new Promise((r) => setTimeout(r, 20))
    }
  }
  it('fragt alle Alben oder Singles eines Künstlers auf einmal an', async () => {
    const h = await login('demo')
    const kante = artist('Hafenkante')
    expect(await bulk(h, kante, 'album')).toMatchObject({ total: 3, added: 2, unknown: 0, error: null })
    expect((await bulk(h, kante, 'album')).statusCode).toBe(400)
    // Dieselben Alben über Deezer sind schon angefragt.
    await get(h, 'match/dz-9004')
    expect((await get(h, 'artist/dz-503')).json().groups.find((g: any) => g.title === 'Ebbe').requested).toBe('approved')
    // Ohne Plugin bleibt übrig, was MusicBrainz nicht kennt.
    expect(await bulk(h, 'dz-501', 'single')).toMatchObject({ total: 1, added: 0, unknown: 1 })
    expect((await bulk(h, 'dz-501', 'live')).statusCode).toBe(400)
    expect((await bulk({}, 'dz-501', 'single')).statusCode).toBe(401)
    // Gäste kommen nicht über ihre Obergrenze.
    const small = await make({ MAX_OPEN_REQUESTS: '1' })
    const g = await login('gast', small)
    await small.inject({ method: 'POST', url: `/api/discover/artist/${artist('Velvet Antenna')}/request`, headers: g, payload: { kind: 'album' } })
    await new Promise((r) => setTimeout(r, 300))
    expect((await small.inject({ url: '/api/requests', headers: g })).json().items).toHaveLength(1)
    await small.close()
  })
  it('gibt Deezer-Alben direkt an Lidarr, wenn dort das Plugin läuft', async () => {
    const h = await login('demo')
    expect((await ask(h, '9001@deezer')).statusCode).toBe(409)
    lidarrState.deezer = true
    const fresh = await make()
    const d = await login('demo', fresh)
    expect((await get(d, 'match/dz-9001', fresh)).json()).toEqual({ id: '9001@deezer', requested: null })
    // Was MusicBrainz kennt, läuft weiter darüber.
    expect((await get(d, 'match/dz-9004', fresh)).json().id).toBe(album('Ebbe'))
    calls.length = 0
    expect((await ask(d, '9001@deezer', 'album', fresh)).json()).toMatchObject({ title: 'Drumul spre casă', artist: 'Doina Lunca', year: 2021, status: 'searching' })
    const post = calls.find((c) => c.path === '/album')!.body
    expect(post).toMatchObject({ foreignAlbumId: '9001@deezer', monitored: true, artist: { foreignArtistId: '501@deezer', artistName: 'Doina Lunca', rootFolderPath: '/music', addOptions: { monitor: 'none', albumsToMonitor: ['9001@deezer'] } } })
    expect((await get(d, 'artist/dz-501', fresh)).json().groups.find((g: any) => g.id === 'dz-9001').requested).toBe('approved')
    // Steht der Künstler schon über MusicBrainz in Lidarr, bekommt der von Deezer einen eigenen Ordner.
    await ask(d, album('Ebbe'), 'album', fresh)
    calls.length = 0
    await ask(d, '9005@deezer', 'album', fresh)
    expect(calls.find((c) => c.path === '/album')!.body.artist).toMatchObject({ path: '/music/Hafenkante (Deezer)' })
    for (const bad of ['9001@deezer/..', 'x@deezer', '@deezer']) expect((await ask(d, bad, 'album', fresh)).statusCode).toBe(400)
    expect((await ask(d, '501@deezer', 'artist', fresh)).statusCode).toBe(400)
    const config = (await fresh.inject({ url: '/api/lidarr/config', headers: d })).json()
    expect(config).toMatchObject({ knowsDeezer: true, hidesSingles: true })
    await fresh.close()
  })
  it('kommt mit Deezers Fehlern klar und bleibt höflich', async () => {
    const h = await login('gast')
    expect((await get(h, 'album/dz-1')).statusCode).toBe(404)
    for (const bad of ['album/dz-', 'album/dz-1x', 'album/dz-1%2F..', 'match/123']) expect((await get(h, bad)).statusCode).toBe(400)
    deezerCalls.length = 0
    deezerState.quota = 1
    expect((await get(h, 'artist/dz-503')).statusCode).toBe(200)
    await get(h, 'artist/dz-503')
    expect(deezerCalls).toHaveLength(3)
    expect((await get({}, 'search?term=doina')).statusCode).toBe(401)
    const without = await make({ LIDARR_URL: '', LIDARR_API_KEY: '' })
    const g = await login('gast', without)
    for (const path of ['search?term=doina', 'artist/dz-501', 'match/dz-9001']) expect((await get(g, path, without)).statusCode).toBe(404)
    await without.close()
  })
  it('gibt es nur mit Anmeldung, mit Lidarr und mit gültiger ID', async () => {
    const url = `artist/${artist('Hafenkante')}`
    expect((await get({}, url)).statusCode).toBe(401)
    const h = await login('gast')
    for (const bad of ['artist/..%2F..%2Fuser', 'album/123']) expect((await get(h, bad)).statusCode).toBe(400)
    expect((await get(h, 'artist/00000000-0000-4000-8000-999999999999')).statusCode).toBe(404)
    const without = await make({ LIDARR_URL: '', LIDARR_API_KEY: '' })
    const g = await login('gast', without)
    for (const path of [url, `album/${album('Ebbe')}`, 'find?artist=Hafenkante']) expect((await get(g, path, without)).statusCode).toBe(404)
    await without.close()
  })
})
