// Serath's salvageable blaster frames all fit the same grip, cooling jacket
// and secondary lance. The pack and the firing simulation share these specs.
import { computeSkillMods } from './skills.js';
import { BLASTER_DAMAGE } from './inventory.js';

export const FRAMES = [
  {
    id: 'rook', name: 'Rook', type: 'Pulse carbine', tier: 'Field', element: 'solar', color: '#ffb559',
    source: 'Open the blaster locker.', perk: 'Accurate automatic fire. The coolest single shot.',
    gap: 0.18, pellets: 1, power: 1, heat: 0.055, speed: 120, kick: 1, pitch: 1,
  },
  {
    id: 'finch', name: 'Finch', type: 'Scattergun', tier: 'Field', element: 'solar', color: '#ff7977',
    source: 'Open the blaster locker.', perk: 'Seven pellets converge up close. Pull a Warden in with the hook.',
    gap: 0.48, pellets: 7, power: 0.4, heat: 0.165, speed: 105, kick: 1.6, pitch: 0.66,
  },
  {
    id: 'ibis', name: 'Ibis', type: 'Rail rifle', tier: 'Rare', element: 'arc', color: '#8eeaff',
    source: 'Defeat a Warden.', perk: 'A high-velocity arc slug punches through the first Warden into a second. Bonus vs charging foes.',
    gap: 0.53, pellets: 1, power: 2.5, heat: 0.14, speed: 260, kick: 1.35, pitch: 1.14,
  },
  {
    id: 'kestrel', name: 'Kestrel', type: 'Cryo burst SMG', tier: 'Rare', element: 'cryo', color: '#7ce8ff',
    source: 'Defeat a Warden or raid squad.', perk: 'Rapid 3-round cryo burst chills foes 45% slower and boosts crit & slam shatter +50%.',
    gap: 0.24, pellets: 3, power: 0.55, heat: 0.085, speed: 155, kick: 0.72, pitch: 1.42,
  },
  {
    id: 'helion', name: 'Helion', type: 'Solar plasma mortar', tier: 'Rare', element: 'solar', color: '#ff8a3d',
    source: 'Defeat the Sovereign Overlord or shatter a Storm Geode.', perk: 'Volatile solar shell explodes in a 6.5 m blast, igniting every foe in range.',
    gap: 0.62, pellets: 1, power: 2.1, heat: 0.19, speed: 78, kick: 1.75, pitch: 0.58, splash: 6.5,
  },
  {
    id: 'shrike', name: 'Shrike', type: 'Twin repeater', tier: 'Relic', element: 'void', color: '#d49bff',
    source: 'Defeat the Sovereign Overlord.', perk: 'Paired bolts from twin barrels. Eye hits bleed off heat.',
    gap: 0.10, pellets: 2, power: 0.4, heat: 0.065, speed: 145, kick: 0.55, pitch: 1.32,
  },
  {
    id: 'afterglow', name: 'Afterglow', type: 'Starburst bow', tier: 'Relic', element: 'solar', color: '#ffe271',
    source: 'Complete Last Light.', perk: 'One hit primes a Warden. The next detonates a shockwave through the pack.',
    gap: 0.35, pellets: 1, power: 1.85, heat: 0.11, speed: 88, kick: 1.15, pitch: 0.82,
  },
  {
    id: 'vortex', name: 'Vortex', type: 'Void arc cannon', tier: 'Relic', element: 'void', color: '#c47dff',
    source: 'Complete Last Light.', perk: 'Resonant void orb pulls nearby foes inward and primes them for Harmonic Shatter.',
    gap: 0.44, pellets: 1, power: 1.65, heat: 0.135, speed: 96, kick: 1.2, pitch: 0.76, pull: 8.0,
  },
];

const findFrame = (id) => FRAMES.find((f) => f.id === id);
const DROPS = { ibis: 'vaultbreaker', shrike: 'overlord', kestrel: 'vaultbreaker', helion: 'overlord' };

export function readArmory(data) {
  return {
    equipped: findFrame(data?.equipped)?.id ?? FRAMES[0].id,
    finds: Object.keys(DROPS).filter((id) => Array.isArray(data?.finds) && data.finds.includes(id)),
  };
}

// Older saves keep their trophies. A frame may also drop before its owner
// recovers the blaster grip, including a kill with the rover.
function recovered(codex, id) {
  if (id === 'rook' || id === 'finch') return true;
  if (id === 'afterglow' || id === 'vortex') return Boolean(codex.dispatches?.has('last-light'));
  if (id === 'kestrel') {
    return Boolean(codex.armory?.finds.includes('kestrel') || codex.armory?.finds.includes('ibis') || codex.milestones.has('vaultbreaker'));
  }
  if (id === 'helion') {
    return Boolean(codex.armory?.finds.includes('helion') || codex.milestones.has('overlord'));
  }
  return Object.hasOwn(DROPS, id) && (codex.armory?.finds.includes(id) || codex.milestones.has(DROPS[id]));
}

export function frameUnlocked(codex, id) {
  return codex.gear.has('blaster') && recovered(codex, id);
}

export function equippedFrame(codex) {
  const frame = findFrame(codex.armory?.equipped);
  return frame && frameUnlocked(codex, frame.id) ? frame : FRAMES[0];
}

export function equipFrame(pack, id) {
  const { codex } = pack;
  let changed = false;
  codex.edit(() => {
    if (!frameUnlocked(codex, id) || equippedFrame(codex).id === id) return;
    codex.armory.equipped = id;
    changed = true;
  });
  if (changed) pack.onChange('frame');
  return changed;
}

export function recoverFrame(codex, boss) {
  const id = boss ? 'shrike' : 'ibis';
  if (recovered(codex, id)) return null;
  let drop = null;
  codex.edit(() => {
    if (recovered(codex, id)) return;
    codex.armory.finds.push(id);
    drop = findFrame(id);
  });
  return drop;
}

export function baseDamage(codex, skills = computeSkillMods(codex)) {
  return Math.round((codex.upgrades.has('coil') ? BLASTER_DAMAGE.coil : BLASTER_DAMAGE.base) * skills.blasterDmgMul);
}

export function frameStats(codex, id) {
  const f = findFrame(id);
  if (!f) return null;
  return {
    damage: Math.round(baseDamage(codex) * f.power),
    rpm: Math.round(60 / f.gap),
    shots: Math.ceil(1 / f.heat),
  };
}
