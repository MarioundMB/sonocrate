import type { Config } from './config.ts'

export type LidarrConfig = NonNullable<Config['lidarr']>
export type Kind = 'album' | 'artist'

export interface LookupItem {
  kind: Kind
  foreignId: string
  title: string
  artist: string
  year?: number
  albumType?: string
  cover?: string
  /** Bei einem einzelnen Song: das Album, das dafür geladen wird */
  from?: string
  inLidarr: boolean
}

export type LidarrState = 'missing' | 'searching' | 'downloading' | 'partial' | 'available'

export class LidarrError extends Error {}

const MBID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const isMbid = (s: unknown): s is string => typeof s === 'string' && MBID.test(s)

/** So heißen Alben aus Deezer in Lidarr, wenn das Plugin Tubifarry sie liefert. */
export const isPluginId = (s: unknown): s is string => typeof s === 'string' && /^\d{1,12}@deezer$/.test(s)

const cover = (r: any): string | undefined => {
  const images: any[] = r.images ?? []
  const pick = images.find((i) => ['cover', 'poster'].includes(i.coverType)) ?? images[0]
  const url = r.remoteCover ?? r.remotePoster ?? pick?.remoteUrl ?? pick?.url
  return typeof url === 'string' && url.startsWith('https://') ? url : undefined
}

const albumItem = (a: any): LookupItem => ({
  kind: 'album',
  foreignId: a.foreignAlbumId,
  title: a.title,
  artist: a.artist?.artistName ?? '',
  year: a.releaseDate ? new Date(a.releaseDate).getFullYear() : undefined,
  albumType: a.albumType,
  cover: cover(a),
  inLidarr: !!a.id && !!a.monitored,
})

const artistItem = (a: any): LookupItem => ({
  kind: 'artist',
  foreignId: a.foreignArtistId,
  title: a.artistName,
  artist: a.artistName,
  cover: cover(a),
  inLidarr: !!a.id && !!a.monitored,
})

const hidesSingles = (profile: any) => ['Single', 'EP'].some((t) => (profile.primaryAlbumTypes ?? []).some((x: any) => x.albumType?.name === t && !x.allowed))

export class Lidarr {
  constructor(private cfg: LidarrConfig) {}
  private plugin: { at: number; on: Promise<boolean> } | null = null

  /** Prüft Adresse und Schlüssel und liefert, was man einstellen kann. */
  async options() {
    const status = await this.req<{ version?: string; appName?: string }>('GET', '/system/status')
    if (status?.appName && status.appName !== 'Lidarr') throw new LidarrError(`Dort läuft ${status.appName}, nicht Lidarr`)
    const [roots, quality, metadata] = await Promise.all([
      this.req<any[]>('GET', '/rootfolder'), this.req<any[]>('GET', '/qualityprofile'), this.req<any[]>('GET', '/metadataprofile'),
    ])
    const pick = (list: any[]) => list.map((p) => ({ id: p.id as number, name: p.name as string }))
    return { version: status?.version ?? '', withoutSingles: metadata.filter((p) => hidesSingles(p)).map((p) => p.id as number), rootFolders: roots.map((f) => f.path as string), qualityProfiles: pick(quality), metadataProfiles: pick(metadata) }
  }

  private async req<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response
    try {
      res = await fetch(`${this.cfg.url}/api/v1${path}`, {
        method,
        headers: { 'X-Api-Key': this.cfg.apiKey, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        // Eine Umleitung würde den Schlüssel an eine fremde Adresse schicken.
        redirect: 'error',
        // Die Metadatensuche von Lidarr kann sehr langsam sein.
        signal: AbortSignal.timeout(60_000),
      })
    } catch {
      throw new LidarrError('Lidarr ist nicht erreichbar')
    }
    const text = await res.text()
    if (res.status === 401) throw new LidarrError('Lidarr lehnt den API-Key ab')
    if (!res.ok) {
      let detail = ''
      try {
        const j = JSON.parse(text)
        detail = Array.isArray(j) ? j.map((e) => e.errorMessage).join(', ') : (j.message ?? '')
      } catch { /* keine JSON-Antwort */ }
      throw new LidarrError(`Lidarr meldet HTTP ${res.status}${detail ? `: ${detail}` : ''}`)
    }
    try {
      return (text ? JSON.parse(text) : null) as T
    } catch {
      throw new LidarrError('Unerwartete Antwort von Lidarr. Stimmt LIDARR_URL?')
    }
  }

  async search(term: string): Promise<LookupItem[]> {
    const q = encodeURIComponent(term)
    const [artists, albums] = await Promise.all([
      this.req<any[]>('GET', `/artist/lookup?term=${q}`),
      this.req<any[]>('GET', `/album/lookup?term=${q}`),
    ])
    return [...artists.slice(0, 6).map(artistItem), ...albums.slice(0, 18).map(albumItem)]
  }

  /** Holt den Eintrag frisch von Lidarr. Vom Browser kommt nur die MusicBrainz-ID. */
  private async lookup(kind: Kind, foreignId: string): Promise<any> {
    const list = await this.req<any[]>('GET', `/${kind}/lookup?term=${encodeURIComponent(`lidarr:${foreignId}`)}`)
    const key = kind === 'album' ? 'foreignAlbumId' : 'foreignArtistId'
    const hit = list.find((x) => x[key] === foreignId)
    if (!hit) throw new LidarrError('Lidarr findet diesen Eintrag nicht mehr')
    return hit
  }

  async describe(kind: Kind, foreignId: string): Promise<LookupItem> {
    const raw = await this.lookup(kind, foreignId)
    return kind === 'album' ? albumItem(raw) : artistItem(raw)
  }

  private async defaults() {
    const [roots, quality, metadata] = await Promise.all([
      this.cfg.rootFolder ? null : this.req<any[]>('GET', '/rootfolder'),
      this.cfg.qualityProfileId ? null : this.req<any[]>('GET', '/qualityprofile'),
      this.cfg.metadataProfileId ? null : this.req<any[]>('GET', '/metadataprofile'),
    ])
    const rootFolderPath = this.cfg.rootFolder ?? roots?.[0]?.path
    const qualityProfileId = this.cfg.qualityProfileId ?? quality?.[0]?.id
    const metadataProfileId = this.cfg.metadataProfileId ?? metadata?.[0]?.id
    if (!rootFolderPath || !qualityProfileId || !metadataProfileId)
      throw new LidarrError('In Lidarr fehlt ein Root Folder oder ein Profil')
    return { rootFolderPath, qualityProfileId, metadataProfileId }
  }

  /** Kennt dieses Lidarr auch Deezer? Dazu müssen beide Teile des Plugins an sein: Deezer und MetaMix, das zwischen den Quellen verteilt. */
  knowsDeezer(): Promise<boolean> {
    if (this.plugin && Date.now() - this.plugin.at < 5 * 60_000) return this.plugin.on
    const on = this.req<any[]>('GET', '/metadata').then((list) => {
      const active = (list ?? []).filter((m) => m.enable).map((m) => `${m.implementation} ${m.implementationName}`)
      return active.some((n) => /deezer/i.test(n)) && active.some((n) => /metamix|mixedmetadata/i.test(n))
    }).catch(() => { this.plugin = null; return false })
    this.plugin = { at: Date.now(), on }
    return on
  }
  /** Blendet das benutzte Profil Singles oder EPs aus? `null`, wenn Lidarr nichts dazu sagt. */
  async hidesSingles(): Promise<boolean | null> {
    const list = await this.req<any[]>('GET', '/metadataprofile')
    const mine = list.find((p) => p.id === this.cfg.metadataProfileId) ?? list[0]
    return mine?.primaryAlbumTypes ? hidesSingles(mine) : null
  }

  /**
   * Fügt ein Album hinzu, das nur das Plugin kennt. Über die Suche findet es IDs nicht zuverlässig,
   * beim Hinzufügen holt es sich aber alles Weitere selbst.
   */
  async addFromDeezer(foreignId: string, album: { title: string; artist: string; artistId: string }): Promise<void> {
    if (!(await this.knowsDeezer())) throw new LidarrError('Lidarr kennt Deezer nicht. Ist das Plugin noch an?')
    const [existing] = await this.req<any[]>('GET', `/album?foreignAlbumId=${encodeURIComponent(foreignId)}`)
    if (existing) return this.addAlbum(foreignId)
    const { rootFolderPath, ...profiles } = await this.defaults()
    const foreignArtistId = `${album.artistId}@deezer`
    const artists = await this.req<any[]>('GET', '/artist')
    // Steht derselbe Künstler schon über MusicBrainz in Lidarr, ist sein Ordner vergeben. Zwei dürfen sich keinen teilen.
    const clash = !artists.some((a) => a.foreignArtistId === foreignArtistId) && artists.some((a) => a.artistName?.toLowerCase() === album.artist.toLowerCase())
    const folder = album.artist.replace(/[<>:"/\\|?*\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '') || album.artistId
    await this.req('POST', '/album', {
      foreignAlbumId: foreignId, title: album.title, monitored: true, anyReleaseOk: true, images: [], releases: [],
      addOptions: { searchForNewAlbum: true },
      artist: {
        foreignArtistId, artistName: album.artist, ...profiles, ...(clash ? { path: `${rootFolderPath.replace(/\/+$/, '')}/${folder} (Deezer)` } : { rootFolderPath }),
        images: [], links: [], genres: [], tags: [], monitored: true, monitorNewItems: 'none',
        addOptions: { monitor: 'none', albumsToMonitor: [foreignId], monitored: true, searchForMissingAlbums: false },
      },
    })
  }

  async add(kind: Kind, foreignId: string): Promise<void> {
    return kind === 'album' ? this.addAlbum(foreignId) : this.addArtist(foreignId)
  }

  private async monitorArtist(artist: any): Promise<void> {
    if (!artist.monitored) await this.req('PUT', `/artist/${artist.id}`, { ...artist, monitored: true })
  }

  private async addAlbum(foreignId: string): Promise<void> {
    const [existing] = await this.req<any[]>('GET', `/album?foreignAlbumId=${encodeURIComponent(foreignId)}`)
    if (existing) {
      await this.monitorArtist(await this.req('GET', `/artist/${existing.artistId}`))
      await this.req('PUT', '/album/monitor', { albumIds: [existing.id], monitored: true })
      await this.req('POST', '/command', { name: 'AlbumSearch', albumIds: [existing.id] })
      return
    }
    const album = await this.lookup('album', foreignId)
    await this.req('POST', '/album', {
      ...album,
      monitored: true,
      addOptions: { searchForNewAlbum: true },
      artist: {
        ...album.artist,
        ...(await this.defaults()),
        monitored: true,
        monitorNewItems: 'none',
        // Nur das angefragte Album überwachen, nicht die ganze Diskografie.
        addOptions: { monitor: 'none', albumsToMonitor: [foreignId], monitored: true, searchForMissingAlbums: false },
      },
    })
  }

  private async addArtist(foreignId: string): Promise<void> {
    const [existing] = await this.req<any[]>('GET', `/artist?mbId=${foreignId}`)
    if (existing) {
      await this.monitorArtist(existing)
      const albums = await this.req<any[]>('GET', `/album?artistId=${existing.id}`)
      await this.req('PUT', '/album/monitor', { albumIds: albums.map((a) => a.id), monitored: true })
      await this.req('POST', '/command', { name: 'ArtistSearch', artistId: existing.id })
      return
    }
    await this.req('POST', '/artist', {
      ...(await this.lookup('artist', foreignId)),
      ...(await this.defaults()),
      monitored: true,
      monitorNewItems: 'all',
      addOptions: { monitor: 'all', searchForMissingAlbums: true },
    })
  }

  /** IDs der Alben eines Künstlers, die Lidarr schon überwacht. */
  async monitored(artistId: string): Promise<Set<string>> {
    const [artist] = await this.req<any[]>('GET', `/artist?mbId=${artistId}`)
    if (!artist) return new Set()
    const albums = await this.req<any[]>('GET', `/album?artistId=${artist.id}`)
    return new Set(albums.filter((a) => a.monitored).map((a) => a.foreignAlbumId as string))
  }

  /**
   * Startet die Suche nach Alben. Beim Hinzufügen reicht `searchForNewAlbum` nicht: Ist der Künstler neu,
   * übergeht Lidarr den Wunsch und sucht erst viel später oder gar nicht.
   */
  async searchAlbums(albumIds: number[]): Promise<void> {
    await this.req('POST', '/command', { name: 'AlbumSearch', albumIds })
  }

  /** Aktueller Stand für mehrere Anfragen mit möglichst wenigen Aufrufen. `onIdle` meldet Alben, nach denen Lidarr noch nie gesucht hat. */
  async states(items: { kind: Kind; foreignId: string }[], onIdle?: (foreignId: string, albumId: number) => void): Promise<Map<string, LidarrState>> {
    const queue = await this.req<{ records: any[] }>('GET', '/queue?page=1&pageSize=500')
    const result = new Map<string, LidarrState>()
    await Promise.all(
      items.map(async ({ kind, foreignId }) => {
        const path = kind === 'album' ? `/album?foreignAlbumId=${encodeURIComponent(foreignId)}` : `/artist?mbId=${foreignId}`
        const [hit] = await this.req<any[]>('GET', path)
        if (!hit) return void result.set(foreignId, 'missing')
        const queued = queue.records.some((r) => (kind === 'album' ? r.albumId : r.artistId) === hit.id)
        const percent = hit.statistics?.percentOfTracks ?? 0
        const files = hit.statistics?.trackFileCount ?? 0
        // Ohne Titelliste holt Lidarr die Angaben gerade noch, dann ist es für eine Suche zu früh.
        if (kind === 'album' && hit.monitored && !queued && !files && !hit.lastSearchTime && hit.statistics?.totalTrackCount !== 0) onIdle?.(foreignId, hit.id)
        result.set(
          foreignId,
          queued ? 'downloading' : files > 0 && percent >= 100 ? 'available' : files > 0 ? 'partial' : 'searching',
        )
      }),
    )
    return result
  }
}
