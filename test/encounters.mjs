// Pure-Node unit tests for Dynamic Frontier Battles (src/encounters.js).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { FrontierEncounters } = await import('../src/encounters.js');
const { traceCover } = await import('../src/cover.js');

const events = [];
const obstacles = [];
let obstacleChanges = 0;
const enc = new FrontierEncounters(new THREE.Scene(), {
  ground: () => 0,
  obstacles,
  onObstaclesChange: () => { obstacleChanges++; },
  cover: (origin, dir, len) => traceCover(obstacles, origin, dir, len),
  onEvent: (ev, data) => events.push({ ev, data }),
});

// 1. Spawn immediate raid squad outside safe zone
const anchor = new THREE.Vector3(80, 0, -120);
enc.spawnRaid(anchor, { wave: 1, immediate: true });
assert.equal(enc.active, true, 'raid activates');
assert.equal(enc.foes.length, 3, 'wave 1 spawns 2 jackals + 1 goliath');
assert.equal(enc.barrels.length, 2, 'raid spawns 2 volatile plasma barrels');
assert.equal(enc.barricades.length, 2, 'wave 1 deploys 2 destructible alloy barricades');
assert.equal(obstacles.length, 2, 'barricades register with outdoor cover list');
assert.ok(obstacleChanges >= 2, 'obstacle index invalidation fires on barricade deploy');
assert.ok(enc.barricadeMesh.count === 2, 'barricades render in pooled layer-0 InstancedMesh');
assert.ok(events.some((e) => e.ev === 'podImpact'), 'podImpact event fires');

// 2. Ray hit-test Goliath dorsal core for 2.0x crit
const goliath = enc.foes.find((f) => f.type === 'goliath');
assert.ok(goliath, 'goliath present');
const origin = new THREE.Vector3(goliath.pos.x, goliath.pos.y + 2.55, goliath.pos.z + 10);
const dir = new THREE.Vector3(0, 0, -1);
const hit = enc.hit(origin, dir, 30);
assert.ok(hit?.foe === goliath && hit.crit === true, 'goliath dorsal core registers crit');
const dealt = enc.damage(goliath, 40, { crit: true, element: 'cryo' });
assert.equal(dealt, 80, 'goliath dorsal core deals 2.0x crit');
assert.ok(goliath.cryoT > 0, 'cryo element chills goliath');
assert.equal(goliath.duckT, 0, 'single hit builds suppress heat without instant duck');
enc.damage(goliath, 10, { crit: true });
assert.ok(goliath.duckT > 0, 'sustained player fire causes suppressing goliath to duck briefly');

// 2b. Barricade blocks cover ray until shattered, then immediately clears cover & fires coverBroken
const bar = enc.barricades[0];
const barRayOrigin = new THREE.Vector3(bar.pos.x + Math.sin(bar.yaw) * 4, 1.0, bar.pos.z + Math.cos(bar.yaw) * 4);
const barRayDir = bar.pos.clone().setY(1.0).sub(barRayOrigin).normalize();
const covHit = traceCover(obstacles, barRayOrigin, barRayDir, 8);
assert.ok(covHit?.obstacle?.barricade === bar, 'traceCover hits deployed barricade');
const prevChanges = obstacleChanges;
enc.damageBarricade(bar, 40);
assert.equal(bar.active, true, 'barricade survives partial damage');
assert.ok(bar.flash > 0, 'barricade flashes on hit');
enc.damageBarricade(bar, 200);
assert.equal(bar.active, false, 'barricade shatters at 0 HP');
assert.equal(bar.obstacle.active, false, 'barricade obstacle disabled immediately');
assert.ok(!obstacles.includes(bar.obstacle), 'shattered barricade detached from cover list');
assert.ok(obstacleChanges > prevChanges, 'obstacle invalidation fires on barricade break');
assert.equal(traceCover(obstacles, barRayOrigin, barRayDir, 8), null, 'sight/fire ray passes after shatter');
assert.ok(events.some((e) => e.ev === 'coverBroken'), 'coverBroken event fires');

// 3. Base turret targeting via getTargets()
const targets = enc.getTargets();
assert.equal(targets.length, 3, 'getTargets exposes living foes');
targets[0].damage(20);
assert.ok(enc.foes[0].hp < enc.foes[0].maxHp, 'turret target callback damages foe');

// 4. Volatile Plasma Barrel chain detonation hits foes & wardens
const b0 = enc.barrels[0];
const b1 = enc.barrels[1];
b1.pos.set(b0.pos.x + 5, 0, b0.pos.z); // inside 10m chain radius
const f0 = enc.foes.find((f) => f.type === 'jackal');
f0.pos.set(b0.pos.x + 2, 0, b0.pos.z);
let wardenDamaged = 0;
const mockWardens = {
  members: [{ pos: new THREE.Vector3(b0.pos.x + 3, 0, b0.pos.z), dead: false }],
  damage: (_w, d) => { wardenDamaged += d; },
};
const blastHits = enc.detonateBarrel(b0, { wardens: mockWardens });
assert.ok(blastHits > 0, 'barrel detonation damages foes');
assert.equal(b0.active, false);
assert.equal(b1.active, false, 'chain detonation triggers nearby barrel');
assert.ok(wardenDamaged > 0, 'barrel blast damages nearby Warden');

// 5. Nightfall raid spawns Stalkers, 3 barricades, & drops 2x loot orbs
enc.reset();
assert.equal(obstacles.length, 0, 'reset detaches all barricades');
events.length = 0;
enc.spawnRaid(anchor, { night: true, immediate: true });
assert.ok(enc.foes.some((f) => f.type === 'stalker'), 'nightfall spawns volatile stalkers');
assert.equal(enc.barricades.length, 3, 'nightfall raid deploys 3 barricades');
const st = enc.foes.find((f) => f.type === 'stalker');
enc.damage(st, 500);
assert.ok(enc.orbs.some((o) => o.active && o.nightBonus && o.qty === 16), 'nightfall kill drops 2x loot orb');

// 5b. Tactical roles & attacker cap + flushing Ion-Smoke canister after >4s hard-cover LOS break
enc.reset();
events.length = 0;
const smokeAnchor = new THREE.Vector3(100, 0, -100);
const hardWall = { id: 'hard-wall', zone: 'outdoors', x0: 92, x1: 108, z0: -108, z1: -107, y0: 0, y1: 6 };
obstacles.push(hardWall);
enc.spawnRaid(smokeAnchor, { wave: 3, immediate: true });
enc.barricades.forEach((b) => enc.damageBarricade(b, 500));
const smGoliath = enc.foes.find((f) => f.type === 'goliath');
smGoliath.pos.set(100, 0, -118);
for (const f of enc.foes) if (f !== smGoliath) f.pos.set(f.flank < 0 ? 96 : 104, 0, -116);
for (let i = 0; i < 60 * 4.2; i++) {
  enc.update(1 / 60, i / 60, { anchor: smokeAnchor, enabled: true, visor: false });
}
assert.ok(events.some((e) => e.ev === 'smokeOut'), 'goliath launches Ion-Smoke canister after >4s LOS break');
assert.ok(enc.tactics.attackers.length <= 2, 'simultaneous attacker cap enforced');
assert.ok(events.some((e) => e.ev === 'flanking' || e.ev === 'suppressing'), 'squad tactical bark emitted');

// Land the canister and confirm 6s smoke obstructs unassisted sight while ADS shows silhouette.
for (let i = 0; i < 70; i++) {
  enc.update(1 / 60, 5 + i / 60, { anchor: smokeAnchor, enabled: true, visor: false });
}
assert.ok(enc.smokeMesh.count > 0 && enc.smokeMesh.visible, 'pooled layer-1 smoke puffs active');
const eyePos = new THREE.Vector3(smokeAnchor.x, 1.55, smokeAnchor.z);
const foeEye = enc.eye(smGoliath, new THREE.Vector3());
assert.equal(enc.isObscuredBySmoke(eyePos, foeEye), true, 'smoke cloud obstructs sightline');
const wallIdx = obstacles.indexOf(hardWall);
if (wallIdx !== -1) obstacles.splice(wallIdx, 1);
enc.update(1 / 60, 6.2, { anchor: smokeAnchor, enabled: true, visor: true, eyePos });
assert.equal(enc.silhouettes.goliath.visible, true, 'ADS visor highlights smoke-occluded silhouette');
enc.update(1 / 60, 6.3, { anchor: smokeAnchor, enabled: true, visor: false, eyePos });
assert.equal(enc.silhouettes.goliath.visible, false, 'silhouette hides when visor ADS is off');
for (let i = 0; i < 60 * 6.5; i++) {
  enc.update(1 / 60, 7 + i / 60, { anchor: smokeAnchor, enabled: false });
}
assert.equal(enc.smokeMesh.count, 0, 'smoke puffs expire cleanly after 6s');

// 6. Magnetic loot orb pulls in & fires pickup event
enc.reset();
events.length = 0;
enc.spawnRaid(anchor, { night: true, immediate: true });
const nightSt = enc.foes.find((f) => f.type === 'stalker');
enc.damage(nightSt, 500);
const lootOrb = enc.orbs.find((o) => o.active && o.kind === 'loot');
lootOrb.pos.set(anchor.x + 1.0, 0.5, anchor.z);
enc.update(0.1, 1, { anchor, visible: true, enabled: false });
assert.ok(events.some((e) => e.ev === 'pickup' && e.data.nightBonus), 'magnetic pickup collects orb');

// 7. Reset clears state cleanly
enc.reset();
assert.equal(enc.active, false);
assert.equal(enc.foes.length, 0);
assert.equal(enc.barrels.length, 0);
assert.equal(enc.barricades.length, 0);
assert.equal(obstacles.length, 0);

console.log('encounters tests passed');
