import { useState } from 'react'
import { isLost, probe, useOffline } from '../lib/net'
import { change, useSettings } from '../lib/settings'
import { toast } from '../lib/ui'
import { tr } from '../lib/i18n'

/**
 * Online oder offline. Die Kabel liegen fest an beiden Enden des Schalters, die Kugel ist nur das Guckloch:
 * Das Bild darin fährt genau gegenläufig, deshalb sieht man immer das Stück, über dem sie gerade steht.
 */
export function ConnectionSwitch() {
  const offline = useOffline()
  const forced = useSettings((s) => s.offline)
  const [trying, setTrying] = useState(false)
  const flip = async () => {
    if (trying) return
    if (!offline) return change({ offline: true })
    change({ offline: false })
    setTrying(true)
    await probe()
    setTrying(false)
    if (isLost()) toast(tr('Dein Server ist gerade nicht zu erreichen'))
  }
  return (
    <div className="line-row">
      <span><b>{offline ? tr('Offline') : tr('Online')}</b>
        <small role="status">{trying ? tr('Verbinde…') : !offline ? tr('Deine ganze Musik ist da.') : forced ? tr('Nur deine Downloads.') : tr('Server nicht zu erreichen.')}</small></span>
      <button className="toggle line" role="switch" aria-checked={!offline} aria-label={tr('Online')} onClick={() => void flip()}>
        <i>
          <svg viewBox="0 0 76 44" width="76" height="44" aria-hidden="true" fill="none" strokeLinecap="round">
            <g className="torn">
              <path className="sheath" d="M-2 31C6 31 8 23 15 21M37.4 11.4C34 14 34 22 29 24" />
              <path className="wire" d="M15 21l4.5-4M15 21l5.5-.5M15 21l4 3.5M29 24l-4.5-2.5M29 24l-5 2.5M29 24l-1.5 5" />
              <path className="spark" d="M22 14.5V10M17.5 14L15 10.5M26.5 14L29 10.5" />
            </g>
            <g className="whole">
              <path className="sheath" d="M38 33C43 31 43 22 49 22M59 22C66 22 66 14 78 14" />
              <path className="plug" d="M48.5 22h11" />
              <path className="seam" d="M54 18.5v7" />
            </g>
          </svg>
        </i>
      </button>
    </div>
  )
}
