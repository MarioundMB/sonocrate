import { ChevronRight, Server, X } from 'lucide-react'
import { useState } from 'react'
import { Logo } from '../components/bits'
import { connect, findServer, forget, hostOf, servers } from '../lib/server'

/** Erster Bildschirm der Handy-App: Welcher Server soll es sein? */
export function ConnectPage() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [list, setList] = useState(servers())
  return (
    <main className="login">
      <form onSubmit={async (e) => {
        e.preventDefault()
        const url = String(new FormData(e.currentTarget).get('url'))
        setBusy(true)
        setError('')
        try {
          connect(await findServer(url))
        } catch (err) {
          setError((err as Error).message)
          setBusy(false)
        }
      }}>
        <Logo size={56} intro />
        <h1>Mit deinem Server verbinden</h1>
        <p className="muted">Sonocrate spielt die Musik von deinem eigenen Server.</p>
        {error && <p key={error} className="form-error shake" role="alert">{error}</p>}
        {list.length > 0 && (
          <ul className="servers">
            {list.map((s) => (
              <li key={s.url}>
                <button type="button" className="server" onClick={() => connect(s.url)}>
                  <Server size={20} /><span><b>{hostOf(s.url)}</b>{s.username && <small>{s.username}</small>}</span><ChevronRight size={18} />
                </button>
                <button type="button" className="icon-btn" aria-label={`${hostOf(s.url)} entfernen`} onClick={() => { forget(s.url); setList([...servers()]) }}><X size={18} /></button>
              </li>
            ))}
          </ul>
        )}
        <label>Adresse<input name="url" type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="musik.example.de" required /></label>
        <button className="pill accent" disabled={busy}>{busy ? 'Suche Server…' : 'Verbinden'}</button>
      </form>
    </main>
  )
}
