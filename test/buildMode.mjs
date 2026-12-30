// Pure-Node unit tests for live 3D holographic BuildMode (src/buildMode.js)
// and Wave 2 BaseBuilder features (obstacles, reactor power links, turrets, dismantle refund).
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();
mockLocalStorage();

const THREE = await import('three');
const { BaseBuilder, TECH_RECIPES } = await import('../src/baseBuild.js');
const { BuildMode, BUILD_ORDER } = await import('../src/buildMode.js');

const inv = { ferrite: 300, quartz: 120, beryl: 120, sungold: 120 };
const pack = {
  count: (it) => inv[it] || 0,
  drop: (it, q) => {
    const took = Math.min(inv[it] || 0, q);
    inv[it] = (inv[it] || 0) - took;
    return took;
  },
  add: (it, q) => {
    inv[it] = (inv[it] || 0) + q;
    return q;
  },
  codex: { syncFromStorage() {} },
};

const obstacles = [];
let invCount = 0;
const scene = new THREE.Scene();
const base = new BaseBuilder(scene, {
  ground: () => 0,
  persist: false,
  obstacles,
  onObstaclesChange: () => invCount++,
});
const bm = new BuildMode(scene, base, { ground: () => 0 });
const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 200);
cam.position.set(0, 1.65, 10);
cam.lookAt(0, 1.65, 0);
const controls = { pos: new THREE.Vector3(0, 0, 10) };

// 1. Toggle, cycle, rotate
assert.equal(bm.active, false);
assert.equal(bm.toggle(true), true);
assert.equal(bm.kind, BUILD_ORDER[0]);
bm.cycle(1);
assert.equal(bm.kind, 'wall');
bm.select('foundation');
bm.rotate(Math.PI / 2);
assert.ok(Math.abs(bm.yaw - Math.PI / 2) < 1e-6);

// 2. Place foundation & register walkable obstacle
bm.yaw = 0;
bm.update(0.016, 1, { camera: cam, controls, pack });
assert.equal(bm.valid, true, 'valid clear foundation placement');
const f1 = bm.place(pack);
assert.ok(f1 && f1.kind === 'foundation', 'foundation deployed');
assert.equal(obstacles.length, 1, 'foundation registered collision obstacle');
assert.ok(invCount >= 1, 'obstacle invalidation callback invoked');

// 3. Edge-to-edge foundation snap
cam.position.set(4.6, 1.65, 10);
cam.lookAt(4.6, 1.65, 0);
bm.update(0.016, 1, { camera: cam, controls, pack });
assert.equal(bm.snapped, true, 'adjacent foundation snaps to 4m grid');
assert.ok(Math.abs(bm.targetPos.x - 4) < 0.01, `snapped X expected 4, got ${bm.targetPos.x}`);

// 4. Edge snap for wall
bm.select('wall');
cam.position.set(0, 1.65, 11.8);
cam.lookAt(0, 1.65, 2.0);
bm.update(0.016, 1, { camera: cam, controls, pack });
assert.equal(bm.snapped, true, 'wall snaps to foundation edge');
const w1 = bm.place(pack);
assert.ok(w1 && w1.kind === 'wall');
assert.equal(obstacles.length, 2, 'wall registered cover obstacle');

// 5. Roof snap atop foundation
bm.select('roof');
cam.position.set(0, 1.65, 10);
cam.lookAt(0, 1.65, 0);
bm.update(0.016, 1, { camera: cam, controls, pack });
assert.equal(bm.snapped, true, 'roof snaps atop foundation');
assert.ok(Math.abs(bm.targetPos.y - 1.6) < 0.01, 'roof snaps to deck elevation');

// 6. Dismantle with 75% material refund
const ferrBefore = inv.ferrite;
const { removed, refunded } = base.dismantle(f1.id, pack);
assert.equal(removed, f1);
assert.equal(refunded.ferrite, Math.floor(TECH_RECIPES.foundation.cost.ferrite * 0.75));
assert.equal(inv.ferrite, ferrBefore + refunded.ferrite);
assert.equal(obstacles.length, 1, 'dismantling removes collision obstacle');

// 7. Reactor powers nearby Auto-Pulse Turret & turret damages hostile Warden
const reactor = base.deploy('reactor', new THREE.Vector3(0, 0, 0), pack);
const turret = base.deploy('turret', new THREE.Vector3(6, 0, 0), pack);
const fakeWarden = { pos: new THREE.Vector3(14, 2, 0), dead: false, site: { hostile: true, warned: true }, hp: 100 };
let fired = 0;
let dealt = 0;
const wardens = {
  members: [fakeWarden],
  damage: (w, dmg) => { w.hp -= dmg; dealt += dmg; },
};
base.update(0.1, 1, {
  wardens,
  onTurretFire: () => fired++,
});
assert.ok(reactor && turret);
assert.equal(turret.powered, true, 'reactor links power to nearby turret');
assert.equal(fired, 1, 'turret fired at hostile warden');
assert.equal(dealt, 18, 'turret dealt 18 damage');

// 8. scrapAimed refunds when looking at deployed item
bm.select('foundation');
cam.position.set(0, 1.65, 10);
cam.lookAt(0, 1.65, 0);
bm.update(0.016, 1, { camera: cam, controls, pack });
assert.ok(bm.aimedItem, 'aiming at reactor marks aimedItem');
const scraped = bm.scrapAimed(pack);
assert.ok(scraped?.removed, 'scrapAimed dismantles aimed item');

// 9. Unaffordable guard
inv.ferrite = 0;
bm.update(0.016, 1, { camera: cam, controls, pack });
assert.equal(bm.valid, false, 'unaffordable build marked invalid');
assert.equal(bm.place(pack), null, 'cannot place when unaffordable');

// 10. Blocked payload tells the base cap apart from cost and proximity
let blocked = null;
bm.onEvent = (ev, data) => { if (ev === 'blocked') blocked = data; };
bm.place(pack);
assert.equal(blocked.affordable, false);
assert.equal(blocked.atCap, false, 'cost block is not a cap block');

inv.ferrite = 10000;
inv.quartz = inv.beryl = inv.sungold = 10000;
bm.update(0.016, 1, { camera: cam, controls: { pos: bm.targetPos.clone() }, pack });
assert.equal(bm.place(pack), null);
assert.equal(blocked.affordable, true);
assert.equal(blocked.atCap, false, 'proximity block is not a cap block');

while (base.items.length < base.maxItems) {
  assert.ok(base.deploy('beacon', new THREE.Vector3(100 + base.items.length * 3, 0, 100), pack));
}
bm.update(0.016, 1, { camera: cam, controls, pack });
assert.equal(bm.place(pack), null, 'cannot place at the structure cap');
assert.equal(blocked.affordable, true);
assert.equal(blocked.atCap, true);
assert.equal(blocked.maxItems, base.maxItems);

// The count is read live, so a scrap before the next update clears the cap
base.dismantle(base.items.at(-1).id, pack);
bm.place(pack);
assert.equal(blocked.atCap, false);

console.log('buildMode tests passed');
