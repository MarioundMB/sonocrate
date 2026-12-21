import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { player, useCurrent, usePlayer } from '../lib/player'
import { useLyrics } from '../lib/queries'
import { useUi } from '../lib/ui'
import { Cover, ErrorNote, Loading } from './bits'

export function SidePanel() {
  const panel = useUi((s) => s.panel)
  if (!panel) return null
  return (
    <aside className="side-panel" aria-label={panel === 'queue' ? 'Warteschlange' : 'Songtext'}>
      <header>
        <h2>{panel === 'queue' ? 'Warteschlange' : 'Songtext'}</h2>
        <button className="icon-btn" aria-label="Schließen" onClick={() => useUi.setState({ panel: null })}><X size={20} /></button>
      </header>
      {panel === 'queue' ? <Queue /> : <Lyrics />}
    </aside>
  )
}

export function Queue() {
  const { queue, index } = usePlayer()
  const now = queue[index]
  if (!now) return <p className="muted pad">Noch nichts in der Warteschlange.</p>
  const upcoming = queue.slice(index + 1, index + 101)
  const rest = queue.length - index - 1 - upcoming.length
  const row = (item: typeof now, i: number, active = false) => (
    <div className={`queue-row ${active ? 'active' : ''}`} key={item.key}>
      <button className="queue-main" onClick={() => (active ? player.toggle() : player.jump(i))}>
        <Cover id={item.song.coverArt} size={96} />
        <span className="text"><b>{item.song.title}</b><small>{item.song.artist}</small></span>
      </button>
      {!active && <button className="icon-btn" aria-label={`${item.song.title} entfernen`} onClick={() => player.remove(item.key)}><X size={18} /></button>}
    </div>
  )
  return (
    <div className="queue">
      <h3>Läuft gerade</h3>
      {row(now, index, true)}
      {upcoming.length > 0 && <h3>Als Nächstes</h3>}
      {upcoming.map((item, i) => row(item, index + 1 + i))}
      {rest > 0 && <p className="muted pad">und {rest} weitere</p>}
    </div>
  )
}

export function Lyrics() {
  const song = useCurrent()
  const time = usePlayer((s) => s.time)
  const { data, isLoading, error, refetch } = useLyrics(song?.id)
  const active = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const at = data?.synced ? data.line.findLastIndex((l) => (l.start ?? 0) <= time * 1000) : -1

  useEffect(() => {
    // Nur den eigenen Bereich scrollen, nicht die ganze Seite.
    if (active.current && box.current)
      box.current.scrollTo({ top: active.current.offsetTop - box.current.clientHeight / 3, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [at])

  if (!song) return <p className="muted pad">Starte einen Song, um den Text zu sehen.</p>
  if (isLoading) return <Loading />
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (!data?.line.length) return <p className="muted pad">Zu diesem Song liegt kein Text in deiner Bibliothek.</p>
  return (
    <div className={`lyrics ${data.synced ? 'synced' : ''}`} ref={box}>
      {data.line.map((l, i) => data.synced
        ? <button key={i} ref={i === at ? active : undefined} className={i === at ? 'current' : i < at ? 'past' : ''} onClick={() => player.seek((l.start ?? 0) / 1000)}>{l.value || '♪'}</button>
        : <p key={i}>{l.value || '\u00a0'}</p>)}
    </div>
  )
}
