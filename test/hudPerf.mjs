// Pure-node regression tests for HUD DOM optimizations in src/ui.js:
// - updateNavMarkers: zero offsetWidth reads, ResizeObserver width caching, single viewport read, markerAt hit testing
// - updateCompass: zero innerHTML writes, pooled span reuse, zero DOM mutations when steady
// - setFlightLock: compositor transform positioning, zero left/top writes, dirty-checked mutations
// - setFlightGauge: cached shield label (zero per-frame querySelector), dirty-checked fields
// - setCockpitHud: dirty-checked hidden, horizon transform, and readouts
import assert from 'node:assert/strict';
import { MockClassList, MockElement, registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const counters = {
  offsetWidthReads: 0,
  boundsReads: 0,
  innerHTMLWrites: 0,
  querySelectorCalls: 0,
  styleWrites: 0,
  textWrites: 0,
  classWrites: 0,
  hiddenWrites: 0,
  createElementCalls: 0,
  innerWidthReads: 0,
  innerHeightReads: 0,
};

function resetCounters() {
  for (const k of Object.keys(counters)) counters[k] = 0;
}

class CountingClassList extends MockClassList {
  add(...names) {
    counters.classWrites += names.length;
    super.add(...names);
  }
  remove(...names) {
    counters.classWrites += names.length;
    super.remove(...names);
  }
  toggle(name, force) {
    counters.classWrites++;
    return super.toggle(name, force);
  }
}

class CountingElement extends MockElement {
  constructor(tag = 'div', id = '') {
    super(tag, id);
    this.classList = new CountingClassList();
    this._styleStore = {};
    this.style = new Proxy(this._styleStore, {
      set(target, prop, value) {
        counters.styleWrites++;
        target[prop] = value;
        return true;
      },
      get(target, prop) {
        return target[prop] ?? '';
      },
    });
  }
  get hidden() { return super.hidden; }
  set hidden(v) { counters.hiddenWrites++; super.hidden = v; }
  get className() { return super.className; }
  set className(v) { counters.classWrites++; super.className = v; }
  get textContent() { return super.textContent; }
  set textContent(v) { counters.textWrites++; super.textContent = v; }
  get innerHTML() { return ''; }
  set innerHTML(v) {
    counters.innerHTMLWrites++;
    this.children = [];
    if (typeof v === 'string' && v.includes('nm-icon')) {
      const icon = new CountingElement('div');
      icon._className = 'nm-icon';
      const label = new CountingElement('div');
      label._className = 'nm-label';
      this.children.push(icon, label);
    }
  }
  get offsetWidth() {
    counters.offsetWidthReads++;
    return 140;
  }
  getBoundingClientRect() {
    counters.boundsReads++;
    return this.bounds || super.getBoundingClientRect();
  }
  querySelector(sel) {
    counters.querySelectorCalls++;
    if (sel === 'b') return this.children.find((c) => c.tagName === 'B') ?? null;
    if (sel === '.fg-boost') return this.children.find((c) => c._className.includes('fg-boost')) ?? null;
    return null;
  }
}

const observers = [];
class MockResizeObserver {
  constructor(cb) {
    this._cb = cb;
    this.observed = [];
    observers.push(this);
  }
  observe(target) {
    this.observed.push(target);
  }
  disconnect() {
    this.observed.length = 0;
  }
  trigger(target, width, height) {
    this._cb([{ target, borderBoxSize: [{ inlineSize: width, blockSize: height }], contentRect: { width, height } }]);
  }
}

const byId = new Map();
function reg(id, tag = 'div', hidden = false) {
  const el = new CountingElement(tag, id);
  el._hidden = hidden;
  byId.set(id, el);
  return el;
}

// Register DOM elements accessed by UI constructor and HUD methods
reg('panel', 'div', true);
reg('hubBtn', 'button');
reg('reticle', 'div');
const interactPrompt = reg('interactPrompt', 'div', true);
const promptKey = reg('promptKey', 'kbd');
const promptText = reg('promptText', 'span');
const hint = reg('hint', 'div');
const compass = reg('compass', 'div', true);
const compassTrack = reg('compassTrack', 'div');
reg('navMarkers', 'div');
const caption = reg('caption', 'div', true);
const chapterCard = reg('chapterCard', 'div', true);
const notice = reg('toast', 'div', true);
const utility = reg('touchUtility', 'div', true);
const buttons = reg('touchCluster', 'div', true);

const flightGauge = reg('flightGauge', 'div', true);
const flightBoostWrap = new CountingElement('span');
flightBoostWrap._className = 'rg-bar fg-boost';
flightGauge.appendChild(flightBoostWrap);
const flightBoostFill = reg('flightBoostFill', 'i');
const flightShieldWrap = reg('flightShieldWrap', 'span', true);
const flightShieldLabel = new CountingElement('b');
flightShieldLabel._textContent = 'SHIELD';
flightShieldWrap.appendChild(flightShieldLabel);
reg('flightShieldFill', 'i');
const flightSpeed = reg('flightSpeed', 'span');
const flightAlt = reg('flightAlt', 'span');
const flightWeapon = reg('flightWeapon', 'span');
const flightEmp = reg('flightEmp', 'span', true);
const flightRegime = reg('flightRegime', 'span');
const flightTarget = reg('flightTarget', 'span', true);

const flightLock = reg('flightLock', 'div', true);
const flightLockTag = reg('flightLockTag', 'div');
const visorBracket = reg('visorBracket', 'div', true);
reg('visorBracketKind', 'span');
reg('visorBracketDist', 'b');
reg('visorBracketTitle', 'div');
reg('visorBracketMeta', 'div');
reg('visorBracketFill', 'i');
reg('visorBracketTag', 'div', true);
reg('visorBracketBreach', 'div', true);

const cockpitHud = reg('cockpitHud', 'div', true);
const ckHorizon = reg('ckHorizon', 'div');

globalThis.ResizeObserver = MockResizeObserver;
globalThis.matchMedia = () => ({ matches: false });
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '0' });
let vw = 1280, vh = 720;
globalThis.window = {
  get innerWidth() { counters.innerWidthReads++; return vw; },
  get innerHeight() { counters.innerHeightReads++; return vh; },
  matchMedia: globalThis.matchMedia,
  addEventListener() {},
};
globalThis.document = {
  documentElement: new CountingElement('html'),
  body: new CountingElement('body'),
  hidden: false,
  getElementById(id) { return byId.get(id) ?? null; },
  createElement(tag) { counters.createElementCalls++; return new CountingElement(tag); },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  addEventListener() {},
};

const { UI } = await import('../src/ui.js');
const { DEFAULTS } = await import('../src/bootUi.js');
const noop = () => {};
const ui = new UI({ ...DEFAULTS }, { onChange: noop, onGo: noop, onResetAll: noop, onResetPos: noop });

// Constructor should have cached flightShieldLabel and attached ResizeObserver to interactPrompt.
assert.equal(ui.flightShieldLabel, flightShieldLabel);
const promptObserver = observers.find((o) => o.observed.includes(interactPrompt));
assert.ok(promptObserver, 'interactPrompt should be observed by ResizeObserver');

// ---------------------------------------------------------------------------
// 1. updateNavMarkers: zero offsetWidth reads, ResizeObserver caching, single viewport read, markerAt
// ---------------------------------------------------------------------------
ui.setInteractPrompt({ key: 'E', label: 'SCAN CRYSTAL' });
promptObserver.trigger(interactPrompt, 220);

const markers = [
  { id: 'm1', x: 640, y: 392, label: 'SHEARWATER · 400 m', kind: 'poi', edge: false, angle: 0 },
  { id: 'm2', x: 645, y: 396, label: 'CRYSTAL · 120 m', kind: 'crystal', edge: false, angle: 0 },
  { id: 'm3', x: 1270, y: 200, label: 'RELAY · 800 m', kind: 'guide', edge: true, angle: 0.5 },
];

resetCounters();
ui.updateNavMarkers(markers);
assert.equal(counters.offsetWidthReads, 0, 'updateNavMarkers must not read offsetWidth on creation');
assert.equal(counters.innerWidthReads, 1, 'viewport innerWidth should be read once per call');
assert.equal(counters.innerHeightReads, 1, 'viewport innerHeight should be read once per call');

// Verify ResizeObserver observed the created marker elements and updates _halfW
const markerEl1 = ui._navEls.get('m1');
const markerEl3 = ui._navEls.get('m3');
const markerObserver = observers.find((o) => o.observed.includes(markerEl1));
assert.ok(markerObserver, 'nav markers should be observed by ResizeObserver');
markerObserver.trigger(markerEl1, 160);
markerObserver.trigger(markerEl3, 180);
assert.equal(markerEl1._halfW, 80);
assert.equal(markerEl3._halfW, 90);

// Update labels every frame and verify zero offsetWidth reads + anti-overlap clamping
resetCounters();
ui.updateNavMarkers([
  { id: 'm1', x: 640, y: 392, label: 'SHEARWATER · 395 m', kind: 'poi', edge: false, angle: 0 },
  { id: 'm2', x: 645, y: 396, label: 'CRYSTAL · 115 m', kind: 'crystal', edge: false, angle: 0 },
  { id: 'm3', x: 1270, y: 200, label: 'RELAY · 795 m', kind: 'guide', edge: true, angle: 0.5 },
]);
assert.equal(counters.offsetWidthReads, 0, 'updateNavMarkers must not read offsetWidth when labels change');
assert.equal(counters.innerWidthReads, 1);
assert.equal(counters.innerHeightReads, 1);

// Verify anti-overlap shifted m1 away from interactPrompt (y = 392) and markerAt still hits it
const placedM1 = ui._placed.find((p) => p.id === 'm1');
const placedM3 = ui._placed.find((p) => p.id === 'm3');
assert.notEqual(placedM1.y, 392, 'm1 should be shifted clear of interactPrompt');
assert.equal(placedM3.x, 1280 - 90 - 8, 'm3 should clamp using ResizeObserver-cached half-width');
assert.equal(ui.markerAt(placedM1.x, placedM1.y)?.id, 'm1', 'markerAt hit testing must still work');

// Steady frame with identical markers: zero DOM writes
const steadyMarkers = [
  { id: 'm1', x: 640, y: 392, label: 'SHEARWATER · 395 m', kind: 'poi', edge: false, angle: 0 },
  { id: 'm2', x: 645, y: 396, label: 'CRYSTAL · 115 m', kind: 'crystal', edge: false, angle: 0 },
  { id: 'm3', x: 1270, y: 200, label: 'RELAY · 795 m', kind: 'guide', edge: true, angle: 0.5 },
];
resetCounters();
ui.updateNavMarkers(steadyMarkers);
assert.equal(counters.offsetWidthReads, 0);
assert.equal(counters.styleWrites, 0, 'steady nav markers should not rewrite styles');
assert.equal(counters.textWrites, 0, 'steady nav markers should not rewrite labels');
assert.equal(counters.hiddenWrites, 0, 'steady nav markers should not rewrite hidden');
assert.equal(counters.boundsReads, 0, 'no layout reads during marker placement');

// On a landscape phone the caption sits to the right of the tools, while a
// discovery toast may occupy the very spot the player must tap to turn.
const hudObserver = observers.find((o) => o.observed.includes(caption));
const box = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });
vw = 667; vh = 375;
ui.isTouch = true;
interactPrompt.hidden = true;
caption.bounds = box(380, 60, 653, 161);
utility.bounds = box(10, 106, 315, 150);
notice.bounds = box(10, 156, 250, 206);
buttons.bounds = box(531, 239, 653, 361);
const overlays = [caption, notice, utility, buttons];
for (const node of overlays) node.hidden = false;
hudObserver.trigger(notice, 240, 50);
const arrows = [
  { ...markers[0], x: 20, y: 168, edge: true },
  { ...markers[2], x: 642, y: 112 },
];
markerObserver.trigger(markerEl1, 148, 41);
markerObserver.trigger(markerEl3, 148, 41);
resetCounters();
ui.updateNavMarkers(arrows);
assert.equal(counters.boundsReads, 0, 'HUD bounds come from ResizeObserver');
assert.equal(ui._placed.length, 2);
function checkClear(occupied) {
  for (const m of ui._placed) {
    const b = box(m.x - m.half, m.y - 12, m.x + m.half, m.y - 12 + m.height);
    assert.ok(b.left >= 0 && b.right <= vw && b.top >= 0 && b.bottom <= vh, 'marker fits in the viewport');
    for (const r of occupied) {
      assert.ok(b.left >= r.right || b.right <= r.left || b.top >= r.bottom || b.bottom <= r.top,
        `${m.id} covers a HUD element or another marker`);
    }
    assert.equal(ui.markerAt(m.x, m.y)?.id, m.id, 'steering follows the displayed arrow');
    occupied.push(b);
  }
}
checkClear(overlays.map((el) => el.bounds));
const first = ui._placed[0];
notice.hidden = true;
hudObserver.trigger(notice, 0, 0);
ui.updateNavMarkers(arrows);
assert.deepEqual(ui._placed[0], first, 'dismissing a notice cannot move a stationary arrow under the finger');
chapterCard.classList.add('show');
assert.equal(ui.markerAt(first.x, first.y), undefined, 'invisible markers cannot intercept taps during a chapter title');
chapterCard.classList.remove('show');

// Stacked targets, an expanding caption, a wrapped prompt and a safe-area
// inset compete for the width of a small portrait phone.
vw = 320; vh = 568;
ui._sides = [6, 6, 0, 0];
caption.bounds = box(10, 188, 310, 290);
utility.bounds = box(10, 132, 310, 182);
buttons.bounds = box(146, 395, 302, 552);
hudObserver.trigger(caption, 300, 102);
interactPrompt.hidden = false;
promptObserver.trigger(interactPrompt, 228, 48);
ui.updateNavMarkers(markers.map((m) => ({ ...m, x: 160, y: 282, edge: false })));
assert.equal(ui._placed.length, 3, 'all three bearings survive the crowded HUD');
checkClear([caption.bounds, utility.bounds, buttons.bounds, box(46, 264, 274, 352)]);
for (const m of ui._placed) assert.ok(m.x - m.half >= 14 && m.x + m.half <= vw - 14, 'safe-area gutters');
for (const node of overlays) node.hidden = true;
hudObserver.trigger(caption, 0, 0);
vw = 1280; vh = 720;
ui._sides = [0, 0, 0, 0];
ui.isTouch = false;
ui.updateNavMarkers([]);
assert.equal(ui.markerAt(first.x, first.y), undefined, 'cleared arrows release their hit boxes');

// ---------------------------------------------------------------------------
// 2. updateCompass: pooled nodes, zero innerHTML, zero mutations when steady
// ---------------------------------------------------------------------------
const waypoints = [
  { label: 'CAMP', kind: 'poi', bearing: 0.25 },
  { label: 'SPIRE', kind: 'pinned', bearing: -0.45 },
  { label: 'VEIN', kind: 'crystal', bearing: 0.85 },
];

resetCounters();
ui.updateCompass(true, 0.1, waypoints);
assert.equal(counters.innerHTMLWrites, 0, 'updateCompass must never assign innerHTML');
assert.equal(compass.hidden, false);
const initialSpans = [...compassTrack.children];
assert.ok(initialSpans.length >= 4, 'compass should render cardinals and waypoints');
assert.ok(initialSpans.every((el) => el.tagName === 'SPAN' && el.className.startsWith('compass-item ')));

// Unchanged heading & waypoints -> ZERO DOM mutations
resetCounters();
ui.updateCompass(true, 0.1, waypoints);
assert.equal(counters.innerHTMLWrites, 0);
assert.equal(counters.createElementCalls, 0);
assert.equal(counters.styleWrites, 0, 'steady compass must not write style.left');
assert.equal(counters.classWrites, 0, 'steady compass must not write className');
assert.equal(counters.textWrites, 0, 'steady compass must not write textContent');
assert.equal(counters.hiddenWrites, 0, 'steady compass must not write hidden');

// Rotate heading & reduce waypoints -> reuses existing span nodes, hides extra slots
resetCounters();
ui.updateCompass(true, 0.4, [waypoints[0]]);
assert.equal(counters.innerHTMLWrites, 0);
assert.equal(counters.createElementCalls, 0, 'shrinking compass items must reuse pooled spans');
assert.equal(compassTrack.children[0], initialSpans[0], 'pooled span node identity must be preserved');
assert.ok(compassTrack.children.some((el) => el.hidden), 'unused pooled slots should be hidden');

// ---------------------------------------------------------------------------
// 3. setFlightLock: transform positioning, zero left/top writes, dirty-checking
// ---------------------------------------------------------------------------
const lockState = { x: 612.34, y: 344.56, isRaider: true, name: 'Raider', dist: 140, hp: 35, maxHp: 50 };
resetCounters();
ui.setFlightLock(lockState);
assert.equal(flightLock.hidden, false);
assert.equal(flightLock.style.left, '', 'setFlightLock must not write style.left');
assert.equal(flightLock.style.top, '', 'setFlightLock must not write style.top');
assert.equal(flightLock.style.transform, 'translate3d(612.3px, 344.6px, 0) translate(-50%, -50%)');
assert.equal(flightLock.classList.contains('raider'), true);
assert.equal(flightLockTag.textContent, 'LOCK · RAIDER · 140m (35/50)');

// Identical lock state -> ZERO DOM writes
resetCounters();
ui.setFlightLock({ ...lockState });
assert.equal(counters.hiddenWrites, 0);
assert.equal(counters.styleWrites, 0, 'unchanged lock coordinates must not rewrite transform');
assert.equal(counters.classWrites, 0, 'unchanged isRaider must not toggle class');
assert.equal(counters.textWrites, 0, 'unchanged lock tag must not rewrite textContent');

// Hide lock
ui.setFlightLock(null);
assert.equal(flightLock.hidden, true);
resetCounters();
ui.setFlightLock(null);
assert.equal(counters.hiddenWrites, 0);

// 3b. setVisorBracket: transform positioning & dirty-checking (including Breach Deck line)
const visorState = {
  x: 520.25, y: 310.75, title: 'CUSTOS CHOIR-IV', kind: 'CONSTRUCT',
  tactical: 'OPTIC ×1.75', dist: 28, progress: 0.75,
  scanned: false, isHostile: true, tagged: true, hp: 75, maxHp: 90,
  breach: { ram: 85, maxRam: 100, name: 'SHORT CIRCUIT', cost: 35, ready: true, canCycle: true },
};
resetCounters();
ui.setVisorBracket(visorState);
assert.equal(visorBracket.hidden, false);
assert.equal(visorBracket.style.transform, 'translate3d(520.3px, 310.8px, 0) translate(-50%, -50%)');
assert.equal(visorBracket.classList.contains('hostile'), true);
assert.equal(visorBracket.classList.contains('tagged'), true);
assert.equal(byId.get('visorBracketBreach').hidden, false);
assert.equal(byId.get('visorBracketBreach').classList.contains('ready'), true);
resetCounters();
ui.setVisorBracket({ ...visorState, breach: { ...visorState.breach } });
assert.equal(counters.hiddenWrites, 0);
assert.equal(counters.styleWrites, 0, 'steady visor bracket writes zero styles');
assert.equal(counters.textWrites, 0, 'steady visor bracket writes zero text');
ui.setVisorBracket(null);
assert.equal(visorBracket.hidden, true);

// ---------------------------------------------------------------------------
// 4. setFlightGauge: cached shield label (zero querySelector), dirty-checking
// ---------------------------------------------------------------------------
const gaugeState = {
  fuel: 0.75, shield: 0.6, hull: 1, engaged: true, hot: true, low: false,
  speed: 48.2, altitude: 320.4, offworld: false, orbit: true, dockReady: false,
  regime: 'ORBIT', weapon: 'pulse', beamOverheated: false,
  emp: { ready: true, cooldown: 0, ratio: 1 },
  target: { name: 'Raider', dist: 140, hp: 35, maxHp: 50, isCrystal: false, isRaider: true },
};
resetCounters();
ui.setFlightGauge(gaugeState);
assert.equal(counters.querySelectorCalls, 0, 'setFlightGauge must not call querySelector');
assert.equal(flightGauge.hidden, false);
assert.equal(flightBoostFill.style.transform, 'scaleX(0.750)');
assert.equal(flightSpeed.textContent, '48 m/s');
assert.equal(flightAlt.textContent, 'ALT 320 m');
assert.equal(flightWeapon.textContent, 'PULSE CANNON');
assert.equal(flightEmp.hidden, false);
assert.equal(flightEmp.textContent, 'EMP READY [T]');
assert.equal(flightEmp.classList.contains('ready'), true);
assert.equal(flightRegime.textContent, 'ORBIT');
assert.equal(flightShieldLabel.textContent, 'SHIELD');
assert.equal(flightTarget.textContent, 'RAIDER · 140 m (35/50)');

// Identical flight gauge state -> ZERO DOM writes and ZERO querySelector calls
resetCounters();
ui.setFlightGauge({ ...gaugeState, emp: { ...gaugeState.emp }, target: { ...gaugeState.target } });
assert.equal(counters.querySelectorCalls, 0);
assert.equal(counters.hiddenWrites, 0);
assert.equal(counters.styleWrites, 0);
assert.equal(counters.classWrites, 0);
assert.equal(counters.textWrites, 0);

// Verify shield -> hull label transition still updates cached label
ui.setFlightGauge({ ...gaugeState, shield: 0, hull: 0.65, weapon: 'beam', beamOverheated: true, offworld: true });
assert.equal(flightShieldLabel.textContent, 'HULL 65%');
assert.equal(flightWeapon.textContent, 'PHASE BEAM · COOLING');
assert.equal(flightAlt.hidden, true);

// ---------------------------------------------------------------------------
// 5. setCockpitHud: dirty-checking hidden and artificial horizon transform
// ---------------------------------------------------------------------------
const ckState = { roll: 0.1, pitch: -0.05 };
resetCounters();
ui.setCockpitHud(ckState);
assert.equal(cockpitHud.hidden, false);
assert.ok(ckHorizon.style.transform.includes('translateY('));

// Identical cockpit state -> ZERO DOM writes
resetCounters();
ui.setCockpitHud({ ...ckState });
assert.equal(counters.hiddenWrites, 0);
assert.equal(counters.styleWrites, 0);
assert.equal(counters.textWrites, 0);

// Hide cockpit HUD cleanly and verify repeated null is a no-op
ui.setCockpitHud(null);
assert.equal(cockpitHud.hidden, true);
resetCounters();
ui.setCockpitHud(null);
assert.equal(counters.hiddenWrites, 0);

// ---------------------------------------------------------------------------
// 6. setInteractPrompt key omission & setHint empty hiding
// ---------------------------------------------------------------------------
ui.setInteractPrompt({ key: null, label: 'UP TO LIFT OFF · LEAVE TO EXIT PILOT SEAT' });
assert.equal(interactPrompt.hidden, false);
assert.equal(promptKey.hidden, true);
assert.equal(promptText.textContent, 'UP TO LIFT OFF · LEAVE TO EXIT PILOT SEAT');

ui.setInteractPrompt({ key: 'Space', label: 'LIFT OFF · F TO EXIT PILOT SEAT' });
assert.equal(promptKey.hidden, false);
assert.equal(promptKey.textContent, 'Space');

ui.setHint('');
assert.equal(hint.hidden, true);
ui.setHint('WASD fly');
assert.equal(hint.hidden, false);
assert.equal(hint.textContent, 'WASD fly');

console.log('hudPerf: all HUD DOM optimization assertions passed');
