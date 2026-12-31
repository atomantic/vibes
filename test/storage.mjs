// Pure-Node unit tests for src/storage.js and its integration with Codex,
// settings (src/ui.js), and BaseBuilder (src/baseBuild.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { StorageService, STORAGE_STATES, CODEX_BACKUP_KEY, PROBE_KEY, storage, SKY_FILTER_KEY, SKY_BEST_KEY_PREFIX, clearSkyRunStorage } = await import('../src/storage.js');
const { Codex } = await import('../src/codex.js');
const { BaseBuilder } = await import('../src/baseBuild.js');
const { loadSettings, saveSettings } = await import('../src/bootUi.js');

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
  codex.flush();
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
  codex.reset();
  codex.visitZone('bay');
  codex.flush();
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

// --- 8. Reset wires the lazy base-save key through main -----------------------
{
  const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(source, /const BASE_SAVE_KEY = 'solistation-base-v1';/);
  assert.match(source, /if \(baseBuild\) baseBuild\.clearAll\(\);\s*else if \(!speedrunActive\) storage\.removeItem\(BASE_SAVE_KEY\);/);
}

// --- Erase all saved data clears unloaded Sky Run records and orphaned backup
{
  const mem = makeMemoryStore();
  const svc = new StorageService({ getStore: () => mem });
  mem.setItem(SKY_FILTER_KEY, '{"style":"bloom"}');
  mem.setItem(SKY_BEST_KEY_PREFIX + '0', '{"time":1}');
  mem.setItem('unrelated', 'keep');
  mem.setItem(SKY_BEST_KEY_PREFIX + 'future-course', '{"time":2}');

  clearSkyRunStorage(svc);
  assert.deepEqual([...mem.data], [['unrelated', 'keep']], 'all Sky Run keys are removed before the call returns');

  const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const resetAll = source.match(/^    onResetAll: \(\) => \{([\s\S]*?)^    \},/m);
  assert.ok(resetAll, 'full reset handler is present');
  assert.match(resetAll[1], /if \(skyRun\) skyRun\.clearSavedProgress\(\);\s*else clearSkyRunStorage\(\);/);
  assert.doesNotMatch(resetAll[1], /import\s*\(/, 'reset does not load Sky Run');
  assert.match(resetAll[1], /if \(storage\.writeLocked\) storage\.clearCorrupt\(\);\s*else storage\.removeItem\(CODEX_BACKUP_KEY\);/);
}

// --- 9. Static markup contract for dynamic badge & recovery banner -----------
{
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="titleStorageBadge"/, 'title screen has dynamic storage badge');
  assert.match(html, /id="titleStorageNote"/, 'title screen has storage status note');
  assert.match(html, /id="titleRecoveryBanner"/, 'title screen has corrupt-save recovery banner');
  assert.match(html, /id="titleRecoveryCopy"/, 'recovery banner has copy button');
  assert.match(html, /id="titleRecoveryDownload"/, 'recovery banner has download button');
  assert.match(html, /id="titleRecoveryImport"/, 'recovery banner has import button');
  assert.match(html, /id="titleRecoveryFile"[^>]*accept="\.txt,\.json/, 'recovery banner has .txt/.json file input');
  assert.match(html, /id="titleRecoveryPasteToggle"/, 'recovery banner has paste toggle button');
  assert.match(html, /id="titleRecoveryPastePanel"/, 'recovery banner has paste panel');
  assert.match(html, /id="titleRecoveryPasteInput"/, 'recovery banner has paste textarea');
  assert.match(html, /id="titleRecoveryRestore"/, 'recovery banner has validate and restore button');
  assert.match(html, /id="titleRecoveryPasteCancel"/, 'recovery banner has paste cancel button');
  assert.match(html, /id="titleRecoveryStatus"/, 'recovery banner has inline status element');
  assert.match(html, /id="titleRecoveryReset"/, 'recovery banner has reset button');
}

// --- 10. Validated restoreCorrupt: success, invalid JSON, non-object, write failure
{
  const mem = makeMemoryStore();
  globalThis.localStorage = mem;
  storage.clearCorrupt();
  storage.resetWarningCooldown();

  const rawCorrupt = '{"zones":["bay","airlock"';
  const settingsKey = 'solistation-settings-v1';
  const settingsVal = JSON.stringify({ fov: 72 });
  mem.setItem('solistation-codex-v1', rawCorrupt);
  mem.setItem(settingsKey, settingsVal);

  const codex = new Codex();
  assert.equal(storage.status, STORAGE_STATES.CORRUPT);
  assert.equal(storage.writeLocked, true);
  assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt);

  // Empty and malformed JSON rejected without unlocking or losing backup
  for (const bad of ['', '   ', '{broken', '{"zones": [1,}']) {
    const res = storage.restoreCorrupt(bad);
    assert.equal(res.ok, false, `malformed input rejected: ${JSON.stringify(bad)}`);
    assert.equal(res.error, 'invalid-json');
    assert.ok(typeof res.message === 'string' && res.message.length > 0, 'returns inline error message');
    assert.equal(storage.writeLocked, true, 'write lock remains active on invalid JSON');
    assert.equal(storage.status, STORAGE_STATES.CORRUPT);
    assert.equal(mem.getItem('solistation-codex-v1'), rawCorrupt, 'corrupt key unchanged');
    assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, 'quarantined backup preserved');
  }

  // Non-object JSON payloads rejected without unlocking or losing backup
  for (const nonObj of ['null', '[]', '[1,2,3]', '"just-a-string"', '42', 'true']) {
    const res = storage.restoreCorrupt(nonObj);
    assert.equal(res.ok, false, `non-object JSON rejected: ${nonObj}`);
    assert.equal(res.error, 'invalid-structure');
    assert.ok(typeof res.message === 'string' && res.message.length > 0);
    assert.equal(storage.writeLocked, true, 'write lock remains active on non-object JSON');
    assert.equal(storage.status, STORAGE_STATES.CORRUPT);
    assert.equal(mem.getItem('solistation-codex-v1'), rawCorrupt, 'corrupt key unchanged');
    assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, 'quarantined backup preserved');
  }

  // Valid JSON object restores save, clears backup + lock, emits ok, and preserves unrelated settings
  const emitted = [];
  const unsub = storage.subscribe((snap) => emitted.push(snap));
  const repaired = JSON.stringify({ zones: ['bay', 'bridge'], milestones: ['first-step'] });
  const okRes = storage.restoreCorrupt(repaired);
  assert.equal(okRes.ok, true, 'valid JSON object restores cleanly');
  assert.equal(okRes.status, STORAGE_STATES.OK);
  assert.equal(storage.writeLocked, false, 'write lock cleared after restore');
  assert.equal(storage.status, STORAGE_STATES.OK);
  assert.equal(storage.corruptBackup, null);
  assert.equal(mem.getItem('solistation-codex-v1'), repaired, 'repaired payload written to primary key');
  assert.equal(mem.getItem(CODEX_BACKUP_KEY), null, 'quarantined backup removed after write succeeds');
  assert.equal(mem.getItem(settingsKey), settingsVal, 'unrelated settings keys preserved');
  assert.ok(emitted.some((s) => s.status === STORAGE_STATES.OK && s.writeLocked === false), 'updated status emitted');

  codex.reload();
  assert.ok(codex.zones.has('bay') && codex.zones.has('bridge'), 'Codex.reload hydrates restored progress');
  assert.ok(codex.milestones.has('first-step'), 'Codex.reload hydrates restored milestones');
  unsub();
}

// --- 11. Storage write failure during restore keeps lock & backup intact -----
{
  const mem = makeMemoryStore();
  const rawCorrupt = '{"zones":["bay"';
  mem.setItem('solistation-codex-v1', rawCorrupt);
  let failSet = false;
  let failErr = null;
  const svc = new StorageService({
    getStore: () => ({
      getItem: (k) => mem.getItem(k),
      setItem: (k, v) => {
        if (failSet) throw failErr;
        mem.setItem(k, v);
      },
      removeItem: (k) => mem.removeItem(k),
    }),
  });
  svc.getJSON('solistation-codex-v1', { quarantine: true });
  assert.equal(svc.writeLocked, true);
  assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt);

  failSet = true;
  failErr = makeDomError('QuotaExceededError');
  const quotaRes = svc.restoreCorrupt(JSON.stringify({ zones: ['bridge'] }));
  assert.equal(quotaRes.ok, false, 'quota failure fails restore');
  assert.equal(quotaRes.error, STORAGE_STATES.QUOTA_EXCEEDED);
  assert.equal(svc.writeLocked, true, 'write lock stays active when setItem throws quota error');
  assert.equal(svc.status, STORAGE_STATES.CORRUPT);
  assert.equal(mem.getItem('solistation-codex-v1'), rawCorrupt, 'corrupt key preserved on write failure');
  assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, 'backup key not removed when write fails');

  failErr = makeDomError('SecurityError');
  const secRes = svc.restoreCorrupt(JSON.stringify({ zones: ['bridge'] }));
  assert.equal(secRes.ok, false, 'security error fails restore');
  assert.equal(secRes.error, STORAGE_STATES.UNAVAILABLE);
  assert.equal(svc.writeLocked, true, 'write lock stays active on security error');
  assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, 'backup key preserved on security error');

  const unavailableSvc = new StorageService({ getStore: () => null });
  unavailableSvc._quarantine('solistation-codex-v1', rawCorrupt);
  const unavailRes = unavailableSvc.restoreCorrupt(JSON.stringify({ zones: ['bridge'] }));
  assert.equal(unavailRes.ok, false, 'unavailable storage fails restore');
  assert.equal(unavailRes.error, STORAGE_STATES.UNAVAILABLE);
  assert.equal(unavailableSvc.writeLocked, true, 'write lock stays active when storage unavailable');
}

// --- 12. Menu recovery banner import, paste, Escape/arrow guards & focus -----
{
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const origLocalStorage = globalThis.localStorage;
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let menu;
  try {
    const mem = makeMemoryStore();
    globalThis.localStorage = mem;
    storage.clearCorrupt();

    const rawCorrupt = '{"zones":["bay"';
    mem.setItem('solistation-codex-v1', rawCorrupt);
    const codex = new Codex();
    assert.equal(storage.writeLocked, true);

    let activeElement = null;
    const makeEl = (id, tagName = 'BUTTON') => {
      const listeners = new Map();
      const attrs = new Map();
      const classes = new Set();
      const children = [];
      const el = {
        id,
        tagName,
        hidden: false,
        disabled: false,
        value: '',
        textContent: '',
        dataset: {},
        files: [],
        offsetParent: {},
        isConnected: true,
        tabIndex: 0,
        classList: {
          add: (...names) => names.forEach((n) => classes.add(n)),
          remove: (...names) => names.forEach((n) => classes.delete(n)),
          contains: (n) => classes.has(n),
          toggle: (n, force) => {
            const on = force === undefined ? !classes.has(n) : Boolean(force);
            if (on) classes.add(n);
            else classes.delete(n);
            return on;
          },
        },
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => attrs.get(k) ?? null,
        removeAttribute: (k) => attrs.delete(k),
        hasAttribute: (k) => attrs.has(k),
        addEventListener: (type, fn) => {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        dispatchEvent: (event) => {
          const e = { target: el, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...event };
          for (const fn of listeners.get(e.type) || []) fn(e);
          return e;
        },
        click: () => el.dispatchEvent({ type: 'click' }),
        focus: () => { activeElement = el; },
        matches: (sel) => {
          if (sel === ':disabled') return Boolean(el.disabled);
          if (sel === 'button, a[href]') return tagName === 'BUTTON' || tagName === 'A';
          return false;
        },
        closest: () => null,
        contains: (other) => other === el || children.some((c) => c.contains(other)),
        querySelectorAll: () => children.filter((c) => c.tagName === 'BUTTON'),
        querySelector: () => null,
        getClientRects: () => (el.hidden ? [] : [{}]),
        _children: children,
      };
      return el;
    };

    const els = {
      titleScreen: makeEl('titleScreen', 'DIV'),
      pauseMenu: makeEl('pauseMenu', 'DIV'),
      titleStatus: makeEl('titleStatus', 'P'),
      titleStorageBadge: makeEl('titleStorageBadge', 'SPAN'),
      titleStorageNote: makeEl('titleStorageNote', 'P'),
      titleRecoveryBanner: makeEl('titleRecoveryBanner', 'DIV'),
      titleRecoveryCopy: makeEl('titleRecoveryCopy', 'BUTTON'),
      titleRecoveryDownload: makeEl('titleRecoveryDownload', 'BUTTON'),
      titleRecoveryImport: makeEl('titleRecoveryImport', 'BUTTON'),
      titleRecoveryFile: makeEl('titleRecoveryFile', 'INPUT'),
      titleRecoveryPasteToggle: makeEl('titleRecoveryPasteToggle', 'BUTTON'),
      titleRecoveryPastePanel: makeEl('titleRecoveryPastePanel', 'DIV'),
      titleRecoveryPasteInput: makeEl('titleRecoveryPasteInput', 'TEXTAREA'),
      titleRecoveryRestore: makeEl('titleRecoveryRestore', 'BUTTON'),
      titleRecoveryPasteCancel: makeEl('titleRecoveryPasteCancel', 'BUTTON'),
      titleRecoveryStatus: makeEl('titleRecoveryStatus', 'P'),
      titleRecoveryReset: makeEl('titleRecoveryReset', 'BUTTON'),
      titleContinue: makeEl('titleContinue', 'BUTTON'),
      titleNew: makeEl('titleNew', 'BUTTON'),
      titleOperation: makeEl('titleOperation', 'BUTTON'),
      titleReplay: makeEl('titleReplay', 'BUTTON'),
      titleHow: makeEl('titleHow', 'BUTTON'),
      titleClose: makeEl('titleClose', 'BUTTON'),
    };
    const opSpan = makeEl('titleOperationSpan', 'SPAN');
    els.titleRecoveryPastePanel.hidden = true;
    els.titleRecoveryStatus.hidden = true;
    els.titleContinue.hidden = true;
    els.titleReplay.hidden = true;
    els.pauseMenu.hidden = true;
    els.titleRecoveryBanner._children.push(
      els.titleRecoveryCopy,
      els.titleRecoveryDownload,
      els.titleRecoveryImport,
      els.titleRecoveryFile,
      els.titleRecoveryPasteToggle,
      els.titleRecoveryPastePanel,
      els.titleRecoveryStatus,
      els.titleRecoveryReset,
    );
    els.titleRecoveryPastePanel._children.push(
      els.titleRecoveryPasteInput,
      els.titleRecoveryRestore,
      els.titleRecoveryPasteCancel,
    );
    els.titleScreen._children.push(
      els.titleRecoveryBanner,
      els.titleContinue,
      els.titleNew,
      els.titleOperation,
      els.titleReplay,
      els.titleHow,
      els.titleClose,
    );

    const bodyClasses = new Set();
    let execCommandCalls = 0;
    globalThis.window = { addEventListener: () => {} };
    globalThis.document = {
      get activeElement() { return activeElement; },
      documentElement: {},
      body: {
        classList: {
          toggle: (n, f) => { if (f) bodyClasses.add(n); else bodyClasses.delete(n); },
          contains: (n) => bodyClasses.has(n),
        },
      },
      execCommand: () => {
        execCommandCalls += 1;
        return true;
      },
      getElementById: (id) => els[id] || null,
      querySelector: (sel) => (sel === '#titleOperation span' ? opSpan : null),
      addEventListener: () => {},
    };

    const { Menu } = await import('../src/menu.js');
    const { MissionManager, buildTitleSummary } = await import('../src/missions.js');
    const missions = new MissionManager(codex);
    const summaryFromCodex = () => buildTitleSummary({ codex, missions, storage, saveKey: 'solistation-save-v1' });
    const startedKinds = [];

    menu = new Menu({
      onStart: (kind) => { startedKinds.push(kind); },
      onOperation: () => {},
      onClearCorruptSave: () => {
        storage.clearCorrupt();
        codex.reset();
        menu.setStorageStatus(storage.status);
        menu.updateTitleSave(summaryFromCodex());
      },
      onRestoreCorruptSave: (raw, opts) => {
        const res = storage.restoreCorrupt(raw, opts);
        if (!res.ok) {
          if (res.error === 'stale-quarantine' || res.error === 'not-corrupt') {
            codex.reload();
            menu.setStorageStatus(storage.status);
            menu.updateTitleSave(summaryFromCodex());
          }
          return res;
        }
        codex.reload();
        menu.setStorageStatus(storage.status);
        menu.updateTitleSave(summaryFromCodex());
        return res;
      },
    });
    const unsub = storage.subscribe(({ status }) => menu.setStorageStatus(status));

    menu.showTitle(summaryFromCodex());
    assert.equal(els.titleRecoveryBanner.hidden, false, 'recovery banner visible when corrupt');
    assert.equal(els.titleContinue.disabled, true, 'continue disabled while write-locked');
    assert.equal(els.titleNew.disabled, true, 'new disabled while write-locked');
    assert.equal(els.titleOperation.disabled, true, 'operation disabled while write-locked');
    assert.equal(els.titleReplay.disabled, true, 'replay disabled while write-locked');
    assert.equal(activeElement, els.titleRecoveryCopy, 'initial focus stays on Copy backup');

    // Copy backup: missing navigator.clipboard guides player to Download backup without execCommand
    const setMockNavigator = (value) => {
      Object.defineProperty(globalThis, 'navigator', {
        value,
        configurable: true,
        writable: true,
      });
    };
    setMockNavigator({});
    els.titleRecoveryCopy.click();
    assert.equal(els.titleRecoveryCopy.textContent, 'Copy failed', 'missing clipboard flashes Copy failed');
    assert.equal(els.titleRecoveryStatus.hidden, false, 'missing clipboard shows recovery status');
    assert.match(els.titleRecoveryStatus.textContent, /Download backup/, 'missing clipboard directs player to Download backup');
    assert.equal(execCommandCalls, 0, 'missing clipboard does not call document.execCommand');

    // Copy backup: rejected clipboard write flashes Copy failed and guides to Download backup without execCommand
    let copiedText = null;
    setMockNavigator({
      clipboard: {
        writeText: () => Promise.reject(new Error('Permission denied')),
      },
    });
    els.titleRecoveryCopy.textContent = 'Copy backup';
    els.titleRecoveryStatus.textContent = '';
    els.titleRecoveryStatus.hidden = true;
    els.titleRecoveryCopy.click();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(els.titleRecoveryCopy.textContent, 'Copy failed', 'rejected clipboard flashes Copy failed');
    assert.equal(els.titleRecoveryStatus.hidden, false, 'rejected clipboard shows recovery status');
    assert.match(els.titleRecoveryStatus.textContent, /Download backup/, 'rejected clipboard directs player to Download backup');
    assert.equal(execCommandCalls, 0, 'rejected clipboard does not call document.execCommand');

    // Copy backup: successful clipboard write copies raw backup, flashes Copied backup, and clears stale status
    setMockNavigator({
      clipboard: {
        writeText: (text) => {
          copiedText = text;
          return Promise.resolve();
        },
      },
    });
    els.titleRecoveryCopy.click();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(copiedText, rawCorrupt, 'clipboard.writeText receives quarantined backup text');
    assert.equal(els.titleRecoveryCopy.textContent, 'Copied backup', 'successful clipboard write flashes Copied backup');
    assert.equal(els.titleRecoveryStatus.hidden, true, 'successful clipboard write clears stale recovery status');
    assert.equal(els.titleRecoveryStatus.textContent, '', 'successful clipboard write empties recovery status text');
    assert.equal(execCommandCalls, 0, 'successful clipboard write does not call document.execCommand');
    clearTimeout(menu._copyTimer);

    // Open paste panel
    els.titleRecoveryPasteToggle.click();
    assert.equal(els.titleRecoveryPastePanel.hidden, false, 'paste panel opens on toggle');
    assert.equal(els.titleRecoveryPasteToggle.getAttribute('aria-expanded'), 'true');
    assert.equal(activeElement, els.titleRecoveryPasteInput, 'opening paste panel focuses textarea');

    // Arrow keys inside paste textarea and file input are ignored (not prevented)
    const arrowInTextarea = els.titleScreen.dispatchEvent({ type: 'keydown', code: 'ArrowDown', target: els.titleRecoveryPasteInput });
    assert.equal(arrowInTextarea.defaultPrevented, false, 'arrow keys inside paste textarea are not intercepted');
    assert.equal(activeElement, els.titleRecoveryPasteInput, 'focus stays in paste textarea on arrow key');
    const arrowInFile = els.titleScreen.dispatchEvent({ type: 'keydown', code: 'ArrowUp', target: els.titleRecoveryFile });
    assert.equal(arrowInFile.defaultPrevented, false, 'arrow keys on file input are not intercepted');

    // Escape closes paste panel before outer title controls
    els.titleScreen.classList.add('show-controls');
    const escEvt = els.titleScreen.dispatchEvent({ type: 'keydown', code: 'Escape', target: els.titleRecoveryPasteInput });
    assert.equal(escEvt.defaultPrevented, true, 'Escape closing paste panel calls preventDefault');
    assert.equal(els.titleRecoveryPastePanel.hidden, true, 'Escape closes paste panel');
    assert.equal(els.titleScreen.classList.contains('show-controls'), true, 'Escape does not close outer controls when paste panel was open');
    assert.equal(activeElement, els.titleRecoveryPasteToggle, 'Escape returns focus to Paste backup toggle');
    els.titleScreen.classList.remove('show-controls');

    // Pasting invalid JSON or unrelated valid JSON displays inline error and preserves lock & backup
    els.titleRecoveryPasteToggle.click();
    els.titleRecoveryPasteInput.value = '[1, 2, 3]';
    els.titleRecoveryRestore.click();
    assert.equal(els.titleRecoveryStatus.hidden, false, 'inline error displayed for non-object JSON');
    assert.match(els.titleRecoveryStatus.textContent, /JSON object/i);
    assert.equal(storage.writeLocked, true, 'write lock remains active');
    assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, 'backup remains intact');

    els.titleRecoveryPasteInput.value = JSON.stringify({ videoQuality: 'high' });
    els.titleRecoveryRestore.click();
    assert.equal(els.titleRecoveryStatus.hidden, false, 'inline error displayed for unrelated valid JSON');
    assert.match(els.titleRecoveryStatus.textContent, /expedition save/i);
    assert.equal(storage.writeLocked, true, 'write lock remains active on unrelated JSON');
    assert.equal(mem.getItem('solistation-codex-v1'), rawCorrupt, 'corrupt original preserved on unrelated JSON');
    assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, 'backup preserved on unrelated JSON');

    // Nested invalid or Codex-discarded payloads also display inline error and preserve quarantine
    for (const nestedInvalid of [
      JSON.stringify({ roosts: [99] }),
      JSON.stringify({ fieldSurveys: [null] }),
      JSON.stringify({ visitedSystems: ['not-a-real-system'] }),
      JSON.stringify({ pack: { bogus: 1 } }),
    ]) {
      els.titleRecoveryPasteInput.value = nestedInvalid;
      els.titleRecoveryRestore.click();
      assert.equal(els.titleRecoveryStatus.hidden, false, `inline error displayed for ${nestedInvalid}`);
      assert.equal(storage.writeLocked, true, `write lock remains active for ${nestedInvalid}`);
      assert.equal(mem.getItem('solistation-codex-v1'), rawCorrupt, `corrupt original preserved for ${nestedInvalid}`);
      assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, `backup preserved for ${nestedInvalid}`);
    }

    // Importing a valid repaired backup file hides banner, enables buttons, and focuses continueBtn
    const repairedJson = JSON.stringify({ zones: ['bay', 'airlock'] });
    await menu._importCorruptBackupFile({ text: () => Promise.resolve(repairedJson) });
    assert.equal(storage.writeLocked, false, 'write lock cleared after file import');
    assert.equal(els.titleRecoveryBanner.hidden, true, 'recovery banner hidden after valid import');
    assert.equal(els.titleRecoveryPastePanel.hidden, true, 'paste panel collapsed after valid import');
    assert.equal(els.titleRecoveryStatus.hidden, true, 'inline status cleared after valid import');
    assert.equal(els.titleContinue.hidden, false, 'continue button shown for restored progress');
    assert.equal(els.titleContinue.disabled, false, 'continue button enabled');
    assert.equal(els.titleNew.disabled, false, 'new button enabled');
    assert.equal(els.titleOperation.disabled, false, 'operation button enabled');
    assert.equal(els.titleReplay.disabled, false, 'replay button enabled');
    assert.equal(activeElement, els.titleContinue, 'focus moves to continueBtn when restored progress exists');

    // Real buildTitleSummary + Menu resume path for specialized backups with NO saved position
    for (const { label, payload, verify } of [
      { label: 'pack quartz', payload: JSON.stringify({ pack: { quartz: 2 } }), verify: () => codex.pack.quartz === 2 },
      { label: 'roosts', payload: JSON.stringify({ roosts: [0] }), verify: () => codex.roosts.has(0) },
      { label: 'visitedSystems', payload: JSON.stringify({ visitedSystems: ['solis-iv', 'vespera-prime'] }), verify: () => codex.visitedSystems.has('vespera-prime') },
      { label: 'fieldSurveys', payload: JSON.stringify({ fieldSurveys: ['vespera-prime'] }), verify: () => codex.fieldSurveys.has('vespera-prime') },
      { label: 'armory', payload: JSON.stringify({ armory: { equipped: 'finch', finds: ['ibis'] } }), verify: () => codex.armory.equipped === 'finch' && codex.armory.finds.includes('ibis') },
      { label: 'dispatches', payload: JSON.stringify({ dispatches: ['bellwether'] }), verify: () => codex.dispatches.has('bellwether') },
    ]) {
      mem.removeItem('solistation-save-v1');
      mem.setItem('solistation-codex-v1', rawCorrupt);
      codex.reload();
      menu.setStorageStatus(storage.status);
      menu.updateTitleSave(summaryFromCodex());
      assert.equal(storage.writeLocked, true, `quarantined before restoring ${label}`);
      els.titleRecoveryPasteToggle.click();
      els.titleRecoveryPasteInput.value = payload;
      els.titleRecoveryRestore.click();
      assert.equal(storage.writeLocked, false, `write lock cleared for ${label}`);
      assert.equal(mem.getItem(CODEX_BACKUP_KEY), null, `quarantine backup removed for ${label}`);
      assert.notEqual(summaryFromCodex(), null, `real buildTitleSummary is non-null for ${label} without SAVE_KEY`);
      assert.equal(els.titleContinue.hidden, false, `Continue visible for ${label}`);
      assert.equal(els.titleContinue.disabled, false, `Continue enabled for ${label}`);
      assert.equal(activeElement, els.titleContinue, `Continue focused for ${label}`);
      assert.equal(verify(), true, `hydrated codex retains ${label}`);
      startedKinds.length = 0;
      els.titleContinue.click();
      assert.deepEqual(startedKinds, ['continue'], `clicking Continue resumes ${label}`);
    }

    // Fresh-start behavior retained: lone 'bay' or opening 'cryo' with no SAVE_KEY
    // is not resumable (keeping Last Light Combat start available mid-intro),
    // while reaching both ('cryo' -> 'bay') or having SAVE_KEY makes it resumable.
    mem.removeItem('solistation-save-v1');
    for (const loneZone of ['bay', 'cryo']) {
      mem.setItem('solistation-codex-v1', JSON.stringify({ zones: [loneZone] }));
      const epochBefore = codex._epoch;
      codex.reload();
      assert.equal(codex._epoch, epochBefore + 1, `codex._epoch increments on reload (${loneZone})`);
      assert.equal(codex.hasProgress(), false, `fresh ${loneZone} alone is not meaningful progress`);
      assert.equal(summaryFromCodex(), null, `buildTitleSummary returns null for fresh ${loneZone} without SAVE_KEY`);
      menu.updateTitleSave(summaryFromCodex());
      assert.equal(els.titleContinue.hidden, true, `Continue stays hidden for fresh ${loneZone} without SAVE_KEY`);
    }
    mem.setItem('solistation-codex-v1', JSON.stringify({ zones: ['cryo', 'bay'] }));
    codex.reload();
    assert.equal(codex.hasProgress(), true, 'reaching both cryo and bay counts as meaningful progress');
    assert.notEqual(summaryFromCodex(), null, 'buildTitleSummary returns summary for cryo + bay without SAVE_KEY');
    mem.setItem('solistation-codex-v1', JSON.stringify({ zones: ['bay'] }));
    codex.reload();
    mem.setItem('solistation-save-v1', JSON.stringify({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }));
    assert.notEqual(summaryFromCodex(), null, 'buildTitleSummary returns summary when SAVE_KEY exists');
    mem.removeItem('solistation-save-v1');

    // Stale async file import fenced by cross-tab recovery, reset, and newer import
    const makeDeferred = () => {
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    };

    // (a) Cross-tab recovery completes while a slow file read is in flight
    const corruptA = '{"zones":["bay"';
    mem.setItem('solistation-codex-v1', corruptA);
    codex.reload();
    menu.setStorageStatus(storage.status);
    assert.equal(storage.writeLocked, true);
    const slowCrossTab = makeDeferred();
    const pendingCrossTab = menu._importCorruptBackupFile({ text: () => slowCrossTab.promise });

    const newerExpedition = JSON.stringify({ zones: ['bay', 'bridge', 'eva'], milestones: ['orbit'] });
    mem.setItem('solistation-codex-v1', newerExpedition);
    codex.reload();
    menu.setStorageStatus(storage.status);
    menu.updateTitleSave(summaryFromCodex());
    assert.equal(storage.writeLocked, false);

    slowCrossTab.resolve(JSON.stringify({ zones: ['bay', 'airlock'] }));
    const crossTabRes = await pendingCrossTab;
    assert.equal(crossTabRes.ok, false, 'stale file import rejected after cross-tab recovery');
    assert.equal(crossTabRes.stale, true);
    assert.equal(mem.getItem('solistation-codex-v1'), newerExpedition, 'newer recovered expedition is not overwritten');

    // (b) Reset clicked while a slow file read is in flight
    const corruptB = '{"zones":["hallway"';
    mem.setItem('solistation-codex-v1', corruptB);
    codex.reload();
    menu.setStorageStatus(storage.status);
    assert.equal(storage.writeLocked, true);
    const slowReset = makeDeferred();
    const pendingReset = menu._importCorruptBackupFile({ text: () => slowReset.promise });

    els.titleRecoveryReset.click();
    assert.equal(storage.writeLocked, true, 'first recovery reset press only asks for confirmation');
    assert.equal(mem.getItem('solistation-codex-v1'), corruptB);
    assert.equal(els.titleRecoveryReset.textContent, 'Erase damaged save and start over?');
    els.titleRecoveryReset.dispatchEvent({ type: 'blur' });
    assert.equal(els.titleRecoveryReset.textContent, 'Clear & start fresh', 'blur cancels recovery reset confirmation');
    assert.equal(storage.writeLocked, true, 'blurred confirmation leaves quarantined save untouched');
    els.titleRecoveryReset.click();
    assert.equal(storage.writeLocked, true, 'confirmation must be armed again after blur');
    els.titleRecoveryReset.click();
    assert.equal(storage.writeLocked, false);
    assert.equal(mem.getItem('solistation-codex-v1'), null);

    slowReset.resolve(JSON.stringify({ zones: ['bay', 'airlock'] }));
    const resetRes = await pendingReset;
    assert.equal(resetRes.ok, false, 'stale file import rejected after explicit reset');
    assert.equal(resetRes.stale, true);
    assert.equal(mem.getItem('solistation-codex-v1'), null, 'reset state preserved after stale import resolves');

    // (c) Newer file import supersedes an earlier slow file import
    const corruptC = '{"zones":["cryo"';
    mem.setItem('solistation-codex-v1', corruptC);
    codex.reload();
    menu.setStorageStatus(storage.status);
    const slowFirst = makeDeferred();
    const pendingFirst = menu._importCorruptBackupFile({ text: () => slowFirst.promise });
    const secondPayload = JSON.stringify({ zones: ['bay', 'bridge'] });
    const secondRes = await menu._importCorruptBackupFile({ text: () => Promise.resolve(secondPayload) });
    assert.equal(secondRes.ok, true, 'newer file import succeeds');
    assert.equal(mem.getItem('solistation-codex-v1'), secondPayload);

    slowFirst.resolve(JSON.stringify({ zones: ['cryo'] }));
    const firstRes = await pendingFirst;
    assert.equal(firstRes.ok, false, 'superseded slow import rejected');
    assert.equal(firstRes.stale, true);
    assert.equal(mem.getItem('solistation-codex-v1'), secondPayload, 'newer imported save preserved');

    // (d) Silent intervening valid save (before cross-tab storage event fires) while file.text() is in flight
    const corruptD = '{"zones":["dock"';
    mem.setItem('solistation-codex-v1', corruptD);
    codex.reload();
    menu.setStorageStatus(storage.status);
    assert.equal(storage.writeLocked, true);
    const slowSilent = makeDeferred();
    const pendingSilent = menu._importCorruptBackupFile({ text: () => slowSilent.promise });

    const silentNewerValid = JSON.stringify({ zones: ['bay', 'bridge', 'dome'], milestones: ['first-step'] });
    mem.setItem('solistation-codex-v1', silentNewerValid);

    slowSilent.resolve(JSON.stringify({ zones: ['dock'] }));
    const silentRes = await pendingSilent;
    assert.equal(silentRes.ok, false, 'delayed file import rejected by CAS when storage changed silently');
    assert.equal(silentRes.stale, true);
    assert.equal(silentRes.error, 'stale-quarantine');
    assert.equal(mem.getItem('solistation-codex-v1'), silentNewerValid, 'silent intervening valid save is not overwritten');
    assert.equal(storage.writeLocked, false, 'onRestoreCorruptSave re-syncs and unlocks after stale-quarantine');
    assert.equal(els.titleRecoveryBanner.hidden, true, 'recovery banner hidden after re-syncing to newer valid save');
    assert.ok(codex.zones.has('dome'), 'codex re-synced to silent intervening valid save');

    // (d2) Async onRestoreCorruptSave (awaiting dynamic import of validateCodexBackup) is fenced against concurrent tab edits
    {
      const corruptAsync = '{"zones":["async-corrupt"';
      mem.setItem('solistation-codex-v1', corruptAsync);
      codex.reload();
      menu.setStorageStatus(storage.status);
      assert.equal(storage.writeLocked, true);
      const origHandler = menu.handlers.onRestoreCorruptSave;
      const gate = makeDeferred();
      menu.handlers.onRestoreCorruptSave = async (raw, opts) => {
        await gate.promise;
        return origHandler(raw, opts);
      };
      try {
        const pendingRestore = menu._restoreCorruptBackup(JSON.stringify({ zones: ['bay', 'pod'] }));
        const concurrentValid = JSON.stringify({ zones: ['bay', 'bridge', 'hangar'], milestones: ['orbit'] });
        mem.setItem('solistation-codex-v1', concurrentValid);
        gate.resolve();
        const asyncRes = await pendingRestore;
        assert.equal(asyncRes.ok, false, 'async restore rejected when another tab replaced corrupt save during import');
        assert.equal(asyncRes.error, 'stale-quarantine');
        assert.equal(mem.getItem('solistation-codex-v1'), concurrentValid, 'concurrent tab save preserved after async restore');
        assert.equal(storage.writeLocked, false, 'async restore re-synced storage lock state');
      } finally {
        menu.handlers.onRestoreCorruptSave = origHandler;
      }
    }

    // (e) Delayed Copy backup success/rejection fenced across paste errors, concurrent copies, reset, and new quarantine
    const flushMicrotasks = async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    };
    const corruptCopyA = '{"zones":["copy-a"';
    mem.setItem('solistation-codex-v1', corruptCopyA);
    codex.reload();
    menu.setStorageStatus(storage.status);
    assert.equal(storage.writeLocked, true);

    // Delayed Copy success after paste validation error must not hide the validation message
    let deferredCopy = makeDeferred();
    setMockNavigator({ clipboard: { writeText: () => deferredCopy.promise } });
    els.titleRecoveryCopy.click();
    els.titleRecoveryPasteToggle.click();
    els.titleRecoveryPasteInput.value = '[1, 2, 3]';
    els.titleRecoveryRestore.click();
    assert.equal(els.titleRecoveryStatus.hidden, false, 'paste validation error displayed');
    assert.match(els.titleRecoveryStatus.textContent, /JSON object/i, 'paste validation error mentions JSON object');
    const validationMsg = els.titleRecoveryStatus.textContent;
    deferredCopy.resolve();
    await flushMicrotasks();
    assert.equal(els.titleRecoveryStatus.hidden, false, 'delayed Copy success does not hide newer paste validation message');
    assert.equal(els.titleRecoveryStatus.textContent, validationMsg, 'delayed Copy success preserves paste validation text');

    // Delayed Copy rejection after paste validation error must not overwrite the validation message
    deferredCopy = makeDeferred();
    setMockNavigator({ clipboard: { writeText: () => deferredCopy.promise } });
    els.titleRecoveryCopy.textContent = 'Copy backup';
    els.titleRecoveryCopy.click();
    els.titleRecoveryPasteInput.value = JSON.stringify({ videoQuality: 'high' });
    els.titleRecoveryRestore.click();
    assert.equal(els.titleRecoveryStatus.hidden, false, 'unrelated JSON error displayed');
    assert.match(els.titleRecoveryStatus.textContent, /expedition save/i);
    const unrelatedMsg = els.titleRecoveryStatus.textContent;
    deferredCopy.reject(new Error('Late permission denied'));
    await flushMicrotasks();
    assert.equal(els.titleRecoveryStatus.hidden, false, 'delayed Copy rejection does not hide paste error');
    assert.equal(els.titleRecoveryStatus.textContent, unrelatedMsg, 'delayed Copy rejection does not overwrite paste error');
    assert.equal(els.titleRecoveryCopy.textContent, 'Copy backup', 'delayed Copy rejection does not flash Copy failed');

    // Immediate Copy success while an unrelated paste validation error is visible preserves the paste error
    setMockNavigator({ clipboard: { writeText: () => Promise.resolve() } });
    els.titleRecoveryCopy.click();
    await flushMicrotasks();
    assert.equal(els.titleRecoveryCopy.textContent, 'Copied backup', 'fresh Copy success still flashes Copied backup');
    assert.equal(els.titleRecoveryStatus.hidden, false, 'fresh Copy success does not clear unrelated paste error');
    assert.equal(els.titleRecoveryStatus.textContent, unrelatedMsg, 'fresh Copy success preserves unrelated paste error text');
    clearTimeout(menu._copyTimer);

    // Concurrent Copy attempts race: late older rejection cannot overwrite newer success, and late older success cannot clear newer failure
    const copyRace1 = makeDeferred();
    const copyRace2 = makeDeferred();
    let raceCall = 0;
    setMockNavigator({
      clipboard: {
        writeText: () => (++raceCall === 1 ? copyRace1.promise : copyRace2.promise),
      },
    });
    els.titleRecoveryCopy.textContent = 'Copy backup';
    els.titleRecoveryCopy.click();
    els.titleRecoveryCopy.click();
    copyRace2.resolve();
    await flushMicrotasks();
    assert.equal(els.titleRecoveryCopy.textContent, 'Copied backup', 'newer concurrent Copy success updates button');
    copyRace1.reject(new Error('Stale copy 1 failed'));
    await flushMicrotasks();
    assert.equal(els.titleRecoveryCopy.textContent, 'Copied backup', 'late older Copy rejection does not overwrite newer success');
    assert.equal(els.titleRecoveryStatus.textContent, unrelatedMsg, 'late older Copy rejection does not overwrite status');

    const copyRace3 = makeDeferred();
    const copyRace4 = makeDeferred();
    raceCall = 0;
    setMockNavigator({
      clipboard: {
        writeText: () => (++raceCall === 1 ? copyRace3.promise : copyRace4.promise),
      },
    });
    els.titleRecoveryCopy.click();
    els.titleRecoveryCopy.click();
    copyRace4.reject(new Error('Newer copy failed'));
    await flushMicrotasks();
    assert.equal(els.titleRecoveryCopy.textContent, 'Copy failed', 'newer concurrent Copy rejection flashes Copy failed');
    assert.match(els.titleRecoveryStatus.textContent, /Download backup/, 'newer concurrent Copy rejection preserves Download backup guidance');
    copyRace3.resolve();
    await flushMicrotasks();
    assert.equal(els.titleRecoveryCopy.textContent, 'Copy failed', 'late older Copy success does not overwrite newer Copy failed');
    assert.equal(els.titleRecoveryStatus.hidden, false, 'late older Copy success does not clear newer Download backup guidance');
    assert.match(els.titleRecoveryStatus.textContent, /Download backup/, 'Download backup guidance preserved after stale Copy resolves');
    clearTimeout(menu._copyTimer);

    // Delayed file import read failure racing with deferred Copy rejection must not overwrite import error
    const deferredImportRead = makeDeferred();
    const pendingFailedImport = menu._importCorruptBackupFile({ text: () => deferredImportRead.promise });
    deferredCopy = makeDeferred();
    setMockNavigator({ clipboard: { writeText: () => deferredCopy.promise } });
    els.titleRecoveryCopy.textContent = 'Copy backup';
    els.titleRecoveryCopy.click();
    deferredImportRead.reject(new Error('Disk read error'));
    const failedImportRes = await pendingFailedImport;
    assert.equal(failedImportRes.ok, false, 'failed file read returns error');
    assert.equal(failedImportRes.error, 'read-failed', 'failed file read reports read-failed');
    assert.equal(els.titleRecoveryStatus.hidden, false, 'file read failure shows recovery status');
    assert.equal(
      els.titleRecoveryStatus.textContent,
      'Could not read the selected backup file.',
      'file read failure shows expected import error',
    );
    deferredCopy.reject(new Error('Late clipboard denial after import read failure'));
    await flushMicrotasks();
    assert.equal(els.titleRecoveryStatus.hidden, false, 'prior clipboard rejection keeps import error visible');
    assert.equal(
      els.titleRecoveryStatus.textContent,
      'Could not read the selected backup file.',
      'prior clipboard rejection does not overwrite newer import read error',
    );
    assert.equal(els.titleRecoveryCopy.textContent, 'Copy backup', 'prior clipboard rejection does not flash Copy failed');

    // Fresh Copy failure after import read failure still provides Download backup fallback guidance
    setMockNavigator({ clipboard: { writeText: () => Promise.reject(new Error('Fresh clipboard denial')) } });
    els.titleRecoveryCopy.click();
    await flushMicrotasks();
    assert.equal(els.titleRecoveryCopy.textContent, 'Copy failed', 'fresh Copy failure flashes Copy failed');
    assert.equal(els.titleRecoveryStatus.hidden, false, 'fresh Copy failure shows recovery status');
    assert.match(els.titleRecoveryStatus.textContent, /Download backup/, 'fresh Copy failure preserves Download backup fallback');
    clearTimeout(menu._copyTimer);

    // Delayed Copy success and rejection across Reset are ignored
    for (const outcome of ['resolve', 'reject']) {
      mem.setItem('solistation-codex-v1', `{"zones":["reset-${outcome}"`);
      codex.reload();
      menu.setStorageStatus(storage.status);
      const pendingCopy = makeDeferred();
      setMockNavigator({ clipboard: { writeText: () => pendingCopy.promise } });
      els.titleRecoveryCopy.click();
      els.titleRecoveryReset.click();
      els.titleRecoveryReset.click();
      assert.equal(storage.writeLocked, false, `reset unlocked storage (${outcome})`);
      assert.equal(els.titleRecoveryBanner.hidden, true, `reset hid recovery banner (${outcome})`);
      if (outcome === 'resolve') pendingCopy.resolve();
      else pendingCopy.reject(new Error('Late reset copy failure'));
      await flushMicrotasks();
      assert.equal(els.titleRecoveryStatus.hidden, true, `late Copy ${outcome} after reset keeps status hidden`);
      assert.equal(els.titleRecoveryStatus.textContent, '', `late Copy ${outcome} after reset keeps status empty`);
      assert.equal(els.titleRecoveryCopy.textContent, 'Copy backup', `late Copy ${outcome} after reset does not flash button`);
    }

    // Delayed Copy success and rejection across a new quarantine are ignored
    for (const outcome of ['resolve', 'reject']) {
      mem.setItem('solistation-codex-v1', `{"zones":["old-q-${outcome}"`);
      codex.reload();
      menu.setStorageStatus(storage.status);
      const pendingCopy = makeDeferred();
      setMockNavigator({ clipboard: { writeText: () => pendingCopy.promise } });
      els.titleRecoveryCopy.click();

      mem.setItem('solistation-codex-v1', `{"zones":["new-q-${outcome}"`);
      codex.reload();
      menu.setStorageStatus(storage.status);
      assert.equal(storage.writeLocked, true, `new quarantine active (${outcome})`);
      assert.equal(els.titleRecoveryStatus.hidden, true, `new quarantine starts with clean status (${outcome})`);
      assert.equal(els.titleRecoveryCopy.textContent, 'Copy backup', `new quarantine resets copy label (${outcome})`);

      if (outcome === 'resolve') pendingCopy.resolve();
      else pendingCopy.reject(new Error('Late old-quarantine copy failure'));
      await flushMicrotasks();
      assert.equal(els.titleRecoveryStatus.hidden, true, `late Copy ${outcome} from old quarantine does not touch new quarantine status`);
      assert.equal(els.titleRecoveryStatus.textContent, '', `late Copy ${outcome} from old quarantine leaves new status empty`);
      assert.equal(els.titleRecoveryCopy.textContent, 'Copy backup', `late Copy ${outcome} from old quarantine does not flash button`);
    }

    unsub();
  } finally {
    if (menu) clearTimeout(menu._copyTimer);
    globalThis.document = origDoc;
    globalThis.window = origWin;
    globalThis.localStorage = origLocalStorage;
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    else delete globalThis.navigator;
  }
}

// --- 13. Isolated StorageService regression: CAS, active quarantine, wrong/empty JSON
{
  const mem = makeMemoryStore();
  const svc = new StorageService({ getStore: () => mem });
  const rawCorrupt = '{"zones":["bay"';
  mem.setItem('solistation-codex-v1', rawCorrupt);
  svc.getJSON('solistation-codex-v1', { quarantine: true });
  assert.equal(svc.writeLocked, true);
  assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt);

  // Unrelated valid JSON objects rejected without unlocking or removing backup
  for (const unrelated of [
    JSON.stringify({ videoQuality: 'high' }),
    JSON.stringify({ fov: 72, volume: 0.8 }),
    '{}',
  ]) {
    const res = svc.restoreCorrupt(unrelated);
    assert.equal(res.ok, false, `unrelated JSON rejected: ${unrelated}`);
    assert.equal(res.error, 'invalid-structure');
    assert.equal(svc.writeLocked, true, 'write lock stays active on unrelated JSON');
    assert.equal(mem.getItem('solistation-codex-v1'), rawCorrupt, 'corrupt original preserved');
    assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, 'backup preserved on unrelated JSON');
  }

  // Malformed known codex fields (top-level and nested element types) rejected
  // without unlocking or removing backup
  for (const badField of [
    JSON.stringify({ zones: 'bay' }),
    JSON.stringify({ zones: [null] }),
    JSON.stringify({ zones: [123] }),
    JSON.stringify({ zones: [''] }),
    JSON.stringify({ crystals: ['bad'] }),
    JSON.stringify({ gates: [-1] }),
    JSON.stringify({ roosts: [99] }),
    JSON.stringify({ roosts: [-1] }),
    JSON.stringify({ roosts: ['0'] }),
    JSON.stringify({ fieldSurveys: [null] }),
    JSON.stringify({ visitedSystems: [null] }),
    JSON.stringify({ dials: ['bad'] }),
    JSON.stringify({ dials: [-1] }),
    JSON.stringify({ pack: { quartz: -1 } }),
    JSON.stringify({ pack: { quartz: 'lots' } }),
    JSON.stringify({ armory: { equipped: 42 } }),
    JSON.stringify({ armory: { finds: [99] } }),
    JSON.stringify({ dispatches: [null] }),
    JSON.stringify({ orbBest: -5 }),
    JSON.stringify({ synthCalibrated: 'yes' }),
  ]) {
    const res = svc.restoreCorrupt(badField);
    assert.equal(res.ok, false, `malformed codex field rejected: ${badField}`);
    assert.equal(res.error, 'invalid-structure', `expected invalid-structure for ${badField}`);
    assert.equal(svc.writeLocked, true);
    assert.equal(mem.getItem('solistation-codex-v1'), rawCorrupt);
    assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt);
  }

  // Recognized fields whose values are discarded by actual Codex hydration
  // (leaving an empty expedition) are rejected while preserving quarantine
  for (const discardedPayload of [
    JSON.stringify({ visitedSystems: ['not-a-real-system'] }),
    JSON.stringify({ visitedSystems: ['solis-iv'] }),
    JSON.stringify({ fieldSurveys: ['not-a-real-system'] }),
    JSON.stringify({ fieldSurveys: ['solis-iv'] }),
    JSON.stringify({ pack: { bogus: 1 } }),
    JSON.stringify({ pack: { quartz: 0 } }),
    JSON.stringify({ armory: { equipped: 'not-a-frame', finds: ['bogus'] } }),
    JSON.stringify({ dispatches: ['not-a-dispatch'] }),
    JSON.stringify({ dispatches: ['last-light'] }),
    JSON.stringify({ dials: [99] }),
    JSON.stringify({ logs: ['canopy'] }),
    JSON.stringify({ milestones: ['tinkerer'] }),
    JSON.stringify({ zones: ['bay'] }),
    JSON.stringify({ zones: ['cryo'] }),
  ]) {
    const res = svc.restoreCorrupt(discardedPayload);
    assert.equal(res.ok, false, `Codex-discarded payload rejected: ${discardedPayload}`);
    assert.equal(res.error, 'empty-save', `expected empty-save for ${discardedPayload}`);
    assert.equal(svc.writeLocked, true, `write lock stays active for ${discardedPayload}`);
    assert.equal(mem.getItem('solistation-codex-v1'), rawCorrupt, `corrupt original preserved for ${discardedPayload}`);
    assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, `backup preserved for ${discardedPayload}`);
  }

  // Valid hydrated progress across specialized Codex fields succeeds
  for (const validHydrated of [
    JSON.stringify({ roosts: [0] }),
    JSON.stringify({ visitedSystems: ['solis-iv', 'vespera-prime'] }),
    JSON.stringify({ fieldSurveys: ['vespera-prime'] }),
    JSON.stringify({ pack: { quartz: 2 } }),
    JSON.stringify({ armory: { equipped: 'finch', finds: ['ibis'] } }),
    JSON.stringify({ dispatches: ['bellwether'] }),
    JSON.stringify({ zones: ['bay', 'bridge'], pack: { futureItem: 3 } }),
  ]) {
    mem.setItem('solistation-codex-v1', rawCorrupt);
    svc.getJSON('solistation-codex-v1', { quarantine: true });
    const res = svc.restoreCorrupt(validHydrated);
    assert.equal(res.ok, true, `valid hydrated backup accepted: ${validHydrated}`);
    assert.equal(svc.writeLocked, false);
    assert.equal(mem.getItem('solistation-codex-v1'), validHydrated);
    assert.equal(mem.getItem(CODEX_BACKUP_KEY), null);
  }

  // Re-quarantine for remaining empty-save and CAS checks
  mem.setItem('solistation-codex-v1', rawCorrupt);
  svc.getJSON('solistation-codex-v1', { quarantine: true });

  // Structurally valid but empty expedition rejected by default (preserves original)
  const emptySave = JSON.stringify({ expedition: 'exp-1', zones: [], milestones: [] });
  const emptyRes = svc.restoreCorrupt(emptySave);
  assert.equal(emptyRes.ok, false, 'empty expedition save rejected by default');
  assert.equal(emptyRes.error, 'empty-save');
  const resetLabel = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
    .match(/id="titleRecoveryReset"[^>]*>([^<]+)</)[1].replace('&amp;', '&');
  assert.ok(emptyRes.message.includes(`"${resetLabel}"`), 'empty-save message names the banner button');
  assert.equal(svc.writeLocked, true, 'write lock stays active on empty save');
  assert.equal(mem.getItem('solistation-codex-v1'), rawCorrupt, 'corrupt original preserved on empty save');
  assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, 'backup preserved on empty save');

  // Compare-and-set: external tab overwrote key with newer valid expedition while still locked
  const newerValid = JSON.stringify({ zones: ['bay', 'bridge', 'eva'], milestones: ['orbit'] });
  mem.setItem('solistation-codex-v1', newerValid);
  const casRes = svc.restoreCorrupt(JSON.stringify({ zones: ['bay', 'airlock'] }));
  assert.equal(casRes.ok, false, 'CAS rejects restore when current stored raw no longer matches quarantine');
  assert.equal(casRes.stale, true);
  assert.equal(casRes.error, 'stale-quarantine');
  assert.equal(mem.getItem('solistation-codex-v1'), newerValid, 'newer valid expedition is not overwritten');
  assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, 'backup is not removed on CAS mismatch');

  // Active quarantine required: after recovering newer valid expedition, late restoreCorrupt fails
  const recovered = svc.getJSON('solistation-codex-v1', { quarantine: true });
  assert.equal(recovered.ok, true);
  assert.equal(svc.writeLocked, false);
  // Keep a backup key around to prove late restoreCorrupt does not touch it either
  mem.setItem(CODEX_BACKUP_KEY, rawCorrupt);
  const lateRes = svc.restoreCorrupt(JSON.stringify({ zones: ['bay', 'airlock'] }));
  assert.equal(lateRes.ok, false, 'late restoreCorrupt fails when quarantine is no longer active');
  assert.equal(lateRes.stale, true);
  assert.equal(lateRes.error, 'not-corrupt');
  assert.equal(mem.getItem('solistation-codex-v1'), newerValid, 'recovered newer expedition preserved');
  assert.equal(mem.getItem(CODEX_BACKUP_KEY), rawCorrupt, 'backup not removed when quarantine inactive');

  // Explicit allowEmpty: true permits restoring an empty save when intentionally requested
  mem.setItem('solistation-codex-v1', rawCorrupt);
  svc.getJSON('solistation-codex-v1', { quarantine: true });
  const explicitEmptyRes = svc.restoreCorrupt(emptySave, { allowEmpty: true });
  assert.equal(explicitEmptyRes.ok, true, 'explicit allowEmpty: true succeeds');
  assert.equal(svc.writeLocked, false);
  assert.equal(mem.getItem('solistation-codex-v1'), emptySave);
  assert.equal(mem.getItem(CODEX_BACKUP_KEY), null);
}

console.log('storage tests passed');
