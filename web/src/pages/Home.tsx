import { Heart } from 'lucide-react'
import { Link } from 'react-router-dom'
import { AlbumCard, Cover, Empty, ErrorNote, Loading, PlayButton, Shelf, useOpen } from '../components/bits'
import { AccountButton } from '../components/Navigation'
import { nd, type Album, type Playlist, type Song } from '../lib/api'
import { fetchAlbum, useAlbums, useMe, usePlaylists, useStarred } from '../lib/queries'
import { tr } from '../lib/i18n'

const greeting = () => {
  const h = new Date().getHours()
  return h < 5 ? tr('Gute Nacht') : h < 11 ? tr('Guten Morgen') : h < 18 ? tr('Guten Tag') : tr('Guten Abend')
}

export function HomePage() {
  const recent = useAlbums('recent')
  const newest = useAlbums('newest')
  const frequent = useAlbums('frequent')
  const random = useAlbums('random')
  const playlists = usePlaylists().data ?? []
  const starred = useStarred().data?.song ?? []

  if (newest.isPending) return <Loading as="cards" />
  if (newest.isError) return <ErrorNote error={newest.error} retry={() => newest.refetch()} />

  const tiles = [
    ...playlists.slice(0, 3).map((p) => ({
      to: `/playlist/${p.id}`, title: p.name, cover: p.coverArt,
      load: async () => (await nd<{ playlist: Playlist }>('getPlaylist', { id: p.id })).playlist.entry ?? [],
    })),
    ...(recent.data ?? []).map((a) => ({
      to: `/album/${a.id}`, title: a.name, cover: a.coverArt, load: async () => (await fetchAlbum(a.id)).song ?? [],
    })),
  ].slice(0, 7)
  const shelf = (title: string, albums?: Album[]) =>
    !!albums?.length && <Shelf title={title}>{albums.map((a) => <AlbumCard key={a.id} album={a} />)}</Shelf>

  return (
    <div className="page home">
      <header className="home-head"><h1>{greeting()}</h1><span className="mobile-only"><AccountButton /></span></header>
      {newest.data.length === 0
        ? <NoMusic />
        : (
          <div className="tiles">
            <Tile to="/lieblingssongs" title={tr('Lieblingssongs')} load={() => starred} liked />
            {tiles.map((t) => <Tile key={t.to} {...t} />)}
          </div>
        )}
      {shelf(tr('Zuletzt gehört'), recent.data)}
      {shelf(tr('Neu in Sonocrate'), newest.data)}
      {shelf(tr('Das hörst du oft'), frequent.data)}
      {shelf(tr('Mal wieder reinhören'), random.data)}
    </div>
  )
}

function NoMusic() {
  const me = useMe().data
  return (
    <Empty title={tr('Noch keine Musik')}>
      <p>{me?.source === 'navidrome' ? tr('Navidrome hat noch keine Alben gefunden. Prüfe dort den Musikordner und den Scan.')
        : me?.isAdmin ? tr('Wähle auf der Server-Seite aus, wo deine Musik liegt. Dort siehst du auch, wie weit das Einlesen ist.') : tr('Der Server hat noch keine Musik eingelesen.')}</p>
      {me?.isAdmin && me.source === 'eigen' && <Link className="pill solid" to="/server">{tr('Musikordner wählen')}</Link>}
    </Empty>
  )
}

function Tile({ to, title, cover, load, liked }: { to: string; title: string; cover?: string; liked?: boolean; load: () => Song[] | Promise<Song[]> }) {
  const open = useOpen()
  return (
    <div className="tile">
      {liked ? <span className="cover liked"><Heart fill="currentColor" /></span> : <Cover id={cover} size={96} />}
      <Link to={to} onClick={(e) => open(e, to, cover)}>{title}</Link>
      <PlayButton source={to} load={load} size={18} />
    </div>
  )
}
