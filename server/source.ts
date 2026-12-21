import type { Readable } from 'node:stream'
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

export type Params = Record<string, string | string[] | undefined>
export interface User { username: string; isAdmin: boolean }
export interface Media { status: number; headers: Record<string, string>; body: Readable | null }

/** `code` folgt der Subsonic-Zählung: 40 Anmeldung, 50 keine Rechte, 70 nicht gefunden, 0 sonst. */
export class SourceError extends Error {
  constructor(message: string, public code: number) {
    super(message)
  }
}

/**
 * Woher die Musik kommt: aus der eigenen Bibliothek oder aus einem Navidrome.
 * Beide antworten in derselben Form, die Oberfläche kennt den Unterschied nicht.
 * Jede Methode prüft die Sitzung selbst.
 */
export interface Source {
  readonly kind: 'eigen' | 'navidrome'
  login(username: string, password: string): Promise<{ session: Session; user: User }>
  whoami(session: Session): Promise<User>
  call(method: string, session: Session, params: Params): Promise<object>
  media(method: string, session: Session, params: Params, opts: { range?: string; signal: AbortSignal }): Promise<Media>
}
