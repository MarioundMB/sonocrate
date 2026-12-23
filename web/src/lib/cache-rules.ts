/** Regeln des Zwischenspeichers, ohne Browser prüfbar. Vorbild ist, was Spotify dokumentiert hat: 10 % des freien Platzes, höchstens 10 GB, am längsten nicht Gehörtes geht zuerst. */
interface Track { duration: number; bitRate?: number; suffix?: string }
export interface Cached {
  id: string; bytes: number
  /** 0 = Original, sonst kbit/s */
  level: number
  /** Zuletzt gehört oder geholt */
  at: number
  /** Woran zu erkennen ist, dass auf dem Server noch dieselbe Datei liegt */
  mark: string
}
export const mark = (s: Track) => `${Math.round(s.duration)}/${s.bitRate ?? ''}/${s.suffix ?? ''}`

/** Diese Formate spielt jeder Browser direkt. Alles andere kommt umgewandelt. */
const PLAIN = new Set(['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav'])
/** Apple Lossless steckt auch in m4a, spielt aber kaum ein Handy. */
export const plain = (s: Track) => PLAIN.has(s.suffix ?? '') && !(s.suffix === 'm4a' && (s.bitRate ?? 0) > 400)

/** Ist die gespeicherte Fassung mindestens so gut wie die, die sonst vom Server käme? */
export const goodEnough = (c: Cached | undefined, s: Track, wanted: number) =>
  !!c && c.mark === mark(s) && (!c.level || (wanted ? c.level >= wanted : !plain(s)))

const GB = 1e9
/** `room`: freier Platz samt dem, was der Zwischenspeicher gerade belegt */
export const autoLimit = (room: number) => Math.min(10 * GB, Math.max(0, room) * 0.1)

/** Was gehen muss, damit höchstens `limit` übrig bleibt */
export function evict(all: Iterable<Cached>, limit: number, keep: ReadonlySet<string> = new Set()): string[] {
  const list = [...all].sort((a, b) => a.at - b.at)
  let sum = list.reduce((n, c) => n + c.bytes, 0)
  const gone: string[] = []
  for (const c of list) {
    if (sum <= limit) break
    if (keep.has(c.id)) continue
    gone.push(c.id)
    sum -= c.bytes
  }
  return gone
}
