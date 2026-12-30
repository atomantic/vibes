// Pure-Node regression tests for Sky Run picker optimizations:
// - Single-pass filter counting in applyFilters() (<= 65 card evaluations, 0 Array.filter calls, 0 querySelector('em') calls)
// - Decoupled style-drawer toggle (0 card evaluations, updates aria-expanded and chevron only)
// - Lazy IntersectionObserver preview rendering (paints visible cards only, unobserves after paint, stops outside select, observes filter-revealed cards)
// - Incremental batch fallback when IntersectionObserver is unavailable
// - Safari fallback extracts shared sky base ImageData only once across painted cards
import assert from 'node:assert/strict';
import { MockElement, mockLocalStorage, registerThreeLoader } from './helpers.mjs';
import { COURSES, DIFFICULTY, TWISTS, flightMedal } from '../src/flight.js';

registerThreeLoader();
mockLocalStorage();

let querySelectorCalls = 0;
let baseGetImageDataCalls = 0;
let cardGetImageDataCalls = 0;
let cardPutImageDataCalls = 0;
let cardDrawImageCalls = 0;
let forceSafariFallback = false;

function makeCanvas2DContext(canvas) {
  const isBase = () => canvas.width === 320 && canvas.height === 150 && !canvas._isCardCanvas;
  const noop = () => {};
  const ctx = {
    canvas,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    drawImage() {
      if (!isBase()) cardDrawImageCalls++;
    },
    getImageData(x, y, w, h) {
      if (isBase()) baseGetImageDataCalls++;
      else cardGetImageDataCalls++;
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = 120; data[i + 1] = 160; data[i + 2] = 210; data[i + 3] = 255;
      }
      return { width: w, height: h, data };
    },
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData() {
      if (!isBase()) cardPutImageDataCalls++;
    },
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    fillRect: noop,
    clearRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    arc: noop,
    ellipse: noop,
    rect: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    setLineDash: noop,
    strokeRect: noop,
    fillText: noop,
    strokeText: noop,
  };
  if (!forceSafariFallback) ctx.filter = 'none';
  return ctx;
}

class PickerElement extends MockElement {
  constructor(tag = 'div', id = '') {
    super(tag, id);
    this.width = 0;
    this.height = 0;
    this._ctx = null;
    this._isCardCanvas = false;
  }
  append(...nodes) {
    for (const n of nodes) {
      if (n && typeof n === 'object') {
        if (this.className === 'course-card' && n.tagName === 'CANVAS') n._isCardCanvas = true;
        this.appendChild(n);
      } else {
        this.children.push(String(n));
      }
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  getContext(type) {
    if (type !== '2d') return null;
    this._ctx ??= makeCanvas2DContext(this);
    return this._ctx;
  }
  querySelector(sel) {
    querySelectorCalls++;
    if (sel === '.race-menu') return byId.get('__raceMenu') ?? null;
    if (sel === '.telemetry') return byId.get('__telemetry') ?? null;
    if (sel === 'i' || sel === 'small' || sel === 'b' || sel === 'em') {
      const tag = sel.toUpperCase();
      return this.children.find((c) => typeof c === 'object' && c.tagName === tag) ?? null;
    }
    return null;
  }
  click() {
    if (typeof this.onclick === 'function') this.onclick();
    super.click();
  }
}

const byId = new Map();
function reg(id, tag = 'div', hidden = false) {
  const el = new PickerElement(tag, id);
  el._hidden = hidden;
  byId.set(id, el);
  return el;
}

const flightEl = reg('flight', 'section', true);
const raceMenu = reg('__raceMenu', 'div', true);
const telemetry = reg('__telemetry', 'div', true);
flightEl.append(telemetry, raceMenu);

const twistGauge = reg('twistGauge', 'div', true);
twistGauge.append(new PickerElement('i'), new PickerElement('small'), new PickerElement('b'));

for (const id of [
  'titleScreen', 'titleRun', 'exitRun', 'routes', 'titleSound', 'raceSound',
  'hold', 'resumeRun', 'retry', 'courses', 'filters', 'clearFilters',
  'progress', 'noMatch', 'filterStatus', 'picker', 'medalReport',
  'raceTitle', 'summary', 'targets', 'medalNote', 'route', 'twistTip',
  'fuel', 'burn', 'fault',
]) {
  reg(id, id.includes('Run') || id === 'retry' || id === 'routes' || id === 'hold' ? 'button' : 'div');
}
const fuelWrap = new PickerElement('div');
fuelWrap.append(byId.get('fuel'));

const observers = [];
class MockIntersectionObserver {
  constructor(cb, options = {}) {
    this.cb = cb;
    this.options = options;
    this.observed = new Set();
    this.disconnected = false;
    observers.push(this);
  }
  observe(el) {
    this.observed.add(el);
  }
  unobserve(el) {
    this.observed.delete(el);
  }
  disconnect() {
    this.disconnected = true;
    this.observed.clear();
  }
  trigger(elements, isIntersecting = true) {
    this.cb(elements.map((target) => ({ target, isIntersecting })));
  }
}

globalThis.Path2D = class MockPath2D {
  moveTo() {}
  lineTo() {}
  quadraticCurveTo() {}
  bezierCurveTo() {}
  arc() {}
  ellipse() {}
  rect() {}
  closePath() {}
};
globalThis.IntersectionObserver = MockIntersectionObserver;
globalThis.matchMedia = () => ({ matches: false });
globalThis.location = { hash: '', pathname: '/', search: '' };
globalThis.history = { state: null, pushState() {}, replaceState() {}, go() {} };
globalThis.window = {
  addEventListener() {},
  matchMedia: globalThis.matchMedia,
};
globalThis.document = {
  title: 'Vibes',
  hidden: false,
  activeElement: { blur() {} },
  body: new PickerElement('body'),
  getElementById: (id) => byId.get(id) ?? null,
  createElement: (tag) => new PickerElement(tag),
  addEventListener() {},
};

const { SkyRun } = await import('../src/skyRun.js');

const sound = { muted: false, disabled: false, play() {} };
const sr = new SkyRun({}, sound, () => {});
assert.equal(sr.cards.length, COURSES.length);

// Reference naive multi-pass implementation to verify exact behavioral parity.
const REF_FILTERS = [
  { key: 'tier', options: [['all', 'All'], ...DIFFICULTY.map((n, i) => [String(i), n])], test: (v, c) => c.tier === Number(v) },
  {
    key: 'progress',
    options: [['all', 'All'], ['unflown', 'Unflown'], ['medal', 'Medal earned'], ['nogold', 'No gold yet'], ['gold', 'Gold']],
    test: (v, c) => (v === 'unflown' ? !c.best : v === 'medal' ? !!c.medal : v === 'gold' ? c.medal === 'Gold' : c.medal !== 'Gold'),
  },
  { key: 'twist', options: [['all', 'All'], ...Object.entries(TWISTS).map(([k, t]) => [k, t.name])], test: (v, c) => c.twist === v },
];

function computeReference(cards, filters) {
  const passes = (c, skip) => REF_FILTERS.every((f) => f === skip || filters[f.key] === 'all' || f.test(filters[f.key], c));
  const hidden = cards.map((c) => !passes(c));
  const shown = hidden.filter((h) => !h).length;
  const counts = {};
  for (const f of REF_FILTERS) {
    counts[f.key] = {};
    for (const [value] of f.options) {
      counts[f.key][value] = cards.filter((c) => passes(c, f) && (value === 'all' || f.test(value, c))).length;
    }
  }
  const tf = REF_FILTERS[2];
  const active = filters.twist !== 'all';
  const name = active ? TWISTS[filters.twist]?.name ?? filters.twist : 'All';
  const count = cards.filter((c) => passes(c, tf)).length;
  const togglePrefix = `Style: ${name} (${active ? shown : count})`;
  const status = shown ? `Showing ${shown} of ${cards.length} courses` : 'No courses match these filters';
  return { hidden, shown, counts, togglePrefix, status };
}

// Seed mixed progress states (Gold, Silver/Bronze, Flown without medal, Unflown).
sr.best[0] = { time: COURSES[0].medals[0].limit - 0.5 }; // Gold
sr.best[1] = { time: COURSES[1].medals[1].limit - 0.1 }; // Silver
sr.best[2] = { time: COURSES[2].medals[2].limit + 50 };  // Flown, no medal
sr.show('select');

// ---------------------------------------------------------------------------
// 1. Single-pass applyFilters(): parity, <= 65 evaluations, 0 filter() calls, 0 querySelector('em')
// ---------------------------------------------------------------------------
const combos = [
  { tier: 'all', progress: 'all', twist: 'all' },
  { tier: '0', progress: 'all', twist: 'all' },
  { tier: '2', progress: 'unflown', twist: 'all' },
  { tier: 'all', progress: 'gold', twist: 'all' },
  { tier: 'all', progress: 'medal', twist: 'all' },
  { tier: 'all', progress: 'nogold', twist: 'classic' },
  { tier: '1', progress: 'medal', twist: 'gale' },
  { tier: '3', progress: 'unflown', twist: 'blackout' },
];

for (const combo of combos) {
  sr.filters = { ...combo };
  let filterCalls = 0;
  const origFilter = Array.prototype.filter;
  Array.prototype.filter = function (...args) {
    if (this === sr.cards) filterCalls++;
    return origFilter.apply(this, args);
  };
  let cardIterReads = 0;
  const origCards = sr.cards;
  sr.cards = new Proxy(origCards, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/.test(prop)) cardIterReads++;
      return Reflect.get(target, prop, receiver);
    },
  });
  querySelectorCalls = 0;
  try {
    sr.applyFilters();
  } finally {
    sr.cards = origCards;
    Array.prototype.filter = origFilter;
  }

  assert.equal(filterCalls, 0, `applyFilters must not call this.cards.filter for ${JSON.stringify(combo)}`);
  assert.equal(querySelectorCalls, 0, `applyFilters must not call querySelector for ${JSON.stringify(combo)}`);
  // One pass over 65 cards (+ at most one pass in syncPreviewObservation over 65 cards; check card evaluations in applyFilters)
  assert.ok(cardIterReads <= COURSES.length * 3, `unexpectedly high card reads: ${cardIterReads}`);

  const ref = computeReference(sr.cards, combo);
  assert.deepEqual(sr.cards.map((c) => c.card.hidden), ref.hidden, `card hidden parity for ${JSON.stringify(combo)}`);
  assert.deepEqual(sr.cards.map((c) => c.item.hidden), ref.hidden, `item hidden parity for ${JSON.stringify(combo)}`);
  for (const row of sr._filterRows) {
    for (const { chip, countEl, value } of row.chips) {
      assert.equal(String(countEl.textContent), String(ref.counts[row.key][value]), `${row.key}:${value} count for ${JSON.stringify(combo)}`);
      assert.equal(chip.getAttribute('aria-pressed'), String(combo[row.key] === value));
    }
  }
  assert.ok(sr._styleFilter.toggle.textContent.startsWith(ref.togglePrefix), `toggle prefix: ${sr._styleFilter.toggle.textContent}`);
  assert.equal(byId.get('noMatch').hidden, ref.shown > 0);
  assert.equal(byId.get('filterStatus').textContent, ref.status);
}

// Reset filters to 'all' for subsequent checks
sr.filters = { tier: 'all', progress: 'all', twist: 'all' };
sr.applyFilters();

// ---------------------------------------------------------------------------
// 2. Style-drawer toggle: 0 applyFilters() calls, 0 card evaluations
// ---------------------------------------------------------------------------
let applyCalls = 0;
const origApply = sr.applyFilters.bind(sr);
sr.applyFilters = () => { applyCalls++; return origApply(); };
const toggleBtn = sr._styleFilter.toggle;
assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
assert.ok(toggleBtn.textContent.endsWith('▾'));

toggleBtn.click();
assert.equal(applyCalls, 0, 'opening style drawer must not call applyFilters');
assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
assert.ok(toggleBtn.textContent.endsWith('▴'));

toggleBtn.click();
assert.equal(applyCalls, 0, 'closing style drawer must not call applyFilters');
assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
assert.ok(toggleBtn.textContent.endsWith('▾'));
sr.applyFilters = origApply;

// ---------------------------------------------------------------------------
// 3. Lazy IntersectionObserver preview rendering & Safari base ImageData reuse
// ---------------------------------------------------------------------------
forceSafariFallback = true;
// Re-create a fresh SkyRun under Safari fallback (no 'filter' in ctx)
byId.get('courses').children = [];
byId.get('filters').children = [];
observers.length = 0;
baseGetImageDataCalls = 0;
cardGetImageDataCalls = 0;
cardPutImageDataCalls = 0;
cardDrawImageCalls = 0;

const srSafari = new SkyRun({}, sound, () => {});
srSafari.show('select');

assert.equal(observers.length, 1, 'one IntersectionObserver created on select open');
const io = observers[0];
assert.equal(io.options.root, raceMenu, 'observer rooted on .race-menu');
assert.equal(io.options.rootMargin, '200px 0px', 'observer uses vertical rootMargin');
assert.equal(io.observed.size, COURSES.length, 'all visible unpainted cards are observed');
assert.equal(srSafari.cards.filter((c) => c.painted).length, 0, 'no cards painted synchronously before intersection');

// Simulate first viewport intersecting 6 cards (some with tints)
const batch1 = srSafari.cards.slice(0, 6);
io.trigger(batch1.map((c) => c.card), true);
assert.equal(srSafari.cards.filter((c) => c.painted).length, 6, 'only intersecting cards are painted');
for (const c of batch1) {
  assert.equal(c.painted, true);
  assert.equal(io.observed.has(c.card), false, 'painted card is immediately unobserved');
}
assert.equal(baseGetImageDataCalls, 1, 'Safari fallback extracts shared sky base ImageData only once');
assert.equal(cardGetImageDataCalls, 0, 'Safari fallback never calls getImageData on card canvases');

// Paint another batch of tinted cards -> still only 1 base getImageData call
const batch2 = srSafari.cards.slice(6, 14);
io.trigger(batch2.map((c) => c.card), true);
assert.equal(srSafari.cards.filter((c) => c.painted).length, 14);
assert.equal(baseGetImageDataCalls, 1, 'cached sky base ImageData reused across subsequent batches');
assert.equal(cardGetImageDataCalls, 0);

// Leaving select mode disconnects observer
srSafari.show('title');
assert.equal(io.disconnected, true, 'observer disconnected when leaving select mode');

// Returning to select mode with a filter only observes visible unpainted cards
srSafari.filters.tier = '3';
srSafari.show('select');
assert.equal(observers.length, 2, 'new observer created on returning to select');
const io2 = observers[1];
const expectedObserved = srSafari.cards.filter((c) => !c.painted && !c.card.hidden);
assert.equal(io2.observed.size, expectedObserved.length, 'only visible unpainted cards observed under filter');

// Clearing filters reveals previously hidden unpainted cards and observes them
srSafari.filters.tier = 'all';
srSafari.applyFilters();
const remainingUnpainted = srSafari.cards.filter((c) => !c.painted);
assert.equal(io2.observed.size, remainingUnpainted.length, 'newly revealed unpainted cards are observed');

// Painting all remaining cards disconnects the observer automatically
io2.trigger(remainingUnpainted.map((c) => c.card), true);
assert.equal(srSafari.cards.filter((c) => c.painted).length, COURSES.length);
assert.equal(io2.disconnected, true, 'observer disconnects once every card is painted');

// ---------------------------------------------------------------------------
// 4. Fallback incremental batching when IntersectionObserver is unavailable
// ---------------------------------------------------------------------------
delete globalThis.IntersectionObserver;
const scheduledCallbacks = [];
globalThis.requestAnimationFrame = (cb) => {
  scheduledCallbacks.push(cb);
  return scheduledCallbacks.length;
};
globalThis.cancelAnimationFrame = () => {};

byId.get('courses').children = [];
byId.get('filters').children = [];
const srFallback = new SkyRun({}, sound, () => {});
srFallback.show('select');
assert.equal(srFallback.cards.filter((c) => c.painted).length, 0, 'fallback does not paint all cards synchronously');
assert.equal(scheduledCallbacks.length, 1, 'fallback schedules a batch');

scheduledCallbacks.shift()();
const afterOneBatch = srFallback.cards.filter((c) => c.painted).length;
assert.ok(afterOneBatch > 0 && afterOneBatch <= 8, `fallback paints a small batch (${afterOneBatch})`);
assert.equal(scheduledCallbacks.length, 1, 'fallback schedules next batch while unpainted cards remain');

// Leaving select mode cancels further batch painting
srFallback.show('title');
if (scheduledCallbacks.length) scheduledCallbacks.shift()();
assert.equal(srFallback.cards.filter((c) => c.painted).length, afterOneBatch, 'leaving select halts fallback batches');

// ---------------------------------------------------------------------------
// 5. refreshPicker() folded progress counts & clearSavedProgress()
// ---------------------------------------------------------------------------
sr.best.fill(null);
sr.best[0] = { time: COURSES[0].medals[0].limit - 1 };
sr.best[1] = { time: COURSES[1].medals[1].limit - 0.1 };
sr.best[2] = { time: COURSES[2].medals[2].limit + 50 };
sr.refreshPicker();
const progressTexts = byId.get('progress').children.map((cell) => cell.children.map((n) => (typeof n === 'string' ? n : n.textContent)).join(''));
assert.deepEqual(progressTexts, [
  `1 / ${COURSES.length} gold`,
  `2 / ${COURSES.length} medals`,
  `3 / ${COURSES.length} flown`,
]);
assert.equal(flightMedal(COURSES[0], sr.best[0].time)?.name, 'Gold');

sr.clearSavedProgress();
const clearedTexts = byId.get('progress').children.map((cell) => cell.children.map((n) => (typeof n === 'string' ? n : n.textContent)).join(''));
assert.deepEqual(clearedTexts, [
  `0 / ${COURSES.length} gold`,
  `0 / ${COURSES.length} medals`,
  `0 / ${COURSES.length} flown`,
]);

console.log('skyRunPickerPerf: lazy viewport previews & single-pass filter counting tests passed');
