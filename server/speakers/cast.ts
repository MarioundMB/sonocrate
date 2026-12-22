import { connect, type TLSSocket } from 'node:tls'
import { SpeakerError, type Driver, type Status, type Track } from './driver.ts'

/** Chromecast, Google Nest und Fernseher mit Google Cast. Eine TLS-Leitung, darin kleine Protobuf-Pakete mit JSON. */

const NS = 'urn:x-cast:com.google.cast.'
/** Googles fertiger Player. Er läuft auf jedem Gerät und braucht keine Anmeldung. */
const PLAYER = 'CC1AD845'
const MAX_FRAME = 1_000_000

const varint = (n: number) => { const out = []; while (n > 127) { out.push((n & 127) | 128); n >>>= 7 } out.push(n); return Buffer.from(out) }
const str = (field: number, s: string) => { const b = Buffer.from(s); return Buffer.concat([Buffer.from([(field << 3) | 2]), varint(b.length), b]) }
export function encode(from: string, to: string, ns: string, payload: object): Buffer {
  const body = Buffer.concat([Buffer.from([0x08, 0]), str(2, from), str(3, to), str(4, ns), Buffer.from([0x28, 0]), str(6, JSON.stringify(payload))])
  const head = Buffer.alloc(4)
  head.writeUInt32BE(body.length)
  return Buffer.concat([head, body])
}
export function decode(b: Buffer): { from: string; to: string; ns: string; payload: any } | null {
  const fields: Record<number, string> = {}
  let i = 0
  const read = () => { let n = 0; for (let s = 0; i < b.length && s < 35; s += 7) { const x = b[i++]!; n += (x & 127) * 2 ** s; if (x < 128) break } return n }
  while (i < b.length) {
    const tag = read()
    if ((tag & 7) === 0) read()
    else if ((tag & 7) === 2) { const n = read(); fields[tag >> 3] = b.toString('utf8', i, i + n); i += n }
    else return null
  }
  try { return { from: fields[2] ?? '', to: fields[3] ?? '', ns: fields[4] ?? '', payload: JSON.parse(fields[6] ?? 'null') } } catch { return null }
}
/** Zerlegt den Datenstrom in Pakete. */
export function frames(onMessage: (m: NonNullable<ReturnType<typeof decode>>) => void) {
  let rest: Buffer = Buffer.alloc(0)
  return (chunk: Buffer) => {
    rest = Buffer.concat([rest, chunk])
    while (rest.length >= 4) {
      const n = rest.readUInt32BE()
      if (n > MAX_FRAME) throw new Error('Paket zu groß')
      if (rest.length < 4 + n) return
      const m = decode(rest.subarray(4, 4 + n))
      rest = rest.subarray(4 + n)
      if (m?.payload) onMessage(m)
    }
  }
}

export class Cast implements Driver {
  onStatus: (s: Status) => void = () => {}
  private socket: TLSSocket | null = null
  private opening: Promise<void> | null = null
  private transport = ''
  private session = ''
  private media = 0
  private requests = 0
  private waiting = new Map<number, { ok: (p: any) => void; fail: (e: Error) => void }>()
  private beat?: ReturnType<typeof setInterval>
  private heard = 0

  constructor(private host: string, private port: number) {}

  private send(to: string, ns: string, payload: object) { this.socket?.write(encode('sender-0', to, NS + ns, payload)) }
  private ask(to: string, ns: string, payload: object, ms = 10_000): Promise<any> {
    const requestId = ++this.requests
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => { this.waiting.delete(requestId); fail(new SpeakerError('Der Lautsprecher antwortet nicht')) }, ms)
      const done = <T,>(fn: (x: T) => void) => (x: T) => { clearTimeout(timer); this.waiting.delete(requestId); fn(x) }
      this.waiting.set(requestId, { ok: done(ok), fail: done(fail) })
      this.send(to, ns, { ...payload, requestId })
    })
  }
  private open(): Promise<void> {
    if (this.socket && this.session) return Promise.resolve()
    this.opening ??= this.start().catch((err) => { this.close(); throw err }).finally(() => { this.opening = null })
    return this.opening
  }
  private async start() {
    await new Promise<void>((ok, fail) => {
      // Diese Geräte weisen sich mit einem Zertifikat aus, das niemand beglaubigt hat. Geheimes geht hier nicht durch.
      const s = connect({ host: this.host, port: this.port, rejectUnauthorized: false, timeout: 5000 })
      this.socket = s
      const read = frames((m) => this.receive(m))
      s.once('secureConnect', () => { s.setTimeout(0); ok() })
      s.on('data', (chunk: Buffer) => { try { read(chunk) } catch { s.destroy() } })
      s.once('timeout', () => s.destroy())
      s.on('error', () => {})
      s.once('close', () => {
        fail(new SpeakerError('Der Lautsprecher ist nicht erreichbar'))
        if (this.socket !== s) return
        this.close()
        this.onStatus({ lost: true })
      })
    })
    this.send('receiver-0', 'tp.connection', { type: 'CONNECT' })
    this.heard = Date.now()
    this.beat = setInterval(() => {
      if (Date.now() - this.heard > 20_000) return void this.socket?.destroy()
      this.send('receiver-0', 'tp.heartbeat', { type: 'PING' })
      if (this.media) this.send(this.transport, 'media', { type: 'GET_STATUS', requestId: ++this.requests })
    }, 5000)
    this.beat.unref()
    const { status } = await this.ask('receiver-0', 'receiver', { type: 'LAUNCH', appId: PLAYER }, 20_000)
    const app = status?.applications?.find((a: any) => a.appId === PLAYER)
    if (!app) throw new SpeakerError('Der Lautsprecher lässt sich gerade nicht übernehmen')
    this.transport = app.transportId
    this.session = app.sessionId
    this.send(this.transport, 'tp.connection', { type: 'CONNECT' })
    this.onStatus({ volume: status.volume?.level })
  }
  private receive({ ns, from, payload: p }: { ns: string; from: string; payload: any }) {
    this.heard = Date.now()
    if (p.type === 'PING') return this.send(from, 'tp.heartbeat', { type: 'PONG' })
    const waiting = this.waiting.get(p.requestId)
    if (waiting) {
      if (['LAUNCH_ERROR', 'LOAD_FAILED', 'LOAD_CANCELLED', 'INVALID_REQUEST', 'INVALID_PLAYER_STATE'].includes(p.type)) waiting.fail(new SpeakerError(p.type === 'LAUNCH_ERROR' ? 'Der Lautsprecher lässt sich gerade nicht übernehmen' : 'Der Lautsprecher kann diesen Song nicht abspielen'))
      else waiting.ok(p)
    }
    if (ns === `${NS}receiver` && p.type === 'RECEIVER_STATUS') {
      const gone = this.session && !p.status?.applications?.some((a: any) => a.sessionId === this.session)
      this.onStatus({ volume: p.status?.volume?.level, ...(gone && { lost: true }) })
      if (gone) this.close()
    }
    if (ns === `${NS}media` && p.type === 'MEDIA_STATUS') {
      const s = p.status?.[0]
      // Meldungen zum vorigen Song kommen manchmal noch hinterher.
      if (!s || s.mediaSessionId < this.media) return
      this.media = s.mediaSessionId
      if (s.playerState === 'IDLE') {
        if (s.idleReason === 'FINISHED') this.onStatus({ ended: true })
        else if (s.idleReason === 'ERROR') this.onStatus({ error: 'Der Lautsprecher kann diesen Song nicht abspielen' })
        else if (s.idleReason === 'CANCELLED') this.onStatus({ playing: false })
      } else this.onStatus({ playing: s.playerState !== 'PAUSED', time: s.currentTime })
    }
  }
  async load(t: Track) {
    await this.open()
    const status = await this.ask(this.transport, 'media', {
      type: 'LOAD', sessionId: this.session, autoplay: t.play, currentTime: t.at,
      media: {
        contentId: t.url, contentType: t.mime, streamType: 'BUFFERED', duration: t.duration,
        metadata: { metadataType: 3, title: t.title, artist: t.artist, albumName: t.album, images: t.cover ? [{ url: t.cover }] : [] },
      },
    }, 20_000)
    this.media = status.status?.[0]?.mediaSessionId ?? this.media
  }
  private control(payload: object) {
    if (!this.media) return Promise.reject(new SpeakerError('Auf dem Lautsprecher läuft nichts'))
    return this.ask(this.transport, 'media', { ...payload, mediaSessionId: this.media }).then(() => {})
  }
  play = () => this.control({ type: 'PLAY' })
  pause = () => this.control({ type: 'PAUSE' })
  seek = (currentTime: number) => this.control({ type: 'SEEK', currentTime })
  async volume(level: number) { await this.open(); await this.ask('receiver-0', 'receiver', { type: 'SET_VOLUME', volume: { level } }) }
  close() {
    clearInterval(this.beat)
    const s = this.socket
    this.socket = null
    this.session = this.transport = ''
    this.media = 0
    for (const w of [...this.waiting.values()]) w.fail(new SpeakerError('Der Lautsprecher ist nicht erreichbar'))
    s?.destroy()
  }
}
