// Progress is derived from discoveries. Keep skill IDs stable across builds.
import { JET_BURN_SECONDS } from './inventory.js';
import { operationXp } from './operations.js';

export const SKILL_BRANCHES = [
  {
    id: 'vanguard',
    name: 'VANGUARD',
    subtitle: 'Combat & Suit Shields',
    color: '#ff7a6a',
    focus: 'Survive a firefight',
  },
  {
    id: 'surveyor',
    name: 'SURVEYOR',
    subtitle: 'Mobility & Thrusters',
    color: '#7ef6ff',
    focus: 'Cross the mesas',
  },
  {
    id: 'resonator',
    name: 'RESONATOR',
    subtitle: 'Visor, Mining & Choir Tech',
    color: '#e5a4ff',
    focus: 'Work the field',
  },
];

export const SKILLS = [
  // --- VANGUARD (Combat & Shields) ---
  {
    id: 'van_plating', branch: 'vanguard', tier: 1, requires: null,
    name: 'Capacitor Plating',
    short: '+35 Max Shield',
    desc: 'Reinforces Exo-Suit emitter mesh for +35 max Shield and +30% faster shield recharge.',
  },
  {
    id: 'van_bolts', branch: 'vanguard', tier: 2, requires: 'van_plating',
    name: 'Overclocked Bolts',
    short: '+30% Blaster Damage',
    desc: 'Overvolts plasma chamber rails for +30% Blaster bolt damage against Wardens and Overlords.',
  },
  {
    id: 'van_siphon', branch: 'vanguard', tier: 3, requires: 'van_bolts',
    name: 'Harmonic Siphon',
    short: '+18 Shield on Kill',
    desc: 'Warden takedowns siphon +18 harmonic charge directly into your Suit Shield.',
  },
  {
    id: 'van_relay', branch: 'vanguard', tier: 2, requires: 'van_plating',
    name: 'Fast Relay',
    short: 'Recharge 1.5s sooner',
    desc: 'Shield regeneration starts 3.5 seconds after the last hit. Break line of sight to recover.',
  },
  {
    id: 'van_guard', branch: 'vanguard', tier: 3, requires: 'van_relay',
    name: 'Mirror Guard',
    short: 'Parry vault fire',
    desc: 'Dash at impact to deflect a vault Warden hit. Gain 2 seconds of Overclock for +40% damage.',
  },
  {
    id: 'van_lance', branch: 'vanguard', tier: 4, requires: 'van_siphon', alternate: 'van_guard',
    name: 'Apex Lance',
    short: '+45% Lance & Slam',
    desc: 'Supercharges aimed Plasma Lance shots and aerial Ground-Slam shockwaves by +45% damage.',
  },

  // --- SURVEYOR (Mobility & Traversal) ---
  {
    id: 'sur_servos', branch: 'surveyor', tier: 1, requires: null,
    name: 'Strider Servos',
    short: '+15% Move Speed',
    desc: 'Boosts leg actuator torque for +15% walking/sprint pace and longer downhill Power Slides.',
  },
  {
    id: 'sur_thrusters', branch: 'surveyor', tier: 2, requires: 'sur_servos',
    name: 'Vectored Thrusters',
    short: '+35% Jetpack Fuel',
    desc: 'Refines backpack vernier nozzles for +35% Jetpack fuel endurance and stronger vertical climb.',
  },
  {
    id: 'sur_phase', branch: 'surveyor', tier: 3, requires: 'sur_thrusters',
    name: 'Phase Capacitors',
    short: '-30% Dash Cooldown',
    desc: 'Cuts Exo-Dash capacitor cooldown by 30% for rapid airborne chaining across canyon mesas.',
  },
  {
    id: 'sur_launch', branch: 'surveyor', tier: 2, requires: 'sur_servos',
    name: 'Spring Heel',
    short: '+20% Slide launch',
    desc: 'Jump during a power slide to launch with 20% more forward speed. Carry that speed into a canyon crossing.',
  },
  {
    id: 'sur_ramjet', branch: 'surveyor', tier: 3, requires: 'sur_launch',
    name: 'Ramjet',
    short: '+12% Fuel on air dash',
    desc: 'Dash in midair to recover 12% of a full jetpack tank. Chain dashes between burns to stay aloft.',
  },
  {
    id: 'sur_grapple', branch: 'surveyor', tier: 4, requires: 'sur_phase', alternate: 'sur_ramjet',
    name: 'Kinetic Grapple',
    short: '+35% Grapple Fling',
    desc: 'Adds +15m Grappling Hook reach and +35% release fling momentum for soaring mesa vaults.',
  },

  // --- RESONATOR (Tech, Visor & Yield) ---
  {
    id: 'res_visor', branch: 'resonator', tier: 1, requires: null,
    name: 'Neural Visor',
    short: '+40% Visor Speed',
    desc: 'Locks Analysis Visor biometric scans 40% faster and expands scan range by +35%.',
  },
  {
    id: 'res_mining', branch: 'resonator', tier: 2, requires: 'res_visor',
    name: 'Resonant Extraction',
    short: '+35% Mining Speed',
    desc: 'Tunes Mining Beam frequency for +35% faster crystal fracture and 25% slower heat buildup.',
  },
  {
    id: 'res_yield', branch: 'resonator', tier: 3, requires: 'res_mining',
    name: 'Frontier Yield',
    short: '+35% Resource Bonus',
    desc: 'Extracts +35% bonus resources from crystal lodes, Visor discoveries, and Auto-Harvester rigs.',
  },
  {
    id: 'res_vent', branch: 'resonator', tier: 2, requires: 'res_visor',
    name: 'Early Vent',
    short: 'Vent at 28% heat',
    desc: 'Trigger a thermal vent at 28% heat instead of 42%, on either the blaster or mining beam. Overclock lasts 3.5 seconds.',
  },
  {
    id: 'res_pulse', branch: 'resonator', tier: 3, requires: 'res_vent',
    name: 'Biofeedback',
    short: 'Scan to Overclock',
    desc: 'Cool idle tools 30% faster. Each new biometric scan dumps heat and grants 3.5 seconds of Overclock.',
  },
  {
    id: 'res_choir', branch: 'resonator', tier: 4, requires: 'res_yield', alternate: 'res_pulse',
    name: 'Choir Attunement',
    short: '2× Storm Overcharge',
    desc: 'Doubles Crystal Storm suit supercharge bonuses and expands Solar Shield Pylon domes by +50%.',
  },
];

export const SKILL_BY_ID = Object.fromEntries(SKILLS.map((s) => [s.id, s]));

export function suitVitals(weave, sk) {
  return { max: (weave ? 175 : 100) + sk.shieldBonus, regen: 24 * sk.shieldRegenMul, delay: sk.regenDelay ?? 5 };
}

const RANKS = [
  { minLevel: 1, title: 'Cadet Surveyor' },
  { minLevel: 3, title: 'Field Explorer' },
  { minLevel: 5, title: 'Exo-Vanguard' },
  { minLevel: 8, title: 'Choir Harmonicist' },
  { minLevel: 11, title: 'Apex Pathfinder' },
];

const MAX_LEVEL = 15;

export function computePilotProgress(codex) {
  codex ??= {};
  const xp = (codex.crystals?.size || 0) * 20
    + (codex.scannedBio?.size || 0) * 70
    + (codex.caches?.size || 0) * 45
    + (codex.milestones?.size || 0) * 90
    + (codex.logs?.size || 0) * 40
    + (codex.zones?.size || 0) * 15
    + (codex.gear?.size || 0) * 80
    + (codex.upgrades?.size || 0) * 65
    + (codex.gates?.size || 0) * 35
    + (codex.hullNodes?.size || 0) * 50
    + (codex.songs?.size || 0) * 75
    + (codex.fieldSurveys?.size || 0) * 75
    + (codex.dispatches?.size || 0) * 120
    + (codex.armory?.mods?.length || 0) * 50
    + (codex.shipArmory?.mods?.length || 0) * 60
    + (codex.clearedSectors?.size || 0) * 100
    + (codex.phaseRifts?.size || 0) * 110
    + (codex.skyRails?.size || 0) * 90
    + (codex.skyIslands?.size || 0) * 110
    + (codex.choirVaults?.size || 0) * 120
    + (codex.anomalies?.size || 0) * 110
    + (codex.evaPods?.size || 0) * 55
    + (codex.cyberware?.owned?.length || 0) * 75
    + (codex.exocraftMods?.owned?.length || 0) * 55
    + (codex.bounties?.completedCount || 0) * 85
    + (codex.bounties?.dispatchXp || 0)
    + operationXp(codex.operations)
    + (codex.wreckSalvaged ? 120 : 0);

  let level = 1;
  let rem = xp;
  let need = 180;
  while (rem >= need && level < MAX_LEVEL) {
    rem -= need;
    level++;
    need = 180 + (level - 1) * 70;
  }
  const totalPoints = Math.min(SKILLS.length, level); // Level 1 grants 1 starter SP!
  let spentPoints = 0;
  for (const id of codex.skills ?? []) if (Object.hasOwn(SKILL_BY_ID, id)) spentPoints++;
  const availablePoints = Math.max(0, totalPoints - spentPoints);
  let rank = RANKS[0].title;
  for (const r of RANKS) if (level >= r.minLevel) rank = r.title;
  const capped = level === MAX_LEVEL;
  return {
    xp, level, rank, maxLevel: MAX_LEVEL, xpInLevel: capped ? 0 : rem,
    xpForNext: capped ? 0 : need, totalPoints, spentPoints, availablePoints,
  };
}

// Either path reaches the same capstone. A leaf can come off a complete
// diamond as long as the other route still powers the capstone.
function powered(skills, skill, omit) {
  const active = (id) => id && id !== omit && skills?.has(id);
  return !skill.requires || active(skill.requires) || active(skill.alternate);
}

export function skillState(codex, skillId) {
  if (!Object.hasOwn(SKILL_BY_ID, skillId)) return 'unknown';
  if (codex?.skills?.has(skillId)) return 'unlocked';
  if (!powered(codex?.skills, SKILL_BY_ID[skillId])) return 'locked';
  return computePilotProgress(codex).availablePoints > 0 ? 'available' : 'need-sp';
}

export function skillDependent(codex, id) {
  return SKILLS.find((s) => codex.skills.has(s.id)
    && (s.requires === id || s.alternate === id) && !powered(codex.skills, s, id));
}

export function skillUnlockBlockReason(codex, skillId) {
  const state = skillState(codex, skillId);
  if (state === 'locked') {
    const { requires, alternate } = SKILL_BY_ID[skillId];
    return `Unlock ${SKILL_BY_ID[requires].name}${alternate ? ' or ' + SKILL_BY_ID[alternate].name : ''} first.`;
  }
  if (state === 'need-sp') {
    const p = computePilotProgress(codex);
    return p.level === p.maxLevel ? 'At max level. Refund 1 skill point to switch paths.'
      : `Need 1 skill point. Earn ${p.xpForNext - p.xpInLevel} XP or refund a skill.`;
  }
  return '';
}

// One transaction per decision. A stale tab must recheck the budget and
// prerequisites on the latest save, including a retry after storage failure.
function changeSkills(codex, apply) {
  if (!codex) return false;
  const expedition = codex._expedition;
  if (!codex.edit(() => {
    if (expedition != null && codex._expedition !== expedition) return false;
    return apply();
  })) return false;
  codex.onChange();
  return true;
}

export function unlockSkill(codex, skillId) {
  return changeSkills(codex, () => {
    if (skillState(codex, skillId) !== 'available') return false;
    codex.skills.add(skillId);
  });
}

export function refundSkill(codex, id) {
  return changeSkills(codex, () => {
    if (skillState(codex, id) !== 'unlocked' || skillDependent(codex, id)) return false;
    codex.skills.delete(id);
  });
}

export function respecSkills(codex) {
  const known = () => SKILLS.filter(s => codex?.skills?.has(s.id));
  const requested = known();
  return changeSkills(codex, () => {
    // Do not clear an unseen remote build or IDs from a newer release.
    if (!requested.length || known().length !== requested.length || requested.some(s => !codex.skills.has(s.id))) return false;
    for (const { id } of requested) codex.skills.delete(id);
  });
}

export function computeSkillMods(codex) {
  const has = (id) => Boolean(codex?.skills?.has(id));
  return {
    regenDelay: has('van_relay') ? 3.5 : 5,
    mirrorGuard: has('van_guard'),
    launchMul: has('sur_launch') ? 1.2 : 1,
    dashFuel: has('sur_ramjet') ? 0.12 : 0,
    ventHeat: has('res_vent') ? 0.28 : 0.42,
    coolingMul: has('res_pulse') ? 1.3 : 1,
    scanSurge: has('res_pulse'),
    shieldBonus: has('van_plating') ? 35 : 0,
    shieldRegenMul: has('van_plating') ? 1.3 : 1,
    blasterDmgMul: has('van_bolts') ? 1.3 : 1,
    siphonShield: has('van_siphon') ? 18 : 0,
    lanceDmgMul: has('van_lance') ? 1.45 : 1,
    speedMul: has('sur_servos') ? 1.15 : 1,
    jetMul: has('sur_thrusters') ? 1.35 : 1,
    dashCdMul: has('sur_phase') ? 0.7 : 1,
    grappleFlingMul: has('sur_grapple') ? 1.35 : 1,
    grappleRangeBonus: has('sur_grapple') ? 15 : 0,
    visorSpeedMul: has('res_visor') ? 1.4 : 1,
    visorRangeMul: has('res_visor') ? 1.35 : 1,
    miningSpeedMul: has('res_mining') ? 1.35 : 1,
    miningHeatMul: has('res_mining') ? 0.75 : 1,
    yieldMul: has('res_yield') ? 1.35 : 1,
    stormMul: has('res_choir') ? 2.0 : 1,
    pylonRangeMul: has('res_choir') ? 1.5 : 1,
  };
}

// Base performance without temporary weather, heat or movement bonuses.
// Preview and play both use the equipped hardware and the same rounding.
export function suitSystems(pack, sk) {
  const phase = pack.built('phase');
  const tanks = pack.built('tanks');
  return {
    jetBurn: (tanks ? JET_BURN_SECONDS.tanks : JET_BURN_SECONDS.base) * sk.jetMul,
    dashMax: phase ? 3 : 2,
    dashRecharge: (phase ? 0.95 : tanks ? 1.15 : 1.65) * sk.dashCdMul,
    beamRate: 9 * (pack.built('lens') ? 1.8 : 1) * sk.miningSpeedMul * (pack.codex.dispatches?.has('ground-link') ? 1.2 : 1),
    hookRange: (pack.built('cable') ? 80 : 45) + sk.grappleRangeBonus,
  };
}
