import { WifiOff } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Menu } from './components/Menu'
import { MobileNav, Sidebar, TopBar } from './components/Navigation'
import { NowPlaying } from './components/NowPlaying'
import { SidePanel } from './components/Panel'
import { MiniPlayer, PlayerBar } from './components/PlayerBar'
import { ErrorNote, Logo, Toasts } from './components/bits'
import { session } from './lib/api'
import { activeServer, disconnect, isApp } from './lib/server'
import { pendingInvite } from './lib/invite'
import { useMotionFlag } from './lib/motion'
import { probe, useOffline } from './lib/net'
import { claim } from './lib/offline'
import { change, useSettings } from './lib/settings'
import { DownloadsPage } from './pages/Downloads'
import { useLive } from './lib/live'
import { player } from './lib/player'
import { useMe } from './lib/queries'
import { CreditsDialog, PeoplePicker } from './components/CreditsDialog'
import { DevicePicker, DeviceStrip } from './components/DevicePicker'
import { endSession } from './lib/session'
import { useUi } from './lib/ui'
import { AlbumPage, GenrePage, LikedPage, PlaylistPage } from './pages/Collections'
import { DiscoverAlbumPage, DiscoverArtistPage } from './pages/Discover'
import { ArtistPage } from './pages/Artist'
import { HomePage } from './pages/Home'
import { LibraryPage } from './pages/Library'
import { ConnectPage } from './pages/Connect'
import { InvitePage } from './pages/Invite'
import { LoginPage } from './pages/Login'
import { RequestsPage } from './pages/Requests'
import { SearchPage } from './pages/Search'
import { SetupPage } from './pages/Setup'
import { ServerPage } from './pages/Server'
import { TransferDetailPage, TransferPage } from './pages/Transfer'
import { SettingsPage } from './pages/Settings'
import { tr } from './lib/i18n'

session.onExpired = endSession

/** Eine Einladung geht vor. In der Handy-App kommt dann vor allem anderen die Wahl des Servers. */
export function App() {
  const invite = pendingInvite()
  if (invite) return <InvitePage invite={invite} />
  return isApp && !activeServer() ? <ConnectPage /> : <Main />
}

function Main() {
  const me = useMe()
  const path = useLocation().pathname
  useMotionFlag()
  if (me.isPending) return <div className="splash"><Logo size={56} intro /></div>
  return (
    <>
      {me.isError ? <div className="splash"><ErrorNote error={me.error} retry={() => me.refetch()} />{isApp && <button className="pill" onClick={disconnect}>{tr('Anderer Server')}</button>}</div>
        : me.data?.isAdmin && me.data.source === 'eigen' && path === '/einrichtung' ? <SetupPage />
        : me.data?.wizard ? <Navigate to="/einrichtung" replace />
        : me.data ? <Shell user={me.data.username} own={me.data.source === 'eigen'} connect={!me.data.demo || me.data.isAdmin} lidarr={me.data.lidarr} server={me.data.isAdmin} /> : <LoginPage />}
      <Toasts />
    </>
  )
}

function Shell({ user, own, connect, lidarr, server }: { user: string; own: boolean; connect: boolean; lidarr: boolean; server: boolean }) {
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const fullscreen = useUi((s) => s.fullscreen)
  useLive(own, connect)
  const devices = useUi((s) => s.devices)
  const credits = useUi((s) => s.credits)
  const people = useUi((s) => s.people)
  const offline = useOffline()
  const forced = useSettings((s) => s.offline)
  // Die Einstellungen bleiben beim Umschalten und zwischen ihren Bereichen stehen, sonst risse die Bewegung des Schalters ab.
  const prefs = pathname.startsWith('/einstellungen')
  useEffect(() => { void claim(user) }, [user])

  useLayoutEffect(() => {
    main.current?.scrollTo(0, 0)
    useUi.setState({ fullscreen: false, menu: null, devices: false, credits: null, people: null })
  }, [pathname])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, button, a, dialog')) return
      if (e.code === 'Space') { e.preventDefault(); player.toggle() }
      if (e.altKey && e.code === 'ArrowRight') { e.preventDefault(); player.next() }
      if (e.altKey && e.code === 'ArrowLeft') { e.preventDefault(); player.prev() }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const [trying, setTrying] = useState(false)
  return (
    <div className="shell">
      <TopBar />
      <Sidebar />
      <main ref={main} className="main">
        {offline && !prefs && (
          <p className="offline-bar" role="status"><WifiOff size={16} /><span>{forced ? tr('Offline-Modus') : tr('Keine Verbindung')}</span>
            <button className="pill" disabled={trying} onClick={() => { if (forced) change({ offline: false }); setTrying(true); void probe().finally(() => setTrying(false)) }}>{trying ? tr('Prüfe…') : forced ? tr('Beenden') : tr('Erneut versuchen')}</button></p>
        )}
        {offline ? (
          <Routes key={prefs ? 'prefs' : `offline${pathname}`}>
            <Route path="/album/:id" element={<AlbumPage />} />
            <Route path="/playlist/:id" element={<PlaylistPage />} />
            <Route path="/lieblingssongs" element={<LikedPage />} />
            <Route path="/einstellungen/:section?" element={<SettingsPage />} />
            <Route path="*" element={<DownloadsPage />} />
          </Routes>
        ) : <Routes key={prefs ? 'prefs' : pathname}>
          <Route path="/" element={<HomePage />} />
          <Route path="/suche" element={<SearchPage />} />
          <Route path="/bibliothek" element={<LibraryPage />} />
          <Route path="/album/:id" element={<AlbumPage />} />
          <Route path="/artist/:id" element={<ArtistPage />} />
          <Route path="/playlist/:id" element={<PlaylistPage />} />
          <Route path="/genre/:name" element={<GenrePage />} />
          <Route path="/lieblingssongs" element={<LikedPage />} />
          {lidarr && <Route path="/entdecken/kuenstler/:id" element={<DiscoverArtistPage />} />}
          {lidarr && <Route path="/entdecken/album/:id" element={<DiscoverAlbumPage />} />}
          {lidarr && <Route path="/anfragen" element={<RequestsPage />} />}
          {own && <Route path="/uebertragen" element={<TransferPage />} />}
          {own && <Route path="/uebertragen/:id" element={<TransferDetailPage />} />}
          <Route path="/einstellungen/:section?" element={<SettingsPage />} />
          {server && <Route path="/server" element={<ServerPage />} />}
          <Route path="/downloads" element={<DownloadsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>}
      </main>
      <SidePanel />
      <PlayerBar />
      <div className="bottom">
        <DeviceStrip />
        <MiniPlayer />
        <MobileNav />
      </div>
      {fullscreen && <NowPlaying />}
      <Menu />
      {devices && <DevicePicker />}
      {people && <PeoplePicker key={people.id} song={people} />}
      {credits && <CreditsDialog key={credits.id} song={credits} />}
    </div>
  )
}
