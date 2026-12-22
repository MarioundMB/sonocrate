import { language, LANGUAGES, setLanguage, tr, type Language } from '../lib/i18n'

/** Jede Sprache steht in ihrer eigenen Schreibweise da. So findet sie auch, wer gerade die falsche sieht. */
export const LanguagePicker = () => (
  <div className="segmented languages" role="group" aria-label={tr('Sprache')}>
    {(Object.keys(LANGUAGES) as Language[]).map((l) => <button type="button" key={l} lang={l} aria-pressed={l === language} onClick={() => setLanguage(l)}>{LANGUAGES[l].name}</button>)}
  </div>
)
