// Field Pack economy, multi-tab editing and presentation contracts.
import assert from 'node:assert/strict';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';
import { Codex } from '../src/codex.js';
import { Pack, STACK, ITEMS, REFINERY } from '../src/inventory.js';
import { LOCKERS, PODS } from '../src/gearSites.js';
import { FRAMES } from '../src/armory.js';
import { frameArt, itemArt } from '../src/packArt.js';

registerThreeLoader();
const { packPage } = await import('../src/packView.js');

mockLocalStorage();
const fresh = () => new Pack(new Codex({ persist: false }));

// A batch may use the slot it empties, never a ninth slot.
{
  const p = fresh();
  p.add('quartz', 7 * STACK);
  p.add('ferrite', 21);
  assert.equal(p.refineBlocked('beryl'), 'full');
  assert.equal(p.refine('beryl'), false);
  assert.equal(p.count('ferrite'), 21);
  p.drop('ferrite', 1);
  assert.equal(p.refineBlocked('beryl'), null);
  assert.equal(p.refine('beryl'), true);
  assert.equal(p.count('beryl'), 10);
  assert.equal(p.slots.length, p.capacity);
  assert.equal(p.refine('beryl'), false);
  assert.equal(p.refine('toString'), false);
  assert.equal(p.refine('core'), false);
}

for (const [id, recipe] of Object.entries(REFINERY)) {
  const p = fresh();
  for (const [item, n] of Object.entries(recipe.cost)) {
    assert.ok(ITEMS[item]);
    assert.equal(p.refine(id), false, 'a partial recipe spends nothing');
    p.add(item, n);
  }
  let changes = 0;
  p.onChange = () => changes++;
  assert.equal(p.refine(id), true);
  assert.equal(changes, 1);
  assert.deepEqual(p.slots, [{ id, n: recipe.n }]);
}

// An unopened cache offers both items or neither. Another tab sees a single
// consistent state even if both tried to open it.
{
  const a = new Pack(new Codex()), b = new Pack(new Codex());
  const pod = PODS[0];
  a.add('beryl', 7 * STACK);
  assert.ok(Object.entries(pod.give).every(([id, n]) => a.room(id) >= n));
  assert.equal(a.canFit(pod.give), false, 'two deposits cannot share the same free slot');
  assert.equal(a.openCache(pod), null);
  assert.ok(!a.codex.caches.has(pod.id));
  assert.equal(a.count('ferrite'), 0);
  a.drop('beryl', STACK);
  assert.deepEqual(a.openCache(pod), { fresh: false, give: pod.give });
  assert.equal(b.openCache(pod), null);
  assert.equal(b.count('quartz'), pod.give.quartz);
  assert.equal(b.count('ferrite'), pod.give.ferrite);
  const locker = LOCKERS.find((c) => c.gear === 'blaster');
  assert.equal(b.openCache(locker).fresh, true);
  assert.equal(a.openCache(locker), null);
  assert.ok(a.has('blaster'));
  a.codex.reset();
}

{
  const p = fresh(), locker = LOCKERS.find((c) => c.gear === 'jetpack');
  p.grant('jetpack');
  assert.deepEqual(p.openCache(locker), { fresh: false, give: { ferrite: 30, beryl: 20 } });
  assert.equal(p.openCache(locker), null);
}

// Emergency reserves are limited, persisted, single-use, and reset with the
// expedition. The second tab cannot double-spend ore or a repair.
{
  const a = new Pack(new Codex());
  a.add('beryl', 40);
  a.add('ferrite', 50);
  a.add('sungold', 5);
  const b = new Pack(new Codex());
  assert.ok(a.refine('cell') && b.refine('cell'));
  assert.equal(a.refine('cell'), false);
  assert.equal(a.refineBlocked('cell'), 'limit');
  assert.equal(a.add('cell', 1), 0);
  assert.equal(a.count('ferrite'), 20);
  assert.ok(b.refine('patch'));
  assert.equal(a.refine('patch'), false);
  assert.equal(a.count('patch'), 1);
  assert.equal(a.patchHull(), true);
  assert.equal(b.patchHull(), false);
  assert.equal(b.saveShield(), true);
  assert.equal(new Pack(new Codex()).count('cell'), 1);
  a.codex.reset();
  assert.equal(b.saveShield(), false);
  assert.deepEqual(b.slots, []);
}

{
  const p = fresh();
  p.setShipCargoBonus(4);
  p.add('ferrite', 9 * STACK);
  p.add('core', 2);
  p.setShipCargoBonus(0);
  const cargo = packPage(p, 'cargo', 9);
  assert.match(cargo, /Over capacity/);
  assert.match(cargo, /data-drop="core" data-n="2"/, 'cargo above capacity remains visible and droppable');
  assert.equal(p.room('core'), STACK - 2);
  assert.equal(p.room('beryl'), 0);
}

{
  const p = fresh();
  for (const id of Object.keys(ITEMS)) assert.doesNotMatch(itemArt(id), /undefined/);
  for (const f of FRAMES) assert.doesNotMatch(frameArt(f.id), /undefined/);
  const cargo = packPage(p, 'cargo');
  assert.match(cargo, /data-locate="multitool"/);
  assert.match(cargo, /data-build="frame"/);
  assert.equal(cargo.match(/<li /g).length, p.capacity);
  assert.match(packPage(p, 'armory', 'finch'), /data-locate="blaster"/);
  p.grant('blaster');
  assert.match(packPage(p, 'armory', 'finch'), /data-equip="finch" >Equip/);
  assert.match(packPage(p, 'armory', 'shrike'), /data-equip="shrike" disabled/);
  for (const tab of ['cargo', 'armory', 'bench', 'refine', 'tech']) {
    const page = packPage(p, tab);
    assert.doesNotMatch(page, /undefined|NaN/);
    assert.ok(page.includes(`data-pack-tab="${tab}" aria-pressed="true"`));
  }
}
// A discovery reward is paid once across tabs, whole or not at all.
{
  const a = new Pack(new Codex()), b = new Pack(new Codex());
  const done = (c) => c.milestones.has('monolith');
  const give = { sungold: 15, quartz: 15 };
  a.add('ferrite', 7 * STACK);
  assert.equal(a.payOnce(done, give), 'full');
  assert.equal(a.count('sungold') + a.count('quartz'), 0, 'a full pack takes no part of the reward');
  assert.ok(!a.codex.milestones.has('monolith'));
  a.drop('ferrite', STACK);
  assert.equal(a.payOnce(done, give), 'paid');
  a.codex.unlockMilestone('monolith');
  assert.equal(b.payOnce(done, give), 'known', 'the other tab reads the saved record');
  assert.equal(b.count('sungold'), 15);
  assert.equal(b.count('quartz'), 15);
  a.codex.reset();
  assert.equal(b.payOnce(done, give), 'paid', 'a new expedition can claim again without a reload');
  assert.equal(b.count('sungold'), 15);
  b.codex.reset();
}

console.log('pack: caches, refining, reserves, equipment and pack pages passed');
