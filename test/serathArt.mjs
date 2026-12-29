// Exercise the merged, drawable terrain and props instead of a second
// implementation of the road and field samplers.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const gradient = () => ({ addColorStop() {} });
const ctx = new Proxy({ createRadialGradient: gradient, createLinearGradient: gradient }, {
  get: (target, k) => target[k] ?? (() => {}),
});
globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} };

const THREE = await import('three');
const { Builder, Toon } = await import('../src/builder.js');
const { Meadow } = await import('../src/flora.js');
const { createMaterials } = await import('../src/materials.js');
const { buildOutside } = await import('../src/outside.js');
const { rng } = await import('../src/util.js');

const scene = new THREE.Scene(), toon = new Toon();
const mats = createMaterials(toon), props = new Builder({ asyncInk: true });
const world = await buildOutside(scene, { mats, rng: rng(4242), props });
const baked = props.finish(scene);
await Promise.all([baked.inkReady, world.inkReady]);

// Painting and detailing must not advance the gameplay seed.
assert.deepEqual(world.crystals.slice(0, 3).map(({ x, z }) => [x, z]), [
  [256.82474091696463, 191.61081493704935],
  [-158.72578696493918, 486.3726163252798],
  [135.91774848988933, -105.0809016285859],
]);

// One shared surface batch, five silhouettes, separately mineable with
// their ink. All vertices including the sharp caps need real normals.
const glass = baked.children.filter(o => o.material?.name === 'Serath · dichroic glass');
assert.equal(glass.length, 1);
const facets = glass[0].geometry.attributes;
assert.ok(facets.position.array.every(Number.isFinite));
assert.equal(facets.color.count, facets.position.count);
assert.equal(facets.uv.count, facets.position.count);
const n = new THREE.Vector3();
for (let i = 0; i < facets.normal.count; i += 3) {
  assert.ok(n.fromBufferAttribute(facets.normal, i).length() > 0.99, 'no collapsed facets');
}
const profiles = new Map();
for (const site of world.crystals) {
  assert.equal(site.track.length, 2, 'mining hides glass and ink together');
  const part = site.track.find(t => t.attr === facets.position);
  assert.ok(part?.count > 0);
  profiles.set(site.typeIndex, part.count);
}
assert.equal(profiles.size, 5);
assert.equal(new Set(profiles.values()).size, 5, 'all species use different facet layouts');

const { ground } = world;
const { color, position } = ground.geometry.attributes;
assert.equal(color.count, position.count);
assert.ok(color.normalized && color.array instanceof Uint8Array, 'three bytes of tint per vertex');
assert.ok(ground.material.map && ground.material.vertexColors);
const cliffs = [];
world.group.traverse(o => { if (o.material?.name === 'Serath strata') cliffs.push(o); });
assert.equal(cliffs.length, 4, 'one independently culled mesh per quadrant');
assert.equal(new Set(cliffs.map(o => o.material.map)).size, 1);
assert.ok(cliffs[0].material.map && !mats.mesaVertex.map, 'only cliffs receive the print');
for (const fade of [0.5, 0]) {
  world.setSurfaceFade(fade);
  for (const mesh of [ground, ...cliffs]) {
    assert.equal(mesh.material.opacity, 1 - fade);
    assert.equal(mesh.material.depthWrite, !fade);
    assert.equal(mesh.layers.mask, fade ? 2 : 1);
  }
}

// Sample each straight and each bend from above. Catch holes between
// sections, buried paint and pavement floating over the rendered ground.
const roads = baked.children.filter(o => o.material?.name === 'Camp 04 road');
assert.equal(roads.length, 1);
const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
const path = [[6, -46], [40, -95], [95, -180], [150, -268], [155, -275]];
for (let i = 1; i < path.length; i++) {
  const [x, z] = path[i - 1], [x1, z1] = path[i];
  const steps = Math.ceil(Math.hypot(x1 - x, z1 - z) / 5);
  for (let j = 1; j <= steps; j++) {
    ray.ray.origin.set(x + (x1 - x) * j / steps, 5, z + (z1 - z) * j / steps);
    const roadY = ray.intersectObject(roads[0], false)[0]?.point.y;
    const terrainY = ray.intersectObject(ground, false)[0].point.y;
    assert.ok(roadY > terrainY && roadY < terrainY + 0.22, 'road hugs the terrain');
  }
}

const meadow = new Meadow(scene, toon, world.fieldUniforms);
assert.equal(meadow.group.children.length, 2, 'grass and lanterns stay in two batches');
assert.equal(meadow.grass.geometry.attributes.position.count / 3, 15);
const { position: stalk, aPart } = meadow.stalks.geometry.attributes;
assert.equal(stalk.count, aPart.count);
assert.ok(stalk.count / 3 <= 70, 'preserve instanced flower budget');

console.log('Serath terrain, road, orbit fade, flora and seed OK');
