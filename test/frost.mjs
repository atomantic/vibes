// The wipe happens inside a transformed cylindrical pod. Exercise the same
// rays as mouse look and touch, including fast swipes across frame boundaries.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';
registerThreeLoader();

const THREE = await import('three');
const { Frost } = await import('../src/frost.js');
const { Toon } = await import('../src/builder.js');
const { SUIT_PRESETS } = await import('../src/player.js');
const gradient = { addColorStop() {} };
const ctx = new Proxy({}, { get: (_, k) => k === 'createRadialGradient' ? () => gradient : () => {} });
globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
globalThis.matchMedia = () => ({ matches: false });

const lid = { y0: 0.4, h: 1.92, r: 0.79 };
const mats = { suitWhite: new Toon().make({ color: 0xeae6f5 }) };
const ice = new Frost({ mats, lid, doorway: 1.01 });
const { glove } = ice;
const pod = new THREE.Group();
pod.rotation.y = Math.PI;
pod.position.set(0, -12, 4.95);
pod.add(glove);
pod.updateMatrixWorld();
function ray(theta, height = 1.54) {
  return new THREE.Ray(new THREE.Vector3(0, height, 0), new THREE.Vector3(Math.sin(theta), 0, Math.cos(theta)))
    .applyMatrix4(pod.matrixWorld);
}
function tick(frames) {
  for (let i = 0; i < frames; i++) ice.update(1 / 60);
}
assert.equal(ice.wipe(ray(0)), null, 'a settled lid ignores stray gestures');
assert.equal(glove.visible, false);
assert.equal(ice.cleared, 1);
ice.reset();
for (const miss of [ray(1.1), ray(0, 0.1), ray(0, 2.5), new THREE.Ray(pod.position, new THREE.Vector3(0, 1, 0))]) {
  assert.equal(ice.wipe(miss), null, 'misses do not pose the hand or paint the film');
}
assert.equal(ice.cleared, 0);
assert.equal(ice.wipe(ray(0)), 0);
assert.ok(ice.contact.distanceTo(pod.localToWorld(new THREE.Vector3(0, 1.54, lid.r))) < 1e-6, 'drone tracks world contact');
const first = ice.cleared;
assert.ok(first > 0);
tick(3);
assert.ok(glove.visible && glove.digits.every((f) => f.rotation.x > 0), 'hand unfolds during the reach');
const fingers = glove.digits.map((f) => f.name);
assert.deepEqual(fingers, ['little', 'ring', 'middle', 'index', 'thumb']);
let draws = 0;
glove.traverse((part) => {
  if (!part.isMesh) return;
  draws++;
  const { position, color, normal } = part.geometry.attributes;
  assert.ok(position.count > 100 && position.count === color.count);
  assert.ok(position.array.every(Number.isFinite) && normal.array.every(Number.isFinite));
});
assert.equal(draws, 7, 'sleeve, palm and five digits each batch their painted details');
const gloveColor = glove.hand.geometry.attributes.color;
const initial = gloveColor.array.slice();
for (const preset of Object.values(SUIT_PRESETS)) {
  glove.setPalette(preset);
  assert.ok(gloveColor.array.every(Number.isFinite));
  if (preset !== SUIT_PRESETS.kestrel) assert.notDeepEqual(gloveColor.array, initial);
}
glove.setPalette(SUIT_PRESETS.kestrel);
assert.deepEqual(gloveColor.array, initial, 'restoring the original suit preserves painted shading');
tick(6);
assert.equal(ice.reach, 1);
assert.ok(glove.digits.every((f) => f.rotation.x === 0));
assert.equal(ice.wipe(ray(0)), 0);
assert.equal(ice.cleared, first, 'holding still cannot farm progress');
assert.ok(ice.wipe(ray(0.7)) > 0.5);
tick(4);
assert.ok(glove.sweep > 0);
assert.ok(Math.abs(glove.hand.rotation.y - 0.7) < 1e-6, 'palm stays tangent to curved glass');
assert.ok(ice.wipe(ray(-0.7)) > 1);
tick(7);
assert.ok(glove.sweep < 0, 'a reversal leads with the wrist');
assert.ok(ice.left.slice(41, 49).every((opacity) => opacity < 0.9), 'no holes between sparse pointer events');
tick(16);
assert.ok(ice.reach < 1 && glove.visible);
tick(19);
assert.equal(glove.visible, false, 'arm is stowed by the time the lid can rise');
assert.equal(ice.wipe(ray(0.9)), 0, 'separate gestures do not erase the ice between them');

ice.reset();
ice.wipe(ray(-0.2, 2.24));
ice.wipe(ray(0.2, 2.24));
tick(8);
assert.ok(ice.cleared > 0 && ice.cleared < first, 'the rim gets partial credit');
const sleeve = glove.arm;
sleeve.geometry.computeBoundingBox();
const end = new THREE.Vector3(0, sleeve.geometry.boundingBox.min.y, 0);
pod.worldToLocal(sleeve.localToWorld(end));
assert.ok(end.z <= 0 || end.y < 1.54 - end.z, 'sleeve extends out of view on a high reach');
ice.gone();
assert.ok(!glove.visible && !ice.icy && ice.cleared === 1, 'skip clears both pose and ice immediately');
ice.reset();
ice.reduced = true;
ice.wipe(ray(0));
ice.wipe(ray(0.5));
tick(1);
assert.equal(glove.sweep, 0);
assert.ok(Math.abs(glove.hand.position.y - 1.54) < 1e-6, 'no swing across the screen with reduced motion');
ice.reset();
ice.rate = 16;
tick(600);
assert.ok(ice.cleared > 0.36 && !glove.visible, 'passive thaw leaves the hand alone');
console.log('Cryo wipe, articulated glove and passive thaw passed.');
