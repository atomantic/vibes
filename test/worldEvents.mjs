// Pure-Node unit tests for dynamic Serath World Events (Storm-Fused Volatile
// Geodes & Orbital Crash-Pod Salvage drops).
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    const root = ${JSON.stringify(new URL('../vendor/three/', import.meta.url).href)};
    if (spec === 'three') return { url: root + 'three.module.min.js', shortCircuit: true };
    return next(spec, ctx);
  }
`));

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

// 3. Ground Slam pays a Crash Pod once through the same complete handler as
// proximity claims. The slam starts beyond the 4.2 m auto-claim range.
const packItems = {};
const pack = {
  add(item, qty) {
    packItems[item] = (packItems[item] || 0) + qty;
    return qty;
  },
};
const paidEvents = new WorldEvents(scene, {
  ground: () => -2,
  onEvent: (kind, data) => {
    if (kind === 'complete' && data.event.kind === 'pod') {
      for (const [item, qty] of Object.entries(data.rewards)) pack.add(item, qty);
    }
  },
});
const slammedPod = paidEvents.spawn('pod', anchor, { angle: 0, dist: 0 });
assert.ok(Math.abs((slammedPod.pos.x + 6) - slammedPod.pos.x) > 4.2);
assert.equal(paidEvents.shatterNear({ x: slammedPod.pos.x + 6, z: slammedPod.pos.z }, 5, 1, pack), 1);
assert.deepEqual(packItems, { quartz: 20, sungold: 15, core: 1 }, 'a ground-slammed pod pays only through complete');

// Proximity still pays once through complete, and a slammed Geode still pays
// its reward through shatterNear.
const approachedPod = paidEvents.spawn('pod', anchor, { angle: 0, dist: 0 });
paidEvents.update(0.1, 1.0, { enabled: true, visible: true, anchor: approachedPod.pos.clone() });
assert.deepEqual(packItems, { quartz: 40, sungold: 30, core: 2 }, 'proximity claim pays the pod once');
const slammedGeode = paidEvents.spawn('geode', anchor, { angle: 0, dist: 0 });
assert.equal(paidEvents.shatterNear(slammedGeode.pos, 5, 50, pack), 1);
assert.deepEqual(packItems, { quartz: 40, sungold: 55, core: 3, beryl: 20 }, 'a slammed geode still pays its full reward');

// 4. Reset clears active state cleanly
events.spawn('geode', anchor);
events.reset();
assert.equal(events.active, null);
assert.equal(events.completed, 0);

console.log('worldEvents: Storm Geode & Crash-Pod Salvage tests passed');
