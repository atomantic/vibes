// Node tests for incremental shader warmup scheduling (src/warmup.js),
// chunked ToonPost compilation (src/post.js), and main.js warmup wiring.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const root = new URL('../vendor/three/', import.meta.url).href;
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'three') return { url: root + 'three.module.min.js', shortCircuit: true };
    return next(spec, ctx);
  },
});

const THREE = await import('three');
const { createWarmupQueue } = await import('../src/warmup.js');
const { ToonPost } = await import('../src/post.js');

// Helper: deterministic fake rAF + rIC + timer scheduler.
function createFakeScheduler({ withRic = true } = {}) {
  let nextId = 1;
  const rafs = new Map();
  const rics = new Map();
  const timers = new Map();
  return {
    rafs,
    rics,
    timers,
    raf(cb) { const id = nextId++; rafs.set(id, cb); return id; },
    cancelRaf(id) { rafs.delete(id); },
    ric: withRic ? (cb) => { const id = nextId++; rics.set(id, cb); return id; } : null,
    cancelRic: withRic ? (id) => { rics.delete(id); } : null,
    setTimer(cb) { const id = nextId++; timers.set(id, cb); return id; },
    clearTimer(id) { timers.delete(id); },
    flushOneFrame({ timeRemaining = 12, didTimeout = false } = {}) {
      const rafEntries = [...rafs.entries()];
      rafs.clear();
      for (const [, cb] of rafEntries) cb();
      if (withRic) {
        const ricEntries = [...rics.entries()];
        rics.clear();
        for (const [, cb] of ricEntries) cb({ didTimeout, timeRemaining: () => timeRemaining });
      } else {
        const timerEntries = [...timers.entries()];
        timers.clear();
        for (const [, cb] of timerEntries) cb();
      }
    },
  };
}

// 1. Incremental scheduling: at most one slice per animation/idle frame, yielding across frames.
{
  const sched = createFakeScheduler({ withRic: true });
  const compiledRealms = new Set(['surface']);
  const events = [];
  let orbitTicks = 0;
  let aboardTicks = 0;

  const q = createWarmupQueue({
    compiledRealms,
    budgetMs: 8,
    raf: sched.raf,
    cancelRaf: sched.cancelRaf,
    ric: sched.ric,
    cancelRic: sched.cancelRic,
    setTimer: sched.setTimer,
    clearTimer: sched.clearTimer,
    stages: [
      {
        name: 'stage-1',
        step({ budgetMs }) {
          events.push(`stage-1:${budgetMs}`);
          return true;
        },
      },
      {
        name: 'orbit',
        realmKey: 'orbit',
        step() {
          orbitTicks++;
          events.push(`orbit:${orbitTicks}`);
          return orbitTicks >= 2;
        },
        onComplete() {
          compiledRealms.add('orbit');
        },
      },
      {
        name: 'aboard',
        realmKey: 'aboard',
        step() {
          aboardTicks++;
          events.push(`aboard:${aboardTicks}`);
          return aboardTicks >= 2;
        },
        onComplete() {
          compiledRealms.add('aboard');
        },
      },
    ],
  });

  q.start();
  assert.equal(q.active, true);
  assert.equal(q.done, false);
  assert.equal(q.slices, 0, 'start() does not execute synchronously');
  assert.equal(q.consumeSliceRan(), false);

  // Frame 1: runs only stage-1 (budget clamped by remaining idle time 5 - 1 = 4)
  sched.flushOneFrame({ timeRemaining: 5 });
  assert.deepEqual(events, ['stage-1:4']);
  assert.equal(q.slices, 1);
  assert.equal(q.consumeSliceRan(), true, 'consumeSliceRan() reports slice execution for autoQuality');
  assert.equal(q.consumeSliceRan(), false, 'consumeSliceRan() resets after being consumed');

  // Frame 2: runs first slice of orbit
  sched.flushOneFrame({ timeRemaining: 20 });
  assert.deepEqual(events, ['stage-1:4', 'orbit:1']);
  assert.equal(compiledRealms.has('orbit'), false);

  // Frame 3: finishes orbit
  sched.flushOneFrame({ timeRemaining: 20 });
  assert.deepEqual(events, ['stage-1:4', 'orbit:1', 'orbit:2']);
  assert.equal(compiledRealms.has('orbit'), true);

  // Frame 4: runs first slice of aboard
  sched.flushOneFrame({ didTimeout: true, timeRemaining: 0 });
  assert.deepEqual(events, ['stage-1:4', 'orbit:1', 'orbit:2', 'aboard:1']);
  assert.equal(compiledRealms.has('aboard'), false);

  // Frame 5: finishes aboard
  sched.flushOneFrame({ timeRemaining: 20 });
  assert.deepEqual(events, ['stage-1:4', 'orbit:1', 'orbit:2', 'aboard:1', 'aboard:2']);
  assert.equal(compiledRealms.has('aboard'), true);
  assert.equal(q.done, true);
  assert.equal(q.active, false);
  assert.equal(sched.rafs.size, 0);
  assert.equal(sched.rics.size, 0);
}

// 2. Fallback to setTimeout when requestIdleCallback is unavailable.
{
  const sched = createFakeScheduler({ withRic: false });
  const ran = [];
  const q = createWarmupQueue({
    raf: sched.raf,
    cancelRaf: sched.cancelRaf,
    ric: null,
    cancelRic: null,
    setTimer: sched.setTimer,
    clearTimer: sched.clearTimer,
    stages: [
      { name: 'a', step() { ran.push('a'); return true; } },
      { name: 'b', step() { ran.push('b'); return true; } },
    ],
  });
  q.start();
  sched.flushOneFrame();
  assert.deepEqual(ran, ['a']);
  sched.flushOneFrame();
  assert.deepEqual(ran, ['a', 'b']);
  assert.equal(q.done, true);
}

// 3. Skipping stages whose realmKey is already in compiledRealms (both initially and mid-queue).
{
  const sched = createFakeScheduler({ withRic: true });
  const compiledRealms = new Set(['surface', 'orbit']);
  const ran = [];
  const q = createWarmupQueue({
    compiledRealms,
    raf: sched.raf,
    cancelRaf: sched.cancelRaf,
    ric: sched.ric,
    cancelRic: sched.cancelRic,
    stages: [
      { name: 'orbit-1', realmKey: 'orbit', step() { ran.push('orbit-1'); return true; } },
      { name: 'mid', step() { ran.push('mid'); return true; } },
      { name: 'aboard', realmKey: 'aboard', step() { ran.push('aboard'); return true; } },
    ],
  });
  q.start();
  sched.flushOneFrame();
  assert.deepEqual(ran, ['mid'], 'pre-compiled orbit stage was skipped');
  // Player enters aboard early before the next slice runs
  compiledRealms.add('aboard');
  sched.flushOneFrame();
  assert.deepEqual(ran, ['mid'], 'early aboard entry skipped the remaining aboard warmup stage');
  assert.equal(q.done, true);
}

// 4. Cancellation on faulted / contextLost clears pending handles and discards stale work.
{
  const sched = createFakeScheduler({ withRic: true });
  let healthy = true;
  let ran = 0;
  const q = createWarmupQueue({
    shouldContinue: () => healthy,
    raf: sched.raf,
    cancelRaf: sched.cancelRaf,
    ric: sched.ric,
    cancelRic: sched.cancelRic,
    stages: [
      { name: 's1', step() { ran++; return false; } },
      { name: 's2', step() { ran++; return true; } },
    ],
  });
  q.start();
  assert.equal(sched.rafs.size, 1);
  q.cancel();
  assert.equal(sched.rafs.size, 0, 'cancel() clears pending rAF handle');
  assert.equal(sched.rics.size, 0, 'cancel() clears pending rIC handle');
  assert.equal(q.cancelled, true);
  assert.equal(q.active, false);
  sched.flushOneFrame();
  assert.equal(ran, 0, 'cancelled queue runs zero slices');

  // shouldContinue() returning false mid-queue also cancels cleanly
  const q2 = createWarmupQueue({
    shouldContinue: () => healthy,
    raf: sched.raf,
    cancelRaf: sched.cancelRaf,
    ric: sched.ric,
    cancelRic: sched.cancelRic,
    stages: [
      { name: 's1', step() { ran++; return false; } },
    ],
  });
  q2.start();
  healthy = false;
  sched.flushOneFrame();
  assert.equal(ran, 0, 'queue stops when shouldContinue() becomes false');
  assert.equal(q2.cancelled, true);
  assert.equal(sched.rafs.size, 0);
  assert.equal(sched.rics.size, 0);
}

// 5. ToonPost.prototype.createCompileBatch + compileSlice chunks across frames and preserves render targets.
{
  const scene = new THREE.Scene();
  const visibleGroup = new THREE.Group();
  const hiddenGroup = new THREE.Group();
  hiddenGroup.visible = false;
  const geom = new THREE.BoxGeometry(1, 1, 1);
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(geom, new THREE.MeshBasicMaterial());
    m.name = `vis-${i}`;
    visibleGroup.add(m);
  }
  const hiddenMesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial());
  hiddenMesh.name = 'hidden-0';
  hiddenGroup.add(hiddenMesh);
  scene.add(visibleGroup, hiddenGroup);

  const camera = new THREE.PerspectiveCamera();
  camera.layers.set(1);
  const initialRT = { name: 'initialRT' };
  let currentRT = initialRT;
  const normalCompiled = [];
  const sceneCompiled = [];
  const normalRT = { name: 'normalRT' };
  const sceneRT = { name: 'sceneRT' };
  const normalMat = new THREE.MeshNormalMaterial();

  const fakePost = Object.create(ToonPost.prototype);
  fakePost.scene = scene;
  fakePost.camera = camera;
  fakePost.normalRT = normalRT;
  fakePost.sceneRT = sceneRT;
  fakePost.normalMat = normalMat;
  fakePost.renderer = {
    getRenderTarget: () => currentRT,
    setRenderTarget: (rt) => { currentRT = rt; },
    compile(target, cam, targetScene) {
      assert.equal(targetScene, scene);
      const isNormal = currentRT === normalRT;
      if (isNormal) {
        assert.equal(scene.overrideMaterial, normalMat);
        assert.equal(cam.layers.mask, 1, 'normalRT pass uses layer 0');
      } else {
        assert.equal(currentRT, sceneRT);
        assert.equal(scene.overrideMaterial, null);
        assert.equal(cam.layers.mask, 2, 'sceneRT pass restores camera layer mask');
      }
      target.traverse((obj) => {
        if (isNormal) normalCompiled.push(obj.name);
        else sceneCompiled.push(obj.name);
      });
    },
  };

  // visibleOnly: true skips hiddenMesh and chunks by maxObjects = 4
  const batch = fakePost.createCompileBatch({ visibleOnly: true });
  assert.equal(batch.objects.length, 6);
  let sliceCount = 0;
  while (!fakePost.compileSlice(batch, { budgetMs: 0, maxObjects: 4 })) {
    sliceCount++;
    assert.equal(currentRT, initialRT, 'render target restored after intermediate slice');
    assert.equal(scene.overrideMaterial, null, 'overrideMaterial restored after intermediate slice');
    assert.equal(camera.layers.mask, 2, 'camera layer mask restored after intermediate slice');
  }
  sliceCount++;
  assert.equal(sliceCount, 3, '6 objects x 2 passes with maxObjects=4 takes 3 slices');
  assert.deepEqual(normalCompiled, ['vis-0', 'vis-1', 'vis-2', 'vis-3', 'vis-4', 'vis-5']);
  assert.deepEqual(sceneCompiled, ['vis-0', 'vis-1', 'vis-2', 'vis-3', 'vis-4', 'vis-5']);
  assert.equal(currentRT, initialRT);

  // visibleOnly: false includes hiddenMesh
  const allBatch = fakePost.createCompileBatch({ visibleOnly: false });
  assert.equal(allBatch.objects.length, 7);
}

// 6. Static contract on src/main.js for incremental warmup, 'aboard' stage, and lifecycle hooks.
{
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(!main.includes('setTimeout(warmRealms, 0)'), 'synchronous setTimeout(warmRealms, 0) was removed');
  assert.ok(main.includes('startWarmup()'), 'finalizeStartup invokes incremental startWarmup()');
  assert.ok(main.includes("realmKey: 'aboard'"), 'warmup queue includes an aboard stage');
  assert.ok(main.includes("compiledRealms.add('aboard')"), 'aboard warmup stage records aboard in compiledRealms');
  assert.ok(main.includes('consumeSliceRan()'), 'loop() pauses autoQuality accumulation on warmup slices');
  assert.ok(main.includes('cancelWarmup()'), 'faulted and webglcontextlost cancel pending warmup');
}

console.log('warmup tests passed');
