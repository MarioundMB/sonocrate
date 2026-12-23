import { Globe } from 'lucide-react'
import { language, LANGUAGES, setLanguage, tr, type Language } from '../lib/i18n'

/** Jede Sprache steht in ihrer eigenen Schreibweise da. So findet sie auch, wer gerade die falsche sieht. */
export const LanguagePicker = () => (
  <span className="language">
    <Globe size={18} aria-hidden="true" />
    <select value={language} aria-label={tr('Sprache')} onChange={(e) => setLanguage(e.target.value as Language)}>
      {(Object.keys(LANGUAGES) as Language[]).map((l) => <option key={l} value={l} lang={l}>{LANGUAGES[l].name}</option>)}
    </select>
  </span>
)
