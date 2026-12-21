import type { Session } from './session.ts'

/** Nur diese Endpunkte reicht der Server durch. Alles andere ist 404. */
export const READ = new Set([
  'getAlbumList2', 'getAlbum', 'getArtists', 'getArtist', 'getArtistInfo2', 'getTopSongs',
  'getSimilarSongs2', 'getRandomSongs', 'getSongsByGenre', 'getGenres', 'getSong', 'getStarred2',
  'getPlaylists', 'getPlaylist', 'search3', 'getLyricsBySongId', 'getScanStatus',
])
export const MEDIA = new Set(['stream', 'getCoverArt'])
/** Schreibende Aufrufe gehen nur per POST, damit ein fremder Link nichts auslösen kann. */
export const WRITE = new Set([
  'star', 'unstar', 'setRating', 'scrobble', 'createPlaylist', 'updatePlaylist', 'deletePlaylist',
])

export class NavidromeError extends Error {
  constructor(message: string, public code: number) {
    super(message)
  }
}

export type Params = Record<string, string | string[] | undefined>

const AUTH_KEYS = new Set(['u', 'p', 't', 's', 'v', 'c', 'f', 'apiKey', 'jwt'])

export class Navidrome {
  constructor(private base: string) {}

  url(method: string, session: Session, params: Params = {}): string {
    const q = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (AUTH_KEYS.has(key) || value === undefined) continue
      for (const v of Array.isArray(value) ? value : [value]) q.append(key, v)
    }
    q.set('u', session.username)
    q.set('t', session.token)
    q.set('s', session.salt)
    q.set('v', '1.16.1')
    q.set('c', 'Plattenkiste')
    q.set('f', 'json')
    return `${this.base}/rest/${method}?${q}`
  }

  async call<T = Record<string, unknown>>(method: string, session: Session, params: Params = {}): Promise<T> {
    let res: Response
    try {
      res = await fetch(this.url(method, session, params), { signal: AbortSignal.timeout(20_000) })
    } catch {
      throw new NavidromeError('Navidrome ist nicht erreichbar', 0)
    }
    const json = (await res.json().catch(() => null)) as { 'subsonic-response'?: any } | null
    const body = json?.['subsonic-response']
    if (!body) throw new NavidromeError(`Unerwartete Antwort von Navidrome (HTTP ${res.status})`, 0)
    if (body.status !== 'ok') throw new NavidromeError(body.error?.message ?? 'Navidrome-Fehler', body.error?.code ?? 0)
    return body as T
  }

  /** Prüft die Anmeldung und liefert die Rolle. */
  async whoami(session: Session): Promise<{ username: string; isAdmin: boolean }> {
    const { user } = await this.call<{ user: { username: string; adminRole: boolean } }>('getUser', session, {
      username: session.username,
    })
    return { username: user.username, isAdmin: !!user.adminRole }
  }
}
