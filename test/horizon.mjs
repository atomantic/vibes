// Exercise the actual celestial layout and its day/flight transitions in Node.
// Canvas paths are rasterized by Chrome during the full expedition test.
import assert from 'node:assert/strict';
import { rng } from '../src/util.js';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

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

// Deferred horizon texture builders: zero synchronous heavy work, budgeted slicing,
// exact draw/pixel/RNG parity against synchronous builders, placeholder disposal, and idempotent flush.
{
  const { buildClouds, buildVarrel } = await import('../src/horizon.js');

  function makeRecorderEnv() {
    const ops = [];
    let canvasCount = 0;
    const prevDocument = globalThis.document;
    const prevPath2D = globalThis.Path2D;

    class RecordingPath2D {
      constructor() { this.ops = []; }
      moveTo(x, y) { this.ops.push(['M', x, y]); }
      lineTo(x, y) { this.ops.push(['L', x, y]); }
      quadraticCurveTo(cpx, cpy, x, y) { this.ops.push(['Q', cpx, cpy, x, y]); }
    }

    globalThis.Path2D = RecordingPath2D;
    globalThis.document = {
      createElement(tag) {
        if (tag === 'canvas') canvasCount++;
        const canvas = {
          width: 0,
          height: 0,
          getContext(kind) {
            ops.push(['ctx', kind, canvas.width, canvas.height]);
            let fillStyle = null;
            let globalAlpha = 1;
            return {
              get fillStyle() { return fillStyle; },
              set fillStyle(v) {
                fillStyle = v;
                ops.push(['fillStyle', v && typeof v === 'object'
                  ? { x0: v.x0, y0: v.y0, x1: v.x1, y1: v.y1, stops: v.stops }
                  : v]);
              },
              get globalAlpha() { return globalAlpha; },
              set globalAlpha(v) { globalAlpha = v; ops.push(['globalAlpha', v]); },
              createLinearGradient(x0, y0, x1, y1) {
                const stops = [];
                const g = { x0, y0, x1, y1, stops, addColorStop(o, c) { stops.push([o, c]); } };
                return g;
              },
              fill(path) { ops.push(['fill', path.ops]); },
              save() { ops.push(['save']); },
              restore() { ops.push(['restore']); },
              translate(x, y) { ops.push(['translate', x, y]); },
            };
          },
        };
        return canvas;
      },
    };

    return {
      ops,
      get canvasCount() { return canvasCount; },
      restore() {
        globalThis.document = prevDocument;
        globalThis.Path2D = prevPath2D;
      },
    };
  }

  // 1. paintRidges({ deferred: true })
  {
    const syncEnv = makeRecorderEnv();
    let syncTex;
    try {
      syncTex = paintRidges();
    } finally {
      syncEnv.restore();
    }

    const defEnv = makeRecorderEnv();
    try {
      const uniform = { value: null };
      let readyCalls = 0;
      const res = paintRidges({
        deferred: true,
        onReady(tex) {
          readyCalls++;
          uniform.value = tex;
        },
      });
      uniform.value = res.texture;

      assert.equal(defEnv.canvasCount, 0, 'deferred paintRidges skips synchronous canvas creation');
      assert.equal(defEnv.ops.length, 0, 'deferred paintRidges skips synchronous drawing');
      assert.equal(res.texture.image.width, 1);
      assert.equal(res.texture.image.height, 1);
      assert.deepEqual([...res.texture.image.data], [0, 0, 0, 0]);
      assert.equal(res.texture.wrapS, THREE.RepeatWrapping);
      assert.equal(res.texture.colorSpace, THREE.SRGBColorSpace);
      assert.equal(res.bake.done, false);

      let disposeCount = 0;
      const origDispose = res.texture.dispose.bind(res.texture);
      res.texture.dispose = () => { disposeCount++; origDispose(); };

      // 3 ridge layers with budgetMs: 0 -> 3 slices
      assert.equal(res.bake.step({ budgetMs: 0 }), false, 'ridges slice 1 yields after layer 0');
      assert.equal(res.bake.done, false);
      assert.equal(res.bake.step({ budgetMs: 0 }), false, 'ridges slice 2 yields after layer 1');
      assert.equal(res.bake.done, false);
      assert.equal(res.bake.step({ budgetMs: 0 }), true, 'ridges slice 3 finishes layer 2');
      assert.equal(res.bake.done, true);
      assert.equal(readyCalls, 1, 'onReady called once on completion');
      assert.equal(disposeCount, 1, 'placeholder disposed once');
      assert.notEqual(uniform.value, res.texture, 'uniform swapped to baked texture');
      assert.equal(uniform.value, res.bake.texture);
      assert.equal(uniform.value.wrapS, syncTex.wrapS);
      assert.equal(uniform.value.colorSpace, syncTex.colorSpace);
      assert.deepEqual(defEnv.ops, syncEnv.ops, 'deferred paintRidges matches synchronous draw ops');

      // Idempotent flush & post-completion step
      assert.equal(res.bake.flush(), uniform.value);
      assert.equal(res.bake.step({ budgetMs: 0 }), true);
      assert.equal(readyCalls, 1);
      assert.equal(disposeCount, 1);
    } finally {
      defEnv.restore();
    }
  }

  // 2. buildClouds(r, { deferred: true })
  {
    const syncRng = rng(8080);
    const syncEnv = makeRecorderEnv();
    try {
      buildClouds(syncRng);
    } finally {
      syncEnv.restore();
    }
    const syncAfter = [syncRng.range(0, 100), syncRng.range(0, 100), syncRng.range(0, 100)];

    const defRng = rng(8080);
    const defEnv = makeRecorderEnv();
    try {
      const { mesh, bake } = buildClouds(defRng, { deferred: true });
      const defAfter = [defRng.range(0, 100), defRng.range(0, 100), defRng.range(0, 100)];
      assert.deepEqual(defAfter, syncAfter, 'deferred buildClouds consumes caller rng identically');
      assert.equal(defEnv.canvasCount, 0, 'deferred buildClouds skips synchronous canvas creation');
      assert.equal(defEnv.ops.length, 0, 'deferred buildClouds skips synchronous drawing');

      const placeholder = mesh.material.map;
      assert.equal(placeholder.image.width, 1);
      assert.equal(placeholder.image.height, 1);
      assert.deepEqual([...placeholder.image.data], [0, 0, 0, 0]);
      assert.equal(placeholder.wrapS, THREE.RepeatWrapping);
      assert.equal(placeholder.colorSpace, THREE.SRGBColorSpace);

      let disposeCount = 0;
      const origDispose = placeholder.dispose.bind(placeholder);
      placeholder.dispose = () => { disposeCount++; origDispose(); };
      const versionBefore = mesh.material.version;

      let slices = 0;
      while (!bake.step({ budgetMs: 0 })) slices++;
      slices++;
      assert.equal(slices, 16, 'deferred buildClouds chunks across 16 banks at budgetMs: 0');
      assert.equal(bake.done, true);
      assert.notEqual(mesh.material.map, placeholder, 'cloud material.map swapped to baked texture');
      assert.equal(mesh.material.map, bake.texture);
      assert.ok(mesh.material.version > versionBefore, 'cloud material marked needsUpdate');
      assert.equal(disposeCount, 1, 'cloud placeholder disposed once');
      assert.deepEqual(defEnv.ops, syncEnv.ops, 'deferred buildClouds matches synchronous draw ops');

      // Idempotent flush
      const baked = mesh.material.map;
      assert.equal(bake.flush(), baked);
      assert.equal(disposeCount, 1);
    } finally {
      defEnv.restore();
    }
  }

  // 3. buildVarrel({ deferred: true })
  {
    const syncVarrel = buildVarrel();
    const syncBytes = syncVarrel.uniforms.uWind.value.image.data;

    const defVarrel = buildVarrel({ deferred: true });
    const placeholder = defVarrel.uniforms.uWind.value;
    assert.equal(placeholder.image.width, 1);
    assert.equal(placeholder.image.height, 1);
    assert.equal(placeholder.format, THREE.RedFormat);
    assert.deepEqual([...placeholder.image.data], [128]);
    assert.equal(defVarrel.bake.done, false);

    let disposeCount = 0;
    const origDispose = placeholder.dispose.bind(placeholder);
    placeholder.dispose = () => { disposeCount++; origDispose(); };

    // Partial budgeted stepping with deterministic fake clock (1 ms per call, 8 ms budget)
    let fakeTime = 0;
    const fakeNow = () => (fakeTime += 1);
    let partialSlices = 0;
    for (let i = 0; i < 4; i++) {
      const finished = defVarrel.bake.step({ budgetMs: 8, now: fakeNow });
      assert.equal(finished, false, 'varrel windBands yields before completing all 512 rows');
      partialSlices++;
    }
    assert.equal(partialSlices, 4);
    assert.equal(defVarrel.uniforms.uWind.value, placeholder, 'placeholder stays bound until bake completes');
    assert.equal(disposeCount, 0);

    // Flush finishes remaining rows synchronously and swaps uniform
    const baked = defVarrel.bake.flush();
    assert.equal(defVarrel.bake.done, true);
    assert.equal(defVarrel.uniforms.uWind.value, baked);
    assert.equal(baked.image.width, 256);
    assert.equal(baked.image.height, 512);
    assert.equal(baked.format, THREE.RedFormat);
    assert.equal(baked.minFilter, THREE.LinearMipmapLinearFilter);
    assert.equal(baked.magFilter, THREE.LinearFilter);
    assert.equal(baked.generateMipmaps, true);
    assert.equal(disposeCount, 1, 'varrel placeholder disposed once');
    assert.deepEqual(baked.image.data, syncBytes, 'deferred windBands matches synchronous bytes exactly');

    // Idempotent flush
    assert.equal(defVarrel.bake.flush(), baked);
    assert.equal(disposeCount, 1);
  }

  // 4. buildCosmicSky exposes deferred horizonStages and flush swaps both textures
  {
    assert.equal(Array.isArray(sky.horizonStages), true, 'buildCosmicSky exposes horizonStages');
    assert.equal(sky.horizonStages.length, 2, 'buildCosmicSky exposes clouds and varrel bake stages');
    assert.equal(sky.horizonStages[0].done, false);
    assert.equal(sky.horizonStages[1].done, false);
    for (const stage of sky.horizonStages) stage.flush();
    assert.equal(sky.horizonStages[0].done, true);
    assert.equal(sky.horizonStages[1].done, true);
    assert.equal(clouds.material.map, sky.horizonStages[0].texture);
    assert.equal(sky.giant.mesh.material.uniforms.uWind.value, sky.horizonStages[1].texture);
  }
}
console.log('horizon: angular clearance, moon orbit, atmospheric transition and deferred baking passed');
