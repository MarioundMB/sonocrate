import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { albumCount, api, type ArtistNames as Names } from '../lib/api'
import { queryClient, useDebounced, useLibrarySearch } from '../lib/queries'
import { toast } from '../lib/ui'
import { Cover, ErrorNote, Loading } from './bits'
import { tr } from '../lib/i18n'

/** Legt Künstler zusammen, die unter mehreren Namen in der Bibliothek stehen. */
export function ArtistNames({ id, close }: { id: string; close: () => void }) {
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [other, setOther] = useState<{ id: string; name: string } | null>(null)
  const names = useQuery({ queryKey: ['covers', id, 'namen'], retry: false, staleTime: 0, queryFn: () => api.get<Names>(`/api/artists/${id}/names`) })
  const query = useDebounced(text.trim(), 250)
  const found = useLibrarySearch(query).data?.artist ?? []
  const merge = useMutation({
    mutationFn: (m: { from: string; into: string; name: string }) => api.post(`/api/artists/${m.from}/merge`, { into: m.into }),
    onSuccess: (_r, m) => {
      toast(tr('Steht jetzt alles unter {0}', m.name))
      close()
      if (m.into !== id) navigate(`/artist/${m.into}`, { replace: true })
      void queryClient.invalidateQueries()
    },
  })
  const split = useMutation({
    mutationFn: (alias: string) => api.del(`/api/artists/${alias}/merge`),
    onSuccess: () => { toast(tr('Wieder getrennt')); void queryClient.invalidateQueries() },
  })
  if (names.error) return <ErrorNote error={names.error} retry={() => names.refetch()} />
  if (names.isPending) return <Loading />
  const { name, aliases, suggestions } = names.data
  const failed = merge.error ?? split.error

  if (other) return (
    <div className="which">
      <p>{tr('Unter welchem Namen soll die Musik von {0} und {1} stehen?', name, other.name)}</p>
      {failed && <p className="form-error" role="alert">{failed.message}</p>}
      <button className="pill" disabled={merge.isPending} onClick={() => merge.mutate({ from: other.id, into: id, name })}>{name}</button>
      <button className="pill" disabled={merge.isPending} onClick={() => merge.mutate({ from: id, into: other.id, name: other.name })}>{other.name}</button>
      <button className="pill" disabled={merge.isPending} onClick={() => setOther(null)}>{tr('Abbrechen')}</button>
      <p className="muted">{tr('Deine Dateien bleiben, wie sie sind. Du kannst die beiden jederzeit wieder trennen.')}</p>
    </div>
  )
  const list = query ? found.filter((a) => a.id !== id).map((a) => ({ id: a.id, name: a.name, note: albumCount(a.albumCount ?? 0) }))
    : suggestions.map((s) => ({ id: s.id, name: s.name, note: s.sure ? tr('Laut MusicBrainz derselbe') : tr('Ähnlicher Name') }))
  return (
    <>
      {failed && <p className="form-error" role="alert">{failed.message}</p>}
      {aliases.length > 0 && <><h3>{tr('Gehört schon dazu')}</h3><ul className="names">{aliases.map((a) => (
        <li key={a.id}><span className="text"><b>{a.name}</b></span><button className="pill" disabled={split.isPending} aria-label={tr('{0} wieder trennen', a.name)} onClick={() => split.mutate(a.id)}>{tr('Trennen')}</button></li>
      ))}</ul></>}
      <p className="muted">{tr('Steht derselbe Künstler noch unter einem anderen Namen in deiner Bibliothek? Dann leg beide zusammen.')}</p>
      <div className="picker-search"><input type="search" aria-label={tr('Künstler suchen')} placeholder={tr('Künstler suchen')} value={text} onChange={(e) => setText(e.target.value)} /></div>
      {list.length > 0
        ? <ul className="names">{list.map((a) => (
            <li key={a.id}><Cover id={a.id} size={96} round /><span className="text"><b>{a.name}</b><small>{a.note}</small></span><button className="pill" aria-label={tr('Mit {0} zusammenlegen', a.name)} onClick={() => setOther(a)}>{tr('Zusammenlegen')}</button></li>
          ))}</ul>
        : <p className="muted">{query ? tr('Niemand gefunden.') : tr('Kein Vorschlag. Such den anderen Namen oben.')}</p>}
    </>
  )
}
