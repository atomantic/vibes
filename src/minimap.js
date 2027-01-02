// Live rotating corner tactical minimap with shared terrain relief, live threat
// radar, and a cached Dijkstra + Laplacian-smoothed surface route line.
import { clamp } from './util.js';
import { MAP_VIEW, paintReliefCanvas } from './worldMap.js';
import { prefersReducedMotion } from './bootUi.js';
import {
  ORBIT, DECK, ZONES, LIFT, VAULT, ROOM, HALL, POD, AIRLOCK,
  PHASE_RIFT_SITES, PHASE_SANCTUM_SITES, SKY_RAIL_LINES, SKY_ISLAND_SITES, CHOIR_VAULT_SITES, CRUCIBLE_SITE,
} from './worldData.js';

export const MINIMAP_SIZE = 168;
export const MINIMAP_MODES = Object.freeze(['recon', 'tactical', 'off']);
export const MINIMAP_RADII = Object.freeze({
  tactical: 90,
  recon: 180,
  vehicle: 320,
});
export const MINIMAP_CONTEXT_RADII = Object.freeze({
  station: Object.freeze({ tactical: 24, recon: 38 }),
  starship: Object.freeze({ tactical: 24, recon: 38 }),
  eva: Object.freeze({ tactical: 45, recon: 90 }),
  space: Object.freeze({ tactical: 400, recon: 900 }),
});

const ROUTE_GRID_N = 64;
const ROUTE_DEVIATION_M = 18;
const ROUTE_TARGET_SHIFT_M = 3;
const MESA_CLEARANCE_M = 1.2;
const MESA_COST = 24;
const ROAD_BONUS_COST = 0.78;
const DIAG_STEP = Math.SQRT2;

export function nextMinimapMode(current) {
  const idx = MINIMAP_MODES.indexOf(current);
  return MINIMAP_MODES[(idx < 0 ? 0 : idx + 1) % MINIMAP_MODES.length];
}

export function resolveMinimapRadius(mode, driving = false, context = 'surface') {
  if (mode === 'off') return 0;
  if (context === 'surface' || !MINIMAP_CONTEXT_RADII[context]) {
    if (driving) return MINIMAP_RADII.vehicle;
    return mode === 'tactical' ? MINIMAP_RADII.tactical : MINIMAP_RADII.recon;
  }
  const bucket = MINIMAP_CONTEXT_RADII[context];
  return mode === 'tactical' ? bucket.tactical : bucket.recon;
}

export function formatMinimapDistance(meters) {
  if (!Number.isFinite(meters) || meters < 0) return '';
  return meters < 995 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

export function elevationDir(targetY, playerY, threshold = 4) {
  if (!Number.isFinite(targetY) || !Number.isFinite(playerY)) return 0;
  const dy = targetY - playerY;
  if (Math.abs(dy) <= threshold) return 0;
  return dy > 0 ? 1 : -1;
}

export function clampToRim(x, y, maxRadius) {
  const dist = Math.hypot(x, y);
  const angle = Math.atan2(y, x);
  if (dist <= maxRadius || dist < 1e-6) {
    return { x, y, clamped: false, angle, dist };
  }
  const s = maxRadius / dist;
  return { x: x * s, y: y * s, clamped: true, angle, dist };
}

// Heading-up world XZ -> radar-local pixel offset relative to center (0, 0).
// Matches Vibes yaw convention: yaw = atan2(-fwd.x, -fwd.z), so forward is
// (-sin(yaw), -cos(yaw)) and right is (cos(yaw), -sin(yaw)).
export function projectToRadar(worldX, worldZ, playerX, playerZ, yaw, radiusMeters, radarPx) {
  const dx = worldX - playerX;
  const dz = worldZ - playerZ;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const rxMeters = dx * cosY - dz * sinY;
  const ryMeters = dx * sinY + dz * cosY;
  const scale = radiusMeters > 0 ? radarPx / radiusMeters : 0;
  const rawX = rxMeters * scale;
  const rawY = ryMeters * scale;
  const clamped = clampToRim(rawX, rawY, radarPx);
  return {
    x: clamped.x,
    y: clamped.y,
    rawX,
    rawY,
    clamped: clamped.clamped,
    angle: clamped.angle,
    distMeters: Math.hypot(dx, dz),
  };
}

// Minimum Euclidean distance from (px, pz) to a polyline of { x, z } points.
export function pointToPolylineDist(px, pz, points) {
  if (!points || points.length === 0) return Infinity;
  if (points.length === 1) return Math.hypot(px - points[0].x, pz - points[0].z);
  let bestSq = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const vx = b.x - a.x;
    const vz = b.z - a.z;
    const lenSq = vx * vx + vz * vz;
    let t = 0;
    if (lenSq > 1e-6) {
      t = clamp(((px - a.x) * vx + (pz - a.z) * vz) / lenSq, 0, 1);
    }
    const cx = a.x + vx * t;
    const cz = a.z + vz * t;
    const dSq = (px - cx) ** 2 + (pz - cz) ** 2;
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

// Build a coarse walkability / mesa-avoidance cost grid over MAP_VIEW.
export function buildWalkabilityGrid(outside, ground, {
  size = ROUTE_GRID_N,
  view = MAP_VIEW,
} = {}) {
  const span = view.half * 2;
  const step = span / size;
  const minX = view.x - view.half;
  const minZ = view.z - view.half;
  const costs = new Float32Array(size * size);
  const mesaMask = new Uint8Array(size * size);
  const groundAt = (x, z) => outside?.field?.height?.(x, z) ?? (ground ? ground(x, z) : 0);
  const mesaTopAt = (x, z) => (outside?.mesaTop ? outside.mesaTop(x, z) : -Infinity);

  for (let gz = 0; gz < size; gz++) {
    const wz = minZ + (gz + 0.5) * step;
    for (let gx = 0; gx < size; gx++) {
      const wx = minX + (gx + 0.5) * step;
      const idx = gz * size + gx;
      const y = groundAt(wx, wz);
      const top = mesaTopAt(wx, wz);
      if (top > y + MESA_CLEARANCE_M) {
        costs[idx] = MESA_COST;
        mesaMask[idx] = 1;
      } else {
        const yx = groundAt(wx + step * 0.5, wz);
        const yz = groundAt(wx, wz + step * 0.5);
        const slope = Math.hypot(yx - y, yz - y) / Math.max(1, step * 0.5);
        costs[idx] = 1 + clamp(slope * 1.4, 0, 2.5);
      }
    }
  }

  // Gently prefer road corridors where they are not on a mesa.
  const road = outside?.road;
  if (Array.isArray(road) && road.length > 1) {
    for (let i = 0; i < road.length - 1; i++) {
      const [x0, z0] = road[i];
      const [x1, z1] = road[i + 1];
      const segDist = Math.hypot(x1 - x0, z1 - z0);
      const samples = Math.max(1, Math.ceil(segDist / (step * 0.6)));
      for (let s = 0; s <= samples; s++) {
        const t = s / samples;
        const wx = x0 + (x1 - x0) * t;
        const wz = z0 + (z1 - z0) * t;
        const gx = Math.floor((wx - minX) / step);
        const gz = Math.floor((wz - minZ) / step);
        if (gx >= 0 && gx < size && gz >= 0 && gz < size) {
          const idx = gz * size + gx;
          if (!mesaMask[idx]) costs[idx] = Math.min(costs[idx], ROAD_BONUS_COST);
        }
      }
    }
  }

  return { size, step, minX, minZ, costs, mesaMask };
}

function worldToGrid(grid, x, z) {
  const gx = clamp(Math.floor((x - grid.minX) / grid.step), 0, grid.size - 1);
  const gz = clamp(Math.floor((z - grid.minZ) / grid.step), 0, grid.size - 1);
  return [gx, gz];
}

function gridToWorld(grid, gx, gz) {
  return {
    x: grid.minX + (gx + 0.5) * grid.step,
    z: grid.minZ + (gz + 0.5) * grid.step,
  };
}

// Laplacian smoothing with fixed endpoints; rejects moves that would enter a mesa cell.
export function smoothRoute(points, {
  iterations = 3,
  alpha = 0.38,
  grid = null,
} = {}) {
  if (!points || points.length <= 2) return points ? points.map((p) => ({ x: p.x, z: p.z })) : [];
  let cur = points.map((p) => ({ x: p.x, z: p.z }));
  for (let it = 0; it < iterations; it++) {
    const next = cur.map((p) => ({ x: p.x, z: p.z }));
    for (let i = 1; i < cur.length - 1; i++) {
      const prev = cur[i - 1];
      const self = cur[i];
      const after = cur[i + 1];
      const mx = (prev.x + after.x) * 0.5;
      const mz = (prev.z + after.z) * 0.5;
      const nx = self.x + (mx - self.x) * alpha;
      const nz = self.z + (mz - self.z) * alpha;
      if (grid?.mesaMask) {
        const [gx, gz] = worldToGrid(grid, nx, nz);
        if (grid.mesaMask[gz * grid.size + gx]) continue;
      }
      next[i].x = nx;
      next[i].z = nz;
    }
    cur = next;
  }
  return cur;
}

// Lightweight 8-connected Dijkstra + Laplacian smoother over the walkability grid.
export function findRoute(grid, startX, startZ, goalX, goalZ, {
  smoothIterations = 3,
  smoothAlpha = 0.38,
} = {}) {
  if (!grid || !Number.isFinite(startX) || !Number.isFinite(startZ) || !Number.isFinite(goalX) || !Number.isFinite(goalZ)) {
    return [];
  }
  if (Math.hypot(goalX - startX, goalZ - startZ) < 4) {
    return [{ x: startX, z: startZ }, { x: goalX, z: goalZ }];
  }

  const { size, costs } = grid;
  const total = size * size;
  const [sx, sz] = worldToGrid(grid, startX, startZ);
  const [ex, ez] = worldToGrid(grid, goalX, goalZ);
  const startIdx = sz * size + sx;
  const goalIdx = ez * size + ex;

  if (startIdx === goalIdx) {
    return [{ x: startX, z: startZ }, { x: goalX, z: goalZ }];
  }

  const dist = new Float32Array(total);
  dist.fill(Infinity);
  const prev = new Int32Array(total);
  prev.fill(-1);
  const visited = new Uint8Array(total);

  // Tiny binary min-heap stored in parallel arrays (zero object allocations per push).
  const heapNode = new Int32Array(total * 2);
  const heapCost = new Float32Array(total * 2);
  let heapLen = 0;

  const push = (node, cost) => {
    let i = heapLen++;
    heapNode[i] = node;
    heapCost[i] = cost;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapCost[p] <= heapCost[i]) break;
      const tn = heapNode[p]; heapNode[p] = heapNode[i]; heapNode[i] = tn;
      const tc = heapCost[p]; heapCost[p] = heapCost[i]; heapCost[i] = tc;
      i = p;
    }
  };

  const pop = () => {
    const top = heapNode[0];
    heapLen--;
    if (heapLen > 0) {
      heapNode[0] = heapNode[heapLen];
      heapCost[0] = heapCost[heapLen];
      let i = 0;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < heapLen && heapCost[l] < heapCost[smallest]) smallest = l;
        if (r < heapLen && heapCost[r] < heapCost[smallest]) smallest = r;
        if (smallest === i) break;
        const tn = heapNode[i]; heapNode[i] = heapNode[smallest]; heapNode[smallest] = tn;
        const tc = heapCost[i]; heapCost[i] = heapCost[smallest]; heapCost[smallest] = tc;
        i = smallest;
      }
    }
    return top;
  };

  dist[startIdx] = 0;
  push(startIdx, 0);

  const dirs = [
    [-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1],
    [-1, -1, DIAG_STEP], [1, -1, DIAG_STEP], [-1, 1, DIAG_STEP], [1, 1, DIAG_STEP],
  ];

  while (heapLen > 0) {
    const u = pop();
    if (visited[u]) continue;
    visited[u] = 1;
    if (u === goalIdx) break;
    const ux = u % size;
    const uz = (u - ux) / size;
    const baseDist = dist[u];

    for (let d = 0; d < 8; d++) {
      const nx = ux + dirs[d][0];
      const nz = uz + dirs[d][1];
      if (nx < 0 || nx >= size || nz < 0 || nz >= size) continue;
      const v = nz * size + nx;
      if (visited[v]) continue;
      // Avoid diagonal corner-cutting across two mesa cells.
      if (d >= 4 && grid.mesaMask) {
        const adj1 = uz * size + nx;
        const adj2 = nz * size + ux;
        if (grid.mesaMask[adj1] && grid.mesaMask[adj2]) continue;
      }
      const nd = baseDist + dirs[d][2] * costs[v];
      if (nd < dist[v]) {
        dist[v] = nd;
        prev[v] = u;
        push(v, nd);
      }
    }
  }

  if (prev[goalIdx] === -1) {
    return [{ x: startX, z: startZ }, { x: goalX, z: goalZ }];
  }

  const raw = [];
  let cur = goalIdx;
  while (cur !== -1) {
    const gx = cur % size;
    const gz = (cur - gx) / size;
    raw.push(gridToWorld(grid, gx, gz));
    if (cur === startIdx) break;
    cur = prev[cur];
  }
  raw.reverse();
  raw[0] = { x: startX, z: startZ };
  raw[raw.length - 1] = { x: goalX, z: goalZ };

  return smoothRoute(raw, {
    iterations: smoothIterations,
    alpha: smoothAlpha,
    grid,
  });
}

export class TacticalMinimap {
  constructor({
    root, canvas, badge = null,
    goalRoot = null, goalName = null, goalDist = null,
    outside, ground, onCycleMode = null,
  }) {
    this.root = root;
    this.canvas = canvas;
    this.badge = badge;
    this.goalRoot = goalRoot;
    this.goalName = goalName;
    this.goalDist = goalDist;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.outside = outside;
    this.ground = ground;
    this.onCycleMode = onCycleMode;

    this.relief = null;
    this.walkGrid = null;
    this._route = null;
    this._routeTargetKey = null;
    this._routeTargetX = NaN;
    this._routeTargetZ = NaN;
    this._goalRoute = null;
    this._goalRouteKey = null;
    this._goalRouteX = NaN;
    this._goalRouteZ = NaN;
    this._lastSig = null;
    this._lastBadge = '';
    this._lastGoalSig = '';
    this._dpr = 0;

    if (root && onCycleMode) {
      root.addEventListener('click', (e) => {
        if (e.detail > 0) root.blur?.();
        onCycleMode();
      });
    }
  }

  setOutside(outside) {
    if (outside && this.outside !== outside) {
      this.outside = outside;
      this.relief = null;
      this.walkGrid = null;
      this._route = null;
      this._goalRoute = null;
      this._lastSig = null;
    }
  }

  setVisible(visible) {
    if (!this.root) return;
    const hide = !visible;
    if (this.root.hidden !== hide) this.root.hidden = hide;
  }

  _syncGoalReadout(goalTarget, pinnedTarget, player, context) {
    if (!this.goalRoot) return;
    const active = goalTarget && Number.isFinite(goalTarget.x) && Number.isFinite(goalTarget.z)
      ? { target: goalTarget, isPin: false }
      : (pinnedTarget && Number.isFinite(pinnedTarget.x) && Number.isFinite(pinnedTarget.z)
        ? { target: pinnedTarget, isPin: true }
        : null);
    if (!active) {
      if (this._lastGoalSig !== '') {
        this._lastGoalSig = '';
        this.goalRoot.hidden = true;
      }
      return;
    }
    const { target, isPin } = active;
    const name = String(target.name || (isPin ? 'WAYPOINT' : 'OBJECTIVE')).toUpperCase();
    const rawDist = Number.isFinite(target.dist)
      ? target.dist
      : Math.hypot(
        target.x - player.x,
        Number.isFinite(target.y) && Number.isFinite(player.y) ? target.y - player.y : 0,
        target.z - player.z,
      );
    const threshold = (context === 'station' || context === 'starship') ? 2.5 : context === 'surface' ? 6 : 15;
    const elev = elevationDir(target.y, player.y, threshold);
    const elevArrow = elev > 0 ? ' ▲' : elev < 0 ? ' ▼' : '';
    const distText = `${formatMinimapDistance(rawDist)}${elevArrow}`;
    const goalSig = `${isPin ? 'p' : 'g'}|${name}|${distText}`;
    if (goalSig === this._lastGoalSig) return;
    this._lastGoalSig = goalSig;
    this.goalRoot.hidden = false;
    this.goalRoot.classList?.toggle('is-pin', isPin);
    if (this.goalName) this.goalName.textContent = name;
    if (this.goalDist) this.goalDist.textContent = distText;
  }

  _syncBackingSize() {
    if (!this.canvas) return 1;
    const dpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2);
    const px = Math.round(MINIMAP_SIZE * dpr);
    if (this.canvas.width !== px || this.canvas.height !== px || this._dpr !== dpr) {
      this.canvas.width = px;
      this.canvas.height = px;
      this._dpr = dpr;
      this._lastSig = null;
    }
    return dpr;
  }

  _ensureRoute(player, pinnedTarget) {
    if (!pinnedTarget || !Number.isFinite(pinnedTarget.x) || !Number.isFinite(pinnedTarget.z)) {
      this._route = null;
      this._routeTargetKey = null;
      this._routeTargetX = NaN;
      this._routeTargetZ = NaN;
      return null;
    }
    const key = pinnedTarget.id || '';
    const targetMoved = key !== this._routeTargetKey
      || Math.hypot(pinnedTarget.x - this._routeTargetX, pinnedTarget.z - this._routeTargetZ) > ROUTE_TARGET_SHIFT_M;
    const deviated = !this._route || pointToPolylineDist(player.x, player.z, this._route) > ROUTE_DEVIATION_M;
    if (targetMoved || deviated) {
      if (!this.walkGrid) {
        this.walkGrid = buildWalkabilityGrid(this.outside, this.ground);
      }
      this._route = findRoute(this.walkGrid, player.x, player.z, pinnedTarget.x, pinnedTarget.z);
      this._routeTargetKey = key;
      this._routeTargetX = pinnedTarget.x;
      this._routeTargetZ = pinnedTarget.z;
    }
    return this._route;
  }

  _ensureGoalRoute(player, goalTarget) {
    if (!goalTarget || !Number.isFinite(goalTarget.x) || !Number.isFinite(goalTarget.z) || !this.outside) {
      this._goalRoute = null;
      this._goalRouteKey = null;
      this._goalRouteX = NaN;
      this._goalRouteZ = NaN;
      return null;
    }
    const key = goalTarget.id || '';
    const targetMoved = key !== this._goalRouteKey
      || Math.hypot(goalTarget.x - this._goalRouteX, goalTarget.z - this._goalRouteZ) > ROUTE_TARGET_SHIFT_M;
    const deviated = !this._goalRoute || pointToPolylineDist(player.x, player.z, this._goalRoute) > ROUTE_DEVIATION_M;
    if (targetMoved || deviated) {
      if (!this.walkGrid) {
        this.walkGrid = buildWalkabilityGrid(this.outside, this.ground);
      }
      this._goalRoute = findRoute(this.walkGrid, player.x, player.z, goalTarget.x, goalTarget.z);
      this._goalRouteKey = key;
      this._goalRouteX = goalTarget.x;
      this._goalRouteZ = goalTarget.z;
    }
    return this._goalRoute;
  }

  _frameSignature(frame, radius, reducedMotion) {
    const {
      context = 'surface', player, yaw, rover, speeder, shuttle, wingman, companion, colossus,
      encounters, wardens, patrols, operationPerimeter, dispatchTarget,
      baseItems, worldEvent, pinnedTarget, goalTarget, goalRoute, allies, spaceTargets,
      now = 0,
    } = frame;
    let hasPulse = false;
    let sig = `${context}:${Math.round(player.x * 2)},${Math.round((player.y ?? 0) * 2)},${Math.round(player.z * 2)},${Math.round((yaw || 0) * 60)},${radius}`;
    if (goalTarget && Number.isFinite(goalTarget.x) && Number.isFinite(goalTarget.z)) {
      sig += `|gl:${goalTarget.id || ''}:${Math.round(goalTarget.x)},${Math.round(goalTarget.y ?? 0)},${Math.round(goalTarget.z)}:${goalTarget.name || ''}:${Math.round(goalTarget.dist ?? 0)}`;
    }
    if (goalRoute?.length) {
      const a = goalRoute[0], b = goalRoute[goalRoute.length - 1];
      sig += `|gr:${goalRoute.length}:${Math.round(a.x)},${Math.round(a.z)}:${Math.round(b.x)},${Math.round(b.z)}`;
    }
    if (pinnedTarget) sig += `|pn:${pinnedTarget.id || ''}:${Math.round(pinnedTarget.x)},${Math.round(pinnedTarget.y ?? 0)},${Math.round(pinnedTarget.z)}:${pinnedTarget.name || ''}`;
    if (context === 'station' || context === 'starship') {
      if (allies?.length) {
        sig += '|al:';
        for (let i = 0; i < allies.length; i++) {
          const al = allies[i];
          if (!al || !Number.isFinite(al.x)) continue;
          sig += `${Math.round(al.x)},${Math.round(al.y ?? 0)},${Math.round(al.z)};`;
        }
      }
      if (hasPulse && !reducedMotion) sig += `|t:${Math.floor(now / 70)}`;
      return sig;
    }
    if (context === 'eva' || context === 'space') {
      if (spaceTargets?.length) {
        sig += '|st:';
        for (let i = 0; i < spaceTargets.length; i++) {
          const st = spaceTargets[i];
          if (!st || !Number.isFinite(st.x)) continue;
          sig += `${Math.round(st.x)},${Math.round(st.y ?? 0)},${Math.round(st.z)},${st.hostile ? 1 : 0};`;
        }
      }
      if (hasPulse && !reducedMotion) sig += `|t:${Math.floor(now / 70)}`;
      return sig;
    }
    if (rover) sig += `|rv:${Math.round(rover.x)},${Math.round(rover.z)}`;
    if (speeder) sig += `|sp:${Math.round(speeder.x)},${Math.round(speeder.z)}`;
    if (shuttle && shuttle.y < 300) sig += `|sh:${Math.round(shuttle.x)},${Math.round(shuttle.z)}`;
    if (wingman?.active && wingman.pos) sig += `|wm:${Math.round(wingman.pos.x)},${Math.round(wingman.pos.z)}`;
    if (companion?.active && companion.pos) sig += `|cp:${Math.round(companion.pos.x)},${Math.round(companion.pos.z)},${companion.variant}`;
    if (colossus?.alive && colossus.pos) {
      hasPulse = true;
      sig += `|cl:${Math.round(colossus.pos.x)},${Math.round(colossus.pos.z)},${colossus.kneeling ? 1 : 0}`;
    }
    if (operationPerimeter && Number.isFinite(operationPerimeter.x)) {
      sig += `|op:${Math.round(operationPerimeter.x)},${Math.round(operationPerimeter.z)},${Math.round(operationPerimeter.radius || 28)}`;
    }
    if (dispatchTarget && Number.isFinite(dispatchTarget.x)) {
      hasPulse = true;
      sig += `|dp:${Math.round(dispatchTarget.x)},${Math.round(dispatchTarget.z)}`;
    }
    if (patrols?.length) {
      sig += '|pt:';
      for (let i = 0; i < patrols.length; i++) {
        const pt = patrols[i];
        if (!pt || !Number.isFinite(pt.x)) continue;
        sig += `${pt.id}:${Math.round(pt.x)},${Math.round(pt.z)},${Math.round(pt.coneX || 0)},${Math.round(pt.coneZ || 0)},${pt.state};`;
      }
    }
    if (worldEvent?.pos) {
      hasPulse = true;
      sig += `|ev:${worldEvent.kind}:${Math.round(worldEvent.pos.x)},${Math.round(worldEvent.pos.z)}`;
    }
    if (encounters?.foes?.length) {
      sig += '|ef:';
      for (let i = 0; i < encounters.foes.length; i++) {
        const f = encounters.foes[i];
        if (!f || f.dead || !f.pos) continue;
        const ch = f.charge > 0 ? 1 : 0;
        const hj = (f.hijackT || 0) > 0 ? 1 : 0;
        if (ch) hasPulse = true;
        sig += `${Math.round(f.pos.x)},${Math.round(f.pos.z)},${ch}${hj};`;
      }
    }
    if (encounters?.barrels?.length) {
      sig += '|eb:';
      for (let i = 0; i < encounters.barrels.length; i++) {
        const b = encounters.barrels[i];
        if (!b || !b.active || !b.pos) continue;
        sig += `${Math.round(b.pos.x)},${Math.round(b.pos.z)};`;
      }
    }
    if (wardens?.members?.length) {
      sig += '|wd:';
      for (let i = 0; i < wardens.members.length; i++) {
        const w = wardens.members[i];
        if (!w || w.dead || !w.pos) continue;
        sig += `${Math.round(w.pos.x)},${Math.round(w.pos.z)},${w.boss ? 1 : 0};`;
      }
    }
    if (baseItems?.length) {
      sig += '|bi:';
      for (let i = 0; i < baseItems.length; i++) {
        const b = baseItems[i];
        if (!b?.pos) continue;
        if (b.kind === 'turret' || b.kind === 'hab' || b.kind === 'beacon' || b.kind === 'reactor' || b.kind === 'pad' || b.kind === 'teleporter' || b.kind === 'silo' || b.kind === 'relay') {
          sig += `${b.kind[0]}${Math.round(b.pos.x)},${Math.round(b.pos.z)};`;
        }
      }
    }
    if (hasPulse && !reducedMotion) {
      sig += `|t:${Math.floor(now / 70)}`;
    }
    return sig;
  }

  _badgeText(context, mode, driving, radius, player) {
    if (context === 'station') {
      const inVault = (player.y ?? 0) < -4;
      return `${inVault ? 'VAULT' : 'KESTREL'} · ${radius}m`;
    }
    if (context === 'starship') {
      const lower = ((player.y ?? ORBIT.y) - ORBIT.y) < (DECK.main + DECK.lower) * 0.5;
      return `${lower ? 'DECK 02' : 'DECK 01'} · ${radius}m`;
    }
    if (context === 'eva') return `EVA · ${radius}m`;
    if (context === 'space') return `ORBIT · ${radius}m`;
    return driving
      ? `DRIVE · ${radius}m`
      : `${mode === 'tactical' ? 'TACTICAL' : 'RECON'} · ${radius}m`;
  }

  _drawStationBlueprint(g, player, yaw, radius, radarR, cx, cy, stationPad) {
    const inVault = (player.y ?? 0) < -4;
    const toPx = (wx, wz) => {
      const p = projectToRadar(wx, wz, player.x, player.z, yaw, radius, radarR);
      return [cx + p.rawX, cy + p.rawY];
    };
    const pxPerMeter = radarR / radius;
    const strokeRectPoly = (x0, z0, x1, z1, fill, stroke, lw = 1.4, dash = null) => {
      const corners = [toPx(x0, z0), toPx(x1, z0), toPx(x1, z1), toPx(x0, z1)];
      g.save();
      if (dash) g.setLineDash(dash);
      g.beginPath();
      g.moveTo(corners[0][0], corners[0][1]);
      for (let i = 1; i < 4; i++) g.lineTo(corners[i][0], corners[i][1]);
      g.closePath();
      if (fill) { g.fillStyle = fill; g.fill(); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
      g.restore();
    };
    const strokeCircle = (wx, wz, rMeters, fill, stroke, lw = 1.4, dash = null) => {
      const [px, py] = toPx(wx, wz);
      g.save();
      if (dash) g.setLineDash(dash);
      g.beginPath();
      g.arc(px, py, Math.max(2, rMeters * pxPerMeter), 0, Math.PI * 2);
      if (fill) { g.fillStyle = fill; g.fill(); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
      g.restore();
    };
    const drawMain = (active) => {
      const fill = active ? 'rgba(42, 32, 68, 0.78)' : null;
      const stroke = active ? 'rgba(142, 244, 255, 0.6)' : 'rgba(142, 244, 255, 0.16)';
      const dash = active ? null : [3, 3];
      const hw = ROOM.W * 0.5, hd = ROOM.D * 0.5;
      strokeRectPoly(-hw, -hd, hw, hd, fill, stroke, active ? 1.5 : 1, dash);
      strokeRectPoly(HALL.x0, HALL.z0, HALL.x1, HALL.z1, fill, stroke, active ? 1.4 : 1, dash);
      strokeCircle(POD.cx, POD.cz, POD.R, fill, stroke, active ? 1.5 : 1, dash);
      strokeRectPoly(AIRLOCK.x0, AIRLOCK.zOut, AIRLOCK.x1, AIRLOCK.zIn, fill, stroke, active ? 1.4 : 1, dash);
      if (active) {
        // Airlock egress ramp leading north onto Serath
        strokeRectPoly(AIRLOCK.x0, AIRLOCK.rampEnd, AIRLOCK.x1, AIRLOCK.zOut, 'rgba(62, 48, 86, 0.45)', 'rgba(255, 198, 128, 0.48)', 1.1);
        // Transit pad ring inside the round Observation Pod
        const padX = stationPad?.x ?? POD.cx;
        const padZ = stationPad?.z ?? POD.cz;
        strokeCircle(padX, padZ, stationPad?.r ?? 1.5, 'rgba(126, 246, 255, 0.18)', 'rgba(126, 246, 255, 0.7)', 1.2);
      }
    };
    const drawVault = (active) => {
      const fill = active ? 'rgba(42, 32, 68, 0.8)' : null;
      const stroke = active ? 'rgba(142, 244, 255, 0.62)' : 'rgba(142, 244, 255, 0.16)';
      const dash = active ? null : [3, 3];
      strokeCircle(VAULT.x, VAULT.z, VAULT.r, fill, stroke, active ? 1.5 : 1, dash);
    };
    // Inactive level first, active level on top
    if (inVault) { drawMain(false); drawVault(true); }
    else { drawVault(false); drawMain(true); }
    // Lift shaft connecting Bay and Cryo Vault
    strokeCircle(LIFT.x, LIFT.z, LIFT.r, 'rgba(255, 212, 90, 0.16)', 'rgba(255, 212, 90, 0.75)', 1.2);
  }

  _drawStarshipBlueprint(g, player, yaw, radius, radarR, cx, cy) {
    const playerDeck = ((player.y ?? ORBIT.y) - ORBIT.y) < (DECK.main + DECK.lower) * 0.5 ? 'lower' : 'main';
    const otherDeck = playerDeck === 'main' ? 'lower' : 'main';
    const toPx = (wx, wz) => {
      const p = projectToRadar(wx, wz, player.x, player.z, yaw, radius, radarR);
      return [cx + p.rawX, cy + p.rawY];
    };
    const drawDeck = (deckId, active) => {
      const fill = active ? 'rgba(42, 32, 68, 0.76)' : null;
      const stroke = active ? 'rgba(142, 244, 255, 0.56)' : 'rgba(142, 244, 255, 0.14)';
      const dash = active ? null : [3, 3];
      for (let i = 0; i < ZONES.length; i++) {
        const z = ZONES[i];
        if (z.deck !== deckId) continue;
        const { x0, x1, z0, z1 } = z.bounds;
        const corners = [
          toPx(ORBIT.x + x0, ORBIT.z + z0),
          toPx(ORBIT.x + x1, ORBIT.z + z0),
          toPx(ORBIT.x + x1, ORBIT.z + z1),
          toPx(ORBIT.x + x0, ORBIT.z + z1),
        ];
        g.save();
        if (dash) g.setLineDash(dash);
        g.beginPath();
        g.moveTo(corners[0][0], corners[0][1]);
        for (let k = 1; k < 4; k++) g.lineTo(corners[k][0], corners[k][1]);
        g.closePath();
        if (fill) {
          const isStair = z.id === 'stairwell' || z.id === 'stairLower';
          g.fillStyle = isStair ? 'rgba(255, 212, 90, 0.16)' : fill;
          g.fill();
        }
        g.strokeStyle = stroke;
        g.lineWidth = active ? 1.35 : 0.9;
        g.stroke();
        g.restore();

        if (active && z.doors?.length) {
          g.save();
          g.strokeStyle = 'rgba(14, 11, 26, 0.85)';
          g.lineWidth = 2.6;
          for (let d = 0; d < z.doors.length; d++) {
            const dr = z.doors[d];
            const [ax, ay] = toPx(ORBIT.x + dr.x0, ORBIT.z + dr.z0);
            const [bx, by] = toPx(ORBIT.x + dr.x1, ORBIT.z + dr.z1);
            g.beginPath();
            g.moveTo(ax, ay);
            g.lineTo(bx, by);
            g.stroke();
          }
          g.restore();
        }
      }
    };
    drawDeck(otherDeck, false);
    drawDeck(playerDeck, true);
  }

  _drawElevationCaret(g, px, py, dir, color = '#fff7d6') {
    if (!dir) return;
    g.save();
    g.fillStyle = color;
    g.beginPath();
    if (dir > 0) {
      g.moveTo(px, py - 9.2);
      g.lineTo(px + 3, py - 5.8);
      g.lineTo(px - 3, py - 5.8);
    } else {
      g.moveTo(px, py + 9.2);
      g.lineTo(px + 3, py + 5.8);
      g.lineTo(px - 3, py + 5.8);
    }
    g.closePath();
    g.fill();
    g.restore();
  }

  draw(frame) {
    if (!this.ctx || !frame?.player) return;
    const context = frame.context || 'surface';
    const mode = frame.mode || 'recon';
    const driving = Boolean(frame.driving);
    const radius = resolveMinimapRadius(mode, driving, context);
    if (radius <= 0) {
      this.setVisible(false);
      return;
    }

    const {
      player, yaw = 0, rover, speeder, shuttle, wingman, companion, colossus, convoy, lootDrops,
      encounters, wardens, patrols, operationPerimeter, dispatchTarget,
      baseItems, worldEvent, pinnedTarget, goalTarget, goalRoute: frameGoalRoute,
      stationPad = null, allies = null, spaceTargets = null, now = 0,
    } = frame;

    this._syncGoalReadout(goalTarget, pinnedTarget, player, context);

    const dpr = this._syncBackingSize();
    const reducedMotion = prefersReducedMotion();
    const sig = this._frameSignature(frame, radius, reducedMotion);
    const badgeLabel = this._badgeText(context, mode, driving, radius, player);
    if (this.badge && badgeLabel !== this._lastBadge) {
      this.badge.textContent = badgeLabel;
      this._lastBadge = badgeLabel;
    }
    const ready = context !== 'surface' || Boolean(this.relief) || !this.outside;
    if (ready && sig === this._lastSig) return;
    this._lastSig = sig;

    if (context === 'surface' && !this.relief && this.outside) {
      this.relief = paintReliefCanvas(this.outside, this.ground);
    }

    const pinnedRoute = context === 'surface' ? this._ensureRoute(player, pinnedTarget) : null;
    let activeGoalRoute = null;
    if (goalTarget && Number.isFinite(goalTarget.x) && Number.isFinite(goalTarget.z)) {
      if (frameGoalRoute?.length >= 2) {
        activeGoalRoute = frameGoalRoute;
      } else if (context === 'surface') {
        activeGoalRoute = this._ensureGoalRoute(player, goalTarget);
      } else {
        activeGoalRoute = [{ x: player.x, z: player.z }, { x: goalTarget.x, z: goalTarget.z }];
      }
    }

    const g = this.ctx;
    const size = MINIMAP_SIZE;
    const cx = size * 0.5;
    const cy = size * 0.5;
    const radarR = cx - 9;
    const pulse = reducedMotion ? 0.5 : (0.5 + 0.5 * Math.sin(now * 0.008));

    g.save();
    g.scale(dpr, dpr);
    g.clearRect(0, 0, size, size);

    // Clipped circular radar viewport
    g.save();
    g.beginPath();
    g.arc(cx, cy, radarR, 0, Math.PI * 2);
    g.clip();

    // Backdrop fill per realm
    g.fillStyle = (context === 'eva' || context === 'space') ? '#0f0d1f' : '#1b152b';
    g.fillRect(0, 0, size, size);

    const drawDot = (wx, wz, r, fill, stroke = '#17111f', lw = 1.3) => {
      const p = projectToRadar(wx, wz, player.x, player.z, yaw, radius, radarR - 3);
      if (p.clamped) return null;
      const px = cx + p.x;
      const py = cy + p.y;
      g.beginPath();
      g.arc(px, py, r, 0, Math.PI * 2);
      g.fillStyle = fill;
      g.fill();
      if (stroke) {
        g.strokeStyle = stroke;
        g.lineWidth = lw;
        g.stroke();
      }
      return { px, py, p };
    };

    const drawDiamond = (wx, wz, r, fill, stroke = '#17111f', lw = 1.4) => {
      const p = projectToRadar(wx, wz, player.x, player.z, yaw, radius, radarR - 3);
      if (p.clamped) return null;
      const px = cx + p.x;
      const py = cy + p.y;
      g.save();
      g.translate(px, py);
      g.rotate(Math.PI / 4);
      g.fillStyle = fill;
      g.strokeStyle = stroke;
      g.lineWidth = lw;
      g.fillRect(-r, -r, r * 2, r * 2);
      g.strokeRect(-r, -r, r * 2, r * 2);
      g.restore();
      return { px, py, p };
    };

    const drawRoutePolyline = (pts, strokeColor, lineWidth, dash, dashOffset = 0, casingWidth = lineWidth + 2) => {
      if (!pts || pts.length < 2) return;
      g.save();
      g.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const pt = projectToRadar(pts[i].x, pts[i].z, player.x, player.z, yaw, radius, radarR);
        const px = cx + pt.rawX;
        const py = cy + pt.rawY;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.lineWidth = casingWidth;
      g.strokeStyle = 'rgba(14, 11, 26, 0.84)';
      g.stroke();
      g.setLineDash(dash);
      if (dashOffset && 'lineDashOffset' in g) g.lineDashOffset = dashOffset;
      g.lineWidth = lineWidth;
      g.strokeStyle = strokeColor;
      g.stroke();
      g.restore();
    };

    if (context === 'surface') {
      // Shared baked relief terrain, rotated heading-up and centered on player
      if (this.relief) {
        const worldSpan = MAP_VIEW.half * 2;
        const pxPerMeter = radarR / radius;
        const drawSize = worldSpan * pxPerMeter;
        const uPlayer = (player.x - (MAP_VIEW.x - MAP_VIEW.half)) / worldSpan;
        const vPlayer = (player.z - (MAP_VIEW.z - MAP_VIEW.half)) / worldSpan;
        g.save();
        g.translate(cx, cy);
        g.rotate(yaw);
        g.imageSmoothingEnabled = true;
        g.drawImage(this.relief, -uPlayer * drawSize, -vPlayer * drawSize, drawSize, drawSize);
        g.restore();
      }

      // Subtle radar tint & range rings
      g.fillStyle = 'rgba(14, 11, 26, 0.24)';
      g.fillRect(0, 0, size, size);

      g.strokeStyle = 'rgba(142, 244, 255, 0.18)';
      g.lineWidth = 1;
      g.beginPath();
      g.arc(cx, cy, radarR * 0.5, 0, Math.PI * 2);
      g.stroke();

      g.strokeStyle = 'rgba(142, 244, 255, 0.12)';
      g.beginPath();
      g.moveTo(cx - radarR, cy); g.lineTo(cx + radarR, cy);
      g.moveTo(cx, cy - radarR); g.lineTo(cx, cy + radarR);
      g.stroke();
    } else if (context === 'station') {
      g.strokeStyle = 'rgba(142, 244, 255, 0.1)';
      g.lineWidth = 1;
      g.beginPath();
      g.arc(cx, cy, radarR * 0.5, 0, Math.PI * 2);
      g.stroke();
      this._drawStationBlueprint(g, player, yaw, radius, radarR, cx, cy, stationPad);
    } else if (context === 'starship') {
      g.strokeStyle = 'rgba(142, 244, 255, 0.1)';
      g.lineWidth = 1;
      g.beginPath();
      g.arc(cx, cy, radarR * 0.5, 0, Math.PI * 2);
      g.stroke();
      this._drawStarshipBlueprint(g, player, yaw, radius, radarR, cx, cy);
    } else {
      // EVA / Space orbital radar grid
      g.strokeStyle = 'rgba(142, 244, 255, 0.16)';
      g.lineWidth = 1;
      g.beginPath();
      g.arc(cx, cy, radarR * 0.33, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(cx, cy, radarR * 0.66, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = 'rgba(142, 244, 255, 0.1)';
      g.beginPath();
      g.moveTo(cx - radarR, cy); g.lineTo(cx + radarR, cy);
      g.moveTo(cx, cy - radarR); g.lineTo(cx, cy + radarR);
      g.stroke();

      if (context === 'eva') {
        const toPx = (wx, wz) => {
          const p = projectToRadar(wx, wz, player.x, player.z, yaw, radius, radarR);
          return [cx + p.rawX, cy + p.rawY];
        };
        const corners = [
          toPx(ORBIT.x - 20.5, ORBIT.z - 5.2),
          toPx(ORBIT.x + 26, ORBIT.z - 5.2),
          toPx(ORBIT.x + 26, ORBIT.z + 21),
          toPx(ORBIT.x - 20.5, ORBIT.z + 21),
        ];
        g.save();
        g.beginPath();
        g.moveTo(corners[0][0], corners[0][1]);
        for (let i = 1; i < 4; i++) g.lineTo(corners[i][0], corners[i][1]);
        g.closePath();
        g.fillStyle = 'rgba(42, 32, 68, 0.65)';
        g.fill();
        g.strokeStyle = 'rgba(142, 244, 255, 0.56)';
        g.lineWidth = 1.4;
        g.stroke();
        g.restore();
      }
    }

    const pinMatchesGoal = Boolean(
      pinnedTarget && goalTarget
      && Math.hypot(pinnedTarget.x - goalTarget.x, pinnedTarget.z - goalTarget.z) < 4,
    );

    // Smoothed cyan route polyline to custom pinned surface target (if distinct from goal)
    if (pinnedRoute && pinnedRoute.length >= 2 && !pinMatchesGoal) {
      drawRoutePolyline(pinnedRoute, '#7fffe0', 2, [5, 4], 0, 4);
    }

    if (context === 'surface') {
      // Serath Sky-Rail energy lines
      if (SKY_RAIL_LINES?.length) {
        for (let li = 0; li < SKY_RAIL_LINES.length; li++) {
          const rail = SKY_RAIL_LINES[li];
          g.save();
          g.beginPath();
          for (let ai = 0; ai < rail.anchors.length; ai++) {
            const [ax, az] = rail.anchors[ai];
            const pt = projectToRadar(ax, az, player.x, player.z, yaw, radius, radarR);
            const px = cx + pt.rawX;
            const py = cy + pt.rawY;
            if (ai === 0) g.moveTo(px, py);
            else g.lineTo(px, py);
          }
          g.lineWidth = 1.6;
          g.strokeStyle = rail.color;
          g.globalAlpha = 0.52;
          g.stroke();
          g.restore();
        }
      }

      // Active Operation perimeter ring
      if (operationPerimeter && Number.isFinite(operationPerimeter.x) && Number.isFinite(operationPerimeter.z)) {
        const p = projectToRadar(operationPerimeter.x, operationPerimeter.z, player.x, player.z, yaw, radius, radarR);
        const pxPerMeter = radarR / radius;
        const ringPx = Math.max(6, (operationPerimeter.radius || 28) * pxPerMeter);
        g.save();
        g.beginPath();
        g.arc(cx + p.rawX, cy + p.rawY, ringPx, 0, Math.PI * 2);
        g.fillStyle = 'rgba(255, 198, 92, 0.14)';
        g.fill();
        g.strokeStyle = '#ffd266';
        g.lineWidth = 1.4;
        g.setLineDash([4, 3]);
        g.stroke();
        g.restore();
      }
    } else if (context === 'station' || context === 'starship') {
      if (allies?.length) {
        for (let i = 0; i < allies.length; i++) {
          const al = allies[i];
          if (!al || !Number.isFinite(al.x) || !Number.isFinite(al.z)) continue;
          drawDot(al.x, al.z, 2.8, '#8ef4ff', '#121c2e', 1.2);
        }
      }
    } else if (spaceTargets?.length) {
      for (let i = 0; i < spaceTargets.length; i++) {
        const st = spaceTargets[i];
        if (!st || !Number.isFinite(st.x) || !Number.isFinite(st.z)) continue;
        const col = st.hostile ? '#ff4558' : '#7ef6ff';
        const hit = st.hostile
          ? drawDiamond(st.x, st.z, 3.2, col, '#1e0b14', 1.2)
          : drawDot(st.x, st.z, 2.9, col, '#121c2e', 1.2);
        if (hit && Number.isFinite(st.y) && Number.isFinite(player.y)) {
          const dir = elevationDir(st.y, player.y, 15);
          if (dir) this._drawElevationCaret(g, hit.px, hit.py, dir, col);
        }
      }
    }

    if (context === 'surface') {

    // Deployed base structures (turrets, habs, beacons, reactors, pads)
    if (baseItems?.length) {
      for (let i = 0; i < baseItems.length; i++) {
        const b = baseItems[i];
        if (!b?.pos) continue;
        if (b.kind === 'turret') {
          const p = projectToRadar(b.pos.x, b.pos.z, player.x, player.z, yaw, radius, radarR - 3);
          if (!p.clamped) {
            const px = cx + p.x;
            const py = cy + p.y;
            g.fillStyle = '#7fffe0';
            g.strokeStyle = '#17111f';
            g.lineWidth = 1.2;
            g.beginPath();
            g.moveTo(px, py - 4);
            g.lineTo(px + 3.6, py + 3);
            g.lineTo(px - 3.6, py + 3);
            g.closePath();
            g.fill();
            g.stroke();
          }
        } else if (b.kind === 'hab' || b.kind === 'beacon' || b.kind === 'reactor' || b.kind === 'pad' || b.kind === 'teleporter' || b.kind === 'silo' || b.kind === 'relay') {
          const col = b.kind === 'teleporter' ? '#d49bff' : b.kind === 'silo' ? '#ffe078' : b.kind === 'relay' ? '#64f0ff' : b.kind === 'beacon' ? '#7ef6ff' : b.kind === 'reactor' ? '#ffd266' : '#8ff0da';
          drawDiamond(b.pos.x, b.pos.z, b.kind === 'teleporter' ? 3.5 : 2.8, col);
        }
      }
    }

    // Vehicles: Rover, Zephyr-9, Ibis-7
    if (rover) drawDot(rover.x, rover.z, 3.6, '#ff8a6a');
    if (speeder) drawDot(speeder.x, speeder.z, 3.4, '#7ef6ff');
    if (shuttle && shuttle.y < 300) drawDot(shuttle.x, shuttle.z, 4, '#7fe3c8');

    // PIP-1 Wingman & Bonded Meadow Glimmer Companion
    if (wingman?.active && wingman.pos) {
      drawDiamond(wingman.pos.x, wingman.pos.z, 2.8, '#8ef4ff', '#121c2e', 1.2);
    }
    if (companion?.active && companion.pos) {
      const cCol = companion.variant === 'cyan' ? '#7ef6ff' : companion.variant === 'violet' ? '#d49bff' : '#ffd25e';
      drawDot(companion.pos.x, companion.pos.z, 3.1, cCol, '#ffffff', 1.1);
    }

    // Roaming First-Choir Siege Colossus World Boss
    if (colossus?.alive && colossus.pos) {
      const cp = projectToRadar(colossus.pos.x, colossus.pos.z, player.x, player.z, yaw, radius, radarR - 5);
      if (!cp.clamped || colossus.engaged || cp.distMeters < radius * 1.9) {
        const px = cx + cp.x;
        const py = cy + cp.y;
        g.save();
        g.fillStyle = colossus.kneeling ? '#ffe488' : '#ff4b66';
        g.strokeStyle = '#ffffff';
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(px, py - 5.4);
        g.lineTo(px + 5.4, py);
        g.lineTo(px, py + 5.4);
        g.lineTo(px - 5.4, py);
        g.closePath();
        g.fill();
        g.stroke();
        g.beginPath();
        g.arc(px, py, 7.2 + pulse * 3.8, 0, Math.PI * 2);
        g.strokeStyle = colossus.kneeling ? 'rgba(255, 228, 136, 0.78)' : 'rgba(255, 75, 102, 0.72)';
        g.lineWidth = 1.3;
        g.stroke();
        g.restore();
      }
    }

    // Volatile Plasma Barrels
    if (encounters?.barrels?.length) {
      for (let i = 0; i < encounters.barrels.length; i++) {
        const b = encounters.barrels[i];
        if (!b || !b.active || !b.pos) continue;
        drawDot(b.pos.x, b.pos.z, 2.5, '#ff9852', '#2b1208', 1.1);
      }
    }

    // Vault Wardens & Sovereign Overlord
    if (wardens?.members?.length) {
      for (let i = 0; i < wardens.members.length; i++) {
        const w = wardens.members[i];
        if (!w || w.dead || !w.pos) continue;
        if (w.boss) {
          const hit = drawDiamond(w.pos.x, w.pos.z, 4.4, '#ffd97a', '#ff3d4a', 1.8);
          if (hit) {
            g.beginPath();
            g.arc(hit.px, hit.py, 7.5, 0, Math.PI * 2);
            g.strokeStyle = 'rgba(255, 217, 122, 0.65)';
            g.lineWidth = 1.2;
            g.stroke();
          }
        } else {
          drawDiamond(w.pos.x, w.pos.z, 3.1, '#ff7a5a', '#1d1018', 1.2);
        }
      }
    }

    // Phase Rifts, Aether Sky-Islands & First Choir Vault Sanctuaries
    for (let i = 0; i < PHASE_RIFT_SITES.length; i++) {
      const rf = PHASE_RIFT_SITES[i];
      drawDiamond(rf.x, rf.z, 2.5, rf.color, '#17111f', 1.1);
    }
    for (let i = 0; i < SKY_ISLAND_SITES.length; i++) {
      const isl = SKY_ISLAND_SITES[i];
      const hit = drawDiamond(isl.x, isl.z, 3.0, isl.color, '#ffffff', 1.1);
      if (hit && (isl.alt ?? 28) > (player.y ?? 0) + 10) {
        // Elevation chevron (^): floating Aether Sky-Island sits high above player
        g.fillStyle = '#ffffff';
        g.beginPath();
        g.moveTo(hit.px, hit.py - 7.2);
        g.lineTo(hit.px + 2.6, hit.py - 4.2);
        g.lineTo(hit.px - 2.6, hit.py - 4.2);
        g.closePath();
        g.fill();
      }
    }
    for (let i = 0; i < CHOIR_VAULT_SITES.length; i++) {
      const cv = CHOIR_VAULT_SITES[i];
      drawDiamond(cv.x, cv.z, 3.2, cv.color, '#ffe488', 1.2);
    }
    for (let i = 0; i < PHASE_SANCTUM_SITES.length; i++) {
      const ps = PHASE_SANCTUM_SITES[i];
      drawDiamond(ps.x, ps.z, 3.3, ps.color, '#ffffff', 1.2);
    }
    drawDiamond(CRUCIBLE_SITE.x, CRUCIBLE_SITE.z, 3.8, CRUCIBLE_SITE.color, '#7ef6ff', 1.35);

    // Roaming Armored Sentinel Cargo Convoy
    if (convoy?.alive && convoy.pos) {
      const hit = drawDiamond(convoy.pos.x, convoy.pos.z, 4.1, '#ffd452', '#ff4c6b', 1.5);
      if (hit) {
        g.beginPath();
        g.arc(hit.px, hit.py, 5.5 + pulse * 3.0, 0, Math.PI * 2);
        g.strokeStyle = 'rgba(255, 212, 82, 0.72)';
        g.lineWidth = 1.3;
        g.stroke();
      }
    }

    // Active 3D Lootsplosion Pillars (Rare/Relic/Mythic drops)
    if (lootDrops?.length) {
      for (let i = 0; i < lootDrops.length; i++) {
        const ld = lootDrops[i];
        if (!ld?.active || !ld.pos) continue;
        drawDot(ld.pos.x, ld.pos.z, ld.rarity?.id === 'mythic' ? 3.4 : 2.3, ld.rarity?.color || '#7ef6ff', '#141024', 1.0);
      }
    }

    // Active Spatial Field Dispatch marker
    if (dispatchTarget && Number.isFinite(dispatchTarget.x) && Number.isFinite(dispatchTarget.z)) {
      const hit = drawDiamond(dispatchTarget.x, dispatchTarget.z, 3.6, '#7fffe0', '#ffffff', 1.3);
      if (hit) {
        g.beginPath();
        g.arc(hit.px, hit.py, 5.5 + pulse * 3.0, 0, Math.PI * 2);
        g.strokeStyle = 'rgba(127, 255, 224, 0.65)';
        g.lineWidth = 1.2;
        g.stroke();
      }
    }

    // Roaming Aerial Sentinel Patrol Drones & Searchlight Cones
    if (patrols?.length) {
      const pxPerMeter = radarR / radius;
      for (let i = 0; i < patrols.length; i++) {
        const pt = patrols[i];
        if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.z)) continue;
        const dp = projectToRadar(pt.x, pt.z, player.x, player.z, yaw, radius, radarR - 3);
        if (dp.clamped) continue;
        const dx = cx + dp.x;
        const dy = cy + dp.y;
        const pCol = pt.state === 'alerted' ? '#ff3d54'
          : pt.state === 'suspicious' ? '#ffba42'
            : pt.blind ? '#9c7fd4' : '#6ce8ff';
        if (!pt.blind && Number.isFinite(pt.coneX) && Number.isFinite(pt.coneZ)) {
          const cp = projectToRadar(pt.coneX, pt.coneZ, player.x, player.z, yaw, radius, radarR);
          const ccx = cx + cp.rawX;
          const ccy = cy + cp.rawY;
          const cr = Math.max(3.5, (pt.coneRadius || 8) * pxPerMeter);
          const vx = ccx - dx, vy = ccy - dy;
          const vlen = Math.hypot(vx, vy) || 1;
          const nx = -vy / vlen, ny = vx / vlen;
          g.save();
          g.fillStyle = pt.state === 'alerted' ? 'rgba(255,61,84,0.32)'
            : pt.state === 'suspicious' ? 'rgba(255,186,66,0.28)'
              : 'rgba(108,232,255,0.20)';
          g.beginPath();
          g.moveTo(dx, dy);
          g.lineTo(ccx + nx * cr, ccy + ny * cr);
          g.arc(ccx, ccy, cr, Math.atan2(ny, nx), Math.atan2(-ny, -nx), false);
          g.closePath();
          g.fill();
          g.restore();
        }
        drawDot(pt.x, pt.z, 3.0, pCol, '#141024', 1.2);
      }
    }

    // Active Frontier Raiders (pulsing ring when charge > 0, magenta when Neural-Hijacked!)
    if (encounters?.foes?.length) {
      for (let i = 0; i < encounters.foes.length; i++) {
        const f = encounters.foes[i];
        if (!f || f.dead || !f.pos) continue;
        const fill = (f.hijackT || 0) > 0 ? '#f29eff' : '#ff4558';
        const hit = drawDot(f.pos.x, f.pos.z, 3.3, fill, '#1e0b14', 1.2);
        if (hit && f.charge > 0 && !(f.hijackT > 0)) {
          const ringR = 5.5 + pulse * 4.5;
          g.beginPath();
          g.arc(hit.px, hit.py, ringR, 0, Math.PI * 2);
          g.strokeStyle = `rgba(255, 86, 108, ${0.4 + (1 - pulse) * 0.55})`;
          g.lineWidth = 1.6;
          g.stroke();
        }
      }
    }

    // Active World Event
    if (worldEvent?.pos) {
      const evColor = worldEvent.kind === 'geode' ? '#ff9852' : '#7ef6ff';
      const hit = drawDot(worldEvent.pos.x, worldEvent.pos.z, 4, evColor, '#ffffff', 1.4);
      if (hit) {
        g.beginPath();
        g.arc(hit.px, hit.py, 6 + pulse * 3.5, 0, Math.PI * 2);
        g.strokeStyle = evColor;
        g.globalAlpha = 0.35 + (1 - pulse) * 0.45;
        g.lineWidth = 1.3;
        g.stroke();
        g.globalAlpha = 1;
      }
    }

    } // end surface entities

    // Pinned objective / landmark / trail stop (clamped to rim with arrow if out of range)
    if (pinnedTarget && !pinMatchesGoal && Number.isFinite(pinnedTarget.x) && Number.isFinite(pinnedTarget.z)) {
      const p = projectToRadar(pinnedTarget.x, pinnedTarget.z, player.x, player.z, yaw, radius, radarR - 5);
      const px = cx + p.x;
      const py = cy + p.y;
      if (p.clamped) {
        g.save();
        g.translate(px, py);
        g.rotate(p.angle + Math.PI * 0.5);
        g.fillStyle = '#7fffe0';
        g.strokeStyle = '#141024';
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(0, -6.5);
        g.lineTo(4.6, 4.5);
        g.lineTo(0, 2);
        g.lineTo(-4.6, 4.5);
        g.closePath();
        g.fill();
        g.stroke();
        g.restore();
      } else {
        drawDiamond(pinnedTarget.x, pinnedTarget.z, 4.2, '#7fffe0', '#141024', 1.6);
      }
    }

    // Borderlands 4-style gold goal breadcrumb trail & objective marker
    if (activeGoalRoute && activeGoalRoute.length >= 2) {
      drawRoutePolyline(activeGoalRoute, '#ffd45a', 2.4, [6, 4], 0, 4.6);
    }
    if (goalTarget && Number.isFinite(goalTarget.x) && Number.isFinite(goalTarget.z)) {
      const p = projectToRadar(goalTarget.x, goalTarget.z, player.x, player.z, yaw, radius, radarR - 5);
      const px = cx + p.x;
      const py = cy + p.y;
      const elevThreshold = (context === 'station' || context === 'starship') ? 2.5 : context === 'surface' ? 6 : 15;
      const elev = elevationDir(goalTarget.y, player.y, elevThreshold);
      if (p.clamped) {
        g.save();
        g.translate(px, py);
        g.rotate(p.angle + Math.PI * 0.5);
        g.fillStyle = '#ffd45a';
        g.strokeStyle = '#141024';
        g.lineWidth = 1.7;
        g.beginPath();
        g.moveTo(0, -7.2);
        g.lineTo(5.2, 4.8);
        g.lineTo(0, 2.2);
        g.lineTo(-5.2, 4.8);
        g.closePath();
        g.fill();
        g.stroke();
        g.restore();
      } else {
        g.save();
        g.beginPath();
        g.arc(px, py, 7.5, 0, Math.PI * 2);
        g.strokeStyle = 'rgba(255, 212, 90, 0.58)';
        g.lineWidth = 1.5;
        g.stroke();
        g.restore();
        drawDiamond(goalTarget.x, goalTarget.z, 4.6, '#ffd45a', '#141024', 1.6);
        g.beginPath();
        g.arc(px, py, 1.5, 0, Math.PI * 2);
        g.fillStyle = '#fff7d6';
        g.fill();
      }
      if (elev) this._drawElevationCaret(g, px, py, elev, '#ffd45a');
    }

    // Center player chevron (always heading-up)
    g.save();
    g.translate(cx, cy);
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#141024';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, -7.5);
    g.lineTo(5.2, 5.5);
    g.lineTo(0, 2.5);
    g.lineTo(-5.2, 5.5);
    g.closePath();
    g.stroke();
    g.fill();
    g.restore();

    g.restore(); // end circular clip

    // Outer beveled radar ring
    g.beginPath();
    g.arc(cx, cy, radarR + 1, 0, Math.PI * 2);
    g.strokeStyle = 'rgba(142, 244, 255, 0.45)';
    g.lineWidth = 1.8;
    g.stroke();

    // North caret ('N') on the outer rim
    const nx = cx + Math.sin(yaw) * (radarR + 1);
    const ny = cy - Math.cos(yaw) * (radarR + 1);
    g.beginPath();
    g.arc(nx, ny, 7.2, 0, Math.PI * 2);
    g.fillStyle = '#141024';
    g.fill();
    g.strokeStyle = 'rgba(142, 244, 255, 0.72)';
    g.lineWidth = 1.2;
    g.stroke();
    g.font = '700 9px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#8ef4ff';
    g.fillText('N', nx, ny + 0.5);

    g.restore();
  }
}
