import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { decrypt, encrypt } from './session.ts'
import type { Store } from './store.ts'

/**
 * Der kurze Weg im Heimnetz. Die Handy-App bekommt die lokale Adresse und einen öffentlichen Schlüssel.
 * Bevor sie dorthin wechselt, muss sich der Server mit einer Unterschrift ausweisen. Sonst ginge die
 * Anmeldung in einem fremden WLAN an irgendein Gerät, das zufällig dieselbe Adresse hat.
 */
interface Saved { address: string | null; byHand: boolean }

const PRIVATE_IP = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/
const isPrivate = (ip = '') => {
  const plain = ip.replace(/^::ffff:/, '')
  return PRIVATE_IP.test(plain) || plain === '::1' || /^f[cde]/i.test(plain)
}
/** Spuren von Cloudflare und anderen Proxys davor */
const VIA = ['x-forwarded-for', 'x-real-ip', 'forwarded', 'cf-connecting-ip', 'cf-ray', 'via']
export const isDirect = (req: IncomingMessage) => isPrivate(req.socket.remoteAddress) && !VIA.some((h) => req.headers[h])

export class LocalRoute {
  private key: KeyObject
  readonly publicKey: string

  constructor(private store: Store, secret: Buffer) {
    let pem = decrypt(store.setting('localKey'), secret)
    if (!pem) {
      pem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
      store.setSetting('localKey', encrypt(pem, secret))
    }
    this.key = createPrivateKey(pem)
    this.publicKey = createPublicKey(this.key).export({ type: 'spki', format: 'der' }).toString('base64')
  }

  saved = (): Saved => ({ address: null, byHand: false, ...JSON.parse(this.store.setting('local') ?? '{}') })

  /** Öffnet ein Admin Sonocrate direkt im Heimnetz, steht in seiner Anfrage genau die Adresse, die wir brauchen. */
  learn(req: IncomingMessage) {
    const host = req.headers.host ?? ''
    const saved = this.saved()
    if (saved.byHand || !isDirect(req) || !/^\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(host) || !isPrivate(host) || host.startsWith('127.')) return
    if (saved.address !== `http://${host}`) this.store.setSetting('local', JSON.stringify({ address: `http://${host}`, byHand: false }))
  }
  /** Leer heißt: kein kurzer Weg, und auch keinen von selbst suchen. */
  set(input: string): string | null {
    const text = input.trim()
    let address: string | null = null
    if (text) {
      const url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`)
      if (url.username || url.password) throw new TypeError('Zugangsdaten')
      address = url.origin
    }
    this.store.setSetting('local', JSON.stringify({ address, byHand: true }))
    return address
  }

  proof = (nonce: string) => sign('sha256', Buffer.from(`sonocrate-local:${nonce}`), { key: this.key, dsaEncoding: 'ieee-p1363' }).toString('base64')
}
