// Frame-budgeted incremental shader warmup queue.
// Runs at most one bounded step per animation/idle slice so background shader
// compilation never freezes the title screen or active gameplay.

// Move stages matching priorityRealm to the front while preserving relative
// order of all other stages (such as prepended background horizon stages).
// Returns true when at least one stage matches priorityRealm, false otherwise.
export function prioritizeWarmupStages(stages, priorityRealm) {
  if (!priorityRealm) return false;
  if (!stages.some((stage) => stage?.realmKey === priorityRealm)) return false;
  stages.sort((a, b) => Number(b?.realmKey === priorityRealm) - Number(a?.realmKey === priorityRealm));
  return true;
}

export function createWarmupQueue({
  stages = [],
  shouldContinue = () => true,
  shouldDefer = () => false,
  compiledRealms = null,
  budgetMs = 8,
  maxObjects = 256,
  idleTimeoutMs = 32,
  onError = null,
  onDone = null,
  onCancel = null,
  raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null,
  cancelRaf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null,
  ric = typeof requestIdleCallback === 'function' ? requestIdleCallback : null,
  cancelRic = typeof cancelIdleCallback === 'function' ? cancelIdleCallback : null,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  now = () => performance.now(),
} = {}) {
  let index = 0;
  let active = false;
  let done = false;
  let cancelled = false;
  let slices = 0;
  let sliceRan = false;
  let generation = 0;
  let rafHandle = 0;
  let idleHandle = 0;
  let timerHandle = 0;

  function clearHandles() {
    if (rafHandle) {
      cancelRaf?.(rafHandle);
      rafHandle = 0;
    }
    if (idleHandle) {
      cancelRic?.(idleHandle);
      idleHandle = 0;
    }
    if (timerHandle) {
      clearTimer(timerHandle);
      timerHandle = 0;
    }
  }

  function cancel() {
    generation++;
    clearHandles();
    active = false;
    cancelled = true;
    onCancel?.();
  }

  function advanceSkippable() {
    while (index < stages.length) {
      const stage = stages[index];
      if (stage?.realmKey && compiledRealms?.has(stage.realmKey)) {
        index++;
        continue;
      }
      break;
    }
  }

  function hasStageFor(realmKey) {
    if (!realmKey || compiledRealms?.has(realmKey)) return false;
    for (let i = index; i < stages.length; i++) {
      if (stages[i]?.realmKey === realmKey) return true;
    }
    return false;
  }

  function scheduleNext() {
    if (!active || done || cancelled) return;
    if (!shouldContinue()) {
      cancel();
      return;
    }
    const gen = generation;
    const runIdle = () => {
      if (gen !== generation || !active || cancelled) return;
      if (ric) {
        idleHandle = ric((deadline) => {
          idleHandle = 0;
          if (gen !== generation || !active || cancelled) return;
          const remaining = typeof deadline?.timeRemaining === 'function' ? deadline.timeRemaining() : budgetMs;
          const effectiveBudget = deadline?.didTimeout
            ? budgetMs
            : Math.min(budgetMs, Math.max(1, remaining - 1));
          executeSlice(effectiveBudget);
        }, { timeout: idleTimeoutMs });
      } else {
        timerHandle = setTimer(() => {
          timerHandle = 0;
          if (gen !== generation || !active || cancelled) return;
          executeSlice(budgetMs);
        }, 0);
      }
    };

    if (raf) {
      rafHandle = raf(() => {
        rafHandle = 0;
        if (gen !== generation || !active || cancelled) return;
        advanceSkippable();
        if (index >= stages.length) {
          active = false;
          done = true;
          onDone?.();
          return;
        }
        if (shouldDefer(stages[index])) {
          scheduleNext();
          return;
        }
        runIdle();
      });
    } else {
      runIdle();
    }
  }

  function executeSlice(sliceBudgetMs) {
    if (!active || done || cancelled) return false;
    if (!shouldContinue()) {
      cancel();
      return false;
    }
    advanceSkippable();
    if (index >= stages.length) {
      active = false;
      done = true;
      onDone?.();
      return false;
    }

    const stage = stages[index];
    if (shouldDefer(stage)) {
      scheduleNext();
      return false;
    }
    sliceRan = true;
    slices++;
    let stageDone;
    try {
      stageDone = stage.step({ budgetMs: sliceBudgetMs, maxObjects, now }) !== false;
    } catch (err) {
      cancel();
      onError?.(err);
      return false;
    }

    if (!active || cancelled || !shouldContinue()) {
      cancel();
      return false;
    }

    if (stageDone) {
      stage.onComplete?.();
      index++;
      advanceSkippable();
    }

    if (index >= stages.length) {
      active = false;
      done = true;
      onDone?.();
      return true;
    }

    scheduleNext();
    return true;
  }

  function start() {
    if (active || done) return;
    if (!shouldContinue()) {
      cancel();
      return;
    }
    cancelled = false;
    active = true;
    advanceSkippable();
    if (index >= stages.length) {
      active = false;
      done = true;
      onDone?.();
      return;
    }
    scheduleNext();
  }

  function stepSync() {
    if (!active || done || cancelled) return false;
    generation++;
    clearHandles();
    return executeSlice(budgetMs);
  }

  function consumeSliceRan() {
    const ran = sliceRan;
    sliceRan = false;
    return ran;
  }

  return {
    start,
    cancel,
    stepSync,
    hasStageFor,
    consumeSliceRan,
    get active() { return active; },
    get done() { return done; },
    get cancelled() { return cancelled; },
    get slices() { return slices; },
    get stageIndex() { return index; },
    get stageCount() { return stages.length; },
  };
}
