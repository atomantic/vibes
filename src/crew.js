// The four sleepers in the vault and their wakeful counterparts in the bay.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { SunShadow } from './sunShadow.js';
import { clamp, damp } from './util.js';

// `at` is where each stands in the bay once they are up: x, z and which way they face.
export const CREW = [
  { id: 'okafor', name: 'OKAFOR', job: 'COMMANDER', skin: 0x84543f, hair: 0x2d2333, accent: 0xf2b05e, style: 'crop', tall: 1.03, pose: 'behind', voice: 0.86, at: [2.1, -5.5, 2.6] },
  { id: 'vane', name: 'VANE', job: 'GEOLOGIST', skin: 0xf1cfbd, hair: 0xc9c1d6, accent: 0xdb84c4, style: 'bun', tall: 0.96, pose: 'mug', voice: 1.22, at: [4.1, -5.0, -1.2] },
  { id: 'lindqvist', name: 'LINDQVIST', job: 'ENGINEER', skin: 0xf4d6c2, hair: 0xe0a860, accent: 0x49b2aa, style: 'beanie', tall: 1.06, pose: 'folded', voice: 0.95, at: [6.9, 0.4, -1.3] },
  { id: 'tenzin', name: 'TENZIN', job: 'PILOT', skin: 0xd9a581, hair: 0x352b3d, accent: 0xe2614f, style: 'swept', tall: 0.98, pose: 'hips', voice: 1.1, at: [-6.0, 4.9, 2.2] },
];

// Small, vertex-painted surfaces for the crew. Dimensions are millimetres in
// the sculpt, metres in the scene. One toon material covers all the colours.
const TAU = 2 * Math.PI;
const colours = new Map();
const axis = new THREE.Vector3(0, 1, 0);
const front = new THREE.Vector3(0, 0, 1);

function rgb(hex) {
  if (!colours.has(hex)) colours.set(hex, new THREE.Color(hex));
  return colours.get(hex);
}

// A loft through a set of rings. The first row is the bottom. A path with
// open sides is a painted strip, e.g. an eyelid or an insignia.
class Surface {
  constructor() {
    this.positions = [];
    this.colours = [];
    this.indices = [];
  }

  point(x, y, z, colour) {
    this.positions.push(x / 1000, y / 1000, z / 1000);
    const c = rgb(colour);
    this.colours.push(c.r, c.g, c.b);
  }

  loft(rows, sides, emit, closed = true) {
    const first = this.positions.length / 3;
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < sides; j++) {
        emit(i, j);
        if (i === 0 || (!closed && j === sides - 1)) continue;
        const a = first + (i - 1) * sides + j;
        const b = j === sides - 1 ? a - j : a + 1;
        this.indices.push(a, b, b + sides, a, b + sides, a + sides);
      }
    }
    if (!closed) return;
    // Keep the end faces flat. Sharing normals with the walls of thin
    // trim would draw a black wedge from the cap fan into each band.
    const cap = this.positions.length / 3;
    for (const start of [first, first + (rows - 1) * sides]) {
      for (let k = start * 3; k < (start + sides) * 3; k++) {
        this.positions.push(this.positions[k]);
        this.colours.push(this.colours[k]);
      }
    }
    const end = cap + sides;
    for (let i = 1; i < sides - 1; i++) {
      this.indices.push(cap, cap + i + 1, cap + i, end, end + i, end + i + 1);
    }
  }

  // Horizontal cross sections [height, half-width, half-depth, z, x, tint].
  profile(colour, rows, sides = 12, flatten = 1) {
    this.loft(rows.length, sides, (i, j) => {
      const [y, w, d, z = 0, x = 0, tint = colour] = rows[i];
      const a = j * TAU / sides, c = Math.cos(a);
      this.point(x + w * Math.sin(a), y, z + d * (c > 0 ? c ** flatten : c), tint);
    });
  }

  // A bent, tapering stroke. Transport the transverse axis along the path
  // so the cross section cannot twist as a lock of hair turns a corner.
  stroke(colour, path, sides = 7) {
    const along = new THREE.Vector3(), across = new THREE.Vector3(), out = new THREE.Vector3();
    this.loft(path.length, sides, (i, j) => {
      const [x, y, z, radius, tint = colour] = path[i];
      if (j === 0) {
        const p = path[Math.max(0, i - 1)], q = path[Math.min(path.length - 1, i + 1)];
        along.set(q[0] - p[0], q[1] - p[1], q[2] - p[2]).normalize();
        if (i === 0) across.crossVectors(along, Math.abs(along.z) > 0.95 ? axis : front);
        out.crossVectors(across, along).normalize();
        across.crossVectors(along, out).normalize();
      }
      const a = j * TAU / sides, u = radius * Math.sin(a), v = radius * Math.cos(a);
      this.point(x + u * across.x + v * out.x, y + u * across.y + v * out.y, z + u * across.z + v * out.z, tint);
    });
  }

  // A front-facing patch with a drawn upper and lower edge. Each column is
  // [x, bottom, top, z, tint]. Either direction is valid (mirror pairs).
  patch(colour, columns) {
    const reverse = columns[0][0] > columns[columns.length - 1][0];
    this.loft(2, columns.length, (i, j) => {
      const [x, bottom, top, z, tint = colour] = columns[reverse ? columns.length - 1 - j : j];
      this.point(x, i ? top : bottom, z, tint);
    }, false);
  }

  // Face-on disc or ellipse, e.g. a snap fastener or an iris.
  disc(colour, x, y, z, w, h = w, n = 10) {
    const columns = [];
    for (let j = 0; j <= n / 2; j++) {
      const a = j / n * TAU;
      const dy = Math.max(0.03, Math.sin(a)) * h;
      columns.push([x - w * Math.cos(a), y - dy, y + dy, z]);
    }
    this.patch(colour, columns);
  }

  addTo(builder, mat, ink) {
    if (!this.positions.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colours, 3));
    geo.setIndex(this.indices);
    geo.computeVertexNormals();
    builder.add(geo, mat, { ink, angle: 56 });
  }
}

// Silhouettes get the game's full normal/depth pass. Raised pen strokes and
// painted face details only need the colour pass, keeping the ink fine at
// conversation distance. Only hard trim gets additional explicit edges.
class CrewPart extends Surface {
  constructor() {
    super();
    this.trim = new Surface();
    this.paint = new Surface();
  }

  finish(mat, parent) {
    const b = new Builder({ asyncInk: true });
    this.addTo(b, mat, false);
    this.trim.addTo(b, mat, true);
    const group = b.finish(parent);
    if (this.paint.positions.length) {
      this.paint.addTo(b, mat, false);
      b.finish(group, { layer: 1 });
    }
    return group;
  }
}

// The crew's portraits are built around the same pivot as their sleeping
// faces. A narrower jaw, higher brow or different hairline changes the
// silhouette in profile as well as straight on.
const INK = 0x261c31, IVORY = 0xfff3d9, BRASS = 0xffbb51;
const FACES = {
  crop:   { width: 83, jaw: 67, nose: 17, eye: 9,  tilt: 3, brow: 0x281c29, iris: 0x975932, lip: 0x6d3543, shade: 0x563543, light: 0xb57755 },
  bun:    { width: 79, jaw: 59, nose: 12, eye: 10, tilt: 0, brow: 0x665068, iris: 0x459182, lip: 0xa94e66, shade: 0xc78481, light: 0xffe9d0 },
  beanie: { width: 86, jaw: 73, nose: 16, eye: 8,  tilt: 0, brow: 0x753b32, iris: 0x52818a, lip: 0xbe7669, shade: 0xc88975, light: 0xffe6c7 },
  swept:  { width: 81, jaw: 62, nose: 13, eye: 8,  tilt: 5, brow: 0x342336, iris: 0xa96032, lip: 0xa34343, shade: 0xae625a, light: 0xffc486 },
};

function eyes(h, lids, f, style, zAt) {
  // The eye whites, iris, lashes and glints all move together on a blink.
  // Their origin sits on the lash line of the closed eye.
  const { eye: e, tilt, brow, iris } = f;
  const p = lids?.paint;
  for (const s of [-1, 1]) {
    const patch = (part, colour, ys, offset) => part.patch(colour, ys.map(([x, a, b]) => [x * s, a, b, zAt(x) + offset]));
    const rise = style === 'bun' || (style === 'swept' && s < 0) ? 5 : 0;
    patch(h.paint, f.shade, [[13, 145, 147], [25, 151, 156 + rise], [45, 151, 159 + rise], [59, 144, 146]], 1);
    patch(h.paint, brow, [[12, 157 + rise, 161 + rise], [22, 158 + rise, 166 + rise], [42, 163 + rise, 170 + rise], [51, 163, 169 + rise], [64, 156, 158]], 2);
    patch(h.paint, f.shade, [[21, 125, 126], [37, 120, 122], [52, 124 + tilt, 125 + tilt]], 1.4);
    patch(h.paint, INK, [[14, 133, 134], [24, 129, 132], [40, 128, 131], [53, 132 + tilt, 134 + tilt], [59, 136 + tilt, 137 + tilt]], 2);
    if (!p) continue;
    patch(p, IVORY, [[14, 1, 2], [23, -1, e + 1], [33, -2, e + 4], [44, -1, e + 3], [54, 3 + tilt, 4 + tilt]], 2.7);
    patch(p, INK, [[13, 0, 1], [22, e, e + 3], [33, e + 3, e + 7], [45, e + 2, e + 5], [54, 3 + tilt, 8 + tilt], [60, 9 + tilt, 10 + tilt]], 3.3);
    const irisPatch = (colour, x, y, w, r, depth) => {
      const points = [];
      for (let i = 0; i <= 7; i++) {
        const u = i / 7 * Math.PI, dx = Math.cos(u) * w, dy = Math.max(0.03, Math.sin(u)) * r;
        points.push([x - dx, y - dy, y + dy]);
      }
      patch(p, colour, points, depth);
    };
    const cy = e * 0.55 + 0.4;
    irisPatch(INK, 33, cy, 8.5, e * 0.78, 4);
    irisPatch(iris, 33, cy, 6.9, e * 0.66, 4.6);
    irisPatch(INK, 33, cy + 1.4, 4.8, e * 0.58, 5.2);
    irisPatch(0xfffdf3, 33 - 3.2 * s, cy + 4, 2.1, 2, 5.8);
  }
}

function hair(h, who, f) {
  const { style, hair: colour, accent } = who;
  const dark = f.brow;
  const hi = { crop: 0x664456, bun: 0xfff2e4, beanie: 0xffca78, swept: 0x785361 }[style];
  // Swept-back hairline, falling below the ears at the nape.
  h.loft(8, 24, (i, j) => {
    const a = j * Math.PI / 12, c = Math.cos(a);
    const start = 118 + 72 * Math.max(c, 0) ** 0.62 + 21 * Math.min(0, c) - (style === 'swept' ? Math.sin(a) * 10 : 0);
    const [y, w, d] = [[start - 5, 58, 76], [start, 84, 101], [start + 14, 89, 109], [208, 84, 101],
      [227, 71, 87], [247, 53, 64], [259, 30, 40], [263, 9, 12]][i];
    h.point(w * Math.sin(a), y, d * c - 10, i < 2 ? dark : colour);
  });
  if (style === 'crop') {
    // Short coiled crown with two shaved arcs above the communicator.
    for (let i = -3; i <= 3; i++) {
      const x = i * 21, drop = i * i * 2.8;
      h.stroke(colour, [[x, 208 - drop, 82 - i * i * 4.1, 17], [x, 232 - drop, 64, 20], [x, 248 - drop, 21, 22], [x, 243 - drop, -38, 20], [x, 219 - drop, -73, 13]], 9);
      h.paint.stroke(hi, [[x - 8, 238 - drop, 82, 0.5], [x - 4, 246 - drop, 78, 2], [x + 3, 250 - drop, 70, 0.5]], 5);
    }
    for (const y of [164, 176]) h.paint.stroke(f.light, [[-73, y, 50, 2], [-86, y + 6, 20, 2.5], [-88, y + 10, -22, 0.6]]);
  } else if (style === 'bun') {
    h.profile(colour, [[194, 26, 28, -86], [228, 53, 50, -94, 0, 0x94829d], [260, 48, 47, -96], [277, 24, 34, -96], [280, 8, 10, -96]]);
    h.trim.profile(accent, [[213, 42, 34, -87], [224, 51, 40, -87]]);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const k = i * 13;
        h.stroke(colour, [[-13, 211 + k, 80 - k, 13], [s * 42, 201 + k, 76 - k, 20], [s * (72 - i * 3), 178 + k, 45 - k, 18], [s * 75, 176 + k, -35, 21], [s * 40, 216 + k, -91, 12]], 8);
        h.paint.stroke(hi, [[-8, 219 + k, 93 - k, 0.5], [s * 35, 212 + k, 93 - k, 2.3], [s * 54, 206 + k, 83 - k, 0.5]], 6);
      }
      h.stroke(colour, [[s * 67, 182, 53, 11], [s * 78, 149, 52, 9], [s * 79, 114, 48, 6], [s * 74, 95, 58, 1.5]]);
    }
  } else if (style === 'beanie') {
    h.profile(accent, [[193, 94, 107, -7], [219, 95, 109, -7], [251, 84, 96, -15], [274, 59, 73, -27], [286, 33, 41, -36], [288, 8, 10, -42]], 20);
    h.trim.profile(0x294050, [[178, 92, 107, -5], [183, 98, 112, -5], [206, 97, 113, -5], [210, 94, 109, -5]], 20);
    for (let i = -7; i <= 7; i++) {
      const a = i * 0.20;
      h.paint.stroke(0x577178, [[98 * Math.sin(a), 184, 112 * Math.cos(a) - 5, 1.2], [98 * Math.sin(a), 204, 112 * Math.cos(a) - 5, 1.2]], 5);
    }
    h.paint.patch(BRASS, [[-46, 182, 212, 98], [-24, 182, 212, 108]]);
    h.paint.patch(INK, [[-41, 194, 202, 102], [-30, 194, 202, 107]]);
    // Sideburns continue along the jaw into a forked beard.
    h.profile(0xa54e34, [[14, 15, 25, 56], [34, 41, 50, 43], [47, 50, 50, 41], [58, 32, 30, 66]], 12);
    for (const s of [-1, 1]) {
      h.stroke(0xab5537, [[s * 79, 136, 22, 10], [s * 72, 87, 38, 16], [s * 51, 52, 65, 24], [s * 14, 33, 72, 26], [s * 5, 12, 71, 8]]);
      h.stroke(0xb56036, [[s * 4, 93, 99, 7], [s * 24, 87, 99, 8], [s * 40, 72, 89, 2]]);
      h.paint.stroke(hi, [[s * 43, 61, 88, 0.5], [s * 31, 48, 96, 2], [s * 24, 35, 98, 0.5]]);
    }
  } else {
    // Windblown crest crossing the brow, copper forelock and a pilot's comm.
    for (let i = 0; i < 5; i++) {
      const k = i * 15;
      const tip = -91 - Math.sin(i * 0.91) * 18 + i * 5;
      h.stroke(colour, [[70, 190 + k * 0.3, 41 - k, 15], [45, 188 + k, 79 - k, 23], [0, 198 + k, 94 - k, 24], [-58, 220 + k, 77 - k, 20], [tip, 225 + k * 0.75, 57 - k, 1.2]], 9);
      h.paint.stroke(i === 0 ? 0xe98347 : hi, [[52, 190 + k, 101 - k, 0.5], [0, 197 + k, 118 - k, 3], [-50, 216 + k, 100 - k, 2.8], [tip + 7, 224 + k * 0.75, 66 - k, 0.5]], 6);
    }
    h.stroke(colour, [[69, 197, 56, 18], [83, 162, 46, 12], [76, 117, 52, 1.4]]);
    h.stroke(INK, [[-95, 143, 22, 4], [-91, 106, 81, 3], [-53, 80, 112, 3]]);
    h.stroke(INK, [[-57, 81, 111, 6], [-45, 79, 113, 6]]);
  }
}

function portrait(mat, parent, who, asleep) {
  const h = new CrewPart(), f = FACES[who.style], w = f.width;
  const { skin, style } = who;
  const zAt = (x) => 98 * Math.max(0, 1 - (x / w) ** 2) ** 0.29 - 2;
  h.profile(skin, [
    [27, 20, 27, 49, 0, f.shade], [33, 31, 48, 39], [52, f.jaw - 8, 71, 18],
    [81, f.jaw, 85, 9], [111, w - 4, 95, 1], [128, w, 98, -2], [164, w, 98, -2],
    [196, w, 95, -4], [221, w - 12, 83, -8], [241, 49, 61, -10], [251, 18, 26, -8],
  ], 24, 0.58);
  h.profile(skin, [[96, 4, 7, 95, 0, f.shade], [101, f.nose, 13, 99, 0, f.shade],
    [108, f.nose * 0.85, 15, 102], [119, 9, 12, 101], [147, 8, 7, 96], [159, 10, 6, 91]], 10);
  for (const s of [-1, 1]) {
    h.profile(skin, [[98, 5, 8, 1, 82 * s], [115, 11, 17, 3, 86 * s], [138, 14, 14, 3, 87 * s], [146, 8, 9, 1, 88 * s]], 8);
    h.paint.disc(f.shade, s * (f.nose - 5), 103, 112, 3.1, 1.6);
    h.paint.patch(f.light, [[38 * s, 112, 114, 90], [51 * s, 114, 117, 84], [67 * s, 117, 118, 69]]);
    if (style === 'bun') for (let i = 0; i < 5; i++) {
      const x = 23 + 7 * i;
      h.paint.disc(0x985554, s * x, 110 + Math.sin(i * 4) * 4, zAt(x) + 2, 1.3);
    }
    if (style === 'crop' || style === 'bun') h.stroke(BRASS, [[s * 88, 106, 11, 3], [s * 88, 88, 9, 3], [s * 88, 87, -4, 3], [s * 88, 105, -5, 3]]);
  }
  h.trim.profile(INK, [[114, 13, 20, 7, -91], [123, 17, 23, 7, -91], [148, 16, 21, 7, -91], [155, 9, 14, 7, -91]], 10);
  h.paint.disc(who.accent, -97, 134, 32, 7, 10);
  h.paint.patch(f.light, [[-4, 110, 112, 118], [1, 109, 113, 118], [6, 110, 111, 116]]);
  h.paint.patch(f.lip, [[-24, 74, 76, 92], [-8, 75, 81, 96], [0, 74, 79, 97], [8, 75, 81, 96], [24, 74, 76, 92]]);
  h.paint.patch(f.shade, [[-14, 68, 72, 95], [0, 64, 71, 97], [14, 68, 72, 95]]);
  const mouthShape = new CrewPart();
  mouthShape.paint.patch(INK, [[-26, 0, 1, 92], [-10, -2, 1, 97], [0, -2.5, 0, 98], [14, -2, 1, 97], [26, 0, 1, 92]]);
  const lashes = asleep ? null : new CrewPart();
  eyes(h, lashes, f, style, zAt);
  hair(h, who, f);
  const head = h.finish(mat, parent);
  head.position.y = 0.46;
  if (asleep) head.rotation.x = 0.16;
  const mouth = mouthShape.finish(mat, head);
  mouth.position.y = 0.074;
  const lids = lashes?.finish(mat, head) ?? null;
  if (lids) lids.position.y = 0.131;
  return { head, lids, mouth };
}

// All suit coordinates below use the same millimetres as the portraits.
// Boot soles lie at zero. The jacket and arms pivot at the belt (1040 mm).
const SEAL = 0x453950, METAL = 0x91879c, LAMP = 0x9affed;
const BUILD = {
  crop:   { shoulder: 209, waist: 159, foot: 125, phase: 0.2 },
  bun:    { shoulder: 194, waist: 147, foot: 98, phase: 2.5 },
  beanie: { shoulder: 229, waist: 180, foot: 147, phase: 1.2 },
  swept:  { shoulder: 201, waist: 146, foot: 135, phase: 3.7 },
};

function trousers(body, suit, { accent, style }) {
  const { waist, foot } = BUILD[style];
  for (const s of [-1, 1]) {
    const x = s * foot, hip = s * 90, knee = (x + hip) * 0.5;
    const step = s * (style === 'swept' ? 45 : style === 'bun' ? -33 : 13);
    // Tailored trousers over a stretch gusset and ribbed knee.
    body.profile(SEAL, [
      [411, 63, 68, step + 20, knee], [496, 76, 82, step + 31, knee],
      [581, 78, 82, step + 12, knee], [741, 92, 103, step * 0.5, hip, INK],
      [877, 99, 112, 0, hip], [946, 84, 109, 0, hip],
    ]);
    body.profile(suit, [[575, 82, 92, step + 12, knee], [610, 86, 98, step + 11, knee], [750, 98, 110, step * 0.5, hip], [787, 98, 110, step * 0.45, hip]]);
    body.trim.profile(INK, [[751, 101, 115, step * 0.5, hip], [794, 102, 118, step * 0.45, hip]]);
    body.profile(METAL, [[639, 20, 48, 10, hip + s * 91], [656, 23, 52, 10, hip + s * 91], [774, 21, 48, 8, hip + s * 91]], 8);
    const seam = (hip + knee) / 2;
    body.paint.patch(SEAL, [[seam, 681, 692, step * 0.72 + 114], [seam + s * 24, 683, 694, step * 0.72 + 111],
      [seam + s * 47, 691, 702, step * 0.69 + 100], [seam + s * 67, 703, 714, step * 0.65 + 82]]);
    body.profile(accent, [[723, 24, 54, 10, hip + s * 91], [752, 24, 54, 10, hip + s * 91]], 8);
    body.profile(suit, [[136, 57, 62, step, x], [214, 52, 65, step, x],
      [340, 73, 80, step - 10, knee], [406, 72, 76, step - 2, knee], [432, 68, 73, step + 8, knee]]);
    body.profile(accent, [[431, 36, 24, step + 79, knee], [480, 66, 43, step + 84, knee],
      [532, 65, 44, step + 72, knee], [553, 50, 34, step + 68, knee]], 8);
    body.paint.patch(INK, [[knee - 36, 506, 518, step + 118], [knee, 494, 506, step + 131], [knee + 36, 506, 518, step + 118]]);
    for (let j = 0; j < 3; j++) {
      const y = 391 - j * 17;
      body.paint.patch(SEAL, [[knee - s * 22, y, y + 8, step + 71], [knee, y - 9, y - 1, step + 76], [knee + s * 22, y - 13, y - 5, step + 71]]);
    }
    // Turned-out toes, separate rubber soles and armoured insteps.
    const toe = x + s * 15;
    body.trim.profile(INK, [[0, 72, 132, step + 49, toe], [16, 75, 135, step + 49, toe], [28, 74, 132, step + 49, toe]]);
    body.profile(SEAL, [[22, 74, 132, step + 49, toe], [61, 71, 127, step + 48, toe],
      [91, 62, 103, step + 29, toe], [122, 67, 79, step, x], [195, 72, 75, step, x]]);
    body.profile(suit, [[34, 65, 67, step + 116, toe], [67, 59, 54, step + 121, toe], [82, 49, 46, step + 97, toe]]);
    body.trim.profile(INK, [[160, 70, 80, step, x], [184, 76, 83, step, x], [209, 72, 79, step, x]]);
    body.paint.patch(accent, [[x - 25, 176, 197, step + 82], [x, 176, 197, step + 85], [x + 25, 176, 197, step + 82]]);
  }
  body.profile(SEAL, [[830, 131, 92], [905, 183, 119], [952, 181, 121], [994, waist, 113], [1050, waist, 108]]);
  body.trim.profile(INK, [[969, waist + 23, 129], [1037, waist + 14, 121]]);
  body.trim.profile(METAL, [[978, 58, 23, 120], [1029, 58, 23, 120]], 8);
  body.paint.patch(INK, [[-39, 986, 1021, 142], [0, 986, 1021, 145], [39, 986, 1021, 142]]);
  body.paint.patch(accent, [[-29, 998, 1009, 146], [29, 998, 1009, 146]]);
  for (const s of [-1, 1]) {
    const x = 142 * s;
    body.profile(SEAL, [[897, 42, 33, 78, x], [925, 52, 46, 78, x], [1012, 49, 47, 78, x]], 8);
    body.trim.profile(INK, [[967, 52, 52, 78, x], [1013, 51, 49, 78, x]], 8);
    body.paint.disc(METAL, x, 984, 131, 7);
  }
}

// A glove is posed by its wrist and middle knuckle, with the index finger
// on the 'across' side. Each finger folds slightly towards the palm.
function glove(b, suit, wrist, knuckle, across, curl) {
  const local = (reach, spread, bend, radius) => {
    const p = knuckle.map((x, i) => x + reach * (x - wrist[i]) + spread * across[i] + bend * curl[i]);
    return [...p, radius];
  };
  b.stroke(SEAL, [[...wrist, 36], local(-0.48, 0, 0, 42), [...knuckle, 37]], 10);
  b.stroke(suit, [local(-0.81, 0, -20, 20), local(-0.46, 0, -21, 25), local(-0.18, 0, -19, 22)], 8);
  for (let i = 0; i < 4; i++) {
    const offset = 28 - i * 18, length = [1, 1.07, 0.95, 0.77][i];
    b.stroke(INK, [local(-0.18, offset, 0, 11), local(0.33 * length, offset, 0, 10),
      local(0.66 * length, offset, 8, 9), local(0.85 * length, offset, 25, 7)], 7);
  }
  b.stroke(SEAL, [local(-0.72, 22, 0, 18), local(-0.44, 44, 6, 15), local(-0.1, 48, 21, 12), local(0.16, 44, 29, 10)], 8);
}

// Arm paths and glove orientation in each tableau. The far hand is mirrored
// unless its job differs, e.g. the free hand at Vane's side.
function armPose(pose, s) {
  switch (pose) {
    case 'behind':
      return [[s * 264, 86, -113], [s * 104, -58, -180], [s * 44, -75, -179], [0, 1, 0], [0, 0, 1]];
    case 'hips':
      return [[s * 379, 110, -36], [s * 227, -44, 57], [s * 184, -82, 106], [0.55 * s, -0.62, -0.52], [-0.73 * s, -0.63, -0.1]];
    case 'mug':
      return s > 0
        ? [[245, 80, 15], [179, 155, 226], [134, 165, 285], [0, 1, 0], [-0.86, 0, -0.52]]
        : [[-233, 93, -15], [-249, -157, 28], [-243, -227, 40], [0, 0, 1], [1, 0, 0]];
    default: { // sleeping, or folded higher on the chest
      const y = (pose === 'sleep' ? 68 : 141) + s * 58;
      return [[s * 249, y - 8, 71], [-s * 18, y, 194], [-s * 92, y, 199], [0, 1, 0], [0, 0, -1]];
    }
  }
}

// Okafor’s bars, Vane’s geode, Lindqvist’s coil and Tenzin’s sun.
function insignia(b, suit, { style, accent }) {
  b.stroke(INK, [[72, 273, 111, 37], [72, 273, 156, 37]], 16);
  b.paint.disc(accent, 72, 273, 158, 29, 29, 16);
  if (style === 'swept') {
    b.paint.disc(BRASS, 72, 273, 159, 13, 13);
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      b.paint.stroke(BRASS, [[72 + Math.cos(a) * 17, 273 + Math.sin(a) * 17, 160, 2], [72 + Math.cos(a) * 24, 273 + Math.sin(a) * 24, 160, 1.5]], 5);
    }
  } else if (style === 'bun') {
    b.paint.patch(INK, [[54, 276, 277, 159], [72, 251, 294, 159], [90, 276, 277, 159]]);
    b.paint.patch(suit, [[66, 276, 277, 160], [72, 260, 288, 160], [78, 276, 277, 160]]);
  } else if (style === 'beanie') {
    b.paint.disc(INK, 72, 273, 159, 18);
    b.paint.disc(LAMP, 72, 273, 160, 9);
  } else {
    for (let i = 0; i < 3; i++) b.paint.patch(INK, [[55, 258 + i * 11, 264 + i * 11, 159], [89, 258 + i * 11, 264 + i * 11, 159]]);
  }
  b.trim.profile(INK, [[251, 63, 34, 122, -81], [292, 63, 34, 122, -81]], 8);
  b.paint.patch(LAMP, [[-115, 266, 279, 152], [-81, 266, 279, 158], [-65, 266, 279, 156]]);
  b.paint.disc(accent, -48, 272, 153, 6);
}

function personalKit(b, { style, accent }) {
  if (style === 'crop') {
    // Raised mantle, clasp and three rank bars on the commander’s shoulder.
    b.profile(INK, [[365, 220, 149], [412, 159, 128], [454, 121, 119], [475, 113, 109]], 16);
    b.paint.patch(BRASS, [[-34, 389, 411, 150], [0, 372, 394, 154], [34, 389, 411, 150]]);
    for (let i = 0; i < 3; i++) {
      const x = 201 + 14 * i;
      b.paint.stroke(BRASS, [[x, 364, 109, 4], [x, 382, 102, 4]], 6);
    }
  } else if (style === 'bun') {
    // Insulated cowl and a pair of sample vials on the pack.
    b.profile(0x774967, [[367, 114, 137], [385, 135, 145], [425, 119, 120], [463, 112, 115]], 16);
    b.stroke(accent, [[-125, 433, 1, 19], [-88, 420, 103, 25], [0, 396, 133, 25], [100, 420, 98, 22], [127, 432, 1, 17]], 10);
    for (const x of [-161, -128]) {
      b.profile(accent, [[188, 15, 15, -130, x], [372, 16, 16, -130, x]], 8);
      b.trim.profile(INK, [[325, 18, 18, -130, x], [383, 18, 18, -130, x]], 8);
    }
  } else if (style === 'beanie') {
    // Pressure hoses with metal couplings on the engineer’s vest.
    for (const s of [-1, 1]) {
      b.trim.stroke(SEAL, [[s * 144, 215, 108, 20], [s * 143, 358, 121, 26], [s * 136, 402, 71, 28], [s * 131, 399, -100, 21]], 8);
      b.stroke(METAL, [[s * 143, 297, 118, 30], [s * 143, 334, 124, 30]], 8);
    }
  } else {
    // Flight harness and a loose orange silk scarf knotted on the left.
    for (const s of [-1, 1]) {
      b.stroke(INK, [[s * 60, 67, 114, 16], [s * 143, 199, 106, 21], [s * 139, 356, 107, 20], [s * 126, 401, 85, 20], [s * 125, 389, -95, 18]], 8);
      b.stroke(BRASS, [[s * 141, 205, 109, 24], [s * 141, 243, 109, 24]], 8);
    }
    b.profile(0xbf422f, [[374, 109, 134], [417, 127, 142], [471, 97, 97]], 16);
    b.stroke(0xf6783c, [[105, 443, 8, 27], [81, 410, 105, 26], [7, 401, 136, 21], [-76, 419, 109, 20], [-133, 430, 77, 26]], 12);
    b.stroke(0xdf412c, [[-121, 420, 95, 24], [-157, 383, 119, 21], [-165, 345, 124, 16], [-197, 312, 128, 2]], 8);
  }
}

function jacket(b, suit, who, pose) {
  const { accent, style, skin } = who;
  const { waist, shoulder } = BUILD[style];
  b.profile(SEAL, [[-57, waist - 9, 98], [26, waist, 111], [160, waist + 14, 125],
    [291, shoulder - 9, 137], [378, shoulder, 117], [425, 115, 96], [440, 70, 64]]);
  const shell = style === 'beanie' ? 0x657388 : suit;
  b.profile(shell, [[65, waist + 3, 119, 0, 0, METAL], [105, waist + 16, 130], [231, shoulder - 6, 147, 5],
    [325, shoulder + 2, 146], [380, shoulder, 124], [404, 147, 112]], 16);
  b.trim.profile(INK, [[321, shoulder + 7, 151], [376, shoulder + 1, 129], [412, 145, 116]], 16);
  b.profile(accent, style === 'crop'
    ? [[332, shoulder + 10, 153], [366, shoulder + 5, 142]]
    : [[332, shoulder + 10, 153], [377, shoulder + 5, 134], [409, 157, 120], [420, 98, 111]], 16);
  b.profile(skin, [[418, 65, 64, -9], [467, 52, 56, -7], [530, 53, 56, -7]]);
  b.trim.profile(INK, [[392, 134, 133], [421, 111, 116], [462, 88, 82], [468, 74, 77]], 16);
  b.profile(accent, [[422, 115, 117], [441, 101, 103]], 16);
  // Split hard shell over a recessed pressure seal.
  b.paint.stroke(INK, [[0, 68, 118, 8], [0, 112, 133, 9], [0, 231, 151, 9], [0, 332, 151, 9], [0, 398, 117, 9]]);
  for (const s of [-1, 1]) {
    b.paint.stroke(SEAL, [[s * 61, 69, 110, 3], [s * 112, 180, 123, 3], [s * 141, 226, 114, 3], [s * 166, 345, 92, 3]]);
    b.paint.stroke(INK, [[s * 137, 225, 114, 3], [s * 78, 198, 136, 3], [s * 9, 186, 150, 3]]);
  }
  insignia(b, suit, who);
  personalKit(b, who);
  // Compact air reserve, mounted clear of hands clasped behind the back.
  b.trim.profile(INK, [[82, 98, 55, -138], [142, 131, 71, -138], [333, 128, 68, -138], [394, 91, 47, -138]]);
  b.profile(accent, [[239, 84, 24, -193], [338, 78, 20, -193]], 10);
  for (let i = 0; i < 3; i++) {
    const y = 147 + 27 * i;
    b.stroke(METAL, [[-70, y, -195, 7], [0, y, -210, 8], [70, y, -195, 7]], 6);
  }
  for (const s of [-1, 1]) {
    const [elbow, wrist, knuckle, across, curl] = armPose(pose, s);
    const joint = [s * shoulder, 347, 0];
    const mid = (a, c, t, r) => [...a.map((x, i) => x + (c[i] - x) * t), r];
    b.stroke(SEAL, [[...joint, 82], mid(joint, elbow, 0.73, 60), [...elbow, 63], mid(elbow, wrist, 0.48, 55), [...wrist, 42]], 10);
    b.stroke(shell, [mid(joint, elbow, 0.08, 84), mid(joint, elbow, 0.48, 73), mid(joint, elbow, 0.78, 65)], 10);
    b.stroke(accent, [mid(joint, elbow, 0.51, 80), mid(joint, elbow, 0.59, 80)], 10);
    b.profile(INK, [[291, 86, 95, 0, s * (shoulder + 20)], [342, 95, 110, 0, s * (shoulder + 11)],
      [387, 91, 92, 0, s * shoulder], [421, 41, 45, 0, s * shoulder]], 12);
    b.profile(style === 'crop' ? INK : suit, [[316, 92, 107, 0, s * (shoulder + 18)], [352, 100, 114, 0, s * (shoulder + 10)],
      [393, 89, 100, 0, s * shoulder], [427, 46, 50, 0, s * shoulder], [429, 21, 28, 0, s * shoulder]], 12);
    b.profile(accent, [[329, 101, 119, 0, s * (shoulder + 14)], [356, 104, 121, 0, s * (shoulder + 9)]], 12);
    b.stroke(suit, [mid(elbow, wrist, 0.19, 63), mid(elbow, wrist, 0.34, 70), mid(elbow, wrist, 0.78, 54)], 10);
    b.stroke(SEAL, [mid(elbow, wrist, 0.28, 72), mid(elbow, wrist, 0.31, 72)], 10);
    b.trim.stroke(INK, [mid(elbow, wrist, 0.71, 60), mid(elbow, wrist, 0.94, 52)], 10);
    b.stroke(accent, [mid(elbow, wrist, 0.76, 63), mid(elbow, wrist, 0.85, 60)], 10);
    glove(b, suit, wrist, knuckle, across, curl);
  }
  if (pose === 'mug') {
    b.profile(accent, [[119, 35, 35, 269, 79], [127, 44, 44, 269, 79], [222, 48, 48, 269, 79]], 16);
    b.trim.profile(INK, [[211, 49, 49, 269, 79], [224, 50, 50, 269, 79]], 16);
    b.profile(suit, [[223, 46, 46, 269, 79], [225, 45, 45, 269, 79]], 16);
    b.profile(0x502832, [[225, 41, 41, 269, 79], [226, 41, 41, 269, 79]], 16);
    b.stroke(accent, [[119, 196, 276, 8], [157, 190, 274, 8], [151, 151, 274, 8], [117, 142, 276, 8]]);
  }
}

export function crewFigure(mats, toon, who, { pose = who.pose, asleep = false } = {}) {
  const mat = toon.make({ vertexColors: true });
  const suit = mats.suitWhite.color.getHex();
  const legs = new CrewPart(), coat = new CrewPart();
  trousers(legs, suit, who);
  jacket(coat, suit, who, asleep ? 'sleep' : pose);
  const group = legs.finish(mat, new THREE.Group());
  const upperBody = coat.finish(mat, group);
  upperBody.position.y = 1.04;
  const { head, lids, mouth } = portrait(mat, upperBody, who, asleep);
  group.scale.setScalar(who.tall);
  group.userData = { ...group.userData, who, upperBody, head, lids, mouth, yaw: 0, pitch: 0, talkNod: 0, speech: 0 };
  return group;
}

// The four of them, up and about in the bay. They stay hidden until the
// campaign is over.
export class Crew {
  constructor(scene, { mats, toon }) {
    this.group = new THREE.Group();
    this.group.visible = this.up = false;
    this.members = CREW.map((who) => {
      const figure = crewFigure(mats, toon, who), [x, z, yaw] = who.at;
      figure.position.set(x, 0, z);
      figure.rotation.y = yaw;
      this.group.add(figure);
      return { who, figure, yaw, said: 0, turn: 0, face: new THREE.Vector3(x, 1.55 * who.tall, z) };
    });
    SunShadow.mark(this.group);
    this.obstacles = CREW.map(({ at: [x, z] }) => ({ x, z, r: 0.34, y0: -99, y1: -98 }));
    scene.add(this.group);
  }

  // Up, or not yet. Only people who are there get in the way.
  setUp(on) {
    this.up = on;
    for (const m of this.members) {
      m.said = m.turn = 0;
      const data = m.figure.userData;
      data.speech = data.talkNod = 0;
      data.mouth.scale.y = 1;
    }
    for (const o of this.obstacles) { o.y0 = on ? 0 : -99; o.y1 = on ? 2 : -98; }
  }

  // The next thing `id` has to say, turning to whoever asked.
  talk(id, lines) {
    const m = this.members.find((c) => c.who.id === id);
    m.turn = 9;
    const line = lines[m.said++ % lines.length];
    for (const other of this.members) other.figure.userData.speech = 0;
    m.figure.userData.talkNod = 1;
    m.figure.userData.speech = clamp(line.length / 52, 0.5, 3.4);
    return { who: m.who, face: m.face, line };
  }

  get strangers() { return this.members.filter((m) => !m.said); }

  update(t, dt, eye) {
    if (dt <= 0) return;
    for (const m of this.members) {
      const { rotation, position } = m.figure;
      m.turn -= dt;
      const want = m.turn > 0 && position.distanceTo(eye) < 5 ? Math.atan2(eye.x - position.x, eye.z - position.z) : m.yaw;
      rotation.y += Math.atan2(Math.sin(want - rotation.y), Math.cos(want - rotation.y)) * (1 - Math.exp(-3 * dt));
      poseCrew(m.figure, t, dt, eye);
    }
  }
}

const _p = new THREE.Vector3();
// Feet stay planted. Shift the torso first, then follow the player with the
// head, including at different eye heights. Use character-specific phases so
// they breathe and blink independently of construction order.
function poseCrew(figure, t, dt, target) {
  const data = figure.userData;
  const { upperBody, head, lids, mouth, who } = data;
  const { phase } = BUILD[who.style];
  figure.worldToLocal(_p.copy(target));
  const distance = Math.hypot(_p.x, _p.z);
  const near = distance < 5 && _p.z > -0.65 * distance;
  const yaw = near ? clamp(Math.atan2(_p.x, _p.z), -1.15, 1.15) : Math.sin(t * 0.23 + phase) * 0.3;
  const pitch = near ? clamp(Math.atan2(1.64 - _p.y, distance), -0.26, 0.32) : 0;
  data.yaw = damp(data.yaw, yaw, 4, dt);
  data.pitch = damp(data.pitch, pitch, 5, dt);
  data.talkNod = Math.max(0, data.talkNod - dt * 1.8);
  data.speech = Math.max(0, data.speech - dt);
  const nod = Math.sin(data.talkNod * TAU);
  upperBody.position.y = 1.04 + Math.sin(t * 1.45 + phase) * 0.006;
  upperBody.rotation.x = Math.sin(t * 0.72 + phase) * 0.018 + nod * 0.035;
  upperBody.rotation.z = Math.sin(t * 0.55 + phase * 1.7) * 0.015;
  upperBody.rotation.y = data.yaw * 0.22;
  head.rotation.y = data.yaw * 0.78;
  head.rotation.x = data.pitch + Math.sin(t * 0.9 + phase) * 0.02 + nod * 0.05;
  const blink = Math.abs((t + phase) % (4 + phase * 0.3) - 2);
  lids.visible = blink > 0.032;
  lids.scale.y = clamp((blink - 0.03) * 14, 0.01, 1);
  const syllable = Math.abs(Math.sin(data.speech * who.voice * 12));
  mouth.scale.y = 1 + 2.1 * syllable * clamp(data.speech * 7, 0, 1);
}
