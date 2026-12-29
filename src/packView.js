// Field Pack panels. All displayed names, artwork and costs come from local
// catalogs. Only ids and quantities cross the Codex boundary.
import { FRAMES, frameUnlocked, equippedFrame, equipFrame, frameStats } from './armory.js';
import { TECH_RECIPES } from './worldData.js';
import { focusables, moveFocus } from './focusNav.js';
import { GEAR, ITEMS, STACK, UPGRADES, REFINERY } from './inventory.js';
import { frameArt, itemArt } from './packArt.js';

const TABS = { cargo: 'Cargo', armory: 'Armory', bench: 'Workbench', refine: 'Refinery', tech: 'Deploy' };
const UNDO_MS = 8000;
const DEFAULT_MAX_DEPLOY = 12;
const LOCKER_HINTS = {
  multitool: 'At the foot of the airlock ramp.',
  jetpack: '40 m north of the mining beam locker.',
  blaster: 'Northeast of Kestrel. Holds two frames.',
  grapple: 'Beyond the blaster locker, another 80 m east.',
};
const DIRECTIONS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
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
  multitool: 'M2 8h8v6H2ZM4 14v5h3v-5M10 9h3v4h-3m5-2h7m-7-2 6-4m-6 8 6 4',
  grapple: 'M12 21V9m0 12c-5 0-8-5-8-10m8 10c5 0 8-5 8-10M9 6a3 3 0 1 1 6 0 3 3 0 1 1-6 0M1 14l3-3 3 3m10 0 3-3 3 3',
  jetpack: 'M3 16V6l3-3 3 3v10Zm12 0V6l3-3 3 3v10ZM9 8h6m-6 5h6M6 19v2m12-2v2',
  shield: 'm12 2 8 4v6q-1 6-8 10-7-4-8-10V6Zm-4 9 3 3 5-5',
  lock: 'M5 10h14v11H5ZM8 10V7a4 4 0 1 1 8 0v3m-4 4v3',
  pin: 'M12 21S4 13 4 9a8 8 0 0 1 16 0c0 4-8 12-8 12ZM9 9a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
};

function glyph(name) {
  return `<svg aria-hidden="true" class="kit-glyph" viewBox="0 0 24 24"><path d="${GLYPHS[name === 'blaster' ? 'armory' : name]}"/></svg>`;
}

function locate(pack, id) {
  const pinned = pack.codex.pinnedWaypoint === `gear:${id}`;
  return `<button type="button" data-locate="${id}" class="kit-action" aria-label="${pinned ? 'Tracking' : 'Track'} ${GEAR[id].name} locker">${glyph('pin')} ${pinned ? 'Tracked' : 'Track'}</button>`;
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
  const gear = Object.entries(GEAR).map(([id, g]) => {
    const owned = pack.has(id), armed = owned && id === 'blaster';
    return `<article class="kit-loadout" style="--swatch:${!owned ? '#a7a4bf' : armed ? frame.color : '#8ef4ef'}">
      <div class="kit-symbol">${armed ? frameArt(frame.id) : glyph(id)}</div>
      <div><h4>${armed ? frame.name : g.name}</h4><p>${armed ? frame.type : owned ? g.desc : LOCKER_HINTS[id]}</p></div>
      ${!owned ? locate(pack, id) : armed ? '<button type="button" class="kit-action" data-open="armory">Change</button>' : '<small>Fitted</small>'}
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
    <section><h3>Equipment <small>${pack.codex.gear.size} / ${Object.keys(GEAR).length} fitted</small></h3>
      ${gear}
      <button type="button" class="kit-link" data-open="refine">${itemArt('cell')} <span><b>Refinery</b>Make Life Cells and Hull Patches</span><strong>→</strong></button>
    </section></div>`;
}

function armory(pack, selected) {
  const { codex } = pack, fitted = equippedFrame(codex), hasGun = pack.has('blaster');
  const frame = FRAMES.find((f) => f.id === selected) ?? fitted;
  const owned = frameUnlocked(codex, frame.id), active = hasGun && fitted.id === frame.id;
  const stats = frameStats(codex, frame.id), compare = frameStats(codex, fitted.id);
  const compareStat = (label, n, old, caption = '') => {
    const diff = n - old;
    return `<div><small>${label}</small><b>${n}${caption}</b>${!hasGun || active || !diff ? '' :
      `<em class="${diff < 0 ? 'kit-short' : ''}">${diff > 0 ? '+' : ''}${diff}</em>`}</div>`;
  };
  const choices = FRAMES.map((f) => {
    const unlocked = frameUnlocked(codex, f.id);
    return `<button type="button" data-frame-id="${f.id}" aria-pressed="${f.id === frame.id}" style="--swatch:${f.color}">
      ${frameArt(f.id)}<span><b>${f.name}</b><small>${f.type}</small></span>
      ${unlocked ? (f.id === fitted.id ? '<em>Fitted</em>' : '') : `${glyph('lock')}<span class="sr-only">Locked</span>`}</button>`;
  }).join('');
  const rounds = frame.pellets > 1 ? ` <small>(${stats.damage} × ${frame.pellets})</small>` : '';
  return `<div class="kit-armory">
    <div class="kit-choices" role="group" aria-label="Inspect blaster frames">${choices}</div>
    <article class="kit-hero" style="--swatch:${frame.color}" aria-live="polite">
      <small>${frame.tier} · ${frame.type}</small>
      <h3>${frame.name}</h3>
      <div class="kit-blueprint">${frameArt(frame.id)}</div>
      <p>${frame.perk}</p>
      <div class="kit-stats">
        ${compareStat('Damage', stats.damage * frame.pellets, compare.damage * fitted.pellets, rounds)}
        ${compareStat('RPM', stats.rpm, compare.rpm)}
        ${compareStat('Overheat', stats.shots, compare.shots, ' <small>shots</small>')}
      </div>
      <div class="kit-equip"><p>${!hasGun ? 'Recover the blaster grip from its locker.' : !owned ? frame.source
        : active ? 'Fitted to your blaster.' : `Compared with ${fitted.name}`}</p>
        ${!hasGun ? locate(pack, 'blaster') : `<button type="button" class="kit-action" data-equip="${frame.id}" ${!owned || active ? 'disabled' : ''}>${active ? 'Equipped' : owned ? 'Equip' : 'Locked'}</button>`}
      </div>
    </article></div>`;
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
  return `<h3>${heading}${counter}</h3><p class="kit-hint">${detail}</p>${tab === 'tech' ? '<p><button type="button" class="kit-action" data-open-build="1">Open 3D Build Mode</button></p>' : ''}<div class="kit-recipes">${Object.keys(catalog).map((id) => recipe(pack, kind, id, deployCtx, deploying)).join('')}</div>${roster}`;
}

export function packPage(pack, tab, selected, state = {}) {
  const nav = Object.entries(TABS).map(([id, label]) =>
    `<button type="button" data-pack-tab="${id}" aria-pressed="${id === tab}">${glyph(id)} ${label}</button>`).join('');
  const content = tab === 'cargo'
    ? cargo(pack, selected, state.confirmDrop)
    : tab === 'armory'
      ? armory(pack, selected)
      : recipes(pack, tab, state.deploy, state.deploying ?? null);
  const notice = noticeStrip(tab, state);
  return `<div class="kit-sticky"><div class="kit-tabs" role="group" aria-label="Pack sections">${nav}</div>${notice}</div><div class="kit-page">${content}</div>`;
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
      if (button && !button.disabled) this.activate(button);
    });
    const modal = body.closest('.codex-modal');
    modal.addEventListener('keydown', (e) => {
      if (!Object.hasOwn(DIRECTIONS, e.key)) return;
      e.preventDefault();
      moveFocus(focusables(modal), ...DIRECTIONS[e.key]);
    });
  }

  open() {
    this.selected = null;
    this.confirmDrop = null;
    this.confirmReplace = null;
    this.notice = null;
    if (this.tab === 'tech') this.on.loadDeploy?.();
    this.draw();
    this.body.scrollTop = 0;
    this.body.querySelector('[data-pack-tab][aria-pressed="true"]')?.focus({ preventScroll: true });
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

  _undoToken() {
    const codex = this.pack?.codex;
    if (!codex) return null;
    return { epoch: codex._epoch ?? 0, expedition: codex._expedition ?? null };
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
    const rawDropped = this.on.drop ? this.on.drop(item, n) : this.pack.drop(item, n);
    const dropped = Number.isInteger(rawDropped) && rawDropped > 0 ? rawDropped : 0;
    if (this.selected !== null && !this.pack.slots[this.selected]) this.selected = null;
    if (dropped > 0) {
      this.clearUndo();
      this.undo = { item, n: dropped, tx: this._undoToken() };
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
    if (d.packTab || d.open) {
      this.tab = d.packTab || d.open;
      this.open();
    } else if (d.slot !== undefined || d.frameId) {
      this.selected = d.frameId || Number(d.slot);
      this.confirmDrop = null;
      this.draw(button);
      const detail = body.querySelector(d.frameId ? '.kit-hero' : '.kit-inspect');
      // A second confirm equips the inspected frame. Geometric navigation
      // alone can land back on a tab when a card sits far from Equip.
      if (d.frameId) detail?.querySelector('[data-equip]:enabled')?.focus({ preventScroll: true });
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
      (body.querySelector('[data-dismantle]') ?? body.querySelector('[data-pack-tab][aria-pressed="true"]'))?.focus({ preventScroll: true });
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
    } else if (d.equip) equipFrame(pack, d.equip);
    else if (d.refine && pack.refine(d.refine)) on.fabricated();
  }

  draw(previous) {
    const { pack, body, tab, on } = this;
    const focused = previous ?? (body.contains(document.activeElement) ? document.activeElement : null);
    const key = focused?.getAttributeNames().find((k) => k.startsWith('data-'));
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
    body.innerHTML = packPage(pack, tab, this.selected, {
      confirmDrop: this.confirmDrop,
      confirmReplace: this.confirmReplace,
      undo: this.undo,
      notice: this.notice,
      deploy,
      deploying: this.deploying,
    });
    body.scrollTop = y;
    if (key) {
      // The pack refreshes synchronously after a transaction. Keep focus on
      // that action or its source instead of letting it fall out of the dialog.
      const same = body.querySelector(`[${key}="${focused.getAttribute(key)}"]:not(:disabled)`);
      const source = body.querySelector('.kit-choices [aria-pressed="true"]') ??
        body.querySelector('[data-pack-tab][aria-pressed="true"]');
      (same ?? source)?.focus({ preventScroll: true });
    }
  }
}
