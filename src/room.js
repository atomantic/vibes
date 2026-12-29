import * as THREE from 'three';
import { wallFrame, screen, pipeH } from './greebles.js';
import { Builder } from './builder.js';
import { LIFT, SHAFT_R } from './worldData.js';
import { arcadeCabinet } from './props.js';
import { placard, banquette, cuttings } from './kestrel.js';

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

// The painted panels travel with the pressure seal. Both faces share a
// draw even when seen through multiple open doors along the same axis.
function pressureDoor(width, height, material, print, yaw) {
  const door = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.12), material);
  const faces = new Builder();
  for (const s of [-1, 1]) {
    placard(faces, print, width - 0.035, height - 0.035, 0, 0, s * 0.064, { rotY: s > 0 ? 0 : Math.PI });
  }
  faces.finish(door);
  door.rotation.y = yaw;
  return door;
}

// Tie the equipment to the shell. Each spar descends from a ceiling
// girder, with the wall infill set back behind a waist-high service duct.
function wallSpars(b, mats, matrix, positions) {
  for (const u of positions) {
    const opts = { matrix };
    b.box(0.39, 4.92, 0.32, mats.screenBody, u, 2.46, 0.16, opts);
    b.box(0.22, 2.67, 0.13, mats.hullDark, u, 2.08, 0.314, opts);
    b.box(0.43, 0.84, 0.44, mats.shipHullDark, u, 0.42, 0.22, opts);
    b.box(0.29, 0.09, 0.04, mats.shipTeal, u, 0.64, 0.44, opts);
    b.box(0.39, 2.1, 0.43, mats.frame, u, 4.38, 1, { matrix, rotX: 0.85 });
    b.box(0.51, 0.36, 0.68, mats.shipHullDark, u, 5.01, 1.7, opts);
    b.box(0.19, 1.21, 0.06, mats.rust, u, 4.09, 1.03, { matrix, rotX: 0.85 });
    b.box(0.25, 0.19, 0.42, mats.engineGlow, u, 3.51, 0.24, { matrix, ink: false });
    for (let j = 0; j < 4; j++) b.box(0.18, 0.04, 0.02, mats.dark, u, 2.93 + j * 0.09, 0.38, { matrix, ink: false });
  }
}

// Vane's field samples and the pilot's unfinished chart. Keep the top
// of the desk free immediately in front of the working display.
function fieldDesk(b, mats, matrix) {
  const opts = { matrix };
  b.box(2.8, 0.25, 1.32, mats.screenBody, -5, 0.125, 0.71, opts);
  b.box(2.74, 0.66, 1.18, mats.frame, -5, 0.56, 0.64, opts);
  b.box(2.96, 0.11, 1.39, mats.hullDark, -5, 0.94, 0.73, opts);
  b.box(2.93, 0.09, 0.08, mats.shipTeal, -5, 0.83, 1.3, opts);
  for (const dx of [-0.92, 0, 0.92]) {
    b.box(0.86, 0.48, 0.04, mats.shipHullDark, -5 + dx, 0.53, 1.25, opts);
    b.box(0.32, 0.06, 0.08, mats.ledge, -5 + dx, 0.66, 1.3, opts);
  }
  b.box(0.1, 0.78, 0.21, mats.dark, -5, 1.38, 0.25, opts);
  b.box(1.04, 0.74, 0.18, mats.screenBody, -5, 1.51, 0.38, opts);
  b.box(0.7, 0.04, 0.23, mats.dark, -5, 1.02, 0.84, opts);
  for (let i = 0; i < 10; i++) b.box(0.045, 0.015, 0.14, i === 0 ? mats.engineGlow : mats.wall2, -5.28 + i * 0.062, 1.046, 0.84, { matrix, ink: false });
  // Sample cores rest in a padded shipping cradle.
  b.box(0.64, 0.11, 0.53, mats.dark, -4.07, 1.05, 0.69, opts);
  for (let i = 0; i < 3; i++) {
    const u = -4.27 + 0.2 * i;
    b.cyl(0.095, 0.095, 0.08, 8, mats.hullDark, u, 1.14, 0.69, opts);
    b.cyl(0.058, 0.068, 0.36, 6, [mats.shipTeal, mats.rust, mats.panelDark][i], u, 1.34, 0.69, opts);
    b.cyl(0.08, 0.08, 0.06, 8, mats.screenBody, u, 1.52, 0.69, opts);
    b.cyl(0.065, 0.065, 0.05, 8, mats.lightWarm, u, 1.42, 0.69, { matrix, ink: false });
  }
  for (let i = 0; i < 3; i++) {
    b.box(0.55, 0.025, 0.38, i === 2 ? mats.hull : mats.hullDark, -5.85, 1.01 + 0.025 * i, 0.87, { matrix, rotY: i * 0.09 });
  }
  const chart = matrix.clone().multiply(new THREE.Matrix4().makeTranslation(-5.85, 1.081, 0.87)).multiply(new THREE.Matrix4().makeRotationY(0.18));
  placard(b, 'skyray', 0.51, 0.32, 0, 0, 0, { matrix: chart, rotX: -Math.PI / 2 });
  b.cyl(0.09, 0.09, 0.21, 12, mats.shipTeal, -6.23, 1.103, 1.12, opts);
  b.cyl(0.076, 0.076, 0.012, 12, mats.screenBody, -6.23, 1.208, 1.12, opts);
  b.add(new THREE.TorusGeometry(0.064, 0.017, 5, 10).translate(-6.14, 1.11, 1.12).applyMatrix4(matrix), mats.shipTeal, { ink: false });
}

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
      b.box(1.92, 0.12, 1.92, Math.abs(x) === 2 ? mats.dark : mats.frame, x, H + 0.06, z);
      if (Math.abs(x - LIFT.x) < 3 && Math.abs(z - LIFT.z) < 3) continue; // the lift comes up here
      const deck = Math.abs(x) < 3 ? mats.shipHullDark : Math.abs(x) === 4 ? mats.wall2 : mats.frame;
      // Paint contact shade into the edges of the deck. The plain white
      // vertex-colour toon material also batches the nursery cuttings.
      const panel = b.box(1.96, 0.12, 1.96, mats.ground, x, -0.06, z);
      const p = panel.attributes.position;
      const colors = new THREE.BufferAttribute(new Float32Array(p.count * 3), 3);
      for (let k = 0; k < p.count; k++) {
        const edge = Math.min(hw - Math.abs(p.getX(k)), hd - Math.abs(p.getZ(k)));
        const tint = deck.color.clone().multiplyScalar(0.45 + 0.55 * Math.min(1, edge * 0.45));
        colors.setXYZ(k, tint.r, tint.g, tint.b);
      }
      panel.setAttribute('color', colors);
      if (Math.abs(x) === 2 || Math.abs(x) === 6) {
        const u = x + Math.sign(x) * 0.56;
        b.box(0.13, 0.012, 1.75, mats.screenBody, u, 0.005, z, { ink: false });
        for (const s of [-1, 1]) b.box(0.13, 0.016, 0.05, mats.ledge, u, 0.008, z + s * 0.66, { ink: false });
      }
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
  const monitor = (x, mat) => {
    // Face the bay, not the glass. The backs of the displays clip onto
    // the upper rail, entirely inside the existing collision envelope.
    const m = wallFrame(new THREE.Vector3(x, win.y0 + 0.12, rz), 0);
    b.box(0.36, 0.5, 0.15, mats.frame, 0, 0.33, 0, { matrix: m });
    b.box(1.21, 0.74, 0.13, mats.screenBody, 0, 0.49, 0.12, { matrix: m });
    b.plane(1.08, 0.61, mat, 0, 0.49, 0.19, { matrix: m });
    b.box(0.51, 0.023, 0.017, mats.shipTeal, 0, 0.148, 0.19, { matrix: m, ink: false });
  };
  monitor(3.4, sMat('bayWeather', mats.screens[2]));
  monitor(-2.6, sMat('bayVehicles', mats.screens[1]));
  for (const s of [-1, 1]) cuttings(b, mats, s * 5.18, 1.12, -7.47, 53 + s);

  // Side bays are fitted out by function, with a dark continuous belt
  // under the instruments. Leave a sight line down to both marked exits.
  const wallAt = (x, z, yaw) => ({ matrix: wallFrame(new THREE.Vector3(x, 0, z), yaw) });
  const left = wallAt(-hw, 0, Math.PI / 2), right = wallAt(hw, 0, -Math.PI / 2);
  const back = wallAt(0, hd, Math.PI), front = wallAt(0, -hd, 0);
  wallSpars(b, mats, left.matrix, [-7.3, -4, -0.4, 2, 5]);
  wallSpars(b, mats, right.matrix, [-7.3, -3.59, 0, 4.52, 7.4]);
  wallSpars(b, mats, back.matrix, [-7.3, -3, 3, 7.3]);
  for (const [matrix, u, span] of [[left.matrix, -5.85, 4.1], [left.matrix, 3.92, 7.9], [right.matrix, 0, 15.8], [back.matrix, 0, 16.7]]) {
    b.box(span, 0.86, 0.12, mats.shipHullDark, u, 0.78, 0.064, { matrix });
    b.box(span, 0.12, 0.17, mats.ledge, u, 1.23, 0.09, { matrix });
    b.box(span, 0.12, 0.14, mats.rust, u, 1.48, 0.075, { matrix, ink: false });
    b.box(span, 0.31, 0.21, mats.shipHullDark, u, 4.4, 0.108, { matrix });
    b.box(span, 0.042, 0.06, mats.lightWarm, u, 4.24, 0.137, { matrix, ink: false });
  }
  screen(b, mats, r, front, -7.7, 3.9, 1.1, 0.8, 0, sMat('bayStatus', mats.screens[0]));
  screen(b, mats, r, front, 7.7, 2.9, 1.1, 0.9, 1, sMat('bayWeather', mats.screens[1]));
  screen(b, mats, r, left, 6.3, 2.54, 1.65, 1.04, 2, sMat('bayVehicles', mats.screens[2]));
  screen(b, mats, r, right, -5.04, 2.89, 2.09, 1.26, 0, sMat('bayWeather', mats.screens[0]));
  pipeH(b, mats, r, front, 0, H - 0.75, 12);

  for (const [matrix, u, id] of [[left.matrix, 3.5, 'listen'], [right.matrix, -1.81, 'serath']]) {
    const opts = { matrix };
    b.box(2.05, 2.52, 0.26, mats.screenBody, u, 2.7, 0.14, opts);
    placard(b, id, 1.83, 2.42, u, 2.7, 0.275, opts);
    b.box(1.54, 0.048, 0.13, mats.lightWarm, u, 4.05, 0.26, opts);
  }
  // Pressure lockers beside the lift and a sealed bank by the arcade.
  for (const [matrix, u] of [[left.matrix, -5.78], [right.matrix, 5.95]]) {
    for (let i = -1; i <= 1; i++) {
      const x = u + i * 0.75;
      b.box(0.73, 2.74, 0.26, mats.frame, x, 1.76, 0.14, { matrix });
      b.box(0.66, 2.58, 0.08, mats.hullDark, x, 1.76, 0.3, { matrix });
      b.box(0.64, 0.24, 0.035, i ? mats.shipTeal : mats.rust, x, 2.38, 0.34, { matrix });
      b.box(0.08, 0.42, 0.06, mats.dark, x + 0.18, 1.46, 0.36, { matrix });
      for (let v = 0; v < 3; v++) b.box(0.39, 0.044, 0.016, mats.shipHullDark, x, 2.64 + v * 0.093, 0.346, { matrix, ink: false });
    }
    b.box(2.26, 0.39, 0.35, mats.screenBody, u, 0.195, 0.18, { matrix });
  }
  const bench = wallFrame(new THREE.Vector3(hw - 0.12, 0, 3.1), -Math.PI / 2);
  banquette(b, mats, bench);
  placard(b, 'voices', 2.38, 2.12, 2.15, 2.81, 0.08, right);
  fieldDesk(b, mats, right.matrix);
  b.plane(0.95, 0.64, sMat('bayStatus', mats.screens[1]), -5, 1.51, 0.475, right);
  obstacles.push({ x0: hw - 1.5, x1: hw, z0: -6.6, z1: -3.4, y0: -0.5, y1: H });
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

  // Sealed service iris at the rear, flanked by the arcade and relics.
  for (const [radius, depth, material] of [
    [1.46, 0.18, mats.dark], [1.3, 0.24, mats.hullDark], [1.14, 0.28, mats.screenBody],
    [1.02, 0.3, mats.shipHullDark], [0.53, 0.35, mats.rust], [0.3, 0.39, mats.frame],
  ]) b.cyl(radius, radius, depth, 24, material, 0, 1.86, hd - depth / 2, { rotX: Math.PI / 2 });
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    b.box(0.69, 0.044, 0.02, mats.screenBody, Math.cos(a) * 0.71, 1.86 + Math.sin(a) * 0.71, hd - 0.31, { rotZ: a + 0.48, ink: false });
    b.box(0.1, 0.17, 0.05, mats.frame, Math.cos(a) * 1.22, 1.86 + Math.sin(a) * 1.22, hd - 0.25, { rotZ: a });
  }
  b.box(0.3, 0.08, 0.04, mats.redLamp, 0, 1.86, hd - 0.4, { ink: false });
  placard(b, 'vault', 2.72, 0.66, 0, 3.78, hd - 0.034, { rotY: Math.PI });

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

  const door = pressureDoor(dw - 0.05, DOOR.h, mats.door, 'bulkhead', Math.PI / 2);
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
    const mesh = pressureDoor(aw - 0.05, AIRLOCK.h, mats.door, 'seal', 0);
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
