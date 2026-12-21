import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'
import { Library } from '../server/library/library.ts'
import { safeName } from '../server/library/inbox.ts'

const base = mkdtempSync(join(tmpdir(), 'pk-eingang-'))
const [music, inbox, data] = ['musik', 'downloads', 'daten'].map((d) => join(base, d)) as [string, string, string]
let app: FastifyInstance
let admin: Record<string, string>
let guest: Record<string, string>
let freq = 300
const tag = (file: string, meta: Record<string, string>, seconds = 2) => {
  mkdirSync(dirname(file), { recursive: true })
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=f=${(freq += 37)}:d=${seconds}`, ...Object.entries(meta).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]), file])
}
const call = async (method: any, url: string, payload?: object, headers = admin) => app.inject({ method, url, headers, payload })
const status = async () => (await call('GET', '/api/inbox')).json().inbox
const look = async (old = false) => {
  await call('POST', '/api/inbox/run', { old })
  for (;;) { const s = await status(); if (!s.running) return s; await new Promise((r) => setTimeout(r, 30)) }
}
const files = (dir = music): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1)).sort()

beforeAll(async () => {
  tag(join(music, 'Kante', 'Heute (2026)', '01 Neu.mp3'), { title: 'Neu', artist: 'Kante', album: 'Heute', track: '1', date: '2026' })
  tag(join(inbox, 'Uralt', '01.mp3'), { title: 'Uralt', artist: 'Opa', album: 'Früher' })
  app = await buildApp(loadConfig({ MUSIC_DIR: music, DATA_DIR: data, SCAN_MINUTES: '0', INBOX_WAIT_MINUTES: '0', ONLINE: 'false' }))
  const cookie = (r: any) => ({ cookie: `${r.cookies[0].name}=${r.cookies[0].value}` })
  admin = cookie(await call('POST', '/api/setup', { username: 'chef', password: 'geheim-genug' }, {}))
  await call('POST', '/api/users', { username: 'gast', password: 'geheim-genug' })
  guest = cookie(await call('POST', '/api/login', { username: 'gast', password: 'geheim-genug' }, {}))
}, 30_000)
afterAll(async () => {
  await app.close()
  rmSync(base, { recursive: true })
})

describe('Download-Ordner', () => {
  it('dürfen nur Admins wählen, und nicht im Musikordner', async () => {
    expect(await status()).toBeNull()
    expect((await call('PUT', '/api/inbox', { path: inbox, target: music }, guest)).statusCode).toBe(403)
    expect((await call('GET', '/api/inbox', undefined, guest)).statusCode).toBe(403)
    for (const [path, target] of [[music, music], [join(music, 'Kante'), music], [base, music], [inbox, inbox], ['/gibt/es/nicht', music]])
      expect((await call('PUT', '/api/inbox', { path, target })).statusCode).toBe(400)
    expect((await call('PUT', '/api/inbox', { path: inbox, target: music })).statusCode).toBe(200)
    expect((await call('POST', '/api/library/folders', { path: join(inbox, 'Uralt') })).statusCode).toBe(400)
  })
  it('lässt Altes liegen, bis man es sagt', async () => {
    expect(await look()).toMatchObject({ old: 1, placed: [], error: null })
    expect(files()).toEqual(['Kante/Heute (2026)/01 Neu.mp3'])
    expect((await look(true)).placed).toMatchObject([{ artist: 'Opa', album: 'Früher', songs: 1 }])
    expect(files()).toContain('Opa/Früher/01.mp3')
  })
  it('sortiert Neues ein, mit Cover und Songtext, und lässt den Download stehen', async () => {
    const dir = join(inbox, 'TJ_Kante - Cyber 2017')
    tag(join(dir, 'CD 1', '01 Eins.mp3'), { title: 'Eins', artist: 'TJ_Kante', album: 'Cyber: Lvl1/2', date: '2017', disc: '1', track: '1' })
    tag(join(dir, 'CD 2', '01 Eins.mp3'), { title: 'Zwei', artist: 'TJ_Kante feat. Gast', album: 'Cyber: Lvl1/2', date: '2017', disc: '2', track: '1' })
    writeFileSync(join(dir, 'CD 1', '01 Eins.lrc'), '[00:01.00]Zeile')
    writeFileSync(join(dir, 'Folder.jpg'), Buffer.from([0xff, 0xd8, 0xff]))
    const { artists } = (await call('GET', '/api/rest/getArtists')).json()
    expect(JSON.stringify(artists)).not.toContain('TJ_Kante')
    const before = files(inbox)
    expect((await look()).problems).toEqual([])
    expect(files().filter((f) => f.startsWith('TJ_'))).toEqual([
      'TJ_Kante/Cyber_ Lvl1_2 (2017)/CD 1/01 Eins.lrc', 'TJ_Kante/Cyber_ Lvl1_2 (2017)/CD 1/01 Eins.mp3', 'TJ_Kante/Cyber_ Lvl1_2 (2017)/CD 2/01 Eins.mp3', 'TJ_Kante/Cyber_ Lvl1_2 (2017)/folder.jpg'])
    expect(files(inbox)).toEqual(before)
    const found = (await call('GET', '/api/rest/search3?query=cyber')).json().searchResult3
    expect(found.album).toMatchObject([{ songCount: 2, artist: 'TJ_Kante' }])
  })
  it('nimmt den Ordner des zusammengelegten Künstlers und ergänzt vorhandene Alben', async () => {
    const all = (await call('GET', '/api/rest/getArtists')).json().artists.index.flatMap((i: any) => i.artist)
    const id = (n: string) => all.find((a: any) => a.name === n).id
    expect((await call('POST', `/api/artists/${id('TJ_Kante')}/merge`, { into: id('Kante') })).statusCode).toBe(200)
    tag(join(inbox, 'a', 'x.mp3'), { title: 'Noch', artist: 'TJ_Kante', album: 'Später' })
    tag(join(inbox, 'b', '02 Mehr.mp3'), { title: 'Mehr', artist: 'Kante', album: 'Heute', track: '2' })
    await look()
    expect(files()).toEqual(expect.arrayContaining(['Kante/Heute (2026)/02 Mehr.mp3', 'Kante/Später/x.mp3']))
  })
  it('legt nichts doppelt ab, auch wenn Lidarr schneller war und die Angaben geändert hat', async () => {
    const count = files().length
    mkdirSync(join(inbox, 'Kopie'))
    copyFileSync(join(music, 'Kante/Heute (2026)/01 Neu.mp3'), join(inbox, 'Kopie', 'genau gleich.mp3'))
    tag(join(inbox, 'Anders', '1.flac'), { title: 'NEU!', artist: 'TJ_Kante', album: 'Heute (Deluxe Edition)', track: '1' })
    expect(await look()).toMatchObject({ known: 2, problems: [] })
    expect(files()).toHaveLength(count)
  })
  it('wartet auf laufende Downloads und meldet, was nicht geht', async () => {
    const count = files().length
    tag(join(inbox, 'Lädt', '01.mp3'), { title: 'L1', artist: 'Lena', album: 'Lädt' })
    writeFileSync(join(inbox, 'Lädt', '02.mp3.part'), 'x')
    tag(join(inbox, 'incomplete', 'Y', '01.mp3'), { title: 'Y1', artist: 'Yann', album: 'Y' })
    tag(join(inbox, 'Ohne', 'namenlos.mp3'), {})
    tag(join(inbox, 'Halb', 'halb.flac'), { title: 'Halb', artist: 'Hanna', album: 'Halb' }, 20)
    const half = readFileSync(join(inbox, 'Halb', 'halb.flac'))
    writeFileSync(join(inbox, 'Halb', 'halb.flac'), half.fill(0, Math.floor(half.length / 3)))
    let s = await look()
    expect(s.waiting).toBe(2)
    expect(s.problems.map((p: any) => p.note).sort()).toEqual(['Die Datei ist unvollständig oder beschädigt', 'In der Datei steht kein Künstler'])
    expect(files()).toHaveLength(count)
    rmSync(join(inbox, 'Lädt', '02.mp3.part'))
    s = await look()
    expect(s.waiting).toBe(1)
    expect(files()).toContain('Lena/Lädt/01.mp3')
  })
  it('überschreibt nichts und schreibt nie aus dem Musikordner hinaus', async () => {
    mkdirSync(join(music, 'Rita/Da'), { recursive: true })
    writeFileSync(join(music, 'Rita/Da/01.mp3'), 'gehört jemandem')
    tag(join(inbox, 'r', '01.mp3'), { title: 'R', artist: 'Rita', album: 'Da' })
    tag(join(inbox, 'boese', '01.mp3'), { title: 'B', artist: '../../..', album: '..' })
    mkdirSync(join(base, 'fremd'))
    symlinkSync(join(base, 'fremd'), join(music, 'Verweis'))
    tag(join(inbox, 'v', '01.mp3'), { title: 'V', artist: 'Verweis', album: 'V' })
    const s = await look()
    expect(readFileSync(join(music, 'Rita/Da/01.mp3'), 'utf8')).toBe('gehört jemandem')
    expect(files(join(base, 'fremd'))).toEqual([])
    expect(s.problems.map((p: any) => p.note).join()).toMatch(/schon eine andere Datei.*|führt aus dem Musikordner/)
    expect(readdirSync(base).sort()).toEqual(['daten', 'downloads', 'fremd', 'musik'])
    expect(['../../..', 'CON:<>', ' .a. ', 'ü'.repeat(200)].map(safeName)).toEqual(['_.._', 'CON_', 'a', 'ü'.repeat(80)])
  })
  it('vergisst alles, wenn man den Ordner abwählt', async () => {
    const count = files().length
    expect((await call('DELETE', '/api/inbox')).statusCode).toBe(200)
    expect(await status()).toBeNull()
    expect(files()).toHaveLength(count)
  })
  it('wartet, bis ein Ordner lange genug ruht', async () => {
    const [m, i, d] = ['m2', 'i2', 'd2'].map((x) => join(base, x)) as [string, string, string]
    mkdirSync(m); mkdirSync(i)
    const lib = new Library(m, d, undefined, undefined, undefined, 60_000)
    await lib.inbox.configure(i, m)
    tag(join(i, 'x', '1.mp3'), { title: 'T', artist: 'A', album: 'B' })
    // Ein zurückgestelltes Dateidatum täuscht nicht.
    utimesSync(join(i, 'x', '1.mp3'), 1, 1)
    await lib.inbox.run()
    expect(lib.inbox.status()).toMatchObject({ waiting: 1, placed: [] })
    expect(files(m)).toEqual([])
    await lib.close()
  })
})
