// Shared keyed async action lock manager. Deduplicates concurrent invocations
// by action key and always releases the lock in a finally block.
export class ActionLock {
  constructor() {
    this._active = new Map();
  }

  isLocked(key) {
    return this._active.has(key);
  }

  // Runs `fn` under `key` when unlocked. Concurrent calls with the same key
  // are ignored and return null. Synchronous functions release immediately;
  // promise-returning functions release in a finally block.
  run(key, fn, { onStateChange = null } = {}) {
    if (this._active.has(key)) return null;
    const token = {};
    this._active.set(key, token);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (this._active.get(key) === token) {
        this._active.delete(key);
        onStateChange?.(false);
      }
    };
    let result;
    try {
      onStateChange?.(true);
      result = fn();
    } catch (err) {
      release();
      return Promise.reject(err);
    }
    if (result && typeof result.then === 'function') {
      return Promise.resolve(result).finally(release);
    }
    release();
    return Promise.resolve(result);
  }
}
