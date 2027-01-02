// Borderlands 4 / Cyberpunk 2077-inspired 3-Slot Exo-Suit Loadout Presets.
// Captures and one-click swaps Blaster Frame, fitted Mod Chip, Tactical Ordnance,
// Action Skill, PIP-1 Wingman Protocol, and all 5 Cyberware slots atomically.
// Pure data + Codex/Pack transaction helpers shared by Pilot UI, Field Pack, and tests.
import { FRAMES, MOD_BY_ID, equippedFrame, equippedMod, frameUnlocked, modOwned } from './armory.js';
import { ORDNANCE_BY_ID, equippedOrdnance, ordnanceOwned } from './ordnance.js';
import { CYBERWARE_SLOT_IDS, CYBERWARE_BY_ID, cyberwareOwned, readCyberware } from './cyberware.js';
import { RELIC_SLOT_IDS, RELIC_BY_ID, relicOwned, readRelics } from './relics.js';
import { CONTRABAND_BY_ID, contrabandOwned, readContraband } from './contraband.js';
import {
  ACTION_SKILLS, ACTION_SKILL_IDS, normalizeActionSkill,
  WINGMAN_MODES, WINGMAN_MODE_IDS, normalizeWingmanMode,
} from './worldData.js';

export const LOADOUT_SLOTS = Object.freeze([
  Object.freeze({
    id: 'slot1',
    index: 1,
    defaultName: 'SOLAR VANGUARD',
    color: '#ff9a42',
    archetype: {
      frame: 'solaris',
      mod: 'overclock',
      ordnance: 'mirv',
      actionSkill: 'supernova',
      wingman: 'aegis',
      cyberware: {
        neural: 'kerenzikov',
        subdermal: 'reactive_plating',
        legs: 'lynx_paws',
        optics: 'smart_link',
        arms: 'mantis_blades',
      },
      relics: { core: 'solaris_core', conduit: 'solaris_conduit', crown: 'solaris_crown' },
      contraband: 'overburn_capacitor',
    },
  }),
  Object.freeze({
    id: 'slot2',
    index: 2,
    defaultName: 'NEURAL PHANTOM',
    color: '#d49bff',
    archetype: {
      frame: 'eclipse',
      mod: 'singularity_cell',
      ordnance: 'seeker',
      actionSkill: 'singularity',
      wingman: 'echo',
      cyberware: {
        neural: 'ram_overclock',
        subdermal: 'optical_camo',
        legs: 'fortified_ankles',
        optics: 'kiroshi_oracle',
        arms: 'monowire',
      },
      relics: { core: 'choir_core', conduit: 'choir_conduit', crown: 'choir_crown' },
      contraband: 'blackwall_daemon',
    },
  }),
  Object.freeze({
    id: 'slot3',
    index: 3,
    defaultName: 'CRYO HARMONIST',
    color: '#7ce8ff',
    archetype: {
      frame: 'glacier',
      mod: 'cryo_core',
      ordnance: 'stasis',
      actionSkill: 'sandevistan',
      wingman: 'overwatch',
      cyberware: {
        neural: 'kerenzikov',
        subdermal: 'optical_camo',
        legs: 'fortified_ankles',
        optics: 'kiroshi_oracle',
        arms: 'monowire',
      },
      relics: { core: 'aether_core', conduit: 'aether_conduit', crown: 'aether_crown' },
      contraband: 'aether_overdrive',
    },
  }),
]);

export const LOADOUT_SLOT_IDS = Object.freeze(LOADOUT_SLOTS.map((s) => s.id));
export const LOADOUT_BY_ID = Object.freeze(Object.fromEntries(LOADOUT_SLOTS.map((s) => [s.id, s])));
const FRAME_IDS = new Set(FRAMES.map((f) => f.id));

function sanitizePreset(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const frame = typeof raw.frame === 'string' && FRAME_IDS.has(raw.frame) ? raw.frame : null;
  const mod = typeof raw.mod === 'string' && Object.hasOwn(MOD_BY_ID, raw.mod) ? raw.mod : null;
  const ordnance = typeof raw.ordnance === 'string' && Object.hasOwn(ORDNANCE_BY_ID, raw.ordnance) ? raw.ordnance : null;
  const actionSkill = typeof raw.actionSkill === 'string' && ACTION_SKILL_IDS.includes(raw.actionSkill)
    ? raw.actionSkill
    : null;
  const wingman = typeof raw.wingman === 'string' && WINGMAN_MODE_IDS.includes(raw.wingman)
    ? raw.wingman
    : null;
  const cyberware = {};
  if (raw.cyberware && typeof raw.cyberware === 'object' && !Array.isArray(raw.cyberware)) {
    for (const slot of CYBERWARE_SLOT_IDS) {
      const id = raw.cyberware[slot];
      cyberware[slot] = (typeof id === 'string' && CYBERWARE_BY_ID[id]?.slot === slot) ? id : null;
    }
  } else {
    for (const slot of CYBERWARE_SLOT_IDS) cyberware[slot] = null;
  }
  const relics = {};
  if (raw.relics && typeof raw.relics === 'object' && !Array.isArray(raw.relics)) {
    for (const slot of RELIC_SLOT_IDS) {
      const id = raw.relics[slot];
      relics[slot] = (typeof id === 'string' && RELIC_BY_ID[id]?.slot === slot) ? id : null;
    }
  } else {
    for (const slot of RELIC_SLOT_IDS) relics[slot] = null;
  }
  const contraband = typeof raw.contraband === 'string' && Object.hasOwn(CONTRABAND_BY_ID, raw.contraband)
    ? raw.contraband
    : null;
  const name = typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim().slice(0, 28)
    : null;
  return { name, frame, mod, ordnance, actionSkill, wingman, cyberware, relics, contraband };
}

export function readLoadouts(data) {
  const out = {};
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const id of LOADOUT_SLOT_IDS) {
      const clean = sanitizePreset(data[id]);
      if (clean) out[id] = clean;
    }
  }
  return out;
}

export function captureLoadout(codex) {
  const frame = equippedFrame(codex);
  const mod = equippedMod(codex, frame.id);
  const ord = equippedOrdnance(codex);
  const cw = readCyberware(codex?.cyberware);
  const rel = readRelics(codex?.relics);
  const cb = readContraband(codex?.contraband);
  return {
    frame: frame.id,
    mod: mod?.id ?? null,
    ordnance: ord.id,
    actionSkill: normalizeActionSkill(codex?.actionSkill),
    wingman: normalizeWingmanMode(codex?.wingmanMode),
    cyberware: { ...cw.equipped },
    relics: { ...rel.equipped },
    contraband: cb.equippedProtocol,
  };
}

export function saveLoadout(pack, slotId, { name = null } = {}) {
  if (!Object.hasOwn(LOADOUT_BY_ID, slotId) || !pack?.codex) return false;
  const { codex } = pack;
  let saved = false;
  codex.edit(() => {
    if (!codex.loadouts || typeof codex.loadouts !== 'object') codex.loadouts = {};
    const snap = captureLoadout(codex);
    const trimmed = typeof name === 'string' && name.trim()
      ? name.trim().slice(0, 28)
      : (codex.loadouts[slotId]?.name || LOADOUT_BY_ID[slotId].defaultName);
    codex.loadouts[slotId] = { name: trimmed, ...snap };
    saved = true;
  });
  if (saved) {
    codex.onChange?.();
    pack.onChange?.('loadoutSave');
  }
  return saved;
}

export function applyLoadout(pack, slotId) {
  const spec = LOADOUT_BY_ID[slotId];
  if (!spec || !pack?.codex) return { ok: false, reason: 'unknown', applied: [], skipped: [] };
  const { codex } = pack;
  const preset = codex.loadouts?.[slotId] || spec.archetype;
  const applied = [];
  const skipped = [];

  codex.edit(() => {
    if (preset.frame) {
      if (frameUnlocked(codex, preset.frame)) {
        codex.armory.equipped = preset.frame;
        applied.push(`frame:${preset.frame}`);
      } else {
        skipped.push(`frame:${preset.frame}`);
      }
    }
    const targetFrame = codex.armory?.equipped;
    if (targetFrame && frameUnlocked(codex, targetFrame)) {
      if (!codex.armory.fitted || typeof codex.armory.fitted !== 'object') codex.armory.fitted = {};
      if (preset.mod) {
        if (modOwned(codex, preset.mod)) {
          codex.armory.fitted[targetFrame] = preset.mod;
          applied.push(`mod:${preset.mod}`);
        } else {
          skipped.push(`mod:${preset.mod}`);
        }
      } else if (codex.loadouts?.[slotId]) {
        delete codex.armory.fitted[targetFrame];
      }
    }
    if (preset.ordnance) {
      if (ordnanceOwned(codex, preset.ordnance)) {
        if (!codex.ordnance || typeof codex.ordnance !== 'object') codex.ordnance = { owned: ['frag'], equipped: 'frag' };
        codex.ordnance.equipped = preset.ordnance;
        applied.push(`ordnance:${preset.ordnance}`);
      } else {
        skipped.push(`ordnance:${preset.ordnance}`);
      }
    }
    if (preset.actionSkill && ACTION_SKILL_IDS.includes(preset.actionSkill)) {
      codex.actionSkill = preset.actionSkill;
      applied.push(`skill:${preset.actionSkill}`);
    }
    if (preset.wingman && WINGMAN_MODE_IDS.includes(preset.wingman)) {
      codex.wingmanMode = preset.wingman;
      applied.push(`wingman:${preset.wingman}`);
    }
    if (preset.cyberware && typeof preset.cyberware === 'object') {
      if (!codex.cyberware || typeof codex.cyberware !== 'object') codex.cyberware = readCyberware();
      for (const slot of CYBERWARE_SLOT_IDS) {
        const want = preset.cyberware[slot];
        if (!want) {
          if (codex.loadouts?.[slotId]) codex.cyberware.equipped[slot] = null;
          continue;
        }
        if (cyberwareOwned(codex, want) && CYBERWARE_BY_ID[want]?.slot === slot) {
          codex.cyberware.equipped[slot] = want;
          applied.push(`cyber:${want}`);
        } else {
          skipped.push(`cyber:${want}`);
        }
      }
    }
    if (preset.relics && typeof preset.relics === 'object') {
      if (!codex.relics || typeof codex.relics !== 'object') codex.relics = readRelics();
      for (const slot of RELIC_SLOT_IDS) {
        const want = preset.relics[slot];
        if (!want) {
          if (codex.loadouts?.[slotId]) codex.relics.equipped[slot] = null;
          continue;
        }
        if (relicOwned(codex, want) && RELIC_BY_ID[want]?.slot === slot) {
          codex.relics.equipped[slot] = want;
          applied.push(`relic:${want}`);
        } else {
          skipped.push(`relic:${want}`);
        }
      }
    }
    if (preset.contraband !== undefined) {
      if (!codex.contraband || typeof codex.contraband !== 'object') codex.contraband = readContraband();
      if (!preset.contraband) {
        if (codex.loadouts?.[slotId]) codex.contraband.equippedProtocol = null;
      } else if (contrabandOwned(codex, preset.contraband)) {
        codex.contraband.equippedProtocol = preset.contraband;
        applied.push(`contraband:${preset.contraband}`);
      } else {
        skipped.push(`contraband:${preset.contraband}`);
      }
    }
    return true;
  });

  codex.onChange?.();
  pack.onChange?.('loadoutApply');
  return { ok: true, slot: spec, name: codex.loadouts?.[slotId]?.name || spec.defaultName, applied, skipped };
}

export function loadoutSummary(codex, slotId) {
  const spec = LOADOUT_BY_ID[slotId];
  if (!spec) return null;
  const saved = Boolean(codex?.loadouts?.[slotId]);
  const preset = codex?.loadouts?.[slotId] || spec.archetype;
  const frameObj = FRAMES.find((f) => f.id === preset.frame);
  const ordObj = ORDNANCE_BY_ID[preset.ordnance];
  const skillObj = ACTION_SKILLS[normalizeActionSkill(preset.actionSkill)];
  const wingObj = WINGMAN_MODES[normalizeWingmanMode(preset.wingman)];
  const cyberCount = CYBERWARE_SLOT_IDS.filter((s) => Boolean(preset.cyberware?.[s])).length;
  const relicCount = RELIC_SLOT_IDS.filter((s) => Boolean(preset.relics?.[s])).length;
  const contrabandName = preset.contraband ? (CONTRABAND_BY_ID[preset.contraband]?.name || null) : null;
  return {
    id: spec.id,
    index: spec.index,
    saved,
    name: preset.name || spec.defaultName,
    color: spec.color,
    frameName: frameObj?.name || 'Rook',
    ordnanceName: ordObj?.shortName || 'FRAG',
    skillName: skillObj?.shortName || 'SUPERNOVA',
    wingmanName: wingObj?.name || 'OVERWATCH',
    cyberCount,
    relicCount,
    contrabandName,
  };
}
