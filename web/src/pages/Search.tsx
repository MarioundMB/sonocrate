import { ChevronRight } from 'lucide-react'
import type { CSSProperties } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AlbumCard, ArtistCard, Cover, ErrorNote, Loading, Shelf } from '../components/bits'
import { SearchField } from '../components/Navigation'
import { RequestButton } from '../components/RequestButton'
import { TrackList } from '../components/TrackList'
import type { LookupItem } from '../lib/api'
import { useDebounced, useDeezerSearch, useGenres, useLibrarySearch, useLidarrSearch, useMe } from '../lib/queries'
import { tr } from '../lib/i18n'

const GENRE_COLORS = ['#a63d17', '#1f6f5c', '#5b3fa0', '#23559e', '#9c2f5d', '#596b1c', '#8a5a0a', '#176a7d']

export function SearchPage() {
  const [params] = useSearchParams()
  const typed = (params.get('q') ?? '').trim()
  const query = useDebounced(typed, 250)
  const { data, error, isPending, refetch } = useLibrarySearch(query)
  const empty = data && !data.song.length && !data.album.length && !data.artist.length
  return (
    <div className="page search">
      <div className="mobile-only search-top"><h1>{tr('Suche')}</h1><SearchField /></div>
      {!typed ? <Genres /> : error ? <ErrorNote error={error} retry={() => refetch()} /> : isPending ? <Loading /> : (
        <>
          {empty && <p className="muted">{tr('Zu „{0}“ gibt es noch nichts in deiner Bibliothek.', query)}</p>}
          {data.song.length > 0 && <section className="section"><h2>{tr('Songs')}</h2><TrackList songs={data.song} source="/suche" header={false} /></section>}
          {data.artist.length > 0 && <Shelf title={tr('Künstler|mehrere')}>{data.artist.map((a) => <ArtistCard key={a.id} artist={a} />)}</Shelf>}
          {data.album.length > 0 && <Shelf title={tr('Alben')}>{data.album.map((a) => <AlbumCard key={a.id} album={a} />)}</Shelf>}
        </>
      )}
      {typed && <LidarrResults typed={typed} />}
    </div>
  )
}

function Genres() {
  const { data, isPending } = useGenres()
  if (isPending) return <Loading />
  return (
    <section className="section">
      <h2>{tr('Genres in deiner Bibliothek')}</h2>
      <div className="genres">
        {(data ?? []).slice(0, 40).map((g, i) => (
          <Link key={g.value} to={`/genre/${encodeURIComponent(g.value)}`} style={{ '--tint': GENRE_COLORS[i % GENRE_COLORS.length] } as CSSProperties}>{g.value}</Link>
        ))}
      </div>
    </section>
  )
}

const plain = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim()
const sameKey = (x: LookupItem) => `${x.kind}|${plain(x.artist)}|${plain(x.title)}`

/** Suche in Lidarr. Startet später als die eigene, weil sie über das Internet geht und oft langsam ist. */
function LidarrResults({ typed }: { typed: string }) {
  const enabled = !!useMe().data?.lidarr
  const term = useDebounced(typed, 800)
  const { data, isFetching, error, refetch } = useLidarrSearch(term, enabled)
  const deezer = useDeezerSearch(term, enabled).data
  if (!enabled || typed.length < 2) return null
  const known = new Set(data?.map(sameKey))
  const more = term === typed && !isFetching ? (deezer ?? []).filter((x) => !known.has(sameKey(x))) : []
  // Künstler zuerst, sonst in der Reihenfolge der Dienste
  const all = term === typed && !isFetching ? [...(data ?? []), ...more].sort((a, b) => Number(b.kind === 'artist') - Number(a.kind === 'artist')) : []
  return (
    <section className="section lidarr">
      <h2>{tr('Fehlt dir etwas?')}</h2>
      <p className="muted">{tr('Tippe auf einen Treffer, um dir alles anzusehen. Angefragtes landet später in der Bibliothek.')}</p>
      {isFetching || term !== typed ? <Loading />
        : error ? <ErrorNote error={error} retry={() => refetch()} />
        : !data?.length && !more.length ? <p className="muted">{tr('Dazu findet sich nichts.')}</p> : null}
      {all.length > 0 && <div className="request-grid">{all.map((item) => <LookupRow key={item.kind + item.foreignId + item.title} item={item} />)}</div>}
      {more.length > 0 && <p className="rights">{tr('Treffer von MusicBrainz und Deezer')}</p>}
    </section>
  )
}

function LookupRow({ item }: { item: LookupItem }) {
  const artist = item.kind === 'artist'
  const sub = artist ? tr('Künstler') : [item.artist, item.from ? tr('aus „{0}“', item.from) : item.albumType, item.year].filter(Boolean).join(' · ')
  return (
    <div className="request-row">
      <Link className="look" to={`/entdecken/${artist ? 'kuenstler' : 'album'}/${item.foreignId}`} state={{ cover: item.cover }}>
        <Cover src={item.cover} round={artist} />
        <span className="text"><b>{item.title}</b><small>{sub}</small></span>
      </Link>
      {artist && !item.requested && !item.inLidarr ? <ChevronRight size={20} aria-hidden="true" />
        : <RequestButton kind={item.kind} id={item.foreignId} title={item.title} requested={item.requested} inLidarr={item.inLidarr} />}
    </div>
  )
}
