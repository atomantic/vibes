// Wildlife silhouettes and song responses. No browser or GPU required.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { Toon } = await import('../src/builder.js');
const { Fauna } = await import('../src/fauna.js');

function wildlife() {
  return new Fauna(new THREE.Scene(), {
    toon: new Toon(), ground: () => 0, field: { density: () => 1 }, mesas: [],
  });
}
const fauna = wildlife();
const { herd, flock, warren, detail } = fauna;
const ctx = {
  visible: true, viewer: new THREE.Vector3(warren.home.x, 0, warren.home.y),
  speed: 0, outdoors: true, facing: 0, night: 0, collide: false,
};

// From either flank the first front-facing triangle must be on the near
// side. A reversed loft used to expose the far eye, both legs and the sail.
const material = new THREE.MeshBasicMaterial();
function checkHide(species, part, x, y) {
  const pair = detail.find((d) => d.species === species).parts.find((p) => p.mesh === species[part]);
  for (const lod of ['low', 'high']) {
    const mesh = new THREE.Mesh(pair[lod], material);
    for (const side of [1, -1]) {
      const ray = new THREE.Raycaster(new THREE.Vector3(x, y, side * 5), new THREE.Vector3(0, 0, -side));
      const [hit] = ray.intersectObject(mesh);
      assert.ok(hit && hit.point.z * side > 0, `${lod} ${part} must occlude its far side`);
    }
  }
}
checkHide(herd, 'body', 0.15, -0.55);
checkHide(herd, 'body', 0.1, 3.1);
checkHide(herd, 'head', 1.56, 0.01);
checkHide(herd, 'jaw', 1.16, -0.27);
checkHide(warren, 'body', -0.1, 0.01);
checkHide(flock, 'body', 0.55, 0.18);

// A rigid outline pass would leave a second pair of wings in the sky.
assert.equal(flock.body.layers.isEnabled(0), false);
assert.ok(flock.body.layers.isEnabled(1));
const shader = (mat) => {
  const s = {
    uniforms: {},
    vertexShader: '#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>',
    fragmentShader: '#include <common>\n#include <map_fragment>\n#include <emissivemap_fragment>',
  };
  mat.onBeforeCompile(s);
  return s;
};
const colour = shader(flock.skin), shadow = shader(flock.body.customDepthMaterial);
assert.equal(colour.uniforms.uRayTime, flock.timeUniform);
assert.equal(shadow.uniforms.uRayTime, flock.timeUniform);
assert.equal(colour.uniforms.uReply, flock.reply);
assert.equal(shader(warren.head.material).uniforms.uWarrenTime, warren.faceTime);
assert.equal(shadow.vertexShader.split('float rSpan')[1], colour.vertexShader.split('float rSpan')[1]);

// Hold the former instanced draw and triangle budgets across both passes.
for (const [lod, limit] of [['high', 227020], ['low', 41176]]) {
  let draws = 0, triangles = 0;
  for (const species of detail) {
    for (const part of species.parts) {
      const geometry = part[lod], mesh = part.mesh;
      const passes = mesh.layers.isEnabled(0) ? 2 : 1;
      draws += passes;
      triangles += passes * mesh.count * (geometry.index ?? geometry.attributes.position).count / 3;
      for (const attr of Object.values(geometry.attributes)) {
        assert.ok(attr.array.every(Number.isFinite), 'both LODs have finite surface data');
      }
      if (mesh === flock.body) assert.equal(geometry.attributes.aRayInk.count, geometry.attributes.position.count);
      if (mesh === warren.head) assert.equal(geometry.attributes.aMask.count, geometry.attributes.position.count);
    }
  }
  assert.ok(draws <= 36 && triangles <= limit, `${lod} uses ${draws} draws and ${triangles} triangles`);
}

// Recording makes the animals reply, without altering the flight path,
// consuming a different random number, or teleporting a hopping Glimmer.
const quiet = wildlife();
fauna.answer('glimmer');
fauna.answer('skyray');
for (let i = 0; i < 60; i++) {
  for (const f of [fauna, quiet]) f.update(1 / 60, i / 60, ctx);
  if (i === 42) {
    const ear = new THREE.Color();
    warren.earLights.getColorAt(0, ear);
    assert.ok(ear.b > ear.r, 'the first Glimmer responds with teal light');
    warren.earLights.getColorAt(warren.earLights.count - 1, ear);
    assert.ok(ear.r > ear.b, 'the last is still waiting its turn');
    assert.notDeepEqual(warren.earL.instanceMatrix.array, quiet.warren.earL.instanceMatrix.array);
    assert.ok(flock.reply.value > 0);
  }
}
for (const key of ['flock', 'warren']) {
  assert.deepEqual(fauna[key].members.map((m) => m.pos), quiet[key].members.map((m) => m.pos));
}
const remaining = warren.reply;
fauna.update(0, 100, ctx);
assert.equal(warren.reply, remaining, 'the response pauses with the game');
for (let i = 60; i < 180; i++) fauna.update(1 / 60, i / 60, ctx);
assert.equal(flock.reply.value, 0);
assert.equal(warren.reply, 0);
fauna.answer('glimmer');
fauna.answer('skyray');
fauna.reset();
assert.equal(flock.reply.value, 0);
assert.equal(warren.reply, 0);
console.log('Wildlife surfaces, animation, draw budgets and song responses passed.');
