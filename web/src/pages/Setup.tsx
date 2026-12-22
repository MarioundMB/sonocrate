import { useMutation } from '@tanstack/react-query'
import { Check, Minus } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { FoldersCard } from '../components/FoldersCard'
import { InboxCard } from '../components/InboxCard'
import { LanguagePicker } from '../components/LanguagePicker'
import { LidarrCard } from '../components/LidarrCard'
import { LocalCard } from '../components/LocalCard'
import { OnlineCard } from '../components/OnlineCard'
import { ErrorNote, Loading, Logo } from '../components/bits'
import { api, songCount } from '../lib/api'
import { language, tr } from '../lib/i18n'
import { queryClient, useInbox, useLibraryStatus, useLocal, useMe, useUsers } from '../lib/queries'
import { isApp } from '../lib/server'
import { toastError } from '../lib/ui'
import { LibraryCard, UsersCard } from './Server'
import { CrossfadeSetting, QualitySetting, Row, Switch } from './Settings'

const TITLES = [tr('Konto'), tr('Musik'), tr('Downloads'), tr('Lidarr'), tr('Bilder und Texte'), tr('Heimnetz'), tr('Nutzer'), tr('Klang'), tr('Fertig')]

/** Fortschritt. Das Konto ist Schritt 0 und steht auf der Anmeldeseite. */
export const Steps = ({ at }: { at: number }) => (
  <div className="steps" role="status"><span>{tr('Schritt {0} von {1}: {2}', at + 1, TITLES.length, TITLES[at])}</span><i aria-hidden="true"><i style={{ transform: `scaleX(${(at + 1) / TITLES.length})` }} /></i></div>
)

const KEY = 'sonocrate.einrichtung'
const last = () => { try { return Math.min(Math.max(Number(sessionStorage.getItem(KEY)) || 1, 1), TITLES.length - 1) } catch { return 1 } }

/** Führt einen Admin nach dem ersten Start durch die wichtigsten Einstellungen. Es sind dieselben Karten wie auf der Server-Seite. */
export function SetupPage() {
  const [at, setAt] = useState(last)
  const box = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const lidarr = !!useMe().data?.lidarr
  const { data: status, error, refetch } = useLibraryStatus(true)
  const inbox = useInbox().data
  const local = useLocal().data
  const users = useUsers(true).data ?? []
  useEffect(() => {
    try { sessionStorage.setItem(KEY, String(at)) } catch { /* Dann beginnt sie nach dem Neuladen von vorn. */ }
    box.current?.scrollTo(0, 0)
    // Vorlesegeräte sollen beim neuen Schritt oben anfangen.
    box.current?.querySelector('h1')?.focus({ preventScroll: true })
  }, [at])
  const finish = useMutation({
    mutationFn: (_to: string) => api.put('/api/server', { wizard: false, language }), onError: toastError,
    onSuccess: async (_r, to) => {
      try { sessionStorage.removeItem(KEY) } catch { /* nicht schlimm */ }
      queryClient.setQueryData(['me'], (me: object | undefined) => me && { ...me, wizard: undefined })
      navigate(to, { replace: true })
      await queryClient.invalidateQueries()
    },
  })
  if (error) return <div className="splash"><ErrorNote error={error} retry={() => refetch()} /></div>
  if (!status) return <div className="splash"><Loading /></div>

  const folders = status.folders
  const songs = status.scanning && status.total ? tr('{0} von {1} Dateien eingelesen', status.done, status.total) : songCount(status.songs)
  // `done`: Hier ist schon etwas eingestellt, also heißt der Knopf „Weiter“ und nicht „Überspringen“.
  const steps: { title: string; text: string; body: ReactNode; done: boolean }[] = [
    { title: tr('Wo liegt deine Musik?'), text: tr('Wähle einen oder mehrere Ordner. Sonocrate liest sie ein und ändert nichts an deinen Dateien. Du kannst schon weitermachen, während es läuft.'), done: folders.length > 0,
      body: <><FoldersCard folders={folders} />{folders.length > 0 && <LibraryCard status={status} />}</> },
    { title: tr('Neue Downloads einsortieren?'), text: tr('Lädst du Musik selbst herunter, räumt Sonocrate sie für dich ein. Dafür braucht es Schreibrechte im Musikordner.'), done: !!inbox?.path,
      body: folders.length ? <InboxCard folders={folders} /> : <p className="muted">{tr('Dafür brauchst du zuerst einen Musikordner. Geh einen Schritt zurück oder hol es später auf der Server-Seite nach.')}</p> },
    { title: tr('Fehlende Musik anfragen?'), text: tr('Mit Lidarr kannst du Alben, die dir fehlen, direkt in Sonocrate suchen und anfragen. Ohne Lidarr kannst du das überspringen.'), done: lidarr, body: <LidarrCard /> },
    { title: tr('Was darf aus dem Internet kommen?'), text: tr('Sonocrate ergänzt, was in deinen Dateien fehlt. Du kannst jederzeit umschalten.'), done: true,
      body: status.online ? <OnlineCard options={status.online} status={status} /> : <p className="muted">{tr('Das ist auf diesem Server mit ONLINE=false abgeschaltet.')}</p> },
    { title: tr('Zu Hause direkt verbinden'), text: tr('So läuft die Musik im eigenen WLAN nicht über das Internet. Auch WLAN-Lautsprecher brauchen diese Adresse.'), done: !!local?.address, body: <LocalCard /> },
    { title: tr('Wer hört noch mit?'), text: tr('Jeder bekommt eigene Playlists, Favoriten und Hörverläufe.'), done: users.length > 1, body: <UsersCard /> },
    { title: tr('Wie soll es klingen?'), text: tr('Das gilt nur für dieses Gerät. Mehr davon, auch den Equalizer, findest du in den Einstellungen.'), done: true,
      body: <section className="set-card settings"><h2>{tr('Klang')}</h2><QualitySetting /><Switch name="normalize" title={tr('Lautstärke angleichen')} note={tr('Alle Songs gleich laut. Nutzt die ReplayGain-Werte in deinen Dateien.')} /><h3>{tr('Überblenden')}</h3><CrossfadeSetting />
        <Row title={tr('Sprache')} note={tr('Gilt auch für neue Nutzer, bis sie selbst wählen.')}><LanguagePicker /></Row></section> },
  ]
  const overview: [string, boolean, string, number][] = [
    [tr('Musik'), folders.length > 0, folders.length ? songs : tr('Noch kein Ordner gewählt'), 1],
    [tr('Download-Ordner'), !!inbox?.path, inbox?.path ?? tr('Nicht eingerichtet'), 2],
    [tr('Lidarr'), lidarr, lidarr ? tr('Verbunden') : tr('Nicht eingerichtet'), 3],
    [tr('Heimnetz'), !!local?.address, local?.address ?? tr('Nicht eingerichtet'), 5],
    [tr('Nutzer'), true, users.map((u) => u.username).join(', '), 6],
  ]
  const step = steps[at - 1]
  return (
    <main className="setup">
      <div ref={box} className="setup-body"><div key={at}>
        <header className="setup-head"><Logo size={36} /><Steps at={at} /></header>
        <h1 tabIndex={-1}>{step?.title ?? tr('Alles bereit')}</h1>
        <p className="muted">{step?.text ?? tr('Was noch fehlt, kannst du jetzt oder später auf der Server-Seite nachholen.')}</p>
        {step?.body ?? (
          <>
            <section className="set-card"><h2>{tr('Dein Server')}</h2>
              <ul className="setup-list">{overview.map(([name, ok, note, to]) => (
                <li key={name}>{ok ? <Check size={20} className="ok" aria-label={tr('Eingerichtet')} /> : <Minus size={20} aria-hidden="true" />}<span><b>{name}</b><small>{note}</small></span><button className="pill" aria-label={tr('{0} ändern', name)} onClick={() => setAt(to)}>{tr('Ändern')}</button></li>
              ))}</ul></section>
            <section className="set-card"><h2>{tr('So geht es weiter')}</h2>
              <p className="muted">{tr('Bring deine Playlists aus Spotify, YouTube Music oder Apple Music mit.')}</p>
              <button className="pill" disabled={finish.isPending} onClick={() => finish.mutate('/uebertragen')}>{tr('Playlists übertragen')}</button>
              {!isApp && !['localhost', '127.0.0.1'].includes(location.hostname) && <p className="muted">{tr('In der Handy-App gibst du diese Adresse ein: {0}', location.origin)}</p>}
            </section>
          </>
        )}
      </div></div>
      <footer className="setup-foot"><div>
        <button className="pill" disabled={at === 1} onClick={() => setAt(at - 1)}>{tr('Zurück')}</button>
        {step ? <button className={`pill ${step.done ? 'accent' : 'solid'}`} onClick={() => setAt(at + 1)}>{step.done ? tr('Weiter') : tr('Überspringen')}</button>
          : <button className="pill accent" disabled={finish.isPending} onClick={() => finish.mutate('/')}>{tr('Los geht’s')}</button>}
      </div></footer>
    </main>
  )
}
