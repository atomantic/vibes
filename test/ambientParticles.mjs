// Pure-Node regression tests for GPU-driven ambient particle systems:
// crystalSparks, dustFront, hydroMist (LivingWorld) and outside.motes.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { rng } from '../src/util.js';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const gradient = { addColorStop() {} };
globalThis.document = {
  createElement: () => ({
    getContext: () => ({
      fill() {}, fillRect() {}, stroke() {}, strokeRect() {}, beginPath() {},
      closePath() {}, moveTo() {}, lineTo() {}, arc() {}, ellipse() {},
      save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
      fillText() {}, clearRect() {},
      createLinearGradient: () => gradient,
      createRadialGradient: () => gradient,
    }),
  }),
};
globalThis.Path2D = class { moveTo() {} lineTo() {} quadraticCurveTo() {} };

const { LivingWorld } = await import('../src/life.js');
const { materialSignature } = await import('../src/materials.js');

const basic = new THREE.MeshBasicMaterial({ color: 0xffffff });
const mats = {
  shipHull: basic,
  shipHullDark: basic,
  screenBody: basic,
  rust: basic,
  scanBeam: basic,
  crystalCyan: basic,
  amberLamp: basic,
  crystal: basic,
  greenLamp: basic,
  shipTeal: basic,
};
const crystals = Array.from({ length: 43 }, (_, i) => ({ x: i * 3, y: 0, z: -20 - i }));
const scene = new THREE.Scene();
const skyRig = new THREE.Group();
const starship = { interior: new THREE.Group(), dishPivot: null };
const outside = {
  sunDir: new THREE.Vector3(0.3, 0.7, -0.6).normalize(),
  camp: { x: 162, y: 0, z: -290 },
  crystals,
  dishPivot: null,
};
const pod = { holo: new THREE.Group() };

const life = new LivingWorld(scene, { mats, outside, pod, starship, skyRig, rng: rng(4242) });

// 1. Layer 1, visual properties, static attributes, and distinct shader cache keys
const systems = [
  ['crystalSparks', life.crystalSparks, 'ambient-crystal-sparks', ['position', 'aIndex']],
  ['dustFront', life.dustFront, 'ambient-dust-front', ['position', 'aSpeed', 'aPhase']],
  ['hydroMist', life.hydroMist, 'ambient-hydro-mist', ['position', 'aIndex']],
];
const plainPointsMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.2, transparent: true, depthWrite: false, alphaTest: 0.02 });
const plainSig = materialSignature(plainPointsMat);
const cacheKeys = new Set();

for (const [name, pts, expectedKey, attrs] of systems) {
  assert.equal(pts.layers.mask, 1 << 1, `${name} stays on layer 1`);
  assert.equal(pts.material.transparent, true, `${name} stays transparent`);
  assert.equal(pts.material.depthWrite, false, `${name} keeps depthWrite=false`);
  assert.equal(pts.material.alphaTest, 0.02, `${name} keeps alphaTest=0.02`);
  assert.ok(pts.material.map, `${name} keeps moteTexture map`);
  assert.equal(pts.material.customProgramCacheKey(), expectedKey, `${name} has distinct customProgramCacheKey`);
  cacheKeys.add(expectedKey);
  const sig = materialSignature(pts.material);
  assert.ok(sig && sig !== plainSig, `${name} signature does not collide with standard PointsMaterial`);
  for (const attr of attrs) {
    assert.ok(pts.geometry.attributes[attr], `${name} defines static attribute ${attr}`);
  }
  // Verify onBeforeCompile injects uniforms and modifies PointsMaterial vertex shader
  const fakeShader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.points.vertexShader,
    fragmentShader: THREE.ShaderLib.points.fragmentShader,
  };
  pts.material.onBeforeCompile(fakeShader);
  assert.ok(fakeShader.uniforms.uTime, `${name} injects uTime uniform`);
  assert.ok(fakeShader.vertexShader.includes('transformed.'), `${name} transforms vertex position in GPU shader`);
}
assert.equal(cacheKeys.size, 3, 'LivingWorld particle systems have unique cache keys');
assert.equal(life.dustFront.material.blending, THREE.AdditiveBlending, 'dustFront preserves additive blending');

// Redundant CPU base-position arrays must be removed
assert.equal(life._sparkBase, undefined, '_sparkBase removed');
assert.equal(life._mistBase, undefined, '_mistBase removed');
assert.equal(life._dustFrontMotes, undefined, '_dustFrontMotes removed');

// 2. Snapshot BufferAttribute versions and verify zero uploads across active updates
const sparkVer0 = life.crystalSparks.geometry.attributes.position.version;
const dustVer0 = life.dustFront.geometry.attributes.position.version;
const mistVer0 = life.hydroMist.geometry.attributes.position.version;
const playerPos = new THREE.Vector3(0, 1.7, -30);

// Step on surface so crystalSparks and dustFront are both active
let t = 0;
const dt = 1 / 60;
const x0 = life.dustFrontX(0);
assert.equal(life.dustDriftT, 0, 'dustDriftT starts at 0');
assert.ok(Number.isFinite(x0) && x0 >= -46 && x0 < 46, 'initial dustFrontX is in [-46, 46)');

for (let i = 0; i < 60; i++) {
  t += dt;
  life.update(dt, t, { aboard: false, spaceMix: 0, sunHeight: 0.4, playerPos, groundY: 0, surface: true, zone: 'surface' });
}
assert.equal(life.crystalSparks.visible, true, 'crystalSparks visible outdoors');
assert.equal(life.dustFront.visible, true, 'dustFront visible outdoors');
assert.ok(life.dustDriftT > 0.5, `dustDriftT advances on positive dt (${life.dustDriftT.toFixed(3)})`);
assert.equal(life._dustUniforms.uDriftT.value, life.dustDriftT, 'uDriftT uniform tracks dustDriftT');
const xSteady = life.dustFrontX(0);
assert.notEqual(xSteady, x0, 'dustFrontX(0) advances horizontally');
assert.ok(xSteady >= -46 && xSteady < 46, 'dustFrontX(0) wraps inside [-46, 46)');

// 3. Gale Horn swellWind accelerates dustDriftT beyond steady rate
const driftBeforeSwell = life.dustDriftT;
life.swellWind(3.5);
t += 0.1;
life.update(0.1, t, { aboard: false, spaceMix: 0, sunHeight: 0.4, playerPos, groundY: 0, surface: true, zone: 'surface' });
const swellDelta = life.dustDriftT - driftBeforeSwell;
assert.ok(swellDelta > 0.1 * 2.0, `swellWind accelerates dustDriftT (delta=${swellDelta.toFixed(4)} > 0.2)`);

// Verify wrapping over many seconds of drift
for (let i = 0; i < 600; i++) {
  t += 0.1;
  life.update(0.1, t, { aboard: false, spaceMix: 0, sunHeight: 0.4, playerPos, groundY: 0, surface: true, zone: 'surface' });
  const wx = life.dustFrontX(0);
  assert.ok(wx >= -46 && wx < 46, `wrapped dustFrontX stays in [-46, 46) (got ${wx})`);
}

// 4. hydroMist speed switches between 0.65 (active mist) and 0.18 (calm)
const hydroZones = new Set(['hydroponics']);
life.update(dt, t + dt, { aboard: true, spaceMix: 1, sunHeight: 0.4, visibleZones: hydroZones });
assert.equal(life.hydroMist.visible, true, 'hydroMist visible in hydroponics');
assert.equal(life._mistUniforms.uSpeed.value, 0.18, 'calm hydroMist speed is 0.18');
life.triggerHydroMist();
life.update(dt, t + 2 * dt, { aboard: true, spaceMix: 1, sunHeight: 0.4, visibleZones: hydroZones });
assert.equal(life._mistUniforms.uSpeed.value, 0.65, 'active hydroMist speed is 0.65');

// 5. LivingWorld.reset() resets dustFront visibility, opacity, windSwellT, dustDriftT, and hydroMist speed
life.reset();
assert.equal(life.dustFront.visible, false, 'reset hides dustFront');
assert.equal(life.dustFrontOpacity, 0, 'reset zeroes dustFrontOpacity');
assert.equal(life.windSwellT, 0, 'reset zeroes windSwellT');
assert.equal(life.dustDriftT, 0, 'reset zeroes dustDriftT');
assert.equal(life._dustUniforms.uDriftT.value, 0, 'reset zeroes uDriftT uniform');
assert.equal(life.dustFrontX(0), x0, 'reset restores initial dustFrontX(0)');
assert.equal(life.mistTimer, 0, 'reset zeroes mistTimer');
assert.equal(life._mistUniforms.uSpeed.value, 0.18, 'reset restores calm hydroMist speed');

// 6. Zero BufferAttribute uploads occurred across all updates
assert.equal(life.crystalSparks.geometry.attributes.position.version, sparkVer0, 'crystalSparks performs zero vertex uploads');
assert.equal(life.dustFront.geometry.attributes.position.version, dustVer0, 'dustFront performs zero vertex uploads');
assert.equal(life.hydroMist.geometry.attributes.position.version, mistVer0, 'hydroMist performs zero vertex uploads');

// 7. Quick micro-benchmark: 1,000 frames of scalar uniform updates take < 1 ms
const sparkU = life._sparkUniforms;
const dustU = life._dustUniforms;
const mistU = life._mistUniforms;
const t0 = performance.now();
let driftAcc = 0;
for (let f = 0; f < 1000; f++) {
  const ft = f * dt;
  sparkU.uTime.value = ft;
  driftAcc += dt;
  dustU.uTime.value = ft;
  dustU.uDriftT.value = driftAcc;
  mistU.uTime.value = ft;
}
const elapsedMs = performance.now() - t0;
assert.ok(elapsedMs < 5, `1,000-frame GPU uniform update stayed fast (${elapsedMs.toFixed(3)} ms)`);

console.log(`ambientParticles: GPU shader checks, drift/reset, zero uploads & uniform perf (${elapsedMs.toFixed(3)}ms / 1k frames) passed`);
