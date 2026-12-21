import { Check, Play } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { Cover, ErrorNote, Loading } from '../components/bits'
import { RequestButton } from '../components/RequestButton'
import { fmtTime, fmtTotal, songCount, type DiscoverGroup } from '../lib/api'
import { useDiscoverAlbum, useDiscoverArtist } from '../lib/queries'

const KIND: Record<DiscoverGroup['kind'], string> = { album: 'Album', ep: 'EP', single: 'Single', live: 'Live', compilation: 'Sammlung', other: 'Sonstiges' }
const FILTER = [
  { id: 'album', label: 'Alben', kinds: ['album'] }, { id: 'ep', label: 'EPs', kinds: ['ep'] }, { id: 'single', label: 'Singles', kinds: ['single'] },
  { id: 'live', label: 'Live', kinds: ['live'] }, { id: 'rest', label: 'Mehr', kinds: ['compilation', 'other'] },
] as const

const Source = ({ path }: { path: string }) => (
  <p className="rights">Daten von <a href={`https://musicbrainz.org/${path}`} target="_blank" rel="noreferrer">MusicBrainz</a>, Cover aus dem Cover Art Archive</p>
)
const state = (g: DiscoverGroup) => (g.libraryId ? 'In deiner Bibliothek' : g.requested ? 'Angefragt' : g.inLidarr ? 'In Lidarr' : null)

/** Ein Künstler mit allem, was er veröffentlicht hat, auch wenn nichts davon auf dem Server liegt. */
export function DiscoverArtistPage() {
  const { id = '' } = useParams()
  const picture = (useLocation().state as { cover?: string } | null)?.cover
  const { data: a, isPending, error, refetch } = useDiscoverArtist(id)
  const [chosen, setChosen] = useState<string>()
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (isPending) return <Loading as="hero" />
  const filters = FILTER.map((f) => ({ ...f, groups: a.groups.filter((g) => (f.kinds as readonly string[]).includes(g.kind)) })).filter((f) => f.groups.length)
  const active = filters.find((f) => f.id === chosen) ?? filters[0]
  const years = a.from && `${a.type === 'Person' ? 'geboren' : 'seit'} ${a.from.slice(0, 4)}${a.to ? `, bis ${a.to.slice(0, 4)}` : ''}`
  const own = a.groups.filter((g) => g.libraryId).length
  return (
    <div className="page">
      <header className="hero artist-hero">
        <Cover src={picture ?? a.groups.find((g) => g.kind === 'album')?.cover} round />
        <div><span className="kind">Künstler</span><h1 className={a.name.length > 18 ? 'mid' : ''}>{a.name}</h1>
          <p>{[a.note, a.country, years].filter(Boolean).join(' · ')}{own > 0 && <><br />{own} davon in deiner Bibliothek</>}</p></div>
      </header>
      <div className="actions"><RequestButton kind="artist" id={a.id} title={a.name} requested={a.requested} label="Alle Alben anfragen" /></div>
      {!active ? <p className="muted">Zu diesem Künstler sind keine Veröffentlichungen bekannt.</p> : (
        <section className="section">
          <div className="chips discover-chips">
            {filters.map((f) => <button key={f.id} className="chip" aria-pressed={f === active} onClick={() => setChosen(f.id)}>{f.label} {f.groups.length}</button>)}
          </div>
          <div className="grid" key={active.id}>
            {active.groups.map((g) => {
              const s = state(g)
              return (
                <div className="card" key={g.id}>
                  <div className="card-art"><Cover src={g.cover} />{s && <span className={`have ${g.libraryId ? 'own' : ''}`}><Check size={13} />{g.libraryId ? 'Da' : s}</span>}</div>
                  <Link className="card-title" to={`/entdecken/album/${g.id}`}>{g.title}</Link>
                  <p className="card-sub">{[g.year, active.id === 'rest' && KIND[g.kind]].filter(Boolean).join(' · ') || 'Jahr unbekannt'}</p>
                </div>
              )
            })}
          </div>
          {a.more && <p className="muted">Hier stehen die ersten {a.groups.length}. Weitere findest du über die Suche.</p>}
        </section>
      )}
      <Source path={`artist/${a.id}`} />
    </div>
  )
}

/** Ein Album mit Titelliste, bevor man es anfragt. */
export function DiscoverAlbumPage() {
  const { id = '' } = useParams()
  const { data: a, isPending, error, refetch } = useDiscoverAlbum(id)
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (isPending) return <Loading as="hero" />
  const tracks = a.discs.flatMap((d) => d.tracks)
  const seconds = tracks.reduce((n, t) => n + (t.seconds ?? 0), 0)
  return (
    <div className="page">
      <header className="hero">
        <Cover src={a.cover} />
        <div><span className="kind">{KIND[a.kind]}</span><h1 className={a.title.length > 34 ? 'long' : a.title.length > 18 ? 'mid' : ''}>{a.title}</h1>
          <p>{a.artistId ? <Link to={`/entdecken/kuenstler/${a.artistId}`}>{a.artist}</Link> : <b>{a.artist}</b>}
            {a.year ? ` · ${a.year}` : ''}{tracks.length > 0 && ` · ${songCount(tracks.length)}`}{seconds > 0 && `, ${fmtTotal(seconds)}`}{a.label && ` · ${a.label}`}</p></div>
      </header>
      <div className="actions">
        {a.libraryId ? <Link className="pill accent" to={`/album/${a.libraryId}`}><Play size={16} fill="currentColor" />In deiner Bibliothek öffnen</Link>
          : <RequestButton kind="album" id={a.id} title={a.title} requested={a.requested} inLidarr={a.inLidarr} label="Album anfragen" accent />}
      </div>
      {!tracks.length && <p className="muted">Zu diesem Album ist noch keine Titelliste bekannt.</p>}
      {a.discs.map((d, i) => (
        <section className="section" key={i}>
          {a.discs.length > 1 && <h2>{d.title ?? `CD ${i + 1}`}</h2>}
          <ol className="preview-tracks">
            {d.tracks.map((t, n) => (
              <li key={n}><span>{t.number}</span><div className="text"><b>{t.title}</b>{t.artist && <small>{t.artist}</small>}</div><time>{t.seconds ? fmtTime(t.seconds) : ''}</time></li>
            ))}
          </ol>
        </section>
      ))}
      <Source path={`release-group/${a.id}`} />
    </div>
  )
}
