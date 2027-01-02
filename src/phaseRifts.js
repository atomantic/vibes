// Split-Fiction-inspired Harmonic Phase Rifts on Serath:
// Three monumental floating Rift Portals across Serath's open frontier.
// Attuning a Phase Rift launches a 28-second Split-Polarity Cascade Trial:
//   - Five suspended Solar (Gold) & Void (Amethyst) Phase Shards materialize
//     along an aerial/ground parkour & speeder line with a guiding Phase Ribbon.
//   - Active Phase Shift drives the screen-space prismatic shader (`uPhase`)
//     and grants Phase Overdrive (+35% jetpack lift, instant Dash refill &
//     +25% jet fuel per shard, +1 Parkour Flow, +15% Action Skill charge).
//   - Completing all 5 shards harmonizes the portal permanently in Codex,
//     unlocks the 7th Kestrel Trophy Relic, and empowers nearby combat with a
//     12-second Phase Resonance fire-rate & RAM surge!
import * as THREE from 'three';
import { Builder } from './builder.js';
import { clamp } from './util.js';
import { PHASE_RIFT_SITES } from './worldData.js';

export { PHASE_RIFT_SITES };

const RIFT_TRIAL_SECONDS = 28;
const RIFT_SHARD_RADIUS = 4.6;
const RIFT_RESONANCE_SECONDS = 12;
export const RIFT_REWARD = Object.freeze({ sungold: 25, beryl: 20, core: 1 });

const COL_SOLAR = 0xffcf66;
const COL_VOID = 0xd49bff;
const COL_HARMONIZED = 0x7fffe0;

export class PhaseRiftSystem {
  constructor(scene, { mats = null, ground = () => 0 } = {}) {
    this.ground = ground;
    this.group = new THREE.Group();
    this.obstacles = [];
    this.rifts = [];
    this.activeRun = null; // { rift, ttl, maxTtl, collected, total, shards: [{ pos, polarity, collected }] }
    this.resonanceT = 0; // 12s combat surge after harmonizing or passing a harmonized rift
    this._phaseFx = 0; // 0..1 smooth shader intensity
    this._burstAge = -1;

    const b = new Builder();
    const darkMat = mats?.shipHullDark || new THREE.MeshBasicMaterial({ color: 0x241c2e });
    const rockMat = mats?.rock || darkMat;
    const outerRingGeo = new THREE.TorusGeometry(3.45, 0.14, 8, 8);
    const innerRingGeo = new THREE.TorusGeometry(2.55, 0.09, 6, 8);
    const coreGeo = new THREE.OctahedronGeometry(0.92, 0);
    const beamGeo = new THREE.CylinderGeometry(0.18, 0.68, 48, 8, 1, true);

    for (let i = 0; i < PHASE_RIFT_SITES.length; i++) {
      const site = PHASE_RIFT_SITES[i];
      const y = ground(site.x, site.z);

      // Stepped basalt gate plinth (merged into single static builder batch)
      b.cyl(3.8, 4.4, 0.36, 8, darkMat, site.x, y + 0.16, site.z);
      for (const s of [-1, 1]) {
        const px = site.x + Math.cos(site.yaw) * s * 3.85;
        const pz = site.z - Math.sin(site.yaw) * s * 3.85;
        b.box(0.55, 3.6, 0.55, rockMat, px, y + 1.8, pz, { rotY: site.yaw, rotZ: s * -0.14 });
        this.obstacles.push({ x: px, z: pz, r: 0.72, y0: y - 1, y1: y + 4 });
      }

      // Dynamic portal group (layer 1: zero ink outline pass cost, crisp bloom)
      const portal = new THREE.Group();
      portal.position.set(site.x, y + 4.0, site.z);
      portal.rotation.y = site.yaw;

      const ringMat = new THREE.MeshBasicMaterial({
        color: site.hex, transparent: true, opacity: 0.88, fog: false,
      });
      const accentMat = new THREE.MeshBasicMaterial({
        color: site.accentHex, transparent: true, opacity: 0.78, fog: false,
      });
      const beamMat = new THREE.MeshBasicMaterial({
        color: site.hex, transparent: true, opacity: 0.16, side: THREE.DoubleSide,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      });

      const outerRing = new THREE.Mesh(outerRingGeo, ringMat);
      const innerRing = new THREE.Mesh(innerRingGeo, accentMat);
      const core = new THREE.Mesh(coreGeo, ringMat);
      core.scale.set(0.75, 1.45, 0.75);
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.y = 20;

      portal.add(outerRing, innerRing, core, beam);
      portal.traverse((o) => o.layers.set(1));
      this.group.add(portal);

      const interactPos = new THREE.Vector3(site.x, y + 2.8, site.z);
      const shards = site.course.map(([dx, dy, dz, polarity]) => {
        const sx = site.x + dx;
        const sz = site.z + dz;
        const sy = ground(sx, sz) + dy;
        return { pos: new THREE.Vector3(sx, sy, sz), polarity };
      });

      this.rifts.push({
        ...site,
        y,
        interactPos,
        portal,
        outerRing,
        innerRing,
        core,
        ringMat,
        accentMat,
        beamMat,
        shards,
        harmonized: false,
        bestTime: null,
        passCooldown: 0,
      });
    }

    b.finish(this.group);

    // Pooled 5 Phase Shard gates + 1 guiding Phase Ribbon (active only during a Rift Run)
    this.shardMeshes = [];
    const shardGeo = new THREE.OctahedronGeometry(0.95, 0);
    const gateGeo = new THREE.TorusGeometry(2.3, 0.11, 6, 20);
    for (let i = 0; i < 5; i++) {
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: COL_SOLAR, transparent: true, opacity: 0.92, fog: false });
      const gem = new THREE.Mesh(shardGeo, mat);
      gem.scale.set(0.8, 1.4, 0.8);
      const ring = new THREE.Mesh(gateGeo, mat);
      g.add(gem, ring);
      g.traverse((o) => o.layers.set(1));
      g.visible = false;
      this.group.add(g);
      this.shardMeshes.push({ group: g, gem, ring, mat });
    }

    const ribbonBuf = new Float32Array(6 * 3); // portal + 5 shards
    const ribbonGeo = new THREE.BufferGeometry();
    ribbonGeo.setAttribute('position', new THREE.BufferAttribute(ribbonBuf, 3));
    this.ribbonMat = new THREE.LineBasicMaterial({
      color: 0xbef6ff, transparent: true, opacity: 0.65, fog: false,
    });
    this.ribbon = new THREE.Line(ribbonGeo, this.ribbonMat);
    this.ribbon.layers.set(1);
    this.ribbon.frustumCulled = false;
    this.ribbon.visible = false;
    this.group.add(this.ribbon);

    // Collapse Finale shockwave ring
    const burstGeo = new THREE.RingGeometry(0.75, 1.0, 40);
    burstGeo.rotateX(-Math.PI / 2);
    this.burstMat = new THREE.MeshBasicMaterial({
      color: COL_HARMONIZED, transparent: true, opacity: 0, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.burstRing = new THREE.Mesh(burstGeo, this.burstMat);
    this.burstRing.layers.set(1);
    this.burstRing.visible = false;
    this.group.add(this.burstRing);

    scene?.add(this.group);
  }

  get phaseFx() {
    return this._phaseFx;
  }

  get trialActive() {
    return Boolean(this.activeRun);
  }

  get resonanceActive() {
    return this.resonanceT > 0;
  }

  get harmonizedCount() {
    let n = 0;
    for (const r of this.rifts) if (r.harmonized) n++;
    return n;
  }

  // Idempotent Codex sync: sets every portal's lasting harmonized appearance with zero fanfare.
  syncHarmonized(ids) {
    const set = ids instanceof Set ? ids : new Set(Array.isArray(ids) ? ids : []);
    for (const r of this.rifts) {
      const on = set.has(r.id);
      r.harmonized = on;
      r.ringMat.color.setHex(on ? COL_HARMONIZED : r.hex);
      r.accentMat.color.setHex(on ? r.hex : r.accentHex);
      r.beamMat.color.setHex(on ? COL_HARMONIZED : r.hex);
      r.beamMat.opacity = on ? 0.24 : 0.16;
    }
  }

  startTrial(riftOrId) {
    const rift = typeof riftOrId === 'string'
      ? this.rifts.find((r) => r.id === riftOrId)
      : riftOrId;
    if (!rift) return null;

    const shards = rift.shards.map((s) => ({
      pos: s.pos.clone(),
      polarity: s.polarity,
      collected: false,
    }));
    this.activeRun = {
      rift,
      ttl: RIFT_TRIAL_SECONDS,
      maxTtl: RIFT_TRIAL_SECONDS,
      elapsed: 0,
      collected: 0,
      total: shards.length,
      shards,
    };

    const attr = this.ribbon.geometry.attributes.position;
    attr.setXYZ(0, rift.interactPos.x, rift.interactPos.y + 1.2, rift.interactPos.z);
    for (let i = 0; i < shards.length; i++) {
      const sh = shards[i];
      const sm = this.shardMeshes[i];
      sm.group.position.copy(sh.pos);
      sm.mat.color.setHex(sh.polarity === 'solar' ? COL_SOLAR : COL_VOID);
      sm.group.visible = true;
      attr.setXYZ(i + 1, sh.pos.x, sh.pos.y, sh.pos.z);
    }
    attr.needsUpdate = true;
    this.ribbon.visible = true;
    return this.activeRun;
  }

  cancelTrial() {
    this.activeRun = null;
    for (const sm of this.shardMeshes) sm.group.visible = false;
    this.ribbon.visible = false;
  }

  triggerResonance(duration = RIFT_RESONANCE_SECONDS) {
    this.resonanceT = Math.max(this.resonanceT, duration);
  }

  update(dt, t, {
    visible = true,
    playerPos = null,
    onShard = null,
    onComplete = null,
    onFail = null,
    onResonancePass = null,
  } = {}) {
    this.group.visible = visible;
    if (!visible) return;

    const targetFx = this.activeRun ? 0.85 : this.resonanceT > 0 ? 0.34 : 0;
    if (dt > 0) {
      const k = 1 - Math.exp(-5.5 * dt);
      this._phaseFx += (targetFx - this._phaseFx) * k;
      if (this._phaseFx < 0.004 && targetFx === 0) this._phaseFx = 0;
      if (this.resonanceT > 0) this.resonanceT = Math.max(0, this.resonanceT - dt);
    }

    // Animate portal rings & handle passive harmonized portal pass-through buffs
    for (let i = 0; i < this.rifts.length; i++) {
      const r = this.rifts[i];
      const spin = r.harmonized ? 1.5 : 0.85;
      r.outerRing.rotation.z = t * spin + i;
      r.innerRing.rotation.z = -t * (spin * 1.45) + i * 0.7;
      r.innerRing.rotation.x = Math.sin(t * 1.1 + i) * 0.35;
      r.core.rotation.y = t * 1.8 + i;
      r.core.position.y = Math.sin(t * 2.4 + i) * 0.25;
      if (r.passCooldown > 0 && dt > 0) r.passCooldown = Math.max(0, r.passCooldown - dt);

      if (r.harmonized && !this.activeRun && playerPos && r.passCooldown <= 0) {
        const d = Math.hypot(playerPos.x - r.x, playerPos.z - r.z);
        if (d < 3.6 && Math.abs(playerPos.y - r.y) < 7) {
          r.passCooldown = 14;
          this.triggerResonance(RIFT_RESONANCE_SECONDS);
          onResonancePass?.(r);
        }
      }
    }

    // Animate collapse burst shockwave
    if (this._burstAge >= 0 && dt > 0) {
      this._burstAge += dt;
      const u = clamp(this._burstAge / 0.9, 0, 1);
      const ease = 1 - Math.pow(1 - u, 2.5);
      this.burstRing.scale.setScalar(1 + ease * 24);
      this.burstMat.opacity = (1 - u) * (1 - u) * 0.88;
      if (u >= 1) {
        this._burstAge = -1;
        this.burstRing.visible = false;
      }
    }

    // Active Split-Polarity Rift Run
    if (!this.activeRun || dt <= 0) return;
    const run = this.activeRun;
    run.ttl -= dt;
    run.elapsed += dt;

    for (let i = 0; i < run.shards.length; i++) {
      const sh = run.shards[i];
      const sm = this.shardMeshes[i];
      if (sh.collected) {
        sm.group.visible = false;
        continue;
      }
      sm.group.visible = true;
      sm.gem.rotation.y = t * 2.8 + i;
      sm.ring.rotation.y = -t * 1.9 + i;
      sm.ring.rotation.x = Math.sin(t * 2.2 + i) * 0.35;
      const bob = Math.sin(t * 3.4 + i * 1.2) * 0.25;
      sm.group.position.set(sh.pos.x, sh.pos.y + bob, sh.pos.z);

      if (playerPos) {
        const horiz = Math.hypot(playerPos.x - sh.pos.x, playerPos.z - sh.pos.z);
        const vert = Math.abs((playerPos.y + 1.0) - sh.pos.y);
        if (horiz <= RIFT_SHARD_RADIUS && vert <= RIFT_SHARD_RADIUS + 1.2) {
          sh.collected = true;
          sm.group.visible = false;
          run.collected += 1;
          onShard?.({ rift: run.rift, shard: sh, index: i, collected: run.collected, total: run.total });

          if (run.collected >= run.total) {
            const rift = run.rift;
            const firstTime = !rift.harmonized;
            const clearTime = Math.round(run.elapsed * 100) / 100;
            if (rift.bestTime == null || clearTime < rift.bestTime) rift.bestTime = clearTime;
            rift.harmonized = true;
            rift.ringMat.color.setHex(COL_HARMONIZED);
            rift.accentMat.color.setHex(rift.hex);
            rift.beamMat.color.setHex(COL_HARMONIZED);
            rift.beamMat.opacity = 0.24;
            this.triggerResonance(RIFT_RESONANCE_SECONDS);
            this.burstRing.position.set(sh.pos.x, sh.pos.y - 1.2, sh.pos.z);
            this.burstRing.scale.setScalar(1);
            this.burstRing.visible = true;
            this._burstAge = 0;
            this.cancelTrial();
            onComplete?.({ rift, firstTime, clearTime, reward: { ...RIFT_REWARD } });
            return;
          }
        }
      }
    }

    if (run.ttl <= 0) {
      const failedRift = run.rift;
      const collected = run.collected;
      this.cancelTrial();
      onFail?.({ rift: failedRift, collected });
    }
  }

  reset() {
    this.cancelTrial();
    this.resonanceT = 0;
    this._phaseFx = 0;
    this._burstAge = -1;
    this.burstRing.visible = false;
    this.syncHarmonized([]);
    for (const r of this.rifts) {
      r.bestTime = null;
      r.passCooldown = 0;
    }
  }
}
