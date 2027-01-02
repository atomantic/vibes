// The pilot sheet is an inspector over real suit hardware. Comparing a point
// changes a temporary set, never the player's inventory, HP or saved loadout.
import {
  SKILL_BRANCHES, SKILLS, SKILL_BY_ID, skillState, skillDependent, skillUnlockBlockReason,
  suitVitals, suitSystems, computeSkillMods,
} from './skills.js';
import { baseDamage, equippedFrame } from './armory.js';
import {
  CYBERWARE_SLOTS, CYBERWARE_IMPLANTS, computeCyberwareMods,
  cyberwareOwned, craftCyberwareBlocked, equippedCyberwareIds,
} from './cyberware.js';
import {
  RELIC_SLOTS, RELIC_SETS, ASPECT_RELICS, computeRelicMods,
  relicOwned, craftRelicBlocked, equippedRelicIds,
} from './relics.js';
import {
  CONTRABAND_PROTOCOLS, contrabandOwned, equippedContraband,
  craftContrabandBlocked, computeContrabandMods,
} from './contraband.js';
import {
  MASTERY_STATS, MASTERY_CAPSTONES, computeMasteryProgress, masteryStatBonus,
} from './mastery.js';
import {
  FRIGATE_ROSTER, readFleet, frigateClassForMissions, recruitFrigateBlocked,
  recommendedSystemForFrigate,
} from './fleetCommand.js';
import { COMPANION_VARIANTS, readCompanion, SYSTEM_BY_ID } from './worldData.js';
import { ITEMS } from './inventory.js';

const glyphs = {
  van_plating: 'M20 3 35 9v10q-2 11-15 18Q7 30 5 19V9Z M20 9l9 4v6q-2 7-9 11-7-4-9-11v-6Z M20 10v19',
  van_bolts: 'M6 27 23 10l11-4-4 11-17 17Z M20 13l7 7M10 23l7 7M4 18l9-9M22 35l10-10',
  van_relay: 'M17 5A15 15 0 1 0 35 21M6 13l10 1 1-10M25 5l-9 16h7l-3 10 11-16h-8Z',
  van_siphon: 'M20 4Q9 17 9 23a11 11 0 1 0 22 0Q31 17 20 4ZM15 23h10M20 18v10M5 16v-6h6M35 16v-6h-6',
  van_guard: 'M21 4 11 32l19-4ZM18 12 5 21l7 2M25 17l11-8m-7-1 7 1-2 7M7 36l23-4',
  van_lance: 'M21 5l3 10 11 4-11 4-4 12-3-11-12-4 11-4Z M8 6l5 6M34 30l-6-5M28 12l7-9M5 34l7-7',
  sur_servos: 'M5 9l14 11L5 31h9l14-11L14 9ZM22 9l14 11-14 11',
  sur_thrusters: 'M20 4q-9 6-9 19h18Q29 10 20 4ZM11 16l-6 6v6l7-3M29 16l6 6v6l-7-3M15 28v4M25 28v4M20 28v9M18 15a2 2 0 1 1 4 0 2 2 0 0 1-4 0Z',
  sur_launch: 'M4 33h22L36 23H14ZM5 26l8-9h16M17 14l9-9m-7 1 7-1v7',
  sur_phase: 'M4 15h10M2 21h14M5 27h8M15 10a13 13 0 1 1 0 20M24 12l-5 10h6l-2 6 7-10h-7Z',
  sur_ramjet: 'M5 21 20 5l15 16-15-6ZM9 29l11-8 11 8-11-3ZM15 35l5-4 5 4',
  sur_grapple: 'M25 13l9-8-2 12-4-3-10 15a8 8 0 1 1-12-9l4-3-1 6M20 20l-6-7M13 14l6-8 4 3M22 26l4 3 6-8-4-2',
  res_visor: 'M3 20Q20 0 37 20 20 40 3 20ZM14 20a6 6 0 1 0 12 0 6 6 0 0 0-12 0ZM4 11V6h6M30 34h6v-5',
  res_mining: 'M9 15 18 4l11 6 3 14-11 12-13-8ZM9 15l14 4 6-9M23 19l-2 17M18 4l5 15M5 33l4-3M28 33l5 2',
  res_vent: 'M6 18h27L29 32H10ZM9 24h22M13 28h14M12 13q-5-4 0-8M20 13q-5-5 0-10M28 13q-5-4 0-8',
  res_yield: 'M14 16 20 4l6 12-6 18ZM15 24 6 14l-1 11 11 9M25 24l9-10 1 11-11 9',
  res_pulse: 'M3 20h9l5-12 5 24 5-12h10M6 14a15 15 0 0 1 28 0M6 26a15 15 0 0 0 28 0',
  res_choir: 'M20 3 29 20 20 37 11 20ZM20 12v16M9 10q-11 10 0 20M31 10q11 10 0 20M8 17v6M32 17v6',
};

function glyph(id) {
  return `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="${glyphs[id]}"/></svg>`;
}

const number = (value) => Number(value.toFixed(2));
const percent = (value) => Math.round(value * 100) + '%';
export function pilotStats(pack, skills = pack.codex.skills) {
  const sk = computeSkillMods({ skills });
  const cw = computeCyberwareMods(pack.codex);
  const rm = computeRelicMods(pack.codex);
  const cb = computeContrabandMods(pack.codex, equippedFrame(pack.codex).id);
  const eqCb = equippedContraband(pack.codex);
  const { max, regen, delay } = suitVitals(pack.built('weave'), sk);
  const { dashMax, dashRecharge, jetBurn, hookRange, beamRate } = suitSystems(pack, sk);
  const frame = equippedFrame(pack.codex);
  const hit = Math.round(baseDamage(pack.codex, sk) * frame.power * rm.weaponDmgMul);
  return {
    'Shield capacity': Math.max(40, Math.round((max + rm.shieldBonus) * cb.shieldMaxMul)),
    'Recharge': number(regen * cw.shieldRegenMul * rm.shieldRegenMul * cb.shieldRegenMul) + '/s',
    'Recovery delay': number(delay) + ' s',
    [pack.has('blaster') ? frame.name + ' damage' : 'Rook · preview']: frame.pellets > 1 ? hit + ' × ' + frame.pellets : hit,
    'Dash refill': number(dashRecharge / rm.dashRecoveryMul) + ' s',
    'Jetpack burn': number(jetBurn * rm.jetEfficiencyMul * cb.jetpackMul) + ' s',
    'Scan speed': percent(sk.visorSpeedMul * (cw.visorSpeedMul || 1)),
    'Mining rate': number(beamRate) + '/s',
    'Resource yield': percent(sk.yieldMul * rm.yieldMul * cb.harvestMul),
    'Run speed': percent(sk.speedMul * cw.speedMul * rm.speedMul),
    'Takedown shield': sk.siphonShield,
    'Vault parry': sk.mirrorGuard ? 'On' : 'Off',
    'Lance & slam': percent(sk.lanceDmgMul * cw.slamMul),
    'Cyber-Arm': cw.meleeArm === 'mantis' ? 'Mantis Blades' : cw.meleeArm === 'monowire' ? 'Monowire Whip' : 'Gauntlet',
    'Contraband': eqCb ? eqCb.name : 'None',
    'Dash charges': dashMax,
    'Slide launch': percent(sk.launchMul * cw.slideMul),
    'Air dash fuel': percent(sk.dashFuel),
    'Hook reach': hookRange + ' m',
    'Fling strength': percent(sk.grappleFlingMul),
    'Scan range': percent(sk.visorRangeMul),
    'Beam heat': percent(sk.miningHeatMul),
    'Vent threshold': percent(sk.ventHeat),
    'Cooling rate': percent(sk.coolingMul),
    'Scan surge': sk.scanSurge ? '3.5 s' : 'Off',
    'Storm bonus': sk.stormMul + '×',
    'Pylon range': percent(sk.pylonRangeMul),
  };
}

// The first and fourth tiers span both lanes. All paths connect icon centres
// in normalized coordinates so they remain aligned as the viewport changes.
function circuit(branch, codex) {
  const skills = SKILLS.filter((s) => s.branch === branch.id);
  const owned = skills.filter((s) => codex.skills.has(s.id)).length;
  const order = skills.slice().sort((a, b) => a.tier - b.tier);
  const paths = ['M50 12.5V25L25 37.5', 'M50 12.5V25L75 37.5', 'M25 37.5V62.5', 'M75 37.5V62.5', 'M25 62.5V75L50 87.5', 'M75 62.5V75L50 87.5'];
  const lines = paths.map((d, i) => {
    const source = order[[0, 0, 1, 2, 3, 4][i]];
    return `<path class="${codex.skills.has(source.id) ? 'lit' : ''}" d="${d}"/>`;
  }).join('');
  return `<section class="skill-branch" data-tree="${branch.id}" style="--path:${branch.color}" aria-label="${branch.name}">
    <header><b>${branch.name}</b><small>${owned} / ${skills.length}</small><span>${branch.focus}</span></header>
    <div class="skill-nodes">
      <svg class="pilot-wires" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">${lines}</svg>
      ${order.map(s => {
        const state = skillState(codex, s.id);
        const label = state === 'unlocked' ? 'Active' : state === 'available' ? 'Unlock for 1 skill point' : skillUnlockBlockReason(codex, s.id);
        const badge = state === 'unlocked' ? '✓' : state === 'available' ? '+' : state === 'need-sp' ? '1' : '';
        return `<button type="button" class="skill-node ${state}" data-skill-id="${s.id}" data-tier="${s.tier}"
          aria-label="${s.name}. ${s.desc} ${label}">
          <span class="pilot-hex">${glyph(s.id)}<i aria-hidden="true">${badge}</i></span>
          <span class="sn-name">${s.name}</span>
        </button>`;
      }).join('')}
    </div>
  </section>`;
}

function statLine(key, value, next) {
  return `<div><dt>${key}</dt><dd>${value}${next !== undefined ? ' <b>→ ' + next + '</b>' : ''}</dd></div>`;
}

function statSheet(pack, stats, prog) {
  const base = pilotStats(pack, new Set());
  const damage = Object.keys(stats).find(k => k.endsWith(' damage') || k.endsWith('preview'));
  const groups = [
    ['Shield capacity', 'Recharge', 'Recovery delay', damage, 'Takedown shield', 'Vault parry', 'Lance & slam', 'Cyber-Arm'],
    ['Run speed', 'Dash charges', 'Dash refill', 'Jetpack burn', 'Slide launch', 'Air dash fuel', 'Hook reach', 'Fling strength'],
    ['Scan speed', 'Scan range', 'Mining rate', 'Beam heat', 'Resource yield', 'Vent threshold', 'Cooling rate', 'Scan surge', 'Storm bonus', 'Pylon range'],
  ];
  const sections = SKILL_BRANCHES.map((br, i) => {
    const equipped = SKILLS.filter(s => s.branch === br.id && pack.codex.skills.has(s.id));
    const rows = groups[i].map(k => `<tr><th scope="row">${k}</th><td>${base[k]}</td><td class="${base[k] === stats[k] ? '' : 'boosted'}">${stats[k]}</td></tr>`).join('');
    return `<section style="--path:${br.color}">
      <h3>${br.name}</h3>
      <table><thead><tr><th>Attribute</th><th>Gear</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table>
      <h4>Active skills · ${equipped.length}</h4>
      <p>${equipped.map(s => s.name).join(' · ') || 'None equipped'}</p>
    </section>`;
  }).join('');
  return `<div class="pilot-breakdown">${sections}</div>
    <div class="pilot-notes">
      <b>Level ${prog.level} / ${prog.maxLevel} &nbsp; · &nbsp; ${prog.xp} total XP</b>
      <p>Gear includes crafted upgrades. Total adds your learned skills, before temporary boosts or weather.
      ${pack.has('blaster') ? 'Damage is per hit, multiplied by projectiles per shot.' : 'Find the blaster locker to equip the Rook.'}</p>
      <p>New finds earn XP. A scan pays 70, a locker with a new tool pays 125 and a crafted upgrade pays 65.</p>
    </div>`;
}

// Follow the actual fork instead of jumping from the root to the nearest
// vertically aligned icon (the capstone). Shared by arrow keys and the pad.
function stepPilot(ui, grid, current, dx, dy) {
  if (ui.hubTab !== 'skills' || grid.hidden) return false;
  const selected = grid.querySelector('.inspected');
  let next;
  if (current?.id === 'hubTabSkills' && dy > 0) next = selected;
  else if (current?.id === 'skillAction' && dy < 0) next = selected;
  else if (current?.dataset?.skillId) {
    const skill = SKILL_BY_ID[current.dataset.skillId];
    if (!skill) return false;
    if (dy) {
      const branch = current.closest('.skill-branch');
      const targetTier = skill.tier + dy;
      const options = [...branch.querySelectorAll(`[data-tier="${targetTier}"]`)];
      next = options.find(b => b.classList.contains('unlocked')) ?? options[0];
      if (options.length === 2 && (skill.tier === 2 || skill.tier === 3)) {
        next = options.find(b => dy > 0 ? SKILL_BY_ID[b.dataset.skillId].requires === skill.id : b.dataset.skillId === skill.requires);
      }
      if (targetTier === 0) next = ui.$('pilotStatsSwitch');
      if (targetTier === 5 && !ui.$('skillAction').disabled) next = ui.$('skillAction');
    } else {
      const row = [...grid.querySelectorAll(`[data-tier="${skill.tier}"]`)].filter(b => b.getClientRects().length);
      next = row[row.indexOf(current) + dx];
    }
  }
  if (!next) return false;
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}

function cyberwareBayHtml(pack) {
  const { codex } = pack;
  const equipped = codex.cyberware?.equipped || {};
  const installedCount = equippedCyberwareIds(codex).length;
  const cols = CYBERWARE_SLOTS.map((slot) => {
    const activeId = equipped[slot.id] || null;
    const implants = CYBERWARE_IMPLANTS.filter((c) => c.slot === slot.id);
    const cards = implants.map((c) => {
      const owned = cyberwareOwned(codex, c.id);
      const installed = activeId === c.id;
      const blocked = owned ? null : craftCyberwareBlocked(pack, c.id);
      const costs = Object.entries(c.cost).map(([item, need]) => {
        const have = pack.count(item);
        const short = have < need ? ' class="cw-short"' : '';
        return `<span${short}>${ITEMS[item]?.name || item} ${have}/${need}</span>`;
      }).join('');
      const btn = owned
        ? `<button type="button" class="cw-btn ${installed ? 'installed' : 'equip'}" data-cyber-equip="${c.id}">${installed ? 'INSTALLED · REMOVE' : 'INSTALL IMPLANT'}</button>`
        : `<button type="button" class="cw-btn craft" data-cyber-craft="${c.id}" ${blocked ? 'disabled' : ''}>${blocked ? 'NEED PARTS' : 'FABRICATE & INSTALL'}</button>`;
      return `<article class="cw-card ${installed ? 'installed' : owned ? 'owned' : ''}" style="--path:${c.color}">
        <div class="cw-head"><strong>${c.name}</strong><small>${installed ? 'ONLINE' : owned ? 'OWNED' : 'BLUEPRINT'}</small></div>
        <div class="cw-short-perk">${c.short}</div>
        <p>${c.perk}</p>
        ${owned ? '' : `<div class="cw-costs">${costs}</div>`}
        ${btn}
      </article>`;
    }).join('');
    return `<section class="cw-slot" style="--path:${slot.accent}">
      <header><h3>${slot.name}</h3><small>${activeId ? '1 / 1 ONLINE' : 'EMPTY SLOT'}</small><p>${slot.desc}</p></header>
      <div class="cw-cards">${cards}</div>
    </section>`;
  }).join('');
  return `<div class="cw-banner"><strong>EXO-SUIT CYBERWARE BAY</strong><span>${installedCount} / ${CYBERWARE_SLOTS.length} SLOTS CHROMED · SWAP FREELY ANYTIME</span></div>
    <div class="cw-grid">${cols}</div>`;
}

function relicsBayHtml(pack) {
  const { codex } = pack;
  const equipped = codex.relics?.equipped || {};
  const installedCount = equippedRelicIds(codex).length;
  const rm = computeRelicMods(codex);
  const setsBar = Object.values(RELIC_SETS).map((set) => {
    const n = rm.setCounts[set.id] || 0;
    const status = n >= 3 ? '3/3 FULL SET' : n >= 2 ? '2/3 ACTIVE' : `${n}/3`;
    return `<article class="rel-set-pill${n >= 2 ? ' active' : ''}" style="--path:${set.color}">
      <div class="rel-set-head"><strong>${set.name}</strong><small>${status}</small></div>
      <div class="rel-set-line${n >= 2 ? ' lit' : ''}"><b>2pc</b> ${set.twoPiece}</div>
      <div class="rel-set-line${n >= 3 ? ' lit' : ''}"><b>3pc</b> ${set.threePiece}</div>
    </article>`;
  }).join('');

  const cols = RELIC_SLOTS.map((slot) => {
    const activeId = equipped[slot.id] || null;
    const relics = ASPECT_RELICS.filter((r) => r.slot === slot.id);
    const cards = relics.map((r) => {
      const owned = relicOwned(codex, r.id);
      const installed = activeId === r.id;
      const blocked = owned ? null : craftRelicBlocked(pack, r.id);
      const costs = Object.entries(r.cost).map(([item, need]) => {
        const have = pack.count(item);
        const short = have < need ? ' class="cw-short"' : '';
        return `<span${short}>${ITEMS[item]?.name || item} ${have}/${need}</span>`;
      }).join('');
      const btn = owned
        ? `<button type="button" class="cw-btn ${installed ? 'installed' : 'equip'}" data-relic-equip="${r.id}">${installed ? 'EQUIPPED · REMOVE' : 'EQUIP RELIC'}</button>`
        : `<button type="button" class="cw-btn craft" data-relic-craft="${r.id}" ${blocked ? 'disabled' : ''}>${blocked ? 'NEED PARTS' : 'FORGE & EQUIP'}</button>`;
      return `<article class="cw-card ${installed ? 'installed' : owned ? 'owned' : ''}" style="--path:${r.color}">
        <div class="cw-head"><strong>${r.name}</strong><small>${RELIC_SETS[r.set].name.split(' ')[0].toUpperCase()}</small></div>
        <div class="cw-short-perk">${r.short}</div>
        <p>${r.perk}</p>
        ${owned ? '' : `<div class="cw-costs">${costs}</div>`}
        ${btn}
      </article>`;
    }).join('');
    return `<section class="cw-slot" style="--path:${slot.accent}">
      <header><h3>${slot.name}</h3><small>${activeId ? '1 / 1 EQUIPPED' : 'EMPTY SLOT'}</small><p>${slot.desc}</p></header>
      <div class="cw-cards">${cards}</div>
    </section>`;
  }).join('');

  const comp = readCompanion(codex.companion);
  const varBtns = COMPANION_VARIANTS.map((v) => {
    const active = comp.variant === v.id;
    return `<button type="button" class="rel-var-btn${active ? ' active' : ''}" data-companion-variant="${v.id}" style="--path:#${v.glow.toString(16).padStart(6, '0')}">${v.name}</button>`;
  }).join('');
  const compCard = `<section class="rel-companion">
    <div class="rel-comp-head">
      <div><strong>MEADOW GLIMMER COMPANION</strong><small>${comp.bonded ? (comp.summoned ? 'ACCOMPANYING ON SERATH' : 'RESTING AT MEADOW') : 'WILD · BOND TO SUMMON'}</small></div>
      <div class="rel-comp-actions">
        <button type="button" class="cw-btn ${comp.bonded && comp.summoned ? 'installed' : 'equip'}" data-companion-toggle="1">${comp.bonded ? (comp.summoned ? 'RECALL COMPANION' : 'SUMMON COMPANION') : 'BOND MEADOW GLIMMER'}</button>
        ${comp.bonded ? `<button type="button" class="cw-btn craft" data-companion-pet="1">PET · HARMONIC LUCK (${comp.pets})</button>` : ''}
      </div>
    </div>
    <p>Trots beside you across Serath, senses nearby crystals &amp; world events within 55 m, warns of Sentinel Patrols, and grants +25% harvest yield &amp; +15% shield regen for 45 s when petted.</p>
    <div class="rel-var-row">${varBtns}</div>
  </section>`;

  const eqProto = equippedContraband(codex);
  const cbCards = CONTRABAND_PROTOCOLS.map((p) => {
    const owned = contrabandOwned(codex, p.id);
    const active = eqProto?.id === p.id;
    const blocked = owned ? null : craftContrabandBlocked(pack, p.id);
    const costs = Object.entries(p.cost).map(([item, need]) => {
      const have = pack.count(item);
      const short = have < need ? ' class="cw-short"' : '';
      return `<span${short}>${ITEMS[item]?.name || item} ${have}/${need}</span>`;
    }).join('');
    const btn = owned
      ? `<button type="button" class="cw-btn ${active ? 'installed' : 'equip'}" data-contraband-equip="${p.id}">${active ? 'ACTIVE · REMOVE' : 'INSTALL PROTOCOL'}</button>`
      : `<button type="button" class="cw-btn craft" data-contraband-craft="${p.id}" ${blocked ? 'disabled' : ''}>${blocked ? 'NEED PARTS' : 'UNLOCK & EQUIP'}</button>`;
    return `<article class="cb-card ${active ? 'installed' : owned ? 'owned' : ''}" style="--path:${p.color}">
      <div class="cw-head"><strong>${p.name}</strong><small>${active ? 'BLACK MARKET · LIVE' : owned ? 'UNLOCKED' : 'CONTRABAND'}</small></div>
      <div class="cw-short-perk">${p.upside}</div>
      <p class="cb-downside">${p.downside}</p>
      ${owned ? '' : `<div class="cw-costs">${costs}</div>`}
      ${btn}
    </article>`;
  }).join('');
  const cbSection = `<section class="cb-bay" aria-label="Black-Market Contraband Protocols">
    <div class="cw-banner"><strong>BLACK-MARKET CONTRABAND PROTOCOLS</strong><span>${eqProto ? `ACTIVE: ${eqProto.name.toUpperCase()}` : 'NONE INSTALLED · HIGH-RISK OVERCLOCKS'}</span></div>
    <div class="cb-grid">${cbCards}</div>
  </section>`;

  return `<div class="cw-banner"><strong>HARMONIC ASPECT RELICS &amp; SET BONUSES</strong><span>${installedCount} / ${RELIC_SLOTS.length} SLOTS ATTUNED · STACK 2PC &amp; 3PC SET SYNERGIES</span></div>
    <div class="rel-sets">${setsBar}</div>
    <div class="cw-grid rel-grid">${cols}</div>
    ${compCard}
    ${cbSection}`;
}

export function renderPilot(ui, pack, prog) {
  const grid = ui.$('skillTreeGrid');
  if (!grid || !pack) return;
  const { codex } = pack;
  const stats = pilotStats(pack);
  const entries = Object.entries(stats);
  ui.$('suitStatsGrid').innerHTML = entries.slice(0, 9).map(([k, v]) => statLine(k, v)).join('');
  const sheet = ui.$('pilotStats');
  const cyberPane = ui.$('pilotCyberware');
  const relicPane = ui.$('pilotRelics');
  const masteryPane = ui.$('pilotMastery');
  const fleetPane = ui.$('pilotFleet');
  const switcher = ui.$('pilotStatsSwitch');
  const cyberSwitcher = ui.$('pilotCyberSwitch');
  const relicSwitcher = ui.$('pilotRelicSwitch');
  const masterySwitcher = ui.$('pilotMasterySwitch');
  const fleetSwitcher = ui.$('pilotFleetSwitch');
  const masteryBayHtml = () => {
    const mp = computeMasteryProgress(codex);
    const styleBest = codex.styleBest || { rank: 'D', score: 0 };
    const cr = codex.crucible || { bestWave: 0, totalWaves: 0, clears: 0 };
    const cards = MASTERY_STATS.map((st) => {
      const pts = mp.stats[st.id] || 0;
      const cur = masteryStatBonus(st.id, pts);
      const nxt = masteryStatBonus(st.id, pts + 1);
      return `<article class="mastery-card" style="--path:${st.color}">
        <div class="mastery-head"><strong>${st.name}</strong><span>${st.format(cur)} (${pts} pts)</span></div>
        <small>${st.short} · Next: ${st.format(nxt)}</small>
        <button type="button" class="btn" data-mastery-spend="${st.id}" ${mp.tokens <= 0 ? 'disabled' : ''}>${mp.tokens > 0 ? 'Spend 1 Token' : 'Earn Mastery XP'}</button>
      </article>`;
    }).join('');
    const caps = MASTERY_CAPSTONES.map((c) => {
      const on = mp.capstones.includes(c.id);
      return `<article class="mastery-cap ${on ? 'unlocked' : ''}" style="--path:${c.color}">
        <strong>${c.name}</strong>
        <small>${on ? 'ACTIVE · ' : `UNLOCKS AT RANK ${c.minRank} · `}${c.short}</small>
      </article>`;
    }).join('');
    return `<section class="mastery-bay">
      <header class="mastery-head">
        <b>Apex Mastery · Rank ${mp.rank}</b>
        <span>${mp.tokens} ${mp.tokens === 1 ? 'TOKEN' : 'TOKENS'} · ${mp.xpInRank}/${mp.xpForNext} XP</span>
      </header>
      <small>Best Style: <b>${styleBest.rank}</b> (${styleBest.score} pts) · Second Winds: <b>${codex.secondWinds || 0}</b> · Crucible Best: <b>Wave ${cr.bestWave}</b></small>
      <div class="mastery-grid">${cards}</div>
      <div class="mastery-capstones">${caps}</div>
    </section>`;
  };
  const fleetBayHtml = () => {
    const fl = readFleet(codex.fleet);
    const cards = FRIGATE_ROSTER.map((fr) => {
      const owned = fl.owned.includes(fr.id);
      const missions = fl.missions[fr.id] || 0;
      const cls = frigateClassForMissions(missions);
      const exp = fl.active.find((e) => e.frigateId === fr.id) || null;
      const recSys = recommendedSystemForFrigate(fr.id, codex.visitedSystems);
      let actionHtml = '';
      if (!owned) {
        const costStr = Object.entries(fr.cost).map(([k, v]) => `${v} ${ITEMS[k]?.name || k}`).join(' · ');
        const blocked = recruitFrigateBlocked(codex, pack, fr.id);
        actionHtml = `<button type="button" class="btn accent" data-fleet-recruit="${fr.id}" ${blocked ? 'disabled' : ''}>Recruit (${costStr})</button>`;
      } else if (exp) {
        const pct = Math.min(100, Math.round((exp.elapsed / exp.duration) * 100));
        const sysName = SYSTEM_BY_ID[exp.systemId]?.name || exp.systemId;
        const ready = exp.elapsed >= exp.duration;
        actionHtml = `<div class="fleet-bar"><i style="width:${pct}%"></i></div>
          <small>${ready ? `RETURNED FROM ${sysName.toUpperCase()}` : `EN ROUTE TO ${sysName.toUpperCase()} (${pct}%)`}</small>
          <button type="button" class="btn ${ready ? 'accent' : ''}" data-fleet-claim="${fr.id}" ${ready ? '' : 'disabled'}>${ready ? 'Claim Debrief & Loot' : 'In Transit…'}</button>`;
      } else {
        actionHtml = `<button type="button" class="btn accent" data-fleet-dispatch="${fr.id}" data-fleet-system="${recSys.id}">Dispatch → ${recSys.name}</button>`;
      }
      return `<article class="fleet-card" style="--path:${fr.color}">
        <div class="fleet-head"><strong>${fr.name}</strong><span class="fleet-class">${owned ? `${cls}-CLASS · ${missions} OPS` : fr.role.toUpperCase()}</span></div>
        <small>${fr.summary}</small>
        <small>${fr.bonusLabel}</small>
        ${actionHtml}
      </article>`;
    }).join('');
    return `<section class="fleet-bay">
      <header class="fleet-head">
        <b>Shearwater Capital Fleet Command</b>
        <span>${fl.owned.length}/${FRIGATE_ROSTER.length} FRIGATES · ${fl.completedCount} EXPEDITIONS COMPLETE</span>
      </header>
      <div class="fleet-grid">${cards}</div>
    </section>`;
  };
  const bindMasteryButtons = () => {
    if (!masteryPane) return;
    for (const btn of masteryPane.querySelectorAll('[data-mastery-spend]')) {
      btn.onclick = () => ui.handlers.onSpendMastery?.(btn.dataset.masterySpend);
    }
  };
  const bindFleetButtons = () => {
    if (!fleetPane) return;
    for (const btn of fleetPane.querySelectorAll('[data-fleet-recruit]')) {
      btn.onclick = () => ui.handlers.onRecruitFrigate?.(btn.dataset.fleetRecruit);
    }
    for (const btn of fleetPane.querySelectorAll('[data-fleet-dispatch]')) {
      btn.onclick = () => ui.handlers.onDispatchFrigate?.(btn.dataset.fleetDispatch, btn.dataset.fleetSystem);
    }
    for (const btn of fleetPane.querySelectorAll('[data-fleet-claim]')) {
      btn.onclick = () => ui.handlers.onClaimFrigate?.(btn.dataset.fleetClaim);
    }
  };
  const bindCyberButtons = () => {
    if (!cyberPane) return;
    for (const btn of cyberPane.querySelectorAll('[data-cyber-craft]')) {
      btn.onclick = () => ui.handlers.onCraftCyberware?.(btn.dataset.cyberCraft);
    }
    for (const btn of cyberPane.querySelectorAll('[data-cyber-equip]')) {
      btn.onclick = () => ui.handlers.onEquipCyberware?.(btn.dataset.cyberEquip);
    }
  };
  const bindRelicButtons = () => {
    if (!relicPane) return;
    for (const btn of relicPane.querySelectorAll('[data-relic-craft]')) {
      btn.onclick = () => ui.handlers.onCraftRelic?.(btn.dataset.relicCraft);
    }
    for (const btn of relicPane.querySelectorAll('[data-relic-equip]')) {
      btn.onclick = () => ui.handlers.onEquipRelic?.(btn.dataset.relicEquip);
    }
    for (const btn of relicPane.querySelectorAll('[data-companion-toggle]')) {
      btn.onclick = () => ui.handlers.onToggleCompanion?.();
    }
    for (const btn of relicPane.querySelectorAll('[data-companion-variant]')) {
      btn.onclick = () => ui.handlers.onSetCompanionVariant?.(btn.dataset.companionVariant);
    }
    for (const btn of relicPane.querySelectorAll('[data-companion-pet]')) {
      btn.onclick = () => ui.handlers.onPetCompanion?.();
    }
    for (const btn of relicPane.querySelectorAll('[data-contraband-craft]')) {
      btn.onclick = () => ui.handlers.onCraftContraband?.(btn.dataset.contrabandCraft);
    }
    for (const btn of relicPane.querySelectorAll('[data-contraband-equip]')) {
      btn.onclick = () => ui.handlers.onEquipContraband?.(btn.dataset.contrabandEquip);
    }
  };
  const setBoardView = (view) => {
    ui._pilotStatsOpen = view === 'stats';
    ui._pilotCyberOpen = view === 'cyber';
    ui._pilotRelicsOpen = view === 'relics';
    ui._pilotMasteryOpen = view === 'mastery';
    ui._pilotFleetOpen = view === 'fleet';
    sheet.hidden = view !== 'stats';
    if (cyberPane) cyberPane.hidden = view !== 'cyber';
    if (relicPane) relicPane.hidden = view !== 'relics';
    if (masteryPane) masteryPane.hidden = view !== 'mastery';
    if (fleetPane) fleetPane.hidden = view !== 'fleet';
    const showTree = view === 'tree';
    grid.hidden = ui.$('skillInspector').hidden = ui.$('pilotBranches').hidden = !showTree;
    switcher.textContent = view === 'stats' ? 'Skill tree' : 'Full stats';
    switcher.setAttribute('aria-expanded', String(view === 'stats'));
    if (cyberSwitcher) {
      const n = equippedCyberwareIds(codex).length;
      cyberSwitcher.textContent = view === 'cyber' ? 'Skill tree' : (n ? `Cyberware (${n}/${CYBERWARE_SLOTS.length})` : 'Cyberware');
      cyberSwitcher.setAttribute('aria-expanded', String(view === 'cyber'));
    }
    if (relicSwitcher) {
      const n = equippedRelicIds(codex).length;
      relicSwitcher.textContent = view === 'relics' ? 'Skill tree' : (n ? `Relics (${n}/${RELIC_SLOTS.length})` : 'Relics');
      relicSwitcher.setAttribute('aria-expanded', String(view === 'relics'));
    }
    if (masterySwitcher) {
      const mp = computeMasteryProgress(codex);
      masterySwitcher.textContent = view === 'mastery' ? 'Skill tree' : (mp.tokens > 0 ? `Mastery (${mp.tokens})` : `Mastery · R${mp.rank}`);
      masterySwitcher.setAttribute('aria-expanded', String(view === 'mastery'));
    }
    if (fleetSwitcher) {
      const fl = readFleet(codex.fleet);
      const ready = fl.active.filter((e) => e.elapsed >= e.duration).length;
      fleetSwitcher.textContent = view === 'fleet' ? 'Skill tree' : (ready > 0 ? `Fleet (${ready} ready)` : `Fleet (${fl.owned.length}/${FRIGATE_ROSTER.length})`);
      fleetSwitcher.setAttribute('aria-expanded', String(view === 'fleet'));
    }
    if (view === 'stats') sheet.innerHTML = statSheet(pack, stats, prog);
    if (view === 'cyber' && cyberPane) {
      cyberPane.innerHTML = cyberwareBayHtml(pack);
      bindCyberButtons();
    }
    if (view === 'relics' && relicPane) {
      relicPane.innerHTML = relicsBayHtml(pack);
      bindRelicButtons();
    }
    if (view === 'mastery' && masteryPane) {
      masteryPane.innerHTML = masteryBayHtml();
      bindMasteryButtons();
    }
    if (view === 'fleet' && fleetPane) {
      fleetPane.innerHTML = fleetBayHtml();
      bindFleetButtons();
    }
    ui._syncHubBodyFade();
  };
  switcher.onclick = () => setBoardView(ui._pilotStatsOpen ? 'tree' : 'stats');
  if (cyberSwitcher) cyberSwitcher.onclick = () => setBoardView(ui._pilotCyberOpen ? 'tree' : 'cyber');
  if (relicSwitcher) relicSwitcher.onclick = () => setBoardView(ui._pilotRelicsOpen ? 'tree' : 'relics');
  if (masterySwitcher) masterySwitcher.onclick = () => setBoardView(ui._pilotMasteryOpen ? 'tree' : 'mastery');
  if (fleetSwitcher) fleetSwitcher.onclick = () => setBoardView(ui._pilotFleetOpen ? 'tree' : 'fleet');
  setBoardView(
    ui._pilotFleetOpen ? 'fleet'
      : ui._pilotMasteryOpen ? 'mastery'
        : ui._pilotRelicsOpen ? 'relics'
          : ui._pilotCyberOpen ? 'cyber'
            : ui._pilotStatsOpen ? 'stats' : 'tree',
  );
  ui.stepPilot = (current, dx, dy) => stepPilot(ui, grid, current, dx, dy);

  ui.$('pilotLevel').textContent = String(prog.level).padStart(2, '0');
  const invested = SKILL_BRANCHES.map(br => ({
    branch: br.name, count: SKILLS.filter(s => s.branch === br.id && codex.skills.has(s.id)).length,
  })).sort((a, b) => b.count - a.count);
  const leader = invested[0];
  ui.$('pilotRank').textContent = !leader.count ? 'Pilot profile' : leader.count === invested[1].count
    ? 'Hybrid build' : leader.branch[0] + leader.branch.slice(1).toLowerCase();
  const capped = prog.level === prog.maxLevel;
  ui.$('hubXpText').textContent = capped ? 'MAX LEVEL' : `${prog.xpInLevel} / ${prog.xpForNext} XP`;
  ui.$('pilotNext').textContent = capped ? `${prog.xp} XP` : `${prog.xpForNext - prog.xpInLevel} to go`;
  ui.$('hubXpFill').style.width = (capped ? 100 : prog.xpInLevel / prog.xpForNext * 100) + '%';
  ui.$('pilotBudget').textContent = `${prog.availablePoints} ${prog.availablePoints === 1 ? 'point' : 'points'} free`;
  ui.$('pilotSpent').textContent = `${prog.spentPoints} / ${prog.totalPoints} spent`;
  grid.innerHTML = SKILL_BRANCHES.map(br => circuit(br, codex)).join('');
  const buttons = [...grid.querySelectorAll('.skill-node')];
  const branches = [...ui.$('pilotBranches').querySelectorAll('button')];
  const action = ui.$('skillAction');
  const info = ui.$('skillInspector');
  const inspect = (id) => {
    const s = SKILL_BY_ID[id];
    const branch = SKILL_BRANCHES.find(br => br.id === s.branch);
    const state = skillState(codex, id);
    const active = state === 'unlocked';
    const dependent = active && skillDependent(codex, id);
    const blocked = dependent ? `Refund ${dependent.name} first.` : skillUnlockBlockReason(codex, id);
    if (ui._pilotSkill !== id) ui.clearSkillFeedback();
    ui._pilotSkill = id;
    for (const el of grid.children) el.classList.toggle('current', el.dataset.tree === branch.id);
    for (const el of branches) el.setAttribute('aria-pressed', String(el.dataset.branch === branch.id));
    for (const el of buttons) el.classList.toggle('inspected', el.dataset.skillId === id);
    const skills = new Set(codex.skills);
    if (active) skills.delete(id);
    else skills.add(id);
    const next = pilotStats(pack, skills);
    const changes = entries.filter(([k, v]) => next[k] !== v);
    info.style.setProperty('--path', branch.color);
    ui.$('skillInsignia').innerHTML = glyph(id);
    ui.$('skillPath').textContent = `${branch.name} / ${s.tier === 4 ? 'CAPSTONE' : 'TIER ' + s.tier}${active ? ' · ACTIVE' : ''}`;
    ui.$('skillName').textContent = s.name;
    ui.$('skillEffect').textContent = s.desc;
    ui.$('skillDelta').innerHTML = changes.map(([k, v]) => statLine(k, v, next[k])).join('');
    ui.$('skillDeltaLabel').textContent = active ? 'If refunded' : 'With skill';
    ui.$('skillReason').textContent = blocked;
    action.disabled = Boolean(blocked);
    action.textContent = active ? 'Refund 1 point' : state === 'locked' ? 'Locked' : state === 'need-sp' ? 'Need 1 point' : 'Unlock · 1 point';
    action.classList.toggle('refund', active);
  };
  // Click or tap to pin the comparison, then confirm on the action. The
  // pointer may cross several other nodes on its way to that button.
  for (const btn of buttons) {
    const id = btn.dataset.skillId;
    btn.onpointermove = (e) => {
      if (!ui._pilotPinned && e.pointerType === 'mouse' && id !== ui._pilotSkill) inspect(id);
    };
    btn.onfocus = () => inspect(id);
    btn.onclick = (e) => {
      ui._pilotPinned = true;
      inspect(id);
      if (e.detail || e.pointerType) {
        if (info.getBoundingClientRect().bottom > Math.min(innerHeight, ui.$('hubBody').getBoundingClientRect().bottom)) {
          info.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      // Keyboard/pad already previewed on focus. Activate once to learn.
      // On a learned skill move to Refund for an explicit second action.
      if (!codex.skills.has(id)) ui.handlers.onUnlockSkill?.(id);
      else if (!action.disabled) action.focus();
    };
    btn.onkeydown = (e) => {
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
      const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
      if (ui.stepPilot(btn, dx, dy)) e.preventDefault();
    };
  }
  for (const btn of branches) {
    btn.onclick = () => {
      const branch = SKILLS.filter(s => s.branch === btn.dataset.branch);
      inspect((branch.find(s => skillState(codex, s.id) === 'available') ?? branch[0]).id);
    };
  }
  action.onclick = (event) => {
    if (event.detail > 1) return;
    ui._pilotPinned = true;
    const id = ui._pilotSkill;
    if (codex.skills.has(id)) ui.handlers.onRefundSkill?.(id);
    else ui.handlers.onUnlockSkill?.(id);
  };
  inspect(ui._pilotSkill ?? SKILLS.find(s => skillState(codex, s.id) === 'available')?.id ?? SKILLS[0].id);
}

// A gain is paid by the codex, not by this presentation. Coalesce multiple
// awards (e.g. a locker and its contents) and wait for live play to resume.
export class PilotGains {
  constructor(ui) {
    this.ui = ui;
    this.element = ui.$('pilotGain');
  }

  reset() {
    this.last = this.pending = null;
    this.remaining = 0;
    this.element.hidden = true;
  }

  sync(p, live) {
    const previous = this.last;
    this.last = p;
    if (!live || !previous || previous.xp >= p.xp || previous.level === p.maxLevel) return;
    const from = this.pending?.from ?? (this.remaining > 0 ? this.from : previous);
    this.pending = { from, to: p };
  }

  tick(dt) {
    if (!this.pending && !this.remaining) return;
    if (!dt) return;
    if (this.pending) {
      const { from, to } = this.pending;
      const ui = this.ui;
      const levels = to.level - from.level;
      const capped = to.level === to.maxLevel;
      const key = ui.padPrompts ? ui.pilotKey : ui.isTouch ? 'Pause' : 'U';
      const points = levels === 1 ? '1 skill point' : levels + ' skill points';
      ui.$('gainLevel').textContent = String(to.level).padStart(2, '0');
      ui.$('gainName').textContent = levels ? `${capped ? 'Max level' : 'Level up'} · ${to.rank}` : `+${to.xp - from.xp} XP`;
      ui.$('gainDetail').textContent = levels ? `+${points}   /   ${key} → Skills` : `${to.xpInLevel} / ${to.xpForNext}  ·  Level ${to.level + 1} in ${to.xpForNext - to.xpInLevel} XP`;
      ui.$('gainFill').style.width = (capped ? 100 : to.xpInLevel / to.xpForNext * 100) + '%';
      this.element.classList.toggle('promoted', levels > 0);
      this.element.hidden = false;
      this.remaining = levels ? 4.2 : 2.35;
      this.from = from;
      this.pending = null;
    } else if ((this.remaining = Math.max(0, this.remaining - dt)) === 0) {
      this.element.hidden = true;
    }
  }
}
