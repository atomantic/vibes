// Pure-Node Three.js tests for crystalline orbital asteroids and the Ibis-7
// pulse cannon / SpaceMiner targeting, fracture, resource harvest and reset.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { rng } = await import('../src/util.js');
const { buildSpace } = await import('../src/space.js');
const { SpaceMiner } = await import('../src/spaceMining.js');
const { Codex } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');

const mats = {
  rock: new THREE.MeshBasicMaterial(),
  hullDark: new THREE.MeshBasicMaterial(),
  screenBody: new THREE.MeshBasicMaterial(),
  frame: new THREE.MeshBasicMaterial(),
  redLamp: new THREE.MeshBasicMaterial(),
};

const scene = new THREE.Scene();
const space = buildSpace(scene, { mats, rng: rng(9001), floor: 480, ceiling: 1000 });

// 1. Crystalline asteroid distribution, Vespera moonlet, Halcyon comet & relay tagging
assert.equal(space.asteroids.length, 85, '70 medium + 8 large + 1 relay + 1 Vespera moonlet + 4 Vespera ore asteroids + 1 Halcyon comet');
assert.equal(space.crystalAsteroids.length, 22, '22 mineral-rich crystalline asteroids in the belt & Vespera orbit');
assert.equal(space.relay.userData.isRelay, true, 'derelict relay is protected from mining');
assert.equal(space.vespera.group.userData.isRelay, true, 'Vespera Shard moonlet is protected from mining');
assert.equal(space.halcyon.group.userData.isRelay, true, 'Cryo-Comet Halcyon is protected from mining');
const oreKinds = new Set(space.crystalAsteroids.map((a) => a.userData.ore.item));
assert.deepEqual([...oreKinds].sort(), ['beryl', 'quartz', 'sungold'], 'all three orbital crystal ores represented');
assert.equal(space.spireMesh?.isInstancedMesh, true, 'crystal spires are batched into an InstancedMesh');
assert.equal(space.spireMesh.count, 88, '88 crystal spire instances across 22 crystal asteroids');
assert.ok(space.crystalAsteroids.every((a) => a.userData.spireCount === 4), 'each crystal asteroid wears 4 glowing spires');

// 1b. Regression guard: orbital space stays batched under draw-call and mesh budgets
const layer0 = new THREE.Layers();
layer0.set(0);
const layer1 = new THREE.Layers();
layer1.set(1);
let totalMeshes = 0;
let normalPassDraws = 0;
let scenePassDraws = 0;
space.group.traverse((obj) => {
  if (!obj.isMesh) return;
  totalMeshes += 1;
  if (obj.layers.test(layer0)) normalPassDraws += 1;
  if (obj.layers.test(layer0) || obj.layers.test(layer1)) scenePassDraws += 1;
});
const worstCaseTwoPassDraws = normalPassDraws + scenePassDraws;
assert.ok(totalMeshes <= 27, `space.group should stay <= 27 meshes (got ${totalMeshes})`);
assert.ok(worstCaseTwoPassDraws <= 45, `worst-case two-pass draw calls should stay <= 45 (got ${worstCaseTwoPassDraws})`);
assert.ok(space.rockBatches.every((b) => b.isInstancedMesh && b.layers.test(layer0)), 'asteroid rock batches stay on layer 0 for toon outlines');

// 1c. updateAsteroids skips instance matrix uploads when space.group.visible is false
space.group.visible = false;
const prevRockVersions = space.rockBatches.map((b) => b.instanceMatrix.version);
const prevSpireVersion = space.spireMesh.instanceMatrix.version;
space.updateAsteroids(1 / 30);
assert.deepEqual(
  space.rockBatches.map((b) => b.instanceMatrix.version),
  prevRockVersions,
  'skips rock instanceMatrix uploads when space.group is hidden',
);
assert.equal(space.spireMesh.instanceMatrix.version, prevSpireVersion, 'skips spire instanceMatrix uploads when space.group is hidden');
space.group.visible = true;

// 1d. Fixed-seed deterministic equivalence: every asteroid's position, collision
// radius, rotation, spin, and per-instance rock stretch match the original
// pre-instancing shared-RNG stream for seed 9001.
{
  const refRng = rng(9001);
  const floor = 480;
  const ceiling = 1000;
  const expected = [];
  const pushRef = (radius, x, y, z) => {
    const sx = refRng.range(0.7, 1.4);
    const sy = refRng.range(0.6, 1.2);
    const sz = refRng.range(0.7, 1.4);
    const rot = [refRng.range(0, 6), refRng.range(0, 6), refRng.range(0, 6)];
    const spin = [refRng.range(-0.1, 0.1), refRng.range(-0.1, 0.1), refRng.range(-0.1, 0.1)];
    expected.push({ pos: [x, y, z], r: radius * 1.3, rot, spin, scale: [radius * sx, radius * sy, radius * sz] });
  };
  for (let i = 0; i < 70; i++) {
    const a = refRng.range(0, Math.PI * 2), d = refRng.range(80, 700);
    pushRef(refRng.range(5, 22), Math.cos(a) * d, refRng.range(floor, ceiling), Math.sin(a) * d);
  }
  for (let i = 0; i < 8; i++) {
    const a = refRng.range(0, Math.PI * 2), d = refRng.range(200, 650);
    pushRef(refRng.range(40, 85), Math.cos(a) * d, refRng.range(floor + 100, ceiling), Math.sin(a) * d);
  }
  expected.push({ pos: [260, floor + 220, -340], r: 18, rot: [0.4, 0.3, 0.2], spin: [0.02, 0.05, 0], scale: null });
  expected.push({ pos: [-340, floor + 800, -280], r: 56, rot: [0, 0, 0], spin: [0, 0.015, 0], scale: null });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.5;
    pushRef(11 + (i % 2) * 3, -340 + Math.cos(a) * 105, floor + 800 + (i % 2 === 0 ? 18 : -16), -280 + Math.sin(a) * 105);
  }
  expected.push({ pos: [420, floor + 1200, -360], r: 44, rot: [0, 0, 0], spin: [0.01, 0.022, 0.008], scale: null });

  assert.equal(space.asteroids.length, expected.length, 'expected 85 deterministic space entries');
  for (let i = 0; i < expected.length; i++) {
    const a = space.asteroids[i];
    const exp = expected[i];
    assert.deepEqual([a.position.x, a.position.y, a.position.z], exp.pos, `asteroid[${i}] position matches fixed-seed stream`);
    assert.equal(a.userData.r, exp.r, `asteroid[${i}] collision radius matches fixed-seed stream`);
    assert.deepEqual([a.rotation.x, a.rotation.y, a.rotation.z], exp.rot, `asteroid[${i}] rotation matches fixed-seed stream`);
    assert.deepEqual([a.userData.spin.x, a.userData.spin.y, a.userData.spin.z], exp.spin, `asteroid[${i}] spin matches fixed-seed stream`);
  }

  // Pinned seed-9001 snapshots (first/last medium belt, first/last large belt, first/last Vespera ore)
  const near = (actual, target, msg) => assert.ok(Math.abs(actual - target) < 1e-12, `${msg} (${actual} vs ${target})`);
  const checkSnap = (idx, snap) => {
    const a = space.asteroids[idx];
    near(a.position.x, snap.pos[0], `snap[${idx}].pos.x`);
    near(a.position.y, snap.pos[1], `snap[${idx}].pos.y`);
    near(a.position.z, snap.pos[2], `snap[${idx}].pos.z`);
    near(a.userData.r, snap.r, `snap[${idx}].r`);
    near(a.rotation.x, snap.rot[0], `snap[${idx}].rot.x`);
    near(a.rotation.y, snap.rot[1], `snap[${idx}].rot.y`);
    near(a.rotation.z, snap.rot[2], `snap[${idx}].rot.z`);
    near(a.userData.spin.x, snap.spin[0], `snap[${idx}].spin.x`);
    near(a.userData.spin.y, snap.spin[1], `snap[${idx}].spin.y`);
    near(a.userData.spin.z, snap.spin[2], `snap[${idx}].spin.z`);
  };
  checkSnap(0, {
    pos: [229.94203764952474, 689.0512317232788, -253.22121220454332],
    r: 18.19589288039133,
    rot: [1.0014409613795578, 2.908042862545699, 5.331843385007232],
    spin: [-0.04168871236033738, 0.05071556367911398, 0.019319045823067427],
  });
  checkSnap(70, {
    pos: [-290.5968047989778, 629.9734531110153, 43.3544068369728],
    r: 79.01834823016543,
    rot: [1.6469822097569704, 1.4347062762826681, 5.226613868493587],
    spin: [-0.030939148552715776, -0.03508787681348623, 0.0014663204085081788],
  });
  checkSnap(80, {
    pos: [-247.85383100151086, 1298, -229.66031844655868],
    r: 14.3,
    rot: [1.74121117265895, 4.642604535911232, 2.244036194868386],
    spin: [-0.02938985214568675, -0.059775979910045865, -0.02341761128045619],
  });

  // Verify rock instance matrix carries the per-asteroid axis stretch directly
  // (instanceMatrix is stored in Float32Array, so allow Float32 precision).
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  space.rockBatches[0].getMatrixAt(0, m);
  m.decompose(p, q, s);
  assert.ok(Math.abs(s.x - expected[0].scale[0]) < 1e-5, `rockBatches[0][0].scale.x (${s.x} vs ${expected[0].scale[0]})`);
  assert.ok(Math.abs(s.y - expected[0].scale[1]) < 1e-5, `rockBatches[0][0].scale.y (${s.y} vs ${expected[0].scale[1]})`);
  assert.ok(Math.abs(s.z - expected[0].scale[2]) < 1e-5, `rockBatches[0][0].scale.z (${s.z} vs ${expected[0].scale[2]})`);
}

// 2. Targeting lock, twin pulse cannon fire, asteroid crack & Field Pack harvest
const codex = new Codex();
codex.persist = false;
const pack = new Pack(codex);
const events = [];
const harvests = [];
const miner = new SpaceMiner(scene, {
  space,
  pack,
  onEvent: (ev, data) => events.push({ ev, data }),
  onHarvest: (deposited, a) => harvests.push({ deposited, asteroid: a }),
});

// Position a mock shuttle 140 m directly behind the first crystalline asteroid facing it
const targetAst = space.crystalAsteroids[0];
const shuttleGroup = new THREE.Group();
shuttleGroup.position.copy(targetAst.position).add(new THREE.Vector3(-140, 0, 0));
shuttleGroup.updateMatrixWorld(true);
const shuttle = {
  group: shuttleGroup,
  get forward() { return new THREE.Vector3(1, 0, 0).applyQuaternion(this.group.quaternion); },
};

const locked = miner.findTarget(shuttle.group.position, shuttle.forward);
assert.ok(locked && locked.asteroid === targetAst, 'locks onto crystalline asteroid ahead');
assert.equal(locked.isCrystal, true);

// Aiming straight at the derelict relay must never lock onto it
const relayShuttle = {
  group: new THREE.Group(),
  forward: new THREE.Vector3(1, 0, 0),
};
relayShuttle.group.position.copy(space.relay.position).add(new THREE.Vector3(-90, 0, 0));
relayShuttle.group.updateMatrixWorld(true);
const relayLock = miner.findTarget(relayShuttle.group.position, relayShuttle.forward);
assert.ok(!relayLock || relayLock.asteroid !== space.relay, 'never targets derelict relay');

// Fire until the crystalline asteroid shatters
const expectedItem = targetAst.userData.ore.item;
const expectedQty = targetAst.userData.ore.yield[expectedItem];
const expectedFerrite = targetAst.userData.ore.yield.ferrite;
for (let i = 0; i < 60 && !targetAst.userData.cracked; i++) {
  miner.update(1 / 30, { active: true, firing: true, shuttle });
}

assert.equal(targetAst.userData.cracked, true, 'crystalline asteroid cracked by twin pulse cannons');
assert.equal(targetAst.visible, false, 'cracked asteroid hides cleanly');
assert.equal(miner.crackedCount, 1);
assert.equal(pack.count(expectedItem), expectedQty, `deposited ${expectedQty} ${expectedItem} into Field Pack`);
assert.equal(pack.count('ferrite'), expectedFerrite, `deposited ${expectedFerrite} ferrite into Field Pack`);
assert.ok(events.some((e) => e.ev === 'cannon'), 'cannon event fired');
assert.ok(events.some((e) => e.ev === 'asteroidCrack'), 'asteroidCrack event fired');
assert.equal(harvests.length, 1, 'onHarvest fired once');
assert.ok(miner.shardMesh.count > 0 && miner.ringMesh.count > 0, 'fracture shards and shockwave ring spawned');

const instMat = new THREE.Matrix4();
const instPos = new THREE.Vector3();
const instQuat = new THREE.Quaternion();
const instScale = new THREE.Vector3();
const instanceScaleMag = (mesh, idx) => {
  mesh.getMatrixAt(idx, instMat);
  instMat.decompose(instPos, instQuat, instScale);
  return instScale.length();
};

space.updateAsteroids(1 / 30);
assert.equal(instanceScaleMag(space.rockBatches[0], 0), 0, 'cracked asteroid rock instance collapses to zero scale');
for (let k = 0; k < 4; k++) {
  assert.equal(instanceScaleMag(space.spireMesh, k), 0, `cracked asteroid spire instance ${k} collapses to zero scale`);
}

// Relay remains immune even if bolts pass right through it
const prevVisible = space.relay.visible;
for (let i = 0; i < 20; i++) miner.update(1 / 30, { active: true, firing: true, shuttle: relayShuttle });
assert.equal(space.relay.visible, prevVisible, 'derelict relay is never damaged by pulse cannon');

// 3. Reset restores every cracked asteroid and clears active FX
miner.reset();
assert.equal(targetAst.userData.cracked, false, 'reset restores cracked flag');
assert.equal(targetAst.visible, true, 'reset restores asteroid visibility');
assert.equal(targetAst.userData.hp, targetAst.userData.maxHp, 'reset restores asteroid HP');
assert.ok(instanceScaleMag(space.rockBatches[0], 0) > 0, 'reset immediately restores rock instance transform');
for (let k = 0; k < 4; k++) {
  assert.ok(instanceScaleMag(space.spireMesh, k) > 0, `reset immediately restores spire instance ${k} transform`);
}
assert.equal(miner.crackedCount, 0);
assert.equal(miner.boltMesh.count, 0);
assert.equal(miner.shardMesh.count, 0);
assert.equal(miner.ringMesh.count, 0);

// 4. NMS Phase Mining Laser Beam mode: +50% bonus crystal yield + Tritium pulse refill
let pulseRefilled = 0;
shuttle.refillPulse = (amt) => { pulseRefilled += amt; };
assert.equal(miner.toggleWeapon(), 'beam', 'toggles from pulse cannon to phase mining beam');
const beforeBeam = pack.count(expectedItem);
for (let i = 0; i < 90 && !targetAst.userData.cracked; i++) {
  miner.update(1 / 30, { active: true, firing: true, shuttle });
}
assert.equal(targetAst.userData.cracked, true, 'Phase Mining Beam fractures crystal asteroid');
assert.equal(pack.count(expectedItem) - beforeBeam, Math.round(expectedQty * 1.5), 'Phase Beam yields +50% bonus crystal ore');
assert.ok(pulseRefilled >= 0.4, 'fracturing crystal asteroid recharges Pulse Engine fuel');
console.log('spaceMining: pulse cannon, phase mining beam, Tritium fuel & asteroid harvest passed');

console.log('spaceMining: crystalline asteroid & pulse cannon tests passed');

// 5. A missile that leaves an asteroid intact produces a ring and no hit event.
const missileAsteroid = new THREE.Group();
missileAsteroid.position.set(70, 0, 0);
missileAsteroid.userData = { r: 5, hp: 4, maxHp: 4 };
const missileEvents = [];
const missileMiner = new SpaceMiner(scene, {
  space: { asteroids: [missileAsteroid] },
  onEvent: (ev) => missileEvents.push(ev),
});
missileMiner.setShipSpec({ missiles: [[7.5, 0, 0]] });
const missileShuttle = { group: new THREE.Group(), forward: shuttle.forward };
missileMiner.update(0.25, { active: true, missile: true, shuttle: missileShuttle });
assert.equal(missileAsteroid.userData.hp, 1, 'one missile deals three damage');
assert.equal(missileAsteroid.visible, true, 'surviving asteroid stays visible');
assert.equal(missileAsteroid.userData.hitFlash, undefined, 'missile does not flash the asteroid');
assert.deepEqual(missileEvents, ['missile'], 'surviving missile hit has no asteroidHit event');
assert.ok(missileMiner.ringMesh.count > 0, 'missile impact creates a ring');
assert.equal(missileMiner.shardMesh.count, 0, 'surviving missile hit creates no shards');
console.log('spaceMining: missile impact on a surviving asteroid passed');

// 6. Zero-delta guard, dirty-only batch uploads, and distance/frustum-tiered camera updates
{
  const makeCam = (pos, target, fov = 70) => {
    const cam = new THREE.PerspectiveCamera(fov, 16 / 9, 0.1, 4000);
    cam.position.set(pos[0], pos[1], pos[2]);
    cam.lookAt(target[0], target[1], target[2]);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    return cam;
  };
  const snapshotVersions = (sp) => ({
    rocks: sp.rockBatches.map((b) => b.instanceMatrix.version),
    spires: sp.spireMesh.instanceMatrix.version,
  });
  const totalVersionDelta = (before, after) => {
    let sum = after.spires - before.spires;
    for (let i = 0; i < before.rocks.length; i++) sum += after.rocks[i] - before.rocks[i];
    return sum;
  };

  const tScene = new THREE.Scene();
  const tSpace = buildSpace(tScene, { mats, rng: rng(9001), floor: 480, ceiling: 1000 });
  const tMiner = new SpaceMiner(tScene, { space: tSpace });

  // 6a. Zero-delta fast path right after init produces 0 uploads
  const vInit = snapshotVersions(tSpace);
  const rotBeforeZero = tSpace.asteroids[0].rotation.y;
  const relayRotBeforeZero = tSpace.relay.rotation.y;
  tSpace.updateAsteroids(0);
  assert.equal(totalVersionDelta(vInit, snapshotVersions(tSpace)), 0, 'updateAsteroids(0) after init performs 0 instanceMatrix uploads');
  assert.equal(tSpace.asteroids[0].rotation.y, rotBeforeZero, 'updateAsteroids(0) does not rotate asteroids');
  assert.equal(tSpace.relay.rotation.y, relayRotBeforeZero, 'updateAsteroids(0) does not rotate relay');

  // Also 0 uploads after an active frame
  tSpace.updateAsteroids(1 / 60);
  const vAfterActive = snapshotVersions(tSpace);
  tSpace.updateAsteroids(0);
  assert.equal(totalVersionDelta(vAfterActive, snapshotVersions(tSpace)), 0, 'updateAsteroids(0) after active frame performs 0 instanceMatrix uploads');

  // 6b. Direct proxy mutation + dt=0 uploads ONLY the affected batch (and spires only if crystalline)
  // Asteroid 1 is a non-crystal medium asteroid (batch 1); asteroid 0 is a crystal medium asteroid (batch 0).
  const plainAst = tSpace.asteroids[1];
  assert.equal(plainAst.userData.ore, null, 'asteroid[1] is a plain non-crystal rock');
  plainAst.scale.setScalar(1.07);
  const vBeforePlain = snapshotVersions(tSpace);
  tSpace.updateAsteroids(0);
  const vAfterPlain = snapshotVersions(tSpace);
  assert.equal(vAfterPlain.rocks[1] - vBeforePlain.rocks[1], 1, 'direct plain proxy scale mutation uploads only batch 1');
  for (let i = 0; i < vBeforePlain.rocks.length; i++) {
    if (i !== 1) assert.equal(vAfterPlain.rocks[i], vBeforePlain.rocks[i], `batch ${i} stays clean on plain asteroid[1] mutation`);
  }
  assert.equal(vAfterPlain.spires, vBeforePlain.spires, 'spireMesh stays clean on plain asteroid mutation');
  plainAst.scale.setScalar(1);
  tSpace.updateAsteroids(0);

  // 6c. Camera facing away from the belt throttles to ~6 Hz and catches up rotation accurately
  const awayCam = makeCam([0, -500, 0], [0, -1500, 0]);
  const dt = 1 / 60;
  const startRot = tSpace.asteroids[0].rotation.clone();
  const spin0 = tSpace.asteroids[0].userData.spin;
  const relayStartRot = tSpace.relay.rotation.y;
  const vBeforeAway = snapshotVersions(tSpace);
  let zeroUploadAwayFrames = 0;
  for (let f = 0; f < 60; f++) {
    const vf0 = snapshotVersions(tSpace);
    tSpace.updateAsteroids(dt, { camera: awayCam });
    if (totalVersionDelta(vf0, snapshotVersions(tSpace)) === 0) zeroUploadAwayFrames += 1;
  }
  const awayUploads = totalVersionDelta(vBeforeAway, snapshotVersions(tSpace));
  assert.ok(zeroUploadAwayFrames >= 50, `off-screen camera skips uploads on >=50/60 frames (got ${zeroUploadAwayFrames}/60)`);
  assert.ok(awayUploads <= 70, `off-screen camera reduces uploads/sec from 420 to <=70 (got ${awayUploads})`);
  assert.ok(
    Math.abs((tSpace.relay.rotation.y - relayStartRot) - tSpace.relay.userData.spin.y * (60 * dt)) < 1e-9,
    'non-instanced relay keeps rotating smoothly on every active frame while instanced asteroids throttle',
  );
  // Looking back at the belt wakes asteroids and catches up accumulated dt accurately
  const lookAtAst0 = makeCam([tSpace.asteroids[0].position.x, tSpace.asteroids[0].position.y, tSpace.asteroids[0].position.z + 100], [
    tSpace.asteroids[0].position.x, tSpace.asteroids[0].position.y, tSpace.asteroids[0].position.z,
  ]);
  tSpace.updateAsteroids(dt, { camera: lookAtAst0 });
  const totalElapsed = 61 * dt;
  assert.ok(
    Math.abs((tSpace.asteroids[0].rotation.x - startRot.x) - spin0.x * totalElapsed) < 1e-9,
    'throttled asteroid catches up rotation.x accurately using accumulated dt',
  );
  assert.ok(
    Math.abs((tSpace.asteroids[0].rotation.y - startRot.y) - spin0.y * totalElapsed) < 1e-9,
    'throttled asteroid catches up rotation.y accurately using accumulated dt',
  );
  assert.ok(
    Math.abs((tSpace.asteroids[0].rotation.z - startRot.z) - spin0.z * totalElapsed) < 1e-9,
    'throttled asteroid catches up rotation.z accurately using accumulated dt',
  );

  // 6d. Distant in-view camera throttles to ~15 Hz (substantially fewer than 420 uploads/sec)
  const farCam = makeCam([0, 740, 2200], [0, 740, 0]);
  tSpace.updateAsteroids(dt, { camera: farCam }); // establish inView state
  const vBeforeFar = snapshotVersions(tSpace);
  let zeroUploadFarFrames = 0;
  for (let f = 0; f < 60; f++) {
    const vf0 = snapshotVersions(tSpace);
    tSpace.updateAsteroids(dt, { camera: farCam });
    if (totalVersionDelta(vf0, snapshotVersions(tSpace)) === 0) zeroUploadFarFrames += 1;
  }
  const farUploads = totalVersionDelta(vBeforeFar, snapshotVersions(tSpace));
  assert.ok(zeroUploadFarFrames >= 40, `distant in-view camera skips uploads on >=40/60 frames (got ${zeroUploadFarFrames}/60)`);
  assert.ok(farUploads <= 140, `distant in-view camera reduces uploads/sec from 420 to <=140 (got ${farUploads})`);

  // 6e. SpaceMiner hit-flash, fracture, and 45s respawn update immediately even while throttled off-screen or at dt=0
  const cryAst = tSpace.crystalAsteroids[0];
  const tShuttleGroup = new THREE.Group();
  tShuttleGroup.position.copy(cryAst.position).add(new THREE.Vector3(-120, 0, 0));
  tShuttleGroup.updateMatrixWorld(true);
  const tShuttle = {
    group: tShuttleGroup,
    get forward() { return new THREE.Vector3(1, 0, 0).applyQuaternion(this.group.quaternion); },
  };
  // Prime off-screen throttling so next frame would normally skip
  tSpace.updateAsteroids(dt, { camera: awayCam });
  // Beam hit triggers hitFlash + scale pulse (beam ticks every 0.16s, hitFlash lasts 0.14s)
  tMiner.toggleWeapon(); // beam
  for (let i = 0; i < 3; i++) {
    tMiner.update(0.06, { active: true, firing: true, shuttle: tShuttle });
  }
  assert.ok(cryAst.userData.hitFlash > 0, 'beam hit triggers hitFlash');
  assert.ok(cryAst.scale.x > 1, 'hitFlash pulses asteroid scale above 1');
  const vBeforeFlash = snapshotVersions(tSpace);
  tSpace.updateAsteroids(dt, { camera: awayCam });
  const vAfterFlash = snapshotVersions(tSpace);
  assert.equal(vAfterFlash.rocks[0] - vBeforeFlash.rocks[0], 1, 'hit-flash updates rock batch immediately even while off-screen');
  assert.equal(vAfterFlash.spires - vBeforeFlash.spires, 1, 'hit-flash updates spireMesh immediately even while off-screen');
  for (let i = 1; i < vBeforeFlash.rocks.length; i++) {
    assert.equal(vAfterFlash.rocks[i], vBeforeFlash.rocks[i], `unaffected rock batch ${i} skips upload during off-screen hit-flash`);
  }

  // Fracture the crystal asteroid and verify dt=0 reflects it immediately
  for (let i = 0; i < 60 && !cryAst.userData.cracked; i++) {
    tMiner.update(0.1, { active: true, firing: true, shuttle: tShuttle });
  }
  assert.equal(cryAst.userData.cracked, true, 'crystal asteroid fractured');
  const vBeforeCrack = snapshotVersions(tSpace);
  tSpace.updateAsteroids(0);
  const vAfterCrack = snapshotVersions(tSpace);
  assert.equal(vAfterCrack.rocks[0] - vBeforeCrack.rocks[0], 1, 'fracture updates rock batch immediately at dt=0');
  assert.equal(vAfterCrack.spires - vBeforeCrack.spires, 1, 'fracture updates spireMesh immediately at dt=0');
  assert.equal(instanceScaleMag(tSpace.rockBatches[0], 0), 0, 'fractured rock collapses to zero scale at dt=0');
  for (let k = 0; k < 4; k++) {
    assert.equal(instanceScaleMag(tSpace.spireMesh, k), 0, `fractured spire ${k} collapses to zero scale at dt=0`);
  }

  // 45-second respawn restores rock and spires immediately even while throttled off-screen
  tMiner.update(45.1, { active: false });
  assert.equal(cryAst.userData.cracked, false, 'asteroid respawns after 45s');
  assert.equal(cryAst.visible, true, 'respawned asteroid becomes visible');
  const vBeforeRespawn = snapshotVersions(tSpace);
  tSpace.updateAsteroids(dt, { camera: awayCam });
  const vAfterRespawn = snapshotVersions(tSpace);
  assert.equal(vAfterRespawn.rocks[0] - vBeforeRespawn.rocks[0], 1, 'respawn updates rock batch immediately while off-screen');
  assert.equal(vAfterRespawn.spires - vBeforeRespawn.spires, 1, 'respawn updates spireMesh immediately while off-screen');
  assert.ok(instanceScaleMag(tSpace.rockBatches[0], 0) > 0, 'respawned rock matrix restored immediately');
  for (let k = 0; k < 4; k++) {
    assert.ok(instanceScaleMag(tSpace.spireMesh, k) > 0, `respawned spire ${k} matrix restored immediately`);
  }
  console.log('spaceMining: zero-delta guard, dirty tracking & tiered camera updates passed');
}
