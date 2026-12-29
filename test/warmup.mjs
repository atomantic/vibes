// Node tests for incremental shader warmup scheduling (src/warmup.js),
// chunked ToonPost compilation (src/post.js), and main.js warmup wiring.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { createWarmupQueue, prioritizeWarmupStages } = await import('../src/warmup.js');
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
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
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

// 5b. visibleRoots + skip prunes hidden top-level realm groups and skip-listed sub-roots
// while still collecting hidden descendants inside visible roots.
{
  const scene = new THREE.Scene();
  const geom = new THREE.BoxGeometry(1, 1, 1);
  const mk = (name, visible = true) => {
    const m = new THREE.Mesh(geom, new THREE.MeshBasicMaterial());
    m.name = name;
    m.visible = visible;
    return m;
  };

  // Hidden off-realm top-level group (e.g. surface outside.group)
  const offRealmRoot = new THREE.Group();
  offRealmRoot.name = 'off-realm';
  offRealmRoot.visible = false;
  offRealmRoot.add(mk('surface-mesh', true), mk('surface-hidden', false));

  // Visible active top-level root with hidden descendants (e.g. spaceCombat raiders/bolts)
  const activeRoot = new THREE.Group();
  activeRoot.name = 'active-root';
  const hiddenSub = new THREE.Group();
  hiddenSub.visible = false;
  hiddenSub.add(mk('hidden-raider', true), mk('hidden-bolt', false));
  activeRoot.add(mk('active-visible', true), hiddenSub);

  // Visible top-level root containing a skip-listed sub-root (e.g. starship.group -> starship.interior)
  const starshipRoot = new THREE.Group();
  starshipRoot.name = 'starship-root';
  starshipRoot.add(mk('hull-exterior', true));
  const interiorSub = new THREE.Group();
  interiorSub.name = 'starship-interior';
  interiorSub.visible = false;
  interiorSub.add(mk('interior-deck', true), mk('interior-fx', false));
  starshipRoot.add(interiorSub);

  // Visible top-level root that is itself in skip
  const skippedTop = new THREE.Group();
  skippedTop.add(mk('skipped-top-mesh', true));

  scene.add(offRealmRoot, activeRoot, starshipRoot, skippedTop);

  const camera = new THREE.PerspectiveCamera();
  const normalRT = { name: 'normalRT' };
  const sceneRT = { name: 'sceneRT' };
  const normalMat = new THREE.MeshNormalMaterial();
  let currentRT = null;
  const compiledNormal = [];
  const compiledScene = [];

  const fakePost = Object.assign(Object.create(ToonPost.prototype), {
    scene,
    camera,
    normalRT,
    sceneRT,
    normalMat,
    renderer: {
      getRenderTarget: () => currentRT,
      setRenderTarget: (rt) => { currentRT = rt; },
      compile(target, _cam, targetScene) {
        assert.equal(targetScene, scene);
        const names = currentRT === normalRT ? compiledNormal : compiledScene;
        target.traverse((o) => {
          if (o.isMesh) names.push(o.name);
        });
      },
    },
  });

  const skip = new Set([interiorSub, skippedTop]);
  const batch = fakePost.createCompileBatch({ visibleRoots: true, skip });
  assert.deepEqual(
    batch.objects.map((o) => o.name),
    ['active-visible', 'hidden-raider', 'hidden-bolt', 'hull-exterior'],
    'visibleRoots + skip skips hidden top-level roots and skip-listed subtrees while keeping hidden descendants in active roots',
  );

  fakePost.compile({ visibleRoots: true, skip });
  assert.deepEqual(compiledNormal, ['active-visible', 'hidden-raider', 'hidden-bolt', 'hull-exterior']);
  assert.deepEqual(compiledScene, ['active-visible', 'hidden-raider', 'hidden-bolt', 'hull-exterior']);

  // Passing the scene root itself in skip prunes the entire scene even with visibleRoots: true
  const skipScene = new Set([scene]);
  const skippedSceneBatch = fakePost.createCompileBatch({ visibleRoots: true, skip: skipScene });
  assert.deepEqual(skippedSceneBatch.objects, [], 'skip containing scene prunes all objects in createCompileBatch');
  compiledNormal.length = 0;
  compiledScene.length = 0;
  fakePost.compile({ visibleRoots: true, skip: skipScene });
  assert.deepEqual(compiledNormal, [], 'skip containing scene prunes normal pass in compile');
  assert.deepEqual(compiledScene, [], 'skip containing scene prunes scene pass in compile');
}

// Normal/veil pass must leave all caller state intact, even when renderer.render
// fails and the background queue catches that failure instead of stopping play.
{
  for (const veiled of [false, true]) {
    for (const throwOn of [0, 1, ...(veiled ? [2] : [])]) {
      for (const initialAutoClear of [true, false]) {
        const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
        camera.layers.enable(1);
        const priorMask = camera.layers.mask;
        const priorOverride = new THREE.MeshBasicMaterial();
        scene.overrideMaterial = priorOverride;
        const priorRT = { name: 'callerRT' }, normalRT = { name: 'normalRT' };
        const priorClear = new THREE.Color(0x123456), clearNormal = new THREE.Color(0x8080ff);
        const clearColor = priorClear.clone();
        let rt = priorRT, face = 4, mip = 2, alpha = 0.35, renders = 0, clears = 0;
        const renderer = {
          autoClear: initialAutoClear,
          getRenderTarget: () => rt,
          getActiveCubeFace: () => face,
          getActiveMipmapLevel: () => mip,
          setRenderTarget(target, activeFace = 0, activeMip = 0) {
            rt = target; face = activeFace; mip = activeMip;
          },
          getClearColor(target) { return target.copy(clearColor); },
          getClearAlpha: () => alpha,
          setClearColor(color, value) { clearColor.copy(color); alpha = value; },
          clear() {
            clears++;
            assert.equal(rt, normalRT);
            assert.ok(clearColor.equals(clearNormal));
            assert.equal(alpha, 1);
          },
          render(renderScene, renderCamera) {
            assert.equal(renderScene, scene);
            assert.equal(renderCamera, camera);
            assert.equal(rt, normalRT);
            renders++;
            if (renders === 1) {
              assert.equal(camera.layers.mask, 1);
              assert.equal(scene.overrideMaterial, post.normalMat);
            } else {
              assert.equal(camera.layers.mask, 4);
              assert.equal(scene.overrideMaterial, null);
              assert.equal(renderer.autoClear, false);
            }
            if (renders === throwOn) throw new Error('synthetic render failure');
          },
        };
        const post = Object.assign(Object.create(ToonPost.prototype), {
          renderer, scene, camera, normalRT, veiled, clearNormal,
          normalMat: new THREE.MeshNormalMaterial(), _normalClearBefore: new THREE.Color(),
        });
        if (throwOn) assert.throws(() => post.drawNormals(), /synthetic render failure/);
        else post.drawNormals();
        assert.equal(renders, throwOn || (veiled ? 2 : 1));
        assert.equal(clears, 1);
        assert.equal(rt, priorRT);
        assert.equal(face, 4);
        assert.equal(mip, 2);
        assert.equal(camera.layers.mask, priorMask);
        assert.equal(scene.overrideMaterial, priorOverride);
        assert.equal(renderer.autoClear, initialAutoClear);
        assert.ok(clearColor.equals(priorClear));
        assert.equal(alpha, 0.35);
      }
    }
  }
}

// A context loss cancels the old queue and discards realm completion records.
// Even an already-dispatched stale idle callback must not mark the fresh
// context compiled, and a previously finished queue does not suppress replay.
{
  const sched = createFakeScheduler({ withRic: true });
  const compiledRealms = new Set();
  const runs = [];
  const makeQueue = () => createWarmupQueue({
    compiledRealms,
    raf: sched.raf,
    cancelRaf: sched.cancelRaf,
    ric: sched.ric,
    cancelRic: sched.cancelRic,
    stages: [{
      name: 'orbit', realmKey: 'orbit',
      step() { runs.push('orbit'); return true; },
      onComplete() { compiledRealms.add('orbit'); },
    }],
  });
  const old = makeQueue();
  old.start();
  for (const cb of sched.rafs.values()) cb();
  sched.rafs.clear();
  const stale = [...sched.rics.values()][0];
  old.cancel();
  compiledRealms.clear();
  const fresh = makeQueue();
  fresh.start();
  stale({ didTimeout: false, timeRemaining: () => 10 });
  assert.deepEqual(runs, []);
  assert.equal(compiledRealms.size, 0);
  sched.flushOneFrame();
  assert.equal(fresh.done, true);
  assert.deepEqual(runs, ['orbit']);
  // Restore again after completion: the old Set records are GPU-context-local.
  fresh.cancel();
  compiledRealms.clear();
  const replay = makeQueue();
  replay.start();
  sched.flushOneFrame();
  assert.equal(replay.done, true);
  assert.deepEqual(runs, ['orbit', 'orbit']);
}

// 5c. stepSync() advances one bounded warmup slice synchronously and invalidates pending async handles.
{
  const sched = createFakeScheduler({ withRic: true });
  const compiledRealms = new Set(['surface']);
  let ticks = 0;
  let doneCount = 0;
  const q = createWarmupQueue({
    compiledRealms,
    budgetMs: 8,
    raf: sched.raf,
    cancelRaf: sched.cancelRaf,
    ric: sched.ric,
    cancelRic: sched.cancelRic,
    onDone: () => { doneCount++; },
    stages: [{
      name: 'aboard-compile',
      realmKey: 'aboard',
      step() {
        ticks++;
        return ticks >= 2;
      },
      onComplete() {
        compiledRealms.add('aboard');
      },
    }],
  });
  q.start();
  assert.equal(sched.rafs.size, 1);
  const staleRaf = [...sched.rafs.values()][0];
  assert.equal(q.stepSync(), true, 'first stepSync runs first slice');
  assert.equal(ticks, 1);
  assert.equal(compiledRealms.has('aboard'), false);
  // Stale rAF from before stepSync must be ignored.
  staleRaf();
  assert.equal(sched.rics.size, 0, 'stale rAF callback was invalidated by stepSync');
  assert.equal(q.stepSync(), true, 'second stepSync finishes stage');
  assert.equal(ticks, 2);
  assert.equal(compiledRealms.has('aboard'), true);
  assert.equal(q.done, true);
  assert.equal(doneCount, 1);
  assert.equal(q.stepSync(), false, 'stepSync returns false once done');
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
  const lossHandler = main.slice(main.indexOf("canvas?.addEventListener('webglcontextlost'"), main.indexOf("canvas?.addEventListener('webglcontextrestored'"));
  const restoreHandler = main.slice(main.indexOf("canvas?.addEventListener('webglcontextrestored'"), main.indexOf('function handleStartupFault'));
  assert.ok(lossHandler.includes('compiledRealms.clear()'), 'loss invalidates compiled realm records');
  assert.ok(restoreHandler.includes('compiledRealms.clear()'), 'restore invalidates records possibly added during build');
  assert.ok(restoreHandler.includes('if (wasFinalized) startWarmup()'), 'restoration replays warmup even when old queue completed');

  const setRealmFn = main.slice(main.indexOf('function setRealm('), main.indexOf('function toggleOutsideView('));
  assert.ok(setRealmFn.includes('post.compile({ visibleRoots: true, skip })'), 'setRealm fallback compile scopes traversal to visible roots with skip');

  const warmupFn = main.slice(main.indexOf('function startWarmup()'), main.indexOf('function finalizeStartup()'));
  for (const token of [
    'roomGroup', 'hallGroup', 'propsGroup', 'trophies?.group', 'crew?.group', 'pod?.holo',
    'roverParts.dustMesh', 'biomes?.group', 'fauna?.group', 'wardens?.meshes', 'meadow?.group',
    'frontier?.group', 'weather?.group', 'worldEvents?.group', 'exoFx?.group', 'baseBuild?.group',
    'spaceCombat?.group', 'spaceMiner.boltMesh', 'spaceMiner?.beamGroup',
  ]) {
    assert.ok(warmupFn.includes(token), `startWarmup stages realm group ${token}`);
  }
  assert.ok(
    /name:\s*'orbit-all-compile'[^}]*visibleRoots:\s*true/.test(warmupFn),
    'orbit-all-compile uses visibleRoots: true',
  );
  assert.ok(
    /name:\s*'aboard-compile'[^}]*visibleRoots:\s*true/.test(warmupFn),
    'aboard-compile uses visibleRoots: true',
  );
  assert.ok(
    /const horizonStages = getHorizonStages\(\)\.filter\(\(stage\) => !stage\.done\);\s*const stages = \[\.\.\.horizonStages\];/.test(warmupFn),
    'startWarmup prepends unfinished horizon stages',
  );
  assert.ok(
    main.includes('flushHorizonStages();'),
    'src/main.js preserves horizon stage flushes',
  );
  assert.ok(
    /const priorityRealm = warmupPriorityRealm \|\| \(fade && !fade\.ready && !fade\.failed \? fade\.warmRealm : null\);/.test(warmupFn),
    'startWarmup prioritizes pending fade target realm as fallback',
  );
  assert.ok(
    /if \(priorityRealm && !prioritizeWarmupStages\(stages, priorityRealm\)\) \{[\s\S]*?if \(warmupPriorityRealm === priorityRealm\) warmupPriorityRealm = null;[\s\S]*?resolveWarmWaiters\(priorityRealm\);[\s\S]*?\}/.test(warmupFn),
    'startWarmup clears priority and resolves waiters when no stage exists for priorityRealm',
  );
  assert.ok(
    /const isFadeTargetStage = \(stage\) => Boolean\([\s\S]*?fade\.warmRealm && stage\?\.realmKey === fade\.warmRealm/.test(warmupFn),
    'startWarmup exempts active fade-bound target realm from fade deferral',
  );
  assert.ok(
    /shouldDefer:\s*\(stage\)\s*=>\s*Boolean\(menu\?\.pauseOpen\s*\|\|\s*\(fade\s*&&\s*!isFadeTargetStage\(stage\)\)\)/.test(warmupFn),
    'startWarmup defers background shader compilation while pause menu or non-target fade transition is active',
  );
  const tickWorldFn = main.slice(main.indexOf('tickWorld: (dt) => {'), main.indexOf('isFading: () => Boolean(fade)'));
  assert.ok(
    tickWorldFn.includes('warmupQueue.hasStageFor?.(fade.warmRealm)') && tickWorldFn.includes('warmupQueue.stepSync()'),
    'tickWorld guards stepSync with hasStageFor(fade.warmRealm)',
  );
}

// 7. shouldDefer pauses background slices without cancelling and resumes when cleared.
{
  const sched = createFakeScheduler({ withRic: true });
  let deferred = true;
  const ran = [];
  const q = createWarmupQueue({
    shouldDefer: () => deferred,
    raf: sched.raf,
    cancelRaf: sched.cancelRaf,
    ric: sched.ric,
    cancelRic: sched.cancelRic,
    setTimer: sched.setTimer,
    clearTimer: sched.clearTimer,
    stages: [
      {
        name: 'deferred-stage',
        step() {
          ran.push('deferred-stage');
          return true;
        },
      },
    ],
  });
  q.start();
  sched.flushOneFrame();
  sched.flushOneFrame();
  assert.deepEqual(ran, [], 'deferred warmup does not run stage slices while paused/fading');
  assert.equal(q.active, true, 'deferred warmup stays active');
  assert.equal(q.cancelled, false, 'deferred warmup is not cancelled');
  assert.equal(q.slices, 0, 'deferred warmup does not increment slice count');
  assert.equal(q.stepSync(), false, 'stepSync respects shouldDefer and runs no slice while deferred');
  assert.equal(q.slices, 0, 'deferred stepSync does not increment slice count');
  deferred = false;
  sched.flushOneFrame();
  assert.deepEqual(ran, ['deferred-stage'], 'warmup resumes once shouldDefer clears');
  assert.equal(q.done, true);
  assert.equal(q.slices, 1);
}

// 8. Combined fade-bound target warmup exemption + ordinary background deferral + stepSync semantics.
{
  const runScenario = (mode) => {
    const sched = createFakeScheduler({ withRic: true });
    const compiledRealms = new Set(['surface']);
    let pauseOpen = false;
    let fade = { ready: false, failed: false, warmRealm: 'aboard' };
    let aboardSlices = 0;
    const events = [];
    const budgets = [];

    const isFadeTargetStage = (stage) => Boolean(
      fade && !fade.ready && !fade.failed && fade.warmRealm && stage?.realmKey === fade.warmRealm,
    );
    const q = createWarmupQueue({
      compiledRealms,
      budgetMs: 8,
      maxObjects: 64,
      shouldDefer: (stage) => Boolean(pauseOpen || (fade && !isFadeTargetStage(stage))),
      raf: sched.raf,
      cancelRaf: sched.cancelRaf,
      ric: sched.ric,
      cancelRic: sched.cancelRic,
      setTimer: sched.setTimer,
      clearTimer: sched.clearTimer,
      stages: [
        {
          name: 'aboard-compile',
          realmKey: 'aboard',
          step({ budgetMs, maxObjects }) {
            aboardSlices++;
            budgets.push({ budgetMs, maxObjects });
            events.push(`aboard:${aboardSlices}`);
            return aboardSlices >= 2;
          },
          onComplete() {
            compiledRealms.add('aboard');
            fade.ready = true;
          },
        },
        {
          name: 'orbit-all-compile',
          realmKey: 'orbit',
          step({ budgetMs, maxObjects }) {
            budgets.push({ budgetMs, maxObjects });
            events.push('orbit:1');
            return true;
          },
          onComplete() {
            compiledRealms.add('orbit');
          },
        },
      ],
    });

    q.start();
    assert.equal(q.hasStageFor('aboard'), true, `${mode}: queue reports pending target stage`);
    assert.equal(q.hasStageFor('orbit'), true, `${mode}: queue reports pending background stage`);
    assert.equal(q.hasStageFor('surface'), false, `${mode}: queue reports false for absent/compiled realm`);

    // Pause menu still defers even fade-bound target warmup.
    pauseOpen = true;
    if (mode === 'sync') assert.equal(q.stepSync(), false, 'sync: pauseOpen defers target warmup');
    else sched.flushOneFrame({ timeRemaining: 20 });
    assert.deepEqual(events, [], `${mode}: pauseOpen defers all warmup slices`);
    pauseOpen = false;

    // Fade-bound target warmup executes bounded slices during active fade and lets fade complete.
    if (mode === 'sync') assert.equal(q.stepSync(), true, 'sync: first target slice executes during fade');
    else sched.flushOneFrame({ timeRemaining: 6 });
    assert.deepEqual(events, ['aboard:1'], `${mode}: first target slice runs during fade`);
    assert.equal(fade.ready, false, `${mode}: fade awaits remaining target slice`);
    assert.ok(budgets[0].budgetMs <= 8 && budgets[0].maxObjects === 64, `${mode}: slice stays bounded`);

    if (mode === 'sync') assert.equal(q.stepSync(), true, 'sync: second target slice finishes target realm');
    else sched.flushOneFrame({ timeRemaining: 20 });
    assert.deepEqual(events, ['aboard:1', 'aboard:2'], `${mode}: second target slice finishes target realm`);
    assert.equal(compiledRealms.has('aboard'), true, `${mode}: target realm marked compiled`);
    assert.equal(fade.ready, true, `${mode}: fade can complete once target warmup resolves`);
    assert.equal(q.hasStageFor('aboard'), false, `${mode}: compiled target stage no longer pending`);

    // While fade is still active (holding / fading in), ordinary background work defers.
    if (mode === 'sync') {
      assert.equal(q.stepSync(), false, 'sync: ordinary background stage defers while fade is active');
    } else {
      sched.flushOneFrame({ timeRemaining: 20 });
      sched.flushOneFrame({ timeRemaining: 20 });
    }
    assert.deepEqual(events, ['aboard:1', 'aboard:2'], `${mode}: ordinary background work stays deferred during fade`);
    assert.equal(compiledRealms.has('orbit'), false, `${mode}: background realm does not compile during fade`);
    assert.equal(q.active, true, `${mode}: queue remains active for background stage`);

    // Once fade finishes, ordinary background work resumes and completes.
    fade = null;
    if (mode === 'sync') assert.equal(q.stepSync(), true, 'sync: background stage resumes after fade clears');
    else sched.flushOneFrame({ timeRemaining: 20 });
    assert.deepEqual(events, ['aboard:1', 'aboard:2', 'orbit:1'], `${mode}: background stage runs after fade completes`);
    assert.equal(compiledRealms.has('orbit'), true);
    assert.equal(q.done, true);
    assert.equal(q.stepSync(), false, `${mode}: stepSync returns false once queue is done`);
  };

  runScenario('async');
  runScenario('sync');
}

// 9. Target present vs target absent priority resolution + background horizon deferral.
{
  const runHorizonFadeScenario = ({ mode, targetPresent }) => {
    const sched = createFakeScheduler({ withRic: true });
    const compiledRealms = new Set(['surface']);
    let pauseOpen = false;
    let warmupPriorityRealm = 'aboard';
    let fade = { ready: false, failed: false, warmRealm: 'aboard' };
    let waiterResolved = false;
    let aboardSlices = 0;
    const events = [];

    const stages = [
      {
        name: 'horizon-clouds',
        step() {
          events.push('horizon-clouds');
          return true;
        },
      },
      {
        name: 'horizon-varrel',
        step() {
          events.push('horizon-varrel');
          return true;
        },
      },
      {
        name: 'orbit-all-compile',
        realmKey: 'orbit',
        step() {
          events.push('orbit:1');
          return true;
        },
        onComplete() {
          compiledRealms.add('orbit');
        },
      },
    ];

    if (targetPresent) {
      stages.push({
        name: 'aboard-compile',
        realmKey: 'aboard',
        step() {
          aboardSlices++;
          events.push(`aboard:${aboardSlices}`);
          return aboardSlices >= 2;
        },
        onComplete() {
          compiledRealms.add('aboard');
          if (warmupPriorityRealm === 'aboard') warmupPriorityRealm = null;
          waiterResolved = true;
          fade.ready = true;
        },
      });
    }

    const priorityRealm = warmupPriorityRealm || (fade && !fade.ready && !fade.failed ? fade.warmRealm : null);
    const hasPriorityStage = prioritizeWarmupStages(stages, priorityRealm);
    if (priorityRealm && !hasPriorityStage) {
      if (warmupPriorityRealm === priorityRealm) warmupPriorityRealm = null;
      waiterResolved = true;
      fade.ready = true;
    }

    if (targetPresent) {
      assert.equal(hasPriorityStage, true, `${mode}/present: prioritizeWarmupStages finds target stage`);
      assert.deepEqual(
        stages.map((s) => s.name),
        ['aboard-compile', 'horizon-clouds', 'horizon-varrel', 'orbit-all-compile'],
        `${mode}/present: target realm sorts ahead of prepended horizon stages while preserving relative order`,
      );
      assert.equal(waiterResolved, false, `${mode}/present: waiter stays pending until target stage completes`);
      assert.equal(warmupPriorityRealm, 'aboard');
    } else {
      assert.equal(hasPriorityStage, false, `${mode}/absent: prioritizeWarmupStages reports missing target stage`);
      assert.deepEqual(
        stages.map((s) => s.name),
        ['horizon-clouds', 'horizon-varrel', 'orbit-all-compile'],
        `${mode}/absent: prepended horizon stages remain in order`,
      );
      assert.equal(warmupPriorityRealm, null, `${mode}/absent: missing target clears warmupPriorityRealm`);
      assert.equal(waiterResolved, true, `${mode}/absent: missing target resolves waiters immediately`);
    }

    const isFadeTargetStage = (stage) => Boolean(
      fade && !fade.ready && !fade.failed && fade.warmRealm && stage?.realmKey === fade.warmRealm,
    );
    const q = createWarmupQueue({
      stages,
      compiledRealms,
      budgetMs: 8,
      maxObjects: 64,
      shouldDefer: (stage) => Boolean(pauseOpen || (fade && !isFadeTargetStage(stage))),
      raf: sched.raf,
      cancelRaf: sched.cancelRaf,
      ric: sched.ric,
      cancelRic: sched.cancelRic,
      setTimer: sched.setTimer,
      clearTimer: sched.clearTimer,
    });
    q.start();

    assert.equal(q.hasStageFor('aboard'), targetPresent, `${mode}/${targetPresent ? 'present' : 'absent'}: hasStageFor matches stage availability`);

    const stepOnce = () => (mode === 'sync' ? q.stepSync() : (sched.flushOneFrame({ timeRemaining: 20 }), null));

    if (targetPresent) {
      pauseOpen = true;
      if (mode === 'sync') assert.equal(q.stepSync(), false, 'sync/present: pauseOpen defers target');
      else sched.flushOneFrame({ timeRemaining: 20 });
      assert.deepEqual(events, [], `${mode}/present: pauseOpen defers target stage`);
      pauseOpen = false;

      if (mode === 'sync') assert.equal(q.stepSync(), true, 'sync/present: first target slice runs');
      else sched.flushOneFrame({ timeRemaining: 20 });
      assert.deepEqual(events, ['aboard:1']);

      if (mode === 'sync') assert.equal(q.stepSync(), true, 'sync/present: second target slice finishes target');
      else sched.flushOneFrame({ timeRemaining: 20 });
      assert.deepEqual(events, ['aboard:1', 'aboard:2']);
      assert.equal(compiledRealms.has('aboard'), true);
      assert.equal(waiterResolved, true);
      assert.equal(warmupPriorityRealm, null);
      assert.equal(fade.ready, true);
    }

    // While fade is still active, prepended background horizon stages (no realmKey) must defer
    // in both async rAF/rIC and stepSync().
    const eventsBeforeDefer = [...events];
    if (mode === 'sync') {
      assert.equal(q.stepSync(), false, `sync/${targetPresent ? 'present' : 'absent'}: background horizon stage defers during fade`);
    } else {
      sched.flushOneFrame({ timeRemaining: 20 });
      sched.flushOneFrame({ timeRemaining: 20 });
    }
    assert.deepEqual(
      events,
      eventsBeforeDefer,
      `${mode}/${targetPresent ? 'present' : 'absent'}: background horizon stages stay deferred while fade is active`,
    );
    assert.equal(q.active, true);

    // Once fade clears, prepended background horizon stages resume in order before orbit.
    fade = null;
    stepOnce();
    stepOnce();
    stepOnce();
    assert.deepEqual(
      events,
      [...eventsBeforeDefer, 'horizon-clouds', 'horizon-varrel', 'orbit:1'],
      `${mode}/${targetPresent ? 'present' : 'absent'}: background horizon stages run in order after fade clears`,
    );
    assert.equal(q.done, true);
  };

  for (const mode of ['async', 'sync']) {
    runHorizonFadeScenario({ mode, targetPresent: true });
    runHorizonFadeScenario({ mode, targetPresent: false });
  }
}

console.log('warmup tests passed');
