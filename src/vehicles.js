import * as THREE from 'three';
import { clamp, damp, lerp } from './util.js';
import { SurfaceFlight } from './surfaceFlight.js';

const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const key = (keys, ...codes) => codes.some((c) => keys.has(c));
const UP = new THREE.Vector3(0, 1, 0);

// The short way round from angle a to b.
function turn(a, b) {
  const d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  return d < -Math.PI ? d + Math.PI * 2 : d;
}
const lerpAngle = (a, b, t) => a + turn(a, b) * t;

const HANDS_ON = 0.35; // how far a stick goes over before it counts as steering

const CHASE_AIM_HOLD = 1.5;

// Third-person chase camera with a mouse orbit that eases back after aiming.
export class ChaseCam {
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
    this.orbit = damp(this.orbit - lookDX * 0.004, 0, 1.2, returnDt);
    this.lift = clamp(damp(this.lift - lookDY * 0.003, 0, 1.2, returnDt), -0.6, 1.2);
    const f = forward.clone().setY(0).normalize().applyAxisAngle(UP, this.orbit);
    const desired = target.clone().addScaledVector(f, -dist).addScaledVector(UP, height + this.lift * dist * 0.5);
    if (this.first) { this.pos.copy(desired); this.first = false; }
    else this.pos.lerp(desired, 1 - Math.exp(-5 * dt));
    camera.position.copy(this.pos);
    camera.lookAt(target.x, target.y + 1.4, target.z);
  }
}

const DUST_COUNT = 40;
const DUST_NORMAL = new THREE.Color(0xcab2e0);
const DUST_DRIFT = new THREE.Color(0xf0b2e6);
const DUST_BOOST = new THREE.Color(0x8ef4ff);
const DUST_DRIFT_HOT = new THREE.Color(0xffd97a);
const PLUME_CYAN = new THREE.Color(0x7ef6ff);
const PLUME_GOLD = new THREE.Color(0xffcf6e);

export class Rover {
  constructor(group, wheels, world, {
    headlightGroup = null,
    headLight = null,
    steerPivots = [],
    boostPlumes = null,
    boostOuterMat = null,
    jumpPlumes = null,
    jumpMat = null,
    brakeLamps = null,
    dustMesh = null,
    onEvent = null,
  } = {}) {
    this.group = group;
    this.wheels = wheels;
    this.steerPivots = steerPivots;
    this.world = world; // { floorAt(x, z, near?), free(x, z, margin, skipFrame) }
    this.headlightGroup = headlightGroup;
    this.headLight = headLight;
    this.boostPlumes = boostPlumes;
    this.boostOuterMat = boostOuterMat;
    this.jumpPlumes = jumpPlumes;
    this.jumpMat = jumpMat;
    this.brakeLamps = brakeLamps;
    this.dustMesh = dustMesh;
    this.onEvent = onEvent;
    this.headlights = false;
    this.x = group.position.x;
    this.z = group.position.z;
    // Remember where the rover was parked at boot so a fresh expedition can
    // put it back rather than leave it wherever the last lap left it.
    this.home = { x: this.x, z: this.z };
    this.heading = 0;
    this.speed = 0;
    this.throttle = 0;
    this.dodge = 0; // which way round an obstacle: 1 port, -1 starboard
    this.facing = null; // { pos }: where to steer for while nobody else does
    this.pitch = 0;
    this.roll = 0;
    // Exocraft dynamics: turbo cell, powerslide drift, low-G jump jets & suspension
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
    this.jumpFlare = 0;
    this.squash = 0;
    this.steerAngle = 0;
    this.turnRoll = 0;
    this.accelPitch = 0;
    this.fovKick = 0;
    this._camDist = 8.5;
    this._spaceWas = false;
    this._fxClock = 0;
    this._dustAcc = 0;
    this._dustIdx = 0;
    this._dust = Array.from({ length: DUST_COUNT }, () => ({
      life: 0,
      maxLife: 0.65,
      size: 1,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
    }));
    this._m = new THREE.Matrix4();
    this._c = new THREE.Color();
    this.cam = new ChaseCam();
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
    if (this.headLight) this.headLight.intensity = on ? 26 : 0;
  }

  // Refills boost fuel and kicks a short afterburner surge (used by Circuit
  // gates and charged drift releases).
  surge(fuelGain = 0.35, speedAdd = 5.5, duration = 0.65) {
    this.boostFuel = clamp(this.boostFuel + fuelGain, 0, 1);
    if (this.boostFuel >= 0.16) this.boostLock = false;
    this.surgeTimer = Math.max(this.surgeTimer, duration);
    this.speed = clamp(Math.max(this.speed + speedAdd, 12), -7, 30);
  }

  // Settles the rover down safely when the driver exits without moving it home.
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
    this.jumpFlare = 0;
    this.squash = 0;
    this.steerAngle = 0;
    this.turnRoll = 0;
    this.accelPitch = 0;
    this.fovKick = 0;
    this._spaceWas = false;
    for (const p of this.steerPivots) p.rotation.y = 0;
    if (this.boostPlumes) this.boostPlumes.visible = false;
    if (this.jumpPlumes) this.jumpPlumes.visible = false;
    if (this.brakeLamps) this.brakeLamps.visible = false;
    this.place();
  }

  // Park the rover back in its home spot. Called by the New-expedition reset,
  // so it must restore everything visible: position, heading, speed, and
  // headlights — anything else left behind is a stale vehicle in the world.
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
    this._camDist = 8.5;
    this._dustAcc = 0;
    for (const d of this._dust) d.life = 0;
    if (this.dustMesh) this.dustMesh.count = 0;
    this.cam.reset();
    this.park();
  }

  place() {
    const h = this.world.floorAt(this.x, this.z, this.group.position.y) ?? 0;
    this.group.position.set(this.x, h + 0.5 + this.airY + this.squash, this.z);
    this.euler.set(this.roll + this.turnRoll, this.heading + this.driftAngle, this.pitch + this.accelPitch, 'YZX');
    this.group.quaternion.setFromEuler(this.euler);
    this.group.updateMatrixWorld(true);
  }

  _spawnDust(x, y, z, vx, vy, vz, size, color) {
    if (!this.dustMesh) return;
    const d = this._dust[this._dustIdx++ % DUST_COUNT];
    d.life = d.maxLife = 0.5 + Math.random() * 0.28;
    d.size = size;
    d.pos.set(x, y, z);
    d.vel.set(vx, vy, vz);
    this.dustMesh.setColorAt((this._dustIdx - 1) % DUST_COUNT, color);
    if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.needsUpdate = true;
  }

  _spawnDustBurst(count, colorHex) {
    if (!this.dustMesh) return;
    this._c.setHex(colorHex);
    const y = (this.world.floorAt(this.x, this.z, this.group.position.y) ?? 0) + 0.2;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 2.6 + Math.random() * 2.2;
      this._spawnDust(
        this.x + Math.cos(a) * 1.1,
        y,
        this.z + Math.sin(a) * 1.1,
        Math.cos(a) * spd,
        1.4 + Math.random() * 1.2,
        Math.sin(a) * spd,
        0.95 + Math.random() * 0.45,
        this._c,
      );
    }
  }

  _updateDust(dt, f, hotBoost) {
    if (!this.dustMesh) return;
    if (!this.airborne && Math.abs(this.speed) > 7) {
      const rate = this.drifting ? 34 : hotBoost ? 24 : 11;
      this._dustAcc += dt * rate;
      const rx = -f.z, rz = f.x;
      const color = this.drifting
        ? (this.driftCharge >= 0.45 ? DUST_DRIFT_HOT : DUST_DRIFT)
        : hotBoost ? DUST_BOOST : DUST_NORMAL;
      while (this._dustAcc >= 1) {
        this._dustAcc -= 1;
        const side = (this._dustIdx % 2 === 0 ? 1 : -1) * 1.05;
        const px = this.x - f.x * 1.55 + rx * side + (Math.random() - 0.5) * 0.25;
        const pz = this.z - f.z * 1.55 + rz * side + (Math.random() - 0.5) * 0.25;
        const py = (this.world.floorAt(px, pz, this.group.position.y) ?? 0) + 0.16;
        this._spawnDust(
          px, py, pz,
          -f.x * (2.5 + Math.abs(this.speed) * 0.15) + rx * side * (this.drifting ? 1.8 : 0.4) + (Math.random() - 0.5) * 0.8,
          1.2 + Math.random() * 1.1,
          -f.z * (2.5 + Math.abs(this.speed) * 0.15) + rz * side * (this.drifting ? 1.8 : 0.4) + (Math.random() - 0.5) * 0.8,
          (this.drifting ? 1.05 : hotBoost ? 0.9 : 0.72) + Math.random() * 0.35,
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
        d.vel.multiplyScalar(Math.exp(-2.8 * dt));
        d.vel.y += 0.6 * dt;
        d.pos.addScaledVector(d.vel, dt);
      }
      const u = d.life > 0 ? 1 - d.life / d.maxLife : 1;
      const sc = d.life > 0 ? d.size * (0.45 + u * 1.35) * Math.min(1, (d.life / d.maxLife) * 2.5) : 0;
      this._m.makeScale(sc, sc * 0.8, sc).setPosition(d.pos);
      this.dustMesh.setMatrixAt(i, this._m);
    }
    this.dustMesh.count = any ? DUST_COUNT : 0;
    if (any) this.dustMesh.instanceMatrix.needsUpdate = true;
  }

  update(dt, input, camera) {
    const { keys, lookDX, lookDY } = input;
    if (dt <= 0) {
      this.cam.update(camera, this.group.position, this.forward, this._camDist, 3.2, 0, 0, 0);
      return;
    }
    this._fxClock += dt;
    const ax = input.axis?.x || 0, ay = input.axis?.y || 0;
    const padDrive = input.padDrive || null;
    const padAccel = padDrive ? (padDrive.throttle - padDrive.brake) : 0;
    const throttle = clamp((key(keys, 'KeyW', 'ArrowUp') ? 1 : 0) - (key(keys, 'KeyS', 'ArrowDown') ? 1 : 0) + ay + padAccel, -1, 1);
    this.throttle = throttle;
    let steer = clamp((key(keys, 'KeyA', 'ArrowLeft') ? 1 : 0) - (key(keys, 'KeyD', 'ArrowRight') ? 1 : 0) - ax, -1, 1);
    const at = this.facing?.pos;
    if (at) {
      const dx = at.x - this.x, dz = at.z - this.z;
      if (Math.abs(steer) > HANDS_ON || throttle < 0 || Math.hypot(dx, dz) < 9) this.facing = null;
      else steer = clamp(turn(this.heading, Math.atan2(-dz, dx)) * 2, -1, 1);
    }

    // --- Jump Thrusters (Space): 0.72G Serath hop
    if (this.jumpCool > 0) this.jumpCool = Math.max(0, this.jumpCool - dt);
    if (this.jumpFlare > 0) this.jumpFlare = Math.max(0, this.jumpFlare - dt);
    const spaceHeld = key(keys, 'Space');
    const wantJump = Boolean(input.jump) || (spaceHeld && !this._spaceWas);
    this._spaceWas = spaceHeld;
    if (wantJump && !this.airborne && this.jumpCool <= 0) {
      this.airborne = true;
      this.vy = 7.6;
      this.airY = 0.05;
      this.jumpFlare = 0.42;
      this.squash = 0.12;
      this.drifting = false;
      this.driftCharge = 0;
      this._spawnDustBurst(6, 0x8ef4ff);
      this.onEvent?.('jump', { speed: this.speed });
    }

    // --- Powerslide Drift & Handbrake (KeyX / touch DRIFT)
    const handbrake = key(keys, 'KeyX') || Boolean(input.drift);
    const wasDrifting = this.drifting;
    if (!this.airborne && handbrake && this.speed > 5.5) {
      this.drifting = true;
      this.braking = false;
      if (Math.abs(steer) > 0.2) {
        this.driftCharge = Math.min(1, this.driftCharge + dt * 0.9);
        this.boostFuel = Math.min(1, this.boostFuel + dt * 0.16);
      }
    } else {
      if (wasDrifting && !this.airborne && this.driftCharge >= 0.45) {
        const power = clamp(this.driftCharge, 0.45, 1);
        this.surge(0.28 * power, 5.5 * power, 0.72 * power);
        this.onEvent?.('driftBoost', { power });
        this._spawnDustBurst(5, 0xffd97a);
      }
      this.drifting = false;
      this.driftCharge = 0;
      this.braking = !this.airborne && handbrake;
    }

    // --- Turbo Boost Cell (Shift / touch run / gamepad RT)
    if (this.surgeTimer > 0) this.surgeTimer = Math.max(0, this.surgeTimer - dt);
    const wantBoost = (key(keys, 'ShiftLeft', 'ShiftRight') || Boolean(input.boost)) && throttle >= 0 && !this.braking;
    if (this.boostLock && this.boostFuel >= 0.16) this.boostLock = false;
    const wasBoosting = this.boosting;
    this.boosting = !this.boostLock && wantBoost && this.boostFuel > 0.005;
    if (this.boosting) {
      if (!wasBoosting) this.onEvent?.('boostStart', { fuel: this.boostFuel });
      this.boostFuel = Math.max(0, this.boostFuel - dt * 0.3);
      this.boostRegenDelay = 0.45;
      if (this.boostFuel <= 0.001) {
        this.boostFuel = 0;
        this.boostLock = true;
        this.boosting = false;
      }
    } else if (this.boostRegenDelay > 0) {
      this.boostRegenDelay = Math.max(0, this.boostRegenDelay - dt);
    } else {
      this.boostFuel = Math.min(1, this.boostFuel + dt * 0.24);
    }

    const hotBoost = this.boosting || this.surgeTimer > 0;
    const targetMax = hotBoost ? 28 : 14;
    if (this.braking) {
      this.speed = damp(this.speed, 0, 5.5, dt);
    } else {
      if (this.speed > targetMax) {
        // Coast smoothly back to cruise after a drift boost or gate surge
        this.speed = Math.max(targetMax, damp(this.speed, targetMax, 2.2, dt));
      } else {
        const accelRate = this.speed < 0 || throttle < 0 ? 7 : this.boosting ? 18 : 10;
        const push = this.boosting && throttle === 0 ? 0.75 : throttle;
        this.speed = clamp(this.speed + push * accelRate * dt, -7, targetMax);
      }
      const drag = this.drifting ? 0.35 : (throttle || this.boosting) ? 0.1 : 1.4;
      this.speed = damp(this.speed, 0, drag, dt);
    }

    const steerRate = this.airborne ? 0.65 : this.drifting ? 2.35 : 1.5;
    this.heading += steer * steerRate * Math.tanh(this.speed / 5) * dt;

    if (!this._advance(dt, steer)) this.speed *= -0.3;
    const f = this.forward;

    // --- Vertical jump-jet kinematics (0.72G Serath)
    if (this.airborne) {
      this.vy -= 13.5 * dt;
      this.airY += this.vy * dt;
      if (this.airY <= 0) {
        const impact = Math.abs(this.vy);
        this.airY = 0;
        this.vy = 0;
        this.airborne = false;
        this.jumpCool = 0.3;
        this.squash = -clamp(impact * 0.032, 0.08, 0.28);
        this._spawnDustBurst(7, 0xd8c2ea);
        this.onEvent?.('land', { impact });
      }
    }
    this.squash = damp(this.squash, 0, 9, dt);

    // fit the body to the ground under the wheels
    const fl = this.world.floorAt;
    const refY = this.group.position.y;
    const h = fl(this.x, this.z, refY) ?? 0;
    const hf = fl(this.x + f.x * 1.5, this.z + f.z * 1.5, refY) ?? h, hb = fl(this.x - f.x * 1.5, this.z - f.z * 1.5, refY) ?? h;
    const rx = -f.z, rz = f.x;
    const hr = fl(this.x + rx, this.z + rz, refY) ?? h, hl = fl(this.x - rx, this.z - rz, refY) ?? h;
    this.pitch = damp(this.pitch, this.airborne ? clamp(this.vy * 0.032, -0.18, 0.22) : Math.atan2(hf - hb, 3.0), 7, dt);
    this.roll = damp(this.roll, this.airborne ? 0 : Math.atan2(hl - hr, 2.0), 7, dt);

    // Expressive body roll, squat/dive, drift slip angle & articulated front wheels
    const speedFactor = clamp(Math.abs(this.speed) / 14, 0, 1.4);
    this.steerAngle = damp(this.steerAngle, steer * 0.42, 10, dt);
    this.driftAngle = damp(this.driftAngle, this.drifting ? steer * 0.34 : 0, 8, dt);
    this.turnRoll = damp(this.turnRoll, -steer * speedFactor * (this.drifting ? 0.14 : 0.075), 8, dt);
    const wantAccelPitch = this.braking || throttle < 0 ? -0.055 * speedFactor : hotBoost ? 0.065 : throttle > 0 ? 0.025 : 0;
    this.accelPitch = damp(this.accelPitch, this.airborne ? 0 : wantAccelPitch, 7, dt);

    const targetY = h + 0.5 + this.airY + this.squash;
    this.group.position.set(this.x, this.airborne ? targetY : damp(this.group.position.y, targetY, 12, dt), this.z);
    this.euler.set(this.roll + this.turnRoll, this.heading + this.driftAngle, this.pitch + this.accelPitch, 'YZX');
    this.group.quaternion.setFromEuler(this.euler);

    for (const p of this.steerPivots) p.rotation.y = this.steerAngle;
    const spinMul = this.airborne ? 0.35 : 1;
    for (const w of this.wheels) w.rotation.z -= (this.speed * dt * spinMul) / 0.5;

    // Thruster plumes, brake lamps & dust plumes
    if (this.boostPlumes) {
      this.boostPlumes.visible = hotBoost;
      if (hotBoost) {
        const flicker = 0.85 + 0.25 * Math.sin(this._fxClock * 48);
        const len = (this.surgeTimer > 0 ? 1.35 : 1.0) * flicker;
        this.boostPlumes.scale.set(len, 0.9 + 0.15 * flicker, 0.9 + 0.15 * flicker);
        if (this.boostOuterMat) this.boostOuterMat.color.copy(this.surgeTimer > 0 ? PLUME_GOLD : PLUME_CYAN);
      }
    }
    if (this.jumpPlumes) {
      const showJet = this.jumpFlare > 0;
      this.jumpPlumes.visible = showJet;
      if (showJet) {
        const u = clamp(this.jumpFlare / 0.42, 0, 1);
        this.jumpPlumes.scale.set(0.8 + u * 0.4, 0.4 + u * 1.15, 0.8 + u * 0.4);
        if (this.jumpMat) this.jumpMat.opacity = 0.25 + u * 0.65;
      }
    }
    if (this.brakeLamps) {
      this.brakeLamps.visible = this.braking || this.drifting || (throttle < 0 && this.speed > 0.5);
    }
    this._updateDust(dt, f, hotBoost);
    this.group.updateMatrixWorld(true);

    // Dynamic chase camera distance & speed FOV kick
    const wantDist = 8.5 + (hotBoost ? 1.7 : 0) + (this.airborne ? 0.9 : 0);
    this._camDist = damp(this._camDist, wantDist, 5, dt);
    this.fovKick = damp(this.fovKick, hotBoost ? 6.5 : this.drifting ? 2.5 : 0, 6, dt);
    this.cam.update(camera, this.group.position, f, this._camDist, 3.2, dt, lookDX, lookDY, Boolean(input.fire));
  }

  // Roll forward, or along whatever is in the way: a glancing hit on a boulder
  // turns the nose past it instead of stopping the rover dead. Returns false
  // when nothing within 75 degrees of the bow is open.
  _advance(dt, steer) {
    const run = this.speed * dt;
    if (!run) return true;
    const side = Math.sign(steer) || this.dodge || 1;
    for (const off of [0, 0.3, 0.6, 0.95, 1.3]) {
      for (const s of off ? [side, -side] : [1]) {
        const a = this.heading + s * off, d = run * Math.cos(off);
        const x = this.x + Math.cos(a) * d, z = this.z - Math.sin(a) * d;
        if (!this.world.free(x, z, 1.5, this.group)) continue;
        this.x = x;
        this.z = z;
        this.dodge = off ? s : 0; // keep going round the same way
        if (off) {
          this.heading += s * Math.min(off, 2.4 * dt);
          this.speed = damp(this.speed, 0, 3 * Math.sin(off), dt);
        }
        return true;
      }
    }
    this.dodge = 0;
    return false;
  }

  exitSpot() {
    const f = this.forward;
    return new THREE.Vector3(this.x - f.z * 2.8, 0, this.z + f.x * 2.8); // starboard side
  }
}

export class Shuttle {
  constructor(group, world, { asteroids = [], bumpers = [], docking = null, spaceAt = 300, maxAlt = 3450, spotlightGroup = null, onDockEvent = null, onEvent = null } = {}) {
    this.group = group;
    this.world = world;
    this.asteroids = asteroids;
    this.bumpers = bumpers;
    this.docking = docking;
    this.spaceAt = spaceAt;
    this.maxAlt = maxAlt;
    this.spotlightGroup = spotlightGroup;
    this.onDockEvent = onDockEvent;
    this.onEvent = onEvent;
    this.spotlight = false;
    this.vel = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0; this.roll = 0;
    this.landed = true;
    this.docked = false;
    this.facing = null; // { pos, halt }: what the nose turns to while nobody steers
    this.goal = null; // the same, for where the pilot is bound: set on touch and gamepads, see _pace
    this.gearOpen = 1;
    this.autopilot = null; // { kind: 'dock'|'undock', curve, t, dur, startYaw, endYaw, startPitch, startRoll }
    this.cockpit = false;
    this.thrust = 0;
    this.boostTimer = 0;
    this.boostFuel = 1;
    this.boosting = false;
    this.boostLock = false;
    this.boostRegenDelay = 0;
    this.rollTimer = 0;
    this.rollDir = 0;
    this.rollCool = 0;
    this._rollWas = false;
    this.fovKick = 0;
    this._camDist = 23;
    this._yawVel = 0;
    this._pitchVel = 0;
    this._bankOffset = 0;
    this._camRoll = 0;
    this._cockpitYawLag = 0;
    this._cockpitPitchLag = 0;
    this.warp = null; // { startPos, endPos, startYaw, endYaw, t, dur, label, onArrive }
    this.cam = {
      pos: new THREE.Vector3(),
      look: new THREE.Vector3(),
      first: true,
      reset() { this.first = true; },
    };
    this.euler = new THREE.Euler();
    this.tmp = new THREE.Vector3();
    this._camUp = new THREE.Vector3();
    this._camSide = new THREE.Vector3();
    this._desiredCam = new THREE.Vector3();
    this._desiredLook = new THREE.Vector3();
    this._alignVel = new THREE.Vector3();
    this._qRoll = new THREE.Quaternion();
    this._qLag = new THREE.Quaternion();
    this._surface = new SurfaceFlight();
    this.space = 0;
    this.shipSpec = null;
    this._shipMods = null;
    // Remember the boot position/orientation (the landing pad) so a fresh
    // expedition can put the shuttle back instead of leaving it mid-air.
    this.homePos = this.group.position.clone();
  }

  // Put the shuttle back on the pad, parked and idle: no drift, no thrust,
  // no docking, gear & ramp deployed, searchlight off. Called by the New-
  // expedition reset — leaving any of these behind leaves a stale vehicle
  // (frozen mid-air, docked on the wrong deck, or with a stale plume).
  reset() {
    this.landed = true;
    this.docked = false;
    this.autopilot = null;
    this.thrust = 0;
    this.boostTimer = 0;
    this.boostFuel = 1;
    this.boosting = false;
    this.boostLock = false;
    this.boostRegenDelay = 0;
    this.rollTimer = 0;
    this.rollDir = 0;
    this.rollCool = 0;
    this._rollWas = false;
    this.fovKick = 0;
    this._camDist = 23;
    this._yawVel = 0;
    this._pitchVel = 0;
    this._bankOffset = 0;
    this._camRoll = 0;
    this._cockpitYawLag = 0;
    this._cockpitPitchLag = 0;
    this.warp = null;
    this.space = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;
    this.vel.set(0, 0, 0);
    this.gearOpen = 1;
    this.cockpit = false;
    this.spotlight = false;
    if (this.spotlightGroup) this.spotlightGroup.visible = false;
    this.cam.reset();
    this.group.position.copy(this.homePos);
    this.group.quaternion.identity();
    this.group.updateMatrixWorld(true);
  }

  get forward() { return new THREE.Vector3(1, 0, 0).applyQuaternion(this.group.quaternion); }
  get altitude() {
    if (this.docked) return 0;
    const p = this.group.position;
    return p.y - (this.world.floorAt(p.x, p.z, p.y) ?? -3);
  }
  get speed() { return this.vel.length(); }

  toggleSpotlight() {
    this.spotlight = !this.spotlight;
    if (this.spotlightGroup) this.spotlightGroup.visible = this.spotlight;
    return this.spotlight;
  }

  boost(fuelGain = 0.45) {
    this.boostFuel = clamp(this.boostFuel + fuelGain, 0, 1);
    if (this.boostFuel >= 0.16) this.boostLock = false;
    this.boostTimer = 1.4;
    this.vel.addScaledVector(this.forward, 48);
  }

  refillPulse(amount = 0.35) {
    this.boostFuel = clamp(this.boostFuel + amount, 0, 1);
    if (this.boostFuel >= 0.16) this.boostLock = false;
  }

  setShipSpec(spec) {
    this.shipSpec = spec || null;
    this._shipMods = spec?.mods || null;
  }

  _attitude() {
    let rollSpin = 0;
    if (this.rollTimer > 0) {
      const u = 1 - this.rollTimer / 0.62;
      const ease = u * u * (3 - 2 * u);
      rollSpin = this.rollDir * ease * Math.PI * 2;
    }
    return this.euler.set(this.roll + rollSpin, this.yaw, this.pitch, 'YZX');
  }

  // Engage No Man's Sky style Hyper-Pulse Warp to an orbital or galactic destination.
  startWarp(targetPos, targetYaw = null, { dur = 2.1, label = '', onArrive = null } = {}) {
    if (!targetPos) return false;
    this.landed = false;
    this.docked = false;
    this.autopilot = null;
    const startPos = this.group.position.clone();
    const endPos = targetPos.clone();
    const to = endPos.clone().sub(startPos);
    const travelYaw = to.lengthSq() > 1 ? Math.atan2(-to.z, to.x) : this.yaw;
    const warpMul = this._shipMods?.warpDurMul ?? 1;
    this.warp = {
      startPos,
      endPos,
      startYaw: this.yaw,
      travelYaw,
      endYaw: targetYaw ?? travelYaw,
      t: 0,
      dur: Math.max(0.8, dur * warpMul),
      label,
      onArrive,
    };
    this.vel.set(0, 0, 0);
    this.onEvent?.('warpStart', { label, dist: to.length() });
    return true;
  }

  // Evasive 360-degree aileron barrel roll with lateral slip impulse.
  startRoll(dir = 1) {
    if (this.landed || this.autopilot || this.rollTimer > 0 || this.rollCool > 0) return false;
    this.rollDir = dir >= 0 ? 1 : -1;
    this.rollTimer = 0.62;
    this.rollCool = 1.15 * (this._shipMods?.rollCdMul ?? 1);
    const side = this.tmp.crossVectors(this.forward, UP);
    if (side.lengthSq() > 1e-4) {
      side.normalize();
      this.vel.addScaledVector(side, this.rollDir * lerp(24, 48, this.space));
    }
    this.onEvent?.('roll', { dir: this.rollDir });
    return true;
  }

  inDockCorridor() {
    if (!this.docking || this.landed || this.docked || this.autopilot) return false;
    const d = this.group.position.distanceTo(this.docking.corridorCenter);
    return d < this.docking.corridorRadius && this.speed < 65;
  }

  startDock() {
    if (!this.docking || this.autopilot || this.docked) return false;
    const pts = [this.group.position.clone(), ...this.docking.approachPoints.map((v) => v.clone())];
    this.autopilot = {
      kind: 'dock',
      curve: new THREE.CatmullRomCurve3(pts, false, 'centripetal'),
      t: 0,
      dur: 4.2,
      startYaw: this.yaw,
      endYaw: this.docking.cradleYaw,
      startPitch: this.pitch,
      startRoll: this.roll,
    };
    this.vel.set(0, 0, 0);
    this.onDockEvent?.('dockStart');
    return true;
  }

  startUndock() {
    if (!this.docking || this.autopilot) return false;
    const pts = this.docking.undockPoints.map((v) => v.clone());
    this.landed = false;
    this.docked = false;
    this.autopilot = {
      kind: 'undock',
      curve: new THREE.CatmullRomCurve3(pts, false, 'centripetal'),
      t: 0,
      dur: 3.4,
      startYaw: this.yaw,
      endYaw: this.docking.cradleYaw,
      startPitch: 0,
      startRoll: 0,
    };
    this.onDockEvent?.('undockStart');
    return true;
  }

  // How fast to go with the nose on where the pilot is bound. A thumb on glass
  // can't feather the throttle, and flat out the turning circle is wider than a ring.
  _pace(fwd) {
    const to = this.facing ?? this.goal;
    if (!to || this.boostTimer > 0 || this.boosting) return Infinity;
    const way = this.tmp.subVectors(to.pos, this.group.position), d = way.length();
    if (way.dot(fwd) < d * 0.5) return Infinity;
    return Math.max(to.halt ? 3 : 36, (d - (to.halt || 0)) * 0.6);
  }

  update(dt, input, camera) {
    const { keys, lookDX, lookDY, jump } = input;
    const p = this.group.position;
    this.space = smooth(this.spaceAt, this.spaceAt + 250, p.y);
    if (dt > 0) {
      if (this.boostTimer > 0) this.boostTimer = Math.max(0, this.boostTimer - dt);
      if (this.rollCool > 0) this.rollCool = Math.max(0, this.rollCool - dt);
    }

    if (this.warp) {
      const wp = this.warp;
      wp.t += dt / wp.dur;
      const u = clamp(wp.t, 0, 1);
      // Smooth S-curve acceleration into hyper-pulse & clean deceleration out of warp
      const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      const prev = this.tmp.copy(p);
      p.lerpVectors(wp.startPos, wp.endPos, ease);
      if (dt > 0.0001) this.vel.subVectors(p, prev).divideScalar(dt);
      const midYaw = lerpAngle(wp.startYaw, wp.travelYaw, Math.min(1, u * 3.5));
      this.yaw = u > 0.72 ? lerpAngle(midYaw, wp.endYaw, (u - 0.72) / 0.28) : midYaw;
      this.pitch = damp(this.pitch, 0, 6, dt);
      this.roll = damp(this.roll, Math.sin(u * Math.PI) * 0.22, 6, dt);
      this.thrust = 1;
      this.boosting = true;
      const pulseCurve = Math.sin(u * Math.PI);
      this.fovKick = damp(this.fovKick, 24 * pulseCurve, 8, dt);
      this._camDist = damp(this._camDist, 23 + 11 * pulseCurve, 6, dt);
      if (u >= 1) {
        p.copy(wp.endPos);
        this.yaw = wp.endYaw;
        this.pitch = 0;
        this.roll = 0;
        this.vel.copy(this.forward).multiplyScalar(18);
        this.boosting = false;
        const doneCb = wp.onArrive;
        const lbl = wp.label;
        this.warp = null;
        this.onEvent?.('warpComplete', { label: lbl });
        doneCb?.();
      }
    } else if (this.autopilot) {
      this.boosting = false;
      this.rollTimer = 0;
      this._rollWas = false;
      this.fovKick = damp(this.fovKick, 0, 6, dt);
      this._camDist = damp(this._camDist, 26, 5, dt);
      const ap = this.autopilot;
      ap.t += dt / ap.dur;
      const u = clamp(ap.t, 0, 1);
      const ease = u * u * (3 - 2 * u);
      const prev = this.tmp.copy(p);
      ap.curve.getPointAt(ease, p);
      if (dt > 0.0001) this.vel.subVectors(p, prev).divideScalar(dt);
      this.yaw = lerpAngle(ap.startYaw, ap.endYaw, ease);
      this.pitch = lerp(ap.startPitch, 0, ease);
      this.roll = lerp(ap.startRoll, 0, ease);
      this.thrust = 0.45 + 0.35 * Math.sin(u * Math.PI);

      if (u >= 1) {
        const kind = ap.kind;
        this.autopilot = null;
        if (kind === 'dock') {
          p.copy(this.docking.cradlePos);
          this.yaw = this.docking.cradleYaw;
          this.pitch = 0;
          this.roll = 0;
          this.vel.set(0, 0, 0);
          this.landed = true;
          this.docked = true;
          this.thrust = 0;
          this.onDockEvent?.('dockComplete');
        } else {
          this.vel.set(0, 2, 12);
          this.onDockEvent?.('undockComplete');
        }
      }
    } else if (this.landed) {
      this.boosting = false;
      this.rollTimer = 0;
      this._rollWas = false;
      if (dt > 0) {
        this.boostFuel = Math.min(1, this.boostFuel + dt * 0.35);
        if (this.boostFuel >= 0.16) this.boostLock = false;
      }
      this.fovKick = damp(this.fovKick, 0, 6, dt);
      this._camDist = damp(this._camDist, 26, 5, dt);
      const floor = this.docked && this.docking
        ? this.docking.cradlePos.y
        : (this.world.floorAt(p.x, p.z, p.y) ?? -3) + 1.3;
      this.pitch = damp(this.pitch, 0, 6, dt);
      this.roll = damp(this.roll, 0, 6, dt);
      p.y = damp(p.y, floor, 8, dt);
      this.thrust = damp(this.thrust, 0, 4, dt);
      if (jump || key(keys, 'Space') || input.climb) {
        if (this.docked) {
          this.startUndock();
        } else {
          this.landed = false;
          this.vel.set(0, 14, 0);
          this.thrust = 1;
        }
      }
    } else if (dt > 0) {
      const floor = (this.world.floorAt(p.x, p.z, p.y) ?? -3) + 1.3;
      const ax = input.axis?.x || 0, ay = input.axis?.y || 0;
      const throttle = clamp((key(keys, 'KeyW') ? 1 : 0) - (key(keys, 'KeyS') ? 1 : 0) + ay, -1, 1);
      let yawIn = clamp((key(keys, 'KeyA', 'ArrowLeft') ? 1 : 0) - (key(keys, 'KeyD', 'ArrowRight') ? 1 : 0) - ax, -1, 1);
      const pitchIn = (key(keys, 'ArrowUp') ? 1 : 0) - (key(keys, 'ArrowDown') ? 1 : 0);
      const vIn = ((key(keys, 'Space') || input.climb) ? 1 : 0) - ((key(keys, 'ShiftLeft', 'ShiftRight') || input.descend) ? 1 : 0);
      const braking = key(keys, 'KeyX');

      // --- Pulse Boost / Afterburner (KeyR or touch outer ring)
      const sm = this._shipMods || {};
      const pulseMul = sm.pulseMul ?? 1;
      const turnMul = sm.turnMul ?? 1;
      const speedMul = sm.speedMul ?? 1;
      const wantBoost = (key(keys, 'KeyR') || Boolean(input.boost)) && !braking;
      if (this.boostLock && this.boostFuel >= 0.16) this.boostLock = false;
      const wasBoosting = this.boosting;
      this.boosting = !this.boostLock && wantBoost && this.boostFuel > 0.005;
      if (this.boosting) {
        if (!wasBoosting) this.onEvent?.('boostStart', { fuel: this.boostFuel, space: this.space });
        this.boostFuel = Math.max(0, this.boostFuel - (dt * 0.28) / pulseMul);
        this.boostRegenDelay = 0.5;
        if (this.boostFuel <= 0.001) {
          this.boostFuel = 0;
          this.boostLock = true;
          this.boosting = false;
        }
      } else if (this.boostRegenDelay > 0) {
        this.boostRegenDelay = Math.max(0, this.boostRegenDelay - dt);
      } else {
        this.boostFuel = Math.min(1, this.boostFuel + dt * 0.22 * pulseMul);
      }

      // --- Aileron Barrel Roll (KeyZ)
      const rollKey = key(keys, 'KeyZ');
      const wantRoll = Boolean(input.roll) || (rollKey && !this._rollWas);
      this._rollWas = rollKey;
      if (wantRoll) this.startRoll(yawIn < -0.1 ? -1 : 1);
      if (this.rollTimer > 0) this.rollTimer = Math.max(0, this.rollTimer - dt);

      if (!this.facing?.pos) this.facing = null;
      else {
        const to = this.tmp.subVectors(this.facing.pos, p);
        if (Math.abs(yawIn) > HANDS_ON || pitchIn || Math.abs(lookDX) + Math.abs(lookDY) > 2 || to.length() < 30) this.facing = null;
        else {
          yawIn = 0;
          this.yaw = lerpAngle(this.yaw, Math.atan2(-to.z, to.x), 1 - Math.exp(-3 * dt));
          this.pitch = damp(this.pitch, clamp(Math.atan2(to.y, Math.hypot(to.x, to.z)), -1.2, 1.2), 3, dt);
        }
      }

      // Mouse and stick look are displacements accumulated since the previous
      // frame. Convert to a rate before integrating the angular velocity.
      const lookRate = 1 / (60 * dt);
      const rawYaw = (yawIn * 1.72 - clamp(lookDX * lookRate * 0.14, -3.2, 3.2)) * turnMul;
      const rawPitch = (pitchIn * 1.42 - clamp(lookDY * lookRate * 0.13, -2.8, 2.8)) * turnMul;
      this._yawVel = damp(this._yawVel, rawYaw, 14, dt);
      this._pitchVel = damp(this._pitchVel, rawPitch, 14, dt);
      this.yaw += this._yawVel * dt;
      this.pitch = clamp(this.pitch + this._pitchVel * dt, -1.25, 1.25);
      // Gently auto-level pitch only when descending close to landing or hovering slowly
      if (vIn < 0 && (p.y - floor) < 8 && Math.abs(lookDY) < 0.5 && !pitchIn) {
        this.pitch = damp(this.pitch, 0, 3.2, dt);
      }
      // Natural wing banking proportional to turn rate + subtle cockpit head-lag
      this.roll = damp(this.roll, clamp(-this._yawVel * 0.36, -0.72, 0.72), 6.5, dt);
      this._bankOffset = damp(this._bankOffset, clamp(-this._yawVel * 0.55, -1, 1), 4.5, dt);
      this._cockpitYawLag = damp(this._cockpitYawLag, clamp(-this._yawVel * 0.045, -0.09, 0.09), 7, dt);
      this._cockpitPitchLag = damp(this._cockpitPitchLag, clamp(-this._pitchVel * 0.035, -0.07, 0.07), 7, dt);

      const hotBoost = this.boosting || this.boostTimer > 0;
      const fwd = this.forward;
      const driveThrottle = this.boosting ? Math.max(throttle, 0.92) : throttle;
      const pace = driveThrottle > 0 ? this._pace(fwd) : Infinity;
      const boostMul = this.boosting ? 1.75 : 1;
      const accel = driveThrottle * lerp(46, 120, this.space) * boostMul * speedMul * clamp((pace - this.speed) / 15, 0, 1);
      this.vel.addScaledVector(fwd, accel * dt);
      this.vel.y += vIn * lerp(34, 72, this.space) * dt;

      // Fly-by-wire inertial dampener: redirects sideways drift toward nose when thrusting
      if (driveThrottle > 0.05) {
        const spd = this.vel.length();
        if (spd > 1) {
          this._alignVel.copy(fwd).multiplyScalar(spd);
          const align = 1 - Math.exp(-lerp(3.2, 2.2, this.space) * dt);
          this.vel.lerp(this._alignVel, align);
        }
      }

      if (braking) {
        // NMS precision hover-brake: cleanly arrests all momentum for orbital mining & docking
        this.vel.multiplyScalar(Math.exp(-6.5 * dt));
      } else {
        // Auto-hover & smooth cruise drag (never fights pitched climbs!)
        const drag = Math.abs(driveThrottle) > 0.05
          ? lerp(0.55, 0.32, this.space)
          : lerp(1.9, 1.1, this.space);
        this.vel.multiplyScalar(Math.exp(-drag * dt));
        if (Math.abs(driveThrottle) < 0.05 && !vIn) {
          this.vel.y = damp(this.vel.y, 0, lerp(3.4, 1.6, this.space), dt);
        }
      }

      const maxSpeed = (lerp(95, 240, this.space)
        + (this.boosting ? lerp(70, 140, this.space) : 0)
        + (this.boostTimer > 0 ? 60 : 0)) * speedMul;
      if (this.vel.length() > maxSpeed) this.vel.setLength(maxSpeed);
      if (this.speed > pace) this.vel.setLength(damp(this.speed, pace, 3, dt));
      this.thrust = damp(this.thrust, clamp(Math.abs(driveThrottle) + Math.abs(vIn) * 0.6 + (hotBoost ? 0.65 : 0), 0, 1), 7, dt);
      this._surface.advance(this, dt, floor, this._attitude());
      p.y = Math.min(p.y, this.maxAlt);

      // Forgiving touchdown (surface pad, terrain, or Flight Deck cradle)
      if (p.y <= floor) {
        p.y = floor;
        const hs = Math.hypot(this.vel.x, this.vel.z);
        if (this.vel.y < 0) this.vel.y = 0;
        if (hs < 16 && Math.abs(this.pitch) < 0.55) {
          this.landed = true;
          this.boosting = false;
          this.rollTimer = 0;
          this.vel.set(0, 0, 0);
          if (this.docking && p.distanceTo(this.docking.cradlePos) < 14) {
            this.docked = true;
            this.onDockEvent?.('dockComplete');
          }
        } else {
          this.vel.x *= Math.exp(-4.5 * dt);
          this.vel.z *= Math.exp(-4.5 * dt);
        }
      }

      // solid collisions: asteroids + Shearwater exterior hull bumpers
      const solids = p.y > 1600 ? this.bumpers : this.asteroids;
      for (const a of solids) {
        if (a.userData.cracked || a.visible === false) continue;
        const d = this.tmp.subVectors(p, a.position).length();
        const min = a.userData.r + 7;
        if (d < min && d > 0.001) {
          this.tmp.normalize();
          p.addScaledVector(this.tmp, min - d);
          const vn = this.vel.dot(this.tmp);
          if (vn < 0) this.vel.addScaledVector(this.tmp, -vn * 1.4);
        }
      }

      const speedRatio = clamp((this.speed - 40) / 180, 0, 1);
      const baseDist = (this.shipSpec?.chaseDist ?? 23) + this.space * 8;
      const wantDist = hotBoost ? baseDist + 7.5 : lerp(baseDist - 1.5, baseDist + 3.5, speedRatio);
      this._camDist = damp(this._camDist, wantDist, 4.8, dt);
      const wantFov = hotBoost ? lerp(6.5, 11.5, this.space) : speedRatio * 4.2;
      this.fovKick = damp(this.fovKick, wantFov, 5.5, dt);
    }

    // Smoothly retract boarding ramp & landing gear when airborne, deploy when landed/docking
    const wantGear = (this.landed && !this.autopilot)
      || (this.autopilot?.kind === 'dock' && this.autopilot.t > 0.72)
      ? 1 : 0;
    const gearRate = wantGear ? 1.5 : 1.8;
    if (this.gearOpen < wantGear) this.gearOpen = Math.min(wantGear, this.gearOpen + gearRate * dt);
    else if (this.gearOpen > wantGear) this.gearOpen = Math.max(wantGear, this.gearOpen - gearRate * dt);

    this.group.quaternion.setFromEuler(this._attitude());
    this.group.updateMatrixWorld(true);

    if (this.cockpit) {
      // No Man's Sky 1st-person Cockpit View with subtle G-force head-lag
      camera.position.copy(this.tmp.set(6.5, 3.35, 0)).applyMatrix4(this.group.matrixWorld);
      this._qLag.setFromEuler(this.euler.set(this._cockpitPitchLag, this._cockpitYawLag, 0, 'YXZ'));
      camera.quaternion.copy(this.group.quaternion)
        .multiply(new THREE.Quaternion().setFromAxisAngle(UP, -Math.PI / 2))
        .multiply(this._qLag);
    } else {
      // No Man's Sky 3rd-person Chase Cam:
      // - Ship sits cleanly in the lower-third (never obscures the targeting reticle!)
      // - Convergent far look-point (180m ahead) eliminates cannon/mining-beam parallax
      // - Dynamic lateral bank lead lets the ship carve smoothly across the frame on turns
      // - Subtle horizon roll follows wing banking for exhilarating flight presence!
      const fwd = this.forward;
      this._camUp.set(0, 1, 0).applyQuaternion(this.group.quaternion).lerp(UP, 0.72).normalize();
      this._camSide.crossVectors(fwd, this._camUp).normalize();
      const leadX = this._bankOffset * 3.8;
      this._desiredCam.copy(p)
        .addScaledVector(fwd, -this._camDist)
        .addScaledVector(this._camUp, 7.8 + this.space * 3.4)
        .addScaledVector(this._camSide, leadX);
      this._desiredLook.copy(p)
        .addScaledVector(fwd, 180)
        .addScaledVector(this._camUp, 2.2);
      if (this.cam.first) {
        this.cam.pos.copy(this._desiredCam);
        this.cam.look.copy(this._desiredLook);
        this._camRoll = 0;
        this.cam.first = false;
      } else {
        const k = 1 - Math.exp(-8.5 * dt);
        this.cam.pos.lerp(this._desiredCam, k);
        this.cam.look.lerp(this._desiredLook, 1 - Math.exp(-12 * dt));
      }
      camera.position.copy(this.cam.pos);
      camera.lookAt(this.cam.look);
      this._camRoll = damp(this._camRoll, clamp(this.roll * 0.24, -0.18, 0.18), 6, dt);
      if (Math.abs(this._camRoll) > 0.001) {
        this._qRoll.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -this._camRoll);
        camera.quaternion.multiply(this._qRoll);
      }
    }
  }
}
