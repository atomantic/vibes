// Pilot builds across old saves, contested decisions and actual suit systems.
import assert from 'node:assert/strict';
import { mockLocalStorage, registerThreeLoader } from './helpers.mjs';
import { Codex, CREW_LOGS, MILESTONES, ZONE_TITLES } from '../src/codex.js';
import { Pack, GEAR, UPGRADES } from '../src/inventory.js';
import { CACHES } from '../src/gearSites.js';
import { HULL_NODE_IDS, SONGS } from '../src/worldData.js';
import {
  computePilotProgress, computeSkillMods, refundSkill, respecSkills, skillState, unlockSkill,
} from '../src/skills.js';

registerThreeLoader();
const THREE = await import('three');
const { Gear } = await import('../src/gear.js');
const { Controls } = await import('../src/controls.js');
const { Deposits } = await import('../src/deposits.js');
const { Wardens } = await import('../src/wardens.js');
const { BIO_SPECIES, VisorScanner } = await import('../src/visorScan.js');
const key = 'solistation-codex-v1';
const tab = () => new Codex({ listen: false });
const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-8, `${value} ≠ ${expected}`);
function learn(codex, ...ids) {
  for (const id of ids) assert.equal(unlockSkill(codex, id), true, id);
}

// A held-over tab cannot spend the same point, remove a prerequisite or
// revive a child after another tab has cleared the tree.
{
  mockLocalStorage();
  const first = tab(), stale = tab();
  learn(first, 'van_plating');
  assert.equal(unlockSkill(stale, 'sur_servos'), false);
  assert.deepEqual([...stale.skills], ['van_plating']);
  first.unlockMilestone('drone');
  first.unlockMilestone('mining');
  learn(first, 'van_relay');
  assert.equal(refundSkill(stale, 'van_plating'), false);
  assert.equal(respecSkills(first), true);
  assert.equal(unlockSkill(stale, 'van_relay'), false);
  assert.deepEqual([...tab().skills], []);
  assert.equal(computePilotProgress(tab()).availablePoints, 2);
}

// Storage events are asynchronous. A purchase made just after another
// tab erased or replaced the expedition must not land in the new build.
{
  const storage = mockLocalStorage();
  const first = tab();
  learn(first, 'van_plating');
  const stale = tab();
  first.reset();
  assert.equal(unlockSkill(stale, 'sur_servos'), false);
  assert.equal(storage.has(key), false);
  learn(first, 'van_plating');
  const previous = tab();
  first.reset();
  learn(first, 'van_plating');
  assert.equal(respecSkills(previous), false);
  assert.deepEqual([...tab().skills], ['van_plating']);
}

function withFailure(method, action) {
  const original = globalThis.localStorage;
  globalThis.localStorage = { ...original, [method]() { throw new Error('offline'); } };
  try { action(); } finally { globalThis.localStorage = original; }
}

for (const method of ['getItem', 'setItem']) {
  // Failed writes and unverifiable reads are both retried. A rejected replay
  // should drop the stale modifier and leave the newer allocation untouched.
  mockLocalStorage();
  const local = tab(), remote = tab(), conflicts = [];
  local.onMutationConflict = ({ count }) => conflicts.push(count);
  withFailure(method, () => learn(local, 'van_plating'));
  assert.equal(computeSkillMods(local).shieldBonus, 35);
  assert.equal(tab().skills.size, 0);
  learn(remote, 'sur_servos');
  local.flush();
  assert.deepEqual(conflicts, [1]);
  assert.deepEqual([...local.skills], ['sur_servos']);
  assert.equal(computeSkillMods(local).shieldBonus, 0);
  assert.deepEqual([...tab().skills], ['sur_servos']);

  // A valid refund and reallocation replay in order over an unrelated save.
  withFailure(method, () => {
    assert.equal(refundSkill(local, 'sur_servos'), true);
    learn(local, 'res_visor');
  });
  remote.recordBioScan('strider');
  remote.flush();
  assert.equal(local.flush(), true);
  const recovered = tab();
  assert.deepEqual([...recovered.skills], ['res_visor']);
  assert.ok(recovered.scannedBio.has('strider'));
  assert.deepEqual(conflicts, [1]);

  // An erased expedition has no points to refund into the new one.
  withFailure(method, () => assert.equal(refundSkill(local, 'res_visor'), true));
  recovered.reset();
  learn(recovered, 'res_visor');
  local.flush();
  assert.deepEqual([...tab().skills], ['res_visor']);
  assert.equal(local.scannedBio.size, 0);

  // Replaying a previously requested wipe cannot clear a different branch.
  withFailure(method, () => assert.equal(respecSkills(local), true));
  assert.equal(respecSkills(recovered), true);
  learn(recovered, 'sur_servos');
  local.flush();
  assert.deepEqual([...tab().skills], ['sur_servos']);
}

// Original 12-node save, before alternate paths and expedition IDs. A
// completed survey earns the final three points but cannot buy everything.
const oldSkills = [
  'van_plating', 'van_bolts', 'van_siphon', 'van_lance',
  'sur_servos', 'sur_thrusters', 'sur_phase', 'sur_grapple',
  'res_visor', 'res_mining', 'res_yield', 'res_choir',
];
const veteran = {
  skills: oldSkills, milestones: Object.keys(MILESTONES), zones: Object.keys(ZONE_TITLES),
  logs: Object.keys(CREW_LOGS), caches: CACHES.map((c) => c.id), gear: Object.keys(GEAR),
  upgrades: Object.keys(UPGRADES), songs: SONGS.map((s) => s.id), hullNodes: HULL_NODE_IDS,
  scannedBio: Object.keys(BIO_SPECIES), gates: [0, 1, 2, 3, 4, 5], wreckSalvaged: true,
  crystals: Array.from({ length: 32 }, (_, i) => i), pack: { ferrite: 13 },
  armory: { equipped: 'ibis', finds: ['ibis'] },
};
{
  mockLocalStorage().set(key, JSON.stringify(veteran));
  const pilot = tab();
  assert.deepEqual([...pilot.skills], oldSkills);
  const p = computePilotProgress(pilot);
  assert.ok(p.xp > 10050, 'even one full bar beyond level 15 never grants another point');
  assert.deepEqual([p.level, p.xpInLevel, p.xpForNext, p.spentPoints, p.availablePoints], [15, 0, 0, 12, 3]);
  learn(pilot, 'van_relay', 'van_guard', 'sur_launch');
  assert.equal(unlockSkill(pilot, 'sur_ramjet'), false);
  const other = tab();
  assert.equal(refundSkill(pilot, 'van_siphon'), true, 'alternate route sustains the lance');
  assert.equal(refundSkill(other, 'van_guard'), false, 'another tab cannot cut the last route');
  learn(pilot, 'sur_ramjet');
  const copy = tab();
  assert.equal(computeSkillMods(copy).lanceDmgMul, 1.45);
  assert.equal(computeSkillMods(copy).siphonShield, 0);
  assert.equal(skillState(copy, 'res_vent'), 'need-sp');
  assert.equal(respecSkills(copy), true);
  const reset = tab();
  assert.equal(computePilotProgress(reset).availablePoints, 15);
  assert.equal(computePilotProgress(reset).xp, p.xp);
  assert.equal(reset.armory.equipped, 'ibis');
  assert.equal(reset.pack.ferrite, 13);
  assert.deepEqual([...reset.upgrades], veteran.upgrades);
}

// Unknown entries from a newer save are inert and survive a full respec.
{
  mockLocalStorage().set(key, JSON.stringify({ skills: ['future-node', 'constructor'] }));
  const pilot = tab();
  assert.equal(skillState(pilot, 'constructor'), 'unknown');
  learn(pilot, 'sur_servos');
  assert.equal(respecSkills(pilot), true);
  assert.deepEqual([...tab().skills], ['future-node', 'constructor']);
  assert.equal(respecSkills(pilot), false);
}

// Simulate the upgraded suit on level ground. Only DOM bindings, rendering
// and audio are absent. Purchases and refunds refresh the mounted gear.
globalThis.matchMedia = () => ({ matches: false });
class FieldControls extends Controls {
  _bind() {}
}
function fieldControls() {
  const controls = new FieldControls(new THREE.PerspectiveCamera(), null, {
    allowed: [{ all: true, y: 0, zone: 'outdoors' }], obstacles: [],
    start: { pos: new THREE.Vector3(), pitch: 0, yaw: 0 },
    cinematic: [[0, 0, 0, 0, 0], [1, 0, 0, 0, 0]],
  });
  controls.exoAllowed = controls.jetAllowed = true;
  return controls;
}
mockLocalStorage().set(key, JSON.stringify({
  ...veteran, scannedBio: [], skills: [], upgrades: veteran.upgrades.filter(id => id !== 'weave'),
  pack: { quartz: 60, core: 2 },
}));
const pilot = tab(), pack = new Pack(pilot);
const controls = fieldControls(), scene = new THREE.Scene(), ground = () => 0;
const outside = { crystals: [], boulders: [], blockers: [], mesaTop: () => undefined };
const mats = {};
for (const name of ['shipHullDark', 'rust', 'suitWhite', 'screenBody', 'dark', 'shipTeal', 'hullDark', 'crystalCyan', 'hull', 'wall2', 'frame', 'sungold', 'rock']) {
  mats[name] = new THREE.MeshBasicMaterial();
}
const gear = new Gear(scene, {
  pack, controls, camera: controls.camera, outside, ground, mats, solids: [],
  deposits: new Deposits(scene, { mats, outside, ground }),
  wardens: new Wardens(scene, { mats, surfaceAt: ground, on: {} }),
  hud: { refresh() {}, update() {}, hurt() {} }, sound: { play() {} }, on: {}, flash() {},
});
pilot.onChange = () => gear.refresh();
const tick = () => gear.update(1 / 60, 1, { allowed: true, visible: false });

// No pause-menu healing. Shield Weave still adds its one-time capacity gain.
gear.hurt(90);
for (let i = 0; i < 3; i++) {
  learn(pilot, 'van_plating');
  near(gear.shield, 13.5);
  assert.equal(refundSkill(pilot, 'van_plating'), true);
  near(gear.shield, 10);
}
assert.ok(pack.build('weave'));
near(gear.shield, 85);
learn(pilot, 'van_plating', 'van_relay', 'van_guard', 'van_lance');
assert.equal(gear.shieldMax, 210);
near(gear.shield, 102);
gear.sinceHit = 3.48;
tick();
near(gear.shield, 102);
tick();
near(gear.shield, 102 + 31.2 / 60);
assert.equal(respecSkills(pilot), true);
assert.equal(gear.shieldMax, 175);
const damaged = gear.shield;
tick();
near(gear.shield, damaged);

// Both tools use the same vent threshold, including the HUD ready state.
learn(pilot, 'res_visor', 'res_vent');
for (const tool of ['blaster', 'multitool']) {
  gear.select(tool);
  gear.heat = 0.279;
  tick();
  assert.equal(gear.canVent, false);
  assert.equal(gear.thermalVent(), false);
  gear.heat = 0.29;
  tick();
  assert.equal(gear.canVent, true);
  assert.equal(gear.thermalVent(), true);
  gear._stepVent(0.95);
  assert.equal(gear.heat, 0);
}
learn(pilot, 'res_pulse', 'res_choir');
const scanner = new VisorScanner({ pack, codex: pilot, onComplete: () => gear.scanSurge() });
const target = {
  active: true, origin: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, -1),
  fauna: { herd: { members: [{ pos: new THREE.Vector3(0, 0, -10) }] } },
};
gear.heat = 1;
gear.jammed = true;
gear._overclockT = 0;
scanner.update(1.2, target);
assert.ok(pilot.scannedBio.has('strider'));
assert.deepEqual([gear.heat, gear.jammed, gear._overclockT], [0, false, 3.5]);
gear.heat = 0.4;
gear._overclockT = 0;
scanner.reset();
scanner.update(1.2, target);
assert.deepEqual([gear.heat, gear._overclockT], [0.4, 0], 'already paid scan never procs twice');
tick();
near(gear.heat, 0.4 - 1.3 / (60 * 2.4));
assert.equal(respecSkills(pilot), true);
assert.equal(gear.thermalVent(), false);
tick();
near(gear.heat, 0.4 - 2.3 / (60 * 2.4));

// Spring Heel modifies real takeoff velocity, including crafted nozzles.
function launchSpeed() {
  const c = fieldControls();
  c.launchMul = controls.launchMul;
  c.exoPower = controls.exoPower;
  c.keys.add('KeyW');
  c.keys.add('KeyC');
  c.jumpQueued = true;
  c.update(1 / 60);
  assert.equal(c.parkourMove, 'SLIDE JUMP');
  return -c.vel.z;
}
learn(pilot, 'sur_servos', 'sur_thrusters', 'sur_phase');
near(controls.jetBurn, 8.64);
near(controls.dashRecharge, 0.665);
const baseLaunch = launchSpeed();
learn(pilot, 'sur_launch', 'sur_ramjet', 'sur_grapple');
near(launchSpeed(), 1.2 * baseLaunch);
assert.equal(gear.hookRange, 95);
controls.jetFuel = 0.8;
assert.equal(gear.recoverDashFuel(false), false, 'ground dash earns no fuel');
controls.jetAllowed = false;
assert.equal(gear.recoverDashFuel(true), false, 'no free fuel before finding the jetpack');
controls.jetAllowed = true;
assert.equal(gear.recoverDashFuel(true), true);
near(controls.jetFuel, 0.92);
assert.equal(gear.recoverDashFuel(true), true);
assert.equal(controls.jetFuel, 1);
assert.equal(gear.recoverDashFuel(true), false, 'no reward prompt when already full');
assert.equal(respecSkills(pilot), true);
controls.jetFuel = 0.5;
assert.equal(gear.recoverDashFuel(true), false);
near(controls.jetBurn, 6.4);
near(controls.dashRecharge, 0.95);
assert.equal(gear.hookRange, 80);
assert.equal(controls.launchMul, 1);

// Vault fire requires Mirror Guard. An ordinary raid counter is still free.
controls.dashQueued = true;
controls.update(1 / 60);
assert.equal(gear.takeWardenHit(10), true);
assert.equal(gear.takeRaidHit(10), false);
for (let i = 0; i < 20; i++) controls.update(1 / 60);
learn(pilot, 'van_plating', 'van_relay', 'van_guard');
gear._overclockT = 0;
const shield = gear.shield;
controls.dashQueued = true;
controls.update(1 / 60);
assert.equal(gear.takeWardenHit(10), false);
assert.equal(gear.shield, shield);
assert.equal(gear._overclockT, 2);
assert.equal(gear.takeWardenHit(10), true, 'a parry only protects against one hit');
near(gear.shield, shield - 10);

console.log('pilot builds: save conflicts, recovery, capstones, crafting, combat and movement passed');
