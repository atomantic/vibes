// 16-Meter Articulated Roaming First-Choir Siege Colossus World Boss on Serath.
// Strides along an outer-frontier badlands loop clear of Kestrel Outpost and
// surface landmarks (0 dynamic lights — pure Builder toon + emissive accents).
// Features 2 destructible Leg Thermal Vents that force a 10s KNEEL exposing
// the grappleable 2.75x Dorsal Choir Core, plus 3 telegraphed raid attacks:
// Sweeping Plasma Lance, Mortar Barrage, and Seismic Stomp Shockwave.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { clamp, damp } from './util.js';

export const COLOSSUS_MAX_HP = 850;
export const COLOSSUS_VENT_HP = 160;
export const COLOSSUS_CORE_CRIT = 2.75;
export const COLOSSUS_RESPAWN_SECONDS = 240;
export const COLOSSUS_ENGAGE_RADIUS = 66;
export const COLOSSUS_KNEEL_SECONDS = 10.0;

// Outer-frontier scenic canyon loop (>105 m from Kestrel Outpost at (0, 0)).
export const COLOSSUS_PATROL_POINTS = Object.freeze([
  Object.freeze({ x: 148, z: 72 }),
  Object.freeze({ x: 186, z: -26 }),
  Object.freeze({ x: 158, z: -138 }),
  Object.freeze({ x: 108, z: -168 }),
  Object.freeze({ x: 124, z: -48 }),
  Object.freeze({ x: 108, z: 108 }),
]);

const UP = new THREE.Vector3(0, 1, 0);

function enamel(hex, fill = 0.24) {
  return new THREE.MeshLambertMaterial({ color: hex, emissive: hex, emissiveIntensity: fill });
}

function glowMat(hex, opacity = 1) {
  return new THREE.MeshBasicMaterial({
    color: hex,
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity >= 1,
  });
}

function raySphereT(origin, dir, center, radius, maxDist) {
  const ox = origin.x - center.x;
  const oy = origin.y - center.y;
  const oz = origin.z - center.z;
  const b = ox * dir.x + oy * dir.y + oz * dir.z;
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const sq = Math.sqrt(disc);
  let t = -b - sq;
  if (t < 0) t = -b + sq;
  if (t < 0 || t > maxDist) return -1;
  return t;
}

export class SiegeColossus {
  constructor(scene, { ground = () => -1.5, onEvent = null } = {}) {
    this.scene = scene;
    this.ground = ground;
    this.onEvent = onEvent;

    this.curve = new THREE.CatmullRomCurve3(
      COLOSSUS_PATROL_POINTS.map((p) => new THREE.Vector3(p.x, 0, p.z)),
      true,
      'centripetal',
    );
    this.patrolT = 0.08;
    this.pos = new THREE.Vector3();
    this.yaw = 0;

    this.maxHp = COLOSSUS_MAX_HP;
    this.hp = COLOSSUS_MAX_HP;
    this.alive = true;
    this.engaged = false;
    this.phase = 1;
    this.kneeling = false;
    this.kneelTimer = 0;
    this.respawnTimer = 0;
    this.hitFlash = 0;
    this.breachT = 0;
    this.burnT = 0;
    this.cryoT = 0;
    this.voidT = 0;
    this.arcT = 0;
    this.ralliedTarget = null;
    this.lastDist = Infinity;

    // Attack state machine
    this.attackCool = 3.2;
    this.attackKind = null; // 'lance' | 'mortar' | 'stomp'
    this.attackTimer = 0;
    this.attackDur = 0;
    this.attackFired = false;
    this.lanceAngle = 0;
    this.stompRadius = 0;
    this.mortars = Array.from({ length: 3 }, () => ({
      active: false,
      x: 0,
      y: 0,
      z: 0,
      timer: 0,
      detonated: false,
    }));

    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
    this._coreWorld = new THREE.Vector3();
    this._ventWorld = [new THREE.Vector3(), new THREE.Vector3()];

    this._buildMesh();
    this._syncToPatrol(0);
    if (scene) scene.add(this.root);
  }

  _buildMesh() {
    this.root = new THREE.Group();
    this.bodyPivot = new THREE.Group();
    this.root.add(this.bodyPivot);

    const hull = enamel(0x2a233b, 0.24);
    const armor = enamel(0x4b3f63, 0.22);
    const gold = enamel(0xd89d42, 0.28);
    const crimson = glowMat(0xff4268);
    const amber = glowMat(0xffcf66);

    // Towering sculpted carapace torso (10..16 m high)
    const torsoBuilder = new Builder();
    torsoBuilder.box(6.8, 5.4, 7.6, hull, 0, 10.6, 0);
    torsoBuilder.box(8.4, 2.2, 5.8, armor, 0, 12.2, 0.4);
    torsoBuilder.box(5.0, 2.4, 6.2, gold, 0, 14.2, -0.3);
    // Tri-horn First-Choir Siege Crown
    for (const side of [-1, 0, 1]) {
      torsoBuilder.cyl(0.28, 0.72, side === 0 ? 4.4 : 3.4, 6, gold, side * 2.2, 16.0, side === 0 ? 1.4 : -0.6, {
        rotZ: -side * 0.26,
        rotX: side === 0 ? 0.22 : -0.14,
      });
    }
    // Glowing cyclops visor slit
    torsoBuilder.box(4.8, 0.65, 0.5, crimson, 0, 11.4, 3.85, { ink: false });
    // Shoulder mortar pods
    for (const side of [-1, 1]) {
      torsoBuilder.box(2.2, 2.6, 3.6, armor, side * 4.8, 13.4, -0.8);
      torsoBuilder.cyl(0.65, 0.85, 1.8, 8, amber, side * 4.8, 15.1, -0.8, { ink: false });
    }
    this.torsoGroup = new THREE.Group();
    torsoBuilder.finish(this.torsoGroup);
    this.bodyPivot.add(this.torsoGroup);

    // Dorsal Choir Core (exposed 2.75x crit weakpoint + grapple anchor)
    this.coreGroup = new THREE.Group();
    this.coreGroup.position.set(0, 15.6, -1.6);
    this.coreMat = new THREE.MeshBasicMaterial({ color: 0xffdf7a });
    const coreGem = new THREE.Mesh(new THREE.OctahedronGeometry(1.45, 1), this.coreMat);
    const coreRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.15, 0.16, 6, 22),
      new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.78 }),
    );
    coreRing.rotation.x = Math.PI / 2;
    this.coreGroup.add(coreGem, coreRing);
    this.coreGroup.traverse((o) => o.layers.set(1));
    this.bodyPivot.add(this.coreGroup);
    this.coreRing = coreRing;

    // Articulated left/right strider legs + destructible Leg Thermal Vents
    this.legs = [];
    this.vents = [];
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const hip = new THREE.Group();
      hip.position.set(side * 3.8, 8.6, 0);
      const legBuilder = new Builder();
      legBuilder.box(1.9, 5.0, 2.4, armor, 0, -2.4, 0.5, { rotX: -0.18 });
      legBuilder.box(1.5, 5.2, 2.0, hull, 0, -6.4, -0.3, { rotX: 0.14 });
      legBuilder.box(2.8, 1.1, 3.8, gold, 0, -8.3, 0.4);
      const legMesh = new THREE.Group();
      legBuilder.finish(legMesh);
      hip.add(legMesh);

      // Leg Thermal Vent cylinder (glows amber; cracks & turns smoky slate when broken)
      const ventMat = new THREE.MeshBasicMaterial({ color: 0xffb84d });
      const ventMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.92, 2.4, 10), ventMat);
      ventMesh.position.set(side * 1.15, -3.9, 0.85);
      ventMesh.rotation.z = side * 0.25;
      ventMesh.layers.set(1);
      hip.add(ventMesh);

      this.bodyPivot.add(hip);
      this.legs.push({ hip, side });
      this.vents.push({
        index: i,
        mesh: ventMesh,
        mat: ventMat,
        hp: COLOSSUS_VENT_HP,
        maxHp: COLOSSUS_VENT_HP,
        alive: true,
        localOffset: new THREE.Vector3(side * 4.95, 4.7, 0.85),
      });
    }

    // Telegraphed Sweeping Plasma Lance Beam
    this.lanceMat = new THREE.MeshBasicMaterial({
      color: 0xff3b5c,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.lanceMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.72, 1, 8, 1, true), this.lanceMat);
    this.lanceMesh.layers.set(1);
    this.lanceMesh.visible = false;
    this.lanceMesh.frustumCulled = false;
    this.root.add(this.lanceMesh);

    // Telegraphed Seismic Stomp Ring (world-space positioned inside root)
    this.stompMat = new THREE.MeshBasicMaterial({
      color: 0xffa642,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.stompRing = new THREE.Mesh(new THREE.RingGeometry(0.84, 1.0, 32), this.stompMat);
    this.stompRing.rotation.x = -Math.PI / 2;
    this.stompRing.layers.set(1);
    this.stompRing.visible = false;
    this.root.add(this.stompRing);

    // 3 Pooled Mortar Impact Rings (world-space positioned on scene or adjusted relative to root)
    this.mortarMeshes = this.mortars.map(() => {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff5470,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.65, 1.0, 24), mat);
      ring.rotation.x = -Math.PI / 2;
      ring.layers.set(1);
      ring.visible = false;
      this.root.add(ring);
      return { ring, mat };
    });
  }

  _syncToPatrol(t = 0) {
    const pt = this.curve.getPointAt(this.patrolT % 1);
    const ahead = this.curve.getPointAt((this.patrolT + 0.015) % 1);
    const gy = this.ground(pt.x, pt.z);
    this.pos.set(pt.x, gy, pt.z);
    this.yaw = Math.atan2(ahead.x - pt.x, ahead.z - pt.z);
    this.root.position.copy(this.pos);
    this.bodyPivot.rotation.set(0, this.yaw, 0);
    this._updateHitCenters(t);
  }

  _updateHitCenters(t) {
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const kneelDrop = this.kneeling ? 4.4 : 0;
    this._coreWorld.set(
      this.pos.x + (-1.6 * sy),
      this.pos.y + 15.6 - kneelDrop,
      this.pos.z + (-1.6 * cy),
    );
    for (let i = 0; i < 2; i++) {
      const off = this.vents[i].localOffset;
      const wx = off.x * cy + off.z * sy;
      const wz = -off.x * sy + off.z * cy;
      this._ventWorld[i].set(this.pos.x + wx, this.pos.y + off.y - kneelDrop * 0.5, this.pos.z + wz);
    }
    this.coreRing.rotation.z = t * 1.4;
  }

  get corePos() {
    return this._coreWorld;
  }

  get ventsAlive() {
    return this.vents.reduce((n, v) => n + (v.alive ? 1 : 0), 0);
  }

  reset() {
    this.patrolT = 0.08;
    this.hp = this.maxHp;
    this.alive = true;
    this.engaged = false;
    this.phase = 1;
    this.kneeling = false;
    this.kneelTimer = 0;
    this.respawnTimer = 0;
    this.hitFlash = 0;
    this.breachT = this.burnT = this.cryoT = this.voidT = this.arcT = 0;
    this.ralliedTarget = null;
    this.attackCool = 3.2;
    this.attackKind = null;
    this.attackTimer = 0;
    this.lanceMesh.visible = false;
    this.stompRing.visible = false;
    for (let i = 0; i < this.mortars.length; i++) {
      this.mortars[i].active = false;
      this.mortarMeshes[i].ring.visible = false;
    }
    for (const v of this.vents) {
      v.hp = v.maxHp;
      v.alive = true;
      v.mat.color.setHex(0xffb84d);
    }
    this.root.visible = true;
    this.bodyPivot.position.y = 0;
    this._syncToPatrol(0);
  }

  rallyTo(x, z) {
    if (!this.alive) this.reset();
    // Stay outside Kestrel apron safe radius (>72 m from origin) so it never stomps the outpost pad
    const distOrigin = Math.hypot(x, z);
    let tx = x;
    let tz = z;
    if (distOrigin < 78) {
      const a = Math.atan2(z || 1, x || 1);
      tx = Math.cos(a) * 86;
      tz = Math.sin(a) * 86;
    }
    this.ralliedTarget = { x: tx, z: tz };
    this.engaged = true;
    this.onEvent?.('colossusRally', { pos: this.pos.clone(), target: this.ralliedTarget });
  }

  rayHit(origin, dir, maxDist = 140) {
    if (!this.alive) return null;
    let best = null;
    // 1. Dorsal Choir Core (highest priority weakpoint)
    const coreT = raySphereT(origin, dir, this._coreWorld, this.kneeling ? 3.2 : 2.3, maxDist);
    if (coreT >= 0) best = { dist: coreT, part: 'core', crit: true, pos: this._coreWorld.clone() };

    // 2. Active Leg Thermal Vents
    for (let i = 0; i < 2; i++) {
      if (!this.vents[i].alive) continue;
      const vt = raySphereT(origin, dir, this._ventWorld[i], 2.25, maxDist);
      if (vt >= 0 && (!best || vt < best.dist)) {
        best = { dist: vt, part: 'vent', ventIdx: i, crit: true, pos: this._ventWorld[i].clone() };
      }
    }

    // 3. Main Torso & Chassis
    const torsoCenter = this._v.set(this.pos.x, this.pos.y + (this.kneeling ? 6.8 : 10.6), this.pos.z);
    const bodyT = raySphereT(origin, dir, torsoCenter, 5.4, maxDist);
    if (bodyT >= 0 && (!best || bodyT < best.dist)) {
      best = { dist: bodyT, part: 'hull', crit: false, pos: torsoCenter.clone() };
    }
    return best;
  }

  damage(amount, { part = 'hull', ventIdx = -1, element = null, breached = false } = {}) {
    if (!this.alive || !(amount > 0)) return { hit: false, dmg: 0, killed: false, ventBroken: false, knelt: false };
    this.engaged = true;
    this.hitFlash = 0.22;

    if (element === 'solar') this.burnT = Math.max(this.burnT, 4.5);
    else if (element === 'cryo') this.cryoT = Math.max(this.cryoT, 4.5);
    else if (element === 'void') this.voidT = Math.max(this.voidT, 5.0);
    else if (element === 'arc') this.arcT = Math.max(this.arcT, 4.0);
    if (breached) this.breachT = Math.max(this.breachT, 7.0);

    const breachMul = this.breachT > 0 ? 1.32 : 1;
    const voidMul = this.voidT > 0 ? 1.2 : 1;
    let mult = 1;
    let ventBroken = false;
    let knelt = false;

    if (part === 'core') {
      mult = this.kneeling ? COLOSSUS_CORE_CRIT : 1.75;
    } else if (part === 'vent' && ventIdx >= 0 && ventIdx < 2 && this.vents[ventIdx].alive) {
      mult = 1.5;
      const v = this.vents[ventIdx];
      v.hp = Math.max(0, v.hp - amount * breachMul);
      if (v.hp <= 0) {
        v.alive = false;
        v.mat.color.setHex(0x3b344a);
        ventBroken = true;
        this.onEvent?.('colossusVentBreak', { ventIdx, remaining: this.ventsAlive, pos: this._ventWorld[ventIdx].clone() });
        if (this.ventsAlive === 0 && !this.kneeling) {
          this.kneeling = true;
          this.kneelTimer = COLOSSUS_KNEEL_SECONDS;
          this.attackKind = null;
          this.lanceMesh.visible = false;
          knelt = true;
          this.onEvent?.('colossusKneel', { pos: this.pos.clone(), duration: COLOSSUS_KNEEL_SECONDS });
        }
      }
    } else {
      mult = this.kneeling ? 1.05 : 0.65;
    }

    const dealt = Math.max(1, Math.round(amount * mult * breachMul * voidMul));
    this.hp = Math.max(0, this.hp - dealt);

    const hpFrac = this.hp / this.maxHp;
    const nextPhase = hpFrac <= 0.34 ? 3 : hpFrac <= 0.68 ? 2 : 1;
    if (nextPhase > this.phase) {
      this.phase = nextPhase;
      this.onEvent?.('colossusPhase', { phase: this.phase, hp: this.hp, pos: this.pos.clone() });
    }

    if (this.hp <= 0) {
      this.alive = false;
      this.engaged = false;
      this.kneeling = false;
      this.attackKind = null;
      this.lanceMesh.visible = false;
      this.stompRing.visible = false;
      for (let i = 0; i < this.mortars.length; i++) {
        this.mortars[i].active = false;
        this.mortarMeshes[i].ring.visible = false;
      }
      this.root.visible = false;
      this.respawnTimer = COLOSSUS_RESPAWN_SECONDS;
      this.onEvent?.('colossusDown', { pos: this.pos.clone(), reward: { sungold: 48, beryl: 24, core: 4 } });
      return { hit: true, dmg: dealt, crit: part === 'core' || part === 'vent', killed: true, ventBroken, knelt };
    }

    return { hit: true, dmg: dealt, crit: part === 'core' || part === 'vent', killed: false, ventBroken, knelt };
  }

  hudState() {
    return {
      alive: this.alive,
      engaged: this.alive && this.engaged,
      name: 'FIRST-CHOIR SIEGE COLOSSUS',
      hp: this.hp,
      maxHp: this.maxHp,
      phase: this.phase,
      kneeling: this.kneeling,
      kneelTimer: this.kneelTimer,
      ventsAlive: this.ventsAlive,
      dist: this.lastDist,
      pos: this.pos,
    };
  }

  update(dt, t, { visible = true, playerPos = null, playerAirborne = false, wantedTier = 0, onAttackHit = null } = {}) {
    if (!visible) {
      this.root.visible = false;
      return;
    }
    if (!this.alive) {
      this.root.visible = false;
      if (dt > 0) {
        this.respawnTimer = Math.max(0, this.respawnTimer - dt);
        if (this.respawnTimer <= 0) this.reset();
      }
      return;
    }
    this.root.visible = true;
    if (dt <= 0) return;

    // Status timers
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt);
    if (this.breachT > 0) this.breachT = Math.max(0, this.breachT - dt);
    if (this.cryoT > 0) this.cryoT = Math.max(0, this.cryoT - dt);
    if (this.voidT > 0) this.voidT = Math.max(0, this.voidT - dt);
    if (this.arcT > 0) this.arcT = Math.max(0, this.arcT - dt);
    if (this.burnT > 0) {
      this.burnT = Math.max(0, this.burnT - dt);
      this.hp = Math.max(1, this.hp - 6 * dt);
    }

    const cryoSlow = this.cryoT > 0 ? 0.62 : 1;
    const dist = playerPos ? Math.hypot(playerPos.x - this.pos.x, playerPos.z - this.pos.z) : Infinity;
    this.lastDist = dist;

    if (wantedTier >= 5 && playerPos && !this.ralliedTarget) {
      this.rallyTo(playerPos.x, playerPos.z);
    }

    if (dist < COLOSSUS_ENGAGE_RADIUS) {
      this.engaged = true;
    } else if (dist > COLOSSUS_ENGAGE_RADIUS + 46 && !this.ralliedTarget) {
      this.engaged = false;
    }

    // Kneel recovery & vent regeneration
    if (this.kneeling) {
      this.kneelTimer = Math.max(0, this.kneelTimer - dt);
      this.bodyPivot.position.y = damp(this.bodyPivot.position.y, -4.2, 6, dt);
      this.coreMat.color.setHex(Math.sin(t * 14) > 0 ? 0xfff6c2 : 0xffb84d);
      if (this.kneelTimer <= 0) {
        this.kneeling = false;
        for (const v of this.vents) {
          v.hp = Math.round(COLOSSUS_VENT_HP * 0.75);
          v.alive = true;
          v.mat.color.setHex(0xffb84d);
        }
      }
      this._updateHitCenters(t);
      return;
    }
    this.bodyPivot.position.y = damp(this.bodyPivot.position.y, 0, 5, dt);

    // Movement: stride toward rallied target or along outer canyon circuit
    let moving = false;
    if (this.ralliedTarget) {
      const dx = this.ralliedTarget.x - this.pos.x;
      const dz = this.ralliedTarget.z - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 26) {
        const spd = 7.8 * cryoSlow;
        this.pos.x += (dx / d) * spd * dt;
        this.pos.z += (dz / d) * spd * dt;
        this.pos.y = this.ground(this.pos.x, this.pos.z);
        this.yaw = Math.atan2(dx, dz);
        moving = true;
      } else {
        this.ralliedTarget = null;
      }
    } else if (!this.engaged || dist > 38) {
      const speedMul = (this.phase >= 3 ? 1.25 : 1.0) * cryoSlow;
      this.patrolT = (this.patrolT + 0.0046 * speedMul * dt) % 1;
      this._syncToPatrol(t);
      moving = true;
    }

    if (this.engaged && playerPos) {
      const targetYaw = Math.atan2(playerPos.x - this.pos.x, playerPos.z - this.pos.z);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += clamp(diff, -1.3 * dt, 1.3 * dt);
    }

    this.root.position.copy(this.pos);
    this.bodyPivot.rotation.set(0, this.yaw, 0);

    // Procedural heavy strider leg gait
    const gait = moving ? Math.sin(t * 2.6 * cryoSlow) * 0.42 : 0;
    this.legs[0].hip.rotation.x = damp(this.legs[0].hip.rotation.x, gait, 8, dt);
    this.legs[1].hip.rotation.x = damp(this.legs[1].hip.rotation.x, -gait, 8, dt);
    this.bodyPivot.position.y = damp(this.bodyPivot.position.y, Math.abs(gait) * 0.55, 8, dt);
    this.torsoGroup.scale.setScalar(this.hitFlash > 0 ? 1.025 : 1);

    this._updateHitCenters(t);

    // Combat attacks when engaged
    if (!this.engaged || !playerPos) {
      this.lanceMesh.visible = false;
      this.stompRing.visible = false;
      for (let i = 0; i < this.mortars.length; i++) {
        this.mortars[i].active = false;
        this.mortarMeshes[i].ring.visible = false;
      }
      return;
    }

    // Active attack execution
    if (this.attackKind) {
      this.attackTimer += dt * cryoSlow;
      if (this.attackKind === 'stomp') {
        const u = clamp(this.attackTimer / this.attackDur, 0, 1);
        const rad = 4 + u * 26;
        this.stompRing.visible = true;
        this.stompRing.position.set(0, 0.35, 0);
        this.stompRing.scale.setScalar(rad);
        this.stompMat.opacity = (1 - u) * 0.85;
        if (!this.attackFired && Math.abs(dist - rad) < 3.0 && !playerAirborne) {
          this.attackFired = true;
          onAttackHit?.({ kind: 'stomp', dmg: 26 + this.phase * 4, pos: this.pos.clone() });
        }
        if (this.attackTimer >= this.attackDur) {
          this.attackKind = null;
          this.stompRing.visible = false;
          this.attackCool = Math.max(2.1, 3.8 - this.phase * 0.45);
        }
      } else if (this.attackKind === 'lance') {
        const telegraphDur = 0.95;
        const activeDur = 1.35;
        const total = telegraphDur + activeDur;
        const sweep = clamp((this.attackTimer - telegraphDur) / activeDur, 0, 1);
        const firing = this.attackTimer >= telegraphDur;
        const ang = this.lanceAngle + (sweep - 0.5) * 1.1;
        const len = 56;
        const ex = Math.sin(ang) * len;
        const ez = Math.cos(ang) * len;
        this.lanceMesh.visible = true;
        this._v.set(ex, -9.8, ez);
        const beamLen = this._v.length();
        this.lanceMesh.position.set(ex * 0.5, 11.2 - 4.9, ez * 0.5);
        this.lanceMesh.quaternion.setFromUnitVectors(UP, this._v.normalize());
        const w = firing ? 1.0 + Math.sin(t * 36) * 0.2 : 0.25;
        this.lanceMesh.scale.set(w, beamLen, w);
        this.lanceMat.opacity = firing ? 0.9 : 0.38;
        if (firing && !this.attackFired && !playerAirborne && dist < len) {
          const pAng = Math.atan2(playerPos.x - this.pos.x, playerPos.z - this.pos.z);
          let aDiff = Math.abs(pAng - ang);
          if (aDiff > Math.PI) aDiff = Math.PI * 2 - aDiff;
          if (aDiff < 0.085) {
            this.attackFired = true;
            onAttackHit?.({ kind: 'lance', dmg: 28 + this.phase * 5, pos: playerPos.clone() });
          }
        }
        if (this.attackTimer >= total) {
          this.attackKind = null;
          this.lanceMesh.visible = false;
          this.attackCool = Math.max(2.2, 4.0 - this.phase * 0.5);
        }
      } else if (this.attackKind === 'mortar') {
        let anyLeft = false;
        for (let i = 0; i < this.mortars.length; i++) {
          const m = this.mortars[i];
          const mm = this.mortarMeshes[i];
          if (!m.active) { mm.ring.visible = false; continue; }
          m.timer -= dt * cryoSlow;
          mm.ring.visible = true;
          mm.ring.position.set(m.x - this.pos.x, m.y - this.pos.y + 0.3, m.z - this.pos.z);
          const u = clamp(1 - m.timer / 1.55, 0, 1);
          mm.ring.scale.setScalar(2.4 + u * 3.8);
          mm.mat.opacity = 0.45 + 0.45 * u;
          if (m.timer <= 0 && !m.detonated) {
            m.detonated = true;
            m.active = false;
            mm.ring.visible = false;
            const pd = Math.hypot(playerPos.x - m.x, playerPos.z - m.z);
            if (pd < 6.4) {
              onAttackHit?.({ kind: 'mortar', dmg: 22 + this.phase * 4, pos: new THREE.Vector3(m.x, m.y, m.z) });
            }
            this.onEvent?.('colossusMortarImpact', { pos: new THREE.Vector3(m.x, m.y, m.z) });
          } else {
            anyLeft = true;
          }
        }
        if (!anyLeft) {
          this.attackKind = null;
          this.attackCool = Math.max(2.4, 4.2 - this.phase * 0.5);
        }
      }
      return;
    }

    // Choose next attack
    this.attackCool -= dt * cryoSlow;
    if (this.attackCool <= 0) {
      this.attackTimer = 0;
      this.attackFired = false;
      if (dist < 22) {
        this.attackKind = 'stomp';
        this.attackDur = 1.25;
        this.onEvent?.('colossusTelegraph', { kind: 'stomp', pos: this.pos.clone() });
      } else if (this.phase >= 2 && (Math.floor(t) % 2 === 0)) {
        this.attackKind = 'mortar';
        for (let i = 0; i < this.mortars.length; i++) {
          const ang = (i * Math.PI * 2) / 3 + t * 0.7;
          const offR = i === 0 ? 1.5 : 7.5;
          const mx = playerPos.x + Math.cos(ang) * offR;
          const mz = playerPos.z + Math.sin(ang) * offR;
          this.mortars[i].active = true;
          this.mortars[i].detonated = false;
          this.mortars[i].x = mx;
          this.mortars[i].z = mz;
          this.mortars[i].y = this.ground(mx, mz);
          this.mortars[i].timer = 1.35 + i * 0.25;
        }
        this.onEvent?.('colossusTelegraph', { kind: 'mortar', pos: this.pos.clone() });
      } else {
        this.attackKind = 'lance';
        this.lanceAngle = Math.atan2(playerPos.x - this.pos.x, playerPos.z - this.pos.z);
        this.onEvent?.('colossusTelegraph', { kind: 'lance', pos: this.pos.clone() });
      }
    }
  }

  dispose() {
    this.root.removeFromParent();
    const assets = new Set();
    this.root.traverse((o) => {
      if (o.geometry) assets.add(o.geometry);
      if (o.material) assets.add(o.material);
    });
    for (const a of assets) a.dispose();
  }
}
