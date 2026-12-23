import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'

/** Nachbau der benutzten Jellyfin-Aufrufe, nach dem Quellcode von 10.11. Bilder nimmt es wie das echte nur als base64. */
export interface JellyfinMockUser { Id: string; Name: string; password: string; image: Buffer | null; tag: string | null; mayEdit: boolean }
export const jellyfinUsers: JellyfinMockUser[] = [
  { Id: 'a'.repeat(32), Name: 'Lukas TV', password: 'filmabend', image: null, tag: null, mayEdit: true },
  { Id: 'b'.repeat(32), Name: 'Kind', password: 'filmabend', image: null, tag: null, mayEdit: false },
]
export const jellyfinState = { quick: true, down: false, tokens: new Map<string, string>(), codes: new Map<string, { code: string; user: string | null }>() }
/** Wie in der Oberfläche von Jellyfin: Code eintippen */
export const approve = (code: string, user: JellyfinMockUser) => { for (const c of jellyfinState.codes.values()) if (c.code === code) c.user = user.Id }
export const setImage = (u: JellyfinMockUser, image: Buffer | null) => { u.image = image; u.tag = image ? randomUUID().replaceAll('-', '') : null }

const read = async (req: IncomingMessage) => { const parts: Buffer[] = []; for await (const p of req) parts.push(p as Buffer); return Buffer.concat(parts) }

export function startJellyfin(port: number): Promise<Server> {
  const server = createServer(async (req, res) => {
    if (jellyfinState.down) return void res.destroy()
    const url = new URL(req.url!, 'http://x')
    const body = await read(req)
    const send = (status: number, data?: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(data === undefined ? '' : JSON.stringify(data)) }
    const auth = req.headers.authorization ?? ''
    const user = jellyfinUsers.find((u) => u.Id === jellyfinState.tokens.get(/Token="([^"]+)"/.exec(auth)?.[1] ?? ''))
    const dto = (u: JellyfinMockUser) => ({ Id: u.Id, Name: u.Name, ...(u.tag && { PrimaryImageTag: u.tag }) })
    const enter = (u: JellyfinMockUser) => { const AccessToken = randomUUID().replaceAll('-', ''); jellyfinState.tokens.set(AccessToken, u.Id); send(200, { User: dto(u), AccessToken }) }
    const at = `${req.method} ${url.pathname}`
    if (at === 'GET /System/Info/Public') return send(200, { ServerName: 'Wohnzimmer', Version: '10.11.0', ProductName: 'Jellyfin Server' })
    if (!/^MediaBrowser .*DeviceId="[^"]+"/.test(auth)) return send(400)
    if (at === 'POST /Users/AuthenticateByName') {
      const { Username, Pw } = JSON.parse(body.toString())
      const u = jellyfinUsers.find((x) => x.Name.toLowerCase() === String(Username).toLowerCase() && x.password === Pw)
      return u ? enter(u) : send(401)
    }
    if (url.pathname.startsWith('/QuickConnect') && !jellyfinState.quick) return send(401)
    if (at === 'POST /QuickConnect/Initiate') {
      const Secret = randomUUID()
      const Code = String(100_000 + jellyfinState.codes.size)
      jellyfinState.codes.set(Secret, { code: Code, user: null })
      return send(200, { Secret, Code, Authenticated: false })
    }
    const quick = jellyfinState.codes.get(url.searchParams.get('secret') ?? '')
    if (at === 'GET /QuickConnect/Connect') return quick ? send(200, { Code: quick.code, Authenticated: !!quick.user }) : send(404)
    if (at === 'POST /Users/AuthenticateWithQuickConnect') {
      const u = jellyfinUsers.find((x) => x.Id === jellyfinState.codes.get(JSON.parse(body.toString()).Secret)?.user)
      return u ? enter(u) : send(401)
    }
    const shown = jellyfinUsers.find((u) => u.Id === url.searchParams.get('userId'))
    if (at === 'GET /UserImage') {
      if (!shown?.image) return send(404)
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': shown.image.length })
      return void res.end(shown.image)
    }
    if (!user) return send(401)
    if (at === 'GET /Users/Me') return send(200, dto(user))
    if (at === 'POST /Sessions/Logout') { jellyfinState.tokens.delete(/Token="([^"]+)"/.exec(auth)![1]!); return send(204) }
    if (url.pathname === '/UserImage' && (req.method === 'POST' || req.method === 'DELETE')) {
      if (!shown || shown !== user || !user.mayEdit) return send(403)
      if (req.method === 'DELETE') { setImage(user, null); return send(204) }
      if (!/^image\//.test(req.headers['content-type'] ?? '')) return send(400)
      setImage(user, Buffer.from(body.toString('latin1'), 'base64'))
      return send(204)
    }
    send(404)
  })
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)))
}
