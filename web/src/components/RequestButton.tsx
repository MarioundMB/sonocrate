import { useMutation } from '@tanstack/react-query'
import { Check, Plus } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api, ApiError, type LookupItem, type MusicRequest } from '../lib/api'
import { queryClient } from '../lib/queries'
import { toast, toastError } from '../lib/ui'
import { tr } from '../lib/i18n'

/** Schickt eine Anfrage ab oder zeigt, dass es schon eine gibt. */
export function RequestButton({ kind, id, title, requested, inLidarr, label = tr('Anfragen'), accent }: {
  kind: 'album' | 'artist'; id: string; title: string; requested: string | null; inLidarr?: boolean; label?: string; accent?: boolean
}) {
  const navigate = useNavigate()
  const ask = useMutation({
    mutationFn: () => api.post<MusicRequest>('/api/requests', { kind, foreignId: id }),
    onSuccess: (r) => {
      toast(r.status === 'failed' ? (r.error ?? tr('Lidarr hat abgelehnt')) : r.status === 'pending' ? tr('Angefragt. Ein Admin muss noch freigeben.') : tr('An Lidarr geschickt'))
      for (const key of ['lidarr', 'deezer']) queryClient.setQueriesData<LookupItem[]>({ queryKey: [key] }, (old) => old?.map((x) => (x.foreignId === id ? { ...x, requested: r.decision } : x)))
      void queryClient.invalidateQueries({ queryKey: ['requests'] })
      void queryClient.invalidateQueries({ queryKey: ['discover'] })
    },
    onError: (err) => {
      toastError(err)
      if (err instanceof ApiError && err.status === 422) navigate(`/entdecken/album/${id}`)
    },
  })
  if (requested || inLidarr) return <span className="done"><Check size={16} />{requested ? tr('Angefragt') : tr('In Lidarr')}</span>
  return (
    <button className={`pill ${accent ? 'accent' : ''}`} disabled={ask.isPending || ask.isSuccess} aria-label={`${title}: ${label}`} onClick={() => {
      if (kind === 'album' || confirm(tr('Wirklich alle Alben von {0} anfragen? Das kann viel Speicherplatz brauchen.', title))) ask.mutate()
    }}><Plus size={16} />{ask.isPending ? tr('Moment…') : label}</button>
  )
}
