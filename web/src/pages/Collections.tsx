import { Heart, MoreHorizontal, Shuffle, Trash2 } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlbumCard, Empty, ErrorNote, Grid, Loading, PlayButton, Record, Shelf, StarButton } from '../components/bits'
import { CoverButton } from '../components/CoverPicker'
import { DownloadButton } from '../components/DownloadButton'
import { PlaylistCoverButton } from '../components/PlaylistCover'
import { StickyHead } from '../components/StickyHead'
import { TrackList } from '../components/TrackList'
import { coverUrl, fmtTotal, ndWrite, songCount, type Song } from '../lib/api'
import { useCoverColor } from '../lib/color'
import { player, usePlayer } from '../lib/player'
import { queryClient, useAlbum, useAlbums, useArtist, useMe, usePlaylist, useStarred, useTransfers } from '../lib/queries'
import { openMenu, toast, toastError, useUi } from '../lib/ui'
import { tr } from '../lib/i18n'

const total = (songs: Song[]) => songs.reduce((n, s) => n + s.duration, 0)

function Hero({ kind, title, art, color, children }: { kind: string; title: string; art: ReactNode; color: string; children: ReactNode }) {
  const size = title.length > 34 ? 'long' : title.length > 18 ? 'mid' : ''
  return (
    <header className="hero" style={{ '--tint': color } as CSSProperties}>
      {art}
      <div><span className="kind">{kind}</span><h1 className={size}>{title}</h1><p>{children}</p></div>
    </header>
  )
}

/** Die Platte rutscht aus der Hülle, sobald genau diese Seite läuft. */
function Art({ id, source }: { id?: string; source: string }) {
  const on = usePlayer((s) => s.playing && s.source === source)
  return <Record id={id} on={on} />
}

function Actions({ songs, source, children }: { songs: Song[]; source: string; children?: ReactNode }) {
  return (
    <div className="actions">
      <PlayButton source={source} load={() => songs} className="lg" size={26} />
      <button className="icon-btn" aria-label={tr('Zufällig abspielen')} onClick={() => player.playShuffled(songs, source)}><Shuffle size={26} /></button>
      {children}
      <button className="icon-btn" aria-label={tr('Mehr')} onClick={(e) => openMenu(e, songs)}><MoreHorizontal size={26} /></button>
    </div>
  )
}

export function AlbumPage() {
  const { id = '' } = useParams()
  const { data: album, isPending, error, refetch } = useAlbum(id)
  const more = (useArtist(album?.artistId ?? '').data?.album ?? []).filter((a) => a.id !== id)
  const color = useCoverColor(coverUrl(album?.coverArt, 96))
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (isPending) return <Loading as="hero" />
  const songs = album.song ?? []
  const source = `/album/${id}`
  return (
    <div className="page tinted" style={{ '--tint': color } as CSSProperties}>
      <StickyHead title={album.name}><PlayButton source={source} load={() => songs} size={20} /></StickyHead>
      <Hero kind={tr('Album')} title={album.name} color={color} art={<Art id={album.coverArt} source={source} />}>
        {album.artistId ? <Link to={`/artist/${album.artistId}`}>{album.artist}</Link> : <b>{album.artist}</b>}
        {album.year ? ` · ${album.year}` : ''} · {songCount(songs.length)}, {fmtTotal(total(songs))}
      </Hero>
      <Actions songs={songs} source={source}><StarButton kind="album" id={id} starred={album.starred} size={28} />
        <DownloadButton list={{ key: `album:${id}`, title: album.name, sub: tr('Album · {0}', album.artist), coverArt: album.coverArt, path: source, songs, data: album }} />
        <CoverButton id={id} name={album.name} coverArt={album.coverArt} /></Actions>
      <TrackList songs={songs} source={source} album />
      {!!album.copyright?.length && <div className="rights">{album.copyright.map((c) => <p key={c}>{c}</p>)}</div>}
      {more.length > 0 && <Shelf title={tr('Mehr von {0}', album.artist)}>{more.map((a) => <AlbumCard key={a.id} album={a} showYear />)}</Shelf>}
    </div>
  )
}

export function PlaylistPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const me = useMe().data
  const { data: list, isPending, error, refetch } = usePlaylist(id)
  const transfers = useTransfers(me?.source === 'eigen').data
  const color = useCoverColor(coverUrl(list?.coverArt, 96))
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (isPending) return <Loading as="hero" />
  const songs = list.entry ?? []
  const source = `/playlist/${id}`
  const own = list.owner === me?.username
  const waiting = transfers?.find((t) => t.id === id && t.found < t.total)
  const remove = async () => {
    if (!confirm(tr('Playlist „{0}“ wirklich löschen?', list.name))) return
    try {
      await ndWrite('deletePlaylist', { id })
      await queryClient.invalidateQueries({ queryKey: ['playlists'] })
      toast(tr('Playlist gelöscht'))
      navigate('/', { replace: true })
    } catch (err) { toastError(err) }
  }
  return (
    <div className="page tinted" style={{ '--tint': color } as CSSProperties}>
      <StickyHead title={list.name}><PlayButton source={source} load={() => songs} size={20} /></StickyHead>
      <Hero kind={tr('Playlist')} title={list.name} color={color} art={<Art id={list.coverArt} source={source} />}>
        {list.comment && <span className="comment">{list.comment}</span>}
        <b>{list.owner}</b> · {songCount(songs.length)}, {fmtTotal(total(songs))}
      </Hero>
      <Actions songs={songs} source={source}>
        <DownloadButton list={{ key: `playlist:${id}`, title: list.name, sub: tr('Playlist'), coverArt: list.coverArt, path: source, songs, data: list }} />
        {own && me?.source === 'eigen' && <PlaylistCoverButton list={list} />}
        {own && <button className="icon-btn" aria-label={tr('Playlist löschen')} onClick={remove}><Trash2 size={24} /></button>}
      </Actions>
      {waiting && <Link className="waiting" to={`/uebertragen/${id}`}><b>{tr('{0} {1} noch', songCount(waiting.total - waiting.found), waiting.total - waiting.found === 1 ? tr('fehlt') : tr('fehlen'))}</b><span>{tr('Ansehen')}</span></Link>}
      {songs.length
        ? <TrackList songs={songs} source={source} playlistId={own ? id : undefined} />
        : <Empty title={tr('Hier ist noch Platz')}><p>{tr('Such einen Song und füge ihn über das Menü mit den drei Punkten hinzu.')}</p></Empty>}
    </div>
  )
}

export function LikedPage() {
  const { data, isPending, error, refetch } = useStarred()
  const stars = useUi((s) => s.stars)
  const me = useMe().data
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (isPending) return <Loading as="hero" />
  const songs = data.song.filter((s) => stars[s.id] !== false)
  const color = 'rgb(134 72 20)'
  return (
    <div className="page tinted" style={{ '--tint': color } as CSSProperties}>
      <Hero kind={tr('Playlist')} title={tr('Lieblingssongs')} color={color} art={<span className="cover liked"><Heart fill="currentColor" /></span>}>
        <b>{me?.username}</b> · {songCount(songs.length)}
      </Hero>
      {songs.length
        ? <><Actions songs={songs} source="/lieblingssongs"><DownloadButton list={{ key: 'liked', title: tr('Lieblingssongs'), sub: tr('Playlist'), path: '/lieblingssongs', songs }} /></Actions><TrackList songs={songs} source="/lieblingssongs" /></>
        : <Empty title={tr('Noch keine Lieblingssongs')}><p>{tr('Tippe bei einem Song auf das Herz, dann landet er hier.')}</p></Empty>}
    </div>
  )
}

export function GenrePage() {
  const { name = '' } = useParams()
  const { data, isPending, error, refetch } = useAlbums('byGenre', 200, { genre: name })
  return (
    <div className="page">
      <h1 className="page-title">{name}</h1>
      {error ? <ErrorNote error={error} retry={() => refetch()} /> : isPending ? <Loading as="cards" /> : <Grid>{data.map((a) => <AlbumCard key={a.id} album={a} />)}</Grid>}
    </div>
  )
}
