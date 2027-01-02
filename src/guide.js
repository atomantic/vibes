// The way to the next goal. Zones are joined by ways through: a door, a stair,
// the lift, a transit pad. The router finds the shortest walk over them, and
// nextStop() says where to point first. No three.js and no page in here, so it
// can be tested with plain points.

const WALK = 4.5, DRIVE = 16; // metres per second
const MOUNT = 6; // seconds it takes to climb into the rover
const NEAR = 4; // metres from a doorway at which the marker can look through it
const KEEP = 0.85; // how much nearer another goal has to be to win over the last one

export const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// What each task is done with: a name for the marker, and the ids of things that
// carry a prompt. For the rest (the drones, the way out, crystals, landmarks) it
// depends on what has been found so far.
const PILOT = ['IBIS-7', 'shuttlePilot'];
export const NEEDS = {
  t_holo: ['HOLO TABLE', 'podHolo'],
  t_mining: ['CAMP 04', 'miningRig'],
  t_toy: ['GRAV-ORB', 'orb-bay', 'orb-camp', 'orb-concourse'],
  t_well: ['DRY WELL', 'well'],
  t_liftoff: PILOT,
  t_gates: PILOT,
  t_relay: PILOT,
  t_dock: PILOT,
  t_assay: ['CRYSTAL ASSAY', 'assayArch'],
  t_logs: ['CREW LOG', 'log-cabin1', 'log-cabin2', 'log-cabin3', 'log-cabin4'],
  t_core: ['DRIVE CORE', 'driveCoreConsole'],
  t_eva: ['EVA AIRLOCK', 'evaHatch'],
  t_synth: ['CRYSTAL SYNTH', 'labSynth'],
  t_finale: ['ASTROGATION TABLE', 'astrogation'],
};

// Tasks up in the Shearwater: a pilot heads for its dock.
export const ABOARD = new Set(['t_dock', 't_assay', 't_logs', 't_core', 't_eva', 't_synth', 't_finale']);

// A way through has two ends, `a` and `b`, each { zone, pos }. `act` names one
// that has to be worked, like a lift; `open` is false while it is not there.
export class Router {
  constructor(ways) {
    this.steps = ways.flatMap((way) => [{ way, from: way.a, to: way.b }, { way, from: way.b, to: way.a }]);
    this.last = null; // id of the goal it settled on
  }

  // The shortest way from `pos` in `zone` to the nearest of `goals`, each
  // { id, zone, pos }. Returns { goal, path, dist }, or null if there is none.
  // `cost` counts against a way through, but not towards the distance.
  find(zone, pos, goals) {
    const steps = this.steps.filter((s) => s.way.open !== false);
    for (const s of steps) {
      s.d = s.from.zone === zone ? gap(pos, s.from.pos) : Infinity;
      s.prev = null;
      s.done = false;
    }
    let best = null;
    const walked = (d, s) => { for (; s; s = s.prev) d -= s.way.cost ?? 0; return d; };
    const arrive = (z, at, d, last) => {
      for (const goal of goals) {
        if (goal.zone !== z) continue;
        const dist = d + gap(at, goal.pos), rank = dist * (goal.id === this.last ? KEEP : 1);
        if (!best || rank < best.rank) best = { goal, dist, rank, last };
      }
    };
    arrive(zone, pos, 0, null);
    for (;;) {
      let s = null;
      for (const c of steps) if (!c.done && c.d < (s ? s.d : Infinity)) s = c;
      if (!s || (best && s.d * KEEP >= best.rank)) break;
      s.done = true;
      const d = s.d + (s.way.cost ?? 0), at = s.to.pos;
      arrive(s.to.zone, at, d, s);
      for (const c of steps) {
        if (c.done || c.from.zone !== s.to.zone) continue;
        const on = d + gap(at, c.from.pos);
        if (on < c.d) { c.d = on; c.prev = s; }
      }
    }
    if (!best) return null;
    this.last = best.goal.id;
    const path = [];
    for (let s = best.last; s; s = s.prev) path.unshift({ way: s.way, pos: s.from.pos, dist: walked(s.d, s.prev) });
    return { goal: best.goal, path, dist: walked(best.dist, best.last) };
  }
}

// Whether a doorway needs no pointing at any more: it is underfoot, or close by
// and the way on leads straight through it.
function passed(pos, door, next) {
  const x = door.x - pos.x, z = door.z - pos.z, d = Math.hypot(x, z);
  if (d < 0.25) return true;
  const nx = next.x - pos.x, nz = next.z - pos.z, len = Math.hypot(nx, nz);
  return d < NEAR && x * nx + z * nz > 0 && Math.abs(x * nz - z * nx) < 0.2 * len; // clear of the frame
}

// Where to point first: the next doorway, or the goal itself. It is named after
// the goal, or the first thing to work on the way. `dist` goes with that name;
// `left` is how far it still is to the goal.
export function nextStop(pos, { goal, path, dist }) {
  let i = 0;
  while (i < path.length && !path[i].way.act && passed(pos, path[i].pos, path[i + 1]?.pos ?? goal.pos)) i++;
  const step = path[i], work = path.slice(i).find((p) => p.way.act);
  return {
    id: step ? step.way.id : goal.id,
    pos: step ? step.pos : goal.pos,
    name: work ? work.way.act : goal.name,
    dist: work ? work.dist : dist,
    left: dist,
  };
}

// Ordered polyline of doorway / waypoint positions from `from` along the
// router's path to the next `act` step (like a lift or transit pad) or to the
// goal itself, so a floorplan minimap can draw a continuous breadcrumb trail
// without jumping across realms.
export function extractGoalRoute(from, found) {
  if (!from || !found?.goal || !Array.isArray(found.path)) return [];
  const { goal, path } = found;
  let i = 0;
  while (i < path.length && !path[i].way.act && passed(from, path[i].pos, path[i + 1]?.pos ?? goal.pos)) i++;
  const raw = [{ x: from.x, y: from.y ?? 0, z: from.z }];
  let stoppedAtAct = false;
  for (; i < path.length; i++) {
    const p = path[i];
    if (p?.pos) raw.push({ x: p.pos.x, y: p.pos.y ?? 0, z: p.pos.z });
    if (p?.way?.act) { stoppedAtAct = true; break; }
  }
  if (!stoppedAtAct && goal.pos) {
    raw.push({ x: goal.pos.x, y: goal.pos.y ?? 0, z: goal.pos.z });
  }
  if (raw.length <= 2) return raw;
  const deduped = [raw[0]];
  for (let k = 1; k < raw.length - 1; k++) {
    const prev = deduped[deduped.length - 1];
    const pt = raw[k];
    if (Math.hypot(pt.x - prev.x, pt.z - prev.z) >= 0.3) deduped.push(pt);
  }
  const last = raw[raw.length - 1];
  const prev = deduped[deduped.length - 1];
  if (deduped.length === 1 || Math.hypot(last.x - prev.x, last.z - prev.z) >= 0.3) {
    deduped.push(last);
  } else {
    deduped[deduped.length - 1] = last;
  }
  return deduped;
}

// Whether walking to the rover and driving on beats walking all the way.
export const worthDriving = (pos, rover, to) => gap(pos, rover) / WALK + MOUNT + gap(rover, to) / DRIVE < gap(pos, to) / WALK;

// Whether the straight line from a to b stays out of a box, { lo, hi }.
export function misses(a, b, { lo, hi }) {
  let from = 0, to = 1;
  for (const k of ['x', 'y', 'z']) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-9) { if (a[k] < lo[k] || a[k] > hi[k]) return true; continue; }
    const t0 = (lo[k] - a[k]) / d, t1 = (hi[k] - a[k]) / d;
    from = Math.max(from, Math.min(t0, t1));
    to = Math.min(to, Math.max(t0, t1));
    if (from > to) return true;
  }
  return false;
}

// The way round something solid, over points in the open around it. `clear(a, b)`
// says whether one can be reached in a straight line from another.
export class Detour {
  constructor(points, clear) {
    Object.assign(this, { points, clear });
    this.links = points.map((a) => points.map((b) => (a !== b && clear(a, b) ? gap(a, b) : Infinity)));
    this.left = new Map(); // how far it is from each point, by goal id
    this.at = null; // { id, i }: the point it is leading to
  }

  _from({ id, pos, out }) {
    let left = this.left.get(id);
    if (left) return left;
    left = this.points.map((p) => (this.clear(p, out) ? gap(p, out) + gap(out, pos) : Infinity));
    const todo = new Set(left.keys());
    while (todo.size) {
      let i = -1;
      for (const k of todo) if (i < 0 || left[k] < left[i]) i = k;
      todo.delete(i);
      for (const k of todo) left[k] = Math.min(left[k], left[i] + this.links[i][k]);
    }
    this.left.set(id, left);
    return left;
  }

  // Where to go next from `pos` for a goal, { id, pos, out }, with `out` a point
  // in the open that it can be reached from. `sees(p)` is asked only as often as
  // it takes. Returns { pos, dist }, with the distance all the way to the goal.
  next(pos, goal, sees) {
    if (sees(goal.pos)) { this.at = null; return { pos: goal.pos, dist: gap(pos, goal.pos) }; }
    const left = this._from(goal), on = (i) => gap(pos, this.points[i]) + left[i];
    const { at } = this;
    if (at?.id === goal.id && gap(pos, this.points[at.i]) > 3.5 && sees(this.points[at.i])) return { pos: this.points[at.i], dist: on(at.i) };
    const last = gap(goal.out, goal.pos);
    const by = [...left.keys()].filter((i) => gap(pos, this.points[i]) > 3.5).sort((a, b) => on(a) - on(b)).slice(0, 14);
    for (const i of by) {
      if (gap(pos, goal.out) + last <= on(i) && sees(goal.out)) break;
      if (!sees(this.points[i])) continue;
      this.at = { id: goal.id, i };
      return { pos: this.points[i], dist: on(i) };
    }
    this.at = null;
    return { pos: goal.out, dist: gap(pos, goal.out) + last };
  }
}
