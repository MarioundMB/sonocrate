import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { api, type Song, type SongCredits } from '../lib/api'
import { useUi } from '../lib/ui'
import { ErrorNote, Loading } from './bits'

/** Rollen, wie MusicBrainz und die Dateien sie nennen. Reihenfolge = Reihenfolge der Anzeige. */
const ROLES: [string, string[]][] = [
  ['Künstler', ['artist']], ['Mit dabei', ['guest']], ['Gesang', ['vocal']], ['Producer', ['producer']], ['Songwriter', ['writer', 'composer', 'lyricist', 'librettist', 'translator']],
  ['Remix', ['remixer', 'mix-DJ']], ['Arrangement', ['arranger', 'orchestrator', 'instrument arranger', 'vocal arranger']], ['Musiker', ['instrument', 'performer', 'performing orchestra', 'programming', 'conductor']],
  ['Mix und Technik', ['mix', 'engineer', 'recording', 'mastering', 'sound', 'audio', 'editor', 'balance']],
]
const DETAIL: Record<string, string> = { composer: 'Musik', lyricist: 'Text', mix: 'Mix', mastering: 'Mastering', recording: 'Aufnahme', engineer: 'Tontechnik', programming: 'Programmierung', conductor: 'Dirigent' }
const NOTE: Record<string, string> = { co: 'Co-Producer', executive: 'ausführend', additional: 'zusätzlich', assistant: 'Assistenz', guest: 'Gast', 'lead vocals': 'Hauptstimme', 'background vocals': 'Hintergrund', guitar: 'Gitarre', drums: 'Schlagzeug', 'drums (drum set)': 'Schlagzeug', bass: 'Bass', 'bass guitar': 'Bass', piano: 'Klavier', violin: 'Geige', keyboard: 'Keyboard', synthesizer: 'Synthesizer' }

export function CreditsDialog({ song }: { song: Song }) {
  const box = useRef<HTMLDialogElement>(null)
  const close = () => useUi.setState({ credits: null })
  const { data, error, isPending, refetch } = useQuery({ queryKey: ['credits', song.id], retry: false, queryFn: () => api.get<SongCredits>(`/api/songs/${song.id}/credits`) })
  useEffect(() => { box.current?.showModal() }, [])
  const groups = (data ? [...ROLES, ['Weitere', []] as [string, string[]]] : []).map(([title, roles]) => {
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
    <dialog ref={box} className="picker" aria-label={`Mitwirkende bei ${song.title}`} onClose={close} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="picker-body">
        <header><h2>Mitwirkende</h2><button className="icon-btn" aria-label="Schließen" onClick={close}><X size={24} /></button></header>
        <p className="muted">{song.title}</p>
        {error ? <ErrorNote error={error} retry={() => refetch()} /> : isPending ? <Loading /> : (
          <>
            <dl className="credit-list">{groups.map((g) => (
              <div key={g.title}><dt>{g.title}</dt>{g.people.map((p) => (
                <dd key={p.name}>{p.artistId ? <Link to={`/artist/${p.artistId}`} onClick={close}>{p.name}</Link> : <span>{p.name}</span>}{p.notes.length > 0 && <small>{[...new Set(p.notes)].join(', ')}</small>}</dd>
              ))}</div>
            ))}</dl>
            {!data.items.some((i) => !['artist', 'guest'].includes(i.role)) && <p className="muted">{data.failed ? 'MusicBrainz antwortet gerade nicht. Versuch es später noch einmal.' : 'Producer und Songwriter sind zu diesem Song nicht eingetragen.'}</p>}
            {data.source && <p className="rights">Angaben von {data.source}</p>}
          </>
        )}
      </div>
    </dialog>
  )
}
