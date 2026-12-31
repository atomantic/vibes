// Exercise the actual merged deck meshes. The western windows must have
// a clear view in both directions, and the bay displays must face inward.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';
registerThreeLoader();

const THREE = await import('three');
const { rng } = await import('../src/util.js');
const { Builder } = await import('../src/builder.js');
const { buildRoom } = await import('../src/room.js');
const { Controls } = await import('../src/controls.js');
const { buildHallway, HALL } = await import('../src/hallway.js');
const { buildPod, POD } = await import('../src/annex.js');
const { auditScreenClearance } = await import('../src/speedrun.js');

const noop = () => {};
const ctx = new Proxy({ createLinearGradient: () => ({ addColorStop: noop }) }, {
  get: (target, key) => target[key] ?? noop,
});
globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
const material = () => new THREE.MeshBasicMaterial();
const mats = new Proxy({
  screens: [material(), material(), material()],
  glass: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.07 }),
}, { get: (target, key) => target[key] ??= material() });
const screens = {};
for (const id of ['bayStatus', 'bayWeather', 'bayVehicles', 'arcade', 'transit']) screens[id] = { material: material() };
const scene = new THREE.Scene();
let room;
for (const deck of ['bay', 'west']) {
  const builder = new Builder(), shellBuilder = new Builder();
  const args = { builder, shellBuilder, mats, screens };
  if (deck === 'bay') room = buildRoom(scene, { ...args, rng: rng(1337) });
  else {
    buildHallway(scene, { ...args, rng: rng(99) });
    const pod = buildPod(scene, { ...args, rng: rng(777) });
    pod.setSurface({
      mesaTop: () => 2, field: { density: () => 0.4 },
      road: [[0, -20]], camp: { x: 30, z: -160 }, beacon: { x: 0, z: -48 },
    });
    pod.holo.traverse((obj) => {
      if (obj.geometry) assert.equal(obj.layers.mask, 2, 'the survey stays out of the normal pass');
    });
  }
  builder.finish(scene);
  shellBuilder.finish(scene);
}
const audit = auditScreenClearance(scene, screens, mats);
assert.deepEqual(audit.problems, []);
assert.ok(audit.screenTris > 0);
const ray = new THREE.Raycaster();
function first(x, y, z, dx, dz, distance) {
  ray.set(new THREE.Vector3(x, y, z), new THREE.Vector3(dx, 0, dz));
  ray.far = distance;
  return ray.intersectObjects(scene.children, true).find((hit) => hit.object.isMesh)?.object.material;
}
for (const [x, key] of [[-2.6, 'bayVehicles'], [3.4, 'bayWeather']]) {
  assert.equal(first(x, 1.61, -4, 0, -1, 4), screens[key].material, key + ' readable from the bay');
}
for (let x = -12; x >= -22; x -= 2) {
  assert.equal(first(x, 1.65, POD.cz, 0, -1, 2), mats.glass);
  assert.equal(first(x, 1.65, HALL.z0 - 1, 0, 1, 2), mats.glass);
}
const prints = new Set();
const tiles = new Set();
for (const x of [-14, -16, -18, -20]) {
  prints.add(first(x, 1.65, POD.cz, 0, 1, 2));
  const { uv } = ray.intersectObjects(scene.children, true).find((hit) => hit.object.isMesh);
  tiles.add(uv.toArray().map((v) => v.toFixed(2)).join(','));
}
assert.equal(prints.size, 1, 'all four field plates share an atlas');
assert.equal(tiles.size, 4, 'the plates show four different animals');
assert.ok([...prints][0]?.map?.isCanvasTexture);
const walker = Object.assign(Object.create(Controls.prototype), { obstacles: room.obstacles });
assert.equal(room.doors.length, 3);
for (const door of room.doors) {
  const { mesh, center, exterior } = door;
  const dx = exterior ? 0 : 1, dz = exterior ? 1 : 0;
  const face = (side) => first(center.x + side * dx, 1.65, center.z + side * dz, -side * dx, -side * dz, 1.5);
  const passable = () => walker.canStandAt(center.x, center.y, center.z);
  assert.ok(prints.has(face(1)), 'door carries the same enamel markings');
  assert.equal(passable(), false);
  const far = new THREE.Vector3(20, 0, 20);
  door.update(0.1, far, null, center); // PIP-1 approaches ahead of the pilot
  assert.ok(door.open && !passable(), 'the seal is still too low to walk under');
  door.update(1, far, null, center);
  mesh.updateMatrixWorld();
  assert.ok(passable());
  for (const side of [-1, 1]) assert.equal(face(side), undefined, 'printed faces retract with the door');
  door.update(1, far);
  assert.equal(passable(), false);
  door.update(0, center);
  assert.ok(passable(), 'a pilot restored in the doorway clears the seal immediately');
  mesh.updateMatrixWorld();
}
for (const height of [0.3, 1.65, 1.94]) {
  for (const z of [POD.cz - 0.52, POD.cz, POD.cz + 0.52]) {
    assert.equal(first(HALL.x1 - 0.55, height, z, -1, 0, 16), undefined, 'clear passage to the table');
  }
}
console.log('Kestrel glazing, field plates, walking clearance and ' + audit.screenTris + ' screen triangles passed.');
