import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { catalog, resetLidarr, startLidarr } from '../mocks/lidarr.ts'
import { startMusicBrainz } from '../mocks/musicbrainz.ts'
import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'
import { openDb } from '../server/library/db.ts'
import { Names } from '../server/library/names.ts'

describe('Künstler mit mehreren Namen', () => {
  const root = mkdtempSync(join(tmpdir(), 'pk-namen-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'pk-namen-data-'))
  let servers: Server[]
  let app: FastifyInstance
  let admin: Record<string, string>
  let guest: Record<string, string>
  const port = (s: Server) => (s.address() as AddressInfo).port
  const tag = (artist: string, album: string, title: string) => {
    mkdirSync(join(root, album), { recursive: true })
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=2', '-metadata', `title=${title}`, '-metadata', `artist=${artist}`, '-metadata', `album=${album}`, join(root, album, `${title}.mp3`)])
  }
  const call = async (method: any, url: string, payload?: object, headers = admin) => app.inject({ method, url, headers, payload })
  const rest = async (path: string) => (await call('GET', `/api/rest/${path}`)).json()
  const artists = async () => (await rest('getArtists')).artists.index.flatMap((i: any) => i.artist) as any[]
  const id = async (name: string) => (await artists()).find((a) => a.name === name)?.id as string
  const start = () => buildApp(loadConfig({ DEEZER_URL: 'http://127.0.0.1:9', MUSIC_DIR: root, DATA_DIR: dataDir, SCAN_MINUTES: '0', ONLINE: 'false', MUSICBRAINZ_URL: `http://127.0.0.1:${port(servers[1]!)}`, LIDARR_URL: `http://127.0.0.1:${port(servers[0]!)}`, LIDARR_API_KEY: 'mock-key' }))
  const scan = async () => {
    await call('POST', '/api/library/scan', {})
    while ((await call('GET', '/api/library')).json().scanning) await new Promise((r) => setTimeout(r, 30))
  }
  const login = async (username: string) => { const c = (await call('POST', '/api/login', { username, password: 'geheim-genug' }, {})).cookies[0]!; return { cookie: `${c.name}=${c.value}` } }

  beforeAll(async () => {
    resetLidarr()
    tag('TJ_Kante', 'Ebbe', 'Alt 1')
    tag('TJ_Kante feat. Gast', 'Ebbe', 'Alt 2')
    tag('Kante', 'Heute', 'Neu 1')
    tag('Karla', 'Haus', 'Etwas')
    servers = [await startLidarr(0), await startMusicBrainz(0)]
    app = await start()
    const c = (await call('POST', '/api/setup', { username: 'lukas', password: 'geheim-genug' }, {})).cookies[0]!
    admin = { cookie: `${c.name}=${c.value}` }
    await call('POST', '/api/users', { username: 'gast', password: 'geheim-genug' })
    guest = await login('gast')
    await scan()
  }, 60_000)
  afterAll(async () => {
    await app.close()
    for (const s of servers) s.close()
    rmSync(root, { recursive: true })
    rmSync(dataDir, { recursive: true })
  })

  it('findet bei MusicBrainz auch, wer sich umbenannt hat, und erkennt dessen Alben', async () => {
    const now = catalog.artists.find((a) => a.artistName === 'Hafenkante')!.foreignArtistId
    expect((await call('GET', '/api/discover/find?artist=TJ_Kante')).json()).toEqual({ id: now })
    const page = (await call('GET', `/api/discover/artist/${now}`)).json()
    expect(page.name).toBe('Hafenkante')
    expect(page.groups.find((g: any) => g.title === 'Ebbe').libraryId).toMatch(/^al-/)
    expect((await call('GET', '/api/discover/find?artist=Niemand')).statusCode).toBe(404)
  })
  it('legt zusammen, zeigt überall den gewählten Namen und lässt sich trennen', async () => {
    const [old, now] = [await id('TJ_Kante'), await id('Kante')]
    const album = (await rest(`getArtist?id=${old}`)).artist.album[0]
    await call('POST', '/api/rest/star', { albumId: album.id })
    await call('POST', '/api/rest/star', { artistId: old })
    const names = (await call('GET', `/api/artists/${now}/names`)).json()
    expect(names).toMatchObject({ name: 'Kante', aliases: [], suggestions: [{ id: old, name: 'TJ_Kante', albums: 1 }] })
    expect((await call('POST', `/api/artists/${old}/merge`, { into: now }, guest)).statusCode).toBe(403)
    expect((await call('POST', `/api/artists/${old}/merge`, { into: old })).statusCode).toBeGreaterThanOrEqual(400)
    expect((await call('POST', `/api/artists/${old}/merge`, { into: now })).statusCode).toBe(200)

    expect((await artists()).map((a) => a.name).sort()).toEqual(['Kante', 'Karla'])
    const { artist } = await rest(`getArtist?id=${old}`)
    expect(artist).toMatchObject({ id: now, name: 'Kante', aliases: ['TJ_Kante'] })
    expect(artist.starred).toBeTruthy()
    expect(artist.album.map((a: any) => a.name).sort()).toEqual(['Ebbe', 'Heute'])
    const again = (await rest(`getAlbum?id=${album.id}`)).album
    expect(again).toMatchObject({ artist: 'Kante', artistId: now })
    expect(again.starred).toBeTruthy()
    expect(again.song.map((s: any) => s.artist).sort()).toEqual(['Kante', 'Kante feat. Gast'])
    expect((await rest('search3?query=tj_kante')).searchResult3).toMatchObject({ artist: [{ name: 'Kante' }], album: [{}, {}], song: [{}, {}] })
    // Eine Playlist von Spotify nennt den heutigen Namen, die Datei trägt den alten.
    const { ids } = (await call('POST', '/api/transfers', { name: 'x', text: 'Track name,Artist name\nAlt 1,Kante' })).json()
    expect((await call('GET', `/api/transfers/${ids[0]}`)).json()).toMatchObject({ found: 1, total: 1 })

    // Bleibt nach Neustart und neuem Einlesen
    await app.close()
    app = await start()
    tag('TJ_Kante', 'Noch eins', 'Alt 3')
    await scan()
    expect((await artists()).find((a) => a.name === 'Kante').albumCount).toBe(3)

    expect((await call('DELETE', `/api/artists/${old}/merge`)).statusCode).toBe(200)
    expect((await artists()).map((a) => a.name).sort()).toEqual(['Kante', 'Karla', 'TJ_Kante'])
    expect((await rest(`getAlbum?id=${album.id}`)).album.artist).toBe('TJ_Kante')
  })
  it('bildet keine Ketten und ersetzt nur ganze Namen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pk-ketten-'))
    const db = openDb(dir, null)
    const n = new Names(db)
    const link = (a: string, b: string) => n.link({ id: n.idOf(a), name: a }, b)
    link('A.B', 'Mitte')
    link('Mitte', 'Ziel')
    expect(n.all('a.b')).toEqual(['Ziel', 'A.B', 'Mitte'])
    // Doch andersherum: Dann darf kein Kreis entstehen.
    link('Ziel', 'Neu')
    expect(n.resolve('A.B')).toBe('Neu')
    expect(['A.B', 'X, A.B & Y', 'X feat. a.b', 'A.Bs Band', 'AxB', 'Die A.B Band'].map(n.shown)).toEqual(['Neu', 'X, Neu & Y', 'X feat. Neu', 'A.Bs Band', 'AxB', 'Die A.B Band'])
    db.close()
    rmSync(dir, { recursive: true })
  })
})
