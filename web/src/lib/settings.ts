import { create } from 'zustand'
import { tr } from './i18n'

export const EQ_BANDS = [60, 150, 400, 1000, 2400, 15000] as const
export const EQ_MAX = 12
export const CROSSFADE_MAX = 12

/** Werte in dB, passend zu EQ_BANDS. */
export const EQ_PRESETS: Record<string, number[]> = {
  Neutral: [0, 0, 0, 0, 0, 0],
  'Mehr Bass': [7, 5, 2, 0, 0, 0],
  'Weniger Bass': [-7, -5, -2, 0, 0, 0],
  'Mehr Höhen': [0, 0, 0, 1, 4, 6],
  Rock: [5, 3, -1, 0, 3, 5],
  Pop: [-1, 1, 4, 4, 1, -1],
  'Hip-Hop': [6, 4, 0, -1, 1, 3],
  Elektronisch: [6, 4, -1, 1, 3, 5],
  Jazz: [3, 2, -1, 1, 2, 4],
  Klassik: [4, 3, -1, 0, 2, 4],
  Akustik: [4, 3, 1, 1, 3, 2],
  Stimme: [-4, -2, 2, 5, 4, 0],
  Abendmodus: [-3, -1, 1, 1, 0, -3],
}

export type Loudness = 'leise' | 'normal' | 'laut'

export interface Settings {
  /** Sekunden. 0 = Songs folgen direkt aufeinander. */
  crossfade: number
  autoplay: boolean
  normalize: boolean
  loudness: Loudness
  mono: boolean
  eq: boolean
  eqBands: number[]
  /** Private Sitzung: nichts wird an Navidrome gemeldet. */
  privat: boolean
  motion: 'voll' | 'ruhig'
  /** Von Hand eingeschaltet: Es zählt nur, was heruntergeladen ist. */
  offline: boolean
  /** kbit/s für Downloads, 0 = Original */
  downloadRate: number
  downloadWifi: boolean
  /** Bytes für den Zwischenspeicher, -1 = automatisch, 0 = aus */
  cacheLimit: number
}

const DEFAULTS: Settings = {
  crossfade: 0, autoplay: true, normalize: false, loudness: 'normal', mono: false,
  eq: false, eqBands: [0, 0, 0, 0, 0, 0], privat: false, motion: 'voll',
  offline: false, downloadRate: 320, downloadWifi: true, cacheLimit: -1,
}
const STORAGE = 'sonocrate.settings'

function restore(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE) ?? localStorage.getItem('plattenkiste.settings') ?? '{}')
    const bands = Array.isArray(raw.eqBands) && raw.eqBands.length === EQ_BANDS.length ? raw.eqBands : DEFAULTS.eqBands
    return { ...DEFAULTS, ...raw, eqBands: bands }
  } catch {
    return DEFAULTS
  }
}

export const useSettings = create<Settings>(restore)
export const settings = useSettings.getState
export function change(patch: Partial<Settings>) {
  useSettings.setState(patch)
  try { localStorage.setItem(STORAGE, JSON.stringify(settings())) } catch { /* Speicher gesperrt */ }
}

export const presetName = (bands: number[]) =>
  Object.keys(EQ_PRESETS).find((k) => EQ_PRESETS[k]!.every((v, i) => v === bands[i])) ?? tr('Eigene Einstellung')
