import { createHash } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { connect } from 'node:net'
import { field } from './dlna.ts'
import type { SpeakerInfo } from './driver.ts'

/** Anschlüsse, an denen gesucht wird. Nur Tests ändern das. */
export interface Net { hosts?: string[]; cast: number; castInfo: number; ssdp: number; /** Bekannte Beschreibungen: Port und Pfad */ known: [number, string][] }
export const NET: Net = { cast: 8009, castInfo: 8008, ssdp: 1900, known: [[1400, '/xml/device_description.xml'], [9197, '/dmr'], [60006, '/upnp/desc/aios_device/aios_device.xml']] }

const makeId = (udn: string) => `lb-${createHash('sha1').update(udn).digest('hex').slice(0, 16)}`
const clean = (s: unknown) => String(s ?? '').replace(/\p{Cc}/gu, '').trim().slice(0, 60)

/** Alle Adressen im selben Netz wie der Server, also .1 bis .254 */
export const neighbours = (address: string): string[] => {
  const ip = /^https?:\/\/(\d+\.\d+\.\d+)\.\d+(?::\d+)?$/.exec(address)?.[1]
  return ip ? Array.from({ length: 254 }, (_, i) => `${ip}.${i + 1}`) : []
}
const answers = (host: string, port: number) => new Promise<boolean>((ok) => {
  const s = connect({ host, port, timeout: 1200 })
  const end = (yes: boolean) => { s.destroy(); ok(yes) }
  s.once('connect', () => end(true)).once('timeout', () => end(false)).once('error', () => end(false))
})
async function load(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(4000) })
    return res.ok ? (await res.text()).slice(0, 200_000) : null
  } catch { return null }
}
async function castInfo(host: string, net: Net): Promise<SpeakerInfo | null> {
  if (!(await answers(host, net.cast))) return null
  const info = await load(`http://${host}:${net.castInfo}/setup/eureka_info?params=name,device_info`).then((t) => JSON.parse(t ?? 'null')).catch(() => null)
  return { id: makeId(info?.device_info?.ssdp_udn ?? `cast:${host}`), name: clean(info?.name) || `Google Cast (${host})`, type: 'cast', host, port: net.cast }
}
/** Liest die Beschreibung eines DLNA-Geräts. Alle Adressen darin müssen zu demselben Gerät gehören. */
export function describe(text: string, location: string): SpeakerInfo | null {
  const base = new URL(location)
  const services = [...text.matchAll(/<service>([\s\S]*?)<\/service>/gi)].map((m) => m[1]!)
  const path = (type: string) => {
    const control = services.find((s) => s.includes(`:service:${type}:`))
    const url = control && field(control, 'controlURL')
    if (!url) return undefined
    const full = new URL(url, base)
    return full.host === base.host ? full.pathname + full.search : undefined
  }
  const transport = path('AVTransport')
  if (!transport) return null
  const udn = field(text, 'UDN') ?? location
  return { id: makeId(udn), name: clean(field(text, 'roomName') || field(text, 'friendlyName')) || `Lautsprecher (${base.hostname})`, type: 'dlna', host: base.hostname, port: Number(base.port) || 80, transport, rendering: path('RenderingControl') }
}
/** Fragt per UDP, wer Musik abspielen kann. Jede Adresse einzeln, denn Rundrufe kommen aus Docker nicht heraus. */
function ssdp(hosts: string[], port: number): Promise<string[]> {
  return new Promise((ok) => {
    const found = new Set<string>()
    const socket = createSocket('udp4')
    const allowed = new Set(hosts)
    const query = Buffer.from(['M-SEARCH * HTTP/1.1', `HOST: 239.255.255.250:${port}`, 'MAN: "ssdp:discover"', 'MX: 2', 'ST: urn:schemas-upnp-org:device:MediaRenderer:1', '', ''].join('\r\n'))
    socket.on('error', () => {})
    socket.on('message', (m, from) => {
      const url = /^location:\s*(http:\/\/\S+)/im.exec(m.toString('latin1'))?.[1]
      try { if (url && allowed.has(from.address) && new URL(url).hostname === from.address) found.add(url) } catch { /* unlesbar */ }
    })
    const ask = () => { for (const h of [...hosts, '239.255.255.250']) socket.send(query, port, h, () => {}) }
    socket.bind(0, () => { ask(); setTimeout(ask, 700) })
    setTimeout(() => { socket.close(); ok([...found]) }, 3500)
  })
}
async function pool<T, R>(list: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  let next = 0
  await Promise.all(Array.from({ length: n }, async () => { while (next < list.length) { const i = next++; const r = await fn(list[i]!); out[i] = r } }))
  return out
}

export async function scan(address: string, net: Net): Promise<SpeakerInfo[]> {
  const hosts = net.hosts ?? neighbours(address)
  const [casts, known, told] = await Promise.all([
    pool(hosts, 64, (h) => castInfo(h, net)),
    pool(hosts.flatMap((h) => net.known.map(([port, path]) => ({ h, port, path }))), 64, async ({ h, port, path }) => ((await answers(h, port)) ? `http://${h}:${port}${path}` : null)),
    ssdp(hosts, net.ssdp),
  ])
  const urls = [...new Set([...told, ...known.filter((u) => u !== null)])]
  const renderers = await pool(urls, 16, async (url) => { const t = await load(url); try { return t ? describe(t, url) : null } catch { return null } })
  const all = [...casts, ...renderers].filter((s) => s !== null)
  // Fernseher können oft beides. Cast ist verlässlicher, das kommt zuerst.
  const byHost = new Set<string>()
  const byId = new Map<string, SpeakerInfo>()
  for (const s of all) {
    if (s.type === 'dlna' && byHost.has(s.host) && !net.hosts) continue
    if (s.type === 'cast') byHost.add(s.host)
    if (!byId.has(s.id)) byId.set(s.id, s)
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name))
}
