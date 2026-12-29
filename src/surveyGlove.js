// The first thing Five sees of the suit. Measurements below are millimetres
// in pod space: +Z faces the glass, +X is the thumb side of the right hand.
import * as THREE from 'three';
import { clamp, damp } from './util.js';

const ink = 0x292038, rubber = 0x494159, seam = 0x847992, shell = 0xfff4dd;
const edge = 0xc7bdd2, enamel = 0xff662e, teal = 0x42d4c7, brass = 0xffbe59;

// A sequence of cross-sections [height, half width, depth, lateral offset,
// depth offset]. Rolling the contours over the sides lets each painted piece
// pick up rim light. All the plates of a moving part share a single draw.
function part(material, name, draw) {
  const positions = [], tints = [], indices = [], spans = [];
  const vertex = (x, y, z, tint) => {
    positions.push(x, y, z);
    tints.push(tint);
  };
  function loft(color, rings, round = 1, sides = 16) {
    spans.push({ start: tints.length, color });
    const start = positions.length / 3;
    const curve = (n) => Math.sign(n) * Math.pow(Math.abs(n), round);
    for (const [y, w, d, x = 0, z = 0] of rings) {
      const row = positions.length / 3;
      for (let i = 0; i < sides; i++) {
        const a = i * Math.PI * 2 / sides;
        const u = Math.sin(a), v = Math.cos(a);
        // A warm penumbra at the turn of the form, even in the unpowered pod.
        vertex(x + w * curve(u), y, z + d * curve(v), 0.76 - 0.25 * v + 0.13 * u);
        if (row === start) continue;
        const a0 = row + i, a1 = row + (i + 1) % sides;
        indices.push(a0 - sides, a1 - sides, a0, a1 - sides, a1, a0);
      }
    }
    const end = positions.length / 3 - sides;
    for (let i = 1; i < sides - 1; i++) {
      indices.push(start, start + i + 1, start + i, end, end + i, end + i + 1);
    }
  }
  // Cut paint and registration marks. The strip follows the underlying shell.
  function stripe(color, x0, y0, z0, x1, y1, z1, width) {
    spans.push({ start: tints.length, color, marking: color === ink });
    const start = positions.length / 3;
    const length = Math.hypot(x1 - x0, y1 - y0);
    const dx = (y0 - y1) * width / (length * 2), dy = (x1 - x0) * width / (length * 2);
    vertex(x0 + dx, y0 + dy, z0, 1);
    vertex(x1 + dx, y1 + dy, z1, 1);
    vertex(x1 - dx, y1 - dy, z1, 1);
    vertex(x0 - dx, y0 - dy, z0, 1);
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  draw(loft, stripe);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(positions.length), 3));
  g.userData.fabric = { spans, tints: new Float32Array(tints) };
  g.setIndex(indices);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, material);
  mesh.name = name;
  return mesh;
}

function back(loft, stripe) {
  // Soft heel, thumb saddle and arched line of knuckles.
  loft(rubber, [
    [-85, 37, 27, -4, -9], [-49, 38, 27, -3, -3], [-30, 42, 26, 0, -1],
    [-12, 49, 25, 3], [15, 53, 23, 2], [35, 54, 22], [48, 49, 19], [55, 31, 15, 6],
  ], 0.83);
  loft(ink, [[-43, 23, 6, 1, -24], [-32, 36, 9, 0, -22], [23, 47, 10, 0, -16], [38, 39, 9, 0, -14]], 0.65);
  loft(shell, [
    [-39, 17, 5, 3, -26], [-32, 28, 9, 2, -26], [5, 39, 11, -2, -23],
    [24, 44, 10, 0, -20], [31, 37, 8, 4, -17],
  ], 0.64);
  loft(enamel, [[-29, 4, 4, -29, -27], [-8, 8, 6, -34, -24], [25, 7, 5, -41, -20], [29, 3, 4, -40, -18]], 0.62);
  // The fifth berth's enamel number on the metacarpal plate.
  const paint = (x, y, u, v) => stripe(ink, x, y, -35.5 + 0.12 * y, u, v, -35.5 + 0.12 * v, 3.6);
  for (const x of [7, -9]) {
    paint(x - 5, 12, x + 6, 12);
    paint(x - 6, -7, x + 5, -7);
    paint(x + 4, 12, x + 3, x > 0 ? -7 : 2);
    paint(x - 5, x > 0 ? 12 : 2, x - 6, -7);
  }
  paint(-14, 2, -6, 2);
  stripe(enamel, -15, -14, -36, 11, -14, -36, 2.5);
  for (let i = 0; i < 3; i++) stripe(ink, -23 + i * 3, 15, -32, -19 + i * 3, 21, -31, 1.2);
  loft(ink, [[-79, 39, 28, -3, -8], [-62, 43, 32, -4, -7], [-44, 40, 29, -3, -3]]);
}

const DIGITS = [
  // name, root x/y, length, radius, spread in radians
  ['little', -39, 29, 84, 11.8, 0.32],
  ['ring', -14, 38, 102, 13.1, 0.105],
  ['middle', 12, 42, 109, 13.4, -0.03],
  ['index', 38, 37, 101, 13.1, -0.23],
  ['thumb', 36, -20, 99, 17.2, -0.97],
];

function digit(loft, thumb) {
  // Tapered, slightly bowed finger stalls. Pads finish short of each flexion
  // crease. The thumb has one free joint instead of two.
  loft(ink, [
    [-10, 11, 13, 0, -2], [5, 14, 15], [24, 12, 14, -1, 3], [42, 12, 13, -1, 4],
    [62, 11, 12, 0, 5], [78, 10, 11, 1, 6], [91, 10, 10, 1, 7], [98, 7, 7, 1, 7], [100, 3, 3, 1, 7],
  ]);
  loft(edge, [[-10, 9, 7, 0, -14], [-3, 12, 10, 0, -14], [7, 11, 9, 0, -13], [13, 7, 5, 0, -10]], 0.78);
  loft(shell, [[13, 7, 4, 0, -11], [17, 11.6, 8, 0, -10], [34, 10.5, 7, -1, -9], [39, 8, 5, -1, -9]], 0.76);
  loft(thumb ? enamel : seam, [[42, 12.5, 13, -1, 3], [47, 12.3, 13.6, -1, 3]]);
  if (!thumb) loft(edge, [[49, 8, 5, 0, -7], [53, 10.5, 7, 0, -7], [65, 9, 6, 1, -6], [68, 7, 4, 1, -6]], 0.8);
  loft(thumb ? shell : rubber, [
    thumb ? [54, 13, 14, 0, 4] : [73, 10.3, 11.6, 1, 4], [88, 10.5, 12, 1, 6], [95, 9, 10, 1, 7], [100, 5, 6, 1, 7], [101, 2, 3, 1, 7],
  ]);
  if (!thumb) loft(enamel, [[76, 10.8, 12.5, 1, 4], [82, 10.7, 12.8, 1, 4]]);
}

function sleeve(loft, stripe) {
  // Pressure fabric flares at the elbow. Deep breaks separate the hard
  // gauntlet from the gathered sleeve and the flexible wrist seal.
  loft(rubber, [
    [-1250, 92, 82], [-514, 94, 83], [-449, 89, 84], [-432, 94, 85, 3],
    [-403, 82, 75], [-384, 89, 82, -2], [-365, 86, 80], [-319, 80, 73], [-306, 85, 76, -4],
    [-289, 71, 66], [-278, 78, 70, 4], [-259, 66, 66], [-240, 72, 65, -5],
    [-199, 64, 62], [-100, 48, 46], [-35, 42, 39], [8, 36, 31],
  ]);
  loft(ink, [[-416, 88, 83], [-380, 94, 86], [-370, 91, 84]]);
  loft(enamel, [[-407, 93, 86], [-394, 94, 87]]);
  loft(ink, [[-256, 70, 68], [-240, 76, 69], [-171, 64, 65], [-69, 53, 50], [-42, 48, 44]]);
  loft(edge, [[-247, 66, 64], [-225, 76, 70], [-87, 53, 52], [-67, 50, 47]]);
  loft(shell, [[-240, 35, 16, 4, -51], [-218, 60, 27, 6, -47], [-120, 49, 20, 3, -43], [-87, 39, 15, 1, -42], [-75, 28, 10, 0, -41]], 0.8);
  loft(enamel, [[-244, 70, 69], [-234, 76, 82], [-218, 77, 83], [-212, 76, 81]]);
  loft(ink, [[-215, 15, 8, -6, -70], [-184, 19, 9, -6, -65], [-123, 11, 9, -9, -58], [-110, 5, 5, -10, -57]], 0.7);
  for (let i = 0; i < 3; i++) {
    const y = -166 - i * 13;
    stripe(teal, -16, y, -74 - i * 2, 4, y + 5, -73 - i * 2, 5);
  }
  stripe(ink, 25, -207, -73, 16, -105, -61, 2);
  stripe(enamel, -44, -202, -66, -35, -133, -59, 7);
  for (let i = 0; i < 4; i++) stripe(ink, 24, -126 - i * 5, -63 - i, 33, -119 - i * 5, -61 - i, 1.6);
  loft(ink, [[-82, 52, 51], [-74, 55, 54], [-40, 55, 51], [-31, 49, 46]]);
  loft(teal, [[-74, 55, 54], [-69, 57, 56], [-52, 57, 54], [-48, 55, 53]]);
  loft(brass, [[-42, 55, 51], [-36, 54, 50]]);
  for (let i = 0; i < 3; i++) {
    const y = -30 + i * 10;
    loft(seam, [[y, 45, 40], [y + 3, 47, 42], [y + 6, 44, 40]]);
  }
}

export class SurveyGlove extends THREE.Group {
  constructor(mats) {
    super();
    this.visible = false;
    this.name = 'Five';
    const mat = mats.suitWhite.clone();
    mat.color.setHex(0xffffff);
    mat.vertexColors = true;
    // The lid's instrument light stays on even when the vault is dark.
    mat.emissive.setHex(0x0c0911);
    this.hand = part(mat, 'back', back);
    this.hand.scale.setScalar(0.00125);
    this.add(this.hand);
    this.digits = DIGITS.map(([name, x, y, length, radius]) => {
      const finger = part(mat, name, (loft) => digit(loft, name === 'thumb'));
      finger.position.set(x, y, name === 'thumb' ? 1 : 4);
      finger.scale.set(radius / 13, length / 100, radius / 13);
      this.hand.add(finger);
      return finger;
    });
    this.arm = part(mat, 'sleeve', sleeve);
    this.arm.scale.copy(this.hand.scale);
    this.add(this.arm);
    this.wrist = new THREE.Vector3(-0.004, -0.078, -0.01);
    this.axis = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 1, 0);
    this.setPalette();
    this.reset();
  }

  // A replay uses the selected suit. Repaint from the original shading so
  // repeated swatch changes cannot accumulate colour or darken the sleeve.
  setPalette({ primary = shell, accent = teal, dark = 0x383149 } = {}) {
    const rgb = new THREE.Color(primary);
    const number = rgb.r + rgb.g + rgb.b < 0.5 ? shell : ink;
    const fabric = new THREE.Color(dark).lerp(new THREE.Color(seam), 0.14);
    this.traverse((part) => {
      if (!part.isMesh) return;
      const { spans, tints } = part.geometry.userData.fabric;
      const attribute = part.geometry.attributes.color;
      for (let i = 0; i < spans.length; i++) {
        const { start, color, marking } = spans[i];
        if (color === rubber) rgb.copy(fabric);
        else rgb.setHex(marking ? number : color === shell ? primary : color === teal ? accent : color);
        const end = spans[i + 1]?.start ?? tints.length;
        for (let j = start; j < end; j++) attribute.setXYZ(j, rgb.r * tints[j], rgb.g * tints[j], rgb.b * tints[j]);
      }
      attribute.needsUpdate = true;
    });
  }

  reset() {
    this.visible = false;
    this.sweep = 0;
  }

  pose(dt, theta, y, radius, reach, turn, reduced) {
    this.visible = reach > 0;
    if (!this.visible) return;
    // Reversing direction loads the wrist first, then the fingertips.
    const lift = reduced ? 0 : 1 - reach * reach * (3 - 2 * reach);
    this.sweep = reduced ? 0 : damp(this.sweep, turn, 12, dt);
    // Past the knuckles' reach it is the fingertips that scrub the rim.
    const a = clamp(theta, -0.89, 0.81) - lift * 0.24;
    const r = radius - 0.038 - 0.27 * lift;
    this.hand.position.set(Math.sin(a) * r, Math.min(y, 2.08) - 0.76 * lift, Math.cos(a) * r);
    this.hand.rotation.set(-0.24 * lift, a, -0.24 - theta * 0.32 + this.sweep * 0.15, 'YXZ');
    for (let i = 0; i < this.digits.length; i++) {
      const finger = this.digits[i];
      const curl = (4 - i) * 0.09 + 0.24;
      finger.rotation.x = lift * curl;
      finger.rotation.z = DIGITS[i][5] * (1 - lift * 0.45) + this.sweep * (i === 4 ? 0.02 : 0.06);
    }
    // Aim the sleeve back at the elbow independently. The hand remains
    // tangent to the cylinder even at the far edges of a tablet swipe.
    const wrist = this.arm.position.copy(this.wrist).applyQuaternion(this.hand.quaternion).add(this.hand.position);
    this.axis.set(clamp(wrist.x + 0.32, -0.27, 0.54), Math.max(0.37, wrist.y - 1.04), wrist.z - 0.18).normalize();
    this.arm.quaternion.setFromUnitVectors(this.up, this.axis);
  }
}
