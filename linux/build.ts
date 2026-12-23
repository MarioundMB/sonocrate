/**
 * Schreibt `qml/i18n.js` und `qml/icons.js` für die Linux-App. Aufruf: `npm run build:linux`.
 * Die Übersetzungen kommen aus der Web-App (`web/src/lang`), Eigenes steht in `texts.ts`.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as lucide from 'lucide-react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LANGUAGES } from '../web/src/lib/languages'
import { OWN, SERVER } from './texts'

const here = import.meta.dirname
const qml = join(here, 'qml')
export const files = () => readdirSync(qml, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.qml'))

/** Alle Texte, die in der App durch `tr("…")` laufen */
export function texts(): string[] {
  const found = new Set<string>(SERVER)
  for (const f of files()) for (const m of readFileSync(join(qml, f), 'utf8').matchAll(/\btr\("((?:[^"\\]|\\.)*)"/g)) found.add(m[1]!)
  // Meldungen in Client.qml stehen hinter einer Bedingung
  found.add('Fehler {0}')
  return [...found].sort()
}

export async function words(): Promise<Record<string, Record<string, string>>> {
  const out: Record<string, Record<string, string>> = {}
  for (const l of Object.keys(LANGUAGES).filter((x) => x !== 'de')) {
    const web = ((await import(`../web/src/lang/${l}.ts`)) as { default: Record<string, string> }).default
    out[l] = Object.fromEntries(texts().flatMap((t) => { const s = OWN[t]?.[l] ?? web[t]; return s === undefined ? [] : [[t, s]] }))
  }
  return out
}

export async function i18n(): Promise<string> {
  const names = Object.fromEntries(Object.entries(LANGUAGES).map(([k, v]) => [k, v.name]))
  return `.pragma library
// Erzeugt von linux/build.ts, nicht von Hand ändern.
var languages = ${JSON.stringify(names, null, 1)}
var words = ${JSON.stringify(await words(), null, 1)}
function known(l) { return languages[l] !== undefined }
/** Form für wenige. Nur Polnisch und Rumänisch unterscheiden sie. */
function few(l, n) {
    if (l === "pl") return n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14)
    return l === "ro" && (n === 0 || n !== 1 && n % 100 >= 1 && n % 100 <= 19)
}
function translate(l, text, args) {
    var s = words[l] && words[l][text] !== undefined ? words[l][text] : text.split("|")[0]
    var forms = s.split("||")
    if (forms.length > 1) s = few(l, Number(args[0])) ? forms[0] : forms[1]
    return s.replace(/\\{(\\d)\\}/g, function (_, i) { return args[i] === undefined || args[i] === null ? "" : String(args[i]) })
}
`
}

const pascal = (s: string) => s.replace(/(^|-)(\w)/g, (_, _a, c: string) => c.toUpperCase())
export function icons(): string {
  const used = new Set<string>()
  for (const f of files()) {
    const text = readFileSync(join(qml, f), 'utf8')
    for (const m of text.matchAll(/\b(?:icon|name|glyph):\s*([^;}\n]*)/g)) for (const s of m[1]!.matchAll(/"([a-z][a-z0-9-]*)"/g)) if (pascal(s[1]!) in lucide) used.add(s[1]!)
  }
  const inner = Object.fromEntries([...used].sort().map((n) => [n, renderToStaticMarkup(createElement((lucide as unknown as Record<string, lucide.LucideIcon>)[pascal(n)]!)).replace(/^<svg[^>]*>|<\/svg>$/g, '')]))
  return `.pragma library
// Erzeugt von linux/build.ts, nicht von Hand ändern. Linien: Lucide (ISC-Lizenz).
var lines = ${JSON.stringify(inner, null, 1)}
var logo = '<g transform="translate(-4 -3.6) scale(1)"><path d="M5 5h6v10.25H5zM12.5 2h6v13.25h-6z"/><path d="M21 4h6v11.3h-6z" transform="rotate(12 24 21)"/><path d="M2.75 16.75h26.5v3.5H2.75zM2.75 23.75h26.5V28q0 1.25-1.25 1.25H4Q2.75 29.25 2.75 28z"/></g>'
function svg(name, color, full) {
    // Qt schreibt Durchsichtiges als #aarrggbb, das kennt SVG nicht
    var c = color.length === 9 ? "#" + color.slice(3) : color
    var s
    if (name === "logo") s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2.5 30 30" fill="' + c + '">' + logo + '</svg>'
    else if (name === "ring") s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="' + c + '"><path fill-rule="evenodd" d="M-1-1h102v102H-1zM50 0a50 50 0 1 0 0 100a50 50 0 1 0 0-100z"/></svg>'
    else s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="' + (full ? c : "none") + '" stroke="' + c + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (lines[name] || "") + '</svg>'
    return "data:image/svg+xml;utf8," + encodeURIComponent(s)
}
`
}

if (process.argv[1] === import.meta.filename) {
  writeFileSync(join(qml, 'i18n.js'), await i18n())
  writeFileSync(join(qml, 'icons.js'), icons())
  const all = await words()
  for (const [l, w] of Object.entries(all)) { const missing = texts().filter((t) => w[t] === undefined); if (missing.length) console.log(l, 'fehlt:', missing) }
}
