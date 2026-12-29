// Everything the mining beam can break: crystal clusters, boulders and the
// Sungold lodes. A deposit shrinks as it is mined by moving its own vertices
// inside the merged surface geometry (Builder `track`), so mining costs no
// extra draw calls. Worked-out deposits grow back once you have left them.
import * as THREE from 'three';
import { Builder } from './builder.js';
import { clamp, rng } from './util.js';
import { VAULTS } from './gearSites.js';

const REGROW_AFTER = 240; // seconds
const REGROW_AWAY = 60; // metres
const GONE = -Infinity; // a blocker radius nothing can touch

function lodeGeometry(b, mat, rock, r, x, y, z, size, track) {
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + r.range(-0.3, 0.3), out = k ? r.range(0.5, 1) * size : 0;
    const h = (k ? r.range(1.2, 2.2) : 3) * size;
    const g = new THREE.ConeGeometry(r.range(0.32, 0.5) * size, h, 5);
    g.translate(0, h * 0.42, 0);
    g.rotateZ(k ? r.range(0.25, 0.5) : 0.08);
    g.rotateY(-a);
    g.translate(x - Math.cos(a) * out * 0.6, y, z - Math.sin(a) * out * 0.6);
    b.add(g, mat, { angle: 10, track });
  }
  b.cyl(1.2 * size, 1.7 * size, 0.6, 7, rock, x, y + 0.1, z, { angle: 50 });
}

export class Deposits {
  constructor(scene, { mats, outside, ground }) {
    this.list = [];
    this.obstacles = [];
    const near = (x, z) => outside.blockers.find((b) => b.x === x && b.z === z) ?? null;
    for (const c of outside.crystals) this._add({ id: `crystal-${c.index}`, item: c.isCyan ? 'beryl' : 'quartz', x: c.x, y: c.y, z: c.z, lift: 1.1, r: 1.9, full: 40, parts: c.track, keepsBase: true });
    outside.boulders.forEach((b, i) => this._add({ id: `boulder-${i}`, item: 'ferrite', x: b.x, y: b.y, z: b.z, lift: b.r * 0.4, r: b.r, full: Math.round(20 + b.r * 10), parts: b.track, blocker: near(b.x, b.z) }));

    const r = rng(6180);
    const build = new Builder({ asyncInk: true });
    const lode = (id, x, y, z, size, full, vault = null) => {
      const track = [], blocker = { x, z, r: 1.5 * size, y0: y - 2, y1: y + 3 * size };
      lodeGeometry(build, mats.sungold, mats.rock, r, x, y, z, size, track);
      this.obstacles.push(blocker);
      this._add({ id, item: 'sungold', x, y, z, lift: 1.1 * size, r: 1.5 * size, full, parts: track, keepsBase: true, vault });
    };
    for (const v of VAULTS) lode(v.id, v.x, ground(v.x, v.z), v.z, v.boss ? 1.9 : 1.5, v.boss ? 100 : 60, v.id);
    // One lode off-centre on every flat summit worth the climb.
    for (const m of outside.blockers) {
      if (!m.mesa || Math.hypot(m.x, m.z) > 330) continue;
      const z = m.z + m.r * 0.3, y = outside.mesaTop(m.x, z);
      if (y === undefined || y - ground(m.x, z) < 7) continue;
      if ([[2, 0], [-2, 0], [0, 2], [0, -2]].some(([dx, dz]) => Math.abs((outside.mesaTop(m.x + dx, z + dz) ?? 0) - y) > 0.6)) continue;
      lode(`summit-${Math.round(m.x)}`, m.x, y, z, 1, 30);
    }
    this.group = build.finish(scene);
  }

  _add(d) {
    // Rest positions, relative to the root the deposit shrinks towards.
    const parts = d.parts.map(({ attr, start, count }) => {
      const rest = attr.array.slice(start * 3, (start + count) * 3);
      for (let i = 0; i < rest.length; i += 3) { rest[i] -= d.x; rest[i + 1] -= d.y; rest[i + 2] -= d.z; }
      return { attr, start, rest };
    });
    this.list.push({ vault: null, blocker: null, ...d, parts, left: d.full, size: 1, idle: 0, blockR: d.blocker?.r ?? 0 });
  }

  // The nearest deposit a ray meets within `range`, or null. Writes `at`.
  hit(origin, dir, range, at) {
    let best = null, bestT = range;
    for (const d of this.list) {
      if (d.left <= 0) continue;
      const cx = d.x - origin.x, cy = d.y + d.lift * d.size - origin.y, cz = d.z - origin.z;
      const along = cx * dir.x + cy * dir.y + cz * dir.z, r = d.r * (0.4 + 0.6 * d.size);
      if (along < 0 || along - r > bestT) continue;
      const off2 = cx * cx + cy * cy + cz * cz - along * along;
      if (off2 > r * r) continue;
      const t = Math.max(0.2, along - Math.sqrt(r * r - off2) * 0.7);
      if (t < bestT) { bestT = t; best = d; }
    }
    if (best) at.copy(dir).multiplyScalar(bestT).add(origin);
    return best;
  }

  // Breaks off up to `n` units and returns how many came loose.
  take(d, n) {
    const got = Math.min(n, d.left);
    d.left -= got;
    d.idle = 0;
    this._shape(d, d.left > 0 ? 0.35 + 0.65 * (d.left / d.full) : 0);
    return got;
  }

  _shape(d, size) {
    d.size = size;
    if (d.blocker) d.blocker.r = size > 0 ? d.blockR * size : GONE;
    for (const { attr, start, rest } of d.parts) {
      const a = attr.array;
      for (let i = 0, k = start * 3; i < rest.length; i += 3, k += 3) {
        a[k] = d.x + rest[i] * size; a[k + 1] = d.y + rest[i + 1] * size; a[k + 2] = d.z + rest[i + 2] * size;
      }
      attr.addUpdateRange(start * 3, rest.length);
      attr.needsUpdate = true;
    }
  }

  update(dt, player) {
    for (const d of this.list) {
      if (d.left === d.full) continue;
      d.idle += dt;
      if (d.idle > REGROW_AFTER && Math.hypot(d.x - player.x, d.z - player.z) > REGROW_AWAY) this._restore(d);
    }
  }

  _restore(d) { d.left = d.full; d.idle = 0; this._shape(d, 1); }
  reset() { for (const d of this.list) if (d.left !== d.full) this._restore(d); }
  get pristine() { return this.list.every((d) => d.left === d.full && d.size === 1); }
  share(d) { return clamp(d.left / d.full, 0, 1); }
}
