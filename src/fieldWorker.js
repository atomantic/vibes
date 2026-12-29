// ES module Web Worker that bakes mesa top heights and the terrain living field
// off the main thread during cold boot. Imports only pure-JS math so it needs
// no import maps or Three.js.
import {
  bakeFieldBuffers,
  bakeMesaTopsBuffers,
  createMesaSampler,
  createOutsideClear,
  groundHeight,
} from './fieldCore.js';

let mesaTops = null;

self.onmessage = (event) => {
  const msg = event.data;
  try {
    if (msg.type === 'mesas') {
      mesaTops = bakeMesaTopsBuffers(msg.meshes);
      return;
    }
    if (msg.type === 'field') {
      if (!mesaTops) throw new Error('Mesa tops must be baked before field');
      const mesaTop = createMesaSampler(mesaTops);
      const { data, heights, density, drift } = bakeFieldBuffers({
        height: groundHeight,
        clear: createOutsideClear(mesaTop, msg.road),
        spots: msg.spots,
      });
      const tops = mesaTops;
      mesaTops = null;
      self.postMessage(
        { type: 'done', tops, data, heights, density, drift },
        [tops.buffer, data.buffer, heights.buffer, density.buffer, drift.buffer],
      );
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: err?.message || String(err) });
  }
};
