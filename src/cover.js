// Share the actual walkable profiles with line of sight and projectile sweeps.
// First clip the ray to each candidate's bounds. Only sample the short part
// inside, so long shots over the grove don't scan every animal's triangles.
import * as THREE from 'three';
import { Controls } from './controls.js';

const start = new THREE.Vector3(), end = new THREE.Vector3();
const RADIUS = 0.045;

function intersect(o, origin, dir, length) {
  let x = origin.x, y = origin.y, z = origin.z, dx = dir.x, dy = dir.y, dz = dir.z;
  // Hull profile heights use the ship's deck as vertical datum. Convert the
  // horizontal ray to its frame just once, as Controls does for each column.
  if (o.frame) {
    start.set(x, 0, z);
    end.set(x + dx, 0, z + dz);
    o.frame.worldToLocal(start);
    o.frame.worldToLocal(end);
    x = start.x; z = start.z;
    dx = end.x - x; dz = end.z - z;
    y -= o.frame.position.y;
  }
  const pad = o.frame ? 0.1 : RADIUS; // bridge adjacent samples in a baked hull
  const r = o.r ?? o.rOut;
  let lo = 0, hi = length;
  function clip(p, v, min, max) {
    if (Math.abs(v) < 1e-9) return p >= min && p <= max;
    const a = (min - p) / v, b = (max - p) / v;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
    return hi >= lo;
  }
  if (!clip(y, dy, o.y0 - RADIUS, o.y1 + RADIUS)
    || !clip(x, dx, (o.x0 ?? o.x - r) - pad, (o.x1 ?? o.x + r) + pad)
    || !clip(z, dz, (o.z0 ?? o.z - r) - pad, (o.z1 ?? o.z + r) + pad)) return Infinity;
  if (r === undefined && !o.span && !o.except) return lo;
  function inside(t) {
    const px = x + dx * t, pz = z + dz * t;
    if (r !== undefined && (px - o.x) ** 2 + (pz - o.z) ** 2 > (r + pad) ** 2) return false;
    if (o.except && Controls.inRegion(o.except, px, pz)) return false;
    if (o.rIn && Math.hypot(px - o.x, pz - o.z) < o.rIn - pad) return false;
    const span = o.span ? o.span(px, pz, pad) : o;
    return span && y + dy * t >= span.y0 - RADIUS && y + dy * t <= span.y1 + RADIUS;
  }
  if (inside(lo)) return lo;
  while (lo < hi) {
    let t = Math.min(hi, lo + 0.085);
    if (inside(t)) {
      for (let i = 0; i < 5; i++) {
        const mid = (lo + t) / 2;
        if (inside(mid)) t = mid; else lo = mid;
      }
      return t;
    }
    lo = t;
  }
  return Infinity;
}

// dir is normalized. A miss is distinct from a hit exactly at the tip.
export function traceCover(obstacles, origin, dir, length) {
  let obstacle, t = length;
  if (typeof obstacles?.queryRay === 'function') {
    let bestSlot = -1;
    obstacles.queryRay(origin, dir, length, (o, slot, bestT) => {
      if (o.zone !== 'outdoors' || o.vehicleOnly || o.active === false) return bestT;
      if (!o.frame && (origin.y + Math.min(0, dir.y * bestT) > o.y1 + RADIUS
        || origin.y + Math.max(0, dir.y * bestT) < o.y0 - RADIUS)) return bestT;
      if (o.r !== undefined && !o.frame) {
        const x = o.x - origin.x, z = o.z - origin.z;
        const nearest = Math.min(bestT, Math.max(0, (x * dir.x + z * dir.z) / (dir.x ** 2 + dir.z ** 2 || 1)));
        if ((x - dir.x * nearest) ** 2 + (z - dir.z * nearest) ** 2 > (o.r + RADIUS) ** 2) return bestT;
      }
      const hit = intersect(o, origin, dir, bestT);
      if (hit < bestT || (hit === bestT && slot > bestSlot && Number.isFinite(hit))) {
        t = hit;
        obstacle = o;
        bestSlot = slot;
        return hit;
      }
      return bestT;
    });
    return obstacle ? { t, obstacle } : null;
  }
  for (const o of obstacles) {
    if (o.zone !== 'outdoors' || o.vehicleOnly || o.active === false) continue;
    if (!o.frame && (origin.y + Math.min(0, dir.y * t) > o.y1 + RADIUS
      || origin.y + Math.max(0, dir.y * t) < o.y0 - RADIUS)) continue;
    if (o.r !== undefined && !o.frame) {
      const x = o.x - origin.x, z = o.z - origin.z;
      const nearest = Math.min(t, Math.max(0, (x * dir.x + z * dir.z) / (dir.x ** 2 + dir.z ** 2 || 1)));
      if ((x - dir.x * nearest) ** 2 + (z - dir.z * nearest) ** 2 > (o.r + RADIUS) ** 2) continue;
    }
    const hit = intersect(o, origin, dir, t);
    if (hit <= t) { t = hit; obstacle = o; }
  }
  return obstacle ? { t, obstacle } : null;
}
