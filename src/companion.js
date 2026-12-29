// PIP-1 as company. It says something as the expedition moves on, and on the
// first day it shows the surveyor round the station, always a few steps ahead.
import * as THREE from 'three';
import { HALL } from './hallway.js';
import { POD } from './annex.js';
import { AIRLOCK } from './room.js';
import {
  STRANGER, NEXT, AGAIN, KIT, BACK, DONE, DONE_GULL, HOME, ALL_MET, ALL_MET_TENZIN, EARLY, ASLEEP,
  RADIO, FOUND, REUNION, LOG_EXCERPTS, PAIRS, ROLL_CALL, FINAL_APPROACH,
} from './story.js';

const LEAD = 4.6; // metres it keeps ahead of the surveyor
const FLY = 2.3; // metres above the floor: over the surveyor's line of sight
const INDOORS = new Set(['bay', 'hallway', 'pod', 'airlock']);
const at = (x, z, y = FLY) => new THREE.Vector3(x, y, z);
// Wait on the open side of the over-shoulder camera, clear of Five's helmet
// and above the prompt, but within the first-person greeting radius.
const WAIT = at(0.97, 1.1, 2.17);
const hall = [at(HALL.x1 + 1.2, POD.cz), at(HALL.x0 - 0.4, POD.cz)];
const door = (AIRLOCK.x0 + AIRLOCK.x1) / 2;
const CHART = ['observatory', 'vespera', 'halcyon'];
const ALERTS = new Set(['raiderAlert', 'overlordEngage', 'shieldRecall']);

// The ways it shows, by task.
const PATHS = {
  t_drone: [WAIT],
  t_holo: [WAIT, ...hall, at(POD.cx + 1.5, POD.cz + 1.7)],
  t_out: [at(POD.cx + 1.5, POD.cz + 1.7), hall[1], hall[0], at(door, -1.5), at(door, AIRLOCK.zIn + 1.5)],
};

// How far along a path (points in the horizontal plane) the nearest point to `p` is.
export function progress(path, p) {
  let s = 0, best = 0, near = Infinity;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
    const u = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (len * len || 1)));
    const d = Math.hypot(a.x + dx * u - p.x, a.z + dz * u - p.z);
    if (d < near) { near = d; best = s + u * len; }
    s += len;
  }
  return best;
}

// The point `s` metres along it.
export function pointAt(path, s, out = new THREE.Vector3()) {
  for (let i = 1; i < path.length; i++) {
    const len = Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
    if (s <= len) return out.lerpVectors(path[i - 1], path[i], len ? Math.max(0, s) / len : 0);
    s -= len;
  }
  return out.copy(path[path.length - 1]);
}

export class Companion {
  // `met()` is whether the surveyor has said hello to it yet.
  constructor({ life, comms, met, codex = null }) {
    Object.assign(this, { life, comms, met, codex });
    this.task = null;
    this.leading = false;
    this.goal = new THREE.Vector3();
    this._heardLocal = new Set();
  }

  get name() { return this.met() ? 'PIP-1' : STRANGER; }

  get charted() { return CHART.every((key) => this.codex?.milestones?.has(key)); }

  // Showing the way, and past hellos.
  get busy() { return this.leading && this.met(); }

  say(text, opts) { this.comms.say(text, { who: this.name, ...opts }); }

  // Alerts can be checked every frame during a fight. Avoid repeatedly asking
  // localStorage about a transmission this expedition has already heard.
  _first(id) {
    if (this.codex?.heard?.has(id)) return false;
    if (this.codex?.markHeard) return this.codex.markHeard(id);
    if (this._heardLocal.has(id)) return false;
    this._heardLocal.add(id);
    return true;
  }

  react(id, { wait = 0.35, now = false, front = ALERTS.has(id) } = {}) {
    if (!RADIO[id] || !this._first(id)) return false;
    // The last discovery completes the picture, in any order. Replace its
    // usual lines so a single interaction never triggers four captions.
    const connected = CHART.includes(id) && this.charted;
    const beats = connected && this._first('starChart') ? RADIO.starChart : RADIO[id];
    beats.forEach(([whoKey, line], idx) => {
      const isGull = whoKey === 'gull';
      this.comms.say(line, {
        who: isGull ? 'GULL-3' : this.name,
        kind: isGull ? 'gull' : 'pip',
        pitch: isGull ? 1.28 : 1.0,
        wait: idx === 0 ? wait : 0.25,
        now: now && idx === 0,
        front: front && idx === 0,
        topic: `react:${id}:${idx}`,
      });
    });
    return true;
  }

  kit(still) { this.say(KIT, { wait: 0.4, still }); }

  found(id) {
    if (FOUND[id] && this._first(`kit:${id}`)) this.say(FOUND[id], { wait: 0.5, topic: 'locker' });
  }

  lookIn(id) {
    this._first(`berth:${id}`);
    this.say(ASLEEP[id], { front: true, topic: 'berth' });
  }

  reunion(id, base, extra) {
    const visited = (this.codex?.heard ?? this._heardLocal).has(`berth:${id}`);
    return visited ? [REUNION[id], ...extra, ...base] : [...extra, ...base];
  }

  // The crew logs are optional, even when field records have already earned
  // the chapter credit. A replay of a terminal repeats only the recording.
  readLog(id) {
    if (!LOG_EXCERPTS[id] || !this._first(id)) return;
    const records = this.codex?.logs ?? this._heardLocal;
    const cabins = [...records].filter((k) => Object.hasOwn(LOG_EXCERPTS, k));
    if (cabins.length < 2) {
      if (!this.codex?.finaleCompleted) this.react('midpoint', { wait: 0.7 });
      return;
    }
    if (cabins.length === 4 && !this._first('rollCall')) return;
    const previous = cabins.findLast((k) => k !== id);
    const reply = cabins.length === 4 ? ROLL_CALL : PAIRS[[previous, id].sort().join('+')];
    if (reply) this.say(reply, { wait: 0.5, topic: 'deduction' });
  }

  // Let one of the surveyor’s own discoveries frame the last decision.
  _approach() {
    const c = this.codex;
    const discovery = Object.keys(FINAL_APPROACH).find((key) =>
      key === 'starChart' ? this.charted : c?.dispatches?.has(key) || c?.milestones?.has(key));
    return FINAL_APPROACH[discovery] ?? NEXT.t_finale;
  }

  // Another task is next. `quiet` only changes where it leads.
  next(task, { quiet = false, early = false } = {}) {
    this.task = task;
    if (quiet) return;
    if (early) this.say(EARLY, { wait: 0.8, topic: 'early' });
    const line = task === 't_finale' ? this._approach() : NEXT[task];
    if (line) this.say(line, { wait: 1, topic: 'task' });
  }

  // The player is back after a break. `home`: the crew are up and waiting.
  resume(task, home) {
    this.task = task;
    this.say(home ? HOME : BACK, { wait: 1.2 });
    const line = AGAIN[task] ?? NEXT[task];
    if (line) this.say(line, { wait: 0.3, topic: 'task' });
  }

  finale() {
    this.task = null;
    this.comms.clear(); // leave the short view from orbit to the two watchkeepers
    this.comms.say(DONE_GULL, { who: 'GULL-3', kind: 'gull', pitch: 1.28, wait: 0.4, topic: 'finale:gull' });
    this.say(DONE, { wait: 0.4, topic: 'task' });
  }

  allMet() {
    this.say(ALL_MET, { wait: 0.6 });
    this.comms.say(ALL_MET_TENZIN, { who: 'TENZIN', kind: 'crew', pitch: 1.1, wait: 0.35 });
  }

  update(player, zone) {
    const path = this.task && INDOORS.has(zone) ? PATHS[this.task] : null;
    if (!path) {
      if (this.leading) this.life.sendPip();
      this.leading = false;
      return;
    }
    const goal = pointAt(path, progress(path, player) + LEAD, this.goal);
    // Too far to have flown: it was waiting there all along.
    this.life.sendPip(goal, player, { now: this.life.drones[0].worldPos.distanceTo(goal) > 16 });
    this.leading = true;
  }
}
