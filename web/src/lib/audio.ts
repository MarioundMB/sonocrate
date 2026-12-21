import type { Song } from './api'
import { isApp } from './server'
import { EQ_BANDS, settings, useSettings, type Loudness } from './settings'

/**
 * Zwei Decks wie am DJ-Pult: Auf dem einen läuft der Song, das andere lädt den nächsten vor.
 *
 *   Deck ─ Angleichung ─ Blende ─┐
 *                                ├─ EQ (6 Bänder) ─ Reserve ─ Mono ─ Begrenzer ─ Analyse ─ Ausgang
 *   Deck ─ Angleichung ─ Blende ─┘
 *
 * Die Kette entsteht erst, wenn eine Einstellung sie braucht. Ohne sie spielt der Browser
 * direkt ab, das ist auf dem iPhone im Hintergrund zuverlässiger.
 */
export interface Deck {
  el: HTMLAudioElement
  key: number
  song?: Song
  /** Umgewandelte Streams lassen sich nicht spulen. Sie starten neu ab dieser Sekunde. */
  offset: number
  bitRate: number
  /** Heruntergeladenes wird erst von der Platte geholt. So lange steht hier das Warten darauf. */
  ready: Promise<void> | null
  /** Zählt mit, damit ein überholter Ladevorgang nichts mehr anrichtet */
  turn: number
  url?: string
  norm?: GainNode
  fade?: GainNode
}

const makeDeck = (): Deck => {
  const el = new Audio()
  el.preload = 'auto'
  // In der App liegt der Server unter einer fremden Adresse. Ohne das bliebe die Klangkette stumm.
  if (isApp) el.crossOrigin = 'anonymous'
  return { el, key: 0, offset: 0, bitRate: 0, ready: null, turn: 0 }
}
export const decks: [Deck, Deck] = [makeDeck(), makeDeck()]

interface Chain { ctx: AudioContext; eq: BiquadFilterNode[]; reserve: GainNode; mono: GainNode; analyser: AnalyserNode }
let chain: Chain | null = null

const needsChain = () => {
  const s = settings()
  return s.crossfade > 0 || s.eq || s.normalize || s.mono
}

/** Muss aus einem Klick heraus laufen, sonst bleibt der Ton im Browser gesperrt. */
export function wake() {
  if (needsChain() && !chain) build()
  if (chain && chain.ctx.state !== 'running') void chain.ctx.resume()
}

function build() {
  if (typeof AudioContext === 'undefined') return
  const ctx = new AudioContext({ latencyHint: 'playback' })
  const eq = EQ_BANDS.map((frequency, i) => new BiquadFilterNode(ctx, {
    type: i === 0 ? 'lowshelf' : i === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking',
    // Das oberste Band greift ab 9 kHz, damit es hörbar ist.
    frequency: i === EQ_BANDS.length - 1 ? 9000 : i === 0 ? 90 : frequency, Q: 0.9,
  }))
  const reserve = new GainNode(ctx)
  const mono = new GainNode(ctx)
  const limiter = new DynamicsCompressorNode(ctx, { threshold: -1, knee: 0, ratio: 20, attack: 0.002, release: 0.12 })
  const analyser = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0.8 })
  ;[...eq, reserve, mono, limiter, analyser].reduce<AudioNode>((a, b) => a.connect(b), new GainNode(ctx)).connect(ctx.destination)
  for (const deck of decks) {
    deck.norm = new GainNode(ctx)
    deck.fade = new GainNode(ctx)
    ctx.createMediaElementSource(deck.el).connect(deck.norm).connect(deck.fade).connect(eq[0]!)
  }
  chain = { ctx, eq, reserve, mono, analyser }
  apply()
}

const TARGET: Record<Loudness, number> = { leise: -1, normal: 4, laut: 7 }
const db = (v: number) => 10 ** (v / 20)

/** ReplayGain bezieht sich auf −18 LUFS. Der Spitzenwert verhindert Übersteuern. */
export function normGain(song: Song | undefined): number {
  const rg = song?.replayGain
  if (!settings().normalize || rg?.trackGain === undefined) return 1
  return Math.min(db(rg.trackGain + TARGET[settings().loudness]), 1 / Math.max(rg.trackPeak ?? 1, 0.05))
}

const glide = (p: AudioParam, v: number) => chain && p.setTargetAtTime(v, chain.ctx.currentTime, 0.04)

function apply() {
  if (!chain) return
  const s = settings()
  chain.eq.forEach((node, i) => glide(node.gain, s.eq ? s.eqBands[i]! : 0))
  // Anhebungen brauchen Luft nach oben, sonst arbeitet nur der Begrenzer.
  glide(chain.reserve.gain, s.eq ? db(-Math.max(0, ...s.eqBands) / 2) : 1)
  chain.mono.channelCount = s.mono ? 1 : 2
  chain.mono.channelCountMode = s.mono ? 'explicit' : 'max'
  for (const d of decks) if (d.norm) glide(d.norm.gain, normGain(d.song))
}
useSettings.subscribe(() => { wake(); apply() })

export function prepareDeck(deck: Deck, song: Song) {
  deck.song = song
  if (chain && deck.norm) deck.norm.gain.setValueAtTime(normGain(song), chain.ctx.currentTime)
  setFade(deck, 1)
}

export function setFade(deck: Deck, value: number) {
  if (!chain || !deck.fade) return
  deck.fade.gain.cancelScheduledValues(chain.ctx.currentTime)
  deck.fade.gain.setValueAtTime(value, chain.ctx.currentTime)
}

const CURVE = 64
const rise = Float32Array.from({ length: CURVE }, (_, i) => Math.sin((i / (CURVE - 1)) * (Math.PI / 2)))
const fall = Float32Array.from(rise).reverse()

/** Blende mit gleicher Gesamtlautstärke. Läuft im Audio-Thread, also auch im Hintergrund sauber. */
export function crossfade(from: Deck, to: Deck, seconds: number): boolean {
  if (!chain || !from.fade || !to.fade) return false
  const now = chain.ctx.currentTime
  for (const [deck, curve] of [[from, fall], [to, rise]] as const) {
    deck.fade!.gain.cancelScheduledValues(now)
    deck.fade!.gain.setValueCurveAtTime(curve, now, seconds)
  }
  return true
}

const freq = new Uint8Array(512)
/** Spektrum in `n` Balken, je 0 bis 1. `null`, solange die Klangkette nicht läuft. */
export function spectrum(n: number): number[] | null {
  if (!chain || chain.ctx.state !== 'running') return null
  chain.analyser.getByteFrequencyData(freq)
  // Logarithmisch verteilt, so wie wir Tonhöhen hören.
  return Array.from({ length: n }, (_, i) => {
    const a = Math.floor(1.5 * 260 ** (i / n))
    const b = Math.max(a + 1, Math.floor(1.5 * 260 ** ((i + 1) / n)))
    let max = 0
    for (let k = a; k < b && k < freq.length; k++) max = Math.max(max, freq[k]!)
    return max / 255
  })
}
