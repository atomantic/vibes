// Pure-JS terrain field and mesa-top rasterisation math with zero Three.js
// dependencies so it can run identically in a module Web Worker or on the main
// thread.
import { fbm, clamp, lerp } from './util.js';

export const FIELD_HALF = 512; // metres from the origin to each edge
export const FIELD_RES = 512;
const FIELD_CELL = (FIELD_HALF * 2) / FIELD_RES;
export const MESA_RES = 1024;
const MESA_CELL = (FIELD_HALF * 2) / MESA_RES;

// Stillwater Lagoon: a shallow mirror-still pool in the open western plains.
// Shared between groundHeight and buildOutside so terrain dip and placement
// stay in sync.
export const LAGOON = { x: -120, z: -40, r: 10.6 };
const LAGOON_BED = -3.35;

const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export function groundHeight(x, z) {
  const d = Math.hypot(x + 16, z + 8);
  const mask = smoothstep(46, 84, d);
  let h = -3 + mask * (fbm(x * 0.012, z * 0.012, 4) * 2.4 + fbm(x * 0.07, z * 0.07, 3) * 0.3 - 0.9);
  // Stillwater Lagoon: a level wet meadow in the western plains — the terrain
  // dips into a shallow basin so the pool and the stones read as sitting in
  // the ground rather than floating on top of it. The falloff is smooth and
  // isolated, clear of every landmark and route.
  const dl = Math.hypot(x - LAGOON.x, z - LAGOON.z);
  const flat = smoothstep(26, 9, dl);
  if (flat > 0) h = lerp(h, LAGOON_BED, flat);
  return h;
}

export function distToRoad(px, pz, road) {
  let best = Infinity;
  for (let i = 0; i < road.length - 1; i++) {
    const [x0, z0] = road[i], [x1, z1] = road[i + 1];
    const dx = x1 - x0, dz = z1 - z0;
    const t = clamp(((px - x0) * dx + (pz - z0) * dz) / (dx * dx + dz * dz), 0, 1);
    best = Math.min(best, Math.hypot(px - (x0 + dx * t), pz - (z0 + dz * t)));
  }
  return best;
}

// IEEE-754 float32 -> float16 encoder matching THREE.DataUtils.toHalfFloat
// bit-for-bit using the Jeroen van der Zijp lookup-table algorithm.
const _f32 = new Float32Array(1);
const _u32 = new Uint32Array(_f32.buffer);
const _baseTable = new Uint32Array(512);
const _shiftTable = new Uint32Array(512);
for (let i = 0; i < 256; i++) {
  const e = i - 127;
  if (e < -27) {
    _baseTable[i] = 0x0000;
    _baseTable[i | 0x100] = 0x8000;
    _shiftTable[i] = 24;
    _shiftTable[i | 0x100] = 24;
  } else if (e < -14) {
    _baseTable[i] = 0x0400 >> (-e - 14);
    _baseTable[i | 0x100] = (0x0400 >> (-e - 14)) | 0x8000;
    _shiftTable[i] = -e - 1;
    _shiftTable[i | 0x100] = -e - 1;
  } else if (e <= 15) {
    _baseTable[i] = (e + 15) << 10;
    _baseTable[i | 0x100] = ((e + 15) << 10) | 0x8000;
    _shiftTable[i] = 13;
    _shiftTable[i | 0x100] = 13;
  } else if (e < 128) {
    _baseTable[i] = 0x7c00;
    _baseTable[i | 0x100] = 0xfc00;
    _shiftTable[i] = 24;
    _shiftTable[i | 0x100] = 24;
  } else {
    _baseTable[i] = 0x7c00;
    _baseTable[i | 0x100] = 0xfc00;
    _shiftTable[i] = 13;
    _shiftTable[i | 0x100] = 13;
  }
}

export function toHalfFloat(val) {
  _f32[0] = clamp(val, -65504, 65504);
  const f = _u32[0];
  const e = (f >> 23) & 0x1ff;
  return _baseTable[e] + ((f & 0x007fffff) >> _shiftTable[e]);
}

// Meadows grow in broad drifts with bare sand between them.
function meadowNoise(x, z) {
  return smoothstep(0.4, 0.6, fbm(x * 0.0125 + 31.7, z * 0.0125 - 12.4, 3));
}

const toMesaCell = (v) => (v + FIELD_HALF) / MESA_CELL - 0.5;

// Rasterises plain mesa position/index typed arrays into a 1024x1024 top-height
// Float32Array.
export function bakeMesaTopsBuffers(meshes) {
  const tops = new Float32Array(MESA_RES * MESA_RES).fill(-Infinity);
  for (const { positions, index } of meshes) {
    const n = index ? index.length : positions.length / 3;
    for (let t = 0; t < n; t += 3) {
      const a = (index ? index[t] : t) * 3;
      const b = (index ? index[t + 1] : t + 1) * 3;
      const c = (index ? index[t + 2] : t + 2) * 3;
      const ax = toMesaCell(positions[a]), ay = positions[a + 1], az = toMesaCell(positions[a + 2]);
      const bx = toMesaCell(positions[b]), by = positions[b + 1], bz = toMesaCell(positions[b + 2]);
      const cx = toMesaCell(positions[c]), cy = positions[c + 1], cz = toMesaCell(positions[c + 2]);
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
  return tops;
}

// The height of the rock at (x, z), or -Infinity where there is none.
// Undefined outside the raster, where callers fall back to circles.
export function createMesaSampler(tops) {
  return (x, z) => {
    const i = Math.round(toMesaCell(x)), j = Math.round(toMesaCell(z));
    if (i < 0 || j < 0 || i >= MESA_RES || j >= MESA_RES) return undefined;
    return tops[j * MESA_RES + i];
  };
}

// Standard outside-world clearing mask: keeps grass off the station apron,
// mesa summits, and the mining-camp road.
export function createOutsideClear(mesaTop, road) {
  return (x, z, h) => {
    const apron = Math.max(-78 - x, x - 46, -50 - z, z - 34); // metres outside the apron
    if (apron < 0) return 0;
    const top = mesaTop(x, z);
    if (top !== undefined && top > h) return 0;
    const roadClear = x > -10 && x < 170 && z > -290 && z < -30 ? smoothstep(3.2, 7, distToRoad(x, z, road)) : 1;
    return smoothstep(0, 9, apron) * roadClear;
  };
}

export function bakeFieldBuffers({ height = groundHeight, clear, spots = [] }) {
  const density = new Float32Array(FIELD_RES * FIELD_RES);
  const heights = new Float32Array(FIELD_RES * FIELD_RES);
  const drift = new Float32Array(FIELD_RES * FIELD_RES);
  const at = (i) => (i + 0.5) * FIELD_CELL - FIELD_HALF;
  for (let j = 0; j < FIELD_RES; j++) {
    for (let i = 0; i < FIELD_RES; i++) {
      const x = at(i), z = at(j), k = j * FIELD_RES + i;
      const h = height(x, z);
      heights[k] = h;
      const open = clear(x, z, h);
      density[k] = open > 0 ? meadowNoise(x, z) * open : 0;
      drift[k] = smoothstep(0.34, 0.66, fbm(x * 0.006 - 7.1, z * 0.006 + 4.9, 2));
    }
  }
  for (const s of spots) {
    const soft = s.soft ?? 2.5, reach = s.r + soft;
    const i0 = Math.max(0, Math.floor((s.x - reach + FIELD_HALF) / FIELD_CELL)), i1 = Math.min(FIELD_RES - 1, Math.ceil((s.x + reach + FIELD_HALF) / FIELD_CELL));
    const j0 = Math.max(0, Math.floor((s.z - reach + FIELD_HALF) / FIELD_CELL)), j1 = Math.min(FIELD_RES - 1, Math.ceil((s.z + reach + FIELD_HALF) / FIELD_CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) density[j * FIELD_RES + i] *= smoothstep(s.r, reach, Math.hypot(at(i) - s.x, at(j) - s.z));
    }
  }
  const data = new Uint16Array(FIELD_RES * FIELD_RES * 4);
  const halfOne = toHalfFloat(1);
  for (let k = 0; k < FIELD_RES * FIELD_RES; k++) {
    data[k * 4] = toHalfFloat(heights[k]);
    data[k * 4 + 1] = toHalfFloat(density[k]);
    data[k * 4 + 2] = toHalfFloat(drift[k]);
    data[k * 4 + 3] = halfOne;
  }
  return { data, heights, density, drift };
}

export function createFieldSamplers({ heights, density, drift }) {
  const sample = (arr, x, z) => {
    const i = Math.floor((x + FIELD_HALF) / FIELD_CELL), j = Math.floor((z + FIELD_HALF) / FIELD_CELL);
    if (i < 0 || j < 0 || i >= FIELD_RES || j >= FIELD_RES) return 0;
    return arr[j * FIELD_RES + i];
  };
  const sampleHeight = (x, z) => {
    if (!(x >= -FIELD_HALF && x <= FIELD_HALF && z >= -FIELD_HALF && z <= FIELD_HALF)) return undefined;
    const u = clamp((x + FIELD_HALF) / FIELD_CELL - 0.5, 0, FIELD_RES - 1);
    const v = clamp((z + FIELD_HALF) / FIELD_CELL - 0.5, 0, FIELD_RES - 1);
    const i0 = Math.floor(u), j0 = Math.floor(v);
    const i1 = Math.min(FIELD_RES - 1, i0 + 1), j1 = Math.min(FIELD_RES - 1, j0 + 1);
    const tx = u - i0, tz = v - j0;
    const r0 = j0 * FIELD_RES, r1 = j1 * FIELD_RES;
    const a = heights[r0 + i0] + (heights[r0 + i1] - heights[r0 + i0]) * tx;
    const b = heights[r1 + i0] + (heights[r1 + i1] - heights[r1 + i0]) * tx;
    return a + (b - a) * tz;
  };
  return {
    heights,
    height: sampleHeight,
    density: (x, z) => sample(density, x, z),
    drift: (x, z) => sample(drift, x, z),
  };
}
