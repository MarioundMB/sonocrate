import { isLanguage as known, LANGUAGES, type Language } from './languages'

export { LANGUAGES, type Language }
type Words = Record<string, string>
/**
 * Der deutsche Text ist zugleich der Schlüssel, fehlt eine Übersetzung, erscheint er.
 * Eine weitere Sprache braucht nur eine Datei wie `lang/en.ts` und je einen Eintrag in `languages.ts` und hier.
 */
const FILES: Record<Exclude<Language, 'de'>, () => Promise<{ default: Words }>> = {
  en: () => import('../lang/en'), es: () => import('../lang/es'), fr: () => import('../lang/fr'), it: () => import('../lang/it'),
  nl: () => import('../lang/nl'), pl: () => import('../lang/pl'), pt: () => import('../lang/pt'), ro: () => import('../lang/ro'),
}

const KEY = 'sonocrate.sprache'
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
/** Nur die eigene Sprache wird geladen, und zwar bevor irgendetwas anderes startet. Viele Texte entstehen schon beim Laden der Seite. */
const WORDS: Words = language === 'de' ? {} : await FILES[language]().then((m) => m.default, () => ({}))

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
const POINT = (1.5).toLocaleString(locale)[1]!
export const comma = (n: string | number) => String(n).replace('.', POINT)

const RULES = new Intl.PluralRules(locale)
/** Polnisch, Rumänisch und andere brauchen je nach Zahl andere Wörter. Links von `||` steht die Form für wenige, rechts die für den Rest. */
function form(s: string, args: unknown[], rules: Intl.PluralRules) {
  const [few, rest] = s.split('||')
  if (rest === undefined) return s
  const n = args.find((a) => a !== '' && Number.isFinite(Number(a)))
  return rules.select(Number(n)) === 'few' ? few! : rest
}
export const fill = (s: string, args: unknown[], rules = RULES) => form(s, args, rules).replace(/\{(\d)\}/g, (_, i) => { const v = args[Number(i)]; return v === null || v === undefined || typeof v === 'boolean' ? '' : String(v) })
/**
 * Übersetzt einen deutschen Text. `{0}`, `{1}` stehen für die weiteren Angaben.
 * Hinter `|` steht, was gemeint ist, wenn ein deutsches Wort zwei Übersetzungen braucht: „Künstler|mehrere“.
 */
export const tr = (text: string, ...args: unknown[]): string => fill(WORDS[text] ?? text.split('|')[0]!, args)

/** Meldungen vom Server sind deutsch und enthalten oft Namen. Die Muster dafür sind Einträge mit Platzhaltern. */
const PATTERNS = new WeakMap<Words, [RegExp, string][]>()
export function trServer(text: string, words = WORDS): string {
  if (words[text]) return words[text]
  const patterns = PATTERNS.get(words) ?? Object.entries(words).filter(([k]) => k.includes('{0}') && k.replace(/\{\d\}|[^\p{L}]/gu, '').length > 5)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([k, v]) => [new RegExp(`^${k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d\}/g, '(.+?)')}$`, 's'), v] as [RegExp, string])
  PATTERNS.set(words, patterns)
  for (const [re, to] of patterns) { const m = re.exec(text); if (m) return fill(to, m.slice(1).map((x) => words[x] ?? x)) }
  return text
}
