import * as THREE from 'three';
import { wallFrame, pipeH } from './greebles.js';
import { ROOM, DOOR } from './room.js';
import { placard } from './kestrel.js';

export const HALL = { x0: -25.6, x1: -ROOM.W / 2, z0: DOOR.z0, z1: DOOR.z1, h: 3.0 };

export function buildHallway(scene, { builder: b, shellBuilder = b, mats, rng: r, lights = scene, lightPool = null }) {
  const { x0, x1, z0, z1, h } = HALL;
  const zc = (z0 + z1) / 2, w = z1 - z0, len = x1 - x0, xc = (x0 + x1) / 2;
  const T = 0.4;
  const sb = shellBuilder;

  // shell
  const sl = len - 0.3, sc = xc - 0.05; // spans x0 + 0.1 .. x1 - 0.2
  sb.box(sl, 0.1, w + 2 * T, mats.dark, sc, -0.2, zc, { ink: false });
  sb.box(sl, 0.2, w + 2 * T, mats.dark, sc, h + 0.25, zc, { ink: false });
  // A glass skybridge. The four south-facing bays carry the field guide.
  // On the north side you can spot the same creatures out on the plain.
  const plates = ['strider', 'skyray', 'glimmer', 'leviathan'];
  for (const s of [-1, 1]) {
    const z = zc + s * w / 2, center = z + s * T / 2;
    sb.box(sl, 1.12, T, mats.shipHullDark, sc, 0.31, center);
    sb.box(sl, 0.88, T, mats.shipHullDark, sc, h - 0.19, center);
    const post = (lo, hi) => sb.box(hi - lo, 1.5, T, mats.wall, (hi + lo) / 2, 1.62, center);
    post(sc - sl / 2, -23);
    post(-11, sc + sl / 2);
    if (s > 0) post(-21, -13);
    for (let i = 0; i < 6; i++) {
      const x = -12 - 2 * i;
      if (s > 0 && i > 0 && i < 5) {
        // Read in order on the walk to the table.
        b.box(1.71, 1.12, 0.09, mats.screenBody, x, 1.6, z - 0.05);
        placard(b, plates[i - 1], 1.6, 1, x, 1.6, z - 0.1, { rotY: Math.PI });
        b.box(1.15, 0.045, 0.12, mats.lightWarm, x, 2.22, z - 0.08, { ink: false });
      } else {
        b.plane(2, 1.52, mats.glass, x, 1.62, center, { rotY: s > 0 ? Math.PI : 0 });
        b.plane(2, 1.52, mats.glass, x, 1.62, center, { rotY: s > 0 ? 0 : Math.PI });
        for (const side of [-1, 1]) for (const end of [-1, 1]) {
          sb.box(0.45, 0.11, 0.46, mats.frame, x + 0.81 * side, 1.62 + end * 0.59, center, { rotZ: -side * end * 0.78 });
        }
      }
      if (i > 0) sb.box(0.17, 1.51, T + 0.06, mats.frame, x + 1, 1.62, center);
    }
    for (const y of [0.89, 2.35]) {
      sb.box(12, 0.13, T + 0.1, mats.screenBody, -17, y, center);
      b.box(12, 0.075, 0.19, mats.ledge, -17, y, z - s * 0.1);
    }
    // Recessed blue enamel skirting and a tubular grab rail.
    b.box(sl, 0.42, 0.085, mats.shipTeal, sc, 0.54, z - s * 0.05);
    b.cyl(0.043, 0.043, sl, 8, mats.hullDark, sc, 0.83, z - s * 0.19, { rotZ: Math.PI / 2 });
    for (const x of [-10, -24]) {
      b.box(1.32, 1.28, 0.12, mats.shipHullDark, x, 1.61, z - s * 0.065);
      b.box(1.18, 1.14, 0.08, mats.screenBody, x, 1.61, z - s * 0.124);
      placard(b, s < 0 ? 'pod' : 'bay', 1.05, 0.26, x, 1.78, z - s * 0.17, { rotY: s > 0 ? Math.PI : 0 });
      for (let i = 0; i < 6; i++) {
        b.box(0.4, 0.075, 0.035, s > 0 ? mats.rust : mats.shipTeal, x - i * 0.131 + 0.33, 1.37, z - s * 0.17, { rotZ: 1.1, ink: false });
      }
    }
  }

  // deck plates and ceiling plates
  for (let x = x1 - 1; x > x0; x -= 2) {
    b.box(1.96, 0.12, w - 0.1, mats.shipHullDark, x, -0.06, zc);
    b.box(1.92, 0.12, w - 0.1, mats.dark, x, h + 0.06, zc);
    b.box(1.96, 0.02, 0.2, mats.shipTeal, x, 0.01, zc, { ink: false });
    for (const s of [-1, 1]) {
      b.box(0.33, 0.012, 0.056, mats.crystalCyan, x, 0.026, zc + s * 0.116, { rotY: -s * 0.78, ink: false });
    }
  }
  // ribs
  for (let x = x1 - 2; x > x0 + 0.6; x -= 2) {
    const heavy = (x + 11) % 4 === 0;
    const cap = heavy ? mats.hullDark : mats.shipHullDark;
    b.box(0.26, 0.22, w, mats.screenBody, x, h - 0.11, zc);
    b.box(1.34, 0.12, 0.46, mats.frame, x + 1, h - 0.06, zc);
    b.box(1.08, 0.05, 0.21, mats.light, x + 1, h - 0.13, zc, { ink: false });
    for (const s of [-1, 1]) {
      b.box(0.26, h, 0.22, mats.screenBody, x, h / 2, zc + s * 1.09);
      b.box(0.25, 0.19, 0.88, cap, x, h - 0.41, zc + s * 0.77, { rotX: s * 0.78 });
      b.box(0.18, 0.04, 0.57, heavy ? mats.shipTeal : mats.lightWarm, x, h - 0.496, zc + s * 0.69, { rotX: s * 0.78, ink: false });
      b.box(0.28, 1.45, 0.072, cap, x, 1.53, zc + s * 0.968);
      b.box(0.17, 0.44, 0.04, mats.dark, x, 1.84, zc + s * 0.925, { ink: false });
      b.box(0.07, 0.27, 0.04, heavy ? mats.engineGlow : mats.crystalCyan, x, 1.84, zc + s * 0.918, { ink: false });
      b.box(0.23, 0.14, 0.58, cap, x, 0.18, zc + s * 0.91, { rotX: -s * 0.78 });
      b.box(0.28, 0.61, 0.24, mats.shipHullDark, x, 0.31, zc + s * 1.07);
      b.box(0.31, 0.08, 0.26, s < 0 ? mats.crystalCyan : mats.engineGlow, x, 0.64, zc + s * 1.06, { ink: false });
    }
  }
  // floor guide strips
  b.box(sl - 0.4, 0.02, 0.07, mats.light, sc, 0.01, z0 + 0.12, { ink: false });
  b.box(sl - 0.4, 0.02, 0.07, mats.light, sc, 0.01, z1 - 0.12, { ink: false });
  // kick plates
  b.box(sl, 0.3, 0.08, mats.dark, sc, 0.15, z0 + 0.04);
  b.box(sl, 0.3, 0.08, mats.dark, sc, 0.15, z1 - 0.04);

  for (const [z, rot] of [[z0, 0], [z1, Math.PI]]) {
    const matrix = wallFrame(new THREE.Vector3(xc, 0, z), rot);
    pipeH(b, mats, r, { matrix }, 0, h - 0.4, len - 1.2);
  }

  // archway into the observation pod
  const end = wallFrame(new THREE.Vector3(x0, 0, zc), Math.PI / 2);
  b.box(w + 0.6, 0.35, 0.5, mats.frame, 0, h - 0.12, 0.25, { matrix: end });
  b.box(0.3, h, 0.5, mats.frame, -w / 2 - 0.05, h / 2, 0.25, { matrix: end });
  b.box(0.3, h, 0.5, mats.frame, w / 2 + 0.05, h / 2, 0.25, { matrix: end });
  b.box(0.5, 0.06, 0.06, mats.lightWarm, 0, h - 0.32, 0.52, { matrix: end, ink: false });
  placard(b, 'pod', 1.38, 0.32, 0, h - 0.12, 0.51, { matrix: end });
  placard(b, 'bay', 1.66, 0.4, x1 - 0.26, DOOR.h - 0.025, zc, { rotY: -Math.PI / 2 });
  b.box(1.0, 0.14, w - 0.1, mats.frame, x0 + 0.1, -0.05, zc); // threshold lip
  b.box(0.9, 0.02, 0.5, mats.stripes, x0 + 0.1, 0.03, zc, { ink: false });

  // lights
  for (const x of [x1 - 3.5, x1 - 9.5, x0 + 2]) {
    const color = x === x0 + 2 ? 0x99f5ff : 0xffdfbc;
    if (lightPool) {
      lightPool.register({
        position: [x, h - 0.5, zc],
        color,
        intensity: 9,
        distance: 10,
        decay: 2,
        priority: 2,
        group: lights,
      });
    } else {
      const l = new THREE.PointLight(color, 9, 10, 2);
      l.position.set(x, h - 0.5, zc);
      lights.add(l);
    }
  }
}
