// Unit tests for loadSettings() validation of persisted settings.
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();
const store = mockLocalStorage();
const { loadSettings, saveSettings, resetSettings, DEFAULTS } = await import('../src/ui.js');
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
assert.equal(load({ pace: '3' }).pace, DEFAULTS.pace);
assert.equal(load({ glow: 0.9, muted: true }).glow, 0.9);
assert.equal(load({ muted: true }).muted, true);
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
console.log('settings tests passed');
