// Pure-Node checks for sw.js: CacheStorage failures must never break online loads.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keepOffline } from '../src/offline.js';

const defaultSwPath = fileURLToPath(new URL('../sw.js', import.meta.url));
const swPath = process.argv[2] ? resolve(process.argv[2]) : defaultSwPath;
const isRootSw = swPath === defaultSwPath;
const src = readFileSync(swPath, 'utf8');
let failed = 0;
const unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(e));
const ok = (c, m) => { if (!c) { failed++; console.error('FAIL', m); } };

const cacheMatch = src.match(/const CACHE = '([^']+)';/);
const fileCacheName = cacheMatch?.[1] || '';
if (isRootSw) {
  // GitHub Pages deploy stamps sw.js by replacing this exact cache marker.
  ok(src.includes("const CACHE = 'solistation-dev';"), 'sw.js keeps deploy cache marker');
  ok(fileCacheName === 'solistation-dev', `root sw.js cache name is solistation-dev (got "${fileCacheName}")`);
} else {
  ok(/^solistation-[0-9a-f]{12}$/.test(fileCacheName), `stamped sw.js cache name matches solistation-<12-hex> (got "${fileCacheName}")`);
}

function createCacheStorage({ openFails = false, putFails = false, initial = null } = {}) {
  const buckets = new Map();
  if (initial) {
    for (const [name, entries] of Object.entries(initial)) {
      buckets.set(name, new Map(entries));
    }
  }
  const puts = [];
  const open = async (name) => {
    if (openFails) throw new Error('SecurityError');
    if (!buckets.has(name)) buckets.set(name, new Map());
    const store = buckets.get(name);
    return {
      match: async (k, opts) => {
        const raw = typeof k === 'string' ? k : k.url;
        if (store.has(raw)) return store.get(raw);
        if (opts?.ignoreSearch) {
          const base = raw.split('?')[0];
          for (const [key, val] of store.entries()) {
            if (key.split('?')[0] === base) return val;
          }
        }
        return undefined;
      },
      put: async (k, v) => {
        if (putFails) throw new Error('quota');
        const key = String(k.url ?? k);
        puts.push(key);
        store.set(key, v);
      },
    };
  };
  const keys = async () => {
    if (openFails) throw new Error('keys');
    return [...buckets.keys()];
  };
  const del = async (name) => buckets.delete(name);
  return { caches: { open, keys, delete: del }, buckets, puts };
}

function boot({ openFails = false, putFails = false, cacheName = null, cached = null, storage = null, activeWorker = null } = {}) {
  const handlers = {};
  const resolvedCache = cacheName || fileCacheName || 'solistation-dev';
  const backing = storage || createCacheStorage({
    openFails,
    putFails,
    initial: cached ? { [resolvedCache]: cached } : null,
  });
  const self = {
    location: { href: 'https://x.test/sw.js', origin: 'https://x.test' },
    registration: { active: activeWorker },
    addEventListener: (t, f) => { handlers[t] = f; },
    skippedWaiting: false,
    skipWaiting() { self.skippedWaiting = true; },
    clients: { claim: async () => { self.claimed = true; } },
  };
  const ctx = {
    self, URL, Promise, Array, Set, Headers, Response,
    caches: backing.caches,
    fetchCalls: 0,
    fetch: async (r, opts) => { ctx.fetchCalls++; ctx.fetchOpts = opts; return ctx.nextRes; },
  };
  const code = cacheName ? src.replace(/const CACHE = '[^']+';/, `const CACHE = '${cacheName}';`) : src;
  vm.runInNewContext(code, ctx);
  return { handlers, ctx, self, puts: backing.puts, buckets: backing.buckets };
}
const fetchEvt = (url = 'https://x.test/a.js', mode = 'cors') => {
  const waits = []; let p;
  return { request: { method: 'GET', url, mode }, respondWith: (x) => { p = x; }, waitUntil: (x) => waits.push(x), get p() { return p; }, waits };
};
// A network or cached response carrying the GitHub Pages cache policy.
const res = (status, type = 'basic', body = `body-${status}`) => ({
  status, type, body, ok: status >= 200 && status < 300,
  headers: new Headers({ 'Cache-Control': 'max-age=600', 'Content-Type': 'text/javascript' }),
  clone() { return this; },
});
// True when the page got a no-cache copy of `source`, other headers intact.
const isPageCopy = async (got, source) => got !== source
  && got.status === 200
  && got.headers.get('Cache-Control') === 'no-cache'
  && got.headers.get('Content-Type') === 'text/javascript'
  && await got.text() === source.body;

// caches.open rejecting while online still serves the network response.
{
  const h = boot({ openFails: true });
  const live = res(200); h.ctx.nextRes = live;
  const e = fetchEvt(); h.handlers.fetch(e);
  const got = await e.p;
  ok(isRootSw ? await isPageCopy(got, live) : got === live, 'online load survives caches.open failure');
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
  const e2 = fetchEvt(); h2.handlers.fetch(e2);
  const got2 = await e2.p;
  ok(isRootSw ? await isPageCopy(got2, h2.ctx.nextRes) : got2 === h2.ctx.nextRes, '200 returned');
  await Promise.all(e2.waits); ok(e2.waits.length === 1, 'put kept alive via waitUntil');
}
// Dev mode asks the server every time; only the page's copy of a cacheable reply is rewritten.
{
  for (const mode of ['cors', 'navigate']) {
    const h = boot({ cacheName: 'solistation-dev' });
    const live = res(200); h.ctx.nextRes = live;
    const e = fetchEvt('https://x.test/a.js', mode); h.handlers.fetch(e);
    const got = await e.p; await Promise.all(e.waits);
    ok(h.ctx.fetchOpts?.cache === 'no-cache', `dev ${mode} request uses no-cache`);
    ok(await isPageCopy(got, live), `dev ${mode} page copy is marked no-cache`);
    ok(h.buckets.get('solistation-dev').get('https://x.test/a.js') === live, 'dev offline copy is stored as received');
  }
  for (const [status, type] of [[206, 'basic'], [404, 'basic'], [200, 'cors'], [200, 'opaque'], [0, 'opaqueredirect']]) {
    const h = boot();
    const live = res(status, type); h.ctx.nextRes = live;
    const e = fetchEvt(); h.handlers.fetch(e);
    ok(await e.p === live && live.headers.get('Cache-Control') === 'max-age=600', `${status} ${type} passes through unchanged`);
    ok(h.puts.length === 0 && e.waits.length === 0, `${status} ${type} not cached`);
  }
}
// Regression guard: stamped production worker must never call fetch on a CacheStorage hit.
{
  const cachedHtml = res(200, 'basic', '<html>stamped</html>');
  const cachedJs = res(200, 'basic', 'export const v = 1;');
  const h = boot({
    cacheName: 'solistation-abc123456789',
    cached: [
      ['https://x.test/', cachedHtml],
      ['https://x.test/src/app.js', cachedJs],
    ],
  });
  h.ctx.nextRes = res(200, 'basic', 'should-not-be-fetched');
  const navEvt = fetchEvt('https://x.test/?resume=1', 'navigate');
  const jsEvt = fetchEvt('https://x.test/src/app.js', 'cors');
  h.handlers.fetch(navEvt);
  h.handlers.fetch(jsEvt);
  ok(await navEvt.p === cachedHtml, 'prod navigate cache hit ignores search and returns cached response');
  ok(await jsEvt.p === cachedJs, 'prod asset cache hit returns cached response');
  ok(h.ctx.fetchCalls === 0, `prod cache hit must not call fetch (called ${h.ctx.fetchCalls} times)`);
}
// Stamped production cache miss fetches without no-cache, caches 200 basic, and keeps headers intact.
{
  const h = boot({ cacheName: 'solistation-abc123456789' });
  const live = res(200, 'basic', 'fresh-prod');
  h.ctx.nextRes = live;
  const e = fetchEvt('https://x.test/src/fresh.js', 'cors');
  h.handlers.fetch(e);
  const got = await e.p;
  await Promise.all(e.waits);
  ok(h.ctx.fetchCalls === 1 && h.ctx.fetchOpts === undefined, 'prod cache miss calls fetch(req) without no-cache');
  ok(got === live && got.headers.get('Cache-Control') === 'max-age=600', 'prod cache miss does not rewrite Cache-Control');
  ok(h.buckets.get('solistation-abc123456789').get('https://x.test/src/fresh.js') === live, 'prod cache miss stores 200 basic in cache');
}
// install lifecycle: prod skips skipWaiting() when an older worker is active; first install and dev call skipWaiting().
{
  const prodFirst = boot({ cacheName: 'solistation-abc123456789', activeWorker: null });
  prodFirst.handlers.install();
  ok(prodFirst.self.skippedWaiting === true, 'prod first install calls skipWaiting()');

  const prodUpdate = boot({ cacheName: 'solistation-def987654321', activeWorker: { state: 'activated' } });
  prodUpdate.handlers.install();
  ok(prodUpdate.self.skippedWaiting === false, 'prod update skips skipWaiting() when older worker is active');

  const devUpdate = boot({ cacheName: 'solistation-dev', activeWorker: { state: 'activated' } });
  devUpdate.handlers.install();
  ok(devUpdate.self.skippedWaiting === true, 'dev mode calls skipWaiting() even with active worker');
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
  h.ctx.caches.keys = async () => ['solistation-old000000000', fileCacheName, 'other-app-v1'];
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
  const live = res(200, 'basic', 'live');
  const h = boot({ cacheName: 'solistation-dev', cached: [['https://x.test/app.js', stale]] });
  h.ctx.nextRes = live;
  const e = fetchEvt('https://x.test/app.js', 'cors');
  h.handlers.fetch(e);
  ok(await isPageCopy(await e.p, live), 'dev mode serves network-first over cached asset');
  await Promise.all(e.waits);
}
// Regression: warm-client two-deployment transition must never mix Release A and Release B
// unversioned JS modules while Worker A is still active before Worker B activates.
{
  const storage = createCacheStorage();
  const tagged = (release, body) => {
    const r = res(200, 'basic', body);
    r.headers.set('X-Release', release);
    return r;
  };
  const releaseOf = (r) => r.headers.get('X-Release');
  const releaseA = new Map([
    ['https://x.test/', tagged('A', '<html>v1</html>')],
    ['https://x.test/src/main.js', tagged('A', 'import { legacy } from "./mod.js";')],
    ['https://x.test/src/mod.js', tagged('A', 'export const legacy = 1;')],
  ]);
  const releaseB = new Map([
    ['https://x.test/', tagged('B', '<html>v2</html>')],
    ['https://x.test/src/main.js', tagged('B', 'import { next } from "./mod.js"; import "./newMod.js";')],
    ['https://x.test/src/mod.js', tagged('B', 'export const next = 2;')],
    ['https://x.test/src/newMod.js', tagged('B', 'export const added = true;')],
  ]);

  let server = releaseA;
  let online = true;
  let networkFetches = 0;
  const serve = async (reqOrUrl) => {
    networkFetches++;
    if (!online) throw new Error('offline');
    const url = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
    const hit = server.get(url);
    if (!hit) return res(404);
    return hit;
  };

  // 1. Warm client on Release A: Worker A is active and precaches Release A.
  const workerA = boot({ cacheName: 'solistation-releaseA0001', storage });
  workerA.ctx.fetch = serve;
  const precacheA = [];
  workerA.handlers.message({
    data: { precache: [...releaseA.keys()] },
    waitUntil: (p) => precacheA.push(p),
  });
  await Promise.all(precacheA);
  const cacheA = storage.buckets.get('solistation-releaseA0001');
  ok(cacheA?.size === 3, `Release A warm cache populated (${cacheA?.size})`);

  // Offline while on Release A serves consistent Release A HTML (ignoring search) and JS from cache.
  online = false;
  networkFetches = 0;
  const offNavA = fetchEvt('https://x.test/?resume=1', 'navigate');
  const offModA = fetchEvt('https://x.test/src/mod.js', 'cors');
  workerA.handlers.fetch(offNavA);
  workerA.handlers.fetch(offModA);
  ok(releaseOf(await offNavA.p) === 'A', 'Release A offline navigation serves cached v1');
  ok(releaseOf(await offModA.p) === 'A', 'Release A offline module serves cached v1');
  ok(networkFetches === 0, 'Release A offline cache-first does not touch network');
  online = true;

  // 2. Release B deploys while Worker A is STILL controlling the warm client (pre-activation).
  // Worker B installs in the background without skipWaiting() because Worker A is active,
  // and Worker A continues serving a consistent Release A graph from its stamped cache.
  server = releaseB;
  const workerB = boot({ cacheName: 'solistation-releaseB0002', storage, activeWorker: workerA.self });
  workerB.handlers.install();
  ok(workerB.self.skippedWaiting === false, 'Worker B waits instead of claiming active Release A client mid-load');

  networkFetches = 0;
  const preActivateReqs = [
    fetchEvt('https://x.test/', 'navigate'),
    fetchEvt('https://x.test/src/main.js', 'cors'),
    fetchEvt('https://x.test/src/mod.js', 'cors'),
  ];
  for (const e of preActivateReqs) workerA.handlers.fetch(e);
  const preActivateRes = await Promise.all(preActivateReqs.map((e) => e.p));
  await Promise.all(preActivateReqs.flatMap((e) => e.waits));
  ok(
    preActivateRes.every((r) => releaseOf(r) === 'A') && networkFetches === 0,
    `warm client under Worker A serves consistent cached Release A graph (${preActivateRes.map(releaseOf).join(',')}, fetches=${networkFetches})`,
  );

  // 3. Worker B activates on next visit, deletes Release A's cache bucket, claims clients, and precaches Release B.
  let inFlightB = 0;
  let maxInFlightB = 0;
  const modesB = [];
  workerB.ctx.fetch = async (reqOrUrl, opts) => {
    if (opts?.cache) {
      inFlightB++;
      if (inFlightB > maxInFlightB) maxInFlightB = inFlightB;
      modesB.push(opts.cache);
      await new Promise((r) => setTimeout(r, 5));
      inFlightB--;
    }
    return serve(reqOrUrl);
  };
  const activateWaits = [];
  workerB.handlers.activate({ waitUntil: (p) => activateWaits.push(p) });
  await Promise.all(activateWaits);
  ok(workerB.self.claimed === true, 'Worker B claims clients on activate');
  ok(!storage.buckets.has('solistation-releaseA0001'), 'Worker B deletes stale Release A cache bucket');

  const precacheB = [];
  workerB.handlers.message({
    data: { precache: [...releaseB.keys()] },
    waitUntil: (p) => precacheB.push(p),
  });
  await Promise.all(precacheB);
  ok(storage.buckets.get('solistation-releaseB0002')?.size === 4, 'Worker B precaches all Release B assets');
  ok(maxInFlightB <= 4 && modesB.every((m) => m === 'force-cache'), 'Worker B precache stays bounded and force-cache');

  // 4. Warm reload / going offline after Release B transition serves consistent Release B HTML and modules from cache.
  online = false;
  networkFetches = 0;
  const offBReqs = [
    fetchEvt('https://x.test/?offline=1', 'navigate'),
    fetchEvt('https://x.test/src/main.js', 'cors'),
    fetchEvt('https://x.test/src/mod.js', 'cors'),
    fetchEvt('https://x.test/src/newMod.js', 'cors'),
  ];
  for (const e of offBReqs) workerB.handlers.fetch(e);
  const offBRes = await Promise.all(offBReqs.map((e) => e.p));
  ok(
    offBRes.every((r) => releaseOf(r) === 'B') && networkFetches === 0,
    `cached Release B graph served consistently without network (${offBRes.map(releaseOf).join(',')}, fetches=${networkFetches})`,
  );
}
// Prod mode cache miss respects 206 / opaque exclusion.
{
  const h = boot({ cacheName: 'solistation-abc123456789' });
  h.ctx.nextRes = res(206);
  const e = fetchEvt('https://x.test/audio.mp3', 'cors');
  h.handlers.fetch(e);
  ok(await e.p === h.ctx.nextRes && h.puts.length === 0 && e.waits.length === 0, 'prod cache miss does not cache 206');
}
// src/offline.js sends the file list to whichever worker controls the page.
{
  const settle = () => new Promise((r) => setTimeout(r, 10));
  const worker = () => {
    const sent = [];
    return { sent, postMessage: (m) => sent.push(m.precache) };
  };
  const container = ({ controller = null, active = controller, fails = false } = {}) => {
    const listeners = {};
    return {
      controller,
      ready: Promise.resolve({ active }),
      register: async () => { if (fails) throw new Error('SecurityError'); },
      addEventListener: (t, f) => { listeners[t] = f; },
      takeOver(next) { this.controller = next; listeners.controllerchange?.(); },
    };
  };
  const list = ['https://x.test/', 'https://x.test/src/main.js'];

  // Returning player, first visit after a deploy: the new worker gets the list too.
  const oldWorker = worker(), newWorker = worker();
  const deploy = container({ controller: oldWorker });
  keepOffline(deploy, () => list);
  await settle();
  ok(oldWorker.sent.length === 1, 'list reaches the controlling worker');
  deploy.takeOver(newWorker);
  ok(newWorker.sent.length === 1 && newWorker.sent[0] === list, 'list reaches the new worker after a controller change');
  ok(oldWorker.sent.length === 1, 'outgoing worker is not sent the list again');

  // The new worker takes over before the send runs: only it gets the list.
  const early = worker(), late = worker(), jobs = [];
  const slow = container({ controller: early });
  keepOffline(slow, () => list, (run) => jobs.push(run));
  await settle();
  slow.takeOver(late);
  jobs.forEach((run) => run());
  ok(early.sent.length === 0 && late.sent.length > 0, 'deferred send targets the worker in control when it runs');

  // First-ever visit: no controller until the worker claims the page.
  const first = worker();
  const fresh = container({ active: first });
  keepOffline(fresh, () => list);
  await settle();
  fresh.takeOver(first);
  ok(first.sent.length > 0, 'first visit sends the list');

  // A hard reload stays uncontrolled: the active worker still gets the list.
  const bypassed = worker();
  keepOffline(container({ active: bypassed }), () => list);
  await settle();
  ok(bypassed.sent.length === 1, 'uncontrolled page sends to the active worker');

  // Registration failure stays silent.
  keepOffline(container({ fails: true }), () => list);
  await settle();
}
await new Promise((r) => setTimeout(r, 10));
ok(unhandled.length === 0, `no unhandled rejections (${unhandled.length})`);
if (failed) process.exit(1);
console.log(`sw ok (${fileCacheName})`);
