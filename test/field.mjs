// Pure-node regression tests for baked terrain height reuse in src/field.js
// and src/worldMap.js.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    const root = ${JSON.stringify(new URL('../vendor/three/', import.meta.url).href)};
    if (spec === 'three') return { url: root + 'three.module.min.js', shortCircuit: true };
    return next(spec, ctx);
  }
`));

const { bakeField, FIELD_HALF } = await import('../src/field.js');
const { groundHeight } = await import('../src/outside.js');
const { WorldMap } = await import('../src/worldMap.js');
const { clamp } = await import('../src/util.js');

const RES = 512;
const CELL = (FIELD_HALF * 2) / RES;

const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// Simple deterministic mesa shape for testing both field baking and relief shading.
const mesaTop = (x, z) => {
  const d = Math.hypot(x - 45, z + 95);
  return d < 22 ? 6.5 - d * 0.12 : -Infinity;
};

// --- 1. bakeField passes precomputed height, runs groundHeight once per texel,
//        and produces bit-for-bit identical output to a 2-arg clear callback.
{
  let fastCalls = 0;
  const trackedHeight = (x, z) => {
    fastCalls++;
    return groundHeight(x, z);
  };
  const spots = [{ x: -30, z: -120, r: 14, soft: 4 }];

  const fieldFast = bakeField({
    height: trackedHeight,
    clear: (x, z, h) => {
      const apron = Math.max(-78 - x, x - 46, -50 - z, z - 34);
      if (apron < 0) return 0;
      const top = mesaTop(x, z);
      if (top !== undefined && top > h) return 0;
      return smoothstep(0, 9, apron);
    },
    spots,
  });

  assert.equal(fastCalls, RES * RES, 'bakeField evaluates height exactly once per texel');
  assert.ok(fieldFast.heights instanceof Float32Array, 'bakeField exposes heights Float32Array');
  assert.equal(fieldFast.heights.length, RES * RES, 'heights buffer has RES * RES entries');
  assert.equal(typeof fieldFast.height, 'function', 'bakeField exposes bilinear height sampler');

  // Legacy 2-argument clear callback that recomputes groundHeight directly.
  const fieldRef = bakeField({
    height: groundHeight,
    clear: (x, z) => {
      const apron = Math.max(-78 - x, x - 46, -50 - z, z - 34);
      if (apron < 0) return 0;
      const top = mesaTop(x, z);
      if (top !== undefined && top > groundHeight(x, z)) return 0;
      return smoothstep(0, 9, apron);
    },
    spots,
  });

  assert.deepEqual(
    fieldFast.texture.image.data,
    fieldRef.texture.image.data,
    'baked DataTexture is bit-for-bit identical when reusing precomputed height',
  );
  assert.deepEqual(fieldFast.heights, fieldRef.heights, 'heights arrays are bit-for-bit identical');

  // --- 2. Bilinear field.height(x, z) sampler contract.
  const at = (i) => (i + 0.5) * CELL - FIELD_HALF;
  for (const [i, j] of [[0, 0], [123, 256], [511, 511], [250, 180]]) {
    const x = at(i), z = at(j);
    assert.equal(
      fieldFast.height(x, z),
      fieldFast.heights[j * RES + i],
      `height(${x}, ${z}) matches texel center exactly`,
    );
  }
  // Midpoint between 4 texel centers equals their average.
  {
    const i = 200, j = 150;
    const x = (at(i) + at(i + 1)) * 0.5;
    const z = (at(j) + at(j + 1)) * 0.5;
    const expected = (
      fieldFast.heights[j * RES + i] +
      fieldFast.heights[j * RES + i + 1] +
      fieldFast.heights[(j + 1) * RES + i] +
      fieldFast.heights[(j + 1) * RES + i + 1]
    ) * 0.25;
    assert.ok(
      Math.abs(fieldFast.height(x, z) - expected) < 1e-6,
      'height() bilinearly interpolates between texel centers',
    );
  }
  // Clamping at boundaries and undefined outside [-FIELD_HALF, FIELD_HALF].
  assert.equal(fieldFast.height(-FIELD_HALF, -FIELD_HALF), fieldFast.heights[0], 'clamps at (-FIELD_HALF, -FIELD_HALF)');
  assert.equal(fieldFast.height(FIELD_HALF, FIELD_HALF), fieldFast.heights[RES * RES - 1], 'clamps at (+FIELD_HALF, +FIELD_HALF)');
  assert.equal(fieldFast.height(-FIELD_HALF - 0.01, 0), undefined, 'returns undefined for x < -FIELD_HALF');
  assert.equal(fieldFast.height(FIELD_HALF + 0.01, 0), undefined, 'returns undefined for x > FIELD_HALF');
  assert.equal(fieldFast.height(0, -FIELD_HALF - 0.01), undefined, 'returns undefined for z < -FIELD_HALF');
  assert.equal(fieldFast.height(0, FIELD_HALF + 0.01), undefined, 'returns undefined for z > FIELD_HALF');
  assert.equal(fieldFast.height(NaN, 0), undefined, 'returns undefined for NaN');

  // --- 3. WorldMap._paintRelief makes 0 groundHeight calls with field.height,
  //        falls back when field.height is absent, and matches RGBA output.
  const prevDoc = globalThis.document;
  let lastImageData = null;
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
        putImageData(img) { lastImageData = img; },
      }),
    }),
  };

  try {
    const makeMap = (fieldObj, groundFn) => new WorldMap({
      canvas: { setAttribute() {}, addEventListener() {}, getContext: () => ({}), dataset: {} },
      songsEl: { addEventListener() {} },
      readout: { id: 'r' },
      outside: { field: fieldObj, mesaTop },
      ground: groundFn,
      onPin() {},
    });

    // Optimized path: field.height present -> 0 groundHeight calls.
    let mapGroundCalls = 0;
    const mapFast = makeMap(fieldFast, (x, z) => { mapGroundCalls++; return groundHeight(x, z); });
    mapFast._paintRelief();
    const fastPixels = lastImageData.data;
    assert.equal(mapGroundCalls, 0, 'WorldMap._paintRelief makes 0 groundHeight calls when field.height is present');

    // Fallback path: field without height -> falls back to this.ground.
    let fallbackGroundCalls = 0;
    const fieldNoHeight = { density: fieldFast.density, drift: fieldFast.drift };
    const mapFallback = makeMap(fieldNoHeight, (x, z) => { fallbackGroundCalls++; return groundHeight(x, z); });
    mapFallback._paintRelief();
    const fallbackPixels = lastImageData.data;
    assert.ok(fallbackGroundCalls > 0, 'WorldMap._paintRelief falls back to this.ground when field.height is absent');

    // Reference unbuffered direct-groundHeight relief calculation.
    const VIEW = { x: 2, z: -112, half: 234 };
    const RELIEF = 360;
    const step = (VIEW.half * 2) / RELIEF;
    const lerpN = (a, b, t) => a + (b - a) * t;
    const refH = (x, z) => { const m = mesaTop(x, z), y = groundHeight(x, z); return m > y ? y + (m - y) * 0.55 : y; };
    const refPixels = new Uint8ClampedArray(RELIEF * RELIEF * 4);
    for (let j = 0; j < RELIEF; j++) for (let i = 0; i < RELIEF; i++) {
      const x = VIEW.x - VIEW.half + (i + 0.5) * step, z = VIEW.z - VIEW.half + (j + 0.5) * step;
      const here = refH(x, z), rock = mesaTop(x, z) > groundHeight(x, z);
      const lit = clamp(0.8 + (refH(x - 2, z - 2) - here) * -0.16, 0.45, 1.25);
      const v = fieldFast.drift(x, z), m = fieldFast.density(x, z);
      let r = 74, gr = 58, b = 104;
      if (rock) { r = 196; gr = 118; b = 172; } else {
        r += (lerpN(58, 128, v) - r) * m * 0.8;
        gr += (lerpN(128, 76, v) - gr) * m * 0.8;
        b += (lerpN(150, 148, v) - b) * m * 0.8;
      }
      const band = Math.abs((here * 1.1) % 1) < 0.1 && !rock ? 1.12 : 1;
      const k = (j * RELIEF + i) * 4;
      refPixels[k] = r * lit * band;
      refPixels[k + 1] = gr * lit * band;
      refPixels[k + 2] = b * lit * band;
      refPixels[k + 3] = 255;
    }

    // Compare fastPixels against refPixels: check mean absolute RGB error and
    // fraction of pixels matching within 2/255 (contour edges and mesa rim
    // steps can shift by a sub-pixel when bilinearly sampled).
    let sumAbsDiff = 0;
    let closePixels = 0;
    const totalPixels = RELIEF * RELIEF;
    for (let p = 0; p < totalPixels; p++) {
      const k = p * 4;
      assert.equal(fastPixels[k + 3], 255, 'alpha channel is always 255');
      const d = Math.max(
        Math.abs(fastPixels[k] - refPixels[k]),
        Math.abs(fastPixels[k + 1] - refPixels[k + 1]),
        Math.abs(fastPixels[k + 2] - refPixels[k + 2]),
      );
      sumAbsDiff += (
        Math.abs(fastPixels[k] - refPixels[k]) +
        Math.abs(fastPixels[k + 1] - refPixels[k + 1]) +
        Math.abs(fastPixels[k + 2] - refPixels[k + 2])
      ) / 3;
      if (d <= 2) closePixels++;
    }
    const meanAbsDiff = sumAbsDiff / totalPixels;
    const closeRatio = closePixels / totalPixels;
    assert.ok(meanAbsDiff < 0.5, `mean RGB channel diff should be < 0.5, got ${meanAbsDiff.toFixed(4)}`);
    assert.ok(closeRatio > 0.99, `>99% of pixels should match within 2/255, got ${(closeRatio * 100).toFixed(2)}%`);

    // Fallback pixels should also closely match fastPixels.
    let fbDiff = 0;
    for (let k = 0; k < fastPixels.length; k++) fbDiff += Math.abs(fastPixels[k] - fallbackPixels[k]);
    assert.ok(fbDiff / (totalPixels * 3) < 0.5, 'fallback relief closely matches baked-height relief');
  } finally {
    globalThis.document = prevDoc;
  }
}

console.log('field OK');
