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
assert.match(html, /id="codexTabPrev"[^>]*aria-label="Scroll tabs left"/, 'missing left codex tab stepper');
assert.match(html, /id="codexTabNext"[^>]*aria-label="Scroll tabs right"/, 'missing right codex tab stepper');
assert.match(html, /id="codexTabsTrack"[^>]*class="hub-tabs-track codex-tabs-track"/, 'missing codex tabs scroll track');
assert.match(html, /id="codexTabsThumb"[^>]*class="hub-tabs-thumb"/, 'missing codex tabs scroll thumb');
assert.match(html, /id="pauseBtn"[\s\S]*?id="pauseSpBadge"[^>]*class="sp-badge pause-sp-badge"/, 'missing mobile pause SP badge');
assert.match(html, /id="pauseSettings"[\s\S]*?id="pauseHubSpBadge"[^>]*class="sp-badge"/, 'missing pause Command Hub SP badge');
assert.match(html, /id="hubBody"[^>]*class="hub-body scroll-fade"/, 'missing scroll-fade on #hubBody');
assert.match(html, /id="codexBody"[^>]*class="codex-body scroll-fade"/, 'missing scroll-fade on #codexBody');
assert.match(
  html,
  /id="titleControls"[^>]*class="ctl-table scroll-fade"[^>]*tabindex="0"[^>]*role="region"[^>]*aria-label="Expedition controls"/,
  'missing focusable labeled scroll-fade region on #titleControls',
);
assert.match(html, /id="pauseControls"[^>]*class="ctl-table scroll-fade"/, 'missing scroll-fade on #pauseControls');
assert.match(html, /id="hubScrollHint"[^>]*class="hub-scroll-hint"/, 'missing mobile hub scroll hint');

// 3. CSS contract checks
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
assert.match(css, /\.hub-tab-step-prev\s*\{[^}]*grid-column:\s*1;[^}]*grid-row:\s*1;/, 'left stepper must stay in the first column');
assert.match(css, /\.hub-tabs\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*1;/, 'tab strip must stay in the middle column');
assert.match(css, /\.hub-tab-step-next\s*\{[^}]*grid-column:\s*3;[^}]*grid-row:\s*1;/, 'right stepper must stay in the last column');
assert.match(css, /\.hub-tabs-track\s*\{[^}]*grid-column:\s*1\s*\/\s*-1;[^}]*grid-row:\s*2;/, 'scroll track must span the second row');
assert.match(css, /:root\s*\{[^}]*--z-hud:\s*6;[^}]*--z-menu-pause:\s*13;[^}]*--z-modal:\s*15;[^}]*--z-modal-hub:\s*16;[^}]*--z-transition:\s*18;/s, ':root must define the semantic overlay z-index token scale');
assert.match(css, /\.codex-modal\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;[^}]*z-index:\s*var\(--z-modal\);/s, '.codex-modal must be fixed inset: 0 z-index: var(--z-modal)');
assert.match(css, /\.panel\.cmd-hub\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;[^}]*z-index:\s*var\(--z-modal-hub\);/s, '.panel.cmd-hub must be fixed inset: 0 z-index: var(--z-modal-hub)');
assert.match(css, /\.pause-menu\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;[^}]*z-index:\s*var\(--z-menu-pause\);/s, '.pause-menu must be fixed inset: 0 z-index: var(--z-menu-pause)');
assert.match(css, /\.overlay-backdrop--pause\s*\{[^}]*z-index:\s*var\(--z-menu-pause\);/, 'shared pause backdrop must use the same pause token');
for (const token of ['--z-modal', '--z-transition', '--z-menu-pause']) {
  assert.equal([...css.matchAll(new RegExp(`${token}:`, 'g'))].length, 1, `${token} must be defined exactly once`);
}
assert.doesNotMatch(css, /\.compass,\s*\.zone-banner,\s*\.mission-card,\s*\.panel\b[^{]*\{\s*margin-top:\s*var\(--st\);/, '.panel must not use legacy margin-top: var(--st)');
assert.doesNotMatch(css, /\.panel:not\(\[hidden\]\)\s*~\s*\.(?:mission-card|keys|toolbelt)\b/, 'legacy .panel sibling HUD shift rules must be removed');
assert.equal(
  css.split('\n').filter((line) => line.includes('system-ui') && !line.includes('--font-sans:')).length,
  0,
  'styles.css must have zero raw system-ui declarations outside :root',
);
{
  const packCss = readFileSync(new URL('../src/pack.css', import.meta.url), 'utf8');
  assert.doesNotMatch(packCss, /#(?:ffd4da|b4f8ff)\b/i, 'src/pack.css must use semantic tokens instead of hardcoded accent hex values');
  const receiverCss = readFileSync(new URL('../src/receiver.css', import.meta.url), 'utf8');
  assert.doesNotMatch(receiverCss, /#codexModal:has\(#codexTabSignal\.active\)\s*\.codex-stats/, 'src/receiver.css must not hide .codex-stats via :has()');
  assert.ok(
    html.indexOf('class="codex-tabs-wrap"') < html.indexOf('id="codexStats"'),
    'Survey Codex tab strip must precede #codexStats so tab bar never shifts vertically',
  );
  assert.match(html, /id="pauseClose"[^>]*class="modal-close-btn"/, 'Pause Menu header must include a standard #pauseClose.modal-close-btn');
}
assert.doesNotMatch(css, /\.compass,\s*\.zone-banner,\s*\.mission-card,\s*\.panel,\s*\.codex-modal\s*\{\s*margin-top:\s*var\(--st\);/, '.codex-modal must not use margin-top: var(--st)');
assert.match(css, /\.pause-card\s*\{[^}]*max-height:\s*calc\(100dvh\s*-\s*40px\s*-\s*var\(--st\)\s*-\s*var\(--sb\)\);[^}]*overflow:\s*hidden;/s, '.pause-card must bound height to viewport');
assert.match(css, /\.pause-card\s+\.ctl-table\s*\{[^}]*overflow-y:\s*auto;/s, '#pauseControls must scroll internally');
assert.match(
  css,
  /\.title-screen\.show-controls\s+\.title-controls\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*max-height:\s*calc\(100dvh\s*-\s*48px\s*-\s*var\(--st\)\s*-\s*var\(--sb\)\);[^}]*overflow:\s*hidden;/s,
  '.title-controls must be a bounded flex column container',
);
assert.match(
  css,
  /\.title-controls\s+\.ctl-table\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain;/s,
  '.title-controls .ctl-table must scroll internally while keeping the header pinned',
);
assert.match(
  css,
  /#pauseBtn:has\(\.pause-sp-badge:not\(\[hidden\]\)\)\s*\{[^}]*grid-template-columns:\s*auto\s+auto;/s,
  'mobile #pauseBtn must expand into a two-column grid when .pause-sp-badge is visible',
);
{
  const pauseBadgeRule = css.match(/#pauseBtn\s+\.pause-sp-badge\s*\{([^}]*)\}/s);
  assert.ok(pauseBadgeRule, 'missing #pauseBtn .pause-sp-badge rule');
  assert.doesNotMatch(pauseBadgeRule[1], /position:\s*absolute\b/, '#pauseBtn .pause-sp-badge must not use position: absolute over the pause icon');
  assert.match(pauseBadgeRule[1], /grid-column:\s*2;/, '#pauseBtn .pause-sp-badge must occupy column 2 beside the pause icon');
}
{
  const query = '@media (pointer: coarse) and (max-height: 520px) and (orientation: landscape)';
  const blocks = [];
  let searchFrom = 0;
  while (true) {
    const start = css.indexOf(query, searchFrom);
    if (start === -1) break;
    const openBrace = css.indexOf('{', start);
    let depth = 0;
    let end = -1;
    for (let i = openBrace; i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') {
        depth--;
        if (depth === 0) { end = i; break; }
      }
    }
    assert.notEqual(end, -1, 'unclosed coarse-pointer landscape media query');
    blocks.push(css.slice(openBrace + 1, end));
    searchFrom = end + 1;
  }
  assert.ok(blocks.length > 0, 'missing coarse-pointer landscape media query');
  const landscapeCss = blocks.join('\n');
  assert.match(
    landscapeCss,
    /\.goal-bar:not\(\[hidden\]\)\s*\{[^}]*max-width:\s*min\(54vw,\s*380px\);/,
    'landscape .goal-bar must allow up to min(54vw, 380px)',
  );
  assert.match(
    landscapeCss,
    /\.touch-utility\s*\{[^}]*top:\s*calc\(var\(--topbar-h\)\s*\+\s*var\(--st\)\s*\+\s*54px\);[^}]*left:\s*calc\(10px\s*\+\s*var\(--sl\)\);[^}]*max-width:\s*min\(54vw,\s*380px\);/,
    'landscape .touch-utility must sit below .goal-bar on the left, clear of .title-card and .touch-cluster',
  );
}
assert.match(css, /@media\s*\(max-width:\s*760px\),\s*\(pointer:\s*coarse\)\s*\{[^}]*\.hub-foot\s+\.keys-only\s*\{\s*display:\s*none;\s*\}/s, '.hub-foot .keys-only must hide on narrow/coarse viewports');
assert.match(css, /\.hub-tab-step-prev\s*\{[^}]*grid-column:\s*1;/s, '.hub-tab-step-prev must pin to grid-column 1');
assert.match(css, /\.hub-tabs\s*\{[^}]*grid-column:\s*2;/s, '.hub-tabs must pin to grid-column 2');
assert.match(css, /\.hub-tab-step-next\s*\{[^}]*grid-column:\s*3;/s, '.hub-tab-step-next must pin to grid-column 3');
assert.match(css, /#app\s+\.hub-tabs\s+\.hub-tab:focus-visible\s*\{[^}]*outline-offset:\s*-2px;/s, '.hub-tab:focus-visible must use an inset -2px outline-offset');
assert.match(css, /\.hub-scroll-hint\s*\{[^}]*display:\s*inline-flex;/s, '.hub-scroll-hint must default to display: inline-flex for desktop and mobile');
assert.match(css, /\.hub-scroll-hint\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/s, '.hub-scroll-hint[hidden] must remain hidden');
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
  assert.match(
    shortViewportCss,
    /\.codex-card\s+\.codex-stats\s*\{[^}]*grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\);/,
    'short/landscape viewports must keep .codex-stats in a single 5-column row',
  );
  assert.match(
    shortViewportCss,
    /\.codex-card\s+\.codex-head\s*\{[^}]*padding:\s*8px\s+14px;/,
    'short/landscape viewports must reduce .codex-head padding',
  );
  assert.match(css, /\.codex-tabs\.fade-left\s*\{[^}]*--tab-fade-l:/, '.codex-tabs.fade-left must define --tab-fade-l');
  assert.match(css, /\.codex-tabs\.fade-right\s*\{[^}]*--tab-fade-r:/, '.codex-tabs.fade-right must define --tab-fade-r');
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

// 6. Title Controls resets scroll, focuses #titleControls for keyboard scroll, and restores focus on close
{
  const { Menu } = await import('../src/menu.js');
  const origDoc = globalThis.document;
  try {
    const focusCalls = [];
    const attrs = new Map();
    const titleClasses = new Set();
    let fadeSyncs = 0;
    const titleHow = {
      setAttribute(name, value) { attrs.set(name, value); },
      focus(opts) { focusCalls.push({ id: 'titleHow', opts }); },
    };
    const titleClose = {
      focus(opts) { focusCalls.push({ id: 'titleClose', opts }); },
    };
    globalThis.document = {
      getElementById(id) {
        if (id === 'titleHow') return titleHow;
        if (id === 'titleClose') return titleClose;
        return null;
      },
    };
    const fakeMenu = {
      titleEl: {
        scrollTop: 120,
        classList: {
          toggle(name, force) {
            if (force) titleClasses.add(name);
            else titleClasses.delete(name);
          },
        },
      },
      _titleControlsEl: {
        scrollTop: 210,
        focus(opts) { focusCalls.push({ id: 'titleControls', opts }); },
      },
      _syncTitleControlsFade() { fadeSyncs++; },
    };

    Menu.prototype._showTitleControls.call(fakeMenu, true);
    assert.equal(titleClasses.has('show-controls'), true, 'opening title controls adds show-controls class');
    assert.equal(attrs.get('aria-expanded'), true, 'opening title controls sets aria-expanded=true');
    assert.equal(fakeMenu.titleEl.scrollTop, 0, 'opening title controls resets #titleScreen.scrollTop to 0');
    assert.equal(fakeMenu._titleControlsEl.scrollTop, 0, 'opening title controls resets #titleControls.scrollTop to 0');
    assert.deepEqual(
      focusCalls[0],
      { id: 'titleControls', opts: { preventScroll: true } },
      'opening title controls focuses #titleControls scroll region for keyboard scrolling',
    );
    assert.ok(fadeSyncs >= 1, 'opening title controls syncs scroll fades');

    Menu.prototype._showTitleControls.call(fakeMenu, false);
    assert.equal(titleClasses.has('show-controls'), false, 'closing title controls removes show-controls class');
    assert.equal(attrs.get('aria-expanded'), false, 'closing title controls sets aria-expanded=false');
    assert.deepEqual(focusCalls[1], { id: 'titleHow', opts: undefined }, 'closing title controls restores focus to #titleHow');
  } finally {
    globalThis.document = origDoc;
  }
}

// 7. Codex tab scroller shares fade/stepper/progress/focus-recovery and reduced-motion stepping
{
  const { UI } = await import('../src/ui.js');
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const origMatchMedia = globalThis.matchMedia;
  try {
    const events = [];
    const makeBtn = (id, { hidden = false, rect = { left: 0, right: 80, top: 0, bottom: 32, width: 80, height: 32 } } = {}) => {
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
      };
      return btn;
    };

    const tabsRect = { left: 32, right: 320, top: 140, bottom: 176, width: 288, height: 36 };
    let scrollLeft = 0;
    const missionsTab = makeBtn('codexTabMissions', {
      rect: () => ({ left: 32 - scrollLeft, right: 120 - scrollLeft, top: 140, bottom: 176, width: 88, height: 36 }),
    });
    const toysTab = makeBtn('codexTabToys', {
      rect: () => ({ left: 480 - scrollLeft, right: 608 - scrollLeft, top: 140, bottom: 176, width: 128, height: 36 }),
    });
    const allTabs = [missionsTab, toysTab];
    const prevBtn = makeBtn('codexTabPrev', { hidden: true, rect: { left: 4, right: 30, top: 144, bottom: 170, width: 26, height: 26 } });
    const nextBtn = makeBtn('codexTabNext', { hidden: true, rect: { left: 324, right: 350, top: 144, bottom: 170, width: 26, height: 26 } });
    const closeBtn = makeBtn('codexClose', { rect: { left: 300, right: 356, top: 16, bottom: 48, width: 56, height: 32 } });
    const track = { hidden: true };
    const thumb = { style: { width: '', left: '' } };
    const tabClasses = new Set();
    let smoothCalls = 0;
    const tabs = {
      scrollWidth: 576,
      clientWidth: 288,
      get scrollLeft() { return scrollLeft; },
      set scrollLeft(v) { scrollLeft = v; },
      scrollTo({ left, behavior }) {
        if (behavior === 'smooth') smoothCalls++;
        scrollLeft = left;
      },
      getBoundingClientRect() { return tabsRect; },
      classList: {
        toggle(name, force) {
          if (force) tabClasses.add(name);
          else tabClasses.delete(name);
        },
        has(name) { return tabClasses.has(name); },
      },
      querySelector(sel) {
        if (sel.includes('aria-selected="true"') || sel.includes('.codex-tab.active')) return missionsTab;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '.codex-tab') return allTabs;
        return [];
      },
    };
    const codexModal = {
      hidden: false,
      querySelector(sel) { return sel === '.codex-tabs' ? tabs : missionsTab; },
      focus() { globalThis.document.activeElement = codexModal; },
    };
    const byId = {
      codexTabPrev: prevBtn,
      codexTabNext: nextBtn,
      codexTabsTrack: track,
      codexTabsThumb: thumb,
      codexClose: closeBtn,
    };
    const ui = Object.create(UI.prototype);
    ui.codexModal = codexModal;
    ui.$ = (id) => byId[id] || null;

    globalThis.document = { activeElement: missionsTab };
    globalThis.window = { innerWidth: 390, innerHeight: 844 };
    globalThis.matchMedia = () => ({ matches: false });

    // Initial portrait sync shows right fade, right stepper, and progress track.
    ui._syncCodexTabFades();
    assert.equal(tabClasses.has('fade-left'), false);
    assert.equal(tabClasses.has('fade-right'), true);
    assert.equal(prevBtn.hidden, true);
    assert.equal(nextBtn.hidden, false);
    assert.equal(track.hidden, false);
    assert.equal(thumb.style.width, '50.0%');
    assert.equal(thumb.style.left, '0.0%');

    // Stepping right scrolls smoothly when reduced motion is off, reveals left stepper.
    ui._stepCodexTabScroll(1);
    assert.equal(smoothCalls, 1, 'uses smooth scroll when reduced motion is off');
    assert.ok(scrollLeft > 0, 'scrollLeft advances on step right');
    assert.equal(prevBtn.hidden, false, 'left stepper appears after scrolling right');

    // Stepping to right limit under prefers-reduced-motion uses direct scrollLeft and recovers focus from hiding #codexTabNext.
    globalThis.matchMedia = () => ({ matches: true });
    globalThis.document.activeElement = nextBtn;
    events.length = 0;
    ui._stepCodexTabScroll(1);
    assert.equal(smoothCalls, 1, 'respects prefers-reduced-motion without smooth scrollTo');
    assert.equal(scrollLeft, 288, 'reaches right scroll limit');
    assert.equal(nextBtn.hidden, true, 'right stepper hides at right limit');
    assert.equal(globalThis.document.activeElement, prevBtn, 'focus moves to visible opposite stepper before hiding nextBtn');
    assert.ok(
      events.indexOf('codexTabPrev.focus(true)') < events.indexOf('codexTabNext.hidden=true'),
      `focus must transfer before hiding codexTabNext: ${events.join(', ')}`,
    );
  } finally {
    globalThis.document = origDoc;
    globalThis.window = origWin;
    globalThis.matchMedia = origMatchMedia;
  }
}

// 8. Menu.moveFocus scrolls newly focused items into view with block: 'nearest'
{
  const { Menu } = await import('../src/menu.js');
  const origDoc = globalThis.document;
  try {
    const events = [];
    const makeItem = (id, { withScroll = true } = {}) => {
      const item = {
        id,
        hidden: false,
        disabled: false,
        offsetParent: {},
        focus(opts) {
          globalThis.document.activeElement = item;
          events.push({ type: 'focus', id, opts });
        },
      };
      if (withScroll) {
        item.scrollIntoView = (opts) => events.push({ type: 'scrollIntoView', id, opts });
      }
      return item;
    };
    const resume = makeItem('pauseResume');
    const settings = makeItem('pauseSettings');
    const quit = makeItem('pauseTitle', { withScroll: false });
    const pauseEl = {
      hidden: false,
      querySelectorAll: () => [resume, settings, quit],
    };
    const fakeMenu = Object.create(Menu.prototype);
    fakeMenu.titleEl = { hidden: true };
    fakeMenu.pauseEl = pauseEl;
    globalThis.document = { activeElement: resume };

    fakeMenu.moveFocus(1);
    assert.equal(globalThis.document.activeElement, settings, 'moveFocus advances focus to the next menu item');
    assert.deepEqual(events, [
      { type: 'focus', id: 'pauseSettings', opts: { preventScroll: true } },
      { type: 'scrollIntoView', id: 'pauseSettings', opts: { block: 'nearest' } },
    ], 'moveFocus focuses with preventScroll and calls scrollIntoView({ block: "nearest" })');

    events.length = 0;
    fakeMenu.moveFocus(1);
    assert.equal(globalThis.document.activeElement, quit, 'moveFocus tolerates items without scrollIntoView');
    assert.deepEqual(events, [
      { type: 'focus', id: 'pauseTitle', opts: { preventScroll: true } },
    ]);
  } finally {
    globalThis.document = origDoc;
  }
}

// 9. Focused Pause Controls and Title Controls page directly in desktop and short-viewport layouts.
{
  const { Menu } = await import('../src/menu.js');
  const origStyle = globalThis.getComputedStyle;
  try {
    let overflowY = 'auto';
    globalThis.getComputedStyle = () => ({ overflowY });
    const table = fakeScrollable({ scrollHeight: 920, clientHeight: 540 });
    const pause = { ...fakeScrollable({ scrollHeight: 960, clientHeight: 400 }), hidden: false };
    const menu = Object.assign(Object.create(Menu.prototype), { _pauseControlsEl: table, pauseEl: pause });
    const send = (key, extra = {}) => {
      let prevented = false;
      menu._handlePauseControlsKeydown({
        target: table, key,
        preventDefault() { prevented = true; },
        ...extra,
      });
      return prevented;
    };
    assert.equal(send('ArrowDown'), true);
    assert.equal(table.scrollTop, 40);
    assert.equal(send('PageDown'), true);
    assert.equal(table.scrollTop, 380, 'clamped to bottom of inner table');
    assert.equal(pause.scrollTop, 0, 'inner-table scroll keeps outer dialog still');
    assert.equal(send('PageUp'), true);
    assert.equal(table.scrollTop, 0);
    assert.equal(send('End'), true);
    assert.equal(table.scrollTop, 380);
    assert.equal(send('Home'), true);
    assert.equal(table.scrollTop, 0);
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey', 'defaultPrevented']) {
      assert.equal(send('PageDown', { [modifier]: true }), false);
    }
    assert.equal(send('Tab'), false);
    assert.equal(send('Escape'), false);
    assert.equal(send('PageDown', { target: {} }), false, 'leave child controls alone');
    pause.hidden = true;
    assert.equal(send('PageDown'), false, 'hidden pause dialog cannot consume a key');
    pause.hidden = false;
    assert.equal(table.scrollTop, 0);

    // A landscape/zoomed viewport scrolls the outer dialog instead of the table.
    overflowY = 'visible';
    table.clientHeight = table.scrollHeight;
    assert.equal(send('ArrowDown'), true);
    assert.equal(pause.scrollTop, 40);
    assert.equal(send('PageDown'), true);
    assert.equal(pause.scrollTop, 400);
    assert.equal(send('PageUp'), true);
    assert.equal(pause.scrollTop, 40);
    assert.equal(send('ArrowUp'), true);
    assert.equal(pause.scrollTop, 0);
    assert.equal(send('End'), true);
    assert.equal(pause.scrollTop, 560);
    assert.equal(send('Home'), true);
    assert.equal(pause.scrollTop, 0);
    assert.equal(table.scrollTop, 0, 'outer-dialog scroll leaves the table still');
    pause.clientHeight = pause.scrollHeight;
    assert.equal(send('PageDown'), false, 'non-overflowing dialogs leave native input alone');

    // Title Controls uses the same deterministic scroll handler scoped to visible show-controls state.
    overflowY = 'auto';
    const titleClasses = new Set(['show-controls']);
    const titleTable = fakeScrollable({ scrollHeight: 900, clientHeight: 500 });
    const titleSheet = {
      ...fakeScrollable({ scrollHeight: 900, clientHeight: 400 }),
      hidden: false,
      classList: { contains: (c) => titleClasses.has(c) },
    };
    const titleMenu = Object.assign(Object.create(Menu.prototype), { _titleControlsEl: titleTable, titleEl: titleSheet });
    const sendTitle = (key, extra = {}) => {
      let prevented = false;
      titleMenu._handleTitleControlsKeydown({
        target: titleTable, key,
        preventDefault() { prevented = true; },
        ...extra,
      });
      return prevented;
    };
    assert.equal(sendTitle('ArrowDown'), true);
    assert.equal(titleTable.scrollTop, 40);
    assert.equal(sendTitle('PageDown'), true);
    assert.equal(titleTable.scrollTop, 400, 'clamped to bottom of #titleControls');
    assert.equal(titleSheet.scrollTop, 0, 'inner #titleControls scroll keeps #titleScreen still');
    assert.equal(sendTitle('Home'), true);
    assert.equal(titleTable.scrollTop, 0);
    titleClasses.delete('show-controls');
    assert.equal(sendTitle('PageDown'), false, 'closed Title Controls cannot consume a key');
    assert.equal(titleTable.scrollTop, 0);
    assert.equal(titleSheet.scrollTop, 0);
    titleClasses.add('show-controls');
    titleSheet.hidden = true;
    assert.equal(sendTitle('PageDown'), false, 'hidden title screen cannot consume a key');
    titleSheet.hidden = false;
    overflowY = 'visible';
    assert.equal(sendTitle('PageDown'), true, 'overflow-visible #titleControls falls back to #titleScreen');
    assert.equal(titleTable.scrollTop, 0);
    assert.equal(titleSheet.scrollTop, 360);
    assert.equal(sendTitle('End'), true);
    assert.equal(titleSheet.scrollTop, 500, 'clamped to exact max scroll of #titleScreen');
  } finally {
    globalThis.getComputedStyle = origStyle;
  }
}

console.log('modalScrollCues: scroll fades, tab steppers, focus preservation, mobile SP badges, bounded pause card, and full-viewport modal backdrop verified');
