import { useMutation } from '@tanstack/react-query'
import { Disc3, Shuffle } from 'lucide-react'
import type { CSSProperties } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { AlbumCard, ArtistCard, Cover, ErrorNote, Loading, PlayButton, Shelf, StarButton } from '../components/bits'
import { CoverButton } from '../components/CoverPicker'
import { TrackList } from '../components/TrackList'
import { albumCount, api, coverUrl, songCount } from '../lib/api'
import { useCoverColor } from '../lib/color'
import { player } from '../lib/player'
import { fetchAlbum, useArtist, useArtistInfo, useMe, useTopSongs } from '../lib/queries'
import { toastError } from '../lib/ui'
import { tr } from '../lib/i18n'

/** Navidrome liefert die Biografie als HTML von Last.fm. Hier bleibt nur der Text. */
const plain = (html = '') =>
  (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').replace(/\s*Read more on Last\.fm.*$/s, '').trim()

export function ArtistPage() {
  const { id = '' } = useParams()
  const { data: artist, isPending, error, refetch } = useArtist(id)
  const top = useTopSongs(artist?.name).data ?? []
  const info = useArtistInfo(id).data
  const color = useCoverColor(coverUrl(artist?.coverArt, 96))
  const lidarr = !!useMe().data?.lidarr
  const navigate = useNavigate()
  const find = useMutation({
    mutationFn: (name: string) => api.get<{ id: string }>(`/api/discover/find?artist=${encodeURIComponent(name)}`),
    onSuccess: (r) => navigate(`/entdecken/kuenstler/${r.id}`, { state: { cover: coverUrl(artist?.coverArt, 640), from: artist && { id: artist.id, name: artist.name } } }), onError: toastError,
  })
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (isPending) return <Loading as="hero" />
  // Nach dem Zusammenlegen führt die alte Adresse zum neuen Eintrag.
  if (artist.id !== id) return <Navigate to={`/artist/${artist.id}`} replace />
  const source = `/artist/${id}`
  const albums = [...(artist.album ?? [])].sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
  const on = artist.appearsOn ?? []
  // Producer zuerst, dann Songwriter. Jeder Song steht nur einmal da.
  const credited = artist.credited ?? []
  const made = credited.filter((c) => c.roles.some((r) => r === 'producer' || r === 'remixer')).map((c) => c.song)
  const written = credited.filter((c) => !made.includes(c.song) && c.roles.some((r) => ['writer', 'composer', 'lyricist'].includes(r))).map((c) => c.song)
  const helped = credited.map((c) => c.song).filter((s) => !made.includes(s) && !written.includes(s))
  const behind = !albums.length && !on.length && credited.length > 0
  const bio = plain(info?.biography)
  const similar = (info?.similarArtist ?? []).filter((a) => a.id)
  const all = async () => behind ? credited.map((c) => c.song) : (await Promise.all((albums.length ? albums : on).slice(0, 30).map((a) => fetchAlbum(a.id)))).flatMap((a) => a.song ?? [])
  return (
    <div className="page tinted" style={{ '--tint': color } as CSSProperties}>
      <header className="hero artist-hero">
        <Cover id={artist.coverArt} size={640} round />
        <div><span className="kind">{behind ? (made.length ? tr('Producer') : written.length ? tr('Songwriter') : tr('Mitwirkend')) : tr('Künstler')}</span><h1 className={artist.name.length > 18 ? 'mid' : ''}>{artist.name}</h1>
          <p>{behind ? tr('An {0} in deiner Bibliothek beteiligt', songCount(credited.length)) : albums.length || !on.length ? tr('{0} in deiner Bibliothek', albumCount(albums.length)) : tr('Dabei auf {0}', albumCount(on.length))}{!!artist.aliases?.length && <><br />{tr('Auch als {0}', artist.aliases.join(', '))}</>}</p></div>
      </header>
      <div className="actions">
        <PlayButton source={source} className="lg" size={26} load={() => (top.length ? top : all())} />
        <button className="icon-btn" aria-label={tr('Zufällig abspielen')} onClick={async () => {
          try { player.playShuffled(await all(), source) } catch (err) { toastError(err) }
        }}><Shuffle size={26} /></button>
        <StarButton kind="artist" id={id} starred={artist.starred} size={28} />
        <CoverButton id={artist.id} name={artist.name} coverArt={artist.coverArt} round />
        {lidarr && <button className="pill" disabled={find.isPending} onClick={() => find.mutate(artist.name)}><Disc3 size={16} />{find.isPending ? tr('Suche…') : tr('Was fehlt mir?')}</button>}
      </div>
      {top.length > 0 && <section className="section"><h2>{tr('Beliebt')}</h2><TrackList songs={top.slice(0, 5)} source={source} header={false} /></section>}
      {([[tr('Produziert'), made], [tr('Geschrieben'), written], [tr('Weitere Mitarbeit'), helped]] as const).map(([title, songs]) => songs.length > 0 && (
        <section className="section" key={title}><h2>{title}</h2><TrackList songs={songs} source={`${source}#${title}`} header={false} /></section>
      ))}
      {(albums.length > 0 || (!on.length && !behind)) && <Shelf title={tr('Diskografie')}>{albums.map((a) => <AlbumCard key={a.id} album={a} showYear />)}</Shelf>}
      {on.length > 0 && <Shelf title={tr('Dabei auf')}>{on.map((a) => <AlbumCard key={a.id} album={a} />)}</Shelf>}
      {similar.length > 0 && <Shelf title={tr('Das könnte dir auch gefallen')}>{similar.map((a) => <ArtistCard key={a.id} artist={a} />)}</Shelf>}
      {bio && <section className="section bio"><h2>{tr('Über {0}', artist.name)}</h2><p>{bio}</p></section>}
    </div>
  )
}
