import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronRight, Folder, FolderPen, FolderPlus, HardDrive, Music2, Trash2 } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'
import { api, songCount, type BrowseResult, type MusicFolder } from '../lib/api'
import { queryClient } from '../lib/queries'
import { toast, toastError } from '../lib/ui'
import { tr } from '../lib/i18n'

const done = () => queryClient.invalidateQueries({ queryKey: ['library'] })

/** Wo die Musik liegt. Ganz ohne Ordner ist die Auswahl gleich offen. */
export function FoldersCard({ folders }: { folders: MusicFolder[] }) {
  // `null` heißt zu, `new` heißt hinzufügen, sonst der Ordner, der ersetzt wird
  const [open, setOpen] = useState<string | null>(null)
  const target = open ?? (folders.length ? null : 'new')
  const remove = useMutation({
    mutationFn: (path: string) => api.del(`/api/library/folders?path=${encodeURIComponent(path)}`),
    onSuccess: () => toast(tr('Ordner entfernt')), onError: toastError, onSettled: done,
  })
  return (
    <section className="set-card">
      <div className="set-head">
        <h2>{tr('Musikordner')}</h2>
        {!target && <button className="pill" onClick={() => setOpen('new')}><FolderPlus size={16} />{tr('Hinzufügen')}</button>}
      </div>
      {!folders.length && <p className="muted">{tr('Wo liegt deine Musik? Tippe dich zum Ordner durch.')}</p>}
      {folders.length > 0 && (
        <div>
          {folders.map((f) => (
            <div className="set-row user-row folder-row" key={f.path}>
              <span><b>{f.path}</b><small>{songCount(f.songs)}</small>{f.error && <small className="warn" role="alert">{f.error}</small>}</span>
              <span className="row-actions">
                <button className="icon-btn" aria-label={tr('{0} ändern', f.path)} onClick={() => setOpen(f.path)}><FolderPen size={18} /></button>
                <button className="icon-btn" aria-label={tr('{0} entfernen', f.path)} disabled={remove.isPending} onClick={() => {
                  if (confirm(tr('{0} aus der Bibliothek nehmen? Die Dateien bleiben, wo sie sind.', f.path))) remove.mutate(f.path)
                }}><Trash2 size={18} /></button>
              </span>
            </div>
          ))}
        </div>
      )}
      {target && (
        <FolderBrowser key={target} close={folders.length ? () => setOpen(null) : undefined}
          intro={target !== 'new' && <>{tr('Neuer Ort für')} <b>{target}</b>{tr('. Favoriten und Playlists bleiben erhalten.')}</>}
          pick={async (path) => {
            await (target === 'new' ? api.post('/api/library/folders', { path }) : api.put('/api/library/folders', { from: target, path }))
            toast(tr('Gespeichert. Die Musik wird eingelesen.'))
            void done()
            setOpen(null)
          }} />
      )}
    </section>
  )
}

/** Dateiansicht zum Durchtippen. Zu sehen ist nur, was der Server selbst sehen kann. */
export function FolderBrowser({ intro, pick, close }: { intro?: ReactNode; pick: (path: string) => Promise<unknown>; close?: () => void }) {
  const [path, setPath] = useState('')
  const { data, error, isPending } = useQuery({
    queryKey: ['browse', path], staleTime: 0, retry: false,
    queryFn: () => api.get<BrowseResult>(`/api/library/browse?path=${encodeURIComponent(path)}`),
  })
  const save = useMutation({ mutationFn: () => pick(data!.path!) })
  const go = (to: string) => { save.reset(); setPath(to) }
  const failed = save.error ?? error
  const parts = (data?.path ?? path).split('/').filter(Boolean)
  return (
    <>
      {intro && <p className="muted">{intro}</p>}
      <div className="browse">
        <nav className="browse-head crumbs" aria-label={tr('Aktueller Ordner')}>
          <button onClick={() => go('')}>{tr('Server')}</button>
          {parts.map((name, i) => <Fragment key={i}><i aria-hidden="true">/</i><button onClick={() => go(`/${parts.slice(0, i + 1).join('/')}`)}>{name}</button></Fragment>)}
        </nav>
        {isPending ? <p className="muted" style={{ padding: 12 }}>{tr('Lädt…')}</p> : data && (
          <ul>
            {data.folders.map((f) => (
              <li key={f}><button onClick={() => go(f)}>{data.path ? <Folder size={18} /> : <HardDrive size={18} />}<span>{data.path ? f.split('/').pop() : f}</span><ChevronRight size={16} /></button></li>
            ))}
            {data.songs.map((s) => <li key={s} className="file"><Music2 size={16} /><span>{s}</span></li>)}
            {data.songCount > data.songs.length && <li className="file">{tr('und {0} weitere', data.songCount - data.songs.length)}</li>}
            {!data.folders.length && !data.songCount && <li className="file">{data.path ? tr('Dieser Ordner ist leer') : tr('Es ist noch kein Ordner eingebunden')}</li>}
          </ul>
        )}
        <div className="browse-foot">
          <span>{!data?.path ? tr('Öffne zuerst einen Ordner') : tr('Unterordner zählen mit')}</span>
          {close && <button className="pill" onClick={close}>{tr('Abbrechen')}</button>}
          <button className="pill accent" disabled={!data?.path || data.path === '/' || save.isPending} onClick={() => save.mutate()}>{save.isPending ? tr('Speichere…') : tr('Auswählen')}</button>
        </div>
      </div>
      {failed && <p className="form-error" role="alert">{failed.message}</p>}
      <details className="set-details"><summary>{tr('Dein Ordner fehlt hier?')}</summary>
        <p className="muted" style={{ paddingTop: 10 }}>{tr('Sonocrate läuft in Docker und sieht nur eingebundene Ordner. Binde am besten die ganze Platte ein, zum Beispiel')} <b>/mnt/raid</b> {tr('als')} <b>/raid:ro</b>{tr('. In Hearth geht das beim Container unter „Bearbeiten“ bei den Volumes. Danach wählst du den Ordner hier aus.')}</p>
      </details>
    </>
  )
}
