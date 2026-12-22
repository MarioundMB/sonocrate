import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startDeezer } from '../mocks/deezer.ts'
import { catalog, startLidarr } from '../mocks/lidarr.ts'
import { startMusicBrainz } from '../mocks/musicbrainz.ts'
import { startSpeakers } from '../mocks/speakers.ts'
import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'
import { describe as describeSpeaker, neighbours } from '../server/speakers/scan.ts'

const port = (s: Server) => (s.address() as AddressInfo).port
const until = async <T,>(read: () => T | Promise<T>, ok: (x: T) => unknown, ms = 8000): Promise<T> => {
  for (const end = Date.now() + ms; ;) {
    const x = await read()
    if (ok(x)) return x
    if (Date.now() > end) throw new Error(`Nicht eingetreten, zuletzt: ${JSON.stringify(x)}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}

describe('Geräte und Lautsprecher', () => {
  const root = mkdtempSync(join(tmpdir(), 'pk-geraete-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'pk-geraete-data-'))
  let servers: Server[]
  let app: FastifyInstance
  let base: string
  let box: Awaited<ReturnType<typeof startSpeakers>>
  let admin: Record<string, string>
  let guest: Record<string, string>
  let songs: any[]
  const call = async (method: any, url: string, payload?: object, headers = admin) => app.inject({ method, url, headers, payload })
  const login = async (username: string) => { const c = (await call('POST', '/api/login', { username, password: 'geheim-genug' }, {})).cookies[0]!; return { cookie: `${c.name}=${c.value}` } }
  const id = (n: number) => String(n).repeat(16)

  /** Verbindet ein Gerät und sammelt, was der Server ihm schickt. */
  async function device(query: string, headers = admin) {
    const stop = new AbortController()
    const res = await fetch(`${base}/api/events${query}`, { headers, signal: stop.signal })
    const events: any[] = []
    const versions: string[] = []
    void (async () => {
      let rest = ''
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return
        const blocks = (rest + value).split('\n\n')
        rest = blocks.pop()!
        for (const b of blocks) {
          const data = /^data: (.*)$/m.exec(b)?.[1]
          if (data) (b.startsWith('event: geraet') ? events.push(JSON.parse(data)) : versions.push(data))
        }
      }
    })().catch(() => {})
    return { status: res.status, events, versions, close: () => stop.abort(), devices: () => events.filter((e) => e.type === 'devices').at(-1)?.items as any[] }
  }
  const state = (patch: object = {}) => ({ queue: songs.map((song, i) => ({ key: i + 1, song })), index: 0, time: 0, playing: true, volume: 0.9, shuffle: false, repeat: 'off', source: '/album/x', sleep: null, rev: 1, ...patch })

  beforeAll(async () => {
    const tag = (n: number, ext: string) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=40', '-metadata', `title=Lied ${n} & <mehr>`, '-metadata', 'artist=Hafenkante', '-metadata', 'album=Ebbe', '-metadata', `track=${n}`, join(root, `${n}.${ext}`)])
    tag(1, 'mp3'); tag(2, 'flac'); tag(3, 'mp3')
    servers = [await startLidarr(0), await startMusicBrainz(0), await startDeezer(0)]
    box = await startSpeakers()
    app = await buildApp(loadConfig({ MUSIC_DIR: root, DATA_DIR: dataDir, SCAN_MINUTES: '0', ONLINE: 'false', LIDARR_URL: `http://127.0.0.1:${port(servers[0]!)}`, LIDARR_API_KEY: 'mock-key', MUSICBRAINZ_URL: `http://127.0.0.1:${port(servers[1]!)}`, DEEZER_URL: `http://127.0.0.1:${port(servers[2]!)}` }), undefined, box.net)
    base = await app.listen({ port: 0, host: '127.0.0.1' })
    const c = (await call('POST', '/api/setup', { username: 'lukas', password: 'geheim-genug' }, {})).cookies[0]!
    admin = { cookie: `${c.name}=${c.value}` }
    await call('POST', '/api/users', { username: 'gast', password: 'geheim-genug' })
    guest = await login('gast')
    await call('POST', '/api/library/scan', {})
    await until(async () => (await call('GET', '/api/library')).json(), (s) => !s.scanning && s.songs === 3)
    songs = (await call('GET', '/api/rest/search3?query=Lied')).json().searchResult3.song.sort((a: any, b: any) => a.track - b.track)
  }, 60_000)
  afterAll(async () => {
    await app.close()
    box.close()
    for (const s of servers) s.close()
    rmSync(root, { recursive: true })
    rmSync(dataDir, { recursive: true })
  })

  it('vermittelt zwischen den Geräten eines Nutzers, und nur zwischen diesen', async () => {
    const [phone, pc, other, old] = [await device(`?device=${id(1)}&name=Handy&kind=handy`), await device(`?device=${id(2)}&name=PC&kind=browser`), await device(`?device=${id(3)}&name=Fremd`, guest), await device('')]
    await until(() => phone.devices(), (d) => d?.length === 2)
    expect(phone.devices().map((d) => [d.name, d.kind, d.playing])).toEqual([['Handy', 'handy', false], ['PC', 'browser', false]])
    expect(other.devices().map((d) => d.name)).toEqual(['Fremd'])

    // Das Handy gibt an den PC ab.
    expect((await call('POST', `/api/devices/${id(2)}/command`, { type: 'load', args: [state({ time: 12 })] })).statusCode).toBe(200)
    const { command } = await until<any>(() => pc.events.find((e) => e.type === 'command'), Boolean)
    expect(command).toMatchObject({ type: 'load', args: [{ time: 12, playing: true, index: 0 }] })
    expect(command.args[0].queue).toHaveLength(3)

    // Der PC meldet seinen Stand samt Bluetooth-Box. Die Warteschlange kommt nur auf Nachfrage.
    await call('PUT', `/api/devices/${id(2)}`, { output: { name: 'JBL Flip', type: 'bluetooth' }, state: state({ index: 1, rev: 7 }) })
    const news = await until<any>(() => phone.events.find((e) => e.type === 'state'), Boolean)
    expect(news).toMatchObject({ id: id(2), state: { index: 1, rev: 7 } })
    expect(news.state.queue).toBeUndefined()
    await until(() => phone.devices(), (d) => d[1].playing)
    expect(phone.devices()[1]).toMatchObject({ output: { name: 'JBL Flip', type: 'bluetooth' }, song: { title: songs[1].title } })
    expect((await call('GET', `/api/devices/${id(2)}`)).json().state.queue).toHaveLength(3)

    // Zwischen zwei Meldungen läuft die Zeit weiter.
    await new Promise((r) => setTimeout(r, 1100))
    expect((await call('GET', `/api/devices/${id(2)}`)).json().state.time).toBeGreaterThan(1)

    // Andere Nutzer kommen weder an Stand noch an Befehle.
    for (const res of [await call('GET', `/api/devices/${id(2)}`, undefined, guest), await call('PUT', `/api/devices/${id(2)}`, { name: 'x' }, guest), await call('POST', `/api/devices/${id(2)}/command`, { type: 'pause' }, guest)]) expect(res.statusCode).toBe(404)
    expect((await call('POST', `/api/devices/${id(2)}/command`, { type: 'eval' })).statusCode).toBe(400)
    expect((await call('GET', `/api/devices/${id(2)}`, undefined, {})).statusCode).toBe(401)
    expect(other.events.every((e) => e.type === 'devices' && e.items.length === 1)).toBe(true)
    // Ältere Apps verstehen Gerätemeldungen nicht und bekommen keine.
    expect(old.events).toEqual([])
    expect(old.versions).toHaveLength(1)

    // Kurz weg heißt noch nicht verschwunden.
    pc.close()
    await until(() => call('POST', `/api/devices/${id(2)}/command`, { type: 'pause' }), (r) => r.statusCode === 409)
    const back = await device(`?device=${id(2)}&name=PC`)
    await until(() => back.devices(), Boolean)
    expect((await call('GET', `/api/devices/${id(2)}`)).json().state.index).toBe(1)
    // Geschlossene Seiten verschwinden sofort.
    expect((await call('DELETE', `/api/devices/${id(2)}`)).statusCode).toBe(200)
    await until(() => phone.devices(), (d) => d.length === 1)
    for (const d of [phone, other, old, back]) d.close()
  })

  it('findet Lautsprecher und spielt darauf, mit Google Cast und mit DLNA', async () => {
    expect((await call('POST', '/api/speakers/search', {})).statusCode).toBe(409)
    await call('PUT', '/api/local', { address: base })
    expect((await call('POST', '/api/speakers/search', {}, guest)).statusCode).toBe(403)
    const { items } = (await call('POST', '/api/speakers/search', {})).json()
    expect(items.map((s: any) => [s.name, s.type, s.added])).toEqual([['Küche', 'cast', false], ['Wohnzimmer & Flur', 'dlna', false]])
    expect((await call('POST', '/api/speakers', { id: 'http://10.0.0.1' })).statusCode).toBe(404)
    const watcher = await device(`?device=${id(4)}&name=Handy`)
    const neighbour = await device(`?device=${id(5)}&name=Gast`, guest)
    for (const s of items) await call('POST', '/api/speakers', { id: s.id })
    await until(() => watcher.devices(), (d) => d?.filter((x) => x.kind === 'lautsprecher').length === 2)

    for (const [i, fake] of [box.cast, box.dlna].entries()) {
      const speaker = items[i].id
      const command = (type: string, ...args: unknown[]) => call('POST', `/api/devices/${speaker}/command`, { type, args })
      const now = async () => (await call('GET', `/api/devices/${speaker}`)).json().state
      expect((await command('resume')).statusCode).toBe(409)
      const res = await command('load', state({ time: 5 }))
      expect(res.json()).toEqual({ ok: true })
      expect(fake.playing).toBe(true)
      expect(fake.time).toBeGreaterThanOrEqual(5)
      await until(() => fake.loads[0], (l) => l && l.bytes > 0)
      expect(fake.loads[0]).toMatchObject({ mime: 'audio/mpeg', status: 200 })
      // Keine Anmeldung in der Adresse, und eine erratene gilt nicht.
      expect(fake.loads[0]!.url).toMatch(/\/api\/speaker\/[\w-]{32}\.mp3$/)
      expect((await call('GET', `/api/speaker/${'a'.repeat(32)}.mp3`, undefined, {})).statusCode).toBe(404)
      const head = await fetch(fake.loads[0]!.url, { method: 'HEAD' })
      expect([head.status, head.headers.get('content-type')]).toEqual([200, 'audio/mpeg'])
      // Es wird nicht plötzlich laut.
      await until(now, (s) => Math.abs(s.volume - fake.volume) < 0.01)
      // Der Gast sieht nur, dass der Lautsprecher belegt ist.
      expect(await until(() => neighbour.devices().find((d) => d.id === speaker), (d) => d.busy)).toMatchObject({ playing: false, song: null })
      expect((await call('POST', `/api/devices/${speaker}/command`, { type: 'pause' }, guest)).statusCode).toBe(409)

      await command('pause')
      expect(fake.playing).toBe(false)
      await command('volume', 0.5)
      expect(fake.volume).toBeCloseTo(0.5)
      await command('seek', 20)
      expect(fake.time).toBe(20)
      await command('resume')
      expect(fake.playing).toBe(true)

      // Song zu Ende: weiter mit dem nächsten. FLAC geht bei Cast direkt, bei DLNA umgewandelt.
      await new Promise((r) => setTimeout(r, 1500))
      fake.finish()
      await until(now, (s) => s.index === 1 && s.playing)
      expect(fake.loads[1]).toMatchObject({ mime: i ? 'audio/mpeg' : 'audio/flac' })
      await command('add', [songs[0]], true)
      const s = await now()
      expect(s.queue.map((q: any) => q.song.track)).toEqual([1, 2, 1, 3])
      await command('move', s.queue[3].key, 2)
      await command('remove', s.queue[2].key)
      expect((await now()).queue.map((q: any) => q.song.track)).toEqual([1, 2, 3])
      await command('jump', s.queue[3].key)
      expect(await now()).toMatchObject({ index: 2, playing: true })
      await new Promise((r) => setTimeout(r, 1500))
      fake.finish()
      await until(now, (x) => !x.playing)
      expect(fake.loads).toHaveLength(3)
    }
    // Übernimmt jemand anderes den Lautsprecher, zeigt Sonocrate nicht weiter „spielt“.
    const cast = items[0].id
    await call('POST', `/api/devices/${cast}/command`, { type: 'load', args: [state()] })
    box.cast.takeOver()
    await until(async () => (await call('GET', `/api/devices/${cast}`)).json().state, (s) => !s.playing)
    expect((await call('DELETE', `/api/speakers/${cast}`)).statusCode).toBe(200)
    await until(() => watcher.devices(), (d) => d.filter((x) => x.kind === 'lautsprecher').length === 1)
    watcher.close()
    neighbour.close()
  }, 40_000)

  it('spricht nur Geräte im eigenen Netz an', () => {
    expect(neighbours('http://192.168.178.20:4600')).toHaveLength(254)
    expect(neighbours('https://musik.example.de')).toEqual([])
    const xml = (url: string) => `<service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>${url}</controlURL></service>`
    expect(describeSpeaker(xml('http://boese.example/x'), 'http://192.168.0.5:80/d')).toBeNull()
    expect(describeSpeaker(xml('ctl'), 'http://192.168.0.5:1400/a/d.xml')).toMatchObject({ host: '192.168.0.5', port: 1400, transport: '/a/ctl' })
  })

  it('ordnet einen Künstler von Hand zu, und „Was fehlt mir?“ hält sich daran', async () => {
    const artist = (await call('GET', '/api/rest/getArtists')).json().artists.index.flatMap((i: any) => i.artist)[0]
    const mb = catalog.artists.find((a) => a.artistName === 'Hafenkante')!.foreignArtistId as string
    const wrong = catalog.artists.find((a) => a.artistName === 'Marla Venn')!.foreignArtistId as string
    const find = async () => (await call('GET', '/api/discover/find?artist=Hafenkante')).json().id
    const url = `/api/artists/${artist.id}/identity`
    expect(await find()).toBe(mb)
    const now = (await call('GET', url)).json()
    expect(now).toMatchObject({ name: 'Hafenkante', current: mb, byHand: false })
    expect(now.items.map((i: any) => [i.id, i.source])).toEqual([[mb, 'MusicBrainz'], ['dz-503', 'Deezer']])
    expect((await call('GET', `${url}/check?candidate=${mb}`)).json()).toMatchObject({ total: 2, own: 1, matches: ['Ebbe'] })
    expect((await call('GET', `${url}/check?candidate=${wrong}`)).json().matches).toEqual([])
    // Anderer Name oder kopierter Link
    expect((await call('GET', `${url}?query=Doina`)).json().items.map((i: any) => i.id)).toEqual(['dz-501', 'dz-502'])
    expect((await call('GET', `${url}?query=${encodeURIComponent('https://www.deezer.com/de/artist/501?x=1')}`)).json().items).toMatchObject([{ id: 'dz-501', name: 'Doina Lunca' }])
    expect((await call('GET', `${url}?query=${encodeURIComponent(`https://musicbrainz.org/artist/${wrong}`)}`)).json().items).toMatchObject([{ id: wrong }])

    expect((await call('PUT', url, { id: 'dz-503' }, guest)).statusCode).toBe(403)
    for (const bad of ['dz-999', 'quatsch', '00000000-0000-4000-8000-999999999999']) expect((await call('PUT', url, { id: bad })).statusCode).toBeGreaterThanOrEqual(400)
    expect(await find()).toBe(mb)
    expect((await call('PUT', url, { id: 'dz-503' })).statusCode).toBe(200)
    expect(await find()).toBe('dz-503')
    expect((await call('GET', url)).json()).toMatchObject({ current: 'dz-503', byHand: true })
    const owned = async (who: string) => (await call('GET', `/api/discover/artist/${who}`)).json().groups.find((g: any) => g.title === 'Ebbe')?.libraryId
    expect(await owned('dz-503')).toMatch(/^al-/)
    // Beim Namensvetter zählt die eigene Musik nicht mehr als vorhanden.
    expect(await owned(mb)).toBeNull()
    expect((await call('PUT', url, { id: wrong })).statusCode).toBe(200)
    expect(await find()).toBe(wrong)
    expect((await call('DELETE', url)).statusCode).toBe(200)
    expect(await find()).toBe(mb)
  })
})
