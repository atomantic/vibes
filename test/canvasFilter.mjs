// The Safari stand-in for CSS canvas filters must agree with the CSS definitions.
import assert from 'node:assert/strict';
import { filterMatrix, drawFiltered } from '../src/canvasFilter.js';

const run = (filter, rgb) => filterMatrix(filter).map((r) => r[0] * rgb[0] + r[1] * rgb[1] + r[2] * rgb[2] + r[3]);
const near = (got, want, what) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.004, `${what}: ${got} vs ${want}`));

near(run('hue-rotate(0deg) saturate(1) brightness(1) contrast(1)', [0.2, 0.5, 0.8]), [0.2, 0.5, 0.8], 'identity');
near(run('brightness(.5)', [0.2, 0.5, 0.8]), [0.1, 0.25, 0.4], 'brightness');
near(run('contrast(200%)', [0.5, 0.25, 0.6]), [0.5, 0, 0.7], 'contrast');
near(run('saturate(0)', [1, 0, 0]), [0.213, 0.213, 0.213], 'saturate');
near(run('hue-rotate(360deg)', [0.2, 0.5, 0.8]), [0.2, 0.5, 0.8], 'full turn');
near(run('hue-rotate(-90deg)', [0.5, 0.5, 0.5]), [0.5, 0.5, 0.5], 'grey keeps its colour');
near(run('brightness(.5) contrast(2)', [0.8, 0.8, 0.8]), [0.3, 0.3, 0.3], 'order');

const px = new Uint8ClampedArray([100, 200, 50, 255]);
const ctx = { canvas: { width: 1, height: 1 }, drawImage() {}, getImageData: () => ({ data: px }), putImageData() {} };
drawFiltered(ctx, null, 'brightness(.5)');
assert.deepEqual([...px], [50, 100, 25, 255], 'pixels change and alpha stays');

// Pre-extracted sourceData skips drawImage and getImageData while producing identical pixels.
const sample = new Uint8ClampedArray([
  100, 200, 50, 255,
  12, 88, 240, 200,
  255, 10, 128, 128,
  0, 0, 0, 255,
]);
const filters = [
  'hue-rotate(24deg) saturate(1.25) brightness(0.92)',
  'sepia(0.6) contrast(1.4) brightness(1.1)',
  'hue-rotate(-110deg) saturate(0.45)',
];
for (const filter of filters) {
  const refData = new Uint8ClampedArray(sample);
  let refOut = null;
  const refCtx = {
    canvas: { width: 2, height: 2 },
    drawImage() {},
    getImageData: () => ({ width: 2, height: 2, data: refData }),
    putImageData(img) { refOut = new Uint8ClampedArray(img.data); },
  };
  drawFiltered(refCtx, {}, filter, { native: false });

  const srcCopy = new Uint8ClampedArray(sample);
  const sourceData = { width: 2, height: 2, data: srcCopy };
  let drawCalls = 0, getCalls = 0, fastOut = null;
  const fastCtx = {
    canvas: { width: 2, height: 2 },
    drawImage() { drawCalls++; },
    getImageData() { getCalls++; throw new Error('should not call getImageData when sourceData is passed'); },
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(img) { fastOut = new Uint8ClampedArray(img.data); },
  };
  drawFiltered(fastCtx, {}, filter, { native: false, sourceData });
  assert.equal(drawCalls, 0, `sourceData skips drawImage for ${filter}`);
  assert.equal(getCalls, 0, `sourceData skips getImageData for ${filter}`);
  assert.deepEqual([...fastOut], [...refOut], `sourceData output matches standard fallback for ${filter}`);
  assert.deepEqual([...srcCopy], [...sample], `sourceData is not mutated for ${filter}`);
}

console.log('canvas filter tests passed');
