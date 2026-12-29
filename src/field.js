// The living field: one baked texture that everything rooted in the plains
// reads. Red is the ground height, green the meadow density and blue a slow
// colour drift. The meadow shader plants grass from it, the terrain shader
// tints the ground with it, and the world map draws from the same numbers, so
// all three always agree. A second, finer raster holds the top of every mesa.
import * as THREE from 'three';
import {
  FIELD_HALF,
  FIELD_RES,
  MESA_RES,
  bakeFieldBuffers,
  bakeMesaTopsBuffers,
  createFieldSamplers,
  createMesaSampler,
  createOutsideClear,
  groundHeight,
} from './fieldCore.js';

export { FIELD_HALF };

const DEFAULT_WORKER_TIMEOUT_MS = 10000;
const EXPECTED_MESA_LEN = MESA_RES * MESA_RES;
const EXPECTED_FIELD_LEN = FIELD_RES * FIELD_RES;
const EXPECTED_DATA_LEN = EXPECTED_FIELD_LEN * 4;

function isValidWorkerDoneMessage(msg) {
  return Boolean(
    msg &&
    msg.tops instanceof Float32Array && msg.tops.length === EXPECTED_MESA_LEN &&
    msg.data instanceof Uint16Array && msg.data.length === EXPECTED_DATA_LEN &&
    msg.heights instanceof Float32Array && msg.heights.length === EXPECTED_FIELD_LEN &&
    msg.density instanceof Float32Array && msg.density.length === EXPECTED_FIELD_LEN &&
    msg.drift instanceof Float32Array && msg.drift.length === EXPECTED_FIELD_LEN,
  );
}

function wrapFieldBuffers(buffers) {
  const texture = new THREE.DataTexture(buffers.data, FIELD_RES, FIELD_RES, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return {
    texture,
    ...createFieldSamplers(buffers),
  };
}

function extractMesaMesh(g, copy = false) {
  const p = g.attributes.position;
  let positions;
  if (!p.isInterleavedBufferAttribute && p.array instanceof Float32Array) {
    positions = copy ? new Float32Array(p.array) : p.array;
  } else {
    positions = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      positions[i * 3] = p.getX(i);
      positions[i * 3 + 1] = p.getY(i);
      positions[i * 3 + 2] = p.getZ(i);
    }
  }
  const idx = g.index;
  let index = null;
  if (idx) {
    if (!idx.isInterleavedBufferAttribute && (idx.array instanceof Uint16Array || idx.array instanceof Uint32Array)) {
      index = copy ? new idx.array.constructor(idx.array) : idx.array;
    } else {
      index = new Uint32Array(idx.count);
      for (let i = 0; i < idx.count; i++) index[i] = idx.getX(i);
    }
  }
  return { positions, index };
}

// `clear(x, z, h)` returns 0..1: how open the ground is (0 on roads and pads).
// `spots` are circles { x, z, r } where nothing grows, feathered by `soft`.
export function bakeField({ height, clear, spots }) {
  return wrapFieldBuffers(bakeFieldBuffers({ height, clear, spots }));
}

// Rasterises mesa triangles into a grid of top heights, so a walker can stand
// on a summit and bump into the rock that is drawn instead of a loose circle.
export function bakeMesaTops(geometries) {
  const meshes = geometries.map((g) => extractMesaMesh(g, false));
  return createMesaSampler(bakeMesaTopsBuffers(meshes));
}

// Runs mesa-top and living-field baking in an ES module Web Worker so both
// rasterisation passes overlap with main-thread landmark construction. Falls
// back to synchronous baking when Worker is unavailable, times out, is
// cancelled, returns malformed buffers, or errors out, and always terminates
// the worker once settled or disposed.
export function createFieldBaker(mesaGeometries, { timeoutMs = DEFAULT_WORKER_TIMEOUT_MS, signal } = {}) {
  const waitTimeoutMs = Number.isFinite(timeoutMs) ? timeoutMs : DEFAULT_WORKER_TIMEOUT_MS;
  let worker = null;
  let workerOutcome = null;
  let settleOutcome = null;
  let settled = false;
  let timeoutId = null;
  let fieldOpts = null;

  const clearWaitControls = () => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (signal) signal.removeEventListener('abort', onAbort);
  };

  const settle = (result) => {
    if (settled) return;
    settled = true;
    clearWaitControls();
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
    }
    const resolve = settleOutcome;
    settleOutcome = null;
    if (resolve) resolve(result);
  };

  const dispose = () => {
    settle({ ok: false, error: new Error('Field worker disposed') });
    workerOutcome = null;
    if (!worker) return;
    const active = worker;
    worker = null;
    try { active.terminate(); } catch { /* ignore */ }
  };

  function onAbort() {
    settle({ ok: false, error: new Error('Field worker aborted') });
    dispose();
  }

  if (typeof Worker === 'function' && !signal?.aborted) {
    try {
      worker = new Worker(new URL('./fieldWorker.js', import.meta.url), { type: 'module' });
      workerOutcome = new Promise((resolve) => {
        settleOutcome = resolve;
      });
      worker.onmessage = (event) => {
        const msg = event?.data;
        if (msg?.type === 'done') {
          if (isValidWorkerDoneMessage(msg)) settle({ ok: true, msg });
          else settle({ ok: false, error: new Error('Field worker returned malformed buffers') });
        } else if (msg?.type === 'error') {
          settle({ ok: false, error: new Error(msg.message || 'Field worker error') });
        }
      };
      worker.onerror = (event) => {
        settle({ ok: false, error: new Error(event?.message || 'Field worker failed') });
      };
      worker.onmessageerror = () => {
        settle({ ok: false, error: new Error('Field worker message deserialisation failed') });
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      const transfer = [];
      const meshes = mesaGeometries.map((g) => {
        const mesh = extractMesaMesh(g, true);
        transfer.push(mesh.positions.buffer);
        if (mesh.index) transfer.push(mesh.index.buffer);
        return mesh;
      });
      worker.postMessage({ type: 'mesas', meshes }, transfer);
    } catch {
      dispose();
    }
  }

  return {
    queueField({ road, spots }) {
      fieldOpts = { road, spots };
      if (!worker) return;
      try {
        worker.postMessage({ type: 'field', road, spots });
      } catch {
        dispose();
      }
    },
    async finish() {
      if (!fieldOpts) throw new Error('createFieldBaker.queueField() must be called before finish()');
      const pending = workerOutcome;
      if (worker && pending) {
        if (!settled) {
          if (waitTimeoutMs <= 0) {
            settle({ ok: false, error: new Error('Field worker timed out') });
          } else {
            timeoutId = setTimeout(() => {
              timeoutId = null;
              settle({ ok: false, error: new Error('Field worker timed out') });
            }, waitTimeoutMs);
          }
        }
        try {
          const outcome = await pending;
          if (outcome?.ok && isValidWorkerDoneMessage(outcome.msg)) {
            const { tops, data, heights, density, drift } = outcome.msg;
            return {
              mesaTop: createMesaSampler(tops),
              field: wrapFieldBuffers({ data, heights, density, drift }),
            };
          }
        } catch {
          // Fall through to synchronous baking on unexpected wrap or worker errors.
        } finally {
          dispose();
        }
      }
      // Synchronous fallback when Worker is unavailable, times out, is cancelled,
      // returns malformed buffers, or fails.
      const mesaTop = bakeMesaTops(mesaGeometries);
      const field = bakeField({
        height: groundHeight,
        clear: createOutsideClear(mesaTop, fieldOpts.road),
        spots: fieldOpts.spots,
      });
      return { mesaTop, field };
    },
    dispose,
  };
}
