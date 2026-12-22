import { create } from 'zustand'
import type { Output } from './connect'

/** Womit das Handy gerade verbunden ist. Füllt nur die Handy-App (`native.ts`), im Browser bleibt es leer. */
export const useOutputs = create<{ items: (Output & { active: boolean })[]; switchTo: (() => void) | null }>(() => ({ items: [], switchTo: null }))

export interface Crash { time: number; reason: string; details: string; device: string; webview: string }
/** Letzter Absturz der Handy-App */
export const useCrash = create<{ last: Crash | null }>(() => ({ last: null }))
