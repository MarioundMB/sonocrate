import { ChevronLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { tr } from '../lib/i18n'

/** Titel mit Pfeil zurück zu den Einstellungen. Wer von dort kam, geht im Verlauf zurück, sonst entstünde eine Schleife. */
export function BackHead({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const fromList = (useLocation().state as { list?: boolean } | null)?.list
  return (
    <header className="back-head">
      <button className="icon-btn" aria-label={tr('Zurück zu den Einstellungen')} onClick={() => (fromList ? navigate(-1) : navigate('/einstellungen', { replace: true }))}><ChevronLeft size={26} /></button>
      <h1>{children}</h1>
    </header>
  )
}
