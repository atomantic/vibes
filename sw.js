// Offline support. Every file is asked of the server each time (cache:
// 'no-cache', so an unchanged file costs a 304) and handed to the page marked
// no-cache, so neither the browser's HTTP cache nor its memory cache can pair a
// new page with old scripts or mix lazy ES modules across releases after a
// deploy or a local edit. The offline copy only answers when the network
// cannot. The page tells the worker which files it loaded, so there is no file
// list to keep in step with the source tree.
//
// The cache name is stamped with the deployed commit SHA by the GitHub Pages
// workflow (it rewrites _site/sw.js), so every deploy rotates the cache and the
// activate handler deletes every other 'solistation-' cache. Locally the name
// stays 'solistation-dev'. Do not hand-edit this value.
const CACHE = 'solistation-dev';
const PRECACHE_CONCURRENCY = 4;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Stale-cache cleanup is best effort; it must never block clients.claim().
    try {
      for (const key of await caches.keys()) if (key.startsWith('solistation-') && key !== CACHE) await caches.delete(key);
    } catch { /* CacheStorage unavailable */ }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  const urls = event.data?.precache;
  if (!Array.isArray(urls)) return;
  event.waitUntil((async () => {
    let cache;
    try { cache = await caches.open(CACHE); } catch { return; }
    const queue = [...new Set(urls)];
    let next = 0;
    const worker = async () => {
      while (next < queue.length) {
        const url = queue[next++];
        try {
          if (typeof url !== 'string' || new URL(url, self.location.href).origin !== self.location.origin) continue;
          if (await cache.match(url)) continue;
          const res = await fetch(url, { cache: 'force-cache' }).catch(() => null);
          if (res?.status === 200) await cache.put(url, res);
        } catch { /* one bad entry must not stop the rest */ }
      }
    };
    const count = Math.min(PRECACHE_CONCURRENCY, queue.length);
    await Promise.allSettled(Array.from({ length: count }, worker));
  })());
});

// GitHub Pages sends max-age=600; without this the page could reuse a script
// on reload without asking the worker again.
const revalidating = (res) => {
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'no-cache');
  return new Response(res.body, { status: 200, headers });
};

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      // Partial (206) and opaque responses cannot be cached; the write is kept
      // alive by waitUntil and any CacheStorage failure is swallowed.
      if (res.status === 200 && res.type === 'basic') {
        const copy = res.clone();
        event.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}));
        return revalidating(res);
      }
      return res;
    } catch (err) {
      let hit;
      try {
        const cache = await caches.open(CACHE);
        hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
      } catch { /* fall through to the network error */ }
      if (hit) return revalidating(hit);
      throw err;
    }
  })());
});
