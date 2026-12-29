// Pure-node unit tests for SerathWeather (Ion Squalls, Crystal Storms,
// supercharged jetpack/mining/dash multipliers, lightning bolts, and reset).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { SerathWeather, WEATHER_MODES } = await import('../src/weather.js');
const { bakeField, FIELD_HALF } = await import('../src/field.js');

const scene = new THREE.Scene();
const w = new SerathWeather(scene);

assert.deepEqual(WEATHER_MODES, ['auto', 'clear', 'squall', 'storm']);
assert.equal(w.state, 'clear');
assert.equal(w.intensity, 0);
assert.equal(w.jetpackMul, 1);
assert.equal(w.miningMul, 1);

// Announced percentages are the full-storm values, even before the storm has ramped
assert.deepEqual(w.peakBonusPct, { jetpack: 55, mining: 50 });
w.skillBonus = 2; // Choir Attunement
assert.deepEqual(w.peakBonusPct, { jetpack: 110, mining: 100 });
w.skillBonus = 1;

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

// Verify ground === null fallback uses anchor.y - 1.6 + 0.05 for splashes
{
  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  w.splashes.getMatrixAt(0, mat);
  pos.setFromMatrixPosition(mat);
  assert.ok(Math.abs(pos.y - (anchor.y - 1.6 + 0.05)) < 1e-5, 'null ground uses anchor.y - 1.6 + 0.05');
}

// Full-intensity multipliers match the announced percentages
w.update(0, 12, { anchor });
assert.equal(Math.round((w.jetpackMul - 1) * 100), w.peakBonusPct.jetpack);
assert.equal(Math.round((w.miningMul - 1) * 100), w.peakBonusPct.mining);

// Reset returns to calm clear state
w.reset();
assert.equal(w.state, 'clear');
assert.equal(w.intensity, 0);
assert.equal(w.streaks.count, 0);
assert.equal(w.bolt.visible, false);

// Splash height caching when anchor is stationary, invalidation on respawn / anchor move / reset
{
  let groundCalls = 0;
  const mockGround = (x, z) => {
    groundCalls++;
    return Math.sin(x * 0.05) + Math.cos(z * 0.05);
  };
  const cw = new SerathWeather(new THREE.Scene(), { ground: mockGround });
  cw.setMode('storm');
  const pos = new THREE.Vector3(10, 2, -20);

  // Instant full storm (dt=0 sets intensity=1 without advancing ages)
  cw.update(0, 1.0, { visible: true, outdoors: true, anchor: pos });
  const splashCount = cw.splashes.count;
  const mistCount = cw.mist.count;
  assert.equal(splashCount, 120, 'full storm activates all 120 splashes');
  assert.equal(mistCount, 44, 'full storm activates all 44 mist puffs');
  // First active frame: splashes (120) + mist (44)
  assert.equal(groundCalls, splashCount + mistCount, 'cold splash cache samples all active splashes + mist');

  // Stationary anchor with tiny dt so no splash respawns: 0 splash ground calls, only mist calls
  for (const sp of cw._splashPool) sp.age = 0;
  groundCalls = 0;
  cw.update(0.01, 1.01, { visible: true, outdoors: true, anchor: pos });
  assert.equal(groundCalls, mistCount, 'stationary anchor reuses cached splash heights (0 splash ground calls)');

  // Trigger respawn on all splashes (dt >= max dur of 0.5s) while anchor stays stationary
  groundCalls = 0;
  cw.update(0.55, 1.56, { visible: true, outdoors: true, anchor: pos });
  assert.equal(groundCalls, splashCount + mistCount, 'respawning splashes invalidate cache and resample ground');

  // Move anchor.x / anchor.z with tiny dt (no respawns): invalidates all splash cache entries
  for (const sp of cw._splashPool) sp.age = 0;
  pos.x += 5.0;
  pos.z -= 3.0;
  groundCalls = 0;
  cw.update(0.01, 1.57, { visible: true, outdoors: true, anchor: pos });
  assert.equal(groundCalls, splashCount + mistCount, 'moving anchor invalidates cached splash heights');

  // Verify splash matrix Y matches ground(wx, wz) + 0.05
  const mat = new THREE.Matrix4();
  const out = new THREE.Vector3();
  cw.splashes.getMatrixAt(0, mat);
  out.setFromMatrixPosition(mat);
  const sp0 = cw._splashPool[0];
  const expectedY = Math.sin((pos.x + sp0.ox) * 0.05) + Math.cos((pos.z + sp0.oz) * 0.05) + 0.05;
  assert.ok(Math.abs(out.y - expectedY) < 1e-5, 'cached splash Y matches ground(wx, wz) + 0.05');

  // Reset clears cached splash heights so next weather cycle recomputes cleanly
  cw.reset();
  for (const sp of cw._splashPool) {
    assert.equal(sp.gy, undefined, 'reset clears cached splash gy');
    assert.ok(Number.isNaN(sp.gx) && Number.isNaN(sp.gz), 'reset clears cached splash gx/gz');
  }
  for (const sp of cw._splashPool) sp.age = 0;
  groundCalls = 0;
  cw.update(0, 2.0, { visible: true, outdoors: true, anchor: pos });
  assert.equal(groundCalls, splashCount + mistCount, 'post-reset storm resamples all splash heights');
}

// Baked field.height(x, z) lookup with fallback outside [-FIELD_HALF, FIELD_HALF]
{
  const procedural = (x, z) => x * 0.01 - z * 0.005 - 2.0;
  const field = bakeField({
    height: procedural,
    clear: () => 0,
    spots: [],
  });
  let fallbackCalls = 0;
  const weatherGround = (x, z) => field.height(x, z) ?? (fallbackCalls++, procedural(x, z));
  const bw = new SerathWeather(new THREE.Scene(), { ground: weatherGround });
  bw.setMode('storm');

  // Inside baked bounds: 0 fallback calls and finite splash Y
  const insideAnchor = new THREE.Vector3(25, 0, -30);
  bw.update(0, 1.0, { visible: true, outdoors: true, anchor: insideAnchor });
  assert.equal(fallbackCalls, 0, 'in-bounds weather uses baked field.height with 0 fallback calls');

  const mat = new THREE.Matrix4();
  const out = new THREE.Vector3();
  for (let i = 0; i < bw.splashes.count; i++) {
    bw.splashes.getMatrixAt(i, mat);
    out.setFromMatrixPosition(mat);
    assert.ok(Number.isFinite(out.y), 'in-bounds splash Y is finite');
  }

  // Outside baked bounds: field.height returns undefined -> falls back without NaN
  const outsideAnchor = new THREE.Vector3(FIELD_HALF + 80, 0, FIELD_HALF + 80);
  assert.equal(field.height(outsideAnchor.x, outsideAnchor.z), undefined, 'field.height returns undefined outside bounds');
  bw.update(0.01, 1.01, { visible: true, outdoors: true, anchor: outsideAnchor });
  assert.ok(fallbackCalls > 0, 'out-of-bounds weather falls back to procedural groundHeight');
  for (let i = 0; i < bw.splashes.count; i++) {
    bw.splashes.getMatrixAt(i, mat);
    out.setFromMatrixPosition(mat);
    const sp = bw._splashPool[i];
    const expected = procedural(outsideAnchor.x + sp.ox, outsideAnchor.z + sp.oz) + 0.05;
    assert.ok(Number.isFinite(out.y), 'out-of-bounds splash Y is finite (no NaN)');
    assert.ok(Math.abs(out.y - expected) < 1e-4, 'out-of-bounds splash Y matches fallback height');
  }
}

console.log('weather: ion squalls, crystal storms, baked heightmap & splash cache passed');
