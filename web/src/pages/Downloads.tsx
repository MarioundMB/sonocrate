import { Search, Shuffle, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Cover, Empty, Loading } from '../components/bits'
import { AccountMenu } from '../components/Navigation'
import { Toggle } from '../components/Sound'
import { TrackList } from '../components/TrackList'
import { songCount } from '../lib/api'
import { probe, useOffline } from '../lib/net'
import { ready, remove, useDownloads } from '../lib/offline'
import { player } from '../lib/player'
import { isApp } from '../lib/server'
import { change, useSettings } from '../lib/settings'

const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`).replace('.', ',')

/** Alles, was auf dem Gerät liegt. Ohne Verbindung ist das zugleich die Startseite. */
export function DownloadsPage() {
  const { lists, have, bytes, loading, note } = useDownloads()
  const { offline: forced, downloadRate, downloadWifi } = useSettings()
  const offline = useOffline()
  const [opened, setOpened] = useState(false)
  const [query, setQuery] = useState('')
  const [free, setFree] = useState<number>()
  useEffect(() => { void ready.then(() => setOpened(true)) }, [])
  useEffect(() => { void navigator.storage?.estimate?.().then((e) => setFree((e.quota ?? 0) - (e.usage ?? 0)), () => {}) }, [bytes])
  if (!opened) return <Loading as="list" />

  const songs = [...new Map(lists.flatMap((l) => l.songs).map((s) => [s.id, s])).values()]
  const total = songs.length
  const there = songs.filter((s) => have.has(s.id))
  const singles = (lists.find((l) => l.key === 'songs')?.songs ?? []).filter((s) => !offline || have.has(s.id))
  const words = query.trim().toLowerCase()
  const hits = words ? there.filter((s) => `${s.title} ${s.artist} ${s.album}`.toLowerCase().includes(words)) : []
  const shellOnly = !isApp && !navigator.serviceWorker
  return (
    <div className="page settings downloads">
      <header className="home-head"><h1>Downloads</h1><span className="mobile-only"><AccountMenu /></span></header>
      {total === 0
        ? <Empty title="Noch nichts heruntergeladen"><p>Öffne ein Album oder eine Playlist und tippe auf den Pfeil nach unten. Einzelne Songs lädst du über das Menü mit den drei Punkten.</p></Empty>
        : (
          <>
            <div className="download-head">
              <p className="muted">{there.length === total ? songCount(total) : `${there.length} von ${songCount(total)}`} · {size(bytes)}{loading && ' · lädt…'}</p>
              {there.length > 0 && <button className="pill" onClick={() => player.playShuffled(there, '/downloads')}><Shuffle size={16} />Zufällig</button>}
            </div>
            {note && <p className="muted" role="status">{note}</p>}
            <div className="download-search">
              <Search size={18} aria-hidden="true" />
              <input type="text" inputMode="search" enterKeyHint="search" aria-label="In Downloads suchen" placeholder="In Downloads suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
              {query && <button className="icon-btn" aria-label="Suche leeren" onClick={() => setQuery('')}><X size={18} /></button>}
            </div>
            {words ? (hits.length ? <TrackList songs={hits.slice(0, 100)} source="/downloads/suche" header={false} /> : <p className="muted">Dazu ist nichts heruntergeladen.</p>) : (
              <>
                <ul className="download-list">
                  {lists.filter((l) => l.key !== 'songs').map((l) => {
                    const n = l.songs.filter((s) => have.has(s.id)).length
                    return (
                      <li key={l.key}>
                        <Link to={l.path}>
                          <Cover id={l.coverArt ?? l.songs[0]?.coverArt} size={96} />
                          <span className="text"><b>{l.title}</b><small>{l.sub} · {n === l.songs.length ? songCount(n) : `${n} von ${l.songs.length}`}</small></span>
                        </Link>
                        <button className="icon-btn" aria-label={`${l.title} vom Gerät entfernen`} onClick={() => { if (confirm(`„${l.title}“ vom Gerät entfernen? Auf dem Server bleibt alles.`)) void remove(l.key) }}><Trash2 size={18} /></button>
                      </li>
                    )
                  })}
                </ul>
                {singles.length > 0 && <section className="section"><h2>Einzelne Songs</h2><TrackList songs={singles} source="/downloads" header={false} /></section>}
              </>
            )}
          </>
        )}
      <section className="set-card">
        <h2>Einstellungen</h2>
        <div className="set-row"><span><b>Offline-Modus</b><small>Zeigt und spielt nur Heruntergeladenes und verbraucht kein Datenvolumen. Ohne Verbindung geht das von allein.</small></span>
          <Toggle on={forced} label="Offline-Modus" onChange={(v) => { change({ offline: v }); if (!v) void probe() }} /></div>
        <div className="set-row"><span><b>Nur im WLAN laden</b><small>Mobile Daten bleiben für Downloads aus.</small></span>
          <Toggle on={downloadWifi} label="Nur im WLAN laden" onChange={(v) => change({ downloadWifi: v })} /></div>
        <div className="set-row"><span><b>Qualität</b><small>Gilt für neue Downloads. Original braucht am meisten Platz.</small></span>
          <select value={downloadRate} aria-label="Qualität der Downloads" onChange={(e) => change({ downloadRate: Number(e.target.value) })}>
            <option value={0}>Original</option><option value={320}>320 kbit/s</option><option value={192}>192 kbit/s</option><option value={128}>128 kbit/s</option>
          </select></div>
        {free !== undefined && free > 0 && <p className="muted">Auf diesem Gerät ist noch Platz für etwa {size(free)}.</p>}
        {shellOnly && <p className="muted">Im Browser öffnet sich Sonocrate ohne Netz nur über eine HTTPS-Adresse. In der Handy-App klappt es immer.</p>}
      </section>
    </div>
  )
}
