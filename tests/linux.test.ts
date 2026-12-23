import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { i18n, icons, texts, words } from '../linux/build'
import { LANGUAGES } from '../web/src/lib/languages'

const file = (name: string) => readFileSync(join(import.meta.dirname, '../linux/qml', name), 'utf8')

test('die erzeugten Dateien der Linux-App sind aktuell (sonst: npm run build:linux)', async () => {
  expect(file('i18n.js')).toBe(await i18n())
  expect(file('icons.js')).toBe(icons())
})

test('jeder Text der Linux-App hat eine Übersetzung in jeder Sprache', async () => {
  for (const [l, list] of Object.entries(await words()))
    expect(texts().filter((t) => !list[t]), l).toEqual([])
})

test('Mehrzahl wie in der Web-App', async () => {
  const few = new Function(`${(await i18n()).replace('.pragma library', '')}; return few`)() as (l: string, n: number) => boolean
  for (const l of ['pl', 'ro'] as const) {
    const rules = new Intl.PluralRules(LANGUAGES[l].locale)
    for (let n = 0; n < 250; n++) expect(few(l, n), `${l} ${n}`).toBe(rules.select(n) === 'few')
  }
})

test('Anmelde-Token stehen nie in einer Adresse', () => {
  const client = file('Client.qml')
  expect(client).toContain('"&auth=" + encodeURIComponent(mediaToken)')
  expect(client).not.toMatch(/auth="? ?\+ ?(encodeURIComponent\()?token/)
})
