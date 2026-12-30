// Collision against a posed animal. Keep one cheap world bound per moving
// part. Only pose the surface triangles if a walker or ship gets that close.
import * as THREE from 'three';

const SKIN = 0.06; // gives thin sails thickness
export const MIN_GRID_TRIANGLES = 16;

let triangleVisits = 0;
export function resetTriangleVisits() { triangleVisits = 0; }
export function getTriangleVisits() { return triangleVisits; }

function gridDim(triCount) {
  if (triCount <= 64) return 4;
  if (triCount <= 256) return 6;
  return 8;
}

// Compact bounded 2D XZ uniform grid over flat triangle vertex arrays.
// Reuses preallocated typed scratch buffers for dynamic pose rebuilds and
// releases build scratch after one-time static baking.
export class TriGrid {
  constructor(triCount, vertCount) {
    this.triCount = triCount;
    this.dim = gridDim(triCount);
    this.cellCount = this.dim * this.dim;
    this.offsets = new Uint32Array(this.cellCount + 1);
    this.counts = new Uint32Array(this.cellCount);
    this.cellBounds = new Uint8Array(triCount * 4);
    this.vertCellX = new Uint8Array(vertCount);
    this.vertCellZ = new Uint8Array(vertCount);
    this.entries = null;
    this.stamps = new Uint32Array(triCount);
    this.stamp = 0;
    this.minX = 0;
    this.maxX = 0;
    this.minZ = 0;
    this.maxZ = 0;
    this.invX = 0;
    this.invZ = 0;
  }

  build(vertices, indices) {
    const triCount = this.triCount;
    const dim = this.dim;
    const maxCell = dim - 1;
    const counts = this.counts;
    const offsets = this.offsets;
    const cellBounds = this.cellBounds;
    const vertCellX = this.vertCellX;
    const vertCellZ = this.vertCellZ;

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < vertices.length; i++) {
      const p = vertices[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    this.minX = minX;
    this.maxX = maxX;
    this.minZ = minZ;
    this.maxZ = maxZ;
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;
    const invX = spanX > 1e-6 ? dim / spanX : 0;
    const invZ = spanZ > 1e-6 ? dim / spanZ : 0;
    this.invX = invX;
    this.invZ = invZ;

    for (let i = 0; i < vertices.length; i++) {
      const p = vertices[i];
      let cx = invX ? ((p.x - minX) * invX) | 0 : 0;
      let cz = invZ ? ((p.z - minZ) * invZ) | 0 : 0;
      vertCellX[i] = cx > maxCell ? maxCell : cx;
      vertCellZ[i] = cz > maxCell ? maxCell : cz;
    }

    counts.fill(0);
    let totalRefs = 0;
    for (let t = 0; t < triCount; t++) {
      const base = t * 3;
      const ia = indices[base], ib = indices[base + 1], ic = indices[base + 2];
      const ax = vertCellX[ia], bx = vertCellX[ib], cx = vertCellX[ic];
      const az = vertCellZ[ia], bz = vertCellZ[ib], cz = vertCellZ[ic];
      let cx0 = ax < bx ? ax : bx;
      if (cx < cx0) cx0 = cx;
      let cx1 = ax > bx ? ax : bx;
      if (cx > cx1) cx1 = cx;
      let cz0 = az < bz ? az : bz;
      if (cz < cz0) cz0 = cz;
      let cz1 = az > bz ? az : bz;
      if (cz > cz1) cz1 = cz;

      const bi = t << 2;
      cellBounds[bi] = cx0;
      cellBounds[bi + 1] = cx1;
      cellBounds[bi + 2] = cz0;
      cellBounds[bi + 3] = cz1;

      if (cx0 === cx1 && cz0 === cz1) {
        counts[cz0 * dim + cx0]++;
        totalRefs++;
      } else {
        for (let z = cz0; z <= cz1; z++) {
          const row = z * dim;
          for (let x = cx0; x <= cx1; x++) counts[row + x]++;
        }
        totalRefs += (cx1 - cx0 + 1) * (cz1 - cz0 + 1);
      }
    }

    let sum = 0;
    for (let c = 0; c < this.cellCount; c++) {
      offsets[c] = sum;
      const n = counts[c];
      counts[c] = sum;
      sum += n;
    }
    offsets[this.cellCount] = sum;

    let entries = this.entries;
    if (!entries || entries.length < totalRefs) {
      entries = triCount > 65535 ? new Uint32Array(totalRefs) : new Uint16Array(totalRefs);
      this.entries = entries;
    }

    for (let t = 0; t < triCount; t++) {
      const bi = t << 2;
      const cx0 = cellBounds[bi];
      const cx1 = cellBounds[bi + 1];
      const cz0 = cellBounds[bi + 2];
      const cz1 = cellBounds[bi + 3];
      if (cx0 === cx1 && cz0 === cz1) {
        entries[counts[cz0 * dim + cx0]++] = t;
      } else {
        for (let z = cz0; z <= cz1; z++) {
          const row = z * dim;
          for (let x = cx0; x <= cx1; x++) entries[counts[row + x]++] = t;
        }
      }
    }
  }

  releaseScratch() {
    this.counts = null;
    this.cellBounds = null;
    this.vertCellX = null;
    this.vertCellZ = null;
  }

  query(hit, points, px, pz, r) {
    if (r < 0) {
      for (let i = 0; i < points.length; i += 3) {
        triangle(hit, points[i], points[i + 1], points[i + 2], px, pz, r);
      }
      return;
    }
    if (px + r < this.minX || px - r > this.maxX || pz + r < this.minZ || pz - r > this.maxZ) return;

    const dim = this.dim;
    const maxCell = dim - 1;
    const invX = this.invX;
    const invZ = this.invZ;
    let qx0 = invX ? Math.floor((px - r - this.minX) * invX) : 0;
    let qx1 = invX ? Math.floor((px + r - this.minX) * invX) : 0;
    let qz0 = invZ ? Math.floor((pz - r - this.minZ) * invZ) : 0;
    let qz1 = invZ ? Math.floor((pz + r - this.minZ) * invZ) : 0;
    if (qx0 < 0) qx0 = 0; else if (qx0 > maxCell) qx0 = maxCell;
    if (qx1 < 0) qx1 = 0; else if (qx1 > maxCell) qx1 = maxCell;
    if (qz0 < 0) qz0 = 0; else if (qz0 > maxCell) qz0 = maxCell;
    if (qz1 < 0) qz1 = 0; else if (qz1 > maxCell) qz1 = maxCell;

    const offsets = this.offsets;
    const entries = this.entries;

    if (qx0 === qx1 && qz0 === qz1) {
      const cell = qz0 * dim + qx0;
      const start = offsets[cell], end = offsets[cell + 1];
      for (let i = start; i < end; i++) {
        const base = entries[i] * 3;
        triangle(hit, points[base], points[base + 1], points[base + 2], px, pz, r);
      }
      return;
    }

    const stamps = this.stamps;
    let stamp = (this.stamp + 1) >>> 0;
    if (stamp === 0) {
      stamps.fill(0);
      stamp = 1;
    }
    this.stamp = stamp;

    for (let cz = qz0; cz <= qz1; cz++) {
      const row = cz * dim;
      for (let cx = qx0; cx <= qx1; cx++) {
        const cell = row + cx;
        const start = offsets[cell], end = offsets[cell + 1];
        for (let i = start; i < end; i++) {
          const t = entries[i];
          if (stamps[t] === stamp) continue;
          stamps[t] = stamp;
          const base = t * 3;
          triangle(hit, points[base], points[base + 1], points[base + 2], px, pz, r);
        }
      }
    }
  }
}

// Extremes on the part of edge AB inside the player's vertical cylinder.
function edge(span, a, b, x, z, r2) {
  const dx = b.x - a.x, dz = b.z - a.z, ax = x - a.x, az = z - a.z;
  const d2 = dx * dx + dz * dz;
  const t = d2 ? (ax * dx + az * dz) / d2 : 0;
  const reach = r2 - (ax - t * dx) ** 2 - (az - t * dz) ** 2;
  if (reach < 0) return;
  const half = d2 ? Math.sqrt(reach / d2) : 1;
  const start = Math.max(0, t - half), end = Math.min(1, t + half);
  if (start > end) return;
  const lo = a.y + start * (b.y - a.y), hi = a.y + end * (b.y - a.y);
  span.y0 = Math.min(span.y0, lo, hi);
  span.y1 = Math.max(span.y1, lo, hi);
}

// Expand { y0, y1 } to include the part of ABC inside a vertical cylinder.
export function triangle(span, a, b, c, x, z, r) {
  triangleVisits++;
  if (x - r > Math.max(a.x, b.x, c.x) || x + r < Math.min(a.x, b.x, c.x) ||
      z - r > Math.max(a.z, b.z, c.z) || z + r < Math.min(a.z, b.z, c.z)) return;
  edge(span, a, b, x, z, r * r);
  edge(span, b, c, x, z, r * r);
  edge(span, c, a, x, z, r * r);

  // A sloping face may also reach an extreme *between* edges, uphill
  // or downhill on the cylinder rim. Test those points in barycentric space.
  const ux = b.x - a.x, uz = b.z - a.z, vx = c.x - a.x, vz = c.z - a.z;
  const det = ux * vz - uz * vx;
  if (Math.abs(det) < 1e-10) return; // vertical face covered by edges
  const uy = b.y - a.y, vy = c.y - a.y;
  const gx = uy * vz - vy * uz, gz = vy * ux - uy * vx;
  const k = r / (Math.sqrt(gx * gx + gz * gz) || 1);
  for (let s = -1; s <= 1; s += 2) {
    const dx = x - a.x + s * gx * k, dz = z - a.z + s * gz * k;
    const u = (dx * vz - dz * vx) / det, v = (dz * ux - dx * uz) / det;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const y = a.y + u * uy + v * vy;
    span.y0 = Math.min(span.y0, y);
    span.y1 = Math.max(span.y1, y);
  }
}

// The paint pass splits triangles for rendering, but repeated vertices
// share the same skin weights or wing flex within each strip. Transform
// them once. Instances of a species also share this lookup.
const templates = new WeakMap();
function template(position, first, count) {
  const shared = count === position.count;
  if (shared && templates.has(position)) return templates.get(position);
  const ids = new Map(), vertices = [], faces = [];
  for (let i = first; i < first + count; i++) {
    const key = position.getX(i) + ',' + position.getY(i) + ',' + position.getZ(i);
    if (!ids.has(key)) {
      ids.set(key, vertices.length);
      vertices.push(i);
    }
    faces.push(ids.get(key));
  }
  const result = { vertices, faces };
  if (shared) templates.set(position, result);
  return result;
}

export class WildlifeHull {
  constructor(species, part, group, geometry, first = 0, count = geometry.attributes.position.count, sides = geometry.userData.ringSides ?? 0) {
    this.zone = 'outdoors';
    this.surface = 'hull';
    this.wildlife = true;
    this.species = species;
    this.part = part;
    this.group = group;
    this.position = geometry.attributes.position;
    this.template = template(this.position, first, count);
    this.sides = sides;
    this.x = this.y = this.z = this.r = this.y0 = this.y1 = 0;
    this._scratch = { y0: Infinity, y1: -Infinity };
    this._grid = null;
    this.hide();
  }

  get active() { return this.posed && this.group.visible; }

  hide() {
    this.posed = false;
    this.dx = this.dy = this.dz = 0;
  }

  pose(box) {
    const { min, max } = box;
    const x = (min.x + max.x) * 0.5, y = (min.y + max.y) * 0.5, z = (min.z + max.z) * 0.5;
    this.dx = this.posed ? x - this.x : 0;
    this.dy = this.posed ? y - this.y : 0;
    this.dz = this.posed ? z - this.z : 0;
    this.x = x; this.y = y; this.z = z;
    this.halfX = max.x - x + SKIN;
    this.halfZ = max.z - z + SKIN;
    this.y0 = min.y - SKIN;
    this.y1 = max.y + SKIN;
    this.r = Math.hypot(max.x - x, max.z - z) + SKIN;
    this.posed = this.dirty = true;
  }

  span(x, z, margin = 0) {
    if (!this.active || Math.abs(x - this.x) > this.halfX + margin || Math.abs(z - this.z) > this.halfZ + margin) return null;
    if (!this.dirty && this.queryX === x && this.queryZ === z && this.margin === margin) return this.hit;
    const { vertices, faces } = this.template;
    if (!this.points) {
      this.world = vertices.map(() => new THREE.Vector3());
      const capTris = this.sides > 2 ? (this.sides - 2) * 2 : 0;
      const totalIndices = faces.length + capTris * 3;
      const faceIndices = vertices.length > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
      for (let i = 0; i < faces.length; i++) faceIndices[i] = faces[i];
      // Close both ends of an open ring strip. Without these caps a jet
      // rising exactly along a shin can travel straight through its centre.
      let write = faces.length;
      const last = faces.length - this.sides * 6 + 5;
      for (let i = 6; i < (this.sides - 1) * 6; i += 6) {
        faceIndices[write++] = faces[0];
        faceIndices[write++] = faces[i];
        faceIndices[write++] = faces[i + 6];
        faceIndices[write++] = faces[last];
        faceIndices[write++] = faces[last + i];
        faceIndices[write++] = faces[last + i + 6];
      }
      const points = new Array(totalIndices);
      for (let i = 0; i < totalIndices; i++) points[i] = this.world[faceIndices[i]];
      this._faceIndices = faceIndices;
      this.points = points;
      const triCount = (totalIndices / 3) | 0;
      if (triCount > MIN_GRID_TRIANGLES) this._grid = new TriGrid(triCount, vertices.length);
    }
    if (this.dirty) {
      for (let i = 0; i < vertices.length; i++) {
        const index = vertices[i];
        this.transform(index, this.world[i].fromBufferAttribute(this.position, index));
      }
      if (this._grid) this._grid.build(this.world, this._faceIndices);
      this.dirty = false;
    }
    this.queryX = x; this.queryZ = z; this.margin = margin;
    const points = this.points;
    const hit = this._scratch;
    hit.y0 = Infinity;
    hit.y1 = -Infinity;
    const r = margin + SKIN;
    if (this._grid) {
      this._grid.query(hit, points, x, z, r);
    } else {
      for (let i = 0; i < points.length; i += 3) {
        triangle(hit, points[i], points[i + 1], points[i + 2], x, z, r);
      }
    }
    this.hit = hit.y0 <= hit.y1 ? { y0: hit.y0 - SKIN, y1: hit.y1 + SKIN } : null;
    return this.hit;
  }
}
