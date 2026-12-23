import { globSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import en from '../web/src/lang/en.ts'
import { fill, trServer } from '../web/src/lib/i18n.ts'
import { LANGUAGES } from '../web/src/lib/languages.ts'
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
  it('ist in jeder Sprache vollständig', async () => {
    const others = Object.keys(LANGUAGES).filter((l) => l !== 'de' && l !== 'en')
    expect(globSync('web/src/lang/*.ts')).toHaveLength(others.length + 1)
    for (const l of others) {
      const words = (await import(`../web/src/lang/${l}.ts`)).default as Record<string, string>
      expect(Object.keys(en).filter((k) => !words[k]?.trim()), l).toEqual([])
      expect(Object.keys(words).filter((k) => !(k in en)), l).toEqual([])
      // Beide Wortformen brauchen ihre Platzhalter, und Leerzeichen am Rand halten Sätze auseinander.
      expect(Object.entries(words).filter(([k, v]) => v.split('||').some((f) => holes(k) !== holes(f)) || /^ /.test(k) !== /^ /.test(v)).map(([k]) => k), l).toEqual([])
      expect(trServer('MusicBrainz kennt „Lună plină“ nicht', words), l).toMatch(/MusicBrainz.*Lună plină/)
    }
  })
  it('wählt die Wortform nach der Zahl', () => {
    const [pl, ro] = [new Intl.PluralRules('pl'), new Intl.PluralRules('ro')]
    expect([2, 5, 12, 22, 25].map((n) => fill('{0} utwory||{0} utworów', [n], pl))).toEqual(['2 utwory', '5 utworów', '12 utworów', '22 utwory', '25 utworów'])
    expect([3, 19, 20, 103].map((n) => fill('{0} melodii||{0} de melodii', [n], ro))).toEqual(['3 melodii', '19 melodii', '20 de melodii', '103 melodii'])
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
