// 3D First-Choir Crucible Endless Arena set-piece in Serath's Southern Basin.
// 0 dynamic lights (pure toon merged static geometry + layer-1 emissive bloom),
// 8 canted monolith pylons, central interactive Obelisk, 4 tactical cover walls,
// 2 kinetic rim launch pads, and a wave-reactive holographic overhead halo.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { CRUCIBLE_SITE } from './worldData.js';

const TAU = Math.PI * 2;
const ARENA_RADIUS = 19.5;
const LAUNCH_RADIUS = 13.5;

export class CrucibleArena {
  constructor(scene, { ground = () => -1.5, mats = null, onLaunch = null } = {}) {
    this.scene = scene;
    this.ground = ground;
    this.onLaunch = onLaunch;
    this.center = new THREE.Vector3(CRUCIBLE_SITE.x, ground(CRUCIBLE_SITE.x, CRUCIBLE_SITE.z), CRUCIBLE_SITE.z);
    this.radius = ARENA_RADIUS;
    this.root = new THREE.Group();
    this.root.position.copy(this.center);
    this.obstacles = [];
    this.launchPads = [];
    this._launchCd = 0;
    this._disposables = [];

    const mkMat = (color) => new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.24 });
    const basalt = mats?.panelDark || mkMat(0x2c263f);
    const ceramic = mats?.wall || mkMat(0xded4ec);
    const accent = mats?.frame || mkMat(0x524870);
    const gold = mkMat(0xd99238);
    if (!mats?.panelDark) this._disposables.push(basalt);
    if (!mats?.wall) this._disposables.push(ceramic);
    if (!mats?.frame) this._disposables.push(accent);
    this._disposables.push(gold);

    const b = new Builder({ asyncInk: true });

    // Raised stepped center dais around the Crucible Obelisk
    b.cyl(2.4, 3.1, 0.55, 8, basalt, 0, 0.27, 0);
    b.cyl(1.65, 2.0, 0.32, 8, ceramic, 0, 0.68, 0);
    b.cyl(0.58, 0.85, 2.6, 6, basalt, 0, 2.0, 0);
    b.cyl(0.7, 0.7, 0.18, 6, gold, 0, 3.35, 0);

    // 8 canted monolithic outer perimeter pylons forming the Crucible crown
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + Math.PI / 8;
      const px = Math.cos(a) * ARENA_RADIUS;
      const pz = Math.sin(a) * ARENA_RADIUS;
      const py = ground(this.center.x + px, this.center.z + pz) - this.center.y;
      const rotY = -a + Math.PI / 2;
      b.box(2.2, 1.1, 2.0, basalt, px, py + 0.5, pz, { rotY });
      b.box(1.45, 7.6, 1.15, i % 2 === 0 ? basalt : ceramic, px * 0.96, py + 4.4, pz * 0.96, { rotY, rotX: 0.14 });
      b.box(0.55, 6.0, 0.38, gold, px * 0.92, py + 4.6, pz * 0.92, { rotY, rotX: 0.14, ink: false });
      this.obstacles.push({
        x0: this.center.x + px - 1.2,
        x1: this.center.x + px + 1.2,
        z0: this.center.z + pz - 1.2,
        z1: this.center.z + pz + 1.2,
        y0: this.center.y + py - 1.0,
        y1: this.center.y + py + 9.0,
      });
    }

    // 4 angled chest-high tactical cover walls at 10.5 m radius
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4;
      const cx = Math.cos(a) * 10.5;
      const cz = Math.sin(a) * 10.5;
      const cy = ground(this.center.x + cx, this.center.z + cz) - this.center.y;
      const rotY = -a;
      b.box(0.65, 1.45, 3.6, ceramic, cx, cy + 0.72, cz, { rotY });
      b.box(0.75, 0.22, 3.7, basalt, cx, cy + 1.5, cz, { rotY });
      this.obstacles.push({
        x0: this.center.x + cx - 1.45,
        x1: this.center.x + cx + 1.45,
        z0: this.center.z + cz - 1.45,
        z1: this.center.z + cz + 1.45,
        y0: this.center.y + cy - 0.5,
        y1: this.center.y + cy + 1.75,
      });
    }

    // 2 Kinetic Rim Launch Pads at West (-X) and East (+X) for aerial Borderlands gunplay
    for (const side of [-1, 1]) {
      const lx = side * LAUNCH_RADIUS;
      const lz = 0;
      const ly = ground(this.center.x + lx, this.center.z + lz) - this.center.y;
      b.cyl(1.75, 2.05, 0.34, 10, accent, lx, ly + 0.17, lz);
      const padGlowMat = new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.78 });
      const padRing = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.09, 6, 20), padGlowMat);
      padRing.rotation.x = Math.PI / 2;
      padRing.position.set(lx, ly + 0.4, lz);
      padRing.layers.set(1);
      this.root.add(padRing);
      this._disposables.push(padGlowMat, padRing.geometry);
      this.launchPads.push({
        worldPos: new THREE.Vector3(this.center.x + lx, this.center.y + ly + 0.4, this.center.z + lz),
        ring: padRing,
        mat: padGlowMat,
      });
    }

    this._staticGroup = b.finish(this.root);

    // Central floating Obelisk Crystal & Dual Spinning Rings (Layer 1 bloom)
    this._coreMat = new THREE.MeshBasicMaterial({ color: 0xffb84d });
    this._coreGeo = new THREE.OctahedronGeometry(0.92, 0);
    this.core = new THREE.Mesh(this._coreGeo, this._coreMat);
    this.core.scale.set(0.85, 1.55, 0.85);
    this.core.position.set(0, 4.75, 0);
    this.core.layers.set(1);

    this._ringMatA = new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.85 });
    this._ringGeoA = new THREE.TorusGeometry(1.7, 0.07, 6, 28);
    this.ringA = new THREE.Mesh(this._ringGeoA, this._ringMatA);
    this.ringA.position.set(0, 4.75, 0);
    this.ringA.layers.set(1);

    this._ringMatB = new THREE.MeshBasicMaterial({ color: 0xff9a42, transparent: true, opacity: 0.72 });
    this._ringGeoB = new THREE.TorusGeometry(2.3, 0.055, 6, 32);
    this.ringB = new THREE.Mesh(this._ringGeoB, this._ringMatB);
    this.ringB.position.set(0, 4.75, 0);
    this.ringB.layers.set(1);

    // Overhead Arena Perimeter Wave Halo (shifts color with active wave / boss surge)
    this._haloMat = new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.42 });
    this._haloGeo = new THREE.TorusGeometry(ARENA_RADIUS - 0.8, 0.16, 6, 48);
    this.halo = new THREE.Mesh(this._haloGeo, this._haloMat);
    this.halo.rotation.x = Math.PI / 2;
    this.halo.position.set(0, 9.2, 0);
    this.halo.layers.set(1);

    // Ground perimeter ring indicator (layer 1, subtle glow)
    this._floorRingMat = new THREE.MeshBasicMaterial({
      color: 0xffb84d, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide,
    });
    this._floorRingGeo = new THREE.RingGeometry(ARENA_RADIUS - 0.45, ARENA_RADIUS, 48);
    this.floorRing = new THREE.Mesh(this._floorRingGeo, this._floorRingMat);
    this.floorRing.rotation.x = -Math.PI / 2;
    this.floorRing.position.set(0, 0.18, 0);
    this.floorRing.layers.set(1);

    this.root.add(this.core, this.ringA, this.ringB, this.halo, this.floorRing);
    this._disposables.push(
      this._coreMat, this._coreGeo,
      this._ringMatA, this._ringGeoA,
      this._ringMatB, this._ringGeoB,
      this._haloMat, this._haloGeo,
      this._floorRingMat, this._floorRingGeo,
    );

    // Central obelisk obstacle
    this.obstacles.push({
      x0: this.center.x - 1.5,
      x1: this.center.x + 1.5,
      z0: this.center.z - 1.5,
      z1: this.center.z + 1.5,
      y0: this.center.y - 0.5,
      y1: this.center.y + 4.0,
    });

    this.obeliskPos = new THREE.Vector3(this.center.x, this.center.y + 2.2, this.center.z);
    scene?.add(this.root);
  }

  // Generate well-spaced spawn coordinates inside the arena perimeter for a wave.
  spawnPoints(count = 4, wave = 1) {
    const pts = [];
    const n = Math.max(1, count);
    const baseAngle = wave * 0.78;
    for (let i = 0; i < n; i++) {
      const a = baseAngle + (i / n) * TAU;
      const dist = 13.5 + (i % 2) * 2.8;
      const x = this.center.x + Math.cos(a) * dist;
      const z = this.center.z + Math.sin(a) * dist;
      pts.push(new THREE.Vector3(x, this.ground(x, z), z));
    }
    return pts;
  }

  update(dt, t, { visible = true, crucibleState = null, playerPos = null, controls = null } = {}) {
    this.root.visible = visible;
    if (!visible) return;
    const step = Math.min(Math.max(dt || 0, 0), 0.1);
    if (this._launchCd > 0) this._launchCd = Math.max(0, this._launchCd - step);

    const active = Boolean(crucibleState?.active);
    const boss = Boolean(crucibleState?.bossWave);
    const spin = active ? (boss ? 2.6 : 1.7) : 0.75;

    this.core.position.y = 4.75 + Math.sin(t * 2.4) * 0.24;
    this.core.rotation.y = t * spin;
    this.ringA.rotation.set(t * 0.7 * spin, t * 0.9 * spin, 0.35);
    this.ringB.rotation.set(-t * 0.55 * spin, t * 0.65 * spin, -0.45);
    this.halo.rotation.z = t * (active ? 0.45 : 0.14);

    const haloHex = boss ? 0xff4c6b : active ? 0xffb84d : 0x7ef6ff;
    this._haloMat.color.setHex(haloHex);
    this._haloMat.opacity = active ? 0.68 + 0.16 * Math.sin(t * 5.0) : 0.32;
    this._coreMat.color.setHex(boss ? 0xff5c72 : active ? 0xffe488 : 0xffb84d);
    this._floorRingMat.color.setHex(haloHex);
    this._floorRingMat.opacity = active ? 0.45 : 0.22;

    // Launch pad pulse & player sky-vault impulse
    for (let i = 0; i < this.launchPads.length; i++) {
      const lp = this.launchPads[i];
      const pulse = 0.85 + 0.15 * Math.sin(t * 4.5 + i * Math.PI);
      lp.ring.scale.setScalar(pulse);
      lp.mat.opacity = active ? 0.9 : 0.65;
      if (playerPos && controls && this._launchCd <= 0 && controls.mode === 'walk') {
        const dx = playerPos.x - lp.worldPos.x;
        const dz = playerPos.z - lp.worldPos.z;
        const dy = Math.abs(playerPos.y - lp.worldPos.y);
        if (dx * dx + dz * dz <= 2.3 * 2.3 && dy <= 2.4) {
          this._launchCd = 1.4;
          if (controls.vel) {
            controls.vel.y = Math.max(controls.vel.y || 0, 17.5);
            controls.grounded = false;
          }
          this.onLaunch?.(lp.worldPos);
        }
      }
    }
  }

  dispose() {
    this.root.parent?.remove(this.root);
    this._staticGroup?.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
    });
    for (const d of this._disposables) d?.dispose?.();
    this._disposables.length = 0;
  }
}
