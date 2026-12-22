import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Library } from '../server/library/library.ts'
import type { OnlineOptions, OnlineSources } from '../server/library/online.ts'
import { DiscoverError } from '../server/musicbrainz.ts'
import { webSources } from '../server/web-sources.ts'

const picture = (color: string) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=${color}:s=300x300`, '-frames:v', '1', '-f', 'mjpeg', 'pipe:1'])
const RED = picture('red')
const BLUE = picture('blue')
const tag = (file: string, meta: Record<string, string>, cover?: string) =>
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=2', ...(cover ? ['-i', cover, '-map', '0', '-map', '1', '-c:v', 'copy', '-disposition:v', 'attached_pic'] : []),
    ...Object.entries(meta).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]), file])

let root: string
let dataDir: string
let lib: Library
let options: OnlineOptions
let asked: string[]
let down = false
const sources: OnlineSources = {
  albumImage: async (q) => { asked.push(`album ${q.artist}/${q.title}/${q.mbid ?? '-'}`); if (down) throw new Error('weg'); return q.title === 'Unbekanntes' ? null : RED },
  artistImage: async (q) => { asked.push(`artist ${q.name}/${q.mbid ?? '-'}`); if (down) throw new Error('weg'); return BLUE },
  options: async () => [], pick: async () => null,
  lyrics: async (q) => { asked.push(`text ${q.title}`); if (down) throw new Error('weg'); return q.title === 'Ohne' ? null : '[00:01.00]La\n[00:02.00]Lala' },
}
const album = (dir: string, artist: string, name: string, extra: Record<string, string> = {}, cover?: string) => {
  mkdirSync(join(root, dir), { recursive: true })
  tag(join(root, dir, '01.mp3'), { title: `${name} 1`, artist, album: name, track: '1', ...extra }, cover)
}
const run = async () => {
  await lib.scanner.scan()
  // Bei neuen Songs läuft die Suche schon von selbst an.
  if (!lib.online!.status.running) lib.online!.start()
  for (;;) {
    await new Promise((r) => setTimeout(r, 25))
    if (!lib.online!.status.running) return lib.online!.status
  }
}
const open = () => { lib = new Library(root, dataDir, sources, () => options) }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pk-bilder-'))
  dataDir = mkdtempSync(join(tmpdir(), 'pk-bilder-data-'))
  options = { images: true, saveImages: true, lyrics: true, fixCovers: false, credits: false }
  asked = []
  down = false
  open()
})
afterEach(async () => {
  await lib.close()
  rmSync(root, { recursive: true, force: true })
  rmSync(dataDir, { recursive: true, force: true })
})

describe('Deezer als zweite Bildquelle', () => {
  it('springt nur ein, wo das offizielle Cover fehlt, und nur bei eindeutigen Namen', async () => {
    const server = createServer((req, res) => {
      if (req.url!.includes('front-1200')) { res.writeHead(req.url!.includes('/da/') ? 200 : 404); return res.end(req.url!.includes('/da/') ? RED : '') }
      res.end(BLUE)
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const mb = { findAlbum: async (t: string) => (t === 'Da' ? 'da' : 'fehlt'), find: async () => { throw new DiscoverError('unbekannt', 404) } }
    const finds: unknown[] = []
    const deezer = { albumCover: async () => `${base}/blau.jpg`, find: async (names: string[], sure: boolean) => { finds.push(sure); return names[0] === 'Doina' ? { id: 'dz-1', picture: `${base}/blau.jpg` } : null } }
    const web = webSources(mb as any, { coverart: base, lrclib: '' }, async () => undefined, deezer as any)
    const size = async (p: Promise<Uint8Array | null>) => (await p)?.length ?? null
    expect(await size(web.albumImage({ title: 'Da', artist: 'X', missing: true }))).toBe(RED.length)
    expect(await size(web.albumImage({ title: 'Weg', artist: 'X', missing: true }))).toBe(BLUE.length)
    // Beim Berichtigen vorhandener Cover zählt nur das offizielle.
    expect(await size(web.albumImage({ title: 'Weg', artist: 'X' }))).toBeNull()
    expect(await size(web.artistImage({ name: 'Doina' }))).toBe(BLUE.length)
    expect(await size(web.artistImage({ name: 'Ian' }))).toBeNull()
    expect(finds).toEqual([true, true])
    server.close()
  })
})

describe('Bilder ergänzen', () => {
  it('legt fehlende Bilder neben die Musik und fragt nur einmal', async () => {
    album('Karla/2020 - Erstes', 'Karla', 'Erstes', { MUSICBRAINZ_RELEASEGROUPID: 'rg-1' })
    expect(await run()).toMatchObject({ found: 2, saved: 2, error: null })
    expect(asked[0]).toMatch(/^album Karla\/Erstes/)
    expect(readFileSync(join(root, 'Karla/2020 - Erstes/cover.jpg')).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]))
    expect(existsSync(join(root, 'Karla/artist.jpg'))).toBe(true)
    asked.length = 0
    await run()
    expect(asked).toEqual([])
  })
  it('überschreibt nie etwas und lässt fremde Ordner in Ruhe', async () => {
    album('Karla/Hat eins', 'Karla', 'Hat eins')
    writeFileSync(join(root, 'Karla/Hat eins/Folder.jpg'), BLUE)
    writeFileSync(join(root, 'Karla/artist.png'), BLUE)
    // Sammelordner: zwei Alben in einem Ordner, dazu lose Songs direkt im Musikordner
    album('Gemischt', 'Anna', 'A')
    tag(join(root, 'Gemischt', '02.mp3'), { title: 'x', artist: 'Bert', album: 'B' })
    tag(join(root, 'lose.mp3'), { title: 'y', artist: 'Cleo', album: 'C' })
    await run()
    expect(readFileSync(join(root, 'Karla/Hat eins/Folder.jpg'))).toEqual(BLUE)
    for (const f of ['Karla/Hat eins/cover.jpg', 'Karla/artist.jpg', 'Gemischt/cover.jpg', 'Gemischt/artist.jpg', 'cover.jpg', 'artist.jpg']) expect(existsSync(join(root, f)), f).toBe(false)
    // In Sonocrate selbst sind die Bilder trotzdem da.
    const [a] = lib.db.prepare("SELECT id FROM albums WHERE name = 'A'").all()
    expect(existsSync(lib.online!.imageFile(a!.id as string))).toBe(true)
  })
  it('nimmt für Alben mit mehreren CDs den gemeinsamen Ordner und eingebettete Cover zuerst', async () => {
    writeFileSync(join(dataDir, 'blau.jpg'), BLUE)
    album('Karla/Doppelt/CD 1', 'Karla', 'Doppelt', { disc: '1' })
    album('Karla/Doppelt/CD 2', 'Karla', 'Doppelt', { disc: '2' })
    album('Karla/Mit Bild', 'Karla', 'Mit Bild', {}, join(dataDir, 'blau.jpg'))
    await run()
    expect(existsSync(join(root, 'Karla/Doppelt/cover.jpg'))).toBe(true)
    expect(existsSync(join(root, 'Karla/Doppelt/CD 1/cover.jpg'))).toBe(false)
    expect(existsSync(join(root, 'Karla/Mit Bild/cover.jpg'))).toBe(true)
    expect(asked.some((x) => x.includes('Mit Bild'))).toBe(false)
  })
  it('speichert ohne Schalter nur bei sich und erklärt fehlende Rechte', async () => {
    options.saveImages = false
    album('Karla/Erstes', 'Karla', 'Erstes')
    expect(await run()).toMatchObject({ found: 2, saved: 0, error: null })
    expect(existsSync(join(root, 'Karla/Erstes/cover.jpg'))).toBe(false)
    options.saveImages = true
    if (process.getuid?.() !== 0) {
      chmodSync(join(root, 'Karla/Erstes'), 0o555)
      expect((await run()).error).toContain('Rechte')
      chmodSync(join(root, 'Karla/Erstes'), 0o755)
    }
    expect(await run()).toMatchObject({ found: 0, saved: 2 })
  })
  it('merkt sich Fehlendes und gibt bei Ausfällen auf, ohne es sich zu merken', async () => {
    album('Karla/Unbekanntes', 'Karla', 'Unbekanntes')
    for (const n of [1, 2, 3, 4, 5]) album(`K${n}/Album`, `K${n}`, `Album ${n}`)
    down = true
    expect((await run()).error).toContain('gerade nicht')
    expect(asked).toHaveLength(3)
    down = false
    asked.length = 0
    await run()
    expect(asked).toHaveLength(12)
    asked.length = 0
    await run()
    expect(asked).toEqual([])
  })
})

describe('Falsche Cover', () => {
  const pixel = (file: Buffer) => execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { input: file })
  const isRed = (file: Buffer) => { const p = pixel(file); return p[0]! > 150 && p[2]! < 80 }
  const cover = async (id: string) => { const { body } = await lib.covers.get(id, 640); const parts: Buffer[] = []; for await (const c of body!) parts.push(c); return Buffer.concat(parts) }
  const idOf = (name: string) => lib.db.prepare('SELECT id FROM albums WHERE name = ?').get(name)!.id as string

  it('ersetzt nur eindeutig falsche, nie die Datei, und lässt sich zurücknehmen', async () => {
    options = { images: false, saveImages: false, lyrics: false, fixCovers: true, credits: false }
    album('Karla/Falsch', 'Karla', 'Falsch')
    album('Karla/Richtig', 'Karla', 'Richtig')
    writeFileSync(join(root, 'Karla/Falsch/cover.jpg'), BLUE)
    // Dasselbe Bild, nur kleiner, dunkler und stark komprimiert
    writeFileSync(join(root, 'Karla/Richtig/cover.jpg'), execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=120:120,eq=brightness=-0.05', '-q:v', '15', '-f', 'mjpeg', 'pipe:1'], { input: RED }))
    expect(await run()).toMatchObject({ fixed: 1, error: null })
    const id = idOf('Falsch')
    expect(lib.fixedCovers()).toMatchObject([{ id, title: 'Falsch' }])
    expect(lib.chosen.coverId(id)).toMatch(/~/)
    expect(isRed(await cover(id))).toBe(true)
    expect(isRed(await cover(`${id}~0`))).toBe(false)
    expect(readFileSync(join(root, 'Karla/Falsch/cover.jpg'))).toEqual(BLUE)
    await lib.chosen.remove(id)
    expect(isRed(await cover(id))).toBe(false)
    asked.length = 0
    await run()
    expect(asked).toEqual([])
    expect(lib.fixedCovers()).toEqual([])
  })
  it('fasst von Hand Ausgesuchtes nie an, auch nach einem Neustart', async () => {
    options.fixCovers = true
    album('Karla/Eigen', 'Karla', 'Eigen')
    writeFileSync(join(root, 'Karla/Eigen/cover.jpg'), RED)
    await lib.scanner.scan()
    const id = idOf('Eigen')
    await lib.chosen.set(id, BLUE, 'hand')
    const address = lib.chosen.coverId(id)
    await lib.close()
    open()
    await run()
    expect(lib.chosen.coverId(id)).toBe(address)
    expect(isRed(await cover(id))).toBe(false)
  })
  it('nimmt in Ordnern mit mehreren Alben nicht das gemeinsame Bild', async () => {
    options.saveImages = false
    writeFileSync(join(dataDir, 'rot.jpg'), RED)
    album('Alles', 'Anna', 'Mit Bild', {}, join(dataDir, 'rot.jpg'))
    tag(join(root, 'Alles', '02.mp3'), { title: 'x', artist: 'Bert', album: 'Ohne Bild' })
    writeFileSync(join(root, 'Alles/cover.jpg'), BLUE)
    await run()
    expect(isRed(await cover(idOf('Mit Bild')))).toBe(true)
    expect(isRed(await cover(idOf('Ohne Bild')))).toBe(true)
    expect(asked.some((x) => x.includes('Ohne Bild'))).toBe(true)
  })
})

describe('Songtexte aus dem Netz', () => {
  it('fragt nur, wenn lokal nichts liegt, und merkt sich die Antwort', async () => {
    album('Karla/Erstes', 'Karla', 'Erstes')
    tag(join(root, 'Karla/Erstes/02.mp3'), { title: 'Ohne', artist: 'Karla', album: 'Erstes' })
    tag(join(root, 'Karla/Erstes/03.mp3'), { title: 'Lokal', artist: 'Karla', album: 'Erstes' })
    writeFileSync(join(root, 'Karla/Erstes/03.lrc'), '[00:01.00]Eigener Text')
    await run()
    asked.length = 0
    await lib.users.create('chef', 'geheim-genug', true, true)
    const { session } = await lib.login('chef', 'geheim-genug')
    const text = async (title: string) => ((await lib.call('getLyricsBySongId', session, { id: lib.db.prepare('SELECT id FROM songs WHERE title = ?').get(title)!.id as string })) as any).lyricsList.structuredLyrics
    expect(await text('Erstes 1')).toMatchObject([{ synced: true, source: 'LRCLIB', line: [{ start: 1000, value: 'La' }, { start: 2000 }] }])
    await Promise.all([text('Erstes 1'), text('Ohne'), text('Ohne')])
    expect((await text('Lokal'))[0]).not.toHaveProperty('source')
    expect(asked).toEqual(['text Erstes 1', 'text Ohne'])
    options.lyrics = false
    expect(await text('Erstes 1')).toEqual([])
  })
})

describe('Quellen im Netz', () => {
  it('fragt LRCLIB genau und sucht sonst nach passender Länge', async () => {
    const seen: string[] = []
    const record = (over: object) => ({ trackName: 'Lied (Remastered 2011)', artistName: 'Karla', duration: 200, instrumental: false, plainLyrics: 'x', syncedLyrics: null, ...over })
    const server = createServer((req, res) => {
      seen.push(`${req.url} ${req.headers['user-agent']}`)
      const exact = req.url!.startsWith('/api/get')
      res.writeHead(exact && !req.url!.includes('Genau') ? 404 : 200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(exact ? record({ syncedLyrics: 'genau' }) : [record({ duration: 150, syncedLyrics: 'falsche Länge' }), record({}), record({ syncedLyrics: 'passt' }), record({ trackName: 'Anderes', syncedLyrics: 'falsch' })]))
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const web = webSources({} as any, { coverart: '', lrclib: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }, async () => undefined)
    expect(await web.lyrics({ title: 'Genau', artist: 'Karla', album: 'X', seconds: 199.6 })).toBe('genau')
    expect(seen[0]).toContain('duration=200')
    expect(seen[0]).toContain('Sonocrate/')
    expect(await web.lyrics({ title: 'Lied', artist: 'Karla', seconds: 201 })).toBe('passt')
    server.close()
  })
})
