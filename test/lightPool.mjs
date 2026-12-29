// Regression tests for the fixed-size global PointLightPool (src/lightPool.js),
// invariant visible PointLight counts across all realms, and fade-gated warmup.
import { registerThreeLoader } from './helpers.mjs';
registerThreeLoader();

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const THREE = await import('three');
const { PointLightPool, DEFAULT_POOL_SIZE } = await import('../src/lightPool.js');
const { Builder } = await import('../src/builder.js');
const { rng } = await import('../src/util.js');
const { buildRoom } = await import('../src/room.js');
const { buildHallway } = await import('../src/hallway.js');
const { buildPod } = await import('../src/annex.js');
const { buildShip } = await import('../src/ship.js');
const { buildRover } = await import('../src/rover.js');
const { WeaponFx } = await import('../src/weaponFx.js');
const { TrophyPedestal } = await import('../src/trophies.js');
const { EvaSystem } = await import('../src/eva.js');
const { buildStarship } = await import('../src/starship.js');
const { createWarmupQueue } = await import('../src/warmup.js');

function countPointLights(root) {
  let total = 0;
  let visible = 0;
  root.traverse((o) => {
    if (!o.isPointLight) return;
    total++;
    let v = true;
    let cur = o;
    while (cur) {
      if (!cur.visible) { v = false; break; }
      cur = cur.parent;
    }
    if (v) visible++;
  });
  return { total, visible };
}

function makeStubMats() {
  const m = (color = 0x9999aa) => new THREE.MeshBasicMaterial({ color });
  return new Proxy({
    screens: [m(0x33ccff), m(0x33ffcc), m(0xffcc33)],
    beam: new THREE.MeshBasicMaterial({ color: 0xffe6c0, transparent: true, opacity: 0.2 }),
  }, {
    get(target, prop) {
      if (!(prop in target)) target[prop] = m();
      return target[prop];
    },
  });
}

// 1. PointLightPool maintains a fixed root-mounted pool, respects priority/proximity,
//    sticky slot assignment, smooth blending, parent/group gating, and zero-intensity idle slots.
{
  const scene = new THREE.Scene();
  const pool = new PointLightPool(scene, { size: 4 });
  assert.equal(pool.size, 4);
  assert.deepEqual(countPointLights(scene), { total: 4, visible: 4 });

  const stationGroup = new THREE.Group();
  const dLowFar = pool.register({ position: [30, 2, 0], color: 0x112233, intensity: 10, priority: 1, group: stationGroup });
  const dLowNear = pool.register({ position: [2, 2, 0], color: 0x223344, intensity: 12, priority: 1, group: stationGroup });
  const dMidA = pool.register({ position: [5, 2, 0], color: 0x334455, intensity: 14, priority: 3, group: stationGroup });
  const dMidB = pool.register({ position: [6, 2, 0], color: 0x445566, intensity: 15, priority: 3, group: stationGroup });
  const dHigh = pool.register({ position: [20, 2, 0], color: 0xffaa00, intensity: 22, priority: 10, snap: true });

  const camPos = new THREE.Vector3(0, 2, 0);
  pool.update(0, camPos, { immediate: true });

  // Top 4 should be dHigh (prio 10), dMidA & dMidB (prio 3), dLowNear (prio 1, nearer than dLowFar).
  const activeDescs = pool.slots.map((s) => s.descriptor);
  assert.ok(activeDescs.includes(dHigh), 'highest priority light wins a slot');
  assert.ok(activeDescs.includes(dMidA) && activeDescs.includes(dMidB), 'mid priority lights win slots');
  assert.ok(activeDescs.includes(dLowNear), 'closer low priority light beats farther one');
  assert.ok(!activeDescs.includes(dLowFar), '5th light does not exceed pool size');
  assert.deepEqual(countPointLights(scene), { total: 4, visible: 4 });

  // Sticky assignment: moving camera slightly shouldn't swap already-assigned slots.
  const highSlotIdx = pool.slots.findIndex((s) => s.descriptor === dHigh);
  const midASlotIdx = pool.slots.findIndex((s) => s.descriptor === dMidA);
  pool.update(0.016, new THREE.Vector3(0.5, 2, 0));
  assert.equal(pool.slots[highSlotIdx].descriptor, dHigh, 'sticky slot keeps high-priority descriptor');
  assert.equal(pool.slots[midASlotIdx].descriptor, dMidA, 'sticky slot keeps mid-priority descriptor');

  // Disabling stationGroup drops station descriptors; unused slots fade to 0 intensity while staying visible.
  stationGroup.visible = false;
  pool.update(0, camPos, { immediate: true });
  const litSlots = pool.slots.filter((s) => s.light.intensity > 0);
  assert.equal(litSlots.length, 1, 'only non-station high-priority light remains lit');
  assert.equal(litSlots[0].descriptor, dHigh);
  assert.deepEqual(countPointLights(scene), { total: 4, visible: 4 }, 'unused pool slots stay visible at intensity 0');

  // Smooth blending moves intensity gradually when dt > 0.
  stationGroup.visible = true;
  pool.update(0.016, camPos);
  const blended = pool.slots.find((s) => s.descriptor === dMidA);
  assert.ok(blended.light.intensity > 0 && blended.light.intensity < dMidA.intensity, 'non-snap light blends smoothly');

  // Parented descriptor transforms by parent matrixWorld and respects parent visibility.
  const vehicle = new THREE.Group();
  vehicle.position.set(100, 5, -50);
  scene.add(vehicle);
  const headLight = pool.register({ position: [5, 1, 0], color: 0xfff1d2, intensity: 26, priority: 12, parent: vehicle, snap: true });
  pool.update(0, new THREE.Vector3(105, 6, -50), { immediate: true });
  const headSlot = pool.slots.find((s) => s.descriptor === headLight);
  assert.ok(headSlot, 'parented vehicle headlight wins slot');
  assert.equal(headSlot.light.position.x, 105);
  assert.equal(headSlot.light.position.y, 6);
  assert.equal(headSlot.light.position.z, -50);
  vehicle.visible = false;
  pool.update(0, new THREE.Vector3(105, 6, -50), { immediate: true });
  assert.ok(!pool.slots.some((s) => s.descriptor === headLight), 'hidden parent deactivates descriptor');
  assert.deepEqual(countPointLights(scene), { total: 4, visible: 4 });
  console.log('PASS: PointLightPool priority, proximity, sticky slots, blending, and visibility gating');
}

// 2. All scene/vehicle/subsystem builders add zero extra PointLights when wired to the global pool,
//    keeping total visible PointLight count constant at <= 8 across surface, far surface, orbit, and starship.
{
  const origDocument = globalThis.document;
  if (!globalThis.document) {
    const noop = () => {};
    const fakeCtx = new Proxy({
      measureText: () => ({ width: 10 }),
      createLinearGradient: () => ({ addColorStop: noop }),
    }, {
      get(target, prop) { return prop in target ? target[prop] : noop; },
      set(target, prop, value) { target[prop] = value; return true; },
    });
    globalThis.document = {
      createElement: () => ({ width: 64, height: 64, getContext: () => fakeCtx }),
    };
  }
  try {
  const scene = new THREE.Scene();
  const lightPool = new PointLightPool(scene, { size: DEFAULT_POOL_SIZE });
  assert.ok(lightPool.size <= 8, `Global pool size must be <= 8, got ${lightPool.size}`);

  const stationLights = new THREE.Group();
  const mats = makeStubMats();
  const trophyLight = lightPool.register({ position: [0, 1.85, 0], color: 0x8ef4ff, intensity: 0, distance: 4.8, decay: 2, priority: 2, group: stationLights });
  const evaLampLight = lightPool.register({ color: 0xffe6c0, intensity: 0, distance: 34, decay: 1.7, priority: 9, snap: true });

  const rb = new Builder();
  buildRoom(scene, { builder: rb, mats, rng: rng(1337), lights: stationLights, lightPool });
  rb.finish(scene);

  const hb = new Builder();
  buildHallway(scene, { builder: hb, mats, rng: rng(99), lights: stationLights, lightPool });
  buildPod(scene, { builder: hb, mats, rng: rng(777), lights: stationLights, lightPool });
  hb.finish(scene);

  const ship = buildShip(scene, { builder: new Builder(), mats, rng: rng(2024), autoLoad: false, lightPool }, new THREE.Vector3(24, 1, -18));
  const rover = buildRover(scene, mats, new THREE.Vector3(8, -2.25, -22), { lightPool });
  const fx = new WeaponFx(scene, false, { lightPool });
  const pedestal = new TrophyPedestal(scene, { mats, light: trophyLight });
  const starship = buildStarship(scene, { mats, rng: rng(4040), lightPool }, { x: 0, y: 2400, z: 0 });
  const eva = new EvaSystem(starship, { mats, origin: { x: 0, y: 2400, z: 0 }, hatchLocal: { x: 8.6, y: -3, z: 4.55 }, scene, lampLight: evaLampLight });

  // Surface boot
  lightPool.update(0, new THREE.Vector3(0, 1.7, 0), { immediate: true });
  assert.deepEqual(countPointLights(scene), { total: DEFAULT_POOL_SIZE, visible: DEFAULT_POOL_SIZE }, 'surface boot keeps constant pool PointLight count');

  // Far surface (stationLights off, rover headlight on, weapon discharge)
  stationLights.visible = false;
  rover.headLight.intensity = 26;
  fx.discharge(new THREE.Vector3(200, 2, 0), new THREE.Vector3(1, 0, 0), 'lance', 1);
  fx.update(0.016, true);
  lightPool.update(0.016, new THREE.Vector3(200, 2, 0));
  assert.deepEqual(countPointLights(scene), { total: DEFAULT_POOL_SIZE, visible: DEFAULT_POOL_SIZE }, 'far surface keeps constant pool PointLight count');

  // Orbit (starship exterior visible, interior hidden, EVA lamp on)
  starship.group.visible = true;
  starship.interior.visible = false;
  ship.group.visible = false;
  eva.lampOn = true;
  eva.update(0.016, 1, { active: true, camera: new THREE.PerspectiveCamera() });
  lightPool.update(0.016, new THREE.Vector3(0, 1200, 0));
  assert.deepEqual(countPointLights(scene), { total: DEFAULT_POOL_SIZE, visible: DEFAULT_POOL_SIZE }, 'orbit keeps constant pool PointLight count');

  // Starship interior ('aboard')
  starship.interior.visible = true;
  starship.update(0.016, new THREE.Vector3(0, 2400, 0), 'concourse', 1);
  lightPool.update(0, new THREE.Vector3(0, 2400, 0), { immediate: true });
  assert.deepEqual(countPointLights(scene), { total: DEFAULT_POOL_SIZE, visible: DEFAULT_POOL_SIZE }, 'starship interior keeps constant pool PointLight count');
  assert.ok(lightPool.slots.some((s) => s.light.intensity > 0), 'starship interior illuminates global pool slots');
  assert.ok(pedestal.light === trophyLight, 'trophy pedestal uses global pool descriptor');
  console.log(`PASS: all realms and subsystems keep constant ${DEFAULT_POOL_SIZE}/${DEFAULT_POOL_SIZE} visible PointLights`);
  } finally {
    if (origDocument === undefined) delete globalThis.document;
    else globalThis.document = origDocument;
  }
}

// 3. Fade-gated warmup contract in src/main.js & queue completion callback in src/warmup.js.
{
  const main = readFileSync(resolve(ROOT, 'src/main.js'), 'utf8');
  assert.ok(!main.includes('new THREE.PointLight('), 'src/main.js creates no ad-hoc PointLight instances outside PointLightPool');
  assert.ok(main.includes('new PointLightPool(scene, { size: DEFAULT_POOL_SIZE })'), 'src/main.js mounts global PointLightPool at scene root');
  assert.ok(!main.includes('if (fade) { setTimeout(scheduleLazyWarmup'), 'scheduleLazyWarmup no longer defers warmup during active fades');
  assert.ok(main.includes('warmRealmForFade(targetRealm)'), 'goTo gates cross-realm fade on warmRealmForFade(targetRealm)');
  assert.ok(!main.includes("name: 'surface-far-compile'"), 'redundant surface-far-compile light-count stage was removed');
  assert.ok(!main.includes("name: 'climb-compile'"), 'redundant climb-compile light-count stage was removed');
  assert.ok(!main.includes("name: 'orbit-compile'"), 'redundant duplicate orbit-compile light-count stage was removed');

  // Verify createWarmupQueue calls onDone when all stages complete so fade waiters resolve before teleport.
  let doneCalls = 0;
  const compiledRealms = new Set(['surface']);
  const rafs = [];
  const q = createWarmupQueue({
    compiledRealms,
    raf: (cb) => { rafs.push(cb); return rafs.length; },
    cancelRaf: () => {},
    ric: null,
    cancelRic: null,
    setTimer: (cb) => { cb(); return 1; },
    clearTimer: () => {},
    onDone: () => { doneCalls++; },
    stages: [{
      name: 'aboard-compile',
      realmKey: 'aboard',
      step: () => true,
      onComplete: () => compiledRealms.add('aboard'),
    }],
  });
  q.start();
  assert.equal(doneCalls, 0);
  while (rafs.length) rafs.shift()();
  assert.equal(compiledRealms.has('aboard'), true);
  assert.equal(doneCalls, 1, 'onDone fires when incremental warmup completes');
  console.log('PASS: fade-gated warmup contract and queue completion verified');
}
