// Deterministic equivalence and regression tests for src/obstacleIndex.js,
// src/controls.js spatial queries + zero-allocation region math, and src/cover.js.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { Controls } = await import('../src/controls.js');
const { ABOARD_AT, CELL_SIZE } = await import('../src/obstacleIndex.js');
const { traceCover } = await import('../src/cover.js');
const { SerathBiomes } = await import('../src/biomes.js');
const { ORBIT } = await import('../src/worldData.js');

const BODY_HEIGHT = 1.8, BODY_RADIUS = 0.35, STEP = 0.7;

// Build a real multi-realm world dataset combining biomes (fungal grove,
// Albatross wreck, Choir arches), boulders, mesas, indoor bay, orbital
// Shearwater, dynamic wildlife, framed shuttle/rover, exact ties, and
// cell-boundary obstacles.
const scene = new THREE.Scene();
const biomes = new SerathBiomes(scene, { ground: () => -2.5 });
const obstacles = [...biomes.obstacles];

let seed = 424242;
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };

// Surface boulders (o.low) & mesas
for (let i = 0; i < 80; i++) {
  const x = (rand() - 0.5) * 260, z = (rand() - 0.5) * 260;
  const mesa = i < 20;
  obstacles.push({
    x, z, r: mesa ? 5 + rand() * 6 : 0.9 + rand() * 2.2,
    y0: -4, y1: mesa ? 10 : 2.2,
    zone: 'outdoors', low: !mesa, mesa,
  });
}
// Overlapping o.low boulders to exercise _shove order & re-entrancy
obstacles.push({ x: 30, z: 30, r: 1.4, y0: -3, y1: 2, zone: 'outdoors', low: true });
obstacles.push({ x: 30.8, z: 30.2, r: 1.4, y0: -3, y1: 2, zone: 'outdoors', low: true });

// Exact-height tie-breaking platforms for _supportAt and traceCover
obstacles.push({ x0: 40, x1: 44, z0: 40, z1: 44, y0: -2, y1: 1.5, zone: 'outdoors', tag: 'tie-first' });
obstacles.push({ x0: 40, x1: 44, z0: 40, z1: 44, y0: -2, y1: 1.5, zone: 'outdoors', tag: 'tie-second' });

// Cell-boundary grazing obstacle (right on x = 16.0 = CELL_SIZE)
obstacles.push({ x0: CELL_SIZE, x1: CELL_SIZE + 2, z0: 10, z1: 22, y0: -3, y1: 4, zone: 'outdoors', tag: 'boundary' });

// Ring obstacle
obstacles.push({ x: -32, z: 32, rIn: 2.5, rOut: 4.5, y0: -3, y1: 3.5, zone: 'outdoors' });

// Indoor bay obstacles & crew-style in-place toggling obstacle
const crewObs = { x: 2, z: -2, r: 0.34, y0: -99, y1: -98 };
const minedObs = { x: 52, z: 12, r: 1.5, y0: -4, y1: 2, zone: 'outdoors', active: true };
obstacles.push(
  { x0: -6, x1: -4, z0: -6, z1: 6, y0: -0.5, y1: 3.5, zone: 'bay' },
  { x0: 4, x1: 6, z0: -6, z1: 6, y0: -0.5, y1: 3.5, zone: 'bay' },
  crewObs,
  minedObs,
);

// Orbital Shearwater obstacles at y = 3000
for (let i = 0; i < 40; i++) {
  const x = (rand() - 0.5) * 50, z = (rand() - 0.5) * 24;
  obstacles.push({ x0: x - 1, x1: x + 1, z0: z - 1, z1: z + 1, y0: ORBIT.y - 5, y1: ORBIT.y + 4, zone: 'concourse' });
}

// Dynamic wildlife hulls
for (let i = 0; i < 25; i++) {
  obstacles.push({
    x: (rand() - 0.5) * 160, z: (rand() - 0.5) * 160, r: 1.4,
    y0: -2.5, y1: 2.5, zone: 'outdoors', wildlife: true, active: i < 15,
  });
}

// Frame-attached shuttle and rover
const shipGroup = new THREE.Group();
shipGroup.position.set(18, -2.5, -18);
shipGroup.rotation.y = 0.65;
shipGroup.updateMatrixWorld(true);
const roverGroup = new THREE.Group();
roverGroup.position.set(-18, -2.5, 18);
roverGroup.rotation.y = -0.9;
roverGroup.updateMatrixWorld(true);
obstacles.push(
  { x0: -3, x1: 3, z0: -2, z1: 2, y0: 0, y1: 3, frame: shipGroup, zone: 'outdoors' },
  { x0: -2.1, x1: 2.1, z0: -1.5, z1: 1.5, y0: -0.8, y1: 3.0, frame: roverGroup, zone: 'outdoors' },
);

// Frozen obstacle to guarantee ObstacleIndex never mutates obstacle objects
const frozenObs = Object.freeze({ x0: -48, x1: -44, z0: -48, z1: -44, y0: -3, y1: 3, zone: 'outdoors' });
obstacles.push(frozenObs);

const allowed = [
  { x0: -12, x1: 12, z0: -12, z1: 12, y: 0, zone: 'bay', indoor: true },
  { x0: -35, x1: 35, z0: -18, z1: 18, y: ORBIT.y, zone: 'concourse', indoor: true },
  { x0: -3, x1: 3, z0: -2, z1: 2, y: (lx) => 0.4 + lx * 0.05, frame: shipGroup, zone: 'cockpit' },
  { all: true, y: -2.5, zone: 'outdoors' },
];

// Reference linear-scan implementations matching pre-index Controls exactly
function refSupportAt(list, x, z, y, floor) {
  let obstacle, top = floor;
  for (const o of list) {
    if (o.active === false || o.vehicleOnly || o.low || o.mesa) continue;
    const limit = o.zone ? y + STEP : y;
    const base = o.frame?.position.y ?? 0;
    if (base + o.y1 <= top || base + o.y0 > limit || (!o.span && base + o.y1 > limit)) continue;
    const span = Controls._spanAt(o, x, z, BODY_RADIUS);
    if (span && span.y1 > top && span.y1 <= limit) { obstacle = o; top = span.y1; }
  }
  return obstacle && { top, obstacle };
}

function refClearanceHeight(list, x, y, z) {
  let top = y, previous;
  do {
    previous = top;
    for (const o of list) {
      if (o.zone !== 'outdoors' || o.vehicleOnly || o.wildlife) continue;
      if (!Controls._intersects(o, x, top, z, BODY_RADIUS, BODY_HEIGHT)) continue;
      top = Controls._spanAt(o, x, z, BODY_RADIUS).y1;
    }
  } while (top > previous);
  return top;
}

function refCeiling(list, x, z, from, to) {
  for (const o of list) {
    if (o.vehicleOnly || o.low || o.mesa) continue;
    const base = o.frame?.position.y ?? 0;
    if (base + o.y0 >= to || base + o.y1 < from) continue;
    const span = Controls._spanAt(o, x, z, BODY_RADIUS);
    if (span && span.y0 >= from - 1e-6 && span.y0 < to) to = span.y0;
  }
  return to;
}

function refFree(ctl, list, x, z, margin = 1.5, skipFrame = null) {
  const floor = ctl.floorAt(x, z, { vehicle: true });
  if (floor === null) return false;
  for (const o of list) {
    if (o.frame && o.frame === skipFrame) continue;
    if (Controls._intersects(o, x, floor, z, margin, 3.0)) return false;
  }
  return true;
}

function refCanStandAt(ctl, list, x, y, z, ignoreLow = false) {
  for (const o of list) {
    if (o.vehicleOnly) continue;
    if (ignoreLow && o.low) continue;
    if (!Controls._intersects(o, x, y, z, BODY_RADIUS, BODY_HEIGHT)) continue;
    if (o.mesa && ctl.mesaTop && ctl.mesaTop(x, z) !== undefined) continue;
    if (ctl.jetFlight && o.low && y > (ctl.floorAt(x, z, { near: y }) ?? y) + 9) continue;
    return false;
  }
  return true;
}

function refShove(ctl, list) {
  for (const o of list) {
    if (!o.low || ctl.pos.y >= o.y1 || ctl.pos.y + BODY_HEIGHT <= o.y0) continue;
    const dx = ctl.pos.x - o.x, dz = ctl.pos.z - o.z, d = Math.hypot(dx, dz), room = o.r + 0.4;
    if (d >= room || ctl.pos.y > (ctl.floorAt(o.x, o.z, { near: ctl.pos.y }) ?? ctl.pos.y) + 9) continue;
    const step = Math.min(0.5, room - d), k = d > 0.01 ? step / d : 0;
    const x = ctl.pos.x + (k ? dx * k : step), z = ctl.pos.z + dz * k;
    if (refCanStandAt(ctl, list, x, ctl.pos.y, z, true)) ctl.pos.set(x, ctl.pos.y, z);
  }
}

// Build Controls via Object.create(Controls.prototype) to also verify lazy init without constructor
const ctl = Object.assign(Object.create(Controls.prototype), {
  allowed,
  obstacles,
  pos: new THREE.Vector3(),
  jetFlight: false,
});

// 1. Equivalence across 300 sampled points (surface, wreck, fungal grove, ties, boundary, bay, orbital, framed)
const points = [
  // Targeted points
  [42, 1.5, 42], [42, 1.0, 42], [42, 2.0, 42], // tie-breaking platforms
  [16.0, 0, 15], [15.97, 0, 15], [16.03, 0, 15], // cell boundary
  [30.3, -2.5, 30.1], [30.0, -2.5, 30.0], // overlapping shove boulders
  [18, -2.0, -18], [-18, -2.5, 18], // framed ship & rover
  [-32 + 3.5, -2.5, 32], [-32, -2.5, 32], // ring obstacle
  [0, 0, 0], [-5, 0, 0], [5, 0, 0], // indoor bay
  [0, ORBIT.y, 0], [10, ORBIT.y, -5], [-12, ORBIT.y, 6], // orbital Shearwater
  [-46, -2.5, -46], // frozen obstacle
  [biomes.wreck.position.x, -2.5, biomes.wreck.position.z],
];
for (let i = 0; i < 280; i++) {
  const orbital = i % 5 === 0;
  const x = orbital ? (rand() - 0.5) * 60 : (rand() - 0.5) * 260;
  const z = orbital ? (rand() - 0.5) * 30 : (rand() - 0.5) * 260;
  const y = orbital ? ORBIT.y + (rand() - 0.5) * 6 : -2.5 + rand() * 8;
  points.push([x, y, z]);
}

for (const [x, y, z] of points) {
  // _supportAt (both finite floor and -Infinity)
  for (const floor of [y - 3, -Infinity]) {
    const got = ctl._supportAt(x, z, y, floor);
    const exp = refSupportAt(obstacles, x, z, y, floor);
    assert.equal(got?.top, exp?.top, `_supportAt top mismatch at (${x},${y},${z})`);
    assert.equal(got?.obstacle, exp?.obstacle, `_supportAt obstacle tie mismatch at (${x},${y},${z})`);
  }
  // clearanceHeight
  assert.equal(ctl.clearanceHeight(x, y, z), refClearanceHeight(obstacles, x, y, z), `clearanceHeight mismatch at (${x},${y},${z})`);
  // _ceiling
  ctl.pos.set(x, y, z);
  assert.equal(ctl._ceiling(y + BODY_HEIGHT, y + BODY_HEIGHT + 12), refCeiling(obstacles, x, z, y + BODY_HEIGHT, y + BODY_HEIGHT + 12), `_ceiling mismatch at (${x},${y},${z})`);
  // free (with and without skipFrame)
  assert.equal(ctl.free(x, z, 1.5, null), refFree(ctl, obstacles, x, z, 1.5, null), `free mismatch at (${x},${z})`);
  assert.equal(ctl.free(x, z, 1.5, roverGroup), refFree(ctl, obstacles, x, z, 1.5, roverGroup), `free skipFrame mismatch at (${x},${z})`);
  // canStandAt (both jetFlight modes and ignoreLow modes)
  for (const jf of [false, true]) {
    ctl.jetFlight = jf;
    for (const il of [false, true]) {
      assert.equal(ctl.canStandAt(x, y, z, il), refCanStandAt(ctl, obstacles, x, y, z, il), `canStandAt mismatch at (${x},${y},${z}) jf=${jf} il=${il}`);
    }
  }
  // _shove
  ctl.jetFlight = true;
  ctl.pos.set(x, y, z);
  ctl._shove();
  const gotShove = ctl.pos.clone();
  ctl.pos.set(x, y, z);
  refShove(ctl, obstacles);
  assert.deepEqual(gotShove.toArray(), ctl.pos.toArray(), `_shove mismatch at (${x},${y},${z})`);
}

// 2. Third-person spring-arm equivalence via Controls.update
{
  const noop = () => {};
  globalThis.window = globalThis.document = { addEventListener: noop };
  globalThis.matchMedia = () => ({ matches: false });
  const makeCamCtl = (useLinear) => {
    const cam = new THREE.PerspectiveCamera(70, 1.6, 0.1, 1000);
    const c = new Controls(cam, globalThis.document, {
      allowed, obstacles,
      start: { pos: new THREE.Vector3(), yaw: 0, pitch: 0 },
      cinematic: [[0, 0, 0, 0, 0], [1, 0, 0, 0, 0]],
    });
    if (useLinear) {
      // Force linear scan by wrapping forEachNear to iterate obstacles directly
      c._getObstacleIndex = () => ({
        forEachNear(_x, _z, _m, _y0, _y1, fn) {
          for (let i = 0; i < c.obstacles.length; i++) if (fn(c.obstacles[i], i) === true) return true;
          return false;
        },
      });
    }
    return { c, cam };
  };
  const { c: indexedC, cam: indexedCam } = makeCamCtl(false);
  const { c: linearC, cam: linearCam } = makeCamCtl(true);
  for (const [px, py, pz, yaw, pitch] of [
    [0, 0, 0, 0.3, -0.15],
    [-3.5, 0, 1, 1.2, -0.1],
    [42, 1.5, 42, 2.1, -0.25],
    [0, ORBIT.y, 0, -0.7, -0.1],
    [18, -2.5, -14, 0.5, -0.2],
  ]) {
    for (const c of [indexedC, linearC]) {
      c.thirdPerson = true; c._tpBlend = 1; c._tpDist = 3.25;
      c.pos.set(px, py, pz); c.yaw = yaw; c.pitch = pitch;
      c.update(1 / 60);
    }
    assert.deepEqual(indexedCam.position.toArray(), linearCam.position.toArray(), `3P spring-arm camera position mismatch at (${px},${py},${pz})`);
    assert.equal(indexedC._tpDist, linearC._tpDist, `3P spring-arm _tpDist mismatch at (${px},${py},${pz})`);
  }
}

// 3. traceCover 2D DDA ray equivalence across 300 rays (including grazing, vertical, tie, dynamic, orbital)
const idx = ctl._getObstacleIndex();
const testRays = [
  // Grazing parallel ray 0.03 m (< RADIUS 0.045) from cell boundary x = 16.0
  { o: new THREE.Vector3(CELL_SIZE - 0.03, 0, 5), d: new THREE.Vector3(0, 0, 1), len: 30 },
  // Exact diagonal corner ray
  { o: new THREE.Vector3(0, 0, 0), d: new THREE.Vector3(1, 0, 1).normalize(), len: 80 },
  // Purely vertical ray (dx=dz=0)
  { o: new THREE.Vector3(42, 10, 42), d: new THREE.Vector3(0, -1, 0), len: 20 },
  // Ray hitting tie-breaking platforms
  { o: new THREE.Vector3(35, 0, 42), d: new THREE.Vector3(1, 0, 0), len: 20 },
  // Ray hitting framed shuttle
  { o: new THREE.Vector3(10, -1, -18), d: new THREE.Vector3(1, 0, 0), len: 25 },
  // Zero and negative length rays
  { o: new THREE.Vector3(42, 0, 42), d: new THREE.Vector3(1, 0, 0), len: 0 },
  { o: new THREE.Vector3(42, 0, 42), d: new THREE.Vector3(1, 0, 0), len: -1 },
  // Orbital ray
  { o: new THREE.Vector3(0, ORBIT.y + 1, 0), d: new THREE.Vector3(1, 0, 0), len: 40 },
];
for (let i = 0; i < 300; i++) {
  const ox = (rand() - 0.5) * 200;
  const oz = (rand() - 0.5) * 200;
  const oy = -1.5 + rand() * 8;
  const dx = rand() - 0.5, dy = (rand() - 0.5) * 0.4, dz = rand() - 0.5;
  const d = new THREE.Vector3(dx, dy, dz).normalize();
  const len = 5 + rand() * 90;
  testRays.push({ o: new THREE.Vector3(ox, oy, oz), d, len });
}
for (let i = 0; i < testRays.length; i++) {
  const { o, d, len } = testRays[i];
  const got = traceCover(idx, o, d, len);
  const exp = traceCover(obstacles, o, d, len);
  if (exp === null) {
    assert.equal(got, null, `ray #${i} expected miss, got hit at t=${got?.t}`);
  } else {
    assert.ok(got !== null, `ray #${i} expected hit at t=${exp.t}, got miss`);
    assert.equal(got.t, exp.t, `ray #${i} t mismatch`);
    assert.equal(got.obstacle, exp.obstacle, `ray #${i} obstacle tie mismatch`);
  }
}

// 4. Regression test: zero-allocation coordinate math never calls Controls.toLocal
{
  const origToLocal = Controls.toLocal;
  const frame = new THREE.Group();
  frame.position.set(12, 3, -7);
  frame.rotation.y = 0.85;
  frame.updateMatrixWorld(true);

  const worldRect = { x0: -2, x1: 2, z0: -2, z1: 2, y: (lx, lz) => lx * 0.1 + lz * 0.2, y0: 0, y1: 2, zone: 'outdoors' };
  const framedRect = {
    x0: -2, x1: 2, z0: -2, z1: 2,
    y: (lx, lz) => 0.5 + lx * 0.25 - lz * 0.1,
    y0: 0, y1: 2,
    span: (lx, lz) => ({ y0: 0.1, y1: 1.5 + lx * 0.1 - lz * 0.05 }),
    frame, zone: 'cockpit',
  };

  // Verify Controls.toLocal still works when invoked directly
  const pWorld = frame.localToWorld(new THREE.Vector3(0.8, 0, -0.6));
  const [tlx, tlz] = origToLocal(framedRect, pWorld.x, pWorld.z);
  assert.ok(Math.abs(tlx - 0.8) < 1e-6 && Math.abs(tlz - (-0.6)) < 1e-6, 'Controls.toLocal remains backwards compatible');

  const c = Object.assign(Object.create(Controls.prototype), {
    allowed: [framedRect, worldRect],
    obstacles: [framedRect, worldRect],
  });

  // Replace Controls.toLocal with a poison function to prove hot paths never call it
  Controls.toLocal = () => { throw new Error('Controls.toLocal must not be called on hot paths'); };
  try {
    assert.equal(Controls.inRegion(worldRect, 0.5, -0.5), true);
    assert.equal(Controls.inRegion(framedRect, pWorld.x, pWorld.z), true);
    assert.equal(Controls.inRegion(framedRect, pWorld.x + 20, pWorld.z), false);

    const expectedY = 3 + (0.5 + 0.8 * 0.25 - (-0.6) * 0.1);
    const fl = c.floorAt(pWorld.x, pWorld.z, { near: 3.5 });
    assert.ok(Math.abs(fl - expectedY) < 1e-6, `framed floorAt=${fl} expected=${expectedY}`);
    assert.equal(c.regionAt(pWorld.x, pWorld.z, 3.5), framedRect, 'framed regionAt matches');

    const sp = Controls._spanAt(framedRect, pWorld.x, pWorld.z, 0.35);
    assert.ok(Math.abs(sp.y0 - 3.1) < 1e-6 && Math.abs(sp.y1 - (3 + 1.5 + 0.8 * 0.1 - (-0.6) * 0.05)) < 1e-6, 'framed _spanAt matches');
    assert.equal(Controls._spanAt(worldRect, 0.5, -0.5, 0.35), worldRect, 'world _spanAt matches');
  } finally {
    Controls.toLocal = origToLocal;
  }
}

// 5. In-place toggles (crew y0/y1, mined active=false) and lazy auto-refresh on push/reassign
{
  // Initially crewObs has y0=-99, y1=-98 -> walkable at y=0
  assert.equal(ctl.canStandAt(2, 0, -2), true, 'sleeping crew does not block bay');
  crewObs.y0 = 0; crewObs.y1 = 2;
  assert.equal(ctl.canStandAt(2, 0, -2), false, 'woken crew blocks bay immediately without re-indexing');
  crewObs.y0 = -99; crewObs.y1 = -98;

  // Mined deposit active toggle
  assert.equal(ctl.canStandAt(52, 0, 12), false, 'unmined deposit blocks');
  minedObs.active = false;
  assert.equal(ctl.canStandAt(52, 0, 12), true, 'mined deposit clears immediately');
  minedObs.active = true;

  // Push triggers automatic index refresh
  const prevIdx = ctl._getObstacleIndex();
  assert.equal(ctl.canStandAt(140, 0, 140), true);
  ctl.obstacles.push({ x0: 139, x1: 141, z0: 139, z1: 141, y0: -2, y1: 3, zone: 'outdoors' });
  assert.equal(ctl.canStandAt(140, 0, 140), false, 'pushed obstacle is indexed lazily');
  assert.notEqual(ctl._getObstacleIndex(), prevIdx, 'index refreshed after push');

  // Direct reassignment triggers automatic index refresh
  ctl.obstacles = [{ x0: -1, x1: 1, z0: -1, z1: 1, y0: -1, y1: 3 }];
  assert.equal(ctl.canStandAt(0, 0, 0), false);
  assert.equal(ctl.canStandAt(140, 0, 140), true);
}

// 6. Wildlife separation, pre-filtering, pass lifecycle, and queryRay hits on active wildlife
{
  const { ObstacleIndex } = await import('../src/obstacleIndex.js');
  const activeNear = { x: 10, z: 10, r: 1.5, y0: -2, y1: 2, zone: 'outdoors', wildlife: true, active: true };
  const activeFar = { x: 80, z: 80, r: 1.5, y0: -2, y1: 2, zone: 'outdoors', wildlife: true, active: true };
  const activeHigh = { x: 10, z: 10, r: 1.5, y0: 20, y1: 24, zone: 'outdoors', wildlife: true, active: true };
  const inactiveNear = { x: 10, z: 10, r: 1.5, y0: -2, y1: 2, zone: 'outdoors', wildlife: true, active: false };
  const frozenWild = Object.freeze({ x: 12, z: 10, r: 1.2, y0: -2, y1: 2, zone: 'outdoors', wildlife: true, active: true });
  const framedDyn = { x0: -1, x1: 1, z0: -1, z1: 1, y0: -2, y1: 2, frame: shipGroup, zone: 'outdoors' };
  const wildList = [activeNear, activeFar, activeHigh, inactiveNear, frozenWild, framedDyn];
  const wIdx = new ObstacleIndex(wildList);

  // Wildlife entries are routed to wIdx.wildlife, not wIdx.dynamic
  assert.equal(wIdx.wildlife.length, 5, 'all wildlife routed to wildlife array');
  assert.equal(wIdx.dynamic.length, 1, 'only non-wildlife dynamic routed to dynamic array');

  // skipWildlife = true bypasses all wildlife entries
  const skipped = [];
  wIdx.forEachNear(10, 10, 0.5, -1, 1, (o) => { skipped.push(o); }, true);
  assert.equal(skipped.some((o) => o.wildlife), false, 'skipWildlife=true skips all wildlife');
  assert.equal(skipped.includes(framedDyn), true, 'skipWildlife=true still visits dynamic');

  // Pre-filter skips inactive, vertically out-of-range, and horizontally out-of-range wildlife
  const visited = [];
  wIdx.forEachNear(10, 10, 0.5, -1, 1, (o) => { if (o.wildlife) visited.push(o); });
  assert.deepEqual(visited, [activeNear], 'only in-range active wildlife invokes callback');

  // beginWildlifePass / endWildlifePass caches active slots and clears on end
  wIdx.beginWildlifePass();
  assert.equal(wIdx._activeWildlife.length, 4, 'beginWildlifePass collects active wildlife');
  const passVisited = [];
  wIdx.forEachNear(10, 10, 0.5, -1, 1, (o) => { if (o.wildlife) passVisited.push(o); });
  assert.deepEqual(passVisited, [activeNear], 'wildlife pass preserves exact hits');
  wIdx.endWildlifePass();
  assert.equal(wIdx._activeWildlife.length, 0, 'endWildlifePass clears cached active slots');

  // Toggling active after endWildlifePass takes effect immediately
  inactiveNear.active = true;
  const afterToggle = [];
  wIdx.forEachNear(10, 10, 0.5, -1, 1, (o) => { if (o.wildlife) afterToggle.push(o); });
  assert.deepEqual(afterToggle, [activeNear, inactiveNear], 'activated wildlife visible immediately after pass ends');
  inactiveNear.active = false;

  // queryRay / traceCover hits active wildlife and skips inactive wildlife identically to linear scan
  const rayO = new THREE.Vector3(4, 0, 10);
  const rayD = new THREE.Vector3(1, 0, 0);
  const gotWildHit = traceCover(wIdx, rayO, rayD, 20);
  const expWildHit = traceCover(wildList, rayO, rayD, 20);
  assert.ok(gotWildHit && expWildHit, 'traceCover hits active wildlife');
  assert.equal(gotWildHit.obstacle, activeNear);
  assert.equal(gotWildHit.t, expWildHit.t);

  activeNear.active = false;
  const gotNextHit = traceCover(wIdx, rayO, rayD, 20);
  const expNextHit = traceCover(wildList, rayO, rayD, 20);
  assert.equal(gotNextHit?.obstacle, frozenWild, 'traceCover skips inactive wildlife and hits next active wildlife');
  assert.equal(gotNextHit?.t, expNextHit?.t);
  activeNear.active = true;
}

// 7. Regression test: 1P and 3P idle Controls.update query counts and wildlife filtering
{
  const noop = () => {};
  globalThis.window = globalThis.document = { addEventListener: noop };
  globalThis.matchMedia = () => ({ matches: false });

  const perfObstacles = [
    { x0: -50, x1: -46, z0: -50, z1: -46, y0: -3, y1: 3, zone: 'outdoors' },
  ];
  // 155 wildlife colliders (mostly dormant, a few active far away) matching outdoors_plains
  for (let i = 0; i < 155; i++) {
    perfObstacles.push({
      x: 120 + i * 3, z: 120 + i * 2, r: 1.4,
      y0: -2.5, y1: 2.5, zone: 'outdoors', wildlife: true, active: i < 12,
    });
  }
  const perfAllowed = [
    { x0: -12, x1: 12, z0: -12, z1: 12, y: 0, zone: 'bay', indoor: true },
    { all: true, y: -2.5, zone: 'outdoors' },
  ];
  const cam = new THREE.PerspectiveCamera(70, 1.6, 0.1, 1000);
  const c = new Controls(cam, globalThis.document, {
    allowed: perfAllowed,
    obstacles: perfObstacles,
    start: { pos: new THREE.Vector3(30, -2.5, 30), yaw: 0, pitch: 0 },
    cinematic: [[0, 0, 0, 0, 0], [1, 0, 0, 0, 0]],
  });
  c.pos.set(30, -2.5, 30);
  c.grounded = true;
  c.vel.set(0, 0, 0);

  const index = c._getObstacleIndex();
  const counts = { forEachNear: 0, floorAt: 0, regionAt: 0, wildCallbacks: 0 };
  const origForEachNear = index.forEachNear.bind(index);
  index.forEachNear = (x, z, margin, yMin, yMax, fn, skipWildlife) => {
    counts.forEachNear++;
    return origForEachNear(x, z, margin, yMin, yMax, (o, slot) => {
      if (o.wildlife) counts.wildCallbacks++;
      return fn(o, slot);
    }, skipWildlife);
  };
  const origFloorAt = c.floorAt.bind(c);
  c.floorAt = (...args) => { counts.floorAt++; return origFloorAt(...args); };
  const origRegionAt = c.regionAt.bind(c);
  c.regionAt = (...args) => { counts.regionAt++; return origRegionAt(...args); };

  // 1P idle walk tick
  c.thirdPerson = false;
  c._tpBlend = 0;
  c.update(1 / 60);
  assert.equal(counts.floorAt, 1, `1P idle should call floorAt once, got ${counts.floorAt}`);
  assert.equal(counts.regionAt, 1, `1P idle should call regionAt once, got ${counts.regionAt}`);
  assert.equal(counts.forEachNear, 3, `1P idle should call forEachNear 3 times, got ${counts.forEachNear}`);
  assert.equal(counts.wildCallbacks, 0, `1P idle should invoke 0 wildlife callbacks, got ${counts.wildCallbacks}`);
  assert.equal(index._wildlifePassDepth, 0, 'wildlife pass must close after 1P update');
  assert.equal(c.zone, 'outdoors');

  // 3P idle walk tick
  counts.forEachNear = counts.floorAt = counts.regionAt = counts.wildCallbacks = 0;
  c.thirdPerson = true;
  c._tpBlend = 1;
  c._tpDist = 3.3;
  c.update(1 / 60);
  assert.equal(counts.floorAt, 2, `3P idle should call floorAt twice, got ${counts.floorAt}`);
  assert.equal(counts.regionAt, 1, `3P idle should call regionAt once, got ${counts.regionAt}`);
  assert.equal(counts.forEachNear, 12, `3P idle should call forEachNear 12 times, got ${counts.forEachNear}`);
  assert.equal(counts.wildCallbacks, 0, `3P idle should invoke 0 wildlife callbacks, got ${counts.wildCallbacks}`);
  assert.equal(index._wildlifePassDepth, 0, 'wildlife pass must close after 3P update');
  assert.equal(c.zone, 'outdoors');
}

// Verify realm separation constant matches src/main.js
assert.equal(ABOARD_AT, 2000);

console.log(`obstacleIndex: ok (${points.length} points, ${testRays.length} rays verified against linear scan)`);
