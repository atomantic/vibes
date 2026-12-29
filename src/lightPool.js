import * as THREE from 'three';

export const DEFAULT_POOL_SIZE = 8;

function isParentVisible(obj) {
  let cur = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

// Fixed-size global PointLight pool permanently mounted at the scene root.
// Keeps NUM_POINT_LIGHTS invariant across every realm and distance threshold
// while smoothly assigning the highest-priority nearby light descriptors each frame.
export class PointLightPool {
  constructor(scene, { size = DEFAULT_POOL_SIZE } = {}) {
    this.scene = scene;
    this.size = Math.max(1, size | 0);
    this.lights = [];
    this.slots = [];
    this.descriptors = [];
    this._nextId = 0;
    this._candidates = [];
    this._winners = new Set();
    this._claimed = new Uint8Array(this.size);

    for (let i = 0; i < this.size; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 20, 2);
      light.visible = true;
      scene?.add(light);
      this.lights.push(light);
      this.slots.push({ light, descriptor: null });
    }
  }

  register(spec = {}) {
    const position = spec.position?.isVector3
      ? spec.position.clone()
      : Array.isArray(spec.position)
        ? new THREE.Vector3(spec.position[0] || 0, spec.position[1] || 0, spec.position[2] || 0)
        : new THREE.Vector3(spec.x || 0, spec.y || 0, spec.z || 0);
    const color = spec.color?.isColor
      ? spec.color.clone()
      : new THREE.Color(spec.color ?? 0xffffff);
    const desc = {
      id: ++this._nextId,
      position,
      color,
      intensity: spec.intensity ?? 0,
      distance: spec.distance ?? 20,
      decay: spec.decay ?? 2,
      priority: spec.priority ?? 0,
      parent: spec.parent ?? null,
      group: spec.group ?? null,
      visible: spec.visible ?? true,
      snap: Boolean(spec.snap),
      _worldPos: new THREE.Vector3(),
      _distSq: 0,
    };
    this.descriptors.push(desc);
    return desc;
  }

  unregister(desc) {
    const idx = this.descriptors.indexOf(desc);
    if (idx >= 0) this.descriptors.splice(idx, 1);
    for (const slot of this.slots) {
      if (slot.descriptor === desc) slot.descriptor = null;
    }
  }

  update(dt, cameraPos = null, { immediate = false } = {}) {
    const candidates = this._candidates;
    candidates.length = 0;

    for (let i = 0; i < this.descriptors.length; i++) {
      const d = this.descriptors[i];
      if (!d.visible || !(d.intensity > 0.001)) continue;
      if (d.group && !d.group.visible) continue;
      if (d.parent) {
        if (!isParentVisible(d.parent)) continue;
        d.parent.updateWorldMatrix(true, false);
        d._worldPos.copy(d.position).applyMatrix4(d.parent.matrixWorld);
      } else {
        d._worldPos.copy(d.position);
      }
      d._distSq = cameraPos ? d._worldPos.distanceToSquared(cameraPos) : 0;
      candidates.push(d);
    }

    candidates.sort((a, b) => (b.priority - a.priority) || (a._distSq - b._distSq) || (a.id - b.id));

    const winCount = Math.min(this.size, candidates.length);
    const winners = this._winners;
    winners.clear();
    for (let i = 0; i < winCount; i++) winners.add(candidates[i]);

    const claimed = this._claimed;
    claimed.fill(0);

    // Sticky pass: keep active winners in their existing pool slots to avoid light hopping.
    for (let i = 0; i < this.size; i++) {
      const slot = this.slots[i];
      if (slot.descriptor && winners.has(slot.descriptor)) {
        claimed[i] = 1;
        winners.delete(slot.descriptor);
      }
    }

    // Assign remaining winners to free slots (preferring the dimmest free slot).
    for (const d of winners) {
      let bestIdx = -1;
      let bestIntensity = Infinity;
      for (let i = 0; i < this.size; i++) {
        if (claimed[i]) continue;
        const val = this.slots[i].light.intensity;
        if (val < bestIntensity) {
          bestIntensity = val;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        claimed[bestIdx] = 2; // newly assigned
        this.slots[bestIdx].descriptor = d;
      }
    }

    // Apply target values with smooth blending (or immediate snap where requested).
    const safeDt = Math.max(0, dt || 0);
    for (let i = 0; i < this.size; i++) {
      const slot = this.slots[i];
      const light = slot.light;
      light.visible = true;

      if (!claimed[i]) {
        slot.descriptor = null;
        if (immediate || safeDt <= 0) {
          light.intensity = 0;
        } else if (light.intensity > 0) {
          const a = 1 - Math.exp(-12 * safeDt);
          light.intensity += (0 - light.intensity) * a;
          if (light.intensity < 0.01) light.intensity = 0;
        }
        continue;
      }

      const d = slot.descriptor;
      const keptSame = claimed[i] === 1;
      const wasDark = !keptSame && light.intensity < 0.01;

      light.distance = d.distance;
      light.decay = d.decay;

      if (immediate || safeDt <= 0 || d.snap) {
        light.position.copy(d._worldPos);
        light.color.copy(d.color);
        light.intensity = d.intensity;
      } else if (wasDark) {
        light.position.copy(d._worldPos);
        light.color.copy(d.color);
        const a = 1 - Math.exp(-12 * safeDt);
        light.intensity += (d.intensity - light.intensity) * a;
      } else {
        const rate = keptSame ? 14 : 10;
        const a = 1 - Math.exp(-rate * safeDt);
        light.position.lerp(d._worldPos, a);
        light.color.lerp(d.color, a);
        light.intensity += (d.intensity - light.intensity) * a;
      }
    }
  }
}
