// Offline play: hand the service worker the list of files the page loaded, so
// it can keep a copy of each. A deploy brings a new worker with a new, empty
// cache that takes over mid-visit, so the list is sent again whenever control
// changes. `schedule` picks when each send runs.
//
// Also tracks when a newer worker replaces this page's original controller so
// a failed lazy dynamic import on an old release can trigger a single,
// online-only, cooldown-guarded reload instead of leaving the page broken.
const RELOAD_STORAGE_KEY = 'solistation:release-reload-at';
const DEFAULT_RELOAD_COOLDOWN_MS = 30_000;
const MODULE_LOAD_ERROR_RE = /dynamically imported module|importing a module script|failed to fetch|does not provide an export|import not found|importing binding name .* not found|load failed/i;

function isModuleLoadError(err) {
  if (!err) return false;
  const msg = typeof err === 'string' ? err : `${err.name || ''} ${err.message || ''}`;
  return MODULE_LOAD_ERROR_RE.test(msg);
}

export function keepOffline(container, listUrls, schedule = (run) => run(), options = {}) {
  let registration;
  let hadController = Boolean(container?.controller);
  let stale = false;
  let reloading = false;
  const {
    reload = () => globalThis.location?.reload?.(),
    isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
    storage = (() => { try { return globalThis.sessionStorage; } catch { return null; } })(),
    now = () => Date.now(),
    cooldownMs = DEFAULT_RELOAD_COOLDOWN_MS,
  } = options || {};

  // A hard reload leaves the page uncontrolled, so fall back to the active worker.
  const send = () => (container.controller ?? registration?.active)?.postMessage({ precache: listUrls() });
  const queue = () => schedule(send);
  container.addEventListener('controllerchange', () => {
    if (hadController) stale = true;
    hadController = true;
    queue();
  });
  container.register('./sw.js').then(() => container.ready).then((reg) => {
    registration = reg;
    queue();
  }).catch(() => { /* offline support is optional */ });

  const isStale = () => stale || Boolean(registration?.waiting);

  const trySafeReload = () => {
    if (reloading || !isOnline()) return false;
    if (typeof storage?.getItem !== 'function' || typeof storage?.setItem !== 'function') return false;
    const ts = now();
    const stamp = String(ts);
    try {
      const prev = Number(storage.getItem(RELOAD_STORAGE_KEY) || 0);
      if (Number.isFinite(prev) && prev > 0 && ts - prev < cooldownMs) return false;
      storage.setItem(RELOAD_STORAGE_KEY, stamp);
      if (storage.getItem(RELOAD_STORAGE_KEY) !== stamp) return false;
    } catch {
      return false;
    }
    reloading = true;
    reload();
    return true;
  };

  const recoverOnFailure = async (err) => {
    if (reloading || !isOnline() || !isModuleLoadError(err)) return false;
    if (isStale()) return trySafeReload();
    if (typeof registration?.update !== 'function') return false;
    try {
      await registration.update();
    } catch {
      return false;
    }
    if (isStale()) return trySafeReload();
    return false;
  };

  return { isStale, recoverOnFailure };
}
