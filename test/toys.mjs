// Pure-node tests: the Rover Circuit clock and Grav-Orb timers freeze while
// the expedition is paused or a modal is open (controls.frozen).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { GravOrbSystem, RoverCircuit, EchoShardSystem } = await import('../src/toys.js');

// --- Rover Circuit ----------------------------------------------------------
{
  const circuit = new RoverCircuit(new THREE.Scene(), null);
  const start = circuit.gates[0].pos;
  const rover = { x: start.x, z: start.z, speed: 0 };
  const ctx = (extra = {}) => ({ aboard: false, mode: 'drive', rover, ...extra });

  // Parked on the start gate while paused: no lap, no speed boost.
  circuit.update(1, 0, ctx({ paused: true }));
  assert.equal(circuit.active, false, 'paused: lap does not start');
  assert.equal(rover.speed, 0, 'paused: rover speed untouched');

  // Resume: lap starts.
  circuit.update(0.1, 0, ctx());
  assert.equal(circuit.active, true, 'resumed: lap starts');
  rover.x += 60; // leave the gate
  circuit.update(0.5, 0, ctx());
  const el = circuit.elapsed;
  const cd = circuit.cooldown;
  circuit.update(5, 0, ctx({ paused: true }));
  assert.equal(circuit.elapsed, el, 'paused: elapsed unchanged');
  assert.equal(circuit.cooldown, cd, 'paused: cooldown unchanged');
  assert.equal(circuit.active, true, 'paused: lap not aborted');
  circuit.update(1, 0, ctx());
  assert.ok(circuit.elapsed > el, 'resumed: elapsed advances');

  // Driving away from the course ends the lap.
  rover.x = 1e4;
  circuit.update(0.1, 0, ctx());
  assert.equal(circuit.active, false, 'far from the course: lap over');
  assert.equal(circuit.statusText, null, 'and no clock on the HUD');
}

// --- Grav-Orb golden window -------------------------------------------------
{
  const scene = new THREE.Scene();
  const orbs = new GravOrbSystem(scene, new THREE.Group(), {});
  const o = orbs.orbs.find((x) => x.realm === 'surface');
  o.goldenT = 5; o.calmT = 0;
  const pos = o.group.position.clone();
  const ctx = (extra = {}) => ({ aboard: false, playerPos: new THREE.Vector3(500, 0, 500), playerVel: new THREE.Vector3(), visibleZones: null, ...extra });
  orbs.update(3, 0, ctx({ paused: true }));
  assert.equal(o.goldenT, 5, 'paused: goldenT unchanged');
  assert.equal(o.calmT, 0, 'paused: calmT unchanged');
  assert.ok(o.group.position.equals(pos), 'paused: orb does not move');
  orbs.update(1, 0, ctx());
  assert.ok(o.goldenT < 5, 'resumed: goldenT ticks down');
}

// --- Echo shards: boot hydration ---------------------------------------------
{
  let calls = 0;
  const sys = new EchoShardSystem(new THREE.Scene(), { onCollect: () => calls++ });
  sys.setCollected(['echo-0', 'echo-3']);
  assert.equal(sys.collectedCount, 2, 'saved shards hydrate as collected');
  assert.equal(sys.nextOpen().id, 'echo-1', 'nav marker skips recovered shards');
  assert.equal(sys.shards[0].pillarMat.opacity, 0, 'husk has no pillar');
  assert.equal(calls, 0, 'hydration does not fire onCollect');
  sys.reset();
  assert.equal(sys.collectedCount, 0, 'reset clears hydrated shards');
}

console.log('toys tests passed');
