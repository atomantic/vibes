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
const {
  PointLightPool,
  DEFAULT_POOL_SIZE,
  DEFAULT_RANGE_MARGIN,
  DEFAULT_MAX_LERP_DISTANCE,
  computeLightInfluence,
} = await import('../src/lightPool.js');
const { Builder } = await import('../src/builder.js');
const { rng } = await import('../src/util.js');
const { buildRoom, ROOM } = await import('../src/room.js');
const { buildHallway, HALL } = await import('../src/hallway.js');
const { buildPod, POD } = await import('../src/annex.js');
const { PAD } = await import('../src/outside.js');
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
//    keep total visible PointLight count constant at <= 8 across every realm,
//    select the actual physically illuminating emitters at Bay, Hallway, Pod, Shuttle, Rover, and Starship,
//    and snap across large realm/room gaps without mid-air interpolation.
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
  const physicalIrradiance = (samplePos, lights) => {
    let total = 0;
    for (const l of lights) {
      if (!(l.intensity > 0)) continue;
      const d = samplePos.distanceTo(l.pos);
      if (l.distance > 0 && d >= l.distance) continue;
      const win = l.distance > 0 ? Math.max(0, 1 - (d / l.distance) ** 4) ** 2 : 1;
      total += (l.intensity * win) / Math.max(Math.pow(d, l.decay), 0.01);
    }
    return total;
  };

  const descriptorWorldPos = (d) => {
    if (!d.parent) return d.position.clone();
    d.parent.updateWorldMatrix(true, false);
    return d.position.clone().applyMatrix4(d.parent.matrixWorld);
  };

  const activeDescriptorList = (pool) => pool.descriptors
    .filter((d) => {
      if (!d.visible || !(d.intensity > 0.001)) return false;
      if (d.group && !d.group.visible) return false;
      let cur = d.parent;
      while (cur) {
        if (!cur.visible) return false;
        cur = cur.parent;
      }
      return true;
    })
    .map((d) => ({ pos: descriptorWorldPos(d), intensity: d.intensity, distance: d.distance, decay: d.decay }));

  const activePoolLightList = (pool) => pool.slots
    .filter((s) => s.light.intensity > 0)
    .map((s) => ({ pos: s.light.position.clone(), intensity: s.light.intensity, distance: s.light.distance, decay: s.light.decay }));

  // 2a. Out-of-range exclusion & influence-first ranking before priority.
  {
    assert.equal(computeLightInfluence(20, 28.0, 18, 2, DEFAULT_RANGE_MARGIN), null, 'bay light at 28m is excluded beyond 18m + 10m margin');
    assert.equal(computeLightInfluence(10, 42.8, 11, 2, DEFAULT_RANGE_MARGIN), null, 'shuttle light at 42.8m is excluded beyond 11m + 10m margin');
    const podLamp = computeLightInfluence(14, 3.82, 14, 2, DEFAULT_RANGE_MARGIN);
    const hallNear = computeLightInfluence(9, 8.74, 10, 2, DEFAULT_RANGE_MARGIN);
    const marginOnly = computeLightInfluence(20, 22.0, 18, 2, DEFAULT_RANGE_MARGIN);
    assert.equal(podLamp.inRange, 1);
    assert.equal(hallNear.inRange, 1);
    assert.equal(marginOnly.inRange, 0);
    assert.ok(podLamp.influence > hallNear.influence, 'closer/brighter pod lamp has higher influence than distant hall emitter');

    // Verify high-priority out-of-range light never beats low-priority in-range lamp.
    const miniScene = new THREE.Scene();
    const miniPool = new PointLightPool(miniScene, { size: 1 });
    const farHighPrio = miniPool.register({ position: [30, 2, 0], intensity: 50, distance: 18, priority: 10 });
    const nearLowPrio = miniPool.register({ position: [3, 2, 0], intensity: 10, distance: 14, priority: 1 });
    miniPool.update(0, new THREE.Vector3(0, 2, 0), { immediate: true });
    assert.equal(miniPool.slots[0].descriptor, nearLowPrio, 'nearby in-range lamp beats far high-priority light');
    assert.notEqual(miniPool.slots[0].descriptor, farHighPrio);

    // Verify slot reassignment across a large gap (> maxLerpDistance) snaps position instead of interpolating mid-air.
    const gapScene = new THREE.Scene();
    const gapPool = new PointLightPool(gapScene, { size: 1, maxLerpDistance: DEFAULT_MAX_LERP_DISTANCE, rangeMargin: 30 });
    const lampA = gapPool.register({ position: [0, 2, 0], intensity: 14, distance: 20, priority: 2 });
    const lampB = gapPool.register({ position: [25, 2, 0], intensity: 14, distance: 20, priority: 2 });
    gapPool.update(0, new THREE.Vector3(0, 2, 0), { immediate: true });
    assert.equal(gapPool.slots[0].descriptor, lampA);
    assert.equal(gapPool.slots[0].light.position.x, 0);
    lampA.visible = false;
    gapPool.update(0.016, new THREE.Vector3(0, 2, 0));
    assert.equal(gapPool.slots[0].descriptor, lampB);
    assert.equal(gapPool.slots[0].light.position.x, 25, 'large-gap reassignment snaps position immediately without flying across the room');
    assert.ok(gapPool.slots[0].light.intensity > 0 && gapPool.slots[0].light.intensity < lampB.intensity, 'reassigned large-gap lamp fades intensity cleanly from 0');
    console.log('PASS: influence-first ranking, out-of-range exclusion, and large-gap snap verified');
  }

  // 2b. Full synthetic actual station/vehicle/starship geometry selected-emitter & lighting parity tests.
  const scene = new THREE.Scene();
  const lightPool = new PointLightPool(scene, { size: DEFAULT_POOL_SIZE });
  assert.ok(lightPool.size <= 8, `Global pool size must be <= 8, got ${lightPool.size}`);

  const stationLights = new THREE.Group();
  const mats = makeStubMats();
  const trophyLight = lightPool.register({ position: [0, 1.85, 0], color: 0x8ef4ff, intensity: 0, distance: 4.8, decay: 2, priority: 2, group: stationLights });
  const evaLampLight = lightPool.register({ color: 0xffe6c0, intensity: 0, distance: 34, decay: 1.7, priority: 9, snap: true });

  const rb = new Builder();
  const room = buildRoom(scene, { builder: rb, mats, rng: rng(1337), lights: stationLights, lightPool });
  rb.finish(scene);

  const hb = new Builder();
  const beforeHallCount = lightPool.descriptors.length;
  buildHallway(scene, { builder: hb, mats, rng: rng(99), lights: stationLights, lightPool });
  const hallLights = lightPool.descriptors.slice(beforeHallCount);
  const beforePodCount = lightPool.descriptors.length;
  buildPod(scene, { builder: hb, mats, rng: rng(777), lights: stationLights, lightPool });
  const podLights = lightPool.descriptors.slice(beforePodCount);
  hb.finish(scene);

  const beforeShipCount = lightPool.descriptors.length;
  const ship = buildShip(scene, { builder: new Builder(), mats, rng: rng(2024), autoLoad: false, lightPool }, new THREE.Vector3(PAD.x, PAD.top + 1.3, PAD.z));
  const shuttleLights = lightPool.descriptors.slice(beforeShipCount);
  const rover = buildRover(scene, mats, new THREE.Vector3(8, -2.25, -22), { lightPool });
  const fx = new WeaponFx(scene, false, { lightPool });
  const pedestal = new TrophyPedestal(scene, { mats, light: trophyLight });
  const starship = buildStarship(scene, { mats, rng: rng(4040), lightPool }, { x: 0, y: 2400, z: 0 });
  const eva = new EvaSystem(starship, { mats, origin: { x: 0, y: 2400, z: 0 }, hatchLocal: { x: 8.6, y: -3, z: 4.55 }, scene, lampLight: evaLampLight });

  assert.equal(room.bayLights.length, 4, 'room registers 4 bay lights');
  assert.equal(hallLights.length, 3, 'hallway registers 3 emitters');
  assert.equal(podLights.length, 3, 'pod registers 2 ceiling lamps + 1 holo glow');
  assert.equal(shuttleLights.length, 2, 'shuttle registers 2 cabin lights');

  // Station Observation Bay: all 4 bay lights selected; distant pod/shuttle lights excluded; irradiance parity holds.
  const bayCam = new THREE.Vector3(0, 1.7, 0);
  lightPool.update(0, bayCam, { immediate: true });
  assert.deepEqual(countPointLights(scene), { total: DEFAULT_POOL_SIZE, visible: DEFAULT_POOL_SIZE }, 'surface boot keeps constant pool PointLight count');
  const baySelected = lightPool.slots.map((s) => s.descriptor).filter(Boolean);
  for (const l of room.bayLights) assert.ok(baySelected.includes(l), 'observation bay selects all 4 bay lights');
  for (const l of shuttleLights) assert.ok(!baySelected.includes(l), 'observation bay excludes distant parked shuttle lights');
  for (const l of podLights) assert.ok(!baySelected.includes(l), 'observation bay excludes distant pod lights');
  assert.ok(
    Math.abs(physicalIrradiance(bayCam, activePoolLightList(lightPool)) - physicalIrradiance(bayCam, activeDescriptorList(lightPool))) < 1e-6,
    'observation bay pooled irradiance matches unpooled physical lighting',
  );

  // Station Observation Pod: BOTH pod ceiling lamps (~3.8m), pod holo glow, and nearby hall emitter (~8.7m)
  // MUST be selected; out-of-range bay (18m radius) and parked shuttle (11m radius) lights MUST NOT steal slots.
  const zc = (HALL.z0 + HALL.z1) / 2;
  const podCam = new THREE.Vector3(POD.cx, 1.7, POD.cz);
  lightPool.update(0, podCam, { immediate: true });
  const podSelected = lightPool.slots.map((s) => s.descriptor).filter(Boolean);
  for (const l of podLights) assert.ok(podSelected.includes(l), 'station pod selects both pod ceiling lamps and holo glow');
  const nearHallLight = hallLights.reduce((best, l) => (
    l.position.distanceTo(podCam) < best.position.distanceTo(podCam) ? l : best
  ));
  assert.ok(podSelected.includes(nearHallLight), 'station pod selects nearby hallway emitter');
  for (const l of room.bayLights) assert.ok(!podSelected.includes(l), 'station pod excludes out-of-range bay lights');
  for (const l of shuttleLights) assert.ok(!podSelected.includes(l), 'station pod excludes out-of-range parked shuttle lights');
  assert.ok(
    Math.abs(physicalIrradiance(podCam, activePoolLightList(lightPool)) - physicalIrradiance(podCam, activeDescriptorList(lightPool))) < 1e-6,
    'station pod pooled irradiance matches unpooled physical lighting',
  );

  // Station Hallway midpoint: all 3 hallway emitters selected, parked shuttle lights excluded, irradiance parity holds.
  const hallCam = new THREE.Vector3((HALL.x0 + HALL.x1) / 2, 1.7, zc);
  lightPool.update(0, hallCam, { immediate: true });
  const hallSelected = lightPool.slots.map((s) => s.descriptor).filter(Boolean);
  for (const l of hallLights) assert.ok(hallSelected.includes(l), 'hallway midpoint selects all 3 hallway emitters');
  for (const l of shuttleLights) assert.ok(!hallSelected.includes(l), 'hallway midpoint excludes distant parked shuttle lights');
  assert.ok(
    Math.abs(physicalIrradiance(hallCam, activePoolLightList(lightPool)) - physicalIrradiance(hallCam, activeDescriptorList(lightPool))) < 1e-6,
    'hallway midpoint pooled irradiance matches unpooled physical lighting',
  );

  // Parked Shuttle on Landing Pad: both shuttle cabin lights selected, out-of-range station lights excluded, parity holds.
  const padCam = new THREE.Vector3(PAD.x, PAD.top + 1.7, PAD.z);
  lightPool.update(0, padCam, { immediate: true });
  const padSelected = lightPool.slots.map((s) => s.descriptor).filter(Boolean);
  for (const l of shuttleLights) assert.ok(padSelected.includes(l), 'landing pad selects both parked shuttle cabin lights');
  for (const l of room.bayLights) assert.ok(!padSelected.includes(l), 'landing pad excludes out-of-range bay lights');
  for (const l of podLights) assert.ok(!padSelected.includes(l), 'landing pad excludes out-of-range pod lights');
  assert.ok(
    Math.abs(physicalIrradiance(padCam, activePoolLightList(lightPool)) - physicalIrradiance(padCam, activeDescriptorList(lightPool))) < 1e-6,
    'landing pad pooled irradiance matches unpooled physical lighting',
  );

  // Rover outdoors with headlights on + weapon muzzle flash near camera: both dynamic emitters win slots.
  const roverCam = new THREE.Vector3(8, -0.5, -22);
  rover.headLight.intensity = 26;
  fx.discharge(roverCam.clone(), new THREE.Vector3(1, 0, 0), 'lance', 1);
  fx.update(0.016, true);
  lightPool.update(0.016, roverCam);
  const roverSelected = lightPool.slots.map((s) => s.descriptor).filter(Boolean);
  assert.ok(roverSelected.includes(rover.headLight), 'rover headlight wins pool slot when toggled on');
  assert.ok(roverSelected.includes(fx.light), 'weapon muzzle flash wins pool slot when discharged near camera');
  assert.deepEqual(countPointLights(scene), { total: DEFAULT_POOL_SIZE, visible: DEFAULT_POOL_SIZE }, 'rover/weapon keeps constant pool PointLight count');

  // Far surface (stationLights off, rover headlight on, weapon discharge)
  stationLights.visible = false;
  fx.discharge(new THREE.Vector3(200, 2, 0), new THREE.Vector3(1, 0, 0), 'lance', 1);
  fx.update(0.016, true);
  lightPool.update(0.016, new THREE.Vector3(200, 2, 0));
  assert.deepEqual(countPointLights(scene), { total: DEFAULT_POOL_SIZE, visible: DEFAULT_POOL_SIZE }, 'far surface keeps constant pool PointLight count');
  assert.ok(lightPool.slots.some((s) => s.descriptor === fx.light), 'far-surface weapon discharge wins pool slot');

  // Orbit (starship exterior visible, interior hidden, EVA lamp on)
  starship.group.visible = true;
  starship.interior.visible = false;
  ship.group.visible = false;
  eva.lampOn = true;
  const evaCam = new THREE.PerspectiveCamera();
  evaCam.position.set(0, 1200, 0);
  eva.update(0.016, 1, { active: true, camera: evaCam });
  lightPool.update(0.016, evaCam.position);
  assert.deepEqual(countPointLights(scene), { total: DEFAULT_POOL_SIZE, visible: DEFAULT_POOL_SIZE }, 'orbit keeps constant pool PointLight count');
  assert.ok(lightPool.slots.some((s) => s.descriptor === evaLampLight), 'EVA helmet lamp wins pool slot in orbit');

  // Starship interior ('aboard'): verify teleport from orbit (y=1200) -> starship (y=2400) with dt=0.016 (non-immediate)
  // snaps directly to starship coordinates without interpolating lights across the 1200m realm gap.
  eva.lampOn = false;
  eva.update(0.016, 1, { active: false, camera: evaCam });
  starship.interior.visible = true;
  const shipCam = new THREE.Vector3(0, 2400 + 1.7, 0);
  starship.update(0.016, shipCam, 'concourse', 1);
  lightPool.update(0.016, shipCam);
  assert.deepEqual(countPointLights(scene), { total: DEFAULT_POOL_SIZE, visible: DEFAULT_POOL_SIZE }, 'starship interior keeps constant pool PointLight count');
  const activeStarshipSlots = lightPool.slots.filter((s) => s.light.intensity > 0);
  assert.ok(activeStarshipSlots.length > 0, 'starship interior illuminates global pool slots');
  for (const s of activeStarshipSlots) {
    assert.ok(s.light.position.y > 2350, `starship light snapped directly to orbit realm (y=${s.light.position.y}), not interpolated across gap`);
  }
  assert.ok(pedestal.light === trophyLight, 'trophy pedestal uses global pool descriptor');
  assert.ok(ROOM.W > 0, 'room constants imported');
  console.log(`PASS: all realms and subsystems keep constant ${DEFAULT_POOL_SIZE}/${DEFAULT_POOL_SIZE} visible PointLights with selected-emitter lighting parity`);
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
