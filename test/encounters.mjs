// Pure-Node unit tests for Dynamic Frontier Battles (src/encounters.js).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { FrontierEncounters } = await import('../src/encounters.js');

const events = [];
const enc = new FrontierEncounters(new THREE.Scene(), {
  ground: () => 0,
  onEvent: (ev, data) => events.push({ ev, data }),
});

// 1. Spawn immediate raid squad outside safe zone
const anchor = new THREE.Vector3(80, 0, -120);
enc.spawnRaid(anchor, { wave: 1, immediate: true });
assert.equal(enc.active, true, 'raid activates');
assert.equal(enc.foes.length, 3, 'wave 1 spawns 2 jackals + 1 goliath');
assert.equal(enc.barrels.length, 2, 'raid spawns 2 volatile plasma barrels');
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

// 5. Nightfall raid spawns Stalkers & drops 2x loot orbs
enc.reset();
events.length = 0;
enc.spawnRaid(anchor, { night: true, immediate: true });
assert.ok(enc.foes.some((f) => f.type === 'stalker'), 'nightfall spawns volatile stalkers');
const st = enc.foes.find((f) => f.type === 'stalker');
enc.damage(st, 500);
assert.ok(enc.orbs.some((o) => o.active && o.nightBonus && o.qty === 16), 'nightfall kill drops 2x loot orb');

// 6. Magnetic loot orb pulls in & fires pickup event
const lootOrb = enc.orbs.find((o) => o.active && o.kind === 'loot');
lootOrb.pos.set(anchor.x + 1.0, 0.5, anchor.z);
enc.update(0.1, 1, { anchor, visible: true, enabled: false });
assert.ok(events.some((e) => e.ev === 'pickup' && e.data.nightBonus), 'magnetic pickup collects orb');

// 7. Reset clears state cleanly
enc.reset();
assert.equal(enc.active, false);
assert.equal(enc.foes.length, 0);
assert.equal(enc.barrels.length, 0);

console.log('encounters tests passed');
