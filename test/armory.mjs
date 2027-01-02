// Salvage and equip a frame, then exercise its actual swept projectiles,
// model sockets, cap triggers and the same pad assist used in a browser.
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();
mockLocalStorage();
globalThis.matchMedia ??= () => ({ matches: false });

const THREE = await import('three');
const { Codex } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { Gear } = await import('../src/gear.js');
const { Wardens, eyePos } = await import('../src/wardens.js');
const { Deposits } = await import('../src/deposits.js');
const { FRAMES, equipFrame, equippedFrame, frameUnlocked, frameStats, readArmory, recoverFrame } = await import('../src/armory.js');

{
  const codex = new Codex(), pack = new Pack(codex);
  assert.deepEqual(codex.armory, readArmory());
  assert.deepEqual(readArmory({ equipped: 'unknown', finds: 'ibis' }), readArmory());
  assert.deepEqual(readArmory({ finds: ['twice', 'ibis', 'ibis', 'afterglow'] }).finds, ['ibis']);
  assert.equal(equipFrame(pack, 'finch'), false);
  assert.equal(recoverFrame(codex, false).id, 'ibis', 'can recover a frame with the rover');
  assert.equal(recoverFrame(codex, false), null, 'one copy per expedition');
  assert.equal(equipFrame(pack, 'ibis'), false, 'still needs its grip');
  pack.grant('blaster');
  assert.equal(equipFrame(pack, 'ibis'), true);
  assert.equal(equippedFrame(new Codex()).id, 'ibis');
  assert.equal(equipFrame(pack, 'shrike'), false);
  assert.equal(equipFrame(pack, 'afterglow'), false);
  codex.unlockMilestone('overlord');
  assert.equal(frameUnlocked(codex, 'shrike'), true, 'old trophies count');
  assert.equal(equipFrame(pack, 'shrike'), true);
  const stale = new Pack(new Codex());
  codex.reset();
  assert.equal(equipFrame(stale, 'finch'), false, 'cannot resurrect the old loadout in another tab');
  assert.deepEqual(new Codex().armory, readArmory());
}

const mats = {};
for (const key of ['shipHullDark', 'rust', 'suitWhite', 'screenBody', 'dark', 'shipTeal', 'hullDark', 'crystalCyan', 'hull', 'wall2', 'frame', 'sungold', 'rock']) {
  mats[key] = new THREE.MeshBasicMaterial();
}
const scene = new THREE.Scene(), ground = () => 0;
const outside = { crystals: [], boulders: [], blockers: [], mesaTop: () => undefined };
const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 300);
camera.position.set(0, 4, 0);
const controls = { pos: new THREE.Vector3(0, 2, 0), tether: null, trigger: false };
const codex = new Codex({ persist: false }), pack = new Pack(codex);
const gains = [], haptics = [];
const deposits = new Deposits(scene, { mats, outside, ground });
const wardens = new Wardens(scene, { mats, surfaceAt: ground, on: { down: (w) => gear.wardenDown(w) } });
const gear = new Gear(scene, {
  pack, camera, controls, outside, ground, mats, deposits, wardens,
  hud: { frameGain: (f) => gains.push(f.id), refresh() {}, gain() {}, hitMark() {}, update() {}, hurt() {} },
  sound: { play() {} }, flash() {},
  on: { haptic: (...args) => haptics.push(args), opened() {}, milestone: (id) => codex.unlockMilestone(id) },
});
const lidIndex = gear.caches.findIndex((c) => c.gear === 'blaster');
const closed = new THREE.Matrix4(), raised = new THREE.Matrix4();
gear.lids.getMatrixAt(lidIndex, closed);
assert.equal(gear.openCache('blaster'), true);
gear._drawCaches(0.55);
gear.lids.children[0].getMatrixAt(lidIndex, raised);
assert.ok(!closed.equals(raised), 'the Kestrel lid print moves with the hinged cap');
gear.lids.getMatrixAt(lidIndex, closed);
assert.ok(closed.equals(raised));
assert.deepEqual(gains, ['rook', 'finch']);
assert.equal(gear.openCache('blaster'), false);
assert.equal(pack.count('ferrite'), 20, 'cache contents deposited exactly once');
const [a, b, c] = wardens.members;
const resetRange = (d = 8) => {
  for (const w of [a, b, c]) {
    w.hp = 500;
    w.dead = 0;
    w.charge = w.primed = 0;
    w.cryoT = w.burnT = w.burnTick = w.voidT = w.arcT = 0;
    w.yaw = Math.PI;
  }
  a.pos.set(0, 4, -d);
  b.pos.set(10, 4, -d);
  c.pos.set(16, 4, -d);
  gear._cool = gear.heat = 0;
  gear.jammed = false;
  gear._dir.set(0, 0, -1);
  gear._tip.copy(camera.position);
  for (const bolt of gear.bolts) bolt.life = 0;
};
const fire = () => {
  gear._cool = 0;
  assert.equal(gear._shoot(), true);
  assert.equal(gear.bolts.filter((bolt) => bolt.life > 0).length, gear.frame.pellets);
};
const fly = () => { for (let i = 0; i < 90; i++) gear._stepBolts(1 / 60); };

resetRange();
a.hp = 10;
fire();
fly();
assert.ok(a.dead && gains.includes('ibis'));
const boss = wardens.members.find((w) => w.boss);
wardens.damage(boss, boss.hp);
assert.equal(gains.at(-1), 'shrike');
codex.dispatches.add('last-light');
codex.phaseRifts.add('rift-solar');
codex.skyIslands.add('aether-solar');
codex.skyRails.add('rail-grove');

for (const frame of FRAMES) {
  resetRange();
  equipFrame(pack, frame.id);
  assert.equal(gear.frame, frame);
  assert.equal(gear.tool, 'blaster');
  const stats = frameStats(codex, frame.id);
  fire();
  fly();
  assert.equal(500 - a.hp, stats.damage * frame.pellets, frame.name + ' card damage equals contact damage');
  assert.ok(Math.abs(gear.heat - frame.heat) < 1e-6);
  gear._draw = 1;
  gear.update(1 / 60, 1, { allowed: true, visible: true, assist: true });
  const model = gear.models.blaster;
  assert.ok(model.visible && model.parent === gear.hand);
  assert.ok(gear._tip.distanceTo(model.userData.flare.getWorldPosition(new THREE.Vector3())) < 1e-6);
  const { muzzles, tip, cycle } = model.userData;
  assert.equal(muzzles.length, frame.id === 'finch' || frame.id === 'shrike' ? 2 : 1);
  assert.ok(muzzles.every((v) => v.y === tip.y && v.z === tip.z));
  if (muzzles.length === 2) assert.ok(muzzles[0].x < 0 && muzzles[0].x === -muzzles[1].x);
  else assert.deepEqual(muzzles[0], tip);
  const pieces = [];
  model.traverse((m) => {
    if (!m.geometry) return;
    pieces.push(m);
    assert.ok(m.geometry.attributes.position.array.every(Number.isFinite));
  });
  assert.ok(pieces.length <= 7, frame.name + ' batches both assemblies, ink and gauge');
  const pose = (flash, vent, reduced = false) => {
    cycle(flash, vent, reduced);
    model.updateMatrixWorld(true);
    assert.ok(gear._tip.distanceTo(model.userData.flare.getWorldPosition(new THREE.Vector3())) < 1e-6);
    return pieces.map((p) => p.matrixWorld.toArray());
  };
  const rest = pose(0, 0), recoil = pose(0.6, 0), open = pose(0, 0.5);
  assert.notDeepEqual(recoil, rest, frame.name + ' cycles on fire');
  assert.notDeepEqual(open, rest, frame.name + ' opens to vent');
  assert.notDeepEqual(open, recoil);
  assert.deepEqual(pose(1, 0.5, true), rest, 'reduced motion leaves the hardware still');
  assert.deepEqual(pose(0, 1), rest, 'vent closes without drift');
}
assert.equal(gear.frameModels.size, FRAMES.length);
assert.ok(haptics.length > 0);
controls.adsZoom = 1;
gear._placeHand(0, true);
assert.ok(Math.abs(gear.hand.position.x) < 1e-6, 'full ADS brings the sight to center');
controls.adsZoom = 0;

resetRange(30);
equipFrame(pack, 'finch');
fire();
fly();
assert.equal(500 - a.hp, 8, 'only center pellet hits at distance');
resetRange(4);
a.yaw = 0;
gear.shield = 10;
codex.upgrades.add('capacitor');
fire();
fly();
assert.equal(gear.shield, 28, 'all pellets together discharge the capacitor once');
codex.upgrades.delete('capacitor');

resetRange(4);
b.pos.set(0, 4, -7);
c.pos.set(0, 4, -9);
equipFrame(pack, 'ibis');
fire();
equipFrame(pack, 'shrike');
gear._stepBolts(0.05);
assert.deepEqual([a.hp, b.hp, c.hp], [450, 450, 500], 'one sweep pierces once, even when switched in flight');
resetRange(4);
b.pos.set(0, 4, -7);
equipFrame(pack, 'ibis');
fire();
gear.ground = (x, z) => z < -5 ? 10 : 0;
fly();
assert.deepEqual([a.hp, b.hp], [450, 500], 'piercing still respects intervening terrain');
gear.ground = ground;

resetRange();
equipFrame(pack, 'shrike');
a.yaw = 0;
fire();
fly();
assert.ok(gear.heat < gear.frame.heat && gear.heat > 0, 'twin eye strikes refund heat once');

resetRange();
equipFrame(pack, 'afterglow');
fire();
fly();
assert.ok(a.primed > 0 && b.hp === 500);
fire();
fly();
assert.deepEqual([a.primed, a.hp, b.hp, c.hp], [0, 500 - 37 * 2 - 42, 466, 500], 'second shot shatters only nearby targets');
gear.update(1 / 60, 2, { allowed: true, visible: true });
assert.ok(gear.ripple.visible && gear.ripple.position.equals(a.pos));

resetRange(20);
a.yaw = 0.4;
gear._dir.subVectors(eyePos(a), camera.position).normalize();
const precise = gear._dir.clone();
gear._assistAim();
assert.deepEqual(gear._dir, precise, 'an accurate eye shot is left alone');
gear._dir.set(0.072, 0, -1).normalize();
const off = gear._dir.clone();
gear.ground = (x, z) => z < -5 ? 10 : 0;
gear._assistAim();
assert.deepEqual(gear._dir, off, 'no snap through a wall');
gear.ground = ground;
gear._assistAim();
assert.ok(!gear._dir.equals(off) && wardens.hit(camera.position, gear._dir, 60), 'pad helps a near miss');

// A single bolt step may be longer than the cover is thick. A rail round
// cannot punch through a cap, even after using its Warden pierce.
{
  const slab = { zone: 'outdoors', x0: -3, x1: 3, z0: -5.01, z1: -5, y0: 3, y1: 6 };
  const leaf = {
    zone: 'outdoors', x: 0, z: -5, r: 1.8, y0: 2, y1: 6, fungal: 'cap',
    span(x, z) { return Math.abs(x) < 1.7 && Math.abs(z + 5) < 1.4 ? { y0: 3, y1: 5 } : null; },
  };
  const origin = camera.position.clone(), dir = new THREE.Vector3(0, 0, -1);
  controls.obstacles = [slab, leaf];
  const closest = gear.cover(origin, dir, 10);
  assert.equal(closest.obstacle, leaf);
  assert.ok(Math.abs(closest.t - 3.6) < 0.01);
  assert.equal(gear.cover(origin, dir, 3), null);
  assert.equal(gear.cover(new THREE.Vector3(0, 2, 0), dir, 10), null, 'can shoot underneath');
  const hits = [];
  gear.on.spore = (o, at) => hits.push([o, at.clone()]);
  for (const frame of FRAMES) {
    equipFrame(pack, frame.id);
    resetRange();
    fire();
    gear._stepBolts(0.1);
    assert.equal(a.hp, 500, frame.id + ' respects cover');
    assert.equal(gear.bolts.filter(b => b.life > 0).length, 0);
  }
  assert.equal(hits.length, FRAMES.reduce((sum, f) => sum + f.pellets, 0), 'every barrel strikes the cap');
  assert.ok(hits.every(([o, p]) => o === leaf && Math.abs(p.z + 3.6) < 0.01));
  resetRange();
  gear._lanceCool = 0;
  gear._fireLance();
  assert.equal(a.hp, 500, 'the lance stops on the near face');
  assert.equal(hits.length, FRAMES.reduce((sum, f) => sum + f.pellets, 0) + 1);
  assert.equal(gear._targetOnRay('multitool').foe, null, 'mining does not prime through a cap');
  controls.obstacles = [slab];
  assert.equal(gear.cover(origin, dir, 8).obstacle, slab);
  const hull = new THREE.Group();
  hull.rotation.y = Math.PI / 2;
  hull.position.set(5, 2, -6);
  hull.updateMatrixWorld(true);
  slab.frame = hull;
  slab.y0 = 1;
  const side = gear.cover(origin, dir, 8);
  assert.ok(side && side.t > 2.8 && side.t < 3.1, 'translated, rotated ship hull');
  controls.obstacles = [{ ...leaf, active: false }];
  assert.equal(gear.cover(origin, dir, 10), null, 'despawned or mounted wildlife');
  controls.obstacles = [{ ...leaf, x0: -2, x1: 2, y1: 3.95, span: () => ({ y0: 1, y1: 3.8 }) }];
  const low = gear.traceShot(origin, dir, new THREE.Vector3(0, 2.8, 0), 12);
  assert.ok(low.obstacle && !low.foe, 'camera sees the target over a ledge, barrel below the ledge');
  controls.obstacles = [];

  const fx = gear.fx, batch = fx.strokes.mesh;
  fx.update(0.02, true);
  assert.ok(batch.visible && batch.geometry.instanceCount > 10 && Number.isFinite(fx.light.intensity));
  for (const a of Object.values(batch.geometry.attributes)) assert.ok(a.array.every(Number.isFinite));
  for (let i = 0; i < 60; i++) fx.update(1 / 60, true);
  assert.ok(!batch.visible && fx.light.intensity === 0, 'no stale trails or lights');
  fx.reduced = true;
  fx.discharge(origin, dir, 'rook');
  fx.update(1 / 30, true);
  assert.ok(batch.visible && fx.light.intensity === 0 && batch.geometry.instanceCount <= 2, 'reduced flashes');
  fx.reset();
  assert.ok(!batch.visible && batch.geometry.instanceCount === 0);

  codex.logs.add('canopy');
  controls.grounded = true;
  gear.heat = 0;
  gear._blasterHeat(0.3);
  assert.equal(gear.heat, 0.3);
  controls.grounded = false;
  gear._blasterHeat(0.3);
  assert.equal(gear.heat, 0.54, 'only aerial fire benefits from Warm wings');
  codex.logs.delete('canopy');
}

const before = gear.beamRate;
codex.dispatches.add('ground-link');
gear.refresh();
assert.equal(gear.beamRate, before * 1.2);
pack.add('cell', 1);
const rescues = [];
gear.hud.cellFired = (...args) => rescues.push(args);
gear.hurt(1000);
assert.equal(gear.shield, 65);
assert.equal(pack.count('cell'), 0);
assert.deepEqual(rescues, [[65, 100]]);
let readout;
gear.hud.update = (state) => { readout = state; };
const drawSuit = (paused = false) => gear.update(1 / 60, 10, { allowed: true, visible: true, paused });
drawSuit();
assert.equal(readout.cellSpent, true, 'an automatic rescue lights the spent-cell indicator');
assert.equal(readout.shield, 0.65);
assert.deepEqual(readout.vitals, { max: 100, regen: 24, delay: 5 });
const elapsed = readout.sinceHit;
drawSuit(true);
assert.equal(readout.sinceHit, elapsed, 'a pause freezes the cooldown');
codex.reset();
gear.reset();
drawSuit();
assert.equal(readout.cellSpent, false, 'a new expedition clears pending rescue feedback');
assert.equal(readout.shield, 1);
assert.equal(gear.frame.id, 'rook');
assert.equal(gear.tool, null);
console.log('armory: ok');
