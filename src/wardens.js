// Wardens: ancient First-Choir sentinel constructs guarding Serath's Sungold
// vaults. Each patrol combines an Anchor, Talon and Lancer. At the Sovereign
// vault their Overlord takes the Anchor's place.
import * as THREE from 'three';
import { mergeGeometries } from './builder.js';
import { clamp, damp } from './util.js';
import { VAULTS } from './gearSites.js';
import { AnchorField, SolarNova, STRIKE_RADIUS } from './wardenFields.js';
import { ArmorEffects, CRIT_GOLD, WardenImpact } from './wardenImpact.js';

export const WARDEN_HP = 90;
export const WARDEN_BOSS_HP = 600;
const WARDEN_BOSS_SCALE = 1.75;
export const WARDEN_CRIT_MULT = 1.75;
export const WARDEN_CORE_CRIT_MULT = 2.25;
const AEGIS_PLATE_RADIUS = 0.62;
const PER_VAULT = 3;
const LEASH = 68;
const ACTIVE_RADIUS = 110;
const PATROL_ENVELOPE = 8;
const RESPAWN = 300;
const CRIT_CHARGE = 0.25;
const EYE_FORWARD = 0.62;
const EYE_LIFT = 0.02;
const SHARD_MAX = 24;
const UP = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const CALM = new THREE.Color(0x8ef4ff);
const WARY = new THREE.Color(0xffc864);
const HOSTILE = new THREE.Color(0xff4a4a);
const BOSS_EYE = new THREE.Color(0xffd24a);
const FLASH_HOT = new THREE.Color(0xffffff);
const CLEAR = new THREE.Color(0x7fffe0);

// In the final 'lock' seconds of the charge, aim freezes. Strafe through
// the gaps, hit the exposed eye to interrupt, or get behind terrain.
const ANCHOR = {
  name: 'WARDEN · ANCHOR', color: 0xff9350, orbit: 0.37, distance: 13, altitude: 4.2,
  reach: 32, charge: 1.5, lock: 0.98, cycle: 3.8, damage: 18, spread: [0],
};
const TALON = {
  name: 'WARDEN · TALON', color: 0xff5268, orbit: 0.74, distance: 8.5, altitude: 2.6,
  reach: 26, charge: 0.74, lock: 0.28, cycle: 2.15, damage: 7, speed: 21, spread: [-0.065, 0.065],
};
const LANCER = {
  name: 'WARDEN · LANCER', color: 0xee8dff, orbit: 0.28, distance: 21, altitude: 6.6,
  reach: 52, charge: 1.65, lock: 0.68, cycle: 3.4, damage: 23, speed: 49, spread: [0],
};
const OVERLORD = {
  name: 'WARDEN OVERLORD', color: 0xffd268, orbit: 0.42, distance: 16, altitude: 5.2,
  reach: 48, charge: 1.08, lock: 0.48, cycle: 2.3, damage: 14, speed: 24, spread: [-0.19, 0, 0.19],
};
const ROLES = [ANCHOR, TALON, LANCER];
const FORK = [-0.33, -0.11, 0.11, 0.33];

// World-space centre of a Warden's glowing eye weakpoint.
export function eyePos(w, out = new THREE.Vector3()) {
  const yaw = w.yaw ?? 0;
  const sc = w.scale ?? 1;
  return out.set(w.pos.x + Math.sin(yaw) * EYE_FORWARD * sc, w.pos.y + EYE_LIFT * sc, w.pos.z + Math.cos(yaw) * EYE_FORWARD * sc);
}

// World-space centre of the Sovereign Overlord's exposed chest core weakpoint.
export function bossCorePos(w, out = new THREE.Vector3()) {
  const yaw = w.yaw ?? 0;
  const sc = w.scale ?? 1;
  return out.set(w.pos.x + Math.sin(yaw) * 0.55 * sc, w.pos.y - 0.58 * sc, w.pos.z + Math.cos(yaw) * 0.55 * sc);
}

// Deterministic active orbiting hexagonal Aegis shield plates for a Sovereign Overlord.
export function overlordAegisPlates(w, t = 0) {
  if (!w?.boss || w.dead || (w.aegisDown ?? 0) > 0) return [];
  const shieldsLeft = Math.max(0, 4 - (w.phase || 1));
  if (shieldsLeft <= 0) return [];
  const sc = w.scale ?? WARDEN_BOSS_SCALE;
  const surge = Math.sin(Math.PI * (w.surge || 0));
  const orbitR = (2.75 + surge * 1.15) * sc;
  const radius = AEGIS_PLATE_RADIUS * sc;
  const out = [];
  for (let k = 0; k < shieldsLeft; k++) {
    const ang = t * (0.9 + (w.phase || 1) * 0.45) + (k / shieldsLeft) * Math.PI * 2;
    const nx = Math.sin(ang);
    const nz = Math.cos(ang);
    out.push({
      index: k,
      center: new THREE.Vector3(
        w.pos.x + nx * orbitR,
        w.pos.y - 0.35 * sc + Math.sin(t * 2.4 + k * 2) * 0.22,
        w.pos.z + nz * orbitR,
      ),
      normal: new THREE.Vector3(nx, 0, nz),
      radius,
    });
  }
  return out;
}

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

// Sculpted angular armored chassis with dorsal brow visor, recessed optics cavity, and ventral keel.
function bodyGeometry() {
  const core = new THREE.OctahedronGeometry(0.58, 1);
  core.scale(1.02, 0.78, 1.24);
  const brow = new THREE.BoxGeometry(0.92, 0.16, 0.72).rotateX(0.28).translate(0, 0.36, 0.24);
  const dorsalFin = new THREE.ConeGeometry(0.2, 1.05, 4).rotateX(-0.98).translate(0, 0.56, -0.42);
  const ventralKeel = new THREE.ConeGeometry(0.24, 0.72, 4).rotateX(Math.PI + 0.35).translate(0, -0.52, -0.15);
  const thruster = new THREE.CylinderGeometry(0.24, 0.32, 0.42, 8).rotateX(Math.PI / 2).translate(0, 0.02, -0.78);
  return mergeClean([core, brow, dorsalFin, ventralKeel, thruster]);
}

// Counter-rotating outer gyroscope stabilizer halo with 4 cardinal emitter lugs.
function gyroGeometry() {
  const parts = [new THREE.TorusGeometry(0.88, 0.055, 6, 24).rotateX(Math.PI / 2)];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const lug = new THREE.BoxGeometry(0.14, 0.16, 0.22).rotateY(a).translate(Math.sin(a) * 0.88, 0, Math.cos(a) * 0.88);
    parts.push(lug);
  }
  return mergeClean(parts);
}

// Articulated side wing-armor petal + underslung plasma barrel (mirrored cleanly per side).
function wingGeometry(side) {
  const plate = new THREE.BoxGeometry(0.12, 0.58, 1.18).rotateZ(side * 0.32).translate(side * 0.82, 0.05, -0.05);
  const tip = new THREE.ConeGeometry(0.14, 0.55, 4).rotateX(-Math.PI / 2).translate(side * 0.94, 0.16, -0.78);
  const barrel = new THREE.CylinderGeometry(0.065, 0.095, 0.88, 7).rotateX(Math.PI / 2).translate(side * 0.56, -0.28, 0.62);
  return mergeClean([plate, tip, barrel]);
}

// Dedicated Sovereign Overlord outer armillary crown & orbiting Aegis shield plates.
function bossCrownGeometry() {
  const r1 = new THREE.TorusGeometry(1.18, 0.07, 6, 28);
  const r2 = new THREE.TorusGeometry(1.18, 0.06, 6, 28).rotateY(Math.PI / 2);
  const spires = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    spires.push(new THREE.ConeGeometry(0.11, 0.48, 4).rotateZ(-a).translate(Math.sin(a) * 1.38, Math.cos(a) * 1.38, 0));
  }
  return mergeClean([r1, r2, ...spires]);
}

function aegisFrameGeometry() {
  // Sleek open hexagonal perimeter frame (zero face-occluding cinderblock!)
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const a1 = ((i + 1) / 6) * Math.PI * 2 + Math.PI / 6;
    const r = 0.72;
    const x0 = Math.cos(a0) * r, y0 = Math.sin(a0) * r * 1.18;
    const x1 = Math.cos(a1) * r, y1 = Math.sin(a1) * r * 1.18;
    const len = Math.hypot(x1 - x0, y1 - y0);
    const bar = new THREE.BoxGeometry(len + 0.06, 0.09, 0.09);
    bar.rotateZ(Math.atan2(y1 - y0, x1 - x0));
    bar.translate((x0 + x1) * 0.5, (y0 + y1) * 0.5, 0);
    parts.push(bar);
  }
  return mergeClean(parts);
}

function aegisPaneGeometry() {
  const g = new THREE.CircleGeometry(0.68, 6);
  g.scale(1, 1.16, 1);
  return g;
}

// A floating, broken astrolabe over the Sungold. Each third represents one
// living custodian. A defeated custodian's segment turns mint and settles.
function vaultDialGeometry() {
  const parts = [];
  for (const [r, arc] of [[4.4, 1.85], [4.75, 1.3]]) {
    parts.push(new THREE.TorusGeometry(r, 0.055, 4, 17, arc)
      .rotateZ(-arc / 2).rotateX(Math.PI / 2));
  }
  for (let i = -4; i <= 4; i++) {
    const a = i * 0.19;
    const h = i === 0 ? 1.3 : i % 2 ? 0.16 : 0.35;
    parts.push(new THREE.OctahedronGeometry(1).scale(0.18, h, 0.09)
      .rotateY(-a).translate(Math.cos(a) * 4.4, 0, Math.sin(a) * 4.4));
  }
  return mergeClean(parts);
}

// Inset enamel wings hug the original vaulted pillars at radius five. All
// three gateways and the ground under the dial stay clear.
function vaultFinGeometry() {
  const parts = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      parts.push(new THREE.OctahedronGeometry(1)
        .scale(0.37 - i * 0.055, 0.85 - i * 0.15, 0.21)
        .rotateX(side * 0.18).translate(-0.3, 3.5 - 0.1 * i, side * (0.25 + i * 0.2)));
    }
  }
  parts.push(new THREE.CylinderGeometry(0.62, 0.72, 0.24, 6).translate(-0.32, 3.3, 0));
  return mergeClean(parts);
}

export class Wardens {
  constructor(scene, { mats, surfaceAt, on }) {
    this.surfaceAt = surfaceAt;
    this.on = on;
    this.sites = VAULTS.map((v) => ({
      id: v.id,
      name: v.name || v.id,
      boss: Boolean(v.boss),
      home: new THREE.Vector3(v.x, surfaceAt(v.x, v.z), v.z),
      hostile: false,
      warned: false,
      cleared: false,
      cool: 0,
    }));
    this.members = [];
    for (const site of this.sites) {
      for (let i = 0; i < PER_VAULT; i++) {
        const isBoss = site.boss && i === 0;
        const maxHp = isBoss ? WARDEN_BOSS_HP : WARDEN_HP;
        const role = isBoss ? OVERLORD : ROLES[i];
        const w = {
          site, i, boss: isBoss, role, name: role.name, color: new THREE.Color(role.color),
          aim: new THREE.Vector3(), muzzle: new THREE.Vector3(),
          plate: isBoss ? new THREE.Vector3() : null,
          scale: isBoss ? WARDEN_BOSS_SCALE : 1,
          pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: 0,
          maxHp, impact: new WardenImpact(),
          gyroAngle: i * 1.2, barrelSide: 1, recoilKick: 0,
        };
        this._park(w);
        this.members.push(w);
      }
    }
    const n = this.members.length;
    const make = (geo, mat, layer, count = n) => {
      const m = new THREE.InstancedMesh(geo, mat, count);
      m.layers.set(layer);
      m.frustumCulled = false;
      return m;
    };
    this.body = make(bodyGeometry(), mats.shipHullDark, 0);
    this.trim = make(gyroGeometry(), mats.rust, 0);
    this.wingL = make(wingGeometry(-1), mats.suitWhite ?? mats.rust, 0);
    this.wingR = make(wingGeometry(1), mats.suitWhite ?? mats.rust, 0);
    this.eye = make(mergeClean([
      new THREE.SphereGeometry(0.25, 10, 8).scale(1.22, 0.72, 0.62).translate(0, 0.02, 0.62),
      new THREE.TorusGeometry(0.29, 0.026, 4, 14).scale(1.24, 0.87, 1).translate(0, 0.02, 0.62),
      new THREE.CylinderGeometry(0.17, 0.04, 0.42, 6).rotateX(Math.PI / 2).translate(0, 0.02, -1.13),
    ]), new THREE.MeshBasicMaterial(), 1);
    this.dial = make(vaultDialGeometry(), new THREE.MeshBasicMaterial(), 1);
    this.fins = make(vaultFinGeometry(), mats.suitWhite ?? mats.rust, 0);
    this.members.forEach((w, i) => {
      this.wingL.setColorAt(i, w.color);
      this.wingR.setColorAt(i, w.color);
      this.eye.setColorAt(i, w.boss ? BOSS_EYE : CALM);
      this.dial.setColorAt(i, w.color);
      this.fins.setColorAt(i, w.color);
      const a = w.i * Math.PI * 2 / PER_VAULT + 0.4;
      const x = w.site.home.x + 5 * Math.cos(a), z = w.site.home.z + 5 * Math.sin(a);
      this.fins.setMatrixAt(i, new THREE.Matrix4().makeRotationY(-a).setPosition(x, surfaceAt(x, z), z));
    });

    // A lock line for each barrel, including the gaps between the darts.
    const teleGeo = new THREE.CylinderGeometry(0.032, 0.032, 1, 5);
    teleGeo.translate(0, 0.5, 0);
    this.telegraphMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.72, depthWrite: false });
    this.telegraph = make(teleGeo, this.telegraphMat, 1, n * FORK.length);
    this.telegraph.count = 0;

    // Dedicated Sovereign Overlord dual-armillary crown + energy-framed Aegis shields + chest core gem
    const bossCount = this.members.filter((w) => w.boss).length;
    this.bossCrown = bossCount ? make(bossCrownGeometry(), mats.rust, 0, bossCount) : null;
    this.bossShields = bossCount ? make(aegisFrameGeometry(), mats.rust, 0, bossCount * 3) : null;
    this.bossPanes = bossCount ? make(aegisPaneGeometry(), new THREE.MeshBasicMaterial({
      color: 0xffc84a, transparent: true, opacity: 0.34, depthWrite: false, side: THREE.DoubleSide,
    }), 1, bossCount * 3) : null;
    this.bossCore = bossCount ? make(new THREE.OctahedronGeometry(0.34, 0), new THREE.MeshBasicMaterial(), 1, bossCount) : null;

    // Elongated glowing plasma darts
    this.bolts = Array.from({ length: 28 }, () => ({ life: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3() }));
    const boltGeo = new THREE.CapsuleGeometry(0.14, 0.65, 4, 6);
    this.boltMesh = make(boltGeo, new THREE.MeshBasicMaterial(), 1, this.bolts.length);
    this.boltMesh.count = 0;

    // Tumbling metallic/plasma death-shatter debris shards
    this._shardIdx = 0;
    this._shardsActive = false;
    this._drawDirty = false;
    this._bossDrawDirty = false;
    this._shards = Array.from({ length: SHARD_MAX }, () => ({
      life: 0, maxLife: 1, pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Vector3(), spin: new THREE.Vector3(), size: 0.3,
    }));
    this.shardMesh = make(new THREE.OctahedronGeometry(0.35, 0), mats.rust, 0, SHARD_MAX);
    this.shardMesh.count = 0;

    this.meshes = new THREE.Group();
    this.meshes.add(this.body, this.trim, this.wingL, this.wingR, this.eye, this.telegraph, this.boltMesh, this.shardMesh, this.dial, this.fins);
    this.armor = new ArmorEffects(this.meshes, this.wingL, this.wingR);
    this.nova = new SolarNova(this.meshes, surfaceAt);
    for (const w of this.members) {
      if (w.role === ANCHOR) w.field = new AnchorField(this.meshes);
    }
    if (this.bossCrown) this.meshes.add(this.bossCrown, this.bossShields, this.bossPanes, this.bossCore);
    scene.add(this.meshes);

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._q2 = new THREE.Quaternion();
    this._q3 = new THREE.Quaternion();
    this._e = new THREE.Euler(0, 0, 0, 'YXZ');
    this._e2 = new THREE.Euler(0, 0, 0, 'YXZ');
    this._s = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._pose = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._eye = new THREE.Vector3();
    this._core = new THREE.Vector3();
    this._c = new THREE.Color();
    this._clock = 0;
    this._draw(0);
  }

  _park(w) {
    const a = (w.i / PER_VAULT) * Math.PI * 2;
    const lift = w.boss ? 5.2 : 3.4;
    w.pos.set(w.site.home.x + Math.cos(a) * 6, w.site.home.y + lift, w.site.home.z + Math.sin(a) * 6);
    w.vel.set(0, 0, 0);
    this._rearm(w);
    w.dead = w.flash = w.stagger = w.charge = w.recoilKick = w.aegisDown = 0;
  }

  _rearm(w) {
    w.impact.reset();
    w.hp = w.maxHp;
    w.phase = w.boss ? 1 : 0;
    w.wait = 1.65 + w.i * 0.8;
    w.locked = false;
    w.surge = w.salvo = w.primed = w.aegisDown = 0;
    w.burnT = w.burnTick = w.cryoT = w.voidT = w.arcT = 0;
    w.spread = w.role.spread;
  }

  // Temporarily destabilize a Sovereign Overlord's orbiting Aegis shields,
  // opening its chest core weakpoint for amplified critical strikes.
  destabilizeAegis(w, duration = 4.5) {
    if (!w?.boss || w.dead) return false;
    const wasUp = (w.aegisDown ?? 0) <= 0;
    w.aegisDown = Math.max(w.aegisDown ?? 0, duration);
    w.stagger = Math.max(w.stagger || 0, 0.75);
    if (wasUp) this._spawnShatter(w.plate ?? w.pos, 6, 1.15);
    this._drawDirty = true;
    this._bossDrawDirty = true;
    return wasUp;
  }

  _spawnShatter(pos, count, scale = 1) {
    if (count > 0) this._shardsActive = true;
    for (let i = 0; i < count; i++) {
      const sh = this._shards[this._shardIdx++ % SHARD_MAX];
      const a = Math.random() * Math.PI * 2;
      const spd = (4.5 + Math.random() * 6.5) * scale;
      sh.pos.copy(pos);
      sh.vel.set(Math.cos(a) * spd, 3.5 + Math.random() * 5.5, Math.sin(a) * spd);
      sh.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      sh.spin.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
      sh.size = (0.55 + Math.random() * 0.75) * scale;
      sh.life = sh.maxLife = 1.15 + Math.random() * 0.45;
    }
  }

  get activeBoss() {
    return this.members.find((w) => w.boss && !w.dead && (w.site.hostile || w.site.warned)) || null;
  }

  provoke(id) {
    const site = this.sites.find((s) => s.id === id);
    if (!site || !this.members.some((w) => w.site === site && !w.dead)) return false;
    site.cool = 0;
    if (site.hostile) return true;
    site.hostile = true;
    this.on.alert?.(site);
    return true;
  }

  get fighting() { return this.sites.some((s) => s.hostile); }

  hit(origin, dir, range, slack = 0, exclude = null, { pierce = false } = {}) {
    let best = null, bestT = range, bestCrit = false, bestCoreCrit = false, bestBlocked = null, bestPlateIndex = -1, bestPos = null;
    const eye = this._eye ?? (this._eye = new THREE.Vector3());
    const core = this._core ?? (this._core = new THREE.Vector3());
    const clock = this._clock ?? 0;
    for (const w of this.members) {
      if (w.dead || w === exclude) continue;
      let tEye = Infinity, tCore = Infinity, tBody = Infinity, tPlate = Infinity, plateIdx = -1;
      let plateHitPos = null;
      const yaw = w.yaw ?? 0;
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      const sc = w.scale ?? 1;

      // Test Sovereign Overlord's active orbiting Aegis shield plates first.
      if (!pierce && w.boss && (w.aegisDown ?? 0) <= 0) {
        const plates = overlordAegisPlates(w, clock);
        for (const p of plates) {
          const denom = dir.dot(p.normal);
          if (Math.abs(denom) < 0.14) continue;
          this._v.subVectors(p.center, origin);
          const tp = this._v.dot(p.normal) / denom;
          if (tp < 0 || tp >= range || tp >= tPlate) continue;
          const hx = origin.x + dir.x * tp - p.center.x;
          const hy = origin.y + dir.y * tp - p.center.y;
          const hz = origin.z + dir.z * tp - p.center.z;
          const r = p.radius;
          if (hx * hx + hy * hy + hz * hz <= r * r) {
            tPlate = tp;
            plateIdx = p.index;
            plateHitPos = new THREE.Vector3(origin.x + dir.x * tp, origin.y + dir.y * tp, origin.z + dir.z * tp);
          }
        }
      }

      if (dir.x * fx + dir.z * fz < 0) {
        eyePos(w, eye);
        this._v.subVectors(eye, origin);
        const eAlong = this._v.dot(dir);
        const eyeR = 0.42 * sc + Math.max(0, eAlong) * slack * 0.45;
        const perp2 = Math.max(0, this._v.lengthSq() - eAlong * eAlong);
        if (perp2 < eyeR * eyeR) {
          const half = Math.sqrt(eyeR * eyeR - perp2);
          if (eAlong + half >= 0) {
            const hit = Math.max(0, eAlong - half);
            if (hit < range) tEye = hit;
          }
        }
        // Exposed Sovereign Chest Core weakpoint during Aegis breakdown, phase surge, or stagger.
        if (w.boss && ((w.aegisDown ?? 0) > 0 || (w.surge ?? 0) > 0 || (w.stagger ?? 0) > 0)) {
          bossCorePos(w, core);
          this._v.subVectors(core, origin);
          const cAlong = this._v.dot(dir);
          const coreR = 0.56 * sc + Math.max(0, cAlong) * slack * 0.5;
          const cPerp2 = Math.max(0, this._v.lengthSq() - cAlong * cAlong);
          if (cPerp2 < coreR * coreR) {
            const half = Math.sqrt(coreR * coreR - cPerp2);
            if (cAlong + half >= 0) {
              const hit = Math.max(0, cAlong - half);
              if (hit < range) tCore = hit;
            }
          }
        }
      }
      this._v.subVectors(w.pos, origin);
      const along = this._v.dot(dir);
      const bodyR = 0.95 * sc + Math.max(0, along) * slack;
      const perp2 = Math.max(0, this._v.lengthSq() - along * along);
      if (perp2 < bodyR * bodyR) {
        const half = Math.sqrt(bodyR * bodyR - perp2);
        if (along + half >= 0) {
          const hit = Math.max(0, along - half);
          if (hit < range) tBody = hit;
        }
      }
      const tHull = Math.min(tEye, tCore, tBody);
      const blockedByPlate = tPlate < tHull;
      const t = blockedByPlate ? tPlate : tHull;
      const wSite = w.site?.id ?? '', bSite = best?.site?.id ?? '';
      const earlier = t < bestT || (t === bestT && best !== null && (wSite < bSite || (wSite === bSite && (w.i ?? 0) < (best.i ?? 0))));
      if (earlier) {
        bestT = t;
        best = w;
        if (blockedByPlate) {
          bestCrit = false;
          bestCoreCrit = false;
          bestBlocked = 'aegis';
          bestPlateIndex = plateIdx;
          bestPos = plateHitPos;
        } else {
          bestBlocked = null;
          bestPlateIndex = -1;
          bestPos = null;
          bestCoreCrit = tCore < range && tCore <= tBody && tCore <= tEye;
          bestCrit = bestCoreCrit || (tEye < range && tEye <= tBody) || w.charge > CRIT_CHARGE;
        }
      }
    }
    if (!best) return null;
    if (bestBlocked) return { warden: best, t: bestT, crit: false, blocked: bestBlocked, plateIndex: bestPlateIndex, pos: bestPos };
    return bestCoreCrit
      ? { warden: best, t: bestT, crit: true, coreCrit: true }
      : { warden: best, t: bestT, crit: bestCrit };
  }

  nearestLiving(exclude, maxDist = 18) {
    let best = null, bestD = maxDist;
    for (const w of this.members) {
      if (w === exclude || w.dead) continue;
      const d = w.pos.distanceTo(exclude.pos);
      if (d < bestD) { bestD = d; best = w; }
    }
    return best;
  }

  damage(w, n, { crit = false, dir, point } = {}) {
    if (w.dead) return;
    this.provoke(w.site.id);
    w.hp = Math.max(0, w.hp - n);
    w.flash = Math.max(w.flash, crit ? 0.18 : 0.12);
    w.impact.strike(w, n, crit, dir, point);
    if (w.boss && w.hp > 0) {
      const pct = w.hp / w.maxHp;
      const phase = pct > 0.66 ? 1 : pct > 0.33 ? 2 : 3;
      if (phase > w.phase) {
        w.phase = phase;
        w.spread = FORK;
        w.wait = 1.5;
        w.charge = w.salvo = 0;
        w.locked = false;
        w.surge = 1;
        this._spawnShatter(w.plate, 8, 1.35);
        this.on.phase?.(w, phase);
        if (phase === 3) this._launchNova(w);
      }
    }
    if (crit) {
      w.stagger = 0.28;
      if (w.charge > 0.15) {
        w.charge = 0;
        w.locked = false;
        w.wait = Math.max(w.wait, w.role.charge + 0.6);
      }
    }
    if (w.hp > 0) return;
    if (w.boss) this.nova.stop();
    w.dead = 0.001;
    this.armor.detach(w, this.members.indexOf(w));
    this._spawnShatter(w.pos, w.boss ? 12 : 6, w.boss ? 1.5 : 1);
    this.on.down?.(w);
    if (this.members.every((o) => o.site !== w.site || o.dead)) {
      w.site.hostile = false;
      w.site.cleared = true;
      this.on.cleared?.(w.site);
    }
  }

  update(dt, t, { target, exposed, visible, outdoors = true, simulate = visible }) {
    this.meshes.visible = visible;
    this._clock = t;
    if (!simulate) {
      // Returning from orbit should never resume an unseen attack.
      if (this.fighting || this.shardMesh.count || this.boltMesh.count || this.nova.active || this.members.some((w) => w.impact.age < Infinity)) this.calm();
      return;
    }
    // Paused gameplay can still be rendered. Don't lose a lock or take a hit.
    if (dt <= 0) {
      if (visible && this._drawDirty) {
        const updateBoss = this._bossDrawDirty;
        this._drawDirty = this._bossDrawDirty = false;
        this._draw(t, updateBoss);
      }
      return;
    }
    let anyActive = false;
    let bossActive = false;
    let respawned = false;
    for (const s of this.sites) {
      const away = Math.hypot(target.x - s.home.x, target.z - s.home.z);
      s.away = away;
      const wasEngaged = s.hostile || s.warned;
      if (s.hostile) {
        s.cool = exposed && away < LEASH ? 0 : s.cool + dt;
        if (s.cool > 3) {
          s.hostile = false;
          for (const w of this.members) if (w.site === s && !w.dead) this._rearm(w);
        }
      } else if (exposed && !s.cleared && away < 15 && !s.warned) {
        s.warned = true;
        this.on.warn?.(s);
      } else if (away > 40) s.warned = false;
      const active = (outdoors && away <= ACTIVE_RADIUS) || s.hostile || s.warned || wasEngaged;
      s.active = active;
      if (active) {
        anyActive = true;
        if (s.boss) bossActive = true;
      }
    }
    let anyStepped = false;
    for (const w of this.members) {
      const s = w.site;
      const hasEffect = w.impact.age < Infinity || (!w.dead && (w.flash > 0 || w.surge > 0 || w.stagger > 0 || w.recoilKick > 0));
      const returning = !w.dead && (Math.hypot(w.pos.x - s.home.x, w.pos.z - s.home.z) > PATROL_ENVELOPE || w.vel.lengthSq() > 4);
      if (s.active || hasEffect || returning) {
        anyStepped = true;
        if (s.boss) bossActive = true;
        this._step(w, dt, t, target, exposed);
      } else if (w.dead) {
        w.dead += dt;
        if (w.dead > RESPAWN && s.away > 140) {
          this._park(w);
          s.cleared = false;
          respawned = true;
          if (s.boss) bossActive = true;
        }
      }
    }
    this._stepBolts(dt, target, exposed);
    this._stepShards(dt);
    let novaRan = false;
    if (!exposed) {
      if (this.nova.active) { this.nova.stop(); novaRan = true; }
    } else if (this.nova.active) {
      novaRan = true;
      if (this.nova.step(dt, target)) this.on.hit?.(20, this.nova.origin);
    }
    if (anyActive || anyStepped || novaRan || respawned) {
      if (visible) {
        this._draw(t, bossActive || this._bossDrawDirty);
        this._drawDirty = false;
        this._bossDrawDirty = false;
      } else {
        this._drawDirty = true;
        if (bossActive) this._bossDrawDirty = true;
      }
    } else if (visible && this._drawDirty) {
      this._draw(t, this._bossDrawDirty);
      this._drawDirty = false;
      this._bossDrawDirty = false;
    }
  }

  _launchNova(w) {
    this.nova.launch(w);
    this.on.nova?.(this.nova.origin);
  }

  _step(w, dt, t, target, exposed) {
    const s = w.site;
    w.impact.step(dt, w.dead, this.surfaceAt);
    if (w.dead) {
      w.dead += dt;
      if (w.dead > RESPAWN && Math.hypot(target.x - s.home.x, target.z - s.home.z) > 140) { this._park(w); s.cleared = false; }
      return;
    }
    w.flash = Math.max(0, w.flash - dt);
    w.surge = Math.max(0, w.surge - dt * 1.3);
    w.stagger = Math.max(0, w.stagger - dt);
    w.recoilKick = Math.max(0, w.recoilKick - dt * 4.5);
    if ((w.aegisDown || 0) > 0) w.aegisDown = Math.max(0, w.aegisDown - dt);
    if ((w.cryoT || 0) > 0) w.cryoT = Math.max(0, w.cryoT - dt);
    if ((w.voidT || 0) > 0) w.voidT = Math.max(0, w.voidT - dt);
    if ((w.arcT || 0) > 0) w.arcT = Math.max(0, w.arcT - dt);
    if ((w.burnT || 0) > 0) {
      w.burnT = Math.max(0, w.burnT - dt);
      w.burnTick = (w.burnTick || 0) + dt;
      if (w.burnTick >= 0.6) {
        w.burnTick -= 0.6;
        this.damage(w, 6, { crit: false });
        this.on.burn?.(w, 6);
        if (w.dead) return;
      }
    }
    const cryoMul = (w.cryoT || 0) > 0 ? 0.55 : 1;
    const fight = s.hostile && exposed, phase = (w.i / PER_VAULT) * Math.PI * 2;
    const primedBoost = (w.primed ?? 0) > 0 ? 5.2 : 0;
    w.gyroAngle = (w.gyroAngle + dt * cryoMul * ((fight ? 2.4 + w.charge * 6.5 : 0.9) + primedBoost)) % (Math.PI * 2);

    const role = w.role;
    const goal = this._v;
    if (fight) {
      const a = phase + t * (role.orbit + (w.phase >= 2 ? 0.18 : 0)) + Math.sin(t * 0.7 + w.i * 2) * 0.5;
      const r = w.phase >= 2 ? 13.5 : role.distance;
      const h = role.altitude + Math.sin(t * 1.7 + w.i) * 0.8;
      goal.set(target.x + Math.cos(a) * r, target.y + h, target.z + Math.sin(a) * r);
    } else {
      const a = phase + t * 0.22;
      goal.set(s.home.x + Math.cos(a) * 6, s.home.y + (w.boss ? 5.2 : 3.4) + Math.sin(t * 0.9 + w.i * 2) * 0.35, s.home.z + Math.sin(a) * 6);
    }
    goal.sub(w.pos);
    const far = goal.length();
    const speed = (fight ? (role === TALON ? 16 : 13) : 7) * cryoMul;
    goal.multiplyScalar(Math.min(speed, far * 1.6) / Math.max(far, 1e-3));
    // A Lancer must brake to line up its long shot. Talons keep strafing
    // until the lock, then kick away from their victim using the recoil.
    const braked = w.locked || (role === LANCER && w.charge > 0);
    if (braked) goal.setScalar(0);
    w.vel.lerp(goal, damp(0, 1, braked ? 9 : 3, dt));
    w.pos.addScaledVector(w.vel, dt);
    w.pos.y = Math.max(w.pos.y, this.surfaceAt(w.pos.x, w.pos.z) + (w.boss ? 2.6 : 1.7));
    const look = w.locked ? w.aim : target;
    const yaw = fight || s.warned ? Math.atan2(look.x - w.pos.x, look.z - w.pos.z) : Math.atan2(w.vel.x, w.vel.z);
    w.yaw += Math.atan2(Math.sin(yaw - w.yaw), Math.cos(yaw - w.yaw)) * Math.min(1, dt * 6);
    if (!fight || s.cool > 0) {
      w.charge = 0;
      w.locked = false;
      w.wait = Math.max(w.wait, role.charge);
      return;
    }

    w.wait -= dt * cryoMul;
    if (w.wait > role.charge) return;
    if (!w.locked) {
      w.aim.copy(target);
      if (role === ANCHOR) w.aim.y = this.surfaceAt(target.x, target.z);
      else w.aim.y += 1.1;
    }
    if (w.pos.distanceTo(w.aim) > role.reach || !this._sees(w.pos, w.aim)) {
      w.wait = role.charge;
      w.charge = 0;
      w.locked = false;
      return;
    }
    w.charge = clamp(1 - w.wait / role.charge, 0, 1);
    w.locked = w.wait <= role.lock;
    if (w.wait > 0) return;
    w.wait = role.cycle - (w.phase >= 2 ? 0.44 : 0);
    w.charge = 0;
    w.locked = false;
    w.recoilKick = 1;
    if (role === ANCHOR) {
      this.on.shot?.(w.aim, false);
      if (Math.hypot(target.x - w.aim.x, target.z - w.aim.z) < STRIKE_RADIUS && Math.abs(target.y - w.aim.y) < 3.5) {
        this.on.hit?.(role.damage, w.aim, w.pos);
      }
      return;
    }
    this._volley(w);
    if (role === TALON) {
      w.vel.x -= Math.sin(w.yaw) * 11;
      w.vel.z -= Math.cos(w.yaw) * 11;
    }
    if (w.phase >= 2) {
      // The first fan leaves a safe centre, the next fires down that lane.
      w.salvo++;
      w.spread = w.salvo % 2 ? OVERLORD.spread : FORK;
      if (w.phase === 3 && w.salvo % 2 === 0) this._launchNova(w);
    }
  }

  _volley(w) {
    // Launch from the last rendered lock line. The barrel recoils on this
    // very frame and the next line will start from the opposite wing.
    const muzzle = w.muzzle;
    const base = this._dir.subVectors(w.aim, muzzle).normalize();
    for (const angle of w.spread) {
      const b = this.bolts.find((o) => o.life <= 0);
      if (!b) break;
      b.life = 3.2;
      b.source = w;
      b.pos.copy(muzzle);
      b.vel.copy(base).applyAxisAngle(UP, angle).multiplyScalar(w.role.speed);
    }
    this.on.shot?.(muzzle, w.boss);
    w.barrelSide = -w.barrelSide;
  }

  _sees(from, to) {
    for (let k = 1; k < 8; k++) {
      const u = k / 8, x = from.x + (to.x - from.x) * u, z = from.z + (to.z - from.z) * u;
      if (this.surfaceAt(x, z) > from.y + (to.y - from.y) * u) return false;
    }
    return true;
  }

  _stepBolts(dt, target, exposed) {
    let n = 0;
    for (const b of this.bolts) {
      if (b.life <= 0) continue;
      if (!b.source.site.hostile) { b.life = 0; continue; }
      // Clip the whole segment to solid cover before stepping across terrain
      // and the suit. A thin plate can sit between two Lancer samples.
      const role = b.source.role;
      const range = Math.min(dt, b.life) * b.vel.length();
      this._dir.copy(b.vel).normalize();
      const cover = this.on.cover?.(b.pos, this._dir, range);
      const travel = cover?.t ?? range;
      const steps = Math.max(1, Math.ceil(travel / 0.45));
      b.life -= dt;
      for (let j = 0; j < steps; j++) {
        b.pos.addScaledVector(this._dir, travel / steps);
        if (this.surfaceAt(b.pos.x, b.pos.z) > b.pos.y) { b.life = 0; break; }
        if (exposed && travel > 0 && Math.hypot(b.pos.x - target.x, b.pos.z - target.z) < 0.75 && b.pos.y > target.y - 0.2 && b.pos.y < target.y + 2.1) {
          b.life = 0;
          this.on.hit?.(role.damage, b.pos, b.source?.pos ?? b.pos);
          break;
        }
        if (cover && j === steps - 1) {
          b.life = 0;
          this.on.impact?.(b.pos, cover.obstacle, this._dir);
        }
      }
      if (b.life <= 0) continue;
      this._q.setFromUnitVectors(UP, this._dir);
      this.boltMesh.setColorAt(n, b.source.color);
      this._s.set(1, role === LANCER ? 2.8 : 1, 1);
      this.boltMesh.setMatrixAt(n++, this._m.compose(b.pos, this._q, this._s));
    }
    this.boltMesh.count = n;
    if (n) {
      this.boltMesh.instanceMatrix.needsUpdate = true;
      this.boltMesh.instanceColor.needsUpdate = true;
    }
  }

  _stepShards(dt) {
    if (!this._shardsActive && this.shardMesh.count === 0) return;
    let any = false;
    for (let i = 0; i < SHARD_MAX; i++) {
      const sh = this._shards[i];
      if (sh.life > 0) {
        any = true;
        sh.life = Math.max(0, sh.life - dt);
        sh.vel.y -= 14 * dt;
        sh.pos.addScaledVector(sh.vel, dt);
        const floor = this.surfaceAt(sh.pos.x, sh.pos.z) + 0.12;
        if (sh.pos.y < floor) { sh.pos.y = floor; sh.vel.y *= -0.35; sh.vel.x *= 0.7; sh.vel.z *= 0.7; }
        sh.rot.addScaledVector(sh.spin, dt);
        const sc = sh.size * clamp((sh.life / sh.maxLife) * 2.2, 0, 1);
        this._q.setFromEuler(this._e.set(sh.rot.x, sh.rot.y, sh.rot.z));
        this.shardMesh.setMatrixAt(i, this._m.compose(sh.pos, this._q, this._s.setScalar(sc)));
      } else {
        this.shardMesh.setMatrixAt(i, ZERO);
      }
    }
    this.shardMesh.count = any ? SHARD_MAX : 0;
    this._shardsActive = any;
    if (any) this.shardMesh.instanceMatrix.needsUpdate = true;
  }

  _draw(t, updateBoss = true) {
    this.armor.draw(this.members, CLEAR);
    let teleN = 0;
    let bossIdx = 0;
    this.members.forEach((w, i) => {
      w.field?.draw(w, this.surfaceAt, t);
      const home = w.site.home;
      const drop = clamp(w.dead * 1.8, 0, 1);
      const dialY = home.y + (w.site.boss ? 9.8 : 7.2) - drop * 1.25 + 0.15 * Math.sin(t * 1.8 + w.i);
      const spin = t * 0.19 + w.i * Math.PI * 2 / PER_VAULT;
      this.dial.setMatrixAt(i, this._m.makeRotationY(spin).setPosition(home.x, dialY, home.z));
      this._c.copy(w.dead ? CLEAR : w.site.hostile ? HOSTILE : w.color);
      if (!w.dead) this._c.multiplyScalar(0.8 + w.charge + 2 * w.recoilKick);
      this.dial.setColorAt(i, this._c);
      const sc = w.dead ? 0 : (w.scale ?? 1);
      const { dir, kick, side } = w.impact;
      const pose = this._pose.copy(w.pos).addScaledVector(dir, kick * 0.18 * sc);
      const recoil = w.stagger > 0 ? -w.stagger * 1.4 : -w.recoilKick * 0.22 - kick * 0.14;
      const damageWobble = !w.dead && w.hp < (w.maxHp ?? WARDEN_HP) * 0.5 ? Math.sin(t * 24 + i) * 0.08 : 0;
      const roll = Math.sin(t * 1.3 + i) * 0.08 + damageWobble - side * kick * 0.23;
      this._e.set(clamp(w.vel.length() * 0.02, 0, 0.3) + recoil, w.yaw + side * kick * 0.19, roll);
      this._q.setFromEuler(this._e);
      this._m.compose(pose, this._q, this._s.setScalar(sc));
      this.body.setMatrixAt(i, this._m);

      // Distinct silhouettes from the same articulated parts: broad Anchor,
      // swept Talon wings and a tall Lancer with a vertical sighting halo.
      this._q2.copy(this._q);
      if (w.role === LANCER) this._q2.multiply(this._q3.setFromEuler(this._e2.set(Math.PI / 2, 0, 0)));
      this._q2.multiply(this._q3.setFromAxisAngle(UP, w.gyroAngle));
      this.trim.setMatrixAt(i, this._m.compose(pose, this._q2, this._s.setScalar(sc)));

      if (!w.dead) {
        // A shot on one flank kicks that plate wider than its partner.
        const flare = w.site.hostile ? 0.34 + w.charge * 0.28 : w.site.warned ? 0.16 : -0.14;
        if (w.role === TALON) this._s.set(1.48, 0.72, 1.22);
        else if (w.role === LANCER) this._s.set(0.9, 1.85, 1.48);
        else if (w.role === ANCHOR) this._s.set(1.19, 1.6, 0.89);
        else this._s.setScalar(sc);
        this._q2.copy(this._q).multiply(this._q3.setFromEuler(this._e2.set(0, 0, -flare - kick * (1 - side) * 0.36)));
        this.wingL.setMatrixAt(i, this._m.compose(pose, this._q2, this._s));
        if (w.barrelSide === -1) w.muzzle.set(-0.56, -0.28, 1.06).applyMatrix4(this._m);
        this._q2.copy(this._q).multiply(this._q3.setFromEuler(this._e2.set(0, 0, flare + kick * (1 + side) * 0.36)));
        this.wingR.setMatrixAt(i, this._m.compose(pose, this._q2, this._s));
        if (w.barrelSide === 1) w.muzzle.set(0.56, -0.28, 1.06).applyMatrix4(this._m);
      }
      const heat = Math.max(0, 1 - w.impact.age * 8);
      this.wingL.setColorAt(i, this._c.copy(w.color).lerp(FLASH_HOT, heat * (0.5 - 0.45 * side)));
      this.wingR.setColorAt(i, this._c.copy(w.color).lerp(FLASH_HOT, heat * (0.5 + 0.45 * side)));

      // Gold marks the exact window when even a hull hit can interrupt.
      const primed = (w.primed ?? 0) > 0;
      this._m.compose(pose, this._q, this._s.setScalar(sc * (1 + w.charge * 0.22 + (primed ? Math.sin(t * 16) * 0.14 : 0))));
      this.eye.setMatrixAt(i, this._m);
      const eyeBase = w.flash > 0 ? FLASH_HOT
        : primed && Math.sin(t * 14) > 0 ? CALM
          : w.charge > CRIT_CHARGE ? CRIT_GOLD
            : w.site.hostile ? HOSTILE : w.site.warned ? WARY : w.boss ? BOSS_EYE : CALM;
      this.eye.setColorAt(i, this._c.copy(eyeBase).multiplyScalar(w.flash > 0 ? 1.8 : primed ? 1.65 : 1 + w.charge * 0.9));

      // Lock lines trace the same trajectories as the upcoming volley.
      if (!w.dead && w.site.hostile && w.charge > 0.22) {
        const from = w.field ? eyePos(w, this._eye) : w.muzzle;
        const len = w.aim.distanceTo(from);
        const width = w.locked ? 1.38 : 0.68;
        if (len > 0.1) for (const angle of w.spread) {
          this._dir.subVectors(w.aim, from).normalize().applyAxisAngle(UP, angle);
          this._q2.setFromUnitVectors(UP, this._dir);
          this.telegraph.setColorAt(teleN, w.locked ? HOSTILE : w.color);
          this.telegraph.setMatrixAt(teleN++, this._m.compose(from, this._q2, this._s.set(width, len, width)));
        }
      }

      // Sovereign Overlord dual-armillary crown + open energy-framed Aegis shields + exposed chest core!
      if (w.boss && this.bossCrown && this.bossShields) {
        if (updateBoss) {
          // The crown opens when a plate breaks and the remaining shields
          // swing out in tandem before settling back in their new formation.
          const surge = Math.sin(Math.PI * w.surge);
          const bSc = sc * (1 + surge * 0.52);
          this._q2.setFromEuler(this._e.set(t * 0.75, w.yaw - t * 1.15, t * 0.45));
          this.bossCrown.setMatrixAt(bossIdx, this._m.compose(pose, this._q2, this._s.setScalar(bSc)));
          const shieldsLeft = w.dead || (w.aegisDown ?? 0) > 0 ? 0 : 4 - w.phase;
          if (this.bossCore) {
            const coreExposed = (w.aegisDown ?? 0) > 0 || (w.surge ?? 0) > 0 || (w.stagger ?? 0) > 0;
            const corePulse = sc * (0.7 + (w.phase - 1) * 0.25 + Math.sin(t * 10) * 0.18 + surge * 0.38 + (coreExposed ? 0.22 : 0));
            this.bossCore.setColorAt(bossIdx, this._c.copy(coreExposed ? CALM : w.phase === 3 ? HOSTILE : BOSS_EYE).lerp(FLASH_HOT, surge));
            this.bossCore.instanceColor.needsUpdate = true;
            this._v.set(pose.x + Math.sin(w.yaw) * 0.55 * sc, pose.y - 0.58 * sc, pose.z + Math.cos(w.yaw) * 0.55 * sc);
            this._q2.setFromEuler(this._e.set(t * 1.6, w.yaw + t * 2.2, 0));
            this.bossCore.setMatrixAt(bossIdx, this._m.compose(this._v, this._q2, this._s.setScalar(corePulse)));
          }
          for (let k = 0; k < 3; k++) {
            const idx = bossIdx * 3 + k;
            if (k >= shieldsLeft) {
              this.bossShields.setMatrixAt(idx, ZERO);
              this.bossPanes?.setMatrixAt(idx, ZERO);
            } else {
              const ang = t * (0.9 + w.phase * 0.45) + (k / shieldsLeft) * Math.PI * 2;
              const orbitR = (2.75 + surge * 1.15) * sc;
              this._v.set(w.pos.x + Math.sin(ang) * orbitR, w.pos.y - 0.35 * sc + Math.sin(t * 2.4 + k * 2) * 0.22, w.pos.z + Math.cos(ang) * orbitR);
              if (k === shieldsLeft - 1) w.plate.copy(this._v);
              this._q2.setFromEuler(this._e.set(-0.28, ang, 0));
              this._m.compose(this._v, this._q2, this._s.setScalar(sc * 0.74));
              this.bossShields.setMatrixAt(idx, this._m);
              this.bossPanes?.setMatrixAt(idx, this._m);
            }
          }
        }
        bossIdx++;
      }
    });
    this.telegraph.count = teleN;
    if (teleN) {
      this.telegraph.instanceMatrix.needsUpdate = true;
      this.telegraph.instanceColor.needsUpdate = true;
    }
    for (const m of [this.body, this.trim, this.wingL, this.wingR, this.eye, this.dial]) m.instanceMatrix.needsUpdate = true;
    this.dial.instanceColor.needsUpdate = true;
    this.wingL.instanceColor.needsUpdate = this.wingR.instanceColor.needsUpdate = true;
    this.eye.instanceColor.needsUpdate = true;
    if (updateBoss && this.bossCrown) {
      this.bossCrown.instanceMatrix.needsUpdate = true;
      this.bossShields.instanceMatrix.needsUpdate = true;
      if (this.bossPanes) this.bossPanes.instanceMatrix.needsUpdate = true;
      if (this.bossCore) this.bossCore.instanceMatrix.needsUpdate = true;
    }
  }

  calm() {
    for (const s of this.sites) { s.hostile = s.warned = false; s.cool = 0; }
    for (const w of this.members) {
      if (!w.dead) this._park(w);
      else w.impact.reset();
    }
    for (const b of this.bolts) b.life = 0;
    for (const sh of this._shards) sh.life = 0;
    this.shardMesh.count = 0;
    this._shardsActive = false;
    this._drawDirty = false;
    this._bossDrawDirty = false;
    this.nova.stop();
    this.boltMesh.count = 0;
    this._draw(0);
  }

  reset() {
    for (const s of this.sites) s.cleared = false;
    for (const w of this.members) this._park(w);
    this.calm();
  }
  get pristine() { return !this.fighting && this.members.every((w) => !w.dead && w.hp === (w.maxHp ?? WARDEN_HP)) && this.sites.every((s) => !s.cleared); }
}
