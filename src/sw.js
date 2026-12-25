// Keeps the game's files so that it starts without a network. A new version is fetched as a whole, then takes over at
// the next start.
const CACHE = 'kye-web-' + BUILD;

self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(FILES.map(f => new Request(f, { cache: f.startsWith('assets/') ? 'default' : 'reload' })));
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('kye-web-') && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const { request } = e, home = new URL('./', self.location), url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== home.origin || !url.pathname.startsWith(home.pathname)) return;
  const name = url.pathname.slice(home.pathname.length);
  if (name.startsWith('api/')) return;
  const page = name === '' || name === 'index.html';
  if (!page && !FILES.includes(name)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(page ? './' : name) || fetch(request);
  })());
});
