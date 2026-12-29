// Pure-Node regression tests for exterior landmark batching and instancing
// in src/outside.js (quadrant ink merging, vertex-emissive toon baking, and
// InstancedMesh batches for MOTH_ROOST and CHIME_TREE).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const noop = () => {};
const grad = { addColorStop: noop };
const ctx2d = new Proxy(
  {
    createRadialGradient: () => grad,
    createLinearGradient: () => grad,
    measureText: () => ({ width: 10 }),
  },
  { get: (t, k) => (k in t ? t[k] : noop) },
);
globalThis.document = {
  createElement: () => ({ width: 256, height: 256, getContext: () => ctx2d }),
};
globalThis.Path2D = class {
  moveTo() {}
  lineTo() {}
  closePath() {}
};

const THREE = await import('three');
const { Toon, Builder } = await import('../src/builder.js');
const { createMaterials } = await import('../src/materials.js');
const { rng } = await import('../src/util.js');
const { buildOutside } = await import('../src/outside.js');

const toon = new Toon();
const mats = createMaterials(toon);
const scene = new THREE.Scene();
const props = new Builder();
const outside = await buildOutside(scene, { mats, rng: rng(4242), props });

const isVisibleInTree = (obj) => {
  for (let p = obj; p; p = p.parent) if (!p.visible) return false;
  return true;
};

// 1. MOTH_ROOST instancing and speedrun contract.
{
  const { roost } = outside;
  assert.equal(roost.moths.length, 8, 'roost keeps 8 moth groups');
  assert.ok(roost.moths.every((m) => m && m.parent === roost.group), 'every moth group stays parented to roost.group');

  const instanced = [];
  roost.group.traverse((o) => { if (o.isInstancedMesh) instanced.push(o); });
  assert.equal(instanced.length, 2, 'roost uses 2 InstancedMesh batches (bodies and wings)');
  const counts = instanced.map((im) => im.count).sort((a, b) => a - b);
  assert.deepEqual(counts, [8, 16], 'roost instances 8 bodies and 16 wings');
  for (const im of instanced) {
    assert.equal(im.layers.mask, 1, 'roost InstancedMesh stays on layer 0');
    assert.ok(im.boundingSphere && im.boundingSphere.radius >= 2.4, 'roost InstancedMesh has an orbit bounding sphere');
  }

  const before = new THREE.Matrix4();
  const after = new THREE.Matrix4();
  instanced[0].getMatrixAt(0, before);
  roost.pulse();
  roost.update(0.12, 0.8);
  instanced[0].getMatrixAt(0, after);
  assert.ok(after.elements.every(Number.isFinite), 'roost instance matrix stays finite after update');
  assert.ok(!before.equals(after), 'roost update advances moth instance matrices');
  roost.reset();
  assert.ok(roost.moths.every((m) => m.rotation.z === 0), 'roost reset zeroes moth roll');
}

// 2. CHIME_TREE instancing, shared animated materials, and speedrun contract.
{
  const { chimetree } = outside;
  assert.equal(chimetree.chimes.length, 7, 'chimetree keeps 7 chime pivot entries');
  assert.ok(chimetree.chimes.every((cp) => cp.pivot && cp.pivot.parent === chimetree.crown), 'every chime pivot stays parented to chimetree.crown');

  const instanced = [];
  chimetree.crown.traverse((o) => { if (o.isInstancedMesh) instanced.push(o); });
  assert.equal(instanced.length, 3, 'chimetree uses 3 InstancedMesh batches (pins, chimes, beads)');
  for (const im of instanced) {
    assert.equal(im.count, 7, 'each chimetree InstancedMesh has 7 instances');
    assert.equal(im.layers.mask, 1, 'chimetree InstancedMesh stays on layer 0');
    assert.ok(im.boundingSphere && im.boundingSphere.radius >= 2.0, 'chimetree InstancedMesh has a swing bounding sphere');
  }

  const glassMats = new Set(chimetree.chimes.map((cp) => cp.glassMat));
  const beadMats = new Set(chimetree.chimes.map((cp) => cp.beadMat));
  assert.equal(glassMats.size, 1, 'chimes share one glass material');
  assert.equal(beadMats.size, 1, 'chime beads share one bead material');

  // Batched moving layer-1 ink outlines for all 7 swinging quartz chimes.
  const crownDirectInks = chimetree.crown.children.filter((o) => o.isLineSegments);
  assert.equal(crownDirectInks.length, 1, 'chimetree.crown carries 1 batched moving chime ink LineSegments');
  const chimeInks = crownDirectInks[0];
  assert.equal(chimeInks.layers.mask, 2, 'batched chime ink stays on layer 1');
  assert.ok(chimeInks.material?.isLineBasicMaterial, 'batched chime ink uses LineBasicMaterial');
  assert.equal(chimeInks.material.color.getHex(), 0x1c1410, 'batched chime ink preserves #1c1410 color');
  assert.ok(
    chimeInks.geometry.boundingSphere && chimeInks.geometry.boundingSphere.radius >= 2.0,
    'batched chime ink geometry has a swing bounding sphere',
  );

  // Build exact pre-batching per-chime EdgesGeometry(chimeGeo, 24) references
  // and verify vertex-for-vertex transform parity at rest, mid-swing, and reset.
  const refChimeEdges = chimetree.chimes.map((cp) => {
    const refGeo = new THREE.CylinderGeometry(0.085, 0.155, cp.drop, 10);
    refGeo.translate(0, -0.10 - cp.drop / 2, 0);
    const edges = new THREE.EdgesGeometry(refGeo, 24);
    const arr = new Float32Array(edges.attributes.position.array);
    refGeo.dispose();
    edges.dispose();
    return arr;
  });
  const totalRefVerts = refChimeEdges.reduce((sum, arr) => sum + arr.length / 3, 0);
  const inkPosAttr = chimeInks.geometry.attributes.position;
  assert.equal(inkPosAttr.count, totalRefVerts, 'batched chime ink matches total vertex count of all 7 EdgesGeometry(chimeGeo, 24) outlines');

  const tmpVert = new THREE.Vector3();
  const assertChimeInkParity = (phase) => {
    const actual = inkPosAttr.array;
    let offset = 0;
    let maxErr = 0;
    for (let i = 0; i < chimetree.chimes.length; i++) {
      const cp = chimetree.chimes[i];
      cp.pivot.updateMatrix();
      const ref = refChimeEdges[i];
      for (let k = 0; k < ref.length; k += 3) {
        tmpVert.set(ref[k], ref[k + 1], ref[k + 2]).applyMatrix4(cp.pivot.matrix);
        const ex = Math.abs(actual[offset + k] - tmpVert.x);
        const ey = Math.abs(actual[offset + k + 1] - tmpVert.y);
        const ez = Math.abs(actual[offset + k + 2] - tmpVert.z);
        maxErr = Math.max(maxErr, ex, ey, ez);
      }
      offset += ref.length;
    }
    assert.ok(maxErr < 1e-5, `chime ink geometry/transform parity (${phase}): maxErr=${maxErr}`);
  };
  assertChimeInkParity('rest');
  const restInkSnapshot = new Float32Array(inkPosAttr.array);

  const restGlassR = chimetree.chimes[0].glassMat.emissive.r;
  const before = new THREE.Matrix4();
  const after = new THREE.Matrix4();
  instanced[1].getMatrixAt(0, before);
  chimetree.pulse();
  chimetree.update(0.15, 0.9, 0.5);
  instanced[1].getMatrixAt(0, after);
  assert.ok(after.elements.every(Number.isFinite), 'chimetree instance matrix stays finite after update');
  assert.ok(!before.equals(after), 'chimetree update advances chime instance matrices');
  const maxSway = chimetree.chimes.reduce((m, cp) => Math.max(m, Math.abs(cp.pivot.rotation.z)), 0);
  assert.ok(maxSway > 0.05, 'chimetree pulse widens pivot sway');
  let maxInkMove = 0;
  for (let k = 0; k < restInkSnapshot.length; k++) {
    maxInkMove = Math.max(maxInkMove, Math.abs(inkPosAttr.array[k] - restInkSnapshot[k]));
  }
  assert.ok(maxInkMove > 0.05, 'batched chime ink vertices move with swinging chimes');
  assertChimeInkParity('swinging');
  assert.ok(chimetree.chimes[0].glassMat.emissive.r > restGlassR, 'shared chime glass emissive brightens on flare');

  chimetree.reset();
  assert.ok(chimetree.chimes.every((cp) => cp.pivot.rotation.z === 0 && cp.pivot.rotation.x === 0), 'chimetree reset zeroes pivot rotations');
  assert.ok(Math.abs(chimetree.chimes[0].glassMat.emissive.r - restGlassR) < 1e-6, 'chimetree reset restores glass emissive');
  assertChimeInkParity('reset');
}

// 3. Vertex-emissive toon quadrant batches preserve shader + bloom glow mask.
{
  const emissiveBatches = [];
  outside.group.traverse((o) => {
    if (o.isMesh && !o.isInstancedMesh && o.geometry?.attributes?.aEmissive) emissiveBatches.push(o);
  });
  assert.ok(emissiveBatches.length >= 1, 'outside.group contains vertex-emissive toon quadrant batches');
  for (const batch of emissiveBatches) {
    assert.equal(batch.geometry.attributes.color?.itemSize, 3, 'baked emissive batch has vec3 vertex color');
    assert.equal(batch.geometry.attributes.aEmissive?.itemSize, 3, 'baked emissive batch has vec3 aEmissive');
    assert.ok(batch.material.customProgramCacheKey().endsWith('-vertex-emissive'), 'baked emissive material uses unique program cache key');
    const mockShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.toon.vertexShader,
      fragmentShader: THREE.ShaderLib.toon.fragmentShader,
    };
    batch.material.onBeforeCompile(mockShader);
    assert.ok(mockShader.vertexShader.includes('attribute vec3 aEmissive;'), 'vertex shader declares aEmissive');
    assert.ok(mockShader.fragmentShader.includes('totalEmissiveRadiance += vEmissive;'), 'fragment shader adds vEmissive to totalEmissiveRadiance');
    assert.ok(mockShader.fragmentShader.includes('gl_FragColor.a = clamp(dot(totalEmissiveRadiance, vec3(0.5)), 0.0, 1.0);'), 'fragment shader preserves bloom glow mask');
  }
}

// 4. Regression budgets for outside.group drawables.
{
  let visibleDrawables = 0;
  let lineSegments = 0;
  let instancedMeshes = 0;
  outside.group.traverse((o) => {
    if (o.isInstancedMesh) {
      instancedMeshes++;
      if (isVisibleInTree(o)) visibleDrawables++;
    } else if (o.isLineSegments) {
      lineSegments++;
      if (isVisibleInTree(o)) visibleDrawables++;
    } else if (o.isMesh || o.isSprite || o.isPoints) {
      if (isVisibleInTree(o)) visibleDrawables++;
    }
  });
  assert.ok(instancedMeshes >= 5, `expected >= 5 InstancedMesh batches, got ${instancedMeshes}`);
  assert.ok(lineSegments <= 26, `expected <= 26 LineSegments (down from 51), got ${lineSegments}`);
  assert.ok(visibleDrawables <= 225, `expected <= 225 visible drawables (down from 290), got ${visibleDrawables}`);
}

console.log('outsideBatching OK');
