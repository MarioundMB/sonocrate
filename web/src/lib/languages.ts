/** Sprachen der Oberfläche, jede in ihrer eigenen Schreibweise. Auch der Server prüft damit, was er sich merken darf. */
export const LANGUAGES = {
  de: { name: 'Deutsch', locale: 'de-DE' },
  en: { name: 'English', locale: 'en-GB' },
  es: { name: 'Español', locale: 'es-ES' },
  fr: { name: 'Français', locale: 'fr-FR' },
  it: { name: 'Italiano', locale: 'it-IT' },
  nl: { name: 'Nederlands', locale: 'nl-NL' },
  pl: { name: 'Polski', locale: 'pl-PL' },
  pt: { name: 'Português', locale: 'pt-PT' },
  ro: { name: 'Română', locale: 'ro-RO' },
} as const
export type Language = keyof typeof LANGUAGES
export const isLanguage = (s: unknown): s is Language => typeof s === 'string' && Object.hasOwn(LANGUAGES, s)
