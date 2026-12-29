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
function meadowNoise(x, z) {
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

// Uniforms shared by the meadow and the ground under it.
export function createFieldUniforms(field) {
  return {
    tField: { value: field.texture },
    uFieldHalf: { value: FIELD_HALF },
    uFloraTime: { value: 0 },
    uNight: { value: 0 },
    uGust: { value: 0 },
    // An expanding ring of light: origin x, z, radius, strength.
    uWave: { value: new THREE.Vector4(0, 0, 0, 0) },
    uLow: { value: new THREE.Color(0x5b76b4) },
    uLowAlt: { value: new THREE.Color(0x9a5fae) },
    uTip: { value: new THREE.Color(0x8ff0da) },
    uTipAlt: { value: new THREE.Color(0xffb2df) },
  };
}

export const FIELD_GLSL = /* glsl */ `
  uniform sampler2D tField;
  uniform float uFieldHalf, uFloraTime, uNight, uGust;
  uniform vec4 uWave;
  uniform vec3 uLow, uLowAlt, uTip, uTipAlt;
  float waveGlow(vec2 p) {
    float d = distance(p, uWave.xy) - uWave.z;
    return uWave.w * (d > 0.0 ? exp(-d * 0.55) : exp(d * 0.07));
  }`;

// Tints the terrain where meadow grows, so the plains read as grassland to the
// horizon and the instanced blades melt into the ground they stand on.
export function tintGround(material, uniforms) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFieldPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFieldPos = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vFieldPos;\n${FIELD_GLSL}`)
      .replace('#include <map_fragment>', /* glsl */ `#include <map_fragment>
        vec4 fieldTexel = texture2D(tField, vFieldPos / (uFieldHalf * 2.0) + 0.5);
        float inField = 1.0 - smoothstep(uFieldHalf * 0.8, uFieldHalf * 0.98, max(abs(vFieldPos.x), abs(vFieldPos.y)));
        float meadow = fieldTexel.g * inField;
        // sand: long soft ripples and a rose drift
        float ripple = sin(vFieldPos.x * 0.34 + sin(vFieldPos.y * 0.11) * 2.2 + vFieldPos.y * 0.16);
        float farRipple = 1.0 - smoothstep(30.0, 120.0, distance(vFieldPos, cameraPosition.xz));
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.0, 0.9, 0.96), fieldTexel.b * inField * 0.8);
        diffuseColor.rgb *= 1.0 - 0.055 * farRipple * smoothstep(0.35, 0.9, ripple) * (1.0 - meadow);
        vec3 turf = mix(mix(uLow, uTip, 0.45), mix(uLowAlt, uTipAlt, 0.4), fieldTexel.b);
        diffuseColor.rgb = mix(diffuseColor.rgb, turf, meadow * 0.86);`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
        totalEmissiveRadiance += mix(uTip, uTipAlt, fieldTexel.b) * waveGlow(vFieldPos) * (0.1 + 0.5 * meadow);`);
  };
  material.customProgramCacheKey = () => 'lilac-ground-field';
}
