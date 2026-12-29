// Regression tests for cold-startup lazy loading, GLB deferral, and async incremental ink edges.
import { registerThreeLoader } from './helpers.mjs';
registerThreeLoader();

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mainSource = readFileSync(resolve(ROOT, 'src/main.js'), 'utf8');
const THREE = await import('three');
const { parseGLB, loadGLB } = await import('../src/glbLoader.js');
const { PlayerRig } = await import('../src/player.js');
const { buildShip } = await import('../src/ship.js');
const { Builder } = await import('../src/builder.js');
const { rng } = await import('../src/util.js');

// The title controls are bound from the static boot graph so they remain live
// while SkyRun is downloading or after a rejected lazy import.
assert.match(mainSource, /document\.getElementById\('titleSound'\)\.onclick = toggleSound/);
assert.match(mainSource, /document\.getElementById\('titleRun'\)\.onclick = \(\) => \{[\s\S]*?ensureSkyRun\(\)\.then\(openPicker, \(err\) => \{[\s\S]*?Could not load Sky Run — try again\./);
assert.match(mainSource, /function syncTitleSoundButton\(\)[\s\S]*?button\.disabled = unavailable;[\s\S]*?button\.removeAttribute\('aria-pressed'\)/);
assert.match(mainSource, /syncTitleSoundButton\(\);\s*skyRun\?\.syncSound\(\);/);

const STATIC_IMPORT_RE = /(?:^|[\r\n])\s*import\s+(?:[\s\S]*?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]/g;
const STATIC_REEXPORT_RE = /(?:^|[\r\n])\s*export\s+(?:\*|\{[\s\S]*?\})\s+from\s+['"](\.\.?\/[^'"]+)['"]/g;

function collectStaticGraph(entryRel) {
  const visited = new Set();
  const queue = [resolve(ROOT, entryRel)];
  while (queue.length) {
    const file = queue.pop();
    const rel = file.slice(ROOT.length + 1).replace(/\\/g, '/');
    if (visited.has(rel)) continue;
    visited.add(rel);
    let src;
    try {
      src = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const re of [STATIC_IMPORT_RE, STATIC_REEXPORT_RE]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(src))) {
        const next = resolve(dirname(file), m[1]);
        if (next.startsWith(ROOT)) queue.push(next);
      }
    }
  }
  return visited;
}

// 1. Static import graph from src/main.js must exclude deferred optional/orbital/modal modules.
{
  const graph = collectStaticGraph('src/main.js');
  const mustBeDeferred = [
    'src/space.js',
    'src/spaceMining.js',
    'src/spaceCombat.js',
    'src/deepSpace.js',
    'src/eva.js',
    'src/fieldSurvey.js',
    'src/worldMap.js',
    'src/leviathan.js',
    'src/trophies.js',
    'src/skySong.js',
    'src/skyRun.js',
    'src/flight.js',
    'src/starship.js',
    'src/galaxyMap.js',
    'src/vault.js',
    'src/baseBuild.js',
    'src/lastLight.js',
    'src/receiver.js',
    'src/packView.js',
  ];
  const leaked = mustBeDeferred.filter((m) => graph.has(m));
  assert.deepEqual(
    leaked,
    [],
    `Deferred modules leaked into static import graph of src/main.js: ${leaked.join(', ')}`,
  );
  console.log(`PASS: static import graph excludes all ${mustBeDeferred.length} deferred modules (${graph.size} static files)`);
}

// Helper: count meshes and LineSegments in an Object3D subtree.
function countTypes(root) {
  let meshes = 0;
  let lines = 0;
  root.traverse((o) => {
    if (o.isMesh) meshes++;
    if (o.isLineSegments) lines++;
  });
  return { meshes, lines };
}

// 2. parseGLB mounts meshes synchronously and schedules EdgesGeometry ink asynchronously,
//    while syncInk: true attaches ink synchronously.
{
  const glbFiles = [
    'src/assets/ship_fighter.glb',
    'src/assets/ship_explorer.glb',
    'src/assets/ship_hauler.glb',
    'src/assets/exosuit.glb',
  ];
  const inkMaterial = new THREE.LineBasicMaterial({ color: 0x111111 });
  let totalSyncMs = 0;

  for (const rel of glbFiles) {
    const raw = readFileSync(resolve(ROOT, rel));
    const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    const t0 = performance.now();
    const res = parseGLB(buf, { inkMaterial });
    totalSyncMs += performance.now() - t0;

    const before = countTypes(res.root);
    assert.ok(before.meshes > 0, `${rel}: expected mounted meshes immediately`);
    assert.equal(before.lines, 0, `${rel}: expected 0 synchronous ink LineSegments before async inkReady`);
    assert.equal(typeof res.inkReady?.then, 'function', `${rel}: expected inkReady promise`);

    await res.inkReady;
    const after = countTypes(res.root);
    assert.ok(after.lines > 0, `${rel}: expected ink LineSegments after inkReady (got ${after.lines})`);
  }
  assert.ok(
    totalSyncMs < 200,
    `Expected fast synchronous GLB mesh mount across all 4 GLBs (<200ms), got ${totalSyncMs.toFixed(1)}ms`,
  );

  // syncInk: true attaches ink outlines synchronously.
  const exoRaw = readFileSync(resolve(ROOT, 'src/assets/exosuit.glb'));
  const exoBuf = exoRaw.buffer.slice(exoRaw.byteOffset, exoRaw.byteOffset + exoRaw.byteLength);
  const syncRes = parseGLB(exoBuf, { inkMaterial, syncInk: true });
  const syncCounts = countTypes(syncRes.root);
  assert.ok(syncCounts.meshes > 0 && syncCounts.lines > 0, 'syncInk: true must attach meshes and ink synchronously');
  console.log(`PASS: parseGLB async ink mounts all 4 GLBs in ${totalSyncMs.toFixed(1)}ms and attaches ink via inkReady`);
}

// 3. PlayerRig defers exosuit.glb fetch until ensureGLBLoaded() is called.
{
  const fetched = [];
  const origFetch = globalThis.fetch;
  const origWindow = globalThis.window;
  const exoRaw = readFileSync(resolve(ROOT, 'src/assets/exosuit.glb'));
  const exoBuf = exoRaw.buffer.slice(exoRaw.byteOffset, exoRaw.byteOffset + exoRaw.byteLength);
  globalThis.window = {};
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    return { ok: true, arrayBuffer: async () => exoBuf.slice(0) };
  };
  try {
    const scene = new THREE.Scene();
    const rig = new PlayerRig(scene, {});
    assert.equal(fetched.length, 0, `PlayerRig constructor must not fetch GLBs, fetched: ${fetched.join(', ')}`);
    const p1 = rig.ensureGLBLoaded();
    const p2 = rig.ensureGLBLoaded();
    await Promise.all([p1, p2]);
    assert.equal(fetched.length, 1, `Expected exactly 1 deduplicated exosuit.glb fetch, got ${fetched.length}`);
    assert.ok(fetched[0].includes('exosuit.glb'), `Expected exosuit.glb fetch, got ${fetched[0]}`);
  } finally {
    globalThis.fetch = origFetch;
    if (origWindow === undefined) delete globalThis.window;
    else globalThis.window = origWindow;
  }
  console.log('PASS: PlayerRig defers exosuit.glb until ensureGLBLoaded()');
}

// 4. buildShip with autoLoad: false defers all ship GLB fetches until ensureClassLoaded().
{
  const fetched = [];
  const origFetch = globalThis.fetch;
  const origWindow = globalThis.window;
  const shipRaw = readFileSync(resolve(ROOT, 'src/assets/ship_fighter.glb'));
  const shipBuf = shipRaw.buffer.slice(shipRaw.byteOffset, shipRaw.byteOffset + shipRaw.byteLength);
  globalThis.window = {};
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    return { ok: true, arrayBuffer: async () => shipBuf.slice(0) };
  };
  try {
    const m = (color = 0x9999aa) => new THREE.MeshBasicMaterial({ color });
    const mats = new Proxy({ screens: [m(0x33ccff), m(0x33ffcc), m(0xffcc33)] }, {
      get(target, prop) {
        if (!(prop in target)) target[prop] = m();
        return target[prop];
      },
    });
    const scene = new THREE.Scene();
    const ship = buildShip(scene, {
      builder: new Builder(),
      mats,
      rng: rng(2024),
      autoLoad: false,
    }, new THREE.Vector3(0, 0, 0));
    assert.equal(fetched.length, 0, `buildShip(autoLoad:false) must not fetch GLBs, fetched: ${fetched.join(', ')}`);
    await ship.ensureClassLoaded('fighter');
    assert.equal(fetched.length, 1, `Expected 1 ship_fighter.glb fetch after ensureClassLoaded, got ${fetched.length}`);
    assert.ok(fetched[0].includes('ship_fighter.glb'), `Expected ship_fighter.glb fetch, got ${fetched[0]}`);
  } finally {
    globalThis.fetch = origFetch;
    if (origWindow === undefined) delete globalThis.window;
    else globalThis.window = origWindow;
  }
  console.log('PASS: buildShip({ autoLoad: false }) defers ship GLBs until ensureClassLoaded()');
}

// 5. loadGLB deduplicates concurrent fetches for the same URL.
{
  let fetchCalls = 0;
  const origFetch = globalThis.fetch;
  const exoRaw = readFileSync(resolve(ROOT, 'src/assets/exosuit.glb'));
  const exoBuf = exoRaw.buffer.slice(exoRaw.byteOffset, exoRaw.byteOffset + exoRaw.byteLength);
  globalThis.fetch = async () => {
    fetchCalls++;
    await new Promise((r) => setTimeout(r, 10));
    return { ok: true, arrayBuffer: async () => exoBuf.slice(0) };
  };
  try {
    const url = 'src/assets/dedup-test-exosuit.glb';
    const [a, b] = await Promise.all([loadGLB(url), loadGLB(url)]);
    assert.equal(fetchCalls, 1, `Expected concurrent loadGLB to share 1 fetch, got ${fetchCalls}`);
    assert.ok(a.root && b.root && a.root !== b.root, 'Concurrent loadGLB calls should still return distinct scene groups');
    await Promise.all([a.inkReady, b.inkReady]);
  } finally {
    globalThis.fetch = origFetch;
  }
  console.log('PASS: loadGLB deduplicates concurrent fetches per URL');
}

// 6. Ordinary async ship mount (ensureClassLoaded) preserves the single consolidated
//    hull ink LineSegments layer with exact geometry/layer parity against sync loadFromBuffer.
{
  const classes = ['fighter', 'explorer', 'hauler'];
  const buffers = Object.fromEntries(classes.map((id) => {
    const raw = readFileSync(resolve(ROOT, `src/assets/ship_${id}.glb`));
    return [id, raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)];
  }));
  const origFetch = globalThis.fetch;
  const origWindow = globalThis.window;
  globalThis.window = {};
  globalThis.fetch = async (url) => {
    const u = String(url);
    const id = classes.find((c) => u.includes(`ship_${c}.glb`));
    if (!id) throw new Error(`Unexpected fetch URL: ${u}`);
    return { ok: true, arrayBuffer: async () => buffers[id].slice(0) };
  };
  try {
    const makeMats = () => {
      const m = (color = 0x9999aa) => new THREE.MeshBasicMaterial({ color });
      return new Proxy({ screens: [m(0x33ccff), m(0x33ffcc), m(0xffcc33)] }, {
        get(target, prop) {
          if (!(prop in target)) target[prop] = m();
          return target[prop];
        },
      });
    };
    const inspectShipRoot = (root) => {
      let meshes = 0;
      let totalLines = 0;
      let totalLineVerts = 0;
      root.traverse((o) => {
        if (o.isMesh) meshes++;
        if (o.isLineSegments) {
          totalLines++;
          totalLineVerts += o.geometry?.attributes?.position?.count || 0;
        }
      });
      const directLines = root.children.filter((o) => o.isLineSegments);
      return {
        meshes,
        totalLines,
        totalLineVerts,
        directLineCount: directLines.length,
        directLineMask: directLines[0]?.layers?.mask ?? null,
      };
    };

    const syncShip = buildShip(new THREE.Scene(), {
      builder: new Builder(), mats: makeMats(), rng: rng(2024), autoLoad: false,
    }, new THREE.Vector3(0, 0, 0));
    const asyncShip = buildShip(new THREE.Scene(), {
      builder: new Builder(), mats: makeMats(), rng: rng(2024), autoLoad: false,
    }, new THREE.Vector3(0, 0, 0));

    for (const id of classes) {
      const syncRoot = syncShip.loadFromBuffer(id, buffers[id]);
      const asyncRoot = await asyncShip.ensureClassLoaded(id);
      assert.ok(asyncRoot, `${id}: ensureClassLoaded returned root`);
      assert.equal(typeof asyncRoot.userData.inkReady?.then, 'function', `${id}: expected async inkReady promise`);
      await asyncRoot.userData.inkReady;

      const syncStats = inspectShipRoot(syncRoot);
      const asyncStats = inspectShipRoot(asyncRoot);
      assert.equal(syncStats.directLineCount, 1, `${id}: sync ship should have 1 consolidated hull LineSegments`);
      assert.equal(asyncStats.directLineCount, 1, `${id}: async ship must preserve 1 consolidated hull LineSegments, got ${asyncStats.directLineCount}`);
      assert.equal(asyncStats.directLineMask, syncStats.directLineMask, `${id}: consolidated hull ink layer mask must match sync`);
      assert.equal(asyncStats.totalLines, syncStats.totalLines, `${id}: total LineSegments count must match sync`);
      assert.equal(asyncStats.totalLineVerts, syncStats.totalLineVerts, `${id}: consolidated ink vertex count must match sync`);
      assert.equal(asyncStats.meshes, syncStats.meshes, `${id}: merged mesh count must match sync`);
    }
  } finally {
    globalThis.fetch = origFetch;
    if (origWindow === undefined) delete globalThis.window;
    else globalThis.window = origWindow;
  }
  console.log('PASS: async ship mount preserves consolidated ink LineSegments parity across all 3 classes');
}

// 7. TrophyPedestal and EvaSystem adopt pre-allocated point lights without adding new lights.
{
  const { TrophyPedestal } = await import('../src/trophies.js');
  const { EvaSystem } = await import('../src/eva.js');

  const countPointLights = (root) => {
    let n = 0;
    root.traverse((o) => { if (o.isPointLight) n++; });
    return n;
  };

  // TrophyPedestal adopts injected light without adding to lights group or scene.
  const trophyScene = new THREE.Scene();
  const stationLights = new THREE.Group();
  const preallocatedTrophyLight = new THREE.PointLight(0x8ef4ff, 0, 4.8, 2);
  stationLights.add(preallocatedTrophyLight);
  trophyScene.add(stationLights);
  const beforeTrophyLights = countPointLights(trophyScene);

  const pedestal = new TrophyPedestal(trophyScene, {
    lights: stationLights,
    light: preallocatedTrophyLight,
  });
  assert.equal(pedestal.light, preallocatedTrophyLight, 'TrophyPedestal must adopt injected light');
  assert.equal(preallocatedTrophyLight.intensity, 2.2, 'TrophyPedestal must initialize adopted light intensity to 2.2');
  assert.equal(
    countPointLights(trophyScene),
    beforeTrophyLights,
    'TrophyPedestal must not add new PointLights when light is injected',
  );

  // EvaSystem adopts injected lampLight without adding a duplicate light to scene.
  const evaScene = new THREE.Scene();
  const preallocatedEvaLight = new THREE.PointLight(0xffe6c0, 0, 34, 1.7);
  evaScene.add(preallocatedEvaLight);
  const beforeEvaLights = countPointLights(evaScene);

  const m = (color = 0x9999aa) => new THREE.MeshBasicMaterial({ color });
  const mats = new Proxy({ beam: new THREE.MeshBasicMaterial({ color: 0xffe6c0, transparent: true, opacity: 0.2 }) }, {
    get(target, prop) {
      if (!(prop in target)) target[prop] = m();
      return target[prop];
    },
  });
  const starshipStub = { group: new THREE.Group(), interior: new THREE.Group() };
  const eva = new EvaSystem(starshipStub, {
    mats,
    origin: { x: 0, y: 0, z: 0 },
    hatchLocal: { x: 0, y: 0, z: 0 },
    scene: evaScene,
    lampLight: preallocatedEvaLight,
  });
  assert.equal(eva.lampLight, preallocatedEvaLight, 'EvaSystem must adopt injected lampLight');
  assert.equal(preallocatedEvaLight.intensity, 0, 'EvaSystem must keep adopted lampLight intensity at 0 while inactive');
  assert.equal(
    countPointLights(evaScene),
    beforeEvaLights,
    'EvaSystem must not add new PointLights when lampLight is injected',
  );
  console.log('PASS: TrophyPedestal and EvaSystem adopt pre-allocated point lights without adding new lights');
}

// 8. createLazyLoader deduplicates in-flight loads, resets on rejection, invokes onHit on cache hits,
//    tracks isPending(), and replaces the ten manual *Promise variables in src/main.js.
{
  const removedVars = [
    'lastLightPromise', 'skyRunPromise', 'orbitalPromise', 'vaultPromise', 'worldMapPromise',
    'galaxyMapPromise', 'leviathanPromise', 'skySongPromise', 'trophiesPromise', 'baseBuildPromise',
  ];
  for (const name of removedVars) {
    assert.doesNotMatch(mainSource, new RegExp(`\\b${name}\\b`), `Removed promise variable ${name} must not appear in src/main.js`);
  }
  assert.match(mainSource, /!starship && !orbitalLoader\.isPending\(\)/, 'Frame loop must check orbitalLoader.isPending()');
  assert.match(mainSource, /!trophies && !trophiesLoader\.isPending\(\)/, 'Frame loop must check trophiesLoader.isPending()');

  const helperStart = mainSource.indexOf('function createLazyLoader(');
  const helperEnd = mainSource.indexOf('\n}', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'Expected createLazyLoader definition in src/main.js');
  const createLazyLoader = new Function(`${mainSource.slice(helperStart, helperEnd + 2)}\nreturn createLazyLoader;`)();

  let cached = null;
  let loadCalls = 0;
  let hitValues = [];
  let resolveLoad, rejectLoad;
  const loader = createLazyLoader(
    () => cached,
    () => {
      loadCalls++;
      return new Promise((res, rej) => { resolveLoad = res; rejectLoad = rej; });
    },
    (val) => hitValues.push(val),
  );

  // Initial state: not pending.
  assert.equal(loader.isPending(), false);

  // First call starts load; concurrent call shares the exact in-flight promise.
  const p1 = loader();
  const p2 = loader();
  assert.equal(p1, p2, 'Concurrent calls must share one in-flight promise');
  assert.equal(loader.isPending(), true);
  await Promise.resolve();
  assert.equal(loadCalls, 1);

  // Rejection clears pending state and rethrows so subsequent calls retry.
  rejectLoad(new Error('transient import error'));
  await assert.rejects(p1, /transient import error/);
  await assert.rejects(p2, /transient import error/);
  assert.equal(loader.isPending(), false);

  // Retry succeeds, sets cache, and clears pending state.
  const p3 = loader();
  assert.equal(loader.isPending(), true);
  await Promise.resolve();
  assert.equal(loadCalls, 2);
  const instance = { id: 'subsystem' };
  cached = instance;
  resolveLoad(instance);
  assert.equal(await p3, instance);
  assert.equal(loader.isPending(), false);
  assert.deepEqual(hitValues, [], 'onHit must not fire during initial load');

  // Subsequent call hits cache and invokes onHit without calling load again.
  assert.equal(await loader(), instance);
  assert.equal(loadCalls, 2);
  assert.deepEqual(hitValues, [instance]);
  console.log('PASS: createLazyLoader memoization, rejection reset, onHit, and isPending() verified');
}

// 9. Horizon textures are deferred during boot and baked incrementally in startWarmup,
//    with synchronous flush on early exterior exit, orbital entry, or srMode speedrun start.
{
  const outsideSource = readFileSync(resolve(ROOT, 'src/outside.js'), 'utf8');
  const lifeSource = readFileSync(resolve(ROOT, 'src/life.js'), 'utf8');

  assert.match(
    outsideSource,
    /paintRidges\(\{\s*deferred:\s*true,/,
    'src/outside.js must call paintRidges with { deferred: true }',
  );
  assert.match(
    outsideSource,
    /horizonStages:\s*\[ridgesBake\.bake\]/,
    'src/outside.js must expose horizonStages on the returned world',
  );
  assert.match(
    lifeSource,
    /buildClouds\(r,\s*\{\s*deferred:\s*true\s*\}\)/,
    'src/life.js must call buildClouds with { deferred: true }',
  );
  assert.match(
    lifeSource,
    /buildVarrel\(\{\s*deferred:\s*true\s*\}\)/,
    'src/life.js must call buildVarrel with { deferred: true }',
  );
  assert.match(
    lifeSource,
    /this\.horizonStages\s*=\s*this\.cosmicSky\.horizonStages/,
    'LivingWorld must expose cosmicSky.horizonStages',
  );

  const warmupFn = mainSource.slice(
    mainSource.indexOf('function startWarmup()'),
    mainSource.indexOf('function finalizeStartup()'),
  );
  const horizonIdx = warmupFn.indexOf('...horizonStages');
  const firstCompileIdx = warmupFn.indexOf("name: 'vault-compile'");
  assert.ok(
    horizonIdx !== -1 && firstCompileIdx !== -1 && horizonIdx < firstCompileIdx,
    'startWarmup() must prepend horizonStages ahead of shader compile stages',
  );

  const orbitalStart = mainSource.indexOf('const orbitalLoader =');
  const orbitalEnd = mainSource.indexOf('async function ensureAllSubsystems()');
  assert.ok(orbitalStart >= 0 && orbitalEnd > orbitalStart, 'Expected orbitalLoader before ensureAllSubsystems');
  const orbitalFn = mainSource.slice(orbitalStart, orbitalEnd);
  assert.match(
    orbitalFn,
    /flushHorizonStages\(\);/,
    'orbitalLoader / ensureOrbital() must flush horizon stages before orbital frames render',
  );

  assert.match(
    mainSource,
    /if\s*\(targetAboard \|\| dest === 'camp' \|\| dest === 'rover' \|\| dest === 'ship' \|\| dest === 'fly'\)\s*\{\s*flushHorizonStages\(\);\s*\}/,
    'goTo() must flush horizon stages on exterior and orbital fast-travel',
  );

  assert.match(
    mainSource,
    /if\s*\(!exteriorTriggered && \(controls\.zone === 'airlock' \|\| inOpen\(\)\)\)\s*\{\s*flushHorizonStages\(\);\s*triggerExteriorAssets\(\);/,
    'main loop must flush incomplete horizon stages on early bay exit',
  );

  const finalizeFn = mainSource.slice(
    mainSource.indexOf('function finalizeStartup()'),
    mainSource.indexOf('function registerServiceWorker()'),
  );
  assert.match(
    finalizeFn,
    /if\s*\(srMode === '1' \|\| srMode === 'fast'\)\s*\{\s*flushHorizonStages\(\);/,
    'finalizeStartup() must flush horizon stages when srMode starts a speedrun',
  );
  console.log('PASS: deferred horizon textures are scheduled in startWarmup and flushed on early exit / srMode');
}

// 10. buildOutside defers all static landmark EdgesGeometry calls via scheduleInkEdges,
//     attaches quadrant-batched layer-1 outlines on inkReady, and preserves synchronous
//     track offsets for minable crystals and boulders.
{
  const { buildOutside } = await import('../src/outside.js');
  const { crewFigure, CREW } = await import('../src/crew.js');

  const countEdgesCalls = (fn) => {
    let calls = 0;
    let inCopy = 0;
    const origSetAttr = THREE.BufferGeometry.prototype.setAttribute;
    const origCopy = THREE.EdgesGeometry.prototype.copy;
    THREE.EdgesGeometry.prototype.copy = function (...args) {
      inCopy++;
      try { return origCopy.apply(this, args); }
      finally { inCopy--; }
    };
    THREE.BufferGeometry.prototype.setAttribute = function (name, attr) {
      if (!inCopy && this.type === 'EdgesGeometry' && name === 'position') calls++;
      return origSetAttr.call(this, name, attr);
    };
    try {
      return { result: fn(), calls };
    } finally {
      THREE.BufferGeometry.prototype.setAttribute = origSetAttr;
      THREE.EdgesGeometry.prototype.copy = origCopy;
    }
  };

  const countEdgesCallsAsync = async (fn) => {
    let calls = 0;
    let inCopy = 0;
    const origSetAttr = THREE.BufferGeometry.prototype.setAttribute;
    const origCopy = THREE.EdgesGeometry.prototype.copy;
    THREE.EdgesGeometry.prototype.copy = function (...args) {
      inCopy++;
      try { return origCopy.apply(this, args); }
      finally { inCopy--; }
    };
    THREE.BufferGeometry.prototype.setAttribute = function (name, attr) {
      if (!inCopy && this.type === 'EdgesGeometry' && name === 'position') calls++;
      return origSetAttr.call(this, name, attr);
    };
    try {
      return { result: await fn(), calls };
    } finally {
      THREE.BufferGeometry.prototype.setAttribute = origSetAttr;
      THREE.EdgesGeometry.prototype.copy = origCopy;
    }
  };

  // Warm the one-time cached unit box edges template before measuring buildOutside.
  {
    const warm = new Builder();
    warm.box(1, 1, 1, new THREE.MeshBasicMaterial(), 0, 0, 0);
    warm.finish(new THREE.Group());
  }

  const makeMats = () => {
    const m = (color = 0x9999aa) => new THREE.MeshToonMaterial({ color });
    return new Proxy({
      mesaVertex: new THREE.MeshToonMaterial({ vertexColors: true }),
      screens: [m(0x33ccff), m(0x33ffcc), m(0xffcc33)],
    }, {
      get(target, prop) {
        if (!(prop in target)) target[prop] = m();
        return target[prop];
      },
    });
  };

  const origDocument = globalThis.document;
  const origPath2D = globalThis.Path2D;
  const noopGrad = { addColorStop() {} };
  const fakeCtx = new Proxy({
    createRadialGradient: () => noopGrad,
    createLinearGradient: () => noopGrad,
    getImageData: () => ({ data: new Uint8ClampedArray(16) }),
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return () => {};
    },
  });
  globalThis.document = {
    hidden: false,
    createElement: () => ({ width: 64, height: 64, getContext: () => fakeCtx }),
  };
  globalThis.Path2D = class Path2D {
    moveTo() {}
    lineTo() {}
    closePath() {}
  };

  try {
    const outsideScene = new THREE.Scene();
    const mats = makeMats();
    const props = new Builder({ asyncInk: true });
    const { result: { outside, propsGroup }, calls: syncEdgesCalls } = await countEdgesCallsAsync(async () => {
      const out = await buildOutside(outsideScene, { mats, rng: rng(4242), props });
      const pg = props.finish(outsideScene);
      return { outside: out, propsGroup: pg };
    });

    // Only tracked boulders (non-cached IcosahedronGeometry) plus the 1 shared
    // dynamic instanced-chime unit cylinder may invoke EdgesGeometry synchronously;
    // all static landmark sites and non-tracked props must be deferred.
    assert.equal(
      syncEdgesCalls,
      outside.boulders.length + 1,
      `Expected synchronous EdgesGeometry calls (${syncEdgesCalls}) to equal tracked boulders (${outside.boulders.length}) + 1 instanced chime template`,
    );
    assert.equal(typeof outside.inkReady?.then, 'function', 'buildOutside must expose world.inkReady promise');
    assert.equal(typeof propsGroup.userData.inkReady?.then, 'function', 'async props group must expose inkReady promise');

    // Tracked crystals and boulders have synchronous mesh + ink buffer ranges immediately.
    assert.ok(outside.crystals.length > 0 && outside.boulders.length > 0, 'expected minable crystals and boulders');
    for (const c of outside.crystals) {
      assert.ok(c.track.length >= 2, 'crystal track offsets must be populated synchronously');
      for (const seg of c.track) assert.ok(seg.attr && seg.count > 0, 'crystal track entry has valid attr and count');
    }
    for (const b of outside.boulders) {
      assert.equal(b.track.length, 2, 'boulder track must record mesh and ink offsets synchronously');
      assert.ok(b.track[0].attr && b.track[0].count > 0, 'boulder mesh track entry has valid attr and count');
      assert.ok(b.track[1].attr && b.track[1].count >= 0, 'boulder ink track entry has valid attr');
    }

    // Before inkReady resolves, exterior landmark group has only the 1 batched dynamic chime LineSegments.
    const beforeOutside = countTypes(outside.group);
    assert.equal(beforeOutside.lines, 1, 'expected only 1 synchronous LineSegments (instanced chimes) before outside.inkReady');

    // Track dispose events on live geometries still owned by meshes in outside.group.
    const liveGeosBefore = new Set();
    outside.group.traverse((o) => { if (o.isMesh && o.geometry) liveGeosBefore.add(o.geometry); });
    let liveDisposed = 0;
    for (const g of liveGeosBefore) g.addEventListener('dispose', () => { liveDisposed++; });

    await Promise.all([outside.inkReady, propsGroup.userData.inkReady]);

    assert.equal(liveDisposed, 0, 'deferred landmark ink must not dispose geometries still owned by live meshes');
    const afterOutside = countTypes(outside.group);
    assert.ok(afterOutside.lines > 1, `expected landmark LineSegments after outside.inkReady (got ${afterOutside.lines})`);
    assert.ok(afterOutside.lines <= 26, `expected quadrant-batched landmark LineSegments <= 26 after outside.inkReady (got ${afterOutside.lines})`);
    outside.group.traverse((o) => {
      if (o.isLineSegments) {
        assert.equal(o.layers.mask, 1 << 1, 'all deferred landmark LineSegments must ride layer 1');
      }
    });
    const propsLines = propsGroup.children.filter((c) => c.isLineSegments);
    assert.ok(propsLines.length >= 2, 'propsGroup should have both sync (precomputed/tracked) and deferred layer-1 ink');
    for (const segs of propsLines) {
      assert.equal(segs.layers.mask, 1 << 1, 'all propsGroup LineSegments must ride layer 1');
    }

    // Boot-time crewFigure builders also defer non-tracked EdgesGeometry calls.
    const toonStub = { make: ({ color = 0xffffff } = {}) => new THREE.MeshToonMaterial({ color }) };
    const { result: fig, calls: crewSyncCalls } = countEdgesCalls(() => crewFigure(mats, toonStub, CREW[0]));
    assert.equal(crewSyncCalls, 0, `crewFigure must make 0 synchronous EdgesGeometry calls (got ${crewSyncCalls})`);
    const crewInkPromises = [];
    fig.traverse((o) => {
      if (typeof o.userData?.inkReady?.then === 'function') crewInkPromises.push(o.userData.inkReady);
    });
    assert.ok(crewInkPromises.length >= 3, 'crewFigure sub-builders must expose inkReady promises');
    await Promise.all(crewInkPromises);
    assert.ok(countTypes(fig).lines > 0, 'crewFigure must attach layer-1 LineSegments after inkReady');
    fig.traverse((o) => {
      if (o.isLineSegments) assert.equal(o.layers.mask, 1 << 1, 'crewFigure LineSegments must ride layer 1');
    });

    console.log(`PASS: buildOutside and crewFigure defer non-tracked EdgesGeometry (sync calls=${syncEdgesCalls}, deferred landmark lines=${afterOutside.lines})`);
  } finally {
    if (origDocument === undefined) delete globalThis.document;
    else globalThis.document = origDocument;
    if (origPath2D === undefined) delete globalThis.Path2D;
    else globalThis.Path2D = origPath2D;
  }
}
