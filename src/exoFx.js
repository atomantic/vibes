// Exo-suit 3D traversal VFX: pooled instanced thruster sparks & Serath dust wakes
// for Exo-Dash, Power Slide, Jetpack plumes, and Kinetic Ground Slam shockwaves.
// Every mesh sits on layer 1 so the toon normal/outline pass never inks them.
import * as THREE from 'three';
import { clamp } from './util.js';

const PARTICLE_COUNT = 128;
const SLAM_DUR = 0.65;

const COL_DASH = new THREE.Color(0x8ef4ff);
const COL_DUST = new THREE.Color(0xd9a8e6);
const COL_SPARK = new THREE.Color(0xffd97a);
const COL_SLAM_CORE = new THREE.Color(0x8ef4ff);
const COL_SLAM_OUTER = new THREE.Color(0xffa6e6);

export class ExoFx {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.frustumCulled = false;

    // --- Expanding double shockwave rings + translucent flash disc for Ground Slam
    const innerGeo = new THREE.RingGeometry(0.68, 1.0, 36);
    innerGeo.rotateX(-Math.PI / 2);
    this.innerRingMat = new THREE.MeshBasicMaterial({
      color: COL_SLAM_CORE, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, fog: false,
    });
    this.innerRing = new THREE.Mesh(innerGeo, this.innerRingMat);
    this.innerRing.layers.set(1);
    this.innerRing.visible = false;

    const outerGeo = new THREE.RingGeometry(0.84, 1.0, 42);
    outerGeo.rotateX(-Math.PI / 2);
    this.outerRingMat = new THREE.MeshBasicMaterial({
      color: COL_SLAM_OUTER, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, fog: false,
    });
    this.outerRing = new THREE.Mesh(outerGeo, this.outerRingMat);
    this.outerRing.layers.set(1);
    this.outerRing.visible = false;

    const discGeo = new THREE.CircleGeometry(1.0, 32);
    discGeo.rotateX(-Math.PI / 2);
    this.discMat = new THREE.MeshBasicMaterial({
      color: 0xa6f4ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, fog: false,
    });
    this.disc = new THREE.Mesh(discGeo, this.discMat);
    this.disc.layers.set(1);
    this.disc.visible = false;

    // --- Pooled instanced particles (sparks, dust puffs, jet embers, slam shards)
    const partGeo = new THREE.OctahedronGeometry(1, 0);
    const partMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
    this.mesh = new THREE.InstancedMesh(partGeo, partMat, PARTICLE_COUNT);
    this.mesh.layers.set(1);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;

    this.particles = Array.from({ length: PARTICLE_COUNT }, () => ({
      life: 0,
      maxLife: 1,
      size: 0.12,
      gravity: 8,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
    }));
    for (let i = 0; i < PARTICLE_COUNT; i++) this.mesh.setColorAt(i, COL_DASH);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    this._cursor = 0;
    this._emitAcc = 0;
    this._hasActive = false;
    this.slam = null; // { age, dur, radius, x, y, z }
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this._v = new THREE.Vector3();

    this.group.add(this.innerRing, this.outerRing, this.disc, this.mesh);
    if (scene) scene.add(this.group);
  }

  _spawn(pos, vel, { color = COL_DASH, size = 0.12, life = 0.45, gravity = 8 } = {}) {
    const idx = this._cursor++ % PARTICLE_COUNT;
    const p = this.particles[idx];
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.size = size;
    p.life = life;
    p.maxLife = life;
    p.gravity = gravity;
    this._hasActive = true;
    this.mesh.setColorAt(idx, color);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  triggerDash(pos, dirX, dirZ) {
    const baseX = pos.x - dirX * 0.4;
    const baseY = pos.y + 0.9;
    const baseZ = pos.z - dirZ * 0.4;
    for (let i = 0; i < 16; i++) {
      const spread = (i / 16) * Math.PI * 2;
      const r = 0.35 + (i % 3) * 0.16;
      this._p.set(
        baseX + Math.cos(spread) * r,
        baseY + ((i % 5) - 2) * 0.14,
        baseZ + Math.sin(spread) * r,
      );
      this._v.set(
        -dirX * (6 + (i % 4) * 2.2) + Math.cos(spread) * 2.2,
        0.5 + (i % 3) * 0.5,
        -dirZ * (6 + (i % 4) * 2.2) + Math.sin(spread) * 2.2,
      );
      this._spawn(
        this._p,
        this._v,
        { color: i % 4 === 0 ? COL_SPARK : COL_DASH, size: 0.08 + (i % 3) * 0.03, life: 0.28 + (i % 3) * 0.08, gravity: 3.5 },
      );
    }
  }

  triggerWallSpark(pos, side = 1) {
    for (let i = 0; i < 6; i++) {
      this._p.set(
        pos.x + (i % 2 === 0 ? 0.28 : -0.18) * side,
        pos.y + 0.35 + (i % 3) * 0.22,
        pos.z + ((i % 3) - 1) * 0.16,
      );
      this._v.set(
        -side * (2.2 + (i % 3) * 0.8),
        1.6 + (i % 3) * 0.9,
        ((i % 5) - 2) * 1.1,
      );
      this._spawn(this._p, this._v, {
        color: i % 2 === 0 ? COL_SPARK : COL_DASH,
        size: 0.065 + (i % 2) * 0.03,
        life: 0.22 + (i % 3) * 0.06,
        gravity: 9.5,
      });
    }
  }

  triggerSlam(pos, power = 1) {
    const radius = 9.5 + power * 2.5;
    this.slam = { age: 0, dur: SLAM_DUR, radius, x: pos.x, y: pos.y + 0.18, z: pos.z };
    this.innerRing.position.set(pos.x, pos.y + 0.18, pos.z);
    this.outerRing.position.set(pos.x, pos.y + 0.22, pos.z);
    this.disc.position.set(pos.x, pos.y + 0.12, pos.z);
    this.innerRing.scale.setScalar(0.5);
    this.outerRing.scale.setScalar(0.7);
    this.disc.scale.setScalar(0.6);
    this.innerRing.visible = this.outerRing.visible = this.disc.visible = true;

    const count = Math.min(36, Math.round(20 + power * 10));
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (i % 3) * 0.11;
      const ring = 0.6 + (i % 4) * 0.35;
      this._p.set(pos.x + Math.cos(a) * ring, pos.y + 0.2, pos.z + Math.sin(a) * ring);
      const out = (5.5 + (i % 5) * 1.6) * clamp(power, 0.7, 1.5);
      this._v.set(Math.cos(a) * out, 3.2 + (i % 4) * 1.4, Math.sin(a) * out);
      const col = i % 3 === 0 ? COL_SLAM_CORE : i % 3 === 1 ? COL_DUST : COL_SPARK;
      this._spawn(this._p, this._v, { color: col, size: 0.11 + (i % 3) * 0.05, life: 0.45 + (i % 4) * 0.12, gravity: 14 });
    }
  }

  update(dt, { visible = true, pos = null, vel = null, sliding = false, jetting = false } = {}) {
    this.group.visible = visible;
    if (!visible) return;

    // Continuous wakes for Power Slide and Jetpack
    if (pos && (sliding || jetting)) {
      this._emitAcc += dt;
      const rate = sliding ? 0.032 : 0.04;
      while (this._emitAcc >= rate) {
        this._emitAcc -= rate;
        if (sliding && vel) {
          const side = (this._cursor % 2 === 0 ? 1 : -1) * 0.36;
          this._p.set(pos.x + side, pos.y + 0.16, pos.z + (this._cursor % 3 - 1) * 0.25);
          this._v.set(-vel.x * 0.28 + side * 2.5, 1.4 + (this._cursor % 3) * 0.5, -vel.z * 0.28);
          this._spawn(this._p, this._v, {
            color: this._cursor % 3 === 0 ? COL_SPARK : COL_DUST,
            size: this._cursor % 3 === 0 ? 0.07 : 0.15,
            life: 0.34,
            gravity: 5.5,
          });
        }
        if (jetting) {
          const a = (this._cursor * 1.7) % (Math.PI * 2);
          this._p.set(pos.x + Math.cos(a) * 0.28, pos.y + 0.55, pos.z + Math.sin(a) * 0.28);
          this._v.set(Math.cos(a) * 1.2, -5.5 - (this._cursor % 3) * 1.2, Math.sin(a) * 1.2);
          this._spawn(this._p, this._v, {
            color: this._cursor % 2 === 0 ? COL_DASH : COL_SPARK,
            size: 0.09 + (this._cursor % 2) * 0.04,
            life: 0.26,
            gravity: 2,
          });
        }
      }
    } else {
      this._emitAcc = 0;
    }

    // Animate Ground Slam shockwave rings
    if (this.slam) {
      this.slam.age += dt;
      const u = clamp(this.slam.age / this.slam.dur, 0, 1);
      const ease = 1 - Math.pow(1 - u, 2.6);
      const fade = (1 - u) * (1 - u);
      this.innerRing.scale.setScalar(0.5 + ease * this.slam.radius * 0.85);
      this.outerRing.scale.setScalar(0.7 + ease * this.slam.radius);
      this.disc.scale.setScalar(0.6 + ease * this.slam.radius * 0.55);
      this.innerRingMat.opacity = fade * 0.88;
      this.outerRingMat.opacity = fade * 0.65;
      this.discMat.opacity = fade * 0.24;
      if (u >= 1) {
        this.slam = null;
        this.innerRing.visible = this.outerRing.visible = this.disc.visible = false;
      }
    }

    // Step pooled particles
    if (!this._hasActive) return;
    let alive = 0;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const p = this.particles[i];
      if (p.life <= 0) {
        this._m.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this._m);
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        this._m.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this._m);
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      const sc = p.size * clamp(p.life / p.maxLife, 0, 1);
      this._m.compose(p.pos, this._q, this._s.setScalar(sc));
      this.mesh.setMatrixAt(i, this._m);
      alive++;
    }
    this.mesh.count = alive > 0 ? PARTICLE_COUNT : 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this._hasActive = alive > 0;
  }

  reset() {
    this.slam = null;
    this.innerRing.visible = this.outerRing.visible = this.disc.visible = false;
    this._emitAcc = 0;
    this._hasActive = false;
    for (const p of this.particles) p.life = 0;
    this.mesh.count = 0;
  }
}
