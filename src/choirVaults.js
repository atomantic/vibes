// No Man's Sky / Borderlands 4 / Split Fiction-inspired First Choir Resonance
// Vault Sanctuaries on Serath: three open-air ancient reliquary arenas crowned
// with 3 outer Harmonic Lock Pylons. Cracking all 3 pylons (matching polarity
// deals 2x resonance damage) unseals the Vault Core for high-tier salvage,
// permanent Fast-Travel, the 11th Kestrel Trophy Relic, and a reusable
// Harmonic Overcharge Shrine (+25% Action Skill, 100% RAM, 100% Suit Shield).
import * as THREE from 'three';
import { Builder } from './builder.js';
import { clamp } from './util.js';
import { CHOIR_VAULT_SITES } from './worldData.js';

export { CHOIR_VAULT_SITES };

export const VAULT_PYLON_HP = 75;
export const VAULT_PYLON_RADIUS = 1.9;
export const VAULT_OVERCHARGE_RADIUS = 8.5;
export const VAULT_OVERCHARGE_COOLDOWN = 25;

const POLARITY_HEX = Object.freeze({
  solar: 0xffb84d,
  cryo: 0x7ce8ff,
  void: 0xd49bff,
  arc: 0x64f0ff,
});
const COL_UNSEALED = 0x7fffe0;
const COL_GOLD = 0xffe488;

export class ChoirVaultNetwork {
  constructor(scene, { mats = null, ground = () => 0, onPylonCrack = null, onUnseal = null } = {}) {
    this.ground = ground;
    this.onPylonCrack = onPylonCrack;
    this.onUnseal = onUnseal;
    this.group = new THREE.Group();
    this.obstacles = [];
    this.vaults = [];
    this._burstAge = -1;
    this._oc = new THREE.Vector3();

    const b = new Builder();
    const darkMat = mats?.shipHullDark || mats?.hullDark || new THREE.MeshBasicMaterial({ color: 0x241c2e });
    const rockMat = mats?.rock || mats?.hull || new THREE.MeshBasicMaterial({ color: 0x56466b });
    const hullMat = mats?.hull || new THREE.MeshBasicMaterial({ color: 0xe6e0f0 });
    const frameMat = mats?.frame || new THREE.MeshBasicMaterial({ color: 0x62587a });

    const coreGemGeo = new THREE.OctahedronGeometry(1.15, 0);
    const coreRingGeo = new THREE.TorusGeometry(2.75, 0.12, 6, 32);
    const coreOuterGeo = new THREE.TorusGeometry(3.65, 0.08, 6, 36);
    const pylonGemGeo = new THREE.OctahedronGeometry(0.76, 0);
    const pylonHaloGeo = new THREE.TorusGeometry(1.32, 0.075, 6, 20);
    const skyBeamGeo = new THREE.CylinderGeometry(0.32, 1.25, 58, 10, 1, true);

    for (let vi = 0; vi < CHOIR_VAULT_SITES.length; vi++) {
      const site = CHOIR_VAULT_SITES[vi];
      const gy = ground(site.x, site.z);

      // Merged static Moebius hexagonal sanctuary plaza + central reliquary plinth
      b.cyl(6.2, 7.1, 0.44, 6, darkMat, site.x, gy + 0.18, site.z);
      b.cyl(4.4, 5.0, 0.36, 6, hullMat, site.x, gy + 0.52, site.z);
      b.cyl(1.8, 2.3, 0.88, 6, frameMat, site.x, gy + 1.04, site.z);
      this.obstacles.push({ x: site.x, z: site.z, r: 2.25, y0: gy - 1, y1: gy + 5.0 });

      // Central Reliquary Core (layer 1: crisp additive bloom, 0 outline pass cost)
      const coreMat = new THREE.MeshBasicMaterial({ color: site.hex, transparent: true, opacity: 0.9, fog: false });
      const accentMat = new THREE.MeshBasicMaterial({ color: site.accentHex, transparent: true, opacity: 0.78, fog: false });
      const skyBeamMat = new THREE.MeshBasicMaterial({
        color: site.hex, transparent: true, opacity: 0.12, side: THREE.DoubleSide,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      });

      const coreGroup = new THREE.Group();
      coreGroup.position.set(site.x, gy + 3.4, site.z);
      const coreGem = new THREE.Mesh(coreGemGeo, coreMat);
      coreGem.scale.set(0.82, 1.55, 0.82);
      const coreRingA = new THREE.Mesh(coreRingGeo, coreMat);
      const coreRingB = new THREE.Mesh(coreOuterGeo, accentMat);
      coreRingB.rotation.x = Math.PI / 2.3;
      coreGroup.add(coreGem, coreRingA, coreRingB);
      coreGroup.traverse((o) => o.layers.set(1));

      const skyBeam = new THREE.Mesh(skyBeamGeo, skyBeamMat);
      skyBeam.position.set(site.x, gy + 31, site.z);
      skyBeam.layers.set(1);

      this.group.add(coreGroup, skyBeam);

      // 3 Outer Harmonic Lock Pylons arranged symmetrically around the sanctuary
      const pylons = [];
      const polarities = site.polarities || ['solar', 'cryo', 'void'];
      for (let pi = 0; pi < 3; pi++) {
        const ang = (pi / 3) * Math.PI * 2 + vi * 0.55;
        const px = site.x + Math.cos(ang) * 10.5;
        const pz = site.z + Math.sin(ang) * 10.5;
        const pgy = ground(px, pz);
        const pol = polarities[pi % polarities.length];
        const polHex = POLARITY_HEX[pol] || site.hex;

        // Static basalt lock pedestal
        b.cyl(1.35, 1.75, 0.42, 6, darkMat, px, pgy + 0.18, pz);
        b.box(0.62, 2.3, 0.62, rockMat, px, pgy + 1.32, pz, { rotY: -ang });
        this.obstacles.push({ x: px, z: pz, r: 1.05, y0: pgy - 1, y1: pgy + 4.4 });

        const pMat = new THREE.MeshBasicMaterial({ color: polHex, transparent: true, opacity: 0.92, fog: false });
        const pGroup = new THREE.Group();
        const pyCenter = pgy + 3.15;
        pGroup.position.set(px, pyCenter, pz);
        const gem = new THREE.Mesh(pylonGemGeo, pMat);
        gem.scale.set(0.76, 1.45, 0.76);
        const halo = new THREE.Mesh(pylonHaloGeo, pMat);
        pGroup.add(gem, halo);
        pGroup.traverse((o) => o.layers.set(1));

        // Conduit energy line linking pylon crystal -> central Vault Core
        const beamBuf = new Float32Array([px, pyCenter, pz, site.x, gy + 3.4, site.z]);
        const beamGeo = new THREE.BufferGeometry();
        beamGeo.setAttribute('position', new THREE.BufferAttribute(beamBuf, 3));
        const beamMat = new THREE.LineBasicMaterial({ color: polHex, transparent: true, opacity: 0.25, fog: false });
        const beam = new THREE.Line(beamGeo, beamMat);
        beam.layers.set(1);

        this.group.add(pGroup, beam);

        pylons.push({
          id: `${site.id}-p${pi + 1}`,
          index: pi,
          polarity: pol,
          hex: polHex,
          pos: new THREE.Vector3(px, pyCenter, pz),
          hitRadius: VAULT_PYLON_RADIUS,
          hp: VAULT_PYLON_HP,
          maxHp: VAULT_PYLON_HP,
          cracked: false,
          flash: 0,
          group: pGroup,
          gem,
          halo,
          mat: pMat,
          beam,
          beamMat,
        });
      }

      this.vaults.push({
        ...site,
        gy,
        pos: new THREE.Vector3(site.x, gy + 2.4, site.z),
        interactPos: new THREE.Vector3(site.x, gy + 2.4, site.z),
        landingPos: new THREE.Vector3(site.x + 5.6, gy + 0.5, site.z),
        coreGroup,
        coreGem,
        coreRingA,
        coreRingB,
        coreMat,
        accentMat,
        skyBeamMat,
        pylons,
        unsealed: false,
        overchargeCool: 0,
      });
    }

    b.finish(this.group);

    // Expanding shockwave ring on vault unseal
    const burstGeo = new THREE.RingGeometry(0.76, 1.0, 44);
    burstGeo.rotateX(-Math.PI / 2);
    this.burstMat = new THREE.MeshBasicMaterial({
      color: COL_UNSEALED, transparent: true, opacity: 0, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.burstRing = new THREE.Mesh(burstGeo, this.burstMat);
    this.burstRing.layers.set(1);
    this.burstRing.visible = false;
    this.group.add(this.burstRing);

    scene?.add(this.group);
  }

  get unsealedCount() {
    let n = 0;
    for (const v of this.vaults) if (v.unsealed) n++;
    return n;
  }

  // Idempotent Codex sync: sets every vault's lasting unsealed/sealed appearance with zero fanfare.
  syncUnsealed(ids) {
    const set = ids instanceof Set ? ids : new Set(Array.isArray(ids) ? ids : []);
    for (const v of this.vaults) {
      const on = set.has(v.id);
      v.unsealed = on;
      v.coreMat.color.setHex(on ? COL_UNSEALED : v.hex);
      v.accentMat.color.setHex(on ? COL_GOLD : v.accentHex);
      v.skyBeamMat.color.setHex(on ? COL_UNSEALED : v.hex);
      v.skyBeamMat.opacity = on ? 0.28 : 0.12;
      for (const p of v.pylons) {
        p.cracked = on;
        p.hp = on ? 0 : p.maxHp;
        p.mat.color.setHex(on ? COL_UNSEALED : p.hex);
        p.mat.opacity = on ? 0.55 : 0.92;
        p.beamMat.color.setHex(on ? COL_UNSEALED : p.hex);
        p.beamMat.opacity = on ? 0.85 : 0.25;
      }
    }
  }

  // Ray-sphere test against any intact outer lock pylon across all sealed vaults.
  hitPylonRay(origin, dir, maxDist = 95, pad = 1.15) {
    if (!origin || !dir) return null;
    let best = null;
    let bestT = maxDist + 1;
    for (const v of this.vaults) {
      if (v.unsealed) continue;
      for (const p of v.pylons) {
        if (p.cracked) continue;
        this._oc.subVectors(origin, p.pos);
        const b = this._oc.dot(dir);
        const r = p.hitRadius * pad;
        const c = this._oc.lengthSq() - r * r;
        const disc = b * b - c;
        if (disc < 0) continue;
        const t = -b - Math.sqrt(disc);
        if (t >= 0 && t <= maxDist && t < bestT) {
          bestT = t;
          best = {
            vault: v,
            pylon: p,
            t,
            pos: origin.clone().addScaledVector(dir, t),
          };
        }
      }
    }
    return best;
  }

  // Damage an outer lock pylon; matching elemental polarity deals 2x resonance damage!
  damagePylon(vault, pylon, damage = 25, { element = null } = {}) {
    if (!vault || !pylon || vault.unsealed || pylon.cracked || damage <= 0) return null;
    const polarityMatch = Boolean(element && element === pylon.polarity);
    const dealt = Math.max(1, Math.round(damage * (polarityMatch ? 2.0 : 1.0)));
    pylon.hp = Math.max(0, pylon.hp - dealt);
    pylon.flash = 0.22;

    let cracked = false;
    let unsealed = false;
    if (pylon.hp <= 0) {
      pylon.cracked = true;
      cracked = true;
      pylon.mat.color.setHex(COL_UNSEALED);
      pylon.mat.opacity = 0.55;
      pylon.beamMat.color.setHex(COL_UNSEALED);
      pylon.beamMat.opacity = 0.9;
      const crackedCount = vault.pylons.filter((p) => p.cracked).length;
      this.onPylonCrack?.({ vault, pylon, crackedCount, total: vault.pylons.length, polarityMatch });
      if (crackedCount >= vault.pylons.length) {
        unsealed = this._completeUnseal(vault);
      }
    }
    return { vault, pylon, dealt, polarityMatch, cracked, unsealed };
  }

  // Instant Visor Breach or close-range shock shatter for an outer lock pylon.
  shatterNear(pos, radius, damage = 45, { element = null } = {}) {
    if (!pos) return 0;
    let hits = 0;
    for (const v of this.vaults) {
      if (v.unsealed) continue;
      for (const p of v.pylons) {
        if (p.cracked || p.pos.distanceTo(pos) > radius + p.hitRadius) continue;
        if (this.damagePylon(v, p, damage, { element })) hits++;
      }
    }
    return hits;
  }

  // Programmatic / direct unseal helper (used by Visor override or E2E verification).
  unseal(vaultOrId) {
    const vault = typeof vaultOrId === 'string'
      ? this.vaults.find((v) => v.id === vaultOrId)
      : vaultOrId;
    if (!vault || vault.unsealed) return null;
    for (const p of vault.pylons) {
      p.cracked = true;
      p.hp = 0;
      p.mat.color.setHex(COL_UNSEALED);
      p.mat.opacity = 0.55;
      p.beamMat.color.setHex(COL_UNSEALED);
      p.beamMat.opacity = 0.9;
    }
    this._completeUnseal(vault);
    return { vault, reward: vault.reward };
  }

  _completeUnseal(vault) {
    if (vault.unsealed) return false;
    vault.unsealed = true;
    vault.coreMat.color.setHex(COL_UNSEALED);
    vault.accentMat.color.setHex(COL_GOLD);
    vault.skyBeamMat.color.setHex(COL_UNSEALED);
    vault.skyBeamMat.opacity = 0.3;
    this._burstAge = 0;
    this.burstRing.position.set(vault.x, vault.gy + 1.0, vault.z);
    this.burstRing.scale.setScalar(1);
    this.burstRing.visible = true;
    this.onUnseal?.({ vault, reward: vault.reward, unsealedCount: this.unsealedCount, total: this.vaults.length });
    return true;
  }

  nearestVault(pos) {
    if (!pos) return null;
    let best = null;
    for (const v of this.vaults) {
      const d = Math.hypot(v.x - pos.x, v.z - pos.z);
      if (!best || d < best.dist) best = { vault: v, dist: d };
    }
    return best;
  }

  update(dt, t, { visible = true, playerPos = null, onOvercharge = null } = {}) {
    this.group.visible = visible;
    if (!visible) return;

    for (let i = 0; i < this.vaults.length; i++) {
      const v = this.vaults[i];
      if (v.overchargeCool > 0 && dt > 0) v.overchargeCool = Math.max(0, v.overchargeCool - dt);
      const bob = Math.sin(t * 1.9 + i * 1.4) * 0.28;
      v.coreGroup.position.y = v.gy + 3.4 + bob;
      v.coreGem.rotation.y = t * (v.unsealed ? 1.8 : 0.75) + i;
      v.coreRingA.rotation.z = t * (v.unsealed ? 1.4 : 0.52);
      v.coreRingB.rotation.y = -t * (v.unsealed ? 1.7 : 0.65);

      for (let pi = 0; pi < v.pylons.length; pi++) {
        const p = v.pylons[pi];
        if (p.flash > 0 && dt > 0) p.flash = Math.max(0, p.flash - dt);
        p.gem.rotation.y = t * (p.cracked ? 2.4 : 1.0) + pi * 1.1;
        p.halo.rotation.x = t * 0.9 + pi;
        p.halo.rotation.y = -t * 1.2;
        const sc = p.flash > 0 ? 1.22 : (p.cracked ? 0.72 : 1.0);
        p.gem.scale.set(0.76 * sc, 1.45 * sc, 0.76 * sc);
      }

      if (v.unsealed && playerPos && v.overchargeCool <= 0) {
        const dist = Math.hypot(playerPos.x - v.x, playerPos.z - v.z);
        if (dist <= VAULT_OVERCHARGE_RADIUS && Math.abs(playerPos.y - v.gy) <= 5.5) {
          v.overchargeCool = VAULT_OVERCHARGE_COOLDOWN;
          onOvercharge?.(v);
        }
      }
    }

    if (this._burstAge >= 0 && dt > 0) {
      this._burstAge += dt;
      const u = clamp(this._burstAge / 1.15, 0, 1);
      const ease = 1 - (1 - u) * (1 - u);
      this.burstRing.scale.setScalar(1.2 + ease * 20);
      this.burstMat.opacity = (1 - u) * 0.85;
      if (u >= 1) {
        this._burstAge = -1;
        this.burstRing.visible = false;
      }
    }
  }

  reset() {
    this._burstAge = -1;
    this.burstRing.visible = false;
    for (const v of this.vaults) v.overchargeCool = 0;
    this.syncUnsealed(new Set());
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
      else if (o.material) o.material.dispose();
    });
    this.group.parent?.remove(this.group);
  }
}
