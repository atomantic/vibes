// Pure-node unit tests for src/missions.js — the Operation Harmonic Dawn
// campaign: chapter definitions, contextual task notes, rank computation and
// the MissionManager evaluation engine. Runs on a real Codex, so the checks
// also exercise the campaign/codex contract end to end.
import assert from 'node:assert/strict';
import { Codex, MILESTONES } from '../src/codex.js';
import { CHAPTERS, FRONTIER_MILESTONES, getContextualNote, computeRank, MissionManager } from '../src/missions.js';
import { LANDMARKS } from '../src/landmarks.js';
import { LOCKERS, VAULTS } from '../src/gearSites.js';
import { mockLocalStorage } from './helpers.mjs';

// Run Codex against an in-memory storage shim — no real persistence, no
// Node-native localStorage warnings. Each block starts from a fresh shim.
let _shimData = mockLocalStorage();
function freshCodex() {
  _shimData = mockLocalStorage();
  return new Codex();
}

// --- chapter definitions -----------------------------------------------------
{
  assert.equal(CHAPTERS.length, 7, 'seven chapters');
  assert.deepEqual(CHAPTERS.map((c) => c.num), [1, 2, 3, 4, 5, 6, 7], 'chapters numbered in order');
  assert.equal(new Set(CHAPTERS.map((c) => c.id)).size, CHAPTERS.length, 'chapter ids unique');
  for (const ch of CHAPTERS) {
    assert.ok(ch.title && ch.subtitle && ch.hint, `${ch.id} has title/subtitle/hint`);
    assert.ok(ch.tasks.length >= 1, `${ch.id} has tasks`);
    for (const t of ch.tasks) {
      assert.equal(typeof t.check, 'function', `task ${t.id} has a check function`);
      assert.ok(t.guide?.where && Array.isArray(t.guide?.steps), `task ${t.id} has guide steps`);
    }
  }
  const taskIds = CHAPTERS.flatMap((c) => c.tasks.map((t) => t.id));
  assert.equal(new Set(taskIds).size, taskIds.length, 'task ids unique across chapters');
  assert.equal(taskIds.length, 18, '18 tasks total');
}

// --- contextual notes ---------------------------------------------------------
{
  assert.equal(getContextualNote('', {}), '', 'no key → no note');
  assert.equal(getContextualNote(null, {}), '');

  // Rover drive mode
  assert.match(getContextualNote('t_mining', { mode: 'drive' }), /CAMP 04/);
  assert.match(getContextualNote('t_well', { mode: 'drive' }), /CAMP 04/);
  assert.match(getContextualNote('t_crystals', { mode: 'drive' }), /Radar Pulse|ping/);
  assert.match(getContextualNote('t_liftoff', { mode: 'drive' }), /Ibis-7/);

  // Fly mode
  assert.match(getContextualNote('t_eva', { zone: 'outdoors' }), /Shearwater/);
  assert.match(getContextualNote('t_eva', { aboard: true, zone: 'bridge' }), /Deck 02/);
  assert.match(getContextualNote('t_eva', { mode: 'eva' }), /spacewalk/);
  assert.match(getContextualNote('t_liftoff', { mode: 'fly' }), /Space to lift off/);
  assert.match(getContextualNote('t_dock', { mode: 'fly', shuttleDocked: true }), /Press F/);
  assert.match(getContextualNote('t_gates', { mode: 'fly' }), /climb/);
  assert.match(getContextualNote('t_relay', { mode: 'fly' }), /climb/);
  assert.match(getContextualNote('t_dock', { mode: 'fly' }), /docking corridor/);

  // Aboard the Shearwater — interior tasks point back to Serath
  assert.match(getContextualNote('t_mining', { aboard: true, zone: 'bridge' }), /Shearwater/);
  assert.match(getContextualNote('t_assay', { aboard: true, zone: 'engineering' }), /Deck 02/);
  assert.match(getContextualNote('t_finale', { aboard: true, zone: 'hydroponics' }), /Deck 02/);
  assert.equal(getContextualNote('t_assay', { aboard: true, zone: 'bridge' }), '', 'docked bridge with t_assay — no note');

  // Not aboard — interior tasks point at the Shearwater, outpost tasks at the airlock
  assert.match(getContextualNote('t_assay', { zone: 'outdoors' }), /Shearwater/);
  assert.match(getContextualNote('t_finale', { zone: 'bay' }), /Shearwater/);
  assert.match(getContextualNote('t_mining', { zone: 'bay' }), /Airlock/);
  assert.match(getContextualNote('t_liftoff', { zone: 'cabin' }), /cockpit/);
  assert.match(getContextualNote('t_liftoff', { zone: 'cockpit' }), /pilot seat/);

  // Unknown task → no note
  assert.equal(getContextualNote('t_nope', { zone: 'bay' }), '');
}

// --- rank computation ----------------------------------------------------------
{
  assert.deepEqual(computeRank({ score: 9, maxScore: 10 }, true), { title: 'GRAND HARMONIC ARCHIVIST', tier: 'S' });
  assert.deepEqual(computeRank({ score: 7, maxScore: 10 }, true), { title: 'CHIEF XENOGEOLOGIST', tier: 'A' });
  assert.deepEqual(computeRank({ score: 1, maxScore: 10 }, true), { title: 'ORBITAL EXPEDITION LEAD', tier: 'A' });
  assert.deepEqual(computeRank({ score: 6, maxScore: 10 }, false), { title: 'SENIOR FIELD SURVEYOR', tier: 'B' });
  assert.deepEqual(computeRank({ score: 3, maxScore: 10 }, false), { title: 'FRONTIER SCOUT', tier: 'C' });
  assert.deepEqual(computeRank({ score: 1, maxScore: 10 }, false), { title: 'NEW ARRIVAL', tier: 'D' });
  assert.deepEqual(computeRank({ score: 1, maxScore: 0 }, false), { title: 'NEW ARRIVAL', tier: 'D' }, 'zero maxScore → no divide-by-zero');
}

// --- MissionManager over a real Codex ------------------------------------------
function completeChapterOne(c) {
  c.unlockMilestone('drone');
  c.markFlag('podHoloCycled');
  c.visitZone('outdoors');
}
function completeChapterTwo(c) {
  c.unlockMilestone('mining');
  c.scanCrystal(100, 0);
  c.scanCrystal(101, 1);
  c.scanCrystal(102, 2);
  c.recordOrbGoal();
  c.unlockMilestone('well');
}
function completeChapterThree(c) {
  c.unlockMilestone('liftoff');
  c.passGate(0);
  c.passGate(1);
  c.passGate(2);
  c.unlockMilestone('relay');
  c.unlockMilestone('dock');
}
function completeChapterFour(c) {
  c.unlockMilestone('assay');
  c.unlockLog('cabin1');
  c.unlockLog('cabin2');
  c.unlockMilestone('overdrive');
  for (let i = 1; i <= 5; i++) c.calibrateHullNode(`node-${i}`, `Hull Node ${i}`, 5);
}
function completeChapterFive(c) {
  c.markFlag('synthCalibrated');
}
function completeChapterSix(c) {
  for (const k of ['ridge', 'spire', 'cavity', 'lens', 'windwatch']) c.unlockMilestone(k);
}

{
  const c = freshCodex();
  const m = new MissionManager(c);
  const state0 = m.evaluate();
  assert.equal(state0.completedCount, 0, 'nothing complete at start');
  assert.equal(state0.active.id, 'ch1', 'first chapter is active');
  assert.equal(state0.finaleReady, false, 'finale not ready at start');
  assert.equal(state0.allDone, false);
  assert.equal(state0.chapters.length, 7);

  // checkProgress fires no chapters yet — the manager bootstrapped off empty state.
  let chapterFires = 0;
  let finaleFires = 0;
  m.onChapterComplete = () => chapterFires++;
  m.onFinaleReady = () => finaleFires++;
  m.checkProgress();
  assert.equal(chapterFires, 0, 'no chapter fires on first check');

  completeChapterOne(c);
  const ch1 = m.checkProgress();
  assert.equal(chapterFires, 1, 'chapter 1 completion fires once');
  assert.equal(ch1.chapters.find((ch) => ch.id === 'ch1').done, true);
  m.checkProgress();
  assert.equal(chapterFires, 1, 'chapter 1 does not fire twice');

  completeChapterTwo(c);
  m.checkProgress();
  assert.equal(chapterFires, 2, 'chapter 2 completion fires');

  completeChapterThree(c);
  m.checkProgress();
  assert.equal(chapterFires, 3, 'chapter 3 completion fires');

  completeChapterFour(c);
  m.checkProgress();
  assert.equal(chapterFires, 4, 'chapter 4 completion fires');

  completeChapterFive(c);
  const before = m.checkProgress();
  assert.equal(chapterFires, 5, 'chapter 5 completion fires');
  assert.equal(before.finaleReady, false, 'finale not ready until the field survey is logged');
  assert.equal(finaleFires, 0, 'finale not ready yet');

  completeChapterSix(c);
  const beforeFinale = m.checkProgress();
  assert.equal(chapterFires, 6, 'chapter 6 completion fires');
  assert.equal(beforeFinale.finaleReady, true, 'finale ready after chapters 1-6');
  assert.equal(finaleFires, 1, 'finale ready fires once');

  // Re-checking does not re-notify.
  m.checkProgress();
  m.checkProgress();
  assert.equal(chapterFires, 6);
  assert.equal(finaleFires, 1);

  // reset() re-arms the notifications for a fresh expedition: completed chapters
  // fire once more, and finale-ready is notified again while the finale is unfinished.
  const firesBefore = chapterFires;
  const finaleBefore = finaleFires;
  m.reset();
  m.checkProgress();
  assert.equal(chapterFires, firesBefore + 6, 'reset re-arms chapter notifications');
  assert.equal(finaleFires, finaleBefore + 1, 'finale-ready notification re-arms after reset');

  // Firing the finale completes chapter 7 and disables finaleReady.
  const firesBeforeFinale = chapterFires;
  c.markFlag('finaleCompleted');
  const after = m.checkProgress();
  assert.equal(after.finaleReady, false, 'finaleReady inverts once the finale is done');
  assert.equal(after.allDone, true, 'all chapters done');
  assert.equal(chapterFires, firesBeforeFinale + 1, 'chapter 7 completion fires once');
}

// --- chapter progress reporting ----------------------------------------------
{
  const c = freshCodex();
  const m = new MissionManager(c);
  const ch1Tasks = m.evaluate().chapters.find((ch) => ch.id === 'ch1').tasks;
  assert.deepEqual(ch1Tasks.map((t) => t.done), [false, false, false], 'chapter 1 tasks start open');
  c.unlockMilestone('drone');
  const state = m.evaluate();
  const tDrone = state.chapters.find((ch) => ch.id === 'ch1').tasks.find((t) => t.id === 't_drone');
  assert.equal(tDrone.done, true, 'drone task completes via milestone');

  completeChapterOne(c);
  const ch2Tasks = m.evaluate().chapters.find((ch) => ch.id === 'ch2').tasks;
  const tCrystals = ch2Tasks.find((t) => t.id === 't_crystals');
  assert.equal(tCrystals.progress, '0/3', 'crystal progress reports 0/3');
  c.scanCrystal(100, 0);
  c.scanCrystal(101, 1);
  assert.equal(m.evaluate().chapters.find((ch) => ch.id === 'ch2').tasks.find((t) => t.id === 't_crystals').progress, '2/3');

  // Chapter 4's hull-sensor task reports its count through progress.
  completeChapterTwo(c);
  completeChapterThree(c);
  c.calibrateHullNode('node-1', 'Hull Node 1', 5);
  const tHull = m.evaluate().chapters.find((ch) => ch.id === 'ch4').tasks.find((t) => t.id === 't_eva');
  assert.equal(tHull.progress, '1/5');
}

// A suit check can be a non-combat activity or a Warden fight. Whichever
// comes first stays in the story, even when earned before the chapter.
for (const [milestone, label] of [['orb', /Grav-Orb/], ['circuit', /Circuit/], ['vaultbreaker', /Warden/]]) {
  const c = freshCodex();
  const m = new MissionManager(c);
  const check = (manager) => manager.evaluate().chapters[1].tasks.find((t) => t.id === 't_toy');
  c.unlockMilestone(milestone);
  assert.equal(check(m).done, false);
  assert.doesNotMatch(check(m).label, /Flight check/);
  completeChapterOne(c);
  assert.equal(check(m).done, true);
  assert.match(check(m).label, label);
  completeChapterTwo(c);
  c.unlockMilestone('vaultbreaker');
  c.flush();
  const loaded = new MissionManager(new Codex());
  assert.equal(loaded.evaluate().active.num, 3);
  assert.match(check(loaded).label, label);
}

{
  const c = freshCodex(), m = new MissionManager(c);
  const pins = () => m.evaluate().active.tasks.find((t) => t.id === 't_toy').guide.actions.filter((a) => a.pin);
  completeChapterOne(c);
  assert.deepEqual(pins().map((p) => p.pin), [`gear:${LOCKERS.find((l) => l.gear === 'blaster').id}`]);
  c.edit(() => c.gear.add('blaster'));
  assert.deepEqual(pins().map((p) => p.pin), ['gear:vault-road']);
  assert.ok(VAULTS.some((v) => `gear:${v.id}` === pins()[0].pin));
  assert.equal(pins().length, 1, 'refreshing does not mutate the chapter definition');
  c.unlockMilestone('vaultbreaker');
  assert.deepEqual(pins(), []);
}

// --- Frontier Survey chapter (chapter 6) ----------------------------------------
{
  const c = freshCodex();
  for (const complete of [completeChapterOne, completeChapterTwo, completeChapterThree, completeChapterFour, completeChapterFive]) complete(c);
  const m = new MissionManager(c);
  const ch6 = m.evaluate().chapters.find((ch) => ch.id === 'ch6');
  assert.ok(ch6, 'frontier survey chapter exists');
  assert.equal(ch6.num, 6, 'frontier survey is chapter 6');
  assert.equal(ch6.tasks.length, 1, 'one task');
  const t = ch6.tasks[0];
  assert.equal(t.id, 't_survey', 'survey task id');
  assert.ok(FRONTIER_MILESTONES.includes('hourglass'), 'hourglass is in the frontier pool');
  assert.ok(FRONTIER_MILESTONES.includes('sagetree'), 'sagetree is in the frontier pool');
  assert.ok(FRONTIER_MILESTONES.includes('glowcap'), 'glowcap is in the frontier pool');
  assert.ok(FRONTIER_MILESTONES.includes('roost'), 'roost is in the frontier pool');
  assert.ok(FRONTIER_MILESTONES.includes('compass'), 'compass is in the frontier pool');
  assert.ok(FRONTIER_MILESTONES.includes('orrery'), 'orrery is in the frontier pool');
  assert.ok(FRONTIER_MILESTONES.includes('lanternpost'), 'lanternpost is in the frontier pool');
  assert.ok(FRONTIER_MILESTONES.includes('chimetree'), 'chimetree is in the frontier pool');
  assert.equal(t.label, `Log 5 of the ${FRONTIER_MILESTONES.length} frontier landmarks`);
  assert.equal(FRONTIER_MILESTONES.length, 30, 'thirty frontier landmarks');
  assert.equal(new Set(FRONTIER_MILESTONES).size, FRONTIER_MILESTONES.length, 'frontier milestones are unique');
  for (const k of FRONTIER_MILESTONES) assert.ok(MILESTONES[k], `frontier milestone ${k} is defined in codex MILESTONES`);
  assert.equal(t.progress, '1/5', 'the Dry Well from chapter 2 already counts');
  const pins = () => m.evaluate().active.tasks[0].guide.actions.filter((a) => a.pin).map((a) => a.pin);
  assert.equal(pins().length, 3);
  assert.ok(pins().every((p) => LANDMARKS.some((l) => p === `lm:${l.key}` && !c.milestones.has(l.milestone))));

  for (const k of ['ridge', 'spire']) c.unlockMilestone(k);
  const mid = m.evaluate().chapters.find((ch) => ch.id === 'ch6');
  assert.ok(!pins().includes('lm:beacon') && !pins().includes('lm:spire'), 'Help pins rotate as the survey advances');
  assert.equal(mid.tasks[0].progress, '3/5');
  assert.equal(mid.done, false, 'not done at 3 landmarks');

  c.unlockMilestone('lens');
  c.unlockMilestone('windwatch');
  const full = m.evaluate().chapters.find((ch) => ch.id === 'ch6');
  assert.equal(full.tasks[0].progress, '5/5');
  assert.equal(full.done, true, 'five landmark logs complete the chapter');
}

// The Orrery can be the fifth landmark while the story is still in chapter 3.
{
  const c = freshCodex();
  completeChapterOne(c);
  completeChapterTwo(c);
  for (const key of ['ridge', 'spire', 'cavity']) c.unlockMilestone(key);
  const announcements = [];
  const m = new MissionManager(c, {
    onChapterComplete: (ch) => announcements.push(ch.num),
    onFinaleReady: () => announcements.push('finale'),
  });
  c.onChange = () => m.checkProgress();
  c.unlockMilestone('orrery');
  completeChapterFour(c);
  completeChapterFive(c);

  const early = m.evaluate();
  assert.equal(c.milestones.has('orrery'), true, 'the Orrery still records in the Codex');
  assert.equal(early.active.num, 3);
  assert.equal(early.completedCount, 2);
  assert.deepEqual(early.chapters.map((ch) => ch.locked), [false, false, false, true, true, true, true]);
  assert.ok(early.chapters.slice(3).every((ch) => !ch.done && ch.tasks.every((t) => !t.done && t.progress === null)));
  assert.equal(early.finaleReady, false);
  assert.deepEqual(announcements, [], 'no out-of-order chapter or finale notices');

  c.flush();
  const reloaded = new MissionManager(new Codex()).evaluate();
  assert.equal(reloaded.completedCount, 2, 'saved discoveries still obey chapter order');
  assert.equal(reloaded.chapters[5].locked, true);

  completeChapterThree(c);
  const ready = m.checkProgress();
  assert.equal(ready.chapters[5].tasks[0].progress, '5/5', 'early landmark logs count once the survey unlocks');
  assert.equal(ready.active.num, 7);
  assert.equal(ready.finaleReady, true);
  assert.deepEqual(announcements, [3, 4, 5, 6, 'finale'], 'newly eligible chapters complete once in order');
}

// --- syncFromCodex: another tab's progress arrives via Codex.reload ---------
{
  const c = freshCodex();
  let chapterFires = 0;
  let finaleFires = 0;
  const m = new MissionManager(c, { onChapterComplete: () => chapterFires++, onFinaleReady: () => finaleFires++ });
  c.onReload = () => m.syncFromCodex();
  c.onChange = () => m.checkProgress(); // as main.js refreshProgress does

  // Another tab completed chapters 1-6 and stored them; this tab reloads.
  const other = new Codex();
  for (const fn of [completeChapterOne, completeChapterTwo, completeChapterThree, completeChapterFour, completeChapterFive, completeChapterSix]) fn(other);
  other.flush();
  c.reload();
  assert.equal(m.evaluate().chapters.filter((ch) => ch.done).length, 6, 'reloaded codex carries six chapters');
  assert.equal(chapterFires, 0, 'chapters completed in another tab do not toast here');
  assert.equal(finaleFires, 0, 'finale-ready from another tab does not toast here');
  m.checkProgress();
  assert.equal(chapterFires, 0, 'a later check stays silent too');

  // The other tab erased the expedition; this tab reloads to empty and a
  // chapter completed again here is announced again.
  _shimData.clear();
  c.reload();
  assert.equal(m.evaluate().chapters.filter((ch) => ch.done).length, 0, 'erased expedition reloads empty');
  completeChapterOne(c);
  m.checkProgress();
  assert.equal(chapterFires, 1, 'chapter 1 re-completed after an erase is announced');
}

console.log('missions OK');
