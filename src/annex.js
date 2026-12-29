import * as THREE from 'three';
import { HALL } from './hallway.js';
import { wallFrame, screen, transitPad } from './greebles.js';
import { banquette, cuttings, placard } from './kestrel.js';
import { Builder, noGlow } from './builder.js';

// A round observation pod at the end of the hallway: wraparound windows on the
// far side, solid instrument walls near the entrance, a holo table in the middle.
const R = 6.5, H = 5.0, N = 12, T = 0.4;
export const POD = { R, H, N, cx: HALL.x0 - R - 0.2, cz: (HALL.z0 + HALL.z1) / 2 };

// Project the same mesa heights the walker stands on, with exaggerated
// relief. The table turns the whole survey together, including the camp road.
function projectSurvey(group, { mesaTop, field, road, camp, beacon }) {
  const n = 52, radius = 350, offset = 110;
  const terrain = new THREE.PlaneGeometry(2, 2, n, n).rotateX(-Math.PI / 2);
  const p = terrain.attributes.position;
  const colors = new THREE.BufferAttribute(new Float32Array(p.count * 3), 3);
  const lines = [], color = new THREE.Color();
  const plain = new THREE.Color(0x1a5192), grass = new THREE.Color(0x45eac9), peak = new THREE.Color(0xf4a3ff);
  for (let i = 0; i < p.count; i++) {
    // Map a square mesh into a disc, retaining a regular survey grid near the centre.
    const u = p.getX(i), v = p.getZ(i);
    const x = u * Math.sqrt(1 - v * v / 2), z = v * Math.sqrt(1 - u * u / 2);
    const wx = x * radius, wz = z * radius - offset;
    const h = Math.max(0, (mesaTop(wx, wz) ?? -Infinity) + 3) / 20;
    p.setXYZ(i, x, 0.12 + h * 0.52, z);
    color.copy(plain).lerp(grass, field.density(wx, wz)).lerp(peak, Math.min(1, h));
    colors.setXYZ(i, color.r, color.g, color.b);
    const col = i % (n + 1), row = (i - col) / (n + 1);
    if (row % 2 === 0 && col < n) lines.push(i, i + 1);
    if (col % 2 === 0 && row < n) lines.push(i, i + n + 1);
  }
  terrain.setAttribute('color', colors);
  const grid = new THREE.BufferGeometry();
  grid.setAttribute('position', p);
  grid.setIndex(lines);
  const blend = { transparent: true, depthWrite: false };
  group.add(
    new THREE.Mesh(terrain, noGlow(new THREE.MeshBasicMaterial({ ...blend, vertexColors: true, opacity: 0.88 }))),
    new THREE.LineSegments(grid, new THREE.LineBasicMaterial({ ...blend, color: 0x91fff6, opacity: 0.41 })),
  );

  const symbols = new Builder(), amber = new THREE.MeshBasicMaterial({ color: 0xffce73 });
  const route = [[0, 0], ...road, [camp.x, camp.z]];
  for (let i = 1; i < route.length; i++) {
    const [x, z] = route[i - 1], [x1, z1] = route[i];
    const len = Math.hypot(x1 - x, z1 - z) / radius;
    symbols.box(0.014, 0.007, len, amber, (x1 + x) / (2 * radius), 0.135, ((z1 + z) / 2 + offset) / radius,
      { rotY: Math.atan2(x1 - x, z1 - z), ink: false });
  }
  for (const { x, z } of [{ x: 0, z: 0 }, beacon, camp]) {
    const px = x / radius, pz = (z + offset) / radius;
    symbols.cyl(0.005, 0.005, 0.31, 5, amber, px, 0.28, pz, { ink: false });
    symbols.cyl(0.042, 0, 0.08, 4, amber, px, 0.49, pz, { ink: false });
    const site = new THREE.TorusGeometry(0.059, 0.005, 4, 18);
    symbols.add(site.rotateX(Math.PI / 2).translate(px, 0.143, pz), amber, { ink: false });
  }
  // The topographic scan is projected down from the overhead instrument.
  // Thin vertical slices of light rotate with the grid. Taper to zero at
  // the base, so the survey colours are clear from above the table.
  const beam = new THREE.CylinderGeometry(0.31, 1.06, 3.18, 48, 3, true);
  const points = beam.attributes.position;
  const tint = new THREE.BufferAttribute(new Float32Array(points.count * 4), 4);
  for (let i = 0; i < points.count; i++) {
    const y = points.getY(i) / 3.18 + 0.5;
    const fade = y * y * (i % 49 % 6 === 0 ? 0.34 : 0.075);
    tint.setXYZW(i, 0.18, 0.84, 0.96, fade);
  }
  beam.setAttribute('color', tint);
  const cone = new THREE.Mesh(beam, noGlow(new THREE.MeshBasicMaterial({ ...blend, vertexColors: true })));
  cone.position.y = 1.71;
  group.add(cone);
  symbols.finish(group, { layer: 1 });
  group.traverse((o) => o.layers.set(1));
}

export function buildPod(scene, { builder: b, shellBuilder = b, mats, rng: r, lights = scene, lightPool = null, screens = null }) {
  const { cx, cz } = POD;
  const sb = shellBuilder;
  const obstacles = [];
  const seg = (Math.PI * 2) / N;

  // floor and ceiling discs with radial seams and beams
  b.cyl(R + 0.3, R + 0.3, 0.12, N * 2, mats.panelDark, cx, -0.06, cz, { angle: 60 });
  sb.cyl(R + 0.7, R + 0.7, 0.1, N * 2, mats.dark, cx, -0.2, cz, { ink: false });
  b.cyl(R + 0.3, R + 0.3, 0.12, N * 2, mats.dark, cx, H + 0.06, cz, { angle: 60 });
  sb.cyl(R + 0.7, R + 0.7, 0.2, N * 2, mats.dark, cx, H + 0.3, cz, { ink: false });
  for (let i = 0; i < N; i++) {
    const a = i * seg + seg / 2;
    const mx = cx + Math.cos(a) * R * 0.5, mz = cz + Math.sin(a) * R * 0.5;
    b.box(R, 0.02, 0.06, mats.frame, mx, 0.005, mz, { rotY: -a, ink: false });
    b.box(R - 1.2, 0.22, 0.26, mats.frame, cx + Math.cos(a) * (R * 0.5 + 0.6), H - 0.11, cz + Math.sin(a) * (R * 0.5 + 0.6), { rotY: -a });
  }
  const ring = new THREE.TorusGeometry(R * 0.42, 0.12, 8, 48);
  ring.rotateX(Math.PI / 2); ring.translate(cx, H - 0.1, cz);
  b.add(ring, mats.light, { ink: false });
  // The projector barrel steps down to a luminous iris. Its mounts echo
  // the clamps that support the table's matching azimuth scale.
  b.cyl(1.72, 1.41, 0.35, 24, mats.screenBody, cx, H - 0.18, cz);
  b.cyl(1.43, 1.29, 0.18, 24, mats.hullDark, cx, H - 0.4, cz);
  b.cyl(1.13, 1.04, 0.12, 24, mats.shipHullDark, cx, H - 0.53, cz);
  b.cyl(0.83, 0.71, 0.1, 24, mats.screenBody, cx, H - 0.63, cz);
  b.cyl(0.47, 0.4, 0.09, 24, mats.crystalCyan, cx, H - 0.72, cz, { ink: false });
  for (let i = 0; i < 10; i++) {
    const m = wallFrame(new THREE.Vector3(cx, 0, cz), i * Math.PI / 5);
    b.box(0.26, 0.26, 0.74, i % 2 ? mats.rust : mats.shipTeal, 0, 4.48, 1.08, { matrix: m, rotX: -0.33 });
    b.box(0.14, 0.04, 0.37, mats.lightWarm, 0, 4.32, 1.07, { matrix: m, rotX: -0.33, ink: false });
  }

  // wall ring: segment 0 faces +x and is the doorway from the hallway
  const chord = 2 * (R + T / 2) * Math.sin(seg / 2) + 0.14;
  const windowSeg = (i) => i >= 3 && i <= 9;
  for (let i = 0; i < N; i++) {
    const a = i * seg;
    const px = cx + Math.cos(a) * (R + T / 2), pz = cz + Math.sin(a) * (R + T / 2);
    const rotY = Math.PI / 2 - a; // local x along the tangent, local z radial
    const inner = wallFrame(new THREE.Vector3(cx + Math.cos(a) * R, 0, cz + Math.sin(a) * R), -Math.PI / 2 - a);
    if (i === 0) {
      const dw = HALL.z1 - HALL.z0 + 0.2, side = (chord - dw) / 2;
      sb.box(chord, H - 2.9, T, mats.wall, px, (H + 2.9) / 2, pz, { rotY });
      sb.box(side, 2.9, T, mats.wall, px + Math.sin(a) * (dw / 2 + side / 2), 1.45, pz - Math.cos(a) * (dw / 2 + side / 2), { rotY });
      sb.box(side, 2.9, T, mats.wall, px - Math.sin(a) * (dw / 2 + side / 2), 1.45, pz + Math.cos(a) * (dw / 2 + side / 2), { rotY });
      b.box(2.48, 0.68, 0.12, mats.screenBody, 0, 3.44, 0.08, { matrix: inner });
      placard(b, 'bay', 2.32, 0.56, 0, 3.44, 0.15, { matrix: inner });
      continue;
    }
    if (windowSeg(i)) {
      sb.box(chord, 1.0, T, mats.wall, px, 0.5, pz, { rotY });
      sb.box(chord, H - 3.6, T, mats.wall, px, (H + 3.6) / 2, pz, { rotY });
      b.box(chord, 0.3, 0.6, mats.frame, 0, 3.72, 0.1, { matrix: inner });
      b.box(chord, 0.3, 0.6, mats.frame, 0, 0.88, 0.1, { matrix: inner });
      b.box(chord - 0.3, 0.14, 0.7, mats.ledge, 0, 1.05, 0.35, { matrix: inner });
      b.plane(chord, 2.6, mats.glass, 0, 2.3, 0.0, { matrix: inner });
      b.box(chord, 0.35, 0.08, mats.dark, 0, 0.175, 0.04, { matrix: inner });
      b.box(chord - 0.28, 0.08, 0.09, mats.lightWarm, 0, 3.62, 0.4, { matrix: inner, ink: false });
      if (i === 5 || i === 7) {
        const pot = new THREE.Vector3(0, 1.12, 0.36).applyMatrix4(inner);
        cuttings(b, mats, pot.x, pot.y, pot.z, 173 + i);
      }
      b.box(chord - 0.36, 0.63, 0.17, mats.shipHullDark, 0, 4.25, 0.11, { matrix: inner });
      b.box(chord - 0.48, 0.09, 0.07, mats.shipTeal, 0, 4.01, 0.21, { matrix: inner });
      for (let k = -2; k <= 2; k++) {
        b.box(0.16, 0.23, 0.026, k ? mats.frame : mats.engineGlow, k * 0.28, 4.31, 0.21, { matrix: inner, ink: false });
      }
      for (const s of [-1, 1]) {
        b.box(0.23, 1.22, 0.28, mats.frame, s * 1.52, 4.36, 0.52, { matrix: inner, rotX: 0.75 });
        b.box(0.19, 2.51, 0.21, mats.shipHullDark, s * 1.68, 2.3, 0.14, { matrix: inner });
        b.box(0.89, 0.17, 0.25, mats.frame, s * 1.44, 3.32, 0.18, { matrix: inner, rotZ: -s * 0.78 });
        b.box(0.16, 0.37, 0.11, mats.shipTeal, s * 1.68, 1.32, 0.27, { matrix: inner });
      }
    } else {
      sb.box(chord, H, T, mats.wall, px, H / 2, pz, { rotY });
      b.box(chord, 0.35, 0.08, mats.dark, 0, 0.175, 0.04, { matrix: inner });
      b.box(chord, 0.3, 0.1, mats.panelDark, 0, H - 0.15, 0.05, { matrix: inner });
      b.box(chord - 0.18, 0.91, 0.18, mats.shipHullDark, 0, 0.8, 0.08, { matrix: inner });
      b.box(chord - 0.24, 0.085, 0.23, mats.shipTeal, 0, 1.24, 0.12, { matrix: inner });
      if (i === 1 || i === 11) {
        placard(b, i === 1 ? 'listen' : 'serath', 1.82, 2.44, 0, 2.78, 0.02, { matrix: inner });
      } else {
        const key = i === 2 ? 'bayWeather' : 'bayVehicles';
        screen(b, mats, r, { matrix: inner }, 0, 2.5, 2.24, 1.35, i % 3, screens?.[key]?.material);
      }
    }
    // mullion posts at segment boundaries
    const ba = a + seg / 2;
    sb.cyl(0.14, 0.14, H, 10, mats.frame, cx + Math.cos(ba) * (R + 0.05), H / 2, cz + Math.sin(ba) * (R + 0.05));
  }

  // benches under the windows
  for (const i of [4, 6, 8]) {
    const a = i * seg;
    const bx = cx + Math.cos(a) * (R - 0.6), bz = cz + Math.sin(a) * (R - 0.6);
    const rear = new THREE.Vector3(cx + Math.cos(a) * (R - 0.27), 0, cz + Math.sin(a) * (R - 0.27));
    banquette(b, mats, wallFrame(rear, -Math.PI / 2 - a));
    obstacles.push({ x: bx, z: bz, r: 1.1, y0: -0.5, y1: H });
  }

  // holo table
  b.cyl(1.0, 1.2, 0.9, 20, mats.screenBody, cx, 0.45, cz, { angle: 60 });
  // A calibrated azimuth scale circles the projector. Its five long marks
  // repeat the five voices on the field office print.
  for (let i = 0; i < 40; i++) {
    const a = i * Math.PI / 20, major = i % 8 === 0;
    const frame = wallFrame(new THREE.Vector3(cx, 0, cz), a);
    b.box(major ? 0.12 : 0.04, 0.016, major ? 0.32 : 0.14, major ? mats.engineGlow : mats.light, 0, 0.016, 1.73, { matrix: frame, ink: false });
    if (i % 4 === 0) {
      b.box(0.32, 0.58, 0.16, mats.shipHullDark, 0, 0.48, 1.11, { matrix: frame, rotX: -0.21 });
      b.box(0.17, 0.4, 0.05, major ? mats.shipTeal : mats.rust, 0, 0.48, 1.2, { matrix: frame, rotX: -0.21, ink: false });
    }
  }
  for (const [radius, y, material] of [[1.24, 0.11, mats.crystalCyan], [1.14, 0.79, mats.crystalCyan], [1.32, 4.58, mats.engineGlow]]) {
    const trim = new THREE.TorusGeometry(radius, 0.035, 6, 40);
    b.add(trim.rotateX(Math.PI / 2).translate(cx, y, cz), material, { ink: false });
  }
  b.cyl(1.35, 1.35, 0.1, 24, mats.ledge, cx, 0.95, cz, { angle: 60 });
  b.cyl(1.15, 1.15, 0.03, 24, mats.crystalCyan, cx, 1.02, cz, { ink: false, angle: 60 });
  b.cyl(1.08, 1.08, 0.03, 24, mats.screenBody, cx, 1.03, cz, { ink: false });
  obstacles.push({ x: cx, z: cz, r: 1.4, y0: -0.5, y1: H });

  // The surface is built after the station. Populate the first holo mode
  // once the terrain is baked, without duplicating its generation here.
  const holo = new THREE.Group(), survey = new THREE.Group();
  holo.add(survey);
  const setSurface = (world) => projectSurvey(survey, world);
  holo.position.set(cx, 1.05, cz);
  holo.traverse((o) => o.layers.set(1));
  scene.add(holo);

  // transit pad on the solid-wall side, 3.6 m from centre, clear of holo table, benches, and doorway
  const padAngle = -Math.PI / 3;
  const px = cx + Math.cos(padAngle) * 3.6;
  const pz = cz + Math.sin(padAngle) * 3.6;
  const ped = transitPad(b, mats, px, pz, padAngle, {
    ringMat: mats.crystalCyan,
    accentMat: mats.panelDark,
    screenVariant: 2,
    screenMat: screens?.transit?.material || null,
  });
  obstacles.push({ x: ped.x, z: ped.z, r: 0.45, y0: -0.5, y1: H });
  // Seen across the pod from the hallway. The transit pedestal stays below.
  const transit = wallFrame(new THREE.Vector3(px, 0, pz), -padAngle);
  b.box(2.1, 0.58, 0.14, mats.screenBody, 0, 3.48, 0, { matrix: transit });
  placard(b, 'transit', 1.94, 0.47, 0, 3.48, 0.08, { matrix: transit });
  for (const u of [-0.89, 0.89]) b.box(0.05, 1.3, 0.05, mats.frame, u, 4.36, 0, { matrix: transit });

  for (const dx of [-2.6, 2.6]) {
    if (lightPool) {
      lightPool.register({
        position: [cx + dx, H - 0.5, cz],
        color: 0xe8f2ff,
        intensity: 14,
        distance: 14,
        decay: 2,
        priority: 2,
        group: lights,
      });
    } else {
      const l = new THREE.PointLight(0xe8f2ff, 14, 14, 2);
      l.position.set(cx + dx, H - 0.5, cz);
      lights.add(l);
    }
  }
  if (lightPool) {
    lightPool.register({
      position: [cx, 1.6, cz],
      color: 0x7fe3c8,
      intensity: 4,
      distance: 6,
      decay: 2,
      priority: 2,
      group: lights,
    });
  } else {
    const glow = new THREE.PointLight(0x7fe3c8, 4, 6, 2);
    glow.position.set(cx, 1.6, cz);
    lights.add(glow);
  }

  return { obstacles, holo, setSurface, allowed: { x: cx, z: cz, r: R - 0.55 }, pad: { x: px, z: pz, r: 1.5 } };
}
