import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSocket } from 'node:dgram'
import { createServer as createTls } from 'node:tls'
import { encode, frames } from '../server/speakers/cast.ts'
import type { Net } from '../server/speakers/scan.ts'

/** Zwei nachgebaute Lautsprecher: einer spricht Google Cast, einer DLNA. Sie holen die Musik wirklich beim Server ab. */

export interface FakeSpeaker { loads: { url: string; mime: string; title: string; at: number; bytes: number; status: number }[]; playing: boolean; time: number; volume: number; finish(): void; takeOver(): void }
const port = (s: { address(): unknown }) => (s.address() as AddressInfo).port
const NS = 'urn:x-cast:com.google.cast.'

export async function startSpeakers(fixed?: { cast: number; http: number }): Promise<{ cast: FakeSpeaker; dlna: FakeSpeaker; net: Net; close(): void }> {
  const dir = mkdtempSync(join(tmpdir(), 'pk-cast-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=cast', '-keyout', join(dir, 'k'), '-out', join(dir, 'c')], { stdio: 'ignore' })
  const [key, cert] = [readFileSync(join(dir, 'k')), readFileSync(join(dir, 'c'))]
  rmSync(dir, { recursive: true })
  const fetchSong = async (s: FakeSpeaker, url: string, mime: string, title: string, at: number) => {
    const entry = { url, mime, title, at, bytes: 0, status: 0 }
    s.loads.push(entry)
    try { const res = await fetch(url); entry.status = res.status; entry.bytes = (await res.arrayBuffer()).byteLength } catch { /* Server weg */ }
  }

  let media = 0
  let idle: string | undefined
  let app = false
  const clients = new Set<(ns: string, from: string, p: object) => void>()
  const cast: FakeSpeaker = {
    loads: [], playing: false, time: 0, volume: 0.4,
    finish() { this.playing = false; idle = 'FINISHED'; tellMedia() }, takeOver() { app = false; this.playing = false; tellReceiver() },
  }
  const mediaStatus = (requestId = 0) => ({ type: 'MEDIA_STATUS', requestId, status: media ? [{ mediaSessionId: media, playerState: idle ? 'IDLE' : cast.playing ? 'PLAYING' : 'PAUSED', idleReason: idle, currentTime: cast.time }] : [] })
  const receiver = (requestId = 0) => ({ type: 'RECEIVER_STATUS', requestId, status: { volume: { level: cast.volume }, applications: app ? [{ appId: 'CC1AD845', sessionId: 's1', transportId: 't1' }] : [] } })
  const tellMedia = () => { for (const c of clients) c('media', 't1', mediaStatus()) }
  const tellReceiver = () => { for (const c of clients) c('receiver', 'receiver-0', receiver()) }
  const tls = createTls({ key, cert }, (socket) => {
    const send = (ns: string, from: string, p: object) => { if (!socket.destroyed) socket.write(encode(from, 'sender-0', NS + ns, p)) }
    clients.add(send)
    socket.on('close', () => clients.delete(send)).on('error', () => {})
    socket.on('data', frames(({ ns, payload: p }) => {
      const kind = ns.replace(NS, '')
      if (p.type === 'PING') return send(kind, 'receiver-0', { type: 'PONG' })
      if (p.type === 'LAUNCH') { app = true; return send(kind, 'receiver-0', receiver(p.requestId)) }
      if (p.type === 'SET_VOLUME') { cast.volume = p.volume.level; return send(kind, 'receiver-0', receiver(p.requestId)) }
      if (kind !== 'media') return
      if (p.type === 'LOAD') {
        media++
        idle = undefined
        cast.playing = p.autoplay
        cast.time = p.currentTime
        void fetchSong(cast, p.media.contentId, p.media.contentType, p.media.metadata.title, p.currentTime)
      }
      if (p.type === 'PLAY') cast.playing = true
      if (p.type === 'PAUSE') cast.playing = false
      if (p.type === 'SEEK') cast.time = p.currentTime
      send('media', 't1', mediaStatus(p.requestId))
    }))
  })

  let uri = { url: '', title: '' }
  let stopped = true
  const dlna: FakeSpeaker = { loads: [], playing: false, time: 0, volume: 0.25, finish() { this.playing = false; stopped = true }, takeOver() {} }
  const http: Server = createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    if (req.url!.startsWith('/setup/eureka_info')) return res.end(JSON.stringify({ name: 'Küche', device_info: { ssdp_udn: 'cast-1' } }))
    if (req.url === '/desc.xml') return res.end(`<?xml version="1.0"?><root><device><friendlyName>Wohnzimmer &amp; Flur</friendlyName><UDN>uuid:dlna-1</UDN><serviceList>
      <service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/rc</controlURL></service>
      <service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/avt</controlURL></service></serviceList></device></root>`)
    const action = /#(\w+)"$/.exec(String(req.headers.soapaction))?.[1]
    const arg = (n: string) => new RegExp(`<${n}>([^<]*)</${n}>`).exec(body)?.[1] ?? ''
    const plain = (s: string) => s.replace(/&#(\d+);/g, (_, d) => String.fromCharCode(d))
    const answer = (inner = '') => res.end(`<s:Envelope><s:Body><u:${action}Response>${inner}</u:${action}Response></s:Body></s:Envelope>`)
    const clock = `0:${String(Math.floor(dlna.time / 60)).padStart(2, '0')}:${String(dlna.time % 60).padStart(2, '0')}`
    if (action === 'SetAVTransportURI') { uri = { url: plain(arg('CurrentURI')), title: /<dc:title>(.*?)<\/dc:title>/.exec(plain(arg('CurrentURIMetaData')))?.[1] ?? '' }; dlna.time = 0; void fetchSong(dlna, uri.url, 'audio/mpeg', uri.title, 0) }
    if (action === 'Play') { dlna.playing = true; stopped = false }
    if (action === 'Pause') dlna.playing = false
    if (action === 'Stop') { dlna.playing = false; stopped = true }
    if (action === 'Seek') { const [h, m, s] = arg('Target').split(':').map(Number); dlna.time = h! * 3600 + m! * 60 + s! }
    if (action === 'SetVolume') dlna.volume = Number(arg('DesiredVolume')) / 100
    if (action === 'GetVolume') return answer(`<CurrentVolume>${dlna.volume * 100}</CurrentVolume>`)
    if (action === 'GetTransportInfo') return answer(`<CurrentTransportState>${dlna.playing ? 'PLAYING' : stopped ? 'STOPPED' : 'PAUSED_PLAYBACK'}</CurrentTransportState>`)
    if (action === 'GetPositionInfo') return answer(`<RelTime>${clock}</RelTime>`)
    if (!action) { res.statusCode = 404; return res.end() }
    answer()
  })
  await new Promise<void>((ok) => tls.listen(fixed?.cast ?? 0, '127.0.0.1', ok))
  await new Promise<void>((ok) => http.listen(fixed?.http ?? 0, '127.0.0.1', ok))
  const udp = createSocket('udp4')
  udp.on('message', (m, from) => {
    if (!m.toString().startsWith('M-SEARCH')) return
    udp.send(`HTTP/1.1 200 OK\r\nLOCATION: http://127.0.0.1:${port(http)}/desc.xml\r\nST: x\r\n\r\n`, from.port, from.address)
    // Ein fremdes Ziel darf der Server nie ansprechen.
    udp.send('HTTP/1.1 200 OK\r\nLOCATION: http://10.9.9.9/desc.xml\r\n\r\n', from.port, from.address)
  })
  await new Promise<void>((ok) => udp.bind(0, '127.0.0.1', ok))
  const ticker = setInterval(() => { for (const s of [cast, dlna]) if (s.playing) s.time++ }, 1000)
  return {
    cast, dlna, net: { hosts: ['127.0.0.1'], cast: port(tls), castInfo: port(http), ssdp: port(udp), known: [] },
    close() { clearInterval(ticker); tls.close(); http.close(); http.closeAllConnections(); udp.close(); for (const c of clients) void c },
  }
}
