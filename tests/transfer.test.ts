import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startDeezer } from '../mocks/deezer.ts'
import { calls, lidarrState, resetLidarr, startLidarr } from '../mocks/lidarr.ts'
import { startMusicBrainz } from '../mocks/musicbrainz.ts'
import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'
import { plainTitle, sameVersion } from '../server/library/transfers.ts'
import { MusicBrainz } from '../server/musicbrainz.ts'
import { Store } from '../server/store.ts'
import { parsePlaylists } from '../server/playlist-file.ts'

describe('Playlist-Dateien', () => {
  const one = (text: string) => parsePlaylists(text, 'Liste')[0]!.songs
  it('liest Exportify mit Kommas, Anführungszeichen und Millisekunden', () => {
    expect(one('\uFEFF"Track URI","Track Name","Artist URI(s)","Artist Name(s)","Album Name","Album Artist Name(s)","Track Duration (ms)"\r\n"x","Say ""Hi"", Bob","y","Tyler, The Creator","IGOR","Tyler, The Creator","201000"\r\n'))
      .toEqual([{ title: 'Say "Hi", Bob', artist: 'Tyler, The Creator', album: 'IGOR', albumArtist: 'Tyler, The Creator', seconds: 201 }])
  })
  // Dieselben Spalten wie bei Exportify, die Überschriften je nach Sprache
  const spotify = (head: string) => `${head}\n"spotify:track:1","Nacht - Acoustic","spotify:artist:a, spotify:artist:b","Karla, Bert","spotify:album:x","Nacht (Acoustic)","spotify:artist:a","Karla","2025-12-08","https://bild","1","1","195839","","false"\n"spotify:track:2","","spotify:artist:v","","spotify:album:y","","spotify:artist:v","Verschiedene Interpreten","0000","","1","12","0","","false"\n`
  const SONG = { title: 'Nacht - Acoustic', artist: 'Karla, Bert', album: 'Nacht (Acoustic)', albumArtist: 'Karla', seconds: 195.839 }
  it('liest den deutschen Export aus Spotify', () => {
    expect(one(spotify('"Track-URI","Track-Name","Künstler-URI(s)","Künstlername(n)","Album-URI","Album-Name","Album-Künstler-URI(s)","Album-Künstlername(n)","Veröffentlichungsdatum des Albums","Album-Bild-URL","Disc-Nummer","Track-Nummer","Track-Dauer (ms)","Track-Vorschau-URL","Explizit"'))).toEqual([SONG])
  })
  it('liest Spotify-Exporte auch in Sprachen, die es nicht kennt', () => {
    expect(one(spotify('"A1","A2","A3","A4","A5","A6","A7","A8","A9","A10","A11","A12","Długość (ms)","A14","A15"'))).toEqual([SONG])
  })
  it('erfindet keine Songs aus Tabellen, die es nicht versteht', () => {
    expect(() => one('Foo,Bar,Baz,Qux\nx,Nacht - Acoustic,y,z')).toThrow('Spalten')
  })
  it('nimmt Apostrophe und Striche, wie sie kommen', () => {
    expect(plainTitle('Don’t Stay')).toBe(plainTitle("Don't Stay"))
    expect(plainTitle('One‐X')).toBe(plainTitle('One-X'))
  })
  it('trennt mehrere Playlists aus einer TuneMyMusic-Datei', () => {
    expect(parsePlaylists('Track name,Artist name,Album,Playlist name,Type,ISRC\nA,X,,Sommer,Playlist,\nB,Y,Z,Winter,Playlist,\nC,X,,Sommer,Playlist,', 'x').map((l) => [l.name, l.songs.length])).toEqual([['Sommer', 2], ['Winter', 1]])
  })
  it('liest den Export von Apple Music, auch auf Deutsch', () => {
    expect(one('Titel\tDauer\tInterpret\tAlbum\nLied\t3:21\tKarla\tErstes')).toMatchObject([{ title: 'Lied', artist: 'Karla', album: 'Erstes', seconds: 201 }])
  })
  it('liest M3U und einfache Listen', () => {
    expect(one('#EXTM3U\n#EXTINF:123,Karla - Lied\n/musik/Karla - Lied.mp3')).toEqual([{ title: 'Lied', artist: 'Karla', seconds: 123 }])
    expect(one('1. Karla - Lied\nBert – Noch eins - Live\nkeine Ahnung')).toEqual([{ title: 'Lied', artist: 'Karla', seconds: undefined }, { title: 'Noch eins - Live', artist: 'Bert', seconds: undefined }])
  })
  it('erklärt, was nicht geht', () => {
    expect(() => one('')).toThrow('leer')
    expect(() => one('Video ID,Time Added\nabc,2020')).toThrow('Video-Nummern')
    expect(() => one('Track name,Album\na,b')).toThrow('Künstlern')
    expect(() => one('irgendwas')).toThrow('keine Songs')
  })
})

describe('Album zu einem Song', () => {
  it('findet Singles trotz Zusätzen und ungewohnter Schreibweise', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pk-singles-'))
    const server = await startMusicBrainz(0)
    const store = new Store(dir)
    const mb = new MusicBrainz(store, `http://127.0.0.1:${(server.address() as AddressInfo).port}`, 0)
    const find = async (title: string, artist: string, album?: string) => (await mb.albumOf({ title, artists: [artist], album, albumArtists: [artist] }, (a, b) => plainTitle(a) === plainTitle(b)))?.title ?? null
    expect(await find('Fahrtwind', 'Marla Venn', 'Fahrtwind')).toBe('Fahrtwind')
    expect(await find('Fahrtwind - Acoustic', 'Marla Venn', 'Fahrtwind (Reimagined)')).toBe('Fahrtwind')
    expect(await find('Fahrtwind', 'Marla Venn', 'Fahrtwind - Rock')).toBe('Fahrtwind')
    // Ohne Album, und die Songsuche kennt ihn nicht: Dann hilft nur die Liste des Künstlers.
    expect(await find('Fahrtwind', 'Marla Venn')).toBe('Fahrtwind')
    expect(plainTitle('Burn Me Beautiful - Acoustic')).toBe(plainTitle('Burn Me Beautiful (Acoustic)'))
    expect(sameVersion('Burn Me Beautiful - Acoustic', 'Burn Me Beautiful (Acoustic)')).toBe(true)
    expect(sameVersion('Burn Me Beautiful - Acoustic', 'Burn Me Beautiful')).toBe(false)
    expect(await find('Gibt es nicht', 'Marla Venn', 'Auch nicht')).toBeNull()
    expect(await find('Fahrtwind', 'Jemand anderes', 'Fahrtwind')).toBeNull()
    store.close()
    server.close()
    rmSync(dir, { recursive: true })
  })
})

describe('Playlists übertragen', () => {
  const root = mkdtempSync(join(tmpdir(), 'pk-ueber-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'pk-ueber-data-'))
  let servers: Server[]
  let app: FastifyInstance
  let admin: Record<string, string>
  let guest: Record<string, string>
  const port = (s: Server) => (s.address() as AddressInfo).port
  const tag = (artist: string, album: string, title: string) => {
    mkdirSync(join(root, artist, album), { recursive: true })
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=2', '-metadata', `title=${title}`, '-metadata', `artist=${artist}`, '-metadata', `album=${album}`, join(root, artist, album, `${title}.mp3`)])
  }
  const call = async (method: any, url: string, headers = admin, payload?: object) => app.inject({ method, url, headers, payload })
  const until = async <T>(what: () => Promise<T>, ok: (x: T) => boolean) => { for (let i = 0; ; i++) { const x = await what(); if (ok(x) || i > 150) return x; await new Promise((r) => setTimeout(r, 30)) } }
  const transfer = async (id: string, h = admin) => (await call('GET', `/api/transfers/${id}`, h)).json()
  const titles = async (id: string) => (await call('GET', `/api/rest/getPlaylist?id=${id}`)).json().playlist.entry.map((s: any) => s.title)
  const scan = async () => { await call('POST', '/api/library/scan', admin, {}); await until(async () => (await call('GET', '/api/library')).json(), (s) => !s.scanning) }
  const LIST = 'Track name,Artist name,Album\nDa 1,Karla,Haus\n"Ebbe, Teil 1",Hafenkante,\nDa 2 - Remastered 2011,Karla,Haus\nX,"Hafenkante, Gast",Flut\n"Ebbe, Teil 2",Hafenkante,\nGibt es nicht,Niemand,'

  beforeAll(async () => {
    tag('Karla', 'Haus', 'Da 1')
    tag('Karla', 'Haus', 'Da 2')
    resetLidarr()
    servers = [await startLidarr(0), await startMusicBrainz(0)]
    app = await buildApp(loadConfig({ DEEZER_URL: 'http://127.0.0.1:9', MUSIC_DIR: root, DATA_DIR: dataDir, SCAN_MINUTES: '0', ONLINE: 'false', LIDARR_URL: `http://127.0.0.1:${port(servers[0]!)}`, LIDARR_API_KEY: 'mock-key', MUSICBRAINZ_URL: `http://127.0.0.1:${port(servers[1]!)}`, MAX_OPEN_REQUESTS: '1' }))
    const cookie = (r: any) => ({ cookie: `${r.cookies[0].name}=${r.cookies[0].value}` })
    admin = cookie(await app.inject({ method: 'POST', url: '/api/setup', payload: { username: 'chef', password: 'geheim-genug' } }))
    await call('POST', '/api/users', admin, { username: 'gast', password: 'geheim-genug' })
    guest = cookie(await app.inject({ method: 'POST', url: '/api/login', payload: { username: 'gast', password: 'geheim-genug' } }))
    await until(async () => (await call('GET', '/api/library')).json(), (s) => s.songs === 2)
  }, 30_000)
  afterAll(async () => {
    await app.close()
    servers.forEach((s) => s.close())
    rmSync(root, { recursive: true })
    rmSync(dataDir, { recursive: true })
  })

  it('nimmt Vorhandenes, sucht Alben, fragt an und setzt Neues an seinen Platz', async () => {
    const res = await call('POST', '/api/transfers', admin, { name: 'Meine Liste', text: LIST })
    expect(res.statusCode).toBe(201)
    const id = res.json().ids[0]
    expect(await titles(id)).toEqual(['Da 1', 'Da 2'])
    const t = await until(() => transfer(id), (x) => !x.searching)
    expect(t).toMatchObject({ name: 'Meine Liste', total: 6, found: 2, unknown: [{ title: 'Gibt es nicht', artist: 'Niemand' }] })
    expect(t.albums.map((a: any) => [a.title, a.songs, a.requested])).toEqual([['Ebbe', 2, null], ['Flut', 1, null]])
    // Fremde sehen nichts davon.
    expect((await call('GET', `/api/transfers/${id}`, guest)).statusCode).toBe(404)
    expect((await call('GET', '/api/transfers', guest)).json().items).toEqual([])

    expect((await call('POST', `/api/transfers/${id}/request`, admin, { albums: t.albums.map((a: any) => a.id).concat('fremd') })).json()).toEqual({ count: 2 })
    const after = await until(() => transfer(id), (x) => !x.asking.running)
    expect(after.asking).toMatchObject({ done: 2, total: 2, error: null })
    expect(after.albums.every((a: any) => a.requested === 'approved')).toBe(true)
    const posts = calls.filter((c) => c.method === 'POST' && c.path === '/album')
    expect(posts).toHaveLength(2)
    expect(posts.every((c) => c.body.artist.addOptions.monitor === 'none')).toBe(true)

    tag('Hafenkante', 'Ebbe', 'Ebbe, Teil 2')
    await scan()
    expect(await titles(id)).toEqual(['Da 1', 'Da 2', 'Ebbe, Teil 2'])
    tag('Hafenkante', 'Ebbe', 'Ebbe, Teil 1')
    await scan()
    expect(await titles(id)).toEqual(['Da 1', 'Ebbe, Teil 1', 'Da 2', 'Ebbe, Teil 2'])
    expect(await transfer(id)).toMatchObject({ found: 4 })
    await call('POST', '/api/rest/deletePlaylist', admin, { id })
    expect((await call('GET', `/api/transfers/${id}`)).statusCode).toBe(404)
  })
  it('hält sich bei Gästen an die Obergrenze', async () => {
    const id = (await call('POST', '/api/transfers', guest, { name: 'G', text: 'Velvet Antenna - Signal Lost, Teil 1\nVelvet Antenna - Static Bloom, Teil 1' })).json().ids[0]
    const t = await until(() => transfer(id, guest), (x) => !x.searching)
    const albums = t.albums.map((a: any) => a.id)
    expect((await call('POST', `/api/transfers/${id}/request`, guest, { albums })).json()).toEqual({ count: 1 })
    const after = await until(() => transfer(id, guest), (x) => !x.asking.running)
    expect(after.albums.map((a: any) => a.requested).sort()).toEqual([null, 'pending'].sort())
    expect((await call('POST', `/api/transfers/${id}/request`, guest, { albums })).statusCode).toBe(429)
  })
  it('fragt mit Haken von allein an und stößt die Suche an, die Lidarr bei neuen Künstlern auslässt', async () => {
    const other = await buildApp(loadConfig({ DEEZER_URL: 'http://127.0.0.1:9', MUSIC_DIR: root, DATA_DIR: mkdtempSync(join(tmpdir(), 'pk-auto-')), SCAN_MINUTES: '0', ONLINE: 'false', LIDARR_URL: `http://127.0.0.1:${port(servers[0]!)}`, LIDARR_API_KEY: 'mock-key', LIDARR_POLL_SECONDS: '0.1', MUSICBRAINZ_URL: `http://127.0.0.1:${port(servers[1]!)}` }))
    const ask = async (method: any, url: string, payload?: object, headers = h) => other.inject({ method, url, headers, payload })
    const h: Record<string, string> = {}
    const c = (await ask('POST', '/api/setup', { username: 'chef', password: 'geheim-genug' })).cookies[0]!
    h.cookie = `${c.name}=${c.value}`
    resetLidarr()
    calls.length = 0
    const text = 'Velvet Antenna - Signal Lost, Teil 1\nVelvet Antenna - Static Bloom, Teil 1'
    const manual = (await ask('POST', '/api/transfers', { name: 'Ohne', text })).json().ids[0]
    const read = async () => (await ask('GET', `/api/transfers/${manual}`)).json()
    expect((await until(read, (x) => !x.searching)).auto).toBe(false)
    await new Promise((r) => setTimeout(r, 400))
    expect(calls).toEqual([])
    expect((await ask('PUT', `/api/transfers/${manual}/auto`, { on: 'ja' })).statusCode).toBe(400)
    expect((await ask('PUT', `/api/transfers/${manual}/auto`, { on: true })).statusCode).toBe(200)
    const t = await until(read, (x) => x.albums.every((a: any) => a.requested === 'approved'))
    expect(t.auto).toBe(true)
    // Der erste legt den Künstler neu an, nur nach ihm muss Sonocrate selbst suchen lassen. Und zwar genau einmal.
    const searches = () => calls.filter((x) => x.path === '/command').map((x) => x.body)
    await until(async () => searches(), (x) => x.length > 0)
    await new Promise((r) => setTimeout(r, 500))
    expect(searches()).toEqual([{ name: 'AlbumSearch', albumIds: [1] }])
    expect(calls.filter((x) => x.path === '/album')).toHaveLength(2)
    await other.close()
  })
  it('findet mit dem Deezer-Plugin auch Songs, die MusicBrainz nicht kennt', async () => {
    const deezer = await startDeezer(0)
    resetLidarr()
    const other = await buildApp(loadConfig({ MUSIC_DIR: root, DATA_DIR: mkdtempSync(join(tmpdir(), 'pk-dz-')), SCAN_MINUTES: '0', ONLINE: 'false', LIDARR_URL: `http://127.0.0.1:${port(servers[0]!)}`, LIDARR_API_KEY: 'mock-key', LIDARR_POLL_SECONDS: '0.1', MUSICBRAINZ_URL: `http://127.0.0.1:${port(servers[1]!)}`, DEEZER_URL: `http://127.0.0.1:${port(deezer)}` }))
    const c = (await other.inject({ method: 'POST', url: '/api/setup', payload: { username: 'chef', password: 'geheim-genug' } })).cookies[0]!
    const headers = { cookie: `${c.name}=${c.value}` }
    const { ids } = (await other.inject({ method: 'POST', url: '/api/transfers', headers, payload: { name: 'RO', text: 'Doina Lunca - Lună plină' } })).json()
    expect(ids).toHaveLength(1)
    const read = async () => (await other.inject({ url: `/api/transfers/${ids[0]}`, headers })).json()
    // Ohne Plugin: Deezer kennt ihn, nur Lidarr kann ihn nicht laden.
    const first = await until(read, (x) => !x.searching)
    expect(first).toMatchObject({ plugin: false, albums: [], unknown: [{ title: 'Lună plină', deezer: 'dz-9002' }] })
    const again = (id: string) => other.inject({ method: 'POST', url: `/api/transfers/${id}/search`, headers })
    expect((await again(ids[0])).statusCode).toBe(200)
    expect((await again('pl-fremd')).statusCode).toBe(404)
    expect((await until(read, (x) => !x.searching)).unknown).toHaveLength(1)
    // Das Plugin kommt später dazu. Der Zwischenspeicher dafür gilt fünf Minuten, ein neuer Client fragt gleich.
    lidarrState.deezer = true
    await other.inject({ method: 'PUT', url: '/api/lidarr/config', headers, payload: { url: `http://127.0.0.1:${port(servers[0]!)}`, apiKey: 'mock-key' } })
    expect((await until(read, (x) => x.albums.length === 1)).albums[0]).toMatchObject({ id: '9002@deezer', title: 'Lună plină', artist: 'Doina Lunca' })
    lidarrState.deezer = false
    await other.close()
    deezer.close()
  })
  it('meldet unlesbare Dateien verständlich', async () => {
    const res = await call('POST', '/api/transfers', admin, { text: 'quatsch' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toContain('Künstler - Titel')
    expect((await call('POST', '/api/transfers', admin, {})).statusCode).toBe(400)
  })
})
