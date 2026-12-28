// Pure-node regression tests for the split touch controls:
// - Lower-right thumb cluster (#touchCluster) never shows more than 4 buttons in any mode
// - Secondary utility pill strip (#touchUtility) holds mode-scoped secondary toggles + camBtn
// - camBtn triggers onCam and syncs aria-pressed via diffed setTouchContext({ shuttleCockpit })
// - showFaultOverlay hides touch containers and camBtn
// - Photo Mode coarse-pointer CSS does not override .photo-capture with bottom: 88px
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

let hiddenWrites = 0;
let attrWrites = 0;

class MockClassList {
  constructor() { this._set = new Set(); }
  add(...names) { for (const n of names) this._set.add(n); }
  remove(...names) { for (const n of names) this._set.delete(n); }
  toggle(name, force) {
    const next = force === undefined ? !this._set.has(name) : Boolean(force);
    if (next) this._set.add(name);
    else this._set.delete(name);
    return next;
  }
  contains(name) { return this._set.has(name); }
}

class MockEl {
  constructor(tag = 'div', id = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.classList = new MockClassList();
    this._hidden = false;
    this._text = '';
    this._attrs = new Map();
    this._listeners = new Map();
    this.style = {};
    this.dataset = {};
  }
  get hidden() { return this._hidden; }
  set hidden(v) { hiddenWrites++; this._hidden = Boolean(v); }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); }
  setAttribute(k, v) { attrWrites++; this._attrs.set(k, String(v)); }
  getAttribute(k) { return this._attrs.get(k) ?? null; }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  dispatch(type, event = {}) {
    for (const fn of this._listeners.get(type) ?? []) {
      fn({ preventDefault() {}, ...event });
    }
  }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
}

const byId = new Map();
const reg = (id, tag = 'button', hidden = true) => {
  const el = new MockEl(tag, id);
  el._hidden = hidden;
  byId.set(id, el);
  return el;
};

const CLUSTER_IDS = ['missileBtn', 'dashBtn', 'driftBtn', 'fireBtn', 'downBtn', 'actionBtn', 'jumpBtn'];
const UTILITY_IDS = ['camBtn', 'swapWeaponBtn', 'rollBtn', 'visorBtn', 'lampBtn', 'slamBtn', 'ventBtn', 'scanBtn'];

reg('panel', 'aside', true);
reg('reticle', 'div', false);
reg('joystick', 'div', true);
reg('touchCluster', 'div', false);
reg('touchUtility', 'div', false);
reg('fault', 'div', true);
reg('loading', 'div', true);
for (const id of [...CLUSTER_IDS, ...UTILITY_IDS]) reg(id, 'button', true);

globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.matchMedia = (q) => ({ matches: q.includes('pointer: coarse'), addEventListener() {} });
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '0' });
globalThis.window = {
  innerWidth: 390,
  innerHeight: 844,
  matchMedia: globalThis.matchMedia,
  addEventListener() {},
};
globalThis.document = {
  documentElement: new MockEl('html'),
  body: new MockEl('body'),
  hidden: false,
  getElementById(id) { return byId.get(id) ?? null; },
  createElement(tag) { return new MockEl(tag); },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  addEventListener() {},
};

const { UI, DEFAULTS, showFaultOverlay } = await import('../src/ui.js');
let camTaps = 0;
const noop = () => {};
const ui = new UI({ ...DEFAULTS }, {
  onChange: noop,
  onGo: noop,
  onResetAll: noop,
  onResetPos: noop,
  onCam: () => { camTaps++; },
});

const visibleIds = (ids) => ids.filter((id) => !byId.get(id).hidden);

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
assert.equal(camTaps, 1);
byId.get('camBtn').dispatch('click', { detail: 0 });
assert.equal(camTaps, 2);

// shuttleCockpit sync updates aria-pressed and diffs steady frames
ui.setTouchContext({ shuttleAirborne: true, shuttleWeapon: 'beam', shuttleCockpit: true });
assert.equal(byId.get('camBtn').getAttribute('aria-pressed'), 'true');
assert.equal(byId.get('fireBtn').textContent, 'BEAM');

hiddenWrites = 0;
attrWrites = 0;
ui.setTouchContext({ shuttleAirborne: true, shuttleWeapon: 'beam', shuttleCockpit: true });
assert.equal(hiddenWrites, 0, 'steady setTouchContext must not rewrite hidden');
assert.equal(attrWrites, 0, 'steady setTouchContext must not rewrite aria-pressed');

// Contextual action (e.g. DOCK) while airborne replaces MISSILE to enforce the 4-button cap
ui.setAction({ label: 'DOCK', run: noop });
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['actionBtn', 'downBtn', 'fireBtn', 'jumpBtn']);
assert.ok(visibleIds(CLUSTER_IDS).length <= 4, 'airborne fly + action cluster must stay <= 4 buttons');
ui.setAction(null);
assert.deepEqual(visibleIds(CLUSTER_IDS).sort(), ['downBtn', 'fireBtn', 'jumpBtn', 'missileBtn']);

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

// 5. Fault overlay hides touchCluster, touchUtility, and camBtn
ui.setMode('fly');
showFaultOverlay('Test fault', 'details');
assert.equal(byId.get('touchCluster').hidden, true);
assert.equal(byId.get('touchUtility').hidden, true);
assert.equal(byId.get('camBtn').hidden, true);

// 6. Static HTML/CSS contract checks
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
assert.match(html, /id="touchUtility"[\s\S]*id="camBtn"[\s\S]*id="touchCluster"/);
assert.doesNotMatch(css, /\.photo-capture\s*\{\s*bottom:\s*88px/, 'coarse photo-capture bottom: 88px override must be removed');
assert.match(css, /\.touch-pill\s*\{[^}]*min-height:\s*44px/, 'coarse touch-pill must keep >= 44px touch target height');

console.log('touchControls: all thumb cluster, utility strip, camBtn, and Photo Mode checks passed');
