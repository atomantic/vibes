import * as THREE from 'three';

export const DEFAULT_POOL_SIZE = 8;
export const DEFAULT_RANGE_MARGIN = 10;
export const DEFAULT_MAX_LERP_DISTANCE = 12;

function isParentVisible(obj) {
  let cur = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

function threeWindowFactor(dist, radius) {
  if (!(radius > 0 && Number.isFinite(radius))) return 1;
  const ratio = dist / radius;
  if (ratio >= 1) return 0;
  const r2 = ratio * ratio;
  const w = Math.max(0, 1 - r2 * r2);
  return w * w;
}

// Compute conservative actual illumination influence for a PointLight descriptor
// relative to the camera and its surrounding visible region (rangeMargin).
// Returns null when the light's finite radius cannot reach any point within
// rangeMargin metres of the camera.
export function computeLightInfluence(intensity, dist, distance, decay = 2, rangeMargin = DEFAULT_RANGE_MARGIN) {
  const hasFiniteRadius = distance > 0 && Number.isFinite(distance);
  if (hasFiniteRadius && dist >= distance + rangeMargin) return null;

  if (!hasFiniteRadius || dist < distance) {
    const win = threeWindowFactor(dist, distance);
    const effDist = Math.max(dist, 1);
    return {
      inRange: 1,
      influence: (intensity * win) / Math.pow(effDist, decay),
    };
  }

  // Camera is outside the light's finite radius, but within the conservative
  // visible-region margin (distance <= dist < distance + rangeMargin).
  const dSurf = Math.max(dist - rangeMargin, 1);
  const win = threeWindowFactor(dSurf, distance);
  return {
    inRange: 0,
    influence: (intensity * win) / Math.pow(dSurf, decay),
  };
}

// Fixed-size global PointLight pool permanently mounted at the scene root.
// Keeps NUM_POINT_LIGHTS invariant across every realm and distance threshold
// while selecting emitters by conservative actual influence (then priority)
// and snapping across large room or realm gaps instead of interpolating.
export class PointLightPool {
  constructor(scene, {
    size = DEFAULT_POOL_SIZE,
    rangeMargin = DEFAULT_RANGE_MARGIN,
    maxLerpDistance = DEFAULT_MAX_LERP_DISTANCE,
  } = {}) {
    this.scene = scene;
    this.size = Math.max(1, size | 0);
    this.rangeMargin = Math.max(0, rangeMargin);
    this.maxLerpDistance = Math.max(0, maxLerpDistance);
    this._maxLerpDistSq = this.maxLerpDistance * this.maxLerpDistance;
    this.lights = [];
    this.slots = [];
    this.descriptors = [];
    this._nextId = 0;
    this._candidates = [];
    this._winners = new Set();
    this._claimed = new Uint8Array(this.size);
    this._lastCameraPos = new THREE.Vector3();
    this._hasLastCameraPos = false;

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
      _inRange: 0,
      _influence: 0,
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
    let cameraJumped = false;
    if (cameraPos) {
      if (this._hasLastCameraPos && this._lastCameraPos.distanceToSquared(cameraPos) > this._maxLerpDistSq) {
        cameraJumped = true;
      }
      this._lastCameraPos.copy(cameraPos);
      this._hasLastCameraPos = true;
    }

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
      if (cameraPos) {
        d._distSq = d._worldPos.distanceToSquared(cameraPos);
        const dist = Math.sqrt(d._distSq);
        const score = computeLightInfluence(d.intensity, dist, d.distance, d.decay, this.rangeMargin);
        if (!score) continue;
        d._inRange = score.inRange;
        d._influence = score.influence;
      } else {
        d._distSq = 0;
        d._inRange = 1;
        d._influence = d.intensity;
      }
      candidates.push(d);
    }

    candidates.sort((a, b) => {
      if (b._inRange !== a._inRange) return b._inRange - a._inRange;
      const infDiff = b._influence - a._influence;
      if (Math.abs(infDiff) > 1e-6) return infDiff;
      if (b.priority !== a.priority) return b.priority - a.priority;
      if (a._distSq !== b._distSq) return a._distSq - b._distSq;
      return a.id - b.id;
    });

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

    // Apply target values with smooth blending (or immediate snap where requested
    // or when crossing large room/realm gaps).
    const safeDt = Math.max(0, dt || 0);
    const snapAll = immediate || safeDt <= 0 || cameraJumped;
    for (let i = 0; i < this.size; i++) {
      const slot = this.slots[i];
      const light = slot.light;
      light.visible = true;

      if (!claimed[i]) {
        slot.descriptor = null;
        if (snapAll) {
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
      const largeGap = light.position.distanceToSquared(d._worldPos) > this._maxLerpDistSq;

      light.distance = d.distance;
      light.decay = d.decay;

      if (snapAll || d.snap) {
        light.position.copy(d._worldPos);
        light.color.copy(d.color);
        light.intensity = d.intensity;
      } else if (wasDark || largeGap) {
        light.position.copy(d._worldPos);
        light.color.copy(d.color);
        if (!keptSame && largeGap && !wasDark) light.intensity = 0;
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
