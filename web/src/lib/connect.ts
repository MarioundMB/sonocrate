import { create } from 'zustand'
import { api, ApiError, type Song } from './api'
import { adopt, far, isBusy, isRemote, mirror, obey, player, returnHome, snapshot, usePlayer, type Session } from './player'
import { apiHeaders, apiUrl, isApp } from './server'
import { toast, toastError } from './ui'
import { tr, trServer } from './i18n'

/**
 * Abspielen auf anderen Geräten. Ein Gerät spielt, die anderen zeigen seinen Stand und schicken Befehle.
 * Die Oberfläche merkt davon nichts: Beim Steuern spiegelt `usePlayer` das andere Gerät, und `player` leitet alles weiter.
 */
export interface Output { name: string; type: 'bluetooth' | 'kabel' | 'geraet' }
export interface Device {
  id: string; name: string; kind: 'handy' | 'browser' | 'lautsprecher'; output: Output | null
  playing: boolean; song: { title: string; artist: string } | null
  /** Jemand anderes hört darauf */
  busy: boolean
  /** Leitung gerade weg, vielleicht nur kurz */
  away?: boolean
}
interface ConnectState { on: boolean; devices: Device[]; target: Device | null; moving: string | null; name: string }

/** Nur im Speicher. Zwei Tabs sind zwei Geräte, und nach dem Neuladen beginnt ein neues. */
export const selfId = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')
const NAME = 'sonocrate.geraet'
const touch = matchMedia('(pointer: coarse)').matches
/** Handys sparen Akku. Alles andere bleibt auch im Hintergrund erreichbar. */
export const isPhone = isApp || touch
function guessName(): string {
  const ua = navigator.userAgent
  const system = /iPhone|iPad/.exec(ua)?.[0] ?? (/Android/.test(ua) ? /Android[^;]*; ([^;)]+?)(?: Build|\)|;)/.exec(ua)?.[1]?.replace(/^K$/, 'Android') ?? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : tr('Gerät'))
  if (isApp) return system
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : tr('Browser')
  return tr('{0} auf {1}', browser, system)
}
const savedName = () => { try { return localStorage.getItem(NAME) } catch { return null } }

export const useConnect = create<ConnectState>(() => ({ on: false, devices: [], target: null, moving: null, name: savedName() || guessName() }))
const get = useConnect.getState
const set = useConnect.setState

export const joinQuery = () => (get().on ? `?${new URLSearchParams({ device: selfId, name: get().name, kind: isPhone ? 'handy' : 'browser' })}` : '')
export const others = (s: ConnectState) => s.devices.filter((d) => d.id !== selfId && (!d.away || d.id === s.target?.id))
/** Ein anderes Gerät, auf dem gerade etwas läuft, während es hier still ist */
export const elsewhere = (s: ConnectState) => (s.target ? null : others(s).find((d) => d.playing) ?? null)

// --- Eigenen Stand melden -----------------------------------------------------

let rev = 1
let sentRev = 0
let sentAt = 0
let line: Promise<unknown> = Promise.resolve()
let timer: ReturnType<typeof setTimeout> | undefined
let output: Output | null = null

function report(patch: object) {
  line = line.then(() => api.put(`/api/devices/${selfId}`, patch)).catch(() => { sentRev = 0 })
  return line
}
function push() {
  clearTimeout(timer)
  timer = undefined
  // Ist niemand sonst da, interessiert es keinen.
  if (!get().on || isRemote() || !others(get()).length) return
  const { queue, ...rest } = snapshot()
  const fresh = sentRev !== rev
  sentRev = rev
  sentAt = Date.now()
  void report({ state: { ...rest, rev, ...(fresh && { queue }) } })
}
const soon = () => { timer ??= setTimeout(push, 120) }

usePlayer.subscribe((s, old) => {
  if (isRemote()) return
  if (s.queue !== old.queue) rev++
  const jumped = Math.abs(s.time - old.time) > 2
  if (jumped || (['queue', 'index', 'playing', 'volume', 'shuffle', 'repeat', 'sleep', 'blocked'] as const).some((k) => s[k] !== old[k])) soon()
  else if (s.playing && Date.now() - sentAt > 15_000) soon()
})
/** Worüber dieses Gerät gerade klingt, etwa eine Bluetooth-Box. Meldet die Handy-App. */
export function setOutput(next: Output | null) {
  if (JSON.stringify(next) === JSON.stringify(output)) return
  output = next
  if (get().on) void report({ output })
}
export function rename(name: string) {
  const clean = name.trim().slice(0, 40) || guessName()
  try { localStorage.setItem(NAME, clean) } catch { /* Speicher gesperrt */ }
  set({ name: clean })
  void report({ name: clean })
}

// --- Von selbst mitlesen --------------------------------------------------------

/** So lange muss es hier still sein. Wer nur kurz pausiert, will nicht plötzlich etwas anderes sehen. */
const QUIET = 60_000
let quietSince = 0
/** Bei diesem Gerät hat jemand „Nicht mehr steuern“ gewählt. Gilt, bis dort Schluss ist. */
let declined: string | null = null
usePlayer.subscribe((s, old) => { if (!isRemote() && s.playing !== old.playing) quietSince = Date.now() })
/** Läuft woanders Musik und hier nicht, zeigt der Player, was dort spielt. */
function watchAlong() {
  const s = get()
  if (declined && !s.devices.some((d) => d.id === declined && d.playing)) declined = null
  const d = elsewhere(s)
  if (!s.on || !d || s.moving || document.hidden || d.id === declined || isBusy() || Date.now() - quietSince < QUIET) return
  void follow(d).catch(() => leave())
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) watchAlong() })
setInterval(watchAlong, 10_000)

// --- Meldungen vom Server -----------------------------------------------------

/** Bis zu welcher Warteschlange des anderen Geräts wir auf Stand sind */
let knownRev = -1
let asked = 0
async function refresh(id: string): Promise<boolean> {
  const mine = ++asked
  const { state } = await api.get<{ state: (Session & { rev: number }) | null }>(`/api/devices/${id}`)
  if (mine !== asked || get().target?.id !== id) return true
  if (!state) return false
  knownRev = state.rev
  mirror(state)
  return true
}
function onState(id: string, state: Omit<Session, 'queue'> & { rev: number; error?: string }) {
  const { target } = get()
  if (target?.id !== id) return
  if (state.blocked && !usePlayer.getState().blocked) toast(tr('Tippe auf „{0}“ einmal auf Abspielen. Vorher erlaubt der Browser dort keinen Ton.', target.name))
  if (state.error) toast(trServer(state.error))
  if (state.rev === knownRev) { asked++; mirror(state) } else void refresh(id).catch(() => {})
}
export function onDeviceEvent(e: any) {
  if (e.type === 'command') return obey(e.command)
  if (e.type === 'state') return onState(e.id, e.state)
  if (e.type !== 'devices') return
  const before = others(get()).length
  const { target } = get()
  const now = target && (e.items as Device[]).find((d) => d.id === target.id)
  set({ devices: e.items, ...(now && { target: now }) })
  if (!before) soon()
  if (target && !now) {
    if (usePlayer.getState().playing) toast(tr('„{0}“ ist nicht mehr da', target.name))
    leave(true)
  }
  watchAlong()
}
/** Die Leitung steht wieder. Was dazwischen war, haben beide Seiten verpasst. */
export function onJoined() {
  if (!get().on) return
  sentRev = 0
  if (output) void report({ output })
  soon()
  const { target } = get()
  if (target) void refresh(target.id).then((ok) => { if (!ok && get().target?.id === target.id) leave(true) }, () => {})
}

addEventListener('pagehide', (e) => {
  // Aus dem Zwischenspeicher des Browsers kann die Seite zurückkommen, dann meldet sie sich selbst wieder an.
  if (get().on && !e.persisted) void fetch(apiUrl(`/api/devices/${selfId}`), { method: 'DELETE', headers: apiHeaders(), keepalive: true }).catch(() => {})
})

// --- Wechseln -----------------------------------------------------------------

const send = (id: string, type: string, args: unknown[] = []) => api.post(`/api/devices/${id}/command`, { type, args })
let volumeTimer: ReturnType<typeof setTimeout> | undefined
/** Befehle nacheinander, damit „Weiter, Weiter, Pause“ auch so ankommt */
let orders: Promise<unknown> = Promise.resolve()
function forward(type: string, args: unknown[]) {
  const id = get().target?.id
  if (!id) return
  const go = () => { orders = orders.then(() => send(id, type, args)).catch((err) => { toastError(err); void refresh(id).catch(() => {}) }) }
  if (type !== 'volume') return go()
  // Beim Ziehen am Regler reicht der letzte Wert.
  clearTimeout(volumeTimer)
  volumeTimer = setTimeout(go, 120)
}
/** Steuert ab jetzt ein anderes Gerät, ohne dort etwas zu ändern. */
async function follow(d: Device) {
  if (!get().target) await report({ state: { playing: false } })
  far(forward)
  knownRev = -1
  set({ target: d })
  if (!(await refresh(d.id))) leave(false)
}
/** „Nicht mehr steuern“: zurück zu dem, was hier vorher war */
export function decline() {
  declined = get().target?.id ?? null
  leave()
}
/** Zurück zu diesem Gerät. `keep`: Die Warteschlange des anderen hier behalten, aber nicht losspielen. */
export function leave(keep = false) {
  if (!get().target) return
  const s = keep && usePlayer.getState().queue.length ? snapshot() : null
  set({ target: null })
  asked++
  returnHome()
  if (s) adopt({ ...s, playing: false })
  rev++
  soon()
}
/** Wählt ein Gerät aus der Liste. Läuft hier etwas, zieht es dorthin um, sonst übernehmen wir nur die Steuerung. */
export async function choose(d: Device) {
  const { target, moving } = get()
  if (moving || d.id === (target?.id ?? selfId)) return
  if (d.busy && !confirm(tr('Auf „{0}“ hört gerade jemand anderes. Trotzdem übernehmen?', d.name))) return
  set({ moving: d.id })
  try {
    const s = snapshot()
    if (d.id === selfId) {
      const from = target!.id
      quietSince = Date.now()
      set({ target: null })
      asked++
      returnHome()
      adopt(s)
      if (s.playing) await send(from, 'pause').catch(() => {})
      return
    }
    const move = s.queue.length > 0 && (s.playing || !d.playing)
    if (move) {
      await send(d.id, 'load', [s])
      if (target) await send(target.id, 'pause').catch(() => {})
      else player.pause()
    }
    await follow(d)
  } catch (err) {
    toastError(err instanceof ApiError && err.status === 404 ? new Error(tr('„{0}“ ist nicht mehr da', d.name)) : err)
  } finally { set({ moving: null }) }
}
export type { Song }
