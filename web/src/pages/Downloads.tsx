import { ChevronRight, Search, Shuffle, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Cover, Empty, Loading } from '../components/bits'
import { AccountButton } from '../components/Navigation'
import { ConnectionSwitch } from '../components/ConnectionSwitch'
import { Toggle } from '../components/Sound'
import { TrackList } from '../components/TrackList'
import { songCount } from '../lib/api'
import { cacheLimit, clearCache, useCache } from '../lib/cache'
import { useOffline } from '../lib/net'
import { toast } from '../lib/ui'
import { ready, remove, useDownloads } from '../lib/offline'
import { player } from '../lib/player'
import { isApp } from '../lib/server'
import { change, useSettings } from '../lib/settings'
import { comma, tr } from '../lib/i18n'

const size = (b: number) => comma((b >= 1e9 ? tr('{0} GB', (b / 1e9).toFixed(1)) : tr('{0} MB', Math.round(b / 1e6))))

/** Alles, was auf dem Gerät liegt. Ohne Verbindung ist das zugleich die Startseite. */
export function DownloadsPage() {
  const { lists, have, bytes, loading, note } = useDownloads()
  const offline = useOffline()
  const [opened, setOpened] = useState(false)
  const [query, setQuery] = useState('')
  useEffect(() => { void ready.then(() => setOpened(true)) }, [])
  if (!opened) return <Loading as="list" />

  const songs = [...new Map(lists.flatMap((l) => l.songs).map((s) => [s.id, s])).values()]
  const total = songs.length
  const there = songs.filter((s) => have.has(s.id))
  const singles = (lists.find((l) => l.key === 'songs')?.songs ?? []).filter((s) => !offline || have.has(s.id))
  const words = query.trim().toLowerCase()
  const hits = words ? there.filter((s) => `${s.title} ${s.artist} ${s.album}`.toLowerCase().includes(words)) : []
  return (
    <div className="page settings downloads">
      <header className="home-head"><h1>{tr('Downloads')}</h1><span className="mobile-only"><AccountButton /></span></header>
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
      <Link className="pill" to="/einstellungen/downloads">{tr('Download-Einstellungen')}</Link>
    </div>
  )
}

/** Steht in den Einstellungen unter „Downloads & Offline“. */
export function DownloadSettings() {
  const { have, bytes } = useDownloads()
  const { downloadRate, downloadWifi } = useSettings()
  const [free, setFree] = useState<number>()
  useEffect(() => { void navigator.storage?.estimate?.().then((e) => setFree((e.quota ?? 0) - (e.usage ?? 0)), () => {}) }, [bytes])
  const shellOnly = !isApp && !navigator.serviceWorker
  return (
    <>
      <section className="set-card">
        <h2>{tr('Verbindung')}</h2>
        <ConnectionSwitch />
        <p className="muted">{tr('Offline zeigt und spielt Sonocrate nur Heruntergeladenes. Ohne Verbindung schaltet es von allein um.')}</p>
        {shellOnly && <p className="muted">{tr('Im Browser öffnet sich Sonocrate ohne Netz nur über eine HTTPS-Adresse. In der Handy-App klappt es immer.')}</p>}
      </section>
      <section className="set-card">
        <h2>{tr('Downloads')}</h2>
        <Link className="set-row" to="/downloads"><span><b>{tr('Heruntergeladene Musik')}</b><small>{have.size ? `${songCount(have.size)} · ${size(bytes)}` : tr('Noch nichts heruntergeladen')}</small></span><ChevronRight size={20} /></Link>
        <div className="set-row"><span><b>{tr('Nur im WLAN laden')}</b><small>{tr('Mobile Daten bleiben für Downloads aus.')}</small></span>
          <Toggle on={downloadWifi} label={tr('Nur im WLAN laden')} onChange={(v) => change({ downloadWifi: v })} /></div>
        <div className="set-row"><span><b>{tr('Qualität')}</b><small>{tr('Gilt für neue Downloads. Original braucht am meisten Platz.')}</small></span>
          <select value={downloadRate} aria-label={tr('Qualität der Downloads')} onChange={(e) => change({ downloadRate: Number(e.target.value) })}>
            <option value={0}>{tr('Original')}</option><option value={320}>{tr('320 kbit/s')}</option><option value={192}>{tr('192 kbit/s')}</option><option value={128}>{tr('128 kbit/s')}</option>
          </select></div>
        {free !== undefined && free > 0 && <p className="muted">{tr('Auf diesem Gerät ist noch Platz für etwa {0}.', size(free))}</p>}
      </section>
      <CacheCard />
    </>
  )
}

const LIMITS = [500e6, 1e9, 2e9, 5e9, 10e9]
/** Verwaltet sich selbst. Wer will, setzt eine Grenze oder leert ihn. */
function CacheCard() {
  const { songs, bytes } = useCache()
  const limit = useSettings((s) => s.cacheLimit)
  const [most, setMost] = useState<number>()
  useEffect(() => { void cacheLimit().then(setMost) }, [limit, bytes])
  return (
    <section className="set-card">
      <h2>{tr('Zwischenspeicher')}</h2>
      <p className="muted">{tr('Merkt sich gehörte Songs und lädt die nächsten im Voraus. So startet Musik sofort und kommt nicht jedes Mal neu vom Server. Wird es voll, geht zuerst, was du am längsten nicht gehört hast.')}</p>
      <div className="set-row"><span><b>{songs ? `${songCount(songs)} · ${size(bytes)}` : tr('Leer')}</b>{limit !== 0 && most !== undefined && <small>{tr('Höchstens {0}', size(most))}</small>}</span>
        <button className="pill" disabled={!songs} onClick={() => void clearCache().then(() => toast(tr('Zwischenspeicher geleert')))}>{tr('Leeren')}</button></div>
      <div className="set-row"><span><b>{tr('Größe')}</b><small>{tr('Automatisch nimmt ein Zehntel des freien Platzes.')}</small></span>
        <select value={limit} aria-label={tr('Größe des Zwischenspeichers')} onChange={(e) => change({ cacheLimit: Number(e.target.value) })}>
          <option value={-1}>{tr('Automatisch')}</option>{LIMITS.map((l) => <option key={l} value={l}>{l < 1e9 ? tr('{0} MB', l / 1e6) : tr('{0} GB', l / 1e9)}</option>)}<option value={0}>{tr('Aus')}</option>
        </select></div>
    </section>
  )
}
