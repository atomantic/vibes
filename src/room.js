import * as THREE from 'three';
import { wallFrame, decorateWall, screen, pipeH } from './greebles.js';
import { LIFT, SHAFT_R } from './worldData.js';
import { arcadeCabinet } from './props.js';
import { placard } from './kestrel.js';

const TAU = Math.PI * 2;

// A flat slab in the shape of a ring, or of a slice of one; its top is at y = h.
export function ringSlab(r0, r1, h, a0 = 0, a1 = TAU, curveSegments = 40) {
  const s = new THREE.Shape();
  if (a1 - a0 >= TAU) {
    s.absarc(0, 0, r1, 0, TAU, false);
    if (r0 > 0) s.holes.push(new THREE.Path().absarc(0, 0, r0, 0, TAU, true));
  } else {
    s.absarc(0, 0, r1, a0, a1, false);
    if (r0 > 0) s.absarc(0, 0, r0, a1, a0, true);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments });
  g.rotateX(-Math.PI / 2);
  return g;
}

// A rectangular slab with the lift shaft cut through it; its top is at y = top.
export function slabWithShaft(w, d, h, top, r = SHAFT_R + 0.3) {
  const s = new THREE.Shape([new THREE.Vector2(-w / 2, -d / 2), new THREE.Vector2(w / 2, -d / 2), new THREE.Vector2(w / 2, d / 2), new THREE.Vector2(-w / 2, d / 2)]);
  s.holes.push(new THREE.Path().absarc(LIFT.x, -LIFT.z, r, 0, TAU, true));
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 40 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, top - h, 0);
  return g;
}

// The bay floor around the lift: four plates cut to the shaft, and a collar.
function hatchFloor(b, mats) {
  const cut = SHAFT_R + 0.32, a0 = Math.asin(0.04 / cut);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const pts = [[0.04, 2.96], [2.96, 2.96], [2.96, 0.04]];
    for (let k = 0; k <= 12; k++) { const a = a0 + (Math.PI / 2 - 2 * a0) * k / 12; pts.push([Math.cos(a) * cut, Math.sin(a) * cut]); }
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x * sx, y * sy))), { depth: 0.12, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    b.add(g.translate(LIFT.x, -0.12, LIFT.z), mats.floor, { angle: 30 });
  }
  b.add(ringSlab(LIFT.r + 0.02, cut - 0.03, 0.12).translate(LIFT.x, -0.115, LIFT.z), mats.frame, { angle: 50 });
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + 0.35;
    b.add(ringSlab(LIFT.r + 0.1, cut - 0.12, 0.012, a, a + 0.87, 10).translate(LIFT.x, 0.005, LIFT.z), mats.stripes, { ink: false });
  }
}

export const ROOM = { W: 18, D: 16, H: 5.2, T: 0.4 };
export const DOOR = { z0: 1.0, z1: 3.4, h: 2.8, x: -9 };
export const AIRLOCK = { x0: -8.6, x1: -6.8, h: 2.8, zIn: -8, zOut: -10.9, rampEnd: -18.9 };

export function buildRoom(scene, { builder: b, shellBuilder = b, mats, rng: r, lights = scene, lightPool = null, screens = null }) {
  const { W, D, H, T } = ROOM;
  const hw = W / 2, hd = D / 2;
  const sb = shellBuilder;
  const obstacles = [];
  const sMat = (key, fallback) => (screens?.[key]?.material) || fallback;

  // --- floor and ceiling deck plates
  sb.add(slabWithShaft(W, D, 0.1, -0.15), mats.dark, { ink: false });
  sb.box(W + 1, 0.2, D + 1, mats.dark, 0, H + 0.3, 0, { ink: false });
  for (let x = -hw + 1; x < hw; x += 2) {
    for (let z = -hd + 1; z < hd; z += 2) {
      const patch = r.chance(0.22) && [x + r.range(-0.2, 0.2), z + r.range(-0.2, 0.2)];
      b.box(1.92, 0.12, 1.92, Math.abs(x) === 2 ? mats.dark : mats.frame, x, H + 0.06, z);
      if (Math.abs(x - LIFT.x) < 3 && Math.abs(z - LIFT.z) < 3) continue; // the lift comes up here
      const deck = Math.abs(x) < 3 ? mats.shipHullDark : Math.abs(x) === 4 ? mats.wall2 : mats.frame;
      b.box(1.96, 0.12, 1.96, deck, x, -0.06, z);
      if (patch) b.box(1.2, 0.02, 1.2, deck, patch[0], 0.01, patch[1]);
    }
  }
  hatchFloor(b, mats);
  placard(b, 'vault', 1.62, 0.4, LIFT.x, 0.012, LIFT.z - 2.45, { rotX: -Math.PI / 2, rotY: Math.PI });
  // ceiling beams grid
  for (const x of [-6, -2, 2, 6]) b.box(0.28, 0.22, D, mats.frame, x, H - 0.1, 0);
  for (const z of [-4, 0, 4]) b.box(W, 0.22, 0.28, mats.frame, 0, H - 0.1, z);
  // ceiling light fixtures
  for (const x of [-4, 0, 4]) {
    for (const z of [-6, -2, 2, 6]) {
      b.box(1.7, 0.14, 0.7, mats.panelDark, x, H - 0.07, z);
      b.box(1.4, 0.06, 0.36, mats.light, x, H - 0.16, z, { ink: false });
    }
  }

  // The two routes out of the lift. Follow the cool stripe to the holo
  // table, the amber one to the surface. Keep clear of the moving hatch.
  b.box(7.35, 0.012, 0.21, mats.shipTeal, -5.18, 0.024, 2.23, { ink: false });
  b.box(0.21, 0.012, 8.8, mats.rust, -7.7, 0.024, -3.37, { ink: false });
  for (let i = 0; i < 4; i++) {
    for (const s of [-1, 1]) {
      b.box(0.33, 0.012, 0.055, mats.crystalCyan, -2.35 - i * 1.85, 0.034, 2.23 + s * 0.116, { rotY: -s * 0.78, ink: false });
      b.box(0.055, 0.012, 0.33, mats.engineGlow, -7.7 + s * 0.116, 0.034, -0.6 - i * 2.08, { rotY: s * 0.78, ink: false });
    }
  }
  // A suspended service spine on each side of the skylight grid.
  for (const s of [-1, 1]) {
    b.box(0.68, 0.34, D, mats.screenBody, s * 2, H - 0.28, 0);
    b.box(0.15, 0.08, D, mats.shipTeal, s * 2.22, H - 0.46, 0, { ink: false });
    for (const z of [-6, -2, 2, 6]) {
      b.box(0.1, 0.05, 3.6, mats.lightWarm, s * 1.82, H - 0.45, z, { ink: false });
      b.box(0.82, 0.46, 0.25, mats.hullDark, s * 2, H - 0.28, z + 1.8);
    }
    b.box(0.065, 0.008, 9.6, mats.shipTeal, s * 2.86, 0.021, -2.86, { ink: false });
    for (let i = 0; i < 5; i++) b.box(0.23, 0.01, 0.07, mats.light, s * 2.71, 0.023, 1.2 - i * 2, { ink: false });
  }

  // --- walls (structural exterior shell)
  sb.box(W + 2 * T, H, T, mats.wall, 0, H / 2, hd + T / 2); // back
  sb.box(T, H, D + 2 * T, mats.wall, hw + T / 2, H / 2, 0); // right
  // front wall with window opening x -6.5..6.5, y 1.0..4.0
  const win = { x0: -6.5, x1: 6.5, y0: 1.0, y1: 4.0 };
  const pierW = hw - win.x1 + T;
  sb.box(pierW, H - AIRLOCK.h, T, mats.wall, -(win.x1 + pierW / 2), (H + AIRLOCK.h) / 2, -hd - T / 2);
  sb.box(AIRLOCK.x0 + hw + T, AIRLOCK.h, T, mats.wall, (AIRLOCK.x0 - hw - T) / 2, AIRLOCK.h / 2, -hd - T / 2);
  sb.box(win.x0 - AIRLOCK.x1, AIRLOCK.h, T, mats.wall, (win.x0 + AIRLOCK.x1) / 2, AIRLOCK.h / 2, -hd - T / 2);
  sb.box(pierW, H, T, mats.wall, win.x1 + pierW / 2, H / 2, -hd - T / 2);
  sb.box(win.x1 - win.x0, H - win.y1, T, mats.wall, 0, (H + win.y1) / 2, -hd - T / 2);
  sb.box(win.x1 - win.x0, win.y0, T, mats.wall, 0, win.y0 / 2, -hd - T / 2);
  // left wall with doorway
  const segA = DOOR.z0 + hd + T, segB = hd + T - DOOR.z1;
  sb.box(T, H, segA, mats.wall, -hw - T / 2, H / 2, -hd - T + segA / 2);
  sb.box(T, H, segB, mats.wall, -hw - T / 2, H / 2, DOOR.z1 + segB / 2);
  sb.box(T, H - DOOR.h, DOOR.z1 - DOOR.z0, mats.wall, -hw - T / 2, (H + DOOR.h) / 2, (DOOR.z0 + DOOR.z1) / 2);

  // kick plates and cornices
  const trim = (len, x, z, rotY) => {
    b.box(len, 0.35, 0.08, mats.dark, 0, 0.175, 0.04, { matrix: wallFrame(new THREE.Vector3(x, 0, z), rotY) });
    b.box(len, 0.3, 0.1, mats.panelDark, 0, H - 0.15, 0.05, { matrix: wallFrame(new THREE.Vector3(x, 0, z), rotY) });
  };
  trim(W, 0, hd, Math.PI);
  trim(D, hw, 0, -Math.PI / 2);
  trim(hw - AIRLOCK.x1, (AIRLOCK.x1 + hw) / 2, -hd, 0);
  b.box(AIRLOCK.x1 + hw + T, 0.3, 0.1, mats.panelDark, (AIRLOCK.x1 - hw - T) / 2, H - 0.15, -hd + 0.05);
  trim(DOOR.z0 + hd, -hw, (-hd + DOOR.z0) / 2, Math.PI / 2);
  trim(hd - DOOR.z1, -hw, (DOOR.z1 + hd) / 2, Math.PI / 2);

  // floor-edge guide lights and ceiling conduits
  b.box(W - 0.6, 0.02, 0.07, mats.light, 0, 0.01, hd - 0.14, { ink: false });
  b.box(0.07, 0.02, D - 0.6, mats.light, hw - 0.14, 0.01, 0, { ink: false });
  b.box(0.07, 0.02, DOOR.z0 + hd - 0.5, mats.light, -hw + 0.14, 0.01, (-hd + DOOR.z0) / 2 - 0.1, { ink: false });
  b.box(0.07, 0.02, hd - DOOR.z1 - 0.5, mats.light, -hw + 0.14, 0.01, (DOOR.z1 + hd) / 2 + 0.1, { ink: false });
  for (const x of [-7.6, 7.6]) {
    b.cyl(0.07, 0.07, D - 0.4, 8, mats.pipe, x, H - 0.32, 0, { rotX: Math.PI / 2 });
    for (let z = -6; z <= 6; z += 3) b.box(0.3, 0.14, 0.14, mats.frame, x, H - 0.25, z);
  }

  // --- window frame, glass, ledge, railing
  const fz = -hd + 0.2;
  sb.box(win.x1 - win.x0 + 0.9, 0.32, 0.6, mats.frame, 0, win.y1 + 0.14, fz);
  sb.box(win.x1 - win.x0 + 0.9, 0.32, 0.6, mats.frame, 0, win.y0 - 0.14, fz);
  sb.box(0.32, win.y1 - win.y0 + 0.6, 0.6, mats.frame, win.x0 - 0.14, (win.y0 + win.y1) / 2, fz);
  sb.box(0.32, win.y1 - win.y0 + 0.6, 0.6, mats.frame, win.x1 + 0.14, (win.y0 + win.y1) / 2, fz);
  b.plane(win.x1 - win.x0, win.y1 - win.y0, mats.glass, 0, (win.y0 + win.y1) / 2, -hd, { ink: false });
  // Chamfered window truss. The lintel doubles as a station identifier
  // framed by the lift doors as they open into the observation bay.
  b.box(5.6, 0.78, 0.38, mats.screenBody, 0, 4.4, -7.51);
  placard(b, 'kestrel', 5.32, 0.65, 0, 4.4, -7.31);
  for (const s of [-1, 1]) {
    b.box(3.96, 0.21, 0.32, mats.rust, s * 4.8, 4.17, -7.53);
    b.box(3.65, 0.04, 0.05, mats.engineGlow, s * 4.7, 4.09, -7.36, { ink: false });
    b.box(0.44, 3.45, 0.48, mats.screenBody, s * 6.53, 2.55, -7.45);
    b.box(0.14, 1.88, 0.07, mats.rust, s * 6.42, 2.52, -7.18, { ink: false });
    for (const sy of [-1, 1]) {
      const rotZ = -s * sy * 0.78;
      b.box(1.28, 0.31, 0.53, mats.screenBody, s * 6.02, 2.5 + sy * 1.19, -7.49, { rotZ });
      b.box(0.98, 0.15, 0.08, mats.hullDark, s * 6.02, 2.5 + sy * 1.19, -7.205, { rotZ });
    }
  }
  // ledge
  b.box(win.x1 - win.x0 + 1.2, 0.14, 0.7, mats.ledge, 0, win.y0 + 0.05, -hd + 0.55);
  b.box(win.x1 - win.x0 + 1.2, 0.5, 0.25, mats.screenBody, 0, win.y0 - 0.3, -hd + 0.8);
  for (const x of [-5.4, -2.7, 0, 2.7, 5.4]) {
    b.box(2.54, 0.26, 0.07, mats.shipHullDark, x, 0.72, -7.05);
    b.box(1.24, 0.04, 0.08, mats.crystalCyan, x, 0.55, -7.04, { ink: false });
  }
  // railing
  const rz = -hd + 1.0;
  for (let x = -6; x <= 6; x += 2) b.cyl(0.035, 0.035, 0.55, 8, mats.frame, x, win.y0 + 0.3, rz);
  b.box(12.2, 0.06, 0.06, mats.frame, 0, win.y0 + 0.57, rz);
  b.box(12.2, 0.04, 0.04, mats.frame, 0, win.y0 + 0.3, rz);
  obstacles.push({ x0: -6.5, x1: 7, z0: -hd, z1: -hd + 1.25, y0: -0.5, y1: H });

  // ledge monitors (live outpost telemetry!)
  const monitor = (x, rot, mat) => {
    const m = wallFrame(new THREE.Vector3(x, win.y0 + 0.12, -hd + 0.55), rot);
    b.box(0.12, 0.2, 0.3, mats.frame, 0, 0.1, 0, { matrix: m });
    b.box(0.9, 0.56, 0.1, mats.screenBody, 0, 0.5, 0.05, { matrix: m });
    b.plane(0.8, 0.46, mat, 0, 0.5, 0.104, { matrix: m });
  };
  monitor(3.4, Math.PI - 0.35, sMat('bayWeather', mats.screens[2]));
  monitor(-2.6, Math.PI + 0.25, sMat('bayVehicles', mats.screens[1]));

  // --- wall dressing
  const left = { matrix: wallFrame(new THREE.Vector3(-hw, 0, 0), Math.PI / 2), uMin: -hd + 0.2, uMax: hd - 0.2, vMin: 0.5, vMax: H - 0.45, exclude: [[-DOOR.z1 - 0.6, -DOOR.z0 + 0.6, 0, DOOR.h + 0.5]] };
  const right = { matrix: wallFrame(new THREE.Vector3(hw, 0, 0), -Math.PI / 2), uMin: -hd + 0.2, uMax: hd - 0.2, vMin: 0.5, vMax: H - 0.45, exclude: [[1.6, 4.6, 0, 1.0], [-6.8, -3.2, 0, 1.6]] };
  const back = { matrix: wallFrame(new THREE.Vector3(0, 0, hd), Math.PI), uMin: -hw + 0.2, uMax: hw - 0.2, vMin: 0.5, vMax: H - 0.45, exclude: [[-1.7, 1.7, 0, 3.4], [-6.5, -4.3, 0, 2.6], [3.5, 6.5, 0, 2.6]] };
  const front = { matrix: wallFrame(new THREE.Vector3(0, 0, -hd), 0), uMin: -hw + 0.2, uMax: hw - 0.2, vMin: 0.5, vMax: H - 0.45, exclude: [[win.x0 - 0.6, win.x1 + 0.6, 0.3, win.y1 + 0.6]] };

  // feature screens on the window piers, like a control room
  screen(b, mats, r, front, -7.7, 3.9, 1.1, 0.8, 0, sMat('bayStatus', mats.screens[0]));
  screen(b, mats, r, front, 7.7, 2.9, 1.1, 0.9, 1, sMat('bayWeather', mats.screens[1]));
  screen(b, mats, r, left, 6.0, 2.6, 1.2, 0.9, 2, sMat('bayVehicles', mats.screens[2]));
  screen(b, mats, r, right, -6.0, 2.6, 1.2, 0.9, 0, sMat('bayStatus', mats.screens[0]));
  pipeH(b, mats, r, front, 0, H - 0.75, 12);
  front.exclude.push([-9, -6.4, 0, AIRLOCK.h + 0.5], [-8.4, -7.0, 3.3, 4.5], [7.0, 8.4, 2.3, 3.5]);
  left.exclude.push([5.3, 6.7, 2.0, 3.2]);
  right.exclude.push([-6.7, -5.3, 2.0, 3.2]);

  decorateWall(b, mats, r, left, { density: 0.86, cell: 1.1 });
  decorateWall(b, mats, r, right, { density: 0.86, cell: 1.1 });
  decorateWall(b, mats, r, back, { density: 0.6 });
  decorateWall(b, mats, r, front, { density: 0.7, cell: 1.1 });

  for (const [wall, u, id] of [[left, 3.75, 'listen'], [right, -2.42, 'serath']]) {
    const opts = { matrix: wall.matrix };
    b.box(1.98, 2.6, 0.26, mats.screenBody, u, 2.72, 0.14, opts);
    placard(b, id, 1.84, 2.45, u, 2.72, 0.275, opts);
    b.box(1.54, 0.048, 0.08, mats.lightWarm, u, 4.05, 0.26, opts);
  }

  // console desk by the window on the left, and a bench on the right
  b.box(1.3, 0.9, 2.8, mats.panelDark, hw - 0.75, 0.45, -5.0);
  b.box(1.4, 0.08, 2.9, mats.ledge, hw - 0.75, 0.92, -5.0);
  for (let i = 0; i < 3; i++) b.box(0.12, 0.05, 0.6, mats.frame, hw - 0.6, 0.98, -5.9 + i * 0.9, { ink: false });
  b.plane(0.9, 0.7, sMat('bayStatus', mats.screens[1]), hw - 0.4, 1.45, -5.0, { rotY: -Math.PI / 2 });
  b.box(0.1, 0.8, 1.0, mats.screenBody, hw - 0.33, 1.45, -5.0);
  obstacles.push({ x0: hw - 1.5, x1: hw, z0: -6.6, z1: -3.4, y0: -0.5, y1: H });
  b.box(0.6, 0.45, 2.4, mats.ledge, hw - 0.4, 0.225, 3.1);
  b.box(0.7, 0.06, 2.5, mats.panelDark, hw - 0.4, 0.48, 3.1);
  obstacles.push({ x0: hw - 0.8, x1: hw, z0: 1.8, z1: 4.4, y0: -0.5, y1: H });

  // Sky Run in-station arcade cabinet along the south-east bay wall
  const arcadePos = { x: 5.4, y: 0, z: hd - 0.58 };
  obstacles.push(arcadeCabinet(b, mats, arcadePos.x, 0, arcadePos.z, {
    rotY: Math.PI,
    screenMat: sMat('arcade', mats.screens[0]),
  }));
  if (lightPool) {
    lightPool.register({
      position: [arcadePos.x, 1.9, arcadePos.z - 0.7],
      color: 0x8ef4ff,
      intensity: 3.2,
      distance: 5.5,
      decay: 2,
      priority: 2,
      group: lights,
    });
  } else {
    const arcadeGlow = new THREE.PointLight(0x8ef4ff, 3.2, 5.5, 2);
    arcadeGlow.position.set(arcadePos.x, 1.9, arcadePos.z - 0.7);
    lights.add(arcadeGlow);
  }

  // sealed bulkhead hatch on the back wall
  b.cyl(1.25, 1.25, 0.18, 24, mats.frame, 0, 1.7, hd - 0.09, { rotX: Math.PI / 2 });
  b.cyl(0.95, 0.95, 0.1, 24, mats.door, 0, 1.7, hd - 0.22, { rotX: Math.PI / 2 });
  b.box(1.2, 0.1, 0.1, mats.panelDark, 0, 1.7, hd - 0.3);
  b.box(0.1, 1.2, 0.1, mats.panelDark, 0, 1.7, hd - 0.3);
  b.box(0.3, 0.08, 0.04, mats.redLamp, 0, 3.15, hd - 0.03, { ink: false });

  // --- doorway to the hallway
  const dz = (DOOR.z0 + DOOR.z1) / 2, dw = DOOR.z1 - DOOR.z0;
  b.box(0.6, 0.45, dw + 0.5, mats.frame, -hw + 0.05, DOOR.h - 0.025, dz);
  b.box(0.6, DOOR.h + 0.3, 0.25, mats.frame, -hw + 0.05, (DOOR.h + 0.3) / 2, DOOR.z0);
  b.box(0.6, DOOR.h + 0.3, 0.25, mats.frame, -hw + 0.05, (DOOR.h + 0.3) / 2, DOOR.z1);
  b.box(0.08, 0.08, 0.5, mats.lightWarm, -hw + 0.3, DOOR.h + 0.34, dz, { ink: false });
  b.box(0.42, 0.72, dw + 0.4, mats.screenBody, -hw + 0.18, 3.58, dz);
  placard(b, 'pod', 2.56, 0.61, -hw + 0.396, 3.58, dz, { rotY: Math.PI / 2 });
  for (const z of [DOOR.z0, DOOR.z1]) {
    b.box(0.06, 2.48, 0.18, mats.shipTeal, -hw + 0.365, 1.31, z);
    b.box(0.04, 1.63, 0.04, mats.crystalCyan, -hw + 0.4, 1.54, z, { ink: false });
  }

  const doorGeo = new THREE.BoxGeometry(0.12, DOOR.h, dw - 0.05);
  const door = new THREE.Mesh(doorGeo, mats.door);
  door.add(new THREE.LineSegments(new THREE.EdgesGeometry(doorGeo), new THREE.LineBasicMaterial({ color: 0x241c2e })));
  door.children[0].layers.set(1);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.12, dw - 0.3), mats.stripes);
  stripe.position.set(0.07, -DOOR.h / 2 + 0.35, 0);
  door.add(stripe);
  const sign = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.3, 0.3), mats.screens[2]);
  sign.position.set(0.07, 0.6, 0);
  door.add(sign);
  door.position.set(DOOR.x, DOOR.h / 2, dz);
  scene.add(door);

  // --- airlock: inner door in the front wall, vestibule, outer door, ramp down to the apron
  const ax = (AIRLOCK.x0 + AIRLOCK.x1) / 2, aw = AIRLOCK.x1 - AIRLOCK.x0;
  const doorFrame = (z) => {
    sb.box(aw + 0.6, 0.45, 0.6, mats.frame, ax, AIRLOCK.h - 0.025, z);
    sb.box(0.3, AIRLOCK.h + 0.3, 0.6, mats.frame, AIRLOCK.x0, (AIRLOCK.h + 0.3) / 2, z);
    sb.box(0.3, AIRLOCK.h + 0.3, 0.6, mats.frame, AIRLOCK.x1, (AIRLOCK.h + 0.3) / 2, z);
    b.box(0.5, 0.08, 0.08, mats.redLamp, ax, AIRLOCK.h + 0.34, z - 0.34, { ink: false });
    b.box(0.5, 0.08, 0.08, mats.redLamp, ax, AIRLOCK.h + 0.34, z + 0.34, { ink: false });
  };
  doorFrame(AIRLOCK.zIn);
  doorFrame(AIRLOCK.zOut);
  // Offset from the deep window truss so the last letter is visible from the lift.
  placard(b, 'airlock', 1.67, 0.4, ax - 0.13, 2.775, AIRLOCK.zIn + 0.31);
  placard(b, 'bay', 1.84, 0.42, ax, 2.775, AIRLOCK.zOut - 0.31, { rotY: Math.PI });
  for (const x of [AIRLOCK.x0, AIRLOCK.x1]) {
    b.box(0.23, 2.52, 0.06, mats.rust, x, 1.3, AIRLOCK.zIn + 0.31);
    b.box(0.06, 1.9, 0.04, mats.engineGlow, x, 1.4, AIRLOCK.zIn + 0.35, { ink: false });
  }
  const vd = AIRLOCK.zIn - AIRLOCK.zOut, vz = (AIRLOCK.zIn + AIRLOCK.zOut) / 2 - 0.2; // vestibule ends inside the front wall
  sb.box(aw + 1.8, 0.4, vd + 0.4, mats.dark, ax, -0.2, vz, { ink: false });
  b.box(aw + 0.6, 0.06, vd - 0.6, mats.floor, ax, 0.0, vz);
  const vh = H + 0.2; // airlock tower matches the bay height so both doors can slide up
  sb.box(0.4, vh + 0.2, vd + 0.4, mats.wall, AIRLOCK.x0 - 0.7, vh / 2, vz);
  sb.box(0.4, vh + 0.2, vd + 0.4, mats.wall, AIRLOCK.x1 + 0.7, vh / 2, vz);
  sb.box(aw + 1.8, 0.4, vd + 0.4, mats.wall, ax, vh + 0.2, vz);
  sb.box(aw + 1.8, vh - AIRLOCK.h, T, mats.wall, ax, (vh + AIRLOCK.h) / 2, AIRLOCK.zOut);
  sb.box(0.9, AIRLOCK.h, T, mats.wall, AIRLOCK.x0 - 0.45, AIRLOCK.h / 2, AIRLOCK.zOut);
  sb.box(0.9, AIRLOCK.h, T, mats.wall, AIRLOCK.x1 + 0.45, AIRLOCK.h / 2, AIRLOCK.zOut);
  b.box(1.2, 0.14, 0.6, mats.panelDark, ax, vh - 0.07, vz);
  b.box(1.0, 0.05, 0.3, mats.light, ax, vh - 0.16, vz, { ink: false });
  b.box(aw + 1.0, 0.25, 0.1, mats.panelDark, ax, vh - 0.15, AIRLOCK.zOut + 0.25);
  b.box(aw + 1.0, 0.25, 0.1, mats.panelDark, ax, vh - 0.15, AIRLOCK.zIn - 0.25);
  b.box(0.04, 0.5, 0.5, mats.stripes, AIRLOCK.x1 + 0.48, 1.5, vz, { ink: false });
  b.plane(0.7, 0.5, mats.screens[0], AIRLOCK.x0 - 0.49, 1.9, vz, { rotY: Math.PI / 2 });
  b.box(0.1, 0.6, 0.8, mats.screenBody, AIRLOCK.x0 - 0.55, 1.9, vz);
  const rampLen = AIRLOCK.zOut - AIRLOCK.rampEnd, drop = 2.25;
  const rampAng = Math.atan2(drop, rampLen);
  const rampGeo = new THREE.BoxGeometry(aw + 0.8, 0.2, Math.hypot(rampLen, drop));
  rampGeo.rotateX(-rampAng); rampGeo.translate(ax, -drop / 2 - 0.1, (AIRLOCK.zOut + AIRLOCK.rampEnd) / 2);
  sb.add(rampGeo, mats.base);
  for (const x of [AIRLOCK.x0 - 0.45, AIRLOCK.x1 + 0.45]) {
    const rail = new THREE.BoxGeometry(0.08, 1.0, Math.hypot(rampLen, drop));
    rail.rotateX(-rampAng); rail.translate(x, -drop / 2 + 0.35, (AIRLOCK.zOut + AIRLOCK.rampEnd) / 2);
    sb.add(rail, mats.frame);
  }
  for (let i = 1; i < 8; i++) {
    const z = AIRLOCK.zOut - i * (rampLen / 8);
    b.box(aw + 0.6, 0.03, 0.12, mats.frame, ax, -drop * (i / 8) + 0.01, z, { ink: false });
  }
  const makeDoor = (z) => {
    const geo = new THREE.BoxGeometry(aw - 0.05, AIRLOCK.h, 0.12);
    const mesh = new THREE.Mesh(geo, mats.door);
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x241c2e })));
    mesh.children[0].layers.set(1);
    const st = new THREE.Mesh(new THREE.BoxGeometry(aw - 0.3, 0.12, 0.02), mats.stripes);
    st.position.set(0, -AIRLOCK.h / 2 + 0.35, 0.07);
    mesh.add(st);
    mesh.position.set(ax, AIRLOCK.h / 2, z);
    scene.add(mesh);
    return { mesh, baseY: AIRLOCK.h / 2, center: new THREE.Vector3(ax, 0, z), slide: 2.6, exterior: true };
  };
  const doors = [makeDoor(AIRLOCK.zIn), makeDoor(AIRLOCK.zOut)];
  const rampY = (x, z) => -drop * Math.min(1, Math.max(0, (AIRLOCK.zOut - z) / rampLen));
  const rail = (x, z) => ({ y0: -4, y1: rampY(x, z) + 0.85 });
  const tower = vh + 0.4;
  const outdoor = {
    allowed: [
      { x0: AIRLOCK.x0 + 0.2, x1: AIRLOCK.x1 - 0.2, z0: AIRLOCK.zOut, z1: -hd + 0.6, y: 0, zone: 'airlock', surface: 'deck' },
      { x0: AIRLOCK.x0 - 0.3, x1: AIRLOCK.x1 + 0.3, z0: AIRLOCK.rampEnd, z1: AIRLOCK.zOut, y: rampY, zone: 'outdoors', surface: 'grate' },
      { x0: AIRLOCK.x0 - 0.4, x1: AIRLOCK.x1 + 0.4, z0: AIRLOCK.rampEnd - 6.2, z1: AIRLOCK.rampEnd, y: -drop - 0.01, zone: 'outdoors', surface: 'dust' },
    ],
    obstacles: [
      { x0: AIRLOCK.x0 - 1, x1: AIRLOCK.x1 + 1, z0: AIRLOCK.zOut - 0.4, z1: -hd, y0: vh, y1: tower },
      ...[AIRLOCK.zIn, AIRLOCK.zOut].map((z) => ({
        x0: AIRLOCK.x0, x1: AIRLOCK.x1, z0: z - 0.4, z1: z + 0.2, y0: AIRLOCK.h, y1: tower,
      })),
      { x0: AIRLOCK.x0 - 1, x1: AIRLOCK.x0, z0: AIRLOCK.zOut - 0.4, z1: -hd, y0: -4, y1: tower },
      { x0: AIRLOCK.x1, x1: AIRLOCK.x1 + 1, z0: AIRLOCK.zOut - 0.4, z1: -hd, y0: -4, y1: tower },
      { x0: AIRLOCK.x0 - 0.7, x1: AIRLOCK.x0 - 0.4, z0: AIRLOCK.rampEnd, z1: AIRLOCK.zOut, y0: -4, y1: 0.85, span: rail },
      { x0: AIRLOCK.x1 + 0.4, x1: AIRLOCK.x1 + 0.7, z0: AIRLOCK.rampEnd, z1: AIRLOCK.zOut, y0: -4, y1: 0.85, span: rail },
    ].map((o) => ({ ...o, zone: 'outdoors', surface: 'hull' })),
  };

  // --- lights
  const bayLights = [];
  for (const x of [-4.5, 4.5]) for (const z of [-4, 4]) {
    if (lightPool) {
      bayLights.push(lightPool.register({
        position: [x, H - 0.4, z],
        color: 0xe3f1ff,
        intensity: 20,
        distance: 18,
        decay: 2,
        priority: 4,
        group: lights,
      }));
    } else {
      const l = new THREE.PointLight(0xe3f1ff, 20, 18, 2);
      l.position.set(x, H - 0.4, z);
      lights.add(l);
      bayLights.push(l);
    }
  }

  doors.unshift({ mesh: door, baseY: DOOR.h / 2, center: new THREE.Vector3(DOOR.x, 0, dz), slide: 2.6, exterior: false });
  return { doors, obstacles, outdoor, bayLights, arcadePos };
}
