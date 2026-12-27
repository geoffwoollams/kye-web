// Keeps the game's files so that it starts without a network, and starts the newest version when there is one.
const CACHE = 'kye-web-' + BUILD;
const WAIT = 1000, LOAD = 4000; // ms: for the site's answer, and then for a newer version's files

self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(FILES.map(f => new Request(f, { cache: f.startsWith('assets/') ? 'default' : 'reload' })));
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('kye-web-') && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

// The page as the site has it now. A newer one counts only once its program is here too.
async function newest(old, found) {
  const page = await fetch('./', { cache: 'no-cache' }), text = await page.clone().text();
  if (!page.ok || !text.includes('assets/main-')) throw new Error('not the game');
  if (text === await old.clone().text()) return page;
  found();
  await Promise.all(Array.from(text.matchAll(/(?:src|href)="(assets\/[^"]+)"/g), async ([, file]) => {
    const r = await fetch(file);
    if (!r.ok) throw new Error(file);
    await r.blob();
  }));
  return page;
}

async function start(cache) {
  const old = await cache.match('./');
  if (!old) return fetch('./');
  return new Promise(ok => {
    let timer = setTimeout(ok, WAIT, old);
    newest(old, () => { clearTimeout(timer); timer = setTimeout(ok, LOAD, old); }).then(ok, () => ok(old));
  });
}

self.addEventListener('fetch', e => {
  const { request } = e, home = new URL('./', self.location), url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== home.origin || !url.pathname.startsWith(home.pathname)) return;
  const name = url.pathname.slice(home.pathname.length);
  if (name.startsWith('api/')) return;
  const page = name === '' || name === 'index.html';
  if (!page && !FILES.includes(name)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return page ? start(cache) : await cache.match(name) || fetch(request);
  })());
});
