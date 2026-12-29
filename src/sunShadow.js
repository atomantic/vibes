// Real-time sun shadows. One directional shadow map follows the viewer across
// the surface, snapped to whole texels so edges hold still as you walk. It is
// redrawn a few times fewer than the screen, and frozen off the surface.
import * as THREE from 'three';

const RADIUS = 92;
const DISTANCE = 420;
const _markScale = new THREE.Vector3();
const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();

// Observation Bay front window opening (matches src/room.js: x -6.5..6.5, y 1.0..4.0, z -8).
export const BAY_WINDOW_BOX = new THREE.Box3(
  new THREE.Vector3(-6.5, 1.0, -8.4),
  new THREE.Vector3(6.5, 4.0, -7.6),
);

// Observation Bay airlock opening in the front wall (matches src/room.js AIRLOCK: x -8.6..-6.8, y 0..2.8, z -8).
export const BAY_AIRLOCK_BOX = new THREE.Box3(
  new THREE.Vector3(-8.6, 0.0, -8.4),
  new THREE.Vector3(-6.8, 2.8, -7.6),
);

// Returns true when exterior sun shadows can be seen from `camera` in `zone`.
// The sealed interior `hallway` never sees the exterior directly; `pod` has
// panoramic exterior windows so it stays active; `bay` stays active whenever
// either the front window OR the airlock opening is in frustum.
export function isSurfaceShadowVisible(camera, zone, windowBox = BAY_WINDOW_BOX, airlockBox = BAY_AIRLOCK_BOX) {
  if (zone === 'hallway') return false;
  if (zone !== 'bay') return true;
  if (!camera) return true;
  camera.updateMatrixWorld();
  _projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_projScreen);
  return _frustum.intersectsBox(windowBox) || (!!airlockBox && _frustum.intersectsBox(airlockBox));
}

export function createDynamicCasterTracker(casters, { posEpsSq = 1e-4, rotDotEps = 1e-7 } = {}) {
  const entries = casters.map((obj) => ({
    obj,
    initialized: false,
    pos: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
  }));

  return {
    poll() {
      let moved = false;
      for (const entry of entries) {
        const { obj, pos, quat } = entry;
        if (!entry.initialized) {
          pos.copy(obj.position);
          quat.copy(obj.quaternion);
          entry.initialized = true;
          moved = true;
          continue;
        }
        const posMoved = obj.position.distanceToSquared(pos) > posEpsSq;
        const rotMoved = 1 - Math.abs(obj.quaternion.dot(quat)) > rotDotEps;
        if (posMoved || rotMoved) {
          pos.copy(obj.position);
          quat.copy(obj.quaternion);
          moved = true;
        }
      }
      return moved;
    },
    reset() {
      for (const entry of entries) entry.initialized = false;
    },
  };
}

export class SunShadow {
  constructor(renderer, sun, { size = 2048, every = 2 } = {}) {
    this.sun = sun;
    this.every = every;
    this.frame = 0;
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.focus = new THREE.Vector3();
    this._lastDir = new THREE.Vector3(NaN, NaN, NaN);
    this._lastA = NaN;
    this._lastB = NaN;
    this._wasActive = false;
    this.dirty = true;
    this._dynamicDirty = false;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    sun.castShadow = true;
    const s = sun.shadow;
    s.mapSize.set(size, size);
    s.autoUpdate = false;
    s.needsUpdate = true;
    s.bias = -0.0006;
    s.normalBias = 0.09;
    s.radius = 1.2;
    s.intensity = 0.68;
    const c = s.camera;
    c.left = c.bottom = -RADIUS;
    c.right = c.top = RADIUS;
    c.near = 1;
    c.far = DISTANCE * 2;
    c.updateProjectionMatrix();
  }

  setEnabled(on) {
    if (this.sun.castShadow === on) return;
    this.sun.castShadow = on;
    this.dirty = true;
    this.sun.shadow.needsUpdate = true;
  }

  markDirty() {
    this.dirty = true;
  }

  // `dir` points at the sun. `strength` fades shadows out as it sets.
  // Only redraws the shadow map when the snapped focus texel, sun direction,
  // shadow enable/active state, or dynamic casters change.
  update(focus, dir, { active = true, strength = 1, dynamicMoved = false } = {}) {
    const { sun, right, up } = this;
    if (dynamicMoved) this._dynamicDirty = true;
    if (!sun.castShadow || !active) {
      this._wasActive = false;
      return;
    }
    sun.shadow.intensity = 0.68 * strength;
    const becameActive = !this._wasActive;
    this._wasActive = true;
    const force = becameActive || this.dirty;
    if (!force && (this.frame++ % this.every)) return;
    right.set(dir.z, 0, -dir.x).normalize();
    up.crossVectors(dir, right).normalize();
    const texel = (RADIUS * 2) / sun.shadow.mapSize.x;
    const a = Math.round(focus.dot(right) / texel) * texel;
    const b = Math.round(focus.dot(up) / texel) * texel;
    const dirEps = Math.max(2e-3, (texel / RADIUS) * 4);
    const dirChanged =
      !Number.isFinite(this._lastDir.x) ||
      dir.distanceToSquared(this._lastDir) > dirEps * dirEps;
    const texelChanged = a !== this._lastA || b !== this._lastB;
    if (!force && !this._dynamicDirty && !dirChanged && !texelChanged) return;
    this._lastA = a;
    this._lastB = b;
    this._lastDir.copy(dir);
    this.dirty = false;
    this._dynamicDirty = false;
    this.focus.copy(right).multiplyScalar(a).addScaledVector(up, b).addScaledVector(dir, focus.dot(dir));
    sun.target.position.copy(this.focus);
    sun.position.copy(this.focus).addScaledVector(dir, DISTANCE);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
    sun.shadow.needsUpdate = true;
  }

  // Opaque lit surfaces under `root` receive shadows, and those at or above
  // `minRadius` world bounding radius cast shadows when `cast` is true.
  // Glows, glass, decals, and tiny decorative details are skipped as casters.
  static mark(root, { cast = true, minRadius = 0.75 } = {}) {
    if (cast && minRadius > 0) root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh || !o.material?.isMeshToonMaterial) return;
      o.receiveShadow = true;
      if (!cast || o.material.transparent || !o.visible) {
        o.castShadow = false;
        return;
      }
      if (minRadius <= 0 || o.isInstancedMesh) {
        o.castShadow = true;
        return;
      }
      const geo = o.geometry;
      if (geo && !geo.boundingSphere) geo.computeBoundingSphere();
      const baseRadius = geo?.boundingSphere?.radius ?? 0;
      o.getWorldScale(_markScale);
      const maxScale = Math.max(Math.abs(_markScale.x), Math.abs(_markScale.y), Math.abs(_markScale.z));
      o.castShadow = baseRadius * maxScale >= minRadius;
    });
  }
}
