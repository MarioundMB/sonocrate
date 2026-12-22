import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api, type LidarrConfig, type LidarrOptions } from '../lib/api'
import { queryClient } from '../lib/queries'
import { toast, toastError } from '../lib/ui'
import { ErrorNote, Loading } from './bits'
import { Toggle } from './Sound'

/** Lidarr verbinden, ändern oder trennen. Der Schlüssel geht nur zum Server, nie zurück. */
export function LidarrCard() {
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['lidarr-config'], staleTime: 0, queryFn: () => api.get<LidarrConfig>('/api/lidarr/config') })
  if (error) return <ErrorNote error={error} retry={() => refetch()} />
  if (isPending) return <Loading as="list" />
  if (data.demo) return null
  return <Form key={`${data.url}${data.connected}`} config={data} />
}

function Form({ config }: { config: LidarrConfig }) {
  const [v, setV] = useState({ url: config.url, apiKey: '', rootFolder: config.rootFolder, qualityProfileId: config.qualityProfileId, metadataProfileId: config.metadataProfileId, autoApprove: config.autoApprove })
  const [options, setOptions] = useState<LidarrOptions>()
  const change = (patch: Partial<typeof v>) => setV({ ...v, ...patch })
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: ['lidarr-config'] })
    void queryClient.invalidateQueries({ queryKey: ['me'] })
  }
  const test = useMutation({
    mutationFn: () => api.post<LidarrOptions>('/api/lidarr/test', v),
    onSuccess: (o) => {
      setOptions(o)
      // Nur vorschlagen, was es dort wirklich gibt.
      const known = (list: { id: number }[], id: number | null) => (list.some((p) => p.id === id) ? id : (list[0]?.id ?? null))
      setV((now) => ({
        ...now, rootFolder: o.rootFolders.includes(now.rootFolder) ? now.rootFolder : (o.rootFolders[0] ?? ''),
        qualityProfileId: known(o.qualityProfiles, now.qualityProfileId), metadataProfileId: known(o.metadataProfiles, now.metadataProfileId),
      }))
    },
  })
  const save = useMutation({ mutationFn: () => api.put('/api/lidarr/config', v), onSuccess: () => { toast('Lidarr verbunden'); done() } })
  const drop = useMutation({ mutationFn: () => api.del('/api/lidarr/config'), onSuccess: () => { toast('Lidarr getrennt'); done() }, onError: toastError })
  const failed = test.error ?? save.error
  return (
    <section className="set-card">
      <div className="set-head">
        <h2>Lidarr</h2>
        {config.connected && <button className="pill" disabled={drop.isPending} onClick={() => { if (confirm('Lidarr trennen? Suche und Anfragen verschwinden für alle Nutzer. In Lidarr selbst ändert sich nichts.')) drop.mutate() }}>Trennen</button>}
      </div>
      <p className="muted">{config.connected ? `Verbunden${config.fromEnv ? ' über die .env. Was du hier speicherst, geht vor.' : '.'}` : 'Optional. Damit können Nutzer fehlende Musik anfragen. Ohne Lidarr taucht davon nichts auf.'}</p>
      {config.hidesSingles && !options && <SinglesHint />}
      {config.connected && <p className="muted">{config.knowsDeezer ? 'Deezer ist in Lidarr aktiv. Sonocrate kann damit auch Alben anfragen, die MusicBrainz nicht kennt.' : 'Lidarr kennt nur, was bei MusicBrainz steht. Mit dem Plugin Tubifarry (Deezer und MetaMix eingeschaltet) kann Sonocrate auch Alben und Singles von Deezer anfragen.'}</p>}
      <form className="set-form" onSubmit={(e) => { e.preventDefault(); save.reset(); test.mutate() }}>
        <label>Adresse<input value={v.url} onChange={(e) => { change({ url: e.target.value }); setOptions(undefined) }} inputMode="url" autoCapitalize="none" autoComplete="off" placeholder="http://192.168.0.10:8686" required /></label>
        <label>API-Key<input value={v.apiKey} onChange={(e) => { change({ apiKey: e.target.value }); setOptions(undefined) }} type="password" autoComplete="off" placeholder={config.connected ? 'gespeichert' : ''} required={!config.connected} /></label>
        <button className="pill solid" disabled={test.isPending}>{test.isPending ? 'Prüfe…' : 'Prüfen'}</button>
      </form>
      <p className="muted">Den API-Key findest du in Lidarr unter Settings, General, Security.</p>
      {failed && <p className="form-error" role="alert">{failed.message}</p>}
      {options && (
        <>
          <p role="status">Lidarr {options.version} gefunden.</p>
          <div>
            <Pick label="Musikordner" value={v.rootFolder} list={options.rootFolders.map((f) => [f, f])} onChange={(rootFolder) => change({ rootFolder })} />
            <Pick label="Qualität" value={String(v.qualityProfileId ?? '')} list={options.qualityProfiles.map((p) => [String(p.id), p.name])} onChange={(id) => change({ qualityProfileId: Number(id) })} />
            <Pick label="Metadaten" value={String(v.metadataProfileId ?? '')} list={options.metadataProfiles.map((p) => [String(p.id), p.name])} onChange={(id) => change({ metadataProfileId: Number(id) })} />
            {v.metadataProfileId !== null && options.withoutSingles.includes(v.metadataProfileId) && <SinglesHint />}
            <div className="set-row pick-row"><span><b>Ohne Freigabe</b><small>Anfragen aller Nutzer gehen sofort an Lidarr.</small></span><Toggle on={v.autoApprove} label="Ohne Freigabe" onChange={(autoApprove) => change({ autoApprove })} /></div>
          </div>
          <button className="pill accent" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Verbinde…' : 'Speichern und verbinden'}</button>
        </>
      )}
    </section>
  )
}

const SinglesHint = () => (
  <p className="hint" role="note"><b>Lidarr blendet Singles und EPs aus.</b> Dann fehlen viele Songs, wenn du einen ganzen Künstler anfragst. Schalte sie in Lidarr ein: Settings, Profiles, Metadata Profiles, dein Profil öffnen, „Single“ und „EP“ anhaken.</p>
)

const Pick = ({ label, value, list, onChange }: { label: string; value: string; list: [string, string][]; onChange: (v: string) => void }) => (
  <div className="set-row pick-row"><span><b>{label}</b></span>
    <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>{list.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
  </div>
)
