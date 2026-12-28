// Shared Three.js collision and instanced-mesh helpers for orbital combat and
// asteroid mining. Kept separate from src/util.js so util.js remains zero-dep.
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();

// Distance along segment [p0, p0 + dir * len] where it first enters the sphere
// (center, radius), or -1 on a miss.
export function segSphereHit(p0, dir, len, center, radius) {
  const ocx = p0.x - center.x;
  const ocy = p0.y - center.y;
  const ocz = p0.z - center.z;
  const b = ocx * dir.x + ocy * dir.y + ocz * dir.z;
  const c = ocx * ocx + ocy * ocy + ocz * ocz - radius * radius;
  if (c <= 0) return 0; // starts inside sphere
  if (b > 0) return -1; // moving away
  const disc = b * b - c;
  if (disc < 0) return -1;
  const t = -b - Math.sqrt(disc);
  return t >= 0 && t <= len ? t : -1;
}

// Orient active projectile slots along their travel direction and zero-scale
// inactive slots in an InstancedMesh.
export function updateOrientedInstances(items, mesh) {
  let any = false;
  for (let i = 0; i < items.length; i++) {
    if (items[i].life > 0) {
      any = true;
      break;
    }
  }
  if (!any) {
    mesh.count = 0;
    return;
  }
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.life > 0) {
      _q.setFromUnitVectors(UP, item.dir);
      _m.compose(item.pos, _q, _s.set(1, 1, 1));
    } else {
      _m.makeScale(0, 0, 0);
    }
    mesh.setMatrixAt(i, _m);
  }
  mesh.count = items.length;
  mesh.instanceMatrix.needsUpdate = true;
}

// Advance expanding shockwave/fracture rings, billboard them toward the camera,
// and sync the InstancedMesh count and matrix buffer.
export function updateExpandingRings(rings, mesh, dt, camera, growth) {
  let any = false;
  for (let i = 0; i < rings.length; i++) {
    if (rings[i].life > 0) {
      any = true;
      break;
    }
  }
  if (!any) {
    mesh.count = 0;
    return;
  }
  const faceQuat = camera ? camera.quaternion : _q.identity();
  for (let i = 0; i < rings.length; i++) {
    const rg = rings[i];
    if (rg.life > 0) {
      rg.life = Math.max(0, rg.life - dt);
      const u = 1 - rg.life / rg.maxLife;
      const sc = (rg.radius ?? rg.size) * (0.4 + u * growth);
      _m.compose(rg.pos, faceQuat, _s.set(sc, sc, sc));
    } else {
      _m.makeScale(0, 0, 0);
    }
    mesh.setMatrixAt(i, _m);
  }
  mesh.count = rings.length;
  mesh.instanceMatrix.needsUpdate = true;
}
