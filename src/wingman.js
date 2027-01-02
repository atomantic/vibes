// PIP-1 Active Field Wingman Drone: deploys outdoors on Serath as a physical
// layer-1 holographic/alloy companion hovering at shoulder offset.
// Three active tactical protocols:
// - overwatch: auto-tags untagged hostiles for Visor 2.0/Turrets & fires interrupting Arc zaps
// - aegis: emergency +30 Suit Shield restoration beam (<45% shield) & +15% passive shield regen
// - tractor: 2.5x magnetic salvage orb tractor pull & +4/s Suit RAM recharge boost
// - standby: holstered at Kestrel Outpost
import * as THREE from 'three';
import { clamp, damp } from './util.js';
import { WINGMAN_MODES, WINGMAN_MODE_IDS, normalizeWingmanMode } from './worldData.js';

export { WINGMAN_MODES, WINGMAN_MODE_IDS, normalizeWingmanMode };

const OVERWATCH_TAG_CD = 4.5;
const OVERWATCH_ZAP_CD = 3.8;
const AEGIS_HEAL_CD = 14.0;
const ECHO_STRIKE_CD = 1.8;
const OVERWATCH_TAG_RANGE = 36;
const OVERWATCH_ZAP_RANGE = 32;
const ECHO_STRIKE_RANGE = 42;
const TRACTOR_RANGE = 22;

const POLARITY_MIRROR = {
  solar: 'void',
  void: 'solar',
  cryo: 'arc',
  arc: 'cryo',
};
const POLARITY_HEX = {
  solar: 0xffb85c,
  void: 0xd49bff,
  cryo: 0x7ce8ff,
  arc: 0x7ef6ff,
};

export class PipWingman {
  constructor(scene, { mode = 'overwatch' } = {}) {
    this.mode = normalizeWingmanMode(mode);
    this.active = false;
    this.pos = new THREE.Vector3();
    this._snapped = false;
    this._tagCool = 1.2;
    this._zapCool = 1.5;
    this._healCool = 0;
    this._echoCool = 0;
    this.echoCount = 0;
    this._beamAge = 0;
    this._beamStart = new THREE.Vector3();
    this._beamEnd = new THREE.Vector3();
    this._want = new THREE.Vector3();
    this._v = new THREE.Vector3();

    // Compact procedural PIP-1 field rig (entirely layer 1: zero outline pass cost, 0 PointLights)
    this.group = new THREE.Group();
    this.group.visible = false;

    const shellMat = new THREE.MeshBasicMaterial({ color: 0xeaf0ff, fog: false });
    const trimMat = new THREE.MeshBasicMaterial({ color: 0x383254, fog: false });
    this.accentMat = new THREE.MeshBasicMaterial({ color: WINGMAN_MODES[this.mode].hex, fog: false });
    this.haloMat = new THREE.MeshBasicMaterial({
      color: WINGMAN_MODES[this.mode].hex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      fog: false,
    });

    this.body = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 1), shellMat);
    this.body.scale.set(1.0, 0.86, 1.15);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.032, 6, 18), trimMat);
    band.rotation.x = Math.PI / 2;
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), this.accentMat);
    eye.position.set(0, 0.02, -0.22);
    this.halo = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.022, 6, 24), this.haloMat);
    this.halo.rotation.x = Math.PI / 2.2;
    const finL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.16), trimMat);
    finL.position.set(-0.24, 0.04, 0.06);
    finL.rotation.z = 0.25;
    const finR = finL.clone();
    finR.position.x = 0.24;
    finR.rotation.z = -0.25;
    this.group.add(this.body, band, eye, this.halo, finL, finR);
    this.group.traverse((o) => o.layers.set(1));

    // Action beam line (world-space, pooled 2-vertex buffer)
    const beamPos = new Float32Array(6);
    const beamGeo = new THREE.BufferGeometry();
    beamGeo.setAttribute('position', new THREE.BufferAttribute(beamPos, 3));
    this.beamMat = new THREE.LineBasicMaterial({
      color: WINGMAN_MODES[this.mode].hex,
      transparent: true,
      opacity: 0,
      fog: false,
    });
    this.beam = new THREE.Line(beamGeo, this.beamMat);
    this.beam.layers.set(1);
    this.beam.frustumCulled = false;
    this.beam.visible = false;

    scene?.add(this.group, this.beam);
  }

  get spec() { return WINGMAN_MODES[this.mode]; }
  get tractorActive() { return this.active && this.mode === 'tractor'; }
  get aegisActive() { return this.active && this.mode === 'aegis'; }
  get echoActive() { return this.active && this.mode === 'echo'; }
  get healReady() { return this._healCool <= 0; }
  get echoReady() { return this.echoActive && this._echoCool <= 0; }

  // Split-Fiction Harmonic Echo Twin: mirrors player crits, lances & Cyber-Arm
  // melee strikes in the opposite elemental polarity to trigger live reactions.
  echoStrike(target, {
    sourceElement = 'solar',
    damage = 40,
    isWarden = false,
    wardens = null,
    encounters = null,
    gear = null,
    fx = null,
    sound = null,
    onEvent = null,
  } = {}) {
    if (!this.echoActive || this._echoCool > 0 || !target || target.dead || !target.pos) return null;
    if (this.pos.distanceTo(target.pos) > ECHO_STRIKE_RANGE) return null;
    const mirrorEl = POLARITY_MIRROR[sourceElement] || 'void';
    const echoDmg = Math.max(18, Math.round(damage * 0.45));
    this._echoCool = ECHO_STRIKE_CD;
    this.echoCount += 1;

    const reaction = gear?.triggerBreachReaction?.(target, mirrorEl, isWarden, echoDmg) ?? null;
    if (isWarden) wardens?.damage?.(target, echoDmg, { element: mirrorEl, crit: Boolean(reaction) });
    else encounters?.damage?.(target, echoDmg, { element: mirrorEl, crit: Boolean(reaction) });
    if (mirrorEl === 'void') {
      target.voidT = Math.max(target.voidT || 0, 3.5);
      target.primed = Math.max(target.primed || 0, 4.5);
    } else if (mirrorEl === 'solar') {
      target.burnT = Math.max(target.burnT || 0, 3.5);
    } else if (mirrorEl === 'cryo') {
      target.cryoT = Math.max(target.cryoT || 0, 3.5);
    } else if (mirrorEl === 'arc') {
      target.stagger = Math.max(target.stagger || 0, 0.9);
    }
    this._flashBeam(this.pos, target.pos, POLARITY_HEX[mirrorEl] || 0xf29eff, 0.34);
    fx?.lance?.(this.pos, target.pos, 'beam', 1.0);
    sound?.play?.('wingmanEcho', { at: this.pos, ref: 26, gain: 0.78 });
    const res = { target, sourceElement, mirrorElement: mirrorEl, damage: echoDmg, reaction };
    onEvent?.('echo', res);
    return res;
  }

  setMode(mode) {
    this.mode = normalizeWingmanMode(mode);
    const hex = WINGMAN_MODES[this.mode].hex;
    this.accentMat.color.setHex(hex);
    this.haloMat.color.setHex(hex);
    this.beamMat.color.setHex(hex);
    return this.spec;
  }

  cycleMode() {
    const idx = WINGMAN_MODE_IDS.indexOf(this.mode);
    const next = WINGMAN_MODE_IDS[(idx + 1) % WINGMAN_MODE_IDS.length];
    return this.setMode(next);
  }

  _flashBeam(from, to, colorHex, dur = 0.26) {
    this._beamStart.copy(from);
    this._beamEnd.copy(to);
    const attr = this.beam.geometry.attributes.position;
    attr.setXYZ(0, from.x, from.y, from.z);
    attr.setXYZ(1, to.x, to.y, to.z);
    attr.needsUpdate = true;
    this.beamMat.color.setHex(colorHex);
    this.beamMat.opacity = 0.95;
    this.beam.visible = true;
    this._beamAge = dur;
  }

  update(dt, t, {
    visible = false,
    unlocked = false,
    playerPos = null,
    playerYaw = 0,
    gear = null,
    wardens = null,
    encounters = null,
    visorScanner = null,
    fx = null,
    sound = null,
    onEvent = null,
  } = {}) {
    const show = Boolean(visible && unlocked && this.mode !== 'standby' && playerPos);
    this.active = show;
    this.group.visible = show;
    if (!show) {
      this.beam.visible = false;
      this._snapped = false;
      return;
    }

    if (dt > 0) {
      if (this._tagCool > 0) this._tagCool = Math.max(0, this._tagCool - dt);
      if (this._zapCool > 0) this._zapCool = Math.max(0, this._zapCool - dt);
      if (this._healCool > 0) this._healCool = Math.max(0, this._healCool - dt);
      if (this._echoCool > 0) this._echoCool = Math.max(0, this._echoCool - dt);
      if (this._beamAge > 0) {
        this._beamAge = Math.max(0, this._beamAge - dt);
        this.beamMat.opacity = clamp(this._beamAge / 0.26, 0, 1) * 0.95;
        if (this._beamAge <= 0) this.beam.visible = false;
      }
    }

    // Hover smoothly at right-shoulder offset (+right, +up, slightly behind sightline)
    const sinY = Math.sin(playerYaw);
    const cosY = Math.cos(playerYaw);
    const rightX = cosY;
    const rightZ = -sinY;
    const backX = sinY;
    const backZ = cosY;
    const bob = Math.sin(t * 2.8) * 0.14;
    this._want.set(
      playerPos.x + rightX * 1.45 + backX * 0.55,
      playerPos.y + 2.05 + bob,
      playerPos.z + rightZ * 1.45 + backZ * 0.55,
    );
    if (!this._snapped || this.pos.distanceTo(this._want) > 22) {
      this.pos.copy(this._want);
      this._snapped = true;
    } else if (dt > 0) {
      const k = 1 - Math.exp(-6.5 * dt);
      this.pos.lerp(this._want, k);
    }
    this.group.position.copy(this.pos);
    this.group.rotation.y = damp(this.group.rotation.y, playerYaw, 6, Math.max(0.001, dt));
    this.halo.rotation.z = t * (this.mode === 'overwatch' ? 2.4 : this.mode === 'tractor' ? 3.2 : 1.6);

    if (dt <= 0) return;

    // --- Protocol 1: OVERWATCH (Auto-tag + Suppressing Arc Zap)
    if (this.mode === 'overwatch') {
      let bestTag = null, bestTagD = OVERWATCH_TAG_RANGE;
      let bestZap = null, bestZapScore = Infinity, bestZapWarden = false;
      const scanCandidate = (entity, id, isWarden) => {
        if (!entity || entity.dead || !entity.pos) return;
        if (isWarden && !entity.site?.hostile && !entity.site?.warned) return;
        const d = this.pos.distanceTo(entity.pos);
        if (d < bestTagD && visorScanner && !visorScanner.isTagged(entity)) {
          bestTagD = d;
          bestTag = { entity, id };
        }
        if (d < OVERWATCH_ZAP_RANGE) {
          const charging = (entity.charge || 0) > 0.08;
          const tagged = Boolean(visorScanner?.isTagged?.(entity));
          const score = d - (charging ? 18 : 0) - (tagged ? 8 : 0);
          if (score < bestZapScore) {
            bestZapScore = score;
            bestZap = entity;
            bestZapWarden = isWarden;
          }
        }
      };
      if (wardens?.members) {
        for (const w of wardens.members) scanCandidate(w, w.boss ? 'overlord' : 'warden', true);
      }
      if (encounters?.foes) {
        for (const f of encounters.foes) scanCandidate(f, f.kind || f.type, false);
      }
      if (bestTag && this._tagCool <= 0) {
        this._tagCool = OVERWATCH_TAG_CD;
        visorScanner.tagEntity(bestTag.entity, { id: bestTag.id });
        this._flashBeam(this.pos, bestTag.entity.pos, 0x7ef6ff, 0.2);
        onEvent?.('tag', { target: bestTag.entity, id: bestTag.id });
      }
      if (bestZap && this._zapCool <= 0) {
        this._zapCool = OVERWATCH_ZAP_CD;
        const interrupted = (bestZap.charge || 0) > 0.08;
        if (interrupted) bestZap.charge = 0;
        if (interrupted || !bestZapWarden) bestZap.stagger = Math.max(bestZap.stagger || 0, 1.1);
        const reaction = gear?.triggerBreachReaction?.(bestZap, 'arc', bestZapWarden, 18) ?? null;
        if (bestZapWarden) wardens?.damage?.(bestZap, 18, { element: 'arc', crit: interrupted || Boolean(reaction) });
        else encounters?.damage?.(bestZap, 18, { element: 'arc', crit: interrupted || Boolean(reaction) });
        this._flashBeam(this.pos, bestZap.pos, 0x7ef6ff, 0.26);
        fx?.lance?.(this.pos, bestZap.pos, 'turret', 0.9);
        sound?.play?.('wingmanZap', { at: this.pos, ref: 24, gain: 0.72 });
        onEvent?.('zap', { target: bestZap, interrupted, reaction });
      }
      return;
    }

    // --- Protocol 2: AEGIS PULSE (Passive +15% Shield Regen & Emergency +30 Heal Beam)
    if (this.mode === 'aegis' && gear) {
      if (gear.sinceHit > (gear.vitals?.delay ?? 5) && gear.shield < gear.shieldMax) {
        gear.shield = Math.min(gear.shieldMax, gear.shield + dt * (gear.vitals?.regen ?? 24) * 0.15);
      }
      if (gear.shield > 0 && gear.shield < gear.shieldMax * 0.45 && this._healCool <= 0) {
        this._healCool = AEGIS_HEAL_CD;
        const before = gear.shield;
        gear.shield = Math.min(gear.shieldMax, gear.shield + 30);
        if (gear.heat > 0) gear.heat = Math.max(0, gear.heat - 0.4);
        this._v.copy(playerPos).setY(playerPos.y + 1.25);
        this._flashBeam(this.pos, this._v, 0x7fffe0, 0.45);
        sound?.play?.('wingmanHeal', { at: this.pos, ref: 20, gain: 0.85 });
        onEvent?.('heal', { restored: Math.round(gear.shield - before) });
      }
      return;
    }

    // --- Protocol 3: TRACTOR HARVEST (2.5x Magnetic Orb Pull)
    if (this.mode === 'tractor' && encounters?.orbs) {
      let nearestOrb = null;
      let nearestD = TRACTOR_RANGE;
      for (const orb of encounters.orbs) {
        if (!orb.active || !orb.pos) continue;
        const d = orb.pos.distanceTo(playerPos);
        if (d < TRACTOR_RANGE && d > 1.2) {
          this._v.subVectors(playerPos, orb.pos).normalize();
          orb.pos.addScaledVector(this._v, dt * (16 + (TRACTOR_RANGE - d) * 0.65));
          if (d < nearestD) {
            nearestD = d;
            nearestOrb = orb;
          }
        }
      }
      if (nearestOrb && this._beamAge <= 0) {
        this._flashBeam(this.pos, nearestOrb.pos, 0xffd97a, 0.18);
      }
    }
  }

  reset() {
    this._snapped = false;
    this._tagCool = 1.2;
    this._zapCool = 1.5;
    this._healCool = 0;
    this._echoCool = 0;
    this.echoCount = 0;
    this._beamAge = 0;
    this.beam.visible = false;
    this.group.visible = false;
    this.active = false;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh) {
        o.geometry?.dispose?.();
        o.material?.dispose?.();
      }
    });
    this.beam.geometry?.dispose?.();
    this.beamMat?.dispose?.();
    this.group.parent?.remove(this.group);
    this.beam.parent?.remove(this.beam);
  }
}
