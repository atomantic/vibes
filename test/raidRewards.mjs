// The raid should report cargo that actually landed in the Pack. Test the
// reserve against the real slot math and save generation, without a browser.
import assert from 'node:assert/strict';
import { mockLocalStorage, registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const { Vector3 } = await import('three');
const { FrontierEncounters } = await import('../src/encounters.js');
const { Codex } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');

const anchor = new Vector3(-110, 0, -100);
const pack = new Pack(new Codex({ persist: false, listen: false }));
const events = [];
const encounter = new FrontierEncounters(null, {
  pack, onEvent: (event, data) => events.push({ event, data }),
});
const notices = (event) => events.filter((o) => o.event === event).map((o) => o.data);
const step = (dt = 0.25, opts = {}) => encounter.update(dt, 0, { anchor, enabled: true, ...opts });
const earned = () => [pack.count('sungold'), pack.count('core')];
function start(cargo) {
  encounter.reset();
  pack.codex.reset();
  for (const [item, qty] of Object.entries(cargo)) assert.equal(pack.add(item, qty), qty);
  events.length = 0;
}
function clear(night = false) {
  encounter.spawnRaid(anchor, { immediate: true, night });
  const squad = [...encounter.foes];
  for (const f of squad) encounter.damage(f, 500);
  encounter.damage(squad[0], 500);
  assert.equal(notices('waveClear').length, 1);
  return notices('waveClear')[0];
}
function pickup(qty) {
  const orb = encounter.orbs.find((o) => !o.active);
  Object.assign(orb, { active: true, kind: 'loot', item: 'beryl', qty, ttl: 35 });
  orb.pos.copy(anchor);
  orb.vel.set(0, 0, 0);
  step(1 / 60);
  assert.equal(orb.active, false, 'a held reward cannot also remain in the field');
}

for (const night of [false, true]) {
  start({});
  const { sungold, core } = clear(night);
  assert.deepEqual([sungold, core], night ? [40, 2] : [20, 1]);
  assert.deepEqual(earned(), [sungold, core]);
  assert.equal(notices('lootHeld').length, 0);
  step();
  assert.deepEqual(earned(), [sungold, core]);
}

start({ ferrite: 800 });
let edits = 0;
pack.onChange = () => { edits++; };
const full = clear();
assert.deepEqual([full.sungold, full.core], [0, 0], 'never announce an unpaid wave bonus');
assert.equal(notices('lootHeld').length, 1);
for (let i = 0; i < 30; i++) step();
assert.equal(edits, 0, 'a blocked hold does not hammer storage or redraw the pack');
step(0);
pack.drop('ferrite', 100);
step();
assert.deepEqual(earned(), [0, 1], 'one free slot takes the scarce core first');
step();
assert.deepEqual(earned(), [0, 1]);
pack.drop('ferrite', 100);
step();
step();
assert.deepEqual(earned(), [20, 1]);
assert.deepEqual(notices('pickup').map((p) => [p.item, p.qty]), [['core', 1], ['sungold', 20]]);

start({ ferrite: 600, sungold: 95, core: 99 });
const partial = clear(true);
assert.deepEqual([partial.sungold, partial.core], [5, 1]);
assert.equal(notices('lootHeld').length, 1, 'one notice covers both materials');
pack.drop('sungold', 4);
step();
assert.equal(pack.count('sungold'), 100);
pack.drop('ferrite', 200);
step();
step();
assert.deepEqual(earned(), [131, 101], 'only the balance can be paid again');

start({ ferrite: 700, beryl: 97 });
pickup(8);
pickup(16);
assert.deepEqual(notices('pickup').map((p) => p.qty), [3]);
assert.equal(notices('lootHeld').length, 1);
pack.drop('ferrite', 100);
step();
step();
assert.equal(pack.count('beryl'), 121);
assert.deepEqual(notices('pickup').map((p) => p.qty), [3, 21]);

for (const end of ['timeout', 'leave', 'reset', 'other tab']) {
  start({ ferrite: 800 });
  clear();
  if (end === 'timeout') {
    for (let i = 0; i < 140; i++) step();
    assert.deepEqual(notices('lootHeld').map((n) => n.seconds), [35, 10], 'one last reminder after combat');
    assert.equal(notices('lootExpired').length, 1);
  } else if (end === 'leave') step(0, { visible: false, enabled: false });
  else if (end === 'reset') encounter.reset();
  else pack.codex.reset();
  pack.drop('ferrite', 200);
  step();
  assert.deepEqual(earned(), [0, 0], end);
  assert.equal(notices('pickup').length, 0);
}
// A recovered encounter award is independent of unrelated Drop/Undo records.
// Reconcile the real encounter callback against a peer zone update after a
// read-only storage outage; no credit may vanish or be capped by a drop.
{
  mockLocalStorage();
  const local = globalThis.localStorage;
  let readFail = false;
  let writes = 0;
  globalThis.localStorage = {
    getItem(key) {
      if (readFail) throw new Error('storage read failed');
      return local.getItem(key);
    },
    setItem(key, value) {
      writes++;
      return local.setItem(key, value);
    },
    removeItem: (key) => local.removeItem(key),
  };
  const codexA = new Codex({ listen: false });
  const packA = new Pack(codexA);
  const encounterA = new FrontierEncounters(null, { pack: packA });
  assert.equal(packA.add('ferrite', 100), 100);
  assert.equal(packA.add('quartz', 700), 700);
  assert.equal(codexA.flush(), true);
  const codexB = new Codex({ listen: false });
  assert.equal(encounterA._stow('ferrite', 20), 0);
  assert.equal(encounterA._held.cargo.ferrite, 20);
  assert.equal(codexB.visitZone('outdoors'), true);
  codexB.flush();
  readFail = true;
  const writesBefore = writes;
  assert.equal(packA.drop('ferrite', 1), 1);
  assert.equal(packA.drop('quartz', 100), 100);
  encounterA._recoverLoot(0.25);
  assert.equal(encounterA._held, null, 'all 20 earned loot credited once');
  assert.equal(packA.count('ferrite'), 119);
  assert.equal(packA.count('quartz'), 600);
  assert.equal(writes, writesBefore);
  const conflicts = [];
  codexA.onMutationConflict = (info) => conflicts.push(info);
  codexA.onPackConflict = (info) => conflicts.push(info);
  readFail = false;
  assert.equal(codexA.flush(), true);
  assert.equal(packA.count('ferrite'), 119, 'loot not paired with unrelated one-unit drop');
  assert.equal(packA.count('quartz'), 600);
  assert.equal(packA.slots.length, 8);
  assert.deepEqual(conflicts, []);
  const persisted = JSON.parse(local.getItem('solistation-codex-v1'));
  assert.equal(persisted.pack.ferrite, 119);
  assert.equal(persisted.pack.quartz, 600);
  assert.ok(persisted.zones.includes('outdoors'));
  mockLocalStorage();
}

console.log('Raid clear and magnetic loot: exact gains, recovery, expiry and expedition reset passed');
