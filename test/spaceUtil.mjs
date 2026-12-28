// Pure-Node unit tests for shared orbital helpers (src/spaceUtil.js).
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
const { segSphereHit, updateOrientedInstances, updateExpandingRings } = await import('../src/spaceUtil.js');

function approx(a, b, eps = 1e-5, msg) {
  assert.ok(Math.abs(a - b) <= eps, `${msg ?? 'approx'}: expected ${a} ≈ ${b}`);
}

// --- segSphereHit ---
{
  const center = new THREE.Vector3(10, 0, 0);
  const dir = new THREE.Vector3(1, 0, 0);

  // Direct hit from outside
  const tHit = segSphereHit(new THREE.Vector3(0, 0, 0), dir, 20, center, 2);
  approx(tHit, 8, 1e-6, 'direct hit enters sphere at distance 8');

  // Segment too short to reach sphere
  assert.equal(segSphereHit(new THREE.Vector3(0, 0, 0), dir, 7.9, center, 2), -1, 'short segment misses');

  // Segment reaches exact surface boundary
  approx(segSphereHit(new THREE.Vector3(0, 0, 0), dir, 8, center, 2), 8, 1e-6, 'exact boundary hit');

  // Starting inside sphere returns 0
  assert.equal(segSphereHit(new THREE.Vector3(9, 0.5, 0), dir, 5, center, 2), 0, 'origin inside sphere returns 0');

  // Moving away from sphere misses
  assert.equal(segSphereHit(new THREE.Vector3(0, 0, 0), new THREE.Vector3(-1, 0, 0), 50, center, 2), -1, 'ray moving away misses');

  // Off-axis miss
  assert.equal(segSphereHit(new THREE.Vector3(0, 3, 0), dir, 20, center, 2), -1, 'off-axis ray misses');

  // Tangential hit
  approx(segSphereHit(new THREE.Vector3(0, 2, 0), dir, 20, center, 2), 10, 1e-6, 'tangential ray hits at center x');
}

// --- updateOrientedInstances ---
{
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 3);
  mesh.count = 3;
  const items = [
    { life: 0, pos: new THREE.Vector3(1, 2, 3), dir: new THREE.Vector3(1, 0, 0) },
    { life: 0, pos: new THREE.Vector3(4, 5, 6), dir: new THREE.Vector3(0, 1, 0) },
    { life: 0, pos: new THREE.Vector3(7, 8, 9), dir: new THREE.Vector3(0, 0, 1) },
  ];

  // Inactive pool sets count to 0, does not flag instanceMatrix.needsUpdate, and performs 0 setMatrixAt writes
  mesh.instanceMatrix.version = 0;
  let boltWrites = 0;
  const origBoltSet = mesh.setMatrixAt;
  mesh.setMatrixAt = function (...args) { boltWrites += 1; return origBoltSet.apply(this, args); };
  updateOrientedInstances(items, mesh);
  mesh.setMatrixAt = origBoltSet;
  assert.equal(mesh.count, 0, 'inactive pool sets mesh.count to 0');
  assert.equal(mesh.instanceMatrix.version, 0, 'inactive pool does not mark instanceMatrix dirty');
  assert.equal(boltWrites, 0, 'inactive pool performs 0 setMatrixAt writes');

  // Active slot orients +Y along dir at pos with unit scale; inactive slots zero-scale
  items[1].life = 1.0;
  items[1].pos.set(10, 20, 30);
  items[1].dir.set(0, 0, 1);
  updateOrientedInstances(items, mesh);
  assert.equal(mesh.count, items.length, 'active pool sets mesh.count to items.length');
  assert.equal(mesh.instanceMatrix.version, 1, 'active pool marks instanceMatrix dirty');

  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  mesh.getMatrixAt(1, mat);
  mat.decompose(pos, quat, scale);
  approx(pos.x, 10, 1e-5, 'active slot pos.x');
  approx(pos.y, 20, 1e-5, 'active slot pos.y');
  approx(pos.z, 30, 1e-5, 'active slot pos.z');
  approx(scale.x, 1, 1e-5, 'active slot unit scale.x');
  approx(scale.y, 1, 1e-5, 'active slot unit scale.y');
  approx(scale.z, 1, 1e-5, 'active slot unit scale.z');
  const mappedUp = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
  approx(mappedUp.x, 0, 1e-5, 'oriented up.x');
  approx(mappedUp.y, 0, 1e-5, 'oriented up.y');
  approx(mappedUp.z, 1, 1e-5, 'oriented up.z');

  mesh.getMatrixAt(0, mat);
  mat.decompose(pos, quat, scale);
  assert.equal(scale.x, 0, 'inactive slot zero-scaled x');
  assert.equal(scale.y, 0, 'inactive slot zero-scaled y');
  assert.equal(scale.z, 0, 'inactive slot zero-scaled z');
}

// --- updateExpandingRings ---
{
  const mesh = new THREE.InstancedMesh(new THREE.RingGeometry(0.5, 1, 8), new THREE.MeshBasicMaterial(), 2);
  const rings = [
    { life: 0, maxLife: 1, radius: 10, pos: new THREE.Vector3(1, 2, 3) },
    { life: 0, maxLife: 1, size: 20, pos: new THREE.Vector3(4, 5, 6) },
  ];

  // Inactive pool
  mesh.count = 2;
  mesh.instanceMatrix.version = 0;
  updateExpandingRings(rings, mesh, 0.25, null, 2.1);
  assert.equal(mesh.count, 0, 'inactive ring pool sets mesh.count to 0');
  assert.equal(mesh.instanceMatrix.version, 0, 'inactive ring pool does not mark instanceMatrix dirty');

  // Active rings with both `radius` and `size`, and explicit camera quaternion
  rings[0].life = 1.0;
  rings[1].life = 0.5;
  const camera = { quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2) };
  updateExpandingRings(rings, mesh, 0.25, camera, 2.0);
  assert.equal(mesh.count, 2, 'active ring pool sets mesh.count to rings.length');
  assert.equal(mesh.instanceMatrix.version, 1, 'active ring pool marks instanceMatrix dirty');
  approx(rings[0].life, 0.75, 1e-6, 'ring 0 life decremented');
  approx(rings[1].life, 0.25, 1e-6, 'ring 1 life decremented');

  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  // Ring 0 uses `radius`: u = 1 - 0.75 / 1 = 0.25, sc = 10 * (0.4 + 0.25 * 2.0) = 9.0
  mesh.getMatrixAt(0, mat);
  mat.decompose(pos, quat, scale);
  approx(pos.x, 1, 1e-5, 'ring 0 pos.x');
  approx(scale.x, 9.0, 1e-5, 'ring 0 scale from radius');
  approx(quat.angleTo(camera.quaternion), 0, 1e-5, 'ring 0 billboards toward camera');

  // Ring 1 uses `size`: u = 1 - 0.25 / 1 = 0.75, sc = 20 * (0.4 + 0.75 * 2.0) = 38.0
  mesh.getMatrixAt(1, mat);
  mat.decompose(pos, quat, scale);
  approx(pos.x, 4, 1e-5, 'ring 1 pos.x');
  approx(scale.x, 38.0, 1e-5, 'ring 1 scale from size');

  // Null camera falls back to identity quaternion and clamps life at 0
  updateExpandingRings(rings, mesh, 1.0, null, 2.8);
  assert.equal(rings[0].life, 0, 'ring 0 life clamped at 0');
  assert.equal(rings[1].life, 0, 'ring 1 life clamped at 0');
  mesh.getMatrixAt(0, mat);
  mat.decompose(pos, quat, scale);
  approx(quat.angleTo(new THREE.Quaternion()), 0, 1e-5, 'null camera falls back to identity quaternion');
  // At u = 1.0: sc = 10 * (0.4 + 1.0 * 2.8) = 32.0
  approx(scale.x, 32.0, 1e-5, 'ring 0 final expanded scale');

  // Next tick all rings are inactive
  updateExpandingRings(rings, mesh, 0.1, null, 2.8);
  assert.equal(mesh.count, 0, 'expired rings set mesh.count to 0 on following tick');
}

console.log('spaceUtil tests passed');
