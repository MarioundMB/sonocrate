import { useEffect, useState } from 'react'
import { Loading, Logo } from '../components/bits'
import { api, type Me } from '../lib/api'
import { queryClient, useInfo } from '../lib/queries'

/** Anmeldung, oder beim allerersten Start die Einrichtung des Admins. */
export function LoginPage() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const info = useInfo()
  const setup = !!info.data?.setup
  // Der nächste Nutzer darf nichts vom vorherigen sehen. "me" bleibt, weil die App daran hängt.
  useEffect(() => queryClient.removeQueries({ predicate: (q) => !['me', 'info'].includes(String(q.queryKey[0])) }), [])
  if (info.isPending) return <main className="login"><Loading /></main>
  return (
    <main className="login">
      <form onSubmit={async (e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const [username, password] = [form.get('username'), form.get('password')]
        if (setup && password !== form.get('repeat')) return setError('Die Passwörter sind verschieden')
        setBusy(true)
        setError('')
        try {
          const me = await api.post<Me>(setup ? '/api/setup' : '/api/login', { username, password })
          queryClient.setQueryData(['me'], me)
          void queryClient.invalidateQueries({ queryKey: ['info'] })
        } catch (err) {
          setError((err as Error).message)
          setBusy(false)
          void info.refetch()
        }
      }}>
        <Logo size={56} intro />
        <h1>{setup ? 'Willkommen bei Plattenkiste' : 'Bei Plattenkiste anmelden'}</h1>
        <p className="muted">{setup ? 'Leg zuerst dein Admin-Konto an. Weitere Nutzer kommen danach.' : info.data?.source === 'navidrome' ? 'Mit deinem Navidrome-Konto' : 'Mit deinem Konto auf diesem Server'}</p>
        {error && <p key={error} className="form-error shake" role="alert">{error}</p>}
        <label>Benutzername<input name="username" autoComplete="username" autoCapitalize="none" maxLength={40} required /></label>
        <label>Passwort<input name="password" type="password" autoComplete={setup ? 'new-password' : 'current-password'} minLength={setup ? 8 : undefined} required /></label>
        {setup && <label>Passwort wiederholen<input name="repeat" type="password" autoComplete="new-password" required /></label>}
        <button className="pill accent" disabled={busy}>{busy ? 'Moment…' : setup ? 'Konto anlegen' : 'Anmelden'}</button>
      </form>
    </main>
  )
}
