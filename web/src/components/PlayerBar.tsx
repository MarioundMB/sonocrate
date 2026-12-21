import { ListMusic, MicVocal, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { useRef, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { coverUrl, fmtTime } from '../lib/api'
import { useCoverColor } from '../lib/color'
import { player, useCurrent, usePlayer } from '../lib/player'
import { togglePanel, useUi } from '../lib/ui'
import { Cover, Slider, StarButton } from './bits'
import { ArtistLink } from './TrackList'

export function Controls({ big }: { big?: boolean }) {
  const { playing, shuffle, repeat } = usePlayer()
  const none = !useCurrent()
  const s = big ? 30 : 20
  return (
    <div className={`controls ${big ? 'big' : ''}`}>
      <button className={`icon-btn ${shuffle ? 'on' : ''}`} aria-pressed={shuffle} aria-label="Zufällige Reihenfolge" onClick={player.toggleShuffle}><Shuffle size={big ? 22 : 18} /></button>
      <button className="icon-btn" aria-label="Zurück" disabled={none} onClick={player.prev}><SkipBack size={s} fill="currentColor" /></button>
      <button className="main-play" aria-label={playing ? 'Pause' : 'Abspielen'} disabled={none} onClick={player.toggle}>
        {playing ? <Pause size={s} fill="currentColor" /> : <Play size={s} fill="currentColor" className="nudge" />}
      </button>
      <button className="icon-btn" aria-label="Weiter" disabled={none} onClick={player.next}><SkipForward size={s} fill="currentColor" /></button>
      <button className={`icon-btn ${repeat !== 'off' ? 'on' : ''}`} aria-label={`Wiederholen: ${{ off: 'aus', all: 'alle', one: 'ein Song' }[repeat]}`} onClick={player.cycleRepeat}>
        {repeat === 'one' ? <Repeat1 size={big ? 22 : 18} /> : <Repeat size={big ? 22 : 18} />}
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
      <Slider lazy value={time} max={duration} label="Position" text={`${fmtTime(time)} von ${fmtTime(duration)}`} onChange={player.seek} />
      <span>{fmtTime(duration)}</span>
    </div>
  )
}

export function PlayerBar() {
  const song = useCurrent()
  const volume = usePlayer((s) => s.volume)
  const panel = useUi((s) => s.panel)
  const before = useRef(0.8)
  return (
    <footer className="player" aria-label="Player">
      <div className="player-song">
        {song && (
          <>
            <Link to={`/album/${song.albumId}`} aria-label={`Album ${song.album}`}><Cover id={song.coverArt} size={96} /></Link>
            <span className="text"><b>{song.title}</b><ArtistLink song={song} /></span>
            <StarButton kind="song" id={song.id} starred={song.starred} />
          </>
        )}
      </div>
      <div className="player-mid"><Controls /><Progress /></div>
      <div className="player-end">
        <button className={`icon-btn ${panel === 'lyrics' ? 'on' : ''}`} aria-pressed={panel === 'lyrics'} aria-label="Songtext" onClick={() => togglePanel('lyrics')}><MicVocal size={18} /></button>
        <button className={`icon-btn ${panel === 'queue' ? 'on' : ''}`} aria-pressed={panel === 'queue'} aria-label="Warteschlange" onClick={() => togglePanel('queue')}><ListMusic size={18} /></button>
        <button className="icon-btn" aria-label={volume ? 'Stumm schalten' : 'Ton an'} onClick={() => {
          if (volume) before.current = volume
          player.setVolume(volume ? 0 : before.current)
        }}>{volume ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>
        <Slider value={volume} max={1} label="Lautstärke" text={`${Math.round(volume * 100)} %`} onChange={player.setVolume} />
      </div>
    </footer>
  )
}

export function MiniPlayer() {
  const song = useCurrent()
  const playing = usePlayer((s) => s.playing)
  const time = usePlayer((s) => s.time)
  const color = useCoverColor(coverUrl(song?.coverArt, 96))
  if (!song) return null
  return (
    <div className="mini" style={{ '--tint': color } as CSSProperties}>
      <button className="mini-open" aria-label={`Player öffnen: ${song.title}`} onClick={() => useUi.setState({ fullscreen: true, panel: null })}>
        <Cover id={song.coverArt} size={96} />
        <span className="text"><b>{song.title}</b><small>{song.artist}</small></span>
      </button>
      <StarButton kind="song" id={song.id} starred={song.starred} size={22} />
      <button className="icon-btn" aria-label={playing ? 'Pause' : 'Abspielen'} onClick={player.toggle}>
        {playing ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" />}
      </button>
      <i className="mini-bar" style={{ width: `${Math.min(100, (time / (song.duration || 1)) * 100)}%` }} />
    </div>
  )
}
