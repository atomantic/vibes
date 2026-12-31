import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPositionRestoreGate, createPoseSaveCache, samePose } from '../src/positionRestore.js';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const original = { x: 0, y: 3000, z: 0, yaw: 0.7, pitch: -0.1 };
const defaultBay = { x: 0, y: 0, z: 5.5, yaw: 0, pitch: 0 };
const fixture = () => {
  const gate = createPositionRestoreGate(true);
  const importGate = deferred();
  let disk = { ...original }, pos = { ...defaultBay };
  const events = [];
  // All production position writes share savePosition's same gate. Simulate
  // independent autosave, pause, pagehide and visibility events against it.
  const save = (event) => {
    if (gate.blocked) return false;
    disk = { ...pos }; events.push(event); return true;
  };
  const input = () => { if (gate.blocked) return false; pos.x += 1; return true; };
  const begin = (captured = disk) => gate.restore(captured, {
    needsRealm: (saved) => saved.y > 2000,
    ensureRealm: () => importGate.promise,
    isCurrent: () => JSON.stringify(disk) === JSON.stringify(original),
    validate: (saved) => ({ ...saved }),
    teleport: (saved) => { assert.equal(gate.blocked, true, 'remain locked through teleport'); pos = saved; },
  });
  return { gate, importGate, save, input, begin, events, disk: () => disk, position: () => pos, otherTab: (saved) => { disk = saved; } };
};
const attempts = ['autosave', 'pause', 'pagehide', 'visibilitychange'];
{
  const f = fixture();
  const liveSnapshot = { ...original };
  const done = f.begin(liveSnapshot);
  liveSnapshot.y = 0; // mutation of a caller's object cannot change the capture
  assert.equal(f.gate.pending, true);
  assert.equal(f.input(), false);
  for (const event of attempts) assert.equal(f.save(event), false);
  assert.deepEqual(f.disk(), original);
  assert.deepEqual(f.events, []);
  f.importGate.resolve();
  await done;
  assert.deepEqual(f.position(), original, 'restore the pre-await captured position');
  assert.equal(f.gate.blocked, false);
  assert.equal(f.save('pagehide'), true);
  assert.deepEqual(f.disk(), original);
  assert.equal(f.input(), true);
  assert.equal(f.save('autosave'), true);
  assert.equal(f.disk().x, original.x + 1);
}
{
  const f = fixture();
  const done = f.begin();
  for (const event of attempts) assert.equal(f.save(event), false);
  f.importGate.reject(new Error('realm module unavailable'));
  await assert.rejects(done, /realm module unavailable/);
  assert.equal(f.gate.failed, true);
  assert.equal(f.input(), false);
  for (const event of attempts) assert.equal(f.save(event), false);
  assert.deepEqual(f.disk(), original, 'failed boot must never replace a saved location');
  assert.deepEqual(f.events, []);
  // Retrying is a fresh document/module map, not clearing the current lock.
  const reload = fixture();
  const retry = reload.begin(f.disk());
  reload.importGate.resolve();
  await retry;
  assert.deepEqual(reload.position(), original);
  assert.equal(reload.gate.blocked, false);
}
{
  const f = fixture();
  const done = f.begin();
  const newer = { ...original, x: 8 };
  f.otherTab(newer);
  f.importGate.resolve();
  await assert.rejects(done, /saved position changed/);
  assert.equal(f.gate.blocked, true);
  assert.deepEqual(f.position(), defaultBay);
  for (const event of attempts) assert.equal(f.save(event), false);
  assert.deepEqual(f.disk(), newer, 'do not replace another tab\'s newer location');
}
{
  const gate = createPositionRestoreGate(true);
  await assert.rejects(gate.restore(original, {
    needsRealm: () => true, ensureRealm: async () => {}, isCurrent: () => true,
    validate: () => null, teleport: () => assert.fail('invalid position must not teleport'),
  }), /saved realm position is not available/);
  assert.equal(gate.blocked, true);
}
{
  const idle = createPositionRestoreGate(false);
  assert.equal(idle.blocked, false);
  const gate = createPositionRestoreGate(true);
  await gate.restore(null, {});
  assert.equal(gate.blocked, false, 'empty save may start normally');
}
// Verify the actual entry points cannot bypass the same gate, even if no UI
// input event runs (periodic autosave, synthetic pagehide, visibility handler).
const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const save = main.slice(main.indexOf('function savePosition()'), main.indexOf('function readSavedPosition()'));
const schedule = main.slice(main.indexOf('function schedulePositionSave()'), main.indexOf('function savePosition()'));
assert.match(save, /cancelScheduledPositionSave\(\);/);
assert.match(save, /if \(positionRestore\.blocked \|\|/);
assert.match(schedule, /if \(pendingPoseSaveId !== null\) return;/);
assert.match(schedule, /if \(positionRestore\.blocked \|\|/);
assert.match(schedule, /if \(savedPoseCache\.matches\(pose\)\) return;/);
assert.match(schedule, /typeof requestIdleCallback === 'function'/);
assert.match(schedule, /setTimeout\(run, 0\)/);
assert.doesNotMatch(schedule, /syncFromStorage|storage\.setJSON/, 'off-rAF scheduler must not run synchronous storage I/O inside loop()');
assert.match(main, /window\.addEventListener\('pagehide', \(\) => codex\?\.flush\?\.\(\)\)/);
assert.match(main, /window\.addEventListener\('pagehide', savePosition\)/);
assert.match(main, /if \(document\.hidden\) codex\?\.flush\?\.\(\)/);
assert.match(main, /if \(document\.hidden\) savePosition\(\)/);
assert.match(main, /if \(on\) \{\s*codex\?\.flush\?\.\(\);\s*savePosition\(\);/);
assert.match(main, /if \(!initial\) \{\s*codex\?\.flush\?\.\(\);\s*savePosition\(\);/);
assert.match(main, /window\.addEventListener\('storage', \(e\) => \{\s*if \(speedrunActive \|\| \(e\.key !== SAVE_KEY && e\.key !== CODEX_KEY && e\.key !== null\)\) return;\s*const syncGen = \+\+storageSyncGen;\s*if \(e\.key === SAVE_KEY \|\| e\.key === null\) \{\s*cancelScheduledPositionSave\(\);/);
assert.match(main, /codex\.onReload = \(\{ erased \}\) => \{\s*if \(erased && !speedrunActive\) \{\s*cancelScheduledPositionSave\(\);/);
assert.match(main, /if \(!controls\.frozen\) \{\s*saveAcc \+= dt;\s*if \(saveAcc > 3\) \{ saveAcc = 0; schedulePositionSave\(\); \}\s*\}/);
assert.match(save, /if \(savedPoseCache\.matches\(pose\)\) return;/);
assert.ok(
  save.indexOf('savedPoseCache.matches(pose)') < save.indexOf('codex?.syncFromStorage()'),
  'unchanged pose skips codex.syncFromStorage and storage.setJSON',
);
assert.match(save, /if \(res\.ok\) savedPoseCache\.remember\(pose\);/);

// Pose dirty-check cache: stationary ticks skip writes, movement writes, clear() invalidates.
{
  const cache = createPoseSaveCache();
  const pose = { x: 1, y: 2, z: 3, yaw: 0.5, pitch: -0.2 };
  assert.equal(cache.matches(pose), false, 'empty cache never matches');
  cache.remember(pose);
  assert.equal(cache.matches({ ...pose }), true, 'identical pose matches');
  assert.equal(samePose(pose, { ...pose, x: 1.01 }), false, 'position delta invalidates match');
  assert.equal(samePose(pose, { ...pose, yaw: 0.6 }), false, 'yaw delta invalidates match');
  assert.equal(samePose(pose, { ...pose, pitch: 0.1 }), false, 'pitch delta invalidates match');
  // Mutating caller object after remember() must not mutate cached pose.
  pose.x = 99;
  assert.equal(cache.last.x, 1, 'cached pose is a detached copy');
  cache.clear();
  assert.equal(cache.matches({ x: 1, y: 2, z: 3, yaw: 0.5, pitch: -0.2 }), false, 'clear invalidates cached pose');
}
assert.match(main, /if \(faulted \|\| contextLost \|\| positionRestore\.blocked\) return;/);
assert.match(main, /fault && !fault\.hidden && e\.target\?\.nodeType && fault\.contains\(e\.target\)/, 'fault reload remains operable even if an earlier startup error precedes the restore');
const restore = main.indexOf('await positionRestore.restore(captured,');
assert.ok(restore > 0 && restore < main.indexOf("progress(1, 'Ready');") && restore < main.indexOf('loop(last);'));
assert.match(main, /validate: loadPosition,\s*teleport:/);
assert.match(main, /function loadPosition\(d = readSavedPosition\(\)\)/);
assert.match(main, /Your saved location was not replaced\. Reload to retry/);
console.log('positionRestore: delayed/failing imports gate autosave, pagehide, movement and newer cross-tab saves');
