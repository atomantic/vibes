// Unit tests for modal scroll cues, Command Hub tab steppers, mobile SP badges,
// bounded pause card, and full-viewport .codex-modal backdrop.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { syncScrollFade } from '../src/focusTrap.js';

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

console.log('modalScrollCues: scroll fades, tab steppers, mobile SP badges, bounded pause card, and full-viewport modal backdrop verified');
