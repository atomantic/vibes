// Seeded RNG and lightweight 2D value noise. No external dependencies.

export function rng(seed = 1) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (lo, hi) => Math.floor(lo + (hi - lo + 1) * next()),
    chance: (p) => next() < p,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    sign: () => (next() < 0.5 ? -1 : 1),
  };
}

function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t) => t * t * (3 - 2 * t);

export function noise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  const u = smooth(xf), v = smooth(yf);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

export function fbm(x, y, octaves = 4, lacunarity = 2.05, gain = 0.5) {
  let amp = 0.5, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x, y);
    norm += amp;
    x = x * lacunarity + 17.3;
    y = y * lacunarity + 9.1;
    amp *= gain;
  }
  return sum / norm;
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));

// Whether a keydown aimed at `el` must be ignored by the movement controls.
// Text fields swallow everything; a focused button only keeps Space/Enter so
// keyboard users can activate it while WASD/arrows keep driving movement.
export function keyBlockedByTarget(el, code) {
  const tag = el?.tagName;
  if (!tag) return false;
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(tag)) return true;
  return tag === 'BUTTON' && (code === 'Space' || code === 'Enter');
}

// Camera FOV zoom factor for distance-based LOD and effect culling (>= 1).
// Matches the 70-degree baseline FOV used by groveFar in src/biomes.js.
export function cameraZoomScale(camera) {
  if (!camera?.getEffectiveFOV) return 1;
  return Math.max(1, 0.7 / Math.tan((camera.getEffectiveFOV() * Math.PI) / 360));
}

// Hysteresis squared-distance gate for distant instanced effects.
// Returns true while outdoors and within the zoom-scaled enter/exit radius.
export function inEffectRange(anchor, target, { enter, exit, active = false, outdoors = true, zoom = 1 } = {}) {
  if (!outdoors) return false;
  if (!anchor) return true;
  const r = (active ? exit : enter) * zoom;
  const dx = anchor.x - target.x;
  const dy = (anchor.y ?? 0) - (target.y ?? 0);
  const dz = anchor.z - target.z;
  return dx * dx + dy * dy + dz * dz <= r * r;
}
