/** Fragt das echte MusicBrainz und prüft, ob die Antworten noch zur Oberfläche passen. Aufruf: npx tsx scripts/musicbrainz-live.ts */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MusicBrainz } from '../server/musicbrainz.ts'
import { Store } from '../server/store.ts'

const store = new Store(mkdtempSync(join(tmpdir(), 'mb-')))
const mb = new MusicBrainz(store, 'https://musicbrainz.org')
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

const id = await mb.find('Portishead', same)
const artist = await mb.artist(id)
console.log(artist.name, artist.type, artist.country, artist.from, `${artist.groups.length} Veröffentlichungen`, artist.groups.map((g) => `${g.year} ${g.kind} ${g.title}`).slice(0, 12))
assert.equal(artist.name, 'Portishead')
const dummy = artist.groups.find((g) => g.title === 'Dummy' && g.kind === 'album')
assert.ok(dummy, 'Album „Dummy“ fehlt')
assert.equal(dummy.year, 1994)
const album = await mb.album(dummy.id)
console.log(album.artist, album.title, album.date, album.label, album.discs.map((d) => d.tracks.slice(0, 3)))
assert.ok(album.discs[0]!.tracks.length >= 10)
assert.ok(album.discs[0]!.tracks[0]!.seconds! > 200)
const image = await fetch(dummy.cover)
console.log('Cover', image.status, image.headers.get('content-type'))
assert.ok(image.ok)
store.close()
