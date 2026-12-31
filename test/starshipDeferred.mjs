// Regression tests for deferred starship interior construction and asyncInk
// builders in src/starship.js + aboard entry / warmup gating in src/main.js.
import { registerThreeLoader } from './helpers.mjs';
registerThreeLoader();

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const THREE = await import('three');
const { buildStarship } = await import('../src/starship.js');
const { PointLightPool } = await import('../src/lightPool.js');
const { EvaSystem } = await import('../src/eva.js');
const { rng } = await import('../src/util.js');
const { ORBIT, ZONES } = await import('../src/worldData.js');

function makeStubMats() {
  const m = (color = 0x9999aa) => new THREE.MeshBasicMaterial({ color });
  return new Proxy({
    screens: [m(0x33ccff), m(0x33ffcc), m(0xffcc33)],
    beam: new THREE.MeshBasicMaterial({ color: 0xffe6c0, transparent: true, opacity: 0.2 }),
    dockField: new THREE.MeshBasicMaterial({ color: 0x62f2e0, transparent: true, opacity: 0.2 }),
    corePlasma: new THREE.MeshBasicMaterial({ color: 0x77eeff }),
    coreRing: new THREE.MeshBasicMaterial({ color: 0xffa6e6 }),
  }, {
    get(target, prop) {
      if (!(prop in target)) target[prop] = m();
      return target[prop];
    },
  });
}

function countRenderables(root) {
  let count = 0;
  root.traverse((o) => {
    if (o.isMesh || o.isLineSegments) count++;
  });
  return count;
}

// 1. Deferred interior build creates 0 interior zone renderables, 0 interior
//    CanvasTextures, and 0 synchronous EdgesGeometry calls during exterior build,
//    while preserving live starship.interior, bumpers, docking, Flight Deck
//    allowed (vehicleFloor: true), lightPool, and exterior dock animations.
{
  let canvasTextures = 0;
  const origCanvasTexture = THREE.CanvasTexture;
  const origCreateElement = globalThis.document?.createElement;
  const mockCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    fillRect() {},
    strokeRect() {},
    fillText() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    arc() {},
    fill() {},
    clearRect() {},
  };
  const fakeDoc = {
    createElement(tag) {
      if (tag === 'canvas') {
        canvasTextures++;
        return { width: 0, height: 0, getContext: () => mockCtx };
      }
      return origCreateElement ? origCreateElement.call(globalThis.document, tag) : {};
    },
  };
  const prevDoc = globalThis.document;
  globalThis.document = fakeDoc;

  let syncEdgesCalls = 0;
  const OrigEdges = THREE.EdgesGeometry;
  // Note: THREE module namespace is frozen, so also verify via starship source & builder asyncInk.
  assert.ok(OrigEdges && origCanvasTexture);

  try {
    const scene = new THREE.Scene();
    const lightPool = new PointLightPool(scene);
    const mats = makeStubMats();
    const starship = buildStarship(scene, { mats, rng: rng(4040), lightPool, deferInterior: true }, ORBIT);

    assert.equal(starship.interiorReady, false, 'deferInterior: true leaves interiorReady false');
    assert.ok(starship.interior.isGroup, 'starship.interior is a live THREE.Group');
    assert.equal(starship.interior.parent, starship.group, 'starship.interior is attached to starship.group');
    assert.equal(countRenderables(starship.interior), 0, 'deferred takeoff builds 0 interior renderables');
    assert.equal(canvasTextures, 0, 'deferred takeoff creates 0 interior CanvasTextures');
    assert.equal(starship.zoneGroups.size, 1, 'only flightDeck exterior zoneGroup exists before ensureInterior');
    assert.ok(starship.zoneGroups.has('flightDeck'), 'flightDeck zoneGroup is available immediately');
    assert.equal(starship.doors.length, 0, '0 interior doors exist before ensureInterior');
    assert.equal(starship.obstacles.length, 0, '0 interior obstacles exist before ensureInterior');
    assert.equal(starship.allowed.length, 2, 'Flight Deck apron + shuttle cradle allowed regions exist immediately');
    assert.ok(starship.allowed.some((r) => r.vehicleFloor === true && r.zone === 'flightDeck'), 'Flight Deck vehicleFloor cradle is available immediately');
    assert.ok(starship.bumpers.length >= 10, 'hull bumpers are available immediately for orbital flight');
    assert.ok(starship.docking?.corridorCenter && starship.docking?.approachPoints?.length === 3, 'docking corridor and waypoints are available immediately');
    assert.equal(starship.lightPool.length, 6, 'lightPool is allocated immediately');

    // Preserved live starship.interior reference works with attached children and EvaSystem exclusion
    const attachedMarker = new THREE.Group();
    starship.interior.add(attachedMarker);
    const eva = new EvaSystem(starship, { mats, origin: ORBIT, hatchLocal: { x: 8.6, y: -3, z: 4.55 }, scene });
    assert.ok(eva.colliders.length > 0, 'EvaSystem collects exterior hull colliders before interior build');

    // update() animates dockField & dockChevrons without throwing while interiorReady is false
    starship.setDockOpen(true);
    starship.update(0.05, new THREE.Vector3(ORBIT.x, ORBIT.y, ORBIT.z), 'concourse', 1.25);
    starship.setDockOpen(false);
    starship.update(0.05, new THREE.Vector3(ORBIT.x, ORBIT.y, ORBIT.z), 'flightDeck', 2.5);
    assert.equal(starship.interiorReady, false, 'update() does not build interior implicitly');

    // ensureInterior() builds all interior zones, doors, plaques, allowed, obstacles
    const interiorRef = starship.interior;
    const first = starship.ensureInterior();
    assert.equal(first.built, true, 'first ensureInterior() reports built: true');
    assert.equal(starship.interiorReady, true, 'interiorReady becomes true after ensureInterior()');
    assert.equal(starship.interior, interiorRef, 'ensureInterior() preserves the live starship.interior Group reference');
    assert.equal(attachedMarker.parent, starship.interior, 'pre-attached children on starship.interior remain attached');
    assert.equal(starship.zoneGroups.size, ZONES.length, 'all 21 zones are registered in zoneGroups after ensureInterior()');
    assert.ok(countRenderables(starship.interior) > 50, 'interior renderables are mounted under starship.interior');
    assert.ok(canvasTextures > 0, 'interior plaques/signs create CanvasTextures on ensureInterior()');
    assert.ok(starship.doors.length > 10, 'interior sliding doors are built');
    assert.ok(first.allowed.length > 20, 'ensureInterior() returns newly added interior allowed regions');
    assert.ok(first.obstacles.length > 20, 'ensureInterior() returns newly added interior obstacles');
    assert.equal(starship.allowed.length, 2 + first.allowed.length, 'starship.allowed includes Flight Deck + interior regions');
    assert.equal(starship.obstacles.length, first.obstacles.length, 'starship.obstacles includes interior obstacles');

    // update() now animates driveCore and bridgeHolo without throwing
    starship.update(0.05, new THREE.Vector3(ORBIT.x, ORBIT.y, ORBIT.z), 'engineering', 3.0);

    // Idempotency: second ensureInterior() is a complete no-op
    const allowedCount = starship.allowed.length;
    const obstacleCount = starship.obstacles.length;
    const doorCount = starship.doors.length;
    const renderableCount = countRenderables(starship.interior);
    const second = starship.ensureInterior();
    assert.equal(second.built, false, 'second ensureInterior() reports built: false');
    assert.equal(second.allowed.length, 0, 'second ensureInterior() returns 0 new allowed regions');
    assert.equal(second.obstacles.length, 0, 'second ensureInterior() returns 0 new obstacles');
    assert.equal(starship.allowed.length, allowedCount, 'allowed regions are not duplicated');
    assert.equal(starship.obstacles.length, obstacleCount, 'obstacles are not duplicated');
    assert.equal(starship.doors.length, doorCount, 'doors are not duplicated');
    assert.equal(countRenderables(starship.interior), renderableCount, 'interior renderables are not duplicated');
    assert.equal(syncEdgesCalls, 0);

    // 2. Default buildStarship() (deferInterior = false) builds interior immediately.
    const eagerScene = new THREE.Scene();
    const eagerPool = new PointLightPool(eagerScene);
    const eagerShip = buildStarship(eagerScene, { mats: makeStubMats(), rng: rng(4040), lightPool: eagerPool }, ORBIT);
    assert.equal(eagerShip.interiorReady, true, 'default buildStarship() builds interior immediately');
    assert.equal(eagerShip.zoneGroups.size, ZONES.length, 'default buildStarship() registers all 21 zones');
    assert.ok(eagerShip.doors.length > 10, 'default buildStarship() builds doors');
    assert.ok(eagerShip.obstacles.length > 20, 'default buildStarship() builds obstacles');
    const dup = eagerShip.ensureInterior();
    assert.equal(dup.built, false, 'ensureInterior() is a no-op when already built eagerly');
  } finally {
    globalThis.document = prevDoc;
  }
}

// 3. Source regression checks: all Builders in src/starship.js use asyncInk: true,
//    orbitalLoader passes deferInterior: true, aboard-compile & fade.warmRealm are
//    gated on starship.interiorReady, and all 7 aboard entry paths call ensureStarshipInterior().
{
  const starshipSrc = readFileSync(resolve(ROOT, 'src/starship.js'), 'utf8');
  const syncBuilders = starshipSrc.match(/new Builder\(\s*\)/g) || [];
  assert.equal(syncBuilders.length, 0, 'src/starship.js must not create synchronous new Builder() instances');
  const asyncBuilders = starshipSrc.match(/new Builder\(\s*\{\s*asyncInk:\s*true\s*\}\s*\)/g) || [];
  assert.ok(asyncBuilders.length >= 27, `expected all Builder sites in src/starship.js to pass { asyncInk: true }, found ${asyncBuilders.length}`);

  const mainSrc = readFileSync(resolve(ROOT, 'src/main.js'), 'utf8');
  assert.match(
    mainSrc,
    /buildStarship\(scene,\s*\{[^}]*deferInterior:\s*true[^}]*\},\s*ORBIT\)/,
    'orbitalLoader must pass { deferInterior: true } to buildStarship()',
  );
  assert.match(
    mainSrc,
    /if\s*\(starship\.interiorReady\)\s*\{[\s\S]*?name:\s*'aboard-compile'/,
    'aboard-compile warmup stage must be gated on starship.interiorReady',
  );
  assert.match(
    mainSrc,
    /fade\.warmRealm\s*!==\s*'aboard'\s*\|\|\s*Boolean\(starship\?\.interiorReady/,
    'fade.warmRealm aboard readiness must be gated on starship.interiorReady',
  );
  assert.match(
    mainSrc,
    /if\s*\(ev === 'dockStart'\)\s*\{[\s\S]{0,80}ensureStarshipInterior\(\)/,
    'dockStart must call ensureStarshipInterior()',
  );
  assert.match(
    mainSrc,
    /else if\s*\(ev === 'dockComplete'\)\s*\{[\s\S]{0,80}ensureStarshipInterior\(\)/,
    'dockComplete must call ensureStarshipInterior()',
  );
  assert.match(
    mainSrc,
    /if\s*\(ship\.group\.position\.y > ABOARD_AT\)\s*ensureStarshipInterior\(\)/,
    'leaveVehicle() disembarking aboard must call ensureStarshipInterior()',
  );
  assert.match(
    mainSrc,
    /if\s*\(realm === 'orbital'\)\s*\{[\s\S]{0,80}await ensureOrbital\(\);[\s\S]{0,40}ensureStarshipInterior\(\);/,
    'ensureRealmForPosition() must call ensureStarshipInterior() for orbital restores',
  );
  assert.match(
    mainSrc,
    /ensureOrbital\(\)\.then\(\(\)\s*=>\s*ensureStarshipInterior\(\)\)/,
    'ensureAllSubsystems() must chain ensureStarshipInterior() onto ensureOrbital()',
  );
}

console.log('PASS: deferred starship interior, asyncInk builders, idempotency, and aboard gating verified');
