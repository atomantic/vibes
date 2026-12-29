// The living field: one baked texture that everything rooted in the plains
// reads. Red is the ground height, green the meadow density and blue a slow
// colour drift. The meadow shader plants grass from it, the terrain shader
// tints the ground with it, and the world map draws from the same numbers, so
// all three always agree. A second, finer raster holds the top of every mesa.
import * as THREE from 'three';
import {
  FIELD_HALF,
  FIELD_RES,
  bakeFieldBuffers,
  bakeMesaTopsBuffers,
  createFieldSamplers,
  createMesaSampler,
  createOutsideClear,
  groundHeight,
} from './fieldCore.js';

export { FIELD_HALF };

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
// back to synchronous baking when Worker is unavailable or errors out, and
// always terminates the worker once the buffers arrive.
export function createFieldBaker(mesaGeometries) {
  let worker = null;
  let workerOutcome = null;
  let fieldOpts = null;

  if (typeof Worker === 'function') {
    try {
      worker = new Worker(new URL('./fieldWorker.js', import.meta.url), { type: 'module' });
      workerOutcome = new Promise((resolve) => {
        worker.onmessage = (event) => {
          const msg = event.data;
          if (msg?.type === 'done') resolve({ ok: true, msg });
          else if (msg?.type === 'error') resolve({ ok: false, error: new Error(msg.message || 'Field worker error') });
        };
        worker.onerror = (event) => {
          resolve({ ok: false, error: new Error(event?.message || 'Field worker failed') });
        };
        worker.onmessageerror = () => {
          resolve({ ok: false, error: new Error('Field worker message deserialisation failed') });
        };
      });
      const transfer = [];
      const meshes = mesaGeometries.map((g) => {
        const mesh = extractMesaMesh(g, true);
        transfer.push(mesh.positions.buffer);
        if (mesh.index) transfer.push(mesh.index.buffer);
        return mesh;
      });
      worker.postMessage({ type: 'mesas', meshes }, transfer);
    } catch {
      if (worker) {
        try { worker.terminate(); } catch { /* ignore */ }
      }
      worker = null;
      workerOutcome = null;
    }
  }

  const dispose = () => {
    if (!worker) return;
    const active = worker;
    worker = null;
    try { active.terminate(); } catch { /* ignore */ }
  };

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
      if (worker && workerOutcome) {
        try {
          const outcome = await workerOutcome;
          if (outcome.ok) {
            const { tops, data, heights, density, drift } = outcome.msg;
            return {
              mesaTop: createMesaSampler(tops),
              field: wrapFieldBuffers({ data, heights, density, drift }),
            };
          }
        } finally {
          dispose();
        }
      }
      // Synchronous fallback when Worker is unavailable or fails.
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
