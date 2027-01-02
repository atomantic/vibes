// Borderlands 4 / Split-Fiction-inspired Serath Harmonic Sky-Rail Network:
// Three monumental energy zip-rails suspended across Serath's valleys and canyons.
// Players board from terminal pylons or mid-air proximity latch, carve across the
// frontier at 26-38 m/s with full combat & ordnance access, reverse direction mid-rail,
// and Sky-Rail Launch with Parkour Flow, Dash/Jetpack refill & Action Skill charge.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { clamp, damp } from './util.js';
import { SKY_RAIL_LINES } from './worldData.js';

export { SKY_RAIL_LINES };

export const RAIL_CRUISE_SPEED = 26;
export const RAIL_OVERDRIVE_SPEED = 38;
export const RAIL_ATTACH_DIST = 5.0;
const BEADS_PER_LINE = 6;
const SPARK_COUNT = 24;
const SAMPLE_STEPS = 48;

export class SkyRailNetwork {
  constructor(scene, { mats = null, ground = () => 0 } = {}) {
    this.ground = ground;
    this.group = new THREE.Group();
    this.obstacles = [];
    this.lines = [];
    this.terminals = []; // interactable start/end boarding terminals
    this.activeRide = null; // { line, u, dir, speed, overdrive, travelled, reverseCool, bank }
    this._speedFx = 0;
    this._sparkClock = 0;
    this._sparkIdx = 0;
    this._tmpPt = new THREE.Vector3();
    this._tmpTan = new THREE.Vector3();
    this._tmpTanNext = new THREE.Vector3();
    this._tmpScale = new THREE.Vector3(1, 1, 1);
    this._tmpQuat = new THREE.Quaternion();
    this._tmpMat = new THREE.Matrix4();
    this._up = new THREE.Vector3(0, 1, 0);
    this._forward = new THREE.Vector3(0, 0, 1);

    const b = new Builder();
    const darkMat = mats?.shipHullDark || mats?.hullDark || new THREE.MeshBasicMaterial({ color: 0x241c2e });
    const hullMat = mats?.hull || new THREE.MeshBasicMaterial({ color: 0xe6e0f0 });
    const frameMat = mats?.frame || new THREE.MeshBasicMaterial({ color: 0x62587a });
    const haloGeo = new THREE.TorusGeometry(0.92, 0.085, 6, 18);

    const beadColors = [];
    for (let li = 0; li < SKY_RAIL_LINES.length; li++) {
      const spec = SKY_RAIL_LINES[li];
      const ctrlPts = [];
      const pylons = [];

      for (let pi = 0; pi < spec.anchors.length; pi++) {
        const [x, z, clearH] = spec.anchors[pi];
        const gy = ground(x, z);
        const topY = gy + clearH;
        const isTerminal = pi === 0 || pi === spec.anchors.length - 1;
        ctrlPts.push(new THREE.Vector3(x, topY, z));

        // Merged static Moebius lattice pylon (layer 0 with clean ink outlines)
        b.cyl(1.45, 1.95, 0.42, 8, darkMat, x, gy + 0.2, z);
        b.cyl(0.32, 0.56, clearH, 6, hullMat, x, gy + clearH * 0.5, z);
        b.box(1.5, 0.36, 0.55, frameMat, x, topY - 0.18, z);
        if (isTerminal) {
          // Boarding pad rim & terminal console plinth
          b.cyl(2.4, 2.75, 0.22, 8, frameMat, x, gy + 0.1, z);
        }
        this.obstacles.push({ x, z, r: 0.92, y0: gy - 1, y1: topY });

        // Layer-1 glowing harmonic insulator ring atop every pylon
        const ringMat = new THREE.MeshBasicMaterial({ color: spec.hex, transparent: true, opacity: 0.86, fog: false });
        const ring = new THREE.Mesh(haloGeo, ringMat);
        ring.position.set(x, topY, z);
        ring.layers.set(1);
        this.group.add(ring);

        pylons.push({ x, y: topY, gy, z, isTerminal, ring });
      }

      const curve = new THREE.CatmullRomCurve3(ctrlPts, false, 'centripetal', 0.5);
      const length = curve.getLength();
      const samples = [];
      for (let s = 0; s <= SAMPLE_STEPS; s++) {
        const u = s / SAMPLE_STEPS;
        samples.push({ u, pos: curve.getPointAt(u), tan: curve.getTangentAt(u) });
      }

      // Glowing energy rail spline tube (layer 1: crisp additive bloom, 0 outline pass cost)
      const tubeGeo = new THREE.TubeGeometry(curve, 52, 0.13, 6, false);
      const tubeMat = new THREE.MeshBasicMaterial({
        color: spec.hex, transparent: true, opacity: 0.84, fog: false,
      });
      const tube = new THREE.Mesh(tubeGeo, tubeMat);
      tube.layers.set(1);
      this.group.add(tube);

      // Subtle outer energy sheath ribbon
      const sheathGeo = new THREE.TubeGeometry(curve, 40, 0.26, 6, false);
      const sheathMat = new THREE.MeshBasicMaterial({
        color: spec.accentHex, transparent: true, opacity: 0.18,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      });
      const sheath = new THREE.Mesh(sheathGeo, sheathMat);
      sheath.layers.set(1);
      this.group.add(sheath);

      // Orient pylon insulator rings perpendicular to the rail tangent
      for (let pi = 0; pi < pylons.length; pi++) {
        const u = pi / (pylons.length - 1);
        const tan = curve.getTangentAt(u);
        pylons[pi].ring.lookAt(pylons[pi].x + tan.x, pylons[pi].y + tan.y, pylons[pi].z + tan.z);
      }

      const lineObj = {
        ...spec,
        curve,
        length,
        samples,
        pylons,
        tube,
        tubeMat,
        sheathMat,
        traversed: false,
      };
      this.lines.push(lineObj);

      // Start & end boarding terminals
      const startP = pylons[0];
      const endP = pylons[pylons.length - 1];
      this.terminals.push(
        {
          id: `${spec.id}-start`,
          line: lineObj,
          end: 'start',
          pos: new THREE.Vector3(startP.x, startP.gy + 1.5, startP.z),
          u: 0.015,
          dir: 1,
        },
        {
          id: `${spec.id}-end`,
          line: lineObj,
          end: 'end',
          pos: new THREE.Vector3(endP.x, endP.gy + 1.5, endP.z),
          u: 0.985,
          dir: -1,
        },
      );

      for (let k = 0; k < BEADS_PER_LINE; k++) beadColors.push(new THREE.Color(spec.hex));
    }

    b.finish(this.group);

    // Pooled travelling energy pulse beads across all 3 rails (1 draw call)
    const totalBeads = this.lines.length * BEADS_PER_LINE;
    const beadGeo = new THREE.OctahedronGeometry(0.28, 0);
    beadGeo.scale(0.8, 0.8, 2.2);
    this.beadMesh = new THREE.InstancedMesh(
      beadGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }),
      totalBeads,
    );
    this.beadMesh.layers.set(1);
    this.beadMesh.frustumCulled = false;
    for (let i = 0; i < totalBeads; i++) this.beadMesh.setColorAt(i, beadColors[i]);
    if (this.beadMesh.instanceColor) this.beadMesh.instanceColor.needsUpdate = true;
    this.group.add(this.beadMesh);

    // Pooled grind sparks behind player boots while riding (0 draw cost idle)
    this.sparks = Array.from({ length: SPARK_COUNT }, () => ({
      life: 0, maxLife: 0.32, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
    }));
    this.sparkMesh = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshBasicMaterial({ color: 0xffe488, fog: false }),
      SPARK_COUNT,
    );
    this.sparkMesh.layers.set(1);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.count = 0;
    this.group.add(this.sparkMesh);

    scene?.add(this.group);
  }

  get riding() {
    return Boolean(this.activeRide);
  }

  get speedFx() {
    return this._speedFx;
  }

  get traversedCount() {
    let n = 0;
    for (const l of this.lines) if (l.traversed) n++;
    return n;
  }

  // Idempotent Codex sync: marks traversed rails with brightened harmonic sheen.
  syncTraversed(ids) {
    const set = ids instanceof Set ? ids : new Set(Array.isArray(ids) ? ids : []);
    for (const l of this.lines) {
      l.traversed = set.has(l.id);
      l.tubeMat.opacity = l.traversed ? 0.96 : 0.84;
      l.sheathMat.opacity = l.traversed ? 0.28 : 0.18;
    }
  }

  // Find closest spline point across all lines (or a specific line).
  nearestPoint(pos, { line = null } = {}) {
    if (!pos) return null;
    const pool = line ? [line] : this.lines;
    let best = null;
    for (const l of pool) {
      for (const s of l.samples) {
        const dist = pos.distanceTo(s.pos);
        if (!best || dist < best.dist) {
          best = { line: l, u: s.u, pos: s.pos, tan: s.tan, dist };
        }
      }
    }
    return best;
  }

  // Board a specific Sky-Rail line (from a terminal or from an arbitrary spline u).
  board(lineOrId, { u = null, dir = null, forwardDir = null, controls = null, sound = null, onStyle = null } = {}) {
    const line = typeof lineOrId === 'string'
      ? this.lines.find((l) => l.id === lineOrId)
      : lineOrId;
    if (!line) return null;

    let startU = u;
    if (!Number.isFinite(startU)) {
      const hit = controls?.pos ? this.nearestPoint(controls.pos, { line }) : null;
      startU = hit ? clamp(hit.u, 0.015, 0.985) : 0.015;
    } else {
      startU = clamp(startU, 0.01, 0.99);
    }

    let rideDir = dir;
    if (rideDir !== 1 && rideDir !== -1) {
      if (startU <= 0.06) rideDir = 1;
      else if (startU >= 0.94) rideDir = -1;
      else if (forwardDir) {
        const tan = line.curve.getTangentAt(startU);
        rideDir = tan.dot(forwardDir) >= 0 ? 1 : -1;
      } else {
        rideDir = 1;
      }
    }

    this.activeRide = {
      line,
      u: startU,
      dir: rideDir,
      speed: RAIL_CRUISE_SPEED,
      overdrive: false,
      travelled: 0,
      reverseCool: 0.45,
      bank: 0,
    };

    if (controls) {
      const pt = line.curve.getPointAt(startU);
      const tan = line.curve.getTangentAt(startU);
      controls.pos.set(pt.x, pt.y + 0.18, pt.z);
      controls.vy = 0;
      controls.vel.set(0, 0, 0);
      controls.grounded = false;
      controls.skyRail = this.activeRide;
      // Gently orient camera along rail heading on terminal board
      if (u !== null) {
        controls.yaw = Math.atan2(-(tan.x * rideDir), -(tan.z * rideDir));
      }
    }

    sound?.play?.('railLatch', { at: controls?.pos, ref: 30, gain: 0.85 });
    onStyle?.('SKY-RAIL LOCK', line.shortName, 'cyan');
    return this.activeRide;
  }

  // Mid-air proximity latch: snap onto any rail cable within maxDist.
  attachNearest(pos, { forwardDir = null, maxDist = RAIL_ATTACH_DIST, controls = null, sound = null, onStyle = null } = {}) {
    if (this.activeRide || !pos) return null;
    const hit = this.nearestPoint(pos);
    if (!hit || hit.dist > maxDist) return null;
    return this.board(hit.line, { u: hit.u, forwardDir, controls, sound, onStyle });
  }

  // Dismount or Sky-Rail Launch with momentum carry + Parkour Flow & Action Skill charge.
  dismount({ launch = true, controls = null, sound = null, actionSkills = null, onStyle = null } = {}) {
    const ride = this.activeRide;
    if (!ride) return false;
    const pt = ride.line.curve.getPointAt(clamp(ride.u, 0, 1));
    const tan = ride.line.curve.getTangentAt(clamp(ride.u, 0, 1)).multiplyScalar(ride.dir);
    this.activeRide = null;
    this._speedFx = 0;

    if (controls) {
      controls.skyRail = null;
      if (launch) {
        const carry = Math.min(20, ride.speed * 0.56);
        controls.vel.set(tan.x * carry, 0, tan.z * carry);
        controls.vy = ride.overdrive ? 12.2 : 10.4;
        controls.grounded = false;
        controls.dashCharges = controls.dashMax ?? 2;
        controls.jetFuel = Math.min(1, (controls.jetFuel ?? 1) + 0.35);
        controls.addParkourFlow?.('SKY-RAIL LAUNCH');
      } else {
        controls.pos.set(pt.x, Math.max(pt.y, this.ground(pt.x, pt.z)), pt.z);
        controls.vel.set(0, 0, 0);
        controls.vy = 0;
      }
    }

    if (launch) {
      actionSkills?.addCharge?.(12);
      sound?.play?.('railLaunch', { at: pt, ref: 32, gain: 0.88 });
      onStyle?.('SKY-RAIL LAUNCH', '+12% SKILL · REFILL', 'cyan');
    }
    return true;
  }

  _spawnSpark(pos, tan, dir) {
    const sp = this.sparks[this._sparkIdx++ % SPARK_COUNT];
    sp.life = 0.24 + Math.random() * 0.14;
    sp.maxLife = sp.life;
    sp.pos.copy(pos);
    sp.pos.y += 0.08;
    sp.vel.set(
      -tan.x * dir * 8 + (Math.random() - 0.5) * 4.5,
      2.2 + Math.random() * 3.4,
      -tan.z * dir * 8 + (Math.random() - 0.5) * 4.5,
    );
  }

  status() {
    const r = this.activeRide;
    if (!r) return null;
    return {
      active: true,
      lineId: r.line.id,
      lineName: r.line.shortName,
      color: r.line.color,
      speed: Math.round(r.speed),
      overdrive: r.overdrive,
      progress: clamp(r.u, 0, 1),
      dir: r.dir,
    };
  }

  update(dt, t, {
    visible = true,
    controls = null,
    sound = null,
    actionSkills = null,
    onTraverse = null,
    onStyle = null,
  } = {}) {
    this.group.visible = visible;
    if (!visible) return;

    // 1. Animate horizon energy pulse beads across all 3 lines
    let bi = 0;
    for (let li = 0; li < this.lines.length; li++) {
      const l = this.lines[li];
      const rate = 0.075 + li * 0.012;
      for (let k = 0; k < BEADS_PER_LINE; k++) {
        const u = ((t * rate) + k / BEADS_PER_LINE) % 1;
        l.curve.getPointAt(u, this._tmpPt);
        l.curve.getTangentAt(u, this._tmpTan);
        this._tmpQuat.setFromUnitVectors(this._forward, this._tmpTan);
        this._tmpScale.setScalar(l.traversed ? 1.18 : 0.92);
        this._tmpMat.compose(this._tmpPt, this._tmpQuat, this._tmpScale);
        this.beadMesh.setMatrixAt(bi++, this._tmpMat);
      }
    }
    this.beadMesh.instanceMatrix.needsUpdate = true;

    // 2. Active rail grind simulation
    const ride = this.activeRide;
    if (ride && controls && (controls.mode !== 'walk' || !controls.skyRail)) {
      this.activeRide = null;
      this._speedFx = 0;
      controls.skyRail = null;
    } else if (ride && dt > 0) {
      if (ride.reverseCool > 0) ride.reverseCool = Math.max(0, ride.reverseCool - dt);
      const keys = controls?.keys;
      const wantReverse = Boolean(keys?.has('KeyS') || (controls?.pad && controls.pad.y > 0.65));
      if (wantReverse && ride.reverseCool <= 0) {
        ride.dir = -ride.dir;
        ride.reverseCool = 0.55;
        sound?.play?.('railLatch', { at: controls?.pos, ref: 28, gain: 0.65, pitch: 1.16 });
        onStyle?.('RAIL REVERSE', ride.line.shortName, 'amber');
      }

      const wantOverdrive = Boolean(
        keys?.has('ShiftLeft') || keys?.has('ShiftRight') || controls?.hurry
        || (controls?.pad && controls.pad.y < -0.7),
      );
      ride.overdrive = wantOverdrive;
      const targetSpeed = wantOverdrive ? RAIL_OVERDRIVE_SPEED : RAIL_CRUISE_SPEED;
      ride.speed = damp(ride.speed, targetSpeed, 5.5, dt);
      const distStep = ride.speed * dt;
      ride.u += (distStep * ride.dir) / ride.line.length;
      ride.travelled += distStep;

      const uClamped = clamp(ride.u, 0, 1);
      ride.line.curve.getPointAt(uClamped, this._tmpPt);
      ride.line.curve.getTangentAt(uClamped, this._tmpTan);
      const nextU = clamp(uClamped + ride.dir * 0.03, 0, 1);
      ride.line.curve.getTangentAt(nextU, this._tmpTanNext);
      const curveTurn = this._tmpTan.x * this._tmpTanNext.z - this._tmpTan.z * this._tmpTanNext.x;
      ride.bank = damp(ride.bank, clamp(curveTurn * 18 * ride.dir, -0.22, 0.22), 7, dt);

      if (controls) {
        controls.pos.set(this._tmpPt.x, this._tmpPt.y + 0.18, this._tmpPt.z);
        controls.vy = 0;
        controls.vel.set(this._tmpTan.x * ride.dir * ride.speed, 0, this._tmpTan.z * ride.dir * ride.speed);
        controls.grounded = false;
        controls.skyRail = ride;
      }

      this._speedFx = damp(this._speedFx, wantOverdrive ? 0.82 : 0.36, 7, dt);
      this._sparkClock += dt * (wantOverdrive ? 44 : 24);
      while (this._sparkClock >= 1) {
        this._sparkClock -= 1;
        this._spawnSpark(this._tmpPt, this._tmpTan, ride.dir);
      }

      // Check terminal arrival
      if (ride.u <= 0 || ride.u >= 1) {
        const completed = ride.travelled >= ride.line.length * 0.65;
        const finishedLine = ride.line;
        this.dismount({ launch: true, controls, sound, actionSkills, onStyle });
        if (completed) {
          finishedLine.traversed = true;
          finishedLine.tubeMat.opacity = 0.96;
          finishedLine.sheathMat.opacity = 0.28;
          sound?.play?.('railFinish', { at: this._tmpPt, ref: 40, gain: 0.9 });
          onTraverse?.(finishedLine);
        }
      }
    } else if (!ride) {
      this._speedFx = damp(this._speedFx, 0, 8, Math.max(dt, 0.016));
    }

    // 3. Step grind sparks
    let liveSparks = 0;
    for (const sp of this.sparks) {
      if (sp.life <= 0) continue;
      sp.life -= dt;
      if (sp.life <= 0) continue;
      sp.vel.y -= 14 * dt;
      sp.pos.addScaledVector(sp.vel, dt);
      const sc = clamp(sp.life / sp.maxLife, 0, 1);
      this._tmpScale.setScalar(sc);
      this._tmpQuat.identity();
      this._tmpMat.compose(sp.pos, this._tmpQuat, this._tmpScale);
      this.sparkMesh.setMatrixAt(liveSparks++, this._tmpMat);
    }
    this.sparkMesh.count = liveSparks;
    if (liveSparks > 0) this.sparkMesh.instanceMatrix.needsUpdate = true;
  }

  reset(controls = null) {
    this.activeRide = null;
    this._speedFx = 0;
    this._sparkClock = 0;
    if (controls) controls.skyRail = null;
    for (const sp of this.sparks) sp.life = 0;
    this.sparkMesh.count = 0;
  }
}
