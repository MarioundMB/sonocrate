import { useMutation } from '@tanstack/react-query'
import { Check, Plus } from 'lucide-react'
import type { CSSProperties } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AlbumCard, ArtistCard, Cover, ErrorNote, Loading, Shelf } from '../components/bits'
import { SearchField } from '../components/Navigation'
import { TrackList } from '../components/TrackList'
import { api, type LookupItem, type MusicRequest } from '../lib/api'
import { queryClient, useDebounced, useGenres, useLibrarySearch, useLidarrSearch, useMe } from '../lib/queries'
import { toast, toastError } from '../lib/ui'

const GENRE_COLORS = ['#a63d17', '#1f6f5c', '#5b3fa0', '#23559e', '#9c2f5d', '#596b1c', '#8a5a0a', '#176a7d']

export function SearchPage() {
  const [params] = useSearchParams()
  const typed = (params.get('q') ?? '').trim()
  const query = useDebounced(typed, 250)
  const { data, error, isPending, refetch } = useLibrarySearch(query)
  const empty = data && !data.song.length && !data.album.length && !data.artist.length
  return (
    <div className="page search">
      <div className="mobile-only search-top"><h1>Suche</h1><SearchField /></div>
      {!typed ? <Genres /> : error ? <ErrorNote error={error} retry={() => refetch()} /> : isPending ? <Loading /> : (
        <>
          {empty && <p className="muted">Zu „{query}“ gibt es noch nichts in deiner Bibliothek.</p>}
          {data.song.length > 0 && <section className="section"><h2>Songs</h2><TrackList songs={data.song} source="/suche" header={false} /></section>}
          {data.artist.length > 0 && <Shelf title="Künstler">{data.artist.map((a) => <ArtistCard key={a.id} artist={a} />)}</Shelf>}
          {data.album.length > 0 && <Shelf title="Alben">{data.album.map((a) => <AlbumCard key={a.id} album={a} />)}</Shelf>}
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
      <h2>Genres in deiner Bibliothek</h2>
      <div className="genres">
        {(data ?? []).slice(0, 40).map((g, i) => (
          <Link key={g.value} to={`/genre/${encodeURIComponent(g.value)}`} style={{ '--tint': GENRE_COLORS[i % GENRE_COLORS.length] } as CSSProperties}>{g.value}</Link>
        ))}
      </div>
    </section>
  )
}

/** Suche in Lidarr. Startet später als die eigene, weil sie über das Internet geht und oft langsam ist. */
function LidarrResults({ typed }: { typed: string }) {
  const enabled = !!useMe().data?.lidarr
  const term = useDebounced(typed, 800)
  const { data, isFetching, error, refetch } = useLidarrSearch(term, enabled)
  if (!enabled || typed.length < 2) return null
  return (
    <section className="section lidarr">
      <h2>Fehlt dir etwas?</h2>
      <p className="muted">Diese Treffer kommen aus Lidarr. Frag sie an, dann landen sie in der Bibliothek.</p>
      {isFetching || term !== typed ? <Loading />
        : error ? <ErrorNote error={error} retry={() => refetch()} />
        : !data?.length ? <p className="muted">Lidarr findet dazu nichts.</p>
        : <div className="request-grid">{data.map((item) => <LookupRow key={item.foreignId} item={item} term={term} />)}</div>}
    </section>
  )
}

function LookupRow({ item, term }: { item: LookupItem; term: string }) {
  const ask = useMutation({
    mutationFn: () => api.post<MusicRequest>('/api/requests', { kind: item.kind, foreignId: item.foreignId }),
    onSuccess: (r) => {
      toast(r.status === 'failed' ? (r.error ?? 'Lidarr hat abgelehnt') : r.status === 'pending' ? 'Angefragt. Ein Admin muss noch freigeben.' : 'An Lidarr geschickt')
      queryClient.setQueryData<LookupItem[]>(['lidarr', term], (old) => old?.map((x) => (x.foreignId === item.foreignId ? { ...x, requested: r.decision } : x)))
      void queryClient.invalidateQueries({ queryKey: ['requests'] })
    },
    onError: toastError,
  })
  const done = item.requested ? 'Angefragt' : item.inLidarr ? 'In Lidarr' : null
  const sub = item.kind === 'artist' ? 'Künstler, alle Alben' : [item.artist, item.albumType, item.year].filter(Boolean).join(' · ')
  return (
    <div className="request-row">
      <Cover src={item.cover} round={item.kind === 'artist'} />
      <span className="text"><b>{item.title}</b><small>{sub}</small></span>
      {done ? <span className="done"><Check size={16} />{done}</span>
        : <button className="pill" disabled={ask.isPending} onClick={() => ask.mutate()} aria-label={`${item.title} anfragen`}><Plus size={16} />{ask.isPending ? 'Moment…' : 'Anfragen'}</button>}
    </div>
  )
}
