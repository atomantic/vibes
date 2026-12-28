// Flight hardware fitted over the three Blender airframes. Coordinates use the
// ships' local frame (+X nose, +Y up, +Z starboard). Each kit is built once.
import * as THREE from 'three';
import { Builder, mergeGeometries } from './builder.js';

const axis = { rotZ: Math.PI / 2, ink: false };
const plain = { ink: false };
const TAU = 2 * Math.PI;
const driveHue = { fighter: 0x51dfff, explorer: 0xa782ff, hauler: 0xff983e };

// The loader normally draws an ink pass for each individual Blender part.
// These airframes are rigid. Bake all those edges into one ship-local layer.
function mergeInk(root, bank) {
  const lines = [];
  root.updateMatrixWorld(true);
  for (const part of root.children) {
    const ink = part.children.find((o) => o.isLineSegments);
    if (!ink) continue;
    lines.push(ink.geometry.applyMatrix4(ink.matrixWorld));
    part.remove(ink);
  }
  if (!lines.length) return;
  const contour = new THREE.LineSegments(mergeGeometries(lines), bank.ink);
  contour.layers.set(1);
  root.add(contour);
  for (const g of lines) g.dispose();
}

// Draw each rigid airframe surface with as few calls as its materials allow.
// Run after bakeHull(); the shared materials stay, so themes still apply.
export function mergeSurfaces(root, { keepGeometries = null } = {}) {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const bins = new Map();
  root.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const { index, attributes } = mesh.geometry;
    const layout = Object.entries(attributes)
      .map(([name, a]) => `${name}:${a.array.constructor.name}:${a.itemSize}:${a.normalized}`).sort();
    const key = [mesh.material.uuid, mesh.layers.mask, mesh.castShadow, mesh.receiveShadow, !!index, ...layout].join('|');
    if (!bins.has(key)) bins.set(key, []);
    bins.get(key).push(mesh);
  });
  for (const meshes of bins.values()) {
    const transformed = meshes.map((m) => m.geometry.clone().applyMatrix4(m.matrixWorld.clone().premultiply(toRoot)));
    const merged = mergeGeometries(transformed);
    for (const g of transformed) g.dispose();
    const mesh = new THREE.Mesh(merged, meshes[0].material);
    mesh.layers.mask = meshes[0].layers.mask;
    mesh.castShadow = meshes[0].castShadow;
    mesh.receiveShadow = meshes[0].receiveShadow;
    for (const m of meshes) {
      m.removeFromParent();
      if (!keepGeometries || !keepGeometries.has(m.geometry)) m.geometry.dispose();
    }
    root.add(mesh);
  }
  // Drop the part groups that held nothing but surfaces.
  for (const part of [...root.children]) {
    if (part.isGroup && !part.children.length) root.remove(part);
  }
}

// An inset emitter, fluted heat jacket, ceramic thrust petals and hot pilot
// flame around each hardpoint. Petal count gives every class a distinct drive.
function engine(b, m, [x, y, z, scale], count, ion) {
  const r = scale;
  const collar = (radius, length, offset, mat) =>
    b.cyl(radius * r, radius * r, length, count * 2, mat, x + offset, y, z, axis);
  collar(1.06, 0.17, 0.53, m.metal);
  collar(1.1, 0.13, 0.7, m.dark);
  collar(1.08, 0.1, 0.37, ion);
  collar(0.95, 0.18, -0.04, m.dark);
  collar(0.77, 0.06, -0.15, ion);
  collar(0.63, 0.04, -0.19, m.dark);
  collar(0.56, 0.06, -0.23, ion);
  collar(0.33, 0.05, -0.275, m.hot);
  for (let j = 0; j < count; j++) {
    const a = j * TAU / count;
    const matrix = new THREE.Matrix4().makeRotationX(a).setPosition(x, y, z);
    const w = r * 4.8 / count;
    b.box(0.64, 0.12 * r, w, j % 2 ? m.metal : m.hull, 0.03, 0.98 * r, 0, { matrix, rotZ: 0.15, ink: false });
    b.box(0.05, 0.23 * r, w * 0.38, m.dark, -0.19, 0.765 * r, 0, { matrix, rotX: 0.26, ink: false });
  }
}

// High-contrast fleet numbers on both shoulders. No images, web fonts or
// canvas texture are required, including when offline.
function stencil(b, m, x, y, z, code) {
  b.box(0.12, 0.71, 1.24, m.dark, x, y, z);
  for (let i = 0; i < 2; i++) {
    const digit = code[i], center = z + (i - 0.5) * 0.46;
    const bars = { 0: 'abcdef', 4: 'bcfg', 7: 'abc', 9: 'abcdfg' }[digit];
    for (const bar of bars) {
      const across = 'adg'.includes(bar);
      const offY = across ? (bar === 'a' ? 0.24 : bar === 'd' ? -0.24 : 0) : ('bf'.includes(bar) ? 0.12 : -0.12);
      const offZ = across ? 0 : ('bc'.includes(bar) ? 0.14 : -0.14);
      b.box(0.035, across ? 0.07 : 0.24, across ? 0.34 : 0.075, m.hull, x - 0.07, y + offY, center + offZ, plain);
    }
  }
}

function fighter(b, m, side) {
  const z = side * 3.72;
  // Scissor fairings close the step between the ceiling and the wing roots.
  b.box(8.7, 1.12, 1.52, m.dark, -5.15, 2.84, z, { rotX: side * 0.4, rotZ: 0.06 });
  b.box(8.3, 0.55, 1.52, m.paint, -5.28, 3.22, side * 3.6, { rotX: side * 0.42, rotZ: 0.05 });
  b.box(8.2, 0.32, 0.92, m.hull, -5.4, 3.67, side * 2.71, { rotX: side * 0.42, rotZ: 0.05 });
  b.box(5.4, 0.2, 1.05, m.dark, -4.1, 3.53, side * 3.58, { rotX: side * 0.42, rotZ: 0.05 });
  for (let i = 0; i < 7; i++) {
    b.box(0.34, 0.15, 0.84, m.metal, -6.3 + i * 0.71, 3.51 + i * 0.035, side * 3.56, { rotX: side * 0.42, rotZ: 0.19, ink: false });
  }
  // Pinstriped dorsal radiator covers follow the two slopes of the cabin.
  for (const [x, y, pitch, len] of [[-6.45, 4.055, 0.053, 4.72], [-0.48, 4.292, 0.032, 6.88]]) {
    b.box(len, 0.057, 0.36, m.paint, x, y, side * 1.56, { rotZ: pitch, ink: false });
    b.box(len, 0.058, 0.09, m.dark, x, y, side * 1.22, { rotZ: pitch, ink: false });
  }
  b.box(2.26, 0.3, 0.86, m.dark, -7.77, 4.06, side * 0.79, { rotZ: 0.07 });
  for (let i = 0; i < 4; i++) {
    b.box(0.25, 0.14, 0.73, i ? m.metal : m.paint, -8.5 + i * 0.51, 4.2 + i * 0.035, side * 0.79, { rotZ: 0.21, ink: false });
  }
  b.box(0.15, 0.11, 0.54, m.glow, -8.95, 3.99, side * 0.79, plain);
  // Two raised heat sinks, with three narrow slots glowing aft.
  b.box(0.28, 1.05, 1.38, m.dark, -9.64, 1.65, z);
  for (let i = 0; i < 4; i++) {
    b.box(0.09, 0.1, 0.87, i === 3 ? m.glow : m.metal, -9.81, 1.33 + 0.22 * i, z, plain);
  }
  b.box(0.18, 0.34, 1.12, m.paint, -9.62, 2.58, z, { rotX: side * 0.16 });
  b.box(0.18, 0.1, 0.72, m.hot, -9.73, 2.6, z, { rotX: side * 0.16, ink: false });
  // Tapered stripes follow the actual slope and chord of the outer delta.
  for (const [u, span, mat] of [[7.2, 1.02, m.paint], [8.02, 0.25, m.dark], [9.53, 0.19, m.paint]]) {
    const f = (u - 6.5) / 3.35;
    const length = 5.7 - 1.8 * f;
    b.box(length, 0.46, span, mat, -5.95 - 1.3 * f, 1.77 - 0.8 * f, side * u, { rotX: side * 0.234, rotY: -side * 0.06 });
  }
  b.box(3.35, 0.44, 0.3, m.dark, -8.52, 2.74, side * 10.47, { rotX: side * 0.22, rotZ: -0.06 });
  b.box(2.3, 0.14, 0.38, m.hull, -8.78, 2.77, side * 10.47, { rotZ: -0.06, ink: false });
  b.box(0.22, 0.29, 0.29, m.glow, -10.1, 2.96, side * 10.52, plain);
  // Distinct black and white bars across the orange tail.
  if (side < 0) return;
  for (let i = 0; i < 5; i++) b.box(0.24, 0.15, 1.25, m.metal, -3 + i * 0.5, 4.37, 0, { rotZ: 0.16, ink: false });
  b.box(3.92, 0.35, 0.31, m.dark, -8.08, 6.03, 0, { rotZ: -0.05 });
  b.box(4.21, 0.22, 0.34, m.hull, -7.79, 5.72, 0, { rotZ: -0.05 });
  b.box(0.16, 2.9, 0.21, m.dark, -9.78, 5.22, 0, { rotZ: 0.29 });
  b.box(0.05, 1.7, 0.12, m.glow, -9.89, 5.23, 0, { rotZ: 0.29, ink: false });
}

function explorer(b, m, side, ion) {
  // Solar booms echo the harmonic rings, with a directional finder aft.
  for (const x of [-7.7, -7.1, -4.9, -0.5]) b.cyl(0.94, 0.94, 0.28, 16, x === -7.1 ? m.dark : m.paint, x, 2.1, side * 8.8, axis);
  b.cyl(0.42, 0.45, 0.2, 12, ion, -9.21, 2.1, side * 8.8, axis);
  b.box(4.8, 0.38, 1.68, m.hull, -6.64, 3.57, side * 2.07, { rotX: side * 0.24 });
  b.box(4.7, 0.2, 0.54, m.paint, -6.64, 3.84, side * 2, { rotX: side * 0.24 });
  b.box(0.18, 0.19, 0.41, m.glow, -9.09, 3.79, side * 2, plain);
  if (side < 0) return;
  b.cyl(0.97, 0.93, 0.49, 16, m.dark, -8.9, 4.35, 0, axis);
  b.cyl(0.76, 0.78, 0.11, 16, ion, -9.18, 4.35, 0, axis);
  b.cyl(0.64, 0.65, 0.14, 16, m.dark, -9.26, 4.35, 0, axis);
  b.cyl(0.29, 0.32, 0.15, 16, m.hot, -9.35, 4.35, 0, axis);
}

function hauler(b, m, side) {
  const z = side * 4.12;
  // Cargo bay locks, high visibility rail and a pair of engine shields.
  b.cyl(0.61, 0.76, 0.35, 6, m.metal, -8.92, 1.38, z, axis);
  b.cyl(0.47, 0.46, 0.1, 6, m.dark, -9.14, 1.38, z, axis);
  b.box(0.08, 0.16, 0.67, m.glow, -9.22, 1.38, z, plain);
  b.box(6.3, 0.6, 1.77, m.dark, -5.72, 2.64, z);
  b.box(5.9, 0.29, 1.58, m.paint, -5.72, 3.05, z);
  b.box(3.55, 0.46, 0.57, m.dark, -8.61, 5.88, side * 3.91, { rotX: side * 0.3, rotZ: -0.06 });
  b.box(3.6, 0.12, 0.62, m.hot, -8.61, 5.89, side * 3.91, { rotZ: -0.06, ink: false });
  for (let i = 0; i < 5; i++) b.box(0.23, 0.3, 1.25, m.dark, -8.1 + i * 1.18, 3.1, z);
}

export function fitAirframe(root, bank, spec) {
  // The original gun pods cross the boarding ramp at helmet height. Raise
  // both to the firing mounts before baking their contours and collision.
  if (spec.id === 'fighter') {
    for (const part of root.children) {
      if (part.name.startsWith('ftr_gun_')) part.position.y += spec.cannons[0][1] - 1.35;
    }
  }
  mergeInk(root, bank);
  const b = new Builder();
  const id = spec.id;
  const ion = new THREE.MeshBasicMaterial({ color: driveHue[id], fog: false });
  for (const p of spec.plumes) engine(b, bank, p, id === 'hauler' ? 6 : id === 'fighter' ? 12 : 16, ion);
  b.box(0.42, 2.87, 5.75, bank.dark, -9.47, 1.87, 0);
  b.box(0.44, 0.27, 5.6, bank.paint, -9.48, 3.39, 0);
  for (const side of [-1, 1]) {
    b.box(5.65, 0.46, 0.25, bank.dark, -4.35, 2.45, side * 3.2);
    for (let i = 0; i < 6; i++) b.box(0.28, 0.31, 0.1, i < 2 ? bank.glow : bank.metal, -6.63 + 0.92 * i, 2.45, side * 3.35, { rotZ: -0.28, ink: false });
    if (id === 'fighter') fighter(b, bank, side);
    else if (id === 'explorer') explorer(b, bank, side, ion);
    else hauler(b, bank, side);
  }
  if (id === 'fighter') {
    stencil(b, bank, -9.72, 3.08, 1.7, '07');
    for (let i = 0; i < 4; i++) b.box(0.13, 0.42, 0.13, bank.paint, -9.75, 3.08, -2.1 + 0.29 * i, { rotX: 0.38, ink: false });
  } else if (id === 'hauler') stencil(b, bank, -9.78, 2.8, 0, '04');
  else stencil(b, bank, -9.78, 1.77, 0, '09');
  const kit = b.finish(root);
  kit.name = 'Flight hardware';
  for (const mesh of kit.children) {
    if (mesh.material === bank.hot || mesh.material === bank.glow || mesh.material === ion) mesh.layers.set(1);
  }
  return ion;
}
