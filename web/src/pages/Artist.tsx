import { Shuffle } from 'lucide-react'
import type { CSSProperties } from 'react'
import { useParams } from 'react-router-dom'
import { AlbumCard, ArtistCard, Cover, ErrorNote, Loading, PlayButton, Shelf, StarButton } from '../components/bits'
import { TrackList } from '../components/TrackList'
import { coverUrl } from '../lib/api'
import { useCoverColor } from '../lib/color'
import { player } from '../lib/player'
import { fetchAlbum, useArtist, useArtistInfo, useTopSongs } from '../lib/queries'
import { toastError } from '../lib/ui'

/** Navidrome liefert die Biografie als HTML von Last.fm. Hier bleibt nur der Text. */
const plain = (html = '') =>
  (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').replace(/\s*Read more on Last\.fm.*$/s, '').trim()

export function ArtistPage() {
  const { id = '' } = useParams()
  const { data: artist, isPending, error, refetch } = useArtist(id)
  const top = useTopSongs(artist?.name).data ?? []
  const info = useArtistInfo(id).data
  const color = useCoverColor(coverUrl(artist?.coverArt, 96))
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (isPending) return <Loading as="hero" />
  const source = `/artist/${id}`
  const albums = [...(artist.album ?? [])].sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
  const bio = plain(info?.biography)
  const similar = (info?.similarArtist ?? []).filter((a) => a.id)
  const all = async () => (await Promise.all(albums.slice(0, 30).map((a) => fetchAlbum(a.id)))).flatMap((a) => a.song ?? [])
  return (
    <div className="page tinted" style={{ '--tint': color } as CSSProperties}>
      <header className="hero artist-hero">
        <Cover id={artist.coverArt} size={640} round />
        <div><span className="kind">Künstler</span><h1 className={artist.name.length > 18 ? 'mid' : ''}>{artist.name}</h1>
          <p>{albums.length} {albums.length === 1 ? 'Album' : 'Alben'} in deiner Bibliothek</p></div>
      </header>
      <div className="actions">
        <PlayButton source={source} className="lg" size={26} load={() => (top.length ? top : all())} />
        <button className="icon-btn" aria-label="Zufällig abspielen" onClick={async () => {
          try { player.playShuffled(await all(), source) } catch (err) { toastError(err) }
        }}><Shuffle size={26} /></button>
        <StarButton kind="artist" id={id} starred={artist.starred} size={28} />
      </div>
      {top.length > 0 && <section className="section"><h2>Beliebt</h2><TrackList songs={top.slice(0, 5)} source={source} header={false} /></section>}
      <Shelf title="Diskografie">{albums.map((a) => <AlbumCard key={a.id} album={a} showYear />)}</Shelf>
      {similar.length > 0 && <Shelf title="Das könnte dir auch gefallen">{similar.map((a) => <ArtistCard key={a.id} artist={a} />)}</Shelf>}
      {bio && <section className="section bio"><h2>Über {artist.name}</h2><p>{bio}</p></section>}
    </div>
  )
}
