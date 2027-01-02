// Split-Fiction-inspired Real-Time Dual-Polarity Reality Shifter &
// 3 Monumental Vertical Harmonic Phase Sanctuaries on Serath.
// Press V (or Quick-Wheel) anytime to snap between:
//   - SOLAR MATERIA (warm gold): +18% weapon & lance power, solidifies Solar bridges
//   - VOID ASTRAL (amethyst): 0.78× low-gravity glide & +22% air velocity, solidifies Void bridges
// Shifting polarity within 0.38 s of incoming hostile fire triggers a PHASE PARRY
// (+20 Shield, 60% damage reduction, Style Rank boost).
// Each Phase Sanctuary ascends 5 alternating Solar/Void hard-light platforms
// whose `.active` collision flags literally materialize/dematerialize live
// inside Controls, culminating in an interactive Summit Equinox Beacon!
// 0 dynamic lights (Builder asyncInk static stone + layer-1 phase hard-light).
import * as THREE from 'three';
import { Builder } from './builder.js';
import { clamp } from './util.js';
import { PHASE_SANCTUM_SITES } from './worldData.js';

export { PHASE_SANCTUM_SITES };

export const POLARITIES = Object.freeze({
  solar: Object.freeze({
    id: 'solar',
    name: 'SOLAR MATERIA',
    short: 'SOLAR',
    color: '#ffcf66',
    hex: 0xffcf66,
    accentHex: 0xff8a42,
    dmgMul: 1.18,
    vsOppositeMul: 1.25,
    gravityMul: 1.0,
    airBoostMul: 1.0,
    perk: '+18% Blaster/Lance · Solidifies Solar Bridges',
  }),
  void: Object.freeze({
    id: 'void',
    name: 'VOID ASTRAL',
    short: 'VOID',
    color: '#d49bff',
    hex: 0xd49bff,
    accentHex: 0x7ef6ff,
    dmgMul: 1.0,
    vsOppositeMul: 1.25,
    gravityMul: 0.78,
    airBoostMul: 1.22,
    perk: '0.78× Low-G Glide · +22% Air Boost · Solidifies Void Bridges',
  }),
});

export const PHASE_SHIFT_COOLDOWN = 0.45;
export const PHASE_PARRY_WINDOW = 0.38;
const COL_CLAIMED = 0x7fffe0;

export class PhaseShiftSystem {
  constructor(scene, { mats = null, ground = () => 0 } = {}) {
    this.scene = scene;
    this.ground = ground;
    this.group = new THREE.Group();
    this.obstacles = [];
    this.sanctums = [];
    this._platforms = [];
    this._disposables = [];

    this.polarity = 'solar';
    this.shiftCooldown = 0;
    this.parryTimer = 0;
    this.shiftFlash = 0;
    this.parryCount = 0;
    this._burstAge = -1;

    const b = new Builder({ asyncInk: true });
    const darkMat = mats?.shipHullDark || mats?.panelDark || new THREE.MeshBasicMaterial({ color: 0x241c2e });
    const rockMat = mats?.rock || mats?.wall || new THREE.MeshBasicMaterial({ color: 0x524468 });
    const hullMat = mats?.hull || new THREE.MeshBasicMaterial({ color: 0xe6e0f0 });
    if (!mats?.shipHullDark && !mats?.panelDark) this._disposables.push(darkMat);
    if (!mats?.rock && !mats?.wall) this._disposables.push(rockMat);
    if (!mats?.hull) this._disposables.push(hullMat);

    const platGeo = new THREE.CylinderGeometry(3.1, 2.75, 0.44, 6);
    const platRingGeo = new THREE.TorusGeometry(3.2, 0.095, 6, 24);
    platRingGeo.rotateX(Math.PI / 2);
    const crystalGeo = new THREE.OctahedronGeometry(0.95, 0);
    const crownGeo = new THREE.TorusGeometry(2.05, 0.09, 6, 24);
    const beamGeo = new THREE.CylinderGeometry(0.24, 0.9, 54, 8, 1, true);
    this._disposables.push(platGeo, platRingGeo, crystalGeo, crownGeo, beamGeo);

    for (let s = 0; s < PHASE_SANCTUM_SITES.length; s++) {
      const site = PHASE_SANCTUM_SITES[s];
      const gy = ground(site.x, site.z);
      const summitY = gy + 19.6;

      // Ground basalt entry plinth + 3 canted outer monolith fins
      b.cyl(5.2, 6.2, 0.52, 6, darkMat, site.x, gy + 0.26, site.z);
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + s * 0.5;
        const mx = site.x + Math.cos(a) * 11.2;
        const mz = site.z + Math.sin(a) * 11.2;
        const mgy = ground(mx, mz);
        b.box(1.5, 11.5, 1.3, rockMat, mx, mgy + 5.6, mz, { rotY: -a, rotZ: 0.11 });
        this.obstacles.push({
          x: mx, z: mz, r: 1.25, y0: mgy - 0.5, y1: mgy + 11.5, zone: 'outdoors', surface: 'hull',
        });
      }

      // Permanent solid Summit Altar at y + 19.6 m
      b.cyl(4.6, 3.8, 0.85, 6, darkMat, site.x, summitY - 0.42, site.z);
      b.cyl(4.0, 4.1, 0.2, 6, hullMat, site.x, summitY + 0.08, site.z);
      const summitObstacle = {
        x: site.x,
        z: site.z,
        r: 4.5,
        y0: summitY - 1.4,
        y1: summitY + 0.2,
        zone: 'outdoors',
        surface: 'deck',
        active: true,
      };
      this.obstacles.push(summitObstacle);

      // 5 Ascending alternating Solar / Void hard-light phase platforms spiraling to summit
      const platforms = [];
      for (let i = 0; i < 5; i++) {
        const pol = (i + (site.startPolarity === 'void' ? 1 : 0)) % 2 === 0 ? 'solar' : 'void';
        const pSpec = POLARITIES[pol];
        const angle = (i / 5) * Math.PI * 1.85 + s * 0.7;
        const radius = 8.4 - i * 0.42;
        const px = site.x + Math.cos(angle) * radius;
        const pz = site.z + Math.sin(angle) * radius;
        const py = gy + 3.4 + i * 3.45;

        const deckMat = new THREE.MeshBasicMaterial({
          color: pSpec.hex,
          transparent: true,
          opacity: 0.92,
          wireframe: false,
          fog: false,
        });
        const ringMat = new THREE.MeshBasicMaterial({
          color: pSpec.accentHex,
          transparent: true,
          opacity: 0.9,
          fog: false,
        });
        this._disposables.push(deckMat, ringMat);

        const mesh = new THREE.Mesh(platGeo, deckMat);
        mesh.position.set(px, py - 0.22, pz);
        mesh.layers.set(1);

        const ring = new THREE.Mesh(platRingGeo, ringMat);
        ring.position.set(px, py + 0.04, pz);
        ring.layers.set(1);
        this.group.add(mesh, ring);

        const obstacle = {
          x: px,
          z: pz,
          r: 3.1,
          y0: py - 0.85,
          y1: py + 0.06,
          zone: 'outdoors',
          surface: 'deck',
          phasePolarity: pol,
          active: pol === this.polarity,
        };
        this.obstacles.push(obstacle);

        const rec = {
          index: i,
          polarity: pol,
          pos: new THREE.Vector3(px, py, pz),
          mesh,
          ring,
          deckMat,
          ringMat,
          obstacle,
        };
        platforms.push(rec);
        this._platforms.push(rec);
      }

      // Summit Interactive Equinox Beacon (Layer 1 emissive)
      const beaconGroup = new THREE.Group();
      beaconGroup.position.set(site.x, summitY + 2.35, site.z);
      const coreMat = new THREE.MeshBasicMaterial({ color: site.hex, fog: false });
      const crownMat = new THREE.MeshBasicMaterial({ color: site.accentHex, transparent: true, opacity: 0.85, fog: false });
      const beamMat = new THREE.MeshBasicMaterial({
        color: site.hex,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      this._disposables.push(coreMat, crownMat, beamMat);

      const crystal = new THREE.Mesh(crystalGeo, coreMat);
      crystal.scale.set(0.8, 1.55, 0.8);
      const crownA = new THREE.Mesh(crownGeo, crownMat);
      const crownB = new THREE.Mesh(crownGeo, coreMat);
      crownB.rotation.y = Math.PI / 2;
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.y = 26;
      beaconGroup.add(crystal, crownA, crownB, beam);
      beaconGroup.traverse((o) => o.layers.set(1));
      this.group.add(beaconGroup);

      this.sanctums.push({
        ...site,
        gy,
        summitY,
        summitObstacle,
        platforms,
        beaconGroup,
        crystal,
        crownA,
        crownB,
        coreMat,
        crownMat,
        beamMat,
        interactPos: new THREE.Vector3(site.x, summitY + 2.1, site.z),
        landingPos: new THREE.Vector3(site.x + 2.4, summitY + 0.35, site.z),
        claimed: false,
      });
    }

    this._staticGroup = b.finish(this.group);

    // Pooled Claim / Phase-Burst Shockwave Ring
    const burstGeo = new THREE.RingGeometry(0.75, 1.0, 36);
    burstGeo.rotateX(-Math.PI / 2);
    this._burstMat = new THREE.MeshBasicMaterial({
      color: COL_CLAIMED,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this._burstRing = new THREE.Mesh(burstGeo, this._burstMat);
    this._burstRing.layers.set(1);
    this._burstRing.visible = false;
    this.group.add(this._burstRing);
    this._disposables.push(burstGeo, this._burstMat);

    this._applyPlatformStates();
    scene?.add(this.group);
  }

  get spec() {
    return POLARITIES[this.polarity];
  }

  get claimedCount() {
    let n = 0;
    for (const s of this.sanctums) if (s.claimed) n++;
    return n;
  }

  _applyPlatformStates() {
    for (let i = 0; i < this._platforms.length; i++) {
      const p = this._platforms[i];
      const solid = p.polarity === this.polarity;
      p.obstacle.active = solid;
      p.deckMat.wireframe = !solid;
      p.deckMat.opacity = solid ? 0.88 : 0.16;
      p.ringMat.opacity = solid ? 0.92 : 0.2;
    }
  }

  toggle(preferred = null, { force = false } = {}) {
    if (!force && this.shiftCooldown > 0) return null;
    const next = preferred && Object.hasOwn(POLARITIES, preferred)
      ? preferred
      : (this.polarity === 'solar' ? 'void' : 'solar');
    if (next === this.polarity && !force) return null;
    this.polarity = next;
    this.shiftCooldown = force ? 0 : PHASE_SHIFT_COOLDOWN;
    this.parryTimer = PHASE_PARRY_WINDOW;
    this.shiftFlash = 1.0;
    this._applyPlatformStates();
    return { polarity: this.polarity, spec: this.spec };
  }

  checkParry() {
    if (this.parryTimer <= 0) return null;
    this.parryTimer = 0;
    this.parryCount += 1;
    this.shiftFlash = Math.max(this.shiftFlash, 0.95);
    return { parried: true, shieldGain: 20, dmgMul: 0.4, polarity: this.polarity };
  }

  combatModifiers() {
    const s = this.spec;
    const sanctumBonus = 1 + this.claimedCount * 0.04;
    return {
      polarity: this.polarity,
      spec: s,
      dmgMul: s.dmgMul * sanctumBonus,
      vsOppositeMul: s.vsOppositeMul,
      gravityMul: s.gravityMul,
      airBoostMul: s.airBoostMul,
      parryActive: this.parryTimer > 0,
    };
  }

  // Idempotent Codex sync with zero fanfare (turns off as well as on).
  syncClaimed(ids) {
    const set = ids instanceof Set ? ids : new Set(Array.isArray(ids) ? ids : []);
    for (const s of this.sanctums) {
      const on = set.has(s.id);
      s.claimed = on;
      s.coreMat.color.setHex(on ? COL_CLAIMED : s.hex);
      s.crownMat.color.setHex(on ? s.hex : s.accentHex);
      s.beamMat.color.setHex(on ? COL_CLAIMED : s.hex);
      s.beamMat.opacity = on ? 0.25 : 0.14;
    }
  }

  claim(sanctumOrId) {
    const sanctum = typeof sanctumOrId === 'string'
      ? this.sanctums.find((s) => s.id === sanctumOrId)
      : sanctumOrId;
    if (!sanctum) return null;
    const firstTime = !sanctum.claimed;
    sanctum.claimed = true;
    sanctum.coreMat.color.setHex(COL_CLAIMED);
    sanctum.crownMat.color.setHex(sanctum.hex);
    sanctum.beamMat.color.setHex(COL_CLAIMED);
    sanctum.beamMat.opacity = 0.25;

    this._burstRing.position.set(sanctum.x, sanctum.summitY + 0.5, sanctum.z);
    this._burstRing.scale.setScalar(1);
    this._burstRing.visible = true;
    this._burstAge = 0;

    return { sanctum, firstTime, reward: sanctum.reward };
  }

  update(dt, t, { visible = true } = {}) {
    this.group.visible = visible;
    const step = clamp(dt || 0, 0, 0.1);
    if (this.shiftCooldown > 0) this.shiftCooldown = Math.max(0, this.shiftCooldown - step);
    if (this.parryTimer > 0) this.parryTimer = Math.max(0, this.parryTimer - step);
    if (this.shiftFlash > 0) this.shiftFlash = Math.max(0, this.shiftFlash - step * 2.6);
    if (!visible) return;

    for (let i = 0; i < this.sanctums.length; i++) {
      const s = this.sanctums[i];
      const spin = s.claimed ? 1.65 : 0.9;
      s.crystal.rotation.y = t * spin + i;
      s.crystal.position.y = Math.sin(t * 2.6 + i) * 0.22;
      s.crownA.rotation.set(t * 0.75 * spin, t * 0.95 * spin, 0.3);
      s.crownB.rotation.set(-t * 0.65 * spin, t * 0.8 * spin, -0.35);
    }

    for (let i = 0; i < this._platforms.length; i++) {
      const p = this._platforms[i];
      p.ring.rotation.z = t * (p.obstacle.active ? 0.9 : 0.25) * (p.polarity === 'solar' ? 1 : -1);
    }

    if (this._burstAge >= 0 && step > 0) {
      this._burstAge += step;
      const u = clamp(this._burstAge / 0.9, 0, 1);
      this._burstRing.scale.setScalar(1 + (1 - (1 - u) ** 2.5) * 20);
      this._burstMat.opacity = (1 - u) * (1 - u) * 0.85;
      if (u >= 1) {
        this._burstAge = -1;
        this._burstRing.visible = false;
      }
    }
  }

  dispose() {
    this.group.parent?.remove(this.group);
    this._staticGroup?.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    for (const d of this._disposables) d?.dispose?.();
    this._disposables.length = 0;
  }
}
