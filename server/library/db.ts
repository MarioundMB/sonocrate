import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

export function openDb(dataDir: string, musicDir: string | null): DatabaseSync {
  mkdirSync(dataDir, { recursive: true })
  const db = new DatabaseSync(join(dataDir, 'bibliothek.db'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;

    -- Fehlende Dateien bleiben mit missing = 1 stehen. So überleben Playlists und Favoriten,
    -- wenn eine Festplatte einmal nicht eingebunden ist.
    CREATE TABLE IF NOT EXISTS songs (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL UNIQUE,
      mtime INTEGER NOT NULL,
      size INTEGER NOT NULL,
      missing INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      mainArtist TEXT NOT NULL,
      tagAlbum TEXT,
      tagAlbumArtist TEXT,
      track INTEGER, disc INTEGER, year INTEGER, genre TEXT,
      duration REAL NOT NULL,
      suffix TEXT NOT NULL,
      bitRate INTEGER,
      gain REAL, peak REAL,
      hasCover INTEGER NOT NULL DEFAULT 0,
      lyrics TEXT,
      created INTEGER NOT NULL,
      search TEXT NOT NULL,
      albumId TEXT, artistId TEXT, album TEXT
    );
    CREATE INDEX IF NOT EXISTS songs_album ON songs (albumId);
    CREATE INDEX IF NOT EXISTS songs_artist ON songs (artistId);

    CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY, added INTEGER NOT NULL);
    -- Werte von MUSIC_DIR, die schon übernommen sind. So kommt ein entfernter Ordner nicht beim Neustart zurück.
    CREATE TABLE IF NOT EXISTS seeded (path TEXT PRIMARY KEY);

    CREATE TABLE IF NOT EXISTS albums (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, artist TEXT NOT NULL, artistId TEXT NOT NULL,
      year INTEGER, genre TEXT, created INTEGER NOT NULL, songCount INTEGER NOT NULL, duration REAL NOT NULL,
      sort TEXT NOT NULL, search TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS albums_artist ON albums (artistId);
    CREATE TABLE IF NOT EXISTS artists (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, sort TEXT NOT NULL, search TEXT NOT NULL,
      albumCount INTEGER NOT NULL, coverArt TEXT
    );

    CREATE TABLE IF NOT EXISTS users (
      username TEXT PRIMARY KEY COLLATE NOCASE,
      isAdmin INTEGER NOT NULL,
      salt TEXT NOT NULL, hash TEXT NOT NULL,
      -- Steht in jeder Sitzung. Ein neuer Wert meldet alle Geräte ab.
      tokenKey TEXT NOT NULL,
      created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stars (
      username TEXT NOT NULL COLLATE NOCASE REFERENCES users ON DELETE CASCADE,
      kind TEXT NOT NULL, itemId TEXT NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY (username, kind, itemId)
    );
    CREATE TABLE IF NOT EXISTS plays (
      username TEXT NOT NULL COLLATE NOCASE REFERENCES users ON DELETE CASCADE,
      songId TEXT NOT NULL REFERENCES songs ON DELETE CASCADE,
      count INTEGER NOT NULL, last INTEGER NOT NULL,
      PRIMARY KEY (username, songId)
    );
    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, comment TEXT NOT NULL DEFAULT '',
      owner TEXT NOT NULL COLLATE NOCASE REFERENCES users ON DELETE CASCADE,
      public INTEGER NOT NULL DEFAULT 0, changed INTEGER NOT NULL
    );
    -- Ausgesuchte Bilder (how: hand oder auto) und welche Cover schon geprüft sind
    CREATE TABLE IF NOT EXISTS chosen_covers (id TEXT PRIMARY KEY, at INTEGER NOT NULL, how TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cover_checks (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
    -- Alte oder andere Namen eines Künstlers, und wer er bei MusicBrainz ist
    CREATE TABLE IF NOT EXISTS artist_names (id TEXT PRIMARY KEY, name TEXT NOT NULL, target TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS artist_mb (artistId TEXT PRIMARY KEY, mbid TEXT NOT NULL);
    -- Von Hand zugeordnet: MusicBrainz-ID oder „dz-“ und die Nummer bei Deezer. Geht vor allem anderen.
    CREATE TABLE IF NOT EXISTS artist_chosen (artistId TEXT PRIMARY KEY, id TEXT NOT NULL);
    -- Download-Ordner, höchstens einer, und was mit den Dateien darin geschehen ist (old, known, placed, problem)
    CREATE TABLE IF NOT EXISTS inbox (path TEXT PRIMARY KEY, target TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS inbox_files (
      path TEXT PRIMARY KEY, mtime INTEGER NOT NULL, size INTEGER NOT NULL, state TEXT NOT NULL,
      note TEXT, artist TEXT, album TEXT, at INTEGER NOT NULL
    );
    -- Übertragene Playlists: jeder Song mit seinem Platz. songId ist leer, solange er auf dem Server fehlt.
    CREATE TABLE IF NOT EXISTS transfer_songs (
      playlistId TEXT NOT NULL REFERENCES playlists ON DELETE CASCADE, ord INTEGER NOT NULL,
      songId TEXT REFERENCES songs ON DELETE SET NULL,
      title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT, albumArtist TEXT, seconds REAL,
      searched INTEGER NOT NULL DEFAULT 0, -- wann zuletzt gesucht, 0: noch nie
      mbAlbum TEXT, foundTitle TEXT, foundArtist TEXT,
      PRIMARY KEY (playlistId, ord)
    );
    -- Übertragungen, deren fehlende Alben von allein angefragt werden
    CREATE TABLE IF NOT EXISTS transfer_auto (playlistId TEXT PRIMARY KEY REFERENCES playlists ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS playlist_songs (
      playlistId TEXT NOT NULL REFERENCES playlists ON DELETE CASCADE,
      pos INTEGER NOT NULL,
      songId TEXT NOT NULL REFERENCES songs ON DELETE CASCADE,
      PRIMARY KEY (playlistId, pos)
    );
  `)
  // Neue Spalten: Danach liest der nächste Scan alle Dateien noch einmal.
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (version < 1) db.exec('ALTER TABLE songs ADD COLUMN copyright TEXT; UPDATE songs SET mtime = 0; PRAGMA user_version = 1')
  if (version < 3) db.exec(`
    ALTER TABLE songs ADD COLUMN mbAlbum TEXT; ALTER TABLE songs ADD COLUMN mbArtist TEXT; ALTER TABLE songs ADD COLUMN mbAlbumArtist TEXT;
    -- Wofür es im Netz kein Bild gab, und geladene Songtexte (NULL: keiner gefunden)
    CREATE TABLE no_image (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
    CREATE TABLE online_lyrics (songId TEXT PRIMARY KEY REFERENCES songs ON DELETE CASCADE, text TEXT, at INTEGER NOT NULL)`)
  // Seit es mehrere Musikordner gibt, stehen volle Pfade in der Datenbank.
  if (version < 2 && musicDir) transaction(db, () => {
    const update = db.prepare('UPDATE songs SET path = ? WHERE id = ?')
    for (const s of db.prepare('SELECT id, path FROM songs').all()) if (!isAbsolute(s.path as string)) update.run(join(musicDir, s.path as string), s.id!)
  })
  if (version < 3) db.exec('PRAGMA user_version = 3')
  if (version < 4) db.exec('ALTER TABLE inbox ADD COLUMN remove INTEGER NOT NULL DEFAULT 1; PRAGMA user_version = 4')
  // Liegen gebliebene Downloads ohne Künstlerangabe noch einmal ansehen
  if (version < 5) db.exec("DELETE FROM inbox_files WHERE state = 'problem'; PRAGMA user_version = 5")
  // Seit Deezer dazugekommen ist, lohnt sich ein neuer Versuch für alles ohne Bild.
  if (version < 6) db.exec('DELETE FROM no_image; PRAGMA user_version = 6')
  // Mitwirkende: Rollen aus den Dateien, was eine Datenbank dazu weiß (NULL: nichts), und alle Künstler je Song.
  if (version < 7) transaction(db, () => db.exec(`
    ALTER TABLE songs ADD COLUMN mbRecording TEXT; ALTER TABLE songs ADD COLUMN tagCredits TEXT; ALTER TABLE songs ADD COLUMN titled INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE song_credits (songId TEXT PRIMARY KEY REFERENCES songs ON DELETE CASCADE, data TEXT, at INTEGER NOT NULL);
    CREATE TABLE song_artists (
      songId TEXT NOT NULL REFERENCES songs ON DELETE CASCADE, ord INTEGER NOT NULL,
      artistId TEXT NOT NULL, name TEXT NOT NULL, joiner TEXT NOT NULL, shown INTEGER NOT NULL,
      PRIMARY KEY (songId, ord)
    );
    CREATE INDEX song_artists_artist ON song_artists (artistId);
    UPDATE songs SET mtime = 0;
    PRAGMA user_version = 7`))
  // Deezer wird jetzt immer gefragt. Alles bisher Unbekannte bekommt einen neuen Versuch.
  if (version < 8) transaction(db, () => db.exec('ALTER TABLE transfer_songs ADD COLUMN deezer TEXT; UPDATE transfer_songs SET searched = 0 WHERE songId IS NULL AND mbAlbum IS NULL; PRAGMA user_version = 8'))
  // Producer, Songwriter und andere hinter den Kulissen. Das Ordnen beim ersten Einlesen füllt die Tabelle.
  if (version < 9) transaction(db, () => db.exec(`
    CREATE TABLE song_people (songId TEXT NOT NULL REFERENCES songs ON DELETE CASCADE, artistId TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY (songId, artistId, role));
    CREATE INDEX song_people_artist ON song_people (artistId);
    PRAGMA user_version = 9`))
  if (version < 10) transaction(db, () => db.exec(`
    ALTER TABLE users ADD COLUMN email TEXT COLLATE NOCASE;
    CREATE UNIQUE INDEX users_email ON users (email) WHERE email IS NOT NULL;
    CREATE TABLE invites (
      id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, note TEXT, createdBy TEXT NOT NULL COLLATE NOCASE,
      created INTEGER NOT NULL, expires INTEGER NOT NULL, usedAt INTEGER, usedBy TEXT
    );
    PRAGMA user_version = 10`))
  // Anzeigename und verbundene Jellyfin-Konten. Das Token liegt verschlüsselt, `pending`: Das Bild muss noch zu Jellyfin.
  if (version < 11) transaction(db, () => db.exec(`
    ALTER TABLE users ADD COLUMN name TEXT;
    CREATE TABLE jellyfin_links (
      username TEXT PRIMARY KEY COLLATE NOCASE REFERENCES users ON DELETE CASCADE,
      url TEXT NOT NULL, userId TEXT NOT NULL, name TEXT NOT NULL, token TEXT NOT NULL,
      tag TEXT, pending INTEGER NOT NULL DEFAULT 0, error TEXT
    );
    PRAGMA user_version = 11`))
  return db
}

/** Alles oder nichts. Der Inhalt muss synchron sein, sonst mischen sich fremde Schreibzugriffe hinein. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export type Value = SQLInputValue
export type Row = Record<string, any>

/** Für Vergleich und Suche: ohne Akzente, klein, einfache Leerzeichen. „Sigur Rós“ findet man auch als „sigur ros“. */
export const norm = (s: string) =>
  s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ß', 'ss').replace(/\s+/g, ' ').trim()
/** Wie `norm`, dazu gerade Striche und Apostrophe. MusicBrainz schreibt „Don’t“ und „One‐X“, Spotify „Don't“ und „One-X“. Nicht für IDs. */
export const loose = (s: string) => norm(s.replace(/[\u2018\u2019\u02bc\u2032`´]/g, "'").replace(/[\u201c-\u201f]/g, '"').replace(/[\u2010-\u2015\u2212]/g, '-'))
/** Sortierung ohne führende Artikel. */
export const sortKey = (s: string) => norm(s).replace(/^(the|a|an|der|die|das) (?=.)/, '')
export const makeId = (prefix: string, ...parts: string[]) =>
  `${prefix}-${createHash('sha1').update(parts.join('\u0000')).digest('hex').slice(0, 16)}`
