// The living field: one baked texture that everything rooted in the plains
// reads. Red is the ground height, green the meadow density and blue a slow
// colour drift. The meadow shader plants grass from it, the terrain shader
// tints the ground with it, and the world map draws from the same numbers, so
// all three always agree. A second, finer raster holds the top of every mesa.
import * as THREE from 'three';
import { fbm, clamp } from './util.js';

export const FIELD_HALF = 512; // metres from the origin to each edge
const RES = 512;
const CELL = (FIELD_HALF * 2) / RES;
const MESA_RES = 1024;
const MESA_CELL = (FIELD_HALF * 2) / MESA_RES;

const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Meadows grow in broad drifts with bare sand between them.
export function meadowNoise(x, z) {
  return smoothstep(0.4, 0.6, fbm(x * 0.0125 + 31.7, z * 0.0125 - 12.4, 3));
}

// `clear(x, z, h)` returns 0..1: how open the ground is (0 on roads and pads).
// `spots` are circles { x, z, r } where nothing grows, feathered by `soft`.
export function bakeField({ height, clear, spots }) {
  const density = new Float32Array(RES * RES);
  const heights = new Float32Array(RES * RES);
  const drift = new Float32Array(RES * RES);
  const at = (i) => (i + 0.5) * CELL - FIELD_HALF;
  for (let j = 0; j < RES; j++) {
    for (let i = 0; i < RES; i++) {
      const x = at(i), z = at(j), k = j * RES + i;
      const h = height(x, z);
      heights[k] = h;
      const open = clear(x, z, h);
      density[k] = open > 0 ? meadowNoise(x, z) * open : 0;
      drift[k] = smoothstep(0.34, 0.66, fbm(x * 0.006 - 7.1, z * 0.006 + 4.9, 2));
    }
  }
  for (const s of spots) {
    const soft = s.soft ?? 2.5, reach = s.r + soft;
    const i0 = Math.max(0, Math.floor((s.x - reach + FIELD_HALF) / CELL)), i1 = Math.min(RES - 1, Math.ceil((s.x + reach + FIELD_HALF) / CELL));
    const j0 = Math.max(0, Math.floor((s.z - reach + FIELD_HALF) / CELL)), j1 = Math.min(RES - 1, Math.ceil((s.z + reach + FIELD_HALF) / CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) density[j * RES + i] *= smoothstep(s.r, reach, Math.hypot(at(i) - s.x, at(j) - s.z));
    }
  }
  const half = THREE.DataUtils.toHalfFloat;
  const data = new Uint16Array(RES * RES * 4);
  for (let k = 0; k < RES * RES; k++) {
    data[k * 4] = half(heights[k]);
    data[k * 4 + 1] = half(density[k]);
    data[k * 4 + 2] = half(drift[k]);
    data[k * 4 + 3] = half(1);
  }
  const texture = new THREE.DataTexture(data, RES, RES, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  const sample = (arr, x, z) => {
    const i = Math.floor((x + FIELD_HALF) / CELL), j = Math.floor((z + FIELD_HALF) / CELL);
    if (i < 0 || j < 0 || i >= RES || j >= RES) return 0;
    return arr[j * RES + i];
  };
  const sampleHeight = (x, z) => {
    if (!(x >= -FIELD_HALF && x <= FIELD_HALF && z >= -FIELD_HALF && z <= FIELD_HALF)) return undefined;
    const u = clamp((x + FIELD_HALF) / CELL - 0.5, 0, RES - 1);
    const v = clamp((z + FIELD_HALF) / CELL - 0.5, 0, RES - 1);
    const i0 = Math.floor(u), j0 = Math.floor(v);
    const i1 = Math.min(RES - 1, i0 + 1), j1 = Math.min(RES - 1, j0 + 1);
    const tx = u - i0, tz = v - j0;
    const r0 = j0 * RES, r1 = j1 * RES;
    const a = heights[r0 + i0] + (heights[r0 + i1] - heights[r0 + i0]) * tx;
    const b = heights[r1 + i0] + (heights[r1 + i1] - heights[r1 + i0]) * tx;
    return a + (b - a) * tz;
  };
  return {
    texture,
    heights,
    height: sampleHeight,
    density: (x, z) => sample(density, x, z),
    drift: (x, z) => sample(drift, x, z),
  };
}

// Rasterises mesa triangles into a grid of top heights, so a walker can stand
// on a summit and bump into the rock that is drawn instead of a loose circle.
export function bakeMesaTops(geometries) {
  const tops = new Float32Array(MESA_RES * MESA_RES).fill(-Infinity);
  const toCell = (v) => (v + FIELD_HALF) / MESA_CELL - 0.5;
  for (const g of geometries) {
    const p = g.attributes.position, idx = g.index;
    const n = idx ? idx.count : p.count;
    const vi = (k) => (idx ? idx.getX(k) : k);
    for (let t = 0; t < n; t += 3) {
      const a = vi(t), b = vi(t + 1), c = vi(t + 2);
      const ax = toCell(p.getX(a)), az = toCell(p.getZ(a)), ay = p.getY(a);
      const bx = toCell(p.getX(b)), bz = toCell(p.getZ(b)), by = p.getY(b);
      const cx = toCell(p.getX(c)), cz = toCell(p.getZ(c)), cy = p.getY(c);
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-6) continue;
      const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), i1 = Math.min(MESA_RES - 1, Math.floor(Math.max(ax, bx, cx)));
      const j0 = Math.max(0, Math.ceil(Math.min(az, bz, cz))), j1 = Math.min(MESA_RES - 1, Math.floor(Math.max(az, bz, cz)));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const u = ((bz - cz) * (i - cx) + (cx - bx) * (j - cz)) / det;
          const v = ((cz - az) * (i - cx) + (ax - cx) * (j - cz)) / det;
          if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue;
          const y = u * ay + v * by + (1 - u - v) * cy;
          const k = j * MESA_RES + i;
          if (y > tops[k]) tops[k] = y;
        }
      }
    }
  }
  // The height of the rock at (x, z), or -Infinity where there is none.
  // Undefined outside the raster, where callers fall back to circles.
  return (x, z) => {
    const i = Math.round(toCell(x)), j = Math.round(toCell(z));
    if (i < 0 || j < 0 || i >= MESA_RES || j >= MESA_RES) return undefined;
    return tops[j * MESA_RES + i];
  };
}
