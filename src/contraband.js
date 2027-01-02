// Borderlands 4-inspired Procedural Weapon Anointment Calibration Forge,
// Cyberpunk 2077-inspired Black-Market Contraband Overclock Protocols, and
// No Man's Sky-inspired System-Driven Orbital Trade Exchange.
// Pure data + Codex/Pack transaction helpers with zero Three.js or DOM imports.
import { FRAMES } from './armory.js';
import { SYSTEM_BY_ID } from './worldData.js';

export const ANOINTMENT_RARITIES = Object.freeze({
  tuned: Object.freeze({ id: 'tuned', label: 'TUNED', mul: 1.0, color: '#7ef6ff', weight: 55 }),
  overclocked: Object.freeze({ id: 'overclocked', label: 'OVERCLOCKED', mul: 1.35, color: '#d49bff', weight: 32 }),
  apex: Object.freeze({ id: 'apex', label: 'APEX', mul: 1.75, color: '#ffcf66', weight: 13 }),
});

export const ANOINTMENT_RARITY_IDS = Object.freeze(Object.keys(ANOINTMENT_RARITIES));

export const ANOINTMENT_FORGE_COST = Object.freeze({ sungold: 10, core: 1 });

export const ANOINTMENT_SPECS = Object.freeze([
  Object.freeze({
    id: 'exec_fury',
    name: 'Execution Frenzy',
    short: 'On Execution: rapid fire-rate & zero heat surge for 6 s',
    trigger: 'execution',
    baseValue: 0.24,
    statLabel: (m) => `+${Math.round(24 * m)}% Fire Rate (6s after Execution)`,
  }),
  Object.freeze({
    id: 'vent_crit',
    name: 'Thermal Edge',
    short: 'Perfect Thermal Vent supercharges next 4 shots with bonus crit',
    trigger: 'vent',
    baseValue: 0.30,
    statLabel: (m) => `+${Math.round(30 * m)}% Crit Dmg (4 shots after Perfect Vent)`,
  }),
  Object.freeze({
    id: 'air_arc',
    name: 'Skyline Conduits',
    short: 'Airborne, Slide, or Sky-Rail shots deal amplified impact damage',
    trigger: 'airborne',
    baseValue: 0.18,
    statLabel: (m) => `+${Math.round(18 * m)}% Airborne / Slide / Rail Dmg`,
  }),
  Object.freeze({
    id: 'skill_alchemy',
    name: 'Choir Catalyst',
    short: 'Activating an Action Skill surges Elemental Alchemy damage for 8 s',
    trigger: 'actionSkill',
    baseValue: 0.28,
    statLabel: (m) => `+${Math.round(28 * m)}% Alchemy Dmg (8s after Action Skill)`,
  }),
  Object.freeze({
    id: 'heat_surge',
    name: 'Crucible Barrel',
    short: 'Blaster heat above 55% channels volatile thermal damage',
    trigger: 'highHeat',
    baseValue: 0.22,
    statLabel: (m) => `+${Math.round(22 * m)}% Weapon Dmg above 55% Heat`,
  }),
  Object.freeze({
    id: 'full_shield_lance',
    name: 'Aegis Optics',
    short: 'Above 85% Suit Shield, ADS Plasma Lance & weakpoint crits surge',
    trigger: 'highShield',
    baseValue: 0.20,
    statLabel: (m) => `+${Math.round(20 * m)}% Crit & Lance Dmg (>85% Shield)`,
  }),
  Object.freeze({
    id: 'breach_hunter',
    name: 'Daemon Mark',
    short: 'Targets afflicted by Visor Quickhacks take critical precision damage',
    trigger: 'breached',
    baseValue: 0.26,
    statLabel: (m) => `+${Math.round(26 * m)}% Dmg vs Quickhacked Foes`,
  }),
  Object.freeze({
    id: 'low_shield_siphon',
    name: 'Phoenix Siphon',
    short: 'Below 45% Suit Shield, every direct hit siphons Suit Shield energy',
    trigger: 'lowShield',
    baseValue: 4.5,
    statLabel: (m) => `+${(4.5 * m).toFixed(1)} Shield / hit (<45% Shield)`,
  }),
]);

export const ANOINTMENT_IDS = Object.freeze(ANOINTMENT_SPECS.map((a) => a.id));
export const ANOINTMENT_BY_ID = Object.freeze(Object.fromEntries(ANOINTMENT_SPECS.map((a) => [a.id, a])));

export const CONTRABAND_PROTOCOLS = Object.freeze([
  Object.freeze({
    id: 'blackwall_daemon',
    name: 'Blackwall Daemon',
    short: 'Illegal neural bus overclock: massive Quickhack power & RAM speed at shield cost',
    upside: '+45% Quickhack Dmg · +40% RAM Regen',
    downside: '-20% Max Suit Shield',
    color: '#e066ff',
    cost: Object.freeze({ sungold: 18, beryl: 16, core: 1 }),
  }),
  Object.freeze({
    id: 'glass_singularity',
    name: 'Glass Singularity',
    short: 'Stripped armor baffles route all reserve power to crits & Alchemy detonations',
    upside: '+38% Crit & Alchemy Dmg',
    downside: '+25% Incoming Damage Taken',
    color: '#ff5c72',
    cost: Object.freeze({ sungold: 22, quartz: 18, core: 1 }),
  }),
  Object.freeze({
    id: 'kinetic_vampire',
    name: 'Kinetic Vampire',
    short: 'Close-quarters siphon rig: Executions & melee restore massive shield & skill',
    upside: '+65% Execution/Melee Shield & +25% Skill Gain',
    downside: '-45% Passive Shield Regen',
    color: '#ff9642',
    cost: Object.freeze({ sungold: 20, ferrite: 24, core: 1 }),
  }),
  Object.freeze({
    id: 'overburn_capacitor',
    name: 'Overburn Capacitor',
    short: 'Uncapped thermal coils supercharge Blaster & Starfighter fire rate',
    upside: '+32% Blaster & Ship Fire Rate · +20% Vent Bonus',
    downside: '+28% Weapon Heat Generation',
    color: '#ffcf66',
    cost: Object.freeze({ sungold: 18, ferrite: 20, core: 1 }),
  }),
  Object.freeze({
    id: 'aether_overdrive',
    name: 'Aether Overdrive Core',
    short: 'Lightweight contraband thruster shell for relentless aerial traversal',
    upside: '+28% Jetpack Thrust & Dash Speed',
    downside: '-15% Max Suit Shield',
    color: '#7ce8ff',
    cost: Object.freeze({ beryl: 22, sungold: 16, core: 1 }),
  }),
  Object.freeze({
    id: 'smuggler_magnet',
    name: 'Smuggler Manifest',
    short: 'Spoofed Cargo Transponder amplifies frontier spoils while drawing Sentinel Heat',
    upside: '+45% Harvest & Bounty Yield · +15% Trade Payout',
    downside: '+35% Sentinel Threat Heat Gain',
    color: '#6bf0a8',
    cost: Object.freeze({ sungold: 16, quartz: 20, core: 1 }),
  }),
]);

export const CONTRABAND_IDS = Object.freeze(CONTRABAND_PROTOCOLS.map((p) => p.id));
export const CONTRABAND_BY_ID = Object.freeze(Object.fromEntries(CONTRABAND_PROTOCOLS.map((p) => [p.id, p])));

const FRAME_ID_SET = new Set(FRAMES.map((f) => f.id));

function hasMaterials(pack, cost) {
  if (!pack || !cost) return false;
  for (const [item, need] of Object.entries(cost)) {
    if ((pack.count?.(item) ?? pack.codex?.pack?.[item] ?? 0) < need) return false;
  }
  return true;
}

function spendMaterials(codex, cost) {
  if (!codex?.pack || !cost) return false;
  for (const [item, need] of Object.entries(cost)) {
    if ((codex.pack[item] ?? 0) < need) return false;
  }
  for (const [item, need] of Object.entries(cost)) {
    codex.pack[item] -= need;
    if (codex.pack[item] <= 0) delete codex.pack[item];
  }
  return true;
}

function sanitizeAnointment(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.id !== 'string' || !Object.hasOwn(ANOINTMENT_BY_ID, raw.id)) return null;
  const rarity = typeof raw.rarity === 'string' && Object.hasOwn(ANOINTMENT_RARITIES, raw.rarity)
    ? raw.rarity
    : 'tuned';
  const roll = Number.isFinite(raw.roll) ? Math.max(0.85, Math.min(1.15, Math.round(raw.roll * 100) / 100)) : 1;
  return { id: raw.id, rarity, roll };
}

export function readContraband(data) {
  const ownedProtocols = [];
  let equippedProtocol = null;
  const anointments = {};
  let forgeCount = 0;
  let trades = 0;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    if (Array.isArray(data.ownedProtocols)) {
      for (const id of data.ownedProtocols) {
        if (typeof id === 'string' && Object.hasOwn(CONTRABAND_BY_ID, id) && !ownedProtocols.includes(id)) {
          ownedProtocols.push(id);
        }
      }
    }
    if (typeof data.equippedProtocol === 'string' && ownedProtocols.includes(data.equippedProtocol)) {
      equippedProtocol = data.equippedProtocol;
    }
    if (data.anointments && typeof data.anointments === 'object' && !Array.isArray(data.anointments)) {
      for (const [frameId, raw] of Object.entries(data.anointments)) {
        if (!FRAME_ID_SET.has(frameId)) continue;
        const clean = sanitizeAnointment(raw);
        if (clean) anointments[frameId] = clean;
      }
    }
    if (Number.isInteger(data.forgeCount) && data.forgeCount >= 0) forgeCount = data.forgeCount;
    if (Number.isInteger(data.trades) && data.trades >= 0) trades = data.trades;
  }
  return { ownedProtocols, equippedProtocol, anointments, forgeCount, trades };
}

export function contrabandOwned(codex, id) {
  return readContraband(codex?.contraband).ownedProtocols.includes(id);
}

export function equippedContraband(codex) {
  const eq = readContraband(codex?.contraband).equippedProtocol;
  return eq ? CONTRABAND_BY_ID[eq] : null;
}

export function frameAnointment(codex, frameId) {
  const an = readContraband(codex?.contraband).anointments[frameId];
  if (!an) return null;
  const spec = ANOINTMENT_BY_ID[an.id];
  const rarity = ANOINTMENT_RARITIES[an.rarity] || ANOINTMENT_RARITIES.tuned;
  const mul = rarity.mul * (an.roll ?? 1);
  return {
    ...an,
    spec,
    raritySpec: rarity,
    mul,
    label: spec.statLabel(mul),
  };
}

export function craftContrabandBlocked(pack, id) {
  const spec = CONTRABAND_BY_ID[id];
  if (!spec) return 'Unknown contraband protocol.';
  if (contrabandOwned(pack?.codex, id)) return 'Already unlocked.';
  if (!hasMaterials(pack, spec.cost)) return 'Insufficient frontier minerals.';
  return null;
}

export function craftContraband(pack, id) {
  if (craftContrabandBlocked(pack, id)) return false;
  const spec = CONTRABAND_BY_ID[id];
  let crafted = false;
  pack.codex.edit(() => {
    const state = readContraband(pack.codex.contraband);
    if (state.ownedProtocols.includes(id) || !spendMaterials(pack.codex, spec.cost)) return false;
    state.ownedProtocols.push(id);
    state.equippedProtocol = id;
    pack.codex.contraband = state;
    crafted = true;
    return true;
  });
  if (crafted) {
    pack.codex.onChange?.();
    pack.onChange?.('contrabandCraft');
  }
  return crafted;
}

export function equipContraband(pack, id) {
  if (!pack?.codex) return false;
  if (id !== null && (!Object.hasOwn(CONTRABAND_BY_ID, id) || !contrabandOwned(pack.codex, id))) return false;
  let changed = false;
  pack.codex.edit(() => {
    const state = readContraband(pack.codex.contraband);
    const next = state.equippedProtocol === id ? null : id;
    if (state.equippedProtocol === next) return false;
    state.equippedProtocol = next;
    pack.codex.contraband = state;
    changed = true;
    return true;
  });
  if (changed) {
    pack.codex.onChange?.();
    pack.onChange?.('contrabandEquip');
  }
  return changed;
}

// Deterministic hash PRNG so seeded rolls in tests and gameplay are reproducible.
function hashUnit(seed) {
  let x = (Math.imul(seed | 0, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

export function rollAnointment(seed = 1, { guaranteeMinRarity = null, excludeId = null } = {}) {
  const s = (seed | 0) || 1;
  const u1 = hashUnit(s * 3 + 11);
  const u2 = hashUnit(s * 7 + 29);
  const u3 = hashUnit(s * 13 + 47);

  let pool = ANOINTMENT_IDS;
  if (excludeId && pool.length > 1) pool = pool.filter((id) => id !== excludeId);
  const id = pool[Math.floor(u1 * pool.length) % pool.length];

  let rarity = 'tuned';
  if (guaranteeMinRarity === 'apex') {
    rarity = 'apex';
  } else if (guaranteeMinRarity === 'overclocked') {
    rarity = u2 > 0.62 ? 'apex' : 'overclocked';
  } else {
    const r = u2 * 100;
    rarity = r >= 87 ? 'apex' : r >= 55 ? 'overclocked' : 'tuned';
  }
  const roll = Math.round((0.92 + u3 * 0.16) * 100) / 100;
  return { id, rarity, roll };
}

export function forgeAnointmentBlocked(pack, frameId) {
  if (!FRAME_ID_SET.has(frameId)) return 'Unknown blaster frame.';
  if (!hasMaterials(pack, ANOINTMENT_FORGE_COST)) return 'Need 10 Sungold & 1 Warden Core.';
  return null;
}

export function forgeAnointment(pack, frameId, { seed = null, guaranteeMinRarity = null } = {}) {
  if (forgeAnointmentBlocked(pack, frameId)) return null;
  let result = null;
  pack.codex.edit(() => {
    const state = readContraband(pack.codex.contraband);
    if (!spendMaterials(pack.codex, ANOINTMENT_FORGE_COST)) return false;
    state.forgeCount += 1;
    const prevId = state.anointments[frameId]?.id || null;
    const rollSeed = seed !== null ? seed : (state.forgeCount * 97 + frameId.length * 31 + Date.now());
    const rolled = rollAnointment(rollSeed, { guaranteeMinRarity, excludeId: prevId });
    state.anointments[frameId] = rolled;
    pack.codex.contraband = state;
    result = frameAnointment(pack.codex, frameId);
    return true;
  });
  if (result) {
    pack.codex.onChange?.();
    pack.onChange?.('anointmentForge');
  }
  return result;
}

export function grantAnointment(codex, frameId, roll) {
  if (!codex || !FRAME_ID_SET.has(frameId)) return null;
  const clean = sanitizeAnointment(roll);
  if (!clean) return null;
  codex.edit(() => {
    const state = readContraband(codex.contraband);
    state.anointments[frameId] = clean;
    codex.contraband = state;
    return true;
  });
  codex.onChange?.();
  return frameAnointment(codex, frameId);
}

// Compute live gameplay modifiers from active Contraband Protocol + active Frame's Anointment.
export function computeContrabandMods(codex, frameId = null, ctx = null) {
  const mods = {
    protocolId: null,
    anointmentId: null,
    anointmentRarity: null,
    weaponDmgMul: 1,
    critDmgMul: 1,
    alchemyDmgMul: 1,
    fireRateMul: 1,
    shipFireRateMul: 1,
    heatMul: 1,
    ventBonusMul: 1,
    shieldMaxMul: 1,
    shieldRegenMul: 1,
    incomingDmgMul: 1,
    execShieldMul: 1,
    execSkillMul: 1,
    breachDmgMul: 1,
    ramRegenMul: 1,
    jetpackMul: 1,
    dashSpeedMul: 1,
    harvestMul: 1,
    tradePayoutMul: 1,
    heatGainMul: 1,
    hitShieldSiphon: 0,
    lanceDmgMul: 1,
  };

  const eq = equippedContraband(codex);
  if (eq) {
    mods.protocolId = eq.id;
    switch (eq.id) {
      case 'blackwall_daemon':
        mods.breachDmgMul *= 1.45;
        mods.ramRegenMul *= 1.40;
        mods.shieldMaxMul *= 0.80;
        break;
      case 'glass_singularity':
        mods.critDmgMul *= 1.38;
        mods.alchemyDmgMul *= 1.38;
        mods.incomingDmgMul *= 1.25;
        break;
      case 'kinetic_vampire':
        mods.execShieldMul *= 1.65;
        mods.execSkillMul *= 1.25;
        mods.shieldRegenMul *= 0.55;
        break;
      case 'overburn_capacitor':
        mods.fireRateMul *= 1.32;
        mods.shipFireRateMul *= 1.32;
        mods.ventBonusMul *= 1.20;
        mods.heatMul *= 1.28;
        break;
      case 'aether_overdrive':
        mods.jetpackMul *= 1.28;
        mods.dashSpeedMul *= 1.28;
        mods.shieldMaxMul *= 0.85;
        break;
      case 'smuggler_magnet':
        mods.harvestMul *= 1.45;
        mods.tradePayoutMul *= 1.15;
        mods.heatGainMul *= 1.35;
        break;
    }
  }

  const an = frameId ? frameAnointment(codex, frameId) : null;
  if (an) {
    mods.anointmentId = an.id;
    mods.anointmentRarity = an.rarity;
    const v = an.spec.baseValue * an.mul;
    const c = ctx || {};
    switch (an.id) {
      case 'exec_fury':
        if ((c.execBuffT ?? 0) > 0) {
          mods.fireRateMul *= (1 + v);
          mods.heatMul *= 0.7;
        }
        break;
      case 'vent_crit':
        if ((c.ventBuffShots ?? 0) > 0) mods.critDmgMul *= (1 + v);
        break;
      case 'air_arc':
        if (c.airborne) mods.weaponDmgMul *= (1 + v);
        break;
      case 'skill_alchemy':
        if ((c.skillBuffT ?? 0) > 0) mods.alchemyDmgMul *= (1 + v);
        break;
      case 'heat_surge':
        if ((c.heatRatio ?? 0) >= 0.55) mods.weaponDmgMul *= (1 + v);
        break;
      case 'full_shield_lance':
        if ((c.shieldRatio ?? 0) >= 0.85) {
          mods.critDmgMul *= (1 + v);
          mods.lanceDmgMul *= (1 + v);
        }
        break;
      case 'breach_hunter':
        if (c.targetBreached) mods.weaponDmgMul *= (1 + v);
        break;
      case 'low_shield_siphon':
        if ((c.shieldRatio ?? 1) <= 0.45) mods.hitShieldSiphon += v;
        break;
    }
  }
  return mods;
}

// --- No Man's Sky-inspired System-Driven Orbital Trade Exchange ---
const ECONOMY_PROFILES = Object.freeze({
  Mining: { ferrite: 0.75, quartz: 0.85, beryl: 1.15, supplyDiscount: 0.95, demandLabel: 'Beryl Shortage' },
  Research: { ferrite: 1.25, quartz: 1.35, beryl: 1.3, supplyDiscount: 0.9, demandLabel: 'High Crystal Demand' },
  Industrial: { ferrite: 1.45, quartz: 1.15, beryl: 0.95, supplyDiscount: 0.85, demandLabel: 'Ferrite Boom' },
  Trade: { ferrite: 1.2, quartz: 1.25, beryl: 1.25, supplyDiscount: 0.82, demandLabel: 'Free-Port Premium' },
  Relic: { ferrite: 1.1, quartz: 1.4, beryl: 1.45, supplyDiscount: 0.92, demandLabel: 'Choir Crystal Surge' },
  Frontier: { ferrite: 1.15, quartz: 1.1, beryl: 1.2, supplyDiscount: 0.92, demandLabel: 'Frontier Requisition' },
});

export function getSystemMarket(systemId = 'solis-iv', codex = null) {
  const sys = SYSTEM_BY_ID[systemId] || SYSTEM_BY_ID['solis-iv'];
  const econKey = Object.keys(ECONOMY_PROFILES).find((k) => (sys?.economy || '').toLowerCase().includes(k.toLowerCase())) || 'Frontier';
  const prof = ECONOMY_PROFILES[econKey];
  const tierMul = 1 + ((sys?.economyTier ?? 1) - 1) * 0.14;
  const smugglerMul = computeContrabandMods(codex).tradePayoutMul;
  const payout = (base, mult) => Math.max(2, Math.round(base * mult * tierMul * smugglerMul));
  const price = (base) => Math.max(4, Math.round(base * prof.supplyDiscount));

  const offers = [
    {
      id: 'sell_ferrite',
      kind: 'sell',
      label: 'Sell Ferrite Ore',
      give: { ferrite: 18 },
      receive: { sungold: payout(7, prof.ferrite) },
      tag: `${Math.round(prof.ferrite * tierMul * 100)}% RATE`,
    },
    {
      id: 'sell_quartz',
      kind: 'sell',
      label: 'Sell Lilac Quartz',
      give: { quartz: 14 },
      receive: { sungold: payout(9, prof.quartz) },
      tag: `${Math.round(prof.quartz * tierMul * 100)}% RATE`,
    },
    {
      id: 'sell_beryl',
      kind: 'sell',
      label: 'Sell Cyan Beryl',
      give: { beryl: 12 },
      receive: { sungold: payout(11, prof.beryl) },
      tag: `${Math.round(prof.beryl * tierMul * 100)}% RATE`,
    },
    {
      id: 'buy_patch',
      kind: 'buy',
      label: 'Acquire Hull Repair Patch',
      give: { sungold: price(10) },
      receive: { patch: 1 },
      tag: 'SUPPLY',
    },
    {
      id: 'buy_cell',
      kind: 'buy',
      label: 'Acquire Suit Life Cell',
      give: { sungold: price(12) },
      receive: { cell: 1 },
      tag: 'SUPPLY',
    },
    {
      id: 'buy_core',
      kind: 'buy',
      label: 'Acquire Warden Core',
      give: { sungold: price(28) },
      receive: { core: 1 },
      tag: 'BLACK MARKET',
    },
  ];
  return {
    systemId: sys?.id || 'solis-iv',
    systemName: sys?.name || 'Solis-IV',
    economy: sys?.economy || 'Frontier',
    economyTier: sys?.economyTier ?? 1,
    demandLabel: prof.demandLabel,
    offers,
  };
}

export function executeOrbitalTrade(pack, systemId, offerId) {
  if (!pack?.codex) return { ok: false, reason: 'no-pack' };
  const market = getSystemMarket(systemId, pack.codex);
  const offer = market.offers.find((o) => o.id === offerId);
  if (!offer) return { ok: false, reason: 'unknown-offer' };
  if (!hasMaterials(pack, offer.give)) return { ok: false, reason: 'insufficient-funds' };

  let received = null;
  pack.codex.edit(() => {
    if (!spendMaterials(pack.codex, offer.give)) return false;
    received = {};
    for (const [item, qty] of Object.entries(offer.receive)) {
      const prev = pack.codex.pack[item] ?? 0;
      pack.codex.pack[item] = prev + qty;
      received[item] = qty;
    }
    const state = readContraband(pack.codex.contraband);
    state.trades += 1;
    pack.codex.contraband = state;
    return true;
  });
  if (!received) return { ok: false, reason: 'failed' };
  pack.codex.onChange?.();
  pack.onChange?.('orbitalTrade');
  return { ok: true, offer, received, market };
}
