import { useMutation } from '@tanstack/react-query'
import { Check, RotateCw, Trash2, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Cover, Empty, ErrorNote, Loading } from '../components/bits'
import { api, type MusicRequest, type RequestStatus } from '../lib/api'
import { queryClient, useMe, useRequests } from '../lib/queries'
import { toastError } from '../lib/ui'
import { tr } from '../lib/i18n'

const STATUS: Record<RequestStatus, string> = {
  pending: tr('Wartet auf Freigabe'), declined: tr('Abgelehnt'), failed: tr('Fehlgeschlagen'), missing: tr('Nicht mehr in Lidarr'),
  searching: tr('Wird gesucht'), downloading: tr('Lädt herunter'), partial: tr('Teilweise da'), available: tr('Verfügbar'),
}

export function RequestsPage() {
  const me = useMe().data
  const { data, isPending, error, refetch } = useRequests()
  return (
    <div className="page">
      <h1 className="page-title">{tr('Anfragen')}</h1>
      {error ? <ErrorNote error={error} retry={() => refetch()} /> : isPending ? <Loading as="list" /> : (
        <>
          {data.warning && <p className="form-error">{tr('{0}. Der Stand kann veraltet sein.', data.warning)}</p>}
          {data.items.length
            ? <div className="request-list">{data.items.map((r) => <Row key={r.id} request={r} admin={!!me?.isAdmin} />)}</div>
            : <Empty title={tr('Noch keine Anfragen')}><p>{tr('Such nach einem Album, das dir fehlt, und frag es direkt aus der Suche an.')}</p><Link className="pill solid" to="/suche">{tr('Zur Suche')}</Link></Empty>}
        </>
      )}
    </div>
  )
}

function Row({ request: r, admin }: { request: MusicRequest; admin: boolean }) {
  const act = useMutation({
    mutationFn: (what: 'approve' | 'decline' | 'delete') =>
      what === 'delete' ? api.del(`/api/requests/${r.id}`) : api.post(`/api/requests/${r.id}/${what}`),
    onError: toastError,
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: ['requests'] }), queryClient.invalidateQueries({ queryKey: ['lidarr'] })]),
  })
  const retry = r.status === 'failed' || r.status === 'declined'
  const sub = [r.kind === 'artist' ? tr('Künstler, alle Alben') : r.artist, r.year, admin && tr('von {0}', r.username)].filter(Boolean).join(' · ')
  return (
    <div className="request-row">
      <Cover src={r.cover} round={r.kind === 'artist'} />
      <span className="text"><b>{r.title}</b><small>{sub}</small>{r.error && <small className="bad">{r.error}</small>}</span>
      <span key={r.status} className={`status ${r.status}`}>{(r.status === 'searching' || r.status === 'downloading') && <i className="dot" />}{STATUS[r.status]}</span>
      <span className="row-actions">
        {admin && r.status === 'pending' && (
          <>
            <button className="pill accent" disabled={act.isPending} onClick={() => act.mutate('approve')}><Check size={16} />{tr('Freigeben')}</button>
            <button className="icon-btn" disabled={act.isPending} aria-label={`${r.title} ablehnen`} onClick={() => act.mutate('decline')}><X size={20} /></button>
          </>
        )}
        {admin && retry && <button className="icon-btn" disabled={act.isPending} aria-label={tr('{0} doch an Lidarr schicken', r.title)} onClick={() => act.mutate('approve')}><RotateCw size={18} /></button>}
        {(admin ? r.status !== 'pending' : r.status === 'pending') && (
          <button className="icon-btn" disabled={act.isPending} aria-label={admin ? tr('{0} aus der Liste entfernen', r.title) : tr('{0} zurückziehen', r.title)} onClick={() => act.mutate('delete')}><Trash2 size={18} /></button>
        )}
      </span>
    </div>
  )
}
