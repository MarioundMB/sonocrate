import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startDeezer } from '../mocks/deezer.ts'
import { mbCalls, startMusicBrainz } from '../mocks/musicbrainz.ts'
import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'
import { lineOf, splitArtists } from '../server/library/credits.ts'
import { webSources } from '../server/web-sources.ts'
import { MusicBrainz } from '../server/musicbrainz.ts'

const known = (...names: string[]) => (n: string) => names.map((x) => x.toLowerCase()).includes(n.toLowerCase())
const text = (list: { name: string; join: string }[]) => list.map((m) => m.name + m.join).join('')

describe('Künstlerangaben zerlegen', () => {
  it('trennt Gäste immer, andere nur, wenn jeder für sich bekannt ist', () => {
    const names = (s: string, ...k: string[]) => splitArtists(s, known(...k)).map((m) => m.name)
    expect(names('KC Rebell feat. Summer Cem')).toEqual(['KC Rebell', 'Summer Cem'])
    expect(names('A (ft. B & C)')).toEqual(['A', 'B', 'C'])
    expect(names('Earth, Wind & Fire')).toEqual(['Earth, Wind & Fire'])
    expect(names('A feat. Tyler, The Creator', 'Tyler, The Creator')).toEqual(['A', 'Tyler, The Creator'])
    expect(names('KC Rebell & Summer Cem', 'KC Rebell', 'Summer Cem', 'KC Rebell & Summer Cem')).toEqual(['KC Rebell', 'Summer Cem'])
    expect(names('KC Rebell & Summer Cem', 'KC Rebell')).toEqual(['KC Rebell & Summer Cem'])
    expect(names('Daft Punk')).toEqual(['Daft Punk'])
    expect(text(splitArtists('A, B feat. C', known('A', 'B')))).toBe('A, B feat. C')
  })
  it('nimmt Producer aus der Zeile, außer sie sind offiziell als Künstler genannt', () => {
    const producer = { name: 'Beatwerk', role: 'producer' }
    const song = { title: 'x', artist: 'Kante, Beatwerk', tagCredits: JSON.stringify({ artists: ['Kante', 'Beatwerk'], others: [] }) }
    const one = { source: 'MusicBrainz' as const, main: [{ name: 'Kante', join: '' }], others: [producer] }
    expect(text(lineOf(song, one, () => false).main)).toBe('Kante')
    const both = { ...one, main: [{ name: 'Kante', join: ' & ' }, { name: 'Beatwerk', join: '' }] }
    expect(text(lineOf(song, both, () => false).main)).toBe('Kante & Beatwerk')
    // Ohne Angaben bleibt stehen, was in der Datei steht.
    expect(text(lineOf(song, null, () => false).main)).toBe('Kante, Beatwerk')
    // Ein völlig anderer Künstler heißt: falscher Treffer.
    expect(text(lineOf(song, { ...one, main: [{ name: 'Fremd', join: '' }] }, () => false).main)).toBe('Kante, Beatwerk')
  })
  it('erkennt Gäste, die nur im Titel stehen', () => {
    const l = lineOf({ title: 'Lied (feat. Mira) [Live]', artist: 'Kante' }, null, () => false)
    expect(l.main.map((m) => m.name)).toEqual(['Kante'])
    expect(l.hidden).toEqual(['Mira'])
  })
})

describe('Mitwirkende auf dem Server', () => {
  const root = mkdtempSync(join(tmpdir(), 'pk-mit-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'pk-mit-data-'))
  let servers: Server[]
  let app: FastifyInstance
  let me: { cookie: string }
  const port = (s: Server) => (s.address() as AddressInfo).port
  const tag = (album: string, title: string, meta: Record<string, string>) => {
    mkdirSync(join(root, album), { recursive: true })
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=2', ...Object.entries({ title, album, ...meta }).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]), join(root, album, `${title}.flac`)])
  }
  const get = async (url: string) => (await app.inject({ url, headers: me })).json()
  const until = async (done: () => Promise<boolean>) => {
    for (let i = 0; i < 300; i++) { if (await done()) return; await new Promise((r) => setTimeout(r, 50)) }
    throw new Error('dauert zu lange')
  }
  const song = async (title: string) => (await get(`/api/rest/search3?query=${title}`)).searchResult3.song[0]

  beforeAll(async () => {
    tag('Allein', 'Nachtschicht', { ARTIST: 'Kante', ALBUMARTIST: 'Kante', MUSICBRAINZ_TRACKID: '22222222-0000-4000-8000-000000000001' })
    tag('Solo', 'Sonne', { ARTIST: 'Mira Sol', ALBUMARTIST: 'Mira Sol', PRODUCER: 'Karla', COMPOSER: 'Mira Sol' })
    tag('Acasa', 'Duet', { ARTIST: 'Doina Lunca', ALBUMARTIST: 'Doina Lunca' })
    servers = [await startMusicBrainz(0), await startDeezer(0)]
    mbCalls.length = 0
    app = await buildApp(loadConfig({ MUSIC_DIR: root, DATA_DIR: dataDir, SCAN_MINUTES: '0', ONLINE: 'true', MUSICBRAINZ_URL: `http://127.0.0.1:${port(servers[0]!)}`, DEEZER_URL: `http://127.0.0.1:${port(servers[1]!)}`, COVERART_URL: 'http://127.0.0.1:9', LRCLIB_URL: 'http://127.0.0.1:9' }))
    const c = (await app.inject({ method: 'POST', url: '/api/setup', payload: { username: 'lukas', password: 'geheim-genug' } })).cookies[0]!
    me = { cookie: `${c.name}=${c.value}` }
    await app.inject({ method: 'PUT', url: '/api/library/online', headers: me, payload: { images: false } })
    await until(async () => { const s = await get('/api/library'); return !s.scanning && s.songs === 3 && !s.credits.running && s.credits.total > 0 })
  }, 60_000)
  afterAll(async () => {
    await app.close()
    for (const s of servers) s.close()
    rmSync(root, { recursive: true })
    rmSync(dataDir, { recursive: true })
  })

  it('holt Gäste zurück, die in der Datei fehlen, und verlinkt jeden einzeln', async () => {
    const s = await song('nachtschicht')
    expect(s.artist).toBe('Kante feat. Mira Sol')
    expect(s.artists.map((a: any) => a.name)).toEqual(['Kante', 'Mira Sol'])
    const mira = (await get(`/api/rest/getArtist?id=${s.artists[1].id}`)).artist
    expect(mira.album.map((a: any) => a.name)).toEqual(['Solo'])
    expect(mira.appearsOn.map((a: any) => a.name)).toEqual(['Allein'])
    expect((await get('/api/rest/getTopSongs?artist=Mira%20Sol')).topSongs.song.map((x: any) => x.title).sort()).toEqual(['Nachtschicht', 'Sonne'])
    // Der Song ist jetzt auch unter dem Gast zu finden.
    expect((await get('/api/rest/search3?query=mira%20nachtschicht')).searchResult3.song).toHaveLength(1)
    expect(mbCalls.some((c) => c.path.startsWith('/ws/2/recording/22222222-0000-4000-8000-000000000001'))).toBe(true)
  })
  it('nennt alle mit ihrer Rolle', async () => {
    const c = await get(`/api/songs/${(await song('nachtschicht')).id}/credits`)
    expect(c).toMatchObject({ title: 'Nachtschicht', source: 'MusicBrainz', failed: false })
    const roles = c.items.map((i: any) => `${i.role}: ${i.name}`)
    expect(roles).toEqual(['artist: Kante', 'guest: Mira Sol', 'producer: Beatwerk', 'producer: Karla', 'mix: Ole Pult', 'composer: Kante', 'lyricist: Kante'])
    expect(c.items[3].note).toBe('co')
    expect(c.items[1].artistId).toMatch(/^ar-/)
    // Auch der Producer hat eine Seite, aber nicht unter den Künstlern der Bibliothek.
    const beat = (await get(`/api/rest/getArtist?id=${c.items[2].artistId}`)).artist
    expect(beat).toMatchObject({ name: 'Beatwerk', album: [], credited: [{ song: { title: 'Nachtschicht' }, roles: ['producer'] }] })
    expect(beat.appearsOn).toBeUndefined()
    const names = (await get('/api/rest/getArtists')).artists.index.flatMap((i: any) => i.artist.map((a: any) => a.name))
    expect(names).not.toContain('Beatwerk')
    expect((await get('/api/library')).artists).toBe(3)
    const own = await get(`/api/songs/${(await song('sonne')).id}/credits`)
    expect(own.items.map((i: any) => `${i.role}: ${i.name}`)).toEqual(['artist: Mira Sol', 'producer: Karla', 'composer: Mira Sol'])
  })
  it('fragt Deezer, wenn MusicBrainz den Song nicht kennt', async () => {
    const s = await song('duet')
    expect(s.artist).toBe('Doina Lunca, Vali Codru feat. Nelu')
    expect((await get(`/api/songs/${s.id}/credits`)).source).toBe('Deezer')
  })
  it('verlangt eine Anmeldung und kennt nur echte Songs', async () => {
    expect((await app.inject({ url: '/api/songs/x/credits' })).statusCode).toBe(401)
    expect((await app.inject({ url: '/api/songs/x/credits', headers: me })).statusCode).toBe(404)
  })
  it('verwechselt Remix und Original nicht und findet Songs auch ohne ID', async () => {
    const store = { cached: () => undefined, cache: () => {} }
    const web = webSources(new MusicBrainz(store as any, `http://127.0.0.1:${port(servers[0]!)}`, 0), { coverart: '', lrclib: '' }, async () => undefined)
    const ask = (title: string, seconds = 2, artists = ['Kante']) => web.credits!({ title, artists, seconds })
    expect((await ask('Nachtschicht'))?.main).toHaveLength(2)
    expect(await ask('Nachtschicht', 90)).toBeNull()
    expect(await ask('Nachtschicht (Remix)')).toBeNull()
  })
})
