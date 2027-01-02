// Unit tests for the unified active mission view model across HUD, Codex, and Help.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Codex, CREW_LOGS } from '../src/codex.js';
import { MissionManager } from '../src/missions.js';
import { STAR_SYSTEMS } from '../src/worldData.js';
import { mockLocalStorage, registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const { UI, resolveActiveMission, getTaskPinId } = await import('../src/ui.js');

function freshState() {
  mockLocalStorage();
  const codex = new Codex();
  const mgr = new MissionManager(codex);
  return { codex, mgr, state: mgr.evaluate() };
}

function fakeClassList() {
  const set = new Set();
  return {
    toggle(name, force) {
      if (force === undefined) {
        if (set.has(name)) { set.delete(name); return false; }
        set.add(name); return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return Boolean(force);
    },
    contains(name) { return set.has(name); },
  };
}

function fakeEl() {
  const listeners = new Map();
  let html = '';
  const el = {
    textContent: '',
    hidden: false,
    style: { width: '' },
    classList: fakeClassList(),
    get innerHTML() { return html; },
    set innerHTML(v) { html = String(v); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    querySelector() { return fakeEl(); },
    querySelectorAll() { return []; },
    contains() { return false; },
  };
  return el;
}

// 1. resolveActiveMission across campaign, Last Light, and First Choir modes
{
  const { state } = freshState();
  const camp = resolveActiveMission(state, null, null);
  assert.equal(camp.mode, 'campaign');
  assert.equal(camp.badge, 'CH 1/7');
  assert.equal(camp.kicker, 'CHAPTER 1 OF 7');
  assert.equal(camp.title, 'Wake Kestrel Outpost');
  assert.equal(camp.trackingSignal, false);
  assert.equal(camp.helpContext.mode, 'campaign');

  const finaleState = { ...state, finaleReady: true, allDone: false };
  const finale = resolveActiveMission(finaleState);
  assert.equal(finale.badge, '★ FINALE READY');
  assert.equal(finale.kicker, 'FINAL OBJECTIVE · BRIDGE');
  assert.equal(finale.finaleReady, true);

  const doneState = { ...state, finaleReady: false, allDone: true };
  const done = resolveActiveMission(doneState);
  assert.equal(done.badge, '★ COMPLETE');
  assert.equal(done.kicker, 'EXPEDITION COMPLETE');
  assert.equal(done.title, 'Serath Aurora Awake');
  assert.equal(done.progressPct, 100);

  const op = {
    tracking: true,
    received: [{ id: 'locker' }, { id: 'vault' }],
    next: { id: 'wreck', title: 'No runway', place: 'Serath · crash site', objective: 'Salvage the KSS Albatross cargo pod', hint: 'Look for a glowing cargo pod.' },
  };
  const ll = resolveActiveMission(state, op, null);
  assert.equal(ll.mode, 'lastLight');
  assert.equal(ll.badge, 'LAST LIGHT 2/5');
  assert.equal(ll.kicker, 'LAST LIGHT  /  2 OF 5');
  assert.equal(ll.title, 'No runway');
  assert.equal(ll.progressPct, 40);
  assert.equal(ll.trackingSignal, true);
  assert.equal(ll.helpContext.mode, 'lastLight');

  const survey = { name: 'Vespera Prime', count: 3, total: 7, objective: 'Break a crystal asteroid to take a sample' };
  const fc = resolveActiveMission(state, op, survey);
  assert.equal(fc.mode, 'survey', 'survey takes precedence over Last Light tracking');
  assert.equal(fc.badge, 'FIRST CHOIR 3/7');
  assert.equal(fc.kicker, 'FIRST CHOIR  /  3 OF 7');
  assert.equal(fc.title, 'Vespera Prime');
  assert.equal(fc.trackingSignal, false);
  assert.equal(fc.helpContext.mode, 'survey');
}

// 2. getTaskPinId extracts waypoint or pin action across chapters
{
  const { codex, mgr } = freshState();
  const ch1 = mgr.evaluate().chapters[0];
  assert.equal(getTaskPinId(ch1.tasks.find((t) => t.id === 't_drone')), null);
  assert.equal(getTaskPinId(ch1.tasks.find((t) => t.id === 't_holo')), null);
  assert.equal(getTaskPinId(ch1.tasks.find((t) => t.id === 't_out')), 'outpost');

  // Unlock through chapter 6 to check dynamic survey pins (t_survey has no guide.waypoint, only guide.actions[].pin)
  codex.unlockMilestone('drone');
  codex.markFlag('podHoloCycled');
  codex.visitZone('outdoors');
  codex.unlockMilestone('mining');
  codex.scanCrystal(1, 0); codex.scanCrystal(2, 1); codex.scanCrystal(3, 2);
  codex.recordOrbGoal();
  codex.unlockMilestone('well');
  codex.unlockMilestone('liftoff');
  codex.passGate(0); codex.passGate(1); codex.passGate(2);
  codex.unlockMilestone('relay');
  codex.unlockMilestone('dock');
  codex.unlockMilestone('assay');
  codex.unlockLog('cabin1'); codex.unlockLog('cabin2');
  codex.unlockMilestone('overdrive');
  for (let i = 1; i <= 5; i++) codex.calibrateHullNode(`n${i}`, `Node ${i}`, 5);
  codex.markFlag('synthCalibrated');

  const ch6 = mgr.evaluate().chapters[5];
  const surveyPin = getTaskPinId(ch6.tasks[0]);
  assert.match(String(surveyPin), /^lm:/, 't_survey resolves pin from guide.actions');
}

// 3. UI.renderMission keeps #missionBadge and #missionCard synchronized
{
  const { state } = freshState();
  const ui = Object.create(UI.prototype);
  ui.missionBadge = fakeEl();
  ui.missionBtn = fakeEl();
  ui.missionCard = fakeEl();
  ui.mcKicker = fakeEl();
  ui.mcTitle = fakeEl();
  ui.mcBarFill = fakeEl();
  ui.mcTasks = fakeEl();
  ui.words = (s) => s;

  ui.renderMission(state, null, null);
  assert.equal(ui.missionBadge.textContent, 'CH 1/7');
  assert.equal(ui.mcKicker.textContent, 'CHAPTER 1 OF 7');
  assert.equal(ui.mcTitle.textContent, 'Wake Kestrel Outpost');
  assert.equal(ui.trackingSignal, false);

  const op = {
    tracking: true,
    received: [{ id: 'locker' }],
    next: { id: 'vault', title: 'Eleven grams', place: 'Sungold vaults', objective: 'Clear the sentries at any Warden vault', hint: 'Hit the glowing eye.' },
  };
  ui.renderMission(state, op, null);
  assert.equal(ui.missionBadge.textContent, 'LAST LIGHT 1/5');
  assert.equal(ui.mcKicker.textContent, 'LAST LIGHT  /  1 OF 5');
  assert.equal(ui.mcTitle.textContent, 'Eleven grams');
  assert.equal(ui.trackingSignal, true);
  assert.equal(ui.missionCard.classList.contains('tracking-signal'), true);

  const survey = { name: 'Vespera Prime', count: 2, total: 7, objective: 'Approach relic within 85 m' };
  ui.renderMission(state, op, survey);
  assert.equal(ui.missionBadge.textContent, 'FIRST CHOIR 2/7');
  assert.equal(ui.mcKicker.textContent, 'FIRST CHOIR  /  2 OF 7');
  assert.equal(ui.mcTitle.textContent, 'Vespera Prime');
  assert.equal(ui.trackingSignal, false);
  assert.equal(ui.missionCard.classList.contains('tracking-signal'), false);
}

// 4. #mcHelp binding always opens Help (never silently redirects to openReceiver)
{
  const uiSrc = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  assert.match(uiSrc, /bindClick\('mcHelp',\s*\(\)\s*=>\s*this\.toggleHelp\(true\)\);/, '#mcHelp must always call toggleHelp(true)');
  assert.match(uiSrc, /bindClick\('mcReceiver',\s*\(\)\s*=>\s*this\.openReceiver\(\)\);/, '#mcReceiver stays dedicated to openReceiver()');
}

// 5. UI.renderHelp renders Last Light spotlight, Solis-IV (Serath), and Crew Logs & Field Archives
{
  const { codex, state } = freshState();
  const origDoc = globalThis.document;
  try {
    globalThis.document = { activeElement: null };
    const clickedCmds = [];
    const ui = Object.create(UI.prototype);
    ui.words = (s) => s;
    ui.handlers = {};
    ui.toggleHelp = (force) => clickedCmds.push(['toggleHelp', force]);
    ui.openReceiver = () => clickedCmds.push(['openReceiver']);

    let receiverClick = null;
    ui.helpBody = {
      innerHTML: '',
      querySelectorAll(sel) {
        if (sel === '[data-help-cmd]') {
          return [{
            getAttribute: () => 'receiver',
            addEventListener: (_ev, fn) => { receiverClick = fn; },
          }];
        }
        return [];
      },
    };

    // Last Light spotlight
    const op = {
      tracking: true,
      received: [{ id: 'locker' }],
      next: { id: 'vault', title: 'Eleven grams', place: 'Sungold vaults', objective: 'Clear the sentries at any Warden vault', hint: 'Hit the glowing eye.' },
    };
    ui.renderHelp(state, { codex, op, survey: null });
    assert.match(ui.helpBody.innerHTML, /LAST LIGHT · 1 OF 5 SIGNALS/);
    assert.match(ui.helpBody.innerHTML, /Eleven grams/);
    assert.match(ui.helpBody.innerHTML, /Clear the sentries at any Warden vault/);
    assert.match(ui.helpBody.innerHTML, /data-help-cmd="receiver"/);
    assert.equal(typeof receiverClick, 'function');
    receiverClick();
    assert.deepEqual(clickedCmds, [['toggleHelp', false], ['openReceiver']]);

    // Off-world survey names Solis-IV (Serath) from STAR_SYSTEMS
    const homeName = STAR_SYSTEMS.find((s) => s.id === 'solis-iv').name;
    assert.equal(homeName, 'Solis-IV (Serath)');
    ui.renderHelp(state, { codex, op: null, survey: { name: 'Vespera Prime', count: 1, total: 7, objective: 'Break a crystal asteroid' } });
    assert.match(ui.helpBody.innerHTML, /choose Solis-IV \(Serath\) and jump/);
    assert.doesNotMatch(ui.helpBody.innerHTML, /Serath System/);

    // Post-finale accurately labels all 19 Crew Logs & Field Archives
    const doneState = { ...state, allDone: true };
    ui.renderHelp(doneState, { codex, op: null, survey: null });
    const expectedLogs = Object.keys(CREW_LOGS).length;
    assert.equal(expectedLogs, 19);
    assert.match(ui.helpBody.innerHTML, new RegExp(`0/${expectedLogs} Crew Logs &amp; Field Archives`));
    assert.doesNotMatch(ui.helpBody.innerHTML, /Black-Box entries/);
  } finally {
    globalThis.document = origDoc;
  }
}

// 6. UI._renderCodex renders interactive .mc-task-btn and inline PIN controls on Missions tab
{
  const { codex, state } = freshState();
  const events = [];
  const taskBtns = [];
  const pinBtns = [];
  let trackerHelpBtn = null;

  const ui = Object.create(UI.prototype);
  ui.words = (s) => s;
  ui.codexTab = 'missions';
  ui.codexModal = { hidden: false };
  ui.codexBadge = fakeEl();
  ui.codexRankBadge = fakeEl();
  ui.codexStats = fakeEl();
  ui.handlers = {};
  ui.toggleCodex = (open) => events.push(['toggleCodex', open]);
  ui.toggleHelp = (open, taskId) => events.push(['toggleHelp', open, taskId]);

  ui.codexBody = {
    innerHTML: '',
    querySelector(sel) {
      if (sel === '[data-codex-help]') {
        return { addEventListener: (_ev, fn) => { trackerHelpBtn = fn; } };
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '.mc-task-btn[data-task-id]') {
        return ['t_drone', 't_holo', 't_out'].map((id) => ({
          getAttribute: () => id,
          addEventListener: (_ev, fn) => taskBtns.push({ id, click: fn }),
        }));
      }
      if (sel === '[data-codex-pin]') {
        return [{
          getAttribute: () => 'outpost',
          addEventListener: (_ev, fn) => pinBtns.push({ wpId: 'outpost', click: fn }),
        }];
      }
      return [];
    },
  };

  const pinned = [];
  ui._renderCodex(codex, [], (wpId) => pinned.push(wpId), state);

  assert.match(ui.codexBody.innerHTML, /ACTIVE TRACKER: CHAPTER 1 OF 7 · WAKE KESTREL OUTPOST/);
  assert.match(ui.codexBody.innerHTML, /class="mc-task-btn" data-task-id="t_drone"/);
  assert.match(ui.codexBody.innerHTML, /class="mc-task-btn" data-task-id="t_holo"/);
  assert.match(ui.codexBody.innerHTML, /class="mc-task-btn" data-task-id="t_out"/);
  assert.match(ui.codexBody.innerHTML, /data-pin-task="t_out" data-codex-pin="outpost" aria-pressed="false"[^>]*>★ PIN</);
  assert.doesNotMatch(ui.codexBody.innerHTML, /data-pin-task="t_drone"/, 't_drone has no waypoint pin');

  // Clicking a task row closes Codex and opens contextual Help for that exact task
  taskBtns.find((b) => b.id === 't_holo').click();
  assert.deepEqual(events, [['toggleCodex', false], ['toggleHelp', true, 't_holo']]);

  // Clicking inline PIN invokes onPin
  pinBtns[0].click();
  assert.deepEqual(pinned, ['outpost']);

  // Clicking active tracker strip help link closes Codex and opens Help
  events.length = 0;
  trackerHelpBtn();
  assert.deepEqual(events, [['toggleCodex', false], ['toggleHelp', true, undefined]]);

  // Re-rendering with pinnedWaypoint='outpost' marks PIN button active
  codex.pinnedWaypoint = 'outpost';
  ui._renderCodex(codex, [], (wpId) => pinned.push(wpId), state);
  assert.match(ui.codexBody.innerHTML, /class="codex-task-pin active" data-pin-task="t_out" data-codex-pin="outpost" aria-pressed="true"[^>]*>★ PINNED</);
}

console.log('activeMissionViewModel tests passed');
