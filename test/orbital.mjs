// Exercise the Bellwether with real projectile sweeps and orbiting targets.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { SpaceCombat } = await import('../src/spaceCombat.js');
const { SpaceMiner } = await import('../src/spaceMining.js');
const { getShipClass } = await import('../src/ships.js');
const { Pack } = await import('../src/inventory.js');

const step = 1 / 60;
function sortie(id = 'fighter') {
  const scene = new THREE.Scene();
  const pack = new Pack({
    pack: {}, upgrades: new Set(), dispatches: new Set(), edit(fn) { fn(); },
  });
  const events = [];
  const combat = new SpaceCombat(scene, { space: {}, pack, onEvent: (ev, data) => events.push({ ev, data }) });
  const miner = new SpaceMiner(scene, { space: {}, combat, pack });
  const ship = getShipClass(id);
  combat.setShipSpec(ship);
  miner.setShipSpec(ship);
  const boss = combat.flagship;
  const shuttle = {
    group: new THREE.Group(), rollTimer: 0, boostFuel: 0,
    vel: new THREE.Vector3(), forward: new THREE.Vector3(0, 0, -1),
  };
  shuttle.group.position.copy(boss.pos).z += 205;
  shuttle.group.rotation.y = Math.PI / 2;
  const tick = (firing = false) => {
    combat.update(step, { active: true, shuttle });
    miner.update(step, { active: true, shuttle, firing });
  };
  return { boss, pack, miner, combat, shuttle, events, tick };
}

{
  const { boss, pack, miner, combat, shuttle, events, tick } = sortie();
  shuttle.group.position.z += 300;
  tick();
  assert.equal(boss.engaged, false);
  assert.equal(miner.target, null);
  assert.equal(combat.hitRaider(boss.relays[0], 100), false);
  shuttle.group.position.z -= 300;
  tick();
  assert.ok(boss.engaged && boss.shielded && boss.status.includes('3'));
  assert.equal(combat.hitRaider(boss, 100), false, 'no bypassing the shield');
  assert.ok(miner.target.raider.isRelay, 'nose lock prioritizes a vulnerable relay');
  for (const r of boss.relays) {
    const world = r.mesh.getWorldPosition(new THREE.Vector3());
    assert.ok(world.distanceTo(r.pos) < 1e-5, 'collision and visible relay agree');
    for (let i = 0; i < 240 && r.alive; i++) {
      shuttle.forward.subVectors(r.pos, shuttle.group.position).normalize();
      tick(true);
    }
    assert.ok(!r.alive && !r.mesh.visible);
    assert.equal(combat.kills, 0, 'relays do not count as raider kills');
  }
  assert.ok(!boss.shielded && !boss.shield.visible);
  assert.equal(boss.hp, boss.maxHp);
  shuttle.forward.subVectors(boss.pos, shuttle.group.position).normalize();
  assert.ok(miner.fireMissile(shuttle));
  assert.equal(miner.target.raider, boss, 'missiles lock onto the uncovered core');
  for (let i = 0; i < 90; i++) tick();
  assert.ok(boss.hp < boss.maxHp);
  const damaged = boss.hp;
  miner.toggleWeapon();
  for (let i = 0; i < 45; i++) tick(true);
  assert.ok(boss.hp < damaged, 'the phase beam also damages the core');
  miner.toggleWeapon();
  for (let i = 0; i < 600 && boss.alive; i++) tick(true);
  assert.ok(!boss.alive && !boss.mesh.visible && !boss.rail.visible && !boss.engaged);
  assert.equal(combat.hitRaider(boss, 1), false);
  assert.equal(combat.kills, 1);
  const kills = events.filter(({ ev }) => ev === 'raiderDown');
  assert.equal(kills.length, 1);
  assert.ok(kills[0].data.isFlagship && kills[0].data.raider.id === 'bellwether');
  assert.equal(pack.count('sungold'), 45);
  assert.equal(pack.count('core'), 4);
  for (let i = 0; i < 60; i++) tick();
  const swarm = combat.moths.mesh;
  assert.ok(swarm.visible && swarm.count === 509 * 2, 'the flight recorder roll call takes wing');
  assert.ok(swarm.instanceMatrix.array.every(Number.isFinite));
  combat.update(91, { active: true, shuttle });
  assert.ok(!swarm.visible);
  pack.codex.dispatches.add('orbit-link');
  tick();
  assert.ok(swarm.visible && swarm.count === 12 * 2, 'a dozen stragglers stay with a linked ship');
  assert.equal(boss.alive, false, 'never respawn around the pilot');
  combat.update(0.1, { active: false });
  assert.ok(!swarm.visible);
  assert.ok(boss.alive && boss.shielded && boss.relays.every((r) => r.alive && r.hp === r.maxHp));
  tick();
  combat.reset();
  assert.ok(!boss.engaged && boss.remaining === 3 && !boss.rail.visible);
  assert.equal(combat.kills, 0);
}

// Keep a stick on the hull from off the approach axis. The predictive lock
// should be stable enough to take down each spinning relay with every ship.
for (const id of ['fighter', 'explorer', 'hauler']) {
  const { boss, shuttle, tick, events } = sortie(id);
  const offset = new THREE.Vector3(-149, 120, -82).setLength(205);
  shuttle.group.position.copy(boss.pos).add(offset);
  shuttle.forward.copy(offset).normalize().negate();
  shuttle.group.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), shuttle.forward);
  for (let i = 0; i < 1200 && boss.alive; i++) tick(true);
  assert.equal(boss.alive, false, id + ' can take the ship with standard cannons');
  assert.ok(events.some(({ ev }) => ev === 'railCharge'), 'core survives long enough to counterattack');
}

// A rail telegraphs for half a second. It can be sidestepped or countered
// using a well-timed roll. Every hull has a distinct response.
for (const maneuver of ['none', 'sidestep', 'fighter', 'hauler', 'explorer']) {
  const { boss, combat, shuttle, tick, events } = sortie(maneuver);
  boss.fireCool = 10;
  combat.shield = 50;
  combat.hull = 39;
  combat.shieldDelay = 10;
  for (let i = 0; i < 300 && !boss.locked; i++) tick();
  assert.ok(boss.locked && boss.rail.visible && boss.status === 'ROLL NOW');
  assert.equal(events.filter(({ ev }) => ev === 'railCharge').length, 1);
  if (maneuver === 'sidestep') shuttle.group.position.x += 48;
  else if (maneuver !== 'none') {
    shuttle.rollTimer = 0.6;
    shuttle.group.position.x += 23;
  }
  for (let i = 0; i < 35; i++) tick();
  assert.equal(combat.shield, maneuver === 'none' ? 4 : maneuver === 'hauler' ? 86 : 50);
  assert.equal(combat.hull, maneuver === 'hauler' ? 48 : 39);
  assert.equal(boss.remaining, maneuver === 'fighter' ? 2 : 3);
  assert.equal(combat.deflector.visible, maneuver !== 'sidestep');
  shuttle.cockpit = true;
  tick();
  assert.equal(combat.deflector.visible, false, 'shield flash never covers the cockpit');
  if (shuttle.rollTimer > 0) {
    combat.incoming(shuttle, boss, 46);
    assert.equal(shuttle.boostFuel, 0.25, 'one counter per roll even against a salvo');
  }
  if (maneuver === 'explorer') assert.ok(boss.fireCool > 2.75 && !boss.rail.visible, 'explorer jams the weapon');
  shuttle.group.position.z += 500;
  tick();
  assert.ok(!boss.engaged && !boss.rail.visible && !boss.sights.some((s) => s.visible));
}

{
  const { pack, combat, shuttle, events } = sortie();
  pack.add('patch', 1);
  combat.shield = 1;
  combat.hull = 16;
  combat.incoming(shuttle, null, 46);
  assert.equal(combat.hull, 24, 'a patch absorbs even a lethal overflow');
  assert.equal(pack.count('patch'), 0);
  assert.ok(!events.some(({ ev }) => ev === 'hullBreach'));
  combat.incoming(shuttle, null, 46);
  assert.ok(events.some(({ ev }) => ev === 'hullBreach'), 'without a patch the emergency system kicks in');
}

{
  const { miner, pack, shuttle } = sortie('explorer');
  const fire = () => {
    miner.fireMissile(shuttle);
    miner.toggleWeapon();
    miner.update(0.5, { active: true, firing: true, shuttle });
    return miner.beamHeat;
  };
  const heat = fire();
  miner.update(2.3);
  assert.ok(!miner.missileReady);
  miner.reset();
  pack.codex.dispatches.add('orbit-link');
  pack.codex.dispatches.add('bellwether');
  assert.ok(Math.abs(fire() / heat - 0.75) < 1e-6, 'orbit link stacks with explorer cooling');
  miner.update(2.3);
  assert.ok(miner.missileReady, 'Bellwether recovery reduces reload from 4.5s to 2.7s');
}
console.log('orbital: flagship, class counters, patch and fleet rewards passed');
