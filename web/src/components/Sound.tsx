import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { spectrum } from '../lib/audio'
import { calm } from '../lib/motion'
import { player, usePlayer } from '../lib/player'
import { change, CROSSFADE_MAX, EQ_BANDS, EQ_MAX, EQ_PRESETS, presetName, useSettings } from '../lib/settings'
import { comma, tr } from '../lib/i18n'

export function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return <button className="toggle" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}><i /></button>
}

const W = 600
const H = 200
const x = (i: number) => ((i + 0.5) / EQ_BANDS.length) * W
const y = (db: number) => H / 2 - (db / EQ_MAX) * (H / 2 - 14)

/** Weiche Kurve durch alle Regler. */
function curve(bands: number[]) {
  const pts: [number, number][] = [[0, y(bands[0]!)], ...bands.map((b, i) => [x(i), y(b)] as [number, number]), [W, y(bands.at(-1)!)]]
  return pts.slice(1).reduce((d, [px, py], i) => {
    const [ox, oy] = pts[i]!
    const m = (ox + px) / 2
    return `${d} C${m.toFixed(1)} ${oy.toFixed(1)} ${m.toFixed(1)} ${py.toFixed(1)} ${px.toFixed(1)} ${py.toFixed(1)}`
  }, `M0 ${pts[0]![1].toFixed(1)}`)
}
const hz = (f: number) => (f >= 1000 ? `${comma(f / 1000)} kHz` : tr('{0} Hz', f))
const dbText = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${comma(Math.abs(v).toFixed(1).replace('.0', ''))} dB`

/** Gleitet zu neuen Werten, statt zu springen. Beim Ziehen folgt die Kurve sofort. */
function useGlide(target: number[], instant: boolean) {
  const [shown, setShown] = useState(target)
  const now = useRef(target)
  useEffect(() => {
    if (instant || calm()) { now.current = target; return setShown(target) }
    const from = now.current
    const t0 = performance.now()
    let id = 0
    const frame = (t: number) => {
      const p = Math.min(1, (t - t0) / 450)
      const e = 1 - (1 - p) ** 4
      now.current = target.map((v, i) => from[i]! + (v - from[i]!) * e)
      setShown(now.current)
      if (p < 1) id = requestAnimationFrame(frame)
    }
    id = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(id)
  }, [target, instant])
  return shown
}

const BARS = 36
function Spectrum() {
  const ref = useRef<HTMLDivElement>(null)
  const playing = usePlayer((s) => s.playing)
  useEffect(() => {
    const bars = [...ref.current!.children] as HTMLElement[]
    if (!playing || calm()) return bars.forEach((b) => { b.style.transform = '' })
    let id = 0
    const frame = () => {
      const s = spectrum(BARS)
      if (s) bars.forEach((b, i) => { b.style.transform = `scaleY(${Math.max(0.02, s[i]!)})` })
      id = requestAnimationFrame(frame)
    }
    frame()
    return () => cancelAnimationFrame(id)
  }, [playing])
  return <div className="spectrum" ref={ref} aria-hidden="true">{Array.from({ length: BARS }, (_, i) => <i key={i} />)}</div>
}

export function Equalizer() {
  const { eq, eqBands } = useSettings()
  const [drag, setDrag] = useState<number | null>(null)
  const shown = useGlide(eqBands, drag !== null)
  const box = useRef<HTMLDivElement>(null)
  const name = presetName(eqBands)
  const put = (i: number, v: number) => {
    const value = Math.max(-EQ_MAX, Math.min(EQ_MAX, Math.round(v * 2) / 2))
    change({ eq: true, eqBands: eqBands.map((b, k) => (k === i ? value : b)) })
  }
  const move = (e: PointerEvent, i: number) => {
    const r = box.current!.getBoundingClientRect()
    const py = ((e.clientY - r.top) / r.height) * H
    put(i, ((H / 2 - py) / (H / 2 - 14)) * EQ_MAX)
  }
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 3, PageDown: -3 }[e.key]
    if (!step) return
    e.preventDefault()
    put(i, eqBands[i]! + step)
  }
  const line = curve(shown)
  return (
    <div className={`eq ${eq ? '' : 'off'}`}>
      <div className="eq-field" ref={box}>
        <Spectrum />
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="eq-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--accent)" stopOpacity=".45" /><stop offset="1" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs>
          <path d={`M0 ${H / 2}H${W}`} stroke="#ffffff33" strokeDasharray="4 6" vectorEffect="non-scaling-stroke" />
          <path d={`${line} V${H} H0Z`} fill="url(#eq-fill)" />
          <path d={line} fill="none" stroke="var(--accent)" strokeWidth="3" vectorEffect="non-scaling-stroke" />
        </svg>
        {EQ_BANDS.map((f, i) => (
          <button
            key={f} role="slider" className={`eq-knob ${drag === i ? 'held' : ''}`} aria-label={hz(f)} aria-orientation="vertical"
            aria-valuemin={-EQ_MAX} aria-valuemax={EQ_MAX} aria-valuenow={eqBands[i]} aria-valuetext={dbText(eqBands[i]!)}
            style={{ left: `${(x(i) / W) * 100}%`, top: `${(y(shown[i]!) / H) * 100}%` }}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(i) }}
            onPointerMove={(e) => drag === i && move(e, i)}
            onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)} onKeyDown={(e) => onKey(e, i)}
          ><span>{dbText(eqBands[i]!)}</span></button>
        ))}
      </div>
      <div className="eq-labels" aria-hidden="true">{EQ_BANDS.map((f) => <span key={f}>{hz(f)}</span>)}</div>
      <div className="presets" role="group" aria-label={tr('Voreinstellungen')}>
        {name === tr('Eigene Einstellung') && <button className="chip" aria-pressed>{name}</button>}
        {Object.entries(EQ_PRESETS).map(([k, bands]) => (
          <button key={k} className="chip" aria-pressed={k === name} onClick={() => change({ eq: true, eqBands: bands })}>{tr(k)}</button>
        ))}
      </div>
    </div>
  )
}

/** Zeigt, wie sich zwei Songs überlappen. */
export function CrossfadeView({ seconds }: { seconds: number }) {
  const half = (seconds / CROSSFADE_MAX) * 85
  const a = `M0 58 V14 H${200 - half} C${200} 14 ${200} 58 ${200 + half} 58Z`
  const b = `M400 58 V14 H${200 + half} C${200} 14 ${200} 58 ${200 - half} 58Z`
  return (
    <div className="xfade" aria-hidden="true">
      <svg viewBox="0 0 400 66" preserveAspectRatio="none">
        <path d={a} style={{ d: `path("${a}")` } as CSSProperties} fill="var(--accent)" fillOpacity=".75" />
        <path d={b} style={{ d: `path("${b}")` } as CSSProperties} fill="#fff" fillOpacity=".42" />
      </svg>
      <i /><span>{tr('Song 1')}</span><span>{tr('Song 2')}</span>
    </div>
  )
}

const TIMES = [5, 15, 30, 45, 60]
export function SleepTimer() {
  const sleep = usePlayer((s) => s.sleep)
  const [picked, setPicked] = useState<number | null>(null)
  const [, tick] = useState(0)
  useEffect(() => {
    if (typeof sleep !== 'number') return
    const id = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [sleep])
  const left = typeof sleep === 'number' ? Math.max(0, Math.round((sleep - Date.now()) / 1000)) : 0
  return (
    <div className="sleep">
      <div className="presets" role="group" aria-label={tr('Sleep-Timer')}>
        <button className="chip" aria-pressed={sleep === null} onClick={() => player.setSleep(null)}>{tr('Aus')}</button>
        {TIMES.map((m) => (
          <button key={m} className="chip" aria-pressed={typeof sleep === 'number' && picked === m} onClick={() => { setPicked(m); player.setSleep(m) }}>{tr('{0} Min.', m)}</button>
        ))}
        <button className="chip" aria-pressed={sleep === 'song'} onClick={() => player.setSleep('song')}>{tr('Ende des Songs')}</button>
      </div>
      {sleep !== null && <p className="muted" role="status">{sleep === 'song' ? tr('Stoppt nach diesem Song.') : tr('Stoppt in {0}:{1}. Die letzten Sekunden werden leiser.', Math.floor(left / 60), String(left % 60).padStart(2, '0'))}</p>}
    </div>
  )
}
