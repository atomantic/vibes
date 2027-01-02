// Orbital patrols, the Bellwether and the fleet's deflector systems. Pure
// Three.js so Node can exercise the full dogfight loop without a DOM.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { Bellwether } from './bellwether.js';
import { LanternMoths } from './lanternMoths.js';
import { segSphereHit, updateOrientedInstances, updateExpandingRings } from './spaceUtil.js';

export const RAIDER_HP = 4;
export const ACE_HP = 10;
export const SHIELD_MAX = 100;
export const HULL_MAX = 60;
const ENEMY_BOLT_MAX = 28;
const ENEMY_BOLT_SPEED = 270;
const ENEMY_BOLT_LIFE = 1.65;
const ENGAGE_RANGE = 250;
const SHUTTLE_HIT_RADIUS = 11.5;
const RAIDER_HIT_RADIUS = 11.0;
const REWARD = { sungold: 12, core: 1 };
const ACE_REWARD = { sungold: 25, core: 2 };
const FLAGSHIP_REWARD = { sungold: 45, core: 4 };
const UP = new THREE.Vector3(0, 1, 0);

// +Z is the nose. Split scissor wings and a ring around the rail optic echo
// the silhouette of their flagship. The ace carries a gold twin boom instead.
function buildRaiderMesh(mats, ace) {
  const b = new Builder();
  const hull = mats?.shipHullDark || new THREE.MeshBasicMaterial({ color: 0x564866 });
  const trim = ace ? (mats?.suitWhite || hull) : (mats?.rust || hull);
  const lamp = new THREE.MeshBasicMaterial({ color: ace ? 0xffc94d : 0xff4c6b, fog: false });
  const axial = { rotX: Math.PI / 2 };
  b.cyl(0.58, 2.35, 9.6, 6, hull, 0, 0, 0, axial);
  b.cyl(0.44, 0.76, 2, 6, lamp, 0, 0, 4.5, { ...axial, ink: false });
  b.cyl(1.15, 1.65, 5, 5, trim, 0, 0.76, -1.3, axial);
  b.add(new THREE.TorusGeometry(1.6, 0.24, 5, 12).translate(0, 0, -4.75), lamp, { ink: false });
  b.cyl(0.85, 0, 4, 8, lamp, 0, 0, -6.6, { ...axial, ink: false });
  for (const side of [-1, 1]) {
    const sweep = { rotY: side * 0.55, rotZ: side * 0.18 };
    b.box(6.9, 0.54, 3.1, trim, side * 3.9, 0, -1.3, sweep);
    b.box(5.8, 0.33, 0.34, lamp, side * 4.3, 0, -0.02, { ...sweep, ink: false });
    b.box(0.66, 2.3, 4.3, hull, side * 6.6, 0.83, -2.9, { rotZ: side * -0.28 });
    b.box(0.38, 1.2, 2.2, lamp, side * 6.92, 1.7, -3.5, { rotZ: side * -0.28, ink: false });
    if (ace) {
      b.box(0.9, 1.2, 10, hull, side * 4.5, 0.6, 0);
      b.box(0.45, 0.48, 3, lamp, side * 4.5, 0.6, 4.5, { ink: false });
      b.box(5.8, 0.48, 2, trim, side * 2.6, 0.2, 2.4, { rotY: -side * 0.31 });
    }
  }
  if (ace) b.add(new THREE.TorusGeometry(2.75, 0.22, 5, 12).translate(0, 0, 1), lamp, { ink: false });
  const mesh = new THREE.Group();
  const body = b.finish(mesh);
  if (ace) body.scale.setScalar(1.35);
  return mesh;
}

export class SpaceCombat {
  constructor(scene, { space, mats = null, pack = null, onEvent = null, onHarvest = null } = {}) {
    this.scene = scene;
    this.space = space;
    this.pack = pack;
    this.onEvent = onEvent;
    this.onHarvest = onHarvest;

    this.group = new THREE.Group();
    this.scene?.add(this.group);

    this.shield = SHIELD_MAX;
    this.maxShield = SHIELD_MAX;
    this.hull = HULL_MAX;
    this.maxHull = HULL_MAX;
    this.shieldDelay = 0;
    this.shieldDelayMul = 1;
    this.aegisNovaRadius = 0;
    this.aegisNovaDmg = 0;
    this.kills = 0;
    this.engaged = false;
    this.raiders = [];
    this.shipClass = 'fighter';
    this.evaded = false;

    const anchors = [];
    if (space?.vespera?.pos) {
      anchors.push(
        { name: 'Vespera Raider Alpha', anchor: space.vespera.pos, radius: 132, speed: 0.42, phase: 0.2, yAmp: 22 },
        { name: 'Vespera Raider Beta', anchor: space.vespera.pos, radius: 148, speed: 0.37, phase: 2.3, yAmp: 28 },
        { name: 'Vespera Raider Gamma', anchor: space.vespera.pos, radius: 122, speed: 0.46, phase: 4.4, yAmp: 18 },
        { name: 'Vespera Sovereign Ace', anchor: space.vespera.pos, radius: 162, speed: 0.48, phase: 5.5, yAmp: 34, isAce: true },
      );
    }
    if (space?.halcyon?.pos) {
      anchors.push(
        { name: 'Halcyon Interceptor 01', anchor: space.halcyon.pos, radius: 128, speed: 0.44, phase: 0.8, yAmp: 24 },
        { name: 'Halcyon Interceptor 02', anchor: space.halcyon.pos, radius: 144, speed: 0.39, phase: 3.9, yAmp: 20 },
      );
    }

    const patrol = anchors.length ? buildRaiderMesh(mats, false) : null;
    for (let i = 0; i < anchors.length; i++) {
      const cfg = anchors[i];
      const isAce = Boolean(cfg.isAce);
      const mesh = isAce ? buildRaiderMesh(mats, true) : patrol.clone();
      this.group.add(mesh);
      const pos = new THREE.Vector3(
        cfg.anchor.x + Math.cos(cfg.phase) * cfg.radius,
        cfg.anchor.y + Math.sin(cfg.phase * 1.5) * cfg.yAmp,
        cfg.anchor.z + Math.sin(cfg.phase) * cfg.radius,
      );
      mesh.position.copy(pos);
      const maxHp = isAce ? ACE_HP : RAIDER_HP;
      this.raiders.push({
        id: `raider-${i + 1}`,
        name: cfg.name,
        isAce,
        mesh,
        anchor: cfg.anchor.clone(),
        radius: cfg.radius,
        speed: cfg.speed,
        phase: cfg.phase,
        yAmp: cfg.yAmp,
        pos,
        vel: new THREE.Vector3(),
        hp: maxHp,
        maxHp,
        hitRadius: isAce ? RAIDER_HIT_RADIUS * 1.35 : RAIDER_HIT_RADIUS,
        alive: true,
        hitFlash: 0,
        cryoT: 0,
        fireCool: 1.2 + (i % 3) * 0.45,
        respawnTimer: 0,
      });
    }

    this.flagship = new Bellwether(this.group, mats);
    this.moths = new LanternMoths(this.group);
    this._targets = [...this.raiders, ...this.flagship.relays, this.flagship];

    // Instanced crimson plasma bolts fired by Raiders
    this._boltIdx = 0;
    this._hasBolts = false;
    this._bolts = Array.from({ length: ENEMY_BOLT_MAX }, () => ({
      life: 0,
      pos: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      raider: null,
    }));
    const boltGeo = new THREE.CylinderGeometry(0.32, 0.32, 6.2, 6);
    const boltMat = new THREE.MeshBasicMaterial({ color: 0xff5470, fog: false });
    this.boltMesh = new THREE.InstancedMesh(boltGeo, boltMat, ENEMY_BOLT_MAX);
    this.boltMesh.layers.set(1);
    this.boltMesh.frustumCulled = false;
    this.boltMesh.count = 0;
    this.group.add(this.boltMesh);

    // Instanced explosion shockwave rings
    this._ringIdx = 0;
    this._hasRings = false;
    this._rings = Array.from({ length: 6 }, () => ({
      life: 0,
      maxLife: 0.65,
      size: 12,
      pos: new THREE.Vector3(),
    }));
    const ringGeo = new THREE.RingGeometry(0.7, 1.0, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, fog: false,
    });
    this.ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, 6);
    this.ringMesh.layers.set(1);
    this.ringMesh.frustumCulled = false;
    this.ringMesh.count = 0;
    this.group.add(this.ringMesh);

    // The shield flashes around the *outside* of the hull. Keep the cockpit
    // view unobstructed and leave the forward third of the screen clear.
    this.deflector = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({
      wireframe: true, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending, fog: false,
    }));
    this.deflector.layers.set(1);
    this.deflector.visible = false;
    this.deflectTime = 0;
    this.group.add(this.deflector);

    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
    this._color = new THREE.Color();
  }

  setShipSpec(spec) {
    this.shipClass = spec?.id ?? 'fighter';
    this.shieldDelayMul = spec?.mods?.shieldDelayMul ?? 1;
    this.aegisNovaRadius = spec?.mods?.aegisNovaRadius ?? 0;
    this.aegisNovaDmg = spec?.mods?.aegisNovaDmg ?? 0;
    const prevS = this.maxShield || SHIELD_MAX;
    const prevH = this.maxHull || HULL_MAX;
    const nextS = spec?.mods?.shieldMax ?? SHIELD_MAX;
    const nextH = spec?.mods?.hullMax ?? HULL_MAX;
    const ratioS = prevS > 0 ? this.shield / prevS : 1;
    const ratioH = prevH > 0 ? this.hull / prevH : 1;
    this.maxShield = nextS;
    this.maxHull = nextH;
    this.shield = Math.min(nextS, Math.round(nextS * ratioS));
    this.hull = Math.min(nextH, Math.round(nextH * ratioH));
  }

  get targets() { return this.flagship.engaged ? this._targets : this.raiders; }

  cue(title, detail, tone) { this.onEvent?.('combatCue', { title, detail, tone }); }

  _deflect(color) {
    this.deflectTime = 0.38;
    this.deflector.material.color.setHex(color);
  }

  _spawnRing(pos, size = 12, color = 0xff5e78, life = 0.65) {
    this._hasRings = true;
    const i = this._ringIdx++ % this._rings.length;
    const rg = this._rings[i];
    rg.pos.copy(pos);
    rg.life = rg.maxLife = life;
    rg.size = size;
    this.ringMesh.setColorAt(i, this._color.setHex(color));
    this.ringMesh.instanceColor.needsUpdate = true;
  }

  // Every weapon and the Interceptor's counterfire use the same shield gate.
  hitRaider(raider, damage = 1, opts = null) {
    if (!raider || !raider.alive) return false;
    if ((raider.isFlagship || raider.isRelay) && !this.flagship.canHit(raider)) return false;
    let dmg = damage;
    if (opts) {
      if ((raider.isRelay || (raider.shield ?? 0) > 0) && (opts.shieldDmgMul ?? 1) > 1) {
        dmg *= opts.shieldDmgMul;
      }
      if ((opts.hitShield ?? 0) > 0 && this.shield < this.maxShield) {
        this.shield = Math.min(this.maxShield, this.shield + opts.hitShield);
      }
      if (opts.isMissile && (raider.cryoT ?? 0) > 0 && (opts.shatterMul ?? 1) > 1) {
        dmg *= opts.shatterMul;
        raider.cryoT = 0;
        this._spawnRing(raider.pos, 18, 0x7ce8ff, 0.72);
        this.cue('CRYO SHATTER', `${raider.name.toUpperCase()} · SHATTERED`, 'cyan');
        this.onEvent?.('cryoShatter', { raider, pos: raider.pos, damage: dmg });
      }
      if ((opts.cryoSec ?? 0) > 0 && !raider.isFlagship) {
        raider.cryoT = Math.max(raider.cryoT ?? 0, opts.cryoSec);
      }
    }
    raider.hitFlash = 0.22;
    raider.hp = Math.max(0, raider.hp - dmg);
    if (raider.hp > 0) {
      this.onEvent?.('raiderHit', { raider, hp: raider.hp, maxHp: raider.maxHp });
      return true;
    }
    raider.alive = false;
    raider.mesh.visible = false;
    if (raider.isRelay) {
      this.flagship.breakRelay(raider, this);
      this.onEvent?.('raiderHit', { raider, hp: 0, maxHp: raider.maxHp });
      return true;
    }
    if (raider.isFlagship) {
      raider.disengage();
      this.moths.release(raider);
      this._spawnRing(raider.pos, 35, 0xffbc55, 1.25);
      this._spawnRing(raider.pos, 47, 0xff707e, 0.95);
      for (const b of this._bolts) if (b.raider?.isRelay) b.life = 0;
    }
    raider.respawnTimer = raider.isFlagship ? 90 : 45;
    this.kills += 1;
    this._spawnRing(raider.pos);

    const deposited = {};
    const table = raider.isFlagship ? FLAGSHIP_REWARD : raider.isAce ? ACE_REWARD : REWARD;
    for (const [item, qty] of Object.entries(table)) {
      const took = this.pack ? this.pack.add(item, qty) : qty;
      if (took > 0) deposited[item] = took;
    }
    this.onHarvest?.(deposited, raider);
    this.onEvent?.('raiderDown', {
      raider, isAce: Boolean(raider.isAce), isFlagship: Boolean(raider.isFlagship),
      kills: this.kills, deposited,
    });
    return true;
  }

  // Reward timing, not the number of projectiles in a single salvo.
  _counter(shuttle, attacker) {
    const pos = shuttle.group.position;
    this.evaded = true;
    shuttle.boostFuel = Math.min(1, (shuttle.boostFuel ?? 0) + 0.25);
    this.onEvent?.('rollEvade', { raider: attacker, pos });
    if (this.shipClass === 'explorer') {
      this._deflect(0xcba6ff);
      for (const b of this._bolts) b.life = 0;
      for (const r of this.raiders) r.fireCool = Math.max(r.fireCool, 3);
      if (this.flagship.engaged) this.flagship.jam();
      this._spawnRing(pos, 23, 0x8ef4ff);
      this.cue('DEAD AIR', 'ORDNANCE PURGED · 3s JAM', 'cyan');
    } else if (this.shipClass === 'hauler') {
      this._deflect(0x72ffb4);
      this.hull = Math.min(this.maxHull, this.hull + 9);
      this.shield = Math.min(this.maxShield, this.shield + 36);
      this._spawnRing(pos, 10, 0x72ffb4);
      this.cue('SALVAGE FIELD', 'ARMOR & SHIELD RECHARGED', 'cyan');
    } else {
      this._deflect(0xffd976);
      const target = attacker?.isFlagship && attacker.shielded
        ? attacker.relays.find((r) => r.alive)
        : attacker;
      if (target?.alive) {
        this._spawnRing(target.pos, 9, 0xffd976);
        this.cue('RETURN FIRE', target.name.toUpperCase(), 'amber');
        this.hitRaider(target, attacker.isFlagship ? 15 : 3);
      }
    }
    if (this.aegisNovaRadius > 0) {
      this._deflect(0x83ffcd);
      this._spawnRing(pos, this.aegisNovaRadius * 0.7, 0x83ffcd, 0.7);
      for (const b of this._bolts) {
        if (b.life > 0 && b.pos.distanceTo(pos) <= this.aegisNovaRadius) b.life = 0;
      }
      for (const r of this.targets) {
        if (r.alive && !r.shielded && r.pos.distanceTo(pos) <= this.aegisNovaRadius + (r.hitRadius || 10)) {
          this.hitRaider(r, this.aegisNovaDmg || 4, { shieldDmgMul: 1.5 });
        }
      }
      this.onEvent?.('aegisNova', { pos, radius: this.aegisNovaRadius });
      this.cue('AEGIS NOVA', 'REACTIVE PULSE DISCHARGED', 'cyan');
    }
  }

  // Raiders and the flagship share the same hit/repair order, including
  // shield overflow strong enough to breach the hull in a single shot.
  incoming(shuttle, attacker, damage) {
    if (shuttle.rollTimer > 0) {
      if (!this.evaded) this._counter(shuttle, attacker);
      return;
    }
    this.shieldDelay = 3.6 * (this.shieldDelayMul || 1);
    const shielded = this.shield > 0;
    const overflow = Math.max(0, damage - this.shield);
    this.shield = Math.max(0, this.shield - damage);
    this.hull = Math.max(0, this.hull - overflow);
    if (shielded) this._deflect(this.shield > 0 ? 0x84f7ff : 0xff5542);
    let ev = this.shield > 0 ? 'shieldHit' : shielded ? 'shieldBreak' : 'hullHit';
    if (overflow > 0 && this.hull <= this.maxHull * 0.25 && this.pack?.patchHull?.()) {
      this.hull += Math.round(this.maxHull * 0.4);
      this.cue('HULL PATCH', 'INTEGRITY +40%', 'cyan');
    }
    if (this.hull <= 0) {
      this.hull = Math.round(this.maxHull * 0.75);
      this.shield = Math.round(this.maxShield * 0.6);
      for (const b of this._bolts) b.life = 0;
      ev = 'hullBreach';
    }
    if (ev === 'hullBreach' || ev === 'shieldBreak') this._spawnRing(shuttle.group.position);
    this.onEvent?.(ev, { shield: this.shield, maxShield: this.maxShield, hull: this.hull, maxHull: this.maxHull, damage });
  }

  _fireBolt(raider, targetPos, targetVel) {
    this._hasBolts = true;
    const dist = raider.pos.distanceTo(targetPos);
    const leadT = Math.min(0.45, dist / ENEMY_BOLT_SPEED) * 0.55;
    this._w.copy(targetPos);
    if (targetVel) this._w.addScaledVector(targetVel, leadT);
    const offsets = raider.isAce ? [-4.2, 4.2] : [0];
    for (const off of offsets) {
      const b = this._bolts[this._boltIdx++ % ENEMY_BOLT_MAX];
      b.pos.copy(raider.pos);
      if (off !== 0) {
        this._v.subVectors(this._w, b.pos).cross(UP).normalize();
        b.pos.addScaledVector(this._v, off);
      }
      b.dir.subVectors(this._w, b.pos).normalize();
      b.life = ENEMY_BOLT_LIFE;
      b.raider = raider;
    }
    this.onEvent?.('raiderFire', { raider, pos: raider.pos });
  }

  update(dt, { active = false, shuttle = null, camera = null } = {}) {
    if (dt <= 0) return;

    // Recharge shuttle deflector shield smoothly out of fire, then nanorepair hull
    if (this.shieldDelay > 0) {
      this.shieldDelay = Math.max(0, this.shieldDelay - dt);
    } else if (this.shield < this.maxShield) {
      this.shield = Math.min(this.maxShield, this.shield + dt * 14);
    } else if (this.hull < this.maxHull) {
      this.hull = Math.min(this.maxHull, this.hull + dt * 5);
    }

    if (!shuttle?.rollTimer) this.evaded = false;

    if (!active) {
      this.engaged = false;
      if (!this.flagship.alive) {
        this.flagship.respawnTimer -= dt;
        if (this.flagship.respawnTimer <= 0) this.flagship.reset();
      } else if (this.flagship.engaged) {
        this.flagship.disengage();
      }
      this.moths.hide();
      this.deflectTime = 0;
      this.deflector.visible = false;

      for (const r of this.raiders) {
        if (r.cryoT > 0) r.cryoT = Math.max(0, r.cryoT - dt);
        if (!r.alive) {
          r.respawnTimer -= dt;
          if (r.respawnTimer <= 0) {
            r.alive = true;
            r.hp = r.maxHp;
            r.mesh.visible = true;
          }
        } else if (r.hitFlash > 0) {
          r.hitFlash = Math.max(0, r.hitFlash - dt);
          const sc = r.hitFlash > 0 ? 1 + Math.sin((r.hitFlash / 0.22) * Math.PI) * 0.16 : 1;
          r.mesh.scale.setScalar(sc);
        }
      }

      if (this._hasBolts || this.boltMesh.count > 0) {
        const step = ENEMY_BOLT_SPEED * dt;
        for (let i = 0; i < ENEMY_BOLT_MAX; i++) {
          const b = this._bolts[i];
          if (b.life > 0) {
            b.pos.addScaledVector(b.dir, step);
            b.life = Math.max(0, b.life - dt);
          }
        }
        updateOrientedInstances(this._bolts, this.boltMesh);
        this._hasBolts = this.boltMesh.count > 0;
      }

      if (this._hasRings || this.ringMesh.count > 0) {
        updateExpandingRings(this._rings, this.ringMesh, dt, camera, 2.8);
        this._hasRings = this.ringMesh.count > 0;
      }
      return;
    }

    const shipPos = shuttle ? shuttle.group.position : null;
    const shipVel = shuttle ? shuttle.vel : null;
    this.flagship.update(dt, shipPos ? shuttle : null, this);
    this.moths.update(dt, shipPos ? shuttle : null, this.pack?.codex?.dispatches?.has('orbit-link'));
    let anyEngaged = this.flagship.engaged;

    for (const r of this.raiders) {
      if (!r.alive) {
        r.respawnTimer -= dt;
        if (r.respawnTimer <= 0 && (!shipPos || shipPos.distanceTo(r.anchor) > ENGAGE_RANGE * 1.4)) {
          r.alive = true;
          r.hp = r.maxHp;
          r.mesh.visible = true;
        }
        continue;
      }

      if (r.cryoT > 0) r.cryoT = Math.max(0, r.cryoT - dt);
      const cryoSlow = r.cryoT > 0 ? 0.6 : 1;
      const prevX = r.pos.x, prevY = r.pos.y, prevZ = r.pos.z;
      r.phase += r.speed * cryoSlow * dt;
      const distToShip = shipPos ? r.pos.distanceTo(shipPos) : Infinity;
      const engage = Boolean(shipPos && distToShip < ENGAGE_RANGE);
      if (engage) anyEngaged = true;

      if (engage) {
        // Swooping combat orbit around the shuttle while staying near anchor
        // Do not drag a patrol across the belt into the next encounter.
        this._v.subVectors(shipPos, r.anchor).clampLength(0, 280).add(r.anchor);
        const tx = this._v.x + Math.cos(r.phase * 1.35) * 92;
        const ty = this._v.y + Math.sin(r.phase * 1.8) * 34 + 12;
        const tz = this._v.z + Math.sin(r.phase * 1.35) * 92;
        this._v.set(tx, ty, tz).sub(r.pos).multiplyScalar(1 - Math.exp(-1.5 * dt));
        r.pos.add(this._v.clampLength(0, (r.isAce ? 190 : 145) * cryoSlow * dt));
        r.fireCool -= dt * cryoSlow;
        if (r.fireCool <= 0 && distToShip > 28) {
          r.fireCool = 1.75 + Math.random() * 0.65;
          this._fireBolt(r, shipPos, shipVel);
        }
      } else {
        const tx = r.anchor.x + Math.cos(r.phase) * r.radius;
        const ty = r.anchor.y + Math.sin(r.phase * 1.5) * r.yAmp;
        const tz = r.anchor.z + Math.sin(r.phase) * r.radius;
        const k = 1 - Math.exp(-2.2 * dt);
        r.pos.x += (tx - r.pos.x) * k;
        r.pos.y += (ty - r.pos.y) * k;
        r.pos.z += (tz - r.pos.z) * k;
      }

      r.vel.set((r.pos.x - prevX) / dt, (r.pos.y - prevY) / dt, (r.pos.z - prevZ) / dt);
      r.mesh.position.copy(r.pos);
      if (r.vel.lengthSq() > 1) {
        this._w.copy(r.pos).add(r.vel);
        r.mesh.lookAt(this._w);
        r.mesh.rotateZ(Math.sin(r.phase * 1.5) * (engage ? 0.76 : 0.34));
      }

      if (r.hitFlash > 0) {
        r.hitFlash = Math.max(0, r.hitFlash - dt);
        const sc = r.hitFlash > 0 ? 1 + Math.sin((r.hitFlash / 0.22) * Math.PI) * 0.16 : 1;
        r.mesh.scale.setScalar(sc);
      }
    }
    this.engaged = anyEngaged;

    // Advance enemy plasma bolts & check hits / barrel-roll evades against the shuttle
    if (this._hasBolts || this.boltMesh.count > 0) {
      const step = ENEMY_BOLT_SPEED * dt;
      for (let i = 0; i < ENEMY_BOLT_MAX; i++) {
        const b = this._bolts[i];
        if (b.life > 0) {
          let hit = false;
          if (shipPos) {
            const tHit = segSphereHit(b.pos, b.dir, step, shipPos, SHUTTLE_HIT_RADIUS);
            if (tHit >= 0) {
              hit = true;
              b.life = 0;
              this.incoming(shuttle, b.raider, b.raider?.isAce ? 20 : 16);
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

    this.deflectTime = shipPos ? Math.max(0, this.deflectTime - dt) : 0;
    this.deflector.visible = this.deflectTime > 0 && !shuttle.cockpit;
    if (this.deflector.visible) {
      const f = this.deflectTime / 0.38;
      this.deflector.material.opacity = 0.7 * f;
      this.deflector.position.copy(shipPos);
      this.deflector.quaternion.copy(shuttle.group.quaternion);
      this.deflector.scale.set(16, 6.5, 12).multiplyScalar(1.18 - 0.18 * f);
    }

    // Expanding explosion rings
    if (this._hasRings || this.ringMesh.count > 0) {
      updateExpandingRings(this._rings, this.ringMesh, dt, camera, 2.8);
      this._hasRings = this.ringMesh.count > 0;
    }
  }

  reset() {
    this.shield = this.maxShield;
    this.hull = this.maxHull;
    this.shieldDelay = 0;
    this.kills = 0;
    this.engaged = false;
    this.evaded = false;
    this.flagship.reset();
    this.moths.reset();
    this.deflector.visible = false;
    this.deflectTime = 0;
    for (const r of this.raiders) {
      r.alive = true;
      r.hp = r.maxHp;
      r.hitFlash = 0;
      r.cryoT = 0;
      r.respawnTimer = 0;
      r.mesh.visible = true;
      r.mesh.scale.setScalar(1);
      r.pos.set(
        r.anchor.x + Math.cos(r.phase) * r.radius,
        r.anchor.y + Math.sin(r.phase * 1.5) * r.yAmp,
        r.anchor.z + Math.sin(r.phase) * r.radius,
      );
      r.mesh.position.copy(r.pos);
    }
    for (const b of this._bolts) b.life = 0;
    for (const rg of this._rings) rg.life = 0;
    this.boltMesh.count = 0;
    this.ringMesh.count = 0;
    this._hasBolts = false;
    this._hasRings = false;
  }
}
