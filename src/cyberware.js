// Cyberpunk 2077-inspired Exo-Suit Cyberware Implant Bay.
// Five anatomical slots (Neural Cortex, Subdermal Weave, Leg Actuators,
// Tactical Optics, Cyber-Arms), two craftable/swappable implants per slot = 10 implants.
// Pure data + Codex/Pack transaction helpers so unit tests and UI share one spec.

export const CYBERWARE_SLOTS = [
  { id: 'neural', name: 'Neural Cortex', accent: '#7ef6ff', desc: 'Reflex dilation & Breach cyberdeck processing.' },
  { id: 'subdermal', name: 'Subdermal Weave', accent: '#d49bff', desc: 'Optical phase-cloaking & reactive shock defense.' },
  { id: 'legs', name: 'Leg Actuators', accent: '#ffd266', desc: 'Thruster double-jump & kinetic ground-slam tendons.' },
  { id: 'optics', name: 'Tactical Optics', accent: '#7fffe0', desc: 'Kiroshi biometric scan overdrive & smart-link ballistics.' },
  { id: 'arms', name: 'Cyber-Arms', accent: '#ff8a5c', desc: 'Harmonic Mantis Blades & Choir Monowire melee cyberware.' },
];

export const CYBERWARE_SLOT_IDS = CYBERWARE_SLOTS.map((s) => s.id);

export const CYBERWARE_IMPLANTS = [
  {
    id: 'kerenzikov',
    slot: 'neural',
    name: 'Kerenzikov Reflex Synapses',
    short: '1.6 s Reflex Slow-Mo · +25% Crit',
    perk: 'Air-dashing or sliding while aiming slows hostile perception for 1.6 s and boosts weakpoint critical damage by +25%.',
    color: '#7ef6ff',
    cost: { beryl: 30, quartz: 25, core: 1 },
    mods: { kerenzikovSec: 1.6, critBonus: 0.25 },
  },
  {
    id: 'ram_overclock',
    slot: 'neural',
    name: 'Netrunner RAM Array',
    short: '+40 Max RAM · +45% Regen · +25% Skill',
    perk: 'Expands Visor Breach Deck capacity by +40 RAM, accelerates RAM regeneration by 45%, and refunds +25% Action Skill charge on every breach upload.',
    color: '#6ee7ff',
    cost: { beryl: 35, sungold: 20, core: 1 },
    mods: { bonusRam: 40, ramRegenMul: 1.45, breachSkillRefund: 25 },
  },
  {
    id: 'optical_camo',
    slot: 'subdermal',
    name: 'Choir Phase-Cloak',
    short: '3.5 s Phase Cloak · +45% Shield Regen',
    perk: 'Exo-Dashing engages a 3.5 s translucent phase cloak that slows hostile fire cadence by 45% and accelerates Suit Shield regeneration by 45%.',
    color: '#d49bff',
    cost: { quartz: 35, beryl: 25, core: 1 },
    mods: { camoSec: 3.5, shieldRegenMul: 1.45 },
  },
  {
    id: 'reactive_plating',
    slot: 'subdermal',
    name: 'Kinetic Discharge Matrix',
    short: '11 m Arc Shockwave on Shield Break',
    perk: 'When your Suit Shield breaks or absorbs heavy melee/close-range fire, automatically emits an 11 m Arc Shockwave dealing 45 arc damage and staggering foes.',
    color: '#ff8978',
    cost: { ferrite: 35, sungold: 25, core: 2 },
    mods: { dischargeRadius: 11, dischargeDmg: 45 },
  },
  {
    id: 'fortified_ankles',
    slot: 'legs',
    name: 'Fortified Thruster Ankles',
    short: 'Midair Double-Jump · +24% Jump Lift',
    perk: 'Installs pneumatic thruster ankles enabling a crisp midair Double-Jump before jetpack ignition and boosting base jump height by +24%.',
    color: '#ffd266',
    cost: { ferrite: 30, beryl: 30, sungold: 15 },
    mods: { doubleJump: true, jumpMul: 1.24 },
  },
  {
    id: 'lynx_paws',
    slot: 'legs',
    name: 'Kinetic Glide Tendons',
    short: '+16% Sprint · +28% Slide · +35% Slam',
    perk: 'Increases sprint speed by 16%, powerslide momentum by 28%, and expands Ground-Slam impact radius and damage by +35%.',
    color: '#7fffe0',
    cost: { ferrite: 30, quartz: 30, sungold: 15 },
    mods: { speedMul: 1.16, slideMul: 1.28, slamMul: 1.35 },
  },
  {
    id: 'kiroshi_oracle',
    slot: 'optics',
    name: 'Kiroshi Oracle Optics',
    short: '+40% Visor Speed · +30% Tagged Crit',
    perk: 'Accelerates Analysis Visor biometric locks by 40%, adds +30% weakpoint critical damage against Visor-tagged foes, and auto-tags hostiles within 42 m on radar pulses.',
    color: '#7fffe0',
    cost: { quartz: 30, beryl: 25, core: 1 },
    mods: { visorSpeedMul: 1.4, taggedCritBonus: 0.3, autoTagRadius: 42 },
  },
  {
    id: 'smart_link',
    slot: 'optics',
    name: 'Smart-Link Ballistic Optics',
    short: '-28% Ordnance CD · +12 RAM on Crit',
    perk: 'Links Exo-Suit optics directly to Tactical Ordnance bays, cutting ordnance recharge by 28% and siphoning +12 Breach RAM on every weakpoint critical hit.',
    color: '#ffcb47',
    cost: { sungold: 30, ferrite: 25, core: 1 },
    mods: { ordnanceCdMul: 0.72, critRamRefund: 12 },
  },
  {
    id: 'mantis_blades',
    slot: 'arms',
    name: 'Harmonic Mantis Blades',
    short: '6.5 m Lunge · +80% Solar Slash · Kill Dash Refill',
    perk: 'Deploys twin forearm plasma blades that lunge 6.5 m into targets for +80% Solar melee damage, ignite Scorch reactions, and refill 1 Exo-Dash charge on takedown.',
    color: '#ff8a5c',
    cost: { sungold: 30, ferrite: 30, core: 1 },
    mods: { meleeArm: 'mantis', meleeDmgMul: 1.8, meleeLunge: 6.5, meleeBurnSec: 4.5, meleeKillDashRefill: true },
  },
  {
    id: 'monowire',
    slot: 'arms',
    name: 'Choir Monowire Whip',
    short: '11.5 m Cleave · +20 RAM/Hit · Spreads Breach',
    perk: 'Extends an 11.5 m / 115° luminous Void-Arc monowire whip that cleaves squads, siphons +20 Breach RAM per hit, cracks Aegis plates, and propagates active statuses.',
    color: '#d49bff',
    cost: { quartz: 30, beryl: 30, core: 1 },
    mods: { meleeArm: 'monowire', meleeRange: 11.5, meleeConeDeg: 115, meleeRamPerHit: 20, meleeVoidSec: 4.0, meleeSpreadStatus: true },
  },
];

export const CYBERWARE_BY_ID = Object.fromEntries(CYBERWARE_IMPLANTS.map((c) => [c.id, c]));

export function readCyberware(data) {
  const owned = CYBERWARE_IMPLANTS
    .map((c) => c.id)
    .filter((id) => Array.isArray(data?.owned) && data.owned.includes(id));
  const ownedSet = new Set(owned);
  const equipped = { neural: null, subdermal: null, legs: null, optics: null, arms: null };
  if (data?.equipped && typeof data.equipped === 'object' && !Array.isArray(data.equipped)) {
    for (const slot of CYBERWARE_SLOT_IDS) {
      const id = data.equipped[slot];
      if (typeof id === 'string' && ownedSet.has(id) && CYBERWARE_BY_ID[id]?.slot === slot) {
        equipped[slot] = id;
      }
    }
  }
  return { owned, equipped };
}

export function cyberwareOwned(codex, id) {
  return Object.hasOwn(CYBERWARE_BY_ID, id) && Boolean(codex?.cyberware?.owned?.includes(id));
}

export function equippedCyberwareIds(codex) {
  const eq = codex?.cyberware?.equipped;
  if (!eq || typeof eq !== 'object') return [];
  const out = [];
  for (const slot of CYBERWARE_SLOT_IDS) {
    const id = eq[slot];
    if (typeof id === 'string' && cyberwareOwned(codex, id) && CYBERWARE_BY_ID[id]?.slot === slot) {
      out.push(id);
    }
  }
  return out;
}

export function computeCyberwareMods(codex) {
  const mods = {
    kerenzikovSec: 0,
    critBonus: 0,
    bonusRam: 0,
    ramRegenMul: 1,
    breachSkillRefund: 0,
    camoSec: 0,
    shieldRegenMul: 1,
    dischargeRadius: 0,
    dischargeDmg: 0,
    doubleJump: false,
    jumpMul: 1,
    speedMul: 1,
    slideMul: 1,
    slamMul: 1,
    visorSpeedMul: 1,
    taggedCritBonus: 0,
    autoTagRadius: 0,
    ordnanceCdMul: 1,
    critRamRefund: 0,
    meleeArm: null,
    meleeDmgMul: 1,
    meleeLunge: 0,
    meleeBurnSec: 0,
    meleeKillDashRefill: false,
    meleeRange: 0,
    meleeConeDeg: 0,
    meleeRamPerHit: 0,
    meleeVoidSec: 0,
    meleeSpreadStatus: false,
  };
  for (const id of equippedCyberwareIds(codex)) {
    const m = CYBERWARE_BY_ID[id]?.mods;
    if (!m) continue;
    if (m.kerenzikovSec) mods.kerenzikovSec = Math.max(mods.kerenzikovSec, m.kerenzikovSec);
    if (m.critBonus) mods.critBonus += m.critBonus;
    if (m.bonusRam) mods.bonusRam += m.bonusRam;
    if (m.ramRegenMul) mods.ramRegenMul *= m.ramRegenMul;
    if (m.breachSkillRefund) mods.breachSkillRefund += m.breachSkillRefund;
    if (m.camoSec) mods.camoSec = Math.max(mods.camoSec, m.camoSec);
    if (m.shieldRegenMul) mods.shieldRegenMul *= m.shieldRegenMul;
    if (m.dischargeRadius) {
      mods.dischargeRadius = Math.max(mods.dischargeRadius, m.dischargeRadius);
      mods.dischargeDmg = Math.max(mods.dischargeDmg, m.dischargeDmg ?? 45);
    }
    if (m.doubleJump) mods.doubleJump = true;
    if (m.jumpMul) mods.jumpMul *= m.jumpMul;
    if (m.speedMul) mods.speedMul *= m.speedMul;
    if (m.slideMul) mods.slideMul *= m.slideMul;
    if (m.slamMul) mods.slamMul *= m.slamMul;
    if (m.visorSpeedMul) mods.visorSpeedMul *= m.visorSpeedMul;
    if (m.taggedCritBonus) mods.taggedCritBonus += m.taggedCritBonus;
    if (m.autoTagRadius) mods.autoTagRadius = Math.max(mods.autoTagRadius, m.autoTagRadius);
    if (m.ordnanceCdMul) mods.ordnanceCdMul *= m.ordnanceCdMul;
    if (m.critRamRefund) mods.critRamRefund += m.critRamRefund;
    if (m.meleeArm) mods.meleeArm = m.meleeArm;
    if (m.meleeDmgMul) mods.meleeDmgMul *= m.meleeDmgMul;
    if (m.meleeLunge) mods.meleeLunge = Math.max(mods.meleeLunge, m.meleeLunge);
    if (m.meleeBurnSec) mods.meleeBurnSec = Math.max(mods.meleeBurnSec, m.meleeBurnSec);
    if (m.meleeKillDashRefill) mods.meleeKillDashRefill = true;
    if (m.meleeRange) mods.meleeRange = Math.max(mods.meleeRange, m.meleeRange);
    if (m.meleeConeDeg) mods.meleeConeDeg = Math.max(mods.meleeConeDeg, m.meleeConeDeg);
    if (m.meleeRamPerHit) mods.meleeRamPerHit += m.meleeRamPerHit;
    if (m.meleeVoidSec) mods.meleeVoidSec = Math.max(mods.meleeVoidSec, m.meleeVoidSec);
    if (m.meleeSpreadStatus) mods.meleeSpreadStatus = true;
  }
  return mods;
}

export function craftCyberwareBlocked(pack, id) {
  if (!Object.hasOwn(CYBERWARE_BY_ID, id)) return 'unknown';
  if (cyberwareOwned(pack.codex, id)) return 'owned';
  const { cost } = CYBERWARE_BY_ID[id];
  return Object.entries(cost).every(([item, n]) => pack.count(item) >= n) ? null : 'cost';
}

export function craftCyberware(pack, id) {
  const { codex } = pack;
  let crafted = false;
  codex.edit(() => {
    if (craftCyberwareBlocked(pack, id)) return false;
    const spec = CYBERWARE_BY_ID[id];
    for (const [item, n] of Object.entries(spec.cost)) codex.pack[item] -= n;
    if (!codex.cyberware || typeof codex.cyberware !== 'object') codex.cyberware = readCyberware();
    if (!Array.isArray(codex.cyberware.owned)) codex.cyberware.owned = [];
    codex.cyberware.owned.push(id);
    if (!codex.cyberware.equipped || typeof codex.cyberware.equipped !== 'object') {
      codex.cyberware.equipped = { neural: null, subdermal: null, legs: null, optics: null, arms: null };
    }
    // Auto-install into the anatomical slot if empty so newly crafted chrome pays off immediately.
    if (!codex.cyberware.equipped[spec.slot]) {
      codex.cyberware.equipped[spec.slot] = id;
    }
    crafted = true;
  });
  if (crafted) {
    codex.onChange?.();
    pack.onChange?.('cyberCraft');
  }
  return crafted;
}

export function equipCyberware(pack, id, { install = null } = {}) {
  const { codex } = pack;
  let changed = false;
  codex.edit(() => {
    if (!cyberwareOwned(codex, id)) return false;
    const spec = CYBERWARE_BY_ID[id];
    if (!codex.cyberware.equipped || typeof codex.cyberware.equipped !== 'object') {
      codex.cyberware.equipped = { neural: null, subdermal: null, legs: null, optics: null, arms: null };
    }
    const cur = codex.cyberware.equipped[spec.slot];
    const want = install === null ? cur !== id : Boolean(install);
    if (want) {
      if (cur === id) return false;
      codex.cyberware.equipped[spec.slot] = id;
      changed = true;
    } else {
      if (cur !== id) return false;
      codex.cyberware.equipped[spec.slot] = null;
      changed = true;
    }
  });
  if (changed) {
    codex.onChange?.();
    pack.onChange?.('cyberEquip');
  }
  return changed;
}
