import { AccountMenu, LibraryList } from '../components/Navigation'

/** Auf dem Handy eine eigene Seite, am PC die linke Spalte. */
export const LibraryPage = () => (
  <div className="page library">
    <header className="home-head"><h1>Deine Bibliothek</h1><span className="mobile-only"><AccountMenu /></span></header>
    <LibraryList />
  </div>
)
