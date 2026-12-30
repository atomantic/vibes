// Deterministic equivalence and triangle-visit regression tests for per-hull
// 2D XZ uniform triangle grids in src/staticHull.js and src/wildlifeHull.js.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { solid, meshSolid } = await import('../src/staticHull.js');
const {
  MIN_GRID_TRIANGLES,
  TriGrid,
  triangle,
  resetTriangleVisits,
  getTriangleVisits,
} = await import('../src/wildlifeHull.js');
const { SerathBiomes } = await import('../src/biomes.js');
const { ObstacleIndex } = await import('../src/obstacleIndex.js');
const { traceCover } = await import('../src/cover.js');
const { Fauna } = await import('../src/fauna.js');
const { Leviathan } = await import('../src/leviathan.js');

const STATIC_SKIN = 0.01;
const WILDLIFE_SKIN = 0.06;

let seed = 900123;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0x100000000;
};

// Reference unindexed linear scan matching pre-grid solid().span()
function linearStaticSolid({ x, y, z }, vertices, indices) {
  let r = 0, y0 = Infinity, y1 = -Infinity;
  for (const v of vertices) {
    r = Math.max(r, Math.hypot(v.x - x, v.z - z) + STATIC_SKIN);
    y0 = Math.min(y0, v.y - STATIC_SKIN);
    y1 = Math.max(y1, v.y + STATIC_SKIN);
  }
  return {
    x, y, z, r, y0, y1,
    span(px, pz, margin = 0) {
      if ((px - x) ** 2 + (pz - z) ** 2 > (r + margin) ** 2) return null;
      const hit = { y0: Infinity, y1: -Infinity };
      for (let i = 0; i < indices.length; i += 3) {
        triangle(hit, vertices[indices[i]], vertices[indices[i + 1]], vertices[indices[i + 2]], px, pz, margin + STATIC_SKIN);
      }
      if (hit.y0 > hit.y1) return null;
      return {
        y0: Math.max(y0, hit.y0 - STATIC_SKIN),
        y1: Math.min(y1, hit.y1 + STATIC_SKIN),
      };
    },
  };
}

// Reference unindexed linear scan matching pre-grid WildlifeHull.span()
function linearWildlifeSpan(hull, x, z, margin = 0) {
  if (!hull.active || Math.abs(x - hull.x) > hull.halfX + margin || Math.abs(z - hull.z) > hull.halfZ + margin) return null;
  const { vertices, faces } = hull.template;
  const world = vertices.map((index) => {
    const p = new THREE.Vector3().fromBufferAttribute(hull.position, index);
    hull.transform(index, p);
    return p;
  });
  const points = faces.map((i) => world[i]);
  const hit = { y0: Infinity, y1: -Infinity };
  const r = margin + WILDLIFE_SKIN;
  for (let i = 0; i < points.length; i += 3) {
    triangle(hit, points[i], points[i + 1], points[i + 2], x, z, r);
  }
  const last = points.length - hull.sides * 6 + 5;
  for (let i = 6; i < (hull.sides - 1) * 6; i += 6) {
    triangle(hit, points[0], points[i], points[i + 6], x, z, r);
    triangle(hit, points[last], points[last + i], points[last + i + 6], x, z, r);
  }
  hit.y0 -= WILDLIFE_SKIN;
  hit.y1 += WILDLIFE_SKIN;
  return hit.y0 <= hit.y1 ? hit : null;
}

function assertSpanEqual(got, exp, label) {
  if (exp === null) {
    assert.equal(got, null, `${label}: expected null`);
    return;
  }
  assert.ok(got !== null, `${label}: expected hit, got null`);
  assert.equal(got.y0, exp.y0, `${label}: y0 mismatch`);
  assert.equal(got.y1, exp.y1, `${label}: y1 mismatch`);
}

// 1. Direct static solid() equivalence across small, large, degenerate, and rim-capped geometries
{
  const geometries = [
    ['box-12-tris', new THREE.BoxGeometry(2.4, 1.8, 3.1)],
    ['sphere-400-tris', new THREE.SphereGeometry(4.5, 20, 10)],
    ['cylinder-stalk', new THREE.CylinderGeometry(0.6, 1.3, 6.0, 10, 4)],
    ['torus-wreck', new THREE.TorusGeometry(3.0, 0.8, 8, 18)],
    ['flat-wall-x', new THREE.PlaneGeometry(0.0, 4.0, 1, 10)],
    ['flat-wall-z', new THREE.PlaneGeometry(4.0, 4.0, 10, 1)],
  ];
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(12.3, 4.1, -7.8),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0.27, 0.81, -0.19)),
    new THREE.Vector3(1.1, 0.9, 1.25),
  );
  for (const [name, geo] of geometries) {
    const pos = geo.attributes.position;
    const verts = Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m));
    const idx = geo.index ? Array.from(geo.index.array) : Array.from(verts.keys());
    const center = new THREE.Box3().setFromPoints(verts).getCenter(new THREE.Vector3());
    const indexed = solid(center, verts, idx, { name });
    const linear = linearStaticSolid(center, verts, idx);

    for (const margin of [0, 0.045, 0.35, 1.5]) {
      for (let i = 0; i < 60; i++) {
        const px = center.x + (rand() - 0.5) * 2.4 * indexed.r;
        const pz = center.z + (rand() - 0.5) * 2.4 * indexed.r;
        assertSpanEqual(indexed.span(px, pz, margin), linear.span(px, pz, margin), `${name} m=${margin} #${i}`);
      }
    }
  }

  // Empty indices edge case
  const empty = solid({ x: 0, y: 0, z: 0 }, [], [], {});
  assert.equal(empty.span(0, 0, 0.5), null, 'empty solid returns null');
}

// 2. Real Fungal Grove caps, stalks, and KSS Albatross wreck solids
{
  const scene = new THREE.Scene();
  const ground = () => -2.5;
  const biomes = new SerathBiomes(scene, { ground });
  const caps = biomes.obstacles.filter((o) => o.fungal === 'cap');
  const stalks = biomes.obstacles.filter((o) => o.fungal === 'stalk');
  const wrecks = biomes.obstacles.filter((o) => o.wreck);
  assert.equal(caps.length, 54);
  assert.ok(stalks.length >= 200);
  assert.ok(wrecks.length >= 100);

  // Retained-span immutability: holding two spans from the same cap simultaneously
  const bigCap = caps.reduce((best, c) => (c.r > best.r ? c : best), caps[0]);
  const s1 = bigCap.span(bigCap.x + bigCap.r * 0.6, bigCap.z, 0.35);
  const s1Copy = { y0: s1.y0, y1: s1.y1 };
  const s2 = bigCap.span(bigCap.x, bigCap.z, 0.35);
  assert.equal(s1.y0, s1Copy.y0, 'subsequent span() must not mutate retained span y0');
  assert.equal(s1.y1, s1Copy.y1, 'subsequent span() must not mutate retained span y1');
  assert.ok(s2.y1 > s1.y1, 'center dome rises above outer flank');

  // Triangle-visit reduction on 400-triangle fungal cap (reverts to 400/call if linear)
  const capQueries = 200;
  resetTriangleVisits();
  let capHits = 0;
  for (let i = 0; i < capQueries; i++) {
    const a = rand() * Math.PI * 2;
    const d = Math.sqrt(rand()) * bigCap.r;
    if (bigCap.span(bigCap.x + Math.cos(a) * d, bigCap.z + Math.sin(a) * d, 0.045)) capHits++;
  }
  const avgCapVisits = getTriangleVisits() / capQueries;
  assert.ok(capHits > 150, 'random points inside cap should hit');
  assert.ok(avgCapVisits < 60, `indexed 400-tri cap should visit < 60 tris/call, got ${avgCapVisits.toFixed(1)}`);

  // Grazing cover raycast across the 5.22m fungal cap: exact equivalence & visit reduction
  const index = new ObstacleIndex(biomes.obstacles);
  const dir = new THREE.Vector3(1, 0, 0);
  const len = bigCap.r * 2 + 2;
  const origin = new THREE.Vector3(bigCap.x - bigCap.r - 1, bigCap.y1 - 0.01, bigCap.z);
  resetTriangleVisits();
  const rayHit = traceCover(index, origin, dir, len);
  const rayVisits = getTriangleVisits();
  assert.ok(rayHit && rayHit.obstacle === bigCap, 'grazing ray hits the large fungal cap');
  // Unindexed scan marches ~65 steps * 400 tris = ~26,000+ visits; indexed must stay well below 6,000
  assert.ok(rayVisits < 6000, `grazing cap ray should visit < 6000 tris, got ${rayVisits}`);
}

// 3. Posed WildlifeHull equivalence & visit reduction (Fauna Striders, Skyrays, and Leviathan with ring caps)
{
  const toon = { make: () => new THREE.MeshBasicMaterial(), glow: () => new THREE.MeshBasicMaterial() };
  const ground = () => -2.5;
  const fauna = new Fauna(new THREE.Scene(), { toon, ground, field: { density: () => 1 }, mesas: [] });
  const ctx = { visible: true, viewer: new THREE.Vector3(), speed: 0, facing: 0, night: 0, outdoors: true };

  // Test across two distinct animation poses to exercise dirty grid rebuilds
  for (const t of [0.5, 4.2]) {
    fauna.update(0.05, t, ctx);
    const sampleHulls = [
      fauna.obstacles.find((o) => o.active && o.species === 'strider' && o.part === 'head'),
      fauna.obstacles.find((o) => o.active && o.species === 'strider' && o.part === 'body'),
      fauna.obstacles.find((o) => o.active && o.species === 'strider' && o.part === 'thigh'),
      fauna.obstacles.find((o) => o.active && o.species === 'strider' && o.part === 'shin'),
      fauna.obstacles.find((o) => o.active && o.species === 'skyray'),
    ];
    for (const hull of sampleHulls) {
      assert.ok(hull, 'expected active wildlife hull');
      for (const margin of [0, 0.045, 0.35]) {
        for (let i = 0; i < 40; i++) {
          const px = hull.x + (rand() - 0.5) * 2.2 * hull.halfX;
          const pz = hull.z + (rand() - 0.5) * 2.2 * hull.halfZ;
          const got = hull.span(px, pz, margin);
          const exp = linearWildlifeSpan(hull, px, pz, margin);
          assertSpanEqual(got, exp, `${hull.species}:${hull.part} t=${t} m=${margin} #${i}`);
        }
      }
    }

    // Verify retained-span immutability on WildlifeHull
    const body = sampleHulls[1];
    const h1 = body.span(body.x, body.z, 0.35);
    if (h1) {
      const h1Copy = { y0: h1.y0, y1: h1.y1 };
      body.span(body.x + 0.25, body.z + 0.25, 0.35);
      assert.equal(h1.y0, h1Copy.y0, 'WildlifeHull.span() must not mutate retained span y0');
      assert.equal(h1.y1, h1Copy.y1, 'WildlifeHull.span() must not mutate retained span y1');
    }
  }

  // Verify triangle-visit reduction on high-poly strider:head and strider:body
  for (const part of ['head', 'body']) {
    const hull = fauna.obstacles.find((o) => o.active && o.species === 'strider' && o.part === part);
    const totalTris = hull.template.faces.length / 3;
    assert.ok(totalTris > 1000, `expected >1000 tris on strider:${part}`);
    // Ensure pose is already transformed & indexed before counting cached-pose queries
    hull.span(hull.x, hull.z, 0.045);
    const queries = 120;
    resetTriangleVisits();
    for (let i = 0; i < queries; i++) {
      const px = hull.x + (rand() - 0.5) * 1.8 * hull.halfX;
      const pz = hull.z + (rand() - 0.5) * 1.8 * hull.halfZ;
      hull.span(px, pz, 0.045);
    }
    const avgVisits = getTriangleVisits() / queries;
    assert.ok(avgVisits < totalTris * 0.15, `strider:${part} (${totalTris} tris) should visit <15% tris/call, got ${avgVisits.toFixed(1)}`);
  }

  // Posed Leviathan hulls (exercises open-strip ring caps with this.sides > 2)
  const leviathan = new Leviathan(new THREE.Scene(), {
    toon,
    mats: { suitWhite: null, suitVisor: null },
    surfaceAt: ground,
  });
  leviathan.roam(0.05);
  const cappedHulls = leviathan.obstacles.filter((o) => o.active && o.sides > 2);
  assert.ok(cappedHulls.length > 0, 'expected active Leviathan hulls with open-strip ring caps');
  for (const hull of cappedHulls.slice(0, 6)) {
    for (const margin of [0, 0.35]) {
      for (let i = 0; i < 30; i++) {
        const px = hull.x + (rand() - 0.5) * 2.1 * hull.halfX;
        const pz = hull.z + (rand() - 0.5) * 2.1 * hull.halfZ;
        const got = hull.span(px, pz, margin);
        const exp = linearWildlifeSpan(hull, px, pz, margin);
        assertSpanEqual(got, exp, `leviathan:${hull.part} sides=${hull.sides} m=${margin} #${i}`);
      }
    }
  }
}

// 4. Stamp overflow wrap-around safety on TriGrid
{
  const geo = new THREE.SphereGeometry(3, 12, 8);
  const pos = geo.attributes.position;
  const verts = Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i));
  const idx = Array.from(geo.index.array);
  const points = idx.map((i) => verts[i]);
  const triCount = (points.length / 3) | 0;
  assert.ok(triCount > MIN_GRID_TRIANGLES);
  const grid = new TriGrid(triCount, verts.length);
  grid.build(verts, idx);
  grid.stamp = 0xffffffff;
  const hit = { y0: Infinity, y1: -Infinity };
  grid.query(hit, points, 0.5, -0.4, 1.2);
  const ref = { y0: Infinity, y1: -Infinity };
  for (let i = 0; i < points.length; i += 3) triangle(ref, points[i], points[i + 1], points[i + 2], 0.5, -0.4, 1.2);
  assert.equal(grid.stamp, 1, 'stamp wraps cleanly from 0xffffffff to 1');
  assert.equal(hit.y0, ref.y0, 'post-wrap query y0 matches linear');
  assert.equal(hit.y1, ref.y1, 'post-wrap query y1 matches linear');
}

// 5. meshSolid small-mesh bypass & large-mesh indexing
{
  const small = meshSolid(new THREE.BoxGeometry(1, 1, 1), new THREE.Matrix4());
  const large = meshSolid(new THREE.SphereGeometry(2, 16, 10), new THREE.Matrix4());
  assert.ok(small.span(0, 0, 0.1));
  assert.ok(large.span(0, 0, 0.1));
}

console.log('hullGrid: static & wildlife 2D XZ triangle grid equivalence and visit-count checks passed');
