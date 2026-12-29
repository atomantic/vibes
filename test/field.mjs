// Pure-node regression tests for baked terrain height reuse in src/field.js
// and src/worldMap.js.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { bakeField, bakeMesaTops, createFieldBaker, FIELD_HALF } = await import('../src/field.js');
const {
  bakeFieldBuffers,
  bakeMesaTopsBuffers,
  createMesaSampler,
  createOutsideClear,
  groundHeight: coreGroundHeight,
  toHalfFloat,
} = await import('../src/fieldCore.js');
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
    const VIEW = { x: -24, z: -112, half: 234 };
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

// --- 4. Pure-JS toHalfFloat matches THREE.DataUtils.toHalfFloat bit-for-bit.
{
  const samples = [
    0, -0, 1, -1, 0.5, -0.5, 0.125, -3.35, -3.0, 2.718281828, 3.14159265,
    1e-8, -1e-8, 6.103515625e-5, -6.103515625e-5, 5.960464477539063e-8,
    0.00001, -0.00001, 0.001, 100.25, -100.25, 65504, -65504,
  ];
  for (const v of samples) {
    assert.equal(
      toHalfFloat(v),
      THREE.DataUtils.toHalfFloat(v),
      `toHalfFloat(${Object.is(v, -0) ? '-0' : v}) matches THREE.DataUtils.toHalfFloat`,
    );
  }
  // Out-of-range values clamp identically to ±65504 (no console.warn from pure encoder).
  assert.equal(toHalfFloat(1e9), toHalfFloat(65504), 'toHalfFloat clamps +overflow to +65504');
  assert.equal(toHalfFloat(-1e9), toHalfFloat(-65504), 'toHalfFloat clamps -overflow to -65504');
  assert.equal(toHalfFloat(Infinity), toHalfFloat(65504), 'toHalfFloat clamps +Infinity to +65504');
  assert.equal(toHalfFloat(-Infinity), toHalfFloat(-65504), 'toHalfFloat clamps -Infinity to -65504');
}

// --- 5. fieldCore groundHeight, bakeMesaTopsBuffers, bakeFieldBuffers, and
//        createFieldBaker produce bit-for-bit identical output to sync paths.
{
  assert.equal(coreGroundHeight, groundHeight, 'outside.js re-exports fieldCore.groundHeight');

  // Build one non-indexed mesa cylinder and one indexed box mesa.
  const cyl = new THREE.CylinderGeometry(12, 16, 10, 12, 2, false).toNonIndexed();
  cyl.translate(45, 2, -95);
  const box = new THREE.BoxGeometry(18, 12, 14);
  box.translate(-80, 3, -150);
  const mesaGeos = [cyl, box];

  const syncMesaTop = bakeMesaTops(mesaGeos);
  const coreTops = bakeMesaTopsBuffers(mesaGeos.map((g) => ({
    positions: g.attributes.position.array,
    index: g.index ? g.index.array : null,
  })));
  const coreMesaTop = createMesaSampler(coreTops);

  const probeCoords = [
    [45, -95], [52, -92], [35, -100], [-80, -150], [-74, -145],
    [0, 0], [-512, -512], [512, 512], [-513, 0], [0, 513],
  ];
  for (const [x, z] of probeCoords) {
    assert.equal(
      coreMesaTop(x, z),
      syncMesaTop(x, z),
      `bakeMesaTopsBuffers matches bakeMesaTops at (${x}, ${z})`,
    );
  }

  const road = [[6, -46], [40, -95], [95, -180], [150, -268]];
  const spots = [
    { x: 162, z: -290, r: 19, soft: 6 },
    { x: -120, z: -40, r: 11.1, soft: 2 },
  ];

  const syncField = bakeField({
    height: groundHeight,
    clear: createOutsideClear(syncMesaTop, road),
    spots,
  });
  const coreBuffers = bakeFieldBuffers({
    height: coreGroundHeight,
    clear: createOutsideClear(coreMesaTop, road),
    spots,
  });
  assert.deepEqual(coreBuffers.data, syncField.texture.image.data, 'bakeFieldBuffers data is bit-for-bit identical');
  assert.deepEqual(coreBuffers.heights, syncField.heights, 'bakeFieldBuffers heights is bit-for-bit identical');

  // Verify every half-float channel against THREE.DataUtils.toHalfFloat.
  for (let k = 0; k < RES * RES; k += 17) {
    assert.equal(coreBuffers.data[k * 4], THREE.DataUtils.toHalfFloat(coreBuffers.heights[k]));
    assert.equal(coreBuffers.data[k * 4 + 1], THREE.DataUtils.toHalfFloat(coreBuffers.density[k]));
    assert.equal(coreBuffers.data[k * 4 + 2], THREE.DataUtils.toHalfFloat(coreBuffers.drift[k]));
    assert.equal(coreBuffers.data[k * 4 + 3], THREE.DataUtils.toHalfFloat(1));
  }

  // 5a. createFieldBaker synchronous fallback in Node (Worker unavailable).
  const prevWorker = globalThis.Worker;
  globalThis.Worker = undefined;
  try {
    const baker = createFieldBaker(mesaGeos);
    baker.queueField({ road, spots });
    const res = await baker.finish();
    assert.deepEqual(res.field.texture.image.data, syncField.texture.image.data, 'fallback baker data matches sync');
    assert.deepEqual(res.field.heights, syncField.heights, 'fallback baker heights match sync');
    for (const [x, z] of probeCoords) {
      assert.equal(res.mesaTop(x, z), syncMesaTop(x, z), `fallback baker mesaTop matches at (${x}, ${z})`);
    }
  } finally {
    globalThis.Worker = prevWorker;
  }

  // 5b. createFieldBaker Web Worker path (mock Worker executing worker protocol).
  let terminatedCount = 0;
  let receivedTransfers = 0;
  class MockFieldWorker {
    constructor(url, opts) {
      assert.ok(String(url).endsWith('/fieldWorker.js'), 'spawns fieldWorker.js');
      assert.equal(opts?.type, 'module', 'spawns module worker');
      this._tops = null;
    }
    postMessage(msg, transfer) {
      if (Array.isArray(transfer)) receivedTransfers += transfer.length;
      if (msg.type === 'mesas') {
        this._tops = bakeMesaTopsBuffers(msg.meshes);
      } else if (msg.type === 'field') {
        const mesaTop = createMesaSampler(this._tops);
        const buffers = bakeFieldBuffers({
          height: coreGroundHeight,
          clear: createOutsideClear(mesaTop, msg.road),
          spots: msg.spots,
        });
        const tops = this._tops;
        this._tops = null;
        queueMicrotask(() => {
          this.onmessage?.({ data: { type: 'done', tops, ...buffers } });
        });
      }
    }
    terminate() {
      terminatedCount++;
    }
  }
  globalThis.Worker = MockFieldWorker;
  try {
    const baker = createFieldBaker(mesaGeos);
    // Original geometry buffers must not be detached/mutated.
    assert.ok(cyl.attributes.position.array.byteLength > 0, 'original mesa position buffer stays intact');
    assert.ok(receivedTransfers >= 3, 'transfers copied mesa position and index buffers');
    baker.queueField({ road, spots });
    const res = await baker.finish();
    assert.equal(terminatedCount, 1, 'worker is terminated after finish()');
    assert.deepEqual(res.field.texture.image.data, syncField.texture.image.data, 'worker baker data matches sync');
    assert.deepEqual(res.field.heights, syncField.heights, 'worker baker heights match sync');
    for (const [x, z] of probeCoords) {
      assert.equal(res.mesaTop(x, z), syncMesaTop(x, z), `worker baker mesaTop matches at (${x}, ${z})`);
    }
  } finally {
    globalThis.Worker = prevWorker;
  }

  // 5c. createFieldBaker falls back to sync and terminates when worker errors.
  let errorTerminated = 0;
  class FailingWorker {
    postMessage(msg) {
      if (msg.type === 'mesas') {
        queueMicrotask(() => this.onerror?.({ message: 'simulated worker crash' }));
      }
    }
    terminate() {
      errorTerminated++;
    }
  }
  globalThis.Worker = FailingWorker;
  try {
    const baker = createFieldBaker(mesaGeos);
    baker.queueField({ road, spots });
    const res = await baker.finish();
    assert.equal(errorTerminated, 1, 'failing worker is still terminated in finally');
    assert.deepEqual(res.field.texture.image.data, syncField.texture.image.data, 'error fallback data matches sync');
    assert.deepEqual(res.field.heights, syncField.heights, 'error fallback heights match sync');
  } finally {
    globalThis.Worker = prevWorker;
  }

  // 5d. Silent worker (never emits done/error) hits timeout, terminates, and
  //     falls back to synchronous baking instead of hanging startup.
  let silentTerminated = 0;
  class SilentWorker {
    postMessage() {}
    terminate() {
      silentTerminated++;
    }
  }
  globalThis.Worker = SilentWorker;
  try {
    const baker = createFieldBaker(mesaGeos, { timeoutMs: 25 });
    baker.queueField({ road, spots });
    const res = await baker.finish();
    assert.equal(silentTerminated, 1, 'silent worker is terminated on timeout');
    assert.deepEqual(res.field.texture.image.data, syncField.texture.image.data, 'timeout fallback data matches sync');
    assert.deepEqual(res.field.heights, syncField.heights, 'timeout fallback heights match sync');
    for (const [x, z] of probeCoords) {
      assert.equal(res.mesaTop(x, z), syncMesaTop(x, z), `timeout fallback mesaTop matches at (${x}, ${z})`);
    }
  } finally {
    globalThis.Worker = prevWorker;
  }

  // 5e. dispose() and AbortSignal settle a pending worker wait immediately,
  //     terminate the worker, and fall back cleanly.
  let disposeTerminated = 0;
  class PendingWorker {
    postMessage() {}
    terminate() {
      disposeTerminated++;
    }
  }
  globalThis.Worker = PendingWorker;
  try {
    const baker = createFieldBaker(mesaGeos, { timeoutMs: 60000 });
    baker.queueField({ road, spots });
    const pendingFinish = baker.finish();
    baker.dispose();
    const res = await pendingFinish;
    assert.equal(disposeTerminated, 1, 'disposed worker is terminated once');
    assert.deepEqual(res.field.texture.image.data, syncField.texture.image.data, 'dispose fallback data matches sync');
    assert.deepEqual(res.field.heights, syncField.heights, 'dispose fallback heights match sync');

    const controller = new AbortController();
    const abortBaker = createFieldBaker(mesaGeos, { timeoutMs: 60000, signal: controller.signal });
    abortBaker.queueField({ road, spots });
    const abortFinish = abortBaker.finish();
    controller.abort();
    const abortRes = await abortFinish;
    assert.equal(disposeTerminated, 2, 'aborted worker is terminated once');
    assert.deepEqual(abortRes.field.texture.image.data, syncField.texture.image.data, 'abort fallback data matches sync');
    assert.deepEqual(abortRes.field.heights, syncField.heights, 'abort fallback heights match sync');
  } finally {
    globalThis.Worker = prevWorker;
  }

  // 5f. Malformed `done` payloads (missing buffers, wrong typed-array types,
  //     wrong lengths) do not throw; they terminate the worker and fall back
  //     to synchronous baking.
  const validTops = () => new Float32Array(1024 * 1024);
  const validData = () => new Uint16Array(RES * RES * 4);
  const validFieldArr = () => new Float32Array(RES * RES);
  const malformedPayloads = [
    { label: 'missing buffers', msg: { type: 'done' } },
    {
      label: 'wrong data typed-array type',
      msg: {
        type: 'done',
        tops: validTops(),
        data: new Float32Array(RES * RES * 4),
        heights: validFieldArr(),
        density: validFieldArr(),
        drift: validFieldArr(),
      },
    },
    {
      label: 'wrong tops typed-array type',
      msg: {
        type: 'done',
        tops: new Uint16Array(1024 * 1024),
        data: validData(),
        heights: validFieldArr(),
        density: validFieldArr(),
        drift: validFieldArr(),
      },
    },
    {
      label: 'truncated tops length',
      msg: {
        type: 'done',
        tops: new Float32Array(16),
        data: validData(),
        heights: validFieldArr(),
        density: validFieldArr(),
        drift: validFieldArr(),
      },
    },
    {
      label: 'truncated data length',
      msg: {
        type: 'done',
        tops: validTops(),
        data: new Uint16Array(16),
        heights: validFieldArr(),
        density: validFieldArr(),
        drift: validFieldArr(),
      },
    },
    {
      label: 'truncated heights length',
      msg: {
        type: 'done',
        tops: validTops(),
        data: validData(),
        heights: new Float32Array(16),
        density: validFieldArr(),
        drift: validFieldArr(),
      },
    },
  ];
  for (const { label, msg } of malformedPayloads) {
    let malformedTerminated = 0;
    class MalformedDoneWorker {
      postMessage(sent) {
        if (sent.type === 'field') {
          queueMicrotask(() => this.onmessage?.({ data: msg }));
        }
      }
      terminate() {
        malformedTerminated++;
      }
    }
    globalThis.Worker = MalformedDoneWorker;
    try {
      const baker = createFieldBaker(mesaGeos);
      baker.queueField({ road, spots });
      const res = await baker.finish();
      assert.equal(malformedTerminated, 1, `malformed done (${label}) terminates worker`);
      assert.deepEqual(res.field.texture.image.data, syncField.texture.image.data, `malformed done (${label}) fallback data matches sync`);
      assert.deepEqual(res.field.heights, syncField.heights, `malformed done (${label}) fallback heights match sync`);
      for (const [x, z] of probeCoords) {
        assert.equal(res.mesaTop(x, z), syncMesaTop(x, z), `malformed done (${label}) fallback mesaTop matches at (${x}, ${z})`);
      }
    } finally {
      globalThis.Worker = prevWorker;
    }
  }
}

console.log('field OK');
