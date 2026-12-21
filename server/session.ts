import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Zugangsdaten im Subsonic-Verfahren. Das Passwort selbst wird nirgends gespeichert. */
export interface Session {
  username: string
  salt: string
  token: string
  issuedAt: number
}

export const COOKIE = 'plattenkiste'
export const MAX_AGE_S = 60 * 60 * 24 * 30

/** Der Schlüssel entsteht beim ersten Start und bleibt im Datenordner. */
export function loadKey(dataDir: string): Buffer {
  mkdirSync(dataDir, { recursive: true })
  const file = join(dataDir, 'session.key')
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 })
  return Buffer.from(readFileSync(file, 'utf8').trim(), 'hex')
}

export function createSession(username: string, password: string): Session {
  const salt = randomBytes(12).toString('hex')
  const token = createHash('md5').update(password + salt).digest('hex')
  return { username, salt, token, issuedAt: Date.now() }
}

export function seal(session: Session, key: Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(JSON.stringify(session), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
}

export function open(value: string | undefined, key: Buffer): Session | null {
  if (!value) return null
  try {
    const raw = Buffer.from(value, 'base64url')
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 })
    decipher.setAuthTag(raw.subarray(12, 28))
    const text = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
    const session = JSON.parse(text) as Session
    return Date.now() - session.issuedAt < MAX_AGE_S * 1000 ? session : null
  } catch {
    return null
  }
}
