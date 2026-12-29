// Kestrel's printed signs, berth numbers and field posters share one sheet.
// Bake their UV rectangles before Builder merges the whole deck by material.
import * as THREE from 'three';
import { noGlow } from './builder.js';
import { rng } from './util.js';

const INK = '#1b1832', PAPER = '#fff3d9', APRICOT = '#ff995a', ICE = '#76f6e4';
const WIDTH = 2048, HEIGHT = 1024;
const tiles = new Map();
let print;

// Nursery cuttings from the plains, trained toward the light. Two folded
// ribbons form each leaf. Duplicate the faces so the undersides get light.
export function cuttings(b, mats, x, y, z, seed) {
  const r = rng(seed);
  b.cyl(0.225, 0.165, 0.32, 10, mats.hullDark, x, y + 0.16, z);
  b.cyl(0.234, 0.224, 0.08, 10, mats.rust, x, y + 0.3, z);
  b.cyl(0.207, 0.207, 0.02, 10, mats.dark, x, y + 0.34, z, { ink: false });
  const positions = [], indices = [], colors = [];
  const tip = new THREE.Color(0xffd576), vein = new THREE.Color(0x1a827e);
  for (let i = 0; i < 13; i++) {
    const a = i * 2.4, dx = Math.cos(a), dz = Math.sin(a);
    const reach = r.range(0.11, 0.4), length = 1.12 - 1.48 * reach;
    for (let j = 0; j <= 4; j++) {
      const t = j / 4, width = [0.012, 0.052, 0.092, 0.057, 0.002][j];
      const u = t * t * reach, h = y + 0.32 + length * t + Math.sin(t * Math.PI) * 0.14;
      const base = positions.length / 3;
      for (const side of [-1, 0, 1]) {
        const offset = u + (side ? 0 : width * 0.52);
        positions.push(x + dx * offset - dz * width * side, h, z + dz * offset + dx * width * side);
        const tint = vein.clone().lerp(tip, i % 4 === 0 ? t * t : 0.18 * t).multiplyScalar([0.63, 1.35, 0.92][side + 1]);
        colors.push(tint.r, tint.g, tint.b);
        if (side < 1 && j) {
          const p = base + side + 1;
          indices.push(p - 3, p, p + 1, p - 3, p + 1, p - 2);
        }
      }
    }
  }
  const start = positions.length / 3;
  positions.push(...positions);
  colors.push(...colors);
  indices.push(...indices.map((v) => v + start).reverse());
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(positions.length / 3 * 2), 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  b.add(g, mats.ground, { ink: false });
}

// Paired fold-down seats. The supplied origin is the rear of the
// backrest, +z toward the aisle. Fits the original bench footprint.
export function banquette(b, mats, matrix) {
  const opts = { matrix };
  b.box(2.41, 0.17, 0.48, mats.dark, 0, 0.31, 0.32, opts);
  for (const side of [-1, 1]) {
    b.box(0.14, 0.36, 0.46, mats.frame, side * 0.98, 0.18, 0.32, opts);
    b.box(1.17, 0.13, 0.59, mats.cushion, side * 0.6, 0.46, 0.36, opts);
    b.box(1.16, 0.52, 0.13, mats.shipHullDark, side * 0.6, 0.74, 0.13, { matrix, rotX: -0.16 });
    b.box(1.15, 0.075, 0.14, mats.shipTeal, side * 0.6, 0.88, 0.12, { matrix, rotX: -0.16 });
    b.box(0.09, 0.28, 0.4, mats.hullDark, side * 1.19, 0.53, 0.24, opts);
  }
}

export function placard(b, id, width, height, x, y, z, opts) {
  print ??= makeSheet();
  const [u, v, w, h] = tiles.get(id);
  const { uv } = b.plane(width, height, print, x, y, z, opts).attributes;
  // Leave a gutter between neighbouring prints as the mip level changes.
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (u + 4 + uv.getX(i) * (w - 8)) / WIDTH, 1 - (v + h - 4 - uv.getY(i) * (h - 8)) / HEIGHT);
  }
}

function makeSheet() {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const c = canvas.getContext('2d');
  c.fillStyle = INK;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  function tile(id, x, y, w, h, draw) {
    tiles.set(id, [x, y, w, h]);
    c.save();
    c.translate(x, y);
    c.beginPath();
    c.rect(0, 0, w, h);
    c.clip();
    draw();
    c.restore();
  }
  const rect = (color, ...dims) => { c.fillStyle = color; c.fillRect(...dims); };
  const circle = (color, x, y, r) => {
    c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  };
  const polygon = (color, ...points) => {
    c.fillStyle = color; c.beginPath();
    for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
    c.fill();
  };
  const label = (str, color, size, x, y, max, mono = false) => {
    c.fillStyle = color;
    c.font = mono ? `bold ${size}px monospace` : `italic 900 ${size}px system-ui, sans-serif`;
    c.fillText(str, x, y, max);
  };
  tile('kestrel', 0, 0, 1024, 128, () => {
    // The twin peaks of the Survey Division insignia.
    polygon(PAPER, 17, 103, 82, 22, 105, 22, 58, 84, 86, 84, 69, 103);
    polygon(PAPER, 81, 103, 114, 57, 151, 103, 120, 103, 114, 92, 106, 103);
    circle(APRICOT, 131, 35, 14);
    label('KESTREL', PAPER, 110, 168, 102, 540);
    rect(APRICOT, 743, 25, 5, 80);
    label('SERATH', APRICOT, 48, 778, 63, 220, true);
    label('OUTPOST  /  07', PAPER, 25, 778, 99, 220, true);
  });
  [
    ['pod', ICE, 'POD', 'HOLO TABLE', 'B'],
    ['airlock', APRICOT, 'AIRLOCK', 'SURFACE', 'A'],
    ['vault', '#d8bcff', 'CRYO', 'VAULT LIFT', 'C'],
    ['transit', ICE, 'TRANSIT', 'SHEARWATER', '↑'],
    ['power', APRICOT, 'POWER', 'MAIN BREAKER', 'ϟ'],
    ['bay', APRICOT, 'BAY', 'OBSERVATION', 'A'],
  ].forEach(([id, color, title, sub, symbol], i) => {
    tile(id, i % 2 * 512, 128 + Math.floor(i / 2) * 128, 512, 128, () => {
      rect(color, 0, 0, 129, 128);
      c.textAlign = 'center';
      label(symbol, INK, 89, 62, 96, 106);
      c.textAlign = 'left';
      label(title, PAPER, 77, 147, 76, 335);
      label(sub, color, 29, 151, 111, 335, true);
    });
  });
  for (let i = 1; i <= 5; i++) {
    tile('berth' + i, 768, 512 + (i - 1) * 102, 256, 102, () => {
      label('0' + i, i === 5 ? APRICOT : ICE, 92, 14, 84, 130);
      label('CRYO', PAPER, 30, 158, 49, 84, true);
      for (let j = 0; j < 5; j++) rect(j < i ? PAPER : '#53456d', 158 + j * 17, 60, 12, 16);
    });
  }

  // A pair of block prints from the survey office, made before the blackout.
  const r = rng(125);
  tile('serath', 0, 512, 384, 512, () => {
    const sky = c.createLinearGradient(0, 0, 0, 370);
    sky.addColorStop(0, '#472e72'); sky.addColorStop(0.6, '#fc7776'); sky.addColorStop(1, '#ffc878');
    rect(sky, 0, 0, 384, 400);
    for (let i = 0; i < 56; i++) circle(PAPER, r.range(0, 384), r.range(0, 188), r.range(0.5, 2));
    circle('#ffe096', 211, 149, 100);
    circle('#ff925c', 229, 166, 91);
    circle('#854477', 247, 174, 80);
    c.strokeStyle = PAPER;
    for (const offset of [0, 12]) {
      c.beginPath(); c.ellipse(211, 149, 266, 30 + offset, -0.36, 0, Math.PI);
      c.lineWidth = offset ? 3 : 12; c.stroke();
    }
    for (const [layer, color] of ['#c35369', '#6b3669', INK].entries()) {
      for (let x = -20; x < 400; x += r.range(35, 80)) {
        const w = r.range(15, 58), y = r.range(192, 266) + layer * 64;
        polygon(color, x - 80, 406, x, y, x + w, y - 6, x + w + 68, 406);
      }
    }
    // Gliding Skyrays crossing the low sun.
    for (const [x, y, s] of [[113, 170, 1], [66, 147, 0.5], [165, 214, 0.7]]) {
      polygon(INK, x - 46 * s, y - 25 * s, x, y - 6 * s, x + 34 * s, y - 30 * s, x + 8 * s, y + 4 * s, x + 12 * s, y + 46 * s, x - 5 * s, y + 2 * s);
    }
    label('SERATH', PAPER, 80, 19, 440, 340);
    label('KESTREL FIELD SERIES   /   01', APRICOT, 18, 25, 478, 340, true);
  });
  tile('listen', 384, 512, 384, 512, () => {
    rect('#2b496b', 0, 0, 384, 512);
    for (let i = 1; i < 10; i++) {
      c.strokeStyle = i % 3 ? '#5b83a1' : ICE;
      c.lineWidth = 3;
      c.beginPath(); c.arc(192, 197, 22 * i, 0, Math.PI * 2); c.stroke();
    }
    // Five survey channels, one for each voice in Serath's chord.
    for (let i = 0; i < 5; i++) {
      const x = 72 + i * 60, y = [174, 125, 61, 153, 205][i], shade = i === 2 ? APRICOT : ICE;
      polygon(INK, x - 29, y + 76, x, y, x + 28, y + 86, x + 15, 365, x - 12, 365);
      polygon(shade, x - 29, y + 76, x, y, x - 12, 365);
      polygon(PAPER, x - 29, y + 76, x, y, x - 3, y + 68);
    }
    rect(INK, 0, 359, 384, 153);
    label('LISTEN', PAPER, 86, 19, 440, 340);
    label('KESTREL FIELD SERIES   /   02', ICE, 18, 25, 478, 340, true);
  });
  // The corridor reads like a naturalist's notebook. The first three
  // voices are a clue to calling the animal on the last plate.
  const plates = [
    ['strider', 'BASS', '#67417c', '#fa977c', '#ffe993'],
    ['skyray', 'MELODY', '#234578', '#67c6da', '#fff7c0'],
    ['glimmer', 'PULSE', '#354c6e', '#86d8ae', '#ffd892'],
    ['leviathan', 'DUSK PASS', '#70418c', '#f37684', '#ffda85'],
  ];
  const silhouette = (color, x, y, ...curves) => {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x, y);
    for (const p of curves) {
      if (p.length === 4) c.quadraticCurveTo(...p);
      else c.lineTo(...p);
    }
    c.fill();
  };
  plates.forEach(([id, voice, zenith, mist, sun], index) => {
    tile(id, 1024 + index % 2 * 512, Math.floor(index / 2) * 320, 512, 320, () => {
      const sky = c.createLinearGradient(0, 0, 0, 245);
      sky.addColorStop(0, zenith);
      sky.addColorStop(1, mist);
      rect(sky, 0, 0, 512, 256);
      circle(sun, 292, 124, 101);
      for (let i = 0; i < 38; i++) circle(PAPER, r.range(0, 512), r.range(0, 112), r.range(0.5, 1.8));
      for (let i = 0; i < 13; i++) {
        const x = r.range(0, 512), y = r.range(145, 218), width = r.range(16, 60);
        polygon(zenith, x - 60, 258, x - 6, y + 28, x, y, x + width, y - 4, x + width + 36, 258);
      }
      if (id === 'strider') {
        silhouette(APRICOT, 171, 141, [215, 41, 281, 134]);
        silhouette(INK, 62, 198, [130, 170, 162, 134], [192, 100, 252, 121],
          [285, 127, 300, 71], [311, 39, 322, 52], [308, 35], [333, 50], [361, 62], [356, 75],
          [331, 76], [291, 112, 287, 157], [244, 181, 175, 159], [120, 198, 62, 198]);
        for (const [x, step] of [[180, -15], [193, 29], [263, -21], [277, 14]]) {
          polygon(INK, x - 12, 144, x + 10, 144, x + 3, 197, x + step, 236, x + step + 10, 244, x + step - 7, 244, x - 10, 196);
        }
        circle(ICE, 334, 61, 3);
        polygon(ICE, 45, 201, 71, 191, 91, 188, 73, 198);
      } else if (id === 'skyray') {
        for (const [x, y, k] of [[256, 95, 1], [99, 153, 0.42], [403, 140, 0.55]]) {
          c.save();
          c.translate(x, y); c.scale(k, k);
          silhouette(INK, -162, -47, [-49, -35, 0, -9], [56, -44, 163, -39], [55, -13, 15, 30],
            [-24, 92, 20, 130], [-34, 96, -9, 37], [-66, -9, -162, -47]);
          polygon(ICE, -98, -26, 0, 0, 106, -27, 0, 14);
          c.restore();
        }
      } else if (id === 'glimmer') {
        circle(sun, 136, 117, 28);
        silhouette(INK, 141, 121, [147, 173, 189, 179], [226, 147, 257, 165],
          [290, 145, 302, 108], [260, 90, 268, 29], [300, 45, 315, 93], [314, 30, 367, 22],
          [367, 65, 335, 101], [358, 123], [352, 139, 331, 141], [324, 182, 289, 195],
          [307, 240], [286, 240], [264, 208], [236, 211], [254, 243], [186, 243],
          [166, 218, 181, 190], [128, 176, 141, 121]);
        polygon(ICE, 323, 84, 355, 36, 341, 74);
        circle(ICE, 332, 120, 5);
        circle(PAPER, 136, 117, 17);
      } else {
        silhouette(INK, 57, 102, [108, 34, 242, 86], [349, 141, 418, 81], [470, 34], [447, 85],
          [489, 107], [420, 96], [339, 172, 209, 144], [241, 185, 296, 196],
          [180, 204, 156, 143], [86, 142, 57, 102]);
        silhouette(ICE, 68, 108, [107, 134, 152, 130], [145, 136], [98, 139, 68, 108]);
        for (let i = 0; i < 7; i++) {
          const x = 158 + 16 * i, y = 68 + i * i * 0.8;
          polygon(INK, x - 8, y + 6, x + 7, y - 17 + i, x + 10, y + 6);
          polygon(ICE, x, y, x + 7, y - 17 + i, x + 5, y);
        }
        circle(sun, 105, 106, 4);
      }
      polygon(INK, 0, 228, 94, 219, 190, 236, 376, 223, 512, 202, 512, 320, 0, 320);
      label(id.toUpperCase(), PAPER, 55, 23, 288, 302);
      label('0' + (index + 1) + '  /  04', mist, 18, 351, 255, 136, true);
      label(voice, sun, 24, 349, 286, 138, true);
    });
  });

  // Enamel faces on both sides of each sliding pressure door.
  for (const [id, offset, width, color, letter] of [
    ['bulkhead', 1024, 336, ICE, 'B'], ['seal', 1360, 256, APRICOT, 'A'],
  ]) {
    tile(id, offset, 640, width, 384, () => {
      const mid = width / 2;
      rect('#453f61', 0, 0, width, 384);
      for (const sign of [-1, 1]) {
        c.save(); c.translate(mid, 0); c.scale(sign, 1);
        polygon('#9c8ba8', 2, 0, mid - 16, 0, mid - 16, 250, mid - 51, 285, 2, 285);
        polygon('#7a7190', mid - 16, 26, mid - 16, 250, mid - 48, 282, mid - 48, 60);
        polygon(color, 3, 296, mid - 49, 296, mid - 14, 261, mid - 14, 277, mid - 46, 309, 3, 309);
        for (let i = 0; i < 6; i++) rect(INK, mid - 45, 65 + i * 7, 22, 3);
        for (let i = 0; i < mid - 24; i += 20) polygon('#f1c477', i, 354, i + 9, 338, i + 19, 338, i + 10, 354);
        c.restore();
      }
      for (const [rad, fill] of [[65, '#453f61'], [56, '#cabace'], [52, INK], [44, color]]) circle(fill, mid, 153, rad);
      c.textAlign = 'center';
      label(letter, INK, 68, mid - 1, 177, 60);
      polygon(PAPER, mid - 19, 79, mid, 65, mid + 19, 79, mid + 19, 68, mid, 53, mid - 19, 68);
      label('AUTO', PAPER, 21, mid, 253, 90, true);
    });
  }
  tile('voices', 1616, 640, 432, 384, () => {
    circle('#2c2a4e', 219, 148, 116);
    for (let i = 0; i < 68; i++) {
      const a = i * Math.PI / 34;
      const reach = 85 + 20 * Math.cos(3 * a) + 30 * Math.sin(8 * a);
      circle(i % 4 === 0 ? APRICOT : ICE, 216 + Math.cos(a) * reach, 147 + Math.sin(a) * reach, 3);
    }
    c.textAlign = 'center';
    label('07', PAPER, 86, 211, 174, 134);
    label('ACOUSTIC SURVEY', PAPER, 40, 216, 314, 396);
    label('KESTREL   /   SERATH', ICE, 21, 216, 349, 335, true);
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return noGlow(new THREE.MeshBasicMaterial({ map }));
}
