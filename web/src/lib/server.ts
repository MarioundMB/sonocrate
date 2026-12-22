import { tr } from './i18n'
/** Mit welchem Server die Oberfläche spricht. Im Browser immer der eigene, in der Handy-App frei wählbar. */
export const isApp = import.meta.env.VITE_APP === '1'

export interface SavedServer {
  url: string
  /** Adresse im Heimnetz und der Schlüssel, mit dem sich der Server dort ausweist */
  local?: string | null; key?: string
  username?: string; token?: string; mediaToken?: string }
interface Saved { active: string | null; servers: SavedServer[] }
const STORAGE = 'sonocrate.servers'

function load(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE) ?? 'null')
    if (Array.isArray(raw?.servers)) return raw
  } catch { /* unlesbar, dann von vorn */ }
  return { active: null, servers: [] }
}
const saved: Saved = isApp ? load() : { active: null, servers: [] }
const save = () => { try { localStorage.setItem(STORAGE, JSON.stringify(saved)) } catch { /* Speicher gesperrt */ } }

export const servers = () => saved.servers
export const activeServer = () => saved.servers.find((s) => s.url === saved.active)
export const hostOf = (url: string) => url.replace(/^https?:\/\//, '')

/** Neu laden statt umbauen: So bleibt vom vorigen Server garantiert nichts im Speicher. */
const restart = () => location.replace('/')

export function connect(url: string) {
  if (!saved.servers.some((s) => s.url === url)) saved.servers.push({ url })
  saved.active = url
  save()
  restart()
}
/** Übernimmt eine frische Anmeldung an einem anderen Server und wechselt dorthin. */
export function adopt(url: string, login: { username: string; token?: string; mediaToken?: string }) {
  if (!saved.servers.some((s) => s.url === url)) saved.servers.push({ url })
  saved.active = url
  rememberLogin(login)
  restart()
}
export function disconnect() {
  saved.active = null
  save()
  restart()
}
export function forget(url: string) {
  saved.servers = saved.servers.filter((s) => s.url !== url)
  save()
  try { for (const end of ['', ':stelle']) localStorage.removeItem(`sonocrate.player:${url}${end}`) } catch { /* Speicher gesperrt */ }
}
export function rememberLogin(login: { username: string; token?: string; mediaToken?: string } | null) {
  const s = activeServer()
  if (!s) return
  s.token = login?.token
  s.mediaToken = login?.mediaToken
  if (login) s.username = login.username
  save()
}

// --- Kurzer Weg im Heimnetz ---------------------------------------------------

/** Über welche Adresse es gerade geht. Der Server bleibt derselbe, `url` ist weiter sein Name in allen Speichern. */
let base = activeServer()?.url ?? ''
export const isDirectRoute = () => !!activeServer()?.local && base === activeServer()!.local
const moved = new Set<(home: boolean) => void>()
/** Läuft nach jedem Wechsel zwischen Heimnetz und Internet. */
export const onRoute = (fn: (home: boolean) => void) => { moved.add(fn) }

export function rememberLocal(local: string | null, key: string) {
  const s = activeServer()
  if (!s || (s.local === local && s.key === key)) return false
  s.local = local === s.url ? null : local
  s.key = key
  save()
  return true
}

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
/** Antwortet dort wirklich unser Server? Er muss eine frische Zufallszahl unterschreiben. Bis dahin geht nichts Geheimes hin. */
async function verify(address: string, key: string): Promise<boolean> {
  try {
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('')
    const res = await fetch(`${address}/api/local/proof?nonce=${nonce}`, { signal: AbortSignal.timeout(1500), cache: 'no-store', credentials: 'omit' })
    if (!res.ok) return false
    const { proof } = await res.json()
    const algorithm = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' }
    const known = await crypto.subtle.importKey('spki', bytes(key), algorithm, false, ['verify'])
    return await crypto.subtle.verify(algorithm, known, bytes(proof), new TextEncoder().encode(`sonocrate-local:${nonce}`))
  } catch {
    return false
  }
}
/** Sucht den besten Weg zum Server. */
export async function findRoute(): Promise<void> {
  const s = isApp ? activeServer() : undefined
  if (!s) return
  const next = s.local && s.key && (await verify(s.local, s.key)) ? s.local : s.url
  if (next === base) return
  base = next
  for (const fn of moved) fn(isDirectRoute())
}

/** Macht aus `/api/…` eine Adresse beim gewählten Server. */
export const apiUrl = (path: string) => (isApp ? base + path : path)
export const mediaUrl = (path: string) => {
  const token = isApp && activeServer()?.mediaToken
  return token ? `${apiUrl(path)}&auth=${encodeURIComponent(token)}` : apiUrl(path)
}
export const apiHeaders = (): Record<string, string> => {
  if (!isApp) return {}
  const token = activeServer()?.token
  return { 'X-Sonocrate-App': '1', ...(token && { Authorization: `Bearer ${token}` }) }
}

export const isLocal = (host: string) =>
  /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host) || /\.(local|lan|home|internal|box)$/.test(host) || !host.includes('.')

/**
 * Findet den Server zu dem, was jemand eintippt. Ohne http:// davor gilt zuerst HTTPS.
 * Unverschlüsselt probiert die App von sich aus nur im Heimnetz.
 */
export async function findServer(input: string): Promise<string> {
  const text = input.trim().replace(/\/+$/, '')
  if (!text) throw new Error(tr('Gib die Adresse deines Servers ein'))
  const candidates: string[] = []
  if (/^https?:\/\//i.test(text)) candidates.push(text)
  else {
    candidates.push(`https://${text}`)
    const host = text.split(/[:/]/)[0]!.toLowerCase()
    if (isLocal(host)) {
      candidates.push(`http://${text}`)
      if (text === text.split(/[:/]/)[0]) candidates.push(`http://${text}:4600`)
    }
  }
  const probe = async (url: string) => {
    const base = new URL(url)
    const res = await fetch(`${base.origin}/api/info`, { signal: AbortSignal.timeout(6000) })
    if ((await res.json())?.app !== 'sonocrate') throw new Error(tr('anderer Dienst'))
    return base.origin
  }
  const results = await Promise.allSettled(candidates.map(probe))
  const hit = results.find((r) => r.status === 'fulfilled')
  if (hit) return hit.value
  throw new Error(tr('Unter dieser Adresse antwortet kein Sonocrate-Server'))
}
