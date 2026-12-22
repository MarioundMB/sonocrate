import { useMutation } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api, type LibraryStatus, type OnlineOptions } from '../lib/api'
import { queryClient } from '../lib/queries'
import { toastError } from '../lib/ui'
import { Cover } from './bits'
import { refreshCovers } from './CoverPicker'
import { Toggle } from './Sound'

/** Was Sonocrate aus dem Internet ergänzt, wenn es in den Dateien fehlt. */
export function OnlineCard({ options, status }: { options: OnlineOptions; status: LibraryStatus }) {
  const save = useMutation({
    mutationFn: (patch: Partial<OnlineOptions>) => api.put('/api/library/online', patch), onError: toastError,
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: ['library'] }), queryClient.invalidateQueries({ queryKey: ['lyrics'] })]),
  })
  const undo = useMutation({ mutationFn: (id: string) => api.del(`/api/covers/${id}`), onError: toastError, onSuccess: () => refreshCovers() })
  const now = { ...options, ...(save.isPending ? save.variables : {}) }
  const row = (name: keyof OnlineOptions, title: string, note: string) => (
    <div className="set-row"><span><b>{title}</b><small>{note}</small></span><Toggle on={now[name]} label={title} onChange={(on) => save.mutate({ [name]: on })} /></div>
  )
  const locked = status.folders.filter((f) => !f.writable && !f.error)
  const a = status.artwork
  return (
    <section className="set-card">
      <h2>Bilder, Songtexte und Mitwirkende</h2>
      {row('images', 'Fehlende Bilder laden', 'Cover und Künstlerbilder, nach jedem Einlesen neuer Musik.')}
      {row('saveImages', 'Bilder neben die Musik legen', 'Als cover.jpg und artist.jpg im Musikordner. Vorhandene Bilder bleiben, wie sie sind.')}
      {now.saveImages && locked.length > 0 && (
        <p className="form-error" role="alert">Sonocrate darf hier nichts speichern: {locked.map((f) => f.path).join(', ')}. Binde den Ordner in Docker ohne „:ro“ ein und prüfe, ob die Nutzer-ID 1000 dort schreiben darf.</p>
      )}
      {row('fixCovers', 'Falsche Cover berichtigen', 'Vergleicht jedes Cover einmal mit dem offiziellen und tauscht nur eindeutig falsche. Deine Dateien bleiben unverändert.')}
      {row('lyrics', 'Songtexte laden', 'Von LRCLIB, wenn in deinen Dateien keiner steckt.')}
      {row('credits', 'Mitwirkende nachschlagen', 'Gäste, Producer und Songwriter, vor allem von MusicBrainz. Etwa ein bis zwei Sekunden je Song, läuft im Hintergrund.')}
      {status.credits?.running && <p className="muted" role="status">Mitwirkende: {status.credits.done} von {status.credits.total} Songs geprüft</p>}
      {a?.running && a.total > 0 && (
        <div className="scan" role="progressbar" aria-label="Bilder suchen" aria-valuemin={0} aria-valuemax={a.total} aria-valuenow={a.done}>
          <i style={{ transform: `scaleX(${a.done / a.total})` }} /><span>Suche Bilder, {a.done} von {a.total}</span>
        </div>
      )}
      {a && !a.running && a.found + a.saved > 0 && <p className="muted">Zuletzt {a.found} Bilder geladen, {a.saved} im Musikordner gespeichert.</p>}
      {status.fixed.length > 0 && (
        <details className="fixed-covers">
          <summary>{status.fixed.length === 1 ? 'Ein Cover' : `${status.fixed.length} Cover`} berichtigt</summary>
          <ul>{status.fixed.map((f) => (
            <li key={f.id}>
              <Cover id={`${f.id}~0`} size={96} /><ArrowRight size={16} aria-label="ersetzt durch" /><Cover id={f.coverArt} size={96} />
              <Link className="text" to={`/album/${f.id}`}><b>{f.title}</b><small>{f.artist}</small></Link>
              <button className="pill" disabled={undo.isPending} aria-label={`Altes Cover von ${f.title} zurückholen`} onClick={() => undo.mutate(f.id)}>Zurück</button>
            </li>
          ))}</ul>
        </details>
      )}
      {a?.error && !(now.saveImages && locked.length) && <p className="muted" role="status">{a.error}</p>}
    </section>
  )
}
