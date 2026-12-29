// Pure-Node unit tests for Zephyr-9 Hover Speeder Bike (src/speeder.js).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { buildSpeeder, SpeederBike } = await import('../src/speeder.js');

function makeMats() {
  const m = () => new THREE.MeshBasicMaterial();
  return {
    hull: m(), hullDark: m(), rust: m(), screenBody: m(), canopy: m(),
    frame: m(), corePlasma: m(), lightWarm: m(), redLamp: m(), beam: m(),
  };
}

function makeWorld() {
  return {
    floorAt: () => 0,
    free: () => true,
  };
}

const scene = new THREE.Scene();
const mats = makeMats();
const pooledLights = [];
const lightPool = {
  register: (opts) => {
    const l = { ...opts };
    pooledLights.push(l);
    return l;
  },
};

const parts = buildSpeeder(scene, mats, new THREE.Vector3(-4, 0, -24), { lightPool });
assert.ok(parts.group, 'buildSpeeder returns group');
assert.ok(parts.dustMesh.isInstancedMesh, 'dustMesh is an InstancedMesh');
assert.equal(parts.dustMesh.count, 0, 'dustMesh starts at 0 draw count when parked');
assert.equal(pooledLights.length, 1, 'headlight registers in global lightPool');
assert.equal(pooledLights[0].intensity, 0, 'headlight starts off via intensity 0');
assert.equal(parts.muzzleOffsets.length, 2, 'twin forward cannon muzzle offsets present');

const events = [];
const bike = new SpeederBike(parts, makeWorld(), {
  onEvent: (ev, data) => events.push({ ev, data }),
});
const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 300);

// Hover height above terrain
assert.ok(bike.group.position.y >= 1.0 && bike.group.position.y <= 1.3, 'speeder hovers above ground');

// Headlight toggle changes intensity, not visibility
assert.equal(bike.toggleHeadlights(), true);
assert.ok(pooledLights[0].intensity > 0);
assert.equal(bike.toggleHeadlights(), false);
assert.equal(pooledLights[0].intensity, 0);

// Afterburner boost exceeds 40 m/s and triggers boostStart event
const dt = 1 / 60;
const keys = new Set(['KeyW', 'ShiftLeft']);
for (let i = 0; i < 180; i++) bike.update(dt, { keys, lookDX: 0, lookDY: 0 }, cam);
assert.ok(bike.speed > 40, `expected boost speed > 40 m/s, got ${bike.speed.toFixed(2)}`);
assert.ok(events.some((e) => e.ev === 'boostStart'), 'boostStart event emitted');
assert.ok(bike.dustMesh.count > 0, 'dust wakes appear at speed');

// Banking lean into turn
keys.delete('ShiftLeft');
keys.add('KeyA');
for (let i = 0; i < 40; i++) bike.update(dt, { keys, lookDX: 0, lookDY: 0 }, cam);
assert.ok(bike.turnRoll < -0.15, `expected left bank < -0.15 rad, got ${bike.turnRoll.toFixed(3)}`);

// Carve-drift charges and releases Slingshot Boost
events.length = 0;
keys.add('KeyX');
for (let i = 0; i < 50; i++) bike.update(dt, { keys, lookDX: 0, lookDY: 0 }, cam);
assert.ok(bike.drifting && bike.driftCharge >= 0.4, 'carve-drift builds charge');
keys.delete('KeyX');
bike.update(dt, { keys, lookDX: 0, lookDY: 0 }, cam);
assert.ok(events.some((e) => e.ev === 'driftBoost'), 'releasing charged drift fires slingshot boost');
assert.ok(bike.surgeTimer > 0, 'surgeTimer active after slingshot boost');

// Repulsor hop launches airborne & lands cleanly
keys.clear();
bike.update(dt, { keys, lookDX: 0, lookDY: 0, jump: true }, cam);
assert.equal(bike.airborne, true, 'repulsor hop launches airborne');
assert.ok(bike.vy >= 10, 'repulsor hop gives strong vertical impulse');
for (let i = 0; i < 140; i++) bike.update(dt, { keys, lookDX: 0, lookDY: 0 }, cam);
assert.equal(bike.airborne, false, 'speeder lands after hop');

// Twin pulse cannons alternate muzzles on fire
events.length = 0;
for (let i = 0; i < 20; i++) bike.update(dt, { keys, lookDX: 0, lookDY: 0, fire: true }, cam);
const fires = events.filter((e) => e.ev === 'fire');
assert.ok(fires.length >= 2, `expected >= 2 cannon shots, got ${fires.length}`);

// Field summon relocates speeder and triggers digistruct beam
bike.summon(42, -88, Math.PI * 0.5);
assert.equal(bike.x, 42);
assert.equal(bike.z, -88);
assert.ok(bike.summonT > 0, 'summon timer active');
assert.equal(parts.summonBeam.visible, true, 'digistruct beam visible during summon');
for (let i = 0; i < 60; i++) bike.update(dt, { keys, lookDX: 0, lookDY: 0 }, cam);
assert.equal(parts.summonBeam.visible, false, 'digistruct beam hides after summon finishes');

// Park & Reset restore clean idle state
bike.park();
assert.equal(bike.speed, 0);
assert.equal(parts.boostPlumes.visible, false);
bike.reset();
assert.equal(bike.x, -4);
assert.equal(bike.z, -24);
assert.equal(parts.dustMesh.count, 0, 'dustMesh count resets to 0');

console.log('speeder tests passed');
