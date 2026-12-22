import { useMutation, useQuery } from '@tanstack/react-query'
import { Check, ExternalLink, Play, Plus, RotateCw, UserSearch } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Cover, ErrorNote, Loading } from '../components/bits'
import { CoverPicker } from '../components/CoverPicker'
import { RequestButton } from '../components/RequestButton'
import { api, type Bulk, fmtTime, fmtTotal, songCount, type DiscoverGroup } from '../lib/api'
import { queryClient, useDiscoverAlbum, useDiscoverArtist, useMe } from '../lib/queries'
import { toastError } from '../lib/ui'
import { tr } from '../lib/i18n'

const KIND: Record<DiscoverGroup['kind'], string> = { album: tr('Album'), ep: tr('EP'), single: tr('Single'), live: tr('Live'), compilation: tr('Sammlung'), other: tr('Sonstiges') }
const FILTER = [
  { id: 'album', label: tr('Alben'), kinds: ['album'] }, { id: 'ep', label: tr('EPs'), kinds: ['ep'] }, { id: 'single', label: tr('Singles'), kinds: ['single'] },
  { id: 'live', label: tr('Live'), kinds: ['live'] }, { id: 'rest', label: tr('Mehr'), kinds: ['compilation', 'other'] },
] as const

const isDeezer = (id: string) => id.startsWith('dz-')
const Source = ({ path, id, deezer }: { path: 'artist' | 'album'; id: string; deezer?: string }) => isDeezer(id) ? (
  <p className="rights">{tr('Daten und Bilder von')} <a href={`https://www.deezer.com/${path}/${id.slice(3)}`} target="_blank" rel="noreferrer">Deezer</a></p>
) : (
  <p className="rights">{tr('Daten von')} <a href={`https://musicbrainz.org/${path === 'album' ? 'release-group' : path}/${id}`} target="_blank" rel="noreferrer">MusicBrainz</a>{deezer && <> {tr('und')} <a href={`https://www.deezer.com/artist/${deezer.slice(3)}`} target="_blank" rel="noreferrer">Deezer</a></>}{tr(', Cover aus dem Cover Art Archive{0}', deezer && tr(' und von Deezer'))}</p>
)
const state = (g: DiscoverGroup) => (g.libraryId ? tr('In deiner Bibliothek') : g.requested ? tr('Angefragt') : g.inLidarr ? tr('In Lidarr') : null)

/** Ein Künstler mit allem, was er veröffentlicht hat, auch wenn nichts davon auf dem Server liegt. */
export function DiscoverArtistPage() {
  const { id = '' } = useParams()
  const { cover: picture, from } = (useLocation().state ?? {}) as { cover?: string; from?: { id: string; name: string } }
  const me = useMe().data
  const navigate = useNavigate()
  const [wrong, setWrong] = useState(false)
  const { data: a, isPending, error, refetch } = useDiscoverArtist(id)
  const [chosen, setChosen] = useState<string>()
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (isPending) return <Loading as="hero" />
  const filters = FILTER.map((f) => ({ ...f, groups: a.groups.filter((g) => (f.kinds as readonly string[]).includes(g.kind)) })).filter((f) => f.groups.length)
  const active = filters.find((f) => f.id === chosen) ?? filters[0]
  const years = a.from && `${a.type === 'Person' ? tr('geboren') : tr('seit')} ${a.from.slice(0, 4)}${a.to ? tr(', bis {0}', a.to.slice(0, 4)) : ''}`
  const own = a.groups.filter((g) => g.libraryId).length
  return (
    <div className="page">
      <header className="hero artist-hero">
        <Cover src={picture ?? a.cover ?? a.groups.find((g) => g.kind === 'album')?.cover} round />
        <div><span className="kind">{tr('Künstler')}</span><h1 className={a.name.length > 18 ? 'mid' : ''}>{a.name}</h1>
          <p>{[a.note, a.country, years].filter(Boolean).join(' · ')}{own > 0 && <><br />{tr('{0} davon in deiner Bibliothek', own)}</>}</p></div>
      </header>
      {!isDeezer(a.id) && <div className="actions"><RequestButton kind="artist" id={a.id} title={a.name} requested={a.requested} label={tr('Ganzen Künstler anfragen')} /></div>}
      {from && me?.isAdmin && me.source === 'eigen' && <p className="more-at"><span className="muted">{tr('Das ist jemand anderes?')}</span><button className="pill" onClick={() => setWrong(true)}><UserSearch size={16} />{tr('Künstler neu zuordnen')}</button></p>}
      {wrong && from && <CoverPicker id={from.id} name={from.name} round changed={false} start="wer" close={() => setWrong(false)} onIdentity={(chosen) => navigate(chosen ? `/entdecken/kuenstler/${chosen}` : `/artist/${from.id}`, { replace: true, state: { from } })} />}
      {!active ? <p className="muted">{tr('Zu diesem Künstler sind keine Veröffentlichungen bekannt.')}</p> : (
        <section className="section">
          <div className="chips discover-chips">
            {filters.map((f) => <button key={f.id} className="chip" aria-pressed={f === active} onClick={() => setChosen(f.id)}>{f.label} {f.groups.length}</button>)}
          </div>
          {active.id !== 'live' && active.id !== 'rest' && <AskAll artist={a.id} kind={active.id} label={active.label} open={active.groups.filter((g) => !state(g)).length} />}
          <div className="grid" key={active.id}>
            {active.groups.map((g) => {
              const s = state(g)
              return (
                <div className="card" key={g.id}>
                  <div className="card-art"><Cover src={g.cover} />{s && <span className={`have ${g.libraryId ? 'own' : ''}`}><Check size={13} />{g.libraryId ? tr('Da') : s}</span>}</div>
                  <Link className="card-title" to={`/entdecken/album/${g.id}`}>{g.title}</Link>
                  <p className="card-sub">{[g.year, active.id === 'rest' && KIND[g.kind]].filter(Boolean).join(' · ') || tr('Jahr unbekannt')}</p>
                </div>
              )
            })}
          </div>
          {a.more && <p className="muted">{tr('Hier stehen die ersten {0}. Weitere findest du über die Suche.', a.groups.length)}</p>}
        </section>
      )}
      {!isDeezer(a.id) && !a.deezer && <MoreAtDeezer name={a.name} />}
      <Source path="artist" id={a.id} deezer={a.deezer} />
    </div>
  )
}

/** Fragt alle Singles, EPs oder Alben an, die noch fehlen. Läuft auf dem Server weiter, auch wenn man die Seite verlässt. */
function AskAll({ artist, kind, label, open }: { artist: string; kind: 'album' | 'ep' | 'single'; label: string; open: number }) {
  const key = ['bulk', artist]
  const path = `/api/discover/artist/${artist}/request`
  const { data } = useQuery({ queryKey: key, staleTime: 0, refetchInterval: (q) => (Object.values(q.state.data ?? {}).some((b) => b?.running) ? 2000 : false), queryFn: () => api.get<Record<string, Bulk | null>>(path) })
  const ask = useMutation({ mutationFn: () => api.post(path, { kind }), onError: toastError, onSettled: () => queryClient.invalidateQueries({ queryKey: key }) })
  const b = data?.[kind]
  const running = !!b?.running
  const was = useRef(false)
  useEffect(() => {
    // Fertig: Jetzt stimmen die Häkchen an den Covern wieder.
    if (was.current && !running) for (const k of ['discover', 'requests']) void queryClient.invalidateQueries({ queryKey: [k] })
    was.current = running
  }, [running])
  if (running) return <p className="muted" role="status">{tr('{0} von {1} geprüft, {2} angefragt. Das läuft auch weiter, wenn du die Seite schließt.', b!.done, b!.total, b!.added)}</p>
  return (
    <div className="ask-all">
      {b && <p role="status">{tr('{0} angefragt{1}.{2}', b.added, b.unknown > 0 && tr(', {0} kann Lidarr nicht laden', b.unknown), b.error && ` ${b.error}`)}</p>}
      {open > 1 && <button className="pill" disabled={ask.isPending} onClick={() => { if (confirm(tr('{0} {1} anfragen? Das kann viel Speicherplatz brauchen.', open, label))) ask.mutate() }}><Plus size={16} />{tr('Alle {0} {1} anfragen', open, label)}</button>}
    </div>
  )
}

/** MusicBrainz kennt oft nur einen Teil, gerade bei regionaler Musik. */
function MoreAtDeezer({ name }: { name: string }) {
  const navigate = useNavigate()
  const find = useMutation({
    mutationFn: () => api.get<{ id: string }>(`/api/discover/find?in=deezer&artist=${encodeURIComponent(name)}`),
    onSuccess: (r) => navigate(`/entdecken/kuenstler/${r.id}`), onError: toastError,
  })
  return <p className="more-at"><span className="muted">{tr('Fehlt hier etwas?')}</span><button className="pill" disabled={find.isPending} onClick={() => find.mutate()}>{find.isPending ? tr('Suche…') : tr('Bei Deezer nachsehen')}</button></p>
}

/** Lidarr lädt nur, was MusicBrainz kennt. Also erst dort nachsehen, sonst den Weg zum Eintragen zeigen. */
function DeezerRequest({ id, title }: { id: string; title: string }) {
  const [round, setRound] = useState(0)
  const { data, isFetching, error, refetch } = useQuery({
    queryKey: ['discover', 'match', id, round], retry: false, staleTime: 5 * 60_000,
    queryFn: () => api.get<{ id: string | null; requested: string | null }>(`/api/discover/match/${id}${round ? '?fresh=1' : ''}`),
  })
  if (isFetching) return <p className="muted" role="status">{tr('Prüfe, ob Lidarr das Album laden kann…')}</p>
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (data?.id) return <RequestButton kind="album" id={data.id} title={title} requested={data.requested} label={tr('Album anfragen')} accent />
  const add = `https://harmony.pulsewidth.org.uk/release?url=${encodeURIComponent(`https://www.deezer.com/album/${id.slice(3)}`)}&category=preferred`
  return (
    <section className="set-card not-yet">
      <h2>{tr('Lidarr kennt das Album noch nicht')}</h2>
      <p>{tr('Es fehlt bei MusicBrainz, und nur von dort weiß Lidarr, was es gibt. Du kannst es dort mit einem kostenlosen Konto eintragen. Harmony füllt das meiste aus, du prüfst es und schickst es ab.')}</p>
      <p className="muted">{tr('Danach dauert es meist ein paar Stunden, bis Lidarr es findet.')}</p>
      <div className="inbox-buttons">
        <a className="pill solid" href={add} target="_blank" rel="noreferrer"><ExternalLink size={16} />{tr('Bei MusicBrainz eintragen')}</a>
        <button className="pill" onClick={() => setRound((n) => n + 1)}><RotateCw size={16} />{tr('Nochmal prüfen')}</button>
      </div>
    </section>
  )
}

/** Ein Album mit Titelliste, bevor man es anfragt. */
export function DiscoverAlbumPage() {
  const { id = '' } = useParams()
  const { data: a, isPending, error, refetch } = useDiscoverAlbum(id)
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (isPending) return <Loading as="hero" />
  const tracks = a.discs.flatMap((d) => d.tracks)
  const seconds = tracks.reduce((n, t) => n + (t.seconds ?? 0), 0)
  return (
    <div className="page">
      <header className="hero">
        <Cover src={a.cover} />
        <div><span className="kind">{KIND[a.kind]}</span><h1 className={a.title.length > 34 ? 'long' : a.title.length > 18 ? 'mid' : ''}>{a.title}</h1>
          <p>{a.artistId ? <Link to={`/entdecken/kuenstler/${a.artistId}`}>{a.artist}</Link> : <b>{a.artist}</b>}
            {a.year ? ` · ${a.year}` : ''}{tracks.length > 0 && ` · ${songCount(tracks.length)}`}{seconds > 0 && `, ${fmtTotal(seconds)}`}{a.label && ` · ${a.label}`}</p></div>
      </header>
      <div className="actions">
        {a.libraryId ? <Link className="pill accent" to={`/album/${a.libraryId}`}><Play size={16} fill="currentColor" />{tr('In deiner Bibliothek öffnen')}</Link>
          : isDeezer(a.id) ? <DeezerRequest id={a.id} title={a.title} />
          : <RequestButton kind="album" id={a.id} title={a.title} requested={a.requested} inLidarr={a.inLidarr} label={tr('Album anfragen')} accent />}
      </div>
      {!tracks.length && <p className="muted">{tr('Zu diesem Album ist noch keine Titelliste bekannt.')}</p>}
      {a.discs.map((d, i) => (
        <section className="section" key={i}>
          {a.discs.length > 1 && <h2>{d.title ?? tr('CD {0}', i + 1)}</h2>}
          <ol className="preview-tracks">
            {d.tracks.map((t, n) => (
              <li key={n}><span>{t.number}</span><div className="text"><b>{t.title}</b>{t.artist && <small>{t.artist}</small>}</div><time>{t.seconds ? fmtTime(t.seconds) : ''}</time></li>
            ))}
          </ol>
        </section>
      ))}
      <Source path="album" id={a.id} />
    </div>
  )
}
