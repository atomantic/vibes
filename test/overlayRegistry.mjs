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

// 3. #galaxyCanvas and #mapCanvas appear in gamepad traversal lists and CLOSE_BTN orders close buttons last.
{
  const panelClose = makeEl('panelClose', { cls: ['modal-close-btn', 'hub-close-btn'] });
  const tabGalaxy = makeEl('hubTabGalaxy', { cls: ['hub-tab', 'active'] });
  const galaxyCanvas = makeEl('galaxyCanvas', { tag: 'CANVAS', attrs: { tabindex: '0', role: 'application' } });
  const zoomBtn = makeEl('galZoomIn');
  const panel = {
    id: 'panel',
    hidden: false,
    querySelectorAll: (sel) => {
      assert.equal(sel, TRAP_FOCUSABLE, 'panel traversal uses canonical FOCUSABLE');
      return [panelClose, tabGalaxy, galaxyCanvas, zoomBtn];
    },
  };
  const panelItems = getOverlayFocusables(panel, 'panel');
  assert.deepEqual(
    panelItems.map((el) => el.id),
    ['hubTabGalaxy', 'galaxyCanvas', 'galZoomIn', 'panelClose'],
    'panel traversal includes #galaxyCanvas and places #panelClose last',
  );

  const mapClose = makeEl('mapClose', { cls: ['modal-close-btn'] });
  const mapCanvas = makeEl('mapCanvas', { tag: 'CANVAS', attrs: { tabindex: '0', role: 'application' } });
  const trailBtn = makeEl('trailToggle');
  const mapModal = {
    id: 'mapModal',
    hidden: false,
    querySelectorAll: () => [mapClose, mapCanvas, trailBtn],
  };
  const mapItems = getOverlayFocusables(mapModal, 'mapModal');
  assert.deepEqual(
    mapItems.map((el) => el.id),
    ['mapCanvas', 'trailToggle', 'mapClose'],
    'mapModal traversal includes #mapCanvas and places #mapClose last',
  );

  // Verify GamepadInput._panel() can focus #galaxyCanvas and activate it with A (button 0).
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
      querySelector: () => null,
      body: { classList: { contains: () => false } },
    };
    panel.contains = (el) => [panelClose, tabGalaxy, galaxyCanvas, zoomBtn].includes(el);
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    const pad = { index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons };
    Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [pad] }, configurable: true });
    const gp = new GamepadInput({
      controls: { pad: null, mode: 'walk', _look() {} },
      menu: { open: false },
      ui: { panel, hubTab: 'galaxy', hasOpenModal: () => true, togglePanel() {}, flash() {}, handlers: { onGalaxyStep() {} } },
      onPause() {},
      onActive() {},
      arcade: null,
    });
    gp.update(0.016);
    // D-pad down moves from hubTabGalaxy to #galaxyCanvas
    buttons[13].pressed = true; gp.update(0.016);
    buttons[13].pressed = false; gp.update(0.016);
    assert.equal(globalThis.document.activeElement, galaxyCanvas, 'Gamepad D-pad reaches #galaxyCanvas in Command Hub');
    // A (button 0) dispatches Enter keydown on #galaxyCanvas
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
//    and guards Command Hub hotkeys (1-6, U, I, Y) while #galaxyCanvas holds focus.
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

    // Command Hub hotkeys (1-6, U, I, Y): allowed when focus is elsewhere, blocked when #galaxyCanvas is focused.
    roots.panel.hidden = false;
    const hubHotkeys = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'KeyU', 'KeyI', 'KeyY'];
    const galaxyTarget = { id: 'galaxyCanvas' };
    const tabTarget = { id: 'hubTabGalaxy' };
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
    mapModal: { hidden: true },
    photoMode: false,
    padPrompts: false,
    padProfile: 'xbox',
    $: (id) => (id === 'mapCanvas' ? mapCanvas : null),
    _setModal(el, open, opts) { setModalCalls.push({ el, open, opts }); el.hidden = !open; },
    _notifyModal() {},
    handlers: { onMapOpen() {} },
  };
  UI.prototype.toggleMap.call(mapUi, true);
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
  } finally {
    globalThis.document = prevDoc;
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
