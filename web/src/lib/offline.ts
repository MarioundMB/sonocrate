/** Heruntergeladene Musik. Liegt in der Datenbank des Browsers oder der App, je Server getrennt. */
import { create } from 'zustand'
import { ApiError, coverUrl, localCovers, streamUrl, type Album, type Playlist, type Song } from './api'
import { clearCache, forgetCached, cachedFor, readCached } from './cache'
import { plain } from './cache-rules'
import { isOffline, onBack, probe } from './net'
import { fetchAlbum, fetchPlaylist, fetchStarred, queryClient } from './queries'
import { activeServer, isApp } from './server'
import { settings, useSettings } from './settings'
import { toast, useUi } from './ui'
import { tr } from './i18n'

export interface DownloadList {
  /** `album:<ID>`, `playlist:<ID>`, `liked` oder `songs` für einzeln geladene */
  key: string
  title: string
  sub: string
  coverArt?: string
  path: string
  songs: Song[]
  /** Das Album oder die Playlist, wie der Server sie geliefert hat. Damit funktioniert die Seite auch ohne ihn. */
  data?: Album | Playlist
  at: number
}
interface State {
  lists: DownloadList[]
  have: ReadonlySet<string>
  bytes: number
  /** Song, der gerade geladen wird */
  loading: string | null
  note: string | null
}
export const useDownloads = create<State>(() => ({ lists: [], have: new Set(), bytes: 0, loading: null, note: null }))
const get = useDownloads.getState
const set = useDownloads.setState
export const hasLocal = (id: string) => get().have.has(id)

// --- Datenbank ----------------------------------------------------------------

const NAME = `sonocrate-offline${isApp ? `:${activeServer()?.url}` : ''}`
type StoreName = 'lists' | 'info' | 'audio' | 'covers' | 'owner'
interface Info { id: string; bytes: number }
let db: IDBDatabase | null = null

const open = () => new Promise<IDBDatabase>((ok, fail) => {
  const req = indexedDB.open(NAME, 1)
  req.onupgradeneeded = () => { for (const s of ['lists', 'info', 'audio', 'covers', 'owner']) req.result.createObjectStore(s) }
  req.onsuccess = () => ok(req.result)
  req.onerror = () => fail(req.error)
})
const ask = <T>(req: IDBRequest<T>) => new Promise<T>((ok, fail) => { req.onsuccess = () => ok(req.result); req.onerror = () => fail(req.error) })
const read = <T>(store: StoreName, key: string) => ask<T | undefined>(db!.transaction(store).objectStore(store).get(key))
/** Alles oder nichts, damit nie ein Eintrag ohne seine Datei entsteht. */
const write = (stores: StoreName[], fn: (s: (name: StoreName) => IDBObjectStore) => void) => new Promise<void>((ok, fail) => {
  const tx = db!.transaction(stores, 'readwrite')
  tx.oncomplete = () => ok()
  tx.onerror = tx.onabort = () => fail(tx.error ?? new Error(tr('Speichern fehlgeschlagen')))
  fn((name) => tx.objectStore(name))
})

/** Öffnet die Datenbank und lädt die Übersicht. Die Musik selbst bleibt auf der Platte. */
export const ready: Promise<void> = (async () => {
  if (isApp && !activeServer()) return
  try {
    db = await open()
    const all = <T>(store: StoreName) => ask<T[]>(db!.transaction(store).objectStore(store).getAll())
    const [lists, info, covers, ids] = await Promise.all([
      all<DownloadList>('lists'), all<Info>('info'), all<Blob>('covers'), ask(db.transaction('covers').objectStore('covers').getAllKeys()),
    ])
    ids.forEach((id, i) => localCovers.set(String(id), URL.createObjectURL(covers[i]!)))
    set({ lists: lists.sort((a, b) => b.at - a.at), have: new Set(info.map((x) => x.id)), bytes: info.reduce((n, x) => n + x.bytes, 0) })
  } catch { db = null /* Privates Fenster oder gesperrter Speicher: dann eben ohne Downloads */ }
})()

export const localAudio = async (id: string): Promise<Blob | null> => (db && hasLocal(id) ? (await read<Blob>('audio', id).catch(() => undefined)) ?? null : null)
/** Ersatz für den Server, wenn er nicht zu erreichen ist */
export async function offlineList(key: string): Promise<DownloadList | undefined> {
  await ready
  return get().lists.find((l) => l.key === key)
}

// --- Listen -----------------------------------------------------------------

export async function download(list: Omit<DownloadList, 'at'>) {
  await ready
  if (!db) return toast(tr('Dieser Browser lässt hier keine Downloads zu'))
  if (isOffline()) return toast(tr('Zum Herunterladen brauchst du eine Verbindung'))
  // Bittet den Browser, bei Platzmangel nicht von allein aufzuräumen.
  void navigator.storage?.persist?.().catch(() => {})
  await put({ ...list, at: Date.now() })
  toast(tr('„{0}“ wird heruntergeladen', list.title))
  void warmShell()
  work()
}
async function put(list: DownloadList) {
  await write(['lists'], (s) => s('lists').put(list, list.key))
  set({ lists: [list, ...get().lists.filter((l) => l.key !== list.key)].sort((a, b) => b.at - a.at) })
}
export async function remove(key: string) {
  if (!db) return
  await write(['lists'], (s) => s('lists').delete(key))
  set({ lists: get().lists.filter((l) => l.key !== key) })
  await clean()
}

const SINGLES = { key: 'songs', title: tr('Einzelne Songs'), sub: tr('Heruntergeladen'), path: '/downloads' }
export async function downloadSongs(songs: Song[]) {
  await ready
  const old = get().lists.find((l) => l.key === 'songs')?.songs ?? []
  const fresh = songs.filter((s) => !old.some((o) => o.id === s.id))
  await download({ ...SINGLES, songs: [...fresh, ...old] })
}
export async function removeSongs(ids: string[]) {
  const singles = get().lists.find((l) => l.key === 'songs')
  const rest = singles?.songs.filter((s) => !ids.includes(s.id)) ?? []
  if (singles) await (rest.length ? put({ ...singles, songs: rest }).then(clean) : remove('songs'))
}

/** Löscht Musik und Cover, die in keiner Liste mehr stehen. */
async function clean() {
  const songs = get().lists.flatMap((l) => l.songs)
  const keep = new Set(songs.map((s) => s.id))
  const covers = new Set([...songs.map((s) => s.coverArt), ...get().lists.map((l) => l.coverArt)])
  const gone = [...get().have].filter((id) => !keep.has(id))
  const old = [...localCovers.keys()].filter((id) => !covers.has(id))
  if (!gone.length && !old.length) return
  const sizes = await Promise.all(gone.map((id) => read<Info>('info', id)))
  await write(['info', 'audio', 'covers'], (s) => {
    for (const id of gone) { s('info').delete(id); s('audio').delete(id) }
    for (const id of old) s('covers').delete(id)
  })
  // Die Adressen selbst bleiben bis zum Neuladen gültig, vielleicht ist ein Bild noch zu sehen.
  for (const id of old) localCovers.delete(id)
  set({ have: new Set([...get().have].filter((id) => keep.has(id))), bytes: get().bytes - sizes.reduce((n, x) => n + (x?.bytes ?? 0), 0) })
}

/** Übernimmt Änderungen, etwa neue Songs in einer Playlist. */
async function update(key: string, title: string, coverArt: string | undefined, songs: Song[], data?: Album | Playlist) {
  const list = get().lists.find((l) => l.key === key)
  if (!list || !db) return
  const same = list.songs.length === songs.length && list.songs.every((s, i) => s.id === songs[i]!.id && s.coverArt === songs[i]!.coverArt)
  if (same && list.title === title && list.coverArt === coverArt) return
  await put({ ...list, title, coverArt, songs, data })
  await clean()
  work()
}
/** Fragt alle heruntergeladenen Listen neu ab. Das Ergebnis kommt über den Datenspeicher unten an. */
async function refresh() {
  for (const { key } of get().lists) {
    if (isOffline()) return
    const [kind, id = ''] = key.split(/:(.*)/)
    const load = kind === 'album' ? { queryKey: ['album', id], queryFn: () => fetchAlbum(id) } : kind === 'playlist' ? { queryKey: ['playlist', id], queryFn: () => fetchPlaylist(id) }
      : kind === 'liked' ? { queryKey: ['starred'], queryFn: fetchStarred } : null
    // Gibt es die Liste nicht mehr, bleibt das Heruntergeladene trotzdem.
    if (load) await queryClient.fetchQuery<unknown>({ ...load, staleTime: 0 }).catch(() => {})
  }
}

// --- Herunterladen ----------------------------------------------------------

function rateFor(song: Song): number {
  const wanted = settings().downloadRate
  const now = song.bitRate ?? 0
  if (plain(song) && (!wanted || (now > 0 && now <= wanted * 1.05))) return 0
  return wanted || 320
}
const onMobile = () => (navigator as { connection?: { type?: string } }).connection?.type === 'cellular'

let working = false
const failed = new Set<string>()
export function work() {
  if (working || !db) return
  working = true
  void run().catch(() => {}).finally(() => { working = false; set({ loading: null }) })
}
async function run() {
  for (;;) {
    if (isOffline()) return set({ note: get().lists.some((l) => l.songs.some((s) => !hasLocal(s.id))) ? tr('Geht weiter, sobald du wieder verbunden bist.') : null })
    const song = get().lists.flatMap((l) => l.songs).find((s) => !hasLocal(s.id) && !failed.has(s.id))
    if (!song) return set({ note: failed.size ? tr('{0} {1} sich nicht laden. Beim nächsten Öffnen versucht es Sonocrate noch einmal.', failed.size, failed.size === 1 ? tr('Song ließ') : tr('Songs ließen')) : null })
    if (settings().downloadWifi && onMobile()) return set({ note: tr('Wartet auf WLAN. Das kannst du unten umstellen.') })
    set({ loading: song.id, note: null })
    try {
      await fetchSong(song)
    } catch (err) {
      // Downloads gehen vor: Erst muss der Zwischenspeicher weichen.
      if ((err as DOMException).name === 'QuotaExceededError' && (await clearCache())) continue
      if ((err as DOMException).name === 'QuotaExceededError') return set({ note: tr('Der Speicher ist voll. Entferne ein paar Downloads.') })
      if (err instanceof ApiError) failed.add(song.id)
      else {
        // Abgebrochen: Ist der Server weg, geht es später weiter. Sonst liegt es an diesem Song.
        await probe()
        if (!isOffline()) failed.add(song.id)
      }
    }
  }
}
async function fetchSong(song: Song) {
  const rate = rateFor(song)
  // Schon gehört und gut genug? Dann muss der Song nicht noch einmal über die Leitung.
  const blob = (cachedFor(song, rate) && (await readCached(song.id))) || (await fetchAudio(song, rate))
  await saveCover(song.coverArt)
  // Inzwischen wieder abgewählt?
  if (!get().lists.some((l) => l.songs.some((s) => s.id === song.id))) return
  const info: Info = { id: song.id, bytes: blob.size }
  await write(['audio', 'info'], (s) => { s('audio').put(blob, song.id); s('info').put(info, song.id) })
  set({ have: new Set(get().have).add(song.id), bytes: get().bytes + blob.size })
  void forgetCached([song.id])
}
async function fetchAudio(song: Song, rate: number): Promise<Blob> {
  const res = await fetch(streamUrl(song.id, rate))
  if (!res.ok) throw new ApiError(res.status, tr('Song nicht verfügbar'))
  const blob = await res.blob()
  const length = Number(res.headers.get('content-length')) || (rate ? rate * 125 * song.duration * 0.9 : 0)
  // Bricht der Server mitten im Umwandeln ab, sähe die Datei sonst vollständig aus.
  if (!blob.size || blob.size < Math.floor(length)) throw new ApiError(502, tr('Unvollständig'))
  return blob
}
async function saveCover(id?: string) {
  if (!id || localCovers.has(id)) return
  const blob = await fetch(coverUrl(id, 640)!).then((r) => (r.ok ? r.blob() : null)).catch(() => null)
  if (!blob) return
  await write(['covers'], (s) => s('covers').put(blob, id))
  localCovers.set(id, URL.createObjectURL(blob))
}

/** Im Browser muss auch die Oberfläche selbst ohne Netz starten können. */
async function warmShell() {
  if (isApp || !('caches' in window) || !navigator.serviceWorker?.controller) return
  const files = performance.getEntriesByType('resource').map((e) => new URL(e.name)).filter((u) => u.origin === location.origin && u.pathname.startsWith('/assets/')).map((u) => u.pathname)
  await caches.open('sonocrate-v1').then((c) => c.addAll(['/', ...new Set(files)])).catch(() => {})
}

/** Einmal beim Start. */
export function startOffline() {
  void ready.then(() => { void refresh().then(work) })
  onBack(() => {
    failed.clear()
    void queryClient.invalidateQueries()
    void refresh().then(work)
  })
  useSettings.subscribe((s, old) => { if (s.downloadWifi !== old.downloadWifi || s.offline !== old.offline) work() })
  ;(navigator as { connection?: EventTarget }).connection?.addEventListener?.('change', () => work())
  // Kommt eine Liste frisch vom Server, egal weshalb, zieht der Download nach.
  queryClient.getQueryCache().subscribe((e) => {
    if (e.type !== 'updated' || e.action.type !== 'success' || isOffline()) return
    const [kind, id] = e.query.queryKey as string[]
    const data = e.query.state.data as any
    if (!data) return
    if (kind === 'album') void update(`album:${id}`, data.name, data.coverArt, data.song ?? [], data)
    if (kind === 'playlist') void update(`playlist:${id}`, data.name, data.coverArt, data.entry ?? [], data)
    if (kind === 'starred') void update('liked', tr('Lieblingssongs'), undefined, data.song)
  })
  let later: ReturnType<typeof setTimeout>
  useUi.subscribe((s, old) => {
    if (s.stars === old.stars || !get().lists.some((l) => l.key === 'liked')) return
    clearTimeout(later)
    later = setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['starred'], refetchType: 'all' }), 1500)
  })
}
/** Neue Bibliothek auf dem Server, vielleicht auch in den heruntergeladenen Listen */
export const refreshDownloads = () => void refresh()

/** Downloads gehören zu einem Konto. Meldet sich jemand anderes an, verschwinden sie. */
export async function claim(username: string) {
  await ready
  if (!db) return
  const owner = await read<string>('owner', 'name').catch(() => undefined)
  if (owner === username) return
  if (owner) {
    await clearCache()
    await write(['lists', 'info', 'audio', 'covers'], (s) => { for (const n of ['lists', 'info', 'audio', 'covers'] as const) s(n).clear() })
    localCovers.clear()
    set({ lists: [], have: new Set(), bytes: 0 })
  }
  await write(['owner'], (s) => s('owner').put(username, 'name'))
}
