// Real-time sun shadows. One directional shadow map follows the viewer across
// the surface, snapped to whole texels so edges hold still as you walk. It is
// redrawn a few times fewer than the screen, and frozen off the surface.
import * as THREE from 'three';

const RADIUS = 92;
const DISTANCE = 420;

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
    const dirChanged =
      Math.abs(dir.x - this._lastDir.x) > 1e-4 ||
      Math.abs(dir.y - this._lastDir.y) > 1e-4 ||
      Math.abs(dir.z - this._lastDir.z) > 1e-4;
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

  // Opaque lit surfaces under `root` cast and receive. Glows, glass and decals
  // use unlit or transparent materials and are left alone.
  static mark(root, { cast = true } = {}) {
    root.traverse((o) => {
      if (!o.isMesh || !o.material?.isMeshToonMaterial) return;
      o.receiveShadow = true;
      o.castShadow = cast && !o.material.transparent && o.visible;
    });
  }
}
