// Pure-node unit tests for src/codex.js (the Field Survey Codex) and the
// src/circuitMedal.js thresholds it shares. These run without a browser —
// previously the codex logic was only reachable through the headless-Chrome
// playthrough.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Codex, CRYSTAL_TYPES, CRYSTAL_HZ, CREW_LOGS, MILESTONES, ZONE_TITLES } from '../src/codex.js';
import { Pack } from '../src/inventory.js';
import { CIRCUIT_MEDALS, circuitMedal } from '../src/circuitMedal.js';
import { mockLocalStorage } from './helpers.mjs';

// --- in-memory localStorage shim (restorable) ------------------------------
let _shimData = mockLocalStorage();
// The whole file runs against the shim — the native Node localStorage getter
// warns on every access, and the browser path is covered by the speedrun.
function useStorage() {
  _shimData = mockLocalStorage();
}
function clearStorage() {
  _shimData = mockLocalStorage();
}
process.on('exit', () => clearStorage());

// --- circuit medals (moved out of toys.js) ----------------------------------
{
  assert.equal(CIRCUIT_MEDALS.length, 3, 'three medal tiers');
  assert.deepEqual(
    CIRCUIT_MEDALS.map((m) => m.id),
    ['gold', 'silver', 'bronze'],
    'tiers are tightest-first, gold to bronze',
  );
  assert.equal(circuitMedal(13).id, 'gold', 'gold at the boundary');
  assert.equal(circuitMedal(12.99).id, 'gold');
  assert.equal(circuitMedal(13.01).id, 'silver');
  assert.equal(circuitMedal(19).id, 'silver', 'silver at the boundary');
  assert.equal(circuitMedal(20).id, 'bronze');
  assert.equal(circuitMedal(30).id, 'bronze', 'bronze at the boundary');
  assert.equal(circuitMedal(30.01), null, 'no medal past bronze');
  assert.equal(circuitMedal(NaN), null, 'non-numeric lap is no medal');
  assert.equal(circuitMedal(Infinity), null);
}

// --- data sanity -------------------------------------------------------------
{
  assert.equal(CRYSTAL_HZ.length, CRYSTAL_TYPES.length, 'one hum frequency per species');
  assert.equal(new Set(CRYSTAL_TYPES.map((t) => t.id)).size, CRYSTAL_TYPES.length, 'species ids unique');
  assert.equal(CRYSTAL_TYPES.length, 5, 'five crystal species');
  assert.ok(Object.keys(CREW_LOGS).length >= 4, 'crew logs present');
  assert.ok(Object.keys(MILESTONES).length > 10, 'milestones present');
  assert.ok(Object.keys(ZONE_TITLES).length > 10, 'zones present');
}

// --- codex behavior, persistence off -----------------------------------------
{
  clearStorage();
  const c = new Codex();
  assert.equal(c.summary().zones, 0);

  assert.equal(c.markFlag('podHoloCycled'), true, 'first markFlag returns true');
  assert.equal(c.markFlag('podHoloCycled'), false, 'a flag re-marks as already set');

  // recordOrbGoal: +1 per goal, +3 for golden, best/streak tracking, milestone
  const g1 = c.recordOrbGoal(1, false);
  assert.deepEqual(g1.score, 1);
  assert.equal(g1.isBest, true, 'first goal is the best');
  assert.ok(c.milestones.has('orb'), 'orb milestone logged');
  const g2 = c.recordOrbGoal(3, true);
  assert.deepEqual(g2.score, 4, 'golden goal adds three points');
  assert.equal(g2.golden, true);
  assert.equal(g2.bestStreak, 3, 'streak tracked');
  assert.equal(c.goldenGoals, 1);

  // recordRoverLap: one-time medals, best-sec tracking
  const lapGold = c.recordRoverLap(12.4);
  assert.deepEqual(lapGold.medal?.id, 'gold', 'sub-13s lap is gold');
  assert.equal(lapGold.isNewMedal, true, 'gold medal fires once');
  assert.equal(lapGold.best, 12.4);
  const lapSilver = c.recordRoverLap(17.5);
  assert.deepEqual(lapSilver.medal?.id, 'silver', 'a 17.5s lap is silver');
  assert.equal(lapSilver.isNewMedal, true, 'silver medal fires once');
  assert.equal(lapSilver.isBest, false, 'slower lap is not the best');
  const lapSilverAgain = c.recordRoverLap(16.1);
  assert.equal(lapSilverAgain.isNewMedal, false, 'silver medal does not re-fire');
  assert.equal(lapSilverAgain.isBest, false, '16.1s is slower than the 12.4s best');
  const lapBest = c.recordRoverLap(11.9);
  assert.equal(lapBest.isBest, true, 'a faster lap is the best');
  assert.equal(c.roverBestSec, 11.9, 'best lap is the minimum');
  assert.ok(c.milestones.has('circuit'), 'circuit milestone logged');

  // recordStarCatch: ids increment, 3rd catch lights Skywatcher
  assert.deepEqual(c.recordStarCatch().count, 1);
  assert.deepEqual(c.recordStarCatch().count, 2);
  const third = c.recordStarCatch();
  assert.deepEqual(third.count, 3);
  assert.ok(c.milestones.has('skywatch'), 'skywatch milestone at three catches');
  assert.ok(third.milestone, 'skywatch milestone reported');

  // recordEchoShard: unique, 5th shard lights Echo Hunter
  for (let i = 0; i < 4; i++) assert.deepEqual(c.recordEchoShard(`shard-${i}`).isNew, true);
  assert.deepEqual(c.recordEchoShard('shard-4').isNew, true);
  assert.ok(c.milestones.has('echo'), 'echo milestone at five shards');
  assert.deepEqual(c.recordEchoShard('shard-4').isNew, false, 're-recovering a shard is not new');
  assert.deepEqual(c.recordEchoShard('shard-4').count, 5);

  // recordBellRing: strikes count, 5 distinct species lights Carillon
  assert.equal(c.recordBellRing(0).isNew, true);
  assert.equal(c.recordBellRing(1).isNew, true);
  assert.equal(c.recordBellRing(2).isNew, true);
  assert.equal(c.recordBellRing(3).isNew, true);
  const fifth = c.recordBellRing(4);
  assert.equal(fifth.isNew, true);
  assert.ok(c.milestones.has('carillon'), 'carillon milestone at five species');
  assert.equal(c.bellStrikes, 5);
  assert.equal(c.recordBellRing(4).isNew, false, 're-ringing a species is not new');
  assert.equal(c.bellStrikes, 6, 'every strike counts');

  // visitZone: distinct zones only
  assert.equal(c.visitZone('bay'), true);
  assert.equal(c.visitZone('bay'), false);
  assert.equal(c.visitZone('outdoors'), true);
  assert.equal(c.visitZone(''), false, 'empty zone id ignored');
  assert.equal(c.zones.size, 2);

  // scanCrystal: new-type vs new-cluster semantics
  const sc = c.scanCrystal(100, 0);
  assert.equal(sc.isNewCluster, true);
  assert.equal(sc.isNewType, true);
  const scDup = c.scanCrystal(100, 1);
  assert.equal(scDup.isNewCluster, false, 'already-scanned cluster is not new');
  assert.equal(scDup.isNewType, true, 'a new species type is still new');

  // discoverSpecies: chorus discovery counts as a species discovery
  const d = c.discoverSpecies(4);
  assert.equal(d.isNewType, true);
  const dDup = c.discoverSpecies(4);
  assert.equal(dDup.isNewType, false);

  // unlockLog: unknown id is refused
  assert.equal(c.unlockLog('nope'), null);
  const log = c.unlockLog('cabin1');
  assert.equal(log.entry.id, 'cabin1');
  assert.equal(log.isNew, true);
  assert.equal(c.unlockLog('cabin1').isNew, false, 'log unlock is one-shot');

  // unlockMilestone: one-shot per key, unknown keys refused
  assert.equal(c.unlockMilestone('nope'), false);
  assert.equal(c.unlockMilestone('ridge'), true);
  assert.equal(c.unlockMilestone('ridge'), false);

  // calibrateHullNode: once per id, unlocks hullSurvey at the total
  assert.equal(c.calibrateHullNode('node-1', 'Hull Node 1', 2), true);
  assert.equal(c.calibrateHullNode('node-1', 'Hull Node 1', 2), false);
  assert.equal(c.calibrateHullNode('node-2', 'Hull Node 2', 2), true);
  assert.ok(c.milestones.has('hullSurvey'), 'hullSurvey milestone at the full set');

  // passGate: new-gate notification is one-shot
  assert.equal(c.passGate(0), true);
  assert.equal(c.passGate(0), false);
  assert.equal(c.gates.size, 1);

  // summary: counts and max score
  const s = c.summary();
  assert.equal(s.totalZones, Object.keys(ZONE_TITLES).length);
  assert.equal(s.totalCrystalTypes, CRYSTAL_TYPES.length);
  assert.equal(s.totalLogs, Object.keys(CREW_LOGS).length);
  assert.equal(s.totalMilestones, Object.keys(MILESTONES).length);
  assert.equal(s.totalGates, 6);
  assert.equal(s.maxScore, s.totalZones + s.totalCrystalTypes + s.totalLogs + s.totalMilestones + 6);
  assert.equal(s.zones, 2);
  assert.equal(s.gates, 1);
  assert.ok(s.score >= s.zones + s.milestones + s.gates, 'score at least the logged counts');
}

// --- persistence round-trip --------------------------------------------------
{
  useStorage();
  const c = new Codex();
  c.visitZone('bay');
  c.visitZone('pod');
  c.scanCrystal(100, 0);
  c.recordOrbGoal(2, true);
  c.recordRoverLap(12.4);
  c.recordStarCatch();
  c.recordBellRing(0);
  c.passGate(0);
  c.unlockMilestone('ridge');
  c.unlockLog('cabin1');
  c.calibrateHullNode('node-1', 'Hull Node 1', 5);
  c.discoverSpecies(2);
  c.markFlag('medScanned');
  // Populate the remaining persisted fields with non-default values so the
  // round-trip assertions below can actually fail if one is dropped.
  c.recordEchoShard('echo-0');
  c.markFlag('synthCalibrated');
  c.markFlag('finaleCompleted');
  c.markFlag('podHoloCycled');
  c.markFlag('hydroMisted');
  assert.equal(c.flush(), true, 'flush persists all queued passive progression mutations');
  const snap = {
    zones: [...c.zones],
    crystals: [...c.crystals],
    crystalTypes: [...c.crystalTypes],
    logs: [...c.logs],
    milestones: [...c.milestones],
    gates: [...c.gates],
    hullNodes: [...c.hullNodes],
    orbBest: c.orbBest,
    orbBestStreak: c.orbBestStreak,
    goldenGoals: c.goldenGoals,
    roverBestSec: c.roverBestSec,
    circuitMedals: [...c.circuitMedals],
    echoShards: [...c.echoShards],
    starCatches: [...c.starCatches],
    resonance: [...c.resonance],
    bellStrikes: c.bellStrikes,
    synthCalibrated: c.synthCalibrated,
    finaleCompleted: c.finaleCompleted,
    podHoloCycled: c.podHoloCycled,
    medScanned: c.medScanned,
    hydroMisted: c.hydroMisted,
    lastCrystal: c.lastCrystal,
  };
  assert.ok(_shimData.size > 0, 'codex persisted to storage');
  assert.deepEqual(snap.echoShards, ['echo-0'], 'fixture records a shard');
  assert.equal(snap.synthCalibrated, true, 'fixture sets synthCalibrated');
  assert.equal(snap.finaleCompleted, true, 'fixture sets finaleCompleted');
  assert.equal(snap.podHoloCycled, true, 'fixture sets podHoloCycled');
  assert.equal(snap.hydroMisted, true, 'fixture sets hydroMisted');
  const reloaded = new Codex();
  assert.deepEqual([...reloaded.zones].sort(), [...snap.zones].sort());
  assert.deepEqual([...reloaded.crystals].sort(), [...snap.crystals].sort());
  assert.deepEqual([...reloaded.crystalTypes].sort(), [...snap.crystalTypes].sort());
  assert.deepEqual([...reloaded.logs].sort(), [...snap.logs].sort());
  assert.deepEqual([...reloaded.milestones].sort(), [...snap.milestones].sort());
  assert.deepEqual([...reloaded.gates].sort(), [...snap.gates].sort());
  assert.deepEqual([...reloaded.hullNodes].sort(), [...snap.hullNodes].sort());
  assert.equal(reloaded.orbBest, snap.orbBest);
  assert.equal(reloaded.orbBestStreak, snap.orbBestStreak);
  assert.equal(reloaded.goldenGoals, snap.goldenGoals);
  assert.equal(reloaded.roverBestSec, snap.roverBestSec);
  assert.deepEqual([...reloaded.circuitMedals].sort(), [...snap.circuitMedals].sort());
  assert.deepEqual([...reloaded.echoShards].sort(), [...snap.echoShards].sort());
  assert.deepEqual([...reloaded.starCatches].sort(), [...snap.starCatches].sort());
  assert.deepEqual([...reloaded.resonance].sort(), [...snap.resonance].sort());
  assert.equal(reloaded.bellStrikes, snap.bellStrikes);
  assert.equal(reloaded.synthCalibrated, snap.synthCalibrated);
  assert.equal(reloaded.finaleCompleted, snap.finaleCompleted);
  assert.equal(reloaded.medScanned, snap.medScanned);
  assert.equal(reloaded.podHoloCycled, snap.podHoloCycled);
  assert.equal(reloaded.hydroMisted, snap.hydroMisted);
  assert.deepEqual(reloaded.lastCrystal?.id, snap.lastCrystal?.id);
  assert.equal(reloaded.lastCrystal?.name, snap.lastCrystal?.name);

  // reset() clears every persisted field in memory and in storage
  const assertCleared = (codex, label) => {
    for (const key of ['zones', 'crystals', 'crystalTypes', 'logs', 'milestones', 'gates', 'hullNodes',
      'circuitMedals', 'echoShards', 'starCatches', 'resonance']) {
      assert.equal(codex[key].size, 0, `${label}: ${key} cleared`);
    }
    for (const key of ['orbBest', 'orbBestStreak', 'goldenGoals', 'bellStrikes']) {
      assert.equal(codex[key], 0, `${label}: ${key} cleared`);
    }
    assert.equal(codex.roverBestSec, null, `${label}: roverBestSec cleared`);
    assert.equal(codex.lastCrystal, null, `${label}: lastCrystal cleared`);
    for (const key of ['synthCalibrated', 'finaleCompleted', 'podHoloCycled', 'medScanned', 'hydroMisted']) {
      assert.equal(codex[key], false, `${label}: ${key} cleared`);
    }
  };
  reloaded.reset();
  assertCleared(reloaded, 'in memory after reset');
  assert.equal(localStorage.getItem('solistation-codex-v1'), null, 'reset removes stored save');
  assertCleared(new Codex(), 'after reload');
  clearStorage();
}

// --- non-persistent mode leaves stored progress untouched --------------------
{
  useStorage();
  const saved = new Codex();
  saved.visitZone('bay');
  saved.flush();
  const stored = localStorage.getItem('solistation-codex-v1');
  assert.ok(stored, 'baseline save written');
  const mem = new Codex({ persist: false });
  mem.visitZone('hallway');
  mem.unlockMilestone('x');
  assert.ok(mem.zones.has('hallway'), 'in-memory change applied');
  assert.equal(localStorage.getItem('solistation-codex-v1'), stored, 'no write when persist is false');
  mem.reset();
  assert.equal(mem.zones.size, 0, 'in-memory reset applied');
  assert.equal(localStorage.getItem('solistation-codex-v1'), stored, 'no removal when persist is false');
  mem.persist = true;
  mem.reset();
  assert.equal(localStorage.getItem('solistation-codex-v1'), null, 'persist true removes the key');
  clearStorage();
}

// --- newer save fields survive an older tab write, but reset clears them ----
{
  useStorage();
  localStorage.setItem('solistation-codex-v1', JSON.stringify({
    zones: ['stale-zone'],
    pack: { ferrite: 20, futureOre: 7, invalidFutureOre: -1 },
    futureSurvey: { completed: true },
  }));
  const c = new Codex();
  assert.deepEqual(c.pack, { ferrite: 20 }, 'unknown pack ids stay out of current inventory state');
  const pack = new Pack(c);
  assert.deepEqual(pack.slots, [{ id: 'ferrite', n: 20 }], 'unknown pack ids do not occupy slots');

  c.pack.ferrite = 0;
  c.visitZone('bay');
  c.flush();
  let saved = JSON.parse(localStorage.getItem('solistation-codex-v1'));
  assert.deepEqual(saved.futureSurvey, { completed: true }, 'unknown top-level field survives save');
  assert.deepEqual(saved.zones, ['stale-zone', 'bay'], 'known fields are written from current state');
  assert.deepEqual(saved.pack, { ferrite: 0, futureOre: 7 }, 'known zero overrides old value and valid unknown item survives');
  assert.equal(pack.slots.length, 0, 'spent known item no longer occupies a slot');

  c.reset();
  c.visitZone('pod');
  c.flush();
  saved = JSON.parse(localStorage.getItem('solistation-codex-v1'));
  assert.equal(Object.hasOwn(saved, 'futureSurvey'), false, 'reset drops unknown top-level fields');
  assert.deepEqual(saved.pack, {}, 'reset drops unknown pack items');

  localStorage.setItem('solistation-codex-v1', JSON.stringify({ pack: [3, 7] }));
  const malformed = new Codex();
  malformed.visitZone('bay');
  malformed.flush();
  saved = JSON.parse(localStorage.getItem('solistation-codex-v1'));
  assert.deepEqual(saved.pack, {}, 'malformed pack arrays do not become numeric unknown item ids');
  clearStorage();
}

// Legacy save migration + rounding boundary for Rover Circuit medals (#216).
{
  clearStorage();
  localStorage.setItem('solistation-codex-v1', JSON.stringify({ roverBestSec: 12.4, milestones: ['circuit'] }));
  const legacy = new Codex();
  assert.ok(legacy.circuitMedals.has('gold'), 'legacy roverBestSec backfills its medal');
  clearStorage();
  const r = new Codex({ persist: false });
  const lap = r.recordRoverLap(13.004);
  assert.equal(r.roverBestSec, 13, 'best stored rounded');
  assert.equal(lap.medal.id, 'gold', 'medal judged on rounded time');
  assert.ok(r.circuitMedals.has('gold'));
}

// --- corrupted persisted payloads fall back to defaults ----------------------
{
  const reload = (raw) => {
    _shimData.clear();
    if (raw !== undefined) _shimData.set('solistation-codex-v1', raw);
    return new Codex();
  };
  const fresh = new Codex({ persist: false });
  for (const raw of ['null', '5', '"x"', '[]', 'true', '{not json']) {
    const c = reload(raw);
    assert.equal(c.lastCrystal, null, `payload ${raw} leaves no specimen`);
    assert.equal(c.roverBestSec, fresh.roverBestSec, `payload ${raw} keeps default lap`);
  }
  for (const bad of ['"Serath"', '42', '[1,2]', '{"name":"X"}', '{"band":"412 Hz"}', '{"name":3,"band":"x"}', 'null']) {
    const c = reload(`{"lastCrystal":${bad}}`);
    assert.equal(c.lastCrystal, null, `lastCrystal ${bad} rejected`);
  }
  const specimen = { id: 'serath', name: 'Serath Lilac Quartz', band: '412 Hz · Piezo-Violet' };
  assert.deepEqual(reload(JSON.stringify({ lastCrystal: specimen })).lastCrystal, specimen, 'valid specimen kept');
  // Raw JSON: 1e309 parses to Infinity (JSON.stringify would emit null instead).
  const bad = reload('{"orbBest":-4,"orbBestStreak":1e309,"goldenGoals":"3","bellStrikes":1.5,"roverBestSec":0}');
  assert.equal(bad.orbBest, 0, 'negative best rejected');
  assert.equal(bad.orbBestStreak, 0, 'infinite streak rejected');
  assert.equal(bad.goldenGoals, 0, 'string count rejected');
  assert.equal(bad.bellStrikes, 0, 'fractional strike count rejected');
  assert.equal(bad.roverBestSec, null, 'zero lap rejected');
  const ok = reload(JSON.stringify({ orbBest: 7, orbBestStreak: 2, goldenGoals: 0, bellStrikes: 5, roverBestSec: 12.5 }));
  assert.equal(ok.orbBest, 7);
  assert.equal(ok.orbBestStreak, 2);
  assert.equal(ok.goldenGoals, 0, 'zero counter accepted');
  assert.equal(ok.bellStrikes, 5);
  assert.equal(ok.roverBestSec, 12.5);
  clearStorage();
}

// --- wrong-typed fields and throwing storage ---------------------------------
{
  const wrongTyped = (raw) => {
    _shimData.clear();
    _shimData.set('solistation-codex-v1', raw);
    return new Codex();
  };
  const mistyped = wrongTyped(JSON.stringify({
    zones: 'bay',
    echoShards: { 'echo-0': true },
    circuitMedals: 5,
    starCatches: null,
    resonance: 'all',
  }));
  assert.equal(mistyped.zones.size, 0, 'non-array zones ignored');
  assert.equal(mistyped.echoShards.size, 0, 'object echoShards ignored');
  assert.equal(mistyped.circuitMedals.size, 0, 'number circuitMedals ignored');
  assert.equal(mistyped.starCatches.size, 0, 'null starCatches ignored');
  assert.equal(mistyped.resonance.size, 0, 'string resonance ignored');
  clearStorage();

  // Every storage call throws (SecurityError / QuotaExceededError): the Codex
  // must keep working in memory and never surface the exception.
  const boom = () => { throw new Error('storage unavailable'); };
  globalThis.localStorage = { getItem: boom, setItem: boom, removeItem: boom };
  let c;
  assert.doesNotThrow(() => { c = new Codex(); }, 'constructor survives throwing getItem');
  assert.equal(c.zones.size, 0, 'no specimen or progress loaded');
  assert.doesNotThrow(() => {
    c.visitZone('bay');
    c.recordOrbGoal(2, true);
    c.recordRoverLap(12.4);
    c.markFlag('medScanned');
  }, 'mutations survive throwing setItem');
  assert.ok(c.zones.has('bay'), 'in-memory zone recorded despite storage failure');
  assert.equal(c.medScanned, true, 'in-memory flag set despite storage failure');
  assert.doesNotThrow(() => c.reset(), 'reset survives throwing removeItem');
  assert.equal(c.zones.size, 0, 'in-memory reset applied despite storage failure');
  clearStorage();
}

// --- Codex tablist ARIA wiring (static markup + ui.js contract) --------------
{
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const ui = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  const tablist = html.match(/<div class="codex-tabs(?:\s+[^"]*)?"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(tablist, 'codex tablist markup present');
  assert.match(tablist[0], /role="tablist"[^>]*aria-label="Codex sections"/, 'tablist labelled');
  const tabs = [...tablist[1].matchAll(/<button [^>]*role="tab"[^>]*>/g)].map((m) => m[0]);
  assert.equal(tabs.length, 5, 'five codex tabs including Last Light');
  for (const tab of tabs) {
    const id = tab.match(/id="([^"]+)"/)?.[1];
    assert.ok(id, `tab has id: ${tab}`);
    assert.match(tab, /aria-controls="codexBody"/, `tab ${id} controls the panel`);
    assert.match(tab, /aria-selected="(true|false)"/, `tab ${id} exposes aria-selected`);
    assert.match(tab, /tabindex="(0|-1)"/, `tab ${id} has roving tabindex`);
  }
  assert.equal(tabs.filter((t) => /aria-selected="true"/.test(t)).length, 1, 'exactly one default-selected tab');
  assert.match(tabs[0], /aria-selected="true"[^>]*tabindex="0"|tabindex="0"[^>]*aria-selected="true"/, 'default tab is the focusable one');
  assert.match(html, /id="codexBody"[^>]*role="tabpanel"[^>]*aria-labelledby="codexTabMissions"/, 'panel labelled by default tab');
  assert.match(ui, /setAttribute\('aria-selected'/, 'setCodexTab keeps aria-selected in sync');
  assert.match(ui, /setAttribute\('aria-labelledby', btn\.id\)/, 'setCodexTab keeps panel labelledby in sync');
  assert.match(ui, /bindTabs\(document\.querySelector\('\.codex-tabs'\), '\.codex-tab'/, 'Codex uses shared tab binding');
  const focusTrap = readFileSync(new URL('../src/focusTrap.js', import.meta.url), 'utf8');
  assert.match(focusTrap, /'ArrowRight'[\s\S]*'ArrowLeft'[\s\S]*'Home'[\s\S]*'End'/, 'shared arrow/Home/End keyboard handler');
}

// --- reload(): adopt another tab's stored codex -----------------------------
{
  useStorage();
  const a = new Codex();
  const hullRef = a.hullNodes;
  a.visitZone('bay');
  a.unlockLog('cabin1');
  a.calibrateHullNode('n1', 'Node 1', 5);
  a.pinnedWaypoint = 'camp';
  a.recordOrbGoal(1, false);
  a.flush();
  const sessionScore = a.orbScore;

  // Tab B writes newer progress to the shared store.
  const b = new Codex();
  b.visitZone('hallway');
  b.unlockMilestone('drone');
  b.recordRoverLap(12.4);
  b.flush();

  let reloads = 0;
  let changes = 0;
  const order = [];
  a.onReload = () => { reloads++; order.push('reload'); };
  a.onChange = () => { changes++; order.push('change'); };
  a.reload();
  assert.equal(reloads, 1, 'onReload fires once');
  assert.equal(changes, 1, 'onChange fires once');
  assert.deepEqual(order, ['reload', 'change'], 'derived state re-syncs before onChange');
  assert.ok(a.zones.has('hallway') && a.milestones.has('drone'), 'tab A sees tab B progress');
  assert.equal(a.roverBestSec, 12.4, 'scalar records reload');
  assert.ok(a.circuitMedals.has('gold'), 'medals reload');
  assert.equal(a.hullNodes, hullRef, 'Sets keep their identity (eva holds a reference)');
  assert.equal(a.pinnedWaypoint, 'camp', 'session-only waypoint pin survives reload');
  assert.equal(a.orbScore, sessionScore, 'session-only orb score survives reload');

  // A write from tab A now carries tab B's progress instead of overwriting it.
  assert.equal(a.visitZone('bridge'), true);
  a.flush();
  const stored = JSON.parse(localStorage.getItem('solistation-codex-v1'));
  assert.ok(stored.zones.includes('hallway') && stored.zones.includes('bridge'), 'next write keeps tab B progress');
  assert.ok(stored.milestones.includes('drone') && stored.logs.includes('cabin1'), 'and both tabs\' records');

  // Tab B erases the expedition: reload clears tab A in memory and writes nothing.
  b.reset();
  a.reload();
  assert.equal(a.summary().score, 0, 'erased store reloads to an empty codex');
  assert.equal(a.roverBestSec, null);
  assert.equal(a.hullNodes.size, 0);
  assert.equal(localStorage.getItem('solistation-codex-v1'), null, 'reload never resurrects the erased key');
  clearStorage();
}

// --- storage events from another tab trigger reload() -----------------------
{
  useStorage();
  const listeners = [];
  globalThis.window = { addEventListener: (type, fn) => { if (type === 'storage') listeners.push(fn); } };
  try {
    const a = new Codex();
    const offline = new Codex({ persist: false });
    assert.equal(listeners.length, 2, 'each codex listens for storage events');
    let aReloads = 0;
    let offlineReloads = 0;
    a.onReload = () => aReloads++;
    offline.onReload = () => offlineReloads++;
    const fire = (key) => { for (const fn of listeners) fn({ key, newValue: null }); };

    localStorage.setItem('solistation-codex-v1', JSON.stringify({ zones: ['bridge'] }));
    fire('solistation-codex-v1');
    assert.equal(aReloads, 1, 'codex key change reloads');
    assert.ok(a.zones.has('bridge'));
    fire('solistation-save-v1');
    fire('solistation-settings-v1');
    assert.equal(aReloads, 1, 'unrelated keys are ignored');
    fire(null);
    assert.equal(aReloads, 2, 'localStorage.clear() (key null) reloads');
    assert.equal(offlineReloads, 0, 'a non-persistent codex ignores other tabs');
  } finally {
    delete globalThis.window;
    clearStorage();
  }
}

// --- mutations adopt another tab's write even before its storage event -----
{
  useStorage();
  const a = new Codex();
  const b = new Codex();
  a.visitZone('bay');
  a.flush();
  b.reload(); // b adopts a's write (as its storage event would)
  b.unlockMilestone('drone'); // newer progress from tab B; tab A has no event yet
  b.flush();
  const erasedFlags = [];
  a.onReload = ({ erased }) => erasedFlags.push(erased);
  assert.equal(a.visitZone('bay'), false, 'a known zone never reads storage');
  assert.equal(erasedFlags.length, 0);
  a.unlockLog('cabin1');
  a.flush();
  assert.deepEqual(erasedFlags, [false], 'flushing a stale mutation reloads first');
  const stored = JSON.parse(localStorage.getItem('solistation-codex-v1'));
  assert.ok(stored.milestones.includes('drone') && stored.logs.includes('cabin1'), 'tab B milestone survives tab A write');

  // Tab B erases; tab A's next synchronous mutation starts from the erased store.
  b.reset();
  a.scanCrystal(0, 0);
  assert.deepEqual(erasedFlags, [false, true], 'reload reports the erase');
  assert.equal(a.milestones.has('drone'), false, 'erased progress is not resurrected');
  const after = JSON.parse(localStorage.getItem('solistation-codex-v1'));
  assert.deepEqual(after.logs, [], 'the write after an erase carries no stale logs');
  assert.deepEqual(after.crystals, [0]);

  // A non-persistent codex never consults storage.
  const offline = new Codex({ persist: false });
  let offlineReloads = 0;
  offline.onReload = () => offlineReloads++;
  localStorage.setItem('solistation-codex-v1', JSON.stringify({ zones: ['bridge'] }));
  offline.unlockLog('cabin2');
  assert.equal(offlineReloads, 0, 'automated runs keep their own state');
  clearStorage();
}

// --- an erase followed by the other tab's fresh write still reads as erased --
{
  useStorage();
  const a = new Codex();
  a.visitZone('bay');
  a.flush();
  const b = new Codex();
  const firstId = JSON.parse(localStorage.getItem('solistation-codex-v1')).expedition;
  assert.equal(typeof firstId, 'string', 'saves carry an expedition id');
  b.reset();
  b.visitZone('bay'); // tab B's new expedition writes before tab A hears of the reset
  b.flush();
  const secondId = JSON.parse(localStorage.getItem('solistation-codex-v1')).expedition;
  assert.notEqual(secondId, firstId, 'a reset starts a new expedition id');
  const flags = [];
  a.onReload = ({ erased }) => flags.push(erased);
  a.syncFromStorage();
  assert.deepEqual(flags, [true], 'a different expedition id reports an erase');
  b.unlockLog('cabin1');
  b.flush();
  a.syncFromStorage();
  assert.deepEqual(flags, [true, false], 'progress within the same expedition is not an erase');
  a.syncFromStorage();
  assert.equal(flags.length, 2, 'an unchanged store does not reload');

  // A one-shot flag erased elsewhere can be earned again after syncing the erase.
  a.markFlag('medScanned');
  a.flush();
  b.reload();
  b.reset();
  a.syncFromStorage();
  assert.equal(a.markFlag('medScanned'), true, 'markFlag can be re-earned after adopting external erase');

  // markHeard: persists one-shot suit-radio transmissions across reloads and resets cleanly.
  assert.equal(a.markHeard('vespera'), true, 'markHeard returns true first time');
  assert.equal(a.markHeard('vespera'), false, 'markHeard deduplicates repeats');
  a.flush();
  const reloaded = new Codex();
  assert.equal(reloaded.heard.has('vespera'), true, 'heard radio ids survive reload');
  assert.equal(reloaded.markHeard('vespera'), false, 'reloaded codex remembers heard ids');
  reloaded.reset();
  assert.equal(reloaded.heard.size, 0, 'reset clears heard radio ids');
  clearStorage();
}

// Discovering moth roosts in any order persists and pays out once.
{
  useStorage();
  const a = new Codex(), b = new Codex();
  assert.equal(a.recordRoost(1.1), false);
  assert.equal(a.recordRoost(3), false);
  assert.equal(a.recordRoost(2), true);
  assert.equal(b.recordRoost(2), false);
  assert.equal(b.recordRoost(0), true);
  assert.ok(!b.logs.has('canopy'));
  assert.equal(a.recordRoost(1), true);
  const restored = new Codex();
  assert.deepEqual([...restored.roosts], [2, 0, 1]);
  assert.ok(restored.logs.has('canopy'));
  restored.reset();
  assert.ok(!restored.roosts.size && !restored.logs.has('canopy'));
  clearStorage();
}

// --- deferred writes, coalesced flush(), and multi-tab pack delta merging ---
{
  useStorage();
  let gets = 0;
  let sets = 0;
  const orig = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => { gets++; return orig.getItem(k); },
    setItem: (k, v) => { sets++; return orig.setItem(k, v); },
    removeItem: (k) => orig.removeItem(k),
  };

  const c = new Codex({ flushDelayMs: 400 });
  gets = 0;
  sets = 0;
  // No-op deferred edit returns false, does not mark dirty or schedule a timer.
  assert.equal(c.edit(() => false, { defer: true }), false);
  assert.equal(c._dirty, false);
  assert.equal(c._flushTimer, null);
  assert.equal(gets, 0);
  assert.equal(sets, 0);

  // Coalesce multiple deferred edits into one flush.
  for (let i = 0; i < 20; i++) {
    assert.equal(c.edit(() => { c.pack.ferrite = (c.pack.ferrite ?? 0) + 5; }, { defer: true }), true);
  }
  assert.equal(c.pack.ferrite, 100, 'in-memory pack updates immediately');
  assert.equal(gets, 0, 'deferred edits avoid synchronous getItem');
  assert.equal(sets, 0, 'deferred edits avoid synchronous setItem');
  assert.equal(c._dirty, true);
  assert.ok(c._flushTimer !== null, 'single flush timer scheduled');

  assert.equal(c.flush(), true, 'flush persists pending changes');
  assert.equal(gets, 1, 'flush performs one sync read');
  assert.equal(sets, 1, 'flush performs one coalesced write');
  assert.equal(c._dirty, false);
  assert.equal(c._flushTimer, null);
  assert.equal(c.flush(), false, 'second flush is a no-op');
  assert.equal(sets, 1);

  // Concurrent tab writes + queued pack deltas merge without losing either tab's work.
  const tabB = new Codex();
  tabB.visitZone('bridge');
  tabB.edit(() => { tabB.pack.beryl = 12; });
  c.edit(() => { c.pack.ferrite = (c.pack.ferrite ?? 0) + 15; }, { defer: true });
  c.edit(() => { c.pack.quartz = (c.pack.quartz ?? 0) + 7; }, { defer: true });
  assert.equal(c.flush(), true);
  const merged = JSON.parse(orig.getItem('solistation-codex-v1'));
  assert.ok(merged.zones.includes('bridge'), 'concurrent tab zone preserved on flush');
  assert.equal(merged.pack.beryl, 12, 'concurrent tab beryl preserved on flush');
  assert.equal(merged.pack.ferrite, 115, 'queued ferrite delta applied on top of concurrent state');
  assert.equal(merged.pack.quartz, 7, 'queued quartz delta applied on top of concurrent state');

  // Deferred progression mutation coalesces with pending deferred edits until flush;
  // non-deferred edit() flushes pending deferred edits first.
  c.edit(() => { c.pack.ferrite = (c.pack.ferrite ?? 0) + 5; }, { defer: true });
  assert.equal(c._dirty, true);
  assert.equal(c.visitZone('outdoors'), true);
  assert.equal(c._dirty, true, 'progression mutation stays batched with deferred pack edit');
  assert.ok(c._flushTimer !== null, 'shares pending flush timer');
  assert.equal(c.edit(() => { c.pack.beryl = (c.pack.beryl ?? 0) + 1; }), true);
  assert.equal(c._dirty, false);
  assert.equal(c._flushTimer, null);
  const afterZone = JSON.parse(orig.getItem('solistation-codex-v1'));
  assert.equal(afterZone.pack.ferrite, 120);
  assert.equal(afterZone.pack.beryl, 13);
  assert.ok(afterZone.zones.includes('outdoors'));

  // External reset while deferred writes are pending must NOT resurrect erased save.
  c.edit(() => { c.pack.ferrite = (c.pack.ferrite ?? 0) + 10; }, { defer: true });
  tabB.reset();
  assert.equal(orig.getItem('solistation-codex-v1'), null);
  assert.equal(c.flush(), false, 'flush after external erase does not write');
  assert.equal(orig.getItem('solistation-codex-v1'), null, 'erased expedition is not resurrected');

  // reset() flushes/clears pending deferred timer cleanly.
  c.edit(() => { c.pack.ferrite = 25; }, { defer: true });
  assert.ok(c._flushTimer !== null);
  c.reset();
  assert.equal(c._dirty, false);
  assert.equal(c._flushTimer, null);
  assert.equal(orig.getItem('solistation-codex-v1'), null);

  // Automatic timer flush coalesces writes within the configured window.
  const timed = new Codex({ flushDelayMs: 25 });
  sets = 0;
  timed.edit(() => { timed.pack.ferrite = 5; }, { defer: true });
  timed.edit(() => { timed.pack.ferrite = 10; }, { defer: true });
  assert.equal(sets, 0, 'not yet flushed before timer fires');
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(sets, 1, 'timer fires once and coalesces both edits');
  assert.equal(timed._dirty, false);
  assert.equal(timed._flushTimer, null);
  assert.equal(JSON.parse(orig.getItem('solistation-codex-v1')).pack.ferrite, 10);

  // persist: false never schedules a timer or touches storage.
  const mem = new Codex({ persist: false, flushDelayMs: 20 });
  gets = 0;
  sets = 0;
  assert.equal(mem.edit(() => { mem.pack.ferrite = 9; }, { defer: true }), true);
  assert.equal(mem.pack.ferrite, 9);
  assert.equal(mem._flushTimer, null);
  assert.equal(mem.flush(), false);
  assert.equal(gets, 0);
  assert.equal(sets, 0);

  // Throwing storage survives deferred edit + flush without leaving a dangling timer,
  // reports false on failed write, and retains dirty/deltas for retry.
  const boom = () => { throw new Error('quota'); };
  globalThis.localStorage = { getItem: boom, setItem: boom, removeItem: boom };
  const resilient = new Codex({ flushDelayMs: 400 });
  let failedFlushResult;
  assert.doesNotThrow(() => {
    resilient.edit(() => { resilient.pack.ferrite = 15; }, { defer: true });
    failedFlushResult = resilient.flush();
  });
  assert.equal(failedFlushResult, false, 'failed write reports false');
  assert.equal(resilient.pack.ferrite, 15);
  assert.equal(resilient._flushTimer, null, 'no dangling timer after failed flush');
  assert.equal(resilient._dirty, true, 'dirty flag retained for retry after failed write');
  assert.deepEqual({ ...resilient._pendingPackDeltas }, { ferrite: 15 }, 'retryable deltas retained');

  clearStorage();
}

// --- same-expedition storage listener & direct sync preserve pending deltas ---
{
  useStorage();
  const listeners = [];
  globalThis.window = { addEventListener: (type, fn) => { if (type === 'storage') listeners.push(fn); } };
  try {
    const tabA = new Codex({ flushDelayMs: 400 });
    const packA = new Pack(tabA);
    tabA.visitZone('bay');
    tabA.flush();
    const tabB = new Codex({ flushDelayMs: 400 });

    // 1. Real same-expedition storage event preserves pending +5 mined ferrite.
    assert.equal(packA.add('ferrite', 5), 5);
    assert.equal(tabA._dirty, true);
    tabB.visitZone('bridge');
    tabB.edit(() => { tabB.pack.beryl = 4; });
    const rawAfterB = localStorage.getItem('solistation-codex-v1');
    for (const fn of listeners) fn({ key: 'solistation-codex-v1', newValue: rawAfterB });
    assert.ok(tabA.zones.has('bridge'), 'storage event adopts other tab zone');
    assert.equal(tabA.pack.beryl, 4, 'storage event adopts other tab pack');
    assert.equal(tabA.pack.ferrite, 5, 'storage event preserves pending +5 ferrite');
    assert.equal(tabA._dirty, true, 'codex stays dirty until pending ferrite is persisted');
    assert.equal(tabA.flush(), true, 'later flush persists preserved ferrite');
    const afterStorageEventFlush = JSON.parse(localStorage.getItem('solistation-codex-v1'));
    assert.equal(afterStorageEventFlush.pack.ferrite, 5, 'persisted ferrite is exact (no loss, no duplication)');
    assert.equal(afterStorageEventFlush.pack.beryl, 4);

    // 2. Direct syncFromStorage() on same-expedition write also preserves pending +5 ferrite.
    assert.equal(packA.add('ferrite', 5), 5);
    tabB.visitZone('hallway');
    tabB.flush();
    const syncRes = tabA.syncFromStorage();
    assert.equal(syncRes.reloaded, true);
    assert.equal(syncRes.erased, false);
    assert.equal(tabA.pack.ferrite, 10, 'direct syncFromStorage preserves pending +5 ferrite');
    assert.equal(tabA._dirty, true);
    assert.equal(tabA.flush(), true, 'flush after direct sync persists preserved ferrite');
    const afterDirectSync = JSON.parse(localStorage.getItem('solistation-codex-v1'));
    assert.equal(afterDirectSync.pack.ferrite, 10, 'persisted ferrite is 10 without duplication');
    assert.ok(afterDirectSync.zones.includes('hallway'));

    // 3. Verified erase (reset) drops pending deltas and never resurrects.
    assert.equal(packA.add('ferrite', 5), 5);
    tabB.reset();
    for (const fn of listeners) fn({ key: 'solistation-codex-v1', newValue: null });
    assert.equal(tabA.pack.ferrite ?? 0, 0, 'verified erase drops pending ferrite');
    assert.equal(tabA._dirty, false);
    assert.equal(tabA.flush(), false, 'flush after verified erase is a no-op');
    assert.equal(localStorage.getItem('solistation-codex-v1'), null);

    // 4. Verified new expedition drops pending deltas from old expedition.
    tabA.visitZone('bay');
    tabA.flush();
    tabB.reload();
    assert.equal(packA.add('ferrite', 5), 5);
    tabB.reset();
    tabB.visitZone('pod');
    tabB.flush();
    const newExpSync = tabA.syncFromStorage();
    assert.equal(newExpSync.erased, true);
    assert.equal(tabA.pack.ferrite ?? 0, 0, 'new expedition drops stale pending ferrite');
    assert.equal(tabA._dirty, false);
    assert.equal(tabA.flush(), false);
    const storedNewExp = JSON.parse(localStorage.getItem('solistation-codex-v1'));
    assert.equal(storedNewExp.pack.ferrite ?? 0, 0);
    assert.deepEqual(storedNewExp.zones, ['pod']);

    // 5. Unreadable storage during reload() is not treated as a verified erase.
    assert.equal(packA.add('ferrite', 5), 5);
    const prevStorage = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: () => { throw new Error('storage read failed'); },
      setItem: () => { throw new Error('storage write failed'); },
      removeItem: () => { throw new Error('storage remove failed'); },
    };
    const unreadable = tabA.reload();
    assert.equal(unreadable.ok, false, 'failed read inside reload reports ok: false');
    assert.equal(unreadable.erased, false, 'read error is not an erase');
    assert.equal(tabA.pack.ferrite, 5, 'pending ferrite survives unreadable storage reload');
    assert.equal(tabA._dirty, true);
    globalThis.localStorage = prevStorage;
    assert.equal(tabA.flush(), true, 'flush succeeds once storage is readable again');
    assert.equal(JSON.parse(localStorage.getItem('solistation-codex-v1')).pack.ferrite, 5);
  } finally {
    delete globalThis.window;
    clearStorage();
  }
}

// --- transient quota write failure recovery (e.g. pagehide) without duplication ---
{
  useStorage();
  const baseStorage = globalThis.localStorage;
  let quotaFail = false;
  globalThis.localStorage = {
    getItem: (k) => baseStorage.getItem(k),
    setItem: (k, v) => {
      if (quotaFail) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      return baseStorage.setItem(k, v);
    },
    removeItem: (k) => baseStorage.removeItem(k),
  };
  try {
    const c = new Codex({ flushDelayMs: 400 });
    const p = new Pack(c);
    assert.equal(p.add('ferrite', 10), 10);
    assert.equal(c.flush(), true, 'baseline save succeeds');

    // Earn 9 more items while storage temporarily throws QuotaExceededError.
    assert.equal(p.add('ferrite', 9), 9);
    quotaFail = true;
    assert.equal(c.flush(), false, 'quota write failure returns false');
    assert.equal(c._dirty, true, 'dirty remains true after failed write');
    assert.equal(c._flushTimer, null, 'no dangling timer left after failed flush');
    assert.equal(JSON.parse(baseStorage.getItem('solistation-codex-v1')).pack.ferrite, 10);

    // Storage recovers before pagehide flush: persists all 9 earned items once.
    quotaFail = false;
    assert.equal(c.flush(), true, 'pagehide retry after recovery returns true');
    assert.equal(c._dirty, false);
    assert.equal(JSON.parse(baseStorage.getItem('solistation-codex-v1')).pack.ferrite, 19, '9 earned items persisted without duplication');

    // Recovery after another tab wrote concurrently also merges without duplication.
    const tabB = new Codex({ flushDelayMs: 400 });
    assert.equal(p.add('ferrite', 9), 9);
    quotaFail = true;
    assert.equal(c.flush(), false, 'second quota failure returns false');
    assert.equal(c._dirty, true);
    quotaFail = false;
    tabB.edit(() => { tabB.pack.beryl = 6; });
    assert.equal(c.flush(), true, 'retry after concurrent write succeeds');
    const finalStored = JSON.parse(baseStorage.getItem('solistation-codex-v1'));
    assert.equal(finalStored.pack.ferrite, 28, '19 + 9 = 28 without duplication');
    assert.equal(finalStored.pack.beryl, 6, 'concurrent beryl preserved');
  } finally {
    clearStorage();
  }
}

// --- read-only storage failure (getItem throws while setItem works) & 2nd-read reload failure ---
{
  useStorage();
  const baseStorage = globalThis.localStorage;
  let readMode = 'ok'; // 'ok' | 'fail-all' | 'fail-second'
  let readCalls = 0;
  let setCalls = 0;
  globalThis.localStorage = {
    getItem: (k) => {
      readCalls++;
      if (readMode === 'fail-all' || (readMode === 'fail-second' && readCalls === 2)) {
        throw new Error('storage read failed');
      }
      return baseStorage.getItem(k);
    },
    setItem: (k, v) => {
      setCalls++;
      return baseStorage.setItem(k, v);
    },
    removeItem: (k) => baseStorage.removeItem(k),
  };
  try {
    const tabA = new Codex({ flushDelayMs: 400 });
    const packA = new Pack(tabA);
    tabA.visitZone('bay');
    tabA.flush();
    const tabB = new Codex({ flushDelayMs: 400 });

    // Case 1: B persists 'outdoors', A has pending +5 ferrite, getItem throws while setItem works.
    tabB.visitZone('outdoors');
    tabB.flush();
    assert.equal(packA.add('ferrite', 5), 5);
    assert.equal(tabA._dirty, true);

    readMode = 'fail-all';
    setCalls = 0;
    const failedSync = tabA.syncFromStorage();
    assert.equal(failedSync.ok, false, 'failed storage read is distinguished from unchanged content');
    assert.equal(failedSync.reloaded, false);
    assert.equal(tabA.flush(), false, 'flush aborts without writing stale state when getItem fails');
    assert.equal(setCalls, 0, 'setItem is not called with stale snapshot');
    assert.equal(tabA._dirty, true, 'dirty flag preserved for retry');
    assert.equal(tabA._flushTimer, null, 'no dangling flush timer left');
    assert.deepEqual({ ...tabA._pendingPackDeltas }, { ferrite: 5 }, 'retryable pack deltas preserved');
    assert.ok(
      JSON.parse(baseStorage.getItem('solistation-codex-v1')).zones.includes('outdoors'),
      'tab B outdoors zone is not erased',
    );

    // Recovery: getItem works again; flush reconciles and retains both B's zone and A's +5 ferrite.
    readMode = 'ok';
    assert.equal(tabA.flush(), true, 'recovery flush succeeds once reads work');
    assert.equal(tabA._dirty, false);
    assert.equal(tabA._pendingPackDeltas, null);
    const afterCase1 = JSON.parse(baseStorage.getItem('solistation-codex-v1'));
    assert.ok(afterCase1.zones.includes('outdoors'), 'recovery retains tab B outdoors zone');
    assert.equal(afterCase1.pack.ferrite, 5, 'recovery retains tab A +5 ferrite');

    // Case 2: 1st getItem in syncFromStorage succeeds, 2nd getItem inside reload() throws, setItem works.
    tabB.visitZone('bridge');
    tabB.flush();
    assert.equal(packA.add('quartz', 7), 7);
    assert.equal(tabA._dirty, true);

    readMode = 'fail-second';
    readCalls = 0;
    setCalls = 0;
    const secondReadSync = tabA.syncFromStorage();
    assert.equal(secondReadSync.ok, false, 'failed second read inside reload reports ok: false');
    assert.equal(secondReadSync.reloaded, false, 'failed second read does not claim reloaded: true');
    assert.equal(tabA._dirty, true);
    assert.deepEqual({ ...tabA._pendingPackDeltas }, { quartz: 7 });

    readCalls = 0;
    assert.equal(tabA.flush(), false, 'flush aborts when second read inside reload fails');
    assert.equal(setCalls, 0, 'setItem is not called after failed second read');
    assert.equal(tabA._dirty, true, 'dirty flag preserved after failed second read');
    assert.deepEqual({ ...tabA._pendingPackDeltas }, { quartz: 7 }, 'retryable deltas preserved after failed second read');
    assert.ok(
      JSON.parse(baseStorage.getItem('solistation-codex-v1')).zones.includes('bridge'),
      'tab B bridge zone is not erased',
    );

    // Recovery: reads work again; flush retains both B's zones and A's additions.
    readMode = 'ok';
    assert.equal(tabA.flush(), true, 'recovery flush succeeds after second-read failure');
    assert.equal(tabA._dirty, false);
    const afterCase2 = JSON.parse(baseStorage.getItem('solistation-codex-v1'));
    assert.ok(afterCase2.zones.includes('outdoors') && afterCase2.zones.includes('bridge'), 'both tab B zones retained');
    assert.equal(afterCase2.pack.ferrite, 5, 'prior ferrite retained');
    assert.equal(afterCase2.pack.quartz, 7, 'tab A +7 quartz retained without duplication');
  } finally {
    clearStorage();
  }
}

// --- gameplay mutations after failed deferred read must not overwrite peer state ---
{
  useStorage();
  const baseStorage = globalThis.localStorage;
  let readMode = 'ok'; // 'ok' | 'fail-all' | 'fail-second'
  let readCalls = 0;
  let setCalls = 0;
  globalThis.localStorage = {
    getItem: (k) => {
      readCalls++;
      if (readMode === 'fail-all' || (readMode === 'fail-second' && readCalls === 2)) {
        throw new Error('storage read failed');
      }
      return baseStorage.getItem(k);
    },
    setItem: (k, v) => {
      setCalls++;
      return baseStorage.setItem(k, v);
    },
    removeItem: (k) => baseStorage.removeItem(k),
  };
  try {
    // Case 1: A starts with [bridge], has pending +5 ferrite; B persists outdoors;
    // getItem throws while setItem works; A.markHeard('crew-test') (plus visitZone & edit)
    // must NOT write stale snapshot or clear dirty, and must reconcile on recovery.
    const tabA = new Codex({ flushDelayMs: 400 });
    const packA = new Pack(tabA);
    tabA.visitZone('bridge');
    tabA.flush();
    const tabB = new Codex({ flushDelayMs: 400 });

    assert.equal(packA.add('ferrite', 5), 5);
    assert.equal(tabA._dirty, true);
    tabB.visitZone('outdoors');
    tabB.flush();

    readMode = 'fail-all';
    setCalls = 0;
    assert.equal(tabA.markHeard('crew-test'), true, 'markHeard still applies in memory');
    assert.equal(tabA.flush(), false, 'flush aborts without writing stale snapshot when getItem fails');
    assert.equal(setCalls, 0, 'markHeard does not write stale snapshot when getItem fails');
    assert.equal(tabA._dirty, true, 'dirty remains true after failed-sync mutation');
    assert.equal(tabA._flushTimer, null, 'no dangling flush timer left');
    assert.deepEqual({ ...tabA._pendingPackDeltas }, { ferrite: 5 }, 'pending pack deltas preserved');
    assert.deepEqual(
      JSON.parse(baseStorage.getItem('solistation-codex-v1')).zones,
      ['bridge', 'outdoors'],
      'peer outdoors zone is not overwritten by stale snapshot',
    );

    // Additional gameplay mutations while reads still fail also avoid stale writes.
    assert.equal(tabA.visitZone('hallway'), true);
    assert.equal(tabA.edit(() => { tabA.pack.beryl = (tabA.pack.beryl ?? 0) + 3; }), true);
    assert.equal(setCalls, 0, 'subsequent mutations do not write while getItem fails');
    assert.deepEqual(
      JSON.parse(baseStorage.getItem('solistation-codex-v1')).zones,
      ['bridge', 'outdoors'],
      'peer state remains intact',
    );

    // Recovery: reads work again; flush reconciles peer state + pending pack + journaled mutations.
    readMode = 'ok';
    assert.equal(tabA.flush(), true, 'recovery flush succeeds');
    assert.equal(tabA._dirty, false);
    assert.equal(tabA._pendingPackDeltas, null);
    assert.equal(tabA._pendingMutations, null);
    const afterCase1 = JSON.parse(baseStorage.getItem('solistation-codex-v1'));
    assert.ok(
      afterCase1.zones.includes('bridge') && afterCase1.zones.includes('outdoors') && afterCase1.zones.includes('hallway'),
      'recovery preserves bridge, peer outdoors, and local hallway',
    );
    assert.ok(afterCase1.heard.includes('crew-test'), 'recovery persists journaled markHeard');
    assert.equal(afterCase1.pack.ferrite, 5, 'recovery persists +5 ferrite without duplication');
    assert.equal(afterCase1.pack.beryl, 3, 'recovery persists journaled edit beryl');

    // Case 2: Clean tab (_dirty === false) calling markHeard while getItem throws and setItem works.
    tabB.visitZone('pod');
    tabB.flush();
    readMode = 'fail-all';
    setCalls = 0;
    assert.equal(tabA.markHeard('crew-clean'), true);
    assert.equal(tabA.flush(), false);
    assert.equal(setCalls, 0, 'clean mutation does not write stale snapshot on read failure');
    assert.equal(tabA._dirty, true, 'failed-sync mutation marks codex dirty for recovery');
    assert.ok(
      JSON.parse(baseStorage.getItem('solistation-codex-v1')).zones.includes('pod'),
      'peer pod zone preserved',
    );
    readMode = 'ok';
    assert.equal(tabA.flush(), true, 'recovery flush persists clean-tab journaled mutation');
    const afterCase2 = JSON.parse(baseStorage.getItem('solistation-codex-v1'));
    assert.ok(afterCase2.zones.includes('pod'), 'peer pod zone retained after recovery');
    assert.ok(afterCase2.heard.includes('crew-clean'), 'journaled crew-clean persisted');

    // Case 3: Second-read failure inside reload() during gameplay mutation with pending deferred delta.
    tabB.visitZone('miningCamp');
    tabB.flush();
    assert.equal(packA.add('quartz', 4), 4);
    readMode = 'fail-second';
    readCalls = 0;
    setCalls = 0;
    const logRes = tabA.unlockLog('cabin1');
    assert.equal(logRes.isNew, true);
    assert.equal(tabA.flush(), false);
    assert.equal(setCalls, 0, 'unlockLog does not write after failed second read');
    assert.equal(tabA._dirty, true);
    assert.ok(
      JSON.parse(baseStorage.getItem('solistation-codex-v1')).zones.includes('miningCamp'),
      'peer miningCamp zone preserved on second-read failure',
    );
    readMode = 'ok';
    assert.equal(tabA.flush(), true);
    const afterCase3 = JSON.parse(baseStorage.getItem('solistation-codex-v1'));
    assert.ok(afterCase3.zones.includes('miningCamp'), 'peer miningCamp retained');
    assert.ok(afterCase3.logs.includes('cabin1'), 'journaled cabin1 log persisted');
    assert.equal(afterCase3.pack.quartz, 4, 'pending +4 quartz persisted');

    // Case 4: External erase during failed read drops both pending deltas and journaled mutations.
    assert.equal(packA.add('ferrite', 2), 2);
    readMode = 'fail-all';
    setCalls = 0;
    assert.equal(tabA.markHeard('crew-erased'), true);
    assert.equal(setCalls, 0);
    readMode = 'ok';
    tabB.reset();
    assert.equal(tabA.flush(), false, 'flush after external erase does not resurrect');
    assert.equal(baseStorage.getItem('solistation-codex-v1'), null, 'erased expedition stays erased');
    assert.equal(tabA._dirty, false);
    assert.equal(tabA._pendingPackDeltas, null);
    assert.equal(tabA._pendingMutations, null);
  } finally {
    clearStorage();
  }
}

// --- chronological journal replay (no false overflow) & failed critical replay ---
{
  useStorage();
  const baseStorage = globalThis.localStorage;
  let readFail = false;
  let setCalls = 0;
  globalThis.localStorage = {
    getItem: (k) => {
      if (readFail) throw new Error('storage read failed');
      return baseStorage.getItem(k);
    },
    setItem: (k, v) => {
      setCalls++;
      return baseStorage.setItem(k, v);
    },
    removeItem: (k) => baseStorage.removeItem(k),
  };
  try {
    // 1. Exact fixture: capacity 8, baseline ferrite 700, Tab B changes only zone (no peer
    // inventory conflict); Tab A deferred quartz 100 (split across two adjacent adds), read fails,
    // A drops ferrite 100, A adds beryl 100 (split across two adjacent adds). Local accepted 8 slots.
    // Recovery must replay in chronological order (coalescing adjacent additions only) with 0
    // overflow and 0 failed critical replays, persisting 8 slots (ferrite 600, quartz 100, beryl 100).
    const tabA = new Codex({ flushDelayMs: 400 });
    const packA = new Pack(tabA);
    tabA.visitZone('bridge');
    assert.equal(packA.capacity, 8);
    assert.equal(packA.add('ferrite', 700), 700);
    assert.equal(tabA.flush(), true);

    const tabB = new Codex({ flushDelayMs: 400 });
    tabB.visitZone('outdoors'); // zone-only peer change: no peer inventory conflict
    tabB.flush();

    // Adjacent deferred additions before the drop coalesce into one pack op.
    assert.equal(packA.add('quartz', 40), 40);
    assert.equal(packA.add('quartz', 60), 60);
    assert.equal(packA.slots.length, 8);
    assert.equal(tabA._pendingOps.length, 1);
    assert.deepEqual({ ...tabA._pendingOps[0].deltas }, { quartz: 100 });

    // Read fails before immediate drop and subsequent deferred additions.
    readFail = true;
    setCalls = 0;
    assert.equal(packA.drop('ferrite', 100), 100);
    assert.equal(setCalls, 0, 'drop does not write stale snapshot when read fails');
    assert.equal(packA.slots.length, 7);
    assert.equal(packA.add('beryl', 30), 30);
    assert.equal(packA.add('beryl', 70), 70);
    assert.equal(setCalls, 0, 'subsequent deferred additions do not write');
    assert.equal(packA.slots.length, 8, 'local pack accepted 8 slots');

    // Journal preserves chronological order across [pack, mutation, pack], coalescing adjacent adds only.
    assert.deepEqual(
      tabA._pendingOps.map((op) => op.kind),
      ['pack', 'mutation', 'pack'],
      'journal preserves chronological order and coalesces adjacent additions only',
    );
    assert.deepEqual({ ...tabA._pendingOps[0].deltas }, { quartz: 100 });
    assert.equal(tabA._pendingOps[1].critical, true);
    assert.deepEqual({ ...tabA._pendingOps[2].deltas }, { beryl: 100 });

    const reloadEvents = [];
    const packConflicts = [];
    const mutationConflicts = [];
    const notifications = [];
    tabA.onReload = (info) => reloadEvents.push(info);
    tabA.onPackConflict = (info) => packConflicts.push(info);
    tabA.onMutationConflict = (info) => mutationConflicts.push(info);
    tabA.onNotify = (kicker, body) => notifications.push({ kicker, body });

    // Recovery: no false overflow, all 8 slots preserved, peer zone preserved.
    readFail = false;
    assert.equal(tabA.flush(), true, 'ordered recovery flush succeeds');
    assert.equal(tabA._dirty, false);
    assert.equal(tabA._pendingOps, null);
    assert.equal(packA.slots.length, 8, 'in-memory pack retains all 8 slots');
    assert.equal(packA.count('ferrite'), 600);
    assert.equal(packA.count('quartz'), 100);
    assert.equal(packA.count('beryl'), 100);
    assert.equal(packConflicts.length, 0, 'no false pack overflow conflict');
    assert.equal(mutationConflicts.length, 0, 'no critical replay failure');
    assert.equal(notifications.length, 0, 'no false PACK FULL or SYNC CONFLICT notification');
    assert.deepEqual(reloadEvents, [{ erased: false, overflow: null, failedMutations: 0 }]);

    const storedOrdered = JSON.parse(baseStorage.getItem('solistation-codex-v1'));
    assert.ok(storedOrdered.zones.includes('bridge') && storedOrdered.zones.includes('outdoors'), 'peer zone preserved');
    assert.equal(storedOrdered.pack.ferrite, 600);
    assert.equal(storedOrdered.pack.quartz, 100);
    assert.equal(storedOrdered.pack.beryl, 100);
    assert.equal(new Pack(new Codex()).slots.length, 8, 'reloaded pack has all 8 slots');

    // 2. Failed critical replay is explicitly distinguished when peer inventory conflicts.
    tabA.reset();
    tabB.reload();
    assert.equal(packA.add('ferrite', 60), 60);
    assert.equal(packA.add('quartz', 20), 20);
    assert.equal(tabA.flush(), true);
    const packB = new Pack(tabB);
    assert.equal(packB.drop('ferrite', 60), 60, 'peer tab spends ferrite');

    readFail = true;
    setCalls = 0;
    assert.equal(packA.build('frame'), true, 'critical build applies locally during read failure');
    assert.equal(setCalls, 0);

    reloadEvents.length = 0;
    packConflicts.length = 0;
    mutationConflicts.length = 0;
    notifications.length = 0;
    readFail = false;
    const conflictSync = tabA.syncFromStorage({ scheduleFlush: false });
    assert.equal(conflictSync.ok, true);
    assert.equal(conflictSync.reloaded, true);
    assert.equal(conflictSync.overflow, null);
    assert.equal(conflictSync.failedMutations, 1, 'failed critical build replay is reported');
    assert.equal(tabA.upgrades.has('frame'), false, 'failed critical build does not double-spend');
    assert.equal(tabA._dirty, false, 'no dirty state left when only critical mutation failed');
    assert.equal(tabA.flush(), false, 'flush writes nothing after failed critical replay');
    assert.equal(packConflicts.length, 0, 'not misclassified as pack overflow');
    assert.deepEqual(mutationConflicts, [{ count: 1 }], 'onMutationConflict fires for failed critical replay');
    assert.deepEqual(reloadEvents, [{ erased: false, overflow: null, failedMutations: 1 }]);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].kicker, 'SYNC CONFLICT');

    // 3. Peer inventory conflict during ordered sequence: drop fails (critical replay failure)
    // and subsequent beryl addition genuinely overflows, while quartz still fits cleanly.
    tabA.reset();
    tabB.reload();
    assert.equal(packA.add('ferrite', 700), 700);
    assert.equal(tabA.flush(), true);
    // Tab B replaces all 700 ferrite with 700 sungold (true peer inventory conflict).
    assert.equal(packB.drop('ferrite', 700), 700);
    assert.equal(packB.add('sungold', 700), 700);
    assert.equal(tabB.flush(), true);

    assert.equal(packA.add('quartz', 100), 100);
    readFail = true;
    assert.equal(packA.drop('ferrite', 100), 100);
    assert.equal(packA.add('beryl', 100), 100);

    reloadEvents.length = 0;
    packConflicts.length = 0;
    mutationConflicts.length = 0;
    notifications.length = 0;
    readFail = false;
    assert.equal(tabA.flush(), true, 'partial recovery persists admitted quartz');
    assert.equal(packA.slots.length, 8);
    assert.equal(packA.count('sungold'), 700);
    assert.equal(packA.count('quartz'), 100);
    assert.equal(packA.count('beryl'), 0);
    assert.equal(packA.count('ferrite'), 0);
    assert.deepEqual(mutationConflicts, [{ count: 1 }], 'failed critical drop reported');
    assert.deepEqual(packConflicts, [{ overflow: { beryl: 100 }, applied: { quartz: 100 } }], 'genuine beryl overflow reported');
    assert.deepEqual(reloadEvents.map((e) => ({ erased: e.erased, overflow: { ...e.overflow }, failedMutations: e.failedMutations })), [
      { erased: false, overflow: { beryl: 100 }, failedMutations: 1 },
    ]);

    // 4. Non-critical idempotent replay returning false (peer already visited zone) is NOT a failed critical replay.
    tabB.visitZone('hallway');
    tabB.flush();
    readFail = true;
    assert.equal(tabA.visitZone('hallway'), true);
    reloadEvents.length = 0;
    mutationConflicts.length = 0;
    notifications.length = 0;
    readFail = false;
    const idempotentSync = tabA.syncFromStorage({ scheduleFlush: false });
    assert.equal(idempotentSync.ok, true);
    assert.equal(idempotentSync.failedMutations, 0, 'idempotent already-applied mutation is not a critical replay failure');
    assert.equal(mutationConflicts.length, 0);
    assert.equal(notifications.length, 0);
    assert.deepEqual(reloadEvents, [{ erased: false, overflow: null, failedMutations: 0 }]);
  } finally {
    clearStorage();
  }
}

// --- already-validated restoreDrop undo intent across same-expedition reload ---
{
  useStorage();
  const baseStorage = globalThis.localStorage;
  let readFail = false;
  let writeFail = false;
  let setCalls = 0;
  globalThis.localStorage = {
    getItem: (k) => {
      if (readFail) throw new Error('storage read failed');
      return baseStorage.getItem(k);
    },
    setItem: (k, v) => {
      if (writeFail) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      setCalls += 1;
      return baseStorage.setItem(k, v);
    },
    removeItem: (k) => baseStorage.removeItem(k),
  };
  try {
    const tabA = new Codex({ flushDelayMs: 400 });
    const packA = new Pack(tabA);
    assert.equal(packA.add('ferrite', 100), 100);
    assert.equal(tabA.flush(), true);

    const tabB = new Codex({ flushDelayMs: 400 });
    const packB = new Pack(tabB);

    // 1. Baseline ferrite=100, peer only changes zone, read fails:
    // drop(100) + undo restoreDrop(100, tx) must preserve ferrite=100 and peer zone on recovery.
    assert.equal(tabB.visitZone('outdoors'), true);
    tabB.flush();

    readFail = true;
    setCalls = 0;
    const { dropped: txDropped, tx: tx } = packA.dropWithUndo('ferrite', 100);
    assert.equal(txDropped, 100, 'drop applies locally during read failure');
    const undoRes = packA.restoreDrop('ferrite', 100, tx);
    assert.deepEqual(undoRes, { restored: 100, expired: false }, 'validated undo reports restored=100, expired=false');
    assert.equal(setCalls, 0, 'no writes performed while read is failing');
    assert.equal(packA.count('ferrite'), 100);

    const reloadEvents = [];
    const packConflicts = [];
    const mutationConflicts = [];
    const notifications = [];
    tabA.onReload = (info) => reloadEvents.push(info);
    tabA.onPackConflict = (info) => packConflicts.push(info);
    tabA.onMutationConflict = (info) => mutationConflicts.push(info);
    tabA.onNotify = (kicker, body) => notifications.push({ kicker, body });

    const epochBeforeRecovery = tabA._epoch;
    readFail = false;
    assert.equal(tabA.flush(), true, 'recovery flush succeeds');
    assert.equal(tabA._epoch, epochBeforeRecovery + 1, 'reload incremented _epoch before journal replay');
    assert.equal(packA.count('ferrite'), 100, 'validated undo preserves ferrite=100 across same-expedition reload');
    assert.equal(tabA.zones.has('outdoors'), true, 'peer zone preserved');
    assert.deepEqual(reloadEvents, [{ erased: false, overflow: null, failedMutations: 0 }]);
    assert.equal(packConflicts.length, 0);
    assert.equal(mutationConflicts.length, 0);
    assert.equal(notifications.length, 0);
    const storedRecovered = JSON.parse(baseStorage.getItem('solistation-codex-v1'));
    assert.equal(storedRecovered.pack.ferrite, 100, 'persisted ferrite is 100 (no data loss)');
    assert.ok(storedRecovered.zones.includes('outdoors'), 'persisted peer zone retained');

    // 2. Verified erase while read fails still rejects pending drop + undo and never resurrects save.
    tabB.reset();
    readFail = true;
    const { dropped: eraseTxDropped, tx: eraseTx } = packA.dropWithUndo('ferrite', 100);
    assert.equal(eraseTxDropped, 100);
    assert.deepEqual(packA.restoreDrop('ferrite', 100, eraseTx), { restored: 100, expired: false });
    readFail = false;
    assert.equal(tabA.flush(), false, 'verified erase drops pending undo and skips write');
    assert.equal(baseStorage.getItem('solistation-codex-v1'), null, 'erased save is not resurrected');
    assert.equal(packA.count('ferrite'), 0);

    // 3. New expedition while read fails rejects pending drop + undo and keeps new expedition clean.
    assert.equal(packA.add('ferrite', 100), 100);
    assert.equal(tabA.flush(), true);
    tabB.reload();
    tabB.reset();
    assert.equal(tabB.visitZone('pod'), true);
    tabB.flush();
    readFail = true;
    const { dropped: newExpTxDropped, tx: newExpTx } = packA.dropWithUndo('ferrite', 100);
    assert.equal(newExpTxDropped, 100);
    assert.deepEqual(packA.restoreDrop('ferrite', 100, newExpTx), { restored: 100, expired: false });
    readFail = false;
    assert.equal(tabA.flush(), false, 'new expedition drops pending undo and skips write');
    const storedNewExp = JSON.parse(baseStorage.getItem('solistation-codex-v1'));
    assert.deepEqual(storedNewExp.zones, ['pod']);
    assert.equal(storedNewExp.pack.ferrite ?? 0, 0, 'stale undo does not leak into new expedition');

    // 4. Capacity cap is strictly enforced when replaying validated undo after peer fills capacity.
    tabA.reset();
    tabB.reload();
    assert.equal(packA.add('ferrite', 100), 100);
    assert.equal(packA.add('quartz', 600), 600);
    assert.equal(tabA.flush(), true);
    assert.equal(packB.add('sungold', 100), 100);
    assert.equal(tabB.flush(), true); // Peer fills slot 8: ferrite 100, quartz 600, sungold 100.

    readFail = true;
    const { dropped: capTxDropped, tx: capTx } = packA.dropWithUndo('ferrite', 100);
    assert.equal(capTxDropped, 100);
    assert.equal(packA.add('beryl', 100), 100);
    assert.deepEqual(packA.restoreDrop('ferrite', 100, capTx), { restored: 100, expired: false });

    reloadEvents.length = 0;
    mutationConflicts.length = 0;
    readFail = false;
    assert.equal(tabA.flush(), true);
    assert.equal(packA.slots.length, 8, 'pack capacity cap (8 slots) is strictly enforced on undo replay');
    assert.equal(packA.count('ferrite'), 0, 'undo that no longer fits after peer fill is rejected');
    assert.equal(packA.count('quartz'), 600);
    assert.equal(packA.count('sungold'), 100);
    assert.equal(packA.count('beryl'), 100);
    assert.deepEqual(mutationConflicts, [{ count: 1 }], 'rejected cap-blocked undo reports failedMutations=1');

    // 5. Peer inventory conflict (peer already spent/dropped ferrite) must NOT duplicate ferrite on undo replay.
    tabA.reset();
    tabB.reload();
    assert.equal(packA.add('ferrite', 100), 100);
    assert.equal(tabA.flush(), true);
    assert.equal(packB.drop('ferrite', 100), 100); // Peer drops all ferrite.

    readFail = true;
    const { dropped: dupTxDropped, tx: dupTx } = packA.dropWithUndo('ferrite', 100);
    assert.equal(dupTxDropped, 100);
    assert.deepEqual(packA.restoreDrop('ferrite', 100, dupTx), { restored: 100, expired: false });

    mutationConflicts.length = 0;
    readFail = false;
    const dupSync = tabA.syncFromStorage({ scheduleFlush: false });
    assert.equal(dupSync.ok, true);
    assert.equal(dupSync.failedMutations, 2, 'failed pending drop blocks paired undo from duplicating spent ferrite');
    assert.equal(packA.count('ferrite'), 0, 'peer-dropped ferrite is not duplicated');
    assert.equal(tabA.flush(), false);
    assert.equal(JSON.parse(baseStorage.getItem('solistation-codex-v1')).pack.ferrite, 0);

    // 6. Write failure (QuotaExceededError) after validated undo + peer zone change also replays cleanly.
    tabA.reset();
    tabB.reload();
    assert.equal(packA.add('ferrite', 100), 100);
    assert.equal(tabA.flush(), true);
    const { dropped: quotaTxDropped, tx: quotaTx } = packA.dropWithUndo('ferrite', 100);
    assert.equal(quotaTxDropped, 100);
    writeFail = true;
    assert.deepEqual(packA.restoreDrop('ferrite', 100, quotaTx), { restored: 100, expired: false });
    assert.equal(tabA._dirty, true, 'failed write journals validated undo');
    writeFail = false;
    assert.equal(tabB.visitZone('hallway'), true);
    tabB.flush();
    mutationConflicts.length = 0;
    assert.equal(tabA.flush(), true, 'retry flush after quota recovery replays validated undo');
    assert.equal(mutationConflicts.length, 0);
    assert.equal(packA.count('ferrite'), 100);
    assert.equal(tabA.zones.has('hallway'), true);
    assert.equal(JSON.parse(baseStorage.getItem('solistation-codex-v1')).pack.ferrite, 100);

    // 7. Each Undo names exactly one drop even when same-item drops share
    // the epoch and later replay admits different quantities. Peer spends 100
    // of 101 ferrite; the first local drop replays 1, the second fails.
    tabA.reset();
    tabB.reload();
    assert.equal(packA.add('ferrite', 101), 101);
    assert.equal(tabA.flush(), true);
    assert.equal(packB.drop('ferrite', 100), 100);
    readFail = true;
    const first = packA.dropWithUndo('ferrite', 1);
    const second = packA.dropWithUndo('ferrite', 100);
    assert.equal(first.dropped, 1);
    assert.equal(second.dropped, 100);
    assert.notEqual(first.tx, second.tx);
    assert.deepEqual(packA.restoreDrop('ferrite', 1, second.tx), { restored: 0, expired: true });
    assert.deepEqual(packA.restoreDrop('ferrite', 1, first.tx), { restored: 1, expired: false });
    assert.deepEqual(packA.restoreDrop('ferrite', 1, first.tx), { restored: 0, expired: true });
    assert.deepEqual(packA.restoreHeldLoot('ferrite', 1, second.tx), { restored: 0, expired: true });
    mutationConflicts.length = 0;
    readFail = false;
    assert.equal(tabA.flush(), true);
    assert.equal(packA.count('ferrite'), 1);
    assert.equal(JSON.parse(baseStorage.getItem('solistation-codex-v1')).pack.ferrite, 1);
    assert.deepEqual(mutationConflicts, [{ count: 1 }], 'only second drop fails, first Undo still succeeds');
  } finally {
    clearStorage();
  }
}

// --- batched progression methods: 0 sync I/O during frame, 1 read + 1 write on flush ---
{
  useStorage();
  const baseStorage = globalThis.localStorage;
  let gets = 0;
  let sets = 0;
  globalThis.localStorage = {
    getItem: (k) => { gets += 1; return baseStorage.getItem(k); },
    setItem: (k, v) => { sets += 1; return baseStorage.setItem(k, v); },
    removeItem: (k) => baseStorage.removeItem(k),
  };
  try {
    // 1. All 17 passive progression methods avoid synchronous storage I/O and coalesce into 1 getItem + 1 setItem on flush.
    const c = new Codex({ flushDelayMs: 400 });
    const notifications = [];
    let changes = 0;
    c.onNotify = (kicker, body) => notifications.push({ kicker, body });
    c.onChange = () => { changes += 1; };
    gets = 0;
    sets = 0;

    assert.equal(c.markHeard('heard-1'), true);
    assert.equal(c.recordBioScan('bio-1'), true);
    assert.equal(c.unlockSkill('skill-1'), true);
    assert.equal(c.respecSkills(), true);
    assert.equal(c.markFlag('medScanned'), true);
    c.recordOrbGoal(2, true);
    c.recordRoverLap(12.4);
    c.recordStarCatch();
    c.recordEchoShard('echo-1');
    c.recordSong('strider', 3);
    c.recordBellRing(0);
    assert.equal(c.visitZone('outdoors'), true);
    c.discoverSpecies(4);
    c.unlockLog('cabin1');
    assert.equal(c.unlockMilestone('ridge'), true);
    assert.equal(c.calibrateHullNode('n1', 'Node 1', 5), true);
    assert.equal(c.passGate(0), true);

    assert.equal(gets, 0, 'all 17 passive progression methods perform 0 sync getItem calls');
    assert.equal(sets, 0, 'all 17 passive progression methods perform 0 sync setItem calls');
    assert.ok(changes > 0, 'onChange fires immediately before flush');
    assert.ok(notifications.length > 0, 'onNotify fires immediately before flush');
    assert.equal(c._dirty, true);
    assert.ok(c._flushTimer !== null, 'single flush timer scheduled');

    assert.equal(c.flush(), true);
    assert.equal(gets, 1, 'coalesced flush performs 1 getItem');
    assert.equal(sets, 1, 'coalesced flush performs 1 setItem');

    // 1b. Reward-driving progression methods (scanCrystal, recordRoost) pre-read and commit synchronously across tabs.
    c.reset();
    const peer = new Codex({ flushDelayMs: 400 });
    const scanA = c.scanCrystal(3, 1);
    assert.equal(scanA.isNewCluster, true, 'first tab sees new crystal cluster');
    assert.equal(scanA.isNewType, true, 'first tab sees new crystal species');
    assert.equal(c._dirty, false, 'scanCrystal commits synchronously without leaving dirty state');
    const scanB = peer.scanCrystal(3, 1);
    assert.equal(scanB.isNewCluster, false, 'peer tab sees persisted scan before storage event and does not re-award boost/echo');
    assert.equal(scanB.isNewType, false, 'peer tab sees persisted crystal species before storage event');

    assert.equal(c.recordRoost(1), true, 'first tab sees new roost landing');
    assert.equal(c._dirty, false, 'recordRoost commits synchronously without leaving dirty state');
    assert.equal(peer.recordRoost(1), false, 'peer tab sees persisted roost before storage event and does not re-award jet refill');

    // 2. recordOrbGoal() coalesces orb stats + 'orb' milestone into 0 sync calls, then 1 getItem + 1 setItem.
    c.reset();
    gets = 0;
    sets = 0;
    c.recordOrbGoal(1, false);
    assert.equal(gets, 0);
    assert.equal(sets, 0);
    assert.equal(c.milestones.has('orb'), true);
    assert.equal(c.flush(), true);
    assert.equal(gets, 1);
    assert.equal(sets, 1);

    // 3. recordRoverLap() after a deferred mining edit coalesces pack delta + lap + 'circuit' milestone.
    c.reset();
    gets = 0;
    sets = 0;
    c.edit(() => { c.pack.ferrite = (c.pack.ferrite ?? 0) + 5; }, { defer: true });
    const sharedTimer = c._flushTimer;
    c.recordRoverLap(12.4);
    assert.equal(c._flushTimer, sharedTimer, 'deferred edit and recordRoverLap share one flush timer');
    assert.equal(gets, 0);
    assert.equal(sets, 0);
    assert.equal(c.flush(), true);
    assert.equal(gets, 1);
    assert.equal(sets, 1);
    const afterRover = JSON.parse(baseStorage.getItem('solistation-codex-v1'));
    assert.equal(afterRover.pack.ferrite, 5);
    assert.equal(afterRover.roverBestSec, 12.4);
    assert.ok(afterRover.milestones.includes('circuit'));

    // 4. 4-event progression burst (visitZone, unlockLog, unlockMilestone, markHeard).
    c.reset();
    gets = 0;
    sets = 0;
    c.visitZone('outdoors');
    const burstTimer = c._flushTimer;
    c.unlockLog('cabin1');
    c.unlockMilestone('ridge');
    c.markHeard('vespera');
    assert.equal(c._flushTimer, burstTimer, '4-event burst shares one flush timer');
    assert.equal(gets, 0);
    assert.equal(sets, 0);
    assert.equal(c.flush(), true);
    assert.equal(gets, 1);
    assert.equal(sets, 1);
    const afterBurst = JSON.parse(baseStorage.getItem('solistation-codex-v1'));
    assert.ok(afterBurst.zones.includes('outdoors'));
    assert.ok(afterBurst.logs.includes('cabin1'));
    assert.ok(afterBurst.milestones.includes('ridge'));
    assert.ok(afterBurst.heard.includes('vespera'));

    // 5. Concurrent tab writes merge cleanly with queued progression mutations + pack deltas on flush.
    const tabB = new Codex({ flushDelayMs: 400 });
    tabB.visitZone('bridge');
    tabB.unlockMilestone('drone');
    tabB.flush();

    c.edit(() => { c.pack.quartz = (c.pack.quartz ?? 0) + 8; }, { defer: true });
    c.unlockLog('cabin2');
    c.unlockMilestone('monolith');
    assert.equal(c.flush(), true);
    const merged = JSON.parse(baseStorage.getItem('solistation-codex-v1'));
    assert.ok(merged.zones.includes('bridge') && merged.milestones.includes('drone'), 'peer tab progress preserved');
    assert.ok(merged.logs.includes('cabin2') && merged.milestones.includes('monolith'), 'queued progression mutations merged');
    assert.equal(merged.pack.quartz, 8, 'queued pack delta merged');

    // 6. External reset drops queued progression mutations and never resurrects an erased expedition.
    c.visitZone('miningCamp');
    c.unlockMilestone('mining');
    tabB.reset();
    assert.equal(c.flush(), false, 'flush after external reset does not write');
    assert.equal(baseStorage.getItem('solistation-codex-v1'), null, 'erased expedition is never resurrected');
    assert.equal(c.zones.has('miningCamp'), false);
    assert.equal(c.milestones.has('mining'), false);
  } finally {
    clearStorage();
  }
}

console.log('codex OK');
