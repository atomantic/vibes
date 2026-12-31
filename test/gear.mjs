// Unit tests for the field kit: the pack, the workbench, deposits, Wardens and
// the grappling hook's pull. No browser needed.
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();
const store = mockLocalStorage();
globalThis.matchMedia ??= () => ({ matches: false });
const THREE = await import('three');
const { Codex } = await import('../src/codex.js');
const { Pack, UPGRADES, STACK, ITEMS, GEAR } = await import('../src/inventory.js');
const { Deposits } = await import('../src/deposits.js');
const { Wardens, WARDEN_HP, WARDEN_BOSS_HP, WARDEN_CRIT_MULT, eyePos } = await import('../src/wardens.js');
const { Gear, BEAM_SWEET, beamHeatBonus } = await import('../src/gear.js');
const { Controls } = await import('../src/controls.js');
const { Builder } = await import('../src/builder.js');
const { CACHES, LOCKERS, VAULTS } = await import('../src/gearSites.js');
const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);

// --- Pack: stacks, slots, capacity, building, saving.
{
  const pack = new Pack(new Codex());
  let changes = 0;
  pack.onChange = () => changes++;
  assert.equal(pack.add('ferrite', 150), 150);
  assert.deepEqual(pack.slots.map((s) => s.n), [STACK, 50], 'a full stack spills into a new slot');
  assert.equal(pack.room('ferrite'), 50 + 6 * STACK);
  assert.equal(pack.add('ferrite', 10_000), 650, 'only what fits goes in');
  assert.equal(pack.add('quartz', 1), 0, 'no slot left for something new');
  pack.drop('ferrite', 700);
  assert.equal(pack.count('ferrite'), 100);
  assert.equal(pack.blocked('frame'), 'cost');
  assert.equal(pack.build('frame'), false);
  pack.add('quartz', 100);
  const slots = pack.capacity;
  assert.equal(pack.build('frame'), true);
  assert.equal(pack.capacity, slots + 6);
  assert.equal(pack.count('ferrite'), 100 - UPGRADES.frame.cost.ferrite);
  assert.equal(pack.build('frame'), false, 'never built or paid for twice');
  assert.equal(pack.blocked('lens'), 'gear', 'an upgrade waits for its tool');
  assert.equal(pack.grant('multitool'), true);
  assert.equal(pack.grant('multitool'), false);
  assert.deepEqual(pack.tools, ['multitool']);
  assert.equal(pack.open('pod-1'), true);
  assert.equal(pack.open('pod-1'), false);
  assert.ok(changes > 5);

  const again = new Codex(), copy = new Pack(again);
  assert.ok(copy.built('frame') && copy.has('multitool') && again.caches.has('pod-1'));
  assert.equal(copy.count('quartz'), 100 - UPGRADES.frame.cost.quartz, 'the pack survives a reload');
  again.reset();
  assert.ok(!copy.built('frame') && !copy.has('multitool') && copy.slots.length === 0 && again.caches.size === 0);
}
for (const u of Object.values(UPGRADES)) {
  assert.ok(!u.needs || GEAR[u.needs]);
  for (const item of Object.keys(u.cost)) assert.ok(ITEMS[item]);
}

// --- Saves from before the field kit: whoever had been outside keeps the jetpack.
// --- Saves with old seven-upgrade Tinkerer re-earn it once newer upgrades are built.
{
  const save = (zones) => { store.clear(); const c = new Codex(); for (const z of zones) c.visitZone(z); c.flush(); const k = [...store.keys()][0], d = JSON.parse(store.get(k)); delete d.gear; store.set(k, JSON.stringify(d)); return new Codex(); };
  assert.ok(save(['bay', 'outdoors']).gear.has('jetpack'));
  assert.ok(!save(['bay']).gear.has('jetpack'));
  store.clear();

  const legacy = new Codex();
  legacy.unlockMilestone('tinkerer');
  legacy.flush();
  const k = [...store.keys()][0], d = JSON.parse(store.get(k));
  d.upgrades = Object.keys(UPGRADES).filter((id) => id !== 'capacitor');
  store.set(k, JSON.stringify(d));
  const reloaded = new Codex();
  assert.ok(!reloaded.milestones.has('tinkerer'), 'seven-upgrade save clears Tinkerer until Harmonic Capacitor is built');
  d.upgrades = Object.keys(UPGRADES);
  store.set(k, JSON.stringify(d));
  assert.ok(new Codex().milestones.has('tinkerer'), 'eight-upgrade save keeps Tinkerer');
  store.clear();
}

// --- Sites: unique ids, one locker per piece of gear, and room to stand.
assert.equal(new Set([...CACHES, ...VAULTS].map((c) => c.id)).size, CACHES.length + VAULTS.length);
assert.deepEqual(LOCKERS.map((l) => l.gear).sort(), Object.keys(GEAR).sort());

// --- Deposits shrink inside the shared buffers and grow back once left alone.
const ground = () => 0;
const mat = () => new THREE.MeshBasicMaterial();
{
  const b = new Builder(), track = [], rock = { x: 20, z: 0, r: 2 };
  b.add(new THREE.BoxGeometry(1, 1, 1), mat());
  const m = mat();
  b.add(new THREE.BoxGeometry(1, 1, 1).translate(-9, 0, 0), m);
  b.add(new THREE.ConeGeometry(1, 3, 5).translate(20, 1, 0), m, { track });
  b.finish(new THREE.Scene());
  assert.equal(track.length, 2, 'one range in the surface and one in the ink');
  const before = track[0].attr.array.slice();
  const outside = { crystals: [], boulders: [{ track, x: 20, y: 0, z: 0, r: 2 }], blockers: [rock], mesaTop: () => undefined };
  const dep = new Deposits(new THREE.Scene(), { mats: { sungold: mat(), rock: mat() }, outside, ground });
  const at = new THREE.Vector3(), eye = new THREE.Vector3(12, 0.8, 0), dir = new THREE.Vector3(1, 0, 0);
  const d = dep.hit(eye, dir, 15, at);
  assert.equal(d.item, 'ferrite');
  assert.equal(dep.hit(eye, dir, 3, at), null, 'out of range');
  assert.equal(dep.hit(eye, dir.clone().negate(), 15, at), null, 'behind');
  assert.equal(dep.take(d, 5), 5);
  assert.ok(rock.r < 2 && track[0].attr.array.some((v, i) => v !== before[i]));
  for (let i = 0; i < track[0].start * 3; i++) assert.equal(track[0].attr.array[i], before[i], 'the neighbour in the buffer is untouched');
  assert.equal(dep.take(d, 1000), d.full - 5, 'never more than it held');
  assert.ok(rock.r < 0 && dep.hit(eye, dir, 15, at) === null && !dep.pristine);
  dep.update(300, { x: 15, z: 0 });
  assert.equal(d.left, 0, 'does not grow back in front of the player');
  dep.update(1, { x: 500, z: 0 });
  assert.ok(dep.pristine && rock.r === 2);
  track[0].attr.array.forEach((v, i) => near(v, before[i], 1e-5));
}

// --- Wardens: quiet until provoked, dangerous, beatable, and they let you go.
{
  const mats = { shipHullDark: mat(), rust: mat() }, log = [];
  const ward = new Wardens(new THREE.Scene(), {
    mats, surfaceAt: ground,
    on: { alert: () => log.push('alert'), warn: () => log.push('warn'), hit: (n) => log.push(n), down: () => log.push('down'), cleared: () => log.push('cleared') },
  });
  const v = VAULTS[0], target = new THREE.Vector3(v.x + 10, 0, v.z);
  let t = 0;
  const run = (secs, opts = {}) => { for (let i = 0; i < secs * 20; i++) { t += 0.05; ward.update(0.05, t, { target, exposed: true, visible: true, ...opts }); } };
  run(20);
  assert.deepEqual(log, ['warn'], 'visitors are warned once and left alone');
  assert.ok(ward.provoke(v.id) && ward.fighting);
  run(20);
  assert.ok(log.filter((e) => typeof e === 'number').length >= 2, 'standing still gets you hit');
  for (const w of ward.members) assert.ok([w.pos.x, w.pos.y, w.pos.z].every(Number.isFinite) && w.pos.y >= 1.7 - 1e-6);
  run(5, { exposed: false });
  assert.ok(!ward.fighting, 'they give up once the player is inside');
  const mine = ward.members.filter((w) => w.site.id === v.id), eye = new THREE.Vector3(v.x, 3, v.z + 30);
  const dir = mine[0].pos.clone().sub(eye).normalize();
  assert.ok(ward.hit(eye, dir, 60) && !ward.hit(eye, dir.clone().negate(), 60));
  for (const w of mine) ward.damage(w, WARDEN_HP);
  assert.equal(log.at(-1), 'cleared');
  assert.ok(!ward.fighting && !ward.provoke(v.id) && !ward.pristine);
  ward.reset();
  assert.ok(ward.pristine);
}

// --- Blaster: with the reticle on a Warden the shot lands, however fast it flies.
{
  const wardens = Object.create(Wardens.prototype), foe = { pos: new THREE.Vector3(), vel: new THREE.Vector3() };
  let hits = 0;
  Object.assign(wardens, { members: [foe], _v: new THREE.Vector3(), damage: () => hits++ });
  const v = () => new THREE.Vector3(), gun = Object.create(Gear.prototype);
  Object.assign(gun, {
    wardens, camera: { position: new THREE.Vector3(0, 1.6, 0) }, _tip: new THREE.Vector3(0.25, 1.3, -0.5), _dir: v(), _at: v(), _m: new THREE.Matrix4(), _q: new THREE.Quaternion(), _s: v(),
    bolts: Array.from({ length: 16 }, () => ({ life: 0, pos: v(), dir: v() })), boltMesh: { setMatrixAt() {}, instanceMatrix: {} },
    deposits: { hit: () => null }, surfaceAt: () => -1e3, sound: { play() {} }, hud: { hitMark() {} }, _burst() {}, heat: 0, boltDamage: 20,
  });
  const fast = [[13, 0, 0], [-9, 4, 9], [0, -3, 13], [0, 0, 0]];
  for (const vel of fast) {
    foe.pos.set(4, 6, -32);
    foe.vel.set(...vel);
    gun._cool = 0;
    gun._dir.subVectors(foe.pos, gun.camera.position).normalize();
    gun._shoot();
    for (let i = 0; i < 30; i++) { foe.pos.addScaledVector(foe.vel, 1 / 60); gun._stepBolts(1 / 60); }
  }
  assert.equal(hits, fast.length);
}

// --- Mining beam thermal sweet spot: cool is 1x, hot scales up to 1.5x.
{
  near(beamHeatBonus(0), 1);
  near(beamHeatBonus(BEAM_SWEET - 0.01), 1);
  near(beamHeatBonus(BEAM_SWEET), 1);
  assert.ok(beamHeatBonus(0.8) > 1.2 && beamHeatBonus(0.8) < 1.4);
  near(beamHeatBonus(1), 1.5);
  near(beamHeatBonus(1.5), 1.5);
}

// --- Warden eye weakpoint, charge interrupt, stagger and Harmonic Capacitor chain arc.
{
  const mats = { shipHullDark: mat(), rust: mat() };
  const ward = new Wardens(new THREE.Scene(), { mats, surfaceAt: ground, on: {} });
  const [w0, w1] = ward.members.filter((w) => w.site === ward.sites[0]);
  w0.pos.set(0, 4, -20); w0.yaw = 0; w0.charge = 0; w0.wait = 0.2;
  w1.pos.set(6, 4, -20); w1.yaw = 0; w1.charge = 0;
  const eye = eyePos(w0);
  near(eye.x, 0); near(eye.y, 4.02); near(eye.z, -19.38);

  // Shooting the glowing eye from the front is a critical hit.
  const frontOrigin = new THREE.Vector3(0, 4.02, -5);
  const frontDir = eye.clone().sub(frontOrigin).normalize();
  const frontHit = ward.hit(frontOrigin, frontDir, 60);
  assert.ok(frontHit && frontHit.warden === w0 && frontHit.crit === true, 'front eye shot crits');

  // Shooting from behind (not charging) is a body hit, not a crit.
  const backOrigin = new THREE.Vector3(0, 4, -35);
  const backDir = w0.pos.clone().sub(backOrigin).normalize();
  const backHit = ward.hit(backOrigin, backDir, 60);
  assert.ok(backHit && backHit.warden === w0 && backHit.crit === false, 'rear body shot does not crit');

  // Shooting while the Warden is charging is a critical interrupt even from behind.
  w0.charge = 0.6;
  const chargeHit = ward.hit(backOrigin, backDir, 60);
  assert.ok(chargeHit && chargeHit.crit === true, 'charging shot counts as critical interrupt');
  ward.damage(w0, 20, { crit: true });
  assert.equal(w0.charge, 0, 'critical hit interrupts charge');
  assert.ok(w0.wait >= 1.35 && w0.stagger > 0, 'critical hit delays shot and staggers');

  // nearestLiving finds the neighboring Warden within range.
  assert.equal(ward.nearestLiving(w0, 18), w1);
  assert.equal(ward.nearestLiving(w0, 4), null);

  // Blaster crit with Harmonic Capacitor deals crit damage, siphons shield, and arcs to neighbor.
  const pack = new Pack(new Codex({ persist: false }));
  pack.grant('blaster');
  pack.add('sungold', UPGRADES.capacitor.cost.sungold);
  pack.add('core', UPGRADES.capacitor.cost.core);
  assert.equal(pack.build('capacitor'), true);

  w0.hp = WARDEN_HP; w1.hp = WARDEN_HP; w0.charge = 0; w0.yaw = 0;
  const cues = [], marks = [];
  const v = () => new THREE.Vector3(), gun = Object.create(Gear.prototype);
  const arc = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 7, 1, true), new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0 }));
  arc.visible = false;
  Object.assign(gun, {
    wardens: ward, pack, shield: 60, shieldMax: 100, boltDamage: 20, _arcT: 0, arc,
    camera: { position: frontOrigin.clone() }, _tip: frontOrigin.clone(), _dir: frontDir.clone(),
    _at: v(), _w: v(), _m: new THREE.Matrix4(), _q: new THREE.Quaternion(), _s: v(),
    bolts: Array.from({ length: 16 }, () => ({ life: 0, pos: v(), dir: v() })),
    boltMesh: { setMatrixAt() {}, instanceMatrix: {} },
    deposits: { hit: () => null }, surfaceAt: () => -1e3,
    sound: { play(name) { cues.push(name); } },
    hud: { hitMark(crit) { marks.push(crit); } },
    _burst() {}, heat: 0, _cool: 0,
  });
  gun._shoot();
  for (let i = 0; i < 30; i++) gun._stepBolts(1 / 60);
  assert.equal(w0.hp, WARDEN_HP - Math.round(20 * WARDEN_CRIT_MULT), 'primary Warden takes crit damage');
  assert.equal(w1.hp, WARDEN_HP - Math.round(20 * 0.75), 'neighboring Warden takes chain arc damage');
  assert.equal(gun.shield, 78, 'Harmonic Capacitor restores 18 suit shield on crit');
  assert.ok(marks.includes(true), 'HUD receives critical hit marker');
  assert.ok(cues.includes('boltCrit') && cues.includes('arcChain'), `expected crit + arc cues, got ${cues.join(', ')}`);
  assert.equal(arc.visible, true, 'chain arc becomes visible on activation');
  near(arc.material.opacity, 0.9, 1e-6);

  // Regression: when the protruding eye and body center fall in consecutive
  // bolt steps (eye entry at 1.51 m, body center at 2.55 m vs 2.0 m sweep), the
  // swept segment still registers a critical eye hit on the first step and
  // restores a previously faded arc's opacity immediately.
  w0.hp = WARDEN_HP; w1.hp = WARDEN_HP; w0.dead = 0; w1.dead = 0; w0.charge = 0; w0.yaw = 0;
  arc.material.opacity = 0; arc.visible = false; gun._arcT = 0;
  gun.bolts[0].life = 1;
  gun.bolts[0].pos.set(0, 4.02, -17.45);
  gun.bolts[0].dir.set(0, 0, -1);
  gun._stepBolts(1 / 60);
  assert.equal(gun.bolts[0].life, 0, 'bolt hits on the first step');
  assert.equal(w0.hp, WARDEN_HP - Math.round(20 * WARDEN_CRIT_MULT), 'consecutive-step front eye shot still crits');
  assert.equal(w1.hp, WARDEN_HP - Math.round(20 * 0.75), 'consecutive-step crit still triggers capacitor arc');
  near(arc.material.opacity, 0.9, 1e-6);

  // Regression: two aligned eyes less than 0.42 m apart still select the nearer Warden.
  w0.pos.set(0, 4, -20); w0.yaw = 0; w0.dead = 0; w0.charge = 0;
  w1.pos.set(0, 4, -20.25); w1.yaw = 0; w1.dead = 0; w1.charge = 0;
  const stackedHit = ward.hit(frontOrigin, new THREE.Vector3(0, 0, -1), 60);
  assert.ok(stackedHit && stackedHit.warden === w0 && stackedHit.crit === true, 'nearer aligned eye wins over farther eye within 0.42 m');

  // Regression: a nearer Warden's body blocks a farther Warden's eye regardless
  // of member iteration order (body entry distance vs eye entry distance).
  const dirZ = new THREE.Vector3(0, 0, -1);
  w0.pos.set(0, 4, -20); w0.yaw = Math.PI; w0.dead = 0; w0.charge = 0; // body entry at z = -19.05
  w1.pos.set(0, 4, -20.5); w1.yaw = 0; w1.dead = 0; w1.charge = 0; // eye entry at z = -19.46
  const bodyBlocksEye = ward.hit(frontOrigin, dirZ, 60);
  assert.ok(bodyBlocksEye && bodyBlocksEye.warden === w0 && bodyBlocksEye.crit === false, 'nearer body blocks farther eye');
  w0.pos.set(0, 4, -20.5); w0.yaw = 0;
  w1.pos.set(0, 4, -20); w1.yaw = Math.PI;
  const reversedBodyBlocksEye = ward.hit(frontOrigin, dirZ, 60);
  assert.ok(reversedBodyBlocksEye && reversedBodyBlocksEye.warden === w1 && reversedBodyBlocksEye.crit === false, 'nearer body blocks farther eye even when visited second');

  // Regression: first-surface contact is consistent across both member order
  // and sweep length. On a grazing path where the body shell is struck before
  // the eye, both a short sweep ending between contacts and a longer sweep
  // register a non-critical body hit (never awarding an out-of-range eye crit),
  // and an overlapping Warden's body between them loses in both member orders.
  const grazeOrigin = new THREE.Vector3(0.4, 4.02, -5);
  const bodyEntry = 15 - Math.sqrt(0.95 ** 2 - (0.4 ** 2 + 0.02 ** 2)); // ~14.139 m
  const eyeEntry = 14.38 - Math.sqrt(0.42 ** 2 - 0.4 ** 2); // ~14.252 m
  const competeEntry = 15.06 - Math.sqrt(0.95 ** 2 - (0.4 ** 2 + 0.02 ** 2)); // ~14.199 m
  assert.ok(bodyEntry < competeEntry && competeEntry < eyeEntry, 'competing body sits strictly between body and eye entries');
  assert.ok(bodyEntry < 14.2 && 14.2 < eyeEntry, 'short sweep ends strictly between body and eye entries');

  w0.pos.set(0, 4, -20); w0.yaw = 0; w0.dead = 0; w0.charge = 0;
  w1.pos.set(0, 4, -20.06); w1.yaw = Math.PI; w1.dead = 0; w1.charge = 0;
  const grazeA = ward.hit(grazeOrigin, dirZ, 60);
  assert.ok(grazeA && grazeA.warden === w0 && grazeA.crit === false, 'grazing body-first shot selects front Warden when visited first');
  w0.pos.set(0, 4, -20.06); w0.yaw = Math.PI;
  w1.pos.set(0, 4, -20); w1.yaw = 0;
  const grazeB = ward.hit(grazeOrigin, dirZ, 60);
  assert.ok(grazeB && grazeB.warden === w1 && grazeB.crit === false, 'grazing body-first shot selects front Warden when visited second');

  w0.pos.set(0, 4, -20); w0.yaw = 0; w0.dead = 0; w0.charge = 0;
  w1.pos.set(20, 4, -20); w1.dead = 0;
  const grazeBetween = ward.hit(grazeOrigin, dirZ, 14.2);
  const grazeBeyond = ward.hit(grazeOrigin, dirZ, 60);
  assert.ok(grazeBetween && grazeBetween.warden === w0 && grazeBetween.crit === false, 'short sweep ending before eye registers body hit');
  assert.ok(grazeBeyond && grazeBeyond.warden === w0 && grazeBeyond.crit === false, 'longer sweep on same body-first path matches body hit');
  near(grazeBeyond.t, bodyEntry, 1e-3);

  // Equal entry distances (bolt starting inside overlapping body hitboxes,
  // t === 0 for both) break ties deterministically by Warden identity
  // regardless of member iteration order.
  w0.pos.set(0, 4, -20); w0.yaw = 0; w0.dead = 0; w0.charge = 0;
  w1.pos.set(0, 4, -20); w1.yaw = Math.PI; w1.dead = 0; w1.charge = 0;
  const insideOrigin = new THREE.Vector3(0, 4, -20);
  const tieA = ward.hit(insideOrigin, dirZ, 60);
  const savedOrder = ward.members.slice();
  ward.members.reverse();
  const tieB = ward.hit(insideOrigin, dirZ, 60);
  ward.members = savedOrder;
  assert.ok(tieA && tieB && tieA.warden === w0 && tieB.warden === w0 && tieA.t === 0 && tieB.t === 0, 'equal-distance tie selects the same Warden in both orders');

  // Eye impact bursts spawn at the exact eye entry contact point (never behind
  // the bolt origin at close range, and at eye entry on a direct front-eye hit).
  w0.pos.set(0, 4, -20); w0.yaw = 0; w0.hp = WARDEN_HP; w0.dead = 0; w0.charge = 0;
  w1.pos.set(20, 4, -20); w1.dead = 0;
  let burstAt = null;
  gun._burst = (at) => { if (!burstAt) burstAt = at.clone(); };
  gun.bolts[0].life = 1;
  gun.bolts[0].pos.set(0, 4.02, -18.7);
  gun.bolts[0].dir.set(0, 0, -1);
  gun._stepBolts(1 / 60);
  assert.ok(burstAt && burstAt.z <= -18.7, `impact sparks stay in front of bolt origin (z=${burstAt?.z})`);
  near(burstAt.z, -18.96, 1e-3);

  // On a body-first grazing shot, sparks spawn at the body entry contact point.
  w0.hp = WARDEN_HP; w0.dead = 0; burstAt = null;
  gun.bolts[0].life = 1;
  gun.bolts[0].pos.set(0.4, 4.02, -18);
  gun.bolts[0].dir.set(0, 0, -1);
  gun._stepBolts(1 / 60);
  near(burstAt.z, -5 - bodyEntry, 1e-3);

  // Regression: bolt step does not overshoot past `step` into a Warden, and a
  // nearer deposit along the same step absorbs the bolt before a Warden behind it.
  w0.pos.set(0, 4, -20); w0.yaw = 0; w0.hp = WARDEN_HP; w0.dead = 0; w0.charge = 0;
  let chipped = 0;
  gun.deposits = { hit: (o, d, range) => (range > 0.8 ? { item: 'ferrite', vault: null } : null) };
  gun._chip = () => { chipped++; };
  gun.bolts[0].life = 1;
  gun.bolts[0].pos.set(0, 4.02, -17.45); // eye entry at 1.51 m, deposit at 0.8 m
  gun.bolts[0].dir.set(0, 0, -1);
  gun._stepBolts(1 / 60);
  assert.equal(chipped, 1, 'nearer deposit absorbs the bolt before the Warden behind it');
  assert.equal(w0.hp, WARDEN_HP, 'Warden behind the nearer deposit takes no damage');
  gun.deposits = { hit: () => null };
  gun.bolts[0].life = 1;
  gun.bolts[0].pos.set(0, 4.02, -16.8); // eye entry at 2.16 m > 2.0 m step
  gun.bolts[0].dir.set(0, 0, -1);
  gun._stepBolts(1 / 60);
  assert.equal(w0.hp, WARDEN_HP, 'bolt does not hit a Warden beyond its current travel step');

  // Regression: terrain within the same bolt step blocks a Warden behind it,
  // even when terrain crossing (0.75 m) and Warden contact (0.78 m) fall
  // between the same two 0.4 m terrain samples (0.4 m and 0.8 m).
  gun.surfaceAt = (x, z) => (z <= -18.93 ? 20 : -10);
  gun.bolts[0].life = 1;
  gun.bolts[0].pos.set(0, 4.02, -18.18); // terrain at 0.75 m (z=-18.93), eye entry at 0.78 m (z=-18.96)
  gun.bolts[0].dir.set(0, 0, -1);
  gun._stepBolts(1 / 60);
  assert.equal(w0.hp, WARDEN_HP, 'sub-sample terrain crossing blocks Warden behind it');
  gun.surfaceAt = () => -10;

  // Regression: HUD aim telemetry and mining beam share target selection, so a
  // nearer deposit blocks both the HUD and the beam from hitting a Warden behind it.
  Object.assign(gun, { allowed: true, paused: false, tool: 'blaster', _aimT: 0, aim: null });
  gun.camera.position.set(0, 4, -5);
  gun._dir.set(0, 0, -1);
  gun.surfaceAt = (x, z) => (z < -10 && z > -14 ? 20 : -10);
  gun._findAim(0.1);
  assert.equal(gun.aim, null, 'Warden behind terrain does not appear on aim HUD');
  gun.surfaceAt = () => -10;
  const frontDep = { item: 'quartz', left: 30 };
  gun.deposits = { hit: (o, d, range) => (range > 5 ? frontDep : null), share: () => 0.75 };
  gun._aimT = 0;
  gun._findAim(0.1);
  assert.equal(gun.aim, null, 'Warden behind a nearer deposit does not appear on blaster aim HUD');
  gun.tool = 'multitool';
  gun._aimT = 0;
  gun._findAim(0.1);
  const mineTarget = gun._targetOnRay('multitool');
  assert.equal(gun.aim?.deposit, frontDep, 'multitool aim HUD selects nearer deposit');
  assert.equal(mineTarget.dep, frontDep, 'multitool beam selects the same nearer deposit');
  assert.equal(mineTarget.foe, null, 'multitool beam does not hit Warden behind nearer deposit');
  gun.tool = 'blaster';
  gun.deposits = { hit: () => null };
  gun._aimT = 0;
  gun._findAim(0.1);
  assert.equal(gun.aim?.warden, w0, 'unobstructed Warden appears on aim HUD');
}

// --- Frontier Yield: ore from a lode banks 35% more; the lode loses the base amount.
{
  const mine = (yieldMul, { n = 5, chips = 20, held = 0 } = {}) => {
    const pack = new Pack(new Codex({ persist: false })), ticker = [];
    if (held) { pack.add('quartz', held); pack.add('ferrite', 10_000); }
    const lode = { item: 'quartz', left: 500, vault: null }, gun = Object.create(Gear.prototype);
    Object.assign(gun, {
      pack, skillMods: { yieldMul }, _at: new THREE.Vector3(), _burst() {}, sound: { play() {} }, on: { milestone() {} },
      hud: { gain: (item, took) => ticker.push(took) },
      deposits: { take: (d, q) => { d.left -= q; return q; } },
    });
    for (let i = 0; i < chips; i++) gun._chip(lode, n);
    return { banked: pack.count('quartz') - held, shown: ticker.reduce((a, b) => a + b, 0), taken: 500 - lode.left };
  };
  assert.deepEqual(mine(1), { banked: 100, shown: 100, taken: 100 });
  assert.deepEqual(mine(1.35), { banked: 135, shown: 135, taken: 100 });
  assert.deepEqual(mine(1.35, { n: 2, chips: 50 }), { banked: 135, shown: 135, taken: 100 }, 'the fraction carries between small chips');
  assert.deepEqual(mine(1.35, { chips: 1, held: STACK - 3 }), { banked: 3, shown: 3, taken: 5 }, 'a full pack caps the bonus');
}

// --- The grappling hook pulls a walker over open ground, up a wall and lets go.
{
  const make = (floor, mesaTop) => {
    const c = Object.create(Controls.prototype);
    Object.assign(c, {
      camera: new THREE.PerspectiveCamera(), mode: 'walk', frozen: false, keys: new Set(), pos: new THREE.Vector3(0, 0, 0), vel: new THREE.Vector3(), vy: 0,
      yaw: 0, pitch: 0, pace: 3.4, paceMul: 1, grounded: true, obstacles: [], tether: null, reelSpeed: 24, jetFuel: 1, jetBurn: 3.6, jetPower: 1, jetAllowed: false, canDrop: true, mesaTop,
      bobPhase: 0, headBob: false, fov: 70, onStep() {}, onStateChange() {},
    });
    c.floorAt = floor;
    c.regionAt = () => ({ zone: 'outdoors', surface: 'dust' });
    return c;
  };
  const flat = make(() => 0);
  flat.tether = { x: 0, y: 1, z: -30, climbTo: 2 };
  for (let i = 0; i < 90 && flat.tether; i++) flat.update(1 / 30);
  assert.equal(flat.tether, null, 'arrives and unhooks by itself');
  near(flat.pos.z, -30, 2);

  const top = (x, z) => (z < -10 ? 12 : undefined);
  const cliff = make((x, z) => top(x, z) ?? 0, top);
  cliff.tether = { x: 0, y: 10, z: -12, climbTo: 13.4 };
  for (let i = 0; i < 240 && !(cliff.grounded && !cliff.tether); i++) cliff.update(1 / 30);
  assert.ok(cliff.pos.z < -10 && Math.abs(cliff.pos.y - 12) < 0.1, `on top of the wall, not at ${cliff.pos.y.toFixed(1)}`);

  const cut = make(() => 0);
  cut.tether = { x: 0, y: 20, z: -40, climbTo: 21 };
  for (let i = 0; i < 20; i++) cut.update(1 / 30);
  cut.tether = null;
  const speed = -cut.vel.z;
  cut.update(1 / 30);
  assert.ok(speed > 8 && -cut.vel.z > speed * 0.85, 'letting go keeps the speed');
}

// --- Trigger: only on foot and never with a window open.
{
  const c = Object.create(Controls.prototype);
  Object.assign(c, { frozen: false, mode: 'walk', keys: new Set(['KeyX']), triggerMouse: false, triggerTouch: false });
  assert.ok(c.trigger);
  c.frozen = true;
  assert.ok(!c.trigger);
  Object.assign(c, { frozen: false, mode: 'fly' });
  assert.ok(!c.trigger, 'X is the shuttle brake');
}

// --- Phase Thruster upgrade & Charged Plasma Lance alt-fire
{
  const codex = new Codex();
  const pack = new Pack(codex);
  pack.grant('blaster');
  pack.add('sungold', 100);
  pack.add('beryl', 100);
  pack.add('core', 10);
  assert.equal(pack.build('phase'), true, 'Phase Thruster builds');
  assert.equal(pack.build('lance'), true, 'Plasma Lance Core builds');

  const controls = { dashMax: 2, dashCharges: 2, dashRecharge: 1.65, exoPower: 1 };
  const gun = Object.create(Gear.prototype);
  const dmgLog = [];
  const haptics = [];
  const sounds = [];
  const foeA = { pos: new THREE.Vector3(0, 2, -20), hp: 90, dead: 0, site: { id: 'v', hostile: false } };
  const foeB = { pos: new THREE.Vector3(3, 2, -22), hp: 90, dead: 0, site: { id: 'v', hostile: false } };
  Object.assign(gun, {
    pack, controls, caches: [], hud: { refresh() {}, hitMark() {} }, shield: 60, shieldMax: 100,
    camera: { position: new THREE.Vector3(0, 2, 0) },
    _tip: new THREE.Vector3(0.2, 1.8, -0.5),
    _dir: new THREE.Vector3(0, 0, -1),
    _at: new THREE.Vector3(), _v: new THREE.Vector3(), _w: new THREE.Vector3(),
    heat: 0, jammed: false, _lanceCool: 0, _cool: 0, _lanceT: 0, _arcT: 0, _kick: 0,
    surfaceAt: () => -100,
    deposits: { hit: () => null },
    wardens: {
      hit: () => ({ warden: foeA, t: 20, crit: true }),
      damage: (w, dmg) => dmgLog.push({ w, dmg }),
      nearestLiving: () => foeB,
    },
    sound: { play: (n) => sounds.push(n) },
    on: { haptic: (...a) => haptics.push(a) },
    _burst() {},
  });
  gun.refresh();
  assert.equal(controls.dashMax, 3, 'Phase Thruster grants 3rd Exo-Dash charge');
  assert.equal(controls.dashCharges, 3, 'extra charge is granted immediately');
  assert.ok(controls.dashRecharge < 1.0, 'Phase Thruster accelerates dash recharge');
  assert.equal(gun.lanceUpgraded, true);

  assert.equal(gun._fireLance(), true, 'Charged Plasma Lance fires cleanly');
  assert.equal(dmgLog.length, 2, 'upgraded Plasma Lance damages target and chains to nearby Warden');
  assert.ok(dmgLog[0].dmg > 80, `upgraded eye-crit Plasma Lance hits hard (${dmgLog[0].dmg})`);
  assert.ok(gun.shield > 60, 'upgraded Plasma Lance restores suit shield on hit');
  assert.ok(sounds.includes('plasmaLance'), 'plays plasmaLance sound cue');
  assert.equal(haptics.length, 1, 'triggers DualSense haptic feedback');
}

// --- Sovereign Vault Warden Overlord boss & spread volley
{
  const mats = { shipHullDark: mat(), rust: mat() };
  const downed = [];
  const shots = [];
  const ward = new Wardens(new THREE.Scene(), {
    mats, surfaceAt: ground,
    on: { shot: (pos, boss) => shots.push(boss), down: (w) => downed.push(w) },
  });
  const boss = ward.members.find((w) => w.boss);
  assert.ok(boss, 'Sovereign Vault spawns a Warden Overlord boss');
  assert.equal(boss.hp, WARDEN_BOSS_HP);
  assert.equal(ward.activeBoss, null, 'boss bar stays hidden while calm');
  ward.provoke(boss.site.id);
  assert.equal(ward.activeBoss, boss, 'activeBoss exposes the engaged Overlord');
  boss.wait = 0.01;
  ward.update(0.05, 1.0, { target: new THREE.Vector3(boss.site.home.x + 15, 0, boss.site.home.z), exposed: true, visible: true });
  assert.ok(shots.includes(true), 'Overlord fires boss volleys');
  assert.ok(ward.bolts.filter((b) => b.life > 0).length >= 3, 'Overlord fires a 3-bolt spread volley');
  ward.damage(boss, WARDEN_BOSS_HP);
  assert.ok(downed.includes(boss), 'Overlord triggers down callback on defeat');
  assert.equal(ward.activeBoss, null, 'defeated Overlord clears boss bar');
}
console.log('gear: ok');
