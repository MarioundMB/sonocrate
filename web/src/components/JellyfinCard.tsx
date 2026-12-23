import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api, ApiError, type JellyfinStatus, type Me } from '../lib/api'
import { applyMe, queryClient } from '../lib/queries'
import { toast, toastError } from '../lib/ui'
import { tr } from '../lib/i18n'

const useJellyfin = () => useQuery({ queryKey: ['jellyfin'], staleTime: 0, queryFn: () => api.get<JellyfinStatus>('/api/jellyfin') })
const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['jellyfin'] }), queryClient.invalidateQueries({ queryKey: ['me'] })])
const values = (form: HTMLFormElement) => Object.fromEntries(new FormData(form)) as Record<string, string>

/** Im Profil: das eigene Jellyfin-Konto verbinden. Ohne eingerichtetes Jellyfin sieht nur ein Admin einen Hinweis. */
export function JellyfinLink({ me }: { me: Me }) {
  const { data } = useJellyfin()
  const drop = useMutation({ mutationFn: () => api.del('/api/jellyfin/link'), onSuccess: () => { toast(tr('Jellyfin getrennt')); void refresh() }, onError: toastError })
  if (!data || (!data.available && !me.isAdmin)) return null
  const { account } = data
  return (
    <section className="set-card">
      <div className="set-head"><h2>Jellyfin</h2>
        {account && <button className="pill" disabled={drop.isPending} onClick={() => { if (confirm(tr('Jellyfin trennen? Name und Bild bleiben hier und dort, wie sie sind.'))) drop.mutate() }}>{tr('Trennen')}</button>}</div>
      {!data.available ? <p className="muted">{tr('Trag zuerst unter „Server und Nutzer“ die Adresse deines Jellyfin ein. Danach kann jeder sein Konto verbinden.')}</p>
        : account && !account.lost ? (
          <>
            <p>{tr('Verbunden mit „{0}“.', account.name)}</p>
            <p className="muted">{tr('Änderst du dein Bild hier, ändert es sich auch in Jellyfin, und umgekehrt.')}</p>
            {account.error && <p className="hint" role="status">{account.error}{account.pending && ` ${tr('Sonocrate versucht es von allein weiter.')}`}</p>}
          </>
        ) : <>{account?.error && <p className="hint" role="status">{account.error}</p>}<Connect /></>}
    </section>
  )
}

function Connect() {
  const [byPassword, setByPassword] = useState(false)
  const [code, setCode] = useState<string>()
  const linked = () => { setCode(undefined); toast(tr('Jellyfin verbunden')); void refresh() }
  const quick = useMutation({ mutationFn: () => api.post<{ code: string }>('/api/jellyfin/quick'), onSuccess: (r) => setCode(r.code), onError: (e) => { toastError(e); if (e instanceof ApiError && e.status === 409) setByPassword(true) } })
  const login = useMutation({ mutationFn: (v: Record<string, string>) => api.post<Me>('/api/jellyfin/link', v), onSuccess: (me) => { applyMe(me); linked() } })
  useEffect(() => {
    if (!code) return
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    const ask = async () => {
      const r = await api.post<{ done: boolean }>('/api/jellyfin/quick/check').catch((err: Error) => err)
      if (stop) return
      if (r instanceof ApiError && r.status === 410) { setCode(undefined); return toastError(r) }
      if (!(r instanceof Error) && r.done) return linked()
      timer = setTimeout(ask, 3000)
    }
    timer = setTimeout(ask, 3000)
    return () => { stop = true; clearTimeout(timer) }
  }, [code])
  return (
    <>
      <p className="muted">{tr('Übernimmt Name und Profilbild aus Jellyfin und hält das Bild danach auf beiden Seiten gleich.')}</p>
      {code ? (
        <>
          <output className="quick-code" aria-label={tr('Code für Jellyfin')}>{code}</output>
          <p>{tr('Öffne Jellyfin, tippe oben rechts auf dein Profil, dann auf „Quick Connect“, und gib den Code ein. Hier geht es danach von allein weiter.')}</p>
          <button className="pill" onClick={() => setCode(undefined)}>{tr('Abbrechen')}</button>
        </>
      ) : byPassword ? (
        <>
          <form className="set-form" onSubmit={(e) => { e.preventDefault(); login.mutate(values(e.currentTarget)) }}>
            <label>{tr('Jellyfin-Benutzer')}<input name="username" autoCapitalize="none" autoComplete="off" required /></label>
            <label>{tr('Jellyfin-Passwort')}<input name="password" type="password" autoComplete="off" required /></label>
            <button className="pill solid" disabled={login.isPending}>{login.isPending ? tr('Verbinde…') : tr('Verbinden')}</button>
          </form>
          <p className="muted">{tr('Sonocrate speichert dein Passwort nicht.')}</p>
          {login.error && <p className="form-error" role="alert">{login.error.message}</p>}
        </>
      ) : (
        <div className="profile-actions">
          <button className="pill accent" disabled={quick.isPending} onClick={() => quick.mutate()}>{tr('Mit Code verbinden')}</button>
          <button className="pill" onClick={() => setByPassword(true)}>{tr('Mit Passwort')}</button>
        </div>
      )}
    </>
  )
}

/** Auf der Server-Seite: welches Jellyfin gemeint ist. Das legt nur ein Admin fest. */
export function JellyfinCard() {
  const { data } = useJellyfin()
  const save = useMutation({
    mutationFn: (v: Record<string, string>) => api.put<{ name: string; version: string }>('/api/jellyfin', v),
    onSuccess: (r) => { toast(tr('Jellyfin „{0}“ gefunden, Version {1}', r.name, r.version)); void refresh() },
  })
  const drop = useMutation({ mutationFn: () => api.del('/api/jellyfin'), onSuccess: () => { toast(tr('Jellyfin getrennt')); void refresh() }, onError: toastError })
  if (!data) return null
  return (
    <section className="set-card">
      <div className="set-head"><h2>Jellyfin</h2>
        {data.available && <button className="pill" disabled={drop.isPending} onClick={() => { if (confirm(tr('Jellyfin trennen? Die Verbindungen aller Nutzer enden. Namen und Bilder bleiben.'))) drop.mutate() }}>{tr('Trennen')}</button>}</div>
      <p className="muted">{tr('Optional. Danach kann jeder in seinem Profil sein Jellyfin-Konto verbinden und bekommt Name und Bild von dort.')}</p>
      <form className="set-form" key={data.url} onSubmit={(e) => { e.preventDefault(); save.mutate(values(e.currentTarget)) }}>
        <label>{tr('Adresse')}<input name="url" defaultValue={data.url} inputMode="url" autoCapitalize="none" autoComplete="off" placeholder="http://192.168.0.10:8096" required /></label>
        <button className="pill solid" disabled={save.isPending}>{save.isPending ? tr('Prüfe…') : tr('Prüfen und speichern')}</button>
      </form>
      {save.error && <p className="form-error" role="alert">{save.error.message}</p>}
    </section>
  )
}
