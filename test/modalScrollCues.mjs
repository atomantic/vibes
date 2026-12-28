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

// 4. _syncHubTabFades transfers focus before hiding a focused stepper button
{
  const { UI } = await import('../src/ui.js');
  const origDoc = globalThis.document;
  try {
    const events = [];
    const makeBtn = (id, { hidden = false, selected = false } = {}) => {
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
        focus(opts) {
          if (_hidden) throw new Error(`focused hidden element ${id}`);
          globalThis.document.activeElement = btn;
          events.push(`${id}.focus(${Boolean(opts?.preventScroll)})`);
        },
        selected,
      };
      return btn;
    };

    const selectedTab = makeBtn('hubTabSkills', { selected: true });
    const prevBtn = makeBtn('hubTabPrev', { hidden: true });
    const nextBtn = makeBtn('hubTabNext', { hidden: false });
    const closeBtn = makeBtn('panelClose');
    const track = { hidden: false };
    const thumb = { style: { width: '', left: '' } };
    const tabClasses = new Set();
    const tabs = {
      scrollWidth: 640,
      clientWidth: 320,
      scrollLeft: 320, // at right limit -> canRight = false, canLeft = true
      classList: {
        toggle(name, force) {
          if (force) tabClasses.add(name);
          else tabClasses.delete(name);
        },
      },
      querySelector(sel) {
        if (sel.includes('aria-selected="true"') || sel.includes('.hub-tab.active')) return selectedTab;
        return null;
      },
    };
    const panel = {
      hidden: false,
      querySelector(sel) { return sel === '.hub-tabs' ? tabs : null; },
      focus() { globalThis.document.activeElement = panel; },
    };
    const byId = { hubTabPrev: prevBtn, hubTabNext: nextBtn, hubTabsTrack: track, hubTabsThumb: thumb, panelClose: closeBtn };
    const fakeUi = { panel, $(id) { return byId[id] || null; } };

    // Reaching right limit while #hubTabNext has focus moves focus to selected tab BEFORE hiding #hubTabNext.
    globalThis.document = { activeElement: nextBtn };
    UI.prototype._syncHubTabFades.call(fakeUi);
    assert.equal(globalThis.document.activeElement, selectedTab, 'focus moves to selected tab before hiding next stepper');
    assert.equal(nextBtn.hidden, true, 'next stepper is hidden at right limit');
    assert.equal(prevBtn.hidden, false, 'prev stepper is visible at right limit');
    assert.ok(
      events.indexOf('hubTabSkills.focus(true)') < events.indexOf('hubTabNext.hidden=true'),
      `focus must transfer before hiding nextBtn: ${events.join(', ')}`,
    );

    // Reaching left limit while #hubTabPrev has focus moves focus to selected tab BEFORE hiding #hubTabPrev.
    events.length = 0;
    tabs.scrollLeft = 0;
    globalThis.document = { activeElement: prevBtn };
    UI.prototype._syncHubTabFades.call(fakeUi);
    assert.equal(globalThis.document.activeElement, selectedTab, 'focus moves to selected tab before hiding prev stepper');
    assert.equal(prevBtn.hidden, true, 'prev stepper is hidden at left limit');
    assert.equal(nextBtn.hidden, false, 'next stepper is visible at left limit');
    assert.ok(
      events.indexOf('hubTabSkills.focus(true)') < events.indexOf('hubTabPrev.hidden=true'),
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

console.log('modalScrollCues: scroll fades, tab steppers, focus preservation, mobile SP badges, bounded pause card, and full-viewport modal backdrop verified');
