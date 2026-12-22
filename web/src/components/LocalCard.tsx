import { useMutation } from '@tanstack/react-query'
import { api } from '../lib/api'
import { queryClient, useLocal } from '../lib/queries'
import { toast } from '../lib/ui'
import { tr } from '../lib/i18n'

/** Adresse im Heimnetz. Die Handy-App nimmt sie von selbst, wenn sie den Server dort erkennt. */
export function LocalCard() {
  const { data } = useLocal()
  const save = useMutation({
    mutationFn: (address: string) => api.put<{ address: string | null }>('/api/local', { address }),
    onSuccess: (r) => { toast(r.address ? tr('Gespeichert') : tr('Kurzer Weg ausgeschaltet')); void queryClient.invalidateQueries({ queryKey: ['local'] }) },
  })
  if (!data) return null
  return (
    <section className="set-card">
      <h2>{tr('Direkt im Heimnetz')}</h2>
      <p className="muted">{tr('Ist ein Handy mit der App im selben Netz wie der Server, läuft alles direkt über diese Adresse und nicht über das Internet. Unterwegs nimmt sie wieder die normale.')}</p>
      <form className="set-form" key={data.address} onSubmit={(e) => { e.preventDefault(); save.mutate(String(new FormData(e.currentTarget).get('address'))) }}>
        <label>{tr('Adresse im Heimnetz')}<input name="address" defaultValue={data.address ?? ''} inputMode="url" autoCapitalize="none" autoComplete="off" placeholder="http://192.168.0.10:4600" /></label>
        <button className="pill solid" disabled={save.isPending}>{tr('Speichern')}</button>
      </form>
      {save.error && <p className="form-error" role="alert">{save.error.message}</p>}
      <p className="muted">{data.address && !data.byHand ? tr('Von selbst erkannt.') : data.address ? '' : data.byHand ? tr('Ausgeschaltet.') : tr('Öffne Sonocrate einmal direkt über die IP-Adresse des Servers, dann trägt sie sich von selbst ein.')}</p>
    </section>
  )
}
