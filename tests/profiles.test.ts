import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { approve, jellyfinState, jellyfinUsers, setImage, startJellyfin } from '../mocks/jellyfin.ts'
import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'

const picture = (color: string) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=${color}:s=64x64`, '-frames:v', '1', '-f', 'mjpeg', 'pipe:1'])
const [red, blue] = [picture('red'), picture('blue')]
/** Rot oder blau? Beim Umrechnen bleiben die Bytes nicht gleich. */
const color = (image: Buffer) => {
  const [r, , b] = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { input: image })
  return r! > b! ? 'rot' : 'blau'
}

describe('Profil und Jellyfin', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pk-profil-'))
  let app: FastifyInstance
  let mock: Server
  let admin: { cookie: string }
  let gast: { cookie: string }
  const [tv, kind] = jellyfinUsers as [any, any]
  const call = (method: any, url: string, payload?: any, headers: object = admin) => app.inject({ method, url, payload, headers: headers as Record<string, string> })
  const cookie = (r: any) => ({ cookie: `${r.cookies[0].name}=${r.cookies[0].value}` })
  const me = async (who = admin) => (await call('GET', '/api/me', undefined, who)).json()
  const seen = async (id: string, who = admin) => color((await call('GET', `/api/rest/getCoverArt?id=${encodeURIComponent(id)}&size=320`, undefined, who)).rawPayload)
  const link = (who = admin) => call('GET', '/api/jellyfin', undefined, who).then((r) => r.json())

  beforeAll(async () => {
    mock = await startJellyfin(18096)
    app = await buildApp(loadConfig({ MUSIC_DIR: dir, DATA_DIR: join(dir, 'data'), SCAN_MINUTES: '0', ONLINE: 'false' }))
    admin = cookie(await call('POST', '/api/setup', { username: 'lukas', password: 'geheim-genug' }, {}))
    await call('POST', '/api/users', { username: 'gast', password: 'geheim-genug' })
    gast = cookie(await call('POST', '/api/login', { username: 'gast', password: 'geheim-genug' }, {}))
  })
  afterAll(async () => { await app.close(); mock.close(); rmSync(dir, { recursive: true }) })

  it('merkt sich Name und Bild auf dem Server', async () => {
    expect(await me()).toMatchObject({ name: null, picture: null })
    expect((await call('PUT', '/api/profile', { name: '  Lukas   M. ' })).json().name).toBe('Lukas M.')
    expect((await call('PUT', '/api/profile', { name: 'x'.repeat(41) })).statusCode).toBe(400)
    expect((await call('PUT', '/api/profile/picture', { image: Buffer.from('quatsch').toString('base64') })).statusCode).toBe(400)
    const first = (await call('PUT', '/api/profile/picture', { image: red.toString('base64') })).json().picture
    expect(await seen(first, gast)).toBe('rot')
    // Neues Bild, neue Adresse. Sonst zeigten andere Geräte noch tagelang das alte.
    const second = (await call('PUT', '/api/profile/picture', { image: blue.toString('base64') })).json().picture
    expect(second).not.toBe(first)
    expect((await me()).picture).toBe(second)
    expect((await me(gast)).picture).toBeNull()
    expect((await call('GET', '/api/users')).json().items.find((u: any) => u.username === 'lukas').picture).toBe(second)
    expect((await call('PUT', '/api/profile/picture', { image: red.toString('base64') }, {})).statusCode).toBe(401)
  })
  it('lässt nur Admins die Adresse von Jellyfin eintragen und prüft sie', async () => {
    expect(await link(gast)).toEqual({ available: false, account: null })
    expect((await call('PUT', '/api/jellyfin', { url: 'http://127.0.0.1:18096' }, gast)).statusCode).toBe(403)
    expect((await call('POST', '/api/jellyfin/link', { username: 'Kind', password: 'filmabend' }, gast)).statusCode).toBe(400)
    expect((await call('PUT', '/api/jellyfin', { url: 'ftp://x' })).statusCode).toBe(400)
    expect((await call('PUT', '/api/jellyfin', { url: 'http://127.0.0.1:1' })).statusCode).toBe(502)
    expect((await call('PUT', '/api/jellyfin', { url: 'http://127.0.0.1:18096/web/index.html' })).json()).toEqual({ name: 'Wohnzimmer', version: '10.11.0' })
    expect(await link(gast)).toEqual({ available: true, account: null })
    expect((await link()).url).toBe('http://127.0.0.1:18096')
  })
  it('verbindet per Quick Connect und bringt das Bild zu Jellyfin, wenn dort keins ist', async () => {
    const { code } = (await call('POST', '/api/jellyfin/quick')).json()
    expect((await call('POST', '/api/jellyfin/quick/check')).json()).toEqual({ done: false })
    approve(code, tv)
    expect((await call('POST', '/api/jellyfin/quick/check')).json()).toEqual({ done: true })
    expect(await me()).toMatchObject({ username: 'lukas', name: 'Lukas TV' })
    expect(color(tv.image)).toBe('blau')
    expect((await link()).account).toEqual({ name: 'Lukas TV', error: null, pending: false, lost: false })
    // Den Code kann niemand ein zweites Mal einlösen.
    expect((await call('POST', '/api/jellyfin/quick/check')).statusCode).toBe(410)
  })
  it('gleicht das Bild in beide Richtungen ab', async () => {
    await call('PUT', '/api/profile/picture', { image: red.toString('base64') })
    expect(color(tv.image)).toBe('rot')
    setImage(tv, blue)
    tv.Name = 'Lukas im Wohnzimmer'
    // Nachgesehen wird höchstens einmal je Minute.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 })
    await me()
    vi.useRealTimers()
    await expect.poll(async () => (await me()).name).toBe('Lukas im Wohnzimmer')
    expect(await seen((await me()).picture)).toBe('blau')
    await call('DELETE', '/api/profile/picture')
    expect(tv.image).toBeNull()
  })
  it('holt nach, was Jellyfin verpasst hat', async () => {
    jellyfinState.down = true
    expect((await call('PUT', '/api/profile/picture', { image: red.toString('base64') })).statusCode).toBe(200)
    expect((await link()).account).toMatchObject({ pending: true, error: 'Jellyfin ist nicht zu erreichen' })
    jellyfinState.down = false
    await call('PUT', '/api/profile/picture', { image: blue.toString('base64') })
    expect((await link()).account).toMatchObject({ pending: false, error: null })
    expect(color(tv.image)).toBe('blau')
  })
  it('übernimmt beim Anmelden mit Passwort Name und Bild und achtet ein Verbot', async () => {
    setImage(kind, red)
    expect((await call('POST', '/api/jellyfin/link', { username: 'Kind', password: 'falsch' }, gast)).statusCode).toBe(400)
    expect((await me(gast)).name).toBeNull()
    expect((await call('POST', '/api/jellyfin/link', { username: 'kind', password: 'filmabend' }, gast)).json().name).toBe('Kind')
    expect(await seen((await me(gast)).picture)).toBe('rot')
    // Darf der Nutzer sein Bild dort nicht ändern, bleibt es in Sonocrate trotzdem gewählt.
    await call('PUT', '/api/profile/picture', { image: blue.toString('base64') }, gast)
    expect((await link(gast)).account).toMatchObject({ pending: false, error: 'Jellyfin erlaubt dir nicht, dein Profilbild zu ändern' })
    expect(await seen((await me(gast)).picture)).toBe('blau')
    expect(color(kind.image)).toBe('rot')
  })
  it('gibt Token und Adresse nie heraus und speichert das Token verschlüsselt', async () => {
    const [token] = [...jellyfinState.tokens].find(([, id]) => id === tv.Id)!
    const all = [await link(), await me(), (await call('GET', '/api/users')).json()].map((x) => JSON.stringify(x)).join()
    expect(all).not.toContain(token)
    expect(readFileSync(join(dir, 'data', 'bibliothek.db')).includes(token)).toBe(false)
    expect(JSON.stringify(await link(gast))).not.toContain('18096')
  })
  it('merkt, wenn Jellyfin die Verbindung beendet, und trennt sauber', async () => {
    for (const [t, id] of jellyfinState.tokens) if (id === kind.Id) jellyfinState.tokens.delete(t)
    await call('PUT', '/api/profile/picture', { image: red.toString('base64') }, gast)
    expect((await link(gast)).account.error).toContain('Verbinde dich neu')
    expect((await call('GET', '/api/me', undefined, gast)).statusCode).toBe(200)
    await call('DELETE', '/api/jellyfin/link')
    expect([...jellyfinState.tokens.values()]).not.toContain(tv.Id)
    expect((await link()).account).toBeNull()
    expect((await me()).picture).not.toBeNull()
    await call('DELETE', '/api/users/gast')
    await call('POST', '/api/users', { username: 'gast', password: 'geheim-genug' })
    expect((await call('GET', '/api/users')).json().items.find((u: any) => u.username === 'gast')).toMatchObject({ picture: null, name: null })
  })
})
