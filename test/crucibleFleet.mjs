// Crucible & Fleet expansion regression suite:
// 1. Borderlands 4 Combat Style Rank Engine (D–SSS) & Second Wind / Last Stand (src/combatFlow.js)
// 2. First-Choir Crucible Endless Roguelike Wave Gauntlet & 12 Stackable Augments (src/crucible.js)
// 3. 3D Sunken Crucible Arena Set-Piece (0 dynamic lights, launch pads, obstacles) (src/crucibleProps.js)
// 4. Post-Cap Apex Mastery Prestige (6 asymptotic stats, 3 Capstone Perks) (src/mastery.js)
// 5. Shearwater Capital Fleet Command (4 Frigates, C->S class promotion, expeditions) (src/fleetCommand.js)
// 6. Cyberpunk 8-Slice Tactical Quick-Wheel & Vector Selection (src/quickWheel.js)
// 7. 16-Relic Stepped Kestrel Trophy Gallery (Crucible Crown + Admiral Astrolabe) (src/trophies.js)
// 8. Rare-Slot Sky Run Keystone (prismLock, Expert/gate) & Zephyr Meadow (Easy/gale) + 0-Light Kit
// 9. Codex Persistence, Backup Validation & Bespoke Blaster Cues
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';
registerThreeLoader();

import assert from 'node:assert/strict';

const THREE = await import('three');
const { Codex, validateCodexBackup } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { CRUCIBLE_SITE, FRONTIER_EXCLUSIONS } = await import('../src/worldData.js');
const {
  STYLE_RANKS, STYLE_RANK_IDS, STYLE_ACTIONS, LAST_STAND_DURATIONS,
  rankForStyleScore, CombatFlow,
} = await import('../src/combatFlow.js');
const {
  CRUCIBLE_AUGMENTS, CRUCIBLE_AUGMENT_BY_ID, computeCrucibleMods, waveSpec,
  draftCrucibleAugments, computeExtractionReward, CrucibleRunner,
} = await import('../src/crucible.js');
const { CrucibleArena } = await import('../src/crucibleProps.js');
const {
  MASTERY_XP_PER_RANK, MASTERY_STATS, MASTERY_CAPSTONES,
  masteryStatBonus, computeMasteryProgress, computeMasteryMods,
  spendMasteryToken, grantMasteryXp,
} = await import('../src/mastery.js');
const {
  FRIGATE_ROSTER, FRIGATE_IDS, frigateClassForMissions,
  recruitFrigate, dispatchFrigate, tickFleetExpeditions, claimFrigateExpedition,
  recommendedSystemForFrigate,
} = await import('../src/fleetCommand.js');
const { WHEEL_SLICES, sliceIndexForVector, TacticalQuickWheel } = await import('../src/quickWheel.js');
const { TrophyPedestal, TROPHY_SPECS } = await import('../src/trophies.js');
const { COURSES, TWISTS, courseDifficulty, KEYSTONE, keystoneRideAt, keystoneRadius, Flight } = await import('../src/flight.js');
const { Raceway } = await import('../src/raceway.js');
const { CUES } = await import('../src/cues.js');

mockLocalStorage();

// --- 1. Combat Style Rank Engine & Second Wind / Last Stand ---
{
  assert.equal(STYLE_RANKS.length, 7);
  assert.deepEqual(STYLE_RANK_IDS, ['D', 'C', 'B', 'A', 'S', 'SS', 'SSS']);
  assert.equal(rankForStyleScore(0).id, 'D');
  assert.equal(rankForStyleScore(1300).id, 'SSS');
  assert.ok(Object.keys(STYLE_ACTIONS).length >= 14);

  const rankEvents = [];
  let swCount = 0;
  let bleedouts = 0;
  const cf = new CombatFlow({
    onRankChange: (e) => rankEvents.push(e),
    onSecondWind: () => { swCount++; },
    onBleedout: () => { bleedouts++; },
  });

  // Variety bonus rewards mixing actions vs repeating the same one
  const a1 = cf.addAction('execution', { isKill: true });
  const a2 = cf.addAction('parry');
  const a3 = cf.addAction('reaction');
  const a4 = cf.addAction('airKill', { isKill: true });
  assert.ok(a1.gain > 0 && a4.gain > 0);
  assert.ok(cf.rankIndex >= 2, `mixed combo climbs style ranks cleanly (rank=${cf.rank.id})`);
  assert.ok(rankEvents.some((e) => e.up));

  // Entering Last Stand & recovering via Second Wind
  assert.equal(cf.enterLastStand(), true);
  assert.equal(cf.lastStand, true);
  assert.equal(cf.lastStandMax, LAST_STAND_DURATIONS[0]);
  const sw = cf.trySecondWind('Takedown');
  assert.ok(sw && sw.shieldFrac === 0.75 && sw.overclockSec === 3.5);
  assert.equal(cf.lastStand, false);
  assert.equal(swCount, 1);

  // Consecutive down shortens bleedout window & letting timer expire triggers bleedout
  assert.equal(cf.enterLastStand(), true);
  assert.equal(cf.lastStandMax, LAST_STAND_DURATIONS[1]);
  let sawBeat = false;
  for (let i = 0; i < 80 && cf.lastStand; i++) {
    const snap = cf.update(0.1);
    if (snap.heartbeat) sawBeat = true;
  }
  assert.equal(sawBeat, true, 'Last Stand triggers rhythmic heartbeat cues');
  assert.equal(cf.lastStand, false);
  assert.equal(bleedouts, 1);
}

// --- 2. First-Choir Crucible Endless Wave Gauntlet & 12 Stackable Augments ---
{
  assert.equal(CRUCIBLE_AUGMENTS.length, 12);
  assert.equal(Object.keys(CRUCIBLE_AUGMENT_BY_ID).length, 12);

  const w3 = waveSpec(3);
  assert.equal(w3.bossWave, true);
  assert.ok(w3.hpMul > waveSpec(1).hpMul);

  const draft = draftCrucibleAugments(42, []);
  assert.equal(draft.length, 3);
  assert.equal(new Set(draft.map((a) => a.id)).size, 3);

  const mods = computeCrucibleMods(['chain_rounds', 'vampiric_siphon', 'aegis_deflector']);
  assert.ok(mods.dmgMul > 1.2 && mods.shieldOnKill === 16 && mods.incomingMul < 0.85);

  let clearedWaves = 0;
  let extracted = null;
  const runner = new CrucibleRunner({
    onWaveClear: ({ wavesCleared }) => { clearedWaves = wavesCleared; },
    onExtract: (res) => { extracted = res; },
  });
  const s1 = runner.start({ seed: 7 });
  assert.equal(runner.active, true);
  assert.equal(runner.phase, 'wave');
  for (let i = 0; i < s1.raiders; i++) runner.recordKill(1);
  assert.equal(clearedWaves, 1);
  assert.equal(runner.phase, 'augment');
  assert.equal(runner.draft.length, 3);

  const pickRes = runner.chooseAugment(0);
  assert.ok(pickRes && runner.wave === 2 && runner.phase === 'wave');
  assert.equal(runner.picked.length, 1);

  for (let i = 0; i < pickRes.nextSpec.raiders; i++) runner.recordKill(1);
  const pick2 = runner.chooseAugment(1);
  for (let i = 0; i < pick2.nextSpec.raiders; i++) runner.recordKill(1);
  assert.equal(runner.wavesCleared, 3);

  const ex = runner.extract();
  assert.ok(ex && extracted && ex.wavesCleared === 3);
  assert.equal(ex.reward.anointmentRarity, 'overclocked');
  assert.ok(ex.reward.sungold > 30 && ex.reward.core >= 2);
  assert.equal(runner.active, false);

  const w6Reward = computeExtractionReward(6, ['precision_cascade']);
  assert.equal(w6Reward.anointmentRarity, 'apex');
}

// --- 3. 3D Sunken Crucible Arena Set-Piece (0 Dynamic Lights & Southern Basin Clear) ---
{
  assert.ok(CRUCIBLE_SITE.z > 150, 'Crucible sits cleanly in Serath Southern Basin');
  const excl = FRONTIER_EXCLUSIONS.find((e) => e.name === CRUCIBLE_SITE.id);
  assert.ok(excl && excl.scatter === 0, 'Crucible exclusion uses scatter: 0 to preserve crystal save indices');

  const scene = new THREE.Scene();
  let launched = 0;
  const arena = new CrucibleArena(scene, {
    ground: () => -1.5,
    onLaunch: () => { launched++; },
  });
  let lights = 0;
  arena.root.traverse((o) => { if (o.isLight) lights++; });
  assert.equal(lights, 0, 'CrucibleArena adds 0 dynamic lights');
  assert.equal(arena.launchPads.length, 2);
  assert.ok(arena.obstacles.length >= 13);
  assert.equal(arena.spawnPoints(5, 2).length, 5);

  const fakeControls = { mode: 'walk', vel: new THREE.Vector3(), grounded: true };
  arena.update(0.05, 1.0, {
    visible: true,
    crucibleState: { active: true, bossWave: true },
    playerPos: arena.launchPads[0].worldPos.clone(),
    controls: fakeControls,
  });
  assert.equal(launched, 1, 'rim launch pad flings player skyward');
  assert.ok(fakeControls.vel.y >= 17);
  arena.dispose();
}

// --- 4. Post-Cap Apex Mastery Prestige ---
{
  assert.equal(MASTERY_STATS.length, 6);
  assert.equal(MASTERY_CAPSTONES.length, 3);
  assert.ok(masteryStatBonus('weapon', 5) > masteryStatBonus('weapon', 1));
  assert.ok(masteryStatBonus('weapon', 100) <= 0.30);

  const codex = new Codex({ persist: false, listen: false });
  const xpRes = grantMasteryXp(codex, MASTERY_XP_PER_RANK * 10);
  assert.equal(xpRes.rank, 10);
  assert.equal(xpRes.rankedUp, true);
  const prog = computeMasteryProgress(codex);
  assert.equal(prog.tokens, 10);
  assert.equal(prog.capstones.length, 3, 'Rank 10 unlocks all 3 Capstone Perks');

  assert.equal(spendMasteryToken(codex, 'weapon'), true);
  assert.equal(spendMasteryToken(codex, 'shield'), true);
  const mods = computeMasteryMods(codex);
  assert.ok(mods.dmgMul > 1.0 && mods.shieldMul > 1.0);
  assert.equal(mods.overkill, true);
  assert.equal(mods.momentum, true);
  assert.equal(mods.apexSingularity, true);
}

// --- 5. Shearwater Capital Fleet Command ---
{
  assert.equal(FRIGATE_ROSTER.length, 4);
  assert.equal(FRIGATE_IDS.length, 4);
  assert.equal(frigateClassForMissions(0), 'C');
  assert.equal(frigateClassForMissions(1), 'B');
  assert.equal(frigateClassForMissions(3), 'A');
  assert.equal(frigateClassForMissions(6), 'S');

  const codex = new Codex({ persist: false, listen: false });
  const pack = new Pack(codex);
  pack.add('sungold', 35);
  pack.add('beryl', 30);

  const rec = recruitFrigate(codex, pack, 'meridian');
  assert.equal(rec.ok, true);
  assert.ok(codex.fleet.owned.includes('meridian'));

  const targetSys = recommendedSystemForFrigate('meridian', codex.visitedSystems);
  assert.ok(targetSys && targetSys.id !== 'solis-iv');
  const disp = dispatchFrigate(codex, 'meridian', targetSys.id);
  assert.equal(disp.ok, true);

  // Tick expedition to completion
  let returned = [];
  for (let i = 0; i < 70; i++) {
    returned.push(...tickFleetExpeditions(codex, 1.0));
  }
  assert.deepEqual(returned, ['meridian']);

  const claimed = claimFrigateExpedition(codex, pack, 'meridian');
  assert.equal(claimed.ok, true);
  assert.equal(claimed.promoted, 'B', 'First completed mission promotes frigate C -> B');
  assert.ok(claimed.log.length === 3 && claimed.reward.sungold > 0 && claimed.reward.masteryXp > 0);
}

// --- 6. Cyberpunk 8-Slice Tactical Quick-Wheel ---
{
  assert.equal(WHEEL_SLICES.length, 8);
  assert.equal(sliceIndexForVector(0, 0), -1, 'center deadzone returns -1');
  assert.equal(sliceIndexForVector(0, -1), 0, 'north vector selects slice 0');
  assert.equal(sliceIndexForVector(1, 0), 2, 'east vector selects slice 2');
  assert.equal(sliceIndexForVector(0, 1), 4, 'south vector selects slice 4');
  assert.equal(sliceIndexForVector(-1, 0), 6, 'west vector selects slice 6');

  let picked = null;
  const qw = new TacticalQuickWheel(null, { onSelect: (s) => { picked = s; } });
  assert.equal(qw.show(), true);
  assert.equal(qw.open, true);
  assert.equal(qw.handleKey('Digit4'), true);
  assert.equal(qw.open, false);
  assert.equal(picked?.id, 'ordnance');
}

// --- 7. 16-Relic Stepped Kestrel Trophy Gallery ---
{
  assert.equal(TROPHY_SPECS.length, 16);
  const codex = new Codex({ persist: false, listen: false });
  codex.recordCrucibleRun(3);
  codex.fleet.completedCount = 3;
  const pedestal = new TrophyPedestal(new THREE.Scene());
  pedestal.sync(codex);
  assert.equal(pedestal.slots.length, 16);
  assert.ok(pedestal.slots.find((s) => s.id === 'crucible')?.unlocked, '15th Crucible Crown relic lights up');
  assert.ok(pedestal.slots.find((s) => s.id === 'fleet')?.unlocked, '16th Admiral Astrolabe relic lights up');

  const front = pedestal.slots.filter((s) => s.lz < 0);
  const rear = pedestal.slots.filter((s) => s.lz > 0);
  assert.equal(front.length, 8);
  assert.equal(rear.length, 8);
  for (const row of [front, rear]) {
    for (let i = 1; i < row.length; i++) {
      assert.ok(Math.abs(row[i].lx - row[i - 1].lx) > 0.28, '16-relic sockets have zero physical overlap');
    }
  }
}

// --- 8. Rare-Slot Sky Run Keystone (prismLock, Expert/gate) & Zephyr Meadow (Easy/gale) ---
{
  assert.equal(TWISTS.prismLock.group, 'gate');
  assert.ok(TWISTS.prismLock.tip.length <= 65);
  const zephIdx = COURSES.findIndex((c) => c.name === 'Zephyr Meadow');
  const valkIdx = COURSES.findIndex((c) => c.twist === 'prismLock');
  assert.ok(zephIdx >= 0 && valkIdx >= 0);
  assert.equal(courseDifficulty(COURSES[zephIdx]).tier, 0, 'Zephyr Meadow fills 0-count Easy gale slot');
  assert.equal(courseDifficulty(COURSES[valkIdx]).tier, 3, 'Valkyrie Spire fills rare Expert gate-group slot');
  assert.ok(keystoneRideAt(1) > keystoneRideAt(0));
  assert.ok(keystoneRadius(COURSES[valkIdx], 1) > keystoneRadius(COURSES[valkIdx], 0));

  const fl = new Flight(valkIdx);
  const r0 = fl.liveRadius(fl.gates[0], 0);
  for (let i = 0; i < 30; i++) fl.step(1 / 60, 0, 0, false);
  assert.ok(fl.keystone > 0, 'holding centerline approach charges Keystone lock');
  assert.ok(fl.liveRadius(fl.gates[0], fl.elapsed) > r0, 'Keystone lock widens live gate radius');
  assert.ok(KEYSTONE.maxScale > KEYSTONE.minScale);

  const rw = new Raceway(new THREE.Scene());
  rw.setCourse(valkIdx, COURSES[valkIdx].look.canyon, TWISTS.prismLock.kit);
  assert.equal(rw.blocks.length, 3);
  let lights = 0;
  rw.root.traverse((o) => { if (o.isLight) lights++; });
  assert.equal(lights, 0, 'Keystones scenery kit adds 0 dynamic lights');
}

// --- 9. Codex Backup Validation & New Audio Cues ---
{
  const payload = {
    mastery: { xp: 850, stats: { weapon: 1, shield: 1, haste: 0, crit: 0, yield: 0, tempo: 0 } },
    fleet: { owned: ['meridian'], missions: { meridian: 2 }, active: [], completedCount: 2 },
    crucible: { bestWave: 4, totalWaves: 7, clears: 2 },
    styleBest: { rank: 'SS', score: 980 },
    secondWinds: 3,
  };
  const v = validateCodexBackup(payload);
  assert.equal(v.ok, true);
  assert.equal(v.hasProgress, true);

  for (const cueName of [
    'styleRankUp', 'styleMax', 'lastStandEnter', 'lastStandBeat', 'secondWind',
    'crucibleHorn', 'crucibleWaveClear', 'crucibleAugment', 'crucibleVictory',
    'fleetDispatch', 'fleetComplete', 'masteryLevelUp', 'wheelOpen', 'wheelSelect',
  ]) {
    assert.equal(typeof CUES[cueName], 'function', `new audio cue ${cueName} registered`);
  }
}

console.log('crucibleFleet: combat style rank + second wind, 12-augment crucible + 0-light arena, apex mastery, capital fleet command, tactical quick-wheel, 16-relic pedestal & sky run keystone/zephyr passed');
