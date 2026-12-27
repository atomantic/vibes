import * as THREE from 'three';

// A wall is described in local space: x = u along the wall, y = v up,
// z = outward normal into the room. `matrix` maps local to world.
export function wallFrame(position, rotY) {
  const m = new THREE.Matrix4().makeRotationY(rotY);
  m.setPosition(position.x, position.y, position.z);
  return m;
}

function blocked(wall, u0, u1, v0, v1) {
  if (u0 < wall.uMin || u1 > wall.uMax || v0 < wall.vMin || v1 > wall.vMax) return true;
  for (const [a, b, c, d] of wall.exclude || []) {
    if (u1 > a && u0 < b && v1 > c && v0 < d) return true;
  }
  return false;
}

export function plate(b, mats, r, wall, u, v, w, h) {
  const d = r.range(0.05, 0.12);
  b.box(w, h, d, r.chance(0.6) ? mats.wall2 : mats.wall, u, v, d / 2, { matrix: wall.matrix });
  if (r.chance(0.5)) {
    const iw = w * r.range(0.4, 0.8), ih = h * r.range(0.4, 0.8);
    b.box(iw, ih, 0.04, r.chance(0.5) ? mats.panelDark : mats.wall2, u + r.range(-0.1, 0.1), v + r.range(-0.1, 0.1), d + 0.02, { matrix: wall.matrix });
  }
  if (r.chance(0.4)) {
    // bolts
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      b.cyl(0.03, 0.03, 0.03, 6, mats.frame, u + sx * (w / 2 - 0.08), v + sy * (h / 2 - 0.08), d + 0.015, { matrix: wall.matrix, rotX: Math.PI / 2, ink: false });
    }
  }
}

export function screen(b, mats, r, wall, u, v, w, h, variant = r.int(0, 2), screenMat = null) {
  const d = 0.14;
  b.box(w, h, d, mats.screenBody, u, v, d / 2, { matrix: wall.matrix });
  b.plane(w - 0.12, h - 0.12, screenMat || mats.screens[variant % mats.screens.length], u, v, d + 0.004, { matrix: wall.matrix });
  // bracket below
  b.box(w * 0.5, 0.08, 0.2, mats.frame, u, v - h / 2 - 0.05, 0.1, { matrix: wall.matrix });
}

export function pipeV(b, mats, r, wall, u, v, len) {
  const rad = r.range(0.05, 0.1);
  b.cyl(rad, rad, len, 10, mats.pipe, u, v, rad + 0.06, { matrix: wall.matrix });
  const n = Math.max(2, Math.round(len / 1.2));
  for (let i = 0; i < n; i++) {
    const vv = v - len / 2 + (i + 0.5) * (len / n);
    b.box(rad * 2.8, 0.12, rad + 0.1, mats.frame, u, vv, (rad + 0.1) / 2, { matrix: wall.matrix });
  }
}

export function pipeH(b, mats, r, wall, u, v, len) {
  const rad = r.range(0.05, 0.09);
  b.cyl(rad, rad, len, 10, mats.pipe, u, v, rad + 0.06, { matrix: wall.matrix, rotZ: Math.PI / 2 });
  const n = Math.max(2, Math.round(len / 1.4));
  for (let i = 0; i < n; i++) {
    const uu = u - len / 2 + (i + 0.5) * (len / n);
    b.box(0.12, rad * 2.8, rad + 0.1, mats.frame, uu, v, (rad + 0.1) / 2, { matrix: wall.matrix });
  }
}

export function vent(b, mats, wall, u, v, w, h) {
  b.box(w, h, 0.1, mats.panelDark, u, v, 0.05, { matrix: wall.matrix });
  const slats = Math.max(3, Math.round(h / 0.1));
  for (let i = 0; i < slats; i++) {
    const vv = v - h / 2 + (i + 0.5) * (h / slats);
    b.box(w - 0.1, h / slats * 0.5, 0.04, mats.frame, u, vv, 0.12, { matrix: wall.matrix, ink: false });
  }
}

export function conduit(b, mats, r, wall, u, v) {
  const s = r.range(0.25, 0.45);
  b.box(s, s, 0.25, mats.wall2, u, v, 0.125, { matrix: wall.matrix });
  const lamp = r.chance(0.3) ? mats.redLamp : r.chance(0.5) ? mats.lightWarm : mats.light;
  b.box(0.06, 0.06, 0.03, lamp, u + s / 2 - 0.08, v + s / 2 - 0.08, 0.265, { matrix: wall.matrix, ink: false });
  if (r.chance(0.6)) {
    const len = r.range(0.4, 1.2);
    b.cyl(0.03, 0.03, len, 8, mats.pipe, u, v - s / 2 - len / 2, 0.08, { matrix: wall.matrix, ink: false });
  }
}

export function stripes(b, mats, wall, u, v, w) {
  b.box(w, 0.1, 0.02, mats.stripes, u, v, 0.01, { matrix: wall.matrix, ink: false });
}

// Glowing 1.2 m transit pad ring with an adjacent pedestal console facing the pad.
// Returns the console world/local (x, z) so callers can register its obstacle.
export function transitPad(b, mats, x, z, consoleAngle, { ringMat = mats.crystalCyan, accentMat = mats.panelDark, screenVariant = 2, screenMat = null } = {}) {
  b.cyl(1.36, 1.42, 0.04, 32, accentMat, x, 0.02, z, { angle: 60 });
  b.cyl(1.12, 1.12, 0.02, 32, mats.dark, x, 0.045, z, { ink: false, angle: 60 });
  const ring = new THREE.TorusGeometry(1.2, 0.055, 8, 48);
  ring.rotateX(Math.PI / 2);
  ring.translate(x, 0.05, z);
  b.add(ring, ringMat, { ink: false });

  const dist = 1.45;
  const cx = x + Math.cos(consoleAngle) * dist;
  const cz = z + Math.sin(consoleAngle) * dist;
  const m = wallFrame(new THREE.Vector3(cx, 0, cz), Math.atan2(x - cx, z - cz));
  b.cyl(0.14, 0.22, 1.05, 10, mats.frame, 0, 0.525, 0, { matrix: m });
  b.box(0.68, 0.44, 0.14, mats.screenBody, 0, 1.2, 0.02, { matrix: m, rotX: -0.45 });
  b.plane(0.56, 0.34, screenMat || mats.screens[screenVariant % mats.screens.length], 0, 1.23, 0.09, { matrix: m, rotX: -0.45 });
  b.box(0.24, 0.05, 0.05, ringMat, 0, 0.96, 0.1, { matrix: m, ink: false });
  return { x: cx, z: cz };
}

export function decorateWall(b, mats, r, wall, { density = 0.72, cell = 1.25 } = {}) {
  // Each placed item claims its footprint (plus a small gap) so jittered
  // neighbours never overlap one another, e.g. a pipe crossing a screen.
  wall.exclude = wall.exclude || [];
  const take = (u0, u1, v0, v1) => wall.exclude.push([u0 - 0.05, u1 + 0.05, v0 - 0.05, v1 + 0.05]);
  for (let u = wall.uMin + cell / 2; u < wall.uMax; u += cell) {
    for (let v = wall.vMin + cell / 2; v < wall.vMax; v += cell) {
      if (!r.chance(density)) continue;
      const uu = u + r.range(-0.2, 0.2), vv = v + r.range(-0.2, 0.2);
      const t = r.next();
      if (t < 0.34) {
        const w = r.range(0.5, cell * 0.95), h = r.range(0.35, cell * 0.9);
        if (blocked(wall, uu - w / 2, uu + w / 2, vv - h / 2, vv + h / 2)) continue;
        plate(b, mats, r, wall, uu, vv, w, h);
        take(uu - w / 2, uu + w / 2, vv - h / 2, vv + h / 2);
      } else if (t < 0.46) {
        const w = r.range(0.7, 1.1), h = r.range(0.5, 0.8);
        if (blocked(wall, uu - w / 2, uu + w / 2, vv - h / 2 - 0.1, vv + h / 2)) continue;
        screen(b, mats, r, wall, uu, vv, w, h);
        take(uu - w / 2, uu + w / 2, vv - h / 2 - 0.1, vv + h / 2);
      } else if (t < 0.58) {
        const len = r.range(1.0, 2.6);
        if (blocked(wall, uu - 0.15, uu + 0.15, vv - len / 2, vv + len / 2)) continue;
        pipeV(b, mats, r, wall, uu, vv, len);
        take(uu - 0.15, uu + 0.15, vv - len / 2, vv + len / 2);
      } else if (t < 0.68) {
        const len = r.range(1.0, 2.4);
        if (blocked(wall, uu - len / 2, uu + len / 2, vv - 0.15, vv + 0.15)) continue;
        pipeH(b, mats, r, wall, uu, vv, len);
        take(uu - len / 2, uu + len / 2, vv - 0.15, vv + 0.15);
      } else if (t < 0.8) {
        const w = r.range(0.5, 0.9), h = r.range(0.3, 0.6);
        if (blocked(wall, uu - w / 2, uu + w / 2, vv - h / 2, vv + h / 2)) continue;
        vent(b, mats, wall, uu, vv, w, h);
        take(uu - w / 2, uu + w / 2, vv - h / 2, vv + h / 2);
      } else if (t < 0.93) {
        if (blocked(wall, uu - 0.25, uu + 0.25, vv - 0.9, vv + 0.25)) continue;
        conduit(b, mats, r, wall, uu, vv);
        take(uu - 0.25, uu + 0.25, vv - 0.9, vv + 0.25);
      } else {
        const w = r.range(0.4, 1.0);
        if (blocked(wall, uu - w / 2, uu + w / 2, vv - 0.05, vv + 0.05)) continue;
        stripes(b, mats, wall, uu, vv, w);
        take(uu - w / 2, uu + w / 2, vv - 0.05, vv + 0.05);
      }
    }
  }
}
