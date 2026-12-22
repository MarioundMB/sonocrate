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
import { comma, tr } from '../lib/i18n'

const size = (b: number) => comma((b >= 1e9 ? tr('{0} GB', (b / 1e9).toFixed(1)) : tr('{0} MB', Math.round(b / 1e6))))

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
      <header className="home-head"><h1>{tr('Downloads')}</h1><span className="mobile-only"><AccountMenu /></span></header>
      {total === 0
        ? <Empty title={tr('Noch nichts heruntergeladen')}><p>{tr('Öffne ein Album oder eine Playlist und tippe auf den Pfeil nach unten. Einzelne Songs lädst du über das Menü mit den drei Punkten.')}</p></Empty>
        : (
          <>
            <div className="download-head">
              <p className="muted">{there.length === total ? songCount(total) : tr('{0} von {1}', there.length, songCount(total))} · {size(bytes)}{loading && tr(' · lädt…')}</p>
              {there.length > 0 && <button className="pill" onClick={() => player.playShuffled(there, '/downloads')}><Shuffle size={16} />{tr('Zufällig')}</button>}
            </div>
            {note && <p className="muted" role="status">{note}</p>}
            <div className="download-search">
              <Search size={18} aria-hidden="true" />
              <input type="text" inputMode="search" enterKeyHint="search" aria-label={tr('In Downloads suchen')} placeholder={tr('In Downloads suchen')} value={query} onChange={(e) => setQuery(e.target.value)} />
              {query && <button className="icon-btn" aria-label={tr('Suche leeren')} onClick={() => setQuery('')}><X size={18} /></button>}
            </div>
            {words ? (hits.length ? <TrackList songs={hits.slice(0, 100)} source="/downloads/suche" header={false} /> : <p className="muted">{tr('Dazu ist nichts heruntergeladen.')}</p>) : (
              <>
                <ul className="download-list">
                  {lists.filter((l) => l.key !== 'songs').map((l) => {
                    const n = l.songs.filter((s) => have.has(s.id)).length
                    return (
                      <li key={l.key}>
                        <Link to={l.path}>
                          <Cover id={l.coverArt ?? l.songs[0]?.coverArt} size={96} />
                          <span className="text"><b>{l.title}</b><small>{l.sub} · {n === l.songs.length ? songCount(n) : tr('{0} von {1}', n, l.songs.length)}</small></span>
                        </Link>
                        <button className="icon-btn" aria-label={tr('{0} vom Gerät entfernen', l.title)} onClick={() => { if (confirm(tr('„{0}“ vom Gerät entfernen? Auf dem Server bleibt alles.', l.title))) void remove(l.key) }}><Trash2 size={18} /></button>
                      </li>
                    )
                  })}
                </ul>
                {singles.length > 0 && <section className="section"><h2>{tr('Einzelne Songs')}</h2><TrackList songs={singles} source="/downloads" header={false} /></section>}
              </>
            )}
          </>
        )}
      <section className="set-card">
        <h2>{tr('Einstellungen')}</h2>
        <div className="set-row"><span><b>{tr('Offline-Modus')}</b><small>{tr('Zeigt und spielt nur Heruntergeladenes und verbraucht kein Datenvolumen. Ohne Verbindung geht das von allein.')}</small></span>
          <Toggle on={forced} label={tr('Offline-Modus')} onChange={(v) => { change({ offline: v }); if (!v) void probe() }} /></div>
        <div className="set-row"><span><b>{tr('Nur im WLAN laden')}</b><small>{tr('Mobile Daten bleiben für Downloads aus.')}</small></span>
          <Toggle on={downloadWifi} label={tr('Nur im WLAN laden')} onChange={(v) => change({ downloadWifi: v })} /></div>
        <div className="set-row"><span><b>{tr('Qualität')}</b><small>{tr('Gilt für neue Downloads. Original braucht am meisten Platz.')}</small></span>
          <select value={downloadRate} aria-label={tr('Qualität der Downloads')} onChange={(e) => change({ downloadRate: Number(e.target.value) })}>
            <option value={0}>{tr('Original')}</option><option value={320}>{tr('320 kbit/s')}</option><option value={192}>{tr('192 kbit/s')}</option><option value={128}>{tr('128 kbit/s')}</option>
          </select></div>
        {free !== undefined && free > 0 && <p className="muted">{tr('Auf diesem Gerät ist noch Platz für etwa {0}.', size(free))}</p>}
        {shellOnly && <p className="muted">{tr('Im Browser öffnet sich Sonocrate ohne Netz nur über eine HTTPS-Adresse. In der Handy-App klappt es immer.')}</p>}
      </section>
    </div>
  )
}
