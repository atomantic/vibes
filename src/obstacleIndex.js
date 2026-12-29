// Realm-partitioned 2D uniform XZ spatial hash grid for static world-space
// obstacles, paired with a separate dynamic list for moving/framed/unbounded
// colliders (wildlife, shuttle, rover). Zero per-query allocations.

export const ABOARD_AT = 2000;
export const CELL_SIZE = 16;

const INV_CELL = 1 / CELL_SIZE;
// Slightly larger than cover.js RADIUS (0.045) so 2D DDA traversal never misses
// a grazing hit on a static obstacle sitting right on a cell boundary.
const RAY_PAD = 0.05;
const MAX_CELL_COORD = 32767;
const MAX_STATIC_CELLS = 1024;

function cellKey(cx, cz) {
  return ((cx & 0xffff) << 16) | (cz & 0xffff);
}

export class ObstacleIndex {
  constructor(obstacles) {
    this.source = obstacles;
    this.length = obstacles.length;
    this.surface = new Map();
    this.orbital = new Map();
    this.dynamic = [];
    this.wildlife = [];
    this._activeWildlife = [];
    this._wildlifePassDepth = 0;
    // Re-entrancy-safe stack of stamp buffers (e.g. canStandAt -> floorAt ->
    // _supportAt or _shove -> canStandAt -> floorAt -> _supportAt).
    this._stamps = [new Uint32Array(this.length)];
    this._stampCounts = [0];
    this._depth = 0;

    for (let slot = 0; slot < obstacles.length; slot++) {
      const o = obstacles[slot];
      if (!o) continue;
      if (o.wildlife) {
        this.wildlife.push(slot);
        continue;
      }
      if (o.frame || o.all) {
        this.dynamic.push(slot);
        continue;
      }
      let x0, x1, z0, z1;
      if (o.rIn !== undefined) {
        const r = o.rOut;
        x0 = o.x - r; x1 = o.x + r;
        z0 = o.z - r; z1 = o.z + r;
      } else if (o.r !== undefined) {
        const r = o.r;
        x0 = o.x - r; x1 = o.x + r;
        z0 = o.z - r; z1 = o.z + r;
      } else if (o.x0 !== undefined && o.x1 !== undefined && o.z0 !== undefined && o.z1 !== undefined) {
        if (o.x0 <= o.x1) { x0 = o.x0; x1 = o.x1; } else { x0 = o.x1; x1 = o.x0; }
        if (o.z0 <= o.z1) { z0 = o.z0; z1 = o.z1; } else { z0 = o.z1; z1 = o.z0; }
      } else {
        this.dynamic.push(slot);
        continue;
      }
      if (!Number.isFinite(x0) || !Number.isFinite(x1) || !Number.isFinite(z0) || !Number.isFinite(z1)) {
        this.dynamic.push(slot);
        continue;
      }
      const cx0 = Math.floor((x0 - RAY_PAD) * INV_CELL);
      const cx1 = Math.floor((x1 + RAY_PAD) * INV_CELL);
      const cz0 = Math.floor((z0 - RAY_PAD) * INV_CELL);
      const cz1 = Math.floor((z1 + RAY_PAD) * INV_CELL);
      if (cx0 < -MAX_CELL_COORD || cx1 > MAX_CELL_COORD || cz0 < -MAX_CELL_COORD || cz1 > MAX_CELL_COORD
        || (cx1 - cx0 + 1) * (cz1 - cz0 + 1) > MAX_STATIC_CELLS) {
        this.dynamic.push(slot);
        continue;
      }
      const oy0 = o.y0 !== undefined ? o.y0 : -Infinity;
      const oy1 = o.y1 !== undefined ? o.y1 : Infinity;
      if (oy0 < ABOARD_AT) this._insertCells(this.surface, slot, cx0, cx1, cz0, cz1);
      if (oy1 >= ABOARD_AT) this._insertCells(this.orbital, slot, cx0, cx1, cz0, cz1);
    }
  }

  _insertCells(grid, slot, cx0, cx1, cz0, cz1) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const xPart = (cx & 0xffff) << 16;
      for (let cz = cz0; cz <= cz1; cz++) {
        const key = xPart | (cz & 0xffff);
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        bucket.push(slot);
      }
    }
  }

  // Collect active wildlife slots once per walk tick so repeated spatial
  // queries avoid scanning dormant hulls. Safe to nest; always pair with
  // endWildlifePass() in a finally block.
  beginWildlifePass() {
    if (this._wildlifePassDepth++ === 0) {
      const source = this.source;
      const wild = this.wildlife;
      const active = this._activeWildlife;
      active.length = 0;
      for (let i = 0; i < wild.length; i++) {
        const slot = wild[i];
        if (source[slot].active !== false) active.push(slot);
      }
    }
  }

  endWildlifePass() {
    if (this._wildlifePassDepth > 0 && --this._wildlifePassDepth === 0) {
      this._activeWildlife.length = 0;
    }
  }

  // Point-radius query over static cells overlapped by [x-margin, x+margin] x
  // [z-margin, z+margin] in the active altitude realm(s), followed by dynamic
  // and (unless `skipWildlife`) active wildlife obstacles. Returning `true`
  // from `fn(o, slot)` stops iteration early.
  forEachNear(x, z, margin, yMin, yMax, fn, skipWildlife = false) {
    const source = this.source;
    const cx0 = Math.floor((x - margin) * INV_CELL);
    const cx1 = Math.floor((x + margin) * INV_CELL);
    const cz0 = Math.floor((z - margin) * INV_CELL);
    const cz1 = Math.floor((z + margin) * INV_CELL);
    const hasSurface = yMin < ABOARD_AT && this.surface.size > 0;
    const hasOrbital = yMax >= ABOARD_AT && this.orbital.size > 0;

    if (hasSurface || hasOrbital) {
      // Single-cell, single-realm fast path: each slot appears at most once per
      // bucket, so no stamp buffer deduplication is needed.
      if (cx0 === cx1 && cz0 === cz1 && !(hasSurface && hasOrbital)) {
        const grid = hasSurface ? this.surface : this.orbital;
        const bucket = grid.get(cellKey(cx0, cz0));
        if (bucket) {
          for (let i = 0; i < bucket.length; i++) {
            const slot = bucket[i];
            if (fn(source[slot], slot) === true) return true;
          }
        }
      } else {
        const depth = this._depth++;
        let stamps = this._stamps[depth];
        if (!stamps) {
          stamps = new Uint32Array(this.length);
          this._stamps[depth] = stamps;
          this._stampCounts[depth] = 0;
        }
        let stamp = ++this._stampCounts[depth];
        if (stamp === 0) {
          stamps.fill(0);
          stamp = this._stampCounts[depth] = 1;
        }
        try {
          if (hasSurface) {
            const grid = this.surface;
            for (let cx = cx0; cx <= cx1; cx++) {
              const xPart = (cx & 0xffff) << 16;
              for (let cz = cz0; cz <= cz1; cz++) {
                const bucket = grid.get(xPart | (cz & 0xffff));
                if (!bucket) continue;
                for (let i = 0; i < bucket.length; i++) {
                  const slot = bucket[i];
                  if (stamps[slot] === stamp) continue;
                  stamps[slot] = stamp;
                  if (fn(source[slot], slot) === true) return true;
                }
              }
            }
          }
          if (hasOrbital) {
            const grid = this.orbital;
            for (let cx = cx0; cx <= cx1; cx++) {
              const xPart = (cx & 0xffff) << 16;
              for (let cz = cz0; cz <= cz1; cz++) {
                const bucket = grid.get(xPart | (cz & 0xffff));
                if (!bucket) continue;
                for (let i = 0; i < bucket.length; i++) {
                  const slot = bucket[i];
                  if (stamps[slot] === stamp) continue;
                  stamps[slot] = stamp;
                  if (fn(source[slot], slot) === true) return true;
                }
              }
            }
          }
        } finally {
          this._depth--;
        }
      }
    }

    const dyn = this.dynamic;
    for (let i = 0; i < dyn.length; i++) {
      const slot = dyn[i];
      if (fn(source[slot], slot) === true) return true;
    }
    if (!skipWildlife) {
      const wild = this._wildlifePassDepth > 0 ? this._activeWildlife : this.wildlife;
      for (let i = 0; i < wild.length; i++) {
        const slot = wild[i];
        const o = source[slot];
        if (o.active === false) continue;
        if (!o.frame && o.y0 !== undefined && o.y1 !== undefined) {
          if (o.y1 < yMin || o.y0 > yMax) continue;
        }
        if (o.r !== undefined && !o.frame && !o.all) {
          const reach = o.r + margin;
          if (reach < 0) continue;
          const dx = x - o.x;
          const dz = z - o.z;
          if (dx * dx + dz * dz > reach * reach) continue;
        }
        if (fn(o, slot) === true) return true;
      }
    }
    return false;
  }

  // 2D XZ DDA grid traversal for ray queries (e.g. traceCover).
  // `visit(o, slot, bestT)` tests candidate `o` up to `bestT` and returns the
  // updated best distance (<= bestT) so DDA can terminate early once cells lie
  // beyond `bestT`.
  queryRay(origin, dir, length, visit) {
    if (length < 0) return length;
    let bestT = length;
    const source = this.source;
    const ox = origin.x, oy = origin.y, oz = origin.z;
    const dx = dir.x, dy = dir.y, dz = dir.z;
    const endY = oy + dy * length;
    const yMin = (oy < endY ? oy : endY) - RAY_PAD;
    const yMax = (oy > endY ? oy : endY) + RAY_PAD;
    const hasSurface = yMin < ABOARD_AT && this.surface.size > 0;
    const hasOrbital = yMax >= ABOARD_AT && this.orbital.size > 0;

    // Test dynamic and active wildlife obstacles first so a close dynamic hit
    // tightens `bestT` before DDA walks static cells.
    const dyn = this.dynamic;
    for (let i = 0; i < dyn.length; i++) {
      const slot = dyn[i];
      const next = visit(source[slot], slot, bestT);
      if (next < bestT) bestT = next;
    }
    const wild = this._wildlifePassDepth > 0 ? this._activeWildlife : this.wildlife;
    for (let i = 0; i < wild.length; i++) {
      const slot = wild[i];
      const o = source[slot];
      if (o.active === false) continue;
      const next = visit(o, slot, bestT);
      if (next < bestT) bestT = next;
    }

    if (!hasSurface && !hasOrbital) return bestT;

    const depth = this._depth++;
    let stamps = this._stamps[depth];
    if (!stamps) {
      stamps = new Uint32Array(this.length);
      this._stamps[depth] = stamps;
      this._stampCounts[depth] = 0;
    }
    let stamp = ++this._stampCounts[depth];
    if (stamp === 0) {
      stamps.fill(0);
      stamp = this._stampCounts[depth] = 1;
    }

    try {
      let cx = Math.floor(ox * INV_CELL);
      let cz = Math.floor(oz * INV_CELL);
      const stepX = dx > 0 ? 1 : -1;
      const stepZ = dz > 0 ? 1 : -1;
      const tDeltaX = dx !== 0 ? Math.abs(CELL_SIZE / dx) : Infinity;
      const tDeltaZ = dz !== 0 ? Math.abs(CELL_SIZE / dz) : Infinity;
      let tMaxX = dx > 0 ? ((cx + 1) * CELL_SIZE - ox) / dx : dx < 0 ? (cx * CELL_SIZE - ox) / dx : Infinity;
      let tMaxZ = dz > 0 ? ((cz + 1) * CELL_SIZE - oz) / dz : dz < 0 ? (cz * CELL_SIZE - oz) / dz : Infinity;

      while (true) {
        const key = cellKey(cx, cz);
        if (hasSurface) {
          const bucket = this.surface.get(key);
          if (bucket) {
            for (let i = 0; i < bucket.length; i++) {
              const slot = bucket[i];
              if (stamps[slot] === stamp) continue;
              stamps[slot] = stamp;
              const next = visit(source[slot], slot, bestT);
              if (next < bestT) bestT = next;
            }
          }
        }
        if (hasOrbital) {
          const bucket = this.orbital.get(key);
          if (bucket) {
            for (let i = 0; i < bucket.length; i++) {
              const slot = bucket[i];
              if (stamps[slot] === stamp) continue;
              stamps[slot] = stamp;
              const next = visit(source[slot], slot, bestT);
              if (next < bestT) bestT = next;
            }
          }
        }
        const nextT = tMaxX < tMaxZ ? tMaxX : tMaxZ;
        if (nextT > bestT + 1e-9 || !Number.isFinite(nextT)) break;
        if (tMaxX < tMaxZ) {
          cx += stepX;
          tMaxX += tDeltaX;
        } else {
          cz += stepZ;
          tMaxZ += tDeltaZ;
        }
      }
    } finally {
      this._depth--;
    }
    return bestT;
  }
}
