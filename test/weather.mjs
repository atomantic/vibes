// Pure-node unit tests for SerathWeather (Ion Squalls, Crystal Storms,
// supercharged jetpack/mining/dash multipliers, lightning bolts, and reset).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { SerathWeather, WEATHER_MODES } = await import('../src/weather.js');

const scene = new THREE.Scene();
const w = new SerathWeather(scene);

assert.deepEqual(WEATHER_MODES, ['auto', 'clear', 'squall', 'storm']);
assert.equal(w.state, 'clear');
assert.equal(w.intensity, 0);
assert.equal(w.jetpackMul, 1);
assert.equal(w.miningMul, 1);

// Clear at boot in auto mode
const anchor = new THREE.Vector3(0, 0, -40);
const events = [];
w.update(0.5, 1.0, { visible: true, outdoors: true, anchor, onEvent: (e, d) => events.push({ e, ...d }) });
assert.equal(w.state, 'clear', 'auto mode starts clear');
assert.equal(w.streaks.count, 0);

// Manual Crystal Storm ramps up, spawns streaks & lightning, boosts jetpack/mining/dash
w.setMode('storm');
for (let i = 0; i < 60; i++) {
  w.update(0.2, i * 0.2, { visible: true, outdoors: true, anchor, onEvent: (e, d) => events.push({ e, ...d }) });
}
assert.equal(w.state, 'storm', 'reaches full Crystal Storm');
assert.ok(w.intensity > 0.95);
assert.ok(w.jetpackMul > 1.5, `supercharges jetpack (${w.jetpackMul.toFixed(2)})`);
assert.ok(w.miningMul > 1.45, `supercharges mining (${w.miningMul.toFixed(2)})`);
assert.ok(w.dashMul > 1.3, `speeds exo-dash (${w.dashMul.toFixed(2)})`);
assert.ok(w.streaks.count > 100, `ion streaks active (${w.streaks.count})`);
assert.ok(events.some((ev) => ev.e === 'state' && ev.state === 'storm'), 'announces storm onset');
assert.ok(events.some((ev) => ev.e === 'thunder'), 'fires lightning/thunder event during storm');

// Reset returns to calm clear state
w.reset();
assert.equal(w.state, 'clear');
assert.equal(w.intensity, 0);
assert.equal(w.streaks.count, 0);
assert.equal(w.bolt.visible, false);

console.log('weather: ion squalls, crystal storms & supercharged bonuses passed');
