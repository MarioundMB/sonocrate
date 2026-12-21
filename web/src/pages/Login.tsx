import { useEffect, useState } from 'react'
import { Logo } from '../components/bits'
import { api, type Me } from '../lib/api'
import { queryClient } from '../lib/queries'

export function LoginPage() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Der nächste Nutzer darf nichts vom vorherigen sehen. "me" bleibt, weil die App daran hängt.
  useEffect(() => queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' }), [])
  return (
    <main className="login">
      <form onSubmit={async (e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        setBusy(true)
        setError('')
        try {
          const me = await api.post<Me>('/api/login', { username: form.get('username'), password: form.get('password') })
          queryClient.setQueryData(['me'], me)
        } catch (err) {
          setError((err as Error).message)
          setBusy(false)
        }
      }}>
        <Logo size={56} intro />
        <h1>Bei Plattenkiste anmelden</h1>
        <p className="muted">Mit deinem Navidrome-Konto</p>
        {error && <p key={error} className="form-error shake" role="alert">{error}</p>}
        <label>Benutzername<input name="username" autoComplete="username" autoCapitalize="none" required /></label>
        <label>Passwort<input name="password" type="password" autoComplete="current-password" required /></label>
        <button className="pill accent" disabled={busy}>{busy ? 'Moment…' : 'Anmelden'}</button>
      </form>
    </main>
  )
}
