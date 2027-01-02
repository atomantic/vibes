// Pure-Node unit tests for Roaming Aerial Sentinel Patrols (src/patrols.js)
// and their integration with cover.js, breach.js, and visorScan.js.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const {
  SentinelPatrols,
  PATROL_ROUTES,
  PATROL_MAX_HP,
  PATROL_UPLINK_SECONDS,
  PATROL_BLIND_SECONDS,
  PATROL_RESPAWN_SECONDS,
  PATROL_CONE_RANGE,
  PATROL_CONE_HALF_ANGLE,
  PATROL_MIN_CLEARANCE,
  PATROL_SAFE_ZONE_RADIUS,
  buildPatrolCurve,
  computePatrolKinematics,
  isPointInSearchlightCone,
  hasLineOfSight,
} = await import('../src/patrols.js');
const { BreachDeck } = await import('../src/breach.js');
const { VisorScanner, BIO_TOTAL } = await import('../src/visorScan.js');
const { clamp } = await import('../src/util.js');

// 1. Route layout: 3 non-overlapping outer-basin circuits clearing Kestrel Outpost
//    and synthetic mesa peaks by >= 18 m.
assert.equal(PATROL_ROUTES.length, 3, 'three deterministic patrol routes authored');
const routeBounds = PATROL_ROUTES.map((route) => {
  const xs = route.waypoints.map(([x]) => x);
  const zs = route.waypoints.map(([, z]) => z);
  return { id: route.id, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
});
for (let i = 0; i < routeBounds.length; i++) {
  for (let j = i + 1; j < routeBounds.length; j++) {
    const a = routeBounds[i], b = routeBounds[j];
    const overlapX = a.minX <= b.maxX && a.maxX >= b.minX;
    const overlapZ = a.minZ <= b.maxZ && a.maxZ >= b.minZ;
    assert.ok(!(overlapX && overlapZ), `routes ${a.id} and ${b.id} bounding boxes do not overlap`);
  }
}

// Synthetic tall mesa placed directly beneath route 0's path to verify >= 18 m clearance
const syntheticMesa = (x, z) => (Math.hypot(x + 155, z + 22) < 25 ? 24 : -Infinity);
const flatGround = () => -2.5;

for (const route of PATROL_ROUTES) {
  const curve = buildPatrolCurve(route, { ground: flatGround, mesaTop: syntheticMesa });
  const length = curve.getLength();
  assert.ok(length > 120, `route ${route.id} has substantial closed length`);
  let prevPos = null;
  let prevLean = null;
  const steps = 120;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const kin = computePatrolKinematics(curve, u, route.speed, length);
    const distOrigin = Math.hypot(kin.pos.x, kin.pos.z);
    const distOutpost = Math.hypot(kin.pos.x + 4, kin.pos.z + 33);
    assert.ok(distOrigin >= PATROL_SAFE_ZONE_RADIUS, `${route.id} clears central safe zone`);
    assert.ok(distOutpost >= PATROL_SAFE_ZONE_RADIUS, `${route.id} clears Kestrel Outpost`);

    const surface = Math.max(flatGround(kin.pos.x, kin.pos.z), syntheticMesa(kin.pos.x, kin.pos.z));
    assert.ok(
      kin.pos.y - surface >= PATROL_MIN_CLEARANCE,
      `${route.id} at u=${u.toFixed(2)} clears ground/mesa by >= ${PATROL_MIN_CLEARANCE} m (got ${(kin.pos.y - surface).toFixed(2)} m)`,
    );

    // Banking formula verification: lean = clamp(atan(v^2 * bend / 9.8), -0.35, 0.35)
    const expectedLean = clamp(Math.atan((route.speed * route.speed * kin.bend) / 9.8), -0.35, 0.35);
    assert.ok(Math.abs(kin.lean - expectedLean) < 1e-9, 'banking lean matches curvature formula');
    assert.ok(kin.lean >= -0.35 && kin.lean <= 0.35, 'banking lean stays clamped within [-0.35, 0.35]');

    if (prevPos) {
      const stepDist = kin.pos.distanceTo(prevPos);
      assert.ok(stepDist < (length / steps) * 1.6, `${route.id} position is continuous at u=${u.toFixed(2)}`);
      assert.ok(Math.abs(kin.lean - prevLean) < 0.12, `${route.id} banking roll is smooth at u=${u.toFixed(2)}`);
    }
    prevPos = kin.pos.clone();
    prevLean = kin.lean;
  }
  // Seam continuity between u=0 and u=1
  const k0 = computePatrolKinematics(curve, 0, route.speed, length);
  const k1 = computePatrolKinematics(curve, 1, route.speed, length);
  assert.ok(k0.pos.distanceTo(k1.pos) < 1e-4, `${route.id} closes seamlessly at u=0/1`);
  assert.ok(Math.abs(k0.lean - k1.lean) < 1e-4, `${route.id} banking closes seamlessly at u=0/1`);
}

// 2. Scene graph invariants: zero dynamic PointLights/SpotLights, layer 0 hull, layer 1 additive cone
const scene = new THREE.Scene();
const events = [];
const patrols = new SentinelPatrols(scene, {
  ground: flatGround,
  mesaTop: syntheticMesa,
  onEvent: (ev, data) => events.push({ ev, data }),
});

let lightCount = 0;
patrols.group.traverse((obj) => {
  if (obj.isPointLight || obj.isSpotLight) lightCount += 1;
});
assert.equal(lightCount, 0, 'zero extra PointLights or SpotLights added');
for (const d of patrols.drones) {
  assert.equal(d.coneMesh.layers.test({ mask: 1 << 1 }), true, 'searchlight cone is on layer 1');
  assert.equal(d.coneMat.blending, THREE.AdditiveBlending, 'searchlight cone uses additive blending');
  assert.equal(d.coneMat.depthWrite, false, 'searchlight cone disables depthWrite');
}

// 3. Cone intersection & LOS occlusion math
{
  const origin = new THREE.Vector3(0, 20, 0);
  const dir = new THREE.Vector3(0, -1, 0);
  const insidePt = new THREE.Vector3(2, 4, 1);
  const outsideAnglePt = new THREE.Vector3(16, 4, 0);
  const outsideRangePt = new THREE.Vector3(0, -40, 0);

  assert.equal(isPointInSearchlightCone(origin, dir, insidePt).inside, true, 'point inside cone detected');
  assert.equal(isPointInSearchlightCone(origin, dir, outsideAnglePt).inside, false, 'point outside half-angle rejected');
  assert.equal(
    isPointInSearchlightCone(origin, dir, outsideRangePt, { range: PATROL_CONE_RANGE, halfAngle: PATROL_CONE_HALF_ANGLE }).inside,
    false,
    'point beyond cone range rejected',
  );

  const mesaCover = [{ zone: 'outdoors', x: 0, z: 0, r: 4, y0: 0, y1: 12 }];
  assert.equal(hasLineOfSight(origin, new THREE.Vector3(0, 2, 0), { obstacles: [] }), true, 'unobstructed LOS passes');
  assert.equal(hasLineOfSight(origin, new THREE.Vector3(0, 2, 0), { obstacles: mesaCover }), false, 'mesa cover blocks LOS via cover.js');
  assert.equal(
    hasLineOfSight(new THREE.Vector3(0, 5, 0), new THREE.Vector3(20, 5, 0), { ground: (x) => (x > 8 && x < 12 ? 9 : 0) }),
    false,
    'terrain ridge blocks LOS',
  );
}

// 4. Deterministic sweep -> pause -> double-back -> sweep cadence
{
  const d0 = patrols.drones[0];
  assert.equal(d0.state, 'sweep');
  for (let i = 0; i < 120; i++) patrols.update(0.1, i * 0.1, { visible: true, enabled: false });
  assert.equal(d0.state, 'pause', 'drone enters pause after sweep duration');
  for (let i = 0; i < 25; i++) patrols.update(0.1, 12 + i * 0.1, { visible: true, enabled: false });
  assert.equal(d0.state, 'double-back', 'drone enters double-back after pause');
  for (let i = 0; i < 32; i++) patrols.update(0.1, 15 + i * 0.1, { visible: true, enabled: false });
  assert.equal(d0.state, 'sweep', 'drone returns to sweep after double-back');
}

// 5. Stealth detection: standing vs crouching fill rate, cover LOS decay, and 3.5 s alert -> raid trigger
patrols.reset();
events.length = 0;
{
  const d0 = patrols.drones[0];
  const spotInBeam = () => d0.opticPos.clone().addScaledVector(d0.beamDir, 18);

  // Standing in beam for 0.5 s (10 × 0.05 s steps)
  let playerStand = spotInBeam();
  for (let i = 0; i < 10; i++) {
    playerStand = spotInBeam();
    patrols.update(0.05, (i + 1) * 0.05, { visible: true, enabled: true, playerPos: playerStand, playerEyePos: playerStand, crouching: false, obstacles: [] });
  }
  assert.equal(d0.state, 'suspicious', 'player in cone triggers suspicious state');
  const standSusp = d0.suspicion;
  assert.ok(events.some((e) => e.ev === 'sonar'), 'rising sonar cue fires on suspicion');
  assert.equal(patrols.getHudState()?.state, 'suspicious', 'HUD reports suspicious meter');

  // Compare with crouching in beam for 0.5 s from fresh reset
  patrols.reset();
  let playerCrouch = spotInBeam();
  for (let i = 0; i < 10; i++) {
    playerCrouch = spotInBeam();
    patrols.update(0.05, (i + 1) * 0.05, { visible: true, enabled: true, playerPos: playerCrouch, playerEyePos: playerCrouch, crouching: true, obstacles: [] });
  }
  assert.equal(d0.state, 'suspicious', 'crouching player in cone still triggers suspicion');
  assert.ok(d0.suspicion < standSusp, `crouching fills suspicion slower (${d0.suspicion.toFixed(3)} < ${standSusp.toFixed(3)})`);

  // Break LOS behind cover -> suspicion decays back to sweep
  const coverPos = d0.opticPos.clone().lerp(playerCrouch, 0.5);
  const rockCover = [{ zone: 'outdoors', x: coverPos.x, z: coverPos.z, r: 5, y0: coverPos.y - 5, y1: coverPos.y + 5 }];
  for (let i = 0; i < 20; i++) {
    patrols.update(0.1, 1 + i * 0.1, { visible: true, enabled: true, playerPos: playerCrouch, playerEyePos: playerCrouch, crouching: true, obstacles: rockCover });
  }
  assert.equal(d0.state, 'sweep', 'breaking LOS behind cover decays suspicion back to sweep');
  assert.equal(d0.suspicion, 0, 'suspicion decays cleanly to 0');

  // Hold in beam until alerted (3.5 s uplink countdown) -> triggers localized Frontier Raid
  events.length = 0;
  for (let i = 0; i < 30 && d0.state !== 'alerted'; i++) {
    const pt = spotInBeam();
    patrols.update(0.1, 3 + i * 0.1, { visible: true, enabled: true, playerPos: pt, playerEyePos: pt, crouching: false, obstacles: [] });
  }
  assert.equal(d0.state, 'alerted', 'full suspicion transitions to alerted');
  assert.ok(Math.abs(d0.alertTimer - PATROL_UPLINK_SECONDS) < 1e-6, 'alert starts 3.5 s uplink countdown');
  assert.equal(patrols.getHudState()?.state, 'alerted', 'HUD reports alerted uplink countdown');
  assert.ok(events.some((e) => e.ev === 'alerted'), 'alerted event emitted');

  // Step through 3.5 s uplink -> raidTriggered fires
  for (let i = 0; i < 36; i++) {
    const pt = spotInBeam();
    patrols.update(0.1, 6 + i * 0.1, { visible: true, enabled: true, playerPos: pt, playerEyePos: pt, crouching: false, obstacles: [] });
  }
  assert.ok(events.some((e) => e.ev === 'raidTriggered'), 'completing 3.5 s uplink triggers Frontier Raid');
  assert.equal(d0.state, 'sweep', 'drone returns to sweep after raid uplink');
}

// 6. OPTIC REBOOT breach blinds searchlight for 8 s and aborts alert; BIO_TOTAL unchanged
patrols.reset();
events.length = 0;
{
  const d1 = patrols.drones[1];
  d1.state = 'alerted';
  d1.alertTimer = 1.8;
  d1.suspicion = 1;

  const visor = new VisorScanner();
  assert.equal(BIO_TOTAL, 14, 'patrol breach target preserves BIO_TOTAL === 14');
  const eye = d1.pos.clone().add(new THREE.Vector3(0, -10, 20));
  const aimDir = d1.pos.clone().sub(eye).normalize();
  const lock = visor.update(0.1, { active: true, origin: eye, dir: aimDir, patrols });
  assert.ok(lock?.isPatrol && lock.entity === d1, 'VisorScanner locks onto Sentinel Patrol drone');

  const deck = new BreachDeck();
  deck.select('optic_reboot');
  const res = deck.execute(lock, { patrols, visorScanner: visor });
  assert.equal(res.ok, true, 'OPTIC REBOOT executes on patrol drone');
  assert.equal(res.blinded, true, 'breach result flags blinded');
  assert.equal(d1.state, 'blinded', 'drone enters blinded state');
  assert.equal(d1.blindTimer, PATROL_BLIND_SECONDS, 'blind lasts 8 s');
  assert.equal(d1.alertTimer, 0, 'OPTIC REBOOT aborts alert uplink');
  assert.equal(d1.coneMesh.visible, false, 'searchlight cone hidden while blinded');

  // After 8 s, drone recovers to sweep
  for (let i = 0; i < 82; i++) patrols.update(0.1, i * 0.1, { visible: true, enabled: false });
  assert.equal(d1.state, 'sweep', 'blinded drone returns to sweep after 8 s');
  assert.equal(d1.coneMesh.visible, true, 'searchlight cone restored after blind expires');
}

// 7. Shooting optic core destroys drone mid-air, drops Sungold/Core salvage, starts respawn cooldown
patrols.reset();
events.length = 0;
{
  const d2 = patrols.drones[2];
  const shooter = d2.opticPos.clone().add(new THREE.Vector3(0, -6, 16));
  const shotDir = d2.opticPos.clone().sub(shooter).normalize();
  const hit = patrols.hit(shooter, shotDir, 60);
  assert.ok(hit?.drone === d2 && hit.crit === true, 'optic core shot registers crit');

  const dealt = patrols.damage(d2, 32, { crit: true, element: 'solar' });
  assert.ok(dealt >= PATROL_MAX_HP, 'optic core crit deals lethal damage');
  assert.equal(d2.alive, false, 'destroyed drone marked not alive');
  assert.equal(d2.state, 'destroyed', 'drone state is destroyed');
  assert.equal(d2.root.visible, false, 'destroyed hull hidden');
  assert.equal(d2.coneMesh.visible, false, 'destroyed cone hidden');
  assert.equal(d2.respawnTimer, PATROL_RESPAWN_SECONDS, 'route placed on respawn cooldown');

  const destroyedEv = events.find((e) => e.ev === 'destroyed');
  assert.ok(destroyedEv, 'destroyed event emitted');
  assert.ok(destroyedEv.data.salvage.some((s) => s.item === 'sungold'), 'salvage includes Sungold');
  assert.ok(destroyedEv.data.salvage.some((s) => s.item === 'core'), 'salvage includes Core');

  // Survey Map excludes destroyed drone
  assert.equal(patrols.getMapData().length, 2, 'getMapData omits destroyed drone');

  // Cooldown respawn brings drone back
  patrols.update(PATROL_RESPAWN_SECONDS + 0.5, 100, { visible: true, enabled: false });
  assert.equal(d2.alive, true, 'drone respawns after cooldown');
  assert.equal(d2.state, 'sweep', 'respawned drone resumes sweep');
  assert.equal(patrols.getMapData().length, 3, 'getMapData shows all 3 drones again');
}

// 8. Pause freeze (dt=0), realm visibility, and New-Expedition reset
{
  const d0 = patrols.drones[0];
  const before = d0.pos.clone();
  patrols.update(0, 10, { visible: true, enabled: true });
  assert.ok(d0.pos.distanceTo(before) < 1e-6, 'dt=0 freezes patrol movement');

  patrols.update(0.1, 10.1, { visible: false, enabled: true });
  assert.equal(patrols.group.visible, false, 'realm visibility hides patrol group');

  patrols.damage(d0, 200, { crit: true });
  assert.equal(d0.alive, false);
  patrols.reset();
  assert.equal(d0.alive, true, 'reset restores destroyed drones');
  assert.equal(d0.state, 'sweep', 'reset restores sweep state');
  assert.equal(d0.hp, PATROL_MAX_HP, 'reset restores full HP');
}

patrols.dispose();
console.log('patrols: all checks passed');
