import { useMutation } from '@tanstack/react-query'
import { FolderInput, FolderPen, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, songCount, type MusicFolder } from '../lib/api'
import { queryClient, useInbox } from '../lib/queries'
import { toast, toastError } from '../lib/ui'
import { ErrorNote } from './bits'
import { FolderBrowser } from './FoldersCard'
import { Toggle } from './Sound'

const done = () => queryClient.invalidateQueries({ queryKey: ['inbox'] })
const when = (ms: number) => new Date(ms).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })

/** Fertige Downloads von allein in den Musikordner räumen */
export function InboxCard({ folders }: { folders: MusicFolder[] }) {
  const { data: box, error, isPending, refetch } = useInbox()
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState<string>()
  const act = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onError: toastError, onSettled: done })
  const was = useRef(false)
  useEffect(() => {
    if (was.current && box && !box.running) void queryClient.invalidateQueries({ predicate: (q) => !['me', 'inbox', 'users'].includes(String(q.queryKey[0])) })
    was.current = !!box?.running
  }, [box])
  if (error) return <section className="set-card"><h2>Download-Ordner</h2><ErrorNote error={error} retry={() => refetch()} /></section>
  const target = folders.some((f) => f.path === chosen) ? chosen! : folders.find((f) => f.path === box?.target)?.path ?? folders[0]!.path
  const locked = folders.find((f) => f.path === target && !f.writable)
  return (
    <section className="set-card">
      <div className="set-head">
        <h2>Download-Ordner</h2>
        {!open && !isPending && !box && <button className="pill" onClick={() => setOpen(true)}><FolderInput size={16} />Auswählen</button>}
      </div>
      {!box && <p className="muted">Sonocrate räumt fertige Downloads von allein in deinen Musikordner ein, sortiert nach Künstler und Album. Was Lidarr schon geholt hat, wird übersprungen.</p>}
      {box && !open && (
        <>
          <div className="set-row user-row folder-row">
            <span><b>{box.path}</b><small>Kommt nach {box.target}</small></span>
            <span className="row-actions">
              <button className="icon-btn" aria-label="Download-Ordner ändern" onClick={() => setOpen(true)}><FolderPen size={18} /></button>
              <button className="icon-btn" aria-label="Download-Ordner nicht mehr überwachen" disabled={act.isPending} onClick={() => {
                if (confirm('Den Ordner nicht mehr überwachen? Alle Dateien bleiben, wo sie sind.')) act.mutate(() => api.del('/api/inbox'))
              }}><Trash2 size={18} /></button>
            </span>
          </div>
          <div className="set-row"><span><b>Downloads danach entfernen</b><small>Verschiebt statt zu kopieren und räumt weg, was schon in deiner Bibliothek ist. Schalte es aus, wenn du Torrents weiter teilen willst.</small></span>
            <Toggle on={box.remove} label="Downloads danach entfernen" onChange={(on) => act.mutate(() => api.put('/api/inbox/remove', { on }))} /></div>
          {box.locked.length > 0 && <p className="form-error" role="alert">Einsortiert ist alles, aber Sonocrate darf hier nichts entfernen: {box.locked.slice(0, 3).join(', ')}{box.locked.length > 3 && ` und ${box.locked.length - 3} weitere`}. Mach den Download-Ordner samt Unterordnern für die Nutzer-ID 1000 beschreibbar.</p>}
          {box.error && <p className="form-error" role="alert">{box.error}</p>}
          {box.waiting > 0 && <p className="muted">{songCount(box.waiting)} {box.waiting === 1 ? 'wartet' : 'warten'} noch. Sonocrate greift zu, wenn sich 15 Minuten nichts mehr getan hat. Mit „Jetzt nachsehen“ geht es sofort, sobald der Download fertig ist.</p>}
          {box.placed.length > 0 && (
            <ul className="inbox-list" aria-label="Zuletzt einsortiert">{box.placed.map((p) => (
              <li key={`${p.artist}\n${p.album}`}><span className="text"><b>{p.album}</b><small>{p.artist} · {songCount(p.songs)}</small></span><time>{when(p.at)}</time></li>
            ))}</ul>
          )}
          {box.problems.length > 0 && (
            <details className="set-details"><summary>{songCount(box.problems.length)} {box.problems.length === 1 ? 'blieb' : 'blieben'} liegen</summary>
              <ul>{box.problems.map((p) => <li key={p.path}>{p.path}<small> {p.note}</small></li>)}</ul></details>
          )}
          <div className="inbox-buttons">
            <button className="pill" disabled={box.running || act.isPending} onClick={() => act.mutate(() => api.post('/api/inbox/run', {}))}><RefreshCw size={16} className={box.running ? 'spinning' : ''} />{box.running ? 'Sortiert ein…' : 'Jetzt nachsehen'}</button>
            {box.old > 0 && <button className="pill" disabled={box.running || act.isPending} onClick={() => {
              if (confirm(`${songCount(box.old)} ${box.old === 1 ? 'lag' : 'lagen'} schon im Ordner, als du ihn ausgewählt hast. Jetzt auch einsortieren?${box.remove ? ' Sie werden verschoben, und was schon in deiner Bibliothek ist, wird aus dem Download-Ordner gelöscht.' : ''}`)) act.mutate(() => api.post('/api/inbox/run', { old: true }))
            }}>{songCount(box.old)} von früher einsortieren</button>}
          </div>
          {!box.running && box.lastRun && <p className="muted">Zuletzt nachgesehen: {when(box.lastRun)}</p>}
        </>
      )}
      {open && (
        <>
          {folders.length > 1 && (
            <label className="inbox-target">Ziel<select value={target} onChange={(e) => setChosen(e.target.value)}>{folders.map((f) => <option key={f.path}>{f.path}</option>)}</select></label>
          )}
          {locked && <p className="form-error" role="alert">Sonocrate darf in {target} nichts speichern. Binde den Ordner in Docker ohne „:ro“ ein und mach ihn für die Nutzer-ID 1000 beschreibbar.</p>}
          <FolderBrowser close={() => setOpen(false)} intro={<>Wähle den Ordner, in dem fertige Downloads landen. Die Musik kommt nach <b>{target}</b>, du kannst danach festlegen, ob die Downloads dort verschwinden.</>}
            pick={async (path) => {
              await api.put('/api/inbox', { path, target })
              toast('Sonocrate behält den Ordner jetzt im Blick')
              await done()
              setOpen(false)
            }} />
        </>
      )}
    </section>
  )
}
