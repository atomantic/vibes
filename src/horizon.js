// Serath's sky is carried with the camera. Paint the distant landscape once,
// then use the sun and the observer's altitude to light it in the dome pass.
import * as THREE from 'three';
import { noGlow } from './builder.js';
import { fbm, rng } from './util.js';

function createTransparentPlaceholder() {
  const map = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  map.wrapS = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  return map;
}

function createNeutralWindPlaceholder() {
  const map = new THREE.DataTexture(new Uint8Array([128]), 1, 1, THREE.RedFormat);
  map.minFilter = THREE.LinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = false;
  map.needsUpdate = true;
  return map;
}

function createPanoramaCanvas(height) {
  const canvas = document.createElement('canvas');
  canvas.width = 4096;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  // Wrap each stroke around the meridian without advancing the seed twice.
  const stroke = (path) => {
    ctx.fill(path);
    for (const offset of [-canvas.width, canvas.width]) {
      ctx.save();
      ctx.translate(offset, 0);
      ctx.fill(path);
      ctx.restore();
    }
  };
  return { canvas, ctx, stroke };
}

function finishPanoramaTexture(canvas) {
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  return map;
}

function paintRidgeLayer(ctx, fill, width, r, layer) {
  const base = 97 + layer * 13;
  const tint = ctx.createLinearGradient(0, base - 41, 0, base + 10);
  tint.addColorStop(0, ['#b46d9b', '#8a528f', '#563c7b'][layer]);
  tint.addColorStop(1, ['#ffae92', '#e58e9d', '#aa6392'][layer]);
  ctx.fillStyle = tint;
  // Broad eroded towers in front of a more serrated high range.
  for (let x = 0; x < width; x += r.range(13, 42)) {
    const w = r.range(24, 98), plateau = r.range(0.14, 0.63);
    const crest = fbm(x / 210, layer + 6);
    const height = (r.range(8, 48) + 39 * (crest - 0.5)) * (1 - layer * 0.15);
    const path = new Path2D();
    path.moveTo(x - w, 128);
    for (let i = 0; i <= 32; i++) {
      const u = i / 16 - 1;
      const shoulder = Math.max(0, (Math.abs(u) - plateau) / (1 - plateau));
      const erosion = layer ? Math.pow(shoulder, 0.34) : Math.abs(u);
      const y = base - height * (1 - erosion);
      path.lineTo(x + u * w, y + (fbm(i / 5, x, 3) - 0.5) * (layer ? 7 : 15));
    }
    path.lineTo(x + w, 128);
    fill(path);
  }
}

export function paintRidges({ deferred = false, onReady = null } = {}) {
  if (!deferred) {
    const r = rng(2371);
    const { canvas, ctx, stroke } = createPanoramaCanvas(128);
    for (let layer = 0; layer < 3; layer++) {
      paintRidgeLayer(ctx, stroke, canvas.width, r, layer);
    }
    return finishPanoramaTexture(canvas);
  }

  const placeholder = createTransparentPlaceholder();
  let canvas = null;
  let ctx = null;
  let stroke = null;
  let r = null;
  let layer = 0;
  let done = false;
  let baked = null;

  function step({ budgetMs = 8, now = () => performance.now() } = {}) {
    if (done) return true;
    const start = now();
    if (!canvas) {
      ({ canvas, ctx, stroke } = createPanoramaCanvas(128));
      r = rng(2371);
    }
    while (layer < 3) {
      paintRidgeLayer(ctx, stroke, canvas.width, r, layer);
      layer++;
      if (layer < 3 && (now() - start) >= budgetMs) return false;
    }
    baked = finishPanoramaTexture(canvas);
    canvas = null;
    ctx = null;
    stroke = null;
    r = null;
    done = true;
    onReady?.(baked);
    placeholder.dispose();
    return true;
  }

  function flush() {
    if (!done) step({ budgetMs: Infinity });
    return baked;
  }

  return {
    texture: placeholder,
    bake: {
      name: 'horizon-ridges',
      step,
      flush,
      get done() { return done; },
      get texture() { return baked || placeholder; },
    },
  };
}

function sampleCloudBanks(r, width = 4096) {
  const banks = [];
  for (let i = 0; i < 16; i++) {
    banks.push({
      x: (i + r.range(-0.45, 0.45)) * width / 16,
      y: r.range(60, 205),
      span: r.range(130, 340),
      height: r.range(7, 40),
      slope: r.range(-0.09, 0.09),
    });
  }
  return banks;
}

function paintCloudBank(ctx, fill, wind, { x, y, span, height, slope }) {
  for (let j = 0; j < 15; j++) {
    const px = x + wind.range(-span * 0.48, span * 0.48);
    const py = y + wind.range(-26, 23) + (px - x) * slope;
    const w = span * wind.range(0.25, 1.1), h = height * (j < 5 ? 1 : 0.16);
    const path = new Path2D();
    path.moveTo(px, py);
    for (let k = 0; k <= 48; k++) {
      const u = k / 48;
      const lip = Math.sin(u * Math.PI) * (0.14 + fbm(u * 7, px, 3));
      path.lineTo(px + w * u, py + u * w * slope - lip * h);
    }
    path.quadraticCurveTo(px + w * 0.47, py + w * slope / 2 + h * 0.12, px, py);
    ctx.globalAlpha = wind.range(0.10, 0.42);
    ctx.fillStyle = '#ffdda9';
    fill(path);
    ctx.save();
    ctx.translate(0, 1.5);
    ctx.fillStyle = j < 5 ? '#f99397' : '#ffe5bd';
    fill(path);
    ctx.restore();
  }
}

// Sixteen banks and their wind-torn wisps share a single curved strip. One
// draw call, no sorting the transparent layers, no noise in the frame loop.
export function buildClouds(r, { deferred = false } = {}) {
  // Always sample bank parameters synchronously so downstream RNG order is identical.
  const banks = sampleCloudBanks(r, 4096);
  const initialMap = deferred ? createTransparentPlaceholder() : (() => {
    const { canvas, ctx, stroke } = createPanoramaCanvas(256);
    const wind = rng(825);
    for (let i = 0; i < banks.length; i++) {
      paintCloudBank(ctx, stroke, wind, banks[i]);
    }
    return finishPanoramaTexture(canvas);
  })();
  const material = noGlow(new THREE.MeshBasicMaterial({
    map: initialMap, transparent: true, depthWrite: false, fog: false, side: THREE.BackSide,
  }));
  const cloud = new THREE.Mesh(new THREE.CylinderGeometry(575, 575, 230, 96, 1, true), material);
  cloud.name = 'Serath cloud banks';
  cloud.position.y = 147;
  cloud.layers.set(1);
  cloud.renderOrder = -1;
  if (!deferred) return cloud;

  let canvas = null;
  let ctx = null;
  let stroke = null;
  let wind = null;
  let bankIndex = 0;
  let done = false;
  let baked = null;

  function step({ budgetMs = 8, now = () => performance.now() } = {}) {
    if (done) return true;
    const start = now();
    if (!canvas) {
      ({ canvas, ctx, stroke } = createPanoramaCanvas(256));
      wind = rng(825);
    }
    while (bankIndex < banks.length) {
      paintCloudBank(ctx, stroke, wind, banks[bankIndex]);
      bankIndex++;
      if (bankIndex < banks.length && (now() - start) >= budgetMs) return false;
    }
    baked = finishPanoramaTexture(canvas);
    canvas = null;
    ctx = null;
    stroke = null;
    wind = null;
    done = true;
    material.map = baked;
    material.needsUpdate = true;
    initialMap.dispose();
    return true;
  }

  function flush() {
    if (!done) step({ budgetMs: Infinity });
    return baked;
  }

  return {
    mesh: cloud,
    bake: {
      name: 'horizon-clouds',
      step,
      flush,
      get done() { return done; },
      get texture() { return baked || initialMap; },
    },
  };
}

// Latitude bands are baked as a small texture. Sample a continuous
// 2D patch in planet-local space, so the belts stay fixed when the pilot rolls.
function paintWindBandRow(data, j, width, height) {
  const y = j / height;
  const rowOffset = j * width;
  for (let i = 0; i < width; i++) {
    const x = i / width;
    const swirl = fbm(x * 15, y * 24, 3) * 11;
    const streaks = fbm(x * 5, y * 174 + swirl, 4);
    const bands = Math.sin(y * 86 + swirl * 0.2);
    data[rowOffset + i] = 255 * (0.15 + 0.7 * streaks + 0.15 * bands);
  }
}

function finishWindTexture(data, width, height) {
  const map = new THREE.DataTexture(data, width, height, THREE.RedFormat);
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

function windBands() {
  const width = 256, height = 512;
  const data = new Uint8Array(width * height);
  for (let j = 0; j < height; j++) {
    paintWindBandRow(data, j, width, height);
  }
  return finishWindTexture(data, width, height);
}

export function buildVarrel({ deferred = false } = {}) {
  const radius = 346;
  const placeholder = deferred ? createNeutralWindPlaceholder() : null;
  const uniforms = {
    uTime: { value: 0 }, uAir: { value: 1 }, uSun: { value: 0.3 },
    uWind: { value: deferred ? placeholder : windBands() },
  };
  const sphere = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: true,
    vertexShader: /* glsl */ `
      varying vec3 vLocal, vEye, vWorldN;
      void main() {
        vLocal = normal;
        vWorldN = mat3(modelMatrix) * normal;
        vEye = cameraPosition - (modelMatrix * vec4(position, 1.)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uWind;
      uniform float uTime, uAir, uSun;
      varying vec3 vLocal, vEye, vWorldN;
      void main() {
        vec3 n = normalize(vLocal);
        // View and atmosphere both use the sphere's real world-space normal.
        vec3 world = normalize(vWorldN);
        float rim = 1. - clamp(dot(world, normalize(vEye)), 0., 1.);
        float noon = smoothstep(.32, .95, uSun);
        float lit = dot(n, normalize(vec3(-.85, .50 + uSun * .48, .12)));
        vec2 uv = .5 + vec2(n.x * .40 + .06 * sin(uTime * .043), n.y * .49);
        float wind = texture2D(uWind, uv).r;
        float latitude = n.y + .06 * (wind - .5);
        vec3 belt = mix(vec3(.24, .10, .40), vec3(.77, .20, .40), smoothstep(-.64, .64, latitude));
        float teal = 1. - smoothstep(.06, .13, abs(latitude + .25));
        belt = mix(belt, vec3(.09, .36, .55), teal * .76);
        belt = mix(belt, vec3(1., .49, .25), smoothstep(.23, .89, latitude));
        belt *= .48 + 1.14 * wind;
        belt += vec3(.25, .16, .09) * smoothstep(.60, .78, wind);
        vec3 shadow = vec3(.035, .018, .113) + .22 * belt;
        vec3 c = mix(shadow, belt, smoothstep(-.33, .80, lit));
        c += vec3(.53, .21, .09) * smoothstep(.37, .88, lit);
        // Violet air softens the far limb at noon. At dusk its edge catches fire.
        float gleam = smoothstep(-.62, .8, lit);
        c += mix(vec3(.08, .045, .32), vec3(1., .69, .42), gleam) *
             (pow(rim, 4.) * .43 + smoothstep(.84, .99, rim));
        vec3 haze = mix(vec3(.64, .20, .32), vec3(.42, .58, .96), noon);
        c = mix(c, haze, uAir * (.065 + .15 * noon + .17 * smoothstep(.0, .94, -world.y)));
        gl_FragColor = vec4(c, 1.);
      }`,
  });
  // The material writes its true depth so only the near side of the ring
  // crosses the disc. The ring rotates with the belts and casts no ink.
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 64, 36), noGlow(sphere));
  const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 1.18, radius * 2.05, 128),
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide, forceSinglePass: true, transparent: true, depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vRing;
        void main() {
          vRing = uv * 2. - 1.;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vRing;
        void main() {
          float r = length(vRing);
          // On the far arc a whole band can shrink below one pixel.
          // Fade unresolved frequencies and widen the rim's filter there.
          float pixel = max(.0001, fwidth(r));
          float dust = smoothstep(.58, .83, r);
          float broad = 1. - smoothstep(1.6, 3.14, 145. * pixel);
          float fine = 1. - smoothstep(1.6, 3.14, 357. * pixel);
          float bands = .48 + broad * .35 * sin(r * 145.) + fine * .17 * sin(r * 357.);
          float gap = smoothstep(.009 - .5 * pixel, .014 + .5 * pixel, abs(r - .865));
          float outer = 1. - smoothstep(.95, .992, r);
          float edge = 1. - smoothstep(.005 - .5 * pixel, .005 + .5 * pixel, abs(r - .979));
          edge *= min(1., .010 / pixel);
          vec3 c = mix(vec3(.88, .23, .26), vec3(1., .76, .43), bands);
          float shadow = smoothstep(.28, .59, abs(vRing.y)) + step(vRing.x, .0);
          c *= mix(vec3(.36, .25, .60), vec3(1.), min(1., shadow));
          gl_FragColor = vec4(c + edge * .25, (.43 + bands * .56) * outer * gap * dust + edge * .90);
        }`,
    }));
  ring.rotation.x = -Math.PI / 2;
  ring.layers.set(1);
  ring.renderOrder = -1.5;
  if (!deferred) return { mesh, uniforms, radius, ring };

  const width = 256, height = 512;
  let data = null;
  let row = 0;
  let done = false;
  let baked = null;

  function step({ budgetMs = 8, now = () => performance.now() } = {}) {
    if (done) return true;
    const start = now();
    if (!data) data = new Uint8Array(width * height);
    while (row < height) {
      paintWindBandRow(data, row, width, height);
      row++;
      if (row < height && (now() - start) >= budgetMs) return false;
    }
    baked = finishWindTexture(data, width, height);
    data = null;
    done = true;
    uniforms.uWind.value = baked;
    placeholder.dispose();
    return true;
  }

  function flush() {
    if (!done) step({ budgetMs: Infinity });
    return baked;
  }

  return {
    mesh,
    uniforms,
    radius,
    ring,
    bake: {
      name: 'horizon-varrel-wind',
      step,
      flush,
      get done() { return done; },
      get texture() { return baked || placeholder; },
    },
  };
}
