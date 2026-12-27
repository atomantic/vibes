// Shared ESM loader hook that resolves 'three' and 'three/addons/' to the
// vendored Three.js build for pure-Node unit tests.
const root = new URL('../vendor/three/', import.meta.url).href;

export async function resolve(spec, ctx, next) {
  if (spec === 'three') return { url: root + 'three.module.min.js', shortCircuit: true };
  if (spec.startsWith('three/addons/')) return { url: root + 'addons/' + spec.slice(13), shortCircuit: true };
  return next(spec, ctx);
}
