import { useMutation } from '@tanstack/react-query'
import { KeyRound, RefreshCw, Trash2, UserPlus } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { ErrorNote, Loading } from '../components/bits'
import { FoldersCard } from '../components/FoldersCard'
import { InboxCard } from '../components/InboxCard'
import { OnlineCard } from '../components/OnlineCard'
import { LocalCard } from '../components/LocalCard'
import { LidarrCard } from '../components/LidarrCard'
import { SpeakersCard } from '../components/SpeakersCard'
import { Toggle } from '../components/Sound'
import { api, type LibraryStatus, type UserRow } from '../lib/api'
import { queryClient, useLibraryStatus, useMe, useUsers } from '../lib/queries'
import { toast, toastError } from '../lib/ui'

const nr = (n: number) => n.toLocaleString('de-DE')
const size = (b: number) => (b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`).replace('.', ',')
const length = (s: number) => (s >= 172_800 ? `${nr(Math.round(s / 86_400))} Tage` : s >= 7200 ? `${nr(Math.round(s / 3600))} Std.` : `${Math.round(s / 60)} Min.`)

export function ServerPage() {
  const own = useMe().data?.source === 'eigen'
  const { data, isPending, error, refetch } = useLibraryStatus(own)
  return (
    <div className="page settings">
      <h1 className="page-title">Server</h1>
      {!own ? null : error ? <ErrorNote error={error} retry={() => refetch()} /> : isPending ? <Loading as="list" /> : <><LibraryCard status={data} /><FoldersCard folders={data.folders} />{data.folders.length > 0 && <InboxCard folders={data.folders} />}{data.online && <OnlineCard options={data.online} status={data} />}</>}
      <LidarrCard />
      <LocalCard />
      {own && <SpeakersCard />}
      {own && <UsersCard />}
    </div>
  )
}

function LibraryCard({ status: s }: { status: LibraryStatus }) {
  const was = useRef(s.scanning)
  useEffect(() => {
    // Nach dem Scan soll neue Musik überall sofort auftauchen.
    if (was.current && !s.scanning) void queryClient.invalidateQueries({ predicate: (q) => !['me', 'library', 'users'].includes(String(q.queryKey[0])) })
    was.current = s.scanning
  }, [s.scanning])
  const scan = useMutation({
    mutationFn: () => api.post('/api/library/scan'), onError: toastError,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['library'] }),
  })
  return (
    <section className="set-card">
      <div className="set-head">
        <h2>Bibliothek</h2>
        <button className="pill" disabled={s.scanning || scan.isPending} onClick={() => scan.mutate()}><RefreshCw size={16} className={s.scanning ? 'spinning' : ''} />{s.scanning ? 'Liest ein…' : 'Jetzt einlesen'}</button>
      </div>
      {s.error && <p className="form-error" role="alert">{s.error}</p>}
      <dl className="stats">
        {[['Songs', nr(s.songs)], ['Alben', nr(s.albums)], ['Künstler', nr(s.artists)], ['Spielzeit', length(s.duration)], ['Größe', size(s.size)]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      {s.scanning && s.total > 0 && (
        <div className="scan" role="progressbar" aria-label="Einlesen" aria-valuemin={0} aria-valuemax={s.total} aria-valuenow={s.done}>
          <i style={{ transform: `scaleX(${s.done / s.total})` }} /><span>{nr(s.done)} von {nr(s.total)} neuen Dateien</span>
        </div>
      )}
      {!s.scanning && s.lastScan && <p className="muted">Zuletzt eingelesen: {new Date(s.lastScan).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}</p>}
      {s.missing > 0 && <p className="muted">{nr(s.missing)} Songs fehlen gerade in deinen Musikordnern. Ihre Playlist-Plätze und Favoriten bleiben gemerkt.</p>}
      {s.broken.length > 0 && (
        <details className="set-details"><summary>{s.broken.length} Dateien ließen sich nicht lesen</summary>
          <ul>{s.broken.map((b) => <li key={b.path}>{b.path}<small> {b.reason}</small></li>)}</ul></details>
      )}
    </section>
  )
}

function UsersCard() {
  const me = useMe().data
  const { data, error } = useUsers(true)
  const done = () => queryClient.invalidateQueries({ queryKey: ['users'] })
  const add = useMutation({ mutationFn: (v: Record<string, unknown>) => api.post('/api/users', v), onSuccess: done })
  const act = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onError: toastError, onSettled: done })
  const url = (u: UserRow) => `/api/users/${encodeURIComponent(u.username)}`
  return (
    <section className="set-card">
      <h2>Nutzer</h2>
      {error && <p className="form-error" role="alert">{error.message}</p>}
      <div>
        {(data ?? []).map((u) => {
          const self = u.username === me?.username
          return (
            <div className="set-row user-row" key={u.username}>
              <span><b>{u.username}{self && ' (du)'}</b><small>{u.isAdmin ? 'Admin' : 'Hörer'}</small></span>
              <span className="row-actions">
                <Toggle on={u.isAdmin} label={`${u.username} ist Admin`} onChange={(isAdmin) => act.mutate(() => api.post(url(u), { isAdmin }).then(() => { if (self) void queryClient.invalidateQueries({ queryKey: ['me'] }) }))} />
                {!self && (
                  <>
                    <button className="icon-btn" aria-label={`Neues Passwort für ${u.username}`} onClick={() => {
                      const password = prompt(`Neues Passwort für ${u.username} (mindestens 8 Zeichen)`)
                      if (password) act.mutate(() => api.post(url(u), { password }).then(() => toast('Passwort gesetzt')))
                    }}><KeyRound size={18} /></button>
                    <button className="icon-btn" aria-label={`${u.username} löschen`} onClick={() => {
                      if (confirm(`${u.username} löschen? Playlists und Favoriten dieses Nutzers gehen verloren.`)) act.mutate(() => api.del(url(u)))
                    }}><Trash2 size={18} /></button>
                  </>
                )}
              </span>
            </div>
          )
        })}
      </div>
      <form className="set-form" onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        const v = Object.fromEntries(new FormData(form))
        await add.mutateAsync(v).then(() => { form.reset(); toast('Nutzer angelegt') }, () => {})
      }}>
        <label>Name<input name="username" autoCapitalize="none" autoComplete="off" maxLength={40} required /></label>
        <label>Passwort<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        <button className="pill solid" disabled={add.isPending}><UserPlus size={16} />Anlegen</button>
      </form>
      {add.error && <p className="form-error" role="alert">{add.error.message}</p>}
    </section>
  )
}
