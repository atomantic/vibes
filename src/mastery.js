// Borderlands Guardian Rank-inspired Infinite Post-Cap Apex Mastery Prestige.
// Pure DOM-free progression math shared by skills.js, pilot.js, codex.js, gear.js,
// and Node unit tests.
export const MASTERY_XP_PER_RANK = 400;

export const MASTERY_STATS = Object.freeze([
  {
    id: 'weapon',
    name: 'Weapon Output',
    short: 'Blaster & Lance Dmg',
    color: '#ff7a6a',
    maxBonus: 0.30, // asymptotic +30% max
    curveK: 0.14,
    format: (v) => `+${Math.round(v * 100)}%`,
  },
  {
    id: 'shield',
    name: 'Shield Capacitance',
    short: 'Max Shield & Regen',
    color: '#6ee7ff',
    maxBonus: 0.35, // asymptotic +35% max
    curveK: 0.14,
    format: (v) => `+${Math.round(v * 100)}%`,
  },
  {
    id: 'haste',
    name: 'Skill Haste',
    short: 'Action Skill & Ordnance',
    color: '#c08dff',
    maxBonus: 0.30, // asymptotic +30% charge speed
    curveK: 0.14,
    format: (v) => `+${Math.round(v * 100)}%`,
  },
  {
    id: 'crit',
    name: 'Precision Crit',
    short: 'Weakpoint Multiplier',
    color: '#ffd166',
    maxBonus: 0.35, // asymptotic +35% crit bonus
    curveK: 0.14,
    format: (v) => `+${Math.round(v * 100)}%`,
  },
  {
    id: 'yield',
    name: 'Frontier Yield',
    short: 'Mining, Drops & Trade',
    color: '#6ff0b4',
    maxBonus: 0.40, // asymptotic +40% resource yield
    curveK: 0.14,
    format: (v) => `+${Math.round(v * 100)}%`,
  },
  {
    id: 'tempo',
    name: 'Mobility Tempo',
    short: 'Speed & Dash Recovery',
    color: '#7ef6ff',
    maxBonus: 0.22, // asymptotic +22% mobility
    curveK: 0.15,
    format: (v) => `+${Math.round(v * 100)}%`,
  },
]);

export const MASTERY_STAT_IDS = Object.freeze(MASTERY_STATS.map((s) => s.id));
const MASTERY_STAT_BY_ID = Object.freeze(Object.fromEntries(MASTERY_STATS.map((s) => [s.id, s])));

export const MASTERY_CAPSTONES = Object.freeze([
  {
    id: 'overkill',
    minRank: 3,
    name: 'Overkill Overflow',
    short: 'Excess kill damage charges your next shot (+30%)',
    color: '#ff8c5a',
  },
  {
    id: 'momentum',
    minRank: 6,
    name: 'Harmonic Momentum',
    short: 'Takedowns immediately kick-start Shield recharge with zero delay',
    color: '#6ee7ff',
  },
  {
    id: 'apex_singularity',
    minRank: 10,
    name: 'Apex Singularity',
    short: 'Style Rank S+ doubles Mastery XP & amplifies all weapon output +10%',
    color: '#ffe87a',
  },
]);

export function readMastery(raw = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const xp = Math.max(0, Math.floor(Number(src.xp) || 0));
  const stats = {};
  const rawStats = src.stats && typeof src.stats === 'object' ? src.stats : {};
  for (const id of MASTERY_STAT_IDS) {
    stats[id] = Math.max(0, Math.floor(Number(rawStats[id]) || 0));
  }
  return { xp, stats };
}

export function masteryStatBonus(statId, points = 0) {
  const spec = MASTERY_STAT_BY_ID[statId];
  const n = Math.max(0, Math.floor(Number(points) || 0));
  if (!spec || n <= 0) return 0;
  return +(spec.maxBonus * (1 - Math.exp(-spec.curveK * n))).toFixed(4);
}

export function computeMasteryProgress(codex, pilotOverflowXp = 0) {
  const m = readMastery(codex?.mastery);
  const totalXp = m.xp + Math.max(0, Math.floor(Number(pilotOverflowXp) || 0));
  const rank = Math.floor(totalXp / MASTERY_XP_PER_RANK);
  const xpInRank = totalXp % MASTERY_XP_PER_RANK;
  let spent = 0;
  for (const id of MASTERY_STAT_IDS) spent += m.stats[id] || 0;
  const tokens = Math.max(0, rank - spent);
  const unlockedCapstones = MASTERY_CAPSTONES.filter((c) => rank >= c.minRank).map((c) => c.id);
  return {
    totalXp,
    storedXp: m.xp,
    rank,
    xpInRank,
    xpForNext: MASTERY_XP_PER_RANK,
    spent,
    tokens,
    stats: m.stats,
    capstones: unlockedCapstones,
  };
}

export function computeMasteryMods(codex, pilotOverflowXp = 0) {
  const prog = computeMasteryProgress(codex, pilotOverflowXp);
  const w = masteryStatBonus('weapon', prog.stats.weapon);
  const sh = masteryStatBonus('shield', prog.stats.shield);
  const ha = masteryStatBonus('haste', prog.stats.haste);
  const cr = masteryStatBonus('crit', prog.stats.crit);
  const yi = masteryStatBonus('yield', prog.stats.yield);
  const te = masteryStatBonus('tempo', prog.stats.tempo);
  const capSet = new Set(prog.capstones);
  return {
    rank: prog.rank,
    dmgMul: +(1 + w).toFixed(4),
    shieldMul: +(1 + sh).toFixed(4),
    skillHasteMul: +(1 + ha).toFixed(4),
    critMul: +(1 + cr).toFixed(4),
    yieldMul: +(1 + yi).toFixed(4),
    moveMul: +(1 + te).toFixed(4),
    overkill: capSet.has('overkill'),
    momentum: capSet.has('momentum'),
    apexSingularity: capSet.has('apex_singularity'),
  };
}

export function spendMasteryToken(codex, statId, pilotOverflowXp = 0) {
  if (!codex || !Object.hasOwn(MASTERY_STAT_BY_ID, statId)) return false;
  const prog = computeMasteryProgress(codex, pilotOverflowXp);
  if (prog.tokens <= 0) return false;
  const apply = () => {
    codex.mastery = readMastery(codex.mastery);
    const live = computeMasteryProgress(codex, pilotOverflowXp);
    if (live.tokens <= 0) return false;
    codex.mastery.stats[statId] = (codex.mastery.stats[statId] || 0) + 1;
    return true;
  };
  const ok = typeof codex.edit === 'function' ? codex.edit(apply) : apply();
  if (ok) codex.onChange?.();
  return Boolean(ok);
}

export function grantMasteryXp(codex, amount) {
  const delta = Math.max(0, Math.round(Number(amount) || 0));
  if (!codex || delta <= 0) return { rank: 0, rankedUp: false, gained: 0 };
  const before = computeMasteryProgress(codex).rank;
  const apply = () => {
    codex.mastery = readMastery(codex.mastery);
    codex.mastery.xp += delta;
    return true;
  };
  if (typeof codex.edit === 'function') codex.edit(apply);
  else apply();
  const after = computeMasteryProgress(codex).rank;
  codex.onChange?.();
  return { rank: after, rankedUp: after > before, gained: delta };
}
