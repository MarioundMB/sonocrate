import { useMutation } from '@tanstack/react-query'
import type { FormEvent } from 'react'
import { api, type ImportResult } from '../lib/api'
import { queryClient } from '../lib/queries'
import { toast } from '../lib/ui'
import { tr } from '../lib/i18n'

const values = (e: FormEvent<HTMLFormElement>) => Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>

export function PasswordCard() {
  const save = useMutation({ mutationFn: (v: Record<string, string>) => api.post('/api/password', { old: v.old, password: v.password }) })
  return (
    <section className="set-card">
      <h2>{tr('Passwort ändern')}</h2>
      <form className="set-form" onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        await save.mutateAsync(values(e)).then(() => { form.reset(); toast(tr('Passwort geändert. Andere Geräte sind abgemeldet.')) }, () => {})
      }}>
        <label>{tr('Altes Passwort')}<input name="old" type="password" autoComplete="current-password" required /></label>
        <label>{tr('Neues Passwort')}<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        <button className="pill solid" disabled={save.isPending}>{tr('Ändern')}</button>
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
      <h2>{tr('Aus Navidrome übernehmen')}</h2>
      <p className="muted">{tr('Holt deine Playlists, Favoriten und Hörzähler. Du kannst das gefahrlos wiederholen, in Navidrome ändert sich nichts.')}</p>
      <form className="set-form" onSubmit={(e) => { e.preventDefault(); run.mutate(values(e)) }}>
        <label>{tr('Navidrome-Benutzer')}<input name="username" autoCapitalize="none" autoComplete="off" required /></label>
        <label>{tr('Navidrome-Passwort')}<input name="password" type="password" autoComplete="off" required /></label>
        <button className="pill solid" disabled={run.isPending}>{run.isPending ? tr('Übernehme…') : tr('Übernehmen')}</button>
      </form>
      {run.error && <p className="form-error" role="alert">{run.error.message}</p>}
      {r && (
        <div role="status">
          <p>{tr('{0} Playlists, {1} Favoriten und Zähler für {2} Songs übernommen.{3}', r.playlists, r.stars, r.plays, r.skipped > 0 && tr(' {0} Playlists gab es schon.', r.skipped))}</p>
          {r.missing.length > 0 && (
            <details className="set-details"><summary>{tr('{0} Songs nicht gefunden', r.missing.length)}</summary><ul>{r.missing.slice(0, 200).map((m) => <li key={m}>{m}</li>)}</ul></details>
          )}
        </div>
      )}
    </section>
  )
}
