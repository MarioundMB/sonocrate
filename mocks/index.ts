import { startDeezer } from './deezer.ts'
import { startJellyfin } from './jellyfin.ts'
import { startLidarr } from './lidarr.ts'
import { startMusicBrainz } from './musicbrainz.ts'
import { startNavidrome } from './navidrome.ts'

await startMusicBrainz(8687)
await startDeezer(8689)
await startJellyfin(8096)
await startNavidrome(4533)
await startLidarr(8686)
console.log('Mocks laufen. Anmelden mit demo/demo (Admin) oder gast/gast.')
