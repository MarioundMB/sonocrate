import { startLidarr } from './lidarr.ts'
import { makeMusic } from './music.ts'
import { startNavidrome } from './navidrome.ts'

makeMusic('.data-mock/musik')
await startNavidrome(4533)
await startLidarr(8686)
console.log('Testmusik liegt in .data-mock/musik. Beim ersten Start legst du selbst einen Admin an.')
