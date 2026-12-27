// Serath's salvageable blaster frames all fit the same grip, cooling jacket
// and secondary lance. The pack and the firing simulation share these specs.
import { computeSkillMods } from './skills.js';
import { BLASTER_DAMAGE } from './inventory.js';

export const FRAMES = [
  {
    id: 'rook', name: 'Rook', type: 'Pulse carbine', tier: 'Field', color: '#ffb559',
    source: 'Open the blaster locker.', perk: 'Accurate automatic fire. The coolest single shot.',
    gap: 0.18, pellets: 1, power: 1, heat: 0.055, speed: 120, kick: 1, pitch: 1,
  },
  {
    id: 'finch', name: 'Finch', type: 'Scattergun', tier: 'Field', color: '#ff7977',
    source: 'Open the blaster locker.', perk: 'Seven pellets converge up close. Pull a Warden in with the hook.',
    gap: 0.48, pellets: 7, power: 0.4, heat: 0.165, speed: 105, kick: 1.6, pitch: 0.66,
  },
  {
    id: 'ibis', name: 'Ibis', type: 'Rail rifle', tier: 'Rare', color: '#8eeaff',
    source: 'Defeat a Warden.', perk: 'A high-velocity slug punches through the first Warden into a second.',
    gap: 0.53, pellets: 1, power: 2.5, heat: 0.14, speed: 260, kick: 1.35, pitch: 1.14,
  },
  {
    id: 'shrike', name: 'Shrike', type: 'Twin repeater', tier: 'Relic', color: '#d49bff',
    source: 'Defeat the Sovereign Overlord.', perk: 'Paired bolts from twin barrels. Eye hits bleed off heat.',
    gap: 0.10, pellets: 2, power: 0.4, heat: 0.065, speed: 145, kick: 0.55, pitch: 1.32,
  },
  {
    id: 'afterglow', name: 'Afterglow', type: 'Starburst bow', tier: 'Relic', color: '#ffe271',
    source: 'Complete Last Light.', perk: 'One hit primes a Warden. The next detonates a shockwave through the pack.',
    gap: 0.35, pellets: 1, power: 1.85, heat: 0.11, speed: 88, kick: 1.15, pitch: 0.82,
  },
];

const findFrame = (id) => FRAMES.find((f) => f.id === id);
const DROPS = { ibis: 'vaultbreaker', shrike: 'overlord' };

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
  if (id === 'afterglow') return Boolean(codex.dispatches?.has('last-light'));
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
