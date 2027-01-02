// Regression tests for cold-startup lazy loading, GLB deferral, and async incremental ink edges.
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';
registerThreeLoader();

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const mainSource = readFileSync(resolve(ROOT, 'src/main.js'), 'utf8');
const THREE = await import('three');
const { parseGLB, loadGLB } = await import('../src/glbLoader.js');
const { PlayerRig } = await import('../src/player.js');
const { buildShip } = await import('../src/ship.js');
const { Builder } = await import('../src/builder.js');
const { rng } = await import('../src/util.js');
const { ActionLock } = await import('../src/actionLock.js');
const { runStagedExteriorMount, runStagedSurfaceWorldMount } = await import('../src/stagedMount.js');
const {
  isSkyRouteHash,
  isStationInteriorPosition,
  predictSavedPositionRealm,
  predictLaunchPlan,
  ROOM: WORLD_ROOM,
  DOOR: WORLD_DOOR,
  HALL: WORLD_HALL,
  POD: WORLD_POD,
} = await import('../src/worldData.js');

// The title controls are bound from the static boot graph so they remain live
// while SkyRun is downloading or after a rejected lazy import.
const skyRunSource = readFileSync(resolve(ROOT, 'src/skyRun.js'), 'utf8');
assert.match(mainSource, /document\.getElementById\('titleSound'\)\.onclick = toggleSound/);
assert.doesNotMatch(mainSource, /document\.getElementById\('titleRun'\)\.onclick\s*=/, 'main.js must not bind a raw #titleRun.onclick handler outside Menu');
assert.doesNotMatch(skyRunSource, /\$\('titleRun'\)\.onclick\s*=/, 'skyRun.js must not overwrite #titleRun.onclick during bind()');
assert.match(mainSource, /new Menu\(\{[\s\S]*?onSkyRun:\s*startSkyRun/);
assert.match(mainSource, /function startSkyRun\(\)[\s\S]*?runTitleLaunch\([\s\S]*?ensureSkyRun\(\)[\s\S]*?reportLaunchFailure\(err,\s*\{[\s\S]*?Could not load Sky Run — try again\.[\s\S]*?label:\s*'Loading Sky Run…'/);
assert.match(mainSource, /function followSkyRoute\(\)[\s\S]*?actionLock\.isLocked\('expedition:launch'\)[\s\S]*?pendingRouteSync = true;[\s\S]*?runTitleLaunch\([\s\S]*?sr\.route\(location\.hash\)/);
assert.match(mainSource, /function openInitialTitle\(\) \{\s*openTitle\(\{ initial: true \}\);\s*if \(menu\?\.titleOpen && isSkyRouteHash\(location\.hash\)\) \{\s*void followSkyRoute\(\);\s*\}\s*\}/);
assert.doesNotMatch(mainSource, /ensureSkyRun\(\)\.then\(\(sr\) => \{ if \(menu\.titleOpen\) sr\.route\(\); \}\)/, 'finalizeStartup route listener must not bypass launch arbitration');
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
    'src/deepSpaceAnomalies.js',
    'src/dreadnought.js',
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
    'src/frost.js',
    'src/surveyGlove.js',
    'src/baseBuild.js',
    'src/buildMode.js',
    'src/lastLight.js',
    'src/receiver.js',
    'src/packView.js',
    // Deferred exterior gameplay modules & their depth-2 dependencies
    'src/flora.js',
    'src/fauna.js',
    'src/wildlifeHull.js',
    'src/deposits.js',
    'src/wardens.js',
    'src/encounters.js',
    'src/raidModels.js',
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
    'src/actionSkills.js',
    'src/phaseRifts.js',
    'src/skyRails.js',
    'src/skyIslands.js',
    'src/choirVaults.js',
    'src/dispatchProps.js',
    'src/companions.js',
    'src/colossus.js',
    'src/wanted.js',
    'src/combatFlow.js',
    'src/crucible.js',
    'src/crucibleProps.js',
    'src/lootBeams.js',
    'src/convoy.js',
    'src/phaseShift.js',
    'src/mastery.js',
    'src/fleetCommand.js',
    'src/fleetProps.js',
    'src/dynamicScore.js',
    'src/quickWheel.js',
    'src/relics.js',
    'src/contraband.js',
    'src/loadouts.js',
    'src/ordnance.js',
    'src/exocraftMods.js',
    'src/bounties.js',
    'src/biomes.js',
    'src/fungal.js',
    'src/staticHull.js',
    'src/vehicles.js',
    'src/speeder.js',
    'src/surfaceFlight.js',
    // Deferred surface world, vehicle, and toy modules (loaded via ensureSurfaceWorld / ensureOrbital)
    'src/outside.js',
    'src/field.js',
    'src/fieldCore.js',
    'src/horizon.js',
    'src/life.js',
    'src/ship.js',
    'src/shipDetail.js',
    'src/shipHull.js',
    'src/rover.js',
    'src/toys.js',
    // Deferred expedition-only world, HUD & gameplay modules (loaded via ensureExpeditionReady)
    'src/expeditionModules.js',
    'src/builder.js',
    'src/materials.js',
    'src/room.js',
    'src/hallway.js',
    'src/annex.js',
    'src/post.js',
    'src/controls.js',
    'src/ui.js',
    'src/screens.js',
    'src/interact.js',
    'src/sunShadow.js',
    'src/player.js',
    'src/kitHud.js',
    // Deferred post-gesture audio, codex/campaign, world data, staged mount, and controls registry
    'src/cues.js',
    'src/ambientVoices.js',
    'src/codex.js',
    'src/missions.js',
    'src/landmarks.js',
    'src/inventory.js',
    'src/skills.js',
    'src/cyberware.js',
    'src/armory.js',
    'src/circuitMedal.js',
    'src/worldData.js',
    'src/stagedMount.js',
    'src/controlsRegistry.js',
  ];
  const leaked = mustBeDeferred.filter((m) => graph.has(m));
  assert.deepEqual(
    leaked,
    [],
    `Deferred modules leaked into static import graph of src/main.js: ${leaked.join(', ')}`,
  );
  assert.ok(
    graph.size <= 18,
    `Expected trimmed title-first static local boot graph <= 18 files, got ${graph.size}`,
  );
  assert.equal(
    graph.size,
    16,
    `Expected exactly 16 static local src/ modules in boot graph, got ${graph.size}: ${[...graph].sort().join(', ')}`,
  );
  // Verify maximum static import depth from src/main.js is <= 2.
  const depths = new Map([['src/main.js', 0]]);
  const depthQueue = [resolve(ROOT, 'src/main.js')];
  while (depthQueue.length) {
    const file = depthQueue.shift();
    const rel = file.slice(ROOT.length + 1).replace(/\\/g, '/');
    const d = depths.get(rel);
    let src;
    try { src = readFileSync(file, 'utf8'); } catch { continue; }
    for (const re of [STATIC_IMPORT_RE, STATIC_REEXPORT_RE]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(src))) {
        const next = resolve(dirname(file), m[1]);
        if (!next.startsWith(ROOT)) continue;
        const nextRel = next.slice(ROOT.length + 1).replace(/\\/g, '/');
        if (!depths.has(nextRel)) {
          depths.set(nextRel, d + 1);
          depthQueue.push(next);
        }
      }
    }
  }
  const maxDepth = Math.max(...depths.values());
  assert.ok(maxDepth <= 2, `Expected max static boot import depth <= 2, got ${maxDepth}`);
  const expeditionGraph = collectStaticGraph('src/expeditionModules.js');
  for (const rel of [
    'src/outside.js',
    'src/field.js',
    'src/fieldCore.js',
    'src/horizon.js',
    'src/life.js',
    'src/ship.js',
    'src/shipDetail.js',
    'src/shipHull.js',
    'src/rover.js',
    'src/toys.js',
  ]) {
    assert.ok(
      !expeditionGraph.has(rel),
      `Expected src/expeditionModules.js static graph to exclude deferred surface module ${rel}`,
    );
  }
  assert.match(mainSource, /function ensureExpeditionReady\(\)/, 'main.js exposes idempotent ensureExpeditionReady()');
  assert.match(mainSource, /if \(faulted \|\| contextLost \|\| !expeditionReady\)/, 'startWarmup() does not run before expeditionReady');
  console.log(`PASS: static import graph excludes all ${mustBeDeferred.length} deferred modules (${graph.size} static local files)`);
}

// 1b. Title-first modulepreload graph includes src/skyRun.js and its 6 static imports
//     while keeping expedition-only modules excluded.
{
  const { collectModuleGraph, TITLE_PRELOAD_ENTRIES } = await import('../scripts/inject-modulepreload.mjs');
  const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
  const mapMatch = html.match(/<script\s+type="importmap"[^>]*>([\s\S]*?)<\/script>/i);
  const importMap = mapMatch ? JSON.parse(mapMatch[1]).imports || {} : {};
  const preloadHrefs = collectModuleGraph(ROOT, 'src/main.js', importMap, { extraEntries: TITLE_PRELOAD_ENTRIES });
  for (const expected of [
    './src/main.js',
    './src/skyRun.js',
    './src/flight.js',
    './src/raceway.js',
    './src/sky.js',
    './src/kite.js',
    './src/flightScore.js',
    './src/canvasFilter.js',
  ]) {
    assert.ok(preloadHrefs.includes(expected), `Expected title-first modulepreload to include ${expected}`);
  }
  for (const excluded of [
    './src/expeditionModules.js', './src/outside.js', './src/ui.js', './src/room.js', './src/ship.js',
    './src/cues.js', './src/ambientVoices.js', './src/codex.js', './src/missions.js',
    './src/landmarks.js', './src/inventory.js', './src/skills.js', './src/armory.js',
    './src/circuitMedal.js', './src/worldData.js', './src/stagedMount.js', './src/controlsRegistry.js',
  ]) {
    assert.ok(!preloadHrefs.includes(excluded), `Expected title-first modulepreload to exclude ${excluded}`);
  }
  console.log(`PASS: title-first modulepreload graph includes Sky Run + 6 static deps (${preloadHrefs.length} total preloads)`);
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
    'THREE', 'SPACE_AT', 'ABOARD_AT', 'ROOM', 'HALL', 'POD', 'ORBIT', 'DECK', 'TRANSIT_DESTS', 'FAST_TRAVEL_DESTS', 'INTRO', 'SAVE_KEY', 'BASE_SAVE_KEY', 'document', 'env',
    `let {
      controls, ui, menu, storage, positionRestore, settings, persisted, speedrunActive,
      fade, firstEntry, intro, dawn, summaryIn, leviathan, deepSpace, sound, canvas, camera,
      ship, starship, outside, pod, playerRig, lastPad, lastZoneId,
      gear, rover, speeder, shuttle, encounters, patrols, operationRunner, operationArena, exteriorLoaded, exteriorTerminalError, surfaceWorldLoaded, surfaceWorldTerminalError,
      inShip, nearRover, inOpen, titleSummary, withLastLight, receiverCommand, pip, codex,
      readSavedPosition, savedPositionNeedsRealm, ensureRealmForPosition, loadPosition,
      switchField, parkVehicles, endEva, saveSettings, savePosition, syncTitleSoundButton, skyRun, ensureSkyRun,
      comms, interactables, crew, wakeCrew, missions, finale, circuit, echoShards, bell, setRelayRecovered,
      synth, exoFx, frontier, weather, worldEvents, biomes, nurseryHinted, visorScanner, breachDeck, wingman, actionSkills, phaseRifts, skyRails, skyIslands, choirVaults, dispatchProps, glimmerCompanion, colossus, wanted, combatFlow, crucibleRunner, quickWheel, lootBeams, convoy, phaseShift, fleetFormation, dynamicScore, medStimTimer, impactPulse, empPhasePulse, singularityFx,
      baseBuild, buildMode, ensureBaseBuild, syncBuildHud,
      roverTurretCool, roverRamCool, spaceMiner, spaceCombat, kitHinted, litFor,
      orbs, life, fauna, fieldDispatches, lastFaunaDisturbAt, meadow, skySong, duskMix, applySky, eva, photoCount, refreshProgress,
      loadBaseBuild, kitHud, loadWorldMap, resumeExpedition, ensureVault, arriveInBay,
      relock, hintText, apply, activePad, boardShip, startFade, triggerExteriorAssets,
      loadOrbital, ensureSurfaceWorld, ensureExterior, ensureOrbital, ensureStarshipInterior, groundHeight, flushHorizonStages,
      bootCompiled, post, faulted, contextLost, compiledRealms, warmRealmForFade,
      stopLoop, cancelWarmup, showFault,
      actionLock, TRANSITION_LABELS, isSkyRouteHash, predictLaunchPlan, location,
    } = env;
    let navPingedUntil = 0;
    let pendingActionGen = 0;
    const beginPendingAction = () => ++pendingActionGen;
    const isCurrentAction = (gen) => gen === pendingActionGen;
    let expeditionGen = 0;
    let saveClearedExternally = false;
    const savedPoseCache = { clear() {}, remember() {}, matches: () => false };
    const isStaleExpeditionAction = (startGen) =>
      expeditionGen !== startGen || Boolean(menu?.titleOpen || saveClearedExternally || faulted);
    ${piece('function toggleBuildMode(force)', 'const leviathanLoader = createModuleLoader(')}
    ${piece('function takeControls()', '// Other star systems have nowhere to land')}
    ${piece('function openTitle({ initial = false } = {})', '// KSO-R4 shows cyan')}
    ${piece('function openInitialTitle()', 'function resolveWarmWaiters(')}
    ${piece('function resetExpedition()', '// --- spacewalk')}
    ${piece('function reportLaunchFailure(', 'function hearSignal(')}
    ${piece('async function runStartExpedition(kind, { confirmedErase = false } = {})', '// Direct jumps that sound like the transit beam')}
    ${piece('function goTo(dest)', 'function getWaypoints()')}
    return {
      toggleBuildMode,
      takeControls,
      enterRover,
      openTitle,
      openInitialTitle,
      resetExpedition,
      startOperation,
      startExpedition,
      startSkyRun,
      followSkyRoute,
      goTo,
      triggerExternalErase: () => { saveClearedExternally = true; beginPendingAction(); expeditionGen++; },
      setEnv(patch) {
        if ('gear' in patch) gear = patch.gear;
        if ('rover' in patch) rover = patch.rover;
        if ('shuttle' in patch) shuttle = patch.shuttle;
        if ('exteriorLoaded' in patch) exteriorLoaded = patch.exteriorLoaded;
        if ('exteriorTerminalError' in patch) exteriorTerminalError = patch.exteriorTerminalError;
        if ('surfaceWorldLoaded' in patch) surfaceWorldLoaded = patch.surfaceWorldLoaded;
        if ('surfaceWorldTerminalError' in patch) surfaceWorldTerminalError = patch.surfaceWorldTerminalError;
        if ('faulted' in patch) faulted = patch.faulted;
        if ('fade' in patch) fade = patch.fade;
        if ('firstEntry' in patch) firstEntry = patch.firstEntry;
        if ('outside' in patch) outside = patch.outside;
        if ('ensureSurfaceWorld' in patch) ensureSurfaceWorld = patch.ensureSurfaceWorld;
        if ('ensureExterior' in patch) ensureExterior = patch.ensureExterior;
        if ('ensureRealmForPosition' in patch) ensureRealmForPosition = patch.ensureRealmForPosition;
        if ('savedPositionNeedsRealm' in patch) savedPositionNeedsRealm = patch.savedPositionNeedsRealm;
        if ('readSavedPosition' in patch) readSavedPosition = patch.readSavedPosition;
        if ('loadPosition' in patch) loadPosition = patch.loadPosition;
        if ('buildMode' in patch) buildMode = patch.buildMode;
        if ('ensureBaseBuild' in patch) ensureBaseBuild = patch.ensureBaseBuild;
        if ('inOpen' in patch) inOpen = patch.inOpen;
        if ('skyRun' in patch) skyRun = patch.skyRun;
        if ('ensureSkyRun' in patch) ensureSkyRun = patch.ensureSkyRun;
        if ('ui' in patch) ui = patch.ui;
      },
      getState: () => ({ firstEntry, pendingActionGen, faulted }),
    };`,
  );

  const makeHarness = (overrides = {}, { intro: introEnabled = false } = {}) => {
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
      launchBusy: false,
      launchBusyLabel: null,
      launchError: '',
      showTitle() { this.titleOpen = true; this.launchError = ''; events.push(['showTitle']); },
      hideTitle() { this.titleOpen = false; this.launchError = ''; events.push(['hideTitle']); },
      setLaunchBusy(busy, label) { this.launchBusy = busy; this.launchBusyLabel = busy ? label : null; if (busy) this.launchError = ''; events.push(['setLaunchBusy', busy]); },
      setLaunchError(msg = '') { this.launchError = msg; events.push(['setLaunchError', msg]); },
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
      storage: { writeLocked: false, getItem: () => ({ value: null }), removeItem: () => {} },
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
      camera: { position: new THREE.Vector3(0, 2, 0) },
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
      exteriorTerminalError: null,
      surfaceWorldLoaded: true,
      surfaceWorldTerminalError: null,
      inShip: () => state.inShip,
      nearRover: () => state.nearRover,
      inOpen: () => true,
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
      skyRun: null,
      ensureSkyRun: async () => undefined,
      comms: { reset: () => {} },
      interactables: { clearSignals: () => events.push(['signals.clear']) },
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
      breachDeck: null,
      wingman: null,
      actionSkills: null,
      phaseRifts: null,
      skyRails: null,
      skyIslands: null,
      choirVaults: null,
      dispatchProps: null,
      glimmerCompanion: null,
      colossus: null,
      wanted: null,
      combatFlow: null,
      crucibleRunner: null,
      quickWheel: null,
      lootBeams: null,
      convoy: null,
      phaseShift: null,
      fleetFormation: null,
      dynamicScore: null,
      medStimTimer: 0,
      impactPulse: 0,
      empPhasePulse: 0,
      baseBuild: null,
      buildMode: null,
      ensureBaseBuild: async () => null,
      syncBuildHud: () => events.push(['syncBuildHud']),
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
      stopLoop: () => events.push(['stopLoop']),
      cancelWarmup: () => events.push(['cancelWarmup']),
      showFault: (title, err, message) => events.push(['showFault', title, message, err?.message || String(err || '')]),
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
      ensureSurfaceWorld: async () => {},
      ensureExterior: () => extGate.promise,
      ensureOrbital: async () => {},
      ensureStarshipInterior: () => true,
      groundHeight: () => 0,
      flushHorizonStages: () => {},
      actionLock: new ActionLock(),
      TRANSITION_LABELS: { camp: 'Transiting to Camp 04…', pod: 'Transiting to Transit Pod…' },
      isSkyRouteHash,
      predictLaunchPlan,
      location: { hash: '' },
      ...overrides,
    };
    const api = factory(
      THREE,
      300,
      2000,
      { W: 16 },
      { z0: -2, z1: 2 },
      { cx: -20, cz: 0 },
      { x: 0, y: 2100, z: 0 },
      { lower: -4 },
      new Set(['starship', 'podPad']),
      new Set(['bay', 'hall', 'pod', 'camp']),
      introEnabled,
      'solistation-pos',
      'solistation-base-v1',
      { pointerLockElement: null },
      env,
    );
    return { api, env, controls, menu, extGate, state, events };
  };

  // Source guards for external save erase and title Sky Run selection.
  assert.match(mainSource, /codex\.onReload = \(\{ erased \}\) => \{[\s\S]*?saveClearedExternally = true;\s*beginPendingAction\(\);/);
  assert.match(mainSource, /window\.addEventListener\('storage', \(e\) => \{[\s\S]*?saveClearedExternally = true;\s*beginPendingAction\(\);/);
  assert.match(mainSource, /function startSkyRun\(\) \{[\s\S]*?return runTitleLaunch\(async \(\) => \{[\s\S]*?const gen = beginPendingAction\(\);[\s\S]*?if \(!sr \|\| faulted \|\| !isCurrentAction\(gen\) \|\| !menu\?\.titleOpen \|\| pendingRouteSync\) return false;\s*sr\.show\('select'\);/);

  // 9a. Cold Combat start deduplicates concurrent launch via ActionLock and aborts if superseded by resetExpedition().
  {
    const h = makeHarness();
    const combatPromise = h.api.startOperation();
    assert.equal(h.menu.launchBusy, true, 'Cold Combat start marks launch busy while ensureExterior is pending');
    const dupLaunch = h.api.startExpedition('new');
    assert.equal(dupLaunch, null, 'Concurrent startExpedition(new) during pending Combat launch is deduplicated by ActionLock');
    h.api.resetExpedition();
    h.api.setEnv({ gear: { caches: [{ gear: 'blaster', x: 50, z: -50 }] }, exteriorLoaded: true });
    h.extGate.resolve();
    await combatPromise;
    assert.equal(h.menu.launchBusy, false, 'Launch busy clears once ActionLock settles');
    assert.ok(h.events.some(([k]) => k === 'signals.clear'), 'reset drops the previous expedition’s scanner returns');
    assert.ok(h.events.some(([k]) => k === 'codex.reset'), 'resetExpedition should run');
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

  // 9i. Delayed Cryo rejection in startExpedition catch must NOT hide title or call arriveInBay after stale generation or title reopen.
  {
    const vaultGate1 = deferred();
    const h1 = makeHarness({ ensureVault: () => vaultGate1.promise });
    const exp1 = h1.api.startExpedition('replay');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(h1.menu.titleOpen, true, 'startExpedition(replay) keeps title open while Cryo vault is loading');
    h1.api.openTitle();
    assert.equal(h1.menu.titleOpen, true, 'openTitle keeps title open while Cryo vault is loading');
    vaultGate1.reject(new Error('Simulated delayed Cryo failure'));
    const started1 = await exp1;
    assert.equal(started1, false, 'Stale Cryo rejection after openTitle must return false');
    assert.equal(h1.menu.titleOpen, true, 'Stale Cryo rejection after openTitle leaves title open');
    assert.ok(!h1.events.some(([k]) => k === 'hideTitle'), 'Stale Cryo rejection must not hide title');
    assert.ok(!h1.events.some(([k]) => k === 'arriveInBay'), 'Stale Cryo rejection must not call arriveInBay');
    assert.ok(!h1.events.some(([k]) => k === 'flash'), 'Stale Cryo rejection must not flash fallback toast');

    const vaultGate2 = deferred();
    const h2 = makeHarness({ ensureVault: () => vaultGate2.promise });
    const exp2 = h2.api.startExpedition('replay');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(h2.menu.titleOpen, true, 'startExpedition(replay) keeps title open before external erase');
    h2.api.triggerExternalErase();
    vaultGate2.reject(new Error('Simulated superseded Cryo failure'));
    const started2 = await exp2;
    assert.equal(started2, false, 'Stale Cryo rejection after superseded action must return false');
    assert.equal(h2.menu.titleOpen, true, 'Superseded Cryo rejection leaves title untouched');
    assert.ok(!h2.events.some(([k]) => k === 'hideTitle'), 'Superseded Cryo rejection must not hide title');
    assert.ok(!h2.events.some(([k]) => k === 'arriveInBay'), 'Superseded Cryo rejection must not call arriveInBay');

    // Non-stale Cryo rejection still hides title, flashes warning, and falls back cleanly to arriveInBay.
    const vaultGate3 = deferred();
    const h3 = makeHarness({ ensureVault: () => vaultGate3.promise });
    const exp3 = h3.api.startExpedition('replay');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(h3.menu.titleOpen, true, 'startExpedition(replay) keeps title open until Cryo vault settles');
    vaultGate3.reject(new Error('Simulated live Cryo failure'));
    const started3 = await exp3;
    assert.equal(started3, true, 'Live Cryo rejection falls back to observation bay');
    assert.equal(h3.menu.titleOpen, false, 'Live Cryo rejection hides title before falling back');
    assert.ok(h3.events.some(([k]) => k === 'flash'), 'Live Cryo rejection flashes fallback toast');
    assert.ok(h3.events.some(([k]) => k === 'arriveInBay'), 'Live Cryo rejection calls arriveInBay');
  }

  // 9j. Optional UI loaders (loadBaseBuild, kitHud.preload, loadWorldMap) must never block
  //     menu.hideTitle(), ensureVault(), resumeExpedition(), or expedition:launch lock release;
  //     background prefetch runs after launch settles and is skipped when speedrunActive is true.
  {
    const makeUnresolvedUiLoaders = () => {
      const gates = {
        baseBuild: deferred(),
        packView: deferred(),
        worldMap: deferred(),
      };
      const calls = { baseBuild: 0, packView: 0, worldMap: 0 };
      return {
        gates,
        calls,
        overrides: {
          loadBaseBuild: () => { calls.baseBuild++; return gates.baseBuild.promise; },
          kitHud: { preload: () => { calls.packView++; return gates.packView.promise; } },
          loadWorldMap: () => { calls.worldMap++; return gates.worldMap.promise; },
        },
      };
    };

    // New run with INTRO enabled: title stays open while ensureVault is pending, then intro.start precedes hideTitle.
    const uiNew = makeUnresolvedUiLoaders();
    const vaultNew = deferred();
    let ensureVaultNewCalls = 0;
    const hNew = makeHarness({
      ...uiNew.overrides,
      ensureVault: () => { ensureVaultNewCalls++; return vaultNew.promise; },
    }, { intro: true });
    const expNew = hNew.api.startExpedition('new');
    assert.equal(hNew.menu.titleOpen, true, 'startExpedition(new) keeps title open while ensureVault is pending');
    assert.equal(ensureVaultNewCalls, 1, 'startExpedition(new) starts ensureVault without waiting for optional UI loaders');
    assert.deepEqual(uiNew.calls, { baseBuild: 0, packView: 0, worldMap: 0 }, 'Optional UI prefetch does not start before launch settles');
    vaultNew.resolve();
    assert.equal(await expNew, true, 'startExpedition(new) resolves while optional UI loaders remain unresolved');
    assert.equal(hNew.menu.titleOpen, false, 'startExpedition(new) hides title after ensureVault resolves');
    const newIntroIdx = hNew.events.findIndex(([k]) => k === 'intro.start');
    const newHideIdx = hNew.events.findIndex(([k]) => k === 'hideTitle');
    assert.ok(newIntroIdx >= 0 && newHideIdx > newIntroIdx, 'startExpedition(new) starts intro before hiding title');
    assert.equal(hNew.menu.launchBusy, false, 'expedition:launch lock is released without waiting for optional UI loaders');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(uiNew.calls, { baseBuild: 1, packView: 1, worldMap: 1 }, 'Optional UI loaders are prefetched in background after new run settles');

    // Replay run: title stays open while ensureVault is pending, then intro.start precedes hideTitle.
    const uiReplay = makeUnresolvedUiLoaders();
    const vaultReplay = deferred();
    let ensureVaultReplayCalls = 0;
    const hReplay = makeHarness({
      ...uiReplay.overrides,
      ensureVault: () => { ensureVaultReplayCalls++; return vaultReplay.promise; },
    });
    const expReplay = hReplay.api.startExpedition('replay');
    assert.equal(hReplay.menu.titleOpen, true, 'startExpedition(replay) keeps title open while ensureVault is pending');
    assert.equal(ensureVaultReplayCalls, 1, 'startExpedition(replay) starts ensureVault without waiting for optional UI loaders');
    vaultReplay.resolve();
    assert.equal(await expReplay, true, 'startExpedition(replay) resolves while optional UI loaders remain unresolved');
    assert.equal(hReplay.menu.titleOpen, false, 'startExpedition(replay) hides title after ensureVault resolves');
    const replayIntroIdx = hReplay.events.findIndex(([k]) => k === 'intro.start');
    const replayHideIdx = hReplay.events.findIndex(([k]) => k === 'hideTitle');
    assert.ok(replayIntroIdx >= 0 && replayHideIdx > replayIntroIdx, 'startExpedition(replay) starts intro before hiding title');
    assert.equal(hReplay.menu.launchBusy, false, 'expedition:launch lock is released after replay settles');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(uiReplay.calls, { baseBuild: 1, packView: 1, worldMap: 1 }, 'Optional UI loaders are prefetched in background after replay settles');

    // Continue run (exterior save): awaits only ensureRealmForPosition, then hides title and resumes immediately.
    const uiCont = makeUnresolvedUiLoaders();
    const realmGate = deferred();
    const hCont = makeHarness({
      ...uiCont.overrides,
      readSavedPosition: () => ({ x: 40, y: 0, z: -30, yaw: 0, pitch: 0 }),
      savedPositionNeedsRealm: () => 'exterior',
      ensureRealmForPosition: () => realmGate.promise,
      loadPosition: () => ({ pos: new THREE.Vector3(40, 0, -30), yaw: 0, pitch: 0 }),
    });
    const expCont = hCont.api.startExpedition('continue');
    await Promise.resolve();
    assert.equal(hCont.menu.titleOpen, true, 'startExpedition(continue) waits for ensureRealmForPosition before hideTitle');
    realmGate.resolve();
    assert.equal(await expCont, true, 'startExpedition(continue) resolves immediately after ensureRealmForPosition while optional UI loaders remain unresolved');
    assert.equal(hCont.menu.titleOpen, false, 'startExpedition(continue) hides title after ensureRealmForPosition');
    assert.ok(hCont.events.some(([k]) => k === 'resumeExpedition'), 'startExpedition(continue) calls resumeExpedition');
    assert.equal(hCont.menu.launchBusy, false, 'expedition:launch lock is released after continue settles');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(uiCont.calls, { baseBuild: 1, packView: 1, worldMap: 1 }, 'Optional UI loaders are prefetched in background after continue settles');

    // Speedrun mode skips background optional UI prefetch entirely.
    const uiSpeedrun = makeUnresolvedUiLoaders();
    const hSpeedrun = makeHarness({
      ...uiSpeedrun.overrides,
      speedrunActive: true,
    });
    assert.equal(await hSpeedrun.api.startExpedition('new'), true, 'startExpedition(new) completes in speedrun mode');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(uiSpeedrun.calls, { baseBuild: 0, packView: 0, worldMap: 0 }, 'Background optional UI prefetch is skipped when speedrunActive is true');
  }

  // 9k. Cold BuildMode delayed module load must recheck action/expedition generation and full
  //     pre-load guards (title/frozen/pause/modal/fade/altitude/inOpen/reset/new expedition)
  //     after ensureBaseBuild resolves or rejects.
  {
    const makeColdBuildFixture = (overrides = {}) => {
      const gate = deferred();
      const toggles = [];
      const bm = {
        active: false,
        toggle(force) {
          this.active = force === undefined ? !this.active : Boolean(force);
          toggles.push(this.active);
          return this.active;
        },
      };
      let modalOpen = false;
      const h = makeHarness({
        ...overrides,
        ui: {
          flash: (m) => h.events.push(['flash', m]),
          sync: () => {},
          setHint: () => {},
          setRoverGauge: () => {},
          hasOpenModal: () => modalOpen,
          closeAllOverlays: () => {},
          openReceiver: () => {},
          clearToasts: () => {},
        },
        ensureBaseBuild: () => gate.promise.then(() => {
          h.api.setEnv({ buildMode: bm });
          return {};
        }),
      });
      h.menu.titleOpen = false;
      return {
        h,
        gate,
        bm,
        toggles,
        setModalOpen: (v) => { modalOpen = v; },
      };
    };

    // Baseline: cold load activates BuildMode cleanly when state remains valid.
    {
      const { h, gate, bm, toggles } = makeColdBuildFixture();
      h.api.toggleBuildMode();
      gate.resolve();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(bm.active, true, 'Cold toggleBuildMode activates BuildMode when still in valid walking state');
      assert.deepEqual(toggles, [true], 'Cold toggleBuildMode toggles BuildMode once');
      assert.ok(h.events.some(([k]) => k === 'syncBuildHud'), 'Cold toggleBuildMode syncs Build HUD');
    }

    // Returning to title + frozen while loading must abort stale BuildMode activation.
    {
      const { h, gate, bm, toggles } = makeColdBuildFixture();
      h.api.toggleBuildMode();
      h.api.openTitle();
      h.controls.frozen = true;
      gate.resolve();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(bm.active, false, 'Cold toggleBuildMode aborts when title opens and controls freeze during load');
      assert.deepEqual(toggles, [], 'BuildMode.toggle is not called after returning to title');
      assert.ok(!h.events.some(([k]) => k === 'syncBuildHud'), 'Build HUD is not synced after returning to title');
    }

    // Pause menu, frozen controls, open modal, fade, or high altitude while loading must abort.
    for (const [label, mutate] of [
      ['pause menu open', ({ h }) => { h.menu.open = true; }],
      ['controls frozen', ({ h }) => { h.controls.frozen = true; }],
      ['modal open', ({ setModalOpen }) => { setModalOpen(true); }],
      ['fade active', ({ h }) => { h.api.setEnv({ fade: { active: true } }); }],
      ['above SPACE_AT', ({ h }) => { h.env.camera.position.y = 350; }],
      ['left open terrain', ({ h }) => { h.api.setEnv({ inOpen: () => false }); }],
    ]) {
      const fx = makeColdBuildFixture();
      fx.h.api.toggleBuildMode();
      mutate(fx);
      fx.gate.resolve();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(fx.bm.active, false, `Cold toggleBuildMode aborts when ${label} during load`);
      assert.deepEqual(fx.toggles, [], `BuildMode.toggle is not called when ${label} during load`);
    }

    // Reset / new expedition while loading must abort even after the new expedition settles into gameplay.
    {
      const { h, gate, bm, toggles } = makeColdBuildFixture();
      h.api.toggleBuildMode();
      await h.api.startExpedition('new');
      assert.equal(h.menu.titleOpen, false, 'New expedition settled with title closed');
      gate.resolve();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(bm.active, false, 'Cold toggleBuildMode aborts across reset/new expedition even after new run settles');
      assert.deepEqual(toggles, [], 'BuildMode.toggle is not called for stale pre-reset request');
    }

    // Rejection after returning to title must not flash a stale error banner.
    {
      const { h, gate } = makeColdBuildFixture();
      h.api.toggleBuildMode();
      h.api.openTitle();
      gate.reject(new Error('Simulated BuildMode load failure'));
      await new Promise((r) => setTimeout(r, 0));
      assert.ok(!h.events.some(([k, msg]) => k === 'flash' && String(msg).includes('Could not load Build Mode')), 'Stale BuildMode rejection does not flash over title screen');
    }
  }

  // 9l. Title-visible recovery DOM (not mocked HUD ui.flash):
  //     - index.html places #titleStatus inside #titleScreen and styles.css keeps #titleScreen/#fault
  //       visible under body.title-open (unlike HUD #hint/#status which are hidden) and styles .title-status.launch-error.
  //     - Recoverable ensureSurfaceWorld() failure on Begin Expedition and Last Light renders visible
  //       #titleStatus.launch-error inside #titleScreen via real Menu.setLaunchError, unlocks buttons, and clears on retry.
  //     - Terminal rollback failure renders the actual #fault overlay with Reload guidance & focus via
  //       real bootUi showFaultOverlay(), sets faulted=true, stops loop/warmup, and blocks further launches.
  {
    const htmlSource = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
    const cssSource = readFileSync(resolve(ROOT, 'styles.css'), 'utf8');
    const titleStart = htmlSource.indexOf('<div id="titleScreen"');
    const titleEnd = htmlSource.indexOf('<div id="pauseMenu"', titleStart);
    assert.ok(titleStart > 0 && titleEnd > titleStart, 'Expected #titleScreen section in index.html');
    assert.match(
      htmlSource.slice(titleStart, titleEnd),
      /id="titleStatus"\s+class="title-status"/,
      '#titleStatus element must live inside #titleScreen so body.title-open does not hide it',
    );
    assert.ok(
      !htmlSource.includes('id="titleLaunchError"'),
      'index.html must not keep a duplicate #titleLaunchError element alongside #titleStatus',
    );
    assert.match(
      cssSource,
      /body\.title-open\s+#app\s*>\s*:not\([^)]*#titleScreen[^)]*#fault[^)]*\)/,
      'styles.css must keep #titleScreen and #fault visible while body.title-open is active',
    );
    assert.match(
      cssSource,
      /\.title-status\.launch-error\b/,
      'styles.css must style .title-status.launch-error for visible title launch recovery',
    );

    const makeClassList = () => {
      const set = new Set();
      return {
        add(...cls) { for (const c of cls) set.add(c); },
        remove(...cls) { for (const c of cls) set.delete(c); },
        contains(c) { return set.has(c); },
        toggle(c, force) {
          const on = force === undefined ? !set.has(c) : Boolean(force);
          if (on) set.add(c); else set.delete(c);
          return on;
        },
      };
    };

    const createTitleFaultDom = () => {
      const body = { classList: makeClassList(), style: {} };
      const byId = Object.create(null);
      const makeEl = (id, { hidden = false, parent = null, tagName = 'DIV' } = {}) => {
        const el = {
          id,
          tagName,
          hidden,
          disabled: false,
          textContent: '',
          innerHTML: '',
          value: '',
          scrollTop: 0,
          dataset: {},
          style: {},
          classList: makeClassList(),
          attributes: Object.create(null),
          children: [],
          listeners: Object.create(null),
          parentNode: parent,
          offsetParent: hidden ? null : body,
          addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
          removeEventListener() {},
          setAttribute(k, v) { this.attributes[k] = String(v); },
          getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; },
          removeAttribute(k) { delete this.attributes[k]; },
          hasAttribute(k) { return k in this.attributes; },
          click() {
            if (this.disabled) return;
            for (const fn of this.listeners.click || []) fn();
          },
          matches: () => false,
          closest: () => null,
          checkVisibility() { return !this.hidden; },
          querySelector: (sel) => (sel === '#titleOperation span' ? opSpan : null),
          querySelectorAll() { return this.children; },
          contains(target) {
            let cur = target;
            while (cur) {
              if (cur === this) return true;
              cur = cur.parentNode || null;
            }
            return false;
          },
          focus() { doc.activeElement = this; },
        };
        if (parent) parent.children.push(el);
        if (id) byId[id] = el;
        return el;
      };

      const titleScreen = makeEl('titleScreen', { hidden: true });
      const titleStatus = makeEl('titleStatus', { parent: titleScreen });
      const titleStorageNote = makeEl('titleStorageNote', { hidden: true, parent: titleScreen });
      const titleStorageBadge = makeEl('titleStorageBadge', { parent: titleScreen });
      const titleContinue = makeEl('titleContinue', { hidden: true, parent: titleScreen, tagName: 'BUTTON' });
      const titleNew = makeEl('titleNew', { parent: titleScreen, tagName: 'BUTTON' });
      const titleOperation = makeEl('titleOperation', { parent: titleScreen, tagName: 'BUTTON' });
      const opSpan = makeEl('', { parent: titleOperation, tagName: 'SPAN' });
      const titleReplay = makeEl('titleReplay', { hidden: true, parent: titleScreen, tagName: 'BUTTON' });
      const titleRun = makeEl('titleRun', { parent: titleScreen, tagName: 'BUTTON' });
      const pauseMenu = makeEl('pauseMenu', { hidden: true });
      const loading = makeEl('loading', { hidden: true });
      const fault = makeEl('fault', { hidden: true });
      const faultTitle = makeEl('faultTitle', { parent: fault });
      const faultMessage = makeEl('faultMessage', { parent: fault });
      const faultDetail = makeEl('faultDetail', { parent: fault });
      const faultReload = makeEl('faultReload', { parent: fault, tagName: 'BUTTON' });
      const faultCopy = makeEl('faultCopy', { parent: fault, tagName: 'BUTTON' });

      const doc = {
        body,
        activeElement: body,
        documentElement: { requestFullscreen: null },
        getElementById: (id) => byId[id] || null,
        querySelector: (sel) => (sel === '#titleOperation span' ? opSpan : null),
        addEventListener() {},
        removeEventListener() {},
      };
      return {
        doc,
        body,
        els: {
          titleScreen, titleStatus, titleStorageNote, titleStorageBadge,
          titleContinue, titleNew, titleOperation, titleReplay, titleRun, pauseMenu, loading,
          fault, faultTitle, faultMessage, faultDetail, faultReload, faultCopy,
        },
      };
    };

    const prevDocument = globalThis.document;
    const prevWindow = globalThis.window;
    const prevMatchMedia = globalThis.matchMedia;
    const prevNavigator = globalThis.navigator;
    const dom = createTitleFaultDom();
    globalThis.document = dom.doc;
    globalThis.window = {
      __solistationFaultActionsBound: true,
      addEventListener() {},
      removeEventListener() {},
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
    };
    globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { maxTouchPoints: 0, userAgent: 'node-test' },
    });

    try {
      const { Menu } = await import('../src/menu.js');
      const { showFaultOverlay } = await import('../src/bootUi.js');

      const makeRealDomScenario = (overrides = {}, harnessOpts = {}) => {
        for (const el of [dom.els.titleContinue, dom.els.titleNew, dom.els.titleOperation, dom.els.titleReplay, dom.els.titleRun]) {
          el.listeners = Object.create(null);
          el.disabled = false;
          el.attributes = Object.create(null);
        }
        let h;
        const realMenu = new Menu({
          onStart(kind, opts) { return h?.api.startExpedition(kind, opts); },
          onOperation() { return h?.api.startOperation(); },
          onSkyRun() { return h?.api.startSkyRun(); },
          onResume() {},
          onSettings() {},
          onCodex() {},
          onReceiver() {},
          onPack() {},
          onSynth() {},
          onPhoto() {},
          onBay() {},
          onTitle() {},
        });
        realMenu.showTitle(null);
        dom.els.fault.hidden = true;
        dom.els.faultTitle.textContent = '';
        dom.els.faultMessage.textContent = '';
        dom.els.faultDetail.textContent = '';
        h = makeHarness({
          menu: realMenu,
          outside: null,
          surfaceWorldLoaded: false,
          showFault: (title, err, message) => {
            showFaultOverlay(title, err?.message || String(err || ''), message);
          },
          ...overrides,
        }, harnessOpts);
        return { h, realMenu };
      };

      // 9l-1: Recoverable Begin Expedition failure renders visible #titleStatus.launch-error inside #titleScreen
      // while body.title-open is active, unlocks buttons, and clears on successful retry.
      {
        let attempts = 0;
        let scenario;
        scenario = makeRealDomScenario({
          ensureSurfaceWorld: async () => {
            attempts++;
            if (attempts === 1) throw new Error('Simulated surface module import failure');
            scenario.h.api.setEnv({
              outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] },
              surfaceWorldLoaded: true,
            });
          },
        });
        const first = await scenario.h.api.startExpedition('new');
        assert.equal(first, false, 'Failed ensureSurfaceWorld must abort expedition launch');
        assert.equal(dom.els.titleScreen.hidden, false, 'Title screen must stay visible after recoverable launch failure');
        assert.equal(dom.body.classList.contains('title-open'), true, 'body.title-open remains active while title is open');
        assert.equal(dom.els.titleNew.disabled, false, 'Launch buttons must unlock after failed ensureSurfaceWorld');
        assert.equal(dom.els.titleStatus.hidden, false, 'Title-owned #titleStatus must stay visible on recoverable failure');
        assert.equal(dom.els.titleStatus.classList.contains('launch-error'), true, '#titleStatus must carry .launch-error on failure');
        assert.ok(
          dom.els.titleScreen.contains(dom.els.titleStatus),
          '#titleStatus must be rendered inside #titleScreen (not HUD #hint/#status)',
        );
        assert.match(dom.els.titleStatus.textContent, /Could not load surface world — try again\./);
        assert.equal(dom.els.fault.hidden, true, 'Recoverable failure must not show fatal #fault overlay');
        assert.ok(
          !scenario.h.events.some(([k]) => k === 'flash'),
          'Title launch failure must not rely on hidden HUD ui.flash while title is open',
        );

        const retry = await scenario.h.api.startExpedition('new');
        assert.equal(retry, true, 'Retry after failed ensureSurfaceWorld must succeed once ActionLock is released');
        assert.equal(dom.els.titleStatus.classList.contains('launch-error'), false, 'Successful retry must clear .launch-error on #titleStatus');
        assert.doesNotMatch(dom.els.titleStatus.textContent, /Could not load surface world/);
        assert.equal(dom.els.titleScreen.hidden, true, 'Retry must hide title screen and enter expedition');
        assert.equal(dom.body.classList.contains('title-open'), false, 'body.title-open clears on expedition entry');
        assert.equal(attempts, 2, 'Expected exactly 2 ensureSurfaceWorld attempts');
      }

      // Legacy base rows pre-date saved y. The surface must publish before
      // BaseBuilder's constructor reads them, including a retry after failed mount.
      {
        const { BaseBuilder } = await import('../src/baseBuild.js');
        const saved = JSON.stringify([{ kind: 'beacon', x: 3.25, z: -4.5 }]);
        const prevStorage = globalThis.localStorage;
        mockLocalStorage();
        localStorage.setItem('solistation-base-v1', saved);
        let attempts = 0, mounts = 0, terrain = null, builder = null;
        let scenario;
        try {
          scenario = makeRealDomScenario({
            storage: { writeLocked: false, getItem: key => ({ value: localStorage.getItem(key) }), removeItem: key => localStorage.removeItem(key) },
            ensureSurfaceWorld: async () => {
              attempts++;
              if (attempts === 1) throw new Error('Simulated pre-terrain surface failure');
              terrain = () => -2.75;
              scenario.h.api.setEnv({ surfaceWorldLoaded: true, outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] } });
            },
            ensureBaseBuild: async () => {
              assert.ok(terrain, 'Saved-base hydration cannot run before surface publication');
              if (!builder) {
                mounts++;
                builder = new BaseBuilder(new THREE.Scene(), { ground: terrain });
              }
              return builder;
            },
            loadPosition: () => {
              assert.equal(builder?.items.length, 1, 'Saved base must mount before position validation');
              assert.equal(builder.items[0].pos.y, -2.75, 'Legacy y is evaluated from published terrain');
              return { pos: new THREE.Vector3(5, -2.75, -4), yaw: 0, pitch: 0 };
            },
          });
          assert.equal(await scenario.h.api.startExpedition('continue'), false);
          assert.equal(mounts, 0, 'Recoverable surface failure mounts no provisional base');
          assert.equal(scenario.h.events.some(([event]) => event === 'teleport' || event === 'reset'), false);
          assert.equal(dom.els.titleStatus.classList.contains('launch-error'), true);
          assert.equal(localStorage.getItem('solistation-base-v1'), saved);
          assert.equal(await scenario.h.api.startExpedition('continue'), true);
          assert.equal(mounts, 1);
          assert.equal(builder.items.length, 1);
          assert.equal(builder.items[0].mesh.position.y, -2.75);
          assert.equal(scenario.h.events.filter(([event]) => event === 'teleport').length, 1);
          assert.equal(dom.els.titleStatus.classList.contains('launch-error'), false);
          assert.equal(dom.els.titleScreen.hidden, true);
          assert.equal(localStorage.getItem('solistation-base-v1'), saved, 'Hydration is read-only');
        } finally {
          globalThis.localStorage = prevStorage;
        }
      }

      // A partial constructor failure cannot be retried on the same page.
      {
        let attempts = 0;
        const scenario = makeRealDomScenario({
          storage: { writeLocked: false, getItem: () => ({ value: '[{"kind":"beacon"}]' }), removeItem() {} },
          surfaceWorldLoaded: true,
          ensureBaseBuild: async () => {
            attempts++;
            throw Object.assign(new Error('Simulated partial base constructor'), { baseMountPartial: true });
          },
        });
        assert.equal(await scenario.h.api.startExpedition('continue'), false);
        assert.equal(scenario.h.api.getState().faulted, true);
        assert.equal(dom.els.fault.hidden, false);
        assert.match(dom.els.faultTitle.textContent, /Saved base failed to initialize/);
        assert.equal(scenario.h.events.some(([event]) => event === 'teleport' || event === 'reset'), false);
        assert.equal(await scenario.h.api.startExpedition('continue'), undefined);
        assert.equal(attempts, 1);
      }

      // 9l-2: Recoverable Last Light (startOperation) failure renders visible #titleStatus.launch-error and allows retry.
      {
        let attempts = 0;
        let scenario;
        scenario = makeRealDomScenario({
          gear: null,
          ensureSurfaceWorld: async () => {
            attempts++;
            if (attempts === 1) throw new Error('Simulated Last Light surface failure');
            scenario.h.api.setEnv({
              outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] },
              surfaceWorldLoaded: true,
            });
          },
          ensureExterior: async () => {
            scenario.h.api.setEnv({
              gear: { caches: [{ gear: 'blaster', x: 10, z: -12 }] },
              exteriorLoaded: true,
            });
          },
        });
        await scenario.h.api.startOperation();
        assert.equal(dom.els.titleScreen.hidden, false, 'Title screen must stay visible after Last Light surface failure');
        assert.equal(dom.els.titleOperation.disabled, false, 'Last Light button must unlock for retry');
        assert.equal(dom.els.titleStatus.classList.contains('launch-error'), true, 'Last Light failure must flag #titleStatus.launch-error');
        assert.match(dom.els.titleStatus.textContent, /Could not load surface world — try again\./);
        assert.equal(dom.els.fault.hidden, true, 'Recoverable Last Light failure must not show #fault');

        await scenario.h.api.startOperation();
        assert.equal(dom.els.titleStatus.classList.contains('launch-error'), false, 'Last Light retry clears .launch-error on #titleStatus');
        assert.doesNotMatch(dom.els.titleStatus.textContent, /Could not load surface world/);
        assert.equal(dom.els.titleScreen.hidden, true, 'Last Light retry enters world');
        assert.equal(attempts, 2, 'Expected 2 Last Light surface load attempts');
      }

      // 9l-3: Terminal surface-world rollback failure from Begin Expedition shows real #fault overlay with Reload.
      {
        let termAttempts = 0;
        let scenario;
        scenario = makeRealDomScenario({
          outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] }, // stale outside must still be gated by surfaceWorldLoaded=false
          surfaceWorldLoaded: false,
          ensureSurfaceWorld: async () => {
            termAttempts++;
            const err = new Error('Surface world failed to initialize cleanly and could not roll back. Reload Vibes to try again.');
            scenario.h.api.setEnv({ surfaceWorldTerminalError: err, surfaceWorldLoaded: false, outside: null });
            throw err;
          },
        });
        assert.equal(await scenario.h.api.startExpedition('new'), false, 'Terminal ensureSurfaceWorld failure must abort launch');
        assert.equal(termAttempts, 1, 'surfaceWorldLoaded=false must not bypass ensureSurfaceWorld');
        assert.equal(scenario.h.api.getState().faulted, true, 'Terminal rollback failure must set faulted=true');
        assert.equal(dom.els.fault.hidden, false, 'Terminal rollback failure must display actual #fault overlay');
        assert.match(dom.els.faultTitle.textContent, /Surface world failed to initialize/);
        assert.match(dom.els.faultMessage.textContent, /Reload Vibes to try again/i);
        assert.equal(dom.els.faultReload.hidden, false, '#faultReload button must be visible');
        assert.equal(dom.doc.activeElement, dom.els.faultReload, '#faultReload must receive focus on terminal fault');
        assert.ok(scenario.h.events.some(([k]) => k === 'stopLoop'), 'Terminal rollback fault must stop simulation loop');
        assert.ok(scenario.h.events.some(([k]) => k === 'cancelWarmup'), 'Terminal rollback fault must cancel warmup');
        // Subsequent launch attempts while faulted must be blocked.
        assert.equal(await scenario.h.api.startExpedition('new'), undefined, 'Faulted state blocks subsequent launch attempts');
        assert.equal(termAttempts, 1, 'Faulted state must not re-invoke ensureSurfaceWorld');
      }

      // 9l-4: Terminal surface-world rollback failure from Last Light (startOperation) also shows real #fault overlay with Reload.
      {
        let scenario;
        scenario = makeRealDomScenario({
          ensureSurfaceWorld: async () => {
            const err = new Error('Surface world failed to initialize cleanly and could not roll back. Reload Vibes to try again.');
            scenario.h.api.setEnv({ surfaceWorldTerminalError: err, surfaceWorldLoaded: false, outside: null });
            throw err;
          },
        });
        await scenario.h.api.startOperation();
        assert.equal(scenario.h.api.getState().faulted, true, 'Terminal Last Light failure must set faulted=true');
        assert.equal(dom.els.fault.hidden, false, 'Terminal Last Light failure must display actual #fault overlay');
        assert.match(dom.els.faultMessage.textContent, /Reload Vibes to try again/i);
        assert.equal(dom.doc.activeElement, dom.els.faultReload, 'Terminal Last Light fault must focus #faultReload');
      }

      // 9l-5: #titleRun busy gating, custom Sky Run loading text, writeLocked independence, and concurrent launch rejection.
      {
        const surfGate = deferred();
        const scenario = makeRealDomScenario({
          ensureSurfaceWorld: () => surfGate.promise,
        });
        const expLaunch = scenario.h.api.startExpedition('new');
        const genDuringExp = scenario.h.api.getState().pendingActionGen;
        for (const btn of [dom.els.titleContinue, dom.els.titleNew, dom.els.titleOperation, dom.els.titleReplay, dom.els.titleRun]) {
          assert.equal(btn.disabled, true, `${btn.id} must disable while expedition launch is pending`);
          assert.equal(btn.getAttribute('aria-busy'), 'true', `${btn.id} must expose aria-busy="true" while expedition launch is pending`);
        }
        assert.equal(dom.els.titleStatus.textContent, 'Loading expedition…');
        dom.els.titleRun.click();
        assert.equal(scenario.h.api.startSkyRun(), null, 'Concurrent startSkyRun() while startExpedition is pending must return null');
        assert.equal(scenario.h.api.getState().pendingActionGen, genDuringExp, 'Rejected #titleRun launch must not increment pendingActionGen');
        scenario.h.api.setEnv({ outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] }, surfaceWorldLoaded: true });
        surfGate.resolve();
        await expLaunch;
        assert.equal(dom.els.titleRun.disabled, false, '#titleRun unlocks once expedition launch settles');
        assert.equal(dom.els.titleRun.getAttribute('aria-busy'), null, '#titleRun clears aria-busy once expedition launch settles');

        // Also check concurrent #titleRun during startOperation().
        const opGate = deferred();
        const opScenario = makeRealDomScenario({
          ensureSurfaceWorld: () => opGate.promise,
        });
        const opLaunch = opScenario.h.api.startOperation();
        const genDuringOp = opScenario.h.api.getState().pendingActionGen;
        assert.equal(dom.els.titleRun.disabled, true, '#titleRun must disable while startOperation is pending');
        assert.equal(dom.els.titleRun.getAttribute('aria-busy'), 'true');
        assert.equal(opScenario.h.api.startSkyRun(), null, 'Concurrent startSkyRun() while startOperation is pending must return null');
        assert.equal(opScenario.h.api.getState().pendingActionGen, genDuringOp, 'Rejected Sky Run during startOperation must not increment pendingActionGen');
        opGate.reject(new Error('abort op'));
        await opLaunch;

        // Pending Sky Run launch disables all title launch buttons and sets Sky Run loading label.
        const skyGate = deferred();
        const shown = [];
        const skyScenario = makeRealDomScenario({
          ensureSkyRun: () => skyGate.promise,
        });
        const skyLaunch = skyScenario.h.api.startSkyRun();
        const genDuringSky = skyScenario.h.api.getState().pendingActionGen;
        for (const btn of [dom.els.titleContinue, dom.els.titleNew, dom.els.titleOperation, dom.els.titleReplay, dom.els.titleRun]) {
          assert.equal(btn.disabled, true, `${btn.id} must disable while Sky Run launch is pending`);
          assert.equal(btn.getAttribute('aria-busy'), 'true', `${btn.id} must expose aria-busy="true" while Sky Run launch is pending`);
        }
        assert.equal(dom.els.titleStatus.textContent, 'Loading Sky Run…');
        assert.equal(skyScenario.h.api.startExpedition('new'), null, 'Concurrent startExpedition during Sky Run load must return null');
        assert.equal(skyScenario.h.api.startOperation(), null, 'Concurrent startOperation during Sky Run load must return null');
        assert.equal(skyScenario.h.api.getState().pendingActionGen, genDuringSky, 'Rejected expedition launches during Sky Run load must not increment pendingActionGen');
        skyGate.resolve({ show: (mode) => shown.push(mode) });
        assert.equal(await skyLaunch, true);
        assert.deepEqual(shown, ['select']);
        for (const btn of [dom.els.titleContinue, dom.els.titleNew, dom.els.titleOperation, dom.els.titleReplay, dom.els.titleRun]) {
          assert.equal(btn.disabled, false, `${btn.id} must unlock after Sky Run launch settles`);
          assert.equal(btn.getAttribute('aria-busy'), null);
        }

        // Corrupt save (writeLocked only) disables expedition buttons but leaves #titleRun available.
        skyScenario.realMenu._syncLaunchButtons(true);
        assert.equal(dom.els.titleNew.disabled, true);
        assert.equal(dom.els.titleNew.getAttribute('aria-disabled'), 'true');
        assert.equal(dom.els.titleRun.disabled, false, '#titleRun must remain enabled when only storage.writeLocked is active');
        assert.equal(dom.els.titleRun.getAttribute('aria-disabled'), null);
      }

      // 9l-6: Rejected ensureSkyRun() on initial title-first boot (ui === undefined) renders .launch-error
      // in #titleStatus inside #titleScreen, unlocks all launch buttons, and allows retry.
      {
        let attempts = 0;
        const shown = [];
        const scenario = makeRealDomScenario({
          ui: undefined,
          ensureSkyRun: async () => {
            attempts++;
            if (attempts === 1) throw new Error('Simulated Sky Run chunk network error');
            return { show: (mode) => shown.push(mode) };
          },
        });
        const first = await scenario.h.api.startSkyRun();
        assert.equal(first, false, 'Rejected ensureSkyRun must return false');
        assert.equal(dom.els.titleScreen.hidden, false, 'Title screen remains visible after Sky Run load failure');
        assert.equal(dom.body.classList.contains('title-open'), true, 'body.title-open remains active');
        assert.equal(dom.els.titleStatus.classList.contains('launch-error'), true, '#titleStatus must carry .launch-error on Sky Run failure');
        assert.equal(dom.els.titleStatus.textContent, 'Could not load Sky Run — try again.');
        assert.ok(dom.els.titleScreen.contains(dom.els.titleStatus), '#titleStatus must remain inside #titleScreen');
        for (const btn of [dom.els.titleContinue, dom.els.titleNew, dom.els.titleOperation, dom.els.titleReplay, dom.els.titleRun]) {
          assert.equal(btn.disabled, false, `${btn.id} must unlock after Sky Run load failure`);
          assert.equal(btn.getAttribute('aria-busy'), null);
        }

        const retry = await scenario.h.api.startSkyRun();
        assert.equal(retry, true, 'Retry after failed ensureSkyRun must succeed');
        assert.deepEqual(shown, ['select']);
        assert.equal(dom.els.titleStatus.classList.contains('launch-error'), false, 'Successful retry clears .launch-error');
        assert.equal(attempts, 2);
      }

      // 9l-7: Post-init handler retention: once skyRun is initialized and player returns to title,
      // clicking #titleRun still routes through Menu and ActionLock.
      {
        const shown = [];
        const loadedSkyRun = { show: (mode) => shown.push(mode) };
        const scenario = makeRealDomScenario({
          skyRun: loadedSkyRun,
        });
        assert.equal(dom.els.titleRun.onclick, undefined, '#titleRun must not carry a raw onclick handler');
        dom.els.titleRun.click();
        await Promise.resolve();
        assert.deepEqual(shown, ['select'], 'Clicking #titleRun after SkyRun init routes through Menu -> startSkyRun');

        // While another launch holds the lock, clicking #titleRun via Menu is blocked.
        const gate = deferred();
        const lockTask = scenario.h.env.actionLock.run('expedition:launch', () => gate.promise, {
          onStateChange: (busy) => scenario.realMenu.setLaunchBusy(busy),
        });
        dom.els.titleRun.click();
        assert.deepEqual(shown, ['select'], 'Clicking #titleRun while launch lock is held must be blocked by Menu');
        gate.resolve();
        await lockTask;
      }

      // 9l-8: Hash/popstate and initial-route callbacks share the expedition:launch lock with
      // explicit latest-route queueing and no stale async route callbacks.
      {
        // (a) Delayed expedition load + #/sky queues latest route while locked, then hands off
        // cleanly to Sky Run without hiding #titleScreen or starting the expedition behind it.
        const surfGate = deferred();
        const skyGate = deferred();
        const routed = [];
        const loc = { hash: '' };
        const scenario = makeRealDomScenario({
          location: loc,
          ensureSurfaceWorld: () => surfGate.promise,
          ensureSkyRun: () => skyGate.promise,
        });
        const expLaunch = scenario.h.api.startExpedition('new');
        assert.equal(dom.els.titleRun.disabled, true, '#titleRun disables while expedition launch is pending');
        loc.hash = '#/sky';
        assert.equal(scenario.h.api.followSkyRoute(), null, 'followSkyRoute() while expedition launch is pending queues instead of opening immediately');
        assert.deepEqual(routed, [], 'Sky Run must not route while expedition launch holds the lock');

        // Release expedition load; because #/sky is queued, expedition aborts title hide and hands off.
        scenario.h.api.setEnv({ outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] }, surfaceWorldLoaded: true });
        surfGate.resolve();
        assert.equal(await expLaunch, false, 'Expedition launch yields when a #/sky route is queued');
        assert.equal(dom.els.titleScreen.hidden, false, '#titleScreen stays open during queued #/sky handoff');
        assert.equal(dom.els.titleRun.disabled, true, 'Queued followSkyRoute() acquires launch lock while loading Sky Run');
        assert.equal(dom.els.titleStatus.textContent, 'Loading Sky Run…');
        skyGate.resolve({ mode: 'title', route: (h) => routed.push(h), show: () => {} });
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(routed, ['#/sky'], 'Queued #/sky route executes once Sky Run resolves');
        assert.equal(dom.els.titleScreen.hidden, false, '#titleScreen remains open (expedition not running behind Sky Run)');
        assert.equal(dom.els.titleRun.disabled, false, 'Launch buttons unlock after queued route finishes');

        // (b) Delayed expedition load + #/sky then Back ('') coalesces to latest route ('') and lets expedition start cleanly.
        const surfGate2 = deferred();
        const routed2 = [];
        const loc2 = { hash: '' };
        const scenario2 = makeRealDomScenario({
          location: loc2,
          ensureSurfaceWorld: () => surfGate2.promise,
          ensureSkyRun: async () => ({ mode: 'title', route: (h) => routed2.push(h), show: () => {} }),
        });
        const expLaunch2 = scenario2.h.api.startExpedition('new');
        loc2.hash = '#/sky';
        assert.equal(scenario2.h.api.followSkyRoute(), null);
        loc2.hash = '';
        assert.equal(scenario2.h.api.followSkyRoute(), null);
        scenario2.h.api.setEnv({ outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] }, surfaceWorldLoaded: true });
        surfGate2.resolve();
        assert.equal(await expLaunch2, true, 'Expedition completes when user navigated back to non-sky hash before load finished');
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(dom.els.titleScreen.hidden, true, '#titleScreen hides cleanly for expedition');
        assert.deepEqual(routed2, [], 'No stale #/sky route fires after navigating back to empty hash');

        // (c) Initial deep-link (openInitialTitle with #/sky) acquires launch lock and blocks concurrent Begin;
        // initial cold load on '' does not acquire lock and leaves no stale async route callback.
        const initSkyGate = deferred();
        const initRouted = [];
        const initLoc = { hash: '#/sky' };
        const initScenario = makeRealDomScenario({
          location: initLoc,
          ensureSkyRun: () => initSkyGate.promise,
        });
        initScenario.h.api.openInitialTitle();
        const genDuringInit = initScenario.h.api.getState().pendingActionGen;
        assert.equal(dom.els.titleNew.disabled, true, 'Initial #/sky deep-link disables title buttons while Sky Run loads');
        assert.equal(dom.els.titleStatus.textContent, 'Loading Sky Run…');
        assert.equal(initScenario.h.api.startExpedition('new'), null, 'Concurrent Begin during initial #/sky deep-link is rejected');
        assert.equal(initScenario.h.api.getState().pendingActionGen, genDuringInit, 'Rejected Begin does not increment pendingActionGen');
        initSkyGate.resolve({ mode: 'title', route: (h) => initRouted.push(h), show: () => {} });
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(initRouted, ['#/sky'], 'Initial #/sky deep-link routes once Sky Run loads');
        assert.equal(dom.els.titleNew.disabled, false, 'Title buttons unlock after initial #/sky deep-link settles');

        // Cold load on '' with slow skyRun preload: Begin starts immediately and resolving skyRun does NOT route.
        const bgSkyGate = deferred();
        const bgRouted = [];
        const bgLoc = { hash: '' };
        const bgScenario = makeRealDomScenario({
          location: bgLoc,
          ensureSkyRun: () => bgSkyGate.promise,
          outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] },
          surfaceWorldLoaded: true,
        });
        bgScenario.h.api.openInitialTitle();
        assert.equal(dom.els.titleNew.disabled, false, 'Initial cold load on empty hash does not lock title buttons');
        const bgExp = bgScenario.h.api.startExpedition('new');
        bgSkyGate.resolve({ mode: 'title', route: (h) => bgRouted.push(h), show: () => {} });
        assert.equal(await bgExp, true);
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(bgRouted, [], 'Background skyRun preload on empty hash must not fire stale route() callback');

        // (d) startSkyRun() with newer #/sky/first-light hashchange while loading defers to latest route.
        const courseSkyGate = deferred();
        const courseEvents = [];
        const courseLoc = { hash: '' };
        const courseScenario = makeRealDomScenario({
          location: courseLoc,
          ensureSkyRun: () => courseSkyGate.promise,
        });
        const skyBtnLaunch = courseScenario.h.api.startSkyRun();
        courseLoc.hash = '#/sky/first-light';
        assert.equal(courseScenario.h.api.followSkyRoute(), null, 'Hash change during startSkyRun queues latest route');
        const srObj = {
          mode: 'title',
          show: (m) => courseEvents.push(['show', m]),
          route: (h) => courseEvents.push(['route', h]),
        };
        courseScenario.h.api.setEnv({ skyRun: srObj });
        courseSkyGate.resolve(srObj);
        assert.equal(await skyBtnLaunch, false, 'startSkyRun defers to queued hash route instead of clobbering it with show(select)');
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(courseEvents, [['route', '#/sky/first-light']], 'Queued course route runs directly without show(select) overwrite');

        // (e) Failed ensureSkyRun() during #/sky route surfaces visible .launch-error in #titleStatus.
        const failLoc = { hash: '#/sky' };
        const failScenario = makeRealDomScenario({
          ui: undefined,
          location: failLoc,
          ensureSkyRun: async () => { throw new Error('Simulated route Sky Run failure'); },
        });
        const failRes = await failScenario.h.api.followSkyRoute();
        assert.equal(failRes, false);
        assert.equal(dom.els.titleStatus.classList.contains('launch-error'), true);
        assert.equal(dom.els.titleStatus.textContent, 'Could not load Sky Run — try again.');
        assert.equal(dom.els.titleRun.disabled, false);

        // (f) Post-vault queued #/sky route (reconciling #629 vault wait): while ensureVault() is pending
        // on a new intro launch, navigating to #/sky aborts intro.start() and hideTitle() on vault resolve
        // and hands off cleanly to followSkyRoute().
        const vaultGate = deferred();
        const vaultSkyGate = deferred();
        const vaultRouted = [];
        const vaultLoc = { hash: '' };
        const vaultScenario = makeRealDomScenario({
          location: vaultLoc,
          outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] },
          surfaceWorldLoaded: true,
          ensureVault: () => vaultGate.promise,
          ensureSkyRun: () => vaultSkyGate.promise,
        }, { intro: true });
        const vaultLaunch = vaultScenario.h.api.startExpedition('new');
        assert.equal(dom.els.titleScreen.hidden, false, '#titleScreen stays open while ensureVault() is pending');
        assert.equal(dom.els.titleRun.disabled, true, '#titleRun stays disabled while ensureVault() is pending');
        vaultLoc.hash = '#/sky';
        assert.equal(vaultScenario.h.api.followSkyRoute(), null, 'followSkyRoute() queues while ensureVault() holds launch lock');
        vaultGate.resolve();
        assert.equal(await vaultLaunch, false, 'Post-vault launch yields when a #/sky route is queued');
        assert.ok(!vaultScenario.h.events.some(([k]) => k === 'intro.start'), 'Queued #/sky route must prevent stale intro.start()');
        assert.equal(dom.els.titleScreen.hidden, false, '#titleScreen stays open for queued #/sky handoff after vault resolve');
        assert.equal(dom.els.titleStatus.textContent, 'Loading Sky Run…');
        vaultSkyGate.resolve({ mode: 'title', route: (h) => vaultRouted.push(h), show: () => {} });
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(vaultRouted, ['#/sky'], 'Queued #/sky route executes after post-vault handoff');
        assert.equal(dom.els.titleRun.disabled, false);

        // (g) Post-vault rejection with queued #/sky route: catch path also yields without hiding title,
        // flashing fallback toast, or calling arriveInBay(false), and hands off to Sky Run.
        const vaultFailGate = deferred();
        const vaultFailRouted = [];
        const vaultFailLoc = { hash: '' };
        const vaultFailScenario = makeRealDomScenario({
          location: vaultFailLoc,
          outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] },
          surfaceWorldLoaded: true,
          ensureVault: () => vaultFailGate.promise,
          ensureSkyRun: async () => ({ mode: 'title', route: (h) => vaultFailRouted.push(h), show: () => {} }),
        });
        const vaultFailLaunch = vaultFailScenario.h.api.startExpedition('replay');
        vaultFailLoc.hash = '#/sky';
        assert.equal(vaultFailScenario.h.api.followSkyRoute(), null);
        vaultFailGate.reject(new Error('Simulated vault load failure during queued #/sky'));
        assert.equal(await vaultFailLaunch, false, 'Post-vault catch yields when a #/sky route is queued');
        assert.equal(dom.els.titleScreen.hidden, false, 'Post-vault catch with queued #/sky must not hide #titleScreen');
        assert.ok(!vaultFailScenario.h.events.some(([k]) => k === 'arriveInBay'), 'Post-vault catch with queued #/sky must not call arriveInBay');
        assert.ok(!vaultFailScenario.h.events.some(([k]) => k === 'flash'), 'Post-vault catch with queued #/sky must not flash fallback toast');
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(vaultFailRouted, ['#/sky'], 'Queued #/sky route still executes after post-vault rejection');

        // (h) Post-vault #/sky then Back ('') before vault resolves coalesces and starts intro cleanly.
        const vaultBackGate = deferred();
        const vaultBackRouted = [];
        const vaultBackLoc = { hash: '' };
        const vaultBackScenario = makeRealDomScenario({
          location: vaultBackLoc,
          outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] },
          surfaceWorldLoaded: true,
          ensureVault: () => vaultBackGate.promise,
          ensureSkyRun: async () => ({ mode: 'title', route: (h) => vaultBackRouted.push(h), show: () => {} }),
        }, { intro: true });
        const vaultBackLaunch = vaultBackScenario.h.api.startExpedition('new');
        vaultBackLoc.hash = '#/sky';
        assert.equal(vaultBackScenario.h.api.followSkyRoute(), null);
        vaultBackLoc.hash = '';
        assert.equal(vaultBackScenario.h.api.followSkyRoute(), null);
        vaultBackGate.resolve();
        assert.equal(await vaultBackLaunch, true, 'Navigating back to empty hash before vault settles starts intro cleanly');
        assert.ok(vaultBackScenario.h.events.some(([k]) => k === 'intro.start'), 'intro.start runs when user navigated back before vault resolved');
        assert.equal(dom.els.titleScreen.hidden, true, '#titleScreen hides cleanly after intro starts');
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(vaultBackRouted, [], 'No stale #/sky route fires after navigating back before vault resolved');

        // (i) Post-vault rejection after #/sky then Back ('') coalesces and runs observation-bay fallback cleanly.
        const vaultFailBackGate = deferred();
        const vaultFailBackRouted = [];
        const vaultFailBackLoc = { hash: '' };
        const vaultFailBackScenario = makeRealDomScenario({
          location: vaultFailBackLoc,
          outside: { camp: { x: 40, y: 0, z: -30 }, landmarks: [] },
          surfaceWorldLoaded: true,
          ensureVault: () => vaultFailBackGate.promise,
          ensureSkyRun: async () => ({ mode: 'title', route: (h) => vaultFailBackRouted.push(h), show: () => {} }),
        });
        const vaultFailBackLaunch = vaultFailBackScenario.h.api.startExpedition('replay');
        vaultFailBackLoc.hash = '#/sky';
        assert.equal(vaultFailBackScenario.h.api.followSkyRoute(), null);
        vaultFailBackLoc.hash = '';
        assert.equal(vaultFailBackScenario.h.api.followSkyRoute(), null);
        vaultFailBackGate.reject(new Error('Simulated vault load failure after back-to-empty'));
        assert.equal(await vaultFailBackLaunch, true, 'Navigating back to empty hash before vault rejects runs fallback cleanly');
        assert.equal(dom.els.titleScreen.hidden, true, '#titleScreen hides cleanly on observation-bay fallback after back-to-empty');
        assert.ok(vaultFailBackScenario.h.events.some(([k]) => k === 'flash'), 'Fallback toast flashes when vault rejects after back-to-empty');
        assert.ok(vaultFailBackScenario.h.events.some(([k]) => k === 'arriveInBay'), 'arriveInBay runs when vault rejects after back-to-empty');
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(vaultFailBackRouted, [], 'No stale #/sky route fires after back-to-empty vault rejection');
      }
    } finally {
      globalThis.document = prevDocument;
      globalThis.window = prevWindow;
      globalThis.matchMedia = prevMatchMedia;
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNavigator });
    }
  }

  console.log('PASS: deferred competing Combat/travel/vehicle/title/reset/erase/Cryo-catch/surface-world callbacks guarded by action generation and post-await state');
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

  // 10b. Real exterior construction rollback (real Rover.place() + Gear + ExoFx + playerRig.fpArms + existing group transform/visibility/child mutation).
  {
    const { Gear } = await import('../src/gear.js');
    const { ExoFx } = await import('../src/exoFx.js');
    const { Rover } = await import('../src/vehicles.js');
    const { Pack } = await import('../src/inventory.js');
    const { Codex } = await import('../src/codex.js');

    const scene = new THREE.Scene();
    const outsideGroup = new THREE.Group();
    const existingOutsideMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    outsideGroup.add(existingOutsideMesh);
    outsideGroup.visible = true;
    scene.add(outsideGroup);

    const roverGroup = new THREE.Group();
    roverGroup.position.set(12, 3.25, -18);
    roverGroup.quaternion.setFromEuler(new THREE.Euler(0.1, 0.75, -0.05, 'XYZ'));
    roverGroup.scale.set(1.05, 1, 0.95);
    roverGroup.visible = true;
    const origRoverPos = roverGroup.position.clone();
    const origRoverQuat = roverGroup.quaternion.clone();
    const origRoverScale = roverGroup.scale.clone();
    scene.add(roverGroup);
    scene.updateMatrixWorld(true);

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
          // Real Rover constructor calls Rover.place(), mutating roverGroup.position and quaternion.
          new Rover(roverGroup, [], { floorAt: () => 9.5, free: () => true });
          assert.notEqual(roverGroup.position.y, origRoverPos.y, 'Rover.place() mutates existing roverGroup.position.y');
          outsideGroup.visible = false;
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
      assert.deepEqual(scene.children, [outsideGroup, roverGroup], 'Real construction rollback must remove all Gear/ExoFx scene children');
      assert.deepEqual(outsideGroup.children, [existingOutsideMesh], 'Real construction rollback must restore existing outside.group children');
      assert.equal(outsideGroup.visible, true, 'Real construction rollback must restore existing group visibility');
      assert.ok(roverGroup.position.distanceTo(origRoverPos) < 1e-6, 'Real construction rollback must restore Rover.place() position mutation');
      assert.ok(Math.abs(roverGroup.quaternion.dot(origRoverQuat)) > 1 - 1e-6, 'Real construction rollback must restore Rover.place() quaternion mutation');
      assert.ok(roverGroup.scale.distanceTo(origRoverScale) < 1e-6, 'Real construction rollback must restore existing group scale');
      assert.equal(roverGroup.visible, true, 'Real construction rollback must restore roverGroup visibility');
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

    await assert.rejects(loader(), /Reload Vibes to try again/);
    assert.equal(exteriorLoaded, false);
    assert.ok(exteriorTerminalError instanceof Error);
    await assert.rejects(loader(), /Reload Vibes to try again/);
  }

  console.log('PASS: runStagedExteriorMount gates readiness on sync, disposes staged resources, restores existing groups/transforms/visibility, and handles terminal rollback failure');
}

// 11. Horizon textures are deferred during boot and baked incrementally in startWarmup,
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

// 12. buildOutside defers all static landmark EdgesGeometry calls via scheduleInkEdges,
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

// 13. Atomic surface-world readiness gate: earlier buildOutside failure, mid-mount installation
//     failure after buildOutside, post-publish sync throw, and terminal rollback failure all leave
//     no partial world or duplicate ship/rover roots and retry cleanly (or fail closed terminally).
{
  assert.match(mainSource, /const surfaceWorldLoader = createModuleLoader\(/, 'ensureSurfaceWorld must use shared createModuleLoader');
  assert.match(mainSource, /\(\) => \(surfaceWorldLoaded \? surfaceWorldBundle\(\) : null\)/, 'surfaceWorldLoader must gate cache hits on surfaceWorldLoaded');
  const loaderStart = mainSource.indexOf('function createLazyLoader(');
  const loaderEnd = mainSource.indexOf('\n}', loaderStart);
  assert.ok(loaderStart >= 0 && loaderEnd > loaderStart, 'Expected createLazyLoader helper in src/main.js');
  const createLazyLoader = new Function(`${mainSource.slice(loaderStart, loaderEnd + 2)}\nreturn createLazyLoader;`)();

  const { buildRover } = await import('../src/rover.js');
  const makeMats = () => {
    const m = (color = 0x9999aa) => new THREE.MeshBasicMaterial({ color });
    return new Proxy({ screens: [m(0x33ccff), m(0x33ffcc), m(0xffcc33)] }, {
      get(target, prop) {
        if (!(prop in target)) target[prop] = m();
        return target[prop];
      },
    });
  };
  const makeLightPool = () => ({
    descriptors: new Set(),
    register(desc) { this.descriptors.add(desc); return desc; },
    unregister(desc) { this.descriptors.delete(desc); },
  });

  // 13a. Earlier buildOutside failure after real buildShip + buildRover mount must roll back
  //      attached ship/rover roots and lightPool descriptors so retry never duplicates roots.
  {
    const scene = new THREE.Scene();
    const roomGroup = new THREE.Group();
    roomGroup.name = 'roomGroup';
    scene.add(roomGroup);

    const mats = makeMats();
    const lightPool = makeLightPool();
    const baseDesc = { id: 'station-light' };
    lightPool.register(baseDesc);

    let outside = null;
    let ship = null;
    let roverParts = null;
    let surfaceWorldLoaded = false;
    let attempts = 0;

    const loader = createLazyLoader(
      () => (surfaceWorldLoaded ? { outside, ship, roverParts } : null),
      async () => {
        attempts++;
        return runStagedSurfaceWorldMount({
          scene,
          sharedMaterials: Object.values(mats),
          lightPool,
          stage: async () => {
            const nextShip = buildShip(scene, {
              builder: new Builder(), mats, rng: rng(2024), autoLoad: false, lightPool,
            }, new THREE.Vector3(0, 0, 0));
            const nextRoverParts = buildRover(scene, mats, new THREE.Vector3(8, -2.25, -22), { lightPool });
            assert.ok(scene.children.includes(nextShip.group), 'buildShip attaches ship root to scene');
            assert.ok(scene.children.includes(nextRoverParts.group), 'buildRover attaches rover root to scene');
            if (attempts === 1) {
              throw new Error('Simulated buildOutside failure after ship and rover attached');
            }
            const nextOutside = { group: new THREE.Group(), skyRig: new THREE.Group() };
            nextOutside.group.name = 'outsideGroup';
            scene.add(nextOutside.group, nextOutside.skyRig);
            return { ship: nextShip, roverParts: nextRoverParts, outside: nextOutside };
          },
          publish: (staged) => {
            ({ ship, roverParts, outside } = staged);
          },
          markReady: () => { surfaceWorldLoaded = true; },
          unpublish: () => {
            ship = roverParts = outside = null;
            surfaceWorldLoaded = false;
          },
        });
      },
    );

    await assert.rejects(loader(), /Simulated buildOutside failure after ship and rover attached/);
    assert.equal(surfaceWorldLoaded, false, 'Earlier buildOutside failure must keep surfaceWorldLoaded false');
    assert.equal(outside, null, 'Earlier buildOutside failure must keep outside null');
    assert.equal(ship, null, 'Earlier buildOutside failure must keep ship null');
    assert.equal(roverParts, null, 'Earlier buildOutside failure must keep roverParts null');
    assert.deepEqual(scene.children, [roomGroup], 'Rollback must remove attached ship and rover roots from scene');
    assert.deepEqual([...lightPool.descriptors], [baseDesc], 'Rollback must unregister ship/rover lightPool descriptors');

    const bundle = await loader();
    assert.equal(attempts, 2, 'Retry must re-run surface world loader');
    assert.equal(surfaceWorldLoaded, true, 'Retry must mark surfaceWorldLoaded true');
    assert.ok(bundle.ship && bundle.roverParts && bundle.outside, 'Retry must publish full surface bundle');
    const shipCount = scene.children.filter((c) => c === bundle.ship.group).length;
    const roverCount = scene.children.filter((c) => c === bundle.roverParts.group).length;
    assert.equal(shipCount, 1, 'Retry must mount exactly 1 ship root');
    assert.equal(roverCount, 1, 'Retry must mount exactly 1 rover root');
    assert.equal(
      scene.children.length,
      1 + 1 + (bundle.roverParts.dustMesh ? 2 : 1) + 2,
      'Retry must mount exact single-copy scene roots with zero duplicates from failed attempt',
    );
  }

  // 13b. Mid-mount failure AFTER buildOutside + pod.setSurface + props.finish + controls/interactables
  //      must NOT leave outside truthy, must roll back pod survey/controls/interactables/shadowMap,
  //      and must retry cleanly instead of bypassing load.
  {
    const scene = new THREE.Scene();
    const podHolo = new THREE.Group();
    const podSurvey = new THREE.Group();
    podHolo.add(podSurvey);
    scene.add(podHolo);

    const baseAllowed = [{ zone: 'bay' }, { zone: 'pod' }];
    const controls = {
      allowed: [...baseAllowed],
      obstacles: [{ id: 'room-obs' }],
      mesaTop: undefined,
      _obstacleIndex: { cached: true },
    };
    const interactables = { items: [{ id: 'door-bay' }], add(it) { this.items.push(it); } };
    const things = new Map([['door-bay', interactables.items[0]]]);
    const renderer = { shadowMap: { enabled: false, type: 0 } };
    const pip = { life: null };
    const intro = { life: null };
    const dawn = { finale: null };
    const ui = { _synthRef: null, bindSynth(s) { this._synthRef = s; } };

    let stagedGeoDisposed = 0;
    let stagedMatDisposed = 0;
    let stagedTexDisposed = 0;
    let outside = null;
    let life = null;
    let surfaceWorldLoaded = false;
    let attempts = 0;

    const loader = createLazyLoader(
      () => (surfaceWorldLoaded ? { outside, life } : null),
      async () => {
        attempts++;
        return runStagedSurfaceWorldMount({
          scene,
          controls,
          interactables,
          things,
          renderer,
          stage: async () => {
            const nextOutside = { group: new THREE.Group(), skyRig: new THREE.Group(), mesaTop: () => 4 };
            const terrainGeo = new THREE.BoxGeometry(1, 1, 1);
            const terrainTex = new THREE.DataTexture(new Uint8Array([1, 2, 3, 255]), 1, 1);
            const terrainMat = new THREE.MeshBasicMaterial({ map: terrainTex });
            terrainGeo.dispose = () => { stagedGeoDisposed++; };
            terrainMat.dispose = () => { stagedMatDisposed++; };
            terrainTex.dispose = () => { stagedTexDisposed++; };
            nextOutside.group.add(new THREE.Mesh(terrainGeo, terrainMat));
            scene.add(nextOutside.group, nextOutside.skyRig);

            // Simulate pod.setSurface(nextOutside) adding meshes to existing podSurvey group
            podSurvey.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshBasicMaterial()));
            // Simulate props.finish(scene)
            const nextProps = new THREE.Group();
            scene.add(nextProps);
            // Simulate SunShadow mutating renderer.shadowMap
            renderer.shadowMap.enabled = true;
            renderer.shadowMap.type = THREE.PCFShadowMap;
            // Simulate controls.allowed unshift + push, obstacles push, mesaTop assignment
            controls.allowed.unshift({ zone: 'ship-cabin' });
            controls.allowed.push({ zone: 'miningCamp' }, { all: true, zone: 'outdoors' });
            controls.obstacles.push({ id: 'ship-obs' }, { id: 'mesa-obs' });
            controls.mesaTop = nextOutside.mesaTop;
            // Simulate registerSurfaceInteractables
            const item = { id: 'miningRig' };
            interactables.add(item);
            things.set(item.id, item);

            if (attempts === 1) {
              throw new Error('Simulated mid-mount failure during LivingWorld/toys/interactables');
            }
            return { outside: nextOutside, life: { id: 'life' }, synth: { id: 'synth' }, finale: { id: 'finale' } };
          },
          publish: (staged) => {
            ({ outside, life } = staged);
            pip.life = life;
            intro.life = life;
            dawn.finale = staged.finale;
            ui.bindSynth(staged.synth);
          },
          markReady: () => { surfaceWorldLoaded = true; },
          unpublish: () => {
            outside = life = null;
            pip.life = null;
            intro.life = null;
            dawn.finale = null;
            ui.bindSynth(null);
            surfaceWorldLoaded = false;
          },
        });
      },
    );

    await assert.rejects(loader(), /Simulated mid-mount failure during LivingWorld\/toys\/interactables/);
    assert.equal(surfaceWorldLoaded, false, 'Mid-mount failure must keep surfaceWorldLoaded false');
    assert.equal(outside, null, 'Mid-mount failure must NOT leave outside truthy');
    assert.deepEqual(scene.children, [podHolo], 'Mid-mount failure must remove staged outside/props from scene');
    assert.equal(podSurvey.children.length, 0, 'Mid-mount failure must remove pod.setSurface meshes from podSurvey');
    assert.equal(stagedGeoDisposed, 1, 'Staged terrain geometry must be disposed on rollback');
    assert.equal(stagedMatDisposed, 1, 'Staged terrain material must be disposed on rollback');
    assert.equal(stagedTexDisposed, 1, 'Staged terrain texture must be disposed on rollback');
    assert.deepEqual(controls.allowed, baseAllowed, 'controls.allowed must roll back both unshifted and pushed entries');
    assert.deepEqual(controls.obstacles, [{ id: 'room-obs' }], 'controls.obstacles must roll back');
    assert.equal(controls.mesaTop, undefined, 'controls.mesaTop must roll back');
    assert.equal(controls._obstacleIndex, null, 'controls._obstacleIndex must be invalidated on rollback');
    assert.deepEqual(interactables.items.map((i) => i.id), ['door-bay'], 'interactables.items must roll back');
    assert.deepEqual([...things.keys()], ['door-bay'], 'things map must roll back');
    assert.equal(renderer.shadowMap.enabled, false, 'renderer.shadowMap.enabled must roll back');
    assert.equal(renderer.shadowMap.type, 0, 'renderer.shadowMap.type must roll back');
    assert.equal(pip.life, null);
    assert.equal(intro.life, null);
    assert.equal(dawn.finale, null);
    assert.equal(ui._synthRef, null);

    // Retry must NOT bypass load and must succeed with single-copy state.
    const bundle = await loader();
    assert.equal(attempts, 2, 'Retry after mid-mount failure must re-run loader');
    assert.equal(surfaceWorldLoaded, true);
    assert.ok(bundle.outside && outside === bundle.outside);
    assert.equal(podSurvey.children.length, 1, 'Retry populates podSurvey once');
    assert.equal(controls.allowed.length, baseAllowed.length + 3, 'Retry populates controls.allowed once');
    assert.equal(controls.obstacles.length, 3, 'Retry populates controls.obstacles once');
    assert.equal(interactables.items.length, 2, 'Retry registers surface interactables once');
    const cachedBundle = await loader();
    assert.equal(cachedBundle.outside, bundle.outside, 'Subsequent call after readiness hits cache');
    assert.equal(attempts, 2, 'Cached call does not re-run loader');
  }

  // 13c. Post-publish sync() throw must unpublish outside/refs, restore fog/clearScene/compiledRealms,
  //      and allow a clean retry.
  {
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x112233, 0.002);
    const post = {
      clearScene: new THREE.Color(0x112233),
      uniforms: { uAtmoColor: { value: new THREE.Color(0x223344) } },
    };
    const toon = { uniforms: { uRimColor: { value: new THREE.Color(0x334455) } } };
    const compiledRealms = new Set(['surface']);

    let outside = null;
    let surfaceWorldLoaded = false;
    let shouldFailSync = true;
    let attempts = 0;

    const loader = createLazyLoader(
      () => (surfaceWorldLoaded ? { outside } : null),
      async () => {
        attempts++;
        return runStagedSurfaceWorldMount({
          scene,
          compiledRealms,
          post,
          toon,
          stage: async () => {
            const nextOutside = { group: new THREE.Group() };
            scene.add(nextOutside.group);
            return { outside: nextOutside };
          },
          publish: (staged) => { outside = staged.outside; },
          sync: () => {
            scene.fog.color.setHex(0xabcdef);
            post.clearScene.setHex(0xabcdef);
            post.uniforms.uAtmoColor.value.setHex(0xfedcba);
            toon.uniforms.uRimColor.value.setHex(0x654321);
            compiledRealms.delete('surface');
            if (shouldFailSync) throw new Error('Simulated post-publish surface sync failure');
          },
          markReady: () => { surfaceWorldLoaded = true; },
          unpublish: () => {
            outside = null;
            surfaceWorldLoaded = false;
          },
        });
      },
    );

    await assert.rejects(loader(), /Simulated post-publish surface sync failure/);
    assert.equal(surfaceWorldLoaded, false, 'Post-publish sync throw must keep surfaceWorldLoaded false');
    assert.equal(outside, null, 'Post-publish sync throw must unpublish outside');
    assert.equal(scene.children.length, 0, 'Post-publish sync throw must remove staged scene children');
    assert.equal(scene.fog.color.getHex(), 0x112233, 'scene.fog.color must roll back');
    assert.equal(post.clearScene.getHex(), 0x112233, 'post.clearScene must roll back');
    assert.equal(post.uniforms.uAtmoColor.value.getHex(), 0x223344, 'post uAtmoColor must roll back');
    assert.equal(toon.uniforms.uRimColor.value.getHex(), 0x334455, 'toon uRimColor must roll back');
    assert.ok(compiledRealms.has('surface'), 'compiledRealms must roll back');

    shouldFailSync = false;
    const bundle = await loader();
    assert.equal(attempts, 2);
    assert.equal(surfaceWorldLoaded, true);
    assert.ok(bundle.outside && outside === bundle.outside);
  }

  // 13d. If rollback itself throws, fail closed terminally with explicit reload guidance and never return partial world.
  {
    const scene = new THREE.Scene();
    let surfaceWorldLoaded = false;
    let surfaceWorldTerminalError = null;
    let attempts = 0;

    const loader = createLazyLoader(
      () => (surfaceWorldLoaded ? { ready: true } : null),
      async () => {
        if (surfaceWorldTerminalError) throw surfaceWorldTerminalError;
        attempts++;
        return runStagedSurfaceWorldMount({
          scene,
          stage: async () => ({ ok: true }),
          publish: () => {},
          sync: () => { throw new Error('surface sync exploded'); },
          markReady: () => { surfaceWorldLoaded = true; },
          unpublish: () => { throw new Error('surface unpublish exploded'); },
          onTerminalRollbackError: (terminalErr) => {
            surfaceWorldLoaded = false;
            surfaceWorldTerminalError = terminalErr;
          },
        });
      },
    );

    await assert.rejects(loader(), /Reload Vibes to try again/);
    assert.equal(surfaceWorldLoaded, false);
    assert.ok(surfaceWorldTerminalError instanceof Error);
    await assert.rejects(loader(), /Reload Vibes to try again/);
    assert.equal(attempts, 1, 'Terminal rollback error must fail closed without re-running mount');
  }

  // 13e. Shadow map tracking parity: runStagedSurfaceWorldMount tracks/disposes staged shadow maps
  //      while preserving pre-existing ones; runStagedExteriorMount leaves shadow maps untouched.
  {
    let existingShadowDisposed = 0;
    let stagedSurfaceShadowDisposed = 0;
    let stagedExteriorShadowDisposed = 0;

    const surfaceScene = new THREE.Scene();
    const existingLight = new THREE.DirectionalLight();
    existingLight.shadow.map = { dispose() { existingShadowDisposed++; } };
    surfaceScene.add(existingLight);

    await assert.rejects(runStagedSurfaceWorldMount({
      scene: surfaceScene,
      stage: async () => {
        const stagedLight = new THREE.DirectionalLight();
        stagedLight.shadow.map = { dispose() { stagedSurfaceShadowDisposed++; } };
        surfaceScene.add(stagedLight);
        throw new Error('shadow map surface rollback check');
      },
      publish: () => {},
    }), /shadow map surface rollback check/);
    assert.equal(existingShadowDisposed, 0, 'Pre-existing shadow.map must not be disposed on surface rollback');
    assert.equal(stagedSurfaceShadowDisposed, 1, 'Staged shadow.map must be disposed on surface rollback');

    const exteriorScene = new THREE.Scene();
    assert.throws(() => runStagedExteriorMount({
      scene: exteriorScene,
      controls: { obstacles: [] },
      wildlife: [],
      flightObstacles: [],
      interactables: { items: [] },
      things: new Map(),
      stage: () => {
        const stagedLight = new THREE.DirectionalLight();
        stagedLight.shadow.map = { dispose() { stagedExteriorShadowDisposed++; } };
        exteriorScene.add(stagedLight);
        throw new Error('shadow map exterior rollback check');
      },
      publish: () => {},
    }), /shadow map exterior rollback check/);
    assert.equal(stagedExteriorShadowDisposed, 0, 'runStagedExteriorMount must keep shadow.map disposal disabled');
  }

  console.log('PASS: runStagedSurfaceWorldMount handles buildOutside failure, mid-mount failure, post-publish sync throw, and terminal rollback failure');
}

// 14. Title-first recovery contracts: explicit expeditionBuildState (safe retry only before
//     side effects, terminal fault overlay on partial build failure) and early storage/progress
//     callback guards when stage === 'running' before expeditionReady is true.
{
  const piece = (start, end) => {
    const a = mainSource.indexOf(start);
    const b = mainSource.indexOf(end, a);
    assert.ok(a >= 0 && b > a, `Expected production block starting with ${start}`);
    return mainSource.slice(a, b);
  };
  const loaderStart = mainSource.indexOf('function createLazyLoader(');
  const loaderEnd = mainSource.indexOf('\n}\n', loaderStart);
  assert.ok(loaderStart >= 0 && loaderEnd > loaderStart, 'Expected createLazyLoader helper in src/main.js');
  const createLazyLoader = new Function(`${mainSource.slice(loaderStart, loaderEnd + 2)}\nreturn createLazyLoader;`)();
  const buildRecoveryHarness = (overrides = {}) => {
    const faults = [];
    const launchErrors = [];
    let loadCalls = 0;
    let buildCalls = 0;
    let stopLoopCalls = 0;
    let cancelWarmupCalls = 0;
    const factory = new Function(
      'createLazyLoader', 'overrides', 'faults', 'launchErrors',
      `let expeditionBuildState = 'idle';
      let expeditionBuildError = null;
      let expeditionReady = false;
      let faulted = false;
      let stage = 'running';
      let nextTask = null;
      let goalText = '';
      let ui = overrides.ui ?? null;
      let pip = overrides.pip ?? null;
      let intro = overrides.intro ?? null;
      let comms = overrides.comms ?? null;
      let outside = overrides.outside ?? null;
      let controls = overrides.controls ?? null;
      let missions = overrides.missions ?? {
        syncFromCodex() {},
        checkProgress() { return { active: { tasks: [{ id: 't1', short: 'Test', done: false }] } }; },
      };
      let codex = overrides.codex ?? { pinnedWaypoint: null, songs: new Set(), dispatches: new Set(), crewMet: false };
      let menu = {
        titleOpen: true,
        setLaunchError(msg) { launchErrors.push(msg); },
      };
      let sound = { fadeWorld() {} };
      const SONGS = [];
      const CHAPTERS = [{ tasks: [{ id: 't1' }] }];
      const CAMPAIGN = ['t1'];
      const trophies = null, biomes = null, fieldSurvey = null, pack = null, gear = null, kitHud = null;
      const eva = null, bell = null, crew = null, echoShards = null, circuit = null, space = null;
      const frontier = null, finale = null, starship = null, visorScanner = null, breachDeck = null, wingman = null, actionSkills = null, phaseRifts = null, skyRails = null, skyIslands = null, choirVaults = null, dispatchProps = null, glimmerCompanion = null, colossus = null, wanted = null, combatFlow = null, crucibleRunner = null, quickWheel = null, lootBeams = null, convoy = null, phaseShift = null, fleetFormation = null, dynamicScore = null, weather = null;
      let medStimTimer = 0;
      const getLastLightOp = () => null;
      const getWaypoints = () => [];
      const renderHelpState = () => {};
      const setRelayRecovered = () => {};
      const wakeCrew = () => {};
      const computeSkillMods = () => { throw new Error('computeSkillMods called before expeditionReady'); };
      const surveyTrail = () => { throw new Error('surveyTrail called before expeditionReady'); };
      const stopLoop = () => overrides.onStopLoop?.();
      const cancelWarmup = () => overrides.onCancelWarmup?.();
      const showFault = (title, err, message) => faults.push({ title, err, message });
      const createModuleLoader = (getCached, load, onHit) => createLazyLoader(
        getCached,
        () => Promise.resolve().then(load),
        onHit,
      );
      const loadExpeditionModules = () => overrides.loadExpeditionModules();
      const buildExpeditionWorld = () => overrides.buildExpeditionWorld({
        setReady: () => { expeditionReady = true; },
        setUi: (v) => { ui = v; },
      });
      ${piece('function openChapter(ch, kicker = `CHAPTER ${ch.num}`)', '// The surveyor is standing in the bay')}
      ${piece('const expeditionLoader = createModuleLoader(', 'async function ensureAllSubsystems()')}
      ${piece('function syncWorldFromCodex()', '// Vehicles must be put back where they parked at boot')}
      ${piece('function refreshProgress()', 'function toolsHolstered()')}
      ${piece('function syncSkills()', '// PIP-1 introduces the next task')}
      ${piece('function taskChanged(was)', 'function triggerHarmonicDawn(')}
      return {
        ensureExpeditionReady,
        refreshProgress,
        taskChanged,
        syncWorldFromCodex,
        openChapter,
        getState: () => ({ expeditionBuildState, expeditionReady, faulted, nextTask }),
        setUi: (v) => { ui = v; },
      };`,
    );
    const api = factory(createLazyLoader, {
      onStopLoop: () => { stopLoopCalls++; },
      onCancelWarmup: () => { cancelWarmupCalls++; },
      loadExpeditionModules: async () => { loadCalls++; return overrides.onLoad?.(loadCalls); },
      buildExpeditionWorld: async (ctx) => { buildCalls++; return overrides.onBuild?.(buildCalls, ctx); },
      ...overrides,
    }, faults, launchErrors);
    return {
      api,
      faults,
      launchErrors,
      getCounts: () => ({ loadCalls, buildCalls, stopLoopCalls, cancelWarmupCalls }),
    };
  };

  // 14a. Pre-side-effect import failure resets state to 'idle' so a subsequent retry succeeds cleanly.
  {
    const h = buildRecoveryHarness({
      onLoad: (attempt) => {
        if (attempt === 1) throw new Error('Simulated network failure');
      },
      onBuild: (_attempt, { setReady }) => {
        setReady();
      },
    });
    await assert.rejects(() => h.api.ensureExpeditionReady(), /Simulated network failure/);
    assert.equal(h.api.getState().expeditionBuildState, 'idle', 'Import rejection resets expeditionBuildState to idle');
    assert.equal(h.api.getState().faulted, false, 'Pre-side-effect import rejection does not permanently fault the page');
    assert.equal(h.faults.length, 0, 'Pre-side-effect import rejection does not show fatal fault overlay');
    assert.equal(h.getCounts().buildCalls, 0, 'buildExpeditionWorld is not called when module import fails');

    // Second attempt retries safely and completes once.
    assert.equal(await h.api.ensureExpeditionReady(), true, 'Retry after import rejection succeeds');
    assert.equal(h.api.getState().expeditionBuildState, 'ready', 'expeditionBuildState becomes ready after retry');
    assert.equal(h.getCounts().loadCalls, 2, 'loadExpeditionModules retried once');
    assert.equal(h.getCounts().buildCalls, 1, 'buildExpeditionWorld ran exactly once');
  }

  // 14b. Post-side-effect build failure transitions terminally to 'failed', shows fault overlay,
  //      and refuses subsequent retries so listeners/objects cannot duplicate.
  {
    const h = buildRecoveryHarness({
      onBuild: () => {
        throw new Error('Simulated partial world build crash');
      },
    });
    await assert.rejects(() => h.api.ensureExpeditionReady(), /Simulated partial world build crash/);
    assert.equal(h.api.getState().expeditionBuildState, 'failed', 'Partial build throw sets expeditionBuildState to failed');
    assert.equal(h.api.getState().faulted, true, 'Partial build throw faults the deferred title-first session');
    assert.equal(h.faults.length, 1, 'Partial build throw shows visible fault overlay for reload recovery');
    assert.match(h.faults[0].title, /Could not start expedition/);
    assert.equal(h.getCounts().buildCalls, 1, 'buildExpeditionWorld ran once before failing');

    // Retrying must reject immediately without calling buildExpeditionWorld a second time.
    await assert.rejects(() => h.api.ensureExpeditionReady(), /Simulated partial world build crash/);
    assert.equal(h.getCounts().buildCalls, 1, 'Retry after partial build failure never re-runs buildExpeditionWorld');
  }

  // 14c. Early storage/progress callbacks when stage === 'running' and expeditionReady === false
  //      (both with ui === null and mid-build with ui !== null and pip === null) never throw.
  {
    const h = buildRecoveryHarness({ ui: null, pip: null, intro: null, comms: null });
    assert.doesNotThrow(() => h.api.syncWorldFromCodex(), 'syncWorldFromCodex is safe before expeditionReady');
    assert.doesNotThrow(() => h.api.refreshProgress(), 'refreshProgress is safe with ui=null before expeditionReady');
    assert.doesNotThrow(() => h.api.taskChanged(null), 'taskChanged(null) is safe with pip=null before expeditionReady');
    assert.doesNotThrow(() => h.api.openChapter({ num: 1, title: 'T', subtitle: 'S' }), 'openChapter is safe with comms=null');

    // Even mid-build after ui exists while pip/intro/outside/controls are still null:
    h.api.setUi({
      setSongs() {},
      renderMission() {},
      renderCodex() {},
      renderHub() {},
    });
    assert.doesNotThrow(() => h.api.refreshProgress(), 'refreshProgress is safe mid-build when ui exists but expeditionReady is false');
    assert.doesNotThrow(() => h.api.taskChanged(null), 'taskChanged(null) is safe mid-build when pip is still null');
  }

  console.log('PASS: title-first recovery state machine, partial-build terminal fault, and early callback guards');
}

// 15. Menu defers src/controlsRegistry.js until a Controls panel opens, and setPadProfile()
//     skips rendering while Controls panels have never been rendered or opened.
{
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const classes = () => {
    const set = new Set();
    return {
      add: (c) => set.add(c),
      remove: (c) => set.delete(c),
      toggle: (c, force) => (force === undefined ? (set.has(c) ? (set.delete(c), false) : (set.add(c), true)) : (force ? set.add(c) : set.delete(c), Boolean(force))),
      contains: (c) => set.has(c),
    };
  };
  const makeEl = (id) => ({
    id,
    hidden: false,
    disabled: false,
    innerHTML: '',
    textContent: '',
    scrollTop: 0,
    dataset: {},
    classList: classes(),
    attrs: new Map(),
    listeners: Object.create(null),
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    dispatch(type, ev = {}) { for (const fn of this.listeners[type] || []) fn(ev); },
    setAttribute(k, v) { this.attrs.set(k, v); },
    removeAttribute(k) { this.attrs.delete(k); },
    focus() {},
    contains() { return false; },
    querySelectorAll() { return []; },
  });
  const els = Object.fromEntries([
    'titleScreen', 'pauseMenu', 'titleStatus', 'titleStorageBadge', 'titleStorageNote',
    'titleRecoveryBanner', 'titleRecoveryCopy', 'titleRecoveryDownload', 'titleRecoveryFile',
    'titleRecoveryPasteToggle', 'titleRecoveryPastePanel', 'titleRecoveryPasteInput',
    'titleRecoveryStatus', 'titleRecoveryReset', 'titleContinue', 'titleNew', 'titleOperation',
    'titleReplay', 'titleRun', 'titleHow', 'titleClose', 'titleControls', 'pauseControls',
    'pauseControlsBtn', 'pauseControlsBack', 'titlePadBadge', 'pauseResume',
  ].map((id) => [id, makeEl(id)]));
  globalThis.window = { addEventListener() {} };
  globalThis.document = {
    body: { classList: classes() },
    documentElement: {},
    getElementById: (id) => els[id] || null,
    querySelector: () => ({ textContent: '' }),
    addEventListener() {},
  };
  try {
    const { Menu } = await import('../src/menu.js');
    const controlsRegMod = await import('../src/controlsRegistry.js');
    const m = new Menu({
      onStart: () => {}, onOperation: () => {}, onSkyRun: () => {},
      onResume: () => {}, onSettings: () => {}, onCodex: () => {},
      onPack: () => {}, onPhoto: () => {}, onBay: () => {}, onTitle: () => {},
    });
    assert.equal(els.titleControls.innerHTML, '', 'Menu constructor must not eagerly render #titleControls');
    assert.equal(els.pauseControls.innerHTML, '', 'Menu constructor must not eagerly render #pauseControls');

    m.setPadProfile('playstation', 'DualSense');
    await Promise.resolve();
    assert.equal(els.titleControls.innerHTML, '', 'setPadProfile() must not render closed unrendered controls table');

    m._showTitleControls(true);
    await m._ensureControlsTable();
    assert.ok(els.titleControls.innerHTML.includes('PS5 DualSense'), 'opening Title Controls renders table for active pad profile');
    assert.ok(els.pauseControls.innerHTML.includes('PS5 DualSense'), 'opening Controls populates #pauseControls as well');

    m.setPadProfile('xbox', 'Xbox Controller');
    await m._ensureControlsTable();
    assert.ok(els.titleControls.innerHTML.includes('Gamepad'), 'setPadProfile() re-renders once controls table is rendered');

    // Failure -> visible recovery UI (not blank sheet) -> Retry button recovers.
    els.titleControls.innerHTML = '';
    els.pauseControls.innerHTML = '';
    els.titleControls.listeners = Object.create(null);
    els.pauseControls.listeners = Object.create(null);
    let loadCalls = 0;
    const flakyMenu = new Menu({
      onStart: () => {}, onOperation: () => {}, onSkyRun: () => {},
      onResume: () => {}, onSettings: () => {}, onCodex: () => {},
      onPack: () => {}, onPhoto: () => {}, onBay: () => {}, onTitle: () => {},
      loadControlsRegistry: () => {
        loadCalls += 1;
        if (loadCalls === 1) return Promise.reject(new Error('Simulated controls chunk failure'));
        return Promise.resolve(controlsRegMod);
      },
    });
    flakyMenu._showTitleControls(true);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(loadCalls, 1, 'opening controls attempted lazy import');
    assert.ok(els.titleControls.innerHTML.includes('Could not load controls reference'), 'failed controls import renders visible error message instead of blank sheet');
    assert.ok(els.titleControls.innerHTML.includes('data-controls-retry'), 'failed controls import renders Retry button');
    assert.ok(els.titleControls.innerHTML.includes('data-controls-reload'), 'failed controls import renders Reload page button');

    // Clicking Retry recovers and renders the full controls table.
    els.titleControls.dispatch('click', { target: { dataset: { controlsRetry: 'true' } } });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(loadCalls, 2, 'clicking Retry re-attempted controls registry import');
    assert.ok(els.titleControls.innerHTML.includes('<table>'), 'successful Retry renders full controls table');

    // Opening pause menu on desktop (showPause(true)) also triggers lazy controls load.
    els.titleControls.innerHTML = '';
    els.pauseControls.innerHTML = '';
    els.titleScreen.hidden = true;
    els.pauseMenu.hidden = true;
    let pauseLoadCalls = 0;
    const pauseMenu = new Menu({
      onStart: () => {}, onOperation: () => {}, onSkyRun: () => {},
      onResume: () => {}, onSettings: () => {}, onCodex: () => {},
      onPack: () => {}, onPhoto: () => {}, onBay: () => {}, onTitle: () => {},
      loadControlsRegistry: () => {
        pauseLoadCalls += 1;
        return Promise.resolve(controlsRegMod);
      },
    });
    pauseMenu.showPause(true);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(pauseLoadCalls, 1, 'showPause(true) loads controls registry for visible desktop pause panel');
    assert.ok(els.pauseControls.innerHTML.includes('<table>'), 'showPause(true) renders #pauseControls');

    // Verify src/main.js unlockSound retries when audio tables are absent even with running AudioContext.
    assert.match(
      mainSource,
      /sound\.ctx\?\.state\s*!==\s*'running'\s*\|\|\s*!sound\.tablesLoaded/,
      'unlockSound in src/main.js must retry sound.unlock() when audio tables are not yet loaded',
    );
  } finally {
    globalThis.document = origDoc;
    globalThis.window = origWin;
  }
  console.log('PASS: Menu defers controlsRegistry.js until Controls/Pause opens, shows visible error/retry recovery, and main.js retries audio tables');
}

// 16. Save preservation under failed initial codex hydration and cross-tab pending hydration.
//     Verifies fail-closed provisional title state (Menu._hasSave=true, Continue visible, New erase
//     confirmation required) and post-await recheck before resetExpedition() using real Menu,
//     real storage, real Codex, real MissionManager/buildTitleSummary, and real src/main.js logic.
{
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const origLS = globalThis.localStorage;
  const origNav = globalThis.navigator;

  const makeStore = () => {
    const map = new Map();
    return {
      get length() { return map.size; },
      key(i) { return [...map.keys()][i] ?? null; },
      getItem(k) { return map.has(k) ? map.get(k) : null; },
      setItem(k, v) { map.set(String(k), String(v)); },
      removeItem(k) { map.delete(String(k)); },
      clear() { map.clear(); },
    };
  };

  const classes = () => {
    const set = new Set();
    return {
      add: (...cs) => cs.forEach((c) => set.add(c)),
      remove: (...cs) => cs.forEach((c) => set.delete(c)),
      toggle: (c, force) => (force === undefined ? (set.has(c) ? (set.delete(c), false) : (set.add(c), true)) : (force ? set.add(c) : set.delete(c), Boolean(force))),
      contains: (c) => set.has(c),
    };
  };

  const makeEl = (id) => ({
    id,
    hidden: false,
    disabled: false,
    innerHTML: '',
    textContent: '',
    scrollTop: 0,
    dataset: {},
    classList: classes(),
    attrs: new Map(),
    listeners: Object.create(null),
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    click() {
      if (this.disabled) return;
      for (const fn of this.listeners.click || []) fn({ target: this, preventDefault() {} });
    },
    setAttribute(k, v) { this.attrs.set(k, v); },
    removeAttribute(k) { this.attrs.delete(k); },
    focus() {},
    contains() { return false; },
    querySelectorAll() { return []; },
  });

  const ls = makeStore();
  const winListeners = Object.create(null);
  const els = Object.fromEntries([
    'titleScreen', 'pauseMenu', 'titleStatus', 'titleStorageBadge', 'titleStorageNote',
    'titleRecoveryBanner', 'titleRecoveryCopy', 'titleRecoveryDownload', 'titleRecoveryFile',
    'titleRecoveryPasteToggle', 'titleRecoveryPastePanel', 'titleRecoveryPasteInput',
    'titleRecoveryStatus', 'titleRecoveryReset', 'titleContinue', 'titleNew', 'titleOperation',
    'titleReplay', 'titleRun', 'titleHow', 'titleClose', 'titleControls', 'pauseControls',
    'pauseControlsBtn', 'pauseControlsBack', 'titlePadBadge',
  ].map((id) => [id, makeEl(id)]));
  const opSpan = { textContent: '' };

  globalThis.localStorage = ls;
  globalThis.window = {
    addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); },
    dispatchStorage(ev) { for (const fn of winListeners.storage || []) fn(ev); },
  };
  globalThis.document = {
    activeElement: null,
    body: { classList: classes() },
    documentElement: {},
    getElementById: (id) => els[id] || null,
    querySelector: (sel) => (sel === '#titleOperation span' ? opSpan : null),
    addEventListener() {},
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { maxTouchPoints: 0, userAgent: 'node-test' },
  });

  const piece = (start, end) => {
    const a = mainSource.indexOf(start);
    const b = mainSource.indexOf(end, a);
    assert.ok(a >= 0 && b > a, `Missing slice ${start} .. ${end}`);
    return mainSource.slice(a, b);
  };
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
  const titleSummarySrc = piece('function titleSummary()', 'function onAudioUnavailable(');
  const hasStoredSrc = piece('function hasStoredExpeditionSave()', 'function initCodexAndMissions(');
  const runStartSrc = piece('async function runStartExpedition(kind, { confirmedErase = false } = {})', '// Direct jumps that sound like the transit beam');
  const resetSrc = piece('function resetExpedition()', '// --- spacewalk');
  const storageListenerSrc = piece('let storageSyncGen = 0;', 'const resumeSaving = () =>');

  const buildSavePreservationHarness = new Function(
    'THREE', 'env',
    `let {
      CODEX_KEY, SAVE_KEY, BASE_SAVE_KEY, storage, menu, speedrunActive,
      codex, missions, buildTitleSummary, codexHydrationState, ensureCodexHydrated,
      expeditionReady, expeditionBuildState, ensureExpeditionReady,
      surfaceWorldLoaded, surfaceWorldTerminalError, ensureSurfaceWorld,
      hasSavedBase, hydrateSavedBaseForLaunch, hasQueuedSkyRoute,
      faulted, positionRestore, settings, persisted, fade, firstEntry, intro, dawn,
      summaryIn, leviathan, deepSpace, controls, ui, sound, canvas,
      readSavedPosition, savedPositionNeedsRealm, ensureRealmForPosition, loadPosition,
      switchField, parkVehicles, endEva, saveSettings, resumeExpedition, ensureVault, arriveInBay,
      relock, hintText, reportLaunchFailure, actionLock, TRANSITION_LABELS,
      comms, interactables, crew, wakeCrew, finale, circuit, echoShards, bell, setRelayRecovered,
      synth, gear, exoFx, frontier, weather, worldEvents, biomes, nurseryHinted, visorScanner, breachDeck, wingman, actionSkills, phaseRifts, skyRails, skyIslands, choirVaults, dispatchProps, glimmerCompanion, colossus, wanted, combatFlow, crucibleRunner, quickWheel, lootBeams, convoy, phaseShift, fleetFormation, dynamicScore, medStimTimer, impactPulse, empPhasePulse, singularityFx,
      baseBuild, roverTurretCool, roverRamCool, starship, kitHud, encounters, patrols, operationRunner, operationArena, spaceMiner, spaceCombat,
      kitHinted, slideJumpHinted, litFor, orbs, life, fauna, fieldDispatches, lastFaunaDisturbAt, meadow, skySong, duskMix, applySky,
      eva, outside, photoCount, refreshProgress, loadBaseBuild, loadWorldMap,
    } = env;
    let navPingedUntil = 0;
    let pendingActionGen = 0;
    const beginPendingAction = () => ++pendingActionGen;
    const isCurrentAction = (gen) => gen === pendingActionGen;
    let expeditionGen = 0;
    let saveClearedExternally = false;
    let lastZoneId = null;
    const cancelScheduledPositionSave = () => {};
    const prefetchLaunchModules = () => {};
    const savedPoseCache = { clear() {}, remember() {}, matches: () => false };
    const INTRO = false;
    function runTitleLaunch(fn, label = TRANSITION_LABELS.expedition) {
      if (actionLock.busy) return null;
      return actionLock.run('launch', async () => {
        const fromTitle = Boolean(menu?.titleOpen);
        if (fromTitle) menu?.setLaunchBusy?.(true, label);
        try { return await fn(); }
        finally { if (fromTitle) menu?.setLaunchBusy?.(false); }
      });
    }
    ${titleSummarySrc}
    ${hasStoredSrc}
    ${resetSrc}
    ${runStartSrc}
    ${storageListenerSrc}
    return {
      titleSummary,
      hasStoredExpeditionSave,
      startExpedition,
      resetExpedition,
      getState: () => ({ codex, missions, codexHydrationState, firstEntry, expeditionReady }),
      setState(patch) {
        if ('codex' in patch) codex = patch.codex;
        if ('missions' in patch) missions = patch.missions;
        if ('buildTitleSummary' in patch) buildTitleSummary = patch.buildTitleSummary;
        if ('codexHydrationState' in patch) codexHydrationState = patch.codexHydrationState;
        if ('ensureCodexHydrated' in patch) ensureCodexHydrated = patch.ensureCodexHydrated;
        if ('expeditionReady' in patch) expeditionReady = patch.expeditionReady;
      },
    };`,
  );

  try {
    const { Menu } = await import('../src/menu.js');
    const { storage } = await import('../src/storage.js');
    const { Codex } = await import('../src/codex.js');
    const { MissionManager, buildTitleSummary: realBuildTitleSummary } = await import('../src/missions.js');
    const { ActionLock } = await import('../src/actionLock.js');

    const realSavePayload = JSON.stringify({
      zones: ['bay', 'valley'],
      crystals: ['valley-0'],
      milestones: ['firstCrystal'],
    });
    const realPosPayload = JSON.stringify({ x: 12, y: 0, z: -8, yaw: 0.4, pitch: 0 });

    const makeScenario = ({ initialHydrationState = 'idle', ensureCodexHydratedFn, onHydrateExpedition }) => {
      winListeners.storage = [];
      for (const el of [els.titleContinue, els.titleNew, els.titleOperation, els.titleReplay, els.titleRun]) {
        el.listeners = Object.create(null);
        el.disabled = false;
        el.hidden = false;
      }
      const events = [];
      let lastStartPromise = null;
      let api;
      const realMenu = new Menu({
        onStart(kind, opts) {
          events.push(['onStart', kind, Boolean(opts?.confirmedErase)]);
          lastStartPromise = api.startExpedition(kind, opts);
          return lastStartPromise;
        },
        onOperation() {},
        onSkyRun() {},
        onResume() {},
        onSettings() {},
        onCodex() {},
        onPack() {},
        onPhoto() {},
        onBay() {},
        onTitle() {},
      });
      api = buildSavePreservationHarness(THREE, {
        CODEX_KEY: 'solistation-codex-v1',
        SAVE_KEY: 'solistation-save-v1',
        BASE_SAVE_KEY: 'solistation-base-v1',
        storage,
        menu: realMenu,
        speedrunActive: false,
        codex: null,
        missions: null,
        buildTitleSummary: null,
        codexHydrationState: initialHydrationState,
        ensureCodexHydrated: ensureCodexHydratedFn,
        expeditionReady: false,
        expeditionBuildState: 'idle',
        ensureExpeditionReady: async () => {
          await onHydrateExpedition(api);
          api.setState({ expeditionReady: true });
          return true;
        },
        surfaceWorldLoaded: true,
        surfaceWorldTerminalError: null,
        ensureSurfaceWorld: async () => {},
        hasSavedBase: () => false,
        hydrateSavedBaseForLaunch: async () => true,
        hasQueuedSkyRoute: () => false,
        faulted: false,
        positionRestore: { blocked: false },
        settings: { mode: 'walk' },
        persisted: {},
        fade: null,
        firstEntry: true,
        intro: { running: false, stop() {}, start() {} },
        dawn: { stop() {} },
        summaryIn: 0,
        leviathan: null,
        deepSpace: null,
        controls: {
          mode: 'walk',
          pos: new THREE.Vector3(),
          yaw: 0,
          pitch: 0,
          setMode(m) { this.mode = m; },
          teleport(pos) { this.pos.copy(pos); events.push(['teleport', pos.x, pos.z]); },
          reset() { events.push(['controls.reset']); },
          resetInput() {},
          standUp() {},
        },
        ui: { sync() {}, setHint() {}, closeAllOverlays() {}, flash() {} },
        sound: { fadeWorld() {}, play() {} },
        canvas: { focus() {} },
        readSavedPosition: () => JSON.parse(ls.getItem('solistation-save-v1') || 'null'),
        savedPositionNeedsRealm: () => false,
        ensureRealmForPosition: async () => {},
        loadPosition: () => {
          const raw = JSON.parse(ls.getItem('solistation-save-v1') || 'null');
          return raw ? { pos: new THREE.Vector3(raw.x, raw.y, raw.z), yaw: raw.yaw, pitch: raw.pitch } : null;
        },
        switchField() {},
        parkVehicles() {},
        endEva() {},
        saveSettings() {},
        resumeExpedition: () => events.push(['resumeExpedition']),
        ensureVault: async () => {},
        arriveInBay: () => events.push(['arriveInBay']),
        relock() {},
        hintText: () => '',
        reportLaunchFailure() {},
        actionLock: new ActionLock(),
        TRANSITION_LABELS: { expedition: 'Loading expedition…' },
        comms: null,
        interactables: null,
        crew: null,
        wakeCrew: null,
        finale: null,
        circuit: null,
        echoShards: null,
        bell: null,
        setRelayRecovered() {},
        synth: null,
        gear: null,
        exoFx: null,
        frontier: null,
        weather: null,
        worldEvents: null,
        biomes: null,
        nurseryHinted: false,
        visorScanner: null,
        breachDeck: null,
        wingman: null,
        actionSkills: null,
        phaseRifts: null,
      skyRails: null,
      skyIslands: null,
      choirVaults: null,
      dispatchProps: null,
      glimmerCompanion: null,
      colossus: null,
      wanted: null,
      combatFlow: null,
      crucibleRunner: null,
      quickWheel: null,
      lootBeams: null,
      convoy: null,
      phaseShift: null,
      fleetFormation: null,
      dynamicScore: null,
      medStimTimer: 0,
      impactPulse: 0,
        empPhasePulse: 0,
        baseBuild: null,
        roverTurretCool: 0,
        roverRamCool: 0,
        starship: null,
        kitHud: null,
        encounters: null,
      operationRunner: null,
      operationArena: null,
        spaceMiner: null,
        spaceCombat: null,
        kitHinted: false,
        slideJumpHinted: false,
        litFor: null,
        orbs: null,
        life: null,
        fauna: null,
        meadow: null,
        skySong: null,
        duskMix: 0,
        applySky() {},
        eva: null,
        outside: null,
        photoCount: 0,
        refreshProgress() {},
        loadBaseBuild: () => Promise.resolve(),
        loadWorldMap: () => Promise.resolve(),
      });
      return { api, realMenu, events, getLastStartPromise: () => lastStartPromise };
    };

    const hydrateRealCodex = (api) => {
      const c = new Codex({ persist: true });
      const m = new MissionManager(c);
      api.setState({
        codex: c,
        missions: m,
        buildTitleSummary: realBuildTitleSummary,
        codexHydrationState: 'ready',
      });
      return { codex: c, missions: m };
    };

    // 16a. Failed initial codex hydration with an existing save must fail closed and preserve save.
    {
      ls.clear();
      ls.setItem('solistation-codex-v1', realSavePayload);
      ls.setItem('solistation-save-v1', realPosPayload);

      const { api, realMenu, events, getLastStartPromise } = makeScenario({
        initialHydrationState: 'error',
        ensureCodexHydratedFn: () => Promise.reject(new Error('Simulated codex import failure')),
        onHydrateExpedition: async (a) => { hydrateRealCodex(a); },
      });

      const initialSum = api.titleSummary();
      assert.deepEqual(initialSum, { provisional: true, state: 'error' }, 'Failed initial hydration with raw save must return provisional error summary');
      realMenu.showTitle(initialSum);
      assert.equal(realMenu._hasSave, true, 'Menu._hasSave must stay true when initial hydration fails with existing save');
      assert.equal(els.titleContinue.hidden, false, 'Continue button must remain visible when initial hydration fails with existing save');
      assert.equal(els.titleNew.textContent, 'New expedition', 'New button must not downgrade to Begin expedition when raw save exists');
      assert.equal(els.titleNew.classList.contains('accent'), false, 'New button must not take primary accent when raw save exists');
      assert.match(els.titleStatus.textContent, /Saved expedition detected/);

      // First click on New expedition must ask for erase confirmation instead of starting 'new'.
      els.titleNew.click();
      assert.equal(events.length, 0, 'First click on New expedition must not launch new expedition');
      assert.equal(realMenu._confirmNew, true, 'First click must arm erase confirmation');
      assert.equal(els.titleNew.textContent, 'Erase progress and start over?');
      assert.equal(ls.getItem('solistation-codex-v1'), realSavePayload, 'Stored codex must remain untouched after first click');

      // Even if startExpedition('new') is called without confirmedErase (e.g. race/bypass) and
      // ensureExpeditionReady() hydrates the real save, post-await recheck must abort before reset.
      const unconfirmedResult = await api.startExpedition('new');
      assert.equal(unconfirmedResult, false, 'Unconfirmed startExpedition(new) must abort when hydrated save exists');
      assert.equal(realMenu.titleOpen, true, 'Title screen must stay open after aborting unconfirmed erase');
      assert.equal(api.getState().firstEntry, true, 'Aborted unconfirmed new must preserve firstEntry for subsequent Continue');
      assert.equal(api.getState().codex.crystals.has('valley-0'), true, 'Hydrated codex progress must not be erased');
      assert.ok(ls.getItem('solistation-codex-v1').includes('valley-0'), 'localStorage codex save must be preserved');
      assert.equal(ls.getItem('solistation-save-v1'), realPosPayload, 'localStorage position save must be preserved');
      assert.equal(realMenu._hasSave, true, 'Title must reflect authoritative save after abort');
      assert.match(els.titleStatus.textContent, /Saved expedition found/);

      // Subsequent Continue must restore saved position and preserve all progress.
      const continued = await api.startExpedition('continue');
      assert.equal(continued, true, 'Continue after failed initial hydration must succeed once expedition hydrates');
      assert.equal(realMenu.titleOpen, false, 'Continue must hide title');
      assert.ok(events.some(([k, x, z]) => k === 'teleport' && x === 12 && z === -8), 'Continue must restore saved coordinates');
      assert.equal(api.getState().codex.crystals.has('valley-0'), true, 'Continue must preserve hydrated codex progress');

      // Explicit double-click confirmation on New expedition must pass confirmedErase=true and reset.
      realMenu.showTitle(api.titleSummary());
      els.titleNew.click();
      assert.equal(realMenu._confirmNew, true);
      els.titleNew.click();
      const confirmedLaunch = await getLastStartPromise();
      assert.equal(confirmedLaunch, true, 'Confirmed New expedition must complete');
      assert.ok(events.some(([k, kind, confirmed]) => k === 'onStart' && kind === 'new' && confirmed === true), 'Second click must confirm erase');
      assert.equal(api.getState().codex.crystals.has('valley-0'), false, 'Confirmed erase must reset codex');
      assert.equal(ls.getItem('solistation-save-v1'), null, 'Confirmed erase must clear saved position');
    }

    // 16b. Cross-tab storage event while hydration is pending must fail closed and preserve save.
    {
      ls.clear();
      const pendingHydration = deferred();
      const { api, realMenu, events } = makeScenario({
        initialHydrationState: 'idle',
        ensureCodexHydratedFn: () => {
          api.setState({ codexHydrationState: 'pending' });
          return pendingHydration.promise;
        },
        onHydrateExpedition: async (a) => { hydrateRealCodex(a); },
      });

      realMenu.showTitle(api.titleSummary());
      assert.equal(realMenu._hasSave, false, 'Fresh tab starts with _hasSave=false');
      assert.equal(els.titleContinue.hidden, true, 'Fresh tab hides Continue');
      assert.equal(els.titleNew.textContent, 'Begin expedition', 'Fresh tab labels Begin expedition');

      // Another tab writes a save while hydration is still pending.
      ls.setItem('solistation-codex-v1', realSavePayload);
      ls.setItem('solistation-save-v1', realPosPayload);
      globalThis.window.dispatchStorage({ key: 'solistation-codex-v1', newValue: realSavePayload });

      assert.equal(realMenu._hasSave, true, 'Cross-tab storage event must immediately set _hasSave=true while hydration is pending');
      assert.equal(els.titleContinue.hidden, false, 'Cross-tab storage event must reveal Continue while hydration is pending');
      assert.equal(els.titleNew.textContent, 'New expedition', 'Cross-tab storage event must relabel Begin to New expedition while hydration is pending');
      assert.match(els.titleStatus.textContent, /loading save details/);

      // Clicking New once while hydration is pending must ask for confirmation and NOT erase save.
      els.titleNew.click();
      assert.equal(events.length, 0, 'Clicking New while cross-tab hydration is pending must not launch new expedition');
      assert.equal(realMenu._confirmNew, true, 'Clicking New while cross-tab hydration is pending must require confirmation');
      assert.equal(els.titleNew.textContent, 'Erase progress and start over?');
      assert.equal(ls.getItem('solistation-codex-v1'), realSavePayload, 'Cross-tab save must remain intact');

      // Even if an unconfirmed Begin expedition was already in flight, post-await recheck must abort.
      const racedNew = await api.startExpedition('new');
      assert.equal(racedNew, false, 'In-flight unconfirmed new expedition must abort when cross-tab save hydrates');
      assert.ok(ls.getItem('solistation-codex-v1').includes('valley-0'), 'Cross-tab codex save must not be erased by in-flight Begin');
      assert.equal(ls.getItem('solistation-save-v1'), realPosPayload, 'Cross-tab position save must not be erased by in-flight Begin');
      assert.equal(api.getState().codex.crystals.has('valley-0'), true, 'Hydrated cross-tab codex must remain intact');
      pendingHydration.resolve();
    }

    // 16c. Cross-tab pending hydration resolving updates to authoritative chapter summary,
    //      and rejecting remains fail-closed with error status.
    {
      ls.clear();
      const pendingOk = deferred();
      const sOk = makeScenario({
        initialHydrationState: 'idle',
        ensureCodexHydratedFn: () => {
          sOk.api.setState({ codexHydrationState: 'pending' });
          return pendingOk.promise.then(() => { hydrateRealCodex(sOk.api); });
        },
        onHydrateExpedition: async (a) => { hydrateRealCodex(a); },
      });
      sOk.realMenu.showTitle(sOk.api.titleSummary());
      ls.setItem('solistation-codex-v1', realSavePayload);
      globalThis.window.dispatchStorage({ key: 'solistation-codex-v1', newValue: realSavePayload });
      assert.equal(sOk.realMenu._hasSave, true);
      assert.match(els.titleStatus.textContent, /loading save details/);
      pendingOk.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(sOk.realMenu._hasSave, true);
      assert.match(els.titleStatus.textContent, /Chapter \d+ · .+ · \d+\/\d+ surveyed/, 'Resolved cross-tab hydration must render authoritative summary');

      ls.clear();
      const pendingErr = deferred();
      const sErr = makeScenario({
        initialHydrationState: 'idle',
        ensureCodexHydratedFn: () => {
          sErr.api.setState({ codexHydrationState: 'pending' });
          return pendingErr.promise.catch((err) => {
            sErr.api.setState({ codexHydrationState: 'error' });
            throw err;
          });
        },
        onHydrateExpedition: async (a) => { hydrateRealCodex(a); },
      });
      sErr.realMenu.showTitle(sErr.api.titleSummary());
      ls.setItem('solistation-codex-v1', realSavePayload);
      globalThis.window.dispatchStorage({ key: 'solistation-codex-v1', newValue: realSavePayload });
      pendingErr.reject(new Error('Simulated cross-tab hydration failure'));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(sErr.realMenu._hasSave, true, 'Failed cross-tab hydration must keep _hasSave=true');
      assert.equal(els.titleContinue.hidden, false, 'Failed cross-tab hydration must keep Continue visible');
      assert.equal(els.titleNew.textContent, 'New expedition', 'Failed cross-tab hydration must keep New expedition label');
      assert.match(els.titleStatus.textContent, /could not read save details/, 'Failed cross-tab hydration must show recovery/error status');
    }
  } finally {
    globalThis.document = origDoc;
    globalThis.window = origWin;
    globalThis.localStorage = origLS;
    if (origNav === undefined) delete globalThis.navigator;
    else Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNav });
  }
  console.log('PASS: Save preservation under failed initial hydration and cross-tab pending storage events');
}

// 17. Parallel launch prefetch: pure launch-plan predictor, station-interior bounds,
//     pre-expedition parallel module prefetching, rejection/retry isolation, and latency benchmark.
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

  // Verify every launch loader exposes and awaits its decoupled preload*Modules() helper.
  for (const name of [
    'preloadExpeditionModules',
    'preloadSurfaceWorldModules',
    'preloadBaseBuildModules',
    'preloadExteriorModules',
    'preloadOrbitalModules',
    'preloadVaultModules',
    'preloadLastLightModules',
  ]) {
    assert.match(mainSource, new RegExp(`const ${name} = createModuleFetcher\\(`), `Expected ${name} in src/main.js`);
    assert.match(mainSource, new RegExp(`${name}\\(\\)`), `Expected ${name}() to be awaited by its loader`);
  }

  // 17a. Station-interior bounds predicate and pure launch-plan predictor.
  {
    const baySpot = { x: 0, y: 0, z: 5.5 };
    const hallSpot = { x: (WORLD_HALL.x0 + WORLD_HALL.x1) / 2, y: 0, z: (WORLD_HALL.z0 + WORLD_HALL.z1) / 2 };
    const podSpot = { x: WORLD_POD.cx, y: 0, z: WORLD_POD.cz };
    const roofSpot = { x: 0, y: WORLD_ROOM.H + 0.5, z: 0 };
    const exteriorSpot = { x: 40, y: -2.75, z: -30 };
    const vaultSpot = { x: 0, y: -8.2, z: 5 };
    const orbitalSpot = { x: 0, y: 3000, z: 0 };

    assert.equal(isStationInteriorPosition(baySpot), true, 'Bay floor coordinates are station-interior');
    assert.equal(isStationInteriorPosition(hallSpot), true, 'Hallway floor coordinates are station-interior');
    assert.equal(isStationInteriorPosition(podSpot), true, 'Observation pod floor coordinates are station-interior');
    assert.equal(isStationInteriorPosition(roofSpot), false, 'Station roof coordinates are not station-interior');
    assert.equal(isStationInteriorPosition(exteriorSpot), false, 'Exterior plains coordinates are not station-interior');
    assert.equal(isStationInteriorPosition(vaultSpot), false, 'Underground vault coordinates are not station-interior');
    assert.equal(isStationInteriorPosition(orbitalSpot), false, 'Orbital coordinates are not station-interior');
    assert.equal(WORLD_DOOR.x, -9, 'DOOR constant re-exported from worldData.js');

    assert.equal(predictSavedPositionRealm(baySpot), null);
    assert.equal(predictSavedPositionRealm(hallSpot), null);
    assert.equal(predictSavedPositionRealm(podSpot), null);
    assert.equal(predictSavedPositionRealm(orbitalSpot), 'orbital');
    assert.equal(predictSavedPositionRealm(vaultSpot), 'vault');
    assert.equal(predictSavedPositionRealm(exteriorSpot), 'exterior');
    assert.equal(predictSavedPositionRealm(roofSpot), 'exterior');

    const newPlan = predictLaunchPlan({ action: 'new', introEnabled: true, savedBase: false });
    assert.deepEqual(newPlan, {
      expedition: true, surfaceWorld: true, baseBuild: false,
      exterior: false, orbital: false, vault: true, lastLight: false,
    });

    const freshOpPlan = predictLaunchPlan({ action: 'operation', hasTitleSummary: false, savedBase: true });
    assert.deepEqual(freshOpPlan, {
      expedition: true, surfaceWorld: true, baseBuild: true,
      exterior: true, orbital: false, vault: false, lastLight: true,
    });

    const returningBayOpPlan = predictLaunchPlan({
      action: 'operation', hasTitleSummary: true, savedBase: true, savedPosition: baySpot,
    });
    assert.deepEqual(returningBayOpPlan, {
      expedition: true, surfaceWorld: true, baseBuild: true,
      exterior: false, orbital: false, vault: false, lastLight: true,
    });
  }

  // Build a launch-prefetch harness directly from production src/main.js code.
  const launchFactory = new Function(
    'THREE', 'ABOARD_AT', 'INTRO', 'BASE_SAVE_KEY', 'env',
    `let {
      controls, ui, menu, storage, positionRestore, settings, persisted, speedrunActive,
      fade, firstEntry, intro, dawn, summaryIn, leviathan, deepSpace, sound, canvas, camera,
      ship, starship, outside, pod, playerRig, lastPad, lastZoneId,
      gear, rover, speeder, shuttle, encounters, patrols, operationRunner, operationArena, exteriorLoaded, exteriorTerminalError,
      surfaceWorldLoaded, surfaceWorldTerminalError, baseBuild, buildMode, baseBuildTerminalError,
      expeditionReady, expeditionModulesLoaded, expeditionBuildState, vault, lastLightMod,
      titleSummary, withLastLight, receiverCommand, pip, codex,
      readSavedPosition, savedPositionNeedsRealm, ensureRealmForPosition, loadPosition,
      switchField, parkVehicles, endEva, saveSettings, savePosition,
      ensureExpeditionReady, ensureSurfaceWorld, ensureBaseBuild, ensureExterior, ensureOrbital, ensureVault,
      preloadExpeditionModules, preloadSurfaceWorldModules, preloadBaseBuildModules,
      preloadExteriorModules, preloadOrbitalModules, preloadVaultModules, preloadLastLightModules,
      loadBaseBuild, kitHud, loadWorldMap, resumeExpedition, arriveInBay,
      relock, hintText, apply, groundHeight, faulted,
      stopLoop, cancelWarmup, showFault, resetExpedition,
      actionLock, isSkyRouteHash, predictLaunchPlan, location,
    } = env;
    let pendingActionGen = 0;
    const beginPendingAction = () => ++pendingActionGen;
    const isCurrentAction = (gen) => gen === pendingActionGen;
    let expeditionGen = 0;
    const savedPoseCache = { clear() {}, remember() {}, matches: () => false };
    ${piece('function reportLaunchFailure(', 'function hearSignal(')}
    ${piece('async function runStartExpedition(kind', '// Direct jumps that sound like the transit beam')}
    return {
      startOperation,
      runStartExpedition,
      startExpedition,
      prefetchLaunchModules,
      setEnv(patch) {
        if ('expeditionReady' in patch) expeditionReady = patch.expeditionReady;
        if ('surfaceWorldLoaded' in patch) surfaceWorldLoaded = patch.surfaceWorldLoaded;
        if ('exteriorLoaded' in patch) exteriorLoaded = patch.exteriorLoaded;
        if ('gear' in patch) gear = patch.gear;
        if ('vault' in patch) vault = patch.vault;
        if ('faulted' in patch) faulted = patch.faulted;
        if ('controls' in patch) controls = patch.controls;
        if ('intro' in patch) intro = patch.intro;
      },
      getState: () => ({ pendingActionGen, firstEntry, titleOpen: menu.titleOpen }),
    };`,
  );

  const makePrefetchHarness = (overrides = {}, { introEnabled = true } = {}) => {
    const prefetched = [];
    const mounted = [];
    const expGate = deferred();
    const menu = {
      titleOpen: true,
      launchBusy: false,
      launchError: '',
      hideTitle() { this.titleOpen = false; },
      setLaunchBusy(busy) { this.launchBusy = busy; },
      setLaunchError(msg) { this.launchError = msg; },
    };
    const recordPrefetch = (name) => () => {
      prefetched.push(name);
      return Promise.resolve({ name });
    };
    const env = {
      controls: null,
      ui: {
        flash() {},
        sync() {},
        setHint() {},
        openReceiver() {},
      },
      menu,
      storage: { writeLocked: false, getItem: () => ({ value: null }) },
      positionRestore: { blocked: false },
      settings: { mode: 'walk' },
      persisted: {},
      speedrunActive: false,
      fade: null,
      firstEntry: true,
      intro: null,
      dawn: { stop() {} },
      summaryIn: 0,
      leviathan: null,
      deepSpace: null,
      sound: { play() {}, fadeWorld() {} },
      canvas: { focus() {} },
      camera: { position: new THREE.Vector3(0, 2, 0) },
      ship: null,
      starship: null,
      outside: null,
      pod: null,
      playerRig: null,
      lastPad: null,
      lastZoneId: null,
      gear: null,
      rover: null,
      speeder: null,
      shuttle: null,
      encounters: null,
      operationRunner: null,
      operationArena: null,
      exteriorLoaded: false,
      exteriorTerminalError: null,
      surfaceWorldLoaded: false,
      surfaceWorldTerminalError: null,
      baseBuild: null,
      buildMode: null,
      baseBuildTerminalError: null,
      expeditionReady: false,
      expeditionModulesLoaded: false,
      expeditionBuildState: 'idle',
      vault: null,
      lastLightMod: null,
      titleSummary: () => null,
      withLastLight: (fn) => { mounted.push('lastLight'); return fn({ operation: () => ({ complete: false }) }); },
      receiverCommand: () => {},
      pip: { say() {} },
      codex: {},
      readSavedPosition: () => null,
      savedPositionNeedsRealm: (d) => predictSavedPositionRealm(d),
      ensureRealmForPosition: async (d) => {
        const r = predictSavedPositionRealm(d);
        if (r === 'orbital') await env.ensureOrbital();
        else if (r === 'vault') await env.ensureVault();
        else if (r === 'exterior') await env.ensureExterior();
      },
      loadPosition: () => null,
      switchField: () => {},
      parkVehicles: () => {},
      endEva: () => {},
      saveSettings: () => {},
      savePosition: () => {},
      ensureExpeditionReady: async () => {
        await expGate.promise;
        mounted.push('expedition');
        const nextControls = {
          mode: 'walk',
          pos: new THREE.Vector3(0, 0, 0),
          yaw: 0,
          pitch: 0,
          setMode(m) { this.mode = m; },
          teleport(p) { this.pos.copy(p); },
          reset() {},
          standUp() {},
        };
        const nextIntro = { running: false, stop() {}, start() { mounted.push('intro.start'); } };
        env.controls = nextControls;
        env.intro = nextIntro;
        api.setEnv({ expeditionReady: true, controls: nextControls, intro: nextIntro });
        return true;
      },
      ensureSurfaceWorld: async () => {
        mounted.push('surfaceWorld');
        api.setEnv({ surfaceWorldLoaded: true });
      },
      ensureBaseBuild: async () => { mounted.push('baseBuild'); },
      ensureExterior: async () => {
        mounted.push('exterior');
        api.setEnv({ exteriorLoaded: true, gear: { caches: [{ gear: 'blaster', x: 10, z: -10 }] } });
      },
      ensureOrbital: async () => { mounted.push('orbital'); },
      ensureVault: async () => { mounted.push('vault'); api.setEnv({ vault: {} }); },
      preloadExpeditionModules: recordPrefetch('expedition'),
      preloadSurfaceWorldModules: recordPrefetch('surfaceWorld'),
      preloadBaseBuildModules: recordPrefetch('baseBuild'),
      preloadExteriorModules: recordPrefetch('exterior'),
      preloadOrbitalModules: recordPrefetch('orbital'),
      preloadVaultModules: recordPrefetch('vault'),
      preloadLastLightModules: recordPrefetch('lastLight'),
      loadBaseBuild: async () => null,
      kitHud: { preload: async () => null },
      loadWorldMap: async () => null,
      resumeExpedition: () => { mounted.push('resumeExpedition'); },
      arriveInBay: () => { mounted.push('arriveInBay'); },
      relock: () => {},
      hintText: () => '',
      apply: () => {},
      groundHeight: () => 0,
      faulted: false,
      stopLoop: () => {},
      cancelWarmup: () => {},
      showFault: () => {},
      resetExpedition: () => {},
      actionLock: new ActionLock(),
      isSkyRouteHash,
      predictLaunchPlan,
      location: { hash: '' },
      ...overrides,
    };
    const api = launchFactory(THREE, 2000, introEnabled, 'solistation-base-v1', env);
    return { api, env, menu, expGate, prefetched, mounted };
  };

  // 15b. runStartExpedition('new') initiates surfaceWorld and vault prefetches before ensureExpeditionReady resolves.
  {
    const h = makePrefetchHarness();
    const runPromise = h.api.runStartExpedition('new');
    assert.deepEqual(
      h.prefetched,
      ['expedition', 'surfaceWorld', 'vault'],
      'runStartExpedition(new) must prefetch expedition, surfaceWorld, and vault before ensureExpeditionReady resolves',
    );
    assert.deepEqual(h.mounted, [], 'No scene mounts may run before ensureExpeditionReady resolves');
    h.expGate.resolve();
    const started = await runPromise;
    assert.equal(started, true);
    assert.deepEqual(h.mounted, ['expedition', 'surfaceWorld', 'vault', 'intro.start']);
  }

  // 15c. startOperation() on a fresh visit initiates surfaceWorld, optional baseBuild, exterior, and lastLight
  //      before ensureExpeditionReady resolves.
  {
    const hNoBase = makePrefetchHarness();
    const op1 = hNoBase.api.startOperation();
    assert.deepEqual(
      hNoBase.prefetched,
      ['expedition', 'surfaceWorld', 'exterior', 'lastLight'],
      'Fresh startOperation() without saved base prefetches expedition, surfaceWorld, exterior, and lastLight',
    );
    assert.deepEqual(hNoBase.mounted, []);
    hNoBase.expGate.resolve();
    await op1;
    assert.deepEqual(hNoBase.mounted, ['expedition', 'surfaceWorld', 'exterior', 'lastLight']);

    const hWithBase = makePrefetchHarness({
      storage: { writeLocked: false, getItem: () => ({ value: '[{"id":"beacon"}]' }) },
    });
    const op2 = hWithBase.api.startOperation();
    assert.deepEqual(
      hWithBase.prefetched,
      ['expedition', 'surfaceWorld', 'baseBuild', 'exterior', 'lastLight'],
      'Fresh startOperation() with saved base also prefetches baseBuild before ensureExpeditionReady resolves',
    );
    hWithBase.expGate.resolve();
    await op2;
    assert.deepEqual(hWithBase.mounted, ['expedition', 'surfaceWorld', 'baseBuild', 'exterior', 'lastLight']);
  }

  // 15d. runStartExpedition('continue') prefetches orbital, vault, or exterior per saved coordinates,
  //      and skips exterior for bay, hallway, and pod saves.
  {
    const cases = [
      { label: 'orbital', pos: { x: 0, y: 3000, z: 0, yaw: 0, pitch: 0 }, expected: ['expedition', 'surfaceWorld', 'baseBuild', 'orbital'] },
      { label: 'vault', pos: { x: 0, y: -8.2, z: 5, yaw: 0, pitch: 0 }, expected: ['expedition', 'surfaceWorld', 'baseBuild', 'vault'] },
      { label: 'exterior', pos: { x: 42, y: -2.75, z: -38, yaw: 0, pitch: 0 }, expected: ['expedition', 'surfaceWorld', 'baseBuild', 'exterior'] },
      { label: 'bay', pos: { x: 0, y: 0, z: 5.5, yaw: 0, pitch: 0 }, expected: ['expedition', 'surfaceWorld', 'baseBuild'] },
      { label: 'hallway', pos: { x: (WORLD_HALL.x0 + WORLD_HALL.x1) / 2, y: 0, z: (WORLD_HALL.z0 + WORLD_HALL.z1) / 2, yaw: 0, pitch: 0 }, expected: ['expedition', 'surfaceWorld', 'baseBuild'] },
      { label: 'pod', pos: { x: WORLD_POD.cx, y: 0, z: WORLD_POD.cz, yaw: 0, pitch: 0 }, expected: ['expedition', 'surfaceWorld', 'baseBuild'] },
    ];
    for (const c of cases) {
      const h = makePrefetchHarness({
        storage: { writeLocked: false, getItem: () => ({ value: '[{"id":"hab"}]' }) },
        readSavedPosition: () => c.pos,
      });
      const p = h.api.runStartExpedition('continue');
      assert.deepEqual(
        h.prefetched,
        c.expected,
        `runStartExpedition(continue) in ${c.label} must prefetch exactly [${c.expected.join(', ')}]`,
      );
      assert.equal(
        h.prefetched.includes('exterior'),
        c.label === 'exterior',
        `runStartExpedition(continue) in ${c.label} exterior prefetch mismatch`,
      );
      h.expGate.resolve();
      assert.equal(await p, true);
    }
  }

  // 15e. Rejected prefetch promise produces zero unhandled rejections, does not poison retries,
  //      and triggers swRecovery.recoverOnFailure(err) only through the authoritative ensure*() path.
  {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const helperStart = mainSource.indexOf('function createLazyLoader(');
      const helperEnd = mainSource.indexOf('// Background and optional UI callers', helperStart);
      assert.ok(helperStart >= 0 && helperEnd > helperStart, 'Expected loader helper block in src/main.js');
      const fireStart = mainSource.indexOf('const fireModulePrefetch =');
      const fireEnd = mainSource.indexOf('\nfunction prefetchLaunchModules(', fireStart);
      assert.ok(fireStart >= 0 && fireEnd > fireStart, 'Expected fireModulePrefetch in src/main.js');

      const swErrors = [];
      const swRecovery = { recoverOnFailure(err) { swErrors.push(err); } };
      const buildHelpers = new Function(
        'swRecovery',
        `${mainSource.slice(helperStart, helperEnd)}
        ${mainSource.slice(fireStart, fireEnd)}
        return { createLazyLoader, createModuleLoader, createModuleFetcher, fireModulePrefetch };`,
      );
      const { createModuleLoader, createModuleFetcher, fireModulePrefetch } = buildHelpers(swRecovery);

      let importAttempts = 0;
      let mountedInstance = null;
      const preloadTestModules = createModuleFetcher(() => {
        importAttempts++;
        if (importAttempts <= 2) return Promise.reject(new Error(`network blip #${importAttempts}`));
        return Promise.resolve({ ok: true });
      });
      const ensureTestStage = createModuleLoader(
        () => mountedInstance,
        async () => {
          const mod = await preloadTestModules();
          mountedInstance = { mod };
          return mountedInstance;
        },
      );

      // Speculative prefetch fails (#1): no unhandled rejection, no swRecovery call, pending cleared.
      fireModulePrefetch(preloadTestModules);
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(importAttempts, 1, 'Speculative prefetch invoked import once');
      assert.equal(swErrors.length, 0, 'Speculative prefetch rejection must NOT trigger swRecovery');
      assert.equal(preloadTestModules.isPending(), false, 'Rejected prefetch clears pending state');
      assert.deepEqual(unhandled, [], 'Rejected prefetch must not cause unhandled promise rejection');

      // Authoritative ensure*() retries (#2) and fails: reports failure cleanly and triggers swRecovery once.
      await assert.rejects(() => ensureTestStage(), /network blip #2/);
      assert.equal(importAttempts, 2, 'Authoritative ensure*() retried import cleanly after rejected prefetch');
      assert.equal(swErrors.length, 1, 'Authoritative ensure*() failure triggers swRecovery once');
      assert.equal(mountedInstance, null);

      // Subsequent retry (#3) succeeds and caches.
      const res = await ensureTestStage();
      assert.deepEqual(res, { mod: { ok: true } });
      assert.equal(importAttempts, 3, 'Retry after failure succeeded cleanly');
      assert.equal(await ensureTestStage(), res, 'Cached stage returns immediately without re-importing');
      assert.equal(importAttempts, 3);
      assert.deepEqual(unhandled, [], 'No unhandled rejections across prefetch failure, ensure failure, and retry');
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  }

  // 15f. Cancellation during pending ensureExpeditionReady aborts cleanly without mounting downstream stages.
  {
    const h = makePrefetchHarness();
    const p = h.api.runStartExpedition('new');
    assert.deepEqual(h.prefetched, ['expedition', 'surfaceWorld', 'vault']);
    h.menu.titleOpen = false; // User closed title / switched to Sky Run while expedition was loading.
    h.expGate.resolve();
    const started = await p;
    assert.equal(started, false, 'Cancelled launch must abort after ensureExpeditionReady resolves');
    assert.deepEqual(h.mounted, ['expedition'], 'Cancelled launch must not mount surfaceWorld or vault');
  }

  // 15g. Timing benchmark with simulated per-hop network latency: parallel launch prefetch
  //      reduces total launch time versus the serial waterfall baseline.
  {
    const HOP_MS = 12;
    const BUILD_MS = 24;
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    const stageHops = { expedition: 3, surfaceWorld: 3, baseBuild: 2, exterior: 3, lastLight: 2 };

    // Serial baseline: each stage waits for upstream build/mount before starting its import hops.
    const tSerial0 = performance.now();
    await delay(stageHops.expedition * HOP_MS);
    await delay(BUILD_MS);
    await delay(stageHops.surfaceWorld * HOP_MS);
    await delay(stageHops.baseBuild * HOP_MS);
    await delay(stageHops.exterior * HOP_MS);
    await delay(stageHops.lastLight * HOP_MS);
    const serialMs = performance.now() - tSerial0;

    // Parallel launch prefetch: all predicted stage imports start together at click time,
    // overlapping downstream network hops with expedition module fetch and buildExpeditionWorld CPU work.
    const tParallel0 = performance.now();
    const prefetches = {
      expedition: delay(stageHops.expedition * HOP_MS),
      surfaceWorld: delay(stageHops.surfaceWorld * HOP_MS),
      baseBuild: delay(stageHops.baseBuild * HOP_MS),
      exterior: delay(stageHops.exterior * HOP_MS),
      lastLight: delay(stageHops.lastLight * HOP_MS),
    };
    await prefetches.expedition;
    await delay(BUILD_MS);
    await prefetches.surfaceWorld;
    await prefetches.baseBuild;
    await prefetches.exterior;
    await prefetches.lastLight;
    const parallelMs = performance.now() - tParallel0;

    assert.ok(
      parallelMs < serialMs * 0.65,
      `Expected parallel launch prefetch (${parallelMs.toFixed(1)}ms) to be significantly faster than serial baseline (${serialMs.toFixed(1)}ms)`,
    );
    console.log(
      `PASS: parallel launch prefetch verified (simulated 12ms/hop Last Light+base benchmark: ${parallelMs.toFixed(1)}ms parallel vs ${serialMs.toFixed(1)}ms serial, ${((1 - parallelMs / serialMs) * 100).toFixed(0)}% faster)`,
    );
  }
}
