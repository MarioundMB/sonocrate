/** Nur in der Handy-App: Wiedergabe im Hintergrund, Sperrbildschirm und Zurück-Taste. */
import { App } from '@capacitor/app'
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { remoteCoverUrl } from './api'
import { rename, setOutput, useConnect } from './connect'
import { useOutputs } from './outputs'
import { isRemote, placeKey, placeSavers, player, takePlace, usePlayer } from './player'
import { useCrash, type Crash } from './outputs'
import { toast, useUi } from './ui'
import { receive } from './invite'
import { tr } from './i18n'

interface PlaybackPlugin {
  update(state: { title: string; artist: string; album: string; artwork: string; playing: boolean; position: number; duration: number }): Promise<void>
  stop(): Promise<void>
  /** Speichert sofort auf dem Gerät. Der Speicher der Oberfläche schreibt oft erst nach einer Minute, und bis dahin kann die App beendet sein. */
  remember(entry: { key: string; value: string }): Promise<void>
  recall(entry: { key: string }): Promise<{ value?: string }>
  crash(): Promise<Partial<Crash>>
  addListener(event: 'action', fn: (e: { action: 'play' | 'pause' | 'next' | 'prev' | 'seek'; position?: number }) => void): Promise<PluginListenerHandle>
}
const Playback = registerPlugin<PlaybackPlugin>('Playback')

void Playback.addListener('action', ({ action, position }) => {
  if (action === 'play' && !usePlayer.getState().playing) player.toggle()
  if (action === 'pause') player.pause()
  if (action === 'next') player.next()
  if (action === 'prev') player.prev()
  if (action === 'seek' && position !== undefined) player.seek(position)
})

// Einladungen öffnen die App über sonocrate://
void App.addListener('appUrlOpen', ({ url }) => receive(url))

void Playback.recall({ key: placeKey }).then((r) => takePlace(r.value ?? null), () => {})
placeSavers.push((value) => { void Playback.remember({ key: placeKey, value }).catch(() => {}) })

void Playback.crash().then((c) => {
  if (!c.time) return
  useCrash.setState({ last: c as Crash })
  const seen = Number(localStorage.getItem('sonocrate.absturz') ?? 0)
  if (c.time <= seen || Date.now() - c.time > 3 * 86_400_000) return
  localStorage.setItem('sonocrate.absturz', String(c.time))
  toast(tr('Sonocrate ist zuletzt abgestürzt. Den Grund findest du in den Einstellungen.'))
}, () => {})

let shown = false
usePlayer.subscribe((s, old) => {
  // Beim Steuern macht dieses Handy keinen Ton, also auch keine Anzeige auf dem Sperrbildschirm.
  const song = isRemote() ? undefined : s.queue[s.index]?.song
  if (!song) {
    if (shown) void Playback.stop()
    shown = false
    return
  }
  // Das System zählt selbst weiter. Es braucht nur Songwechsel, Start, Pause und Sprünge.
  const jumped = Math.abs(s.time - old.time) > 2
  if (song === old.queue[old.index]?.song && s.playing === old.playing && !jumped) return
  if (!s.playing && !shown) return
  shown = true
  void Playback.update({
    title: song.title, artist: song.artist, album: song.album, artwork: remoteCoverUrl(song.coverArt, 640) ?? '',
    playing: s.playing, position: s.time, duration: song.duration,
  })
})

// --- Kopfhörer, Bluetooth-Boxen und was sonst am Handy hängt ---

interface OutputState { device: string; items: { name: string; type: 'bluetooth' | 'kabel' | 'geraet'; active: boolean }[] }
interface OutputsPlugin {
  list(): Promise<OutputState>
  /** Öffnet die Auswahl des Systems. Umschalten darf nur Android selbst. */
  open(): Promise<void>
  addListener(event: 'change', fn: (s: OutputState) => void): Promise<PluginListenerHandle>
}
const Outputs = registerPlugin<OutputsPlugin>('Outputs')
function onOutputs({ items, device }: OutputState) {
  useOutputs.setState({ items, switchTo: () => { void Outputs.open().catch(() => {}) } })
  const active = items.find((o) => o.active)
  setOutput(active ? { name: active.name, type: active.type } : null)
  // Der Name aus den Einstellungen des Handys ist besser als die Modellnummer.
  if (device && !named) { named = true; if (!localStorage.getItem('sonocrate.geraet')) rename(device) }
}
let named = false
void Outputs.addListener('change', onOutputs)
const lookUp = () => { void Outputs.list().then(onOutputs, () => {}) }
lookUp()
useUi.subscribe((s, old) => { if (s.devices && !old.devices) lookUp() })
document.addEventListener('visibilitychange', () => { if (!document.hidden) lookUp() })
useConnect.subscribe((s, old) => { if (s.on && !old.on) lookUp() })

void App.addListener('backButton', ({ canGoBack }) => {
  const ui = useUi.getState()
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')
  if (dialog) dialog.close()
  else if (ui.menu || ui.fullscreen) useUi.setState({ menu: null, fullscreen: false })
  else if (canGoBack) history.back()
  else void App.minimizeApp()
})
