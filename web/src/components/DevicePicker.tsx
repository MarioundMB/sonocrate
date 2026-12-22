import { Bluetooth, Cable, Check, MonitorSpeaker, Pencil, Smartphone, Speaker, Volume2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { choose, decline, elsewhere, others, rename, selfId, useConnect, type Device } from '../lib/connect'
import { useOutputs } from '../lib/outputs'
import { useMe } from '../lib/queries'
import { useUi } from '../lib/ui'

const ICON = { handy: Smartphone, browser: MonitorSpeaker, lautsprecher: Speaker } as const
/** „JBL Flip“ sagt mehr als „Pixel 9“, also steht die Box vorn, wenn eine verbunden ist. */
const label = (d: Pick<Device, 'name' | 'output'>) => (d.output && d.output.type !== 'geraet' ? d.output.name : d.name)
const Icon = ({ d, size = 24 }: { d: Device; size?: number }) => {
  const I = d.output?.type === 'bluetooth' ? Bluetooth : d.output?.type === 'kabel' ? Cable : ICON[d.kind] ?? Speaker
  return <I size={size} aria-hidden="true" />
}
export const openDevices = () => useUi.setState({ devices: true })

/** Knopf im Player. Steht ein Name dabei, spielt die Musik woanders. */
export function DeviceButton({ size = 18, named }: { size?: number; named?: boolean }) {
  const on = useConnect((s) => s.on)
  const target = useConnect((s) => s.target)
  const away = useConnect(elsewhere)
  if (!on) return null
  const text = target ? `Spielt auf ${label(target)}` : away ? `Läuft auf ${label(away)}` : null
  return (
    <button className={`icon-btn device-btn ${target ? 'on' : ''}`} aria-label={text ? `${text}. Gerät wechseln` : 'Gerät auswählen'} title={text ?? 'Gerät auswählen'} onClick={openDevices}>
      <MonitorSpeaker size={size} />{named && text && <span>{label((target ?? away)!)}</span>}
    </button>
  )
}
/** Schmale Zeile über dem kleinen Player auf dem Handy */
export function DeviceStrip() {
  const target = useConnect((s) => s.target)
  const away = useConnect(elsewhere)
  const d = target ?? away
  if (!d) return null
  return (
    <button className={`device-strip ${target ? 'on' : ''}`} onClick={() => (target ? openDevices() : void choose(d))}>
      <Icon d={d} size={16} /><span>{target ? `Spielt auf ${label(d)}` : `${label(d)}: ${d.song?.title ?? 'spielt gerade'}`}</span>{!target && <b>Steuern</b>}
    </button>
  )
}

export function DevicePicker() {
  const box = useRef<HTMLDialogElement>(null)
  const [naming, setNaming] = useState(false)
  const state = useConnect()
  const outputs = useOutputs()
  const admin = useMe().data?.isAdmin
  const close = () => useUi.setState({ devices: false })
  useEffect(() => { box.current?.showModal() }, [])
  const { target, moving, name } = state
  const self = state.devices.find((d) => d.id === selfId) ?? { id: selfId, name, kind: 'browser' as const, output: null, playing: false, song: null, busy: false }
  const row = (d: Device) => {
    const active = d.id === (target?.id ?? selfId)
    const mine = d.id === selfId
    const via = d.output && d.output.type !== 'geraet' ? `über ${mine ? 'dieses Gerät' : d.name}` : mine ? 'Dieses Gerät' : null
    const note = moving === d.id ? 'Verbinde…' : d.busy ? 'Hier hört gerade jemand anderes' : [via, !active && d.playing && d.song ? `spielt „${d.song.title}“` : null].filter(Boolean).join(' · ') || (d.kind === 'lautsprecher' ? 'Lautsprecher im WLAN' : 'Bereit')
    return (
      <li key={d.id}><button className={active ? 'on' : ''} aria-pressed={active} disabled={!!moving} onClick={() => void choose(d).then(() => { if (!useConnect.getState().moving) close() })}>
        <Icon d={d} /><span className="text"><b>{mine && !d.output ? name : label(d)}</b><small>{note}</small></span>{active ? <Check size={20} /> : d.playing && <Volume2 size={18} aria-hidden="true" />}
      </button></li>
    )
  }
  const rest = others(state)
  return (
    <dialog ref={box} className="picker device-picker" aria-label="Gerät auswählen" onClose={close} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="picker-body">
        <header><h2>Wo soll es spielen?</h2><button className="icon-btn" aria-label="Schließen" onClick={close}><X size={24} /></button></header>
        <ul className="device-list">{row(self)}{rest.map(row)}</ul>
        {!rest.length && <p className="muted">Öffne Sonocrate mit demselben Konto auf einem anderen Gerät, dann taucht es hier auf.</p>}
        {outputs.switchTo && (
          <section>
            <h3>An diesem Handy</h3>
            <ul className="device-list">{outputs.items.map((o) => (
              <li key={`${o.type}${o.name}`}><button className={o.active ? 'on' : ''} onClick={outputs.switchTo!}>
                {o.type === 'bluetooth' ? <Bluetooth size={24} /> : o.type === 'kabel' ? <Cable size={24} /> : <Smartphone size={24} />}
                <span className="text"><b>{o.name}</b><small>{o.active ? 'Ton kommt hier heraus' : 'Verbunden, tippen zum Umschalten'}</small></span>{o.active && <Check size={20} />}
              </button></li>
            ))}</ul>
            <button className="pill" onClick={outputs.switchTo}><Bluetooth size={16} />Bluetooth und Ausgabe</button>
          </section>
        )}
        {naming ? (
          <form className="picker-search" onSubmit={(e) => { e.preventDefault(); rename(String(new FormData(e.currentTarget).get('name'))); setNaming(false) }}>
            <input name="name" defaultValue={name} maxLength={40} autoFocus aria-label="Name dieses Geräts" /><button className="pill solid">Speichern</button>
          </form>
        ) : (
          <div className="picker-own">
            {target && <button className="pill" onClick={() => { decline(); close() }}>Nicht mehr steuern</button>}
            <button className="pill" onClick={() => setNaming(true)}><Pencil size={16} />Dieses Gerät umbenennen</button>
            {admin && <Link className="pill" to="/server#lautsprecher" onClick={close}><Speaker size={16} />WLAN-Lautsprecher</Link>}
          </div>
        )}
      </div>
    </dialog>
  )
}
