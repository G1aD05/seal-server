/* Faster repeat visits: games under /games/ are served from a saved copy, then refreshed in the background.
   Scoped to /games/ only, so it doesn't touch the proxy workers or the rest of the site. */
const CACHE = 'severe-games-v1';   // change the number to throw away every saved copy
const MAX_BYTES = 80 * 1048576;    // bigger files are left to the browser

addEventListener('install', () => skipWaiting());
addEventListener('activate', e => e.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith('severe-games-') && key !== CACHE) await caches.delete(key);
  }
  await clients.claim();
})()));

addEventListener('fetch', event => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith('/games/') || req.headers.has('range')) return;

  const cached = caches.open(CACHE).then(c => c.match(req));
  const fresh = (async () => {
    const res = await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin', headers: req.headers });
    const cache = await caches.open(CACHE);
    if (res.status === 200 && !res.redirected && Number(res.headers.get('content-length') || 0) <= MAX_BYTES) {
      await cache.put(req, res.clone()).catch(() => {}); // storage full: just don't save it
    } else if (res.status === 404 || res.status === 410) {
      await cache.delete(req);
    }
    return res;
  })();

  event.respondWith(cached.then(hit => hit || fresh.then(res => res.redirected ? fetch(req) : res.clone(), () => fetch(req))));
  event.waitUntil(fresh.then(() => {}, () => {}));
});
