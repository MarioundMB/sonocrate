import { ArrowDownToLine, CirclePlay, Eye, Import, Info, Server, SlidersHorizontal, UserRound } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { BackHead } from '../components/BackHead'
import { Slider } from '../components/bits'
import { CrossfadeView, Equalizer, SleepTimer, Toggle } from '../components/Sound'
import { ConnectionSwitch } from '../components/ConnectionSwitch'
import { api, type Me } from '../lib/api'
import { useOffline } from '../lib/net'
import { useMe } from '../lib/queries'
import { activeServer, disconnect, hostOf, isApp, isDirectRoute } from '../lib/server'
import { endSession } from '../lib/session'
import { ImportCard, PasswordCard } from '../components/Account'
import { LanguagePicker } from '../components/LanguagePicker'
import { useCrash } from '../lib/outputs'
import { AUTO, label } from '../lib/quality'
import { toast } from '../lib/ui'
import { player, usePlayer } from '../lib/player'
import { change, CROSSFADE_MAX, useSettings, type Loudness, type Settings } from '../lib/settings'
import { locale, tr, trServer } from '../lib/i18n'
import { DownloadSettings } from './Downloads'

const LOUD: Record<Loudness, string> = { leise: tr('Leise'), normal: tr('Normal'), laut: tr('Laut') }

type Flag = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

export function Row({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <div className="set-row"><span><b>{title}</b>{note && <small>{note}</small>}</span>{children}</div>
}
export function Switch({ name, title, note }: { name: Flag; title: string; note?: string }) {
  const on = useSettings((s) => s[name])
  return <Row title={title} note={note}><Toggle on={on} label={title} onChange={(v) => change({ [name]: v })} /></Row>
}

export function CrossfadeSetting() {
  const crossfade = useSettings((s) => s.crossfade)
  return (
    <>
      <CrossfadeView seconds={crossfade} />
      <div className="set-slider">
        <Slider value={crossfade} max={CROSSFADE_MAX} label={tr('Überblenden')} text={tr('{0} Sekunden', crossfade)} onChange={(v) => change({ crossfade: Math.round(v) })} />
        <b>{crossfade ? `${crossfade} s` : tr('Aus')}</b>
      </div>
      <p className="muted">{crossfade ? tr('Gilt für jeden Songwechsel, auch innerhalb von Alben. Das stellst du auf jedem Gerät einzeln ein.') : tr('Aus: Der nächste Song startet ohne Pause und ohne Blende. Das stellst du auf jedem Gerät einzeln ein.')}</p>
    </>
  )
}
export function QualitySetting() {
  const bitRate = usePlayer((s) => s.bitRate)
  const quality = usePlayer((s) => s.quality)
  return (
        <Row title={tr('Tonqualität')} note={bitRate !== AUTO ? tr('Niedriger spart unterwegs Datenvolumen.') : tr('Immer das Beste, was deine Verbindung schafft.{0}', quality === null ? '' : tr(' Gerade: {0}.', label(quality)))}>
          <select value={bitRate} aria-label={tr('Tonqualität')} onChange={(e) => player.setBitRate(Number(e.target.value))}>
            <option value={AUTO}>{tr('Automatisch')}</option><option value={0}>{tr('Original')}</option><option value={320}>{tr('320 kbit/s')}</option><option value={192}>{tr('192 kbit/s')}</option><option value={128}>{tr('128 kbit/s')}</option>
          </select>
        </Row>
  )
}

type Section = 'profil' | 'sound' | 'wiedergabe' | 'downloads' | 'anzeige' | 'import' | 'info'

function SoundSection() {
  const { normalize, loudness, eq } = useSettings()
  return (
    <>
      <section className="set-card">
        <div className="set-head"><h2>{tr('Equalizer')}</h2><Toggle on={eq} label={tr('Equalizer')} onChange={(v) => change({ eq: v })} /></div>
        <Equalizer />
      </section>
      <section className="set-card">
        <h2>{tr('Lautstärke und Klang')}</h2>
        <Switch name="normalize" title={tr('Lautstärke angleichen')} note={tr('Alle Songs gleich laut. Nutzt die ReplayGain-Werte in deinen Dateien.')} />
        {normalize && (
          <Row title={tr('Pegel')}>
            <div className="segmented" role="group" aria-label={tr('Pegel')}>
              {(['leise', 'normal', 'laut'] as Loudness[]).map((l) => <button key={l} aria-pressed={loudness === l} onClick={() => change({ loudness: l })}>{LOUD[l]}</button>)}
            </div>
          </Row>
        )}
        <Switch name="mono" title={tr('Mono')} note={tr('Beide Kanäle auf beiden Seiten. Praktisch mit nur einem Kopfhörer.')} />
        <QualitySetting />
      </section>
    </>
  )
}

const PlaybackSection = () => (
  <>
    <section className="set-card">
      <h2>{tr('Übergänge')}</h2>
      <CrossfadeSetting />
      <Switch name="autoplay" title={tr('Autoplay')} note={tr('Am Ende der Warteschlange geht es mit ähnlichen Songs weiter.')} />
    </section>
    <section className="set-card"><h2>{tr('Sleep-Timer')}</h2><SleepTimer /></section>
  </>
)

function DisplaySection() {
  const motion = useSettings((s) => s.motion)
  return (
    <>
      <section className="set-card">
        <h2>{tr('Anzeige')}</h2>
        <Row title={tr('Sprache')} note={tr('Gilt auf diesem Gerät.')}><LanguagePicker /></Row>
        <Row title={tr('Animationen')} note={tr('Aus schont Akku und Augen.')}>
          <Toggle on={motion === 'voll'} label={tr('Animationen')} onChange={(v) => change({ motion: v ? 'voll' : 'ruhig' })} />
        </Row>
      </section>
      <section className="set-card">
        <h2>{tr('Privatsphäre')}</h2>
        <Switch name="privat" title={tr('Private Sitzung')} note={tr('Was du jetzt hörst, taucht nicht in „Zuletzt gehört“ auf.')} />
      </section>
    </>
  )
}

function ProfileSection({ me }: { me: Me }) {
  const offline = useOffline()
  const server = activeServer()
  return (
    <>
      <section className="set-card profile">
        <span className="avatar" aria-hidden="true">{me.username[0]?.toUpperCase()}</span>
        <span className="text"><b>{me.username}</b><small>{me.isAdmin ? tr('Admin') : tr('Hörer')}</small></span>
      </section>
      {isApp && server && (
        <section className="set-card">
          <h2>{tr('Server')}</h2>
          <Row title={hostOf(server.url)} note={offline ? tr('Offline') : isDirectRoute() ? tr('direkt im Heimnetz') : tr('über das Internet')}><button className="pill" onClick={disconnect}>{tr('Wechseln')}</button></Row>
        </section>
      )}
      {me.source === 'eigen' && !(me.demo && !me.isAdmin) && !offline && <PasswordCard />}
    </>
  )
}

const ImportSection = ({ me }: { me: Me }) => (
  <>
    <section className="set-card">
      <h2>{tr('Playlists übertragen')}</h2>
      <p className="muted">{tr('Hol deine Playlists von Spotify, Apple Music, YouTube Music und anderen.')}</p>
      <Link className="pill" to="/uebertragen">{tr('Öffnen')}</Link>
    </section>
    {me.canImport && <ImportCard />}
  </>
)

const AboutSection = () => (
  <>
    <section className="set-card">
      <h2>Sonocrate</h2>
      {/* Wer Sonocrate verändert und anderen anbietet, muss hier auf seinen eigenen Quellcode zeigen (AGPL, Abschnitt 13). */}
      <p className="muted">{tr('Sonocrate ist freie Software unter der AGPL-3.0, ohne Garantie.')}</p>
      <a className="pill" href="https://github.com/MarioundMB/sonocrate" target="_blank" rel="noreferrer">{tr('Quellcode und Lizenz')}</a>
    </section>
    <CrashCard />
  </>
)

/** Übersicht mit Kategorien. Auf breiten Flächen steht der gewählte Bereich daneben, sonst füllt er die Seite. */
export function SettingsPage() {
  const me = useMe().data
  const offline = useOffline()
  const { section } = useParams()
  if (!me) return null
  const own = me.source === 'eigen'
  const items: { id: Section; icon: ReactNode; title: string; sub: string; body: ReactNode }[] = [
    { id: 'profil', icon: <UserRound />, title: tr('Profil'), sub: `${me.username} · ${me.isAdmin ? tr('Admin') : tr('Hörer')}`, body: <ProfileSection me={me} /> },
    { id: 'sound', icon: <SlidersHorizontal />, title: tr('Sound'), sub: tr('Equalizer, Lautstärke, Tonqualität'), body: <SoundSection /> },
    { id: 'wiedergabe', icon: <CirclePlay />, title: tr('Wiedergabe'), sub: tr('Übergänge, Autoplay, Sleep-Timer'), body: <PlaybackSection /> },
    { id: 'downloads', icon: <ArrowDownToLine />, title: tr('Downloads & Offline'), sub: tr('Heruntergeladene Musik, WLAN, Qualität'), body: <DownloadSettings /> },
    { id: 'anzeige', icon: <Eye />, title: tr('Anzeige & Privatsphäre'), sub: tr('Sprache, Animationen, private Sitzung'), body: <DisplaySection /> },
    ...(own && !offline ? [{ id: 'import' as const, icon: <Import />, title: tr('Musik mitbringen'), sub: me.canImport ? tr('Playlists übertragen, aus Navidrome übernehmen') : tr('Playlists von anderen Diensten übertragen'), body: <ImportSection me={me} /> }] : []),
    { id: 'info', icon: <Info />, title: tr('Über Sonocrate'), sub: tr('Lizenz, Quellcode'), body: <AboutSection /> },
  ]
  const open = items.find((i) => i.id === section)
  if (section && !open) return <Navigate to="/einstellungen" replace />
  const shown = open ?? items[0]!
  return (
    <div className={`page prefs ${open ? 'is-open' : ''}`}>
      <div className="prefs-list">
        <h1 className="page-title">{tr('Einstellungen')}</h1>
        <nav aria-label={tr('Einstellungen')}>
          {items.map((i) => <Link key={i.id} to={`/einstellungen/${i.id}`} state={{ list: !open }} replace={!!open} className="prefs-row" aria-current={i === shown ? 'page' : undefined}>{i.icon}<span className="text"><b>{i.title}</b><small>{i.sub}</small></span></Link>)}
          {me.isAdmin && !offline && <Link to="/server" state={{ list: true }} className="prefs-row"><Server /><span className="text"><b>{own ? tr('Server und Nutzer') : tr('Server')}</b><small>{own ? tr('Musikordner, Lidarr, Einladungen') : 'Lidarr'}</small></span></Link>}
        </nav>
        <button className="pill" onClick={async () => { await api.post('/api/logout').catch(() => {}); endSession() }}>{tr('Abmelden')}</button>
        <div className="prefs-foot"><ConnectionSwitch /></div>
      </div>
      <div className="prefs-body settings" key={shown.id}>
        <BackHead>{shown.title}</BackHead>
        {shown.body}
      </div>
    </div>
  )
}

/** Nur in der Handy-App und nur nach einem Absturz */
function CrashCard() {
  const c = useCrash((s) => s.last)
  if (!c) return null
  const when = new Date(c.time).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const text = [tr('Sonocrate, Absturz am {0}', when), trServer(c.reason), tr('{0}, WebView {1}', c.device, c.webview), c.details].join('\n')
  return (
    <section className="set-card">
      <h2>{tr('Letzter Absturz')}</h2>
      <p>{when}: {trServer(c.reason)}</p>
      <details className="set-details"><summary>{tr('Einzelheiten')}</summary><pre>{text}</pre></details>
      <button className="pill" onClick={() => navigator.clipboard.writeText(text).then(() => toast(tr('Kopiert')), () => toast(tr('Kopieren geht hier nicht. Markier den Text unter „Einzelheiten“.')))}>{tr('Bericht kopieren')}</button>
    </section>
  )
}
