// Borderlands 4-inspired Tactical Ordnance Arsenal:
// Four rechargeable, swappable Exo-Suit Ordnance payloads persisted in Codex
// and fabricated in Field Pack -> Armory. Pure data + transaction helpers so
// runtime (gear.js, packView.js, kitHud.js, codex.js) and unit tests share one spec.

export const ORDNANCE_SPECS = [
  {
    id: 'frag',
    name: 'Resonance Frag',
    shortName: 'FRAG',
    type: 'Elemental Grenade',
    element: 'frame', // dynamically inherits equipped blaster frame's element
    color: '#ffaa3d',
    cooldown: 7.0,
    defaultOwned: true,
    short: 'Bouncing elemental frag · inherits frame element',
    perk: 'Bouncing resonance charge infused with your equipped blaster frame element. Triggers elemental reactions and cracks mineral lodes.',
    cost: {},
  },
  {
    id: 'mirv',
    name: 'Solar MIRV Cluster',
    shortName: 'MIRV CLUSTER',
    type: 'Cluster Munition',
    element: 'solar',
    color: '#ff8a3d',
    cooldown: 8.5,
    childCount: 4,
    childDamage: 38,
    childRadius: 6.0,
    short: 'Splits into 4 solar sub-bombs · 10 m saturation',
    perk: 'Detonates into 4 arcing Solar plasma sub-munitions across a 10 m zone, igniting Scorch, detonating barrels, and chaining Thermal Shock.',
    cost: { sungold: 25, ferrite: 25 },
  },
  {
    id: 'stasis',
    name: 'Cryo Stasis Dome',
    shortName: 'CRYO STASIS',
    type: 'Containment Field',
    element: 'cryo',
    color: '#7ce8ff',
    cooldown: 10.0,
    duration: 5.0,
    radius: 6.8,
    slowMul: 0.35,
    playerShieldRate: 18,
    short: '5 s 6.8 m Cryo Dome · -65% foe speed · +18/s shield',
    perk: 'Deploys a 5 s geodesic Cryo Stasis field that chills and slows all Raiders and Wardens inside by 65% while recharging your Suit Shield.',
    cost: { beryl: 30, quartz: 25, core: 1 },
  },
  {
    id: 'seeker',
    name: 'Void Seeker Swarm',
    shortName: 'VOID SEEKER',
    type: 'Homing Micro-Drones',
    element: 'void',
    color: '#d49bff',
    cooldown: 9.0,
    droneCount: 3,
    droneDamage: 42,
    lockRange: 48,
    short: '3 homing Void drones · strips Aegis · hits aerials',
    perk: 'Launches 3 homing Void Choir micro-drones that curve toward nearby Wardens, Raiders & Sentinel Patrols, pulling foes and cracking Aegis plates.',
    cost: { quartz: 25, sungold: 20, core: 1 },
  },
];

export const ORDNANCE_IDS = ORDNANCE_SPECS.map((o) => o.id);
export const ORDNANCE_BY_ID = Object.fromEntries(ORDNANCE_SPECS.map((o) => [o.id, o]));

export function readOrdnance(data) {
  const owned = ['frag'];
  if (Array.isArray(data?.owned)) {
    for (const o of ORDNANCE_SPECS) {
      if (o.id !== 'frag' && data.owned.includes(o.id)) owned.push(o.id);
    }
  }
  const ownedSet = new Set(owned);
  const equipped = typeof data?.equipped === 'string' && ownedSet.has(data.equipped)
    ? data.equipped
    : 'frag';
  return { owned, equipped };
}

export function ordnanceOwned(codex, id) {
  if (!Object.hasOwn(ORDNANCE_BY_ID, id)) return false;
  if (id === 'frag') return true;
  return Boolean(codex?.ordnance?.owned?.includes(id));
}

export function equippedOrdnance(codex) {
  const id = codex?.ordnance?.equipped;
  if (typeof id === 'string' && ordnanceOwned(codex, id)) return ORDNANCE_BY_ID[id];
  return ORDNANCE_BY_ID.frag;
}

export function craftOrdnanceBlocked(pack, id) {
  if (!Object.hasOwn(ORDNANCE_BY_ID, id)) return 'unknown';
  if (ordnanceOwned(pack.codex, id)) return 'owned';
  const { cost } = ORDNANCE_BY_ID[id];
  return Object.entries(cost).every(([item, n]) => pack.count(item) >= n) ? null : 'cost';
}

export function craftOrdnance(pack, id) {
  const { codex } = pack;
  let crafted = false;
  codex.edit(() => {
    if (craftOrdnanceBlocked(pack, id)) return false;
    const spec = ORDNANCE_BY_ID[id];
    for (const [item, n] of Object.entries(spec.cost)) codex.pack[item] -= n;
    if (!codex.ordnance || typeof codex.ordnance !== 'object') codex.ordnance = readOrdnance();
    if (!Array.isArray(codex.ordnance.owned)) codex.ordnance.owned = ['frag'];
    if (!codex.ordnance.owned.includes(id)) codex.ordnance.owned.push(id);
    codex.ordnance.equipped = id;
    crafted = true;
  });
  if (crafted) {
    codex.onChange?.();
    pack.onChange?.('ordnanceCraft');
  }
  return crafted;
}

export function equipOrdnance(pack, id) {
  const { codex } = pack;
  let changed = false;
  codex.edit(() => {
    if (!ordnanceOwned(codex, id)) return false;
    if (!codex.ordnance || typeof codex.ordnance !== 'object') codex.ordnance = readOrdnance();
    if (codex.ordnance.equipped === id) return false;
    codex.ordnance.equipped = id;
    changed = true;
  });
  if (changed) {
    codex.onChange?.();
    pack.onChange?.('ordnanceEquip');
  }
  return changed;
}

export function cycleOrdnance(pack, dir = 1) {
  const { codex } = pack;
  const owned = ORDNANCE_IDS.filter((id) => ordnanceOwned(codex, id));
  if (owned.length <= 1) return equippedOrdnance(codex);
  const cur = equippedOrdnance(codex).id;
  const idx = owned.indexOf(cur);
  const next = owned[((idx + (dir < 0 ? -1 : 1)) % owned.length + owned.length) % owned.length];
  equipOrdnance(pack, next);
  return ORDNANCE_BY_ID[next];
}
