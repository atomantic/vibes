// The same survey drone seen through the ice, across the bay and in orbit.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';
import { rng } from '../src/util.js';

registerThreeLoader();
const THREE = await import('three');
const { LivingWorld } = await import('../src/life.js');
const { ORBIT } = await import('../src/worldData.js');

const gradient = { addColorStop() {} };
globalThis.document = { createElement: () => ({ getContext: () => ({
  fill() {}, fillRect() {}, save() {}, restore() {}, translate() {},
  createLinearGradient: () => gradient, createRadialGradient: () => gradient,
}) }) };
globalThis.Path2D = class { moveTo() {} lineTo() {} quadraticCurveTo() {} };

const basic = new THREE.MeshBasicMaterial();
const world = new LivingWorld(new THREE.Scene(), {
  mats: {
    shipHullDark: basic, scanBeam: basic, rust: basic, shipTeal: basic,
    crystalCyan: new THREE.MeshBasicMaterial({ color: 0x9df3ff }),
    crystal: new THREE.MeshBasicMaterial({ color: 0xffa6e6 }),
    amberLamp: new THREE.MeshBasicMaterial({ color: 0xffc864 }),
    greenLamp: new THREE.MeshBasicMaterial({ color: 0x6cff8a }),
  },
  outside: { camp: { x: 40, y: 0, z: -60 }, crystals: [] },
  pod: { holo: new THREE.Group() }, starship: { interior: new THREE.Group() },
  skyRig: new THREE.Group(), rng: rng(1),
});
const [pip, tern, vesk, gull] = world.drones;
const ray = new THREE.Raycaster();
ray.layers.enable(1);
const v = new THREE.Vector3();
for (const { mesh, name } of world.drones) {
  const { shell, eye } = mesh.userData;
  mesh.updateMatrixWorld();
  let draws = 0, radius = 0;
  shell.traverse((node) => {
    if (!node.isMesh) return;
    draws += node.layers.isEnabled(0) ? 2 : 1;
    const xyz = node.geometry.attributes.position;
    for (let i = 0; i < xyz.count; i++) {
      radius = Math.max(radius, v.fromBufferAttribute(xyz, i).add(node.position).length());
    }
  });
  assert.ok(draws <= 5, name + ' stays batched across the normal and lit passes');
  assert.ok(radius < 0.5, name + ' remains inside the original half-metre envelope');
  // The old equatorial ring occluded the entire middle of the sensor.
  for (const x of [-0.075, 0, 0.075]) {
    ray.set(v.set(x, 0, 1).add(mesh.position), new THREE.Vector3(0, 0, -1));
    assert.equal(ray.intersectObject(mesh)[0]?.object, eye, name + ' has a clear view across the whole iris');
  }
}
assert.deepEqual(world.drones.filter((d) => d.mesh.userData.cone.visible), [tern, vesk]);

let t = 0;
const eye = new THREE.Vector3(0, 1.7, 2.2);
function frames(n, extra = {}) {
  for (let i = 0; i < n; i++) {
    t += 1 / 60;
    world.update(1 / 60, t, { aboard: false, eye, spaceMix: 0, sunHeight: 0.4, ...extra });
  }
}

const lens = pip.mesh.userData.eye;
world.sendPip(new THREE.Vector3(0, 1.7, 0), eye, { now: true });
frames(10);
world.watchPip(v.set(0.55, 2.1, 1.4));
v.set(-2, -2, 1.4);
frames(12);
assert.ok(lens.position.x > 0.01 && lens.position.y > 0.005, 'PIP follows the copied contact on the curved glass');
assert.equal(pip.worldPos.x, 0, 'following a hand never moves the patrol target');
world.chirp('pip');
frames(12);
const bars = pip.mesh.userData.speaker;
assert.ok(bars.scale.y > 0.5, 'the speaking drone lights its waveform');
const pose = [lens.position.clone(), bars.scale.y, world.contactT];
frames(90, { paused: true });
assert.deepEqual([lens.position, bars.scale.y, world.contactT], pose, 'pausing holds the contact and the chirp');
frames(60);
assert.ok(Math.abs(lens.position.x) < 0.001 && bars.scale.y < 0.3, 'eye contact resumes after the last wipe');
world.watchPip(v);
world.sendPip();
assert.equal(world.contactT, 0, 'the opening pod clears the previous contact');

world.chirp('pip', tern.worldPos);
world.greetDrone('tern', eye);
const before = tern.worldPos.clone();
frames(12);
assert.ok(tern.mesh.userData.speaker.scale.y > 0.5 && bars.scale.y < 0.3, 'a greeting animates its own speaker');
for (let i = 0; i < 109; i++) {
  v.copy(tern.worldPos);
  frames(1);
  assert.ok(tern.worldPos.distanceTo(v) < 0.07, 'the scout never jumps more than one flight step');
}
const travel = () => Math.hypot(tern.worldPos.x - before.x, tern.worldPos.z - before.z);
assert.ok(travel() < 0.05, 'the scout resumes where it paused on its orbit');
frames(30);
assert.ok(travel() > 1, 'the scout continues on its orbit');

world.chirp('gull');
frames(12, { aboard: true });
assert.ok(gull.mesh.userData.speaker.scale.y > 0.5);
assert.ok(gull.worldPos.equals(v.copy(gull.mesh.position).add(ORBIT)), 'GULL targets use world coordinates');
world.reducedMotion = true;
world.greetDrone('tern', eye);
world.chirp('pip', tern.worldPos);
frames(12);
assert.equal(tern.mesh.userData.shell.rotation.z, 0, 'reduced motion suppresses greeting rolls');
assert.equal(tern.mesh.userData.eye.scale.y, 1, 'reduced motion suppresses blinks and pupil pulses');
world.reset();
assert.ok(world.drones.every((d) => !d.chirpT && !d.greetT && !d.heldTime), 'fresh expedition clears reactions and patrol offsets');

console.log('drones: clear optics, bounded meshes, glass contact, chirps, greetings and reduced motion passed');
