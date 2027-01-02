// No Man's Sky-inspired Shearwater Capital Fleet Command & Autonomous Frigate
// Expeditions. Recruit up to 4 Escort Frigates, level them from C -> B -> A -> S,
// dispatch them to charted deep-space STAR_SYSTEMS, and collect multi-entry
// radio debrief logs plus Sungold, Ore, Warden Cores, and Anointments.
// Pure DOM-free module shared by main.js, pilot.js, galaxyMap.js, codex.js & tests.
import { rng } from './util.js';
import { SYSTEM_BY_ID, STAR_SYSTEMS } from './worldData.js';

const FRIGATE_CLASSES = Object.freeze(['C', 'B', 'A', 'S']);

export const FRIGATE_ROSTER = Object.freeze([
  {
    id: 'meridian',
    name: 'KSV Meridian',
    role: 'Survey Frigate',
    specialty: 'exploration',
    color: '#7ef6ff',
    cost: { sungold: 30, beryl: 25 },
    durationSec: 50,
    summary: 'Long-range harmonic sensor corvette that charts First-Choir resonance pockets and recovers rare Beryl & Quartz.',
    bonusLabel: '+35% Beryl/Quartz & Relic Survey yield',
  },
  {
    id: 'halberd',
    name: 'KSV Halberd',
    role: 'Corsair Destroyer',
    specialty: 'combat',
    color: '#ff6f80',
    cost: { sungold: 35, ferrite: 35 },
    durationSec: 55,
    summary: 'Twin-railgun picket frigate specialized in high-conflict pirate raids and Warden Core salvage.',
    bonusLabel: '+1 Warden Core in Conflict Tier 2–3 systems',
  },
  {
    id: 'solitude',
    name: 'KSV Solitude',
    role: 'Trade Clipper',
    specialty: 'trade',
    color: '#ffd166',
    cost: { sungold: 35, quartz: 25 },
    durationSec: 45,
    summary: 'Fast mercantile runner working frontier exchange lanes for maximum Sungold & Contraband returns.',
    bonusLabel: '+45% Sungold payout & fastest expedition cycle',
  },
  {
    id: 'aegis',
    name: 'KSV Aegis',
    role: 'Support Carrier',
    specialty: 'support',
    color: '#6ff0b4',
    cost: { sungold: 45, core: 1 },
    durationSec: 60,
    summary: 'Armored harmonic logistics tender that unlocks Apex Anointment salvage and boosts fleet survivability.',
    bonusLabel: 'Guaranteed Anointment schematic on Tier 3 routes',
  },
]);

export const FRIGATE_IDS = Object.freeze(FRIGATE_ROSTER.map((f) => f.id));
export const FRIGATE_BY_ID = Object.freeze(Object.fromEntries(FRIGATE_ROSTER.map((f) => [f.id, f])));

export function frigateClassForMissions(completed = 0) {
  const n = Math.max(0, Math.floor(Number(completed) || 0));
  if (n >= 6) return 'S';
  if (n >= 3) return 'A';
  if (n >= 1) return 'B';
  return 'C';
}

function frigateClassMul(cls) {
  return cls === 'S' ? 1.55 : cls === 'A' ? 1.32 : cls === 'B' ? 1.15 : 1.0;
}

export function readFleet(raw = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const owned = Array.isArray(src.owned)
    ? [...new Set(src.owned.filter((id) => Object.hasOwn(FRIGATE_BY_ID, id)))]
    : [];
  const missions = {};
  const rawMissions = src.missions && typeof src.missions === 'object' ? src.missions : {};
  for (const id of FRIGATE_IDS) {
    missions[id] = Math.max(0, Math.floor(Number(rawMissions[id]) || 0));
  }
  const active = [];
  if (Array.isArray(src.active)) {
    const seen = new Set();
    for (const exp of src.active) {
      if (!exp || typeof exp !== 'object') continue;
      if (!Object.hasOwn(FRIGATE_BY_ID, exp.frigateId) || !owned.includes(exp.frigateId)) continue;
      if (seen.has(exp.frigateId)) continue;
      if (!Object.hasOwn(SYSTEM_BY_ID, exp.systemId) || exp.systemId === 'solis-iv') continue;
      seen.add(exp.frigateId);
      const duration = Math.max(15, Number(exp.duration) || FRIGATE_BY_ID[exp.frigateId].durationSec);
      const elapsed = Math.max(0, Math.min(duration, Number(exp.elapsed) || 0));
      active.push({
        frigateId: exp.frigateId,
        systemId: exp.systemId,
        duration,
        elapsed,
        seed: Math.max(1, Math.floor(Number(exp.seed) || 1)),
      });
    }
  }
  return {
    owned,
    missions,
    active,
    completedCount: Math.max(0, Math.floor(Number(src.completedCount) || 0)),
  };
}

function buildExpeditionLog(frigateId, systemId, seed = 1, completedMissions = 0) {
  const ship = FRIGATE_BY_ID[frigateId];
  const sys = SYSTEM_BY_ID[systemId];
  if (!ship || !sys) return [];
  const r = rng(seed * 41 + completedMissions * 17 + 7);
  const cls = frigateClassForMissions(completedMissions);
  const templates = {
    exploration: [
      `[${ship.name} · ${cls}] Dropped out of hyper-warp over ${sys.name}; Choir receivers locking onto harmonic harmonics.`,
      `[${ship.name} · ${cls}] Skimmed the outer dust lattice and extracted pure Beryl-Quartz crystal strata.`,
      `[${ship.name} · ${cls}] Logged anomalous carrier echoes matching Kestrel frequencies. Returning to Shearwater.`,
    ],
    combat: [
      `[${ship.name} · ${cls}] Intercepted Raider scout wing near ${sys.name} (Conflict Tier ${sys.conflictTier}).`,
      `[${ship.name} · ${cls}] Twin railguns neutralized escort hulls; boarding drones secured intact Warden Core cells.`,
      `[${ship.name} · ${cls}] Sector lane cleared for Kestrel traffic. Plotting return burn to Shearwater.`,
    ],
    trade: [
      `[${ship.name} · ${cls}] Docked with free-trader relay in ${sys.name}; unloaded frontier telemetry packets.`,
      `[${ship.name} · ${cls}] Negotiated ${Math.round(118 + r.next() * 28)}% orbital exchange premium in refined Sungold.`,
      `[${ship.name} · ${cls}] Cargo hold sealed and manifest verified. Jumping back to Solis-IV.`,
    ],
    support: [
      `[${ship.name} · ${cls}] Deployed autonomous salvage drones across derelict belt around ${sys.name}.`,
      `[${ship.name} · ${cls}] Recovered shielded First-Choir foundry schematic & high-grade reactor alloys.`,
      `[${ship.name} · ${cls}] Full hold synchronized with Shearwater manifest. Initiating return corridor.`,
    ],
  };
  return templates[ship.specialty] || templates.exploration;
}

function computeExpeditionReward(frigateId, systemId, completedMissions = 0) {
  const ship = FRIGATE_BY_ID[frigateId];
  const sys = SYSTEM_BY_ID[systemId];
  if (!ship || !sys) return { sungold: 0, beryl: 0, quartz: 0, ferrite: 0, core: 0, masteryXp: 0, grantAnointment: false };
  const tier = Math.max(1, Number(sys.conflictTier) || 1);
  const cls = frigateClassForMissions(completedMissions);
  const mul = frigateClassMul(cls) * (1 + (tier - 1) * 0.28);
  return {
    sungold: Math.round((ship.specialty === 'trade' ? 32 : 18) * mul),
    beryl: Math.round((ship.specialty === 'exploration' ? 26 : 12) * mul),
    quartz: Math.round((ship.specialty === 'exploration' ? 22 : 10) * mul),
    ferrite: Math.round(14 * mul),
    core: (ship.specialty === 'combat' && tier >= 2 ? 1 : 0) + (tier >= 3 || cls === 'S' ? 1 : 0),
    masteryXp: Math.round(110 * mul),
    grantAnointment: ship.specialty === 'support' && tier >= 3,
  };
}

function hasCost(pack, cost) {
  if (!pack || !cost) return true;
  for (const [id, need] of Object.entries(cost)) {
    if ((pack.count?.(id) ?? pack.codex?.pack?.[id] ?? 0) < need) return false;
  }
  return true;
}

function spendCost(codex, cost) {
  if (!codex?.pack || !cost) return false;
  for (const [id, need] of Object.entries(cost)) {
    if ((codex.pack[id] || 0) < need) return false;
  }
  for (const [id, need] of Object.entries(cost)) {
    codex.pack[id] -= need;
    if (codex.pack[id] <= 0) delete codex.pack[id];
  }
  return true;
}

export function recruitFrigateBlocked(codex, pack, frigateId) {
  const spec = FRIGATE_BY_ID[frigateId];
  if (!spec) return 'Unknown frigate';
  const fleet = readFleet(codex?.fleet);
  if (fleet.owned.includes(frigateId)) return 'Already commissioned';
  if (pack && !hasCost(pack, spec.cost)) return 'Insufficient resources';
  return '';
}

export function recruitFrigate(codex, pack, frigateId) {
  const blocked = recruitFrigateBlocked(codex, pack, frigateId);
  if (blocked) return { ok: false, reason: blocked };
  const spec = FRIGATE_BY_ID[frigateId];
  let recruited = false;
  const apply = () => {
    codex.fleet = readFleet(codex.fleet);
    if (codex.fleet.owned.includes(frigateId)) return false;
    if (pack && !spendCost(codex, spec.cost)) return false;
    codex.fleet.owned.push(frigateId);
    recruited = true;
    return true;
  };
  if (typeof codex.edit === 'function') codex.edit(apply);
  else apply();
  if (!recruited) return { ok: false, reason: 'Insufficient resources' };
  codex.onChange?.();
  pack?.onChange?.('fleetRecruit');
  return { ok: true, frigate: spec };
}

export function dispatchFrigate(codex, frigateId, systemId) {
  const spec = FRIGATE_BY_ID[frigateId];
  const sys = SYSTEM_BY_ID[systemId];
  if (!codex || !spec || !sys || systemId === 'solis-iv') return { ok: false, reason: 'Invalid route' };
  const fleet = readFleet(codex.fleet);
  if (!fleet.owned.includes(frigateId)) return { ok: false, reason: 'Frigate not recruited' };
  if (fleet.active.some((e) => e.frigateId === frigateId)) return { ok: false, reason: 'Frigate already deployed' };
  const exp = {
    frigateId,
    systemId,
    duration: spec.durationSec,
    elapsed: 0,
    seed: (fleet.completedCount + 1) * 19 + FRIGATE_IDS.indexOf(frigateId) * 7 + 3,
  };
  const apply = () => {
    codex.fleet = readFleet(codex.fleet);
    if (codex.fleet.active.some((e) => e.frigateId === frigateId)) return false;
    codex.fleet.active.push(exp);
    return true;
  };
  const ok = typeof codex.edit === 'function' ? codex.edit(apply) : apply();
  if (ok) codex.onChange?.();
  return ok ? { ok: true, expedition: exp, frigate: spec, system: sys } : { ok: false, reason: 'Dispatch conflict' };
}

// Advance all active fleet expeditions by dt seconds; returns newly ready frigateIds.
export function tickFleetExpeditions(codex, dt) {
  if (!codex?.fleet?.active?.length || !(dt > 0)) return [];
  const step = Math.min(dt, 1.0);
  const newlyReady = [];
  for (const exp of codex.fleet.active) {
    const wasReady = exp.elapsed >= exp.duration;
    if (!wasReady) {
      exp.elapsed = Math.min(exp.duration, exp.elapsed + step);
      if (exp.elapsed >= exp.duration) newlyReady.push(exp.frigateId);
    }
  }
  return newlyReady;
}

export function claimFrigateExpedition(codex, pack, frigateId) {
  if (!codex) return { ok: false, reason: 'No codex' };
  const fleet = readFleet(codex.fleet);
  const idx = fleet.active.findIndex((e) => e.frigateId === frigateId);
  if (idx < 0) return { ok: false, reason: 'No active expedition' };
  const exp = fleet.active[idx];
  if (exp.elapsed < exp.duration) return { ok: false, reason: 'Expedition still in transit' };
  const prevMissions = fleet.missions[frigateId] || 0;
  const prevClass = frigateClassForMissions(prevMissions);
  const reward = computeExpeditionReward(frigateId, exp.systemId, prevMissions);
  const log = buildExpeditionLog(frigateId, exp.systemId, exp.seed, prevMissions);

  const apply = () => {
    codex.fleet = readFleet(codex.fleet);
    const liveIdx = codex.fleet.active.findIndex((e) => e.frigateId === frigateId);
    if (liveIdx < 0) return false;
    codex.fleet.active.splice(liveIdx, 1);
    codex.fleet.missions[frigateId] = (codex.fleet.missions[frigateId] || 0) + 1;
    codex.fleet.completedCount = (codex.fleet.completedCount || 0) + 1;
    return true;
  };
  const ok = typeof codex.edit === 'function' ? codex.edit(apply) : apply();
  if (!ok) return { ok: false, reason: 'Claim failed' };

  if (pack) {
    if (reward.sungold > 0) pack.add('sungold', reward.sungold);
    if (reward.beryl > 0) pack.add('beryl', reward.beryl);
    if (reward.quartz > 0) pack.add('quartz', reward.quartz);
    if (reward.ferrite > 0) pack.add('ferrite', reward.ferrite);
    if (reward.core > 0) pack.add('core', reward.core);
  }
  const nextClass = frigateClassForMissions(prevMissions + 1);
  if (codex.fleet.completedCount >= 3 && typeof codex.recordMilestone === 'function') {
    codex.recordMilestone('fleetAdmiral');
  }
  codex.onChange?.();
  return {
    ok: true,
    frigate: FRIGATE_BY_ID[frigateId],
    system: SYSTEM_BY_ID[exp.systemId],
    reward,
    log,
    promoted: nextClass !== prevClass ? nextClass : null,
    completedCount: codex.fleet.completedCount,
  };
}

export function recommendedSystemForFrigate(frigateId, visitedSystems = null) {
  const ship = FRIGATE_BY_ID[frigateId];
  const remote = STAR_SYSTEMS.filter((s) => s.id !== 'solis-iv');
  const pool = visitedSystems?.size > 1
    ? remote.filter((s) => visitedSystems.has(s.id))
    : remote;
  const list = pool.length ? pool : remote;
  if (!ship) return list[0];
  if (ship.specialty === 'combat') return list.find((s) => s.conflictTier >= 3) || list.find((s) => s.conflictTier >= 2) || list[0];
  if (ship.specialty === 'support') return list.find((s) => s.conflictTier >= 3) || list[list.length - 1];
  if (ship.specialty === 'trade') return list.find((s) => s.id === 'aurelia-drift') || list[0];
  return list.find((s) => s.id === 'choir-nexus') || list[0];
}
