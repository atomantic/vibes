import assert from 'node:assert/strict';
import { waitForTitle0Barrier } from './lifecycleE2E.mjs';

// Reproduce the ordering seen in hosted Chrome: the loading text is visible
// while the requestPaused message still awaits delivery to the test runner.
let pausedRequest = null;
const barrier = waitForTitle0Barrier(() => pausedRequest, async () => true, 2000);
let completed = false;
barrier.then(() => { completed = true; });
await new Promise((resolve) => setImmediate(resolve));
assert.equal(completed, false, 'restoring text alone cannot release the barrier');
pausedRequest = 'starship-request';
await barrier;
assert.equal(completed, true, 'delivery of the held request releases the barrier');

// The reverse order must also wait, and neither a missing request nor a missing
// loading state may silently pass after the timeout.
let restoring = false;
const reverse = waitForTitle0Barrier(() => pausedRequest, async () => restoring, 2000);
completed = false;
reverse.then(() => { completed = true; });
await new Promise((resolve) => setImmediate(resolve));
assert.equal(completed, false, 'held request alone cannot release the barrier');
restoring = true;
await reverse;
assert.equal(completed, true);
await assert.rejects(waitForTitle0Barrier(() => null, async () => true, 1), /timed out/);
await assert.rejects(waitForTitle0Barrier(() => pausedRequest, async () => false, 1), /timed out/);
console.log('lifecycleBarrier: held request and restoring state must both arrive');
