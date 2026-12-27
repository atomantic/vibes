// Pure-Node checks for sw.js: CacheStorage failures must never break online loads.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultSwPath = fileURLToPath(new URL('../sw.js', import.meta.url));
const swPath = process.argv[2] ? resolve(process.argv[2]) : defaultSwPath;
const isRootSw = swPath === defaultSwPath;
const src = readFileSync(swPath, 'utf8');
let failed = 0;
const unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(e));
const ok = (c, m) => { if (!c) { failed++; console.error('FAIL', m); } };

const cacheMatch = src.match(/const CACHE = '([^']+)';/);
const cacheName = cacheMatch?.[1] || '';
if (isRootSw) {
  ok(cacheName === 'solistation-dev', `root sw.js cache name is solistation-dev (got "${cacheName}")`);
} else {
  ok(/^solistation-[0-9a-f]{12}$/.test(cacheName), `stamped sw.js cache name matches solistation-<12-hex> (got "${cacheName}")`);
}

function boot({ openFails = false, putFails = false } = {}) {
  const handlers = {};
  const puts = [];
  const cache = {
    match: async () => undefined,
    put: async (k) => { if (putFails) throw new Error('quota'); puts.push(String(k.url ?? k)); },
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
  vm.runInNewContext(src, ctx);
  return { handlers, ctx, self, puts };
}
const fetchEvt = (url = 'https://x.test/a.js') => {
  const waits = []; let p;
  return { request: { method: 'GET', url, mode: 'cors' }, respondWith: (x) => { p = x; }, waitUntil: (x) => waits.push(x), get p() { return p; }, waits };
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
// activate deletes stale solistation-* caches while keeping the active cache and unrelated caches.
{
  const h = boot();
  const deleted = [];
  h.ctx.caches.keys = async () => ['solistation-old000000000', cacheName, 'other-app-v1'];
  h.ctx.caches.delete = async (k) => { deleted.push(k); return true; };
  const waits = [];
  h.handlers.activate({ waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  ok(deleted.length === 1 && deleted[0] === 'solistation-old000000000', `activate deletes only stale caches (${deleted})`);
  ok(h.self.claimed === true, 'activate claims clients');
}
// activate still claims clients when CacheStorage fails.
{
  const h = boot({ openFails: true });
  const waits = [];
  h.handlers.activate({ waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  ok(h.self.claimed === true, 'clients.claim after cache failure');
}
await new Promise((r) => setTimeout(r, 10));
ok(unhandled.length === 0, `no unhandled rejections (${unhandled.length})`);
if (failed) process.exit(1);
console.log(`sw ok (${cacheName})`);
