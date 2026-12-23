import { ChevronDown, ListMusic, MicVocal, Moon, MoreHorizontal, SlidersHorizontal } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { coverUrl } from '../lib/api'
import { useCoverColor } from '../lib/color'
import { useConnect } from '../lib/connect'
import { morph, useBeat, useSwipe } from '../lib/motion'
import { player, useCurrent, usePlayer } from '../lib/player'
import { openMenu, useUi } from '../lib/ui'
import { Marquee, Record, StarButton } from './bits'
import { Lyrics, Queue } from './Panel'
import { Controls, Progress } from './PlayerBar'
import { SleepTimer } from './Sound'
import { DeviceButton } from './DevicePicker'
import { ArtistLink } from './TrackList'
import { tr } from '../lib/i18n'

type View = 'cover' | 'queue' | 'lyrics' | 'sleep'

/** Bildschirmfüllender Player. Nach unten wischen schließt, zur Seite wechselt den Song. */
export function NowPlaying() {
  const song = useCurrent()
  const { playing, direction, sleep, fading } = usePlayer()
  const target = useConnect((s) => s.target)
  const [view, setView] = useState<View>('cover')
  const color = useCoverColor(coverUrl(song?.coverArt, 96))
  const box = useRef<HTMLDivElement>(null)
  useBeat(box)
  const close = () => {
    const target = innerWidth > 760 ? '.player-cover .cover' : '.mini .cover'
    morph(box.current?.querySelector('.record > .cover'), () => useUi.setState({ fullscreen: false }), target)
  }
  const swipe = useSwipe({ left: player.next, right: player.back, down: close })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !useUi.getState().menu && !document.querySelector('dialog[open]') && close()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  if (!song) return null
  const flip = (v: View) => setView(view === v ? 'cover' : v)
  const tab = (v: View, label: string, icon: React.ReactNode, lit = view === v) => (
    <button className={`icon-btn ${lit ? 'on' : ''}`} aria-pressed={view === v} aria-label={label} onClick={() => flip(v)}>{icon}</button>
  )
  return (
    <div ref={box} className={`now ${playing ? 'is-playing' : ''}`} role="dialog" aria-modal="true" aria-label={tr('Player')} style={{ '--tint': color } as CSSProperties}>
      <div className="aura" aria-hidden="true"><i /><i /><i /></div>
      <header>
        <button className="icon-btn" aria-label={tr('Player schließen')} onClick={close}><ChevronDown size={28} /></button>
        <span>{target ? tr('Spielt auf {0}', target.name) : fading ? tr('Überblendung') : song.album}</span>
        <button className="icon-btn" aria-label={tr('Mehr')} onClick={(e) => openMenu(e, [song])}><MoreHorizontal size={24} /></button>
      </header>
      <div className="now-body" key={view}>
        {view === 'cover' ? (
          <div className="now-art" {...swipe}>
            <span key={song.id} className={direction > 0 ? 'from-right' : 'from-left'}><Record id={song.coverArt} on={playing} /></span>
          </div>
        ) : view === 'queue' ? <Queue /> : view === 'lyrics' ? <Lyrics /> : <div className="now-sleep"><h2>{tr('Sleep-Timer')}</h2><SleepTimer /></div>}
      </div>
      <div className="now-song">
        <span className="text"><Marquee text={song.title} /><ArtistLink song={song} /></span>
        <StarButton kind="song" id={song.id} starred={song.starred} size={26} />
      </div>
      <Progress />
      <Controls big />
      <footer>
        {tab('lyrics', tr('Songtext'), <MicVocal size={22} />)}
        {tab('sleep', tr('Sleep-Timer'), <Moon size={22} />, view === 'sleep' || sleep !== null)}
        <Link className="icon-btn" to="/einstellungen/sound" aria-label={tr('Klang und Equalizer')} onClick={() => useUi.setState({ fullscreen: false })}><SlidersHorizontal size={22} /></Link>
        <DeviceButton size={22} />
        {tab('queue', tr('Warteschlange'), <ListMusic size={22} />)}
      </footer>
    </div>
  )
}
