// Pure-Node unit tests for Deployable Frontier Base Tech (src/baseBuild.js).
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { BaseBuilder, TECH_RECIPES } = await import('../src/baseBuild.js');

mockLocalStorage();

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

console.log('baseBuild: deployable beacons, shield pylons, auto-harvesters, jump-pads & persistence passed');
