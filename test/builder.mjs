// Node test for mergeGeometries (src/builder.js).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { mergeGeometries, Builder } = await import('../src/builder.js');

assert.equal(mergeGeometries([]), null, 'empty input');
assert.equal(mergeGeometries(null), null, 'non-array input');

// Indexed: offsets applied, inputs untouched.
const a = new THREE.BoxGeometry(1, 1, 1);
const b = new THREE.PlaneGeometry(1, 1);
const aIdx = Array.from(a.index.array);
const bIdx = Array.from(b.index.array);
const aCount = a.attributes.position.count;
const m = mergeGeometries([a, b]);
assert.equal(m.attributes.position.count, aCount + b.attributes.position.count);
assert.equal(m.index.count, aIdx.length + bIdx.length);
assert.deepEqual(Array.from(m.index.array.slice(0, aIdx.length)), aIdx);
assert.deepEqual(Array.from(m.index.array.slice(aIdx.length)), bIdx.map((i) => i + aCount));
assert.ok(m.index.array instanceof Uint16Array);
assert.deepEqual(Array.from(a.index.array), aIdx, 'input index not mutated');
assert.notEqual(m.attributes.position.array.buffer, a.attributes.position.array.buffer);

// Non-indexed.
const e1 = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
const e2 = new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1, 0));
const me = mergeGeometries([e1, e2]);
assert.equal(me.index, null);
assert.equal(me.attributes.position.count, e1.attributes.position.count + e2.attributes.position.count);

// Single geometry: independent copy that survives disposal of the source.
const s = new THREE.SphereGeometry(1, 8, 6);
const ms = mergeGeometries([s]);
const posBefore = Array.from(ms.attributes.position.array);
s.dispose();
s.attributes.position.array.fill(0);
assert.deepEqual(Array.from(ms.attributes.position.array), posBefore);
assert.equal(ms.index.count, s.index.count);

// More than 65535 vertices promotes to Uint32Array.
const big = () => new THREE.PlaneGeometry(1, 1, 200, 200); // 201*201 = 40401 verts
const mb = mergeGeometries([big(), big()]);
assert.ok(mb.attributes.position.count > 65535);
assert.ok(mb.index.array instanceof Uint32Array);
let maxIdx = 0;
for (const i of mb.index.array) if (i > maxIdx) maxIdx = i;
assert.equal(maxIdx, mb.attributes.position.count - 1);

// Mismatches return null.
const origError = console.error;
console.error = () => {};
try {
  assert.equal(mergeGeometries([new THREE.BoxGeometry(), e1]), null, 'indexed vs non-indexed');
  const noUv = new THREE.BoxGeometry();
  noUv.deleteAttribute('uv');
  assert.equal(mergeGeometries([new THREE.BoxGeometry(), noUv]), null, 'attribute sets differ');
  const f64 = new THREE.BoxGeometry();
  f64.setAttribute('uv', new THREE.BufferAttribute(new Float64Array(f64.attributes.uv.array), 2));
  assert.equal(mergeGeometries([new THREE.BoxGeometry(), f64]), null, 'array type differs');
} finally {
  console.error = origError;
}

// Builder.finish(): merged meshes and ink are frustum culled by default, with
// bounding spheres ready, and callers can opt out.
{
  const mat = new THREE.MeshBasicMaterial();
  const b = new Builder();
  b.box(1, 1, 1, mat, 10, 0, 0);
  b.box(1, 1, 1, mat, -10, 0, 0);
  const group = b.finish(new THREE.Group());
  assert.equal(group.children.length, 2, 'one merged mesh plus one ink LineSegments');
  for (const o of group.children) {
    assert.equal(o.frustumCulled, true, `${o.type} is frustum culled by default`);
    assert.ok(o.geometry.boundingSphere, `${o.type} has a bounding sphere`);
    assert.ok(o.geometry.boundingSphere.radius >= 10, 'bounding sphere spans every merged part');
  }
  const ob = new Builder();
  ob.box(1, 1, 1, mat, 0, 0, 0);
  for (const o of ob.finish(new THREE.Group(), { frustumCulled: false }).children) {
    assert.equal(o.frustumCulled, false, `${o.type} honours frustumCulled: false`);
  }
}

console.log('builder tests passed');
