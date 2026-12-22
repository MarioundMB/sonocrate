import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

const api = process.env.API_URL ?? 'http://127.0.0.1:4600'

export default defineConfig(({ mode }) => ({
  root: 'web',
  plugins: [react()],
  build: { outDir: mode === 'app' ? '../dist/app' : '../dist/web', emptyOutDir: true },
  server: { host: true, port: 5173, proxy: { '/api': api } },
  test: { root: '.', include: ['tests/**/*.test.ts'], testTimeout: 20_000 },
}))
