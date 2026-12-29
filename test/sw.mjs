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

function boot({ openFails = false, putFails = false, cacheName = null, cached = null, storage = null } = {}) {
  const handlers = {};
  const resolvedCache = cacheName || fileCacheName || 'solistation-dev';
  const backing = storage || createCacheStorage({
    openFails,
    putFails,
    initial: cached ? { [resolvedCache]: cached } : null,
  });
  const self = {
    location: { href: 'https://x.test/sw.js', origin: 'https://x.test' },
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
  ok(await isPageCopy(await e.p, live), 'online load survives caches.open failure');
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
  ok(await isPageCopy(await e2.p, h2.ctx.nextRes), '200 returned');
  await Promise.all(e2.waits); ok(e2.waits.length === 1, 'put kept alive via waitUntil');
}
// The server is asked every time; only the page's copy of a cacheable reply is rewritten.
{
  for (const mode of ['cors', 'navigate']) {
    const h = boot();
    const live = res(200); h.ctx.nextRes = live;
    const e = fetchEvt('https://x.test/a.js', mode); h.handlers.fetch(e);
    const got = await e.p; await Promise.all(e.waits);
    ok(h.ctx.fetchOpts?.cache === 'no-cache', `${mode} request uses no-cache`);
    ok(await isPageCopy(got, live), `${mode} page copy is marked no-cache`);
    ok(h.buckets.get(fileCacheName).get('https://x.test/a.js') === live, 'offline copy is stored as received');
  }
  for (const [status, type] of [[206, 'basic'], [404, 'basic'], [200, 'cors'], [200, 'opaque'], [0, 'opaqueredirect']]) {
    const h = boot();
    const live = res(status, type); h.ctx.nextRes = live;
    const e = fetchEvt(); h.handlers.fetch(e);
    ok(await e.p === live && live.headers.get('Cache-Control') === 'max-age=600', `${status} ${type} passes through unchanged`);
    ok(h.puts.length === 0 && e.waits.length === 0, `${status} ${type} not cached`);
  }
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
// Network-first stays consistent even when a stamped production cache already has an older asset.
{
  const stale = res(200, 'basic', 'stale-release-A');
  const live = res(200, 'basic', 'live-release-B');
  const h = boot({ cacheName: 'solistation-abc123456789', cached: [['https://x.test/src/main.js', stale]] });
  h.ctx.nextRes = live;
  const e = fetchEvt('https://x.test/src/main.js', 'cors');
  h.handlers.fetch(e);
  ok(await isPageCopy(await e.p, live), 'stamped worker serves network-first over cached asset');
  ok(h.ctx.fetchOpts?.cache === 'no-cache', 'stamped worker revalidates with cache: no-cache');
  await Promise.all(e.waits);
}
// Regression: a new visit on a warm Release A client before Worker B activates must receive
// a consistent Release B graph (including cold lazy modules like vault.js not in Release A's
// warm cache) rather than mixing cached Release A startup modules with Release B lazy modules.
// (Existing in-memory Release A tabs cannot pin unversioned assets; they rely on recoverOnFailure.)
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
    // Cold lazy module: exists in Release A on the server, NOT loaded on startup and NOT precached.
    ['https://x.test/src/vault.js', tagged('A', 'export class Vault { v = 1; }')],
  ]);
  const releaseB = new Map([
    ['https://x.test/', tagged('B', '<html>v2</html>')],
    ['https://x.test/src/main.js', tagged('B', 'import { next } from "./mod.js"; import "./newMod.js";')],
    ['https://x.test/src/mod.js', tagged('B', 'export const next = 2;')],
    ['https://x.test/src/vault.js', tagged('B', 'export class Vault { v = 2; }')],
    ['https://x.test/src/newMod.js', tagged('B', 'export const added = true;')],
  ]);

  let server = releaseA;
  let online = true;
  const serve = async (reqOrUrl) => {
    if (!online) throw new Error('offline');
    const url = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
    const hit = server.get(url);
    if (!hit) return res(404);
    return hit;
  };

  // 1. Warm client on Release A: Worker A is active and precaches ONLY startup resources
  //    (matching src/main.js, which precaches performance.getEntriesByType('resource') and
  //    leaves lazy modules like vault.js cold).
  const workerA = boot({ cacheName: 'solistation-releaseA0001', storage });
  workerA.ctx.fetch = serve;
  const precacheA = [];
  workerA.handlers.message({
    data: { precache: ['https://x.test/', 'https://x.test/src/main.js', 'https://x.test/src/mod.js'] },
    waitUntil: (p) => precacheA.push(p),
  });
  await Promise.all(precacheA);
  const cacheA = storage.buckets.get('solistation-releaseA0001');
  ok(cacheA?.size === 3 && !cacheA.has('https://x.test/src/vault.js'), `Release A warm cache has startup graph only (${cacheA?.size})`);

  // Offline fallback while on Release A serves consistent Release A HTML (ignoring search) and JS.
  online = false;
  const offNavA = fetchEvt('https://x.test/?resume=1', 'navigate');
  const offModA = fetchEvt('https://x.test/src/mod.js', 'cors');
  workerA.handlers.fetch(offNavA);
  workerA.handlers.fetch(offModA);
  ok(releaseOf(await offNavA.p) === 'A', 'Release A offline navigation falls back to cached v1');
  ok(releaseOf(await offModA.p) === 'A', 'Release A offline module falls back to cached v1');
  ok((await offNavA.p).headers.get('Cache-Control') === 'no-cache', 'offline copy is marked no-cache');
  online = true;

  // 2. Release B deploys while Worker A is STILL controlling the warm client (pre-activation).
  //    A visit that loads main.js plus cold lazy vault.js and newMod.js through Worker A
  //    must receive a 100% consistent Release B graph (never Release A main.js + Release B vault.js).
  server = releaseB;
  const preActivateReqs = [
    fetchEvt('https://x.test/', 'navigate'),
    fetchEvt('https://x.test/src/main.js', 'cors'),
    fetchEvt('https://x.test/src/mod.js', 'cors'),
    fetchEvt('https://x.test/src/vault.js', 'cors'),
    fetchEvt('https://x.test/src/newMod.js', 'cors'),
  ];
  for (const e of preActivateReqs) workerA.handlers.fetch(e);
  const preActivateRes = await Promise.all(preActivateReqs.map((e) => e.p));
  await Promise.all(preActivateReqs.flatMap((e) => e.waits));
  ok(
    preActivateRes.every((r) => releaseOf(r) === 'B' && r.headers.get('Cache-Control') === 'no-cache'),
    `warm client under Worker A loads consistent Release B graph including cold lazy vault.js (${preActivateRes.map(releaseOf).join(',')})`,
  );

  // 3. Worker B activates, deletes Release A's cache bucket, claims clients, and precaches Release B.
  const workerB = boot({ cacheName: 'solistation-releaseB0002', storage });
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
  ok(storage.buckets.get('solistation-releaseB0002')?.size === 5, 'Worker B precaches all Release B assets');
  ok(maxInFlightB <= 4 && modesB.every((m) => m === 'force-cache'), 'Worker B precache stays bounded and force-cache');

  // 4. Going offline after Release B transition serves consistent Release B HTML and modules.
  online = false;
  const offBReqs = [
    fetchEvt('https://x.test/?offline=1', 'navigate'),
    fetchEvt('https://x.test/src/main.js', 'cors'),
    fetchEvt('https://x.test/src/mod.js', 'cors'),
    fetchEvt('https://x.test/src/vault.js', 'cors'),
    fetchEvt('https://x.test/src/newMod.js', 'cors'),
  ];
  for (const e of offBReqs) workerB.handlers.fetch(e);
  const offBRes = await Promise.all(offBReqs.map((e) => e.p));
  ok(
    offBRes.every((r) => releaseOf(r) === 'B'),
    `offline fallback after transition serves consistent Release B graph (${offBRes.map(releaseOf).join(',')})`,
  );
}
// src/offline.js sends the file list to whichever worker controls the page and triggers
// a safe, cooldown-guarded reload when an old-release lazy module request fails.
{
  const settle = () => new Promise((r) => setTimeout(r, 10));
  const worker = () => {
    const sent = [];
    return { sent, postMessage: (m) => sent.push(m.precache) };
  };
  const makeStorage = () => {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  };
  const container = ({ controller = null, active = controller, waiting = null, installing = null, update = null, fails = false } = {}) => {
    const listeners = {};
    const reg = { active, waiting, installing, update };
    return {
      controller,
      reg,
      ready: Promise.resolve(reg),
      register: async () => { if (fails) throw new Error('SecurityError'); },
      addEventListener: (t, f) => { listeners[t] = f; },
      takeOver(next) { this.controller = next; listeners.controllerchange?.(); },
    };
  };
  const list = ['https://x.test/', 'https://x.test/src/main.js'];

  // Returning player, first visit after a deploy: the new worker gets the list too.
  const oldWorker = worker(), newWorker = worker();
  const deploy = container({ controller: oldWorker });
  let deployReloads = 0;
  let clock = 100_000;
  const deployStorage = makeStorage();
  const recovery = keepOffline(deploy, () => list, (run) => run(), {
    reload: () => deployReloads++,
    isOnline: () => true,
    storage: deployStorage,
    now: () => clock,
    cooldownMs: 30_000,
  });
  await settle();
  ok(oldWorker.sent.length === 1, 'list reaches the controlling worker');
  ok(recovery.isStale() === false, 'not stale before controllerchange');
  deploy.takeOver(newWorker);
  ok(newWorker.sent.length === 1 && newWorker.sent[0] === list, 'list reaches the new worker after a controller change');
  ok(oldWorker.sent.length === 1, 'outgoing worker is not sent the list again');
  ok(recovery.isStale() === true, 'marked stale after a newer worker replaces the controller');
  // Ordinary subsystem/renderer setup errors must never trigger a reload even when stale.
  ok(await recovery.recoverOnFailure(new Error('renderer setup failure')) === false && deployReloads === 0,
    'stale controller does not reload on non-module setup error');
  ok(await recovery.recoverOnFailure(new Error('container not found')) === false && deployReloads === 0,
    'stale controller does not reload on generic "not found" setup error');
  ok(await recovery.recoverOnFailure(new TypeError('Failed to fetch dynamically imported module')) === true && deployReloads === 1,
    'failed old-version module request triggers safe reload when stale');
  ok(await recovery.recoverOnFailure(new TypeError('Failed to fetch dynamically imported module')) === false && deployReloads === 1,
    'in-flight reload guard prevents duplicate reload');

  // Cooldown guard in sessionStorage prevents reload loops across reloads.
  const deploy2 = container({ controller: oldWorker });
  let loopReloads = 0;
  const recovery2 = keepOffline(deploy2, () => list, (run) => run(), {
    reload: () => loopReloads++,
    isOnline: () => true,
    storage: deployStorage,
    now: () => clock + 5_000,
    cooldownMs: 30_000,
  });
  await settle();
  deploy2.takeOver(newWorker);
  ok(await recovery2.recoverOnFailure(new TypeError('Failed to fetch dynamically imported module')) === false && loopReloads === 0,
    'cooldown guard suppresses reload loop within cooldownMs');
  clock += 35_000;
  ok(await recovery2.recoverOnFailure(new TypeError('Failed to fetch dynamically imported module')) === true && loopReloads === 1,
    'reload allowed again after cooldown expires');

  // Offline failures never trigger a reload.
  const offContainer = container({ controller: oldWorker });
  let offReloads = 0;
  const offRecovery = keepOffline(offContainer, () => list, (run) => run(), {
    reload: () => offReloads++,
    isOnline: () => false,
    storage: makeStorage(),
  });
  await settle();
  offContainer.takeOver(newWorker);
  ok(await offRecovery.recoverOnFailure(new TypeError('Failed to fetch dynamically imported module')) === false && offReloads === 0,
    'offline failure does not reload');

  // Module load failure before controllerchange triggers registration.update() and reloads if an update is found.
  let updateCalls = 0;
  let updateReloads = 0;
  const updContainer = container({
    controller: oldWorker,
    update: async () => {
      updateCalls++;
      updContainer.reg.waiting = newWorker;
    },
  });
  const updRecovery = keepOffline(updContainer, () => list, (run) => run(), {
    reload: () => updateReloads++,
    isOnline: () => true,
    storage: makeStorage(),
  });
  await settle();
  ok(await updRecovery.recoverOnFailure(new TypeError('Failed to fetch dynamically imported module: /src/vault.js')) === true
    && updateCalls === 1 && updateReloads === 1,
    'module load failure checks registration.update() and reloads when a new worker is waiting');

  // Worker installing alone must not trigger a reload; require actual activation/controllerchange.
  let installingReloads = 0;
  const installingContainer = container({
    controller: oldWorker,
    update: async () => {
      installingContainer.reg.installing = newWorker;
    },
  });
  const installingRecovery = keepOffline(installingContainer, () => list, (run) => run(), {
    reload: () => installingReloads++,
    isOnline: () => true,
    storage: makeStorage(),
  });
  await settle();
  ok(await installingRecovery.recoverOnFailure(new TypeError('Failed to fetch dynamically imported module')) === false && installingReloads === 0,
    'installing worker alone does not trigger reload before activation/controllerchange');
  installingContainer.takeOver(newWorker);
  ok(await installingRecovery.recoverOnFailure(new TypeError('Failed to fetch dynamically imported module')) === true && installingReloads === 1,
    'reload triggers once actual controllerchange occurs');

  // Privacy/storage-disabled mode: across three fresh document/helper instances where
  // sessionStorage is unavailable, throwing, or silently dropping writes, recoverOnFailure
  // must fail closed to manual reload (never reload repeatedly).
  const brokenStorages = [
    ['null storage', null],
    ['throwing getItem/setItem', {
      getItem() { throw new Error('SecurityError'); },
      setItem() { throw new Error('QuotaExceededError'); },
    }],
    ['throwing setItem only', {
      getItem() { return null; },
      setItem() { throw new Error('QuotaExceededError'); },
    }],
    ['no-op storage', {
      getItem() { return null; },
      setItem() {},
    }],
  ];
  for (const [label, brokenStorage] of brokenStorages) {
    let brokenReloads = 0;
    for (let doc = 0; doc < 3; doc++) {
      const c = container({
        controller: oldWorker,
        update: async () => { c.reg.installing = newWorker; c.reg.waiting = newWorker; },
      });
      const r = keepOffline(c, () => list, (run) => run(), {
        reload: () => brokenReloads++,
        isOnline: () => true,
        storage: brokenStorage,
      });
      await settle();
      c.takeOver(newWorker);
      const didReload = await r.recoverOnFailure(new TypeError('Failed to fetch dynamically imported module'));
      ok(didReload === false, `${label} doc #${doc + 1} fails closed without auto-reload`);
    }
    ok(brokenReloads === 0, `${label} triggers 0 reloads across 3 fresh documents (got ${brokenReloads})`);
  }

  // Throwing globalThis.sessionStorage getter (default storage option) also fails closed across fresh documents.
  {
    const prevDesc = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      get() { throw new Error('SecurityError'); },
    });
    try {
      let getterReloads = 0;
      for (let doc = 0; doc < 3; doc++) {
        const c = container({ controller: oldWorker });
        const r = keepOffline(c, () => list, (run) => run(), {
          reload: () => getterReloads++,
          isOnline: () => true,
        });
        await settle();
        c.takeOver(newWorker);
        ok(await r.recoverOnFailure(new TypeError('Failed to fetch dynamically imported module')) === false,
          `throwing global sessionStorage doc #${doc + 1} fails closed`);
      }
      ok(getterReloads === 0, `throwing global sessionStorage triggers 0 reloads across 3 fresh documents (got ${getterReloads})`);
    } finally {
      if (prevDesc) Object.defineProperty(globalThis, 'sessionStorage', prevDesc);
      else delete globalThis.sessionStorage;
    }
  }

  // Non-stale module failure with no new worker available does not reload.
  let noUpdateReloads = 0;
  const sameContainer = container({ controller: oldWorker, update: async () => {} });
  const sameRecovery = keepOffline(sameContainer, () => list, (run) => run(), {
    reload: () => noUpdateReloads++,
    isOnline: () => true,
    storage: makeStorage(),
  });
  await settle();
  ok(await sameRecovery.recoverOnFailure(new TypeError('Failed to fetch dynamically imported module')) === false && noUpdateReloads === 0,
    'no reload when registration.update() finds no newer worker');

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
  const freshRecovery = keepOffline(fresh, () => list);
  await settle();
  fresh.takeOver(first);
  ok(first.sent.length > 0, 'first visit sends the list');
  ok(freshRecovery.isStale() === false, 'first-ever claim is not treated as a stale release');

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
