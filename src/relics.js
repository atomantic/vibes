// Borderlands 4 / Cyberpunk-inspired Exo-Suit Harmonic Aspect Relics & Set Bonuses:
// 9 collectible/forgeable Relics across 3 Slots (Core, Conduit, Crown) and
// 3 Synergy Sets (Solaris Vanguard, Choir Resonance, Aether Strider), granting
// both individual perks and potent 2-Piece / 3-Piece Set Bonuses.
// Zero Three.js or DOM dependencies; shared by Pilot UI, Gear, Loadouts, and Codex.
import { ITEMS } from './inventory.js';

export const RELIC_SLOTS = Object.freeze([
  Object.freeze({ id: 'core', name: 'Harmonic Core', desc: 'Primary combat & resonance heart.', accent: '#ff9a42' }),
  Object.freeze({ id: 'conduit', name: 'Flow Conduit', desc: 'Power routing for ordnance, RAM & jets.', accent: '#7ce8ff' }),
  Object.freeze({ id: 'crown', name: 'Choir Crown', desc: 'Cranial focus & shield amplification.', accent: '#d49bff' }),
]);

export const RELIC_SLOT_IDS = Object.freeze(RELIC_SLOTS.map((s) => s.id));

export const RELIC_SETS = Object.freeze({
  solaris: Object.freeze({
    id: 'solaris',
    name: 'Solaris Vanguard',
    color: '#ff9a42',
    twoPiece: '+15% Blaster, Lance & Ordnance damage.',
    threePiece: 'Every 4th Crit unleashes a 10 m Solar Nova (55 dmg).',
  }),
  choir: Object.freeze({
    id: 'choir',
    name: 'Choir Resonance',
    color: '#d49bff',
    twoPiece: '+25% Elemental Reaction damage & +15% Breach damage.',
    threePiece: 'Elemental Reactions refund +15 RAM & +14% Action Skill.',
  }),
  aether: Object.freeze({
    id: 'aether',
    name: 'Aether Strider',
    color: '#7ce8ff',
    twoPiece: '+15% Move speed & +20% Dash/Jetpack recovery.',
    threePiece: 'Airborne, Slide, or Sky-Rail kills restore +28 Shield & +1 Dash.',
  }),
});

export const ASPECT_RELICS = Object.freeze([
  // --- Solaris Vanguard Set ---
  Object.freeze({
    id: 'solaris_core',
    set: 'solaris',
    slot: 'core',
    name: 'Helios Heart',
    short: '+12% Weapon Dmg',
    perk: '+12% Blaster & Plasma Lance damage against all frontier threats.',
    color: '#ff9a42',
    cost: { sungold: 18, ferrite: 16, core: 1 },
    mods: { weaponDmgMul: 1.12 },
  }),
  Object.freeze({
    id: 'solaris_conduit',
    set: 'solaris',
    slot: 'conduit',
    name: 'Ignition Coil',
    short: '-18% Ord CD · +15% Blast',
    perk: 'Cuts Tactical Ordnance cooldown by 18% and expands blast radius by 15%.',
    color: '#ffb454',
    cost: { sungold: 16, beryl: 14, core: 1 },
    mods: { ordnanceCdMul: 0.82, blastRadiusMul: 1.15 },
  }),
  Object.freeze({
    id: 'solaris_crown',
    set: 'solaris',
    slot: 'crown',
    name: 'Sunfire Crest',
    short: '+10% Crit · +20 Shield',
    perk: '+10% critical chance on all weapon shots and +20 maximum suit shield.',
    color: '#ffd25e',
    cost: { sungold: 20, quartz: 14, core: 1 },
    mods: { critBonus: 0.1, shieldBonus: 20 },
  }),
  // --- Choir Resonance Set ---
  Object.freeze({
    id: 'choir_core',
    set: 'choir',
    slot: 'core',
    name: 'Tuning Prism',
    short: '+22% Alchemy Dmg',
    perk: 'Amplifies all 6 Elemental Alchemy Reactions by +22% damage.',
    color: '#d49bff',
    cost: { beryl: 20, quartz: 18, core: 1 },
    mods: { reactionDmgMul: 1.22 },
  }),
  Object.freeze({
    id: 'choir_conduit',
    set: 'choir',
    slot: 'conduit',
    name: 'Synapse Loom',
    short: '+25 RAM · +25% Regen',
    perk: 'Expands Suit Cyberdeck by +25 Max RAM and accelerates RAM recharge by 25%.',
    color: '#b68eff',
    cost: { beryl: 18, sungold: 14, core: 1 },
    mods: { ramMaxBonus: 25, ramRegenMul: 1.25 },
  }),
  Object.freeze({
    id: 'choir_crown',
    set: 'choir',
    slot: 'crown',
    name: 'Harmonic Diadem',
    short: '+20% Skill Charge',
    perk: 'Boosts Exo-Suit Action Skill charge gain from hits, crits, and kills by +20%.',
    color: '#e8b4ff',
    cost: { quartz: 22, sungold: 14, core: 1 },
    mods: { skillChargeMul: 1.2 },
  }),
  // --- Aether Strider Set ---
  Object.freeze({
    id: 'aether_core',
    set: 'aether',
    slot: 'core',
    name: 'Zephyr Gyre',
    short: '+14% Speed · +15% Dash',
    perk: '+14% sprint & slide speed and 15% faster Exo-Dash charge recovery.',
    color: '#7ce8ff',
    cost: { beryl: 18, ferrite: 18, core: 1 },
    mods: { speedMul: 1.14, dashRecoveryMul: 1.15 },
  }),
  Object.freeze({
    id: 'aether_conduit',
    set: 'aether',
    slot: 'conduit',
    name: 'Gale Capacitor',
    short: '+22% Jet · +20% Yield',
    perk: '+22% jetpack burn efficiency and +20% mineral & crystal harvest yield.',
    color: '#7fffe0',
    cost: { quartz: 18, beryl: 16, core: 1 },
    mods: { jetEfficiencyMul: 1.22, yieldMul: 1.2 },
  }),
  Object.freeze({
    id: 'aether_crown',
    set: 'aether',
    slot: 'crown',
    name: 'Starlight Halo',
    short: '+12% Air Dmg · +18% Regen',
    perk: '+12% damage while airborne/rail-grinding and +18% suit shield recharge.',
    color: '#9ef6ff',
    cost: { sungold: 16, quartz: 16, core: 1 },
    mods: { airDmgMul: 1.12, shieldRegenMul: 1.18 },
  }),
]);

export const RELIC_BY_ID = Object.freeze(Object.fromEntries(ASPECT_RELICS.map((r) => [r.id, r])));
export const RELIC_IDS = Object.freeze(ASPECT_RELICS.map((r) => r.id));

function emptyEquipped() {
  const out = {};
  for (const s of RELIC_SLOT_IDS) out[s] = null;
  return out;
}

export function readRelics(raw) {
  const owned = [];
  const seen = new Set();
  if (Array.isArray(raw?.owned)) {
    for (const id of raw.owned) {
      if (typeof id === 'string' && Object.hasOwn(RELIC_BY_ID, id) && !seen.has(id)) {
        seen.add(id);
        owned.push(id);
      }
    }
  }
  const equipped = emptyEquipped();
  if (raw?.equipped && typeof raw.equipped === 'object' && !Array.isArray(raw.equipped)) {
    for (const slot of RELIC_SLOT_IDS) {
      const id = raw.equipped[slot];
      if (typeof id === 'string' && seen.has(id) && RELIC_BY_ID[id]?.slot === slot) {
        equipped[slot] = id;
      }
    }
  }
  return { owned, equipped };
}

export function relicOwned(codex, id) {
  return Boolean(codex?.relics?.owned?.includes(id));
}

export function relicEquipped(codex, id) {
  const spec = RELIC_BY_ID[id];
  if (!spec) return false;
  return codex?.relics?.equipped?.[spec.slot] === id;
}

export function equippedRelicIds(codex) {
  const eq = codex?.relics?.equipped || {};
  return RELIC_SLOT_IDS.map((s) => eq[s]).filter((id) => Boolean(id && RELIC_BY_ID[id]));
}

export function computeRelicMods(codex) {
  const mods = {
    weaponDmgMul: 1,
    ordnanceDmgMul: 1,
    ordnanceCdMul: 1,
    blastRadiusMul: 1,
    critBonus: 0,
    shieldBonus: 0,
    shieldRegenMul: 1,
    reactionDmgMul: 1,
    breachDmgMul: 1,
    ramMaxBonus: 0,
    ramRegenMul: 1,
    skillChargeMul: 1,
    speedMul: 1,
    dashRecoveryMul: 1,
    jetEfficiencyMul: 1,
    yieldMul: 1,
    airDmgMul: 1,
    // Active 3-Piece Set Passives
    solarisNovaOn4thCrit: false,
    choirReactionRefund: false,
    aetherAirKillRefill: false,
    setCounts: { solaris: 0, choir: 0, aether: 0 },
    activeBonuses: [],
  };
  const eqIds = equippedRelicIds(codex);
  for (const id of eqIds) {
    const spec = RELIC_BY_ID[id];
    if (!spec) continue;
    mods.setCounts[spec.set] = (mods.setCounts[spec.set] || 0) + 1;
    const m = spec.mods || {};
    if (m.weaponDmgMul) mods.weaponDmgMul *= m.weaponDmgMul;
    if (m.ordnanceCdMul) mods.ordnanceCdMul *= m.ordnanceCdMul;
    if (m.blastRadiusMul) mods.blastRadiusMul *= m.blastRadiusMul;
    if (m.critBonus) mods.critBonus += m.critBonus;
    if (m.shieldBonus) mods.shieldBonus += m.shieldBonus;
    if (m.shieldRegenMul) mods.shieldRegenMul *= m.shieldRegenMul;
    if (m.reactionDmgMul) mods.reactionDmgMul *= m.reactionDmgMul;
    if (m.ramMaxBonus) mods.ramMaxBonus += m.ramMaxBonus;
    if (m.ramRegenMul) mods.ramRegenMul *= m.ramRegenMul;
    if (m.skillChargeMul) mods.skillChargeMul *= m.skillChargeMul;
    if (m.speedMul) mods.speedMul *= m.speedMul;
    if (m.dashRecoveryMul) mods.dashRecoveryMul *= m.dashRecoveryMul;
    if (m.jetEfficiencyMul) mods.jetEfficiencyMul *= m.jetEfficiencyMul;
    if (m.yieldMul) mods.yieldMul *= m.yieldMul;
    if (m.airDmgMul) mods.airDmgMul *= m.airDmgMul;
  }

  // Apply 2-Piece & 3-Piece Set Synergy Bonuses
  if (mods.setCounts.solaris >= 2) {
    mods.weaponDmgMul *= 1.15;
    mods.ordnanceDmgMul *= 1.15;
    mods.activeBonuses.push({ set: 'solaris', pieces: 2, label: 'Solaris 2pc' });
  }
  if (mods.setCounts.solaris >= 3) {
    mods.solarisNovaOn4thCrit = true;
    mods.activeBonuses.push({ set: 'solaris', pieces: 3, label: 'Solaris 3pc' });
  }
  if (mods.setCounts.choir >= 2) {
    mods.reactionDmgMul *= 1.25;
    mods.breachDmgMul *= 1.15;
    mods.activeBonuses.push({ set: 'choir', pieces: 2, label: 'Choir 2pc' });
  }
  if (mods.setCounts.choir >= 3) {
    mods.choirReactionRefund = true;
    mods.activeBonuses.push({ set: 'choir', pieces: 3, label: 'Choir 3pc' });
  }
  if (mods.setCounts.aether >= 2) {
    mods.speedMul *= 1.15;
    mods.dashRecoveryMul *= 1.2;
    mods.jetEfficiencyMul *= 1.2;
    mods.activeBonuses.push({ set: 'aether', pieces: 2, label: 'Aether 2pc' });
  }
  if (mods.setCounts.aether >= 3) {
    mods.aetherAirKillRefill = true;
    mods.activeBonuses.push({ set: 'aether', pieces: 3, label: 'Aether 3pc' });
  }

  return mods;
}

export function craftRelicBlocked(pack, id) {
  const spec = RELIC_BY_ID[id];
  if (!spec || !pack?.codex) return 'unknown';
  if (relicOwned(pack.codex, id)) return 'owned';
  for (const [item, need] of Object.entries(spec.cost || {})) {
    if ((pack.count?.(item) ?? 0) < need) return `Need ${need} ${ITEMS[item]?.name || item}`;
  }
  return null;
}

export function craftRelic(pack, id) {
  const spec = RELIC_BY_ID[id];
  if (!spec || !pack?.codex) return false;
  if (craftRelicBlocked(pack, id)) return false;
  const { codex } = pack;
  let crafted = false;
  codex.edit(() => {
    for (const [item, need] of Object.entries(spec.cost || {})) {
      if ((codex.pack?.[item] ?? 0) < need) return false;
    }
    for (const [item, need] of Object.entries(spec.cost || {})) {
      codex.pack[item] -= need;
      if (codex.pack[item] <= 0) delete codex.pack[item];
    }
    if (!codex.relics || typeof codex.relics !== 'object') codex.relics = readRelics();
    if (!codex.relics.owned.includes(id)) codex.relics.owned.push(id);
    codex.relics.equipped[spec.slot] = id;
    crafted = true;
    return true;
  });
  if (crafted) {
    codex.onChange?.();
    pack.onChange?.('relicCraft');
  }
  return crafted;
}

export function grantRelic(codex, id) {
  const spec = RELIC_BY_ID[id];
  if (!spec || !codex) return false;
  let granted = false;
  codex.edit(() => {
    if (!codex.relics || typeof codex.relics !== 'object') codex.relics = readRelics();
    if (codex.relics.owned.includes(id)) return false;
    codex.relics.owned.push(id);
    if (!codex.relics.equipped[spec.slot]) codex.relics.equipped[spec.slot] = id;
    granted = true;
    return true;
  });
  if (granted) codex.onChange?.();
  return granted;
}

export function equipRelic(pack, id) {
  const spec = RELIC_BY_ID[id];
  if (!spec || !pack?.codex) return false;
  const { codex } = pack;
  if (!relicOwned(codex, id)) return false;
  let changed = false;
  codex.edit(() => {
    if (!codex.relics || typeof codex.relics !== 'object') codex.relics = readRelics();
    const cur = codex.relics.equipped[spec.slot];
    codex.relics.equipped[spec.slot] = cur === id ? null : id;
    changed = true;
    return true;
  });
  if (changed) {
    codex.onChange?.();
    pack.onChange?.('relicEquip');
  }
  return changed;
}
