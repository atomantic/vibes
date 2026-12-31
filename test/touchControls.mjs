// Pure-node regression tests for the split touch controls:
// - Lower-right thumb cluster (#touchCluster) never shows more than 4 buttons in any mode
// - Secondary utility pill strip (#touchUtility) holds mode-scoped secondary toggles + camBtn
// - camBtn triggers onCam and syncs aria-pressed via diffed setTouchContext({ shuttleCockpit })
// - Contextual action substitution preserves MISSILE during airborne combat (except DOCK)
// - showFaultOverlay -> clearFault recovers fly/walk controls without stranding parents hidden and preserves #484 focus cleanup
// - Photo Mode coarse-pointer CSS does not override .photo-capture with bottom: 88px
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MockElement, registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

let hiddenWrites = 0;
let attrWrites = 0;

class TrackedElement extends MockElement {
  get hidden() { return super.hidden; }
  set hidden(v) { hiddenWrites++; super.hidden = v; }
  setAttribute(k, v) { attrWrites++; super.setAttribute(k, v); }
}

const byId = new Map();
const reg = (id, tag = 'button', hidden = true) => {
  const el = new TrackedElement(tag, id);
  el._hidden = hidden;
  byId.set(id, el);
  return el;
};

const CLUSTER_IDS = ['missileBtn', 'dashBtn', 'driftBtn', 'fireBtn', 'downBtn', 'actionBtn', 'jumpBtn'];
const UTILITY_IDS = ['camBtn', 'swapWeaponBtn', 'rollBtn', 'visorBtn', 'lampBtn', 'slamBtn', 'ventBtn', 'scanBtn'];

reg('panel', 'aside', true);
reg('helpModal', 'div', true);
reg('reticle', 'div', false);
const joystickEl = reg('joystick', 'div', true);
joystickEl.appendChild(new TrackedElement('div'));
const touchClusterEl = reg('touchCluster', 'div', false);
const touchUtilityEl = reg('touchUtility', 'div', false);
const faultEl = reg('fault', 'div', true);
const faultReload = reg('faultReload', 'button', false);
faultEl.appendChild(faultReload);
reg('scene', 'canvas', false);
reg('loading', 'div', true);
for (const id of CLUSTER_IDS) {
  const el = reg(id, 'button', true);
  touchClusterEl.appendChild(el);
  el.parentElement = touchClusterEl;
}
for (const id of [...UTILITY_IDS, 'fragBtn', 'frameBtn']) {
  const el = reg(id, 'button', true);
  touchUtilityEl.appendChild(el);
  el.parentElement = touchUtilityEl;
}

const winListeners = new Map();
const docListeners = new Map();
const addTo = (map, type, fn) => {
  if (!map.has(type)) map.set(type, []);
  map.get(type).push(fn);
};
const fireOn = (map, type, ev = {}) => {
  for (const fn of map.get(type) ?? []) fn(ev);
};

let utilityOverflowX = 'visible';
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.matchMedia = (q) => ({ matches: q.includes('pointer: coarse'), addEventListener() {} });
globalThis.getComputedStyle = (el) => ({
  overflowX: el === touchUtilityEl ? utilityOverflowX : 'visible',
  getPropertyValue: (prop) => (el === touchUtilityEl && prop === 'overflow-x' ? utilityOverflowX : '0'),
});
globalThis.window = {
  innerWidth: 390,
  innerHeight: 844,
  matchMedia: globalThis.matchMedia,
  addEventListener(type, fn) { addTo(winListeners, type, fn); },
};
const bodyEl = new TrackedElement('body');
globalThis.document = {
  documentElement: new TrackedElement('html'),
  body: bodyEl,
  activeElement: bodyEl,
  hidden: false,
  getElementById(id) { return byId.get(id) ?? null; },
  createElement(tag) { return new TrackedElement(tag); },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  addEventListener(type, fn) { addTo(docListeners, type, fn); },
};

const { UI } = await import('../src/ui.js');
const { DEFAULTS, showFaultOverlay } = await import('../src/bootUi.js');
const tapCounts = {
  lampBtn: 0,
  scanBtn: 0,
  dashBtn: 0,
  slamBtn: 0,
  ventBtn: 0,
  visorBtn: 0,
  swapWeaponBtn: 0,
  rollBtn: 0,
  camBtn: 0,
  actionBtn: 0,
};
let fragTaps = 0;
let frameTaps = 0;
let climbStates = [];
let descendStates = [];
let driftStates = [];
let missileStates = [];
const noop = () => {};
const ui = new UI({ ...DEFAULTS }, {
  onChange: noop,
  onGo: noop,
  onResetAll: noop,
  onResetPos: noop,
  onClimb: (down) => { climbStates.push(down); },
  onDescend: (down) => { descendStates.push(down); },
  onDrift: (down) => { driftStates.push(down); },
  onLamp: () => { tapCounts.lampBtn++; return tapCounts.lampBtn % 2 === 1; },
  onScanPulse: () => { tapCounts.scanBtn++; },
  onDash: () => { tapCounts.dashBtn++; },
  onSlam: () => { tapCounts.slamBtn++; },
  onVent: () => { tapCounts.ventBtn++; },
  onVisor: () => { tapCounts.visorBtn++; },
  onSwapWeapon: () => { tapCounts.swapWeaponBtn++; },
  onRoll: () => { tapCounts.rollBtn++; },
  onCam: () => { tapCounts.camBtn++; },
  onGrenade: () => { fragTaps++; },
  onCycleFrame: () => { frameTaps++; },
  onMissile: (down) => { missileStates.push(down); },
});

const visibleIds = (ids) => ids.filter((id) => !byId.get(id).hidden);

// The virtual stick labels the action beyond its outer ring for each movement mode.
for (const [mode, farLabel] of [['walk', 'RUN'], ['drive', 'BOOST'], ['fly', 'BOOST'], ['eva', '']]) {
  ui.setMode(mode);
  ui.joystickEvent('move', 100, 120, 8, -4, false);
  assert.equal(joystickEl.dataset.far, farLabel, `${mode} joystick outer-ring label`);
}

// 1. Airborne fly mode: 4 cluster buttons (UP, DOWN, FIRE/BEAM, MISSILE) and 4 utility pills (CAM, SWAP, ROLL, PING)
ui.setMode('fly');
ui.setAction(null);
ui.setTouchContext({ shuttleAirborne: true, shuttleWeapon: 'cannon', shuttleCockpit: false });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['downBtn', 'fireBtn', 'jumpBtn', 'missileBtn']);
assert.ok(visibleIds(CLUSTER_IDS).length <= 4, 'airborne fly cluster must have <= 4 buttons');
assert.deepEqual(visibleIds(UTILITY_IDS).sort(), ['camBtn', 'rollBtn', 'scanBtn', 'swapWeaponBtn']);
assert.equal(byId.get('camBtn').getAttribute('aria-pressed'), 'false');

// Tapping CAM via pointerdown and keyboard click triggers onCam
byId.get('camBtn').dispatch('pointerdown');
assert.equal(tapCounts.camBtn, 1);
byId.get('camBtn').dispatch('click', { detail: 0 });
assert.equal(tapCounts.camBtn, 2);

// All ten non-hold touch buttons respond once to assistive click (detail: 0)
// and do not double-fire on pointerdown followed by pointer click (detail: 1).
ui.setAction({ label: 'USE', run: () => { tapCounts.actionBtn++; } });
for (const id of Object.keys(tapCounts)) {
  const before = tapCounts[id];
  let prevented = false;
  byId.get(id).dispatch('pointerdown', { preventDefault() { prevented = true; } });
  assert.equal(prevented, true, `${id} pointerdown must call preventDefault()`);
  byId.get(id).dispatch('click', { detail: 1 });
  assert.equal(tapCounts[id], before + 1, `${id} must not double-fire on pointerdown + click(detail:1)`);
  byId.get(id).dispatch('click', { detail: 0 });
  assert.equal(tapCounts[id], before + 2, `${id} must activate once on assistive click(detail:0)`);
}
ui.setAction(null);

// shuttleCockpit sync updates aria-pressed and diffs steady frames
ui.setTouchContext({ shuttleAirborne: true, shuttleWeapon: 'beam', shuttleCockpit: true });
assert.equal(byId.get('camBtn').getAttribute('aria-pressed'), 'true');
assert.equal(byId.get('fireBtn').textContent, 'BEAM');

hiddenWrites = 0;
attrWrites = 0;
ui.setTouchContext({ shuttleAirborne: true, shuttleWeapon: 'beam', shuttleCockpit: true });
assert.equal(hiddenWrites, 0, 'steady setTouchContext must not rewrite hidden');
assert.equal(attrWrites, 0, 'steady setTouchContext must not rewrite aria-pressed');

// Contextual action (e.g. DOCK) while airborne out of combat replaces MISSILE to enforce the 4-button cap
ui.setAction({ label: 'DOCK', run: noop });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['actionBtn', 'downBtn', 'fireBtn', 'jumpBtn']);
assert.ok(visibleIds(CLUSTER_IDS).length <= 4, 'airborne fly + action cluster must stay <= 4 buttons');
ui.setAction(null);
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['downBtn', 'fireBtn', 'jumpBtn', 'missileBtn']);

// During active orbital combat, opportunistic actions (STARCATCH/SCAN) must NOT remove MISSILE
ui.setTouchContext({ shuttleAirborne: true, shuttleWeapon: 'cannon', shuttleCockpit: false, shuttleCombat: true });
byId.get('missileBtn').dispatch('pointerdown', { pointerId: 1 });
missileStates = [];
ui.setAction({ label: 'STARCATCH', run: noop });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['downBtn', 'fireBtn', 'jumpBtn', 'missileBtn']);
assert.equal(byId.get('actionBtn').hidden, true, 'STARCATCH must stay suppressed in cluster during combat');
assert.deepEqual(missileStates, [], 'missile hold must not be cancelled by non-docking action during combat');
ui.setAction({ label: 'SCAN', run: noop });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['downBtn', 'fireBtn', 'jumpBtn', 'missileBtn']);

// Ending combat restores the pending contextual action; re-entering combat restores MISSILE
ui.setTouchContext({ shuttleAirborne: true, shuttleWeapon: 'cannon', shuttleCockpit: false, shuttleCombat: false });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['actionBtn', 'downBtn', 'fireBtn', 'jumpBtn']);
assert.equal(byId.get('actionBtn').textContent, 'SCAN');
ui.setTouchContext({ shuttleAirborne: true, shuttleWeapon: 'cannon', shuttleCockpit: false, shuttleCombat: true });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['downBtn', 'fireBtn', 'jumpBtn', 'missileBtn']);

// Docking in the Shearwater corridor still takes precedence even during combat
ui.setAction({ label: 'DOCK', run: noop });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['actionBtn', 'downBtn', 'fireBtn', 'jumpBtn']);
assert.equal(byId.get('actionBtn').textContent, 'DOCK');
ui.setAction(null);
ui.setTouchContext({ shuttleAirborne: true, shuttleWeapon: 'cannon', shuttleCockpit: false, shuttleCombat: false });

// Landed fly mode: UP, DOWN, LEAVE in cluster; CAM, PING in utility strip
ui.setTouchContext({ shuttleAirborne: false, shuttleWeapon: 'cannon', shuttleCockpit: false });
ui.setAction({ label: 'LEAVE', run: noop });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['actionBtn', 'downBtn', 'jumpBtn']);
assert.deepEqual(visibleIds(UTILITY_IDS).sort(), ['camBtn', 'scanBtn']);

// 2. Walk mode with Exo-Suit, tool, vent, visor, and action prompt
ui.setMode('walk');
ui.setAction({ label: 'USE', run: noop });
ui.setTouchContext({ exo: true, airborne: false, canVent: true, visorReady: true, visorOn: true, tool: 'multitool' });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['actionBtn', 'dashBtn', 'fireBtn', 'jumpBtn']);
assert.equal(byId.get('fireBtn').textContent, 'MINE');
assert.deepEqual(visibleIds(UTILITY_IDS).sort(), ['scanBtn', 'slamBtn', 'ventBtn', 'visorBtn']);
assert.equal(byId.get('slamBtn').textContent, 'SLIDE');
assert.equal(byId.get('visorBtn').getAttribute('aria-pressed'), 'true');
assert.equal(byId.get('camBtn').hidden, true);

// 3. Drive (rover) mode: EXIT, FIRE, DRIFT, actionBtn in cluster; LIGHTS, PING in utility strip
ui.setMode('drive');
ui.setAction({ label: 'SCAN', run: noop });
ui.setTouchContext({ roverLights: true });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['actionBtn', 'driftBtn', 'fireBtn', 'jumpBtn']);
assert.equal(byId.get('jumpBtn').textContent, 'EXIT');
assert.deepEqual(visibleIds(UTILITY_IDS).sort(), ['lampBtn', 'scanBtn']);
assert.equal(byId.get('lampBtn').textContent, 'LIGHTS');
assert.equal(byId.get('lampBtn').getAttribute('aria-pressed'), 'true');

// 4. EVA mode: UP, DOWN, AIRLOCK in cluster; LAMP, PING in utility strip
ui.setMode('eva');
ui.setAction({ label: 'AIRLOCK', run: noop });
ui.setTouchContext({});
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['actionBtn', 'downBtn', 'jumpBtn']);
assert.deepEqual(visibleIds(UTILITY_IDS).sort(), ['lampBtn', 'scanBtn']);
assert.equal(byId.get('lampBtn').textContent, 'LAMP');

// 5. Recoverable fault overlay: showFaultOverlay -> clearFault -> fly/walk controls & #484 focus cleanup
ui.setMode('fly');
ui.setAction(null);
ui.setTouchContext({ shuttleAirborne: true, shuttleWeapon: 'cannon', shuttleCockpit: false });
showFaultOverlay('WebGL lost', 'context lost');
assert.equal(byId.get('fault').hidden, false);
assert.equal(document.activeElement, byId.get('faultReload'), 'fault overlay traps focus on #faultReload');
assert.equal('focusQuiet' in byId.get('fault').dataset, true, 'pointer-triggered fault sets focusQuiet');
assert.equal(byId.get('touchCluster').hidden, false, 'fault overlay must not strand #touchCluster hidden');
assert.equal(byId.get('touchUtility').hidden, false, 'fault overlay must not strand #touchUtility hidden');
assert.equal(byId.get('camBtn').hidden, true);
assert.equal(byId.get('jumpBtn').hidden, true);
assert.equal(byId.get('missileBtn').hidden, true);

ui.clearFault();
assert.equal(byId.get('fault').hidden, true);
assert.equal('focusQuiet' in byId.get('fault').dataset, false, '#484 releaseFocus must clear focusQuiet');
assert.equal(document.activeElement, byId.get('scene'), '#484 releaseFocus must return focus to #scene');
assert.equal(byId.get('touchCluster').hidden, false, '#touchCluster must stay visible after clearFault');
assert.equal(byId.get('touchUtility').hidden, false, '#touchUtility must stay visible after clearFault');
ui.setTouchContext({ shuttleAirborne: true, shuttleWeapon: 'cannon', shuttleCockpit: false });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['downBtn', 'fireBtn', 'jumpBtn', 'missileBtn']);
assert.deepEqual(visibleIds(UTILITY_IDS).sort(), ['camBtn', 'rollBtn', 'scanBtn', 'swapWeaponBtn']);

// Recoverable fault overlay in walk mode also restores walk controls cleanly
ui.setMode('walk');
ui.setAction({ label: 'USE', run: noop });
ui.setTouchContext({ exo: true, airborne: false, canVent: true, visorReady: true, visorOn: false, tool: 'multitool' });
showFaultOverlay('WebGL lost', 'context lost');
assert.equal(byId.get('touchCluster').hidden, false);
assert.equal(byId.get('touchUtility').hidden, false);
assert.equal(byId.get('jumpBtn').hidden, true);
assert.equal(byId.get('actionBtn').hidden, true);
ui.clearFault();
assert.equal(byId.get('fault').hidden, true);
assert.equal(document.activeElement, byId.get('scene'));
assert.equal(byId.get('touchCluster').hidden, false);
assert.equal(byId.get('touchUtility').hidden, false);
ui.setTouchContext({ exo: true, airborne: false, canVent: true, visorReady: true, visorOn: false, tool: 'multitool' });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['actionBtn', 'dashBtn', 'fireBtn', 'jumpBtn']);
assert.deepEqual(visibleIds(UTILITY_IDS).sort(), ['scanBtn', 'slamBtn', 'ventBtn', 'visorBtn']);

// 6. Held touch cleanup across visibilitychange, blur, pagehide, and modal open
assert.equal((winListeners.get('blur') ?? []).length, 1, 'blur must register a single unified listener');
ui.releaseHeldTouch(); // idempotent before setFireRelease() or any active hold

let fireHeld = false;
let fireReleases = 0;
ui.setFireRelease(() => {
  if (!fireHeld) return;
  fireHeld = false;
  fireReleases++;
});

const holdAllTouchButtons = () => {
  climbStates = [];
  descendStates = [];
  driftStates = [];
  missileStates = [];
  fireReleases = 0;
  fireHeld = true;
  byId.get('jumpBtn').dispatch('pointerdown', { pointerId: 11, preventDefault: noop });
  byId.get('downBtn').dispatch('pointerdown', { pointerId: 12, preventDefault: noop });
  byId.get('driftBtn').dispatch('pointerdown', { pointerId: 13, preventDefault: noop });
  byId.get('missileBtn').dispatch('pointerdown', { pointerId: 14, preventDefault: noop });
  assert.deepEqual([climbStates, descendStates, driftStates, missileStates], [[true], [true], [true], [true]]);
};

const assertAllReleased = (label) => {
  assert.deepEqual(climbStates, [true, false], `${label} must release jump/climb`);
  assert.deepEqual(descendStates, [true, false], `${label} must release down/descend`);
  assert.deepEqual(driftStates, [true, false], `${label} must release drift`);
  assert.deepEqual(missileStates, [true, false], `${label} must release missile`);
  assert.equal(fireHeld, false, `${label} must release fire`);
  assert.equal(fireReleases, 1, `${label} must invoke fire release once`);
  for (const id of ['jumpBtn', 'downBtn', 'driftBtn', 'missileBtn']) {
    assert.equal(byId.get(id).classList.contains('pressed'), false, `${label} must clear .pressed on ${id}`);
  }
};

// visibilitychange with document.hidden === false must not release active holds
holdAllTouchButtons();
document.hidden = false;
fireOn(docListeners, 'visibilitychange');
assert.deepEqual([climbStates, descendStates, driftStates, missileStates, fireHeld], [[true], [true], [true], [true], true]);

// visibilitychange with document.hidden === true releases all five held inputs
document.hidden = true;
fireOn(docListeners, 'visibilitychange');
assertAllReleased('visibilitychange');
document.hidden = false;

// blur releases all five held inputs
holdAllTouchButtons();
fireOn(winListeners, 'blur');
assertAllReleased('blur');

// pagehide releases all five held inputs
holdAllTouchButtons();
fireOn(winListeners, 'pagehide');
assertAllReleased('pagehide');

// Opening a modal via _setModal() releases all five held inputs
holdAllTouchButtons();
const helpModal = byId.get('helpModal');
ui._setModal(helpModal, true);
assert.equal(helpModal.hidden, false);
assertAllReleased('_setModal(open)');
ui._setModal(helpModal, false);
assert.equal(helpModal.hidden, true);

// 7. Scrollable #touchUtility cancel-aware tap activation (scoped pan-x)
utilityOverflowX = 'auto';
touchUtilityEl.scrollWidth = 396;
touchUtilityEl.clientWidth = 307;
touchUtilityEl.scrollLeft = 0;

// pointerdown on a scrolling utility pill must NOT call preventDefault() or fire onTap()
fragTaps = 0;
let fragPrevented = false;
byId.get('fragBtn').dispatch('pointerdown', {
  pointerId: 21,
  clientX: 180,
  clientY: 120,
  preventDefault() { fragPrevented = true; },
});
assert.equal(fragPrevented, false, 'scrolling utility pointerdown must not preventDefault()');
assert.equal(fragTaps, 0, 'scrolling utility pointerdown must not fire FRAG before release');

// Native pan-x scroll takeover fires pointercancel -> no activation
touchUtilityEl.scrollLeft = 89;
byId.get('fragBtn').dispatch('pointercancel', { pointerId: 21 });
byId.get('fragBtn').dispatch('pointerup', { pointerId: 21, clientX: 90, clientY: 120 });
assert.equal(fragTaps, 0, 'pointercancel during swipe must cancel FRAG activation');

// Horizontal drag past slop threshold (or scrollLeft change) without pointercancel also cancels activation
frameTaps = 0;
touchUtilityEl.scrollLeft = 0;
byId.get('frameBtn').dispatch('pointerdown', { pointerId: 22, clientX: 220, clientY: 120, preventDefault: noop });
byId.get('frameBtn').dispatch('pointermove', { pointerId: 22, clientX: 180, clientY: 120 });
byId.get('frameBtn').dispatch('pointerup', { pointerId: 22, clientX: 180, clientY: 120 });
assert.equal(frameTaps, 0, 'drag > 10px on scrolling utility pill must not fire FRAME');

// Stationary tap (pointerdown -> pointerup) fires once, and follow-up click(detail:1) does not double-fire
byId.get('fragBtn').dispatch('pointerdown', { pointerId: 23, clientX: 180, clientY: 120, preventDefault: noop });
byId.get('fragBtn').dispatch('pointerup', { pointerId: 23, clientX: 182, clientY: 121 });
assert.equal(fragTaps, 1, 'stationary tap on scrolling utility pill must fire on pointerup');
byId.get('fragBtn').dispatch('click', { detail: 1 });
assert.equal(fragTaps, 1, 'scrolling utility pill must not double-fire on click(detail:1)');
byId.get('fragBtn').dispatch('click', { detail: 0 });
assert.equal(fragTaps, 2, 'scrolling utility pill must still fire on assistive click(detail:0)');

// Cluster buttons (#touchCluster) remain immediate pointerdown activation even when #touchUtility scrolls
const dashBefore = tapCounts.dashBtn;
let dashPrevented = false;
byId.get('dashBtn').dispatch('pointerdown', { pointerId: 24, preventDefault() { dashPrevented = true; } });
assert.equal(dashPrevented, true, 'cluster button pointerdown must still call preventDefault()');
assert.equal(tapCounts.dashBtn, dashBefore + 1, 'cluster button must still activate on pointerdown');

utilityOverflowX = 'visible';
touchUtilityEl.scrollWidth = 0;
touchUtilityEl.clientWidth = 0;
touchUtilityEl.scrollLeft = 0;

// 8. Static HTML/CSS contract checks
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
assert.match(html, /id="touchUtility"[\s\S]*id="camBtn"[\s\S]*id="touchCluster"/);
assert.match(css, /body:has\(\.fault:not\(\[hidden\]\)\)\s*:is\(\.touch-cluster,\s*\.touch-utility\)/, 'fault CSS must hide touch containers while #fault is open');
assert.doesNotMatch(css, /\.photo-capture\s*\{\s*bottom:\s*88px/, 'coarse photo-capture bottom: 88px override must be removed');
assert.match(css, /\.touch-pill\s*\{[^}]*touch-action:\s*none/, 'base .touch-pill must remain touch-action: none outside scrolling utility');
assert.match(css, /\.touch-pill\s*\{[^}]*min-height:\s*44px/, 'coarse touch-pill must keep >= 44px touch target height');
assert.match(css, /@media\s*\(pointer:\s*coarse\)\s*\{[^@]*\.mc-toggle,\s*\.mc-link\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px/, 'coarse .mc-toggle and .mc-link must be >= 44x44px');
assert.match(css, /@media\s*\(pointer:\s*coarse\)\s*\{[^@]*\.build-btn\s*\{[^}]*min-height:\s*44px/, 'coarse .build-btn must be >= 44px tall');
assert.match(css, /@media\s*\(pointer:\s*coarse\)\s*\{[^@]*\.hud-dismiss::after\s*\{[^}]*inset:\s*-11px/, 'coarse .hud-dismiss::after must expand hit area to 44x44px');
assert.doesNotMatch(css, /@media\s*\(max-width:\s*900px\)\s*and\s*\(max-height:\s*460px\)\s*\{/, 'short-height .build-hud rule must be scoped to orientation: landscape so portrait is not crushed');
assert.match(css, /@media\s*\(max-width:\s*900px\)\s*and\s*\(max-height:\s*460px\)\s*and\s*\(orientation:\s*landscape\)\s*\{[\s\S]*?\.touch-utility\s*\{[^}]*overflow-x:\s*auto[^}]*touch-action:\s*pan-x[\s\S]*?\.touch-utility\s+\.touch-pill\s*\{[^}]*touch-action:\s*pan-x[\s\S]*?\.build-hud\s*\{[^}]*bottom:\s*max\(66px,\s*calc\(env\(safe-area-inset-bottom\)\s*\+\s*66px\)\)[^}]*max-width:\s*min\(calc\(100vw\s*-\s*154px/, 'short landscape scrolling .touch-utility must scope pan-x and .build-hud must clear controls');
assert.match(css, /@media\s*\(pointer:\s*coarse\)\s*and\s*\(orientation:\s*portrait\)\s*and\s*\(max-height:\s*520px\)\s*\{[\s\S]*?\.touch-utility\s*\{[^}]*overflow-x:\s*auto[^}]*touch-action:\s*pan-x[\s\S]*?\.touch-utility\s+\.touch-pill\s*\{[^}]*touch-action:\s*pan-x[\s\S]*?\.touch-cluster\s*\{[^}]*48px[\s\S]*?\.build-hud\s*\{[^}]*bottom:\s*max\(120px/, 'short portrait coarse layout must scope pan-x on scrolling .touch-utility and reflow .touch-cluster and .build-hud with >= 44px targets');

console.log('touchControls: all thumb cluster, utility strip, camBtn, held-release, and mobile HUD checks passed');
