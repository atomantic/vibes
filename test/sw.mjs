// Pure-Node checks for sw.js: CacheStorage failures must never break online loads.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
let failed = 0;
const unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(e));
const ok = (c, m) => { if (!c) { failed++; console.error('FAIL', m); } };

function boot({ openFails = false, putFails = false, cacheName = null, cached = null } = {}) {
  const handlers = {};
  const puts = [];
  const store = cached ? new Map(cached) : new Map();
  const cache = {
    match: async (k) => store.get(typeof k === 'string' ? k : k.url),
    put: async (k, v) => {
      if (putFails) throw new Error('quota');
      const key = String(k.url ?? k);
      puts.push(key);
      store.set(key, v);
    },
  };
  const self = {
    location: { href: 'https://x.test/sw.js', origin: 'https://x.test' },
    addEventListener: (t, f) => { handlers[t] = f; },
    skipWaiting() {}, clients: { claim: async () => { self.claimed = true; } },
  };
  const ctx = {
    self, URL, Promise, Array, Set,
    caches: {
      open: async () => { if (openFails) throw new Error('SecurityError'); return cache; },
      keys: async () => { if (openFails) throw new Error('keys'); return []; },
      delete: async () => true,
    },
    fetch: async (r) => ctx.nextRes,
  };
  const code = cacheName ? src.replace("const CACHE = 'solistation-dev';", `const CACHE = '${cacheName}';`) : src;
  vm.runInNewContext(code, ctx);
  return { handlers, ctx, self, puts, store };
}
const fetchEvt = (url = 'https://x.test/a.js', mode = 'cors') => {
  const waits = []; let p;
  return { request: { method: 'GET', url, mode }, respondWith: (x) => { p = x; }, waitUntil: (x) => waits.push(x), get p() { return p; }, waits };
};
const res = (status, type = 'basic') => ({ status, type, ok: status >= 200 && status < 300, clone() { return this; } });

// caches.open rejecting while online still serves the network response.
{
  const h = boot({ openFails: true });
  const live = res(200); h.ctx.nextRes = live;
  const e = fetchEvt(); h.handlers.fetch(e);
  ok(await e.p === live, 'online load survives caches.open failure');
  await Promise.all(e.waits);
}
// 206 is not cached; put failure is contained.
{
  const h = boot();
  h.ctx.nextRes = res(206);
  const e = fetchEvt(); h.handlers.fetch(e); await e.p; await Promise.all(e.waits);
  ok(h.puts.length === 0 && e.waits.length === 0, '206 not cached');
  const h2 = boot({ putFails: true });
  h2.ctx.nextRes = res(200);
  const e2 = fetchEvt(); h2.handlers.fetch(e2); ok(await e2.p === h2.ctx.nextRes, '200 returned');
  await Promise.all(e2.waits); ok(e2.waits.length === 1, 'put kept alive via waitUntil');
}
// Offline with broken CacheStorage rethrows the network error.
{
  const h = boot({ openFails: true });
  h.ctx.fetch = async () => { throw new Error('offline'); };
  const e = fetchEvt(); h.handlers.fetch(e);
  const err = await e.p.then(() => null, (x) => x);
  ok(err?.message === 'offline', 'original network error rethrown');
}
// Precache: bad entries, 206s and put failures do not abort the rest; duplicates collapse.
{
  const h = boot();
  const fetched = [];
  h.ctx.fetch = async (u) => { fetched.push(u); return u.endsWith('part') ? res(206) : res(200); };
  const waits = [];
  h.handlers.message({ data: { precache: ['https://x.test/a', 42, 'https://x.test/part', 'https://x.test/a', 'http://[bad', 'https://x.test/b'] }, waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  ok(h.puts.length === 2 && fetched.filter((u) => u === 'https://x.test/a').length === 1, `precache resilient (${h.puts})`);
}
// A put that rejects for one URL leaves the others cached.
{
  const h = boot();
  const good = [];
  h.ctx.caches.open = async () => ({ match: async () => undefined, put: async (u) => { if (u.endsWith('bad')) throw new Error('quota'); good.push(u); } });
  h.ctx.fetch = async () => res(200);
  const waits = [];
  h.handlers.message({ data: { precache: ['https://x.test/bad', 'https://x.test/c', 'https://x.test/d'] }, waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  ok(good.length === 2, `failing put does not abort others (${good})`);
}
// activate still claims clients when CacheStorage fails.
{
  const h = boot({ openFails: true });
  const waits = [];
  h.handlers.activate({ waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  ok(h.self.claimed === true, 'clients.claim after cache failure');
}
// Regression: precache must bound concurrency to <= 4 and use cache: 'force-cache' (never 'no-cache').
{
  const h = boot();
  let inFlight = 0;
  let maxInFlight = 0;
  const cacheModes = [];
  h.ctx.fetch = async (u, opts) => {
    inFlight++;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    cacheModes.push(opts?.cache);
    await new Promise((r) => setTimeout(r, 10));
    inFlight--;
    return res(200);
  };
  const urls = Array.from({ length: 12 }, (_, i) => `https://x.test/mod${i}.js`);
  const waits = [];
  h.handlers.message({ data: { precache: urls }, waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  ok(h.puts.length === 12, `all 12 precache entries stored (${h.puts.length})`);
  ok(maxInFlight > 1 && maxInFlight <= 4, `precache concurrency bounded to <= 4 (observed ${maxInFlight})`);
  ok(cacheModes.length === 12 && cacheModes.every((m) => m === 'force-cache'), `precache uses force-cache (${[...new Set(cacheModes)]})`);
}
// Dev mode ('solistation-dev') stays network-first even when an asset is cached.
{
  const stale = res(200);
  const live = res(200);
  const h = boot({ cached: [['https://x.test/app.js', stale]] });
  h.ctx.nextRes = live;
  const e = fetchEvt('https://x.test/app.js', 'cors');
  h.handlers.fetch(e);
  ok(await e.p === live, 'dev mode serves network-first over cached asset');
  await Promise.all(e.waits);
}
// Prod mode ('solistation-<sha>') uses stale-while-revalidate for non-navigation assets.
{
  const stale = res(200);
  const fresh = res(200);
  const h = boot({ cacheName: 'solistation-abc123456789', cached: [['https://x.test/app.js', stale]] });
  let resolveNet;
  h.ctx.fetch = () => new Promise((r) => { resolveNet = r; });
  const e = fetchEvt('https://x.test/app.js', 'cors');
  h.handlers.fetch(e);
  const served = await e.p;
  ok(served === stale, 'prod non-navigation returns cached response immediately (SWR)');
  ok(e.waits.length === 1, 'prod SWR queues background revalidation via waitUntil');
  resolveNet(fresh);
  await Promise.all(e.waits);
  ok(h.store.get('https://x.test/app.js') === fresh, 'prod SWR updates cache in background');
}
// Prod mode keeps navigation requests network-first even when cached.
{
  const staleDoc = res(200);
  const liveDoc = res(200);
  const h = boot({ cacheName: 'solistation-abc123456789', cached: [['https://x.test/', staleDoc]] });
  h.ctx.nextRes = liveDoc;
  const e = fetchEvt('https://x.test/', 'navigate');
  h.handlers.fetch(e);
  ok(await e.p === liveDoc, 'prod navigation stays network-first');
  await Promise.all(e.waits);
}
// Prod mode offline SWR serves cached asset and swallows background fetch errors.
{
  const stale = res(200);
  const h = boot({ cacheName: 'solistation-abc123456789', cached: [['https://x.test/app.js', stale]] });
  h.ctx.fetch = async () => { throw new Error('offline'); };
  const e = fetchEvt('https://x.test/app.js', 'cors');
  h.handlers.fetch(e);
  ok(await e.p === stale, 'prod offline SWR returns cached asset');
  await Promise.all(e.waits);
}
// Prod mode cache miss respects 206 / opaque exclusion.
{
  const h = boot({ cacheName: 'solistation-abc123456789' });
  h.ctx.nextRes = res(206);
  const e = fetchEvt('https://x.test/audio.mp3', 'cors');
  h.handlers.fetch(e);
  ok(await e.p === h.ctx.nextRes && h.puts.length === 0 && e.waits.length === 0, 'prod cache miss does not cache 206');
}
await new Promise((r) => setTimeout(r, 10));
ok(unhandled.length === 0, `no unhandled rejections (${unhandled.length})`);
if (failed) process.exit(1);
console.log('sw ok');
