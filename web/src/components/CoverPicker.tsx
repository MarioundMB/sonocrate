import { useMutation, useQuery } from '@tanstack/react-query'
import { ImagePlus, ImageUp, Pencil, RotateCcw, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, type CoverOption } from '../lib/api'
import { queryClient, useMe } from '../lib/queries'
import { toast } from '../lib/ui'
import { ArtistIdentity } from './ArtistIdentity'
import { ArtistNames } from './ArtistNames'
import { Empty, ErrorNote, Loading } from './bits'
import { tr } from '../lib/i18n'

const readBase64 = (file: File) => new Promise<string>((ok, fail) => {
  const reader = new FileReader()
  reader.onload = () => ok(String(reader.result).split(',')[1] ?? '')
  reader.onerror = () => fail(new Error(tr('Das Bild ließ sich nicht lesen')))
  reader.readAsDataURL(file)
})
/** Bilder hängen an fast jeder Ansicht, deshalb alles neu holen. */
export const refreshCovers = () => queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'covers' })

type Tab = 'bild' | 'wer' | 'namen'

/** Knopf und Auswahl, um ein falsches Bild auszutauschen. Nur für Admins mit eigener Bibliothek. */
export function CoverButton({ id, name, coverArt, round }: { id: string; name: string; coverArt?: string; round?: boolean }) {
  const me = useMe().data
  const [open, setOpen] = useState(false)
  if (!me?.isAdmin || me.source !== 'eigen') return null
  const label = round ? tr('Künstler bearbeiten') : tr('Cover ändern')
  return (
    <>
      <button className="icon-btn" aria-label={label} title={label} onClick={() => setOpen(true)}>{round ? <Pencil size={24} /> : <ImagePlus size={26} />}</button>
      {open && <CoverPicker id={id} name={name} round={round} changed={!!coverArt?.startsWith(`${id}~`)} close={() => setOpen(false)} />}
    </>
  )
}

export function CoverPicker({ id, name, round, changed, close, start = 'bild', onIdentity }: { id: string; name: string; round?: boolean; changed: boolean; close: () => void; start?: Tab; onIdentity?: (chosen: string | null) => void }) {
  const box = useRef<HTMLDialogElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const [tab, setTab] = useState<Tab>(start)
  const [query, setQuery] = useState('')
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => { box.current?.showModal() }, [])
  const found = useQuery({
    queryKey: ['covers', id, query], enabled: tab === 'bild', retry: false, staleTime: 5 * 60_000,
    queryFn: async () => (await api.get<{ items: CoverOption[] }>(`/api/covers/${id}${query ? `?query=${encodeURIComponent(query)}` : ''}`)).items,
  })
  const save = useMutation({
    mutationFn: async (what: { key: string } | { file: File } | null) => {
      if (!what) return api.del(`/api/covers/${id}`)
      return api.put(`/api/covers/${id}`, 'key' in what ? what : { image: await readBase64(what.file) })
    },
    onSuccess: (_r, what) => {
      void refreshCovers()
      toast(what ? tr('Bild geändert') : tr('Ursprüngliches Bild ist zurück'))
      close()
    },
  })
  const items = (found.data ?? []).filter((o) => !broken.has(o.key))
  const busy = save.isPending && save.variables && 'key' in save.variables ? save.variables.key : null
  return (
    <dialog ref={box} className="picker" aria-label={`${name} bearbeiten`} onClose={close} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="picker-body">
        <header><h2>{name}</h2><button className="icon-btn" aria-label={tr('Schließen')} onClick={close}><X size={24} /></button></header>
        {round && (
          <div className="chips">
            <button className="chip" aria-pressed={tab === 'bild'} onClick={() => setTab('bild')}>{tr('Bild')}</button>
            <button className="chip" aria-pressed={tab === 'wer'} onClick={() => setTab('wer')}>{tr('Zuordnen')}</button>
            <button className="chip" aria-pressed={tab === 'namen'} onClick={() => setTab('namen')}>{tr('Andere Namen')}</button>
          </div>
        )}
        {tab === 'namen' ? <ArtistNames id={id} close={close} /> : tab === 'wer' ? <ArtistIdentity id={id} done={(chosen) => { close(); onIdentity?.(chosen) }} /> : <>
        <form className="picker-search" onSubmit={(e) => { e.preventDefault(); setQuery(String(new FormData(e.currentTarget).get('q')).trim()) }}>
          <input name="q" type="search" enterKeyHint="search" aria-label={tr('Andere Suche')} placeholder={round ? tr('Anderer Name') : tr('Künstler und Album')} />
          <button className="pill" aria-label={tr('Suchen')}><Search size={18} /></button>
        </form>
        <div className="picker-own">
          <button className="pill" disabled={save.isPending} onClick={() => file.current?.click()}><ImageUp size={16} />{tr('Eigenes Bild')}</button>
          {changed && <button className="pill" disabled={save.isPending} onClick={() => save.mutate(null)}><RotateCcw size={16} />{tr('Ursprüngliches')}</button>}
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) save.mutate({ file: f }) }} />
        </div>
        {save.error && <p className="form-error" role="alert">{save.error.message}</p>}
        {found.error ? <ErrorNote error={found.error} retry={() => found.refetch()} />
          : found.isPending ? <><Loading /><p className="muted center">{tr('Suche passende Bilder. Das kann ein paar Sekunden dauern.')}</p></>
          : !items.length ? <Empty title={tr('Nichts gefunden')}><p>{tr('Such mit anderen Worten oder nimm ein eigenes Bild.')}</p></Empty>
          : <div className="picker-grid">{items.map((o) => (
            <button key={o.key} disabled={save.isPending} className={busy === o.key ? 'is-busy' : ''} onClick={() => save.mutate({ key: o.key })}>
              <span className={`cover ${round ? 'round' : ''}`}><img src={o.image} alt="" loading="lazy" referrerPolicy="no-referrer"
                ref={(el) => { if (el?.complete) el.classList.add('in') }} onLoad={(e) => e.currentTarget.classList.add('in')} onError={() => setBroken((s) => new Set(s).add(o.key))} /></span>
              <b>{o.title}</b><small>{busy === o.key ? tr('Lädt…') : o.note}</small>
            </button>
          ))}</div>}
        </>}
      </div>
    </dialog>
  )
}
