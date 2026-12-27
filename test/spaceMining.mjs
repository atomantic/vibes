// Pure-Node Three.js tests for crystalline orbital asteroids and the Ibis-7
// pulse cannon / SpaceMiner targeting, fracture, resource harvest and reset.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    const root = ${JSON.stringify(new URL('../vendor/three/', import.meta.url).href)};
    if (spec === 'three') return { url: root + 'three.module.min.js', shortCircuit: true };
    if (spec.startsWith('three/addons/')) return { url: root + 'addons/' + spec.slice(13), shortCircuit: true };
    return next(spec, ctx);
  }
`));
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
assert.ok(space.crystalAsteroids.every((a) => a.children.length === 4), 'each crystal asteroid wears glowing spires');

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

// Relay remains immune even if bolts pass right through it
const prevVisible = space.relay.visible;
for (let i = 0; i < 20; i++) miner.update(1 / 30, { active: true, firing: true, shuttle: relayShuttle });
assert.equal(space.relay.visible, prevVisible, 'derelict relay is never damaged by pulse cannon');

// 3. Reset restores every cracked asteroid and clears active FX
miner.reset();
assert.equal(targetAst.userData.cracked, false, 'reset restores cracked flag');
assert.equal(targetAst.visible, true, 'reset restores asteroid visibility');
assert.equal(targetAst.userData.hp, targetAst.userData.maxHp, 'reset restores asteroid HP');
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
