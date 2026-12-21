import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Inhalt des verschlüsselten Cookies. Bei Navidrome Salt und Token, bei der eigenen Bibliothek nur ein Token. */
export interface Session {
  username: string
  salt: string
  token: string
  issuedAt: number
  /**
   * Ohne Angabe ein Browser-Cookie. `app` steht im Authorization-Kopf der Handy-App.
   * `media` steckt in Bild- und Audioadressen und öffnet nur Cover und Songs.
   */
  scope?: 'app' | 'media'
}

export const COOKIE = 'sonocrate'
export const MAX_AGE_S = 60 * 60 * 24 * 30
const APP_AGE_S = 60 * 60 * 24 * 365

/** Der Schlüssel entsteht beim ersten Start und bleibt im Datenordner. */
export function loadKey(dataDir: string): Buffer {
  mkdirSync(dataDir, { recursive: true })
  const file = join(dataDir, 'session.key')
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 })
  return Buffer.from(readFileSync(file, 'utf8').trim(), 'hex')
}

export const seal = (session: Session, key: Buffer) => encrypt(JSON.stringify(session), key)

export function encrypt(text: string, key: Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
}

export function open(value: string | undefined, key: Buffer): Session | null {
  const text = decrypt(value, key)
  if (!text) return null
  const session = JSON.parse(text) as Session
  return Date.now() - session.issuedAt < (session.scope ? APP_AGE_S : MAX_AGE_S) * 1000 ? session : null
}

export function decrypt(value: string | null | undefined, key: Buffer): string | null {
  if (!value) return null
  try {
    const raw = Buffer.from(value, 'base64url')
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 })
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}
