// Dynamic Frontier Battles: pooled Jackal Skirmishers, Goliath Siege Striders
// (with 2.0x dorsal weakspot core), Nightfall Volatile Stalkers (2x loot & XP),
// orbital Drop-Pod Raid Waves, chain-detonating Volatile Plasma Barrels, and
// magnetic shield/overclock/loot orbs. Deferred exterior module, zero deps.
import * as THREE from 'three';
import { mergeGeometries } from './builder.js';

const MAX_FOES = 12;
const MAX_BARRELS = 8;
const MAX_ORBS = 24;
const MAX_BOLTS = 18;
const SAFE_RADIUS = 45;
const BARREL_RADIUS = 10;
const BARREL_DAMAGE = 75;

const ARCHETYPES = {
  jackal: { maxHp: 75, speed: 13.5, radius: 1.0, height: 1.2, damage: 11, attackRange: 3.2, color: 0xff5a6e, coreColor: 0xffa85c, scale: 1.0 },
  goliath: { maxHp: 260, speed: 5.5, radius: 1.6, height: 3.2, damage: 18, attackRange: 32, color: 0x56466b, coreColor: 0xffd24a, scale: 1.0 },
  stalker: { maxHp: 115, speed: 15.5, radius: 1.05, height: 1.5, damage: 15, attackRange: 3.6, color: 0x7b4dff, coreColor: 0x7ef6ff, scale: 1.08 },
};

function mergeClean(list) {
  const norm = list.map((g) => {
    const x = g.index ? g.toNonIndexed() : g;
    x.deleteAttribute('uv');
    return x;
  });
  const out = mergeGeometries(norm);
  for (const g of list) g.dispose();
  for (const g of norm) if (!list.includes(g)) g.dispose();
  return out;
}

function makeJackalBody() {
  const torso = new THREE.BoxGeometry(0.9, 0.52, 1.45).translate(0, 0.72, 0);
  const prow = new THREE.ConeGeometry(0.46, 0.85, 4).rotateX(Math.PI / 2).translate(0, 0.76, 0.98);
  const finL = new THREE.BoxGeometry(0.12, 0.58, 0.85).rotateZ(0.38).translate(-0.56, 0.86, -0.2);
  const finR = new THREE.BoxGeometry(0.12, 0.58, 0.85).rotateZ(-0.38).translate(0.56, 0.86, -0.2);
  return mergeClean([torso, prow, finL, finR]);
}

function makeGoliathBody() {
  const chest = new THREE.BoxGeometry(1.9, 1.5, 1.55).translate(0, 2.0, 0);
  const legL = new THREE.BoxGeometry(0.46, 1.45, 0.58).translate(-0.62, 0.72, 0);
  const legR = new THREE.BoxGeometry(0.46, 1.45, 0.58).translate(0.62, 0.72, 0);
  const armL = new THREE.BoxGeometry(0.36, 0.42, 1.35).translate(-1.18, 1.82, 0.45);
  const armR = new THREE.BoxGeometry(0.36, 0.42, 1.35).translate(1.18, 1.82, 0.45);
  return mergeClean([chest, legL, legR, armL, armR]);
}

function makeStalkerBody() {
  const body = new THREE.OctahedronGeometry(0.68, 1).scale(0.88, 0.82, 1.45).translate(0, 0.95, 0);
  const crest = new THREE.ConeGeometry(0.28, 1.15, 4).rotateX(-0.65).translate(0, 1.52, -0.35);
  const clawL = new THREE.ConeGeometry(0.14, 0.95, 4).rotateX(Math.PI / 2).translate(-0.68, 0.75, 0.72);
  const clawR = new THREE.ConeGeometry(0.14, 0.95, 4).rotateX(Math.PI / 2).translate(0.68, 0.75, 0.72);
  return mergeClean([body, crest, clawL, clawR]);
}

export class FrontierEncounters {
  constructor(scene, { mats = null, ground = () => 0, isClear = null, onEvent = null } = {}) {
    this.scene = scene;
    this.ground = ground;
    this.isClear = isClear;
    this.onEvent = onEvent;

    this.group = new THREE.Group();
    scene?.add(this.group);

    this.wave = 0;
    this.cooldown = 52;
    this.active = false;
    this.nightfall = false;
    this.baseDefense = false;
    this._dropPod = null; // { pos, t, dur, night, baseDefense, wave }
    this._nextId = 0;

    this.foes = [];
    this.barrels = [];
    this.orbs = Array.from({ length: MAX_ORBS }, () => ({
      active: false, kind: 'loot', item: 'sungold', qty: 5, nightBonus: false,
      pos: new THREE.Vector3(), vel: new THREE.Vector3(), ttl: 0,
    }));
    this.bolts = Array.from({ length: MAX_BOLTS }, () => ({
      life: 0, dmg: 18, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
    }));

    const darkMat = mats?.shipHullDark || new THREE.MeshBasicMaterial({ color: 0x3b2f4d });
    const rustMat = mats?.rust || new THREE.MeshBasicMaterial({ color: 0xc94a58 });
    const glowMat = () => new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });

    // Pooled enemy archetype meshes (1 draw per archetype body + 1 shared core draw)
    this.jackalMesh = this._makeInst(makeJackalBody(), rustMat, MAX_FOES, 0);
    this.goliathMesh = this._makeInst(makeGoliathBody(), darkMat, MAX_FOES, 0);
    this.stalkerMesh = this._makeInst(makeStalkerBody(), new THREE.MeshBasicMaterial({ color: 0x6b3fd9 }), MAX_FOES, 0);
    this.coreMesh = this._makeInst(new THREE.OctahedronGeometry(0.32, 0), glowMat(), MAX_FOES, 1);

    // Volatile Plasma Barrels (Layer 0 canister + Layer 1 glowing hazard band)
    this.barrelMesh = this._makeInst(new THREE.CylinderGeometry(0.46, 0.48, 1.32, 10).translate(0, 0.66, 0), new THREE.MeshBasicMaterial({ color: 0xb83546 }), MAX_BARRELS, 0);
    this.barrelCore = this._makeInst(new THREE.CylinderGeometry(0.5, 0.5, 0.28, 10).translate(0, 0.72, 0), new THREE.MeshBasicMaterial({ color: 0xffd24a, fog: false }), MAX_BARRELS, 1);

    // Physical Magnetic Loot Orbs
    this.orbMesh = this._makeInst(new THREE.OctahedronGeometry(0.3, 0), glowMat(), MAX_ORBS, 1);

    // Goliath Plasma Mortar Bolts
    this.boltMesh = this._makeInst(new THREE.SphereGeometry(0.28, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff9a3d, fog: false }), MAX_BOLTS, 1);

    // Orbital Drop-Pod & Entry Trail
    this.dropPodMesh = new THREE.Mesh(
      new THREE.ConeGeometry(1.6, 3.6, 6).rotateX(Math.PI),
      darkMat,
    );
    this.dropPodMesh.visible = false;
    this.dropTrail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 1.35, 48, 8, 1, true).translate(0, 24, 0),
      new THREE.MeshBasicMaterial({ color: 0xffa652, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.dropTrail.layers.set(1);
    this.dropTrail.visible = false;

    this.group.add(
      this.jackalMesh, this.goliathMesh, this.stalkerMesh, this.coreMesh,
      this.barrelMesh, this.barrelCore, this.orbMesh, this.boltMesh,
      this.dropPodMesh, this.dropTrail,
    );

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler(0, 0, 0, 'YXZ');
    this._s = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._c = new THREE.Color();
  }

  _makeInst(geo, mat, count, layer) {
    const m = new THREE.InstancedMesh(geo, mat, count);
    m.layers.set(layer);
    m.frustumCulled = false;
    m.count = 0;
    return m;
  }

  _pickDropSpot(anchor, dist = 34, angle = Math.random() * Math.PI * 2, allowNearOutpost = false) {
    for (let i = 0; i < 16; i++) {
      const a = angle + i * 0.44;
      const x = Math.max(-230, Math.min(230, anchor.x + Math.cos(a) * dist));
      const z = Math.max(-245, Math.min(60, anchor.z + Math.sin(a) * dist));
      if (!allowNearOutpost && Math.hypot(x, z) < SAFE_RADIUS) continue;
      if (this.isClear && !this.isClear(x, z)) continue;
      return new THREE.Vector3(x, this.ground(x, z), z);
    }
    const x = Math.max(-220, Math.min(220, anchor.x + Math.cos(angle) * dist));
    const z = Math.max(-235, Math.min(-55, anchor.z + Math.sin(angle) * dist));
    return new THREE.Vector3(x, this.ground(x, z), z);
  }

  spawnRaid(anchorPos, { night = false, baseDefense = false, wave = null, immediate = false, allowNearOutpost = false } = {}) {
    const nextWave = wave ?? (this.wave + 1);
    const dropPos = this._pickDropSpot(anchorPos, 32, Math.random() * Math.PI * 2, allowNearOutpost);
    this.nightfall = Boolean(night);
    this.baseDefense = Boolean(baseDefense);
    this.wave = nextWave;
    this.cooldown = night ? 42 : 65;

    if (immediate) {
      this._deploySquad(dropPos, nextWave, Boolean(night), Boolean(baseDefense));
      return { pos: dropPos, wave: nextWave, nightfall: this.nightfall, baseDefense: this.baseDefense };
    }
    this._dropPod = { pos: dropPos, t: 0, dur: 0.85, night: Boolean(night), baseDefense: Boolean(baseDefense), wave: nextWave };
    this.dropPodMesh.visible = true;
    this.dropTrail.visible = true;
    this.dropPodMesh.position.set(dropPos.x, dropPos.y + 65, dropPos.z);
    this.dropTrail.position.set(dropPos.x, dropPos.y + 65, dropPos.z);
    this.onEvent?.('podIncoming', { pos: dropPos, wave: nextWave, nightfall: this.nightfall, baseDefense: this.baseDefense });
    return { pos: dropPos, wave: nextWave, nightfall: this.nightfall, baseDefense: this.baseDefense };
  }

  _deploySquad(dropPos, wave, night, baseDefense) {
    const roster = night
      ? ['stalker', 'stalker', 'goliath']
      : wave >= 3
        ? ['jackal', 'jackal', 'stalker', 'goliath']
        : ['jackal', 'jackal', 'goliath'];

    for (let i = 0; i < roster.length && this.foes.length < MAX_FOES; i++) {
      const type = roster[i];
      const spec = ARCHETYPES[type];
      const a = (i / roster.length) * Math.PI * 2;
      const fx = dropPos.x + Math.cos(a) * 4.5;
      const fz = dropPos.z + Math.sin(a) * 4.5;
      this.foes.push({
        id: `${type}-${this._nextId++}`,
        type,
        spec,
        hp: spec.maxHp,
        maxHp: spec.maxHp,
        pos: new THREE.Vector3(fx, this.ground(fx, fz), fz),
        vel: new THREE.Vector3(),
        yaw: 0,
        dead: false,
        attackCool: 1.0 + i * 0.4,
        flash: 0,
        cryoT: 0,
        burnT: 0,
        burnTick: 0,
        primed: 0,
        voidT: 0,
      });
    }

    // Spawn 2 Volatile Plasma Barrels flanking the drop zone
    for (let i = 0; i < 2 && this.barrels.length < MAX_BARRELS; i++) {
      const a = i * Math.PI + 0.6;
      const bx = dropPos.x + Math.cos(a) * 7.5;
      const bz = dropPos.z + Math.sin(a) * 7.5;
      this.barrels.push({
        id: `barrel-${this._nextId++}`,
        pos: new THREE.Vector3(bx, this.ground(bx, bz), bz),
        active: true,
      });
    }

    this.active = this.foes.some((f) => !f.dead);
    this._syncMeshes(0);
    this.onEvent?.('podImpact', { pos: dropPos, wave, nightfall: night, baseDefense, count: roster.length });
  }

  _spawnOrb(pos, kind, nightBonus = false) {
    const slot = this.orbs.find((o) => !o.active);
    if (!slot) return;
    const item = Math.random() < 0.45 ? 'sungold' : Math.random() < 0.5 ? 'beryl' : 'ferrite';
    slot.active = true;
    slot.kind = kind;
    slot.item = item;
    slot.qty = kind === 'loot' ? (nightBonus ? 16 : 8) : 0;
    slot.nightBonus = nightBonus;
    slot.pos.set(pos.x, pos.y + 1.0, pos.z);
    slot.vel.set((Math.random() - 0.5) * 6, 6.5 + Math.random() * 2.5, (Math.random() - 0.5) * 6);
    slot.ttl = 35;
  }

  hit(origin, dir, range, slack = 0) {
    let best = null;
    let bestT = range;

    // 1. Test Volatile Plasma Barrels
    for (const b of this.barrels) {
      if (!b.active) continue;
      this._v.set(b.pos.x - origin.x, b.pos.y + 0.7 - origin.y, b.pos.z - origin.z);
      const along = this._v.dot(dir);
      const r = 0.72 + Math.max(0, along) * slack;
      const perp2 = Math.max(0, this._v.lengthSq() - along * along);
      if (along >= 0 && along < bestT && perp2 <= r * r) {
        bestT = along;
        best = { barrel: b, t: along, crit: true };
      }
    }

    // 2. Test Living Enemies (with Goliath dorsal core 2.0x crit!)
    for (const f of this.foes) {
      if (f.dead) continue;
      if (f.type === 'goliath') {
        this._v.set(f.pos.x - origin.x, f.pos.y + 2.55 - origin.y, f.pos.z - origin.z);
        const cAlong = this._v.dot(dir);
        const cR = 0.65 + Math.max(0, cAlong) * slack * 0.5;
        const cPerp2 = Math.max(0, this._v.lengthSq() - cAlong * cAlong);
        if (cAlong >= 0 && cAlong < bestT && cPerp2 <= cR * cR) {
          bestT = cAlong;
          best = { foe: f, t: cAlong, crit: true };
          continue;
        }
      }
      this._v.set(f.pos.x - origin.x, f.pos.y + f.spec.height * 0.55 - origin.y, f.pos.z - origin.z);
      const along = this._v.dot(dir);
      const r = f.spec.radius + Math.max(0, along) * slack;
      const perp2 = Math.max(0, this._v.lengthSq() - along * along);
      if (along >= 0 && along < bestT && perp2 <= r * r) {
        const isHeadCrit = (f.type !== 'goliath') && ((origin.y + dir.y * along) >= f.pos.y + f.spec.height * 0.78);
        bestT = along;
        best = { foe: f, t: along, crit: isHeadCrit };
      }
    }

    return best;
  }

  damage(foe, n, { crit = false, element = null, dir = null } = {}) {
    if (!foe || foe.dead) return 0;
    const chilled = (foe.cryoT || 0) > 0;
    const critMul = crit ? (foe.type === 'goliath' ? 2.0 : 1.5) : 1;
    const cryoMul = crit && chilled ? 1.5 : 1;
    if (crit && chilled) foe.cryoT = 0;
    const dealt = Math.max(1, Math.round(n * critMul * cryoMul));
    foe.hp = Math.max(0, foe.hp - dealt);
    foe.flash = 0.14;

    if (element === 'cryo') foe.cryoT = 4.0;
    else if (element === 'solar') { foe.burnT = 3.5; foe.burnTick = 0; }
    else if (element === 'void') { foe.primed = 6.0; foe.voidT = 4.0; }

    if (dir) {
      const kb = foe.type === 'goliath' ? 3.5 : 9.0;
      foe.vel.x += dir.x * kb;
      foe.vel.z += dir.z * kb;
    }

    if (foe.hp <= 0) {
      foe.dead = true;
      const nightBonus = this.nightfall || foe.type === 'stalker';
      this._spawnOrb(foe.pos, 'loot', nightBonus);
      this._spawnOrb(foe.pos, Math.random() < 0.5 ? 'shield' : 'overclock', nightBonus);
      this.onEvent?.('kill', { foe, nightBonus, xp: nightBonus ? 80 : 40 });
      this._checkWaveClear();
    }
    return dealt;
  }

  detonateBarrel(barrel, { wardens = null } = {}) {
    if (!barrel || !barrel.active) return 0;
    barrel.active = false;
    const origin = barrel.pos.clone();
    let hits = 0;

    hits += this.shatterNear(origin, BARREL_RADIUS, BARREL_DAMAGE, { element: 'solar', wardens });

    // Chain-detonate nearby barrels
    for (const other of this.barrels) {
      if (other.active && other.pos.distanceTo(origin) <= BARREL_RADIUS) {
        hits += this.detonateBarrel(other, { wardens });
      }
    }

    this.onEvent?.('barrelBlast', { pos: origin, hits });
    return hits;
  }

  shatterNear(pos, radius, dmg, { element = null, wardens = null } = {}) {
    let hits = 0;
    for (const f of this.foes) {
      if (f.dead) continue;
      const d = f.pos.distanceTo(pos);
      if (d > radius) continue;
      const falloff = 1 - 0.3 * (d / radius);
      this.damage(f, Math.round(dmg * falloff), { element });
      if (element === 'void') {
        const pull = this._v.subVectors(pos, f.pos).setY(0);
        const pl = pull.length();
        if (pl > 1.0) f.pos.addScaledVector(pull.normalize(), Math.min(pl - 1.0, 4.5));
      }
      hits++;
    }
    if (wardens?.members) {
      for (const w of wardens.members) {
        if (w.dead) continue;
        const d = w.pos.distanceTo(pos);
        if (d > radius) continue;
        wardens.damage(w, Math.round(dmg * (1 - 0.3 * (d / radius))), { crit: element === 'solar' });
        if (element === 'solar') { w.burnT = 3.5; w.burnTick = 0; }
        else if (element === 'cryo') w.cryoT = 4.0;
        else if (element === 'void') w.primed = 6.0;
        hits++;
      }
    }
    return hits;
  }

  _checkWaveClear() {
    const alive = this.foes.filter((f) => !f.dead).length;
    if (alive === 0 && this.active) {
      this.active = false;
      this.onEvent?.('waveClear', {
        wave: this.wave,
        nightfall: this.nightfall,
        baseDefense: this.baseDefense,
      });
      this.foes.length = 0;
    }
  }

  getTargets() {
    return this.foes
      .filter((f) => !f.dead)
      .map((f) => ({
        pos: f.pos,
        dead: f.dead,
        damage: (n) => this.damage(f, n),
      }));
  }

  getHudState() {
    const remaining = this.foes.filter((f) => !f.dead).length;
    if (!this.active && !this._dropPod) return null;
    const label = this._dropPod
      ? 'DROP-POD INCOMING'
      : this.nightfall
        ? `NIGHTFALL HUNT · ${remaining} LEFT · 2× LOOT`
        : this.baseDefense
          ? `BASE SIEGE W${this.wave} · ${remaining} HOSTILES`
          : `RAID WAVE ${this.wave} · ${remaining} HOSTILES`;
    return {
      active: true,
      wave: this.wave,
      remaining,
      nightfall: this.nightfall,
      baseDefense: this.baseDefense,
      label,
    };
  }

  update(dt, t, { visible = true, enabled = false, anchor = null, night = 0, baseCount = 0 } = {}) {
    this.group.visible = visible;
    if (!visible || dt <= 0) return;

    // 1. Orbital Drop-Pod descent
    if (this._dropPod) {
      const dp = this._dropPod;
      dp.t += dt;
      const u = Math.min(1, dp.t / dp.dur);
      const y = dp.pos.y + (1 - u * u) * 65;
      this.dropPodMesh.position.set(dp.pos.x, y, dp.pos.z);
      this.dropTrail.position.set(dp.pos.x, y, dp.pos.z);
      if (u >= 1) {
        this._dropPod = null;
        this.dropPodMesh.visible = false;
        this.dropTrail.visible = false;
        this._deploySquad(dp.pos, dp.wave, dp.night, dp.baseDefense);
      }
    }

    // 2. Auto-spawn Frontier Raids when exploring beyond Kestrel's safe zone
    if (enabled && !this.active && !this._dropPod && anchor) {
      const fromOutpost = Math.hypot(anchor.x, anchor.z);
      if (fromOutpost > 55 || baseCount >= 2) {
        this.cooldown -= dt;
        if (this.cooldown <= 0) {
          this.spawnRaid(anchor, {
            night: night >= 0.45,
            baseDefense: baseCount >= 2 && fromOutpost < 85,
          });
        }
      }
    }

    // 3. Step living enemies
    for (const f of this.foes) {
      if (f.dead) continue;
      if (f.flash > 0) f.flash = Math.max(0, f.flash - dt);
      if (f.cryoT > 0) f.cryoT = Math.max(0, f.cryoT - dt);
      if (f.primed > 0) f.primed = Math.max(0, f.primed - dt);
      if (f.burnT > 0) {
        f.burnT = Math.max(0, f.burnT - dt);
        f.burnTick += dt;
        if (f.burnTick >= 0.6) {
          f.burnTick -= 0.6;
          this.damage(f, 6, { element: null });
          if (f.dead) continue;
        }
      }
      if (!anchor) continue;
      const slow = f.cryoT > 0 ? 0.55 : 1;
      const dx = anchor.x - f.pos.x;
      const dz = anchor.z - f.pos.z;
      const dist = Math.hypot(dx, dz) || 1;
      f.yaw = Math.atan2(dx, dz);

      const desiredDist = f.type === 'goliath' ? 16 : 2.5;
      if (dist > desiredDist) {
        f.vel.x += ((dx / dist) * f.spec.speed * slow - f.vel.x) * Math.min(1, dt * 4.5);
        f.vel.z += ((dz / dist) * f.spec.speed * slow - f.vel.z) * Math.min(1, dt * 4.5);
      } else {
        f.vel.x *= Math.exp(-5 * dt);
        f.vel.z *= Math.exp(-5 * dt);
      }
      f.pos.x += f.vel.x * dt;
      f.pos.z += f.vel.z * dt;
      f.pos.y = this.ground(f.pos.x, f.pos.z);

      f.attackCool -= dt * slow;
      if (dist <= f.spec.attackRange && f.attackCool <= 0) {
        if (f.type === 'goliath') {
          f.attackCool = 2.6;
          const b = this.bolts.find((o) => o.life <= 0);
          if (b) {
            b.life = 2.4;
            b.dmg = f.spec.damage;
            b.pos.set(f.pos.x, f.pos.y + 2.2, f.pos.z);
            this._v.set(anchor.x - b.pos.x, anchor.y + 1.0 - b.pos.y, anchor.z - b.pos.z).normalize();
            b.vel.copy(this._v).multiplyScalar(22);
          }
        } else {
          f.attackCool = f.type === 'stalker' ? 1.15 : 1.45;
          this.onEvent?.('hitPlayer', { damage: f.spec.damage, pos: f.pos });
        }
      }
    }

    // 4. Step Goliath plasma bolts
    for (const b of this.bolts) {
      if (b.life <= 0) continue;
      b.life -= dt;
      b.pos.addScaledVector(b.vel, dt);
      if (anchor && b.pos.distanceTo(anchor) < 1.9) {
        b.life = 0;
        this.onEvent?.('hitPlayer', { damage: b.dmg, pos: b.pos });
      }
    }

    // 5. Step Magnetic Loot Orbs
    for (const o of this.orbs) {
      if (!o.active) continue;
      o.ttl -= dt;
      if (o.ttl <= 0) { o.active = false; continue; }
      o.vel.y -= 14 * dt;
      o.pos.addScaledVector(o.vel, dt);
      const gy = this.ground(o.pos.x, o.pos.z) + 0.45;
      if (o.pos.y < gy) {
        o.pos.y = gy;
        o.vel.y = Math.abs(o.vel.y) * 0.35;
        o.vel.x *= 0.6;
        o.vel.z *= 0.6;
      }
      if (anchor) {
        const d = o.pos.distanceTo(anchor);
        if (d < 9.5) {
          this._v.subVectors(anchor, o.pos);
          this._v.y += 1.0;
          o.pos.addScaledVector(this._v.normalize(), dt * 16);
        }
        if (d < 2.2) {
          o.active = false;
          this.onEvent?.('pickup', { kind: o.kind, item: o.item, qty: o.qty, nightBonus: o.nightBonus });
        }
      }
    }

    this._syncMeshes(t);
  }

  _syncMeshes(t) {
    let jIdx = 0, gIdx = 0, sIdx = 0, cIdx = 0;
    for (const f of this.foes) {
      if (f.dead) continue;
      const sc = f.spec.scale * (f.flash > 0 ? 1.08 : 1);
      this._e.set(0, f.yaw, 0);
      this._q.setFromEuler(this._e);
      this._m.compose(f.pos, this._q, this._s.setScalar(sc));
      if (f.type === 'jackal') this.jackalMesh.setMatrixAt(jIdx++, this._m);
      else if (f.type === 'goliath') this.goliathMesh.setMatrixAt(gIdx++, this._m);
      else this.stalkerMesh.setMatrixAt(sIdx++, this._m);

      const cy = f.type === 'goliath' ? f.pos.y + 2.55 : f.pos.y + f.spec.height * 0.72;
      this._m.makeScale(f.type === 'goliath' ? 1.25 : 0.72, f.type === 'goliath' ? 1.25 : 0.72, f.type === 'goliath' ? 1.25 : 0.72)
        .setPosition(f.pos.x, cy + Math.sin(t * 5 + jIdx) * 0.06, f.pos.z);
      this.coreMesh.setMatrixAt(cIdx, this._m);
      this._c.setHex(f.cryoT > 0 ? 0x8ef4ff : f.burnT > 0 ? 0xff6e1f : f.spec.coreColor);
      this.coreMesh.setColorAt(cIdx, this._c);
      cIdx++;
    }
    this.jackalMesh.count = jIdx;
    this.goliathMesh.count = gIdx;
    this.stalkerMesh.count = sIdx;
    this.coreMesh.count = cIdx;
    for (const m of [this.jackalMesh, this.goliathMesh, this.stalkerMesh, this.coreMesh]) {
      m.instanceMatrix.needsUpdate = true;
    }
    if (this.coreMesh.instanceColor) this.coreMesh.instanceColor.needsUpdate = true;

    let bIdx = 0;
    for (const b of this.barrels) {
      if (!b.active) continue;
      this._m.makeTranslation(b.pos.x, b.pos.y, b.pos.z);
      this.barrelMesh.setMatrixAt(bIdx, this._m);
      this.barrelCore.setMatrixAt(bIdx, this._m);
      bIdx++;
    }
    this.barrelMesh.count = bIdx;
    this.barrelCore.count = bIdx;
    this.barrelMesh.instanceMatrix.needsUpdate = true;
    this.barrelCore.instanceMatrix.needsUpdate = true;

    let oIdx = 0;
    for (const o of this.orbs) {
      if (!o.active) continue;
      this._m.makeScale(1, 1 + Math.sin(t * 7 + oIdx) * 0.14, 1).setPosition(o.pos.x, o.pos.y, o.pos.z);
      this.orbMesh.setMatrixAt(oIdx, this._m);
      this._c.setHex(o.kind === 'shield' ? 0x7ef6ff : o.kind === 'overclock' ? 0xffd966 : 0xff9f4a);
      this.orbMesh.setColorAt(oIdx, this._c);
      oIdx++;
    }
    this.orbMesh.count = oIdx;
    this.orbMesh.instanceMatrix.needsUpdate = true;
    if (this.orbMesh.instanceColor) this.orbMesh.instanceColor.needsUpdate = true;

    let blIdx = 0;
    for (const bl of this.bolts) {
      if (bl.life <= 0) continue;
      this._m.makeTranslation(bl.pos.x, bl.pos.y, bl.pos.z);
      this.boltMesh.setMatrixAt(blIdx++, this._m);
    }
    this.boltMesh.count = blIdx;
    this.boltMesh.instanceMatrix.needsUpdate = true;
  }

  reset() {
    this.foes.length = 0;
    this.barrels.length = 0;
    this._dropPod = null;
    this.dropPodMesh.visible = false;
    this.dropTrail.visible = false;
    this.active = false;
    this.wave = 0;
    this.nightfall = false;
    this.baseDefense = false;
    this.cooldown = 52;
    for (const o of this.orbs) o.active = false;
    for (const b of this.bolts) b.life = 0;
    this._syncMeshes(0);
  }
}
