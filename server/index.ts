import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'

const cfg = loadConfig()
const app = await buildApp(cfg)
await app.listen({ port: cfg.port, host: '0.0.0.0' })
console.log(`Sonocrate läuft auf Port ${cfg.port} (Musik: ${cfg.ownLibrary ? 'eigene Bibliothek' : cfg.navidromeUrl}, Lidarr: ${cfg.lidarr ? 'an' : 'aus'})`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => app.close().then(() => process.exit(0)))
