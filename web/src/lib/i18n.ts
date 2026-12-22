import en from '../lang/en'

/**
 * Sprachen der Oberfläche. Der deutsche Text ist zugleich der Schlüssel, fehlt eine Übersetzung, erscheint er.
 * Eine weitere Sprache braucht nur eine Datei wie `lang/en.ts` und einen Eintrag hier.
 */
export const LANGUAGES = { de: { name: 'Deutsch', locale: 'de-DE' }, en: { name: 'English', locale: 'en-GB' } } as const
export type Language = keyof typeof LANGUAGES
const WORDS: Record<Language, Record<string, string>> = { de: {}, en }

const KEY = 'sonocrate.sprache'
const known = (s: unknown): s is Language => typeof s === 'string' && Object.hasOwn(LANGUAGES, s)
const read = (): Language | null => {
  try { const s = localStorage.getItem(KEY); return known(s) ? s : null } catch { return null }
}
/** Hat jemand auf diesem Gerät selbst gewählt? Sonst gilt die Sprache des Servers, dann die des Geräts. */
export const chosen = read()
const guess = (): Language => {
  if (typeof document === 'undefined') return 'de'
  return navigator.languages.map((l) => l.slice(0, 2).toLowerCase()).find(known) ?? 'en'
}
export const language: Language = chosen ?? guess()
export const locale = LANGUAGES[language].locale
if (typeof document !== 'undefined') document.documentElement.lang = language

/** Viele Texte entstehen schon beim Laden der Seite, deshalb lädt sie danach neu. */
export function setLanguage(next: Language): void {
  try { localStorage.setItem(KEY, next) } catch { /* Ohne Speicher bleibt es bei der Sprache des Geräts. */ return }
  if (next !== language) location.reload()
}
/** Übernimmt die Sprache des Servers, solange hier niemand selbst gewählt hat. */
export function followServer(s: unknown): void {
  if (!chosen && known(s) && s !== language && read() === null) setLanguage(s)
}

/** Kommazahlen, wie sie hier geschrieben werden */
export const comma = (n: string | number) => (language === 'de' ? String(n).replace('.', ',') : String(n))

const fill = (s: string, args: unknown[]) => s.replace(/\{(\d)\}/g, (_, i) => { const v = args[Number(i)]; return v === null || v === undefined || typeof v === 'boolean' ? '' : String(v) })
/**
 * Übersetzt einen deutschen Text. `{0}`, `{1}` stehen für die weiteren Angaben.
 * Hinter `|` steht, was gemeint ist, wenn ein deutsches Wort zwei Übersetzungen braucht: „Künstler|mehrere“.
 */
export const tr = (text: string, ...args: unknown[]): string => fill(WORDS[language][text] ?? text.split('|')[0]!, args)

/** Meldungen vom Server sind deutsch und enthalten oft Namen. Die Muster dafür sind Einträge mit Platzhaltern. */
let patterns: [RegExp, string][] | undefined
export function trServer(text: string, words = WORDS[language]): string {
  if (words[text]) return words[text]
  patterns ??= Object.entries(words).filter(([k]) => k.includes('{0}') && k.replace(/\{\d\}|[^\p{L}]/gu, '').length > 5)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([k, v]) => [new RegExp(`^${k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d\}/g, '(.+?)')}$`, 's'), v])
  for (const [re, to] of patterns) { const m = re.exec(text); if (m) return fill(to, m.slice(1).map((x) => words[x] ?? x)) }
  return text
}
