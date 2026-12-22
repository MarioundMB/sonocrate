import { ArrowDownToLine, ArrowLeftRight, ChevronLeft, ChevronRight, Heart, House, Import, Inbox, Library, LogOut, Search, Server, SlidersHorizontal, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { songCount, api } from '../lib/api'
import { useOffline } from '../lib/net'
import { useDownloads } from '../lib/offline'
import { usePlayer } from '../lib/player'
import { useAlbums, useArtists, useMe, usePlaylists, useRequests } from '../lib/queries'
import { disconnect, isApp, isDirectRoute } from '../lib/server'
import { endSession } from '../lib/session'
import { Cover, Logo, useOpen } from './bits'
import { tr } from '../lib/i18n'

const usePending = () => {
  const me = useMe().data
  const items = useRequests(!!me?.lidarr && me.isAdmin).data?.items ?? []
  // Die Liste kann von der Anfragen-Seite im Speicher liegen. Die Zahl ist trotzdem nur für Admins.
  return me?.isAdmin ? items.filter((r) => r.status === 'pending').length : 0
}

export function SearchField({ autoFocus }: { autoFocus?: boolean }) {
  const [params] = useSearchParams()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const inSearch = pathname === '/suche'
  const query = inSearch ? (params.get('q') ?? '') : ''
  const [text, setText] = useState(query)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => setText(query), [query])
  const update = (v: string) => {
    setText(v)
    navigate(v ? `/suche?q=${encodeURIComponent(v)}` : '/suche', { replace: inSearch })
  }
  return (
    <div className="search-field">
      <Search size={22} aria-hidden="true" />
      <input
        ref={input} type="text" inputMode="search" enterKeyHint="search" value={text} autoFocus={autoFocus} aria-label={tr('Suchen')}
        placeholder={tr('Was möchtest du hören?')} onFocus={() => !inSearch && navigate('/suche')} onChange={(e) => update(e.target.value)}
      />
      {text && <button className="icon-btn" aria-label={tr('Suche leeren')} onClick={() => { update(''); input.current?.focus() }}><X size={20} /></button>}
    </div>
  )
}

export function TopBar() {
  const navigate = useNavigate()
  const me = useMe().data
  const pending = usePending()
  return (
    <header className="topbar">
      <Link to="/" className="brand"><Logo /><span>Sonocrate</span></Link>
      <div className="topbar-mid">
        <button className="icon-btn" aria-label={tr('Zurück')} onClick={() => navigate(-1)}><ChevronLeft /></button>
        <button className="icon-btn" aria-label={tr('Vor')} onClick={() => navigate(1)}><ChevronRight /></button>
        <NavLink to="/" end className="home-btn" aria-label={tr('Start')}><House size={24} /></NavLink>
        <SearchField />
      </div>
      <div className="topbar-end">
        {me?.lidarr && <NavLink to="/anfragen" className="pill"><Inbox size={16} />{tr('Anfragen')}{pending > 0 && <i key={pending} className="badge">{pending}</i>}</NavLink>}
        <AccountMenu />
      </div>
    </header>
  )
}

export function AccountMenu() {
  const me = useMe().data
  const offline = useOffline()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    addEventListener('pointerdown', close)
    addEventListener('keydown', close)
    return () => { removeEventListener('pointerdown', close); removeEventListener('keydown', close) }
  }, [open])
  if (!me) return null
  return (
    <div className="account" ref={ref}>
      <button className="avatar" aria-label={tr('Konto')} aria-expanded={open} onClick={() => setOpen(!open)}>{me.username[0]?.toUpperCase()}</button>
      {open && (
        <div className="menu account-menu">
          <p className="menu-title"><b>{me.username}</b>{me.isAdmin ? tr('Admin') : tr('Hörer')}{isApp && ` · ${offline ? 'offline' : isDirectRoute() ? tr('direkt im Heimnetz') : tr('über das Internet')}`}</p>
          <Link to="/einstellungen" onClick={() => setOpen(false)}><SlidersHorizontal size={18} />{tr('Einstellungen und EQ')}</Link>
          <Link to="/downloads" onClick={() => setOpen(false)}><ArrowDownToLine size={18} />{tr('Downloads und Offline')}</Link>
          {me.source === 'eigen' && <Link to="/uebertragen" onClick={() => setOpen(false)}><Import size={18} />{tr('Playlists übertragen')}</Link>}
          {me.isAdmin && <Link to="/server" onClick={() => setOpen(false)}><Server size={18} />{me.source === 'eigen' ? tr('Server und Nutzer') : tr('Server')}</Link>}
          {isApp && <button onClick={disconnect}><ArrowLeftRight size={18} />{tr('Server wechseln')}</button>}
          <button onClick={async () => {
            await api.post('/api/logout').catch(() => {})
            endSession()
          }}><LogOut size={18} />{tr('Abmelden')}</button>
        </div>
      )}
    </div>
  )
}

type Filter = 'playlists' | 'alben' | 'künstler'
const LABEL: Record<Filter, string> = { playlists: tr('Playlists'), alben: tr('Alben'), künstler: tr('Künstler|mehrere') }

export function LibraryList() {
  const [filter, setFilter] = useState<Filter>('playlists')
  const playlists = usePlaylists().data ?? []
  const albums = useAlbums('alphabeticalByName', 500).data ?? []
  const artists = useArtists().data ?? []
  const source = usePlayer((s) => s.source)
  const saved = useDownloads((s) => s.have.size)
  const open = useOpen()
  const rows = {
    playlists: playlists.map((p) => ({ to: `/playlist/${p.id}`, title: p.name, sub: tr('Playlist · {0}', p.owner), cover: p.coverArt })),
    alben: albums.map((a) => ({ to: `/album/${a.id}`, title: a.name, sub: tr('Album · {0}', a.artist), cover: a.coverArt })),
    künstler: artists.map((a) => ({ to: `/artist/${a.id}`, title: a.name, sub: tr('Künstler'), cover: a.coverArt })),
  }[filter]
  return (
    <>
      <div className="chips">
        {(Object.keys(LABEL) as Filter[]).map((f) => (
          <button key={f} className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>{LABEL[f]}</button>
        ))}
      </div>
      <nav key={filter} className="lib-list" aria-label={tr('Bibliothek')}>
        {filter === 'playlists' && (
          <NavLink to="/lieblingssongs" className="lib-row">
            <span className="cover liked"><Heart fill="currentColor" /></span>
            <span><b className={source === '/lieblingssongs' ? 'hot' : ''}>{tr('Lieblingssongs')}</b><small>{tr('Playlist')}</small></span>
          </NavLink>
        )}
        {filter === 'playlists' && saved > 0 && (
          <NavLink to="/downloads" className="lib-row">
            <span className="cover saved-tile"><ArrowDownToLine /></span>
            <span><b>{tr('Downloads')}</b><small>{tr('{0} auf diesem Gerät', songCount(saved))}</small></span>
          </NavLink>
        )}
        {rows.map((r) => (
          <NavLink key={r.to} to={r.to} className="lib-row" onClick={(e) => open(e, r.to, r.cover)}>
            <Cover id={r.cover} size={96} round={filter === 'künstler'} />
            <span><b className={source === r.to ? 'hot' : ''}>{r.title}</b><small>{r.sub}</small></span>
          </NavLink>
        ))}
      </nav>
    </>
  )
}

export const Sidebar = () => (
  <aside className="sidebar">
    <h2><Library size={22} />{tr('Deine Bibliothek')}</h2>
    <LibraryList />
  </aside>
)

export function MobileNav() {
  const me = useMe().data
  const pending = usePending()
  return (
    <nav className="mobile-nav" aria-label={tr('Hauptmenü')}>
      <NavLink to="/" end><House />{tr('Start')}</NavLink>
      <NavLink to="/suche"><Search />{tr('Suche')}</NavLink>
      <NavLink to="/bibliothek"><Library />{tr('Bibliothek')}</NavLink>
      {me?.lidarr && <NavLink to="/anfragen"><Inbox />{tr('Anfragen')}{pending > 0 && <i key={pending} className="badge">{pending}</i>}</NavLink>}
    </nav>
  )
}
