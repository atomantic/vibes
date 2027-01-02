// Starship fleet catalog, NMS-style class ratings, live livery themes, and
// gameplay modifiers for SoliStation's playable ships. Pure data + helpers so
// both runtime modules (ship.js, vehicles.js, spaceMining.js, spaceCombat.js,
// inventory.js, ui.js) and Node unit tests share one authoritative spec.

export const SHIP_CLASS_IDS = ['fighter', 'explorer', 'hauler'];

export const SHIP_CLASSES = {
  fighter: {
    id: 'fighter',
    name: 'Ibis-7 Interceptor',
    shortName: 'Ibis-7',
    classCode: 'S',
    classLabel: 'S-CLASS FIGHTER',
    role: 'Dogfight & High-Speed Intercept',
    summary: 'Needle-nose vector hull with swept delta gull-wings, twin plasma cannons, and triple vector afterburners.',
    perks: [
      'Return Fire · Roll through a hit to send it back. Rail shots shatter a relay.',
      '+35% Pulse Cannon & Missile damage',
      '+24% Turn agility & 28% faster Barrel Roll',
      '+18% Top cruise & boost acceleration',
    ],
    stats: {
      damage: 94,
      shield: 72,
      hyperdrive: 78,
      maneuver: 96,
      cargo: 62,
    },
    mods: {
      dmgMul: 1.35,
      fireRateMul: 1.25,
      turnMul: 1.24,
      speedMul: 1.18,
      rollCdMul: 0.72,
      shieldMax: 100,
      hullMax: 60,
      pulseMul: 1.0,
      warpDurMul: 0.9,
      yieldMul: 1.0,
      beamHeatMul: 1.0,
      extraSlots: 0,
    },
    glbUrl: './src/assets/ship_fighter.glb',
    // Ship-local hardpoints (+X nose, +Y up, +Z starboard)
    plumes: [
      [-10.8, 1.65, 0, 1.18],
      [-10.3, 1.55, -2.35, 0.82],
      [-10.3, 1.55, 2.35, 0.82],
    ],
    cannons: [[7.2, 1.8, -5.8], [7.2, 1.8, 5.8]],
    missiles: [[4.5, 0.75, -4.4], [4.5, 0.75, 4.4]],
    beamOrigin: [14.2, 1.15, 0],
    spotlight: [14.6, 1.25, 0],
    cockpitEye: [6.4, 2.55, 0],
    chaseDist: 23,
    chaseHeight: 5.0,
  },

  explorer: {
    id: 'explorer',
    name: 'Kestrel-9 Surveyor',
    shortName: 'Kestrel-9',
    classCode: 'A',
    classLabel: 'A-CLASS EXPLORER',
    role: 'Deep-Space Survey & Solar Warp',
    summary: 'Science-frame surveyor with twin harmonic warp rings, curved iridescent solar-sail outriggers, and panoramic canopy.',
    perks: [
      'Dead Air · Roll through a hit to clear enemy fire and jam guns for 3s.',
      '+45% Pulse Engine fuel efficiency & 28% faster Hyper-Warp',
      '+25% Asteroid ore yield & 22% cooler Phase Mining Beam',
      '+30 Deflector Shield & +2 Star-Cargo Pack slots',
    ],
    stats: {
      damage: 74,
      shield: 84,
      hyperdrive: 98,
      maneuver: 88,
      cargo: 80,
    },
    mods: {
      dmgMul: 1.05,
      fireRateMul: 1.08,
      turnMul: 1.12,
      speedMul: 1.08,
      rollCdMul: 0.88,
      shieldMax: 130,
      hullMax: 80,
      pulseMul: 1.45,
      warpDurMul: 0.72,
      yieldMul: 1.25,
      beamHeatMul: 0.78,
      extraSlots: 2,
    },
    glbUrl: './src/assets/ship_explorer.glb',
    plumes: [
      [-10.5, 1.75, -2.7, 0.98],
      [-10.5, 1.75, 2.7, 0.98],
    ],
    cannons: [[7.2, 1.4, -4.8], [7.2, 1.4, 4.8]],
    missiles: [[5.5, 0.8, -3.9], [5.5, 0.8, 3.9]],
    beamOrigin: [12.8, 1.3, 0],
    spotlight: [13.1, 1.35, 0],
    cockpitEye: [6.4, 2.6, 0],
    chaseDist: 25,
    chaseHeight: 5.4,
  },

  hauler: {
    id: 'hauler',
    name: 'Albatross-IV Hauler',
    shortName: 'Albatross-IV',
    classCode: 'S',
    classLabel: 'S-CLASS HAULER',
    role: 'Heavy Armored Mining & Freight',
    summary: 'Heavy fan-wing dropship with canted VTOL turbine nacelles, underslung hexagonal ore pods, and quad heavy thrusters.',
    perks: [
      'Salvage Field · Roll through a hit to restore 36 shield and 9 hull.',
      '+85% Deflector Shield & double armored hull plating',
      '+65% Asteroid mining yield & 38% slower Phase Beam heat',
      '+4 Star-Cargo Pack slots for long orbital hauls',
    ],
    stats: {
      damage: 80,
      shield: 98,
      hyperdrive: 82,
      maneuver: 66,
      cargo: 98,
    },
    mods: {
      dmgMul: 1.15,
      fireRateMul: 0.95,
      turnMul: 0.86,
      speedMul: 0.93,
      rollCdMul: 1.15,
      shieldMax: 185,
      hullMax: 120,
      pulseMul: 1.15,
      warpDurMul: 0.95,
      yieldMul: 1.65,
      beamHeatMul: 0.62,
      extraSlots: 4,
    },
    glbUrl: './src/assets/ship_hauler.glb',
    plumes: [
      [-10.8, 1.4, -2.15, 0.92],
      [-10.8, 1.4, 2.15, 0.92],
      [-10.8, 2.7, -1.85, 0.82],
      [-10.8, 2.7, 1.85, 0.82],
    ],
    cannons: [[8.2, 1.35, -4.6], [8.2, 1.35, 4.6]],
    missiles: [[5.8, 0.6, -5.2], [5.8, 0.6, 5.2]],
    beamOrigin: [12.2, 1.2, 0],
    spotlight: [12.5, 1.3, 0],
    cockpitEye: [6.6, 2.65, 0],
    chaseDist: 27,
    chaseHeight: 5.8,
  },
};

export const SHIP_THEME_IDS = ['kestrel', 'crimson', 'solar', 'cobalt', 'emerald'];

export const SHIP_THEMES = {
  kestrel: {
    id: 'kestrel',
    name: 'Kestrel Pearl',
    swatch: ['#ece9f2', '#38c7bd', '#2d2840'],
    hull: 0xece9f2,
    dark: 0x2d2840,
    accent: 0x38c7bd,
    metal: 0x9aa0b8,
    canopy: 0x62d9f5,
    glow: 0x7ef6ff,
  },
  crimson: {
    id: 'crimson',
    name: 'Crimson Vector',
    swatch: ['#c93b4b', '#f2e8dc', '#241e2e'],
    hull: 0xd94352,
    dark: 0x241e2e,
    accent: 0xf4e9dc,
    metal: 0x8f94a8,
    canopy: 0xffb86b,
    glow: 0xff8c5a,
  },
  solar: {
    id: 'solar',
    name: 'Solar Vanguard',
    swatch: ['#e8b43c', '#f5f2fa', '#28233a'],
    hull: 0xe8b43c,
    dark: 0x28233a,
    accent: 0xf5f2fa,
    metal: 0x9ba2b8,
    canopy: 0x7ef6ff,
    glow: 0xffdf7a,
  },
  cobalt: {
    id: 'cobalt',
    name: 'Cobalt Stealth',
    swatch: ['#344675', '#6ef3ff', '#1b1d2e'],
    hull: 0x3a4d80,
    dark: 0x1b1d2e,
    accent: 0x5be7ff,
    metal: 0x7a85a3,
    canopy: 0xa68cff,
    glow: 0x88f2ff,
  },
  emerald: {
    id: 'emerald',
    name: 'Emerald Frontier',
    swatch: ['#3d8c73', '#f0b854', '#232836'],
    hull: 0x3f8f76,
    dark: 0x232836,
    accent: 0xf0b854,
    metal: 0x909aa8,
    canopy: 0x8cf5d8,
    glow: 0x7effc4,
  },
};

export function getShipClass(id) {
  return SHIP_CLASSES[id] || SHIP_CLASSES.fighter;
}

export function getShipTheme(id) {
  return SHIP_THEMES[id] || SHIP_THEMES.kestrel;
}

export const SHIP_STAT_META = [
  { key: 'damage', label: 'Damage Potential', color: '#ff6f80' },
  { key: 'shield', label: 'Shield Strength', color: '#6ee7ff' },
  { key: 'hyperdrive', label: 'Hyperdrive / Pulse', color: '#c08dff' },
  { key: 'maneuver', label: 'Maneuverability', color: '#6ff0b4' },
  { key: 'cargo', label: 'Mining & Cargo', color: '#ffd166' },
];

export const MAX_EQUIPPED_SHIP_MODS = 2;

// Craftable, freely swappable Starship Tech Modules that customize any vessel
// in the fleet (up to 2 fitted simultaneously in the Starship Hangar).
export const SHIP_MODS = [
  {
    id: 'scatter_array',
    name: 'Positron Scatter Array',
    short: '3-bolt plasma spread · 1.86× burst',
    perk: 'Splits each twin pulse cannon volley into a tight 3-bolt plasma spread for heavy close-range burst damage.',
    color: '#ff8c5a',
    cost: { ferrite: 30, beryl: 25 },
    statDelta: { damage: 14 },
    scatterBolts: 3,
    scatterDamageMul: 0.62,
  },
  {
    id: 'tachyon_lance',
    name: 'Tachyon Lance Coil',
    short: '+55% velocity · +50% vs shields',
    perk: 'Accelerates cannon bolts by 55%, boosts base damage by 35%, and deals +50% bonus damage against shields and relays.',
    color: '#6ef3ff',
    cost: { sungold: 25, beryl: 30 },
    statDelta: { damage: 16, hyperdrive: 6 },
    boltSpeedMul: 1.55,
    dmgMul: 1.35,
    shieldDmgMul: 1.5,
  },
  {
    id: 'cryo_disruptor',
    name: 'Cryo-Phase Disruptor',
    short: 'Chills foes · Missiles shatter +55%',
    perk: 'Cannon and Phase Beam hits chill hostile craft for 4 s (-40% maneuver and fire rate), siphon +4 shield on hit, and prime +55% Cryo Shatter missile bursts.',
    color: '#7ce8ff',
    cost: { beryl: 35, quartz: 25 },
    statDelta: { damage: 10, shield: 10 },
    cryoSec: 4.0,
    hitShield: 4,
    shatterMul: 1.55,
  },
  {
    id: 'swarm_pod',
    name: 'Swarm Micro-Pod',
    short: 'Quad homing salvo · -20% reload',
    perk: 'Doubles homing micro-missile pods from 2 to 4 per launch and cuts missile reload cooldown by 20%.',
    color: '#ff6bd6',
    cost: { sungold: 30, core: 2 },
    statDelta: { damage: 12, maneuver: 4 },
    missileCount: 4,
    missileCdMul: 0.8,
  },
  {
    id: 'aegis_core',
    name: 'Aegis Reactive Core',
    short: '+40% shield · Roll Aegis Nova',
    perk: 'Raises maximum Deflector Shield by 40%, cuts recharge delay by 30%, and unleashes a 42 m Aegis Nova shockwave on barrel-roll counters.',
    color: '#83ffcd',
    cost: { core: 2, quartz: 30 },
    statDelta: { shield: 20, maneuver: 6 },
    shieldMaxMul: 1.4,
    shieldDelayMul: 0.7,
    aegisNovaRadius: 42,
    aegisNovaDmg: 4,
  },
  {
    id: 'phase_overdrive',
    name: 'Phase Overdrive Siphon',
    short: '5 s Beam Overclock · +25% Pulse',
    perk: 'Extends active Phase Beam Thermal Vent Overclock to 5 s (+60% beam and mining power, +35% cannon cadence) and boosts Pulse Engine speed and refill by 25%.',
    color: '#d49bff',
    cost: { beryl: 30, core: 2 },
    statDelta: { hyperdrive: 16, cargo: 14, maneuver: 8 },
    ventOverclockSec: 5.0,
    ventPowerMul: 1.6,
    ventFireRateMul: 1.35,
    pulseMul: 1.25,
    speedMul: 1.12,
  },
  {
    id: 'rail_capacitor',
    name: 'Hyper-Rail Accelerator',
    short: '+45% vs Boss/Relays · -25% EMP CD',
    perk: 'Channels heavy capital-grade capacitor slugs dealing +45% bonus damage to Sector Frigates and Flagship Relays while expanding EMP Nova radius +25% and cutting cooldown 25%.',
    color: '#ffcb47',
    cost: { sungold: 35, core: 2 },
    statDelta: { damage: 18, hyperdrive: 8 },
    bossDmgMul: 1.45,
    empRadiusMul: 1.25,
    empCdMul: 0.75,
  },
  {
    id: 'tractor_magnet',
    name: 'Grav-Salvage Array',
    short: '+35% Ore Yield · +12 Shield on Crack',
    perk: 'Magnetizes broken asteroids and derelict freighter cargo pods, increasing mineral yield by +35% and restoring +12 Deflector Shield on every fracture.',
    color: '#7fffe0',
    cost: { ferrite: 35, beryl: 30 },
    statDelta: { cargo: 18, shield: 12 },
    yieldMul: 1.35,
    crackShield: 12,
  },
  {
    id: 'prism_beams',
    name: 'Prismatic Phase Splitter',
    short: '+30% Beam Power · -25% Heat · Arcs 34 m',
    perk: 'Supercharges the Phase Mining Beam with +30% power and 25% less heat, while refracting a secondary harmonic beam onto nearby ore asteroids or hostiles within 34 m.',
    color: '#9ef6ff',
    cost: { quartz: 30, beryl: 30, core: 1 },
    statDelta: { damage: 12, cargo: 16 },
    beamPowerMul: 1.3,
    beamHeatMul: 0.75,
    beamChainRadius: 34,
  },
  {
    id: 'chrono_thrusters',
    name: 'Chrono-Vector Afterburners',
    short: '+16% Speed · -22% Roll/EMP · Roll Overdrive',
    perk: 'Raises cruising and boost speed by 16%, cuts Barrel Roll and EMP Nova cooldowns by 22%, and triggers a 2.5 s +35% Overdrive fire-rate surge after every Barrel Roll.',
    color: '#ff9ce6',
    cost: { sungold: 35, ferrite: 25, core: 1 },
    statDelta: { maneuver: 16, hyperdrive: 12 },
    speedMul: 1.16,
    rollCdMul: 0.78,
    empCdMul: 0.78,
    rollSurgeSec: 2.5,
  },
];

export const SHIP_MOD_BY_ID = Object.fromEntries(SHIP_MODS.map((m) => [m.id, m]));

export function readShipArmory(data) {
  const mods = SHIP_MODS
    .map((m) => m.id)
    .filter((id) => Array.isArray(data?.mods) && data.mods.includes(id));
  const owned = new Set(mods);
  const equipped = [];
  if (Array.isArray(data?.equipped)) {
    for (const id of data.equipped) {
      if (typeof id === 'string' && owned.has(id) && !equipped.includes(id) && equipped.length < MAX_EQUIPPED_SHIP_MODS) {
        equipped.push(id);
      }
    }
  }
  return { mods, equipped };
}

export function shipModOwned(codex, modId) {
  return Object.hasOwn(SHIP_MOD_BY_ID, modId) && Boolean(codex?.shipArmory?.mods?.includes(modId));
}

export function equippedShipModIds(codex) {
  const list = codex?.shipArmory?.equipped;
  if (!Array.isArray(list)) return [];
  return list.filter((id) => shipModOwned(codex, id)).slice(0, MAX_EQUIPPED_SHIP_MODS);
}

function equippedShipMods(codex) {
  return equippedShipModIds(codex).map((id) => SHIP_MOD_BY_ID[id]);
}

export function craftShipModBlocked(pack, modId) {
  if (!Object.hasOwn(SHIP_MOD_BY_ID, modId)) return 'unknown';
  if (shipModOwned(pack.codex, modId)) return 'owned';
  const { cost } = SHIP_MOD_BY_ID[modId];
  return Object.entries(cost).every(([item, n]) => pack.count(item) >= n) ? null : 'cost';
}

export function craftShipMod(pack, modId) {
  const { codex } = pack;
  let crafted = false;
  codex.edit(() => {
    if (craftShipModBlocked(pack, modId)) return false;
    for (const [item, n] of Object.entries(SHIP_MOD_BY_ID[modId].cost)) codex.pack[item] -= n;
    if (!codex.shipArmory || typeof codex.shipArmory !== 'object') codex.shipArmory = readShipArmory();
    if (!Array.isArray(codex.shipArmory.mods)) codex.shipArmory.mods = [];
    codex.shipArmory.mods.push(modId);
    // Auto-fit if a tech bay slot is open so freshly crafted hardware pays off immediately.
    if (!Array.isArray(codex.shipArmory.equipped)) codex.shipArmory.equipped = [];
    if (codex.shipArmory.equipped.length < MAX_EQUIPPED_SHIP_MODS && !codex.shipArmory.equipped.includes(modId)) {
      codex.shipArmory.equipped.push(modId);
    }
    crafted = true;
  });
  if (crafted) {
    codex.onChange?.();
    pack.onChange?.('shipModCraft');
  }
  return crafted;
}

export function toggleShipMod(pack, modId, { equip = null } = {}) {
  const { codex } = pack;
  let changed = false;
  codex.edit(() => {
    if (!shipModOwned(codex, modId)) return false;
    if (!Array.isArray(codex.shipArmory.equipped)) codex.shipArmory.equipped = [];
    const idx = codex.shipArmory.equipped.indexOf(modId);
    const wantFit = equip === null ? idx === -1 : Boolean(equip);
    if (wantFit) {
      if (idx !== -1) return false;
      if (codex.shipArmory.equipped.length >= MAX_EQUIPPED_SHIP_MODS) {
        codex.shipArmory.equipped.shift();
      }
      codex.shipArmory.equipped.push(modId);
      changed = true;
    } else {
      if (idx === -1) return false;
      codex.shipArmory.equipped.splice(idx, 1);
      changed = true;
    }
  });
  if (changed) {
    codex.onChange?.();
    pack.onChange?.('shipModFit');
  }
  return changed;
}

export function effectiveShipSpec(shipClassId, codex = null) {
  const base = getShipClass(shipClassId);
  const activeMods = codex ? equippedShipMods(codex) : [];
  const mods = {
    ...base.mods,
    boltSpeedMul: 1,
    shieldDmgMul: 1,
    scatterBolts: 1,
    scatterDamageMul: 1,
    cryoSec: 0,
    hitShield: 0,
    shatterMul: 1,
    missileCount: 2,
    missileCdMul: 1,
    shieldDelayMul: 1,
    aegisNovaRadius: 0,
    aegisNovaDmg: 0,
    ventOverclockSec: 3.2,
    ventPowerMul: 1.35,
    ventFireRateMul: 1.18,
    bossDmgMul: 1,
    empRadiusMul: 1,
    empCdMul: 1,
    crackShield: 0,
    beamPowerMul: 1,
    beamChainRadius: 0,
    rollSurgeSec: 0,
  };
  const stats = { ...base.stats };
  for (const m of activeMods) {
    if (m.dmgMul) mods.dmgMul *= m.dmgMul;
    if (m.speedMul) mods.speedMul *= m.speedMul;
    if (m.pulseMul) mods.pulseMul *= m.pulseMul;
    if (m.yieldMul) mods.yieldMul *= m.yieldMul;
    if (m.bossDmgMul) mods.bossDmgMul *= m.bossDmgMul;
    if (m.empRadiusMul) mods.empRadiusMul *= m.empRadiusMul;
    if (m.empCdMul) mods.empCdMul *= m.empCdMul;
    if (m.crackShield) mods.crackShield += m.crackShield;
    if (m.beamPowerMul) mods.beamPowerMul *= m.beamPowerMul;
    if (m.beamHeatMul) mods.beamHeatMul *= m.beamHeatMul;
    if (m.beamChainRadius) mods.beamChainRadius = Math.max(mods.beamChainRadius, m.beamChainRadius);
    if (m.rollCdMul) mods.rollCdMul *= m.rollCdMul;
    if (m.rollSurgeSec) mods.rollSurgeSec = Math.max(mods.rollSurgeSec, m.rollSurgeSec);
    if (m.boltSpeedMul) mods.boltSpeedMul *= m.boltSpeedMul;
    if (m.shieldDmgMul) mods.shieldDmgMul *= m.shieldDmgMul;
    if (m.scatterBolts) {
      mods.scatterBolts = Math.max(mods.scatterBolts, m.scatterBolts);
      mods.scatterDamageMul = m.scatterDamageMul ?? 0.62;
    }
    if (m.cryoSec) {
      mods.cryoSec = Math.max(mods.cryoSec, m.cryoSec);
      mods.hitShield += m.hitShield ?? 0;
      mods.shatterMul = Math.max(mods.shatterMul, m.shatterMul ?? 1.55);
    }
    if (m.missileCount) mods.missileCount = Math.max(mods.missileCount, m.missileCount);
    if (m.missileCdMul) mods.missileCdMul *= m.missileCdMul;
    if (m.shieldMaxMul) mods.shieldMax = Math.round(mods.shieldMax * m.shieldMaxMul);
    if (m.shieldDelayMul) mods.shieldDelayMul *= m.shieldDelayMul;
    if (m.aegisNovaRadius) {
      mods.aegisNovaRadius = Math.max(mods.aegisNovaRadius, m.aegisNovaRadius);
      mods.aegisNovaDmg = Math.max(mods.aegisNovaDmg, m.aegisNovaDmg ?? 4);
    }
    if (m.ventOverclockSec) {
      mods.ventOverclockSec = Math.max(mods.ventOverclockSec, m.ventOverclockSec);
      mods.ventPowerMul = Math.max(mods.ventPowerMul, m.ventPowerMul ?? 1.6);
      mods.ventFireRateMul = Math.max(mods.ventFireRateMul, m.ventFireRateMul ?? 1.35);
    }
    if (m.statDelta) {
      for (const [k, delta] of Object.entries(m.statDelta)) {
        stats[k] = Math.min(100, (stats[k] ?? 0) + delta);
      }
    }
  }
  return { ...base, mods, stats, shipMods: activeMods };
}
