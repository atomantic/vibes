// The living field: one baked texture that everything rooted in the plains
// reads. Red is the ground height, green the meadow density and blue a slow
// colour drift. The meadow shader plants grass from it, the terrain shader
// tints the ground with it, and the world map draws from the same numbers, so
// all three always agree. A second, finer raster holds the top of every mesa.
import * as THREE from 'three';
import { rng } from './util.js';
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

// Outcrops on the baked field. Only the glass is depleted when mining.
const TAU = Math.PI * 2;
// Base, body, refracted light, face exposed to the sky.
const GLASS = [
  [0x412460, 0x9954df, 0xff9ce9, 0xfff6d9],
  [0x153661, 0x197ba9, 0x26eddd, 0xfcffef],
  [0x7e2959, 0xe93c75, 0xff966c, 0xfff4bd],
  [0x24194c, 0x4339ce, 0x58a7ff, 0xb7ffff],
  [0x762c42, 0xf76628, 0xffcf49, 0xffffdb],
];
export const signalTint = (typeIndex) => GLASS[typeIndex][2];

// Bedrock stays behind when a cluster is mined. A low skirt at the ground
// and a fractured rim keep the same footprint as the collision cylinder.
export function bedrock(builder, rock, { x, y, z, index }) {
  const r = rng(30025 + index);
  const grain = r.range(0, TAU);
  builder.cyl(1.38, 1.94, 0.78, 9, rock, x, y + 0.13, z, { angle: 49, rotY: grain });
  for (let i = 0; i < 12; i++) {
    const a = grain + i * TAU / 12, d = r.range(1.21, 1.62);
    const g = new THREE.IcosahedronGeometry(1, 0);
    g.scale(r.range(0.48, 0.82), r.range(0.35, 0.64), r.range(0.38, 0.62));
    g.rotateX(r.range(0, 0.45));
    g.rotateY(a);
    g.translate(x + d * Math.sin(a), y + 0.1, z + d * Math.cos(a));
    builder.add(g, rock, { ink: false });
  }
}

// One draw across the field. The faceting is painted into the vertices.
// A moving reflection of Serath's sky runs across a different face as the
// player walks around the deposit. Only the brightest cuts feed bloom.
export function crystalMaterial() {
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true });
  mat.name = 'Serath · dichroic glass';
  mat.onBeforeCompile = (shader) => {
    const shared = 'varying vec3 vShardView, vShardNormal; varying vec2 vCut;\n';
    shader.vertexShader = shared + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      vShardView = -mvPosition.xyz;
      vShardNormal = normalMatrix * normal;
      vCut = uv;
    `);
    shader.fragmentShader = shared + shader.fragmentShader.replace('#include <dithering_fragment>', `
      vec3 eye = normalize(vShardView);
      vec3 facet = normalize(vShardNormal);
      vec3 sky = inverseTransformDirection(reflect(-eye, facet), viewMatrix);
      float line = abs(vCut.x - 0.08 - 0.07 * vCut.y);
      float cut = 1.0 - smoothstep(0.009, 0.027, line);
      float glint = 1.0 - smoothstep(0.018, 0.085, abs(sky.y - 0.45 + vCut.y * 0.19));
      float fresnel = pow(1.0 - clamp(dot(eye, facet), 0.0, 1.0), 4.0);
      float nearCut = 1.0 - smoothstep(10.0, 38.0, length(vShardView));
      gl_FragColor.rgb += vec3(0.90, 0.98, 1.0) * (0.27 * fresnel +
        nearCut * (0.50 * glint + 0.40 * cut * smoothstep(0.26, 0.43, vCut.y)));
      gl_FragColor.a = smoothstep(0.5, 1.0, dot(gl_FragColor.rgb, vec3(0.35))) * 0.58;
      #include <dithering_fragment>
    `);
  };
  return mat;
}

// Each profile is a series of [height, radius, pigment, lateral drift] cuts.
// Explicit pen strokes keep highlights clear of the dark facet divisions.
export function growCluster({ index, typeIndex, x, y, z }) {
  const brush = rng(3979 + index * 127);
  const palette = GLASS[typeIndex].map((hex) => new THREE.Color(hex));
  const xyz = [], rgb = [], uv = [], ink = [];
  const tint = new THREE.Color();
  function put(v, value, u, h) {
    const p = Math.max(0, Math.min(2.999, value)), n = Math.floor(p);
    tint.copy(palette[n]).lerp(palette[n + 1], p - n);
    xyz.push(...v);
    rgb.push(tint.r, tint.g, tint.b);
    uv.push(u, h);
  }
  function spire(angle, offset, height, width, lean, sides, cuts, { thin = 1, base = 0.28 } = {}) {
    const sn = Math.sin(angle), cs = Math.cos(angle), phase = brush.range(0, 1.4);
    const rings = cuts.map(([h, rad, tone, drift = 0]) => {
      const row = [];
      for (let i = 0; i < sides; i++) {
        const a = i * TAU / sides + phase;
        const across = Math.sin(a) * width * rad;
        const out = offset + lean * h + Math.cos(a) * width * rad * thin + drift;
        row.push([x + cs * across + sn * out, y + base + h * height, z - sn * across + cs * out]);
      }
      return { row, h, tone };
    });
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const light = brush.range(-0.52, 0.32) + (i % 2 ? 0.20 : -0.14);
      for (let k = 1; k < rings.length; k++) {
        const lo = rings[k - 1], hi = rings[k];
        const a = lo.row[i], b = lo.row[j], c = hi.row[j], d = hi.row[i];
        const base = lo.tone + light, top = hi.tone + light;
        put(a, base + 0.25, 0, lo.h); put(b, base, 1, lo.h); put(c, top, 1, hi.h);
        put(a, base + 0.25, 0, lo.h); put(c, top, 1, hi.h); put(d, top + 0.25, 0, hi.h);
        if (width > 0.17) {
          ink.push(...a, ...d);
          if (k === rings.length - 1) ink.push(...a, ...b);
        }
      }
    }
    const cap = rings.at(-1).row;
    for (let i = 1; i < sides - 1; i++) {
      put(cap[0], 2.35, 0, 1); put(cap[i], 2.9, 1, 1); put(cap[i + 1], 3, 0.7, 1);
    }
  }
  const quartz = [[0, 0.7, 0], [0.18, 1, 0.6], [0.77, 0.92, 1.74], [1, 0.035, 2.78]];
  const rotation = brush.range(0, TAU);
  switch (typeIndex) {
    case 0: { // Radiating quartz, bipyramidal tips and a few broken teeth.
      spire(rotation, 0, 2.72, 0.45, 0.27, 6, quartz);
      for (let i = 0; i < 8; i++) {
        spire(rotation + i * TAU / 8, brush.range(0.37, 0.92), brush.range(0.86, 2.22),
          brush.range(0.19, 0.38), brush.range(0.35, 0.91), 6, quartz);
      }
      break;
    }
    case 1: { // Flat hexagonal termination. Pale growth bands sit under the cap.
      const prismatic = [[0, 0.88, 0.12], [0.45, 1, 1.12], [0.7, 1, 1.68], [0.735, 1, 2.42],
        [0.746, 1, 1.23], [0.93, 1, 1.9], [1, 0.72, 2.64]];
      spire(rotation, 0, 2.48, 0.71, 0.04, 6, prismatic);
      for (let i = 0; i < 6; i++) spire(rotation + i * TAU / 6, 0.97, brush.range(0.72, 1.94),
        brush.range(0.31, 0.51), 0.12, 6, prismatic);
      break;
    }
    case 2: { // Desert rose. Interleaved fans of flattened lenticular blades.
      const petal = [[0, 0.25, 0.2], [0.56, 0.96, 1.05], [0.82, 1, 1.61], [0.95, 0.65, 2.04], [1, 0.04, 2.82]];
      for (let i = 0; i < 13; i++) {
        const t = i / 12;
        spire(rotation + i * 2.39996, 0.03, 2.07 - t * 1.42 + brush.range(-0.1, 0.16),
          0.34 + 0.26 * t, 0.16 + 1.46 * t, 5, petal, { thin: 0.36, base: 0.48 });
      }
      break;
    }
    case 3: { // A lightning strike traced in glass. Branches leave the knee.
      const fork = [[0, 1, 0.18], [0.33, 0.83, 1.2, 0.29], [0.52, 0.69, 1.72, 0.08],
        [0.74, 0.46, 1.12, 0.36], [1, 0.05, 2.94, 0.23]];
      for (let i = 0; i < 4; i++) {
        const a = rotation + i * TAU / 4, h = i ? brush.range(1.32, 2.25) : 2.8;
        const root = i ? 0.54 : 0, lean = i ? 0.58 : 0.12;
        spire(a, root, h, i ? 0.29 : 0.43, lean, 5, fork);
        spire(a, root + 0.29 + lean * 0.33, h * 0.41, 0.16, 0.45, 5,
          [[0, 1, 0.75], [0.4, 0.68, 1.5, 0.25], [1, 0.06, 2.81]], { base: 0.28 + h * 0.33 });
      }
      break;
    }
    case 4: { // Three gold resonators with a bright suspended keystone each.
      const shaft = [[0, 0.92, 0], [0.47, 0.55, 1.09], [0.70, 0.95, 1.57],
        [0.72, 0.99, 2.64], [0.76, 1, 1.02], [0.84, 0.82, 2.05], [1, 0.15, 2.79]];
      for (let i = 0; i < 3; i++) {
        const a = rotation + i * TAU / 3, h = 2.64 - i * 0.42;
        spire(a, 0.66, h, 0.41, 0.24, 5, shaft);
        spire(a, 0.9, 0.45, 0.21, 0, 5, [[0, 0.02, 1.2], [0.53, 1, 2.61], [1, 0.02, 3]], { base: h + 0.39 });
      }
      break;
    }
  }
  for (let i = 0; i < 12; i++) spire(rotation + i * TAU / 12, brush.range(0.84, 1.39),
    brush.range(0.32, 0.75), brush.range(0.11, 0.19), 0.23, 4, quartz);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  const edges = new THREE.BufferGeometry();
  edges.setAttribute('position', new THREE.Float32BufferAttribute(ink, 3));
  return { geo, edges };
}
