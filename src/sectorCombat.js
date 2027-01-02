// Deep-space sector patrols, sniper rail-drones, and Shielded Sector Frigates
// spawned inside remote high-conflict star systems (src/deepSpace.js).
// Pure Three.js with per-sector geometry/material ownership so DeepSpace.leave()
// disposes every GPU asset cleanly in a single pass.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { segSphereHit, updateOrientedInstances, updateExpandingRings } from './spaceUtil.js';

const UP = new THREE.Vector3(0, 1, 0);
const BOLT_MAX = 24;
const BOLT_SPEED = 290;
const SNIPER_BOLT_SPEED = 390;
const BOLT_LIFE = 1.65;
const ENGAGE_RANGE = 235;
const SHUTTLE_HIT_RADIUS = 11.5;

const REWARDS = {
  interceptor: { sungold: 14, core: 1 },
  sniper: { sungold: 18, beryl: 10, core: 1 },
  frigate: { sungold: 32, core: 3 },
};

function enamel(hex, fill = 0.25) {
  return new THREE.MeshLambertMaterial({ color: hex, emissive: hex, emissiveIntensity: fill, fog: false });
}

function lampMat(hex) {
  return new THREE.MeshBasicMaterial({ color: hex, fog: false });
}

// +Z is nose. Distinct silhouettes for Interceptor, Rail-Drone Sniper, and Shielded Frigate.
function buildCraftMesh(kind, tintHex) {
  const b = new Builder();
  const hull = enamel(0x3a2e4d, 0.22);
  const trim = enamel(kind === 'frigate' ? 0xd8a84e : kind === 'sniper' ? 0x62739e : 0xb3445e, 0.24);
  const glow = lampMat(kind === 'frigate' ? 0xffb84d : kind === 'sniper' ? 0xff4268 : (tintHex || 0xff5470));
  const axial = { rotX: Math.PI / 2 };

  if (kind === 'frigate') {
    // Heavy twin-nacelle armored corvette
    b.box(5.4, 3.2, 16.5, hull, 0, 0, 0);
    b.box(3.4, 1.8, 12.2, trim, 0, 2.0, -0.8);
    b.cyl(1.1, 1.45, 4.2, 8, glow, 0, 0.2, 8.6, { ...axial, ink: false });
    for (const side of [-1, 1]) {
      b.box(3.2, 2.4, 13.8, hull, side * 5.6, -0.4, -1.0);
      b.box(2.1, 0.9, 10.2, trim, side * 5.6, 1.1, -0.4);
      b.box(0.55, 0.55, 8.5, glow, side * 6.9, 0.1, 1.2, { ink: false });
      b.cyl(1.2, 0.1, 4.8, 8, glow, side * 5.6, -0.4, -9.8, { ...axial, ink: false });
      b.box(4.6, 0.65, 3.2, trim, side * 2.8, 0, 1.5);
    }
    b.add(new THREE.TorusGeometry(3.2, 0.28, 6, 18).translate(0, 0.3, 3.4), glow, { ink: false });
  } else if (kind === 'sniper') {
    // Vertical tri-fin railgun drone with central optic ring
    b.cyl(0.65, 1.6, 11.4, 6, hull, 0, 0, 0, axial);
    b.cyl(0.45, 0.45, 4.8, 6, glow, 0, 0, 6.2, { ...axial, ink: false });
    b.add(new THREE.TorusGeometry(2.6, 0.24, 5, 16).translate(0, 0, 1.8), glow, { ink: false });
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      const sx = Math.cos(a) * 3.4;
      const sy = Math.sin(a) * 3.4;
      b.box(0.6, 5.2, 3.2, trim, sx, sy, -1.2, { rotZ: a - Math.PI / 2 });
      b.box(0.35, 3.4, 0.45, glow, sx * 1.15, sy * 1.15, 0.3, { rotZ: a - Math.PI / 2, ink: false });
    }
  } else {
    // Agile delta dart interceptor
    b.cyl(0.48, 2.0, 9.0, 6, hull, 0, 0, 0, axial);
    b.cyl(0.38, 0.62, 2.1, 6, glow, 0, 0, 4.3, { ...axial, ink: false });
    for (const side of [-1, 1]) {
      b.box(6.4, 0.44, 2.9, trim, side * 3.6, 0, -1.2, { rotY: side * 0.58, rotZ: side * 0.16 });
      b.box(5.0, 0.28, 0.32, glow, side * 3.9, 0, -0.05, { rotY: side * 0.58, rotZ: side * 0.16, ink: false });
    }
    b.cyl(0.75, 0, 3.6, 8, glow, 0, 0, -6.1, { ...axial, ink: false });
  }

  const root = new THREE.Group();
  b.finish(root);

  let shieldMesh = null;
  if (kind === 'frigate') {
    shieldMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(13.2, 1),
      new THREE.MeshBasicMaterial({
        color: 0x6ef3ff,
        wireframe: true,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      }),
    );
    shieldMesh.layers.set(1);
    root.add(shieldMesh);
  }

  let laserMesh = null;
  if (kind === 'sniper') {
    laserMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 1, 6, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xff3b5c,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      }),
    );
    laserMesh.layers.set(1);
    laserMesh.visible = false;
    laserMesh.frustumCulled = false;
  }

  return { mesh: root, shieldMesh, laserMesh };
}

export class SectorCombat {
  constructor(parent, system, relicPos) {
    this.parent = parent;
    this.system = system;
    this.relicPos = relicPos.clone();
    this.units = [];
    this.engaged = false;
    this.bossActive = false;
    this.cleared = false;
    this.warning = '';

    this.ownerCombat = null;
    this.pack = null;
    this.onEvent = null;
    this.onHarvest = null;
    this.onSectorClear = null;

    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._color = new THREE.Color();

    const tier = system?.conflictTier ?? 1;
    const specs = [];
    if (tier === 2) {
      specs.push(
        { kind: 'interceptor', name: `${system.name} Interceptor`, hp: 5, shield: 0, radius: 96, speed: 0.46, phase: 0.5, yAmp: 26, hitRadius: 11 },
        { kind: 'sniper', name: `${system.name} Rail-Drone`, hp: 6, shield: 0, radius: 122, speed: 0.28, phase: 3.4, yAmp: 34, hitRadius: 11.5 },
      );
    } else if (tier >= 3) {
      specs.push(
        { kind: 'interceptor', name: `${system.name} Vanguard Alpha`, hp: 5, shield: 0, radius: 94, speed: 0.5, phase: 0.4, yAmp: 24, hitRadius: 11 },
        { kind: 'interceptor', name: `${system.name} Vanguard Beta`, hp: 5, shield: 0, radius: 108, speed: 0.44, phase: 2.6, yAmp: 28, hitRadius: 11 },
        { kind: 'frigate', name: `${system.name} Sector Frigate`, hp: 14, shield: 10, radius: 82, speed: 0.24, phase: 4.7, yAmp: 18, hitRadius: 15.5, isBoss: true },
      );
    }

    for (let i = 0; i < specs.length; i++) {
      const cfg = specs[i];
      const { mesh, shieldMesh, laserMesh } = buildCraftMesh(cfg.kind, system.tintHex);
      parent.add(mesh);
      if (laserMesh) parent.add(laserMesh);
      const pos = new THREE.Vector3(
        relicPos.x + Math.cos(cfg.phase) * cfg.radius,
        relicPos.y + Math.sin(cfg.phase * 1.4) * cfg.yAmp,
        relicPos.z + Math.sin(cfg.phase) * cfg.radius,
      );
      mesh.position.copy(pos);
      this.units.push({
        id: `${system.id}-${cfg.kind}-${i + 1}`,
        kind: cfg.kind,
        name: cfg.name,
        isBoss: Boolean(cfg.isBoss),
        isSectorUnit: true,
        mesh,
        shieldMesh,
        laserMesh,
        anchor: relicPos.clone(),
        radius: cfg.radius,
        speed: cfg.speed,
        phase: cfg.phase,
        yAmp: cfg.yAmp,
        pos,
        vel: new THREE.Vector3(),
        hp: cfg.hp,
        maxHp: cfg.hp,
        shield: cfg.shield,
        maxShield: cfg.shield,
        hitRadius: cfg.hitRadius,
        alive: true,
        hitFlash: 0,
        cryoT: 0,
        fireCool: 1.95 + i * 0.55,
        lockTimer: 0,
        lockTarget: new THREE.Vector3(),
      });
    }

    this._boltIdx = 0;
    this._hasBolts = false;
    this._bolts = Array.from({ length: BOLT_MAX }, () => ({
      life: 0,
      speed: BOLT_SPEED,
      dmg: 14,
      pos: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      raider: null,
    }));
    this.boltMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.32, 0.32, 6.4, 6),
      new THREE.MeshBasicMaterial({ color: 0xff5a76, fog: false }),
      BOLT_MAX,
    );
    this.boltMesh.layers.set(1);
    this.boltMesh.frustumCulled = false;
    this.boltMesh.count = 0;
    parent.add(this.boltMesh);

    this._ringIdx = 0;
    this._hasRings = false;
    this._rings = Array.from({ length: 8 }, () => ({
      life: 0,
      maxLife: 0.72,
      size: 14,
      pos: new THREE.Vector3(),
    }));
    this.ringMesh = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.7, 1.0, 24),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      }),
      8,
    );
    this.ringMesh.layers.set(1);
    this.ringMesh.frustumCulled = false;
    this.ringMesh.count = 0;
    parent.add(this.ringMesh);
  }

  get targets() { return this.units; }
  get raiders() { return this.units; }

  bind({ ownerCombat = null, pack = null, onEvent = null, onHarvest = null, onSectorClear = null } = {}) {
    this.ownerCombat = ownerCombat;
    this.pack = pack;
    this.onEvent = onEvent;
    this.onHarvest = onHarvest;
    this.onSectorClear = onSectorClear;
  }

  _spawnRing(pos, size = 14, color = 0xff5e78, life = 0.72) {
    this._hasRings = true;
    const i = this._ringIdx++ % this._rings.length;
    const rg = this._rings[i];
    rg.pos.copy(pos);
    rg.life = rg.maxLife = life;
    rg.size = size;
    this.ringMesh.setColorAt(i, this._color.setHex(color));
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
  }

  hitRaider(unit, damage = 1, opts = null) {
    if (!unit || !unit.alive) return false;
    let dmg = damage;
    if (opts) {
      if ((opts.hitShield ?? 0) > 0 && this.ownerCombat && this.ownerCombat.shield < this.ownerCombat.maxShield) {
        this.ownerCombat.shield = Math.min(this.ownerCombat.maxShield, this.ownerCombat.shield + opts.hitShield);
      }
      if (opts.isMissile && (unit.cryoT ?? 0) > 0 && (opts.shatterMul ?? 1) > 1) {
        dmg *= opts.shatterMul;
        unit.cryoT = 0;
        this._spawnRing(unit.pos, 20, 0x7ce8ff, 0.75);
        this.ownerCombat?.cue?.('CRYO SHATTER', `${unit.name.toUpperCase()} · SHATTERED`, 'cyan');
        this.onEvent?.('cryoShatter', { raider: unit, pos: unit.pos, damage: dmg });
      }
      if ((opts.cryoSec ?? 0) > 0) {
        unit.cryoT = Math.max(unit.cryoT ?? 0, opts.cryoSec);
      }
    }

    unit.hitFlash = 0.22;
    if (unit.shield > 0) {
      const shieldDmg = dmg * (opts?.shieldDmgMul ?? 1);
      const overflow = Math.max(0, shieldDmg - unit.shield);
      unit.shield = Math.max(0, unit.shield - shieldDmg);
      if (unit.shield <= 0) {
        if (unit.shieldMesh) unit.shieldMesh.visible = false;
        this._spawnRing(unit.pos, 24, 0x6ef3ff, 0.85);
        this.onEvent?.('frigateShieldBreak', { raider: unit, pos: unit.pos });
        this.ownerCombat?.cue?.('SHIELD COLLAPSE', `${unit.name.toUpperCase()} HULL EXPOSED`, 'cyan');
      }
      if (overflow > 0) unit.hp = Math.max(0, unit.hp - overflow);
    } else {
      unit.hp = Math.max(0, unit.hp - dmg);
    }

    if (unit.hp > 0) {
      this.onEvent?.('raiderHit', { raider: unit, hp: unit.hp, maxHp: unit.maxHp, shield: unit.shield, maxShield: unit.maxShield });
      return true;
    }

    unit.alive = false;
    unit.mesh.visible = false;
    if (unit.laserMesh) unit.laserMesh.visible = false;
    this._spawnRing(unit.pos, unit.isBoss ? 34 : 15, unit.isBoss ? 0xffbc55 : 0xff5e78, unit.isBoss ? 1.15 : 0.72);
    if (unit.isBoss) this._spawnRing(unit.pos, 46, 0x7ef6ff, 0.9);

    const table = REWARDS[unit.kind] || REWARDS.interceptor;
    const deposited = {};
    for (const [item, qty] of Object.entries(table)) {
      const took = this.pack ? this.pack.add(item, qty) : qty;
      if (took > 0) deposited[item] = took;
    }
    if (this.ownerCombat) this.ownerCombat.kills += 1;
    this.onHarvest?.(deposited, unit);
    this.onEvent?.('raiderDown', {
      raider: unit,
      isAce: unit.kind === 'sniper',
      isBoss: unit.isBoss,
      isSectorUnit: true,
      deposited,
    });

    if (!this.cleared && this.units.length > 0 && this.units.every((u) => !u.alive)) {
      this.cleared = true;
      this.onSectorClear?.(this.system, unit);
    }
    return true;
  }

  _fireVolley(unit, targetPos, targetVel) {
    this._hasBolts = true;
    const dist = unit.pos.distanceTo(targetPos);
    const spd = unit.kind === 'sniper' ? SNIPER_BOLT_SPEED : BOLT_SPEED;
    const leadT = Math.min(0.42, dist / spd) * 0.55;
    this._w.copy(targetPos);
    if (targetVel) this._w.addScaledVector(targetVel, leadT);
    const spread = unit.kind === 'frigate' ? [-0.075, 0, 0.075] : [0];
    const dmg = unit.kind === 'sniper' ? 24 : unit.kind === 'frigate' ? 18 : 14;
    for (const ang of spread) {
      const b = this._bolts[this._boltIdx++ % BOLT_MAX];
      b.pos.copy(unit.pos);
      b.dir.subVectors(this._w, b.pos).normalize();
      if (ang !== 0) {
        this._v.crossVectors(b.dir, UP);
        if (this._v.lengthSq() > 1e-4) {
          this._v.normalize();
          b.dir.addScaledVector(this._v, ang).normalize();
        }
      }
      b.speed = spd;
      b.dmg = dmg;
      b.life = BOLT_LIFE;
      b.raider = unit;
    }
    this.onEvent?.('raiderFire', { raider: unit, pos: unit.pos, sniper: unit.kind === 'sniper' });
  }

  update(dt, t, shipPos, { shuttle = null, camera = null } = {}) {
    if (dt <= 0) return 0;
    let totalDamage = 0;
    let anyEngaged = false;
    let bossEngaged = false;
    let warn = '';

    for (const u of this.units) {
      if (!u.alive) continue;
      if (u.cryoT > 0) u.cryoT = Math.max(0, u.cryoT - dt);
      const cryoSlow = u.cryoT > 0 ? 0.6 : 1;

      const prevX = u.pos.x, prevY = u.pos.y, prevZ = u.pos.z;
      u.phase += u.speed * cryoSlow * dt;
      const dist = shipPos ? u.pos.distanceTo(shipPos) : Infinity;
      const engage = Boolean(shuttle && shipPos && dist < ENGAGE_RANGE);
      if (engage) {
        anyEngaged = true;
        if (u.isBoss) bossEngaged = true;
      }

      if (engage) {
        this._v.subVectors(shipPos, u.anchor).clampLength(0, 220).add(u.anchor);
        const orbitR = u.kind === 'sniper' ? 148 : u.kind === 'frigate' ? 115 : 88;
        const tx = this._v.x + Math.cos(u.phase * 1.25) * orbitR;
        const ty = this._v.y + Math.sin(u.phase * 1.6) * 30 + 10;
        const tz = this._v.z + Math.sin(u.phase * 1.25) * orbitR;
        this._v.set(tx, ty, tz).sub(u.pos).multiplyScalar(1 - Math.exp(-1.5 * dt));
        const maxSpd = (u.kind === 'frigate' ? 105 : u.kind === 'sniper' ? 120 : 165) * cryoSlow;
        u.pos.add(this._v.clampLength(0, maxSpd * dt));

        if (u.kind === 'sniper') {
          if (u.lockTimer > 0) {
            u.lockTimer -= dt * cryoSlow;
            warn = 'Rail-Drone lock · Roll or evade';
            if (u.laserMesh) {
              u.laserMesh.visible = true;
              const end = u.lockTarget.lerp(shipPos, 1 - Math.exp(-4.5 * dt));
              this._v.subVectors(end, u.pos);
              const len = Math.max(2, this._v.length());
              u.laserMesh.position.copy(u.pos).addScaledVector(this._v, 0.5);
              u.laserMesh.quaternion.setFromUnitVectors(UP, this._v.normalize());
              u.laserMesh.scale.set(1 + Math.sin(t * 28) * 0.35, len, 1 + Math.sin(t * 28) * 0.35);
            }
            if (u.lockTimer <= 0) {
              if (u.laserMesh) u.laserMesh.visible = false;
              u.fireCool = 3.1;
              this._fireVolley(u, u.lockTarget, null);
            }
          } else {
            if (u.laserMesh) u.laserMesh.visible = false;
            u.fireCool -= dt * cryoSlow;
            if (u.fireCool <= 0 && dist > 45) {
              u.lockTimer = 1.15;
              u.lockTarget.copy(shipPos);
              this.onEvent?.('sniperLock', { raider: u, pos: u.pos });
            }
          }
        } else {
          u.fireCool -= dt * cryoSlow;
          if (u.fireCool <= 0 && dist > 30) {
            u.fireCool = u.kind === 'frigate' ? 2.15 : 1.75;
            this._fireVolley(u, shipPos, shuttle.vel);
          }
        }
      } else {
        if (u.laserMesh) u.laserMesh.visible = false;
        u.lockTimer = 0;
        const tx = u.anchor.x + Math.cos(u.phase) * u.radius;
        const ty = u.anchor.y + Math.sin(u.phase * 1.4) * u.yAmp;
        const tz = u.anchor.z + Math.sin(u.phase) * u.radius;
        const k = 1 - Math.exp(-2.0 * dt);
        u.pos.x += (tx - u.pos.x) * k;
        u.pos.y += (ty - u.pos.y) * k;
        u.pos.z += (tz - u.pos.z) * k;
      }

      u.vel.set((u.pos.x - prevX) / dt, (u.pos.y - prevY) / dt, (u.pos.z - prevZ) / dt);
      u.mesh.position.copy(u.pos);
      if (u.vel.lengthSq() > 1) {
        this._w.copy(u.pos).add(u.vel);
        u.mesh.lookAt(this._w);
        u.mesh.rotateZ(Math.sin(u.phase * 1.4) * (engage ? 0.55 : 0.24));
      }
      if (u.shieldMesh && u.shieldMesh.visible) {
        u.shieldMesh.rotation.y = t * 0.85;
        u.shieldMesh.rotation.x = t * 0.35;
        u.shieldMesh.material.opacity = 0.32 + 0.16 * (u.shield / Math.max(1, u.maxShield)) + 0.08 * Math.sin(t * 7);
      }
      if (u.hitFlash > 0) {
        u.hitFlash = Math.max(0, u.hitFlash - dt);
        const sc = u.hitFlash > 0 ? 1 + Math.sin((u.hitFlash / 0.22) * Math.PI) * 0.15 : 1;
        u.mesh.scale.setScalar(sc);
      }
    }

    this.engaged = anyEngaged;
    this.bossActive = bossEngaged;
    this.warning = warn;

    if (this._hasBolts || this.boltMesh.count > 0) {
      for (let i = 0; i < BOLT_MAX; i++) {
        const b = this._bolts[i];
        if (b.life > 0) {
          const step = (b.speed || BOLT_SPEED) * dt;
          let hit = false;
          if (shuttle && shipPos) {
            const tHit = segSphereHit(b.pos, b.dir, step, shipPos, SHUTTLE_HIT_RADIUS);
            if (tHit >= 0) {
              hit = true;
              b.life = 0;
              if (this.ownerCombat) {
                this.ownerCombat.incoming(shuttle, b.raider, b.dmg);
              } else {
                totalDamage += b.dmg;
              }
            }
          }
          if (!hit) {
            b.pos.addScaledVector(b.dir, step);
            b.life = Math.max(0, b.life - dt);
          }
        }
      }
      updateOrientedInstances(this._bolts, this.boltMesh);
      this._hasBolts = this.boltMesh.count > 0;
    }

    if (this._hasRings || this.ringMesh.count > 0) {
      updateExpandingRings(this._rings, this.ringMesh, dt, camera, 2.8);
      this._hasRings = this.ringMesh.count > 0;
    }

    return totalDamage;
  }
}
