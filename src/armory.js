// Serath's salvageable blaster frames and swappable tactical Mod Chips all fit
// the same grip, cooling jacket and secondary lance. The pack, Armory UI and
// firing simulation share these specs.
import { computeSkillMods } from './skills.js';
import { equippedCyberwareIds } from './cyberware.js';
import { BLASTER_DAMAGE } from './inventory.js';

export const FRAME_KEYS = Object.freeze(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=']);
export const FRAME_KEY_CODES = Object.freeze([
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6',
  'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal',
]);

// Borderlands 4-inspired Manufacturer / Foundry Mastery Traits shared across
// runtime combat (gear.js), Armory inspection cards (packView.js), and tests.
export const FOUNDRY_TRAITS = Object.freeze({
  'KESTREL PRECISION': Object.freeze({
    id: 'kestrel_precision',
    foundry: 'KESTREL PRECISION',
    name: 'Deadeye Telemetry',
    color: '#96f0ee',
    short: 'Consecutive crits stack +15% dmg (up to +45%)',
    desc: 'Back-to-back weakpoint criticals lock Deadeye Telemetry, adding +15% crit damage per streak stack (up to +45%).',
  }),
  'AEGIS TACTICAL': Object.freeze({
    id: 'aegis_tactical',
    foundry: 'AEGIS TACTICAL',
    name: 'Barrier Capacitor',
    color: '#7fffe0',
    short: 'Aerial/slide/rail hits restore +3 Shield & cut delay',
    desc: 'Landed hits while airborne, powersliding, or grinding a Sky-Rail restore +3 Suit Shield and accelerate shield recovery.',
  }),
  'HELIOS FOUNDRY': Object.freeze({
    id: 'helios_foundry',
    foundry: 'HELIOS FOUNDRY',
    name: 'Thermal Overdrive',
    color: '#ff9a42',
    short: '+25% dmg & +20% blast radius above 50% heat',
    desc: 'Running the receiver hot (≥50% heat) engages Thermal Overdrive: +25% bonus Solar damage and +20% wider blast/nova radius.',
  }),
  'CHOIR RELIQUARY': Object.freeze({
    id: 'choir_reliquary',
    foundry: 'CHOIR RELIQUARY',
    name: 'Harmonic Conduit',
    color: '#d49bff',
    short: 'Crits & reactions grant +8 RAM & +8% Skill charge',
    desc: 'Every weakpoint critical hit or elemental reaction feeds +8 Breach Deck RAM and +8% Exo-Suit Action Skill charge.',
  }),
});

export function foundryTrait(frameOrId) {
  const f = typeof frameOrId === 'string' ? FRAMES.find((x) => x.id === frameOrId) : frameOrId;
  return f?.foundry ? (FOUNDRY_TRAITS[f.foundry] ?? null) : null;
}

export const FRAMES = [
  {
    id: 'rook', name: 'Rook', type: 'Pulse carbine', tier: 'Field', foundry: 'KESTREL PRECISION', element: 'solar', color: '#ffb559',
    source: 'Open the blaster locker.', perk: 'Accurate automatic fire. The coolest single shot.',
    gap: 0.18, pellets: 1, power: 1, heat: 0.055, speed: 120, kick: 1, pitch: 1,
  },
  {
    id: 'finch', name: 'Finch', type: 'Scattergun', tier: 'Field', foundry: 'AEGIS TACTICAL', element: 'solar', color: '#ff7977',
    source: 'Open the blaster locker.', perk: 'Seven pellets converge up close. Pull a Warden in with the hook.',
    gap: 0.48, pellets: 7, power: 0.4, heat: 0.165, speed: 105, kick: 1.6, pitch: 0.66,
  },
  {
    id: 'ibis', name: 'Ibis', type: 'Rail rifle', tier: 'Rare', foundry: 'KESTREL PRECISION', element: 'arc', color: '#8eeaff',
    source: 'Defeat a Warden.', perk: 'A high-velocity arc slug punches through the first hostile into a second. Bonus vs charging foes.',
    gap: 0.53, pellets: 1, power: 2.5, heat: 0.14, speed: 260, kick: 1.35, pitch: 1.14,
  },
  {
    id: 'kestrel', name: 'Kestrel', type: 'Cryo burst SMG', tier: 'Rare', foundry: 'AEGIS TACTICAL', element: 'cryo', color: '#7ce8ff',
    source: 'Defeat a Warden.', perk: 'Three cryo rounds slow foes by 45%. Shatter with an eye hit or slam for +50% damage.',
    gap: 0.24, pellets: 3, power: 0.55, heat: 0.085, speed: 155, kick: 0.72, pitch: 1.42,
  },
  {
    id: 'helion', name: 'Helion', type: 'Solar plasma mortar', tier: 'Rare', foundry: 'HELIOS FOUNDRY', element: 'solar', color: '#ff8a3d',
    source: 'Defeat the Sovereign Overlord.', perk: 'Volatile solar shell explodes in a 6.5 m blast, igniting every foe in range.',
    gap: 0.62, pellets: 1, power: 2.1, heat: 0.19, speed: 78, kick: 1.75, pitch: 0.58, splash: 6.5,
  },
  {
    id: 'shrike', name: 'Shrike', type: 'Twin repeater', tier: 'Relic', foundry: 'AEGIS TACTICAL', element: 'void', color: '#d49bff',
    source: 'Defeat the Sovereign Overlord.', perk: 'Paired bolts from twin barrels. Eye hits bleed off heat.',
    gap: 0.10, pellets: 2, power: 0.4, heat: 0.065, speed: 145, kick: 0.55, pitch: 1.32,
  },
  {
    id: 'afterglow', name: 'Afterglow', type: 'Starburst bow', tier: 'Relic', foundry: 'CHOIR RELIQUARY', element: 'solar', color: '#ffe271',
    source: 'Complete Last Light.', perk: 'One hit primes a hostile. The next detonates a shockwave through the pack.',
    gap: 0.35, pellets: 1, power: 1.85, heat: 0.11, speed: 88, kick: 1.15, pitch: 0.82,
  },
  {
    id: 'vortex', name: 'Vortex', type: 'Void arc cannon', tier: 'Relic', foundry: 'CHOIR RELIQUARY', element: 'void', color: '#c47dff',
    source: 'Complete Last Light.', perk: 'Resonant void orb pulls nearby foes inward and primes them for Harmonic Shatter.',
    gap: 0.44, pellets: 1, power: 1.65, heat: 0.135, speed: 96, kick: 1.2, pitch: 0.76, pull: 8.0,
  },
  {
    id: 'solaris', name: 'Solaris', type: 'Helios melt lance', tier: 'Mythic', foundry: 'HELIOS FOUNDRY', element: 'solar', color: '#ffcb47',
    source: 'Harmonize a Phase Rift or investigate a Deep-Space Anomaly.', perk: 'Consecutive hits on the same target ramp Solar Melt up to +100% damage and ignite Scorch.',
    gap: 0.14, pellets: 1, power: 0.85, heat: 0.068, speed: 195, kick: 0.62, pitch: 1.24, meltStep: 0.25,
  },
  {
    id: 'tempest', name: 'Tempest', type: 'Tesla arc coil', tier: 'Mythic', foundry: 'CHOIR RELIQUARY', element: 'arc', color: '#64efff',
    source: 'Clear a hostile Deep-Space sector or defeat the Sovereign Overlord.', perk: 'High-voltage arc bolts chain lightning to 2 nearby foes within 14 m for 65% damage.',
    gap: 0.29, pellets: 1, power: 1.35, heat: 0.105, speed: 185, kick: 0.92, pitch: 1.08, arcChain: 2,
  },
  {
    id: 'glacier', name: 'Glacier', type: 'Cryo shard lance', tier: 'Mythic', foundry: 'AEGIS TACTICAL', element: 'cryo', color: '#6cf0ff',
    source: 'Claim an Aether Sky-Island beacon or complete a Frontier Combat Operation.', perk: 'High-velocity cryo lances chill foes; striking a Chilled target erupts an 8 m Glacial Shatter Nova.',
    gap: 0.34, pellets: 1, power: 1.55, heat: 0.11, speed: 225, kick: 0.95, pitch: 1.38, glacialNova: 8.0,
  },
  {
    id: 'eclipse', name: 'Eclipse', type: 'Void prism carbine', tier: 'Mythic', foundry: 'CHOIR RELIQUARY', element: 'void', color: '#d98aff',
    source: 'Traverse a Serath Sky-Rail or install 2 Exo-Suit Cyberware implants.', perk: 'Rapid resonant Void rounds; weakpoint criticals implode foes within 5.5 m and siphon +8 Shield & +6 RAM.',
    gap: 0.16, pellets: 1, power: 0.92, heat: 0.064, speed: 175, kick: 0.58, pitch: 0.94, eclipsePull: 5.5, eclipseSiphon: 8,
  },
];

// Fabricable, freely swappable Mod Chips that customize any unlocked blaster frame.
export const MOD_CHIPS = [
  {
    id: 'cryo_core',
    name: 'Cryo Resonator',
    short: '-18% heat · Crits chill',
    perk: 'Cuts heat per shot by 18%. Weakpoint criticals chill foes, priming Thermal Shock and Superconduct.',
    color: '#7ce8ff',
    cost: { beryl: 30, quartz: 20 },
    heatMul: 0.82,
    critChill: 3.5,
  },
  {
    id: 'ricochet',
    name: 'Ricochet Prism',
    short: 'Deflected shots ricochet',
    perk: 'Bolts deflected off terrain, cover or armor ricochet once toward the nearest hostile within 18 m at 80% power.',
    color: '#ffd268',
    cost: { sungold: 25, ferrite: 35 },
    ricochetRange: 18,
    ricochetMul: 0.8,
  },
  {
    id: 'siphon',
    name: 'Vampiric Coil',
    short: 'Hits & vents restore shield',
    perk: 'Direct hits restore +4 Suit Shield (+12 on eye criticals), and Thermal Vent restores +25 Shield.',
    color: '#83ffcd',
    cost: { core: 2, quartz: 30 },
    hitShield: 4,
    critShield: 12,
    ventShield: 25,
  },
  {
    id: 'volatile',
    name: 'Volatile Payload',
    short: 'Crits & kills erupt in 5.5 m nova',
    perk: 'Weakpoint criticals and takedowns trigger a 5.5 m elemental nova dealing 32 area damage and spreading status.',
    color: '#ff8a3d',
    cost: { sungold: 30, core: 2 },
    novaRadius: 5.5,
    novaDamage: 32,
  },
  {
    id: 'overclock',
    name: 'Turbo Capacitor',
    short: '+18% fire rate · 5 s Overclock',
    perk: 'Boosts fire rate by 18%. Thermal Vent Overclock lasts 5 seconds and increases power by +55%.',
    color: '#d49bff',
    cost: { beryl: 35, core: 2 },
    gapMul: 1 / 1.18,
    overclockDuration: 5.0,
    overclockMul: 1.55,
  },
  {
    id: 'stabilizer',
    name: 'Kinetic Stabilizer',
    short: '+35% bolt speed · +20% crit',
    perk: 'Increases projectile speed by 35%, cuts recoil kick by 35%, and adds +20% weakpoint critical damage.',
    color: '#96f0ee',
    cost: { ferrite: 40, beryl: 25 },
    speedMul: 1.35,
    kickMul: 0.65,
    critBonus: 0.2,
  },
  {
    id: 'singularity_cell',
    name: 'Singularity Matrix',
    short: 'Crits pull 9 m · +12% Skill charge',
    perk: 'Weakpoint criticals and takedowns implode foes within 9 m toward the strike and grant +12% Exo-Suit Action Skill charge.',
    color: '#c47dff',
    cost: { core: 2, beryl: 35 },
    pullRadius: 9,
    skillCharge: 12,
  },
  {
    id: 'chain_amp',
    name: 'Amped Overcharger',
    short: 'Every 4th shot +85% · refunds heat',
    perk: 'Every 4th shot fires an Amped Overcharge Bolt dealing +85% bonus damage and refunding 18% blaster heat on weakpoint hits.',
    color: '#ffcb47',
    cost: { sungold: 30, quartz: 30 },
    ampEvery: 4,
    ampMul: 1.85,
    ampHeatRefund: 0.18,
  },
];

export const MOD_BY_ID = Object.fromEntries(MOD_CHIPS.map((m) => [m.id, m]));

const findFrame = (id) => FRAMES.find((f) => f.id === id);
const DROPS = { ibis: 'vaultbreaker', shrike: 'overlord', kestrel: 'vaultbreaker', helion: 'overlord' };

export function readArmory(data) {
  const mods = MOD_CHIPS
    .map((m) => m.id)
    .filter((id) => Array.isArray(data?.mods) && data.mods.includes(id));
  const owned = new Set(mods);
  const fitted = {};
  if (data?.fitted && typeof data.fitted === 'object' && !Array.isArray(data.fitted)) {
    for (const f of FRAMES) {
      const modId = data.fitted[f.id];
      if (typeof modId === 'string' && owned.has(modId)) fitted[f.id] = modId;
    }
  }
  return {
    equipped: findFrame(data?.equipped)?.id ?? FRAMES[0].id,
    finds: Object.keys(DROPS).filter((id) => Array.isArray(data?.finds) && data.finds.includes(id)),
    mods,
    fitted,
  };
}

// Older saves keep their trophies. A frame may also drop before its owner
// recovers the blaster grip, including a kill with the rover.
export function frameRecovered(codex, id) {
  if (id === 'rook' || id === 'finch') return codex.gear.has('blaster');
  if (id === 'afterglow' || id === 'vortex') return Boolean(codex.dispatches?.has('last-light'));
  if (id === 'solaris') {
    return Boolean((codex.phaseRifts?.size || 0) > 0 || (codex.anomalies?.size || 0) > 0
      || codex.milestones?.has('phaseRift') || codex.milestones?.has('anomalyHunter'));
  }
  if (id === 'tempest') {
    return Boolean((codex.clearedSectors?.size || 0) > 0 || codex.milestones?.has('overlord'));
  }
  if (id === 'glacier') {
    return Boolean((codex.skyIslands?.size || 0) > 0 || codex.milestones?.has('aetherWalker')
      || codex.milestones?.has('frontierOps'));
  }
  if (id === 'eclipse') {
    return Boolean((codex.skyRails?.size || 0) > 0 || codex.milestones?.has('skyRail')
      || equippedCyberwareIds(codex).length >= 2);
  }
  // Each Warden drop carries two compatible frames. Keep either find from
  // earlier builds, even before the player's first vault-clear milestone.
  return Object.hasOwn(DROPS, id) && (codex.milestones.has(DROPS[id])
    || Boolean(codex.armory?.finds.some((found) => DROPS[found] === DROPS[id])));
}

export function frameUnlocked(codex, id) {
  return codex.gear.has('blaster') && frameRecovered(codex, id);
}

export function equippedFrame(codex) {
  const frame = findFrame(codex.armory?.equipped);
  return frame && frameUnlocked(codex, frame.id) ? frame : FRAMES[0];
}

export function modOwned(codex, modId) {
  return Object.hasOwn(MOD_BY_ID, modId) && Boolean(codex?.armory?.mods?.includes(modId));
}

export function equippedMod(codex, frameId) {
  const id = codex?.armory?.fitted?.[frameId];
  return id && modOwned(codex, id) ? MOD_BY_ID[id] : null;
}

export function craftModBlocked(pack, modId) {
  if (!Object.hasOwn(MOD_BY_ID, modId)) return 'unknown';
  if (modOwned(pack.codex, modId)) return 'owned';
  const { cost } = MOD_BY_ID[modId];
  return Object.entries(cost).every(([item, n]) => pack.count(item) >= n) ? null : 'cost';
}

export function craftMod(pack, modId) {
  const { codex } = pack;
  let crafted = false;
  codex.edit(() => {
    if (craftModBlocked(pack, modId)) return false;
    for (const [item, n] of Object.entries(MOD_BY_ID[modId].cost)) codex.pack[item] -= n;
    if (!Array.isArray(codex.armory.mods)) codex.armory.mods = [];
    codex.armory.mods.push(modId);
    crafted = true;
  });
  if (crafted) {
    codex.onChange?.();
    pack.onChange('modCraft');
  }
  return crafted;
}

export function fitMod(pack, frameId, modId) {
  const { codex } = pack;
  let changed = false;
  codex.edit(() => {
    if (!frameUnlocked(codex, frameId)) return false;
    if (!codex.armory.fitted || typeof codex.armory.fitted !== 'object') codex.armory.fitted = {};
    if (modId === null || modId === undefined || modId === '') {
      if (!Object.hasOwn(codex.armory.fitted, frameId)) return false;
      delete codex.armory.fitted[frameId];
      changed = true;
      return;
    }
    if (!modOwned(codex, modId)) return false;
    if (codex.armory.fitted[frameId] === modId) return false;
    codex.armory.fitted[frameId] = modId;
    changed = true;
  });
  if (changed) pack.onChange('modFit');
  return changed;
}

export function equipFrame(pack, id) {
  const { codex } = pack;
  let changed = false;
  codex.edit(() => {
    if (!frameUnlocked(codex, id) || equippedFrame(codex).id === id) return false;
    codex.armory.equipped = id;
    changed = true;
  });
  if (changed) pack.onChange('frame');
  return changed;
}

export function recoverFrame(codex, boss) {
  const id = boss ? 'shrike' : 'ibis';
  if (frameRecovered(codex, id)) return null;
  let drop = null;
  codex.edit(() => {
    if (frameRecovered(codex, id)) return false;
    codex.armory.finds.push(id);
    drop = findFrame(id);
  });
  return drop;
}

export function baseDamage(codex, skills = computeSkillMods(codex)) {
  return Math.round((codex.upgrades.has('coil') ? BLASTER_DAMAGE.coil : BLASTER_DAMAGE.base) * skills.blasterDmgMul);
}

// Effective runtime parameters for a frame after applying its fitted Mod Chip.
export function effectiveFrame(codex, id) {
  const f = findFrame(id);
  if (!f) return null;
  const mod = equippedMod(codex, f.id);
  if (!mod) {
    return { ...f, mod: null, critBonus: 0 };
  }
  return {
    ...f,
    mod,
    gap: f.gap * (mod.gapMul ?? 1),
    heat: f.heat * (mod.heatMul ?? 1),
    speed: Math.round(f.speed * (mod.speedMul ?? 1)),
    kick: f.kick * (mod.kickMul ?? 1),
    critBonus: mod.critBonus ?? 0,
  };
}

export function frameStats(codex, id) {
  const eff = effectiveFrame(codex, id);
  if (!eff) return null;
  return {
    damage: Math.round(baseDamage(codex) * eff.power),
    rpm: Math.round(60 / eff.gap),
    speed: eff.speed,
    shots: Math.ceil(1 / eff.heat),
    gap: eff.gap,
    heat: eff.heat,
    kick: eff.kick,
    critBonus: eff.critBonus,
    mod: eff.mod,
  };
}
