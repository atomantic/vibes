// No Man's Sky-inspired Deep-Space Pirate Dreadnought & Galactic Core
// Singularity Sovereign Capital Boss (attached inside DeepSpace.enter()).
// Multi-subsystem trench run: break 2 Dorsal Shield Generator Domes ->
// disable 2 Aft Warp Drive Engines -> destroy the Main Reactor Citadel!
// Zero dynamic lights; every mesh/geometry/material lives inside `this.group`
// so DeepSpace.leave() disposes every GPU asset cleanly in a single pass.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { segSphereHit, updateOrientedInstances, updateExpandingRings } from './spaceUtil.js';

const HOME = new THREE.Vector3(0, 1100, 0);
const UP = new THREE.Vector3(0, 1, 0);
const BOLT_MAX = 18;
const BOLT_SPEED = 310;
const BOLT_LIFE = 1.8;
const SHUTTLE_HIT_RADIUS = 11.5;

export const DREADNOUGHT_ENGAGE_RANGE = 230;

export const DREADNOUGHT_SYSTEMS = Object.freeze({
  'cinder-verge': Object.freeze({
    id: 'cinder-verge',
    name: 'Kiln-Breaker Dreadnought',
    subtitle: 'Pirate Capital Siege Cruiser',
    offset: [-198, 54, -226],
    accentHex: 0xff5a42,
    shieldGenHp: 12,
    engineHp: 10,
    citadelHp: 34,
    reward: Object.freeze({ sungold: 42, beryl: 18, core: 3 }),
  }),
  'obsidian-reach': Object.freeze({
    id: 'obsidian-reach',
    name: 'Basalt-Crown Dreadnought',
    subtitle: 'Obsidian Raider Capital Carrier',
    offset: [204, -46, -234],
    accentHex: 0xb672ff,
    shieldGenHp: 12,
    engineHp: 10,
    citadelHp: 36,
    reward: Object.freeze({ sungold: 44, quartz: 24, core: 3 }),
  }),
  'eos-rift': Object.freeze({
    id: 'eos-rift',
    name: 'Storm-Weaver Dreadnought',
    subtitle: 'Ion-Rift Pirate Battleship',
    offset: [-210, -52, -242],
    accentHex: 0x7ef6ff,
    shieldGenHp: 14,
    engineHp: 12,
    citadelHp: 40,
    reward: Object.freeze({ sungold: 48, beryl: 28, core: 4 }),
  }),
  'galactic-core': Object.freeze({
    id: 'galactic-core',
    name: 'Singularity Sovereign Dreadnought',
    subtitle: 'First Choir Apex Capital Leviathan',
    offset: [-216, 48, -252],
    accentHex: 0xffcf66,
    shieldGenHp: 16,
    engineHp: 14,
    citadelHp: 52,
    reward: Object.freeze({ sungold: 65, beryl: 32, core: 5 }),
  }),
});

export const DREADNOUGHT_SYSTEM_IDS = Object.freeze(Object.keys(DREADNOUGHT_SYSTEMS));

function enamel(hex, fill = 0.24) {
  return new THREE.MeshLambertMaterial({ color: hex, emissive: hex, emissiveIntensity: fill, fog: false });
}

function lampMat(hex) {
  return new THREE.MeshBasicMaterial({ color: hex, fog: false });
}

export class SectorDreadnought {
  constructor(parent, system) {
    this.spec = DREADNOUGHT_SYSTEMS[system?.id] || null;
    this.system = system || null;
    this.active = Boolean(this.spec);
    this.alive = this.active;
    this.engaged = false;
    this.warning = '';
    this.group = new THREE.Group();
    this.subsystems = [];
    this.pos = new THREE.Vector3();

    this.ownerCombat = null;
    this.pack = null;
    this.onEvent = null;
    this.onHarvest = null;
    this.onDestroyed = null;

    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
    this._color = new THREE.Color();
    this._boltIdx = 0;
    this._hasBolts = false;
    this._ringIdx = 0;
    this._hasRings = false;
    this._fireCool = 2.4;
    this._lanceCool = 6.5;
    this._lanceLock = 0;
    this._lanceTarget = new THREE.Vector3();

    if (!this.active) return;

    this.pos.copy(HOME).add(new THREE.Vector3(...this.spec.offset));
    this.group.position.copy(this.pos);
    this.group.lookAt(HOME);
    parent.add(this.group);

    this._buildCapitalHull();
    this._buildProjectiles(parent);
    this._syncSubsystemWorldPositions();
  }

  _buildCapitalHull() {
    const b = new Builder();
    const hull = enamel(0x282138, 0.22);
    const armor = enamel(0x463a5c, 0.24);
    const trim = enamel(this.spec.accentHex, 0.28);
    const glow = lampMat(this.spec.accentHex);

    // 68-meter twin-prow Dreadnought spine with recessed dorsal trench
    b.box(14, 7.5, 58, hull, 0, 0, 0);
    for (const side of [-1, 1]) {
      // Flanking dreadnought trench walls & broadside wings
      b.box(7.2, 6.2, 52, armor, side * 12.2, 0.6, -2.0);
      b.box(9.5, 2.0, 26, trim, side * 18.8, -0.5, -4.0, { rotZ: side * 0.12 });
      b.box(1.1, 1.1, 40, glow, side * 15.6, 1.4, 2.0, { ink: false });
      // Forward prow tusks
      b.box(4.6, 4.0, 18, armor, side * 9.5, -0.6, 30.0, { rotY: -side * 0.12 });
      b.box(0.8, 0.8, 14, glow, side * 9.5, 1.2, 31.0, { ink: false });
    }
    // Aft command bridge tower
    b.box(11, 9.5, 12, armor, 0, 7.8, -16);
    b.box(9.2, 1.2, 1.0, glow, 0, 10.6, -9.8, { ink: false });
    // Central trench floor guide strips
    b.box(2.2, 0.4, 46, glow, 0, 3.85, 2, { ink: false });

    this.hullGroup = new THREE.Group();
    b.finish(this.hullGroup);
    this.group.add(this.hullGroup);

    // Wireframe Aegis Dome (collapses when both Shield Generator Domes are destroyed)
    this.aegisDome = new THREE.Mesh(
      new THREE.IcosahedronGeometry(38, 1),
      new THREE.MeshBasicMaterial({
        color: 0x6ef3ff,
        wireframe: true,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      }),
    );
    this.aegisDome.layers.set(1);
    this.group.add(this.aegisDome);

    // 2 Dorsal Shield Generator Domes in the trench
    const genGeo = new THREE.SphereGeometry(3.8, 12, 10);
    for (let i = 0; i < 2; i++) {
      const z = i === 0 ? 14 : -4;
      const mat = new THREE.MeshBasicMaterial({ color: 0x6ef3ff, fog: false });
      const mesh = new THREE.Mesh(genGeo, mat);
      mesh.position.set(0, 6.2, z);
      mesh.layers.set(1);
      this.group.add(mesh);
      this.subsystems.push({
        id: `${this.spec.id}-shield-${i + 1}`,
        kind: 'shieldGen',
        name: `Shield Generator ${i + 1}`,
        mesh,
        mat,
        localPos: new THREE.Vector3(0, 6.2, z),
        pos: new THREE.Vector3(),
        radius: 6.4,
        hp: this.spec.shieldGenHp,
        maxHp: this.spec.shieldGenHp,
        alive: true,
        exposed: true,
        isDreadnoughtPart: true,
      });
    }

    // 2 Aft Warp Drive Engines
    const engGeo = new THREE.CylinderGeometry(3.2, 3.6, 6.5, 10);
    engGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const mat = new THREE.MeshBasicMaterial({ color: 0xffa642, fog: false });
      const mesh = new THREE.Mesh(engGeo, mat);
      mesh.position.set(side * 12.2, 0.2, -30.5);
      mesh.layers.set(1);
      this.group.add(mesh);
      this.subsystems.push({
        id: `${this.spec.id}-engine-${i + 1}`,
        kind: 'warpEngine',
        name: `Warp Engine ${i === 0 ? 'Port' : 'Stbd'}`,
        mesh,
        mat,
        localPos: new THREE.Vector3(side * 12.2, 0.2, -30.5),
        pos: new THREE.Vector3(),
        radius: 6.8,
        hp: this.spec.engineHp,
        maxHp: this.spec.engineHp,
        alive: true,
        exposed: true,
        isDreadnoughtPart: true,
      });
    }

    // Central Main Reactor Citadel (exposed once Shield Generators are destroyed!)
    const citMat = new THREE.MeshBasicMaterial({ color: this.spec.accentHex, fog: false });
    const citMesh = new THREE.Mesh(new THREE.OctahedronGeometry(5.6, 1), citMat);
    citMesh.position.set(0, 7.6, 5);
    citMesh.layers.set(1);
    citMesh.visible = false;
    this.group.add(citMesh);
    this.citadel = {
      id: `${this.spec.id}-citadel`,
      kind: 'citadel',
      name: `${this.spec.name} Citadel Core`,
      mesh: citMesh,
      mat: citMat,
      localPos: new THREE.Vector3(0, 7.6, 5),
      pos: new THREE.Vector3(),
      radius: 9.5,
      hp: this.spec.citadelHp,
      maxHp: this.spec.citadelHp,
      alive: true,
      exposed: false,
      isDreadnoughtPart: true,
      isBoss: true,
    };
    this.subsystems.push(this.citadel);
  }

  _buildProjectiles(parent) {
    this._bolts = Array.from({ length: BOLT_MAX }, () => ({
      life: 0,
      speed: BOLT_SPEED,
      dmg: 16,
      pos: new THREE.Vector3(),
      dir: new THREE.Vector3(),
    }));
    this.boltMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.42, 0.42, 8.2, 6),
      new THREE.MeshBasicMaterial({ color: this.spec.accentHex, fog: false }),
      BOLT_MAX,
    );
    this.boltMesh.layers.set(1);
    this.boltMesh.frustumCulled = false;
    this.boltMesh.count = 0;
    parent.add(this.boltMesh);

    this._rings = Array.from({ length: 8 }, () => ({
      life: 0,
      maxLife: 0.9,
      size: 22,
      pos: new THREE.Vector3(),
    }));
    this.ringMesh = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.68, 1.0, 26),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.88,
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

    this.lanceMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.32, 1, 6, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xff3b5c,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      }),
    );
    this.lanceMesh.layers.set(1);
    this.lanceMesh.visible = false;
    this.lanceMesh.frustumCulled = false;
    parent.add(this.lanceMesh);
  }

  bind({ ownerCombat = null, pack = null, onEvent = null, onHarvest = null, onDestroyed = null } = {}) {
    this.ownerCombat = ownerCombat;
    this.pack = pack;
    this.onEvent = onEvent;
    this.onHarvest = onHarvest;
    this.onDestroyed = onDestroyed;
  }

  _syncSubsystemWorldPositions() {
    this.group.updateMatrixWorld(true);
    for (const sub of this.subsystems) {
      sub.pos.copy(sub.localPos).applyMatrix4(this.group.matrixWorld);
    }
  }

  get shieldsRemaining() {
    return this.subsystems.filter((s) => s.kind === 'shieldGen' && s.alive).length;
  }

  get enginesRemaining() {
    return this.subsystems.filter((s) => s.kind === 'warpEngine' && s.alive).length;
  }

  activeTargets() {
    if (!this.active || !this.alive) return [];
    return this.subsystems.filter((s) => s.alive && s.exposed);
  }

  _spawnRing(pos, size = 20, color = 0xffb84d, life = 0.9) {
    this._hasRings = true;
    const i = this._ringIdx++ % this._rings.length;
    const rg = this._rings[i];
    rg.pos.copy(pos);
    rg.life = rg.maxLife = life;
    rg.size = size;
    this.ringMesh.setColorAt(i, this._color.setHex(color));
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
  }

  rayHit(origin, dir, dist, pad = 1.4) {
    if (!this.active || !this.alive) return null;
    let best = null;
    for (const sub of this.subsystems) {
      if (!sub.alive || !sub.exposed) continue;
      const t = segSphereHit(origin, dir, dist, sub.pos, sub.radius + pad);
      if (t >= 0 && (!best || t < best.t)) {
        best = { t, sub };
      }
    }
    return best;
  }

  hitSubsystem(sub, dmg = 1) {
    if (!this.active || !this.alive || !sub || !sub.alive || !sub.exposed) return false;
    // Disabling warp engines grants 1.35x bonus damage to the exposed Citadel Core
    const citadelBonus = sub.kind === 'citadel' && this.enginesRemaining === 0 ? 1.35 : 1;
    sub.hp = Math.max(0, sub.hp - dmg * citadelBonus);
    if (sub.hp > 0) {
      this.onEvent?.('dreadnoughtHit', { sub, hp: sub.hp, maxHp: sub.maxHp, spec: this.spec });
      return true;
    }

    sub.alive = false;
    sub.mesh.visible = false;
    this._spawnRing(sub.pos, sub.kind === 'citadel' ? 52 : 22, sub.kind === 'shieldGen' ? 0x6ef3ff : 0xffb84d, sub.kind === 'citadel' ? 1.3 : 0.85);

    if (sub.kind === 'shieldGen') {
      this.onEvent?.('dreadnoughtShieldGenDown', { sub, remaining: this.shieldsRemaining, spec: this.spec });
      if (this.shieldsRemaining === 0) {
        if (this.aegisDome) this.aegisDome.visible = false;
        this.citadel.exposed = true;
        this.citadel.mesh.visible = true;
        this._spawnRing(this.pos, 46, 0x6ef3ff, 1.05);
        this.onEvent?.('dreadnoughtShieldsDown', { spec: this.spec, pos: this.pos.clone() });
      }
    } else if (sub.kind === 'warpEngine') {
      this.onEvent?.('dreadnoughtEngineDown', { sub, remaining: this.enginesRemaining, spec: this.spec });
    } else if (sub.kind === 'citadel') {
      this.alive = false;
      this.engaged = false;
      this.group.visible = false;
      this.lanceMesh.visible = false;
      this._spawnRing(this.pos, 68, this.spec.accentHex, 1.4);
      const deposited = {};
      for (const [item, qty] of Object.entries(this.spec.reward)) {
        const took = this.pack ? this.pack.add(item, qty) : qty;
        if (took > 0) deposited[item] = took;
      }
      if (this.ownerCombat) this.ownerCombat.kills += 1;
      this.onHarvest?.(deposited, this.citadel);
      this.onEvent?.('dreadnoughtDown', { spec: this.spec, system: this.system, deposited, pos: this.pos.clone() });
      this.onDestroyed?.(this.spec, this.system, deposited);
    }
    return true;
  }

  _fireBroadside(targetPos, targetVel) {
    this._hasBolts = true;
    const dist = this.pos.distanceTo(targetPos);
    const leadT = Math.min(0.45, dist / BOLT_SPEED) * 0.5;
    this._w.copy(targetPos);
    if (targetVel) this._w.addScaledVector(targetVel, leadT);

    for (const side of [-1, 1]) {
      const b = this._bolts[this._boltIdx++ % BOLT_MAX];
      b.pos.copy(this.pos).add(new THREE.Vector3(side * 14, 2, 0));
      b.dir.subVectors(this._w, b.pos).normalize();
      b.speed = BOLT_SPEED;
      b.dmg = 16;
      b.life = BOLT_LIFE;
    }
    this.onEvent?.('dreadnoughtFire', { pos: this.pos.clone(), spec: this.spec });
  }

  update(dt, t, shipPos, { shuttle = null, camera = null } = {}) {
    if (!this.active) return 0;
    if (this._hasRings || this.ringMesh.count > 0) {
      updateExpandingRings(this._rings, this.ringMesh, dt, camera, 3.2);
      this._hasRings = this.ringMesh.count > 0;
    }
    if (!this.alive || dt <= 0) {
      this.warning = '';
      return 0;
    }

    // Gentle capital-ship hover sway & shield dome pulse
    this.group.position.set(
      HOME.x + this.spec.offset[0] + Math.sin(t * 0.14) * 14,
      HOME.y + this.spec.offset[1] + Math.cos(t * 0.19) * 8,
      HOME.z + this.spec.offset[2] + Math.sin(t * 0.11) * 10,
    );
    this.pos.copy(this.group.position);
    this.group.rotation.z = Math.sin(t * 0.25) * 0.04;
    if (this.aegisDome?.visible) {
      this.aegisDome.rotation.y = t * 0.28;
      this.aegisDome.material.opacity = 0.26 + 0.08 * Math.sin(t * 4);
    }
    if (this.citadel.mesh.visible) {
      this.citadel.mesh.rotation.y = t * 1.1;
      this.citadel.mesh.rotation.x = t * 0.7;
    }
    this._syncSubsystemWorldPositions();

    const dist = shipPos ? this.pos.distanceTo(shipPos) : Infinity;
    const engage = Boolean(shuttle && shipPos && dist < DREADNOUGHT_ENGAGE_RANGE);
    this.engaged = engage;
    this.warning = '';

    let totalDamage = 0;
    if (engage) {
      this._fireCool -= dt;
      if (this._fireCool <= 0 && dist > 38) {
        this._fireCool = 2.35;
        this._fireBroadside(shipPos, shuttle.vel);
      }

      if (this._lanceLock > 0) {
        this._lanceLock -= dt;
        this.warning = `${this.spec.name} Plasma Lance · Barrel-roll!`;
        this.lanceMesh.visible = true;
        this._lanceTarget.lerp(shipPos, 1 - Math.exp(-3.6 * dt));
        this._v.subVectors(this._lanceTarget, this.pos);
        const len = Math.max(4, this._v.length());
        this.lanceMesh.position.copy(this.pos).addScaledVector(this._v, 0.5);
        this.lanceMesh.quaternion.setFromUnitVectors(UP, this._v.normalize());
        const w = 1.2 + Math.sin(t * 28) * 0.4;
        this.lanceMesh.scale.set(w, len, w);
        if (this._lanceLock <= 0) {
          this.lanceMesh.visible = false;
          this._lanceCool = 7.2;
          if (shipPos.distanceTo(this._lanceTarget) < 22) {
            if (this.ownerCombat) {
              this.ownerCombat.incoming(shuttle, this.citadel, 28);
            } else {
              totalDamage += 28;
            }
          }
        }
      } else {
        this.lanceMesh.visible = false;
        this._lanceCool -= dt;
        if (this._lanceCool <= 0 && dist > 55) {
          this._lanceLock = 1.45;
          this._lanceTarget.copy(shipPos);
          this.onEvent?.('dreadnoughtLanceLock', { pos: this.pos.clone(), spec: this.spec });
        }
      }
    } else {
      this._lanceLock = 0;
      this.lanceMesh.visible = false;
    }

    if (this._hasBolts || this.boltMesh.count > 0) {
      for (let i = 0; i < BOLT_MAX; i++) {
        const b = this._bolts[i];
        if (b.life > 0) {
          const step = b.speed * dt;
          let hit = false;
          if (shuttle && shipPos) {
            const tHit = segSphereHit(b.pos, b.dir, step, shipPos, SHUTTLE_HIT_RADIUS);
            if (tHit >= 0) {
              hit = true;
              b.life = 0;
              if (this.ownerCombat) this.ownerCombat.incoming(shuttle, this.citadel, b.dmg);
              else totalDamage += b.dmg;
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

    return totalDamage;
  }
}
