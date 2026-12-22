import { useMutation, useQuery } from '@tanstack/react-query'
import { Download, Smartphone } from 'lucide-react'
import { useState } from 'react'
import { LanguagePicker } from '../components/LanguagePicker'
import { Loading, Logo } from '../components/bits'
import { tr, trServer } from '../lib/i18n'
import { appLink, closeInvite, type Invitation } from '../lib/invite'
import type { LoginResult } from '../lib/api'
import { adopt, findServer, hostOf, isApp } from '../lib/server'

/** Spricht nur mit dem Server aus der Einladung und schickt nie eine vorhandene Anmeldung mit. */
async function ask<T>(server: string, path: string, body: object): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${server}/api/invites/${path}`, {
      method: 'POST', body: JSON.stringify(body), credentials: isApp ? 'omit' : 'same-origin', signal: AbortSignal.timeout(20_000),
      headers: { 'Content-Type': 'application/json', ...(isApp && { 'X-Sonocrate-App': '1' }) },
    })
  } catch { throw new Error(tr('Keine Verbindung zum Server')) }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error ? trServer(data.error) : tr('Fehler {0}', res.status))
  return data
}
const android = !isApp && /Android/i.test(navigator.userAgent)

/** Einladung annehmen. Auf einem Android-Handy geht es zuerst in die App, dort entsteht das Konto. */
export function InvitePage({ invite }: { invite: Invitation }) {
  const [here, setHere] = useState(!android)
  const [error, setError] = useState('')
  const missing = new URLSearchParams(location.search).get('app') === 'fehlt'
  const info = useQuery({
    queryKey: ['einladung', invite.server, invite.token], retry: false, staleTime: Infinity,
    queryFn: async () => {
      if (isApp) await findServer(invite.server)
      return ask<{ by: string; expires: number; app: boolean }>(invite.server, 'check', { token: invite.token })
    },
  })
  const accept = useMutation({
    mutationFn: (v: object) => ask<LoginResult>(invite.server, 'accept', { ...v, token: invite.token }),
    onSuccess: (me) => {
      closeInvite(invite.token)
      if (isApp) adopt(invite.server, me)
      else location.replace('/')
    },
    onError: (err) => setError(err.message),
  })
  const leave = () => { closeInvite(); location.replace('/') }
  if (info.isPending) return <main className="login"><Loading /></main>
  if (info.error) return (
    <main className="login"><div className="invite">
      <Logo size={56} intro /><h1>{tr('Das hat nicht geklappt')}</h1><p className="muted">{info.error.message}</p>
      <button className="pill accent" onClick={() => info.refetch()}>{tr('Noch einmal versuchen')}</button>
      <button className="pill" onClick={leave}>{tr('Zur Startseite')}</button>
    </div></main>
  )
  const { by, app } = info.data
  const title = <><Logo size={56} intro /><h1>{tr('{0} lädt dich zu Sonocrate ein', by)}</h1></>
  if (!here) return (
    <main className="login"><div className="invite">
      {title}
      {missing ? (
        <>
          <p className="muted">{app ? tr('Die App ist auf diesem Handy noch nicht installiert. So geht es:') : tr('Die App ist auf diesem Handy noch nicht installiert. Frag {0} danach oder mach im Browser weiter.', by)}</p>
          {app && <ol><li>{tr('Lade die App und öffne die Datei. Android fragt dabei, ob dein Browser Apps installieren darf.')}</li><li>{tr('Komm danach auf diese Seite zurück und tippe auf „In der App weiter“.')}</li></ol>}
          {app && <a className="pill accent" href="/api/app/android" download><Download size={18} />{tr('App laden')}</a>}
          <a className="pill" href={appLink(invite)}><Smartphone size={18} />{tr('In der App weiter')}</a>
        </>
      ) : (
        <>
          <p className="muted">{tr('Hör Musik von {0}, mit eigenen Playlists und Favoriten. Dein Konto richtest du in der App ein.', hostOf(invite.server))}</p>
          <a className="pill accent" href={appLink(invite)}><Smartphone size={18} />{tr('Einladung annehmen')}</a>
        </>
      )}
      <button className="pill" onClick={() => setHere(true)}>{tr('Im Browser weiter')}</button>
      <LanguagePicker />
    </div></main>
  )
  return (
    <main className="login">
      <form onSubmit={(e) => {
        e.preventDefault()
        const { repeat, ...v } = Object.fromEntries(new FormData(e.currentTarget))
        if (v.password !== repeat) return setError(tr('Die Passwörter sind verschieden'))
        setError('')
        accept.mutate(v)
      }}>
        {title}
        <p className="muted">{tr('Richte dein Konto auf {0} ein.', hostOf(invite.server))}</p>
        {error && <p key={error} className="form-error shake" role="alert">{error}</p>}
        <label>{tr('Benutzername')}<input name="username" autoComplete="username" autoCapitalize="none" maxLength={40} required /></label>
        <label>{tr('E-Mail (freiwillig)')}<input name="email" type="email" autoComplete="email" maxLength={200} aria-describedby="wozu" /><small id="wozu" className="hint-text">{tr('Damit kannst du dich auch anmelden. Sonocrate verschickt keine Mails.')}</small></label>
        <label>{tr('Passwort')}<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        <label>{tr('Passwort wiederholen')}<input name="repeat" type="password" autoComplete="new-password" required /></label>
        <button className="pill accent" disabled={accept.isPending}>{accept.isPending ? tr('Moment…') : tr('Konto anlegen')}</button>
        <button type="button" className="pill" disabled={accept.isPending} onClick={android ? () => setHere(false) : leave}>{android ? tr('Zurück') : tr('Nicht jetzt')}</button>
      </form>
    </main>
  )
}
