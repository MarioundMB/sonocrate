import { useEffect } from 'react'
import { api, ApiError, listen } from './api'
import { onBack, probe } from './net'
import { isApp, onRoute, rememberLocal } from './server'
import { refreshDownloads } from './offline'
import { queryClient } from './queries'

/** Hängt nicht an der Bibliothek oder würde beim Neuladen nur durcheinanderspringen. */
const KEEP = new Set(['me', 'info', 'users', 'browse', 'covers', 'lidarr', 'lyrics', 'artistInfo', 'inbox'])
let seen: string | undefined

function onVersion(version: string) {
  if (seen && seen !== version)
    void queryClient.invalidateQueries({ predicate: ({ queryKey: [kind, type] }) => !KEEP.has(String(kind)) && !(kind === 'albums' && type === 'random') })
  if (seen && seen !== version) refreshDownloads()
  seen = version
}

/** Neue Songs erscheinen von allein, solange die Oberfläche zu sehen ist. Beim Zurückkommen holt sie Verpasstes nach. */
export function useLive(enabled: boolean) {
  useEffect(() => {
    if (!isApp) return
    // Kennt die App den kurzen Weg noch nicht oder hat er sich geändert, prüft sie ihn gleich.
    void api.get<{ address: string | null; key: string }>('/api/local').then((r) => { if (rememberLocal(r.address, r.key)) void probe() }, () => {})
  }, [])
  useEffect(() => {
    if (!enabled) return
    let stopped = false
    let failures = 0
    let connection: AbortController | null = null
    let retry: ReturnType<typeof setTimeout> | undefined
    let watchdog: ReturnType<typeof setTimeout> | undefined

    const connect = async () => {
      clearTimeout(retry)
      if (stopped || connection || document.hidden) return
      const mine = (connection = new AbortController())
      // Der Server meldet sich alle 25 Sekunden. Bleibt das aus, ist die Leitung tot, auch wenn sie offen aussieht.
      const alive = () => {
        failures = 0
        clearTimeout(watchdog)
        watchdog = setTimeout(() => mine.abort(), 60_000)
      }
      try {
        await listen(mine.signal, onVersion, alive)
      } catch (err) {
        // Ein älterer Server kennt das nicht, und ohne Anmeldung hat es keinen Sinn.
        if (err instanceof ApiError && [401, 404, 409].includes(err.status)) stopped = true
        failures++
      }
      clearTimeout(watchdog)
      if (connection === mine) connection = null
      if (!stopped && !document.hidden) retry = setTimeout(connect, Math.min(60_000, 1500 * 2 ** failures))
    }
    const onVisible = () => {
      if (!document.hidden) { failures = 0; return void connect() }
      connection?.abort()
      connection = null
    }
    void connect()
    onBack(onVisible)
    onRoute(() => { connection?.abort(); connection = null; onVisible() })
    document.addEventListener('visibilitychange', onVisible)
    addEventListener('online', onVisible)
    return () => {
      stopped = true
      clearTimeout(retry)
      clearTimeout(watchdog)
      connection?.abort()
      document.removeEventListener('visibilitychange', onVisible)
      removeEventListener('online', onVisible)
    }
  }, [enabled])
}
