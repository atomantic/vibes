// Borderlands 4 / Cyberpunk 2077-inspired Armored Sentinel Cargo Convoy Heist
// patrolling Serath's open Western-Southern Frontier circuit.
// Consists of 1 heavy hovering KSC-Vanguard Carrier with 3 destructible Armored
// Cargo Locks + 2 flanking Interceptor Skimmers. Crack all 3 locks from foot,
// Zephyr-9 Hover Speeder, or Rover (or Visor Quickhack the escorts!) to trigger
// a massive 5-pillar Lootsplosion jackpot.
// 0 dynamic lights (Builder asyncInk merged hulls + layer-1 emissives).
import * as THREE from 'three';
import { Builder } from './builder.js';
import { clamp } from './util.js';

export const CONVOY_LOCK_HP = 95;
export const CONVOY_ESCORT_HP = 115;
export const CONVOY_RESPAWN_SECONDS = 180;
export const CONVOY_ENGAGE_RADIUS = 64;
export const CONVOY_LOCK_REWARD = Object.freeze({ sungold: 14, beryl: 10 });
export const CONVOY_ESCORT_REWARD = Object.freeze({ sungold: 12, ferrite: 16 });
export const CONVOY_BREACH_REWARD = Object.freeze({ sungold: 52, beryl: 28, ferrite: 30, core: 2 });

// 7-point open western-southern frontier highway loop (>75 m clear of Kestrel).
export const CONVOY_ROUTE = Object.freeze([
  Object.freeze({ x: -140, z: 12 }),
  Object.freeze({ x: -172, z: -62 }),
  Object.freeze({ x: -128, z: -148 }),
  Object.freeze({ x: -56, z: -214 }),
  Object.freeze({ x: 24, z: -146 }),
  Object.freeze({ x: -48, z: 86 }),
  Object.freeze({ x: -118, z: 72 }),
]);

const HOVER_HEIGHT = 2.35;
const BOLT_MAX = 14;
const BOLT_SPEED = 48;
const BOLT_LIFE = 1.8;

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

export class ArmoredConvoy {
  constructor(scene, { ground = () => -1.5, onEvent = null } = {}) {
    this.scene = scene;
    this.ground = ground;
    this.onEvent = onEvent;

    this.curve = new THREE.CatmullRomCurve3(
      CONVOY_ROUTE.map((p) => new THREE.Vector3(p.x, 0, p.z)),
      true,
      'centripetal',
    );
    this.routeT = 0.04;
    this.pos = new THREE.Vector3();
    this.yaw = 0;

    this.alive = true;
    this.engaged = false;
    this.respawnTimer = 0;
    this.breachT = 0;
    this.turretCool = 2.0;
    this.lastDist = Infinity;
    this._disposables = [];

    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._quat = new THREE.Quaternion();
    this._mat = new THREE.Matrix4();
    this._scale = new THREE.Vector3(1, 1, 1);

    this.root = new THREE.Group();
    this.hauler = new THREE.Group();
    this.root.add(this.hauler);

    this._buildHauler();
    this._buildEscorts();
    this._buildBolts();
    this._syncPositions(0);
    scene?.add(this.root);
  }

  _enamel(hex, fill = 0.24) {
    const m = new THREE.MeshLambertMaterial({ color: hex, emissive: hex, emissiveIntensity: fill });
    this._disposables.push(m);
    return m;
  }

  _glow(hex, opacity = 1) {
    const m = new THREE.MeshBasicMaterial({
      color: hex,
      transparent: opacity < 1,
      opacity,
      depthWrite: opacity >= 1,
    });
    this._disposables.push(m);
    return m;
  }

  _buildHauler() {
    const hullDark = this._enamel(0x28233a, 0.24);
    const armor = this._enamel(0x4c4366, 0.22);
    const gold = this._enamel(0xd9963a, 0.26);
    const redGlow = this._glow(0xff4c6b);
    const cyanGlow = this._glow(0x7ef6ff, 0.85);

    const b = new Builder({ asyncInk: true });
    // Twin armored cargo hull (12.4 m along +Z forward)
    b.box(4.6, 2.2, 11.4, hullDark, 0, 1.3, 0);
    b.box(5.4, 1.15, 7.6, armor, 0, 2.35, -0.4);
    b.box(3.4, 1.35, 3.4, gold, 0, 2.55, 4.1, { rotX: 0.22 });
    // Armored nose visor & twin forward prow bumpers
    b.box(3.1, 0.48, 0.4, redGlow, 0, 2.65, 5.85, { ink: false });
    for (const s of [-1, 1]) {
      b.box(0.85, 1.3, 10.2, armor, s * 2.65, 1.15, 0.2);
      b.box(0.45, 0.3, 8.8, gold, s * 2.95, 1.85, 0.1, { ink: false });
      // Ventral hover pods
      for (const z of [-3.4, 3.2]) {
        b.cyl(0.95, 1.1, 0.55, 8, hullDark, s * 2.1, 0.15, z);
      }
    }
    // Dorsal defense turret mount
    b.cyl(0.95, 1.25, 0.8, 8, armor, 0, 3.25, -2.4);
    b.cyl(0.18, 0.22, 2.6, 6, hullDark, 0, 3.65, -1.1, { rotX: Math.PI / 2 });
    this._haulerStatic = b.finish(this.hauler);

    // Layer-1 hover glow rings under the 4 repulsor nacelles
    const padGeo = new THREE.TorusGeometry(0.95, 0.085, 6, 16);
    padGeo.rotateX(Math.PI / 2);
    this._disposables.push(padGeo);
    for (const s of [-1, 1]) {
      for (const z of [-3.4, 3.2]) {
        const ring = new THREE.Mesh(padGeo, cyanGlow);
        ring.position.set(s * 2.1, -0.15, z);
        ring.layers.set(1);
        this.hauler.add(ring);
      }
    }

    // 3 Destructible Armored Cargo Locks (Port, Starboard, Dorsal)
    const lockGeo = new THREE.OctahedronGeometry(0.76, 0);
    const lockRingGeo = new THREE.TorusGeometry(1.05, 0.08, 6, 18);
    this._disposables.push(lockGeo, lockRingGeo);
    const lockOffsets = [
      { id: 'port', label: 'Port Cargo Lock', local: new THREE.Vector3(-2.95, 1.65, -0.6) },
      { id: 'starboard', label: 'Starboard Cargo Lock', local: new THREE.Vector3(2.95, 1.65, -0.6) },
      { id: 'dorsal', label: 'Dorsal Vault Lock', local: new THREE.Vector3(0, 3.55, 1.35) },
    ];
    this.locks = lockOffsets.map((spec, index) => {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffcf66 });
      const ringMat = new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.8 });
      this._disposables.push(mat, ringMat);
      const grp = new THREE.Group();
      grp.position.copy(spec.local);
      const gem = new THREE.Mesh(lockGeo, mat);
      gem.scale.set(0.85, 1.3, 0.85);
      const halo = new THREE.Mesh(lockRingGeo, ringMat);
      if (spec.id === 'dorsal') halo.rotation.x = Math.PI / 2;
      else halo.rotation.y = Math.PI / 2;
      grp.add(gem, halo);
      grp.traverse((o) => o.layers.set(1));
      this.hauler.add(grp);
      return {
        index,
        id: spec.id,
        label: spec.label,
        group: grp,
        gem,
        halo,
        mat,
        ringMat,
        localOffset: spec.local,
        worldPos: new THREE.Vector3(),
        hp: CONVOY_LOCK_HP,
        maxHp: CONVOY_LOCK_HP,
        alive: true,
        hitFlash: 0,
      };
    });
  }

  _buildEscorts() {
    const hull = this._enamel(0x302845, 0.24);
    const wing = this._enamel(0xbf4d66, 0.24);
    const glow = this._glow(0xff5470);
    this.escorts = [-1, 1].map((side, index) => {
      const grp = new THREE.Group();
      const b = new Builder({ asyncInk: true });
      b.box(1.6, 0.72, 3.8, hull, 0, 0.4, 0);
      b.box(3.4, 0.24, 1.5, wing, 0, 0.35, -0.3);
      b.box(0.85, 0.28, 0.25, glow, 0, 0.55, 1.9, { ink: false });
      const body = b.finish(grp);
      const shieldMat = new THREE.MeshBasicMaterial({
        color: 0x7ef6ff,
        transparent: true,
        opacity: 0.32,
        wireframe: true,
      });
      const shieldGeo = new THREE.IcosahedronGeometry(2.15, 1);
      const shield = new THREE.Mesh(shieldGeo, shieldMat);
      shield.position.y = 0.45;
      shield.layers.set(1);
      grp.add(shield);
      this._disposables.push(shieldMat, shieldGeo);
      this.root.add(grp);
      return {
        index,
        side,
        id: `convoy-escort-${index + 1}`,
        name: index === 0 ? 'Convoy Escort Alpha' : 'Convoy Escort Beta',
        group: grp,
        body,
        shield,
        shieldMat,
        pos: new THREE.Vector3(),
        hp: CONVOY_ESCORT_HP,
        maxHp: CONVOY_ESCORT_HP,
        shielded: true,
        alive: true,
        hitFlash: 0,
        stunT: 0,
        fireCool: 1.5 + index * 0.75,
      };
    });
  }

  _buildBolts() {
    const geo = new THREE.CylinderGeometry(0.14, 0.14, 2.2, 6);
    const mat = new THREE.MeshBasicMaterial({ color: 0xff5c72, fog: false });
    this._disposables.push(geo, mat);
    this.boltMesh = new THREE.InstancedMesh(geo, mat, BOLT_MAX);
    this.boltMesh.layers.set(1);
    this.boltMesh.frustumCulled = false;
    this.boltMesh.count = 0;
    this.root.add(this.boltMesh);
    this._boltIdx = 0;
    this._bolts = Array.from({ length: BOLT_MAX }, () => ({
      life: 0,
      pos: new THREE.Vector3(),
      dir: new THREE.Vector3(),
    }));
  }

  _fireBolt(from, targetPos) {
    const b = this._bolts[this._boltIdx++ % BOLT_MAX];
    b.pos.copy(from);
    b.dir.subVectors(targetPos, from);
    const len = b.dir.length();
    if (len < 0.001) return;
    b.dir.divideScalar(len);
    b.life = BOLT_LIFE;
  }

  get locksRemaining() {
    let n = 0;
    for (const l of this.locks) if (l.alive) n++;
    return n;
  }

  get escortsAlive() {
    let n = 0;
    for (const e of this.escorts) if (e.alive) n++;
    return n;
  }

  _syncPositions(t = 0) {
    const pt = this.curve.getPointAt(this.routeT % 1);
    const ahead = this.curve.getPointAt((this.routeT + 0.012) % 1);
    const gy = this.ground(pt.x, pt.z);
    const bob = Math.sin(t * 2.4) * 0.28;
    this.pos.set(pt.x, gy + HOVER_HEIGHT + bob, pt.z);
    this.yaw = Math.atan2(ahead.x - pt.x, ahead.z - pt.z);

    this.hauler.position.copy(this.pos);
    this.hauler.rotation.set(0, this.yaw, Math.sin(t * 1.4) * 0.035);
    this.hauler.updateMatrixWorld(true);

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const rightX = cosY;
    const rightZ = -sinY;

    for (const lock of this.locks) {
      lock.worldPos.set(
        this.pos.x + lock.localOffset.x * cosY + lock.localOffset.z * sinY,
        this.pos.y + lock.localOffset.y,
        this.pos.z - lock.localOffset.x * sinY + lock.localOffset.z * cosY,
      );
    }

    for (const esc of this.escorts) {
      if (!esc.alive) {
        esc.group.visible = false;
        continue;
      }
      esc.group.visible = true;
      const lat = esc.side * (10.5 + Math.sin(t * 1.7 + esc.index * 2.0) * 1.8);
      const fwd = 4.5 + Math.cos(t * 1.3 + esc.index * 1.7) * 2.4;
      const ex = this.pos.x + rightX * lat + sinY * fwd;
      const ez = this.pos.z + rightZ * lat + cosY * fwd;
      const ey = this.ground(ex, ez) + 2.4 + Math.sin(t * 3.1 + esc.index) * 0.35;
      esc.pos.set(ex, ey, ez);
      esc.group.position.copy(esc.pos);
      esc.group.rotation.set(0, this.yaw, -esc.side * 0.14);
      esc.shield.visible = esc.shielded;
      esc.shield.rotation.y = t * 1.4;
    }
  }

  rayHit(origin, dir, maxDist = 110) {
    if (!this.alive) return null;
    let best = null;
    for (const lock of this.locks) {
      if (!lock.alive) continue;
      const t = raySphereT(origin, dir, lock.worldPos, 1.55, maxDist);
      if (t >= 0 && (!best || t < best.dist)) {
        best = {
          target: lock,
          kind: 'lock',
          crit: true,
          dist: t,
          point: new THREE.Vector3().copy(origin).addScaledVector(dir, t),
        };
      }
    }
    for (const esc of this.escorts) {
      if (!esc.alive) continue;
      const t = raySphereT(origin, dir, esc.pos, 2.35, maxDist);
      if (t >= 0 && (!best || t < best.dist)) {
        best = {
          target: esc,
          kind: 'escort',
          crit: false,
          dist: t,
          point: new THREE.Vector3().copy(origin).addScaledVector(dir, t),
        };
      }
    }
    return best;
  }

  // Visor Quickhack / Breach counterplay: strips escort shields, stuns turrets,
  // and marks cargo locks vulnerable (+35% damage for 8 s).
  breach() {
    if (!this.alive) return false;
    this.breachT = 8.0;
    for (const esc of this.escorts) {
      if (!esc.alive) continue;
      esc.shielded = false;
      esc.stunT = Math.max(esc.stunT, 5.5);
    }
    this.onEvent?.('breach', { pos: this.pos.clone() });
    return true;
  }

  damage(hit, amount, { element = null } = {}) {
    if (!this.alive || !hit || !(amount > 0)) return { dealt: 0, broke: false, breached: false };
    const vulnMul = this.breachT > 0 ? 1.35 : 1.0;

    if (hit.kind === 'escort' && hit.target?.alive) {
      const esc = hit.target;
      const mul = (esc.shielded ? (element === 'arc' || element === 'void' ? 1.35 : 0.65) : 1.15) * vulnMul;
      const dealt = Math.round(amount * mul);
      esc.hp = Math.max(0, esc.hp - dealt);
      esc.hitFlash = 0.22;
      if (esc.hp <= esc.maxHp * 0.5) esc.shielded = false;
      this.engaged = true;
      if (esc.hp <= 0) {
        esc.alive = false;
        esc.group.visible = false;
        this.onEvent?.('escortDown', {
          index: esc.index,
          name: esc.name,
          pos: esc.pos.clone(),
          reward: CONVOY_ESCORT_REWARD,
        });
        return { dealt, broke: true, breached: false };
      }
      return { dealt, broke: false, breached: false };
    }

    if (hit.kind === 'lock' && hit.target?.alive) {
      const lock = hit.target;
      const dealt = Math.round(amount * (hit.crit ? 1.45 : 1.0) * vulnMul);
      lock.hp = Math.max(0, lock.hp - dealt);
      lock.hitFlash = 0.25;
      this.engaged = true;
      if (lock.hp <= 0) {
        lock.alive = false;
        lock.mat.color.setHex(0x2d243b);
        lock.ringMat.opacity = 0.14;
        const left = this.locksRemaining;
        this.onEvent?.('lockBreak', {
          index: lock.index,
          label: lock.label,
          locksLeft: left,
          pos: lock.worldPos.clone(),
          reward: CONVOY_LOCK_REWARD,
        });
        if (left === 0) {
          this.alive = false;
          this.engaged = false;
          this.respawnTimer = CONVOY_RESPAWN_SECONDS;
          this.hauler.visible = false;
          for (const esc of this.escorts) {
            esc.alive = false;
            esc.group.visible = false;
          }
          const drops = [
            { rarity: 'mythic', label: 'APEX CONVOY VAULT', rewards: { sungold: 30, core: 2 }, masteryXp: 160, anointment: true },
            { rarity: 'relic', label: 'SUNGOLD BULLION', rewards: { sungold: 22, beryl: 14 }, masteryXp: 65 },
            { rarity: 'rare', label: 'BERYL CANISTER', rewards: { beryl: 14, ferrite: 16 }, masteryXp: 45 },
            { rarity: 'rare', label: 'ARMOR ALLOY CRATE', rewards: { ferrite: 14 }, masteryXp: 35 },
            { rarity: 'field', label: 'SHIELD CELL PACK', rewards: { cell: 2 }, masteryXp: 25 },
          ];
          this.onEvent?.('breached', {
            pos: this.pos.clone(),
            reward: CONVOY_BREACH_REWARD,
            drops,
          });
          return { dealt, broke: true, breached: true };
        }
        return { dealt, broke: true, breached: false };
      }
      return { dealt, broke: false, breached: false };
    }
    return { dealt: 0, broke: false, breached: false };
  }

  hitArea(center, radius, amount, opts = {}) {
    if (!this.alive || !center || !(radius > 0)) return 0;
    let total = 0;
    for (const lock of this.locks) {
      if (!lock.alive) continue;
      if (lock.worldPos.distanceTo(center) <= radius + 1.6) {
        total += this.damage({ kind: 'lock', target: lock, crit: false }, amount, opts).dealt;
        if (!this.alive) return total;
      }
    }
    for (const esc of this.escorts) {
      if (!esc.alive) continue;
      if (esc.pos.distanceTo(center) <= radius + 2.4) {
        total += this.damage({ kind: 'escort', target: esc, crit: false }, amount, opts).dealt;
      }
    }
    return total;
  }

  reset() {
    this.alive = true;
    this.engaged = false;
    this.respawnTimer = 0;
    this.breachT = 0;
    this.hauler.visible = true;
    for (const lock of this.locks) {
      lock.alive = true;
      lock.hp = lock.maxHp;
      lock.hitFlash = 0;
      lock.mat.color.setHex(0xffcf66);
      lock.ringMat.opacity = 0.8;
    }
    for (const esc of this.escorts) {
      esc.alive = true;
      esc.hp = esc.maxHp;
      esc.shielded = true;
      esc.stunT = 0;
      esc.group.visible = true;
    }
    for (const b of this._bolts) b.life = 0;
    this.boltMesh.count = 0;
    this._syncPositions(0);
  }

  update(dt, t, { visible = true, playerPos = null, onHitPlayer = null } = {}) {
    this.root.visible = visible;
    if (!visible) return;
    const step = clamp(dt || 0, 0, 0.1);

    if (!this.alive) {
      this.boltMesh.count = 0;
      if (this.respawnTimer > 0) {
        this.respawnTimer = Math.max(0, this.respawnTimer - step);
        if (this.respawnTimer <= 0) this.reset();
      }
      return;
    }

    if (this.breachT > 0) this.breachT = Math.max(0, this.breachT - step);

    // Advance convoy smoothly along the frontier highway (speeds up slightly when engaged!)
    const speedFrac = this.engaged ? 0.0115 : 0.0082;
    this.routeT = (this.routeT + step * speedFrac) % 1;
    this._syncPositions(t);

    // Animate cargo locks
    for (const lock of this.locks) {
      if (!lock.alive) continue;
      lock.gem.rotation.y = t * 2.5 + lock.index;
      lock.halo.rotation.z = -t * 1.8;
      if (lock.hitFlash > 0) {
        lock.hitFlash = Math.max(0, lock.hitFlash - step);
        lock.mat.color.setHex(0xffffff);
      } else {
        lock.mat.color.setHex(this.breachT > 0 ? 0x7ef6ff : 0xffcf66);
      }
    }

    // Distance & engagement check
    const dist = playerPos ? this.pos.distanceTo(playerPos) : Infinity;
    this.lastDist = dist;
    if (dist <= CONVOY_ENGAGE_RADIUS) {
      if (!this.engaged) {
        this.engaged = true;
        this.onEvent?.('engage', { pos: this.pos.clone(), locksLeft: this.locksRemaining });
      }
    } else if (dist > CONVOY_ENGAGE_RADIUS * 1.7) {
      this.engaged = false;
    }

    // Defensive escort & turret fire while engaged and not breached
    if (this.engaged && playerPos && dist <= CONVOY_ENGAGE_RADIUS * 1.35) {
      if (this.breachT <= 0) {
        this.turretCool -= step;
        if (this.turretCool <= 0) {
          this.turretCool = 2.6;
          this._v.set(this.pos.x, this.pos.y + 3.6, this.pos.z);
          this._w.set(playerPos.x, playerPos.y + 1.0, playerPos.z);
          this._fireBolt(this._v, this._w);
        }
      }
      for (const esc of this.escorts) {
        if (!esc.alive) continue;
        if (esc.stunT > 0) {
          esc.stunT = Math.max(0, esc.stunT - step);
          continue;
        }
        esc.fireCool -= step;
        if (esc.fireCool <= 0) {
          esc.fireCool = 2.2;
          this._w.set(playerPos.x, playerPos.y + 1.0, playerPos.z);
          this._fireBolt(esc.pos, this._w);
        }
      }
    }

    // Advance convoy plasma bolts
    let activeBolts = 0;
    for (let i = 0; i < this._bolts.length; i++) {
      const b = this._bolts[i];
      if (b.life <= 0) continue;
      b.life -= step;
      if (b.life <= 0) continue;
      b.pos.addScaledVector(b.dir, BOLT_SPEED * step);
      if (playerPos && b.pos.distanceTo(playerPos) < 2.2) {
        b.life = 0;
        onHitPlayer?.({ damage: 11, from: b.pos.clone(), source: 'convoy' });
        continue;
      }
      this._quat.setFromUnitVectors(this._up, b.dir);
      this._mat.compose(b.pos, this._quat, this._scale);
      this.boltMesh.setMatrixAt(activeBolts++, this._mat);
    }
    this.boltMesh.count = activeBolts;
    if (activeBolts > 0) this.boltMesh.instanceMatrix.needsUpdate = true;
  }

  status() {
    return {
      alive: this.alive,
      engaged: this.engaged,
      locksRemaining: this.locksRemaining,
      locksTotal: this.locks.length,
      escortsAlive: this.escortsAlive,
      breached: this.breachT > 0,
      respawnTimer: this.respawnTimer,
      pos: this.pos,
    };
  }

  dispose() {
    this.root.parent?.remove(this.root);
    this._haulerStatic?.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    for (const esc of this.escorts) {
      esc.body?.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    }
    for (const d of this._disposables) d?.dispose?.();
    this._disposables.length = 0;
  }
}
