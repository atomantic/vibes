// Pure-Node GPU lifecycle, instanced draw-call, ghost preview, animation,
// and compaction regression tests for src/baseBuild.js and src/buildMode.js.
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { BaseBuilder, buildTechMesh, getTechTemplate, TECH_RECIPES } = await import('../src/baseBuild.js');
const { BuildMode, BUILD_ORDER } = await import('../src/buildMode.js');

const store = mockLocalStorage();
const storageListeners = [];
globalThis.window = {
  addEventListener: (type, listener) => { if (type === 'storage') storageListeners.push(listener); },
  removeEventListener: (type, listener) => {
    if (type !== 'storage') return;
    const idx = storageListeners.indexOf(listener);
    if (idx !== -1) storageListeners.splice(idx, 1);
  },
  dispatchStorage: (key) => [...storageListeners].forEach((listener) => listener({ key })),
};

// Spy on BufferGeometry and Material allocation + disposal.
const createdGeos = new Set();
const disposedGeos = new Set();
const createdMats = new Set();
const disposedMats = new Set();
const disposedInstanced = new Set();

const origSetAttr = THREE.BufferGeometry.prototype.setAttribute;
THREE.BufferGeometry.prototype.setAttribute = function (...args) {
  createdGeos.add(this);
  return origSetAttr.apply(this, args);
};
const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
THREE.BufferGeometry.prototype.dispose = function (...args) {
  disposedGeos.add(this);
  return origGeoDispose.apply(this, args);
};

const origSetVals = THREE.Material.prototype.setValues;
THREE.Material.prototype.setValues = function (...args) {
  createdMats.add(this);
  return origSetVals.apply(this, args);
};
const origMatDispose = THREE.Material.prototype.dispose;
THREE.Material.prototype.dispose = function (...args) {
  disposedMats.add(this);
  return origMatDispose.apply(this, args);
};

const origInstDispose = THREE.InstancedMesh.prototype.dispose;
THREE.InstancedMesh.prototype.dispose = function (...args) {
  disposedInstanced.add(this);
  return origInstDispose.apply(this, args);
};

function countDrawCallsWithNormals(root) {
  let draws = 0;
  let layer0 = 0;
  let layer1 = 0;
  root.traverse((o) => {
    if (!o.visible || !o.isMesh) return;
    if (o.isInstancedMesh && o.count === 0) return;
    const onL0 = (o.layers.mask & 1) !== 0;
    const onL1 = (o.layers.mask & 2) !== 0;
    if (onL0) { layer0++; draws += 2; } // main pass + ToonPost.drawNormals()
    if (onL1) { layer1++; draws += 1; }
  });
  return { draws, layer0, layer1 };
}

// External shared world materials (owned by main.js; must NEVER be disposed by BaseBuilder).
const externalMats = {
  hullDark: new THREE.MeshBasicMaterial({ color: 0x262038 }),
  hull: new THREE.MeshBasicMaterial({ color: 0xded6ec }),
  rust: new THREE.MeshBasicMaterial({ color: 0xc25d52 }),
  canopy: new THREE.MeshBasicMaterial({ color: 0x56c8dc, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }),
};
const externalMatSet = new Set(Object.values(externalMats));
createdGeos.clear();
disposedGeos.clear();
createdMats.clear();
disposedMats.clear();
disposedInstanced.clear();

const ALL_KINDS = Object.keys(TECH_RECIPES);
assert.equal(ALL_KINDS.length, 16, '16 structure kinds defined');

// 1. Template bucket counts across all 16 kinds: 64 total (36 layer-0, 28 layer-1)
{
  const scene = new THREE.Scene();
  const base = new BaseBuilder(scene, { mats: externalMats, persist: true, ground: () => 0 });
  const bm = new BuildMode(scene, base, { ground: () => 0 });
  assert.equal(storageListeners.length, 1, 'BaseBuilder registers a window storage listener');

  let totalBuckets = 0;
  let l0Buckets = 0;
  let l1Buckets = 0;
  const templateGeos = new Set();
  for (const kind of ALL_KINDS) {
    const tpl = getTechTemplate(kind);
    for (const part of [...tpl.staticParts, ...tpl.animParts]) {
      totalBuckets++;
      if (part.layer === 0) l0Buckets++;
      else if (part.layer === 1) l1Buckets++;
      templateGeos.add(part.geometry);
    }
  }
  assert.equal(totalBuckets, 64, `expected 64 shared geometry buckets across 16 kinds, got ${totalBuckets}`);
  assert.equal(l0Buckets, 36, `expected 36 layer-0 buckets, got ${l0Buckets}`);
  assert.equal(l1Buckets, 28, `expected 28 layer-1 buckets, got ${l1Buckets}`);
  assert.equal(templateGeos.size, 64, 'every template bucket has its own unique merged BufferGeometry');

  // 2. BuildMode._getGhost() across all 12 kinds: 0 overwritten materials, 0 unshared geometries
  const matsBeforeGhosts = createdMats.size;
  const geosBeforeGhosts = createdGeos.size;
  for (const kind of BUILD_ORDER) {
    const ghost = bm._getGhost(kind);
    let meshCount = 0;
    ghost.traverse((o) => {
      if (!o.isMesh) return;
      meshCount++;
      assert.ok(
        o.material === bm.ghostMat || o.material === bm.ghostWireMat,
        `ghost ${kind} mesh uses ghostMat or ghostWireMat directly`,
      );
      assert.equal(o.layers.mask, 2, `ghost ${kind} mesh stays on layer 1`);
      assert.ok(templateGeos.has(o.geometry), `ghost ${kind} mesh shares template geometry`);
    });
    assert.ok(meshCount > 0, `ghost ${kind} has meshes`);
  }
  assert.equal(createdMats.size, matsBeforeGhosts, 'BuildMode._getGhost allocates 0 extra/overwritten materials across all 12 kinds');
  assert.equal(createdGeos.size, geosBeforeGhosts, 'BuildMode._getGhost allocates 0 duplicate geometries across all 12 kinds');

  // 3. Initial warmup of all 12 kinds in BaseBuilder, then verify 0 allocations across all 5 removal paths
  for (let i = 0; i < ALL_KINDS.length; i++) {
    assert.ok(base.deploy(ALL_KINDS[i], new THREE.Vector3(i * 6, 0, 0)));
  }
  const geosAfterWarmup = createdGeos.size;
  const matsAfterWarmup = createdMats.size;

  // Fill to cap (48) and exercise deploy() cap eviction
  for (let i = ALL_KINDS.length; i < base.maxItems; i++) {
    assert.ok(base.deploy(ALL_KINDS[i % ALL_KINDS.length], new THREE.Vector3(i * 6, 0, 10)));
  }
  assert.equal(base.items.length, 48);

  // Draw calls for 48 mixed structures (3 of each of the 16 kinds)
  const mixedDraws = countDrawCallsWithNormals(base.group);
  assert.ok(mixedDraws.draws <= 104, `expected <= 104 draw calls for 48 mixed structures, got ${mixedDraws.draws}`);
  assert.equal(mixedDraws.layer0, 36, 'all 36 layer-0 instanced batches active for 48 mixed structures');
  assert.equal(mixedDraws.layer1, 28, 'all 28 layer-1 instanced batches active for 48 mixed structures');

  // Evict oldest at cap
  const evicted = base.deploy('pylon', new THREE.Vector3(500, 0, 0), null, { replaceOldest: true });
  assert.ok(evicted && base.items.length === 48);

  // remove()
  const removed = base.remove(base.items[5].id);
  assert.ok(removed && removed.mesh.parent === null);

  // dismantle()
  const dismantled = base.dismantle(base.items[3].id);
  assert.ok(dismantled?.removed && dismantled.removed.mesh.parent === null);

  // syncFromStorage() removing items and adding new ones
  store.set('solistation-base-v1', JSON.stringify([
    { kind: 'beacon', x: 1, z: 2, y: 0 },
    { kind: 'turret', x: 8, z: 4, y: 0, yaw: 0.5 },
  ]));
  window.dispatchStorage('solistation-base-v1');
  assert.equal(base.items.length, 2, 'syncFromStorage reconciled to 2 items');

  // clearAll()
  base.clearAll();
  assert.equal(base.items.length, 0);
  const emptyDraws = countDrawCallsWithNormals(base.group);
  assert.equal(emptyDraws.draws, 0, 'clearAll hides all instanced batches (0 draw calls)');

  assert.equal(createdGeos.size, geosAfterWarmup, '0 BufferGeometry allocations across deploy/evict/remove/dismantle/sync/clearAll after warmup');
  assert.equal(createdMats.size, matsAfterWarmup, '0 Material allocations across deploy/evict/remove/dismantle/sync/clearAll after warmup');

  // 4. Draw-call regression for 48 pylons: <= 7 draw calls with normals pass (down from 720)
  for (let i = 0; i < 48; i++) {
    assert.ok(base.deploy('pylon', new THREE.Vector3(i * 4, 0, 0)));
  }
  const pylonDraws = countDrawCallsWithNormals(base.group);
  assert.ok(pylonDraws.draws <= 7, `expected <= 7 draw calls for 48 pylons, got ${pylonDraws.draws}`);
  assert.equal(pylonDraws.layer0, 2, '48 pylons use 2 layer-0 instanced batches');
  assert.equal(pylonDraws.layer1, 3, '48 pylons use 3 layer-1 instanced batches');
  base.group.traverse((o) => {
    if (o.isInstancedMesh && o.visible) {
      assert.ok(o.boundingSphere && o.boundingSphere.radius > 0, 'active InstancedMesh has a valid boundingSphere');
    }
  });
  base.clearAll();

  // 5. Spin animations, turret yaw tracking, and middle-item removal compaction
  const spinKinds = ['beacon', 'pylon', 'miner', 'hab', 'reactor', 'pad', 'jumppad'];
  const spinItems = spinKinds.map((kind, i) => base.deploy(kind, new THREE.Vector3(i * 10, 0, 0)));
  const beforeSpin = new Map();
  const tmpA = new THREE.Matrix4();
  const tmpB = new THREE.Matrix4();
  for (const item of spinItems) {
    const pool = base._pools.get(item.kind);
    const m = new THREE.Matrix4();
    pool.animBatches[0].mesh.getMatrixAt(item._slot, m);
    beforeSpin.set(item.kind, m);
  }
  base.update(0.1, 1.35, { visible: true });
  for (const item of spinItems) {
    const pool = base._pools.get(item.kind);
    pool.animBatches[0].mesh.getMatrixAt(item._slot, tmpA);
    assert.ok(tmpA.elements.every(Number.isFinite), `${item.kind} animated matrix stays finite`);
    assert.ok(!tmpA.equals(beforeSpin.get(item.kind)), `${item.kind} spin animation updates instance matrix`);
  }

  // Turret yaw tracking + middle-item compaction
  base.clearAll();
  const t0 = base.deploy('turret', new THREE.Vector3(0, 0, 0), null, { yaw: 0.25 });
  const t1 = base.deploy('turret', new THREE.Vector3(10, 0, 0), null, { yaw: 0.5 });
  const t2 = base.deploy('turret', new THREE.Vector3(25, 0, 15), null, { yaw: 1.1 });
  const turretPool = base._pools.get('turret');
  assert.equal(turretPool.staticBatches[0].mesh.count, 3);

  // Aim t2 at a hostile target nearby
  const beforeT2Head = new THREE.Matrix4();
  turretPool.animBatches[0].mesh.getMatrixAt(t2._slot, beforeT2Head);
  const hostile = { pos: new THREE.Vector3(35, 2, 15), dead: false, site: { hostile: true, warned: true }, hp: 100 };
  base.update(0.1, 2.0, {
    wardens: { members: [hostile], damage: (w, d) => { w.hp -= d; } },
  });
  const afterT2Head = new THREE.Matrix4();
  turretPool.animBatches[0].mesh.getMatrixAt(t2._slot, afterT2Head);
  assert.ok(!beforeT2Head.equals(afterT2Head), 'turret yaw tracking updates animated head instance matrix');
  for (const batch of turretPool.animBatches) {
    batch.mesh.getMatrixAt(t2._slot, tmpB);
    assert.ok(tmpB.equals(afterT2Head), 'all 3 turret head batches share the updated yaw transform');
  }

  // Snapshot t0 and t2 static + head matrices before removing middle item t1
  const t0StaticBefore = new THREE.Matrix4();
  const t2StaticBefore = new THREE.Matrix4();
  const t0HeadBefore = new THREE.Matrix4();
  const t2HeadBefore = new THREE.Matrix4();
  turretPool.staticBatches[0].mesh.getMatrixAt(t0._slot, t0StaticBefore);
  turretPool.staticBatches[0].mesh.getMatrixAt(t2._slot, t2StaticBefore);
  turretPool.animBatches[0].mesh.getMatrixAt(t0._slot, t0HeadBefore);
  turretPool.animBatches[0].mesh.getMatrixAt(t2._slot, t2HeadBefore);

  assert.equal(base.remove(t1.id), t1);
  assert.equal(turretPool.staticBatches[0].mesh.count, 2, 'removing middle turret compacts count to 2');
  assert.equal(t0._slot, 0, 'first item keeps slot 0');
  assert.equal(t2._slot, 1, 'last item compacts into freed middle slot 1');

  turretPool.staticBatches[0].mesh.getMatrixAt(t0._slot, tmpA);
  assert.ok(tmpA.equals(t0StaticBefore), 't0 static transform unchanged after compaction');
  turretPool.staticBatches[0].mesh.getMatrixAt(t2._slot, tmpA);
  assert.ok(tmpA.equals(t2StaticBefore), 't2 static transform unchanged after compaction');
  turretPool.animBatches[0].mesh.getMatrixAt(t0._slot, tmpA);
  assert.ok(tmpA.equals(t0HeadBefore), 't0 head transform unchanged after compaction');
  turretPool.animBatches[0].mesh.getMatrixAt(t2._slot, tmpA);
  assert.ok(tmpA.equals(t2HeadBefore), 't2 head transform unchanged after compaction');

  // Paused compaction preserves dynamic animated pose for jumppad, spinning (reactor), and pulsing (pad) structures
  base.clearAll();
  const j0 = base.deploy('jumppad', new THREE.Vector3(0, 0, 0));
  const j1 = base.deploy('jumppad', new THREE.Vector3(12, 0, 0));
  const r0 = base.deploy('reactor', new THREE.Vector3(0, 0, 12));
  const r1 = base.deploy('reactor', new THREE.Vector3(12, 0, 12));
  const p0 = base.deploy('pad', new THREE.Vector3(0, 0, 24));
  const p1 = base.deploy('pad', new THREE.Vector3(12, 0, 24));

  base.update(0.016, 0.7, { visible: true });

  const jumpPool = base._pools.get('jumppad');
  const reactorPool = base._pools.get('reactor');
  const padPool = base._pools.get('pad');

  const j1AnimBefore = new THREE.Matrix4();
  const r1AnimBefore = new THREE.Matrix4();
  const p1AnimBefore = new THREE.Matrix4();
  jumpPool.animBatches[0].mesh.getMatrixAt(j1._slot, j1AnimBefore);
  reactorPool.animBatches[0].mesh.getMatrixAt(r1._slot, r1AnimBefore);
  padPool.animBatches[0].mesh.getMatrixAt(p1._slot, p1AnimBefore);
  assert.ok(Math.abs(j1AnimBefore.elements[13] - 1.551) < 1e-4, `jumppad ring Y animated to ~1.551, got ${j1AnimBefore.elements[13]}`);

  // Remove first item of each kind while paused (no subsequent dt > 0 tick)
  assert.equal(base.remove(j0.id), j0);
  assert.equal(base.remove(r0.id), r0);
  assert.equal(base.remove(p0.id), p0);
  assert.equal(j1._slot, 0);
  assert.equal(r1._slot, 0);
  assert.equal(p1._slot, 0);

  // Paused update(0, 0.7) must keep compacted animated poses intact
  base.update(0, 0.7, { visible: true });
  jumpPool.animBatches[0].mesh.getMatrixAt(j1._slot, tmpA);
  assert.ok(tmpA.equals(j1AnimBefore), 'jumppad surviving ring preserves animated Y=1.551 after paused compaction');
  reactorPool.animBatches[0].mesh.getMatrixAt(r1._slot, tmpA);
  assert.ok(tmpA.equals(r1AnimBefore), 'reactor surviving crystal preserves spun pose after paused compaction');
  padPool.animBatches[0].mesh.getMatrixAt(p1._slot, tmpA);
  assert.ok(tmpA.equals(p1AnimBefore), 'pad surviving ring preserves pulsed scale pose after paused compaction');

  // Cross-tab syncFromStorage removal while paused also preserves surviving animated pose
  const j2 = base.deploy('jumppad', new THREE.Vector3(24, 0, 0));
  base.update(0.016, 0.7, { visible: true });
  const j2AnimBefore = new THREE.Matrix4();
  jumpPool.animBatches[0].mesh.getMatrixAt(j2._slot, j2AnimBefore);
  store.set('solistation-base-v1', JSON.stringify([{ kind: 'jumppad', x: 24, z: 0, y: 0 }]));
  window.dispatchStorage('solistation-base-v1');
  base.update(0, 0.7, { visible: true });
  assert.equal(j2._slot, 0);
  jumpPool.animBatches[0].mesh.getMatrixAt(j2._slot, tmpA);
  assert.ok(tmpA.equals(j2AnimBefore), 'cross-tab syncFromStorage compaction preserves surviving animated pose');

  // 6. Backward-compatible buildTechMesh(kind, mats) reuses shared template geometries
  const legacyGroup = buildTechMesh('turret', externalMats);
  assert.ok(legacyGroup.userData.turretYaw, 'buildTechMesh(turret) preserves userData.turretYaw');
  legacyGroup.traverse((o) => {
    if (o.isMesh) assert.ok(templateGeos.has(o.geometry), 'buildTechMesh reuses shared template geometries');
  });
  const legacyBeacon = buildTechMesh('beacon', externalMats);
  assert.ok(legacyBeacon.userData.spin, 'buildTechMesh(beacon) preserves userData.spin');

  // 7. Dispose BaseBuilder + BuildMode -> 100% of owned geometries & materials disposed, external mats untouched
  const activeInstancedCount = [...base._pools.values()].reduce(
    (sum, p) => sum + p.staticBatches.length + p.animBatches.length,
    0,
  );
  base.dispose();
  assert.equal(storageListeners.length, 0, 'BaseBuilder.dispose() removes window storage listener');
  assert.equal(disposedInstanced.size, activeInstancedCount, 'BaseBuilder.dispose() disposes all InstancedMesh batches');
  bm.dispose();

  const leakedGeos = [...createdGeos].filter((g) => !disposedGeos.has(g));
  const leakedMats = [...createdMats].filter((m) => !disposedMats.has(m));
  assert.equal(leakedGeos.length, 0, `expected 0 leaked BufferGeometry instances, got ${leakedGeos.length}`);
  assert.equal(leakedMats.length, 0, `expected 0 leaked Material instances, got ${leakedMats.length}`);
  for (const ext of externalMatSet) {
    assert.equal(disposedMats.has(ext), false, 'BaseBuilder.dispose() never disposes caller-owned mats');
  }
}

console.log('baseBuildGpu: instancing, draw-call budgets, ghost sharing, compaction & 100% disposal passed');
