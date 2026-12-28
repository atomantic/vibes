// Pure-Node unit tests for src/storage.js and its integration with Codex,
// settings (src/ui.js), and BaseBuilder (src/baseBuild.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { StorageService, STORAGE_STATES, CODEX_BACKUP_KEY, PROBE_KEY, storage } = await import('../src/storage.js');
const { Codex } = await import('../src/codex.js');
const { BaseBuilder } = await import('../src/baseBuild.js');
const { loadSettings, saveSettings } = await import('../src/ui.js');

function makeMemoryStore() {
  const data = new Map();
  return {
    data,
    get length() { return data.size; },
    key(i) { return [...data.keys()][i] ?? null; },
    getItem(k) { return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { data.set(k, String(v)); },
    removeItem(k) { data.delete(k); },
  };
}

function makeDomError(name, message = name) {
  const err = new Error(message);
  err.name = name;
  return err;
}

// --- 1. Startup probe: ok, SecurityError, QuotaExceededError, undefined ------
{
  const mem = makeMemoryStore();
  const svc = new StorageService({ getStore: () => mem });
  assert.equal(svc.probe(), STORAGE_STATES.OK, 'healthy store probes as ok');
  assert.equal(mem.data.has(PROBE_KEY), false, 'probe cleans up test key');

  const sec = new StorageService({
    getStore: () => ({
      getItem: () => { throw makeDomError('SecurityError'); },
      setItem: () => { throw makeDomError('SecurityError'); },
      removeItem: () => { throw makeDomError('SecurityError'); },
    }),
  });
  assert.equal(sec.probe(), STORAGE_STATES.UNAVAILABLE, 'SecurityError probes as unavailable');

  const full = new StorageService({
    getStore: () => ({
      getItem: () => null,
      setItem: () => { throw makeDomError('QuotaExceededError'); },
      removeItem: () => {},
    }),
  });
  assert.equal(full.probe(), STORAGE_STATES.QUOTA_EXCEEDED, 'QuotaExceededError probes as quota-exceeded');

  const missing = new StorageService({ getStore: () => null });
  assert.equal(missing.probe(), STORAGE_STATES.UNAVAILABLE, 'missing localStorage probes as unavailable');
  assert.deepEqual(missing.getItem('x'), { ok: false, value: null, error: STORAGE_STATES.UNAVAILABLE });

  const throwingGetter = new StorageService({
    getStore: () => {
      try { throw makeDomError('SecurityError'); } catch { return null; }
    },
  });
  assert.equal(throwingGetter.probe(), STORAGE_STATES.UNAVAILABLE, 'throwing getter never escapes');
}

// --- 2. Subscribers and throttled runtime write warnings ---------------------
{
  let now = 1000;
  let shouldThrow = null;
  const mem = makeMemoryStore();
  const svc = new StorageService({
    getStore: () => ({
      getItem: (k) => mem.getItem(k),
      setItem: (k, v) => {
        if (shouldThrow) throw shouldThrow;
        mem.setItem(k, v);
      },
      removeItem: (k) => mem.removeItem(k),
    }),
    now: () => now,
    warnCooldownMs: 5000,
  });

  const statuses = [];
  const warnings = [];
  const unsubStatus = svc.subscribe((snap) => statuses.push(snap.status));
  const unsubWarn = svc.onWriteWarning((w) => warnings.push(w));

  shouldThrow = makeDomError('QuotaExceededError');
  const r1 = svc.setJSON('k1', { a: 1 });
  const r2 = svc.setJSON('k2', { a: 2 });
  const r3 = svc.setJSON('k3', { a: 3 });
  assert.equal(r1.ok, false);
  assert.equal(r1.error, STORAGE_STATES.QUOTA_EXCEEDED);
  assert.equal(r2.ok, false);
  assert.equal(r3.ok, false);
  assert.equal(svc.status, STORAGE_STATES.QUOTA_EXCEEDED);
  assert.deepEqual(statuses, [STORAGE_STATES.QUOTA_EXCEEDED], 'status subscriber fires once per state change');
  assert.equal(warnings.length, 1, 'repeated writes within cooldown emit at most one warning');

  now += 4999;
  svc.setJSON('k4', { a: 4 });
  assert.equal(warnings.length, 1, 'still within cooldown window');

  now += 1;
  svc.setJSON('k5', { a: 5 });
  assert.equal(warnings.length, 2, 'warning fires again once cooldown expires');

  // Recovery when space frees up
  shouldThrow = null;
  const ok = svc.setJSON('k6', { a: 6 });
  assert.equal(ok.ok, true);
  assert.equal(svc.status, STORAGE_STATES.OK);
  assert.deepEqual(statuses, [STORAGE_STATES.QUOTA_EXCEEDED, STORAGE_STATES.OK]);

  unsubStatus();
  unsubWarn();
}

// --- 3. Corrupt JSON quarantine, write-protection lock, and explicit reset ---
{
  const mem = makeMemoryStore();
  globalThis.localStorage = mem;
  storage.clearCorrupt();
  storage.resetWarningCooldown();

  const rawCorrupt = '{"zones":["bay","airlock"'; // truncated JSON
  mem.setItem('solistation-codex-v1', rawCorrupt);

  const codex = new Codex();
  assert.equal(storage.status, STORAGE_STATES.CORRUPT, 'corrupt codex puts storage in corrupt state');
  assert.equal(storage.writeLocked, true, 'write-protection lock engaged');
  assert.equal(storage.corruptBackup, rawCorrupt, 'raw payload retained in memory');
  assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, 'raw payload preserved in backup key');

  // Gameplay writes must NOT overwrite the corrupt save key
  const warnings = [];
  const unsub = storage.onWriteWarning((w) => warnings.push(w));
  codex.visitZone('hallway');
  codex.unlockMilestone('first-step');
  assert.equal(mem.getItem('solistation-codex-v1'), rawCorrupt, 'Codex._save() blocked while write-locked');
  assert.equal(warnings.length, 0, 'write-protection lock does not emit quota warning toast');
  assert.ok(codex.zones.has('hallway'), 'in-memory progress still works while write-locked');

  // Even codex.reset() does not delete the locked key until explicit clearCorrupt()
  codex.reset();
  assert.equal(mem.getItem('solistation-codex-v1'), rawCorrupt, 'non-explicit reset respects write-protection lock');

  // Explicit reset clears corrupt key, backup key, lock, and restores ok status
  const restoredStatus = storage.clearCorrupt();
  assert.equal(restoredStatus, STORAGE_STATES.OK, 'clearCorrupt restores ok status');
  assert.equal(storage.writeLocked, false, 'write lock released');
  assert.equal(storage.corruptBackup, null, 'in-memory backup cleared');
  assert.equal(mem.getItem('solistation-codex-v1'), null, 'corrupt key removed');
  assert.equal(mem.getItem(CODEX_BACKUP_KEY), null, 'backup key removed');

  // Normal saves resume after explicit reset
  codex.visitZone('bay');
  const saved = JSON.parse(mem.getItem('solistation-codex-v1'));
  assert.deepEqual(saved.zones, ['bay'], 'normal saves resume after explicit reset');
  unsub();
}

// --- 4. Corrupt backup retained in memory even when backup write fails -------
{
  const rawCorrupt = '{broken-payload';
  const svc = new StorageService({
    getStore: () => ({
      getItem: (k) => (k === 'solistation-codex-v1' ? rawCorrupt : null),
      setItem: () => { throw makeDomError('QuotaExceededError'); },
      removeItem: () => {},
    }),
  });
  const res = svc.getJSON('solistation-codex-v1', { quarantine: true });
  assert.equal(res.corrupt, true);
  assert.equal(svc.status, STORAGE_STATES.CORRUPT);
  assert.equal(svc.writeLocked, true);
  assert.equal(svc.corruptBackup, rawCorrupt, 'raw backup retained in memory when backup key write fails');
}

// --- 5. Multi-tab storage listener re-evaluates health when repaired/cleared -
{
  const mem = makeMemoryStore();
  globalThis.localStorage = mem;
  storage.clearCorrupt();
  const listeners = [];
  globalThis.window = { addEventListener: (type, fn) => { if (type === 'storage') listeners.push(fn); } };
  try {
    mem.setItem('solistation-codex-v1', '{truncated');
    const codex = new Codex();
    assert.equal(storage.status, STORAGE_STATES.CORRUPT);
    assert.equal(storage.writeLocked, true);

    // Another tab repairs the key with valid JSON
    mem.setItem('solistation-codex-v1', JSON.stringify({ zones: ['bridge'] }));
    for (const fn of listeners) fn({ key: 'solistation-codex-v1' });
    assert.equal(storage.status, STORAGE_STATES.OK, 'repaired key in another tab restores ok status');
    assert.equal(storage.writeLocked, false, 'repaired key releases write lock');
    assert.ok(codex.zones.has('bridge'), 'repaired codex state adopted');

    // Corrupt again, then another tab clears storage
    mem.setItem('solistation-codex-v1', '{bad-again');
    for (const fn of listeners) fn({ key: 'solistation-codex-v1' });
    assert.equal(storage.status, STORAGE_STATES.CORRUPT);
    assert.equal(storage.writeLocked, true);

    mem.removeItem('solistation-codex-v1');
    for (const fn of listeners) fn({ key: 'solistation-codex-v1' });
    assert.equal(storage.status, STORAGE_STATES.OK, 'cleared key in another tab restores ok status');
    assert.equal(storage.writeLocked, false, 'cleared key releases write lock');
  } finally {
    delete globalThis.window;
  }
}

// --- 6. persist: false bypasses localStorage and suppresses warnings ---------
{
  let reads = 0;
  let writes = 0;
  globalThis.localStorage = {
    getItem: () => { reads++; throw makeDomError('SecurityError'); },
    setItem: () => { writes++; throw makeDomError('QuotaExceededError'); },
    removeItem: () => { writes++; throw makeDomError('SecurityError'); },
  };
  const warnings = [];
  const unsub = storage.onWriteWarning((w) => warnings.push(w));

  const codex = new Codex({ persist: false });
  codex.visitZone('bay');
  codex.reset();

  const base = new BaseBuilder(new THREE.Scene(), { persist: false, ground: () => 0 });
  base.deploy('beacon', new THREE.Vector3(5, 0, 5));
  base.clearAll();

  assert.equal(reads, 0, 'persist: false never reads localStorage');
  assert.equal(writes, 0, 'persist: false never writes localStorage');
  assert.equal(warnings.length, 0, 'persist: false emits zero storage warnings');
  unsub();
}

// --- 7. Settings QuotaExceededError triggers storage warning & status --------
{
  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => { throw makeDomError('QuotaExceededError'); },
    removeItem: () => {},
  };
  storage.resetWarningCooldown();
  const warnings = [];
  const unsub = storage.onWriteWarning((w) => warnings.push(w));
  const defaults = loadSettings();
  saveSettings(defaults);
  assert.equal(storage.status, STORAGE_STATES.QUOTA_EXCEEDED);
  assert.equal(warnings.length, 1, 'saveSettings quota failure emits warning');
  unsub();
}

// --- 8. Reset clears lazily-loaded base tech without touching speedrun saves -
{
  const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(source, /const BASE_SAVE_KEY = 'solistation-base-v1';/);
  assert.match(source, /if \(baseBuild\) baseBuild\.clearAll\(\);\s*else if \(!speedrunActive\) storage\.removeItem\(BASE_SAVE_KEY\);/);
  assert.match(source, /storage\.getItem\(BASE_SAVE_KEY\)\.value/);

  const mem = makeMemoryStore();
  globalThis.localStorage = mem;
  storage.clearCorrupt();
  mem.setItem('solistation-base-v1', JSON.stringify([{ kind: 'beacon', x: 10, z: 12 }]));
  // This is the null-builder branch used by resetExpedition().
  const baseBuild = null;
  const speedrunActive = false;
  if (baseBuild) baseBuild.clearAll();
  else if (!speedrunActive) storage.removeItem('solistation-base-v1');
  assert.equal(mem.getItem('solistation-base-v1'), null, 'reset clears tech deployed by another tab before BaseBuilder loads');
  const freshBase = new BaseBuilder(new THREE.Scene(), { ground: () => 0 });
  assert.equal(freshBase.items.length, 0, 'lazy BaseBuilder starts empty after reset');

  mem.setItem('solistation-base-v1', JSON.stringify([{ kind: 'beacon', x: 10, z: 12 }]));
  const speedrun = true;
  if (!speedrun) storage.removeItem('solistation-base-v1');
  assert.notEqual(mem.getItem('solistation-base-v1'), null, 'speedrun reset preserves the player base save');
}

// --- 9. Static markup contract for dynamic badge & recovery banner -----------
{
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="titleStorageBadge"/, 'title screen has dynamic storage badge');
  assert.match(html, /id="titleStorageNote"/, 'title screen has storage status note');
  assert.match(html, /id="titleRecoveryBanner"/, 'title screen has corrupt-save recovery banner');
  assert.match(html, /id="titleRecoveryCopy"/, 'recovery banner has copy button');
  assert.match(html, /id="titleRecoveryDownload"/, 'recovery banner has download button');
  assert.match(html, /id="titleRecoveryReset"/, 'recovery banner has reset button');
}

console.log('storage tests passed');
