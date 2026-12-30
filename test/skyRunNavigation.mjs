// Pure-Node regression tests for Sky Run menu focus, back navigation, and #burn CSS:
// - Explicit default focus targets in show() for select, paused (#resumeRun), and finish (#retry)
//   in both standalone and station arcade (openFromStation) modes, avoiding #arcadeStepAway
// - Fallback to focusStep(1) when the explicit target button is hidden
// - Shared back() helper routed from both Escape and gamepad B (race -> paused -> race,
//   finish -> select, select with open #styleDrawer -> close drawer + focus toggle,
//   select with closed #styleDrawer -> title)
// - Static CSS contract: #burn hidden by default and displayed under @media (pointer: coarse)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MockElement, mockLocalStorage, registerThreeLoader } from './helpers.mjs';
import { COURSES } from '../src/flight.js';

registerThreeLoader();
mockLocalStorage();

class NavElement extends MockElement {
  constructor(tag = 'div', id = '') {
    super(tag, id);
    this.width = 0;
    this.height = 0;
  }
  get offsetParent() {
    let cur = this;
    while (cur) {
      if (cur._hidden) return null;
      cur = cur.parent;
    }
    return document.body;
  }
  append(...nodes) {
    for (const n of nodes) {
      if (n && typeof n === 'object') this.appendChild(n);
      else this.children.push(String(n));
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  blur() {
    if (document.activeElement === this) document.activeElement = document.body;
  }
  getContext(type) {
    if (type !== '2d') return null;
    const noop = () => {};
    return {
      fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
      fillRect: noop, clearRect: noop, beginPath: noop, closePath: noop,
      moveTo: noop, lineTo: noop, quadraticCurveTo: noop, bezierCurveTo: noop,
      arc: noop, ellipse: noop, rect: noop, fill: noop, stroke: noop,
      clip: noop, save: noop, restore: noop, translate: noop, rotate: noop, scale: noop,
    };
  }
  click() {
    if (typeof this.onclick === 'function') this.onclick();
    super.click();
  }
  querySelector(sel) {
    if (sel === '.race-menu') return byId.get('__raceMenu') ?? null;
    if (sel === '.telemetry') return byId.get('__telemetry') ?? null;
    if (sel === 'i' || sel === 'small' || sel === 'b' || sel === 'em') {
      const tag = sel.toUpperCase();
      return this.children.find((c) => typeof c === 'object' && c.tagName === tag) ?? null;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const wantTag = sel.toUpperCase();
    const walk = (node) => {
      for (const c of node.children) {
        if (!c || typeof c !== 'object') continue;
        if (sel === 'button' && c.tagName === wantTag) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
}

const byId = new Map();
function reg(id, tag = 'div', hidden = false) {
  const el = new NavElement(tag, id);
  el._hidden = hidden;
  byId.set(id, el);
  return el;
}

const bodyEl = new NavElement('body');
const flightEl = reg('flight', 'section', true);
const telemetry = reg('__telemetry', 'div', true);
const raceMenu = reg('__raceMenu', 'div', true);
flightEl.append(telemetry, raceMenu);
bodyEl.append(flightEl);

const arcadeBar = reg('arcadeConsoleBar', 'div', true);
const arcadeTitle = reg('arcadeConsoleTitle', 'span', false);
const arcadeStepAway = reg('arcadeStepAway', 'button', false);
arcadeBar.append(arcadeTitle, arcadeStepAway);

const picker = reg('picker', 'div', true);
const filters = reg('filters', 'div', false);
const courses = reg('courses', 'ul', false);
const noMatch = reg('noMatch', 'p', true);
const clearFilters = reg('clearFilters', 'button', false);
noMatch.append(clearFilters);
picker.append(reg('progress', 'div', false), filters, courses, reg('filterStatus', 'p', false), noMatch);

const medalReport = reg('medalReport', 'div', true);
medalReport.append(reg('targets', 'div', false), reg('medalNote', 'div', false));

const resumeRun = reg('resumeRun', 'button', true);
const retry = reg('retry', 'button', true);
const routes = reg('routes', 'button', true);
const exitRun = reg('exitRun', 'button', false);
const raceSound = reg('raceSound', 'button', false);

// Match index.html DOM order: #arcadeConsoleBar (#arcadeStepAway) precedes #resumeRun, #retry, #routes.
raceMenu.append(
  arcadeBar,
  reg('raceTitle', 'h2', false),
  reg('summary', 'div', false),
  medalReport,
  picker,
  resumeRun,
  retry,
  routes,
  exitRun,
  raceSound,
);

const twistGauge = reg('twistGauge', 'div', true);
twistGauge.append(new NavElement('i'), new NavElement('small'), new NavElement('b'));
const fuelWrap = new NavElement('div');
fuelWrap.append(reg('fuel', 'div', false));
telemetry.append(
  reg('route', 'small', false),
  reg('clock', 'strong', false),
  reg('medalPace', 'small', false),
  reg('gates', 'strong', false),
  reg('nextGate', 'small', false),
  reg('hold', 'button', false),
  reg('velocity', 'strong', false),
  fuelWrap,
  reg('burn', 'button', false),
  twistGauge,
  reg('cue', 'div', false),
  reg('twistTip', 'div', false),
  reg('bearing', 'div', false),
);

reg('titleScreen', 'div', false);
reg('titleRun', 'button', false);
reg('titleSound', 'button', false);
reg('fault', 'div', true);

const winListeners = new Map();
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
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.matchMedia = () => ({ matches: false });
globalThis.location = { hash: '', pathname: '/', search: '' };
globalThis.history = { state: null, pushState() {}, replaceState() {}, go() {} };
globalThis.performance = globalThis.performance ?? { now: () => Date.now() };
globalThis.window = {
  addEventListener(type, fn) {
    if (!winListeners.has(type)) winListeners.set(type, []);
    winListeners.get(type).push(fn);
  },
  matchMedia: globalThis.matchMedia,
};
globalThis.document = {
  title: 'Vibes',
  hidden: false,
  activeElement: bodyEl,
  body: bodyEl,
  getElementById: (id) => {
    if (byId.has(id)) return byId.get(id);
    if (id === 'styleDrawer') return sr?._styleFilter?.drawer ?? null;
    return null;
  },
  createElement: (tag) => new NavElement(tag),
  addEventListener() {},
};

const { SkyRun } = await import('../src/skyRun.js');

const sound = { muted: false, disabled: false, play() {} };
const sr = new SkyRun({}, sound, () => {});
sr.syncPreviewObservation = () => {};

function fireEscape() {
  for (const fn of winListeners.get('keydown') ?? []) {
    fn({ code: 'Escape', key: 'Escape', repeat: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {} });
  }
}

function pressGamepad(buttonIndex) {
  sr.gamepad(0, 0, false, (i) => i === buttonIndex, 0);
}

function mockRun(courseIndex = 0, finished = false) {
  const course = COURSES[courseIndex];
  sr.index = courseIndex;
  if (finished) sr.best[courseIndex] = { time: 24.5, samples: [] };
  sr.run = {
    course,
    time: 24.5,
    projectedTime: 24.5,
    finished,
    hits: course.points.length,
    gates: course.points,
    perfect: 2,
    penalty: 0,
    rebated: 0,
    missed: [],
  };
}

let restarted = [];
sr.start = (idx) => {
  restarted.push(idx);
  mockRun(idx, false);
  sr.show('race');
};

// 1. Standalone mode: explicit focus targets on select, paused, finish
sr.show('select');
assert.equal(document.activeElement, sr.cards[0].card, 'select focuses first visible course card');

mockRun(0, false);
sr.show('race');
fireEscape();
assert.equal(sr.mode, 'paused', 'Escape on race pauses');
assert.equal(document.activeElement, resumeRun, 'standalone paused focuses #resumeRun');

fireEscape();
assert.equal(sr.mode, 'race', 'Escape on paused resumes');

mockRun(0, true);
sr.show('finish');
assert.equal(document.activeElement, retry, 'standalone finish focuses #retry');

// 2. Station arcade mode: #arcadeStepAway is first in DOM, yet paused focuses #resumeRun and finish focuses #retry
let stationExits = 0;
sr.openFromStation({ locationName: 'Kestrel Bay', onExit: () => { stationExits++; } });
assert.equal(sr.inStation, true);
assert.equal(arcadeBar.hidden, false);
assert.equal(sr.focusable()[0], arcadeStepAway, '#arcadeStepAway remains first focusable button in DOM order');
assert.equal(document.activeElement, sr.cards[0].card, 'station select focuses course card, not #arcadeStepAway');

mockRun(1, false);
sr.show('race');
fireEscape();
assert.equal(sr.mode, 'paused');
assert.equal(document.activeElement, resumeRun, 'station paused focuses #resumeRun instead of #arcadeStepAway');
pressGamepad(0); // Gamepad A confirms active element
assert.equal(sr.mode, 'race', 'gamepad A on station paused resumes race');
assert.equal(stationExits, 0, 'resuming must not exit station cabinet');

mockRun(1, true);
sr.show('finish');
assert.equal(document.activeElement, retry, 'station finish focuses #retry instead of #arcadeStepAway');
restarted = [];
pressGamepad(0); // Gamepad A confirms active element
assert.equal(sr.mode, 'race', 'gamepad A on station finish restarts course');
assert.deepEqual(restarted, [1], 'gamepad A restarts current course index');
assert.equal(stationExits, 0, 'restarting must not exit station cabinet');

// 3. Fallback to focusStep(1) only when explicit target is hidden
// When filters hide all course cards on select, show() falls back to focusStep(1).
sr.best.fill(null);
sr.filters.progress = 'gold';
sr.show('select');
assert.equal(document.activeElement.id, 'arcadeStepAway', 'when no visible course card exists, show() falls back to focusStep(1)');
sr.filters.progress = 'all';
sr.show('select');
assert.equal(document.activeElement, sr.cards[1].card, 'restoring filters focuses active course card again');

// 4. Shared back() behavior on finish -> select (both Escape and gamepad B, in station and standalone)
mockRun(1, true);
sr.show('finish');
fireEscape();
assert.equal(sr.mode, 'select', 'Escape on station finish transitions to select');
assert.equal(stationExits, 0, 'Escape on station finish does not exit cabinet');

mockRun(1, true);
sr.show('finish');
pressGamepad(1); // Gamepad B
assert.equal(sr.mode, 'select', 'gamepad B on station finish transitions to select');
assert.equal(stationExits, 0, 'gamepad B on station finish does not exit cabinet');

// 5. #styleDrawer dismiss via Escape and gamepad B on select
const styleToggle = sr._styleFilter.toggle;
const styleDrawer = sr._styleFilter.drawer;
assert.equal(styleDrawer.hidden, true);
styleToggle.click();
assert.equal(styleDrawer.hidden, false);
assert.equal(styleToggle.getAttribute('aria-expanded'), 'true');
assert.ok(styleToggle.textContent.endsWith('▴'), 'open style toggle shows up chevron');

fireEscape();
assert.equal(sr.mode, 'select', 'Escape with open #styleDrawer stays on select');
assert.equal(styleDrawer.hidden, true, 'Escape hides #styleDrawer');
assert.equal(styleToggle.getAttribute('aria-expanded'), 'false', 'Escape sets aria-expanded="false"');
assert.ok(styleToggle.textContent.endsWith('▾'), 'Escape refreshes toggle label chevron');
assert.equal(document.activeElement, styleToggle, 'Escape focuses style toggle button');

styleToggle.click();
assert.equal(styleDrawer.hidden, false);
pressGamepad(1); // Gamepad B
assert.equal(sr.mode, 'select', 'gamepad B with open #styleDrawer stays on select');
assert.equal(styleDrawer.hidden, true, 'gamepad B hides #styleDrawer');
assert.equal(styleToggle.getAttribute('aria-expanded'), 'false', 'gamepad B sets aria-expanded="false"');
assert.ok(styleToggle.textContent.endsWith('▾'), 'gamepad B refreshes toggle label chevron');
assert.equal(document.activeElement, styleToggle, 'gamepad B focuses style toggle button');

// Closing from select when #styleDrawer is already closed exits to title
fireEscape();
assert.equal(sr.mode, 'title', 'Escape on select with closed #styleDrawer exits to title');
assert.equal(stationExits, 1, 'exiting station select invokes onStationExit');

// Verify gamepad B on standalone select with closed drawer also exits to title, and paused Start resumes
sr.show('select');
pressGamepad(1);
assert.equal(sr.mode, 'title', 'gamepad B on standalone select exits to title');

mockRun(0, false);
sr.show('race');
sr.pause();
assert.equal(sr.mode, 'paused');
pressGamepad(1);
assert.equal(sr.mode, 'race', 'gamepad B on paused resumes race');
sr.pause();
pressGamepad(9);
assert.equal(sr.mode, 'race', 'gamepad Start on paused resumes race');

// Verify #arcadeStepAway click still exits station mode
sr.openFromStation({ locationName: 'Kestrel Bay', onExit: () => { stationExits++; } });
arcadeStepAway.click();
assert.equal(sr.mode, 'title', '#arcadeStepAway click exits to title');
assert.equal(stationExits, 2, '#arcadeStepAway click invokes onStationExit');

// 6. Static CSS contract for #burn coarse-pointer gating
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
assert.match(css, /#burn\s*\{[^}]*display\s*:\s*none\b/, '#burn must be hidden by default in styles.css');
assert.match(css, /@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{[^}]*#burn\s*\{[^}]*display\s*:\s*block\b/, '#burn must be displayed inside @media (pointer: coarse)');

console.log('skyRunNavigation: all focus, back-navigation, and #burn CSS checks passed');
