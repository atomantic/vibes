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
    removeAttribute(k) { this.attributes.delete(k); },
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

// --- Title / Sky Run actual callback & syncSound tests ---------------------
const { Sound, ensureAudioAvailable, createSoundToggle } = await import('../src/audio.js');
const { SkyRun } = await import('../src/skyRun.js');

const titleScreenEl = makeEl('titleScreen');
titleScreenEl.hidden = false;
byId.set('titleScreen', titleScreenEl);
const titleSoundBtn = makeEl('titleSound', { tagName: 'BUTTON' });
byId.set('titleSound', titleSoundBtn);
const raceSoundBtn = makeEl('raceSound', { tagName: 'BUTTON' });
byId.set('raceSound', raceSoundBtn);
for (const id of ['titleRun', 'exitRun', 'routes', 'hold', 'resumeRun', 'retry']) {
  byId.set(id, makeEl(id, { tagName: 'BUTTON' }));
}
const gaugeEl = makeEl('twistGauge');
gaugeEl.querySelector = () => makeEl('span');
byId.set('twistGauge', gaugeEl);
const flightEl = makeEl('flight');
flightEl.querySelector = () => makeEl('div');
byId.set('flight', flightEl);

function makeMinimalAudioCtx() {
  const param = (v = 0) => ({
    value: v,
    setTargetAtTime() {},
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    cancelScheduledValues() {},
  });
  return class WorkingCtx {
    constructor() {
      this.currentTime = 1;
      this.sampleRate = 8000;
      this.state = 'running';
      this.destination = { connect() {} };
      this.listener = {
        positionX: param(), positionY: param(), positionZ: param(),
        forwardX: param(), forwardY: param(), forwardZ: param(),
        upX: param(), upY: param(), upZ: param(),
      };
    }
    _node(params = []) {
      const n = { connect(d) { return d; }, disconnect() {}, start() {}, stop() {} };
      for (const p of params) n[p] = param(0);
      return n;
    }
    resume() { return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
    createGain() { const n = this._node(['gain']); n.gain.value = 1; return n; }
    createOscillator() { return this._node(['frequency', 'detune']); }
    createBufferSource() { const n = this._node(['playbackRate', 'detune']); n.playbackRate.value = 1; return n; }
    createBiquadFilter() { return this._node(['frequency', 'Q', 'gain']); }
    createPanner() { return this._node(['positionX', 'positionY', 'positionZ']); }
    createConvolver() { return this._node(); }
    createDynamicsCompressor() { return this._node(['threshold', 'knee', 'ratio', 'attack', 'release']); }
    createBuffer(ch, len, sr) {
      const data = Array.from({ length: ch }, () => new Float32Array(len));
      return { duration: len / sr, length: len, getChannelData: (i) => data[i] };
    }
  };
}

function bindTitleRaceFixture(sound) {
  const localSettings = { ...DEFAULTS, muted: false };
  const applied = [];
  const localFlashes = [];
  const keyListeners = [];
  const prevAdd = globalThis.window.addEventListener;
  globalThis.window.addEventListener = (typeName, fn) => {
    if (typeName === 'keydown') keyListeners.push(fn);
  };
  const skyRun = Object.create(SkyRun.prototype);
  skyRun.sound = sound;
  skyRun.mode = 'title';
  skyRun.buildPicker = () => {};
  skyRun.applyFilters = () => {};
  skyRun.refreshPicker = () => {};
  skyRun.show = () => {};
  skyRun.pause = () => {};
  skyRun.start = () => {};
  skyRun.navigate = () => {};

  const onUnavailable = (reason) => {
    ui.setAudioAvailable(false, reason);
    skyRun.syncSound();
  };
  sound.setUnavailableHandler(onUnavailable);

  const toggleSound = createSoundToggle({
    sound,
    settings: localSettings,
    applyMuted: (muted) => {
      applied.push(muted);
      sound.setMuted(muted);
    },
    syncUI: () => ui.sync(),
    syncSkyRun: () => skyRun.syncSound(),
    onUnavailable,
    flash: (msg) => localFlashes.push(msg),
  });
  try {
    skyRun.bind(toggleSound);
  } finally {
    globalThis.window.addEventListener = prevAdd;
  }
  skyRun.syncSound();
  return {
    skyRun,
    settings: localSettings,
    applied,
    flashes: localFlashes,
    pressKeyM() {
      for (const fn of keyListeners) {
        fn({ code: 'KeyM', repeat: false, preventDefault() {} });
      }
    },
  };
}

const savedWarn = console.warn;
console.warn = () => {};
try {
  // 6. Ordinary default title startup with unsupported Web Audio (no AudioContext)
  delete globalThis.window.AudioContext;
  delete globalThis.window.webkitAudioContext;
  ui.setAudioAvailable(true);
  const unsupportedSound = new Sound();
  const f1 = bindTitleRaceFixture(unsupportedSound);
  unsupportedSound.unlock();

  assert.equal(unsupportedSound.disabled, true, 'unsupported Web Audio disables Sound');
  assert.equal(titleSoundBtn.disabled, true, 'titleSound is disabled when Web Audio is unsupported');
  assert.equal(titleSoundBtn.getAttribute('aria-pressed'), null, 'titleSound omits aria-pressed when disabled');
  assert.equal(titleSoundBtn.getAttribute('aria-label'), 'Audio unavailable', 'titleSound aria-label reflects unavailable state');
  assert.equal(raceSoundBtn.disabled, true, 'raceSound is disabled when Web Audio is unsupported');
  assert.equal(raceSoundBtn.textContent, 'Audio unavailable', 'raceSound renders Audio unavailable instead of Sound on/off');
  assert.equal(raceSoundBtn.getAttribute('aria-pressed'), null, 'raceSound omits aria-pressed when disabled');

  f1.pressKeyM();
  assert.equal(f1.settings.muted, false, 'title KeyM does not flip settings.muted when audio is unavailable');
  assert.equal(f1.applied.length, 0, 'title KeyM does not persist muted preference when audio is unavailable');
  assert.equal(f1.flashes.at(-1), 'Audio unavailable', 'title KeyM flashes Audio unavailable');

  f1.skyRun.mode = 'select';
  f1.pressKeyM();
  assert.equal(f1.settings.muted, false, 'race KeyM does not flip settings.muted when audio is unavailable');
  assert.equal(f1.applied.length, 0, 'race KeyM does not persist muted preference when audio is unavailable');
  assert.equal(f1.flashes.at(-1), 'Audio unavailable', 'race KeyM flashes Audio unavailable');

  // 7. Initial failure gesture: AudioContext throws on first title KeyM press
  let ctorAttempts = 0;
  globalThis.window.AudioContext = class FailingCtx {
    constructor() {
      ctorAttempts++;
      throw new Error('Audio hardware blocked');
    }
  };
  ui.setAudioAvailable(true);
  const failingSound = new Sound();
  const f2 = bindTitleRaceFixture(failingSound);
  assert.equal(failingSound.disabled, false, 'Sound is not disabled before initial gesture');
  assert.equal(titleSoundBtn.disabled, false, 'titleSound starts enabled before failing gesture');

  f2.pressKeyM();
  assert.equal(ctorAttempts, 1, 'initial KeyM attempts AudioContext once');
  assert.equal(failingSound.disabled, true, 'initial failing gesture disables Sound');
  assert.equal(f2.settings.muted, false, 'initial failing title KeyM does not flip settings.muted');
  assert.equal(f2.applied.length, 0, 'initial failing title KeyM does not persist muted preference');
  assert.equal(f2.flashes.at(-1), 'Audio unavailable', 'initial failing title KeyM flashes Audio unavailable');
  assert.equal(titleSoundBtn.disabled, true, 'titleSound disables immediately on initial failure gesture');
  assert.equal(titleSoundBtn.getAttribute('aria-pressed'), null, 'titleSound clears aria-pressed on initial failure gesture');
  assert.equal(raceSoundBtn.disabled, true, 'raceSound disables immediately on initial failure gesture');
  assert.equal(raceSoundBtn.textContent, 'Audio unavailable', 'raceSound updates to Audio unavailable on initial failure gesture');
  assert.equal(noteEl.hidden, false, 'Audio Mix unavailable notice also becomes visible on initial failure gesture');
  assert.equal(ensureAudioAvailable(failingSound), false, 'shared guard continues returning false without retrying');
  assert.equal(ctorAttempts, 1, 'shared guard never retries failed AudioContext');

  // 8. Normal Web Audio preserves title & race mute behavior
  globalThis.window.AudioContext = makeMinimalAudioCtx();
  ui.setAudioAvailable(true);
  const workingSound = new Sound();
  const f3 = bindTitleRaceFixture(workingSound);
  assert.equal(titleSoundBtn.disabled, false, 'titleSound is enabled when Web Audio works');
  assert.equal(titleSoundBtn.getAttribute('aria-pressed'), 'true', 'titleSound aria-pressed is true when unmuted');
  assert.equal(raceSoundBtn.textContent, 'Sound on', 'raceSound shows Sound on when unmuted');
  assert.equal(raceSoundBtn.getAttribute('aria-pressed'), 'true', 'raceSound aria-pressed is true when unmuted');

  f3.pressKeyM();
  assert.equal(f3.settings.muted, true, 'title KeyM mutes when Web Audio works');
  assert.deepEqual(f3.applied, [true], 'title KeyM persists muted=true');
  assert.equal(titleSoundBtn.getAttribute('aria-pressed'), 'false', 'titleSound aria-pressed becomes false when muted');
  assert.equal(raceSoundBtn.textContent, 'Sound off', 'raceSound shows Sound off when muted');
  assert.equal(raceSoundBtn.getAttribute('aria-pressed'), 'false', 'raceSound aria-pressed becomes false when muted');

  f3.skyRun.mode = 'race';
  f3.pressKeyM();
  assert.equal(f3.settings.muted, false, 'race KeyM unmutes when Web Audio works');
  assert.deepEqual(f3.applied, [true, false], 'race KeyM persists muted=false');
  assert.equal(titleSoundBtn.getAttribute('aria-pressed'), 'true', 'titleSound aria-pressed returns to true');
  assert.equal(raceSoundBtn.textContent, 'Sound on', 'raceSound returns to Sound on');
} finally {
  console.warn = savedWarn;
}

console.log('audioUi: all audio failure UI tests passed');
