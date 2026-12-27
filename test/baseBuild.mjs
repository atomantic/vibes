// Pure-Node unit tests for Deployable Frontier Base Tech (src/baseBuild.js).
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    const root = ${JSON.stringify(new URL('../vendor/three/', import.meta.url).href)};
    if (spec === 'three') return { url: root + 'three.module.min.js', shortCircuit: true };
    return next(spec, ctx);
  }
`));

const THREE = await import('three');
const { BaseBuilder, TECH_RECIPES } = await import('../src/baseBuild.js');

const store = new Map();
let writes = 0;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { writes++; store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
};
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
assert.equal(Object.keys(TECH_RECIPES).length, 4, '4 deployable field tech structures defined');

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

console.log('baseBuild: deployable beacons, shield pylons, auto-harvesters, jump-pads & cross-tab persistence passed');
