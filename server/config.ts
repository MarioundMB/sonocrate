export interface Config {
  navidromeUrl: string
  lidarr: null | {
    url: string
    apiKey: string
    rootFolder?: string
    qualityProfileId?: number
    metadataProfileId?: number
  }
  autoApprove: boolean
  maxOpenRequests: number
  port: number
  dataDir: string
  cookieSecure: boolean
  trustProxy: boolean
}

const trim = (s: string) => s.trim().replace(/\/+$/, '')
const num = (s?: string) => (s?.trim() ? Number(s) : undefined)

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  if (!env.NAVIDROME_URL) throw new Error('NAVIDROME_URL fehlt. Siehe .env.example')
  return {
    navidromeUrl: trim(env.NAVIDROME_URL),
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
    autoApprove: env.AUTO_APPROVE === 'true',
    maxOpenRequests: num(env.MAX_OPEN_REQUESTS) ?? 10,
    port: num(env.PORT) ?? 4600,
    dataDir: env.DATA_DIR || './data',
    cookieSecure: env.COOKIE_SECURE === 'true',
    trustProxy: env.TRUST_PROXY === 'true',
  }
}
