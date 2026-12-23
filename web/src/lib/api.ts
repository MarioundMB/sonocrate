import { isOffline, probe } from './net'
import { apiHeaders, apiUrl, mediaUrl } from './server'
import { language, tr, trServer, type Language } from './i18n'

export interface Song {
  id: string; title: string; album: string; albumId: string; artist: string; artistId?: string
  /** Alle Künstler, wenn es mehrere sind. `join` steht zwischen diesem und dem nächsten. */
  artists?: { id: string; name: string; join?: string }[]
  track?: number; discNumber?: number; duration: number; coverArt?: string; starred?: string
  suffix?: string; bitRate?: number
  /** Platz in der Playlist, falls der Server ihn mitschickt */
  index?: number
  replayGain?: { trackGain?: number; trackPeak?: number }
}
export interface Album {
  id: string; name: string; artist: string; artistId?: string; year?: number; coverArt?: string
  songCount: number; duration: number; starred?: string; song?: Song[]
  /** Lizenz- und Rechteangaben aus den Dateien */
  copyright?: string[]
}
export interface Artist { id: string; name: string; coverArt?: string; albumCount?: number; starred?: string; album?: Album[]; /** Songs, an denen er hinter den Kulissen mitgewirkt hat */ credited?: { song: Song; roles: string[] }[]; /** Alben anderer, auf denen er dabei ist */ appearsOn?: Album[]; /** Andere Namen, unter denen er in den Dateien steht */ aliases?: string[] }
export interface ArtistNames { name: string; aliases: { id: string; name: string }[]; suggestions: { id: string; name: string; albums: number; sure: boolean }[] }
export interface Playlist {
  id: string; name: string; comment?: string; owner: string; songCount: number; duration: number
  coverArt?: string; entry?: Song[]
}
export interface Me { username: string; isAdmin: boolean; lidarr: boolean; source: 'eigen' | 'navidrome'; canImport: boolean; demo: boolean; /** Anzeigename und Profilbild (Cover-ID), nur mit eigener Bibliothek */ name?: string | null; picture?: string | null; /** Die Einrichtung ist noch offen */ wizard?: boolean }
/** Die Token bekommt nur die Handy-App. */
export type LoginResult = Me & { token?: string; mediaToken?: string }
export interface ServerInfo { app: string; source: Me['source']; setup: boolean; /** Sprache für alle, die auf ihrem Gerät nichts gewählt haben */ language: Language | null; demo: { username: string; password: string } | null }
export interface LidarrConfig {
  connected: boolean; url: string; fromEnv: boolean; autoApprove: boolean; demo: boolean
  /** Plugin mit Deezer aktiv. `hidesSingles`: Das Profil lässt Singles oder EPs weg */
  knowsDeezer: boolean; hidesSingles: boolean | null
  rootFolder: string; qualityProfileId: number | null; metadataProfileId: number | null
}
export interface LidarrOptions {
  version: string; rootFolders: string[]; withoutSingles: number[]
  qualityProfiles: { id: number; name: string }[]; metadataProfiles: { id: number; name: string }[]
}
export interface MusicFolder { path: string; songs: number; writable: boolean; error: string | null }
export interface BrowseResult { path: string | null; parent: string | null; folders: string[]; songs: string[]; songCount: number }
export interface OnlineOptions { images: boolean; saveImages: boolean; lyrics: boolean; fixCovers: boolean; credits: boolean }
export interface SongCredits { title: string; source: string | null; failed: boolean; items: { name: string; role: string; note?: string; artistId: string | null; coverArt?: string }[] }
/** Ein Bild zur Auswahl. Der Server holt es selbst, der Browser nennt nur den Schlüssel. */
export interface CoverOption { key: string; title: string; note: string; image: string }
export interface InboxStatus {
  path: string; target: string; remove: boolean; running: boolean; lastRun: number | null; error: string | null
  waiting: number; old: number; known: number; locked: string[]
  placed: { artist: string; album: string; songs: number; at: number }[]
  problems: { path: string; note: string }[]
}
export interface LibraryStatus {
  /** `null`: mit ONLINE=false abgeschaltet */
  online: OnlineOptions | null
  /** Nachschlagen der Mitwirkenden */
  credits?: { running: boolean; done: number; total: number; error: string | null }
  artwork: { running: boolean; done: number; total: number; found: number; saved: number; fixed: number; error: string | null } | null
  /** Cover, die Sonocrate selbst berichtigt hat */
  fixed: { id: string; title: string; artist: string; coverArt: string }[]
  folders: MusicFolder[]
  scanning: boolean; done: number; total: number; lastScan: number | null; error: string | null
  broken: { path: string; reason: string }[]
  songs: number; albums: number; artists: number; duration: number; size: number; missing: number
}
export interface JellyfinStatus { available: boolean; url?: string; account: { name: string; error: string | null; pending: boolean; /** Jellyfin hat uns abgemeldet */ lost: boolean } | null }
export interface UserRow { username: string; name: string | null; picture: string | null; email: string | null; isAdmin: boolean; created: number }
export interface ImportResult { playlists: number; skipped: number; stars: number; plays: number; missing: string[] }
export interface LookupItem {
  kind: 'album' | 'artist'; foreignId: string; title: string; artist: string; year?: number
  /** Bei einem einzelnen Song: das Album, das dafür geladen wird */
  from?: string
  albumType?: string; cover?: string; inLidarr: boolean; requested: string | null
}
export interface DiscoverGroup {
  id: string; title: string; year?: number; kind: 'album' | 'ep' | 'single' | 'live' | 'compilation' | 'other'; cover: string
  /** Gesetzt, wenn das Album schon auf dem Server liegt */
  libraryId: string | null; inLidarr: boolean; requested: string | null
}
export interface DiscoverArtist {
  id: string; name: string; note?: string; type?: string; country?: string; from?: string; to?: string
  requested: string | null; more: boolean; groups: DiscoverGroup[]; cover?: string
  /** Sein Eintrag bei Deezer, wenn dessen Veröffentlichungen mit dabei sind */
  deezer?: string
}
export interface Bulk { done: number; total: number; added: number; unknown: number; error: string | null; running: boolean }
export interface DiscoverAlbum extends DiscoverGroup {
  artist: string; artistId?: string; date?: string; label?: string
  discs: { title?: string; tracks: { number: string; title: string; artist?: string; seconds?: number }[] }[]
}
export interface Transfer {
  id: string; name: string; total: number; found: number; searching: number; auto: boolean
  albums: { id: string; title: string; artist: string; songs: number; requested: string | null }[]
  /** `deezer`: Album dort, das Lidarr nicht laden kann */
  unknown: { title: string; artist: string; deezer?: string }[]
  /** Lidarr kann über das Plugin auch von Deezer laden */
  plugin: boolean
  asking: { done: number; total: number; error: string | null; running: boolean } | null
}
export type RequestStatus =
  | 'pending' | 'declined' | 'failed' | 'missing' | 'searching' | 'downloading' | 'partial' | 'available'
export interface MusicRequest {
  id: number; kind: 'album' | 'artist'; foreignId: string; title: string; artist: string; year: number | null
  cover: string | null; username: string; decision: string; status: RequestStatus; error: string | null; createdAt: number
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

/** Wird gerufen, wenn der Server die Sitzung nicht mehr kennt. */
export const session = { onExpired: () => {} }

/** Meldungen und Platzhalter, die der Server auf Deutsch schickt */
const translate = (key: string, v: unknown) => (typeof v !== 'string' ? v : ['error', 'reason', 'note'].includes(key) ? trServer(v) : ['Unbekannter Künstler', 'Unbekanntes Album', 'Verschiedene Künstler'].includes(v) ? tr(v) : v)

async function request<T>(method: string, url: string, body?: unknown, timeout?: number): Promise<T> {
  if (isOffline()) throw new ApiError(0, tr('Du bist offline'))
  let res: Response
  try {
    res = await fetch(apiUrl(url), {
      method,
      headers: body === undefined ? apiHeaders() : { ...apiHeaders(), 'Content-Type': body instanceof Blob ? 'application/octet-stream' : 'application/json' },
      body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
      signal: timeout ? AbortSignal.timeout(timeout) : undefined,
    })
  } catch {
    void probe()
    throw new ApiError(0, tr('Keine Verbindung zum Server'))
  }
  const data = await res.text().then((s) => JSON.parse(s, language === 'de' ? undefined : translate)).catch(() => null)
  if (!res.ok) {
    if (res.status === 401 && url !== '/api/login') session.onExpired()
    throw new ApiError(res.status, data?.error ?? tr('Fehler {0}', res.status))
  }
  return data as T
}

export const api = {
  get: <T>(url: string, timeout?: number) => request<T>('GET', url, undefined, timeout),
  post: <T>(url: string, body: unknown = {}) => request<T>('POST', url, body),
  put: <T>(url: string, body: unknown) => request<T>('PUT', url, body),
  upload: <T>(url: string, file: Blob) => request<T>('PUT', url, file),
  del: <T>(url: string) => request<T>('DELETE', url),
}

/** Offene Verbindung zum Server. `onVersion` bekommt den Stand der Bibliothek, erst den jetzigen, dann jeden neuen. */
export async function listen(signal: AbortSignal, onVersion: (version: string) => void, onBeat: () => void, join = '', onEvent: (event: unknown) => void = () => {}): Promise<void> {
  if (isOffline()) throw new ApiError(0, tr('Du bist offline'))
  const res = await fetch(apiUrl(`/api/events${join}`), { headers: apiHeaders(), signal, cache: 'no-store' })
  if (!res.ok || !res.body) throw new ApiError(res.status, tr('Keine Verbindung zum Server'))
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  let kind = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    onBeat()
    const lines = (rest + value).split('\n')
    rest = lines.pop()!
    for (const line of lines) {
      if (!line) kind = ''
      else if (line.startsWith('event: ')) kind = line.slice(7)
      else if (line.startsWith('data: ')) { if (kind === 'geraet') onEvent(JSON.parse(line.slice(6))); else if (!kind) onVersion(line.slice(6)) }
    }
  }
}

type Query = Record<string, string | number | undefined>
const qs = (q: Query) =>
  new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()

/** Lesender Subsonic-Aufruf über den eigenen Server. */
export const nd = <T>(method: string, params: Query = {}) => api.get<T>(`/api/rest/${method}?${qs(params)}`)
/** Schreibender Subsonic-Aufruf. */
export const ndWrite = <T = unknown>(method: string, params: Record<string, string | string[]>) =>
  api.post<T>(`/api/rest/${method}`, params)

/** Cover, die mit heruntergeladen sind: ID → Adresse im Browser */
export const localCovers = new Map<string, string>()
export const coverUrl = (id: string | undefined, size: 96 | 320 | 640) =>
  id ? localCovers.get(id) ?? remoteCoverUrl(id, size) : undefined
/** Immer vom Server. Für alles außerhalb der Oberfläche, das lokale Adressen nicht öffnen kann. */
export const remoteCoverUrl = (id: string | undefined, size: 96 | 320 | 640) =>
  id ? mediaUrl(`/api/rest/getCoverArt?${qs({ id, size })}`) : undefined
export const streamUrl = (id: string, bitRate: number, timeOffset = 0) =>
  mediaUrl(`/api/rest/stream?${qs(
    bitRate ? { id, format: 'mp3', maxBitRate: bitRate, timeOffset: timeOffset || undefined } : { id, format: 'raw' },
  )}`)

export const fmtTime = (s: number) => {
  const t = Math.max(0, Math.floor(s || 0))
  const h = Math.floor(t / 3600)
  const m = Math.floor(t / 60) % 60
  const sec = String(t % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}
export const fmtTotal = (s: number) => {
  const min = Math.round(s / 60)
  return min >= 60 ? tr('{0} Std. {1} Min.', Math.floor(min / 60), min % 60) : tr('{0} Min.', min)
}
export const songCount = (n: number) => n === 1 ? tr('1 Song') : tr('{0} Songs', n)
export const albumCount = (n: number) => (n === 1 ? tr('1 Album') : tr('{0} Alben', n))
