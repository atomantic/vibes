// No Man's Sky-inspired Exocraft Tech Module Bay for Serath's Surface Rover
// and Zephyr-9 Hover Speeder Bike. Up to 2 craftable, freely swappable tech
// modules can be fitted simultaneously and persist inside Codex.
// Pure data + transaction helpers so runtime (speeder.js, vehicles.js,
// packView.js, codex.js, main.js) and Node unit tests share one spec.

export const MAX_EQUIPPED_EXOCRAFT_MODS = 2;

export const EXOCRAFT_MODS = [
  {
    id: 'repulsor_overdrive',
    name: 'Repulsor Overdrive Coils',
    short: '+22% Top Speed · +35% Boost Regen · +30% Hop',
    perk: 'Supercharges Rover and Zephyr-9 thruster coils for +22% top speed, +35% boost fuel regeneration, and +30% higher repulsor jumps.',
    color: '#7ef6ff',
    cost: { ferrite: 30, beryl: 25 },
    mods: { speedMul: 1.22, boostRegenMul: 1.35, jumpMul: 1.3 },
  },
  {
    id: 'cryo_turret',
    name: 'Cryo-Plasma Vehicle Cannons',
    short: '+30% Turret DMG · -25% Heat · Chills Foes',
    perk: 'Infuses Rover roof turret and Zephyr-9 twin pulse cannons with Cryo-Plasma bolts that deal +30% damage, generate 25% less heat, and chill hit foes for 4 s.',
    color: '#7ce8ff',
    cost: { beryl: 30, quartz: 25 },
    mods: { weaponDmgMul: 1.3, weaponHeatMul: 0.75, weaponCryoSec: 4.0 },
  },
  {
    id: 'drift_capacitor',
    name: 'Slingshot Drift Capacitor',
    short: '+45% Drift Charge · 13 m Shockwave · +20 Shield',
    perk: 'Charges Carve-Drift 45% faster, expands full-drift Shockwave radius to 13 m (+50% shockwave damage), and restores +20 Exo-Suit Shield on every drift release.',
    color: '#ffd266',
    cost: { sungold: 25, ferrite: 30 },
    mods: { driftChargeMul: 1.45, shockwaveRadius: 13.0, shockwaveDmgMul: 1.5, driftShield: 20 },
  },
  {
    id: 'magnet_harvester',
    name: 'Grav-Scoop Ore Magnet',
    short: '24 m Loot Magnet · +25% Boost on Shatter',
    perk: 'Projects a 24 m gravitic scoop field around Rover and Zephyr-9 that pulls frontier loot orbs directly into your pack and refills +25% boost on every crystal or barrel shatter.',
    color: '#7fffe0',
    cost: { quartz: 25, sungold: 20, core: 1 },
    mods: { magnetRange: 24, shatterBoostGain: 0.25 },
  },
];

export const EXOCRAFT_MOD_IDS = EXOCRAFT_MODS.map((m) => m.id);
export const EXOCRAFT_MOD_BY_ID = Object.fromEntries(EXOCRAFT_MODS.map((m) => [m.id, m]));

export function readExocraftMods(data) {
  const owned = EXOCRAFT_MODS
    .map((m) => m.id)
    .filter((id) => Array.isArray(data?.owned) && data.owned.includes(id));
  const ownedSet = new Set(owned);
  const equipped = [];
  if (Array.isArray(data?.equipped)) {
    for (const id of data.equipped) {
      if (typeof id === 'string' && ownedSet.has(id) && !equipped.includes(id) && equipped.length < MAX_EQUIPPED_EXOCRAFT_MODS) {
        equipped.push(id);
      }
    }
  }
  return { owned, equipped };
}

export function exocraftModOwned(codex, modId) {
  return Object.hasOwn(EXOCRAFT_MOD_BY_ID, modId) && Boolean(codex?.exocraftMods?.owned?.includes(modId));
}

export function equippedExocraftModIds(codex) {
  const list = codex?.exocraftMods?.equipped;
  if (!Array.isArray(list)) return [];
  return list.filter((id) => exocraftModOwned(codex, id)).slice(0, MAX_EQUIPPED_EXOCRAFT_MODS);
}

export function computeExocraftMods(codex) {
  const mods = {
    speedMul: 1,
    boostRegenMul: 1,
    jumpMul: 1,
    weaponDmgMul: 1,
    weaponHeatMul: 1,
    weaponCryoSec: 0,
    driftChargeMul: 1,
    shockwaveRadius: 8.0,
    shockwaveDmgMul: 1,
    driftShield: 0,
    magnetRange: 0,
    shatterBoostGain: 0,
  };
  for (const id of equippedExocraftModIds(codex)) {
    const m = EXOCRAFT_MOD_BY_ID[id]?.mods;
    if (!m) continue;
    if (m.speedMul) mods.speedMul *= m.speedMul;
    if (m.boostRegenMul) mods.boostRegenMul *= m.boostRegenMul;
    if (m.jumpMul) mods.jumpMul *= m.jumpMul;
    if (m.weaponDmgMul) mods.weaponDmgMul *= m.weaponDmgMul;
    if (m.weaponHeatMul) mods.weaponHeatMul *= m.weaponHeatMul;
    if (m.weaponCryoSec) mods.weaponCryoSec = Math.max(mods.weaponCryoSec, m.weaponCryoSec);
    if (m.driftChargeMul) mods.driftChargeMul *= m.driftChargeMul;
    if (m.shockwaveRadius) mods.shockwaveRadius = Math.max(mods.shockwaveRadius, m.shockwaveRadius);
    if (m.shockwaveDmgMul) mods.shockwaveDmgMul *= m.shockwaveDmgMul;
    if (m.driftShield) mods.driftShield += m.driftShield;
    if (m.magnetRange) mods.magnetRange = Math.max(mods.magnetRange, m.magnetRange);
    if (m.shatterBoostGain) mods.shatterBoostGain += m.shatterBoostGain;
  }
  return mods;
}

export function craftExocraftModBlocked(pack, modId) {
  if (!Object.hasOwn(EXOCRAFT_MOD_BY_ID, modId)) return 'unknown';
  if (exocraftModOwned(pack.codex, modId)) return 'owned';
  const { cost } = EXOCRAFT_MOD_BY_ID[modId];
  return Object.entries(cost).every(([item, n]) => pack.count(item) >= n) ? null : 'cost';
}

export function craftExocraftMod(pack, modId) {
  const { codex } = pack;
  let crafted = false;
  codex.edit(() => {
    if (craftExocraftModBlocked(pack, modId)) return false;
    for (const [item, n] of Object.entries(EXOCRAFT_MOD_BY_ID[modId].cost)) codex.pack[item] -= n;
    if (!codex.exocraftMods || typeof codex.exocraftMods !== 'object') codex.exocraftMods = readExocraftMods();
    if (!Array.isArray(codex.exocraftMods.owned)) codex.exocraftMods.owned = [];
    codex.exocraftMods.owned.push(modId);
    if (!Array.isArray(codex.exocraftMods.equipped)) codex.exocraftMods.equipped = [];
    if (codex.exocraftMods.equipped.length < MAX_EQUIPPED_EXOCRAFT_MODS && !codex.exocraftMods.equipped.includes(modId)) {
      codex.exocraftMods.equipped.push(modId);
    }
    crafted = true;
  });
  if (crafted) {
    codex.onChange?.();
    pack.onChange?.('exocraftCraft');
  }
  return crafted;
}

export function toggleExocraftMod(pack, modId, { equip = null } = {}) {
  const { codex } = pack;
  let changed = false;
  codex.edit(() => {
    if (!exocraftModOwned(codex, modId)) return false;
    if (!codex.exocraftMods || typeof codex.exocraftMods !== 'object') codex.exocraftMods = readExocraftMods();
    if (!Array.isArray(codex.exocraftMods.equipped)) codex.exocraftMods.equipped = [];
    const idx = codex.exocraftMods.equipped.indexOf(modId);
    const want = equip === null ? idx === -1 : Boolean(equip);
    if (want) {
      if (idx !== -1) return false;
      if (codex.exocraftMods.equipped.length >= MAX_EQUIPPED_EXOCRAFT_MODS) {
        codex.exocraftMods.equipped.shift();
      }
      codex.exocraftMods.equipped.push(modId);
      changed = true;
    } else {
      if (idx === -1) return false;
      codex.exocraftMods.equipped.splice(idx, 1);
      changed = true;
    }
  });
  if (changed) {
    codex.onChange?.();
    pack.onChange?.('exocraftFit');
  }
  return changed;
}
