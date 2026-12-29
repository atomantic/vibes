// Play each raid tell from both sides of the timing window, using the real
// aim queries and projectile sweeps. All deadlines are simulation steps.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const { Vector3, Matrix4, Quaternion, PerspectiveCamera } = await import('three');
const { FrontierEncounters } = await import('../src/encounters.js');
const { Gear } = await import('../src/gear.js');
const { FRAMES } = await import('../src/armory.js');
const { WorldEvents } = await import('../src/worldEvents.js');
const { Controls } = await import('../src/controls.js');

const v = (...args) => new Vector3(...args);
const events = [];
const anchor = v();
let wall = false, ridge = false, wallZ = -3;
const encounter = new FrontierEncounters(null, {
  ground: (x, z) => ridge && z > -3.15 && z < -2.3 ? 5 : 0,
  cover: (origin, dir, length) => wall && origin.z < wallZ && origin.z + length * dir.z >= wallZ ? { t: wallZ - origin.z } : null,
  onEvent: (kind) => events.push(kind),
});
const tick = (n, enabled = true) => {
  for (let i = 0; i < n; i++) encounter.update(1 / 60, i / 60, { anchor, enabled });
};
function setUp(type, dist = type === 'goliath' ? 17 : 5) {
  encounter.reset();
  anchor.set(0, 0, 0);
  wall = ridge = false;
  encounter.spawnRaid(anchor, { immediate: true, wave: 3, allowNearOutpost: true });
  const foe = encounter.foes.find((f) => f.type === type);
  encounter.foes = [foe];
  encounter.barrels.length = 0;
  foe.pos.set(0, 0, -dist);
  foe.attackCool = 0;
  events.length = 0;
  return foe;
}

for (const type of ['jackal', 'stalker', 'goliath']) {
  const f = setUp(type);
  tick(1);
  assert.deepEqual(events, ['charge'], type);
  assert.match(encounter.getHudState().label, /DODGE OR SHOOT THE CORE/);
  assert.equal(encounter.rings.count, 3);
  assert.equal(encounter.rayMesh.count, 1);
  const held = f.charge;
  encounter.update(0, 100, { enabled: true, anchor });
  assert.equal(f.charge, held, 'pause holds the telegraph and attack clock');
  tick(Math.floor(f.spec.windup * 60) - 2);
  assert.deepEqual(events, ['charge'], 'the target has a full tell to react');
  tick(60);
  assert.deepEqual(events, ['charge', 'hitPlayer'], 'standing still takes one hit');
  assert.equal(encounter.rayMesh.count, 0);

  const hunter = setUp(type);
  tick(5);
  const lock = hunter.target.clone();
  anchor.x += 4;
  tick(94);
  assert.deepEqual(hunter.target, lock, 'committed attacks never follow a dodge');
  assert.ok(!events.includes('hitPlayer'), 'sidestep clears the strike');

  setUp(type);
  tick(10);
  wall = true;
  tick(120);
  assert.ok(!events.includes('hitPlayer'), 'new cover cancels a committed attack');
  setUp(type);
  ridge = true;
  tick(10);
  assert.ok(!events.includes('charge'), 'the pack needs line of sight to start');

  const aim = setUp(type);
  tick(24);
  const eye = encounter.eye(aim, v());
  const matrix = new Matrix4();
  encounter.coreMesh.getMatrixAt(0, matrix);
  assert.ok(v().setFromMatrixPosition(matrix).distanceTo(eye) < 1e-5, 'the critical point follows the rendered core');
  const origin = v(0, 1.57, 0);
  const dir = eye.clone().sub(origin).normalize();
  const hit = encounter.hit(origin, dir, 60);
  assert.ok(hit.crit && hit.foe === aim, 'a shot to the visible optic always crits');
  assert.equal(encounter.hit(origin, dir, hit.t - 0.001), null, 'cover right in front of the optic blocks shots');
  const inside = encounter.hit(eye, dir, 0.1);
  assert.ok(inside.crit && inside.t === 0);
  encounter.damage(aim, 1);
  assert.ok(aim.charge > 0, 'body hits do not cancel windup');
  encounter.damage(aim, 10, { crit: hit.crit });
  encounter.damage(aim, 10, { crit: true });
  tick(70);
  assert.ok(aim.stagger > 0);
  assert.deepEqual(events, ['charge', 'interrupt'], 'one counter per volley, no strike');
  assert.equal(encounter.rings.count, 0, 'strike markers and pulse expire');
}

setUp('stalker');
anchor.y = 8;
tick(70);
assert.ok(!events.includes('hitPlayer'), 'melee cannot reach a jetpacking pilot');
setUp('goliath');
tick(80);
assert.ok(encounter.bolts.some((b) => b.life > 0), 'mortar in flight');
wall = true;
tick(70);
assert.ok(!events.includes('hitPlayer'), 'a fired bolt stops at cover');

setUp('goliath');
tick(80);
wallZ = -0.38;
wall = true;
tick(70);
assert.ok(!events.includes('hitPlayer'), 'a pilot pressed against cover remains protected');
wallZ = -3;

const camera = new PerspectiveCamera(90, 1);
const charging = setUp('goliath');
tick(13);
camera.position.y = encounter.eye(charging, v()).y;
const label = () => encounter.getHudState(camera).label;
assert.match(label(), /SHOOT/);
camera.rotation.y = Math.PI;
assert.match(label(), /BEHIND/);
camera.rotation.y = -Math.PI / 2;
assert.match(label(), /LEFT/);
camera.rotation.y = Math.PI / 2;
assert.match(label(), /RIGHT/);
camera.rotation.y = 0.75;
assert.match(label(), /RIGHT/, 'small edge crossings do not flap the warning');
camera.rotation.y = 0.63;
assert.match(label(), /SHOOT/);

setUp('jackal');
tick(30);
tick(45, false);
assert.deepEqual(events, ['charge'], 'leaving combat cancels attacks already charging');
assert.equal(encounter.rayMesh.count, 0);
encounter.reset();
encounter.cooldown = 0;
encounter.update(1, 0, { enabled: true, anchor, baseCount: 4 });
assert.equal(encounter.getHudState(), null, 'even a developed base cannot start a raid inside the outpost');
encounter.reducedMotion = true;
setUp('jackal');
tick(12);
assert.equal(encounter.rings.count, 2, 'reduced motion keeps the boundary and core, omits the moving ring');
encounter.reset();
assert.equal(encounter.rings.count + encounter.coreMesh.count + encounter.rayMesh.count, 0);
encounter.reducedMotion = false;

const last = setUp('stalker');
tick(10);
encounter.damage(last, 200, { crit: true });
tick(1);
assert.deepEqual(events, ['charge', 'interrupt', 'kill', 'waveClear'], 'one kill and one reward on a lethal counter');
assert.ok(encounter.scrap.count > 0 && encounter.orbs.some((o) => o.active), 'destroyed shell and salvage separate');
tick(40);
assert.equal(encounter.scrap.count, 0, 'debris is short-lived');
assert.equal(encounter.getHudState(), null);

const gun = Object.assign(Object.create(Gear.prototype), {
  allowed: true, paused: false, tool: 'blaster', _aimT: 0, _cool: 0, _kick: 0, heat: 0, boltDamage: 20,
  camera: { position: v(0, 1.55, 0) }, _tip: v(0.24, 1.33, -0.56), _dir: v(), _at: v(), _v: v(), _w: v(),
  _m: new Matrix4(), _q: new Quaternion(), _s: v(), surfaceAt: () => 0, encounters: encounter,
  wardens: { hit: () => null }, deposits: { hit: () => null }, sound: { play() {} }, hud: { hitMark() {} },
  bolts: [{ life: 0, pos: v(), dir: v() }], boltMesh: { setMatrixAt() {}, instanceMatrix: {} },
});
for (const type of ['jackal', 'stalker', 'goliath']) {
  const f = setUp(type, 4.8);
  tick(12);
  gun._dir.subVectors(encounter.eye(f, v()), gun.camera.position).normalize();
  gun._findAim(1);
  assert.ok(gun.aim?.raider === f && gun.aim.core && gun.aim.charging, 'aim labels a charging core');
  gun._cool = 0;
  gun._shoot();
  for (let i = 0; i < 12; i++) gun._stepBolts(1 / 120);
  assert.ok(f.stagger > 0, 'the physical off-axis muzzle converges on a centred core at close range');
  gun._findAim(1);
  assert.equal(gun.aim?.stagger, true, 'aim reports the stun after a core break');
  gun.cover = () => ({ t: 1.5 });
  gun._findAim(1);
  assert.equal(gun.aim, null, 'raiders do not show through cover');
  delete gun.cover;
}
const target = setUp('goliath', 8);
tick(5);
const eye = encounter.eye(target, v());
const dir = eye.clone().sub(gun.camera.position).normalize();
gun._dir.copy(eye).add(v(0.61, 0, 0)).sub(gun.camera.position).normalize();
assert.equal(encounter.hit(gun.camera.position, gun._dir, 60)?.crit, false);
const unassisted = gun._dir.clone();
for (const x of [2.53, -2.18]) {
  const geode = Object.assign(Object.create(WorldEvents.prototype), {
    active: { kind: 'geode', pos: v(x, 0.8, -4) },
  });
  assert.equal(Boolean(geode.hitGeodeRay(gun.camera.position, unassisted, 7)), x > 0);
  assert.equal(Boolean(geode.hitGeodeRay(gun.camera.position, dir, 7)), x < 0);
  gun.worldEvents = geode;
  gun._assistAim();
  assert.deepEqual(gun._dir, unassisted, 'assist cannot drag the reticle off or onto a nearer geode');
}
gun.worldEvents = null;
gun._assistAim();
assert.ok(gun._dir.distanceTo(dir) < 1e-6, 'touch and pad help a near miss on a charging core');
gun._dir.set(0, 0, -1);
gun._assistAim();
assert.deepEqual(gun._dir, v(0, 0, -1), 'a deliberate body shot stays where the pilot aimed');
const barrel = { active: true, pos: v(0, 0, -3) };
encounter.barrels.push(barrel);
gun._dir.subVectors(barrel.pos.clone().add(v(0, 0.68, 0)), gun.camera.position).normalize();
gun._findAim(1);
assert.equal(gun.aim.barrel, barrel, 'the nearest canister advertises its blast');

for (const [flow, core, damage] of [[0, true, 30], [5, true, 42], [5, false, 20]]) {
  const jackal = setUp('jackal');
  gun.controls = { parkourFlow: flow };
  const bolt = { pos: v(0, core ? 0.95 : 0.5, 0), dir: v(0, 0, -1) };
  const shot = { frame: FRAMES[0], damage: 20 };
  assert.equal(gun._sweepBolt(bolt, shot, 10), false);
  assert.equal(jackal.maxHp - jackal.hp, damage, 'Flow boosts only the critical bolt');
  assert.equal(shot.damage, 20, 'other pellets keep their original damage');
}

const controls = Object.assign(Object.create(Controls.prototype), {
  obstacles: [{ zone: 'outdoors', x: 106.5, z: -90, r: 0.95, y0: -1, y1: 4 }], floorAt: () => 0,
});
gun.controls = controls;
const raid = new FrontierEncounters(null, {
  isClear: (x, z) => controls.free(x, z, 3.5),
  cover: (origin, dir, distance) => gun.cover(origin, dir, distance),
  onEvent: (ev) => events.push(ev),
});
const random = Math.random;
try {
  Math.random = () => 0;
  anchor.set(70, 0, -90);
  assert.ok(raid.isClear(102, -90) && !raid.isClear(106.5, -90));
  raid.spawnRaid(anchor, { immediate: true });
  assert.equal(raid.foes.length, 3);
  for (const { pos } of [...raid.foes, ...raid.barrels]) {
    assert.ok(raid.isClear(pos.x, pos.z), 'check the deployed formation, not only the pod');
  }
  for (const f of raid.foes.slice(1)) raid.damage(f, 500);
  events.length = 0;
  for (let i = 0; i < 360; i++) raid.update(1 / 60, i / 60, { anchor, enabled: true });
  assert.ok(events.includes('hitPlayer'), 'the displaced Jackal can approach and attack');
  raid.reset();
  const isClear = raid.isClear;
  let probes = 0;
  raid.isClear = () => { probes++; return false; };
  raid.spawnRaid(anchor, { immediate: true });
  assert.equal(raid.foes.length, 0, 'no unvalidated fallback for a blocked drop site');
  assert.ok(probes > 0 && probes <= 32, 'bounded site search');
  assert.equal(raid.wave, 0);
  raid.isClear = (x, z) => x === 102 && z === -90;
  raid.spawnRaid(anchor, { immediate: true });
  assert.equal(raid.active, false, 'a clear centre alone cannot start a wave');
  assert.equal(raid.foes.length + raid.barrels.length, 0);
  assert.equal(raid.wave, 0);
  raid.isClear = isClear;
  raid.spawnRaid(anchor);
  assert.equal(raid.getHudState().wave, 1);
  raid.isClear = () => false;
  raid.update(0.9, 1, { anchor, enabled: true });
  assert.equal(raid.getHudState(), null, 'new obstacles during descent can abort deployment');
  assert.equal(raid.wave, 0);
  raid.isClear = isClear;
  Math.random = () => 0.75;
  anchor.set(0, 0, -56);
  raid.spawnRaid(anchor, { immediate: true });
  for (let i = 0; i < 60; i++) raid.update(1 / 60, i / 60, { anchor, enabled: true });
  events.length = 0;
  const foe = raid.foes[0];
  const beforeRetreat = foe.pos.clone();
  anchor.z = -44;
  raid.update(0.5, 2, { anchor, enabled: true });
  assert.ok(foe.pos.distanceTo(anchor) > beforeRetreat.distanceTo(anchor), 'hunters leave the outpost perimeter');
  assert.equal(raid.getHudState(), null);
  assert.deepEqual(raid.getTargets(), []);
  const aim = raid.eye(foe, v()).sub(anchor).normalize();
  assert.equal(raid.hit(anchor, aim, 90)?.foe, undefined);
  assert.equal(raid.damage(foe, 500), 0);
  assert.equal(raid.shatterNear(foe.pos, 50, 500, { element: 'void' }), 0);
  anchor.z = -56;
  raid.update(0.1, 2.1, { anchor, enabled: true });
  assert.equal(raid.getTargets().length, 3, 'briefly crossing the boundary preserves the raid');
  anchor.z = -44;
  for (let i = 0; i < 360; i++) raid.update(1 / 60, i / 60, { anchor, enabled: true });
  assert.equal(raid.active, false);
  assert.equal(raid.foes.length, 0);
  assert.ok(!events.some((ev) => ['hitPlayer', 'kill', 'waveClear'].includes(ev)), 'no free kills or clear reward at the outpost');
} finally {
  Math.random = random;
}

const pulled = setUp('jackal', 100);
encounter.ground = (x) => x >= 3 && x <= 8 ? 5 : 0;
encounter.shatterNear(v(5.5, 5.25, -100), 8.5, 48, { element: 'void' });
assert.ok(pulled.pos.x > 0 && pulled.pos.x < 3, 'void pull stops short of the mesa wall');
assert.equal(pulled.pos.y, encounter.ground(pulled.pos.x, pulled.pos.z));
anchor.set(0, 0, -95);
tick(120);
assert.ok(events.includes('hitPlayer'), 'the pulled Jackal remains able to attack');
const narrow = setUp('jackal', 100);
encounter.ground = (x) => x >= 1 && x <= 2 ? 5 : 0;
encounter.shatterNear(v(5.5, 0, -100), 8.5, 48, { element: 'void' });
assert.ok(narrow.pos.x > 0 && narrow.pos.x < 1, 'a pull cannot skip a ridge between two clear endpoints');
console.log('raid counters: committed strikes, projectile cover, eye hits, HUD, pause and safe retreat passed');
