// Pure-Node unit tests for the shared keyed async lock manager (src/actionLock.js).
import assert from 'node:assert/strict';
import { ActionLock } from '../src/actionLock.js';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};

// 1. Deduplicates concurrent async calls for the same key and releases in finally.
{
  const lock = new ActionLock();
  const gate = deferred();
  let calls = 0;
  const states = [];

  const p1 = lock.run('galaxy:warp', () => {
    calls++;
    return gate.promise;
  }, { onStateChange: (busy) => states.push(busy) });

  assert.ok(p1, 'first call returns tracked promise');
  assert.equal(lock.isLocked('galaxy:warp'), true, 'key is locked synchronously');
  assert.deepEqual(states, [true], 'onStateChange(true) fires synchronously');

  const p2 = lock.run('galaxy:warp', () => {
    calls++;
    return Promise.resolve('duplicate');
  }, { onStateChange: (busy) => states.push(busy) });

  assert.equal(p2, null, 'duplicate concurrent call is ignored and returns null');
  assert.equal(calls, 1, 'action executes once');
  assert.deepEqual(states, [true], 'ignored call does not emit state transitions');

  gate.resolve('ok');
  assert.equal(await p1, 'ok');
  assert.equal(lock.isLocked('galaxy:warp'), false, 'lock released after resolution');
  assert.deepEqual(states, [true, false], 'onStateChange(false) fires in finally');

  // Subsequent call after release succeeds.
  const p3 = lock.run('galaxy:warp', () => {
    calls++;
    return Promise.resolve('second');
  });
  assert.equal(await p3, 'second');
  assert.equal(calls, 2);
}

// 2. Releases lock cleanly on async rejection and allows retry.
{
  const lock = new ActionLock();
  const gate = deferred();
  const states = [];

  const p1 = lock.run('eva:enter', () => gate.promise, {
    onStateChange: (busy) => states.push(busy),
  });
  assert.equal(lock.isLocked('eva:enter'), true);
  gate.reject(new Error('network timeout'));
  await assert.rejects(p1, /network timeout/);
  assert.equal(lock.isLocked('eva:enter'), false, 'lock released after rejection');
  assert.deepEqual(states, [true, false]);

  // Retry succeeds cleanly.
  const retry = lock.run('eva:enter', () => Promise.resolve('recovered'));
  assert.equal(await retry, 'recovered');
  assert.equal(lock.isLocked('eva:enter'), false);
}

// 3. Independent keys do not block each other.
{
  const lock = new ActionLock();
  const gateA = deferred();
  const gateB = deferred();
  const a = lock.run('kit:deploy', () => gateA.promise);
  const b = lock.run('transit:orbital', () => gateB.promise);
  assert.ok(a && b);
  assert.equal(lock.isLocked('kit:deploy'), true);
  assert.equal(lock.isLocked('transit:orbital'), true);
  gateA.resolve('deployed');
  await a;
  assert.equal(lock.isLocked('kit:deploy'), false);
  assert.equal(lock.isLocked('transit:orbital'), true);
  gateB.resolve('arrived');
  await b;
  assert.equal(lock.isLocked('transit:orbital'), false);
}

// 4. Synchronous actions execute immediately and release synchronously; sync throw releases.
{
  const lock = new ActionLock();
  let ranSync = false;
  const states = [];
  const p = lock.run('sync:op', () => {
    ranSync = true;
    // Re-entrant call during synchronous execution is blocked.
    assert.equal(lock.run('sync:op', () => 'nested'), null);
    return 42;
  }, { onStateChange: (busy) => states.push(busy) });

  assert.equal(ranSync, true, 'synchronous fn executes before run() returns');
  assert.equal(lock.isLocked('sync:op'), false, 'synchronous fn releases immediately');
  assert.deepEqual(states, [true, false]);
  assert.equal(await p, 42);

  const errStates = [];
  const errP = lock.run('sync:throw', () => {
    throw new Error('boom');
  }, { onStateChange: (busy) => errStates.push(busy) });
  assert.equal(lock.isLocked('sync:throw'), false, 'sync throw releases immediately');
  assert.ok(errP && typeof errP.then === 'function', 'sync throw still returns tracked rejected promise for callers to consume');
  assert.deepEqual(errStates, [true, false]);
  await assert.rejects(errP, /boom/);
}

console.log('actionLock: keyed deduplication, finally release, and sync/async paths passed');
