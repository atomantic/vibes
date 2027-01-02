// Field Pack panels. All displayed names, artwork and costs come from local
// catalogs. Only ids and quantities cross the Codex boundary.
import {
  FRAMES, FRAME_KEYS, MOD_CHIPS, MOD_BY_ID, frameRecovered, frameUnlocked, equippedFrame, equipFrame,
  frameStats, modOwned, equippedMod, craftModBlocked, craftMod, fitMod, foundryTrait,
} from './armory.js';
import { LOADOUT_SLOTS, saveLoadout, applyLoadout, loadoutSummary } from './loadouts.js';
import {
  ORDNANCE_SPECS, ORDNANCE_BY_ID, ordnanceOwned, equippedOrdnance,
  craftOrdnanceBlocked, craftOrdnance, equipOrdnance,
} from './ordnance.js';
import {
  EXOCRAFT_MODS, EXOCRAFT_MOD_BY_ID, MAX_EQUIPPED_EXOCRAFT_MODS,
  exocraftModOwned, equippedExocraftModIds, craftExocraftModBlocked, craftExocraftMod, toggleExocraftMod,
} from './exocraftMods.js';
import {
  ANOINTMENT_FORGE_COST, frameAnointment, forgeAnointmentBlocked, forgeAnointment,
  getSystemMarket, executeOrbitalTrade,
} from './contraband.js';
import {
  TECH_RECIPES, WINGMAN_MODES, WINGMAN_MODE_IDS, normalizeWingmanMode,
  ACTION_SKILLS, ACTION_SKILL_IDS, normalizeActionSkill,
} from './worldData.js';
import { bindTabs, keepFocus } from './focusTrap.js';
import { nearestInDirection } from './focusNav.js';
import { GEAR, ITEMS, STACK, UPGRADES, REFINERY } from './inventory.js';
import { frameArt, itemArt, ordnanceArt, plateScenery } from './packArt.js';

const TABS = { cargo: 'Cargo', armory: 'Armory', bench: 'Workbench', refine: 'Refinery', tech: 'Deploy' };
const UNDO_MS = 8000;
const DEFAULT_MAX_DEPLOY = 12;
const LOCKER_HINTS = {
  multitool: 'At the foot of the airlock ramp.',
  jetpack: '40 m north of the mining beam locker.',
  blaster: 'Northeast of Kestrel. Holds two frames.',
  grapple: 'Beyond the blaster locker, another 80 m east.',
};
const GLYPHS = {
  cargo: 'm4 7 8-4 8 4v10l-8 4-8-4Zm0 0 8 4 8-4m-8 4v10M8 5l8 4v4',
  armory: 'm3 8 3-3h11v2h5v4h-6l-2 2H9l-2 6H3l2-8H3Zm9 5v3H8',
  bench: 'M4 5l3 3 3-3-3-3a5 5 0 0 1 6 7l8 8-4 4-8-8a5 5 0 0 1-6-7Z',
  refine: 'M8 3h8M10 3v6L4 19l1 2h14l1-2-6-10V3M8 14h8m-6 3h1',
  tech: 'M8 12a6 6 0 1 1 8 0M5 14a9 9 0 1 1 14 0M12 8v9m-6 4h12l-6-8Z',
  beacon: 'M5 7a7 7 0 0 0 14 0ZM12 2v5m-6 14 6-7 6 7M12 14v7',
  pylon: 'M2 17a10 10 0 0 1 20 0M8 20h8m-4-6v6M9 9l3 5 3-5',
  miner: 'm3 21 4-11h10l4 11M8 10V5l4-3 4 3v5m-7 3 3 8 3-8M9 16h6',
  jumppad: 'M3 17h18v4H3Zm5-5 4-4 4 4M8 6l4-4 4 4',
  foundation: 'M3 14h18v4H3Zm3 4v3m12-3v3M3 14l4-5h10l4 5',
  wall: 'M4 4h16v16H4Zm3 4h10v6H7Z',
  ramp: 'M3 19h18V5ZM8 19l10-10',
  roof: 'M2 10l10-5 10 5-10 5Zm0 5l10 5 10-5',
  hab: 'M3 19h18M4 19a8 8 0 0 1 16 0M12 11V7',
  turret: 'M12 14v6m-5 0h10M8 10h8v4H8Zm8 2h5',
  reactor: 'M12 2l5 8-5 8-5-8Zm-5 18h10M12 18v2',
  pad: 'M3 16h18v3H3Zm3-4 6-6 6 6',
  door: 'M4 4h16v16H4Zm5 4v12m6-12v12M9 12h-2m10 0h-2',
  relay: 'M12 3v18m-5 0h10M8 8a4 4 0 0 1 8 0M6 12a6 6 0 0 1 12 0',
  silo: 'M6 5h12v14H6Zm0 5h12M6 15h12M8 3h8',
  teleporter: 'M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16Zm0 3a5 5 0 1 0 0 10 5 5 0 1 0 0-10ZM4 20h16',
  geobay: 'M2 18h20v3H2Zm4-5 6-5 6 5M5 13v5m14-5v5M9 18v-3h6v3',
  scanner: 'M12 13v8m-5 0h10M7 9a7 7 0 0 1 10 0M4 6a11 11 0 0 1 16 0M12 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  multitool: 'M2 8h8v6H2ZM4 14v5h3v-5M10 9h3v4h-3m5-2h7m-7-2 6-4m-6 8 6 4',
  grapple: 'M12 21V9m0 12c-5 0-8-5-8-10m8 10c5 0 8-5 8-10M9 6a3 3 0 1 1 6 0 3 3 0 1 1-6 0M1 14l3-3 3 3m10 0 3-3 3 3',
  jetpack: 'M3 16V6l3-3 3 3v10Zm12 0V6l3-3 3 3v10ZM9 8h6m-6 5h6M6 19v2m12-2v2',
  shield: 'm12 2 8 4v6q-1 6-8 10-7-4-8-10V6Zm-4 9 3 3 5-5',
  lock: 'M5 10h14v11H5ZM8 10V7a4 4 0 1 1 8 0v3m-4 4v3',
  check: 'M3 12l6 6L21 6',
  solar: 'M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2M8 12a4 4 0 1 1 8 0 4 4 0 1 1-8 0Z',
  arc: 'M13 2 5 14h6l-1 8 9-12h-7Z',
  cryo: 'M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3',
  void: 'M16 12a4 4 0 1 1-4-4 6 6 0 1 1-6 6 8 8 0 1 1 8 8',
  pin: 'M12 21S4 13 4 9a8 8 0 0 1 16 0c0 4-8 12-8 12ZM9 9a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
};

function glyph(name) {
  return `<svg aria-hidden="true" class="kit-glyph" viewBox="0 0 24 24"><path d="${GLYPHS[name === 'blaster' ? 'armory' : name]}"/></svg>`;
}

function locate(pack, id, action = 'Track') {
  const pinned = pack.codex.pinnedWaypoint === `gear:${id}`;
  return `<button type="button" data-locate="${id}" class="kit-action" aria-label="${pinned ? 'Tracking' : 'Track'} ${GEAR[id].name} locker">${glyph('pin')} ${pinned ? 'Tracked' : action}</button>`;
}

function costList(pack, cost) {
  return Object.entries(cost).map(([id, need]) => {
    const material = ITEMS[id], have = pack.count(id);
    return `<span class="kit-cost" style="--swatch:${material.color}" title="${material.from}">${itemArt(id)}
      <span>${material.name} <b class="${have < need ? 'kit-short' : ''}">${have}/${need}</b></span></span>`;
  }).join('');
}

function recipe(pack, kind, id, deployCtx = null, deploying = null) {
  const upgrade = kind === 'build', batch = kind === 'refine';
  const data = upgrade ? UPGRADES[id] : batch ? REFINERY[id] : TECH_RECIPES[id];
  const envBlocked = !upgrade && !batch && Boolean(deployCtx?.reason);
  const blocked = envBlocked ? 'env'
    : upgrade ? pack.blocked(id)
      : batch ? pack.refineBlocked(id)
        : Object.entries(data.cost).some(([item, n]) => pack.count(item) < n) ? 'cost' : null;
  const isDeploying = kind === 'deploy' && deploying === id;
  const reason = { cost: 'Need parts', limit: 'At limit', full: 'Pack full', built: 'Installed' };
  const name = batch ? `${ITEMS[id].name} ×${data.n}` : data.name;
  const badge = upgrade ? data.needs ?? (id === 'frame' ? 'cargo' : 'shield') : id;
  const color = batch ? ITEMS[id].color : upgrade ? '#96f0ee' : `#${data.color.toString(16).padStart(6, '0')}`;
  const desc = batch ? (ITEMS[id].limit ? ITEMS[id].desc : `${pack.count(id)} in pack · ${ITEMS[id].from}`) : data.desc ?? data.note;
  const action = isDeploying ? 'Deploying…'
    : envBlocked ? (deployCtx.reasonLabel || 'Surface only')
      : blocked ? reason[blocked]
        : upgrade ? 'Build' : batch ? 'Refine' : 'Deploy';
  const busyAttr = isDeploying ? ' aria-busy="true"' : '';
  return `<article class="kit-recipe ${blocked === 'built' ? 'installed' : ''}" style="--swatch:${color}">
    <div class="kit-symbol">${batch ? itemArt(id) : glyph(badge)}</div>
    <div class="kit-info"><h4>${name}</h4><p>${desc}</p></div>
    ${blocked === 'gear' ? locate(pack, data.needs) :
    `<button type="button" class="kit-action" data-${kind}="${id}" aria-label="${action} · ${name}"${busyAttr} ${blocked || isDeploying ? 'disabled' : ''}>${action}</button>`}
    ${blocked === 'built' ? '' : `<div class="kit-costs">${costList(pack, data.cost)}</div>`}
  </article>`;
}

function noticeStrip(tab, state = {}) {
  const { undo, notice, confirmReplace, deploy } = state;
  if (tab === 'tech' && confirmReplace) {
    const dist = Number.isFinite(confirmReplace.dist) ? ` (${confirmReplace.dist} m away)` : '';
    const maxItems = deploy?.maxItems ?? DEFAULT_MAX_DEPLOY;
    const lead = confirmReplace.stale
      ? `Deployed roster changed (${maxItems} / ${maxItems}). Replace current oldest`
      : `${maxItems} / ${maxItems} deployed. Replace oldest`;
    return `<div class="kit-notice warn" role="alert">
      <p>${lead} <b>${confirmReplace.oldName}</b>${dist} with <b>${confirmReplace.newName}</b>?</p>
      <div class="kit-notice-actions">
        <button type="button" class="kit-action kit-drop" data-deploy-replace="${confirmReplace.kind}">Replace oldest</button>
        <button type="button" class="kit-action kit-ghost" data-deploy-cancel="1">Cancel</button>
      </div>
    </div>`;
  }
  if (notice?.text) {
    const tone = notice.tone || 'warn';
    const role = tone === 'info' ? 'status' : 'alert';
    return `<div class="kit-notice ${tone}" role="${role}"><p>${notice.text}</p></div>`;
  }
  if (undo && ITEMS[undo.item]) {
    return `<div class="kit-notice info" role="status">
      <p>Dropped <b>${undo.n} ${ITEMS[undo.item].name}</b> from Cargo</p>
      <div class="kit-notice-actions">
        <button type="button" class="kit-action kit-undo" data-undo-drop="1">Undo</button>
      </div>
    </div>`;
  }
  if (tab === 'tech' && deploy?.reason && deploy.reasonDetail) {
    return `<div class="kit-notice warn" role="status"><p>${deploy.reasonDetail}</p></div>`;
  }
  return '';
}

function cargo(pack, focus, confirmDrop = null) {
  const slots = pack.slots, stack = slots[focus], frame = equippedFrame(pack.codex);
  const total = Math.max(slots.length, pack.capacity);
  const cells = Array.from({ length: total }, (_, i) => {
    const s = slots[i];
    if (!s) return '<li class="empty" aria-hidden="true">+</li>';
    const item = ITEMS[s.id], max = item.limit || STACK;
    return `<li style="--swatch:${item.color}"><button type="button" data-slot="${i}" aria-pressed="${i === focus}" title="${item.from}">
      ${itemArt(s.id)}<span>${item.name}</span><b>${s.n}<small> / ${max}</small></b>
      <i style="width:${s.n / max * 100}%"></i></button></li>`;
  }).join('');
  const armed = pack.has('blaster');
  const equipped = frameStats(pack.codex, frame.id);
  const gear = Object.entries(GEAR).filter(([id]) => id !== 'blaster').map(([id, g]) => {
    const owned = pack.has(id);
    return `<article class="kit-loadout" style="--swatch:${owned ? '#75f1db' : '#b8b2c6'}">
      <div class="kit-symbol">${glyph(id)}</div>
      <div><h4>${g.name}</h4><p>${owned ? g.desc : LOCKER_HINTS[id]}</p></div>
      ${owned ? `<small>${glyph('check')} Fitted</small>` : locate(pack, id)}
    </article>`;
  }).join('');
  const over = slots.length > pack.capacity;
  const confirming = Boolean(
    stack && confirmDrop && confirmDrop.slot === focus && confirmDrop.id === stack.id && confirmDrop.n === stack.n,
  );
  return `<div class="kit-columns">
    <section><h3>Cargo <small>${slots.length} / ${pack.capacity} slots${pack.shipCargoBonus ? ` · +${pack.shipCargoBonus} from ship` : ''}</small></h3>
      ${over ? '<p class="kit-short">Over capacity. Fit a larger ship or free a slot.</p>' : ''}
      <ul class="pack-grid">${cells}</ul>
      ${stack ? `<div class="kit-inspect" style="--swatch:${ITEMS[stack.id].color}">
        <div class="kit-inspect-head"><h4>${ITEMS[stack.id].name} · ${pack.count(stack.id)} total</h4><small>${ITEMS[stack.id].from}</small></div>
        <p>${ITEMS[stack.id].desc}</p>
        <div class="kit-inspect-actions">
          ${stack.n > 10 ? `<button type="button" class="kit-action kit-outline" data-drop-part="${stack.id}" data-n="10">Drop 10</button>` : ''}
          ${confirming
            ? `<button type="button" class="kit-action kit-drop" data-drop-confirm="${stack.id}" data-n="${stack.n}">Confirm drop ${stack.n}</button>
               <button type="button" class="kit-action kit-ghost" data-drop-cancel="1">Cancel</button>`
            : `<button type="button" class="kit-action kit-drop" data-drop="${stack.id}" data-n="${stack.n}">Drop ${stack.n}</button>`}
        </div></div>` :
      `<p class="kit-hint">${slots.length ? 'Select a stack to inspect or drop it.' : 'Open salvage pods or mine crystal clusters to fill your pack.'}</p>`}
      ${!pack.built('frame') ? recipe(pack, 'build', 'frame') : ''}
    </section>
    <section><h3>Loadout <small>${pack.codex.gear.size} / ${Object.keys(GEAR).length} fitted</small></h3>
      <article class="kit-loadout kit-primary" style="--swatch:${armed ? frame.color : '#b8b2c6'}">
        ${frameArt(frame.id)}
        <div><small>${armed ? frame.type : 'Weapon locker'}</small><h4>${armed ? frame.name : GEAR.blaster.name}</h4>
          <p>${armed ? `${equipped.damage * frame.pellets} dmg · ${equipped.rpm} RPM` : LOCKER_HINTS.blaster}</p></div>
        ${armed ? '<button type="button" class="kit-action" data-open="armory">Change</button>' : locate(pack, 'blaster')}
      </article>
      ${gear}
      <button type="button" class="kit-link" data-open="refine">${itemArt('cell')} <span><b>Refinery</b>Make Life Cells and Hull Patches</span><strong>→</strong></button>
    </section></div>`;
}

// Compare a cold, grounded volley before situational effects (criticals,
// splash, status and Overclock). Apply the per-pellet rounding used by Gear
// before summing, and use the native gap instead of the rounded rate.
function output(codex, frame) {
  const { damage, rpm, speed, shots, gap } = frameStats(codex, frame.id);
  const volley = damage * frame.pellets;
  return { damage, volley, dps: Math.round(volley / gap), rpm, speed, shots };
}

function statBars(pack, frame, compare) {
  const specs = FRAMES.map((f) => output(pack.codex, f));
  const now = specs[FRAMES.indexOf(frame)];
  const base = compare && specs[FRAMES.indexOf(compare)];
  const stat = (key, label, hint) => {
    const n = now[key], diff = base && n - base[key];
    const max = Math.max(...specs.map((spec) => spec[key]));
    const marker = base ? `<i style="left:${base[key] / max * 100}%"></i>` : '';
    const delta = base ? `<em class="${diff < 0 ? 'loss' : diff > 0 ? 'gain' : ''}">${diff > 0 ? '+' : ''}${diff || '—'}</em>` : '';
    return `<div class="kit-stat" title="${hint}">
      <small aria-label="${hint}">${label}</small>
      <div><b>${n}</b>${delta}</div>
      <span aria-hidden="true"><i style="width:${n / max * 100}%"></i>${marker}</span>
    </div>`;
  };
  return `<div class="kit-compare">
      <strong>${compare ? `vs ${compare.name}` : 'Primary fire'}</strong>
      <span>${frame.pellets > 1 ? `${now.damage} × ${frame.pellets} · ` : ''}All hits · From cold</span>
    </div>
    <div class="kit-stats">
      ${stat('volley', 'Damage', 'Direct damage per volley')}
      ${stat('dps', '<span>Burst </span>DPS', 'Direct damage per second at full rate, before overheating')}
      ${stat('rpm', 'RPM', 'Volleys per minute')}
      ${stat('speed', 'Bolt m/s', 'Projectile speed in metres per second')}
      ${stat('shots', 'Shots<span> to jam</span>', 'Volleys until overheat from cold')}
    </div>`;
}

function modBay(pack, frame, owned) {
  if (!owned) return '';
  const { codex } = pack;
  const activeMod = equippedMod(codex, frame.id);
  const cards = MOD_CHIPS.map((chip) => {
    const has = modOwned(codex, chip.id);
    const fitted = activeMod?.id === chip.id;
    const blocked = !has ? craftModBlocked(pack, chip.id) : null;
    const costs = !has
      ? `<div class="kit-mod-costs">${Object.entries(chip.cost).map(([item, need]) => {
        const have = pack.count(item);
        return `<span class="${have < need ? 'kit-short' : ''}">${ITEMS[item].name} ${have}/${need}</span>`;
      }).join(' · ')}</div>`
      : '';
    const btn = has
      ? fitted
        ? `<button type="button" class="kit-action kit-outline" data-unfit-mod="${frame.id}" aria-pressed="true" aria-label="Remove ${chip.name} from ${frame.name}">Remove</button>`
        : `<button type="button" class="kit-action" data-fit-mod="${chip.id}" data-mod-frame="${frame.id}" aria-pressed="false" aria-label="Fit ${chip.name} onto ${frame.name}">Fit</button>`
      : `<button type="button" class="kit-action" data-craft-mod="${chip.id}" aria-label="${blocked ? 'Need parts for' : 'Craft'} ${chip.name}" ${blocked ? 'disabled' : ''}>${blocked ? 'Need parts' : 'Craft'}</button>`;
    return `<article class="kit-mod-card ${fitted ? 'fitted' : has ? 'owned' : ''}" style="--swatch:${chip.color}" title="${chip.perk}">
      <div class="kit-mod-copy">
        <h5>${chip.name}</h5>
        <p>${chip.short}</p>
        ${costs}
      </div>
      ${btn}
    </article>`;
  }).join('');
  return `<section class="kit-mods" aria-label="Weapon Mod Chips">
    <div class="kit-mods-head">
      <h4>Mod chip</h4>
      <small style="--swatch:${activeMod ? activeMod.color : '#c0bace'}">${activeMod ? `Fitted · ${activeMod.name}` : 'Empty slot · Craft or fit a chip'}</small>
    </div>
    <div class="kit-mods-grid">${cards}</div>
  </section>`;
}

function inspection(pack, frame) {
  const { codex } = pack, fitted = equippedFrame(codex), hasGun = pack.has('blaster');
  const owned = frameUnlocked(codex, frame.id), active = hasGun && fitted.id === frame.id;
  const activeMod = owned ? equippedMod(codex, frame.id) : null;
  let hint = frame.source;
  if (!hasGun && frameRecovered(codex, frame.id)) hint = 'Frame recovered. Find the blaster grip.';
  if (active) {
    hint = `Field swap · <span class="keys-only">Hold [ or ] and press 1–=</span><span class="pad-only">Aim + ← / →</span><span class="kit-touch">Tap FRAME, then a weapon</span>`;
  } else if (owned) {
    hint = `Swap ${fitted.name} → ${frame.name}`;
  }
  const fTrait = foundryTrait(frame);
  const an = owned ? frameAnointment(codex, frame.id) : null;
  const forgeBlocked = owned ? forgeAnointmentBlocked(pack, frame.id) : 'Unlock frame first.';
  const forgeCostText = Object.entries(ANOINTMENT_FORGE_COST).map(([item, n]) => `${n} ${ITEMS[item]?.name || item}`).join(' · ');
  const anointBlock = owned ? `<section class="kit-anoint" aria-label="Weapon Anointment Calibration">
    <div class="kit-mods-head">
      <h4>Anointment Forge</h4>
      <small style="--swatch:${an ? an.raritySpec.color : '#b9b2cf'}">${an ? `${an.raritySpec.label} · ${an.spec.name}` : 'Uncalibrated · Roll a procedural perk'}</small>
    </div>
    <div class="kit-anoint-row">
      <p>${an ? an.label : `Spend ${forgeCostText} to calibrate a Tuned, Overclocked, or Apex combat perk onto ${frame.name}.`}</p>
      <button type="button" class="kit-action" data-forge-anointment="${frame.id}" ${forgeBlocked ? 'disabled' : ''}>${an ? 'Recalibrate' : 'Calibrate'}</button>
    </div>
  </section>` : '';
  return `<article class="kit-hero" style="--swatch:${frame.color}">
      <div class="kit-blueprint">
        ${plateScenery()}
        <div class="kit-identity">
          <small>${frame.tier} · ${frame.type}${frame.foundry ? ` · ${frame.foundry}` : ''}</small>
          <h3>${frame.name}</h3>
        </div>
        <span class="kit-element">${glyph(frame.element)}${frame.element}</span>
        ${activeMod ? `<span class="kit-mod-badge" style="--mod-swatch:${activeMod.color}">◆ ${activeMod.name}</span>` : ''}
        ${frameArt(frame.id)}
      </div>
      <p>${frame.perk}</p>
      ${fTrait ? `<div class="kit-foundry-trait" style="--swatch:${fTrait.color}" title="${fTrait.desc}"><b>${fTrait.foundry} · ${fTrait.name}</b><span>${fTrait.short}</span></div>` : ''}
      ${statBars(pack, frame, hasGun && !active && fitted)}
      <div class="kit-equip"><p>${hint}</p>
        ${!hasGun ? locate(pack, 'blaster', 'Track grip') : `<button type="button" class="kit-action" data-equip="${frame.id}" ${!owned || active ? 'disabled' : ''}>${active ? 'Equipped' : owned ? 'Equip' : 'Locked'}</button>`}
      </div>
      ${anointBlock}
      ${modBay(pack, frame, owned)}
    </article>`;
}

function ordnanceBay(pack) {
  const { codex } = pack;
  const active = equippedOrdnance(codex);
  const ownedCount = ORDNANCE_SPECS.filter((o) => ordnanceOwned(codex, o.id)).length;
  const cards = ORDNANCE_SPECS.map((o) => {
    const owned = ordnanceOwned(codex, o.id);
    const fitted = active.id === o.id;
    const blocked = owned ? null : craftOrdnanceBlocked(pack, o.id);
    const costs = !owned
      ? `<div class="kit-mod-costs">${Object.entries(o.cost).map(([item, need]) => {
        const have = pack.count(item);
        return `<span class="${have < need ? 'kit-short' : ''}">${ITEMS[item].name} ${have}/${need}</span>`;
      }).join(' · ')}</div>`
      : '';
    const btn = owned
      ? fitted
        ? `<button type="button" class="kit-action kit-outline" disabled>Equipped</button>`
        : `<button type="button" class="kit-action" data-equip-ordnance="${o.id}" aria-label="Equip ${o.name}">Equip</button>`
      : `<button type="button" class="kit-action" data-craft-ordnance="${o.id}" aria-label="${blocked ? 'Need parts for' : 'Craft'} ${o.name}" ${blocked ? 'disabled' : ''}>${blocked ? 'Need parts' : 'Craft'}</button>`;
    return `<article class="kit-ord-card ${fitted ? 'fitted' : owned ? 'owned' : ''}" style="--swatch:${o.color}" title="${o.perk}">
      <div class="kit-ord-art">${ordnanceArt(o.id)}</div>
      <div class="kit-mod-copy">
        <h5>${o.name} <small>${o.cooldown}s</small></h5>
        <p>${o.short}</p>
        ${costs}
      </div>
      ${btn}
    </article>`;
  }).join('');
  return `<section class="kit-ordnance" aria-label="Tactical Ordnance Arsenal">
    <div class="kit-mods-head">
      <h4>Tactical Ordnance (G · Shift+G cycle)</h4>
      <small style="--swatch:${active.color}">Fitted · ${active.name} · ${ownedCount} / ${ORDNANCE_SPECS.length} unlocked</small>
    </div>
    <div class="kit-ord-grid">${cards}</div>
  </section>`;
}

function loadoutBay(pack) {
  const { codex } = pack;
  const cards = LOADOUT_SLOTS.map((slot) => {
    const info = loadoutSummary(codex, slot.id);
    return `<article class="kit-loadout-card ${info.saved ? 'saved' : ''}" style="--swatch:${info.color}">
      <div class="kit-mod-copy">
        <h5>${info.index}. ${info.name} <small>${info.saved ? 'SAVED' : 'ARCHETYPE'}</small></h5>
        <p>${info.frameName} · ${info.ordnanceName} · ${info.skillName} · PIP ${info.wingmanName} · ${info.cyberCount} Chrome</p>
      </div>
      <div class="kit-loadout-actions">
        <button type="button" class="kit-action" data-apply-loadout="${slot.id}" aria-label="Apply loadout ${info.name}">Load</button>
        <button type="button" class="kit-action kit-outline" data-save-loadout="${slot.id}" aria-label="Save current build to ${info.name}">Save</button>
      </div>
    </article>`;
  }).join('');
  return `<section class="kit-loadouts" aria-label="Exo-Suit Loadout Presets">
    <div class="kit-mods-head">
      <h4>Exo-Suit Loadout Presets</h4>
      <small>One-click swap · Frame, Mod, Ordnance, Skill, PIP-1 &amp; Cyberware</small>
    </div>
    <div class="kit-loadout-grid">${cards}</div>
  </section>`;
}

function armory(pack, selected) {
  const { codex } = pack, fitted = equippedFrame(codex);
  const frame = FRAMES.find((f) => f.id === selected) ?? fitted;
  const found = FRAMES.filter((f) => frameUnlocked(codex, f.id));
  const choices = FRAMES.map((f, i) => {
    const owned = found.includes(f), equipped = owned && f === fitted;
    const mod = owned ? equippedMod(codex, f.id) : null;
    const badge = !owned ? `${glyph('lock')}<span class="sr-only">Locked</span>`
      : equipped ? `<em>${glyph('check')} Fitted</em>` : '';
    const modDot = mod ? `<i class="kit-mod-dot" style="--mod-swatch:${mod.color}" title="Mod: ${mod.name}" aria-hidden="true"></i>` : '';
    return `<button type="button" data-frame-id="${f.id}" aria-pressed="${f === frame}" tabindex="${f === frame ? 0 : -1}" style="--swatch:${f.color}">
      ${frameArt(f.id)}<b>${f.name}</b><small>${f.type}</small>${badge}${modDot}<kbd class="keys-only">${FRAME_KEYS[i] ?? (i + 1)}</kbd></button>`;
  }).join('');
  return `<div class="kit-armory">
    <section class="kit-rack">
      <h3>Frames <small>${found.length} / ${FRAMES.length} unlocked</small></h3>
      <div class="kit-choices" role="group" aria-label="Inspect blaster frames">${choices}</div>
    </section>
    <div class="kit-inspector" aria-live="polite">${inspection(pack, frame)}</div>
  </div>${ordnanceBay(pack)}${loadoutBay(pack)}`;
}

function recipes(pack, tab, deployCtx = null, deploying = null) {
  const [catalog, kind, heading, detail] = {
    bench: [UPGRADES, 'build', 'Suit upgrades', 'Spend resources to install permanent upgrades. Track a missing tool to mark its locker.'],
    refine: [REFINERY, 'refine', 'Field refinery', 'Trade spare ore for materials or make emergency supplies. Carry up to two Life Cells and two Hull Patches.'],
    tech: [TECH_RECIPES, 'deploy', 'Field tech', 'Deploy outside on Serath. Dismantle active tech below or confirm replacing the oldest device at cap.'],
  }[tab];
  const items = deployCtx?.items ?? [];
  const maxItems = deployCtx?.maxItems ?? DEFAULT_MAX_DEPLOY;
  const atCap = items.length >= maxItems;
  const counter = tab === 'tech' ? ` <small class="${atCap ? 'kit-short' : ''}">${items.length} / ${maxItems} deployed</small>` : '';
  const roster = tab === 'tech' ? `<section class="kit-deployed-section" aria-labelledby="kitDeployedHeading">
    <h3 id="kitDeployedHeading">Deployed tech <small class="${atCap ? 'kit-short' : ''}">${items.length} / ${maxItems}</small></h3>
    ${items.length ? `<div class="kit-roster">${items.map((item, idx) => {
      const spec = TECH_RECIPES[item.kind];
      if (!spec) return '';
      const color = `#${spec.color.toString(16).padStart(6, '0')}`;
      const dist = deployCtx?.playerPos && item.pos
        ? `${Math.round(Math.hypot(deployCtx.playerPos.x - item.pos.x, deployCtx.playerPos.z - item.pos.z))} m away`
        : 'On Serath';
      const tag = idx === 0 && atCap ? ' <span class="kit-oldest">Oldest</span>' : '';
      return `<article class="kit-deployed" style="--swatch:${color}">
        <div class="kit-symbol">${glyph(item.kind)}</div>
        <div class="kit-info"><h4>${spec.name}${tag}</h4><p>${dist}</p></div>
        <button type="button" class="kit-action kit-drop" data-dismantle="${item.id}" aria-label="Dismantle ${spec.name}">Dismantle</button>
      </article>`;
    }).join('')}</div>` : '<p class="kit-hint">No field tech deployed on Serath yet.</p>'}
  </section>` : '';
  const openBuild = tab === 'tech'
    ? `<p><button type="button" class="kit-action" data-open-build="1"${deployCtx?.reason ? ' disabled' : ''}>Open 3D Build Mode</button></p>`
    : '';
  const wingmanStrip = tab === 'tech' ? (() => {
    const activeMode = normalizeWingmanMode(pack?.codex?.wingmanMode);
    const activeSpec = WINGMAN_MODES[activeMode];
    const btns = WINGMAN_MODE_IDS.map((id) => {
      const m = WINGMAN_MODES[id];
      const on = id === activeMode;
      return `<button type="button" class="kit-action${on ? '' : ' kit-outline'}" data-wingman-mode="${id}" aria-pressed="${on}" title="${m.short}">${m.name}</button>`;
    }).join('');
    return `<section class="kit-wingman" aria-label="PIP-1 Field Wingman Protocol">
      <div class="kit-mods-head"><h4>PIP-1 Field Wingman</h4><small style="--swatch:${activeSpec.color}">${activeSpec.short}</small></div>
      <div class="kit-wingman-row" role="group" aria-label="Wingman protocol">${btns}</div>
    </section>`;
  })() : '';
  const actionSkillStrip = tab === 'tech' ? (() => {
    const activeId = normalizeActionSkill(pack?.codex?.actionSkill);
    const activeSpec = ACTION_SKILLS[activeId];
    const btns = ACTION_SKILL_IDS.map((id) => {
      const s = ACTION_SKILLS[id];
      const on = id === activeId;
      return `<button type="button" class="kit-action${on ? '' : ' kit-outline'}" data-action-skill="${id}" aria-pressed="${on}" title="${s.short}">${s.shortName}</button>`;
    }).join('');
    return `<section class="kit-wingman" aria-label="Exo-Suit Action Skill">
      <div class="kit-mods-head"><h4>Exo-Suit Action Skill (7 / T)</h4><small style="--swatch:${activeSpec.color}">${activeSpec.short}</small></div>
      <div class="kit-wingman-row" role="group" aria-label="Exo-Suit action skill">${btns}</div>
    </section>`;
  })() : '';
  const exocraftBay = tab === 'tech' ? (() => {
    const fitted = equippedExocraftModIds(pack?.codex);
    const cards = EXOCRAFT_MODS.map((m) => {
      const owned = exocraftModOwned(pack?.codex, m.id);
      const isFit = fitted.includes(m.id);
      const blocked = owned ? null : craftExocraftModBlocked(pack, m.id);
      const costs = !owned
        ? `<div class="kit-mod-costs">${Object.entries(m.cost).map(([item, need]) => {
          const have = pack.count(item);
          return `<span class="${have < need ? 'kit-short' : ''}">${ITEMS[item].name} ${have}/${need}</span>`;
        }).join(' · ')}</div>`
        : '';
      const btn = owned
        ? `<button type="button" class="kit-action${isFit ? ' kit-outline' : ''}" data-toggle-exocraft="${m.id}" aria-pressed="${isFit}" aria-label="${isFit ? 'Remove' : 'Install'} ${m.name}">${isFit ? 'Fitted · Remove' : 'Install'}</button>`
        : `<button type="button" class="kit-action" data-craft-exocraft="${m.id}" aria-label="${blocked ? 'Need parts for' : 'Craft'} ${m.name}" ${blocked ? 'disabled' : ''}>${blocked ? 'Need parts' : 'Craft & Fit'}</button>`;
      return `<article class="kit-mod-card ${isFit ? 'fitted' : owned ? 'owned' : ''}" style="--swatch:${m.color}" title="${m.perk}">
        <div class="kit-mod-copy">
          <h5>${m.name}</h5>
          <p>${m.short}</p>
          ${costs}
        </div>
        ${btn}
      </article>`;
    }).join('');
    return `<section class="kit-mods kit-exocraft" aria-label="Exocraft Tech Modules">
      <div class="kit-mods-head"><h4>Exocraft Tech Bay (Rover &amp; Zephyr-9)</h4><small>${fitted.length} / ${MAX_EQUIPPED_EXOCRAFT_MODS} fitted</small></div>
      <div class="kit-mod-grid">${cards}</div>
    </section>`;
  })() : '';
  const marketPanel = tab === 'refine' ? (() => {
    const sysId = deployCtx?.systemId || 'solis-iv';
    const market = getSystemMarket(sysId, pack.codex);
    const rows = market.offers.map((offer) => {
      const can = Object.entries(offer.give).every(([k, q]) => (pack.count?.(k) ?? 0) >= q);
      const giveTxt = Object.entries(offer.give).map(([k, q]) => `${q} ${ITEMS[k]?.name || k}`).join(', ');
      const getTxt = Object.entries(offer.receive).map(([k, q]) => `+${q} ${ITEMS[k]?.name || k}`).join(', ');
      return `<article class="kit-mod-card ${can ? 'owned' : ''}" style="--swatch:${offer.kind === 'sell' ? '#ffcf66' : '#7ef6ff'}">
        <div class="kit-mod-copy">
          <h5>${offer.label} <small>${offer.tag}</small></h5>
          <p>${giveTxt} → ${getTxt}</p>
        </div>
        <button type="button" class="kit-action" data-orbital-trade="${offer.id}" data-trade-system="${market.systemId}" ${can ? '' : 'disabled'}>Trade</button>
      </article>`;
    }).join('');
    return `<section class="kit-mods kit-market" aria-label="Orbital Trade Exchange">
      <div class="kit-mods-head"><h4>Orbital Trade Exchange · ${market.systemName}</h4><small>${market.economy} · ${market.demandLabel}</small></div>
      <div class="kit-mod-grid">${rows}</div>
    </section>`;
  })() : '';
  return `<h3>${heading}${counter}</h3><p class="kit-hint">${detail}</p>${openBuild}${wingmanStrip}${actionSkillStrip}${exocraftBay}<div class="kit-recipes">${Object.keys(catalog).map((id) => recipe(pack, kind, id, deployCtx, deploying)).join('')}</div>${marketPanel}${roster}`;
}

export function packPage(pack, tab, selected, state = {}) {
  const nav = Object.entries(TABS).map(([id, label]) =>
    `<button type="button" class="overlay-tab" id="packTab-${id}" role="tab" data-pack-tab="${id}" aria-selected="${id === tab}" aria-controls="packPage" tabindex="${id === tab ? 0 : -1}">${glyph(id)} ${label}</button>`).join('');
  const content = tab === 'cargo'
    ? cargo(pack, selected, state.confirmDrop)
    : tab === 'armory'
      ? armory(pack, selected)
      : recipes(pack, tab, state.deploy, state.deploying ?? null);
  const notice = noticeStrip(tab, state);
  return `<div class="kit-sticky"><div class="kit-tabs overlay-tabs" role="tablist" aria-label="Pack sections">${nav}</div>${notice}</div><div id="packPage" class="kit-page" role="tabpanel" aria-labelledby="packTab-${tab}">${content}</div>`;
}

export class PackView {
  constructor(body, pack, on) {
    this.body = body;
    this.pack = pack;
    this.on = on;
    this.tab = 'cargo';
    this.selected = null;
    this.deploying = null;
    this.confirmDrop = null;
    this.confirmReplace = null;
    this.undo = null;
    this.notice = null;
    this._undoTimer = null;
    this.summary = document.createElement('div');
    this.summary.className = 'kit-summary';
    this.summary.setAttribute('role', 'status');
    document.getElementById('packClose').before(this.summary);
    body.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (button && !button.disabled && !button.dataset?.packTab) this.activate(button);
    });
    // Inspect on D-pad or keyboard focus without tearing down the rack.
    body.addEventListener('focusin', ({ target }) => {
      if (target.dataset.frameId) this.preview(target);
    });
    body.addEventListener('keydown', (event) => {
      const { target, key } = event;
      if (!target.dataset.frameId || event.altKey || event.metaKey || event.ctrlKey) return;
      const dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[key];
      if (!dir) return;
      event.preventDefault();
      nearestInDirection(body.querySelectorAll('[data-frame-id]'), target, dir)?.focus();
    });
  }

  preview(button) {
    if (button.getAttribute('aria-pressed') === 'true') return;
    const frame = FRAMES.find((f) => f.id === button.dataset.frameId);
    if (!frame) return;
    this.selected = frame.id;
    const previous = this.body.querySelector('[data-frame-id][aria-pressed="true"]');
    if (previous) {
      previous.setAttribute('aria-pressed', 'false');
      previous.tabIndex = -1;
    }
    button.setAttribute('aria-pressed', 'true');
    button.tabIndex = 0;
    this.body.querySelector('.kit-inspector').innerHTML = inspection(this.pack, frame);
  }

  open() {
    this.selected = null;
    this.confirmDrop = null;
    this.confirmReplace = null;
    this.notice = null;
    if (this.tab === 'tech') this.on.loadDeploy?.();
    this.draw();
    this.body.scrollTop = 0;
  }

  showNotice(text, tone = 'warn') {
    this.notice = text ? { text, tone } : null;
    this.draw();
  }

  clearUndo() {
    clearTimeout(this._undoTimer);
    this._undoTimer = null;
    this.undo = null;
  }

  _isUndoValid(undo = this.undo) {
    if (!undo) return false;
    const codex = this.pack?.codex;
    if (!codex || !undo.tx) return true;
    return (codex._epoch ?? 0) === undo.tx.epoch && (codex._expedition ?? null) === undo.tx.expedition;
  }

  promptDeployReplace(kind, { stale = false } = {}) {
    const deploy = this.on.deployState?.();
    const items = deploy?.items ?? [];
    const maxItems = deploy?.maxItems ?? DEFAULT_MAX_DEPLOY;
    if (items.length < maxItems) {
      this.confirmReplace = null;
      this.draw();
      return false;
    }
    const oldest = items[0];
    const dist = deploy?.playerPos && oldest?.pos
      ? Math.round(Math.hypot(deploy.playerPos.x - oldest.pos.x, deploy.playerPos.z - oldest.pos.z))
      : null;
    this.confirmReplace = {
      kind,
      oldId: oldest?.id ?? null,
      oldName: TECH_RECIPES[oldest?.kind]?.name ?? 'oldest device',
      newName: TECH_RECIPES[kind]?.name ?? kind,
      dist,
      stale,
    };
    this.notice = null;
    this.draw();
    this.body.querySelector('[data-deploy-replace]')?.focus({ preventScroll: true });
    return true;
  }

  _dropAndOfferUndo(item, n, focusSelector) {
    this.confirmDrop = null;
    this.notice = null;
    const result = this.on.drop ? this.on.drop(item, n) : this.pack.dropWithUndo(item, n);
    const dropped = Number.isInteger(result?.dropped) && result.dropped > 0 ? result.dropped : 0;
    if (this.selected !== null && !this.pack.slots[this.selected]) this.selected = null;
    if (dropped > 0 && result.tx) {
      this.clearUndo();
      this.undo = { item, n: dropped, tx: result.tx };
      this._undoTimer = setTimeout(() => {
        this.clearUndo();
        if (!this.body.closest('.codex-modal')?.hidden) this.draw();
      }, UNDO_MS);
    } else if (this.undo && !this._isUndoValid()) {
      this.clearUndo();
    }
    this.draw();
    if (focusSelector) this.body.querySelector(focusSelector)?.focus({ preventScroll: true });
  }

  _runDeploy(button, kind, opts = undefined) {
    if (this.deploying) return;
    this.notice = null;
    let res;
    try {
      res = opts === undefined ? this.on.deploy(kind) : this.on.deploy(kind, opts);
    } catch (err) {
      console.warn('Field tech deploy failed:', err);
      this.notice = { tone: 'error', text: 'Could not deploy field tech. Try again.' };
      this.on.deployError?.(err);
      if (this.body.isConnected && !this.body.closest?.('.codex-modal')?.hidden) {
        this.draw();
      }
      return;
    }
    if (res && typeof res.then === 'function') {
      const origLabel = button.textContent;
      const origAriaLabel = button.getAttribute('aria-label');
      this.deploying = kind;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.textContent = 'Deploying…';
      return Promise.resolve(res).then(
        (result) => {
          if (result === 'cap' || result === 'stale' || result?.stale) {
            this.promptDeployReplace(kind, { stale: true });
          }
        },
        (err) => {
          console.warn('Field tech deploy failed:', err);
          this.notice = { tone: 'error', text: 'Could not deploy field tech. Try again.' };
          this.on.deployError?.(err);
        },
      ).finally(() => {
        this.deploying = null;
        if (button.isConnected) {
          button.removeAttribute('aria-busy');
          button.textContent = origLabel;
          if (origAriaLabel !== null) button.setAttribute('aria-label', origAriaLabel);
          button.disabled = false;
        }
        if (this.body.isConnected && !this.body.closest?.('.codex-modal')?.hidden) {
          this.draw();
        }
      });
    }
    if (res === 'cap' || res === 'stale' || res?.stale) {
      this.promptDeployReplace(kind, { stale: true });
    }
  }

  activate(button) {
    const { pack, on, body } = this, d = button.dataset;
    if (d.openBuild) {
      on.openBuildMode?.();
      return;
    }
    if (d.wingmanMode) {
      pack?.codex?.setWingmanMode?.(d.wingmanMode);
      on.wingmanMode?.(d.wingmanMode);
      this.draw();
      body.querySelector(`[data-wingman-mode="${d.wingmanMode}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (d.actionSkill) {
      pack?.codex?.setActionSkill?.(d.actionSkill);
      on.actionSkillSelect?.(d.actionSkill);
      this.draw();
      body.querySelector(`[data-action-skill="${d.actionSkill}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (d.packTab || d.open) {
      this.tab = d.packTab || d.open;
      this.open();
      const selectedTab = body.querySelector('[data-pack-tab][aria-selected="true"]');
      if (selectedTab && document.activeElement !== selectedTab) {
        selectedTab.focus({ preventScroll: true });
      }
    } else if (d.frameId) {
      this.preview(button);
      const detail = body.querySelector('.kit-hero');
      // A second confirm equips the inspected frame. If the plate is taller
      // than the viewport the actual action must still scroll into reach.
      const action = detail.querySelector('button');
      if (!action.disabled) action.focus({ preventScroll: true });
      if (action.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom) {
        action.scrollIntoView({ block: 'nearest' });
      }
    } else if (d.slot !== undefined) {
      this.selected = Number(d.slot);
      this.confirmDrop = null;
      this.draw();
      const detail = body.querySelector('.kit-inspect');
      if (detail && detail.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom) detail.scrollIntoView({ block: 'nearest' });
    } else if (d.locate) on.trackLocker(d.locate);
    else if (d.build) on.build(d.build);
    else if (d.deploy) {
      if (this.deploying) return;
      const deploy = on.deployState?.();
      const items = deploy?.items ?? [];
      const maxItems = deploy?.maxItems ?? DEFAULT_MAX_DEPLOY;
      if (items.length >= maxItems) {
        this.promptDeployReplace(d.deploy);
      } else {
        this.confirmReplace = null;
        return this._runDeploy(button, d.deploy);
      }
    } else if (d.deployReplace) {
      if (this.deploying) return;
      const kind = d.deployReplace;
      const expectedOldestId = this.confirmReplace?.oldId ?? null;
      this.confirmReplace = null;
      return this._runDeploy(button, kind, { replaceOldest: true, expectedOldestId });
    } else if (d.deployCancel) {
      const kind = this.confirmReplace?.kind;
      this.confirmReplace = null;
      this.draw();
      if (kind) body.querySelector(`[data-deploy="${kind}"]:not(:disabled)`)?.focus({ preventScroll: true });
    } else if (d.dismantle) {
      this.confirmReplace = null;
      on.dismantle?.(d.dismantle);
      this.draw();
      (body.querySelector('[data-dismantle]') ?? body.querySelector('[data-pack-tab][aria-selected="true"]'))?.focus({ preventScroll: true });
    } else if (d.drop) {
      this.confirmDrop = { slot: this.selected, id: d.drop, n: Number(d.n) };
      this.draw();
      body.querySelector('[data-drop-confirm]')?.focus({ preventScroll: true });
    } else if (d.dropCancel) {
      this.confirmDrop = null;
      this.draw();
      body.querySelector('[data-drop]')?.focus({ preventScroll: true });
    } else if (d.dropConfirm) {
      this._dropAndOfferUndo(d.dropConfirm, Number(d.n), '[data-undo-drop]');
    } else if (d.dropPart) {
      this._dropAndOfferUndo(d.dropPart, Number(d.n), `[data-drop-part="${d.dropPart}"], [data-undo-drop]`);
    } else if (d.undoDrop) {
      const undo = this.undo;
      if (!undo) return;
      this.clearUndo();
      if (!this._isUndoValid(undo)) {
        this.notice = { tone: 'warn', text: 'Undo expired — expedition save changed.' };
        this.draw();
        return;
      }
      const res = on.undoDrop
        ? on.undoDrop(undo.item, undo.n, undo.tx)
        : typeof pack.restoreDrop === 'function'
          ? pack.restoreDrop(undo.item, undo.n, undo.tx)
          : { restored: pack.add(undo.item, undo.n), expired: false };
      const expired = Boolean(res && typeof res === 'object' && res.expired);
      const restored = typeof res === 'number' ? res : (res?.restored ?? 0);
      const name = ITEMS[undo.item]?.name ?? undo.item;
      if (expired) this.notice = { tone: 'warn', text: 'Undo expired — expedition save changed.' };
      else if (restored === undo.n) this.notice = { tone: 'info', text: `Restored ${restored} ${name} to Cargo.` };
      else if (restored > 0) this.notice = { tone: 'warn', text: `Restored ${restored} of ${undo.n} ${name} — pack is full.` };
      else this.notice = { tone: 'warn', text: `Pack is full — could not restore ${name}.` };
      this.draw();
    } else if (d.equip) {
      // A concurrent save can change the locker or fitted frame inside edit.
      // On success the inventory callback already repaints the screen.
      if (!equipFrame(pack, d.equip)) this.draw();
      body.querySelector('[data-frame-id][aria-pressed="true"]')?.focus();
    } else if (d.craftMod) {
      if (craftMod(pack, d.craftMod)) {
        const chip = MOD_BY_ID[d.craftMod];
        this.notice = { tone: 'info', text: `Fabricated ${chip?.name ?? d.craftMod}. Fit it onto any unlocked frame.` };
        on.fabricated?.();
      }
      this.draw();
      body.querySelector(`[data-fit-mod="${d.craftMod}"]`)?.focus({ preventScroll: true });
    } else if (d.fitMod) {
      const frameId = d.modFrame || this.selected || equippedFrame(pack.codex).id;
      this.selected = frameId;
      fitMod(pack, frameId, d.fitMod);
      this.draw();
      body.querySelector(`[data-unfit-mod="${frameId}"]`)?.focus({ preventScroll: true });
    } else if (d.unfitMod) {
      const frameId = d.unfitMod;
      this.selected = frameId;
      fitMod(pack, frameId, null);
      this.draw();
      body.querySelector('.kit-mods button:not(:disabled)')?.focus({ preventScroll: true });
    } else if (d.craftOrdnance) {
      if (craftOrdnance(pack, d.craftOrdnance)) {
        const spec = ORDNANCE_BY_ID[d.craftOrdnance];
        this.notice = { tone: 'info', text: `Fabricated & equipped ${spec?.name ?? d.craftOrdnance}.` };
        on.fabricated?.();
      }
      this.draw();
      body.querySelector('.kit-ordnance button:not(:disabled)')?.focus({ preventScroll: true });
    } else if (d.equipOrdnance) {
      equipOrdnance(pack, d.equipOrdnance);
      this.draw();
      body.querySelector('.kit-ordnance button:not(:disabled)')?.focus({ preventScroll: true });
    } else if (d.forgeAnointment) {
      const frameId = d.forgeAnointment;
      this.selected = frameId;
      const rolled = forgeAnointment(pack, frameId);
      if (rolled) {
        this.notice = { tone: 'info', text: `Calibrated ${rolled.raritySpec.label} ${rolled.spec.name}: ${rolled.label}` };
        on.fabricated?.();
      }
      this.draw();
      body.querySelector(`[data-forge-anointment="${frameId}"]`)?.focus({ preventScroll: true });
    } else if (d.orbitalTrade) {
      const res = executeOrbitalTrade(pack, d.tradeSystem || 'solis-iv', d.orbitalTrade);
      if (res.ok) {
        const gain = Object.entries(res.received).map(([k, q]) => `+${q} ${ITEMS[k]?.name || k}`).join(', ');
        this.notice = { tone: 'info', text: `${res.market.systemName} Trade complete: ${gain}` };
        on.fabricated?.();
      }
      this.draw();
      body.querySelector(`[data-orbital-trade="${d.orbitalTrade}"]`)?.focus({ preventScroll: true });
    } else if (d.craftExocraft) {
      if (craftExocraftMod(pack, d.craftExocraft)) {
        const mod = EXOCRAFT_MOD_BY_ID[d.craftExocraft];
        this.notice = { tone: 'info', text: `Fabricated ${mod?.name ?? d.craftExocraft} for Rover & Zephyr-9.` };
        on.fabricated?.();
      }
      this.draw();
      body.querySelector('.kit-exocraft button:not(:disabled)')?.focus({ preventScroll: true });
    } else if (d.toggleExocraft) {
      toggleExocraftMod(pack, d.toggleExocraft);
      this.draw();
      body.querySelector(`[data-toggle-exocraft="${d.toggleExocraft}"]`)?.focus({ preventScroll: true });
    } else if (d.saveLoadout) {
      if (saveLoadout(pack, d.saveLoadout)) {
        const info = loadoutSummary(pack.codex, d.saveLoadout);
        this.notice = { tone: 'info', text: `Saved current Exo-Suit build to Loadout ${info?.index}: ${info?.name}.` };
        on.loadoutChanged?.('save', info);
      }
      this.draw();
      body.querySelector(`[data-save-loadout="${d.saveLoadout}"]`)?.focus({ preventScroll: true });
    } else if (d.applyLoadout) {
      const res = applyLoadout(pack, d.applyLoadout);
      if (res.ok) {
        const note = res.skipped.length
          ? `Loaded ${res.name} (${res.applied.length} equipped · ${res.skipped.length} locked).`
          : `Loaded ${res.name} (${res.applied.length} systems synced).`;
        this.notice = { tone: 'info', text: note };
        on.loadoutChanged?.('apply', res);
      }
      this.draw();
      body.querySelector(`[data-apply-loadout="${d.applyLoadout}"]`)?.focus({ preventScroll: true });
    } else if (d.refine && pack.refine(d.refine)) on.fabricated();
  }

  draw() {
    const { pack, body, tab, on } = this;
    const y = body.scrollTop;
    const count = pack.slots.length;
    const cells = pack.count('cell'), patches = pack.count('patch');
    this.summary.innerHTML = `<span>${itemArt('cell')}${cells} <small>${cells === 1 ? 'Cell' : 'Cells'}</small></span>
      <span>${itemArt('patch')}${patches} <small>${patches === 1 ? 'Patch' : 'Patches'}</small></span>
      <span class="${count >= pack.capacity ? 'kit-short' : ''}">${glyph('cargo')}${count}/${pack.capacity}</span>`;
    if (this.undo && !this._isUndoValid()) this.clearUndo();
    const deploy = tab === 'tech' ? on.deployState?.() ?? null : null;
    if (this.confirmReplace) {
      const items = deploy?.items ?? [];
      const maxItems = deploy?.maxItems ?? DEFAULT_MAX_DEPLOY;
      if (!deploy || items.length < maxItems) {
        this.confirmReplace = null;
      } else if (this.confirmReplace.oldId != null && items[0]?.id !== this.confirmReplace.oldId) {
        const oldest = items[0];
        const dist = deploy?.playerPos && oldest?.pos
          ? Math.round(Math.hypot(deploy.playerPos.x - oldest.pos.x, deploy.playerPos.z - oldest.pos.z))
          : null;
        this.confirmReplace = {
          ...this.confirmReplace,
          oldId: oldest?.id ?? null,
          oldName: TECH_RECIPES[oldest?.kind]?.name ?? 'oldest device',
          dist,
          stale: true,
        };
      }
    }
    keepFocus(body, () => {
      body.innerHTML = packPage(pack, tab, this.selected, {
        confirmDrop: this.confirmDrop,
        confirmReplace: this.confirmReplace,
        undo: this.undo,
        notice: this.notice,
        deploy,
        deploying: this.deploying,
      });
      const tablist = body.querySelector('.kit-tabs');
      bindTabs(tablist, '[role="tab"]', (btn) => {
        this.activate(btn);
        return body.querySelector(`[data-pack-tab="${this.tab}"]`);
      });
    });
    body.scrollTop = y;
  }
}
