// Pure-Node unit tests for dynamic Serath World Events (Storm-Fused Volatile
// Geodes & Orbital Crash-Pod Salvage drops).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { WorldEvents } = await import('../src/worldEvents.js');

const scene = new THREE.Scene();
const log = [];
const events = new WorldEvents(scene, {
  ground: () => -2,
  onEvent: (kind, data) => log.push({ kind, data }),
});

assert.equal(events.active, null, 'starts with no active event');

// 1. Spawning and shattering a Storm-Fused Volatile Geode
const anchor = new THREE.Vector3(0, -2, -40);
const geode = events.spawn('geode', anchor, { angle: 0, dist: 70 });
assert.equal(geode.kind, 'geode');
assert.equal(events.geodeGroup.visible, true);
assert.equal(log[0].kind, 'spawn');

const h1 = events.hit(geode.pos, 3, 20);
assert.equal(h1.shattered, false, 'first partial hit weakens the geode');
const h2 = events.hit(geode.pos, 3, 30);
assert.equal(h2.shattered, true, 'second hit shatters the geode');
assert.equal(h2.rewards.sungold, 25);
assert.equal(h2.rewards.core, 1);
assert.equal(events.active, null);
assert.equal(events.completed, 1);

// 2. Orbital Crash-Pod auto-claims on proximity
const pod = events.spawn('pod', anchor, { angle: Math.PI, dist: 60 });
assert.equal(pod.kind, 'pod');
events.update(0.1, 1.0, { enabled: true, visible: true, anchor: pod.pos.clone() });
assert.equal(events.active, null, 'walking/driving up to Crash Pod claims it');
assert.equal(events.completed, 2);

// 3. Reset clears active state cleanly
events.spawn('geode', anchor);
events.reset();
assert.equal(events.active, null);
assert.equal(events.completed, 0);

console.log('worldEvents: Storm Geode & Crash-Pod Salvage tests passed');
