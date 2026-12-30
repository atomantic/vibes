// Pure-Node unit tests for Deployable Frontier Base Tech (src/baseBuild.js).
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { BaseBuilder, TECH_RECIPES } = await import('../src/baseBuild.js');

const store = mockLocalStorage();
let writes = 0;
const setItem = globalThis.localStorage.setItem;
globalThis.localStorage.setItem = (k, v) => { writes++; setItem(k, v); };
const storageListeners = [];
globalThis.window = {
  addEventListener: (type, listener) => { if (type === 'storage') storageListeners.push(listener); },
  dispatchStorage: (key) => storageListeners.forEach((listener) => listener({ key })),
};

const inv = { ferrite: 100, quartz: 50, beryl: 50, sungold: 50 };
const pack = {
  count: (it) => inv[it] || 0,
  take: (it, q) => { inv[it] -= q; },
  add: (it, q) => { inv[it] = (inv[it] || 0) + q; return q; },
};

const scene = new THREE.Scene();
const base = new BaseBuilder(scene, { ground: () => -2.5 });
assert.equal(Object.keys(TECH_RECIPES).length, 12, '12 deployable field tech & modular structures defined');

// Deploy Beacon, Shield Pylon, Auto-Harvester, and Jump-Pad
const b = base.deploy('beacon', new THREE.Vector3(10, 0, -40), pack);
assert.ok(b && b.kind === 'beacon', 'Beacon deploys and deducts ferrite');
assert.equal(inv.ferrite, 85, '15 ferrite deducted for beacon');

const p = base.deploy('pylon', new THREE.Vector3(20, 0, -40), pack);
const m = base.deploy('miner', new THREE.Vector3(22, 0, -40), pack);
const j = base.deploy('jumppad', new THREE.Vector3(24, 0, -40), pack);
assert.ok(p && m && j, 'All 4 field tech structures deploy cleanly');

// Shield Pylon recharges shield & jetpack within 16m; Auto-Harvester yields after 18s; Jump-Pad launches player
const mockControls = { mode: 'walk', pos: new THREE.Vector3(24, -2.5, -40), vy: 0, grounded: true, jetFuel: 0.4, dashCharges: 0, dashMax: 2 };
const mockGear = { shield: 50, shieldMax: 100 };
let launched = false, harvested = false;
m.timer = 17.9;
base.update(0.2, 1.0, {
  controls: mockControls,
  gear: mockGear,
  pack,
  onLaunch: () => { launched = true; },
  onHarvest: () => { harvested = true; },
});
assert.ok(mockGear.shield > 50, 'Solar Shield Pylon recharges suit shield within 16m');
assert.equal(launched, true, 'Portable Jump-Pad launches player skyward');
assert.equal(mockControls.vy > 18, true, 'Jump-Pad imparts high vertical velocity');
assert.equal(harvested, true, 'Auto-Harvester extracts resources into pack');

// Persistence across reloads
const reloaded = new BaseBuilder(new THREE.Scene(), { ground: () => -2.5 });
assert.equal(reloaded.items.length, 4, 'All 4 deployed structures reload cleanly from storage');
reloaded.clearAll();
assert.equal(reloaded.items.length, 0, 'clearAll removes deployed base tech');

// Two tabs reconcile shared writes and expedition resets without storage writes from events.
const tabA = new BaseBuilder(new THREE.Scene());
const tabB = new BaseBuilder(new THREE.Scene());
const beacon = tabA.deploy('beacon', new THREE.Vector3(1, 0, 2));
window.dispatchStorage('solistation-base-v1');
assert.equal(tabB.items.length, 1, 'a storage event loads a deployment from the other tab');
tabA.deploy('pylon', new THREE.Vector3(2, 0, 3));
const miner = tabB.deploy('miner', new THREE.Vector3(3, 0, 4));
assert.ok(beacon && miner);
assert.deepEqual(JSON.parse(store.get('solistation-base-v1')).map((item) => item.kind), ['beacon', 'pylon', 'miner'], 'deploy reads the latest list before its storage event arrives');

miner.timer = 17;
tabA.deploy('beacon', new THREE.Vector3(4, 0, 5));
window.dispatchStorage('solistation-base-v1');
assert.equal(tabB.items.length, 4);
assert.equal(tabB.items[2], miner, 'sync keeps an existing rig and mesh');
assert.equal(tabB.items[2].timer, 17, 'sync keeps harvesting progress');

tabA.clearAll();
const writesBeforeResetEvent = writes;
window.dispatchStorage('solistation-base-v1');
assert.equal(tabB.items.length, 0, 'a reset removes stale structures from the other tab');
assert.equal(writes, writesBeforeResetEvent, 'a storage event never writes storage');
tabB.deploy('jumppad', new THREE.Vector3(5, 0, 6));
assert.deepEqual(JSON.parse(store.get('solistation-base-v1')).map((item) => item.kind), ['jumppad'], 'a later deploy does not restore reset structures');

// Nonpersistent builders ignore both explicit syncs and storage notifications.
store.set('solistation-base-v1', JSON.stringify([{ kind: 'beacon', x: 1, z: 2 }]));
const beforeNonpersistentEvent = store.get('solistation-base-v1');
const writesBeforeNonpersistentEvent = writes;
const nonpersistent = new BaseBuilder(new THREE.Scene(), { persist: false });
nonpersistent.syncFromStorage();
window.dispatchStorage('solistation-base-v1');
assert.equal(nonpersistent.items.length, 0, 'persist false ignores storage events and syncs');
assert.equal(store.get('solistation-base-v1'), beforeNonpersistentEvent, 'persist false leaves storage unchanged');
assert.equal(writes, writesBeforeNonpersistentEvent, 'persist false does not write during storage sync');

// Dismantle (remove) updates items, mesh group, and storage immediately.
{
  const b1 = new BaseBuilder(new THREE.Scene(), { persist: true });
  b1.clearAll();
  const d1 = b1.deploy('beacon', new THREE.Vector3(10, 0, 10));
  const d2 = b1.deploy('pylon', new THREE.Vector3(20, 0, 20));
  assert.equal(b1.items.length, 2);
  assert.equal(b1.remove('missing-id'), null, 'unknown id returns null');
  const removed = b1.remove(d1.id);
  assert.equal(removed, d1, 'remove returns the dismantled device');
  assert.equal(b1.items.length, 1);
  assert.equal(b1.items[0].id, d2.id);
  assert.equal(d1.mesh.parent, null, 'removed mesh is detached from group');
  assert.deepEqual(JSON.parse(store.get('solistation-base-v1')).map((x) => x.kind), ['pylon'], 'dismantle persists immediately');
  b1.clearAll();
}

// 12-device cap never silently evicts; explicit replaceOldest replaces the oldest only when affordable.
{
  const capBuilder = new BaseBuilder(new THREE.Scene(), { persist: false });
  const capInv = { ferrite: 1000, quartz: 100, beryl: 100, sungold: 100 };
  const capPack = {
    count: (it) => capInv[it] || 0,
    drop: (it, q) => { capInv[it] -= q; },
  };
  for (let i = 0; i < capBuilder.maxItems; i++) {
    assert.ok(capBuilder.deploy('beacon', new THREE.Vector3(i * 5, 0, 0), capPack));
  }
  const oldestId = capBuilder.items[0].id;
  const ferriteAtCap = capInv.ferrite;
  assert.equal(capBuilder.items.length, 48);
  assert.equal(capBuilder.deploy('pylon', new THREE.Vector3(99, 0, 0), capPack), null, 'deploy at cap without replaceOldest returns null');
  assert.equal(capBuilder.items.length, 48);
  assert.equal(capBuilder.items[0].id, oldestId, 'oldest device is not silently evicted');
  assert.equal(capInv.ferrite, ferriteAtCap, 'resources are not deducted when blocked by cap');

  // Even with replaceOldest, an unaffordable deploy does not evict the oldest device.
  capInv.ferrite = 0;
  assert.equal(capBuilder.deploy('pylon', new THREE.Vector3(99, 0, 0), capPack, { replaceOldest: true }), null);
  assert.equal(capBuilder.items[0].id, oldestId, 'unaffordable replaceOldest preserves oldest device');

  // With sufficient resources and replaceOldest: true, oldest device is replaced.
  capInv.ferrite = 100;
  const replaced = capBuilder.deploy('pylon', new THREE.Vector3(99, 0, 0), capPack, { replaceOldest: true });
  assert.ok(replaced && replaced.kind === 'pylon', 'replaceOldest deploys new tech');
  assert.equal(capBuilder.items.length, 48);
  assert.notEqual(capBuilder.items[0].id, oldestId, 'oldest device was replaced');
  assert.equal(capInv.ferrite, 80, 'pylon ferrite cost deducted');
}

// Auto-Harvester holds its ready cycle when pack is full and throttles pack-full alerts.
{
  const harvestBuilder = new BaseBuilder(new THREE.Scene(), { persist: false });
  const rig = harvestBuilder.deploy('miner', new THREE.Vector3(0, 0, 0));
  rig.timer = 17.9;
  let roomQuartz = 0;
  let roomSungold = 0;
  let harvestCount = 0;
  let fullAlerts = 0;
  const fullPack = {
    room: (it) => (it === 'quartz' ? roomQuartz : it === 'sungold' ? roomSungold : 0),
    add: (it, q) => {
      const avail = it === 'quartz' ? roomQuartz : it === 'sungold' ? roomSungold : 0;
      const took = Math.min(q, avail);
      if (it === 'quartz') roomQuartz -= took;
      if (it === 'sungold') roomSungold -= took;
      return took;
    },
  };
  const walkControls = { mode: 'walk', pos: new THREE.Vector3(2, 0, 0) };
  harvestBuilder.update(0.2, 1.0, {
    controls: walkControls,
    pack: fullPack,
    onHarvest: () => { harvestCount++; },
    onPackFull: () => { fullAlerts++; },
  });
  assert.equal(harvestCount, 0, 'no harvest when pack is full');
  assert.equal(fullAlerts, 1, 'onPackFull fires once when passing a ready miner with a full pack');
  assert.equal(rig.timer, 18, 'miner timer holds at ready (18s) instead of resetting');

  // Subsequent ticks inside cooldown do not spam onPackFull.
  harvestBuilder.update(1.0, 2.0, {
    controls: walkControls,
    pack: fullPack,
    onHarvest: () => { harvestCount++; },
    onPackFull: () => { fullAlerts++; },
  });
  assert.equal(fullAlerts, 1, 'onPackFull is throttled during cooldown');
  assert.equal(rig.timer, 18, 'miner timer stays ready');

  // After cooldown expires, onPackFull can notify again.
  harvestBuilder.update(12.0, 14.0, {
    controls: walkControls,
    pack: fullPack,
    onHarvest: () => { harvestCount++; },
    onPackFull: () => { fullAlerts++; },
  });
  assert.equal(fullAlerts, 2, 'onPackFull fires again after cooldown expires');

  // Freeing space lets the held cycle harvest immediately on next pass.
  roomQuartz = 10;
  roomSungold = 10;
  harvestBuilder.update(0.1, 14.1, {
    controls: walkControls,
    pack: fullPack,
    onHarvest: () => { harvestCount++; },
    onPackFull: () => { fullAlerts++; },
  });
  assert.equal(harvestCount, 1, 'held cycle harvests immediately once pack has room');
  assert.equal(rig.timer, 0, 'timer resets after successful harvest');
}

// Cross-tab cap confirmation: stale expectedOldestId after replace/reorder never spends or evicts unconsented tech.
{
  const tabA = new BaseBuilder(new THREE.Scene(), { persist: true });
  tabA.clearAll();
  const invA = { ferrite: 2000, quartz: 2000, beryl: 2000, sungold: 2000 };
  const packA = {
    count: (it) => invA[it] || 0,
    drop: (it, q) => { invA[it] -= q; return q; },
  };
  const first = tabA.deploy('beacon', new THREE.Vector3(0, 0, 0), packA);
  const second = tabA.deploy('miner', new THREE.Vector3(10, 0, 0), packA);
  for (let i = 2; i < tabA.maxItems; i++) {
    assert.ok(tabA.deploy('pylon', new THREE.Vector3(i * 10, 0, 0), packA));
  }
  const tabB = new BaseBuilder(new THREE.Scene(), { persist: true });
  assert.equal(tabB.items.length, 48);
  const confirmedOldId = tabA.items[0].id;
  assert.equal(confirmedOldId, first.id);

  // Another tab dismantles the oldest beacon and deploys a jumppad (roster stays at 48, oldest is now miner).
  assert.ok(tabB.remove(tabB.items[0].id));
  assert.ok(tabB.deploy('jumppad', new THREE.Vector3(200, 0, 0)));
  assert.equal(tabB.items.length, 48);
  assert.equal(tabB.items[0].kind, 'miner');

  // Late confirmation in tabA with stale expectedOldestId must fail without spending or evicting the miner.
  const ferriteBefore = invA.ferrite;
  const quartzBefore = invA.quartz;
  const rejected = tabA.deploy('pylon', new THREE.Vector3(300, 0, 0), packA, {
    replaceOldest: true,
    expectedOldestId: confirmedOldId,
  });
  assert.equal(rejected, null, 'stale expectedOldestId is rejected after storage sync');
  assert.equal(invA.ferrite, ferriteBefore, 'ferrite is not spent on stale expectedOldestId');
  assert.equal(invA.quartz, quartzBefore, 'quartz is not spent on stale expectedOldestId');
  assert.equal(tabA.items.length, 48, 'roster remains at cap');
  assert.equal(tabA.items[0].id, second.id, 'unconsented miner is preserved as current oldest');

  // Reordering storage externally also rejects stale expectedOldestId.
  const currentOldId = tabA.items[0].id;
  const stored = JSON.parse(store.get('solistation-base-v1'));
  const reordered = [stored[1], stored[0], ...stored.slice(2)];
  store.set('solistation-base-v1', JSON.stringify(reordered));
  assert.equal(
    tabA.deploy('beacon', new THREE.Vector3(310, 0, 0), packA, { replaceOldest: true, expectedOldestId: currentOldId }),
    null,
    'externally reordered roster rejects stale expectedOldestId',
  );
  assert.equal(invA.ferrite, ferriteBefore, 'no resources spent when roster was reordered');
  assert.equal(tabA.items[0].kind, 'pylon', 'tabA synced to the reordered oldest device');

  // Reconfirming with the fresh oldest ID succeeds cleanly.
  const freshOldId = tabA.items[0].id;
  const accepted = tabA.deploy('beacon', new THREE.Vector3(320, 0, 0), packA, {
    replaceOldest: true,
    expectedOldestId: freshOldId,
  });
  assert.ok(accepted && accepted.kind === 'beacon', 'reconfirmed expectedOldestId deploys cleanly');
  assert.equal(tabA.items.length, 48);
  assert.notEqual(tabA.items[0].id, freshOldId, 'confirmed oldest device was replaced');
  assert.equal(invA.ferrite, ferriteBefore - TECH_RECIPES.beacon.cost.ferrite, 'cost deducted once on confirmed replace');
  tabA.clearAll();
}

// Legacy saved rows missing optional y rebase onto actual ground once surfaceAtFn loads,
// while preserving explicit-y rows and never writing to storage during rebase.
{
  const { groundHeight } = await import('../src/outside.js');
  let surfaceAtFn = null;
  const baseGround = (x, z) => (surfaceAtFn ? surfaceAtFn(x, z) : 0);
  const obstacles = [];
  let obstacleInvalidations = 0;

  store.set('solistation-base-v1', JSON.stringify([
    { kind: 'beacon', x: 3.25, z: -4.5 },
    { kind: 'foundation', x: 8, z: -4.5 },
    { kind: 'pylon', x: 6, y: 1.5, z: -4.5 },
  ]));
  const writesBefore = writes;
  const legacy = new BaseBuilder(new THREE.Scene(), {
    ground: baseGround,
    persist: true,
    obstacles,
    onObstaclesChange: () => { obstacleInvalidations++; },
  });
  const [legacyBeacon, legacyFoundation, explicitPylon] = legacy.items;
  assert.equal(legacyBeacon.pos.y, 0, 'legacy beacon initially hydrates with fallback 0 before surface loads');
  assert.equal(legacyBeacon.mesh.position.y, 0);
  assert.equal(legacyFoundation.pos.y, 0, 'legacy foundation initially hydrates with fallback 0 before surface loads');
  assert.equal(explicitPylon.pos.y, 1.5, 'modern row with explicit y preserves saved elevation');

  const expectedBeaconY = groundHeight(3.25, -4.5);
  const expectedFoundationY = groundHeight(8, -4.5);
  assert.ok(Number.isFinite(expectedBeaconY) && expectedBeaconY !== 0, 'actual ground at (3.25, -4.5) is non-zero');
  assert.ok(Number.isFinite(expectedFoundationY) && expectedFoundationY !== 0, 'actual ground at (8, -4.5) is non-zero');

  surfaceAtFn = groundHeight;
  const invalidationsBefore = obstacleInvalidations;
  assert.equal(legacy.rebaseGround(), true, 'rebaseGround reports changes when legacy rows move to actual ground');
  assert.equal(legacyBeacon.pos.y, expectedBeaconY, 'legacy beacon pos.y rebases to actual ground');
  assert.equal(legacyBeacon.mesh.position.y, expectedBeaconY, 'legacy beacon mesh.position.y rebases to actual ground');
  assert.equal(legacyBeacon.mesh.matrixWorld.elements[13], expectedBeaconY, 'legacy beacon matrixWorld updates on rebase');
  assert.equal(legacyFoundation.pos.y, expectedFoundationY, 'legacy foundation pos.y rebases to actual ground');
  assert.equal(legacyFoundation.mesh.matrixWorld.elements[13], expectedFoundationY, 'legacy foundation obstacle frame matrixWorld updates');
  assert.equal(explicitPylon.pos.y, 1.5, 'explicit-y pylon is untouched by rebaseGround');
  assert.equal(explicitPylon.mesh.position.y, 1.5);
  assert.equal(legacy._powerDirty, true, 'rebaseGround marks power grid dirty');
  assert.ok(obstacleInvalidations > invalidationsBefore, 'rebaseGround invalidates obstacle spatial index');
  assert.equal(writes, writesBefore, 'rebaseGround never writes to localStorage');
  assert.equal(legacy.rebaseGround(), false, 'subsequent rebaseGround is a no-op once rebased');

  // Rolling surfaceAtFn back to null restores legacy rows cleanly while preserving explicit-y rows.
  surfaceAtFn = null;
  assert.equal(legacy.rebaseGround(), true);
  assert.equal(legacyBeacon.pos.y, 0);
  assert.equal(legacyBeacon.mesh.position.y, 0);
  assert.equal(explicitPylon.pos.y, 1.5);

  legacy.clearAll();
}

console.log('baseBuild: deployable beacons, shield pylons, auto-harvesters, jump-pads & cross-tab persistence passed');
