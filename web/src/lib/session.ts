import { player } from './player'
import { queryClient } from './queries'
import { rememberLogin } from './server'
import { useUi } from './ui'

/** Zurück zur Anmeldung. Die Login-Seite leert danach den Datenspeicher. */
export function endSession() {
  player.reset()
  rememberLogin(null)
  useUi.setState({ stars: {}, menu: null, panel: null, fullscreen: false })
  queryClient.setQueryData(['me'], null)
}
