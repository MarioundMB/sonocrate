import { resolve } from 'node:path'

export interface Config {
  /** Eigene Bibliothek. Navidrome dient dann nur noch zum Übernehmen alter Daten. */
  ownLibrary: boolean
  /** Erster Musikordner. Nur ein Startwert, danach gilt, was in der App eingestellt ist. */
  musicDir: string | null
  scanMinutes: number
  navidromeUrl: string | null
  lidarr: null | {
    url: string
    apiKey: string
    rootFolder?: string
    qualityProfileId?: number
    metadataProfileId?: number
  }
  /** Woher Künstler- und Albumseiten vor einer Anfrage kommen */
  musicbrainzUrl: string
  autoApprove: boolean
  /** Öffentlicher Vorführ-Server: ein Gastkonto für alle, keine Anfragen, regelmäßig zurückgesetzt. */
  demo: null | { username: string; password: string }
  maxOpenRequests: number
  port: number
  dataDir: string
  cookieSecure: boolean
  trustProxy: boolean
}

const trim = (s: string) => s.trim().replace(/\/+$/, '')
const num = (s?: string) => (s?.trim() ? Number(s) : undefined)

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    // Nur NAVIDROME_URL ohne MUSIC_DIR heißt: Navidrome liefert die Musik.
    ownLibrary: !!env.MUSIC_DIR?.trim() || !env.NAVIDROME_URL?.trim(),
    musicDir: env.MUSIC_DIR?.trim() ? resolve(env.MUSIC_DIR.trim()) : null,
    scanMinutes: num(env.SCAN_MINUTES) ?? 15,
    navidromeUrl: env.NAVIDROME_URL ? trim(env.NAVIDROME_URL) : null,
    lidarr:
      env.LIDARR_URL && env.LIDARR_API_KEY
        ? {
            url: trim(env.LIDARR_URL),
            apiKey: env.LIDARR_API_KEY.trim(),
            rootFolder: env.LIDARR_ROOT_FOLDER?.trim() || undefined,
            qualityProfileId: num(env.LIDARR_QUALITY_PROFILE_ID),
            metadataProfileId: num(env.LIDARR_METADATA_PROFILE_ID),
          }
        : null,
    musicbrainzUrl: trim(env.MUSICBRAINZ_URL || 'https://musicbrainz.org'),
    autoApprove: env.AUTO_APPROVE === 'true',
    demo: env.DEMO === 'true' ? { username: env.DEMO_USER?.trim() || 'demo', password: env.DEMO_PASSWORD?.trim() || 'sonocrate-demo' } : null,
    maxOpenRequests: num(env.MAX_OPEN_REQUESTS) ?? 10,
    port: num(env.PORT) ?? 4600,
    dataDir: env.DATA_DIR || './data',
    cookieSecure: env.COOKIE_SECURE === 'true',
    trustProxy: env.TRUST_PROXY === 'true',
  }
}
