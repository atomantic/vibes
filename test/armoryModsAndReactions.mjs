// Pure-Node unit tests for Armory Mod Chips, Borderlands/Split-Fiction Elemental
// Reaction Combos, unified Warden/Raider combat parity, Elemental Champions,
// and endgame Pilot XP progression.
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();
const store = mockLocalStorage();
globalThis.matchMedia ??= () => ({ matches: false });

const THREE = await import('three');
const { Codex, validateCodexBackup } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { Gear, detectElementalReaction } = await import('../src/gear.js');
const { Wardens } = await import('../src/wardens.js');
const { Deposits } = await import('../src/deposits.js');
const { FrontierEncounters } = await import('../src/encounters.js');
const { computePilotProgress } = await import('../src/skills.js');
const {
  FRAMES, MOD_CHIPS, readArmory, equipFrame, modOwned, equippedMod,
  craftModBlocked, craftMod, fitMod, effectiveFrame, frameStats,
} = await import('../src/armory.js');
const { packPage } = await import('../src/packView.js');

// --- 1. Mod Chip schema, crafting, multi-tab atomicity, persistence & backup validation
{
  store.clear();
  assert.equal(MOD_CHIPS.length, 8, 'eight fabricable Mod Chips exist');
  assert.equal(new Set(MOD_CHIPS.map((m) => m.id)).size, MOD_CHIPS.length, 'mod ids are unique');
  assert.deepEqual(readArmory({ mods: ['bogus', 'siphon', 'siphon'], fitted: { rook: 'siphon', finch: 'ricochet', nope: 'siphon' } }), {
    equipped: 'rook',
    finds: [],
    mods: ['siphon'],
    fitted: { rook: 'siphon' },
  }, 'readArmory deduplicates mods and rejects unowned or unknown fitted entries');

  // Backup validation accepts valid mods/fitted and rejects malformed payloads
  assert.equal(validateCodexBackup({ armory: { mods: ['siphon'], fitted: { rook: 'siphon' } } }).ok, true);
  assert.equal(validateCodexBackup({ armory: { mods: [42] } }).error, 'invalid-structure');
  assert.equal(validateCodexBackup({ armory: { fitted: ['siphon'] } }).error, 'invalid-structure');
  assert.equal(validateCodexBackup({ armory: { fitted: { rook: 123 } } }).error, 'invalid-structure');
  assert.equal(validateCodexBackup({ armory: { mods: ['not-a-mod'] } }).error, 'empty-save');

  const tabA = new Pack(new Codex({ listen: false }));
  const tabB = new Pack(new Codex({ listen: false }));
  tabA.grant('blaster');
  tabA.add('beryl', 60);
  tabA.add('quartz', 40);
  tabA.codex.flush();

  assert.equal(craftModBlocked(tabA, 'cryo_core'), null);
  assert.equal(craftMod(tabA, 'cryo_core'), true, 'tab A crafts Cryo Resonator');
  assert.equal(tabA.count('beryl'), 30, 'crafting deducts beryl');
  assert.equal(tabA.count('quartz'), 20, 'crafting deducts quartz');
  assert.equal(craftMod(tabB, 'cryo_core'), false, 'tab B cannot double-craft an already owned chip');
  assert.equal(modOwned(tabB.codex, 'cryo_core'), true, 'tab B syncs crafted chip from storage');

  assert.equal(fitMod(tabA, 'rook', 'cryo_core'), true, 'fits Cryo Resonator onto Rook');
  assert.equal(equippedMod(new Codex({ listen: false }), 'rook')?.id, 'cryo_core', 'fitted chip persists across reloads');

  const baseShots = Math.ceil(1 / FRAMES[0].heat);
  const moddedStats = frameStats(tabA.codex, 'rook');
  assert.ok(moddedStats.shots > baseShots, 'Cryo Resonator increases shots to overheat in frameStats');
  assert.equal(fitMod(tabA, 'rook', null), true, 'removes fitted mod chip cleanly');
  assert.equal(equippedMod(tabA.codex, 'rook'), null);
  assert.equal(frameStats(tabA.codex, 'rook').shots, baseShots);

  // Pilot XP awards progress for Deep Space fieldSurveys, dispatches, and crafted Mod Chips
  const baseXp = computePilotProgress(new Codex({ persist: false })).xp;
  const xpCodex = new Codex({ persist: false });
  xpCodex.fieldSurveys.add('vespera-prime');
  xpCodex.dispatches.add('last-light');
  xpCodex.armory.mods.push('cryo_core', 'siphon');
  assert.equal(computePilotProgress(xpCodex).xp - baseXp, 75 + 120 + 100, 'endgame surveys, dispatches, and crafted mods grant Pilot XP');

  // Armory HTML renders Mod Chip Bay cleanly for unlocked frames without breaking stat row markup
  const armoryHtml = packPage(tabA, 'armory', 'rook');
  assert.match(armoryHtml, /data-fit-mod="cryo_core"/, 'owned chip shows Fit control in Armory');
  assert.match(armoryHtml, /data-craft-mod="ricochet"/, 'uncrafted chip shows Craft control in Armory');
  assert.doesNotMatch(armoryHtml, /undefined|NaN/);
  tabA.codex.reset();
  store.clear();
}

// --- 2. Pure Elemental Reaction Matrix
{
  assert.equal(detectElementalReaction('solar', { cryoT: 3 }), 'thermal');
  assert.equal(detectElementalReaction('cryo', { burnT: 2 }), 'thermal');
  assert.equal(detectElementalReaction('arc', { cryoT: 2 }), 'superconduct');
  assert.equal(detectElementalReaction('void', { burnT: 2 }), 'singularity');
  assert.equal(detectElementalReaction('solar', { voidT: 2 }), 'singularity');
  assert.equal(detectElementalReaction('arc', { primed: 4 }), 'overload');
  assert.equal(detectElementalReaction('arc', { voidT: 3 }), 'overload');
  assert.equal(detectElementalReaction('solar', { primed: 6, voidT: 0 }), null, 'Afterglow solar-on-primed does not collide with Singularity');
  assert.equal(detectElementalReaction('cryo', { cryoT: 3 }), null, 'same-element Cryo preserves Cryo Shatter');
  assert.equal(detectElementalReaction('solar', { aura: 'cryo' }), 'thermal', 'Champion elemental aura triggers counter-element reaction');
}

// --- 3. Live Simulation Setup (Wardens + Frontier Raiders + Mod Chips + Reactions)
const mats = {};
for (const k of ['shipHullDark', 'rust', 'suitWhite', 'screenBody', 'dark', 'shipTeal', 'hullDark', 'crystalCyan', 'hull', 'wall2', 'frame', 'sungold', 'rock']) {
  mats[k] = new THREE.MeshBasicMaterial();
}
const scene = new THREE.Scene();
const ground = () => 0;
const outside = { crystals: [], boulders: [], blockers: [], mesaTop: () => undefined };
const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 300);
camera.position.set(0, 2, 0);
camera.lookAt(0, 2, -20);
const controls = { pos: new THREE.Vector3(0, 0, 0), vel: new THREE.Vector3(), vy: 0, tether: null, trigger: false, parkourFlow: 0 };
const codex = new Codex({ persist: false });
const pack = new Pack(codex);
pack.grant('blaster');
pack.grant('multitool');
pack.grant('grapple');
codex.unlockMilestone('vaultbreaker');
codex.unlockMilestone('overlord');
codex.dispatches.add('last-light');
for (const chip of MOD_CHIPS) codex.armory.mods.push(chip.id);

const styles = [];
const cues = [];
const deposits = new Deposits(scene, { mats, outside, ground });
const wardens = new Wardens(scene, { mats, surfaceAt: ground, on: {} });
const encounters = new FrontierEncounters(scene, { ground, pack });
const gear = new Gear(scene, {
  pack, camera, controls, outside, ground, mats, deposits, wardens, encounters,
  solids: [],
  hud: { refresh() {}, gain() {}, hitMark() {}, update() {}, hurt() {}, damagePop() {} },
  sound: { play(name) { cues.push(name); } },
  flash() {},
  on: {
    opened() {},
    milestone() {},
    style: (title, detail) => styles.push([title, detail]),
  },
});
gear.allowed = true;

const [wA, wB] = wardens.members;
const clearWardens = () => {
  for (const w of wardens.members) {
    w.dead = 1;
    w.hp = 0;
    w.pos.set(500, 10, 500);
    w.cryoT = w.burnT = w.voidT = w.primed = w.charge = w.stagger = 0;
  }
};
const setupWardens = () => {
  clearWardens();
  for (const w of [wA, wB]) {
    w.dead = 0;
    w.hp = 600;
    w.maxHp = 600;
    w.yaw = Math.PI;
  }
  wA.pos.set(0, 2, -10);
  wB.pos.set(5, 2, -10);
  gear._cool = gear.heat = gear._overclockT = gear.grenadeCool = 0;
  gear.jammed = false;
  gear.shield = gear.shieldMax;
  gear._dir.set(0, 0, -1);
  gear._tip.copy(camera.position);
  for (const b of gear.bolts) b.life = 0;
  styles.length = 0;
  cues.length = 0;
};

// --- 4. Elemental Reactions in Combat (Wardens + Raiders)
{
  // Thermal Shock: Kestrel (Cryo) -> Rook (Solar) blasts nearby Warden + Raider
  setupWardens();
  encounters.reset();
  encounters.spawnRaid(new THREE.Vector3(0, 0, 0), { immediate: true, wave: 1, allowNearOutpost: true });
  const jackal = encounters.foes.find((f) => f.type === 'jackal');
  encounters.foes = [jackal];
  jackal.pos.set(3, 0, -10);
  const jackalHp0 = jackal.hp;
  equipFrame(pack, 'kestrel');
  gear._strike({ frame: gear.frame, eff: effectiveFrame(codex, 'kestrel'), mod: null, damage: 20 }, wA, false, gear._dir);
  assert.ok(wA.cryoT > 0);
  const wBHp0 = wB.hp;
  equipFrame(pack, 'rook');
  gear._strike({ frame: gear.frame, eff: effectiveFrame(codex, 'rook'), mod: null, damage: 20 }, wA, false, gear._dir);
  assert.equal(wA.cryoT, 0, 'Thermal Shock consumes cryo');
  assert.ok(wB.hp < wBHp0, 'Thermal Shock splashes nearby Warden');
  assert.ok(jackal.hp < jackalHp0, 'Thermal Shock splashes nearby Frontier Raider');
  assert.ok(styles.some(([t]) => t === 'THERMAL SHOCK'), 'Thermal Shock callout fires');
  assert.ok(cues.includes('reactionThermal'), 'reactionThermal cue fires');

  // Superconduct: Ibis (Arc) on Cryo-chilled target chains lightning, interrupts & bleeds heat
  setupWardens();
  encounters.reset();
  wA.cryoT = 4;
  wB.charge = 0.8;
  gear.heat = 0.5;
  equipFrame(pack, 'ibis');
  gear._strike({ frame: gear.frame, eff: effectiveFrame(codex, 'ibis'), mod: null, damage: 40 }, wA, false, gear._dir);
  assert.equal(wA.cryoT, 0, 'Superconduct consumes cryo');
  assert.ok(wB.hp < 600, 'Superconduct chains arc damage to nearby hostile');
  assert.equal(wB.charge, 0, 'Superconduct interrupts charging hostile');
  assert.ok(gear.heat < 0.4, 'Superconduct bleeds weapon heat');
  assert.ok(styles.some(([t]) => t === 'SUPERCONDUCT'));

  // Singularity: Vortex (Void) on Solar-burning target pulls nearby foes inward & primes both
  setupWardens();
  encounters.reset();
  wA.burnT = 3.5;
  wB.pos.set(7, 2, -10);
  const before = wA.pos.distanceTo(wB.pos);
  equipFrame(pack, 'vortex');
  gear._strike({ frame: gear.frame, eff: effectiveFrame(codex, 'vortex'), mod: null, damage: 30 }, wA, false, gear._dir);
  assert.equal(wA.burnT, 0, 'Singularity consumes burn');
  assert.ok(wA.pos.distanceTo(wB.pos) < before, 'Singularity pulls nearby hostiles inward');
  assert.ok(wB.primed > 0 && wB.hp < 600, 'Singularity damages and primes nearby hostiles');
  assert.ok(styles.some(([t]) => t === 'SINGULARITY'));

  // Resonance Overload: Ibis (Arc) on Void-primed target triggers expanded Shatter + +20 shield
  setupWardens();
  encounters.reset();
  wA.primed = 6;
  wB.pos.set(17, 2, -10); // outside normal 14.5 m shatter radius, inside 19.575 m Overload radius!
  gear.shield = 50;
  equipFrame(pack, 'ibis');
  gear._strike({ frame: gear.frame, eff: effectiveFrame(codex, 'ibis'), mod: null, damage: 40 }, wA, false, gear._dir);
  assert.equal(gear.shield, 70, 'Resonance Overload siphons +20 Suit Shield');
  assert.ok(wB.hp < 600, 'Resonance Overload reaches extended 19.5 m radius');
  assert.ok(styles.some(([t]) => t === 'RESONANCE OVERLOAD'));
}

// --- 5. All 6 Mod Chips Active Combat Simulation
{
  // A. Vampiric Coil: direct hit +4, eye crit +12, Thermal Vent +25 shield
  setupWardens();
  encounters.reset();
  equipFrame(pack, 'rook');
  fitMod(pack, 'rook', 'siphon');
  gear.shield = 30;
  const shotBody = { frame: gear.frame, eff: effectiveFrame(codex, 'rook'), mod: equippedMod(codex, 'rook'), damage: 20 };
  gear._strike(shotBody, wA, false, gear._dir);
  assert.equal(gear.shield, 34, 'Vampiric Coil restores +4 shield on hit');
  const shotCrit = { frame: gear.frame, eff: effectiveFrame(codex, 'rook'), mod: equippedMod(codex, 'rook'), damage: 20 };
  gear._strike(shotCrit, wA, true, gear._dir);
  assert.equal(gear.shield, 46, 'Vampiric Coil restores +12 shield on eye crit');
  gear.tool = 'blaster';
  gear.heat = 0.6;
  assert.equal(gear.thermalVent(), true);
  gear._stepVent(0.95);
  assert.equal(gear.shield, 71, 'Vampiric Coil restores +25 shield on Thermal Vent');

  // B. Turbo Capacitor: +18% RPM, 5 s Overclock at +55% damage
  setupWardens();
  fitMod(pack, 'rook', 'overclock');
  gear.tool = 'blaster';
  gear.heat = 0.6;
  assert.equal(gear.thermalVent(), true);
  gear._stepVent(0.95);
  assert.equal(gear._overclockT, 5.0, 'Turbo Capacitor extends Overclock to 5 s');
  assert.equal(gear.overclockMul, 1.55, 'Turbo Capacitor increases Overclock damage to +55%');
  assert.ok(frameStats(codex, 'rook').rpm > Math.round(60 / FRAMES[0].gap), 'Turbo Capacitor increases RPM');

  // C. Kinetic Stabilizer: +35% speed, -35% kick, +20% weakpoint crit mult
  setupWardens();
  fitMod(pack, 'rook', 'stabilizer');
  const effStab = effectiveFrame(codex, 'rook');
  assert.equal(effStab.speed, Math.round(FRAMES[0].speed * 1.35));
  assert.ok(effStab.kick < FRAMES[0].kick);
  gear._strike({ frame: gear.frame, eff: effStab, mod: effStab.mod, damage: 20 }, wA, true, gear._dir);
  assert.equal(600 - wA.hp, Math.round(20 * (1.75 + 0.2)), 'Kinetic Stabilizer adds +20% weakpoint crit multiplier');

  // D. Cryo Resonator: -18% heat + eye crits chill target
  setupWardens();
  fitMod(pack, 'rook', 'cryo_core');
  gear._shoot();
  assert.ok(Math.abs(gear.heat - FRAMES[0].heat * 0.82) < 1e-6, 'Cryo Resonator reduces heat by 18%');
  const effCryo = effectiveFrame(codex, 'rook');
  gear._strike({ frame: gear.frame, eff: effCryo, mod: effCryo.mod, damage: 20 }, wA, true, gear._dir);
  assert.ok(wA.cryoT > 0, 'Cryo Resonator chills targets on eye crit');

  // E. Volatile Payload: eye crit triggers 5.5 m elemental nova on nearby foes
  setupWardens();
  wB.pos.set(4, 2, -10);
  fitMod(pack, 'rook', 'volatile');
  const effVol = effectiveFrame(codex, 'rook');
  gear._strike({ frame: gear.frame, eff: effVol, mod: effVol.mod, damage: 20 }, wA, true, gear._dir);
  assert.ok(wB.hp < 600 && wB.burnT > 0, 'Volatile Payload erupts and ignites nearby hostiles');

  // F. Ricochet Prism: hitting a wall/floor bounces bolt into nearest visible hostile
  setupWardens();
  encounters.reset();
  fitMod(pack, 'rook', 'ricochet');
  wA.pos.set(4, 2, -8);
  wB.dead = 1;
  camera.position.set(0, 2, 0);
  gear._tip.set(0, 2, 0);
  gear._dir.set(0, -0.35, -1).normalize(); // aimed down at floor near (0, 0, -5.7), well clear of wA
  gear._shoot();
  for (let i = 0; i < 60; i++) gear._stepBolts(1 / 60);
  assert.ok(wA.hp < 600, 'Ricochet Prism bounces deflected floor shot into nearby Warden');
  assert.ok(cues.includes('ricochet'), 'ricochet sound cue plays on bounce');
  fitMod(pack, 'rook', null);
}

// --- 6. Unified Frontier Raider Combat Parity + Elemental Elite Champions
{
  clearWardens();
  encounters.reset();
  encounters.spawnRaid(new THREE.Vector3(0, 0, 0), { immediate: true, wave: 3, allowNearOutpost: true, elite: true });
  const champ = encounters.foes.find((f) => f.elite);
  assert.ok(champ, 'elite raid spawns an Elemental Champion');
  assert.ok(champ.maxHp > 260, 'Elemental Champion has boosted HP');
  assert.match(champ.spec.name, /^(CRYO|SOLAR|VOID) /);

  // Ibis rail rifle pierces straight through first Raider into second Raider behind it
  const [f0, f1] = encounters.foes.filter((f) => f.type === 'jackal');
  f0.pos.set(0, 0, -8);
  f1.pos.set(0, 0, -12);
  f0.hp = f0.maxHp = 200;
  f1.hp = f1.maxHp = 200;
  for (const other of encounters.foes) if (other !== f0 && other !== f1) other.pos.set(40, 0, -40);
  camera.position.set(0, 0.8, 0);
  gear._tip.set(0, 0.8, 0);
  gear._dir.set(0, 0, -1);
  equipFrame(pack, 'ibis');
  gear._cool = gear.heat = 0;
  gear._shoot();
  for (let i = 0; i < 30; i++) gear._stepBolts(1 / 60);
  assert.ok(f0.hp < 200 && f1.hp < 200, 'Ibis pierces first Raider into second Raider');

  // Afterglow primes Raider on hit 1 and shatters nearby Raiders on hit 2
  f0.hp = f0.maxHp = 200;
  f1.hp = f1.maxHp = 200;
  f0.primed = f1.primed = 0;
  f0.arcT = f1.arcT = 0;
  f1.pos.set(4, 0, -8);
  equipFrame(pack, 'afterglow');
  gear._strikeRaider({ frame: gear.frame, eff: effectiveFrame(codex, 'afterglow'), mod: null, damage: 30 }, f0, false, gear._dir, f0.pos);
  assert.ok(f0.primed > 0, 'Afterglow hit 1 primes Raider');
  assert.equal(f1.hp, 200);
  gear._strikeRaider({ frame: gear.frame, eff: effectiveFrame(codex, 'afterglow'), mod: null, damage: 30 }, f0, false, gear._dir, f0.pos);
  assert.equal(f0.primed, 0, 'Afterglow hit 2 shatters primed Raider');
  assert.ok(f1.hp < 200, 'Afterglow shatter blasts nearby Raider');

  // Grapple-Combat yanks Jackal toward player, staggers & primes it; reels player onto Goliath
  f0.pos.set(0, 0, -14);
  f0.primed = f0.stagger = 0;
  f0.hp = 200;
  controls.pos.set(0, 0, 0);
  camera.position.set(0, 1.0, 0);
  gear._tip.set(0, 1.0, 0);
  gear._dir.set(0, 0, -1);
  gear.tool = 'grapple';
  gear._letGo();
  gear._throwHook();
  assert.equal(gear.hook.raider, f0, 'grappling hook locks onto Frontier Raider');
  for (let i = 0; i < 30; i++) gear._stepHook(1 / 60, false);
  assert.ok(f0.pos.z > -12, 'Grapple-Yank pulls Jackal closer to player');
  assert.ok(f0.primed > 0 && f0.stagger > 0, 'Grapple-Yank primes and staggers Raider');

  const goliath = encounters.foes.find((f) => f.type === 'goliath');
  goliath.pos.set(0, 0, -16);
  f0.pos.set(30, 0, -30);
  gear._letGo();
  gear._dir.set(0, 0.08, -1).normalize();
  gear._throwHook();
  assert.equal(gear.hook.raider, goliath, 'grappling hook locks onto Goliath');
  for (let i = 0; i < 30; i++) gear._stepHook(1 / 60, true);
  assert.ok(controls.tether && goliath.primed > 0, 'Goliath grapple reels player upward and primes Goliath');

  // Champion takedown drops guaranteed Warden Core salvage orb
  const coreOrbsBefore = encounters.orbs.filter((o) => o.active && o.item === 'core').length;
  encounters.damage(champ, 9999);
  const coreOrbsAfter = encounters.orbs.filter((o) => o.active && o.item === 'core').length;
  assert.ok(coreOrbsAfter > coreOrbsBefore, 'defeating an Elemental Champion spawns a Warden Core salvage orb');
}

console.log('armoryModsAndReactions: all mod chips, elemental reactions, Raider parity & Champion tests passed');
