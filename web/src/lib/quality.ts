import { tr } from './i18n'
/** Tonqualität „Automatisch“: das Original, solange die Leitung es schafft, sonst stufenweise weniger. */

export const AUTO = -1
/** 0 = Original, sonst kbit/s */
const LEVELS = [0, 320, 192, 128, 96]
/** So viel schneller als die Musik muss die Leitung sein, damit kleine Einbrüche nicht zu hören sind. */
const SPARE = 1.5
interface Track { bitRate?: number }

export const label = (level: number) => (level ? `${level} kbit/s` : tr('Original'))
/** Was eine Stufe an Leitung braucht. Ohne Angabe gilt, was verlustfreie Musik üblicherweise hat. */
export const need = (song: Track, level: number) => level || song.bitRate || 1000
/** Umwandeln lohnt sich nur, wenn dabei weniger herauskommt als das Original. */
export const levels = (song: Track) => LEVELS.filter((l) => !l || l < need(song, 0) * 0.9)
/** Die beste Stufe, die mit dieser Leitung sicher läuft. `null`: noch nichts bekannt, dann das Original probieren. */
export function choose(song: Track, kbit: number | null): number {
  const all = levels(song)
  return kbit === null ? 0 : all.find((l) => need(song, l) * SPARE <= kbit) ?? all.at(-1)!
}
/** Es stockt: mindestens eine Stufe tiefer. `null`, wenn es nicht weiter hinuntergeht. */
export function lower(song: Track, level: number, kbit: number | null): number | null {
  const below = levels(song).filter((l) => need(song, l) < need(song, level))
  return below.length ? below.find((l) => kbit !== null && need(song, l) * SPARE <= kbit) ?? (kbit === null ? below[0]! : below.at(-1)!) : null
}

/** Merkt sich, wie schnell die Leitung zuletzt war. */
export class Meter {
  kbit: number | null = null
  add(bytes: number, ms: number) {
    const now = (bytes * 8) / ms
    // Schlechter geht sofort, besser nur zur Hälfte. Lieber einen Song zu vorsichtig als einen Aussetzer.
    this.kbit = this.kbit === null || now < this.kbit ? now : (this.kbit + now) / 2
  }
  /** Mit dieser Stufe hat es gestockt, also reicht die Leitung dafür nicht. */
  stalled(rate: number) { this.kbit = Math.min(this.kbit ?? rate, rate) }
  reset() { this.kbit = null }
}
