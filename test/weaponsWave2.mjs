// Pure-Node unit tests for Wave 2 Borderlands 4 elemental weapons,
// Resonance Grenade physics/AoE, and mid-combat frame hot-swapping.
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();
mockLocalStorage();
globalThis.matchMedia ??= () => ({ matches: false });

const THREE = await import('three');
const { Codex } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { Gear } = await import('../src/gear.js');
const { Wardens } = await import('../src/wardens.js');
const { Deposits } = await import('../src/deposits.js');
const { equipFrame, frameRecovered, frameUnlocked, recoverFrame, FRAMES } = await import('../src/armory.js');

// A rover kill before recovering the grip still nets both compatible frames.
{
  const save = new Codex({ persist: false });
  assert.equal(frameRecovered(save, 'rook'), false);
  recoverFrame(save, false);
  assert.equal(frameRecovered(save, 'ibis'), true);
  assert.equal(frameRecovered(save, 'kestrel'), true);
  assert.equal(frameUnlocked(save, 'kestrel'), false);
  assert.equal(frameRecovered(save, 'helion'), false);
  recoverFrame(save, true);
  assert.equal(frameRecovered(save, 'helion'), true);
  new Pack(save).grant('blaster');
  assert.equal(frameUnlocked(save, 'kestrel'), true);
  assert.equal(frameUnlocked(save, 'shrike'), true);
}

const mats = {};
for (const k of ['shipHullDark', 'rust', 'suitWhite', 'screenBody', 'dark', 'shipTeal', 'hullDark', 'crystalCyan', 'hull', 'wall2', 'frame', 'sungold', 'rock']) {
  mats[k] = new THREE.MeshBasicMaterial();
}
const scene = new THREE.Scene(), ground = () => 0;
const outside = { crystals: [], boulders: [], blockers: [], mesaTop: () => undefined };
const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 300);
camera.position.set(0, 4, 0);
camera.lookAt(0, 4, -20);
const controls = { pos: new THREE.Vector3(0, 2, 0), tether: null, trigger: false, parkourFlow: 0 };
const codex = new Codex({ persist: false }), pack = new Pack(codex);
pack.grant('blaster');
codex.unlockMilestone('vaultbreaker');
codex.unlockMilestone('overlord');
codex.dispatches.add('last-light');
codex.phaseRifts.add('rift-solar');
codex.skyIslands.add('aether-solar');
codex.skyRails.add('rail-grove');

for (const f of FRAMES) {
  assert.equal(frameUnlocked(codex, f.id), true, `${f.id} unlocks properly`);
}

const deposits = new Deposits(scene, { mats, outside, ground });
const wardens = new Wardens(scene, { mats, surfaceAt: ground, on: {} });
const gear = new Gear(scene, {
  pack, camera, controls, outside, ground, mats, deposits, wardens,
  hud: { refresh() {}, gain() {}, hitMark() {}, update() {}, hurt() {}, damagePop() {} },
  sound: { play() {} }, flash() {}, on: { opened() {}, milestone() {} },
});
gear.allowed = true;

const [a, b] = wardens.members;
const reset = () => {
  for (const w of [a, b]) {
    w.hp = 500; w.dead = 0; w.charge = w.primed = 0; w.cryoT = w.burnT = w.burnTick = w.voidT = 0;
    w.yaw = Math.PI;
  }
  a.pos.set(0, 4, -10);
  b.pos.set(4, 4, -10);
  gear._cool = gear.heat = gear.grenadeCool = 0;
  gear.jammed = false;
  gear._dir.set(0, 0, -1);
  gear._tip.copy(camera.position);
};

// 1. Kestrel Cryo burst chills foe + next crit triggers +50% Cryo Shatter bonus
reset();
equipFrame(pack, 'kestrel');
gear._strike({ frame: gear.frame, damage: 15 }, a, false, gear._dir);
assert.ok(a.cryoT > 0, 'kestrel chills target');
a.hp = 500;
gear._strike({ frame: gear.frame, damage: 20 }, a, true, gear._dir);
assert.equal(500 - a.hp, Math.round(20 * 1.75 * 1.5), 'crit on chilled foe applies +50% cryo shatter');
assert.equal(a.cryoT, 0, 'cryo shatter consumes chill');

// 2. Helion Solar mortar splashes nearby foes and ignites burn DoT
reset();
equipFrame(pack, 'helion');
gear._strike({ frame: gear.frame, damage: 40 }, a, false, gear._dir);
assert.ok(a.burnT > 0, 'helion ignites primary target');
assert.ok(b.hp < 500, 'helion splashes nearby target');
assert.ok(b.burnT > 0, 'helion ignites splashed target');

// 3. Vortex Void arc cannon pulls nearby foes inward & primes both
reset();
equipFrame(pack, 'vortex');
b.pos.set(6, 4, -10);
const beforeDist = a.pos.distanceTo(b.pos);
gear._strike({ frame: gear.frame, damage: 30 }, a, false, gear._dir);
assert.ok(b.pos.distanceTo(a.pos) < beforeDist, 'vortex pulls nearby enemy inward');
assert.ok(a.primed > 0 && b.primed > 0, 'vortex primes target and pulled enemy');

// 4. Mid-combat frame hot-swap cycles unlocked frames
const startId = gear.frame.id;
const swapped = gear.cycleFrame(1);
assert.ok(swapped && swapped.id !== startId, 'cycleFrame switches to next unlocked frame');

// The field picker owns numbers and wheel only while a bracket is held.
// Previewing several frames should write exactly one final choice.
controls.keys = new Set();
const step = (paused = false) => gear.update(1 / 60, 1, { allowed: true, visible: true, paused });
const release = () => { controls.keys.clear(); gear.releaseFrame(); };
assert.equal(gear.scrollFrames(-1), false);
assert.equal(gear.pickFrameKey('Digit2'), false);
let fits = 0;
const original = pack.onChange;
pack.onChange = (reason) => { if (reason === 'frame') fits++; original(reason); };
controls.keys.add('BracketLeft');
assert.equal(gear.cycleFrame(-1).id, 'vortex', 'reverse cycle wraps');
assert.equal(gear.scrollFrames(1), true);
assert.equal(gear.pickFrameKey('Digit4'), true);
assert.equal(gear.pickFrameKey('Digit2', true), true, 'key repeats are consumed');
assert.equal(gear.frame.id, swapped.id, 'preview does not equip');
assert.equal(fits, 0);
release();
assert.equal(gear.frame.id, 'kestrel');
assert.equal(fits, 1);
assert.equal(gear.pickFrameKey('Digit2'), false, 'tool keys return immediately on release');
assert.equal(gear.scrollFrames(-1), false, 'wheel once again cycles tools');
controls.keys.add('BracketRight');
gear.cycleFrame(1);
step(true);
release();
step();
assert.equal(gear.frame.id, 'kestrel', 'pausing cancels the pending fit');
assert.equal(fits, 1);

// A locked slot cancels the swap. An old trigger pull cannot spend a shot.
codex.dispatches.delete('last-light');
controls.keys.add('BracketRight');
gear.cycleFrame(1);
assert.equal(gear.pickFrameKey('Digit8'), true);
release();
assert.equal(gear.frame.id, 'kestrel', 'locked slot never silently fits a different gun');
assert.equal(fits, 1);
reset();
controls.trigger = true;
assert.equal(gear.cycleFrame(1, 'touch').id, 'helion');
for (let i = 0; i < 25; i++) step();
assert.equal(gear.heat, 0, 'fire held through swap never leaks through');
controls.trigger = false;
step();
controls.trigger = true;
step();
assert.equal(gear.heat, gear.frame.heat, 'fresh trigger pull fires the selected frame');
controls.trigger = false;
assert.equal(gear.cycleFrame(-1, 'pad').id, 'kestrel');
assert.equal(gear.heat, FRAMES.find((f) => f.id === 'helion').heat, 'swapping does not clear heat');
assert.equal(gear.bolts.find((b) => b.life > 0).shot.frame.id, 'helion', 'in-flight shots retain their frame');

// 5. Resonance Grenade launches, bounces/flies, detonates with element AoE, and triggers cooldown
reset();
equipFrame(pack, 'kestrel');
a.pos.set(0, 2, -6);
camera.position.set(0, 2.5, 0);
camera.lookAt(0, 2, -6);
assert.equal(gear.throwGrenade(), true, 'grenade throws');
assert.equal(gear.throwGrenade(), false, 'grenade respects cooldown');
for (let i = 0; i < 80; i++) gear._stepGrenade(1 / 60);
assert.equal(gear.grenadeState.active, false, 'grenade detonates');
assert.ok(a.hp < 500, 'grenade damages enemy in blast radius');
assert.ok(a.cryoT > 0, 'cryo-equipped grenade applies cryo chill');

console.log('weaponsWave2 tests passed');
