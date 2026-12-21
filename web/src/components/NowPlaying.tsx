import { ChevronDown, ListMusic, MicVocal, MoreHorizontal } from 'lucide-react'
import { useEffect, useState, type CSSProperties } from 'react'
import { coverUrl } from '../lib/api'
import { useCoverColor } from '../lib/color'
import { useCurrent } from '../lib/player'
import { openMenu, useUi } from '../lib/ui'
import { Cover, StarButton } from './bits'
import { Lyrics, Queue } from './Panel'
import { Controls, Progress } from './PlayerBar'
import { ArtistLink } from './TrackList'

/** Bildschirmfüllender Player auf dem Handy. */
export function NowPlaying() {
  const song = useCurrent()
  const [view, setView] = useState<'cover' | 'queue' | 'lyrics'>('cover')
  const color = useCoverColor(coverUrl(song?.coverArt, 96))
  const close = () => useUi.setState({ fullscreen: false })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !useUi.getState().menu && close()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  if (!song) return null
  const flip = (v: 'queue' | 'lyrics') => setView(view === v ? 'cover' : v)
  return (
    <div className="now" role="dialog" aria-modal="true" aria-label="Player" style={{ '--tint': color } as CSSProperties}>
      <header>
        <button className="icon-btn" aria-label="Player schließen" onClick={close}><ChevronDown size={28} /></button>
        <span>{song.album}</span>
        <button className="icon-btn" aria-label="Mehr" onClick={(e) => openMenu(e, [song])}><MoreHorizontal size={24} /></button>
      </header>
      <div className="now-body">
        {view === 'cover' ? <Cover id={song.coverArt} size={640} /> : view === 'queue' ? <Queue /> : <Lyrics />}
      </div>
      <div className="now-song">
        <span className="text"><b>{song.title}</b><ArtistLink song={song} /></span>
        <StarButton kind="song" id={song.id} starred={song.starred} size={26} />
      </div>
      <Progress />
      <Controls big />
      <footer>
        <button className={`icon-btn ${view === 'lyrics' ? 'on' : ''}`} aria-pressed={view === 'lyrics'} aria-label="Songtext" onClick={() => flip('lyrics')}><MicVocal size={22} /></button>
        <button className={`icon-btn ${view === 'queue' ? 'on' : ''}`} aria-pressed={view === 'queue'} aria-label="Warteschlange" onClick={() => flip('queue')}><ListMusic size={22} /></button>
      </footer>
    </div>
  )
}
