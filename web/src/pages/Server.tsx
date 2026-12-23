import { useMutation } from '@tanstack/react-query'
import { KeyRound, RefreshCw, Trash2, UserPlus } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { BackHead } from '../components/BackHead'
import { ErrorNote, Loading } from '../components/bits'
import { InviteBox } from '../components/InviteBox'
import { FoldersCard } from '../components/FoldersCard'
import { InboxCard } from '../components/InboxCard'
import { OnlineCard } from '../components/OnlineCard'
import { LocalCard } from '../components/LocalCard'
import { Avatar } from '../components/Avatar'
import { JellyfinCard } from '../components/JellyfinCard'
import { LidarrCard } from '../components/LidarrCard'
import { SpeakersCard } from '../components/SpeakersCard'
import { Toggle } from '../components/Sound'
import { api, type LibraryStatus, type UserRow } from '../lib/api'
import { queryClient, useLibraryStatus, useMe, useUsers } from '../lib/queries'
import { toast, toastError } from '../lib/ui'
import { comma, locale, tr } from '../lib/i18n'

const nr = (n: number) => n.toLocaleString(locale)
const size = (b: number) => comma((b >= 1e12 ? tr('{0} TB', (b / 1e12).toFixed(2)) : b >= 1e9 ? tr('{0} GB', (b / 1e9).toFixed(1)) : tr('{0} MB', Math.round(b / 1e6))))
const length = (s: number) => (s >= 172_800 ? tr('{0} Tage', nr(Math.round(s / 86_400))) : s >= 7200 ? tr('{0} Std.', nr(Math.round(s / 3600))) : tr('{0} Min.', Math.round(s / 60)))

export function ServerPage() {
  const me = useMe().data
  const own = me?.source === 'eigen'
  const demo = !!me?.demo
  const { data, isPending, error, refetch } = useLibraryStatus(own)
  return (
    <div className="page settings">
      <BackHead>{tr('Server')}</BackHead>
      {!own ? null : error ? <ErrorNote error={error} retry={() => refetch()} /> : isPending ? <Loading as="list" /> : <><LibraryCard status={data} /><FoldersCard folders={data.folders} />{data.folders.length > 0 && <InboxCard folders={data.folders} />}{data.online && <OnlineCard options={data.online} status={data} />}</>}
      <LidarrCard />
      {own && !demo && <JellyfinCard />}
      <LocalCard />
      {own && <SpeakersCard />}
      {own && <UsersCard />}
      {own && <SetupCard />}
    </div>
  )
}

function SetupCard() {
  return (
    <section className="set-card">
      <h2>{tr('Einrichtung')}</h2>
      <p className="muted">{tr('Führt dich noch einmal durch die wichtigsten Einstellungen. Was du schon eingestellt hast, bleibt.')}</p>
      <Link className="pill" to="/einrichtung">{tr('Einrichtung öffnen')}</Link>
    </section>
  )
}

export function LibraryCard({ status: s }: { status: LibraryStatus }) {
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
        <h2>{tr('Bibliothek')}</h2>
        <button className="pill" disabled={s.scanning || scan.isPending} onClick={() => scan.mutate()}><RefreshCw size={16} className={s.scanning ? 'spinning' : ''} />{s.scanning ? tr('Liest ein…') : tr('Jetzt einlesen')}</button>
      </div>
      {s.error && <p className="form-error" role="alert">{s.error}</p>}
      <dl className="stats">
        {[[tr('Songs'), nr(s.songs)], [tr('Alben'), nr(s.albums)], [tr('Künstler|mehrere'), nr(s.artists)], [tr('Spielzeit'), length(s.duration)], [tr('Größe'), size(s.size)]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      {s.scanning && s.total > 0 && (
        <div className="scan" role="progressbar" aria-label={tr('Einlesen')} aria-valuemin={0} aria-valuemax={s.total} aria-valuenow={s.done}>
          <i style={{ transform: `scaleX(${s.done / s.total})` }} /><span>{tr('{0} von {1} neuen Dateien', nr(s.done), nr(s.total))}</span>
        </div>
      )}
      {!s.scanning && s.lastScan && <p className="muted">{tr('Zuletzt eingelesen: {0}', new Date(s.lastScan).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }))}</p>}
      {s.missing > 0 && <p className="muted">{tr('{0} Songs fehlen gerade in deinen Musikordnern. Ihre Playlist-Plätze und Favoriten bleiben gemerkt.', nr(s.missing))}</p>}
      {s.broken.length > 0 && (
        <details className="set-details"><summary>{tr('{0} Dateien ließen sich nicht lesen', s.broken.length)}</summary>
          <ul>{s.broken.map((b) => <li key={b.path}>{b.path}<small> {b.reason}</small></li>)}</ul></details>
      )}
    </section>
  )
}

export function UsersCard() {
  const me = useMe().data
  const { data, error } = useUsers(true)
  const done = () => queryClient.invalidateQueries({ queryKey: ['users'] })
  const add = useMutation({ mutationFn: (v: Record<string, unknown>) => api.post('/api/users', v), onSuccess: done })
  const act = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onError: toastError, onSettled: done })
  const url = (u: UserRow) => `/api/users/${encodeURIComponent(u.username)}`
  return (
    <section className="set-card">
      <h2>{tr('Nutzer')}</h2>
      {error && <p className="form-error" role="alert">{error.message}</p>}
      <div>
        {(data ?? []).map((u) => {
          const self = u.username === me?.username
          return (
            <div className="set-row user-row" key={u.username}>
              <Avatar of={u} />
              <span className="text"><b>{u.username}{self && tr(' (du)')}</b><small>{u.name && u.name !== u.username && `${u.name} · `}{u.isAdmin ? tr('Admin') : tr('Hörer')}{u.email && ` · ${u.email}`}</small></span>
              <span className="row-actions">
                <Toggle on={u.isAdmin} label={tr('{0} ist Admin', u.username)} onChange={(isAdmin) => act.mutate(() => api.post(url(u), { isAdmin }).then(() => { if (self) void queryClient.invalidateQueries({ queryKey: ['me'] }) }))} />
                {!self && (
                  <>
                    <button className="icon-btn" aria-label={tr('Neues Passwort für {0}', u.username)} onClick={() => {
                      const password = prompt(tr('Neues Passwort für {0} (mindestens 8 Zeichen)', u.username))
                      if (password) act.mutate(() => api.post(url(u), { password }).then(() => toast(tr('Passwort gesetzt'))))
                    }}><KeyRound size={18} /></button>
                    <button className="icon-btn" aria-label={tr('{0} löschen', u.username)} onClick={() => {
                      if (confirm(tr('{0} löschen? Playlists und Favoriten dieses Nutzers gehen verloren.', u.username))) act.mutate(() => api.del(url(u)))
                    }}><Trash2 size={18} /></button>
                  </>
                )}
              </span>
            </div>
          )
        })}
      </div>
      <InviteBox />
      <h3>{tr('Selbst anlegen')}</h3>
      <form className="set-form" onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        const v = Object.fromEntries(new FormData(form))
        await add.mutateAsync(v).then(() => { form.reset(); toast(tr('Nutzer angelegt')) }, () => {})
      }}>
        <label>{tr('Name')}<input name="username" autoCapitalize="none" autoComplete="off" maxLength={40} required /></label>
        <label>{tr('Passwort')}<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        <button className="pill solid" disabled={add.isPending}><UserPlus size={16} />{tr('Anlegen')}</button>
      </form>
      {add.error && <p className="form-error" role="alert">{add.error.message}</p>}
    </section>
  )
}
