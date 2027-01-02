// The field kit in use: lockers and salvage pods to open, the three held tools
// (mining beam, blaster, grappling hook), what they do to the world, and the
// suit shield. The pack itself is src/inventory.js; Wardens are src/wardens.js.
import * as THREE from 'three';
import { WeaponFx } from './weaponFx.js';
import { traceCover } from './cover.js';
import { Builder } from './builder.js';
import { clamp, damp } from './util.js';
import { GEAR, ITEMS } from './inventory.js';
import { FRAMES, FRAME_KEY_CODES, baseDamage, effectiveFrame, equipFrame, equippedFrame, equippedMod, frameUnlocked, recoverFrame } from './armory.js';
import { equippedOrdnance, cycleOrdnance as cycleOrdnanceSpec, ORDNANCE_BY_ID } from './ordnance.js';
import { buildFrameModel, buildFieldTool } from './frameModels.js';
import { FrameRack } from './frameRack.js';
import { lockerLids, dressCase } from './lockerModels.js';
import { computeSkillMods, suitVitals, suitSystems } from './skills.js';
import { computeCyberwareMods } from './cyberware.js';
import { computeRelicMods } from './relics.js';
import { computeContrabandMods } from './contraband.js';
import { computeMasteryMods } from './mastery.js';
import { CACHES, LOCKERS, VAULTS } from './gearSites.js';
import { WARDEN_CORE_CRIT_MULT, WARDEN_CRIT_MULT, WARDEN_HP, eyePos } from './wardens.js';

const BEAM_RANGE = 15;
export const BEAM_SWEET = 0.55; // heat threshold where the mining beam runs hot
export const MELEE_DURATION = 0.38;
export const MELEE_COOLDOWN = 0.75;
export const MELEE_RANGE = 3.4;
export const MELEE_CONE_DEG = 70;
export const MELEE_PARRY_STAGGER_RADIUS = 5.0;
export const MELEE_PARRY_SHIELD = 20;
export const MELEE_PARRY_HEAT_SHED = 0.35;
export const MELEE_TOUCH_PROXIMITY = 6.0;
export const EXECUTION_HP_RATIO = 0.28;
export const EXECUTION_RANGE = 7.5;
export const EXECUTION_ARM_RANGE = 10.5;
export const VENT_DURATION = 0.9;
export const VENT_SWEET_START = 0.32;
export const VENT_SWEET_END = 0.58;
export const VENT_PERFECT_BONUS_MUL = 0.15;
export const VENT_PERFECT_BONUS_SEC = 1.0;
const CHUNK = 5; // units that break off at once
const SHATTER_RADIUS = 14.5;
const HOOK_SPEED = 120;
const UP = new THREE.Vector3(0, 1, 0);
const COLORS = Object.fromEntries(Object.entries(ITEMS).map(([id, i]) => [id, new THREE.Color(i.color)]));
const BEAM_COOL = new THREE.Color(0xeaffff), BEAM_HOT = new THREE.Color(0xfff3b0);
const HALO_COOL = new THREE.Color(0x7ff0ff), HALO_HOT = new THREE.Color(0xffaa44);
const VAULT_CALM = new THREE.Color(0xd96858), VAULT_WARY = new THREE.Color(0xffc864);
const VAULT_HOSTILE = new THREE.Color(0xff3d4a), VAULT_CLEARED = new THREE.Color(0x7fffe0);
const glow = (color, extra = {}) => new THREE.MeshBasicMaterial({ color, fog: false, ...extra });
const boltFlow = (controls, crit) => crit ? 1 + (controls?.parkourFlow || 0) * 0.08 : 1;

// Pure 6-pair elemental alchemy matrix shared across Vault Wardens and Frontier Raiders.
// Combining any two distinct active elements triggers one of six deterministic reactions.
export function detectElementalReaction(incomingElement, target) {
  if (!incomingElement || !target) return null;
  const cryo = (target.cryoT || 0) > 0 || target.aura === 'cryo';
  const burn = (target.burnT || 0) > 0 || target.aura === 'solar';
  const voided = (target.voidT || 0) > 0 || target.aura === 'void';
  const arced = (target.arcT || 0) > 0;
  const primed = (target.primed || 0) > 0;
  if ((incomingElement === 'solar' && cryo) || (incomingElement === 'cryo' && burn)) return 'thermal';
  if (incomingElement === 'arc' && cryo) return 'superconduct';
  if ((incomingElement === 'void' && burn) || (incomingElement === 'solar' && voided)) return 'singularity';
  if ((incomingElement === 'void' && cryo) || (incomingElement === 'cryo' && voided)) return 'fracture';
  if ((incomingElement === 'arc' && burn) || (incomingElement === 'solar' && arced)) return 'plasmaArc';
  if (incomingElement === 'arc' && (primed || voided)) return 'overload';
  return null;
}

// Mining speed bonus when feathering the beam in its thermal sweet spot.
export function beamHeatBonus(heat) {
  if (heat < BEAM_SWEET) return 1;
  return 1 + 0.5 * clamp((heat - BEAM_SWEET) / (1 - BEAM_SWEET), 0, 1);
}

// Pure Exo-Melee cone test: 3.4 m range in a 70° forward cone (point-blank forgiving).
export function inMeleeCone(origin, forward, targetPos, range = MELEE_RANGE, coneDeg = MELEE_CONE_DEG) {
  if (!origin || !forward || !targetPos) return { hit: false, dist: Infinity, dot: -1 };
  const dx = targetPos.x - origin.x;
  const dy = targetPos.y - origin.y;
  const dz = targetPos.z - origin.z;
  const horiz = Math.hypot(dx, dz);
  if (horiz > range || Math.abs(dy) > 2.6) return { hit: false, dist: horiz, dot: -1 };
  if (horiz < 0.65) return { hit: true, dist: horiz, dot: 1 };
  const fx = forward.x || 0, fz = forward.z || 0;
  const fl = Math.hypot(fx, fz);
  if (fl < 1e-6) return { hit: false, dist: horiz, dot: -1 };
  const dot = (dx * fx + dz * fz) / (horiz * fl);
  const minDot = Math.cos((coneDeg * 0.5 * Math.PI) / 180);
  return { hit: dot >= minDot, dist: horiz, dot };
}

// True while a Frontier Raider is in its parryable lunge windup or leap.
export function isParryableLunge(foe) {
  return Boolean(foe && !foe.dead && ((foe.charge || 0) > 0.55 || (foe.lunge || 0) > 0));
}

// Pure Kinetic Execution candidate detector: finds the closest staggered or
// critical-HP (<28%) non-boss Raider or Vault Warden inside the forward arc.
export function findExecutionTarget(origin, forward, foes, wardens, range = EXECUTION_RANGE) {
  if (!origin || !forward) return null;
  let best = null;
  let bestDist = range;
  const check = (ent, isWarden) => {
    if (!ent || ent.dead || ent.boss || !ent.pos) return;
    const maxHp = ent.maxHp || (isWarden ? WARDEN_HP : 75);
    const hpRatio = (ent.hp ?? maxHp) / Math.max(1, maxHp);
    const vulnerable = (ent.stagger || 0) > 0.15 || hpRatio <= EXECUTION_HP_RATIO;
    if (!vulnerable) return;
    const res = inMeleeCone(origin, forward, ent.pos, bestDist, 85);
    if (!res.hit || res.dist >= bestDist) return;
    bestDist = res.dist;
    best = { entity: ent, isWarden, dist: res.dist, hpRatio, staggered: (ent.stagger || 0) > 0.15 };
  };
  if (Array.isArray(foes)) {
    for (const f of foes) check(f, false);
  }
  if (Array.isArray(wardens)) {
    for (const w of wardens) check(w, true);
  }
  return best;
}

// Active Thermal Vent sweet-spot window (seconds inside the 0.9 s cycle).
export function isVentSweetSpot(t) {
  return t >= VENT_SWEET_START && t <= VENT_SWEET_END;
}

// Pure staged Active Thermal Vent timeline driver over 0.9 s:
// latch -> shroudOpen -> cryoVapour -> snapShut -> harmonicWake
export function ventAt(t) {
  const time = clamp(t, 0, VENT_DURATION);
  const progress = time / VENT_DURATION;
  let phase = 'harmonicWake';
  if (time < 0.14) phase = 'latch';
  else if (time < VENT_SWEET_START) phase = 'shroudOpen';
  else if (time <= VENT_SWEET_END) phase = 'cryoVapour';
  else if (time < 0.76) phase = 'snapShut';

  let shroud = 0;
  if (time < 0.14) shroud = (time / 0.14) * 0.25;
  else if (time < VENT_SWEET_START) shroud = 0.25 + ((time - 0.14) / (VENT_SWEET_START - 0.14)) * 0.75;
  else if (time <= VENT_SWEET_END) shroud = 1;
  else if (time < 0.76) shroud = 1 - (time - VENT_SWEET_END) / (0.76 - VENT_SWEET_END);
  else shroud = 0;

  let hand = 0;
  if (time < 0.14) hand = (time / 0.14) * 0.85;
  else if (time < VENT_SWEET_START) hand = 0.85 + ((time - 0.14) / (VENT_SWEET_START - 0.14)) * 0.15;
  else if (time <= VENT_SWEET_END) hand = 1 - ((time - VENT_SWEET_START) / (VENT_SWEET_END - VENT_SWEET_START)) * 0.2;
  else if (time < 0.76) hand = 0.8 * (1 - (time - VENT_SWEET_END) / (0.76 - VENT_SWEET_END));
  else hand = 0;

  const vapour = time >= 0.26 && time <= 0.64
    ? Math.sin(clamp((time - 0.26) / 0.38, 0, 1) * Math.PI)
    : 0;
  const wake = time >= 0.72
    ? clamp((time - 0.72) / (VENT_DURATION - 0.72), 0, 1)
    : 0;

  return {
    t: time,
    progress,
    phase,
    shroud: clamp(shroud, 0, 1),
    hand: clamp(hand, 0, 1),
    vapour: clamp(vapour, 0, 1),
    wake,
    inSweetSpot: isVentSweetSpot(time),
    done: time >= VENT_DURATION,
  };
}

// Classify non-enemy blaster hits into rock, metal, or crystal (preserving combat/bio kinds).
export function classifySurfaceMaterial(obstacle, kind = 'ground') {
  if (kind === 'critical' || kind === 'armor' || kind === 'fungal' || kind === 'wildlife') return kind;
  if (obstacle?.fungal) return 'fungal';
  if (obstacle?.wildlife) return 'wildlife';
  if (kind === 'ore' || kind === 'crystal' || obstacle?.crystal || obstacle?.surface === 'crystal'
    || obstacle?.item === 'beryl' || obstacle?.item === 'quartz' || obstacle?.item === 'sungold') {
    return 'crystal';
  }
  const surf = obstacle?.surface;
  if (kind === 'hull' || kind === 'metal' || obstacle?.wreck || obstacle?.frame
    || surf === 'hull' || surf === 'deck' || surf === 'grate' || surf === 'pad') {
    return 'metal';
  }
  return 'rock';
}

function buildHook(mats) {
  const b = new Builder(), g = new THREE.Group();
  b.cyl(0.018, 0.026, 0.12, 8, mats.hullDark, 0, 0, 0.02, { rotX: Math.PI / 2 });
  for (let i = 0; i < 3; i++) b.box(0.014, 0.07, 0.022, mats.hull, 0, 0.04, -0.03, { rotX: -0.7, matrix: new THREE.Matrix4().makeRotationZ((i / 3) * Math.PI * 2) });
  b.finish(g);
  g.traverse((o) => { o.frustumCulled = false; });
  return g;
}

export class Gear {
  // on: { recall(), progress(), milestone(key), opened(cache, isNewGear) }
  constructor(scene, { mats, camera, controls, pack, deposits, wardens, encounters = null, patrols = null, worldEvents = null, choirVaults = null, colossus = null, convoy = null, phaseShift = null, player = null, outside, solids, ground, sound, hud, flash, on, reducedMotion = false, lightPool = null }) {
    Object.assign(this, { scene, camera, controls, pack, deposits, wardens, encounters, patrols, worldEvents, choirVaults, colossus, convoy, phaseShift, player, outside, solids, ground, sound, hud, flash, on });
    this.tool = null; // what the player chose to hold
    this._pendingFrame = null;
    this._releaseTrigger = false;
    this.allowed = this.paused = false;
    this.heat = 0;
    this.jammed = false;
    this.shield = this.shieldMax = 100;
    this.sinceHit = 99;
    this.cellSpent = 0;
    this._owed = 0; this._cool = 0; this._hum = 0; this._was = false; this._kick = 0; this._draw = 0; this._aimT = 0; this._fullT = 0; this._arcT = 0; this._lanceCool = 0; this._wasAds = false; this._overclockT = 0; this._overclockMax = 3.5; this._overclockBonusMul = 0;
    this._execBuffT = 0; this._execIframeT = 0; this._ventBuffShots = 0; this._skillBuffT = 0;
    this.executionReady = null;
    this.contrabandMods = null;
    this._vent = null;
    this._meleeT = 0;
    this._meleeCool = 0;
    this._meleeParry = false;
    this._meleeFxArm = null;
    if (this.meleeArcGroup) this.meleeArcGroup.visible = false;
    this.aim = null; // { deposit | warden | raider | barrel | reach }
    this.hook = { state: 'idle', at: new THREE.Vector3(), to: new THREE.Vector3(), dir: new THREE.Vector3(), out: 0, miss: false, warden: null, raider: null };

    this.fx = new WeaponFx(scene, reducedMotion, { lightPool });
    this.reducedMotion = reducedMotion;
    this.models = { multitool: buildFieldTool(mats, 'multitool'), grapple: buildFieldTool(mats, 'grapple') };
    this.mats = mats;
    this.frameModels = new Map();
    this._flashTime = 0;
    this._shatterTime = 0;
    this.hand = new THREE.Group();
    this.hand.add(...Object.values(this.models));
    // Mount sculpted 1st-person Exo-Suit gloved hands & forearms so tools never float in mid-air!
    if (this.player?.fpArms) this.hand.add(this.player.fpArms);
    this.claw = buildHook(mats);
    this.claw.visible = false;
    const line = new THREE.CylinderGeometry(1, 1, 1, 7, 1, true);
    const strand = (mat) => { const m = new THREE.Mesh(line, mat); m.layers.set(1); m.frustumCulled = m.visible = false; return m; };
    this.beam = strand(glow(0xeaffff));
    this.halo = strand(glow(0x7ff0ff, { transparent: true, opacity: 0.35, depthWrite: false }));
    this.arc = strand(glow(0x8ef4ff, { transparent: true, opacity: 0.9, depthWrite: false }));
    this.rope = strand(glow(0x241c2e));
    this.spot = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 0), glow(0xeaffff));
    this.spot.layers.set(1); this.spot.visible = false;
    const ripple = new Builder();
    this.rippleMat = glow(0x90eeff, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    ripple.add(new THREE.TorusGeometry(1, 0.009, 4, 48).rotateX(Math.PI / 2), this.rippleMat, { ink: false });
    for (let i = 0; i < 8; i++) {
      const arc = new THREE.TorusGeometry(0.81, 0.006, 4, 4, Math.PI / 6);
      ripple.add(arc.rotateZ(i * Math.PI / 4).rotateX(Math.PI * 0.42), this.rippleMat, { ink: false });
    }
    this.ripple = ripple.finish(scene, { layer: 1 });
    this.ripple.visible = false;

    this.bolts = Array.from({ length: 32 }, () => ({ life: 0, pos: new THREE.Vector3(), dir: new THREE.Vector3() }));
    this.bits = Array.from({ length: 140 }, () => ({ life: 0, span: 1, size: 0.1, home: false, pos: new THREE.Vector3(), vel: new THREE.Vector3() }));
    this.bitMesh = this._instances(new THREE.OctahedronGeometry(1, 0), glow(0xffffff), this.bits.length);
    this.bits.forEach((_, i) => this.bitMesh.setColorAt(i, COLORS.ferrite));
    this._bit = 0;
    this._bitsActive = false;
    // Physical Tactical Ordnance System: Resonance Frag, Solar MIRV Cluster,
    // Cryo Stasis Dome, and Void Seeker Swarm (all layer 1, 0 draw cost idle).
    this.grenadeCool = 0;
    this.grenadeCoolMax = 7.0;
    this.grenadeState = {
      active: false, ordnanceId: 'frag', pos: new THREE.Vector3(), vel: new THREE.Vector3(),
      timer: 0, element: 'solar', bounced: false,
    };
    this.grenadeMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 1), glow(0xffd24a));
    this.grenadeMesh.layers.set(1);
    this.grenadeMesh.visible = false;

    // Pooled 4 MIRV sub-munitions
    this.mirvBombs = Array.from({ length: 4 }, () => {
      const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), glow(0xff8a3d));
      mesh.layers.set(1);
      mesh.visible = false;
      scene.add(mesh);
      return { active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), timer: 0, mesh };
    });

    // Pooled 3D Geodesic Cryo Stasis Dome (translucent crystal shell + dual frost rings)
    this.stasisField = { active: false, pos: new THREE.Vector3(), ttl: 0, maxTtl: 5.0, radius: 6.8, tickAcc: 0 };
    this.stasisGroup = new THREE.Group();
    this.stasisShellMat = glow(0x7ce8ff, { transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
    this.stasisWireMat = glow(0xb8f6ff, { wireframe: true, transparent: true, opacity: 0.55, depthWrite: false });
    this.stasisShell = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), this.stasisShellMat);
    this.stasisWire = new THREE.Mesh(new THREE.IcosahedronGeometry(1.01, 1), this.stasisWireMat);
    this.stasisRingA = new THREE.Mesh(new THREE.TorusGeometry(0.96, 0.018, 6, 32), this.stasisWireMat);
    this.stasisRingA.rotation.x = Math.PI / 2;
    this.stasisRingB = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.014, 6, 28), this.stasisWireMat);
    this.stasisRingB.rotation.x = Math.PI / 2.6;
    this.stasisGroup.add(this.stasisShell, this.stasisWire, this.stasisRingA, this.stasisRingB);
    this.stasisGroup.traverse((o) => o.layers.set(1));
    this.stasisGroup.visible = false;

    // Pooled 3 Void Seeker Swarm homing micro-drones
    const seekerGeo = new THREE.ConeGeometry(0.14, 0.44, 5).rotateX(Math.PI / 2);
    const seekerRingGeo = new THREE.TorusGeometry(0.22, 0.025, 5, 14);
    this.seekers = Array.from({ length: 3 }, () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(seekerGeo, glow(0xd49bff));
      const ring = new THREE.Mesh(seekerRingGeo, glow(0x7ef6ff, { transparent: true, opacity: 0.85 }));
      g.add(body, ring);
      g.traverse((o) => o.layers.set(1));
      g.visible = false;
      scene.add(g);
      return {
        active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
        ttl: 0, target: null, targetKind: null, mesh: g,
      };
    });

    scene.add(this.hand, this.claw, this.beam, this.halo, this.arc, this.rope, this.spot, this.grenadeMesh, this.stasisGroup);

    // Pooled Layer-1 3D Cyber-Arm Melee FX (Harmonic Mantis Blades & Choir Monowire Whip; 0 draw cost idle)
    this.meleeArcGroup = new THREE.Group();
    this.meleeArcGroup.visible = false;
    this.mantisArcMat = glow(0xff9c4a, { transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide });
    const slashGeo = new THREE.RingGeometry(1.15, 1.85, 22, 1, -0.95, 1.9);
    slashGeo.rotateX(-Math.PI / 2);
    this.mantisArcA = new THREE.Mesh(slashGeo, this.mantisArcMat);
    this.mantisArcA.rotation.z = 0.42;
    this.mantisArcB = new THREE.Mesh(slashGeo, this.mantisArcMat);
    this.mantisArcB.rotation.z = -0.42;
    this.monowireArcMat = glow(0xd49bff, { transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide });
    const whipGeo = new THREE.RingGeometry(3.6, 4.15, 32, 1, -1.0, 2.0);
    whipGeo.rotateX(-Math.PI / 2);
    this.monowireArc = new THREE.Mesh(whipGeo, this.monowireArcMat);
    this.meleeArcGroup.add(this.mantisArcA, this.mantisArcB, this.monowireArc);
    this.meleeArcGroup.traverse((o) => o.layers.set(1));
    scene.add(this.meleeArcGroup);
    this._meleeFxArm = null;

    this._ray = new THREE.Raycaster();
    this._dir = new THREE.Vector3(); this._tip = new THREE.Vector3(); this._at = new THREE.Vector3(); this._v = new THREE.Vector3(); this._w = new THREE.Vector3();
    this._q = new THREE.Quaternion(); this._m = new THREE.Matrix4(); this._s = new THREE.Vector3(); this._c = new THREE.Color();

    this._buildCaches(mats);
    pack.onChange = (reason) => {
      this.refresh();
      if (reason === 'modCraft') {
        this.sound.play('craft', { gain: 0.78, pitch: 1.15 });
        this.on.haptic?.(0.22, 0.4, 70);
        return;
      }
      if (reason === 'modFit') {
        this.sound.play('modFit', { gain: 0.72, pitch: this.frame?.pitch ?? 1 });
        this.on.haptic?.(0.18, 0.34, 55);
        return;
      }
      if (reason === 'ordnanceCraft') {
        this.sound.play('craft', { gain: 0.8, pitch: 1.08 });
        this.on.haptic?.(0.24, 0.42, 75);
        return;
      }
      if (reason === 'ordnanceEquip') {
        this.sound.play('modFit', { gain: 0.74, pitch: 1.12 });
        this.on.haptic?.(0.18, 0.34, 55);
        return;
      }
      if (reason === 'exocraftCraft' || reason === 'exocraftFit') {
        this.sound.play('exocraftMod', { gain: 0.76, pitch: reason === 'exocraftCraft' ? 1.08 : 1.0 });
        this.on.haptic?.(0.2, 0.36, 65);
        return;
      }
      if (reason !== 'frame') return;
      if (this.tool !== 'blaster') this.select('blaster');
      else this.sound.play('toolReady', { gain: 0.68, pitch: this.frame.pitch });
      this.on.haptic?.(0.2, 0.36, 60);
    };
    this.refresh();
  }

  _instances(geo, mat, n) {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.layers.set(1);
    m.frustumCulled = false;
    m.count = 0;
    this.scene.add(m);
    return m;
  }

  // In hand and allowed to fire right now.
  get ready() { return this.allowed && Boolean(this.tool) && !this.paused; }
  get overclock() { return this._overclockT > 0 ? clamp(this._overclockT / (this._overclockMax || 3.5), 0, 1) : 0; }
  get frameMod() { return this.pack?.codex && this.frame ? equippedMod(this.pack.codex, this.frame.id) : null; }
  get overclockDur() { return this.frameMod?.overclockDuration ?? 3.5; }
  get overclockMul() { return this._overclockT > 0 ? (this.frameMod?.overclockMul ?? 1.4) + (this._overclockBonusMul || 0) : 1; }
  get meleeActive() { return this._meleeT > 0; }
  get meleeProgress() { return this._meleeT > 0 ? clamp(1 - this._meleeT / MELEE_DURATION, 0, 1) : 0; }
  get ventState() {
    if (!this._vent) return null;
    const v = ventAt(this._vent.t);
    return { ...v, active: true, missed: Boolean(this._vent.missedSweet) };
  }
  _taggedCritBonus(target) { return this.visorScanner?.isTagged?.(target) ? (0.2 + (this.cyberMods?.taggedCritBonus ?? 0)) : 0; }

  surfaceAt(x, z) { return Math.max(this.ground(x, z), this.outside.mesaTop(x, z) ?? -Infinity); }

  // --- lockers and salvage pods
  _buildCaches(mats) {
    const b = new Builder();
    const { lids, print } = lockerLids(mats, CACHES.length);
    this.lids = lids;
    this.obstacles = [];
    this.caches = CACHES.map((c) => {
      const y = c.id === 'multitool' ? -2.75 : this.ground(c.x, c.z);
      const locker = Boolean(c.gear), w = locker ? 1.7 : 1.2, h = locker ? 0.8 : 0.6, d = locker ? 1 : 0.9;
      const matrix = new THREE.Matrix4().makeRotationY(c.yaw).setPosition(c.x, y, c.z);
      const box = (bw, bh, bd, mat, bx, by, bz, opts) => b.box(bw, bh, bd, mat, bx, by, bz, { matrix, ...opts });
      box(w + 0.2, 0.3, d + 0.2, mats.dark, 0, 0, 0);
      box(w, h, d, locker ? mats.hull : mats.hullDark, 0, h / 2 + 0.1, 0);
      box(w + 0.02, 0.14, d + 0.02, locker ? mats.shipTeal : mats.rust, 0, h * 0.45, 0, { ink: false });
      box(w - 0.24, 0.02, d - 0.24, mats.screenBody, 0, h + 0.11, 0, { ink: false }); // the dark inside, seen once the lid is up
      dressCase(b, mats, print, { w, h, d, gear: c.gear }, matrix);
      this.obstacles.push({ x: c.x, z: c.z, r: w * 0.55, y0: y - 1, y1: y + h + 0.5, zone: 'outdoors', surface: 'hull' });
      return { ...c, y, w, h, d, open: 0, isOpen: false };
    });
    const vaultLampMatrices = [];
    for (const v of VAULTS) {
      const y = this.ground(v.x, v.z);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.4, x = v.x + Math.cos(a) * 5, z = v.z + Math.sin(a) * 5, gy = this.ground(x, z);
        b.box(0.9, 3.8, 0.7, mats.shipHullDark, x, gy + 1.7, z, { rotY: -a, rotZ: 0.12 });
        b.box(1.3, 0.5, 1.1, mats.dark, x, gy + 0.1, z, { rotY: -a });
        vaultLampMatrices.push(new THREE.Matrix4().makeRotationY(-a).setPosition(x - Math.cos(a) * 0.5, gy + 1.9, z - Math.sin(a) * 0.5));
        this.obstacles.push({ x, z, r: 0.66, y0: gy - 1, y1: gy + 3.65, zone: 'outdoors', surface: 'hull' });
      }
      const ring = new THREE.TorusGeometry(5, 0.12, 5, 40).rotateX(Math.PI / 2).translate(v.x, y + 0.12, v.z);
      b.add(ring, mats.frame, { ink: false });
    }
    this.sites = b.finish(this.scene);
    const n = this.caches.length;
    this.lamps = this._instances(new THREE.BoxGeometry(0.34, 0.09, 0.06), glow(0xffffff), n);
    this.pillars = this._instances(new THREE.CylinderGeometry(0.07, 0.34, 1, 8, 1, true).translate(0, 0.5, 0), glow(0xffffff, { transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }), n);
    this.vaultLamps = this._instances(new THREE.BoxGeometry(0.12, 2.3, 0.1), glow(0xffffff), vaultLampMatrices.length);
    this.lamps.count = this.pillars.count = n;
    this.vaultLamps.count = vaultLampMatrices.length;
    vaultLampMatrices.forEach((m, i) => { this.vaultLamps.setMatrixAt(i, m); this.vaultLamps.setColorAt(i, VAULT_CALM); });
    this.vaultLamps.instanceMatrix.needsUpdate = true;
    this.caches.forEach((c, i) => this.pillars.setColorAt(i, c.gear ? COLORS.beryl : COLORS.sungold));
    this.sites.add(this.lids, this.lamps, this.pillars, this.vaultLamps);
    this._drawCaches(0, true);
    this._drawVaultLamps(0);
  }

  _drawCaches(dt, force = false) {
    this.caches.forEach((c, i) => {
      const want = c.isOpen ? 1 : 0;
      if (!force && c.open === want) return;
      c.open = force ? want : clamp(c.open + (want ? dt : -dt) * 2.2, 0, 1);
      const root = this._m.makeRotationY(c.yaw).setPosition(c.x, c.y, c.z);
      const swing = c.open * c.open * (3 - 2 * c.open);
      const lid = new THREE.Matrix4().makeRotationX(-swing * 1.9).setPosition(0, c.h + 0.1, -c.d / 2).premultiply(root).scale(this._s.set(c.w, 0.14, c.d));
      this.lids.setMatrixAt(i, lid);
      this.lamps.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0, c.h * 0.8, c.d / 2 + 0.03).premultiply(root));
      this.lamps.setColorAt(i, c.isOpen ? COLORS.ferrite : c.gear ? COLORS.beryl : COLORS.sungold);
      this.pillars.setMatrixAt(i, new THREE.Matrix4().makeScale(1, (c.gear ? 16 : 5) * (1 - swing), 1).setPosition(c.x, c.y + c.h, c.z));
      for (const m of [this.lids, this.lamps, this.pillars]) m.instanceMatrix.needsUpdate = true;
      this.lamps.instanceColor.needsUpdate = true;
    });
  }

  openCache(id) {
    const c = this.caches.find((o) => o.id === id);
    if (!c || c.isOpen) return false;
    const loot = this.pack.openCache(c);
    if (!loot) {
      if (!c.isOpen) this.flash('No room in your pack. Drop something first.');
      return false;
    }
    const { fresh, give } = loot;
    this._at.set(c.x, c.y + c.h + 0.3, c.z);
    for (const [item, n] of Object.entries(give)) { this.hud.gain(item, n); this._burst(this._at, COLORS[item], 5, true); }
    if (fresh && c.gear === 'blaster') {
      for (const f of FRAMES.slice(0, 2)) this.hud.frameGain?.(f);
    }
    this.sound.play('cacheOpen', { gain: 0.9 });
    if (fresh && GEAR[c.gear].tool) this.select(c.gear);
    if (['multitool', 'blaster', 'grapple', 'jetpack'].every((g) => this.pack.has(g))) this.on.milestone('outfitted');
    this.on.opened(c, fresh);
    return true;
  }

  // The next locker still holding something this player does not have.
  get nextLocker() { return this.caches.find((c) => c.gear && !c.isOpen && !this.pack.has(c.gear)) ?? null; }

  nearestCache(from, range) {
    let best = null, d = range;
    for (const c of this.caches) { const k = Math.hypot(c.x - from.x, c.z - from.z); if (!c.isOpen && k < d) { d = k; best = c; } }
    return best;
  }

  wardenDown(w) {
    const drop = recoverFrame(this.pack.codex, w.boss);
    if (drop) {
      this._burst(w.pos, this._c.set(drop.color), 14, true);
      const partner = FRAMES.find((f) => f.id === (w.boss ? 'helion' : 'kestrel'));
      this.hud.frameGain?.(partner);
      this.hud.frameGain?.(drop);
      this.sound.play('toolReady', { gain: 0.8, pitch: 1.35 });
      this.flash(`${drop.name} and ${partner.name} recovered. ${this.pack.has('blaster') ? 'Equip them in your pack.' : 'Find the blaster locker to use them.'}`);
    }
    if (this.skillMods?.siphonShield) this.shield = Math.min(this.shieldMax, this.shield + this.skillMods.siphonShield);
    if (w.boss) {
      this._burst(w.pos, COLORS.sungold, 26, true);
      this._burst(w.pos, COLORS.core, 22);
      this.sound.play('bossDown', { at: w.pos, ref: 30, gain: 1 });
      this.on?.haptic?.(0.9, 1.0, 320);
      this._gain('core', 3);
      this._gain('sungold', 45);
      this._gain('beryl', 25);
      this.on?.style?.('OVERLORD FELLED', '+3 CORE · +45 GOLD', 'crimson');
      this.on.milestone('overlord');
      return;
    }
    this._burst(w.pos, COLORS.core, 16);
    this._burst(w.pos, COLORS.ferrite, 6, true);
    this.sound.play('wardenDown', { at: w.pos, ref: 20, gain: 1 });
    this._gain('core', 1);
    this._gain('ferrite', 5);
  }

  // --- state that follows the pack & character evolution skill tree
  refresh() {
    const { pack, controls } = this;
    const sk = computeSkillMods(pack.codex);
    const oldBonus = this.skillMods?.shieldBonus ?? 0;
    this.skillMods = sk;
    controls.paceMul = sk.speedMul;
    // main.js scales these two by the weather every frame, so it reads them from here.
    const systems = suitSystems(pack, sk);
    this.jetBurn = systems.jetBurn;
    controls.launchMul = sk.launchMul;
    controls.jetBurn = this.jetBurn;
    controls.jetPower = (pack.built('nozzles') ? 1.3 : 1) * (sk.jetMul > 1 ? 1.12 : 1);
    const phase = pack.built('phase');
    const prevMax = controls.dashMax ?? 2;
    controls.dashMax = systems.dashMax;
    if (controls.dashMax > prevMax) controls.dashCharges = Math.min(controls.dashMax, (controls.dashCharges ?? 2) + (controls.dashMax - prevMax));
    else if (controls.dashCharges > controls.dashMax) controls.dashCharges = controls.dashMax;
    this.dashRecharge = systems.dashRecharge;
    controls.dashRecharge = this.dashRecharge;
    controls.exoPower = (pack.built('nozzles') ? 1.22 : 1) * (phase ? 1.08 : 1) * sk.speedMul;
    this.beamRate = systems.beamRate;
    this.boltDamage = baseDamage(pack.codex, sk);
    const frame = equippedFrame(pack.codex);
    if (frame !== this.frame) {
      this._cancelFrame();
      this._releaseTrigger = Boolean(this.frame && controls.trigger);
      this.frame = frame;
      if (this.models) {
        if (this.models.blaster) this.hand.remove(this.models.blaster);
        if (!this.frameModels.has(frame)) this.frameModels.set(frame, buildFrameModel(this.mats, frame));
        this.models.blaster = this.frameModels.get(frame);
        this.hand.add(this.models.blaster);
        if (this.tool === 'blaster') this._draw = this._flashTime = this._kick = 0;
      }
    }
    this.lanceUpgraded = pack.built('lance');
    this.hookRange = systems.hookRange;
    this.cyberMods = computeCyberwareMods(pack.codex);
    this.relicMods = computeRelicMods(pack.codex);
    this.contrabandMods = computeContrabandMods(pack.codex, this.frame?.id);
    this.masteryMods = computeMasteryMods(pack.codex);
    this.vitals = suitVitals(pack.built('weave'), sk);
    const stimMul = (this.medStimTimer || 0) > 0 ? 1.2 : 1;
    const max = Math.max(40, Math.round(
      (this.vitals.max + (this.relicMods?.shieldBonus || 0) + (this.crucibleMods?.shieldBonus || 0))
      * (this.contrabandMods?.shieldMaxMul ?? 1)
      * (this.masteryMods?.shieldMul ?? 1)
      * stimMul,
    ));
    if (max !== this.shieldMax) {
      // Free skill refunds must round-trip without healing. Keep fractional
      // charge across a respec, but still fill the new tanks on crafting Weave.
      this.shield = sk.shieldBonus !== oldBonus
        ? this.shield / this.shieldMax * max
        : Math.min(max, this.shield + Math.max(0, max - this.shieldMax));
      this.shieldMax = max;
    }
    for (const c of this.caches) c.isOpen = pack.codex.caches.has(c.id);
    if (this.tool && !pack.has(this.tool)) {
      this.tool = null;
      this._cancelFrame();
    }
    this.hud.refresh();
  }

  _drawVaultLamps(t) {
    if (!this.vaultLamps || !this.wardens?.sites) return;
    const pulse = 0.85 + 0.35 * Math.sin(t * 10);
    this.wardens.sites.forEach((site, vi) => {
      if (site.cleared) this._c.copy(VAULT_CLEARED);
      else if (site.hostile) this._c.copy(VAULT_HOSTILE).multiplyScalar(pulse);
      else if (site.warned) this._c.copy(VAULT_WARY);
      else this._c.copy(VAULT_CALM);
      for (let k = 0; k < 3; k++) this.vaultLamps.setColorAt(vi * 3 + k, this._c);
    });
    this.vaultLamps.instanceColor.needsUpdate = true;
  }

  select(id) {
    if (id && !this.pack.has(id)) {
      const c = LOCKERS.find((l) => l.gear === id);
      this.flash(c ? `${GEAR[id].name} not found yet. Its locker is marked on the survey map.` : 'Not found yet');
      return;
    }
    this._letGo();
    this._cancelFrame();
    this.tool = this.tool === id ? null : id;
    this._draw = 0;
    this.hud.refresh();
    this.sound.play('toolReady', { gain: 0.6, pitch: this.tool ? 1 + GEAR[this.tool].tool * 0.12 : 0.7 });
    if (this.tool && !this.allowed) this.flash(`${GEAR[this.tool].name} ready. It stays holstered until you are outside.`);
  }

  // Steps through the empty hand and every tool found.
  cycle(dir = 1) {
    const all = [null, ...this.pack.tools];
    if (all.length < 2) { this.flash('No tools yet. Look for the locker by the airlock ramp.'); return; }
    const next = all[(all.indexOf(this.tool) + dir + all.length) % all.length];
    if (next) this.select(next);
    else if (this.tool) this.select(this.tool);
  }

  // Keyboard previews are transient. Only releasing the bracket writes to the
  // Codex, plays the draw sound and builds a model. Touch and pad taps fit now.
  cycleFrame(dir = 1, input = 'keys') {
    if (!this.pack.has('blaster') || this.paused || this.controls.frozen) return null;
    const unlocked = FRAMES.filter((f) => frameUnlocked(this.pack.codex, f.id));
    if (unlocked.length < 2) return null;
    const cur = unlocked.includes(this._pendingFrame) ? this._pendingFrame : equippedFrame(this.pack.codex);
    const idx = unlocked.indexOf(cur);
    const next = unlocked[(idx + dir + unlocked.length) % unlocked.length];
    if (input === 'keys' && this._frameKeyHeld()) {
      this._pendingFrame = next;
      this._showRack(next, input);
      return next;
    }
    return this._fitFrame(next, input);
  }

  _frameKeyHeld() {
    return this.controls.keys?.has('BracketLeft') || this.controls.keys?.has('BracketRight');
  }

  scrollFrames(dir) {
    if (!this._pendingFrame || !this._frameKeyHeld()) return false;
    this.cycleFrame(dir);
    return true;
  }

  pickFrameKey(code, repeat) {
    const idx = FRAME_KEY_CODES.indexOf(code);
    if (!this._pendingFrame || !this._frameKeyHeld() || idx < 0 || idx >= FRAMES.length) return false;
    this.controls.keys.delete(code); // Digit4 must not engage the visor
    if (repeat) return true;
    this._pendingFrame = FRAMES[idx];
    this._showRack(this._pendingFrame, 'keys');
    return true;
  }

  releaseFrame() {
    if (!this._pendingFrame || this._frameKeyHeld()) return;
    this._fitFrame(this._pendingFrame, 'keys');
  }

  _cancelFrame() {
    this._pendingFrame = null;
    this._rack?.hide();
  }

  _fitFrame(frame, input) {
    this._pendingFrame = null;
    if (this.paused || this.controls.frozen || (this.controls.mode && this.controls.mode !== 'walk')) {
      this._cancelFrame();
      return null;
    }
    if (!frameUnlocked(this.pack.codex, frame.id)) {
      if (this.pack.has('blaster')) this._showRack(frame, input);
      else this._cancelFrame();
      return null;
    }
    if (equipFrame(this.pack, frame.id)) this._draw = 0.3;
    if (this.frame !== frame || !this.pack.has('blaster')) return null; // a newer expedition won the save race
    if (this.tool !== 'blaster') this.select('blaster');
    this._showRack(frame, input);
    return frame;
  }

  _showRack(frame, input) {
    if (!globalThis.document?.getElementById?.('app')) return;
    this._rack ??= new FrameRack((choice, source) => this._fitFrame(choice, source));
    this._rack.show(this.pack.codex, frame, input, Boolean(this._pendingFrame));
  }

  get activeOrdnance() {
    return equippedOrdnance(this.pack?.codex);
  }

  cycleOrdnance(dir = 1) {
    if (!this.pack?.codex) return null;
    const prev = this.activeOrdnance.id;
    const next = cycleOrdnanceSpec(this.pack, dir);
    if (next && next.id !== prev) {
      this.on?.style?.('ORDNANCE', next.name.toUpperCase(), next.element === 'cryo' || next.element === 'void' ? 'cyan' : 'amber');
    }
    return next;
  }

  // Launches the equipped Tactical Ordnance payload (Resonance Frag, Solar MIRV
  // Cluster, Cryo Stasis Dome, or Void Seeker Swarm).
  throwGrenade() {
    if (!this.allowed || this.paused || this.grenadeCool > 0 || this.grenadeState.active) return false;
    const spec = this.activeOrdnance;
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const el = spec.element === 'frame' ? (this.frame?.element || 'solar') : spec.element;
    const cdMul = (this.cyberMods?.ordnanceCdMul ?? 1) * (this.relicMods?.ordnanceCdMul ?? 1);
    const cd = (spec.cooldown || 7.0) * cdMul;
    this.grenadeCool = cd;
    this.grenadeCoolMax = cd;
    this._kick = Math.max(this._kick, 0.6);

    if (spec.id === 'seeker') {
      this._launchSeekers(dir, spec);
      this.sound.play('seekerLaunch', { gain: 0.85 });
      this.on?.haptic?.(0.32, 0.48, 95);
      return true;
    }

    const gs = this.grenadeState;
    gs.active = true;
    gs.ordnanceId = spec.id;
    gs.bounced = false;
    gs.timer = spec.id === 'stasis' ? 0.95 : 1.15;
    gs.element = el;
    gs.pos.copy(this.camera.position).addScaledVector(dir, 0.9);
    gs.vel.copy(dir).multiplyScalar(spec.id === 'mirv' ? 22 : 24);
    gs.vel.y += 4.5;
    const colHex = el === 'cryo' ? 0x7ce8ff : el === 'void' ? 0xc47dff : el === 'arc' ? 0x8eeaff : 0xffaa3d;
    this.grenadeMesh.material.color.setHex(colHex);
    this.grenadeMesh.position.copy(gs.pos);
    this.grenadeMesh.visible = true;
    this.sound.play('grenadeThrow', { gain: 0.78 });
    this.on?.haptic?.(0.24, 0.38, 70);
    return true;
  }

  _blastArea(pos, radius, baseDmg, el, { label = null, crackDeposits = true } = {}) {
    const effRadius = radius * (this.relicMods?.blastRadiusMul ?? 1);
    const effDmg = Math.round(baseDmg * (this.relicMods?.ordnanceDmgMul ?? 1) * (this.opMutators?.outgoingMul ?? 1));
    let hits = 0;
    if (this.dispatchProps?.damageJammersInRadius) {
      hits += this.dispatchProps.damageJammersInRadius(pos, effRadius, effDmg);
    }
    if (this.convoy?.alive) {
      if (this.convoy.hitArea(pos, effRadius, effDmg, { element: el }) > 0) hits++;
    }
    if (this.wardens?.members) {
      for (const w of this.wardens.members) {
        if (w.dead) continue;
        const d = w.pos.distanceTo(pos);
        if (d > effRadius) continue;
        const falloff = 1 - 0.3 * (d / effRadius);
        let dmg = Math.round(effDmg * falloff);
        const reaction = detectElementalReaction(el, w);
        if (el === 'cryo') {
          w.cryoT = Math.max(w.cryoT || 0, 4.5);
        } else if (el === 'solar') {
          w.burnT = Math.max(w.burnT || 0, 4.0);
          w.burnTick = 0;
        } else if (el === 'void') {
          w.primed = Math.max(w.primed || 0, 6.0);
          w.voidT = Math.max(w.voidT || 0, 4.0);
          const pull = this._v.subVectors(pos, w.pos).setY(0);
          const pl = pull.length();
          if (pl > 1.2) {
            pull.normalize();
            w.pos.addScaledVector(pull, Math.min(pl - 1.0, 4.5));
          }
        } else if (el === 'arc' && w.charge > 0.2) {
          dmg = Math.round(dmg * 1.25);
          w.stagger = 0.4;
        }
        this.wardens.damage(w, dmg, { crit: el === 'arc' && w.charge > 0.2, element: el });
        this.hud?.damagePop?.(dmg, { element: el, worldPos: w.pos, camera: this.camera });
        if (reaction) this._triggerReaction(reaction, w.pos, w, dmg, false);
        hits++;
      }
    }
    if (this.encounters?.foes) {
      const pending = [];
      for (const f of this.encounters.foes) {
        if (f.dead) continue;
        const d = f.pos.distanceTo(pos);
        if (d > radius) continue;
        const r = detectElementalReaction(el, f);
        if (r) pending.push({ foe: f, reaction: r });
      }
      hits += this.encounters.shatterNear(pos, radius, baseDmg, { element: el, wardens: null });
      for (const item of pending) {
        this._triggerReaction(item.reaction, item.foe.pos, item.foe, baseDmg, true);
      }
    }
    if (this.patrols?.drones) {
      for (const dr of this.patrols.drones) {
        if (!dr.alive || !dr.pos) continue;
        if (dr.pos.distanceTo(pos) <= radius + 1.4) {
          this.patrols.damage?.(dr, baseDmg, { crit: false, element: el });
          hits++;
        }
      }
    }
    if (this.worldEvents?.shatterNear) {
      this.worldEvents.shatterNear(pos, radius, Math.round(baseDmg * 1.25), this.pack, (it, q) => this.hud.gain(it, q));
    }
    if (crackDeposits && this.deposits?.list) {
      for (const dep of this.deposits.list) {
        if (dep.left <= 0) continue;
        const hd = Math.hypot(dep.x - pos.x, dep.z - pos.z);
        if (hd > radius + dep.r) continue;
        const take = Math.min(8, this.pack.room(dep.item));
        if (take > 0) this._chip(dep, take, true);
      }
    }
    if (hits > 0 && label) {
      this.hud?.hitMark?.(true);
      this.on?.style?.(label, `${hits} HIT`, el === 'cryo' || el === 'void' ? 'cyan' : 'amber');
    }
    return hits;
  }

  _detonateGrenade() {
    const gs = this.grenadeState;
    gs.active = false;
    this.grenadeMesh.visible = false;
    const ordId = gs.ordnanceId || 'frag';
    const el = gs.element || 'solar';

    if (ordId === 'stasis') {
      const spec = ORDNANCE_BY_ID.stasis;
      const sf = this.stasisField;
      sf.active = true;
      sf.pos.copy(gs.pos);
      sf.pos.y = this.surfaceAt(sf.pos.x, sf.pos.z) + 0.12;
      sf.maxTtl = spec.duration;
      sf.ttl = spec.duration;
      sf.radius = spec.radius;
      sf.tickAcc = 0;
      this.stasisGroup.position.copy(sf.pos);
      this.stasisGroup.scale.setScalar(0.35);
      this.stasisGroup.visible = true;
      this._burst(sf.pos, this._c.setHex(0x7ce8ff), 24);
      this.sound.play('stasisDeploy', { at: sf.pos, ref: 30, gain: 0.94 });
      this.on?.haptic?.(0.55, 0.72, 160);
      this.on?.disturb?.(sf.pos, 38, 0.9);
      const hits = this._blastArea(sf.pos, sf.radius, 22, 'cryo', { label: 'CRYO STASIS', crackDeposits: false });
      return hits;
    }

    const col = this._c.setHex(el === 'cryo' ? 0x7ce8ff : el === 'void' ? 0xc47dff : el === 'arc' ? 0x8eeaff : 0xff8a3d);
    this._burst(gs.pos, col, 26);
    this._shatterTime = 0.45;
    this.ripple?.position.copy(gs.pos);
    this.sound.play(ordId === 'mirv' ? 'mirvSplit' : 'grenadeBlast', { at: gs.pos, ref: 28, gain: 0.98 });
    this.on?.haptic?.(0.75, 0.9, 200);
    this.on?.disturb?.(gs.pos, 50, 1.35);

    if (ordId === 'mirv') {
      const spec = ORDNANCE_BY_ID.mirv;
      const hits = this._blastArea(gs.pos, 7.5, 36, 'solar', { label: 'MIRV CLUSTER' });
      for (let i = 0; i < this.mirvBombs.length; i++) {
        const mb = this.mirvBombs[i];
        const ang = (i / this.mirvBombs.length) * Math.PI * 2 + 0.35;
        mb.active = true;
        mb.timer = 0.48 + i * 0.08;
        mb.pos.copy(gs.pos);
        mb.pos.y += 0.35;
        mb.vel.set(Math.cos(ang) * 9.5, 7.2 + (i % 2) * 1.4, Math.sin(ang) * 9.5);
        mb.mesh.position.copy(mb.pos);
        mb.mesh.visible = true;
      }
      if (!hits) this.on?.style?.('MIRV CLUSTER', `${spec.childCount} SUB-BOMBS`, 'amber');
      return hits;
    }

    return this._blastArea(gs.pos, 8.5, 48, el, { label: `${el.toUpperCase()} GRENADE` });
  }

  _launchSeekers(dir, spec) {
    const candidates = [];
    const origin = this.camera.position;
    const range = spec.lockRange || 48;
    const pushTarget = (entity, kind) => {
      if (!entity?.pos) return;
      const d = entity.pos.distanceTo(origin);
      if (d <= range) candidates.push({ entity, kind, d });
    };
    if (this.wardens?.members) {
      for (const w of this.wardens.members) if (!w.dead) pushTarget(w, 'warden');
    }
    if (this.encounters?.foes && !this.encounters._sheltered) {
      for (const f of this.encounters.foes) if (!f.dead) pushTarget(f, 'raider');
    }
    if (this.patrols?.drones) {
      for (const dr of this.patrols.drones) if (dr.alive) pushTarget(dr, 'patrol');
    }
    candidates.sort((a, b) => a.d - b.d);

    const right = new THREE.Vector3().crossVectors(dir, UP).normalize();
    for (let i = 0; i < this.seekers.length; i++) {
      const sk = this.seekers[i];
      const pick = candidates.length ? candidates[i % candidates.length] : null;
      const spread = (i - 1) * 0.55;
      sk.active = true;
      sk.ttl = 2.8;
      sk.target = pick?.entity ?? null;
      sk.targetKind = pick?.kind ?? null;
      sk.pos.copy(origin).addScaledVector(dir, 1.0).addScaledVector(right, spread * 0.6);
      sk.pos.y += 0.25 + (i === 1 ? 0.25 : 0);
      sk.vel.copy(dir).multiplyScalar(22).addScaledVector(right, spread * 9);
      sk.vel.y += 4.2;
      sk.mesh.position.copy(sk.pos);
      sk.mesh.visible = true;
    }
    if (candidates.length) {
      this.on?.style?.('VOID SEEKERS', `${Math.min(3, candidates.length)} LOCKED`, 'cyan');
    }
  }

  _stepOrdnancePayloads(dt) {
    // 1. Solar MIRV sub-munitions
    const mirvSpec = ORDNANCE_BY_ID.mirv;
    for (const mb of this.mirvBombs) {
      if (!mb.active) continue;
      mb.timer -= dt;
      mb.vel.y -= 20 * dt;
      mb.pos.addScaledVector(mb.vel, dt);
      const gy = this.surfaceAt(mb.pos.x, mb.pos.z) + 0.14;
      const hitGround = mb.pos.y <= gy;
      if (hitGround) mb.pos.y = gy;
      mb.mesh.position.copy(mb.pos);
      mb.mesh.rotation.x += dt * 12;
      mb.mesh.rotation.y += dt * 14;
      if (mb.timer <= 0 || hitGround) {
        mb.active = false;
        mb.mesh.visible = false;
        this._burst(mb.pos, this._c.setHex(0xff8a3d), 14);
        this.sound.play('grenadeBlast', { at: mb.pos, ref: 24, gain: 0.62, pitch: 1.24 });
        this._blastArea(mb.pos, mirvSpec.childRadius, mirvSpec.childDamage, 'solar', { crackDeposits: false });
      }
    }

    // 2. Cryo Stasis Geodesic Dome
    const sf = this.stasisField;
    if (sf.active) {
      sf.ttl -= dt;
      if (sf.ttl <= 0) {
        sf.active = false;
        this.stasisGroup.visible = false;
      } else {
        const spec = ORDNANCE_BY_ID.stasis;
        const life = clamp(sf.ttl / sf.maxTtl, 0, 1);
        const expand = clamp((sf.maxTtl - sf.ttl) / 0.24, 0, 1);
        const scale = sf.radius * (0.25 + 0.75 * expand);
        this.stasisGroup.scale.setScalar(scale);
        this.stasisShellMat.opacity = 0.22 * Math.min(1, life * 3);
        this.stasisWireMat.opacity = 0.56 * Math.min(1, life * 3);
        this.stasisRingA.rotation.z += dt * 1.6;
        this.stasisRingB.rotation.y -= dt * 2.1;
        // Player shield restoration inside friendly Cryo Stasis Field
        if (this.controls?.pos && this.controls.pos.distanceTo(sf.pos) <= sf.radius) {
          this.shield = Math.min(this.shieldMax, this.shield + spec.playerShieldRate * dt);
        }
        // Continuous slow + chill pulse against Wardens & Raiders inside dome
        sf.tickAcc += dt;
        const pulse = sf.tickAcc >= 0.45;
        if (pulse) sf.tickAcc = 0;
        if (this.wardens?.members) {
          for (const w of this.wardens.members) {
            if (w.dead || w.pos.distanceTo(sf.pos) > sf.radius) continue;
            w.cryoT = Math.max(w.cryoT || 0, 2.5);
            if (pulse && w.charge > 0) w.charge = Math.max(0, w.charge - 0.18);
          }
        }
        if (this.encounters?.foes && !this.encounters._sheltered) {
          for (const f of this.encounters.foes) {
            if (f.dead || f.pos.distanceTo(sf.pos) > sf.radius) continue;
            f.cryoT = Math.max(f.cryoT || 0, 2.5);
            if (f.vel) f.vel.multiplyScalar(1 - clamp(dt * 3.5, 0, 0.45));
            if (pulse) this.encounters.damage?.(f, 8, { element: 'cryo' });
          }
        }
      }
    }

    // 3. Void Seeker Swarm homing micro-drones
    const seekerSpec = ORDNANCE_BY_ID.seeker;
    for (const sk of this.seekers) {
      if (!sk.active) continue;
      sk.ttl -= dt;
      // Validate or re-acquire living target
      const alive = sk.target && (sk.targetKind === 'patrol' ? sk.target.alive : !sk.target.dead);
      if (!alive) sk.target = null;
      if (sk.target?.pos) {
        this._v.subVectors(sk.target.pos, sk.pos);
        const dist = this._v.length();
        if (dist > 0.01) {
          this._v.divideScalar(dist).multiplyScalar(32);
          sk.vel.lerp(this._v, clamp(dt * 6.5, 0, 1));
        }
        if (dist <= 2.0) sk.ttl = 0;
      } else {
        sk.vel.y -= 3.5 * dt;
      }
      sk.pos.addScaledVector(sk.vel, dt);
      const gy = this.surfaceAt(sk.pos.x, sk.pos.z) + 0.25;
      if (sk.pos.y <= gy) {
        sk.pos.y = gy;
        sk.ttl = 0;
      }
      sk.mesh.position.copy(sk.pos);
      if (sk.vel.lengthSq() > 0.01) {
        this._w.copy(sk.pos).add(sk.vel);
        sk.mesh.lookAt(this._w);
      }
      if (sk.ttl <= 0) {
        sk.active = false;
        sk.mesh.visible = false;
        this._burst(sk.pos, this._c.setHex(0xd49bff), 16);
        this.sound.play('seekerImpact', { at: sk.pos, ref: 26, gain: 0.8 });
        if (sk.target?.boss && this.wardens?.destabilizeAegis) {
          this.wardens.destabilizeAegis(sk.target, 3.8);
        }
        this._blastArea(sk.pos, 5.5, seekerSpec.droneDamage, 'void', { label: 'VOID SEEKER', crackDeposits: false });
      }
    }
  }

  _stepGrenade(dt) {
    if (this.grenadeCool > 0) this.grenadeCool = Math.max(0, this.grenadeCool - dt);
    this._stepOrdnancePayloads(dt);
    const gs = this.grenadeState;
    if (!gs.active) return;
    gs.timer -= dt;
    gs.vel.y -= 18 * dt;
    gs.pos.addScaledVector(gs.vel, dt);
    const gy = this.surfaceAt(gs.pos.x, gs.pos.z) + 0.18;
    if (gs.pos.y <= gy) {
      gs.pos.y = gy;
      if (gs.ordnanceId === 'stasis') {
        gs.timer = 0;
      } else if (!gs.bounced) {
        gs.bounced = true;
        gs.vel.y = Math.abs(gs.vel.y) * 0.42;
        gs.vel.x *= 0.62;
        gs.vel.z *= 0.62;
      } else {
        gs.vel.multiplyScalar(0.5);
        gs.vel.y = 0;
      }
    }
    this.grenadeMesh.position.copy(gs.pos);
    this.grenadeMesh.rotation.x += dt * 9;
    this.grenadeMesh.rotation.y += dt * 11;
    let prox = false;
    if (this.wardens?.members) {
      for (const w of this.wardens.members) {
        if (!w.dead && w.pos.distanceTo(gs.pos) < 2.4) { prox = true; break; }
      }
    }
    if (!prox && this.encounters?.foes && !this.encounters._sheltered) {
      for (const f of this.encounters.foes) {
        if (!f.dead && f.pos.distanceTo(gs.pos) < 2.4) { prox = true; break; }
      }
    }
    if (gs.timer <= 0 || prox) this._detonateGrenade();
  }

  scanSurge() {
    if (!this.skillMods?.scanSurge) return;
    this.heat = 0;
    this.jammed = false;
    const dur = this.overclockDur;
    this._overclockT = dur;
    this._overclockMax = dur;
    this.on?.style?.('BIOFEEDBACK', `OVERCLOCK · ${dur.toFixed(1)} s`, 'cyan');
  }

  // Staged Active Thermal Vent (R while hot or jammed):
  // First press starts the 0.9 s choreography (latch -> shroudOpen -> cryoVapour -> snapShut -> harmonicWake).
  // Second press inside the cyan sweet-spot band [0.32, 0.58] triggers PERFECT VENT (+15% power, +1.0 s Overclock).
  thermalVent() {
    if (!this.ready || (this.tool !== 'blaster' && this.tool !== 'multitool')) return false;
    if (this._vent) {
      if (!this._vent.missedSweet && isVentSweetSpot(this._vent.t)) {
        this._finishVent({ perfect: true });
      } else {
        this._vent.missedSweet = true;
      }
      return true;
    }
    if (this.heat < (this.skillMods?.ventHeat ?? 0.42) && !this.jammed) return false;
    this._vent = {
      t: 0,
      wasJammed: this.jammed,
      startHeat: this.heat,
      missedSweet: false,
      cueHiss: false,
      cueSnap: false,
      vapourBurst: false,
    };
    this._kick = Math.max(this._kick, 0.24);
    this.sound?.play?.('ventLatch', { gain: 0.72, pitch: this._vent.wasJammed ? 0.95 : 1.08 });
    this.on?.haptic?.(0.18, 0.28, 45);
    return true;
  }

  _stepVent(dt) {
    const vState = this._vent;
    if (!vState) return null;
    if (!this.ready || (this.tool !== 'blaster' && this.tool !== 'multitool')) {
      this._vent = null;
      return null;
    }
    vState.t += dt;
    const pose = ventAt(vState.t);
    // Bleed heat smoothly during shroudOpen -> cryoVapour so gauges react live.
    if (vState.t > 0.14) {
      const bleed = clamp((vState.t - 0.14) / (VENT_SWEET_END - 0.14), 0, 1);
      this.heat = vState.startHeat * (1 - bleed);
    }
    if (!vState.cueHiss && vState.t >= 0.28) {
      vState.cueHiss = true;
      this.sound?.play?.('ventHiss', { gain: 0.74, pitch: vState.wasJammed ? 0.96 : 1.08 });
    }
    if (!vState.vapourBurst && vState.t >= VENT_SWEET_START) {
      vState.vapourBurst = true;
      this.fx?.vent?.(this.hand);
    }
    if (!vState.cueSnap && vState.t >= VENT_SWEET_END) {
      vState.cueSnap = true;
      this._kick = Math.max(this._kick, 0.34);
      this.sound?.play?.('ventSnap', { gain: 0.76, pitch: 1.0 });
    }
    if (pose.done) {
      this._finishVent({ perfect: false });
      return null;
    }
    return pose;
  }

  _liveContraband(target = null) {
    const airborne = Boolean(this.controls && (!this.controls.grounded || this.controls.sliding || this.controls.skyRail));
    return computeContrabandMods(this.pack?.codex, this.frame?.id, {
      airborne,
      heatRatio: this.heat,
      shieldRatio: this.shieldMax > 0 ? this.shield / this.shieldMax : 1,
      execBuffT: this._execBuffT || 0,
      ventBuffShots: this._ventBuffShots || 0,
      skillBuffT: this._skillBuffT || 0,
      targetBreached: Boolean(target && ((target.breachVulnT || 0) > 0 || (target.breachT || 0) > 0 || (target.blindT || 0) > 0 || (target.hijackT || 0) > 0)),
    });
  }

  notifyActionSkill() {
    this._skillBuffT = 8.0;
  }

  _finishVent({ perfect = false } = {}) {
    const vState = this._vent;
    this._vent = null;
    this.heat = 0;
    this.jammed = false;
    const mod = this.frameMod;
    const baseDur = mod?.overclockDuration ?? 3.5;
    const baseMul = mod?.overclockMul ?? 1.4;
    const ventCbMul = this.contrabandMods?.ventBonusMul ?? 1;
    const dur = perfect ? baseDur + VENT_PERFECT_BONUS_SEC : baseDur;
    this._overclockBonusMul = perfect ? VENT_PERFECT_BONUS_MUL * ventCbMul : 0;
    if (perfect) this._ventBuffShots = 4;
    const pct = Math.round((baseMul + this._overclockBonusMul - 1) * 100);
    this._overclockT = dur;
    this._overclockMax = dur;
    if (mod?.ventShield) {
      this.shield = Math.min(this.shieldMax, this.shield + mod.ventShield);
    }
    this._kick = perfect ? 0.65 : 0.45;
    if (!vState?.vapourBurst) this.fx?.vent?.(this.hand);
    if (perfect) {
      this.sound?.play?.('ventSnap', { gain: 0.88, pitch: 1.22 });
      this.sound?.play?.('exoDash', { gain: 0.64, pitch: 1.38 });
      this.on?.haptic?.(0.48, 0.72, 130);
    } else {
      if (!vState?.cueSnap) this.sound?.play?.('ventSnap', { gain: 0.76, pitch: 1.0 });
      this.on?.haptic?.(0.32, 0.5, 95);
    }
    const detail = mod?.ventShield
      ? `OVERCLOCK ${dur.toFixed(1)}s · +${pct}% PWR · +${mod.ventShield} SHIELD`
      : `OVERCLOCK ${dur.toFixed(1)}s · +${pct}% PWR`;
    this.on?.style?.(perfect ? 'PERFECT VENT' : 'THERMAL VENT', detail, 'cyan');
  }

  // True when a living hostile (Warden, Raider) or active barrel is within close-quarters reach.
  hasNearbyHostile(maxDist = MELEE_TOUCH_PROXIMITY) {
    const pos = this.controls?.pos;
    if (!pos) return false;
    if (this.wardens?.members) {
      for (const w of this.wardens.members) {
        if (!w.dead && Math.hypot(w.pos.x - pos.x, w.pos.z - pos.z) <= maxDist && Math.abs(w.pos.y - pos.y) <= 3.0) return true;
      }
    }
    if (this.encounters && !this.encounters._sheltered) {
      if (this.encounters.foes) {
        for (const f of this.encounters.foes) {
          if (!f.dead && Math.hypot(f.pos.x - pos.x, f.pos.z - pos.z) <= maxDist && Math.abs(f.pos.y - pos.y) <= 3.0) return true;
        }
      }
      if (this.encounters.barrels) {
        for (const b of this.encounters.barrels) {
          if (b.active && Math.hypot(b.pos.x - pos.x, b.pos.z - pos.z) <= maxDist && Math.abs(b.pos.y - pos.y) <= 2.6) return true;
        }
      }
    }
    return false;
  }

  // Close-quarters Exo-Melee kinetic gauntlet strike, Cyber-Arm Mantis/Monowire
  // abilities, and Just-Frame Counter-Parry.
  exoMelee() {
    if (!this.allowed || this.paused || this._meleeCool > 0) return null;
    const pos = this.controls?.pos;
    if (!pos) return null;
    if (this.camera?.getWorldDirection) this.camera.getWorldDirection(this._dir);
    const fwd = this._w.set(this._dir.x, 0, this._dir.z);
    if (fwd.lengthSq() < 1e-4) {
      const yaw = this.controls?.yaw ?? 0;
      fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    } else {
      fwd.normalize();
    }

    const cw = this.cyberMods || {};
    const arm = cw.meleeArm || null; // 'mantis' | 'monowire' | null
    const range = cw.meleeRange > 0 ? cw.meleeRange : MELEE_RANGE;
    const coneDeg = cw.meleeConeDeg > 0 ? cw.meleeConeDeg : MELEE_CONE_DEG;

    // Kinetic Stagger / Low-HP Execution Finisher (Cyberpunk 2077 / Doom glory-kill)
    const execRange = arm ? EXECUTION_ARM_RANGE : EXECUTION_RANGE;
    const execCand = findExecutionTarget(
      this._at.set(pos.x, pos.y + 1.15, pos.z),
      fwd,
      this.encounters && !this.encounters._sheltered ? this.encounters.foes : null,
      this.wardens?.members,
      execRange,
    );
    if (execCand) {
      const target = execCand.entity;
      const dx = target.pos.x - pos.x, dz = target.pos.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 1.6) {
        const step = Math.min(execRange, d - 1.5);
        pos.x += (dx / d) * step;
        pos.z += (dz / d) * step;
        const surf = this.surfaceAt(pos.x, pos.z);
        if (Number.isFinite(surf) && pos.y < surf) pos.y = surf;
      }
      this._meleeT = MELEE_DURATION + 0.08;
      this._meleeCool = MELEE_COOLDOWN * 0.85;
      this._meleeParry = false;
      this._execIframeT = 0.55;
      this._execBuffT = 6.0;
      this._kick = 0.85;
      this._meleeFxArm = arm || 'mantis';
      if (this.meleeArcGroup) {
        this.meleeArcGroup.position.set(pos.x, pos.y + 1.15, pos.z);
        this.meleeArcGroup.rotation.set(0, Math.atan2(-fwd.x, -fwd.z), 0);
        this.meleeArcGroup.scale.setScalar(arm === 'monowire' ? 2.6 : 1.5);
        this.mantisArcA.visible = this.mantisArcB.visible = arm !== 'monowire';
        this.monowireArc.visible = arm === 'monowire';
        this.meleeArcGroup.visible = true;
      }
      const finishDmg = Math.max(240, Math.ceil((target.hp || 100) * 3));
      const armEl = arm === 'monowire' ? 'void' : 'solar';
      if (execCand.isWarden) {
        this.wardens.damage(target, finishDmg, { crit: true, dir: fwd, point: target.pos, element: armEl });
      } else {
        this.encounters.damage(target, finishDmg, { crit: true, dir: fwd, element: armEl });
      }
      const cb = this._liveContraband(target);
      const shieldGain = Math.round(45 * (cb.execShieldMul ?? 1));
      const skillGain = Math.round(18 * (cb.execSkillMul ?? 1) * (this.relicMods?.skillChargeMul ?? 1));
      this.shield = Math.min(this.shieldMax, this.shield + shieldGain);
      this.breachDeck?.addRam?.(35);
      this.actionSkills?.addCharge?.(skillGain);
      if (this.controls) {
        this.controls.dashCharges = Math.min(this.controls.dashMax ?? 2, (this.controls.dashCharges ?? 0) + 1);
      }
      this.controls?.addParkourFlow?.('EXECUTION');
      this._burst(target.pos, arm === 'monowire' ? COLORS.quartz : COLORS.sungold, 24);
      this.hud?.hitMark?.(true, true);
      this.hud?.damagePop?.(finishDmg, { crit: true, element: armEl, worldPos: target.pos, camera: this.camera });
      this.sound?.play?.('executionSlash', { gain: 0.95, pitch: arm === 'monowire' ? 0.92 : 1.06 });
      this.sound?.play?.('killConfirm', { gain: 0.8 });
      this.on?.hitstop?.(0.068);
      this.on?.impactPulse?.(0.9);
      this.on?.haptic?.(0.85, 0.95, 195);
      this.on?.style?.('KINETIC EXECUTION', `+${shieldGain} SHIELD · +35 RAM · +${skillGain}% SKILL`, 'amber');
      this.on?.execution?.({ target, isWarden: execCand.isWarden, pos: target.pos.clone(), shieldGain, skillGain, arm });
      this.on?.melee?.({ pos: pos.clone(), dir: fwd.clone(), parried: false, hits: 1, arm, lunged: true, execution: true, ramSiphoned: 35, aegisBroken: false });
      return { ok: true, hits: 1, parried: false, execution: true, totalDmg: finishDmg, arm, lunged: true, ramSiphoned: 35, aegisBroken: false };
    }

    // Harmonic Mantis Blades: magnetic forward lunge up to 6.5 m toward crosshair hostile
    let lunged = false;
    if (arm === 'mantis' && cw.meleeLunge > 0) {
      let bestTarget = null;
      let bestD = cw.meleeLunge + 3.5;
      const checkLunge = (ent) => {
        if (!ent || ent.dead || !ent.pos) return;
        const dx = ent.pos.x - pos.x, dz = ent.pos.z - pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 2.2 || d > bestD || Math.abs(ent.pos.y - pos.y) > 4.2) return;
        const dot = (dx * fwd.x + dz * fwd.z) / d;
        if (dot < 0.55) return;
        bestD = d;
        bestTarget = ent;
      };
      if (this.encounters?.foes && !this.encounters._sheltered) {
        for (const f of this.encounters.foes) checkLunge(f);
      }
      if (this.wardens?.members) {
        for (const w of this.wardens.members) checkLunge(w);
      }
      if (bestTarget) {
        const dx = bestTarget.pos.x - pos.x, dz = bestTarget.pos.z - pos.z;
        const d = Math.hypot(dx, dz);
        const step = Math.min(cw.meleeLunge, Math.max(0, d - 2.0));
        if (step > 0.25) {
          pos.x += (dx / d) * step;
          pos.z += (dz / d) * step;
          const surf = this.surfaceAt(pos.x, pos.z);
          if (Number.isFinite(surf) && pos.y < surf) pos.y = surf;
          lunged = true;
        }
      }
    }

    const origin = this._at.set(pos.x, pos.y + 1.15, pos.z);

    this._meleeT = MELEE_DURATION;
    this._meleeCool = MELEE_COOLDOWN;
    this._meleeParry = false;
    this._kick = Math.max(this._kick, 0.45);
    this._meleeFxArm = arm;
    if (arm && this.meleeArcGroup) {
      this.meleeArcGroup.position.copy(origin);
      this.meleeArcGroup.rotation.set(0, Math.atan2(-fwd.x, -fwd.z), 0);
      this.meleeArcGroup.scale.setScalar(arm === 'monowire' ? 2.4 : 1.15);
      this.mantisArcA.visible = this.mantisArcB.visible = arm === 'mantis';
      this.monowireArc.visible = arm === 'monowire';
      this.meleeArcGroup.visible = true;
    }

    const armDmgMul = cw.meleeDmgMul ?? 1;
    const baseDmg = Math.round(42 * armDmgMul * (this.skillMods?.lanceDmgMul ?? 1) * this.overclockMul * (1 + (this.controls?.parkourFlow || 0) * 0.08));
    let hits = 0;
    let totalDmg = 0;
    let parried = false;
    let kills = 0;
    let aegisBroken = false;
    const struck = [];

    if (this.encounters?.barrels) {
      for (const b of this.encounters.barrels) {
        if (!b.active) continue;
        if (inMeleeCone(origin, fwd, b.pos, range, coneDeg).hit) {
          this.encounters.detonateBarrel(b, { wardens: this.wardens });
          this.hud?.hitMark?.(true);
          hits++;
        }
      }
    }

    let preCryo = 0;
    let preBurn = 0;
    if (this.encounters?.foes && !this.encounters._sheltered) {
      for (const f of this.encounters.foes) {
        if (f.dead) continue;
        if (!inMeleeCone(origin, fwd, f.pos, range, coneDeg).hit) continue;
        preCryo = Math.max(preCryo, f.cryoT || 0);
        preBurn = Math.max(preBurn, f.burnT || 0);
        const isParry = isParryableLunge(f);
        const dmg = isParry ? Math.round(baseDmg * 1.65) : baseDmg;
        if (isParry) {
          parried = true;
          f.charge = 0;
          f.lunge = 0;
          f.attackCool = Math.max(f.attackCool || 0, 1.4);
        }
        const armEl = arm === 'mantis' ? 'solar' : arm === 'monowire' ? 'void' : null;
        if (armEl) this.triggerBreachReaction?.(f, armEl, false, dmg);
        const dealt = this.encounters.damage(f, dmg, { crit: isParry || arm === 'mantis', dir: fwd, element: armEl });
        if (cw.meleeBurnSec > 0) f.burnT = Math.max(f.burnT || 0, cw.meleeBurnSec);
        if (cw.meleeVoidSec > 0) {
          f.voidT = Math.max(f.voidT || 0, cw.meleeVoidSec);
          f.primed = Math.max(f.primed || 0, 5.0);
        }
        f.stagger = Math.max(f.stagger || 0, isParry ? 1.45 : 0.95);
        f.vel?.addScaledVector?.(fwd, isParry ? 15 : 11);
        this._burst(f.pos, isParry ? COLORS.beryl : arm === 'monowire' ? COLORS.quartz : COLORS.sungold, isParry ? 16 : 10);
        this.hud?.hitMark?.(isParry || Boolean(arm));
        this.hud?.damagePop?.(dealt, { crit: isParry || arm === 'mantis', element: armEl, worldPos: f.pos, camera: this.camera });
        if (f.dead) kills++;
        struck.push({ entity: f, isWarden: false });
        hits++;
        totalDmg += dealt;
      }
    }

    if (this.wardens?.members) {
      for (const w of this.wardens.members) {
        if (w.dead) continue;
        if (!inMeleeCone(origin, fwd, w.pos, range, coneDeg).hit) continue;
        preCryo = Math.max(preCryo, w.cryoT || 0);
        preBurn = Math.max(preBurn, w.burnT || 0);
        const armEl = arm === 'mantis' ? 'solar' : arm === 'monowire' ? 'void' : null;
        if (arm === 'monowire' && w.boss && this.wardens?.destabilizeAegis?.(w, 4.5)) aegisBroken = true;
        if (armEl) this.triggerBreachReaction?.(w, armEl, true, baseDmg);
        this.wardens.damage(w, baseDmg, { crit: arm === 'mantis' || aegisBroken, dir: fwd, point: w.pos, element: armEl });
        if (cw.meleeBurnSec > 0) w.burnT = Math.max(w.burnT || 0, cw.meleeBurnSec);
        if (cw.meleeVoidSec > 0) {
          w.voidT = Math.max(w.voidT || 0, cw.meleeVoidSec);
          w.primed = Math.max(w.primed || 0, 5.0);
        }
        w.stagger = Math.max(w.stagger || 0, 0.9);
        w.vel?.addScaledVector?.(fwd, 9.5);
        this._burst(w.pos, arm === 'monowire' ? COLORS.quartz : COLORS.sungold, 10);
        this.hud?.hitMark?.(Boolean(arm));
        this.hud?.damagePop?.(baseDmg, { crit: arm === 'mantis' || aegisBroken, element: armEl, worldPos: w.pos, camera: this.camera });
        if (w.dead) kills++;
        struck.push({ entity: w, isWarden: true });
        hits++;
        totalDmg += baseDmg;
      }
    }

    // Choir Monowire Whip: siphon Breach RAM per hostile & propagate active statuses across struck squad
    let ramSiphoned = 0;
    if (arm === 'monowire' && struck.length > 0) {
      if (cw.meleeRamPerHit > 0 && this.breachDeck?.addRam) {
        ramSiphoned = struck.length * cw.meleeRamPerHit;
        this.breachDeck.addRam(ramSiphoned);
      }
      if (cw.meleeSpreadStatus && struck.length > 1) {
        let maxCryo = preCryo, maxBurn = preBurn, maxVoid = 0;
        for (const s of struck) {
          maxCryo = Math.max(maxCryo, s.entity.cryoT || 0);
          maxBurn = Math.max(maxBurn, s.entity.burnT || 0);
          maxVoid = Math.max(maxVoid, s.entity.voidT || 0);
        }
        for (const s of struck) {
          if (maxCryo > 0) s.entity.cryoT = Math.max(s.entity.cryoT || 0, Math.min(4.0, maxCryo));
          if (maxBurn > 0) s.entity.burnT = Math.max(s.entity.burnT || 0, Math.min(4.0, maxBurn));
          if (maxVoid > 0) s.entity.voidT = Math.max(s.entity.voidT || 0, Math.min(4.0, maxVoid));
        }
      }
    }

    // Harmonic Mantis Blades: refill 1 Exo-Dash charge on melee takedown
    if (arm === 'mantis' && cw.meleeKillDashRefill && kills > 0 && this.controls) {
      this.controls.dashCharges = Math.min(this.controls.dashMax ?? 2, (this.controls.dashCharges ?? 0) + 1);
    }

    // PIP-1 Harmonic Echo Twin mirrors Cyber-Arm melee strikes in opposite polarity
    if (struck.length > 0 && this.wingman?.echoActive) {
      const first = struck[0];
      this.wingman.echoStrike(first.entity, {
        sourceElement: arm === 'monowire' ? 'void' : 'solar',
        damage: baseDmg,
        isWarden: first.isWarden,
        wardens: this.wardens,
        encounters: this.encounters,
        gear: this,
        fx: this.fx,
        sound: this.sound,
      });
    }

    if (parried) {
      this._meleeParry = true;
      // Stagger all nearby foes within 5 m
      if (this.encounters?.foes && !this.encounters._sheltered) {
        for (const f of this.encounters.foes) {
          if (f.dead) continue;
          const dx = f.pos.x - origin.x, dz = f.pos.z - origin.z;
          const d = Math.hypot(dx, dz);
          if (d <= MELEE_PARRY_STAGGER_RADIUS && Math.abs(f.pos.y - origin.y) <= 3.0) {
            f.charge = 0;
            f.lunge = 0;
            f.stagger = Math.max(f.stagger || 0, 1.4);
            if (d > 1e-4) f.vel?.addScaledVector?.(this._v.set(dx / d, 0, dz / d), 11);
          }
        }
      }
      if (this.wardens?.members) {
        for (const w of this.wardens.members) {
          if (w.dead) continue;
          const dx = w.pos.x - origin.x, dz = w.pos.z - origin.z;
          const d = Math.hypot(dx, dz);
          if (d <= MELEE_PARRY_STAGGER_RADIUS && Math.abs(w.pos.y - origin.y) <= 3.5) {
            w.stagger = Math.max(w.stagger || 0, 1.15);
            if (d > 1e-4) w.vel?.addScaledVector?.(this._v.set(dx / d, 0, dz / d), 8);
          }
        }
      }
      this.shield = Math.min(this.shieldMax, this.shield + MELEE_PARRY_SHIELD);
      this.heat = Math.max(0, this.heat - MELEE_PARRY_HEAT_SHED);
      if (this.jammed && this.heat < 0.3) this.jammed = false;
      this.controls?.addParkourFlow?.('COUNTER PARRY');
      this.sound?.play?.('counterParry', { gain: 0.95 });
      this.on?.hitstop?.(0.055);
      this.on?.haptic?.(0.75, 0.9, 165);
      this.on?.style?.('COUNTER PARRY', '+20 SHIELD · -35% HEAT · STAGGER', 'cyan');
    } else if (hits > 0) {
      this.sound?.play?.(arm === 'mantis' ? 'mantisSlash' : arm === 'monowire' ? 'monowireWhip' : 'meleeHit', { gain: 0.9 });
      this.on?.hitstop?.(arm ? 0.036 : 0.028);
      this.on?.haptic?.(0.55, 0.72, 120);
      if (arm === 'mantis') {
        this.on?.style?.('MANTIS SLASH', `${totalDmg} SOLAR${kills ? ' · +1 DASH' : lunged ? ' · LUNGE' : ''}`, 'amber');
      } else if (arm === 'monowire') {
        this.on?.style?.('MONOWIRE WHIP', `${hits} HIT · +${ramSiphoned} RAM${aegisBroken ? ' · AEGIS BREAK' : ''}`, 'cyan');
      } else {
        this.on?.style?.('EXO-MELEE', `${totalDmg} DMG · STAGGER`, 'amber');
      }
    } else {
      this.sound?.play?.(arm === 'mantis' ? 'mantisSlash' : arm === 'monowire' ? 'monowireWhip' : 'meleeSwing', { gain: 0.72 });
      this.on?.haptic?.(0.18, 0.32, 55);
    }

    this.on?.melee?.({ pos: origin.clone(), dir: fwd.clone(), parried, hits, arm, lunged, ramSiphoned, aegisBroken });
    return { ok: true, hits, parried, totalDmg, arm, lunged, ramSiphoned, aegisBroken };
  }

  // Find the nearest living hostile (Warden or Frontier Raider) within range.
  _nearestHostile(exclude, maxDist, originPos) {
    let best = null;
    let bestDist = maxDist;
    const pos = originPos ?? exclude?.pos;
    if (!pos) return null;
    if (this.wardens?.members) {
      for (const w of this.wardens.members) {
        if (w.dead || w === exclude) continue;
        const d = w.pos.distanceTo(pos);
        if (d <= bestDist) { bestDist = d; best = { target: w, isRaider: false, dist: d }; }
      }
    } else if (this.wardens?.nearestLiving) {
      const w = this.wardens.nearestLiving(exclude, maxDist);
      if (w && !w.dead && w !== exclude) {
        const d = w.pos ? w.pos.distanceTo(pos) : 0;
        if (d <= bestDist) { bestDist = d; best = { target: w, isRaider: false, dist: d }; }
      }
    }
    if (this.encounters?.foes && !this.encounters._sheltered) {
      for (const f of this.encounters.foes) {
        if (f.dead || f === exclude) continue;
        const d = f.pos.distanceTo(pos);
        if (d <= bestDist) { bestDist = d; best = { target: f, isRaider: true, dist: d }; }
      }
    }
    return best;
  }

  // Chain arc lightning from an enemy crit/Lance hit (Harmonic Capacitor / Plasma Lance Core).
  _chainCapacitor(originTarget, originPos, arcDmg, range = 18, shieldGain = 18, beamRadius = 0.045) {
    this.shield = Math.min(this.shieldMax, this.shield + shieldGain);
    const next = this._nearestHostile(originTarget, range, originPos);
    if (!next) return false;
    if (next.isRaider) this.encounters.damage(next.target, arcDmg, { crit: false, element: 'arc' });
    else this.wardens.damage(next.target, arcDmg);
    this.hud?.damagePop?.(arcDmg, { arc: true, worldPos: next.target.pos, camera: this.camera });
    if (this.arc && this._w) {
      this._strand(this.arc, originPos, next.target.pos, beamRadius);
      this.arc.material.opacity = 0.9;
      this._arcT = 0.22;
    }
    this._burst(next.target.pos, COLORS.beryl, 8);
    this.sound?.play?.('arcChain', { at: next.target.pos, ref: 18, gain: 0.8 });
    return true;
  }

  // Entry point for Visor Breaches and PIP-1 Wingman Arc Zaps to trigger the
  // same 4 live Elemental Reactions across Wardens and Frontier Raiders.
  triggerBreachReaction(target, element, isWarden, baseDmg = 36) {
    if (!target || target.dead || !target.pos) return null;
    const reaction = detectElementalReaction(element, target);
    if (!reaction) return null;
    this._triggerReaction(reaction, target.pos, target, baseDmg, !isWarden);
    return reaction;
  }

  // Resolve one of the 6 Elemental Reaction Combos across Wardens and Raiders.
  _triggerReaction(reaction, origin, primaryTarget, baseDmg, isRaider = false) {
    if (!reaction || !origin) return null;
    this.on?.reaction?.(reaction);
    if (this.frame?.foundry === 'CHOIR RELIQUARY') {
      this.breachDeck?.addRam?.(8);
      this.actionSkills?.addCharge?.(8 * (this.relicMods?.skillChargeMul ?? 1));
    }
    if (this.relicMods?.choirReactionRefund) {
      this.breachDeck?.addRam?.(15);
      this.actionSkills?.addCharge?.(14 * (this.relicMods?.skillChargeMul ?? 1));
    }
    const cbReact = this._liveContraband(primaryTarget);
    const reactMul = (this.relicMods?.reactionDmgMul ?? 1) * (this.opMutators?.reactionDmgMul ?? 1) * (cbReact.alchemyDmgMul ?? 1);
    const reactRadMul = this.opMutators?.reactionRadMul ?? 1;
    this.on?.impactPulse?.(0.45);
    const oc = this.overclockMul * reactMul;
    if (reaction === 'thermal') {
      if (primaryTarget) { primaryTarget.cryoT = 0; primaryTarget.burnT = 0; }
      const burstDmg = Math.max(12, Math.round(baseDmg * 0.65 * oc));
      const splashDmg = Math.round(34 * oc);
      const radius = 7.5 * reactRadMul;
      let hits = 0;
      if (primaryTarget && !primaryTarget.dead) {
        if (isRaider) this.encounters?.damage?.(primaryTarget, burstDmg, { element: null });
        else this.wardens?.damage?.(primaryTarget, burstDmg, { crit: true });
        this.hud?.damagePop?.(burstDmg, { crit: true, element: 'solar', worldPos: origin, camera: this.camera });
        hits++;
      }
      if (this.wardens?.members) {
        for (const w of this.wardens.members) {
          if (w.dead || w === primaryTarget || w.pos.distanceTo(origin) > radius) continue;
          this.wardens.damage(w, splashDmg, { crit: false });
          w.stagger = Math.max(w.stagger || 0, 0.55);
          this.hud?.damagePop?.(splashDmg, { element: 'solar', worldPos: w.pos, camera: this.camera });
          hits++;
        }
      }
      if (this.encounters?.foes && !this.encounters._sheltered) {
        for (const f of this.encounters.foes) {
          if (f.dead || f === primaryTarget || f.pos.distanceTo(origin) > radius) continue;
          this.encounters.damage(f, splashDmg, { element: null });
          f.stagger = Math.max(f.stagger || 0, 0.9);
          this.hud?.damagePop?.(splashDmg, { element: 'solar', worldPos: f.pos, camera: this.camera });
          hits++;
        }
      }
      this._burst(origin, COLORS.beryl, 14);
      this._burst(origin, COLORS.sungold, 14);
      this.fx?.reaction?.(origin, 'thermal', radius * 0.25);
      this._shatterTime = 0.4;
      this.ripple?.position.copy(origin);
      this.sound?.play?.('reactionThermal', { at: origin, ref: 24, gain: 0.94, pitch: 1.0 });
      this.on?.haptic?.(0.6, 0.8, 150);
      this.on?.style?.('THERMAL SHOCK', `${hits > 1 ? `${hits} HIT · ` : ''}+${burstDmg} BURST`, 'amber');
      return { reaction, hits, bonus: burstDmg };
    }

    if (reaction === 'superconduct') {
      if (primaryTarget) primaryTarget.cryoT = 0;
      const chainDmg = Math.max(18, Math.round(baseDmg * 0.55 * oc));
      const range = 16;
      const candidates = [];
      if (this.wardens?.members) {
        for (const w of this.wardens.members) {
          if (!w.dead && w !== primaryTarget) {
            const d = w.pos.distanceTo(origin);
            if (d <= range) candidates.push({ target: w, isRaider: false, d });
          }
        }
      }
      if (this.encounters?.foes && !this.encounters._sheltered) {
        for (const f of this.encounters.foes) {
          if (!f.dead && f !== primaryTarget) {
            const d = f.pos.distanceTo(origin);
            if (d <= range) candidates.push({ target: f, isRaider: true, d });
          }
        }
      }
      candidates.sort((a, b) => a.d - b.d);
      const chained = candidates.slice(0, 2);
      for (const c of chained) {
        if (c.isRaider) {
          if (c.target.charge > 0) { c.target.charge = 0; c.target.stagger = Math.max(c.target.stagger || 0, 1.1); }
          this.encounters.damage(c.target, chainDmg, { element: null });
        } else {
          if (c.target.charge > 0) { c.target.charge = 0; c.target.stagger = Math.max(c.target.stagger || 0, 0.7); }
          this.wardens.damage(c.target, chainDmg, { crit: false });
        }
        this.hud?.damagePop?.(chainDmg, { arc: true, element: 'arc', worldPos: c.target.pos, camera: this.camera });
        this._burst(c.target.pos, COLORS.beryl, 10);
      }
      if (chained.length && this.arc && this._w) {
        this._strand(this.arc, origin, chained[0].target.pos, 0.055);
        this.arc.material.opacity = 0.95;
        this._arcT = 0.24;
      }
      if (primaryTarget && !primaryTarget.dead && primaryTarget.charge > 0) {
        primaryTarget.charge = 0;
        primaryTarget.stagger = Math.max(primaryTarget.stagger || 0, 1.1);
      }
      this.heat = Math.max(0, this.heat - 0.15);
      this._burst(origin, COLORS.beryl, 12);
      this.fx?.reaction?.(origin, 'superconduct', 1.6);
      this.sound?.play?.('reactionSuperconduct', { at: origin, ref: 24, gain: 0.9, pitch: 1.0 });
      this.on?.haptic?.(0.45, 0.65, 125);
      this.on?.style?.('SUPERCONDUCT', chained.length ? `${chained.length} CHAINED · -15% HEAT` : 'DISRUPT · -15% HEAT', 'cyan');
      return { reaction, hits: chained.length, bonus: chainDmg * chained.length };
    }

    if (reaction === 'singularity') {
      if (primaryTarget) { primaryTarget.burnT = 0; primaryTarget.voidT = 0; }
      const radius = 9.5;
      const dmg = Math.round(40 * oc);
      let hits = 0;
      if (this.wardens?.members) {
        for (const w of this.wardens.members) {
          if (w.dead) continue;
          const d = w.pos.distanceTo(origin);
          if (d > radius) continue;
          if (w !== primaryTarget && d > 1.2) {
            const pull = this._v.subVectors(origin, w.pos).setY(0).normalize();
            w.pos.addScaledVector(pull, Math.min(d - 1.1, 5.2));
          }
          w.primed = 6.0;
          this.wardens.damage(w, dmg, { crit: false });
          this.hud?.damagePop?.(dmg, { element: 'void', worldPos: w.pos, camera: this.camera });
          hits++;
        }
      }
      if (this.encounters?.foes && !this.encounters._sheltered) {
        for (const f of this.encounters.foes) {
          if (f.dead) continue;
          const d = f.pos.distanceTo(origin);
          if (d > radius) continue;
          if (f !== primaryTarget) this.encounters.pullFoe?.(f, origin, 5.2, 1.1);
          f.primed = 6.0;
          this.encounters.damage(f, dmg, { element: null });
          this.hud?.damagePop?.(dmg, { element: 'void', worldPos: f.pos, camera: this.camera });
          hits++;
        }
      }
      this._burst(origin, COLORS.quartz, 16);
      this._burst(origin, COLORS.sungold, 12);
      this.fx?.reaction?.(origin, 'singularity', 2.2);
      this._shatterTime = 0.45;
      this.ripple?.position.copy(origin);
      this.sound?.play?.('reactionSingularity', { at: origin, ref: 26, gain: 0.96, pitch: 1.0 });
      this.on?.haptic?.(0.68, 0.88, 175);
      this.on?.style?.('SINGULARITY', `${hits} PULLED & PRIMED`, 'cyan');
      return { reaction, hits, bonus: dmg * hits };
    }

    if (reaction === 'fracture') {
      if (primaryTarget) { primaryTarget.cryoT = 0; primaryTarget.voidT = 0; }
      const radius = 8.5;
      const burstDmg = Math.max(18, Math.round(baseDmg * 0.55 * oc));
      const splashDmg = Math.round(36 * oc);
      let hits = 0;
      if (primaryTarget && !primaryTarget.dead) {
        primaryTarget.stagger = Math.max(primaryTarget.stagger || 0, 2.6);
        if (primaryTarget.boss) this.wardens?.destabilizeAegis?.(primaryTarget, 4.0);
        if (isRaider) this.encounters?.damage?.(primaryTarget, burstDmg, { element: null });
        else this.wardens?.damage?.(primaryTarget, burstDmg, { crit: true });
        this.hud?.damagePop?.(burstDmg, { crit: true, element: 'cryo', worldPos: origin, camera: this.camera });
        hits++;
      }
      if (this.wardens?.members) {
        for (const w of this.wardens.members) {
          if (w.dead || w === primaryTarget || w.pos.distanceTo(origin) > radius) continue;
          const d = w.pos.distanceTo(origin);
          if (d > 1.2) {
            const pull = this._v.subVectors(origin, w.pos).setY(0).normalize();
            w.pos.addScaledVector(pull, Math.min(d - 1.1, 4.2));
          }
          w.stagger = Math.max(w.stagger || 0, 1.4);
          this.wardens.damage(w, splashDmg, { crit: false });
          this.hud?.damagePop?.(splashDmg, { element: 'void', worldPos: w.pos, camera: this.camera });
          hits++;
        }
      }
      if (this.encounters?.foes && !this.encounters._sheltered) {
        for (const f of this.encounters.foes) {
          if (f.dead || f === primaryTarget || f.pos.distanceTo(origin) > radius) continue;
          this.encounters.pullFoe?.(f, origin, 4.2, 1.2);
          f.stagger = Math.max(f.stagger || 0, 1.8);
          this.encounters.damage(f, splashDmg, { element: null });
          this.hud?.damagePop?.(splashDmg, { element: 'void', worldPos: f.pos, camera: this.camera });
          hits++;
        }
      }
      this.breachDeck?.addRam?.(18);
      this.actionSkills?.addCharge?.(12);
      this._burst(origin, COLORS.beryl, 14);
      this._burst(origin, COLORS.quartz, 14);
      this.fx?.reaction?.(origin, 'fracture', 2.0);
      this._shatterTime = 0.42;
      this.ripple?.position.copy(origin);
      this.sound?.play?.('reactionFracture', { at: origin, ref: 26, gain: 0.94, pitch: 1.0 });
      this.on?.haptic?.(0.62, 0.82, 160);
      this.on?.style?.('FRACTURE ECLIPSE', `${hits} SHATTERED · +18 RAM`, 'cyan');
      return { reaction, hits, bonus: burstDmg };
    }

    if (reaction === 'plasmaArc') {
      if (primaryTarget) { primaryTarget.burnT = 0; primaryTarget.arcT = 0; }
      const chainDmg = Math.max(20, Math.round(baseDmg * 0.5 * oc));
      const range = 18;
      const candidates = [];
      if (this.wardens?.members) {
        for (const w of this.wardens.members) {
          if (!w.dead && w !== primaryTarget) {
            const d = w.pos.distanceTo(origin);
            if (d <= range) candidates.push({ target: w, isRaider: false, d });
          }
        }
      }
      if (this.encounters?.foes && !this.encounters._sheltered) {
        for (const f of this.encounters.foes) {
          if (!f.dead && f !== primaryTarget) {
            const d = f.pos.distanceTo(origin);
            if (d <= range) candidates.push({ target: f, isRaider: true, d });
          }
        }
      }
      candidates.sort((a, b) => a.d - b.d);
      const chained = candidates.slice(0, 2);
      let hits = 0;
      if (primaryTarget && !primaryTarget.dead) {
        if (isRaider) this.encounters?.damage?.(primaryTarget, chainDmg, { element: null });
        else this.wardens?.damage?.(primaryTarget, chainDmg, { crit: true });
        this.hud?.damagePop?.(chainDmg, { crit: true, element: 'solar', worldPos: origin, camera: this.camera });
        hits++;
      }
      for (const c of chained) {
        if (c.isRaider) this.encounters.damage(c.target, chainDmg, { element: null });
        else this.wardens.damage(c.target, chainDmg, { crit: false });
        c.target.burnT = Math.max(c.target.burnT || 0, 3.0);
        this.hud?.damagePop?.(chainDmg, { arc: true, element: 'solar', worldPos: c.target.pos, camera: this.camera });
        this._burst(c.target.pos, COLORS.sungold, 10);
        hits++;
      }
      if (chained.length && this.arc && this._w) {
        this._strand(this.arc, origin, chained[0].target.pos, 0.058);
        this.arc.material.opacity = 0.96;
        this._arcT = 0.25;
      }
      this.heat = Math.max(0, this.heat - 0.2);
      this._overclockT = Math.max(this._overclockT || 0, 2.5);
      this._overclockMax = Math.max(this._overclockMax || 3.5, 2.5);
      this._burst(origin, COLORS.sungold, 14);
      this._burst(origin, COLORS.beryl, 10);
      this.fx?.reaction?.(origin, 'plasmaArc', 1.85);
      this.sound?.play?.('reactionPlasmaArc', { at: origin, ref: 26, gain: 0.94, pitch: 1.0 });
      this.on?.haptic?.(0.55, 0.75, 145);
      this.on?.style?.('PLASMA ARC', `${hits} SCORCHED · OVERCLOCK 2.5s`, 'amber');
      return { reaction, hits, bonus: chainDmg * hits };
    }

    if (reaction === 'overload') {
      if (primaryTarget) {
        primaryTarget.voidT = 0;
        primaryTarget.primed = Math.max(primaryTarget.primed || 0, 1);
      }
      this.shield = Math.min(this.shieldMax, this.shield + 20);
      this.fx?.reaction?.(origin, 'overload', 2.5);
      this.sound?.play?.('reactionOverload', { at: origin, ref: 26, gain: 0.94, pitch: 1.0 });
      this._shatter(primaryTarget, { radiusMul: 1.35, dmgMul: 1.25, label: 'RESONANCE OVERLOAD' });
      return { reaction, hits: 1, bonus: 20 };
    }
    return null;
  }

  // Borderlands 4 Foundry Mastery Trait hooks:
  // Kestrel Precision -> Deadeye Telemetry stacking crit (+15%/stack up to +45%)
  // Aegis Tactical    -> Barrier Capacitor (+3 Shield on airborne/slide/rail hit)
  // Helios Foundry    -> Thermal Overdrive (+25% dmg & +20% blast radius >=50% heat)
  // Choir Reliquary   -> Harmonic Conduit (+8 RAM & +8% Action Skill on crits/reactions)
  _foundryCritBonus(shot, target, crit) {
    if (shot?.frame?.foundry !== 'KESTREL PRECISION') return 0;
    if (!crit) {
      this._deadeyeStacks = 0;
      return 0;
    }
    const freshTarget = !target || target !== this._deadeyeTarget || target.hp >= (target.maxHp ?? target.hp);
    if (this._deadeyeFrame !== shot.frame.id || freshTarget) {
      this._deadeyeStacks = 0;
    }
    const bonus = Math.min(3, this._deadeyeStacks || 0) * 0.15;
    this._deadeyeFrame = shot.frame.id;
    this._deadeyeTarget = target;
    this._deadeyeStacks = Math.min(3, (this._deadeyeStacks || 0) + 1);
    return bonus;
  }

  _foundryThermalMul(shot) {
    if (shot?.frame?.foundry !== 'HELIOS FOUNDRY') return 1;
    return this.heat >= 0.5 ? 1.25 : 1;
  }

  _applyFoundryOnHit(shot, crit) {
    const foundry = shot?.frame?.foundry;
    if (!foundry) return;
    if (foundry === 'AEGIS TACTICAL' && !shot.aegisFired) {
      const mobile = this.controls?.grounded === false || Boolean(this.controls?.sliding) || Boolean(this.controls?.railRiding);
      if (mobile) {
        shot.aegisFired = true;
        this.shield = Math.min(this.shieldMax, this.shield + 3);
        this.sinceHit = Math.max(this.sinceHit, (this.sinceHit || 0) + 0.6);
      }
    } else if (foundry === 'CHOIR RELIQUARY' && crit && !shot.choirConduitFired) {
      shot.choirConduitFired = true;
      this.breachDeck?.addRam?.(8);
      this.actionSkills?.addCharge?.(8);
    }
  }

  // Apply equipped Mod Chip on-hit perks (Vampiric Coil, Cryo Resonator, Volatile Payload).
  _applyModOnHit(shot, target, crit, killed, pos) {
    const mod = shot?.mod;
    if (!mod) return;
    if (mod.id === 'cryo_core' && crit && target && !target.dead) {
      target.cryoT = Math.max(target.cryoT || 0, mod.critChill);
    }
    if (mod.id === 'siphon') {
      if (crit && !shot.siphonedCrit) {
        const gain = shot.siphoned ? Math.max(0, mod.critShield - mod.hitShield) : mod.critShield;
        shot.siphoned = shot.siphonedCrit = true;
        if (gain > 0) this.shield = Math.min(this.shieldMax, this.shield + gain);
      } else if (!shot.siphoned) {
        shot.siphoned = true;
        this.shield = Math.min(this.shieldMax, this.shield + mod.hitShield);
      }
    }
    if (mod.id === 'volatile' && (crit || killed) && !shot.novaFired) {
      shot.novaFired = true;
      const radius = mod.novaRadius;
      const dmg = Math.round(mod.novaDamage * this.overclockMul);
      const el = shot.frame?.element || 'solar';
      if (this.wardens?.members) {
        for (const w of this.wardens.members) {
          if (w.dead || w === target || w.pos.distanceTo(pos) > radius) continue;
          if (el === 'cryo') w.cryoT = Math.max(w.cryoT || 0, 3.5);
          else if (el === 'solar') { w.burnT = Math.max(w.burnT || 0, 3.0); w.burnTick = 0; }
          else if (el === 'void') { w.primed = 6.0; w.voidT = 3.5; }
          this.wardens.damage(w, dmg, { crit: false });
          this.hud?.damagePop?.(dmg, { element: el, worldPos: w.pos, camera: this.camera });
        }
      }
      if (this.encounters?.foes && !this.encounters._sheltered) {
        for (const f of this.encounters.foes) {
          if (f.dead || f === target || f.pos.distanceTo(pos) > radius) continue;
          this.encounters.damage(f, dmg, { element: el });
          this.hud?.damagePop?.(dmg, { element: el, worldPos: f.pos, camera: this.camera });
        }
      }
      this._burst(pos, COLORS[el === 'cryo' ? 'beryl' : el === 'void' ? 'quartz' : 'sungold'], 14);
      this.fx?.reaction?.(pos, 'volatile', 1.4);
    }
    if (mod.id === 'singularity_cell' && (crit || killed) && !shot.singularityFired) {
      shot.singularityFired = true;
      const pullR = mod.pullRadius ?? 9;
      if (this.wardens?.members) {
        for (const w of this.wardens.members) {
          if (w.dead || w === target) continue;
          const d = w.pos.distanceTo(pos);
          if (d <= pullR && d > 1.1) {
            const pull = this._v.subVectors(pos, w.pos).setY(0).normalize();
            w.pos.addScaledVector(pull, Math.min(d - 1.0, 4.8));
            w.primed = Math.max(w.primed || 0, 5.0);
          }
        }
      }
      if (this.encounters?.foes && !this.encounters._sheltered) {
        for (const f of this.encounters.foes) {
          if (f.dead || f === target || f.pos.distanceTo(pos) > pullR) continue;
          this.encounters.pullFoe(f, pos, 4.8, 1.0);
          f.primed = Math.max(f.primed || 0, 5.0);
        }
      }
      this.actionSkills?.addCharge?.(mod.skillCharge ?? 12);
      this.fx?.reaction?.(pos, 'singularity', 1.35);
    }
    if (mod.id === 'chain_amp' && crit && shot.amped && !shot.ampRefunded) {
      shot.ampRefunded = true;
      this.heat = Math.max(0, this.heat - (mod.ampHeatRefund ?? 0.18));
    }
  }

  // Solaris Helios Melt Lance: consecutive hits on the same target stack Solar Melt (+25%/stack up to +100%).
  _solarisMeltMul(shot, target) {
    if (shot?.frame?.id !== 'solaris' || !target) return 1;
    if (this._meltTarget === target) {
      this._meltStacks = Math.min(4, (this._meltStacks || 0) + 1);
    } else {
      this._meltTarget = target;
      this._meltStacks = 0;
    }
    if (this._meltStacks > 0) {
      target.burnT = Math.max(target.burnT || 0, 3.2);
      target.burnTick = 0;
    }
    return 1 + this._meltStacks * (shot.frame.meltStep ?? 0.25);
  }

  // Tempest Tesla Arc Coil: chains high-voltage lightning to up to 2 nearby foes within 14 m.
  _tempestChain(shot, originTarget, originPos, baseDmg) {
    if (shot?.frame?.id !== 'tempest' || !originPos) return 0;
    const maxChains = shot.frame.arcChain ?? 2;
    const range = 14;
    const chainDmg = Math.max(8, Math.round(baseDmg * 0.65));
    const candidates = [];
    if (this.wardens?.members) {
      for (const w of this.wardens.members) {
        if (w.dead || w === originTarget) continue;
        const d = w.pos.distanceTo(originPos);
        if (d <= range) candidates.push({ target: w, isRaider: false, d });
      }
    }
    if (this.encounters?.foes && !this.encounters._sheltered) {
      for (const f of this.encounters.foes) {
        if (f.dead || f === originTarget) continue;
        const d = f.pos.distanceTo(originPos);
        if (d <= range) candidates.push({ target: f, isRaider: true, d });
      }
    }
    candidates.sort((a, b) => a.d - b.d);
    const chosen = candidates.slice(0, maxChains);
    for (const c of chosen) {
      if (c.isRaider) this.encounters.damage(c.target, chainDmg, { crit: false, element: 'arc' });
      else this.wardens.damage(c.target, chainDmg, { crit: false });
      this.hud?.damagePop?.(chainDmg, { arc: true, element: 'arc', worldPos: c.target.pos, camera: this.camera });
      this._burst(c.target.pos, COLORS.beryl, 8);
    }
    if (chosen.length) {
      if (this.arc && this._w) {
        this._strand(this.arc, originPos, chosen[0].target.pos, 0.052);
        this.arc.material.opacity = 0.95;
        this._arcT = 0.24;
      }
      this.sound?.play?.('tempestArc', { at: originPos, ref: 20, gain: 0.82 });
    }
    return chosen.length;
  }

  // Glacier Mythic Cryo Shard-Lance: striking an already-Chilled hostile erupts
  // an 8 m Glacial Shatter Nova chilling nearby foes and dealing burst AoE.
  _glacierNova(shot, originTarget, originPos, baseDmg) {
    if (shot?.frame?.id !== 'glacier' || !originPos) return 0;
    const radius = shot.frame.glacialNova ?? 8.0;
    const novaDmg = Math.max(12, Math.round(baseDmg * 0.65));
    let count = 0;
    if (this.wardens?.members) {
      for (const w of this.wardens.members) {
        if (w.dead || w === originTarget) continue;
        if (w.pos.distanceTo(originPos) <= radius) {
          this.wardens.damage(w, novaDmg, { crit: false });
          w.cryoT = Math.max(w.cryoT || 0, 4.0);
          this.hud?.damagePop?.(novaDmg, { element: 'cryo', worldPos: w.pos, camera: this.camera });
          this._burst(w.pos, COLORS.beryl, 8);
          count++;
        }
      }
    }
    if (this.encounters?.foes && !this.encounters._sheltered) {
      for (const f of this.encounters.foes) {
        if (f.dead || f === originTarget) continue;
        if (f.pos.distanceTo(originPos) <= radius) {
          this.encounters.damage(f, novaDmg, { crit: false, element: 'cryo' });
          f.cryoT = Math.max(f.cryoT || 0, 4.0);
          this.hud?.damagePop?.(novaDmg, { element: 'cryo', worldPos: f.pos, camera: this.camera });
          this._burst(f.pos, COLORS.beryl, 8);
          count++;
        }
      }
    }
    this.fx?.reaction?.(originPos, 'superconduct', 1.5);
    this.sound?.play?.('glacierShatter', { at: originPos, ref: 24, gain: 0.88 });
    this.on?.style?.('GLACIAL SHATTER', count ? `8 m NOVA · ${count} CHILLED` : '8 m CRYO NOVA', 'cyan');
    return count;
  }

  // Eclipse Mythic Void Carbine: weakpoint criticals implode foes within 5.5 m
  // and siphon Suit Shield & Breach RAM directly to the Exo-Suit.
  _eclipseCritPulse(shot, originTarget, originPos) {
    if (shot?.frame?.id !== 'eclipse' || !originPos) return 0;
    const pullR = shot.frame.eclipsePull ?? 5.5;
    const shieldGain = shot.frame.eclipseSiphon ?? 8;
    this.shield = Math.min(this.shieldMax, this.shield + shieldGain);
    this.breachDeck?.addRam?.(6);
    let pulled = 0;
    if (this.wardens?.members) {
      for (const w of this.wardens.members) {
        if (w.dead || w === originTarget) continue;
        const d = w.pos.distanceTo(originPos);
        if (d <= pullR && d > 1.0) {
          const pull = this._v.subVectors(originPos, w.pos).setY(0).normalize();
          w.pos.addScaledVector(pull, Math.min(d - 1.0, 3.2));
          w.voidT = Math.max(w.voidT || 0, 3.5);
          pulled++;
        }
      }
    }
    if (this.encounters?.foes && !this.encounters._sheltered) {
      for (const f of this.encounters.foes) {
        if (f.dead || f === originTarget) continue;
        if (f.pos.distanceTo(originPos) <= pullR) {
          this.encounters.pullFoe(f, originPos, 3.2, 1.0);
          f.voidT = Math.max(f.voidT || 0, 3.5);
          pulled++;
        }
      }
    }
    this._burst(originPos, COLORS.quartz, 10);
    this.sound?.play?.('eclipsePulse', { at: originPos, ref: 20, gain: 0.78 });
    return pulled;
  }

  // Ricochet Prism: bounce a deflected round once toward the nearest visible hostile.
  _tryRicochet(b, shot, hitPos, excludeTarget) {
    const mod = shot?.mod;
    if (!mod || mod.id !== 'ricochet' || b.ricocheted) return false;
    const range = mod.ricochetRange ?? 18;
    let bestTarget = null;
    let bestDist = range;
    const start = (this._rStart ??= new THREE.Vector3()).copy(hitPos);
    // Keep the bounce origin clear of the ground or cover face it just struck
    // so the line-of-sight probe never self-intersects at t = 0.
    start.y = Math.max(start.y, this.surfaceAt(start.x, start.z) + 0.16);
    if (!excludeTarget) start.addScaledVector(b.dir, -0.14);
    const probe = (this._rProbe ??= new THREE.Vector3());
    const dir = (this._rDir ??= new THREE.Vector3());
    const bestDir = (this._rBest ??= new THREE.Vector3());
    const check = (target, aimPt) => {
      if (!target || target.dead || target === excludeTarget) return;
      probe.subVectors(aimPt, start);
      const d = probe.length();
      if (d < 0.6 || d > bestDist) return;
      dir.copy(probe).divideScalar(d);
      const clearDist = Math.max(0, d - 0.45);
      if (clearDist > 0.25) {
        if (this._raySurface(start, dir, clearDist, 0.5) < clearDist) return;
        if (this.cover(start, dir, clearDist)) return;
      }
      bestDist = d;
      bestTarget = target;
      bestDir.copy(dir);
    };
    if (this.wardens?.members) {
      for (const w of this.wardens.members) check(w, w.pos);
    }
    if (this.encounters?.foes && !this.encounters._sheltered) {
      for (const f of this.encounters.foes) {
        const center = this._v.copy(f.pos);
        center.y += (f.spec?.height ?? 1.5) * 0.55;
        check(f, center);
      }
    }
    if (!bestTarget) return false;
    b.ricocheted = true;
    b.pierced = excludeTarget || null;
    b.pos.copy(start).addScaledVector(bestDir, 0.12);
    b.dir.copy(bestDir);
    b.life = Math.max(b.life, 0.75);
    b.shot = {
      ...shot,
      damage: Math.max(1, Math.round(shot.damage * (mod.ricochetMul ?? 0.8))),
      hit: false,
      crit: false,
      impact: false,
    };
    this._burst(start, COLORS.sungold, 8);
    this.fx?.reaction?.(start, 'ricochet', 0.9);
    this.sound?.play?.('ricochet', { at: start, ref: 18, gain: 0.72 });
    return true;
  }

  // Lance, eye hit, or Afterglow strike on a primed Warden or Frontier Raider.
  _shatter(target, { radiusMul = 1, dmgMul = 1, label = 'HARMONIC SHATTER' } = {}) {
    if (!target || (target.primed ?? 0) <= 0) return false;
    target.primed = 0;
    const origin = target.pos;
    const radius = SHATTER_RADIUS * radiusMul;
    const oc = this.overclockMul * dmgMul;
    let hits = 0, total = 0;
    if (this.wardens?.members) {
      for (const other of this.wardens.members) {
        if (other.dead) continue;
        const d = other.pos.distanceTo(origin);
        if (d > radius) continue;
        const dmg = Math.round((other === target ? 42 : 34) * oc);
        this.wardens.damage(other, dmg, { crit: true });
        this.hud?.damagePop?.(dmg, { arc: true, worldPos: other.pos, camera: this.camera });
        hits++;
        total += dmg;
      }
    }
    if (this.encounters?.foes && !this.encounters._sheltered) {
      for (const other of this.encounters.foes) {
        if (other.dead) continue;
        const d = other.pos.distanceTo(origin);
        if (d > radius) continue;
        const dmg = Math.round((other === target ? 42 : 34) * oc);
        this.encounters.damage(other, dmg, { crit: false, element: null });
        this.hud?.damagePop?.(dmg, { arc: true, worldPos: other.pos, camera: this.camera });
        hits++;
        total += dmg;
      }
    }
    this._burst(origin, COLORS.beryl, 20);
    this._burst(origin, COLORS.sungold, 12);
    this._shatterTime = 0.45;
    this.ripple?.position.copy(origin);
    this.sound?.play?.('arcChain', { at: origin, ref: 24, gain: 0.95, pitch: 1.18 });
    this.on?.haptic?.(0.65, 0.85, 170);
    this.on?.style?.(label, hits > 1 ? `${hits} HOSTILES · +${total} DMG` : hits ? `+${total} DMG` : 'SIGNAL LOST', 'cyan');
    return true;
  }

  // --- every frame. `allowed`: on foot and in the open; `assist`: thumbs, not a mouse.
  update(dt, t, { allowed, visible, paused, assist }) {
    const { controls, camera } = this;
    this.allowed = allowed;
    controls.blasterOut = allowed && this.tool === 'blaster';
    this.sites.visible = this.deposits.group.visible = visible;
    this._drawCaches(dt);
    this.paused = paused;
    if (paused) dt = 0;
    if (!allowed) { this._letGo(); if (controls.mode === 'walk') controls.triggerTouch = false; } // the FIRE button has gone from under the thumb
    camera.updateMatrixWorld();
    camera.getWorldDirection(this._dir);
    if (this.ready && assist && this.tool === 'blaster') this._assistAim();
    this._draw = Math.min(1, this._draw + dt * 4);
    this._kick = damp(this._kick, 0, 11, dt);
    this._flashTime = Math.max(0, this._flashTime - dt);
    this._placeHand(t, allowed && Boolean(this.tool));

    // Never carry a held burst (or lance) through a weapon change.
    if (this._pendingFrame && (paused || controls.frozen || !this._frameKeyHeld())) this._cancelFrame();
    if (!controls.trigger) this._releaseTrigger = false;
    else if (this._pendingFrame) this._releaseTrigger = true;
    const pull = this.ready && controls.trigger && !this._releaseTrigger, pressed = pull && !this._was;
    if (this._rack && !this._pendingFrame) this._rack.update(dt, pull || !this.ready);
    this._was = pull;
    const adsOn = this.ready && controls.adsActive;
    if (adsOn && !this._wasAds) this.sound.play('visorZoom', { gain: 0.45 });
    this._wasAds = adsOn;
    this._cool -= dt; this._lanceCool -= dt; this._fullT -= dt;
    if (this._meleeT > 0) {
      this._meleeT = Math.max(0, this._meleeT - dt);
      if (this.meleeArcGroup?.visible) {
        const u = clamp(1 - this._meleeT / MELEE_DURATION, 0, 1);
        const fade = (1 - u) * (1 - u);
        if (this._meleeFxArm === 'mantis') {
          this.mantisArcMat.opacity = fade * 0.92;
          this.mantisArcA.rotation.y = -0.6 + u * 1.4;
          this.mantisArcB.rotation.y = 0.6 - u * 1.4;
        } else if (this._meleeFxArm === 'monowire') {
          this.monowireArcMat.opacity = fade * 0.92;
          this.monowireArc.rotation.y = -0.9 + u * 1.8;
        }
        if (this._meleeT <= 0) this.meleeArcGroup.visible = false;
      }
    } else if (this.meleeArcGroup?.visible) {
      this.meleeArcGroup.visible = false;
    }
    if (this._meleeCool > 0) this._meleeCool = Math.max(0, this._meleeCool - dt);
    if (this._overclockT > 0) {
      this._overclockT = Math.max(0, this._overclockT - dt);
      if (this._overclockT <= 0) this._overclockBonusMul = 0;
    }
    const ventPose = this._vent ? this._stepVent(dt) : null;
    if (this.wardens?.members) {
      for (const w of this.wardens.members) {
        if (w.primed > 0) w.primed = Math.max(0, w.primed - dt);
      }
    }
    this.beam.visible = this.halo.visible = this.spot.visible = false;
    let working = false;
    if (this.ready && this._draw > 0.6 && this._meleeT <= 0 && !this._vent) {
      if (this.tool === 'multitool') working = pull && this._mine(dt, t);
      else if (this.tool === 'blaster') working = pull && (adsOn ? this._fireLance() : this._shoot());
      else if (pressed) this._throwHook();
    }
    this._stepHook(dt, pull);
    if (!working && !this._vent) this.heat = Math.max(0, this.heat - dt / 2.4 * (this.skillMods?.coolingMul ?? 1) * (1 + (controls.parkourFlow || 0) * 0.12));
    if (this.jammed && this.heat < 0.3) this.jammed = false;
    if (this._arcT > 0) {
      this._arcT = Math.max(0, this._arcT - dt);
      this.arc.visible = this._arcT > 0;
      this.arc.material.opacity = (this._arcT / 0.22) * 0.9;
    }
    this._stepBolts(dt);
    this._stepGrenade(dt);
    this.fx.update(dt, visible);
    if (this._shatterTime > 0) {
      this._shatterTime = Math.max(0, this._shatterTime - dt);
      const u = this._shatterTime / 0.45;
      this.ripple.visible = visible && u > 0;
      this.ripple.rotation.y = u * 1.4;
      this.ripple.scale.setScalar(SHATTER_RADIUS * (1 - u * u));
      this.rippleMat.opacity = u;
    }
    this.bitMesh.visible = visible;
    if (visible) this._drawVaultLamps(t);
    this._stepBits(dt, visible);
    this.deposits.update(dt, controls.pos);
    this._findAim(dt);

    this.sinceHit += dt;
    if (this._critStreakT > 0) {
      this._critStreakT = Math.max(0, this._critStreakT - dt);
      if (this._critStreakT <= 0) this._critStreak = 0;
    }
    if (dt > 0) {
      if (this.wardens?.members) {
        for (const w of this.wardens.members) {
          if (w.breachVulnT > 0) w.breachVulnT = Math.max(0, w.breachVulnT - dt);
        }
      }
      if (this.encounters?.foes) {
        for (const f of this.encounters.foes) {
          if (f.breachVulnT > 0) f.breachVulnT = Math.max(0, f.breachVulnT - dt);
        }
      }
    }
    const prevShield = this.shield;
    if (prevShield < this.shieldMax - 1) this._shieldWasLow = true;
    if (this._execBuffT > 0) this._execBuffT = Math.max(0, this._execBuffT - dt);
    if (this._execIframeT > 0) this._execIframeT = Math.max(0, this._execIframeT - dt);
    if (this._skillBuffT > 0) this._skillBuffT = Math.max(0, this._skillBuffT - dt);
    if (this.camoTimer > 0) this.camoTimer = Math.max(0, this.camoTimer - dt);
    if (this._dischargeCool > 0) this._dischargeCool = Math.max(0, this._dischargeCool - dt);
    const camoRegen = this.camoTimer > 0 ? (this.cyberMods?.shieldRegenMul ?? 1) : 1;
    const relicRegen = (this.relicMods?.shieldRegenMul ?? 1) * (this.companionLuck ? 1.15 : 1) * (this.contrabandMods?.shieldRegenMul ?? 1);
    if (this.sinceHit > this.vitals.delay) this.shield = Math.min(this.shieldMax, this.shield + dt * this.vitals.regen * camoRegen * relicRegen);
    if (this._shieldWasLow && this.shield >= this.shieldMax - 0.01) {
      this._shieldWasLow = false;
      if (allowed && !paused) this.sound?.play?.('shieldReady', { gain: 0.52 });
    }
    // Live Execution Ready proximity detection for HUD prompt
    if (allowed && !paused && this.controls?.pos && this.camera?.getWorldDirection) {
      this.camera.getWorldDirection(this._dir);
      const fwdExec = this._w.set(this._dir.x, 0, this._dir.z);
      if (fwdExec.lengthSq() > 1e-4) {
        fwdExec.normalize();
        const execR = this.cyberMods?.meleeArm ? EXECUTION_ARM_RANGE : EXECUTION_RANGE;
        this.executionReady = findExecutionTarget(
          this._at.set(this.controls.pos.x, this.controls.pos.y + 1.15, this.controls.pos.z),
          fwdExec,
          this.encounters && !this.encounters._sheltered ? this.encounters.foes : null,
          this.wardens?.members,
          execR,
        );
      } else {
        this.executionReady = null;
      }
    } else {
      this.executionReady = null;
    }
    if (this.cellSpent > 0) this.cellSpent = Math.max(0, this.cellSpent - dt);
    const sweet = this.ready && this.tool === 'multitool' && !this.jammed && this.heat >= BEAM_SWEET;
    const lanceCharge = clamp(1 - this._lanceCool / (this.lanceUpgraded ? 0.62 : 0.9), 0, 1);
    const surge = this._overclockT > 0;
    if (this.models.blaster.visible) {
      const { indicate, cycle } = this.models.blaster.userData;
      indicate(1 - this.heat, lanceCharge, this.jammed, surge || Boolean(ventPose?.wake));
      const vent = this._overclockT > 3 ? (3.5 - this._overclockT) * 2 : 0;
      cycle(this._flashTime / 0.13, vent, this.reducedMotion, lanceCharge, ventPose ? ventPose.shroud : null);
    } else if (this.models.multitool.visible) {
      const mtSpeed = ventPose ? -2.4 * ventPose.shroud : (this.beam.visible ? 1 + this.heat : 0);
      this.models.multitool.userData.drive(dt, mtSpeed, 1 - this.heat, sweet, this.jammed, surge || Boolean(ventPose?.inSweetSpot), this.reducedMotion);
    } else if (this.models.grapple.visible) {
      const h = this.hook;
      const speed = h.state === 'idle' ? 0 : h.state === 'out' ? 1 : h.state === 'back' ? -1.4 : -0.65;
      const reserve = speed ? 1 - this._tip.distanceTo(h.at) / this.hookRange : 1;
      this.models.grapple.userData.drive(dt, speed, reserve, false, false, h.state === 'reel', this.reducedMotion);
    }
    const ventHud = this.ventState;
    const canVent = this.ready && (this.tool === 'blaster' || this.tool === 'multitool')
      && (ventHud ? (!ventHud.missed && ventHud.inSweetSpot) : (this.heat >= (this.skillMods?.ventHeat ?? 0.42) || this.jammed));
    this.canVent = canVent;
    const visorActive = controls.adsActive && allowed;
    const actionSkill = this.actionSkills ? {
      id: this.actionSkills.selectedId,
      shortName: this.actionSkills.spec.shortName,
      ratio: this.actionSkills.chargeRatio,
      ready: this.actionSkills.ready,
      active: Boolean(this.actionSkills.chronoActive || this.actionSkills.well),
    } : null;
    const phaseRift = this.phaseRifts && (this.phaseRifts.activeRun || this.phaseRifts.resonanceT > 0) ? {
      trial: Boolean(this.phaseRifts.activeRun),
      collected: this.phaseRifts.activeRun?.collected ?? 0,
      total: this.phaseRifts.activeRun?.total ?? 5,
      ttl: this.phaseRifts.activeRun?.ttl ?? 0,
      resonance: this.phaseRifts.resonanceT,
    } : null;
    const ordSpec = this.activeOrdnance;
    const ordEl = ordSpec.element === 'frame' ? (this.frame?.element || 'solar') : ordSpec.element;
    const ordName = ordSpec.id === 'frag' ? `${ordEl.toUpperCase()} FRAG` : ordSpec.shortName;
    this.hud.update({
      tool: this.tool, frame: this.frame, ready: this.ready, heat: this.heat, jammed: this.jammed, sweet,
      canVent, vent: ventHud, overclock: this._overclockT > 0 ? this._overclockT / (this._overclockMax || 3.5) : 0,
      overclockSec: this._overclockT,
      overclockPct: Math.round((this.overclockMul - 1) * 100) || 40,
      grenadeReady: this.grenadeCool <= 0,
      grenadePct: clamp(1 - this.grenadeCool / (this.grenadeCoolMax || 7), 0, 1),
      grenadeElement: ordEl,
      grenadeName: ordName,
      ordnanceId: ordSpec.id,
      actionSkill,
      phaseRift,
      skyRail: this.skyRails?.status?.() ?? null,
      visor: adsOn || visorActive, lanceReady: adsOn && this.tool === 'blaster' && !this.jammed && this._lanceCool <= 0,
      recoil: clamp(this._flashTime / 0.13, 0, 1),
      lanceCharge,
      visorScan: this.visorScan || null,
      shield: this.shield / this.shieldMax, vitals: this.vitals, sinceHit: this.sinceHit,
      cellSpent: this.cellSpent > 0, reducedMotion: this.reducedMotion,
      firing: Boolean(controls.trigger),
      exertion: {
        sprinting: Boolean(controls.hurry || controls.keys?.has?.('ShiftLeft') || controls.keys?.has?.('ShiftRight') || controls.joy?.run),
        jetting: Boolean(controls.jetting || controls.jetFlight),
        sliding: Boolean(controls.sliding || (controls.dashTimer ?? 0) > 0),
      },
      aim: this.aim, allowed, paused, busy: controls.tether !== null,
      executionReady: this.executionReady,
      boss: this.bossOverride ?? (allowed ? (this.colossus?.engaged && this.colossus.alive ? this.colossus.hudState() : this.wardens?.activeBoss ?? null) : null),
      dt,
    });
  }

  _placeHand(t, show) {
    const { camera, controls, hand, player } = this;
    for (const [id, m] of Object.entries(this.models)) m.visible = show && id === this.tool;
    this.claw.visible = show && this.tool === 'grapple';

    // In 3rd-person view, attach the active tool straight into the character's articulated right hand!
    if (show && controls.thirdPerson && player?.armR?.handSocket) {
      player.root.updateMatrixWorld(true);
      player.armR.handSocket.getWorldPosition(hand.position);
      player.armR.handSocket.getWorldQuaternion(hand.quaternion);
      hand.scale.setScalar(1.18);
      hand.translateY(0.09).translateZ(-0.07); // place the grip, not the receiver, inside the glove
      hand.updateMatrixWorld(true);
    } else {
      hand.scale.setScalar(1);
      const half = Math.tan((camera.fov * Math.PI) / 360) * 0.6;
      const ads = this.tool === 'blaster' ? clamp(controls.adsZoom || 0, 0, 1) : 0;
      // Bring the grip inboard as the viewport narrows. In portrait the
      // reserve dial rides between the thumbs, clear of the fire control.
      const shoulder = (1 - ads) * clamp((camera.aspect - 0.56) / 0.44, 0, 1);
      const kick = this.reducedMotion ? this._kick * 0.22 : this._kick;
      const rise = (1 - this._draw) * -0.25, bob = controls.moving ? Math.sin(controls.bobPhase) * 0.008 : Math.sin(t * 1.4) * 0.003;
      this._v.set(Math.min(0.27, half * camera.aspect * 0.62) * shoulder,
        -Math.max(0.235, half * 0.62) + rise + bob * (1 - ads), -0.6 + kick * 0.068);
      hand.position.copy(this._v).applyMatrix4(camera.matrixWorld);
      const pitch = 0.05 + kick * (0.105 - 0.072 * ads) + rise * 1.5;
      const slideCant = controls.sliding ? 0.42 : (controls.wallRunSide || 0) * -0.18;
      const ventRoll = this._vent && !this.reducedMotion ? ventAt(this._vent.t).shroud * 0.28 : 0;
      const ventPitch = this._vent && !this.reducedMotion ? ventAt(this._vent.t).shroud * 0.08 : 0;
      hand.quaternion.copy(camera.quaternion).multiply(this._q.setFromEuler(new THREE.Euler(pitch + ventPitch, 0.13 * shoulder, -0.05 * kick + slideCant + ventRoll)));
      hand.updateMatrixWorld(true);
    }

    this._tip.set(0, 0, -0.35);
    if (this.tool) this._tip.copy(this.models[this.tool].userData.tip);
    hand.localToWorld(this._tip);
    // In tight quarters pull the first-person viewmodel back before the
    // muzzle crosses cover. Never spawn a round on the far side of a wall.
    if (show) {
      const origin = controls.thirdPerson ? this._w.copy(controls.pos).addScaledVector(UP, 1.36) : camera.position;
      const push = this._v.subVectors(this._tip, origin);
      const len = push.length();
      push.normalize();
      const cover = this.cover(origin, push, len + 0.09);
      if (cover) {
        const back = Math.max(0, cover.t - 0.09) - len;
        this._tip.addScaledVector(push, back);
        if (!controls.thirdPerson) {
          hand.position.addScaledVector(push, back);
          hand.updateMatrixWorld(true);
        }
      }
    }
    if (this.hook.state === 'idle') {
      this.claw.position.copy(this._tip);
      this.claw.quaternion.copy(hand.quaternion);
      this.claw.scale.setScalar(1);
    }
  }

  _strand(mesh, from, to, r) {
    this._w.subVectors(to, from);
    const len = this._w.length();
    if (len < 1e-3) return;
    mesh.position.copy(from).addScaledVector(this._w, 0.5);
    mesh.quaternion.setFromUnitVectors(UP, this._w.divideScalar(len));
    mesh.scale.set(r, len, r);
    mesh.visible = true;
  }

  // How far a ray runs before it crosses the ground or a mesa.
  _raySurface(o, d, range, step = 0.75) {
    const hit = (s) => this.surfaceAt(o.x + d.x * s, o.z + d.z * s) > o.y + d.y * s;
    if (hit(0)) return 0;
    let lo = 0;
    while (lo < range) {
      const hi = Math.min(range, lo + step);
      if (hit(hi)) {
        let a = lo, b = hi;
        for (let i = 0; i < 8; i++) {
          const mid = (a + b) * 0.5;
          if (hit(mid)) b = mid; else a = mid;
        }
        return b;
      }
      lo = hi;
    }
    return Infinity;
  }

  // How far the view ray runs before it meets the ground or a mesa.
  cover(origin, dir, range) {
    return this.controls?.obstacles ? traceCover(this.controls._getObstacleIndex?.() ?? this.controls.obstacles, origin, dir, range) : null;
  }

  _reach(range, step = 0.75) {
    const ground = this._raySurface(this.camera.position, this._dir, range, step);
    return this.cover(this.camera.position, this._dir, Math.min(range, ground))?.t ?? ground;
  }

  // Instant shots share the reticle query, then check the actual barrel to
  // target path. A raised camera can see over a ledge the barrel can't clear.
  traceShot(eye, dir, origin, range, assist = 0) {
    const ground = this._raySurface(eye, dir, range, 0.6);
    let cover = this.cover(eye, dir, Math.min(ground, range));
    let limit = cover?.t ?? Math.min(ground, range);
    let foe = this.wardens.hit(eye, dir, limit, assist);
    const point = new THREE.Vector3();
    let dep = this.deposits.hit(eye, dir, foe ? foe.t : limit, point);
    limit = dep ? point.distanceTo(eye) : foe ? foe.t : limit;
    let geoHit = this.worldEvents?.hitGeodeRay?.(eye, dir, limit);
    if (geoHit) { limit = geoHit.t; dep = null; }
    if (geoHit || dep) foe = null;
    let encHit = this.encounters?.hit?.(eye, dir, limit, assist) || null;
    if (encHit) { limit = encHit.t; geoHit = dep = foe = null; }
    let patrolHit = this.patrols?.hit?.(eye, dir, limit, assist) || null;
    if (patrolHit) { limit = patrolHit.t; encHit = geoHit = dep = foe = null; }
    if (patrolHit || encHit || geoHit || dep || foe) cover = null;
    point.copy(eye).addScaledVector(dir, limit);
    const line = point.clone().sub(origin);
    const len = line.length();
    if (len > 0.02) {
      line.normalize();
      const terrain = this._raySurface(origin, line, len, 0.45);
      const block = this.cover(origin, line, Math.min(len, terrain));
      const hit = block?.t ?? terrain;
      if (hit + 0.01 < len) {
        point.copy(origin).addScaledVector(line, hit);
        cover = block;
        limit = hit;
        foe = dep = geoHit = encHit = patrolHit = null;
      }
    }
    return { foe, encHit, patrolHit, dep, geoHit, point, obstacle: cover?.obstacle, hit: Boolean(patrolHit || encHit || foe || dep || geoHit || cover || limit < range) };
  }

  impact(point, dir, id, obstacle, kind = 'ground', power = 1) {
    if (obstacle?.barricade) kind = 'armor';
    if (obstacle?.fungal) this.on?.spore?.(obstacle, point, power);
    const surface = classifySurfaceMaterial(obstacle, kind);
    this.fx?.impact(point, dir, id, surface, power);
  }

  // Assist a near miss only. Leave an accurate eye shot alone, and never
  // pull a controller or touch player's aim off a nearer resource onto a foe.
  _assistAim() {
    const eye = this.camera.position;
    if (!this.controls?.adsActive && this.encounters?.isObscuredBySmoke?.(eye, this._dir, 60)) return;
    const lock = this.wardens.hit(eye, this._dir, 60, 0.075);
    const raid = this.encounters?.hit(eye, this._dir, lock?.t ?? 60, 0.055);
    if (raid?.barrel || !(raid || lock) || this.wardens.hit(eye, this._dir, 60)) return;
    const direct = this.encounters?.hit(eye, this._dir, 60);
    if (direct?.barrel || direct?.crit || (direct && direct.foe !== raid?.foe)) return;
    let point;
    if (raid) {
      // Help a near miss on the bright core while the attack is winding
      // up. A deliberate body shot outside that small cone stays put.
      point = this.encounters.eye(raid.foe, this._v);
      if (direct && (!raid.foe.charge || this._at.subVectors(point, eye).cross(this._dir).length() > raid.foe.spec.eyeR + 0.32)) return;
    } else point = lock.crit ? eyePos(lock.warden, this._v) : lock.warden.pos;
    const aim = this._w.subVectors(point, eye);
    const dist = aim.length();
    aim.normalize();
    if (this._raySurface(eye, aim, dist) < dist || this.cover(eye, aim, dist) || this.deposits.hit(eye, aim, dist, this._at)) return;
    if (this._reach(dist) < dist || this.deposits.hit(eye, this._dir, dist, this._at)) return;
    if (this.worldEvents?.hitGeodeRay?.(eye, this._dir, dist) || this.worldEvents?.hitGeodeRay?.(eye, aim, dist)) return;
    this._dir.copy(aim);
  }

  // Shared unobstructed target selection for aim telemetry and the mining beam.
  // Compensates cleanly for 3rd-person camera pullback so beam reach matches 1st-person!
  _targetOnRay(tool) {
    const tp = this.controls?.thirdPerson ? (this.controls._tpDist || 0) : 0;
    const maxRange = (tool === 'blaster' ? 75 : BEAM_RANGE) + tp;
    const wall = Math.min(maxRange, this._reach(maxRange, tool === 'blaster' ? 1.5 : 0.75));
    const foe = this.wardens.hit(this.camera.position, this._dir, wall);
    const depRange = foe ? foe.t : (tool === 'multitool' && wall === maxRange ? wall + 1 : wall);
    const dep = this.deposits.hit(this.camera.position, this._dir, depRange, this._at);
    if ((tool === 'blaster' || tool === 'multitool') && this.encounters) {
      const limit = dep ? this._at.distanceTo(this.camera.position) : depRange;
      const raid = this.encounters.hit(this.camera.position, this._dir, limit);
      if (raid && (tool === 'blaster' || raid.foe) && !this.worldEvents?.hitGeodeRay?.(this.camera.position, this._dir, raid.t)) {
        return { wall, raid };
      }
      if (tool === 'blaster' && this.operationArena) {
        const opHit = this.operationArena.hit(this.camera.position, this._dir, limit);
        if (opHit) return { wall, opHit };
      }
    }
    if (tool === 'blaster' && this.patrols) {
      const limit = dep ? this._at.distanceTo(this.camera.position) : depRange;
      const patrol = this.patrols.hit(this.camera.position, this._dir, limit);
      if (patrol) return { wall, patrol };
    }
    return { wall, foe: dep ? null : foe, dep };
  }

  _findAim(dt) {
    this._aimT -= dt;
    if (this._aimT > 0) return;
    this._aimT = 0.1;
    this.aim = null;
    if (!this.ready) return;
    if (this.tool === 'grapple') {
      const dist = this._reach(this.hookRange, 1.5);
      this.aim = { reach: dist < Infinity, dist: dist < Infinity ? Math.round(dist) : null };
    } else if (this.tool === 'blaster' || this.tool === 'multitool') {
      const { foe, dep, raid, patrol, opHit } = this._targetOnRay(this.tool);
      if (patrol?.drone) {
        const d = patrol.drone;
        this.aim = {
          raider: d, name: d.name.toUpperCase(), dist: Math.round(patrol.t),
          hp: Math.max(1, Math.ceil(d.hp)), maxHp: d.maxHp,
          state: d.state === 'alerted' ? 'hostile' : d.state === 'suspicious' ? 'wary' : 'calm',
          core: patrol.crit, charging: d.state === 'alerted', stagger: d.state === 'blinded',
        };
      } else if (opHit?.target) {
        const t = opHit.target;
        this.aim = {
          name: t.label, dist: Math.round(opHit.t),
          hp: Math.ceil(t.hp), maxHp: t.maxHp, state: 'hostile',
          core: opHit.crit,
        };
      } else if (raid?.barrel) {
        this.aim = { barrel: raid.barrel, blast: raid.blast, dist: Math.round(raid.t) };
      } else if (raid?.foe) {
        if (!this.controls?.adsActive && this.encounters?.isObscuredBySmoke?.(this.camera.position, this._dir, raid.t)) return;
        const f = raid.foe;
        this.aim = {
          raider: f, name: f.spec.name, dist: Math.round(raid.t),
          hp: Math.ceil(f.hp), maxHp: f.maxHp, state: 'hostile',
          core: raid.crit, charging: f.charge > 0, stagger: f.stagger > 0,
          primed: (f.primed ?? 0) > 0, elite: f.elite || null,
          burn: (f.burnT ?? 0) > 0, cryo: (f.cryoT ?? 0) > 0, voided: (f.voidT ?? 0) > 0,
          vuln: (f.breachVulnT ?? 0) > 0, hijacked: (f.hijackT ?? 0) > 0,
        };
      } else if (dep) {
        if (this.tool === 'multitool') this.aim = { deposit: dep, item: dep.item, share: this.deposits.share(dep), hot: this.heat >= BEAM_SWEET && !this.jammed, dist: Math.round(this.camera.position.distanceTo(this._at)) };
      } else if (foe) {
        const w = foe.warden;
        this.aim = {
          warden: w,
          name: w.name || 'WARDEN',
          boss: Boolean(w.boss),
          primed: (w.primed ?? 0) > 0,
          burn: (w.burnT ?? 0) > 0,
          cryo: (w.cryoT ?? 0) > 0,
          voided: (w.voidT ?? 0) > 0,
          vuln: (w.breachVulnT ?? 0) > 0,
          aegisDown: Boolean(w.boss && (w.aegisDown ?? 0) > 0),
          hp: Math.max(1, Math.ceil(w.hp)),
          maxHp: w.maxHp ?? WARDEN_HP,
          dist: Math.round(foe.t),
          charging: (w.charge ?? 0) > 0.25,
          state: w.site.hostile ? 'hostile' : w.site.warned ? 'wary' : 'calm',
        };
      }
    }
  }

  // --- mining beam
  _mine(dt, t) {
    if (this.jammed) return false;
    this.heat += dt / 6.5 * (this.skillMods?.miningHeatMul ?? 1);
    if (this.heat >= 1) { this.jammed = true; this.sound.play('overheat', { gain: 0.8 }); this.flash('Overheated. Let it cool.'); return true; }
    const eye = this.camera.position;
    const { wall, foe, dep, raid } = this._targetOnRay('multitool');
    if (!dep) this._at.copy(this._dir).multiplyScalar(raid ? raid.t : foe ? foe.t : wall).add(eye);
    const lit = foe || raid?.foe || dep || wall < BEAM_RANGE;
    const hot = clamp((this.heat - BEAM_SWEET) / (1 - BEAM_SWEET), 0, 1);
    this.beam.material.color.lerpColors(BEAM_COOL, BEAM_HOT, hot);
    this.halo.material.color.lerpColors(HALO_COOL, HALO_HOT, hot);
    this.spot.material.color.lerpColors(BEAM_COOL, BEAM_HOT, hot);
    this._strand(this.beam, this._tip, this._at, 0.018 + hot * 0.006 + Math.sin(t * 60) * 0.005);
    this._strand(this.halo, this._tip, this._at, 0.055 + hot * 0.018 + Math.sin(t * 43) * 0.014);
    this.spot.visible = Boolean(lit);
    this.spot.position.copy(this._at);
    this.spot.rotation.set(t * 9, t * 7, 0);
    this.spot.scale.setScalar(0.7 + hot * 0.3 + Math.sin(t * 50) * 0.25);
    this._kick = Math.max(this._kick, 0.14 + hot * 0.06 + Math.sin(t * 70) * 0.05);
    this._hum -= dt;
    if (this._hum <= 0) { this._hum = 0.16; this.sound.play('mineBeam', { gain: 0.5, pitch: 0.9 + this.heat * 0.5 }); }
    if (lit && Math.random() < dt * (30 + hot * 20)) this._burst(this._at, dep ? COLORS[dep.item] : hot > 0 ? COLORS.sungold : COLORS.beryl, 1);
    if (raid?.foe) {
      const oc = this.overclockMul;
      this.encounters.damage(raid.foe, 11 * beamHeatBonus(this.heat) * oc * dt);
      const wasPrimed = (raid.foe.primed ?? 0) > 0;
      raid.foe.primed = 6.0;
      if (!wasPrimed) {
        this._burst(raid.foe.pos, COLORS.beryl, 8);
        this.on?.style?.('RESONANT PRIME', 'HIT WITH LANCE / CRIT TO SHATTER', 'cyan');
      }
    } else if (foe) {
      const oc = this.overclockMul;
      this.wardens.damage(foe.warden, 11 * beamHeatBonus(this.heat) * oc * dt);
      const wasPrimed = (foe.warden.primed ?? 0) > 0;
      foe.warden.primed = 6.0;
      if (!wasPrimed) {
        this._burst(foe.warden.pos, COLORS.beryl, 8);
        this.on?.style?.('RESONANT PRIME', 'HIT WITH LANCE / CRIT TO SHATTER', 'cyan');
      }
    }
    if (!dep && this.worldEvents?.hitGeodeRay) {
      const geoHit = this.worldEvents.hitGeodeRay(eye, this._dir, Math.min(BEAM_RANGE, wall));
      if (geoHit) {
        this._at.copy(geoHit.pos);
        if (Math.random() < dt * 16) this._burst(this._at, COLORS.sungold, 2);
        this.worldEvents.damageGeode(geoHit.geode, 28 * beamHeatBonus(this.heat) * (this._overclockT > 0 ? 1.4 : 1) * dt, this.pack, (it, q) => this.hud.gain(it, q));
        return true;
      }
    }
    if (!dep) return true;
    if (dep.vault) this.wardens.provoke(dep.vault);
    if (this.pack.room(dep.item) < CHUNK) {
      if (this._fullT <= 0) { this._fullT = 4; this.flash('Pack full. Open it to drop or build something.'); }
      return true;
    }
    this._owed += this.beamRate * (this.stormMiningMul || 1) * (this._overclockT > 0 ? 1.4 : 1) * beamHeatBonus(this.heat) * dt;
    if (this._owed >= CHUNK) {
      this._owed -= CHUNK;
      this._chip(dep, CHUNK, hot > 0);
      if ((this.stormMiningMul || 1) >= 1.2) this.on.milestone('stormrider');
    }
    return true;
  }

  _chip(dep, n, hot = false) {
    const got = this.deposits.take(dep, n);
    if (got <= 0) return;
    const banked = this.bankOre(dep.item, got);
    if (banked > 0) this.on?.mined?.(banked);
    this._burst(this._at, COLORS[dep.item], 3, true);
    this.sound.play('mineChip', { gain: 0.6, pitch: (hot ? 1.02 : 0.85) + Math.random() * 0.4 });
    this.on.milestone('prospector');
    if (dep.left <= 0) { this._burst(this._v.set(dep.x, dep.y + dep.lift * 0.5, dep.z), COLORS[dep.item], 14); this.sound.play('mineBreak', { gain: 0.8 }); }
  }

  // Banks ore taken from a lode, plus the Frontier Yield bonus. Chips are small,
  // so the fraction of a unit carries over to the next one.
  bankOre(item, got) {
    const carry = (this._yieldCarry ??= {});
    const totalYieldMul = (this.skillMods?.yieldMul ?? 1) * (this.relicMods?.yieldMul ?? 1) * (this.companionLuck ? 1.25 : 1) * (this.contrabandMods?.harvestMul ?? 1);
    const due = (carry[item] ?? 0) + got * (totalYieldMul - 1);
    const bonus = Math.floor(due + 1e-9);
    carry[item] = due - bonus;
    return this._gain(item, got + bonus);
  }

  _gain(item, n) {
    const took = this.pack.add(item, n);
    if (took) this.hud.gain(item, took);
    return took;
  }

  _blasterHeat(cost) {
    if (this.actionSkills?.zeroHeat) return;
    const cooled = !this.controls?.grounded && this.pack?.codex?.logs?.has('canopy');
    const cbHeat = this._liveContraband().heatMul ?? 1;
    this.heat = Math.min(1, this.heat + cost * (cooled ? 0.8 : 1) * cbHeat);
    if (this.heat >= 1) {
      this.jammed = true;
      this.sound.play('overheat', { gain: 0.8 });
    }
  }

  // --- blaster Charged Plasma Lance alt-fire (Aim 4/L2/RMB + Fire X/R2/LMB)
  _fireLance() {
    if (this.jammed || this._lanceCool > 0) return !this.jammed && this.heat > 0;
    const upgraded = Boolean(this.lanceUpgraded || this.pack?.built?.('lance'));
    this._lanceCool = upgraded ? 0.62 : 0.9;
    this._cool = 0.28;
    this._blasterHeat(upgraded ? 0.22 : 0.3);

    const { dep, foe, encHit, patrolHit, geoHit, point: endPt, obstacle, hit } = this.traceShot(this.camera.position, this._dir, this._tip, 95);
    const opHit = !encHit && !patrolHit && this.operationArena?.hit?.(this.camera.position, this._dir, endPt.distanceTo(this.camera.position) + 0.5) || null;
    const vaultHit = !encHit && !patrolHit && !opHit && this.choirVaults?.hitPylonRay?.(this.camera.position, this._dir, endPt.distanceTo(this.camera.position) + 0.5) || null;
    this._at.copy(vaultHit?.pos || endPt);
    this.fx?.lance(this._tip, this._at, this.frame.id, upgraded ? 1.5 : 1.2);
    this.on?.disturb?.(this._at, 44, 1.15);
    if (hit || opHit || vaultHit) this.impact(this._at, this._dir, 'lance', obstacle, (patrolHit || foe || encHit || opHit || vaultHit) ? ((patrolHit?.crit || foe?.crit || encHit?.crit || opHit?.crit || vaultHit) ? 'critical' : 'armor') : 'ground', 1.55);

    const flowBonus = 1 + (this.controls?.parkourFlow || 0) * 0.08;
    const mod = this.frameMod;
    const mult = (upgraded ? 2.8 : 2.0) * this.overclockMul * (this.skillMods?.lanceDmgMul ?? 1) * flowBonus;
    const lanceShot = { frame: this.frame ?? FRAMES[0], mod, damage: Math.round(this.boltDamage * mult) };
    if (vaultHit) {
      const el = this.frame?.element || 'solar';
      const res = this.choirVaults.damagePylon(vaultHit.vault, vaultHit.pylon, Math.round(this.boltDamage * mult), { element: el });
      this.hud?.hitMark?.(Boolean(res?.polarityMatch || res?.cracked));
      this.hud?.damagePop?.(res?.dealt || Math.round(this.boltDamage * mult), { crit: Boolean(res?.polarityMatch), element: el, worldPos: vaultHit.pos, camera: this.camera });
      this._burst(vaultHit.pos, COLORS.sungold, 14);
    } else if (patrolHit?.drone) {
      this._aimT = 0;
      const el = this.frame?.element || 'solar';
      const crit = Boolean(patrolHit.crit);
      const dmg = Math.round(this.boltDamage * mult);
      const dealt = this.patrols.damage(patrolHit.drone, dmg, { crit, element: el });
      this._burst(endPt, crit ? COLORS.sungold : COLORS.beryl, crit ? 14 : 9);
      this.hud?.hitMark?.(crit);
      this.hud?.damagePop?.(dealt, { crit, element: el, worldPos: endPt, camera: this.camera });
      if (crit && patrolHit.drone.alive) this.on?.style?.('OPTIC CORE HIT', `${dealt} DMG`, 'amber');
    } else if (opHit?.target) {
      const crit = Boolean(opHit.crit);
      const dealt = this.operationArena.damage(opHit.target, Math.round(this.boltDamage * mult), { crit });
      this.hud?.hitMark?.(crit);
      this.hud?.damagePop?.(dealt, { crit, element: this.frame?.element || 'solar', worldPos: endPt, camera: this.camera });
      if (crit) this.on?.crit?.();
    } else if (encHit?.barrel) {
      this.encounters.detonateBarrel(encHit.barrel, { wardens: this.wardens });
      this.hud?.hitMark?.(true);
    } else if (encHit?.foe) {
      this._aimT = 0;
      const el = this.frame?.element || 'solar';
      const crit = Boolean(encHit.crit);
      if (crit) this.on?.crit?.();
      const reaction = detectElementalReaction(el, encHit.foe);
      const tagBonus = crit ? this._taggedCritBonus(encHit.foe) : 0;
      const dmg = Math.round(this.boltDamage * mult * (crit ? 1 + (mod?.critBonus ?? 0) + tagBonus : 1));
      const dealt = this.encounters.damage(encHit.foe, dmg, { crit, element: el, dir: this._dir });
      this.hud?.hitMark?.(crit);
      this.hud?.damagePop?.(dealt, { crit, element: el, worldPos: endPt, camera: this.camera });
      this._applyModOnHit(lanceShot, encHit.foe, crit, encHit.foe.dead, endPt);
      if (reaction) this._triggerReaction(reaction, encHit.foe.pos, encHit.foe, dealt, true);
      else this._shatter(encHit.foe);
      if (upgraded || this.pack?.built?.('capacitor')) {
        this._chainCapacitor(encHit.foe, encHit.foe.pos, Math.round(this.boltDamage * 1.15), 22, 20, 0.055);
      }
    } else if (geoHit) {
      this._burst(geoHit.pos, COLORS.sungold, 16);
      this.worldEvents.damageGeode(geoHit.geode, 75, this.pack, (it, q) => this.hud.gain(it, q));
    } else if (dep) {
      if (dep.vault) this.wardens.provoke(dep.vault);
      const take = Math.min(upgraded ? 12 : 8, this.pack.room(dep.item));
      if (take > 0) this._chip(dep, take, true);
      this._burst(endPt, COLORS[dep.item], 12);
    } else if (foe) {
      const el = this.frame?.element || 'solar';
      const brokeAegis = foe.blocked === 'aegis' && this.wardens?.destabilizeAegis?.(foe.warden, 4.5);
      if (brokeAegis) {
        this._burst(endPt, COLORS.beryl, 18);
        this.sound.play('aegisBreak', { at: endPt, ref: 24, gain: 0.95 });
        this.on?.style?.('AEGIS BROKEN', 'CORE EXPOSED · 4.5s', 'amber');
        this.on?.hitstop?.(0.042);
      }
      const crit = Boolean(foe.crit);
      const coreCrit = Boolean(foe.coreCrit);
      const reaction = detectElementalReaction(el, foe.warden);
      const baseCrit = coreCrit ? WARDEN_CORE_CRIT_MULT : WARDEN_CRIT_MULT;
      const tagBonus = crit ? this._taggedCritBonus(foe.warden) : 0;
      const dmg = Math.round(this.boltDamage * mult * (brokeAegis ? 0.85 : 1) * (crit ? baseCrit + (mod?.critBonus ?? 0) + tagBonus : 1));
      this.wardens.damage(foe.warden, dmg, { crit: crit || brokeAegis, dir: this._dir, point: endPt });
      this._aimT = 0;
      this._burst(endPt, COLORS.sungold, 14);
      this.hud?.hitMark?.(crit || brokeAegis);
      this.hud?.damagePop?.(dmg, { crit: crit || brokeAegis, element: el, worldPos: endPt, camera: this.camera });
      if (!brokeAegis) {
        this.on?.style?.(coreCrit ? 'CORE SHATTER!' : crit ? 'LANCE EYE CRIT' : 'PLASMA LANCE', `${dmg} DMG`, crit ? 'amber' : 'cyan');
      }
      this._applyModOnHit(lanceShot, foe.warden, crit, Boolean(foe.warden.dead), endPt);
      if (reaction) this._triggerReaction(reaction, foe.warden.pos, foe.warden, dmg, false);
      else this._shatter(foe.warden);
      if (upgraded || this.pack?.built?.('capacitor')) {
        this._chainCapacitor(foe.warden, foe.warden.pos, Math.round(this.boltDamage * 1.15), 22, 20, 0.055);
      }
    } else if (hit) {
      if (obstacle?.barricade && this.encounters?.damageBarricade) {
        this.encounters.damageBarricade(obstacle.barricade, lanceShot.damage);
        this.hud?.hitMark?.(false);
      }
      this.sound.play('boltHit', { at: endPt, ref: 14, gain: 0.64 });
    }

    this._kick = 1.45;
    this._flashTime = 0.13;
    this.sound.play('plasmaLance', { gain: 0.9, pitch: upgraded ? 1.08 : 0.96 });
    this.on?.haptic?.(0.75, 0.9, 175);
    return true;
  }

  // A volley shares its damage snapshot and a single capacitor discharge.
  // Changing the fitted frame cannot alter projectiles already in flight.
  _shoot() {
    if (this.jammed || this._cool > 1e-6) return !this.jammed && this.heat > 0;
    const frame = this.frame ?? FRAMES[0];
    const eff = this.pack?.codex ? effectiveFrame(this.pack.codex, frame.id) : { ...frame, mod: null, critBonus: 0 };
    let free = 0;
    for (const b of this.bolts) if (b.life <= 0 && ++free >= frame.pellets) break;
    if (free < frame.pellets) return true;
    const cbShot = this._liveContraband();
    this._cool = (eff.gap * (this.phaseRifts?.resonanceActive ? 0.8 : 1)) / (cbShot.fireRateMul ?? 1);
    this._blasterHeat(eff.heat);
    let amped = false;
    if (eff.mod?.id === 'chain_amp') {
      this._ampCounter = ((this._ampCounter || 0) + 1) % (eff.mod.ampEvery ?? 4);
      amped = this._ampCounter === 0;
    } else {
      this._ampCounter = 0;
    }
    const baseShotDmg = Math.round(this.boltDamage * frame.power) * this.overclockMul;
    const damage = amped ? Math.round(baseShotDmg * (eff.mod?.ampMul ?? 1.85)) : baseShotDmg;
    const shot = { frame, eff, mod: eff.mod, damage, amped };
    const eye = this.camera.position, wall = this._reach(90, 1.2);
    const foe = this.wardens.hit(eye, this._dir, Math.min(90, wall));
    // Converge the barrel on the selected contact even at arm's length.
    // Aiming 70 m past a nearby hunter makes a centred core shot miss.
    const raid = this.encounters?.hit(eye, this._dir, foe?.t ?? Math.min(90, wall));
    const patrol = this.patrols?.hit(eye, this._dir, raid?.t ?? foe?.t ?? Math.min(95, wall));
    const far = patrol?.t ?? raid?.t ?? foe?.t ?? Math.min(70, wall);
    const movingTarget = patrol ? patrol.drone : raid ? raid.foe : foe?.warden;
    const muzzles = this.models?.blaster.userData.muzzles;
    if (frame.pellets > 1) {
      this._v.crossVectors(this._dir, UP);
      if (this._v.lengthSq() < 1e-6) this._v.set(1, 0, 0);
      this._v.normalize();
      this._w.crossVectors(this._v, this._dir);
    }
    for (let i = 0; i < frame.pellets; i++) {
      const b = this.bolts.find((o) => o.life <= 0);
      b.shot = shot;
      b.pierced = null;
      b.ricocheted = false;
      b.life = 132 / eff.speed;
      b.distance = b.mark = 0;
      b.pellet = i;
      b.pos.copy(this._tip);
      if (muzzles?.length === 2) {
        b.pos.add(this._at.subVectors(muzzles[i % 2], this.models.blaster.userData.tip)
          .multiplyScalar(this.hand.scale.x).applyQuaternion(this.hand.quaternion));
      }
      b.dir.copy(this._dir).multiplyScalar(far).add(eye);
      if (movingTarget) b.dir.addScaledVector(movingTarget.vel, far / eff.speed);
      b.dir.sub(b.pos).normalize();
      if (b.dir.dot(this._dir) < 0.1) b.dir.copy(this._dir);
      if (i < (muzzles?.length ?? 1)) {
        this.fx?.discharge(b.pos, b.dir, frame.id, frame.pellets === 1 ? eff.kick : frame.id === 'finch' ? 0.85 : 0.56, this._overclockT > 0);
      }
      if (frame.id === 'finch' && i > 0) {
        // A centre pellet plus a deterministic six-point ring. All seven
        // can land inside one shell within about twelve metres.
        const a = i * Math.PI / 3;
        b.dir.addScaledVector(this._v, Math.cos(a) * 0.077).addScaledVector(this._w, Math.sin(a) * 0.077).normalize();
      }
    }
    this._kick = eff.kick;
    this._flashTime = 0.13;
    this.sound.play('blaster', { frame: frame.id, gain: 0.5 + eff.kick * 0.1, pitch: frame.pitch * (0.94 + Math.random() * 0.12) });
    this.on?.haptic?.(0.18 * eff.kick, 0.35 * eff.kick, 55 * eff.kick);
    this.on?.disturb?.(this.camera.position, 34, 0.85);
    return true;
  }

  _strike(shot, warden, crit, dir, { coreCrit = false } = {}) {
    const el = shot.frame.element || 'solar';
    const flowBonus = boltFlow(this.controls, crit);
    const baseCrit = coreCrit ? WARDEN_CORE_CRIT_MULT : WARDEN_CRIT_MULT;
    const airborne = Boolean(this.controls && (!this.controls.grounded || this.controls.skyRail));
    const cyberCrit = (this.cyberMods?.critBonus ?? 0) + (this.relicMods?.critBonus ?? 0) + (airborne ? (this.opMutators?.airCritBonus ?? 0) : 0);
    const deadeyeBonus = this._foundryCritBonus(shot, warden, crit);
    const cb = this._liveContraband(warden);
    const critMult = (baseCrit + (shot.eff?.critBonus ?? 0) + cyberCrit + deadeyeBonus + (crit ? this._taggedCritBonus(warden) + (this.actionSkills?.critBonus ?? 0) : 0)) * (crit ? (cb.critDmgMul ?? 1) : 1);
    if (this._ventBuffShots > 0) this._ventBuffShots = Math.max(0, this._ventBuffShots - 1);
    const reaction = detectElementalReaction(el, warden);
    const wasChilled = (warden.cryoT || 0) > 0;
    let extraMul = this._solarisMeltMul(shot, warden) * this._foundryThermalMul(shot)
      * (this.relicMods?.weaponDmgMul ?? 1)
      * (airborne ? (this.relicMods?.airDmgMul ?? 1) : 1)
      * (this.opMutators?.outgoingMul ?? 1)
      * (cb.weaponDmgMul ?? 1)
      * (this.masteryMods?.dmgMul ?? 1)
      * (this.crucibleMods?.dmgMul ?? 1)
      * (this.combatFlow?.mods?.dmgMul ?? 1)
      * (this.phaseShift?.combatModifiers?.().dmgMul ?? 1)
      * (this._overkillReady ? 1.3 : 1);
    if (this._overkillReady) this._overkillReady = false;
    if ((cb.hitShieldSiphon ?? 0) > 0) this.shield = Math.min(this.shieldMax, this.shield + cb.hitShieldSiphon);
    if (el === 'arc' && (warden.charge ?? 0) > 0.25) extraMul *= 1.25;
    let cryoShatter = false;
    const glacierShatter = shot.frame.id === 'glacier' && wasChilled && !reaction;
    if ((crit || glacierShatter) && wasChilled && !reaction) {
      extraMul *= 1.5;
      warden.cryoT = 0;
      cryoShatter = true;
    }
    const vulnMul = (warden.breachVulnT || 0) > 0 ? 1.35 : 1;
    const wasAliveW = !warden.dead;
    const dmg = Math.round(shot.damage * (crit ? critMult : 1) * flowBonus * extraMul * vulnMul);
    this.wardens.damage(warden, dmg, { crit, dir, point: this._at });
    this._aimT = 0;
    this.impact(this._at, dir, shot.frame.id, null, crit ? 'critical' : 'armor', shot.frame.pellets > 1 ? 0.6 : 1);
    this._burst(this._at, coreCrit ? COLORS.beryl : crit ? COLORS.sungold : COLORS.core, coreCrit ? 14 : crit ? 10 : 6);
    this.hud.damagePop?.(dmg, { crit, element: el, worldPos: this._at, camera: this.camera, target: warden });
    this.on?.combatCharge?.(Math.round((crit ? 10 : 4) * (this.relicMods?.skillChargeMul ?? 1)));
    this._applyFoundryOnHit(shot, crit);
    this._applyRelicCombatPassives({ crit, killed: wasAliveW && Boolean(warden.dead), pos: warden.pos });
    if (!shot.hit || (crit && !shot.crit)) {
      shot.hit = true;
      if (crit) {
        this._critStreak = Math.min(5, (this._critStreak || 0) + 1);
        this._critStreakT = 2.8;
        this.on?.crit?.();
      }
      const critPitch = (coreCrit ? 1.18 : 1.0) + (crit ? Math.min(4, (this._critStreak || 1) - 1) * 0.055 : 0);
      const killedW = wasAliveW && Boolean(warden.dead);
      this.sound.play(crit ? 'boltCrit' : 'boltHit', { gain: crit ? 0.9 : 0.8, pitch: crit ? critPitch : 1.3 });
      if (killedW) this.sound.play('killConfirm', { gain: 0.72 });
      this.on?.haptic?.(crit ? 0.55 : 0.2, crit ? 0.75 : 0.35, crit ? 120 : 65);
      this.hud.hitMark(crit, killedW);
    }

    // Elemental affinities
    if (cryoShatter) {
      this._burst(warden.pos, COLORS.beryl, 14);
      this.on?.style?.('CRYO SHATTER', '+50% CRIT DMG', 'cyan');
    }
    if ((shot.frame.id === 'kestrel' || shot.frame.id === 'glacier') && !cryoShatter && reaction !== 'thermal' && reaction !== 'fracture') {
      warden.cryoT = shot.frame.id === 'glacier' ? 4.5 : 4.0;
    } else if (shot.frame.id === 'eclipse') {
      if (reaction !== 'singularity' && reaction !== 'fracture') warden.voidT = Math.max(warden.voidT || 0, 3.5);
    } else if (el === 'arc' && reaction !== 'plasmaArc' && reaction !== 'superconduct' && reaction !== 'overload') {
      warden.arcT = Math.max(warden.arcT || 0, 3.5);
    } else if (shot.frame.id === 'helion') {
      if (reaction !== 'thermal' && reaction !== 'plasmaArc') {
        warden.burnT = 3.5;
        warden.burnTick = 0;
      }
      const splashR = (shot.frame.splash || 6.5) * (this.heat >= 0.5 ? 1.2 : 1);
      if (this.wardens?.members) {
        for (const other of this.wardens.members) {
          if (other === warden || other.dead) continue;
          if (other.pos.distanceTo(warden.pos) <= splashR) {
            const sDmg = Math.round(shot.damage * 0.55);
            other.burnT = 3.5;
            other.burnTick = 0;
            this.wardens.damage(other, sDmg, { crit: false });
            this.hud.damagePop?.(sDmg, { element: 'solar', worldPos: other.pos, camera: this.camera });
          }
        }
      }
      if (this.encounters?.shatterNear) {
        this.encounters.shatterNear(warden.pos, splashR, Math.round(shot.damage * 0.55), { element: 'solar', wardens: null });
      }
      this._burst(warden.pos, COLORS.sungold, 14);
    } else if (shot.frame.id === 'vortex') {
      warden.primed = 6.0;
      if (reaction !== 'singularity') warden.voidT = 4.0;
      const pullR = shot.frame.pull || 8.0;
      if (this.wardens?.members) {
        for (const other of this.wardens.members) {
          if (other === warden || other.dead) continue;
          const d = other.pos.distanceTo(warden.pos);
          if (d <= pullR && d > 1.0) {
            const pull = this._v.subVectors(warden.pos, other.pos).setY(0).normalize();
            other.pos.addScaledVector(pull, Math.min(d - 1.0, 4.5));
            other.primed = 6.0;
          }
        }
      }
      if (this.encounters?.foes && !this.encounters._sheltered) {
        for (const other of this.encounters.foes) {
          if (other.dead || other.pos.distanceTo(warden.pos) > pullR) continue;
          this.encounters.pullFoe(other, warden.pos, 4.5, 1.0);
          other.primed = 6.0;
        }
      }
      this._burst(warden.pos, COLORS.quartz, 12);
    } else if (el === 'solar' && crit && shot.frame.id !== 'afterglow' && reaction !== 'thermal') {
      warden.burnT = Math.max(warden.burnT || 0, 3.0);
    }

    this._applyModOnHit(shot, warden, crit, Boolean(warden.dead), warden.pos);
    if (shot.frame.id === 'tempest') this._tempestChain(shot, warden, warden.pos, dmg);
    if (glacierShatter) this._glacierNova(shot, warden, warden.pos, dmg);
    if (shot.frame.id === 'eclipse' && crit) this._eclipseCritPulse(shot, warden, warden.pos);
    if (crit && this.wingman?.echoActive) {
      this.wingman.echoStrike(warden, {
        sourceElement: el, damage: dmg, isWarden: true,
        wardens: this.wardens, encounters: this.encounters, gear: this, fx: this.fx, sound: this.sound,
      });
    }

    if (reaction) {
      this._triggerReaction(reaction, warden.pos, warden, dmg, false);
    } else if (shot.frame.id === 'afterglow') {
      if (!this._shatter(warden) && !warden.dead) {
        warden.primed = 6;
        this._burst(warden.pos, COLORS.beryl, 12);
        this.on?.style?.('AFTERGLOW', 'PRIMED · HIT AGAIN TO SHATTER', 'amber');
      }
    } else if (crit && !this._shatter(warden) && !shot.crit && !cryoShatter) {
      this.on?.style?.(coreCrit ? 'CORE CRIT!' : 'EYE CRIT!', `×${critMult.toFixed(2).replace(/\.00$/, '')} DMG`, 'amber');
    }

    if (!crit || shot.crit) return;
    shot.crit = true;
    if (shot.frame.id === 'shrike') this.heat = Math.max(0, this.heat - 0.042);
    if (!this.pack?.built('capacitor')) return;
    this._chainCapacitor(warden, warden.pos, Math.round(this.boltDamage * 0.75), 18, 18, 0.045);
  }

  // Unified Frontier Raider hit handler with full frame perk, Mod Chip and reaction parity.
  _strikeRaider(shot, foe, crit, dir, hitPos) {
    const el = shot.frame.element || 'solar';
    const wasChilled = (foe.cryoT || 0) > 0;
    const reaction = detectElementalReaction(el, foe);
    const glacierShatter = shot.frame.id === 'glacier' && wasChilled && !reaction;
    const airborne = Boolean(this.controls && (!this.controls.grounded || this.controls.skyRail));
    const cyberCrit = (this.cyberMods?.critBonus ?? 0) + (this.relicMods?.critBonus ?? 0) + (airborne ? (this.opMutators?.airCritBonus ?? 0) : 0);
    const deadeyeBonus = this._foundryCritBonus(shot, foe, crit);
    const cb = this._liveContraband(foe);
    const critScale = crit ? (1 + (shot.eff?.critBonus ?? 0) + cyberCrit + deadeyeBonus + this._taggedCritBonus(foe)) * (cb.critDmgMul ?? 1) : 1;
    if (this._ventBuffShots > 0) this._ventBuffShots = Math.max(0, this._ventBuffShots - 1);
    const vulnMul = (foe.breachVulnT || 0) > 0 ? 1.35 : 1;
    const meltMul = this._solarisMeltMul(shot, foe) * this._foundryThermalMul(shot)
      * (this.relicMods?.weaponDmgMul ?? 1)
      * (airborne ? (this.relicMods?.airDmgMul ?? 1) : 1)
      * (this.opMutators?.outgoingMul ?? 1)
      * (cb.weaponDmgMul ?? 1)
      * (this.masteryMods?.dmgMul ?? 1)
      * (this.crucibleMods?.dmgMul ?? 1)
      * (this.combatFlow?.mods?.dmgMul ?? 1)
      * (this.phaseShift?.combatModifiers?.().dmgMul ?? 1)
      * (this._overkillReady ? 1.3 : 1);
    if (this._overkillReady) this._overkillReady = false;
    if ((cb.hitShieldSiphon ?? 0) > 0) this.shield = Math.min(this.shieldMax, this.shield + cb.hitShieldSiphon);
    const wasAliveR = !foe.dead;
    const damage = shot.damage * boltFlow(this.controls, crit) * critScale * vulnMul * meltMul * (glacierShatter ? 1.5 : 1);
    if (glacierShatter) foe.cryoT = 0;
    const applyEl = (reaction === 'thermal' || reaction === 'singularity' || reaction === 'fracture' || reaction === 'plasmaArc') ? null : el;
    const dealt = this.encounters.damage(foe, damage, { crit, element: applyEl, dir });
    if (el === 'arc' && !reaction) foe.arcT = Math.max(foe.arcT || 0, 3.5);
    this.impact(hitPos, dir, shot.frame.id, null, crit ? 'critical' : 'armor', shot.frame.pellets > 1 ? 0.6 : 1);
    this.hud?.damagePop?.(dealt, { crit, element: el, worldPos: hitPos, camera: this.camera, target: foe });
    this._applyFoundryOnHit(shot, crit);
    this._applyRelicCombatPassives({ crit, killed: wasAliveR && Boolean(foe.dead), pos: foe.pos });
    if (!shot.hit || (crit && !shot.crit)) {
      shot.hit = true;
      if (crit) {
        this._critStreak = Math.min(5, (this._critStreak || 0) + 1);
        this._critStreakT = 2.8;
        this.on?.crit?.();
      }
      const critPitch = 1.0 + (crit ? Math.min(4, (this._critStreak || 1) - 1) * 0.055 : 0);
      const killedR = wasAliveR && Boolean(foe.dead);
      this.sound.play(crit ? 'boltCrit' : 'boltHit', { gain: crit ? 0.9 : 0.8, pitch: crit ? critPitch : 1.3 });
      if (killedR) {
        const ladder = [1.0, 1.12, 1.25, 1.33, 1.5, 1.66];
        const ks = Math.min(ladder.length - 1, Math.max(0, (this.combatFlow?.killStreak || 1) - 1));
        this.sound.play('killConfirm', { gain: 0.72, pitch: ladder[ks] });
      }
      this.on?.haptic?.(crit ? 0.55 : 0.2, crit ? 0.75 : 0.35, crit ? 120 : 65);
      this.hud?.hitMark?.(crit, killedR);
    }

    if (shot.frame.id === 'helion') {
      this.encounters.shatterNear(hitPos, shot.frame.splash || 6.5, Math.round(shot.damage * 0.55), { element: 'solar', wardens: this.wardens });
      this._burst(hitPos, COLORS.sungold, 12);
    } else if (shot.frame.id === 'vortex') {
      foe.primed = 6.0;
      if (reaction !== 'singularity') foe.voidT = 4.0;
      const pullR = shot.frame.pull || 8.0;
      if (this.encounters?.foes && !this.encounters._sheltered) {
        for (const other of this.encounters.foes) {
          if (other === foe || other.dead || other.pos.distanceTo(foe.pos) > pullR) continue;
          this.encounters.pullFoe(other, foe.pos, 4.5, 1.0);
          other.primed = 6.0;
        }
      }
      if (this.wardens?.members) {
        for (const w of this.wardens.members) {
          if (w.dead) continue;
          const d = w.pos.distanceTo(foe.pos);
          if (d <= pullR && d > 1.0) {
            const pull = this._v.subVectors(foe.pos, w.pos).setY(0).normalize();
            w.pos.addScaledVector(pull, Math.min(d - 1.0, 4.5));
            w.primed = 6.0;
          }
        }
      }
      this._burst(foe.pos, COLORS.quartz, 12);
    }

    this._applyModOnHit(shot, foe, crit, Boolean(foe.dead), foe.pos);
    if (shot.frame.id === 'tempest') this._tempestChain(shot, foe, foe.pos, dealt);
    if (glacierShatter) this._glacierNova(shot, foe, foe.pos, dealt);
    if (shot.frame.id === 'eclipse' && crit) this._eclipseCritPulse(shot, foe, foe.pos);
    if (crit && this.wingman?.echoActive) {
      this.wingman.echoStrike(foe, {
        sourceElement: el, damage: dealt, isWarden: false,
        wardens: this.wardens, encounters: this.encounters, gear: this, fx: this.fx, sound: this.sound,
      });
    }

    if (reaction) {
      this._triggerReaction(reaction, foe.pos, foe, dealt, true);
    } else if (shot.frame.id === 'afterglow') {
      if (!this._shatter(foe) && !foe.dead) {
        foe.primed = 6;
        this._burst(foe.pos, COLORS.beryl, 12);
        this.on?.style?.('AFTERGLOW', 'PRIMED · HIT AGAIN TO SHATTER', 'amber');
      }
    } else if (crit) {
      this._shatter(foe);
    }

    if (!crit || shot.crit) return;
    shot.crit = true;
    if (shot.frame.id === 'shrike') this.heat = Math.max(0, this.heat - 0.042);
    if (!this.pack?.built?.('capacitor')) return;
    this._chainCapacitor(foe, foe.pos, Math.round(this.boltDamage * 0.75), 18, 18, 0.045);
  }

  // True if the projectile survives this sweep. A rail slug can pass
  // through one Warden or Raider, and Ricochet Prism deflects off cover/armor.
  _sweepBolt(b, shot, step) {
    const groundHit = this._raySurface(b.pos, b.dir, step, 0.4);
    const cover = this.cover(b.pos, b.dir, Math.min(step, groundHit));
    const travel = cover?.t ?? Math.min(step, groundHit);
    const isRail = shot.frame.id === 'ibis';
    const foe = this.wardens.hit(b.pos, b.dir, travel, 0, b.pierced, { pierce: isRail });
    const dep = this.deposits.hit(b.pos, b.dir, foe ? foe.t : travel, this._at);
    const nearest = dep ? b.pos.distanceTo(this._at) : foe ? foe.t : travel;
    const geoHit = this.worldEvents?.hitGeodeRay?.(b.pos, b.dir, nearest);
    const encLimit = geoHit ? geoHit.t : nearest;
    const encHit = this.encounters?.hit?.(b.pos, b.dir, encLimit, 0, b.pierced) || null;
    const patrolLimit = encHit ? encHit.t : encLimit;
    const patrolHit = this.patrols?.hit?.(b.pos, b.dir, patrolLimit, 0) || null;
    const opLimit = patrolHit ? patrolHit.t : patrolLimit;
    const opHit = this.operationArena?.hit?.(b.pos, b.dir, opLimit) || null;
    const vaultLimit = opHit ? opHit.t : opLimit;
    const vaultHit = this.choirVaults?.hitPylonRay?.(b.pos, b.dir, vaultLimit) || null;
    const jamLimit = vaultHit ? vaultHit.t : vaultLimit;
    const jamHit = this.dispatchProps?.hit?.(b.pos, b.dir, jamLimit) || null;
    const colLimit = jamHit ? jamHit.dist : jamLimit;
    const colHit = this.colossus?.alive ? this.colossus.rayHit(b.pos, b.dir, colLimit) : null;
    const convLimit = colHit ? colHit.dist : colLimit;
    const convHit = this.convoy?.alive ? this.convoy.rayHit(b.pos, b.dir, convLimit) : null;
    if (convHit || colHit || jamHit || vaultHit || opHit || patrolHit || encHit || geoHit || dep || foe || cover || groundHit <= step) {
      this.fx?.residue(b.pos, b.dir, convHit?.dist ?? colHit?.dist ?? jamHit?.dist ?? vaultHit?.t ?? opHit?.t ?? patrolHit?.t ?? encHit?.t ?? geoHit?.t ?? nearest, shot.frame);
    }
    if (convHit) {
      b.pos.addScaledVector(b.dir, convHit.dist);
      const el = shot.frame.element || 'solar';
      const pMul = this.phaseShift?.combatModifiers?.().dmgMul ?? 1;
      const res = this.convoy.damage(convHit, Math.round(shot.damage * pMul), { element: el });
      this.impact(b.pos, b.dir, shot.frame.id, null, convHit.crit ? 'critical' : 'armor', 1.05);
      this._burst(b.pos, convHit.crit ? COLORS.sungold : COLORS.beryl, convHit.crit ? 12 : 6);
      this.hud?.damagePop?.(res.dealt, { crit: Boolean(convHit.crit), element: el, worldPos: b.pos, camera: this.camera });
      if (!shot.hit) {
        shot.hit = true;
        this.sound.play(res.broke ? 'convoyLock' : (convHit.crit ? 'boltCrit' : 'boltHit'), { gain: 0.9 });
        this.hud?.hitMark?.(Boolean(convHit.crit), Boolean(res.broke));
      }
    } else if (colHit) {
      b.pos.addScaledVector(b.dir, colHit.dist);
      const cb = this._liveContraband(this.colossus);
      const raw = Math.round(shot.damage * (cb.weaponDmgMul ?? 1) * (colHit.crit ? (cb.critDmgMul ?? 1) : 1));
      const el = shot.frame.element || 'solar';
      const res = this.colossus.damage(raw, { part: colHit.part, ventIdx: colHit.ventIdx ?? -1, element: el });
      this.impact(b.pos, b.dir, shot.frame.id, null, colHit.crit ? 'critical' : 'armor', 1.15);
      this._burst(b.pos, colHit.part === 'core' ? COLORS.beryl : colHit.crit ? COLORS.sungold : COLORS.core, colHit.crit ? 14 : 7);
      this.hud?.damagePop?.(res.dmg, { crit: Boolean(res.crit), element: el, worldPos: b.pos, camera: this.camera });
      if (!shot.hit) {
        shot.hit = true;
        this.sound.play(res.crit ? 'boltCrit' : 'boltHit', { gain: 0.9, pitch: colHit.part === 'core' ? 1.18 : 1.05 });
        if (res.killed) this.sound.play('killConfirm', { gain: 0.85 });
        if (res.ventBroken || res.knelt || res.killed) this.on?.impactPulse?.(0.8);
        this.hud?.hitMark?.(Boolean(res.crit), Boolean(res.killed));
      }
    } else if (jamHit?.target) {
      b.pos.addScaledVector(b.dir, jamHit.dist);
      const dmg = Math.round(shot.damage * (jamHit.crit ? 1.5 : 1));
      const res = this.dispatchProps.damageJammer(jamHit.target, dmg);
      this.impact(b.pos, b.dir, shot.frame.id, null, jamHit.crit ? 'critical' : 'armor', 0.9);
      this.hud?.damagePop?.(dmg, { crit: Boolean(jamHit.crit), element: shot.frame.element || 'solar', worldPos: b.pos, camera: this.camera });
      if (!shot.hit) {
        shot.hit = true;
        this.sound.play(res?.destroyed ? 'dispatchJammer' : (jamHit.crit ? 'boltCrit' : 'boltHit'), { gain: 0.88 });
        this.hud?.hitMark?.(Boolean(jamHit.crit || res?.destroyed));
      }
    } else if (vaultHit) {
      b.pos.addScaledVector(b.dir, vaultHit.t);
      const el = shot.frame.element || 'solar';
      const res = this.choirVaults.damagePylon(vaultHit.vault, vaultHit.pylon, shot.damage, { element: el });
      this.impact(b.pos, b.dir, shot.frame.id, null, res?.polarityMatch ? 'critical' : 'crystal', 0.95);
      this.hud?.damagePop?.(res?.dealt || shot.damage, { crit: Boolean(res?.polarityMatch), element: el, worldPos: b.pos, camera: this.camera });
      if (!shot.hit) {
        shot.hit = true;
        this.sound.play(res?.polarityMatch ? 'boltCrit' : 'boltHit', { gain: 0.85, pitch: res?.polarityMatch ? 1.12 : 1.25 });
        this.hud?.hitMark?.(Boolean(res?.polarityMatch || res?.cracked));
      }
    } else if (opHit?.target) {
      b.pos.addScaledVector(b.dir, opHit.t);
      this._aimT = 0;
      const crit = Boolean(opHit.crit);
      const dealt = this.operationArena.damage(opHit.target, shot.damage, { crit });
      this.impact(b.pos, b.dir, shot.frame.id, null, crit ? 'critical' : 'armor', 0.9);
      this.hud?.damagePop?.(dealt, { crit, element: shot.frame.element || 'solar', worldPos: b.pos, camera: this.camera });
      if (!shot.hit) {
        shot.hit = true;
        this.sound.play(crit ? 'boltCrit' : 'boltHit', { gain: crit ? 0.9 : 0.78, pitch: crit ? 1.08 : 1.25 });
        this.hud?.hitMark?.(crit);
        if (crit) this.on?.crit?.();
      }
    } else if (patrolHit?.drone) {
      b.pos.addScaledVector(b.dir, patrolHit.t);
      this._aimT = 0;
      const el = shot.frame.element || 'solar';
      const crit = Boolean(patrolHit.crit);
      const dealt = this.patrols.damage(patrolHit.drone, shot.damage, { crit, element: el });
      this.impact(b.pos, b.dir, shot.frame.id, null, crit ? 'critical' : 'armor', shot.frame.pellets > 1 ? 0.6 : 1);
      this._burst(b.pos, crit ? COLORS.sungold : COLORS.core, crit ? 11 : 6);
      this.hud?.damagePop?.(dealt, { crit, element: el, worldPos: b.pos, camera: this.camera, target: patrolHit.drone });
      if (!shot.hit || (crit && !shot.crit)) {
        shot.hit = true;
        if (crit) shot.crit = true;
        this.sound.play(crit ? 'boltCrit' : 'boltHit', { gain: crit ? 0.9 : 0.78, pitch: crit ? 1.15 : 1.25 });
        this.on?.haptic?.(crit ? 0.45 : 0.2, crit ? 0.65 : 0.3, crit ? 105 : 60);
        this.hud?.hitMark?.(crit);
      }
    } else if (encHit?.barrel) {
      this.encounters.detonateBarrel(encHit.barrel, { wardens: this.wardens });
      this.hud?.hitMark?.(true);
    } else if (encHit?.foe) {
      b.pos.addScaledVector(b.dir, encHit.t);
      this._aimT = 0;
      this._strikeRaider(shot, encHit.foe, Boolean(encHit.crit), b.dir, b.pos);
      if (shot.frame.id === 'ibis' && !b.pierced) {
        b.pierced = encHit.foe;
        return this._sweepBolt(b, shot, step - encHit.t);
      }
      if (this._tryRicochet(b, shot, b.pos, encHit.foe)) return true;
    } else if (geoHit) {
      this.impact(geoHit.pos, b.dir, shot.frame.id, null, 'ore');
      this._burst(geoHit.pos, COLORS.sungold, 8);
      if (!shot.impact) this.sound.play('boltHit', { at: geoHit.pos, ref: 16, gain: 0.7 });
      this.worldEvents.damageGeode(geoHit.geode, shot.damage, this.pack, (it, q) => this.hud.gain(it, q));
    } else if (dep) {
      if (dep.vault) this.wardens.provoke(dep.vault);
      this.impact(this._at, b.dir, shot.frame.id, null, 'ore', shot.frame.pellets > 1 ? 0.55 : 1);
      if (!shot.chipped && this.pack.room(dep.item) >= 2) {
        this._chip(dep, 2);
        shot.chipped = true;
      }
    } else if (foe) {
      b.pos.addScaledVector(b.dir, foe.t);
      this._at.copy(b.pos);
      if (foe.blocked === 'aegis') {
        this.impact(this._at, b.dir, shot.frame.id, null, 'armor', 0.85);
        this._burst(this._at, COLORS.beryl, 10);
        if (!shot.impact) {
          this.sound.play('aegisDeflect', { at: this._at, ref: 20, gain: 0.85 });
          this.on?.haptic?.(0.18, 0.35, 65);
          this.on?.style?.('AEGIS DEFLECT', 'USE LANCE · IBIS · OR GRAPPLE', 'cyan');
        }
        if (this._tryRicochet(b, shot, b.pos, foe.warden)) return true;
        shot.impact = true;
        return false;
      }
      if (isRail && foe.warden.boss && (foe.warden.aegisDown ?? 0) <= 0 && this.wardens?.destabilizeAegis?.(foe.warden, 4.5)) {
        this.sound.play('aegisBreak', { at: this._at, ref: 24, gain: 0.92 });
        this.on?.style?.('RAIL PIERCE', 'AEGIS BROKEN · CORE EXPOSED', 'amber');
        this.on?.hitstop?.(0.04);
      }
      this._strike(shot, foe.warden, Boolean(foe.crit), b.dir, { coreCrit: Boolean(foe.coreCrit) });
      if (isRail && !b.pierced) {
        b.pierced = foe.warden;
        return this._sweepBolt(b, shot, step - foe.t);
      }
      if (this._tryRicochet(b, shot, b.pos, foe.warden)) return true;
    } else if (cover || groundHit <= step) {
      b.pos.addScaledVector(b.dir, travel);
      if (cover?.obstacle?.barricade && this.encounters?.damageBarricade) {
        this.encounters.damageBarricade(cover.obstacle.barricade, shot.damage);
        this.hud?.hitMark?.(false);
      }
      this.impact(b.pos, b.dir, shot.frame.id, cover?.obstacle, 'ground', shot.frame.pellets > 1 ? 0.55 : 1);
      if (this._tryRicochet(b, shot, b.pos, null)) return true;
      if (!shot.impact) this.sound.play('boltHit', { at: b.pos, ref: 12, gain: 0.5 });
    } else {
      b.pos.addScaledVector(b.dir, step);
      return true;
    }
    shot.impact = true;
    return false;
  }

  _stepBolts(dt) {
    for (const b of this.bolts) {
      if (b.life <= 0) continue;
      const shot = b.shot ?? { frame: FRAMES[0], damage: this.boltDamage };
      const frame = shot.frame, speed = shot.eff?.speed ?? frame.speed;
      const step = speed * Math.min(dt, b.life);
      if (!this._sweepBolt(b, shot, step) || b.life <= dt) {
        b.life = 0;
        b.shot = null;
        continue;
      }
      b.life -= dt;
      b.distance = (b.distance ?? 0) + step;
      this.fx?.tracer(b, frame);
    }
  }

  // --- grappling hook (terrain traversal + Grapple-Combat Warden & Raider yank / Goliath & Overlord reel)
  _throwHook() {
    const h = this.hook;
    if (h.state !== 'idle') return;
    const tp = this.controls?.thirdPerson ? (this.controls._tpDist || 0) : 0;
    const range = this.hookRange + tp;
    const eye = this.camera.position;
    h.warden = null;
    h.raider = null;
    // Check living Wardens and Frontier Raiders first so Grapple-Combat feels crisp!
    const cover = this.cover(eye, this._dir, range);
    const limit = cover?.t ?? range;
    const foe = this.wardens?.hit?.(eye, this._dir, limit, 0.14);
    const raidHit = this.encounters?.hit?.(eye, this._dir, foe ? foe.t : limit, 0.14);
    const raider = raidHit?.foe && !raidHit.foe.dead ? raidHit : null;
    if (raider) {
      h.raider = raider.foe;
      h.miss = false;
      h.to.copy(raider.foe.pos);
      h.to.y += (raider.foe.spec?.height ?? 1.5) * 0.55;
      h.dir.copy(this._dir);
      h.state = 'out';
      h.out = 0;
      this._kick = 1;
      this.sound.play('hookFire', { gain: 0.85, pitch: 1.12 });
      return;
    }
    if (foe && !foe.warden.dead) {
      h.warden = foe.warden;
      h.miss = false;
      h.to.copy(foe.warden.pos);
      h.dir.copy(this._dir);
      h.state = 'out';
      h.out = 0;
      this._kick = 1;
      this.sound.play('hookFire', { gain: 0.85, pitch: 1.12 });
      return;
    }
    // Grapple onto the Roaming Siege Colossus Dorsal Core or Carapace for aerial weakpoint strikes!
    const colHook = this.colossus?.alive ? this.colossus.rayHit(eye, this._dir, limit) : null;
    if (colHook) {
      h.miss = false;
      h.to.copy(this.colossus.corePos);
      h.dir.copy(this._dir);
      h.state = 'out';
      h.out = 0;
      this._kick = 1;
      this.sound.play('hookFire', { gain: 0.88, pitch: 1.04 });
      return;
    }
    this._ray.set(eye, this._dir);
    this._ray.near = 0.8 + tp;
    this._ray.far = range;
    // One real raycast per throw, against what is drawn, so anything solid holds.
    const hit = this._ray.intersectObjects(this.solids, true).find((i) => i.object.isMesh && !i.object.material.transparent);
    const nearer = cover && cover.t < (hit?.distance ?? Infinity);
    h.miss = nearer ? Boolean(cover.obstacle.wildlife) : !hit;
    if (nearer) h.to.copy(eye).addScaledVector(this._dir, cover.t);
    else if (hit) h.to.copy(hit.point);
    else h.to.copy(this._dir).multiplyScalar(range).add(eye);
    h.dir.copy(this._dir);
    h.state = 'out';
    h.out = 0;
    this._kick = 1;
    this.sound.play('hookFire', { gain: 0.8 });
  }

  _stepHook(dt, held) {
    const h = this.hook, { controls } = this;
    this.rope.visible = false;
    if (h.state === 'idle') return;
    if (h.state === 'out') {
      const far = this._tip.distanceTo(h.to);
      h.out += HOOK_SPEED * dt;
      if (h.out >= far) {
        if (h.miss || (!held && !h.warden && !h.raider)) { h.state = 'back'; h.out = far; if (h.miss) this.flash(`Nothing to hook within ${this.hookRange} m`); } else this._latch();
      }
      h.at.copy(h.to).sub(this._tip).setLength(Math.min(h.out, far)).add(this._tip);
    } else if (h.state === 'back') {
      h.out -= HOOK_SPEED * 1.4 * dt;
      if (h.out <= 0.5) { h.state = 'idle'; return; }
      h.at.copy(h.to).sub(this._tip).setLength(h.out).add(this._tip);
    } else {
      h.at.copy(h.to);
      if (controls.tether && !held) {
        controls.tether = null;
        const fling = this.skillMods?.grappleFlingMul ?? 1;
        controls.vel.multiplyScalar(fling);
        controls.vy += 2.5 * fling;
        controls.addParkourFlow?.('GRAPPLE FLING');
        h.state = 'back';
        h.out = this._tip.distanceTo(h.to);
      }
      else if (!controls.tether) {
        h.state = 'back'; h.out = this._tip.distanceTo(h.to);
        const p = controls.pos;
        if (this.surfaceAt(p.x, p.z) > this.ground(p.x, p.z) + 6 && p.y > this.ground(p.x, p.z) + 5) this.on.milestone('skyhook');
      }
    }
    this.claw.position.copy(h.at);
    this.claw.quaternion.setFromUnitVectors(this._v.set(0, 0, -1), h.dir);
    this.claw.scale.setScalar(1 + clamp(this._tip.distanceTo(h.at) / 6, 0, 3.5)); // stays readable at range
    this._strand(this.rope, this._tip, h.at, 0.006 + this._tip.distanceTo(h.at) * 0.0004);
  }

  _latch() {
    const h = this.hook;
    // Grapple-Combat latch onto a Frontier Raider (reel Goliath, yank Jackal/Stalker!)
    if (h.raider && !h.raider.dead) {
      const f = h.raider;
      h.raider = null;
      if (f.type === 'goliath') {
        this.controls.tether = { x: f.pos.x, y: f.pos.y + 2.0, z: f.pos.z, climbTo: f.pos.y + 4.2 };
        h.state = 'reel';
        f.primed = 6.0;
        this._burst(f.pos, COLORS.beryl, 12);
        this.sound.play('hookLatch', { gain: 0.95, pitch: 1.15 });
        this.on?.style?.('GOLIATH REEL', 'AERIAL SLAM + PRIMED', 'amber');
        return;
      }
      this.encounters?.pullFoe?.(f, this.controls.pos, 11, 3.6);
      f.stagger = Math.max(f.stagger || 0, 0.85);
      f.primed = 6.0;
      const dmg = this.encounters?.damage?.(f, 18, { crit: false }) ?? 18;
      this.hud?.hitMark?.(false);
      this.hud?.damagePop?.(dmg, { crit: false, worldPos: f.pos, camera: this.camera });
      this._burst(f.pos, COLORS.beryl, 12);
      this.sound.play('hookLatch', { gain: 0.95, pitch: 1.25 });
      this.on?.haptic?.(0.5, 0.7, 130);
      this.on?.style?.('GRAPPLE YANK', 'RAIDER PRIMED · SHATTER READY', 'cyan');
      h.state = 'back';
      h.out = this._tip.distanceTo(f.pos);
      return;
    }
    // Grapple-Combat latch onto a Warden or the Warden Overlord
    if (h.warden && !h.warden.dead) {
      const w = h.warden;
      h.warden = null;
      if (w.boss) {
        // Reel the player up toward the Overlord for an aerial Kinetic Slam / Plasma Lance!
        this.controls.tether = { x: w.pos.x, y: w.pos.y + 1.5, z: w.pos.z, climbTo: w.pos.y + 4.0 };
        h.state = 'reel';
        w.primed = 6.0;
        const broke = this.wardens?.destabilizeAegis?.(w, 4.5);
        this._burst(w.pos, COLORS.beryl, 14);
        this.sound.play(broke ? 'aegisBreak' : 'hookLatch', { gain: 0.95, pitch: 1.15 });
        this.on?.style?.('OVERLORD REEL', broke ? 'AEGIS BROKEN · CORE EXPOSED' : 'AERIAL SLAM + PRIMED', 'amber');
        return;
      }
      // Normal Warden: yank it toward the player, deal 18 impact dmg, and Resonant-Prime it!
      const pullDir = this._v.subVectors(this.controls.pos, w.pos).setY(0);
      const dist = pullDir.length();
      if (dist > 4.5) {
        pullDir.normalize();
        const pull = Math.min(dist - 4.2, 11);
        w.pos.x += pullDir.x * pull;
        w.pos.z += pullDir.z * pull;
        w.vel.addScaledVector(pullDir, 12);
      }
      w.primed = 6.0;
      this.wardens.damage(w, 18, { crit: false });
      this.hud?.hitMark?.(false);
      this.hud?.damagePop?.(18, { crit: false });
      this._burst(w.pos, COLORS.beryl, 12);
      this.sound.play('hookLatch', { gain: 0.95, pitch: 1.25 });
      this.on?.haptic?.(0.5, 0.7, 130);
      this.on?.style?.('GRAPPLE YANK', 'WARDEN PRIMED · SHATTER READY', 'cyan');
      h.state = 'back';
      h.out = this._tip.distanceTo(w.pos);
      return;
    }
    const { x, y, z } = h.to, flat = Math.hypot(h.dir.x, h.dir.z) || 1;
    // Aim a step inside the rock, so the reel ends on the summit and not on its rim.
    const inX = x + (h.dir.x / flat) * 1.6, inZ = z + (h.dir.z / flat) * 1.6;
    const top = Math.max(this.outside.mesaTop(x, z) ?? -Infinity, this.outside.mesaTop(inX, inZ) ?? -Infinity);
    const rock = top > this.ground(x, z) + 2 && top > y - 1;
    this.controls.tether = rock ? { x: inX, y, z: inZ, climbTo: Math.min(top + 1.4, y + 14) } : { x, y, z, climbTo: y + 1.5 };
    h.state = 'reel';
    this._burst(h.to, COLORS.ferrite, 8);
    this.sound.play('hookLatch', { gain: 0.9 });
  }

  _letGo() {
    this.controls.tether = null;
    this.hook.state = 'idle';
    this.hook.warden = null;
    this.hook.raider = null;
    this.rope.visible = false;
  }

  // Kinetic Ground Slam impact: shockwave staggers/damages nearby Wardens and
  // fractures nearby mineral deposits into homing ore shards.
  kineticSlam(pos, power = 1) {
    const p = clamp(power, 0.5, 2);
    const cyberSlam = this.cyberMods?.slamMul ?? 1;
    const wardenRadius = (9.5 + p * 2.5) * cyberSlam;
    const depositRadius = (7.5 + p * 1.5) * cyberSlam;
    const dmg = Math.round(32 * p * (this.skillMods?.lanceDmgMul ?? 1) * cyberSlam * (1 + (this.controls?.parkourFlow || 0) * 0.08));
    const chunk = Math.max(4, Math.round(6 * p));
    let wardensHit = 0;
    let depositsHit = 0;

    if (this.wardens?.members) {
      for (const w of this.wardens.members) {
        if (w.dead) continue;
        const hd = Math.hypot(w.pos.x - pos.x, w.pos.z - pos.z);
        if (hd > wardenRadius || Math.abs(w.pos.y - pos.y) > 6.5) continue;
        const falloff = 1 - 0.35 * (hd / wardenRadius);
        const chilled = (w.cryoT || 0) > 0;
        const slamDmg = Math.max(12, Math.round(dmg * falloff * (chilled ? 1.5 : 1)));
        if (chilled) w.cryoT = 0;
        this.wardens.damage(w, slamDmg, { crit: true });
        w.primed = 6.0;
        this.hud?.damagePop?.(slamDmg, { crit: true, element: chilled ? 'cryo' : null, worldPos: w.pos, camera: this.camera });
        this._burst(w.pos, chilled ? COLORS.beryl : COLORS.sungold, 10);
        wardensHit++;
      }
      if (wardensHit > 0 && this.pack?.built('capacitor')) {
        this.shield = Math.min(this.shieldMax, this.shield + 15);
      }
    }

    if (this.encounters?.shatterNear) {
      wardensHit += this.encounters.shatterNear(pos, wardenRadius, dmg, { element: null, wardens: null });
    }
    if (this.worldEvents?.shatterNear) {
      const geoCount = this.worldEvents.shatterNear(pos, wardenRadius, dmg * 1.5, this.pack, (it, q) => this.hud.gain(it, q));
      if (geoCount > 0) depositsHit += geoCount;
    }

    if (this.deposits?.list) {
      for (const d of this.deposits.list) {
        if (d.left <= 0) continue;
        const hd = Math.hypot(d.x - pos.x, d.z - pos.z);
        if (hd > depositRadius + d.r || Math.abs(d.y - pos.y) > 4.5) continue;
        if (d.vault) this.wardens?.provoke?.(d.vault);
        this._at.set(d.x, d.y + d.lift * d.size, d.z);
        const take = Math.min(chunk, this.pack.room(d.item));
        if (take > 0) {
          this._chip(d, take);
          depositsHit++;
        }
      }
    }

    if (wardensHit > 0 || depositsHit > 0) {
      this.hud?.hitMark?.(wardensHit > 0);
      this.sound?.play?.('exoSlamHit', { gain: 0.85 });
    }
    return { wardensHit, depositsHit, wardenRadius, depositRadius };
  }

  // Kinetic Power Slide-Ram: sliding into a Raider, Warden, or Volatile Barrel
  // delivers a close-quarters shock impact, staggering foes and shattering Cryo/Primed targets.
  slideRam(pos, dirX, dirZ) {
    if (!pos) return null;
    const dmg = Math.round(34 * (this.skillMods?.lanceDmgMul ?? 1) * this.overclockMul * (1 + (this.controls?.parkourFlow || 0) * 0.08));
    const pushDir = this._v.set(dirX || 0, 0, dirZ || 0);
    if (pushDir.lengthSq() < 1e-4) pushDir.set(0, 0, -1);
    else pushDir.normalize();

    if (this.encounters?.barrels) {
      for (const b of this.encounters.barrels) {
        if (!b.active) continue;
        if (Math.hypot(b.pos.x - pos.x, b.pos.z - pos.z) < 2.6 && Math.abs(b.pos.y - pos.y) < 2.5) {
          this.encounters.detonateBarrel(b, { wardens: this.wardens });
          this.sound?.play?.('slideRam', { gain: 0.9 });
          return { kind: 'barrel', damage: dmg, pos: b.pos.clone() };
        }
      }
    }
    if (this.encounters?.foes && !this.encounters._sheltered) {
      for (const f of this.encounters.foes) {
        if (f.dead) continue;
        if (Math.hypot(f.pos.x - pos.x, f.pos.z - pos.z) < 2.8 && Math.abs(f.pos.y - pos.y) < 2.8) {
          const chilled = (f.cryoT || 0) > 0;
          const hitDmg = chilled ? Math.round(dmg * 1.5) : dmg;
          if (chilled) f.cryoT = 0;
          const dealt = this.encounters.damage(f, hitDmg, { crit: chilled, dir: pushDir });
          f.stagger = Math.max(f.stagger || 0, 1.0);
          f.vel?.addScaledVector?.(pushDir, 12);
          this._burst(f.pos, chilled ? COLORS.beryl : COLORS.sungold, 14);
          this.hud?.hitMark?.(true);
          this.hud?.damagePop?.(dealt, { crit: true, element: chilled ? 'cryo' : null, worldPos: f.pos, camera: this.camera });
          if (f.primed > 0) this._shatter(f);
          else f.primed = 5.0;
          this.controls?.addParkourFlow?.('SLIDE RAM');
          this.sound?.play?.('slideRam', { gain: 0.92 });
          this.on?.haptic?.(0.55, 0.72, 140);
          this.on?.hitstop?.(0.036);
          this.on?.style?.(chilled ? 'CRYO SLIDE SHATTER' : 'KINETIC SLIDE-RAM', `${dealt} DMG · +FLOW`, chilled ? 'cyan' : 'amber');
          return { kind: 'raider', target: f, damage: dealt, pos: f.pos.clone() };
        }
      }
    }
    if (this.wardens?.members) {
      for (const w of this.wardens.members) {
        if (w.dead) continue;
        if (Math.hypot(w.pos.x - pos.x, w.pos.z - pos.z) < 3.0 && Math.abs(w.pos.y - pos.y) < 3.5) {
          const chilled = (w.cryoT || 0) > 0;
          const hitDmg = chilled ? Math.round(dmg * 1.5) : dmg;
          if (chilled) w.cryoT = 0;
          this.wardens.damage(w, hitDmg, { crit: true, dir: pushDir, point: w.pos });
          w.stagger = Math.max(w.stagger || 0, 0.85);
          w.vel?.addScaledVector?.(pushDir, 10);
          this._burst(w.pos, chilled ? COLORS.beryl : COLORS.sungold, 14);
          this.hud?.hitMark?.(true);
          this.hud?.damagePop?.(hitDmg, { crit: true, element: chilled ? 'cryo' : null, worldPos: w.pos, camera: this.camera });
          if (w.primed > 0) this._shatter(w);
          else w.primed = 5.0;
          this.controls?.addParkourFlow?.('SLIDE RAM');
          this.sound?.play?.('slideRam', { gain: 0.92 });
          this.on?.haptic?.(0.55, 0.72, 140);
          this.on?.hitstop?.(0.036);
          this.on?.style?.(chilled ? 'CRYO SLIDE SHATTER' : 'KINETIC SLIDE-RAM', `${hitDmg} DMG · +FLOW`, chilled ? 'cyan' : 'amber');
          return { kind: 'warden', target: w, damage: hitDmg, pos: w.pos.clone() };
        }
      }
    }
    return null;
  }

  // --- suit shield
  takeWardenHit(damage) {
    if (this.skillMods.mirrorGuard) return this.takeRaidHit(damage);
    this.hurt(damage);
    return true;
  }

  recoverDashFuel(airborne) {
    if (!airborne || !this.controls.jetAllowed || !this.skillMods.dashFuel || this.controls.jetFuel >= 1) return false;
    this.controls.jetFuel = Math.min(1, this.controls.jetFuel + this.skillMods.dashFuel);
    return true;
  }

  takeRaidHit(damage) {
    if (!this.controls.tryPerfectDash()) {
      this.hurt(damage);
      return true;
    }
    this._overclockT = Math.max(this._overclockT, 2);
    this._overclockMax = Math.max(this._overclockMax || 3.5, 2);
    this.sound.play('reflexSurge', { gain: 0.85 });
    this.on?.reflex?.(1.15);
    this.on?.hitstop?.(0.04);
    this.on?.style?.('PERFECT DASH', 'REFLEX SURGE · OVERCLOCK +40%', 'cyan');
    this.on?.haptic?.(0.32, 0.58, 120);
    return false;
  }

  _applyRelicCombatPassives({ crit = false, killed = false, pos = null } = {}) {
    const rm = this.relicMods;
    if (!rm) return;
    if (crit && rm.solarisNovaOn4thCrit && pos) {
      this._solarisCritCounter = (this._solarisCritCounter || 0) + 1;
      if (this._solarisCritCounter >= 4) {
        this._solarisCritCounter = 0;
        this._blastArea(pos, 10, 55, 'solar', { label: 'SOLARIS 3PC NOVA', crackDeposits: false });
        this.on?.style?.('SOLARIS NOVA', '3PC SET · 4TH CRIT DETONATION', 'amber');
      }
    }
    if (killed && rm.aetherAirKillRefill && this.controls) {
      const mobile = !this.controls.grounded || this.controls.sliding || Boolean(this.controls.skyRail);
      if (mobile) {
        this.shield = Math.min(this.shieldMax, this.shield + 28);
        this.controls.dashCharges = Math.min(this.controls.dashMax ?? 2, (this.controls.dashCharges ?? 0) + 1);
        this.on?.style?.('AETHER STRIDER', '3PC SET · +28 SHIELD · +1 DASH', 'cyan');
      }
    }
    if (killed) {
      if (this.masteryMods?.overkill) this._overkillReady = true;
      if (this.masteryMods?.momentum) this.sinceHit = Math.max(this.sinceHit, (this.vitals?.delay ?? 5) + 0.1);
      if ((this.crucibleMods?.shieldOnKill || 0) > 0) {
        this.shield = Math.min(this.shieldMax, this.shield + this.crucibleMods.shieldOnKill);
      }
      const airborne = Boolean(this.controls && !this.controls.grounded);
      const onRail = Boolean(this.controls?.skyRail);
      const action = onRail ? 'railKill' : airborne ? 'airKill' : 'kill';
      this.combatFlow?.addAction?.(action, { isKill: true, mult: this.crucibleMods?.styleMul ?? 1 });
      const sw = this.combatFlow?.trySecondWind?.('Takedown');
      if (sw) this.applySecondWind(sw);
      this.on?.hostileKilled?.({ pos, crit, airborne, onRail });
    } else if (crit) {
      this.combatFlow?.addAction?.('crit', { mult: this.crucibleMods?.styleMul ?? 1 });
    }
  }

  applySecondWind(sw) {
    if (!sw) return;
    this.shield = Math.max(1, Math.ceil(this.shieldMax * (sw.shieldFrac ?? 0.75)));
    const ocDur = sw.overclockSec ?? 3.5;
    this._overclockT = Math.max(this._overclockT || 0, ocDur);
    this._overclockMax = Math.max(this._overclockMax || 3.5, ocDur);
    this.heat = 0;
    this.jammed = false;
    const origin = this.controls?.pos;
    if (origin) {
      const r = sw.shockwaveRadius ?? 13;
      if (this.encounters?.foes) {
        for (const f of this.encounters.foes) {
          if (!f.dead && f.pos.distanceTo(origin) <= r) f.stagger = Math.max(f.stagger || 0, 2.2);
        }
      }
      if (this.wardens?.members) {
        for (const w of this.wardens.members) {
          if (!w.dead && w.pos.distanceTo(origin) <= r) w.stagger = Math.max(w.stagger || 0, 1.8);
        }
      }
      this.fx?.reaction?.(origin, 'thermal', 2.0);
    }
    this.sound?.play?.('secondWind', { gain: 0.96 });
    this.on?.impactPulse?.(1.0);
    this.on?.style?.('SECOND WIND!', '75% SHIELD · OVERCLOCK SURGE', 'amber');
  }

  finishRecall() {
    this.shield = this.shieldMax;
    this.cellSpent = 0;
    this._letGo();
    this.wardens.calm();
    this.on.recall();
  }

  hurt(n) {
    if ((this._execIframeT || 0) > 0) return;
    const wasPositive = this.shield > 0;
    const parry = this.phaseShift?.checkParry?.();
    if (parry?.parried) {
      const reduced = n * parry.dmgMul;
      this.shield = Math.min(this.shieldMax, Math.max(1, this.shield - reduced + parry.shieldGain));
      this.sound.play('phaseParry', { gain: 0.94 });
      this.combatFlow?.addAction?.('phaseParry', { label: 'PHASE PARRY' });
      this.on?.phaseParry?.(parry);
      return;
    }
    const scaled = n * (this.opMutators?.incomingMul ?? 1) * (this.contrabandMods?.incomingDmgMul ?? 1) * (this.crucibleMods?.incomingMul ?? 1);
    if (this.combatFlow?.lastStand) {
      this.combatFlow.onPlayerHurt(scaled);
      this.sound.play('shieldHit', { gain: 0.75, pitch: 0.78 });
      this.hud.hurt();
      return;
    }
    this.shield -= scaled;
    this.sinceHit = 0;
    this.combatFlow?.onPlayerHurt?.(scaled);
    this.sound.play(wasPositive && this.shield <= 0 ? 'shieldBreak' : 'shieldHit', { gain: 0.92 });
    this.on?.haptic?.(0.7, 0.5, 160);
    this.hud.hurt();
    if (wasPositive && this.shield <= this.shieldMax * 0.25 && (this.cyberMods?.dischargeRadius || 0) > 0 && (this._dischargeCool || 0) <= 0) {
      this._dischargeCool = 6.0;
      this._triggerReactiveDischarge();
    }
    if (this.shield > 0) return;
    if (this.pack.saveShield?.()) {
      this.shield = Math.ceil(this.shieldMax * 0.65);
      this.cellSpent = 2;
      this.hud.cellFired?.(this.shield, this.shieldMax);
      this.sound.play('craft', { gain: 0.9, pitch: 1.25 });
      this.on?.style?.('LIFE CELL', 'SHIELD RESTORED · 65%', 'cyan');
      return;
    }
    if (this.combatFlow) {
      this.shield = 0;
      this._letGo();
      this.combatFlow.enterLastStand();
      return;
    }
    this.finishRecall();
  }

  _triggerReactiveDischarge() {
    const radius = this.cyberMods?.dischargeRadius || 11;
    const dmg = this.cyberMods?.dischargeDmg || 45;
    const origin = this.controls?.pos;
    if (!origin) return 0;
    let hits = 0;
    if (this.wardens?.members) {
      for (const w of this.wardens.members) {
        if (w.dead || w.pos.distanceTo(origin) > radius) continue;
        this.wardens.damage(w, dmg, { crit: false });
        w.stagger = Math.max(w.stagger || 0, 1.4);
        this.hud?.damagePop?.(dmg, { arc: true, element: 'arc', worldPos: w.pos, camera: this.camera });
        hits++;
      }
    }
    if (this.encounters?.foes && !this.encounters._sheltered) {
      for (const f of this.encounters.foes) {
        if (f.dead || f.pos.distanceTo(origin) > radius) continue;
        this.encounters.damage(f, dmg, { element: 'arc' });
        f.stagger = Math.max(f.stagger || 0, 1.8);
        this.hud?.damagePop?.(dmg, { arc: true, element: 'arc', worldPos: f.pos, camera: this.camera });
        hits++;
      }
    }
    this.fx?.reaction?.(origin, 'superconduct', 1.8);
    this.sound?.play?.('tempestArc', { at: origin, ref: 22, gain: 0.9 });
    this.on?.style?.('KINETIC DISCHARGE', hits ? `${hits} STUNNED · ${dmg} ARC` : 'SHOCKWAVE DISCHARGED', 'cyan');
    return hits;
  }

  // --- sparks, and the chips that fly to the pack
  _burst(at, color, n, home = false) {
    if (n <= 0 || !this.bits || !this.bitMesh) return;
    this._bitsActive = true;
    for (let k = 0; k < n; k++) {
      const i = this._bit++ % this.bits.length, b = this.bits[i];
      b.span = b.life = home ? 1.1 : 0.35 + Math.random() * 0.4;
      b.home = home;
      b.size = home ? 0.1 + Math.random() * 0.06 : 0.03 + Math.random() * 0.06;
      b.pos.copy(at);
      b.vel.set(Math.random() - 0.5, Math.random() * 0.8 + 0.1, Math.random() - 0.5).multiplyScalar(home ? 6 : 9);
      this.bitMesh.setColorAt(i, color);
    }
    this.bitMesh.instanceColor.needsUpdate = true;
  }

  _stepBits(dt, visible = true) {
    if (!this._bitsActive && (!visible || this.bitMesh.count === 0)) return;
    if (!visible && dt <= 0) return;
    const p = this.controls.pos, eye = this.camera.position;
    let any = false;
    for (let i = 0; i < this.bits.length; i++) {
      const b = this.bits[i];
      if (b.life > 0) {
        b.life -= dt;
        if (b.home && b.life < 0.75) {
          this._v.set(p.x - b.pos.x, p.y + 1.1 - b.pos.y, p.z - b.pos.z);
          const d = this._v.length();
          if (d < 0.7) b.life = 0;
          b.vel.lerp(this._v.multiplyScalar(26 / Math.max(d, 0.1)), 1 - Math.exp(-9 * dt));
        } else b.vel.y -= 12 * dt;
        b.pos.addScaledVector(b.vel, dt);
        if (b.life > 0) any = true;
      }
      if (visible) {
        this.bitMesh.setMatrixAt(i, this._m.makeScale(1, 1, 1).scale(this._s.setScalar(b.life > 0 ? b.size * Math.min(1, b.life * 5, b.pos.distanceTo(eye) / 3) : 0)).setPosition(b.pos));
      }
    }
    this.bitMesh.count = any ? this.bits.length : 0;
    if (visible) this.bitMesh.instanceMatrix.needsUpdate = true;
    this._bitsActive = any;
  }

  reset() {
    this._letGo();
    this._cancelFrame();
    this._releaseTrigger = false;
    this.tool = null;
    this.heat = 0;
    this._ampCounter = 0;
    this._meltTarget = null;
    this._meltStacks = 0;
    this.camoTimer = 0;
    this._dischargeCool = 0;
    this.jammed = false;
    this._arcT = 0;
    this._lanceCool = 0;
    this._overclockT = 0;
    this._overclockMax = 3.5;
    this._overclockBonusMul = 0;
    this._vent = null;
    this._meleeT = 0;
    this._meleeCool = 0;
    this._meleeParry = false;
    this._meleeFxArm = null;
    if (this.meleeArcGroup) this.meleeArcGroup.visible = false;
    this.grenadeCool = 0;
    this.grenadeCoolMax = 7.0;
    this.grenadeState.active = false;
    this.grenadeMesh.visible = false;
    for (const mb of this.mirvBombs) { mb.active = false; mb.mesh.visible = false; }
    this.stasisField.active = false;
    this.stasisGroup.visible = false;
    for (const sk of this.seekers) { sk.active = false; sk.target = null; sk.mesh.visible = false; }
    this._wasAds = false;
    this._cool = this._kick = this._flashTime = this._shatterTime = 0;
    this.ripple.visible = false;
    if (this.arc) this.arc.visible = false;
    this.fx.reset();
    this.shield = this.shieldMax;
    this.sinceHit = 99;
    this.cellSpent = 0;
    this.deposits.reset();
    this.wardens.reset();
    for (const b of [...this.bolts, ...this.bits]) b.life = 0;
    this.bitMesh.count = 0;
    this._bitsActive = false;
    this.refresh();
    this._drawCaches(0, true);
    this._drawVaultLamps(0);
  }
}
