import { useQuery } from '@tanstack/react-query'
import { ChevronRight, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { api, type Song, type SongCredits } from '../lib/api'
import { useMe } from '../lib/queries'
import { useUi } from '../lib/ui'
import { Cover, ErrorNote, Loading } from './bits'
import { tr } from '../lib/i18n'

/** Rollen, wie MusicBrainz und die Dateien sie nennen. Reihenfolge = Reihenfolge der Anzeige. */
const ROLES: [string, string[]][] = [
  [tr('Künstler|mehrere'), ['artist']], [tr('Mit dabei'), ['guest']], [tr('Gesang'), ['vocal']], [tr('Producer'), ['producer']], [tr('Songwriter'), ['writer', 'composer', 'lyricist', 'librettist', 'translator']],
  [tr('Remix'), ['remixer', 'mix-DJ']], [tr('Arrangement'), ['arranger', 'orchestrator', 'instrument arranger', 'vocal arranger']], [tr('Musiker'), ['instrument', 'performer', 'performing orchestra', 'programming', 'conductor']],
  [tr('Mix und Technik'), ['mix', 'engineer', 'recording', 'mastering', 'sound', 'audio', 'editor', 'balance']],
]
const DETAIL: Record<string, string> = { composer: tr('Musik'), lyricist: tr('Text'), mix: tr('Mix'), mastering: tr('Mastering'), recording: tr('Aufnahme'), engineer: tr('Tontechnik'), programming: tr('Programmierung'), conductor: tr('Dirigent') }
const NOTE: Record<string, string> = { co: tr('Co-Producer'), executive: tr('ausführend'), additional: tr('zusätzlich'), assistant: tr('Assistenz'), guest: tr('Gast'), 'lead vocals': tr('Hauptstimme'), 'background vocals': tr('Hintergrund'), guitar: tr('Gitarre'), drums: tr('Schlagzeug'), 'drums (drum set)': tr('Schlagzeug'), bass: tr('Bass'), 'bass guitar': tr('Bass'), piano: tr('Klavier'), violin: tr('Geige'), keyboard: tr('Keyboard'), synthesizer: tr('Synthesizer') }

const useCredits = (id: string, enabled = true) => useQuery({ queryKey: ['credits', id], retry: false, enabled, queryFn: () => api.get<SongCredits>(`/api/songs/${id}/credits`) })
/** Wer keine eigene Seite hat, führt zur Suche. So geht ein Tipp nie ins Leere. */
const pageOf = (name: string, id?: string | null) => (id ? `/artist/${id}` : `/suche?q=${encodeURIComponent(name)}`)
/** Schließt alles, was über der Seite liegt, auch wenn sie dahinter schon offen ist. */
const leave = () => useUi.setState({ credits: null, people: null, fullscreen: false })

/** Auswahl, zu welchem Künstler oder Producer es gehen soll */
export function PeoplePicker({ song }: { song: Song }) {
  const box = useRef<HTMLDialogElement>(null)
  const close = () => useUi.setState({ people: null })
  const own = useMe().data?.source === 'eigen'
  const { data, isLoading } = useCredits(song.id, own)
  useEffect(() => { box.current?.showModal() }, [])
  const list = new Map<string, { name: string; id?: string | null; cover?: string; roles: string[] }>()
  const add = (name: string, role: string, id?: string | null, cover?: string) => {
    const p = list.get(name)
    if (!p) list.set(name, { name, id, cover, roles: [role] })
    else if (!p.roles.includes(role)) p.roles.push(role)
  }
  // Die Künstler stehen sofort da, Producer kommen dazu, sobald sie nachgeschlagen sind.
  if (!data) for (const a of song.artists ?? []) add(a.name, tr('Künstler'), a.id, a.id)
  const label: Record<string, string> = { artist: tr('Künstler'), guest: tr('Mit dabei'), producer: tr('Producer'), remixer: tr('Remix') }
  for (const i of data?.items ?? []) if (label[i.role]) add(i.name, label[i.role]!, i.artistId, i.coverArt)
  return (
    <dialog ref={box} className="picker people" aria-label={tr('Künstler auswählen')} onClose={close} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="picker-body">
        <header><h2>{tr('Künstler|mehrere')}</h2><button className="icon-btn" aria-label={tr('Schließen')} onClick={close}><X size={24} /></button></header>
        <div>{[...list.values()].map((p) => (
          <Link key={p.name} className="person" to={pageOf(p.name, p.id)} onClick={leave}><Cover id={p.cover} size={96} round /><span className="text"><b>{p.name}</b><small>{p.roles.join(', ')}</small></span><ChevronRight size={20} aria-hidden="true" /></Link>
        ))}</div>
        {isLoading && <p className="muted" role="status">{tr('Suche Producer…')}</p>}
      </div>
    </dialog>
  )
}

export function CreditsDialog({ song }: { song: Song }) {
  const box = useRef<HTMLDialogElement>(null)
  const close = () => useUi.setState({ credits: null })
  const { data, error, isPending, refetch } = useCredits(song.id)
  useEffect(() => { box.current?.showModal() }, [])
  const groups = (data ? [...ROLES, [tr('Weitere'), []] as [string, string[]]] : []).map(([title, roles]) => {
    const mine = data!.items.filter((i) => (roles.length ? roles.includes(i.role) : !ROLES.some(([, all]) => all.includes(i.role))))
    // Wer Musik und Text schrieb, steht einmal da.
    const people = new Map<string, { name: string; artistId: string | null; notes: string[] }>()
    for (const i of mine) {
      const p = people.get(i.name) ?? { name: i.name, artistId: i.artistId, notes: [] }
      p.notes.push(...[DETAIL[i.role] ?? (roles.length ? '' : i.role), ...(i.note?.split(', ').map((n) => NOTE[n] ?? n) ?? [])].filter(Boolean))
      people.set(i.name, p)
    }
    return { title, people: [...people.values()] }
  }).filter((g) => g.people.length)
  return (
    <dialog ref={box} className="picker" aria-label={tr('Mitwirkende bei {0}', song.title)} onClose={close} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="picker-body">
        <header><h2>{tr('Mitwirkende')}</h2><button className="icon-btn" aria-label={tr('Schließen')} onClick={close}><X size={24} /></button></header>
        <p className="muted">{song.title}</p>
        {error ? <ErrorNote error={error} retry={() => refetch()} /> : isPending ? <Loading /> : (
          <>
            <dl className="credit-list">{groups.map((g) => (
              <div key={g.title}><dt>{g.title}</dt>{g.people.map((p) => (
                <dd key={p.name}><Link to={pageOf(p.name, p.artistId)} onClick={leave}>{p.name}</Link>{p.notes.length > 0 && <small>{[...new Set(p.notes)].join(', ')}</small>}</dd>
              ))}</div>
            ))}</dl>
            {!data.items.some((i) => !['artist', 'guest'].includes(i.role)) && <p className="muted">{data.failed ? tr('MusicBrainz antwortet gerade nicht. Versuch es später noch einmal.') : tr('Producer und Songwriter sind zu diesem Song nicht eingetragen.')}</p>}
            {data.source && <p className="rights">{tr('Angaben von {0}', data.source)}</p>}
          </>
        )}
      </div>
    </dialog>
  )
}
