// The screen clearance audit narrows large merged meshes before raycasting;
// it must still find anything that sits in front of a screen.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./three-loader.mjs', import.meta.url);
const THREE = await import('three');
const { auditScreenClearance } = await import('../src/speedrun.js');

const screen = new THREE.MeshBasicMaterial();
const wall = new THREE.MeshBasicMaterial({ color: 0x336699 });

function audit(...blockers) {
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), screen), ...blockers);
  return auditScreenClearance(scene, { panel: { material: screen } }, {});
}

// one merged mesh with triangles both far from and in front of the screen
function merged(material, z) {
  const near = new THREE.BoxGeometry(0.2, 0.2, 0.05).translate(0, 0, z).toNonIndexed();
  const far = new THREE.BoxGeometry(1, 1, 1).translate(30, 0, 0).toNonIndexed();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(
    [...far.attributes.position.array, ...near.attributes.position.array], 3,
  ));
  if (Array.isArray(material)) {
    geometry.addGroup(0, 36, 0);
    geometry.addGroup(36, 36, 1);
  }
  return new THREE.Mesh(geometry, material);
}

assert.deepEqual(audit(), { screenTris: 2, problems: [] });
assert.deepEqual(audit(merged(wall, 3)).problems, []);
assert.equal(audit(merged(wall, 0.3)).problems.length, 2);
assert.equal(audit(merged([screen.clone(), wall], 0.3)).problems.length, 2);
assert.match(audit(merged(wall, 0.3)).problems[0], /panel .* blocked 0\.2\d m out .* by #336699/);

const instanced = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.2, 0.05), wall, 1);
instanced.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, 0.3));
assert.equal(audit(instanced).problems.length, 2);

console.log('screenClearance: blockers in front of screens are still reported');
