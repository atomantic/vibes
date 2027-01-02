// Unit tests for Issue #686:
// - Exo-Melee kinetic strike cone, cooldown, damage/stagger/knockback & Just-Frame Counter-Parry
// - Staged Active Thermal Vent pure timeline driver ventAt(t), foley cues & sweet-spot Perfect Vent
// - Surface-material hit classification (rock / metal / crystal) & pooled WeaponFx scorch marks
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./three-loader.mjs', import.meta.url);

const THREE = await import('three');
const {
  Gear,
  MELEE_COOLDOWN,
  MELEE_DURATION,
  MELEE_PARRY_HEAT_SHED,
  MELEE_PARRY_SHIELD,
  MELEE_RANGE,
  VENT_DURATION,
  VENT_PERFECT_BONUS_MUL,
  VENT_PERFECT_BONUS_SEC,
  VENT_SWEET_END,
  VENT_SWEET_START,
  classifySurfaceMaterial,
  inMeleeCone,
  isParryableLunge,
  isVentSweetSpot,
  ventAt,
} = await import('../src/gear.js');
const { WeaponFx } = await import('../src/weaponFx.js');
const { ExoFx } = await import('../src/exoFx.js');
const { FRAMES } = await import('../src/armory.js');

// --- 1. Exo-Melee cone & parry window pure logic ---
{
  const origin = new THREE.Vector3(0, 1.15, 0);
  const fwd = new THREE.Vector3(0, 0, -1);

  assert.equal(inMeleeCone(origin, fwd, new THREE.Vector3(0, 1.15, -2.5)).hit, true, 'dead-ahead within 3.4 m hits');
  assert.equal(inMeleeCone(origin, fwd, new THREE.Vector3(0, 1.15, -3.39)).hit, true, 'just inside 3.4 m hits');
  assert.equal(inMeleeCone(origin, fwd, new THREE.Vector3(0, 1.15, -3.5)).hit, false, 'beyond 3.4 m misses');

  // 70° cone -> ±35° half-angle
  const deg30 = 30 * Math.PI / 180;
  const deg42 = 42 * Math.PI / 180;
  assert.equal(inMeleeCone(origin, fwd, new THREE.Vector3(Math.sin(deg30) * 2.5, 1.15, -Math.cos(deg30) * 2.5)).hit, true, '30° off-axis is inside 70° cone');
  assert.equal(inMeleeCone(origin, fwd, new THREE.Vector3(Math.sin(deg42) * 2.5, 1.15, -Math.cos(deg42) * 2.5)).hit, false, '42° off-axis is outside 70° cone');
  assert.equal(inMeleeCone(origin, fwd, new THREE.Vector3(0, 1.15, 2.0)).hit, false, 'behind player misses');
  assert.equal(inMeleeCone(origin, fwd, new THREE.Vector3(0, 4.2, -1.5)).hit, false, 'far above vertical tolerance misses');
  assert.equal(inMeleeCone(origin, fwd, new THREE.Vector3(0.2, 1.15, 0.2)).hit, true, 'point-blank overlap connects');

  // Just-frame parry window: charge > 0.55 or lunge > 0
  assert.equal(isParryableLunge({ dead: false, charge: 0.55, lunge: 0 }), false, 'charge === 0.55 is not yet parryable');
  assert.equal(isParryableLunge({ dead: false, charge: 0.56, lunge: 0 }), true, 'charge > 0.55 is parryable');
  assert.equal(isParryableLunge({ dead: false, charge: 0, lunge: 0.08 }), true, 'active lunge is parryable');
  assert.equal(isParryableLunge({ dead: true, charge: 0.9, lunge: 0.1 }), false, 'dead raider is not parryable');
}

// --- 2. ventAt(t) pure timeline milestones & sweet-spot band ---
{
  const p0 = ventAt(0);
  assert.equal(p0.phase, 'latch');
  assert.equal(p0.inSweetSpot, false);
  assert.equal(p0.done, false);
  assert.equal(p0.shroud, 0);

  const p1 = ventAt(0.22);
  assert.equal(p1.phase, 'shroudOpen');
  assert.ok(p1.shroud > 0.25 && p1.shroud < 1, 'shroud opens smoothly during shroudOpen');
  assert.equal(p1.inSweetSpot, false);

  const p2 = ventAt(0.45);
  assert.equal(p2.phase, 'cryoVapour');
  assert.equal(p2.shroud, 1, 'shroud fully open during cryoVapour');
  assert.equal(p2.inSweetSpot, true, '0.45 s is inside [0.32, 0.58]');
  assert.ok(p2.vapour > 0.8, 'cryo vapour plume peaks in sweet spot');

  const p3 = ventAt(0.66);
  assert.equal(p3.phase, 'snapShut');
  assert.ok(p3.shroud > 0 && p3.shroud < 1, 'shroud closes during snapShut');
  assert.equal(p3.inSweetSpot, false);

  const p4 = ventAt(0.82);
  assert.equal(p4.phase, 'harmonicWake');
  assert.equal(p4.shroud, 0);
  assert.ok(p4.wake > 0, 'harmonic wake builds near finish');
  assert.equal(p4.done, false);

  const p5 = ventAt(VENT_DURATION);
  assert.equal(p5.done, true);
  assert.equal(p5.progress, 1);

  assert.equal(isVentSweetSpot(VENT_SWEET_START - 0.001), false);
  assert.equal(isVentSweetSpot(VENT_SWEET_START), true);
  assert.equal(isVentSweetSpot(VENT_SWEET_END), true);
  assert.equal(isVentSweetSpot(VENT_SWEET_END + 0.001), false);
}

// Helper to build a lightweight Gear instance for behavioral melee & vent tests
function makeMockGear() {
  const cues = [];
  const styles = [];
  const meleeEvents = [];
  const detonated = [];
  const gear = Object.create(Gear.prototype);
  Object.assign(gear, {
    allowed: true,
    paused: false,
    tool: 'blaster',
    frame: FRAMES[0],
    heat: 0.7,
    jammed: false,
    shield: 60,
    shieldMax: 100,
    skillMods: {},
    pack: { codex: null },
    boltDamage: 20,
    _kick: 0,
    _overclockT: 0,
    _overclockMax: 3.5,
    _overclockBonusMul: 0,
    _vent: null,
    _meleeT: 0,
    _meleeCool: 0,
    _meleeParry: false,
    _dir: new THREE.Vector3(0, 0, -1),
    _at: new THREE.Vector3(),
    _v: new THREE.Vector3(),
    _w: new THREE.Vector3(),
    camera: { getWorldDirection: (out) => out.set(0, 0, -1) },
    controls: {
      pos: new THREE.Vector3(0, 0, 0),
      yaw: 0,
      parkourFlow: 0,
      addParkourFlow: () => {},
    },
    hand: new THREE.Group(),
    fx: { ventCalls: 0, vent() { this.ventCalls++; } },
    sound: { play: (name) => cues.push(name) },
    hud: { hitMark: () => {}, damagePop: () => {} },
    on: {
      haptic: () => {},
      hitstop: () => {},
      style: (title, detail) => styles.push({ title, detail }),
      melee: (data) => meleeEvents.push(data),
    },
    encounters: {
      _sheltered: false,
      barrels: [],
      foes: [],
      damage: (f, dmg) => { f.hp = (f.hp ?? 100) - dmg; return dmg; },
      detonateBarrel: (b) => { b.active = false; detonated.push(b); },
    },
    wardens: {
      members: [],
      damage: (w, dmg) => { w.hp = (w.hp ?? 300) - dmg; },
    },
    _burst: () => {},
  });
  return { gear, cues, styles, meleeEvents, detonated };
}

// --- 3. Exo-Melee kinetic strike, cooldown & Counter-Parry integration ---
{
  const { gear, cues, styles, meleeEvents, detonated } = makeMockGear();
  const lunger = { dead: false, hp: 120, charge: 0.72, lunge: 0, stagger: 0, attackCool: 0, pos: new THREE.Vector3(0, 0.5, -2.2), vel: new THREE.Vector3() };
  const nearby = { dead: false, hp: 120, charge: 0.2, lunge: 0, stagger: 0, pos: new THREE.Vector3(4.2, 0.5, 0), vel: new THREE.Vector3() };
  const far = { dead: false, hp: 120, charge: 0.2, lunge: 0, stagger: 0, pos: new THREE.Vector3(8.5, 0.5, 0), vel: new THREE.Vector3() };
  const barrel = { active: true, pos: new THREE.Vector3(0.4, 0.5, -2.6) };
  gear.encounters.foes.push(lunger, nearby, far);
  gear.encounters.barrels.push(barrel);
  gear.heat = 0.6;
  gear.jammed = true;
  gear.shield = 65;

  assert.equal(gear.hasNearbyHostile(6), true, 'hostile within 6 m detected for contextual touch button');

  const res = gear.exoMelee();
  assert.equal(res.ok, true);
  assert.equal(res.parried, true, 'landing Exo-Melee during charge > 0.55 triggers Counter-Parry');
  assert.equal(detonated.length, 1, 'barrel in cone detonated');
  assert.equal(lunger.charge, 0, 'parried raider windup cancelled');
  assert.ok(lunger.stagger >= 1.4, 'parried raider heavily staggered');
  assert.ok(lunger.vel.z < -10, 'parried raider knocked back');
  assert.ok(nearby.stagger >= 1.4, 'nearby foe within 5 m staggered by Counter-Parry');
  assert.equal(far.stagger, 0, 'foe beyond 5 m not staggered');
  assert.equal(gear.shield, 65 + MELEE_PARRY_SHIELD, 'Counter-Parry restores +20 Suit Shield');
  assert.ok(Math.abs(gear.heat - (0.6 - MELEE_PARRY_HEAT_SHED)) < 1e-6, 'Counter-Parry sheds 35% blaster heat');
  assert.equal(gear.jammed, false, 'shedding heat below 0.3 unjams weapon');
  assert.equal(cues.at(-1), 'counterParry');
  assert.equal(styles.at(-1).title, 'COUNTER PARRY');
  assert.equal(meleeEvents.length, 1);
  assert.equal(meleeEvents[0].parried, true);
  assert.equal(gear._meleeT, MELEE_DURATION);
  assert.equal(gear._meleeCool, MELEE_COOLDOWN);

  // Cooldown prevents immediate re-trigger
  assert.equal(gear.exoMelee(), null, 'Exo-Melee respects 0.75 s cooldown');
}

// --- 4. Staged Active Thermal Vent: standard 0.9 s completion, Perfect Vent, and missed window ---
{
  // A. Standard 0.9 s completion fires ventLatch -> ventHiss -> ventSnap
  const { gear, cues, styles } = makeMockGear();
  gear.heat = 0.8;
  assert.equal(gear.thermalVent(), true, 'first R starts staged vent');
  assert.equal(cues[0], 'ventLatch', 'latch cue fires immediately');
  assert.equal(gear.heat, 0.8, 'heat is not instantaneously zeroed at t = 0');

  gear._stepVent(0.35);
  assert.ok(cues.includes('ventHiss'), 'hiss cue fires on cryoVapour entry');
  assert.equal(gear.fx.ventCalls, 1, 'coolant plume emits at sweet spot');
  assert.ok(gear.heat < 0.8 && gear.heat > 0, 'heat bleeds smoothly during vent');

  gear._stepVent(0.30); // t = 0.65
  assert.ok(cues.includes('ventSnap'), 'snap cue fires on snapShut');

  gear._stepVent(0.30); // t = 0.95 -> done
  assert.equal(gear._vent, null, 'vent completes cleanly at 0.9 s');
  assert.equal(gear.heat, 0);
  assert.equal(gear._overclockT, 3.5, 'standard vent grants 3.5 s Overclock');
  assert.ok(Math.abs(gear.overclockMul - 1.4) < 1e-6, 'standard vent grants +40% power');
  assert.equal(styles.at(-1).title, 'THERMAL VENT');

  // B. Perfect Vent: second R inside [0.32, 0.58] finishes immediately with +15% power and +1.0 s
  const p = makeMockGear();
  p.gear.heat = 0.85;
  assert.equal(p.gear.thermalVent(), true);
  p.gear._stepVent(0.42);
  assert.equal(p.gear.ventState.inSweetSpot, true);
  assert.equal(p.gear.thermalVent(), true, 'second R in sweet spot completes immediately');
  assert.equal(p.gear._vent, null);
  assert.equal(p.gear.heat, 0);
  assert.equal(p.gear._overclockT, 3.5 + VENT_PERFECT_BONUS_SEC, 'Perfect Vent adds +1.0 s Overclock');
  assert.ok(Math.abs(p.gear.overclockMul - (1.4 + VENT_PERFECT_BONUS_MUL)) < 1e-6, 'Perfect Vent adds +15% Overclock power');
  assert.equal(p.styles.at(-1).title, 'PERFECT VENT');

  // C. Missing the sweet-spot window (pressing early at t = 0.15) still lets standard 0.9 s vent finish cleanly
  const m = makeMockGear();
  m.gear.heat = 0.75;
  assert.equal(m.gear.thermalVent(), true);
  m.gear._stepVent(0.15);
  assert.equal(m.gear.thermalVent(), true, 'early second R marks missed without cancelling vent');
  assert.equal(m.gear.ventState.missed, true);
  m.gear._stepVent(0.30); // t = 0.45 inside band, but already missed
  assert.equal(m.gear.thermalVent(), true);
  assert.ok(m.gear._vent !== null, 'cannot retroactively score Perfect Vent after missing');
  m.gear._stepVent(0.50); // t = 0.95 -> standard finish
  assert.equal(m.gear._vent, null);
  assert.equal(m.gear.heat, 0);
  assert.equal(m.gear._overclockT, 3.5, 'missed window still finishes cleanly with standard Overclock');
  assert.equal(m.styles.at(-1).title, 'THERMAL VENT');
}

// --- 5. Surface-material classification & pooled WeaponFx scorch marks / ExoFx melee arc ---
{
  assert.equal(classifySurfaceMaterial(null, 'ground'), 'rock');
  assert.equal(classifySurfaceMaterial({ mesa: true }, 'ground'), 'rock');
  assert.equal(classifySurfaceMaterial({ surface: 'hull' }, 'ground'), 'metal');
  assert.equal(classifySurfaceMaterial({ surface: 'deck' }, 'ground'), 'metal');
  assert.equal(classifySurfaceMaterial({ wreck: true }, 'ground'), 'metal');
  assert.equal(classifySurfaceMaterial(null, 'ore'), 'crystal');
  assert.equal(classifySurfaceMaterial({ crystal: true }, 'ground'), 'crystal');
  assert.equal(classifySurfaceMaterial({ fungal: 'cap' }, 'ground'), 'fungal');
  assert.equal(classifySurfaceMaterial(null, 'critical'), 'critical');

  const scene = new THREE.Scene();
  const fx = new WeaponFx(scene, false);
  const initialChildren = scene.children.length;
  const dir = new THREE.Vector3(0, -1, 0);
  fx.impact(new THREE.Vector3(1, 0, 0), dir, 'rook', 'rock');
  fx.impact(new THREE.Vector3(2, 0, 0), dir, 'rook', 'metal');
  fx.impact(new THREE.Vector3(3, 0, 0), dir, 'rook', 'crystal');
  assert.equal(scene.children.length, initialChildren, 'surface sparks & scorch marks allocate zero scene objects');
  const activeScorches = fx.scorches.filter((s) => s.ttl > 0);
  assert.equal(activeScorches.length, 3, 'three pooled glow scorch marks emitted');
  fx.update(2.2, true);
  assert.equal(fx.scorches.filter((s) => s.ttl > 0).length, 0, 'scorch marks expire cleanly');

  const exo = new ExoFx(scene);
  const exoChildren = scene.children.length;
  exo.triggerMeleeArc(new THREE.Vector3(0, 1.15, 0), new THREE.Vector3(0, 0, -1), true);
  assert.equal(scene.children.length, exoChildren, 'melee shockwave arc allocates zero scene objects');
  assert.equal(exo.meleeGroup.visible, true);
  assert.equal(exo.meleeArcMesh.layers.mask, 2, 'melee arc sits on layer 1');
  exo.update(0.5, { visible: true });
  assert.equal(exo.meleeGroup.visible, false, 'melee arc hides after finishing');
}

console.log('Exo-Melee, Counter-Parry, Active Thermal Vent & surface-material spark checks passed.');
