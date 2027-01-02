// Unit tests for Live Spatial Field Dispatch Calls (src/dispatches.js) and
// BountyBoard streak / Pilot XP / waypoint pin integration.
import assert from 'node:assert/strict';
import { FieldDispatchSystem, DISPATCH_ARCHETYPES, isDispatchSuppressed } from '../src/dispatches.js';
import { BountyBoard, bountyStreakMultiplier, readBounties } from '../src/bounties.js';
import { computePilotProgress } from '../src/skills.js';

function makeHarness() {
  const codex = {
    bounties: readBounties(),
    crystals: new Set(),
    scannedBio: new Set(),
    caches: new Set(),
    milestones: new Set(),
    logs: new Set(),
    zones: new Set(),
    gear: new Set(),
    upgrades: new Set(),
    gates: new Set(),
    hullNodes: new Set(),
    songs: new Set(),
    fieldSurveys: new Set(),
    dispatches: new Set(),
    clearedSectors: new Set(),
    phaseRifts: new Set(),
    skills: new Set(),
    pinnedWaypoint: 'lm:spire',
    edit(fn) { return fn(); },
    onChange() {},
  };
  const bag = {};
  const pack = {
    add(item, qty) {
      bag[item] = (bag[item] || 0) + qty;
      return qty;
    },
    bag,
  };
  const boardCompletions = [];
  const bountyBoard = new BountyBoard(codex, pack, {
    onComplete: (d) => boardCompletions.push(d),
  });
  const events = { offered: [], started: [], progress: [], completed: [], failed: [], shieldDrained: 0, restored: [] };
  const dispatches = new FieldDispatchSystem({
    bountyBoard,
    offerInterval: 20,
    offerTtl: 15,
    onOffer: (j) => events.offered.push(j),
    onStart: (j) => events.started.push(j),
    onProgress: (p) => events.progress.push(p),
    onComplete: (c) => events.completed.push(c),
    onFail: (f) => events.failed.push(f),
    onShieldDrain: (amt) => { events.shieldDrained += amt; },
    onWaypointRestore: (prev) => {
      events.restored.push(prev);
      codex.pinnedWaypoint = prev;
    },
  });
  return { codex, pack, bountyBoard, boardCompletions, dispatches, events };
}

// 1. Suppression gates: periodic roaming offers never interrupt cutscenes,
// active Operations, active raids, cryo intro, Sky Run, modals, orbit, or speedruns.
{
  const { dispatches, events } = makeHarness();
  const suppressors = [
    { inCutscene: true },
    { activeOperation: true },
    { activeRaid: true },
    { cryoIntro: true },
    { skyRun: true },
    { modalOpen: true },
    { speedrun: true },
    { inSpace: true },
  ];
  for (const flag of suppressors) {
    assert.equal(isDispatchSuppressed(flag), true, `suppressor recognized: ${Object.keys(flag)[0]}`);
    dispatches.offerCooldown = 0.5;
    dispatches.update(2.0, { outdoors: true, playerPos: { x: 0, z: -40 }, ...flag });
    assert.equal(dispatches.status, 'idle', `periodic offer blocked by ${Object.keys(flag)[0]}`);
  }
  assert.equal(events.offered.length, 0);

  // Indoors also blocks periodic roaming offers.
  dispatches.offerCooldown = 0.5;
  dispatches.update(2.0, { outdoors: false, playerPos: { x: 0, z: 0 } });
  assert.equal(dispatches.status, 'idle', 'periodic offer blocked indoors');

  // Roaming outdoors cleanly triggers an offer, and a suppressor dismisses it silently.
  dispatches.offerCooldown = 0.5;
  dispatches.update(1.0, { outdoors: true, playerPos: { x: 0, z: -40 } });
  assert.equal(dispatches.status, 'offered');
  assert.equal(events.offered.length, 1);
  dispatches.update(0.1, { outdoors: true, activeRaid: true, playerPos: { x: 0, z: -40 } });
  assert.equal(dispatches.status, 'idle', 'pending offer dismissed when raid begins');

  // Hard suppressors also block on-demand terminal requests.
  assert.equal(dispatches.requestDispatch({ ctx: { speedrun: true } }).ok, false, 'speedrun blocks on-demand dispatch');
  assert.equal(dispatches.requestDispatch({ ctx: { cryoIntro: true } }).ok, false, 'cryoIntro blocks on-demand dispatch');
}

// 2. Archetype 1: Herd / Drone Escort — movement, hazard spawn/clear, completion & failure.
{
  const { codex, pack, dispatches, events } = makeHarness();
  const passiveBefore = codex.bounties.active.map((a) => a.id);
  const xpBefore = computePilotProgress(codex).xp;

  const req = dispatches.requestDispatch({ archetype: 'escort', currentWaypoint: codex.pinnedWaypoint, anchor: { x: -4, z: -33 } });
  assert.equal(req.ok, true);
  assert.equal(dispatches.status, 'active');
  assert.equal(dispatches.active.archetype, 'escort');
  assert.ok(dispatches.activeWaypoint(), 'active waypoint exposed for escort');

  // Follow escort until both hazards trigger, clear each hazard, and finish route.
  let hazardsCleared = 0;
  for (let i = 0; i < 600 && dispatches.status === 'active'; i++) {
    const job = dispatches.active;
    const hz = job.hazards.find((h) => h.active && !h.cleared);
    if (hz) {
      const c = dispatches.clearHazardNear(hz.pos, 10);
      assert.equal(c.cleared, true, 'clearHazardNear clears active escort hazard');
      hazardsCleared += 1;
    }
    dispatches.update(0.25, { outdoors: true, playerPos: { x: job.escortPos.x, z: job.escortPos.z } });
  }
  assert.equal(hazardsCleared, 2, 'both escort hazards spawned and cleared');
  assert.equal(dispatches.status, 'idle', 'escort completes cleanly');
  assert.equal(events.completed.length, 1);
  assert.ok(events.completed[0].radioLine.includes('PIP-1'), 'PIP-1 radio confirmation emitted');
  assert.equal(codex.pinnedWaypoint, 'lm:spire', 'previous waypoint pin restored after completion');
  assert.equal(codex.bounties.streak, 1, 'BountyBoard streak incremented');
  assert.deepEqual(codex.bounties.active.map((a) => a.id), passiveBefore, 'passive bounty slots untouched');
  assert.ok((pack.bag.sungold || 0) > 0 && (pack.bag.ferrite || 0) > 0 && (pack.bag.core || 0) > 0, 'cargo rewards paid');
  assert.ok(computePilotProgress(codex).xp > xpBefore, 'Pilot XP awarded');

  // Escort failure when hazard is left uncleared until integrity reaches 0.
  codex.pinnedWaypoint = 'song:strider';
  dispatches.requestDispatch({ archetype: 'escort', currentWaypoint: codex.pinnedWaypoint });
  for (let i = 0; i < 500 && dispatches.status === 'active'; i++) {
    dispatches.update(0.25, { outdoors: true, playerPos: { x: dispatches.active.escortPos.x, z: dispatches.active.escortPos.z } });
  }
  assert.equal(dispatches.status, 'idle');
  assert.equal(events.failed.length, 1);
  assert.equal(codex.pinnedWaypoint, 'song:strider', 'waypoint restored on escort failure');
}

// 3. Archetype 2: Timed Cryo-Core Courier — >50% intact bonus, <=50% standard, and 0% failure.
{
  const { codex, dispatches, events } = makeHarness();

  // Fast delivery (>50% intact)
  dispatches.requestDispatch({ archetype: 'courier', currentWaypoint: 'lm:lagoon' });
  const origin = dispatches.active.origin;
  const dest = dispatches.active.destination;
  dispatches.update(0.5, { outdoors: true, playerPos: origin });
  assert.equal(dispatches.active.phase, 'deliver', 'courier transitions to deliver on pickup');
  dispatches.update(5.0, { outdoors: true, playerPos: { x: (origin.x + dest.x) / 2, z: (origin.z + dest.z) / 2 } });
  assert.ok(dispatches.active.stability > 50 && dispatches.active.stability < 100, 'sample thermally decays');
  dispatches.update(0.5, { outdoors: true, playerPos: dest });
  assert.equal(dispatches.status, 'idle');
  const fastDone = events.completed.at(-1);
  assert.equal(fastDone.meta.intactBonus, true, 'fast delivery earns >50% intact bonus');
  assert.ok((fastDone.reward.core || 0) >= 1, 'intact bonus awards Core');

  // Slow delivery (<=50% stability, still > 0%)
  dispatches.requestDispatch({ archetype: 'courier', currentWaypoint: 'lm:lagoon' });
  const origin2 = dispatches.active.origin;
  const dest2 = dispatches.active.destination;
  dispatches.update(0.5, { outdoors: true, playerPos: origin2 });
  // Decay down to ~30% stability (1.8%/s * 38s = 68.4% lost -> ~31.6%)
  dispatches.update(38.0, { outdoors: true, playerPos: origin2 });
  assert.ok(dispatches.active.stability > 0 && dispatches.active.stability <= 50);
  dispatches.update(0.5, { outdoors: true, playerPos: dest2 });
  const slowDone = events.completed.at(-1);
  assert.equal(slowDone.meta.intactBonus, false, 'slow delivery does not earn intact bonus');
  assert.ok(fastDone.pilotXp > 0 && slowDone.pilotXp > 0);
  assert.equal(codex.bounties.streak, 2, 'streak escalates across dispatches');

  // Thermal failure (stability hits 0%)
  dispatches.requestDispatch({ archetype: 'courier', currentWaypoint: 'lm:spire' });
  dispatches.update(0.5, { outdoors: true, playerPos: dispatches.active.origin });
  dispatches.update(80.0, { outdoors: true, playerPos: dispatches.active.origin });
  assert.equal(dispatches.status, 'idle');
  assert.equal(events.failed.length, 1);
  assert.equal(codex.pinnedWaypoint, 'lm:spire', 'waypoint restored on thermal failure');
}

// 4. Archetype 3: Erratic Relic Triage — Stabilize (shield drain + higher XP/Core) vs Dismantle (Sungold/Beryl).
{
  const hStab = makeHarness();
  const xpStab0 = computePilotProgress(hStab.codex).xp;
  hStab.dispatches.requestDispatch({ archetype: 'triage', currentWaypoint: 'lm:arches' });
  const targetS = hStab.dispatches.active.target;
  hStab.dispatches.update(0.5, { outdoors: true, playerPos: targetS });
  assert.equal(hStab.dispatches.active.phase, 'choice');
  assert.equal(hStab.dispatches.hudSummary().choiceReady, true);
  assert.equal(hStab.dispatches.chooseTriage('stabilize').ok, true);
  for (let i = 0; i < 20 && hStab.dispatches.status === 'active'; i++) {
    hStab.dispatches.update(0.25, { outdoors: true, playerPos: targetS });
  }
  assert.equal(hStab.dispatches.status, 'idle');
  const xpStabGain = computePilotProgress(hStab.codex).xp - xpStab0;
  assert.ok(Math.abs(hStab.events.shieldDrained - 25) < 0.01, `Stabilize drains 25 shield (got ${hStab.events.shieldDrained})`);
  assert.ok((hStab.pack.bag.core || 0) >= 2, 'Stabilize awards Cores');
  assert.equal(hStab.codex.pinnedWaypoint, 'lm:arches', 'Stabilize restores waypoint');

  const hDis = makeHarness();
  const xpDis0 = computePilotProgress(hDis.codex).xp;
  hDis.dispatches.requestDispatch({ archetype: 'triage', currentWaypoint: 'lm:arches' });
  const targetD = hDis.dispatches.active.target;
  hDis.dispatches.update(0.5, { outdoors: true, playerPos: targetD });
  assert.equal(hDis.dispatches.chooseTriage('dismantle').ok, true);
  for (let i = 0; i < 10 && hDis.dispatches.status === 'active'; i++) {
    hDis.dispatches.update(0.25, { outdoors: true, playerPos: targetD });
  }
  assert.equal(hDis.dispatches.status, 'idle');
  const xpDisGain = computePilotProgress(hDis.codex).xp - xpDis0;
  assert.equal(hDis.events.shieldDrained, 0, 'Dismantle drains zero shield');
  assert.ok((hDis.pack.bag.sungold || 0) >= 34 && (hDis.pack.bag.beryl || 0) >= 28, 'Dismantle awards Sungold & Beryl');
  assert.ok(xpStabGain > xpDisGain, `Stabilize grants higher Pilot XP (${xpStabGain} > ${xpDisGain})`);
}

// 5. Streak multiplier scaling across 5 consecutive dispatches without duplicating passive slots.
{
  const { codex, dispatches, events } = makeHarness();
  const passiveIds = codex.bounties.active.map((a) => a.id);
  for (let k = 0; k < 5; k++) {
    const archetype = DISPATCH_ARCHETYPES[k % DISPATCH_ARCHETYPES.length];
    dispatches.requestDispatch({ archetype, currentWaypoint: 'outpost' });
    if (archetype === 'triage') {
      const target = dispatches.active.target;
      dispatches.update(0.2, { outdoors: true, playerPos: target });
      dispatches.chooseTriage('dismantle');
      dispatches.update(2.0, { outdoors: true, playerPos: target });
    } else if (archetype === 'courier') {
      dispatches.update(0.2, { outdoors: true, playerPos: dispatches.active.origin });
      dispatches.update(0.2, { outdoors: true, playerPos: dispatches.active.destination });
    } else {
      for (let i = 0; i < 600 && dispatches.status === 'active'; i++) {
        const hz = dispatches.active.hazards.find((h) => h.active && !h.cleared);
        if (hz) dispatches.clearHazardNear(hz.pos, 10);
        dispatches.update(0.25, { outdoors: true, playerPos: dispatches.active.escortPos });
      }
    }
    assert.equal(events.completed[k].multiplier, bountyStreakMultiplier(k));
  }
  assert.equal(codex.bounties.streak, 5);
  assert.equal(codex.bounties.completedCount, 5);
  assert.equal(codex.bounties.active.length, 3);
  assert.deepEqual(codex.bounties.active.map((a) => a.id), passiveIds, 'passive bounty slots never duplicated');
}

console.log('dispatches tests passed');
