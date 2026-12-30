// Pure-Node unit tests for Sky Run finish overlay progression, restart
// shortcuts, outcome heading, and picker focus handoff.
import assert from 'node:assert/strict';
import { MockElement, mockLocalStorage, registerThreeLoader } from './helpers.mjs';
import { COURSES, Flight } from '../src/flight.js';

registerThreeLoader();
mockLocalStorage();

class FinishElement extends MockElement {
  constructor(tag = 'div', id = '') {
    super(tag, id);
    this.width = 0;
    this.height = 0;
    this.offsetParent = {};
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
  getContext(type) {
    if (type !== '2d') return null;
    const noop = () => {};
    return {
      canvas: this,
      fillStyle: '',
      strokeStyle: '',
      filter: 'none',
      lineWidth: 1,
      globalAlpha: 1,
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
      drawImage: noop,
    };
  }
  querySelector(sel) {
    if (sel === '.race-menu') return byId.get('__raceMenu') ?? null;
    if (sel === '.telemetry') return byId.get('__telemetry') ?? null;
    if (sel === '.launch-label') {
      return this.children.find((c) => typeof c === 'object' && c.classList.contains('launch-label')) ?? null;
    }
    if (sel === 'i' || sel === 'small' || sel === 'b' || sel === 'em') {
      const tag = sel.toUpperCase();
      return this.children.find((c) => typeof c === 'object' && c.tagName === tag) ?? null;
    }
    return null;
  }
  querySelectorAll(sel) {
    if (sel === 'button') {
      const out = [];
      const walk = (node) => {
        for (const c of node.children || []) {
          if (!c || typeof c !== 'object') continue;
          if (c.tagName === 'BUTTON' && !c.hidden) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    return [];
  }
  focus() {
    globalThis.document.activeElement = this;
  }
  blur() {
    if (globalThis.document.activeElement === this) {
      globalThis.document.activeElement = { blur() {} };
    }
  }
  click() {
    if (typeof this.onclick === 'function') this.onclick();
    super.click();
  }
}

const byId = new Map();
function reg(id, tag = 'div', hidden = false) {
  const el = new FinishElement(tag, id);
  el._hidden = hidden;
  byId.set(id, el);
  return el;
}

const flightEl = reg('flight', 'section', true);
const raceMenu = reg('__raceMenu', 'div', true);
const telemetry = reg('__telemetry', 'div', true);
flightEl.append(telemetry, raceMenu);

const twistGauge = reg('twistGauge', 'div', true);
twistGauge.append(new FinishElement('i'), new FinishElement('small'), new FinishElement('b'));

for (const id of [
  'titleScreen', 'titleRun', 'exitRun', 'routes', 'titleSound', 'raceSound',
  'hold', 'resumeRun', 'nextCourse', 'retry', 'courses', 'filters', 'clearFilters',
  'progress', 'noMatch', 'filterStatus', 'picker', 'medalReport',
  'raceTitle', 'summary', 'targets', 'medalNote', 'route', 'twistTip',
  'fuel', 'burn', 'fault', 'medalPace',
]) {
  const isBtn = id.includes('Run') || id === 'nextCourse' || id === 'retry' || id === 'routes' || id === 'hold';
  reg(id, isBtn ? 'button' : 'div');
}
byId.get('nextCourse').hidden = true;
byId.get('fault').hidden = true;
for (const id of ['nextCourse', 'retry']) {
  const label = new FinishElement('span');
  label.classList.add('launch-label');
  byId.get(id).append(label);
}
const arcadeBar = reg('arcadeConsoleBar', 'div', true);
const arcadeTitle = reg('arcadeConsoleTitle', 'span', false);
const arcadeStepAway = reg('arcadeStepAway', 'button', false);
arcadeBar.append(arcadeTitle, arcadeStepAway);

raceMenu.append(
  arcadeBar,
  byId.get('resumeRun'),
  byId.get('nextCourse'),
  byId.get('retry'),
  byId.get('routes'),
  byId.get('exitRun'),
  byId.get('raceSound'),
);
const fuelWrap = new FinishElement('div');
fuelWrap.append(byId.get('fuel'));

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
globalThis.matchMedia = () => ({ matches: false });
globalThis.location = { hash: '', pathname: '/', search: '' };
globalThis.history = { state: null, pushState() {}, replaceState() {}, go() {} };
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
  activeElement: { blur() {} },
  body: new FinishElement('body'),
  getElementById: (id) => byId.get(id) ?? null,
  createElement: (tag) => new FinishElement(tag),
  addEventListener() {},
};

const { SkyRun } = await import('../src/skyRun.js');

const sound = { muted: false, disabled: false, play() {}, playEffect() { return false; } };
const sr = new SkyRun({}, sound, () => {});
const started = [];
sr.start = (index) => {
  started.push(index);
  sr.index = index;
  sr.run = new Flight(index);
  sr.mode = 'race';
};

function makeFinishedRun(index, time) {
  const run = new Flight(index);
  run.next = run.gates.length;
  run.hits = run.gates.length;
  run.elapsed = time;
  run.penalty = 0;
  run.rebated = 0;
  return run;
}

function fireKey(code, extra = {}) {
  let prevented = false;
  const ev = {
    code,
    repeat: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    preventDefault() { prevented = true; },
    ...extra,
  };
  for (const fn of winListeners.get('keydown') || []) fn(ev);
  return prevented;
}

const nextBtn = byId.get('nextCourse');
const retryBtn = byId.get('retry');
const titleEl = byId.get('raceTitle');

// 1. nextCourseIndex() with unfiltered cards, filtered cards, fallback, and final course
assert.equal(sr.nextCourseIndex(0), 1, 'unfiltered next course after 0 is 1');
sr.cards[1].card.hidden = true;
sr.cards[2].card.hidden = false;
assert.equal(sr.nextCourseIndex(0), 2, 'skips hidden filtered course cards');
for (let i = 1; i < sr.cards.length; i++) sr.cards[i].card.hidden = true;
assert.equal(sr.nextCourseIndex(0), 1, 'falls back to index + 1 when filters hide all later courses');
for (const c of sr.cards) c.card.hidden = false;
assert.equal(sr.nextCourseIndex(COURSES.length - 1), null, 'returns null on the final course');

// 2. Finish with medal + next course: #nextCourse visible, labeled, accented, focused
sr.index = 0;
sr.best[0] = { time: COURSES[0].medals[0].limit - 2 };
sr.record = false;
sr.run = makeFinishedRun(0, COURSES[0].medals[0].limit - 0.5); // Gold, not PB
sr.show('finish');
assert.equal(nextBtn.hidden, false, '#nextCourse shown after course 0');
assert.equal(nextBtn.querySelector('.launch-label').textContent, `Next course: ${COURSES[1].name}`);
assert.equal(nextBtn.classList.contains('accent'), true, '#nextCourse gets .accent on medal');
assert.equal(retryBtn.classList.contains('accent'), false, '#retry drops .accent when #nextCourse is promoted');
assert.equal(document.activeElement, nextBtn, 'initial focus lands on #nextCourse on medal');
assert.equal(titleEl.textContent, 'Gold Earned', 'Gold medal heading shown when not PB');

// Verify Silver, Bronze, New Personal Best, and Course Complete headings
sr.run = makeFinishedRun(0, COURSES[0].medals[1].limit - 0.2);
sr.show('finish');
assert.equal(titleEl.textContent, 'Silver Earned');
assert.equal(nextBtn.classList.contains('accent'), true);

sr.run = makeFinishedRun(0, COURSES[0].medals[2].limit - 0.2);
sr.show('finish');
assert.equal(titleEl.textContent, 'Bronze Earned');
assert.equal(nextBtn.classList.contains('accent'), true);

sr.record = true;
sr.run = makeFinishedRun(0, COURSES[0].medals[0].limit - 3);
sr.show('finish');
assert.equal(titleEl.textContent, 'New Personal Best');
assert.equal(nextBtn.classList.contains('accent'), true);
assert.equal(document.activeElement, nextBtn);

// 3. Finish without medal: #nextCourse visible without .accent, #retry keeps .accent and focus
sr.record = false;
sr.run = makeFinishedRun(0, COURSES[0].medals[2].limit + 20);
sr.show('finish');
assert.equal(titleEl.textContent, 'Course Complete');
assert.equal(nextBtn.hidden, false, '#nextCourse still visible when no medal earned');
assert.equal(nextBtn.classList.contains('accent'), false, '#nextCourse not accented without medal');
assert.equal(retryBtn.classList.contains('accent'), true, '#retry accented without medal');
assert.equal(document.activeElement, retryBtn, '#retry focused without medal');

// 4. Final course with medal: #nextCourse hidden, #retry accented and focused
const lastIdx = COURSES.length - 1;
sr.index = lastIdx;
sr.best[lastIdx] = { time: COURSES[lastIdx].medals[0].limit - 2 };
sr.record = false;
sr.run = makeFinishedRun(lastIdx, COURSES[lastIdx].medals[0].limit - 0.5);
sr.show('finish');
assert.equal(nextBtn.hidden, true, '#nextCourse hidden on final course');
assert.equal(retryBtn.classList.contains('accent'), true, '#retry accented on final course');
assert.equal(document.activeElement, retryBtn, '#retry focused on final course');
assert.equal(titleEl.textContent, 'Gold Earned');

// KeyN on final course does not start anything
started.length = 0;
assert.equal(fireKey('KeyN'), false, 'KeyN ignored on final course');
assert.deepEqual(started, []);

// 5. Clicking #nextCourse and pressing KeyN in finish mode start the next course
sr.index = 0;
sr.run = makeFinishedRun(0, COURSES[0].medals[0].limit - 0.5);
sr.show('finish');
started.length = 0;
nextBtn.click();
assert.deepEqual(started, [1], 'clicking #nextCourse starts course 1');

sr.index = 0;
sr.run = makeFinishedRun(0, COURSES[0].medals[0].limit - 0.5);
sr.show('finish');
started.length = 0;
assert.equal(fireKey('KeyN'), true, 'KeyN handled in finish mode');
assert.deepEqual(started, [1], 'KeyN starts next course');

// 6. KeyR and gamepad button 2 restart in finish, paused, and race modes
sr.index = 3;
sr.best[3] = { time: COURSES[3].medals[0].limit - 1 };
sr.run = makeFinishedRun(3, COURSES[3].medals[0].limit - 0.5);
sr.show('finish');
started.length = 0;
assert.equal(fireKey('KeyR'), true, 'KeyR handled in finish mode');
assert.deepEqual(started, [3], 'KeyR restarts current course from finish');

sr.index = 3;
sr.run = new Flight(3);
sr.show('paused');
assert.equal(titleEl.textContent, 'Paused', 'paused mode keeps Paused heading');
assert.equal(nextBtn.hidden, true, '#nextCourse hidden in paused mode');
assert.equal(retryBtn.querySelector('.launch-label').textContent, 'Restart');
started.length = 0;
assert.equal(fireKey('KeyR'), true, 'KeyR handled in paused mode');
assert.deepEqual(started, [3], 'KeyR restarts current course from paused');

// Gamepad button 2 in paused and finish modes
sr.index = 4;
sr.best[4] = { time: COURSES[4].medals[0].limit - 1 };
sr.run = new Flight(4);
sr.show('paused');
started.length = 0;
sr.gamepad(0, 0, false, (b) => b === 2, 0);
assert.deepEqual(started, [4], 'gamepad button 2 restarts from paused');

sr.index = 4;
sr.run = makeFinishedRun(4, COURSES[4].medals[0].limit - 0.5);
sr.show('finish');
started.length = 0;
sr.gamepad(0, 0, false, (b) => b === 2, 0);
assert.deepEqual(started, [4], 'gamepad button 2 restarts from finish');

// Gamepad button 2 and KeyR ignored in select mode
sr.index = 4;
sr.show('select');
started.length = 0;
assert.equal(fireKey('KeyR'), false, 'KeyR ignored in select mode');
assert.equal(fireKey('KeyN'), false, 'KeyN ignored in select mode');
sr.gamepad(0, 0, false, (b) => b === 2, 0);
assert.deepEqual(started, [], 'gamepad button 2 ignored in select mode');

// 7. Returning to select from finish focuses the computed next visible card
sr.index = 0;
sr.run = makeFinishedRun(0, COURSES[0].medals[0].limit - 0.5);
sr.show('finish');
sr.show('select');
assert.equal(document.activeElement, sr.cards[1].card, 'Change course from finish focuses next course card');

// Returning to select from paused focuses the current course card
sr.index = 2;
sr.run = new Flight(2);
sr.show('paused');
sr.show('select');
assert.equal(document.activeElement, sr.cards[2].card, 'Change course from paused focuses current course card');

// 8. Integrated #618 + #622 + #628: station focus, shared back() and inline Style chips
let stationExits = 0;
sr.index = 0;
sr.openFromStation({ locationName: 'Kestrel Bay', onExit: () => { stationExits++; } });
assert.equal(arcadeBar.hidden, false, 'station console bar visible');
assert.equal(document.activeElement, sr.cards[0].card, 'station select focuses course card instead of #arcadeStepAway');

// Station pause preserves explicit #resumeRun focus (not #arcadeStepAway)
sr.run = new Flight(0);
sr.show('paused');
assert.equal(document.activeElement, byId.get('resumeRun'), 'station pause focuses #resumeRun');

// Station finish with medal focuses #nextCourse; without medal focuses #retry (never #arcadeStepAway)
sr.record = false;
sr.run = makeFinishedRun(0, COURSES[0].medals[0].limit - 0.5);
sr.show('finish');
assert.equal(document.activeElement, nextBtn, 'station medal finish focuses #nextCourse');

sr.run = makeFinishedRun(0, COURSES[0].medals[2].limit + 20);
sr.show('finish');
assert.equal(document.activeElement, retryBtn, 'station no-medal finish focuses #retry');

// Shared back() via Escape and gamepad B steps finish -> select (focusing next card) without exiting cabinet
fireKey('Escape');
assert.equal(sr.mode, 'select', 'Escape on finish steps to select via shared back()');
assert.equal(document.activeElement, sr.cards[1].card, 'Escape on finish focuses next visible course card');
assert.equal(stationExits, 0, 'Escape on finish does not exit station cabinet');

sr.index = 0;
sr.run = makeFinishedRun(0, COURSES[0].medals[0].limit - 0.5);
sr.show('finish');
sr.gamepad(0, 0, false, (b) => b === 1, 0);
assert.equal(sr.mode, 'select', 'gamepad B on finish steps to select via shared back()');
assert.equal(document.activeElement, sr.cards[1].card, 'gamepad B on finish focuses next visible course card');
assert.equal(stationExits, 0, 'gamepad B on finish does not exit station cabinet');

// #622 replaces the drawer with inline Style chips. There is no drawer to
// dismiss; gamepad B on select now exits the cabinet exactly once.
assert.equal(sr._styleFilter.drawer, undefined, 'Style picker has no drawer');
assert.equal(sr._styleFilter.toggle, undefined, 'Style picker has no drawer toggle');
assert.ok(sr._styleFilter.chips.some(({ value }) => value === 'specialty'), 'inline Style includes Specialty');
sr.gamepad(0, 0, false, (b) => b === 1, 0);
assert.equal(sr.mode, 'title', 'gamepad B on select exits the cabinet');
assert.equal(stationExits, 1, 'gamepad B exits station exactly once');
sr.openFromStation({ locationName: 'Kestrel Bay', onExit: () => { stationExits++; } });
assert.equal(sr.mode, 'select', 'station can be reopened after gamepad exit');

// Re-opening station from finish mode resets prevMode so focus stays on current course card
sr.index = 0;
sr.run = makeFinishedRun(0, COURSES[0].medals[0].limit - 0.5);
sr.show('finish');
sr.openFromStation({ locationName: 'Kestrel Bay', onExit: () => { stationExits++; } });
assert.equal(document.activeElement, sr.cards[0].card, 'openFromStation resets mode before show(select)');

// Escape on select with inline Style chips exits station cabinet
fireKey('Escape');
assert.equal(sr.mode, 'title');
assert.equal(stationExits, 2, 'Escape exits reopened station exactly once');

sr.stopPreviewObserver();
console.log('skyRunFinish tests passed');
