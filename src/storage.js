// Centralized safe localStorage service.
// Owns all localStorage reads, writes, removals, JSON parsing, startup health
// probing, corrupt-save quarantine/write-locking, and throttled failure alerts.

export const STORAGE_STATES = Object.freeze({
  OK: 'ok',
  UNAVAILABLE: 'unavailable',
  QUOTA_EXCEEDED: 'quota-exceeded',
  CORRUPT: 'corrupt',
});

export const CODEX_BACKUP_KEY = 'solistation-codex-v1-backup';
export const PROBE_KEY = 'solistation-storage-probe-v1';
const WARN_COOLDOWN_MS = 12000;

const CODEX_ARRAY_FIELDS = new Set([
  'zones', 'crystals', 'crystalTypes', 'logs', 'milestones', 'gates', 'hullNodes',
  'circuitMedals', 'echoShards', 'starCatches', 'resonance', 'songs',
  'gear', 'upgrades', 'caches', 'heard', 'scannedBio', 'skills', 'dispatches',
  'visitedSystems', 'fieldSurveys', 'roosts', 'dials',
]);
const CODEX_COUNT_FIELDS = new Set(['orbBest', 'orbBestStreak', 'goldenGoals', 'bellStrikes']);
const CODEX_BOOL_FIELDS = new Set([
  'synthCalibrated', 'finaleCompleted', 'crewMet',
  'podHoloCycled', 'medScanned', 'hydroMisted', 'wreckSalvaged',
]);

function validateCodexBackup(parsed, { allowEmpty = false } = {}) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      hasProgress: false,
      error: 'invalid-structure',
      message: 'Save data must be a JSON object (for example, {"zones":[...]}).',
    };
  }
  let recognizedFields = 0;
  let hasProgress = false;
  for (const [k, val] of Object.entries(parsed)) {
    if (k === 'expedition') {
      if (typeof val !== 'string' || val.length === 0) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "expedition" must be a non-empty string.' };
      }
      recognizedFields += 1;
    } else if (CODEX_ARRAY_FIELDS.has(k)) {
      if (!Array.isArray(val)) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: `Save field "${k}" must be an array.` };
      }
      recognizedFields += 1;
      if (k === 'visitedSystems') {
        if (val.some((id) => typeof id === 'string' && id.length > 0 && id !== 'solis-iv')) hasProgress = true;
      } else if (k === 'dials') {
        if (val.some((v) => Number.isInteger(v) && v > 0)) hasProgress = true;
      } else if (val.length > 0) {
        hasProgress = true;
      }
    } else if (CODEX_COUNT_FIELDS.has(k)) {
      if (!Number.isInteger(val) || val < 0) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: `Save field "${k}" must be a non-negative integer.` };
      }
      recognizedFields += 1;
      if (val > 0) hasProgress = true;
    } else if (k === 'roverBestSec') {
      if (val !== null && (!Number.isFinite(val) || val <= 0)) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "roverBestSec" must be null or a positive number.' };
      }
      recognizedFields += 1;
      if (typeof val === 'number' && val > 0) hasProgress = true;
    } else if (CODEX_BOOL_FIELDS.has(k)) {
      if (typeof val !== 'boolean') {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: `Save field "${k}" must be true or false.` };
      }
      recognizedFields += 1;
      if (val) hasProgress = true;
    } else if (k === 'lastCrystal') {
      if (val !== null && (typeof val !== 'object' || Array.isArray(val) || typeof val.name !== 'string' || typeof val.band !== 'string')) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "lastCrystal" has an invalid format.' };
      }
      recognizedFields += 1;
      if (val !== null) hasProgress = true;
    } else if (k === 'pack') {
      if (!val || typeof val !== 'object' || Array.isArray(val)) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "pack" must be an object.' };
      }
      recognizedFields += 1;
      if (Object.values(val).some((v) => Number.isInteger(v) && v > 0)) hasProgress = true;
    } else if (k === 'armory') {
      if (!val || typeof val !== 'object' || Array.isArray(val)) {
        return { ok: false, hasProgress: false, error: 'invalid-structure', message: 'Save field "armory" must be an object.' };
      }
      recognizedFields += 1;
      if ((typeof val.equipped === 'string' && val.equipped.length > 0 && val.equipped !== 'rook')
        || (Array.isArray(val.finds) && val.finds.length > 0)) {
        hasProgress = true;
      }
    }
  }
  if (recognizedFields === 0) {
    return {
      ok: false,
      hasProgress: false,
      error: 'invalid-structure',
      message: 'Backup does not contain recognized SoliStation expedition save data.',
    };
  }
  if (!hasProgress && !allowEmpty) {
    return {
      ok: false,
      hasProgress: false,
      error: 'empty-save',
      message: 'Backup contains no expedition progress. Use "Reset save" if you want to start fresh.',
    };
  }
  return { ok: true, hasProgress, error: null, message: null };
}

function isQuotaError(err) {
  if (!err || typeof err !== 'object') return false;
  if (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
  if (err.code === 22 || err.code === 1014) return true;
  return false;
}

function defaultGetStore() {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) return null;
    const store = globalThis.localStorage;
    if (
      !store
      || typeof store.getItem !== 'function'
      || typeof store.setItem !== 'function'
      || typeof store.removeItem !== 'function'
    ) {
      return null;
    }
    return store;
  } catch {
    return null;
  }
}

export class StorageService {
  constructor({
    getStore = defaultGetStore,
    now = () => Date.now(),
    warnCooldownMs = WARN_COOLDOWN_MS,
  } = {}) {
    this._getStore = getStore;
    this._now = now;
    this._warnCooldownMs = warnCooldownMs;
    this._status = STORAGE_STATES.OK;
    this._writeLocked = false;
    this._corruptKey = null;
    this._corruptBackup = null;
    this._corruptBackupKey = CODEX_BACKUP_KEY;
    this._quarantineGen = 0;
    this._listeners = new Set();
    this._warnListeners = new Set();
    this._lastWarnAt = -Infinity;
  }

  get status() {
    return this._status;
  }

  get writeLocked() {
    return this._writeLocked;
  }

  get corruptKey() {
    return this._corruptKey;
  }

  get corruptBackup() {
    return this._corruptBackup;
  }

  get quarantineGen() {
    return this._quarantineGen;
  }

  snapshot() {
    return {
      status: this._status,
      writeLocked: this._writeLocked,
      corruptKey: this._corruptKey,
      quarantineGen: this._quarantineGen,
      hasBackup: typeof this._corruptBackup === 'string' && this._corruptBackup.length > 0,
      backupLength: this._corruptBackup ? this._corruptBackup.length : 0,
    };
  }

  subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    this._listeners.add(fn);
    return () => { this._listeners.delete(fn); };
  }

  onWriteWarning(fn) {
    if (typeof fn !== 'function') return () => {};
    this._warnListeners.add(fn);
    return () => { this._warnListeners.delete(fn); };
  }

  _emitStatus() {
    const snap = this.snapshot();
    for (const fn of this._listeners) {
      try { fn(snap); } catch { /* isolate subscriber errors */ }
    }
  }

  _setStatus(next, { forceEmit = false } = {}) {
    const changed = this._status !== next;
    this._status = next;
    if (changed || forceEmit) this._emitStatus();
  }

  _clearLockState() {
    if (this._writeLocked || this._corruptKey !== null || this._corruptBackup !== null) {
      this._quarantineGen += 1;
    }
    this._writeLocked = false;
    this._corruptKey = null;
    this._corruptBackup = null;
  }

  _quarantine(key, raw, backupKey = CODEX_BACKUP_KEY) {
    if (!this._writeLocked || this._corruptKey !== key || this._corruptBackup !== raw || this._corruptBackupKey !== backupKey) {
      this._quarantineGen += 1;
    }
    this._writeLocked = true;
    this._corruptKey = key;
    this._corruptBackup = raw;
    this._corruptBackupKey = backupKey;
    const store = this._getStore();
    if (store) {
      try { store.setItem(backupKey, raw); } catch { /* retain raw backup in memory */ }
    }
    this._setStatus(STORAGE_STATES.CORRUPT, { forceEmit: true });
  }

  _handleWriteFailure(key, err, notify) {
    const kind = isQuotaError(err) ? STORAGE_STATES.QUOTA_EXCEEDED : STORAGE_STATES.UNAVAILABLE;
    if (!this._writeLocked) this._setStatus(kind);
    if (notify) {
      const now = this._now();
      if (now - this._lastWarnAt >= this._warnCooldownMs) {
        this._lastWarnAt = now;
        const payload = { status: kind, key, error: err || null };
        for (const fn of this._warnListeners) {
          try { fn(payload); } catch { /* isolate subscriber errors */ }
        }
      }
    }
    return kind;
  }

  probe() {
    const store = this._getStore();
    if (!store) {
      if (!this._writeLocked) this._setStatus(STORAGE_STATES.UNAVAILABLE);
      return this._status;
    }
    try {
      store.setItem(PROBE_KEY, '1');
      store.removeItem(PROBE_KEY);
      if (!this._writeLocked) this._setStatus(STORAGE_STATES.OK);
    } catch (err) {
      const kind = isQuotaError(err) ? STORAGE_STATES.QUOTA_EXCEEDED : STORAGE_STATES.UNAVAILABLE;
      if (!this._writeLocked) this._setStatus(kind);
    }
    return this._status;
  }

  getItem(key, { suppressStatus = false } = {}) {
    const store = this._getStore();
    if (!store) {
      if (!suppressStatus && !this._writeLocked) this._setStatus(STORAGE_STATES.UNAVAILABLE);
      return { ok: false, value: null, error: STORAGE_STATES.UNAVAILABLE };
    }
    try {
      const value = store.getItem(key);
      return { ok: true, value, error: null };
    } catch (err) {
      const kind = isQuotaError(err) ? STORAGE_STATES.QUOTA_EXCEEDED : STORAGE_STATES.UNAVAILABLE;
      if (!suppressStatus && !this._writeLocked) this._setStatus(kind);
      return { ok: false, value: null, error: kind };
    }
  }

  getJSON(key, { quarantine = false, backupKey = CODEX_BACKUP_KEY, suppressStatus = false } = {}) {
    const res = this.getItem(key, { suppressStatus });
    if (!res.ok) {
      return { ok: false, value: null, raw: null, corrupt: false, error: res.error };
    }
    const raw = res.value;
    if (raw === null || raw === '') {
      if (quarantine && this._writeLocked && this._corruptKey === key) {
        const prevBackupKey = this._corruptBackupKey;
        this._clearLockState();
        const store = this._getStore();
        if (store && prevBackupKey) {
          try { store.removeItem(prevBackupKey); } catch { /* ignore */ }
        }
        this.probe();
      }
      return { ok: true, value: null, raw, corrupt: false, error: null };
    }
    try {
      const value = JSON.parse(raw);
      if (quarantine && this._writeLocked && this._corruptKey === key) {
        const prevBackupKey = this._corruptBackupKey;
        this._clearLockState();
        const store = this._getStore();
        if (store && prevBackupKey) {
          try { store.removeItem(prevBackupKey); } catch { /* ignore */ }
        }
        this.probe();
      }
      return { ok: true, value, raw, corrupt: false, error: null };
    } catch {
      if (quarantine) {
        this._quarantine(key, raw, backupKey);
      }
      return { ok: false, value: null, raw, corrupt: true, error: STORAGE_STATES.CORRUPT };
    }
  }

  setItem(key, value, { notify = true, allowWhenLocked = false } = {}) {
    if (this._writeLocked && key === this._corruptKey && !allowWhenLocked) {
      return { ok: false, locked: true, error: STORAGE_STATES.CORRUPT };
    }
    const store = this._getStore();
    if (!store) {
      const kind = this._handleWriteFailure(key, null, notify);
      return { ok: false, locked: false, error: kind };
    }
    try {
      store.setItem(key, String(value));
      if (!this._writeLocked && this._status !== STORAGE_STATES.OK) {
        this._setStatus(STORAGE_STATES.OK);
      }
      return { ok: true, locked: false, error: null };
    } catch (err) {
      const kind = this._handleWriteFailure(key, err, notify);
      return { ok: false, locked: false, error: kind };
    }
  }

  setJSON(key, data, opts = {}) {
    let raw;
    try {
      raw = JSON.stringify(data);
    } catch (err) {
      const kind = this._handleWriteFailure(key, err, opts.notify ?? true);
      return { ok: false, locked: false, raw: null, error: kind };
    }
    const res = this.setItem(key, raw, opts);
    return { ...res, raw: res.ok ? raw : null };
  }

  removeItem(key, { allowWhenLocked = false } = {}) {
    if (this._writeLocked && key === this._corruptKey && !allowWhenLocked) {
      return { ok: false, locked: true, error: STORAGE_STATES.CORRUPT };
    }
    const store = this._getStore();
    if (!store) return { ok: false, locked: false, error: STORAGE_STATES.UNAVAILABLE };
    try {
      store.removeItem(key);
      return { ok: true, locked: false, error: null };
    } catch (err) {
      return {
        ok: false,
        locked: false,
        error: isQuotaError(err) ? STORAGE_STATES.QUOTA_EXCEEDED : STORAGE_STATES.UNAVAILABLE,
      };
    }
  }

  removeByPrefix(prefix) {
    const store = this._getStore();
    if (!store || typeof store.length !== 'number' || typeof store.key !== 'function') {
      return { ok: false, removed: 0, error: STORAGE_STATES.UNAVAILABLE };
    }
    let removed = 0;
    try {
      for (let i = store.length - 1; i >= 0; i--) {
        const key = store.key(i);
        if (key?.startsWith(prefix)) {
          if (this._writeLocked && key === this._corruptKey) continue;
          store.removeItem(key);
          removed++;
        }
      }
      return { ok: true, removed, error: null };
    } catch (err) {
      return {
        ok: false,
        removed,
        error: isQuotaError(err) ? STORAGE_STATES.QUOTA_EXCEEDED : STORAGE_STATES.UNAVAILABLE,
      };
    }
  }

  restoreCorrupt(raw, {
    key = this._corruptKey,
    backupKey = this._corruptBackupKey || CODEX_BACKUP_KEY,
    expectedRaw = this._corruptBackup,
    expectedGen = null,
    allowEmpty = false,
  } = {}) {
    if (!this._writeLocked || !this._corruptKey || typeof this._corruptBackup !== 'string') {
      return {
        ok: false,
        stale: true,
        status: this._status,
        value: null,
        error: 'not-corrupt',
        message: 'Save recovery is no longer active — stored save was already updated or cleared.',
      };
    }
    if (key !== this._corruptKey
      || (expectedGen !== null && expectedGen !== this._quarantineGen)
      || expectedRaw !== this._corruptBackup) {
      return {
        ok: false,
        stale: true,
        status: this._status,
        value: null,
        error: 'stale-quarantine',
        message: 'Quarantined save changed before restore completed.',
      };
    }
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      return {
        ok: false,
        status: this._status,
        value: null,
        error: 'invalid-json',
        message: 'Backup is empty. Choose a save file or paste valid JSON.',
      };
    }
    const payload = raw.trim();
    let parsed;
    try {
      parsed = JSON.parse(payload);
    } catch (err) {
      return {
        ok: false,
        status: this._status,
        value: null,
        error: 'invalid-json',
        message: `Invalid JSON: ${err?.message || 'could not parse save data.'}`,
      };
    }
    const validation = validateCodexBackup(parsed, { allowEmpty });
    if (!validation.ok) {
      return {
        ok: false,
        status: this._status,
        value: null,
        error: validation.error,
        message: validation.message,
      };
    }
    const store = this._getStore();
    if (!store) {
      return {
        ok: false,
        status: this._status,
        value: null,
        error: STORAGE_STATES.UNAVAILABLE,
        message: 'Browser storage is unavailable — could not write restored save.',
      };
    }
    let currentRaw;
    try {
      currentRaw = store.getItem(key);
    } catch (err) {
      const kind = isQuotaError(err) ? STORAGE_STATES.QUOTA_EXCEEDED : STORAGE_STATES.UNAVAILABLE;
      return {
        ok: false,
        status: this._status,
        value: null,
        error: kind,
        message: 'Browser storage could not be read — could not verify quarantined save.',
      };
    }
    if (currentRaw !== expectedRaw) {
      return {
        ok: false,
        stale: true,
        status: this._status,
        value: null,
        error: 'stale-quarantine',
        message: 'Stored save changed before restore completed. Refresh to inspect the latest save.',
      };
    }
    try {
      store.setItem(key, payload);
    } catch (err) {
      const kind = isQuotaError(err) ? STORAGE_STATES.QUOTA_EXCEEDED : STORAGE_STATES.UNAVAILABLE;
      return {
        ok: false,
        status: this._status,
        value: null,
        error: kind,
        message: kind === STORAGE_STATES.QUOTA_EXCEEDED
          ? 'Browser storage is full — could not write restored save.'
          : 'Browser storage rejected the write — could not restore save.',
      };
    }
    if (backupKey) {
      try { store.removeItem(backupKey); } catch { /* ignore */ }
    }
    this._clearLockState();
    const status = this.probe();
    this._emitStatus();
    return { ok: true, status, value: parsed, error: null, message: null };
  }

  clearCorrupt({ key = this._corruptKey || 'solistation-codex-v1', backupKey = this._corruptBackupKey || CODEX_BACKUP_KEY } = {}) {
    const store = this._getStore();
    if (store) {
      try { store.removeItem(key); } catch { /* ignore */ }
      if (backupKey) {
        try { store.removeItem(backupKey); } catch { /* ignore */ }
      }
    }
    this._clearLockState();
    const status = this.probe();
    this._emitStatus();
    return status;
  }

  resetWarningCooldown() {
    this._lastWarnAt = -Infinity;
  }
}

export const storage = new StorageService();
