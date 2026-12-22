import { useMutation } from '@tanstack/react-query'
import { Check, Plus } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api, ApiError, type LookupItem, type MusicRequest } from '../lib/api'
import { queryClient } from '../lib/queries'
import { toast, toastError } from '../lib/ui'

/** Schickt eine Anfrage ab oder zeigt, dass es schon eine gibt. */
export function RequestButton({ kind, id, title, requested, inLidarr, label = 'Anfragen', accent }: {
  kind: 'album' | 'artist'; id: string; title: string; requested: string | null; inLidarr?: boolean; label?: string; accent?: boolean
}) {
  const navigate = useNavigate()
  const ask = useMutation({
    mutationFn: () => api.post<MusicRequest>('/api/requests', { kind, foreignId: id }),
    onSuccess: (r) => {
      toast(r.status === 'failed' ? (r.error ?? 'Lidarr hat abgelehnt') : r.status === 'pending' ? 'Angefragt. Ein Admin muss noch freigeben.' : 'An Lidarr geschickt')
      for (const key of ['lidarr', 'deezer']) queryClient.setQueriesData<LookupItem[]>({ queryKey: [key] }, (old) => old?.map((x) => (x.foreignId === id ? { ...x, requested: r.decision } : x)))
      void queryClient.invalidateQueries({ queryKey: ['requests'] })
      void queryClient.invalidateQueries({ queryKey: ['discover'] })
    },
    onError: (err) => {
      toastError(err)
      if (err instanceof ApiError && err.status === 422) navigate(`/entdecken/album/${id}`)
    },
  })
  if (requested || inLidarr) return <span className="done"><Check size={16} />{requested ? 'Angefragt' : 'In Lidarr'}</span>
  return (
    <button className={`pill ${accent ? 'accent' : ''}`} disabled={ask.isPending || ask.isSuccess} aria-label={`${title}: ${label}`} onClick={() => {
      if (kind === 'album' || confirm(`Wirklich alle Alben von ${title} anfragen? Das kann viel Speicherplatz brauchen.`)) ask.mutate()
    }}><Plus size={16} />{ask.isPending ? 'Moment…' : label}</button>
  )
}
