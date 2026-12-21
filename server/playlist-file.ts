/** Liest Playlists, die andere Dienste oder Übertragungsseiten als Datei ausgeben. */

export interface ListedSong { title: string; artist: string; album?: string; albumArtist?: string; seconds?: number }
export interface ListedPlaylist { name: string; songs: ListedSong[] }
export class PlaylistFileError extends Error {}

const MAX_SONGS = 2000
const MAX_LISTS = 100
const HEADS: Record<keyof ListedSong | 'ms' | 'playlist', string[]> = {
  title: ['track name', 'title', 'song', 'song name', 'track title', 'track', 'name', 'titel', 'songtitel', 'titelname', 'songname'],
  artist: ['artist name(s)', 'artist name', 'artist', 'artists', 'track artist', 'interpret', 'interpreten', 'künstler', 'kuenstler', 'künstler:in', 'künstlername(n)', 'künstlername'],
  album: ['album name', 'album', 'album title', 'albumtitel'],
  albumArtist: ['album artist name(s)', 'album artist', 'albumartist', 'albuminterpret', 'album-künstler', 'album-künstlername(n)'],
  ms: ['track duration (ms)', 'duration (ms)', 'duration_ms', 'track-dauer (ms)', 'dauer (ms)', 'milliseconds'],
  seconds: ['duration', 'length', 'time', 'total time', 'dauer', 'zeit', 'gesamtzeit', 'länge'],
  playlist: ['playlist name', 'playlist', 'playlistname', 'playlist title'],
}

/** Nur Buchstaben: „Track-Name“, „Track Name“ und „track_name“ sind dieselbe Spalte. */
const headKey = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}]+/gu, '')

/**
 * Exporte aus Spotify gibt es in vielen Sprachen. Die Kennungen darin sind aber immer gleich,
 * und der Name steht jeweils in der Spalte dahinter.
 */
function spotifyColumns(names: string[], rows: string[][]): Record<string, number> | null {
  const row = rows.find((r) => r.some((c) => /^spotify:track:/.test(c.trim())))
  if (!row) return null
  const after = (kind: string, nth = 0) => {
    const hits = row.flatMap((c, i) => (new RegExp(`^spotify:${kind}:`).test(c.trim()) ? [i] : []))
    return hits[nth] === undefined ? -1 : hits[nth]! + 1
  }
  return { title: after('track'), artist: after('artist'), album: after('album'), albumArtist: after('artist', 1), ms: names.findIndex((n) => /\(ms\)|_ms$/.test(n)), seconds: -1, playlist: -1 }
}

/** CSV mit Anführungszeichen, Umbrüchen in Feldern und beliebigem Trennzeichen */
export function parseTable(text: string, sep: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false
    } else if (c === '"' && !cell) quoted = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.filter((r) => r.some((x) => x.trim()))
}

const clock = (s: string): number | undefined => {
  const parts = s.trim().split(':').map(Number)
  if (!s.trim() || parts.some((n) => !Number.isFinite(n))) return undefined
  const n = parts.reduce((sum, p) => sum * 60 + p, 0)
  // Ohne Doppelpunkt sind sehr große Zahlen Millisekunden.
  return (parts.length === 1 && n > 20_000 ? n / 1000 : n) || undefined
}

export function parsePlaylists(raw: string, fallback: string): ListedPlaylist[] {
  const text = raw.replace(/^\uFEFF/, '').trim()
  if (!text) throw new PlaylistFileError('Die Datei ist leer')
  const first = text.split(/\r?\n/, 1)[0]!
  const lists = new Map<string, ListedSong[]>()
  const add = (name: string, song: ListedSong) => {
    const clean = { ...song, title: song.title.trim().slice(0, 300), artist: song.artist.trim().slice(0, 300) }
    if (!clean.title || !clean.artist) return
    const list = lists.get(name) ?? []
    if (list.length < MAX_SONGS && (lists.has(name) || lists.size < MAX_LISTS)) lists.set(name, [...list, clean])
  }
  const sep = ['\t', ';', ','].find((s) => {
    const heads = parseTable(first, s)[0]!.map(headKey)
    return heads.length > 1 && (HEADS.title.some((h) => heads.includes(headKey(h))) || (heads.length > 3 && /(^|\n)"?spotify:track:/.test(text)))
  })
  if (sep) {
    const [head = [], ...rows] = parseTable(text, sep)
    const names = head.map((h) => h.trim().toLowerCase())
    const keys = head.map(headKey)
    const byName = Object.fromEntries(Object.entries(HEADS).map(([k, all]) => [k, all.map((h) => keys.indexOf(headKey(h))).find((i) => i >= 0) ?? -1])) as Record<keyof typeof HEADS, number>
    const at = byName.title >= 0 && byName.artist >= 0 ? byName : { ...byName, ...spotifyColumns(names, rows) }
    if (at.artist < 0) throw new PlaylistFileError('In der Datei fehlt die Spalte mit den Künstlern')
    for (const r of rows) {
      const get = (k: keyof typeof HEADS) => (at[k] >= 0 ? r[at[k]]?.trim() || undefined : undefined)
      add(get('playlist') ?? fallback, {
        title: get('title') ?? '', artist: get('artist') ?? '', album: get('album')?.slice(0, 300), albumArtist: get('albumArtist')?.slice(0, 300),
        seconds: Number(get('ms')) / 1000 || clock(get('seconds') ?? ''),
      })
    }
  } else if (/video[ -]?id/i.test(first)) {
    throw new PlaylistFileError('Diese Datei enthält nur Video-Nummern, keine Titel. Exportiere die Playlist über TuneMyMusic als CSV.')
  } else if (['\t', ';', ','].some((s) => parseTable(first, s)[0]!.length > 3)) {
    // Sonst würde aus jeder Zeile mit einem Bindestrich ein erfundener Song.
    throw new PlaylistFileError('Ich verstehe die Spalten dieser Tabelle nicht. In der ersten Zeile müssen Titel und Künstler stehen.')
  } else {
    let seconds: number | undefined
    let info = false
    for (const line of text.split(/\r?\n/)) {
      const ext = /^#EXTINF:\s*(-?\d+)[^,]*,(.*)$/.exec(line)
      if (ext) { seconds = Number(ext[1]) > 0 ? Number(ext[1]) : undefined; info = true }
      if (!ext && (line.startsWith('#') || info || /^https?:/.test(line))) { info = false; continue }
      const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec((ext ? ext[2]! : line).trim().replace(/^\d{1,4}[.)]\s+/, ''))
      if (m) add(fallback, { artist: m[1]!, title: m[2]!, seconds: ext ? seconds : undefined })
    }
  }
  if (!lists.size) throw new PlaylistFileError('Darin sind keine Songs zu erkennen. Es geht CSV, TXT, M3U oder eine Zeile je Song: Künstler - Titel')
  return [...lists].map(([name, songs]) => ({ name: name.slice(0, 200), songs }))
}
