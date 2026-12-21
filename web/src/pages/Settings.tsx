import type { ReactNode } from 'react'
import { Slider } from '../components/bits'
import { CrossfadeView, Equalizer, SleepTimer, Toggle } from '../components/Sound'
import { useMe } from '../lib/queries'
import { ImportCard, PasswordCard } from '../components/Account'
import { player, usePlayer } from '../lib/player'
import { change, CROSSFADE_MAX, useSettings, type Loudness, type Settings } from '../lib/settings'

type Flag = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

function Row({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <div className="set-row"><span><b>{title}</b>{note && <small>{note}</small>}</span>{children}</div>
}
function Switch({ name, title, note }: { name: Flag; title: string; note?: string }) {
  const on = useSettings((s) => s[name])
  return <Row title={title} note={note}><Toggle on={on} label={title} onChange={(v) => change({ [name]: v })} /></Row>
}

export function SettingsPage() {
  const { crossfade, normalize, loudness, motion } = useSettings()
  const me = useMe().data
  const bitRate = usePlayer((s) => s.bitRate)
  return (
    <div className="page settings">
      <h1 className="page-title">Einstellungen</h1>

      <section className="set-card">
        <h2>Übergänge</h2>
        <CrossfadeView seconds={crossfade} />
        <div className="set-slider">
          <Slider value={crossfade} max={CROSSFADE_MAX} label="Überblenden" text={`${crossfade} Sekunden`} onChange={(v) => change({ crossfade: Math.round(v) })} />
          <b>{crossfade ? `${crossfade} s` : 'Aus'}</b>
        </div>
        <p className="muted">{crossfade ? 'Gilt nur für dieses Gerät.' : 'Aus: Der nächste Song startet ohne Pause und ohne Blende. Das stellst du auf jedem Gerät einzeln ein.'}</p>
        {crossfade > 0 && <Switch name="crossfadeAlbums" title="Auch innerhalb von Alben" note="Sonst laufen Songs, die auf dem Album aufeinander folgen, ohne Blende weiter." />}
        <Switch name="autoplay" title="Autoplay" note="Am Ende der Warteschlange geht es mit ähnlichen Songs weiter." />
      </section>

      <section className="set-card">
        <div className="set-head"><h2>Equalizer</h2><Toggle on={useSettings((s) => s.eq)} label="Equalizer" onChange={(eq) => change({ eq })} /></div>
        <Equalizer />
      </section>

      <section className="set-card">
        <h2>Lautstärke und Klang</h2>
        <Switch name="normalize" title="Lautstärke angleichen" note="Alle Songs gleich laut. Nutzt die ReplayGain-Werte in deinen Dateien." />
        {normalize && (
          <Row title="Pegel">
            <div className="segmented" role="group" aria-label="Pegel">
              {(['leise', 'normal', 'laut'] as Loudness[]).map((l) => <button key={l} aria-pressed={loudness === l} onClick={() => change({ loudness: l })}>{l[0]!.toUpperCase() + l.slice(1)}</button>)}
            </div>
          </Row>
        )}
        <Switch name="mono" title="Mono" note="Beide Kanäle auf beiden Seiten. Praktisch mit nur einem Kopfhörer." />
        <Row title="Tonqualität" note="Niedriger spart unterwegs Datenvolumen.">
          <select value={bitRate} aria-label="Tonqualität" onChange={(e) => player.setBitRate(Number(e.target.value))}>
            <option value={0}>Original</option><option value={320}>320 kbit/s</option><option value={192}>192 kbit/s</option><option value={128}>128 kbit/s</option>
          </select>
        </Row>
      </section>

      <section className="set-card"><h2>Sleep-Timer</h2><SleepTimer /></section>

      <section className="set-card">
        <h2>Privatsphäre und Anzeige</h2>
        <Switch name="privat" title="Private Sitzung" note="Was du jetzt hörst, taucht nicht in „Zuletzt gehört“ auf." />
        <Row title="Animationen" note="Aus schont Akku und Augen.">
          <Toggle on={motion === 'voll'} label="Animationen" onChange={(v) => change({ motion: v ? 'voll' : 'ruhig' })} />
        </Row>
      </section>

      {me?.canImport && <ImportCard />}
      {me?.source === 'eigen' && !(me.demo && !me.isAdmin) && <PasswordCard />}
    </div>
  )
}
