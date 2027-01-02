// The animals of Serath. Three species share the plains, and each carries one
// third of the song that calls the Leviathan (src/leviathan.js):
//   Striders   a herd of sculpted bioluminescent alien megafauna with two-part
//              S-curve necks, articulated jaws & vocal throat sacs, continuous
//              backlit dorsal sails, 4-segment counterbalancing tails, muscular
//              capped 2-bone legs and terrain-aligned 3-toed feet.
//   Skyrays    a flock of sculpted sky-mantas with GPU-driven sinusoidal wing
//              and whip-tail undulation, glowing wingtips and graceful banking.
//   Glimmers   expressive meadow fox-sprites with articulated swiveling leaf-
//              ears, wagging lantern tails, crouching hind legs and head-tilts.
// Each species stays within a small instanced draw budget and zero runtime deps.
import * as THREE from 'three';
import { mergeGeometries } from './builder.js';
import { rng, clamp, damp, lerp, noise2 } from './util.js';
import { WildlifeHull } from './wildlifeHull.js';
import { SONGS } from './worldData.js';
import { LAGOON } from './fieldCore.js';

const UP = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const STRIDER_CALL_COL = new THREE.Color(0xd0fff4);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _s = new THREE.Vector3();
const _d = new THREE.Vector3(), _f = new THREE.Vector3(), _knee = new THREE.Vector3(), _nrm = new THREE.Vector3(), _sh = new THREE.Vector3();
const _e = new THREE.Euler();
const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();
const FAR_STEP = 1 / 15 - 1e-4;
const OFF_STEP = 1 / 6 - 1e-4;
const MAX_STEP_DT = 0.25;

const angleTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

// Bakes a colour per vertex from its position, then drops uv so parts merge.
export function paint(g, colorAt) {
  if (g.index) g = g.toNonIndexed();
  g.deleteAttribute('uv');
  const p = g.attributes.position, out = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    colorAt(c, p.getX(i), p.getY(i), p.getZ(i));
    out[i * 3] = c.r; out[i * 3 + 1] = c.g; out[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(out, 3));
  return g;
}

export function merge(list) {
  const norm = list.map((x) => {
    const g = x.index ? x.toNonIndexed() : x;
    g.deleteAttribute('uv');
    return g;
  });
  const g = mergeGeometries(norm);
  for (const x of list) x.dispose();
  for (const x of norm) if (!list.includes(x)) x.dispose();
  return g;
}

// A swept tube: `at(t)` gives { x, y, z, w, h, keel?, ridge?, pinch? } along the sweep.
// Supports anatomical cross-sections: narrower arched spine ridge on top, deep chest
// keel underneath, and sculpted flank fullness.
function tube(at, rings, sides) {
  const pos = [], idx = [];
  for (let i = 0; i <= rings; i++) {
    const k = at(i / rings);
    const keel = k.keel ?? 0;
    const ridge = k.ridge ?? 0;
    const pinch = k.pinch ?? 0;
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      const sa = Math.sin(a), ca = Math.cos(a);
      // Narrow dorsal ridge when sa > 0, fuller chest keel when sa < 0
      const wMod = 1 - pinch * Math.max(0, sa) * 0.35 + keel * Math.max(0, -sa) * 0.14;
      const yMod = sa > 0 ? sa * k.h * (1 + ridge * sa * sa) : sa * k.h * (1 + keel * sa * sa);
      pos.push(k.x, k.y + yMod, k.z + ca * k.w * wMod);
    }
  }
  // A snout grows toward +X but a plume grows toward -X. The winding
  // follows the sweep so the far cheek never shows through the skull.
  const forward = pos[rings * sides * 3] > pos[0];
  const face = (a, b, c) => forward ? idx.push(a, c, b) : idx.push(a, b, c);
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j, b = i * sides + ((j + 1) % sides), c = a + sides, d = b + sides;
      face(a, b, c);
      face(b, d, c);
    }
  }
  const end = rings * sides;
  for (let j = 1; j < sides - 1; j++) {
    face(0, j + 1, j);
    face(end, end + j, end + j + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Oblate colour inlays share their parent's mesh, including the moving
// shadows and ink. Keep their back halves seated beneath the skin.
function inlay(color, x, y, z, w, h, d, tilt = 0, yaw = 0, sides = 8) {
  const g = new THREE.SphereGeometry(1, sides, sides < 8 ? 4 : 5);
  g.scale(w, h, d).rotateZ(tilt).rotateY(yaw).translate(x, y, z);
  return paint(g, (c) => c.set(color));
}

// Sculpted vertical limb along +y (0..1) with organic muscle bulge and taper.
function sculptedLimb(profile, rings, sides) {
  const pos = [], idx = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const { rx, rz, ox = 0, oz = 0 } = profile(t);
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      pos.push(ox + Math.cos(a) * rx, t, oz + Math.sin(a) * rz);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j, b = i * sides + ((j + 1) % sides), c = a + sides, d = b + sides;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const limb = g.toNonIndexed();
  limb.userData.ringSides = sides;
  return limb;
}

function instanced(group, geometry, material, count, { shadow = true, layer = 0 } = {}) {
  const m = new THREE.InstancedMesh(geometry, material, count);
  m.frustumCulled = false;
  m.castShadow = m.receiveShadow = shadow;
  m.layers.set(layer);
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < count; i++) m.setMatrixAt(i, ZERO);
  group.add(m);
  return m;
}

// All of a species' moving parts share one conservative world-space sphere.
// Three tests it separately for the view and the shadow camera, so turning
// away never makes an animal's shadow disappear. A lower tessellation of
// the same rig keeps gait, wing phase and every glowing mark at a distance.
class WildlifeDetail {
  constructor(species, distant, reach, margin) {
    this.species = species;
    this.reach = reach;
    this.margin = margin;
    this.box = new THREE.Box3();
    this.bound = new THREE.Sphere();
    this.far = false;
    this.parts = Object.entries(distant).map(([name, low]) => {
      const mesh = species[name];
      mesh.frustumCulled = true;
      mesh.boundingSphere = this.bound;
      return { mesh, high: mesh.geometry, low };
    });
  }

  update(eye, zoom) {
    this.box.makeEmpty();
    let nearest = Infinity;
    for (const m of this.species.members) {
      this.box.expandByPoint(m.pos);
      nearest = Math.min(nearest, m.pos.distanceToSquared(eye));
    }
    this.box.getBoundingSphere(this.bound);
    this.bound.radius += this.margin;
    // Hysteresis keeps the silhouette steady when hovering near a boundary.
    const far = nearest > (this.reach * zoom * (this.far ? 0.9 : 1)) ** 2;
    if (far === this.far) return;
    this.far = far;
    for (const part of this.parts) part.mesh.geometry = far ? part.low : part.high;
  }
}

// Lays a unit segment (0..1 along +y) from p to q, oriented around forward reference `ref`.
function setSegment(mesh, i, p, q, rx, rz = rx, ref = null) {
  _c.subVectors(q, p);
  const len = _c.length() || 0.001;
  _c.divideScalar(len);
  if (ref) {
    // Build orthonormal frame with +y = segment axis, +x aligned to ref
    _f.copy(ref).addScaledVector(_c, -ref.dot(_c));
    if (_f.lengthSq() > 1e-6) {
      _f.normalize();
      _d.crossVectors(_f, _c).normalize();
      _m.makeBasis(_f, _c, _d);
      _q.setFromRotationMatrix(_m);
    } else {
      _q.setFromUnitVectors(UP, _c);
    }
  } else {
    _q.setFromUnitVectors(UP, _c);
  }
  mesh.setMatrixAt(i, _m.compose(p, _q, _s.set(rx, len, rz)));
}

// ---------------------------------------------------------------- Striders
// A deep, muscular chest under a continuous sail. The curved neck carries
// a hinged jaw and inflatable throat sac. The tail balances the gait.

const HIP = 8.3;     // proud columnar dinosaur stance with natural athletic bend
const THIGH = 4.52, SHIN = 4.42;
const HIPS = [[2.7, 1.18], [2.7, -1.18], [-2.55, 1.12], [-2.55, -1.12]];
const HERD = [ // scale, place behind the leader, place to its side, calf flag
  { s: 1.15, back: 0, side: 0, calf: false },
  { s: 0.98, back: 17, side: 11, calf: false },
  { s: 1.04, back: 24, side: -13, calf: false },
  { s: 0.56, back: 12, side: -3.5, calf: true },
  { s: 0.48, back: 23, side: 4, calf: true },
];
// Graze on the open flats visible from Kestrel, then round the lagoon.
// The followers fan out 13 m either side and need room to clear the grove.
const ROUND = [
  [-34, -112], [-30, -43], [-83, 0], [-141, -8], [-198, -78],
  [-206, -152], [-150, -214], [-78, -246], [-4, -222], [34, -168],
];
const DUST_MAX = 24;
const PLAINS_BOUNDS = { minX: -236, maxX: 196, minZ: -256, maxZ: 56, cx: -70, cz: -120 };

function striderGeometry(far = false) {
  const deep = new THREE.Color(0x3a2d6e);
  const back = new THREE.Color(0x5a4799);
  const flank = new THREE.Color(0x9a7ec9);
  const belly = new THREE.Color(0xf4dce9);
  const stripe = new THREE.Color(0x2d2257);
  const sailBase = new THREE.Color(0x6e439c);
  const sailMid = new THREE.Color(0xe074b4);
  const sailTip = new THREE.Color(0xffc9dc);
  const hornBase = new THREE.Color(0x523f82);
  const hornTip = new THREE.Color(0xfff1f5);
  const clawCol = new THREE.Color(0x2b214a);

  // Cavity-shaded organic skin shader baked into vertex colors
  const skin = (lo, hi) => (c, x, y, z) => {
    const v = clamp((y - lo) / (hi - lo), 0, 1);
    c.copy(belly).lerp(flank, clamp(v * 2.1, 0, 1)).lerp(back, clamp(v * 2.0 - 0.72, 0, 1)).lerp(deep, clamp(v * 3.0 - 2.1, 0, 0.7));
    // Tiger-dinosaur dorsal bands along x with organic noise modulation
    const bandWave = Math.sin(x * 1.9 + noise2(x * 0.7 + 9, z * 0.7 + 4) * 2.2);
    if (bandWave > 0.42 && v > 0.36) c.lerp(stripe, 0.52 * clamp((v - 0.36) * 2.5, 0, 1));
    // Subtle underside AO
    if (v < 0.25) c.multiplyScalar(0.86 + v * 0.56);
  };

  // --- Sculpted Torso: smooth organic chest keel, arched scapula hump, tucked waist, flared pelvis
  const profile = (t) => {
    const x = lerp(-4.5, 4.7, t);
    const chest = Math.exp(-(((t - 0.74) / 0.24) ** 2));
    const pelvis = Math.exp(-(((t - 0.22) / 0.22) ** 2));
    const taper = Math.pow(Math.sin(Math.PI * clamp(t * 0.94 + 0.03, 0, 1)), 0.52);
    const w = 0.28 + taper * (1.35 + chest * 0.58 + pelvis * 0.44);
    const h = 0.28 + taper * (1.32 + chest * 0.85 + pelvis * 0.42);
    const y = -0.25 + chest * 0.52 + pelvis * 0.12 - (1 - taper) * 0.25;
    return { x, y, z: 0, w, h, keel: chest * 0.24, ridge: 0.22, pinch: 0.36 };
  };
  const trunk = tube(profile, far ? 12 : 28, far ? 10 : 20);

  const parts = [paint(trunk, skin(-2.1, 2.5))];

  // Continuous scalloped neural-spine dorsal sail (bony rib struts + sculpted translucent-look web)
  const sailN = far ? 14 : 42;
  const sailPos = [], sailIdx = [];
  const sailSpine = (u) => {
    const x = lerp(3.4, -3.4, u);
    const arch = Math.sin(Math.PI * Math.pow(u, 0.85));
    const scallop = 0.84 + 0.16 * Math.abs(Math.cos(u * Math.PI * 7));
    const baseY = 1.15 + Math.exp(-(((u - 0.18) / 0.25) ** 2)) * 0.65 - u * 0.45;
    const tipH = (0.7 + arch * 2.65) * scallop;
    return { x, baseY, tipY: baseY + tipH, lean: -0.45 - u * 0.35 };
  };
  for (let i = 0; i <= sailN; i++) {
    const s = sailSpine(i / sailN);
    // 4-point diamond ribbon cross-section (thick base, razor crest)
    sailPos.push(
      s.x, s.baseY, 0.16,
      s.x + s.lean * 0.5, (s.baseY + s.tipY) * 0.52, 0.08,
      s.x + s.lean, s.tipY, 0,
      s.x + s.lean * 0.5, (s.baseY + s.tipY) * 0.52, -0.08,
      s.x, s.baseY, -0.16,
    );
  }
  for (let i = 0; i < sailN; i++) {
    const a = i * 5, b = (i + 1) * 5;
    for (let k = 0; k < 4; k++) sailIdx.push(a + k, a + k + 1, b + k, b + k, a + k + 1, b + k + 1);
  }
  const sailGeo = new THREE.BufferGeometry();
  sailGeo.setAttribute('position', new THREE.Float32BufferAttribute(sailPos, 3));
  sailGeo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((sailPos.length / 3) * 2), 2));
  sailGeo.setIndex(sailIdx);
  sailGeo.computeVertexNormals();
  parts.push(paint(sailGeo, (c, _x, y) => {
    const u = clamp((y - 1.2) / 3.2, 0, 1);
    c.copy(sailBase).lerp(sailMid, clamp(u * 1.6, 0, 1)).lerp(sailTip, clamp(u * 2.2 - 1.1, 0, 1));
  }));

  // 8 bony dorsal fin spines embedded cleanly through the sail
  for (let i = 0; i < 8; i++) {
    const u = i / 7;
    const s = sailSpine(u);
    const len = Math.hypot(s.lean, s.tipY - s.baseY) + 0.25;
    const sp = new THREE.CylinderGeometry(0.035, 0.13, len, 6);
    sp.translate(0, len * 0.5, 0);
    sp.rotateZ(-Math.atan2(s.lean, s.tipY - s.baseY));
    sp.translate(s.x, s.baseY - 0.1, 0);
    parts.push(paint(sp, (c, _x, y) => c.copy(hornBase).lerp(hornTip, clamp((y - 1.4) / 2.4, 0, 1))));
  }
  // Lantern spots nest in dark, backward-leaning quills. Follow the same
  // section used to loft the trunk, including its raised shoulder.
  const lamps = [];
  for (let i = 0; i < 8; i++) {
    const u = i / 7;
    const p = profile(lerp(0.84, 0.17, u));
    const x = p.x, y = p.y + 0.22;
    const yaw = (profile((x + 4.64) / 9.2).w - p.w) / 0.14;
    for (const sd of [1, -1]) {
      const z = sd * (p.w - 0.05);
      const strip = new THREE.SphereGeometry(1, far ? 4 : 6, far ? 3 : 4);
      strip.scale(0.094, 0.212, 0.094).rotateZ(0.42).rotateY(-sd * yaw).translate(x, y, z + sd * 0.066);
      lamps.push(strip);
      if (!far) {
        parts.push(inlay(stripe, x - 0.055, y + 0.12, z - sd * 0.05, 0.185, 0.48, 0.14, 0.42, -sd * yaw, 7));
        parts.push(inlay(0xffb792, x + 0.17, y - 0.4, z + sd * yaw * 0.17, 0.065, 0.09, 0.075, 0.4, 0, 5));
      }
    }
    // Luminous tip bead on each dorsal spine
    const s = sailSpine(u);
    const bead = new THREE.OctahedronGeometry(0.13, 0);
    bead.translate(s.x + s.lean, s.tipY + 0.05, 0);
    lamps.push(bead);
  }
  const body = merge(parts);

  // A bowed nape and overlapping tapers continue the S-curve at the joint.
  const neckSegGeo = paint(
    sculptedLimb((t) => {
      const w = lerp(1.08, 0.8, t);
      const d = lerp(1.25, 0.88, t);
      return { rx: d, rz: w, ox: -0.28 * Math.sin(Math.PI * t) };
    }, far ? 3 : 12, far ? 7 : 16).scale(1, 1.18, 1).translate(0, -0.09, 0),
    (c, x, y) => {
      const v = clamp((x + 0.28 * Math.sin(Math.PI * y)) * 0.5 + 0.5, 0, 1);
      c.copy(deep).lerp(flank, clamp(v * 1.75, 0, 1)).lerp(belly, clamp(v * 3.6 - 2.1, 0, 1));
      if (Math.cos((y - x * 0.16) * 16) > 0.22 && v < 0.68) c.lerp(stripe, 0.72);
      if (v < 0.07) c.lerp(sailMid, 0.68);
    },
  );

  // --- Sculpted Alien Dinosaur Head (pivoted at atlas/neck base; +x forward)
  const cranium = tube((t) => {
    const x = lerp(-0.55, 2.95, t);
    const brow = Math.exp(-(((t - 0.34) / 0.18) ** 2));
    const snout = Math.exp(-(((t - 0.78) / 0.22) ** 2));
    const end = Math.sin(Math.PI * clamp(t * 0.96 + 0.02, 0, 1));
    const w = 0.14 + end * (0.48 + brow * 0.34) + 0.11 * snout;
    const h = 0.12 + end * (0.42 + brow * 0.26) + snout * 0.06;
    const y = 0.15 + brow * 0.22 - t * 0.35 + 0.12 * snout;
    return { x, y, z: 0, w, h, ridge: 0.24, pinch: 0.36 };
  }, far ? 9 : 20, far ? 8 : 16);

  // Sweeping twin cranial frill crest behind brow
  const frillParts = [], irises = [];
  for (const sd of [1, -1]) {
    // Recurved ridged alien horns sweeping back & gracefully upward
    const horn = tube((t) => ({
      x: 0.35 - t * 2.55,
      y: 0.58 + t * 2.75 - t * t * 2.8 + t ** 3 * 1.65,
      z: sd * (0.34 + t * 1.18 - t * t * 0.22),
      w: lerp(0.22, 0.03, t) * (1 + 0.12 * Math.sin(t * 28)),
      h: lerp(0.26, 0.03, t) * (1 + 0.12 * Math.sin(t * 28)),
    }), far ? 4 : 12, far ? 4 : 8);
    frillParts.push(paint(horn, (c, x, y) => {
      c.copy(hornBase).lerp(hornTip, clamp((y - 0.5) / 1.8, 0, 1));
      if (x < -0.62 && x > -0.83) c.set(0xffac69);
    }));
    // Eyes nest in a dark sweeping mask. Origin at lid height lets both
    // pupils close along the same horizontal line without a separate rig.
    frillParts.push(inlay(0x2b1945, 0.72, 0.255, sd * 0.86, 0.39, 0.235, 0.11, 0.12, sd * 0.11));
    irises.push(inlay(0xffffff, 0.76, 0, sd * 0.945, 0.177, 0.154, 0.083, 0.04, sd * 0.17, far ? 5 : 10));
    if (far) continue;
    irises.push(
      inlay(0x221b39, 0.79, 0, sd * 1.014, 0.061, 0.114, 0.032, 0, sd * 0.24),
      inlay(0xffffff, 0.84, 0.047, sd * 1.036, 0.034, 0.034, 0.019),
    );

    // Cheek/jaw crest spur
    const spur = tube((t) => ({
      x: 0.15 - t * 1.1,
      y: -0.05 + t * 0.18,
      z: sd * (0.58 + t * 0.52),
      w: lerp(0.14, 0.02, t),
      h: lerp(0.18, 0.02, t),
    }), 6, 6);
    frillParts.push(paint(spur, (c, _x, y) => c.copy(sailBase).lerp(sailMid, clamp((y + 0.2) * 2.2, 0, 1))));

    // Ivory brow, ochre cheek and smoke-coloured nares.
    frillParts.push(
      inlay(0xffdab5, 0.65, 0.475, sd * 0.803, 0.44, 0.076, 0.138, 0.03, -sd * 0.04),
      inlay(0xf78570, 0.53, -0.015, sd * 0.777, 0.326, 0.068, 0.12, -0.23, -sd * 0.24),
      inlay(0x321d4f, 2.39, 0.052, sd * 0.441, 0.136, 0.064, 0.07, 0.23, sd * 0.65),
    );
    for (let k = 0; k < 3; k++) {
      frillParts.push(inlay(0xffe392, 1.03 + k * 0.138, 0.155 - k * 0.045, sd * (0.849 - k * 0.07), 0.048, 0.047, 0.067, 0, 0, 6));
    }
  }

  // Swept dorsal crest plume along crown
  const crown = new THREE.ConeGeometry(0.32, 1.55, 5);
  crown.scale(1.2, 1, 0.22);
  crown.rotateZ(0.78);
  crown.translate(-0.52, 0.85, 0);
  frillParts.push(paint(crown, (c, _x, y) => c.copy(sailBase).lerp(sailTip, clamp((y - 0.3) / 1.3, 0, 1))));

  const faceSkin = skin(-0.5, 0.85);
  const head = merge([paint(cranium, (c, x, y, z) => {
    faceSkin(c, x, y, z);
    if (x > 2.45) c.lerp(hornBase, 0.8);
    else if (x > 1.25 && y > 0.04) c.lerp(sailMid, 0.64);
    else if (y < -0.17 && x < 2.45) c.copy(belly);
  }), ...frillParts]);

  // Separate hinged lower jaw (pivots open when calling!)
  const jawGeo = paint(
    tube((t) => {
      const x = lerp(0.0, 2.78, t);
      const f = Math.sin(Math.PI * clamp(t * 0.94 + 0.03, 0, 1));
      return { x, y: -0.22 - t * 0.16, z: 0, w: 0.14 + f * 0.44, h: 0.08 + f * 0.22 };
    }, far ? 4 : 10, far ? 5 : 10),
    skin(-0.6, 0.2),
  );

  // Inflatable bioluminescent vocal throat sac (scales up & glows during calls!)
  const sacGeo = new THREE.SphereGeometry(0.55, far ? 6 : 12, far ? 4 : 9);
  sacGeo.scale(1.35, 0.95, 0.82);

  // Luminous eyes (layer 1 -> glows cleanly without ink outline)
  const eyes = merge(irises);

  // --- Articulated 4-segment counterbalancing tail unit (0..1 along +y)
  const tailSegGeo = paint(
    sculptedLimb((t) => ({
      rx: lerp(1.0, 0.68, t),
      rz: lerp(0.82, 0.56, t),
    }), far ? 2 : 6, far ? 5 : 10).scale(1, 1.16, 1).translate(0, -0.08, 0),
    (c, x) => {
      const v = clamp(x * 0.5 + 0.5, 0, 1);
      c.copy(belly).lerp(flank, clamp(v * 1.8, 0, 1)).lerp(back, clamp(v * 2 - 0.9, 0, 1));
    },
  );
  // Glowing lantern-vane fin at the tail tip (layer 1)
  const tailLanternGeo = new THREE.OctahedronGeometry(0.32, 1);
  tailLanternGeo.scale(1.5, 0.7, 0.45);

  // A dark band breaks across the shins above the pale ankle scutes.
  const legSkin = (c, x, y) => {
    const v = clamp(x * 0.45 + 0.55, 0, 1);
    c.copy(flank).lerp(back, v * 0.65).lerp(deep, clamp((1 - y) * 0.45, 0, 0.45));
  };
  const thighGeo = paint(
    sculptedLimb((t) => {
      const rootTaper = t < 0.16 ? lerp(0.58, 1.0, t / 0.16) : 1.0;
      const quad = Math.sin(Math.PI * Math.pow(t, 0.72));
      return {
        rx: (lerp(1.02, 0.52, t) + quad * 0.28) * rootTaper,
        rz: (lerp(0.84, 0.46, t) + quad * 0.16) * rootTaper,
        ox: quad * 0.12,
      };
    }, far ? 4 : 12, far ? 6 : 14),
    (c, x, y) => {
      legSkin(c, x, y);
      const bar = y + 0.11 * x;
      if (bar > 0.4 && bar < 0.64) c.lerp(stripe, 0.68);
    },
  );
  // Sculpted lower shin (strong gastrocnemius calf near knee, sleek armored ankle)
  const shinGeo = paint(
    sculptedLimb((t) => {
      const calf = Math.exp(-(((t - 0.25) / 0.22) ** 2));
      return {
        rx: lerp(0.88, 0.52, t) + calf * 0.26,
        rz: lerp(0.76, 0.48, t) + calf * 0.16,
        ox: -calf * 0.1,
      };
    }, far ? 4 : 10, far ? 6 : 12),
    (c, x, y) => {
      legSkin(c, x, y);
      if (y > 0.86) c.copy(deep);
      else if (y > 0.76) c.copy(sailMid);
      else if (y > 0.63) c.copy(stripe);
    },
  );
  // Sculpted flush knee fairing (smoothly bridges thigh & shin without bulging as a sphere)
  const kneeCapGeo = paint(
    new THREE.SphereGeometry(0.42, far ? 5 : 10, far ? 4 : 8).scale(1.02, 1.18, 0.88),
    (c, x, y) => c.copy(back).lerp(deep, clamp(0.35 - y * 0.25, 0, 0.6)),
  );

  // Broad 3-toed splayed clawed sauropod foot pad (local +x forward, y=0 sole)
  const pad = new THREE.CylinderGeometry(0.49, 0.71, 0.48, 10);
  pad.translate(0, 0.24, 0);
  const footParts = [paint(pad, (c) => c.copy(deep))];
  for (const ang of far ? [0] : [-0.52, 0, 0.52]) {
    const toe = new THREE.CapsuleGeometry(0.18, 0.42, far ? 1 : 2, far ? 5 : 7);
    if (far) toe.scale(1, 1, 2.6);
    toe.rotateZ(Math.PI / 2);
    toe.translate(0.58, 0.18, 0);
    toe.rotateY(ang);
    footParts.push(paint(toe, (c) => c.copy(back).lerp(deep, 0.5)));

    const claw = new THREE.ConeGeometry(0.13, 0.38, 6);
    claw.rotateZ(-Math.PI / 2 - 0.18);
    claw.translate(0.95, 0.12, 0);
    claw.rotateY(ang);
    footParts.push(paint(claw, (c, x) => c.copy(clawCol).lerp(hornTip, clamp((x - 0.72) * 2.7, 0, 1))));
  }
  const footGeo = merge(footParts);

  return {
    body, lamps: merge(lamps), neckSeg: neckSegGeo, head, jaw: jawGeo, sac: sacGeo, eyes,
    tailSeg: tailSegGeo, tailLantern: tailLanternGeo, thigh: thighGeo, shin: shinGeo, kneeCap: kneeCapGeo, hoof: footGeo,
  };
}

class Herd {
  constructor(parent, { toon, ground, mesas, gate, water = LAGOON }) {
    this.ground = ground;
    // The seven-metre dais needs another five metres for a grazing Strider's
    // lowered head. Only the herd steers around it. Walkers use the arch.
    const waterList = Array.isArray(water)
      ? water.map((w) => ({ x: w.x, z: w.z, r: (w.r ?? 10) + 3 }))
      : water ? [{ x: water.x, z: water.z, r: (water.r ?? 10) + 3 }] : [];
    this.avoid = [...mesas, ...(gate ? [{ x: gate.x, z: gate.z, r: 12 }] : []), ...waterList];
    const g = striderGeometry();
    const skin = toon.make({ color: 0xffffff, vertexColors: true });
    const prevSkin = skin.onBeforeCompile;
    skin.onBeforeCompile = (shader, renderer) => {
      prevSkin?.(shader, renderer);
      // Warm Fresnel backlit translucency on dorsal sails & crests
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `float sRim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.2);
         gl_FragColor.rgb += vec3(0.32, 0.14, 0.24) * sRim * smoothstep(0.55, 0.92, vColor.r);
         #include <dithering_fragment>`,
      );
    };
    skin.customProgramCacheKey = () => 'lilac-toon-strider';
    this.glow = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.sacMat = new THREE.MeshBasicMaterial({ color: 0xffa6e6, transparent: true, opacity: 0.92 });
    const n = HERD.length;
    this.body = instanced(parent, g.body, skin, n);
    this.lamps = instanced(parent, g.lamps, this.glow, n, { shadow: false, layer: 1 });
    this.neckSeg = instanced(parent, g.neckSeg, skin, n * 2);
    this.head = instanced(parent, g.head, skin, n);
    this.jaw = instanced(parent, g.jaw, skin, n);
    this.sac = instanced(parent, g.sac, this.sacMat, n, { shadow: false, layer: 1 });
    this.sac.visible = false;
    this._sacActive = new Uint8Array(n);
    this._sacDirty = false;
    this.eyes = instanced(parent, g.eyes, new THREE.MeshBasicMaterial({ vertexColors: true }), n, { shadow: false, layer: 1 });
    this.tailSeg = instanced(parent, g.tailSeg, skin, n * 4);
    this.tailLantern = instanced(parent, g.tailLantern, this.glow, n, { shadow: false, layer: 1 });
    this.thigh = instanced(parent, g.thigh, skin, n * 4);
    this.shin = instanced(parent, g.shin, skin, n * 4);
    this.kneeCap = instanced(parent, g.kneeCap, skin, n * 4);
    this.hoof = instanced(parent, g.hoof, skin, n * 4);
    this._col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      this._col.setHex(0x8ff0da);
      this.lamps.setColorAt(i, this._col);
      this.eyes.setColorAt(i, this._col);
      this.tailLantern.setColorAt(i, this._col);
    }

    // Instanced heavy-footfall dust rings (layer 1, subtle lilac-cream)
    const dustGeo = new THREE.RingGeometry(0.45, 1.0, 16);
    dustGeo.rotateX(-Math.PI / 2);
    this.dustMat = new THREE.MeshBasicMaterial({ color: 0xe6d4f2, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide });
    this.dustMesh = instanced(parent, dustGeo, this.dustMat, DUST_MAX, { shadow: false, layer: 1 });
    this.dustMesh.count = 0;
    this.dustMesh.visible = false;
    this._hasDust = false;
    this._dustIdx = 0;
    this._dust = Array.from({ length: DUST_MAX }, () => ({ life: 0, maxLife: 0.7, scale: 1, pos: new THREE.Vector3() }));

    this.members = HERD.map((h, i) => ({
      ...h, i, pos: new THREE.Vector3(), yaw: 0, speed: 0, head: 0, look: 0, call: 0, phase: i * 1.7,
      gaitDrop: 0, roll: 0, pitch: 0, yawVel: 0, tailLag: 0,
      startled: 0, startledMax: 0, fleeX: 0, fleeZ: 0, startleIntensity: 0, dustTimer: 0,
      feet: HIPS.map(() => ({ at: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), t: 1 })),
    }));
    this.onStep = null;
    this.reset();
  }

  get isStartled() {
    return this.members.some((m) => m.startled > 0);
  }

  disturb(origin, radius, intensity = 1) {
    let count = 0;
    let nearest = null;
    let nearestD = Infinity;
    const r = Math.max(1, radius);
    const kInt = clamp(intensity, 0.1, 2.5);
    for (const m of this.members) {
      const ox = m.pos.x - origin.x;
      const oz = m.pos.z - origin.z;
      const d = Math.hypot(ox, oz);
      if (d > r) continue;
      const prox = clamp(1 - d / r, 0.15, 1);
      const dur = clamp(6 + 6 * clamp(prox * kInt, 0, 1), 6, 12);
      m.startled = Math.max(m.startled, dur);
      m.startledMax = Math.max(m.startledMax, dur);
      m.startleIntensity = Math.max(m.startleIntensity, clamp(prox * kInt, 0.25, 1.5));
      if (d > 0.01) {
        m.fleeX = ox / d;
        m.fleeZ = oz / d;
      } else {
        m.fleeX = Math.cos(m.yaw);
        m.fleeZ = -Math.sin(m.yaw);
      }
      m.call = Math.max(m.call, 2.2);
      m.dustTimer = 0;
      count += 1;
      if (d < nearestD) { nearestD = d; nearest = m; }
    }
    if (count > 0) {
      this.rest = 0;
      this.graze = 0;
    }
    return { count, nearest };
  }

  reset() {
    this.leg = 1;
    this.rest = 0;
    this.graze = 0;
    for (const d of this._dust) d.life = 0;
    this._hasDust = false;
    this.dustMesh.count = 0;
    this.dustMesh.visible = false;
    for (let i = 0; i < this._sacActive.length; i++) {
      if (this._sacActive[i]) {
        this.sac.setMatrixAt(i, ZERO);
        this._sacActive[i] = 0;
        this._sacDirty = true;
      }
    }
    this.sac.visible = false;
    const [x0, z0] = ROUND[0], [x1, z1] = ROUND[1];
    const yaw = Math.atan2(-(z1 - z0), x1 - x0);
    for (const m of this.members) {
      m.yaw = yaw;
      m.pos.set(x0 - Math.cos(yaw) * m.back - Math.sin(yaw) * m.side, 0, z0 + Math.sin(yaw) * m.back - Math.cos(yaw) * m.side);
      m.speed = 0; m.call = 0; m.gaitDrop = 0; m.roll = 0; m.pitch = 0; m.yawVel = 0; m.tailLag = 0;
      m.startled = 0; m.startledMax = 0; m.fleeX = 0; m.fleeZ = 0; m.startleIntensity = 0; m.dustTimer = 0;
      m.pos.y = this.ground(m.pos.x, m.pos.z) + HIP * m.s;
      m.feet.forEach((f, k) => { this._home(m, k, 0, f.at); this._groundNormal(f.at.x, f.at.z, f.normal); f.t = 1; });
    }
  }

  _spawnDust(at, scale) {
    const d = this._dust[this._dustIdx++ % DUST_MAX];
    d.pos.set(at.x, at.y + 0.08, at.z);
    d.scale = scale * 1.4;
    d.life = d.maxLife = 0.72;
    this._hasDust = true;
  }

  // Where foot k wants to be: naturally tucked beneath its hip (not splayed like a spider!).
  _home(m, k, lead, out) {
    const [hx, hz] = HIPS[k], c = Math.cos(m.yaw), s = Math.sin(m.yaw);
    const x = (hx + lead) * m.s, z = hz * 1.15 * m.s;
    out.set(m.pos.x + c * x + s * z, 0, m.pos.z - s * x + c * z);
    out.y = this.ground(out.x, out.z);
    return out;
  }

  _groundNormal(x, z, out) {
    const e = 0.6;
    const gx = (this.ground(x + e, z) - this.ground(x - e, z)) / (2 * e);
    const gz = (this.ground(x, z + e) - this.ground(x, z - e)) / (2 * e);
    return out.set(-gx, 1, -gz).normalize();
  }

  call(member = this.members[0]) { member.call = 3.2; }

  update(dt, t, { viewer, night, calm = false, storm = 0 }) {
    const [lead] = this.members;
    const [gx, gz] = ROUND[this.leg];
    const left = Math.hypot(gx - lead.pos.x, gz - lead.pos.z);
    if (left < 14 && this.rest <= 0) { this.leg = (this.leg + 1) % ROUND.length; this.rest = 16; }
    this.rest = Math.max(0, this.rest - dt);
    this.graze = damp(this.graze, this.rest > 2 && !calm ? 1 : 0, 0.8, dt);
    for (const m of this.members) {
      if (m.startled > 0) {
        m.startled = Math.max(0, m.startled - dt);
        if (m.startled <= 0) {
          m.startleIntensity = 0;
          m.startledMax = 0;
        }
      }
      const panic = m.startled > 0 ? clamp(m.startled / 2.5, 0, 1) : 0;
      let tx = gx, tz = gz, want = this.rest > 0 || calm ? 0 : 2.5;
      if (m !== lead) {
        const c = Math.cos(lead.yaw), s = Math.sin(lead.yaw);
        tx = lead.pos.x - c * m.back - s * m.side;
        tz = lead.pos.z + s * m.back - c * m.side;
        const lag = (tx - m.pos.x) * Math.cos(m.yaw) - (tz - m.pos.z) * Math.sin(m.yaw);
        want = calm ? 0 : clamp(lead.speed + lag * 0.16, 0, 4.2);
        if (Math.hypot(tx - m.pos.x, tz - m.pos.z) < 3) { tx = m.pos.x + c * 20; tz = m.pos.z - s * 20; }
      }
      let dx = tx - m.pos.x, dz = tz - m.pos.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      if (panic > 0) {
        dx = lerp(dx, m.fleeX, panic);
        dz = lerp(dz, m.fleeZ, panic);
        // Curve startled Striders back inward before the plains edge so they never get stuck off-map.
        const edgeMargin = 22;
        if (m.pos.x < PLAINS_BOUNDS.minX + edgeMargin || m.pos.x > PLAINS_BOUNDS.maxX - edgeMargin
          || m.pos.z < PLAINS_BOUNDS.minZ + edgeMargin || m.pos.z > PLAINS_BOUNDS.maxZ - edgeMargin) {
          const ix = PLAINS_BOUNDS.cx - m.pos.x;
          const iz = PLAINS_BOUNDS.cz - m.pos.z;
          const il = Math.hypot(ix, iz) || 1;
          dx += (ix / il) * 2.4;
          dz += (iz / il) * 2.4;
        }
        const dl = Math.hypot(dx, dz) || 1;
        dx /= dl; dz /= dl;
        want = calm ? 0 : lerp(want, 8.8 + m.startleIntensity * 2.2, panic);
      }
      for (const b of this.avoid) {
        const ox = m.pos.x - b.x, oz = m.pos.z - b.z, d = Math.hypot(ox, oz), room = b.r + 13;
        if (d > room) continue;
        const safeD = Math.max(d, 0.001);
        const k = (1 - (d - b.r) / 13) * (panic > 0 ? 2.6 : 1.8);
        const side = Math.sign(dx * oz - dz * ox) || 1;
        dx += (ox / safeD) * k + (-oz / safeD) * -side * k * 0.7;
        dz += (oz / safeD) * k + (ox / safeD) * -side * k * 0.7;
      }
      m.speed = damp(m.speed, want, panic > 0 ? 2.6 : 0.7, dt);
      const prevYaw = m.yaw;
      const maxTurn = lerp(0.34, 1.45, panic) * dt;
      if (m.speed > 0.05) m.yaw += clamp(angleTo(m.yaw, Math.atan2(-dz, dx)), -maxTurn, maxTurn);
      m.yawVel = damp(m.yawVel, dt > 0 ? angleTo(prevYaw, m.yaw) / dt : 0, 4, dt);
      m.tailLag = damp(m.tailLag, -m.yawVel * 0.85, 2.2, dt);

      const c = Math.cos(m.yaw), s = Math.sin(m.yaw);
      m.pos.x += c * m.speed * dt;
      m.pos.z -= s * m.speed * dt;
      for (const b of this.avoid) {
        const ox = m.pos.x - b.x, oz = m.pos.z - b.z, d = Math.hypot(ox, oz) || 1, room = b.r + 4 * m.s;
        if (d < room) { const k = Math.min(room / d, 1 + ((panic > 0 ? 10 : 4) * dt) / d); m.pos.x = b.x + ox * k; m.pos.z = b.z + oz * k; }
      }
      if (m.startled > 0) {
        m.pos.x = clamp(m.pos.x, PLAINS_BOUNDS.minX, PLAINS_BOUNDS.maxX);
        m.pos.z = clamp(m.pos.z, PLAINS_BOUNDS.minZ, PLAINS_BOUNDS.maxZ);
        if (m.speed > 4.0 && (m.dustTimer -= dt) <= 0) {
          m.dustTimer = 0.22;
          const foot = m.feet[Math.floor((t * 7 + m.i) % 4)];
          this._spawnDust(foot.at, m.s * 1.25);
        }
      }

      // Feet: diagonal pairs take turns, triggering weight compression + dust on touchdown
      const reach = 1.95 * m.s;
      const strideMul = 1 + clamp((m.speed - 2.5) * 0.14, 0, 1.1);
      let ground = 0;
      const busy = [m.feet[0].t < 1 || m.feet[3].t < 1, m.feet[1].t < 1 || m.feet[2].t < 1];
      m.feet.forEach((f, k) => {
        const pair = k === 0 || k === 3 ? 0 : 1;
        if (f.t >= 1) {
          this._home(m, k, (m.speed / m.s) * 0.5, _a);
          if (!busy[1 - pair] && Math.hypot(_a.x - f.at.x, _a.z - f.at.z) > (m.speed > 0.3 ? reach : reach * 0.6)) {
            f.t = 0; f.from.copy(f.at); busy[pair] = true;
          }
        } else {
          f.t = Math.min(1, f.t + (dt * strideMul) / (0.82 * Math.sqrt(m.s)));
          this._home(m, k, (m.speed / m.s) * 0.92, f.to);
          const e = f.t * f.t * (3 - 2 * f.t);
          f.at.lerpVectors(f.from, f.to, e);
          f.at.y += Math.sin(Math.PI * Math.pow(f.t, 0.8)) * 1.85 * m.s;
          if (f.t >= 1) {
            f.at.copy(f.to);
            this._groundNormal(f.at.x, f.at.z, f.normal);
            m.gaitDrop = Math.min(0.42, m.gaitDrop + 0.16);
            this._spawnDust(f.at, m.s);
            this.onStep?.(f.at, m.s);
          }
        }
        ground += (f.t >= 1 ? f.at.y : f.to.y) / 4;
      });

      // Physics-coupled roll & pitch from actual foot elevations and diagonal lift
      m.gaitDrop = damp(m.gaitDrop, 0, 5.5, dt);
      const frontY = (m.feet[0].at.y + m.feet[1].at.y) * 0.5;
      const backY = (m.feet[2].at.y + m.feet[3].at.y) * 0.5;
      const leftLift = (m.feet[0].t < 1 ? Math.sin(Math.PI * m.feet[0].t) : 0) + (m.feet[2].t < 1 ? Math.sin(Math.PI * m.feet[2].t) : 0);
      const rightLift = (m.feet[1].t < 1 ? Math.sin(Math.PI * m.feet[1].t) : 0) + (m.feet[3].t < 1 ? Math.sin(Math.PI * m.feet[3].t) : 0);
      m.pitch = damp(m.pitch, clamp((frontY - backY) / (6 * m.s), -0.22, 0.22), 3.2, dt);
      m.roll = damp(m.roll, (rightLift - leftLift) * 0.045, 4.5, dt);
      const sway = Math.sin(t * 1.25 + m.phase) * 0.12 * m.s - m.gaitDrop * m.s;
      m.pos.y = damp(m.pos.y, ground + HIP * m.s + sway, 3.6, dt);

      // Head tracks viewer when close, grazes gracefully at rest, trumpets skyward on call
      m.call = Math.max(0, m.call - dt);
      const vx = viewer.x - m.pos.x, vz = viewer.z - m.pos.z;
      const near = Math.hypot(vx, vz) < 55 && this.graze < 0.4;
      const look = near ? clamp(angleTo(m.yaw, Math.atan2(-vz, vx)), -0.95, 0.95) : Math.sin(t * 0.25 + m.phase) * 0.35;
      m.look = damp(m.look, look, 1.4, dt);
      const nod = m.call > 0 ? 0.62 * Math.min(1, m.call) : near ? -0.32 : -1.25 * this.graze + Math.sin(t * 0.95 + m.phase) * 0.08;
      m.head = damp(m.head, nod, 2.0, dt);
      this._pose(m, t);
    }

    // Update footfall dust rings
    if (this._hasDust || this.dustMesh.visible) {
      let anyDust = false;
      for (let i = 0; i < DUST_MAX; i++) {
        const d = this._dust[i];
        if (d.life > 0) {
          anyDust = true;
          d.life = Math.max(0, d.life - dt);
          const u = 1 - d.life / d.maxLife;
          const sc = d.scale * (0.45 + u * 1.45);
          this.dustMesh.setMatrixAt(i, _m.makeScale(sc, 1, sc).setPosition(d.pos));
        } else {
          this.dustMesh.setMatrixAt(i, ZERO);
        }
      }
      this._hasDust = anyDust;
      this.dustMesh.count = anyDust ? DUST_MAX : 0;
      this.dustMesh.visible = anyDust;
      if (anyDust) this.dustMesh.instanceMatrix.needsUpdate = true;
    }

    for (const x of [
      this.body, this.lamps, this.neckSeg, this.head, this.jaw, this.eyes,
      this.tailSeg, this.tailLantern, this.thigh, this.shin, this.kneeCap, this.hoof,
    ]) x.instanceMatrix.needsUpdate = true;

    // Per-instance bioluminescent wave: each Strider pulses independently, blazing cyan-gold on its own call or during Crystal Storms
    const baseNight = lerp(0.72, 1.18, night);
    const stormBoost = clamp(storm || 0, 0, 1);
    for (const m of this.members) {
      const mPulse = 0.8 + 0.2 * Math.sin(t * (1.7 + stormBoost * 1.4) + m.phase * 1.3);
      const callBoost = clamp(m.call / 1.2, 0, 1);
      const flare = Math.max(callBoost, stormBoost * 0.65);
      this._col.setHex(0x8ff0da).lerp(STRIDER_CALL_COL, flare * 0.7).multiplyScalar(baseNight * mPulse * (1 + callBoost * 0.55 + stormBoost * 0.32));
      this.lamps.setColorAt(m.i, this._col);
      this.eyes.setColorAt(m.i, this._col);
      this.tailLantern.setColorAt(m.i, this._col);
    }
    this.lamps.instanceColor.needsUpdate = true;
    this.eyes.instanceColor.needsUpdate = true;
    this.tailLantern.instanceColor.needsUpdate = true;
    const anyCalling = this.members.some((m) => m.call > 0.1);
    const anySac = this.members.some((m) => m.call > 0.02);
    if (this._sacDirty || anySac || this.sac.visible) {
      this.sac.instanceMatrix.needsUpdate = true;
      this._sacDirty = false;
    }
    this.sac.visible = anySac;
    this.sacMat.color.setHex(anyCalling ? 0xff9ae4 : 0xd48ad6);
  }

  _pose(m, t) {
    const { i, s, calf } = m;
    const headScale = calf ? s * 1.24 : s; // true juvenile proportions!
    _q2.setFromEuler(_e.set(m.roll, m.yaw, m.pitch, 'YXZ'));
    _s.setScalar(s);
    this.body.setMatrixAt(i, _m.compose(m.pos, _q2, _s));
    this.lamps.setMatrixAt(i, _m);

    const c = Math.cos(m.yaw), sn = Math.sin(m.yaw);
    const fwdX = c, fwdZ = -sn;

    const shoulder = _sh.set(3.24, 0.43, 0).multiplyScalar(s).applyQuaternion(_q2).add(m.pos);
    const neckYaw = m.yaw + m.look * 0.55;
    const headYaw = m.yaw + m.look;
    const nc = Math.cos(neckYaw), ns = Math.sin(neckYaw);
    const hc = Math.cos(headYaw), hs = Math.sin(headYaw);
    const grazeK = clamp(-m.head / 1.25, 0, 1);
    const callK = clamp(m.call / 1.2, 0, 1);
    const swayY = Math.sin(t * 1.6 + m.phase) * 0.16 * s;

    // Most of the rise comes from the base. The shorter bend of the nape
    // reaches forward, keeping the muzzle level with the horizon.
    const lowerReach = lerp(1.8, 3.9, grazeK) * s;
    const upperReach = lerp(2.91, 3.06, grazeK) * s;
    const midJoint = _a.set(
      shoulder.x + nc * lowerReach,
      shoulder.y + (3.05 - grazeK * 3.55 + callK * 0.75) * s + swayY * 0.5,
      shoulder.z - ns * lowerReach,
    );
    // Upper neck curves into the sculpted skull
    const headBase = _b.set(
      midJoint.x + hc * upperReach,
      midJoint.y + (1.74 - grazeK * 2.9 + callK * 0.95) * s + swayY,
      midJoint.z - hs * upperReach,
    );
    // Point +X down the throat. A horizontal reference would invert at
    // zero pitch just as the grazing animal lowers its head.
    const rise = midJoint.y - shoulder.y, lift = headBase.y - midJoint.y;
    setSegment(this.neckSeg, i * 2, shoulder, midJoint, s, 0.89 * s, _f.set(nc * rise, -lowerReach, -ns * rise));
    setSegment(this.neckSeg, i * 2 + 1, midJoint, headBase, 0.72 * s, 0.63 * s, _f.set(hc * lift, -upperReach, -hs * lift));

    // Head stays naturally leveled to horizon while browsing or watching the player!
    const headPitch = callK > 0.05 ? 0.42 * callK : lerp(0.06, -0.42, grazeK) + Math.sin(t * 1.4 + m.phase) * 0.04;
    const headRoll = m.look * -0.14;
    _q.setFromEuler(_e.set(headRoll, headYaw, headPitch, 'YXZ'));
    this.head.setMatrixAt(i, _m.compose(headBase, _q, _s.setScalar(headScale)));
    const blink = Math.abs((t + m.phase * 0.7) % 5.4 - 2.7);
    _d.set(0, 0.25 * headScale, 0).applyQuaternion(_q).add(headBase);
    _s.y *= 0.03 + 0.97 * THREE.MathUtils.smoothstep(blink, 0, 0.13);
    this.eyes.setMatrixAt(i, _m.compose(_d, _q, _s));

    // Hinged lower jaw opens cleanly when calling!
    const jawOpen = callK > 0.02 ? (0.38 + 0.14 * Math.sin(t * 9.5 + m.phase)) * callK : 0.03 + 0.02 * Math.sin(t * 2.1 + m.phase);
    _q.setFromEuler(_e.set(headRoll, headYaw, headPitch - jawOpen, 'YXZ'));
    this.jaw.setMatrixAt(i, _m.compose(headBase, _q, _s.setScalar(headScale)));

    // Inflatable bioluminescent throat sac: tucked completely inside neck when idle,
    // blooming along the true ventral throat underside when calling!
    if (callK < 0.02) {
      if (this._sacActive[i]) {
        this.sac.setMatrixAt(i, ZERO);
        this._sacActive[i] = 0;
        this._sacDirty = true;
      }
    } else {
      const neckDir = _nrm.subVectors(headBase, midJoint).normalize();
      const ventral = _c.crossVectors(neckDir, _f.set(-ns, 0, -nc)).normalize();
      if (ventral.y > 0) ventral.negate();
      const sacPos = _d.lerpVectors(midJoint, headBase, 0.72).addScaledVector(ventral, 0.44 * s);
      const sacInflate = (0.32 + callK * (0.86 + 0.16 * Math.sin(t * 8.5 + m.phase))) * s;
      _q.setFromEuler(_e.set(0, headYaw, headPitch * 0.5, 'YXZ'));
      this.sac.setMatrixAt(i, _m.compose(sacPos, _q, _s.set(sacInflate * 1.15, sacInflate, sacInflate * 0.88)));
      this._sacActive[i] = 1;
      this._sacDirty = true;
    }

    // --- 4-Segment Articulated Counterbalancing Whip Tail + Lantern Tip
    _a.set(-4.12 * s, -0.19 * s, 0).applyQuaternion(_q2).add(m.pos);
    const tailLen = [1.85, 1.75, 1.6, 1.45];
    const tailRad = [0.68, 0.48, 0.31, 0.17];
    for (let seg = 0; seg < 4; seg++) {
      const wave = Math.sin(t * 1.85 + m.phase - seg * 0.72) * (0.14 + seg * 0.08) + m.tailLag * (0.28 + seg * 0.16);
      const lift = -0.18 + seg * 0.14 + Math.cos(t * 1.4 + m.phase - seg * 0.6) * 0.06;
      const segYaw = m.yaw + Math.PI + wave;
      const tc = Math.cos(segYaw), ts = Math.sin(segYaw);
      const L = tailLen[seg] * s;
      _b.set(_a.x + tc * L, _a.y + lift * L, _a.z - ts * L);
      setSegment(this.tailSeg, i * 4 + seg, _a, _b, tailRad[seg] * s, tailRad[seg] * s, UP);
      _a.copy(_b);
    }
    _q.setFromEuler(_e.set(0, m.yaw + Math.PI + m.tailLag, 0.25, 'YXZ'));
    this.tailLantern.setMatrixAt(i, _m.compose(_a, _q, _s.setScalar(s)));

    // --- Muscular 2-Bone IK Legs + Flush Knee Fairings + Terrain-Normal 3-Toed Feet
    for (let k = 0; k < 4; k++) {
      const [hx, hz] = HIPS[k], f = m.feet[k], n = i * 4 + k;
      // Tuck hip root deep inside torso flanks so ink contour flows seamlessly into the thigh!
      const hip = _a.set(hx, 0.22, hz * 0.72).multiplyScalar(s).applyQuaternion(_q2).add(m.pos);
      const a = THIGH * s, b = SHIN * s;
      const ankle = _b.copy(f.at); ankle.y += 0.42 * s;
      const reach = Math.min(hip.distanceTo(ankle), (a + b) * 0.992);
      const along = (a * a - b * b + reach * reach) / (2 * reach);
      const out = Math.sqrt(Math.max(0, a * a - along * along));
      const dir = _c.subVectors(ankle, hip).normalize();
      // Anatomical quadruped dinosaur joints: forelimb elbows flex slightly BACKWARD, hindlimb knees flex FORWARD!
      const fwd = k < 2 ? -0.52 : 0.62;
      const side = Math.sign(hz) * 0.16;
      const pole = _d.set(c * fwd + sn * side, 0.08, -sn * fwd + c * side);
      pole.addScaledVector(dir, -pole.dot(dir)).normalize();
      _knee.copy(hip).addScaledVector(dir, along).addScaledVector(pole, out);

      setSegment(this.thigh, n, hip, _knee, 0.84 * s, 0.78 * s, _f.set(fwdX, 0, fwdZ));
      setSegment(this.shin, n, _knee, ankle, 0.55 * s, 0.51 * s, _f.set(fwdX, 0, fwdZ));
      this.kneeCap.setMatrixAt(n, _m.compose(_knee, _q2, _s.setScalar(s * 1.05)));

      // Terrain-normal aligned 3-toed foot when planted; natural toe-lift during swing
      if (f.t >= 1) {
        _q.setFromUnitVectors(UP, f.normal).multiply(_q2);
      } else if (f.t >= 0.98) {
        this._groundNormal(f.at.x, f.at.z, _nrm);
        _q.setFromUnitVectors(UP, _nrm).multiply(_q2);
      } else {
        const swingPitch = (0.5 - f.t) * 0.55;
        _q.setFromEuler(_e.set(0, m.yaw, swingPitch, 'YXZ'));
      }
      this.hoof.setMatrixAt(n, _m.compose(f.at, _q, _s.setScalar(s)));
    }
  }
}

// ----------------------------------------------------------------- Skyrays
// Unified symmetric manta-ray mesh (proper outward normals, zero DoubleSide hack!)
// with GPU sinusoidal pectoral wing wave + whip-tail undulation in 1 draw call.

const RAYS = 20;

function rayGeometry(far = false) {
  const top = new THREE.Color(0x227497);
  const spine = new THREE.Color(0x202656);
  const edge = new THREE.Color(0x8ff6ea);
  const under = new THREE.Color(0xfce3f2);
  const parts = [];

  // Sculpted streamlined manta body with dorsal ridge & twin cephalic horn-lobes
  const body = tube((t) => {
    const x = lerp(1.65, -1.75, t);
    const f = Math.sin(Math.PI * Math.pow(clamp(t, 0, 1), 0.62));
    return { x, y: 0, z: 0, w: 0.05 + f * 0.62, h: 0.04 + f * 0.32, ridge: 0.32 };
  }, far ? 6 : 12, far ? 6 : 10);
  const paintRay = (c, x, y, z) => {
    const az = Math.abs(z);
    c.copy(y < -0.04 ? under : top);
    if (y > 0.14 && az < 0.35) c.lerp(spine, 0.65);
    if (az > 0.5) c.lerp(spine, 0.7);
    if (x < -1.8) c.lerp(edge, clamp((-x - 1.8) / 3.4, 0, 0.95));
  };
  parts.push(paint(body, paintRay));

  // Cephalic head lobes (classic manta-ray silhouette!)
  for (const sd of [1, -1]) {
    const lobe = tube((t) => ({
      x: 1.25 + t * 0.92,
      y: -0.04 + t * 0.17 - 0.09 * Math.sin(t * Math.PI),
      z: sd * (0.34 + t * 0.42 - t * t * 0.18),
      w: lerp(0.16, 0.01, t),
      h: lerp(0.12, 0.015, t),
    }), far ? 2 : 6, far ? 4 : 6);
    parts.push(paint(lobe, (c, x) => c.copy(spine).lerp(edge, clamp(x - 1.2, 0, 1))));
    if (far) continue;
    parts.push(
      inlay(spine, 1.04, 0.04, sd * 0.48, 0.21, 0.114, 0.1, 0, sd * 0.52, 7),
      inlay(0xffb55a, 1.09, 0.034, sd * 0.549, 0.092, 0.074, 0.055, 0, sd * 0.52, 6),
      inlay(spine, 1.126, 0.037, sd * 0.581, 0.04, 0.055, 0.023, 0, sd * 0.52, 5),
    );
    for (let i = 0; i < 3; i++) {
      // Paired ventral gills follow the rake of the leading edge.
      parts.push(inlay(spine, 0.78 - i * 0.16, -0.258 - i * 0.004, sd * 0.316, 0.032, 0.036, 0.14, 0, -sd * 0.48, 5));
    }
  }

  // Long graceful undulating whip tail
  const tail = tube((t) => ({
    x: -1.6 - t * 3.9,
    y: 0,
    z: 0,
    w: lerp(0.11, 0.014, t),
    h: lerp(0.11, 0.014, t),
  }), far ? 5 : 10, far ? 4 : 6);
  parts.push(paint(tail, paintRay));

  // Unified smooth-indexed cambered manta wings (14 span × 6 chord, smooth averaged normals + root fillet into body!)
  const span = far ? 7 : 14, chordN = far ? 3 : 6;
  const chord = (u) => [
    lerp(1.18, -1.29, u ** 1.56),
    -1.44 + 0.59 * Math.sin(Math.PI * u) - 0.06 * Math.sin(5 * Math.PI * u),
  ];
  const firstWing = parts.reduce((n, g) => n + g.attributes.position.count, 0);
  for (const wingSide of [1, -1]) {
    for (const topFace of [true, false]) {
      const pos = [], idx = [];
      for (let i = 0; i <= span; i++) {
        const u = i / span;
        const [f, b] = chord(u);
        for (let j = 0; j <= chordN; j++) {
          const v = j / chordN;
          const rootBlend = 1 - Math.exp(-u * 6.5);
          const thick = (topFace ? 1 : -0.68) * lerp(0.24, 0.03, u) * Math.sin(Math.PI * v);
          const camber = 0.09 * Math.sin(Math.PI * v) * (1 - u * 0.45) + u * u * 0.18;
          pos.push(lerp(f, b, v), thick + camber * rootBlend, wingSide * (0.08 + u * 3.55));
        }
      }
      const stride = chordN + 1;
      const flip = (wingSide > 0) !== topFace;
      for (let i = 0; i < span; i++) {
        for (let j = 0; j < chordN; j++) {
          const a = i * stride + j, b = (i + 1) * stride + j, c = a + 1, d = b + 1;
          if (flip) idx.push(a, b, c, b, d, c);
          else idx.push(a, c, b, b, c, d);
        }
      }
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      wg.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
      wg.setIndex(idx);
      wg.computeVertexNormals(); // silky smooth averaged vertex normals BEFORE paint()!
      parts.push(paint(wg, (c, _x, _y, z) => {
        const u = Math.abs(z) / 3.63;
        c.copy(topFace ? top : under).lerp(edge, u * u);
      }));
    }
  }

  const unified = merge(parts);
  // Encode per-vertex flex weights: (spanU, chordV, tailU) for GPU wave undulation!
  const p = unified.attributes.position;
  const flex = new Float32Array(p.count * 3);
  const ink = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = Math.abs(p.getZ(i));
    flex[i * 3] = clamp((z - 0.14) / 3.5, 0, 1);
    flex[i * 3 + 1] = clamp((1.2 - x) / 2.6, 0, 1);
    flex[i * 3 + 2] = clamp((-x - 1.55) / 3.9, 0, 1);
    if (i < firstWing) ink[i * 2] = -1;
    else {
      // The float32 root may round just below 0.08. Keep fractional
      // powers in the chord curve defined there too.
      const u = clamp((z - 0.08) / 3.55, 0, 1);
      const [front, back] = chord(u);
      ink[i * 2] = u;
      ink[i * 2 + 1] = (front - x) / (front - back);
    }
  }
  unified.setAttribute('aFlex', new THREE.BufferAttribute(flex, 3));
  unified.setAttribute('aRayInk', new THREE.BufferAttribute(ink, 2));
  return unified;
}

// Shadow and colour passes need the same rest-pose displacement. The normal
// buffer is drawn with a static override material, so the Skyray carries its
// own contour in wing coordinates in the colour pass.
function bendRay(shader, timeUniform) {
  shader.uniforms.uRayTime = timeUniform;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      uniform float uRayTime;
      attribute vec3 aFlex;
      attribute vec2 aRayPhase;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      float rSpan = aFlex.x;
      float rChord = aFlex.y;
      float rTail = aFlex.z;
      float rWave = sin(uRayTime * 3.1 + aRayPhase.x - rSpan * 2.5 - rChord * 1.4) * pow(rSpan, 1.32) * 1.15 * aRayPhase.y;
      transformed.y += rWave + rSpan * rSpan * 0.22;
      transformed.z += sin(uRayTime * 2.8 + aRayPhase.x - rTail * 4.4) * rTail * rTail * 0.65;
      transformed.y += cos(uRayTime * 2.4 + aRayPhase.x - rTail * 3.8) * rTail * 0.22;`);
}

class Flock {
  constructor(parent, { toon }) {
    const geo = rayGeometry();
    this.timeUniform = { value: 0 };
    this.reply = { value: 0 };
    const skin = toon.make({ color: 0xffffff, vertexColors: true, emissive: 0x3aa79b, emissiveIntensity: 0.08 });
    const prevCompile = skin.onBeforeCompile;
    skin.onBeforeCompile = (shader, renderer) => {
      prevCompile?.(shader, renderer);
      bendRay(shader, this.timeUniform);
      shader.uniforms.uReply = this.reply;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec2 aRayInk;
          varying vec3 vRayWing;`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          vRayWing = vec3(aRayInk, aRayPhase.x);
          float nSpan = aFlex.x;
          float nChord = aFlex.y;
          float nArg = uRayTime * 3.1 + aRayPhase.x - nSpan * 2.5 - nChord * 1.4;
          float dSpan = (-2.5 * cos(nArg) * pow(nSpan, 1.32) + sin(nArg) * 1.32 * pow(max(nSpan, 0.001), 0.32)) * 1.15 * aRayPhase.y;
          float dChord = (-1.4 * cos(nArg)) * pow(nSpan, 1.32) * 1.15 * aRayPhase.y;
          objectNormal = normalize(objectNormal + objectNormal.y * vec3(dChord / 2.6, 0.0, -sign(position.z) * (dSpan + 0.44 * nSpan) / 3.5));`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vRayWing;
          uniform float uReply;`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          // Measured along the membrane so the paired eyespots stretch and
          // fold with the trailing edge. Filter the smaller stripes in flight.
          vec2 uvRay = vRayWing.xy;
          float aa = clamp(fwidth(uvRay.x) + 0.3 * fwidth(uvRay.y), 0.002, 0.055);
          float chime = 0.0;
          if (uvRay.x >= 0.0) {
            vec3 ink = vec3(0.016, 0.025, 0.095);
            vec3 jade = vec3(0.056, 0.72, 0.62);
            float border = min(1.0 - uvRay.x, min(uvRay.y, 1.0 - uvRay.y));
            float band = uvRay.x + 0.15 * pow(abs(uvRay.y - 0.52) * 2.0, 1.7);
            float ripple = abs(band - 0.786);
            float mark = 1.0 - smoothstep(0.076 - aa, 0.076 + aa, ripple);
            vec3 dye = mix(diffuseColor.rgb, ink, mark);
            dye = mix(dye, jade, 1.0 - smoothstep(0.026 - aa, 0.026 + aa, abs(ripple - 0.025)));
            vec2 p = (uvRay - vec2(0.444, 0.51)) * vec2(1.7, 1.0);
            p.y += 0.36 * p.x;
            float eye = length(p);
            dye = mix(dye, ink, 1.0 - smoothstep(0.227 - aa, 0.227 + aa, eye));
            dye = mix(dye, jade, 1.0 - smoothstep(0.033 - aa, 0.033 + aa, abs(eye - 0.17)));
            dye = mix(dye, vec3(1.0, 0.39, 0.12), 1.0 - smoothstep(0.087 - aa, 0.087 + aa, eye));
            dye = mix(dye, ink, 1.0 - smoothstep(0.038 - aa, 0.038 + aa, length(p - vec2(0.022, -0.03))));
            dye = mix(ink, dye, smoothstep(0.045 - aa, 0.045 + aa, border));
            diffuseColor.rgb = dye;
            // Two waves of gold travel from chest to tip on a recorded call.
            float travel = (2.6 - uReply) * 1.25 - uvRay.x - vRayWing.z * 0.035;
            chime = 1.0 - smoothstep(0.0, 0.32, min(abs(travel - 0.31), abs(travel - 1.17)));
          }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance += vec3(1.0, 0.57, 0.18) * chime;`)
        .replace('#include <dithering_fragment>', `float wRim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.0);
          gl_FragColor.rgb += vec3(0.14, 0.38, 0.36) * wRim * smoothstep(0.35, 1.0, vRayWing.x);
          #include <dithering_fragment>`);
    };
    skin.customProgramCacheKey = () => 'lilac-toon-skyray-v3';
    this.skin = skin;

    this.phaseData = new Float32Array(RAYS * 2);
    geo.setAttribute('aRayPhase', new THREE.InstancedBufferAttribute(this.phaseData, 2));
    this.body = instanced(parent, geo, skin, RAYS, { layer: 1 });
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = (shader) => bendRay(shader, this.timeUniform);
    depth.customProgramCacheKey = () => 'lilac-skyray-shadow';
    this.body.customDepthMaterial = depth;
    const r = rng(612);
    this.members = Array.from({ length: RAYS }, (_, i) => ({
      i, lag: i * 0.42 + r.range(0, 0.3), side: r.range(-9, 9), lift: r.range(-4, 4), size: i === 0 ? 1.35 : r.range(0.75, 1.14), beat: r.range(0, 6.28),
      pos: new THREE.Vector3(), dir: new THREE.Vector3(1, 0, 0), bank: 0,
      startled: 0, scatterX: 0, scatterZ: 0, scatterLift: 0,
    }));
    this.escort = 0;
    this.anchor = new THREE.Vector3();
    this.anchorYaw = 0;
    this.reset();
  }

  get isStartled() {
    return this.members.some((m) => m.startled > 0);
  }

  disturb(origin, radius, intensity = 1) {
    let count = 0;
    let nearest = null;
    let nearestD = Infinity;
    const r = Math.max(1, radius);
    const vReach = Math.max(r, 48);
    const kInt = clamp(intensity, 0.1, 2.5);
    for (const m of this.members) {
      const ox = m.pos.x - origin.x;
      const oz = m.pos.z - origin.z;
      const dh = Math.hypot(ox, oz);
      const dv = Math.abs(m.pos.y - (origin.y ?? 0));
      if (dh > r || dv > vReach) continue;
      const prox = clamp(1 - dh / r, 0.15, 1);
      const dur = clamp(4.5 + 4.5 * clamp(prox * kInt, 0, 1), 4.5, 9.0);
      m.startled = Math.max(m.startled, dur);
      m.scatterLift = Math.max(m.scatterLift, 14 + 14 * clamp(prox * kInt, 0.2, 1.4));
      const baseAngle = dh > 0.01 ? Math.atan2(oz, ox) : m.beat;
      const spread = ((m.i % 5) - 2) * 0.2;
      m.scatterX = Math.cos(baseAngle + spread);
      m.scatterZ = Math.sin(baseAngle + spread);
      count += 1;
      if (dh < nearestD) { nearestD = dh; nearest = m; }
    }
    return { count, nearest };
  }

  reset() {
    this.reply.value = 0; this.time = 40; this.escort = 0; this.fresh = true;
    for (const m of this.members) { m.startled = 0; m.scatterX = 0; m.scatterZ = 0; m.scatterLift = 0; }
  }

  _roam(t, out) {
    const cx = -70 + 105 * Math.sin(t * 0.021), cz = -128 + 82 * Math.cos(t * 0.0263);
    const a = t * 0.17;
    return out.set(cx + Math.cos(a) * 52, 26 + 8 * Math.sin(t * 0.11), cz + Math.sin(a) * 38);
  }

  update(dt, t, { night, leader = null, storm = 0 }) {
    this.reply.value = Math.max(0, this.reply.value - dt);
    this.time += dt;
    this.timeUniform.value = t;
    const stormLift = clamp(storm || 0, 0, 1) * 9.0;
    this.escort = clamp(this.escort + (leader ? dt : -dt) * 0.16, 0, 1);
    if (leader) { this.anchor.copy(leader.pos); this.anchorYaw = leader.yaw; }
    const e = this.escort * this.escort * (3 - 2 * this.escort);
    for (const m of this.members) {
      const T = this.time - m.lag;
      this._roam(T, _a);
      this._roam(T + 0.4, _b).sub(_a).normalize();
      _a.x += -_b.z * m.side; _a.z += _b.x * m.side; _a.y += m.lift + stormLift + Math.sin(T * 0.7 + m.beat) * 1.4;
      if (e > 0) {
        const row = Math.floor(m.i / 2), sd = m.i % 2 ? 1 : -1;
        const f = 34 - row * 11 + Math.sin(t * 0.3 + m.beat) * 6, w = sd * (30 + row * 3.4 + Math.sin(t * 0.42 + m.beat * 2) * 7);
        const c = Math.cos(this.anchorYaw), s = Math.sin(this.anchorYaw);
        _c.set(this.anchor.x + c * f + s * w, this.anchor.y + 7 + Math.sin(t * 0.5 + m.beat) * 6, this.anchor.z - s * f + c * w);
        _a.lerp(_c, e);
      }
      if (m.startled > 0) {
        m.startled = Math.max(0, m.startled - dt);
        if (m.startled <= 0) m.scatterLift = 0;
      }
      const sk = m.startled > 0 ? clamp(m.startled / 2.2, 0, 1) : 0;
      if (sk > 0) {
        _a.x = clamp(_a.x + m.scatterX * 26 * sk, PLAINS_BOUNDS.minX, PLAINS_BOUNDS.maxX);
        _a.z = clamp(_a.z + m.scatterZ * 26 * sk, PLAINS_BOUNDS.minZ, PLAINS_BOUNDS.maxZ);
        _a.y = Math.min(95, _a.y + m.scatterLift * sk);
      }
      if (this.fresh) m.pos.copy(_a);
      _c.copy(m.pos);
      m.pos.lerp(_a, 1 - Math.exp(-(2.6 + 2.4 * sk) * dt));
      _b.subVectors(m.pos, _c);
      if (_b.lengthSq() > 1e-6) {
        _b.normalize();
        const turn = m.dir.x * _b.z - m.dir.z * _b.x;
        const bankLim = lerp(0.95, 1.25, sk);
        m.bank = damp(m.bank, clamp((turn / Math.max(dt, 0.001)) * (1.15 + 0.55 * sk), -bankLim, bankLim), 2.6 + 1.6 * sk, dt);
        m.dir.lerp(_b, 1 - Math.exp(-(5 + 3 * sk) * dt)).normalize();
      }
      const yaw = Math.atan2(-m.dir.z, m.dir.x), pitch = Math.asin(clamp(m.dir.y, -1, 1));
      _q2.setFromEuler(_e.set(m.bank, yaw, pitch, 'YZX'));
      const size = m.size * 1.28;
      this.body.setMatrixAt(m.i, _m.compose(m.pos, _q2, _s.setScalar(size)));
      const glide = lerp(clamp(Math.sin(t * 0.52 + m.beat) + 0.62, 0.18, 1), 1.0, sk);
      this.phaseData[m.i * 2] = m.beat * 2;
      this.phaseData[m.i * 2 + 1] = glide;
    }
    this.fresh = false;
    this.body.instanceMatrix.needsUpdate = true;
    this.body.geometry.attributes.aRayPhase.needsUpdate = true;
    this.skin.emissiveIntensity = lerp(0.08, 0.78, night) + clamp(storm || 0, 0, 1) * 0.42;
  }
}

// ---------------------------------------------------------------- Glimmers
// Expressive bioluminescent meadow fox-sprites: arched teardrop body + haunches,
// sculpted head & snout with big glossy eyes, separately articulated leaf-ears
// (flatten when shy, perk & swivel when curious!), wagging lantern plume tail,
// smooth yaw turns and curious head tilts.

const GLIMMERS = 14;

function glimmerGeometry(far = false) {
  const cream = new THREE.Color(0xfff1e8);
  const peach = new THREE.Color(0xf6a4c6);
  const plum = new THREE.Color(0x523f82);
  const dark = new THREE.Color(0x221836);

  // Sculpted arched fox-bunny body with plump haunches integrated smoothly into one silhouette
  const torso = tube((t) => {
    const x = lerp(-0.36, 0.26, t);
    const f = Math.sin(Math.PI * clamp(t * 0.94 + 0.03, 0, 1));
    const haunch = Math.exp(-(((t - 0.26) / 0.22) ** 2));
    return { x, y: 0.02 + haunch * 0.055, z: 0, w: 0.06 + f * (0.23 + haunch * 0.1), h: 0.06 + f * (0.21 + haunch * 0.075) };
  }, far ? 5 : 14, far ? 6 : 12);

  const bodyParts = [
    paint(torso, (c, x, y) => {
      c.copy(cream).lerp(peach, clamp(y * 3.4 + 0.18, 0, 0.92));
      if (y > 0.04 && Math.sin(x * 22) > 0.35) c.lerp(plum, 0.45);
    }),
  ];
  // Tucked paws (haunches are seamlessly part of the torso contour — no seam!)
  for (const sd of far ? [] : [1, -1]) {
    const backPaw = new THREE.CapsuleGeometry(0.065, 0.14, 2, 5);
    backPaw.rotateZ(Math.PI / 2);
    backPaw.translate(-0.08, -0.22, sd * 0.16);
    bodyParts.push(paint(backPaw, (c) => c.copy(plum)));
    const frontPaw = new THREE.CapsuleGeometry(0.052, 0.1, 2, 5);
    frontPaw.rotateZ(Math.PI / 2 - 0.25);
    frontPaw.translate(0.18, -0.2, sd * 0.12);
    bodyParts.push(paint(frontPaw, (c) => c.copy(plum)));
  }

  // The face has a continuous cheek line. Shape the bridge above the snout
  // and swell the brow into two polished lenses under the mask.
  const skull = new THREE.SphereGeometry(0.22, far ? 7 : 16, far ? 5 : 12);
  const pv = skull.attributes.position;
  for (let i = 0; i < pv.count; i++) {
    const x = pv.getX(i), y = pv.getY(i), z = pv.getZ(i);
    const socket = Math.hypot(y - 0.043, Math.abs(z) - 0.118);
    const brow = x > 0 ? 0.025 * Math.exp(-((socket / 0.064) ** 2)) : 0;
    pv.setXYZ(i, 1.14 * x + brow, y * 0.92, z * (1.113 - 0.68 * y));
  }
  skull.computeVertexNormals();
  const snout = tube((t) => ({
    x: 0.15 + t * 0.173,
    y: -0.044 + 0.03 * t,
    z: 0,
    w: 0.143 - 0.094 * t,
    h: 0.094 - 0.041 * t,
  }), far ? 2 : 5, far ? 5 : 10);
  const headParts = [
    paint(skull, (c, _x, y) => c.copy(cream).lerp(peach, clamp(y * 3.2 + 0.15, 0, 0.85))),
    paint(snout, (c) => c.copy(cream)),
    inlay(dark, 0.327, 0.008, 0, 0.025, 0.026, 0.037, 0, 0, far ? 5 : 9),
  ];
  for (const sd of far ? [] : [1, -1]) {
    // The swept cheek fins echo the shape of the leaves around the burrow.
    for (let tuft = 0; tuft < 2; tuft++) {
      const shape = tube((t) => ({
        x: 0.105 - 0.21 * t,
        y: -0.092 + tuft * 0.046 + 0.048 * t ** 2,
        z: sd * (0.147 + (0.119 + 0.035 * tuft) * t),
        w: lerp(0.075, 0.005, t),
        h: lerp(0.056, 0.004, t),
      }), 4, 5);
      headParts.push(paint(shape, (c, _x, _y, z) => c.copy(cream).lerp(tuft === 0 ? peach : plum, clamp((Math.abs(z) - 0.25) * 15, 0, 0.9))));
    }
    headParts.push(inlay(plum, 0.319, -0.037, sd * 0.024, 0.011, 0.004, 0.029, 0, -sd * 0.4, 6).rotateX(sd * -0.14));
  }
  const head = merge(headParts);
  // Keep the muzzle, nose and fins outside the animated face paint.
  const mask = new Uint8Array(head.attributes.position.count);
  mask.fill(1, 0, headParts[0].attributes.position.count);
  head.setAttribute('aMask', new THREE.BufferAttribute(mask, 1));

  // Layered heart-shaped ears. The two streaks on the inner ear point to
  // the honey-coloured light at its tip.
  const makeEar = (sd) => {
    const ear = sculptedLimb((t) => {
      const leaf = Math.sin(Math.PI * t);
      return {
        rx: 0.016 + 0.046 * leaf,
        rz: 0.022 + 0.113 * leaf ** 0.78,
        ox: -t * 0.12 + 0.046 * leaf,
        oz: sd * (t * 0.14 + 0.028 * leaf),
      };
    }, far ? 4 : 10, far ? 5 : 10);
    return paint(ear, (c, x, y, z) => {
      const leaf = Math.sin(Math.PI * y);
      const w = Math.abs(sd * z - y * 0.14 - 0.028 * leaf) / (0.022 + 0.113 * leaf ** 0.78);
      const front = x + y * 0.12 - 0.046 * leaf > 0.001;
      c.copy(peach).lerp(cream, 0.26 + w * 0.57);
      if (front && w < 0.78 && y > 0.105 && y < 0.81) {
        c.set(w < 0.22 ? 0xffb766 : 0xe56478);
      }
      if (y > 0.66 && y < 0.76) c.set(0xffbe73);
      if (y > 0.78 || w > 0.93) c.copy(plum);
    }).scale(1, 0.56, 1);
  };
  const earL = makeEar(1);
  const earR = makeEar(-1);
  const earTip = new THREE.SphereGeometry(0.047, far ? 4 : 8, far ? 3 : 6).scale(0.88, 1.42, 0.88);
  // Separate fluffy articulated lantern tail (pivoted at rump, extending along -x/+y)
  const tailGeo = paint(
    tube((t) => ({
      x: -t * 0.42,
      y: t * 0.26 + Math.sin(t * Math.PI) * 0.08,
      z: 0,
      w: 0.05 + Math.sin(Math.PI * Math.pow(t, 0.7)) * 0.14,
      h: 0.05 + Math.sin(Math.PI * Math.pow(t, 0.7)) * 0.14,
    }), far ? 4 : 8, far ? 5 : 8),
    (c, x) => c.copy(peach).lerp(cream, clamp(-x * 2.4, 0, 1)),
  );
  const tailGlow = new THREE.IcosahedronGeometry(0.105, far ? 0 : 1);
  tailGlow.translate(-0.42, 0.28, 0);

  return { body: merge(bodyParts), head, earL, earR, earLights: earTip, tail: tailGeo, lights: tailGlow };
}

// An inked orbital mask, with lids that close across both eyes. Keeping this
// on the skin lets an entire warren blink independently in a single draw.
function glimmerFace(toon, time) {
  const skin = toon.make({ color: 0xffffff, vertexColors: true });
  const base = skin.onBeforeCompile;
  skin.onBeforeCompile = (shader, renderer) => {
    base?.(shader, renderer);
    shader.uniforms.uWarrenTime = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aMask;
        uniform float uWarrenTime;
        varying vec4 vFace;
        varying float vBlink;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vFace = vec4(position, aMask);
        float id = float(gl_InstanceID);
        float phase = mod(uWarrenTime + id * 1.63, 4.15 + mod(id * 0.71, 1.4));
        vBlink = smoothstep(0.0, 0.135, abs(phase - 1.9));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vFace;
        varying float vBlink;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec2 p = vec2(abs(vFace.z), vFace.y);
        float aa = clamp(fwidth(p.x) + fwidth(p.y), 0.001, 0.018);
        if (vFace.w > 0.5 && vFace.x > 0.0) {
          vec3 fur = diffuseColor.rgb;
          vec3 dark = vec3(0.025, 0.011, 0.054);
          vec3 shell = vec3(1.0, 0.89, 0.76);
          float cheek = 0.03 - 0.094 * smoothstep(0.03, 0.22, p.x);
          fur = mix(shell, fur, smoothstep(cheek - aa, cheek + aa, p.y));
          vec2 mask = vec2((p.x - 0.118) * 1.07, p.y - 0.042 - 0.08 * (p.x - 0.118));
          float cut = 1.0 - smoothstep(0.087 - aa, 0.087 + aa, length(mask));
          fur = mix(fur, vec3(0.24, 0.058, 0.165), cut);
          vec2 eye = p - vec2(0.116, 0.042);
          eye.y += (1.0 - vBlink) * (0.007 - 4.0 * eye.x * eye.x);
          float gap = 0.008 + vBlink * 0.052;
          float lens = length(eye / vec2(0.047, gap));
          vec3 iris = mix(vec3(0.058, 0.62, 0.62), dark, smoothstep(-0.046, 0.0, eye.y));
          iris = mix(iris, dark, smoothstep(0.72, 0.85, lens));
          float pupil = 1.0 - smoothstep(0.032 - aa, 0.032 + aa, length(eye - vec2(0.0, 0.008)));
          iris = mix(iris, dark, pupil);
          float glint = 1.0 - smoothstep(0.012 - aa, 0.012 + aa, length(eye - vec2(-0.011, 0.028)));
          iris = mix(iris, vec3(1.55), glint * vBlink);
          fur = mix(fur, iris, 1.0 - smoothstep(1.0 - aa * 18.0, 1.0 + aa * 18.0, lens));
          float dot1 = length(p - vec2(0.149, -0.055));
          float dot2 = length(p - vec2(0.174, -0.046));
          fur = mix(fur, vec3(0.88, 0.22, 0.12), 1.0 - smoothstep(0.008 - aa, 0.008 + aa, min(dot1, dot2)));
          float brow = length((p - vec2(0.105, 0.112)) * vec2(0.56, 1.0));
          fur = mix(fur, shell, 1.0 - smoothstep(0.013 - aa, 0.013 + aa, brow));
          diffuseColor.rgb = fur;
        }`);
  };
  skin.customProgramCacheKey = () => 'lilac-glimmer-mask';
  return skin;
}

class Warren {
  constructor(parent, { toon, ground, field }) {
    this.ground = ground;
    this.field = field;
    const g = glimmerGeometry();
    const skin = toon.make({ color: 0xffffff, vertexColors: true });
    this.body = instanced(parent, g.body, skin, GLIMMERS);
    this.faceTime = { value: 0 };
    this.head = instanced(parent, g.head, glimmerFace(toon, this.faceTime), GLIMMERS);
    this.earL = instanced(parent, g.earL, skin, GLIMMERS);
    this.earR = instanced(parent, g.earR, skin, GLIMMERS);
    this.tail = instanced(parent, g.tail, skin, GLIMMERS);
    this.glow = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.lights = instanced(parent, g.lights, this.glow, GLIMMERS, { shadow: false, layer: 1 });
    this.earLights = instanced(parent, g.earLights, this.glow, GLIMMERS * 2, { shadow: false, layer: 1 });
    this._gCol = new THREE.Color(0xffe58a);
    this._shyCol = new THREE.Color(0x7fb4ff);
    this._curCol = new THREE.Color(0xffe27a);
    this._replyCol = new THREE.Color(0x69fff1);
    this._flashA = new THREE.Color(0xb8f6ff);
    this._flashB = new THREE.Color(0xff7ce6);
    for (let i = 0; i < GLIMMERS; i++) {
      this.lights.setColorAt(i, this._gCol);
      this.earLights.setColorAt(i * 2, this._gCol);
      this.earLights.setColorAt(i * 2 + 1, this._gCol);
    }
    this.rand = rng(977);
    this.home = new THREE.Vector2();
    this.members = Array.from({ length: GLIMMERS }, (_, i) => ({
      i, pos: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(),
      yaw: 0, targetYaw: 0, hop: 1, len: 0.3, wait: 0, size: this.rand.range(0.85, 1.28), shy: 0, startled: 0, tilt: 0, earPose: 0,
      look: 0, lift: 0,
    }));
    this.onHop = null;
    this.reset();
  }

  get isStartled() {
    return this.members.some((m) => m.startled > 0);
  }

  disturb(origin, radius, intensity = 1) {
    let count = 0;
    let nearest = null;
    let nearestD = Infinity;
    const r = Math.max(1, radius);
    const kInt = clamp(intensity, 0.1, 2.5);
    for (const m of this.members) {
      const d = Math.hypot(m.pos.x - origin.x, m.pos.z - origin.z);
      if (d > r) continue;
      const prox = clamp(1 - d / r, 0.15, 1);
      const dur = clamp(5.0 + 4.0 * clamp(prox * kInt, 0, 1), 5.0, 9.0);
      m.startled = Math.max(m.startled, dur);
      m.shy = Math.max(m.shy, dur);
      m.wait = Math.min(m.wait, 0.02);
      count += 1;
      if (d < nearestD) { nearestD = d; nearest = m; }
    }
    return { count, nearest };
  }

  reset() {
    this.still = 0;
    this.reply = 0;
    this.faceTime.value = 0;
    this._settle(-44, -66);
  }

  _settle(x, z) {
    const r = this.rand;
    let best = -1, bx = x, bz = z;
    for (let k = 0; k < 40; k++) {
      const a = r.range(0, Math.PI * 2), d = r.range(0, 26), px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      const v = this.field.density(px, pz);
      if (v > best) { best = v; bx = px; bz = pz; }
    }
    if (best < 0.35) return false;
    this.home.set(bx, bz);
    for (const m of this.members) {
      const a = m.i * 2.4, d = 1 + 1.9 * Math.sqrt(m.i);
      m.pos.set(bx + Math.cos(a) * d, 0, bz + Math.sin(a) * d);
      m.pos.y = this.ground(m.pos.x, m.pos.z);
      m.from.copy(m.pos); m.to.copy(m.pos); m.hop = 1; m.wait = r.range(0, 3);
      m.yaw = m.targetYaw = r.range(0, 6); m.shy = 0; m.startled = 0; m.tilt = 0; m.earPose = 0;
      m.look = m.lift = 0;
    }
    return true;
  }

  update(dt, t, { viewer, speed, facing, night, outdoors, storm = 0 }) {
    const r = this.rand;
    this.faceTime.value = t;
    this.reply = Math.max(0, this.reply - dt);
    this.still = speed < 0.4 ? this.still + dt : 0;
    if (outdoors && Math.hypot(viewer.x - this.home.x, viewer.z - this.home.y) > 105) {
      const a = facing + r.range(-0.9, 0.9), d = r.range(58, 78);
      this._settle(viewer.x - Math.sin(a) * d, viewer.z - Math.cos(a) * d);
    }
    for (const m of this.members) {
      const dx = m.pos.x - viewer.x, dz = m.pos.z - viewer.z, d = Math.hypot(dx, dz) || 1;
      if (d < 11 && speed > 3.9) m.shy = Math.max(m.shy, 2.4);
      m.shy = Math.max(0, m.shy - dt);
      m.startled = Math.max(0, m.startled - dt);
      const curious = this.still > 1.6 && d < 20 && m.shy <= 0 && m.startled <= 0;

      if (m.hop < 1) {
        m.hop = Math.min(1, m.hop + dt / m.len);
        m.pos.lerpVectors(m.from, m.to, m.hop);
        m.pos.y += Math.sin(Math.PI * m.hop) * (m.startled > 0 ? 1.05 : m.shy > 0 ? 0.95 : 0.48);
        if (m.hop >= 1) { m.wait = m.startled > 0 ? 0.04 : m.shy > 0 ? 0.03 : r.range(0.15, 2.6); this.onHop?.(m.pos, d); }
      } else if ((m.wait -= dt) <= 0) {
        let a = r.range(0, Math.PI * 2), hop = r.range(0.5, 1.3);
        const hx = this.home.x - m.pos.x, hz = this.home.y - m.pos.z, hd = Math.hypot(hx, hz);
        if (m.startled > 0) {
          if (hd > 1.8) { a = Math.atan2(-hz, hx); hop = Math.min(2.6, hd); }
          else { a = Math.atan2(-dz, dx); hop = 0; }
        } else if (m.shy > 0) { a = Math.atan2(-dz, dx) + r.range(-0.5, 0.5); hop = 2.4; }
        else if (curious) { a = Math.atan2(dz, -dx) + r.range(-0.4, 0.4); hop = d > 2.2 + (m.i % 4) * 0.7 ? Math.min(1.2, d - 1.6) : 0; }
        else if (hd > 10) a = Math.atan2(-hz, hx);
        m.targetYaw = a;
        m.wait = m.startled > 0 ? 0.18 : curious ? r.range(0.5, 1.4) : 0.3;
        const x = m.pos.x + Math.cos(a) * hop, z = m.pos.z - Math.sin(a) * hop;
        const crowded = this.members.some((o) => o !== m && Math.hypot(o.to.x - x, o.to.z - z) < 0.75 * (o.size + m.size) * 0.72);
        if (hop > 0 && (!crowded || m.startled > 0) && (this.field.density(x, z) > 0.04 || m.startled > 0)) {
          m.from.copy(m.pos); m.from.y = this.ground(m.pos.x, m.pos.z);
          m.to.set(x, this.ground(x, z), z); m.hop = 0; m.len = m.startled > 0 ? 0.24 : m.shy > 0 ? 0.3 : 0.36;
        }
      }

      // The answer runs from neighbour to neighbour. Only the neck, ears
      // and lights respond, so it never changes a hop or the seeded route.
      const beat = 2.6 - this.reply - m.i * 0.07;
      const answer = Math.sin(Math.PI * clamp(beat / 1.5, 0, 1)) ** 2;
      const listening = curious || answer > 0.03;
      m.yaw += angleTo(m.yaw, m.targetYaw) * Math.min(1, dt * (m.shy > 0 ? 14 : 7.5));
      const wantTilt = listening && m.hop >= 1 ? Math.sin(t * 1.4 + m.i * 1.9) * 0.28 : 0;
      m.tilt = damp(m.tilt, wantTilt, 5, dt);
      const toward = clamp(angleTo(m.yaw, Math.atan2(dz, -dx)), -0.55, 0.55);
      m.look = damp(m.look, listening ? toward : 0, 8, dt);
      const pitch = Math.atan2(viewer.y + 1.14 - m.pos.y, d);
      m.lift = damp(m.lift, listening ? clamp(pitch, -0.22, 0.55) : 0, 6, dt);
      const wantEar = m.startled > 0 ? 1.15 : m.shy > 0 ? 0.98 : listening ? -0.12 : 0.22;
      m.earPose = damp(m.earPose, wantEar, 7, dt);

      const air = m.hop < 1 ? Math.sin(Math.PI * m.hop) : 0;
      const crouch = m.hop >= 1 && m.wait < 0.14 ? 0.86 : 1;
      const stretch = (1 + Math.sin(t * 4.5 + m.i) * 0.025 + air * 0.18) * crouch;
      const bodyPitch = m.hop < 1 ? (0.5 - m.hop) * 0.75 : (1 - crouch) * -0.35;

      _q2.setFromEuler(_e.set(0, m.yaw, bodyPitch, 'YXZ'));
      _a.copy(m.pos); _a.y += 0.28 * m.size * crouch;
      _s.set(m.size / Math.sqrt(stretch), m.size * stretch, m.size / Math.sqrt(stretch));
      this.body.setMatrixAt(m.i, _m.compose(_a, _q2, _s));

      // Head positioned forward & slightly up with adorable curious tilt
      const headPos = _b.set(0.24, 0.14 + 0.075 * answer, 0).multiplyScalar(m.size).applyQuaternion(_q2).add(_a);
      _q.setFromEuler(_e.set(m.tilt, m.yaw + m.look, bodyPitch * 0.45 + m.lift + 0.18 * answer, 'YXZ'));
      this.head.setMatrixAt(m.i, _m.compose(headPos, _q, _s.setScalar(m.size)));

      // Articulated leaf ears + glowing ear-tip lanterns
      for (const sideIdx of [0, 1]) {
        const sd = sideIdx === 0 ? 1 : -1;
        const earRoot = _c.set(0.02, 0.17, sd * 0.1).multiplyScalar(m.size).applyQuaternion(_q).add(headPos);
        const earSwivel = listening ? Math.sin(t * 3.2 + m.i + sideIdx * 1.4) * 0.16 + answer * 0.48 : 0;
        const earQ = _q2.copy(_q).multiply(_q3.setFromEuler(_e.set(sd * (0.14 + earSwivel), 0, m.earPose, 'YXZ')));
        const mesh = sideIdx === 0 ? this.earL : this.earR;
        mesh.setMatrixAt(m.i, _m.compose(earRoot, earQ, _s.setScalar(m.size)));
        const tipPos = _d.set(-0.12, 0.57, sd * 0.14).multiplyScalar(m.size).applyQuaternion(earQ).add(earRoot);
        this.earLights.setMatrixAt(m.i * 2 + sideIdx, _m.compose(tipPos, earQ, _s.setScalar(m.size)));
      }

      // Wagging lantern tail + mood-driven per-instance bioluminescence (cool blue when shy, warm honey-gold when curious!)
      const tailRoot = _c.set(-0.3, 0.04, 0).multiplyScalar(m.size).applyQuaternion(_q2.setFromEuler(_e.set(0, m.yaw, bodyPitch, 'YXZ'))).add(_a);
      const wag = Math.sin(t * (curious ? 8.5 : 4.2) + m.i * 2.1) * (curious ? 0.34 : 0.14);
      _q.setFromEuler(_e.set(0, m.yaw + wag, bodyPitch * 0.5 + air * 0.45, 'YXZ'));
      this.tail.setMatrixAt(m.i, _m.compose(tailRoot, _q, _s.setScalar(m.size)));
      this.lights.setMatrixAt(m.i, _m);
      const moodK = lerp(0.75, 1.18, night);
      const stormGlow = clamp(storm || 0, 0, 1);
      if (m.startled > 0) {
        const strobe = 0.5 + 0.5 * Math.sin(t * 18 + m.i * 1.3);
        this._gCol.copy(this._flashA).lerp(this._flashB, strobe).multiplyScalar(moodK * (1.35 + strobe * 0.55));
      } else {
        this._gCol.copy(m.shy > 0 ? this._shyCol : this._curCol).multiplyScalar(moodK * (curious ? 1.18 : m.shy > 0 ? 0.82 : 0.96));
        this._gCol.lerp(this._replyCol, Math.max(answer, stormGlow * 0.58)).multiplyScalar(1 + answer * 0.6 + stormGlow * 0.35);
      }
      this.lights.setColorAt(m.i, this._gCol);
      this.earLights.setColorAt(m.i * 2, this._gCol);
      this.earLights.setColorAt(m.i * 2 + 1, this._gCol);
    }
    for (const x of [this.body, this.head, this.earL, this.earR, this.tail, this.lights, this.earLights]) x.instanceMatrix.needsUpdate = true;
    this.lights.instanceColor.needsUpdate = true;
    this.earLights.instanceColor.needsUpdate = true;
  }
}

// ------------------------------------------------------------------- Fauna

// Always use the same collision mesh across LoD switches. Instance matrices
// include every motion of the gait, joints, head tracking and banking.
const hullBox = new THREE.Box3();
class AnimalHull extends WildlifeHull {
  constructor(group, mesh, part, i, geometry, box, flock) {
    super(flock ? 'skyray' : 'strider', part, group, geometry);
    this.mesh = mesh;
    this.i = i;
    this.matrix = new THREE.Matrix4();
    this.flock = flock;
    this.flex = geometry.attributes.aFlex;
    this.box = box;
  }

  update() {
    if (this.part === 'sac' && !this.mesh.visible) {
      if (this.posed) this.hide();
      return;
    }
    this.mesh.getMatrixAt(this.i, this.matrix);
    if (this.part === 'sac' && this.matrix.equals(ZERO)) {
      this.hide(); // deflated throat sac
      return;
    }
    this.pose(hullBox.copy(this.box).applyMatrix4(this.matrix));
  }

  transform(index, p) {
    if (this.flock) {
      // Match the vertex shader before the bank, heading and scale.
      const t = this.flock.timeUniform.value;
      const phase = this.flock.phaseData[this.i * 2], glide = this.flock.phaseData[this.i * 2 + 1];
      const span = this.flex.getX(index), chord = this.flex.getY(index), tail = this.flex.getZ(index);
      p.y += Math.sin(t * 3.1 + phase - span * 2.5 - chord * 1.4) * span ** 1.32 * 1.15 * glide + span * span * 0.22;
      p.z += Math.sin(t * 2.8 + phase - tail * 4.4) * tail * tail * 0.65;
      p.y += Math.cos(t * 2.4 + phase - tail * 3.8) * tail * 0.22;
    }
    p.applyMatrix4(this.matrix);
  }
}

export class Fauna {
  // `on` hooks: step(pos, size) as a strider's foot lands, call(species, pos), startle(species, pos, intensity).
  constructor(scene, { toon, ground, field, mesas, gate, water = LAGOON, camera, on = {} }) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.herd = new Herd(this.group, { toon, ground, mesas, gate, water });
    this.flock = new Flock(this.group, { toon });
    this.warren = new Warren(this.group, { toon, ground, field });
    this.camera = camera;
    const distantRay = rayGeometry(true);
    distantRay.setAttribute('aRayPhase', this.flock.body.geometry.attributes.aRayPhase);
    this.detail = [
      new WildlifeDetail(this.herd, striderGeometry(true), 95, 20),
      new WildlifeDetail(this.flock, { body: distantRay }, 64, 11),
      new WildlifeDetail(this.warren, glimmerGeometry(true), 32, 2.5),
    ];
    this.obstacles = [];
    const herdGroups = this.herd.members.map((member) => ({
      member, reachSq: (26 * member.s + 18) ** 2, hulls: [], active: false,
    }));
    const flockGroups = this.flock.members.map((member) => ({
      member, reachSq: (14 * member.size + 18) ** 2, hulls: [], active: false,
    }));
    this._hullGroups = [...herdGroups, ...flockGroups];
    this._species = [this.herd, this.flock, this.warren];
    this._speciesHullGroups = [herdGroups, flockGroups, null];
    this._accum = [0, 0, 0];
    this._inView = [false, false, false];
    this._stepped = [false, false, false];
    const cover = (part, mesh, groups, flock) => {
      const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
      const box = new THREE.Box3().setFromBufferAttribute(g.attributes.position);
      if (flock) box.expandByVector(new THREE.Vector3(0, 1.6, 0.65));
      const per = mesh.count / groups.length;
      for (let i = 0; i < mesh.count; i++) {
        const hull = new AnimalHull(this.group, mesh, part, i, g, box, flock);
        this.obstacles.push(hull);
        groups[Math.floor(i / per)].hulls.push(hull);
      }
    };
    for (const part of ['body', 'neckSeg', 'head', 'jaw', 'sac', 'tailSeg', 'tailLantern', 'thigh', 'shin', 'kneeCap', 'hoof']) {
      cover(part, this.herd[part], herdGroups);
    }
    cover('body', this.flock.body, flockGroups, this.flock);
    this.herd.onStep = (p, s) => on.step?.(p, s);
    this.on = on;
    this._spot = { strider: new THREE.Vector3(), skyray: new THREE.Vector3(), glimmer: new THREE.Vector3() };
    this._called = 9;
    this._posed = false;
  }

  reset() {
    this.herd.reset(); this.flock.reset(); this.warren.reset();
    for (const o of this.obstacles) o.hide();
    for (const g of this._hullGroups) g.active = false;
    this._accum.fill(0);
    this._inView.fill(false);
    this._called = 9;
    this._posed = false;
  }

  _hideHulls() {
    for (const g of this._hullGroups) {
      if (!g.active) continue;
      for (const o of g.hulls) o.hide();
      g.active = false;
    }
  }

  _hasNearCollider(groups, ctx) {
    if (!groups || ctx.collide === false) return false;
    const colliders = ctx.colliders;
    if (!colliders || !colliders.length) return false;
    for (const g of groups) {
      const p = g.member.pos;
      for (let i = 0; i < colliders.length; i++) {
        if (p.distanceToSquared(colliders[i]) <= g.reachSq) return true;
      }
    }
    return false;
  }

  _updateHulls(ctx, stepped) {
    if (ctx.collide === false) {
      this._hideHulls();
      return;
    }
    const colliders = ctx.colliders;
    for (let s = 0; s < 2; s++) {
      const groups = this._speciesHullGroups[s];
      if (!stepped[s]) {
        if (colliders) {
          for (const g of groups) {
            if (!g.active) continue;
            for (const o of g.hulls) o.hide();
            g.active = false;
          }
        }
        continue;
      }
      if (!colliders) {
        for (const g of groups) {
          for (const o of g.hulls) o.update();
          g.active = true;
        }
        continue;
      }
      for (const g of groups) {
        let near = false;
        const p = g.member.pos;
        for (let i = 0; i < colliders.length; i++) {
          if (p.distanceToSquared(colliders[i]) <= g.reachSq) { near = true; break; }
        }
        if (near) {
          for (const o of g.hulls) o.update();
          g.active = true;
        } else if (g.active) {
          for (const o of g.hulls) o.hide();
          g.active = false;
        }
      }
    }
  }

  // The animal a person looking along `dir` from `eye` most likely means.
  spot(species, eye, dir) {
    const list = species === 'strider' ? this.herd.members : species === 'skyray' ? this.flock.members : this.warren.members;
    let best = null, score = Infinity;
    for (const m of list) {
      _a.subVectors(m.pos, eye);
      const d = _a.length();
      const s = (1 - _a.dot(dir) / d) * 60 + d * (species === 'skyray' ? 0.09 : 1);
      if (s < score) { score = s; best = m; }
    }
    const out = this._spot[species].copy(best.pos);
    if (species === 'glimmer') out.y += 0.35;
    return out;
  }

  // Responses are visual only. The recording and its audio belong to the player.
  answer(species) {
    if (species === 'skyray') this.flock.reply.value = 2.6;
    else if (species === 'glimmer') this.warren.reply = 2.6;
    else if (species === 'strider') for (const m of this.herd.members) this.herd.call(m);
  }

  // Evaluate herds, flocks, and warrens within `radius` of a combat/shockwave/flyover origin.
  disturb(origin, radius, intensity = 1) {
    if (!origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.z) || !Number.isFinite(radius) || radius <= 0 || !Number.isFinite(intensity) || intensity <= 0) {
      return { striders: 0, skyrays: 0, glimmers: 0, disturbed: false };
    }
    const striders = this.herd.disturb(origin, radius, intensity);
    const skyrays = this.flock.disturb(origin, radius, intensity);
    const glimmers = this.warren.disturb(origin, radius, intensity);
    if (striders.count > 0) {
      this.on.startle?.('strider', striders.nearest.pos, intensity);
      this.on.call?.('striderStartle', striders.nearest.pos);
    } else if (skyrays.count > 0) {
      this.on.startle?.('skyray', skyrays.nearest.pos, intensity);
    } else if (glimmers.count > 0) {
      this.on.startle?.('glimmer', glimmers.nearest.pos, intensity);
    }
    return {
      striders: striders.count,
      skyrays: skyrays.count,
      glimmers: glimmers.count,
      disturbed: striders.count + skyrays.count + glimmers.count > 0,
    };
  }

  update(dt, t, ctx) {
    const wasVisible = this.group.visible;
    if (!ctx.visible) {
      if (wasVisible) this._hideHulls();
      this._accum.fill(0);
      this._inView.fill(false);
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    const forceAll = !this._posed || !wasVisible;
    const eye = this.camera?.position ?? ctx.viewer;
    const zoom = this.camera ? Math.max(1, 0.7 / Math.tan(this.camera.getEffectiveFOV() * Math.PI / 360)) : 1;

    if (dt === 0 && !forceAll) {
      if (ctx.collide === false) this._hideHulls();
      for (const detail of this.detail) detail.update(eye, zoom);
      return;
    }

    if (dt > 0) this.flock.timeUniform.value = t;
    if (this.camera) {
      this.camera.updateMatrixWorld();
      _frustum.setFromProjectionMatrix(_projScreen.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    }
    if (!forceAll) {
      for (const detail of this.detail) detail.update(eye, zoom);
    }

    const stepped = this._stepped;
    for (let s = 0; s < 3; s++) {
      const detail = this.detail[s];
      const inView = !this.camera || (!forceAll && _frustum.intersectsSphere(detail.bound));
      const nearCollider = this._hasNearCollider(this._speciesHullGroups[s], ctx);
      const force = forceAll || !this.camera || nearCollider || (inView && !this._inView[s]);
      const interval = force || (inView && ctx.outdoors && !detail.far) ? 0 : inView ? FAR_STEP : OFF_STEP;
      this._accum[s] += dt;
      if (force || this._accum[s] >= interval) {
        const stepDt = Math.min(this._accum[s], MAX_STEP_DT);
        this._accum[s] = 0;
        this._species[s].update(stepDt, t, ctx);
        detail.update(eye, zoom);
        stepped[s] = true;
        this._inView[s] = !this.camera || _frustum.intersectsSphere(detail.bound);
      } else {
        stepped[s] = false;
        this._inView[s] = inView;
      }
    }

    this._updateHulls(ctx, stepped);
    this._posed = true;

    if (dt > 0 && (this._called -= dt) <= 0) {
      this._called = 9 + (Math.sin(t * 12.9898) * 0.5 + 0.5) * 12;
      const species = SONGS[Math.floor(t) % 3].id;
      const m = species === 'strider' ? this.herd.members[Math.floor(t * 7) % HERD.length] : species === 'skyray' ? this.flock.members[0] : this.warren.members[0];
      if (species === 'strider') this.herd.call(m);
      this.on.call?.(species, m.pos);
    }
  }
}
