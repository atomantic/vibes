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
const { buildOrbitalGates } = await import('../src/life.js');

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

// 4. Orbital telemetry gates start hidden below SPACE_AT
{
  const gates = buildOrbitalGates(new THREE.Scene());
  assert.equal(gates.group.visible, false, 'orbitalGates group starts hidden');
  assert.equal(gates.gates.length, 6, 'all 6 orbital gates built');
}

console.log('orbitalDormant: all dormant orbital zero-write & timer regression tests passed');
