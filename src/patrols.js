// Roaming aerial Sentinel Patrol drones on Serath: three deterministic,
// non-overlapping closed Catmull-Rom circuits across the outer basins with
// curvature-derived banking, cel-shaded Sentinel Recon hulls, un-inked
// layer-1 additive searchlight cones (zero extra Three.js lights), and a
// stealth/detection/breach/ambush state machine.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { traceCover } from './cover.js';
import { clamp } from './util.js';

export const PATROL_MAX_HP = 65;
export const PATROL_UPLINK_SECONDS = 3.5;
export const PATROL_BLIND_SECONDS = 8.0;
export const PATROL_RESPAWN_SECONDS = 75.0;
export const PATROL_CONE_RANGE = 52;
export const PATROL_CONE_HALF_ANGLE = 0.30; // ~17.2 deg half-angle
export const PATROL_MIN_CLEARANCE = 18;
export const PATROL_SAFE_ZONE_RADIUS = 72;

export const PATROL_STATES = Object.freeze([
  'sweep',
  'pause',
  'double-back',
  'suspicious',
  'alerted',
  'blinded',
  'destroyed',
]);

// Three non-overlapping closed circuits across Serath's outer basins,
// keeping well clear of Kestrel Outpost (-4, -33) and the central safe zone.
export const PATROL_ROUTES = Object.freeze([
  Object.freeze({
    id: 'west-basin',
    name: 'Sentinel-W1',
    zone: 'Western Basin',
    speed: 11.5,
    baseAltitude: 22,
    startU: 0.08,
    sweepDuration: 11.0,
    pauseDuration: 2.2,
    doubleBackDuration: 3.0,
    waypoints: Object.freeze([
      Object.freeze([-112, -55]),
      Object.freeze([-155, -22]),
      Object.freeze([-196, -64]),
      Object.freeze([-186, -124]),
      Object.freeze([-132, -146]),
      Object.freeze([-96, -104]),
    ]),
  }),
  Object.freeze({
    id: 'north-basin',
    name: 'Sentinel-N2',
    zone: 'Northern Ridge',
    speed: 12.5,
    baseAltitude: 24,
    startU: 0.42,
    sweepDuration: 12.0,
    pauseDuration: 2.4,
    doubleBackDuration: 3.2,
    waypoints: Object.freeze([
      Object.freeze([-82, -172]),
      Object.freeze([-24, -158]),
      Object.freeze([42, -178]),
      Object.freeze([52, -242]),
      Object.freeze([-12, -276]),
      Object.freeze([-78, -238]),
    ]),
  }),
  Object.freeze({
    id: 'east-flats',
    name: 'Sentinel-E3',
    zone: 'Eastern Flats',
    speed: 11.0,
    baseAltitude: 22,
    startU: 0.71,
    sweepDuration: 10.5,
    pauseDuration: 2.1,
    doubleBackDuration: 2.8,
    waypoints: Object.freeze([
      Object.freeze([86, -72]),
      Object.freeze([142, -62]),
      Object.freeze([194, -104]),
      Object.freeze([184, -168]),
      Object.freeze([126, -196]),
      Object.freeze([84, -140]),
    ]),
  }),
]);

const CONE_COLORS = Object.freeze({
  sweep: 0x6ce8ff,
  pause: 0x8ef6ff,
  'double-back': 0x6ce8ff,
  suspicious: 0xffba42,
  alerted: 0xff3d54,
});

const CONE_OPACITY = Object.freeze({
  sweep: 0.20,
  pause: 0.24,
  'double-back': 0.22,
  suspicious: 0.30,
  alerted: 0.38,
});

const CORE_COLORS = Object.freeze({
  sweep: 0x7ef6ff,
  pause: 0xaefaff,
  'double-back': 0x7ef6ff,
  suspicious: 0xffbe4a,
  alerted: 0xff3d54,
  blinded: 0x7858a8,
});

const SUSPICION_FILL_STAND = 0.48;
const SUSPICION_FILL_CROUCH = 0.22;
const SUSPICION_DECAY_STAND = 0.32;
const SUSPICION_DECAY_CROUCH = 0.42;
const SONAR_INTERVAL = 0.55;
const UPLINK_COOLDOWN = 18.0;
const OPTIC_LOCAL_Y = -0.68;
const OPTIC_LOCAL_Z = 0.52;
const OPTIC_HIT_RADIUS = 0.95;
const HULL_HIT_RADIUS = 1.85;
const GIMBAL_PITCH_DEFAULT = 0.98; // ~56 deg below horizontal

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const _tmpA = new THREE.Vector3();
const _tmpB = new THREE.Vector3();
const _tmpC = new THREE.Vector3();
const _tmpQ = new THREE.Quaternion();

function wrapAngle(a) {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function wrapU(u) {
  const m = u % 1;
  return m < 0 ? m + 1 : m;
}

function surfaceTopAt(x, z, ground, mesaTop) {
  const g = typeof ground === 'function' ? ground(x, z) : 0;
  const m = typeof mesaTop === 'function' ? mesaTop(x, z) : -Infinity;
  const gy = Number.isFinite(g) ? g : 0;
  const my = Number.isFinite(m) ? m : -Infinity;
  return Math.max(gy, my);
}

function peakSurfaceNear(x, z, ground, mesaTop, radius = 14) {
  let peak = surfaceTopAt(x, z, ground, mesaTop);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const h = surfaceTopAt(x + Math.cos(a) * radius, z + Math.sin(a) * radius, ground, mesaTop);
    if (h > peak) peak = h;
  }
  return peak;
}

// Build a closed Catmull-Rom curve whose entire length clears terrain and
// mesa peaks by at least PATROL_MIN_CLEARANCE (18 m) with extra spline margin.
export function buildPatrolCurve(route, { ground = null, mesaTop = null } = {}) {
  const minMargin = PATROL_MIN_CLEARANCE + 2.5;
  const pts = route.waypoints.map(([x, z]) => {
    const peak = peakSurfaceNear(x, z, ground, mesaTop, 14);
    const y = Math.max(route.baseAltitude, peak + minMargin);
    return new THREE.Vector3(x, y, z);
  });
  let curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0.5);

  // Two lifting passes guarantee even interpolated arcs between waypoints
  // stay strictly above mesa peaks by >= PATROL_MIN_CLEARANCE.
  for (let pass = 0; pass < 2; pass++) {
    let lifted = false;
    const samples = 72;
    for (let i = 0; i < samples; i++) {
      const u = i / samples;
      const p = curve.getPointAt(u, _tmpA);
      const peak = peakSurfaceNear(p.x, p.z, ground, mesaTop, 8);
      const needed = peak + PATROL_MIN_CLEARANCE + 1.5;
      if (p.y < needed) {
        const deficit = needed - p.y;
        // Lift the two nearest control points smoothly.
        let bestIdx = 0, bestD = Infinity;
        let secondIdx = 1, secondD = Infinity;
        for (let k = 0; k < pts.length; k++) {
          const d = Math.hypot(pts[k].x - p.x, pts[k].z - p.z);
          if (d < bestD) {
            secondIdx = bestIdx;
            secondD = bestD;
            bestIdx = k;
            bestD = d;
          } else if (d < secondD) {
            secondIdx = k;
            secondD = d;
          }
        }
        pts[bestIdx].y += deficit;
        pts[secondIdx].y += deficit * 0.45;
        lifted = true;
      }
    }
    if (!lifted) break;
    curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0.5);
  }
  return curve;
}

// Evaluate smooth Catmull-Rom position, heading, signed horizontal curvature,
// and banking roll lean = clamp(atan(v^2 * bend / 9.8), -0.35, 0.35).
export function computePatrolKinematics(curve, u, speed, length = curve.getLength(), out = null) {
  const uNorm = wrapU(u);
  const eps = 0.005;
  const pos = out?.pos ? curve.getPointAt(uNorm, out.pos) : curve.getPointAt(uNorm);
  const tan = out?.tan ? curve.getTangentAt(uNorm, out.tan) : curve.getTangentAt(uNorm);
  const tPrev = curve.getTangentAt(wrapU(uNorm - eps), _tmpB);
  const tNext = curve.getTangentAt(wrapU(uNorm + eps), _tmpC);
  const yaw = Math.atan2(tan.x, tan.z);
  const yawPrev = Math.atan2(tPrev.x, tPrev.z);
  const yawNext = Math.atan2(tNext.x, tNext.z);
  const dYaw = wrapAngle(yawNext - yawPrev);
  const ds = Math.max(0.01, 2 * eps * Math.max(1, length));
  const bend = dYaw / ds;
  const lean = clamp(Math.atan((speed * speed * bend) / 9.8), -0.35, 0.35);
  if (out) {
    out.yaw = yaw;
    out.bend = bend;
    out.lean = lean;
    return out;
  }
  return { pos, tan, yaw, bend, lean };
}

// Pure searchlight cone containment test. dir must be normalized.
export function isPointInSearchlightCone(origin, dir, point, {
  range = PATROL_CONE_RANGE,
  halfAngle = PATROL_CONE_HALF_ANGLE,
} = {}) {
  const ox = point.x - origin.x;
  const oy = point.y - origin.y;
  const oz = point.z - origin.z;
  const distSq = ox * ox + oy * oy + oz * oz;
  if (distSq <= 1e-8 || distSq > range * range) {
    return { inside: false, dist: Math.sqrt(distSq), cosAngle: -1, angle: Math.PI };
  }
  const dist = Math.sqrt(distSq);
  const cosAngle = (ox * dir.x + oy * dir.y + oz * dir.z) / dist;
  const cosHalf = Math.cos(halfAngle);
  return {
    inside: cosAngle >= cosHalf,
    dist,
    cosAngle,
    angle: Math.acos(clamp(cosAngle, -1, 1)),
  };
}

// Pure line-of-sight occlusion test using cover.js traceCover plus terrain height.
export function hasLineOfSight(origin, target, { obstacles = null, ground = null } = {}) {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dz = target.z - origin.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= 0.15) return true;
  const inv = 1 / dist;
  const dir = _tmpA.set(dx * inv, dy * inv, dz * inv);
  const margin = Math.max(0.1, dist - 0.35);

  if (obstacles) {
    const hit = traceCover(obstacles, origin, dir, margin);
    if (hit && hit.t < margin) return false;
  }

  if (typeof ground === 'function') {
    const steps = 8;
    for (let i = 1; i < steps; i++) {
      const f = i / steps;
      const px = origin.x + dx * f;
      const py = origin.y + dy * f;
      const pz = origin.z + dz * f;
      const gy = ground(px, pz);
      if (Number.isFinite(gy) && gy > py + 0.25) return false;
    }
  }

  return true;
}

function raySphereHit(origin, dir, center, radius, maxDist) {
  const ocX = center.x - origin.x;
  const ocY = center.y - origin.y;
  const ocZ = center.z - origin.z;
  const along = ocX * dir.x + ocY * dir.y + ocZ * dir.z;
  const dSq = ocX * ocX + ocY * ocY + ocZ * ocZ - along * along;
  const rSq = radius * radius;
  if (dSq > rSq) return Infinity;
  const half = Math.sqrt(rSq - dSq);
  const t = along - half;
  if (t >= 0 && t <= maxDist) return t;
  const tFar = along + half;
  if (tFar >= 0 && tFar <= maxDist) return 0;
  return Infinity;
}

// Build one procedural cel-shaded Sentinel Recon hull with Builder (layer 0
// merged mesh + layer 1 ink edges) and return reusable templates.
function createReconHullTemplate(mats) {
  const hullMat = mats?.frame ?? new THREE.MeshToonMaterial({ color: 0x4b4062 });
  const trimMat = mats?.panelDark ?? new THREE.MeshToonMaterial({ color: 0x7b6a94 });
  const accentMat = mats?.wall ?? new THREE.MeshToonMaterial({ color: 0xb6a3c6 });

  const b = new Builder();
  // Sleek central fuselage & tapered recon nose (+Z is forward)
  b.box(1.15, 0.52, 2.25, hullMat, 0, 0, 0);
  b.cone(0.54, 1.1, 6, trimMat, 0, -0.02, 1.62, { rotX: Math.PI / 2 });
  // Dorsal spine sensor fin
  b.box(0.22, 0.42, 1.35, accentMat, 0, 0.42, -0.18);
  // Swept twin recon wings + downturned wingtips
  b.box(1.65, 0.14, 0.78, trimMat, -1.25, 0.04, -0.22, { rotY: 0.24, rotZ: -0.08 });
  b.box(1.65, 0.14, 0.78, trimMat, 1.25, 0.04, -0.22, { rotY: -0.24, rotZ: 0.08 });
  b.box(0.14, 0.44, 0.56, accentMat, -2.02, -0.16, -0.42, { rotZ: 0.18 });
  b.box(0.14, 0.44, 0.56, accentMat, 2.02, -0.16, -0.42, { rotZ: -0.18 });
  // Dual rear thruster nacelles
  b.cyl(0.22, 0.28, 0.72, 8, hullMat, -0.44, 0.02, -1.22, { rotX: Math.PI / 2 });
  b.cyl(0.22, 0.28, 0.72, 8, hullMat, 0.44, 0.02, -1.22, { rotX: Math.PI / 2 });
  // Underslung optic gimbal housing collar
  b.cyl(0.46, 0.36, 0.32, 8, hullMat, 0, -0.40, OPTIC_LOCAL_Z);

  const built = b.finish(new THREE.Group(), { layer: 0, frustumCulled: true });
  return built;
}

function cloneHullInstance(template) {
  const group = new THREE.Group();
  for (const child of template.children) {
    if (child.isLineSegments) {
      const lines = new THREE.LineSegments(child.geometry, child.material);
      lines.layers.set(1);
      lines.frustumCulled = true;
      group.add(lines);
    } else if (child.isMesh) {
      const mesh = new THREE.Mesh(child.geometry, child.material);
      mesh.layers.set(0);
      mesh.frustumCulled = true;
      group.add(mesh);
    }
  }
  return group;
}

export class SentinelPatrols {
  constructor(scene, {
    mats = null,
    ground = null,
    mesaTop = null,
    reducedMotion = false,
    onEvent = null,
    routes = PATROL_ROUTES,
  } = {}) {
    this.scene = scene;
    this.ground = ground;
    this.mesaTop = mesaTop;
    this.reducedMotion = Boolean(reducedMotion);
    this.onEvent = onEvent;

    this.group = new THREE.Group();
    this.group.name = 'SentinelPatrols';
    scene?.add(this.group);

    this._hullTemplate = createReconHullTemplate(mats);
    this._coreGeo = new THREE.SphereGeometry(0.44, 12, 8);
    // Unit-length open cone extending along -Y from apex (0,0,0) to y = -1 with base radius = tan(halfAngle)
    const baseR = Math.tan(PATROL_CONE_HALF_ANGLE);
    this._coneGeo = new THREE.CylinderGeometry(0.24, baseR, 1, 18, 1, true);
    this._coneGeo.translate(0, -0.5, 0);

    this.drones = routes.map((route, index) => this._createDrone(route, index));
    this._syncAllVisuals(0);
  }

  _createDrone(route, index) {
    const curve = buildPatrolCurve(route, { ground: this.ground, mesaTop: this.mesaTop });
    const length = curve.getLength();

    const root = new THREE.Group();
    root.name = `Patrol_${route.id}`;
    const hull = cloneHullInstance(this._hullTemplate);
    root.add(hull);

    const coreMat = new THREE.MeshBasicMaterial({ color: CORE_COLORS.sweep, fog: false });
    const coreMesh = new THREE.Mesh(this._coreGeo, coreMat);
    coreMesh.layers.set(1);
    coreMesh.position.set(0, OPTIC_LOCAL_Y, OPTIC_LOCAL_Z);
    root.add(coreMesh);

    const coneMat = new THREE.MeshBasicMaterial({
      color: CONE_COLORS.sweep,
      transparent: true,
      opacity: CONE_OPACITY.sweep,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const coneMesh = new THREE.Mesh(this._coneGeo, coneMat);
    coneMesh.layers.set(1);
    coneMesh.frustumCulled = false;
    this.group.add(root, coneMesh);

    const kin = computePatrolKinematics(curve, route.startU, route.speed, length);

    return {
      index,
      id: route.id,
      name: route.name,
      zone: route.zone,
      route,
      curve,
      length,
      u: route.startU,
      speed: route.speed,
      pos: kin.pos.clone(),
      vel: new THREE.Vector3(),
      opticPos: kin.pos.clone().add(new THREE.Vector3(0, OPTIC_LOCAL_Y, 0)),
      beamDir: new THREE.Vector3(0, -1, 0),
      groundSpot: new THREE.Vector3(kin.pos.x, 0, kin.pos.z),
      groundRadius: 8,
      coneLength: PATROL_CONE_RANGE,
      yaw: kin.yaw,
      bend: kin.bend,
      lean: kin.lean,
      hp: PATROL_MAX_HP,
      maxHp: PATROL_MAX_HP,
      alive: true,
      dead: false,
      state: 'sweep',
      phaseTimer: 0,
      sweepPhase: index * 2.1,
      suspicion: 0,
      alertTimer: 0,
      blindTimer: 0,
      respawnTimer: 0,
      uplinkCooldown: 0,
      sonarTimer: 0,
      breachVulnT: 0,
      flash: 0,
      lastSeenPos: new THREE.Vector3(),
      root,
      coreMesh,
      coreMat,
      coneMesh,
      coneMat,
    };
  }

  _updateDroneKinematics(drone, dt, dirSign = 1, speedScale = 1) {
    const prevX = drone.pos.x;
    const prevY = drone.pos.y;
    const prevZ = drone.pos.z;
    const effectiveSpeed = drone.speed * speedScale;
    if (dt > 0 && effectiveSpeed > 0) {
      const du = (effectiveSpeed * dt * dirSign) / Math.max(1, drone.length);
      drone.u = wrapU(drone.u + du);
    }
    const kin = computePatrolKinematics(drone.curve, drone.u, effectiveSpeed * dirSign, drone.length, {
      pos: drone.pos,
      tan: _tmpA,
    });
    drone.yaw = dirSign < 0 ? wrapAngle(kin.yaw + Math.PI) : kin.yaw;
    drone.bend = kin.bend * dirSign;
    drone.lean = kin.lean;
    if (dt > 0) {
      drone.vel.set((drone.pos.x - prevX) / dt, (drone.pos.y - prevY) / dt, (drone.pos.z - prevZ) / dt);
    } else {
      drone.vel.set(0, 0, 0);
    }
  }

  _computeBeamDirection(drone, trackPos = null) {
    // Optic gimbal position in world space
    const sy = Math.sin(drone.yaw);
    const cy = Math.cos(drone.yaw);
    drone.opticPos.set(
      drone.pos.x + sy * OPTIC_LOCAL_Z,
      drone.pos.y + OPTIC_LOCAL_Y,
      drone.pos.z + cy * OPTIC_LOCAL_Z,
    );

    if (trackPos) {
      drone.beamDir.subVectors(trackPos, drone.opticPos);
      if (drone.beamDir.lengthSq() > 1e-4) {
        drone.beamDir.normalize();
        return;
      }
    }

    const sweepAmp = this.reducedMotion
      ? 0.12
      : drone.state === 'pause'
        ? 0.65
        : drone.state === 'double-back'
          ? 0.48
          : 0.40;
    const sweepYaw = drone.yaw + Math.sin(drone.sweepPhase) * sweepAmp;
    const pitch = GIMBAL_PITCH_DEFAULT;
    const cp = Math.cos(pitch);
    drone.beamDir.set(Math.sin(sweepYaw) * cp, -Math.sin(pitch), Math.cos(sweepYaw) * cp).normalize();
  }

  _syncDroneVisual(drone, t) {
    const visible = drone.alive;
    drone.root.visible = visible;
    if (!visible) {
      drone.coneMesh.visible = false;
      return;
    }

    const bob = this.reducedMotion ? 0 : Math.sin(t * 1.9 + drone.index * 1.7) * 0.18;
    drone.root.position.set(drone.pos.x, drone.pos.y + bob, drone.pos.z);
    drone.root.rotation.order = 'YXZ';
    drone.root.rotation.set(0, drone.yaw, -drone.lean);

    // Compute cone length to reach slightly into the ground plane beneath the beam.
    const groundAtDrone = typeof this.ground === 'function' ? this.ground(drone.opticPos.x, drone.opticPos.z) : 0;
    const dyDown = Math.max(0.25, -drone.beamDir.y);
    const estDist = clamp(((drone.opticPos.y - groundAtDrone) / dyDown) + 2.5, 16, PATROL_CONE_RANGE);
    drone.coneLength = estDist;

    // Ground footprint center & radius for Survey Map display
    const hitDist = Math.max(1, (drone.opticPos.y - groundAtDrone) / dyDown);
    drone.groundSpot.set(
      drone.opticPos.x + drone.beamDir.x * hitDist,
      groundAtDrone,
      drone.opticPos.z + drone.beamDir.z * hitDist,
    );
    drone.groundRadius = clamp(hitDist * Math.tan(PATROL_CONE_HALF_ANGLE), 5, 18);

    const coneOn = drone.state !== 'blinded';
    drone.coneMesh.visible = coneOn;
    if (coneOn) {
      drone.coneMesh.position.copy(drone.opticPos);
      _tmpQ.setFromUnitVectors(DOWN, drone.beamDir);
      drone.coneMesh.quaternion.copy(_tmpQ);
      drone.coneMesh.scale.set(estDist, estDist, estDist);
      drone.coneMat.color.setHex(CONE_COLORS[drone.state] ?? CONE_COLORS.sweep);
      const pulse = !this.reducedMotion && drone.state === 'alerted' ? 0.08 * Math.sin(t * 18) : 0;
      drone.coneMat.opacity = clamp((CONE_OPACITY[drone.state] ?? CONE_OPACITY.sweep) + pulse, 0.08, 0.55);
    }

    const coreHex = drone.flash > 0 ? 0xffffff : (CORE_COLORS[drone.state] ?? CORE_COLORS.sweep);
    drone.coreMat.color.setHex(coreHex);
  }

  _syncAllVisuals(t) {
    for (const drone of this.drones) {
      this._computeBeamDirection(drone);
      this._syncDroneVisual(drone, t);
    }
  }

  update(dt, t = 0, {
    visible = true,
    enabled = true,
    playerPos = null,
    playerEyePos = null,
    crouching = false,
    obstacles = null,
    night = false,
    reducedMotion = this.reducedMotion,
  } = {}) {
    this.reducedMotion = Boolean(reducedMotion);
    this.group.visible = Boolean(visible);
    if (!visible || dt <= 0) return;

    const targetPos = playerEyePos ?? playerPos;

    for (const drone of this.drones) {
      if (drone.flash > 0) drone.flash = Math.max(0, drone.flash - dt * 5);
      if (drone.breachVulnT > 0) drone.breachVulnT = Math.max(0, drone.breachVulnT - dt);
      if (drone.uplinkCooldown > 0) drone.uplinkCooldown = Math.max(0, drone.uplinkCooldown - dt);

      // Destroyed -> count down route respawn cooldown
      if (!drone.alive) {
        drone.respawnTimer = Math.max(0, drone.respawnTimer - dt);
        if (drone.respawnTimer <= 0) {
          this._respawnDrone(drone);
        }
        continue;
      }

      // Blinded by OPTIC REBOOT -> searchlight off for 8 s
      if (drone.state === 'blinded') {
        drone.blindTimer = Math.max(0, drone.blindTimer - dt);
        this._updateDroneKinematics(drone, dt, 1, 0.18);
        this._computeBeamDirection(drone);
        if (drone.blindTimer <= 0) {
          drone.state = 'sweep';
          drone.phaseTimer = 0;
        }
        this._syncDroneVisual(drone, t);
        continue;
      }

      // Movement & deterministic sweep/pause/double-back cadence
      let dirSign = 1;
      let speedScale = 1;
      if (drone.state === 'pause') {
        speedScale = 0.2;
      } else if (drone.state === 'double-back') {
        dirSign = -1;
        speedScale = 0.65;
      } else if (drone.state === 'suspicious') {
        speedScale = 0.30;
      } else if (drone.state === 'alerted') {
        speedScale = 0.15;
      }

      this._updateDroneKinematics(drone, dt, dirSign, speedScale);

      const sweepRate = drone.state === 'pause' ? 1.75 : drone.state === 'double-back' ? 1.4 : 1.15;
      if (drone.state !== 'suspicious' && drone.state !== 'alerted') {
        drone.sweepPhase += dt * (this.reducedMotion ? sweepRate * 0.4 : sweepRate);
      }

      const tracking = (drone.state === 'suspicious' || drone.state === 'alerted') && drone.lastSeenPos.lengthSq() > 0
        ? drone.lastSeenPos
        : null;
      this._computeBeamDirection(drone, tracking);

      // Evaluate player visibility inside the searchlight cone
      let seesPlayer = false;
      if (enabled && targetPos) {
        const coneCheck = isPointInSearchlightCone(drone.opticPos, drone.beamDir, targetPos, {
          range: PATROL_CONE_RANGE,
          halfAngle: PATROL_CONE_HALF_ANGLE,
        });
        if (coneCheck.inside) {
          seesPlayer = hasLineOfSight(drone.opticPos, targetPos, { obstacles, ground: this.ground });
        }
      }

      if (seesPlayer && targetPos) {
        drone.lastSeenPos.copy(targetPos);
        this._computeBeamDirection(drone, drone.lastSeenPos);
      }

      // State transitions
      if (drone.state === 'alerted') {
        drone.alertTimer = Math.max(0, drone.alertTimer - dt);
        if (drone.alertTimer <= 0) {
          const raidPos = (playerPos ?? drone.lastSeenPos).clone();
          drone.state = 'sweep';
          drone.suspicion = 0;
          drone.alertTimer = 0;
          drone.phaseTimer = 0;
          drone.uplinkCooldown = UPLINK_COOLDOWN;
          this.onEvent?.('raidTriggered', { drone, pos: drone.pos.clone(), targetPos: raidPos, night });
        }
      } else if (drone.state === 'suspicious') {
        if (seesPlayer) {
          const fillRate = crouching ? SUSPICION_FILL_CROUCH : SUSPICION_FILL_STAND;
          drone.suspicion = clamp(drone.suspicion + fillRate * dt, 0, 1);
          drone.sonarTimer -= dt;
          if (drone.sonarTimer <= 0) {
            drone.sonarTimer = SONAR_INTERVAL;
            this.onEvent?.('sonar', {
              drone,
              pos: drone.pos.clone(),
              suspicion: drone.suspicion,
              pitch: 0.85 + drone.suspicion * 0.6,
            });
          }
          if (drone.suspicion >= 1 && drone.uplinkCooldown <= 0) {
            drone.state = 'alerted';
            drone.alertTimer = PATROL_UPLINK_SECONDS;
            this.onEvent?.('alerted', {
              drone,
              pos: drone.pos.clone(),
              alertTimer: drone.alertTimer,
            });
          }
        } else {
          const decayRate = crouching ? SUSPICION_DECAY_CROUCH : SUSPICION_DECAY_STAND;
          drone.suspicion = Math.max(0, drone.suspicion - decayRate * dt);
          if (drone.suspicion <= 0) {
            drone.state = 'sweep';
            drone.phaseTimer = 0;
          }
        }
      } else {
        // Patrol states: sweep -> pause -> double-back -> sweep
        if (seesPlayer && drone.uplinkCooldown <= 0) {
          drone.state = 'suspicious';
          const fillRate = crouching ? SUSPICION_FILL_CROUCH : SUSPICION_FILL_STAND;
          drone.suspicion = clamp(drone.suspicion + fillRate * dt, 0.08, 1);
          drone.sonarTimer = 0;
          this.onEvent?.('sonar', {
            drone,
            pos: drone.pos.clone(),
            suspicion: drone.suspicion,
            pitch: 0.85 + drone.suspicion * 0.6,
          });
        } else {
          drone.phaseTimer += dt;
          if (drone.state === 'sweep' && drone.phaseTimer >= drone.route.sweepDuration) {
            drone.state = 'pause';
            drone.phaseTimer = 0;
          } else if (drone.state === 'pause' && drone.phaseTimer >= drone.route.pauseDuration) {
            drone.state = 'double-back';
            drone.phaseTimer = 0;
          } else if (drone.state === 'double-back' && drone.phaseTimer >= drone.route.doubleBackDuration) {
            drone.state = 'sweep';
            drone.phaseTimer = 0;
          }
        }
      }

      this._syncDroneVisual(drone, t);
    }
  }

  _respawnDrone(drone) {
    drone.alive = true;
    drone.dead = false;
    drone.hp = drone.maxHp;
    drone.u = drone.route.startU;
    drone.state = 'sweep';
    drone.phaseTimer = 0;
    drone.suspicion = 0;
    drone.alertTimer = 0;
    drone.blindTimer = 0;
    drone.respawnTimer = 0;
    drone.uplinkCooldown = 0;
    drone.breachVulnT = 0;
    drone.flash = 0;
    this._updateDroneKinematics(drone, 0, 1, 1);
    this._computeBeamDirection(drone);
    this._syncDroneVisual(drone, 0);
    this.onEvent?.('respawned', { drone, pos: drone.pos.clone() });
  }

  // Ray hit-test against living drones (prioritizing optic core crits).
  hit(origin, dir, maxDist = 95, assist = 0) {
    let best = null;
    for (const drone of this.drones) {
      if (!drone.alive) continue;
      const coreR = OPTIC_HIT_RADIUS + assist * 2.0;
      const tCore = raySphereHit(origin, dir, drone.opticPos, coreR, maxDist);
      if (tCore < (best?.t ?? Infinity)) {
        best = {
          drone,
          t: tCore,
          crit: true,
          point: origin.clone().addScaledVector(dir, tCore),
        };
        continue;
      }
      const hullR = HULL_HIT_RADIUS + assist * 2.5;
      const tHull = raySphereHit(origin, dir, drone.pos, hullR, maxDist);
      if (tHull < (best?.t ?? Infinity)) {
        best = {
          drone,
          t: tHull,
          crit: false,
          point: origin.clone().addScaledVector(dir, tHull),
        };
      }
    }
    return best;
  }

  // Damage a patrol drone. Shooting the optic core deals 2.25x crit damage;
  // destroying the drone mid-air scatters high-value Sungold/Core salvage.
  damage(drone, amount, { crit = false, element = null } = {}) {
    if (!drone || !drone.alive || !Number.isFinite(amount) || amount <= 0) return 0;
    const critMul = crit ? 2.25 : 1.0;
    const vulnMul = drone.breachVulnT > 0 ? 1.35 : 1.0;
    const dealt = Math.max(1, Math.round(amount * critMul * vulnMul));
    drone.hp = Math.max(0, drone.hp - dealt);
    drone.flash = 1;
    if (drone.hp <= 0) {
      drone.alive = false;
      drone.dead = true;
      drone.state = 'destroyed';
      drone.suspicion = 0;
      drone.alertTimer = 0;
      drone.blindTimer = 0;
      drone.respawnTimer = PATROL_RESPAWN_SECONDS;
      drone.root.visible = false;
      drone.coneMesh.visible = false;
      const salvage = [
        { item: 'sungold', qty: 12 },
        { item: 'sungold', qty: 12 },
        { item: 'core', qty: 1 },
      ];
      this.onEvent?.('destroyed', {
        drone,
        pos: drone.pos.clone(),
        crit,
        element,
        salvage,
      });
    }
    return dealt;
  }

  // OPTIC REBOOT quickhack blinds the searchlight for 8 seconds and aborts alert.
  blind(drone, duration = PATROL_BLIND_SECONDS) {
    if (!drone || !drone.alive) return false;
    const dur = Math.max(0.5, Number(duration) || PATROL_BLIND_SECONDS);
    drone.state = 'blinded';
    drone.blindTimer = Math.max(drone.blindTimer, dur);
    drone.suspicion = 0;
    drone.alertTimer = 0;
    drone.breachVulnT = Math.max(drone.breachVulnT, dur);
    drone.coneMesh.visible = false;
    drone.coreMat.color.setHex(CORE_COLORS.blinded);
    this.onEvent?.('blinded', { drone, pos: drone.pos.clone(), duration: dur });
    return true;
  }

  getHudState() {
    let top = null;
    for (const drone of this.drones) {
      if (!drone.alive) continue;
      if (drone.state === 'alerted') {
        if (!top || top.state !== 'alerted' || drone.alertTimer < top.alertTimer) {
          top = {
            state: 'alerted',
            droneId: drone.id,
            name: drone.name,
            suspicion: 1,
            alertTimer: drone.alertTimer,
            fill: clamp(1 - drone.alertTimer / PATROL_UPLINK_SECONDS, 0, 1),
            label: `${drone.name.toUpperCase()} ALERT · RAID UPLINK ${drone.alertTimer.toFixed(1)}s`,
          };
        }
      } else if (drone.state === 'suspicious' && drone.suspicion > 0.01) {
        if (!top || (top.state !== 'alerted' && drone.suspicion > top.suspicion)) {
          const pct = Math.min(99, Math.max(1, Math.round(drone.suspicion * 100)));
          top = {
            state: 'suspicious',
            droneId: drone.id,
            name: drone.name,
            suspicion: drone.suspicion,
            alertTimer: 0,
            fill: drone.suspicion,
            label: `${drone.name.toUpperCase()} SCAN · DETECTING ${pct}%`,
          };
        }
      }
    }
    return top;
  }

  getMapData() {
    const out = [];
    for (const drone of this.drones) {
      if (!drone.alive) continue;
      out.push({
        id: drone.id,
        name: drone.name,
        x: drone.pos.x,
        z: drone.pos.z,
        yaw: drone.yaw,
        state: drone.state,
        blind: drone.state === 'blinded',
        coneX: drone.groundSpot.x,
        coneZ: drone.groundSpot.z,
        coneRadius: drone.groundRadius,
      });
    }
    return out;
  }

  reset() {
    for (const drone of this.drones) {
      drone.alive = true;
      drone.dead = false;
      drone.hp = drone.maxHp;
      drone.u = drone.route.startU;
      drone.state = 'sweep';
      drone.phaseTimer = 0;
      drone.sweepPhase = drone.index * 2.1;
      drone.suspicion = 0;
      drone.alertTimer = 0;
      drone.blindTimer = 0;
      drone.respawnTimer = 0;
      drone.uplinkCooldown = 0;
      drone.sonarTimer = 0;
      drone.breachVulnT = 0;
      drone.flash = 0;
      drone.lastSeenPos.set(0, 0, 0);
      this._updateDroneKinematics(drone, 0, 1, 1);
      this._computeBeamDirection(drone);
      this._syncDroneVisual(drone, 0);
    }
  }

  dispose() {
    for (const drone of this.drones) {
      drone.coreMat.dispose();
      drone.coneMat.dispose();
    }
    this._coreGeo.dispose();
    this._coneGeo.dispose();
    for (const child of this._hullTemplate.children) {
      child.geometry?.dispose?.();
      if (child.isLineSegments) child.material?.dispose?.();
    }
    this.group.parent?.remove(this.group);
  }
}
