import { Heart, Music2, Pause, Play, User } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { coverUrl, type Album, type Artist, type Song } from '../lib/api'
import { player, usePlayer } from '../lib/player'
import { morph, preloadCover, useOverflow } from '../lib/motion'
import { fetchAlbum, prefetchPage, queryClient } from '../lib/queries'
import { setStar, toastError, useUi, type StarKind } from '../lib/ui'
import { tr } from '../lib/i18n'

/** Die Platten in der Kiste tanzen, solange Musik läuft. */
export function Logo({ size = 32, intro }: { size?: number; intro?: boolean }) {
  const playing = usePlayer((s) => s.playing)
  return (
    <svg className={`logo ${playing ? 'dance' : ''} ${intro ? 'intro' : ''}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <g fill="var(--accent)">
        <g className="sleeve"><rect x="5" y="5" width="6" height="16" rx="1" /></g>
        <g className="sleeve"><rect x="12.5" y="2" width="6" height="19" rx="1" /></g>
        <g className="sleeve"><rect x="21" y="4" width="6" height="17" rx="1" transform="rotate(12 24 21)" /></g>
        <path d="M2 16h28v5H2zM2 23h28v5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z" stroke="var(--bg)" strokeWidth="1.5" />
      </g>
    </svg>
  )
}

/** Cover über Navidrome (`id`) oder von einer fremden Adresse (`src`), sonst ein Platzhalter. */
export function Cover({ id, src, size = 320, round, className = '' }: {
  id?: string; src?: string | null; size?: 96 | 320 | 640; round?: boolean; className?: string
}) {
  const url = src ?? coverUrl(id, size)
  const [broken, setBroken] = useState<string>()
  const Icon = round ? User : Music2
  return (
    <span className={`cover ${round ? 'round' : ''} ${className}`}>
      {url && broken !== url
        ? <img src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
            ref={(el) => { if (el?.complete) el.classList.add('in') }} onLoad={(e) => e.currentTarget.classList.add('in')} onError={() => setBroken(url)} />
        : <Icon aria-hidden="true" />}
    </span>
  )
}

export function StarButton({ kind, id, starred, size = 18 }: { kind: StarKind; id: string; starred?: string; size?: number }) {
  const on = useUi((s) => s.stars[id]) ?? !!starred
  const [burst, setBurst] = useState(0)
  return (
    <button
      className={`icon-btn star ${on ? 'on' : ''}`} aria-pressed={on}
      aria-label={on ? tr('Aus Favoriten entfernen') : tr('Zu Favoriten hinzufügen')}
      onClick={async (e) => {
        e.stopPropagation()
        if (!on) setBurst((n) => n + 1)
        await setStar(kind, id, !on)
        void queryClient.invalidateQueries({ queryKey: ['starred'] })
      }}
    >
      <Heart key={burst} className={on && burst ? 'pop' : ''} size={size} fill={on ? 'currentColor' : 'none'} />
      {on && burst > 0 && <span className="burst" key={`b${burst}`} aria-hidden="true">{Array.from({ length: 8 }, (_, i) => <i key={i} style={{ '--turn': `${i * 45}deg` } as CSSProperties} />)}</span>}
    </button>
  )
}

/** Runder Startknopf. Pausiert, wenn genau diese Quelle schon läuft. */
export function PlayButton({ source, load, className = '', size = 24 }: {
  source: string; load: () => Song[] | Promise<Song[]>; className?: string; size?: number
}) {
  const active = usePlayer((s) => s.source === source && s.queue.length > 0)
  const playing = usePlayer((s) => s.playing) && active
  return (
    <button
      className={`play-btn ${playing ? 'playing' : ''} ${className}`} aria-label={playing ? tr('Pause') : tr('Abspielen')}
      onClick={async (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (active) return player.toggle()
        try { player.play(await load(), 0, source) } catch (err) { toastError(err) }
      }}
    >
      <PlayIcon playing={playing} size={size} />
    </button>
  )
}

/** Abspielen und Pause drehen sich ineinander. */
export const PlayIcon = ({ playing, size }: { playing: boolean; size: number }) => (
  <span className={`play-icon ${playing ? 'is-playing' : ''}`} aria-hidden="true">
    <Play size={size} fill="currentColor" className="nudge" />
    <Pause size={size} fill="currentColor" />
  </span>
)

/** Cover als Plattenhülle. Bei `on` rutscht die Platte heraus und dreht sich. */
export const Record = ({ id, on, size = 640 }: { id?: string; on: boolean; size?: 320 | 640 }) => (
  <span className={`record ${on ? 'on' : ''}`}>
    <span className="vinyl" aria-hidden="true"><span className="disc"><Cover id={id} size={96} round /></span></span>
    <Cover id={id} size={size} />
  </span>
)

/** Zu lange Titel laufen langsam durch, statt abgeschnitten zu werden. */
export function Marquee({ text }: { text: string }) {
  const ref = useRef<HTMLElement>(null)
  const px = useOverflow(ref, text)
  return (
    <b className="marquee" ref={ref} key={text}>
      <span className={px ? 'run' : 'swap'} style={px ? ({ '--way': `-${px}px`, '--dur': `${Math.max(6, px / 12)}s` } as CSSProperties) : undefined}>{text}</span>
    </b>
  )
}

/** Öffnet eine Seite und lässt das Cover aus der Karte an seinen neuen Platz fliegen. */
export function useOpen() {
  const navigate = useNavigate()
  return async (e: MouseEvent, to: string, coverId?: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    const cover = (e.currentTarget as HTMLElement).closest('.card, .tile, .lib-row')?.querySelector('.cover')
    await Promise.all([prefetchPage(to), preloadCover(coverId)])
    morph(cover, () => navigate(to), '.hero .record > .cover, .hero > .cover')
  }
}

export function Card({ to, title, sub, coverId, round, play }: {
  to: string; title: string; sub?: string; coverId?: string; round?: boolean; play?: () => Promise<Song[]>
}) {
  const open = useOpen()
  return (
    <div className="card">
      <div className="card-art">
        <Cover id={coverId} round={round} />
        {play && <PlayButton source={to} load={play} />}
      </div>
      <Link to={to} className="card-title" onClick={(e) => open(e, to, coverId)}>{title}</Link>
      {sub && <p className="card-sub">{sub}</p>}
    </div>
  )
}
export const AlbumCard = ({ album, showYear }: { album: Album; showYear?: boolean }) => (
  <Card
    to={`/album/${album.id}`} title={album.name} coverId={album.coverArt}
    sub={showYear ? String(album.year ?? '') : album.artist} play={async () => (await fetchAlbum(album.id)).song ?? []}
  />
)
export const ArtistCard = ({ artist }: { artist: Artist }) => (
  <Card to={`/artist/${artist.id}`} title={artist.name} sub={tr('Künstler')} coverId={artist.coverArt} round />
)

export const Shelf = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="section"><h2>{title}</h2><div className="shelf">{children}</div></section>
)
export const Grid = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section className="section">{title && <h2>{title}</h2>}<div className="grid">{children}</div></section>
)

/** Platzhalter in der Form dessen, was gleich kommt. */
export function Loading({ as = 'dots' }: { as?: 'dots' | 'hero' | 'list' | 'cards' }) {
  if (as === 'dots') return <div className="loading" role="status" aria-label={tr('Lädt')}><i /><i /><i /></div>
  const rows = <div className="sk-rows">{Array.from({ length: 6 }, (_, i) => <i key={i} />)}</div>
  return (
    <div className="page skeleton" role="status" aria-label={tr('Lädt')}>
      {as === 'hero' && <><div className="sk-hero"><i /><div><i /><i /></div></div>{rows}</>}
      {as === 'list' && rows}
      {as === 'cards' && <><div className="sk-tiles">{Array.from({ length: 8 }, (_, i) => <i key={i} />)}</div><div className="sk-cards">{Array.from({ length: 6 }, (_, i) => <i key={i} />)}</div></>}
    </div>
  )
}
export function ErrorNote({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="note" role="alert">
      <p>{error instanceof Error ? error.message : tr('Das hat nicht geklappt')}</p>
      {retry && <button className="pill" onClick={retry}>{tr('Noch einmal versuchen')}</button>}
    </div>
  )
}
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="note"><h2>{title}</h2>{children}</div>
)

export function Toasts() {
  const toasts = useUi((s) => s.toasts)
  return <div className="toasts" role="status">{toasts.map((t) => <p key={t.id}>{t.text}</p>)}</div>
}

/** Regler für Fortschritt und Lautstärke. Übernimmt den Wert erst beim Loslassen, wenn `lazy` gesetzt ist. */
export function Slider({ value, max, label, text, onChange, lazy }: {
  value: number; max: number; label: string; text?: string; onChange: (v: number) => void; lazy?: boolean
}) {
  const [drag, setDrag] = useState<number | null>(null)
  const shown = Math.min(drag ?? value, max)
  useEffect(() => {
    if (drag === null) return
    const done = () => { onChange(drag); setDrag(null) }
    addEventListener('pointerup', done)
    addEventListener('keyup', done)
    return () => { removeEventListener('pointerup', done); removeEventListener('keyup', done) }
  }, [drag, onChange])
  return (
    <input
      type="range" className="slider" min={0} max={max || 1} step="any" value={shown} aria-label={label} aria-valuetext={text}
      style={{ '--fill': `${max ? (shown / max) * 100 : 0}%` } as CSSProperties}
      onChange={(e) => (lazy ? setDrag(Number(e.target.value)) : onChange(Number(e.target.value)))}
    />
  )
}
