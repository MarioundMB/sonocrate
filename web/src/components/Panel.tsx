import { GripVertical, X, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { calm } from '../lib/motion'
import { player, useCurrent, usePlayer } from '../lib/player'
import { useLyrics } from '../lib/queries'
import { useUi } from '../lib/ui'
import { Cover, ErrorNote, Loading } from './bits'
import { SwipeRow } from './SwipeRow'
import { tr } from '../lib/i18n'

export function SidePanel() {
  const panel = useUi((s) => s.panel)
  if (!panel) return null
  return (
    <aside className="side-panel" aria-label={panel === 'queue' ? tr('Warteschlange') : tr('Songtext')}>
      <header>
        <h2>{panel === 'queue' ? tr('Warteschlange') : tr('Songtext')}</h2>
        <button className="icon-btn" aria-label={tr('Schließen')} onClick={() => useUi.setState({ panel: null })}><X size={20} /></button>
      </header>
      {panel === 'queue' ? <Queue /> : <Lyrics />}
    </aside>
  )
}

const ROW = 60

export function Queue() {
  const { queue, index } = usePlayer()
  /** Welcher Eintrag gezogen wird und um wie viele Plätze er schon verschoben ist. */
  const [drag, setDrag] = useState<{ at: number; y: number; dy: number } | null>(null)
  const now = queue[index]
  if (!now) return <p className="muted pad">{tr('Noch nichts in der Warteschlange.')}</p>
  const upcoming = queue.slice(index + 1, index + 101)
  const rest = queue.length - index - 1 - upcoming.length
  const steps = drag ? Math.max(index + 1 - drag.at, Math.min(queue.length - 1 - drag.at, Math.round(drag.dy / ROW))) : 0
  const shift = (i: number) => {
    if (!drag) return undefined
    if (i === drag.at) return `translateY(${drag.dy}px) scale(1.03)`
    if (steps > 0 && i > drag.at && i <= drag.at + steps) return `translateY(-${ROW}px)`
    if (steps < 0 && i < drag.at && i >= drag.at + steps) return `translateY(${ROW}px)`
  }
  const main = (item: typeof now, i: number) => (
    <button className="queue-main" onClick={() => (i === index ? player.toggle() : player.jump(i))}>
      <Cover id={item.song.coverArt} size={96} />
      <span className="text"><b>{item.song.title}</b><small>{item.song.artist}</small></span>
    </button>
  )
  return (
    <div className="queue">
      <h3>{tr('Läuft gerade')}</h3>
      <div className="queue-row active" key={now.key}>{main(now, index)}</div>
      {upcoming.length > 0 && <h3>{tr('Als Nächstes')}</h3>}
      <div className={drag ? 'dragging' : ''}>
        {upcoming.map((item, k) => {
          const i = index + 1 + k
          return (
            <SwipeRow className={`queue-row ${drag?.at === i ? 'held' : ''}`} key={item.key} style={{ transform: shift(i) }}
              left={{ icon: <Trash2 size={20} />, gone: true, run: () => player.remove(item.key) }}
            ><div className="queue-in">
              {main(item, i)}
              <button className="icon-btn" aria-label={tr('{0} entfernen', item.song.title)} onClick={() => player.remove(item.key)}><X size={18} /></button>
              <button
                className="icon-btn grip" aria-label={tr('{0} verschieben, Pfeiltasten hoch und runter', item.song.title)}
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDrag({ at: i, y: e.clientY, dy: 0 }) }}
                onPointerMove={(e) => drag && setDrag({ ...drag, dy: e.clientY - drag.y })}
                onPointerUp={() => { if (drag) player.move(drag.at, drag.at + steps); setDrag(null) }}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={(e) => {
                  const d = { ArrowUp: -1, ArrowDown: 1 }[e.key]
                  if (d) { e.preventDefault(); player.move(i, i + d) }
                }}
              ><GripVertical size={18} /></button>
            </div></SwipeRow>
          )
        })}
      </div>
      {rest > 0 && <p className="muted pad">{tr('und {0} weitere', rest)}</p>}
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
      box.current.scrollTo({ top: active.current.offsetTop - box.current.clientHeight / 3, behavior: calm() ? 'auto' : 'smooth' })
  }, [at])

  if (!song) return <p className="muted pad">{tr('Starte einen Song, um den Text zu sehen.')}</p>
  if (isLoading) return <Loading />
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (!data?.line.length) return <p className="muted pad">{tr('Zu diesem Song gibt es keinen Text.')}</p>
  return (
    <div className={`lyrics ${data.synced ? 'synced' : ''}`} ref={box}>
      {data.line.map((l, i) => data.synced
        ? <button key={i} ref={i === at ? active : undefined} className={i === at ? 'current' : i < at ? 'past' : ''} onClick={() => player.seek((l.start ?? 0) / 1000)}>{l.value || '♪'}</button>
        : <p key={i}>{l.value || '\u00a0'}</p>)}
      {data.source && <p className="lyrics-source">{tr('Songtext von {0}', data.source)}</p>}
    </div>
  )
}
