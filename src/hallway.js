import * as THREE from 'three';
import { wallFrame, decorateWall, pipeH } from './greebles.js';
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
  sb.box(sl, h + 0.5, T, mats.wall, sc, h / 2, z0 - T / 2);
  sb.box(sl, h + 0.5, T, mats.wall, sc, h / 2, z1 + T / 2);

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
    b.box(0.26, h, 0.22, mats.frame, x, h / 2, z0 + 0.11);
    b.box(0.26, h, 0.22, mats.frame, x, h / 2, z1 - 0.11);
    b.box(0.26, 0.22, w, mats.frame, x, h - 0.11, zc);
    b.box(0.9, 0.05, 0.28, mats.light, x + 1, h - 0.03, zc, { ink: false });
    for (const s of [-1, 1]) {
      b.box(0.28, 0.16, 0.68, mats.screenBody, x, h - 0.32, zc + s * 0.88, { rotX: s * 0.78 });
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

  // wall dressing. Side A faces +z (at z0), side B faces -z (at z1).
  const sideA = { matrix: wallFrame(new THREE.Vector3(0, 0, z0), 0), uMin: x0 + 0.4, uMax: x1 - 0.3, vMin: 0.5, vMax: h - 0.4, exclude: [] };
  const sideB = { matrix: wallFrame(new THREE.Vector3(0, 0, z1), Math.PI), uMin: -x1 + 0.3, uMax: -x0 - 0.4, vMin: 0.5, vMax: h - 0.4, exclude: [] };
  pipeH(b, mats, r, sideA, xc, h - 0.65, len - 1.2);
  pipeH(b, mats, r, sideB, -xc, h - 0.65, len - 1.2);
  sideA.exclude.push([x0, x1, h - 0.85, h - 0.45]);
  sideB.exclude.push([-x1, -x0, h - 0.85, h - 0.45]);
  // keep wall dressing off the structural ribs (they stand 0.22 m proud of the walls)
  for (let x = x1 - 2; x > x0 + 0.6; x -= 2) {
    sideA.exclude.push([x - 0.2, x + 0.2, 0, h]);
    sideB.exclude.push([-x - 0.2, -x + 0.2, 0, h]);
  }
  decorateWall(b, mats, r, sideA, { density: 0.55, cell: 1.1 });
  decorateWall(b, mats, r, sideB, { density: 0.55, cell: 1.1 });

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
