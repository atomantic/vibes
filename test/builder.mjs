// Node test for mergeGeometries (src/builder.js).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { mergeGeometries, Builder, cloneUnitCone } = await import('../src/builder.js');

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

// Helper to canonicalize undirected line segments so cached edge sets can be
// compared against THREE.EdgesGeometry independent of segment ordering.
function extractSegments(geo) {
  const arr = geo.attributes.position.array;
  const segs = [];
  for (let i = 0; i < arr.length; i += 6) {
    let a = [arr[i], arr[i + 1], arr[i + 2]];
    let b = [arr[i + 3], arr[i + 4], arr[i + 5]];
    if (a[0] > b[0] + 1e-6 || (Math.abs(a[0] - b[0]) <= 1e-6 && (a[1] > b[1] + 1e-6 || (Math.abs(a[1] - b[1]) <= 1e-6 && a[2] > b[2])))) {
      [a, b] = [b, a];
    }
    segs.push([...a, ...b]);
  }
  segs.sort((u, v) => {
    for (let k = 0; k < 6; k++) {
      if (Math.abs(u[k] - v[k]) > 1e-4) return u[k] - v[k];
    }
    return 0;
  });
  return segs;
}

function assertEdgesMatch(actualGeo, expectedGeo, label) {
  const actual = extractSegments(actualGeo);
  const expected = extractSegments(expectedGeo);
  assert.equal(actual.length, expected.length, `${label}: edge count (${actual.length} vs ${expected.length})`);
  for (let i = 0; i < expected.length; i++) {
    for (let k = 0; k < 6; k++) {
      assert.ok(
        Math.abs(actual[i][k] - expected[i][k]) < 1e-4,
        `${label}: segment ${i} coord ${k} differs (${actual[i][k]} vs ${expected[i][k]})`
      );
    }
  }
}

// Cached box edges match THREE.EdgesGeometry across transforms, angles, and fallbacks.
{
  const mat = new THREE.MeshBasicMaterial();
  const rigid = new THREE.Matrix4().compose(
    new THREE.Vector3(3, -1, 2),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -0.7, 0.2)),
    new THREE.Vector3(1.5, 1.5, 1.5)
  );
  const sheared = new THREE.Matrix4().makeShear(0.3, 0, 0, 0, 0, 0);
  const cases = [
    ['box default', [2.4, 1.3, 0.8, mat, 1, 2, 3, { rotX: 0.4, rotZ: -0.2, rotY: 0.7 }]],
    ['box rigid matrix', [1.2, 2.5, 0.5, mat, -2, 1, 0.5, { rotY: 0.3, matrix: rigid }]],
    ['box angle 10', [1, 1, 1, mat, 0, 0, 0, { angle: 10 }]],
    ['box angle 60', [2, 1, 3, mat, 0, 0, 0, { angle: 60 }]],
    ['box angle 90 fallback', [1, 2, 3, mat, 0, 0, 0, { angle: 90 }]],
    ['box angle 100 fallback', [1, 2, 3, mat, 0, 0, 0, { angle: 100 }]],
    ['box angle 0 fallback', [1, 2, 3, mat, 0, 0, 0, { angle: 0 }]],
    ['box sheared matrix fallback', [1, 2, 3, mat, 0, 0, 0, { matrix: sheared }]],
  ];
  for (const [label, args] of cases) {
    const b = new Builder();
    const g = b.box(...args);
    const angle = args[7]?.angle ?? 24;
    const expected = new THREE.EdgesGeometry(g, angle);
    assert.equal(b.ink.length, 1, `${label}: single ink geometry`);
    assertEdgesMatch(b.ink[0], expected, label);
    expected.dispose();
    b.finish(new THREE.Group());
  }
}

// Cached cyl edges match THREE.EdgesGeometry across straight, tapered, open, and cone-like frustums.
{
  const mat = new THREE.MeshBasicMaterial();
  const rigid = new THREE.Matrix4().compose(
    new THREE.Vector3(-4, 2, 1),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.2, 0.5, 0.4)),
    new THREE.Vector3(1, 1, 1)
  );
  const nonUniform = new THREE.Matrix4().makeScale(1, 2, 0.5);
  const cases = [
    ['cyl straight 8 seg', [1, 1, 2, 8, mat, 1, 2, 3, { rotX: 0.3, rotZ: -0.4, rotY: 0.8 }]],
    ['cyl straight 12 seg', [1, 1, 2, 12, mat, 0, 0, 0, {}]],
    ['cyl straight 24 seg angle 60', [1.35, 1.35, 0.1, 24, mat, 0, 1, 0, { angle: 60 }]],
    ['cyl frustum 7 seg angle 50 (caps only)', [1.6, 2.2, 0.8, 7, mat, 5, 0.2, -3, { angle: 50 }]],
    ['cyl frustum 7 seg angle 40 (side + caps)', [1.6, 2.2, 0.8, 7, mat, 5, 0.2, -3, { angle: 40 }]],
    ['cyl inverted frustum', [2.2, 0.9, 1.4, 8, mat, 0, 0, 0, { angle: 40 }]],
    ['cyl open straight', [1, 1, 2, 8, mat, 0, 0, 0, { open: true, angle: 40 }]],
    ['cyl open frustum', [0.5, 1.2, 1.8, 9, mat, 0, 0, 0, { open: true, angle: 60 }]],
    ['cyl zero top radius', [0, 1.2, 2.5, 6, mat, 0, 0, 0, { angle: 10 }]],
    ['cyl zero bot radius', [1.2, 0, 2.5, 6, mat, 0, 0, 0, { angle: 10 }]],
    ['cyl open cone', [0, 1.2, 2.5, 6, mat, 0, 0, 0, { open: true, angle: 10 }]],
    ['cyl 3 seg', [0.8, 1.1, 1.5, 3, mat, 0, 0, 0, { angle: 40 }]],
    ['cyl rigid matrix', [0.6, 1.0, 2.0, 7, mat, 1, 0, -1, { matrix: rigid, angle: 40 }]],
    ['cyl non-uniform matrix fallback', [0.6, 1.0, 2.0, 7, mat, 0, 0, 0, { matrix: nonUniform, angle: 40 }]],
  ];
  for (const [label, args] of cases) {
    const b = new Builder();
    const g = b.cyl(...args);
    const angle = args[8]?.angle ?? 40;
    const expected = new THREE.EdgesGeometry(g, angle);
    assert.equal(b.ink.length, 1, `${label}: single ink geometry`);
    assertEdgesMatch(b.ink[0], expected, label);
    expected.dispose();
    b.finish(new THREE.Group());
  }
}

// Cached cone helper and cloneUnitCone match THREE.EdgesGeometry.
{
  const mat = new THREE.MeshBasicMaterial();
  const cases = [
    ['cone crystal 6 seg', [0.45, 2.3, 6, mat, 4, 1.2, -7, { rotX: 0.3, rotZ: -0.25, angle: 10 }]],
    ['cone sage 5 seg', [0.18, 0.72, 5, mat, -2, 0.5, 3, { rotZ: 0.45, rotY: 1.9, angle: 10 }]],
    ['cone flat (base ring only)', [3.0, 0.2, 8, mat, 0, 0, 0, { angle: 45 }]],
    ['cone open fallback', [0.5, 1.5, 6, mat, 0, 0, 0, { open: true, angle: 10 }]],
    ['cone angle 0 fallback', [0.5, 1.5, 6, mat, 0, 0, 0, { angle: 0 }]],
  ];
  for (const [label, args] of cases) {
    const b = new Builder();
    const g = b.cone(...args);
    const angle = args[7]?.angle ?? 24;
    const expected = new THREE.EdgesGeometry(g, angle);
    assert.equal(b.ink.length, 1, `${label}: single ink geometry`);
    assertEdgesMatch(b.ink[0], expected, label);
    expected.dispose();
    b.finish(new THREE.Group());
  }

  // Plains sage custom pivot transform order via cloneUnitCone.
  const { geometry: sageMesh, edges: sageEdges } = cloneUnitCone(0.18, 0.72, 5, { angle: 10 });
  for (const g of [sageMesh, sageEdges]) {
    g.translate(0, 0.36, 0);
    g.rotateZ(0.42);
    g.rotateY(2.1);
    g.translate(10, 1.5, -8);
  }
  const expectedSage = new THREE.EdgesGeometry(sageMesh, 10);
  assertEdgesMatch(sageEdges, expectedSage, 'cloneUnitCone sage transform');
  expectedSage.dispose();
  sageMesh.dispose();
  sageEdges.dispose();
}

// Builder.add precomputed edges + track wiring and repeated finish() disposal safety.
{
  const mat = new THREE.MeshBasicMaterial();
  const track = [];
  const b1 = new Builder();
  b1.box(1, 2, 3, mat, 1, 2, 3, { track });
  b1.cyl(0.5, 0.8, 1.5, 6, mat, -1, 0, 2, { track });
  b1.cone(0.4, 2.0, 6, mat, 2, 0.6, -1, { angle: 10, track });
  const { geometry: cg, edges: ce } = cloneUnitCone(0.2, 0.8, 5, { angle: 10 });
  b1.add(cg, mat, { angle: 10, edges: ce, track });
  const g1 = b1.finish(new THREE.Group());
  // 4 meshes + 4 ink edge sets = 8 tracked ranges.
  assert.equal(track.length, 8, 'track records both mesh and ink ranges for all 4 primitives');
  const meshAttr = g1.children.find((c) => c.isMesh).geometry.attributes.position;
  const inkAttr = g1.children.find((c) => c.isLineSegments).geometry.attributes.position;
  const meshTracked = track.filter((t) => t.attr === meshAttr);
  const inkTracked = track.filter((t) => t.attr === inkAttr);
  assert.equal(meshTracked.length, 4, '4 mesh ranges tracked');
  assert.equal(inkTracked.length, 4, '4 ink ranges tracked');
  assert.equal(meshTracked.reduce((s, t) => s + t.count, 0), meshAttr.count, 'tracked mesh verts sum to merged mesh');
  assert.equal(inkTracked.reduce((s, t) => s + t.count, 0), inkAttr.count, 'tracked ink verts sum to merged ink');

  // Repeated finish() calls dispose per-instance geometries without corrupting cached templates.
  const b2 = new Builder();
  const box2 = b2.box(1, 2, 3, mat, 1, 2, 3);
  const cyl2 = b2.cyl(0.5, 0.8, 1.5, 6, mat, -1, 0, 2);
  const cone2 = b2.cone(0.4, 2.0, 6, mat, 2, 0.6, -1, { angle: 10 });
  const expBox = new THREE.EdgesGeometry(box2, 24);
  const expCyl = new THREE.EdgesGeometry(cyl2, 40);
  const expCone = new THREE.EdgesGeometry(cone2, 10);
  assertEdgesMatch(b2.ink[0], expBox, 'cached box template intact after finish()');
  assertEdgesMatch(b2.ink[1], expCyl, 'cached cyl template intact after finish()');
  assertEdgesMatch(b2.ink[2], expCone, 'cached cone template intact after finish()');
  expBox.dispose();
  expCyl.dispose();
  expCone.dispose();
  b2.finish(new THREE.Group());
}

// Helper to count synchronous THREE.EdgesGeometry constructions.
function countEdgesCalls(fn) {
  let calls = 0;
  const orig = THREE.BufferGeometry.prototype.setAttribute;
  THREE.BufferGeometry.prototype.setAttribute = function (name, attr) {
    if (this.type === 'EdgesGeometry' && name === 'position') calls++;
    return orig.call(this, name, attr);
  };
  try {
    return { result: fn(), calls };
  } finally {
    THREE.BufferGeometry.prototype.setAttribute = orig;
  }
}

// Builder({ asyncInk: true }): zero sync EdgesGeometry for non-tracked geometry,
// layer-1 attachment with boundingSphere & frustumCulled after inkReady, and
// exact parity with synchronous Builder.
{
  const mat = new THREE.MeshBasicMaterial();
  const makePair = () => {
    const s = new THREE.SphereGeometry(0.8, 10, 8);
    s.translate(3, 1, -2);
    const ico = new THREE.IcosahedronGeometry(1.1, 0);
    ico.translate(-4, 0.5, 2);
    return [s, ico];
  };

  const syncB = new Builder();
  for (const g of makePair()) syncB.add(g, mat, { angle: 30 });
  const syncGroup = syncB.finish(new THREE.Group());
  const syncInk = syncGroup.children.find((c) => c.isLineSegments);

  const [asyncS, asyncIco] = makePair();
  let disposedS = 0;
  let disposedIco = 0;
  asyncS.addEventListener('dispose', () => { disposedS++; });
  asyncIco.addEventListener('dispose', () => { disposedIco++; });

  const { result: asyncGroup, calls: syncCalls } = countEdgesCalls(() => {
    const ab = new Builder({ asyncInk: true, inkBudgetMs: 4 });
    ab.add(asyncS, mat, { angle: 30 });
    ab.add(asyncIco, mat, { angle: 30 });
    return ab.finish(new THREE.Group());
  });

  assert.equal(syncCalls, 0, 'asyncInk Builder must make 0 synchronous EdgesGeometry calls for non-tracked geometry');
  assert.equal(
    asyncGroup.children.filter((c) => c.isMesh).length,
    syncGroup.children.filter((c) => c.isMesh).length,
    'solid merged meshes mount immediately with sync parity',
  );
  assert.equal(asyncGroup.children.filter((c) => c.isLineSegments).length, 0, 'no sync LineSegments before inkReady');
  assert.equal(disposedS, 0, 'kept geometry not disposed before async ink runs');
  assert.equal(disposedIco, 0, 'kept geometry not disposed before async ink runs');
  assert.equal(typeof asyncGroup.userData.inkReady?.then, 'function', 'group.userData.inkReady is a Promise');

  await asyncGroup.userData.inkReady;

  const asyncInks = asyncGroup.children.filter((c) => c.isLineSegments);
  assert.equal(asyncInks.length, 1, 'one merged async LineSegments attached after inkReady');
  assert.equal(asyncInks[0].layers.mask, 1 << 1, 'async ink rides layer 1');
  assert.equal(asyncInks[0].frustumCulled, true, 'async ink respects default frustumCulled: true');
  assert.ok(asyncInks[0].geometry.boundingSphere, 'async ink computes boundingSphere');
  assert.equal(disposedS, 1, 'kept geometry disposed once after async ink');
  assert.equal(disposedIco, 1, 'kept geometry disposed once after async ink');
  assertEdgesMatch(asyncInks[0].geometry, syncInk.geometry, 'asyncInk edge parity with sync Builder');

  // frustumCulled: false is forwarded to async ink LineSegments.
  const nb = new Builder({ asyncInk: true });
  nb.add(new THREE.IcosahedronGeometry(1, 0), mat, { angle: 24 });
  const nGroup = nb.finish(new THREE.Group(), { frustumCulled: false });
  await nGroup.userData.inkReady;
  const nInk = nGroup.children.find((c) => c.isLineSegments);
  assert.equal(nInk.frustumCulled, false, 'async ink honours frustumCulled: false');
}

// Builder({ asyncInk: true }): tracked entries remain synchronous with preserved track offsets,
// while non-tracked entries in the same Builder defer via inkReady.
{
  const mat = new THREE.MeshBasicMaterial();
  const track = [];
  const { result: group, calls: syncCalls } = countEdgesCalls(() => {
    const b = new Builder({ asyncInk: true });
    const trackedGeo = new THREE.IcosahedronGeometry(1.2, 0);
    trackedGeo.translate(2, 0, 0);
    b.add(trackedGeo, mat, { angle: 30, track });
    const deferredGeo = new THREE.IcosahedronGeometry(0.9, 0);
    deferredGeo.translate(-3, 0, 0);
    b.add(deferredGeo, mat, { angle: 30 });
    return b.finish(new THREE.Group());
  });

  assert.equal(syncCalls, 1, 'only the tracked entry invokes EdgesGeometry synchronously');
  assert.equal(track.length, 2, 'tracked entry records both mesh and ink offsets synchronously');
  const meshAttr = group.children.find((c) => c.isMesh).geometry.attributes.position;
  const syncInkAttr = group.children.find((c) => c.isLineSegments).geometry.attributes.position;
  assert.equal(track[0].attr, meshAttr, 'track[0] points to merged mesh position buffer');
  assert.equal(track[1].attr, syncInkAttr, 'track[1] points to sync ink position buffer');
  assert.ok(track[0].count > 0 && track[1].count > 0, 'track counts are non-zero');
  assert.equal(group.children.filter((c) => c.isLineSegments).length, 1, 'only tracked ink mounted synchronously');

  await group.userData.inkReady;
  const allInks = group.children.filter((c) => c.isLineSegments);
  assert.equal(allInks.length, 2, 'deferred non-tracked ink attaches alongside tracked sync ink');
  for (const segs of allInks) assert.equal(segs.layers.mask, 1 << 1, 'all ink LineSegments ride layer 1');
  assert.equal(track[0].attr, meshAttr, 'mesh track offset preserved after inkReady');
  assert.equal(track[1].attr, syncInkAttr, 'ink track offset preserved after inkReady');
}

console.log('builder tests passed');
