import { useMutation } from '@tanstack/react-query'
import { Dices, ImagePlus, ImageUp, RotateCcw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, coverUrl, type Playlist } from '../lib/api'
import { draw, loadCovers, PALETTES, PATTERNS, type Art, type Pattern } from '../lib/cover-art'
import { toast, toastError } from '../lib/ui'
import { refreshCovers } from './CoverPicker'
import { Toggle } from './Sound'
import { tr } from '../lib/i18n'

/** Eigenes Bild für eine eigene Playlist */
export function PlaylistCoverButton({ list }: { list: Playlist }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="icon-btn" aria-label={tr('Playlist-Bild ändern')} title={tr('Playlist-Bild ändern')} onClick={() => setOpen(true)}><ImagePlus size={24} /></button>
      {open && <Editor list={list} close={() => setOpen(false)} />}
    </>
  )
}

const any = (n: number) => Math.floor(Math.random() * n)

function Editor({ list, close }: { list: Playlist; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState(list.name)
  const [written, setWritten] = useState(true)
  const [art, setArt] = useState<Omit<Art, 'text'>>({ pattern: 'verlauf', palette: any(PALETTES.length), seed: any(1e9), covers: [], photo: null })
  const change = (patch: Partial<typeof art>) => setArt((a) => ({ ...a, ...patch }))
  useEffect(() => {
    box.current?.showModal()
    const ids = [...new Map((list.entry ?? []).filter((s) => s.coverArt).map((s) => [s.albumId, s.coverArt!])).values()].slice(0, 9)
    let gone = false
    void loadCovers(ids.map((id) => coverUrl(id, 320)!)).then((covers) => { if (!gone) change({ covers }) })
    return () => { gone = true }
  }, [])
  useEffect(() => {
    const paint = () => { if (canvas.current) draw(canvas.current, { ...art, text: written ? title : '' }) }
    paint()
    // Beim ersten Mal ist die Schrift vielleicht noch nicht geladen.
    void document.fonts.load('900 40px "Figtree Variable"').then(paint, () => {})
  }, [art, title, written])

  const save = useMutation({
    mutationFn: async (reset: boolean) => {
      const url = `/api/playlists/${list.id}/cover`
      if (reset) return api.del(url)
      return api.put(url, { image: canvas.current!.toDataURL('image/jpeg', 0.9).split(',')[1] })
    },
    onSuccess: (_r, reset) => {
      void refreshCovers()
      toast(reset ? tr('Bild zurückgesetzt') : tr('Bild gespeichert'))
      close()
    },
  })
  const patterns = (Object.keys(PATTERNS) as Pattern[]).filter((p) => (p === 'cover' ? art.covers.length > 0 : p === 'foto' ? !!art.photo : true))
  const colors = art.pattern !== 'cover' && art.pattern !== 'foto'
  return (
    <dialog ref={box} className="picker cover-editor" aria-label={tr('Bild für {0}', list.name)} onClose={close} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="picker-body">
        <header><h2>{tr('Playlist-Bild')}</h2><button className="icon-btn" aria-label={tr('Schließen')} onClick={close}><X size={24} /></button></header>
        <canvas ref={canvas} width={1000} height={1000} role="img" aria-label={tr('Vorschau')} />
        <div className="picker-own">
          <button className="pill" onClick={() => file.current?.click()}><ImageUp size={16} />{tr('Eigenes Foto')}</button>
          <button className="pill" onClick={() => {
            const free = patterns.filter((p) => p !== 'foto')
            change({ pattern: free[any(free.length)]!, palette: any(PALETTES.length), seed: any(1e9) })
          }}><Dices size={16} />{tr('Überrasch mich')}</button>
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) createImageBitmap(f).then((photo) => { change({ photo, pattern: 'foto' }); setWritten(false) }, () => toastError(new Error(tr('Dieses Bild lässt sich nicht öffnen'))))
          }} />
        </div>
        <div className="chips" role="group" aria-label={tr('Motiv')}>{patterns.map((p) => <button key={p} className="chip" aria-pressed={art.pattern === p} onClick={() => change({ pattern: p, seed: art.pattern === p ? any(1e9) : art.seed })}>{PATTERNS[p]}</button>)}</div>
        {colors && <div className="swatches" role="group" aria-label={tr('Farbe')}>{PALETTES.map((p, i) => <button key={p.name} aria-label={p.name} aria-pressed={art.palette === i} style={{ background: `linear-gradient(135deg, ${p.a}, ${p.b})` }} onClick={() => change({ palette: i })} />)}</div>}
        <div className="set-row"><span><b>{tr('Schrift')}</b></span><Toggle on={written} label={tr('Schrift')} onChange={setWritten} /></div>
        {written && <div className="picker-search"><input value={title} maxLength={60} aria-label={tr('Text auf dem Bild')} onChange={(e) => setTitle(e.target.value)} /></div>}
        {save.error && <p className="form-error" role="alert">{save.error.message}</p>}
        <div className="cover-save">
          {list.coverArt?.startsWith(`${list.id}~`) && <button className="pill" disabled={save.isPending} onClick={() => save.mutate(true)}><RotateCcw size={16} />{tr('Zurücksetzen')}</button>}
          <button className="pill solid" disabled={save.isPending} onClick={() => save.mutate(false)}>{save.isPending ? tr('Speichere…') : tr('Speichern')}</button>
        </div>
      </div>
    </dialog>
  )
}
