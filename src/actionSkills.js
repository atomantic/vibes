// Borderlands 4 / Cyberpunk 2077-inspired Exo-Suit Action Skills (Ultimates):
// Three selectable branch-linked active abilities charged by combat, parkour
// flow, elemental reactions, Visor breaches, and Phase Rift shards:
//   - supernova (Vanguard): 18 m Solar Plasma Shockwave, breaks Aegis, triggers
//     elemental reactions, shatters geodes/barrels, restores +50% Suit Shield.
//   - sandevistan (Surveyor): 6.5 s Chrono Overdrive time-dilation (0.38x foe
//     speed), zero-heat firing, 3x thruster recharge, +50% weakpoint crit.
//   - singularity (Resonator): 5.0 s Graviton Choir Well that vortex-pulls foes
//     inward, pulses Void/Arc tendrils, auto-tags targets & siphons Suit RAM.
import * as THREE from 'three';
import { clamp } from './util.js';
import { ACTION_SKILLS, ACTION_SKILL_IDS, normalizeActionSkill } from './worldData.js';

export { ACTION_SKILLS, ACTION_SKILL_IDS, normalizeActionSkill };

export const ACTION_CHARGE_MAX = 100;
const SUPERNOVA_RADIUS = 18;
const SUPERNOVA_DAMAGE = 85;
const CHRONO_DURATION = 6.5;
const SINGULARITY_DURATION = 5.0;
const SINGULARITY_RADIUS = 16;
const SINGULARITY_PULSE_INTERVAL = 0.75;
const SINGULARITY_PULSE_DAMAGE = 28;

export class ActionSkillSystem {
  constructor(scene, { selected = 'supernova' } = {}) {
    this.selectedId = normalizeActionSkill(selected);
    this.charge = ACTION_CHARGE_MAX; // ready on fresh deploy so players can feel it right away
    this.chronoT = 0;
    this.chronoMax = CHRONO_DURATION;
    this.totalUsed = 0;

    // Active Supernova expanding ring animation state
    this._nova = null; // { age, dur, pos }
    // Active Singularity Well state
    this.well = null; // { pos, ttl, maxTtl, pulseAcc, pulses }

    this.group = new THREE.Group();
    this.group.frustumCulled = false;

    // 1. Solar Supernova dual rings + central solar pillar flare (layer 1, 0 draw cost idle)
    const outerGeo = new THREE.RingGeometry(0.76, 1.0, 44);
    outerGeo.rotateX(-Math.PI / 2);
    this.novaOuterMat = new THREE.MeshBasicMaterial({
      color: 0xff9a42, transparent: true, opacity: 0, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.novaOuter = new THREE.Mesh(outerGeo, this.novaOuterMat);
    this.novaOuter.layers.set(1);
    this.novaOuter.visible = false;

    const innerGeo = new THREE.RingGeometry(0.62, 0.92, 36);
    innerGeo.rotateX(-Math.PI / 2);
    this.novaInnerMat = new THREE.MeshBasicMaterial({
      color: 0xffe482, transparent: true, opacity: 0, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.novaInner = new THREE.Mesh(innerGeo, this.novaInnerMat);
    this.novaInner.layers.set(1);
    this.novaInner.visible = false;

    this.novaPillarMat = new THREE.MeshBasicMaterial({
      color: 0xffc65c, transparent: true, opacity: 0, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.novaPillar = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 2.2, 22, 14, 1, true), this.novaPillarMat);
    this.novaPillar.layers.set(1);
    this.novaPillar.visible = false;

    // 2. Choir Singularity Well (gravitic core + counter-rotating void rings + tether burst)
    this.wellGroup = new THREE.Group();
    this.wellGroup.visible = false;
    this.wellCoreMat = new THREE.MeshBasicMaterial({
      color: 0x2a0f4a, transparent: true, opacity: 0.92, fog: false,
    });
    this.wellCore = new THREE.Mesh(new THREE.IcosahedronGeometry(0.85, 1), this.wellCoreMat);
    this.wellAuraMat = new THREE.MeshBasicMaterial({
      color: 0xc984ff, wireframe: true, transparent: true, opacity: 0.72,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.wellAura = new THREE.Mesh(new THREE.IcosahedronGeometry(1.55, 1), this.wellAuraMat);
    this.wellRingA = new THREE.Mesh(
      new THREE.TorusGeometry(2.35, 0.085, 6, 32),
      new THREE.MeshBasicMaterial({ color: 0xd49bff, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
    );
    this.wellRingB = new THREE.Mesh(
      new THREE.TorusGeometry(3.1, 0.065, 6, 32),
      new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.78, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
    );
    this.wellRingB.rotation.x = Math.PI / 2.2;
    this.wellGroup.add(this.wellCore, this.wellAura, this.wellRingA, this.wellRingB);
    this.wellGroup.traverse((o) => o.layers.set(1));

    this.group.add(this.novaOuter, this.novaInner, this.novaPillar, this.wellGroup);
    scene?.add(this.group);

    this._v = new THREE.Vector3();
    this._dir = new THREE.Vector3();
  }

  get spec() {
    return ACTION_SKILLS[this.selectedId] || ACTION_SKILLS.supernova;
  }

  get ready() {
    return this.charge >= ACTION_CHARGE_MAX;
  }

  get chargeRatio() {
    return clamp(this.charge / ACTION_CHARGE_MAX, 0, 1);
  }

  get chronoActive() {
    return this.chronoT > 0;
  }

  get chronoStrength() {
    return this.chronoT > 0 ? clamp(this.chronoT / Math.min(1.1, this.chronoMax), 0, 1) : 0;
  }

  get activeTimeScale() {
    return this.chronoT > 0 ? 0.38 : 1;
  }

  get critBonus() {
    return this.chronoT > 0 ? 0.5 : 0;
  }

  get zeroHeat() {
    return this.chronoT > 0;
  }

  get speedBonus() {
    return this.chronoT > 0 ? 1.2 : 1;
  }

  select(id) {
    this.selectedId = normalizeActionSkill(id);
    return this.spec;
  }

  cycle(dir = 1) {
    const idx = ACTION_SKILL_IDS.indexOf(this.selectedId);
    const n = ACTION_SKILL_IDS.length;
    this.selectedId = ACTION_SKILL_IDS[((idx + (dir < 0 ? -1 : 1)) % n + n) % n];
    return this.spec;
  }

  addCharge(amount) {
    if (!Number.isFinite(amount) || amount <= 0) return this.charge;
    this.charge = clamp(this.charge + amount, 0, ACTION_CHARGE_MAX);
    return this.charge;
  }

  // Trigger the selected Exo-Suit Action Skill when fully charged.
  activate({
    playerPos = null,
    aimDir = null,
    ground = null,
    gear = null,
    controls = null,
    wardens = null,
    encounters = null,
    worldEvents = null,
    visorScanner = null,
    breachDeck = null,
    fx = null,
    sound = null,
    pack = null,
    onGain = null,
    onEvent = null,
  } = {}) {
    if (!this.ready || !playerPos) return { ok: false, reason: !playerPos ? 'no-pos' : 'charging', charge: this.charge };
    const spec = this.spec;
    this.charge = 0;
    this.totalUsed += 1;

    if (spec.id === 'supernova') {
      const origin = playerPos.clone();
      this._nova = { age: 0, dur: 0.92, pos: origin };
      this.novaOuter.position.set(origin.x, origin.y + 0.3, origin.z);
      this.novaInner.position.set(origin.x, origin.y + 0.42, origin.z);
      this.novaPillar.position.set(origin.x, origin.y + 11, origin.z);
      this.novaOuter.scale.setScalar(0.8);
      this.novaInner.scale.setScalar(0.6);
      this.novaPillar.scale.set(1, 1, 1);
      this.novaOuter.visible = this.novaInner.visible = this.novaPillar.visible = true;

      let hits = 0;
      let reactions = 0;
      let aegisBroken = false;
      const hitHostile = (entity, isWarden) => {
        if (!entity || entity.dead || !entity.pos) return;
        const d = entity.pos.distanceTo(origin);
        if (d > SUPERNOVA_RADIUS) return;
        if (entity.charge > 0) entity.charge = 0;
        entity.stagger = Math.max(entity.stagger || 0, 3.2);
        if (isWarden && entity.boss && wardens?.destabilizeAegis) {
          if (wardens.destabilizeAegis(entity, 5.5)) aegisBroken = true;
        }
        const rx = gear?.triggerBreachReaction?.(entity, 'solar', isWarden, SUPERNOVA_DAMAGE) ?? null;
        if (rx) reactions++;
        const falloff = 1 - clamp(d / (SUPERNOVA_RADIUS * 1.4), 0, 0.35);
        const dmg = Math.round(SUPERNOVA_DAMAGE * falloff);
        if (isWarden) wardens?.damage?.(entity, dmg, { crit: Boolean(rx) || aegisBroken, element: 'solar' });
        else encounters?.damage?.(entity, dmg, { crit: Boolean(rx), element: 'solar' });
        entity.burnT = Math.max(entity.burnT || 0, 5.0);
        // Outward knockback impulse on Raiders
        if (!isWarden && entity.vel) {
          this._v.subVectors(entity.pos, origin).setY(0);
          if (this._v.lengthSq() > 1e-4) this._v.normalize().multiplyScalar(14);
          entity.vel.x += this._v.x;
          entity.vel.z += this._v.z;
        }
        fx?.lance?.(origin, entity.pos, 'lance', 1.15);
        hits++;
      };
      if (wardens?.members) for (const w of wardens.members) hitHostile(w, true);
      if (encounters?.foes) for (const f of encounters.foes) hitHostile(f, false);
      if (encounters?.barrels) {
        for (const bar of encounters.barrels) {
          if (bar.active && bar.pos.distanceTo(origin) <= SUPERNOVA_RADIUS) {
            encounters.detonateBarrel?.(bar, { wardens });
          }
        }
      }
      worldEvents?.shatterNear?.(origin, SUPERNOVA_RADIUS, SUPERNOVA_DAMAGE, pack, onGain);
      let restored = 0;
      if (gear) {
        const before = gear.shield;
        gear.shield = Math.min(gear.shieldMax, gear.shield + gear.shieldMax * 0.5);
        gear.heat = 0;
        gear.jammed = false;
        restored = Math.round(gear.shield - before);
      }
      sound?.play?.('skillSupernova', { at: origin, ref: 40, gain: 0.95 });
      const res = { ok: true, skill: spec, hits, reactions, aegisBroken, restored };
      onEvent?.(res);
      return res;
    }

    if (spec.id === 'sandevistan') {
      this.chronoT = CHRONO_DURATION;
      this.chronoMax = CHRONO_DURATION;
      if (controls) {
        controls.dashCharges = controls.dashMax ?? 2;
        controls.jetFuel = 1;
      }
      if (gear) {
        gear.heat = 0;
        gear.jammed = false;
        gear._overclockT = Math.max(gear._overclockT || 0, CHRONO_DURATION);
        gear._overclockMax = Math.max(gear._overclockMax || 3.5, CHRONO_DURATION);
      }
      sound?.play?.('skillChrono', { gain: 0.92 });
      const res = { ok: true, skill: spec, duration: CHRONO_DURATION };
      onEvent?.(res);
      return res;
    }

    // Choir Singularity Well
    this._dir.set(0, 0, -1);
    if (aimDir) this._dir.copy(aimDir).normalize();
    const wx = playerPos.x + this._dir.x * 12;
    const wz = playerPos.z + this._dir.z * 12;
    const gy = typeof ground === 'function' ? ground(wx, wz) : playerPos.y;
    const wy = Math.max(gy + 2.4, playerPos.y + 1.8 + this._dir.y * 5);
    const wellPos = new THREE.Vector3(wx, wy, wz);
    this.well = { pos: wellPos, ttl: SINGULARITY_DURATION, maxTtl: SINGULARITY_DURATION, pulseAcc: 0.68, pulses: 0 };
    this.wellGroup.position.copy(wellPos);
    this.wellGroup.scale.setScalar(1);
    this.wellGroup.visible = true;
    breachDeck?.addRam?.(45);
    sound?.play?.('skillSingularity', { at: wellPos, ref: 36, gain: 0.95 });
    const res = { ok: true, skill: spec, pos: wellPos, duration: SINGULARITY_DURATION };
    onEvent?.(res);
    return res;
  }

  update(dt, t, {
    visible = true,
    outdoors = false,
    gear = null,
    controls = null,
    wardens = null,
    encounters = null,
    visorScanner = null,
    breachDeck = null,
    fx = null,
    sound = null,
    onEvent = null,
  } = {}) {
    this.group.visible = visible;
    if (dt <= 0) return;

    // Gentle passive charge buildup outdoors so players reliably earn Ultimates even while exploring
    if (outdoors && this.charge < ACTION_CHARGE_MAX && !this.chronoActive && !this.well) {
      this.charge = Math.min(ACTION_CHARGE_MAX, this.charge + dt * 1.2);
    }

    // 1. Chrono Overdrive timer + 3x dash/jetpack supercharge
    if (this.chronoT > 0) {
      this.chronoT = Math.max(0, this.chronoT - dt);
      if (controls) {
        controls.jetFuel = Math.min(1, (controls.jetFuel ?? 0) + dt * 0.45);
        if ((controls.dashCharges ?? 0) < (controls.dashMax ?? 2)) {
          controls.dashCharges = Math.min(controls.dashMax ?? 2, controls.dashCharges + dt * 1.25);
        }
      }
      if (gear) {
        gear.heat = 0;
        gear.jammed = false;
      }
    }

    // 2. Solar Supernova shockwave expansion
    if (this._nova) {
      this._nova.age += dt;
      const u = clamp(this._nova.age / this._nova.dur, 0, 1);
      const ease = 1 - Math.pow(1 - u, 2.8);
      const fade = (1 - u) * (1 - u);
      this.novaOuter.scale.setScalar(0.8 + ease * SUPERNOVA_RADIUS);
      this.novaInner.scale.setScalar(0.6 + ease * SUPERNOVA_RADIUS * 0.72);
      this.novaPillar.scale.set(1 + ease * 2.4, 1 + ease * 0.5, 1 + ease * 2.4);
      this.novaOuterMat.opacity = fade * 0.92;
      this.novaInnerMat.opacity = fade * 0.78;
      this.novaPillarMat.opacity = fade * 0.44;
      if (u >= 1) {
        this._nova = null;
        this.novaOuter.visible = this.novaInner.visible = this.novaPillar.visible = false;
      }
    }

    // 3. Choir Singularity Well vortex pull + periodic Void/Arc pulses
    if (this.well) {
      const w = this.well;
      w.ttl -= dt;
      const lifeU = clamp(w.ttl / w.maxTtl, 0, 1);
      const scalePulse = (w.ttl < 0.45 ? lifeU / 0.09 : 1) * (0.94 + Math.sin(t * 9) * 0.08);
      this.wellGroup.scale.setScalar(Math.max(0.05, scalePulse));
      this.wellAura.rotation.y = t * 2.4;
      this.wellAura.rotation.x = t * 1.3;
      this.wellRingA.rotation.z = t * 3.1;
      this.wellRingA.rotation.x = Math.sin(t * 1.8) * 0.5;
      this.wellRingB.rotation.y = -t * 2.6;

      // Continuous gravitic pull on nearby Raiders & Wardens
      const pullEntity = (entity, strength) => {
        if (!entity || entity.dead || !entity.pos) return;
        const dist = entity.pos.distanceTo(w.pos);
        if (dist > SINGULARITY_RADIUS || dist < 1.8) return;
        this._v.subVectors(w.pos, entity.pos).setY(0);
        if (this._v.lengthSq() > 1e-4) {
          this._v.normalize().multiplyScalar(strength * dt * (1 - dist / (SINGULARITY_RADIUS * 1.15)));
          entity.pos.add(this._v);
        }
      };
      if (encounters?.foes) for (const f of encounters.foes) pullEntity(f, 9.5);
      if (wardens?.members) for (const m of wardens.members) if (!m.boss) pullEntity(m, 5.5);

      w.pulseAcc += dt;
      if (w.pulseAcc >= SINGULARITY_PULSE_INTERVAL) {
        w.pulseAcc -= SINGULARITY_PULSE_INTERVAL;
        w.pulses += 1;
        let caught = 0;
        const pulseHostile = (entity, isWarden) => {
          if (!entity || entity.dead || !entity.pos) return;
          if (entity.pos.distanceTo(w.pos) > SINGULARITY_RADIUS) return;
          if (entity.charge > 0) entity.charge = 0;
          entity.voidT = Math.max(entity.voidT || 0, 4.0);
          entity.primed = Math.max(entity.primed || 0, 4.0);
          const rx = gear?.triggerBreachReaction?.(entity, w.pulses % 2 === 0 ? 'arc' : 'void', isWarden, SINGULARITY_PULSE_DAMAGE) ?? null;
          if (isWarden) wardens?.damage?.(entity, SINGULARITY_PULSE_DAMAGE, { crit: Boolean(rx), element: 'void' });
          else encounters?.damage?.(entity, SINGULARITY_PULSE_DAMAGE, { crit: Boolean(rx), element: 'void' });
          visorScanner?.tagEntity?.(entity, { id: isWarden ? (entity.boss ? 'overlord' : 'warden') : (entity.type || 'raider') });
          fx?.lance?.(w.pos, entity.pos, 'beam', 0.9);
          caught++;
        };
        if (wardens?.members) for (const m of wardens.members) pulseHostile(m, true);
        if (encounters?.foes) for (const f of encounters.foes) pulseHostile(f, false);
        if (caught > 0) {
          breachDeck?.addRam?.(caught * 8);
          if (gear) gear.shield = Math.min(gear.shieldMax, gear.shield + caught * 12);
          sound?.play?.('wingmanZap', { at: w.pos, ref: 30, gain: 0.72, pitch: 0.85 });
          onEvent?.({ ok: true, kind: 'singularityPulse', caught });
        }
      }

      if (w.ttl <= 0) {
        this.well = null;
        this.wellGroup.visible = false;
      }
    }
  }

  reset() {
    this.charge = ACTION_CHARGE_MAX;
    this.chronoT = 0;
    this._nova = null;
    this.well = null;
    this.totalUsed = 0;
    this.novaOuter.visible = this.novaInner.visible = this.novaPillar.visible = false;
    this.wellGroup.visible = false;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh) {
        o.geometry?.dispose?.();
        o.material?.dispose?.();
      }
    });
    this.group.parent?.remove(this.group);
  }
}
