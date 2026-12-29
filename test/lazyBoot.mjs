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
    // Deferred exterior gameplay modules & their depth-2 dependencies
    'src/flora.js',
    'src/fauna.js',
    'src/wildlifeHull.js',
    'src/deposits.js',
    'src/wardens.js',
    'src/wardenFields.js',
    'src/wardenImpact.js',
    'src/gear.js',
    'src/weaponFx.js',
    'src/cover.js',
    'src/frameModels.js',
    'src/lockerModels.js',
    'src/exoFx.js',
    'src/geysers.js',
    'src/weather.js',
    'src/worldEvents.js',
    'src/visorScan.js',
    'src/biomes.js',
    'src/fungal.js',
    'src/staticHull.js',
    'src/vehicles.js',
    'src/surfaceFlight.js',
  ];
  const leaked = mustBeDeferred.filter((m) => graph.has(m));
  assert.deepEqual(
    leaked,
    [],
    `Deferred modules leaked into static import graph of src/main.js: ${leaked.join(', ')}`,
  );
  assert.ok(
    graph.size <= 64,
    `Expected trimmed static local boot graph <= 64 files (<= 65 with vendor/three), got ${graph.size}`,
  );
  console.log(`PASS: static import graph excludes all ${mustBeDeferred.length} deferred modules (${graph.size} static local files)`);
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
    'exteriorPromise',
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

// 9. Newly async cold Combat start, same-realm travel, and vehicle control callbacks
//    abort stale completions after competing actions, title close, realm change, or leaving vehicle.
{
  const piece = (start, end) => {
    const a = mainSource.indexOf(start);
    const b = mainSource.indexOf(end, a);
    assert.ok(a >= 0 && b > a, `Expected production block starting with ${start}`);
    return mainSource.slice(a, b);
  };
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };

  const factory = new Function(
    'THREE', 'ABOARD_AT', 'ROOM', 'HALL', 'POD', 'ORBIT', 'DECK', 'TRANSIT_DESTS', 'FAST_TRAVEL_DESTS', 'INTRO', 'env',
    `let {
      controls, ui, menu, storage, positionRestore, settings, persisted, speedrunActive,
      fade, firstEntry, intro, dawn, summaryIn, leviathan, deepSpace, sound, canvas,
      ship, starship, outside, pod, playerRig, lastPad, lastZoneId,
      gear, rover, shuttle, exteriorLoaded,
      inShip, nearRover, titleSummary, withLastLight, receiverCommand, pip, codex,
      readSavedPosition, savedPositionNeedsRealm, ensureRealmForPosition, loadPosition,
      resetExpedition, switchField, parkVehicles, endEva, saveSettings,
      loadBaseBuild, kitHud, loadWorldMap, resumeExpedition, ensureVault, arriveInBay,
      relock, hintText, apply, activePad, boardShip, startFade, triggerExteriorAssets,
      loadOrbital, ensureExterior, ensureOrbital, groundHeight,
    } = env;
    let pendingActionGen = 0;
    const beginPendingAction = () => ++pendingActionGen;
    const isCurrentAction = (gen) => gen === pendingActionGen;
    ${piece('function takeControls()', '// Other star systems have nowhere to land')}
    ${piece('function startOperation()', 'function hearSignal(')}
    ${piece('async function startExpedition(kind)', '// Direct jumps that sound like the transit beam')}
    ${piece('function goTo(dest)', 'function getWaypoints()')}
    return {
      takeControls,
      enterRover,
      startOperation,
      startExpedition,
      goTo,
      setEnv(patch) {
        if ('gear' in patch) gear = patch.gear;
        if ('rover' in patch) rover = patch.rover;
        if ('shuttle' in patch) shuttle = patch.shuttle;
        if ('exteriorLoaded' in patch) exteriorLoaded = patch.exteriorLoaded;
        if ('fade' in patch) fade = patch.fade;
        if ('firstEntry' in patch) firstEntry = patch.firstEntry;
        if ('ensureExterior' in patch) ensureExterior = patch.ensureExterior;
      },
      getState: () => ({ firstEntry, pendingActionGen }),
    };`,
  );

  const makeHarness = (overrides = {}) => {
    const events = [];
    const extGate = deferred();
    const state = {
      inShip: true,
      nearRover: true,
    };
    const controls = {
      mode: 'walk',
      frozen: false,
      pos: new THREE.Vector3(0, 0, 0),
      yaw: 0,
      setMode(mode, target) { this.mode = mode; events.push(['setMode', mode, Boolean(target)]); },
      teleport(pos) { this.pos.copy(pos); events.push(['teleport', Math.round(pos.x), Math.round(pos.y), Math.round(pos.z)]); },
      reset() { this.pos.set(0, 0, 0); events.push(['reset']); },
      standUp() {},
    };
    const menu = {
      titleOpen: true,
      open: false,
      hideTitle() { this.titleOpen = false; events.push(['hideTitle']); },
    };
    const env = {
      controls,
      ui: {
        flash: (m) => events.push(['flash', m]),
        sync: () => {},
        setHint: () => {},
        setRoverGauge: () => {},
        hasOpenModal: () => false,
        openReceiver: () => events.push(['openReceiver']),
      },
      menu,
      storage: { writeLocked: false },
      positionRestore: { blocked: false },
      settings: { mode: 'walk', shipClass: 'fighter' },
      persisted: {},
      speedrunActive: false,
      fade: null,
      firstEntry: true,
      intro: { running: false, stop: () => events.push(['intro.stop']), start: () => events.push(['intro.start']), finish: () => {} },
      dawn: { stop: () => {} },
      summaryIn: 0,
      leviathan: null,
      deepSpace: null,
      sound: { play: () => {} },
      canvas: { focus: () => {} },
      ship: { group: { position: new THREE.Vector3(10, 0, 10) }, ensureClassLoaded: () => {} },
      starship: null,
      outside: { camp: { x: 40, y: 0, z: -30 } },
      pod: { pad: { x: -20, z: 0 } },
      playerRig: null,
      lastPad: null,
      lastZoneId: null,
      gear: null,
      rover: null,
      shuttle: null,
      exteriorLoaded: false,
      inShip: () => state.inShip,
      nearRover: () => state.nearRover,
      titleSummary: () => null,
      withLastLight: (fn) => { events.push(['finishOp']); return fn({ operation: () => ({ complete: false }) }); },
      receiverCommand: (cmd) => events.push(['receiverCommand', cmd]),
      pip: { say: () => {} },
      codex: {},
      readSavedPosition: () => null,
      savedPositionNeedsRealm: () => null,
      ensureRealmForPosition: async () => {},
      loadPosition: () => null,
      resetExpedition: () => events.push(['resetExpedition']),
      switchField: () => {},
      parkVehicles: () => {},
      endEva: () => {},
      saveSettings: () => {},
      loadBaseBuild: async () => null,
      kitHud: { preload: async () => null },
      loadWorldMap: async () => null,
      resumeExpedition: () => events.push(['resumeExpedition']),
      ensureVault: async () => {},
      arriveInBay: () => events.push(['arriveInBay']),
      relock: () => {},
      hintText: () => '',
      apply: () => {},
      activePad: () => null,
      boardShip: () => events.push(['boardShip']),
      startFade: (cb) => { events.push(['startFade']); cb(); },
      triggerExteriorAssets: () => {},
      loadOrbital: () => {},
      ensureExterior: () => extGate.promise,
      ensureOrbital: async () => {},
      groundHeight: () => 0,
      ...overrides,
    };
    const api = factory(
      THREE,
      2000,
      { W: 16 },
      { z0: -2, z1: 2 },
      { cx: -20, cz: 0 },
      { x: 0, y: 2100, z: 0 },
      { lower: -4 },
      new Set(['starship', 'podPad']),
      new Set(['bay', 'hall', 'pod', 'camp']),
      false,
      env,
    );
    return { api, env, controls, menu, extGate, state, events };
  };

  // 9a. Cold Combat start superseded by New Expedition must not teleport to blaster locker or trigger finishOp.
  {
    const h = makeHarness();
    const combatPromise = h.api.startOperation();
    const newPromise = h.api.startExpedition('new');
    await newPromise;
    h.api.setEnv({ gear: { caches: [{ gear: 'blaster', x: 50, z: -50 }] }, exteriorLoaded: true });
    h.extGate.resolve();
    await combatPromise;
    assert.ok(h.events.some(([k]) => k === 'resetExpedition'), 'New Expedition should run');
    assert.ok(!h.events.some(([k]) => k === 'finishOp'), 'Superseded cold Combat callback must not run finishOp');
    assert.ok(!h.events.some(([k, x]) => k === 'teleport' && x === 48), 'Superseded cold Combat callback must not teleport to blaster locker');
  }

  // 9b. Cold Combat start aborted if title closed while awaiting ensureExterior.
  {
    const h = makeHarness();
    const combatPromise = h.api.startOperation();
    h.menu.titleOpen = false;
    h.api.setEnv({ gear: { caches: [{ gear: 'blaster', x: 50, z: -50 }] }, exteriorLoaded: true });
    h.extGate.resolve();
    await combatPromise;
    assert.ok(!h.events.some(([k]) => k === 'finishOp'), 'Cold Combat callback must abort if title is no longer open');
  }

  // 9c. Same-realm goTo('camp') superseded by goTo('pod') must not teleport to camp when ensureExterior resolves.
  {
    const h = makeHarness();
    h.menu.titleOpen = false;
    h.api.goTo('camp');
    h.api.goTo('pod');
    h.api.setEnv({ exteriorLoaded: true });
    h.extGate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    const teleports = h.events.filter(([k]) => k === 'teleport');
    assert.equal(teleports.length, 1, 'Only the superseding goTo(pod) teleport should run');
    assert.equal(teleports[0][1], -17, 'Player should remain at pod, not camp');
  }

  // 9d. Same-realm goTo('camp') aborted if player changed realm while awaiting ensureExterior.
  {
    const h = makeHarness();
    h.menu.titleOpen = false;
    h.api.goTo('camp');
    h.controls.pos.y = 2200; // moved aboard Shearwater
    h.api.setEnv({ exteriorLoaded: true });
    h.extGate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(h.events.filter(([k]) => k === 'teleport').length, 0, 'Same-realm goTo must abort after realm change');
  }

  // 9e. Deferred enterRover() and takeControls() respect proximity after await.
  {
    const h1 = makeHarness();
    h1.menu.titleOpen = false;
    h1.api.enterRover();
    h1.state.nearRover = false; // walked away while loading
    h1.api.setEnv({ rover: { park: () => {} }, exteriorLoaded: true });
    h1.extGate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(h1.controls.mode, 'walk', 'enterRover must abort if player walked away during ensureExterior');

    const h2 = makeHarness();
    h2.menu.titleOpen = false;
    h2.api.enterRover();
    h2.state.nearRover = true;
    h2.api.setEnv({ rover: { park: () => {} }, exteriorLoaded: true });
    h2.extGate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(h2.controls.mode, 'drive', 'enterRover succeeds when still near rover and no competing action occurred');

    const h3 = makeHarness();
    h3.menu.titleOpen = false;
    h3.api.takeControls();
    h3.state.inShip = false; // left cockpit while loading
    h3.api.setEnv({ shuttle: { landed: true }, exteriorLoaded: true });
    h3.extGate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(h3.controls.mode, 'walk', 'takeControls must abort if player left ship during ensureExterior');

    const h4 = makeHarness();
    h4.menu.titleOpen = false;
    h4.api.takeControls();
    h4.state.inShip = true;
    h4.api.setEnv({ shuttle: { landed: true }, exteriorLoaded: true });
    h4.extGate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(h4.controls.mode, 'fly', 'takeControls succeeds when still in ship and no competing action occurred');
  }

  console.log('PASS: deferred competing Combat/travel/vehicle callbacks guarded by action generation and post-await state');
}

// 10. Failed ensureExterior constructor rolls back scene/obstacles/interactables/things cleanly
//     and leaves no partial published state, so retry mounts single-copy systems without duplicates.
{
  assert.match(mainSource, /const exteriorLoader = createModuleLoader\(/, 'ensureExterior must use shared createModuleLoader');
  const start = mainSource.indexOf('function runStagedExteriorMount(');
  const end = mainSource.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start, 'Expected runStagedExteriorMount helper in src/main.js');
  const runStagedExteriorMount = new Function(`${mainSource.slice(start, end + 2)}\nreturn runStagedExteriorMount;`)();

  const scene = new THREE.Scene();
  const baseMesh = new THREE.Group();
  scene.add(baseMesh);
  const controls = { obstacles: [{ id: 'base-obs' }] };
  const wildlife = [{ id: 'base-wild' }];
  const flightObstacles = [{ id: 'base-flight' }];
  const interactables = { items: [{ id: 'base-int' }], add(item) { this.items.push(item); } };
  const things = new Map([['base-int', interactables.items[0]]]);
  let published = null;
  let shouldFail = true;

  const attempt = () => runStagedExteriorMount({
    scene,
    controls,
    wildlife,
    flightObstacles,
    interactables,
    things,
    stage: () => {
      const meadowGroup = new THREE.Group();
      const depositsGroup = new THREE.Group();
      scene.add(meadowGroup, depositsGroup);
      controls.obstacles.push({ id: 'dep-obs' }, { id: 'gear-obs' });
      wildlife.push({ id: 'fauna-obs' });
      flightObstacles.push({ id: 'biome-obs' });
      const item = { id: 'cache-blaster' };
      interactables.add(item);
      things.set(item.id, item);
      if (shouldFail) throw new Error('Simulated SerathBiomes constructor failure');
      return { meadowGroup, depositsGroup };
    },
    publish: (staged) => { published = staged; },
  });

  // First attempt fails mid-construction: every scene/array/map mutation must roll back.
  assert.throws(attempt, /Simulated SerathBiomes constructor failure/);
  assert.deepEqual(scene.children, [baseMesh], 'Failed mount must remove all added scene children');
  assert.deepEqual(controls.obstacles, [{ id: 'base-obs' }], 'Failed mount must roll back controls.obstacles');
  assert.deepEqual(wildlife, [{ id: 'base-wild' }], 'Failed mount must roll back wildlife');
  assert.deepEqual(flightObstacles, [{ id: 'base-flight' }], 'Failed mount must roll back flightObstacles');
  assert.deepEqual(interactables.items, [{ id: 'base-int' }], 'Failed mount must roll back interactables.items');
  assert.deepEqual([...things.keys()], ['base-int'], 'Failed mount must roll back things map');
  assert.equal(published, null, 'Failed mount must not publish partial subsystem references');

  // Retry succeeds cleanly with exact single-copy counts (zero duplicates).
  shouldFail = false;
  attempt();
  assert.ok(published !== null, 'Retry should publish staged bundle');
  assert.equal(scene.children.length, 3, 'Retry should mount exact single-copy scene children');
  assert.equal(controls.obstacles.length, 3, 'Retry should register exact single-copy obstacles');
  assert.equal(wildlife.length, 2, 'Retry should register exact single-copy wildlife');
  assert.equal(flightObstacles.length, 2, 'Retry should register exact single-copy flightObstacles');
  assert.equal(interactables.items.length, 2, 'Retry should register exact single-copy interactables');
  assert.equal(things.size, 2, 'Retry should register exact single-copy things');
  console.log('PASS: runStagedExteriorMount rolls back partial constructor mutations and retries without duplicates');
}
