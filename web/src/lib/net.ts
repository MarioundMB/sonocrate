import { create } from 'zustand'
import { apiUrl, findRoute, isApp } from './server'
import { settings, useSettings } from './settings'

/** Ist der Server gerade zu erreichen? Das zählt, nicht ob das Handy Internet hat. */
const useNet = create<{ lost: boolean }>(() => ({ lost: !navigator.onLine }))
const back = new Set<() => void>()
/** Läuft jedes Mal, wenn die Verbindung wieder da ist oder der Offline-Modus endet. */
export const onBack = (fn: () => void) => { back.add(fn) }

export const isOffline = () => useNet.getState().lost || settings().offline
/** Verbindung wirklich weg, unabhängig vom Schalter */
export const isLost = () => useNet.getState().lost
export const useOffline = () => {
  const lost = useNet((s) => s.lost)
  return useSettings((s) => s.offline) || lost
}

let probing: Promise<void> | null = null
export function probe(): Promise<void> {
  probing ??= findRoute().then(() => fetch(apiUrl('/api/info'), { signal: AbortSignal.timeout(5000), cache: 'no-store' }))
    .then((r) => r.ok, () => false)
    .then((ok) => {
      const was = useNet.getState().lost
      useNet.setState({ lost: !ok })
      if (ok && was && !settings().offline) for (const fn of back) fn()
    })
    .finally(() => { probing = null })
  return probing
}

// Manche Geräte melden sich fälschlich offline. Dann entscheidet der Server.
if (!navigator.onLine) void probe()
addEventListener('offline', () => void probe())
addEventListener('online', () => void probe())
document.addEventListener('visibilitychange', () => { if (!document.hidden && (isApp || useNet.getState().lost)) void probe() })
// Aus dem WLAN gegangen oder hineingekommen
;(navigator as { connection?: EventTarget }).connection?.addEventListener?.('change', () => { if (isApp) void probe() })
setInterval(() => { if (useNet.getState().lost && !document.hidden) void probe() }, 15_000)
useSettings.subscribe((s, old) => { if (old.offline && !s.offline && !useNet.getState().lost) for (const fn of back) fn() })
