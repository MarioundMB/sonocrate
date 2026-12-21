import { useEffect, useLayoutEffect, useRef } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Menu } from './components/Menu'
import { MobileNav, Sidebar, TopBar } from './components/Navigation'
import { NowPlaying } from './components/NowPlaying'
import { SidePanel } from './components/Panel'
import { MiniPlayer, PlayerBar } from './components/PlayerBar'
import { ErrorNote, Logo, Toasts } from './components/bits'
import { session } from './lib/api'
import { activeServer, disconnect, isApp } from './lib/server'
import { useMotionFlag } from './lib/motion'
import { useLive } from './lib/live'
import { player } from './lib/player'
import { useMe } from './lib/queries'
import { endSession } from './lib/session'
import { useUi } from './lib/ui'
import { AlbumPage, GenrePage, LikedPage, PlaylistPage } from './pages/Collections'
import { DiscoverAlbumPage, DiscoverArtistPage } from './pages/Discover'
import { ArtistPage } from './pages/Artist'
import { HomePage } from './pages/Home'
import { LibraryPage } from './pages/Library'
import { ConnectPage } from './pages/Connect'
import { LoginPage } from './pages/Login'
import { RequestsPage } from './pages/Requests'
import { SearchPage } from './pages/Search'
import { ServerPage } from './pages/Server'
import { TransferDetailPage, TransferPage } from './pages/Transfer'
import { SettingsPage } from './pages/Settings'

session.onExpired = endSession

/** In der Handy-App kommt vor allem anderen die Wahl des Servers. */
export const App = () => (isApp && !activeServer() ? <ConnectPage /> : <Main />)

function Main() {
  const me = useMe()
  useMotionFlag()
  if (me.isPending) return <div className="splash"><Logo size={56} intro /></div>
  return (
    <>
      {me.isError ? <div className="splash"><ErrorNote error={me.error} retry={() => me.refetch()} />{isApp && <button className="pill" onClick={disconnect}>Anderer Server</button>}</div>
        : me.data ? <Shell own={me.data.source === 'eigen'} lidarr={me.data.lidarr} server={me.data.isAdmin} /> : <LoginPage />}
      <Toasts />
    </>
  )
}

function Shell({ own, lidarr, server }: { own: boolean; lidarr: boolean; server: boolean }) {
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const fullscreen = useUi((s) => s.fullscreen)
  useLive(own)

  useLayoutEffect(() => {
    main.current?.scrollTo(0, 0)
    useUi.setState({ fullscreen: false, menu: null })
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

  return (
    <div className="shell">
      <TopBar />
      <Sidebar />
      <main ref={main} className="main">
        <Routes key={pathname}>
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
          <Route path="/einstellungen" element={<SettingsPage />} />
          {server && <Route path="/server" element={<ServerPage />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <SidePanel />
      <PlayerBar />
      <div className="bottom">
        <MiniPlayer />
        <MobileNav />
      </div>
      {fullscreen && <NowPlaying />}
      <Menu />
    </div>
  )
}
