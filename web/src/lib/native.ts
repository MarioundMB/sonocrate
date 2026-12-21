/** Nur in der Handy-App: Wiedergabe im Hintergrund, Sperrbildschirm und Zurück-Taste. */
import { App } from '@capacitor/app'
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { coverUrl } from './api'
import { player, usePlayer } from './player'
import { useUi } from './ui'

interface PlaybackPlugin {
  update(state: { title: string; artist: string; album: string; artwork: string; playing: boolean; position: number; duration: number }): Promise<void>
  stop(): Promise<void>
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

let shown = false
usePlayer.subscribe((s, old) => {
  const song = s.queue[s.index]?.song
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
    title: song.title, artist: song.artist, album: song.album, artwork: coverUrl(song.coverArt, 640) ?? '',
    playing: s.playing, position: s.time, duration: song.duration,
  })
})

void App.addListener('backButton', ({ canGoBack }) => {
  const ui = useUi.getState()
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')
  if (dialog) dialog.close()
  else if (ui.menu || ui.fullscreen) useUi.setState({ menu: null, fullscreen: false })
  else if (canGoBack) history.back()
  else void App.minimizeApp()
})
