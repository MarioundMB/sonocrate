import type { ReactNode } from 'react'
import { Slider } from '../components/bits'
import { CrossfadeView, Equalizer, SleepTimer, Toggle } from '../components/Sound'
import { useMe } from '../lib/queries'
import { ImportCard, PasswordCard } from '../components/Account'
import { LanguagePicker } from '../components/LanguagePicker'
import { useCrash } from '../lib/outputs'
import { AUTO, label } from '../lib/quality'
import { toast } from '../lib/ui'
import { player, usePlayer } from '../lib/player'
import { change, CROSSFADE_MAX, useSettings, type Loudness, type Settings } from '../lib/settings'
import { locale, tr, trServer } from '../lib/i18n'

const LOUD: Record<Loudness, string> = { leise: tr('Leise'), normal: tr('Normal'), laut: tr('Laut') }

type Flag = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

export function Row({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <div className="set-row"><span><b>{title}</b>{note && <small>{note}</small>}</span>{children}</div>
}
export function Switch({ name, title, note }: { name: Flag; title: string; note?: string }) {
  const on = useSettings((s) => s[name])
  return <Row title={title} note={note}><Toggle on={on} label={title} onChange={(v) => change({ [name]: v })} /></Row>
}

export function CrossfadeSetting() {
  const crossfade = useSettings((s) => s.crossfade)
  return (
    <>
      <CrossfadeView seconds={crossfade} />
      <div className="set-slider">
        <Slider value={crossfade} max={CROSSFADE_MAX} label={tr('Überblenden')} text={tr('{0} Sekunden', crossfade)} onChange={(v) => change({ crossfade: Math.round(v) })} />
        <b>{crossfade ? `${crossfade} s` : tr('Aus')}</b>
      </div>
      <p className="muted">{crossfade ? tr('Gilt für jeden Songwechsel, auch innerhalb von Alben. Das stellst du auf jedem Gerät einzeln ein.') : tr('Aus: Der nächste Song startet ohne Pause und ohne Blende. Das stellst du auf jedem Gerät einzeln ein.')}</p>
    </>
  )
}
export function QualitySetting() {
  const bitRate = usePlayer((s) => s.bitRate)
  const quality = usePlayer((s) => s.quality)
  return (
        <Row title={tr('Tonqualität')} note={bitRate !== AUTO ? tr('Niedriger spart unterwegs Datenvolumen.') : tr('Immer das Beste, was deine Verbindung schafft.{0}', quality === null ? '' : tr(' Gerade: {0}.', label(quality)))}>
          <select value={bitRate} aria-label={tr('Tonqualität')} onChange={(e) => player.setBitRate(Number(e.target.value))}>
            <option value={AUTO}>{tr('Automatisch')}</option><option value={0}>{tr('Original')}</option><option value={320}>{tr('320 kbit/s')}</option><option value={192}>{tr('192 kbit/s')}</option><option value={128}>{tr('128 kbit/s')}</option>
          </select>
        </Row>
  )
}

export function SettingsPage() {
  const { normalize, loudness, motion } = useSettings()
  const me = useMe().data
  return (
    <div className="page settings">
      <h1 className="page-title">{tr('Einstellungen')}</h1>

      <section className="set-card">
        <h2>{tr('Übergänge')}</h2>
        <CrossfadeSetting />
        <Switch name="autoplay" title={tr('Autoplay')} note={tr('Am Ende der Warteschlange geht es mit ähnlichen Songs weiter.')} />
      </section>

      <section className="set-card">
        <div className="set-head"><h2>{tr('Equalizer')}</h2><Toggle on={useSettings((s) => s.eq)} label={tr('Equalizer')} onChange={(eq) => change({ eq })} /></div>
        <Equalizer />
      </section>

      <section className="set-card">
        <h2>{tr('Lautstärke und Klang')}</h2>
        <Switch name="normalize" title={tr('Lautstärke angleichen')} note={tr('Alle Songs gleich laut. Nutzt die ReplayGain-Werte in deinen Dateien.')} />
        {normalize && (
          <Row title={tr('Pegel')}>
            <div className="segmented" role="group" aria-label={tr('Pegel')}>
              {(['leise', 'normal', 'laut'] as Loudness[]).map((l) => <button key={l} aria-pressed={loudness === l} onClick={() => change({ loudness: l })}>{LOUD[l]}</button>)}
            </div>
          </Row>
        )}
        <Switch name="mono" title={tr('Mono')} note={tr('Beide Kanäle auf beiden Seiten. Praktisch mit nur einem Kopfhörer.')} />
        <QualitySetting />
      </section>

      <section className="set-card"><h2>{tr('Sleep-Timer')}</h2><SleepTimer /></section>

      <section className="set-card">
        <h2>{tr('Privatsphäre und Anzeige')}</h2>
        <Row title={tr('Sprache')} note={tr('Gilt auf diesem Gerät.')}><LanguagePicker /></Row>
        <Switch name="privat" title={tr('Private Sitzung')} note={tr('Was du jetzt hörst, taucht nicht in „Zuletzt gehört“ auf.')} />
        <Row title={tr('Animationen')} note={tr('Aus schont Akku und Augen.')}>
          <Toggle on={motion === 'voll'} label={tr('Animationen')} onChange={(v) => change({ motion: v ? 'voll' : 'ruhig' })} />
        </Row>
      </section>

      <CrashCard />
      {me?.canImport && <ImportCard />}
      {me?.source === 'eigen' && !(me.demo && !me.isAdmin) && <PasswordCard />}
      {/* Wer Sonocrate verändert und anderen anbietet, muss hier auf seinen eigenen Quellcode zeigen (AGPL, Abschnitt 13). */}
      <p className="rights">{tr('Sonocrate ist freie Software unter der AGPL-3.0, ohne Garantie.')} <a href="https://github.com/MarioundMB/sonocrate" target="_blank" rel="noreferrer">{tr('Quellcode und Lizenz')}</a></p>
    </div>
  )
}

/** Nur in der Handy-App und nur nach einem Absturz */
function CrashCard() {
  const c = useCrash((s) => s.last)
  if (!c) return null
  const when = new Date(c.time).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const text = [tr('Sonocrate, Absturz am {0}', when), trServer(c.reason), tr('{0}, WebView {1}', c.device, c.webview), c.details].join('\n')
  return (
    <section className="set-card">
      <h2>{tr('Letzter Absturz')}</h2>
      <p>{when}: {trServer(c.reason)}</p>
      <details className="set-details"><summary>{tr('Einzelheiten')}</summary><pre>{text}</pre></details>
      <button className="pill" onClick={() => navigator.clipboard.writeText(text).then(() => toast(tr('Kopiert')), () => toast(tr('Kopieren geht hier nicht. Markier den Text unter „Einzelheiten“.')))}>{tr('Bericht kopieren')}</button>
    </section>
  )
}
