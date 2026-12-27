// Exercise the actual celestial layout and its day/flight transitions in Node.
// Canvas paths are rasterized by Chrome during the full expedition test.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { rng } from '../src/util.js';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    const root = ${JSON.stringify(new URL('../vendor/three/', import.meta.url).href)};
    if (spec === 'three') return { url: root + 'three.module.min.js', shortCircuit: true };
    return next(spec, ctx);
  }
`));

const THREE = await import('three');
const { buildCosmicSky } = await import('../src/life.js');
const { paintRidges } = await import('../src/horizon.js');
const gradient = { addColorStop() {} };
globalThis.document = { createElement: () => ({ getContext: () => ({
  fill() {}, fillRect() {}, save() {}, restore() {}, translate() {},
  createLinearGradient: () => gradient, createRadialGradient: () => gradient,
}) }) };
globalThis.Path2D = class { moveTo() {} lineTo() {} quadraticCurveTo() {} };

assert.equal(paintRidges().wrapS, THREE.RepeatWrapping, 'ridge texture joins at the meridian');
const skyRig = new THREE.Group();
const sun = new THREE.Vector3(0, 0, -1);
const sky = buildCosmicSky(skyRig, rng(8080), sun);
const worlds = ['giant', ...sky.skyHums.map((row) => row.key).filter((key) => key !== 'aurora')];
function apparentSize(key) {
  const body = sky[key];
  const pos = body.mesh.getWorldPosition(new THREE.Vector3());
  const radius = body.ring?.geometry.parameters.outerRadius ?? body.radius;
  const scale = body.mesh.getWorldScale(new THREE.Vector3());
  const angular = Math.asin(radius * Math.max(scale.x, scale.y, scale.z) / pos.length());
  return { pos, angular };
}
for (let i = 0; i <= 64; i++) {
  // Sample a full moon orbit, including its nearest approach to Varrel's limb.
  sky.update(1 / 60, i / 64 * Math.PI * 2 / 0.042, 0, 0.3);
  const discs = new Map();
  for (const key of worlds) {
    const { pos, angular } = apparentSize(key);
    assert.ok(pos.y > 0, key + ' above horizon');
    if (key === 'giant') {
      assert.ok(angular > 0.38, 'Varrel anchors the northern sky');
    } else {
      assert.ok(angular < 0.04 && angular > 0.003, key + ' has a legible distant silhouette');
    }
    for (const [other, b] of discs) {
      // Allow the moon to transit the rings, but keep it clear of the planet.
      const limit = key === 'moonlet' && other === 'giant'
        ? Math.asin(sky.giant.radius / b.pos.length())
        : b.angular;
      assert.ok(pos.angleTo(b.pos) > angular + limit, key + ' clear of ' + other);
    }
    discs.set(key, { pos, angular });
  }
}
assert.ok(sky.giant.mesh.renderOrder < sky.giant.ring.renderOrder && sky.giant.mesh.material.depthWrite,
  'the planet hides the rear arcs of the rings');
const clouds = skyRig.getObjectByName('Serath cloud banks');
assert.ok(clouds.parent.visible && clouds.material.opacity > 0);
const { uniforms } = sky.giant.mesh.material;
assert.equal(uniforms.uAir.value, 1);
sky.update(1 / 60, 0, 1, 0.87);
assert.ok(!clouds.parent.visible && clouds.material.opacity === 0, 'surface clouds clear in orbit');
assert.equal(uniforms.uAir.value, 0, 'no atmospheric haze in orbit');
assert.equal(uniforms.uSun.value, 0.87, 'the light follows the sun');

const skyWorldKeys = [
  'lantern', 'frostmere', 'saltmere', 'dunemere', 'riftmere', 'tidemere',
  'shardmere', 'moonlet', 'ringmere', 'vigil', 'stormmere', 'phasemere', 'armillary',
];
const seenUniforms = new Set();
const seenUTime = new Set();
sky.update(1 / 60, 4.25, 0, 0.3);
for (const key of skyWorldKeys) {
  const mat = sky[key].mesh.material;
  assert.equal(mat.transparent, true, key + ' keeps transparent: true');
  assert.equal(mat.depthWrite, true, key + ' keeps depthWrite: true');
  assert.equal(mat.fog, false, key + ' keeps fog: false');
  assert.ok(!seenUniforms.has(mat.uniforms), key + ' has its own uniforms object');
  assert.ok(!seenUTime.has(mat.uniforms.uTime), key + ' has its own uTime uniform');
  seenUniforms.add(mat.uniforms);
  seenUTime.add(mat.uniforms.uTime);
  assert.equal(mat.uniforms.uTime.value, 4.25, key + ' uTime updates on sky.update');
}
for (const key of ['stormmere', 'phasemere', 'armillary']) {
  assert.equal(sky[key].uniforms, sky[key].mesh.material.uniforms, key + ' exposes its material uniforms');
}
console.log('horizon: angular clearance, moon orbit and atmospheric transition passed');
