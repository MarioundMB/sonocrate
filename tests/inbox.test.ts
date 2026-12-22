import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'
import { Library } from '../server/library/library.ts'
import { guess } from '../server/library/guess.ts'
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
  app = await buildApp(loadConfig({ DEEZER_URL: 'http://127.0.0.1:9', MUSIC_DIR: music, DATA_DIR: data, SCAN_MINUTES: '0', INBOX_WAIT_MINUTES: '0', ONLINE: 'false' }))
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
    expect((await status()).remove).toBe(true)
    expect((await call('PUT', '/api/inbox/remove', { on: false }, guest)).statusCode).toBe(403)
    // Erst einmal ohne Aufräumen. Das kommt weiter unten.
    expect((await call('PUT', '/api/inbox/remove', { on: false })).statusCode).toBe(200)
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
    expect(s.problems.map((p: any) => p.note).sort()).toEqual(['Die Datei ist unvollständig oder beschädigt', expect.stringContaining('steht ein Künstler')])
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
  it('räumt den Download-Ordner auf, aber nur, was sicher in der Bibliothek liegt', async () => {
    const count = files().length
    // Ein echtes neues Album samt Beilagen
    tag(join(inbox, 'Neu', 'CD 1', '01.mp3'), { title: 'Eins', artist: 'Nora', album: 'Neu' })
    writeFileSync(join(inbox, 'Neu', 'CD 1', '01.lrc'), '[00:01.00]Zeile')
    writeFileSync(join(inbox, 'Neu', 'cover.jpg'), Buffer.from([0xff, 0xd8, 0xff, 1]))
    // Zweimal geladen: Die bessere Fassung kommt an, beide Downloads verschwinden.
    tag(join(inbox, 'Doppelt A', '01.mp3'), { title: 'Zweimal', artist: 'Dora', album: 'Doppelt' })
    tag(join(inbox, 'Doppelt B', '01.flac'), { title: 'Zweimal', artist: 'Dora', album: 'Doppelt' })
    // Neben dem Song liegt etwas, das Sonocrate nicht kennt
    tag(join(inbox, 'Notiz', '01.mp3'), { title: 'Notiz', artist: 'Nora', album: 'Notiz' })
    writeFileSync(join(inbox, 'Notiz', 'info.nfo'), 'x')
    // Verweise nach draußen und in den Download-Ordner hinein
    tag(join(base, 'privat', '01.mp3'), { title: 'Privat', artist: 'Paul', album: 'Privat' })
    symlinkSync(join(base, 'privat'), join(inbox, 'Privat'))
    tag(join(inbox, 'Einzig', '01.mp3'), { title: 'Einzig', artist: 'Emil', album: 'Einzig' })
    symlinkSync(join(inbox, 'Einzig'), join(music, 'Emil'))
    await call('PUT', '/api/inbox/remove', { on: true })
    let s = await look()
    s = await look()
    expect(s.locked).toEqual([])
    const left = files(inbox)
    // Auch was früher nur kopiert wurde, ist weg.
    expect(left.filter((f) => !/^(Anders|Privat|Notiz|Einzig|Halb|Ohne|incomplete|r|v)\//.test(f))).toEqual([])
    expect(left).toEqual(expect.arrayContaining(['Anders/1.flac', 'Einzig/01.mp3', 'Notiz/info.nfo', 'Halb/halb.flac', 'Ohne/namenlos.mp3']))
    expect(left).not.toContain('Notiz/01.mp3')
    expect(readdirSync(inbox)).not.toContain('Neu')
    expect(files(join(base, 'privat'))).toEqual(['01.mp3'])
    expect(files()).toEqual(expect.arrayContaining(['Nora/Neu/01.mp3', 'Nora/Neu/01.lrc', 'Nora/Neu/cover.jpg', 'Nora/Notiz/01.mp3', 'Paul/Privat/01.mp3']))
    expect(files().length).toBe(count + 7) // samt Emil über den Verweis
    expect(files().filter((f) => f.startsWith('Dora'))).toEqual(['Dora/Doppelt/01.flac'])
    const notes = s.problems.map((p: any) => p.note).join('\n')
    for (const n of ['bessere Qualität', 'dieselbe Datei', 'Verweis auf einen anderen Ordner']) expect(notes).toContain(n)
    expect((await call('GET', '/api/rest/search3?query=eins nora')).json().searchResult3.song).toHaveLength(1)
  })
  it('löscht nichts, wenn der Song aus der Bibliothek verschwunden ist', async () => {
    tag(join(inbox, 'Weg', '01.mp3'), { title: 'Weg', artist: 'Willi', album: 'Weg' })
    await call('PUT', '/api/inbox/remove', { on: false })
    await look()
    rmSync(join(music, 'Willi'), { recursive: true })
    await call('PUT', '/api/inbox/remove', { on: true })
    await look()
    expect(files(inbox)).toContain('Weg/01.mp3')
  })
  it('räumt auch weg, was schon vor der Auswahl da lag, sortiert es aber nicht ungefragt ein', async () => {
    await call('DELETE', '/api/inbox')
    mkdirSync(join(inbox, 'Alt'), { recursive: true })
    copyFileSync(join(music, 'Kante/Heute (2026)/01 Neu.mp3'), join(inbox, 'Alt', 'vorhanden.mp3'))
    copyFileSync(join(music, 'Kante/Heute (2026)/02 Mehr.mp3'), join(inbox, 'lose.mp3'))
    tag(join(inbox, 'Alt', 'fremd.mp3'), { title: 'Fremd', artist: 'Frida', album: 'Fremd' })
    const count = files().length
    await call('PUT', '/api/inbox', { path: inbox, target: music })
    const s = await look()
    expect(files(inbox)).toContain('Alt/fremd.mp3')
    expect(files(inbox)).not.toContain('Alt/vorhanden.mp3')
    expect(files(inbox)).not.toContain('lose.mp3')
    expect(files()).toHaveLength(count)
    expect(s.old).toBeGreaterThan(0)
    // Kommt der Song später auf anderem Weg an, verschwindet auch der alte Download.
    mkdirSync(join(music, 'Frida'))
    copyFileSync(join(inbox, 'Alt', 'fremd.mp3'), join(music, 'Frida', 'fremd.mp3'))
    await call('POST', '/api/library/scan', {})
    await look()
    await look()
    expect(files(inbox)).not.toContain('Alt/fremd.mp3')
    await call('DELETE', '/api/inbox')
  })
  it('kommt auch ohne Angaben in den Dateien zurecht', async () => {
    await call('DELETE', '/api/inbox')
    await call('PUT', '/api/inbox', { path: inbox, target: music })
    await look()
    const bare = (file: string, seconds = 2) => tag(file, {}, seconds)
    // Lidarr hat ihn einsortiert und dabei die Angaben nachgetragen: anderer Dateiinhalt, gleicher Ton
    bare(join(inbox, 'xyz', 'track.mp3'))
    mkdirSync(join(music, 'Kante', 'Lidarr'), { recursive: true })
    execFileSync('ffmpeg', ['-v', 'error', '-i', join(inbox, 'xyz', 'track.mp3'), '-c', 'copy', '-metadata', 'title=Nachgetragen', '-metadata', 'artist=Kante', '-metadata', 'album=Lidarr', join(music, 'Kante', 'Lidarr', '01.mp3')])
    // Andere Fassung desselben Songs, nur am Namen zu erkennen. Der Künstler steht dort unter seinem alten Namen.
    tag(join(music, 'Kante', 'Einzeln', '1.mp3'), { title: 'KLETTER-TURM!', artist: 'Kante', album: 'Einzeln' }, 5)
    bare(join(inbox, 'TJ_Kante - Irgendwas (2021) [MP3]', '03 - Kletter Turm.mp3'), 5)
    // Wirklich neu, nur mit Namen
    bare(join(inbox, 'TJ_Kante - Neuland (2022) [WEB FLAC]', '01. Aufbruch.flac'), 3)
    bare(join(inbox, 'TJ_Kante - Neuland (2022) [WEB FLAC]', '02. Ankunft.flac'), 4)
    // Nichts zu erkennen
    bare(join(inbox, 'track99.mp3'), 7)
    await call('POST', '/api/library/scan', {})
    await look()
    const s = await look()
    const left = files(inbox)
    for (const gone of ['xyz/track.mp3', 'TJ_Kante - Irgendwas (2021) [MP3]/03 - Kletter Turm.mp3', 'TJ_Kante - Neuland (2022) [WEB FLAC]/01. Aufbruch.flac']) expect(left).not.toContain(gone)
    expect(left).toContain('track99.mp3')
    expect(s.problems.find((p: any) => p.path.endsWith('track99.mp3')).note).toContain('Künstler')
    expect(files().filter((f) => f.includes('Neuland'))).toEqual(['Kante/Neuland (2022)/01. Aufbruch.flac', 'Kante/Neuland (2022)/02. Ankunft.flac'])
    const { album, song } = (await call('GET', '/api/rest/search3?query=neuland')).json().searchResult3
    expect(album).toMatchObject([{ name: 'Neuland', artist: 'Kante', songCount: 2, year: 2022 }])
    expect(song.map((x: any) => x.title).sort()).toEqual(['Ankunft', 'Aufbruch'])
  })
  it('liest Künstler, Album und Titel aus üblichen Namen', () => {
    const at = (path: string) => { const { artist, album, title, track, year } = guess(join('/dl', path), '/dl'); return [artist, album, title, track, year] }
    expect(at('Papa Roach - Infest (2000) [FLAC]/02 - Last Resort.flac')).toEqual(['Papa Roach', 'Infest', 'Last Resort', 2, 2000])
    expect(at('Papa Roach/2000 - Infest/02. Last Resort.mp3')).toEqual(['Papa Roach', 'Infest', 'Last Resort', 2, 2000])
    expect(at('Papa_Roach-Infest-WEB-2000-GRP/02-papa_roach-last_resort.mp3')).toEqual(['Papa Roach', 'Infest', 'last resort', 2, 2000])
    expect(at('Papa Roach - Infest/CD 1/Papa Roach - Infest - 02 - Last Resort.mp3')).toEqual(['Papa Roach', 'Infest', 'Last Resort', 2, undefined])
    expect(at('Papa Roach - Last Resort.mp3')).toEqual(['Papa Roach', undefined, 'Last Resort', undefined, undefined])
    expect(at('TJ_beastboy - 29 YEARS/29 YEARS.mp3').slice(0, 2)).toEqual(['TJ_beastboy', '29 YEARS'])
    expect(at('Musik/Last Resort.mp3')[0]).toBeUndefined()
    expect(at('Last Resort.mp3')[0]).toBeUndefined()
  })
  it('vergisst alles, wenn man den Ordner abwählt', async () => {
    await call('PUT', '/api/inbox', { path: inbox, target: music })
    await look()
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
    // Nach dem Umstellen von Rechten sieht alles frisch aus. Bekanntes wird trotzdem aufgeräumt.
    mkdirSync(join(m, 'A'))
    copyFileSync(join(i, 'x', '1.mp3'), join(m, 'A', '1.mp3'))
    lib.db.prepare("INSERT INTO inbox_files (path, mtime, size, state, at) SELECT ?, 1000, ?, 'known', 0").run(join(i, 'x', '1.mp3'), readFileSync(join(i, 'x', '1.mp3')).length)
    await lib.scanner.scan()
    chmodSync(join(i, 'x', '1.mp3'), 0o600)
    await lib.inbox.run()
    expect(files(i)).toEqual([])
    expect(files(m)).toEqual(['A/1.mp3'])
    await lib.close()
  })
})
