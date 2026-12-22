import type { MouseEvent } from 'react'
import { create } from 'zustand'
import { ndWrite, type Song } from './api'
import { tr } from './i18n'

export interface MenuState {
  x: number; y: number
  songs: Song[]
  /** Gesetzt, wenn der Song aus einer Playlist entfernt werden kann. */
  playlist?: { id: string; index: number }
}
interface UiState {
  toasts: { id: number; text: string }[]
  menu: MenuState | null
  panel: 'queue' | 'lyrics' | null
  fullscreen: boolean
  /** Auswahl, wo die Musik spielt */
  devices: boolean
  /** Song, dessen Mitwirkende gerade zu sehen sind */
  credits: Song | null
  /** Song mit mehreren Künstlern, von denen man sich gerade einen aussucht */
  people: Song | null
  stars: Record<string, boolean>
}
export const useUi = create<UiState>(() => ({ toasts: [], menu: null, panel: null, fullscreen: false, devices: false, credits: null, people: null, stars: {} }))

let toastId = 0
export function toast(text: string) {
  const id = ++toastId
  useUi.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, text }] }))
  setTimeout(() => useUi.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 3500)
}
export const toastError = (err: unknown) => toast(err instanceof Error ? err.message : tr('Das hat nicht geklappt'))

export function openMenu(e: MouseEvent, songs: Song[], playlist?: MenuState['playlist']) {
  e.preventDefault()
  e.stopPropagation()
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const point = e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : { x: r.right, y: r.bottom + 4 }
  useUi.setState({ menu: { ...point, songs, playlist } })
}
export const closeMenu = () => useUi.setState({ menu: null })
export const togglePanel = (panel: 'queue' | 'lyrics') =>
  useUi.setState((s) => ({ panel: s.panel === panel ? null : panel }))

export type StarKind = 'song' | 'album' | 'artist'
const STAR_PARAM = { song: 'id', album: 'albumId', artist: 'artistId' } as const

/** Zeigt das Herz sofort an und nimmt es zurück, falls der Server ablehnt. */
export async function setStar(kind: StarKind, id: string, on: boolean) {
  useUi.setState((s) => ({ stars: { ...s.stars, [id]: on } }))
  try {
    await ndWrite(on ? 'star' : 'unstar', { [STAR_PARAM[kind]]: id })
  } catch (err) {
    useUi.setState((s) => ({ stars: { ...s.stars, [id]: !on } }))
    toastError(err)
  }
}
