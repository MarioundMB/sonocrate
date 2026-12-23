import { PassThrough } from 'node:stream'
import { createReadStream, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import cookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import type { Config } from './config.ts'
import { isMbid, isPluginId, Lidarr, LidarrError, type Kind, type LidarrConfig, type LidarrState, type LookupItem } from './lidarr.ts'
import { importNavidrome } from './library/import.ts'
import { loose, norm } from './library/db.ts'
import { Library } from './library/library.ts'
import { isDirect, LocalRoute } from './local.ts'
import { Deezer, deezerId } from './deezer.ts'
import { Jellyfin, JellyfinError } from './jellyfin.ts'
import { Profiles } from './library/profiles.ts'
import { DeviceError, Devices } from './devices.ts'
import { NET, type Net } from './speakers/scan.ts'
import { Speakers } from './speakers/speakers.ts'
import { DiscoverError, MusicBrainz, type DiscoverArtist, type DiscoverGroup } from './musicbrainz.ts'
import { imageType, toJpeg } from './library/images.ts'
import type { OnlineOptions } from './library/online.ts'
import { AppFile, MAX_APP } from './app-file.ts'
import { plainTitle, sameVersion } from './library/transfers.ts'
import { UserError } from './library/users.ts'
import { isLanguage } from '../web/src/lib/languages.ts'
import { parsePlaylists, PlaylistFileError } from './playlist-file.ts'
import { webSources } from './web-sources.ts'
import { Navidrome } from './navidrome.ts'
import { COOKIE, decrypt, encrypt, loadKey, MAX_AGE_S, open, seal, type Session } from './session.ts'
import { MEDIA, READ, SourceError, WRITE, type Params, type Source, type User } from './source.ts'
import { Store, type RequestRow } from './store.ts'

/** „dz-123“ heißt in Lidarr „123@deezer“ */
const pluginId = (dz: string) => `${dz.slice(3)}@deezer`

/** Vergleicht Albumtitel über Auflagen hinweg: „OK Computer (Remastered)“ ist „OK Computer“. */
const albumKey = (s: string) => norm(s.replace(/\s*[([][^)\]]*(remaster|deluxe|edition|expanded|anniversary|bonus)[^)\]]*[)\]]/gi, '')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || norm(s)

class HttpError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message)
  }
}

interface Credentials { username?: unknown; password?: unknown }
function credentials(body: Credentials | undefined) {
  const { username, password } = body ?? {}
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password || password.length > 500)
    throw new HttpError(400, 'Benutzername und Passwort angeben')
  return { username: username.trim(), password }
}

export async function buildApp(cfg: Config, webDir = resolve('dist/web'), speakerNet: Net = NET) {
  const app = Fastify({
    trustProxy: cfg.trustProxy,
    // Offene Verbindungen der Geräte sollen das Beenden nicht aufhalten.
    forceCloseConnections: true,
    logger: process.env.NODE_ENV === 'test' ? false : { level: 'warn' },
  })
  const key = loadKey(cfg.dataDir)
  let lidarr: Lidarr | null = null
  const store = new Store(cfg.dataDir)
  const navidrome = cfg.navidromeUrl ? new Navidrome(cfg.navidromeUrl) : null
  const musicbrainz = new MusicBrainz(store, cfg.musicbrainzUrl, cfg.musicbrainzUrl.includes('//127.0.0.1') ? 0 : undefined)
  const deezer = new Deezer(store, cfg.deezerUrl)
  /** Unter welcher ID Lidarr ein Deezer-Album laden kann: am liebsten über MusicBrainz, sonst über das Plugin */
  const loadable = async (dz: string, fresh = false): Promise<string | null> => {
    const album = await deezer.album(dz)
    const id = await musicbrainz.match({ title: album.title, artists: album.artists, kind: album.kind, barcode: album.barcode }, (a, b) => plainTitle(a) === plainTitle(b), fresh)
    if (id) store.cache(`match:dz-${dz}`, id)
    return id ?? ((await lidarr?.knowsDeezer()) ? pluginId(`dz-${dz}`) : null)
  }
  const onlineOptions = (): OnlineOptions => ({ images: true, saveImages: false, lyrics: true, fixCovers: false, credits: true, ...JSON.parse(store.setting('online') ?? '{}') })
  const sources = cfg.online ? webSources(musicbrainz, { coverart: cfg.coverartUrl, lrclib: cfg.lrclibUrl }, async (id) => (await lidarr?.describe('artist', id))?.cover, deezer) : undefined
  const library = cfg.ownLibrary ? new Library(cfg.musicDir, cfg.dataDir, sources, onlineOptions, {
    find: async (q) => {
      const sameTitle = (a: string, b: string) => plainTitle(a) === plainTitle(b)
      const known = await musicbrainz.albumOf(q, sameTitle)
      if (known) return known
      try {
        const other = await deezer.songAlbum(q, (a, b) => sameTitle(a, b) && sameVersion(a, b))
        const id = other && (await loadable(other.id.slice(3)))
        return other && (id ? { ...other, id } : { ...other, only: true })
      } catch (err) {
        // Hakt nur Deezer, soll das die Suche bei MusicBrainz nicht aufhalten.
        if (err instanceof DiscoverError) return null
        throw err
      }
    }, wanted: () => !!lidarr,
  }, cfg.inboxWaitMinutes * 60_000) : null
  const source: Source = library ?? navidrome!
  const jellyfinUrl = () => (cfg.demo ? null : store.setting('jellyfin'))
  const profiles = library && new Profiles(library.db, library.chosen, { hide: (t) => encrypt(t, key), show: (t) => decrypt(t, key) }, jellyfinUrl)
  const profileTimer = setInterval(() => void profiles?.syncAll().catch(() => {}), 10 * 60_000)
  let demoTimer: ReturnType<typeof setInterval> | undefined
  if (cfg.demo) {
    if (!library) throw new Error('DEMO braucht die eigene Bibliothek, also NAVIDROME_URL ohne MUSIC_DIR weglassen')
    const { username, password } = cfg.demo
    const known = library.users.list().find((u) => u.username.toLowerCase() === username.toLowerCase())
    if (known?.isAdmin) throw new Error('DEMO_USER darf kein Admin sein')
    if (!known) await library.users.create(username, password, false)
    else await library.users.setPassword(username, password)
    // Einmal nach dem ersten Scan und dann jede Stunde: alles von Besuchern weg, Beispiele wieder hin
    const reset = () => { library.clearUserData(username); library.fillDemo(username) }
    library.onScanned = () => { library.onScanned = () => {}; reset() }
    demoTimer = setInterval(reset, 60 * 60_000)
  }

  library?.watch(cfg.scanMinutes)

  // Was in der App eingetragen ist, geht vor der .env. `off` heißt: dort bewusst getrennt.
  interface SavedLidarr extends LidarrConfig { autoApprove?: boolean; off?: boolean }
  const savedLidarr = (): SavedLidarr | null => JSON.parse(decrypt(store.setting('lidarr'), key) ?? 'null')
  const lidarrConfig = (): SavedLidarr | null => {
    if (cfg.demo) return null
    const saved = savedLidarr()
    return saved?.off ? null : (saved ?? cfg.lidarr)
  }
  let autoApprove = cfg.autoApprove
  const connectLidarr = () => {
    const c = lidarrConfig()
    lidarr = c && new Lidarr(c)
    autoApprove = savedLidarr()?.autoApprove ?? cfg.autoApprove
  }
  connectLidarr()

  // Ist eine Anfrage in Lidarr fertig, soll die Musik gleich auftauchen und nicht erst beim nächsten Einlesen.
  const finished = new Set<string>()
  /** Alben, für die Sonocrate die Suche in Lidarr schon angestoßen hat */
  const searched = new Set<string>()
  let firstLook = true
  const lookForFinished = async () => {
    const client = lidarr
    if (!client || !library) return
    // Kommt Deezer in Lidarr neu dazu, haben Playlists mit unbekannten Songs wieder eine Chance.
    const plugin = await client.knowsDeezer()
    if (plugin && store.setting('lidarrDeezer') !== '1') library.transfers.retry()
    store.setSetting('lidarrDeezer', plugin ? '1' : '0')
    const open = store.list().filter((r) => r.decision === 'approved' && !finished.has(r.foreignId) && Date.now() - r.createdAt < 14 * 86_400_000)
    if (!open.length) { firstLook = false; return }
    const idle: [string, number][] = []
    const states = await client.states(open, (foreignId, albumId) => { if (!searched.has(foreignId)) idle.push([foreignId, albumId]) })
    // In kleinen Portionen, damit die Suchquellen nicht wegen zu vieler Anfragen sperren.
    const batch = idle.slice(-15)
    if (batch.length) {
      batch.forEach(([id]) => searched.add(id))
      await client.searchAlbums(batch.map(([, id]) => id)).catch(() => batch.forEach(([id]) => searched.delete(id)))
    }
    const done = open.filter((r) => states.get(r.foreignId) === 'available')
    done.forEach((r) => finished.add(r.foreignId))
    if (done.length && !firstLook) library.scanner.rescan()
    firstLook = false
  }
  let looking = false
  const requestTimer = setInterval(() => {
    if (looking) return
    looking = true
    autoAsk()
    void lookForFinished().catch(() => {}).finally(() => { looking = false })
  }, cfg.lidarrPollSeconds * 1000)

  await app.register(cookie)
  app.addHook('onClose', async () => {
    clearInterval(demoTimer)
    clearInterval(requestTimer)
    clearInterval(profileTimer)
    store.close()
    await library?.close()
  })

  // Die Handy-App läuft unter ihrer eigenen Adresse und meldet sich mit einem Token statt mit Cookies.
  // Deshalb reichen diese festen Adressen, und Cookies bleiben ausgeschlossen.
  const APP_ORIGINS = new Set(['http://localhost', 'https://localhost', 'capacitor://localhost'])
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return
    // Immer, sonst liefert der Zwischenspeicher der App ein Cover ohne Freigabe aus.
    reply.header('Vary', 'Origin')
    const origin = req.headers.origin
    if (!origin || !APP_ORIGINS.has(origin)) return
    reply.headers({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges' })
    if (req.method === 'OPTIONS') return reply.code(204).headers({
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range, X-Sonocrate-App', 'Access-Control-Max-Age': '86400',
    }).send()
  })

  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Referrer-Policy', 'no-referrer')
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' https: data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    )
  })

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof DiscoverError || err instanceof DeviceError) return reply.code(err.status).send({ error: err.message })
    if (err instanceof UserError || err instanceof PlaylistFileError) return reply.code(400).send({ error: err.message })
    if (err instanceof SourceError) {
      const status = ({ 10: 400, 40: 401, 41: 401, 50: 403, 70: 404 } as Record<number, number>)[err.code] ?? 502
      return reply.code(status).send({ error: err.message })
    }
    // 401 hieße für die Oberfläche: in Sonocrate abgemeldet
    if (err instanceof JellyfinError) return reply.code(err.status === 401 ? 400 : err.status).send({ error: err.message })
    if (err instanceof LidarrError) return reply.code(502).send({ error: err.message })
    const status = err.statusCode ?? 500
    if (status >= 500) app.log.error(err)
    return reply.code(status).send({ error: status >= 500 ? 'Interner Fehler' : err.message })
  })

  // --- Anmeldung -----------------------------------------------------------

  const failures = new Map<string, { count: number; until: number }>()
  const LOCK_MS = 5 * 60_000

  const requireSession = (req: FastifyRequest): Session => {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    const session = open(bearer ?? req.cookies[COOKIE], key)
    if (!session || session.scope !== (bearer ? 'app' : undefined)) throw new HttpError(401, 'Nicht angemeldet')
    return session
  }
  /** Bilder und Audio können in der App keinen Kopf mitschicken. Dafür gibt es ein eigenes Token in der Adresse. */
  const mediaSession = (req: FastifyRequest, params: Params): Session => {
    if (typeof params.auth !== 'string') return requireSession(req)
    const session = open(params.auth, key)
    if (session?.scope !== 'media') throw new HttpError(401, 'Nicht angemeldet')
    return session
  }

  // Rolle kurz zwischenspeichern. Gelöschte Nutzer fliegen so nach spätestens einer Minute raus.
  const roles = new Map<string, { at: number; user: Promise<User> }>()
  const requireUser = (req: FastifyRequest) => {
    const session = requireSession(req)
    const cached = roles.get(session.token)
    if (cached && Date.now() - cached.at < 60_000) return cached.user
    if (roles.size > 500) roles.clear()
    const user = source.whoami(session)
    roles.set(session.token, { at: Date.now(), user })
    user.catch(() => roles.delete(session.token))
    return user
  }
  const requireAdmin = async (req: FastifyRequest) => {
    const user = await requireUser(req)
    if (!user.isAdmin) throw new HttpError(403, 'Nur für Admins')
    return user
  }

  const describe = (user: User) => ({ ...user, lidarr: !!lidarr, source: source.kind, canImport: !!library && !!navidrome && !cfg.demo, demo: !!cfg.demo, ...profiles?.of(user.username), ...(user.isAdmin && store.setting('wizard') === '1' && { wizard: true }) })
  const signIn = (req: FastifyRequest, reply: FastifyReply, { session, user }: { session: Session; user: User }) => {
    if (req.headers['x-sonocrate-app'])
      return { ...describe(user), token: seal({ ...session, scope: 'app' }, key), mediaToken: seal({ ...session, scope: 'media' }, key) }
    reply.setCookie(COOKIE, seal(session, key), {
      path: '/', httpOnly: true, sameSite: 'lax', secure: cfg.cookieSecure, maxAge: MAX_AGE_S,
    })
    return describe(user)
  }

  /** Ohne Anmeldung lesbar, deshalb nur das Nötigste. */
  app.get('/api/info', async () => ({
    app: 'sonocrate', version: 1, source: source.kind, setup: !!library && !cfg.demo && library.users.needsAdmin(),
    language: store.setting('language'), demo: cfg.demo,
  }))

  // --- Kurzer Weg im Heimnetz ----------------------------------------------

  const local = new LocalRoute(store, key)
  app.get('/api/local', async (req) => {
    const user = await requireUser(req)
    if (user.isAdmin) local.learn(req.raw)
    const { address, byHand } = local.saved()
    return { address, key: local.publicKey, ...(user.isAdmin && { byHand }) }
  })
  app.put<{ Body: { address?: unknown } }>('/api/local', async (req) => {
    await requireAdmin(req)
    if (typeof req.body?.address !== 'string') throw new HttpError(400, 'Die Adresse fehlt')
    try {
      return { address: local.set(req.body.address) }
    } catch {
      throw new HttpError(400, 'Das ist keine gültige Adresse. Beispiel: http://192.168.0.10:4600')
    }
  })
  /**
   * Der Server weist sich aus, bevor die App ihm hier ihre Anmeldung gibt. Nur auf direktem Weg:
   * Käme die Frage über das Internet, könnte ein fremdes Gerät sie einfach weiterreichen.
   */
  app.get<{ Querystring: { nonce?: string } }>('/api/local/proof', async (req, reply) => {
    const { nonce } = req.query
    if (typeof nonce !== 'string' || !/^[0-9a-f]{32,64}$/.test(nonce)) throw new HttpError(400, 'Ungültige Anfrage')
    if (!isDirect(req.raw)) throw new HttpError(403, 'Das geht nur im Heimnetz')
    reply.header('Cache-Control', 'no-store')
    return { proof: local.proof(nonce) }
  })

  app.post<{ Body: Credentials & { language?: unknown } }>('/api/setup', async (req, reply) => {
    // Sonst gehört ein frisch gestarteter Demo-Server dem ersten Besucher, der vorbeikommt.
    if (cfg.demo) throw new HttpError(403, 'Das geht im Demokonto nicht')
    if (!library || !library.users.needsAdmin()) throw new HttpError(409, 'Die Einrichtung ist schon abgeschlossen')
    const { username, password } = credentials(req.body)
    await library.users.create(username, password, true, true)
    if (isLanguage(req.body.language)) store.setSetting('language', req.body.language)
    // Danach führt die Oberfläche durch die wichtigsten Einstellungen.
    store.setSetting('wizard', '1')
    return signIn(req, reply, await library.login(username, password))
  })

  app.post<{ Body: Credentials }>('/api/login', async (req, reply) => {
    const { username, password } = credentials(req.body)

    const now = Date.now()
    if (failures.size > 5000) for (const [k, v] of failures) if (v.until < now) failures.delete(k)
    const entry = failures.get(req.ip)
    if (entry && entry.until > now && entry.count >= 8)
      throw new HttpError(429, 'Zu viele Versuche. Bitte in ein paar Minuten noch einmal.')

    let result
    try {
      result = await source.login(username.trim(), password)
    } catch (err) {
      if (err instanceof SourceError && err.code === 40) {
        failures.set(req.ip, { count: (entry && entry.until > now ? entry.count : 0) + 1, until: now + LOCK_MS })
        throw new HttpError(401, 'Benutzername oder Passwort stimmt nicht')
      }
      throw err
    }
    failures.delete(req.ip)
    return signIn(req, reply, result)
  })

  app.post('/api/logout', async (_req, reply) => {
    reply.clearCookie(COOKIE, { path: '/' })
    return { ok: true }
  })

  app.get('/api/me', async (req) => {
    const user = await requireUser(req)
    if (user.isAdmin) local.learn(req.raw)
    profiles?.look(user.username)
    return describe(user)
  })
  /** Sprache für neue Geräte, und ob die Einrichtung noch offen ist */
  app.put<{ Body: { language?: unknown; wizard?: unknown } }>('/api/server', async (req) => {
    await requireAdmin(req)
    const { language, wizard } = req.body ?? {}
    if ((language !== undefined && !isLanguage(language)) || (wizard !== undefined && typeof wizard !== 'boolean')) throw new HttpError(400, 'Ungültige Angabe')
    if (isLanguage(language)) store.setSetting('language', language)
    if (typeof wizard === 'boolean') store.setSetting('wizard', wizard ? '1' : '0')
    return { language: store.setting('language'), wizard: store.setting('wizard') === '1' }
  })
  app.get('/api/health', async () => ({ ok: true }))

  // --- Musik ---------------------------------------------------------------

  const media = async (req: FastifyRequest, reply: FastifyReply, method: string, params: Params) => {
    const abort = new AbortController()
    reply.raw.on('close', () => abort.abort())
    const { status, headers, body } = await source.media(method, mediaSession(req, params), { ...params, auth: undefined }, { range: req.headers.range, signal: abort.signal })
    reply.code(status).headers(headers)
    // Künstlerbilder können später dazukommen, Cover ändern sich selten.
    if (method === 'getCoverArt' && status === 200) reply.header('Cache-Control', `private, max-age=${String(params.id).startsWith('ar-') ? 3600 : 604800}`)
    return reply.send(body ?? undefined)
  }

  app.get<{ Params: { method: string }; Querystring: Params }>('/api/rest/:method', async (req, reply) => {
    const { method } = req.params
    if (MEDIA.has(method)) return media(req, reply, method, req.query)
    if (!READ.has(method)) throw new HttpError(404, 'Unbekannter Aufruf')
    return source.call(method, requireSession(req), req.query)
  })

  app.post<{ Params: { method: string }; Body: Params }>('/api/rest/:method', async (req) => {
    if (!WRITE.has(req.params.method)) throw new HttpError(404, 'Unbekannter Aufruf')
    return source.call(req.params.method, requireSession(req), req.body ?? {})
  })

  // --- Eigene Bibliothek verwalten -----------------------------------------

  const needLibrary = () => {
    if (!library) throw new HttpError(404, 'Das geht nur mit der eigenen Bibliothek')
    return library
  }

  app.get('/api/library', async (req) => {
    await requireAdmin(req)
    return { ...needLibrary().scanner.status, ...needLibrary().stats(), folders: await needLibrary().folderStats(), online: cfg.online ? onlineOptions() : null, artwork: needLibrary().online?.status ?? null, credits: needLibrary().credits.status, fixed: needLibrary().fixedCovers() }
  })
  // --- Neues sofort anzeigen --------------------------------------------------

  const streams = new Set<PassThrough>()
  const devices = new Devices()
  /** Das Demokonto teilen sich Fremde. Sie dürfen sich nicht gegenseitig die Musik steuern. */
  const mayConnect = (user: User) => !cfg.demo || user.isAdmin
  /**
   * Offene Verbindung zu jedem aktiven Gerät. Darüber geht nur der Stand der Bibliothek, die Daten holt sich
   * das Gerät danach wie immer. Der Herzschlag hält Cloudflare und andere Proxys davon ab, sie zu trennen.
   */
  app.get<{ Querystring: { device?: string; name?: string; kind?: string } }>('/api/events', async (req, reply) => {
    const user = await requireUser(req)
    const lib = needLibrary()
    if (streams.size >= 200) throw new HttpError(503, 'Zu viele offene Verbindungen')
    const stream = new PassThrough()
    const tell = (version: string) => { stream.write(`data: ${version}\n\n`) }
    // Nur wer sich als Gerät vorstellt, bekommt auch Gerätemeldungen. Ältere Apps hielten sie für einen neuen Stand der Bibliothek.
    const send = (event: object) => { stream.write(`event: geraet\ndata: ${JSON.stringify(event)}\n\n`) }
    const leave = req.query.device && mayConnect(user) ? devices.join(user.username, { id: req.query.device, name: req.query.name, kind: req.query.kind }, send) : undefined
    const beat = setInterval(() => stream.write(': da\n\n'), 25_000)
    // Nach einer Stunde meldet sich das Gerät neu an. So bleibt niemand verbunden, der nicht mehr darf.
    const end = setTimeout(() => stream.end(), 3_600_000)
    streams.add(stream)
    lib.watchers.add(tell)
    const stop = () => {
      clearInterval(beat)
      clearTimeout(end)
      streams.delete(stream)
      lib.watchers.delete(tell)
      leave?.()
    }
    stream.once('close', stop)
    reply.raw.once('close', () => stream.destroy())
    tell(lib.version)
    return reply.headers({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' }).send(stream)
  })

  // --- Auf anderen Geräten abspielen ------------------------------------------

  const speakers = library && new Speakers(store, {
    source: (id) => library.speakerSource(id), played: (user, id) => library.played(user, id), address: () => local.saved().address,
  }, devices, speakerNet)
  app.addHook('onClose', async () => { speakers?.close() })
  const connector = async (req: FastifyRequest) => {
    const user = await requireUser(req)
    needLibrary()
    if (!mayConnect(user)) throw new HttpError(403, 'Das geht im Demokonto nicht')
    return user.username
  }
  app.get<{ Params: { id: string } }>('/api/devices/:id', async (req) => ({ state: devices.state(await connector(req), req.params.id) }))
  /** Ein Gerät meldet, was es gerade tut. */
  app.put<{ Params: { id: string }; Body: object }>('/api/devices/:id', { bodyLimit: 2_000_000 }, async (req) => {
    devices.update(await connector(req), req.params.id, req.body)
    return { ok: true }
  })
  app.delete<{ Params: { id: string } }>('/api/devices/:id', async (req) => {
    devices.bye(await connector(req), req.params.id)
    return { ok: true }
  })
  app.post<{ Params: { id: string }; Body: { type?: unknown; args?: unknown } }>('/api/devices/:id/command', { bodyLimit: 2_000_000 }, async (req) => {
    await devices.command(await connector(req), req.params.id, req.body ?? {})
    return { ok: true }
  })

  const adminSpeakers = async (req: FastifyRequest) => {
    await requireAdmin(req)
    needLibrary()
    return speakers!
  }
  app.get('/api/speakers', async (req) => ({ items: (await adminSpeakers(req)).list(), address: local.saved().address }))
  app.post('/api/speakers/search', async (req) => ({ items: await (await adminSpeakers(req)).search() }))
  app.post<{ Body: { id?: unknown } }>('/api/speakers', async (req, reply) => {
    (await adminSpeakers(req)).add(req.body?.id)
    return reply.code(201).send({ ok: true })
  })
  app.delete<{ Params: { id: string } }>('/api/speakers/:id', async (req) => {
    (await adminSpeakers(req)).remove(req.params.id)
    return { ok: true }
  })
  /** Hier holt sich ein Lautsprecher den Song. Statt einer Anmeldung zählt die zufällige Adresse, die nur dafür gilt. */
  app.get<{ Params: { file: string } }>('/api/speaker/:file', async (req, reply) => {
    const ticket = speakers?.redeem(/^([\w-]{32})\.\w{1,5}$/.exec(req.params.file)?.[1] ?? '')
    if (!ticket) throw new HttpError(404, 'Diese Adresse gilt nicht mehr')
    const abort = new AbortController()
    reply.raw.on('close', () => abort.abort())
    const { status, headers, body } = 'cover' in ticket ? await library!.speakerCover(ticket.cover) : await library!.speakerStream(ticket, { range: req.headers.range, signal: abort.signal })
    reply.code(status).headers({ ...headers, 'transferMode.dlna.org': 'cover' in ticket ? 'Interactive' : 'Streaming' })
    if (req.method !== 'HEAD') return reply.send(body ?? undefined)
    // Viele Lautsprecher fragen erst nur nach den Angaben.
    abort.abort()
    body?.destroy()
    return reply.send()
  })

  /** Wer an einem Song beteiligt ist: Künstler, Gäste, Producer, Songwriter */
  app.get<{ Params: { id: string } }>('/api/songs/:id/credits', async (req) => {
    await requireUser(req)
    return needLibrary().songCredits(req.params.id)
  })

  // --- Cover berichtigen ----------------------------------------------------

  const coverTarget = (id: string) => {
    if (!/^(al|ar)-[0-9a-f]{16}$/.test(id)) throw new HttpError(400, 'Ungültige Adresse')
    return needLibrary().coverSubject(id)
  }
  app.get<{ Params: { id: string }; Querystring: { query?: string } }>('/api/covers/:id', async (req) => {
    await requireAdmin(req)
    const subject = coverTarget(req.params.id)
    if (!sources) throw new HttpError(409, 'Die Suche im Internet ist mit ONLINE=false abgeschaltet. Eigene Bilder gehen trotzdem.')
    const query = String(req.query.query ?? '').trim().slice(0, 200) || undefined
    return { items: await sources.options({ ...subject, query }) }
  })
  /** Aus der Auswahl (`key`) oder als eigenes Bild (`image`, base64). Eine freie Adresse nimmt der Server nicht an. */
  app.put<{ Params: { id: string }; Body: { key?: unknown; image?: unknown } }>('/api/covers/:id', { bodyLimit: 20_000_000 }, async (req) => {
    await requireAdmin(req)
    coverTarget(req.params.id)
    const { key: choice, image } = req.body ?? {}
    const raw = typeof image === 'string' ? Buffer.from(image, 'base64') : typeof choice === 'string' && sources ? await sources.pick(choice) : null
    if (!raw) throw new HttpError(404, 'Dieses Bild gibt es nicht')
    const jpeg = imageType(raw) ? await toJpeg(raw, 1200) : null
    if (!jpeg) throw new HttpError(400, 'Das ist kein lesbares Bild. Es geht JPG, PNG und WebP.')
    await needLibrary().chosen.set(req.params.id, jpeg, 'hand')
    return { ok: true }
  })
  app.delete<{ Params: { id: string } }>('/api/covers/:id', async (req) => {
    await requireAdmin(req)
    coverTarget(req.params.id)
    await needLibrary().chosen.remove(req.params.id)
    return { ok: true }
  })

  /** Bild einer eigenen Playlist, als base64. Das darf jeder Nutzer, nur nicht das gemeinsame Demokonto. */
  app.put<{ Params: { id: string }; Body: { image?: unknown } }>('/api/playlists/:id/cover', { bodyLimit: 20_000_000 }, async (req) => {
    const user = await requireUser(req)
    if (cfg.demo && !user.isAdmin) throw new HttpError(403, 'Das geht im Demokonto nicht')
    const raw = typeof req.body?.image === 'string' ? Buffer.from(req.body.image, 'base64') : null
    const jpeg = raw && imageType(raw) ? await toJpeg(raw, 1200) : null
    if (!jpeg) throw new HttpError(400, 'Das ist kein lesbares Bild. Es geht JPG, PNG und WebP.')
    await needLibrary().setPlaylistCover(user.username, req.params.id, jpeg)
    return { ok: true }
  })
  app.delete<{ Params: { id: string } }>('/api/playlists/:id/cover', async (req) => {
    const user = await requireUser(req)
    await needLibrary().setPlaylistCover(user.username, req.params.id, null)
    return { ok: true }
  })

  // --- Künstler mit mehreren Namen --------------------------------------------

  const artistId = (id: unknown) => {
    if (typeof id !== 'string' || !/^ar-[0-9a-f]{16}$/.test(id)) throw new HttpError(400, 'Ungültige Adresse')
    return id
  }
  app.get<{ Params: { id: string } }>('/api/artists/:id/names', async (req) => {
    await requireAdmin(req)
    const id = artistId(req.params.id)
    const { name } = needLibrary().artistNames(id, undefined, [])
    // Ohne Internet oder ohne Treffer bleiben die Vorschläge aus der eigenen Bibliothek.
    const ask = cfg.online || !!lidarr
    const who = ask ? await findArtist(name).catch(() => undefined) : needLibrary().artistMbid(id)
    const mbid = who && deezerId(who) ? undefined : who
    const known = mbid && ask ? await musicbrainz.names(mbid).catch(() => []) : []
    return needLibrary().artistNames(id, mbid, known)
  })
  app.post<{ Params: { id: string }; Body: { into?: unknown } }>('/api/artists/:id/merge', async (req) => {
    await requireAdmin(req)
    await needLibrary().mergeArtists(artistId(req.params.id), artistId(req.body?.into))
    return { ok: true }
  })
  app.delete<{ Params: { id: string } }>('/api/artists/:id/merge', async (req) => {
    await requireAdmin(req)
    await needLibrary().splitArtist(artistId(req.params.id))
    return { ok: true }
  })

  // --- Wer ist dieser Künstler? ----------------------------------------------

  /** Eine ID oder ein Link von MusicBrainz oder Deezer, wie man ihn aus dem Browser kopiert */
  const linked = (input: string) => /musicbrainz\.org\/artist\/([0-9a-f-]{36})/i.exec(input)?.[1]?.toLowerCase()
    ?? (isMbid(input) ? input.toLowerCase() : undefined) ?? /deezer\.com\/(?:\w+\/)?artist\/(\d{1,12})/i.exec(input)?.[1]?.replace(/^/, 'dz-')
  /** Mögliche Künstler aus beiden Datenbanken. Ohne Suchtext zum Namen aus der Bibliothek. */
  app.get<{ Params: { id: string }; Querystring: { query?: string } }>('/api/artists/:id/identity', async (req) => {
    await requireAdmin(req)
    const me = needLibrary().identity(artistId(req.params.id))
    const query = String(req.query.query ?? '').trim().slice(0, 200)
    const direct = linked(query)
    if (direct) {
      const dz = deezerId(direct)
      const a = dz ? await deezer.artist(dz) : await musicbrainz.artist(direct)
      return { ...me, items: [{ id: a.id, name: a.name, note: a.note ?? a.country, source: dz ? 'Deezer' : 'MusicBrainz' }] }
    }
    const [mb, dz] = await Promise.allSettled([musicbrainz.searchArtists(query || me.name, 8), deezer.search(query || me.name)])
    if (mb.status === 'rejected' && dz.status === 'rejected') throw mb.reason
    return { ...me, items: [
      ...(mb.status === 'fulfilled' ? mb.value.map((a) => ({ id: a.id, name: a.name, note: a.note, source: 'MusicBrainz' })) : []),
      ...(dz.status === 'fulfilled' ? dz.value.filter((a) => a.kind === 'artist').map((a) => ({ id: a.foreignId, name: a.title, cover: a.cover, source: 'Deezer' })) : []),
    ] }
  })
  /** Woran man den Richtigen erkennt: seine Alben, und welche davon schon in der Bibliothek stehen */
  app.get<{ Params: { id: string }; Querystring: { candidate?: string } }>('/api/artists/:id/identity/check', async (req) => {
    await requireAdmin(req)
    const mine = needLibrary().albumNames(artistId(req.params.id))
    const candidate = String(req.query.candidate ?? '')
    const dz = deezerId(candidate)
    const { groups } = dz ? await deezer.artist(dz) : await musicbrainz.artist(mbid(candidate))
    const theirs = new Set(groups.map((g) => albumKey(g.title)))
    return { total: groups.length, own: mine.length, matches: mine.filter((t) => theirs.has(albumKey(t))), albums: [...groups].sort((a, b) => Number(a.kind !== 'album') - Number(b.kind !== 'album')).slice(0, 3).map((g) => g.title) }
  })
  app.put<{ Params: { id: string }; Body: { id?: unknown } }>('/api/artists/:id/identity', async (req) => {
    await requireAdmin(req)
    const id = artistId(req.params.id)
    const chosen = String(req.body?.id ?? '')
    const dz = deezerId(chosen)
    // Gibt es den Eintrag wirklich?
    const { id: found } = dz ? await deezer.artist(dz) : await musicbrainz.artist(mbid(chosen))
    needLibrary().identify(id, found)
    return { ok: true }
  })
  /** Zurück zur automatischen Zuordnung */
  app.delete<{ Params: { id: string } }>('/api/artists/:id/identity', async (req) => {
    await requireAdmin(req)
    needLibrary().identify(artistId(req.params.id), null)
    return { ok: true }
  })

  /** Was aus dem Internet ergänzt wird. Gilt für den ganzen Server. */
  app.put<{ Body: Partial<Record<keyof OnlineOptions, unknown>> }>('/api/library/online', async (req) => {
    await requireAdmin(req)
    needLibrary()
    if (!cfg.online) throw new HttpError(409, 'Das ist mit ONLINE=false abgeschaltet')
    const next = onlineOptions()
    for (const name of ['images', 'saveImages', 'lyrics', 'fixCovers', 'credits'] as const) if (typeof req.body?.[name] === 'boolean') next[name] = req.body[name]
    store.setSetting('online', JSON.stringify(next))
    library!.online!.start()
    library!.credits.start()
    return next
  })
  app.get<{ Querystring: { path?: string } }>('/api/library/browse', async (req) => {
    await requireAdmin(req)
    return needLibrary().folders.browse(req.query.path)
  })
  app.post<{ Body: { path?: unknown } }>('/api/library/folders', async (req, reply) => {
    await requireAdmin(req)
    await needLibrary().folders.add(req.body?.path)
    needLibrary().scanner.rescan()
    return reply.code(201).send({ ok: true })
  })
  /** Tauscht einen Ordner aus. Songs behalten dabei Favoriten und Playlist-Plätze. */
  app.put<{ Body: { from?: unknown; path?: unknown } }>('/api/library/folders', async (req) => {
    await requireAdmin(req)
    await needLibrary().scanner.pause(() => needLibrary().folders.replace(req.body?.from, req.body?.path))
    needLibrary().scanner.rescan()
    return { ok: true }
  })
  /** Nimmt einen Ordner aus der Bibliothek. Die Dateien selbst rührt niemand an. */
  app.delete<{ Querystring: { path?: string } }>('/api/library/folders', async (req) => {
    await requireAdmin(req)
    needLibrary().folders.remove(req.query.path)
    needLibrary().scanner.rescan()
    return { ok: true }
  })
  // --- Download-Ordner ------------------------------------------------------

  app.get('/api/inbox', async (req) => {
    await requireAdmin(req)
    return { inbox: needLibrary().inbox.status() }
  })
  app.put<{ Body: { path?: unknown; target?: unknown } }>('/api/inbox', async (req) => {
    await requireAdmin(req)
    await needLibrary().inbox.configure(req.body?.path, req.body?.target)
    void library!.inbox.run(true)
    return { ok: true }
  })
  /** Downloads nach dem Einsortieren entfernen, ja oder nein */
  app.put<{ Body: { on?: unknown } }>('/api/inbox/remove', async (req) => {
    await requireAdmin(req)
    if (typeof req.body?.on !== 'boolean') throw new HttpError(400, 'Ungültige Angabe')
    needLibrary().inbox.setRemove(req.body.on)
    void library!.inbox.run(true)
    return { ok: true }
  })
  app.delete('/api/inbox', async (req) => {
    await requireAdmin(req)
    await needLibrary().inbox.remove()
    return { ok: true }
  })
  /** Sofort nachsehen. Mit `old` auch, was beim Auswählen schon da lag. */
  app.post<{ Body: { old?: unknown } }>('/api/inbox/run', async (req, reply) => {
    await requireAdmin(req)
    needLibrary().inbox.again(req.body?.old === true)
    void library!.inbox.run(true)
    return reply.code(202).send({ ok: true })
  })

  app.post('/api/library/scan', async (req, reply) => {
    await requireAdmin(req)
    void needLibrary().scanner.scan()
    return reply.code(202).send({ ok: true })
  })

  app.get('/api/users', async (req) => {
    await requireAdmin(req)
    return { items: needLibrary().users.list().map((u) => ({ ...u, ...profiles!.of(u.username) })) }
  })
  app.post<{ Body: Credentials & { isAdmin?: unknown } }>('/api/users', async (req, reply) => {
    await requireAdmin(req)
    const { username, password } = credentials(req.body)
    reply.code(201)
    return needLibrary().users.create(username, password, req.body.isAdmin === true)
  })
  app.post<{ Params: { name: string }; Body: { password?: unknown; isAdmin?: unknown } }>('/api/users/:name', async (req) => {
    await requireAdmin(req)
    const { password, isAdmin } = req.body ?? {}
    if (typeof password === 'string') await needLibrary().users.setPassword(req.params.name, password)
    if (typeof isAdmin === 'boolean') needLibrary().users.setAdmin(req.params.name, isAdmin)
    roles.clear()
    return { ok: true }
  })
  app.delete<{ Params: { name: string } }>('/api/users/:name', async (req) => {
    const admin = await requireAdmin(req)
    if (admin.username.toLowerCase() === req.params.name.toLowerCase()) throw new HttpError(400, 'Dich selbst kannst du nicht löschen')
    await profiles?.forget(req.params.name)
    needLibrary().users.remove(req.params.name)
    roles.clear()
    return { ok: true }
  })

  // --- Einladungen ---------------------------------------------------------

  const appFile = new AppFile(cfg.dataDir)
  app.get('/api/invites', async (req) => {
    await requireAdmin(req)
    return { items: needLibrary().invites.list(), app: await appFile.info() }
  })
  app.post<{ Body: { note?: unknown } }>('/api/invites', async (req, reply) => {
    const admin = await requireAdmin(req)
    if (cfg.demo) throw new HttpError(403, 'Das geht im Demokonto nicht')
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 60) : ''
    reply.code(201)
    return needLibrary().invites.create(admin.username, note || null)
  })
  app.delete<{ Params: { id: string } }>('/api/invites/:id', async (req) => {
    await requireAdmin(req)
    needLibrary().invites.remove(req.params.id)
    return { ok: true }
  })
  /** Für Eingeladene, also ohne Anmeldung. Falsche Versuche zählen wie falsche Passwörter. */
  const invited = (req: FastifyRequest, token: unknown) => {
    const now = Date.now()
    const who = `einladung ${req.ip}`
    const entry = failures.get(who)
    const count = entry && entry.until > now ? entry.count : 0
    if (count >= 20) throw new HttpError(429, 'Zu viele Versuche. Bitte in ein paar Minuten noch einmal.')
    if (typeof token === 'string' && token.length < 200) {
      try { return { token, ...needLibrary().invites.check(token) } } catch (err) { if (!(err instanceof UserError)) throw err }
    }
    failures.set(who, { count: count + 1, until: now + LOCK_MS })
    throw new HttpError(410, 'Diese Einladung gilt nicht mehr. Lass dir eine neue schicken.')
  }
  app.post<{ Body: { token?: unknown } }>('/api/invites/check', async (req) => {
    const { createdBy, expires } = invited(req, req.body?.token)
    return { by: createdBy, expires, app: appFile.exists() }
  })
  app.post<{ Body: Credentials & { token?: unknown; email?: unknown } }>('/api/invites/accept', async (req, reply) => {
    const { token } = invited(req, req.body?.token)
    const { username, password } = credentials(req.body)
    const { users, invites } = needLibrary()
    await users.create(username, password, false, false, { email: typeof req.body.email === 'string' ? req.body.email : null, claim: (name) => invites.use(token, name) })
    return signIn(req, reply, await needLibrary().login(username, password))
  })
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_APP }, (_req, body, done) => done(null, body))
  app.put('/api/app/android', { bodyLimit: MAX_APP, preParsing: async (req) => { await requireAdmin(req) } }, async (req) => {
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'Es fehlt eine Datei oder eine Liste')
    await appFile.save(req.body)
    return { app: await appFile.info() }
  })
  app.delete('/api/app/android', async (req) => {
    await requireAdmin(req)
    await appFile.remove()
    return { app: null }
  })
  /** Ohne Anmeldung, denn wer sie braucht, hat noch kein Konto. Darin steckt nichts über diesen Server. */
  app.get('/api/app/android', async (_req, reply) => {
    const info = await appFile.info()
    if (!info) throw new HttpError(404, 'Hier liegt keine App zum Herunterladen')
    reply.headers({ 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': info.size, 'Content-Disposition': 'attachment; filename="Sonocrate.apk"', 'Cache-Control': 'no-cache' })
    return reply.send(createReadStream(appFile.path))
  })

  /** Eigenes Passwort. Andere Geräte werden abgemeldet, dieses bleibt angemeldet. */
  app.post<{ Body: { old?: unknown; password?: unknown } }>('/api/password', async (req, reply) => {
    const { username } = await requireUser(req)
    if (cfg.demo?.username === username) throw new HttpError(403, 'Das Demo-Konto lässt sich nicht ändern')
    const { old, password } = req.body ?? {}
    if (typeof old !== 'string' || typeof password !== 'string') throw new HttpError(400, 'Altes und neues Passwort angeben')
    const { users } = needLibrary()
    await users.verify(username, old).catch(() => { throw new HttpError(400, 'Das alte Passwort stimmt nicht') })
    await users.setPassword(username, password)
    roles.clear()
    return signIn(req, reply, await users.login(username, password))
  })

  // --- Profil und Jellyfin -------------------------------------------------

  /** Das Demokonto teilen sich Fremde, dort bleibt das Profil, wie es ist. */
  const ownProfile = async (req: FastifyRequest) => {
    const user = await requireUser(req)
    needLibrary()
    if (cfg.demo && !user.isAdmin) throw new HttpError(403, 'Das geht im Demokonto nicht')
    return { user, profiles: profiles! }
  }
  app.put<{ Body: { name?: unknown } }>('/api/profile', async (req) => {
    const { user, profiles } = await ownProfile(req)
    if (typeof req.body?.name !== 'string') throw new HttpError(400, 'Ungültige Angabe')
    profiles.setName(user.username, req.body.name)
    return describe(user)
  })
  app.put<{ Body: { image?: unknown } }>('/api/profile/picture', { bodyLimit: 20_000_000 }, async (req) => {
    const { user, profiles } = await ownProfile(req)
    const raw = typeof req.body?.image === 'string' ? Buffer.from(req.body.image, 'base64') : null
    const jpeg = raw && imageType(raw) ? await toJpeg(raw, 640) : null
    if (!jpeg) throw new HttpError(400, 'Das ist kein lesbares Bild. Es geht JPG, PNG und WebP.')
    await profiles.setPicture(user.username, jpeg)
    return describe(user)
  })
  app.delete('/api/profile/picture', async (req) => {
    const { user, profiles } = await ownProfile(req)
    await profiles.setPicture(user.username, null)
    return describe(user)
  })

  app.get('/api/jellyfin', async (req) => {
    const { user, profiles } = await ownProfile(req)
    return { available: !!jellyfinUrl(), ...(user.isAdmin && { url: jellyfinUrl() ?? '' }), account: profiles.account(user.username) }
  })
  /** Nur ein Admin sagt, welches Jellyfin gemeint ist. Sonst könnte jeder den Server auf fremde Ziele ansetzen. */
  app.put<{ Body: { url?: unknown } }>('/api/jellyfin', async (req) => {
    await requireAdmin(req)
    const { profiles } = await ownProfile(req)
    if (cfg.demo) throw new HttpError(403, 'Das geht im Demokonto nicht')
    const url = typeof req.body?.url === 'string' ? req.body.url.trim().replace(/\/(web(\/.*)?)?$/, '').replace(/\/+$/, '') : ''
    if (!/^https?:\/\/[^\s/]+(\/\S*)?$/i.test(url)) throw new HttpError(400, 'Die Adresse muss mit http:// oder https:// anfangen')
    const info = await new Jellyfin(url).info()
    if (url !== jellyfinUrl()) await profiles.unlinkAll()
    store.setSetting('jellyfin', url)
    return info
  })
  app.delete('/api/jellyfin', async (req) => {
    await requireAdmin(req)
    const { profiles } = await ownProfile(req)
    await profiles.unlinkAll()
    store.setSetting('jellyfin', '')
    return { ok: true }
  })
  /** Das Passwort geht nur einmal an Jellyfin durch, gespeichert wird bloß das Token von dort. */
  app.post<{ Body: Credentials }>('/api/jellyfin/link', async (req) => {
    const { user, profiles } = await ownProfile(req)
    const { username, password } = credentials(req.body)
    const now = Date.now()
    const who = `jellyfin ${user.username}`
    const entry = failures.get(who)
    const count = entry && entry.until > now ? entry.count : 0
    if (count >= 8) throw new HttpError(429, 'Zu viele Versuche. Bitte in ein paar Minuten noch einmal.')
    await profiles.login(user.username, username, password).catch((err) => {
      if (!(err instanceof JellyfinError) || err.status !== 401) throw err
      failures.set(who, { count: count + 1, until: now + LOCK_MS })
      throw new HttpError(400, 'Jellyfin lehnt diese Anmeldung ab')
    })
    failures.delete(who)
    return describe(user)
  })
  app.delete('/api/jellyfin/link', async (req) => {
    const { user, profiles } = await ownProfile(req)
    await profiles.unlink(user.username)
    return { ok: true }
  })
  app.post('/api/jellyfin/quick', async (req) => {
    const { user, profiles } = await ownProfile(req)
    return profiles.quickStart(user.username)
  })
  app.post('/api/jellyfin/quick/check', async (req) => {
    const { user, profiles } = await ownProfile(req)
    return { done: await profiles.quickFinish(user.username) }
  })

  /** Die Adresse kommt nur aus der Konfiguration, damit niemand den Server auf fremde Ziele ansetzt. */
  app.post<{ Body: Credentials }>('/api/import', async (req) => {
    const { username } = await requireUser(req)
    const own = needLibrary()
    if (!navidrome) throw new HttpError(404, 'NAVIDROME_URL ist nicht gesetzt')
    const c = credentials(req.body)
    const { session } = await navidrome.login(c.username, c.password).catch((err) => {
      if (err instanceof SourceError && err.code === 40) throw new HttpError(400, 'Navidrome lehnt diese Anmeldung ab')
      throw err
    })
    return importNavidrome(own, username, navidrome, session)
  })

  // --- Anfragen an Lidarr --------------------------------------------------

  const needLidarr = () => {
    if (!lidarr) throw new HttpError(404, 'Lidarr ist nicht eingerichtet')
    return lidarr
  }

  app.get('/api/lidarr/config', async (req) => {
    await requireAdmin(req)
    const c = lidarrConfig()
    const [knowsDeezer, hidesSingles] = await Promise.all([lidarr?.knowsDeezer() ?? false, lidarr?.hidesSingles().catch(() => null) ?? null])
    // Den Schlüssel bekommt der Browser nie zurück.
    return {
      knowsDeezer, hidesSingles,
      connected: !!c, url: c?.url ?? '', fromEnv: !!c && !savedLidarr(), autoApprove, demo: !!cfg.demo,
      rootFolder: c?.rootFolder ?? '', qualityProfileId: c?.qualityProfileId ?? null, metadataProfileId: c?.metadataProfileId ?? null,
    }
  })

  interface LidarrBody { url?: unknown; apiKey?: unknown; rootFolder?: unknown; qualityProfileId?: unknown; metadataProfileId?: unknown; autoApprove?: unknown }
  const lidarrBody = (b: LidarrBody | undefined): LidarrConfig => {
    if (cfg.demo) throw new HttpError(403, 'Im Demo-Modus gibt es keine Anfragen')
    const url = typeof b?.url === 'string' ? b.url.trim().replace(/\/+$/, '') : ''
    if (!/^https?:\/\/[^\s/]/i.test(url)) throw new HttpError(400, 'Die Adresse muss mit http:// oder https:// anfangen')
    const old = lidarrConfig()
    // Leer gelassen heißt: Schlüssel behalten. Aber nur, solange er an dieselbe Adresse geht.
    const apiKey = typeof b?.apiKey === 'string' && b.apiKey.trim() ? b.apiKey.trim() : old?.url === url ? old.apiKey : ''
    if (!apiKey) throw new HttpError(400, 'Der API-Key fehlt')
    const id = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : undefined)
    return {
      url, apiKey, rootFolder: typeof b?.rootFolder === 'string' && b.rootFolder ? b.rootFolder : undefined,
      qualityProfileId: id(b?.qualityProfileId), metadataProfileId: id(b?.metadataProfileId),
    }
  }
  app.post<{ Body: LidarrBody }>('/api/lidarr/test', async (req) => {
    await requireAdmin(req)
    return new Lidarr(lidarrBody(req.body)).options()
  })
  app.put<{ Body: LidarrBody }>('/api/lidarr/config', async (req) => {
    await requireAdmin(req)
    const next = lidarrBody(req.body)
    await new Lidarr(next).options()
    store.setSetting('lidarr', encrypt(JSON.stringify({ ...next, autoApprove: req.body.autoApprove === true }), key))
    connectLidarr()
    return { ok: true }
  })
  /** Trennt Lidarr. Danach sind Anfragen für alle verschwunden, in Lidarr selbst ändert sich nichts. */
  app.delete('/api/lidarr/config', async (req) => {
    await requireAdmin(req)
    store.setSetting('lidarr', encrypt(JSON.stringify({ off: true }), key))
    connectLidarr()
    return { ok: true }
  })

  const forward = async (row: RequestRow) => {
    try {
      if (isPluginId(row.foreignId)) {
        const album = await deezer.album(parseInt(row.foreignId, 10).toString())
        await needLidarr().addFromDeezer(row.foreignId, { title: album.title, artist: album.artist, artistId: album.artistId?.slice(3) ?? '' })
      } else await needLidarr().add(row.kind, row.foreignId)
      return store.decide(row.id, 'approved')
    } catch (err) {
      if (!(err instanceof LidarrError || err instanceof DiscoverError)) throw err
      return store.decide(row.id, 'failed', err.message)
    }
  }

  const present = (row: RequestRow, state?: LidarrState) => ({
    ...row,
    status: row.decision === 'approved' ? (state ?? 'searching') : row.decision,
  })

  app.get<{ Querystring: { term?: string } }>('/api/lidarr/search', async (req) => {
    await requireUser(req)
    const term = String(req.query.term ?? '').trim().slice(0, 200)
    if (term.length < 2) return { items: [] }
    const items = await needLidarr().search(term)
    return { items: items.map((i) => ({ ...i, requested: store.byForeignId(i.foreignId)?.decision ?? null })) }
  })

  // --- Ansehen, bevor man anfragt ------------------------------------------

  /** Welche Alben dieses Künstlers schon in der Bibliothek stehen: Name des Albums → ID */
  const owned = async (session: Session, artist: string, mbid?: string): Promise<Map<string, string>> => {
    const { searchResult3 } = await source.call('search3', session, { query: artist, artistCount: '10', albumCount: '0', songCount: '0' }) as any
    const hits = (searchResult3.artist ?? []).filter((a: any) => norm(a.name) === norm(artist) || library?.names.all(a.name).some((n) => norm(n) === norm(artist))).map((a: any) => a.id as string)
    // Bei MusicBrainz heißt er womöglich anders als in der Bibliothek.
    // Hat ihn ein Admin jemand anderem zugeordnet, ist er nur ein Namensvetter.
    const other = (id: string) => { const c = library?.names.chosen(id); return !!c && !!mbid && c !== mbid }
    const ids = new Set<string>([...hits.filter((id: string) => !other(id)), ...(mbid ? library?.names.byMbid(mbid) ?? [] : [])])
    const pages = (await Promise.all([...ids].map((id) => (source.call('getArtist', session, { id }) as Promise<any>).catch(() => null)))).filter(Boolean)
    return new Map(pages.flatMap((p: any) => p.artist.album ?? []).map((a: any) => [albumKey(a.name), a.id]))
  }
  /** Ein Deezer-Album ist unter seiner MusicBrainz- oder Plugin-ID angefragt. Welche das war, steht im Zwischenspeicher. */
  const requestedAs = (id: string) => {
    if (!deezerId(id)) return store.byForeignId(id)
    const known = store.cached(`match:${id}`)?.data
    return store.byForeignId(pluginId(id)) ?? (typeof known === 'string' ? store.byForeignId(known) : undefined)
  }
  const mark = async (req: FastifyRequest, artist: string, artistId: string | undefined, ids: { id: string; title: string }[]) => {
    const [have, watched] = await Promise.all([
      owned(requireSession(req), artist, artistId).catch(() => new Map<string, string>()),
      // Ist Lidarr gerade weg, fehlt nur die Markierung.
      artistId && !deezerId(artistId) ? needLidarr().monitored(artistId).catch(() => new Set<string>()) : new Set<string>(),
    ])
    return ids.map((g) => ({
      libraryId: have.get(albumKey(g.title)) ?? null, inLidarr: watched.has(g.id), requested: requestedAs(g.id)?.decision ?? null,
    }))
  }
  const mbid = (id: string) => {
    if (!isMbid(id)) throw new HttpError(400, 'Ungültige Adresse')
    return id.toLowerCase()
  }
  /** Ein Remix ist nicht das Original. */
  const variant = (s: string) => /\b(remix|live|acoustic|instrumental|karaoke|sped up|slowed)\b/i.exec(s)?.[1]?.toLowerCase()
  const sameRelease = (a: string, b: string) => plainTitle(a) === plainTitle(b) && variant(a) === variant(b)
  /** Alles von einem Künstler: MusicBrainz, ergänzt um das, was nur Deezer kennt */
  const everything = async (id: string): Promise<DiscoverArtist & { cover?: string; deezer?: string }> => {
    const dz = deezerId(id)
    if (dz) return deezer.artist(dz)
    const artist = await musicbrainz.artist(mbid(id))
    const twin = await Promise.race([
      deezer.twin(artist.name, artist.groups.map((g) => g.title), sameRelease).catch(() => null),
      // Ist Deezer langsam, zeigen wir lieber schon einmal den Rest.
      new Promise<null>((r) => setTimeout(r, 6000, null).unref()),
    ])
    if (!twin) return artist
    const short = (k: string) => k === 'single' || k === 'ep'
    // Deezer nennt auch Livealben und Sammlungen einfach „Album“.
    const known = (g: DiscoverGroup) => artist.groups.some((m) => sameRelease(m.title, g.title) && (m.kind === g.kind || !['album', 'ep', 'single'].includes(m.kind) || (short(m.kind) && short(g.kind))))
    const groups = [...artist.groups, ...twin.groups.filter((g) => !known(g))].sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
    return { ...artist, groups, cover: twin.cover, deezer: twin.id }
  }
  app.get<{ Params: { id: string } }>('/api/discover/artist/:id', async (req) => {
    await requireUser(req)
    needLidarr()
    const artist = await everything(req.params.id)
    const marks = await mark(req, artist.name, artist.id, artist.groups)
    return { ...artist, requested: store.byForeignId(artist.id)?.decision ?? null, groups: artist.groups.map((g, i) => ({ ...g, ...marks[i] })) }
  })
  app.get<{ Params: { id: string } }>('/api/discover/album/:id', async (req) => {
    await requireUser(req)
    needLidarr()
    const dz = deezerId(req.params.id)
    if (dz) {
      const album = await deezer.album(dz)
      const [marks] = await mark(req, album.artist, album.artistId, [album])
      return { ...album, ...marks }
    }
    const album = await musicbrainz.album(mbid(req.params.id))
    const [marks] = await mark(req, album.artist, album.artistId, [album])
    return { ...album, ...marks }
  })
  /** Suche in Deezer, für alles, was Lidarr und damit MusicBrainz nicht kennt */
  app.get<{ Querystring: { term?: string } }>('/api/discover/search', async (req) => {
    await requireUser(req)
    needLidarr()
    const term = String(req.query.term ?? '').trim().slice(0, 200)
    return { items: term.length < 2 ? [] : (await deezer.search(term)).map((i) => ({ ...i, requested: (i.kind === 'album' && requestedAs(i.foreignId)?.decision) || null })) }
  })
  /** Kann Lidarr dieses Deezer-Album laden, und unter welcher ID? */
  app.get<{ Params: { id: string }; Querystring: { fresh?: string } }>('/api/discover/match/:id', async (req) => {
    await requireUser(req)
    needLidarr()
    const dz = deezerId(req.params.id)
    if (!dz) throw new HttpError(400, 'Ungültige Adresse')
    const id = await loadable(dz, req.query.fresh === '1')
    return { id, requested: (id && store.byForeignId(id)?.decision) || null }
  })
  const findArtist = async (name: string) => {
    const id = library?.names.idOf(library.names.resolve(name))
    const known = id && (library!.names.chosen(id) ?? library!.artistMbid(id))
    if (known) return known
    const found = await musicbrainz.find(library?.names.all(name) ?? name, (a, b) => loose(a) === loose(b))
    if (id) library!.names.remember(id, found)
    return found
  }
  /** Vom Künstler in der Bibliothek zu seinem Eintrag bei MusicBrainz. */
  app.get<{ Querystring: { artist?: string; in?: string } }>('/api/discover/find', async (req) => {
    await requireUser(req)
    needLidarr()
    const name = String(req.query.artist ?? '').trim().slice(0, 200)
    if (!name) throw new HttpError(400, 'Der Name fehlt')
    if (req.query.in === 'deezer') {
      const other = await deezer.find([name])
      if (!other) throw new DiscoverError(`Deezer kennt „${name}“ nicht`, 404)
      return { id: other.id }
    }
    const id = await findArtist(name).catch(async (err) => {
      if (!(err instanceof DiscoverError && err.status === 404)) throw err
      const other = await deezer.find(library?.names.all(name) ?? [name]).catch(() => null)
      if (!other) throw new DiscoverError(`Weder MusicBrainz noch Deezer kennen „${name}“`, 404)
      return other.id
    })
    return { id }
  })

  app.get('/api/requests', async (req) => {
    const user = await requireUser(req)
    const client = needLidarr()
    const rows = store.list().filter((r) => user.isAdmin || r.username === user.username)
    const approved = rows.filter((r) => r.decision === 'approved')
    let states = new Map<string, LidarrState>()
    let warning: string | null = null
    if (approved.length) {
      try {
        states = await client.states(approved)
      } catch (err) {
        if (!(err instanceof LidarrError)) throw err
        warning = err.message
      }
    }
    return { items: rows.map((r) => present(r, states.get(r.foreignId))), warning }
  })

  let closing = false
  app.addHook('preClose', async () => {
    closing = true
    for (const s of streams) s.end()
  })
  const requestItem = async (user: User, kind: Kind, foreignId: string) => {
    if (store.byForeignId(foreignId)) throw new HttpError(409, 'Wurde schon angefragt')
    if (!user.isAdmin && store.countPending(user.username) >= cfg.maxOpenRequests)
      throw new HttpError(429, 'Du hast schon zu viele offene Anfragen')
    let item: LookupItem
    if (isPluginId(foreignId)) {
      if (!(await needLidarr().knowsDeezer())) throw new HttpError(409, 'Dafür braucht Lidarr das Plugin mit Deezer')
      const album = await deezer.album(parseInt(foreignId, 10).toString())
      item = { kind: 'album', foreignId, title: album.title, artist: album.artist, year: album.year, cover: album.cover || undefined, inLidarr: false }
    } else item = await needLidarr().describe(kind, foreignId)
    // describe() dauert. In der Zwischenzeit kann ein zweiter Klick angekommen sein.
    if (closing || store.byForeignId(foreignId)) throw new HttpError(409, 'Wurde schon angefragt')
    const row = store.add(item, user.username)
    return user.isAdmin || autoApprove ? await forward(row) : row
  }
  app.post<{ Body: { kind?: unknown; foreignId?: unknown } }>('/api/requests', async (req, reply) => {
    const user = await requireUser(req)
    needLidarr()
    const { kind, foreignId } = req.body ?? {}
    const dz = kind === 'album' && deezerId(foreignId)
    if (dz) {
      const id = await loadable(dz)
      // 422 heißt für die Oberfläche: auf der Albumseite steht, wie es trotzdem geht.
      if (!id) throw new HttpError(422, 'Lidarr kennt das Album noch nicht')
      const row = await requestItem(user, 'album', id)
      reply.code(201)
      return present(row)
    }
    if ((kind !== 'album' && kind !== 'artist') || !(isMbid(foreignId) || (kind === 'album' && isPluginId(foreignId)))) throw new HttpError(400, 'Ungültige Anfrage')
    const row = await requestItem(user, kind, foreignId)
    reply.code(201)
    return present(row)
  })

  // --- Alle Singles, EPs oder Alben eines Künstlers -------------------------------

  /** Gerade die Musik mancher Länder gibt es fast nur als Singles. Einzeln wäre das mühsam. */
  interface Bulk { done: number; total: number; added: number; unknown: number; error: string | null; running: boolean }
  const bulks = new Map<string, Bulk>()
  const bulkKey = (user: User, artist: string, kind: string) => `${user.username}|${artist}|${kind}`
  const BULK_KINDS = ['album', 'ep', 'single'] as const
  app.get<{ Params: { id: string } }>('/api/discover/artist/:id/request', async (req) => {
    const user = await requireUser(req)
    needLidarr()
    return Object.fromEntries(BULK_KINDS.map((k) => [k, bulks.get(bulkKey(user, req.params.id, k)) ?? null]))
  })
  app.post<{ Params: { id: string }; Body: { kind?: unknown } }>('/api/discover/artist/:id/request', async (req, reply) => {
    const user = await requireUser(req)
    needLidarr()
    const kind = BULK_KINDS.find((k) => k === req.body?.kind)
    if (!kind) throw new HttpError(400, 'Ungültige Anfrage')
    const artist = await everything(req.params.id)
    const groups = artist.groups.filter((g) => g.kind === kind)
    const marks = await mark(req, artist.name, artist.id, groups)
    const todo = groups.filter((_, i) => !marks[i]!.libraryId && !marks[i]!.inLidarr && !marks[i]!.requested)
    const id = bulkKey(user, req.params.id, kind)
    if (bulks.get(id)?.running) throw new HttpError(409, 'Die Anfragen laufen schon')
    if (!todo.length) throw new HttpError(400, 'Es ist nichts mehr anzufragen')
    const state: Bulk = { done: 0, total: todo.length, added: 0, unknown: 0, error: null, running: true }
    if (bulks.size > 200) bulks.clear()
    bulks.set(id, state)
    void (async () => {
      let failures = 0
      for (const g of todo) {
        if (closing || !lidarr) break
        try {
          const number = deezerId(g.id)
          const foreignId = number ? await loadable(number) : g.id
          if (!foreignId) state.unknown++
          else if (!store.byForeignId(foreignId)) {
            const row = await requestItem(user, 'album', foreignId)
            if (row.decision === 'failed') state.error = row.error
            else state.added++
          }
          failures = 0
        } catch (err) {
          state.error = (err as Error).message
          // Die eigene Obergrenze ist erreicht, mehr geht jetzt nicht.
          if (err instanceof HttpError && err.statusCode === 429) break
          if (!(err instanceof HttpError) && ++failures >= 3) break
        }
        state.done++
      }
    })().catch(() => {}).finally(() => { state.running = false })
    return reply.code(202).send({ count: todo.length })
  })

  // --- Playlists von anderen Diensten ---------------------------------------

  /** Läuft gerade eine Sammelanfrage? Playlist-ID → Fortschritt */
  const asking = new Map<string, { done: number; total: number; error: string | null; running: boolean }>()
  const presentTransfer = (user: User, id: string) => {
    const t = needLibrary().transfers.get(user.username, id)
    return { ...t, plugin: store.setting('lidarrDeezer') === '1', asking: asking.get(id) ?? null, albums: t.albums.map((a) => ({ ...a, requested: store.byForeignId(a.id)?.decision ?? null })) }
  }
  app.post<{ Body: { name?: unknown; text?: unknown; auto?: unknown } }>('/api/transfers', { bodyLimit: 20_000_000 }, async (req, reply) => {
    const { username } = await requireUser(req)
    const { name, text, auto } = req.body ?? {}
    if (typeof text !== 'string') throw new HttpError(400, 'Es fehlt eine Datei oder eine Liste')
    const lists = parsePlaylists(text, (typeof name === 'string' && name.trim()) || 'Übertragene Playlist')
    reply.code(201)
    const ids = needLibrary().transfers.create(username, lists)
    if (auto === true && lidarr) for (const id of ids) needLibrary().transfers.setAuto(username, id, true)
    return { ids }
  })
  app.get('/api/transfers', async (req) => ({ items: needLibrary().transfers.list((await requireUser(req)).username) }))
  app.get<{ Params: { id: string } }>('/api/transfers/:id', async (req) => presentTransfer(await requireUser(req), req.params.id))

  /** Fragt die fehlenden Alben einer übertragenen Playlist an, eins nach dem anderen und im Hintergrund. */
  app.post<{ Params: { id: string }; Body: { albums?: unknown } }>('/api/transfers/:id/request', async (req, reply) => {
    const user = await requireUser(req)
    needLidarr()
    const { id } = req.params
    const chosen = new Set(Array.isArray(req.body?.albums) ? req.body.albums : [])
    let todo = needLibrary().transfers.get(user.username, id).albums.map((a) => a.id).filter((a) => chosen.has(a) && !store.byForeignId(a))
    if (asking.get(id)?.running) throw new HttpError(409, 'Die Anfragen laufen schon')
    if (!user.isAdmin) todo = todo.slice(0, Math.max(0, cfg.maxOpenRequests - store.countPending(user.username)))
    if (!todo.length) throw new HttpError(user.isAdmin ? 400 : 429, user.isAdmin ? 'Es ist nichts mehr anzufragen' : 'Du hast schon zu viele offene Anfragen')
    askAlbums(user, id, todo)
    return reply.code(202).send({ count: todo.length })
  })
  /** Noch einmal nach allem suchen, was bisher nirgends zu finden war */
  app.post<{ Params: { id: string } }>('/api/transfers/:id/search', async (req) => {
    const user = await requireUser(req)
    needLidarr()
    needLibrary().transfers.again(user.username, req.params.id)
    return { ok: true }
  })
  /** Fehlende Alben von allein anfragen, auch solche, die erst später gefunden werden */
  app.put<{ Params: { id: string }; Body: { on?: unknown } }>('/api/transfers/:id/auto', async (req) => {
    const user = await requireUser(req)
    needLidarr()
    if (typeof req.body?.on !== 'boolean') throw new HttpError(400, 'Ungültige Angabe')
    needLibrary().transfers.setAuto(user.username, req.params.id, req.body.on)
    refused.clear()
    autoAsk()
    return { ok: true }
  })

  const askAlbums = (user: User, id: string, todo: string[]) => {
    const state = { done: 0, total: todo.length, error: null as string | null, running: true }
    asking.set(id, state)
    void (async () => {
      let failures = 0
      for (const album of todo) {
        if (closing || !lidarr) break
        try {
          await requestItem(user, 'album', album)
          failures = 0
        } catch (err) {
          state.error = (err as Error).message
          refused.set(album, Date.now())
          if (!(err instanceof HttpError) && ++failures >= 3) break
        }
        state.done++
      }
    })().catch(() => {}).finally(() => { state.running = false })
  }
  /** Was von allein nicht ging, kommt erst nach ein paar Stunden wieder dran. */
  const refused = new Map<string, number>()
  function autoAsk() {
    if (!lidarr || !library || closing) return
    for (const { id, owner } of library.transfers.autos()) {
      const user = library.users.list().find((u) => u.username === owner)
      if (!user || asking.get(id)?.running) continue
      const room = user.isAdmin ? Infinity : cfg.maxOpenRequests - store.countPending(owner)
      const todo = library.transfers.get(owner, id).albums.map((a) => a.id)
        .filter((a) => !store.byForeignId(a) && Date.now() - (refused.get(a) ?? 0) > 6 * 3_600_000).slice(0, Math.max(0, room))
      if (todo.length) askAlbums(user, id, todo)
    }
  }

  const findRow = (id: string) => {
    const row = store.get(Number(id))
    if (!row) throw new HttpError(404, 'Anfrage nicht gefunden')
    return row
  }

  app.post<{ Params: { id: string } }>('/api/requests/:id/approve', async (req) => {
    await requireAdmin(req)
    const row = findRow(req.params.id)
    if (row.decision === 'approved') throw new HttpError(409, 'Ist schon freigegeben')
    return present(await forward(row))
  })

  app.post<{ Params: { id: string } }>('/api/requests/:id/decline', async (req) => {
    await requireAdmin(req)
    const row = findRow(req.params.id)
    if (row.decision === 'approved') throw new HttpError(409, 'Ist schon an Lidarr gegangen')
    return present(store.decide(row.id, 'declined'))
  })

  // Löscht nur den Eintrag hier. In Lidarr bleibt alles, wie es ist.
  app.delete<{ Params: { id: string } }>('/api/requests/:id', async (req) => {
    const user = await requireUser(req)
    const row = findRow(req.params.id)
    const own = row.username === user.username && row.decision === 'pending'
    if (!user.isAdmin && !own) throw new HttpError(403, 'Das geht nur bei eigenen offenen Anfragen')
    store.remove(row.id)
    return { ok: true }
  })

  // --- Oberfläche ----------------------------------------------------------

  const hasWeb = existsSync(webDir)
  if (hasWeb) await app.register(fastifyStatic, { root: webDir })
  app.setNotFoundHandler((req, reply) => {
    if (!hasWeb || req.method !== 'GET' || req.url.startsWith('/api/') || req.url.startsWith('/assets/'))
      return reply.code(404).send({ error: 'Nicht gefunden' })
    return reply.sendFile('index.html')
  })

  return app
}
