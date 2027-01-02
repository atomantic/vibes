// Pure Frontier Combat Operations engine: 3 replayable multi-stage Serath
// combat operations with difficulty tiers, soft stage checkpoints, and
// deterministic Bronze/Silver/Gold medal grading.

export const DIFFICULTIES = [
  {
    id: 'standard',
    label: 'Standard',
    short: 'STD',
    fireRate: 1.0,
    accuracy: 1.0,
    damage: 1.0,
    hp: 1.0,
    rewardMul: 1.0,
    xpMul: 1.0,
    desc: 'Baseline Raider fire rate, accuracy, and armor.',
  },
  {
    id: 'veteran',
    label: 'Veteran',
    short: 'VET',
    fireRate: 1.25,
    accuracy: 1.2,
    damage: 1.3,
    hp: 1.25,
    rewardMul: 1.5,
    xpMul: 1.5,
    desc: 'Faster windups, tighter salvos, +50% payout & Pilot XP.',
  },
  {
    id: 'apex',
    label: 'Apex',
    short: 'APX',
    fireRate: 1.5,
    accuracy: 1.4,
    damage: 1.65,
    hp: 1.55,
    rewardMul: 2.25,
    xpMul: 2.25,
    desc: 'Relentless fire, lethal damage, 2.25× payout & Pilot XP.',
  },
];

export const DIFFICULTY_IDS = DIFFICULTIES.map((d) => d.id);
export const DIFFICULTY_BY_ID = Object.fromEntries(DIFFICULTIES.map((d) => [d.id, d]));

// Borderlands 4-inspired Stackable Tactical Mutators for Combat Operations.
// Each active mutator stacks +25% Sungold & Pilot XP (up to 2.5x) plus bonus
// Warden Cores (+1 at 2+, +2 at 4+, +3 at 6) while reshaping live combat physics.
export const MUTATORS = Object.freeze([
  Object.freeze({
    id: 'alchemy_surge',
    label: 'Alchemy Surge',
    short: 'ALCHEMY',
    color: '#7fffe0',
    desc: 'Elemental Reactions deal +75% damage & +35% blast radius.',
  }),
  Object.freeze({
    id: 'low_gravity',
    label: 'Lunar Flux',
    short: 'LOW-G',
    color: '#9ef6ff',
    desc: '0.62× Serath gravity for high-air leaps & +25% airborne crit.',
  }),
  Object.freeze({
    id: 'storm_lock',
    label: 'Tempest Lock',
    short: 'STORM',
    color: '#7ce8ff',
    desc: 'Locks Serath in an active Ion Storm (supercharged jets & Arc turrets).',
  }),
  Object.freeze({
    id: 'volatile_foes',
    label: 'Volatile Frames',
    short: 'VOLATILE',
    color: '#ff9a42',
    desc: 'Defeated Raiders detonate in a 9 m elemental nova (42 dmg).',
  }),
  Object.freeze({
    id: 'glass_vanguard',
    label: 'Glass Vanguard',
    short: 'GLASS',
    color: '#ff6b7a',
    desc: '+45% outgoing player damage and +45% incoming Raider damage.',
  }),
  Object.freeze({
    id: 'neural_overdrive',
    label: 'Neural Overdrive',
    short: 'NEURAL',
    color: '#d49bff',
    desc: '2.0× Suit RAM regen & +40% Quickhack Breach protocol damage.',
  }),
]);

export const MUTATOR_IDS = Object.freeze(MUTATORS.map((m) => m.id));
export const MUTATOR_BY_ID = Object.freeze(Object.fromEntries(MUTATORS.map((m) => [m.id, m])));

export function normalizeMutators(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const id of list) {
    if (typeof id === 'string' && Object.hasOwn(MUTATOR_BY_ID, id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function mutatorRewardBonus(list) {
  const clean = normalizeMutators(list);
  const count = clean.length;
  return {
    count,
    ids: clean,
    rewardMul: Number((1 + count * 0.25).toFixed(2)),
    xpMul: Number((1 + count * 0.25).toFixed(2)),
    bonusCores: Math.floor(count / 2),
  };
}

export function computeMutatorEffects(list) {
  const active = new Set(normalizeMutators(list));
  return {
    ids: [...active],
    count: active.size,
    reactionDmgMul: active.has('alchemy_surge') ? 1.75 : 1,
    reactionRadMul: active.has('alchemy_surge') ? 1.35 : 1,
    gravityMul: active.has('low_gravity') ? 0.62 : 1,
    airCritBonus: active.has('low_gravity') ? 0.25 : 0,
    forceStorm: active.has('storm_lock'),
    volatileBurst: active.has('volatile_foes') ? 42 : 0,
    outgoingMul: active.has('glass_vanguard') ? 1.45 : 1,
    incomingMul: active.has('glass_vanguard') ? 1.45 : 1,
    ramRegenMul: active.has('neural_overdrive') ? 2.0 : 1,
    breachDmgMul: active.has('neural_overdrive') ? 1.4 : 1,
  };
}

const MEDALS = ['bronze', 'silver', 'gold'];
export const MEDAL_RANK = { none: 0, bronze: 1, silver: 2, gold: 3 };
export const MEDAL_LABELS = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold' };
const MEDAL_REWARD_MUL = { bronze: 1.0, silver: 1.25, gold: 1.5 };

export const OPERATIONS = [
  {
    id: 'dawnbreak',
    title: 'Operation Dawnbreak',
    shortTitle: 'DAWNBREAK',
    sector: 'Kestrel Perimeter',
    tagline: 'Hold the relay uplink, shatter shielded jammers, and break the Command Goliath.',
    // Verified clear of Kestrel safe zone (120 m) and LANDMARK_EXCLUSIONS (+51 m beyond mesa margin).
    anchor: { x: 120, z: 8 },
    stagingOffset: { x: -20, z: 12 },
    parGoldSec: 155,
    parSilverSec: 225,
    baseReward: { sungold: 45, core: 2, xp: 140 },
    stages: [
      {
        id: 'uplink',
        title: 'Defend Relay Uplink',
        objective: 'Hold the uplink perimeter for 45 s',
        kind: 'hold',
        durationSec: 45,
        perimeterRadius: 28,
        waveIntervalSec: 18,
        waves: [
          { roster: ['jackal', 'jackal', 'stalker'], eliteIndices: [], night: false },
          { roster: ['jackal', 'stalker', 'goliath'], eliteIndices: [2], affinities: ['solar'], night: false },
        ],
      },
      {
        id: 'jammers',
        title: 'Destroy Signal Jammers',
        objective: 'Destroy 3 Shielded Signal Jammers under Raider cover',
        kind: 'destroy',
        targetKind: 'jammer',
        targetLabel: 'SIGNAL JAMMER',
        targetHp: 130,
        targetOffsets: [
          { x: -16, z: -12 },
          { x: 18, z: -10 },
          { x: 2, z: 18 },
        ],
        waves: [
          { roster: ['jackal', 'jackal', 'stalker', 'goliath'], eliteIndices: [3], affinities: ['cryo'], night: false },
        ],
      },
      {
        id: 'command-goliath',
        title: 'Command Goliath + Escort',
        objective: 'Defeat the Command Goliath and its Raider escort',
        kind: 'boss',
        waves: [
          {
            roster: ['jackal', 'stalker', 'goliath'],
            eliteIndices: [2],
            affinities: ['solar'],
            bossIndex: 2,
            bossName: 'COMMAND GOLIATH',
            bossHpMul: 1.9,
            night: false,
          },
        ],
      },
    ],
  },
  {
    id: 'obsidian',
    title: 'Operation Obsidian Breach',
    shortTitle: 'OBSIDIAN BREACH',
    sector: 'Monolith Basin',
    tagline: 'Breach Vault Pylons, endure a Nightfall Stalker ambush, and fell Twin Champions.',
    // Verified clear of Monolith & all LANDMARK_EXCLUSIONS (+25 m beyond mesa margin).
    anchor: { x: 67, z: -218 },
    stagingOffset: { x: -18, z: 18 },
    parGoldSec: 165,
    parSilverSec: 240,
    baseReward: { sungold: 55, core: 3, xp: 170 },
    stages: [
      {
        id: 'pylons',
        title: 'Recon Sweep & Vault Pylons',
        objective: 'Breach 2 Vault Pylons and clear the recon patrol',
        kind: 'breach',
        targetKind: 'pylon',
        targetLabel: 'VAULT PYLON',
        targetHp: 150,
        targetOffsets: [
          { x: -15, z: -14 },
          { x: 16, z: -12 },
        ],
        waves: [
          { roster: ['jackal', 'stalker', 'stalker'], eliteIndices: [], night: false },
        ],
      },
      {
        id: 'ambush',
        title: 'Nightfall Stalker Ambush',
        objective: 'Eliminate both Nightfall Stalker ambush waves',
        kind: 'survive',
        waves: [
          { roster: ['stalker', 'stalker', 'stalker'], eliteIndices: [2], affinities: ['void'], night: true },
          { roster: ['stalker', 'stalker', 'goliath'], eliteIndices: [2], affinities: ['cryo'], night: true },
        ],
      },
      {
        id: 'twin-champions',
        title: 'Twin Elemental Champions',
        objective: 'Defeat the Cryo and Solar Champions',
        kind: 'boss',
        waves: [
          {
            roster: ['jackal', 'goliath', 'goliath'],
            eliteIndices: [1, 2],
            affinities: ['cryo', 'solar'],
            bossIndex: 1,
            bossName: 'CRYO CHAMPION',
            bossHpMul: 1.55,
            night: true,
          },
        ],
      },
    ],
  },
  {
    id: 'solar',
    title: 'Operation Solar Anvil',
    shortTitle: 'SOLAR ANVIL',
    sector: 'Stillwater Ridge',
    tagline: 'Escort a hopping Survey Beacon, silence Mortar Batteries, and duel the Vanguard Overlord.',
    // Verified clear of Stillwater Lagoon & all LANDMARK_EXCLUSIONS (+25 m beyond mesa margin).
    anchor: { x: -150, z: -3 },
    stagingOffset: { x: 20, z: 14 },
    parGoldSec: 175,
    parSilverSec: 255,
    baseReward: { sungold: 65, core: 3, xp: 200 },
    stages: [
      {
        id: 'survey-beacon',
        title: 'Autonomous Survey Beacon',
        objective: 'Defend the Survey Beacon across 2 relay hops',
        kind: 'relay',
        hopDurationSec: 20,
        perimeterRadius: 28,
        hopOffsets: [
          { x: 0, z: 0 },
          { x: -18, z: -22 },
        ],
        waves: [
          { roster: ['jackal', 'jackal', 'goliath'], eliteIndices: [], night: false },
          { roster: ['stalker', 'stalker', 'goliath'], eliteIndices: [2], affinities: ['solar'], night: false },
        ],
      },
      {
        id: 'mortar-battery',
        title: 'Neutralize Mortar Battery',
        objective: 'Destroy 3 Mortar Battery emplacements behind Raider cover',
        kind: 'destroy',
        targetKind: 'mortar',
        targetLabel: 'MORTAR BATTERY',
        targetHp: 145,
        targetOffsets: [
          { x: -18, z: -12 },
          { x: 0, z: -20 },
          { x: 18, z: -12 },
        ],
        waves: [
          { roster: ['jackal', 'stalker', 'goliath', 'goliath'], eliteIndices: [3], affinities: ['void'], night: false },
        ],
      },
      {
        id: 'vanguard-overlord',
        title: 'Vanguard Overlord Duel',
        objective: 'Defeat the Vanguard Overlord and flanking Stalkers',
        kind: 'boss',
        waves: [
          {
            roster: ['stalker', 'stalker', 'goliath'],
            eliteIndices: [0, 2],
            affinities: ['void', 'solar'],
            bossIndex: 2,
            bossName: 'VANGUARD OVERLORD',
            bossHpMul: 2.15,
            night: false,
          },
        ],
      },
    ],
  },
];

export const OPERATION_BY_ID = Object.fromEntries(OPERATIONS.map((op) => [op.id, op]));

function normalizeDifficulty(id) {
  return typeof id === 'string' && Object.hasOwn(DIFFICULTY_BY_ID, id) ? id : 'standard';
}

export function formatOperationTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  const total = Math.max(0, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Deterministic Bronze / Silver / Gold medal calculation from clear time,
// tactical bonuses (crits, elemental reactions, zero-down bonus), mutators, and downs.
export function gradeOperation({ opId, difficulty = 'standard', elapsedSec = 0, downs = 0, crits = 0, reactions = 0, mutators = [] }) {
  const op = OPERATION_BY_ID[opId];
  const diff = DIFFICULTY_BY_ID[normalizeDifficulty(difficulty)];
  if (!op) throw new Error(`Unknown operation: ${opId}`);
  const cleanTime = Math.max(1, Number(elapsedSec) || 1);
  const cleanDowns = Math.max(0, Math.floor(Number(downs) || 0));
  const cleanCrits = Math.max(0, Math.floor(Number(crits) || 0));
  const cleanReactions = Math.max(0, Math.floor(Number(reactions) || 0));
  const mut = mutatorRewardBonus(mutators);

  const skillBonusSec = Math.min(25, cleanCrits * 0.75 + cleanReactions * 2.5);
  const noDownBonusSec = cleanDowns === 0 ? 10 : 0;
  const downPenaltySec = cleanDowns * 12;
  const effectiveSec = Math.max(1, cleanTime - skillBonusSec - noDownBonusSec + downPenaltySec);

  let medal = 'bronze';
  if (effectiveSec <= op.parGoldSec) medal = 'gold';
  else if (effectiveSec <= op.parSilverSec) medal = 'silver';

  const medalMul = MEDAL_REWARD_MUL[medal];
  const sungold = Math.round(op.baseReward.sungold * diff.rewardMul * medalMul * mut.rewardMul);
  const core = Math.max(1, Math.round(op.baseReward.core * diff.rewardMul * (medal === 'gold' ? 1.35 : medal === 'silver' ? 1.15 : 1))) + mut.bonusCores;
  const xp = Math.round(op.baseReward.xp * diff.xpMul * medalMul * mut.xpMul);

  return {
    opId: op.id,
    difficulty: diff.id,
    mutators: mut.ids,
    mutatorMul: mut.rewardMul,
    medal,
    medalLabel: MEDAL_LABELS[medal],
    elapsedSec: Number(cleanTime.toFixed(2)),
    effectiveSec: Number(effectiveSec.toFixed(2)),
    downs: cleanDowns,
    crits: cleanCrits,
    reactions: cleanReactions,
    noDownBonus: cleanDowns === 0,
    rewards: { sungold, core, xp },
  };
}

// Sanitize persisted Codex operation records into a clean canonical map.
export function readOperations(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const op of OPERATIONS) {
    const rec = raw[op.id];
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) continue;
    const tiers = {};
    let bestMedal = null;
    let bestSec = null;
    let clears = 0;

    if (rec.tiers && typeof rec.tiers === 'object' && !Array.isArray(rec.tiers)) {
      for (const diffId of DIFFICULTY_IDS) {
        const t = rec.tiers[diffId];
        if (!t || typeof t !== 'object') continue;
        const medal = MEDALS.includes(t.medal) ? t.medal : null;
        const sec = Number.isFinite(t.bestSec) && t.bestSec > 0 ? Number(t.bestSec.toFixed(2)) : null;
        const c = Number.isInteger(t.clears) && t.clears > 0 ? t.clears : (medal || sec ? 1 : 0);
        if (!medal && !sec && !c) continue;
        tiers[diffId] = { medal: medal || 'bronze', bestSec: sec, clears: c };
        clears += c;
        if (!bestMedal || MEDAL_RANK[tiers[diffId].medal] > MEDAL_RANK[bestMedal]) bestMedal = tiers[diffId].medal;
        if (sec !== null && (bestSec === null || sec < bestSec)) bestSec = sec;
      }
    }

    const topMedal = MEDALS.includes(rec.bestMedal) ? rec.bestMedal : null;
    if (topMedal && (!bestMedal || MEDAL_RANK[topMedal] > MEDAL_RANK[bestMedal])) bestMedal = topMedal;
    const topSec = Number.isFinite(rec.bestSec) && rec.bestSec > 0 ? Number(rec.bestSec.toFixed(2)) : null;
    if (topSec !== null && (bestSec === null || topSec < bestSec)) bestSec = topSec;
    if (Number.isInteger(rec.clears) && rec.clears > clears) clears = rec.clears;

    if (clears > 0 || bestMedal || bestSec !== null) {
      const bestMutators = Number.isInteger(rec.bestMutators) && rec.bestMutators >= 0
        ? Math.min(MUTATORS.length, rec.bestMutators)
        : 0;
      out[op.id] = {
        bestMedal: bestMedal || 'bronze',
        bestSec,
        clears: Math.max(1, clears),
        ...(bestMutators > 0 ? { bestMutators } : {}),
        tiers,
      };
    }
  }
  return out;
}

export function recordOperationClear(store, opId, difficulty, medal, elapsedSec, mutators = []) {
  const op = OPERATION_BY_ID[opId];
  if (!op || !MEDALS.includes(medal)) return null;
  const diffId = normalizeDifficulty(difficulty);
  const sec = Math.max(1, Number((Number(elapsedSec) || 1).toFixed(2)));
  const mutCount = normalizeMutators(mutators).length;

  const prev = store[opId];
  const firstClear = !prev;
  const prevMedal = prev?.bestMedal ?? null;
  const prevSec = prev?.bestSec ?? null;

  const entry = prev
    ? { ...prev, tiers: { ...prev.tiers } }
    : { bestMedal: medal, bestSec: sec, clears: 0, tiers: {} };

  entry.clears += 1;
  if (!prevMedal || MEDAL_RANK[medal] > MEDAL_RANK[prevMedal]) entry.bestMedal = medal;
  if (prevSec === null || sec < prevSec) entry.bestSec = sec;
  if (mutCount > (entry.bestMutators || 0)) entry.bestMutators = mutCount;

  const prevTier = entry.tiers[diffId];
  const nextTier = prevTier
    ? {
      medal: MEDAL_RANK[medal] > MEDAL_RANK[prevTier.medal] ? medal : prevTier.medal,
      bestSec: prevTier.bestSec === null || sec < prevTier.bestSec ? sec : prevTier.bestSec,
      clears: (prevTier.clears || 0) + 1,
    }
    : { medal, bestSec: sec, clears: 1 };
  entry.tiers[diffId] = nextTier;
  store[opId] = entry;

  return {
    firstClear,
    improvedMedal: !prevMedal || MEDAL_RANK[medal] > MEDAL_RANK[prevMedal],
    improvedTime: prevSec === null || sec < prevSec,
    entry,
  };
}

export function hasOperationProgress(store) {
  if (!store || typeof store !== 'object') return false;
  return Object.values(store).some((rec) => rec && (rec.clears > 0 || Boolean(rec.bestMedal)));
}

// Deterministic Pilot XP derived from persisted best medals per operation & tier.
export function operationXp(store) {
  if (!store || typeof store !== 'object') return 0;
  let total = 0;
  for (const op of OPERATIONS) {
    const rec = store[op.id];
    if (!rec) continue;
    let countedTier = false;
    for (const diffId of DIFFICULTY_IDS) {
      const t = rec.tiers?.[diffId];
      if (!t?.medal) continue;
      countedTier = true;
      const diff = DIFFICULTY_BY_ID[diffId];
      total += Math.round(op.baseReward.xp * diff.xpMul * MEDAL_REWARD_MUL[t.medal]);
    }
    if (!countedTier && rec.bestMedal) {
      total += Math.round(op.baseReward.xp * MEDAL_REWARD_MUL[rec.bestMedal]);
    }
  }
  return total;
}

const STAGE_CLEAR_PAUSE_SEC = 2.2;

// Pure state machine driving an active 3-stage Combat Operation.
// World integration supplies callbacks or polls events returned by tick/mutations.
export class OperationRunner {
  constructor({ onEvent = null } = {}) {
    this.onEvent = onEvent;
    this.reset();
  }

  reset() {
    this.state = 'idle'; // 'idle' | 'active' | 'stageClear' | 'downed' | 'completed' | 'aborted'
    this.op = null;
    this.difficulty = DIFFICULTY_BY_ID.standard;
    this.mutators = [];
    this.mutatorEffects = computeMutatorEffects([]);
    this.stageIndex = 0;
    this.elapsedSec = 0;
    this.checkpointElapsedSec = 0;
    this.stageElapsedSec = 0;
    this.stageClearTimer = 0;
    this.downs = 0;
    this.crits = 0;
    this.reactions = 0;
    this.kills = 0;
    // Per-stage objective tracking
    this.holdSec = 0;
    this.hopIndex = 0;
    this.targetsTotal = 0;
    this.targetsDestroyed = 0;
    this.waveIndex = 0;
    this.waveSpawnTimer = 0;
    this.outOfPerimeter = false;
    this.result = null;
  }

  isRunning() {
    return this.state === 'active' || this.state === 'stageClear' || this.state === 'downed';
  }

  get stage() {
    return this.op?.stages?.[this.stageIndex] ?? null;
  }

  get activeAnchor() {
    if (!this.op) return null;
    const st = this.stage;
    if (st?.kind === 'relay' && st.hopOffsets?.[this.hopIndex]) {
      const off = st.hopOffsets[this.hopIndex];
      return { x: this.op.anchor.x + off.x, z: this.op.anchor.z + off.z };
    }
    return { x: this.op.anchor.x, z: this.op.anchor.z };
  }

  get stagingPoint() {
    if (!this.op) return null;
    return {
      x: this.op.anchor.x + this.op.stagingOffset.x,
      z: this.op.anchor.z + this.op.stagingOffset.z,
    };
  }

  start(opId, difficulty = 'standard', mutators = []) {
    const op = OPERATION_BY_ID[opId];
    if (!op) throw new Error(`Unknown operation: ${opId}`);
    this.reset();
    this.op = op;
    this.difficulty = DIFFICULTY_BY_ID[normalizeDifficulty(difficulty)];
    this.mutators = normalizeMutators(mutators);
    this.mutatorEffects = computeMutatorEffects(this.mutators);
    this.stageIndex = 0;
    this.checkpointElapsedSec = 0;
    this._enterStage(0, { isRetry: false });
    return { op: this.op, difficulty: this.difficulty, mutators: this.mutators, stage: this.stage, stageIndex: 0 };
  }

  _enterStage(index, { isRetry = false } = {}) {
    const st = this.op.stages[index];
    this.stageIndex = index;
    this.state = 'active';
    this.stageElapsedSec = 0;
    this.stageClearTimer = 0;
    this.holdSec = 0;
    this.hopIndex = 0;
    this.targetsTotal = st.targetOffsets?.length ?? 0;
    this.targetsDestroyed = 0;
    this.waveIndex = 0;
    this.waveSpawnTimer = st.waveIntervalSec ?? 0;
    this.outOfPerimeter = false;
    if (!isRetry) this.checkpointElapsedSec = this.elapsedSec;
    else this.elapsedSec = this.checkpointElapsedSec;

    this.onEvent?.('stageStart', {
      op: this.op,
      difficulty: this.difficulty,
      stage: st,
      stageIndex: index,
      stageCount: this.op.stages.length,
      isRetry,
      anchor: this.activeAnchor,
      wave: st.waves?.[0] ?? null,
    });
  }

  recordCrit() {
    if (this.state === 'active') this.crits += 1;
  }

  recordReaction() {
    if (this.state === 'active') this.reactions += 1;
  }

  recordKill() {
    if (this.state === 'active') this.kills += 1;
  }

  recordTargetDestroyed() {
    if (this.state !== 'active' || this.targetsTotal <= 0) return false;
    this.targetsDestroyed = Math.min(this.targetsTotal, this.targetsDestroyed + 1);
    this.onEvent?.('targetDestroyed', {
      op: this.op,
      stage: this.stage,
      destroyed: this.targetsDestroyed,
      total: this.targetsTotal,
    });
    return true;
  }

  onPlayerDown() {
    if (this.state !== 'active' && this.state !== 'stageClear') return false;
    this.downs += 1;
    this.state = 'downed';
    this.onEvent?.('playerDown', {
      op: this.op,
      difficulty: this.difficulty,
      stage: this.stage,
      stageIndex: this.stageIndex,
      downs: this.downs,
    });
    return true;
  }

  retryCheckpoint() {
    if (this.state !== 'downed' || !this.op) return false;
    this._enterStage(this.stageIndex, { isRetry: true });
    return true;
  }

  abort() {
    if (!this.isRunning()) return false;
    const prev = { op: this.op, difficulty: this.difficulty, stageIndex: this.stageIndex };
    this.state = 'aborted';
    this.onEvent?.('aborted', prev);
    this.reset();
    return true;
  }

  _completeStage() {
    const completedStage = this.stage;
    const completedIndex = this.stageIndex;
    if (completedIndex + 1 >= this.op.stages.length) {
      this.state = 'completed';
      this.result = gradeOperation({
        opId: this.op.id,
        difficulty: this.difficulty.id,
        elapsedSec: this.elapsedSec,
        downs: this.downs,
        crits: this.crits,
        reactions: this.reactions,
        mutators: this.mutators,
      });
      this.onEvent?.('completed', {
        op: this.op,
        difficulty: this.difficulty,
        result: this.result,
      });
      return;
    }
    this.state = 'stageClear';
    this.stageClearTimer = STAGE_CLEAR_PAUSE_SEC;
    this.onEvent?.('stageClear', {
      op: this.op,
      difficulty: this.difficulty,
      stage: completedStage,
      stageIndex: completedIndex,
      nextStage: this.op.stages[completedIndex + 1],
    });
  }

  // Step the operation clock and evaluate stage completion / reinforcement waves.
  // `playerPos` is `{ x, z }`, `hostilesRemaining` is living operation raiders.
  tick(dt, { playerPos = null, hostilesRemaining = 0 } = {}) {
    if (dt <= 0 || !this.op) return;
    if (this.state === 'stageClear') {
      this.stageClearTimer -= dt;
      if (this.stageClearTimer <= 0) {
        this._enterStage(this.stageIndex + 1, { isRetry: false });
      }
      return;
    }
    if (this.state !== 'active') return;

    this.elapsedSec += dt;
    this.stageElapsedSec += dt;
    const st = this.stage;
    const anchor = this.activeAnchor;
    const distToAnchor = playerPos && anchor
      ? Math.hypot(playerPos.x - anchor.x, playerPos.z - anchor.z)
      : 0;

    if (st.kind === 'hold') {
      const inZone = distToAnchor <= (st.perimeterRadius ?? 28);
      this.outOfPerimeter = !inZone;
      if (inZone) this.holdSec = Math.min(st.durationSec, this.holdSec + dt);
      if (st.waves && this.waveIndex + 1 < st.waves.length) {
        this.waveSpawnTimer -= dt;
        if (this.waveSpawnTimer <= 0 || hostilesRemaining === 0) {
          this.waveIndex += 1;
          this.waveSpawnTimer = st.waveIntervalSec ?? 18;
          this.onEvent?.('spawnWave', {
            op: this.op,
            difficulty: this.difficulty,
            stage: st,
            wave: st.waves[this.waveIndex],
            waveIndex: this.waveIndex,
            anchor,
          });
        }
      }
      if (this.holdSec >= st.durationSec) this._completeStage();
      return;
    }

    if (st.kind === 'relay') {
      const inZone = distToAnchor <= (st.perimeterRadius ?? 28);
      this.outOfPerimeter = !inZone;
      if (inZone) this.holdSec = Math.min(st.hopDurationSec, this.holdSec + dt);
      if (this.holdSec >= st.hopDurationSec) {
        const nextHop = this.hopIndex + 1;
        if (nextHop < (st.hopOffsets?.length ?? 2)) {
          this.hopIndex = nextHop;
          this.holdSec = 0;
          this.outOfPerimeter = false;
          this.waveIndex = Math.min(st.waves.length - 1, nextHop);
          const nextAnchor = this.activeAnchor;
          this.onEvent?.('relayHop', {
            op: this.op,
            difficulty: this.difficulty,
            stage: st,
            hopIndex: nextHop,
            hopCount: st.hopOffsets.length,
            anchor: nextAnchor,
            wave: st.waves[this.waveIndex] ?? null,
          });
        } else {
          this._completeStage();
        }
      }
      return;
    }

    if (st.kind === 'destroy') {
      if (this.targetsDestroyed >= this.targetsTotal) {
        this._completeStage();
      }
      return;
    }

    if (st.kind === 'breach') {
      if (this.targetsDestroyed >= this.targetsTotal && hostilesRemaining === 0) {
        this._completeStage();
      }
      return;
    }

    if (st.kind === 'survive') {
      if (hostilesRemaining === 0) {
        if (this.waveIndex + 1 < (st.waves?.length ?? 1)) {
          this.waveIndex += 1;
          this.onEvent?.('spawnWave', {
            op: this.op,
            difficulty: this.difficulty,
            stage: st,
            wave: st.waves[this.waveIndex],
            waveIndex: this.waveIndex,
            anchor,
          });
        } else {
          this._completeStage();
        }
      }
      return;
    }

    if (st.kind === 'boss') {
      if (hostilesRemaining === 0) {
        this._completeStage();
      }
    }
  }

  getHudState({ hostilesRemaining = 0 } = {}) {
    if (!this.isRunning() || !this.op) return null;
    const st = this.stage;
    const stageTag = `S${this.stageIndex + 1}/${this.op.stages.length}`;
    if (this.state === 'stageClear') {
      return {
        active: true,
        nightfall: Boolean(st?.waves?.[this.waveIndex]?.night),
        label: `${this.op.shortTitle} · ${stageTag} CLEAR · ADVANCING`,
      };
    }
    if (this.state === 'downed') {
      return {
        active: true,
        nightfall: false,
        label: `${this.op.shortTitle} · ${stageTag} CHECKPOINT · SUIT DOWN`,
      };
    }

    let detail = '';
    if (st.kind === 'hold') {
      const rem = Math.max(0, Math.ceil(st.durationSec - this.holdSec));
      detail = this.outOfPerimeter ? `RETURN TO PERIMETER · ${rem}s` : `HOLD UPLINK ${rem}s`;
    } else if (st.kind === 'relay') {
      const rem = Math.max(0, Math.ceil(st.hopDurationSec - this.holdSec));
      const hopTag = `HOP ${this.hopIndex + 1}/${st.hopOffsets.length}`;
      detail = this.outOfPerimeter ? `RETURN TO BEACON (${hopTag})` : `${hopTag} · ${rem}s`;
    } else if (st.kind === 'destroy') {
      detail = `${st.targetLabel}S ${this.targetsDestroyed}/${this.targetsTotal}`;
    } else if (st.kind === 'breach') {
      detail = `PYLONS ${this.targetsDestroyed}/${this.targetsTotal} · ${hostilesRemaining} HOSTILE${hostilesRemaining === 1 ? '' : 'S'}`;
    } else if (st.kind === 'survive') {
      detail = `WAVE ${this.waveIndex + 1}/${st.waves.length} · ${hostilesRemaining} LEFT`;
    } else {
      detail = `${hostilesRemaining} HOSTILE${hostilesRemaining === 1 ? '' : 'S'}`;
    }

    const mutSuffix = this.mutators.length ? ` · +${this.mutators.length}M` : '';
    return {
      active: true,
      nightfall: Boolean(st.waves?.[this.waveIndex]?.night),
      label: `${this.op.shortTitle} [${this.difficulty.short}${mutSuffix}] · ${stageTag} · ${detail}`,
    };
  }

  getGoalState({ hostilesRemaining = 0 } = {}) {
    if (!this.isRunning() || !this.op) return null;
    const st = this.stage;
    const anchor = this.activeAnchor;
    let text = `${this.op.title} (${this.stageIndex + 1}/3): ${st.objective}`;
    if (st.kind === 'hold') {
      const rem = Math.max(0, Math.ceil(st.durationSec - this.holdSec));
      text = this.outOfPerimeter
        ? `Return to Relay Uplink perimeter (${rem}s left)`
        : `Hold Relay Uplink (${rem}s left)`;
    } else if (st.kind === 'relay') {
      const rem = Math.max(0, Math.ceil(st.hopDurationSec - this.holdSec));
      text = this.outOfPerimeter
        ? `Return to Survey Beacon Hop ${this.hopIndex + 1}/${st.hopOffsets.length}`
        : `Defend Survey Beacon Hop ${this.hopIndex + 1}/${st.hopOffsets.length} (${rem}s left)`;
    } else if (st.kind === 'destroy' || st.kind === 'breach') {
      text = `${st.title} (${this.targetsDestroyed}/${this.targetsTotal})`;
    } else if (st.kind === 'survive') {
      text = `${st.title} · Wave ${this.waveIndex + 1}/${st.waves.length} (${hostilesRemaining} left)`;
    } else if (st.kind === 'boss') {
      text = `${st.title} (${hostilesRemaining} hostile${hostilesRemaining === 1 ? '' : 's'})`;
    }
    return { text, anchor };
  }
}
