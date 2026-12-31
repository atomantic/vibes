// Unit tests for loadSettings() validation of persisted settings.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();
const store = mockLocalStorage();
const {
  UI, VISUAL_PRESETS, VISUAL_PRESET_KEYS, detectVisualPreset,
} = await import('../src/ui.js');
const { loadSettings, saveSettings, resetSettings, DEFAULTS } = await import('../src/bootUi.js');
const { SUIT_PRESET_IDS } = await import('../src/player.js');
const { SHIP_CLASS_IDS, SHIP_THEME_IDS } = await import('../src/ships.js');
const KEY = 'lilac-frontier-settings-v1';
const load = (v) => { store.set(KEY, typeof v === 'string' ? v : JSON.stringify(v)); return loadSettings(); };

assert.equal(load({ steps: -1 }).steps, 2);
assert.equal(load({ steps: 0 }).steps, 2);
assert.equal(load({ steps: 3.6 }).steps, 4);
assert.equal(load({ fov: 0 }).fov, 50);
assert.equal(load({ fov: 180 }).fov, 100);
assert.equal(load({ resolution: 0 }).resolution, 0.5);
assert.equal(load({ resolution: 100 }).resolution, 1);
assert.equal(load({ mode: 'fly' }).mode, DEFAULTS.mode);
assert.equal(load({ mode: 'gaze' }).mode, 'gaze');
assert.equal(load({ stationMood: 'invalid' }).stationMood, DEFAULTS.stationMood);
assert.equal(load({ sun: null }).sun, DEFAULTS.sun);
assert.equal('pace' in DEFAULTS, false, 'obsolete pace setting is removed from DEFAULTS');
assert.equal('pace' in load({ pace: 5 }), false, 'legacy numeric pace is ignored on load');
assert.equal('pace' in load({ pace: '3' }), false, 'legacy string pace is ignored on load');
assert.equal(load({ glow: 0.9, muted: true }).glow, 0.9);
assert.equal(load({ muted: true }).muted, true);
assert.equal(DEFAULTS.devTelemetry, false, 'developer telemetry defaults to off');
assert.equal(load({ devTelemetry: true }).devTelemetry, true, 'developer telemetry persists when enabled');
assert.equal(load({ devTelemetry: 'yes' }).devTelemetry, false, 'non-boolean developer telemetry falls back to default');
assert.equal(load({ fps: true }).devTelemetry, false, 'legacy saves keep developer telemetry off');

// Visual presets: all four presets are valid, distinct, and round-trip through loadSettings().
assert.deepEqual(Object.keys(VISUAL_PRESETS), ['classic-cel', 'crisp-ink', 'soft-atmospheric', 'high-contrast']);
assert.equal(detectVisualPreset(DEFAULTS), 'classic-cel', 'DEFAULTS matches Classic Cel preset');
assert.equal(detectVisualPreset({ ...DEFAULTS, exposure: 1.25 }), 'classic-cel', 'Exposure does not invalidate active preset');
for (const [id, preset] of Object.entries(VISUAL_PRESETS)) {
  const merged = { ...DEFAULTS, ...preset.values };
  assert.equal(detectVisualPreset(merged), id, `detectVisualPreset recognizes ${id}`);
  const reloaded = load(merged);
  for (const key of VISUAL_PRESET_KEYS) {
    assert.equal(reloaded[key], preset.values[key], `${id}.${key} survives loadSettings() sanitization`);
  }
}
assert.equal(detectVisualPreset({ ...DEFAULTS, outline: 0.51 }), 'custom', 'tweaking a shader uniform marks preset as custom');

// setFps hides draw calls unless Developer telemetry is enabled.
const fpsBox = { textContent: '' };
const fakeUi = Object.assign(Object.create(UI.prototype), { fpsBox, settings: { ...DEFAULTS } });
fakeUi.setFps(59.6, 142);
assert.equal(fpsBox.textContent, '60 fps', 'Show frame rate omits draw calls by default');
fakeUi.settings.devTelemetry = true;
fakeUi.refreshFps();
assert.equal(fpsBox.textContent, '60 fps · 142 draw calls', 'Developer telemetry appends draw-call count');
fakeUi.settings.devTelemetry = false;
fakeUi.refreshFps();
assert.equal(fpsBox.textContent, '60 fps', 'Disabling Developer telemetry hides draw-call count immediately');
for (const key of ['musicLevel', 'effectsLevel', 'ambienceLevel']) {
  assert.equal(load({ [key]: -1 })[key], 0);
  assert.equal(load({ [key]: 2 })[key], 1);
  assert.equal(load({ music: false })[key], DEFAULTS[key], 'legacy saves keep the new defaults');
}
assert.equal(load({ music: false }).music, false);
for (const bad of ['null', '42', '"x"', '[1,2]', '{oops']) {
  assert.deepEqual(load(bad), { ...DEFAULTS }, `non-object ${bad} falls back to defaults`);
}
for (const [key, ids] of [['suitTheme', SUIT_PRESET_IDS], ['shipClass', SHIP_CLASS_IDS], ['shipTheme', SHIP_THEME_IDS]]) {
  for (const id of ids) {
    saveSettings({ ...DEFAULTS, [key]: id });
    assert.equal(loadSettings()[key], id, `${key} ${id} survives a reload`);
  }
}
// Reset must use fresh defaults, not a read of potentially undeletable saved settings.
const initialMatchMedia = globalThis.matchMedia;
const initialRemoveItem = globalThis.localStorage.removeItem;
try {
  globalThis.matchMedia = (query) => ({ matches: query === '(prefers-reduced-motion: reduce)' });
  store.delete(KEY);
  assert.deepEqual(loadSettings(), { ...DEFAULTS, headBob: false }, 'first visit respects reduced motion');
  load({ fov: 85, headBob: true });
  globalThis.localStorage.removeItem = () => { throw Object.assign(new Error('read-only storage'), { name: 'SecurityError' }); };
  const reset = resetSettings();
  assert.deepEqual(reset, { ...DEFAULTS, headBob: false }, 'failed removal still resets live settings');
  assert.equal(loadSettings().fov, 85, 'fixture still holds the old saved settings after refused removal');
  assert.equal(loadSettings().headBob, true, 'explicit saved choice remains readable');
  globalThis.matchMedia = () => ({ matches: false });
  assert.deepEqual(resetSettings(), DEFAULTS, 'normal-motion reset also ignores undeletable saved values');
  globalThis.localStorage.removeItem = initialRemoveItem;
  assert.deepEqual(resetSettings(), DEFAULTS, 'normal removal returns fresh defaults');
  assert.equal(store.has(KEY), false, 'successful reset clears saved settings');
} finally {
  globalThis.localStorage.removeItem = initialRemoveItem;
  if (initialMatchMedia === undefined) delete globalThis.matchMedia;
  else globalThis.matchMedia = initialMatchMedia;
}

// Regression contract: resetting settings mid-intro must not call intro.finish().
const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const modeBlock = mainSrc.slice(mainSrc.indexOf("case 'mode':"), mainSrc.indexOf("case 'stationMood':"));
assert.match(
  modeBlock,
  /if\s*\(\s*intro\?\.running\s*&&\s*value\s*!==\s*controls\.mode\s*\)\s*intro\.finish\(true\)/,
  "apply('mode') only calls intro.finish(true) when actually switching away from the current mode",
);
const resetBlock = mainSrc.slice(mainSrc.indexOf('onResetSettings:'), mainSrc.indexOf('onResetAll:'));
assert.match(
  resetBlock,
  /k\s*===\s*'mode'\s*&&\s*\(\s*intro\?\.running\s*\|\|/,
  'onResetSettings skips mode application while intro.running is true',
);
console.log('settings tests passed');
