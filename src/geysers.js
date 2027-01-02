// Serath dynamic frontier wonders:
// 1) Prism Thermal Geysers — 5 crystalline updraft vents that launch the player's
//    Exo-Suit skyward, refilling jetpack fuel & dash charges for mesa traversal
//    and Borderlands-style aerial Kinetic Ground Slams.
// 2) Obsidian Monolith — a towering floating Atlas-inspired relic ringed by
//    orbiting basalt rune pillars that unleashes a planetary resonance pulse.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { clamp, cameraZoomScale, inEffectRange } from './util.js';
import { GEYSER_SITES, MONOLITH_SITE, OBSERVATORY_SITE } from './worldData.js';

const PLUME_PER_GEYSER = 14;
const PLUME_ENTER_DIST = 115;
const PLUME_EXIT_DIST = 130;
const COL_GEYSER_CYAN = new THREE.Color(0x8ef4ff);
const COL_GEYSER_LILAC = new THREE.Color(0xdca6ff);
const COL_MONO_IDLE = new THREE.Color(0xd888ff);
const COL_MONO_AWAKE = new THREE.Color(0x8ef4ff);
const COL_MONO_GOLD = new THREE.Color(0xffd97a);

export class FrontierWonders {
  constructor(scene, { mats, ground }) {
    this.group = new THREE.Group();
    this.obstacles = [];
    this.geysers = [];
    this.awakened = false;
    this.observatoryAwake = false;
    this.stormSurgeT = 0;
    this._waveAge = -1;
    this._launchCooldown = 0;
    this._plumesActive = false;

    const b = new Builder();

    // --- 5 Prism Thermal Geysers
    const ringGeo = new THREE.TorusGeometry(1.75, 0.08, 6, 24);
    ringGeo.rotateX(Math.PI / 2);
    const coreGeo = new THREE.CircleGeometry(1.45, 20);
    coreGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < GEYSER_SITES.length; i++) {
      const s = GEYSER_SITES[i];
      const y = ground(s.x, s.z);
      // Crystalline crater rim built from angled rock wedges
      b.cyl(2.15, 2.75, 0.55, 10, mats.rock, s.x, y + 0.16, s.z);
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 + i * 0.4;
        const rx = s.x + Math.cos(a) * 2.1;
        const rz = s.z + Math.sin(a) * 2.1;
        b.cyl(0.08, 0.34, 1.35 + (k % 2) * 0.45, 5, k % 2 === 0 ? mats.crystalCyan : mats.crystal, rx, y + 0.65, rz, {
          rotZ: Math.cos(a) * 0.25,
          rotX: Math.sin(a) * 0.25,
        });
      }
      const coreMat = new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0.72, depthWrite: false, fog: false });
      const core = new THREE.Mesh(coreGeo, coreMat);
      core.position.set(s.x, y + 0.46, s.z);
      core.layers.set(1);

      const ringMat = new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0.55, depthWrite: false, fog: false });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(s.x, y + 0.8, s.z);
      ring.layers.set(1);

      this.group.add(core, ring);
      this.geysers.push({ ...s, y, core, coreMat, ring, ringMat, phase: i * 1.3, overchargeT: 0 });
    }

    // Instanced rising thermal crystal-steam particles shared across all geysers
    const totalPlumes = GEYSER_SITES.length * PLUME_PER_GEYSER;
    this.plumeMesh = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(0.24, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.78, depthWrite: false, fog: false }),
      totalPlumes,
    );
    this.plumeMesh.layers.set(1);
    this.plumeMesh.frustumCulled = false;
    this.plumeMesh.visible = false;
    for (let i = 0; i < totalPlumes; i++) {
      this.plumeMesh.setColorAt(i, i % 3 === 0 ? COL_GEYSER_LILAC : COL_GEYSER_CYAN);
    }
    if (this.plumeMesh.instanceColor) this.plumeMesh.instanceColor.needsUpdate = true;
    this.group.add(this.plumeMesh);

    // --- Obsidian Atlas Monolith
    const mx = MONOLITH_SITE.x, mz = MONOLITH_SITE.z, my = ground(mx, mz);
    this.monolithPos = new THREE.Vector3(mx, my + 4.4, mz);
    // Stepped obsidian dais
    b.cyl(4.4, 5.1, 0.45, 8, mats.dark, mx, my + 0.15, mz);
    b.cyl(3.2, 3.6, 0.35, 8, mats.shipHullDark, mx, my + 0.55, mz);
    this.obstacles.push({ x: mx, z: mz, r: 2.3, y0: my - 1, y1: my + 14 });

    // Levitating faceted obsidian octahedron + glowing core band
    this.monolithRoot = new THREE.Group();
    this.monolithRoot.position.set(mx, my + 5.0, mz);

    const obGeo = new THREE.OctahedronGeometry(2.1, 0);
    obGeo.scale(0.75, 2.05, 0.75);
    const obMesh = new THREE.Mesh(obGeo, mats.shipHullDark);
    obMesh.layers.set(0);
    const obInk = new THREE.LineSegments(new THREE.EdgesGeometry(obGeo), new THREE.LineBasicMaterial({ color: 0x241c2e }));
    obInk.layers.set(1);
    obMesh.add(obInk);

    this.monolithCoreMat = new THREE.MeshBasicMaterial({ color: COL_MONO_IDLE, fog: false });
    const coreBand = new THREE.Mesh(new THREE.OctahedronGeometry(1.15, 0), this.monolithCoreMat);
    coreBand.scale.set(0.95, 1.35, 0.95);
    coreBand.layers.set(1);

    this.monolithHaloMat = new THREE.MeshBasicMaterial({ color: COL_MONO_IDLE, transparent: true, opacity: 0.72, depthWrite: false, fog: false });
    this.monolithHalo = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.11, 8, 40), this.monolithHaloMat);
    this.monolithHalo.layers.set(1);

    this.monolithInnerHalo = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.08, 8, 32), this.monolithHaloMat);
    this.monolithInnerHalo.rotation.x = Math.PI / 2.4;
    this.monolithInnerHalo.layers.set(1);

    this.monolithRoot.add(obMesh, coreBand, this.monolithHalo, this.monolithInnerHalo);

    // 3 Orbiting rune pillars around the monolith
    this.runeOrbit = new THREE.Group();
    this.runeOrbit.position.set(mx, my + 3.2, mz);
    const runeGeo = new THREE.BoxGeometry(0.42, 2.2, 0.42);
    const runeTrimGeo = new THREE.BoxGeometry(0.46, 0.16, 0.46);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const p = new THREE.Mesh(runeGeo, mats.rock);
      p.position.set(Math.cos(a) * 4.4, (i - 1) * 0.45, Math.sin(a) * 4.4);
      p.rotation.y = -a;
      p.layers.set(0);
      const trim = new THREE.Mesh(runeTrimGeo, this.monolithCoreMat);
      trim.layers.set(1);
      p.add(trim);
      this.runeOrbit.add(p);
    }

    // Expanding ground wave ring on Monolith awakening
    const waveGeo = new THREE.RingGeometry(0.84, 1.0, 48);
    waveGeo.rotateX(-Math.PI / 2);
    this.waveMat = new THREE.MeshBasicMaterial({
      color: COL_MONO_AWAKE, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, fog: false,
    });
    this.waveRing = new THREE.Mesh(waveGeo, this.waveMat);
    this.waveRing.position.set(mx, my + 0.82, mz);
    this.waveRing.layers.set(1);
    this.waveRing.visible = false;

    // Distant horizon spire beam so explorers can spot the Obsidian Monolith across the plains
    this.monolithBeamMat = new THREE.MeshBasicMaterial({
      color: COL_MONO_IDLE, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    this.monolithBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.72, 46, 8, 1, true), this.monolithBeamMat);
    this.monolithBeam.position.set(mx, my + 24, mz);
    this.monolithBeam.layers.set(1);

    this.group.add(this.monolithRoot, this.runeOrbit, this.waveRing, this.monolithBeam);

    // --- Sunken Observatory: half-buried geodesic dome ribs & spinning Star-Chart Astrolabe
    const ox = OBSERVATORY_SITE.x, oz = OBSERVATORY_SITE.z, oy = ground(ox, oz);
    this.observatoryPos = new THREE.Vector3(ox, oy + 2.6, oz);
    // Sunken circular foundation ring & central astrolabe pedestal
    b.cyl(5.8, 6.4, 0.45, 16, mats.dark, ox, oy + 0.14, oz);
    b.cyl(1.15, 1.45, 1.35, 10, mats.shipHullDark, ox, oy + 0.72, oz);
    this.obstacles.push({ x: ox, z: oz, r: 1.5, y0: oy - 1, y1: oy + 4 });
    // 6 Broken curved geodesic dome ribs leaning inward around the perimeter
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.25;
      const rx = ox + Math.cos(a) * 5.2, rz = oz + Math.sin(a) * 5.2;
      const h = i % 2 === 0 ? 4.4 : 3.2;
      b.box(0.36, h, 0.36, mats.frame, rx, oy + h * 0.46, rz, {
        rotY: -a,
        rotZ: 0.38,
      });
      this.obstacles.push({ x: rx, z: rz, r: 0.6, y0: oy - 1, y1: oy + h });
    }
    // Spinning miniature star-system astrolabe above the pedestal
    this.astrolabe = new THREE.Group();
    this.astrolabe.position.set(ox, oy + 2.8, oz);
    this.astroMat = new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0.78, fog: false });
    this.astroGoldMat = new THREE.MeshBasicMaterial({ color: 0xffd97a, transparent: true, opacity: 0.82, fog: false });
    const astroCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 1), this.astroGoldMat);
    astroCore.layers.set(1);
    const astroR1 = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.045, 6, 32), this.astroMat);
    astroR1.layers.set(1);
    const astroR2 = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.04, 6, 36), this.astroGoldMat);
    astroR2.rotation.x = Math.PI / 2.6;
    astroR2.layers.set(1);
    const astroMoon = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), this.astroMat);
    astroMoon.position.set(1.35, 0, 0);
    astroMoon.layers.set(1);
    astroR1.add(astroMoon);
    const astroComet = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), this.astroGoldMat);
    astroComet.position.set(2.05, 0, 0);
    astroComet.layers.set(1);
    astroR2.add(astroComet);
    this.astroR1 = astroR1;
    this.astroR2 = astroR2;
    this.astrolabe.add(astroCore, astroR1, astroR2);
    this.group.add(this.astrolabe);

    b.finish(this.group);
    scene?.add(this.group);

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._v = new THREE.Vector3();
  }

  awaken() {
    const first = !this.awakened;
    this.setAwakened(true);
    this._waveAge = 0;
    this.waveRing.visible = true;
    this.waveRing.scale.setScalar(1);
    return first;
  }

  // The monolith's lasting state, without the shockwave that awaken() plays.
  setAwakened(on) {
    this.awakened = Boolean(on);
    this.monolithCoreMat.color.copy(this.awakened ? COL_MONO_AWAKE : COL_MONO_IDLE);
    this.monolithHaloMat.color.copy(this.awakened ? COL_MONO_GOLD : COL_MONO_IDLE);
    this.monolithBeamMat.color.copy(this.awakened ? COL_MONO_AWAKE : COL_MONO_IDLE);
    this.monolithBeamMat.opacity = this.awakened ? 0.24 : 0.14;
    if (this.awakened) return;
    this._waveAge = -1;
    this.waveRing.visible = false;
  }

  awakenObservatory() {
    const first = !this.observatoryAwake;
    this.setObservatoryAwake(true);
    return first;
  }

  setObservatoryAwake(on) {
    this.observatoryAwake = Boolean(on);
    this.astroMat.color.setHex(this.observatoryAwake ? 0x8fffe2 : 0x8ef4ff);
    this.astroGoldMat.opacity = this.observatoryAwake ? 1 : 0.82;
  }

  triggerMonolithSurge(duration = 12) {
    if (!this.awakened) return false;
    this.stormSurgeT = Math.max(this.stormSurgeT, duration);
    this._waveAge = 0;
    this.waveRing.visible = true;
    this.waveRing.scale.setScalar(1);
    this.waveMat.color.copy(COL_MONO_GOLD);
    return true;
  }

  overchargeGeyser(geyser, duration = 16) {
    if (!geyser) return false;
    geyser.overchargeT = Math.max(geyser.overchargeT || 0, duration);
    return true;
  }

  get stormSurgeActive() { return this.stormSurgeT > 0; }

  reset() {
    this.setAwakened(false);
    this.setObservatoryAwake(false);
    this.stormSurgeT = 0;
    for (const g of this.geysers) g.overchargeT = 0;
    this._launchCooldown = 0;
    this._plumesActive = false;
  }

  update(dt, t, { visible = true, outdoors = true, camera = null, anchor = null, controls = null, rover = null, onLaunch = null, onRoverLaunch = null } = {}) {
    this.group.visible = visible;
    if (!visible) return;
    if (this._launchCooldown > 0) this._launchCooldown = Math.max(0, this._launchCooldown - dt);
    if (this.stormSurgeT > 0) this.stormSurgeT = Math.max(0, this.stormSurgeT - dt);

    const plumeAnchor = anchor ?? camera?.position ?? null;
    const zoom = cameraZoomScale(camera);
    let plumesNear = false;
    if (outdoors) {
      if (!plumeAnchor) {
        plumesNear = true;
      } else {
        for (let i = 0; i < this.geysers.length; i++) {
          if (inEffectRange(plumeAnchor, this.geysers[i], {
            enter: PLUME_ENTER_DIST,
            exit: PLUME_EXIT_DIST,
            active: this._plumesActive,
            outdoors,
            zoom,
          })) {
            plumesNear = true;
            break;
          }
        }
      }
    }
    this._plumesActive = plumesNear;
    this.plumeMesh.visible = plumesNear;

    // Animate geyser cores, rising energy rings & steam plumes
    let idx = 0;
    for (const g of this.geysers) {
      if ((g.overchargeT || 0) > 0) g.overchargeT = Math.max(0, g.overchargeT - dt);
      const hot = (g.overchargeT || 0) > 0;
      const cycle = (t * (hot ? 1.35 : 0.9) + g.phase) % 1;
      g.ring.position.y = g.y + 0.55 + cycle * (hot ? 13.5 : 9.5);
      g.ring.scale.setScalar((hot ? 1.05 : 0.85) + cycle * 0.65);
      g.ringMat.color.copy(hot ? COL_MONO_GOLD : COL_GEYSER_CYAN);
      g.coreMat.color.copy(hot ? COL_MONO_GOLD : COL_GEYSER_CYAN);
      g.ringMat.opacity = (1 - cycle) * (hot ? 0.88 : 0.65);
      g.coreMat.opacity = (hot ? 0.78 : 0.58) + 0.22 * Math.sin(t * (hot ? 7.0 : 4.2) + g.phase);

      if (plumesNear) {
        for (let k = 0; k < PLUME_PER_GEYSER; k++) {
          const u = (t * (hot ? 0.98 : 0.68) + g.phase + k / PLUME_PER_GEYSER) % 1;
          const swirl = t * (hot ? 2.8 : 1.9) + k * 2.1 + g.phase;
          const rad = 0.35 + u * (hot ? 1.45 : 1.15);
          this._v.set(
            g.x + Math.cos(swirl) * rad,
            g.y + 0.55 + u * (hot ? 17.5 : 13.5),
            g.z + Math.sin(swirl) * rad,
          );
          const sc = (0.45 + Math.sin(u * Math.PI) * (hot ? 1.3 : 1.05)) * (1 - u * 0.35);
          this._m.compose(this._v, this._q, this._s.set(sc, sc * 1.8, sc));
          this.plumeMesh.setMatrixAt(idx++, this._m);
        }
      }

      if (!outdoors) continue;

      // Check player Exo-Suit thermal updraft launch!
      if (controls && controls.mode === 'walk' && controls.exoAllowed && this._launchCooldown <= 0) {
        const dx = controls.pos.x - g.x;
        const dz = controls.pos.z - g.z;
        const dy = controls.pos.y - g.y;
        if (dx * dx + dz * dz <= 2.65 * 2.65 && dy >= -0.6 && dy <= 5.5) {
          this._launchCooldown = 0.85;
          controls.vy = (hot ? 25.5 : 19.5) * (controls.jetPower || 1);
          // Preserve and amplify horizontal momentum for Split-Fiction canyon catapult arcs
          if (controls.vel) {
            const hSpd = Math.hypot(controls.vel.x, controls.vel.z);
            const boost = hot ? 8.5 : 5.5;
            if (hSpd > 0.8) {
              const target = Math.min(34, hSpd + boost);
              controls.vel.x = (controls.vel.x / hSpd) * target;
              controls.vel.z = (controls.vel.z / hSpd) * target;
            } else if (Number.isFinite(controls.yaw)) {
              controls.vel.x += -Math.sin(controls.yaw) * (boost * 0.7);
              controls.vel.z += -Math.cos(controls.yaw) * (boost * 0.7);
            }
          }
          controls.grounded = false;
          controls.sliding = false;
          controls.slamming = false;
          controls.jetFlight = true;
          controls.jetArm = 0;
          controls.jetFuel = 1;
          controls.dashCharges = controls.dashMax;
          controls.fovKick = Math.max(controls.fovKick || 0, hot ? 12.5 : 9.5);
          controls.addParkourFlow?.(hot ? 'SUPER-GEYSER' : 'THERMAL LAUNCH', hot ? 2 : 1);
          onLaunch?.(g, { overcharged: hot });
        }
      }

      // Check Exocraft Rover / Zephyr-9 Speeder thermal updraft launch!
      if (controls && controls.mode === 'drive' && rover && this._launchCooldown <= 0) {
        const dx = rover.x - g.x;
        const dz = rover.z - g.z;
        if (dx * dx + dz * dz <= 3.6 * 3.6 && rover.airY <= 2.2) {
          this._launchCooldown = 1.1;
          rover.airborne = true;
          const baseVy = rover.isSpeeder ? 16.5 : 14.2;
          rover.vy = Math.max(rover.vy, hot ? baseVy * 1.3 : baseVy);
          if ('jumpFlare' in rover) rover.jumpFlare = 0.5;
          rover.surge(hot ? 1.0 : 0.65, hot ? 11.5 : 8.0, hot ? 1.4 : 1.0);
          onRoverLaunch?.(g, { overcharged: hot, isSpeeder: Boolean(rover.isSpeeder) });
        }
      }
    }
    if (plumesNear) this.plumeMesh.instanceMatrix.needsUpdate = true;

    // Animate Obsidian Monolith & orbiting rune pillars
    const spin = this.awakened ? 1.5 : 0.45;
    this.monolithRoot.position.y = this.monolithPos.y + 0.6 + Math.sin(t * 1.4) * 0.42;
    this.monolithRoot.rotation.y = t * spin * 0.45;
    this.monolithHalo.rotation.x = Math.PI / 2 + Math.sin(t * 0.8) * 0.35;
    this.monolithHalo.rotation.y = t * spin;
    this.monolithInnerHalo.rotation.z = -t * spin * 1.3;
    this.runeOrbit.rotation.y = -t * (this.awakened ? 0.72 : 0.24);

    // Animate Sunken Observatory Star-Chart Astrolabe
    if (this.astrolabe) {
      const aSpin = this.observatoryAwake ? 1.45 : 0.48;
      this.astroR1.rotation.z = t * aSpin;
      this.astroR1.rotation.x = 0.42 + Math.sin(t * 0.7) * 0.2;
      this.astroR2.rotation.y = -t * aSpin * 0.8;
      this.astroR2.rotation.z = t * aSpin * 0.4;
      this.astrolabe.position.y = this.observatoryPos.y + 0.2 + Math.sin(t * 1.6) * 0.14;
    }

    if (this._waveAge >= 0) {
      this._waveAge += dt;
      const u = clamp(this._waveAge / 1.4, 0, 1);
      const ease = 1 - Math.pow(1 - u, 2.5);
      this.waveRing.scale.setScalar(1 + ease * 42);
      this.waveMat.opacity = (1 - u) * 0.75;
      if (u >= 1) {
        this._waveAge = -1;
        this.waveRing.visible = false;
      }
    }
  }
}
