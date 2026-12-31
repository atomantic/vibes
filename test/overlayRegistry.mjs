// Pure-Node unit tests for the unified overlay navigation registry,
// canonical FOCUSABLE selector, Field Pack tablist + keepFocus,
// Command Hub gamepad traversal (#galaxyCanvas & #panelClose tail ordering),
// Escape preventDefault across all overlays, modal close glyphs, and
// canvas role / ArrowUp / ArrowDown parity.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerThreeLoader } from './helpers.mjs';
import { FOCUSABLE as TRAP_FOCUSABLE, isVisible as trapVisible, bindTabs, keepFocus } from '../src/focusTrap.js';
import { FOCUSABLE as NAV_FOCUSABLE, isVisible as navVisible, focusables } from '../src/focusNav.js';
import {
  CLOSE_BTN,
  MODAL_CLOSE_GLYPHS,
  OVERLAY_ORDER,
  OVERLAY_SPECS,
  createOverlayRegistry,
  getOverlayFocusables,
} from '../src/overlayRegistry.js';
import { GamepadInput } from '../src/gamepad.js';
import { GalaxyMap } from '../src/galaxyMap.js';
import { WorldMap } from '../src/worldMap.js';

registerThreeLoader();
const { UI } = await import('../src/ui.js');

// 1. Canonical FOCUSABLE selector and isVisible predicate are shared across modules.
{
  assert.equal(NAV_FOCUSABLE, TRAP_FOCUSABLE, 'focusNav.js reuses canonical FOCUSABLE from focusTrap.js');
  assert.equal(navVisible, trapVisible, 'focusNav.js reuses canonical isVisible from focusTrap.js');
  assert.match(TRAP_FOCUSABLE, /a\[href\]/, 'canonical FOCUSABLE includes a[href]');
  assert.match(TRAP_FOCUSABLE, /textarea:not\(\[disabled\]\)/, 'canonical FOCUSABLE includes textarea');
  assert.match(TRAP_FOCUSABLE, /\[tabindex\]:not\(\[tabindex="-1"\]\)/, 'canonical FOCUSABLE includes [tabindex="0"]');

  const menuSrc = readFileSync(new URL('../src/menu.js', import.meta.url), 'utf8');
  assert.match(menuSrc, /import\s*\{[^}]*\bFOCUSABLE\b[^}]*\bisVisible\b[^}]*\}\s*from\s*'\.\/focusTrap\.js'/, 'menu.js imports canonical FOCUSABLE and isVisible');
  assert.doesNotMatch(menuSrc, /MENU_ITEMS/, 'menu.js no longer defines a competing MENU_ITEMS selector');
}

// 2. Helper to build lightweight mock DOM elements for gamepad & registry traversal tests.
function makeEl(id, { tag = 'BUTTON', cls = [], attrs = {}, ...rest } = {}) {
  const listeners = new Map();
  const attrMap = { ...attrs };
  const e = {
    id,
    tagName: tag,
    disabled: false,
    hidden: false,
    tabIndex: tag === 'CANVAS' ? 0 : 0,
    clicks: 0,
    events: [],
    isConnected: true,
    classList: {
      contains: (c) => cls.includes(c),
      add: (c) => { if (!cls.includes(c)) cls.push(c); },
      remove: (c) => { const i = cls.indexOf(c); if (i >= 0) cls.splice(i, 1); },
    },
    getAttribute: (k) => (k in attrMap ? attrMap[k] : null),
    setAttribute: (k, v) => { attrMap[k] = String(v); },
    hasAttribute: (k) => k in attrMap,
    getAttributeNames: () => Object.keys(attrMap),
    attributes: Object.entries(attrMap).map(([name, value]) => ({ name, value })),
    closest: () => null,
    getClientRects: () => [1],
    scrollIntoView() {},
    matches: (sel) => {
      if (sel === ':disabled') return Boolean(e.disabled);
      if (sel === ':focus-visible') return false;
      return sel.split(',').some((branch) => {
        const b = branch.trim();
        if (b.startsWith('#')) return e.id === b.slice(1);
        if (b.startsWith('.')) return cls.includes(b.slice(1));
        if (b.startsWith('[')) return true;
        return b.toLowerCase().startsWith(tag.toLowerCase());
      });
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      e.events.push(ev);
      for (const fn of listeners.get(ev.type) ?? []) fn(ev);
    },
    focus() { globalThis.document.activeElement = e; },
    blur() { if (globalThis.document.activeElement === e) globalThis.document.activeElement = null; },
    click() { e.clicks++; e.dispatchEvent({ type: 'click', target: e }); },
    ...rest,
  };
  return e;
}

// 3. The map's active pane exposes both canvas types, keeps close last, and
//    supports actual controller navigation/Enter without the removed Hub tab.
{
  const panelClose = makeEl('panelClose', { cls: ['modal-close-btn', 'hub-close-btn'] });
  const hubTab = makeEl('hubTabWorld', { cls: ['hub-tab', 'active'] });
  const panel = {
    id: 'panel', hidden: true,
    querySelectorAll: (sel) => {
      assert.equal(sel, TRAP_FOCUSABLE, 'panel traversal uses canonical FOCUSABLE');
      return [panelClose, hubTab];
    },
  };
  assert.deepEqual(getOverlayFocusables(panel, 'panel').map((el) => el.id), ['hubTabWorld', 'panelClose']);

  const mapClose = makeEl('mapClose', { cls: ['modal-close-btn'] });
  const mapCanvas = makeEl('mapCanvas', { tag: 'CANVAS', attrs: { tabindex: '0', role: 'application' } });
  const galaxyCanvas = makeEl('galaxyCanvas', { tag: 'CANVAS', attrs: { tabindex: '0', role: 'application' } });
  const tabGalaxy = makeEl('mapTabGalaxy', { cls: ['map-mode-tab', 'active'] });
  const trailBtn = makeEl('trailToggle');
  const zoomBtn = makeEl('galZoomIn');
  const mapModal = {
    id: 'mapModal', hidden: false,
    querySelectorAll: () => [mapClose, mapCanvas, galaxyCanvas, trailBtn, zoomBtn, tabGalaxy],
    querySelector: () => null,
  };
  assert.deepEqual(getOverlayFocusables(mapModal, 'mapModal').map((el) => el.id),
    ['mapCanvas', 'galaxyCanvas', 'trailToggle', 'galZoomIn', 'mapTabGalaxy', 'mapClose']);

  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevKbd = globalThis.KeyboardEvent;
  try {
    globalThis.KeyboardEvent = class KeyboardEvent {
      constructor(type, init = {}) { this.type = type; Object.assign(this, init); }
    };
    globalThis.window = { addEventListener() {} };
    globalThis.document = {
      activeElement: tabGalaxy,
      querySelector: (sel) => sel === '.codex-modal:not([hidden])' ? mapModal : null,
      body: { classList: { contains: () => false } },
    };
    mapModal.querySelectorAll = () => [mapClose, tabGalaxy, galaxyCanvas, zoomBtn];
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    const pad = { index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons };
    Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [pad] }, configurable: true });
    const gp = new GamepadInput({
      controls: { pad: null, mode: 'walk', _look() {} },
      menu: { open: false },
      ui: { panel, mapMode: 'galaxy', hasOpenModal: () => true, handlers: { onGalaxyStep() {} } },
      onPause() {}, onActive() {}, arcade: null,
    });
    gp.update(0.016);
    buttons[13].pressed = true; gp.update(0.016);
    buttons[13].pressed = false; gp.update(0.016);
    assert.equal(globalThis.document.activeElement, galaxyCanvas, 'Gamepad D-pad reaches #galaxyCanvas in map modal');
    buttons[0].pressed = true; gp.update(0.016);
    buttons[0].pressed = false; gp.update(0.016);
    assert.equal(galaxyCanvas.events.at(-1)?.code, 'Enter', 'Gamepad A activates #galaxyCanvas with Enter');
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.KeyboardEvent = prevKbd;
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete globalThis.navigator;
  }
}

// 4. Overlay registry Escape handling calls e.preventDefault() for every overlay,
//    and guards Command Hub hotkeys (1-4, U, I, N, Y) while #galaxyCanvas holds focus.
{
  const prevDoc = globalThis.document;
  try {
    globalThis.document = { activeElement: null };
    const roots = {};
    const closed = [];
    const registry = createOverlayRegistry(
      OVERLAY_ORDER.map((id) => {
        roots[id] = { id, hidden: true };
        return { id, root: roots[id], close: () => { roots[id].hidden = true; closed.push(id); } };
      }),
    );

    for (const id of OVERLAY_ORDER) {
      roots[id].hidden = false;
      let prevented = false;
      const handled = registry.handleKeydown({
        code: 'Escape',
        key: 'Escape',
        repeat: false,
        target: roots[id],
        preventDefault() { prevented = true; },
      });
      assert.equal(handled, true, `Escape handled for ${id}`);
      assert.equal(prevented, true, `Escape calls e.preventDefault() for ${id}`);
      assert.equal(roots[id].hidden, true, `${id} closed on Escape`);
    }
    assert.deepEqual(closed, OVERLAY_ORDER, 'every registered overlay closed via Escape');

    // Command Hub hotkeys (1-4, U, I, N, Y): allowed when focus is elsewhere, blocked when #galaxyCanvas is focused.
    roots.panel.hidden = false;
    const hubHotkeys = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyU', 'KeyI', 'KeyN', 'KeyY'];
    const galaxyTarget = { id: 'galaxyCanvas' };
    const tabTarget = { id: 'hubTabWorld' };
    for (const code of hubHotkeys) {
      globalThis.document.activeElement = tabTarget;
      assert.equal(
        registry.handleKeydown({ code, key: code, repeat: false, target: tabTarget, preventDefault() {} }),
        false,
        `${code} passes through Command Hub when #galaxyCanvas is not focused`,
      );
      globalThis.document.activeElement = galaxyTarget;
      assert.equal(
        registry.handleKeydown({ code, key: code, repeat: false, target: galaxyTarget, preventDefault() {} }),
        true,
        `${code} is skipped while #galaxyCanvas holds focus`,
      );
    }
    for (const code of ['Digit5', 'Digit6']) {
      globalThis.document.activeElement = tabTarget;
      assert.equal(registry.handleKeydown({ code, target: tabTarget }), true, 'removed hub tab shortcuts stay guarded');
    }
    roots.panel.hidden = true;
  } finally {
    globalThis.document = prevDoc;
  }
}

// 5. All modal close buttons and controller glyphs exist in index.html and update together.
{
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="finaleModal"[\s\S]*?id="finaleClose"[^>]*class="modal-close-btn"/, '#finaleModal exposes a .modal-close-btn');
  for (const [btnId, glyphId] of [
    ['panelClose', 'hubCloseGlyph'],
    ['codexClose', 'codexCloseGlyph'],
    ['synthClose', 'synthCloseGlyph'],
    ['mapClose', 'mapCloseGlyph'],
    ['helpClose', 'helpCloseGlyph'],
    ['finaleClose', 'finaleCloseGlyph'],
    ['packClose', 'packCloseGlyph'],
    ['titleClose', 'titleCloseGlyph'],
    ['pauseClose', 'pauseCloseGlyph'],
  ]) {
    assert.match(
      html,
      new RegExp(`id="${btnId}"[^>]*>[\\s\\S]*?<kbd class="pad-only" id="${glyphId}">`),
      `${btnId} contains <kbd class="pad-only" id="${glyphId}">`,
    );
  }
  assert.match(html, /id="galaxyCanvas"[^>]*role="application"/, '#galaxyCanvas has role="application"');
  assert.match(html, /id="mapCanvas"[^>]*role="application"/, '#mapCanvas has role="application"');

  const nodes = Object.fromEntries(MODAL_CLOSE_GLYPHS.map((id) => [id, { textContent: '' }]));
  const mockUi = { $: (id) => nodes[id] || null, _renderHubControls() {} };
  for (const [profile, expected] of [['xbox', 'B'], ['playstation', '○'], ['nintendo', 'A']]) {
    UI.prototype.updatePadProfileUI.call(mockUi, profile);
    for (const id of MODAL_CLOSE_GLYPHS) {
      assert.equal(nodes[id].textContent, expected, `${profile} updates ${id} to ${expected}`);
    }
  }
}

// 6. toggleMap and togglePack pass initial focus through _setModal(..., { initial }) without manual .focus().
{
  const setModalCalls = [];
  let manualFocusCalls = 0;
  const mapCanvas = {
    id: 'mapCanvas',
    dataset: {},
    setAttribute() {},
    focus() { manualFocusCalls++; },
  };
  const mapUi = {
    mapModal: { hidden: true, querySelectorAll: () => [] },
    setMapMode: UI.prototype.setMapMode,
    photoMode: false,
    padPrompts: false,
    padProfile: 'xbox',
    $: (id) => (id === 'mapCanvas' ? mapCanvas : null),
    _setModal(el, open, opts) { setModalCalls.push({ el, open, opts }); el.hidden = !open; },
    _notifyModal() {},
    handlers: { onMapOpen() {} },
  };
  const prevDoc = globalThis.document;
  globalThis.document = { activeElement: null };
  try { UI.prototype.toggleMap.call(mapUi, true); }
  finally { globalThis.document = prevDoc; }
  assert.equal(setModalCalls.length, 1);
  assert.equal(setModalCalls[0].opts.initial, mapCanvas, 'toggleMap passes #mapCanvas via _setModal({ initial })');
  assert.equal(manualFocusCalls, 0, 'toggleMap does not call canvas.focus() manually after _setModal');

  setModalCalls.length = 0;
  const activePackTab = { id: 'packTab-cargo', focus() { manualFocusCalls++; } };
  let packRendered = false;
  const packUi = {
    packModal: {
      hidden: true,
      querySelector: (sel) => (packRendered && sel === '[data-pack-tab][aria-selected="true"]' ? activePackTab : null),
    },
    photoMode: false,
    _setModal(el, open, opts) { setModalCalls.push({ el, open, opts }); el.hidden = !open; },
    _notifyModal() {},
    handlers: { onPackOpen() { packRendered = true; } },
  };
  UI.prototype.togglePack.call(packUi, true);
  assert.equal(setModalCalls.length, 1);
  assert.equal(setModalCalls[0].opts.initial, activePackTab, 'togglePack passes active tab via _setModal({ initial })');
  assert.equal(manualFocusCalls, 0, 'togglePack does not call .focus() manually after _setModal');
}

// 7. Shared bindTabs() handles ArrowLeft, ArrowRight, Home, End, and replacement tab focus.
{
  const prevDoc = globalThis.document;
  try {
    globalThis.document = { activeElement: null };
    const tabs = ['cargo', 'armory', 'bench'].map((id) => makeEl(`packTab-${id}`, { attrs: { role: 'tab', 'data-pack-tab': id } }));
    const stripListeners = [];
    const strip = {
      querySelectorAll: () => tabs,
      addEventListener: (type, fn) => { if (type === 'keydown') stripListeners.push(fn); },
    };
    const activated = [];
    const replacement = makeEl('packTab-armory-new');
    bindTabs(strip, '[role="tab"]', (tab) => {
      activated.push(tab.id);
      return tab.id === 'packTab-armory' ? replacement : tab;
    });
    const send = (key, target) => {
      let prevented = false;
      for (const fn of stripListeners) fn({ key, target, preventDefault() { prevented = true; } });
      return prevented;
    };
    assert.equal(send('ArrowRight', tabs[0]), true);
    assert.equal(activated.at(-1), 'packTab-armory');
    assert.equal(globalThis.document.activeElement, replacement, 'bindTabs focuses replacement element after redraw');
    assert.equal(send('End', tabs[0]), true);
    assert.equal(activated.at(-1), 'packTab-bench');
    assert.equal(send('Home', tabs[2]), true);
    assert.equal(activated.at(-1), 'packTab-cargo');
    assert.equal(send('ArrowLeft', tabs[0]), true);
    assert.equal(activated.at(-1), 'packTab-bench', 'ArrowLeft wraps to last tab');

    // Clicking a tab whose activate() redraws the tablist moves focus to the replacement tab
    // even when focus was previously on a different tab (e.g. gamepad bumper or programmatic click).
    tabs[0].focus();
    tabs[1].click();
    assert.equal(activated.at(-1), 'packTab-armory');
    assert.equal(globalThis.document.activeElement, replacement, 'bindTabs click focuses replacement tab after redraw');
  } finally {
    globalThis.document = prevDoc;
  }
}

// 7b. Field Pack bumper/click switches focus the newly selected tab (not the old tab id restored
//     by keepFocus), subsequent A stays on the new tab, L1/R1 reverse/wrap move focus cleanly,
//     and content redraws preserve focus on the active control.
{
  const { Codex } = await import('../src/codex.js');
  const { Pack } = await import('../src/inventory.js');
  const { PackView } = await import('../src/packView.js');

  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevKbd = globalThis.KeyboardEvent;
  try {
    globalThis.KeyboardEvent = class KeyboardEvent {
      constructor(type, init = {}) { this.type = type; Object.assign(this, init); }
    };
    globalThis.window = { addEventListener() {} };

    // Minimal reactive DOM for PackView that re-parses rendered tabs + slot button on innerHTML redraws.
    let currentNodes = [];
    let currentTabs = [];
    let currentTablist = null;
    const bodyListeners = new Map();
    const parseButtons = (html) => {
      const nodes = [];
      const re = /<button\b([^>]*)>/g;
      let m;
      while ((m = re.exec(html))) {
        const raw = m[1];
        const attrs = {};
        const attrRe = /([\w-]+)="([^"]*)"/g;
        let a;
        while ((a = attrRe.exec(raw))) attrs[a[1]] = a[2];
        const disabled = /\bdisabled\b/.test(raw);
        const dataset = {};
        for (const [k, v] of Object.entries(attrs)) {
          if (k.startsWith('data-')) {
            const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
            dataset[camel] = v;
          }
        }
        const node = makeEl(attrs.id || '', {
          tag: 'BUTTON',
          disabled,
          attrs,
          dataset,
          tabIndex: attrs.tabindex !== undefined ? Number(attrs.tabindex) : 0,
        });
        node.parentElement = body;
        node.closest = (sel) => (sel === 'button' ? node : sel === '.codex-modal' ? modal : null);
        const origClick = node.click;
        node.click = () => {
          origClick();
          for (const fn of bodyListeners.get('click') ?? []) fn({ target: node });
        };
        nodes.push(node);
      }
      return nodes;
    };

    const modal = {
      id: 'packModal',
      hidden: false,
      contains: (el) => currentNodes.includes(el),
      querySelector: (sel) => {
        if (sel.includes('aria-selected="true"')) {
          return currentTabs.find((t) => t.getAttribute('aria-selected') === 'true') || null;
        }
        return null;
      },
      querySelectorAll: (sel) => {
        if (sel.includes('data-pack-tab')) return currentTabs;
        return currentNodes;
      },
    };
    let htmlValue = '';
    const body = {
      scrollTop: 0,
      isConnected: true,
      get innerHTML() { return htmlValue; },
      set innerHTML(val) {
        for (const n of currentNodes) n.isConnected = false;
        if (currentNodes.includes(globalThis.document.activeElement)) {
          globalThis.document.activeElement = globalThis.document.body;
        }
        htmlValue = val;
        currentNodes = parseButtons(val);
        currentTabs = currentNodes.filter((n) => n.dataset.packTab);
        currentTablist = {
          querySelectorAll: () => currentTabs,
          addEventListener() {},
        };
      },
      addEventListener(type, fn) {
        if (!bodyListeners.has(type)) bodyListeners.set(type, []);
        bodyListeners.get(type).push(fn);
      },
      closest: (sel) => (sel === '.codex-modal' || sel === '[role="dialog"]' ? modal : null),
      contains: (el) => currentNodes.includes(el),
      querySelector: (sel) => {
        if (sel === '.kit-tabs') return currentTablist;
        if (sel === '[data-pack-tab][aria-selected="true"]') {
          return currentTabs.find((t) => t.getAttribute('aria-selected') === 'true') || null;
        }
        const tabMatch = sel.match(/^\[data-pack-tab="([^"]+)"\]$/);
        if (tabMatch) return currentTabs.find((t) => t.dataset.packTab === tabMatch[1]) || null;
        return null;
      },
      querySelectorAll: (sel) => {
        if (sel === '[id]') return currentNodes.filter((n) => n.id);
        const attrMatch = sel.match(/^\[([^\]]+)\]$/);
        if (attrMatch) return currentNodes.filter((n) => n.hasAttribute(attrMatch[1]));
        return currentNodes;
      },
      getBoundingClientRect: () => ({ bottom: 600 }),
    };

    const summaryAnchor = { before() {} };
    globalThis.document = {
      activeElement: null,
      body: { classList: { contains: () => true } },
      createElement: () => ({ className: '', innerHTML: '', setAttribute() {} }),
      getElementById: (id) => (id === 'packClose' ? summaryAnchor : null),
      querySelector: (sel) => (sel === '.codex-modal:not([hidden])' ? modal : null),
      querySelectorAll: () => [],
    };

    const pack = new Pack(new Codex({ persist: false }));
    pack.add('ferrite', 25);
    const view = new PackView(body, pack, {});
    view.open();
    const initialCargo = body.querySelector('[data-pack-tab="cargo"]');
    initialCargo.focus();
    assert.equal(globalThis.document.activeElement.id, 'packTab-cargo');

    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    const pad = { index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons };
    Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [pad] }, configurable: true });
    const gp = new GamepadInput({
      controls: { pad: null, mode: 'walk', _look() {} },
      menu: { open: false },
      ui: { panel: null, hasOpenModal: () => true, flash() {} },
      onPause() {},
      onActive() {},
      arcade: null,
    });
    const tapPad = (idx) => {
      buttons[idx].pressed = true; gp.update(0.016);
      buttons[idx].pressed = false; gp.update(0.016);
    };
    gp.update(0.016);

    // R bumper: Cargo -> Armory must select AND focus Armory (not restore old Cargo ID)
    tapPad(5);
    assert.equal(view.tab, 'armory', 'R bumper switches Field Pack to Armory');
    assert.equal(globalThis.document.activeElement.id, 'packTab-armory', 'R bumper focuses newly selected Armory tab');
    assert.equal(globalThis.document.activeElement.getAttribute('aria-selected'), 'true');
    assert.equal(globalThis.document.activeElement.tabIndex, 0);
    const cargoAfter = body.querySelector('[data-pack-tab="cargo"]');
    assert.equal(cargoAfter.getAttribute('aria-selected'), 'false');
    assert.equal(cargoAfter.tabIndex, -1);

    // Subsequent A press must stay on Armory, not bounce back to Cargo
    tapPad(0);
    assert.equal(view.tab, 'armory', 'subsequent A press stays on Armory');
    assert.equal(globalThis.document.activeElement.id, 'packTab-armory');

    // L bumper reverse navigation: Armory -> Cargo -> wrap to Deploy
    tapPad(4);
    assert.equal(view.tab, 'cargo', 'L bumper returns to Cargo');
    assert.equal(globalThis.document.activeElement.id, 'packTab-cargo', 'L bumper focuses Cargo tab');
    tapPad(4);
    assert.equal(view.tab, 'tech', 'L bumper wraps from Cargo to Deploy');
    assert.equal(globalThis.document.activeElement.id, 'packTab-tech', 'L bumper wrap focuses Deploy tab');

    // R bumper forward wrap: Deploy -> Cargo
    tapPad(5);
    assert.equal(view.tab, 'cargo', 'R bumper wraps from Deploy back to Cargo');
    assert.equal(globalThis.document.activeElement.id, 'packTab-cargo', 'R bumper wrap focuses Cargo tab');

    // Content redraw preserves focus on an in-page control (Cargo slot 0) via keepFocus
    const slot0Before = currentNodes.find((n) => n.dataset.slot === '0');
    assert.ok(slot0Before, 'Cargo slot 0 button exists');
    slot0Before.focus();
    view.draw();
    assert.equal(globalThis.document.activeElement.dataset.slot, '0', 'content redraw preserves focus on active slot button');
    assert.notEqual(globalThis.document.activeElement, slot0Before, 'focus moved to the newly rendered slot 0 button');
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.KeyboardEvent = prevKbd;
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete globalThis.navigator;
  }
}

// 8. ArrowUp and ArrowDown cycle targets on both #galaxyCanvas and #mapCanvas, and both expose role="application".
{
  // GalaxyMap
  const galOn = {};
  const galAttrs = {};
  const galCanvas = {
    style: {},
    addEventListener: (t, fn) => { galOn[t] = fn; },
    getAttribute: (k) => galAttrs[k] ?? null,
    setAttribute: (k, v) => { galAttrs[k] = String(v); },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  };
  const galMap = new GalaxyMap(galCanvas);
  assert.equal(galAttrs.role, 'application', 'GalaxyMap sets role="application"');
  const startGal = galMap.selectedId;
  let prevented = false;
  galOn.keydown({ code: 'ArrowDown', key: 'ArrowDown', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.notEqual(galMap.selectedId, startGal, 'ArrowDown cycles GalaxyMap forward');
  prevented = false;
  galOn.keydown({ code: 'ArrowUp', key: 'ArrowUp', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(galMap.selectedId, startGal, 'ArrowUp cycles GalaxyMap backward');

  // WorldMap
  const mapOn = {};
  const mapAttrs = {};
  const mapCanvas = {
    width: 0,
    height: 0,
    tabIndex: -1,
    dataset: {},
    getContext: () => ({}),
    addEventListener: (t, fn) => { mapOn[t] = fn; },
    getAttribute: (k) => mapAttrs[k] ?? null,
    setAttribute: (k, v) => { mapAttrs[k] = String(v); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
  };
  const readout = { id: 'mapReadout', textContent: '' };
  const songsEl = { addEventListener() {} };
  const worldMap = new WorldMap({ canvas: mapCanvas, songsEl, readout, onPin() {} });
  assert.equal(mapAttrs.role, 'application', 'WorldMap sets role="application"');
  worldMap.spots = [
    { id: 'lm:a', name: 'Site A', detail: '' },
    { id: 'lm:b', name: 'Site B', detail: '' },
    { id: 'lm:c', name: 'Site C', detail: '' },
  ];
  worldMap.hover = 'lm:a';
  prevented = false;
  mapOn.keydown({ code: 'ArrowDown', key: 'ArrowDown', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(worldMap.hover, 'lm:b', 'ArrowDown cycles WorldMap forward');
  prevented = false;
  mapOn.keydown({ code: 'ArrowUp', key: 'ArrowUp', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(worldMap.hover, 'lm:a', 'ArrowUp cycles WorldMap backward');
}

// 9. Verify OVERLAY_SPECS registers all 7 required overlays, CLOSE_BTN orders both
//    .modal-close-btn and .hub-close-btn last via focusables(), and keepFocus() preserves focus.
{
  for (const id of ['panel', 'codexModal', 'packModal', 'mapModal', 'synthModal', 'helpModal', 'finaleModal']) {
    assert.ok(OVERLAY_SPECS[id], `overlayRegistry registers ${id}`);
  }
  const hubClose = makeEl('panelClose', { cls: ['hub-close-btn'] });
  const modalClose = makeEl('finaleClose', { cls: ['modal-close-btn'] });
  const action = makeEl('finaleContinue');
  const ordered = focusables({ querySelectorAll: () => [hubClose, modalClose, action] }, TRAP_FOCUSABLE, CLOSE_BTN);
  assert.deepEqual(ordered.map((e) => e.id), ['finaleContinue', 'panelClose', 'finaleClose'], 'CLOSE_BTN orders both .hub-close-btn and .modal-close-btn last');

  const prevDoc = globalThis.document;
  try {
    const oldBtn = makeEl('buildBtn', { attrs: { 'data-build': 'frame' } });
    const newBtn = makeEl('buildBtn', { attrs: { 'data-build': 'frame' } });
    let currentBtn = oldBtn;
    const body = {
      contains: (el) => el === oldBtn || el === newBtn,
      closest: () => body,
      querySelectorAll: (sel) => (sel.includes('data-build') || sel.includes('id') ? [currentBtn] : [currentBtn]),
    };
    oldBtn.parentElement = body;
    globalThis.document = { activeElement: oldBtn, body: {} };
    keepFocus(body, () => {
      oldBtn.isConnected = false;
      currentBtn = newBtn;
      globalThis.document.activeElement = globalThis.document.body;
    });
    assert.equal(globalThis.document.activeElement, newBtn, 'keepFocus restores focus to the redrawn control');
  } finally {
    globalThis.document = prevDoc;
  }
}

console.log('overlayRegistry: all overlay navigation, focus, Escape, glyph, tablist, and canvas checks passed');
