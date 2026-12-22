import { existsSync } from 'node:fs'
import { rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { UserError } from './library/users.ts'

export const MAX_APP = 150_000_000
const NO_APP = 'Das ist nicht die Sonocrate-App. Nimm die APK oder die ZIP-Datei von GitHub.'

/** Dateien in einem ZIP, gelesen aus dem Verzeichnis am Ende. */
function entries(zip: Buffer) {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'))
  if (end < 0 || end + 22 > zip.length) return []
  const list: { name: string; method: number; packed: number; size: number; at: number }[] = []
  let p = zip.readUInt32LE(end + 16)
  for (let i = zip.readUInt16LE(end + 10); i > 0 && p + 46 <= zip.length && zip.readUInt32LE(p) === 0x02014b50; i--) {
    const name = zip.readUInt16LE(p + 28)
    list.push({ name: zip.toString('utf8', p + 46, p + 46 + name), method: zip.readUInt16LE(p + 10), packed: zip.readUInt32LE(p + 20), size: zip.readUInt32LE(p + 24), at: zip.readUInt32LE(p + 42) })
    p += 46 + name + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32)
  }
  return list
}
function unpack(zip: Buffer, e: ReturnType<typeof entries>[number]): Buffer {
  if (e.at + 30 > zip.length || e.size > MAX_APP) throw new UserError(NO_APP)
  const from = e.at + 30 + zip.readUInt16LE(e.at + 26) + zip.readUInt16LE(e.at + 28)
  const data = zip.subarray(from, from + e.packed)
  return e.method === 0 ? data : inflateRawSync(data, { maxOutputLength: MAX_APP })
}
/** Nimmt die APK selbst oder das ZIP, in das GitHub sie verpackt. */
export function findApk(file: Buffer): Buffer {
  try {
    let apk = file
    const inner = entries(file).find((e) => /\.apk$/i.test(e.name))
    if (inner) apk = unpack(file, inner)
    const list = entries(apk)
    const config = list.find((e) => e.name === 'assets/capacitor.config.json')
    if (list.some((e) => e.name === 'AndroidManifest.xml') && config && JSON.parse(unpack(apk, config).toString('utf8')).appId === 'io.github.marioundmb.sonocrate') return apk
  } catch { /* beschädigt, also dieselbe Meldung */ }
  throw new UserError(NO_APP)
}

/** Die Handy-App zum Herunterladen für Eingeladene. Ein Admin legt sie hier ab. */
export class AppFile {
  readonly path: string
  constructor(dataDir: string) { this.path = join(dataDir, 'Sonocrate.apk') }
  exists = () => existsSync(this.path)
  info = () => stat(this.path).then((s) => ({ size: s.size, at: s.mtimeMs }), () => null)
  async save(file: Buffer): Promise<void> {
    const apk = findApk(file)
    await writeFile(`${this.path}.neu`, apk)
    await rename(`${this.path}.neu`, this.path)
  }
  remove = () => rm(this.path, { force: true })
}
