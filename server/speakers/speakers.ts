import { randomBytes } from 'node:crypto'
import { DeviceError, MAX_QUEUE, type Command, type Devices, type Item, type PlayState, type SpeakerDevice } from '../devices.ts'
import type { Store } from '../store.ts'
import { Cast } from './cast.ts'
import { Dlna } from './dlna.ts'
import { SpeakerError, type Driver, type SpeakerInfo, type Status } from './driver.ts'
import { NET, scan, type Net } from './scan.ts'

/** Was ein Lautsprecher über einen Song wissen muss. `null`, wenn es ihn nicht mehr gibt. */
export interface Source { suffix: string; mime: string; bitRate: number; duration: number }
export interface Host {
  source(songId: string): Source | null
  played(user: string, songId: string): void
  /** Adresse des Servers im Heimnetz, dort holt der Lautsprecher die Musik */
  address(): string | null
}
export type Ticket = { until: number } & ({ song: string; kbit: number; offset: number } | { cover: string })

/** Diese Formate spielt Google Cast selbst. Bei DLNA ist nur auf MP3 Verlass. */
const CAST_PLAYS = new Set(['mp3', 'flac', 'ogg', 'oga', 'opus', 'wav', 'm4a', 'aac'])
const DIRECT = (type: SpeakerInfo['type'], s: Source) =>
  s.suffix === 'mp3' || (type === 'cast' && CAST_PLAYS.has(s.suffix) && !(s.suffix === 'm4a' && s.bitRate > 400)) // darüber ist es ALAC
const IDLE = 5 * 60_000

class Speaker implements SpeakerDevice {
  owner: string | null = null
  state: PlayState | null = null
  driver: Driver | null = null
  private keys = 1
  private loaded = false
  private offset = 0
  private converted = false
  private at = 0
  private counted = false
  private privat = false
  private errors = 0
  private sleeper?: ReturnType<typeof setTimeout>
  private idle?: ReturnType<typeof setTimeout>
  private line: Promise<unknown> = Promise.resolve()

  constructor(public info: SpeakerInfo, private host: Host, private ticket: (t: any) => string, private changed: (s: Speaker, list: boolean) => void) {}
  get id() { return this.info.id }
  get name() { return this.info.name }

  /** Stelle jetzt, zwischen zwei Meldungen des Lautsprechers mitgezählt */
  private now() {
    const s = this.state!
    const song = s.queue[s.index]?.song
    return Math.min(s.time + (s.playing ? (Date.now() - this.at) / 1000 : 0), song?.duration ?? 1e6)
  }
  private set(patch: Partial<PlayState>) {
    if (!this.state) return
    if (patch.time === undefined) patch.time = this.now()
    this.at = Date.now()
    const list = (patch.playing !== undefined && patch.playing !== this.state.playing) || patch.index !== undefined || patch.queue !== undefined
    this.state = { ...this.state, ...patch, rev: this.state.rev + (patch.queue ? 1 : 0), error: patch.error }
    clearTimeout(this.idle)
    // Nach einer Weile Pause gibt Sonocrate den Lautsprecher frei.
    if (!this.state.playing) { this.idle = setTimeout(() => this.release(), IDLE); this.idle.unref() }
    this.changed(this, list)
  }
  private release() { this.driver?.close(); this.driver = null; this.loaded = false }
  close() { clearTimeout(this.idle); clearTimeout(this.sleeper); this.release() }

  private connect(): Driver {
    if (this.driver) return this.driver
    const d = this.info.type === 'cast' ? new Cast(this.info.host, this.info.port) : new Dlna(this.info)
    d.onStatus = (s) => { if (d === this.driver) this.heard(s) }
    return (this.driver = d)
  }
  private heard(s: Status) {
    if (!this.state) return
    if (s.volume !== undefined && Math.abs(s.volume - this.state.volume) > 0.005) this.set({ volume: s.volume })
    if (s.lost) { this.release(); if (this.state.playing) this.set({ playing: false }); return }
    if (!this.loaded) return
    if (s.ended) return void this.enqueue(() => this.advance(true))
    if (s.error) return void this.enqueue(() => this.failed(s.error!))
    if (s.time === undefined && s.playing === undefined) return
    const time = s.time === undefined ? this.now() : s.time + this.offset
    if (s.playing) this.errors = 0
    const song = this.state.queue[this.state.index]?.song
    if (!this.counted && !this.privat && this.owner && song?.duration > 30 && time > Math.min(song.duration / 2, 240)) {
      this.counted = true
      this.host.played(this.owner, song.id)
    }
    // Kleine Abweichungen sind normal. Gemeldet wird nur, was man merkt.
    if ((s.playing !== undefined && s.playing !== this.state.playing) || Math.abs(time - this.now()) > 1.5) this.set({ time, ...(s.playing !== undefined && { playing: s.playing }) })
  }
  /** Eins nach dem anderen, sonst überholen sich zwei Songwechsel. */
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const mine = this.line.then(job)
    this.line = mine.catch(() => {})
    return mine
  }
  private async start(at: number, play: boolean) {
    const song = this.state!.queue[this.state!.index]?.song
    if (!song) return
    const source = this.host.source(song.id)
    if (!source) throw new SpeakerError(`„${song.title}“ gibt es nicht mehr`)
    const address = this.host.address()
    if (!address) throw new SpeakerError('Trag unter Server zuerst die Adresse im Heimnetz ein')
    const direct = DIRECT(this.info.type, source)
    this.loaded = false
    if (at < 1) this.counted = false
    // Umgewandeltes lässt sich nicht spulen. Es beginnt dann gleich an der richtigen Stelle.
    this.converted = !direct
    this.offset = direct ? 0 : Math.floor(at)
    const url = `${address}/api/speaker/${this.ticket({ song: song.id, kbit: direct ? 0 : 320, offset: this.offset })}.${direct ? source.suffix : 'mp3'}`
    await this.connect().load({
      url, mime: direct ? source.mime : 'audio/mpeg', title: String(song.title ?? ''), artist: String(song.artist ?? ''), album: String(song.album ?? ''),
      cover: typeof song.coverArt === 'string' ? `${address}/api/speaker/${this.ticket({ cover: song.coverArt })}.jpg` : undefined,
      duration: Math.max(0, source.duration - this.offset), at: direct ? at : 0, play,
    })
    this.loaded = true
    this.set({ time: at, playing: play })
  }
  private async go(index: number, play = true) {
    this.set({ index, time: 0 })
    try { await this.start(0, play) } catch (err) { await this.failed((err as Error).message) }
  }
  private async failed(message: string) {
    this.loaded = false
    this.set({ playing: false, error: message })
    if (++this.errors < 3 && !/erreichbar|antwortet|Heimnetz/.test(message) && this.next() >= 0) await this.go(this.next())
  }
  private next() {
    const { queue, index, repeat } = this.state!
    return index + 1 < queue.length ? index + 1 : repeat === 'all' && queue.length ? 0 : -1
  }
  private async advance(auto: boolean) {
    const s = this.state!
    if (auto && s.sleep === 'song') { this.loaded = false; return this.set({ sleep: null, playing: false, time: 0 }) }
    if (auto && s.repeat === 'one') return this.go(s.index)
    if (this.next() >= 0) return this.go(this.next())
    if (auto) { this.loaded = false; this.set({ playing: false, time: 0 }) }
  }
  private wrap = (list: any[]): Item[] => list.map((q) => ({ key: this.keys++, song: q.song, ...(q.queued && { queued: true }) }))
  private nap(sleep: PlayState['sleep']) {
    clearTimeout(this.sleeper)
    if (typeof sleep !== 'number') return
    this.sleeper = setTimeout(() => void this.enqueue(async () => { await this.driver?.pause(); this.set({ playing: false, sleep: null }) }).catch(() => {}), sleep)
    this.sleeper.unref()
  }

  run(user: string, c: Command): Promise<void> {
    return this.enqueue(() => this.apply(user, c)).catch((err) => {
      throw err instanceof SpeakerError ? new DeviceError(err.message, 502) : err
    })
  }
  private async apply(user: string, { type, args: [a, b] }: Command) {
    if (type === 'load') {
      const s = a as PlayState
      if (!s.queue.length) throw new DeviceError('Es gibt nichts abzuspielen', 400)
      const before = { owner: this.owner, state: this.state }
      if (this.owner !== user) this.release()
      this.owner = user
      this.privat = !!s.privat
      this.errors = 0
      // Die Lautstärke bestimmt der Lautsprecher, sonst wird es plötzlich laut.
      this.state = { ...s, queue: this.wrap(s.queue), volume: before.state?.volume ?? 0.3, playing: false, rev: (before.state?.rev ?? 0) + 1 }
      this.at = Date.now()
      this.nap(s.sleep)
      try { await this.start(s.time, s.playing) } catch (err) {
        this.release()
        this.owner = before.owner === user ? user : null
        this.state = before.owner === user && before.state ? { ...before.state, playing: false } : null
        this.changed(this, true)
        throw err
      }
      return this.changed(this, true)
    }
    if (this.owner !== user || !this.state) throw new DeviceError('Auf diesem Lautsprecher läuft gerade nichts von dir')
    const s = this.state
    const at = typeof a === 'number' && Number.isFinite(a) ? a : null
    switch (type) {
      case 'resume':
        if (s.playing) return
        if (!this.loaded) return this.start(s.time, true)
        await this.driver!.play()
        return this.set({ playing: true })
      case 'pause':
        if (!s.playing) return
        await this.driver?.pause()
        return this.set({ playing: false })
      case 'next': return this.advance(false)
      case 'prev': case 'back':
        if ((type === 'prev' && this.now() > 3) || s.index === 0) return this.seek(0)
        return this.go(s.index - 1)
      case 'jump': { const i = s.queue.findIndex((q) => q.key === at); return i < 0 ? undefined : this.go(i) }
      case 'seek': return at === null ? undefined : this.seek(at)
      case 'volume':
        if (at === null) return
        await this.connect().volume(Math.min(1, Math.max(0, at)))
        return this.set({ volume: Math.min(1, Math.max(0, at)) })
      case 'add': {
        const songs = (Array.isArray(a) ? a : []).filter((x) => typeof x?.id === 'string').slice(0, MAX_QUEUE)
        let to = s.index + 1
        if (b !== true) while (s.queue[to]?.queued) to++
        return this.set({ queue: [...s.queue.slice(0, to), ...this.wrap(songs.map((song) => ({ song, queued: b !== true }))), ...s.queue.slice(to)].slice(0, 2 * MAX_QUEUE) })
      }
      case 'remove': {
        const i = s.queue.findIndex((q) => q.key === at)
        return i < 0 || i === s.index ? undefined : this.set({ queue: s.queue.filter((_, k) => k !== i), index: i < s.index ? s.index - 1 : s.index })
      }
      case 'move': {
        const from = s.queue.findIndex((q) => q.key === at)
        if (from <= s.index || typeof b !== 'number') return
        const queue = [...s.queue]
        queue.splice(Math.min(Math.max(Math.floor(b), s.index + 1), queue.length - 1), 0, ...queue.splice(from, 1))
        return this.set({ queue })
      }
      case 'shuffle': {
        if (typeof a !== 'boolean' || a === s.shuffle) return
        if (!a) return this.set({ shuffle: false })
        const rest = s.queue.slice(s.index + 1)
        for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j]!, rest[i]!] }
        return this.set({ shuffle: true, queue: [...s.queue.slice(0, s.index + 1), ...rest] })
      }
      case 'repeat': return ['off', 'all', 'one'].includes(a as string) ? this.set({ repeat: a as PlayState['repeat'] }) : undefined
      case 'sleep': {
        const sleep = a === 'song' || a === null ? a : at === null ? null : Math.min(at, 86_400_000)
        this.nap(sleep)
        return this.set({ sleep })
      }
    }
  }
  private async seek(time: number) {
    const s = this.state!
    const t = Math.max(0, Math.min(time, (s.queue[s.index]?.song.duration ?? 1e6) - 1))
    if (!this.loaded) return this.set({ time: t })
    if (this.converted) return this.start(t, s.playing)
    await this.driver!.seek(t)
    this.set({ time: t })
  }
}

/** Die Lautsprecher, die ein Admin freigegeben hat. Zu allem anderen im Netz baut der Server keine Verbindung auf. */
export class Speakers {
  private active = new Map<string, Speaker>()
  private tickets = new Map<string, Ticket>()
  private found = new Map<string, SpeakerInfo>()
  private searching: Promise<SpeakerInfo[]> | null = null

  constructor(private store: Store, private host: Host, private devices: Devices, private net: Net = NET) {
    for (const s of this.saved()) this.start(s)
    devices.speakers = () => [...this.active.values()]
  }
  private saved = (): SpeakerInfo[] => JSON.parse(this.store.setting('speakers') ?? '[]')
  private save() { this.store.setSetting('speakers', JSON.stringify([...this.active.values()].map((s) => s.info))) }
  private start(info: SpeakerInfo) {
    this.active.set(info.id, new Speaker(info, this.host, (t) => this.issue(t), (s, list) => {
      if (s.owner && s.state) this.devices.tellState(s.owner, s.id, s.state)
      if (list) this.devices.tellAll()
    }))
  }
  /** Eine Adresse für genau einen Song. So bekommt der Lautsprecher nie eine Anmeldung zu sehen. */
  private issue(t: Omit<Ticket, 'until'>): string {
    const now = Date.now()
    for (const [k, v] of this.tickets) if (v.until < now) this.tickets.delete(k)
    const token = randomBytes(24).toString('base64url')
    this.tickets.set(token, { ...t, until: now + 12 * 3_600_000 } as Ticket)
    return token
  }
  redeem(token: string): Ticket | null {
    const t = this.tickets.get(token)
    return t && t.until > Date.now() ? t : null
  }
  list = () => [...this.active.values()].map(({ info }) => ({ id: info.id, name: info.name, type: info.type }))
  async search() {
    const address = this.host.address()
    if (!address) throw new DeviceError('Trag zuerst die Adresse im Heimnetz ein, damit die Lautsprecher den Server finden')
    const list = await (this.searching ??= scan(address, this.net).finally(() => { this.searching = null }))
    this.found = new Map(list.map((s) => [s.id, s]))
    // Der Router hat vielleicht eine neue Adresse vergeben.
    for (const s of list) { const known = this.active.get(s.id); if (known && !known.state?.playing) known.info = { ...s, name: known.info.name } }
    this.save()
    return list.map((s) => ({ id: s.id, name: s.name, type: s.type, added: this.active.has(s.id) }))
  }
  add(id: unknown) {
    const info = this.found.get(String(id))
    if (!info) throw new DeviceError('Such zuerst noch einmal nach Lautsprechern', 404)
    if (!this.active.has(info.id)) this.start(info)
    this.save()
    this.devices.tellAll()
  }
  remove(id: string) {
    this.active.get(id)?.close()
    this.active.delete(id)
    this.save()
    this.devices.tellAll()
  }
  close() { for (const s of this.active.values()) s.close() }
}
