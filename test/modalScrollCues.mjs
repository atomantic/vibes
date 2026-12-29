// Unit tests for modal scroll cues, Command Hub tab steppers, mobile SP badges,
// bounded pause card, and full-viewport .codex-modal backdrop.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { syncScrollFade } from '../src/focusTrap.js';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

function fakeScrollable({ scrollHeight, clientHeight, scrollTop = 0 }) {
  const classes = new Set();
  return {
    scrollHeight,
    clientHeight,
    scrollTop,
    classList: {
      toggle(name, force) {
        if (force) classes.add(name);
        else classes.delete(name);
      },
      has(name) {
        return classes.has(name);
      },
    },
  };
}

// 1. syncScrollFade toggles fade-top and fade-bottom from scroll bounds
{
  const none = fakeScrollable({ scrollHeight: 400, clientHeight: 400, scrollTop: 0 });
  assert.deepEqual(syncScrollFade(none), { canUp: false, canDown: false });
  assert.equal(none.classList.has('fade-top'), false);
  assert.equal(none.classList.has('fade-bottom'), false);

  const atTop = fakeScrollable({ scrollHeight: 900, clientHeight: 400, scrollTop: 0 });
  assert.deepEqual(syncScrollFade(atTop), { canUp: false, canDown: true });
  assert.equal(atTop.classList.has('fade-top'), false);
  assert.equal(atTop.classList.has('fade-bottom'), true);

  const middle = fakeScrollable({ scrollHeight: 900, clientHeight: 400, scrollTop: 220 });
  assert.deepEqual(syncScrollFade(middle), { canUp: true, canDown: true });
  assert.equal(middle.classList.has('fade-top'), true);
  assert.equal(middle.classList.has('fade-bottom'), true);

  const atBottom = fakeScrollable({ scrollHeight: 900, clientHeight: 400, scrollTop: 500 });
  assert.deepEqual(syncScrollFade(atBottom), { canUp: true, canDown: false });
  assert.equal(atBottom.classList.has('fade-top'), true);
  assert.equal(atBottom.classList.has('fade-bottom'), false);

  assert.deepEqual(syncScrollFade(null), { canUp: false, canDown: false });
}

// 2. HTML structure checks
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert.match(html, /id="hubTabPrev"[^>]*aria-label="Scroll tabs left"/, 'missing left hub tab stepper');
assert.match(html, /id="hubTabNext"[^>]*aria-label="Scroll tabs right"/, 'missing right hub tab stepper');
assert.match(html, /id="hubTabsTrack"[^>]*class="hub-tabs-track"/, 'missing hub tabs scroll track');
assert.match(html, /id="pauseBtn"[\s\S]*?id="pauseSpBadge"[^>]*class="sp-badge pause-sp-badge"/, 'missing mobile pause SP badge');
assert.match(html, /id="pauseSkills"[\s\S]*?id="pauseSkillsSpBadge"[^>]*class="sp-badge"/, 'missing pause Skills SP badge');
assert.match(html, /id="hubBody"[^>]*class="hub-body scroll-fade"/, 'missing scroll-fade on #hubBody');
assert.match(html, /id="codexBody"[^>]*class="codex-body scroll-fade"/, 'missing scroll-fade on #codexBody');
assert.match(html, /id="pauseControls"[^>]*class="ctl-table scroll-fade"/, 'missing scroll-fade on #pauseControls');
assert.match(html, /id="hubScrollHint"[^>]*class="hub-scroll-hint"/, 'missing mobile hub scroll hint');

// 3. CSS contract checks
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
assert.match(css, /\.codex-modal\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;[^}]*z-index:\s*15;/s, '.codex-modal must be fixed inset: 0 z-index: 15');
assert.doesNotMatch(css, /\.compass,\s*\.zone-banner,\s*\.mission-card,\s*\.panel,\s*\.codex-modal\s*\{\s*margin-top:\s*var\(--st\);/, '.codex-modal must not use margin-top: var(--st)');
assert.match(css, /\.pause-card\s*\{[^}]*max-height:\s*calc\(100dvh\s*-\s*40px\s*-\s*var\(--st\)\s*-\s*var\(--sb\)\);[^}]*overflow:\s*hidden;/s, '.pause-card must bound height to viewport');
assert.match(css, /\.pause-card\s+\.ctl-table\s*\{[^}]*overflow-y:\s*auto;/s, '#pauseControls must scroll internally');
assert.match(css, /@media\s*\(max-width:\s*760px\),\s*\(pointer:\s*coarse\)\s*\{[^}]*\.hub-foot\s+\.keys-only\s*\{\s*display:\s*none;\s*\}/s, '.hub-foot .keys-only must hide on narrow/coarse viewports');
assert.match(css, /\.scroll-fade\.fade-top\s*\{[^}]*--fade-top:/, '.scroll-fade.fade-top must define --fade-top');
assert.match(css, /\.scroll-fade\.fade-bottom\s*\{[^}]*--fade-bottom:/, '.scroll-fade.fade-bottom must define --fade-bottom');

// 4. _syncHubTabFades transfers focus to a visible control before hiding a focused stepper button
{
  const { UI } = await import('../src/ui.js');
  const origDoc = globalThis.document;
  try {
    const events = [];
    const makeBtn = (id, { hidden = false, selected = false, rect = { left: 0, right: 80, top: 0, bottom: 32, width: 80, height: 32 } } = {}) => {
      let _hidden = hidden;
      const btn = {
        id,
        disabled: false,
        get hidden() { return _hidden; },
        set hidden(v) {
          _hidden = Boolean(v);
          events.push(`${id}.hidden=${_hidden}`);
        },
        contains(node) { return node === btn; },
        getBoundingClientRect() { return typeof rect === 'function' ? rect() : rect; },
        focus(opts) {
          if (_hidden) throw new Error(`focused hidden element ${id}`);
          globalThis.document.activeElement = btn;
          events.push(`${id}.focus(${Boolean(opts?.preventScroll)})`);
        },
        selected,
      };
      return btn;
    };

    const tabsRect = { left: 40, right: 360, top: 60, bottom: 96, width: 320, height: 36 };
    let scrollLeft = 320;
    const skillsTab = makeBtn('hubTabSkills', {
      selected: true,
      rect: () => ({ left: 40 - scrollLeft, right: 140 - scrollLeft, top: 60, bottom: 96, width: 100, height: 36 }),
    });
    const settingsTab = makeBtn('hubTabSettings', {
      rect: () => ({ left: 440 - scrollLeft, right: 560 - scrollLeft, top: 60, bottom: 96, width: 120, height: 36 }),
    });
    const controlsTab = makeBtn('hubTabControls', {
      rect: () => ({ left: 560 - scrollLeft, right: 680 - scrollLeft, top: 60, bottom: 96, width: 120, height: 36 }),
    });
    let currentSelected = skillsTab;
    const allTabs = [skillsTab, settingsTab, controlsTab];
    const prevBtn = makeBtn('hubTabPrev', { hidden: true, rect: { left: 8, right: 36, top: 60, bottom: 96, width: 28, height: 36 } });
    const nextBtn = makeBtn('hubTabNext', { hidden: false, rect: { left: 364, right: 392, top: 60, bottom: 96, width: 28, height: 36 } });
    const closeBtn = makeBtn('panelClose', { rect: { left: 360, right: 392, top: 12, bottom: 44, width: 32, height: 32 } });
    const track = { hidden: false };
    const thumb = { style: { width: '', left: '' } };
    const tabClasses = new Set();
    const tabs = {
      scrollWidth: 640,
      clientWidth: 320,
      get scrollLeft() { return scrollLeft; },
      set scrollLeft(v) { scrollLeft = v; },
      getBoundingClientRect() { return tabsRect; },
      classList: {
        toggle(name, force) {
          if (force) tabClasses.add(name);
          else tabClasses.delete(name);
        },
      },
      querySelector(sel) {
        if (sel.includes('aria-selected="true"') || sel.includes('.hub-tab.active')) return currentSelected;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '.hub-tab') return allTabs;
        return [];
      },
    };
    const panel = {
      hidden: false,
      querySelector(sel) { return sel === '.hub-tabs' ? tabs : null; },
      focus() { globalThis.document.activeElement = panel; },
    };
    const byId = { hubTabPrev: prevBtn, hubTabNext: nextBtn, hubTabsTrack: track, hubTabsThumb: thumb, panelClose: closeBtn };
    const fakeUi = { panel, $(id) { return byId[id] || null; } };

    // Reaching right limit while selected Skills is off-screen left moves focus to visible #hubTabPrev BEFORE hiding #hubTabNext.
    globalThis.document = { activeElement: nextBtn };
    UI.prototype._syncHubTabFades.call(fakeUi);
    assert.equal(globalThis.document.activeElement, prevBtn, 'focus moves to visible opposite stepper when selected tab is off-screen');
    assert.equal(tabs.scrollLeft, 320, 'scroll position is preserved when transferring focus');
    assert.equal(nextBtn.hidden, true, 'next stepper is hidden at right limit');
    assert.equal(prevBtn.hidden, false, 'prev stepper is visible at right limit');
    assert.ok(
      events.indexOf('hubTabPrev.focus(true)') < events.indexOf('hubTabNext.hidden=true'),
      `focus must transfer before hiding nextBtn: ${events.join(', ')}`,
    );

    // Reaching left limit while selected Skills IS fully visible moves focus to Skills BEFORE hiding #hubTabPrev.
    events.length = 0;
    tabs.scrollLeft = 0;
    globalThis.document = { activeElement: prevBtn };
    UI.prototype._syncHubTabFades.call(fakeUi);
    assert.equal(globalThis.document.activeElement, skillsTab, 'focus moves to fully visible selected tab before hiding prev stepper');
    assert.equal(tabs.scrollLeft, 0, 'scroll position remains at left limit');
    assert.equal(prevBtn.hidden, true, 'prev stepper is hidden at left limit');
    assert.equal(nextBtn.hidden, false, 'next stepper is visible at left limit');
    assert.ok(
      events.indexOf('hubTabSkills.focus(true)') < events.indexOf('hubTabPrev.hidden=true'),
      `focus must transfer before hiding prevBtn: ${events.join(', ')}`,
    );

    // Reaching left limit while selected Controls is off-screen right moves focus to visible #hubTabNext BEFORE hiding #hubTabPrev.
    events.length = 0;
    currentSelected = controlsTab;
    tabs.scrollLeft = 0;
    prevBtn.hidden = false;
    nextBtn.hidden = true;
    globalThis.document = { activeElement: prevBtn };
    UI.prototype._syncHubTabFades.call(fakeUi);
    assert.equal(globalThis.document.activeElement, nextBtn, 'focus moves to visible opposite stepper when selected right tab is off-screen');
    assert.ok(
      events.indexOf('hubTabNext.focus(true)') < events.indexOf('hubTabPrev.hidden=true'),
      `focus must transfer before hiding prevBtn: ${events.join(', ')}`,
    );

    // When focus is on another Hub control (e.g. #394 switcher), _syncHubTabFades leaves focus untouched.
    const otherControl = makeBtn('hubControlsTab-controller');
    globalThis.document = { activeElement: otherControl };
    tabs.scrollLeft = 320;
    UI.prototype._syncHubTabFades.call(fakeUi);
    assert.equal(globalThis.document.activeElement, otherControl, 'non-stepper focus is preserved');
  } finally {
    globalThis.document = origDoc;
  }
}

// Opening Controls at the right edge must account for the newly visible previous stepper.
{
  const { UI } = await import('../src/ui.js');
  const steppers = { hubTabPrev: { hidden: true }, hubTabNext: { hidden: true } };
  const tabs = {
    scrollWidth: 640,
    scrollLeft: 0,
    get clientWidth() {
      return 340 - (steppers.hubTabPrev.hidden ? 0 : 30) - (steppers.hubTabNext.hidden ? 0 : 30);
    },
    getBoundingClientRect() { return { left: 0, width: this.clientWidth }; },
    classList: { toggle() {} },
  };
  const controls = {
    parentElement: tabs,
    getBoundingClientRect() { return { left: 548 - tabs.scrollLeft, width: 92 }; },
  };
  const ui = Object.create(UI.prototype);
  ui.panel = {
    hidden: false,
    querySelector(selector) { return selector === '.hub-tabs' ? tabs : controls; },
  };
  ui.$ = (id) => steppers[id];

  ui._scrollActiveHubTab({ instant: true });

  assert.equal(steppers.hubTabPrev.hidden, false);
  assert.equal(tabs.clientWidth, 310);
  assert.equal(tabs.scrollLeft, 330, 'Controls aligns with the new right scroll limit');
  assert.equal(steppers.hubTabNext.hidden, true);
  ui._syncHubTabFades();
  assert.equal(steppers.hubTabNext.hidden, true, 'a later fade sync keeps the next stepper hidden');
}

// 5. Landscape Pause Controls keeps scroll at top and orders Back button first
{
  const mediaStart = css.indexOf('@media (max-height: 520px)');
  assert.notEqual(mediaStart, -1, 'missing @media (max-height: 520px) block');
  const openBrace = css.indexOf('{', mediaStart);
  let depth = 0;
  let mediaEnd = -1;
  for (let i = openBrace; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') {
      depth--;
      if (depth === 0) { mediaEnd = i; break; }
    }
  }
  assert.notEqual(mediaEnd, -1, 'unclosed @media (max-height: 520px) block');
  const shortViewportCss = css.slice(openBrace + 1, mediaEnd);
  assert.match(
    shortViewportCss,
    /\.pause-menu\.show-controls\s+\.pause-controls-back\s*\{\s*display:\s*block;\s*order:\s*-1;\s*\}/,
    'short/landscape viewports must order #pauseControlsBack above the controls table',
  );
}
{
  const { Menu } = await import('../src/menu.js');
  const origDoc = globalThis.document;
  try {
    const focusCalls = [];
    const attrs = new Map();
    const pauseClasses = new Set();
    const controlsBtn = {
      setAttribute(name, value) { attrs.set(name, value); },
      focus(opts) { focusCalls.push({ id: 'pauseControlsBtn', opts }); },
    };
    const controlsBack = {
      focus(opts) { focusCalls.push({ id: 'pauseControlsBack', opts }); },
    };
    globalThis.document = {
      getElementById(id) {
        if (id === 'pauseControlsBtn') return controlsBtn;
        if (id === 'pauseControlsBack') return controlsBack;
        return null;
      },
    };
    const fakeMenu = {
      pauseEl: {
        scrollTop: 586,
        classList: {
          toggle(name, force) {
            if (force) pauseClasses.add(name);
            else pauseClasses.delete(name);
          },
        },
      },
      _pauseControlsEl: {
        scrollTop: 140,
        focus(opts) { focusCalls.push({ id: 'pauseControls', opts }); },
      },
      _syncPauseControlsFade() {},
    };

    Menu.prototype._showPauseControls.call(fakeMenu, true);
    assert.equal(pauseClasses.has('show-controls'), true, 'opening controls adds show-controls class');
    assert.equal(attrs.get('aria-expanded'), true, 'opening controls sets aria-expanded=true');
    assert.equal(fakeMenu.pauseEl.scrollTop, 0, 'opening controls resets #pauseMenu.scrollTop to 0');
    assert.equal(fakeMenu._pauseControlsEl.scrollTop, 0, 'opening controls resets #pauseControls.scrollTop to 0');
    assert.deepEqual(focusCalls[0], { id: 'pauseControls', opts: { preventScroll: true } }, 'opening controls focuses the scroll region without moving the viewport');

    Menu.prototype._showPauseControls.call(fakeMenu, false);
    assert.equal(pauseClasses.has('show-controls'), false, 'closing controls removes show-controls class');
    assert.equal(attrs.get('aria-expanded'), false, 'closing controls sets aria-expanded=false');
    assert.deepEqual(focusCalls[1], { id: 'pauseControlsBtn', opts: undefined }, 'closing controls focuses Controls button without preventScroll so it scrolls into view');
  } finally {
    globalThis.document = origDoc;
  }
}
{
  const { Menu } = await import('../src/menu.js');
  const origGetComputedStyle = globalThis.getComputedStyle;
  try {
    let tableOverflowY = 'auto';
    globalThis.getComputedStyle = () => ({ overflowY: tableOverflowY });
    const table = { scrollTop: 0, scrollHeight: 920, clientHeight: 540 };
    const pauseEl = { scrollTop: 0, scrollHeight: 960, clientHeight: 400 };
    const fakeMenu = {
      pauseEl,
      _pauseControlsEl: table,
      _pauseControlsScroller: Menu.prototype._pauseControlsScroller,
    };
    const sendKey = (key, extra = {}) => {
      let prevented = false;
      Menu.prototype._handlePauseControlsKeydown.call(fakeMenu, {
        target: table,
        key,
        defaultPrevented: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        preventDefault() { prevented = true; },
        ...extra,
      });
      return prevented;
    };

    assert.equal(sendKey('ArrowDown'), true, 'ArrowDown scrolls #pauseControls directly');
    assert.equal(table.scrollTop, 40, 'ArrowDown advances #pauseControls by 40px');
    assert.equal(sendKey('PageDown'), true, 'PageDown scrolls #pauseControls directly');
    assert.equal(table.scrollTop, 380, 'PageDown clamps #pauseControls at max scrollTop');
    assert.equal(sendKey('Home'), true, 'Home resets #pauseControls scrollTop');
    assert.equal(table.scrollTop, 0, 'Home scrolls #pauseControls to top');
    assert.equal(sendKey('PageDown', { ctrlKey: true }), false, 'modified PageDown is ignored');
    assert.equal(table.scrollTop, 0, 'modified PageDown does not scroll #pauseControls');

    // Short/landscape viewport: #pauseControls uses overflow-y: visible so #pauseMenu scrolls instead.
    tableOverflowY = 'visible';
    assert.equal(sendKey('ArrowDown'), true, 'ArrowDown scrolls #pauseMenu when #pauseControls is overflow-y: visible');
    assert.equal(pauseEl.scrollTop, 40, 'ArrowDown advances #pauseMenu by 40px');
    assert.equal(sendKey('PageDown'), true, 'PageDown scrolls #pauseMenu when #pauseControls is overflow-y: visible');
    assert.equal(pauseEl.scrollTop, 400, 'PageDown advances #pauseMenu by clientHeight - 40');
    assert.equal(sendKey('PageUp'), true, 'PageUp scrolls #pauseMenu upward');
    assert.equal(pauseEl.scrollTop, 40, 'PageUp moves #pauseMenu back up by clientHeight - 40');
    assert.equal(sendKey('End'), true, 'End scrolls #pauseMenu to bottom');
    assert.equal(pauseEl.scrollTop, 560, 'End clamps #pauseMenu at max scrollTop');
  } finally {
    globalThis.getComputedStyle = origGetComputedStyle;
  }
}

console.log('modalScrollCues: scroll fades, tab steppers, focus preservation, mobile SP badges, bounded pause card, and full-viewport modal backdrop verified');
