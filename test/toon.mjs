// Node test for Toon (src/builder.js): cloned materials must keep the shader
// hooks, stay registered and follow setSteps().
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const { Toon } = await import('../src/builder.js');
const { PHOTO_FILTERS } = await import('../src/post.js');

assert.deepEqual(PHOTO_FILTERS, ['Standard', 'Noir Ink', 'Violet Dream', 'Amber Dusk', 'Moebius Ink'], 'Photo Mode filter presets are exported');

const toon = new Toon();
toon.setSteps(3);
const g = toon.gradient;
toon.setSteps(3);
assert.equal(toon.gradient, g, 'setSteps with an unchanged value is a no-op');

const base = toon.make({ color: 0x336699 });
const c1 = base.clone();
const c2 = c1.clone();
for (const c of [c1, c2]) {
  assert.ok(toon.materials.includes(c), 'clone is registered');
  assert.equal(c.customProgramCacheKey(), 'lilac-toon', 'clone keeps the cache key');
  assert.equal(typeof c.onBeforeCompile, 'function');
  assert.notEqual(c, base);
  assert.equal(c.color.getHex(), 0x336699, 'clone copies properties');
}
c1.color.setHex(0xffffff);
assert.equal(base.color.getHex(), 0x336699, 'clone does not share state');

toon.setSteps(4);
for (const m of toon.materials) assert.equal(m.gradientMap, toon.gradient, 'gradientMap follows setSteps');
console.log('toon tests passed');
