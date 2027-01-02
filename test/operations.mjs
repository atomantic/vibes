import assert from 'node:assert/strict';
import {
  OPERATIONS,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  DIFFICULTY_BY_ID,
  MEDAL_RANK,
  formatOperationTime,
  gradeOperation,
  readOperations,
  hasOperationProgress,
  operationXp,
  OperationRunner,
} from '../src/operations.js';
import { Codex } from '../src/codex.js';
import { computePilotProgress } from '../src/skills.js';
import { mockLocalStorage } from './helpers.mjs';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('defines 3 distinct replayable operations with 3 stages and safe anchors', () => {
  assert.equal(OPERATIONS.length, 3);
  const ids = new Set(OPERATIONS.map((o) => o.id));
  assert.deepEqual([...ids].sort(), ['dawnbreak', 'obsidian', 'solar']);
  for (const op of OPERATIONS) {
    assert.equal(op.stages.length, 3, `${op.id} has 3 stages`);
    assert.ok(Math.hypot(op.anchor.x, op.anchor.z) > 55, `${op.id} outside Kestrel safe zone`);
    assert.ok(op.parGoldSec > 0 && op.parSilverSec > op.parGoldSec, `${op.id} par times ordered`);
  }
});

test('difficulty tiers scale combat modifiers and rewards monotonically', () => {
  assert.deepEqual(DIFFICULTY_IDS, ['standard', 'veteran', 'apex']);
  const [std, vet, apx] = DIFFICULTIES;
  for (const key of ['fireRate', 'accuracy', 'damage', 'hp', 'rewardMul', 'xpMul']) {
    assert.ok(std[key] < vet[key] && vet[key] < apx[key], `${key} scales Standard < Veteran < Apex`);
  }
  assert.equal(DIFFICULTY_BY_ID.apex.rewardMul, 2.25);
});

test('Operation Dawnbreak runs all 3 stages (hold -> destroy -> boss) to completion', () => {
  const events = [];
  const runner = new OperationRunner({ onEvent: (ev, data) => events.push({ ev, data }) });
  runner.start('dawnbreak', 'standard');
  assert.equal(runner.state, 'active');
  assert.equal(runner.stageIndex, 0);
  assert.equal(events.at(-1).ev, 'stageStart');

  // Outside perimeter pauses uplink hold timer
  runner.tick(10, { playerPos: { x: 0, z: 0 }, hostilesRemaining: 3 });
  assert.equal(runner.holdSec, 0);
  assert.equal(runner.outOfPerimeter, true);

  // Inside perimeter advances hold timer and triggers reinforcement wave
  const anchor = runner.activeAnchor;
  runner.tick(20, { playerPos: anchor, hostilesRemaining: 3 });
  assert.equal(runner.outOfPerimeter, false);
  assert.equal(runner.holdSec, 20);
  assert.ok(events.some((e) => e.ev === 'spawnWave'));

  // Complete Stage 1 hold (45s total)
  runner.tick(25, { playerPos: anchor, hostilesRemaining: 1 });
  assert.equal(runner.state, 'stageClear');

  // Advance pause timer into Stage 2 (destroy 3 signal jammers)
  runner.tick(2.5, { playerPos: anchor, hostilesRemaining: 0 });
  assert.equal(runner.state, 'active');
  assert.equal(runner.stageIndex, 1);
  assert.equal(runner.targetsTotal, 3);
  runner.recordTargetDestroyed();
  runner.recordTargetDestroyed();
  runner.tick(5, { playerPos: anchor, hostilesRemaining: 2 });
  assert.equal(runner.stageIndex, 1);
  runner.recordTargetDestroyed();
  runner.tick(1, { playerPos: anchor, hostilesRemaining: 2 });
  assert.equal(runner.state, 'stageClear');

  // Advance into Stage 3 (Command Goliath + Escort)
  runner.tick(2.5, { playerPos: anchor, hostilesRemaining: 0 });
  assert.equal(runner.state, 'active');
  assert.equal(runner.stageIndex, 2);
  runner.recordCrit();
  runner.recordReaction();
  runner.tick(15, { playerPos: anchor, hostilesRemaining: 1 });
  assert.equal(runner.state, 'active');

  // Clear all hostiles -> completed with Gold medal
  runner.tick(5, { playerPos: anchor, hostilesRemaining: 0 });
  assert.equal(runner.state, 'completed');
  assert.equal(runner.result.medal, 'gold');
  assert.equal(runner.result.noDownBonus, true);
  assert.equal(events.at(-1).ev, 'completed');
});

test('Operation Obsidian Breach (breach -> survive 2 waves -> twin champions)', () => {
  const events = [];
  const runner = new OperationRunner({ onEvent: (ev, data) => events.push({ ev, data }) });
  runner.start('obsidian', 'veteran');
  const anchor = runner.activeAnchor;

  // Stage 1 requires BOTH 2 pylons destroyed AND hostiles cleared
  runner.recordTargetDestroyed();
  runner.recordTargetDestroyed();
  runner.tick(10, { playerPos: anchor, hostilesRemaining: 2 });
  assert.equal(runner.state, 'active');
  runner.tick(5, { playerPos: anchor, hostilesRemaining: 0 });
  assert.equal(runner.state, 'stageClear');

  // Stage 2: 2 Nightfall Stalker ambush waves
  runner.tick(2.5, { playerPos: anchor, hostilesRemaining: 0 });
  assert.equal(runner.stageIndex, 1);
  runner.tick(10, { playerPos: anchor, hostilesRemaining: 0 }); // clears wave 1 -> spawns wave 2
  assert.equal(runner.waveIndex, 1);
  assert.equal(runner.state, 'active');
  runner.tick(10, { playerPos: anchor, hostilesRemaining: 0 }); // clears wave 2 -> stageClear
  assert.equal(runner.state, 'stageClear');

  // Stage 3: Twin Champions
  runner.tick(2.5, { playerPos: anchor, hostilesRemaining: 0 });
  assert.equal(runner.stageIndex, 2);
  runner.tick(18, { playerPos: anchor, hostilesRemaining: 0 });
  assert.equal(runner.state, 'completed');
  assert.equal(runner.result.difficulty, 'veteran');
});

test('Operation Solar Anvil handles 2 relay hops, mortar battery, and overlord duel', () => {
  const events = [];
  const runner = new OperationRunner({ onEvent: (ev, data) => events.push({ ev, data }) });
  runner.start('solar', 'apex');
  const hop1 = runner.activeAnchor;
  runner.tick(20, { playerPos: hop1, hostilesRemaining: 2 });
  assert.equal(runner.hopIndex, 1);
  assert.ok(events.some((e) => e.ev === 'relayHop'));
  const hop2 = runner.activeAnchor;
  assert.notDeepEqual(hop2, hop1);

  runner.tick(20, { playerPos: hop2, hostilesRemaining: 1 });
  assert.equal(runner.state, 'stageClear');

  // Stage 2: 3 Mortar Batteries
  runner.tick(2.5, { playerPos: hop2, hostilesRemaining: 0 });
  assert.equal(runner.stageIndex, 1);
  runner.recordTargetDestroyed();
  runner.recordTargetDestroyed();
  runner.recordTargetDestroyed();
  runner.tick(1, { playerPos: hop2, hostilesRemaining: 2 });
  assert.equal(runner.state, 'stageClear');

  // Stage 3: Vanguard Overlord Duel
  runner.tick(2.5, { playerPos: hop2, hostilesRemaining: 0 });
  runner.tick(20, { playerPos: hop2, hostilesRemaining: 0 });
  assert.equal(runner.state, 'completed');
  assert.equal(runner.result.difficulty, 'apex');
});

test('soft stage checkpoint preserves stage index on collapse and supports retry or abort', () => {
  const runner = new OperationRunner();
  runner.start('dawnbreak', 'standard');
  const anchor = runner.activeAnchor;

  // Complete Stage 1
  runner.tick(45, { playerPos: anchor, hostilesRemaining: 0 });
  runner.tick(2.5, { playerPos: anchor, hostilesRemaining: 0 });
  assert.equal(runner.stageIndex, 1);
  runner.recordTargetDestroyed();
  runner.tick(12, { playerPos: anchor, hostilesRemaining: 3 });

  // Collapse during Stage 2
  assert.equal(runner.onPlayerDown(), true);
  assert.equal(runner.state, 'downed');
  assert.equal(runner.downs, 1);
  assert.equal(runner.stageIndex, 1);
  assert.ok(runner.getHudState().label.includes('CHECKPOINT'));

  // Retry Stage 2 restores stage progress without losing Stage 1 completion
  assert.equal(runner.retryCheckpoint(), true);
  assert.equal(runner.state, 'active');
  assert.equal(runner.stageIndex, 1);
  assert.equal(runner.targetsDestroyed, 0);
  assert.equal(runner.downs, 1);
  assert.equal(runner.elapsedSec, 45);

  // Abort cleanly resets to idle
  assert.equal(runner.abort(), true);
  assert.equal(runner.state, 'idle');
  assert.equal(runner.isRunning(), false);
  assert.equal(runner.getHudState(), null);
});

test('deterministic Bronze / Silver / Gold medal grading and rewards', () => {
  const gold = gradeOperation({ opId: 'dawnbreak', difficulty: 'apex', elapsedSec: 120, downs: 0, crits: 10, reactions: 3 });
  assert.equal(gold.medal, 'gold');
  assert.equal(gold.noDownBonus, true);

  const silver = gradeOperation({ opId: 'dawnbreak', difficulty: 'standard', elapsedSec: 210, downs: 1, crits: 0, reactions: 0 });
  assert.equal(silver.medal, 'silver');

  const bronze = gradeOperation({ opId: 'dawnbreak', difficulty: 'standard', elapsedSec: 340, downs: 2, crits: 0, reactions: 0 });
  assert.equal(bronze.medal, 'bronze');

  assert.ok(gold.rewards.sungold > silver.rewards.sungold);
  assert.ok(gold.rewards.xp > bronze.rewards.xp);
  assert.equal(formatOperationTime(125), '2:05');
});

test('Codex persists operation medals & times across reload and resets on New Expedition', () => {
  const prevStorage = globalThis.localStorage;
  mockLocalStorage();
  try {
    const c1 = new Codex({ persist: true, listen: false, flushDelayMs: 0 });
    const baseXp = computePilotProgress(c1).xp;
    assert.equal(hasOperationProgress(c1.operations), false);

    const r1 = c1.recordOperationClear('dawnbreak', 'standard', 'silver', 195.4);
    assert.equal(r1.firstClear, true);
    assert.equal(c1.milestones.has('frontierOps'), true);
    assert.equal(c1.milestones.has('apexOperator'), false);

    const r2 = c1.recordOperationClear('dawnbreak', 'apex', 'gold', 132.2);
    assert.equal(r2.improvedMedal, true);
    assert.equal(r2.improvedTime, true);
    assert.equal(c1.milestones.has('apexOperator'), true);
    assert.ok(computePilotProgress(c1).xp > baseXp);
    c1.flush();

    // Reload in a fresh Codex instance
    const c2 = new Codex({ persist: true, listen: false, flushDelayMs: 0 });
    assert.equal(c2.operations.dawnbreak.bestMedal, 'gold');
    assert.equal(c2.operations.dawnbreak.bestSec, 132.2);
    assert.equal(c2.operations.dawnbreak.tiers.standard.medal, 'silver');
    assert.equal(c2.operations.dawnbreak.tiers.apex.medal, 'gold');
    assert.ok(MEDAL_RANK[c2.operations.dawnbreak.bestMedal] === 3);
    assert.ok(operationXp(c2.operations) > 0);

    // New Expedition reset wipes operation records
    c2.reset();
    assert.equal(hasOperationProgress(c2.operations), false);
    assert.deepEqual(c2.operations, {});
    assert.deepEqual(readOperations(null), {});
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

let passed = 0;
for (const { name, fn } of tests) {
  await fn();
  passed += 1;
  console.log(`ok - ${name}`);
}
console.log(`\n${passed}/${tests.length} operation tests passed`);
