import { ListMusic, Maximize2, MicVocal, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, SlidersHorizontal, Volume1, Volume2, VolumeX } from 'lucide-react'
import { useRef, type CSSProperties } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { coverUrl, fmtTime } from '../lib/api'
import { useCoverColor } from '../lib/color'
import { morph, useSwipe } from '../lib/motion'
import { player, useCurrent, usePlayer } from '../lib/player'
import { togglePanel, useUi } from '../lib/ui'
import { Cover, Marquee, PlayIcon, Slider, StarButton } from './bits'
import { DeviceButton } from './DevicePicker'
import { ArtistLink } from './TrackList'
import { tr } from '../lib/i18n'

export const openNowPlaying = (from: Element | null) =>
  morph(from, () => useUi.setState({ fullscreen: true }), '.now .record > .cover')

export function Controls({ big }: { big?: boolean }) {
  const { playing, shuffle, repeat } = usePlayer()
  const none = !useCurrent()
  const s = big ? 30 : 20
  return (
    <div className={`controls ${big ? 'big' : ''}`}>
      <button className={`icon-btn ${shuffle ? 'on' : ''}`} aria-pressed={shuffle} aria-label={tr('Zufällige Reihenfolge')} onClick={player.toggleShuffle}><Shuffle key={String(shuffle)} className="wiggle" size={big ? 22 : 18} /></button>
      <button className="icon-btn skip-back" aria-label={tr('Zurück')} disabled={none} onClick={player.prev}><SkipBack size={s} fill="currentColor" /></button>
      <button className="main-play" aria-label={playing ? tr('Pause') : tr('Abspielen')} disabled={none} onClick={player.toggle}><PlayIcon playing={playing} size={s} /></button>
      <button className="icon-btn skip-next" aria-label={tr('Weiter')} disabled={none} onClick={player.next}><SkipForward size={s} fill="currentColor" /></button>
      <button className={`icon-btn ${repeat !== 'off' ? 'on' : ''}`} aria-label={tr('Wiederholen: {0}', { off: tr('aus'), all: tr('alle'), one: tr('ein Song') }[repeat])} onClick={player.cycleRepeat}>
        {repeat === 'one' ? <Repeat1 key={repeat} className="turn" size={big ? 22 : 18} /> : <Repeat key={repeat} className="turn" size={big ? 22 : 18} />}
      </button>
    </div>
  )
}

export function Progress() {
  const time = usePlayer((s) => s.time)
  const duration = useCurrent()?.duration ?? 0
  return (
    <div className="progress">
      <span>{fmtTime(time)}</span>
      <Slider lazy value={time} max={duration} label={tr('Position')} text={tr('{0} von {1}', fmtTime(time), fmtTime(duration))} onChange={player.seek} />
      <span>{fmtTime(duration)}</span>
    </div>
  )
}

export function PlayerBar() {
  const song = useCurrent()
  const volume = usePlayer((s) => s.volume)
  const panel = useUi((s) => s.panel)
  const before = useRef(0.8)
  const cover = useRef<HTMLButtonElement>(null)
  const Volume = volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2
  return (
    <footer className="player" aria-label={tr('Player')}>
      <div className="player-song">
        {song && (
          <>
            <button ref={cover} className="player-cover" aria-label={tr('Vollbild öffnen')} onClick={() => openNowPlaying(cover.current!.querySelector('.cover'))}>
              <Cover key={song.id} className="flip" id={song.coverArt} size={96} /><Maximize2 size={18} />
            </button>
            <span className="text"><Link to={`/album/${song.albumId}`}><Marquee text={song.title} /></Link><ArtistLink song={song} /></span>
            <StarButton kind="song" id={song.id} starred={song.starred} />
          </>
        )}
      </div>
      <div className="player-mid"><Controls /><Progress /></div>
      <div className="player-end">
        <button className={`icon-btn ${panel === 'lyrics' ? 'on' : ''}`} aria-pressed={panel === 'lyrics'} aria-label={tr('Songtext')} onClick={() => togglePanel('lyrics')}><MicVocal size={18} /></button>
        <button className={`icon-btn ${panel === 'queue' ? 'on' : ''}`} aria-pressed={panel === 'queue'} aria-label={tr('Warteschlange')} onClick={() => togglePanel('queue')}><ListMusic size={18} /></button>
        <DeviceButton named />
        <NavLink to="/einstellungen/sound" className="icon-btn" aria-label={tr('Klang und Equalizer')}><SlidersHorizontal size={18} /></NavLink>
        <button className="icon-btn" aria-label={volume ? tr('Stumm schalten') : tr('Ton an')} onClick={() => {
          if (volume) before.current = volume
          player.setVolume(volume ? 0 : before.current)
        }}><Volume size={18} /></button>
        <Slider value={volume} max={1} label={tr('Lautstärke')} text={`${Math.round(volume * 100)} %`} onChange={player.setVolume} />
      </div>
    </footer>
  )
}

export function MiniPlayer() {
  const song = useCurrent()
  const playing = usePlayer((s) => s.playing)
  const time = usePlayer((s) => s.time)
  const direction = usePlayer((s) => s.direction)
  const color = useCoverColor(coverUrl(song?.coverArt, 96))
  const box = useRef<HTMLDivElement>(null)
  const open = () => openNowPlaying(box.current!.querySelector('.cover'))
  const swipe = useSwipe({ left: player.next, right: player.back, up: open })
  if (!song) return null
  return (
    <div className="mini" ref={box} style={{ '--tint': color } as CSSProperties}>
      <button className="mini-open" aria-label={tr('Player öffnen: {0}', song.title)} onClick={open} {...swipe}>
        <span key={song.id} className={direction > 0 ? 'from-right' : 'from-left'}>
          <Cover id={song.coverArt} size={96} />
          <span className="text"><b>{song.title}</b><small>{song.artist}</small></span>
        </span>
      </button>
      <StarButton kind="song" id={song.id} starred={song.starred} size={22} />
      <button className="icon-btn" aria-label={playing ? tr('Pause') : tr('Abspielen')} onClick={player.toggle}><PlayIcon playing={playing} size={24} /></button>
      <i className="mini-bar" style={{ transform: `scaleX(${Math.min(1, time / (song.duration || 1))})` }} />
    </div>
  )
}
