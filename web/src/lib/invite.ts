import { activeServer, isApp } from './server'

/** Einladung, wie sie im Link steckt. Das Token steht hinter `#`, so landet es in keinem Protokoll unterwegs. */
export interface Invitation { server: string; token: string }
const KEY = 'sonocrate.einladung'
const TOKEN = /^[\w-]{20,100}$/
const PACKAGE = 'io.github.marioundmb.sonocrate'

/** Unter welcher Adresse Eingeladene den Server erreichen. Im Heimnetz geöffnet ist das nur die lokale. */
export const ownAddress = () => (isApp ? (activeServer()?.url ?? '') : location.origin)
export const inviteLink = (token: string) => `${ownAddress()}/einladung#${token}`

/** Öffnet die App. Fehlt sie, landet der Browser wieder auf der Seite und bietet sie an. */
export const appLink = ({ server, token }: Invitation) =>
  `intent://einladung?server=${encodeURIComponent(server)}&token=${token}#Intent;scheme=sonocrate;package=${PACKAGE};S.browser_fallback_url=${encodeURIComponent(`${server}/einladung?app=fehlt#${token}`)};end`

/** Liest einen Link, mit dem Android die App öffnet. Alles andere wird übergangen. */
export function parseAppLink(text: string): Invitation | null {
  try {
    const url = new URL(text)
    const server = new URL(url.searchParams.get('server') ?? '')
    const token = url.searchParams.get('token') ?? ''
    if (url.protocol !== 'sonocrate:' || !/^https?:$/.test(server.protocol) || !TOKEN.test(token)) return null
    return { server: server.origin, token }
  } catch { return null }
}

/** Die offene Einladung: in der App aus dem Link, im Browser aus der Adresse der Seite. */
export function pendingInvite(): Invitation | null {
  if (!isApp) {
    const token = location.hash.slice(1)
    return location.pathname === '/einladung' ? { server: location.origin, token: TOKEN.test(token) ? token : '' } : null
  }
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') } catch { return null }
}
export function receive(text: string): void {
  const invite = parseAppLink(text)
  try {
    // Android reicht den letzten Link beim Öffnen manchmal noch einmal herein.
    if (!invite || localStorage.getItem(`${KEY}.fertig`) === invite.token) return
    sessionStorage.setItem(KEY, JSON.stringify(invite))
  } catch { return }
  location.replace('/')
}
export function closeInvite(used?: string): void {
  try {
    sessionStorage.removeItem(KEY)
    if (used) localStorage.setItem(`${KEY}.fertig`, used)
  } catch { /* nicht schlimm */ }
}
