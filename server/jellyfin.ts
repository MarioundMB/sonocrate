import { imageType } from './library/images.ts'

/** `status` 401 heißt: Jellyfin kennt das Token nicht mehr. */
export class JellyfinError extends Error {
  constructor(message: string, public status = 502) { super(message) }
}
export interface JellyfinUser { id: string; name: string; /** Ändert sich mit jedem neuen Profilbild. `null`: keins */ tag: string | null }
export interface JellyfinLogin { token: string; user: JellyfinUser }

const MAX_IMAGE = 20_000_000
const user = (u: any): JellyfinUser => {
  if (typeof u?.Id !== 'string' || typeof u.Name !== 'string') throw new JellyfinError('Jellyfin antwortet anders als erwartet')
  return { id: u.Id, name: u.Name, tag: u.PrimaryImageTag || null }
}

/** Die paar Aufrufe an Jellyfin, die ein Nutzer für sein eigenes Konto braucht. Einen Admin-Schlüssel braucht es nie. */
export class Jellyfin {
  /** `device` muss je Nutzer verschieden sein, sonst meldet Jellyfin den vorigen ab. */
  constructor(readonly url: string, private device = 'sonocrate') {}

  private async send(method: string, path: string, { token, body, type }: { token?: string; body?: unknown; type?: string } = {}): Promise<Response> {
    const auth = `MediaBrowser Client="Sonocrate", Device="Sonocrate", DeviceId="${this.device}", Version="1.0"${token ? `, Token="${token}"` : ''}`
    let res: Response
    try {
      res = await fetch(this.url + path, {
        method, redirect: 'manual', signal: AbortSignal.timeout(15_000),
        headers: { Authorization: auth, Accept: '*/*', ...(body !== undefined && { 'Content-Type': type ?? 'application/json' }) },
        body: body === undefined ? undefined : type ? (body as string) : JSON.stringify(body),
      })
    } catch {
      throw new JellyfinError('Jellyfin ist nicht zu erreichen')
    }
    // Einer Weiterleitung folgen hieße, Anmeldedaten an eine Adresse zu schicken, die niemand eingetragen hat.
    if (res.status >= 300 && res.status < 400) throw new JellyfinError('Jellyfin leitet auf eine andere Adresse weiter. Trag gleich die richtige ein, oft fehlt nur https.')
    return res
  }
  private async json(method: string, path: string, options: { token?: string; body?: unknown } = {}): Promise<any> {
    const res = await this.send(method, path, options)
    if (res.status === 401) throw new JellyfinError('Jellyfin lehnt diese Anmeldung ab', 401)
    if (!res.ok) throw new JellyfinError(`Jellyfin meldet Fehler ${res.status}`)
    return res.json().catch(() => { throw new JellyfinError('Unter dieser Adresse antwortet kein Jellyfin') })
  }

  async info(): Promise<{ name: string; version: string }> {
    const i = await this.json('GET', '/System/Info/Public')
    if (typeof i?.Version !== 'string' || !/jellyfin/i.test(String(i.ProductName ?? ''))) throw new JellyfinError('Unter dieser Adresse antwortet kein Jellyfin')
    return { name: String(i.ServerName ?? 'Jellyfin'), version: i.Version }
  }
  private signedIn(r: any): JellyfinLogin {
    if (typeof r?.AccessToken !== 'string') throw new JellyfinError('Jellyfin antwortet anders als erwartet')
    return { token: r.AccessToken, user: user(r.User) }
  }
  login = async (username: string, password: string) => this.signedIn(await this.json('POST', '/Users/AuthenticateByName', { body: { Username: username, Pw: password } }))

  /** Quick Connect: Der Nutzer tippt den Code in Jellyfin ein, ein Passwort sieht Sonocrate nie. */
  async quickStart(): Promise<{ code: string; secret: string }> {
    const r = await this.json('POST', '/QuickConnect/Initiate').catch((err) => {
      throw err instanceof JellyfinError && err.status === 401 ? new JellyfinError('Quick Connect ist in Jellyfin ausgeschaltet. Nimm stattdessen Name und Passwort.', 409) : err
    })
    if (typeof r?.Code !== 'string' || typeof r.Secret !== 'string') throw new JellyfinError('Jellyfin antwortet anders als erwartet')
    return { code: r.Code, secret: r.Secret }
  }
  /** `null`, solange der Code noch nicht bestätigt ist */
  async quickFinish(secret: string): Promise<JellyfinLogin | null> {
    const res = await this.send('GET', `/QuickConnect/Connect?secret=${encodeURIComponent(secret)}`)
    if (res.status === 404) throw new JellyfinError('Der Code ist abgelaufen. Hol dir einen neuen.', 410)
    if (!res.ok) throw new JellyfinError(`Jellyfin meldet Fehler ${res.status}`)
    if (!((await res.json().catch(() => null)) as any)?.Authenticated) return null
    return this.signedIn(await this.json('POST', '/Users/AuthenticateWithQuickConnect', { body: { Secret: secret } }))
  }

  me = async (token: string) => user(await this.json('GET', '/Users/Me', { token }))
  logout = (token: string) => this.send('POST', '/Sessions/Logout', { token }).then(() => {}, () => {})

  /** Bis Jellyfin 10.8 lag das Bild unter einer anderen Adresse. */
  private async image(method: string, id: string, token: string, body?: string): Promise<Response> {
    const more = { token, ...(body !== undefined && { body, type: 'image/jpeg' }) }
    const res = await this.send(method, `/UserImage?userId=${id}`, more)
    return res.status === 404 || res.status === 405 ? this.send(method, `/Users/${id}/Images/Primary`, more) : res
  }
  async picture(id: string, token: string): Promise<Buffer | null> {
    const res = await this.image('GET', id, token)
    if (res.status === 404) return null
    if (!res.ok) throw new JellyfinError(`Jellyfin meldet Fehler ${res.status}`)
    if (Number(res.headers.get('content-length')) > MAX_IMAGE) throw new JellyfinError('Das Bild in Jellyfin ist zu groß')
    const image = Buffer.from(await res.arrayBuffer())
    if (image.length > MAX_IMAGE || !imageType(image)) throw new JellyfinError('Das Bild in Jellyfin lässt sich nicht lesen')
    return image
  }
  /** `null` entfernt das Bild. Jellyfin will es als base64. */
  async setPicture(id: string, token: string, jpeg: Uint8Array | null): Promise<void> {
    const res = await this.image(jpeg ? 'POST' : 'DELETE', id, token, jpeg ? Buffer.from(jpeg).toString('base64') : undefined)
    if (res.status === 401) throw new JellyfinError('Jellyfin lehnt diese Anmeldung ab', 401)
    if (res.status === 403) throw new JellyfinError('Jellyfin erlaubt dir nicht, dein Profilbild zu ändern', 403)
    if (!res.ok) throw new JellyfinError(`Jellyfin meldet Fehler ${res.status}`)
  }
}
