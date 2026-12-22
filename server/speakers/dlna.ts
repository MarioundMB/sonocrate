import { SpeakerError, type Driver, type SpeakerInfo, type Status, type Track } from './driver.ts'

/** Sonos, viele Fernseher, AV-Receiver und WLAN-Lautsprecher (UPnP/DLNA). Sie melden nichts von selbst, also fragt der Server nach. */

const xml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
const unxml = (s: string) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, d, h, n) => (d || h ? String.fromCodePoint(Math.min(0x10ffff, d ? Number(d) : parseInt(h, 16))) : ENTITIES[n] ?? all))
export const field = (text: string, name: string) => { const m = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([^<]*)<`, 'i').exec(text); return m ? unxml(m[1]!.trim()) : undefined }
const clock = (s: number) => [s / 3600, (s / 60) % 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':')
const seconds = (s = '') => { const m = /^(\d+):(\d+):(\d+)/.exec(s); return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : undefined }

export class Dlna implements Driver {
  onStatus: (s: Status) => void = () => {}
  private timer?: ReturnType<typeof setTimeout>
  /** Zählt Songs. Antworten zum vorigen gelten nicht mehr. */
  private turn = 0
  private heard = false
  private misses = 0

  constructor(private info: SpeakerInfo) {}

  private async call(service: 'AVTransport' | 'RenderingControl', action: string, args: Record<string, string | number> = {}, ms = 8000): Promise<string> {
    const path = service === 'AVTransport' ? this.info.transport : this.info.rendering
    if (!path) throw new SpeakerError('Das kann dieser Lautsprecher nicht')
    const type = `urn:schemas-upnp-org:service:${service}:1`
    const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${type}">${Object.entries({ InstanceID: 0, ...args }).map(([k, v]) => `<${k}>${xml(String(v))}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`
    let res: Response
    try {
      res = await fetch(new URL(path, `http://${this.info.host}:${this.info.port}`), {
        method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(ms), headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${type}#${action}"` },
      })
    } catch { throw new SpeakerError('Der Lautsprecher ist nicht erreichbar') }
    const text = await res.text()
    if (!res.ok) throw new SpeakerError(action === 'SetAVTransportURI' ? 'Der Lautsprecher nimmt diesen Song nicht an' : 'Der Lautsprecher hat das abgelehnt')
    return text
  }
  async load(t: Track) {
    const turn = ++this.turn
    clearTimeout(this.timer)
    this.heard = false
    const meta = `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="1" parentID="0" restricted="1"><dc:title>${xml(t.title)}</dc:title><dc:creator>${xml(t.artist)}</dc:creator><upnp:artist>${xml(t.artist)}</upnp:artist><upnp:album>${xml(t.album)}</upnp:album>${t.cover ? `<upnp:albumArtURI>${xml(t.cover)}</upnp:albumArtURI>` : ''}<upnp:class>object.item.audioItem.musicTrack</upnp:class><res protocolInfo="http-get:*:${t.mime}:*" duration="${clock(t.duration)}">${xml(t.url)}</res></item></DIDL-Lite>`
    // Manche nehmen nichts Neues an, solange noch etwas läuft.
    await this.call('AVTransport', 'Stop').catch((err) => { if (/erreichbar/.test((err as Error).message)) throw err })
    await this.call('AVTransport', 'SetAVTransportURI', { CurrentURI: t.url, CurrentURIMetaData: meta })
    const level = await this.call('RenderingControl', 'GetVolume', { Channel: 'Master' }).then((r) => Number(field(r, 'CurrentVolume')), () => NaN)
    if (Number.isFinite(level)) this.onStatus({ volume: level / 100 })
    if (t.play) await this.play()
    if (t.at > 0) await this.seek(t.at).catch(() => {})
    if (turn === this.turn) this.watch(turn)
  }
  private watch(turn: number) {
    clearTimeout(this.timer)
    this.timer = setTimeout(async () => {
      try {
        const state = field(await this.call('AVTransport', 'GetTransportInfo'), 'CurrentTransportState')
        const time = seconds(field(await this.call('AVTransport', 'GetPositionInfo'), 'RelTime'))
        if (turn !== this.turn) return
        this.misses = 0
        if (state === 'PLAYING') { this.heard = true; this.onStatus({ playing: true, time }) }
        else if (state === 'PAUSED_PLAYBACK') this.onStatus({ playing: false, time })
        // Erst wenn der Song wirklich lief, heißt Stillstand: zu Ende.
        else if ((state === 'STOPPED' || state === 'NO_MEDIA_PRESENT') && this.heard) { this.heard = false; return this.onStatus({ ended: true }) }
      } catch {
        if (turn === this.turn && ++this.misses >= 5) return this.onStatus({ lost: true })
      }
      if (turn === this.turn) this.watch(turn)
    }, 1000)
    this.timer.unref()
  }
  async play() { await this.call('AVTransport', 'Play', { Speed: 1 }); this.watch(this.turn) }
  async pause() { await this.call('AVTransport', 'Pause') }
  async seek(time: number) { await this.call('AVTransport', 'Seek', { Unit: 'REL_TIME', Target: clock(time) }) }
  async volume(level: number) { await this.call('RenderingControl', 'SetVolume', { Channel: 'Master', DesiredVolume: Math.round(level * 100) }) }
  close() { this.turn++; clearTimeout(this.timer) }
}
