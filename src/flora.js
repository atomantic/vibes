// Meadows: tens of thousands of wind-blown blades and lantern stalks that grow
// around the camera wherever the baked field says there is meadow. The plants
// are two instanced draws. Each instance wraps around the viewer on a torus, so
// the plain is covered in every direction from one shared pattern. All
// motion (gusts, footprints, the glow that rolls out from a radar pulse) is in
// the vertex shader.
import * as THREE from 'three';
import { FIELD_HALF, FIELD_GLSL, createFieldUniforms } from './field.js';
import { rng, clamp } from './util.js';

export { createFieldUniforms };

const PUSHERS = 10;
const GRASS = { count: 34000, radius: 56 };
const STALKS = { count: 1500, radius: 118 };

// Partition the existing repeating pattern into square patches. The shader
// still anchors every plant to its seed and handles the smooth distance fade.
// The CPU just removes patches behind the viewer, on bare ground or entirely
// outside that fade, without adding draw calls or touching individual blades.
const GRID = 16;
class PlantPatches {
  constructor(geometry, radius, field) {
    this.geometry = geometry;
    this.radius = radius;
    this.field = field;
    this.size = radius * 2 / GRID;
    this.output = geometry.attributes.aSeed.setUsage(THREE.DynamicDrawUsage);
    this.seeds = this.output.array.slice();
    geometry.instanceCount = 0;
    this.amount = -1;
    this.tiles = Array.from({ length: GRID * GRID }, (_, i) => ({
      x: (i % GRID + 0.5) * this.size - radius,
      z: (Math.floor(i / GRID) + 0.5) * this.size - radius,
      visible: false, bounds: new THREE.Box3(), seeds: [],
    }));
    for (let i = 0; i < this.seeds.length; i += 4) {
      const col = Math.min(GRID - 1, Math.floor((this.seeds[i] + radius) / this.size));
      const row = Math.min(GRID - 1, Math.floor((this.seeds[i + 1] + radius) / this.size));
      this.tiles[row * GRID + col].seeds.push(i);
    }
  }

  // Called only when a tile wraps. Include the texels on either side of
  // the boundary for the GPU's bilinear sampling, plus wind & trail bend.
  _bounds(tile, x, z) {
    tile.worldX = x;
    tile.worldZ = z;
    const { data, width } = this.field.image;
    const half = this.size / 2, scale = width / (2 * FIELD_HALF);
    const start = (at) => Math.max(0, Math.floor((at - half + FIELD_HALF) * scale - 0.5));
    const end = (at) => Math.min(width - 1, Math.ceil((at + half + FIELD_HALF) * scale - 0.5));
    const x0 = start(x), x1 = end(x), z0 = start(z), z1 = end(z);
    let low = Infinity, high = -Infinity, density = 0;
    for (let j = z0; j <= z1; j++) {
      for (let i = x0; i <= x1; i++) {
        const k = (j * width + i) * 4;
        const y = THREE.DataUtils.fromHalfFloat(data[k]);
        low = Math.min(low, y);
        high = Math.max(high, y);
        density = Math.max(density, data[k + 1]); // positive half floats sort as integers
      }
    }
    tile.bare = THREE.DataUtils.fromHalfFloat(density) <= 0.05;
    tile.bounds.min.set(x - half - 4, low - 1, z - half - 4);
    tile.bounds.max.set(x + half + 4, high + 3, z + half + 4);
  }

  select(center, frustum, amount) {
    const period = 2 * this.radius, reach = this.radius + this.size * 0.25;
    let dirty = amount !== this.amount;
    this.amount = amount;
    for (const tile of this.tiles) {
      const x = tile.x + Math.round((center.x - tile.x) / period) * period;
      const z = tile.z + Math.round((center.y - tile.z) / period) * period;
      if (x !== tile.worldX || z !== tile.worldZ) this._bounds(tile, x, z);
      const visible = !tile.bare && (center.x - x) ** 2 + (center.y - z) ** 2 < reach ** 2
        && frustum.intersectsBox(tile.bounds);
      if (visible !== tile.visible) dirty = true;
      tile.visible = visible;
    }
    if (!dirty) return;
    // Preserve the density slider's original seed order within every patch.
    const src = this.seeds, dst = this.output.array, cutoff = Math.round(src.length / 4 * amount) * 4;
    let n = 0;
    for (const tile of this.tiles) {
      if (!tile.visible) continue;
      for (const i of tile.seeds) {
        if (i >= cutoff) break;
        dst[n++] = src[i]; dst[n++] = src[i + 1]; dst[n++] = src[i + 2]; dst[n++] = src[i + 3];
      }
    }
    this.geometry.instanceCount = n / 4;
    this.output.clearUpdateRanges();
    if (n) {
      this.output.addUpdateRange(0, n);
      this.output.needsUpdate = true;
    }
  }
}

// aPart: height along the plant (0 root, 1 tip) and whether it is a glowing head.
function plantGeometry(verts, parts, count, radius, seed) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(verts.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(parts, 2));
  const r = rng(seed);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = r.range(-radius, radius);
    seeds[i * 4 + 1] = r.range(-radius, radius);
    seeds[i * 4 + 2] = r.next();
    seeds[i * 4 + 3] = r.next();
  }
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  g.instanceCount = count;
  return g;
}

function grassGeometry() {
  const verts = [], parts = [];
  const r = rng(91);
  for (let b = 0; b < 5; b++) {
    const a = (b / 5) * Math.PI * 2 + r.range(-0.4, 0.4);
    const ox = Math.cos(a) * r.range(0.05, 0.26), oz = Math.sin(a) * r.range(0.05, 0.26);
    const f = r.range(0, Math.PI), wx = Math.cos(f) * 0.036, wz = Math.sin(f) * 0.036;
    const h = r.range(0.62, 1), lx = Math.cos(a) * 0.34 * h, lz = Math.sin(a) * 0.34 * h;
    const mid = 0.52;
    const pt = (side, t, w) => [ox + lx * t * t + wx * side * w, h * t, oz + lz * t * t + wz * side * w];
    const tri = (...ps) => { for (const [side, t, w] of ps) { verts.push(...pt(side, t, w)); parts.push(t, 0); } };
    tri([-1, 0, 1], [1, 0, 1], [1, mid, 0.72]);
    tri([-1, 0, 1], [1, mid, 0.72], [-1, mid, 0.72]);
    tri([-1, mid, 0.72], [1, mid, 0.72], [0, 1, 0]);
  }
  return plantGeometry(verts, parts, GRASS.count, GRASS.radius, 401);
}

function stalkGeometry() {
  const verts = [], parts = [];
  // a curved three-sided stem
  const stem = (t) => 0.22 * t * t;
  const seg = 4;
  for (let s = 0; s < seg; s++) {
    const t0 = s / seg, t1 = (s + 1) / seg;
    for (let k = 0; k < 3; k++) {
      const a0 = (k / 3) * Math.PI * 2, a1 = ((k + 1) / 3) * Math.PI * 2;
      const p = (a, t) => [stem(t) + Math.cos(a) * 0.028 * (1.3 - t), t * 0.92, Math.sin(a) * 0.028 * (1.3 - t)];
      for (const [a, t] of [[a0, t0], [a0, t1], [a1, t0], [a1, t0], [a0, t1], [a1, t1]]) { verts.push(...p(a, t)); parts.push(t, 0); }
    }
  }
  // A lantern and five folded petals. They unfurl at dusk or in the wake
  // of a survey wave, with a living gold keel down the centre of each.
  const head = new THREE.IcosahedronGeometry(0.11, 0).attributes.position;
  for (let i = 0; i < head.count; i++) { verts.push(0.27 + head.getX(i), 0.86 + head.getY(i) * 1.35, head.getZ(i)); parts.push(1, 1); }
  for (let k = 0; k < 5; k++) {
    const a = k * Math.PI * 0.4, c = Math.cos(a), s = Math.sin(a);
    const base = [0.035, 0.77, 0], tip = [0.32, 0.91, 0], keel = [0.17, 0.82, 0];
    for (const side of [-1, 1]) {
      const rim = [0.19, 0.87, side * 0.105];
      for (const [d, y, w] of [base, keel, rim, rim, keel, tip]) {
        verts.push(0.27 + c * d - s * w, y, s * d + c * w);
        parts.push(1, w ? 0.35 : 0.78);
      }
    }
  }
  // three leaves near the root
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.5, c = Math.cos(a), s = Math.sin(a);
    for (const [r0, y, w] of [[0.02, 0.02, -0.05], [0.02, 0.02, 0.05], [0.34, 0.2, 0]]) { verts.push(c * r0 - s * w, y, s * r0 + c * w); parts.push(y * 2, 0); }
  }
  return plantGeometry(verts, parts, STALKS.count, STALKS.radius, 733);
}

export class Meadow {
  constructor(scene, toon, uniforms) {
    this.uniforms = uniforms;
    this.pushers = Array.from({ length: PUSHERS }, () => new THREE.Vector4(0, 0, 0, 0));
    this.pushCount = 0;
    this.center = new THREE.Vector2();
    this.amount = 1;
    this.group = new THREE.Group();
    this.frustum = new THREE.Frustum();
    this.projection = new THREE.Matrix4();
    this.patches = [];
    scene.add(this.group);
    this.grass = this._mesh(grassGeometry(), toon, GRASS, 'grass');
    this.stalks = this._mesh(stalkGeometry(), toon, STALKS, 'stalks');
    this.wave = null;
  }

  _mesh(geometry, toon, { radius }, kind) {
    const mat = toon.make({ color: 0xffffff, side: THREE.DoubleSide, polygonOffset: false });
    const base = mat.onBeforeCompile;
    const local = { uCenter: { value: this.center }, uPush: { value: this.pushers }, uSpread: { value: radius } };
    const stalk = kind === 'stalks';
    mat.onBeforeCompile = (shader, renderer) => {
      base.call(mat, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms, local);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', /* glsl */ `#include <common>
          ${FIELD_GLSL}
          attribute vec4 aSeed;
          attribute vec2 aPart;
          uniform vec2 uCenter;
          uniform float uSpread;
          uniform vec4 uPush[${PUSHERS}];
          varying vec4 vPlant; // height on the plant, colour drift, glow, head`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
        .replace('#include <begin_vertex>', /* glsl */ `
          vec2 root = aSeed.xy + floor((uCenter - aSeed.xy) / (uSpread * 2.0) + 0.5) * uSpread * 2.0;
          vec4 fieldTexel = texture2D(tField, root / (uFieldHalf * 2.0) + 0.5);
          float inField = step(max(abs(root.x), abs(root.y)), uFieldHalf - 4.0);
          // Fade to zero before a patch can straddle the torus seam.
          float rim = 1.0 - smoothstep(0.7, ${1 - 1 / GRID}, distance(root, uCenter) / uSpread);
          float alive = smoothstep(aSeed.z - 0.08, aSeed.z + 0.08, fieldTexel.g * ${stalk ? '0.8' : '1.12'}) * inField * rim;
          alive *= smoothstep(0.05, 0.2, fieldTexel.g);
          float tall = ${stalk ? 'mix(0.8, 2.3, aSeed.w * aSeed.w)' : 'mix(0.3, 0.82, aSeed.w) * mix(0.72, 1.3, fieldTexel.g)'} * alive;
          float t = aPart.x;
          float turn = aSeed.w * 61.0;
          mat2 spin = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
          vec3 p = position;
          ${stalk ? `if (aPart.y > 0.0 && aPart.y < 1.0) {
            float bloom = smoothstep(0.0, 1.0, uNight + waveGlow(root) + 0.12 * sin(uFloraTime + turn));
            p.y += (1.0 - bloom) * length(p.xz - vec2(0.27, 0.0)) * 0.78;
            p.xz = mix(vec2(0.27, 0.0), p.xz, mix(0.4, 1.0, bloom));
          }` : ''}
          p.xz = spin * p.xz * ${stalk ? 'min(tall, 1.0)' : '(0.65 + tall * 0.7) * step(0.01, alive)'};
          // gusts travel across the plain; every plant adds its own flutter
          float roll = sin(dot(root, vec2(0.085, 0.052)) - uFloraTime * 1.5 + sin(root.y * 0.03) * 2.0);
          float gust = smoothstep(-0.3, 1.0, roll) * (0.55 + uGust * 1.5);
          float flutter = sin(uFloraTime * (3.0 + aSeed.w * 2.0) + aSeed.z * 40.0) * 0.12;
          vec2 bend = normalize(vec2(0.85, 0.5)) * (0.12 + gust * 0.62 + flutter * (0.4 + gust));
          float squash = 0.0, touch = 0.0;
          for (int i = 0; i < ${PUSHERS}; i++) {
            vec4 q = uPush[i];
            if (q.z <= 0.0) continue;
            vec2 away = root - q.xy;
            float d = length(away) + 0.001;
            float k = (1.0 - smoothstep(q.z * 0.25, q.z, d)) * q.w;
            bend += away / d * k * 1.5;
            squash = max(squash, k);
            touch = max(touch, 1.0 - smoothstep(q.z * 0.3, q.z * 2.4, d));
          }
          float reach = t * t * tall * ${stalk ? '0.28' : '0.8'};
          vec3 transformed = vec3(root.x + p.x + bend.x * reach, fieldTexel.r + p.y * tall * (1.0 - squash * 0.6) - 0.03, root.y + p.z + bend.y * reach);
          float shimmer = 0.6 + 0.4 * sin(uFloraTime * 1.3 + aSeed.z * 30.0 + root.x * 0.1);
          vPlant = vec4(t, fieldTexel.b, 0.0, aPart.y);
          vPlant.z = uNight * (${stalk ? 'aPart.y * 1.15 * shimmer + 0.1 * t' : 't * t * (0.18 + 0.34 * shimmer * smoothstep(0.55, 1.0, aSeed.z / max(fieldTexel.g, 0.2)) + touch * 0.75)'})
            + waveGlow(root) * (0.35 + t) * ${stalk ? '1.2' : '0.9'} + aPart.y * 0.22;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec4 vPlant;\n${FIELD_GLSL}`)
        .replace('#include <map_fragment>', /* glsl */ `
          vec3 plantTip = mix(uTip, uTipAlt, vPlant.y);
          vec3 plantLow = mix(uLow, uLowAlt, vPlant.y);
          diffuseColor.rgb = mix(plantLow * 0.68, plantTip, smoothstep(0.06, 1.0, vPlant.x) * 0.95);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.68, 0.22), vPlant.w);`)
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
        .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
          totalEmissiveRadiance += plantTip * vPlant.z;`);
    };
    mat.customProgramCacheKey = () => `lilac-meadow-${kind}`;
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.layers.set(1); // lit pass only: blades are too fine to outline
    this.patches.push(new PlantPatches(geometry, radius, this.uniforms.tField.value));
    this.group.add(mesh);
    return mesh;
  }

  // 0 hides the meadow, 1 is the full count.
  setAmount(v) {
    this.amount = clamp(v, 0, 1);
    if (!this.amount) this.group.visible = false;
  }

  // Anything that parts the grass registers itself again each frame.
  push(x, z, radius, strength = 1) {
    if (this.pushCount < PUSHERS) this.pushers[this.pushCount++].set(x, z, radius, strength);
  }

  // Sends a ring of light rolling out across the plain.
  ripple(x, z, { reach = 150, speed = 60, strength = 1 } = {}) {
    this.wave = { x, z, r: 0, reach, speed, strength };
  }

  reset() {
    this.wave = null;
    this.uniforms.uWave.value.set(0, 0, 0, 0);
  }

  update(dt, { camera, sun, gust = 0, visible = true }) {
    const u = this.uniforms;
    this.group.visible = visible && this.amount > 0;
    u.uFloraTime.value += dt;
    u.uNight.value = clamp((0.27 - sun) / 0.2, 0, 1);
    u.uGust.value = gust;
    this.center.set(camera.position.x, camera.position.z);
    if (this.group.visible) {
      camera.updateMatrixWorld();
      this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      for (const patches of this.patches) patches.select(this.center, this.frustum, this.amount);
    }
    for (let i = this.pushCount; i < PUSHERS; i++) this.pushers[i].z = 0;
    this.pushCount = 0;
    const w = this.wave;
    if (w) {
      w.r += w.speed * dt;
      const fade = 1 - w.r / w.reach;
      if (fade <= 0) this.reset();
      else u.uWave.value.set(w.x, w.z, w.r, w.strength * Math.min(1, fade * 1.6));
    }
  }
}
