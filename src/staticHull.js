import * as THREE from 'three';
import { MIN_GRID_TRIANGLES, TriGrid, triangle } from './wildlifeHull.js';

const SKIN = 0.01;

// Bake the close-detail vertices once. The same cylinder against a closed
// surface gives true feet and head heights for walkers, hulls and shots.
export function solid({ x, y, z }, vertices, indices, properties) {
  let r = 0, y0 = Infinity, y1 = -Infinity;
  for (const v of vertices) {
    r = Math.max(r, Math.hypot(v.x - x, v.z - z) + SKIN);
    y0 = Math.min(y0, v.y - SKIN);
    y1 = Math.max(y1, v.y + SKIN);
  }
  const points = new Array(indices.length);
  for (let i = 0; i < indices.length; i++) points[i] = vertices[indices[i]];
  const triCount = (points.length / 3) | 0;
  let grid = null;
  if (triCount > MIN_GRID_TRIANGLES) {
    grid = new TriGrid(triCount, vertices.length);
    grid.build(vertices, indices);
    grid.releaseScratch();
  }
  const scratch = { y0: Infinity, y1: -Infinity };
  return {
    x, y, z, r, y0, y1, zone: 'outdoors', ...properties,
    span(px, pz, margin = 0) {
      if ((px - x) ** 2 + (pz - z) ** 2 > (r + margin) ** 2) return null;
      scratch.y0 = Infinity;
      scratch.y1 = -Infinity;
      const radius = margin + SKIN;
      if (grid) {
        grid.query(scratch, points, px, pz, radius);
      } else {
        for (let i = 0; i < points.length; i += 3) {
          triangle(scratch, points[i], points[i + 1], points[i + 2], px, pz, radius);
        }
      }
      if (scratch.y0 > scratch.y1) return null;
      return {
        y0: Math.max(y0, scratch.y0 - SKIN),
        y1: Math.min(y1, scratch.y1 + SKIN),
      };
    },
  };
}

export function bake(position, matrix) {
  return Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(matrix));
}

// Bake each closed part before the renderer merges it with other parts of
// the same material. Joining them here would fill gaps beneath overhangs.
export function meshSolid(geometry, matrix, properties) {
  const vertices = bake(geometry.attributes.position, matrix);
  const center = new THREE.Box3().setFromPoints(vertices).getCenter(new THREE.Vector3());
  const indices = geometry.index?.array ?? Array.from(vertices.keys());
  return solid(center, vertices, indices, properties);
}
