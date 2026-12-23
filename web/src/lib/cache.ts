/**
 * Zwischenspeicher für gehörte und gleich folgende Songs, damit nicht jedes Mal der Server gefragt wird.
 * Anders als Downloads (offline.ts) verwaltet er sich selbst und wirft Altes von allein weg.
 */
import { create } from 'zustand'
import { streamUrl, type Song } from './api'
import { autoLimit, evict, goodEnough, mark, type Cached } from './cache-rules'
import { isOffline } from './net'
import { activeServer, isApp } from './server'
import { settings, useSettings } from './settings'

export const useCache = create<{ songs: number; bytes: number }>(() => ({ songs: 0, bytes: 0 }))
const known = new Map<string, Cached>()
const show = () => useCache.setState({ songs: known.size, bytes: [...known.values()].reduce((n, c) => n + c.bytes, 0) })

let db: IDBDatabase | null = null
const done = <T>(req: IDBRequest<T>) => new Promise<T>((ok, fail) => { req.onsuccess = () => ok(req.result); req.onerror = () => fail(req.error) })
/** Angaben und Musik immer zusammen, damit nie eins ohne das andere übrig bleibt. */
const write = (fn: (info: IDBObjectStore, audio: IDBObjectStore) => void) => new Promise<void>((ok, fail) => {
  if (!db) return ok()
  const tx = db.transaction(['info', 'audio'], 'readwrite')
  tx.oncomplete = () => ok()
  tx.onerror = tx.onabort = () => fail(tx.error ?? new Error('Speicher'))
  fn(tx.objectStore('info'), tx.objectStore('audio'))
})

export const cacheReady: Promise<void> = (async () => {
  if (isApp && !activeServer()) return
  try {
    const req = indexedDB.open(`sonocrate-puffer${isApp ? `:${activeServer()?.url}` : ''}`, 1)
    req.onupgradeneeded = () => { for (const s of ['info', 'audio']) req.result.createObjectStore(s) }
    db = await done(req)
    for (const c of await done<Cached[]>(db.transaction('info').objectStore('info').getAll())) known.set(c.id, c)
    show()
    await trim()
  } catch { db = null /* Gesperrter Speicher: dann kommt eben alles vom Server */ }
})()

export const cacheOn = () => !!db && settings().cacheLimit !== 0
export const hasCached = (id: string) => known.has(id)
/** Kann dieser Song von hier kommen, ohne dass es schlechter klingt? Ohne Verbindung ist alles besser als nichts. */
export const cachedFor = (song: Song, wanted: number) => goodEnough(known.get(song.id), song, isOffline() ? 1 : wanted)

export async function readCached(id: string): Promise<Blob | null> {
  const c = known.get(id)
  if (!db || !c) return null
  const blob = await done<Blob | undefined>(db.transaction('audio').objectStore('audio').get(id)).catch(() => undefined)
  if (!blob) { await forgetCached([id]); return null }
  c.at = Date.now()
  void write((info) => info.put(c, id)).catch(() => {})
  return blob
}
export async function forgetCached(ids: string[]) {
  const gone = ids.filter((id) => known.delete(id))
  if (!gone.length) return
  show()
  await write((info, audio) => { for (const id of gone) { info.delete(id); audio.delete(id) } }).catch(() => {})
}
/** Sagt, ob dadurch Platz frei geworden ist. */
export async function clearCache(): Promise<boolean> {
  await cacheReady
  stopCaching()
  const any = known.size > 0
  known.clear()
  show()
  await write((info, audio) => { info.clear(); audio.clear() }).catch(() => {})
  return any
}

export async function cacheLimit(): Promise<number> {
  const set = settings().cacheLimit
  if (set >= 0) return set
  const e = await navigator.storage?.estimate?.().catch(() => undefined)
  return e?.quota ? autoLimit(e.quota - (e.usage ?? 0) + useCache.getState().bytes) : 500e6
}
async function trim(keep?: ReadonlySet<string>, extra = 0) { await forgetCached(evict(known.values(), (await cacheLimit()) - extra, keep)) }
useSettings.subscribe((s, old) => { if (s.cacheLimit !== old.cacheLimit) void (s.cacheLimit === 0 ? clearCache() : trim()) })

// --- Holen ------------------------------------------------------------------

let busy: { id: string; stop: AbortController } | null = null
/** Songs, bei denen es gerade nicht ging, und bis wann wir sie in Ruhe lassen */
const paused = new Map<string, number>()
export const isCaching = (id?: string) => !!busy && (!id || busy.id === id)
export const mayCache = (id: string) => (paused.get(id) ?? 0) < Date.now()
export function stopCaching(id?: string) { if (isCaching(id)) { busy!.stop.abort(); busy = null } }

/** Unterwegs zählt jedes Megabyte. Verrät ein Handy nicht, ob es im WLAN ist, gehen wir vom Schlechteren aus. */
export function metered(): boolean {
  const c = (navigator as { connection?: { type?: string; saveData?: boolean } }).connection
  return c?.type === 'cellular' || !!c?.saveData || (!c?.type && matchMedia('(pointer: coarse)').matches)
}

/** Holt einen Song im Hintergrund. `keep`: Songs, die dafür nicht weichen dürfen */
export async function cacheSong(song: Song, level: number, keep: ReadonlySet<string>): Promise<void> {
  if (!cacheOn() || busy || isOffline()) return
  const mine = (busy = { id: song.id, stop: new AbortController() })
  try {
    const res = await fetch(streamUrl(song.id, level), { signal: mine.stop.signal })
    if (!res.ok) throw new Error(String(res.status))
    const blob = await res.blob()
    const length = Number(res.headers.get('content-length')) || (level ? level * 125 * song.duration * 0.9 : 0)
    // Bricht der Server mitten im Umwandeln ab, sähe die Datei sonst vollständig aus.
    if (!blob.size || blob.size < Math.floor(length)) throw new Error('unvollständig')
    // Ein einzelner Song soll nicht alles andere verdrängen.
    if (blob.size > (await cacheLimit()) / 2) { paused.set(song.id, Infinity); return }
    if (busy !== mine) return
    await trim(new Set([...keep, song.id]), blob.size)
    const c: Cached = { id: song.id, bytes: blob.size, level, at: Date.now(), mark: mark(song) }
    await write((info, audio) => { audio.put(blob, song.id); info.put(c, song.id) })
    known.set(song.id, c)
    show()
  } catch (err) {
    if ((err as Error).name === 'AbortError' && mine.stop.signal.aborted) return
    paused.set(song.id, Date.now() + 5 * 60_000)
    // Das Gerät ist voller als gedacht: die Hälfte räumen, damit Platz für Wichtigeres bleibt.
    if ((err as DOMException).name === 'QuotaExceededError') await forgetCached(evict(known.values(), useCache.getState().bytes / 2, keep))
  } finally {
    if (busy === mine) busy = null
  }
}
