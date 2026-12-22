import { useEffect, useState } from 'react'
import { LanguagePicker } from '../components/LanguagePicker'
import { Loading, Logo } from '../components/bits'
import { api, type LoginResult } from '../lib/api'
import { queryClient, useInfo } from '../lib/queries'
import { activeServer, disconnect, hostOf, isApp, rememberLogin } from '../lib/server'
import { Steps } from './Setup'
import { followServer, language, tr } from '../lib/i18n'

/** Anmeldung, oder beim allerersten Start die Einrichtung des Admins. */
export function LoginPage() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const signIn = async (url: string, login: { username: unknown; password: unknown; language?: string }) => {
    setBusy(true)
    setError('')
    try {
      const { token, mediaToken, ...me } = await api.post<LoginResult>(url, login)
      rememberLogin({ username: me.username, token, mediaToken })
      queryClient.setQueryData(['me'], me)
      void queryClient.invalidateQueries({ queryKey: ['info'] })
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
      void info.refetch()
    }
  }
  const info = useInfo()
  const setup = !!info.data?.setup
  const demo = info.data?.demo
  // Der nächste Nutzer darf nichts vom vorherigen sehen. "me" bleibt, weil die App daran hängt.
  useEffect(() => queryClient.removeQueries({ predicate: (q) => !['me', 'info'].includes(String(q.queryKey[0])) }), [])
  useEffect(() => followServer(info.data?.language), [info.data?.language])
  // Ohne Antwort vom Server gibt es nichts anzumelden, in der App aber einen Ausweg.
  if (info.isPending) return <main className="login"><Loading /></main>
  return (
    <main className="login">
      <form onSubmit={async (e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const [username, password] = [form.get('username'), form.get('password')]
        if (setup && password !== form.get('repeat')) return setError(tr('Die Passwörter sind verschieden'))
        await signIn(setup ? '/api/setup' : '/api/login', { username, password, ...(setup && { language }) })
      }}>
        <Logo size={56} intro />
        {setup && <><LanguagePicker /><Steps at={0} /></>}
        <h1>{setup ? tr('Willkommen bei Sonocrate') : tr('Bei Sonocrate anmelden')}</h1>
        <p className="muted">{setup ? tr('Leg zuerst dein Admin-Konto an. Weitere Nutzer kommen danach.') : info.data?.source === 'navidrome' ? tr('Mit deinem Navidrome-Konto') : isApp ? tr('Mit deinem Konto auf {0}', hostOf(activeServer()?.url ?? '')) : tr('Mit deinem Konto auf diesem Server')}</p>
        {error && <p key={error} className="form-error shake" role="alert">{error}</p>}
        <label>{setup || info.data?.source === 'navidrome' ? tr('Benutzername') : tr('Benutzername oder E-Mail')}<input name="username" autoComplete="username" autoCapitalize="none" maxLength={setup ? 40 : 200} required /></label>
        <label>{tr('Passwort')}<input name="password" type="password" autoComplete={setup ? 'new-password' : 'current-password'} minLength={setup ? 8 : undefined} required /></label>
        {setup && <label>{tr('Passwort wiederholen')}<input name="repeat" type="password" autoComplete="new-password" required /></label>}
        <button className="pill accent" disabled={busy}>{busy ? tr('Moment…') : setup ? tr('Konto anlegen') : tr('Anmelden')}</button>
        {!setup && demo && <button type="button" className="pill" disabled={busy} onClick={() => signIn('/api/login', demo)}>{tr('Demo ausprobieren')}</button>}
        {!setup && <LanguagePicker />}
        {isApp && <button type="button" className="pill" onClick={disconnect}>{tr('Anderer Server')}</button>}
      </form>
    </main>
  )
}
