import { createHash, randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Session } from './session.ts'
import { SourceError, type Media, type Params, type Source, type User } from './source.ts'

const AUTH_KEYS = new Set(['u', 'p', 't', 's', 'v', 'c', 'f', 'apiKey', 'jwt'])
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']

export class Navidrome implements Source {
  readonly kind = 'navidrome'
  constructor(private base: string) {}

  /** Das Passwort wird nur zum Token verrechnet und nicht gespeichert. */
  async login(username: string, password: string) {
    const salt = randomBytes(12).toString('hex')
    const token = createHash('md5').update(password + salt).digest('hex')
    const session: Session = { username, salt, token, issuedAt: Date.now() }
    return { session, user: await this.whoami(session) }
  }

  private url(method: string, session: Session, params: Params = {}): string {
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

  async call<T extends object = Record<string, unknown>>(method: string, session: Session, params: Params = {}): Promise<T> {
    let res: Response
    try {
      res = await fetch(this.url(method, session, params), { signal: AbortSignal.timeout(20_000) })
    } catch {
      throw new SourceError('Navidrome ist nicht erreichbar', 0)
    }
    const json = (await res.json().catch(() => null)) as { 'subsonic-response'?: any } | null
    const body = json?.['subsonic-response']
    if (!body) throw new SourceError(`Unerwartete Antwort von Navidrome (HTTP ${res.status})`, 0)
    if (body.status !== 'ok') throw new SourceError(body.error?.message ?? 'Navidrome-Fehler', body.error?.code ?? 0)
    return body as T
  }

  /** Prüft die Anmeldung und liefert die Rolle. */
  async whoami(session: Session): Promise<User> {
    const { user } = await this.call<{ user: { username: string; adminRole: boolean } }>('getUser', session, {
      username: session.username,
    })
    return { username: user.username, isAdmin: !!user.adminRole }
  }

  async media(method: string, session: Session, params: Params, opts: { range?: string; signal: AbortSignal }): Promise<Media> {
    let res: Response
    try {
      res = await fetch(this.url(method, session, params), {
        headers: opts.range ? { range: opts.range } : {}, signal: opts.signal,
      })
    } catch {
      throw new SourceError('Navidrome ist nicht erreichbar', 0)
    }
    // Subsonic meldet Fehler mit HTTP 200 und JSON statt Audiodaten.
    if (/^(application|text)\/(json|xml)/.test(res.headers.get('content-type') ?? '')) {
      await res.body?.cancel()
      throw new SourceError('Datei nicht gefunden', 70)
    }
    const headers: Record<string, string> = {}
    for (const h of PASS_HEADERS) {
      const v = res.headers.get(h)
      if (v) headers[h] = v
    }
    return { status: res.status, headers, body: res.body ? Readable.fromWeb(res.body as any) : null }
  }
}
