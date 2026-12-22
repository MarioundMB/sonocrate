import { useMutation, useQuery } from '@tanstack/react-query'
import { Search, Speaker } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { api } from '../lib/api'
import { queryClient } from '../lib/queries'
import { toastError } from '../lib/ui'
import { tr } from '../lib/i18n'

interface Found { id: string; name: string; type: 'cast' | 'dlna'; added?: boolean }
const TYPE = { cast: 'Google Cast', dlna: 'DLNA' }

/** Lautsprecher im Heimnetz. Erst was hier freigegeben ist, taucht in der Geräteauswahl auf. */
export function SpeakersCard() {
  const box = useRef<HTMLElement>(null)
  const { hash } = useLocation()
  const { data } = useQuery({ queryKey: ['speakers'], staleTime: 0, queryFn: () => api.get<{ items: Found[]; address: string | null }>('/api/speakers') })
  const search = useMutation({ mutationFn: () => api.post<{ items: Found[] }>('/api/speakers/search') })
  const change = useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => (on ? api.post('/api/speakers', { id }) : api.del(`/api/speakers/${id}`)),
    onError: toastError, onSettled: () => queryClient.invalidateQueries({ queryKey: ['speakers'] }),
  })
  useEffect(() => { if (data && hash === '#lautsprecher') box.current?.scrollIntoView({ block: 'center' }) }, [!!data, hash])
  if (!data) return null
  const saved = new Set(data.items.map((s) => s.id))
  const list = [...data.items, ...(search.data?.items ?? []).filter((s) => !saved.has(s.id))]
  return (
    <section className="set-card" ref={box}>
      <h2>{tr('Lautsprecher im WLAN')}</h2>
      <p className="muted">{tr('Google Cast (Chromecast, Nest, viele Fernseher) und DLNA (etwa Sonos und AV-Receiver). Was du freigibst, können alle Nutzer in der Geräteauswahl benutzen.')}</p>
      {list.length > 0 && <ul className="names">{list.map((s) => (
        <li key={s.id}><Speaker size={22} aria-hidden="true" /><span className="text"><b>{s.name}</b><small>{TYPE[s.type]}</small></span>
          <button className="pill" disabled={change.isPending} aria-label={`${s.name} ${saved.has(s.id) ? tr('entfernen') : tr('freigeben')}`} onClick={() => change.mutate({ id: s.id, on: !saved.has(s.id) })}>{saved.has(s.id) ? tr('Entfernen') : tr('Freigeben')}</button></li>
      ))}</ul>}
      {search.error && <p className="form-error" role="alert">{search.error.message}</p>}
      {search.data && !search.data.items.length && <p className="muted">{tr('Nichts gefunden. Sind die Lautsprecher an und im selben Netz wie der Server?')}</p>}
      <button className="pill" disabled={search.isPending || !data.address} onClick={() => search.mutate()}><Search size={16} />{search.isPending ? tr('Suche, das dauert etwa 10 Sekunden…') : tr('Im Heimnetz suchen')}</button>
      {!data.address && <p className="muted">{tr('Trag zuerst darüber die Adresse im Heimnetz ein. Von dort holen sich die Lautsprecher die Musik.')}</p>}
    </section>
  )
}
