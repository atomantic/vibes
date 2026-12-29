// Frost on the cryo pods. The surveyor's lid carries a live density map that a
// hand (or time) wipes clear. The sleepers' lids have a static coating.
import * as THREE from 'three';
import { noGlow } from './builder.js';
import { SurveyGlove } from './surveyGlove.js';
import { rng, clamp, damp } from './util.js';

const W = 320, H = 384, PX = 200; // pixels per metre of glass
const COLS = 10, ROWS = 12, CELL = 32;
const BRUSH = 0.17; // metres
const TAU = Math.PI * 2;

function sheet(scale = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  return { canvas, ctx };
}

// A dendrite grows along a spine. Its tapered, feathered ribs alternate
// instead of crossing the entire pane like a lattice.
function ferns(ctx, r, count, strength) {
  const needle = (x, y, a, length, width) => {
    const dx = Math.cos(a), dy = Math.sin(a);
    ctx.moveTo(x - width * dy, y + width * dx);
    ctx.lineTo(x + length * dx, y + length * dy);
    ctx.lineTo(x + width * dy, y - width * dx);
    ctx.closePath();
  };
  for (let i = 0; i < count; i++) {
    const side = i % 4, t = r.next();
    const x = [t * W, W, t * W, 0][side], y = [0, t * H, H, t * H][side];
    const a = (side + 1) * Math.PI / 2 + r.range(-0.68, 0.68);
    const len = r.range(22, side === 2 ? 195 : 118);
    const step = r.range(2.3, 4.6);
    ctx.fillStyle = i % 3 === 0 ? '#8ddfe5' : '#f6ffff';
    ctx.globalAlpha = strength * r.range(0.25, 0.95);
    ctx.beginPath();
    needle(x, y, a, len, len * 0.012);
    for (let d = 0; d < len; d += step) {
      const u = x + Math.cos(a) * d, v = y + Math.sin(a) * d;
      for (const side of [-1, 1]) {
        const angle = a + side * r.range(0.75, 1.03);
        const rib = (len - d) * r.range(0.16, 0.48);
        needle(u, v, angle, rib, 0.18 + rib * 0.017);
        for (let j = 3; j < rib; j += 2.5) {
          needle(u + Math.cos(angle) * j, v + Math.sin(angle) * j, angle + side * 0.87, (rib - j) * 0.28, 0.23);
        }
      }
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// The detailed colour layer is immutable. Only the much smaller density map
// changes during a wipe. Keep the clearest patch over PIP's searchlight.
function crystalFilm() {
  const { canvas, ctx } = sheet(3), r = rng(337);
  const g = ctx.createRadialGradient(128, 112, 10, 128, 112, 204);
  g.addColorStop(0, '#777fa0');
  g.addColorStop(0.42, '#67a6ba');
  g.addColorStop(0.72, '#badcde');
  g.addColorStop(1, '#8599ba');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const cloud = soft(80, [[0, 1], [1, 0]]);
  for (let i = 0; i < 130; i++) {
    ctx.globalAlpha = r.range(0.04, 0.15);
    ctx.drawImage(cloud, r.range(-40, W), r.range(-40, H), r.range(18, 105), r.range(16, 70));
  }
  ferns(ctx, rng(41), 64, 0.92);
  gleam(ctx, 'rgba(240,255,255,0.08)');
  // Beads of condensate. Each catches a white overhead strip and refracts
  // a narrow dark crescent at its foot.
  for (let i = 0; i < 2700; i++) {
    const x = r.range(0, W), y = r.range(0, H), size = 0.12 + Math.pow(r.next(), 9) * 0.95;
    ctx.fillStyle = '#defbff';
    ctx.globalAlpha = r.range(0.2, 0.76);
    ctx.beginPath();
    ctx.arc(x, y, size * 0.54, 0, TAU);
    ctx.fill();
    if (size < 0.6) continue;
    ctx.strokeStyle = '#20355e';
    ctx.lineWidth = 0.35;
    ctx.beginPath();
    ctx.arc(x, y + size, size, 0.2, 2.7);
    ctx.stroke();
  }
  return canvas;
}

function soft(size, stops) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d'), g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [at, a] of stops) g.addColorStop(at, `rgba(0,0,0,${a})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return c;
}

// The gleam that says "glass": two slanted streaks.
function gleam(ctx, style) {
  ctx.fillStyle = style;
  for (const [x, w] of [[70, 26], [112, 9]]) {
    ctx.beginPath();
    ctx.moveTo(x + 60, 0);
    ctx.lineTo(x + 60 + w, 0);
    ctx.lineTo(x - 60 + w, H);
    ctx.lineTo(x - 60, H);
    ctx.fill();
  }
}

// Old ice: thin over the sleeper's face, thick everywhere else.
export function sleeperFrost(sun = false) {
  const { canvas, ctx } = sheet(), r = rng(211);
  const g = ctx.createRadialGradient(W / 2, 128, 20, W / 2, 150, 250);
  g.addColorStop(0, 'rgba(226,243,252,0.1)');
  g.addColorStop(0.3, 'rgba(226,243,252,0.2)');
  g.addColorStop(0.62, 'rgba(226,243,252,0.62)');
  g.addColorStop(1, 'rgba(236,248,255,0.92)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ferns(ctx, r, 32, 0.65);
  gleam(ctx, 'rgba(255,255,255,0.22)');
  // Tenzin drew PIP a little sun before she went under (story.js).
  if (sun) {
    ctx.lineCap = 'round';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(231, 163, 14, -0.2, TAU + 0.4);
    for (let i = 0; i < 9; i++) {
      const a = i * TAU / 9 + r.range(-0.08, 0.08), len = r.range(26, 34);
      ctx.moveTo(231 + Math.cos(a) * 20, 163 + Math.sin(a) * 20);
      ctx.lineTo(231 + Math.cos(a) * len, 163 + Math.sin(a) * len);
    }
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.translate(0, 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Frost {
  constructor({ mats, lid, doorway }) {
    this.lid = lid;
    this.doorway = doorway;
    this.rng = rng(5);
    // what the ice looks like, and how much of it there is
    const full = sheet();
    const g = full.ctx.createRadialGradient(W / 2, H * 0.36, 30, W / 2, H * 0.42, 260);
    g.addColorStop(0, '#c4c4c4');
    g.addColorStop(0.5, '#dedede');
    g.addColorStop(1, '#ffffff');
    full.ctx.fillStyle = g;
    full.ctx.fillRect(0, 0, W, H);
    this.full = full.canvas;

    const live = sheet();
    this.ctx = live.ctx;
    this.density = new THREE.CanvasTexture(live.canvas);
    this.density.generateMipmaps = false;
    this.density.minFilter = THREE.LinearFilter;
    const map = new THREE.CanvasTexture(crystalFilm());
    map.colorSpace = THREE.SRGBColorSpace;
    this.material = noGlow(new THREE.MeshBasicMaterial({ map, alphaMap: this.density, color: 0xc6d5ef, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.brush = soft(64, [[0, 0.98], [0.54, 0.92], [0.74, 0.61], [0.88, 0.05], [1, 0]]);
    this.pad = soft(24, [[0, 0.92], [0.56, 0.7], [1, 0]]);
    this.thaw = soft(64, [[0, 0.5], [0.4, 0.3], [1, 0]]);
    this.left = new Float32Array(COLS * ROWS);
    this.glove = new SurveyGlove(mats);
    this.contact = new THREE.Vector3();
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.gone();
  }

  reset() {
    this.ctx.globalAlpha = 1;
    this.ctx.drawImage(this.full, 0, 0);
    this.left.fill(1);
    this.rate = 0; // blots of thaw per second
    this.owed = 0;
    this.drips = [];
    this.last = null;
    this.theta = this.height = this.turn = 0;
    this.glove.reset();
    this.idle = 9; // seconds since the last touch
    this.reach = 0; // 0: hand down, 1: hand on the glass
    this.icy = true;
    this.density.needsUpdate = true;
  }

  // Clear glass: a trace of gleam is all that stays.
  gone() {
    this.reset();
    this.ctx.fillStyle = '#0c0c0c';
    this.ctx.fillRect(0, 0, W, H);
    gleam(this.ctx, '#2c2c2c');
    this.left.fill(0);
    this.icy = false;
  }

  // Prioritize a sight line to PIP. Scrubbing the rim counts too, but it
  // cannot open the pod with the whole window in front of Five still iced.
  get cleared() {
    let center = 0, rim = 0;
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      const clear = 1 - this.left[y * COLS + x];
      if (y >= 2 && y < 9 && x >= 2 && x < 8) center += clear;
      else rim += clear;
    }
    const sight = center / 42;
    return sight + (1 - sight) * 0.24 * rim / (COLS * ROWS - 42);
  }

  _dab(image, x, y, r, strength) {
    this.ctx.drawImage(image, x - r, y - r, r * 2, r * 2);
    const x0 = Math.max(0, Math.floor((x - r) / CELL)), x1 = Math.min(COLS - 1, Math.floor((x + r) / CELL));
    const y0 = Math.max(0, Math.floor((y - r) / CELL)), y1 = Math.min(ROWS - 1, Math.floor((y + r) / CELL));
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const d = Math.hypot((cx + 0.5) * CELL - x, (cy + 0.5) * CELL - y) / r;
      if (d < 1) this.left[cy * COLS + cx] *= 1 - strength * (1 - d * d);
    }
  }

  // Wipes where a world-space ray meets the glass. Returns metres wiped, or
  // null when the ray misses.
  wipe(ray) {
    if (!this.icy) return null;
    const node = this.glove.parent;
    node.updateWorldMatrix(true, false);
    _ray.copy(ray).applyMatrix4(_m.copy(node.matrixWorld).invert());
    const { origin: o, direction: d } = _ray, a = d.x * d.x + d.z * d.z;
    if (a < 1e-6) return null;
    const half = (o.x * d.x + o.z * d.z) / a, c = (o.x * o.x + o.z * o.z - this.lid.r ** 2) / a;
    if (half * half < c) return null;
    const at = -half + Math.sqrt(half * half - c), x = o.x + d.x * at, y = o.y + d.y * at, z = o.z + d.z * at;
    const theta = Math.atan2(x, z), v = (y - this.lid.y0) / this.lid.h;
    if (at < 0 || Math.abs(theta) > this.doorway || v < 0 || v > 1) return null;
    const px = (theta / this.doorway + 1) / 2 * W, py = (1 - v) * H, r = BRUSH * PX;
    const from = this.idle < 0.2 && this.last ? this.last : { px, py };
    const run = Math.hypot(px - from.px, py - from.py), n = Math.max(1, Math.ceil(run / (r * 0.35)));
    if (run > 0.5 || this.idle >= 0.2) {
      for (let i = 1; i <= n; i++) {
        const u = from.px + (px - from.px) * i / n, v = from.py + (py - from.py) * i / n;
        this._dab(this.brush, u, v, r, 0.8);
      }
      // Four distinct finger tracks also clear the thicker ice beyond the
      // heel of the hand. Draw between events so fast swipes stay continuous.
      this.ctx.lineCap = 'round';
      this.ctx.strokeStyle = 'rgba(0,0,0,0.68)';
      this.ctx.lineWidth = 5;
      this.ctx.beginPath();
      for (const [du, dv] of [[-14, 25], [-4, 33], [6, 37], [17, 32]]) {
        this.ctx.moveTo(from.px + du + (from.theta ?? theta) * 9, from.py - dv);
        this.ctx.lineTo(px + du + theta * 9, py - dv);
      }
      this.ctx.stroke();
      if (this.rng.chance(run / 160) && this.drips.length < 7) this.drips.push({ x: px + this.rng.range(-16, 16), y: py + r * 0.6, v: this.rng.range(30, 90), life: this.rng.range(0.7, 2.2) });
      this.density.needsUpdate = true;
    }
    this.last = { px, py, theta };
    this.idle = 0;
    this.contact.set(x, y, z).applyMatrix4(node.matrixWorld);
    this.turn = run > 0.5 ? (px - from.px) / run : 0;
    this.theta = theta;
    this.height = y;
    return run / PX;
  }

  update(dt) {
    if (!this.icy) { this.glove.visible = false; return; }
    this.idle += dt;
    const up = this.idle < 0.34;
    this.reach = clamp(this.reach + (up ? dt / 0.12 : -dt / 0.32), 0, 1);
    if (this.idle > 0.06) this.turn = damp(this.turn, 0, 14, dt);
    this.glove.pose(dt, this.theta, this.height, this.lid.r, this.reach, this.turn, this.reduced);
    this.owed += this.rate * dt;
    while (this.owed >= 1) {
      this.owed--;
      const r = this.rng, a = r.range(0, TAU), d = Math.sqrt(r.next()) * 150;
      this._dab(this.thaw, W / 2 + Math.cos(a) * d, H * 0.42 + Math.sin(a) * d * 1.1, r.range(34, 80), 0.22);
      this.density.needsUpdate = true;
    }
    for (const p of this.drips) {
      const steps = Math.ceil(p.v * dt / 2);
      for (let i = 0; i < steps; i++) this._dab(this.pad, p.x, p.y += p.v * dt / steps, 1.6, 0);
      p.life -= dt;
      this.density.needsUpdate = true;
    }
    this.drips = this.drips.filter((p) => p.life > 0 && p.y < H);
  }
}
const _m = new THREE.Matrix4(), _ray = new THREE.Ray();
