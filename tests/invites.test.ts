import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { findApk } from '../server/app-file.ts'
import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'
import { appLink, parseAppLink } from '../web/src/lib/invite.ts'

/** Kleines ZIP, wie es GitHub oder der Android-Bau schreibt */
function zip(files: Record<string, Buffer | string>): Buffer {
  const parts: Buffer[] = []
  const dir: Buffer[] = []
  let at = 0
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content as string)
    const data = deflateRawSync(raw)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(crc32(raw), 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(name.length, 26)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42)
    parts.push(head, Buffer.from(name), data); dir.push(c, Buffer.from(name))
    at += 30 + name.length + data.length
  }
  const list = Buffer.concat(dir)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(dir.length / 2, 8); end.writeUInt16LE(dir.length / 2, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, list, end])
}
const apk = (appId = 'io.github.marioundmb.sonocrate') => zip({ 'AndroidManifest.xml': 'x', 'assets/capacitor.config.json': JSON.stringify({ appId }) })

describe('Einladungen', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pk-einladung-'))
  let app: FastifyInstance
  let admin: { cookie: string }
  const call = (method: any, url: string, payload?: any, headers: object = {}) => app.inject({ method, url, payload, headers: headers as Record<string, string> })
  const cookie = (r: any) => ({ cookie: `${r.cookies[0].name}=${r.cookies[0].value}` })
  const invite = async (note?: string) => (await call('POST', '/api/invites', { note }, admin)).json() as { id: string; token: string }
  const accept = (token: string, more: object, headers = {}) => call('POST', '/api/invites/accept', { token, password: 'geheim-genug', ...more }, headers)

  beforeAll(async () => {
    app = await buildApp(loadConfig({ MUSIC_DIR: dir, DATA_DIR: join(dir, 'data'), SCAN_MINUTES: '0', ONLINE: 'false' }))
    admin = cookie(await call('POST', '/api/setup', { username: 'lukas', password: 'geheim-genug' }))
  })
  afterAll(async () => { await app.close(); rmSync(dir, { recursive: true }) })

  it('legt mit einer Einladung genau ein Konto an', async () => {
    const { token } = await invite('Mira')
    expect((await call('POST', '/api/invites/check', { token })).json()).toMatchObject({ by: 'lukas', app: false })
    // Ein Fehler beim Ausfüllen verbraucht sie nicht.
    expect((await accept(token, { username: 'mira', email: 'quatsch' })).statusCode).toBe(400)
    expect((await accept(token, { username: 'lukas' })).statusCode).toBe(400)
    const both = await Promise.all([accept(token, { username: 'mira', email: 'Mira@example.org' }), accept(token, { username: 'mira2' })])
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 400])
    const ok = both.find((r) => r.statusCode === 200)!
    expect(ok.json().isAdmin).toBe(false)
    expect((await call('GET', '/api/me', undefined, cookie(ok))).statusCode).toBe(200)
    expect((await call('POST', '/api/invites/check', { token })).statusCode).toBe(410)
    expect((await call('GET', '/api/users', undefined, admin)).json().items).toHaveLength(2)
  })
  it('gibt der Handy-App ihre Token und lässt sie sich mit der E-Mail anmelden', async () => {
    const { token } = await invite()
    const r = await accept(token, { username: 'nico', email: 'nico@example.org', isAdmin: true }, { 'x-sonocrate-app': '1' })
    expect(r.json()).toMatchObject({ username: 'nico', isAdmin: false, token: expect.any(String), mediaToken: expect.any(String) })
    expect((await call('POST', '/api/login', { username: 'NICO@example.org', password: 'geheim-genug' })).json().username).toBe('nico')
    const next = await invite()
    expect((await accept(next.token, { username: 'x', email: 'nico@example.org' })).json().error).toContain('E-Mail')
    expect((await accept(next.token, { username: 'nico@example.org' })).statusCode).toBe(400)
  })
  it('zieht zurück und lässt nur Admins einladen', async () => {
    const a = await invite('weg')
    const list = (await call('GET', '/api/invites', undefined, admin)).json()
    expect(list.items[0]).toMatchObject({ id: a.id, note: 'weg' })
    expect(JSON.stringify(list)).not.toContain(a.token)
    await call('DELETE', `/api/invites/${a.id}`, undefined, admin)
    expect((await accept(a.token, { username: 'zu-spaet' })).statusCode).toBe(410)
    const guest = cookie(await call('POST', '/api/login', { username: 'nico', password: 'geheim-genug' }))
    for (const [m, u] of [['GET', '/api/invites'], ['POST', '/api/invites'], ['DELETE', '/api/invites/x'], ['DELETE', '/api/app/android']]) expect((await call(m, u!, m === 'POST' ? {} : undefined, guest)).statusCode).toBe(403)
    expect((await call('PUT', '/api/app/android', apk(), { ...guest, 'content-type': 'application/octet-stream' })).statusCode).toBe(403)
  })
  it('gilt nicht mehr, wenn der Einladende kein Admin mehr ist', async () => {
    await call('POST', '/api/users/nico', { isAdmin: true }, admin)
    const nico = cookie(await call('POST', '/api/login', { username: 'nico', password: 'geheim-genug' }))
    const { token } = (await call('POST', '/api/invites', {}, nico)).json()
    await call('POST', '/api/users/nico', { isAdmin: false }, admin)
    expect((await call('POST', '/api/invites/check', { token })).statusCode).toBe(410)
  })
  it('nimmt die App als APK oder ZIP und gibt sie ohne Anmeldung heraus', async () => {
    const put = (file: Buffer) => call('PUT', '/api/app/android', file, { ...admin, 'content-type': 'application/octet-stream' })
    expect((await call('GET', '/api/app/android')).statusCode).toBe(404)
    for (const bad of [Buffer.from('nix'), apk('com.fremd.app'), zip({ 'lied.mp3': 'x' })]) expect((await put(bad)).statusCode).toBe(400)
    expect((await put(zip({ 'Sonocrate.apk': apk() }))).statusCode).toBe(200)
    const got = await call('GET', '/api/app/android')
    expect(got.headers['content-type']).toBe('application/vnd.android.package-archive')
    expect(got.rawPayload.equals(apk())).toBe(true)
    expect(findApk(apk()).equals(apk())).toBe(true)
    const { token } = await invite()
    expect((await call('POST', '/api/invites/check', { token })).json().app).toBe(true)
  })
  it('bremst Rateversuche', async () => {
    const codes = []
    for (let i = 0; i < 25; i++) codes.push((await app.inject({ method: 'POST', url: '/api/invites/check', payload: { token: `falsch-${i}` }, remoteAddress: '10.9.9.9' })).statusCode)
    expect(codes[0]).toBe(410)
    expect(codes.at(-1)).toBe(429)
  })
  it('liest nur saubere App-Links', () => {
    const i = { server: 'https://musik.example.de', token: 'a'.repeat(32) }
    const link = appLink(i)
    expect(link).toContain('package=io.github.marioundmb.sonocrate')
    expect(parseAppLink(`sonocrate://${link.slice('intent://'.length).split('#')[0]}`)).toEqual(i)
    for (const bad of ['quatsch', `https://einladung?server=${i.server}&token=${i.token}`, `sonocrate://einladung?server=javascript:alert(1)&token=${i.token}`, `sonocrate://einladung?server=${i.server}&token=kurz`]) expect(parseAppLink(bad)).toBeNull()
  })
})
