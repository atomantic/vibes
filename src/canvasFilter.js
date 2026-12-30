// CSS colour filters for a 2D canvas. Safari ignores ctx.filter, so there the
// same functions are folded into one colour matrix and applied to the pixels.
const PER_FUNCTION = {
  brightness: (v) => [[v, 0, 0, 0], [0, v, 0, 0], [0, 0, v, 0]],
  contrast: (v) => { const o = (1 - v) / 2; return [[v, 0, 0, o], [0, v, 0, o], [0, 0, v, o]]; },
  saturate: (s) => [
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0],
    [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0],
    [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s, 0],
  ],
  sepia: (v) => {
    const k = 1 - Math.min(1, v);
    return [
      [0.393 + 0.607 * k, 0.769 - 0.769 * k, 0.189 - 0.189 * k, 0],
      [0.349 - 0.349 * k, 0.686 + 0.314 * k, 0.168 - 0.168 * k, 0],
      [0.272 - 0.272 * k, 0.534 - 0.534 * k, 0.131 + 0.869 * k, 0],
    ];
  },
  'hue-rotate': (deg) => {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return [
      [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928, 0],
      [0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283, 0],
      [0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072, 0],
    ];
  },
};

// One 3x4 matrix (offsets in 0..1) for a filter string such as
// 'hue-rotate(20deg) saturate(1.2)'. Functions apply left to right.
export function filterMatrix(filter) {
  let m = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];
  for (const [, name, arg] of filter.matchAll(/([a-z-]+)\(\s*([-\d.]+%?)[a-z]*\s*\)/g)) {
    const f = PER_FUNCTION[name];
    if (!f) continue;
    const n = f(arg.endsWith('%') ? parseFloat(arg) / 100 : parseFloat(arg));
    m = n.map((r) => [0, 1, 2, 3].map((c) => r[0] * m[0][c] + r[1] * m[1][c] + r[2] * m[2][c] + (c === 3 ? r[3] : 0)));
  }
  return m;
}

// Draws `image` over the whole canvas of `ctx` through a CSS filter string.
export function drawFiltered(ctx, image, filter, { native = 'filter' in ctx, sourceData = null } = {}) {
  if (!filter || native) {
    if (filter) ctx.filter = filter;
    ctx.drawImage(image, 0, 0);
    if (filter) ctx.filter = 'none';
    return;
  }
  const w = ctx.canvas.width, h = ctx.canvas.height;
  let img, src;
  if (sourceData?.data?.length === w * h * 4) {
    src = sourceData.data;
    img = typeof ctx.createImageData === 'function'
      ? ctx.createImageData(w, h)
      : { width: w, height: h, data: new Uint8ClampedArray(src.length) };
  } else {
    ctx.drawImage(image, 0, 0);
    img = ctx.getImageData(0, 0, w, h);
    src = img.data;
  }
  const d = img.data; // clamps on write
  const [a, b, c] = filterMatrix(filter);
  const a0 = a[0], a1 = a[1], a2 = a[2], a3 = a[3] * 255;
  const b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3] * 255;
  const c0 = c[0], c1 = c[1], c2 = c[2], c3 = c[3] * 255;
  const copyAlpha = src !== d;
  for (let i = 0; i < d.length; i += 4) {
    const r = src[i], g = src[i + 1], u = src[i + 2];
    d[i] = a0 * r + a1 * g + a2 * u + a3;
    d[i + 1] = b0 * r + b1 * g + b2 * u + b3;
    d[i + 2] = c0 * r + c1 * g + c2 * u + c3;
    if (copyAlpha) d[i + 3] = src[i + 3];
  }
  ctx.putImageData(img, 0, 0);
}
