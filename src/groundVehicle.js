// Shared ground-vehicle helpers and FX builders used by Rover and SpeederBike.
// Stays outside the static boot graph (imported only by deferred vehicle modules).
import * as THREE from 'three';
import { clamp, damp } from './util.js';

export const UP = new THREE.Vector3(0, 1, 0);
export const HANDS_ON = 0.35; // how far a stick goes over before it counts as steering

export const key = (keys, ...codes) => codes.some((c) => keys.has(c));

// The short way round from angle a to b.
export function turn(a, b) {
  const d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  return d < -Math.PI ? d + Math.PI * 2 : d;
}

// Third-person chase camera with mouse orbit that eases back after aiming.
export class ChaseCam {
  constructor({
    aimHold = 1.5, damping = 1.2, liftMin = -0.6, liftMax = 1.2,
    liftScale = 0.5, lerpRate = 5, lookAhead = 0, lookY = 1.4,
  } = {}) {
    this.pos = new THREE.Vector3();
    this._cfg = { aimHold, damping, liftMin, liftMax, liftScale, lerpRate, lookAhead, lookY };
    this.reset();
  }

  reset() {
    this.first = true;
    this.orbit = 0;
    this.lift = 0;
    this.aimHold = 0;
  }

  update(camera, target, forward, dist, height, dt, lookDX, lookDY, hold = false) {
    const c = this._cfg;
    const aiming = lookDX !== 0 || lookDY !== 0 || hold;
    const returnDt = aiming ? 0 : Math.max(0, dt - this.aimHold);
    this.aimHold = aiming ? c.aimHold : Math.max(0, this.aimHold - dt);
    this.orbit = damp(this.orbit - lookDX * 0.004, 0, c.damping, returnDt);
    this.lift = clamp(damp(this.lift - lookDY * 0.003, 0, c.damping, returnDt), c.liftMin, c.liftMax);
    const f = forward.clone().setY(0).normalize().applyAxisAngle(UP, this.orbit);
    const desired = target.clone().addScaledVector(f, -dist).addScaledVector(UP, height + this.lift * dist * c.liftScale);
    if (this.first) { this.pos.copy(desired); this.first = false; }
    else this.pos.lerp(desired, 1 - Math.exp(-c.lerpRate * dt));
    camera.position.copy(this.pos);
    camera.lookAt(target.x + f.x * c.lookAhead, target.y + c.lookY, target.z + f.z * c.lookAhead);
  }
}

// Instanced dust particle pool shared by ground vehicles.
export class DustPool {
  constructor(mesh, cfg) {
    this.mesh = mesh || null;
    this.cfg = cfg;
    this.count = cfg.count;
    this._acc = 0;
    this._idx = 0;
    this._particles = Array.from({ length: this.count }, () => ({
      life: 0, maxLife: cfg.initMaxLife, size: 1,
      pos: new THREE.Vector3(), vel: new THREE.Vector3(),
    }));
    this._m = new THREE.Matrix4();
    this._c = new THREE.Color();
  }

  reset() {
    this._acc = 0;
    for (const d of this._particles) d.life = 0;
    if (this.mesh) this.mesh.count = 0;
  }

  spawn(x, y, z, vx, vy, vz, size, color) {
    if (!this.mesh) return;
    const slot = this._idx++ % this.count;
    const d = this._particles[slot];
    d.life = d.maxLife = this.cfg.life[0] + Math.random() * this.cfg.life[1];
    d.size = size;
    d.pos.set(x, y, z);
    d.vel.set(vx, vy, vz);
    this.mesh.setColorAt(slot, color);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  burst(count, colorHex, vehicle) {
    if (!this.mesh) return;
    const c = this.cfg;
    this._c.setHex(colorHex);
    const y = (vehicle.world.floorAt(vehicle.x, vehicle.z, vehicle.group.position.y) ?? 0) + c.burstY;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * c.burstAngle;
      const spd = c.burstSpd[0] + Math.random() * c.burstSpd[1];
      this.spawn(
        vehicle.x + Math.cos(a) * 1.1, y, vehicle.z + Math.sin(a) * 1.1,
        Math.cos(a) * spd, c.burstVy[0] + Math.random() * c.burstVy[1], Math.sin(a) * spd,
        c.burstSize[0] + Math.random() * c.burstSize[1], this._c,
      );
    }
  }

  update(dt, { vehicle, forward, hotBoost, color }) {
    if (!this.mesh) return;
    const c = this.cfg;
    if (!vehicle.airborne && Math.abs(vehicle.speed) > c.minSpeed) {
      this._acc += dt * (vehicle.drifting ? c.rates[0] : hotBoost ? c.rates[1] : c.rates[2]);
      const rx = -forward.z, rz = forward.x;
      while (this._acc >= 1) {
        this._acc -= 1;
        const side = (this._idx % 2 === 0 ? 1 : -1) * c.sideOff;
        const px = vehicle.x - forward.x * c.backOff + rx * side + (Math.random() - 0.5) * c.posJitter;
        const pz = vehicle.z - forward.z * c.backOff + rz * side + (Math.random() - 0.5) * c.posJitter;
        const py = (vehicle.world.floorAt(px, pz, vehicle.group.position.y) ?? 0) + c.yOff;
        const back = c.backVel[0] + Math.abs(vehicle.speed) * c.backVel[1];
        const sMul = vehicle.drifting ? c.sideVel[0] : c.sideVel[1];
        const jx = c.velJitter ? (Math.random() - 0.5) * c.velJitter : 0;
        const jz = c.velJitter ? (Math.random() - 0.5) * c.velJitter : 0;
        this.spawn(
          px, py, pz,
          -forward.x * back + rx * side * sMul + jx,
          c.vy[0] + Math.random() * c.vy[1],
          -forward.z * back + rz * side * sMul + jz,
          (vehicle.drifting ? c.sizes[0] : hotBoost ? c.sizes[1] : c.sizes[2]) + Math.random() * c.sizes[3],
          color,
        );
      }
    }
    let any = false;
    const dragFactor = Math.exp(-c.drag * dt);
    for (let i = 0; i < this.count; i++) {
      const d = this._particles[i];
      if (d.life > 0) {
        any = true;
        d.life = Math.max(0, d.life - dt);
        d.vel.multiplyScalar(dragFactor);
        d.vel.y += c.rise * dt;
        d.pos.addScaledVector(d.vel, dt);
      }
      const u = d.life > 0 ? 1 - d.life / d.maxLife : 1;
      const sc = d.life > 0 ? d.size * (c.scale[0] + u * c.scale[1]) * Math.min(1, (d.life / d.maxLife) * 2.5) : 0;
      this._m.makeScale(sc, sc * c.scale[2], sc).setPosition(d.pos);
      this.mesh.setMatrixAt(i, this._m);
    }
    this.mesh.count = any ? this.count : 0;
    if (any) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

const ADVANCE_OFFSETS = [0, 0.3, 0.6, 0.95, 1.3];

// Roll forward, or glance along an obstacle instead of stopping dead.
// Returns false when nothing within 75 degrees of the bow is open.
export function advanceGroundVehicle(vehicle, dt, steer, { margin, turnRate, dragMul }) {
  const run = vehicle.speed * dt;
  if (!run) return true;
  const side = Math.sign(steer) || vehicle.dodge || 1;
  for (const off of ADVANCE_OFFSETS) {
    for (const s of off ? [side, -side] : [1]) {
      const a = vehicle.heading + s * off, d = run * Math.cos(off);
      const x = vehicle.x + Math.cos(a) * d, z = vehicle.z - Math.sin(a) * d;
      if (!vehicle.world.free(x, z, margin, vehicle.group)) continue;
      vehicle.x = x;
      vehicle.z = z;
      vehicle.dodge = off ? s : 0;
      if (off) {
        vehicle.heading += s * Math.min(off, turnRate * dt);
        vehicle.speed = damp(vehicle.speed, 0, dragMul * Math.sin(off), dt);
      }
      return true;
    }
  }
  vehicle.dodge = 0;
  return false;
}

export function computeExitSpot(x, z, forward, offset) {
  return new THREE.Vector3(x - forward.z * offset, 0, z + forward.x * offset);
}

// Toggleable volumetric headlight beam(s) + pooled PointLight (intensity 0 when off).
export function buildHeadlights(group, beamMat, {
  beamRadius, beamLength, positions, rotZ,
  lightPos, lightColor, lightDistance, lightDecay, lightPriority = 8, lightPool = null,
}) {
  const headlights = new THREE.Group();
  const beamGeo = new THREE.ConeGeometry(beamRadius, beamLength, 12, 1, true);
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.translate(beamLength * 0.5, 0, 0);
  for (const [x, y, z] of positions) {
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(x, y, z);
    beam.rotation.z = rotZ;
    beam.layers.set(1);
    headlights.add(beam);
  }
  let headLight;
  if (lightPool) {
    headLight = lightPool.register({
      position: lightPos, color: lightColor, intensity: 0,
      distance: lightDistance, decay: lightDecay, priority: lightPriority, parent: group, snap: true,
    });
  } else {
    headLight = new THREE.PointLight(lightColor, 0, lightDistance, lightDecay);
    headLight.position.set(lightPos[0], lightPos[1], lightPos[2]);
    group.add(headLight);
  }
  headlights.visible = false;
  group.add(headlights);
  return { headlights, headLight };
}

// Twin rear plasma boost plumes (layer 1 for bloom without outlines).
export function buildBoostPlumes(group, { outer, inner, positions }) {
  const boostPlumes = new THREE.Group();
  const outerGeo = new THREE.ConeGeometry(outer.radius, outer.length, 10, 1, true);
  outerGeo.rotateZ(-Math.PI / 2);
  outerGeo.translate(outer.translateX ?? -outer.length * 0.5, 0, 0);
  const innerGeo = new THREE.ConeGeometry(inner.radius, inner.length, 8, 1, true);
  innerGeo.rotateZ(-Math.PI / 2);
  innerGeo.translate(inner.translateX ?? -inner.length * 0.5, 0, 0);
  const boostOuterMat = new THREE.MeshBasicMaterial({ color: outer.color, transparent: true, opacity: outer.opacity, depthWrite: false, side: THREE.DoubleSide });
  const boostInnerMat = new THREE.MeshBasicMaterial({ color: inner.color, transparent: true, opacity: inner.opacity, depthWrite: false, side: THREE.DoubleSide });
  for (const [x, y, z] of positions) {
    const outerMesh = new THREE.Mesh(outerGeo, boostOuterMat);
    const innerMesh = new THREE.Mesh(innerGeo, boostInnerMat);
    outerMesh.position.set(x, y, z);
    innerMesh.position.set(x, y, z);
    outerMesh.layers.set(1);
    innerMesh.layers.set(1);
    boostPlumes.add(outerMesh, innerMesh);
  }
  boostPlumes.visible = false;
  group.add(boostPlumes);
  return { boostPlumes, boostOuterMat };
}

// Rear brake / drift glow strips (layer 1).
export function buildBrakeLamps(group, { color, opacity = 0.95, size, positions }) {
  const brakeLamps = new THREE.Group();
  const brakeMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity });
  const brakeGeo = new THREE.BoxGeometry(size[0], size[1], size[2]);
  for (const [x, y, z] of positions) {
    const lamp = new THREE.Mesh(brakeGeo, brakeMat);
    lamp.position.set(x, y, z);
    lamp.layers.set(1);
    brakeLamps.add(lamp);
  }
  brakeLamps.visible = false;
  group.add(brakeLamps);
  return brakeLamps;
}

// World-space instanced dust mesh (0 draw cost when parked).
export function buildDustMesh(scene, { radius, count, baseColor, opacity = 0.62 }) {
  const dustMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity, depthWrite: false });
  const dustMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(radius, 0), dustMat, count);
  dustMesh.layers.set(1);
  dustMesh.frustumCulled = false;
  dustMesh.count = 0;
  const c = baseColor instanceof THREE.Color ? baseColor : new THREE.Color(baseColor);
  for (let i = 0; i < count; i++) dustMesh.setColorAt(i, c);
  if (dustMesh.instanceColor) dustMesh.instanceColor.needsUpdate = true;
  scene.add(dustMesh);
  return dustMesh;
}
