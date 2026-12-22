import { useMutation } from '@tanstack/react-query'
import { Check, Download, FileUp, ListMusic, RotateCw } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ErrorNote, Loading } from '../components/bits'
import { Toggle } from '../components/Sound'
import { albumCount, api, songCount } from '../lib/api'
import { queryClient, useMe, useTransfer, useTransfers } from '../lib/queries'
import { toast, toastError } from '../lib/ui'
import { tr } from '../lib/i18n'

const SERVICES = [
  ['Spotify', 'https://exportify.app', 'Exportify'], ['Apple Music', 'https://www.tunemymusic.com/transfer/apple-music-to-file', 'TuneMyMusic'],
  ['YouTube Music', 'https://www.tunemymusic.com/transfer/youtube-music-to-file', 'TuneMyMusic'], ['Deezer, Tidal, Amazon', 'https://www.tunemymusic.com/transfer', 'TuneMyMusic'],
] as const

/** Apple Music speichert seine Listen als UTF-16. */
async function readText(file: File): Promise<string> {
  const data = await file.arrayBuffer()
  const [a, b] = new Uint8Array(data)
  return new TextDecoder(a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : 'utf-8').decode(data)
}

export function TransferPage() {
  const navigate = useNavigate()
  const picker = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [auto, setAuto] = useState(false)
  const me = useMe().data
  const old = useTransfers().data ?? []
  const send = useMutation({
    mutationFn: async (parts: { name: string; text: string }[]) => {
      const ids: string[] = []
      for (const p of parts) ids.push(...(await api.post<{ ids: string[] }>('/api/transfers', { ...p, auto })).ids)
      return ids
    },
    onSuccess: (ids) => {
      toast(ids.length === 1 ? tr('Playlist angelegt') : tr('{0} Playlists angelegt', ids.length))
      if (ids.length === 1) navigate(`/uebertragen/${ids[0]}`)
      setText('')
    },
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: ['transfers'] }), queryClient.invalidateQueries({ queryKey: ['playlists'] })]),
  })
  return (
    <div className="page settings">
      <h1 className="page-title">{tr('Playlists übertragen')}</h1>
      <section className="set-card">
        <h2>{tr('1. Playlist exportieren')}</h2>
        <p className="muted">{tr('Hol dir deine Playlists als CSV-Datei. Diese Seiten machen das im Browser, du meldest dich dort bei deinem Dienst an.')}</p>
        <div>
          {SERVICES.map(([name, url, site]) => (
            <div className="set-row user-row" key={name}><span><b>{name}</b></span><a className="pill" href={url} target="_blank" rel="noreferrer"><Download size={16} />{site}</a></div>
          ))}
        </div>
      </section>
      <section className="set-card">
        <h2>{tr('2. Datei auswählen')}</h2>
        <input ref={picker} type="file" multiple hidden accept=".csv,.txt,.tsv,.m3u,.m3u8,text/*" onChange={async (e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length) send.mutate(await Promise.all(files.map(async (f) => ({ name: f.name.replace(/\.\w+$/, '').replaceAll('_', ' '), text: await readText(f) }))))
        }} />
        {me?.lidarr && <AutoRow on={auto} admin={me.isAdmin} onChange={setAuto} />}
        <button className="pill accent" disabled={send.isPending} onClick={() => picker.current?.click()}><FileUp size={18} />{send.isPending ? tr('Lese…') : tr('Dateien auswählen')}</button>
        <details className="set-details"><summary>{tr('Oder Liste einfügen')}</summary>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} placeholder={tr('Künstler - Titel\nKünstler - Titel')} aria-label={tr('Songliste')} />
          <button className="pill solid" disabled={!text.trim() || send.isPending} onClick={() => send.mutate([{ name: tr('Übertragene Playlist'), text }])}>{tr('Übernehmen')}</button>
        </details>
        {send.error && <p className="form-error" role="alert">{send.error.message}</p>}
      </section>
      {old.length > 0 && (
        <section className="set-card">
          <h2>{tr('Schon übertragen')}</h2>
          <div>
            {old.map((t) => (
              <Link className="set-row user-row" key={t.id} to={`/uebertragen/${t.id}`}><span><b>{t.name}</b><small>{tr('{0} von {1} Songs da', t.found, t.total)}</small></span>{t.found === t.total && <Check size={18} />}</Link>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

const AutoRow = ({ on, admin, onChange }: { on: boolean; admin: boolean; onChange: (on: boolean) => void }) => (
  <div className="set-row"><span><b>{tr('Fehlende Alben gleich suchen')}</b><small>{tr('{0} Es kommt immer das ganze Album, das kann viel Speicherplatz brauchen.', admin ? tr('Sonocrate fragt sie von selbst an, und Lidarr sucht sofort danach.') : tr('Sonocrate fragt sie von selbst an. Ein Admin gibt sie frei.'))}</small></span>
    <Toggle on={on} label={tr('Fehlende Alben gleich suchen')} onChange={onChange} /></div>
)

export function TransferDetailPage() {
  const { id = '' } = useParams()
  const me = useMe().data
  const { data: t, error, isPending, refetch } = useTransfer(id)
  const [off, setOff] = useState<Set<string>>(new Set())
  const ask = useMutation({
    mutationFn: (albums: string[]) => api.post<{ count: number }>(`/api/transfers/${id}/request`, { albums }), onError: toastError,
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: ['transfers', id] }), queryClient.invalidateQueries({ queryKey: ['requests'] })]),
  })
  const auto = useMutation({
    mutationFn: (on: boolean) => api.put(`/api/transfers/${id}/auto`, { on }), onError: toastError,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['transfers', id] }),
  })
  const again = useMutation({
    mutationFn: () => api.post(`/api/transfers/${id}/search`, {}), onError: toastError,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['transfers', id] }),
  })
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (isPending) return <Loading as="list" />
  const missing = t.total - t.found
  const onlyDeezer = t.unknown.filter((s) => s.deezer)
  const nowhere = t.unknown.filter((s) => !s.deezer)
  const open = t.albums.filter((a) => !a.requested)
  const chosen = open.filter((a) => !off.has(a.id))
  const busy = ask.isPending || !!t.asking?.running
  return (
    <div className="page settings">
      <h1 className="page-title">{t.name}</h1>
      <section className="set-card">
        <div className="set-head"><h2>{tr('{0} von {1} Songs sind da', t.found, t.total)}</h2><Link className="pill" to={`/playlist/${t.id}`}><ListMusic size={16} />{tr('Playlist öffnen')}</Link></div>
        <div className="scan" role="progressbar" aria-label={tr('Vorhandene Songs')} aria-valuemin={0} aria-valuemax={t.total} aria-valuenow={t.found}><i style={{ transform: `scaleX(${t.found / t.total})` }} /><span>{missing ? tr('{0} {1} noch', songCount(missing), missing === 1 ? tr('fehlt') : tr('fehlen')) : tr('Alles da')}</span></div>
        {missing > 0 && <p className="muted">{tr('Fehlende Songs rutschen von selbst an ihren Platz, sobald sie auf dem Server liegen.')}</p>}
        {me?.lidarr && t.searching > 0 && <p className="muted" role="status">{tr('Suche die Alben heraus, noch {0}. Das dauert etwa eine Sekunde je Song und läuft auch weiter, wenn du die Seite schließt.', songCount(t.searching))}</p>}
        {me?.lidarr && missing > 0 && <AutoRow on={auto.isPending ? auto.variables : t.auto} admin={me.isAdmin} onChange={(on) => auto.mutate(on)} />}
      </section>
      {me?.lidarr && t.albums.length > 0 && (
        <section className="set-card">
          <h2>{tr('Fehlende Alben')}</h2>
          {open.length > 0 && (
            <>
              <p className="muted">{tr('Angefragt wird immer das ganze Album. {0}', me.isAdmin ? tr('Es geht direkt an Lidarr.') : tr('Ein Admin gibt die Anfragen frei.'))}</p>
              <button className="pill accent" disabled={busy || !chosen.length} onClick={() => {
                if (chosen.length < 10 || confirm(tr('{0} Alben anfragen? Das kann viel Speicherplatz brauchen.', chosen.length))) ask.mutate(chosen.map((a) => a.id))
              }}>{busy ? tr('Frage an… {0}', t.asking?.running ? tr('{0} von {1}', t.asking.done, t.asking.total) : '') : tr('{0} anfragen', albumCount(chosen.length))}</button>
            </>
          )}
          {t.asking?.error && <p className="form-error" role="alert">{tr('Nicht alles hat geklappt: {0}', t.asking.error)}</p>}
          <div>
            {t.albums.map((a) => (
              <div className="set-row user-row" key={a.id}>
                <Link to={`/entdecken/album/${a.id}`} className="text"><b>{a.title}</b><small>{tr('{0} · {1} aus der Playlist', a.artist, songCount(a.songs))}</small></Link>
                {a.requested ? <span className="done"><Check size={16} />{a.requested === 'failed' ? tr('Fehlgeschlagen') : tr('Angefragt')}</span>
                  : <input type="checkbox" checked={!off.has(a.id)} disabled={busy} aria-label={tr('{0} anfragen', a.title)} onChange={(e) => {
                      const next = new Set(off)
                      if (e.target.checked) next.delete(a.id)
                      else next.add(a.id)
                      setOff(next)
                    }} />}
              </div>
            ))}
          </div>
        </section>
      )}
      {t.unknown.length > 0 && (
        <section className="set-card"><details className="set-details"><summary>{tr('{0} kann Lidarr nicht laden', songCount(t.unknown.length))}</summary>
          {onlyDeezer.length > 0 && (
            <>
              <p className="muted">{tr('{0} gibt es bei Deezer, aber nicht bei MusicBrainz. {1}', songCount(onlyDeezer.length), me?.isAdmin && !t.plugin ? tr('Mit dem Lidarr-Plugin Tubifarry (Deezer und MetaMix an) kann Lidarr auch das laden. Oder tippe auf den Song, um ihn bei MusicBrainz einzutragen.') : tr('Tippe auf den Song, um ihn bei MusicBrainz einzutragen.'))}</p>
              <ul>{onlyDeezer.map((s, i) => <li key={i}><Link to={`/entdecken/album/${s.deezer}`}>{s.artist} – {s.title}</Link></li>)}</ul>
            </>
          )}
          {nowhere.length > 0 && (
            <>
              <p className="muted">{tr('{0} {1} weder bei MusicBrainz noch bei Deezer unter diesem Namen. Tippe darauf, um selbst zu suchen. Oder leg die Datei in deinen Download- oder Musikordner, dann kommt der Song von allein an seinen Platz.', songCount(nowhere.length), nowhere.length === 1 ? tr('steht') : tr('stehen'))}</p>
              <ul>{nowhere.map((s, i) => <li key={i}><Link to={`/suche?q=${encodeURIComponent(`${s.artist} ${s.title}`)}`}>{s.artist} – {s.title}</Link></li>)}</ul>
            </>
          )}
          {me?.lidarr && <button className="pill" disabled={again.isPending || t.searching > 0} onClick={() => again.mutate()}><RotateCw size={16} />{tr('Nochmal suchen')}</button>}</details></section>
      )}
    </div>
  )
}
