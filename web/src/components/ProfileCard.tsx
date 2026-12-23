import { useMutation } from '@tanstack/react-query'
import { Camera, Trash2 } from 'lucide-react'
import { useRef } from 'react'
import { api, type Me } from '../lib/api'
import { applyMe, queryClient } from '../lib/queries'
import { toast, toastError } from '../lib/ui'
import { Avatar } from './Avatar'
import { tr } from '../lib/i18n'

const SIZE = 640
/** Quadratischer Ausschnitt aus der Mitte. Verkleinert wird hier, damit unterwegs kein ganzes Foto hochgeht. */
async function square(file: File): Promise<string> {
  const photo = await createImageBitmap(file).catch(() => { throw new Error(tr('Dieses Bild lässt sich nicht öffnen')) })
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const side = Math.min(photo.width, photo.height)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, SIZE, SIZE)
  ctx.drawImage(photo, (photo.width - side) / 2, (photo.height - side) / 2, side, side, 0, 0, SIZE, SIZE)
  photo.close()
  return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]!
}

/** Bild und Anzeigename. Beides liegt auf dem Server und erscheint auf allen Geräten. */
export function ProfileCard({ me, editable }: { me: Me; editable: boolean }) {
  const file = useRef<HTMLInputElement>(null)
  const done = (text: string) => (now: Me) => { applyMe(now); void queryClient.invalidateQueries({ queryKey: ['jellyfin'] }); toast(text) }
  const picture = useMutation({
    mutationFn: async (f: File | null) => (f ? api.put<Me>('/api/profile/picture', { image: await square(f) }) : api.del<Me>('/api/profile/picture')),
    onSuccess: (now, f) => done(f ? tr('Profilbild geändert') : tr('Profilbild entfernt'))(now), onError: toastError,
  })
  const rename = useMutation({ mutationFn: (name: string) => api.put<Me>('/api/profile', { name }), onSuccess: done(tr('Name geändert')) })
  return (
    <section className="set-card">
      <div className="profile">
        {editable
          ? <button className="avatar-edit" disabled={picture.isPending} aria-label={tr('Profilbild ändern')} onClick={() => file.current?.click()}><Avatar of={me} /><i><Camera size={16} /></i></button>
          : <Avatar of={me} />}
        <span className="text"><b>{me.name || me.username}</b><small>{me.name && me.name !== me.username ? `${me.username} · ` : ''}{me.isAdmin ? tr('Admin') : tr('Hörer')}</small></span>
      </div>
      {editable && (
        <>
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) picture.mutate(f) }} />
          <div className="profile-actions">
            <button className="pill" disabled={picture.isPending} onClick={() => file.current?.click()}><Camera size={16} />{picture.isPending ? tr('Speichere…') : me.picture ? tr('Anderes Bild') : tr('Bild auswählen')}</button>
            {me.picture && <button className="pill" disabled={picture.isPending} onClick={() => { if (confirm(tr('Profilbild entfernen? Ist Jellyfin verbunden, verschwindet es auch dort.'))) picture.mutate(null) }}><Trash2 size={16} />{tr('Entfernen')}</button>}
          </div>
          <form className="set-form" onSubmit={(e) => { e.preventDefault(); rename.mutate(String(new FormData(e.currentTarget).get('name'))) }}>
            <label>{tr('Anzeigename')}<input key={me.name} name="name" defaultValue={me.name ?? ''} placeholder={me.username} maxLength={40} autoComplete="nickname" /></label>
            <button className="pill solid" disabled={rename.isPending}>{tr('Speichern')}</button>
          </form>
          <p className="muted">{tr('Zum Anmelden gilt weiter „{0}“.', me.username)}</p>
          {rename.error && <p className="form-error" role="alert">{rename.error.message}</p>}
        </>
      )}
    </section>
  )
}
