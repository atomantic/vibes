// Orbital pulse cannon & crystalline asteroid harvesting for the Ibis-7 shuttle.
// Pure Three.js + pack/event callbacks so Node unit tests exercise the full
// targeting, projectile sweep, asteroid fracture and harvest loop without a DOM.
import * as THREE from 'three';
import { segSphereHit, updateOrientedInstances, updateExpandingRings } from './spaceUtil.js';

const BOLT_MAX = 42;
const BOLT_SPEED = 520;
const BOLT_LIFE = 0.9;
const FIRE_CADENCE = 0.19;
const MISSILE_MAX = 16;
const MISSILE_SPEED = 330;
const MISSILE_LIFE = 2.6;
const MISSILE_COOLDOWN = 4.5;
const TARGET_RANGE = 360;
const SHARD_MAX = 96;
const RING_MAX = 10;
const VOLATILE_RADIUS = 68;
const EMP_COOLDOWN = 18;
const EMP_RADIUS = 165;
const UP = new THREE.Vector3(0, 1, 0);
const ROCK_COLOR = new THREE.Color(0xc3b6d6);
const DEFAULT_YIELD = { ferrite: 6 };

export class SpaceMiner {
  constructor(scene, { space, combat = null, pack = null, onEvent = null, onHarvest = null } = {}) {
    this.scene = scene;
    this.space = space;
    this.combat = combat;
    this.pack = pack;
    this.onEvent = onEvent;
    this.onHarvest = onHarvest;

    this.target = null;
    this.shipSpec = null;
    this.weapon = 'cannon'; // 'cannon' (Twin Pulse Cannons) | 'beam' (Phase Mining Laser)
    this.beamHeat = 0;
    this.beamOverheated = false;
    this.beamOverclock = 0;
    this.crackedCount = 0;
    this._crackedActive = 0;
    this._hasHitFlash = false;
    this._hasBolts = false;
    this._hasMissiles = false;
    this._hasShards = false;
    this._hasRings = false;
    this._cool = 0;
    this._beamTick = 0;
    this._missileCool = 0;
    this._empCool = 0;
    this._empWave = null; // { age, dur, pos }
    this._boltIdx = 0;
    this._missileIdx = 0;
    this._shardIdx = 0;
    this._ringIdx = 0;

    this._bolts = Array.from({ length: BOLT_MAX }, () => ({
      life: 0,
      pos: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      speed: BOLT_SPEED,
      dmg: 1,
      shieldDmgMul: 1,
      cryoSec: 0,
      hitShield: 0,
    }));
    this._missiles = Array.from({ length: MISSILE_MAX }, () => ({
      life: 0,
      pos: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      target: null,
      dmg: 3,
      shieldDmgMul: 1,
      shatterMul: 1,
    }));
    this._shards = Array.from({ length: SHARD_MAX }, () => ({
      life: 0,
      maxLife: 1,
      size: 1,
      home: false,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
    }));
    this._rings = Array.from({ length: RING_MAX }, () => ({
      life: 0,
      maxLife: 0.55,
      radius: 10,
      pos: new THREE.Vector3(),
    }));

    const boltGeo = new THREE.CylinderGeometry(0.24, 0.24, 5.2, 6);
    const boltMat = new THREE.MeshBasicMaterial({ color: 0x8ef4ff, fog: false });
    this.boltMesh = this._makeInstanced(boltGeo, boltMat, BOLT_MAX);

    const missileGeo = new THREE.ConeGeometry(0.68, 4.4, 6);
    const missileMat = new THREE.MeshBasicMaterial({ color: 0xff6bd6, fog: false });
    this.missileMesh = this._makeInstanced(missileGeo, missileMat, MISSILE_MAX);

    const shardGeo = new THREE.OctahedronGeometry(1, 0);
    const shardMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
    this.shardMesh = this._makeInstanced(shardGeo, shardMat, SHARD_MAX);
    for (let i = 0; i < SHARD_MAX; i++) this.shardMesh.setColorAt(i, ROCK_COLOR);

    const ringGeo = new THREE.RingGeometry(0.76, 1.0, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
    });
    this.ringMesh = this._makeInstanced(ringGeo, ringMat, RING_MAX);
    for (let i = 0; i < RING_MAX; i++) this.ringMesh.setColorAt(i, ROCK_COLOR);

    // Continuous No Man's Sky Phase Mining Beam (outer golden-cyan sheath + white-hot core + impact flare)
    this.beamGroup = new THREE.Group();
    this.beamGroup.visible = false;
    const beamOuterGeo = new THREE.CylinderGeometry(0.55, 0.38, 1, 10, 1, true);
    const beamInnerGeo = new THREE.CylinderGeometry(0.22, 0.16, 1, 8, 1, true);
    this.beamOuter = new THREE.Mesh(
      beamOuterGeo,
      new THREE.MeshBasicMaterial({ color: 0xffd266, transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
    );
    this.beamInner = new THREE.Mesh(
      beamInnerGeo,
      new THREE.MeshBasicMaterial({ color: 0xd4fcff, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
    );
    this.beamFlare = new THREE.Mesh(
      new THREE.IcosahedronGeometry(2.6, 1),
      new THREE.MeshBasicMaterial({ color: 0xffe48f, transparent: true, opacity: 0.88, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
    );
    for (const m of [this.beamOuter, this.beamInner, this.beamFlare]) {
      m.layers.set(1);
      m.frustumCulled = false;
      this.beamGroup.add(m);
    }
    this.scene?.add(this.beamGroup);
    // Pooled Harmonic EMP Nova expanding geodesic sphere + shockwave ring (layer 1, 0 cost idle)
    this.empMat = new THREE.MeshBasicMaterial({
      color: 0x7ef6ff, wireframe: true, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.empSphere = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), this.empMat);
    this.empSphere.layers.set(1);
    this.empSphere.visible = false;
    this.scene?.add(this.empSphere);
    this._beamOrigin = new THREE.Vector3();
    this._beamEnd = new THREE.Vector3();
    this._beamSpan = new THREE.Vector3();

    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._c = new THREE.Color();
  }

  _makeInstanced(geo, mat, count) {
    const m = new THREE.InstancedMesh(geo, mat, count);
    m.layers.set(1);
    m.frustumCulled = false;
    m.count = 0;
    this.scene?.add(m);
    return m;
  }

  // Finds the best target within the nose reticle cone (prioritizing hostile
  // Orbital Raiders, then crystalline ore asteroids, then plain ferrite rocks).
  findTarget(origin, forward) {
    let best = null;
    let bestScore = Infinity;

    const boltSpeed = BOLT_SPEED * (this.shipSpec?.mods?.boltSpeedMul ?? 1);
    const raiders = this.combat?.targets ?? this.combat?.raiders;
    if (raiders) {
      for (const r of raiders) {
        if (!r.alive || r.shielded) continue;
        this._v.subVectors(r.pos, origin);
        const dist = this._v.length();
        if (dist < 10 || dist > TARGET_RANGE + 60) continue;
        const dot = this._v.dot(forward) / dist;
        if (dot < 0.945) continue; // generous ~19 deg dogfight lock-on cone
        const angleCost = (1 - dot) * 1100;
        // A small preference keeps equally spaced relays from flickering
        // between locks while the pilot holds the nose on the flagship.
        const score = angleCost + dist * 0.18 - 45 - (this.target?.raider === r ? 6 : 0);
        if (score < bestScore) {
          bestScore = score;
          const leadT = Math.min(0.65, dist / boltSpeed);
          best = {
            raider: r,
            isRaider: true,
            isCrystal: false,
            pos: r.pos,
            leadPos: new THREE.Vector3().copy(r.pos).addScaledVector(r.vel, leadT),
            dist,
            name: r.name,
            hp: r.hp,
            maxHp: r.maxHp,
            shield: r.shield ?? 0,
            maxShield: r.maxShield ?? 0,
            chilled: (r.cryoT ?? 0) > 0,
          };
        }
      }
    }

    const pods = this.space?.anomaly?.pods;
    if (pods?.length) {
      for (const p of pods) {
        if (!p.alive) continue;
        this._v.subVectors(p.pos, origin);
        const dist = this._v.length();
        if (dist < 10 || dist > TARGET_RANGE) continue;
        const dot = this._v.dot(forward) / dist;
        if (dot < 0.955) continue;
        const score = (1 - dot) * 1200 + dist * 0.22 - 28;
        if (score < bestScore) {
          bestScore = score;
          best = {
            pod: p,
            isPod: true,
            isRaider: false,
            isCrystal: false,
            pos: p.pos,
            leadPos: p.pos,
            dist,
            name: p.name,
            hp: p.hp,
            maxHp: p.maxHp,
          };
        }
      }
    }

    const fCore = this.space?.anomaly?.core;
    if (fCore && fCore.exposed && fCore.alive) {
      this._v.subVectors(fCore.pos, origin);
      const dist = this._v.length();
      if (dist >= 10 && dist <= TARGET_RANGE) {
        const dot = this._v.dot(forward) / dist;
        if (dot >= 0.945) {
          const score = (1 - dot) * 1200 + dist * 0.2 - 36;
          if (score < bestScore) {
            bestScore = score;
            best = {
              core: fCore,
              isCore: true,
              isPod: false,
              isRaider: false,
              isCrystal: false,
              pos: fCore.pos,
              leadPos: fCore.pos,
              dist,
              name: fCore.name,
              hp: fCore.hp,
              maxHp: fCore.maxHp,
            };
          }
        }
      }
    }

    const dreadTargets = this.space?.dreadnought?.activeTargets?.();
    if (dreadTargets?.length) {
      for (const sub of dreadTargets) {
        this._v.subVectors(sub.pos, origin);
        const dist = this._v.length();
        if (dist < 10 || dist > TARGET_RANGE + 40) continue;
        const dot = this._v.dot(forward) / dist;
        if (dot < 0.94) continue;
        const score = (1 - dot) * 1200 + dist * 0.2 - (sub.kind === 'citadel' ? 42 : 34);
        if (score < bestScore) {
          bestScore = score;
          best = {
            dreadSub: sub,
            isDreadSub: true,
            isPod: false,
            isCore: false,
            isRaider: false,
            isCrystal: false,
            pos: sub.pos,
            leadPos: sub.pos,
            dist,
            name: sub.name,
            hp: sub.hp,
            maxHp: sub.maxHp,
          };
        }
      }
    }

    const list = this.space?.asteroids;
    if (!list) return best;
    for (const a of list) {
      if (a.userData.isRelay || a.userData.cracked || a.visible === false) continue;
      this._v.subVectors(a.position, origin);
      const dist = this._v.length();
      if (dist < 10 || dist > TARGET_RANGE) continue;
      const dot = this._v.dot(forward) / dist;
      const isCrystal = Boolean(a.userData.ore);
      const minDot = isCrystal ? 0.968 : 0.984; // ~14.5 deg for crystal veins, ~10 deg for plain rock
      if (dot < minDot) continue;
      const angleCost = (1 - dot) * 1400;
      const score = angleCost + dist * 0.25 - (isCrystal ? 18 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = {
          asteroid: a,
          isRaider: false,
          pos: a.position,
          leadPos: a.position,
          dist,
          isCrystal,
          name: a.userData.ore ? a.userData.ore.name : 'Ferrite Asteroid',
          item: a.userData.ore ? a.userData.ore.item : 'ferrite',
          hp: a.userData.hp ?? 2,
          maxHp: a.userData.maxHp ?? 2,
        };
      }
    }
    return best;
  }

  setShipSpec(spec) {
    this.shipSpec = spec || null;
  }

  get empCooldown() { return this._empCool; }
  get empReady() { return this._empCool <= 0; }
  get empRatio() {
    const cd = EMP_COOLDOWN * (this.shipSpec?.mods?.empCdMul ?? 1);
    return Math.max(0, Math.min(1, 1 - this._empCool / cd));
  }

  refundEmp(fraction = 0.5) {
    if (this._empCool <= 0) return;
    const cd = EMP_COOLDOWN * (this.shipSpec?.mods?.empCdMul ?? 1);
    this._empCool = Math.max(0, this._empCool - cd * Math.max(0, Math.min(1, fraction)));
  }

  // Starship Heavy Ordinance: Harmonic EMP Nova (165 m base radius, boosted by Hyper-Rail Accelerator).
  // Strips 60% of Sector Frigate & Relay shields, jams Raiders for 4 s, clears
  // incoming enemy plasma bolts, and detonates nearby deep-space proximity mines.
  triggerEmp(shuttle, { combat = null, deepSpace = null } = {}) {
    if (!shuttle || this._empCool > 0) return { ok: false, reason: 'cooldown', cooldown: this._empCool };
    const origin = shuttle.group.position.clone();
    const sm = this.shipSpec?.mods || {};
    const empRadius = EMP_RADIUS * (sm.empRadiusMul ?? 1);
    const empCd = EMP_COOLDOWN * (sm.empCdMul ?? 1);
    this._empCool = empCd;
    this._empWave = { age: 0, dur: 0.95, pos: origin, radius: empRadius };
    this.empSphere.position.copy(origin);
    this.empSphere.scale.setScalar(4);
    this.empSphere.visible = true;
    this.empMat.opacity = 0.85;
    this._spawnRing(origin, empRadius * 0.55, 0x7ef6ff);

    const activeCombat = combat || this.combat;
    let affected = 0;
    let shieldsStripped = 0;
    let boltsCleared = 0;
    let minesCleared = 0;

    if (activeCombat) {
      const units = activeCombat.targets ?? activeCombat.units ?? activeCombat.raiders ?? [];
      for (const u of units) {
        if (!u || !u.alive || !u.pos) continue;
        if (u.pos.distanceTo(origin) > empRadius) continue;
        if ((u.shield ?? 0) > 0) {
          const strip = Math.max(1, Math.ceil(u.shield * 0.6));
          u.shield = Math.max(0, u.shield - strip);
          if (u.shieldMesh) u.shieldMesh.visible = u.shield > 0;
          shieldsStripped += strip;
        }
        if ('fireCool' in u) u.fireCool = Math.max(u.fireCool || 0, 4.0);
        if ('cryoT' in u) u.cryoT = Math.max(u.cryoT || 0, 4.0);
        const bossMul = (u.isBoss || u.isFlagship || u.isRelay) ? (sm.bossDmgMul ?? 1) : 1;
        activeCombat.hitRaider?.(u, (u.isRelay ? 3 : 2) * bossMul, { shieldDmgMul: 2.0 });
        this._spawnShards(u.pos, 0x7ef6ff, 10, false, 1.0);
        affected++;
      }
      if (Array.isArray(activeCombat._bolts)) {
        for (const b of activeCombat._bolts) {
          if (b.life > 0 && b.pos.distanceTo(origin) <= empRadius) {
            b.life = 0;
            boltsCleared++;
          }
        }
      }
    }

    if (deepSpace?.active && Array.isArray(deepSpace.mines)) {
      for (const m of deepSpace.mines) {
        if (!m?.mesh?.visible) continue;
        if (m.mesh.position.distanceTo(origin) <= empRadius) {
          this._crackAsteroid(m.mesh, { shuttle });
          minesCleared++;
        }
      }
    }
    if (deepSpace?.active && deepSpace.anomaly?.pods?.length) {
      for (const pod of deepSpace.anomaly.pods) {
        if (pod.alive && pod.pos.distanceTo(origin) <= empRadius) {
          this._hitFreighterPod(deepSpace.anomaly, pod, 3);
        }
      }
    }
    if (deepSpace?.active && deepSpace.anomaly?.core?.exposed && deepSpace.anomaly.core.alive) {
      if (deepSpace.anomaly.core.pos.distanceTo(origin) <= empRadius) {
        this._hitFreighterCore(deepSpace.anomaly, 3);
      }
    }
    if (deepSpace?.active && deepSpace.dreadnought?.active && deepSpace.dreadnought.alive) {
      for (const sub of deepSpace.dreadnought.activeTargets()) {
        if (sub.pos.distanceTo(origin) <= empRadius) {
          this._hitDreadnoughtPart(deepSpace.dreadnought, sub, 4);
        }
      }
    }

    const res = { ok: true, pos: origin, affected, shieldsStripped, boltsCleared, minesCleared };
    this.onEvent?.('shipEmp', res);
    return res;
  }

  _hitFreighterPod(anomaly, pod, dmg) {
    if (!anomaly || !pod || !pod.alive) return false;
    const ok = anomaly.hitPod(pod, dmg, {
      onPodCrack: (p, info) => {
        this._spawnShards(p.pos, 0xffd266, 20, true, 1.4);
        this._spawnRing(p.pos, 18, 0xffd266);
        const yieldMul = this.shipSpec?.mods?.yieldMul ?? 1;
        const deposited = {};
        for (const [item, qty] of Object.entries(info.reward || {})) {
          const scaled = Math.max(1, Math.round(qty * yieldMul));
          const took = this.pack ? this.pack.add(item, scaled) : scaled;
          if (took > 0) deposited[item] = took;
        }
        const crackShield = this.shipSpec?.mods?.crackShield ?? 0;
        const shipCombat = this.combat?.ownerCombat || this.combat;
        if (crackShield > 0 && shipCombat && shipCombat.shield < shipCombat.maxShield) {
          shipCombat.shield = Math.min(shipCombat.maxShield, shipCombat.shield + crackShield);
        }
        this.onHarvest?.(deposited, p);
        this.onEvent?.('freighterPodCrack', { pod: p, deposited, remaining: info.remaining, total: info.total });
      },
      onComplete: (spec, sys) => {
        this.onEvent?.('anomalyComplete', { spec, system: sys, kind: 'freighter' });
      },
    });
    return ok;
  }

  _hitFreighterCore(anomaly, dmg) {
    if (!anomaly?.core?.exposed || !anomaly.core.alive) return false;
    return anomaly.hitCore(dmg, {
      onCoreCrack: (c, info) => {
        this._spawnShards(c.pos, 0xffe488, 28, true, 1.85);
        this._spawnRing(c.pos, 32, 0x7ef6ff);
        this._spawnRing(c.pos, 22, 0xffe488);
        const yieldMul = this.shipSpec?.mods?.yieldMul ?? 1;
        const deposited = {};
        for (const [item, qty] of Object.entries(info.reward || {})) {
          const scaled = Math.max(1, Math.round(qty * yieldMul));
          const took = this.pack ? this.pack.add(item, scaled) : scaled;
          if (took > 0) deposited[item] = took;
        }
        const shipCombat = this.combat?.ownerCombat || this.combat;
        if (shipCombat) shipCombat.shield = shipCombat.maxShield;
        this.onHarvest?.(deposited, c);
        this.onEvent?.('freighterCoreCrack', { core: c, spec: info.spec, system: info.system, deposited });
      },
    });
  }

  _hitDreadnoughtPart(dreadnought, sub, dmg) {
    if (!dreadnought?.active || !dreadnought.alive || !sub?.alive || !sub.exposed) return false;
    const bossMul = this.shipSpec?.mods?.bossDmgMul ?? 1;
    const aliveBefore = sub.alive;
    const ok = dreadnought.hitSubsystem(sub, dmg * bossMul);
    if (ok) {
      this._spawnShards(sub.pos, sub.kind === 'shieldGen' ? 0x6ef3ff : 0xffcf66, !sub.alive && aliveBefore ? 24 : 8, !sub.alive && aliveBefore, !sub.alive ? 1.55 : 0.9);
      if (!sub.alive && aliveBefore) this._spawnRing(sub.pos, sub.kind === 'citadel' ? 38 : 20, sub.kind === 'shieldGen' ? 0x6ef3ff : 0xffb84d);
    }
    return ok;
  }

  // Active Phase-Beam Thermal Vent: pressing R while warm (>=35% heat) or
  // overheated flushes all heat instantly and triggers a Phase Overclock surge.
  ventBeam() {
    if (this.beamHeat < 0.35 && !this.beamOverheated) return false;
    const sm = this.shipSpec?.mods || {};
    this.beamHeat = 0;
    this.beamOverheated = false;
    this.beamOverclock = sm.ventOverclockSec ?? 3.2;
    this.onEvent?.('beamVent', {
      duration: this.beamOverclock,
      powerMul: sm.ventPowerMul ?? 1.35,
      fireRateMul: sm.ventFireRateMul ?? 1.18,
    });
    return true;
  }

  // Fires twin plasma bolts from the starship's wing pods along the nose (with
  // predictive lead convergence onto locked Raiders or asteroids).
  fire(shuttle) {
    if (!shuttle || this._cool > 0) return false;
    const overclock = Boolean(this.pack?.built?.('lance'));
    const sm = this.shipSpec?.mods || {};
    const beamOcMul = this.beamOverclock > 0 ? (sm.ventFireRateMul ?? 1.18) : 1;
    const fireRateMul = (sm.fireRateMul ?? 1) * beamOcMul;
    const dmgMul = sm.dmgMul ?? 1;
    const scatterCount = sm.scatterBolts ?? 1;
    const scatterMul = scatterCount > 1 ? (sm.scatterDamageMul ?? 0.62) : 1;
    const boltSpeed = BOLT_SPEED * (sm.boltSpeedMul ?? 1);
    const tachyon = (sm.boltSpeedMul ?? 1) > 1.2;
    this._cool = (overclock ? FIRE_CADENCE * 0.65 : FIRE_CADENCE) / (fireRateMul * (this.contrabandFireRateMul || 1));
    const origin = shuttle.group.position;
    const fwd = shuttle.forward;
    const locked = this.findTarget(origin, fwd);
    this.target = locked;

    const aimPoint = locked
      ? (locked.leadPos || locked.pos)
      : this._w.copy(origin).addScaledVector(fwd, 260);

    shuttle.group.updateMatrixWorld(true);
    const mounts = this.shipSpec?.cannons || [[9.5, 1.5, -3.8], [9.5, 1.5, 3.8]];
    const spreadAngles = scatterCount >= 3 ? [-0.048, 0, 0.048] : [0];
    this.boltMesh.material.color.setHex(
      tachyon ? 0x9cfaff : scatterCount >= 3 ? 0xffb36b : (sm.cryoSec ?? 0) > 0 ? 0x7ce8ff : 0x8ef4ff,
    );
    for (const [mx, my, mz] of mounts) {
      for (const ang of spreadAngles) {
        const b = this._bolts[this._boltIdx++ % BOLT_MAX];
        b.pos.set(mx, my, mz).applyMatrix4(shuttle.group.matrixWorld);
        b.dir.subVectors(aimPoint, b.pos).normalize();
        if (ang !== 0) {
          this._v.crossVectors(b.dir, UP);
          if (this._v.lengthSq() > 1e-4) {
            this._v.normalize();
            b.dir.addScaledVector(this._v, ang).normalize();
          }
        }
        b.life = BOLT_LIFE;
        b.speed = boltSpeed;
        b.dmg = (overclock ? 2 : 1) * dmgMul * scatterMul;
        b.shieldDmgMul = sm.shieldDmgMul ?? 1;
        b.cryoSec = sm.cryoSec ?? 0;
        b.hitShield = sm.hitShield ?? 0;
      }
    }
    this._hasBolts = true;
    this.onEvent?.('cannon', {
      target: locked,
      overclock: overclock || this.beamOverclock > 0,
      scatter: scatterCount >= 3,
      tachyon,
      cryo: (sm.cryoSec ?? 0) > 0,
    });
    return true;
  }

  get missileReady() { return this._missileCool <= 0; }

  get hasActiveEffects() {
    return this._hasBolts || this._hasMissiles || this._hasShards || this._hasRings;
  }

  // Launches homing micro-missiles from the starship's underwing pods (RMB in flight).
  fireMissile(shuttle) {
    if (!shuttle || this._missileCool > 0) return false;
    const origin = shuttle.group.position;
    const fwd = shuttle.forward;
    const locked = this.findTarget(origin, fwd);
    this.target = locked;
    const sm = this.shipSpec?.mods || {};
    // The Bellwether's recovered feed mechanism fits every hull, stacking with Swarm Micro-Pod.
    this._missileCool = MISSILE_COOLDOWN
      * (this.pack?.codex?.dispatches?.has('bellwether') ? 0.6 : 1)
      * (sm.missileCdMul ?? 1);
    const dmgMul = sm.dmgMul ?? 1;
    const quad = (sm.missileCount ?? 2) >= 4;
    shuttle.group.updateMatrixWorld(true);
    const baseMounts = this.shipSpec?.missiles || [[7.5, -0.4, -4.6], [7.5, -0.4, 4.6]];
    const mounts = quad
      ? [...baseMounts, ...baseMounts.map(([mx, my, mz]) => [mx - 1.2, my + 0.65, mz * 1.32])]
      : baseMounts;
    for (let i = 0; i < mounts.length; i++) {
      const [mx, my, mz] = mounts[i];
      const m = this._missiles[this._missileIdx++ % MISSILE_MAX];
      m.pos.set(mx, my, mz).applyMatrix4(shuttle.group.matrixWorld);
      m.dir.copy(fwd).normalize();
      if (quad && i >= baseMounts.length) {
        this._v.crossVectors(fwd, UP);
        if (this._v.lengthSq() > 1e-4) {
          this._v.normalize();
          m.dir.addScaledVector(this._v, (mz >= 0 ? 1 : -1) * 0.14).normalize();
        }
      }
      m.life = MISSILE_LIFE;
      m.dmg = 3 * dmgMul;
      m.shieldDmgMul = sm.shieldDmgMul ?? 1;
      m.shatterMul = sm.shatterMul ?? 1;
      m.target = locked ? (locked.raider || locked.dreadSub || locked.asteroid) : null;
    }
    this._hasMissiles = true;
    this.onEvent?.('missile', { target: locked, quad });
    return true;
  }

  _spawnShards(pos, colorHex, count, home, scale) {
    if (count > 0) this._hasShards = true;
    this._c.setHex(colorHex);
    for (let i = 0; i < count; i++) {
      const idx = this._shardIdx++ % SHARD_MAX;
      const sh = this._shards[idx];
      const theta = Math.random() * Math.PI * 2;
      const z = Math.random() * 2 - 1;
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      const spd = (home ? 24 : 18) + Math.random() * 26;
      sh.pos.copy(pos);
      sh.vel.set(Math.cos(theta) * r * spd, z * spd, Math.sin(theta) * r * spd);
      sh.life = sh.maxLife = (home ? 1.15 : 0.65) + Math.random() * 0.35;
      sh.size = scale * (0.65 + Math.random() * 0.85);
      sh.home = home;
      this.shardMesh.setColorAt(idx, this._c);
    }
    if (this.shardMesh.instanceColor) this.shardMesh.instanceColor.needsUpdate = true;
  }

  _spawnRing(pos, radius, colorHex) {
    this._hasRings = true;
    const idx = this._ringIdx++ % RING_MAX;
    const rg = this._rings[idx];
    rg.pos.copy(pos);
    rg.radius = Math.max(8, radius * 1.4);
    rg.life = rg.maxLife = 0.55;
    this._c.setHex(colorHex);
    this.ringMesh.setColorAt(idx, this._c);
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
  }

  // Trigger Chrono-Vector Afterburner fire-rate surge after a Barrel Roll.
  triggerRollSurge() {
    const dur = this.shipSpec?.mods?.rollSurgeSec ?? 0;
    if (dur <= 0) return false;
    this.beamOverclock = Math.max(this.beamOverclock, dur);
    this.onEvent?.('rollSurge', { duration: dur });
    return true;
  }

  toggleWeapon() {
    this.weapon = this.weapon === 'cannon' ? 'beam' : 'cannon';
    this.onEvent?.('weaponSwap', { weapon: this.weapon });
    return this.weapon;
  }

  _crackAsteroid(a, { bonusYield = 1, shuttle = null, chainDepth = 0 } = {}) {
    if (!a.userData.cracked) this._crackedActive += 1;
    a.userData.cracked = true;
    a.userData.hp = 0;
    a.userData.respawnAt = 45;
    a.visible = false;
    this.space?.markAsteroidDirty?.(a);
    this.crackedCount += 1;

    const ore = a.userData.ore;
    const isVolatile = Boolean(a.userData.volatile);
    const color = isVolatile ? 0xffb84d : (ore ? ore.color : 0xc3b6d6);
    const scale = Math.min(2.6, Math.max(0.9, (a.userData.r || 10) * 0.08));
    this._spawnShards(a.position, color, isVolatile ? 28 : 20, true, scale);
    this._spawnShards(a.position, 0xc3b6d6, 8, false, scale * 0.9);
    this._spawnRing(a.position, isVolatile ? VOLATILE_RADIUS * 0.45 : (a.userData.r || 12), color);

    // NMS Tritium / Pulse Engine recharge on every asteroid fracture!
    const pulseBoost = (this.shipSpec?.mods?.pulseMul ?? 1) > 1.2 ? 1.25 : 1;
    shuttle?.refillPulse?.((ore ? 0.45 : 0.25) * pulseBoost);

    const rewards = ore ? ore.yield : DEFAULT_YIELD;
    const yieldMul = this.shipSpec?.mods?.yieldMul ?? 1;
    const deposited = {};
    for (const [item, qty] of Object.entries(rewards)) {
      const scaled = Math.max(1, Math.round(qty * bonusYield * yieldMul));
      const took = this.pack ? this.pack.add(item, scaled) : scaled;
      if (took > 0) deposited[item] = took;
    }
    if (isVolatile) {
      for (const [item, qty] of Object.entries({ sungold: 12, core: 1 })) {
        const took = this.pack ? this.pack.add(item, qty) : qty;
        if (took > 0) deposited[item] = (deposited[item] || 0) + took;
      }
    }
    // Grav-Salvage Array restores Deflector Shield on every asteroid fracture
    const crackShield = this.shipSpec?.mods?.crackShield ?? 0;
    const shipCombat = this.combat?.ownerCombat || this.combat;
    if (crackShield > 0 && shipCombat && shipCombat.shield < shipCombat.maxShield) {
      shipCombat.shield = Math.min(shipCombat.maxShield, shipCombat.shield + crackShield);
    }
    this.onHarvest?.(deposited, a);
    this.onEvent?.('asteroidCrack', { asteroid: a, ore, deposited, viaBeam: bonusYield > 1, volatile: isVolatile });

    // Volatile Deep-Core Lodes detonate in a 68 m plasma chain shockwave,
    // shattering adjacent mines/asteroids and blasting nearby hostile ships!
    if (isVolatile && chainDepth < 1) {
      this._spawnRing(a.position, VOLATILE_RADIUS * 0.65, 0xff7055);
      let chained = 0;
      const list = this.space?.asteroids || [];
      for (const other of list) {
        if (other === a || other.userData.isRelay || other.userData.cracked || other.visible === false) continue;
        if (other.position.distanceTo(a.position) <= VOLATILE_RADIUS) {
          this._crackAsteroid(other, { bonusYield: Math.max(1, bonusYield), shuttle, chainDepth: chainDepth + 1 });
          chained += 1;
        }
      }
      const foes = this.combat?.targets ?? this.combat?.raiders ?? [];
      for (const r of foes) {
        if (!r.alive || r.shielded) continue;
        if (r.pos.distanceTo(a.position) <= VOLATILE_RADIUS + (r.hitRadius || 10)) {
          this.combat?.hitRaider?.(r, 8, { shieldDmgMul: 1.5 });
        }
      }
      this.onEvent?.('volatileBoom', { asteroid: a, pos: a.position, chained });
    }
  }

  _nearestProjectileHit(pos, dir, step, raiderPadding, asteroidPadding, raiders, asteroids) {
    let hitR = null;
    let hitA = null;
    let hitDist = step + 1;

    // Check raiders first and keep the first target at any given distance.
    for (const r of raiders) {
      if (!r.alive || r.shielded) continue;
      const tHit = segSphereHit(pos, dir, step, r.pos, r.hitRadius * raiderPadding);
      if (tHit >= 0 && tHit < hitDist) {
        hitDist = tHit;
        hitR = r;
      }
    }
    for (const a of asteroids) {
      if (a.userData.isRelay || a.userData.cracked || a.visible === false) continue;
      const tHit = segSphereHit(pos, dir, step, a.position, (a.userData.r || 10) * asteroidPadding);
      if (tHit >= 0 && tHit < hitDist) {
        hitDist = tHit;
        hitA = a;
        hitR = null;
      }
    }
    return { hitR, hitA, hitDist };
  }

  update(dt, { active = false, firing = false, missile = false, shuttle = null, camera = null } = {}) {
    if (dt <= 0) return;
    if (this._cool > 0) this._cool = Math.max(0, this._cool - dt);
    if (this._missileCool > 0) this._missileCool = Math.max(0, this._missileCool - dt);
    if (this.beamOverclock > 0) this.beamOverclock = Math.max(0, this.beamOverclock - dt);

    const asteroids = this.space?.asteroids || [];
    // Natural deep-space asteroid belt replenishment after 45s
    if (this._crackedActive > 0) {
      for (const a of asteroids) {
        if (a.userData.cracked && a.userData.respawnAt > 0) {
          a.userData.respawnAt -= dt;
          if (a.userData.respawnAt <= 0) {
            a.userData.cracked = false;
            a.userData.hp = a.userData.maxHp ?? 2;
            a.visible = true;
            this.space?.markAsteroidDirty?.(a);
            this._crackedActive = Math.max(0, this._crackedActive - 1);
          }
        }
      }
    }

    let beamOn = false;
    if (active && shuttle) {
      this.target = this.findTarget(shuttle.group.position, shuttle.forward);
      if (firing && this.weapon === 'beam' && !this.beamOverheated) {
        beamOn = true;
        const sm = this.shipSpec?.mods || {};
        const orbitLink = this.pack?.codex?.dispatches?.has('orbit-link');
        const ocActive = this.beamOverclock > 0;
        const beamPower = (ocActive ? (sm.ventPowerMul ?? 1.35) : 1) * (sm.beamPowerMul ?? 1);
        const beamHeatMul = (sm.beamHeatMul ?? 1) * (orbitLink ? 0.75 : 1) * (ocActive ? 0.65 : 1);
        const dmgMul = (sm.dmgMul ?? 1) * beamPower;
        this.beamOuter.material.color.setHex(ocActive ? 0xd49bff : (sm.cryoSec ?? 0) > 0 ? 0x7ce8ff : 0xffd266);
        this.beamHeat = Math.min(1, this.beamHeat + dt * 0.28 * beamHeatMul);
        if (this.beamHeat >= 1) this.beamOverheated = true;
        shuttle.group.updateMatrixWorld(true);
        const bo = this.shipSpec?.beamOrigin || [10.2, 0.8, 0];
        this._beamOrigin.set(bo[0], bo[1], bo[2]).applyMatrix4(shuttle.group.matrixWorld);
        if (this.target) {
          this._beamEnd.copy(this.target.pos);
        } else {
          this._beamEnd.copy(shuttle.group.position).addScaledVector(shuttle.forward, 240);
        }
        this._beamSpan.subVectors(this._beamEnd, this._beamOrigin);
        const len = Math.max(2, this._beamSpan.length());
        const mid = this._v.copy(this._beamOrigin).addScaledVector(this._beamSpan, 0.5);
        this._q.setFromUnitVectors(UP, this._beamSpan.normalize());
        const pulse = 0.85 + Math.sin((typeof performance !== 'undefined' ? performance.now() : 0) * 0.025) * 0.15;
        this.beamOuter.position.copy(mid);
        this.beamOuter.quaternion.copy(this._q);
        this.beamOuter.scale.set(pulse * (ocActive ? 1.35 : 1), len, pulse * (ocActive ? 1.35 : 1));
        this.beamInner.position.copy(mid);
        this.beamInner.quaternion.copy(this._q);
        this.beamInner.scale.set(1, len, 1);
        this.beamFlare.visible = Boolean(this.target);
        if (this.target) {
          this.beamFlare.position.copy(this._beamEnd);
          this.beamFlare.scale.setScalar(0.85 + pulse * 0.45);
          this._beamTick += dt;
          if (this._beamTick >= 0.16) {
            this._beamTick = 0;
            if (this.target.isRaider && this.target.raider?.alive) {
              const bossMul = (this.target.raider.isBoss || this.target.raider.isFlagship || this.target.raider.isRelay) ? (sm.bossDmgMul ?? 1) : 1;
              this.combat.hitRaider(this.target.raider, Math.max(1, dmgMul * bossMul), {
                shieldDmgMul: sm.shieldDmgMul ?? 1,
                cryoSec: sm.cryoSec ?? 0,
                hitShield: sm.hitShield ?? 0,
              });
              this._spawnShards(this._beamEnd, ocActive ? 0xd49bff : 0xffe48f, 6, false, 0.7);
            } else if (this.target.isPod && this.target.pod?.alive && this.space?.anomaly) {
              this._spawnShards(this._beamEnd, 0xffd266, 6, false, 0.75);
              this._hitFreighterPod(this.space.anomaly, this.target.pod, 0.75 * dmgMul);
            } else if (this.target.isCore && this.target.core?.exposed && this.target.core?.alive && this.space?.anomaly) {
              this._spawnShards(this._beamEnd, 0x7ef6ff, 8, false, 0.9);
              this._hitFreighterCore(this.space.anomaly, 0.9 * dmgMul);
            } else if (this.target.isDreadSub && this.target.dreadSub?.alive && this.space?.dreadnought) {
              this._spawnShards(this._beamEnd, 0xffcf66, 8, false, 0.95);
              this._hitDreadnoughtPart(this.space.dreadnought, this.target.dreadSub, 0.95 * dmgMul);
            } else if (this.target.asteroid && !this.target.asteroid.userData.cracked) {
              const a = this.target.asteroid;
              const col = a.userData.ore ? a.userData.ore.color : 0xffe48f;
              this._spawnShards(this._beamEnd, col, 6, false, 0.75);
              a.userData.hitFlash = 0.14;
              this._hasHitFlash = true;
              this.space?.markAsteroidDirty?.(a);
              a.userData.hp = (a.userData.hp ?? 2) - 0.65 * dmgMul;
              if (a.userData.hp <= 0) this._crackAsteroid(a, { bonusYield: ocActive ? 1.85 : 1.5, shuttle });
              else this.onEvent?.('beamMine', { asteroid: a, hp: a.userData.hp, maxHp: a.userData.maxHp });
            }
            // Prismatic Phase Splitter: refract secondary arc to a nearby ore rock or hostile craft
            const chainR = sm.beamChainRadius ?? 0;
            if (chainR > 0) {
              let chained = false;
              const foes = this.combat?.targets ?? this.combat?.raiders ?? [];
              for (const r of foes) {
                if (!r.alive || r.shielded || r === this.target.raider) continue;
                if (r.pos.distanceTo(this._beamEnd) <= chainR) {
                  this.combat.hitRaider(r, Math.max(0.65, dmgMul * 0.6), {
                    shieldDmgMul: sm.shieldDmgMul ?? 1,
                    cryoSec: sm.cryoSec ?? 0,
                  });
                  this._spawnShards(r.pos, 0x9ef6ff, 4, false, 0.55);
                  chained = true;
                  break;
                }
              }
              if (!chained) {
                for (const other of asteroids) {
                  if (other === this.target.asteroid || other.userData.isRelay || other.userData.cracked || other.visible === false) continue;
                  if (other.position.distanceTo(this._beamEnd) <= chainR) {
                    other.userData.hitFlash = 0.12;
                    this._hasHitFlash = true;
                    this.space?.markAsteroidDirty?.(other);
                    other.userData.hp = (other.userData.hp ?? 2) - 0.45 * dmgMul;
                    this._spawnShards(other.position, 0x9ef6ff, 4, false, 0.55);
                    if (other.userData.hp <= 0) this._crackAsteroid(other, { bonusYield: ocActive ? 1.85 : 1.5, shuttle });
                    break;
                  }
                }
              }
            }
          }
        }
      } else {
        if (firing && this.weapon === 'cannon') this.fire(shuttle);
        this.beamHeat = Math.max(0, this.beamHeat - dt * (this.beamOverheated ? 0.36 : 0.48));
        if (this.beamOverheated && this.beamHeat <= 0.12) this.beamOverheated = false;
      }
      if (missile) this.fireMissile(shuttle);
    } else {
      this.target = null;
      this.beamHeat = Math.max(0, this.beamHeat - dt * 0.5);
      if (this.beamHeat <= 0.1) this.beamOverheated = false;
    }
    if (this._empCool > 0) this._empCool = Math.max(0, this._empCool - dt);
    if (this._empWave) {
      this._empWave.age += dt;
      const u = Math.min(1, this._empWave.age / this._empWave.dur);
      const ease = 1 - Math.pow(1 - u, 2.4);
      this.empSphere.scale.setScalar(4 + ease * (this._empWave.radius || EMP_RADIUS) * 0.72);
      this.empSphere.rotation.y += dt * 1.4;
      this.empMat.opacity = (1 - u) * (1 - u) * 0.85;
      if (u >= 1) {
        this._empWave = null;
        this.empSphere.visible = false;
      }
    }
    this.beamGroup.visible = beamOn;
    if (
      !active
      && !this._hasHitFlash
      && !this._hasBolts
      && !this._hasMissiles
      && !this._hasShards
      && !this._hasRings
      && !this._empWave
      && this.boltMesh.count === 0
      && this.missileMesh.count === 0
      && this.shardMesh.count === 0
      && this.ringMesh.count === 0
    ) {
      return;
    }

    // Decay asteroid hit-flash scale punch
    if (this._hasHitFlash) {
      let anyFlash = false;
      for (const a of asteroids) {
        if (a.userData.hitFlash > 0) {
          a.userData.hitFlash = Math.max(0, a.userData.hitFlash - dt);
          if (a.userData.hitFlash > 0) {
            anyFlash = true;
            a.scale.setScalar(1 + Math.sin((a.userData.hitFlash / 0.18) * Math.PI) * 0.09);
          } else {
            a.scale.setScalar(1);
          }
          this.space?.markAsteroidDirty?.(a);
        }
      }
      this._hasHitFlash = anyFlash;
    }

    // Advance bolts & sweep Raider + asteroid hits
    const raiders = (this._hasBolts || this._hasMissiles)
      ? (this.combat?.targets ?? this.combat?.raiders ?? [])
      : null;
    if (this._hasBolts || this.boltMesh.count > 0) {
      for (let i = 0; i < BOLT_MAX; i++) {
        const b = this._bolts[i];
        if (b.life > 0) {
          const step = (b.speed || BOLT_SPEED) * dt;
          const { hitR, hitA, hitDist } = this._nearestProjectileHit(
            b.pos, b.dir, step, 1.25, 1.15, raiders, asteroids,
          );
          const anomaly = this.space?.anomaly;
          const dread = this.space?.dreadnought;
          const podHit = !hitR && !hitA && anomaly?.pods?.length ? anomaly.rayHitPod(b.pos, b.dir, step, 1.25) : null;
          const coreHit = !hitR && !hitA && !podHit && anomaly?.core?.exposed ? anomaly.rayHitCore(b.pos, b.dir, step, 1.25) : null;
          const dreadHit = !hitR && !hitA && !podHit && !coreHit && dread?.active && dread.alive ? dread.rayHit(b.pos, b.dir, step, 1.5) : null;
          if (hitR) {
            b.pos.addScaledVector(b.dir, hitDist);
            b.life = 0;
            const aliveBefore = hitR.alive;
            const bossMul = (hitR.isBoss || hitR.isFlagship || hitR.isRelay) ? (this.shipSpec?.mods?.bossDmgMul ?? 1) : 1;
            this.combat.hitRaider(hitR, (b.dmg ?? 1) * bossMul, {
              shieldDmgMul: b.shieldDmgMul ?? 1,
              cryoSec: b.cryoSec ?? 0,
              hitShield: b.hitShield ?? 0,
            });
            this._spawnShards(b.pos, b.cryoSec > 0 ? 0x7ce8ff : 0xff5e78, hitR.alive ? 10 : 22, !hitR.alive && aliveBefore, hitR.alive ? 0.85 : 1.4);
            if (!hitR.alive && aliveBefore) this._spawnRing(hitR.pos, 14, 0xffc94d);
          } else if (podHit) {
            b.pos.addScaledVector(b.dir, podHit.dist);
            b.life = 0;
            this._spawnShards(b.pos, 0xffd266, 8, false, 0.9);
            this._hitFreighterPod(anomaly, podHit.pod, b.dmg ?? 1);
          } else if (coreHit) {
            b.pos.addScaledVector(b.dir, coreHit.dist);
            b.life = 0;
            this._spawnShards(b.pos, 0x7ef6ff, 10, false, 1.0);
            this._hitFreighterCore(anomaly, b.dmg ?? 1);
          } else if (dreadHit) {
            b.pos.addScaledVector(b.dir, dreadHit.t);
            b.life = 0;
            this._hitDreadnoughtPart(dread, dreadHit.sub, b.dmg ?? 1);
          } else if (hitA) {
            b.pos.addScaledVector(b.dir, hitDist);
            b.life = 0;
            const color = hitA.userData.ore ? hitA.userData.ore.color : 0xc3b6d6;
            this._spawnShards(b.pos, color, 8, false, 0.8);
            hitA.userData.hitFlash = 0.18;
            this._hasHitFlash = true;
            this.space?.markAsteroidDirty?.(hitA);
            hitA.userData.hp = (hitA.userData.hp ?? 2) - (b.dmg ?? 1);
            if (hitA.userData.hp <= 0) {
              this._crackAsteroid(hitA, { shuttle });
            } else {
              this.onEvent?.('asteroidHit', { asteroid: hitA, hp: hitA.userData.hp, maxHp: hitA.userData.maxHp });
            }
          } else {
            b.pos.addScaledVector(b.dir, step);
            b.life = Math.max(0, b.life - dt);
          }
        }
      }
      updateOrientedInstances(this._bolts, this.boltMesh);
      this._hasBolts = this.boltMesh.count > 0;
    }

    // Advance homing micro-missiles (3 dmg + fracture ring + magenta trail sparks)
    if (this._hasMissiles || this.missileMesh.count > 0) {
      const mStep = MISSILE_SPEED * dt;
      for (let i = 0; i < MISSILE_MAX; i++) {
        const m = this._missiles[i];
        if (m.life > 0) {
          // Steer smoothly toward locked target if still alive
          let goal = null;
          if (m.target) {
            if (m.target.alive && m.target.pos) goal = m.target.pos;
            else if (m.target.position && !m.target.userData?.cracked && m.target.visible !== false) goal = m.target.position;
          }
          if (goal) {
            this._v.subVectors(goal, m.pos).normalize();
            m.dir.lerp(this._v, 1 - Math.exp(-16 * dt)).normalize();
          }
          const { hitR, hitA, hitDist } = this._nearestProjectileHit(
            m.pos, m.dir, mStep, 1.95, 1.35, raiders, asteroids,
          );
          const dread = this.space?.dreadnought;
          const dreadMHit = !hitR && !hitA && dread?.active && dread.alive ? dread.rayHit(m.pos, m.dir, mStep, 2.2) : null;
          if (hitR) {
            m.pos.addScaledVector(m.dir, hitDist);
            m.life = 0;
            const aliveBefore = hitR.alive;
            this.combat.hitRaider(hitR, m.dmg ?? 3, {
              isMissile: true,
              shieldDmgMul: m.shieldDmgMul ?? 1,
              shatterMul: m.shatterMul ?? 1,
            });
            this._spawnShards(m.pos, 0xff6bd6, 18, !hitR.alive && aliveBefore, 1.35);
            this._spawnRing(m.pos, 16, 0xff6bd6);
          } else if (dreadMHit) {
            m.pos.addScaledVector(m.dir, dreadMHit.t);
            m.life = 0;
            this._hitDreadnoughtPart(dread, dreadMHit.sub, m.dmg ?? 3);
            this._spawnRing(m.pos, 18, 0xff6bd6);
          } else if (hitA) {
            m.pos.addScaledVector(m.dir, hitDist);
            m.life = 0;
            hitA.userData.hp = (hitA.userData.hp ?? 2) - (m.dmg ?? 3);
            if (hitA.userData.hp <= 0) this._crackAsteroid(hitA, { shuttle });
            else {
              // A surviving asteroid gets only the missile impact ring, with no asteroidHit event or hit flash.
              this._spawnRing(m.pos, 12, 0xff6bd6);
            }
          } else {
            m.pos.addScaledVector(m.dir, mStep);
            m.life = Math.max(0, m.life - dt);
          }
        }
      }
      updateOrientedInstances(this._missiles, this.missileMesh);
      this._hasMissiles = this.missileMesh.count > 0;
    }

    // Update ore shards (burst outward, then tractor-pull toward the shuttle)
    if (this._hasShards || this.shardMesh.count > 0) {
      let anyShard = false;
      for (let i = 0; i < SHARD_MAX; i++) {
        if (this._shards[i].life > 0) {
          anyShard = true;
          break;
        }
      }
      if (anyShard) {
        const pullPos = active && shuttle ? shuttle.group.position : null;
        for (let i = 0; i < SHARD_MAX; i++) {
          const sh = this._shards[i];
          if (sh.life > 0) {
            sh.life = Math.max(0, sh.life - dt);
            if (sh.home && pullPos && sh.life < sh.maxLife * 0.72) {
              this._v.subVectors(pullPos, sh.pos);
              const d = this._v.length();
              if (d < 8) {
                sh.life = 0;
              } else {
                this._v.multiplyScalar(1 / d);
                sh.vel.lerp(this._v.multiplyScalar(190), 1 - Math.exp(-6.5 * dt));
              }
            } else {
              sh.vel.multiplyScalar(Math.exp(-1.4 * dt));
            }
            sh.pos.addScaledVector(sh.vel, dt);
          }
          const sc = sh.life > 0 ? sh.size * Math.min(1, (sh.life / sh.maxLife) * 2.2) : 0;
          this._m.makeScale(sc, sc, sc).setPosition(sh.pos);
          this.shardMesh.setMatrixAt(i, this._m);
        }
        this.shardMesh.count = SHARD_MAX;
        this.shardMesh.instanceMatrix.needsUpdate = true;
      } else {
        this.shardMesh.count = 0;
        this._hasShards = false;
      }
    }

    // Expanding fracture rings
    if (this._hasRings || this.ringMesh.count > 0) {
      updateExpandingRings(this._rings, this.ringMesh, dt, camera, 2.1);
      this._hasRings = this.ringMesh.count > 0;
    }
  }

  reset() {
    this.clearProjectiles();
    this.space?.resetAsteroids?.();
    this.weapon = 'cannon';
    this.beamHeat = 0;
    this.beamOverheated = false;
    this.beamOverclock = 0;
    this.beamGroup.visible = false;
    this.crackedCount = 0;
    this._crackedActive = 0;
    this._hasHitFlash = false;
    this._cool = 0;
    this._beamTick = 0;
    this._missileCool = 0;
    this._empCool = 0;
    this._empWave = null;
    this.empSphere.visible = false;
  }

  clearProjectiles() {
    this.target = null;
    this.beamGroup.visible = false;
    for (const b of this._bolts) b.life = 0;
    for (const m of this._missiles) m.life = 0;
    for (const sh of this._shards) sh.life = 0;
    for (const rg of this._rings) rg.life = 0;
    this.boltMesh.count = 0;
    this.missileMesh.count = 0;
    this.shardMesh.count = 0;
    this.ringMesh.count = 0;
    this._hasBolts = false;
    this._hasMissiles = false;
    this._hasShards = false;
    this._hasRings = false;
  }
}
