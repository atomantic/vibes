// Pure-Node regression tests for dormant orbital fast-paths:
// verifies 0 setMatrixAt writes when idle while still advancing shield/hull
// recharge, cooldowns, beam heat, respawn timers, and moth/deflector hiding.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { rng } = await import('../src/util.js');
const { buildSpace } = await import('../src/space.js');
const { SpaceCombat, SHIELD_MAX, HULL_MAX } = await import('../src/spaceCombat.js');
const { SpaceMiner } = await import('../src/spaceMining.js');
const { updateOrientedInstances, updateExpandingRings } = await import('../src/spaceUtil.js');
const { buildOrbitalGates, LivingWorld } = await import('../src/life.js');

function countSetMatrixAt(meshes) {
  let writes = 0;
  const originals = meshes.map((m) => m.setMatrixAt);
  for (let i = 0; i < meshes.length; i++) {
    const m = meshes[i];
    const orig = originals[i];
    m.setMatrixAt = function (...args) {
      writes += 1;
      return orig.apply(this, args);
    };
  }
  return {
    get count() { return writes; },
    reset() { writes = 0; },
    restore() {
      for (let i = 0; i < meshes.length; i++) meshes[i].setMatrixAt = originals[i];
    },
  };
}

// 1. updateOrientedInstances & updateExpandingRings: 0 setMatrixAt writes when idle
{
  const boltMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 8);
  const ringMesh = new THREE.InstancedMesh(new THREE.RingGeometry(0.5, 1, 8), new THREE.MeshBasicMaterial(), 4);
  boltMesh.count = 0;
  ringMesh.count = 0;
  const bolts = Array.from({ length: 8 }, () => ({ life: 0, pos: new THREE.Vector3(), dir: new THREE.Vector3(0, 1, 0) }));
  const rings = Array.from({ length: 4 }, () => ({ life: 0, maxLife: 1, radius: 10, pos: new THREE.Vector3() }));

  const spy = countSetMatrixAt([boltMesh, ringMesh]);
  updateOrientedInstances(bolts, boltMesh);
  updateExpandingRings(rings, ringMesh, 0.016, null, 2.1);
  assert.equal(spy.count, 0, 'idle instanced pools perform 0 setMatrixAt writes');
  assert.equal(boltMesh.count, 0);
  assert.equal(ringMesh.count, 0);
  spy.restore();
}

const scene = new THREE.Scene();
const mats = {
  rock: new THREE.MeshBasicMaterial(),
  mesa: new THREE.MeshBasicMaterial(),
  hull: new THREE.MeshBasicMaterial(),
  hullDark: new THREE.MeshBasicMaterial(),
  rust: new THREE.MeshBasicMaterial(),
  frame: new THREE.MeshBasicMaterial(),
  redLamp: new THREE.MeshBasicMaterial(),
  crystalCyan: new THREE.MeshBasicMaterial(),
  screenBody: new THREE.MeshBasicMaterial(),
};
const space = buildSpace(scene, { mats, rng: rng(9001), floor: 480, ceiling: 1000 });

// 2. Dormant SpaceCombat.update: 0 setMatrixAt writes, timers still advance
{
  const combat = new SpaceCombat(scene, { space, mats });
  const spy = countSetMatrixAt([combat.boltMesh, combat.ringMesh, combat.moths.mesh]);

  // Steady-state dormant ticks
  const initialPos = combat.raiders[0].pos.clone();
  const initialPhase = combat.raiders[0].phase;
  const initialFlagshipRot = combat.flagship.rotation;
  for (let i = 0; i < 10; i++) combat.update(0.05, { active: false });
  assert.equal(spy.count, 0, 'dormant SpaceCombat.update performs 0 setMatrixAt writes');
  assert.equal(combat.raiders[0].phase, initialPhase, 'dormant SpaceCombat skips raider patrol math');
  assert.ok(combat.raiders[0].pos.equals(initialPos), 'dormant SpaceCombat does not move raiders');
  assert.equal(combat.flagship.rotation, initialFlagshipRot, 'dormant SpaceCombat skips flagship._pose');

  // Shield delay, shield recharge, hull repair, moths hide, deflector hide
  combat.shieldDelay = 0.5;
  combat.shield = SHIELD_MAX - 14;
  combat.hull = HULL_MAX - 5;
  combat.deflectTime = 0.3;
  combat.deflector.visible = true;
  combat.moths.release(combat.flagship);
  combat.moths.mesh.visible = true;
  combat.moths.mesh.count = 10;

  combat.update(0.5, { active: false });
  assert.equal(combat.shieldDelay, 0, 'shieldDelay advances when inactive');
  assert.equal(combat.deflector.visible, false, 'deflector hides when inactive');
  assert.equal(combat.moths.mesh.visible, false, 'moths hide when inactive');
  assert.equal(combat.moths.mesh.count, 0, 'moths count clears when inactive');

  combat.update(1.0, { active: false });
  assert.equal(combat.shield, SHIELD_MAX, 'shield recharges when inactive');
  combat.update(1.0, { active: false });
  assert.equal(combat.hull, HULL_MAX, 'hull repairs after shield is full when inactive');

  // Dead raider & flagship respawn timers advance when inactive
  const r0 = combat.raiders[0];
  r0.alive = false;
  r0.hp = 0;
  r0.mesh.visible = false;
  r0.respawnTimer = 2.0;
  combat.flagship.alive = false;
  combat.flagship.mesh.visible = false;
  combat.flagship.respawnTimer = 3.0;

  combat.update(2.0, { active: false });
  assert.equal(r0.alive, true, 'dead raider respawns when inactive');
  assert.equal(r0.mesh.visible, true, 'respawned raider becomes visible');
  assert.equal(combat.flagship.alive, false, 'flagship waits until its respawn timer expires');

  combat.update(1.1, { active: false });
  assert.equal(combat.flagship.alive, true, 'dead flagship respawns when inactive');
  assert.equal(spy.count, 0, 'all dormant SpaceCombat timer/respawn ticks perform 0 setMatrixAt writes');
  spy.restore();
}

// 3. Dormant SpaceMiner.update: 0 setMatrixAt writes, cooldowns/heat/respawn still advance
{
  const miner = new SpaceMiner(scene, { space });
  const spy = countSetMatrixAt([miner.boltMesh, miner.missileMesh, miner.shardMesh, miner.ringMesh]);

  // Steady-state dormant ticks
  for (let i = 0; i < 10; i++) miner.update(0.05, { active: false });
  assert.equal(spy.count, 0, 'dormant SpaceMiner.update performs 0 setMatrixAt writes');
  assert.equal(miner.hasActiveEffects, false, 'idle SpaceMiner reports no active effects');

  // Cooldowns, beamHeat, beamOverheated advance when inactive
  miner._cool = 0.2;
  miner._missileCool = 2.0;
  miner.beamHeat = 0.6;
  miner.beamOverheated = true;
  miner.update(1.0, { active: false });
  assert.equal(miner._cool, 0, 'cannon cooldown advances when inactive');
  assert.equal(miner._missileCool, 1.0, 'missile cooldown advances when inactive');
  assert.ok(miner.beamHeat <= 0.1 + 1e-6, 'beamHeat decays when inactive');
  assert.equal(miner.beamOverheated, false, 'beamOverheated clears once cooled when inactive');
  miner.update(1.0, { active: false });
  assert.equal(miner.missileReady, true, 'missileReady becomes true when inactive');
  assert.equal(spy.count, 0, 'cooldown & heat ticks perform 0 setMatrixAt writes');

  // Cracked asteroid respawn timer advances when inactive
  const ast = space.crystalAsteroids[0];
  miner._crackAsteroid(ast);
  // Drain the fracture shards & ring so we isolate dormant respawn
  miner.clearProjectiles();
  spy.reset();
  assert.equal(ast.userData.cracked, true);
  assert.equal(ast.visible, false);
  miner.update(44.0, { active: false });
  assert.equal(ast.userData.cracked, true, 'asteroid stays cracked before 45s');
  miner.update(1.5, { active: false });
  assert.equal(ast.userData.cracked, false, 'cracked asteroid respawns when inactive');
  assert.equal(ast.visible, true, 'respawned asteroid becomes visible');
  assert.equal(miner._crackedActive, 0, 'active cracked count returns to 0 after respawn');
  assert.equal(spy.count, 0, 'cracked asteroid respawn ticks perform 0 setMatrixAt writes');
  spy.restore();
}

// 4. Orbital telemetry gates: start hidden, skip render updates while hidden,
//    still expire active cooldown/flash timers, and allow re-pass on return
{
  const gateScene = new THREE.Scene();
  const orbitalGates = buildOrbitalGates(gateScene);
  assert.equal(orbitalGates.group.visible, false, 'orbitalGates group starts hidden');
  assert.equal(orbitalGates.gates.length, 6, 'all 6 orbital gates built');

  const livingWorld = Object.create(LivingWorld.prototype);
  livingWorld.surfaceGroup = new THREE.Group();
  livingWorld.orbitalGates = orbitalGates;
  livingWorld.cosmicSky = { update() {} };
  livingWorld.podHolo = { update() {} };
  livingWorld.outside = {};
  livingWorld.starship = {};
  livingWorld.drones = [];
  livingWorld.miningActive = false;
  livingWorld.miningRig = { oreBlocks: [], phase: 0 };
  livingWorld.crystalSparks = {
    visible: false,
    geometry: { attributes: { position: { count: 0 } } },
    material: { opacity: 0 },
  };
  livingWorld.dustPuffs = [];
  livingWorld.windSwellT = 0;
  livingWorld.dustFrontOpacity = 0;
  livingWorld.dustFront = { visible: false };

  const gate0 = orbitalGates.gates[0];
  let passCount = 0;
  const onGatePass = (g) => {
    assert.equal(g, gate0);
    passCount += 1;
  };
  const shuttleAtGate = { landed: false, group: { position: gate0.pos.clone() } };

  // First pass while visible sets cooldown=4, flash=1 and fires onGatePass
  livingWorld.update(0.05, 1.0, {
    aboard: false,
    spaceMix: 1,
    sunHeight: 0.5,
    shuttle: shuttleAtGate,
    onGatePass,
  });
  assert.equal(orbitalGates.group.visible, true, 'orbitalGates visible when spaceMix > 0');
  assert.equal(passCount, 1, 'initial gate pass fires onGatePass');
  assert.equal(gate0.passed, true);
  assert.equal(gate0.cooldown, 4.0);
  assert.equal(gate0.flash, 1.0);

  // One visible tick away from gate applies flash scale > 1 and advances rotation
  const rotAfterPass = gate0.group.rotation.z;
  livingWorld.update(0.05, 1.05, {
    aboard: false,
    spaceMix: 1,
    sunHeight: 0.5,
    shuttle: null,
    onGatePass,
  });
  assert.ok(gate0.group.rotation.z > rotAfterPass, 'visible gate rotates');
  assert.ok(gate0.group.scale.x > 1.2, 'visible gate scales during active flash');

  // Hide for 6.0s (120 * 0.05s) with spaceMix=0 and shuttle absent:
  // render transforms stay frozen while cooldown & flash expire to 0
  const rotBeforeHide = gate0.group.rotation.z;
  const scaleBeforeHide = gate0.group.scale.x;
  let t = 1.1;
  for (let i = 0; i < 120; i++) {
    t += 0.05;
    livingWorld.update(0.05, t, {
      aboard: false,
      spaceMix: 0,
      sunHeight: 0.5,
      shuttle: null,
      onGatePass,
    });
  }
  assert.equal(orbitalGates.group.visible, false, 'orbitalGates hidden when spaceMix === 0');
  assert.equal(gate0.group.rotation.z, rotBeforeHide, 'hidden gate skips rotation updates');
  assert.equal(gate0.group.scale.x, scaleBeforeHide, 'hidden gate skips scale render updates');
  assert.equal(gate0.cooldown, 0, 'gate cooldown expires while hidden');
  assert.equal(gate0.flash, 0, 'gate flash expires while hidden');

  // Return to gate: stale flash scale resets to 1, rotation resumes, and second pass succeeds
  livingWorld.update(0.05, t + 0.05, {
    aboard: false,
    spaceMix: 1,
    sunHeight: 0.5,
    shuttle: shuttleAtGate,
    onGatePass,
  });
  assert.equal(orbitalGates.group.visible, true, 'orbitalGates visible again on return');
  assert.ok(gate0.group.rotation.z > rotBeforeHide, 'gate rotation resumes when visible');
  assert.equal(gate0.group.scale.x, 1, 'expired flash scale resets cleanly on first visible frame');
  assert.equal(passCount, 2, 'returning after 6s hidden grants another pass/boost');
  assert.equal(gate0.cooldown, 4.0);
  assert.equal(gate0.flash, 1.0);

  // Partial hide (1.0s): flash expires, cooldown decays to ~3.0s, early return still respects cooldown
  for (let i = 0; i < 20; i++) {
    t += 0.05;
    livingWorld.update(0.05, t, {
      aboard: false,
      spaceMix: 0,
      sunHeight: 0.5,
      shuttle: null,
      onGatePass,
    });
  }
  assert.equal(gate0.flash, 0, 'flash expires after 1s hidden');
  assert.ok(Math.abs(gate0.cooldown - 3.0) < 1e-6, 'cooldown decays accurately during partial hide');
  livingWorld.update(0.05, t + 0.05, {
    aboard: false,
    spaceMix: 1,
    sunHeight: 0.5,
    shuttle: shuttleAtGate,
    onGatePass,
  });
  assert.equal(passCount, 2, 'early return before cooldown expires does not double-trigger');
  assert.equal(gate0.group.scale.x, 1, 'scale stays at 1 when flash expired during partial hide');
}

console.log('orbitalDormant: all dormant orbital zero-write & timer regression tests passed');
