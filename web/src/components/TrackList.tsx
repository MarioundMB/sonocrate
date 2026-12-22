import { CircleArrowDown, Clock3, Heart, ListEnd, MoreHorizontal, Pause, Play } from 'lucide-react'
import { Link } from 'react-router-dom'
import { fmtTime, type Song } from '../lib/api'
import { useOffline } from '../lib/net'
import { useDownloads } from '../lib/offline'
import { player, usePlayer } from '../lib/player'
import { queryClient } from '../lib/queries'
import { openMenu, setStar, toast, useUi } from '../lib/ui'
import { Cover, StarButton } from './bits'
import { SwipeRow } from './SwipeRow'
import { tr } from '../lib/i18n'

const touch = () => matchMedia('(hover: none)').matches

async function like(song: Song) {
  const on = !(useUi.getState().stars[song.id] ?? !!song.starred)
  toast(on ? tr('Zu Lieblingssongs hinzugefügt') : tr('Aus Lieblingssongs entfernt'))
  await setStar('song', song.id, on)
  void queryClient.invalidateQueries({ queryKey: ['starred'] })
}

/** Songtabelle. `source` ist der Pfad der Seite und markiert, woraus gerade gespielt wird. */
export function TrackList({ songs, source, album, header = true, playlistId }: {
  songs: Song[]; source: string; album?: boolean; header?: boolean; playlistId?: string
}) {
  const currentId = usePlayer((s) => s.queue[s.index]?.song.id)
  const playing = usePlayer((s) => s.playing)
  const have = useDownloads((s) => s.have)
  const offline = useOffline()
  const discs = album && new Set(songs.map((s) => s.discNumber ?? 1)).size > 1

  return (
    <div className={`tracks ${album ? 'is-album' : ''}`} role="table">
      {header && (
        <div className="track head" role="row">
          <span role="columnheader">#</span><span role="columnheader">{tr('Titel')}</span>
          {!album && <span role="columnheader" className="col-album">{tr('Album')}</span>}
          <span /><span role="columnheader" aria-label={tr('Dauer')}><Clock3 size={16} /></span><span />
        </div>
      )}
      {songs.map((song, i) => {
        const active = song.id === currentId
        const start = () => (active ? player.toggle() : player.play(songs, i, source))
        const newDisc = discs && song.discNumber !== songs[i - 1]?.discNumber
        return (
          <div key={`${song.id}-${i}`} role="rowgroup">
            {newDisc && <p className="disc-no">{tr('CD {0}', song.discNumber ?? 1)}</p>}
            <SwipeRow
              right={{ icon: <ListEnd size={22} />, run: () => player.enqueue([song]) }}
              left={{ icon: <Heart size={22} fill="currentColor" />, run: () => void like(song) }}
            ><div
              className={`track ${active ? 'active' : ''} ${offline && !have.has(song.id) ? 'away' : ''}`} role="row"
              onDoubleClick={() => player.play(songs, i, source)} onClick={() => touch() && start()}
              onContextMenu={(e) => openMenu(e, [song], playlistId ? { id: playlistId, index: song.index ?? i } : undefined)}
            >
              <span className="num" role="cell">
                <span>{active && playing ? <span className="bars" aria-hidden="true"><i /><i /><i /></span> : album ? song.track : i + 1}</span>
                <button
                  aria-label={`${song.title} ${active && playing ? tr('pausieren') : tr('abspielen')}`}
                  onClick={(e) => { e.stopPropagation(); start() }} onDoubleClick={(e) => e.stopPropagation()}
                >
                  {active && playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
                </button>
              </span>
              <span className="title" role="cell">
                {!album && <Cover id={song.coverArt} size={96} />}
                <span>
                  <b>{song.title}</b>
                  <span className="by">{have.has(song.id) && <CircleArrowDown className="saved" size={14} aria-label={tr('Heruntergeladen')} />}<ArtistLink song={song} /></span>
                </span>
              </span>
              {!album && <span className="col-album" role="cell"><Link to={`/album/${song.albumId}`}>{song.album}</Link></span>}
              <span role="cell"><StarButton kind="song" id={song.id} starred={song.starred} /></span>
              <span className="time" role="cell">{fmtTime(song.duration)}</span>
              <button className="icon-btn" aria-label={tr('Mehr zu {0}', song.title)} onClick={(e) => openMenu(e, [song], playlistId ? { id: playlistId, index: song.index ?? i } : undefined)}>
                <MoreHorizontal size={20} />
              </button>
            </div></SwipeRow>
          </div>
        )
      })}
    </div>
  )
}

/** Bei mehreren Künstlern öffnet sich eine Auswahl, sonst gleich die Seite. */
export const ArtistLink = ({ song }: { song: Song }) =>
  song.artists && song.artists.length > 1
    ? <button className="artist" aria-haspopup="dialog" aria-label={tr('Künstler auswählen: {0}', song.artist)} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); useUi.setState({ people: song }) }}>{song.artist}</button>
    // Ist die Seite dahinter schon offen, ändert sich die Adresse nicht. Der Player muss trotzdem zugehen.
    : song.artistId
    ? <Link className="artist" to={`/artist/${song.artistId}`} onClick={(e) => { e.stopPropagation(); useUi.setState({ fullscreen: false }) }}>{song.artist}</Link>
    : <span className="artist">{song.artist}</span>
