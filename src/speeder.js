// Zephyr-9 Skimmer: Moebius-inspired hover speeder bike for Serath's plains.
// Local +X is forward (matching Rover). Deferred exterior module with zero
// runtime dependencies.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { clamp, damp } from './util.js';

const UP = new THREE.Vector3(0, 1, 0);
const HANDS_ON = 0.35;
const DUST_COUNT = 56;
const CHASE_AIM_HOLD = 1.25;

const DUST_NORMAL = new THREE.Color(0xdcc2ec);
const DUST_DRIFT = new THREE.Color(0xff9ce0);
const DUST_BOOST = new THREE.Color(0x7ef6ff);
const DUST_SLING = new THREE.Color(0xffd966);
const PLUME_CYAN = new THREE.Color(0x7ef6ff);
const PLUME_GOLD = new THREE.Color(0xffd25e);

function turn(a, b) {
  const d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  return d < -Math.PI ? d + Math.PI * 2 : d;
}

class SpeederChaseCam {
  constructor() {
    this.pos = new THREE.Vector3();
    this.reset();
  }

  reset() {
    this.first = true;
    this.orbit = 0;
    this.lift = 0;
    this.aimHold = 0;
  }

  update(camera, target, forward, dist, height, dt, lookDX, lookDY, hold = false) {
    const aiming = lookDX !== 0 || lookDY !== 0 || hold;
    const returnDt = aiming ? 0 : Math.max(0, dt - this.aimHold);
    this.aimHold = aiming ? CHASE_AIM_HOLD : Math.max(0, this.aimHold - dt);
    this.orbit = damp(this.orbit - lookDX * 0.004, 0, 1.8, returnDt);
    this.lift = clamp(damp(this.lift - lookDY * 0.003, 0, 1.8, returnDt), -0.5, 1.1);
    const f = forward.clone().setY(0).normalize().applyAxisAngle(UP, this.orbit);
    const desired = target.clone().addScaledVector(f, -dist).addScaledVector(UP, height + this.lift * dist * 0.42);
    if (this.first) { this.pos.copy(desired); this.first = false; }
    else this.pos.lerp(desired, 1 - Math.exp(-8.5 * dt));
    camera.position.copy(this.pos);
    camera.lookAt(target.x + f.x * 2.5, target.y + 0.95, target.z + f.z * 2.5);
  }
}

export function buildSpeeder(scene, mats, at, { lightPool = null } = {}) {
  const b = new Builder();

  // Central sculpted Moebius fuselage & carbon keel
  b.box(2.5, 0.44, 0.68, mats.hull, -0.05, 0.88, 0);
  b.box(2.15, 0.24, 0.86, mats.hullDark, -0.15, 0.62, 0);
  // Sloped nose cowling
  const nose = new THREE.BoxGeometry(1.15, 0.34, 0.64);
  nose.rotateZ(-0.28);
  nose.translate(1.25, 0.86, 0);
  b.add(nose, mats.rust, { angle: 48 });
  // Rider saddle & rear cowl hump
  b.box(0.88, 0.16, 0.48, mats.screenBody, -0.45, 1.16, 0);
  const cowl = new THREE.BoxGeometry(0.95, 0.38, 0.62);
  cowl.rotateZ(0.24);
  cowl.translate(-1.25, 1.06, 0);
  b.add(cowl, mats.rust, { angle: 48 });

  // Swept translucent windscreen
  const screen = new THREE.PlaneGeometry(0.72, 0.56);
  screen.rotateY(Math.PI / 2);
  screen.rotateZ(0.58);
  screen.translate(0.55, 1.32, 0);
  b.add(screen, mats.canopy, { ink: false });

  // Handlebars + glowing holo speed arc mount
  b.cyl(0.035, 0.035, 0.92, 8, mats.frame, 0.28, 1.3, 0, { rotX: Math.PI / 2, ink: false });
  b.box(0.08, 0.18, 0.08, mats.hullDark, 0.32, 1.18, 0, { rotZ: -0.25, ink: false });

  // Exposed glowing turbine core inside chassis bay
  b.cyl(0.26, 0.26, 0.72, 12, mats.corePlasma, 0.3, 0.72, 0, { rotX: Math.PI / 2, ink: false });

  // Twin elongated forward repulsor forks (x = +0.9..+2.85, z = ±0.42)
  for (const sz of [-1, 1]) {
    const z = sz * 0.42;
    b.box(2.05, 0.18, 0.2, mats.hullDark, 1.88, 0.72, z);
    const fin = new THREE.BoxGeometry(1.65, 0.3, 0.12);
    fin.rotateX(sz * -0.26);
    fin.translate(1.85, 0.88, z + sz * 0.08);
    b.add(fin, sz > 0 ? mats.hull : mats.rust, { angle: 48 });
    // Tip vane blade
    b.box(0.55, 0.14, 0.06, mats.rust, 2.75, 0.76, z + sz * 0.16, { rotY: sz * 0.18 });
    // Forward twin pulse cannon barrel
    b.cyl(0.042, 0.056, 0.75, 8, mats.hullDark, 2.48, 0.72, z + sz * 0.02, { rotZ: Math.PI / 2 });
    b.cyl(0.05, 0.05, 0.08, 8, mats.corePlasma, 2.86, 0.72, z + sz * 0.02, { rotZ: Math.PI / 2, ink: false });
  }

  // Twin rear vectoring stabilizer wings (z = ±0.72) + plasma afterburner nozzles
  for (const sz of [-1, 1]) {
    const wing = new THREE.BoxGeometry(1.25, 0.08, 0.56);
    wing.rotateX(sz * 0.35);
    wing.rotateY(sz * -0.22);
    wing.translate(-1.35, 0.88, sz * 0.68);
    b.add(wing, mats.hull, { angle: 45 });
    const tip = new THREE.BoxGeometry(0.45, 0.22, 0.07);
    tip.rotateZ(0.28);
    tip.translate(-1.7, 0.98, sz * 0.92);
    b.add(tip, mats.rust, { angle: 45 });
    // Afterburner nozzle housing
    b.cyl(0.18, 0.14, 0.44, 10, mats.hullDark, -1.82, 0.86, sz * 0.28, { rotZ: Math.PI / 2 });
    b.cyl(0.12, 0.12, 0.06, 10, mats.corePlasma, -2.04, 0.86, sz * 0.28, { rotZ: Math.PI / 2, ink: false });
  }

  // Headlight emitter lens
  b.box(0.08, 0.14, 0.34, mats.lightWarm, 1.72, 0.96, 0, { ink: false });
  // Rear brake strip base
  for (const sz of [-1, 1]) {
    b.box(0.06, 0.1, 0.2, mats.redLamp, -1.78, 1.04, sz * 0.24, { ink: false });
  }

  const group = b.finish(scene);

  // Ventral cyan repulsor hover rings & emissive strips (layer 1, un-inked)
  const repulsorGlow = new THREE.Group();
  const repMat = new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide });
  const hoverRingGeo = new THREE.TorusGeometry(0.48, 0.045, 6, 18);
  hoverRingGeo.rotateX(Math.PI / 2);
  for (const x of [-0.75, 1.35]) {
    const ring = new THREE.Mesh(hoverRingGeo, repMat);
    ring.position.set(x, 0.42, 0);
    ring.layers.set(1);
    repulsorGlow.add(ring);
  }
  const stripGeo = new THREE.BoxGeometry(1.65, 0.04, 0.08);
  for (const sz of [-1, 1]) {
    const strip = new THREE.Mesh(stripGeo, repMat);
    strip.position.set(1.85, 0.62, sz * 0.42);
    strip.layers.set(1);
    repulsorGlow.add(strip);
  }
  group.add(repulsorGlow);

  // Holo speed arc above handlebars
  const speedArc = new THREE.Mesh(
    new THREE.TorusGeometry(0.28, 0.018, 6, 16, Math.PI),
    new THREE.MeshBasicMaterial({ color: 0x8ef4ff, transparent: true, opacity: 0.85, depthWrite: false }),
  );
  speedArc.position.set(0.4, 1.4, 0);
  speedArc.rotation.y = Math.PI / 2;
  speedArc.layers.set(1);
  group.add(speedArc);

  // Toggleable volumetric headlight beam + pooled PointLight (intensity 0 when off)
  const headlights = new THREE.Group();
  const beamGeo = new THREE.ConeGeometry(2.8, 18, 12, 1, true);
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.translate(9.0, 0, 0);
  const beam = new THREE.Mesh(beamGeo, mats.beam);
  beam.position.set(1.78, 0.92, 0);
  beam.rotation.z = -0.08;
  beam.layers.set(1);
  headlights.add(beam);
  let headLight;
  if (lightPool) {
    headLight = lightPool.register({
      position: [6.2, 1.2, 0],
      color: 0xfff2d8,
      intensity: 0,
      distance: 32,
      decay: 1.7,
      priority: 8,
      parent: group,
      snap: true,
    });
  } else {
    headLight = new THREE.PointLight(0xfff2d8, 0, 32, 1.7);
    headLight.position.set(6.2, 1.2, 0);
    group.add(headLight);
  }
  headlights.visible = false;
  group.add(headlights);

  // Twin rear plasma thruster plumes (layer 1)
  const boostPlumes = new THREE.Group();
  const outerPlumeGeo = new THREE.ConeGeometry(0.18, 2.8, 10, 1, true);
  outerPlumeGeo.rotateZ(-Math.PI / 2);
  outerPlumeGeo.translate(-1.4, 0, 0);
  const innerPlumeGeo = new THREE.ConeGeometry(0.09, 1.85, 8, 1, true);
  innerPlumeGeo.rotateZ(-Math.PI / 2);
  innerPlumeGeo.translate(-0.92, 0, 0);
  const boostOuterMat = new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide });
  const boostInnerMat = new THREE.MeshBasicMaterial({ color: 0xfff4cc, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide });
  for (const sz of [-1, 1]) {
    const outer = new THREE.Mesh(outerPlumeGeo, boostOuterMat);
    const inner = new THREE.Mesh(innerPlumeGeo, boostInnerMat);
    outer.position.set(-2.06, 0.86, sz * 0.28);
    inner.position.set(-2.06, 0.86, sz * 0.28);
    outer.layers.set(1);
    inner.layers.set(1);
    boostPlumes.add(outer, inner);
  }
  boostPlumes.visible = false;
  group.add(boostPlumes);

  // Brake / drift rear glow strips
  const brakeLamps = new THREE.Group();
  const brakeMat = new THREE.MeshBasicMaterial({ color: 0xff465c, transparent: true, opacity: 0.95 });
  const brakeGeo = new THREE.BoxGeometry(0.09, 0.14, 0.26);
  for (const sz of [-1, 1]) {
    const lamp = new THREE.Mesh(brakeGeo, brakeMat);
    lamp.position.set(-1.82, 1.04, sz * 0.24);
    lamp.layers.set(1);
    brakeLamps.add(lamp);
  }
  brakeLamps.visible = false;
  group.add(brakeLamps);

  // Vertical cyan holographic digistruct beam for Field Summon animation
  const summonBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.1, 1.85, 22, 14, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
  );
  summonBeam.position.set(0.25, 10.5, 0);
  summonBeam.layers.set(1);
  summonBeam.visible = false;
  group.add(summonBeam);

  // World-space sand wakes & plasma contrail motes (0 draw cost when parked)
  const dustMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.62, depthWrite: false });
  const dustMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.26, 0), dustMat, DUST_COUNT);
  dustMesh.layers.set(1);
  dustMesh.frustumCulled = false;
  dustMesh.count = 0;
  for (let i = 0; i < DUST_COUNT; i++) dustMesh.setColorAt(i, DUST_NORMAL);
  if (dustMesh.instanceColor) dustMesh.instanceColor.needsUpdate = true;
  scene.add(dustMesh);

  group.position.copy(at);
  const muzzleOffsets = [new THREE.Vector3(2.8, 0.72, -0.44), new THREE.Vector3(2.8, 0.72, 0.44)];
  const obstacle = { x0: -2.0, x1: 2.6, z0: -1.0, z1: 1.0, y0: -0.6, y1: 1.8, frame: group };
  return {
    group,
    boostPlumes,
    boostOuterMat,
    repulsorGlow,
    headlights,
    headLight,
    brakeLamps,
    summonBeam,
    dustMesh,
    muzzleOffsets,
    obstacle,
  };
}

const key = (keys, ...codes) => codes.some((c) => keys.has(c));

export class SpeederBike {
  constructor(parts, world, { onEvent = null } = {}) {
    this.isSpeeder = true;
    this.group = parts.group;
    this.boostPlumes = parts.boostPlumes || null;
    this.boostOuterMat = parts.boostOuterMat || null;
    this.repulsorGlow = parts.repulsorGlow || null;
    this.headlightGroup = parts.headlights || null;
    this.headLight = parts.headLight || null;
    this.brakeLamps = parts.brakeLamps || null;
    this.summonBeam = parts.summonBeam || null;
    this.dustMesh = parts.dustMesh || null;
    this.muzzleOffsets = parts.muzzleOffsets || [new THREE.Vector3(2.8, 0.72, -0.44), new THREE.Vector3(2.8, 0.72, 0.44)];
    this.world = world;
    this.onEvent = onEvent;

    this.headlights = false;
    this.x = this.group.position.x;
    this.z = this.group.position.z;
    this.home = { x: this.x, z: this.z };
    this.heading = 0;
    this.speed = 0;
    this.throttle = 0;
    this.dodge = 0;
    this.facing = null;
    this.pitch = 0;
    this.roll = 0;

    this.boostFuel = 1;
    this.boosting = false;
    this.boostLock = false;
    this.boostRegenDelay = 0;
    this.surgeTimer = 0;
    this.drifting = false;
    this.driftCharge = 0;
    this.driftAngle = 0;
    this.braking = false;

    this.airY = 0;
    this.vy = 0;
    this.airborne = false;
    this.jumpCool = 0;
    this.squash = 0;
    this.turnRoll = 0;
    this.accelPitch = 0;
    this.fovKick = 0;
    this.cannonCool = 0;
    this.cannonHeat = 0;
    this._barrelIdx = 0;
    this.summonT = 0;

    this._camDist = 6.8;
    this._spaceWas = false;
    this._fxClock = 0;
    this._dustAcc = 0;
    this._dustIdx = 0;
    this._dust = Array.from({ length: DUST_COUNT }, () => ({
      life: 0,
      maxLife: 0.55,
      size: 1,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
    }));
    this._m = new THREE.Matrix4();
    this._c = new THREE.Color();
    this._origin = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this.cam = new SpeederChaseCam();
    this.euler = new THREE.Euler();
    this.place();
  }

  get forward() { return new THREE.Vector3(Math.cos(this.heading), 0, -Math.sin(this.heading)); }

  toggleHeadlights() {
    this._setHeadlights(!this.headlights);
    return this.headlights;
  }

  _setHeadlights(on) {
    this.headlights = on;
    if (this.headlightGroup) this.headlightGroup.visible = on;
    if (this.headLight) this.headLight.intensity = on ? 30 : 0;
  }

  surge(fuelGain = 0.35, speedAdd = 9, duration = 0.9) {
    this.boostFuel = clamp(this.boostFuel + fuelGain, 0, 1);
    if (this.boostFuel >= 0.14) this.boostLock = false;
    this.surgeTimer = Math.max(this.surgeTimer, duration);
    this.speed = clamp(Math.max(this.speed + speedAdd, 26), -10, 48);
  }

  summon(x, z, heading = this.heading) {
    this.x = x;
    this.z = z;
    this.heading = heading;
    this.speed = 0;
    this.throttle = 0;
    this.boosting = false;
    this.drifting = false;
    this.driftCharge = 0;
    this.driftAngle = 0;
    this.airY = 0;
    this.vy = 0;
    this.airborne = false;
    this.summonT = 0.65;
    if (this.summonBeam) this.summonBeam.visible = true;
    this.cam.reset();
    this.place();
    this._spawnBurst(10, 0x7ef6ff);
    this.onEvent?.('summon', { x, z, heading });
  }

  park() {
    this.speed = 0;
    this.throttle = 0;
    this.boosting = false;
    this.surgeTimer = 0;
    this.drifting = false;
    this.driftCharge = 0;
    this.driftAngle = 0;
    this.braking = false;
    this.airY = 0;
    this.vy = 0;
    this.airborne = false;
    this.squash = 0;
    this.turnRoll = 0;
    this.accelPitch = 0;
    this.fovKick = 0;
    this._spaceWas = false;
    this.summonT = 0;
    this.group.scale.setScalar(1);
    if (this.summonBeam) this.summonBeam.visible = false;
    if (this.boostPlumes) this.boostPlumes.visible = false;
    if (this.brakeLamps) this.brakeLamps.visible = false;
    this.place();
  }

  reset() {
    this._setHeadlights(false);
    this.x = this.home.x;
    this.z = this.home.z;
    this.heading = 0;
    this.pitch = 0;
    this.roll = 0;
    this.boostFuel = 1;
    this.boostLock = false;
    this.boostRegenDelay = 0;
    this.jumpCool = 0;
    this.cannonCool = 0;
    this.cannonHeat = 0;
    this._camDist = 6.8;
    this._dustAcc = 0;
    for (const d of this._dust) d.life = 0;
    if (this.dustMesh) this.dustMesh.count = 0;
    this.cam.reset();
    this.park();
  }

  place() {
    const h = this.world.floorAt(this.x, this.z, this.group.position.y) ?? 0;
    const hover = Math.sin(this._fxClock * 5.2) * 0.08;
    this.group.position.set(this.x, h + 1.15 + hover + this.airY + this.squash, this.z);
    this.euler.set(this.roll + this.turnRoll, this.heading + this.driftAngle, this.pitch + this.accelPitch, 'YZX');
    this.group.quaternion.setFromEuler(this.euler);
    this.group.updateMatrixWorld(true);
  }

  _spawnDust(x, y, z, vx, vy, vz, size, color) {
    if (!this.dustMesh) return;
    const slot = this._dustIdx++ % DUST_COUNT;
    const d = this._dust[slot];
    d.life = d.maxLife = 0.42 + Math.random() * 0.24;
    d.size = size;
    d.pos.set(x, y, z);
    d.vel.set(vx, vy, vz);
    this.dustMesh.setColorAt(slot, color);
    if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.needsUpdate = true;
  }

  _spawnBurst(count, colorHex) {
    if (!this.dustMesh) return;
    this._c.setHex(colorHex);
    const y = (this.world.floorAt(this.x, this.z, this.group.position.y) ?? 0) + 0.35;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.35;
      const spd = 3.2 + Math.random() * 2.8;
      this._spawnDust(
        this.x + Math.cos(a) * 1.1,
        y,
        this.z + Math.sin(a) * 1.1,
        Math.cos(a) * spd,
        1.6 + Math.random() * 1.4,
        Math.sin(a) * spd,
        0.9 + Math.random() * 0.4,
        this._c,
      );
    }
  }

  _updateDust(dt, f, hotBoost) {
    if (!this.dustMesh) return;
    if (!this.airborne && Math.abs(this.speed) > 8) {
      const rate = this.drifting ? 46 : hotBoost ? 38 : 18;
      this._dustAcc += dt * rate;
      const rx = -f.z, rz = f.x;
      const color = this.surgeTimer > 0
        ? DUST_SLING
        : this.drifting ? DUST_DRIFT : hotBoost ? DUST_BOOST : DUST_NORMAL;
      while (this._dustAcc >= 1) {
        this._dustAcc -= 1;
        const side = (this._dustIdx % 2 === 0 ? 1 : -1) * 0.72;
        const px = this.x - f.x * 1.6 + rx * side + (Math.random() - 0.5) * 0.2;
        const pz = this.z - f.z * 1.6 + rz * side + (Math.random() - 0.5) * 0.2;
        const py = (this.world.floorAt(px, pz, this.group.position.y) ?? 0) + 0.24;
        this._spawnDust(
          px, py, pz,
          -f.x * (3.5 + Math.abs(this.speed) * 0.14) + rx * side * (this.drifting ? 2.4 : 0.6),
          0.9 + Math.random() * 1.0,
          -f.z * (3.5 + Math.abs(this.speed) * 0.14) + rz * side * (this.drifting ? 2.4 : 0.6),
          (this.drifting ? 0.95 : hotBoost ? 0.85 : 0.62) + Math.random() * 0.3,
          color,
        );
      }
    }
    let any = false;
    for (let i = 0; i < DUST_COUNT; i++) {
      const d = this._dust[i];
      if (d.life > 0) {
        any = true;
        d.life = Math.max(0, d.life - dt);
        d.vel.multiplyScalar(Math.exp(-3.2 * dt));
        d.vel.y += 0.45 * dt;
        d.pos.addScaledVector(d.vel, dt);
      }
      const u = d.life > 0 ? 1 - d.life / d.maxLife : 1;
      const sc = d.life > 0 ? d.size * (0.4 + u * 1.2) * Math.min(1, (d.life / d.maxLife) * 2.5) : 0;
      this._m.makeScale(sc, sc * 0.72, sc).setPosition(d.pos);
      this.dustMesh.setMatrixAt(i, this._m);
    }
    this.dustMesh.count = any ? DUST_COUNT : 0;
    if (any) this.dustMesh.instanceMatrix.needsUpdate = true;
  }

  _tickSummon(dt) {
    if (this.summonT <= 0) return;
    this.summonT = Math.max(0, this.summonT - dt);
    const u = 1 - this.summonT / 0.65;
    const sc = 0.25 + Math.min(1, u * 1.35) * 0.75;
    this.group.scale.set(sc, 0.4 + Math.min(1, u * 1.2) * 0.6, sc);
    if (this.summonBeam) {
      this.summonBeam.visible = this.summonT > 0;
      if (this.summonBeam.visible) {
        const s = Math.max(0.05, 1 - u);
        this.summonBeam.scale.set(s, 1, s);
      }
    }
    if (this.summonT <= 0) {
      this.group.scale.setScalar(1);
      if (this.summonBeam) this.summonBeam.visible = false;
    }
  }

  update(dt, input, camera) {
    const { keys, lookDX, lookDY } = input;
    if (dt <= 0) {
      this.cam.update(camera, this.group.position, this.forward, this._camDist, 2.35, 0, 0, 0);
      return;
    }
    this._fxClock += dt;
    this._tickSummon(dt);
    const ax = input.axis?.x || 0, ay = input.axis?.y || 0;
    const padDrive = input.padDrive || null;
    const padAccel = padDrive ? (padDrive.throttle - padDrive.brake) : 0;
    const throttle = clamp((key(keys, 'KeyW', 'ArrowUp') ? 1 : 0) - (key(keys, 'KeyS', 'ArrowDown') ? 1 : 0) + ay + padAccel, -1, 1);
    this.throttle = throttle;
    let steer = clamp((key(keys, 'KeyA', 'ArrowLeft') ? 1 : 0) - (key(keys, 'KeyD', 'ArrowRight') ? 1 : 0) - ax, -1, 1);
    const at = this.facing?.pos;
    if (at) {
      const dx = at.x - this.x, dz = at.z - this.z;
      if (Math.abs(steer) > HANDS_ON || throttle < 0 || Math.hypot(dx, dz) < 10) this.facing = null;
      else steer = clamp(turn(this.heading, Math.atan2(-dz, dx)) * 2.2, -1, 1);
    }

    // --- Repulsor Hop (Space)
    if (this.jumpCool > 0) this.jumpCool = Math.max(0, this.jumpCool - dt);
    const spaceHeld = key(keys, 'Space');
    const wantJump = Boolean(input.jump) || (spaceHeld && !this._spaceWas);
    this._spaceWas = spaceHeld;
    if (wantJump && !this.airborne && this.jumpCool <= 0) {
      this.airborne = true;
      this.vy = 10.5;
      this.airY = 0.08;
      this.squash = 0.14;
      this.drifting = false;
      this.driftCharge = 0;
      this._spawnBurst(7, 0x7ef6ff);
      this.onEvent?.('jump', { speed: this.speed });
    }

    // --- Carve-Drift & Slingshot Release (KeyX / Touch DRIFT)
    const handbrake = key(keys, 'KeyX') || Boolean(input.drift);
    const wasDrifting = this.drifting;
    if (!this.airborne && handbrake && this.speed > 7) {
      this.drifting = true;
      this.braking = false;
      if (Math.abs(steer) > 0.15) {
        this.driftCharge = Math.min(1, this.driftCharge + dt * 1.15);
        this.boostFuel = Math.min(1, this.boostFuel + dt * 0.2);
      }
    } else {
      if (wasDrifting && !this.airborne && this.driftCharge >= 0.4) {
        const power = clamp(this.driftCharge, 0.4, 1);
        this.surge(0.35 * power, 9 * power, 0.9 * power);
        this._spawnBurst(8, 0xffd966);
        this.onEvent?.('driftBoost', { power });
      }
      this.drifting = false;
      this.driftCharge = 0;
      this.braking = !this.airborne && handbrake;
    }

    // --- Afterburner Boost (Shift / Touch run / Gamepad RT)
    if (this.surgeTimer > 0) this.surgeTimer = Math.max(0, this.surgeTimer - dt);
    const wantBoost = (key(keys, 'ShiftLeft', 'ShiftRight') || Boolean(input.boost)) && throttle >= 0 && !this.braking;
    if (this.boostLock && this.boostFuel >= 0.14) this.boostLock = false;
    const wasBoosting = this.boosting;
    this.boosting = !this.boostLock && wantBoost && this.boostFuel > 0.005;
    if (this.boosting) {
      if (!wasBoosting) this.onEvent?.('boostStart', { fuel: this.boostFuel });
      this.boostFuel = Math.max(0, this.boostFuel - dt * 0.28);
      this.boostRegenDelay = 0.4;
      if (this.boostFuel <= 0.001) {
        this.boostFuel = 0;
        this.boostLock = true;
        this.boosting = false;
      }
    } else if (this.boostRegenDelay > 0) {
      this.boostRegenDelay = Math.max(0, this.boostRegenDelay - dt);
    } else {
      this.boostFuel = Math.min(1, this.boostFuel + dt * 0.28);
    }

    const hotBoost = this.boosting || this.surgeTimer > 0;
    const targetMax = this.surgeTimer > 0 ? 48 : this.boosting ? 44 : 24;
    if (this.braking) {
      this.speed = damp(this.speed, 0, 6.5, dt);
    } else if (this.speed > targetMax) {
      this.speed = Math.max(targetMax, damp(this.speed, targetMax, 2.0, dt));
    } else {
      const accelRate = this.speed < 0 || throttle < 0 ? 14 : this.boosting ? 30 : 18;
      const push = this.boosting && throttle === 0 ? 0.85 : throttle;
      this.speed = clamp(this.speed + push * accelRate * dt, -10, targetMax);
    }
    if (!this.braking) {
      const drag = this.drifting ? 0.25 : (throttle || this.boosting) ? 0.08 : 1.5;
      this.speed = damp(this.speed, 0, drag, dt);
    }

    const steerRate = this.airborne ? 0.85 : this.drifting ? 2.8 : 2.0;
    this.heading += steer * steerRate * Math.tanh(this.speed / 6) * dt;

    if (!this._advance(dt, steer)) this.speed *= -0.25;
    const f = this.forward;

    // --- Vertical repulsor hop kinematics (low-G glide)
    if (this.airborne) {
      this.vy -= 13.5 * dt;
      this.airY += this.vy * dt;
      if (this.airY <= 0) {
        const impact = Math.abs(this.vy);
        this.airY = 0;
        this.vy = 0;
        this.airborne = false;
        this.jumpCool = 0.28;
        this.squash = -clamp(impact * 0.036, 0.1, 0.34);
        this._spawnBurst(8, 0x7ef6ff);
        this.onEvent?.('land', { impact });
      }
    }
    this.squash = damp(this.squash, 0, 10, dt);

    // Terrain contour tracking + aggressive lean-into-turns banking!
    const fl = this.world.floorAt;
    const refY = this.group.position.y;
    const h = fl(this.x, this.z, refY) ?? 0;
    const hf = fl(this.x + f.x * 1.8, this.z + f.z * 1.8, refY) ?? h;
    const hb = fl(this.x - f.x * 1.8, this.z - f.z * 1.8, refY) ?? h;
    this.pitch = damp(this.pitch, this.airborne ? clamp(this.vy * 0.035, -0.22, 0.28) : Math.atan2(hf - hb, 3.6), 9, dt);
    this.roll = damp(this.roll, 0, 9, dt);

    const speedFactor = clamp(Math.abs(this.speed) / 20, 0, 1.35);
    // Negative roll banks INWARD toward the turn like a real speeder bike.
    const wantBank = clamp(-steer * speedFactor * (this.drifting ? 0.56 : 0.44), -0.58, 0.58);
    this.turnRoll = damp(this.turnRoll, wantBank, 9, dt);
    this.driftAngle = damp(this.driftAngle, this.drifting ? steer * 0.42 : 0, 9, dt);
    const wantAccelPitch = this.braking || throttle < 0 ? -0.07 * speedFactor : hotBoost ? 0.075 : throttle > 0 ? 0.032 : 0;
    this.accelPitch = damp(this.accelPitch, this.airborne ? 0 : wantAccelPitch, 8, dt);

    const hover = Math.sin(this._fxClock * 5.2) * 0.08;
    const targetY = h + 1.15 + hover + this.airY + this.squash;
    this.group.position.set(this.x, this.airborne ? targetY : damp(this.group.position.y, targetY, 14, dt), this.z);
    this.euler.set(this.roll + this.turnRoll, this.heading + this.driftAngle, this.pitch + this.accelPitch, 'YZX');
    this.group.quaternion.setFromEuler(this.euler);

    if (this.boostPlumes) {
      this.boostPlumes.visible = hotBoost || Math.abs(this.speed) > 10;
      if (this.boostPlumes.visible) {
        const flicker = 0.85 + 0.25 * Math.sin(this._fxClock * 56);
        const len = (this.surgeTimer > 0 ? 1.6 : this.boosting ? 1.3 : 0.6) * flicker;
        this.boostPlumes.scale.set(len, 0.9 + 0.14 * flicker, 0.9 + 0.14 * flicker);
        if (this.boostOuterMat) this.boostOuterMat.color.copy(this.surgeTimer > 0 ? PLUME_GOLD : PLUME_CYAN);
      }
    }
    if (this.repulsorGlow) {
      const pulse = 0.92 + 0.12 * Math.sin(this._fxClock * 7.5);
      this.repulsorGlow.scale.set(1, pulse, 1);
    }
    if (this.brakeLamps) {
      this.brakeLamps.visible = this.braking || this.drifting || (throttle < 0 && this.speed > 0.5);
    }
    this._updateDust(dt, f, hotBoost);
    this.group.updateMatrixWorld(true);

    // Twin forward pulse cannons
    if (this.cannonCool > 0) this.cannonCool = Math.max(0, this.cannonCool - dt);
    if (this.cannonHeat > 0) this.cannonHeat = Math.max(0, this.cannonHeat - dt * 0.45);
    if (input.fire && this.cannonCool <= 0) {
      this.cannonCool = 0.11;
      this.cannonHeat = Math.min(1, this.cannonHeat + 0.08);
      const off = this.muzzleOffsets[this._barrelIdx++ % this.muzzleOffsets.length];
      this._origin.copy(off).applyMatrix4(this.group.matrixWorld);
      this._dir.copy(f).setY(clamp(this.pitch * 0.4, -0.2, 0.2)).normalize();
      this.onEvent?.('fire', { origin: this._origin.clone(), dir: this._dir.clone() });
    }

    // Dynamic chase camera: tight & low, widens aggressively at boost speed!
    const wantDist = 6.8 + (hotBoost ? 2.1 : 0) + (this.airborne ? 0.8 : 0);
    this._camDist = damp(this._camDist, wantDist, 6, dt);
    const speedRatio = clamp((Math.abs(this.speed) - 18) / 28, 0, 1);
    this.fovKick = damp(this.fovKick, (hotBoost ? 11.5 : this.drifting ? 4.5 : 0) + speedRatio * 5.5, 7, dt);
    this.cam.update(camera, this.group.position, f, this._camDist, 2.35, dt, lookDX, lookDY, Boolean(input.fire));
  }

  _advance(dt, steer) {
    const run = this.speed * dt;
    if (!run) return true;
    const side = Math.sign(steer) || this.dodge || 1;
    for (const off of [0, 0.3, 0.6, 0.95, 1.3]) {
      for (const s of off ? [side, -side] : [1]) {
        const a = this.heading + s * off, d = run * Math.cos(off);
        const x = this.x + Math.cos(a) * d, z = this.z - Math.sin(a) * d;
        if (!this.world.free(x, z, 1.3, this.group)) continue;
        this.x = x;
        this.z = z;
        this.dodge = off ? s : 0;
        if (off) {
          this.heading += s * Math.min(off, 2.6 * dt);
          this.speed = damp(this.speed, 0, 2.2 * Math.sin(off), dt);
        }
        return true;
      }
    }
    this.dodge = 0;
    return false;
  }

  exitSpot() {
    const f = this.forward;
    return new THREE.Vector3(this.x - f.z * 2.2, 0, this.z + f.x * 2.2);
  }
}
