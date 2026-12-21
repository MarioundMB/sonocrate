import { mkdtempSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { calls, catalog, resetLidarr, startLidarr } from '../mocks/lidarr.ts'
import { resetNavidrome, startNavidrome } from '../mocks/navidrome.ts'
import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'

let navidrome: Server
let lidarr: Server
let app: FastifyInstance
const port = (s: Server) => (s.address() as AddressInfo).port
const make = (extra: Record<string, string> = {}) =>
  buildApp(
    loadConfig({
      NAVIDROME_URL: `http://127.0.0.1:${port(navidrome)}/`,
      LIDARR_URL: `http://127.0.0.1:${port(lidarr)}`,
      LIDARR_API_KEY: 'mock-key',
      DATA_DIR: mkdtempSync(join(tmpdir(), 'pk-')),
      ...extra,
    }),
  )

beforeAll(async () => {
  navidrome = await startNavidrome(0)
  lidarr = await startLidarr(0)
})
afterAll(() => {
  navidrome.close()
  lidarr.close()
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
    expect(res.json()).toEqual({ username: 'demo', isAdmin: true, lidarr: true, source: 'navidrome', canImport: false })
    expect(res.cookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Lax' })
    expect(Buffer.from(res.cookies[0]!.value, 'base64url').toString()).not.toContain('demo')
  })
  it('verlangt eine gültige Sitzung', async () => {
    for (const url of ['/api/me', '/api/rest/getPlaylists', '/api/rest/stream?id=so-1-1-1', '/api/requests'])
      expect((await app.inject({ url, headers: { cookie: 'plattenkiste=kaputt' } })).statusCode).toBe(401)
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
    expect(list.json().items[0].status).toBe('downloading')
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
