import { Heart, Music2, Pause, Play, User } from 'lucide-react'
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { coverUrl, type Album, type Artist, type Song } from '../lib/api'
import { player, usePlayer } from '../lib/player'
import { fetchAlbum, queryClient } from '../lib/queries'
import { setStar, toastError, useUi, type StarKind } from '../lib/ui'

export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <g fill="var(--accent)">
        <rect x="5" y="5" width="6" height="16" rx="1" />
        <rect x="12.5" y="2" width="6" height="19" rx="1" />
        <rect x="21" y="4" width="6" height="17" rx="1" transform="rotate(12 24 21)" />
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
        ? <img src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(url)} />
        : <Icon aria-hidden="true" />}
    </span>
  )
}

export function StarButton({ kind, id, starred, size = 18 }: { kind: StarKind; id: string; starred?: string; size?: number }) {
  const on = useUi((s) => s.stars[id]) ?? !!starred
  return (
    <button
      className={`icon-btn star ${on ? 'on' : ''}`} aria-pressed={on}
      aria-label={on ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen'}
      onClick={async (e) => {
        e.stopPropagation()
        await setStar(kind, id, !on)
        void queryClient.invalidateQueries({ queryKey: ['starred'] })
      }}
    >
      <Heart size={size} fill={on ? 'currentColor' : 'none'} />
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
      className={`play-btn ${playing ? 'playing' : ''} ${className}`} aria-label={playing ? 'Pause' : 'Abspielen'}
      onClick={async (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (active) return player.toggle()
        try { player.play(await load(), 0, source) } catch (err) { toastError(err) }
      }}
    >
      {playing ? <Pause size={size} fill="currentColor" /> : <Play size={size} fill="currentColor" className="nudge" />}
    </button>
  )
}

export function Card({ to, title, sub, coverId, round, play }: {
  to: string; title: string; sub?: string; coverId?: string; round?: boolean; play?: () => Promise<Song[]>
}) {
  return (
    <div className="card">
      <div className="card-art">
        <Cover id={coverId} round={round} />
        {play && <PlayButton source={to} load={play} />}
      </div>
      <Link to={to} className="card-title">{title}</Link>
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
  <Card to={`/artist/${artist.id}`} title={artist.name} sub="Künstler" coverId={artist.coverArt} round />
)

export const Shelf = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="section"><h2>{title}</h2><div className="shelf">{children}</div></section>
)
export const Grid = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section className="section">{title && <h2>{title}</h2>}<div className="grid">{children}</div></section>
)

export const Loading = () => <div className="loading" role="status" aria-label="Lädt"><i /><i /><i /></div>
export function ErrorNote({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="note" role="alert">
      <p>{error instanceof Error ? error.message : 'Das hat nicht geklappt'}</p>
      {retry && <button className="pill" onClick={retry}>Noch einmal versuchen</button>}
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
