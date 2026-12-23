import { globSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import en from '../web/src/lang/en.ts'
import { trServer } from '../web/src/lib/i18n.ts'
import { EQ_PRESETS } from '../web/src/lib/settings.ts'

const texts = (glob: string) => globSync(glob).map((f) => readFileSync(f, 'utf8'))
const plain = (s: string) => s.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1')
const numbered = (s: string) => { let i = 0; return s.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, () => `{${i++}}`) }
const holes = (s: string) => [...s.matchAll(/\{\d\}/g)].map((m) => m[0]).sort().join()

describe('Übersetzung', () => {
  it('kennt jeden Text der Oberfläche', () => {
    const keys = texts('web/src/**/*.{ts,tsx}').flatMap((s) => [...s.matchAll(/\btr\('((?:[^'\\]|\\.)*)'/g)].map((m) => plain(m[1]!)))
    expect(keys.length).toBeGreaterThan(500)
    expect([...new Set([...keys, ...Object.keys(EQ_PRESETS)])].filter((k) => !(k in en))).toEqual([])
  })
  it('verliert keinen Platzhalter', () => {
    expect(Object.entries(en).filter(([k, v]) => holes(k) !== holes(v)).map(([k]) => k)).toEqual([])
  })
  it('kennt die Meldungen des Servers', () => {
    const found = texts('server/**/*.ts').flatMap((s) => [...s.matchAll(/(?:HttpError\(\d+, |(?:User|Source|Lidarr|Discover|Device|Speaker|Jellyfin)Error\(|note: |keep\()(?:'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`)/g)].map((m) => m[1] ?? numbered(m[2]!)))
      .filter((s) => /\p{Lu}.*\p{L}{3}/u.test(s) && / /.test(s))
    expect(found.length).toBeGreaterThan(60)
    expect([...new Set(found)].filter((s) => trServer(s.replace(/\{(\d)\}/g, 'X$1'), en) === s.replace(/\{(\d)\}/g, 'X$1'))).toEqual([])
  })
  it('setzt Namen aus Meldungen wieder ein', () => {
    expect(trServer('MusicBrainz kennt „Lună plină“ nicht', en)).toBe('MusicBrainz doesn’t know “Lună plină”')
    expect(trServer('Dieser Ordner liegt in /media/musik und ist damit schon dabei', en)).toBe('This folder is inside /media/musik and therefore already included')
    expect(trServer('ENOENT: no such file', en)).toBe('ENOENT: no such file')
  })
})
