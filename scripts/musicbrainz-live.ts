/** Fragt das echte MusicBrainz und prüft, ob die Antworten noch zur Oberfläche passen. Aufruf: npx tsx scripts/musicbrainz-live.ts */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { artistNames, plainTitle } from '../server/library/transfers.ts'
import { MusicBrainz } from '../server/musicbrainz.ts'
import { webSources } from '../server/web-sources.ts'
import { Store } from '../server/store.ts'

const store = new Store(mkdtempSync(join(tmpdir(), 'mb-')))
const mb = new MusicBrainz(store, 'https://musicbrainz.org')
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

// Bei GitHub teilen sich viele eine IP-Adresse. Ist sie gerade gesperrt, hilft nur Geduld.
async function patient<T>(what: () => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) {
    try { return await what() } catch (err) {
      // 502: kurzer Aussetzer im Netz, 503: zu viele Anfragen
      if (n === 12 || ![502, 503].includes((err as { status?: number }).status ?? 0)) throw err
      await new Promise((r) => setTimeout(r, 5000 + Math.random() * 10_000))
    }
  }
}

const looseTitle = (a: string, b: string) => plainTitle(a) === plainTitle(b)
async function lookup(artist: string, title: string, album: string) {
  const hit = await patient(() => mb.albumOf({ title, artists: artistNames(artist), album: album || undefined, albumArtists: artistNames(artist) }, looseTitle))
  console.log(`${hit ? '+' : '-'} ${artist} – ${title} [${album}] → ${hit ? `${hit.artist} / ${hit.title}` : 'nicht gefunden'}`)
  return !!hit
}
// Eigene Liste statt der festen Prüfung
if (process.env.SONGS?.trim()) {
  let found = 0
  const songs = process.env.SONGS.split(';').map((x) => x.split('|').map((y) => y.trim())).filter((x) => x.length >= 2)
  for (const [artist = '', title = '', album = ''] of songs) if (await lookup(artist, title, album)) found++
  console.log(`${found} von ${songs.length} gefunden`)
  store.close()
  process.exit()
}

const id = await patient(() => mb.find('Portishead', same))
const artist = await patient(() => mb.artist(id))
console.log(artist.name, artist.type, artist.country, artist.from, `${artist.groups.length} Veröffentlichungen`, artist.groups.map((g) => `${g.year} ${g.kind} ${g.title}`).slice(0, 12))
assert.equal(artist.name, 'Portishead')
const dummy = artist.groups.find((g) => g.title === 'Dummy' && g.kind === 'album')
assert.ok(dummy, 'Album „Dummy“ fehlt')
assert.equal(dummy.year, 1994)
const album = await patient(() => mb.album(dummy.id))
console.log(album.artist, album.title, album.date, album.label, album.discs.map((d) => d.tracks.slice(0, 3)))
assert.ok(album.discs[0]!.tracks.length >= 10)
assert.ok(album.discs[0]!.tracks[0]!.seconds! > 200)
const image = await fetch(dummy.cover)
console.log('Cover', image.status, image.headers.get('content-type'))
assert.ok(image.ok)

// Bilder und Songtexte, wie die Bibliothek sie holt. Vom Text landet nur die Länge im Protokoll.
const web = webSources(mb, { coverart: 'https://coverartarchive.org', lrclib: 'https://lrclib.net' }, async () => undefined)
const cover = await patient(() => web.albumImage({ title: 'Dummy', artist: 'Portishead' }))
const face = await patient(() => web.artistImage({ name: 'Portishead' }))
const text = await web.lyrics({ title: 'Glory Box', artist: 'Portishead', album: 'Dummy', seconds: 306 })
console.log('Albumcover', cover?.length, 'Künstlerbild', face?.length, 'Songtext', text?.split('\n').length, 'Zeilen, mit Zeiten:', /^\[\d/.test(text ?? ''))
assert.ok(cover && face && text)

// Auswahl beim Berichtigen eines Covers
const choice = await patient(() => web.options({ kind: 'album', title: 'Dummy', artist: 'Portishead' }))
console.log('Auswahl', choice.length, choice.slice(0, 5).map((o) => `${o.key.split(':')[0]} ${o.title} (${o.note})`))
assert.ok(choice.length > 3 && (await web.pick(choice[0]!.key)))
const faces = await patient(() => web.options({ kind: 'artist', title: 'Portishead', artist: 'Portishead' }))
console.log('Künstlerbilder', faces.map((o) => `${o.key.split(':')[0]} ${o.title} (${o.note})`))
assert.ok(faces.length && (await web.pick(faces[0]!.key)))

// Wer sich umbenannt hat, muss auch unter dem alten Namen zu finden sein
for (const old of ['TJ_beastboy', 'Beastboy', 'Snoop Lion']) {
  const who = await patient(() => mb.find(old, same)).catch((err) => { if (err.status !== 404) throw err; return null })
  const all = who ? await patient(() => mb.names(who)) : []
  console.log(`${old}: ${who ?? 'unbekannt'}`, all.slice(0, 25))
  if (who && old === 'TJ_beastboy') console.log((await patient(() => mb.artist(who))).groups.map((g) => `${g.year} ${g.kind} ${g.title}`).slice(0, 40))
}

// Album zu einem Song, wie beim Übertragen von Playlists
const loose = (a: string, b: string) => plainTitle(a) === plainTitle(b)
for (const [title, artist, album, expected] of [
  ['Glory Box', 'Portishead', undefined, 'Dummy'], ['Mr. Brightside', 'The Killers', 'Hot Fuss (Deluxe Edition)', 'Hot Fuss'],
  ['Blinding Lights', 'The Weeknd', 'Blinding Lights', 'After Hours'], ['99 Luftballons', 'Nena', '99 Luftballons', null], ['EARFQUAKE', 'Tyler, The Creator', 'IGOR', 'IGOR'],
] as const) {
  const hit = await patient(() => mb.albumOf({ title, artists: artistNames(artist), album, albumArtists: artistNames(artist) }, loose))
  console.log(`${artist} – ${title}: ${hit?.artist} / ${hit?.title}${expected && hit?.title !== expected ? `  (erwartet: ${expected})` : ''}`)
  assert.ok(hit)
}
// Schreibweisen von Spotify, die bei MusicBrainz anders aussehen. Kleine Künstler darf es dort nicht geben.
for (const [title, artist, album, albumArtist] of [
  ["Don't Stay", 'Linkin Park', 'Meteora (Bonus Edition)', ''], ['Animal I Have Become', 'Three Days Grace', 'One-X', ''], ['Change My Life', 'Ashes Remain', "What I've Become", ''],
  ['Fighting Myself', 'Linkin Park', 'Meteora 20th Anniversary Edition', ''], ['The Diary Of Jane', 'Breaking Benjamin', 'Shallow Bay: The Best Of Breaking Benjamin (Explicit)', ''],
  ['The Kill', 'Thirty Seconds To Mars', 'A Beautiful Lie', ''], ['Junge', 'Die Ärzte', 'Jazz ist anders', ''], ['FEEL NOTHING', 'The Plot In You', 'DISPOSE', ''], ['Falling Apart', 'Papa Roach', 'F.E.A.R. (Deluxe Edition)', ''],
  ['Break The Silence', 'Nevertel, Sleep Theory', 'Start Again', 'Nevertel'], ['DArkSide', 'Bring Me The Horizon', 'POST HUMAN: NeX GEn', ''], ['Smoke', 'Punched Orange', 'ALL THE SMOKE INSIDE', ''], ['Same Sky', 'DEADLUVE', 'Same Sky', ''],
] as const) {
  const hit = await patient(() => mb.albumOf({ title, artists: artistNames(artist), album, albumArtists: artistNames(albumArtist || artist) }, loose))
  console.log(`Spotify: ${artist} – ${title} [${album}] → ${hit ? `${hit.artist} / ${hit.title}` : 'nicht gefunden'}`)
}
store.close()
