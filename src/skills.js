// Character Development & 3-Branch Exo-Suit Skill Tree (Borderlands 4 / NMS style).
// Computes Pilot XP, Level, Rank, and Skill Points directly from Codex expedition
// mastery, persists unlocked skills in `codex.skills`, supports instant Respec,
// and exposes live gameplay modifiers for combat, traversal, mining & visor tech.

export const SKILL_BRANCHES = [
  {
    id: 'vanguard',
    name: 'VANGUARD',
    subtitle: 'Combat & Suit Shields',
    color: '#ff7a6a',
    icon: '⚔',
  },
  {
    id: 'surveyor',
    name: 'SURVEYOR',
    subtitle: 'Mobility & Thrusters',
    color: '#7ef6ff',
    icon: '⚡',
  },
  {
    id: 'resonator',
    name: 'RESONATOR',
    subtitle: 'Visor, Mining & Choir Tech',
    color: '#e5a4ff',
    icon: '✦',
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
    id: 'van_lance', branch: 'vanguard', tier: 4, requires: 'van_siphon',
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
    id: 'sur_grapple', branch: 'surveyor', tier: 4, requires: 'sur_phase',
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
    id: 'res_choir', branch: 'resonator', tier: 4, requires: 'res_yield',
    name: 'Choir Attunement',
    short: '2× Storm Overcharge',
    desc: 'Doubles Crystal Storm suit supercharge bonuses and expands Solar Shield Pylon domes by +50%.',
  },
];

export const SKILL_BY_ID = Object.fromEntries(SKILLS.map((s) => [s.id, s]));

const RANKS = [
  { minLevel: 1, title: 'Cadet Surveyor' },
  { minLevel: 3, title: 'Field Explorer' },
  { minLevel: 5, title: 'Exo-Vanguard' },
  { minLevel: 8, title: 'Choir Harmonicist' },
  { minLevel: 11, title: 'Apex Pathfinder' },
];

export function computePilotProgress(codex) {
  if (!codex) {
    return { xp: 0, level: 1, rank: RANKS[0].title, xpInLevel: 0, xpForNext: 180, totalPoints: 1, spentPoints: 0, availablePoints: 1 };
  }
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
    + (codex.wreckSalvaged ? 120 : 0);

  let level = 1;
  let rem = xp;
  let need = 180;
  while (rem >= need && level < 15) {
    rem -= need;
    level++;
    need = 180 + (level - 1) * 70;
  }
  const totalPoints = Math.min(SKILLS.length, level); // Level 1 grants 1 starter SP!
  const spentPoints = codex.skills?.size || 0;
  const availablePoints = Math.max(0, totalPoints - spentPoints);
  let rank = RANKS[0].title;
  for (const r of RANKS) if (level >= r.minLevel) rank = r.title;
  return { xp, level, rank, xpInLevel: rem, xpForNext: need, totalPoints, spentPoints, availablePoints };
}

export function skillState(codex, skillId) {
  const s = SKILL_BY_ID[skillId];
  if (!s) return 'unknown';
  if (codex?.skills?.has(skillId)) return 'unlocked';
  if (s.requires && !codex?.skills?.has(s.requires)) return 'locked';
  const prog = computePilotProgress(codex);
  return prog.availablePoints > 0 ? 'available' : 'need-sp';
}

export function skillUnlockBlockReason(codex, skillId) {
  const s = SKILL_BY_ID[skillId];
  if (!s) return '';
  const state = skillState(codex, skillId);
  if (state === 'locked') {
    const req = s.requires ? SKILL_BY_ID[s.requires] : null;
    return req
      ? `Unlock ${req.name} first to unlock ${s.name}.`
      : `Unlock the previous tier first to unlock ${s.name}.`;
  }
  if (state === 'need-sp') {
    return `Need 1 skill point to unlock ${s.name}. Earn XP from visor scans, surveys, or milestones.`;
  }
  return '';
}

export function unlockSkill(codex, skillId) {
  if (!codex || skillState(codex, skillId) !== 'available') return false;
  return codex.unlockSkill(skillId);
}

export function respecSkills(codex) {
  if (!codex || !codex.skills?.size) return false;
  return codex.respecSkills();
}

export function computeSkillMods(codex) {
  const has = (id) => Boolean(codex?.skills?.has(id));
  return {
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
