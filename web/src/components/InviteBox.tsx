import { useMutation, useQuery } from '@tanstack/react-query'
import { Copy, MailPlus, Share2, Smartphone, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from '../lib/api'
import { comma, locale, tr } from '../lib/i18n'
import { inviteLink, ownAddress } from '../lib/invite'
import { queryClient } from '../lib/queries'
import { isLocal } from '../lib/server'
import { toast, toastError } from '../lib/ui'

interface Invite { id: string; note: string | null; expires: number }
interface Answer { items: Invite[]; app: { size: number; at: number } | null }
const day = (ms: number) => new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'long' })

/** Einladungen verschicken und die Handy-App für Eingeladene bereitlegen. Nur für Admins. */
export function InviteBox() {
  const { data } = useQuery({ queryKey: ['invites'], staleTime: 0, queryFn: () => api.get<Answer>('/api/invites') })
  const [link, setLink] = useState<string>()
  const field = useRef<HTMLInputElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const done = () => queryClient.invalidateQueries({ queryKey: ['invites'] })
  const create = useMutation({ mutationFn: (note: string) => api.post<{ token: string }>('/api/invites', { note }), onSuccess: (r) => setLink(inviteLink(r.token)), onError: toastError, onSettled: done })
  const act = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onError: toastError, onSettled: done })
  const copy = async () => {
    try { await navigator.clipboard.writeText(link!); toast(tr('Kopiert')) } catch { field.current?.select(); toast(tr('Markiert. Kopier den Link jetzt von Hand.')) }
  }
  const home = isLocal(new URL(ownAddress() || location.origin).hostname)
  return (
    <div className="invites">
      <h3>{tr('Einladen')}</h3>
      <p className="muted">{tr('Schick jemandem einen Link. Er richtet sich damit sein Konto selbst ein, auf dem Handy direkt in der App. Jeder Link gilt einmal und sieben Tage lang.')}</p>
      {link ? (
        <div className="invite-link">
          <input ref={field} readOnly value={link} aria-label={tr('Einladungslink')} onFocus={(e) => e.target.select()} />
          {home && <p className="hint" role="note">{tr('Dieser Link geht nur in deinem Heimnetz. Öffne Sonocrate über deine Internet-Adresse, um Leute außerhalb einzuladen.')}</p>}
          <p className="muted">{tr('Der Link steht nur jetzt hier. Gib ihn nur der Person, die du einladen willst.')}</p>
          <span className="invite-buttons">
            {'share' in navigator && <button className="pill solid" onClick={() => void navigator.share({ title: 'Sonocrate', text: tr('Ich lade dich zu meinem Musikserver ein:'), url: link }).catch(() => {})}><Share2 size={16} />{tr('Teilen')}</button>}
            <button className="pill" onClick={() => void copy()}><Copy size={16} />{tr('Kopieren')}</button>
            <button className="pill" onClick={() => setLink(undefined)}>{tr('Fertig')}</button>
          </span>
        </div>
      ) : (
        <form className="set-form" onSubmit={(e) => { e.preventDefault(); create.mutate(String(new FormData(e.currentTarget).get('note'))) }}>
          <label>{tr('Für wen? (freiwillig)')}<input name="note" autoComplete="off" maxLength={60} /></label>
          <button className="pill solid" disabled={create.isPending}><MailPlus size={16} />{tr('Einladung erstellen')}</button>
        </form>
      )}
      {!!data?.items.length && (
        <ul className="setup-list" aria-label={tr('Offene Einladungen')}>{data.items.map((i) => (
          <li key={i.id}><span><b>{i.note ?? tr('Offene Einladung')}</b><small>{tr('Gilt bis {0}', day(i.expires))}</small></span>
            <button className="icon-btn" aria-label={tr('Einladung zurückziehen')} disabled={act.isPending} onClick={() => act.mutate(() => api.del(`/api/invites/${i.id}`))}><X size={18} /></button></li>
        ))}</ul>
      )}
      {data && (
        <div className="set-row"><span><b>{tr('App für Eingeladene')}</b><small>{data.app ? tr('Liegt bereit, {0} MB vom {1}.', comma((data.app.size / 1e6).toFixed(1)), day(data.app.at)) : tr('Leg hier die APK ab. Wer die App noch nicht hat, kann sie dann von deinem Server laden.')}</small></span>
          <span className="row-actions">
            <button className="pill" disabled={act.isPending} onClick={() => file.current?.click()}><Smartphone size={16} />{act.isPending ? tr('Lädt…') : data.app ? tr('Ersetzen') : tr('Auswählen')}</button>
            {data.app && <button className="icon-btn" aria-label={tr('App entfernen')} disabled={act.isPending} onClick={() => act.mutate(() => api.del('/api/app/android'))}><X size={18} /></button>}
          </span>
          <input ref={file} type="file" accept=".apk,.zip,application/vnd.android.package-archive,application/zip" hidden onChange={(e) => {
            const chosen = e.target.files?.[0]
            e.target.value = ''
            if (chosen) act.mutate(() => api.upload('/api/app/android', chosen).then(() => toast(tr('Die App liegt bereit'))))
          }} /></div>
      )}
    </div>
  )
}
