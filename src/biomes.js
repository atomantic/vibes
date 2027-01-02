// Distinct Serath Surface Biomes & Signature No Man's Sky Landmarks:
//   1. Bioluminescent Fungal Grove (Western Basin) — curved organic stalks, radial gill ribs, cap speckles, baby clusters & spores
//   2. Crashed Freighter `KSS Albatross` (Eastern Rim) — beveled prow, Command Bridge, torn mid-hull girder breach, smoke/spark plumes & impact debris
//   3. First Choir Basalt Canyon & Monumental Resonant Arches (Northern Frontier) — stepped keystones, dais plazas, glowing rune conduits & spinning rings
//   4. Procedural Alien Bulb-Flora scattered across the valleys for rich mid-scale horizon depth!
// Built from instanced/merged Three.js primitives with zero external dependencies.
import * as THREE from 'three';
import { Builder, noGlow } from './builder.js';
import { shipNameTexture } from './textures.js';
import { rng, cameraZoomScale, inEffectRange } from './util.js';
import { capCollider, stalkColliders } from './fungal.js';
import { meshSolid } from './staticHull.js';
import { BIOME_SITES } from './worldData.js';

const STALK_SIDES = 10, BURST_SPORES = 16, MAX_BURSTS = 8;
const SPORE_ENTER = 105, SPORE_EXIT = 118;
const SMOKE_ENTER = 135, SMOKE_EXIT = 150;
const WRECK_DETAIL_ENTER = 90, WRECK_DETAIL_EXIT = 102;

// Gently curved organic fungal stalk geometry with flared root buttress & upper annulus ring (0..1 along +y)
function buildCurvedStalkGeo(far = false) {
  const segs = far ? 4 : 10, sides = far ? 6 : STALK_SIDES;
  const pos = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const flare = Math.exp(-t * 6.5) * 0.42;
    const ring = Math.exp(-(((t - 0.72) / 0.05) ** 2)) * 0.16;
    const rad = (0.52 - t * 0.24) + flare + ring;
    const bendX = Math.sin(t * Math.PI * 0.85) * 0.22;
    const bendZ = Math.sin(t * Math.PI * 1.15) * 0.1;
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      pos.push(bendX + Math.cos(a) * rad, t, bendZ + Math.sin(a) * rad);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j, b = i * sides + ((j + 1) % sides);
      idx.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// A bright centre fading to deep plum, then a thin lip of hot pink. Both
// meshes use the same profile so the illuminated edge survives at a distance.
function capGeometry(far = false) {
  const g = new THREE.SphereGeometry(1, far ? 10 : 20, far ? 5 : 10, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const pos = g.attributes.position, colors = [];
  const top = new THREE.Color(0xffb1e8), flank = new THREE.Color(0xae54bf);
  const shade = new THREE.Color(0x472061), edge = new THREE.Color(0xff84b8), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i), angle = Math.atan2(pos.getX(i), pos.getZ(i));
    c.copy(flank).lerp(top, THREE.MathUtils.smoothstep(y, 0.52, 1))
      .lerp(shade, 1 - THREE.MathUtils.smoothstep(y, 0, 0.48))
      .lerp(edge, 1 - THREE.MathUtils.smoothstep(y, -0.18, 0));
    const lobe = Math.sin(5 * angle) * (1 - y);
    c.multiplyScalar(1 + lobe * 0.16);
    colors.push(c.r, c.g, c.b);
    pos.setY(i, y * 0.48 + 0.035 * lobe);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

// 12 radial glowing gill ribs + translucent rim halo under each fungal umbrella (replaces blinding solid cyan disk!)
function buildRadialGillsGeo(far = false) {
  const b = new Builder({ asyncInk: true });
  const dummy = new THREE.MeshBasicMaterial();
  for (let i = 0; i < 12; i += far ? 2 : 1) {
    const a = (i / 12) * Math.PI * 2;
    const rib = new THREE.BoxGeometry(0.05, 0.08, 0.86);
    rib.translate(0, -0.04, 0.46);
    rib.rotateY(a);
    b.add(rib, dummy, { ink: false });
  }
  const rim = new THREE.TorusGeometry(0.88, 0.045, far ? 3 : 5, far ? 10 : 18);
  rim.rotateX(Math.PI / 2);
  rim.translate(0, -0.02, 0);
  b.add(rim, dummy, { ink: false });
  const grp = b.finish(new THREE.Group());
  const mesh = grp.children.find((c) => c.isMesh);
  return mesh.geometry;
}

// Glowing dorsal bioluminescent speckles dotted across each mushroom cap
function buildCapSpotsGeo(far = false) {
  const b = new Builder({ asyncInk: true });
  const dummy = new THREE.MeshBasicMaterial();
  for (let i = 0; i < 7; i++) {
    const a = i * 2.39996;
    const rad = i === 0 ? 0.14 : 0.36 + (i % 3) * 0.18;
    const y = Math.sqrt(Math.max(0.05, 1 - rad * rad));
    const h = y * 0.48 + Math.cos(a * 5) * (1 - y) * 0.035 + 0.015;
    const dot = new THREE.SphereGeometry(0.085 - (i % 2) * 0.02, far ? 4 : 6, far ? 3 : 5);
    dot.scale(1, 0.45, 1);
    dot.translate(Math.cos(a) * rad, h, Math.sin(a) * rad);
    b.add(dot, dummy, { ink: false });
  }
  const grp = b.finish(new THREE.Group());
  return grp.children.find((c) => c.isMesh).geometry;
}

// The Ground Link brings Serath's moths back to the freighter. Each instance
// is one half of the body and one wing. The two halves hinge independently
// around the same axis, keeping all sixteen moths in one unlit draw.
const MOTHS = 16;
function wreckMoths() {
  const g = new THREE.BufferGeometry();
  const root = [0, 0, 0], front = [0.04, 0, -0.12], back = [0.04, 0, 0.12];
  const tip = [0.29, 0.025, 0], mid = [0.17, 0.045, 0];
  const verts = [], colors = [];
  for (const sign of [-1, 1]) {
    const out = [0.265, 0.025, 0.14 * sign], base = sign === 1 ? back : front;
    for (const p of [root, base, mid, base, mid, out, mid, out, tip, root, mid, tip]) {
      verts.push(...p);
      if (p === root || p === base) colors.push(0.16, 0.04, 0.18);
      else if (p === mid) colors.push(1, 0.45, 0.12);
      else colors.push(1, 0.91, 0.58);
    }
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const mesh = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), MOTHS * 2);
  mesh.layers.set(1);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(-5, 4.6, 8), 6);
  mesh.visible = false;
  return mesh;
}

// A two-tone moth on a dark landing pennant stays legible against the
// sunlit tops. Keep depth testing so these vanish behind the canopy.
function roostMarkers() {
  const vertices = [], colors = [];
  const face = (hex, z, ...points) => {
    const color = new THREE.Color(hex);
    for (let i = 2; i < points.length; i++) {
      for (const [x, y] of [points[0], points[i - 1], points[i]]) {
        vertices.push(x, y, z);
        colors.push(color.r, color.g, color.b);
      }
    }
  };
  face(0x231d37, 0, [-0.5, 0.29], [0, 0.52], [0.5, 0.29], [0.5, -0.18], [0, -0.67], [-0.5, -0.18]);
  for (const s of [-1, 1]) {
    face(0xffac32, 0.01, [0, -0.59], [0.43 * s, -0.16], [0.43 * s, -0.07], [0, -0.44]);
    face(0xffac32, 0.01, [0.045 * s, 0.045], [0.38 * s, 0.24], [0.29 * s, -0.03], [0.05 * s, -0.08]);
    face(0xffed9c, 0.01, [0.065 * s, -0.11], [0.23 * s, -0.08], [0.17 * s, -0.2], [0.06 * s, -0.24]);
  }
  face(0xfffbee, 0.01, [0, 0.16], [0.045, -0.06], [0, -0.26], [-0.045, -0.06]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const markers = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), 3);
  markers.layers.set(1);
  return markers;
}

// The bulb-tree carries a honey-coloured ovule in two whorls of fleshy
// leaves. A stiff central fold gives each leaf a highlight even in profile.
function bulbTree() {
  const trunk = new THREE.CylinderGeometry(1, 1, 1, 7, 6).translate(0, 0.5, 0);
  const p = trunk.attributes.position, bark = [];
  const shadow = new THREE.Color(0x292342), wood = new THREE.Color(0x925c77), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i), bend = Math.sin(t * Math.PI), rib = Math.cos(t * Math.PI * 6);
    const radius = 0.23 + (1 - t) ** 5 * 0.47 + t ** 8 * 0.18 + 0.035 * rib;
    p.setX(i, p.getX(i) * radius + 0.39 * bend);
    p.setZ(i, p.getZ(i) * radius + 0.16 * Math.sin(t * Math.PI * 2));
    c.copy(shadow).lerp(wood, 0.15 + 0.33 * t + rib * 0.13);
    bark.push(c.r, c.g, c.b);
  }
  trunk.setAttribute('color', new THREE.Float32BufferAttribute(bark, 3));
  trunk.computeVertexNormals();

  const crown = new THREE.BufferGeometry(), pos = [], colors = [], indices = [];
  const vertex = (x, y, z, hex) => {
    pos.push(x, y, z);
    c.setHex(hex);
    colors.push(c.r, c.g, c.b);
    return pos.length / 3 - 1;
  };
  for (let k = 0; k < 13; k++) {
    const inner = k >= 8;
    const a = k * 2.399963, ca = Math.cos(a), sa = Math.sin(a);
    const span = (inner ? 0.66 : 1.22) * (0.9 + Math.sin(k * 5) * 0.1);
    const lift = inner ? 0.64 + Math.cos(k * 4) * 0.16 : -0.44 + Math.cos(k * 4) * 0.22;
    const point = (d, h, w, color) => vertex(ca * d * span - sa * w, h, sa * d * span + ca * w, color);
    const root = point(0, -0.17, 0, 0x17324f);
    const width = inner ? 0.21 : 0.29;
    for (const side of [-1, 0, 1]) {
      point(0.36, (inner ? 0.21 : 0.04) + (side ? 0.09 : 0), width * side * 0.72, side ? 0x308597 : 0x184467);
    }
    for (const side of [-1, 0, 1]) {
      point(0.74, (inner ? 0.58 : 0.16) + lift * 0.2 - (side ? 0.12 : 0), width * side, side ? 0x42a7a7 : 0x72e3bf);
    }
    const tip = point(1, lift, 0.11, inner ? 0xd6ffbc : 0x8bffd7);
    for (let side = 0; side < 2; side++) {
      const i = root + 1 + side;
      indices.push(root, i + 1, i, i, i + 1, i + 3, i + 1, i + 4, i + 3, i + 3, i + 4, tip);
    }
  }
  const base = vertex(0, 0.04, 0, 0xb73468), top = vertex(0, 1.18, 0, 0xfff7b5);
  for (let k = 0; k < 7; k++) {
    const a = k / 7 * Math.PI * 2;
    vertex(0.27 * Math.cos(a), 0.66, 0.27 * Math.sin(a), k % 2 ? 0xff9142 : 0xffcb65);
    const i = top + 1 + k, j = top + 1 + (k + 1) % 7;
    indices.push(base, i, j, top, j, i);
  }
  crown.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  crown.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  crown.setIndex(indices);
  crown.computeVertexNormals();
  return { trunk, crown };
}

// Builder has already applied the bow or stern tilt when it calls add().
// Keep the individual solids in world space even after the draw calls merge.
class WreckBuilder extends Builder {
  constructor(wreck, obstacles) {
    super();
    wreck.updateMatrix();
    this.transform = wreck.matrix;
    this.obstacles = obstacles;
  }

  add(geometry, material, options) {
    super.add(geometry, material, options);
    if (options?.paint) return; // the panel behind it already blocks movement
    if (options?.terrain) {
      this.floor = meshSolid(geometry, this.transform);
      return;
    }
    const surface = geometry.type === 'DodecahedronGeometry' ? 'dust' : 'hull';
    this.obstacles.push(meshSolid(geometry, this.transform, { wreck: true, surface }));
  }
}

// Two independent frames keep the plates, scorched seams and lettering
// attached to each side of the break. All the small pieces go into the
// wreck's existing merged batches. +X faces the nose, +Z the broken wing.
function freighterHull(b, mats, hull, metal, rust) {
  const black = mats?.dark ?? metal, teal = mats?.shipTeal ?? rust;
  const lamp = mats?.engineGlow ?? hull;
  const stern = new THREE.Matrix4().makeRotationZ(-0.32).setPosition(-7.5, 4.95, 0);
  const nose = new THREE.Matrix4().makeRotationY(0.18).multiply(new THREE.Matrix4().makeRotationZ(-0.22)).setPosition(9.8, 2.1, 0.8);
  const aft = { matrix: stern }, fore = { matrix: nose };
  const name = typeof document !== 'undefined' && noGlow(new THREE.MeshBasicMaterial({
    map: shipNameTexture('ALBATROSS', 'KSS'), transparent: true, depthWrite: false,
  }));

  // Ribbed cargo hold, tiered bridge and the remaining vertical stabiliser.
  b.box(16.8, 5.2, 8, hull, 0, 0, 0, aft);
  b.box(16, 1, 6.4, black, -0.24, 2.83, 0, aft);
  b.box(6.1, 2.85, 4.8, metal, -0.6, 4.15, 0, aft);
  b.box(6.9, 0.5, 5.1, hull, -0.95, 5.75, 0, aft);
  b.box(6.7, 0.15, 5, teal, -1.15, 6.03, 0, aft);
  b.box(4.25, 5.5, 0.6, rust, -6.42, 4.15, 0, { ...aft, rotZ: 0.54 });
  b.box(0.42, 5.5, 0.67, hull, -5.45, 4.15, 0, { ...aft, rotZ: 0.54 });
  b.box(0.2, 3, 0.24, black, -13.9, 12.05, 0, { rotZ: 0.22 });
  b.box(1.15, 0.22, 0.3, metal, -14, 12.46, 0, { rotZ: 0.22 });
  for (const x of [-7.8, -4.6, -1.4, 1.8, 5, 8.13]) {
    b.box(0.45, 5.77, 8.32, black, x, 0, 0, aft);
    b.box(0.32, 4.42, 8.42, metal, x, 0.12, 0, aft);
  }
  b.box(4.45, 1.3, 4.4, black, 0.43, 4.66, 0, aft);
  for (let i = -2; i <= 2; i++) {
    b.box(0.14, 0.73, 0.64, i === 1 ? black : lamp, 2.68, 4.76, i * 0.77, { ...aft, ink: false });
  }

  // Forward cabin and a sloped, partly buried cockpit.
  b.box(10.5, 4.4, 6.8, hull, 0, 0, 0, fore);
  b.box(7.5, 0.52, 5.37, metal, 0.04, 2.32, 0, fore);
  b.box(5.62, 1.36, 4.26, black, 0.34, 2.82, 0, fore);
  b.box(4.55, 0.33, 4.61, teal, 0, 3.57, 0, fore);
  b.box(2.6, 1.58, 4.24, metal, 3.35, 2.43, 0, { ...fore, rotZ: -0.58 });
  b.box(1.2, 4.65, 6.86, black, -4.71, 0, 0, fore);
  b.box(0.34, 4.8, 7, rust, -4.32, 0, 0, fore);
  b.box(0.34, 4.8, 7, teal, 4.7, 0, 0, fore);

  for (const side of [-1, 1]) {
    const engine = side * 5.2;
    b.cyl(2.15, 2.47, 9.8, 12, metal, -6.3, 0, engine, { ...aft, rotZ: Math.PI / 2 });
    for (const [x, rad, w, mat] of [[-11.1, 2.43, 0.76, black], [-10.36, 2.55, 0.6, teal], [-8.92, 2.52, 0.34, black],
      [-4.55, 2.52, 0.55, rust], [-3.92, 2.46, 0.3, hull], [-1.65, 2.6, 0.74, black]]) {
      b.cyl(rad, rad, w, 12, mat, x, 0, engine, { ...aft, rotZ: Math.PI / 2 });
    }
    b.box(4.9, 0.7, 3.65, hull, -6.9, 2.18, engine, aft);
    b.box(6.6, 1.83, 0.25, black, -6.6, 0.1, side * 7.53, aft);
    for (let i = 0; i < 7; i++) {
      b.box(0.26, 1.17 - (i % 3) * 0.12, 0.11, i === 4 ? lamp : metal, -8.9 + i * 0.68, 0.1, side * 7.69, { ...aft, rotZ: -0.36, ink: false });
    }
    // Scraped panel, a torn overlap and the ventral cargo rail.
    b.box(8.75, 0.56, 0.16, teal, 3.23, -0.77, side * 4, aft);
    b.box(2.55, 1.98, 0.15, black, 6.55, 0.72, side * 4, aft);
    b.box(2.4, 1.88, 0.14, hull, 6.76, 0.94, side * 4.23, { ...aft, rotZ: 0.16, rotY: -side * 0.13 });
    b.box(6.4, 0.39, 0.18, black, 3.88, 1.96, side * 4.1, aft);
    for (let k = 0; k < 4; k++) {
      b.box(0.71, 0.69, 0.08, k === 2 ? lamp : black, 1.77 - k * 1.13, 4.7, side * 2.41, aft);
      b.box(0.65, 0.67, 0.1, k === 3 ? lamp : teal, 2.24 - k * 1.22, 2.92, side * 2.14, fore);
    }
    // Stripe, lettering and scorch marks follow the panel without forming steps.
    const paint = { ...fore, paint: true };
    b.box(8.21, 0.37, 0.08, teal, 0, -0.68, side * 3.42, paint);
    if (name) b.plane(7.86, 1.92, name, 0.02, 0.68, side * 3.46, { ...paint, rotY: side > 0 ? 0 : Math.PI });
    for (const [x, y, w, angle] of [[-3.48, 1.49, 1.95, -0.75], [-2.35, 0.94, 1.12, 0.13], [-1.6, 0.44, 1.39, -1.12], [-2.43, 1.31, 0.92, 0.96]]) {
      b.box(w, 0.11, 0.13, black, x, y, side * 3.48, { ...paint, rotZ: angle, ink: false });
    }
    // Dislocated hull fins and exposed heated ends at the break.
    for (let k = 0; k < 4; k++) {
      const y = 2.17 + k * 0.97, z = side * (3.65 - k * 0.24);
      b.box(3.05 + k % 2, 0.61, 0.23, k % 2 ? black : metal, 1.28, y, z, { rotZ: 0.28 - k * 0.21, rotY: side * 0.24 });
      b.box(0.45, 0.15, 0.26, lamp, 0.74, y + 0.1, z + side * 0.17, { ink: false });
    }
  }

  // A recognisable crash recorder remains right at the salvage prompt.
  b.box(1.73, 1.06, 1.15, rust, 4.5, 1.25, 5.4);
  b.box(1.84, 0.25, 1.3, black, 4.5, 0.92, 5.4);
  b.box(1.82, 0.25, 1.21, hull, 4.5, 1.78, 5.4);
  for (const x of [3.91, 5.09]) b.box(0.19, 1.14, 1.32, metal, x, 1.37, 5.4);
  b.box(0.81, 0.42, 0.12, black, 4.5, 1.48, 5.99);
  b.box(0.55, 0.12, 0.08, lamp, 4.5, 1.48, 6.08, { ink: false });
}

export class SerathBiomes {
  constructor(scene, { mats, ground = () => 0, isClear = null, camera, field, reducedMotion = false, roosts = null } = {}) {
    this.ground = ground;
    this.camera = camera;
    this.groundLink = false;
    this.group = new THREE.Group();
    this.obstacles = [];
    this.scanTargets = [];
    this._archRings = [];
    this._spores = [];
    this._blooms = new Map();
    this._reducedMotion = reducedMotion;
    this._pulseColor = new THREE.Color();
    this._smoke = [];
    this._wreckLooted = false;
    this._sporesActive = false;
    this._smokeActive = false;
    this._wreckDetailActive = false;

    const r = rng(7741);
    const darkMat = mats?.hullDark || new THREE.MeshBasicMaterial({ color: 0x262038 });
    const hullMat = mats?.hull || new THREE.MeshBasicMaterial({ color: 0xd9d2e6 });
    const rustMat = mats?.rust || new THREE.MeshBasicMaterial({ color: 0xc2545d });
    const archMat = mats?.mesa || new THREE.MeshBasicMaterial({ color: 0x5c4a7d });
    const ringGlowMat = new THREE.MeshBasicMaterial({ color: 0x8ef4ff, fog: false });
    const goldRingMat = new THREE.MeshBasicMaterial({ color: 0xffd268, fog: false });

    // --- 1. BIOLUMINESCENT FUNGAL GROVE (18 giant curved mushrooms + 36 baby cluster mushrooms + radial gills + speckles + spores!)
    const stalkGeo = buildCurvedStalkGeo();
    const capGeo = capGeometry();
    const gillRibGeo = buildRadialGillsGeo();
    const gillVeilGeo = new THREE.CircleGeometry(0.88, 16);
    gillVeilGeo.rotateX(Math.PI / 2);
    const spotGeo = buildCapSpotsGeo();

    const stalkMat = mats?.hull || new THREE.MeshBasicMaterial({ color: 0xded4ec });
    const capMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    const gillRibMat = new THREE.MeshBasicMaterial({ color: 0x7ef6ff, fog: false });
    const gillVeilMat = new THREE.MeshBasicMaterial({ color: 0x4fd6d0, transparent: true, opacity: 0.34, depthWrite: false, side: THREE.DoubleSide });
    const spotMat = new THREE.MeshBasicMaterial({ color: 0x9efcf0, fog: false });

    const fungN = 18;
    const totalFung = fungN * 3; // 18 giant + 36 clustered baby mushrooms around bases!
    const stalks = new THREE.InstancedMesh(stalkGeo, stalkMat, totalFung);
    const caps = new THREE.InstancedMesh(capGeo, capMat, totalFung);
    const gillRibs = new THREE.InstancedMesh(gillRibGeo, gillRibMat, fungN);
    const gillVeils = new THREE.InstancedMesh(gillVeilGeo, gillVeilMat, fungN);
    const spots = new THREE.InstancedMesh(spotGeo, spotMat, totalFung);
    this._caps = caps;
    this._gills = gillRibs;
    this._capProfiles = [];
    caps.setColorAt(0, this._pulseColor);
    gillRibs.setColorAt(0, this._pulseColor);
    this.groveFar = false;
    this.groveParts = [
      [stalks, stalkGeo, buildCurvedStalkGeo(true)],
      [caps, capGeo, capGeometry(true)],
      [gillRibs, gillRibGeo, buildRadialGillsGeo(true)],
      [spots, spotGeo, buildCapSpotsGeo(true)],
    ];
    gillRibs.layers.set(1);
    gillVeils.layers.set(1);
    spots.layers.set(1);

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const e = new THREE.Euler();
    const stalkObstacles = stalkColliders(stalkGeo, STALK_SIDES);
    const capObstacle = capCollider(capGeo);
    const plant = (base, height, width, radius, top) => {
      const index = this._capProfiles.length;
      m.compose(base, q, s.set(width, height, width));
      stalks.setMatrixAt(index, m);
      this.obstacles.push(...stalkObstacles(index, m));
      m.compose(top.applyQuaternion(q).add(base), q, s.setScalar(radius));
      caps.setMatrixAt(index, m);
      spots.setMatrixAt(index, m);
      const cap = capObstacle(index, m);
      this._capProfiles.push(cap);
      this.obstacles.push(cap);
    };

    for (let i = 0; i < fungN; i++) {
      // Keep the last nursery cap across the grove from the second. Their
      // old footprints overlapped, allowing a walk between the two crowns.
      let ang = (i / fungN) * Math.PI * 2 + r.range(-0.22, 0.22);
      if (i === 2) ang += Math.PI;
      // Swing the eastern cluster clear of the crystal crater and its rim.
      if (i === fungN - 1) ang += 0.28;
      const dist = i === 0 ? 0 : 7 + Math.sqrt(i) * 6.8 + r.range(-2.5, 2.5);
      const x = BIOME_SITES.fungal.x + Math.cos(ang) * dist;
      const z = BIOME_SITES.fungal.z + Math.sin(ang) * dist;
      const y = ground(x, z);
      const h = i < 3 ? r.range(8.5, 11.5) : r.range(4.2, 7.8);
      const rad = h * r.range(0.36, 0.52);
      const rotY = r.range(0, 6.28);
      const tiltX = r.range(-0.12, 0.12), tiltZ = r.range(-0.12, 0.12);
      q.setFromEuler(e.set(tiltX, rotY, tiltZ));

      plant(new THREE.Vector3(x, y - 0.25, z), h, rad * 0.36, rad, new THREE.Vector3(0.1 * rad * 0.36, h * 0.98, 0));
      gillRibs.setMatrixAt(i, m);
      gillVeils.setMatrixAt(i, m);

      // 2 clustered baby mushrooms sprouting organically around each giant's roots
      for (let bIdx = 0; bIdx < 2; bIdx++) {
        const ba = rotY + bIdx * 2.6 + r.range(-0.5, 0.5);
        const bd = rad * 0.34 + r.range(0.55, 1.35);
        const bx = x + Math.cos(ba) * bd;
        const bz = z + Math.sin(ba) * bd;
        const by = ground(bx, bz);
        const bh = r.range(1.1, 2.3);
        const brad = bh * r.range(0.45, 0.62);
        q.setFromEuler(e.set(r.range(-0.22, 0.22), ba, r.range(-0.22, 0.22)));
        plant(new THREE.Vector3(bx, by - 0.1, bz), bh, brad * 0.42, brad, new THREE.Vector3(0, bh * 0.96, 0));
      }
    }
    for (const im of [stalks, caps, gillRibs, gillVeils, spots]) {
      im.instanceMatrix.needsUpdate = true;
      // All transforms are fixed. This bound is shared by both detail levels.
      im.computeBoundingSphere();
      im.boundingSphere.radius += 1;
      this.group.add(im);
    }
    const fy = ground(BIOME_SITES.fungal.x, BIOME_SITES.fungal.z);
    this.groveCenter = new THREE.Vector3(BIOME_SITES.fungal.x, fy + 5, BIOME_SITES.fungal.z);
    // Only the three tallest crowns host a nursery. Place each landing
    // light on the actual crown and leave the rest of the grove unmarked.
    this.roosts = roosts;
    this.nursery = [0, 3, 6].map((i) => {
      const cap = this._capProfiles[i];
      cap.roost = i / 3;
      return new THREE.Vector3(cap.x, cap.span(cap.x, cap.z).y1, cap.z);
    });
    this.guides = wreckMoths();
    this.guides.boundingSphere.set(this.groveCenter, 38);
    const hoop = new THREE.TorusGeometry(1.38, 0.076, 6, 18, Math.PI * 0.55).rotateX(Math.PI / 2);
    this.rings = new THREE.InstancedMesh(hoop, new THREE.MeshBasicMaterial({ color: 0xff8808, fog: false }), 9);
    this.markers = roostMarkers();
    for (const mesh of [this.rings, this.markers]) {
      mesh.boundingSphere = this.guides.boundingSphere;
      mesh.layers.set(1);
      mesh.visible = false;
    }
    this.group.add(this.guides, this.rings, this.markers);
    this.scanTargets.push({ id: 'fungal', pos: new THREE.Vector3(BIOME_SITES.fungal.x, fy + 6.5, BIOME_SITES.fungal.z), range: 95 });

    // Floating bioluminescent spore motes rising through the Fungal Grove
    const sporeGeo = new THREE.OctahedronGeometry(0.14, 0);
    this.sporeMesh = new THREE.InstancedMesh(sporeGeo, new THREE.MeshBasicMaterial({ color: 0x9efcf0, transparent: true, opacity: 0.78 }), 36 + BURST_SPORES * MAX_BURSTS);
    this.sporeMesh.count = 36;
    this.sporeMesh.layers.set(1);
    this.sporeMesh.boundingSphere = new THREE.Sphere(this.groveCenter, 48);
    this.sporeMesh.visible = false;
    for (let i = 0; i < 36; i++) {
      this._spores.push({
        x: BIOME_SITES.fungal.x + r.range(-26, 26),
        z: BIOME_SITES.fungal.z + r.range(-26, 26),
        baseY: fy,
        phase: r.range(0, 6.28),
        speed: r.range(0.35, 0.85),
      });
    }
    this.group.add(this.sporeMesh);

    // --- 2. CRASHED FREIGHTER `KSS ALBATROSS` (Sculpted prow, Command Bridge, torn girder breach, smoke/sparks & debris!)
    const fx = BIOME_SITES.freighter.x, fz = BIOME_SITES.freighter.z;
    const fGround = ground(fx, fz);
    const wreck = new THREE.Group();
    wreck.position.set(fx, fGround, fz);
    wreck.rotation.y = -0.55;
    this.wreck = wreck;
    this.wreckCenter = new THREE.Vector3(fx, fGround + 6, fz);

    const wb = new WreckBuilder(wreck, this.obstacles);
    // Jagged scorched impact furrow & crater rocks
    const trench = new THREE.CylinderGeometry(16, 20, 1.2, 14);
    trench.scale(1.55, 1, 0.68);
    trench.translate(0, 0.15, 0);
    wb.add(trench, mats?.dark ?? darkMat, { angle: 55, terrain: true });
    this.wreckFloor = wb.floor;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.25;
      const rx = Math.cos(a) * (16 + (i % 2) * 4.5);
      const rz = Math.sin(a) * (9 + (i % 3) * 2.5);
      const rock = new THREE.DodecahedronGeometry(1.4 + (i % 3) * 0.6, 0);
      rock.scale(1.4, 0.65, 1.1);
      rock.translate(rx, 0.45, rz);
      wb.add(rock, darkMat, { angle: 50 });
    }

    freighterHull(wb, mats, hullMat, darkMat, rustMat);

    // Ragged Mid-Hull Breach Gap: bent dark structural I-beam girders connecting the snapped bow!
    for (const [gx, gy, gz, rz] of [[1.5, 2.2, -2.6, 0.14], [1.8, 3.1, 0.4, -0.18], [2.2, 1.7, 2.8, 0.26], [3.0, 2.6, -1.2, -0.32]]) {
      wb.box(7.4, 0.45, 0.45, darkMat, gx, gy, gz, { rotZ: rz, rotY: 0.15 });
    }

    // The last strip of the freighter's starboard wing is a sheltered roost.
    wb.box(5.8, 0.45, 5.6, darkMat, -5, 3.15, 6.05);
    wb.box(5.9, 0.18, 0.6, rustMat, -5, 3.39, 8.6);
    for (let k = 0; k < 5; k++) {
      wb.box(0.95, 0.12, 4.1, hullMat, -7.2 + k * 1.1, 3.4, 6.1);
      wb.box(0.23, 0.19, 0.61, hullMat, -7.2 + k * 1.1, 3.4, 8.6, { rotY: 0.42 });
    }
    this.moths = wreckMoths();
    wreck.add(this.moths);
    const prow = new THREE.ConeGeometry(4.4, 8.6, 4);
    prow.rotateZ(-Math.PI / 2 - 0.22);
    prow.rotateY(0.18);
    prow.scale(1, 0.62, 1.05);
    prow.translate(17.8, 1.1, -0.5);
    wb.add(prow, rustMat, { angle: 50 });

    // Scattered scorched hull plates & cargo debris along impact zone
    for (const [dx, dy, dz, ry, rz] of [[6.5, 0.4, -7.8, 0.6, 0.25], [-4.5, 0.5, 8.2, -0.4, -0.3], [14.5, 0.6, 6.4, 1.1, 0.18], [-16, 0.5, -9.5, 0.9, -0.2]]) {
      wb.box(3.4, 0.35, 2.2, rustMat, dx, dy, dz, { rotY: ry, rotZ: rz });
    }
    const plating = wb.finish(wreck);
    for (const part of plating.children) {
      if (part.material.transparent || part.material === mats?.engineGlow) part.layers.set(1);
    }

    // Breached plasma core and the last engine lights.
    const breachGlow = new THREE.Mesh(new THREE.IcosahedronGeometry(1.15, 0), new THREE.MeshBasicMaterial({ color: 0x7ef6ff, transparent: true, opacity: 0.85, fog: false }));
    breachGlow.position.set(1.8, 2.1, 0.2);
    breachGlow.layers.set(1);
    wreck.add(breachGlow);
    this.wreckBreach = breachGlow;

    const coreMat = new THREE.MeshBasicMaterial({ color: 0x7ef6ff, fog: false });
    for (const sz of [-5.2, 5.2]) {
      const em = new THREE.Mesh(new THREE.TorusGeometry(1.85, 0.24, 6, 18), coreMat);
      em.position.set(-18.43, 8.57, sz);
      em.rotation.set(0, Math.PI / 2, -0.32, 'ZYX');
      em.layers.set(1);
      wreck.add(em);
    }
    this.wreckStrobe = new THREE.Mesh(new THREE.SphereGeometry(0.48, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff4d66, fog: false }));
    this.wreckStrobe.position.set(-14.2, 13.4, 0);
    this.wreckStrobe.layers.set(1);
    wreck.add(this.wreckStrobe);

    // Rising dark-violet crash smoke + orange spark plume drifting skyward from the ruptured nacelle!
    const smokeGeo = new THREE.DodecahedronGeometry(1.1, 0);
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, new THREE.MeshBasicMaterial({ color: 0x3b2d4d, transparent: true, opacity: 0.42, depthWrite: false }), 16);
    this.smokeMesh.layers.set(1);
    this.smokeMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(-12, 15, 0), 18);
    this.smokeMesh.visible = false;
    for (let i = 0; i < 16; i++) {
      this._smoke.push({ phase: i / 16, driftX: r.range(-1.8, 1.8), driftZ: r.range(-1.8, 1.8), rot: r.range(0, 6.28) });
    }
    wreck.add(this.smokeMesh);
    // The exposed feed at the break spits sparks on a short cycle until the
    // recorder establishes the ground link and the ship powers down safely.
    this.sparks = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1), new THREE.MeshBasicMaterial({ color: 0xffb645 }), 18);
    this.sparks.layers.set(1);
    this.sparks.boundingSphere = new THREE.Sphere(new THREE.Vector3(1.4, 3, 4.4), 4.5);
    this.sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparks.visible = false;
    wreck.add(this.sparks);

    // Salvage Cargo Pod tucked in the breach
    this.wreckPodMat = new THREE.MeshBasicMaterial({ color: 0xffd24a, fog: false });
    this.wreckPodRing = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.1, 6, 20), this.wreckPodMat);
    this.wreckPodRing.rotation.x = Math.PI / 2;
    this.wreckPodRing.position.set(4.5, 0.9, 5.4);
    this.wreckPodRing.layers.set(1);
    wreck.add(this.wreckPodRing);
    this.group.add(wreck);

    this.wreckSalvagePos = new THREE.Vector3(4.5, 1.4, 5.4).applyMatrix4(wreck.matrix);
    this.scanTargets.push({ id: 'freighter', pos: new THREE.Vector3(fx, fGround + 5.5, fz), range: 115 });

    // --- 3. MONUMENTAL FIRST CHOIR ANCIENT RESONANT STONE ARCHES (Stepped keystones, dais plazas & glowing rune conduits!)
    for (const a of BIOME_SITES.arches) {
      const ay = ground(a.x, a.z);
      const ag = new THREE.Group();
      ag.position.set(a.x, ay, a.z);
      ag.rotation.y = a.yaw;
      ag.scale.setScalar(a.scale);

      const ab = new Builder({ asyncInk: true });
      // Circular carved stone dais plaza
      ab.cyl(7.6, 8.4, 0.45, 12, darkMat, 0, 0.2, 0);
      ab.cyl(6.2, 6.6, 0.25, 12, archMat, 0, 0.48, 0);
      // Tapered hexagonal pillars with angled stone buttress feet
      for (const sx of [-5.2, 5.2]) {
        ab.cyl(0.95, 1.5, 14.5, 6, archMat, sx, 7.25, 0, { rotZ: sx > 0 ? 0.1 : -0.1 });
        ab.cyl(1.55, 1.95, 2.4, 6, darkMat, sx, 1.2, 0);
        ab.box(1.9, 3.8, 2.4, darkMat, sx * 1.24, 1.8, 0, { rotZ: sx > 0 ? 0.34 : -0.34 });
      }
      // Stepped beveled trapezoidal keystone arch crown (replaces raw flat pink plank!)
      ab.box(13.2, 1.6, 2.4, archMat, 0, 14.2, 0);
      ab.box(10.4, 1.4, 2.7, darkMat, 0, 15.5, 0);
      const keystone = new THREE.CylinderGeometry(1.4, 2.6, 2.2, 4);
      keystone.rotateY(Math.PI / 4);
      keystone.scale(1.4, 1, 0.85);
      keystone.translate(0, 16.9, 0);
      ab.add(keystone, archMat, { angle: 50 });
      // Flanking hexagonal basalt columns
      for (const [bx, bz, bh] of [[-8.6, 1.8, 6.2], [-9.8, -1.6, 4.4], [8.5, -1.5, 7.1], [9.9, 1.9, 4.8]]) {
        ab.cyl(0.75, 0.92, bh, 6, darkMat, bx, bh * 0.5, bz);
      }
      ab.finish(ag);

      // Vertical recessed glowing cyan First Choir rune conduits running up the inner pillars!
      for (const sx of [-4.25, 4.25]) {
        const conduit = new THREE.Mesh(new THREE.BoxGeometry(0.18, 11.2, 0.22), ringGlowMat);
        conduit.position.set(sx, 7.4, 0);
        conduit.rotation.z = sx > 0 ? 0.1 : -0.1;
        conduit.layers.set(1);
        ag.add(conduit);
      }
      // Floating spinning First Choir harmonic rings suspended inside the arch!
      const outerR = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.14, 6, 28), ringGlowMat);
      outerR.position.set(0, 8.6, 0);
      outerR.layers.set(1);
      const innerR = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.1, 6, 24), goldRingMat);
      innerR.position.set(0, 8.6, 0);
      innerR.layers.set(1);
      ag.add(outerR, innerR);
      this._archRings.push({
        outer: outerR,
        inner: innerR,
        phase: a.yaw * 3,
        center: new THREE.Vector3(a.x, ay + 8.6 * a.scale, a.z),
        baseY: ay,
        topY: ay + 14.5 * a.scale,
        radius: 4.8 * a.scale,
        fwdX: Math.sin(a.yaw),
        fwdZ: Math.cos(a.yaw),
        flare: 0,
        cool: 0,
      });
      this.group.add(ag);

      this.obstacles.push({ x: a.x - Math.cos(a.yaw) * 5.2 * a.scale, z: a.z + Math.sin(a.yaw) * 5.2 * a.scale, r: 1.7 * a.scale, y0: ay - 1, y1: ay + 16 });
      this.obstacles.push({ x: a.x + Math.cos(a.yaw) * 5.2 * a.scale, z: a.z - Math.sin(a.yaw) * 5.2 * a.scale, r: 1.7 * a.scale, y0: ay - 1, y1: ay + 16 });
      this.scanTargets.push({ id: 'arch', pos: new THREE.Vector3(a.x, ay + 8.6 * a.scale, a.z), range: 110 });
    }

    // --- 4. SCATTERED ALIEN BULB-TREES ACROSS SERATH VALLEYS (34 instanced trees -> 2 draw calls!)
    const treeN = 34;
    const tree = bulbTree();
    const leaves = mats?.shipTeal?.clone() ?? new THREE.MeshBasicMaterial();
    leaves.color.setHex(0xffffff);
    leaves.side = THREE.DoubleSide;
    leaves.vertexColors = true;
    const treeTrunks = new THREE.InstancedMesh(tree.trunk, leaves, treeN);
    treeTrunks.name = 'Bulb-tree trunks';
    const treeBulbs = new THREE.InstancedMesh(tree.crown, leaves, treeN);
    const leafTint = new THREE.Color();
    const roots = [];
    let placed = 0;
    for (let attempt = 0; attempt < 640 && placed < treeN; attempt++) {
      const tx = r.range(-230, 210);
      const tz = r.range(-240, 35);
      if (Math.hypot(tx, tz) < 58) continue;
      if (Math.hypot(tx - BIOME_SITES.fungal.x, tz - BIOME_SITES.fungal.z) < 34) continue;
      if (Math.hypot(tx - fx, tz - fz) < 28) continue;
      // The survey's own meadow mask excludes roads, the landing apron and
      // landmark footprints, so a new plant never hides an interaction.
      if (field && field.density(tx, tz) < 0.08) continue;
      if (roots.some((root) => (tx - root.x) ** 2 + (tz - root.z) ** 2 < 32)) continue;
      if (isClear && !isClear(tx, tz)) continue;
      roots.push({ x: tx, z: tz });
      const ty = ground(tx, tz);
      const th = r.range(3.2, 6.8);
      const rad = th * r.range(0.32, 0.44);
      q.setFromEuler(e.set(r.range(-0.12, 0.12), r.range(0, 6.28), r.range(-0.12, 0.12)));
      m.compose(new THREE.Vector3(tx, ty - 0.15, tz), q, s.set(rad * 0.4, th, rad * 0.4));
      treeTrunks.setMatrixAt(placed, m);
      const crown = new THREE.Vector3(0, th, 0).applyQuaternion(q).add(new THREE.Vector3(tx, ty - 0.15, tz));
      m.compose(crown, q, s.set(rad, rad, rad));
      treeBulbs.setMatrixAt(placed, m);
      treeBulbs.setColorAt(placed, leafTint.setHex([0xb5f3ff, 0xfffad5, 0xffdaff][placed % 3]));
      placed++;
    }
    treeTrunks.count = placed;
    treeBulbs.count = placed;
    treeTrunks.instanceMatrix.needsUpdate = true;
    treeBulbs.instanceMatrix.needsUpdate = true;
    if (placed) this.group.add(treeTrunks, treeBulbs);

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._e = new THREE.Euler();
    scene?.add(this.group);
  }

  claimWreckSalvage() {
    if (this._wreckLooted) return false;
    this.setWreckSalvaged(true);
    return true;
  }

  setWreckSalvaged(on) {
    this._wreckLooted = Boolean(on);
    this.wreckPodMat.color.setHex(this._wreckLooted ? 0x7ef6ff : 0xffd24a);
  }

  // A footfall or a shot wakes the connected gills. Pellets hitting
  // one cap together share a single crown of motes.
  pulseCap(obstacle, point = obstacle, strength = 1) {
    if (!obstacle?.fungal || !(strength > 0)) return false;
    const id = obstacle.mushroom, cap = this._capProfiles[id];
    if (!cap || this._blooms.get(id)?.age < 0.2 || (!this._blooms.has(id) && this._blooms.size >= MAX_BURSTS)) return false;
    const stem = obstacle.fungal === 'stalk';
    const { x, y, z } = stem ? cap : point;
    const hit = cap.span(x, z);
    const under = stem || y < (hit ? (hit.y0 + hit.y1) * 0.5 : cap.y);
    this._blooms.set(id, {
      age: 0, power: Math.min(1.6, strength), x, y: stem ? hit.y0 : y, z,
      side: under ? -1 : 1, collar: stem ? cap.r * 0.2 : 0,
    });
    return true;
  }

  _glow(id, power) {
    this._caps.setColorAt(id, this._pulseColor.setRGB(1 + power * 0.4, 1 + power * 2.8, 1 + power * 0.85));
    this._caps.instanceColor.needsUpdate = true;
    if (id % 3 === 0) {
      this._gills.setColorAt(id / 3, this._pulseColor.setScalar(1 + power * 2.2));
      this._gills.instanceColor.needsUpdate = true;
    }
  }

  // These bursts share the existing instanced spore draw and its depth test.
  _bloom(dt, writeMatrices = true) {
    let n = this._spores.length;
    for (const [id, p] of this._blooms) {
      p.age += dt;
      if (p.age >= 1) {
        this._glow(id, 0);
        this._blooms.delete(id);
        continue;
      }
      const u = p.age;
      const light = this._reducedMotion ? 0.2 * Math.sin(Math.PI * u) : (1 - u) ** 2;
      this._glow(id, light * p.power);
      if (this._reducedMotion || !writeMatrices) continue;
      const reach = Math.min(this._capProfiles[id].r, 2.5) * p.power;
      for (let i = 0; i < BURST_SPORES; i++) {
        const a = id + i * Math.PI * 2 / BURST_SPORES + u * 0.75;
        const d = p.collar + reach * (0.14 + 0.9 * (1 - (1 - u) ** 3)) * (1 - 0.09 * (i % 3));
        const lift = 0.16 + u * (0.9 + 0.2 * (i % 4));
        this._v.set(p.x + d * Math.cos(a), p.y + lift * p.side + 0.4 * u * u, p.z + d * Math.sin(a));
        this._s.setScalar((0.6 + p.power * 0.25) * (1 - u));
        this.sporeMesh.setMatrixAt(n++, this._m.compose(this._v, this._q, this._s));
      }
    }
    this.sporeMesh.count = n;
  }

  reset() {
    for (const id of this._blooms.keys()) this._glow(id, 0);
    this._blooms.clear();
    this.sporeMesh.count = this._spores.length;
    this.setWreckSalvaged(false);
    this.groundLink = this.moths.visible = this.sparks.visible = false;
    this._sporesActive = this._smokeActive = this._wreckDetailActive = false;
  }

  _arc(t, active = true) {
    const burst = t % 4.9;
    this.sparks.visible = active && !this.groundLink && burst < 1.25;
    if (!this.sparks.visible) return;
    let n = 0;
    for (let k = 0; k < 18; k++) {
      const age = burst - (k % 6) * 0.025 - Math.floor(k / 6) * 0.18;
      if (age < 0) continue;
      const launch = 1.2 + Math.sin(k * 2.7);
      const y = 4.17 + launch * age - 5.8 * age * age;
      if (y < 0.8) continue;
      const dx = Math.cos(k * 2.4) * 1.45, dz = 1.6 + k % 5 * 0.55;
      this._v.set(0.83 + dx * age, y, 3.49 + dz * age);
      this._s.set(dx, launch - 11.6 * age, dz).normalize();
      this._q.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, this._s);
      this._s.set(0.032, 0.1 + age * 0.21, 0.032);
      this.sparks.setMatrixAt(n++, this._m.compose(this._v, this._q, this._s));
    }
    this.sparks.count = n;
    this.sparks.instanceMatrix.needsUpdate = true;
    this._q.identity();
  }

  _roost(t, sun, active = true) {
    this.moths.visible = active && this.groundLink;
    if (!this.moths.visible) return;
    const dusk = 1 - THREE.MathUtils.smoothstep(sun, 0.06, 0.32);
    this.moths.material.color.setScalar(0.86 + dusk * 1.15);
    for (let i = 0; i < MOTHS; i++) {
      const phase = i * 2.39996, angle = t * (0.63 + i * 0.027) + phase;
      const settle = THREE.MathUtils.smoothstep(dusk, i / MOTHS * 0.45, 0.54 + i / MOTHS * 0.45);
      const fly = 1 - settle;
      const flap = Math.sin(t * (12 + i * 0.57) + phase);
      this._v.set(
        -7.42 + (i % 8) * 0.69 + Math.cos(angle) * 1.2 * fly,
        3.55 + fly * (1.65 + 0.68 * Math.sin(phase + angle * 1.6) + 0.07 * flap),
        8.6 - Math.floor(i / 8) * 0.78 + Math.sin(angle) * 1.3 * fly,
      );
      const yaw = phase + Math.sin(angle) * 0.67 * fly;
      const wing = 0.25 + flap * 0.79 * fly + settle * (0.8 + Math.cos(t + phase) * 0.12);
      this._s.setScalar(0.84 + (i % 4) * 0.09);
      for (let side = 0; side < 2; side++) {
        this._q.setFromEuler(this._e.set(0, yaw + side * Math.PI, wing, 'YXZ'));
        this.moths.setMatrixAt(i * 2 + side, this._m.compose(this._v, this._q, this._s));
      }
    }
    this._q.identity();
    this.moths.instanceMatrix.needsUpdate = true;
  }

  _nursery(t, outdoors = true) {
    const active = outdoors && this.roosts && this.roosts.size < 3 && this.camera &&
      this.groveCenter.distanceToSquared(this.camera.position) < 85 ** 2;
    this.guides.visible = this.rings.visible = this.markers.visible = Boolean(active);
    if (!active) return;
    if (this._reducedMotion) t = 0;
    let moth = 0, ring = 0, mark = 0;
    this.nursery.forEach((p, i) => {
      if (this.roosts.has(i)) return;
      const d = this.camera.position.distanceTo(p);
      if (d > 4.5) {
        this._v.copy(p);
        this._v.y += 2.9 + 0.12 * Math.sin(t * 2.3 + i);
        this._s.setScalar(Math.min(2.6, (d - 4.5) * 0.09));
        this.markers.setMatrixAt(mark++, this._m.compose(this._v, this.camera.quaternion, this._s));
      }
      this._v.copy(p);
      this._v.y += 0.19;
      this._s.setScalar(1);
      for (let j = 0; j < 3; j++) {
        this._q.setFromEuler(this._e.set(0, j * Math.PI * 2 / 3 - t * 0.52, 0));
        this.rings.setMatrixAt(ring++, this._m.compose(this._v, this._q, this._s));
      }
      // Amber wings visible from the forest floor, with a smaller pair
      // circling the lip to guide the final approach from above.
      for (let j = 0; j < 5; j++) {
        const angle = i + j * Math.PI / 2 + t * (0.7 + i * 0.08);
        const d = j === 4 ? 0.27 : j < 2 ? 1.43 : 4.8;
        const flap = Math.sin(13 * t + j * 9);
        this._v.set(p.x + Math.cos(angle) * d,
          p.y + (j === 4 ? 1.78 : j < 2 ? 0.76 : -1.46) + 0.32 * Math.sin(angle * 2) + flap * 0.05,
          p.z + Math.sin(angle) * d);
        this._s.setScalar(j === 4 ? 1.55 : 0.92);
        for (let side = 0; side < 2; side++) {
          this._q.setFromEuler(this._e.set(0, -angle + side * Math.PI, 0.25 + flap * 0.86, 'YXZ'));
          this.guides.setMatrixAt(moth++, this._m.compose(this._v, this._q, this._s));
        }
      }
    });
    this.guides.count = moth;
    this.rings.count = ring;
    this.markers.count = mark;
    this.markers.instanceMatrix.needsUpdate = true;
    this.rings.instanceMatrix.needsUpdate = this.guides.instanceMatrix.needsUpdate = true;
    this._q.identity();
  }

  update(dt, t, visible = true, sun = 0.3, outdoors = true) {
    this.group.visible = visible;
    if (!visible) return;
    const camPos = this.camera?.position ?? null;
    const zoom = cameraZoomScale(this.camera);
    this._wreckDetailActive = inEffectRange(camPos, this.wreckCenter, {
      enter: WRECK_DETAIL_ENTER,
      exit: WRECK_DETAIL_EXIT,
      active: this._wreckDetailActive,
      outdoors,
      zoom,
    });
    this._arc(t, this._wreckDetailActive);
    this._roost(t, sun, this._wreckDetailActive);
    this._nursery(t, outdoors);
    if (this.camera) {
      const far = this.groveCenter.distanceToSquared(this.camera.position) > ((this.groveFar ? 97 : 108) * zoom) ** 2;
      if (far !== this.groveFar) {
        this.groveFar = far;
        for (const [mesh, near, low] of this.groveParts) mesh.geometry = far ? low : near;
      }
    }

    // Spin First Choir Arch harmonic rings (flaring rapidly after a Slipstream Boost pass!)
    for (const ar of this._archRings) {
      if (ar.cool > 0) ar.cool = Math.max(0, ar.cool - dt);
      if (ar.flare > 0) ar.flare = Math.max(0, ar.flare - dt);
      const boostSpin = ar.flare > 0 ? 1 + (ar.flare / 1.8) * 3.8 : 1;
      const pulseScale = ar.flare > 0 ? 1 + Math.sin((ar.flare / 1.8) * Math.PI) * 0.24 : 1;
      ar.outer.rotation.y = t * 0.45 * boostSpin + ar.phase;
      ar.outer.rotation.x = Math.sin(t * 0.35 + ar.phase) * 0.22;
      ar.inner.rotation.y = -t * 0.85 * boostSpin - ar.phase;
      ar.inner.rotation.z = t * 0.52 * boostSpin;
      ar.outer.scale.setScalar(pulseScale);
      ar.inner.scale.setScalar(pulseScale);
    }

    // Pulse crashed freighter distress strobe, breached plasma core & rising smoke plume
    if (this.wreckStrobe) {
      const blink = ((t * 1.4) % 1) < 0.22;
      this.wreckStrobe.scale.setScalar(blink ? 1.35 : 0.45);
    }
    if (this.wreckBreach) {
      this.wreckBreach.scale.setScalar(0.85 + 0.25 * Math.sin(t * 7.5));
      this.wreckBreach.rotation.y = t * 1.8;
    }
    if (this.wreckPodRing) {
      this.wreckPodRing.rotation.z = t * 1.6;
      this.wreckPodRing.scale.setScalar(1 + Math.sin(t * 3.2) * 0.12);
    }
    this._smokeActive = inEffectRange(camPos, this.wreckCenter, {
      enter: SMOKE_ENTER,
      exit: SMOKE_EXIT,
      active: this._smokeActive,
      outdoors,
      zoom,
    });
    if (this.smokeMesh) {
      this.smokeMesh.visible = this._smokeActive;
      if (this._smokeActive) {
        for (let i = 0; i < this._smoke.length; i++) {
          const sm = this._smoke[i];
          const u = (t * 0.18 + sm.phase) % 1;
          const sc = (0.7 + u * 2.8) * Math.sin(u * Math.PI);
          this._v.set(-14.5 + sm.driftX * u * 3.2 + u * 4.5, 7.2 + u * 16.5, sm.driftZ * u * 3.2);
          this._m.compose(this._v, this._q, this._s.setScalar(Math.max(0.01, sc)));
          this.smokeMesh.setMatrixAt(i, this._m);
        }
        this.smokeMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // Drift glowing spores up through the Bioluminescent Fungal Grove
    this._sporesActive = inEffectRange(camPos, this.groveCenter, {
      enter: SPORE_ENTER,
      exit: SPORE_EXIT,
      active: this._sporesActive,
      outdoors,
      zoom,
    });
    this.sporeMesh.visible = this._sporesActive;
    if (this._sporesActive) {
      for (let i = 0; i < this._spores.length; i++) {
        const sp = this._spores[i];
        const u = ((t * sp.speed * 0.22 + sp.phase) % 1);
        const y = sp.baseY + 0.8 + u * 11.5;
        const x = sp.x + Math.sin(t * 0.8 + sp.phase) * 1.2;
        const z = sp.z + Math.cos(t * 0.7 + sp.phase * 1.3) * 1.2;
        const sc = Math.sin(u * Math.PI) * 1.2;
        this._m.compose(this._v.set(x, y, z), this._q, this._s.setScalar(sc));
        this.sporeMesh.setMatrixAt(i, this._m);
      }
      this._bloom(dt, true);
      this.sporeMesh.instanceMatrix.needsUpdate = true;
    } else if (this._blooms.size > 0) {
      this._bloom(dt, false);
    }
  }

  // Split Fiction style Resonant Choir Boost Gates: flying, jetpacking, grappling,
  // or driving through any of the 3 monumental First Choir Arches triggers a
  // forward slipstream burst, full jet/dash refill, +2 Parkour Flow, and ring flare.
  checkArchBoost({ controls = null, vehicle = null, onBoost = null } = {}) {
    if (!controls) return null;
    const isVeh = controls.mode === 'drive' && Boolean(vehicle);
    if (!isVeh && (controls.mode !== 'walk' || !controls.exoAllowed)) return null;
    const pos = isVeh ? vehicle.group?.position : controls.pos;
    if (!pos) return null;

    for (const ar of this._archRings) {
      if ((ar.cool || 0) > 0) continue;
      const dx = pos.x - ar.center.x;
      const dz = pos.z - ar.center.z;
      // Lateral width inside arch pillars (radius ~4.8*scale) and thin plane thickness along arch normal
      const along = dx * ar.fwdX + dz * ar.fwdZ;
      const across = -dx * ar.fwdZ + dz * ar.fwdX;
      if (Math.abs(along) > 2.6 || Math.abs(across) > ar.radius) continue;
      if (pos.y < ar.baseY - 0.5 || pos.y > ar.topY) continue;

      ar.cool = 2.4;
      ar.flare = 1.8;
      if (isVeh) {
        vehicle.boostFuel = 1;
        vehicle.surge?.(1.0, vehicle.isSpeeder ? 15 : 10, 1.5);
        if (vehicle.isSpeeder && vehicle.cannonHeat > 0) vehicle.ventCannons?.();
        onBoost?.(ar, { isVehicle: true, isSpeeder: Boolean(vehicle.isSpeeder) });
        return ar;
      }

      // Compute forward boost direction from current velocity or facing yaw
      const vx = controls.vel?.x || 0;
      const vz = controls.vel?.z || 0;
      const hSpd = Math.hypot(vx, vz);
      let dirX, dirZ;
      if (hSpd > 1.5) {
        dirX = vx / hSpd;
        dirZ = vz / hSpd;
      } else {
        dirX = -Math.sin(controls.yaw || 0);
        dirZ = -Math.cos(controls.yaw || 0);
      }
      const nextSpd = Math.min(36, Math.max(hSpd + 12, 26));
      if (controls.vel) {
        controls.vel.x = dirX * nextSpd;
        controls.vel.z = dirZ * nextSpd;
      }
      controls.vy = Math.max(controls.vy || 0, 7.5);
      controls.grounded = false;
      controls.jetFlight = true;
      controls.jetFuel = 1;
      controls.dashCharges = controls.dashMax ?? 2;
      controls.fovKick = Math.max(controls.fovKick || 0, 12.5);
      controls.addParkourFlow?.('CHOIR ARCH', 2);
      onBoost?.(ar, { isVehicle: false, speed: nextSpd });
      return ar;
    }
    return null;
  }
}
