import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Folder, FolderPlus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api, songCount, type BrowseResult, type MusicFolder } from '../lib/api'
import { queryClient } from '../lib/queries'
import { toast, toastError } from '../lib/ui'

const done = () => queryClient.invalidateQueries({ queryKey: ['library'] })

export function FoldersCard({ folders }: { folders: MusicFolder[] }) {
  const [open, setOpen] = useState(false)
  const remove = useMutation({
    mutationFn: (path: string) => api.del(`/api/library/folders?path=${encodeURIComponent(path)}`),
    onSuccess: () => toast('Ordner entfernt'), onError: toastError, onSettled: done,
  })
  return (
    <section className="set-card">
      <div className="set-head">
        <h2>Musikordner</h2>
        {!open && <button className="pill" onClick={() => setOpen(true)}><FolderPlus size={16} />Hinzufügen</button>}
      </div>
      <div>
        {folders.map((f) => (
          <div className="set-row user-row folder-row" key={f.path}>
            <span><b>{f.path}</b><small>{songCount(f.songs)}{f.fixed && ' · beim Start festgelegt'}</small>{f.error && <small className="warn" role="alert">{f.error}</small>}</span>
            {!f.fixed && (
              <button className="icon-btn" aria-label={`${f.path} entfernen`} disabled={remove.isPending} onClick={() => {
                if (confirm(`${f.path} aus der Bibliothek nehmen? Die Dateien bleiben, wo sie sind.`)) remove.mutate(f.path)
              }}><Trash2 size={18} /></button>
            )}
          </div>
        ))}
      </div>
      {open && <Browser close={() => setOpen(false)} />}
    </section>
  )
}

/** Ordner auswählen. Zu sehen ist nur, was der Server selbst sehen kann. */
function Browser({ close }: { close: () => void }) {
  const [path, setPath] = useState('')
  const { data, error, isPending } = useQuery({
    queryKey: ['browse', path], staleTime: 0, retry: false,
    queryFn: () => api.get<BrowseResult>(`/api/library/browse?path=${encodeURIComponent(path)}`),
  })
  const add = useMutation({
    mutationFn: () => api.post('/api/library/folders', { path: data?.path }),
    onSuccess: () => { toast('Ordner hinzugefügt. Die Musik wird eingelesen.'); void done(); close() },
  })
  const go = (to: string) => { add.reset(); setPath(to) }
  const failed = add.error ?? error
  return (
    <>
      <div className="browse">
        <div className="browse-head">
          {path && <button className="icon-btn" aria-label="Eine Ebene höher" onClick={() => go(data?.parent ?? '')}><ChevronLeft size={20} /></button>}
          <b>{data?.path ?? (path || 'Eingebundene Ordner')}</b>
        </div>
        {isPending ? <p className="muted" style={{ padding: 12 }}>Lädt…</p> : data && (
          <ul>
            {data.folders.map((f) => (
              <li key={f}><button onClick={() => go(f)}><Folder size={18} /><span>{data.path ? f.split('/').pop() : f}</span><ChevronRight size={16} /></button></li>
            ))}
            {!data.folders.length && <li className="muted" style={{ padding: 10 }}>{data.path ? 'Keine Unterordner' : 'Es ist noch kein weiterer Ordner eingebunden'}</li>}
          </ul>
        )}
        <div className="browse-foot">
          <button className="pill" onClick={close}>Abbrechen</button>
          <button className="pill accent" disabled={!data?.path || add.isPending} onClick={() => add.mutate()}>{add.isPending ? 'Füge hinzu…' : 'Diesen Ordner nehmen'}</button>
        </div>
      </div>
      {failed && <p className="form-error" role="alert">{failed.message}</p>}
      <p className="muted">Fehlt dein Ordner? Sonocrate läuft in Docker und sieht nur eingebundene Ordner. Binde ihn dort zuerst ein, zum Beispiel als <b>/music2</b>. In Hearth geht das beim Container unter „Bearbeiten“ bei den Volumes.</p>
    </>
  )
}
