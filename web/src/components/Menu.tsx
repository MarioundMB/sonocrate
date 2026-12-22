import { ArrowDownToLine, ArrowLeft, ChevronRight, Disc3, ListEnd, ListPlus, ListStart, Plus, Radio, Trash2, User, Users } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ndWrite } from '../lib/api'
import { downloadSongs, removeSongs, useDownloads } from '../lib/offline'
import { player } from '../lib/player'
import { queryClient, useMe, usePlaylists } from '../lib/queries'
import { closeMenu, toast, toastError, useUi, type MenuState } from '../lib/ui'
import { tr } from '../lib/i18n'

export function Menu() {
  const menu = useUi((s) => s.menu)
  return menu && <MenuBody key={`${menu.x}-${menu.y}-${menu.songs[0]?.id}`} menu={menu} />
}

function MenuBody({ menu }: { menu: MenuState }) {
  const ref = useRef<HTMLDivElement>(null)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState<string | null>(null)
  const [pos, setPos] = useState({ left: menu.x, top: menu.y })
  const navigate = useNavigate()
  const { songs, playlist } = menu
  const ids = songs.map((s) => s.id)
  const single = songs.length === 1 ? songs[0] : undefined
  const me = useMe().data
  const have = useDownloads((s) => s.have)
  const all = ids.every((id) => have.has(id))
  /** Einzeln geladen, also auch einzeln zu entfernen */
  const loose = useDownloads((s) => s.lists.some((l) => l.key === 'songs' && l.songs.some((x) => ids.includes(x.id))))
  const own = (usePlaylists().data ?? []).filter((p) => p.owner === me?.username)

  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect()
    setPos({
      left: Math.max(8, Math.min(menu.x > innerWidth - r.width ? menu.x - r.width : menu.x, innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(menu.y, innerHeight - r.height - 8)),
    })
  }, [menu, adding])
  useEffect(() => {
    ref.current?.querySelector('button')?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeMenu()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [adding])

  const run = (fn: () => unknown) => async () => {
    closeMenu()
    try { await fn() } catch (err) { toastError(err) }
  }
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['playlists'] }), queryClient.invalidateQueries({ queryKey: ['playlist'] }),
  ])
  const addTo = (id: string, title: string) => run(async () => {
    await ndWrite('updatePlaylist', { playlistId: id, songIdToAdd: ids })
    await refresh()
    toast(tr('Zu „{0}“ hinzugefügt', title))
  })
  const create = run(async () => {
    const title = name!.trim()
    await ndWrite('createPlaylist', { name: title, songId: ids })
    await refresh()
    toast(tr('Playlist „{0}“ angelegt', title))
  })

  return (
    <div className="menu-layer" onClick={closeMenu} onContextMenu={(e) => { e.preventDefault(); closeMenu() }}>
      <div ref={ref} className="menu" style={pos} onClick={(e) => e.stopPropagation()}>
        {single && <p className="menu-title"><b>{single.title}</b>{single.artist}</p>}
        {adding ? (
          <>
            <button onClick={() => setAdding(false)}><ArrowLeft size={18} />{tr('Zurück')}</button>
            {name === null
              ? <button onClick={() => setName('')}><Plus size={18} />{tr('Neue Playlist')}</button>
              : (
                <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) void create() }}>
                  <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('Name der Playlist')} aria-label={tr('Name der Playlist')} maxLength={100} />
                  <button className="pill solid" disabled={!name.trim()}>{tr('Anlegen')}</button>
                </form>
              )}
            <hr />
            <div className="menu-scroll">{own.map((p) => <button key={p.id} onClick={addTo(p.id, p.name)}>{p.name}</button>)}</div>
          </>
        ) : (
          <>
            <button onClick={() => setAdding(true)}><ListPlus size={18} />{tr('Zu Playlist hinzufügen')}<ChevronRight size={16} className="end" /></button>
            {playlist && (
              <button onClick={run(async () => {
                await ndWrite('updatePlaylist', { playlistId: playlist.id, songIndexToRemove: String(playlist.index) })
                await refresh()
              })}><Trash2 size={18} />{tr('Aus dieser Playlist entfernen')}</button>
            )}
            <button onClick={run(() => player.playNext(songs))}><ListStart size={18} />{tr('Als Nächstes spielen')}</button>
            <button onClick={run(() => player.enqueue(songs))}><ListEnd size={18} />{tr('In die Warteschlange')}</button>
            {!all && <button onClick={run(() => downloadSongs(songs))}><ArrowDownToLine size={18} />{tr('Herunterladen')}</button>}
            {all && loose && <button onClick={run(() => removeSongs(ids))}><Trash2 size={18} />{tr('Vom Gerät entfernen')}</button>}
            {single && <button onClick={run(() => player.radio(single))}><Radio size={18} />{tr('Song-Radio starten')}</button>}
            {single && <hr />}
            {single && (single.artists && single.artists.length > 1
              ? <button onClick={() => { closeMenu(); useUi.setState({ people: single }) }}><User size={18} />{tr('Zu den Künstlern')}</button>
              : single.artistId && <button onClick={run(() => { useUi.setState({ fullscreen: false }); navigate(`/artist/${single.artistId}`) })}><User size={18} />{tr('Zum Künstler')}</button>)}
            {single && me?.source === 'eigen' && <button onClick={() => { closeMenu(); useUi.setState({ credits: single }) }}><Users size={18} />{tr('Mitwirkende')}</button>}
            {single && <button onClick={run(() => { useUi.setState({ fullscreen: false }); navigate(`/album/${single.albumId}`) })}><Disc3 size={18} />{tr('Zum Album')}</button>}
          </>
        )}
      </div>
    </div>
  )
}
