import { AccountButton, LibraryList } from '../components/Navigation'
import { tr } from '../lib/i18n'

/** Auf dem Handy eine eigene Seite, am PC die linke Spalte. */
export const LibraryPage = () => (
  <div className="page library">
    <header className="home-head"><h1>{tr('Deine Bibliothek')}</h1><span className="mobile-only"><AccountButton /></span></header>
    <LibraryList />
  </div>
)
