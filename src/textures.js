import * as THREE from 'three';
import { rng } from './util.js';

function canvasTexture(size, draw) {
  const c = document.createElement('canvas');
  [c.width, c.height] = Array.isArray(size) ? size : [size, size];
  const ctx = c.getContext('2d');
  draw(ctx, c.width, c.height);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

// Printed colour and fine linework for the Violet Plains. Paint the tiny
// features once, in metres on the ground or beds on a cliff. Mipmaps keep
// the strokes from sparkling in the distance, even from a moving cockpit.
function polygon(c, ink, ...points) {
  c.fillStyle = ink;
  c.beginPath();
  for (const [x, y] of points) c.lineTo(x, y);
  c.closePath();
  c.fill();
}

// Wrap strokes that cross the edge. The same shape can start at either
// side of the tile, so long sand drifts and fault lines stay unbroken.
function wrappedStamp(width, height, x, y, radius, draw) {
  const wrapX = x < radius ? width : x > width - radius ? -width : 0;
  const wrapY = y < radius ? height : y > height - radius ? -height : 0;
  draw(x, y);
  if (wrapX) draw(x + wrapX, y);
  if (wrapY) draw(x, y + wrapY);
  if (wrapX && wrapY) draw(x + wrapX, y + wrapY);
}

export function sandTexture() {
  return canvasTexture(1024, (c, w, h) => {
    const r = rng(10037);
    c.fillStyle = '#fff8f3';
    c.fillRect(0, 0, w, h);
    // Windrows of darker fines and an ivory lip on the sheltered side.
    for (let i = 0; i < 84; i++) {
      const dx = r.range(38, 208), dy = dx * r.range(-0.46, -0.24);
      const rise = r.range(3, 24), dip = r.range(-9, 14);
      const stain = r.pick(['#af567a33', '#df865638', '#61417726', '#f4a05242']);
      const nick = r.chance(0.44);
      wrappedStamp(w, h, r.next() * w, r.next() * h, dx + 32, (x, y) => {
        const u = x + dx * 0.48, v = y + dy * 0.48 + dip;
        polygon(c, stain, [x, y], [u, v], [x + dx, y + dy], [u + 16, v + rise], [u - 18, v + rise * 0.9]);
        if (nick) {
          polygon(c, '#64406670', [x, y], [u, v], [u + dx * 0.18, v + dy * 0.18], [u, v + 1.7]);
          polygon(c, '#ffffff', [x, y - 1], [u, v - 4], [u + dx * 0.24, v + dy * 0.24], [u, v - 0.5]);
        }
      });
    }
    // Chipped flakes collect in clusters. Two planes and a short wedge of
    // shadow give them weight without adding any tiny occluders.
    for (let i = 0; i < 110; i++) {
      const x0 = r.next() * w, y0 = r.next() * h, n = r.int(3, 13);
      for (let k = 0; k < n; k++) {
        const d = r.range(-45, 45), s = 1 + 6 * r.next() ** 3;
        const x = (x0 + d + w) % w, y = (y0 - d * 0.37 + r.range(-18, 18) + h) % h;
        const face = r.pick(['#9c7891', '#b37271', '#cc9c99', '#856584']);
        wrappedStamp(w, h, x, y, 2 * s, (a, b) => {
          polygon(c, '#754e782f', [a - 2 * s, b + s], [a, b - s], [a + s, b], [a, b + s]);
          polygon(c, face, [a - s, b], [a, b - s], [a + s, b], [a, b + 0.65 * s]);
          polygon(c, '#ffe2b8', [a - s, b], [a, b - s], [a + s, b], [a + 0.2 * s, b - 0.3 * s]);
        });
      }
    }
  });
}

// The cap, veins of ochre and shadowed basalt sit in the same beds on every
// formation. Each face has a different stretch and starting longitude.
export function strataTexture() {
  const map = canvasTexture([1024, 512], (c, w, h) => {
    const r = rng(317);
    c.fillStyle = '#fff8e6';
    c.fillRect(0, 0, w, h);
    for (const [level, rock] of [
      [38, '#ffcba7'], [52, '#dda3a9'], [60, '#ffdcc9'], [109, '#eeb7b1'],
      [118, '#ffd0ae'], [162, '#fff0ed'], [169, '#efcbd7'], [254, '#f7e1ed'],
      [259, '#ffffff'], [280, '#e2c0d8'], [360, '#eac4cd'], [379, '#baa6c5'],
      [395, '#d3bdd9'], [435, '#ada1bf'],
    ]) {
      const phase = level * 0.009;
      const rim = [[0, level]];
      for (let x = 16; x < w; x += 16) {
        const a = x / w * Math.PI * 2;
        rim.push([x, level + 14 * Math.sin(a) * Math.sin(2 * a + phase)
          + 5 * Math.sin(5 * a) + 3 * Math.sin(17 * a) + r.range(-1, 1)]);
      }
      rim.push([w, level]);
      polygon(c, rock, ...rim, [w, h], [0, h]);
      // The edge breaks where the seam narrows. Use the same points as the fill.
      for (let i = 1; i < rim.length; i++) {
        if (r.chance(0.3)) continue;
        const [x, y] = rim[i];
        polygon(c, '#58265999', rim[i - 1], rim[i], [x, y + r.range(0.8, 3.2)]);
      }
    }
    // Rain cuts vertical flutes through the softer layers.
    for (let i = 0; i < 75; i++) {
      const dx = r.range(-16, 20), dy = r.range(27, 177), width = r.range(4, 38);
      const flank = r.pick(['#5a266539', '#91567537', '#fff6d95e']);
      const x = r.range(0, w), y = r.range(42, h - dy);
      const hatch = r.int(0, 6);
      const ledge = (u) => {
        polygon(c, flank, [u, y], [u + width, y + 8], [u + width + dx, y + dy * 0.7],
          [u + dx + 2, y + dy], [u + 4, y + dy * 0.45]);
        polygon(c, '#4522438c', [u, y], [u + 6, y + dy * 0.31], [u + dx, y + dy], [u + 3, y + dy * 0.31]);
        for (let k = 0; k < hatch; k++) {
          const v = y + k * 5;
          polygon(c, '#56295970', [u + 4, v], [u + width, v + 10], [u + 5, v + 1.8]);
        }
      };
      ledge(x);
      if (x > w - 60) ledge(x - w);
      if (x < 16) ledge(x + w);
    }
  });
  map.wrapT = THREE.ClampToEdgeWrapping;
  return map;
}

export function roadTexture() {
  return canvasTexture([256, 1024], (c, w, h) => {
    const r = rng(213);
    c.fillStyle = '#382f4e';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#685775';
    c.fillRect(18, 0, w - 36, h);
    for (const x of [30, 222]) {
      c.fillStyle = '#f1c585';
      c.fillRect(x, 0, 4, h);
      c.fillStyle = '#44364c';
      c.fillRect(x + 3, 0, 1, h);
    }
    for (let y = 0; y < h; y += 128) {
      c.fillStyle = '#332c44';
      c.fillRect(0, y, w, 2);
      c.fillStyle = '#968292';
      c.fillRect(0, y + 2, w, 1);
      c.fillStyle = '#ffe7c6';
      c.fillRect(125, y + 15, 6, 34);
      for (const x of [11, w - 16]) {
        c.fillStyle = '#8ff8e1';
        c.fillRect(x, y + 5, 5, 42);
        c.fillStyle = '#44364c';
        c.fillRect(x, y + 48, 5, 3);
        for (let j = 0; j < 4; j++) {
          const v = y + 75 + j * 10;
          polygon(c, '#b99e97', [x + 1, v], [x + 11, v - 4], [x + 11, v - 1], [x + 1, v + 3]);
        }
      }
    }
    for (const y of [435, 469]) {
      polygon(c, '#ffc468', [85, y + 23], [128, y], [171, y + 23],
        [171, y + 37], [128, y + 14], [85, y + 37]);
    }
    // Wheels have worn two bands into the poured surface.
    for (let i = 0; i < 650; i++) {
      c.fillStyle = r.pick(['#2a193426', '#fff0dd13']);
      c.fillRect(r.pick([69, 186]) + r.range(-14, 14), r.next() * h, r.range(1, 5), r.range(2, 50));
    }
  });
}

// Sparse ink specks and scuffs: multiplies over toon colour for an illustrated surface.
export function speckleTexture(seed = 7, density = 90) {
  const r = rng(seed);
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < density; i++) {
      const x = r.range(0, s), y = r.range(0, s);
      ctx.fillStyle = `rgba(40, 30, 55, ${r.range(0.12, 0.4).toFixed(2)})`;
      if (r.chance(0.7)) {
        ctx.beginPath();
        ctx.arc(x, y, r.range(0.6, 2.2), 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(r.range(0, Math.PI));
        ctx.fillRect(0, 0, r.range(3, 12), r.range(0.8, 1.6));
        ctx.restore();
      }
    }
  });
}

// Dark display with a grid of glowing readouts, three visual variants.
export function screenTexture(seed = 3, variant = 0) {
  const r = rng(seed);
  const tex = canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#101424';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(120, 200, 190, 0.25)';
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 12, s - 24, s - 24);
    const palette = ['#7fe3c8', '#59b7ff', '#f2d27a', '#ff8d8d', '#d9c4ef'];
    if (variant === 0) {
      // dot matrix readout
      const n = 10, cell = (s - 48) / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        if (!r.chance(0.55)) continue;
        ctx.fillStyle = r.chance(0.8) ? palette[0] : r.pick(palette);
        ctx.globalAlpha = r.range(0.35, 1);
        ctx.fillRect(24 + i * cell + 3, 24 + j * cell + 3, cell - 6, cell - 6);
      }
    } else if (variant === 1) {
      // bar graph
      const n = 14, w = (s - 48) / n;
      for (let i = 0; i < n; i++) {
        const h = r.range(10, s - 70);
        ctx.fillStyle = i % 4 === 0 ? palette[1] : palette[0];
        ctx.globalAlpha = 0.9;
        ctx.fillRect(24 + i * w + 2, s - 24 - h, w - 4, h);
      }
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = palette[0];
      ctx.beginPath();
      for (let x = 24; x < s - 24; x += 6) ctx.lineTo(x, 40 + r.range(0, 30));
      ctx.stroke();
    } else {
      // terrain scan: contour rings and a target
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = palette[0];
      for (let k = 1; k <= 5; k++) {
        ctx.beginPath();
        ctx.ellipse(s / 2, s / 2, k * 18, k * 12, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = palette[3];
      ctx.beginPath();
      ctx.arc(s / 2 + r.range(-40, 40), s / 2 + r.range(-30, 30), 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = palette[2];
      for (let i = 0; i < 5; i++) ctx.fillRect(24, 24 + i * 9, r.range(10, 60), 3);
    }
    ctx.globalAlpha = 1;
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// Hazard / label stripes for small accents.
export function stripeTexture() {
  const tex = canvasTexture(64, (ctx, s) => {
    ctx.fillStyle = '#3a3142';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#e9d7a8';
    for (let x = -s; x < s * 2; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, 0); ctx.lineTo(x + 8, 0); ctx.lineTo(x + 8 - s, s); ctx.lineTo(x - s, s);
      ctx.closePath(); ctx.fill();
    }
  });
  return tex;
}

// Soft round sprite for particles.
let moteTex = null;
export function moteTexture() {
  if (moteTex) return moteTex;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.5)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  moteTex = tex;
  return tex;
}

// Hull lettering decal: ship name and registry stencil in crisp ink-and-teal style.
export function shipNameTexture(name = 'SHEARWATER', registry = 'KSO-1') {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);

  // subtle accent bars
  ctx.fillStyle = '#49b2aa';
  ctx.fillRect(36, 46, 952, 10);
  ctx.fillRect(36, 200, 952, 10);

  // main vessel name
  ctx.fillStyle = '#241c2e';
  ctx.font = '700 104px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, 44, 126);

  // registry tag on the right
  ctx.fillStyle = '#4f5c73';
  ctx.fillRect(772, 82, 210, 86);
  ctx.fillStyle = '#e6edf7';
  ctx.font = '700 54px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(registry, 877, 127);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

// Compact registry stencil for dorsal / bow hull markings.
export function shipRegistryTexture(registry = 'KSO-1') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);

  ctx.strokeStyle = '#241c2e';
  ctx.lineWidth = 8;
  ctx.strokeRect(18, 22, c.width - 36, c.height - 44);
  ctx.fillStyle = '#49b2aa';
  ctx.fillRect(18, 22, 22, c.height - 44);

  ctx.fillStyle = '#241c2e';
  ctx.font = '700 96px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(registry, c.width / 2 + 12, c.height / 2 + 4);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

// Original Shearwater emblem: stylised seabird soaring over Serath's arc.
export function shipEmblemTexture() {
  const tex = canvasTexture(512, (ctx, s) => {
    const cx = s / 2, cy = s / 2;
    ctx.clearRect(0, 0, s, s);

    // circular crest background
    ctx.fillStyle = '#241c2e';
    ctx.beginPath();
    ctx.arc(cx, cy, 228, 0, Math.PI * 2);
    ctx.fill();

    // teal outer ring
    ctx.strokeStyle = '#49b2aa';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, 206, 0, Math.PI * 2);
    ctx.stroke();

    // clip inside inner disc for Serath's arc
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 194, 0, Math.PI * 2);
    ctx.clip();

    // Serath planetary arc rising from bottom
    ctx.fillStyle = '#9c7eb8';
    ctx.beginPath();
    ctx.arc(cx, cy + 225, 250, Math.PI * 1.05, Math.PI * 1.95);
    ctx.closePath();
    ctx.fill();

    // lilac atmospheric rim along Serath's limb
    ctx.strokeStyle = '#d9c4ef';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(cx, cy + 225, 250, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();

    // tiny orbital star glint
    ctx.fillStyle = '#9df3ff';
    ctx.beginPath();
    ctx.arc(cx + 92, cy - 96, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // stylised shearwater seabird silhouette with swept gull wings
    ctx.fillStyle = '#e6edf7';
    ctx.beginPath();
    ctx.moveTo(cx - 156, cy - 34);
    ctx.quadraticCurveTo(cx - 72, cy - 116, cx - 4, cy - 38);
    ctx.quadraticCurveTo(cx + 34, cy - 68, cx + 150, cy - 84);
    ctx.quadraticCurveTo(cx + 70, cy - 10, cx + 18, cy + 6);
    ctx.lineTo(cx + 42, cy + 32);
    ctx.lineTo(cx - 22, cy + 16);
    ctx.quadraticCurveTo(cx - 88, cy - 36, cx - 156, cy - 34);
    ctx.closePath();
    ctx.fill();

    // ink accent line along wing crest
    ctx.strokeStyle = '#49b2aa';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(cx - 118, cy - 42);
    ctx.quadraticCurveTo(cx - 56, cy - 86, cx - 2, cy - 26);
    ctx.quadraticCurveTo(cx + 48, cy - 52, cx + 112, cy - 62);
    ctx.stroke();

    // subtle registry caption at bottom of crest
    ctx.fillStyle = '#e6edf7';
    ctx.font = '700 32px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('KSO-1', cx, cy + 132);
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}
