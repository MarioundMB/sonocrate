import { ArrowDownToLine, CircleCheck } from 'lucide-react'
import { download, remove, useDownloads, type DownloadList } from '../lib/offline'
import { tr } from '../lib/i18n'

/** Lädt eine Liste aufs Gerät, zeigt den Fortschritt und entfernt sie wieder. */
export function DownloadButton({ list }: { list: Omit<DownloadList, 'at'> }) {
  const saved = useDownloads((s) => s.lists.some((l) => l.key === list.key))
  const have = useDownloads((s) => s.have)
  if (!list.songs.length) return null
  const done = list.songs.filter((s) => have.has(s.id)).length
  const complete = saved && done === list.songs.length
  const part = done / list.songs.length
  return (
    <button
      className={`icon-btn download ${complete ? 'on' : ''}`}
      aria-label={complete ? tr('Heruntergeladen. Tippen zum Entfernen') : saved ? tr('Lädt herunter, {0} von {1}. Tippen zum Abbrechen', done, list.songs.length) : tr('Herunterladen')}
      onClick={() => {
        if (!saved) return void download(list)
        if (confirm(complete ? tr('„{0}“ vom Gerät entfernen? Auf dem Server bleibt alles.', list.title) : tr('Herunterladen von „{0}“ abbrechen?', list.title))) void remove(list.key)
      }}
    >
      {saved && !complete
        ? <svg className="ring" width={26} height={26} viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="11" /><circle cx="13" cy="13" r="11" pathLength={1} strokeDasharray={`${part} 1`} /><rect x="9.5" y="9.5" width="7" height="7" rx="1.5" /></svg>
        : complete ? <CircleCheck size={26} /> : <ArrowDownToLine size={26} />}
    </button>
  )
}
