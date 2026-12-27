import assert from 'node:assert/strict';
import { Codex } from '../src/codex.js';
import { operation, dispatch, turnDial, SIGNALS, DIALS } from '../src/lastLight.js';
import { frameUnlocked } from '../src/armory.js';
import { mockLocalStorage } from './helpers.mjs';

const store = mockLocalStorage();
const c = new Codex();
assert.equal(operation(c).next.id, 'locker');
assert.equal(store.size, 0, 'viewing a mission never writes a save');
assert.equal(dispatch(c, 'bellwether'), true);
assert.equal(dispatch(c, 'bellwether'), false);
assert.equal(dispatch(c, 'tracking'), true);
c.unlockMilestone('relay');
assert.equal(operation(c).received.length, 2);
assert.equal(operation(c).next.id, 'locker');
assert.equal(turnDial(c, 0), false);
assert.equal(dispatch(c, 'orbit-link'), false);
assert.equal(dispatch(c, 'stop'), true);
c.edit(() => c.gear.add('blaster'));
assert.equal(operation(c).next.id, 'vault');
c.markFlag('wreckSalvaged');
c.unlockMilestone('vaultbreaker');
assert.equal(operation(c).received.length, SIGNALS.length);
assert.equal(operation(c).next.id, 'dial');
assert.equal(operation(c).tracking, false);
assert.equal(dispatch(c, 'tracking'), true);
assert.equal(turnDial(c, 999), false);
assert.equal(dispatch(c, 'ground-link'), false, 'must recover all three phases');
assert.ok(!frameUnlocked(c, 'afterglow'));
for (let i = 0; i < DIALS.length; i++) {
  for (let n = 0; n < DIALS[i]; n++) {
    assert.equal(turnDial(c, i), true);
    assert.equal(new Codex().dials[i], n + 1);
  }
  assert.equal(turnDial(c, i), false, 'a matched trace latches');
}
const other = new Codex();
assert.equal(dispatch(c, 'ground-link'), true);
assert.equal(dispatch(c, 'ground-link'), false);
assert.ok(frameUnlocked(c, 'afterglow') && operation(c).complete && !operation(c).tracking);
assert.equal(dispatch(c, 'tracking'), false);
assert.equal(dispatch(other, 'orbit-link'), true);
const copy = new Codex();
assert.equal(operation(copy).channel.id, 'orbit-link');
assert.ok(!copy.dispatches.has('ground-link') && frameUnlocked(copy, 'afterglow'));
assert.equal(turnDial(copy, 0), false);
copy.reset();
assert.equal(dispatch(c, 'ground-link'), false, 'another tab erased the expedition');
store.set('solistation-codex-v1', JSON.stringify({ dispatches: ['bad', 'last-light', 'orbit-link'], dials: [-1, 7, '1'] }));
const clean = new Codex();
assert.deepEqual([...clean.dispatches], []);
assert.deepEqual(clean.dials, [0, 0, 0]);
assert.equal(operation(clean).complete, false);
console.log('Last Light: recovery order, tuning, links, unlocks, saves & resets passed');
