import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { Readable } from 'node:stream'
import cookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import type { Config } from './config.ts'
import { isMbid, Lidarr, LidarrError, type LidarrState } from './lidarr.ts'
import { MEDIA, Navidrome, NavidromeError, READ, WRITE, type Params } from './navidrome.ts'
import { COOKIE, createSession, loadKey, MAX_AGE_S, open, seal, type Session } from './session.ts'
import { Store, type RequestRow } from './store.ts'

const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']

class HttpError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message)
  }
}

export async function buildApp(cfg: Config, webDir = resolve('dist/web')) {
  const app = Fastify({
    trustProxy: cfg.trustProxy,
    logger: process.env.NODE_ENV === 'test' ? false : { level: 'warn' },
  })
  const key = loadKey(cfg.dataDir)
  const store = new Store(cfg.dataDir)
  const navidrome = new Navidrome(cfg.navidromeUrl)
  const lidarr = cfg.lidarr ? new Lidarr(cfg.lidarr) : null

  await app.register(cookie)
  app.addHook('onClose', async () => store.close())

  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Referrer-Policy', 'no-referrer')
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' https: data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    )
  })

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof NavidromeError) {
      const status = err.code === 40 || err.code === 41 ? 401 : err.code === 50 ? 403 : err.code === 70 ? 404 : 502
      return reply.code(status).send({ error: err.message })
    }
    if (err instanceof LidarrError) return reply.code(502).send({ error: err.message })
    const status = err.statusCode ?? 500
    if (status >= 500) app.log.error(err)
    return reply.code(status).send({ error: status >= 500 ? 'Interner Fehler' : err.message })
  })

  // --- Anmeldung -----------------------------------------------------------

  const failures = new Map<string, { count: number; until: number }>()
  const LOCK_MS = 5 * 60_000

  const requireSession = (req: FastifyRequest): Session => {
    const session = open(req.cookies[COOKIE], key)
    if (!session) throw new HttpError(401, 'Nicht angemeldet')
    return session
  }

  // Rolle kurz zwischenspeichern. Gelöschte Nutzer fliegen so nach spätestens einer Minute raus.
  const roles = new Map<string, { at: number; user: Promise<{ username: string; isAdmin: boolean }> }>()
  const requireUser = (req: FastifyRequest) => {
    const session = requireSession(req)
    const cached = roles.get(session.token)
    if (cached && Date.now() - cached.at < 60_000) return cached.user
    if (roles.size > 500) roles.clear()
    const user = navidrome.whoami(session)
    roles.set(session.token, { at: Date.now(), user })
    user.catch(() => roles.delete(session.token))
    return user
  }
  const requireAdmin = async (req: FastifyRequest) => {
    const user = await requireUser(req)
    if (!user.isAdmin) throw new HttpError(403, 'Nur für Admins')
    return user
  }

  app.post<{ Body: { username?: unknown; password?: unknown } }>('/api/login', async (req, reply) => {
    const { username, password } = req.body ?? {}
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password)
      throw new HttpError(400, 'Benutzername und Passwort angeben')

    const now = Date.now()
    if (failures.size > 5000) for (const [k, v] of failures) if (v.until < now) failures.delete(k)
    const entry = failures.get(req.ip)
    if (entry && entry.until > now && entry.count >= 8)
      throw new HttpError(429, 'Zu viele Versuche. Bitte in ein paar Minuten noch einmal.')

    const session = createSession(username.trim(), password)
    let user
    try {
      user = await navidrome.whoami(session)
    } catch (err) {
      if (err instanceof NavidromeError && err.code === 40) {
        failures.set(req.ip, { count: (entry && entry.until > now ? entry.count : 0) + 1, until: now + LOCK_MS })
        throw new HttpError(401, 'Benutzername oder Passwort stimmt nicht')
      }
      throw err
    }
    failures.delete(req.ip)
    reply.setCookie(COOKIE, seal(session, key), {
      path: '/', httpOnly: true, sameSite: 'lax', secure: cfg.cookieSecure, maxAge: MAX_AGE_S,
    })
    return { ...user, lidarr: !!lidarr }
  })

  app.post('/api/logout', async (_req, reply) => {
    reply.clearCookie(COOKIE, { path: '/' })
    return { ok: true }
  })

  app.get('/api/me', async (req) => ({ ...(await requireUser(req)), lidarr: !!lidarr }))
  app.get('/api/health', async () => ({ ok: true }))

  // --- Navidrome -----------------------------------------------------------

  const media = async (req: FastifyRequest, reply: FastifyReply, method: string, params: Params) => {
    const abort = new AbortController()
    reply.raw.on('close', () => abort.abort())
    const headers: Record<string, string> = {}
    if (req.headers.range) headers.range = req.headers.range
    let res: Response
    try {
      res = await fetch(navidrome.url(method, requireSession(req), params), { headers, signal: abort.signal })
    } catch (err) {
      if (err instanceof HttpError) throw err
      throw new NavidromeError('Navidrome ist nicht erreichbar', 0)
    }
    const type = res.headers.get('content-type') ?? ''
    // Subsonic meldet Fehler mit HTTP 200 und JSON statt Audiodaten.
    if (/^(application|text)\/(json|xml)/.test(type)) {
      await res.body?.cancel()
      throw new HttpError(404, 'Datei nicht gefunden')
    }
    reply.code(res.status)
    for (const h of PASS_HEADERS) {
      const v = res.headers.get(h)
      if (v) reply.header(h, v)
    }
    if (method === 'getCoverArt' && res.ok) reply.header('Cache-Control', 'private, max-age=604800')
    return res.body ? reply.send(Readable.fromWeb(res.body as any)) : reply.send()
  }

  app.get<{ Params: { method: string }; Querystring: Params }>('/api/rest/:method', async (req, reply) => {
    const { method } = req.params
    if (MEDIA.has(method)) return media(req, reply, method, req.query)
    if (!READ.has(method)) throw new HttpError(404, 'Unbekannter Aufruf')
    return navidrome.call(method, requireSession(req), req.query)
  })

  app.post<{ Params: { method: string }; Body: Params }>('/api/rest/:method', async (req) => {
    if (!WRITE.has(req.params.method)) throw new HttpError(404, 'Unbekannter Aufruf')
    return navidrome.call(req.params.method, requireSession(req), req.body ?? {})
  })

  // --- Anfragen an Lidarr --------------------------------------------------

  const needLidarr = () => {
    if (!lidarr) throw new HttpError(404, 'Lidarr ist nicht eingerichtet')
    return lidarr
  }

  const forward = async (row: RequestRow) => {
    try {
      await needLidarr().add(row.kind, row.foreignId)
      return store.decide(row.id, 'approved')
    } catch (err) {
      if (!(err instanceof LidarrError)) throw err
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

  app.post<{ Body: { kind?: unknown; foreignId?: unknown } }>('/api/requests', async (req, reply) => {
    const user = await requireUser(req)
    const client = needLidarr()
    const { kind, foreignId } = req.body ?? {}
    if ((kind !== 'album' && kind !== 'artist') || !isMbid(foreignId)) throw new HttpError(400, 'Ungültige Anfrage')
    if (store.byForeignId(foreignId)) throw new HttpError(409, 'Wurde schon angefragt')
    if (!user.isAdmin && store.countPending(user.username) >= cfg.maxOpenRequests)
      throw new HttpError(429, 'Du hast schon zu viele offene Anfragen')

    const item = await client.describe(kind, foreignId)
    // describe() dauert. In der Zwischenzeit kann ein zweiter Klick angekommen sein.
    if (store.byForeignId(foreignId)) throw new HttpError(409, 'Wurde schon angefragt')
    const row = store.add(item, user.username)
    reply.code(201)
    return present(user.isAdmin || cfg.autoApprove ? await forward(row) : row)
  })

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
