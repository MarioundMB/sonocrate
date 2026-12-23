import { useState } from 'react'
import { coverUrl } from '../lib/api'

/** Profilbild oder, wenn es keins gibt oder es gerade nicht lädt, der Anfangsbuchstabe */
export function Avatar({ of }: { of: { username: string; name?: string | null; picture?: string | null } }) {
  const [broken, setBroken] = useState<string>()
  const url = coverUrl(of.picture ?? undefined, 320)
  return (
    <span className="avatar" aria-hidden="true">
      {url && broken !== url ? <img src={url} alt="" onError={() => setBroken(url)} /> : (of.name || of.username)[0]?.toUpperCase()}
    </span>
  )
}
