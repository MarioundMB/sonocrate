import { QueryClient, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api, ApiError, nd, type Album, type InboxStatus, type Artist, type DiscoverAlbum, type DiscoverArtist, type LibraryStatus, type LookupItem, type Me, type MusicRequest, type Playlist, type ServerInfo, type Song, type Transfer, type UserRow } from './api'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      retry: (n, err) => n < 1 && !(err instanceof ApiError && err.status >= 400 && err.status < 500),
    },
  },
})

export const useMe = () =>
  useQuery({
    queryKey: ['me'], staleTime: Infinity,
    queryFn: () => api.get<Me>('/api/me').catch((e) => { if (e instanceof ApiError && e.status === 401) return null; throw e }),
  })

export const useInfo = () => useQuery({ queryKey: ['info'], staleTime: 0, queryFn: () => api.get<ServerInfo>('/api/info') })
/** Während eines Scans jede Sekunde, sonst selten. */
export const useLibraryStatus = (enabled: boolean) =>
  useQuery({
    queryKey: ['library'], enabled, staleTime: 0, refetchInterval: (q) => (q.state.data?.scanning || q.state.data?.artwork?.running ? 1000 : 30_000),
    queryFn: () => api.get<LibraryStatus>('/api/library'),
  })
export const useInbox = () =>
  useQuery({
    queryKey: ['inbox'], staleTime: 0, refetchInterval: (q) => (q.state.data?.running ? 1000 : 30_000),
    queryFn: async () => (await api.get<{ inbox: InboxStatus | null }>('/api/inbox')).inbox,
  })
export const useUsers = (enabled: boolean) =>
  useQuery({ queryKey: ['users'], enabled, queryFn: async () => (await api.get<{ items: UserRow[] }>('/api/users')).items })

export type AlbumListType = 'newest' | 'recent' | 'frequent' | 'random' | 'alphabeticalByName' | 'byGenre'
export const useAlbums = (type: AlbumListType, size = 20, extra: Record<string, string> = {}) =>
  useQuery({
    queryKey: ['albums', type, size, extra],
    queryFn: async () => (await nd<{ albumList2: { album?: Album[] } }>('getAlbumList2', { type, size, ...extra })).albumList2.album ?? [],
  })
export const fetchAlbum = async (id: string) => (await nd<{ album: Album }>('getAlbum', { id })).album
export const useAlbum = (id: string) => useQuery({ queryKey: ['album', id], queryFn: () => fetchAlbum(id) })
const fetchArtist = async (id: string) => (await nd<{ artist: Artist }>('getArtist', { id })).artist
export const useArtist = (id: string) =>
  useQuery({ queryKey: ['artist', id], enabled: !!id, queryFn: () => fetchArtist(id) })
/** Holt die Daten einer Detailseite vorab, wartet aber höchstens kurz. */
export function prefetchPage(path: string): Promise<unknown> {
  const [, kind, id] = path.split('/')
  if (!id) return Promise.resolve()
  const load = kind === 'album' ? queryClient.prefetchQuery({ queryKey: ['album', id], queryFn: () => fetchAlbum(id) })
    : kind === 'playlist' ? queryClient.prefetchQuery({ queryKey: ['playlist', id], queryFn: () => fetchPlaylist(id) })
    : kind === 'artist' ? queryClient.prefetchQuery({ queryKey: ['artist', id], queryFn: () => fetchArtist(id) })
    : Promise.resolve()
  return Promise.race([load, new Promise((r) => setTimeout(r, 350))])
}
export const useArtists = () =>
  useQuery({
    queryKey: ['artists'],
    queryFn: async () => ((await nd<{ artists: { index?: { artist: Artist[] }[] } }>('getArtists')).artists.index ?? []).flatMap((i) => i.artist),
  })
export const useTopSongs = (artist?: string) =>
  useQuery({
    queryKey: ['top', artist], enabled: !!artist,
    queryFn: async () => (await nd<{ topSongs: { song?: Song[] } }>('getTopSongs', { artist, count: 10 })).topSongs.song ?? [],
  })
export const useArtistInfo = (id: string) =>
  useQuery({
    queryKey: ['artistInfo', id], staleTime: Infinity,
    queryFn: async () => (await nd<{ artistInfo2: { biography?: string; similarArtist?: Artist[] } }>('getArtistInfo2', { id, count: 8 })).artistInfo2,
  })
export const useStarred = () =>
  useQuery({
    queryKey: ['starred'], staleTime: 0,
    queryFn: async () => {
      const s = (await nd<{ starred2: { song?: Song[]; album?: Album[]; artist?: Artist[] } }>('getStarred2')).starred2
      const song = [...(s.song ?? [])].sort((a, b) => (b.starred ?? '').localeCompare(a.starred ?? ''))
      return { song, album: s.album ?? [], artist: s.artist ?? [] }
    },
  })
export const usePlaylists = () =>
  useQuery({
    queryKey: ['playlists'],
    queryFn: async () => (await nd<{ playlists: { playlist?: Playlist[] } }>('getPlaylists')).playlists.playlist ?? [],
  })
const fetchPlaylist = async (id: string) => (await nd<{ playlist: Playlist }>('getPlaylist', { id })).playlist
export const usePlaylist = (id: string) => useQuery({ queryKey: ['playlist', id], queryFn: () => fetchPlaylist(id) })
export const useGenres = () =>
  useQuery({
    queryKey: ['genres'], staleTime: Infinity,
    queryFn: async () => {
      const list = (await nd<{ genres: { genre?: { value: string; albumCount: number }[] } }>('getGenres')).genres.genre ?? []
      return list.filter((g) => g.albumCount > 0).sort((a, b) => b.albumCount - a.albumCount)
    },
  })
export const useLibrarySearch = (query: string) =>
  useQuery({
    queryKey: ['search', query], enabled: query.length > 0, placeholderData: (old) => old,
    queryFn: async () => {
      const r = (await nd<{ searchResult3: { artist?: Artist[]; album?: Album[]; song?: Song[] } }>('search3', {
        query, artistCount: 8, albumCount: 12, songCount: 8,
      })).searchResult3
      return { artist: r.artist ?? [], album: r.album ?? [], song: r.song ?? [] }
    },
  })
export const useLidarrSearch = (term: string, enabled: boolean) =>
  useQuery({
    queryKey: ['lidarr', term], enabled: enabled && term.length > 1, staleTime: 5 * 60_000, retry: false,
    queryFn: async () => (await api.get<{ items: LookupItem[] }>(`/api/lidarr/search?term=${encodeURIComponent(term)}`)).items,
  })
/** Seiten aus MusicBrainz. Der Server merkt sie sich, die erste Abfrage dauert ein paar Sekunden. */
export const useDiscoverArtist = (id: string) =>
  useQuery({ queryKey: ['discover', 'artist', id], retry: false, queryFn: () => api.get<DiscoverArtist>(`/api/discover/artist/${encodeURIComponent(id)}`) })
export const useDiscoverAlbum = (id: string) =>
  useQuery({ queryKey: ['discover', 'album', id], retry: false, queryFn: () => api.get<DiscoverAlbum>(`/api/discover/album/${encodeURIComponent(id)}`) })
export const useTransfers = (enabled = true) =>
  useQuery({ queryKey: ['transfers'], enabled, staleTime: 0, queryFn: async () => (await api.get<{ items: Pick<Transfer, 'id' | 'name' | 'total' | 'found'>[] }>('/api/transfers')).items })
export const useTransfer = (id: string) =>
  useQuery({
    queryKey: ['transfers', id], staleTime: 0, refetchInterval: (q) => (q.state.data?.searching || q.state.data?.asking?.running ? 2000 : 30_000),
    queryFn: () => api.get<Transfer>(`/api/transfers/${encodeURIComponent(id)}`),
  })
export const useRequests = (enabled = true) =>
  useQuery({
    queryKey: ['requests'], enabled, staleTime: 0, refetchInterval: 15_000,
    queryFn: () => api.get<{ items: MusicRequest[]; warning: string | null }>('/api/requests'),
  })
export interface LyricLine { start?: number; value: string }
export const useLyrics = (id?: string) =>
  useQuery({
    queryKey: ['lyrics', id], enabled: !!id, staleTime: Infinity,
    queryFn: async () => {
      const r = await nd<{ lyricsList?: { structuredLyrics?: { synced: boolean; source?: string; line: LyricLine[] }[] } }>('getLyricsBySongId', { id })
      const all = r.lyricsList?.structuredLyrics ?? []
      return all.find((l) => l.synced) ?? all[0] ?? null
    },
  })

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}
