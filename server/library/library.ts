import { randomUUID } from 'node:crypto'
import { access, constants, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Session } from '../session.ts'
import { SourceError, type Media, type Params, type Source } from '../source.ts'
import { norm, openDb, transaction, type Row, type Value } from './db.ts'
import { Chosen } from './chosen.ts'
import { Folders } from './folders.ts'
import { parseLyrics } from './lyrics.ts'
import { Covers, original, transcode } from './media.ts'
import { Credits, lineOf, type Credit } from './credits.ts'
import { Invites } from './invites.ts'
import { AUDIO } from './formats.ts'
import { Scanner } from './scanner.ts'
import { Inbox } from './inbox.ts'
import { Names } from './names.ts'
import { Online, type OnlineOptions, type OnlineSources } from './online.ts'
import { Transfers, type FindAlbum } from './transfers.ts'
import { Users } from './users.ts'

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''
const many = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v])
const int = (v: string | string[] | undefined, fallback: number, max = 500) => {
  const n = Number(one(v))
  return one(v) !== '' && Number.isFinite(n) ? Math.max(0, Math.min(Math.floor(n), max)) : fallback
}
const iso = (ms: number) => new Date(ms).toISOString()
const missing = (what: string) => new SourceError(`${what} nicht gefunden`, 70)

/** Die eigene Bibliothek. Antwortet in derselben Form wie die Subsonic-API. */
export class Library implements Source {
  readonly kind = 'eigen'
  readonly db: DatabaseSync
  readonly users: Users
  readonly scanner: Scanner
  readonly folders: Folders
  readonly online?: Online
  readonly transfers: Transfers
  readonly credits: Credits
  readonly invites: Invites
  readonly chosen: Chosen
  readonly names: Names
  readonly inbox: Inbox
  readonly covers: Covers
  /** Ändert sich mit allem, was Geräte neu anzeigen müssen. Nach einem Neustart beginnt sie neu. */
  version = `${Date.now().toString(36)}-0`
  readonly watchers = new Set<(version: string) => void>()
  private timer?: ReturnType<typeof setInterval>
  private inboxTimer?: ReturnType<typeof setInterval>

  constructor(musicDir: string | null, dataDir: string, sources?: OnlineSources, options: () => OnlineOptions = () => ({ images: false, saveImages: false, lyrics: false, fixCovers: false, credits: false }), albums?: { find: FindAlbum; wanted: () => boolean }, settled?: number) {
    this.db = openDb(dataDir, musicDir)
    this.folders = new Folders(this.db, dataDir)
    if (musicDir) this.folders.seed(musicDir)
    this.users = new Users(this.db)
    this.names = new Names(this.db)
    this.scanner = new Scanner(this.db, () => this.folders.list(), this.names)
    this.inbox = new Inbox(this.db, this.folders, this.names, () => this.scanner.scan(), settled)
    this.chosen = new Chosen(this.db, join(dataDir, 'bilder', 'gewaehlt'))
    if (sources) {
      this.online = new Online(this.db, () => this.folders.list(), join(dataDir, 'bilder'), sources, options, this.chosen, (id) => this.covers.original(id), (name) => this.names.all(name), (id) => this.names.chosen(id))
    }
    this.transfers = new Transfers(this.db, this, albums?.find ?? null, albums?.wanted ?? (() => false))
    this.invites = new Invites(this.db)
    this.credits = new Credits(this.db, sources?.credits ?? null, () => options().credits, (name) => this.names.all(name), async () => {
      await this.scanner.regroup()
      this.touch()
    })
    this.scanner.onDone = (changed) => {
      if (changed) this.transfers.arrive()
      this.transfers.search()
      this.online?.afterScan(changed)
      this.credits.start()
      if (changed) this.touch()
      this.onScanned()
    }
    this.chosen.onChange = () => this.touch()
    this.covers = new Covers(this.db, join(dataDir, 'cover'), this.chosen, this.online)
  }

  /** Nach jedem Scan */
  onScanned: () => void = () => {}

  /** Sagt allen verbundenen Geräten, dass es etwas Neues gibt. */
  touch() {
    const [start, n] = this.version.split('-')
    this.version = `${start}-${Number(n) + 1}`
    for (const tell of this.watchers) tell(this.version)
  }

  /** Scannt sofort und danach regelmäßig. Unveränderte Dateien werden dabei nur angeschaut, nicht gelesen. */
  watch(minutes: number) {
    void this.scanner.scan()
    if (minutes <= 0) return
    this.timer = setInterval(() => void this.scanner.scan(), minutes * 60_000)
    this.inboxTimer = setInterval(() => void this.inbox.run(), 5 * 60_000)
  }
  async close() {
    clearInterval(this.timer)
    clearInterval(this.inboxTimer)
    this.online?.stop()
    this.transfers.stop()
    this.credits.stop()
    const inbox = this.inbox.stop()
    await this.scanner.stop()
    await inbox
    this.db.close()
  }

  login = (username: string, password: string) => this.users.login(username, password)
  whoami = async (session: Session) => this.users.check(session)

  stats() {
    const s = this.db.prepare('SELECT count(*) AS songs, coalesce(sum(duration), 0) AS duration, coalesce(sum(size), 0) AS size FROM songs WHERE missing = 0').get() as Row
    const n = (table: string) => (this.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as Row).n as number
    const lost = (this.db.prepare('SELECT count(*) AS n FROM songs WHERE missing = 1').get() as Row).n as number
    return { ...s, albums: n('albums'), artists: n('artists WHERE albumCount > 0'), missing: lost }
  }
  async folderStats() {
    const count = this.db.prepare('SELECT count(*) AS n FROM songs WHERE missing = 0 AND substr(path, 1, length(?1)) = ?1')
    return Promise.all(this.folders.list().map(async (path) => ({
      path, writable: await access(path, constants.W_OK).then(() => true, () => false), songs: (count.get(path.endsWith('/') ? path : `${path}/`) as Row).n as number,
      error: this.scanner.folderErrors.get(path) ?? null,
    })))
  }

  /** Cover, die Sonocrate selbst berichtigt hat, neueste zuerst */
  fixedCovers() {
    return (this.db.prepare("SELECT a.id, a.name, a.artist FROM chosen_covers c JOIN albums a ON a.id = c.id WHERE c.how = 'auto' ORDER BY c.at DESC LIMIT 100").all() as Row[])
      .map((a) => ({ id: a.id as string, title: a.name as string, artist: a.artist as string, coverArt: this.chosen.coverId(a.id) }))
  }
  /** Wonach für ein Bild zu suchen ist: Album oder Künstler samt bekannter MusicBrainz-ID */
  coverSubject(id: string): { kind: 'album' | 'artist'; title: string; artist: string; mbid?: string; names: string[] } {
    const album = this.db.prepare('SELECT name, artist, (SELECT mbAlbum FROM songs WHERE albumId = albums.id AND mbAlbum IS NOT NULL LIMIT 1) AS mbid FROM albums WHERE id = ?').get(id) as Row | undefined
    if (album) return { kind: 'album', title: album.name, artist: album.artist, mbid: album.mbid ?? undefined, names: this.names.all(album.artist) }
    const artist = this.db.prepare('SELECT name FROM artists WHERE id = ?').get(id) as Row | undefined
    if (artist) return { kind: 'artist', title: artist.name, artist: artist.name, mbid: this.artistMbid(id), names: this.names.all(artist.name) }
    throw missing('Eintrag')
  }

  // --- Künstler mit mehreren Namen ----------------------------------------------

  /** Seine MusicBrainz-ID, wenn sie in den Dateien steht oder schon einmal gefunden wurde */
  artistMbid(id: string): string | undefined {
    const chosen = this.names.chosen(id)
    if (chosen) return chosen.startsWith('dz-') ? undefined : chosen
    const known = this.db.prepare('SELECT mbid FROM artist_mb WHERE artistId = ?').get(id)?.mbid as string | undefined
    return known ?? (this.db.prepare(`SELECT s.mbAlbumArtist AS mbid FROM songs s JOIN albums a ON a.id = s.albumId
      WHERE a.artistId = ? AND s.missing = 0 AND s.mbAlbumArtist IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`).get(id)?.mbid as string | undefined)
  }
  private artistRow(id: string): Row {
    const row = this.db.prepare('SELECT id, name, albumCount FROM artists WHERE id = ?').get(id) as Row | undefined
    if (!row || row.name === 'Verschiedene Künstler') throw missing('Künstler')
    return row
  }
  identity(id: string) {
    return { name: this.artistRow(id).name as string, current: this.names.chosen(id) ?? this.artistMbid(id) ?? null, byHand: !!this.names.chosen(id) }
  }
  albumNames = (id: string) => this.db.prepare('SELECT name FROM albums WHERE artistId = ?').all(id).map((r) => r.name as string)
  /** Ordnet einen Künstler von Hand zu. `null`: wieder von selbst. Sein geladenes Bild kann dann das falsche gewesen sein. */
  identify(id: string, source: string | null) {
    this.artistRow(id)
    this.names.choose(id, source)
    void this.online?.renew(id).catch(() => {}).finally(() => this.touch())
    this.touch()
  }
  /** Vorschläge, wer derselbe sein könnte: gleiche MusicBrainz-ID, dort bekannte Namen oder ein Name im anderen. */
  artistNames(id: string, mbid: string | undefined, known: string[]) {
    const me = this.artistRow(id)
    const letters = (s: string) => norm(s).replace(/[^\p{L}\p{N}]+/gu, '')
    const same = new Set(known.map(letters))
    const linked = new Set(mbid ? this.names.byMbid(mbid) : [])
    const mine = letters(me.name)
    const suggestions = (this.db.prepare("SELECT id, name, albumCount FROM artists WHERE id <> ? AND name NOT IN ('Verschiedene Künstler', 'Unbekannter Künstler') ORDER BY albumCount DESC").all(id) as Row[])
      .map((a) => {
        const other = letters(a.name)
        const [short, long] = mine.length < other.length ? [mine, other] : [other, mine]
        return { id: a.id as string, name: a.name as string, albums: a.albumCount as number, sure: linked.has(a.id) || (!!other && same.has(other)), near: short.length >= 5 && long.includes(short) }
      })
      .filter((a) => a.sure || a.near).sort((a, b) => Number(b.sure) - Number(a.sure)).slice(0, 8).map(({ near: _n, ...a }) => a)
    return { name: me.name as string, aliases: this.names.aliases(id), suggestions }
  }
  /** Legt zwei Künstler zusammen. `from` verschwindet, seine Musik steht danach unter `into`. */
  async mergeArtists(from: string, into: string) {
    if (from === into) throw new SourceError('Das ist derselbe Künstler', 10)
    const [old, target] = [this.artistRow(from), this.artistRow(into)]
    transaction(this.db, () => {
      this.db.prepare("INSERT OR IGNORE INTO stars SELECT username, kind, ?, at FROM stars WHERE kind = 'artist' AND itemId = ?").run(into, from)
      this.names.link({ id: from, name: old.name }, target.name)
    })
    await this.scanner.regroup()
    // Playlists, die unter dem einen Namen gewartet haben, passen jetzt vielleicht.
    this.transfers.arrive()
    this.touch()
  }
  async splitArtist(alias: string) {
    this.names.unlink(alias)
    await this.scanner.regroup()
    this.touch()
  }

  // --- Abfragen ---------------------------------------------------------------

  private songs(user: string, tail: string, ...args: Value[]) {
    return (this.db.prepare(`
      SELECT s.*, st.at AS starred, p.count AS playCount, p.last AS last,
        (SELECT json_group_array(json_object('id', artistId, 'name', name, 'join', joiner)) FROM (SELECT * FROM song_artists WHERE songId = s.id AND shown = 1 ORDER BY ord)) AS line
      FROM songs s
      LEFT JOIN stars st ON st.username = ? AND st.kind = 'song' AND st.itemId = s.id
      LEFT JOIN plays p ON p.username = ? AND p.songId = s.id
      WHERE s.missing = 0 ${tail}`).all(user, user, ...args) as Row[]).map((s) => ({ s, line: JSON.parse(s.line) as { id: string; name: string; join: string }[] })).map(({ s, line }) => ({
      id: s.id, title: s.title, album: s.album, albumId: s.albumId, artist: line.length > 1 ? line.map((a, i) => a.name + (i < line.length - 1 ? a.join || ', ' : '')).join('') : this.names.shown(s.artist), artistId: s.artistId,
      artists: line.length > 1 ? line : undefined,
      track: s.track ?? undefined, discNumber: s.disc ?? undefined, year: s.year ?? undefined, genre: s.genre ?? undefined,
      coverArt: this.chosen.coverId(s.albumId), duration: Math.round(s.duration), suffix: s.suffix, contentType: AUDIO[s.suffix], bitRate: s.bitRate ?? undefined,
      created: iso(s.created), playCount: s.playCount ?? 0, starred: s.starred ? iso(s.starred) : undefined,
      replayGain: s.gain === null ? undefined : { trackGain: s.gain, trackPeak: s.peak ?? undefined },
    }))
  }
  private albums(user: string, tail: string, ...args: Value[]) {
    return (this.db.prepare(`
      SELECT a.*, st.at AS starred FROM albums a
      LEFT JOIN stars st ON st.username = ? AND st.kind = 'album' AND st.itemId = a.id ${tail}`).all(user, ...args) as Row[]).map((a) => ({
      id: a.id, name: a.name, artist: a.artist, artistId: a.artistId, year: a.year ?? undefined, genre: a.genre ?? undefined,
      coverArt: this.chosen.coverId(a.id), songCount: a.songCount, duration: Math.round(a.duration), created: iso(a.created),
      starred: a.starred ? iso(a.starred) : undefined,
    }))
  }
  private artists(user: string, tail: string, ...args: Value[]) {
    return (this.db.prepare(`
      SELECT a.*, st.at AS starred FROM artists a
      LEFT JOIN stars st ON st.username = ? AND st.kind = 'artist' AND st.itemId = a.id ${tail}`).all(user, ...args) as Row[]).map((a) => ({
      id: a.id, name: a.name, sort: a.sort as string, coverArt: this.chosen.coverId(a.id), albumCount: a.albumCount,
      starred: a.starred ? iso(a.starred) : undefined,
    }))
  }

  private albumList(user: string, p: Params) {
    const page = [int(p.size, 10), int(p.offset, 0, 1e7)]
    const played = (order: string) =>
      this.albums(user, `JOIN (SELECT s.albumId, max(p.last) AS last, sum(p.count) AS count FROM plays p JOIN songs s ON s.id = p.songId
        WHERE p.username = ? GROUP BY s.albumId) x ON x.albumId = a.id ORDER BY ${order} DESC LIMIT ? OFFSET ?`, user, ...page)
    switch (one(p.type)) {
      case 'recent': return played('x.last')
      case 'frequent': return played('x.count')
      case 'random': return this.albums(user, 'ORDER BY random() LIMIT ?', page[0]!)
      case 'alphabeticalByName': return this.albums(user, 'ORDER BY a.sort LIMIT ? OFFSET ?', ...page)
      case 'byGenre': return this.albums(user, 'WHERE a.id IN (SELECT albumId FROM songs WHERE missing = 0 AND genre = ?) ORDER BY a.sort LIMIT ? OFFSET ?', one(p.genre), ...page)
      default: return this.albums(user, 'ORDER BY a.created DESC, a.sort LIMIT ? OFFSET ?', ...page)
    }
  }

  /** Jedes Wort muss vorkommen, Reihenfolge egal. Treffer am Anfang stehen oben. */
  private search(user: string, p: Params) {
    const words = norm(one(p.query)).split(' ').filter(Boolean).slice(0, 8)
    if (!words.length) return { artist: [], album: [], song: [] }
    const like = (w: string) => `%${w.replace(/[\\%_]/g, '\\$&')}%`
    const where = (col: string) => words.map(() => `${col} LIKE ? ESCAPE '\\'`).join(' AND ')
    const args = words.map(like)
    const starts = `${like(words.join(' ')).slice(1)}`
    return {
      artist: this.artists(user, `WHERE ${where('a.search')} ORDER BY a.search LIKE ? ESCAPE '\\' DESC, a.albumCount = 0, a.sort LIMIT ?`, ...args, starts, int(p.artistCount, 20)),
      album: this.albums(user, `WHERE ${where('a.search')} ORDER BY a.search LIKE ? ESCAPE '\\' DESC, a.sort LIMIT ?`, ...args, starts, int(p.albumCount, 20)),
      song: this.songs(user, `AND ${where('s.search')} ORDER BY s.search LIKE ? ESCAPE '\\' DESC, playCount DESC, s.title LIMIT ?`, ...args, starts, int(p.songCount, 20)),
    }
  }

  /** Ohne Internetdienst: gleiches Genre, ähnliche Jahre, ein paar vom selben Künstler. */
  private similar(user: string, id: string, count: number) {
    const seed = this.db.prepare('SELECT artistId, genre, year FROM songs WHERE missing = 0 AND (id = ? OR artistId = ? OR albumId = ?) ORDER BY id = ? DESC, genre IS NULL LIMIT 1')
      .get(id, id, id, id) as Row | undefined
    if (!seed) throw missing('Song')
    return this.songs(user, `AND s.id <> ? AND (s.artistId = ? OR s.genre = ?)
      ORDER BY abs(random() / 9223372036854775807.0) + (CASE WHEN s.artistId = ? THEN 0.35 ELSE 0 END)
        + min(abs(coalesce(s.year, 0) - ?), 40) / 60.0 LIMIT ?`,
      id, seed.artistId, seed.genre, seed.artistId, seed.year ?? 0, count)
  }

  // --- Playlists --------------------------------------------------------------

  private playlists(user: string, tail = '', ...args: Value[]) {
    return (this.db.prepare(`
      SELECT p.*, count(s.id) AS songCount, coalesce(sum(s.duration), 0) AS duration,
        (SELECT s2.albumId FROM playlist_songs x JOIN songs s2 ON s2.id = x.songId AND s2.missing = 0 WHERE x.playlistId = p.id ORDER BY x.pos LIMIT 1) AS coverArt
      FROM playlists p LEFT JOIN playlist_songs ps ON ps.playlistId = p.id LEFT JOIN songs s ON s.id = ps.songId AND s.missing = 0
      WHERE (p.owner = ? OR p.public = 1) ${tail} GROUP BY p.id ORDER BY p.name COLLATE NOCASE`).all(user, ...args) as Row[]).map((p) => ({
      id: p.id, name: p.name, comment: p.comment, owner: p.owner, public: !!p.public, songCount: p.songCount,
      duration: Math.round(p.duration), changed: iso(p.changed), coverArt: this.chosen.has(p.id) ? this.chosen.coverId(p.id) : p.coverArt ? this.chosen.coverId(p.coverArt) : undefined,
    }))
  }
  private playlist(user: string, id: string) {
    const list = this.playlists(user, 'AND p.id = ?', id)[0]
    if (!list) throw missing('Playlist')
    return list
  }
  private ownPlaylist(user: string, id: string) {
    const list = this.playlist(user, id)
    if (list.owner.toLowerCase() !== user.toLowerCase()) throw new SourceError('Das ist nicht deine Playlist', 50)
    return list
  }
  /** Eigenes Bild einer Playlist. `null` nimmt es weg, dann gilt wieder das Cover des ersten Songs. */
  async setPlaylistCover(user: string, id: string, image: Uint8Array | null) {
    this.ownPlaylist(user, id)
    await (image ? this.chosen.set(id, image, 'hand') : this.chosen.remove(id))
  }
  playlistSongIds = (id: string) =>
    (this.db.prepare('SELECT songId FROM playlist_songs WHERE playlistId = ? ORDER BY pos').all(id) as Row[]).map((r) => r.songId as string)
  private known = (ids: string[]) => {
    const has = this.db.prepare('SELECT 1 FROM songs WHERE id = ?')
    return ids.filter((id) => has.get(id))
  }
  writeSongs(id: string, ids: string[]) {
    this.db.prepare('DELETE FROM playlist_songs WHERE playlistId = ?').run(id)
    const add = this.db.prepare('INSERT INTO playlist_songs VALUES (?, ?, ?)')
    ids.forEach((songId, pos) => add.run(id, pos, songId))
    this.db.prepare('UPDATE playlists SET changed = ? WHERE id = ?').run(Date.now(), id)
  }
  createPlaylist(owner: string, name: string, ids: string[], comment = ''): string {
    const title = name.trim().slice(0, 200)
    if (!title) throw new SourceError('Die Playlist braucht einen Namen', 10)
    const id = `pl-${randomUUID()}`
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO playlists VALUES (?, ?, ?, ?, 0, ?)').run(id, title, comment.slice(0, 1000), owner, Date.now())
      this.writeSongs(id, this.known(ids))
    })
    return id
  }

  /** Räumt alles weg, was Besucher eines Demo-Servers hinterlassen haben. */
  clearUserData(user: string) {
    transaction(this.db, () => {
      for (const [table, column] of [['playlists', 'owner'], ['stars', 'username'], ['plays', 'username']])
        this.db.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(user)
    })
  }

  /** Legt dem Gastkonto des Demo-Servers etwas zum Anschauen hin: Playlists, Favoriten und einen Hörverlauf. */
  fillDemo(user: string) {
    const songs = this.db.prepare('SELECT s.id, s.albumId, a.name AS album FROM songs s JOIN albums a ON a.id = s.albumId WHERE s.missing = 0 ORDER BY a.name, s.track, s.path').all() as Row[]
    const albums = [...new Set(songs.map((s) => s.albumId as string))]
    if (!songs.length) return
    // Aus jedem Album den n-ten Song, damit die Listen gemischt sind
    const nth = (n: number) => albums.flatMap((id) => songs.filter((s) => s.albumId === id).slice(n, n + 1)).map((s) => s.id as string)
    this.createPlaylist(user, 'Sunday Morning', nth(1))
    this.createPlaylist(user, 'Road Trip', nth(0).reverse())
    this.createPlaylist(user, 'Focus', nth(2))
    const now = Date.now()
    transaction(this.db, () => {
      const star = this.db.prepare('INSERT OR IGNORE INTO stars VALUES (?, ?, ?, ?)')
      const play = this.db.prepare('INSERT OR IGNORE INTO plays VALUES (?, ?, ?, ?)')
      songs.forEach((s, i) => { if (i % 5 === 0) star.run(user, 'song', s.id, now - i * 60_000) })
      albums.slice(0, 6).forEach((id, i) => songs.filter((s) => s.albumId === id).forEach((s) => play.run(user, s.id, 9 - i, now - (i + 1) * 3_600_000)))
    })
    this.touch()
  }

  /** Alle Beteiligten eines Songs. Fehlen die Angaben noch, wird kurz nachgeschlagen. */
  async songCredits(id: string) {
    const get = () => this.db.prepare('SELECT id, title, artist, mainArtist, tagCredits FROM songs WHERE id = ? AND missing = 0').get(id) as Row | undefined
    if (!get()) throw missing('Song')
    // Ist die Datenbank gerade weg, zeigen wir eben nur, was in der Datei steht.
    const failed = await this.credits.now(id).then(() => false, () => true)
    const song = get()
    if (!song) throw missing('Song')
    const data = this.credits.data(id)
    const line = this.db.prepare('SELECT artistId, name, joiner, shown FROM song_artists WHERE songId = ? ORDER BY ord').all(id) as Row[]
    const exists = this.db.prepare("SELECT 1 FROM artists WHERE id = ? AND name <> 'Verschiedene Künstler'")
    const link = (name: string) => { const a = this.names.idOf(this.names.resolve(name)); return exists.get(a) ? a : null }
    let guest = false
    const artists = line.map((a) => {
      const role = guest || !a.shown ? 'guest' : 'artist'
      if (/feat|ft\b/i.test(a.joiner)) guest = true
      return { name: a.name as string, role, artistId: a.artistId as string, coverArt: this.chosen.coverId(a.artistId) }
    })
    const card = (name: string) => { const artistId = link(name); return { artistId, coverArt: artistId ? this.chosen.coverId(artistId) : undefined } }
    const others: Credit[] = lineOf(song as any, data, () => false).others
    return {
      title: song.title as string, source: data?.source ?? null, failed,
      items: [...artists, ...others.map((o) => ({ ...o, name: this.names.resolve(o.name), ...card(o.name) }))],
    }
  }

  // --- Verteiler ----------------------------------------------------------------

  async call(method: string, session: Session, p: Params): Promise<object> {
    const { username: user } = this.users.check(session)
    const id = one(p.id)
    switch (method) {
      case 'getAlbumList2': return { albumList2: { album: this.albumList(user, p) } }
      case 'getAlbum': {
        const album = this.albums(user, 'WHERE a.id = ?', id)[0]
        if (!album) throw missing('Album')
        const rights = this.db.prepare('SELECT DISTINCT copyright FROM songs WHERE albumId = ? AND missing = 0 AND copyright IS NOT NULL LIMIT 5').all(id) as Row[]
        return { album: { ...album, copyright: rights.map((r) => r.copyright), song: this.songs(user, 'AND s.albumId = ? ORDER BY coalesce(s.disc, 1), s.track IS NULL, s.track, s.path', id) } }
      }
      case 'getArtists': {
        const index = new Map<string, object[]>()
        for (const { sort, ...a } of this.artists(user, 'WHERE a.albumCount > 0 ORDER BY a.sort')) {
          const letter = /^[a-z]/.test(sort) ? sort[0]!.toUpperCase() : '#'
          index.set(letter, [...(index.get(letter) ?? []), a])
        }
        return { artists: { index: [...index].map(([name, artist]) => ({ name, artist })) } }
      }
      case 'getArtist': {
        const now = this.names.resolveId(id)
        const artist = this.artists(user, 'WHERE a.id = ?', now)[0]
        if (!artist) throw missing('Künstler')
        // Wer nur auf Samplern vorkommt, zeigt eben diese.
        const album = this.albums(user, `WHERE a.artistId = ? OR a.id IN (SELECT albumId FROM songs WHERE artistId = ? AND missing = 0) ORDER BY a.year DESC`, now, now)
        const aliases = this.names.aliases(now).map((a) => a.name)
        const appearsOn = this.albums(user, `WHERE a.artistId <> ?1 AND a.id IN (SELECT s.albumId FROM songs s JOIN song_artists x ON x.songId = s.id WHERE x.artistId = ?1 AND s.missing = 0)
          AND a.id NOT IN (SELECT albumId FROM songs WHERE artistId = ?1 AND missing = 0) ORDER BY a.year DESC LIMIT 100`.replaceAll('?1', '?'), now, now, now)
        const roles = new Map<string, string[]>()
        for (const x of this.db.prepare('SELECT songId, role FROM song_people WHERE artistId = ?').all(now) as Row[]) roles.set(x.songId, [...(roles.get(x.songId) ?? []), x.role])
        const credited = roles.size ? this.songs(user, 'AND s.id IN (SELECT songId FROM song_people WHERE artistId = ?) ORDER BY playCount DESC, s.year DESC, s.title LIMIT 300', now).map((song) => ({ song, roles: roles.get(song.id)! })) : undefined
        return { artist: { ...artist, album, credited, appearsOn: appearsOn.length ? appearsOn : undefined, aliases: aliases.length ? aliases : undefined } }
      }
      case 'getArtistInfo2': {
        const genre = (this.db.prepare('SELECT genre FROM songs WHERE artistId = ? AND missing = 0 AND genre IS NOT NULL GROUP BY genre ORDER BY count(*) DESC LIMIT 1').get(id) as Row | undefined)?.genre
        const similarArtist = genre
          ? this.artists(user, 'WHERE a.id <> ? AND a.albumCount > 0 AND a.id IN (SELECT artistId FROM songs WHERE genre = ? AND missing = 0) ORDER BY random() LIMIT ?', id, genre, int(p.count, 8, 50)) : []
        return { artistInfo2: { similarArtist } }
      }
      case 'getTopSongs':
        return { topSongs: { song: this.songs(user, `AND s.id IN (SELECT songId FROM song_artists WHERE artistId IN (SELECT id FROM artists WHERE name = ?) UNION SELECT id FROM songs WHERE artistId IN (SELECT id FROM artists WHERE name = ?))
          ORDER BY (SELECT sum(count) FROM plays WHERE songId = s.id) DESC NULLS LAST, s.year DESC, s.track LIMIT ?`, one(p.artist), one(p.artist), int(p.count, 10, 50)) } }
      case 'getSimilarSongs2': return { similarSongs2: { song: this.similar(user, id, int(p.count, 30, 100)) } }
      case 'getRandomSongs': return { randomSongs: { song: this.songs(user, 'ORDER BY random() LIMIT ?', int(p.size, 10)) } }
      case 'getSongsByGenre': return { songsByGenre: { song: this.songs(user, 'AND s.genre = ? ORDER BY random() LIMIT ?', one(p.genre), int(p.count, 10)) } }
      case 'getGenres':
        return { genres: { genre: this.db.prepare('SELECT genre AS value, count(*) AS songCount, count(DISTINCT albumId) AS albumCount FROM songs WHERE missing = 0 AND genre IS NOT NULL GROUP BY genre').all() } }
      case 'getSong': {
        const song = this.songs(user, 'AND s.id = ?', id)[0]
        if (!song) throw missing('Song')
        return { song }
      }
      case 'getStarred2':
        return { starred2: {
          song: this.songs(user, 'AND st.at IS NOT NULL ORDER BY st.at DESC'),
          album: this.albums(user, 'WHERE st.at IS NOT NULL ORDER BY st.at DESC'),
          artist: this.artists(user, 'WHERE st.at IS NOT NULL ORDER BY st.at DESC'),
        } }
      case 'getPlaylists': return { playlists: { playlist: this.playlists(user) } }
      case 'getPlaylist': {
        const list = this.playlist(user, id)
        const byId = new Map(this.songs(user, 'AND s.id IN (SELECT songId FROM playlist_songs WHERE playlistId = ?)', id).map((s) => [s.id as string, s]))
        // `index` zählt auch gerade fehlende Songs mit, damit beim Entfernen der richtige trifft.
        const entry = this.playlistSongIds(id).flatMap((songId, index) => (byId.has(songId) ? [{ ...byId.get(songId)!, index }] : []))
        return { playlist: { ...list, entry } }
      }
      case 'search3': return { searchResult3: this.search(user, p) }
      case 'getLyricsBySongId': return { lyricsList: { structuredLyrics: await this.lyrics(id) } }
      case 'getScanStatus': return { scanStatus: { scanning: this.scanner.status.scanning, count: this.scanner.status.done } }

      case 'star': case 'unstar': {
        const items = [['song', many(p.id)], ['album', many(p.albumId)], ['artist', many(p.artistId)]] as const
        transaction(this.db, () => {
          for (const [kind, ids] of items) for (const itemId of ids) {
            if (method === 'unstar') this.db.prepare('DELETE FROM stars WHERE username = ? AND kind = ? AND itemId = ?').run(user, kind, itemId)
            else if (this.db.prepare(`SELECT 1 FROM ${kind}s WHERE id = ?`).get(itemId))
              this.db.prepare('INSERT OR IGNORE INTO stars VALUES (?, ?, ?, ?)').run(user, kind, itemId, Date.now())
          }
        })
        return {}
      }
      case 'scrobble':
        if (one(p.submission) !== 'false') for (const songId of this.known(many(p.id)))
          this.db.prepare(`INSERT INTO plays VALUES (?, ?, 1, ?) ON CONFLICT DO UPDATE SET count = count + 1, last = excluded.last`).run(user, songId, Date.now())
        return {}
      case 'createPlaylist': return { playlist: this.playlist(user, this.createPlaylist(user, one(p.name), many(p.songId))) }
      case 'updatePlaylist': {
        const list = this.ownPlaylist(user, one(p.playlistId))
        const drop = new Set(many(p.songIndexToRemove).map(Number))
        const add = this.known(many(p.songIdToAdd))
        transaction(this.db, () => {
          const name = one(p.name).trim().slice(0, 200)
          if (name) this.db.prepare('UPDATE playlists SET name = ? WHERE id = ?').run(name, list.id)
          if (p.comment !== undefined) this.db.prepare('UPDATE playlists SET comment = ? WHERE id = ?').run(one(p.comment).slice(0, 1000), list.id)
          if (p.public !== undefined) this.db.prepare('UPDATE playlists SET public = ? WHERE id = ?').run(one(p.public) === 'true' ? 1 : 0, list.id)
          if (drop.size || add.length) this.writeSongs(list.id, this.playlistSongIds(list.id).filter((_, i) => !drop.has(i)).concat(add))
        })
        return {}
      }
      case 'deletePlaylist':
        this.db.prepare('DELETE FROM playlists WHERE id = ?').run(this.ownPlaylist(user, id).id)
        if (this.chosen.has(id)) await this.chosen.remove(id)
        return {}
      default: throw new SourceError('Das kann die eigene Bibliothek noch nicht', 0)
    }
  }

  // --- Lautsprecher im WLAN -----------------------------------------------------

  speakerSource(id: string) {
    const s = this.db.prepare('SELECT suffix, bitRate, duration FROM songs WHERE id = ? AND missing = 0').get(id) as Row | undefined
    return s ? { suffix: s.suffix as string, mime: AUDIO[s.suffix] ?? 'application/octet-stream', bitRate: (s.bitRate as number) ?? 0, duration: s.duration as number } : null
  }
  speakerStream(t: { song: string; kbit: number; offset: number }, opts: { range?: string; signal: AbortSignal }): Promise<Media> {
    const song = this.file(t.song)
    return t.kbit ? transcode(song.full, t.kbit, t.offset, opts.signal) : original(song.full, song.suffix, opts.range)
  }
  speakerCover = (id: string) => this.covers.get(id, 640)
  played(user: string, songId: string) {
    this.db.prepare(`INSERT INTO plays SELECT ?, id, 1, ? FROM songs WHERE id = ? ON CONFLICT DO UPDATE SET count = count + 1, last = excluded.last`).run(user, Date.now(), songId)
  }

  private file(id: string): Row {
    const song = this.db.prepare('SELECT path, suffix, lyrics FROM songs WHERE id = ? AND missing = 0').get(id) as Row | undefined
    if (!song) throw missing('Song')
    return { ...song, full: song.path }
  }

  /** Eine .lrc- oder .txt-Datei neben dem Song geht vor dem Text im Tag. */
  private async lyrics(id: string) {
    const song = this.file(id)
    const base = song.full.slice(0, -(song.suffix.length + 1))
    for (const ext of ['.lrc', '.LRC', '.txt']) {
      const text = await readFile(base + ext, 'utf8').catch(() => null)
      const parsed = text && parseLyrics(text)
      if (parsed) return [parsed]
    }
    const parsed = song.lyrics && parseLyrics(song.lyrics)
    if (parsed) return [parsed]
    const found = await this.online?.lyrics(id)
    const online = found && parseLyrics(found)
    return online ? [{ ...online, source: 'LRCLIB' }] : []
  }

  async media(method: string, session: Session, p: Params, opts: { range?: string; signal: AbortSignal }): Promise<Media> {
    this.users.check(session)
    if (method === 'getCoverArt') return this.covers.get(one(p.id), int(p.size, 640, 4000))
    const song = this.file(one(p.id))
    const kbit = int(p.maxBitRate, 0, 320)
    if (one(p.format) === 'mp3' && kbit) return transcode(song.full, Math.max(64, kbit), int(p.timeOffset, 0, 86_400), opts.signal)
    return original(song.full, song.suffix, opts.range)
  }
}
