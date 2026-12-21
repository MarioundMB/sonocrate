import { startLidarr } from './lidarr.ts'
import { startMusicBrainz } from './musicbrainz.ts'
import { startNavidrome } from './navidrome.ts'

await startMusicBrainz(8687)
await startNavidrome(4533)
await startLidarr(8686)
console.log('Mocks laufen. Anmelden mit demo/demo (Admin) oder gast/gast.')
