import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

/** Bilder, die ein Admin ausgesucht oder Sonocrate berichtigt hat. Sie gehen vor allem anderen, die Dateien daneben bleiben unberührt. */
export class Chosen {
  private known = new Map<string, number>()
  onChange: () => void = () => {}

  constructor(private db: DatabaseSync, private dir: string) {
    for (const r of db.prepare('SELECT id, at FROM chosen_covers').all()) this.known.set(r.id as string, r.at as number)
  }

  has = (id: string) => this.known.has(id)
  file = (id: string) => join(this.dir, `${id}.jpg`)
  /** Adresse eines Bildes. Sie ändert sich mit jeder Wahl, sonst zeigt der Browser noch tagelang das alte. */
  coverId = (id: string) => (this.known.has(id) ? `${id}~${this.known.get(id)!.toString(36)}` : id)

  async set(id: string, image: Uint8Array, how: 'hand' | 'auto'): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    await writeFile(this.file(id), image)
    const at = Math.max(Date.now(), (this.known.get(id) ?? 0) + 1)
    this.db.prepare('INSERT INTO chosen_covers VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at, how = excluded.how').run(id, at, how)
    this.known.set(id, at)
    this.onChange()
  }
  /** Zurück zum ursprünglichen Bild. Danach lässt auch die Prüfung es in Ruhe. */
  async remove(id: string): Promise<void> {
    this.db.prepare('DELETE FROM chosen_covers WHERE id = ?').run(id)
    this.db.prepare('INSERT INTO cover_checks VALUES (?, ?) ON CONFLICT DO UPDATE SET at = excluded.at').run(id, Date.now())
    this.known.delete(id)
    this.onChange()
    await unlink(this.file(id)).catch(() => {})
  }
}
