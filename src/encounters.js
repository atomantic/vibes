// Pooled frontier raids. A hunter commits to the position marked at the
// start of its windup. Move clear or break the illuminated core to counter.
import * as THREE from 'three';
import { raidModels, warningRing } from './raidModels.js';
import {
  DEFAULT_MAX_ATTACKERS,
  SMOKE_COOLDOWN,
  SMOKE_DURATION,
  SMOKE_RADIUS,
  assignTactics,
  shouldFlushSmoke,
} from './tactics.js';

const UP = new THREE.Vector3(0, 1, 0);
const MAX_FOES = 12;
const MAX_BARRELS = 8;
const MAX_BARRICADES = 9;
const BARRICADE_MAX_HP = 120;
const BARRICADE_HW = 1.6;
const BARRICADE_HD = 0.34;
const BARRICADE_H = 1.62;
const MAX_CANISTERS = 3;
const MAX_SMOKES = 3;
const PUFFS_PER_SMOKE = 10;
const MAX_SMOKE_PUFFS = MAX_SMOKES * PUFFS_PER_SMOKE;
const TACTICS_INTERVAL = 0.45;
const FLANK_BARK_COOLDOWN = 9.0;
const SUPPRESS_BARK_COOLDOWN = 10.0;
const MAX_ORBS = 24;
const LOOT_SECONDS = 35;
const MAX_BOLTS = 18;
const SAFE_RADIUS = 45;
const RETREAT_SECONDS = 2.4;
const BARREL_RADIUS = 10;
const BARREL_DAMAGE = 75;
const LEAP_TIME = 0.22;
const FRAGMENTS = 7;

const CHAMPION_AFFINITIES = [
  { id: 'cryo', title: 'CRYO', color: 0x7ce8ff },
  { id: 'solar', title: 'SOLAR', color: 0xff8a3d },
  { id: 'void', title: 'VOID', color: 0xd49bff },
];

const ARCHETYPES = {
  jackal: {
    name: 'JACKAL', maxHp: 75, speed: 13.5, radius: 0.71, depth: 1.13, height: 1.45, damage: 11,
    attackRange: 6.4, windup: 0.78, cooldown: 1.45, blast: 1.82,
    eyeY: 0.95, eyeZ: 0.986, eyeR: 0.199, coreColor: 0xffa85c, scale: 1,
  },
  goliath: {
    name: 'GOLIATH', maxHp: 260, speed: 5.5, radius: 1.58, depth: 1.02, height: 3.26, damage: 18,
    attackRange: 32, windup: 1.14, cooldown: 2.6, blast: 1.1,
    eyeY: 2.55, eyeZ: 1.012, eyeR: 0.361, coreColor: 0xffd24a, scale: 1,
  },
  stalker: {
    name: 'STALKER', maxHp: 115, speed: 15.5, radius: 1, depth: 1.06, height: 1.92, damage: 15,
    attackRange: 8.2, windup: 0.66, cooldown: 1.15, blast: 2.05,
    eyeY: 1.066, eyeZ: 0.862, eyeR: 0.248, coreColor: 0x7ef6ff, scale: 1.08,
  },
};

// First contact, including sweeps that stop short of the centre or start
// inside a hitbox. Limit angular assistance so long shots still need aim.
function contact(offset, dir, radius, slack = 0) {
  const along = offset.dot(dir);
  const r = radius + Math.min(0.5, Math.max(0, along * slack));
  const chord = r * r - (offset.lengthSq() - along * along);
  if (chord < 0) return Infinity;
  const half = Math.sqrt(chord);
  return along + half < 0 ? Infinity : Math.max(0, along - half);
}

export class FrontierEncounters {
  constructor(scene, {
    mats = null, pack = null, ground = () => 0, isClear = null, reducedMotion = false,
    cover = null, obstacles = null, onObstaclesChange = null, onEvent = null,
    maxAttackers = DEFAULT_MAX_ATTACKERS,
  } = {}) {
    this.scene = scene;
    this.pack = pack;
    this._held = null;
    this.ground = ground;
    this.isClear = isClear;
    this.onEvent = onEvent;
    this.reducedMotion = reducedMotion;
    this.cover = cover;
    this.obstacles = obstacles;
    this.onObstaclesChange = onObstaclesChange;
    this.maxAttackers = maxAttackers;

    this.group = new THREE.Group();
    scene?.add(this.group);

    this.wave = 0;
    this.cooldown = 52;
    this.active = false;
    this.nightfall = false;
    this.baseDefense = false;
    this.suppressAutoRaids = false;
    this.operationWave = false;
    this._dropPod = null; // { pos, t, dur, night, baseDefense, wave }
    this._nextId = 0;

    this._nextCharge = 0;
    this.allowNearOutpost = false;
    this._sheltered = false;
    this._retreat = 0;
    this._tacticsTimer = 0;
    this._lastLivingCount = 0;
    this._losBrokenT = 0;
    this._flushCooldown = 0;
    this._flankBarkCool = 0;
    this._suppressBarkCool = 0;
    this._lastKnownPos = null;
    this._lastAnchor = null;
    this._sightLen = 0;
    this._visorActive = false;
    this._eyePos = new THREE.Vector3();
    this.tactics = null;
    this.coverUsed = new Set();
    this.foes = [];
    this.pulses = Array.from({ length: MAX_FOES + MAX_BARRICADES }, () => ({ life: 0, pos: new THREE.Vector3() }));
    this.barrels = [];
    this.barricades = [];
    this.canisters = Array.from({ length: MAX_CANISTERS }, () => ({
      active: false, t: 0, dur: 0.95,
      start: new THREE.Vector3(), dest: new THREE.Vector3(), pos: new THREE.Vector3(),
    }));
    this.smokes = Array.from({ length: MAX_SMOKES }, () => ({
      active: false, life: 0, maxLife: SMOKE_DURATION, radius: SMOKE_RADIUS, seed: 0, pos: new THREE.Vector3(),
    }));
    this.orbs = Array.from({ length: MAX_ORBS }, () => ({
      active: false, kind: 'loot', item: 'sungold', qty: 5, nightBonus: false,
      pos: new THREE.Vector3(), vel: new THREE.Vector3(), ttl: 0,
    }));
    this.bolts = Array.from({ length: MAX_BOLTS }, () => ({
      life: 0, dmg: 18, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
    }));

    const glowMat = () => new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
    const paint = mats?.mesaVertex ?? new THREE.MeshBasicMaterial({ vertexColors: true });
    const models = raidModels();
    this.chassis = {};
    this.silhouettes = {};
    const silMat = new THREE.MeshBasicMaterial({
      color: 0x5ef6ff, transparent: true, opacity: 0.44, depthTest: false, depthWrite: false, fog: false,
    });
    for (const type of Object.keys(ARCHETYPES)) {
      const [body, leg] = models[type];
      this.chassis[type] = {
        body: this._makeInst(body, paint, MAX_FOES, 0),
        leg: this._makeInst(leg, paint, MAX_FOES * (type === 'jackal' ? 4 : 2), 0),
      };
      const sil = this._makeInst(body, silMat, MAX_FOES, 1);
      sil.renderOrder = 6;
      sil.visible = false;
      this.silhouettes[type] = sil;
    }
    this.batches = Object.values(this.chassis);
    this.scrap = this._makeInst(models.scrap, paint, (MAX_FOES + MAX_BARRICADES) * FRAGMENTS, 0);
    this.coreMesh = this._makeInst(models.eye, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }), MAX_FOES, 1);
    this.barrelMesh = this._makeInst(models.barrel, paint, MAX_BARRELS, 0);
    this.barrelCore = this._makeInst(new THREE.CylinderGeometry(0.449, 0.449, 0.23, 12).translate(0, 0.67, 0), new THREE.MeshBasicMaterial({ color: 0xffd24a, fog: false }), MAX_BARRELS, 1);
    this.barricadeMesh = this._makeInst(models.barricade, paint, MAX_BARRICADES, 0);

    // Fixed boundary and closing clock on the ground, marks around the
    // exposed optic, and impact ripples share one transparent batch.
    const warning = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.91, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false, fog: false,
    });
    this.rings = this._makeInst(warningRing(), warning, MAX_FOES * 4 + MAX_CANISTERS * 2, 1);
    this.rayMesh = this._makeInst(new THREE.CylinderGeometry(0.42, 1, 1, 5, 1, true), warning, MAX_FOES, 1);

    // Flushing Ion-Smoke Canisters & pooled translucent puffs (layer 1)
    this.canisterMesh = this._makeInst(
      new THREE.CylinderGeometry(0.14, 0.14, 0.5, 8),
      new THREE.MeshBasicMaterial({ color: 0x66f0ff, fog: false }),
      MAX_CANISTERS, 1,
    );
    this.smokeMat = new THREE.MeshBasicMaterial({
      color: 0x62b4c8, transparent: true, opacity: 0.52, depthWrite: false, fog: false,
    });
    this.smokeMesh = this._makeInst(new THREE.IcosahedronGeometry(1.0, 1), this.smokeMat, MAX_SMOKE_PUFFS, 1);
    this.smokeMesh.renderOrder = 2;
    this.smokeMesh.visible = false;

    // Physical Magnetic Loot Orbs
    this.orbMesh = this._makeInst(new THREE.OctahedronGeometry(0.3, 0), glowMat(), MAX_ORBS, 1);

    // Goliath Plasma Mortar Bolts
    this.boltMesh = this._makeInst(new THREE.SphereGeometry(0.28, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff9a3d, fog: false }), MAX_BOLTS, 1);

    // Orbital Drop-Pod & Entry Trail
    this.dropPodMesh = new THREE.Mesh(models.pod, paint);
    this.dropPodMesh.visible = false;
    this.dropTrail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 1.35, 48, 8, 1, true).translate(0, 24, 0),
      new THREE.MeshBasicMaterial({ color: 0xffa652, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.dropTrail.layers.set(1);
    this.dropTrail.visible = false;

    this.group.add(this.dropPodMesh, this.dropTrail);

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler(0, 0, 0, 'YXZ');
    this._s = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._c = new THREE.Color();
    this._warnings = [this.coreMesh, this.rings, this.rayMesh];
    this._start = new THREE.Vector3();
    this._dir = new THREE.Vector3();
  }

  _makeInst(geo, mat, count, layer) {
    const m = new THREE.InstancedMesh(geo, mat, count);
    m.layers.set(layer);
    m.frustumCulled = false;
    m.count = 0;
    this.group.add(m);
    return m;
  }

  _pickDropSpot(anchor, dist, angle, allowNearOutpost = this.allowNearOutpost) {
    for (let i = 0; i < 16; i++) {
      const a = angle + i * 0.44;
      const x = Math.max(-230, Math.min(230, anchor.x + Math.cos(a) * dist));
      const z = Math.max(-245, Math.min(60, anchor.z + Math.sin(a) * dist));
      if (!allowNearOutpost && Math.hypot(x, z) < SAFE_RADIUS) continue;
      if (this.isClear && !this.isClear(x, z)) continue;
      if (this.foes.some((f) => !f.dead && Math.hypot(f.pos.x - x, f.pos.z - z) < 3)) continue;
      if (this.barrels.some((b) => b.active && Math.hypot(b.pos.x - x, b.pos.z - z) < 2.25)) continue;
      if (this.barricades.some((b) => b.active && Math.hypot(b.pos.x - x, b.pos.z - z) < 2.6)) continue;
      return new THREE.Vector3(x, this.ground(x, z), z);
    }
    return null;
  }

  _attachObstacle(o) {
    if (!o || !this.obstacles) return;
    if (!this.obstacles.includes(o)) {
      this.obstacles.push(o);
      this.onObstaclesChange?.();
    }
  }

  _detachObstacle(o) {
    if (!o) return;
    o.active = false;
    if (!this.obstacles) return;
    const idx = this.obstacles.indexOf(o);
    if (idx !== -1) {
      this.obstacles.splice(idx, 1);
      this.onObstaclesChange?.();
    }
  }

  _clearBarricades() {
    for (const b of this.barricades) {
      if (b.obstacle) this._detachObstacle(b.obstacle);
      b.active = false;
    }
    this.barricades.length = 0;
  }

  _makeBarricadeObstacle(b) {
    const cos = Math.cos(b.yaw);
    const sin = Math.sin(b.yaw);
    const ex = Math.abs(cos) * b.hw + Math.abs(sin) * b.hd;
    const ez = Math.abs(sin) * b.hw + Math.abs(cos) * b.hd;
    const spanY = { y0: b.pos.y, y1: b.pos.y + b.h };
    const cx = b.pos.x;
    const cz = b.pos.z;
    return {
      id: b.id,
      zone: 'outdoors',
      barricade: b,
      active: true,
      x0: cx - ex,
      x1: cx + ex,
      z0: cz - ez,
      z1: cz + ez,
      y0: spanY.y0,
      y1: spanY.y1,
      span: (px, pz, pad = 0) => {
        const dx = px - cx;
        const dz = pz - cz;
        const lx = dx * cos - dz * sin;
        const lz = dx * sin + dz * cos;
        return Math.abs(lx) <= b.hw + pad && Math.abs(lz) <= b.hd + pad ? spanY : null;
      },
    };
  }

  spawnRaid(anchorPos, { night = false, baseDefense = false, wave = null, immediate = false, allowNearOutpost = false, elite = null } = {}) {
    const nextWave = wave ?? (this.wave + 1);
    const dropPos = this._pickDropSpot(anchorPos, 32, Math.random() * Math.PI * 2, allowNearOutpost);
    if (!dropPos) {
      this.cooldown = 5;
      return null;
    }
    const useElite = elite !== null ? Boolean(elite) : (!immediate && (nextWave >= 2 || Boolean(night) || Boolean(baseDefense)));
    this.allowNearOutpost = allowNearOutpost;
    this._sheltered = false;
    this._retreat = 0;
    this._lastAnchor = anchorPos ? anchorPos.clone() : null;
    this._lastKnownPos = anchorPos ? anchorPos.clone() : null;
    this._losBrokenT = 0;
    this.nightfall = Boolean(night);
    this.baseDefense = Boolean(baseDefense);
    this.cooldown = night ? 42 : 65;

    if (immediate) {
      if (!this._deploySquad(dropPos, nextWave, Boolean(night), Boolean(baseDefense), useElite)) return null;
      return { pos: dropPos, wave: nextWave, nightfall: this.nightfall, baseDefense: this.baseDefense, elite: useElite };
    }
    this._dropPod = { pos: dropPos, t: 0, dur: 0.85, night: Boolean(night), baseDefense: Boolean(baseDefense), wave: nextWave, elite: useElite };
    this.dropPodMesh.visible = true;
    this.dropTrail.visible = true;
    this.dropPodMesh.position.set(dropPos.x, dropPos.y + 65, dropPos.z);
    this.dropTrail.position.set(dropPos.x, dropPos.y + 65, dropPos.z);
    this.onEvent?.('podIncoming', { pos: dropPos, wave: nextWave, nightfall: this.nightfall, baseDefense: this.baseDefense, elite: useElite });
    return { pos: dropPos, wave: nextWave, nightfall: this.nightfall, baseDefense: this.baseDefense, elite: useElite };
  }

  _deploySquad(dropPos, wave, night, baseDefense, elite = false) {
    const roster = night
      ? ['stalker', 'stalker', 'goliath']
      : wave >= 3
        ? ['jackal', 'jackal', 'stalker', 'goliath']
        : ['jackal', 'jackal', 'goliath'];
    const championIdx = elite ? roster.length - 1 : -1;
    const affinity = elite ? CHAMPION_AFFINITIES[(wave + (night ? 1 : 0)) % CHAMPION_AFFINITIES.length] : null;

    // Probe each landing site at touchdown. Even a clear drop-pod centre
    // can have a cliff or a solid just inside the deployment ring.
    const start = this.foes.length;
    for (let i = 0; i < roster.length && this.foes.length < MAX_FOES; i++) {
      const type = roster[i];
      const baseSpec = ARCHETYPES[type];
      const isChamp = i === championIdx && Boolean(affinity);
      const spec = isChamp
        ? { ...baseSpec, name: `${affinity.title} ${baseSpec.name}`, scale: Number((baseSpec.scale * 1.16).toFixed(3)), coreColor: affinity.color }
        : baseSpec;
      const maxHp = isChamp ? Math.round(baseSpec.maxHp * 1.45) : baseSpec.maxHp;
      const a = (i / roster.length) * Math.PI * 2;
      const pos = this._pickDropSpot(dropPos, 4.5, a);
      if (!pos) continue;
      this.foes.push({
        id: `${type}-${this._nextId++}`,
        type,
        spec,
        elite: isChamp ? affinity.id : null,
        aura: isChamp ? affinity.id : null,
        hp: maxHp,
        maxHp,
        pos,
        vel: new THREE.Vector3(),
        yaw: 0,
        lift: 0,
        stride: 0,
        charge: 0,
        stagger: 0,
        target: new THREE.Vector3(),
        flank: i % 2 ? -1 : 1,
        role: type === 'goliath' ? 'suppress' : (i % 2 ? 'flank-left' : 'flank-right'),
        flankSide: type === 'goliath' ? 0 : (i % 2 ? -1 : 1),
        coverSlot: null,
        coverSpot: null,
        coverObstacle: null,
        canAttack: true,
        suppressHeat: 0,
        duckT: 0,
        duckCool: 0,
        lunge: 0,
        dead: false,
        attackCool: 1.0 + i * 0.4,
        flash: 0,
        cryoT: 0,
        burnT: 0,
        burnTick: 0,
        primed: 0,
        voidT: 0,
        arcT: 0,
        hijackT: 0,
        hijackCool: 0,
      });
    }

    const count = this.foes.length - start;
    if (!count) {
      this.cooldown = 5;
      return false;
    }
    this.wave = wave;
    // Reclaim spent canisters and retire the oldest pair at capacity.
    this.barrels = this.barrels.filter((b) => b.active).slice(2 - MAX_BARRELS);
    for (let i = 0; i < 2 && this.barrels.length < MAX_BARRELS; i++) {
      const pos = this._pickDropSpot(dropPos, 7.5, i * Math.PI + 0.6);
      if (!pos) continue;
      this.barrels.push({
        id: `barrel-${this._nextId++}`,
        pos,
        active: true,
      });
    }

    // Deploy 2-3 destructible Alloy Field Barricades flanking the drop zone.
    const wantBarricades = (wave >= 2 || night || baseDefense) ? 3 : 2;
    const aliveBarricades = [];
    for (const b of this.barricades) {
      if (b.active) aliveBarricades.push(b);
      else if (b.obstacle) this._detachObstacle(b.obstacle);
    }
    while (aliveBarricades.length + wantBarricades > MAX_BARRICADES) {
      const old = aliveBarricades.shift();
      if (old) {
        old.active = false;
        if (old.obstacle) this._detachObstacle(old.obstacle);
      }
    }
    this.barricades = aliveBarricades;
    const anchorHint = this._lastAnchor;
    const baseAng = anchorHint
      ? Math.atan2(anchorHint.z - dropPos.z, anchorHint.x - dropPos.x)
      : 0.6;
    const barAngles = [baseAng - 0.65, baseAng + 0.65, baseAng + Math.PI];
    for (let i = 0; i < wantBarricades && this.barricades.length < MAX_BARRICADES; i++) {
      const pos = this._pickDropSpot(dropPos, 9.5, barAngles[i]);
      if (!pos) continue;
      const yaw = anchorHint
        ? Math.atan2(anchorHint.x - pos.x, anchorHint.z - pos.z)
        : Math.atan2(pos.x - dropPos.x, pos.z - dropPos.z);
      const bar = {
        id: `barricade-${this._nextId++}`,
        pos,
        yaw,
        hw: BARRICADE_HW,
        hd: BARRICADE_HD,
        h: BARRICADE_H,
        hp: BARRICADE_MAX_HP,
        maxHp: BARRICADE_MAX_HP,
        flash: 0,
        active: true,
        obstacle: null,
      };
      bar.obstacle = this._makeBarricadeObstacle(bar);
      this.barricades.push(bar);
      this._attachObstacle(bar.obstacle);
    }

    this.active = true;
    this._tacticsTimer = 0;
    this._lastLivingCount = 0;
    if (anchorHint) this._replanTactics(anchorHint, { allowBarks: false });
    this._syncMeshes(0);
    this.onEvent?.('podImpact', { pos: dropPos, wave, nightfall: night, baseDefense, count, elite: Boolean(affinity) });
    return true;
  }

  // Spawn a curated Frontier Combat Operation wave with difficulty multipliers.
  spawnOperationWave(anchorPos, {
    roster = ['jackal', 'jackal', 'goliath'],
    eliteIndices = [],
    affinities = [],
    night = false,
    bossIndex = -1,
    bossName = null,
    bossHpMul = 1,
    difficultyMod = null,
    spread = 20,
  } = {}) {
    if (!anchorPos) return 0;
    const fireRate = difficultyMod?.fireRate ?? 1;
    const accuracy = difficultyMod?.accuracy ?? 1;
    const damageMul = difficultyMod?.damage ?? 1;
    const hpMul = difficultyMod?.hp ?? 1;

    this.allowNearOutpost = true;
    this.operationWave = true;
    this._sheltered = false;
    this._retreat = 0;
    this.nightfall = Boolean(night);
    this.baseDefense = false;

    const eliteSet = new Set(eliteIndices);
    let affCursor = 0;
    const start = this.foes.length;
    for (let i = 0; i < roster.length && this.foes.length < MAX_FOES; i++) {
      const type = roster[i];
      const baseSpec = ARCHETYPES[type];
      if (!baseSpec) continue;
      const isChamp = eliteSet.has(i);
      const isBoss = i === bossIndex;
      const affId = isChamp ? affinities[affCursor++ % Math.max(1, affinities.length)] : null;
      const affinity = affId ? CHAMPION_AFFINITIES.find((a) => a.id === affId) ?? CHAMPION_AFFINITIES[0] : null;
      const scaleMul = isBoss ? 1.24 : isChamp ? 1.16 : 1;
      const spec = {
        ...baseSpec,
        name: isBoss && bossName ? bossName : affinity ? `${affinity.title} ${baseSpec.name}` : baseSpec.name,
        scale: Number((baseSpec.scale * scaleMul).toFixed(3)),
        coreColor: affinity ? affinity.color : baseSpec.coreColor,
        damage: Math.max(1, Math.round(baseSpec.damage * damageMul * (isBoss ? 1.2 : 1))),
        windup: Math.max(0.32, baseSpec.windup / fireRate),
        cooldown: Math.max(0.55, baseSpec.cooldown / fireRate),
      };
      const maxHp = Math.round(baseSpec.maxHp * hpMul * (isBoss ? bossHpMul : isChamp ? 1.45 : 1));
      const a = (i / Math.max(1, roster.length)) * Math.PI * 2 + 0.35;
      const pos = this._pickDropSpot(anchorPos, spread, a, true)
        ?? new THREE.Vector3(
          anchorPos.x + Math.cos(a) * Math.min(14, spread),
          this.ground(anchorPos.x + Math.cos(a) * Math.min(14, spread), anchorPos.z + Math.sin(a) * Math.min(14, spread)),
          anchorPos.z + Math.sin(a) * Math.min(14, spread),
        );
      this.foes.push({
        id: `op-${type}-${this._nextId++}`,
        type,
        spec,
        elite: affinity ? affinity.id : null,
        aura: affinity ? affinity.id : null,
        boss: isBoss,
        accuracyMul: accuracy,
        hp: maxHp,
        maxHp,
        pos,
        vel: new THREE.Vector3(),
        yaw: 0,
        lift: 0,
        stride: 0,
        charge: 0,
        stagger: 0,
        target: new THREE.Vector3(),
        flank: i % 2 ? -1 : 1,
        lunge: 0,
        dead: false,
        attackCool: (0.9 + i * 0.35) / fireRate,
        flash: 0,
        cryoT: 0,
        burnT: 0,
        burnTick: 0,
        primed: 0,
        voidT: 0,
        arcT: 0,
        hijackT: 0,
        hijackCool: 0,
      });
    }
    // Place 2 tactical barrels per operation wave for elemental counterplay.
    this.barrels = this.barrels.filter((b) => b.active).slice(2 - MAX_BARRELS);
    for (let i = 0; i < 2 && this.barrels.length < MAX_BARRELS; i++) {
      const pos = this._pickDropSpot(anchorPos, 11, i * Math.PI + 0.8, true);
      if (!pos) continue;
      this.barrels.push({ id: `op-barrel-${this._nextId++}`, pos, active: true });
    }
    const count = this.foes.length - start;
    if (count > 0) {
      this.active = true;
      this._syncMeshes(0);
    }
    return count;
  }

  clearOperationWave() {
    this.foes.length = 0;
    this.barrels.length = 0;
    this._dropPod = null;
    this.dropPodMesh.visible = false;
    this.dropTrail.visible = false;
    this.active = false;
    this.operationWave = false;
    this.allowNearOutpost = false;
    this.nightfall = false;
    this.baseDefense = false;
    this._threat = null;
    this._nextCharge = 0;
    for (const b of this.bolts) b.life = 0;
    for (const p of this.pulses) p.life = 0;
    this._syncMeshes(0);
  }

  livingCount() {
    let n = 0;
    for (const f of this.foes) if (!f.dead) n++;
    return n;
  }

  _spawnOrb(pos, kind, nightBonus = false, { item: forceItem = null, qty: forceQty = null } = {}) {
    const slot = this.orbs.find((o) => !o.active);
    if (!slot) return;
    const item = forceItem ?? (Math.random() < 0.45 ? 'sungold' : Math.random() < 0.5 ? 'beryl' : 'ferrite');
    slot.active = true;
    slot.kind = kind;
    slot.item = item;
    slot.qty = forceQty ?? (kind === 'loot' ? (nightBonus ? 16 : 8) : 0);
    slot.nightBonus = nightBonus;
    slot.pos.set(pos.x, pos.y + 1.0, pos.z);
    slot.vel.set((Math.random() - 0.5) * 6, 6.5 + Math.random() * 2.5, (Math.random() - 0.5) * 6);
    slot.ttl = LOOT_SECONDS;
  }

  spawnSalvageOrb(pos, { item = 'sungold', qty = 10, kind = 'loot' } = {}) {
    this._spawnOrb(pos, kind, false, { item, qty });
  }

  // Only credit what fits. The suit can briefly hold the rest while the
  // player opens the pack and makes room. One balance per material keeps
  // several magnetic pickups from competing for the same empty slot.
  _stow(item, qty) {
    if (!this.pack) return qty;
    const taken = this.pack.room(item) ? this.pack.add(item, qty) : 0;
    if (taken === qty) return taken;
    this._forgetStaleLoot();
    const first = !this._held;
    if (first) {
      const { _epoch: epoch = 0, _expedition: expedition = null } = this.pack.codex;
      this._held = { kind: 'heldLoot', epoch, expedition, cargo: {}, retry: 0.25 };
    }
    const h = this._held;
    h.cargo[item] = (h.cargo[item] ?? 0) + qty - taken;
    h.ttl = LOOT_SECONDS;
    h.warned = false;
    if (first) this.onEvent?.('lootHeld', { seconds: LOOT_SECONDS });
    return taken;
  }

  _forgetStaleLoot() {
    if (!this._held) return;
    const { _epoch, _expedition } = this.pack.codex;
    if ((_epoch ?? 0) !== this._held.epoch || (_expedition ?? null) !== this._held.expedition) this._held = null;
  }

  _recoverLoot(dt) {
    const h = this._held;
    h.ttl -= dt;
    if (h.ttl <= 0) {
      this._held = null;
      this.onEvent?.('lootExpired');
      return;
    }
    h.retry -= dt;
    if (h.retry > 0) return;
    h.retry = 0.25;
    for (const [item, qty] of Object.entries(h.cargo)) {
      // No writes while full. This earned credit is independent of drops,
      // but still fenced against a replaced expedition.
      if (!this.pack.room(item)) continue;
      const { restored, expired } = this.pack.restoreHeldLoot(item, qty, h);
      if (expired) { this._held = null; return; }
      if (!restored) continue;
      h.cargo[item] -= restored;
      if (!h.cargo[item]) delete h.cargo[item];
      this.onEvent?.('pickup', { kind: 'loot', item, qty: restored });
    }
    if (Object.keys(h.cargo).length === 0) this._held = null;
    else if (!this.active && h.ttl <= 10 && !h.warned) {
      h.warned = true;
      this.onEvent?.('lootHeld', { seconds: Math.ceil(h.ttl) });
    }
  }

  // Same transform for drawing, touch/pad assistance, and projectile contact.
  eye(f, out) {
    const { eyeY, eyeZ, scale } = f.spec;
    return out.set(
      f.pos.x + Math.sin(f.yaw) * eyeZ * scale,
      f.pos.y + eyeY * scale + f.lift,
      f.pos.z + Math.cos(f.yaw) * eyeZ * scale,
    );
  }

  // Cast in local unit-sphere space. A round hitbox large enough for the
  // Goliath's shoulders would swallow its optic from a low shooting angle.
  _shellContact(f, origin, dir, slack) {
    const { radius, depth, height } = f.spec;
    const c = Math.cos(f.yaw), s = Math.sin(f.yaw);
    const dx = f.pos.x - origin.x, dz = f.pos.z - origin.z;
    const y = height * 0.5;
    this._v.set((dx * c - dz * s) / radius, (f.pos.y + y + f.lift - origin.y) / y, (dx * s + dz * c) / depth);
    this._dir.set((dir.x * c - dir.z * s) / radius, dir.y / y, (dir.x * s + dir.z * c) / depth);
    const scale = this._dir.length();
    return contact(this._v, this._dir.normalize(), 1, slack) / scale;
  }

  hit(origin, dir, range, slack = 0, ignore = null) {
    let best = null;
    let bestT = range;
    const v = this._v;
    for (const b of this.barrels) {
      if (!b.active) continue;
      v.subVectors(b.pos, origin).y += 0.68;
      const t = contact(v, dir, 0.69, slack);
      if (t < bestT) {
        bestT = t;
        best = { barrel: b, t, crit: true, blast: BARREL_RADIUS };
      }
    }
    if (this._sheltered) return best;
    for (const f of this.foes) {
      if (f.dead || f === ignore) continue;
      const { eyeR, scale } = f.spec;
      const shell = this._shellContact(f, origin, dir, slack);
      this.eye(f, v).sub(origin);
      const optic = contact(v, dir, eyeR * scale * (1 + 0.19 * f.charge) + 0.136, slack * 0.5);
      const t = Math.min(shell, optic);
      if (t < bestT) {
        bestT = t;
        best = { foe: f, t, crit: optic <= shell };
      }
    }
    return best;
  }

  // Pull a living Raider horizontally toward a point in short ground-following,
  // cover-checked steps so Grapple-Yank, Vortex and Singularity never clip cover.
  pullFoe(foe, towardPos, maxDist = 4.5, minGap = 1.1) {
    if (this._sheltered || !foe || foe.dead || !towardPos) return 0;
    const pull = this._v.subVectors(towardPos, foe.pos).setY(0);
    const dist = pull.length();
    const travel = Math.min(Math.max(0, dist - minGap), maxDist);
    if (travel <= 0.05) return 0;
    const steps = Math.ceil(travel / 0.35);
    const stepLen = travel / steps;
    pull.normalize().multiplyScalar(stepLen);
    let moved = 0;
    for (let i = 0; i < steps; i++) {
      if (!this._move(foe, pull.x, pull.z)) break;
      moved += stepLen;
    }
    return moved;
  }

  nearestLiving(exclude, maxDist = 18, fromPos = null) {
    if (this._sheltered) return null;
    const origin = fromPos ?? exclude?.pos;
    if (!origin) return null;
    let best = null;
    let bestD = maxDist;
    for (const f of this.foes) {
      if (f.dead || f === exclude) continue;
      const d = f.pos.distanceTo(origin);
      if (d <= bestD) { bestD = d; best = f; }
    }
    return best;
  }

  _pulse(pos, radius, color, destroyed = null) {
    const p = this.pulses.find((it) => it.life <= 0);
    if (!p) return;
    p.pos.copy(pos);
    p.radius = radius;
    p.color = color;
    p.destroyed = destroyed;
    p.life = p.duration = destroyed ? 0.57 : 0.32;
  }

  damage(foe, n, { crit = false, element = null, dir = null } = {}) {
    if (this._sheltered || !foe || foe.dead) return 0;
    const chilled = (foe.cryoT || 0) > 0;
    const critMul = crit ? (foe.type === 'goliath' ? 2.0 : 1.5) : 1;
    const cryoMul = crit && chilled ? 1.5 : 1;
    if (crit && chilled) foe.cryoT = 0;
    const interrupt = crit && foe.charge > 0;
    const arcMul = element === 'arc' && foe.charge > 0 ? 1.25 : 1;
    const dealt = Math.max(1, Math.round(n * critMul * cryoMul * arcMul));
    if (interrupt) {
      foe.charge = 0;
      foe.stagger = 1.28;
      foe.attackCool = foe.spec.cooldown;
      this.onEvent?.('interrupt', { pos: foe.pos, foe });
    }
    foe.hp = Math.max(0, foe.hp - dealt);
    foe.flash = 0.14;
    if (interrupt || !foe.hp) {
      this._pulse(foe.pos, interrupt ? 2.25 : 1.75, interrupt ? 0x6cfff2 : foe.spec.coreColor, foe.hp ? null : foe.spec);
    }

    if (element === 'cryo' && !(crit && chilled)) foe.cryoT = 4.0;
    else if (element === 'solar') { foe.burnT = 3.5; foe.burnTick = 0; }
    else if (element === 'void') { foe.primed = 6.0; foe.voidT = 4.0; }

    if (dir && !foe.charge && !foe.lunge) {
      const kb = foe.type === 'goliath' ? 3.5 : 9.0;
      foe.vel.x += dir.x * kb;
      foe.vel.z += dir.z * kb;
    }

    if (foe.type === 'goliath' && foe.hp > 0 && foe.role === 'suppress' && !foe.charge) {
      foe.suppressHeat = (foe.suppressHeat || 0) + (crit ? 0.65 : 0.34);
      if (foe.suppressHeat >= 1.0 && (foe.duckT || 0) <= 0 && (foe.duckCool || 0) <= 0) {
        foe.duckT = 1.45;
        foe.duckCool = 4.2;
        foe.suppressHeat = 0;
        this._tacticsTimer = 0;
      }
    }

    if (foe.hp <= 0) {
      foe.dead = true;
      this._tacticsTimer = 0;
      const nightBonus = this.nightfall || foe.type === 'stalker';
      this._spawnOrb(foe.pos, 'loot', nightBonus);
      this._spawnOrb(foe.pos, Math.random() < 0.5 ? 'shield' : 'overclock', nightBonus);
      if (foe.elite) {
        this._spawnOrb(foe.pos, 'loot', nightBonus, { item: 'core', qty: 1 });
      }
      this.onEvent?.('kill', { foe, nightBonus, elite: foe.elite || null, xp: foe.elite ? 120 : nightBonus ? 80 : 40 });
      this._checkWaveClear();
    }
    return dealt;
  }

  damageBarricade(barricade, n) {
    if (this._sheltered || !barricade || !barricade.active || !(n > 0)) return 0;
    const dealt = Math.max(1, Math.round(n));
    barricade.hp = Math.max(0, barricade.hp - dealt);
    barricade.flash = 0.16;
    if (barricade.hp <= 0) {
      barricade.active = false;
      if (barricade.obstacle) this._detachObstacle(barricade.obstacle);
      this._pulse(barricade.pos, 2.2, 0xf8a442, { radius: 1.45, eyeY: 1.0, coreColor: 0xf8a442 });
      this._tacticsTimer = 0;
      this.onEvent?.('coverBroken', { label: 'COVER BROKEN', id: barricade.id, pos: barricade.pos, barricade });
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
      if (this._sheltered || f.dead) continue;
      const d = f.pos.distanceTo(pos);
      if (d > radius) continue;
      const falloff = 1 - 0.3 * (d / radius);
      this.damage(f, Math.round(dmg * falloff), { element });
      if (element === 'void' && !f.dead) {
        this.pullFoe(f, pos, 4.5, 1.0);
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
    if (!this._sheltered && this.barricades.length) {
      const reach = radius + BARRICADE_HW * 0.75;
      for (const b of this.barricades) {
        if (!b.active) continue;
        const d = b.pos.distanceTo(pos);
        if (d > reach) continue;
        this.damageBarricade(b, Math.round(dmg * (1 - 0.3 * (d / reach))));
        hits++;
      }
    }
    return hits;
  }

  // Cyberpunk Neural Hijack AI: a corrupted Raider ignores the player and
  // turns aggressively against the nearest living squadmate within 28 m.
  _huntRogue(f, dt) {
    if (f.stagger > 0) {
      f.stagger = Math.max(0, f.stagger - dt);
      f.vel.multiplyScalar(Math.max(0, 1 - 6 * dt));
      return;
    }
    let prey = null;
    let bestD = 28;
    for (const other of this.foes) {
      if (other === f || other.dead) continue;
      const d = other.pos.distanceTo(f.pos);
      if (d < bestD) { bestD = d; prey = other; }
    }
    if (!prey) {
      f.vel.multiplyScalar(Math.max(0, 1 - 6 * dt));
      return;
    }
    const dx = prey.pos.x - f.pos.x;
    const dz = prey.pos.z - f.pos.z;
    const dist = Math.hypot(dx, dz) || 1;
    f.yaw = Math.atan2(dx, dz);
    const desired = f.type === 'goliath' ? 9 : 3.2;
    if (dist > desired) {
      const spd = f.spec.speed * 0.9;
      f.vel.x = (dx / dist) * spd;
      f.vel.z = (dz / dist) * spd;
      f.pos.x += f.vel.x * dt;
      f.pos.z += f.vel.z * dt;
      f.pos.y = this.ground(f.pos.x, f.pos.z);
      f.stride += dt * spd * 1.4;
    } else {
      f.vel.set(0, 0, 0);
    }
    f.hijackCool = Math.max(0, (f.hijackCool || 0) - dt);
    if (f.hijackCool <= 0 && dist <= (f.type === 'goliath' ? 24 : 10)) {
      f.hijackCool = f.type === 'goliath' ? 1.1 : 0.95;
      const dmg = Math.max(18, Math.round(f.spec.damage * 1.8));
      const dealt = this.damage(prey, dmg, { crit: false, element: 'void' });
      this._pulse(prey.pos, 1.8, 0xf29eff);
      this.onEvent?.('hijackStrike', { attacker: f, target: prey, damage: dealt, pos: prey.pos.clone() });
    }
  }

  _checkWaveClear() {
    if (this.active && !this.foes.some((f) => !f.dead)) {
      this.active = false;
      for (const bolt of this.bolts) bolt.life = 0;
      if (this.operationWave) {
        this.foes.length = 0;
        return;
      }
      const mult = this.nightfall ? 2 : 1;
      const core = this._stow('core', mult);
      const sungold = this._stow('sungold', 20 * mult);
      this.onEvent?.('waveClear', {
        wave: this.wave,
        nightfall: this.nightfall,
        baseDefense: this.baseDefense,
        core, sungold,
      });
      this.foes.length = 0;
    }
  }

  getTargets() {
    if (this._sheltered) return [];
    return this.foes
      .filter((f) => !f.dead)
      .map((f) => ({
        foe: f,
        pos: f.pos,
        dead: f.dead,
        damage: (n, opts) => this.damage(f, n, opts),
      }));
  }

  // Stay with the first attacker through its tell. Hysteresis at the
  // frustum edge keeps head bob from repeatedly changing the live region.
  _threatLabel(camera) {
    if (!this._threat?.charge || this._threat.dead || (this._threat.hijackT || 0) > 0) {
      this._threat = this.foes.find((f) => !f.dead && f.charge > 0 && (f.hijackT || 0) <= 0);
      this._bearing = '';
    }
    if (!this._threat) return null;
    if (camera) {
      const v = this.eye(this._threat, this._v).sub(camera.position).applyQuaternion(this._q.copy(camera.quaternion).invert());
      const half = Math.max(0, -v.z) * Math.tan(camera.fov * Math.PI / 360) / camera.zoom;
      const limit = half * (this._bearing ? 0.85 : 1);
      if (v.z > Math.hypot(v.x, v.y) * (this._bearing === 'BEHIND' ? 0.55 : 0.85)) this._bearing = 'BEHIND';
      else if (Math.abs(v.x) > limit * camera.aspect) this._bearing = v.x < 0 ? 'LEFT' : 'RIGHT';
      else if (Math.abs(v.y) > limit) this._bearing = v.y < 0 ? 'BELOW' : 'ABOVE';
      else this._bearing = '';
    }
    return this._bearing ? `DODGE · CORE ${this._bearing}` : 'DODGE OR SHOOT THE CORE';
  }

  getHudState(camera) {
    if (this._sheltered || (!this.active && !this._dropPod)) return null;
    const remaining = this.foes.filter((f) => !f.dead).length;
    const count = `${remaining} HOSTILE${remaining === 1 ? '' : 'S'}`;
    const label = this._dropPod
      ? 'DROP-POD INCOMING'
      : this.nightfall
        ? `NIGHTFALL HUNT · ${remaining} LEFT · 2× LOOT`
        : this.baseDefense
          ? `BASE SIEGE W${this.wave} · ${count}`
          : `RAID WAVE ${this.wave} · ${count}`;
    return {
      active: true,
      wave: this._dropPod?.wave ?? this.wave,
      remaining,
      nightfall: this.nightfall,
      baseDefense: this.baseDefense,
      label: this._threatLabel(camera) ?? label,
    };
  }

  // Use the player's cover query for the same rock, hull and wildlife
  // profiles in both directions. The height field also includes mesa tops.
  _blockedHit(origin, dir, length) {
    const cov = this.cover?.(origin, dir, length);
    if (cov) return cov;
    const steps = Math.max(1, Math.ceil(length / 0.48));
    for (let i = 1; i <= steps; i++) {
      const d = length * i / steps;
      if (origin.y + dir.y * d < this.ground(origin.x + dir.x * d, origin.z + dir.z * d)) return { terrain: true };
    }
    return null;
  }

  _blocked(origin, dir, length) {
    return Boolean(this._blockedHit(origin, dir, length));
  }

  isObscuredBySmoke(origin, targetOrDir, length = null) {
    if (!origin || !targetOrDir) return false;
    let dx, dy, dz, len;
    if (length === null) {
      dx = targetOrDir.x - origin.x;
      dy = targetOrDir.y - origin.y;
      dz = targetOrDir.z - origin.z;
      len = Math.hypot(dx, dy, dz);
      if (len < 1e-6) return false;
      dx /= len; dy /= len; dz /= len;
    } else {
      dx = targetOrDir.x; dy = targetOrDir.y; dz = targetOrDir.z;
      len = length;
    }
    for (let i = 0; i < this.smokes.length; i++) {
      const s = this.smokes[i];
      if (!s.active || s.life <= 0) continue;
      const cx = s.pos.x - origin.x;
      const cy = (s.pos.y + 1.35) - origin.y;
      const cz = s.pos.z - origin.z;
      const r = s.radius * 0.92;
      const rSq = r * r;
      if (cx * cx + cy * cy + cz * cz <= rSq) return true;
      const proj = Math.max(0, Math.min(len, cx * dx + cy * dy + cz * dz));
      const px = cx - dx * proj;
      const py = cy - dy * proj;
      const pz = cz - dz * proj;
      if (px * px + py * py + pz * pz <= rSq) return true;
    }
    return false;
  }

  _hasActiveSmoke() {
    for (let i = 0; i < this.smokes.length; i++) {
      if (this.smokes[i].active && this.smokes[i].life > 0) return true;
    }
    return false;
  }

  _canSeeHard(f, anchor) {
    this._start.copy(f.pos).y += f.spec.eyeY * f.spec.scale + f.lift;
    this._dir.subVectors(anchor, this._start).y += 1;
    const length = this._dir.length();
    this._sightLen = length;
    return !this._blocked(this._start, this._dir.normalize(), length);
  }

  _canSee(f, anchor) {
    if (!this._canSeeHard(f, anchor)) return false;
    return !this.isObscuredBySmoke(this._start, this._dir, this._sightLen);
  }

  _tacticalObstacles() {
    if (this.obstacles) return this.obstacles;
    const out = [];
    for (const b of this.barricades) {
      if (b.active && b.obstacle) out.push(b.obstacle);
    }
    return out;
  }

  _replanTactics(anchor, { allowBarks = true } = {}) {
    const living = this.foes.filter((f) => !f.dead);
    this._lastLivingCount = living.length;
    const plan = assignTactics(living, anchor, this._tacticalObstacles(), {
      maxAttackers: this.maxAttackers,
      isClear: this.isClear,
      ground: this.ground,
    });
    this.tactics = plan;
    this.coverUsed = plan.coverUsed;
    let flankBarkFoe = null;
    let suppressBarkFoe = null;
    for (const f of living) {
      const a = plan.assignments.get(f.id);
      if (!a) continue;
      f.role = a.role;
      f.flankSide = a.flankSide;
      f.coverSlot = a.slotId;
      f.coverSpot = a.spot;
      f.coverObstacle = a.coverObstacle;
      f.canAttack = a.canAttack;
      if (allowBarks && living.length >= 2) {
        const dist = f.pos.distanceTo(anchor);
        if (dist < 40) {
          if (!flankBarkFoe && a.flankSide !== 0 && a.canAttack && this._flankBarkCool <= 0) flankBarkFoe = f;
          if (!suppressBarkFoe && a.role === 'suppress' && a.canAttack && this._suppressBarkCool <= 0 && (a.coverObstacle || living.length >= 2)) {
            suppressBarkFoe = f;
          }
        }
      }
    }
    if (suppressBarkFoe) {
      this._suppressBarkCool = SUPPRESS_BARK_COOLDOWN;
      this.onEvent?.('suppressing', { label: 'SUPPRESSING', foe: suppressBarkFoe, pos: suppressBarkFoe.pos });
    } else if (flankBarkFoe) {
      this._flankBarkCool = FLANK_BARK_COOLDOWN;
      this.onEvent?.('flanking', {
        label: 'FLANKING', foe: flankBarkFoe, side: flankBarkFoe.flankSide, pos: flankBarkFoe.pos,
      });
    }
    return plan;
  }

  _launchSmokeCanister(fromFoe, destPos) {
    const slot = this.canisters.find((c) => !c.active);
    if (!slot || !fromFoe || !destPos) return false;
    slot.active = true;
    slot.t = 0;
    slot.dur = 0.92;
    this.eye(fromFoe, slot.start);
    const gy = this.ground(destPos.x, destPos.z);
    slot.dest.set(destPos.x, gy, destPos.z);
    slot.pos.copy(slot.start);
    this._losBrokenT = 0;
    this._flushCooldown = SMOKE_COOLDOWN;
    this.onEvent?.('smokeOut', { label: 'SMOKE OUT', foe: fromFoe, pos: slot.dest.clone() });
    return true;
  }

  _move(f, dx, dz) {
    const travel = Math.hypot(dx, dz);
    if (!travel) return true;
    const x = f.pos.x + dx, z = f.pos.z + dz;
    const y = this.ground(x, z);
    if (Math.abs(y - f.pos.y) > 0.7 + travel * 0.5) return false;
    this._start.copy(f.pos).y += 0.65;
    this._dir.set(dx / travel, 0, dz / travel);
    if (this.cover?.(this._start, this._dir, travel + 0.33)) return false;
    f.pos.set(x, y, z);
    f.stride += travel * (f.type === 'jackal' ? 2.65 : 2.15);
    return true;
  }

  _hunt(f, dt, anchor) {
    const { spec, pos, vel, target } = f;
    const ranged = f.type === 'goliath';
    const step = f.cryoT > 0 ? dt * 0.55 : dt;
    f.suppressHeat = Math.max(0, (f.suppressHeat || 0) - dt * 0.25);
    if ((f.duckCool || 0) > 0) f.duckCool = Math.max(0, f.duckCool - dt);
    if (f.charge > 0) {
      f.charge += step / spec.windup;
      if (f.charge < 1) return;
      f.charge = 0;
      f.attackCool = spec.cooldown;
      if (!this._canSee(f, target)) return;
      if (ranged) {
        const bolt = this.bolts.find((b) => b.life <= 0);
        if (!bolt) return;
        bolt.life = 2.4;
        bolt.dmg = spec.damage;
        this.eye(f, bolt.pos);
        bolt.origin = (bolt.origin ?? new THREE.Vector3()).copy(f.pos);
        bolt.vel.subVectors(target, bolt.pos).y += 1;
        bolt.vel.normalize().multiplyScalar(22 * (f.accuracyMul || 1));
        return;
      }
      f.lunge = LEAP_TIME;
    }
    if (f.lunge > 0) {
      const dx = target.x - pos.x, dz = target.z - pos.z;
      const d = Math.hypot(dx, dz) || 1;
      const u = Math.min(1, dt / f.lunge) * Math.max(0, d - 1.25) / d;
      if (!this._move(f, dx * u, dz * u)) { f.lunge = 0; return; }
      f.lunge = Math.max(0, f.lunge - dt);
      if (f.lunge === 0) {
        this._pulse(target, spec.blast, 0xff483b);
        if (Math.hypot(anchor.x - target.x, anchor.z - target.z) <= spec.blast
          && Math.abs(anchor.y - pos.y) < 1.55 && this._canSee(f, anchor)) {
          this.onEvent?.('hitPlayer', { damage: spec.damage, pos });
        }
      }
      return;
    }
    if (f.stagger > 0) {
      f.stagger = Math.max(0, f.stagger - dt);
      this._move(f, vel.x * dt, vel.z * dt);
      vel.multiplyScalar(Math.exp(-7 * dt));
      return;
    }
    const dx = anchor.x - pos.x, dz = anchor.z - pos.z;
    const d = Math.hypot(dx, dz) || 1;
    f.yaw = Math.atan2(dx, dz);
    if ((f.duckT || 0) > 0) {
      f.duckT = Math.max(0, f.duckT - dt);
      if (f.coverSpot) {
        const sx = f.coverSpot.x - pos.x, sz = f.coverSpot.z - pos.z;
        const sd = Math.hypot(sx, sz);
        if (sd > 0.6) {
          const sp = spec.speed * 0.65 / sd;
          this._move(f, sx * sp * dt, sz * sp * dt);
        }
      }
      vel.multiplyScalar(Math.exp(-8 * dt));
      return;
    }
    f.attackCool -= step;
    // Respect explicit squad attacker budget (`f.canAttack`) and short shared
    // delay so pressure stays tactical rather than chaotic dogpiling.
    if (f.canAttack !== false && d <= spec.attackRange && f.attackCool <= 0 && this._nextCharge <= 0
      && (ranged || Math.abs(pos.y - anchor.y) < 1.55) && this._canSee(f, anchor)) {
      target.copy(anchor);
      f.charge = 0.001;
      vel.set(0, 0, 0);
      this._nextCharge = 0.46;
      this.onEvent?.('charge', { pos, ranged });
      return;
    }
    // Tactical movement: Goliaths hold suppressing cover; Stalkers/Jackals take
    // flank cover while cooling down and arc in from left/right when attacking.
    const speedMag = spec.speed * (step / dt);
    const sideSign = f.flankSide || f.flank || 1;
    const holdCover = Boolean(f.coverSpot) && (
      (ranged && Boolean(f.coverObstacle))
      || (!ranged && Boolean(f.coverObstacle) && (f.canAttack === false || f.attackCool > 0.35))
      || (!ranged && !f.coverObstacle && (f.canAttack === false || d > spec.attackRange * 1.1))
    );
    if (holdCover) {
      const sx = f.coverSpot.x - pos.x, sz = f.coverSpot.z - pos.z;
      const sd = Math.hypot(sx, sz);
      if (sd > 1.25) {
        const sp = speedMag / sd;
        vel.x += (sx * sp - vel.x) * Math.min(1, dt * 5);
        vel.z += (sz * sp - vel.z) * Math.min(1, dt * 5);
        if (!this._move(f, vel.x * dt, vel.z * dt)) this._move(f, -dz * sideSign * 0.3 * (speedMag / d) * dt, dx * sideSign * 0.3 * (speedMag / d) * dt);
        return;
      }
      // Behind cover and ready to attack but blocked: peek laterally toward LOS.
      if (!ranged && f.canAttack !== false && f.attackCool <= 0.35 && !this._canSee(f, anchor)) {
        const ps = speedMag * 0.55 / d;
        this._move(f, -dz * sideSign * ps * dt, dx * sideSign * ps * dt);
        return;
      }
      vel.multiplyScalar(Math.exp(-8 * dt));
      return;
    }
    // Approach on assigned flanks, then circle and reopen space for the
    // next leap. A short sidestep lets the pack get around obstructions.
    const spacing = ranged ? 16 : spec.attackRange * 0.68;
    const forward = Math.max(-0.52, Math.min(1, (d - spacing) / 4));
    const side = sideSign * (d < spacing + 5 ? 0.38 : 0.19);
    const speed = speedMag / d;
    vel.x += ((dx * forward - dz * side) * speed - vel.x) * Math.min(1, dt * 5);
    vel.z += ((dz * forward + dx * side) * speed - vel.z) * Math.min(1, dt * 5);
    if (!this._move(f, vel.x * dt, vel.z * dt)) this._move(f, -dz * side * speed * dt, dx * side * speed * dt);
  }

  // Allow a quick step back over the boundary. While inside, neither side
  // can score hits. A sustained retreat ends the wave without clear loot.
  _withdraw(dt, anchor) {
    this._retreat += dt;
    this._dropPod = null;
    this.dropPodMesh.visible = this.dropTrail.visible = false;
    if (this._retreat >= RETREAT_SECONDS) {
      for (const f of this.foes) if (!f.dead) this._pulse(f.pos, f.spec.radius * 1.5, 0x7ef6ff);
      this.foes.length = 0;
      this._clearBarricades();
      for (const c of this.canisters) c.active = false;
      this.active = false;
      this._threat = null;
      return;
    }
    for (const f of this.foes) {
      if (f.dead) continue;
      f.charge = f.lunge = f.flash = 0;
      f.vel.subVectors(f.pos, anchor).setY(0).normalize().multiplyScalar(f.spec.speed * 0.7);
      f.yaw = Math.atan2(f.vel.x, f.vel.z);
      this._move(f, f.vel.x * dt, f.vel.z * dt);
    }
  }

  update(dt, t, { visible = true, enabled = false, anchor = null, night = 0, baseCount = 0, visor = false, eyePos = null } = {}) {
    this.group.visible = visible;
    this._visorActive = Boolean(visor);
    if (eyePos) this._eyePos.copy(eyePos);
    else if (anchor) this._eyePos.set(anchor.x, anchor.y + 1.55, anchor.z);
    if (!visible || !enabled || !anchor) this._held = null;
    if (!visible || dt <= 0) return;
    if (anchor) this._lastAnchor = (this._lastAnchor ?? new THREE.Vector3()).copy(anchor);
    this._forgetStaleLoot();
    if (this._held) this._recoverLoot(dt);

    if (!this.active && !this._dropPod && !enabled && !this.barrels.length
      && !this.barricades.length && !this.canisterMesh.count && !this.smokeMesh.count
      && !this.orbMesh.count && !this.rings.count && !this.coreMesh.count) return;
    this._nextCharge = Math.max(0, this._nextCharge - dt);
    this._flushCooldown = Math.max(0, this._flushCooldown - dt);
    this._flankBarkCool = Math.max(0, this._flankBarkCool - dt);
    this._suppressBarkCool = Math.max(0, this._suppressBarkCool - dt);
    for (const p of this.pulses) if (p.life > 0) p.life -= dt;
    for (const b of this.barricades) if (b.active && b.flash > 0) b.flash = Math.max(0, b.flash - dt);
    const fromOutpost = anchor ? Math.hypot(anchor.x, anchor.z) : 0;
    this._sheltered = !this.allowNearOutpost && Boolean(anchor) && fromOutpost < SAFE_RADIUS;
    const exposed = enabled && anchor && !this._sheltered;
    if (this._sheltered && (this.active || this._dropPod)) this._withdraw(dt, anchor);
    else this._retreat = 0;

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
        this._deploySquad(dp.pos, dp.wave, dp.night, dp.baseDefense, Boolean(dp.elite));
      }
    }

    // 2. Auto-spawn Frontier Raids when exploring beyond Kestrel's safe zone
    if (enabled && !this.suppressAutoRaids && anchor && fromOutpost >= SAFE_RADIUS && !this.active && !this._dropPod) {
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

    // 2.5. Re-plan squad tactics on a calm cadence or whenever squad size changes.
    if (exposed && this.active) {
      const livingNow = this.foes.reduce((n, f) => n + (f.dead ? 0 : 1), 0);
      this._tacticsTimer -= dt;
      if (this._tacticsTimer <= 0 || livingNow !== this._lastLivingCount) {
        this._tacticsTimer = TACTICS_INTERVAL;
        this._replanTactics(anchor, { allowBarks: true });
      }
    }

    // 3. Step living enemies and track hard-cover LOS breaks for Ion-Smoke flushing.
    let anyHardLOS = false;
    let flusher = null;
    for (const f of this.foes) {
      if (this._sheltered || f.dead) continue;
      if (f.flash > 0) f.flash = Math.max(0, f.flash - dt);
      if (f.cryoT > 0) f.cryoT = Math.max(0, f.cryoT - dt);
      if (f.primed > 0) f.primed = Math.max(0, f.primed - dt);
      if (f.voidT > 0) f.voidT = Math.max(0, f.voidT - dt);
      if (f.arcT > 0) f.arcT = Math.max(0, f.arcT - dt);
      if (f.hijackT > 0) f.hijackT = Math.max(0, f.hijackT - dt);
      if (f.burnT > 0) {
        f.burnT = Math.max(0, f.burnT - dt);
        f.burnTick += dt;
        if (f.burnTick >= 0.6) {
          f.burnTick -= 0.6;
          this.damage(f, 6, { element: null });
          if (f.dead) continue;
        }
      }
      if (f.hijackT > 0) {
        f.charge = f.lunge = 0;
        this._huntRogue(f, dt);
      } else if (exposed) {
        if (this._canSeeHard(f, anchor)) anyHardLOS = true;
        if (!flusher && (f.type === 'goliath' || f.elite) && f.stagger <= 0) flusher = f;
        this._hunt(f, dt, anchor);
      } else {
        f.charge = f.lunge = 0;
        f.vel.set(0, 0, 0);
      }
    }

    if (exposed && this.active && this.foes.some((f) => !f.dead)) {
      if (anyHardLOS) {
        this._losBrokenT = 0;
        this._lastKnownPos = (this._lastKnownPos ?? new THREE.Vector3()).copy(anchor);
      } else {
        this._losBrokenT += dt;
        const flyingCanister = this.canisters.some((c) => c.active);
        if (shouldFlushSmoke({
          losBrokenT: this._losBrokenT,
          flushCooldown: this._flushCooldown,
          hasFlusher: Boolean(flusher) && !flyingCanister,
          smokeActive: this._hasActiveSmoke(),
        })) {
          this._launchSmokeCanister(flusher, this._lastKnownPos ?? anchor);
        }
      }
    } else if (!this.active) {
      this._losBrokenT = 0;
    }

    // 3.5. Step in-flight Ion-Smoke Canisters and active smoke clouds.
    for (const c of this.canisters) {
      if (!c.active) continue;
      c.t += dt;
      const u = Math.min(1, c.t / c.dur);
      c.pos.lerpVectors(c.start, c.dest, u);
      c.pos.y += 4 * u * (1 - u) * 7.0;
      if (u >= 1) {
        c.active = false;
        const slot = this.smokes.find((s) => !s.active) ?? this.smokes[0];
        slot.active = true;
        slot.life = slot.maxLife = SMOKE_DURATION;
        slot.radius = SMOKE_RADIUS;
        slot.seed = Math.random() * 100;
        slot.pos.copy(c.dest);
        this._pulse(c.dest, SMOKE_RADIUS * 0.85, 0x62f2ff);
        this.onEvent?.('smokeBloom', { pos: c.dest.clone(), radius: SMOKE_RADIUS });
      }
    }
    for (const s of this.smokes) {
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.life = 0;
        s.active = false;
      }
    }

    // 4. Sweep each bolt to its first contact. Cover checks run only as far
    // as the player, so a cliff behind a hit cannot shield the player.
    for (const b of this.bolts) {
      if (b.life <= 0) continue;
      if (!exposed) { b.life = 0; continue; }
      const travel = Math.min(b.life, dt) * b.vel.length();
      b.life -= dt;
      this._dir.copy(b.vel).normalize();
      this._v.subVectors(anchor, b.pos).y += 1;
      const hit = contact(this._v, this._dir, ARCHETYPES.goliath.blast);
      const step = Math.min(travel, hit);
      const cov = this._blockedHit(b.pos, this._dir, step);
      if (cov) {
        b.life = 0;
        if (cov.obstacle?.barricade) this.damageBarricade(cov.obstacle.barricade, b.dmg);
        continue;
      }
      b.pos.addScaledVector(this._dir, step);
      if (hit <= travel) {
        b.life = 0;
        // The hit radius can extend through thin cover when the pilot
        // hugs a wall. Verify the last metre to the suit on contact.
        this._v.subVectors(anchor, b.pos).y += 1;
        const gap = this._v.length();
        if (!this._blocked(b.pos, this._v.normalize(), gap)) {
          this.onEvent?.('hitPlayer', { damage: b.dmg, pos: b.pos, origin: b.origin ?? b.pos });
        }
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
          const qty = o.kind === 'loot' ? this._stow(o.item, o.qty) : 0;
          if (qty || o.kind !== 'loot') this.onEvent?.('pickup', { kind: o.kind, item: o.item, qty, nightBonus: o.nightBonus });
        }
      }
    }

    this._syncMeshes(t);
  }

  // Stagger the diagonal pairs. Feet carry the chassis while the other
  // pair swings forward. A Stalker's two hooks pivot out during its tell.
  _stance(f, legs, move) {
    const jackal = f.type === 'jackal', hovering = f.type === 'stalker';
    const c = Math.cos(f.yaw), s = Math.sin(f.yaw);
    const sc = f.spec.scale;
    for (let i = 0; i < (jackal ? 4 : 2); i++) {
      const side = i % 2 ? 1 : -1;
      const gait = side * (i < 2 ? 1 : -1) * move;
      const travel = Math.sin(f.stride) * gait;
      const up = Math.max(0, Math.cos(f.stride) * gait);
      const x = side * (jackal ? 0.418 : hovering ? 0.661 + 0.1 * f.charge : 0.573) * sc;
      const z = hovering ? 0 : (jackal ? i < 2 ? 0.445 : -0.455 : 0) + travel * (jackal ? 0.19 : 0.27);
      const y = hovering || f.lunge ? f.lift : up * (jackal ? 0.137 : 0.21);
      this._v.set(f.pos.x + x * c + z * s, f.pos.y + y, f.pos.z + z * c - x * s);
      this._e.set(0, f.yaw + (hovering ? side * f.charge * 0.53 : 0), 0);
      this._m.compose(this._v, this._q.setFromEuler(this._e), this._s.set(sc, sc - 0.085 * up, sc));
      legs.setMatrixAt(legs.count++, this._m);
    }
  }

  _ring(pos, r, color, yaw = null) {
    if (yaw === null) this._m.makeRotationX(-Math.PI / 2);
    else this._m.makeRotationY(yaw);
    this._m.scale(this._s.setScalar(r)).setPosition(pos);
    this.rings.setMatrixAt(this.rings.count, this._m);
    this.rings.setColorAt(this.rings.count++, this._c.setHex(color));
  }

  _warning(f) {
    const { blast, eyeR } = f.spec;
    const eye = this.eye(f, this._start);
    this._v.copy(f.target).y += 0.09;
    this._ring(this._v, blast, 0xff3d31);
    if (!this.reducedMotion) this._ring(this._v, blast * (1 - f.charge * 0.91), 0xffcf67);
    this._ring(eye, eyeR * (this.reducedMotion ? 1.68 : 2.28 - 0.91 * f.charge), 0xffde76, f.yaw);
    this._dir.subVectors(this._v, eye);
    const length = this._dir.length();
    this._v.lerp(eye, 0.5);
    this._q.setFromUnitVectors(UP, this._dir.normalize());
    const width = 0.025 + f.charge * 0.03;
    this._m.compose(this._v, this._q, this._s.set(width, length, width));
    this.rayMesh.setMatrixAt(this.rayMesh.count, this._m);
    this.rayMesh.setColorAt(this.rayMesh.count++, this._c.setHex(0xff423b));
  }

  // Seven plates fall away from the destroyed machine. Evaluate the
  // ballistic arcs at the pulse age, keeping all impacts in one draw.
  _breakApart(p) {
    const age = p.duration - p.life;
    const size = p.destroyed.radius * Math.min(1, p.life * 5);
    for (let i = 0; i < FRAGMENTS; i++) {
      const a = i * 2.4;
      const d = p.destroyed.radius * 0.38 + age * (1.8 + (i % 3) * 1.15);
      const rise = p.destroyed.eyeY * 0.67 + (3 + i % 4 - 11 * age) * age;
      this._v.set(p.pos.x + Math.cos(a) * d, p.pos.y + Math.max(0.07, rise), p.pos.z + Math.sin(a) * d);
      this._e.set(a + age * 7, -a, age * (i + 5));
      this._m.compose(this._v, this._q.setFromEuler(this._e), this._s.setScalar(size));
      this.scrap.setMatrixAt(this.scrap.count, this._m);
      this.scrap.setColorAt(this.scrap.count++, this._c.setHex(i % 2 ? p.destroyed.coreColor : 0x88617f));
    }
  }

  _syncMeshes(t) {
    this.scrap.count = this.rings.count = this.rayMesh.count = this.coreMesh.count = 0;
    const smokeLive = this._hasActiveSmoke();
    for (const p of this.pulses) {
      if (p.life <= 0) continue;
      this._v.copy(p.pos).y += 0.126;
      this._ring(this._v, p.radius * (this.reducedMotion ? 1 : 1 - (p.life / p.duration) ** 2), p.color);
      if (p.destroyed && !this.reducedMotion) this._breakApart(p);
    }
    if (this.scrap.count) this.scrap.instanceMatrix.needsUpdate = this.scrap.instanceColor.needsUpdate = true;
    for (const { body, leg } of this.batches) body.count = leg.count = 0;
    for (const sil of Object.values(this.silhouettes)) sil.count = 0;
    for (const f of this.foes) {
      if (f.dead) continue;
      const { body, leg } = this.chassis[f.type];
      const move = Math.min(1, f.vel.length() / f.spec.speed);
      const sc = f.spec.scale;
      const bob = f.type === 'stalker' ? Math.sin(t * 3 + f.stride) * 0.078 : Math.abs(Math.cos(f.stride)) * move * 0.062;
      const leap = f.lunge > 0 ? 0.48 * Math.sin(Math.PI * f.lunge / LEAP_TIME) : 0;
      const duck = (f.duckT || 0) > 0 ? -0.42 : 0;
      f.lift = (this.reducedMotion ? 0 : bob + leap) - 0.12 * f.charge - (f.stagger > 0 ? 0.15 : 0) + duck;
      this._stance(f, leg, move);
      this._e.set(0, f.yaw, 0);
      this._q.setFromEuler(this._e);
      this._v.copy(f.pos).y += f.lift;
      this._m.compose(this._v, this._q, this._s.setScalar(sc));
      body.setMatrixAt(body.count, this._m);
      this._c.setHex(f.hijackT > 0 ? 0xf29eff : f.cryoT > 0 ? 0x91fcff : f.burnT > 0 ? 0xffbb85 : (f.voidT > 0 || f.primed > 0) ? 0xe0b8ff : 0xffffff);
      if (f.flash > 0 && !this.reducedMotion) this._c.multiplyScalar(1.65);
      body.setColorAt(body.count++, this._c);
      const eyeWorld = this.eye(f, this._start);
      if (this._visorActive && smokeLive && this.isObscuredBySmoke(this._eyePos, eyeWorld)) {
        const sil = this.silhouettes[f.type];
        sil.setMatrixAt(sil.count++, this._m);
      }
      const r = sc * f.spec.eyeR * (1 + 0.19 * f.charge + ((f.primed > 0 || f.hijackT > 0) && !this.reducedMotion ? Math.sin(t * 14) * 0.12 : 0));
      this._m.compose(eyeWorld, this._q, this._s.setScalar(r));
      this.coreMesh.setMatrixAt(this.coreMesh.count, this._m);
      this._c.setHex(
        f.hijackT > 0 ? (Math.sin(t * 18) > 0 ? 0xf29eff : 0x7ef6ff)
          : this._sheltered || f.stagger > 0 ? 0x705064
            : f.charge > 0 ? 0xff3543
              : f.primed > 0 && Math.sin(t * 14) > 0 ? 0x8ef4ff
                : f.spec.coreColor,
      );
      this.coreMesh.setColorAt(this.coreMesh.count++, this._c);
      if (f.charge > 0) this._warning(f);
    }
    for (const { body, leg } of this.batches) {
      if (!body.count) continue;
      body.instanceMatrix.needsUpdate = leg.instanceMatrix.needsUpdate = true;
      body.instanceColor.needsUpdate = true;
    }
    for (const sil of Object.values(this.silhouettes)) {
      sil.visible = sil.count > 0;
      if (sil.count) sil.instanceMatrix.needsUpdate = true;
    }

    let cIdx = 0;
    for (const c of this.canisters) {
      if (!c.active) continue;
      const u = Math.min(1, c.t / c.dur);
      this._e.set(u * 10, u * 6, 0);
      this._q.setFromEuler(this._e);
      this._m.compose(c.pos, this._q, this._s.setScalar(1));
      this.canisterMesh.setMatrixAt(cIdx++, this._m);
      this._v.copy(c.dest).y += 0.11;
      this._ring(this._v, SMOKE_RADIUS * 0.9, 0x62f2ff);
      if (!this.reducedMotion) this._ring(this._v, SMOKE_RADIUS * (0.2 + 0.7 * (1 - u)), 0xb5fcff);
    }
    this.canisterMesh.count = cIdx;
    this.canisterMesh.visible = cIdx > 0;
    if (cIdx) this.canisterMesh.instanceMatrix.needsUpdate = true;

    for (const mesh of this._warnings) {
      if (mesh.count) mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
    }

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

    let wallIdx = 0;
    for (const w of this.barricades) {
      if (!w.active) continue;
      this._e.set(0, w.yaw, 0);
      this._q.setFromEuler(this._e);
      this._m.compose(w.pos, this._q, this._s.setScalar(1));
      this.barricadeMesh.setMatrixAt(wallIdx, this._m);
      const hpFrac = w.hp / Math.max(1, w.maxHp);
      this._c.setHex(hpFrac < 0.45 ? 0xd0927c : 0xffffff);
      if (w.flash > 0 && !this.reducedMotion) this._c.multiplyScalar(1.8);
      this.barricadeMesh.setColorAt(wallIdx++, this._c);
    }
    this.barricadeMesh.count = wallIdx;
    this.barricadeMesh.visible = wallIdx > 0;
    if (wallIdx) {
      this.barricadeMesh.instanceMatrix.needsUpdate = true;
      if (this.barricadeMesh.instanceColor) this.barricadeMesh.instanceColor.needsUpdate = true;
    }

    let sIdx = 0;
    let peakFade = 0;
    for (const s of this.smokes) {
      if (!s.active || s.life <= 0) continue;
      const age = s.maxLife - s.life;
      const grow = Math.min(1, age / 0.45);
      const fade = Math.min(1, s.life / 1.4);
      const envelope = grow * fade;
      if (fade > peakFade) peakFade = fade;
      for (let i = 0; i < PUFFS_PER_SMOKE && sIdx < MAX_SMOKE_PUFFS; i++) {
        const a = s.seed + i * 2.399963 + (this.reducedMotion ? 0 : age * 0.16);
        const rad = s.radius * (i === 0 ? 0.08 : 0.25 + (i % 4) * 0.15) * grow;
        const h = 0.85 + (i % 3) * 0.85 + (this.reducedMotion ? 0 : Math.sin(t * 1.4 + a) * 0.18);
        const puffScale = (1.15 + (i % 3) * 0.32) * envelope;
        this._v.set(s.pos.x + Math.cos(a) * rad, s.pos.y + h, s.pos.z + Math.sin(a) * rad);
        this._e.set(a * 0.3, a, 0);
        this._q.setFromEuler(this._e);
        this._m.compose(this._v, this._q, this._s.setScalar(Math.max(0.01, puffScale)));
        this.smokeMesh.setMatrixAt(sIdx++, this._m);
      }
    }
    this.smokeMesh.count = sIdx;
    this.smokeMesh.visible = sIdx > 0;
    this.smokeMat.opacity = 0.52 * peakFade;
    if (sIdx) this.smokeMesh.instanceMatrix.needsUpdate = true;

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
    this._held = null;
    this.foes.length = 0;
    this.barrels.length = 0;
    this._clearBarricades();
    this._dropPod = null;
    this.dropPodMesh.visible = false;
    this.dropTrail.visible = false;
    this.active = false;
    this.wave = 0;
    this.nightfall = false;
    this.baseDefense = false;
    this.suppressAutoRaids = false;
    this.operationWave = false;
    this.cooldown = 52;
    this._nextCharge = 0;
    this.allowNearOutpost = false;
    this._threat = null;
    this._sheltered = false;
    this._retreat = 0;
    this._tacticsTimer = 0;
    this._lastLivingCount = 0;
    this._losBrokenT = 0;
    this._flushCooldown = 0;
    this._flankBarkCool = 0;
    this._suppressBarkCool = 0;
    this._lastKnownPos = null;
    this._lastAnchor = null;
    this._visorActive = false;
    this.tactics = null;
    this.coverUsed.clear();
    for (const c of this.canisters) c.active = false;
    for (const s of this.smokes) { s.active = false; s.life = 0; }
    for (const p of this.pulses) p.life = 0;
    for (const o of this.orbs) o.active = false;
    for (const b of this.bolts) b.life = 0;
    this._syncMeshes(0);
  }
}
