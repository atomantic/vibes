// Shared test helpers for pure-Node unit tests: Three.js ESM loader
// registration and an in-memory globalThis.localStorage mock.
import { register } from 'node:module';

let registered = false;

export function registerThreeLoader() {
  if (registered) return;
  registered = true;
  register('./three-loader.mjs', import.meta.url);
}

export function mockLocalStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}
