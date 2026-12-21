import { basename, dirname, extname, relative, sep } from 'node:path'
import { withoutDisc } from './images.ts'

/** Was Ordner- und Dateiname über einen Song verraten, wenn in der Datei selbst nichts steht */
export interface Guess { artist?: string; album?: string; title?: string; track?: number; disc?: number; year?: number }

const spaced = (s: string) => (s.includes(' ') ? s : s.replace(/_+/g, ' ')).replace(/\s+/g, ' ').trim()
/** Klammern mit Format, Quelle und Jahr: „[FLAC]“, „(WEB, 2021)“, „{24-44}“ */
const EXTRA = /\s*[[({][^\])}]*\b(flac|mp3|aac|m4a|ogg|opus|alac|web|webrip|web-dl|cd|vinyl|lossless|hi-?res|\d{2}[- ]?bit|\d{2}-\d{2,3}|\d{3}\s?kbps|v0|320|(?:19|20)\d\d)\b[^\])}]*[\])}]/gi

function folder(name: string): Guess {
  const year = Number(/(?:^|[^\d])((?:19|20)\d\d)(?:[^\d]|$)/.exec(name)?.[1]) || undefined
  // Szene-Namen: Künstler-Album-WEB-DE-2017-GRUPPE, Leerzeichen als Unterstrich
  const scene = !name.includes(' ') && /^([^-]+)-([^-]+(?:-[^-]+)*?)-(?:.*-)?(?:19|20)\d\d-\w+$/.exec(name)
  if (scene) return { artist: spaced(scene[1]!), album: spaced(scene[2]!.replace(/-(web|cd|ep|single|de|flac|mp3|cdep|cds|retail|proper|\(.*\))$/gi, '')), year }
  const clean = spaced(name).replace(EXTRA, '').trim()
  const parts = clean.split(/\s+[-–—]\s+/).map((p) => p.trim()).filter((p) => p && !/^(19|20)\d\d$/.test(p))
  if (parts.length >= 2) return { artist: parts[0], album: parts.slice(1).join(' - '), year }
  return { album: (parts[0] ?? '').replace(/^(19|20)\d\d\s+/, '') || undefined, year }
}

export function guess(path: string, root: string): Guess {
  const dirs = relative(root, withoutDisc(dirname(path))).split(sep).filter(Boolean)
  const disc = Number(/[\\/](?:cd|disc|disk)\s*(\d+)$/i.exec(dirname(path))?.[1]) || undefined
  const from = dirs.length ? folder(dirs.at(-1)!) : {}
  // „Künstler/Album“: Dann ist der Ordner darüber der Künstler. Ein einzelner Ordner ohne Strich sagt nicht, was er ist.
  if (!from.artist && dirs.length >= 2) from.artist = spaced(dirs.at(-2)!)
  const base = spaced(basename(path, extname(path)))
  const number = /^(?:(\d)[-.])?(\d{1,3})(?:\s*[-–—._)]+\s*|\s+)(?=\S)/.exec(base)
  const rest = number ? base.slice(number[0].length) : base
  let parts = rest.split(/\s+[-–—]\s+/).map((p) => p.trim()).filter(Boolean)
  let track = number ? Number(number[2]) : undefined
  // „Künstler - Album - 03 - Titel“
  const middle = parts.findIndex((p, i) => i > 0 && i < parts.length - 1 && /^\d{1,3}$/.test(p))
  if (middle > 0) { track ??= Number(parts[middle]); parts = parts.filter((_, i) => i !== middle) }
  // Szene-Dateien: 01-kuenstler-titel
  if (parts.length === 1 && !basename(path).includes(' ') && from.artist) {
    const scene = /^([^-]+)-(.+)$/.exec(parts[0]!)
    if (scene) parts = [spaced(scene[1]!), spaced(scene[2]!)]
  }
  return {
    artist: from.artist ?? (parts.length >= 2 ? parts[0] : undefined), album: from.album ?? (parts.length >= 3 ? parts[1] : undefined), year: from.year,
    // Beginnt der Name mit einem anderen Künstler als der Ordner, gehört der Strich zum Titel oder es ist ein Gast. Der letzte Teil ist trotzdem der Titel.
    title: parts.at(-1), track, disc: disc ?? (number?.[1] ? Number(number[1]) : undefined),
  }
}
