// No Man's Sky-inspired Bonded Meadow Glimmer Companion on Serath:
// An articulated bioluminescent fox-sprite that trots beside the player across
// Serath terrain, periodically senses nearby crystals/deposits/events with a
// pulsing harmonic trail ring, warns of approaching Sentinel Patrols, and grants
// Harmonic Luck (+25% harvest yield & +15% shield regen for 45 s) when petted!
// Zero dynamic lights; pure Three.js with clean dispose().
import * as THREE from 'three';
import {
  COMPANION_VARIANTS, COMPANION_VARIANT_IDS, COMPANION_BY_ID, readCompanion,
} from './worldData.js';

export { COMPANION_VARIANTS, COMPANION_VARIANT_IDS, COMPANION_BY_ID, readCompanion };
export const LUCK_DURATION = 45;

export class GlimmerCompanion {
  constructor(scene, { ground = () => 0, onSenseFind = null, onThreatWarn = null } = {}) {
    this.scene = scene;
    this.ground = ground;
    this.onSenseFind = onSenseFind;
    this.onThreatWarn = onThreatWarn;

    this.active = false;
    this.variant = 'amber';
    this.pos = new THREE.Vector3(0, 0, -35);
    this.yaw = 0;
    this.speed = 0;
    this.hopPhase = 0;
    this.petAnim = 0;
    this.luckTimer = 0;
    this._senseCool = 4.5;
    this._warnCool = 0;
    this._pingAge = -1;
    this._pingOrigin = new THREE.Vector3();
    this._placed = false;

    this.group = new THREE.Group();
    this.group.visible = false;

    this.bodyMat = new THREE.MeshBasicMaterial({ color: COMPANION_BY_ID.amber.body });
    this.earMat = new THREE.MeshBasicMaterial({ color: COMPANION_BY_ID.amber.ear });
    this.glowMat = new THREE.MeshBasicMaterial({ color: COMPANION_BY_ID.amber.glow, fog: false });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x161224 });

    // Articulated Moebius Glimmer Fox-Sprite rig
    this.rig = new THREE.Group();
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.42, 4, 8), this.bodyMat);
    torso.rotation.x = Math.PI / 2;
    torso.position.set(0, 0.42, 0);

    this.head = new THREE.Group();
    this.head.position.set(0, 0.58, 0.34);
    const skull = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 1), this.bodyMat);
    skull.scale.set(1.0, 0.9, 1.15);
    const snout = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.24, 6), this.earMat);
    snout.rotation.x = Math.PI / 2;
    snout.position.set(0, -0.04, 0.22);
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), eyeMat);
    eyeL.position.set(-0.1, 0.03, 0.17);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.1;

    this.earL = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.28, 5), this.earMat);
    this.earL.position.set(-0.13, 0.24, -0.02);
    this.earL.rotation.z = 0.26;
    this.earR = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.28, 5), this.earMat);
    this.earR.position.set(0.13, 0.24, -0.02);
    this.earR.rotation.z = -0.26;

    const crest = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), this.glowMat);
    crest.position.set(0, 0.22, 0.06);
    crest.layers.set(1);

    this.head.add(skull, snout, eyeL, eyeR, this.earL, this.earR, crest);

    // Wagging glowing lantern tail
    this.tail = new THREE.Group();
    this.tail.position.set(0, 0.44, -0.34);
    const tailStem = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.56, 6), this.earMat);
    tailStem.rotation.x = -Math.PI * 0.36;
    tailStem.position.set(0, 0.14, -0.22);
    const tailOrb = new THREE.Mesh(new THREE.OctahedronGeometry(0.13, 0), this.glowMat);
    tailOrb.position.set(0, 0.3, -0.44);
    tailOrb.layers.set(1);
    this.tail.add(tailStem, tailOrb);

    // Four slender agile legs
    const legGeo = new THREE.CylinderGeometry(0.045, 0.032, 0.34, 6);
    this.legs = [
      [-0.14, 0.17, 0.2],
      [0.14, 0.17, 0.2],
      [-0.14, 0.17, -0.2],
      [0.14, 0.17, -0.2],
    ].map(([lx, ly, lz]) => {
      const m = new THREE.Mesh(legGeo, this.earMat);
      m.position.set(lx, ly, lz);
      return m;
    });

    this.rig.add(torso, this.head, this.tail, ...this.legs);
    this.group.add(this.rig);

    // Expanding Harmonic Sense / Pet Joy halo ring (layer 1, zero lights)
    this.pingMat = new THREE.MeshBasicMaterial({
      color: 0xffe488, transparent: true, opacity: 0, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.pingRing = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.055, 6, 26), this.pingMat);
    this.pingRing.rotation.x = Math.PI / 2;
    this.pingRing.visible = false;
    this.pingRing.layers.set(1);
    this.group.add(this.pingRing);

    scene?.add(this.group);
  }

  get hasLuck() { return this.luckTimer > 0; }
  get yieldMul() { return this.luckTimer > 0 ? 1.25 : 1.0; }
  get shieldRegenMul() { return this.luckTimer > 0 ? 1.15 : 1.0; }

  setState({ active = false, variant = 'amber', snapNear = null } = {}) {
    this.active = Boolean(active);
    const v = COMPANION_BY_ID[variant] || COMPANION_BY_ID.amber;
    this.variant = v.id;
    this.bodyMat.color.setHex(v.body);
    this.earMat.color.setHex(v.ear);
    this.glowMat.color.setHex(v.glow);
    if (!this.active) {
      this.group.visible = false;
      return;
    }
    if (snapNear || !this._placed) {
      const base = snapNear || this.pos;
      const sx = base.x + 2.6;
      const sz = base.z + 2.2;
      this.pos.set(sx, this.ground(sx, sz), sz);
      this._placed = true;
    }
  }

  pet() {
    if (!this.active) return false;
    this.petAnim = 1.0;
    this.luckTimer = LUCK_DURATION;
    this._pingAge = 0;
    this._pingOrigin.copy(this.pos);
    this.pingRing.visible = true;
    return true;
  }

  isNearPlayer(playerPos, maxDist = 4.2) {
    if (!this.active || !this.group.visible || !playerPos) return false;
    return Math.hypot(this.pos.x - playerPos.x, this.pos.z - playerPos.z) <= maxDist;
  }

  update(dt, t, { visible = true, playerPos = null, playerYaw = 0, deposits = null, patrols = null, worldEvents = null } = {}) {
    if (this.luckTimer > 0 && dt > 0) this.luckTimer = Math.max(0, this.luckTimer - dt);
    const show = Boolean(visible && this.active && playerPos);
    this.group.visible = show;
    if (!show || dt <= 0) return;

    // Teleport gently beside player if separated by fast-travel or vehicle sprint
    const rawDist = Math.hypot(playerPos.x - this.pos.x, playerPos.z - this.pos.z);
    if (!this._placed || rawDist > 36) {
      const offX = Math.cos(playerYaw) * 2.8;
      const offZ = -Math.sin(playerYaw) * 2.8;
      this.pos.set(playerPos.x + offX, this.ground(playerPos.x + offX, playerPos.z + offZ), playerPos.z + offZ);
      this._placed = true;
    }

    // Target a playful side-flank position 3.0 m from the player
    const goalX = playerPos.x + Math.cos(playerYaw + 0.35) * 3.0;
    const goalZ = playerPos.z - Math.sin(playerYaw + 0.35) * 3.0;
    const dx = goalX - this.pos.x;
    const dz = goalZ - this.pos.z;
    const d = Math.hypot(dx, dz);

    if (d > 1.1) {
      const desiredSpd = Math.min(13.5, 3.2 + d * 1.15);
      this.speed += (desiredSpd - this.speed) * Math.min(1, dt * 6);
      const step = Math.min(d, this.speed * dt);
      this.pos.x += (dx / d) * step;
      this.pos.z += (dz / d) * step;
      this.yaw = Math.atan2(dx, dz);
      this.hopPhase += dt * (7.5 + this.speed * 0.7);
    } else {
      this.speed *= Math.max(0, 1 - dt * 8);
      this.hopPhase += dt * 1.6;
    }

    const gy = this.ground(this.pos.x, this.pos.z);
    this.pos.y = gy;

    // Joyful vertical hop when petted, or gentle trot bounce
    let hopY = this.speed > 0.6 ? Math.abs(Math.sin(this.hopPhase)) * 0.24 : 0;
    if (this.petAnim > 0) {
      this.petAnim = Math.max(0, this.petAnim - dt * 1.35);
      hopY += Math.sin(this.petAnim * Math.PI) * 0.95;
    }

    this.rig.position.set(this.pos.x, gy + hopY, this.pos.z);
    this.rig.rotation.y = this.yaw;
    this.tail.rotation.y = Math.sin(t * (this.petAnim > 0 ? 18 : 6.5)) * 0.45;
    this.head.rotation.z = Math.sin(t * 2.1) * 0.12;
    this.earL.rotation.x = Math.sin(t * 3.4) * 0.14;
    this.earR.rotation.x = Math.cos(t * 3.1) * 0.14;
    const stride = this.speed > 0.6 ? Math.sin(this.hopPhase) * 0.48 : 0;
    this.legs[0].rotation.x = stride;
    this.legs[1].rotation.x = -stride;
    this.legs[2].rotation.x = -stride;
    this.legs[3].rotation.x = stride;

    // Animate expanding harmonic sense / joy halo ring
    if (this._pingAge >= 0) {
      this._pingAge += dt;
      const u = Math.min(1, this._pingAge / 1.15);
      this.pingRing.visible = u < 1;
      this.pingRing.position.set(this._pingOrigin.x, this._pingOrigin.y + 0.35 + u * 0.4, this._pingOrigin.z);
      this.pingRing.scale.setScalar(1 + u * 9.5);
      this.pingMat.opacity = (1 - u) * (1 - u) * 0.75;
      if (u >= 1) this._pingAge = -1;
    }

    // Early Threat Warning when a Sentinel Patrol nears within 40 m
    if (this._warnCool > 0) this._warnCool = Math.max(0, this._warnCool - dt);
    if (this._warnCool <= 0 && patrols?.drones?.length) {
      for (const drone of patrols.drones) {
        if (!drone || drone.dead || !drone.pos) continue;
        const dd = Math.hypot(drone.pos.x - playerPos.x, drone.pos.z - playerPos.z);
        if (dd <= 40) {
          this._warnCool = 14;
          this.onThreatWarn?.({ dist: Math.round(dd), pos: drone.pos.clone() });
          break;
        }
      }
    }

    // Harmonic Sense Pulse every 11 s: points out nearest unmined rich deposit or active world event
    this._senseCool -= dt;
    if (this._senseCool <= 0) {
      this._senseCool = 11;
      let best = null;
      let bestD = 55;
      const evPos = worldEvents?.activePos || worldEvents?.beaconPos;
      if (evPos) {
        const ed = Math.hypot(evPos.x - this.pos.x, evPos.z - this.pos.z);
        if (ed < bestD) { bestD = ed; best = { label: 'World Event', pos: evPos.clone(), dist: Math.round(ed) }; }
      }
      const list = deposits?.list ?? (Array.isArray(deposits) ? deposits : null);
      if (list) {
        for (const dep of list) {
          if ((dep.left ?? 1) <= 0) continue;
          const dd = Math.hypot(dep.x - this.pos.x, dep.z - this.pos.z);
          if (dd < bestD) {
            bestD = dd;
            best = { label: dep.item === 'sungold' ? 'Sungold Lode' : 'Crystal Deposit', pos: new THREE.Vector3(dep.x, this.ground(dep.x, dep.z), dep.z), dist: Math.round(dd) };
          }
        }
      }
      if (best) {
        this._pingAge = 0;
        this._pingOrigin.copy(this.pos);
        this.pingRing.visible = true;
        this.onSenseFind?.(best);
      }
    }
  }

  dispose() {
    const seen = new Set();
    this.group.traverse((o) => {
      if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); }
      if (o.material && !seen.has(o.material)) { seen.add(o.material); o.material.dispose(); }
    });
    this.group.removeFromParent();
  }
}
