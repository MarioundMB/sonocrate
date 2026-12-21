import { useMutation } from '@tanstack/react-query'
import type { FormEvent } from 'react'
import { api, type ImportResult } from '../lib/api'
import { queryClient } from '../lib/queries'
import { toast } from '../lib/ui'

const values = (e: FormEvent<HTMLFormElement>) => Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>

export function PasswordCard() {
  const save = useMutation({ mutationFn: (v: Record<string, string>) => api.post('/api/password', { old: v.old, password: v.password }) })
  return (
    <section className="set-card">
      <h2>Passwort ändern</h2>
      <form className="set-form" onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        await save.mutateAsync(values(e)).then(() => { form.reset(); toast('Passwort geändert. Andere Geräte sind abgemeldet.') }, () => {})
      }}>
        <label>Altes Passwort<input name="old" type="password" autoComplete="current-password" required /></label>
        <label>Neues Passwort<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        <button className="pill solid" disabled={save.isPending}>Ändern</button>
      </form>
      {save.error && <p className="form-error" role="alert">{save.error.message}</p>}
    </section>
  )
}

export function ImportCard() {
  const run = useMutation({
    mutationFn: (v: Record<string, string>) => api.post<ImportResult>('/api/import', v),
    onSuccess: () => queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' }),
  })
  const r = run.data
  return (
    <section className="set-card">
      <h2>Aus Navidrome übernehmen</h2>
      <p className="muted">Holt deine Playlists, Favoriten und Hörzähler. Du kannst das gefahrlos wiederholen, in Navidrome ändert sich nichts.</p>
      <form className="set-form" onSubmit={(e) => { e.preventDefault(); run.mutate(values(e)) }}>
        <label>Navidrome-Benutzer<input name="username" autoCapitalize="none" autoComplete="off" required /></label>
        <label>Navidrome-Passwort<input name="password" type="password" autoComplete="off" required /></label>
        <button className="pill solid" disabled={run.isPending}>{run.isPending ? 'Übernehme…' : 'Übernehmen'}</button>
      </form>
      {run.error && <p className="form-error" role="alert">{run.error.message}</p>}
      {r && (
        <div role="status">
          <p>{r.playlists} Playlists, {r.stars} Favoriten und Zähler für {r.plays} Songs übernommen.{r.skipped > 0 && ` ${r.skipped} Playlists gab es schon.`}</p>
          {r.missing.length > 0 && (
            <details className="set-details"><summary>{r.missing.length} Songs nicht gefunden</summary><ul>{r.missing.slice(0, 200).map((m) => <li key={m}>{m}</li>)}</ul></details>
          )}
        </div>
      )}
    </section>
  )
}
