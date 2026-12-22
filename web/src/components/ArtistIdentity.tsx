import { useMutation, useQuery } from '@tanstack/react-query'
import { Check, Search } from 'lucide-react'
import { useState } from 'react'
import { api } from '../lib/api'
import { queryClient } from '../lib/queries'
import { toast } from '../lib/ui'
import { Cover, ErrorNote, Loading } from './bits'

interface Candidate { id: string; name: string; note?: string; cover?: string; source: 'MusicBrainz' | 'Deezer' }
interface Identity { name: string; current: string | null; byHand: boolean; items: Candidate[] }

/** Legt fest, wer ein Künstler wirklich ist. Danach richten sich „Was fehlt mir?“, Anfragen und sein Bild. */
export function ArtistIdentity({ id, done }: { id: string; done: (chosen: string | null) => void }) {
  const [query, setQuery] = useState('')
  const url = `/api/artists/${id}/identity`
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ['covers', id, 'identitaet', query], retry: false, staleTime: 0, queryFn: () => api.get<Identity>(`${url}${query ? `?query=${encodeURIComponent(query)}` : ''}`),
  })
  const save = useMutation({
    mutationFn: (chosen: string | null) => (chosen ? api.put(url, { id: chosen }) : api.del(url)),
    onSuccess: (_r, chosen) => { toast(chosen ? 'Zugeordnet' : 'Wird wieder von selbst zugeordnet'); void queryClient.invalidateQueries(); done(chosen) },
  })
  return (
    <>
      <p className="muted">Welcher ist der richtige? Danach richtet sich, was unter „Was fehlt mir?“ steht.</p>
      <form className="picker-search" onSubmit={(e) => { e.preventDefault(); setQuery(String(new FormData(e.currentTarget).get('q')).trim()) }}>
        <input name="q" type="search" enterKeyHint="search" aria-label="Anderer Name oder Link" placeholder="Anderer Name oder Link" />
        <button className="pill" aria-label="Suchen"><Search size={18} /></button>
      </form>
      {save.error && <p className="form-error" role="alert">{save.error.message}</p>}
      {error ? <ErrorNote error={error} retry={() => refetch()} /> : isPending ? <Loading />
        : !data.items.length ? <p className="muted">Niemand gefunden. Du kannst auch den Link zur Künstlerseite bei MusicBrainz oder Deezer einfügen.</p>
        : <ul className="names who">{data.items.map((c) => <Row key={c.id} artist={id} c={c} current={data.current === c.id} busy={save.isPending} pick={() => save.mutate(c.id)} />)}</ul>}
      {data?.byHand && <button className="pill" disabled={save.isPending} onClick={() => save.mutate(null)}>Wieder von selbst zuordnen</button>}
    </>
  )
}

function Row({ artist, c, current, busy, pick }: { artist: string; c: Candidate; current: boolean; busy: boolean; pick: () => void }) {
  // Der Name allein reicht bei Namensvettern nicht. Die eigenen Alben verraten den Richtigen.
  const { data, isPending } = useQuery({
    queryKey: ['covers', artist, 'passt', c.id], retry: false, staleTime: 10 * 60_000,
    queryFn: () => api.get<{ total: number; own: number; matches: string[]; albums: string[] }>(`/api/artists/${artist}/identity/check?candidate=${encodeURIComponent(c.id)}`),
  })
  const n = data?.matches.length ?? 0
  return (
    <li><Cover src={c.cover} round /><span className="text"><b>{c.name}</b><small>{[c.source, c.note].filter(Boolean).join(' · ')}</small>
      <small className={n ? 'fits' : ''}>{isPending ? 'Vergleiche Alben…' : !data ? 'Alben gerade nicht abrufbar' : n ? `${n} von ${data.own} deiner Alben ${n === 1 ? 'passt' : 'passen'}: ${data.matches.slice(0, 2).join(', ')}` : data.total ? `Keins deiner Alben. Hat z. B. ${data.albums.join(', ')}` : 'Keine Alben eingetragen'}</small></span>
      {current ? <span className="done"><Check size={16} />Aktuell</span> : <button className="pill" disabled={busy} aria-label={`${c.name} von ${c.source} auswählen`} onClick={pick}>Der ist es</button>}</li>
  )
}
