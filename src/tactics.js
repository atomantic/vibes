// Pure tactical squad coordinator for Frontier Raiders. No three.js dependency.
// Handles cover candidate generation & scoring, single-owner cover reservation
// (`coverUsed`), coordinated `suppress` / `flank-left` / `flank-right` role
// assignment, and an explicit simultaneous attacker budget.

export const DEFAULT_MAX_ATTACKERS = 2;
const MIN_COVER_HEIGHT = 0.85;
const MIN_SLOT_GAP = 2.0;
export const FLUSH_LOS_SECONDS = 4.0;
export const SMOKE_DURATION = 6.0;
export const SMOKE_RADIUS = 4.5;
export const SMOKE_COOLDOWN = 11.0;

export const OPTIMAL_BANDS = {
  jackal: { min: 4.5, ideal: 8.0, max: 14.0, role: 'flank', pad: 1.05 },
  stalker: { min: 5.0, ideal: 9.5, max: 16.0, role: 'flank', pad: 1.2 },
  goliath: { min: 14.0, ideal: 20.0, max: 30.0, role: 'suppress', pad: 1.55 },
};

const DEFAULT_BAND = OPTIMAL_BANDS.jackal;
const MAX_OBSTACLE_SPAN = 28;
const MAX_OBSTACLE_RADIUS = 16;

function xzDist(ax, az, bx, bz) {
  return Math.hypot(bx - ax, bz - az);
}

function isUsableCover(o, minHeight = MIN_COVER_HEIGHT) {
  if (!o || o.active === false || o.vehicleOnly || o.wildlife || o.frame) return false;
  if (o.zone !== undefined && o.zone !== 'outdoors') return false;
  const y0 = o.y0 ?? 0;
  const y1 = o.y1 ?? 0;
  if (y1 - y0 < minHeight) return false;
  if (o.r !== undefined) return o.r >= 0.45 && o.r <= MAX_OBSTACLE_RADIUS;
  if (o.x0 !== undefined && o.x1 !== undefined && o.z0 !== undefined && o.z1 !== undefined) {
    const w = Math.abs(o.x1 - o.x0);
    const d = Math.abs(o.z1 - o.z0);
    return Math.max(w, d) >= 0.7 && Math.max(w, d) <= MAX_OBSTACLE_SPAN;
  }
  return false;
}

// Horizontal segment-vs-AABB/circle slab test matching cover.js vertical bounds.
function segmentHitsObstacle(o, ax, ay, az, bx, by, bz, minHeight) {
  if (!isUsableCover(o, minHeight)) return false;
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const y0 = o.y0 ?? -Infinity;
  const y1 = o.y1 ?? Infinity;

  let lo = 0;
  let hi = 1;
  const clip = (p, v, min, max) => {
    if (Math.abs(v) < 1e-9) return p >= min && p <= max;
    const t0 = (min - p) / v;
    const t1 = (max - p) / v;
    lo = Math.max(lo, Math.min(t0, t1));
    hi = Math.min(hi, Math.max(t0, t1));
    return hi >= lo;
  };

  const pad = 0.08;
  if (!clip(ay, dy, y0 - pad, y1 + pad)) return false;

  if (o.r !== undefined) {
    const r = o.r + pad;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-9) {
      return (ax - o.x) ** 2 + (az - o.z) ** 2 <= r * r;
    }
    const fx = ax - o.x;
    const fz = az - o.z;
    const b = fx * dx + fz * dz;
    const c = fx * fx + fz * fz - r * r;
    if (c <= 0) return true;
    const disc = b * b - lenSq * c;
    if (disc < 0) return false;
    const t = (-b - Math.sqrt(disc)) / lenSq;
    return t >= lo && t <= hi;
  }

  const x0 = Math.min(o.x0, o.x1) - pad;
  const x1 = Math.max(o.x0, o.x1) + pad;
  const z0 = Math.min(o.z0, o.z1) - pad;
  const z1 = Math.max(o.z0, o.z1) + pad;
  if (!clip(ax, dx, x0, x1) || !clip(az, dz, z0, z1)) return false;
  if (!o.span) return true;

  const segLen = Math.hypot(dx, dz) || 1;
  const step = Math.min(0.15, 0.25 / segLen);
  for (let t = lo; t <= hi + 1e-6; t += Math.max(step, 0.02)) {
    const u = Math.min(hi, t);
    const px = ax + dx * u;
    const pz = az + dz * u;
    const py = ay + dy * u;
    const sp = o.span(px, pz, pad);
    if (sp && py >= (sp.y0 ?? y0) - pad && py <= (sp.y1 ?? y1) + pad) return true;
  }
  return false;
}

export function blocksLOS(from, to, obstacles = [], { minHeight = MIN_COVER_HEIGHT, eyeHeight = 1.05 } = {}) {
  if (!from || !to || !obstacles?.length) return false;
  const ax = from.x;
  const ay = (from.y ?? 0) + eyeHeight;
  const az = from.z;
  const bx = to.x;
  const by = (to.y ?? 0) + eyeHeight;
  const bz = to.z;
  for (let i = 0; i < obstacles.length; i++) {
    if (segmentHitsObstacle(obstacles[i], ax, ay, az, bx, by, bz, minHeight)) return true;
  }
  return false;
}

function obstacleCenterAndExtent(o, ux, uz) {
  if (o.r !== undefined) {
    return { cx: o.x, cz: o.z, standoff: o.r, width: o.r * 2, rx: -uz, rz: ux };
  }
  const cx = o.barricade?.pos?.x ?? (o.x0 + o.x1) * 0.5;
  const cz = o.barricade?.pos?.z ?? (o.z0 + o.z1) * 0.5;
  if (o.barricade && Number.isFinite(o.barricade.yaw)) {
    const cos = Math.cos(o.barricade.yaw);
    const sin = Math.sin(o.barricade.yaw);
    const hw = o.barricade.hw ?? 1.6;
    const hd = o.barricade.hd ?? 0.34;
    const standoff = Math.abs(ux * cos - uz * sin) * hw + Math.abs(ux * sin + uz * cos) * hd;
    return { cx, cz, standoff, width: hw * 2, rx: cos, rz: -sin };
  }
  const hw = Math.abs(o.x1 - o.x0) * 0.5;
  const hd = Math.abs(o.z1 - o.z0) * 0.5;
  const standoff = Math.abs(ux) * hw + Math.abs(uz) * hd;
  const wideX = hw >= hd;
  return {
    cx,
    cz,
    standoff,
    width: Math.max(hw, hd) * 2,
    rx: wideX ? 1 : 0,
    rz: wideX ? 0 : 1,
  };
}

export function generateCoverCandidates(obstacles = [], anchor, {
  maxDist = 42,
  pad = 1.2,
  minHeight = MIN_COVER_HEIGHT,
  isClear = null,
  ground = null,
} = {}) {
  const out = [];
  if (!anchor || !obstacles?.length) return out;

  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i];
    if (!isUsableCover(o, minHeight)) continue;
    const approxX = o.r !== undefined ? o.x : (o.barricade?.pos?.x ?? (o.x0 + o.x1) * 0.5);
    const approxZ = o.r !== undefined ? o.z : (o.barricade?.pos?.z ?? (o.z0 + o.z1) * 0.5);
    const dx = approxX - anchor.x;
    const dz = approxZ - anchor.z;
    const centerDist = Math.hypot(dx, dz);
    if (centerDist < 1.5 || centerDist > maxDist) continue;

    const ux = dx / centerDist;
    const uz = dz / centerDist;
    const { cx, cz, standoff, width, rx, rz } = obstacleCenterAndExtent(o, ux, uz);
    const obsKey = o.id ?? o.barricade?.id ?? `obs-${i}`;
    const coverHeight = (o.y1 ?? 0) - (o.y0 ?? 0);
    const isBarricade = Boolean(o.barricade);
    const hpFrac = isBarricade && o.barricade.maxHp > 0
      ? Math.max(0, Math.min(1, o.barricade.hp / o.barricade.maxHp))
      : 1;

    const tryAdd = (suffix, sx, sz) => {
      if (isClear && !isClear(sx, sz)) return;
      const distToAnchor = xzDist(anchor.x, anchor.z, sx, sz);
      if (distToAnchor < 2.2 || distToAnchor > maxDist + 4) return;
      const sy = ground ? ground(sx, sz) : (o.y0 ?? anchor.y ?? 0);
      out.push({
        slotId: `${obsKey}:${suffix}`,
        obstacle: o,
        x: sx,
        y: sy,
        z: sz,
        coverHeight,
        distToAnchor,
        isBarricade,
        hpFrac,
      });
    };

    const distOut = standoff + pad;
    const rearX = cx + ux * distOut;
    const rearZ = cz + uz * distOut;
    tryAdd('rear', rearX, rearZ);

    // Only wide hard cover (width >= 5 m) exposes separate side slots so a
    // single standard rock or barricade stays strictly single-occupant.
    if (width >= 5.0) {
      const edge = Math.max(MIN_SLOT_GAP, width * 0.36);
      tryAdd('left', rearX - rx * edge, rearZ - rz * edge);
      tryAdd('right', rearX + rx * edge, rearZ + rz * edge);
    }
  }
  return out;
}

export function scoreCoverSpot(candidate, foe, anchor, {
  band = null,
  flankSide = 0,
  squadAxis = null,
  obstacles = [],
  coverUsed = null,
  reservedSpots = [],
  blocksLos = null,
} = {}) {
  if (!candidate || !foe || !anchor) return -Infinity;
  if (coverUsed?.has(candidate.slotId)) return -Infinity;
  for (let i = 0; i < reservedSpots.length; i++) {
    const r = reservedSpots[i];
    if (xzDist(candidate.x, candidate.z, r.x, r.z) < MIN_SLOT_GAP) return -Infinity;
  }

  const checkLos = blocksLos
    ? blocksLos(candidate, anchor, obstacles)
    : blocksLOS(candidate, anchor, obstacles);
  if (!checkLos) return -Infinity;

  const specBand = band ?? OPTIMAL_BANDS[foe.type] ?? DEFAULT_BAND;
  const d = candidate.distToAnchor;
  let score;
  if (d >= specBand.min && d <= specBand.max) {
    const span = Math.max(1, d < specBand.ideal ? specBand.ideal - specBand.min : specBand.max - specBand.ideal);
    score = 100 - 50 * Math.abs(d - specBand.ideal) / span;
  } else {
    const outside = d < specBand.min ? specBand.min - d : d - specBand.max;
    score = 40 - outside * 6.5;
  }

  if (candidate.isBarricade) score += 28 * (0.5 + 0.5 * candidate.hpFrac);
  if (candidate.coverHeight >= 1.25 && candidate.coverHeight <= 4.5) score += 14;

  const travel = xzDist(foe.pos.x, foe.pos.z, candidate.x, candidate.z);
  score -= travel * 1.4;

  if (squadAxis) {
    const vx = candidate.x - anchor.x;
    const vz = candidate.z - anchor.z;
    const vl = Math.hypot(vx, vz) || 1;
    const nx = vx / vl;
    const nz = vz / vl;
    const along = nx * squadAxis.x + nz * squadAxis.z;
    const sideDot = (nx * -squadAxis.z + nz * squadAxis.x) * (flankSide || 1);
    if (flankSide !== 0) score += sideDot * 42;
    else score += along * 24;
  }

  return score;
}

export function flankSpot(anchor, squadAxis, side = 1, dist = 8.5, { isClear = null, ground = null } = {}) {
  const ax = squadAxis?.x ?? 0;
  const az = squadAxis?.z ?? -1;
  const baseAngle = Math.atan2(az, ax);
  const angles = [1.0, 0.72, 1.32, 0.45];
  for (let i = 0; i < angles.length; i++) {
    const a = baseAngle + (side < 0 ? -angles[i] : angles[i]);
    const sx = anchor.x + Math.cos(a) * dist;
    const sz = anchor.z + Math.sin(a) * dist;
    if (!isClear || isClear(sx, sz)) {
      return { x: sx, y: ground ? ground(sx, sz) : (anchor.y ?? 0), z: sz };
    }
  }
  const fallbackA = baseAngle + (side < 0 ? -0.9 : 0.9);
  const sx = anchor.x + Math.cos(fallbackA) * dist;
  const sz = anchor.z + Math.sin(fallbackA) * dist;
  return { x: sx, y: ground ? ground(sx, sz) : (anchor.y ?? 0), z: sz };
}

export function shouldFlushSmoke({
  losBrokenT = 0,
  flushCooldown = 0,
  hasFlusher = false,
  smokeActive = false,
} = {}) {
  return Boolean(hasFlusher) && !smokeActive && flushCooldown <= 0 && losBrokenT >= FLUSH_LOS_SECONDS;
}

// Pure coordinator: returns tactical assignments, reserved cover slot keys,
// and the capped list of simultaneous attackers without mutating input foes.
export function assignTactics(foes = [], anchor, obstacles = [], {
  maxAttackers = DEFAULT_MAX_ATTACKERS,
  maxCoverDist = 42,
  isClear = null,
  ground = null,
  blocksLos = null,
} = {}) {
  const assignments = new Map();
  const coverUsed = new Set();
  const attackers = [];
  const suppressors = [];
  const flankers = [];

  const living = foes.filter((f) => f && !f.dead);
  if (!living.length || !anchor) {
    return { assignments, coverUsed, attackers, suppressors, flankers };
  }

  let cx = 0;
  let cz = 0;
  for (const f of living) {
    cx += f.pos.x;
    cz += f.pos.z;
  }
  cx /= living.length;
  cz /= living.length;
  const rawAx = cx - anchor.x;
  const rawAz = cz - anchor.z;
  const rawLen = Math.hypot(rawAx, rawAz);
  const squadAxis = rawLen > 0.1
    ? { x: rawAx / rawLen, z: rawAz / rawLen }
    : { x: 0, z: -1 };
  const perpX = -squadAxis.z;
  const perpZ = squadAxis.x;

  // Partition into Goliaths (`suppress`) and Stalkers/Jackals (`flank-left` / `flank-right`).
  const supList = [];
  const flkList = [];
  for (const f of living) {
    if (f.type === 'goliath') supList.push(f);
    else flkList.push(f);
  }

  // Sort flankers laterally relative to squadAxis so left/right roles stay natural
  // and evenly balanced without crossing paths.
  flkList.sort((a, b) => {
    const la = (a.pos.x - anchor.x) * perpX + (a.pos.z - anchor.z) * perpZ;
    const lb = (b.pos.x - anchor.x) * perpX + (b.pos.z - anchor.z) * perpZ;
    return la - lb;
  });

  const roleInfo = new Map();
  for (const f of supList) {
    suppressors.push(f.id);
    roleInfo.set(f.id, { role: 'suppress', flankSide: 0 });
  }
  for (let i = 0; i < flkList.length; i++) {
    const f = flkList[i];
    const side = flkList.length === 1
      ? (f.flank === -1 || f.flank === 1 ? f.flank : 1)
      : (i < Math.ceil(flkList.length / 2) ? -1 : 1);
    const role = side < 0 ? 'flank-left' : 'flank-right';
    flankers.push(f.id);
    roleInfo.set(f.id, { role, flankSide: side });
  }

  // Pre-build cover candidates by standoff pad group only when needed.
  const candByPad = new Map();
  const candidatesFor = (pad) => {
    const key = pad.toFixed(2);
    let list = candByPad.get(key);
    if (!list) {
      list = generateCoverCandidates(obstacles, anchor, { maxDist: maxCoverDist, pad, isClear, ground });
      candByPad.set(key, list);
    }
    return list;
  };

  const reservedSpots = [];
  const planOrder = [...supList, ...flkList];
  for (const f of planOrder) {
    const info = roleInfo.get(f.id);
    const band = OPTIMAL_BANDS[f.type] ?? DEFAULT_BAND;
    const candidates = candidatesFor(band.pad);
    let bestCand = null;
    let bestScore = -Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const sc = scoreCoverSpot(c, f, anchor, {
        band,
        flankSide: info.flankSide,
        squadAxis,
        obstacles,
        coverUsed,
        reservedSpots,
        blocksLos,
      });
      if (sc > bestScore) {
        bestScore = sc;
        bestCand = c;
      }
    }

    let spot = null;
    let slotId = null;
    let coverObstacle = null;
    if (bestCand && Number.isFinite(bestScore)) {
      coverUsed.add(bestCand.slotId);
      reservedSpots.push({ x: bestCand.x, z: bestCand.z });
      slotId = bestCand.slotId;
      coverObstacle = bestCand.obstacle;
      spot = { x: bestCand.x, y: bestCand.y, z: bestCand.z };
    } else if (info.flankSide !== 0) {
      spot = flankSpot(anchor, squadAxis, info.flankSide, band.ideal, { isClear, ground });
    }

    assignments.set(f.id, {
      id: f.id,
      role: info.role,
      flankSide: info.flankSide,
      slotId,
      spot,
      coverObstacle,
      canAttack: false,
      score: Number.isFinite(bestScore) ? bestScore : null,
      suppressDuck: (f.duckT || 0) > 0,
    });
  }

  // Enforce explicit simultaneous attacker cap (`maxAttackers`).
  const cap = Math.max(0, Math.floor(maxAttackers));
  const attackerSet = new Set();
  const addAttacker = (f) => {
    if (!f || attackerSet.size >= cap || attackerSet.has(f.id)) return false;
    attackerSet.add(f.id);
    attackers.push(f.id);
    assignments.get(f.id).canAttack = true;
    return true;
  };

  // 1. Preserve foes already mid-charge or mid-lunge so telegraphs are never dropped.
  for (const f of living) {
    if ((f.charge || 0) > 0 || (f.lunge || 0) > 0) addAttacker(f);
  }

  // 2. Pick eligible squadmates: prefer 1 suppressor + 1 flanker first, then readiness.
  const eligible = living.filter((f) => !attackerSet.has(f.id) && (f.stagger || 0) <= 0 && (f.duckT || 0) <= 0);
  const byReady = (a, b) => {
    const ca = Math.max(0, a.attackCool ?? 0);
    const cb = Math.max(0, b.attackCool ?? 0);
    if (Math.abs(ca - cb) > 0.15) return ca - cb;
    return xzDist(a.pos.x, a.pos.z, anchor.x, anchor.z) - xzDist(b.pos.x, b.pos.z, anchor.x, anchor.z);
  };
  const readySup = eligible.filter((f) => f.type === 'goliath').sort(byReady);
  const readyFlk = eligible.filter((f) => f.type !== 'goliath').sort(byReady);

  if (readySup.length && !attackers.some((id) => roleInfo.get(id)?.role === 'suppress')) {
    addAttacker(readySup[0]);
  }
  if (readyFlk.length && !attackers.some((id) => roleInfo.get(id)?.flankSide !== 0)) {
    addAttacker(readyFlk[0]);
  }
  const rest = eligible.sort(byReady);
  for (const f of rest) {
    if (attackerSet.size >= cap) break;
    addAttacker(f);
  }

  return { assignments, coverUsed, attackers, suppressors, flankers };
}
