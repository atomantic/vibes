export function samePose(a, b) {
  return Boolean(a && b)
    && a.x === b.x
    && a.y === b.y
    && a.z === b.z
    && a.yaw === b.yaw
    && a.pitch === b.pitch;
}

export function createPoseSaveCache() {
  let last = null;
  return {
    get last() { return last; },
    matches(pose) { return samePose(last, pose); },
    remember(pose) {
      last = pose
        ? { x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, pitch: pose.pitch }
        : null;
    },
    clear() { last = null; },
  };
}

// A title-skipped boot may have to mount its saved realm before validating the
// position. Until that completes, neither game input nor any save path may
// replace the saved position with the default spawn. A failed boot stays locked
// for this document; a fresh page load has a fresh module map and can retry.
export function createPositionRestoreGate(enabled) {
  let phase = enabled ? 'pending' : 'idle';
  return {
    get pending() { return phase === 'pending'; },
    get blocked() { return phase === 'pending' || phase === 'failed'; },
    get failed() { return phase === 'failed'; },
    async restore(saved, { needsRealm, ensureRealm, isCurrent, validate, teleport }) {
      if (phase !== 'pending') return;
      try {
        // Read once, before the first await. Never resolve a later value written
        // by autosave, or replace a different expedition from another tab.
        const captured = saved ? Object.freeze({ ...saved }) : null;
        if (captured) {
          const realm = needsRealm(captured);
          if (realm) await ensureRealm(captured);
          if (!isCurrent()) throw new Error('The saved position changed while loading');
          const destination = validate(captured);
          if (realm && !destination) throw new Error('The saved realm position is not available');
          // Keep the existing invalid surface-position fallback. A deferred
          // realm failure is different: do not silently fall back and save it.
          if (destination) teleport(destination);
        }
        phase = 'done';
      } catch (err) {
        phase = 'failed';
        throw err;
      }
    },
  };
}
