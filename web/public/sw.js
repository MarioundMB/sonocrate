// Hält nur die App-Hülle vor. /api (Musik, Cover, Daten) geht immer ans Netz.
const CACHE = 'plattenkiste-v1'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  ),
)
const store = async (req, res) => {
  if (res.ok) (await caches.open(CACHE)).put(req, res.clone())
  return res
}
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return
  if (e.request.mode === 'navigate')
    e.respondWith(fetch(e.request).then((r) => store('/', r)).catch(() => caches.match('/')))
  else if (url.pathname.startsWith('/assets/'))
    e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request).then((r) => store(e.request, r))))
})
