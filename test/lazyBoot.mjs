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
    graph.size <= 66,
    `Expected trimmed static local boot graph <= 66 files (<= 67 with vendor/three), got ${graph.size}`,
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
    'THREE', 'ABOARD_AT', 'ROOM', 'HALL', 'POD', 'ORBIT', 'DECK', 'TRANSIT_DESTS', 'FAST_TRAVEL_DESTS', 'INTRO', 'SAVE_KEY', 'BASE_SAVE_KEY', 'document', 'env',
    `let {
      controls, ui, menu, storage, positionRestore, settings, persisted, speedrunActive,
      fade, firstEntry, intro, dawn, summaryIn, leviathan, deepSpace, sound, canvas,
      ship, starship, outside, pod, playerRig, lastPad, lastZoneId,
      gear, rover, shuttle, exteriorLoaded,
      inShip, nearRover, titleSummary, withLastLight, receiverCommand, pip, codex,
      readSavedPosition, savedPositionNeedsRealm, ensureRealmForPosition, loadPosition,
      switchField, parkVehicles, endEva, saveSettings, savePosition, syncTitleSoundButton, ensureSkyRun,
      comms, crew, wakeCrew, missions, finale, circuit, echoShards, bell, setRelayRecovered,
      synth, exoFx, frontier, weather, worldEvents, biomes, nurseryHinted, visorScanner,
      baseBuild, roverTurretCool, roverRamCool, spaceMiner, spaceCombat, kitHinted, litFor,
      orbs, life, fauna, meadow, skySong, duskMix, applySky, eva, photoCount, refreshProgress,
      loadBaseBuild, kitHud, loadWorldMap, resumeExpedition, ensureVault, arriveInBay,
      relock, hintText, apply, activePad, boardShip, startFade, triggerExteriorAssets,
      loadOrbital, ensureExterior, ensureOrbital, groundHeight,
      bootCompiled, post, faulted, contextLost, compiledRealms, warmRealmForFade,
    } = env;
    let pendingActionGen = 0;
    const beginPendingAction = () => ++pendingActionGen;
    const isCurrentAction = (gen) => gen === pendingActionGen;
    ${piece('function takeControls()', '// Other star systems have nowhere to land')}
    ${piece('function openTitle({ initial = false } = {})', '// KSO-R4 shows cyan')}
    ${piece('function resetExpedition()', '// --- spacewalk')}
    ${piece('function startOperation()', 'function hearSignal(')}
    ${piece('async function startExpedition(kind)', '// Direct jumps that sound like the transit beam')}
    ${piece('function goTo(dest)', 'function getWaypoints()')}
    return {
      takeControls,
      enterRover,
      openTitle,
      resetExpedition,
      startOperation,
      startExpedition,
      goTo,
      triggerExternalErase: () => beginPendingAction(),
      setEnv(patch) {
        if ('gear' in patch) gear = patch.gear;
        if ('rover' in patch) rover = patch.rover;
        if ('shuttle' in patch) shuttle = patch.shuttle;
        if ('exteriorLoaded' in patch) exteriorLoaded = patch.exteriorLoaded;
        if ('fade' in patch) fade = patch.fade;
        if ('firstEntry' in patch) firstEntry = patch.firstEntry;
        if ('ensureExterior' in patch) ensureExterior = patch.ensureExterior;
        if ('ensureRealmForPosition' in patch) ensureRealmForPosition = patch.ensureRealmForPosition;
        if ('savedPositionNeedsRealm' in patch) savedPositionNeedsRealm = patch.savedPositionNeedsRealm;
        if ('readSavedPosition' in patch) readSavedPosition = patch.readSavedPosition;
        if ('loadPosition' in patch) loadPosition = patch.loadPosition;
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
      resetInput() {},
      standUp() {},
    };
    const menu = {
      titleOpen: true,
      open: false,
      showTitle() { this.titleOpen = true; events.push(['showTitle']); },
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
        closeAllOverlays: () => {},
        openReceiver: () => events.push(['openReceiver']),
        clearToasts: () => {},
      },
      menu,
      storage: { writeLocked: false, removeItem: () => {} },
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
      sound: { play: () => {}, fadeWorld: () => {} },
      canvas: { focus: () => {} },
      ship: { group: { position: new THREE.Vector3(10, 0, 10) }, ensureClassLoaded: () => {} },
      starship: null,
      outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] },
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
      codex: { reset: () => events.push(['codex.reset']), hullNodes: new Set() },
      readSavedPosition: () => null,
      savedPositionNeedsRealm: () => null,
      ensureRealmForPosition: async () => {},
      loadPosition: () => null,
      switchField: () => {},
      parkVehicles: () => {},
      endEva: () => {},
      saveSettings: () => {},
      savePosition: () => {},
      syncTitleSoundButton: () => {},
      ensureSkyRun: async () => undefined,
      comms: { reset: () => {} },
      crew: null,
      wakeCrew: () => {},
      missions: { reset: () => {} },
      finale: null,
      circuit: null,
      echoShards: null,
      bell: null,
      setRelayRecovered: () => {},
      synth: null,
      exoFx: null,
      frontier: null,
      weather: null,
      worldEvents: null,
      biomes: null,
      nurseryHinted: false,
      visorScanner: null,
      baseBuild: null,
      roverTurretCool: 0,
      roverRamCool: 0,
      spaceMiner: null,
      spaceCombat: null,
      kitHinted: false,
      litFor: null,
      orbs: null,
      life: null,
      fauna: null,
      meadow: null,
      skySong: null,
      duskMix: 0,
      applySky: () => {},
      eva: null,
      photoCount: 0,
      refreshProgress: () => {},
      loadBaseBuild: async () => null,
      bootCompiled: false,
      post: null,
      faulted: false,
      contextLost: false,
      compiledRealms: new Set(),
      warmRealmForFade: async () => {},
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
      'solistation-pos',
      'solistation-base',
      { pointerLockElement: null },
      env,
    );
    return { api, env, controls, menu, extGate, state, events };
  };

  // Source guards for external save erase and title Sky Run selection.
  assert.match(mainSource, /codex\.onReload = \(\{ erased \}\) => \{[\s\S]*?saveClearedExternally = true;\s*beginPendingAction\(\);/);
  assert.match(mainSource, /window\.addEventListener\('storage', \(e\) => \{[\s\S]*?saveClearedExternally = true;\s*beginPendingAction\(\);/);
  assert.match(mainSource, /document\.getElementById\('titleRun'\)\.onclick = \(\) => \{\s*const gen = beginPendingAction\(\);[\s\S]*?if \(isCurrentAction\(gen\) && menu\?\.titleOpen\) sr\.show\('select'\);/);

  // 9a. Cold Combat start superseded by New Expedition must not teleport to blaster locker or trigger finishOp.
  {
    const h = makeHarness();
    const combatPromise = h.api.startOperation();
    const newPromise = h.api.startExpedition('new');
    await newPromise;
    h.api.setEnv({ gear: { caches: [{ gear: 'blaster', x: 50, z: -50 }] }, exteriorLoaded: true });
    h.extGate.resolve();
    await combatPromise;
    assert.ok(h.events.some(([k]) => k === 'codex.reset'), 'New Expedition should run resetExpedition');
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

  // 9b2. Fresh Combat start after returning to Title during the opening (firstEntry === false)
  // must still teleport beside the blaster locker, hide Title, and trigger finishOp.
  {
    const h = makeHarness({ firstEntry: false });
    const combatPromise = h.api.startOperation();
    h.api.setEnv({ gear: { caches: [{ gear: 'blaster', x: 50, z: -50 }] }, exteriorLoaded: true });
    h.extGate.resolve();
    await combatPromise;
    assert.equal(h.menu.titleOpen, false, 'Fresh Combat start should hide Title even when firstEntry is false');
    assert.ok(h.events.some(([k, x]) => k === 'teleport' && x === 48), 'Fresh Combat start should teleport beside the blaster locker');
    assert.ok(h.events.some(([k]) => k === 'finishOp'), 'Fresh Combat start should run finishOp');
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

  // 9f. Late awaited startExpedition('continue') aborted when openTitle() reopens title while loading.
  {
    const realmGate = deferred();
    const h = makeHarness({
      readSavedPosition: () => ({ x: 40, y: 0, z: -30, yaw: 0, pitch: 0 }),
      savedPositionNeedsRealm: () => 'exterior',
      ensureRealmForPosition: () => realmGate.promise,
      loadPosition: () => ({ pos: new THREE.Vector3(40, 0, -30), yaw: 0, pitch: 0 }),
    });
    const expPromise = h.api.startExpedition('continue');
    await Promise.resolve();
    h.api.openTitle();
    assert.equal(h.menu.titleOpen, true, 'openTitle keeps title open');
    realmGate.resolve();
    const started = await expPromise;
    assert.equal(started, false, 'Late awaited expedition must abort after openTitle() reopen');
    assert.equal(h.menu.titleOpen, true, 'Title must remain open after aborted late expedition');
    assert.ok(!h.events.some(([k]) => k === 'hideTitle'), 'Aborted late expedition must not hide title');
    assert.ok(!h.events.some(([k]) => k === 'teleport'), 'Aborted late expedition must not teleport');
    assert.ok(!h.events.some(([k]) => k === 'resumeExpedition'), 'Aborted late expedition must not resume');
  }

  // 9g. Late awaited startExpedition('continue') aborted after resetExpedition() or external save erase.
  {
    const realmGate1 = deferred();
    const h1 = makeHarness({
      readSavedPosition: () => ({ x: 40, y: 0, z: -30, yaw: 0, pitch: 0 }),
      savedPositionNeedsRealm: () => 'exterior',
      ensureRealmForPosition: () => realmGate1.promise,
      loadPosition: () => ({ pos: new THREE.Vector3(40, 0, -30), yaw: 0, pitch: 0 }),
    });
    const exp1 = h1.api.startExpedition('continue');
    await Promise.resolve();
    h1.api.resetExpedition();
    realmGate1.resolve();
    assert.equal(await exp1, false, 'Late awaited expedition must abort after resetExpedition()');
    assert.ok(!h1.events.some(([k]) => k === 'hideTitle'), 'Reset-aborted expedition must not hide title');

    const realmGate2 = deferred();
    const h2 = makeHarness({
      readSavedPosition: () => ({ x: 40, y: 0, z: -30, yaw: 0, pitch: 0 }),
      savedPositionNeedsRealm: () => 'exterior',
      ensureRealmForPosition: () => realmGate2.promise,
      loadPosition: () => ({ pos: new THREE.Vector3(40, 0, -30), yaw: 0, pitch: 0 }),
    });
    const exp2 = h2.api.startExpedition('continue');
    await Promise.resolve();
    h2.api.triggerExternalErase();
    realmGate2.resolve();
    assert.equal(await exp2, false, 'Late awaited expedition must abort after external save erase');
    assert.ok(!h2.events.some(([k]) => k === 'resumeExpedition'), 'Erase-aborted expedition must not resume');
  }

  // 9h. Uninterrupted startExpedition('new') adopts the post-reset action generation and completes normally.
  {
    const h = makeHarness();
    const started = await h.api.startExpedition('new');
    assert.equal(started, true, 'Uninterrupted startExpedition(new) must complete');
    assert.equal(h.menu.titleOpen, false, 'Uninterrupted startExpedition(new) must hide title');
    assert.ok(h.events.some(([k]) => k === 'arriveInBay'), 'Uninterrupted startExpedition(new) must arrive in bay');
  }

  console.log('PASS: deferred competing Combat/travel/vehicle/title/reset/erase callbacks guarded by action generation and post-await state');
}

// 10. Atomic exterior readiness gate: post-publish sync throw rolls back readiness, disposes newly
//     staged geo/material/textures, restores existing group/object mutations, retries cleanly,
//     and fails terminally with explicit reload if rollback itself fails.
{
  assert.match(mainSource, /const exteriorLoader = createModuleLoader\(/, 'ensureExterior must use shared createModuleLoader');
  const loaderStart = mainSource.indexOf('function createLazyLoader(');
  const loaderEnd = mainSource.indexOf('\n}', loaderStart);
  assert.ok(loaderStart >= 0 && loaderEnd > loaderStart, 'Expected createLazyLoader helper in src/main.js');
  const createLazyLoader = new Function(`${mainSource.slice(loaderStart, loaderEnd + 2)}\nreturn createLazyLoader;`)();

  const start = mainSource.indexOf('function runStagedExteriorMount(');
  const end = mainSource.indexOf('\nconst exteriorLoader =', start);
  assert.ok(start >= 0 && end > start, 'Expected runStagedExteriorMount helper in src/main.js');
  const runStagedExteriorMount = new Function(`${mainSource.slice(start, end)}\nreturn runStagedExteriorMount;`)();

  // 10a. Post-publish sync throw must NOT leave exteriorLoaded=true or return cached bundle on next call.
  {
    const scene = new THREE.Scene();
    const existingGroup = new THREE.Group();
    const existingGeo = new THREE.BoxGeometry(1, 1, 1);
    const existingTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const existingMat = new THREE.MeshBasicMaterial({ map: existingTex });
    const existingMesh = new THREE.Mesh(existingGeo, existingMat);
    existingGroup.add(existingMesh);
    scene.add(existingGroup);

    const sharedMat = new THREE.MeshBasicMaterial({ color: 0x336699 });
    const sharedTex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    const preservedObj = new THREE.Group();
    const preservedGeo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
    const preservedMat = new THREE.MeshBasicMaterial({ color: 0xabcdef });
    preservedObj.add(new THREE.Mesh(preservedGeo, preservedMat));

    let existingGeoDisposed = 0, existingMatDisposed = 0, existingTexDisposed = 0;
    let sharedMatDisposed = 0, sharedTexDisposed = 0, preservedGeoDisposed = 0;
    existingGeo.dispose = () => { existingGeoDisposed++; };
    existingMat.dispose = () => { existingMatDisposed++; };
    existingTex.dispose = () => { existingTexDisposed++; };
    sharedMat.dispose = () => { sharedMatDisposed++; };
    sharedTex.dispose = () => { sharedTexDisposed++; };
    preservedGeo.dispose = () => { preservedGeoDisposed++; };

    let stagedGeoDisposed = 0, stagedMatDisposed = 0, stagedTexDisposed = 0;
    const controls = { obstacles: [{ id: 'base-obs' }], paceMul: 1, jetBurn: 3.6, dashMax: 2 };
    const wildlife = [{ id: 'base-wild' }];
    const flightObstacles = [{ id: 'base-flight' }];
    const interactables = { items: [{ id: 'base-int' }], add(item) { this.items.push(item); } };
    const things = new Map([['base-int', interactables.items[0]]]);
    const origPackOnChange = () => 'orig';
    const pack = { onChange: origPackOnChange };
    const compiledRealms = new Set(['surface', 'surface-far']);

    let published = null;
    let exteriorLoaded = false;
    let shouldFailSync = true;
    let loadCount = 0;

    const loader = createLazyLoader(
      () => (exteriorLoaded ? published : null),
      () => {
        loadCount++;
        return runStagedExteriorMount({
          scene,
          controls,
          wildlife,
          flightObstacles,
          interactables,
          things,
          pack,
          preservedObjects: [preservedObj],
          sharedMaterials: [sharedMat],
          sharedTextures: [sharedTex],
          compiledRealms,
          stage: () => {
            const stagedTex = new THREE.DataTexture(new Uint8Array([10, 20, 30, 255]), 1, 1);
            const stagedGeo = new THREE.BoxGeometry(2, 2, 2);
            const stagedMat = new THREE.MeshBasicMaterial({ map: stagedTex });
            stagedGeo.dispose = () => { stagedGeoDisposed++; };
            stagedMat.dispose = () => { stagedMatDisposed++; };
            stagedTex.dispose = () => { stagedTexDisposed++; };

            const stagedGroup = new THREE.Group();
            stagedGroup.add(new THREE.Mesh(stagedGeo, stagedMat));
            stagedGroup.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat));
            stagedGroup.add(preservedObj); // simulate Gear reparenting playerRig.fpArms
            scene.add(stagedGroup);

            // Simulate mutating an existing scene group as well
            const addedToExisting = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshBasicMaterial());
            existingGroup.add(addedToExisting);

            controls.obstacles.push({ id: 'dep-obs' });
            controls.paceMul = 1.25;
            controls.jetBurn = 2.1;
            controls.dashMax = 3;
            wildlife.push({ id: 'fauna-obs' });
            flightObstacles.push({ id: 'biome-obs' });
            const item = { id: 'cache-blaster' };
            interactables.add(item);
            things.set(item.id, item);
            pack.onChange = () => 'gear';
            return { stagedGroup };
          },
          publish: (staged) => { published = staged; },
          sync: () => {
            compiledRealms.delete('surface-far');
            if (shouldFailSync) throw new Error('Simulated post-publish syncWorldFromCodex failure');
          },
          markReady: () => { exteriorLoaded = true; },
          unpublish: () => {
            published = null;
            exteriorLoaded = false;
          },
        });
      },
    );

    await assert.rejects(loader(), /Simulated post-publish syncWorldFromCodex failure/);
    assert.equal(exteriorLoaded, false, 'Post-publish sync failure must keep exteriorLoaded false');
    assert.equal(published, null, 'Post-publish sync failure must unpublish refs');
    assert.deepEqual(scene.children, [existingGroup], 'Post-publish sync failure must remove staged scene children');
    assert.deepEqual(existingGroup.children, [existingMesh], 'Post-publish sync failure must restore existing group children');
    assert.equal(preservedObj.parent, null, 'Post-publish sync failure must restore reparented preserved objects');
    assert.equal(stagedGeoDisposed, 1, 'Newly staged geometry must be disposed on rollback');
    assert.equal(stagedMatDisposed, 1, 'Newly staged material must be disposed on rollback');
    assert.equal(stagedTexDisposed, 1, 'Newly staged texture must be disposed on rollback');
    assert.equal(existingGeoDisposed + existingMatDisposed + existingTexDisposed, 0, 'Pre-existing scene resources must not be disposed');
    assert.equal(sharedMatDisposed + sharedTexDisposed + preservedGeoDisposed, 0, 'Shared and preserved resources must not be disposed');
    assert.deepEqual(controls.obstacles, [{ id: 'base-obs' }], 'controls.obstacles must roll back');
    assert.equal(controls.paceMul, 1, 'controls.paceMul must roll back');
    assert.equal(controls.jetBurn, 3.6, 'controls.jetBurn must roll back');
    assert.equal(controls.dashMax, 2, 'controls.dashMax must roll back');
    assert.equal(pack.onChange, origPackOnChange, 'pack.onChange must roll back');
    assert.ok(compiledRealms.has('surface-far'), 'compiledRealms must roll back');

    // Next loader call MUST retry (not return cached bundle) and succeed with exact single-copy counts.
    shouldFailSync = false;
    const bundle = await loader();
    assert.equal(loadCount, 2, 'Next loader call after sync failure must retry instead of returning cached bundle');
    assert.equal(exteriorLoaded, true, 'Successful retry marks exteriorLoaded true');
    assert.equal(bundle, published, 'Successful retry returns ready bundle');
    assert.equal(scene.children.length, 2, 'Retry mounts exact single-copy scene children');
    assert.equal(controls.obstacles.length, 2, 'Retry registers exact single-copy obstacles');
    assert.equal(await loader(), bundle, 'Subsequent call after readiness hits cache');
    assert.equal(loadCount, 2, 'Cached call does not re-run loader');
  }

  // 10b. Real exterior construction rollback (real Gear + ExoFx + playerRig.fpArms + existing group mutation).
  {
    const { Gear } = await import('../src/gear.js');
    const { ExoFx } = await import('../src/exoFx.js');
    const { Pack } = await import('../src/inventory.js');
    const { Codex } = await import('../src/codex.js');

    const scene = new THREE.Scene();
    const outsideGroup = new THREE.Group();
    const existingOutsideMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    outsideGroup.add(existingOutsideMesh);
    scene.add(outsideGroup);

    const sharedGradient = new THREE.DataTexture(new Uint8Array([64, 128, 255, 255]), 2, 1);
    const makeSharedMat = (color = 0x8899aa) => new THREE.MeshToonMaterial({ color, gradientMap: sharedGradient });
    const mats = new Proxy({}, {
      get(target, prop) {
        if (!(prop in target)) target[prop] = makeSharedMat();
        return target[prop];
      },
    });
    // Seed commonly used shared mats before staging so they are recognized as pre-existing shared materials.
    for (const key of ['dark', 'hull', 'hullDark', 'frame', 'rust', 'rock', 'sungold', 'crystal', 'crystalCyan', 'shipHullDark', 'suitWhite', 'metal', 'metalDark', 'chrome', 'gold', 'amber', 'cyan', 'trim', 'glass', 'black', 'screen', 'lamp', 'glow', 'green', 'red', 'orange', 'white', 'teal', 'violet']) {
      void mats[key];
    }

    const fpArms = new THREE.Group();
    const fpArmMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.3, 0.1), makeSharedMat(0xffffff));
    fpArms.add(fpArmMesh);

    const disposedGeos = new Set();
    const disposedMats = new Set();
    const disposedTexs = new Set();
    const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
    const origMatDispose = THREE.Material.prototype.dispose;
    const origTexDispose = THREE.Texture.prototype.dispose;
    THREE.BufferGeometry.prototype.dispose = function () { disposedGeos.add(this); return origGeoDispose.call(this); };
    THREE.Material.prototype.dispose = function () { disposedMats.add(this); return origMatDispose.call(this); };
    THREE.Texture.prototype.dispose = function () { disposedTexs.add(this); return origTexDispose.call(this); };

    try {
      const codex = new Codex({ persist: false });
      const pack = new Pack(codex);
      const origPackHandler = pack.onChange;
      const controls = { obstacles: [], paceMul: 1, jetBurn: 3.6, dashMax: 2, dashCharges: 2, dashRecharge: 1, exoPower: 1 };
      const wildlife = [];
      const flightObstacles = [];
      const interactables = { items: [], add(item) { this.items.push(item); } };
      const things = new Map();
      const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
      const hud = { refresh: () => {}, gain: () => {}, frameGain: () => {} };
      const outside = { group: outsideGroup, mesaTop: () => undefined };
      const depositsStub = { group: new THREE.Group(), obstacles: [], update: () => {} };
      const wardensStub = { hit: () => null };
      const sound = { play: () => {} };

      let published = null;
      let exteriorLoaded = false;

      assert.throws(() => runStagedExteriorMount({
        scene,
        controls,
        wildlife,
        flightObstacles,
        interactables,
        things,
        pack,
        preservedObjects: [fpArms],
        sharedMaterials: Object.values(mats),
        sharedTextures: [sharedGradient],
        stage: () => {
          const nextGear = new Gear(scene, {
            mats, camera, controls, pack, deposits: depositsStub, wardens: wardensStub,
            player: { fpArms }, outside, solids: [outsideGroup], ground: () => 0, sound, hud,
            flash: () => {}, on: {}, reducedMotion: false,
          });
          const nextExoFx = new ExoFx(scene);
          controls.obstacles.push(...nextGear.obstacles);
          // Also verify disposal of a staged texture added under an existing group
          const stagedTex = new THREE.DataTexture(new Uint8Array([1, 2, 3, 255]), 1, 1);
          outsideGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), new THREE.MeshBasicMaterial({ map: stagedTex })));
          throw new Error('Simulated real construction failure after Gear + ExoFx');
        },
        publish: (staged) => { published = staged; },
        markReady: () => { exteriorLoaded = true; },
        unpublish: () => { published = null; exteriorLoaded = false; },
      }), /Simulated real construction failure after Gear \+ ExoFx/);

      assert.equal(exteriorLoaded, false);
      assert.equal(published, null);
      assert.equal(fpArms.parent, null, 'Real Gear rollback must detach playerRig.fpArms back to its original parent');
      assert.ok(!disposedGeos.has(fpArmMesh.geometry), 'Rollback must not dispose preserved playerRig.fpArms geometry');
      assert.ok(!disposedMats.has(fpArmMesh.material), 'Rollback must not dispose preserved playerRig.fpArms material');
      assert.ok(!disposedTexs.has(sharedGradient), 'Rollback must not dispose shared toon gradientMap');
      assert.deepEqual(scene.children, [outsideGroup], 'Real construction rollback must remove all Gear/ExoFx scene children');
      assert.deepEqual(outsideGroup.children, [existingOutsideMesh], 'Real construction rollback must restore existing outside.group children');
      assert.equal(controls.obstacles.length, 0, 'Real construction rollback must clear staged Gear obstacles');
      assert.equal(pack.onChange, origPackHandler, 'Real construction rollback must restore pack.onChange');
      assert.ok(disposedGeos.size > 0, `Expected real staged geometries to be disposed, got ${disposedGeos.size}`);
      assert.ok(disposedMats.size > 0, `Expected real staged materials to be disposed, got ${disposedMats.size}`);
      assert.ok(disposedTexs.size > 0, `Expected real staged textures to be disposed, got ${disposedTexs.size}`);
    } finally {
      THREE.BufferGeometry.prototype.dispose = origGeoDispose;
      THREE.Material.prototype.dispose = origMatDispose;
      THREE.Texture.prototype.dispose = origTexDispose;
    }
  }

  // 10c. If rollback itself throws, fail terminally with an explicit reload error and never return a cached bundle.
  {
    const scene = new THREE.Scene();
    const controls = { obstacles: [] };
    const wildlife = [];
    const flightObstacles = [];
    const interactables = { items: [] };
    const things = new Map();
    let exteriorLoaded = false;
    let exteriorTerminalError = null;

    const loader = createLazyLoader(
      () => (exteriorLoaded ? { ready: true } : null),
      () => {
        if (exteriorTerminalError) return Promise.reject(exteriorTerminalError);
        return runStagedExteriorMount({
          scene,
          controls,
          wildlife,
          flightObstacles,
          interactables,
          things,
          stage: () => ({ ok: true }),
          publish: () => {},
          sync: () => { throw new Error('sync exploded'); },
          markReady: () => { exteriorLoaded = true; },
          unpublish: () => { throw new Error('unpublish exploded'); },
          onTerminalRollbackError: (terminalErr) => {
            exteriorLoaded = false;
            exteriorTerminalError = terminalErr;
          },
        });
      },
    );

    await assert.rejects(loader(), /Reload SoliStation to try again/);
    assert.equal(exteriorLoaded, false);
    assert.ok(exteriorTerminalError instanceof Error);
    await assert.rejects(loader(), /Reload SoliStation to try again/);
  }

  console.log('PASS: runStagedExteriorMount gates readiness on sync, disposes staged resources, restores existing groups, and handles terminal rollback failure');
}
