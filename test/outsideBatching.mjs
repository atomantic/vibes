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

// 4. Instanced emissive toon batches preserve shader, bloom mask, layer 0, and bounding spheres.
{
  const instEmissive = [];
  outside.group.traverse((o) => {
    if (o.isInstancedMesh && o.geometry?.attributes?.aInstanceEmissive) instEmissive.push(o);
  });
  assert.ok(instEmissive.length >= 7, `expected >= 7 instanced emissive batches, got ${instEmissive.length}`);
  const checkedMats = new Set();
  for (const im of instEmissive) {
    assert.equal(im.layers.mask, 1, 'instanced emissive mesh stays on layer 0');
    assert.ok(im.boundingSphere && im.boundingSphere.radius > 0, 'instanced emissive mesh has an explicit bounding sphere');
    const attr = im.geometry.attributes.aInstanceEmissive;
    assert.equal(attr.itemSize, 3, 'aInstanceEmissive is vec3');
    assert.equal(attr.count, im.count, 'aInstanceEmissive count matches instance count');
    if (checkedMats.has(im.material)) continue;
    checkedMats.add(im.material);
    assert.ok(
      im.material.customProgramCacheKey().endsWith('-instanced-emissive'),
      'instanced emissive material uses unique program cache key',
    );
    const mockShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.toon.vertexShader,
      fragmentShader: THREE.ShaderLib.toon.fragmentShader,
    };
    im.material.onBeforeCompile(mockShader);
    assert.ok(mockShader.vertexShader.includes('attribute vec3 aInstanceEmissive;'), 'vertex shader declares aInstanceEmissive');
    assert.ok(mockShader.fragmentShader.includes('totalEmissiveRadiance += vInstanceEmissive;'), 'fragment shader adds vInstanceEmissive to totalEmissiveRadiance');
    assert.ok(mockShader.fragmentShader.includes('gl_FragColor.a = clamp(dot(totalEmissiveRadiance, vec3(0.5)), 0.0, 1.0);'), 'fragment shader preserves bloom glow mask');
  }
}

// 5. Per-instance emissive phase/sweep updates and resets across batched landmarks.
{
  const findInstEmissive = (root) => {
    let found = null;
    root.traverse((o) => {
      if (!found && o.isInstancedMesh && o.geometry?.attributes?.aInstanceEmissive) found = o;
    });
    return found;
  };
  const readEmissiveRs = (attr) => Array.from({ length: attr.count }, (_, i) => attr.getX(i));
  const hasDistinctValues = (arr) => Math.max(...arr) - Math.min(...arr) > 1e-4;

  // glowcap: 8 caps with independent emissive phases
  {
    const { glowcap } = outside;
    const im = findInstEmissive(glowcap.group);
    assert.ok(im && im.count === 8, 'glowcap batches 8 caps into one InstancedMesh');
    const attr = im.geometry.attributes.aInstanceEmissive;
    const restRs = readEmissiveRs(attr);
    glowcap.update(0.25, 0.85);
    const activeRs = readEmissiveRs(attr);
    assert.ok(hasDistinctValues(activeRs), 'glowcap caps keep independent per-part emissive phases');
    glowcap.reset();
    const afterResetRs = readEmissiveRs(attr);
    assert.ok(afterResetRs.every((v, i) => Math.abs(v - restRs[i]) < 1e-5), 'glowcap reset restores cap emissives');
  }

  // starwell: 7 prisms with independent phases + 26 batched stars
  {
    const { starwell } = outside;
    const im = findInstEmissive(starwell.group);
    assert.ok(im && im.count === 7, 'starwell batches 7 prisms into one InstancedMesh');
    const attr = im.geometry.attributes.aInstanceEmissive;
    const restRs = readEmissiveRs(attr);
    starwell.update(0.25, 0.9);
    assert.ok(hasDistinctValues(readEmissiveRs(attr)), 'starwell prisms keep independent per-part emissive phases');
    starwell.reset();
    assert.ok(readEmissiveRs(attr).every((v, i) => Math.abs(v - restRs[i]) < 1e-5), 'starwell reset restores prism emissives');
  }

  // sunstalk: 7 petals with independent phases and hinge animation
  {
    const { sunstalk } = outside;
    const im = findInstEmissive(sunstalk.bloom);
    assert.ok(im && im.count === 7, 'sunstalk batches 7 petals into one InstancedMesh');
    const attr = im.geometry.attributes.aInstanceEmissive;
    const restRs = readEmissiveRs(attr);
    const matBefore = new THREE.Matrix4();
    const matAfter = new THREE.Matrix4();
    im.getMatrixAt(0, matBefore);
    sunstalk.update(0.25, 0.9);
    im.getMatrixAt(0, matAfter);
    assert.ok(hasDistinctValues(readEmissiveRs(attr)), 'sunstalk petals keep independent per-part emissive phases');
    assert.ok(!matBefore.equals(matAfter), 'sunstalk update animates petal instance matrices');
    sunstalk.reset();
    assert.ok(readEmissiveRs(attr).every((v, i) => Math.abs(v - restRs[i]) < 1e-5), 'sunstalk reset restores petal emissives');
  }

  // sagetree: 7 canopy blobs with independent phases
  {
    const { sagetree } = outside;
    const im = findInstEmissive(sagetree.canopy);
    assert.ok(im && im.count === 7, 'sagetree batches 7 canopy blobs into one InstancedMesh');
    const attr = im.geometry.attributes.aInstanceEmissive;
    const restRs = readEmissiveRs(attr);
    sagetree.update(0.25, 0.9);
    assert.ok(hasDistinctValues(readEmissiveRs(attr)), 'sagetree canopy blobs keep independent per-part emissive phases');
    sagetree.reset();
    assert.ok(readEmissiveRs(attr).every((v, i) => Math.abs(v - restRs[i]) < 1e-5), 'sagetree reset restores blob emissives');
  }

  // ribcage: 7 ribs with progressive sweep
  {
    const { ribcage } = outside;
    const im = findInstEmissive(ribcage.group);
    assert.ok(im && im.count === 7, 'ribcage batches 7 ribs into one InstancedMesh');
    const attr = im.geometry.attributes.aInstanceEmissive;
    ribcage.pulse();
    ribcage.update(0.05, 0.4);
    assert.ok(ribcage.ribs[0].mat.emissive.r > 0.5, 'ribcage sweep lights first rib');
    assert.ok(ribcage.ribs[6].mat.emissive.r < 0.4, 'ribcage sweep keeps last rib dim early in sweep');
    assert.ok(Math.abs(attr.getX(0) - ribcage.ribs[0].mat.emissive.r) < 1e-5, 'ribcage aInstanceEmissive matches rib proxy emissive');
    ribcage.reset();
    assert.ok(ribcage.ribs.every((r) => r.mat.emissive.r <= 0.2), 'ribcage reset restores all ribs to dim rest');
  }
}

// 6. Batched layer-1 additive billboards and mote burst lifecycle parity.
{
  const billboards = [];
  const billboardMats = new Set();
  outside.group.traverse((o) => {
    if (o.userData?.isBillboardBatch) {
      billboards.push(o);
      billboardMats.add(o.material);
    }
  });
  assert.ok(billboards.length >= 9, `expected >= 9 billboard batches (halos, bursts, stars), got ${billboards.length}`);
  assert.equal(billboardMats.size, 1, 'all billboard batches share one additive ShaderMaterial');
  for (const b of billboards) {
    assert.equal(b.layers.mask, 2, 'batched billboard stays on layer 1');
    assert.equal(b.material.blending, THREE.AdditiveBlending, 'batched billboard uses AdditiveBlending');
    assert.equal(b.material.depthWrite, false, 'batched billboard disables depthWrite');
    assert.equal(b.material.transparent, true, 'batched billboard is transparent');
  }

  const { hearth } = outside;
  const burstBatch = hearth.group.children.find((o) => o.userData?.isBillboardBatch);
  assert.ok(burstBatch, 'hearth carries a batched billboard burst drawable');
  assert.equal(burstBatch.visible, false, 'mote burst batch starts hidden at rest');

  hearth.pulse();
  assert.equal(burstBatch.visible, true, 'mote burst batch becomes visible on pulse');
  const startY = burstBatch.geometry.attributes.aOffset.getY(0);
  const startScale = burstBatch.geometry.attributes.aScale.getX(0);
  const startRot = burstBatch.geometry.attributes.aRotation.getX(0);

  hearth.update(0.18, 0.5);
  const midY = burstBatch.geometry.attributes.aOffset.getY(0);
  const midScale = burstBatch.geometry.attributes.aScale.getX(0);
  const midRot = burstBatch.geometry.attributes.aRotation.getX(0);
  assert.ok(midY > startY, 'batched mote burst rises along trajectory');
  assert.ok(midScale > startScale, 'batched mote burst grows over lifetime');
  assert.notEqual(midRot, startRot, 'batched mote burst applies 2D spin rotation');

  for (let i = 0; i < 60; i++) hearth.update(0.1, 0.5 + i * 0.1);
  assert.equal(burstBatch.visible, false, 'mote burst batch hides after settling');
  assert.ok(hearth.motes.every((m) => !m.visible), 'all mote proxies hide after settling');

  hearth.pulse();
  assert.equal(burstBatch.visible, true, 'mote burst batch re-activates on second pulse');
  hearth.reset();
  assert.equal(burstBatch.visible, false, 'mote burst batch hides immediately on reset');
  assert.ok(
    Array.from(burstBatch.geometry.attributes.aOpacity.array).every((v) => v === 0),
    'mote burst reset zeroes all billboard opacities',
  );
}

// 7. Regression budgets for outside.group drawables, instancing, sprites, and materials.
{
  let visibleDrawables = 0;
  let lineSegments = 0;
  let instancedMeshes = 0;
  let sprites = 0;
  let landmarkVisibleMeshes = 0;
  const uniqueMaterials = new Set();
  outside.group.traverse((o) => {
    if (o.material) {
      if (Array.isArray(o.material)) o.material.forEach((m) => uniqueMaterials.add(m));
      else uniqueMaterials.add(o.material);
    }
    if (o.isInstancedMesh) {
      instancedMeshes++;
      if (isVisibleInTree(o)) visibleDrawables++;
    } else if (o.isLineSegments) {
      lineSegments++;
      if (isVisibleInTree(o)) visibleDrawables++;
    } else if (o.isSprite) {
      sprites++;
      if (isVisibleInTree(o)) visibleDrawables++;
    } else if (o.isMesh || o.isPoints) {
      if (isVisibleInTree(o)) visibleDrawables++;
    }
  });
  for (const l of outside.landmarks) {
    l.obj.group?.traverse?.((o) => {
      if (o.isMesh && !o.isInstancedMesh && isVisibleInTree(o)) landmarkVisibleMeshes++;
    });
  }
  assert.equal(sprites, 0, `expected 0 THREE.Sprite objects (down from 121), got ${sprites}`);
  assert.ok(instancedMeshes >= 13, `expected >= 13 InstancedMesh batches (up from 5), got ${instancedMeshes}`);
  assert.ok(landmarkVisibleMeshes < 130, `expected < 130 visible landmark meshes (down from 153), got ${landmarkVisibleMeshes}`);
  assert.ok(lineSegments <= 26, `expected <= 26 LineSegments (down from 51), got ${lineSegments}`);
  assert.ok(visibleDrawables <= 165, `expected <= 165 visible drawables (down from 225 ceiling), got ${visibleDrawables}`);
  assert.ok(uniqueMaterials.size < 140, `expected < 140 unique materials (down from 303), got ${uniqueMaterials.size}`);
}

console.log('outsideBatching OK');
