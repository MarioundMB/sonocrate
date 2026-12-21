import { change } from './settings'
import { player } from './player'
import { queryClient, rememberMe } from './queries'
import { rememberLogin } from './server'
import { useUi } from './ui'

/** Zurück zur Anmeldung. Die Login-Seite leert danach den Datenspeicher. */
export function endSession() {
  player.reset()
  rememberLogin(null)
  rememberMe(null)
  // Sonst käme niemand mehr hinein.
  change({ offline: false })
  useUi.setState({ stars: {}, menu: null, panel: null, fullscreen: false })
  queryClient.setQueryData(['me'], null)
}
