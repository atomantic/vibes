// Pure-Node unit tests for UI audio unavailable state (KeyM notice + Audio Mix card).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

function makeEl(id, { tagName = 'DIV', type = '' } = {}) {
  const classes = new Set();
  const listeners = new Map();
  return {
    id,
    tagName,
    type,
    value: '',
    checked: false,
    disabled: false,
    hidden: false,
    textContent: '',
    innerHTML: '',
    dataset: {},
    style: {},
    attributes: new Map(),
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
      contains: (c) => classes.has(c),
    },
    setAttribute(k, v) { this.attributes.set(k, String(v)); },
    getAttribute(k) { return this.attributes.get(k) ?? null; },
    addEventListener(typeName, fn) {
      if (!listeners.has(typeName)) listeners.set(typeName, []);
      listeners.get(typeName).push(fn);
    },
    dispatch(typeName, ev = {}) {
      for (const fn of listeners.get(typeName) || []) fn(ev);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    contains() { return false; },
    focus() {},
    blur() {},
  };
}

const byId = new Map();
const AUDIO_KEYS = ['volume', 'effectsLevel', 'ambienceLevel', 'musicLevel', 'music', 'muted'];
byId.set('audioMixCard', makeEl('audioMixCard'));
const noteEl = makeEl('audioUnavailableNote', { tagName: 'P' });
noteEl.hidden = true;
byId.set('audioUnavailableNote', noteEl);
for (const key of AUDIO_KEYS) {
  const isCheck = key === 'music' || key === 'muted';
  byId.set(key, makeEl(key, { tagName: 'INPUT', type: isCheck ? 'checkbox' : 'range' }));
  if (!isCheck) byId.set(`${key}-out`, makeEl(`${key}-out`, { tagName: 'OUTPUT' }));
}
const panelEl = makeEl('panel');
panelEl.hidden = true;
byId.set('panel', panelEl);
byId.set('keys', makeEl('keys'));
byId.set('flash', makeEl('flash'));

const matchMediaStub = () => ({ matches: false, addEventListener() {} });
const winListeners = new Map();
globalThis.window = {
  addEventListener(typeName, fn) {
    if (!winListeners.has(typeName)) winListeners.set(typeName, []);
    winListeners.get(typeName).push(fn);
  },
  matchMedia: matchMediaStub,
  innerWidth: 1280,
  innerHeight: 720,
};
globalThis.document = {
  getElementById: (id) => byId.get(id) ?? null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  documentElement: makeEl('html'),
  body: makeEl('body'),
  hidden: false,
  pointerLockElement: null,
};
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '0px' });
globalThis.matchMedia = matchMediaStub;

const { UI, DEFAULTS } = await import('../src/ui.js');

const settings = { ...DEFAULTS };
const changes = [];
let audioOk = false;
const ui = new UI(settings, {
  onChange: (k, v) => changes.push([k, v]),
  onGo: () => {},
  onCheckAudio: () => {
    if (!audioOk) ui.setAudioAvailable(false, 'AudioContext not supported');
    return audioOk;
  },
});

const flashes = [];
ui.flash = (msg) => flashes.push(msg);

// 1. Pressing KeyM when Web Audio fails flashes 'Audio unavailable' and never 'Sound on'
for (const fn of winListeners.get('keydown') || []) {
  fn({ code: 'KeyM', repeat: false, target: { tagName: 'BODY' }, preventDefault() {} });
}
assert.deepEqual(flashes, ['Audio unavailable'], 'KeyM flashes Audio unavailable when Web Audio fails');
assert.equal(settings.muted, false, 'KeyM does not toggle settings.muted when audio is unavailable');
assert.equal(changes.length, 0, 'KeyM does not emit muted change when audio is unavailable');

// 2. Audio Mix card displays the unavailable notice and disables all 6 audio inputs
assert.equal(noteEl.hidden, false, 'audioUnavailableNote is visible when Web Audio fails');
assert.ok(noteEl.textContent.includes('AudioContext not supported'), 'notice includes failure reason');
assert.equal(byId.get('audioMixCard').classList.contains('is-disabled'), true, 'audioMixCard has is-disabled class');
for (const key of AUDIO_KEYS) {
  assert.equal(byId.get(key).disabled, true, `${key} input is disabled when Web Audio fails`);
}

// 3. sync() preserves disabled state after settings reset
ui.sync();
for (const key of AUDIO_KEYS) {
  assert.equal(byId.get(key).disabled, true, `${key} remains disabled after sync()`);
}

// 4. Disabled audio inputs ignore programmatic input events
byId.get('muted').checked = true;
byId.get('muted').dispatch('input');
assert.equal(settings.muted, false, 'disabled muted input does not mutate settings');

// 5. When audio is available, KeyM toggles mute normally and controls are enabled
audioOk = true;
ui.setAudioAvailable(true);
assert.equal(noteEl.hidden, true, 'notice hides when audio is available');
for (const key of AUDIO_KEYS) {
  assert.equal(byId.get(key).disabled, false, `${key} is enabled when audio is available`);
}
for (const fn of winListeners.get('keydown') || []) {
  fn({ code: 'KeyM', repeat: false, target: { tagName: 'BODY' }, preventDefault() {} });
}
assert.equal(flashes.at(-1), 'Sound muted', 'KeyM flashes Sound muted when audio is available');
assert.equal(settings.muted, true, 'KeyM toggles muted when audio is available');

console.log('audioUi: all audio failure UI tests passed');
