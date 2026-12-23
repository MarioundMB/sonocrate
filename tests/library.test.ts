import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { makeMusic } from '../mocks/music.ts'
import { resetNavidrome, startNavidrome } from '../mocks/navidrome.ts'
import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'
import { openDb } from '../server/library/db.ts'
import { parseLyrics } from '../server/library/lyrics.ts'

const root = mkdtempSync(join(tmpdir(), 'pk-musik-'))
const dataDir = mkdtempSync(join(tmpdir(), 'pk-data-'))
let nd: Server
let app: FastifyInstance
let admin: { cookie: string }
let guest: { cookie: string }

const cookieOf = (res: any) => ({ cookie: `${res.cookies[0].name}=${res.cookies[0].value}` })
const post = (url: string, payload: object, headers: object = {}) => app.inject({ method: 'POST', url, payload, headers: headers as any })
const get = (url: string, headers: object = admin) => app.inject({ url, headers: headers as any })
const rest = async (path: string, headers: object = admin) => (await get(`/api/rest/${path}`, headers)).json()
async function scan() {
  await post('/api/library/scan', {}, admin)
  for (;;) {
    const s = (await get('/api/library')).json()
    if (!s.scanning) return s
    await new Promise((r) => setTimeout(r, 30))
  }
}
const tag = (file: string, meta: Record<string, string>) =>
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=2', ...Object.entries(meta).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]), file])

beforeAll(async () => {
  makeMusic(root, 4)
  mkdirSync(join(root, 'Sampler'))
  tag(join(root, 'Sampler', '01.mp3'), { copyright: 'CC BY 4.0, Beispiel', title: 'Eins', artist: 'Sigur Rós feat. Björk', album: 'Mixtape', track: '1' })
  tag(join(root, 'Sampler', '02.mp3'), { title: 'Zwei', artist: 'DJ Umlaut', album: 'Mixtape', track: '2' })
  tag(join(root, '07 - Ohne Tags.mp3'), {})
  writeFileSync(join(root, 'kaputt.flac'), 'das ist keine Musik')
  resetNavidrome()
  nd = await startNavidrome(0)
  app = await buildApp(loadConfig({ DEEZER_URL: 'http://127.0.0.1:9', MUSIC_DIR: root, DATA_DIR: dataDir, SCAN_MINUTES: '0', ONLINE: 'false', NAVIDROME_URL: `http://127.0.0.1:${(nd.address() as AddressInfo).port}` }))
}, 60_000)
afterAll(async () => {
  await app.close()
  nd.close()
  rmSync(root, { recursive: true })
  rmSync(dataDir, { recursive: true })
})

describe('Einrichtung und Nutzer', () => {
  it('legt genau einen ersten Admin an', async () => {
    expect((await get('/api/info', {})).json()).toMatchObject({ source: 'eigen', setup: true })
    expect((await post('/api/setup', { username: 'lukas', password: 'kurz' })).statusCode).toBe(400)
    const [a, b] = await Promise.all([1, 2].map((n) => post('/api/setup', { username: `lukas${n === 2 ? '2' : ''}`, password: 'geheim-genug' })))
    expect([a!.statusCode, b!.statusCode].sort()).toEqual([200, 400])
    const ok = a!.statusCode === 200 ? a! : b!
    admin = cookieOf(ok)
    expect(ok.json()).toMatchObject({ isAdmin: true, source: 'eigen', canImport: true })
    expect((await post('/api/setup', { username: 'fremd', password: 'geheim-genug' })).statusCode).toBe(409)
  })
  it('merkt sich Sprache und offene Einrichtung', async () => {
    const put = (payload: object, headers = admin) => app.inject({ method: 'PUT', url: '/api/server', headers, payload })
    expect((await get('/api/me', admin)).json().wizard).toBe(true)
    expect((await put({ language: 'xx' })).statusCode).toBe(400)
    expect((await put({ language: 'en' }, {} as typeof admin)).statusCode).toBe(401)
    expect((await put({ language: 'en', wizard: false })).json()).toEqual({ language: 'en', wizard: false })
    expect((await put({ language: 'xx' })).statusCode).toBe(400)
    expect((await get('/api/info', {})).json().language).toBe('en')
    expect((await get('/api/me', admin)).json().wizard).toBeUndefined()
  })
  it('trennt Admins und Gäste', async () => {
    expect((await post('/api/users', { username: 'Gast', password: 'gast-passwort' }, admin)).statusCode).toBe(201)
    expect((await post('/api/users', { username: 'gast', password: 'gast-passwort' }, admin)).statusCode).toBe(400)
    guest = cookieOf(await post('/api/login', { username: 'gast', password: 'gast-passwort' }))
    for (const url of ['/api/library', '/api/users']) expect((await get(url, guest)).statusCode).toBe(403)
    expect((await post('/api/users/Gast', { isAdmin: true }, guest)).statusCode).toBe(403)
    expect((await app.inject({ method: 'PUT', url: '/api/server', headers: guest, payload: { wizard: true } })).statusCode).toBe(403)
  })
  it('meldet andere Geräte beim Passwortwechsel ab', async () => {
    const other = cookieOf(await post('/api/login', { username: 'Gast', password: 'gast-passwort' }))
    expect((await post('/api/password', { old: 'falsch', password: 'neues-passwort' }, guest)).statusCode).toBe(400)
    guest = cookieOf(await post('/api/password', { old: 'gast-passwort', password: 'neues-passwort' }, guest))
    expect((await get('/api/rest/getPlaylists', other)).statusCode).toBe(401)
    expect((await get('/api/me', guest)).statusCode).toBe(200)
  })
  it('behält immer einen Admin', async () => {
    const name = (await get('/api/me')).json().username
    expect((await post(`/api/users/${name}`, { isAdmin: false }, admin)).statusCode).toBe(400)
  })
})

describe('Scanner', () => {
  it('liest FLAC, MP3, M4A und Opus mit Tags', async () => {
    const s = await scan()
    expect(s).toMatchObject({ songs: 43, albums: 10, error: null })
    expect(s.broken.map((b: any) => b.path)).toEqual([join(root, 'kaputt.flac')])
    const { searchResult3 } = await rest('search3?query=polarstation')
    const { album } = await rest(`getAlbum?id=${searchResult3.album[0].id}`)
    expect(album).toMatchObject({ name: 'Polarstation', artist: 'Nordlicht Kollektiv', year: 2024, genre: 'Electronic', songCount: 6 })
    expect(album.song.map((x: any) => x.title)).toEqual(['Ankunft', 'Unter Null', 'Funkstille', 'Schneeblind', 'Morgen um vier', 'Rückweg'])
    expect(album.song[0]).toMatchObject({ suffix: 'flac', track: 1, duration: 4, replayGain: { trackGain: -9, trackPeak: 0.7 } })
    for (const [q, suffix] of [['Balkon', 'm4a'], ['Leuchtreklame', 'mp3'], ['Minibar', 'opus']])
      expect((await rest(`search3?query=${q}`)).searchResult3.song[0]).toMatchObject({ suffix, duration: 4 })
  })
  it('erkennt Sampler und findet Künstler ohne Akzente', async () => {
    const r = (await rest('search3?query=sigur%20ros')).searchResult3
    expect(r.artist[0].name).toBe('Sigur Rós')
    const { artist } = await rest(`getArtist?id=${r.artist[0].id}`)
    expect(artist.album[0]).toMatchObject({ name: 'Mixtape', artist: 'Verschiedene Künstler', songCount: 2 })
    expect((await rest(`getAlbum?id=${artist.album[0].id}`)).album.copyright).toEqual(['CC BY 4.0, Beispiel'])
    const listed = (await rest('getArtists')).artists.index.flatMap((i: any) => i.artist.map((a: any) => a.name))
    expect(listed).toContain('Verschiedene Künstler')
    expect(listed).not.toContain('Sigur Rós')
  })
  it('zeigt Dateien ohne Tags mit dem Dateinamen', async () => {
    expect((await rest('search3?query=ohne%20tags')).searchResult3.song[0]).toMatchObject({ title: 'Ohne Tags', artist: 'Unbekannter Künstler' })
  })
  it('behält Favoriten, wenn Dateien umziehen oder fehlen', async () => {
    const song = (await rest('search3?query=Honey')).searchResult3.song.find((s: any) => s.title === 'Honey')
    await post('/api/rest/star', { id: song.id }, admin)
    const old = join(root, 'The Copper Foxes')
    renameSync(old, join(root, 'Kupferfüchse'))
    expect((await scan()).songs).toBe(43)
    expect((await rest('getStarred2')).starred2.song[0].id).toBe(song.id)
    renameSync(join(root, 'Kupferfüchse'), join(tmpdir(), 'pk-weg'))
    expect(await scan()).toMatchObject({ songs: 38, missing: 5 })
    expect((await rest('getStarred2')).starred2.song).toEqual([])
    renameSync(join(tmpdir(), 'pk-weg'), old)
    expect((await scan()).songs).toBe(43)
    expect((await rest('getStarred2')).starred2.song[0].id).toBe(song.id)
  })
  it('verliert bei vielen Dateien keine einzige', async () => {
    const dir = join(root, 'Viele')
    mkdirSync(dir)
    tag(join(dir, '0.mp3'), { title: 'Kopie', artist: 'Masse', album: 'Viele' })
    for (let i = 1; i < 450; i++) copyFileSync(join(dir, '0.mp3'), join(dir, `${i}.mp3`))
    expect((await scan()).songs).toBe(43 + 450)
    rmSync(dir, { recursive: true })
    expect((await scan()).songs).toBe(43)
  })
  it('löscht nichts, wenn der Musikordner plötzlich leer ist', async () => {
    const names = readdirSync(root)
    const away = mkdtempSync(join(tmpdir(), 'pk-aus-'))
    for (const n of names) renameSync(join(root, n), join(away, n))
    expect(await scan()).toMatchObject({ songs: 43, folders: [{ path: root, songs: 43, error: expect.stringContaining('leer') }] })
    for (const n of names) renameSync(join(away, n), join(root, n))
    expect((await scan()).folders[0].error).toBeNull()
  })
})

describe('Mehrere Musikordner', () => {
  const second = mkdtempSync(join(tmpdir(), 'pk-zwei-'))
  const url = (path: string) => `/api/library/folders?path=${encodeURIComponent(path)}`
  const add = (path: unknown, headers: object = admin) => post('/api/library/folders', { path } as object, headers)
  const settled = async () => { await new Promise((r) => setTimeout(r, 50)); return scan() }
  afterAll(() => rmSync(second, { recursive: true, force: true }))

  it('nimmt einen zweiten Ordner auf und spielt daraus', async () => {
    mkdirSync(join(second, 'Unter Ordner'))
    tag(join(second, 'Unter Ordner', 'neu.mp3'), { title: 'Zweitordner', artist: 'Platte Zwei', album: 'Anderswo' })
    expect((await add(second, guest)).statusCode).toBe(403)
    expect((await get('/api/library/browse', guest)).statusCode).toBe(403)
    expect((await get(`/api/library/browse?path=${encodeURIComponent(second)}`)).json()).toMatchObject({ path: second, folders: [join(second, 'Unter Ordner')], songCount: 0 })
    expect((await get(`/api/library/browse?path=${encodeURIComponent(join(second, 'Unter Ordner'))}`)).json()).toMatchObject({ folders: [], songs: ['neu.mp3'], songCount: 1 })
    expect((await add(second)).statusCode).toBe(201)
    expect(await settled()).toMatchObject({ songs: 44, folders: [{ path: root, songs: 43 }, { path: second, songs: 1 }] })
    const song = (await rest('search3?query=Zweitordner')).searchResult3.song[0]
    expect((await get(`/api/rest/stream?id=${song.id}&format=raw`)).statusCode).toBe(200)
    await post('/api/rest/star', { id: song.id }, admin)
  })
  it('lehnt doppelte, verschachtelte und falsche Ordner ab', async () => {
    for (const [path, text] of [[second, 'schon dabei'], [join(second, 'Unter Ordner'), 'liegt in'], [tmpdir(), 'liegt schon'],
      ['/', 'Systemordner'], ['/proc', 'Systemordner'], [dataDir, 'Systemordner'], ['/gibt/es/nicht', 'gibt es hier nicht'], ['musik', 'vollständigen Pfad'], [undefined, 'vollständigen Pfad']] as const) {
      const res = await add(path)
      expect(res.statusCode).toBe(400)
      expect(res.json().error).toContain(text)
    }
  })
  it('lässt die anderen Ordner laufen, wenn einer ausfällt', async () => {
    renameSync(second, `${second}-weg`)
    expect(await scan()).toMatchObject({ songs: 44, folders: [{ error: null }, { songs: 1, error: expect.stringContaining('existiert nicht') }] })
    renameSync(`${second}-weg`, second)
    expect((await scan()).folders[1].error).toBeNull()
  })
  it('entfernt einen Ordner, ohne Dateien oder Favoriten zu verlieren', async () => {
    expect((await app.inject({ method: 'DELETE', url: url(second), headers: guest })).statusCode).toBe(403)
    const starred = (await rest('getStarred2')).starred2.song.length
    expect((await app.inject({ method: 'DELETE', url: url(second), headers: admin })).statusCode).toBe(200)
    expect(await settled()).toMatchObject({ songs: 43, folders: [{ path: root }] })
    expect(readdirSync(join(second, 'Unter Ordner'))).toEqual(['neu.mp3'])
    await add(second)
    expect((await settled()).songs).toBe(44)
    expect((await rest('getStarred2')).starred2.song).toHaveLength(starred)
    await app.inject({ method: 'DELETE', url: url(second), headers: admin })
    expect((await settled()).songs).toBe(43)
  })
  it('zieht mit einem Ordner um, ohne Songs, Favoriten oder den Startwert durcheinanderzubringen', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pk-umzug-'))
    const raid = mkdtempSync(join(tmpdir(), 'pk-raid-'))
    const old = join(raid, 'alt')
    mkdirSync(old)
    for (const n of [1, 2]) tag(join(old, `${n}.mp3`), { title: `Umzug ${n}`, artist: 'Karton', album: 'Kisten' })
    const open = (env: object = {}) => buildApp(loadConfig({ DATA_DIR: dir, SCAN_MINUTES: '0', ONLINE: 'false', ...env }))
    let own = await open({ MUSIC_DIR: old })
    let h = cookieOf(await own.inject({ method: 'POST', url: '/api/setup', payload: { username: 'chef', password: 'geheim-genug' } }))
    const call = async (method: any, url: string, payload?: object) => own.inject({ method, url, headers: h, payload })
    const state = async () => { for (;;) { await new Promise((r) => setTimeout(r, 60)); const s = (await call('GET', '/api/library')).json(); if (!s.scanning) return s } }
    const ids = async () => (await call('GET', '/api/rest/search3?query=Umzug')).json().searchResult3.song.map((s: any) => s.id).sort()
    expect((await state()).songs).toBe(2)
    const before = await ids()
    // Andere Einbindung: der alte Pfad ist weg, dieselbe Musik liegt woanders
    mkdirSync(join(raid, 'Media'))
    const neu = join(raid, 'Media', 'Musik')
    renameSync(old, neu)
    expect((await call('PUT', '/api/library/folders', { from: '/fremd', path: neu })).statusCode).toBe(400)
    expect((await call('PUT', '/api/library/folders', { from: old, path: neu })).statusCode).toBe(200)
    expect(await state()).toMatchObject({ songs: 2, missing: 0, folders: [{ path: neu, songs: 2, error: null }] })
    expect(await ids()).toEqual(before)
    // Erst weiter fassen, dann hinzufügen statt ändern: auch das behält die Songs
    expect((await call('PUT', '/api/library/folders', { from: neu, path: raid })).statusCode).toBe(200)
    expect((await state()).songs).toBe(2)
    expect(await ids()).toEqual(before)
    const away = `${raid}-2`
    renameSync(raid, away)
    await call('POST', '/api/library/folders', { path: join(away, 'Media', 'Musik') })
    expect(await state()).toMatchObject({ songs: 2, folders: [{ path: raid, error: expect.stringContaining('existiert nicht') }, { songs: 2 }] })
    expect(await ids()).toEqual(before)
    await call('DELETE', `/api/library/folders?path=${encodeURIComponent(raid)}`)
    await state()
    await own.close()
    // Der Startwert kommt nach einem Neustart nicht zurück, und ohne ihn läuft es genauso
    for (const env of [{ MUSIC_DIR: old }, {}]) {
      own = await open(env)
      expect(await state()).toMatchObject({ songs: 2, folders: [{ path: join(away, 'Media', 'Musik') }] })
      await own.close()
    }
    rmSync(dir, { recursive: true }); rmSync(away, { recursive: true })
  })
  it('startet ganz ohne Musikordner', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pk-leer-'))
    const own = await buildApp(loadConfig({ DATA_DIR: dir, SCAN_MINUTES: '0', ONLINE: 'false' }))
    const h = cookieOf(await own.inject({ method: 'POST', url: '/api/setup', payload: { username: 'chef', password: 'geheim-genug' } }))
    await new Promise((r) => setTimeout(r, 80))
    expect((await own.inject({ url: '/api/library', headers: h })).json()).toMatchObject({ songs: 0, folders: [], error: null })
    await own.close()
    rmSync(dir, { recursive: true })
  })
  it('übernimmt eine Datenbank mit alten, kurzen Pfaden', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pk-alt-'))
    const db = openDb(dir, root)
    db.exec("INSERT INTO songs (id, path, mtime, size, title, artist, mainArtist, duration, suffix, created, search) VALUES ('so-alt', 'Sampler/01.mp3', 0, 0, 'x', 'x', 'x', 1, 'mp3', 0, 'x'); ALTER TABLE songs DROP COLUMN mbAlbum; ALTER TABLE songs DROP COLUMN mbArtist; ALTER TABLE songs DROP COLUMN mbAlbumArtist; DROP TABLE no_image; DROP TABLE online_lyrics; ALTER TABLE inbox DROP COLUMN remove; ALTER TABLE songs DROP COLUMN mbRecording; ALTER TABLE songs DROP COLUMN tagCredits; ALTER TABLE songs DROP COLUMN titled; DROP TABLE song_credits; DROP TABLE song_artists; ALTER TABLE transfer_songs DROP COLUMN deezer; DROP TABLE song_people; DROP INDEX users_email; ALTER TABLE users DROP COLUMN email; DROP TABLE invites; ALTER TABLE users DROP COLUMN name; DROP TABLE jellyfin_links; PRAGMA user_version = 1")
    db.close()
    const again = openDb(dir, root)
    expect(again.prepare('SELECT path FROM songs').get()!.path).toBe(join(root, 'Sampler/01.mp3'))
    again.close()
    rmSync(dir, { recursive: true })
  })
})

describe('Neues sofort anzeigen', () => {
  it('meldet verbundenen Geräten jede Änderung, aber nur angemeldeten', async () => {
    const extra = join(root, 'Live.mp3')
    const address = await app.listen({ port: 0, host: '127.0.0.1' })
    expect((await fetch(`${address}/api/events`)).status).toBe(401)
    const stop = new AbortController()
    const res = await fetch(`${address}/api/events`, { headers: guest, signal: stop.signal })
    expect(res.headers.get('content-type')).toBe('text/event-stream')
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
    const next = async () => /^data: (.+)$/m.exec((await reader.read()).value ?? '')?.[1]
    const first = await next()
    expect(first).toMatch(/-\d+$/)
    // Ohne Änderung bleibt es still, der nächste Stand kommt erst mit dem neuen Song.
    await scan()
    tag(extra, { title: 'Gerade erst da', artist: 'Lotte', album: 'Live' })
    const news = next()
    await scan()
    expect(Number((await news)!.split('-')[1])).toBe(Number(first!.split('-')[1]) + 1)
    // Eine neue Verbindung bekommt gleich den aktuellen Stand und merkt so, was sie verpasst hat.
    const again = await fetch(`${address}/api/events`, { headers: guest, signal: stop.signal })
    expect((await again.body!.pipeThrough(new TextDecoderStream()).getReader().read()).value).toContain(await news)
    stop.abort()
    rmSync(extra)
    await scan()
  })
})

describe('Kurzer Weg im Heimnetz', () => {
  const nonce = 'ab'.repeat(24)
  it('weist sich mit einer Unterschrift aus, aber nur auf direktem Weg', async () => {
    const { key, address } = (await get('/api/local')).json()
    expect(address).toBeNull()
    const { proof } = (await get(`/api/local/proof?nonce=${nonce}`, {})).json()
    const known = await crypto.subtle.importKey('spki', Buffer.from(key, 'base64'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const check = (text: string) => crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, known, Buffer.from(proof, 'base64'), new TextEncoder().encode(text))
    expect(await check(`sonocrate-local:${nonce}`)).toBe(true)
    expect(await check(`sonocrate-local:${'cd'.repeat(24)}`)).toBe(false)
    // Kommt die Frage über Cloudflare oder einen Proxy, reicht sie vielleicht gerade ein fremdes Gerät weiter.
    for (const header of ['x-forwarded-for', 'cf-connecting-ip', 'x-real-ip', 'forwarded'])
      expect((await get(`/api/local/proof?nonce=${nonce}`, { [header]: '1.2.3.4' })).statusCode).toBe(403)
    expect((await app.inject({ url: `/api/local/proof?nonce=${nonce}`, remoteAddress: '8.8.8.8' })).statusCode).toBe(403)
    expect((await get('/api/local/proof?nonce=kurz', {})).statusCode).toBe(400)
    expect((await get('/api/local', {})).statusCode).toBe(401)
  })
  it('lernt die Adresse vom Admin im Heimnetz und lässt sich von Hand ändern', async () => {
    const seen = async () => (await get('/api/local')).json().address
    await get('/api/me', { ...guest, host: '192.168.0.10:4600' })
    await get('/api/me', { ...admin, host: 'musik.example' })
    await get('/api/me', { ...admin, host: '8.8.8.8:4600' })
    await get('/api/me', { ...admin, host: '192.168.0.66:4600', 'x-forwarded-for': '1.2.3.4' })
    expect(await seen()).toBeNull()
    await get('/api/me', { ...admin, host: '192.168.0.10:4600' })
    expect(await seen()).toBe('http://192.168.0.10:4600')
    const put = (address: unknown, headers = admin) => app.inject({ method: 'PUT', url: '/api/local', headers: headers as any, payload: { address } })
    expect((await put('http://x', guest)).statusCode).toBe(403)
    expect((await put('http://a b')).statusCode).toBe(400)
    expect((await put('server.lan:4600/pfad')).json().address).toBe('http://server.lan:4600')
    await get('/api/me', { ...admin, host: '192.168.0.10:4600' })
    expect(await seen()).toBe('http://server.lan:4600')
    await put('')
    await get('/api/me', { ...admin, host: '192.168.0.10:4600' })
    expect(await seen()).toBeNull()
  })
})

describe('Wiedergabe', () => {
  const find = async (q: string) => (await rest(`search3?query=${q}`)).searchResult3.song[0]
  it('liefert Originale mit Range', async () => {
    const song = await find('Balkon')
    const full = await get(`/api/rest/stream?id=${song.id}&format=raw`)
    expect(full.headers['content-type']).toBe('audio/mp4')
    const part = await get(`/api/rest/stream?id=${song.id}&format=raw`, { ...admin, range: 'bytes=10-19' })
    expect(part.statusCode).toBe(206)
    expect(part.rawPayload).toEqual(full.rawPayload.subarray(10, 20))
    expect((await get(`/api/rest/stream?id=${song.id}`, { ...admin, range: 'bytes=99999999-' })).statusCode).toBe(416)
    expect((await get(`/api/rest/stream?id=${song.id}`, {})).statusCode).toBe(401)
  })
  it('wandelt live in MP3 um, auch mitten im Song', async () => {
    const song = (await rest('search3?query=Ankunft', guest)).searchResult3.song[0]
    const probe = (data: Buffer) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', '-f', 'mp3', '-i', 'pipe:0'], { input: data }).toString()) || data.length / 16000
    const full = await get(`/api/rest/stream?id=${song.id}&format=mp3&maxBitRate=128`)
    const late = await get(`/api/rest/stream?id=${song.id}&format=mp3&maxBitRate=128&timeOffset=2`)
    expect(full.headers['content-type']).toBe('audio/mpeg')
    expect(probe(full.rawPayload)).toBeGreaterThan(3.8)
    expect(probe(late.rawPayload)).toBeLessThan(2.4)
  })
  it('verkleinert Cover und liest Songtexte', async () => {
    const song = (await rest('search3?query=Ankunft', guest)).searchResult3.song[0]
    const [small, big] = await Promise.all([96, 640].map((s) => get(`/api/rest/getCoverArt?id=${song.coverArt}&size=${s}`)))
    expect(small!.headers['content-type']).toBe('image/jpeg')
    expect(small!.rawPayload.length).toBeLessThan(big!.rawPayload.length)
    expect((await get('/api/rest/getCoverArt?id=../../etc/passwd&size=96')).statusCode).toBe(404)
    const lyrics = (await rest(`getLyricsBySongId?id=${song.id}`)).lyricsList.structuredLyrics[0]
    expect(lyrics).toMatchObject({ synced: true, line: [{ start: 1000 }, { start: 5000 }, { start: 9500 }] })
  })
  it('lässt Admins das Cover austauschen und nur sie', async () => {
    const song = (await rest('search3?query=Ankunft', guest)).searchResult3.song[0]
    const id = song.coverArt
    const png = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=lime:s=200x200', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1']).toString('base64')
    const put = (payload: object, headers = admin, to = id) => app.inject({ method: 'PUT', url: `/api/covers/${to}`, headers: headers as any, payload })
    expect((await put({ image: png }, guest)).statusCode).toBe(403)
    expect((await put({ image: Buffer.from('<svg/>').toString('base64') })).statusCode).toBe(400)
    expect((await put({ key: 'http://127.0.0.1/geheim' })).statusCode).toBe(404)
    expect((await put({ image: png }, admin, 'al-..%2F..%2Fx')).statusCode).toBe(400)
    expect((await get(`/api/covers/${id}`)).statusCode).toBe(409)
    const before = (await get(`/api/rest/getCoverArt?id=${id}&size=96`)).rawPayload
    expect((await put({ image: png })).statusCode).toBe(200)
    const changed = (await find('Ankunft')).coverArt
    expect(changed).toMatch(new RegExp(`^${id}~`))
    expect((await get(`/api/rest/getCoverArt?id=${encodeURIComponent(changed)}&size=96`)).rawPayload).not.toEqual(before)
    expect((await app.inject({ method: 'DELETE', url: `/api/covers/${id}`, headers: admin })).statusCode).toBe(200)
    expect((await find('Ankunft')).coverArt).toBe(id)
    expect((await get(`/api/rest/getCoverArt?id=${id}&size=96`)).rawPayload).toEqual(before)
  })
  it('zählt mit und füllt die Startseite', async () => {
    const song = await find('Balkon')
    await post('/api/rest/scrobble', { id: song.id, submission: 'false' }, admin)
    expect((await rest('getAlbumList2?type=recent')).albumList2.album).toEqual([])
    await post('/api/rest/scrobble', { id: song.id, submission: 'true' }, admin)
    expect((await rest('getAlbumList2?type=recent')).albumList2.album[0].name).toBe('Kleine Fluchten')
    expect((await rest('getAlbumList2?type=recent', guest)).albumList2.album).toEqual([])
    for (const t of ['newest', 'random', 'alphabeticalByName']) expect((await rest(`getAlbumList2?type=${t}&size=5`)).albumList2.album).toHaveLength(5)
    expect((await rest(`getSimilarSongs2?id=${song.artistId}`)).similarSongs2.song.length).toBeGreaterThan(3)
    expect((await rest(`getTopSongs?artist=Marla%20Venn`)).topSongs.song[0].title).toBe('Balkon')
  })
})

describe('Playlists', () => {
  it('gehören ihrem Ersteller', async () => {
    const songs = (await rest('getRandomSongs?size=4')).randomSongs.song.map((s: any) => s.id)
    const { playlist } = (await post('/api/rest/createPlaylist', { name: 'Test', songId: songs }, admin)).json()
    expect((await get(`/api/rest/getPlaylist?id=${playlist.id}`, guest)).statusCode).toBe(404)
    await post('/api/rest/updatePlaylist', { playlistId: playlist.id, public: 'true' }, admin)
    expect((await rest(`getPlaylist?id=${playlist.id}`, guest)).playlist.entry).toHaveLength(4)
    expect((await post('/api/rest/deletePlaylist', { id: playlist.id }, guest)).statusCode).toBe(403)
    await post('/api/rest/updatePlaylist', { playlistId: playlist.id, songIndexToRemove: ['0', '2'], songIdToAdd: songs[0] }, admin)
    expect((await rest(`getPlaylist?id=${playlist.id}`)).playlist.entry.map((s: any) => s.id)).toEqual([songs[1], songs[3], songs[0]])
  })
})

describe('Playlist-Bilder', () => {
  it('darf nur der Besitzer setzen, und sie verschwinden mit der Playlist', async () => {
    const song = (await rest('search3?query=Ankunft', guest)).searchResult3.song[0]
    const { playlist } = (await post('/api/rest/createPlaylist', { name: 'Bunt', songId: [song.id] }, guest)).json()
    const url = `/api/playlists/${playlist.id}/cover`
    const png = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=lime:s=300x300', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1']).toString('base64')
    const put = (payload: object, headers: any = guest, to = url) => app.inject({ method: 'PUT', url: to, headers, payload })
    const art = async () => (await rest(`getPlaylist?id=${playlist.id}`, guest)).playlist.coverArt
    expect(await art()).toBe(song.coverArt)
    expect((await put({ image: png }, admin)).statusCode).toBeGreaterThanOrEqual(400)
    expect((await put({ image: png }, {})).statusCode).toBe(401)
    expect((await put({ image: Buffer.from('<svg/>').toString('base64') })).statusCode).toBe(400)
    expect((await put({ image: png }, guest, '/api/playlists/..%2Fx/cover')).statusCode).toBeGreaterThanOrEqual(400)
    expect(await art()).toBe(song.coverArt)
    expect((await put({ image: png })).statusCode).toBe(200)
    const own = await art()
    expect(own).toMatch(new RegExp(`^${playlist.id}~`))
    expect((await get(`/api/rest/getCoverArt?id=${encodeURIComponent(own)}&size=96`, guest)).headers['content-type']).toBe('image/jpeg')
    expect((await rest('getPlaylists', guest)).playlists.playlist.find((p: any) => p.id === playlist.id).coverArt).toBe(own)
    expect((await app.inject({ method: 'DELETE', url, headers: guest })).statusCode).toBe(200)
    expect(await art()).toBe(song.coverArt)
    await put({ image: png })
    await post('/api/rest/deletePlaylist', { id: playlist.id }, guest)
    expect(readdirSync(join(dataDir, 'bilder', 'gewaehlt')).filter((f) => f.startsWith('pl-'))).toEqual([])
  })
})

describe('Übernahme aus Navidrome', () => {
  it('holt Playlists, Favoriten und Zähler genau einmal', async () => {
    expect((await post('/api/import', { username: 'demo', password: 'falsch' }, guest)).statusCode).toBe(400)
    const first = (await post('/api/import', { username: 'demo', password: 'demo' }, guest)).json()
    expect(first).toMatchObject({ playlists: 2, skipped: 0, stars: 3, missing: [] })
    expect(first.plays).toBeGreaterThan(30)
    const lists = (await rest('getPlaylists', guest)).playlists.playlist
    const own = lists.find((l: any) => l.name === 'Feierabend')
    expect((await rest(`getPlaylist?id=${own.id}`, guest)).playlist.entry.map((s: any) => s.title)).toEqual(['Blaue Stunde', 'Low Water', 'Halb so wild', 'Regen auf Glas'])
    expect((await post('/api/import', { username: 'demo', password: 'demo' }, guest)).json()).toMatchObject({ playlists: 0, skipped: 2, stars: 0 })
  })
})

describe('Demo-Server', () => {
  it('hat ein geschütztes Gastkonto und keine Anfragen', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pk-demo-'))
    const demo = await buildApp(loadConfig({ DEEZER_URL: 'http://127.0.0.1:9', MUSIC_DIR: root, DATA_DIR: dir, SCAN_MINUTES: '0', ONLINE: 'false', DEMO: 'true', LIDARR_URL: 'http://127.0.0.1:1', LIDARR_API_KEY: 'x' }))
    const info = (await demo.inject('/api/info')).json()
    expect(info).toMatchObject({ setup: false, demo: { username: 'demo' } })
    // Der erste Besucher darf sich nicht zum Admin machen.
    expect((await demo.inject({ method: 'POST', url: '/api/setup', payload: { username: 'chef', password: 'geheim-genug' } })).statusCode).toBe(403)
    const visitor = await demo.inject({ method: 'POST', url: '/api/login', payload: info.demo })
    expect(visitor.json()).toMatchObject({ isAdmin: false, lidarr: false, demo: true, canImport: false })
    const h = cookieOf(visitor)
    expect((await demo.inject({ method: 'POST', url: '/api/password', headers: h, payload: { old: info.demo.password, password: 'neues-passwort' } })).statusCode).toBe(403)
    expect((await demo.inject({ url: '/api/lidarr/search?term=test', headers: h })).statusCode).toBe(404)
    expect((await demo.inject({ method: 'PUT', url: '/api/lidarr/config', headers: h, payload: { url: 'http://x', apiKey: 'y' } })).statusCode).toBe(403)
    await vi.waitFor(async () => {
      const lists = (await demo.inject({ url: '/api/rest/getPlaylists', headers: h })).json().playlists.playlist
      expect(lists.map((l: any) => l.name).sort()).toEqual(['Focus', 'Road Trip', 'Sunday Morning'])
      expect((await demo.inject({ url: '/api/rest/getStarred2', headers: h })).json().starred2.song.length).toBeGreaterThan(0)
    }, 10_000)
    await demo.close()
    rmSync(dir, { recursive: true })
  })
})

describe('Songtexte', () => {
  it('versteht Mehrfachmarken, Versatz und reinen Text', () => {
    expect(parseLyrics('[offset:500]\n[00:10.00][00:20.5]Refrain')).toMatchObject({ synced: true, line: [{ start: 9500, value: 'Refrain' }, { start: 20000 }] })
    expect(parseLyrics('Zeile eins\nZeile zwei')).toMatchObject({ synced: false, line: [{ value: 'Zeile eins' }, { value: 'Zeile zwei' }] })
    expect(parseLyrics('\n\n')).toBeNull()
  })
})
