/**
 * Alle Geräte eines Nutzers, die Sonocrate gerade offen haben, dazu die Lautsprecher im WLAN.
 * Der Server vermittelt nur: Wer spielt, meldet seinen Stand, wer steuert, schickt Befehle. Jeder sieht nur seine eigenen Geräte.
 */

export interface Item { key: number; song: any; queued?: boolean }
export interface PlayState {
  queue: Item[]; index: number; time: number; playing: boolean; volume: number
  shuffle: boolean; repeat: 'off' | 'all' | 'one'; source: string | null
  /** Rest des Sleep-Timers in ms */
  sleep: number | 'song' | null
  /** Zählt mit, sobald sich die Warteschlange ändert. Nur dann muss sie jemand neu holen. */
  rev: number
  /** Der Browser dort verlangt erst ein Tippen, bevor er Ton abspielt */
  blocked?: boolean
  error?: string
  /** Private Sitzung: zählt nicht als gehört */
  privat?: boolean
}
export interface Output { name: string; type: 'bluetooth' | 'kabel' | 'geraet' }
export interface DeviceInfo { id: string; name: string; kind: string; output: Output | null }
export type Command = { type: string; args: unknown[] }
/** Was ein Lautsprecher können muss, damit er hier als Gerät auftaucht */
export interface SpeakerDevice {
  id: string; name: string; owner: string | null; state: PlayState | null
  /** Wann `state` zuletzt stimmte */
  at: number
  run(user: string, command: Command): Promise<void>
}

export class DeviceError extends Error {
  constructor(message: string, public status = 409) { super(message) }
}

export const COMMANDS = new Set(['load', 'resume', 'pause', 'next', 'prev', 'back', 'jump', 'seek', 'add', 'remove', 'move', 'volume', 'sleep', 'shuffle', 'repeat'])
export const MAX_QUEUE = 300
/** So lange bleibt ein Gerät stehen, wenn nur kurz die Leitung weg ist, etwa beim Wechsel ins WLAN. */
const GRACE = 15_000
const MAX_DEVICES = 20

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\p{Cc}/gu, '').trim().slice(0, max) : '')
const number = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : null)

export function cleanQueue(v: unknown): Item[] {
  if (!Array.isArray(v)) return []
  return v.slice(0, MAX_QUEUE).filter((q) => q && typeof q.song?.id === 'string' && Number.isInteger(q.key)).map((q) => ({ key: q.key, song: q.song, ...(q.queued === true && { queued: true }) }))
}
/** Nur Bekanntes in brauchbarer Form. Was fehlt, bleibt wie zuvor. */
export function cleanState(v: any, old?: PlayState | null): PlayState {
  const base: PlayState = old ?? { queue: [], index: 0, time: 0, playing: false, volume: 1, shuffle: false, repeat: 'off', source: null, sleep: null, rev: 0 }
  const s = v && typeof v === 'object' ? v : {}
  const queue = s.queue === undefined ? base.queue : cleanQueue(s.queue)
  return {
    queue, index: Math.min(Math.max(0, queue.length - 1), Math.floor(number(s.index, 0, MAX_QUEUE) ?? base.index)),
    time: number(s.time, 0, 1e6) ?? base.time, playing: typeof s.playing === 'boolean' ? s.playing : base.playing,
    volume: number(s.volume, 0, 1) ?? base.volume, shuffle: typeof s.shuffle === 'boolean' ? s.shuffle : base.shuffle,
    repeat: ['off', 'all', 'one'].includes(s.repeat) ? s.repeat : base.repeat,
    source: s.source === null ? null : typeof s.source === 'string' ? text(s.source, 200) : base.source,
    sleep: s.sleep === null || s.sleep === 'song' ? s.sleep : (number(s.sleep, 0, 86_400_000) ?? base.sleep),
    rev: Math.floor(number(s.rev, 0, 1e9) ?? base.rev), blocked: s.blocked === true || undefined, privat: s.privat === true || undefined,
  }
}
const output = (v: any): Output | null => {
  const name = text(v?.name, 60)
  return name && ['bluetooth', 'kabel', 'geraet'].includes(v.type) ? { name, type: v.type } : null
}

interface Connected extends DeviceInfo { send: ((event: object) => void) | null; state: PlayState | null; at: number; gone?: ReturnType<typeof setTimeout> }

export class Devices {
  private users = new Map<string, Map<string, Connected>>()
  speakers: () => SpeakerDevice[] = () => []

  private of(user: string) {
    let mine = this.users.get(user)
    if (!mine) this.users.set(user, (mine = new Map()))
    return mine
  }
  /** Meldet ein Gerät an. Zurück kommt, wie man es wieder abmeldet. */
  join(user: string, info: { id: unknown; name?: unknown; kind?: unknown }, send: (event: object) => void): () => void {
    const id = String(info.id)
    if (!/^[0-9a-f]{16,40}$/.test(id)) throw new DeviceError('Ungültiges Gerät', 400)
    const mine = this.of(user)
    const old = mine.get(id)
    if (!old && mine.size >= MAX_DEVICES) throw new DeviceError('Zu viele Geräte gleichzeitig', 503)
    clearTimeout(old?.gone)
    const d: Connected = {
      id, name: text(info.name, 40) || 'Gerät', kind: ['handy', 'browser'].includes(String(info.kind)) ? String(info.kind) : 'browser',
      output: old?.output ?? null, state: old?.state ?? null, at: old?.at ?? 0, send,
    }
    mine.set(id, d)
    this.tell(user)
    return () => {
      // Hat sich das Gerät inzwischen neu verbunden, gehört der Eintrag schon der neuen Leitung.
      if (mine.get(id) !== d) return
      d.send = null
      this.tell(user)
      d.gone = setTimeout(() => {
        if (mine.get(id) !== d) return
        mine.delete(id)
        if (!mine.size) this.users.delete(user)
        this.tell(user)
      }, GRACE)
      d.gone.unref()
    }
  }
  /** Die Seite wurde geschlossen oder neu geladen. Darauf muss niemand warten. */
  bye(user: string, id: string) {
    const mine = this.users.get(user)
    clearTimeout(mine?.get(id)?.gone)
    if (mine?.delete(id)) this.tell(user)
  }
  private need(user: string, id: string): Connected {
    const d = this.users.get(user)?.get(id)
    if (!d) throw new DeviceError('Dieses Gerät ist nicht mehr da', 404)
    return d
  }
  private toUser(user: string, event: object, except?: string) {
    for (const d of this.users.get(user)?.values() ?? []) if (d.id !== except) d.send?.(event)
  }

  list(user: string) {
    const now = (s: PlayState | null) => { const song = s?.queue[s.index]?.song; return song ? { title: text(song.title, 200), artist: text(song.artist, 200) } : null }
    return [
      ...[...(this.users.get(user)?.values() ?? [])].map((d) => ({ id: d.id, name: d.name, kind: d.kind, output: d.output, playing: !!d.state?.playing, song: now(d.state), busy: false, ...(!d.send && { away: true }) })),
      ...this.speakers().map((s) => {
        const mine = s.owner === user
        // Was andere hören, geht niemanden etwas an. Dass der Lautsprecher belegt ist, schon.
        return { id: s.id, name: s.name, kind: 'lautsprecher', output: null, playing: mine && !!s.state?.playing, song: mine ? now(s.state) : null, busy: !mine && !!s.state?.playing }
      }),
    ]
  }
  tell(user: string) { this.toUser(user, { type: 'devices', items: this.list(user) }) }
  tellAll() { for (const user of this.users.keys()) this.tell(user) }

  /** Neuer Stand eines Geräts */
  update(user: string, id: string, body: any) {
    const d = this.need(user, id)
    const before = JSON.stringify(this.list(user))
    if (body?.name !== undefined) d.name = text(body.name, 40) || d.name
    if (body?.output !== undefined) d.output = output(body.output)
    if (body?.state !== undefined) {
      d.state = cleanState(body.state, d.state)
      d.at = Date.now()
      this.tellState(user, id, d.state)
    }
    if (JSON.stringify(this.list(user)) !== before) this.tell(user)
  }
  /** Ohne Warteschlange, denn die ist groß und ändert sich selten. Wer sie braucht, holt sie mit `state()`. */
  tellState(user: string, id: string, state: PlayState) {
    const { queue: _queue, ...rest } = state
    this.toUser(user, { type: 'state', id, state: rest }, id)
  }
  state(user: string, id: string): PlayState | null {
    const speaker = this.speakers().find((s) => s.id === id)
    const from = speaker ? (speaker.owner === user ? speaker : null) : this.need(user, id)
    if (!from?.state) return null
    // Gemeldet wird nur ab und zu. Seitdem ist der Song weitergelaufen.
    const { state, at } = from
    const length = Number(state.queue[state.index]?.song.duration) || 1e6
    return state.playing ? { ...state, time: Math.min(length, state.time + (Date.now() - at) / 1000) } : state
  }
  async command(user: string, id: string, command: { type?: unknown; args?: unknown }): Promise<void> {
    if (typeof command?.type !== 'string' || !COMMANDS.has(command.type)) throw new DeviceError('Unbekannter Befehl', 400)
    const clean: Command = { type: command.type, args: Array.isArray(command.args) ? command.args.slice(0, 3) : [] }
    if (clean.type === 'load') clean.args = [cleanState(clean.args[0])]
    const speaker = this.speakers().find((s) => s.id === id)
    if (speaker) return speaker.run(user, clean)
    const d = this.need(user, id)
    if (!d.send) throw new DeviceError(`„${d.name}“ antwortet gerade nicht`)
    d.send({ type: 'command', command: clean })
  }
}
