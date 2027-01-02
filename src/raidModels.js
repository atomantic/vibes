// Salvage machines. Each cast shell is a stack of bevelled sections in the
// local xz plane. Bake the paint into vertex colours so a whole pack shares
// one instanced draw per chassis and one per moving undercarriage.
import * as THREE from 'three';
import { mergeGeometries } from './builder.js';

const INK = 0x221a35, RUBBER = 0x3b3150, STEEL = 0x776380, BONE = 0xffedca;
const VERMILION = 0xfa5738, OCHRE = 0xf8a442, RUST = 0x9a3645;
const PLUM = 0x62369f, IRIS = 0xab86f7, ICE = 0x77eae7;
const UP = new THREE.Vector3(0, 1, 0);
const SIDES = [-1, 1];

class Casting {
  parts = [];

  paint(shape, color) {
    const g = shape.index ? shape.toNonIndexed() : shape;
    g.deleteAttribute('uv');
    const n = g.attributes.position.count, rgb = new Float32Array(n * 3);
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) c.toArray(rgb, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    this.parts.push(g);
  }

  // Sections from bottom to top: height, centre x/z, half-width, half-depth.
  shell(color, ...rows) {
    const verts = [];
    const sections = rows.map(([y, x, z, w, d]) => [
      [x - w * 0.61, y, z + d], [x + w * 0.61, y, z + d],
      [x + w, y, z + d * 0.39], [x + w, y, z - d * 0.53],
      [x + w * 0.58, y, z - d], [x - w * 0.58, y, z - d],
      [x - w, y, z - d * 0.53], [x - w, y, z + d * 0.39],
    ]);
    const top = sections.at(-1), base = sections[0];
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      for (let k = 1; k < sections.length; k++) {
        const a = sections[k - 1], b = sections[k];
        verts.push(...a[i], ...a[j], ...b[j], ...a[i], ...b[j], ...b[i]);
      }
      if (i > 0 && j) verts.push(...top[0], ...top[i], ...top[j], ...base[0], ...base[j], ...base[i]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.computeVertexNormals();
    this.paint(g, color);
  }

  strut(color, a, b, r, end = r, sides = 10) {
    const start = new THREE.Vector3(...a), axis = new THREE.Vector3(...b).sub(start);
    const shape = new THREE.CylinderGeometry(end, r, axis.length(), sides);
    const mid = start.addScaledVector(axis, 0.5);
    shape.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, axis.normalize()));
    this.paint(shape.translate(mid.x, mid.y, mid.z), color);
  }

  // Coaxial rings share a centreline but keep a cut of bare metal between
  // the enamel bands. The end of the barrel always faces local +z.
  barrel(x, y, z, ...rings) {
    for (const [color, length, r, end] of rings) {
      this.strut(color, [x, y, z], [x, y, z + length], r, end, 12);
      z += length;
    }
  }

  finish() {
    return mergeGeometries(this.parts);
  }
}

// The prowling skirmisher: high swept ears, a split jaw, and a radio tail.
function jackal() {
  const h = new Casting();
  h.shell(RUBBER, [0.44, 0, -0.1, 0.25, 0.53], [0.71, 0, 0, 0.43, 0.77], [0.95, 0, 0, 0.32, 0.67]);
  h.shell(VERMILION, [0.74, 0, -0.14, 0.44, 0.66], [1.02, 0, 0, 0.36, 0.68], [1.1, 0, 0.12, 0.24, 0.42]);
  h.shell(BONE, [0.9, 0, -0.38, 0.41, 0.067], [1.08, 0, -0.19, 0.3, 0.056]);
  h.strut(INK, [0, 0.76, -0.58], [0, 1.03, -1.15], 0.09, 0.045);
  h.strut(OCHRE, [0, 1.02, -1.13], [0, 1.37, -1.48], 0.079, 0.036, 6);
  h.shell(INK, [0.56, 0, 0.7, 0.18, 0.29], [0.675, 0, 0.81, 0.29, 0.32], [0.75, 0, 0.7, 0.28, 0.22], [1.06, 0, 0.57, 0.33, 0.18]);
  h.shell(BONE, [0.54, 0, 0.82, 0.15, 0.23], [0.63, 0, 0.99, 0.2, 0.27]);
  h.barrel(0, 0.95, 0.65, [INK, 0.18, 0.32, 0.35], [OCHRE, 0.08, 0.35, 0.3], [INK, 0.07, 0.3, 0.27]);
  for (const s of SIDES) {
    h.shell(VERMILION, [0.71, s * 0.26, 0.84, 0.08, 0.38], [1.03, s * 0.35, 0.63, 0.13, 0.26], [1.21, s * 0.25, 0.51, 0.1, 0.16]);
    h.shell(RUST, [1.02, s * 0.28, 0.52, 0.16, 0.2], [1.34, s * 0.39, 0.39, 0.13, 0.13], [1.72, s * 0.59, 0.02, 0.035, 0.046]);
    h.shell(OCHRE, [1.16, s * 0.31, 0.6, 0.1, 0.12], [1.32, s * 0.39, 0.45, 0.078, 0.12], [1.62, s * 0.54, 0.13, 0.023, 0.058]);
    h.strut(BONE, [s * 0.243, 0.736, 1.109], [s * 0.234, 0.49, 1.162], 0.05, 0.008, 6);
    for (let i = 0; i < 3; i++) {
      const y = 0.816 + i * 0.058;
      h.strut(INK, [s * (0.244 + i * 0.017), y, 1.116 - i * 0.058], [s * (0.335 + i * 0.014), y + 0.04, 1.075 - i * 0.058], 0.013, 0.018, 5);
    }
    h.strut(INK, [s * 0.42, 0.77, 0.39], [s * 0.6, 0.77, 0.39], 0.224);
    h.strut(OCHRE, [s * 0.6, 0.77, 0.39], [s * 0.637, 0.77, 0.39], 0.147);
  }
  const leg = new Casting();
  leg.shell(VERMILION, [0.36, 0, -0.16, 0.096, 0.11], [0.72, 0, 0.03, 0.152, 0.207], [0.87, 0, 0, 0.115, 0.18]);
  leg.strut(INK, [0, 0.46, -0.18], [0, 0.105, -0.01], 0.11, 0.067);
  leg.shell(BONE, [0.1, 0, 0.004, 0.092, 0.126], [0.32, 0, -0.075, 0.094, 0.105]);
  leg.shell(INK, [0.006, 0, 0.077, 0.144, 0.197], [0.128, 0, 0, 0.126, 0.147]);
  return [h.finish(), leg.finish()];
}

// A siege walker rebuilt from a pair of outpost drill heads.
function goliath() {
  const h = new Casting();
  h.strut(INK, [0, 1.13, 0], [0, 1.83, 0], 0.41, 0.65);
  h.shell(STEEL, [1.06, 0, -0.1, 0.53, 0.42], [1.4, 0, 0, 0.77, 0.53], [1.55, 0, 0, 0.64, 0.42]);
  h.shell(INK, [1.175, 0, 0.378, 0.252, 0.057], [1.391, 0, 0.524, 0.325, 0.051]);
  h.shell(RUST, [1.228, 0, 0.439, 0.067, 0.051], [1.36, 0, 0.519, 0.195, 0.051]);
  h.shell(RUBBER, [1.56, 0, 0, 0.55, 0.5], [2.14, 0, -0.05, 1.03, 0.7], [2.68, 0, -0.09, 0.9, 0.54], [2.98, 0, -0.19, 0.51, 0.43]);
  h.shell(OCHRE, [1.59, 0, 0.39, 0.27, 0.23], [1.98, 0, 0.55, 0.69, 0.26], [2.28, 0, 0.53, 0.81, 0.17]);
  h.shell(INK, [1.71, 0, 0.633, 0.17, 0.068], [1.99, 0, 0.756, 0.34, 0.074]);
  for (let i = 0; i < 3; i++) {
    h.strut(STEEL, [-0.15 - i * 0.031, 1.78 + i * 0.074, 0.74 + i * 0.034], [0.15 + i * 0.031, 1.78 + i * 0.074, 0.74 + i * 0.034], 0.018);
  }
  h.barrel(0, 2.55, 0.21, [INK, 0.37, 0.61, 0.69], [BONE, 0.19, 0.69, 0.59], [RUST, 0.046, 0.59, 0.57], [INK, 0.086, 0.57, 0.53], [STEEL, 0.05, 0.49], [INK, 0.05, 0.45]);
  for (const s of SIDES) {
    const x = s * 1.13;
    h.strut(INK, [s * 0.46, 2.24, 0], [x, 2.23, 0], 0.29);
    h.shell(VERMILION, [2.16, x, -0.15, 0.427, 0.43], [2.65, x, -0.08, 0.516, 0.63], [2.94, s * 1.01, -0.18, 0.406, 0.54]);
    h.shell(BONE, [2.44, x, 0.47, 0.45, 0.084], [2.62, x, 0.5, 0.49, 0.068]);
    h.shell(OCHRE, [2.68, x, -0.12, 0.48, 0.608], [2.97, s * 1, -0.15, 0.413, 0.57], [3.08, s * 0.94, -0.24, 0.354, 0.38]);
    h.strut(INK, [s * 0.83, 2.4, -0.51], [s * 0.87, 3.29, -0.59], 0.19, 0.19);
    h.strut(STEEL, [s * 0.87, 3.16, -0.59], [s * 0.87, 3.27, -0.59], 0.21);
    h.barrel(x, 1.977, -0.51, [INK, 0.86, 0.285, 0.382], [STEEL, 0.37, 0.393, 0.354], [INK, 0.057, 0.35], [OCHRE, 0.2, 0.349, 0.269], [INK, 0.062, 0.269], [RUST, 0.02, 0.167]);
    // Muzzle bolts and enamel warning slashes.
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      h.strut(STEEL, [x + Math.cos(a) * 0.216, 1.977 + Math.sin(a) * 0.216, 0.969],
        [x + Math.cos(a) * 0.216, 1.977 + Math.sin(a) * 0.216, 1.048], 0.022, 0.027, 6);
    }
    for (let i = -1; i <= 1; i++) {
      const dx = x + s * i * 0.124;
      h.strut(INK, [dx - s * 0.048, 2.441, 0.555], [dx + s * 0.048, 2.609, 0.57], 0.025, 0.025, 5);
    }
  }
  const leg = new Casting();
  leg.strut(INK, [0, 0.31, 0], [0, 1.3, 0], 0.2, 0.269);
  leg.shell(STEEL, [0.81, 0, 0.07, 0.25, 0.28], [1.16, 0, -0.06, 0.31, 0.34], [1.38, 0, -0.1, 0.26, 0.22]);
  leg.shell(RUBBER, [0.18, 0, -0.08, 0.209, 0.236], [0.65, 0, -0.035, 0.34, 0.41], [0.89, 0, 0, 0.26, 0.32]);
  leg.shell(OCHRE, [0.33, 0, 0.166, 0.194, 0.123], [0.7, 0, 0.23, 0.31, 0.198], [0.943, 0, 0.218, 0.25, 0.16]);
  leg.barrel(0, 0.71, 0.38, [INK, 0.076, 0.164], [STEEL, 0.035, 0.12], [INK, 0.021, 0.075]);
  leg.shell(INK, [0.006, 0, 0.065, 0.357, 0.524], [0.168, 0, 0.056, 0.336, 0.45], [0.31, 0, -0.057, 0.27, 0.37]);
  for (const s of SIDES) leg.shell(BONE, [0.045, s * 0.152, 0.446, 0.121, 0.179], [0.216, s * 0.149, 0.322, 0.108, 0.15]);
  return [h.finish(), leg.finish()];
}

// The night hunter rides a magnetic cushion. Twin hooked forewings flare
// away from the face just before it dives.
function stalker() {
  const h = new Casting();
  h.shell(INK, [0.4, 0, -0.18, 0.135, 0.17], [0.885, 0, -0.11, 0.531, 0.89], [1.21, 0, -0.09, 0.405, 0.85]);
  h.shell(PLUM, [0.718, 0, -0.2, 0.524, 0.94], [1.138, 0, -0.2, 0.559, 0.94], [1.44, 0, -0.23, 0.182, 0.66]);
  h.shell(IRIS, [1.2, 0, -0.14, 0.195, 0.647], [1.55, 0, -0.31, 0.106, 0.448], [1.83, 0, -1.22, 0.026, 0.067]);
  h.barrel(0, 1.066, 0.39, [INK, 0.23, 0.48, 0.43], [ICE, 0.103, 0.435, 0.37], [INK, 0.113, 0.37, 0.317]);
  for (const s of SIDES) {
    h.strut(INK, [0, 0.91, 0.062], [s * 0.66, 0.968, 0.25], 0.17);
    h.strut(PLUM, [s * 0.18, 0.8, 0.59], [s * 0.236, 0.4, 0.78], 0.11, 0.012, 6);
    for (let i = 0; i < 3; i++) {
      const x = s * (0.42 - i * 0.09), z = -0.06 - i * 0.278;
      h.shell(i === 1 ? ICE : IRIS, [0.61, x, z, 0.094, 0.217], [0.99, 1.56 * x, z - 0.083, 0.19, 0.169], [1.47, 2.27 * x, z - 0.58, 0.014, 0.05]);
    }
  }
  const wing = new Casting();
  wing.shell(PLUM, [0.18, 0, 1.033, 0.037, 0.035], [0.74, 0, 0.476, 0.17, 0.255], [1.12, 0, 0.144, 0.19, 0.281], [1.4, 0, -0.06, 0.067, 0.14]);
  wing.shell(ICE, [0.18, 0, 1.03, 0.037, 0.047], [0.75, 0, 0.63, 0.14, 0.14], [0.994, 0, 0.422, 0.145, 0.117]);
  wing.barrel(0, 1.043, 0.25, [INK, 0.19, 0.204], [IRIS, 0.064, 0.161], [ICE, 0.044, 0.093]);
  return [h.finish(), wing.finish()];
}

export function raidModels() {
  const drum = new Casting();
  drum.strut(RUST, [0, 0.062, 0], [0, 1.241, 0], 0.42, 0.42, 12);
  for (const y of [0, 1.15]) {
    drum.strut(INK, [0, y, 0], [0, y + 0.158, 0], 0.484, 0.484, 12);
    drum.strut(STEEL, [0, y + 0.063, 0], [0, y + 0.105, 0], 0.49, 0.49, 12);
  }
  for (let i = 0; i < 8; i++) {
    const x = Math.cos(i * Math.PI / 4) * 0.417, z = Math.sin(i * Math.PI / 4) * 0.417;
    drum.strut(INK, [x, 0.134, z], [x, 1.198, z], 0.075, 0.075, 6);
    drum.strut(VERMILION, [x, 0.833, z], [x, 1.11, z], 0.088, 0.088, 6);
  }
  const pod = new Casting();
  pod.shell(INK, [-1.8, 0, 0, 0.4, 0.4], [-0.5, 0, 0, 1.14, 1.14], [1.35, 0, 0, 0.91, 0.91]);
  pod.strut(OCHRE, [0, 0.96, 0], [0, 1.58, 0], 1.18, 0.748, 8);
  for (const s of SIDES) for (const t of SIDES) {
    pod.shell(VERMILION, [-1.242, 0.418 * s, 0.418 * t, 0.26, 0.26],
      [0.14, s, t, 0.38, 0.38], [1.572, 1.17 * s, 1.17 * t, 0.115, 0.115]);
  }
  const eye = new Casting();
  eye.barrel(0, 0, -0.14, [0xffffff, 0.15, 1.03, 0.99], [INK, 0.07, 0.717, 0.65], [0xffffff, 0.113, 0.58, 0.51]);
  const scrap = new Casting();
  scrap.shell(INK, [-0.06, 0, 0, 0.22, 0.29], [0, 0, 0, 0.239, 0.31]);
  scrap.shell(BONE, [0, 0, 0, 0.24, 0.31], [0.07, 0.044, -0.043, 0.15, 0.19]);
  const wall = new Casting();
  // Deployable Alloy Field Barricade (~3.2 m wide, 1.62 m tall, 0.64 m deep).
  wall.shell(INK, [0, 0, 0, 1.62, 0.36], [0.16, 0, 0, 1.56, 0.33]);
  wall.shell(STEEL, [0.15, 0, 0, 1.54, 0.29], [1.14, 0, 0, 1.48, 0.24]);
  wall.shell(RUBBER, [0.98, 0, 0, 1.58, 0.26], [1.18, 0, 0, 1.56, 0.25]);
  wall.shell(OCHRE, [1.18, 0, 0, 1.52, 0.24], [1.32, 0, 0, 1.48, 0.22]);
  wall.shell(STEEL, [1.32, 0, 0, 1.5, 0.21], [1.56, 0, 0, 1.44, 0.16]);
  for (const s of SIDES) {
    wall.shell(INK, [0.16, s * 1.18, 0, 0.34, 0.32], [1.62, s * 1.12, 0, 0.32, 0.22]);
    wall.shell(VERMILION, [0.58, s * 1.18, 0.03, 0.28, 0.29], [1.02, s * 1.16, 0.03, 0.26, 0.26]);
    wall.strut(INK, [s * 1.48, 0.04, 0.33], [s * 1.48, 0.65, 0.25], 0.075, 0.055, 6);
    wall.strut(INK, [s * 1.48, 0.04, -0.33], [s * 1.48, 0.65, -0.25], 0.075, 0.055, 6);
    wall.shell(BONE, [1.46, s * 0.42, 0.05, 0.3, 0.17], [1.6, s * 0.42, 0.04, 0.28, 0.14]);
  }
  wall.shell(INK, [1.32, 0, 0, 0.16, 0.2], [1.62, 0, 0, 0.14, 0.16]);
  return {
    jackal: jackal(), stalker: stalker(), goliath: goliath(),
    barrel: drum.finish(), pod: pod.finish(), eye: eye.finish(), scrap: scrap.finish(),
    barricade: wall.finish(),
  };
}

// Eight segmented arcs and inward pointing barbs. Readable by shape from
// the side as an attack clock around the optic or overhead as a strike zone.
export function warningRing() {
  const verts = [];
  const at = (a, r) => [Math.sin(a) * r, Math.cos(a) * r, 0];
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    for (let j = 0; j < 5; j++) {
      const b = a + 0.07 + j * 0.13, c = b + 0.13;
      verts.push(...at(b, 1), ...at(b, 0.945), ...at(c, 1), ...at(c, 1), ...at(b, 0.945), ...at(c, 0.945));
    }
    verts.push(...at(a - 0.076, 1), ...at(a, 0.786), ...at(a + 0.076, 1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return g;
}
