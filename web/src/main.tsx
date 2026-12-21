import '@fontsource-variable/figtree'
import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App'
import { startOffline } from './lib/offline'
import { queryClient } from './lib/queries'
import { findRoute, isApp } from './lib/server'
import './styles.css'

startOffline()
// Kurz abwarten, ob es direkt geht. Im Heimnetz dauert das ein paar Millisekunden.
if (isApp) await Promise.race([findRoute(), new Promise((r) => setTimeout(r, 600))])
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)

if (isApp) void import('./lib/native')
else if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js')
