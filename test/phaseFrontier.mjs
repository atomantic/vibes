// Pure-Node test suite for Phase Frontier AAA systems:
// - Borderlands 4 / Cyberpunk 2077 Exo-Suit Action Skills (Solar Supernova Aegis break + reactions + shield restore, Chrono Overdrive time-dilation + zero-heat + crit bonus, Choir Singularity Well vortex pull + Void/Arc pulses + RAM siphon)
// - Split-Fiction Harmonic Phase Rifts (3 frontier portals, 5-shard Split-Polarity trial, Phase Overdrive lift, harmonization persistence, 7th Kestrel Trophy Relic, Phase Resonance combat buff)
// - Frontier Bounties & Dynamic Contract Board (12 cross-realm contracts, 3 active slots, streak multipliers 1.0x->2.0x, Field Pack payouts, reroll, Codex XP & backup validation)
// - Starship Harmonic EMP Nova (shield strip, Raider jam, bolt clear, deep-space mine detonation, Slipstream Ring cooldown refund) & uPhase shader uniform
// - Sky Run Polarity twist, rifts scenery kit, and Prism Rift course
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { ActionSkillSystem, ACTION_SKILLS, ACTION_SKILL_IDS, ACTION_CHARGE_MAX } = await import('../src/actionSkills.js');
const { PhaseRiftSystem, PHASE_RIFT_SITES, RIFT_REWARD } = await import('../src/phaseRifts.js');
const { BountyBoard, BOUNTY_SPECS, bountyStreakMultiplier, scaleBountyReward } = await import('../src/bounties.js');
const { Codex, validateCodexBackup } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { packPage } = await import('../src/packView.js');
const { computePilotProgress } = await import('../src/skills.js');
const { TrophyPedestal, TROPHY_SPECS } = await import('../src/trophies.js');
const { Wardens } = await import('../src/wardens.js');
const { FrontierEncounters } = await import('../src/encounters.js');
const { VisorScanner } = await import('../src/visorScan.js');
const { BreachDeck } = await import('../src/breach.js');
const { SpaceMiner } = await import('../src/spaceMining.js');
const { DeepSpace } = await import('../src/deepSpace.js');
const { STAR_SYSTEMS } = await import('../src/worldData.js');
const { Flight, COURSES, TWISTS, POLARITY, polarityAt } = await import('../src/flight.js');
const { Raceway } = await import('../src/raceway.js');
const { CUES } = await import('../src/cues.js');

const v = (...args) => new THREE.Vector3(...args);
const makeMats = () => {
  const m = () => new THREE.MeshBasicMaterial();
  return {
    shipHullDark: m(), rust: m(), suitWhite: m(), screenBody: m(), dark: m(),
    shipTeal: m(), hullDark: m(), crystalCyan: m(), crystal: m(), hull: m(),
    wall2: m(), frame: m(), sungold: m(), rock: m(), ground: m(), panelDark: m(), ledge: m(),
  };
};

// 1. Exo-Suit Action Skills (Solar Supernova, Chrono Overdrive, Choir Singularity Well)
{
  const scene = new THREE.Scene();
  const mats = makeMats();
  const codex = new Codex({ persist: false });
  const pack = new Pack(codex);
  const wardens = new Wardens(scene, { mats, surfaceAt: () => 0, on: {} });
  const encounters = new FrontierEncounters(scene, { ground: () => 0, pack });
  const visor = new VisorScanner({ codex, pack });
  const deck = new BreachDeck();
  const skills = new ActionSkillSystem(scene, { selected: 'supernova' });

  assert.equal(ACTION_SKILL_IDS.length, 3, '3 selectable Exo-Suit Action Skills');
  assert.equal(skills.ready, true, 'Action Skill starts charged on fresh deploy');

  // 1a. Solar Supernova: breaks Sovereign Overlord Aegis, triggers elemental reaction, restores +50% Shield
  const boss = wardens.members.find((w) => w.boss);
  boss.pos.set(6, 2, 0);
  boss.hp = boss.maxHp = 600;
  boss.charge = 0.8;
  boss.cryoT = 4.0;
  let rxCount = 0;
  const mockGear = {
    shield: 40,
    shieldMax: 100,
    heat: 0.8,
    jammed: true,
    _overclockT: 0,
    _overclockMax: 3.5,
    triggerBreachReaction: (_t, el) => {
      if (el === 'solar') { rxCount++; return 'thermal'; }
      return null;
    },
  };
  const snRes = skills.activate({
    playerPos: v(0, 0, 0),
    gear: mockGear,
    wardens,
    encounters,
    visorScanner: visor,
  });
  assert.equal(snRes.ok, true, 'Solar Supernova activates cleanly');
  assert.equal(snRes.aegisBroken, true, 'Solar Supernova breaks Sovereign Aegis shields');
  assert.ok(snRes.hits >= 1 && rxCount >= 1, 'Solar Supernova damages hostiles & triggers Solar elemental reaction');
  assert.equal(mockGear.shield, 90, 'Solar Supernova restores +50% max Suit Shield');
  assert.equal(mockGear.heat, 0, 'Solar Supernova vents blaster heat');
  assert.equal(skills.charge, 0, 'Activating consumes charge');
  assert.equal(skills.activate({ playerPos: v(0, 0, 0) }).reason, 'charging', 'Cannot re-activate while charging');

  // Step shockwave animation to completion
  for (let i = 0; i < 60; i++) skills.update(1 / 30, i / 30, { outdoors: true });
  assert.equal(skills.novaOuter.visible, false, 'Supernova rings hide cleanly after completion');

  // 1b. Chrono Overdrive: time-dilation (0.38x), zero-heat, +50% crit, +20% speed, dash & jet refill
  skills.select('sandevistan');
  skills.addCharge(ACTION_CHARGE_MAX);
  const mockControls = { dashCharges: 0, dashMax: 3, jetFuel: 0.2 };
  const chRes = skills.activate({ playerPos: v(0, 0, 0), controls: mockControls, gear: mockGear });
  assert.equal(chRes.ok, true, 'Chrono Overdrive activates cleanly');
  assert.equal(skills.chronoActive, true);
  assert.equal(skills.activeTimeScale, 0.38, 'Chrono Overdrive slows hostile time scale to 0.38x');
  assert.equal(skills.zeroHeat, true, 'Chrono Overdrive enables zero-heat blaster fire');
  assert.equal(skills.critBonus, 0.5, 'Chrono Overdrive grants +50% weakpoint crit bonus');
  assert.equal(skills.speedBonus, 1.2, 'Chrono Overdrive grants +20% movement speed');
  assert.equal(mockControls.dashCharges, 3, 'Chrono Overdrive immediately refills Dash charges');
  assert.equal(mockControls.jetFuel, 1, 'Chrono Overdrive immediately refills Jetpack fuel');
  skills.update(7.0, 7.0, { outdoors: true });
  assert.equal(skills.chronoActive, false, 'Chrono Overdrive expires cleanly');

  // 1c. Choir Singularity Well: pulls Raiders inward, pulses Void/Arc, auto-tags, siphons RAM & Shield
  skills.select('singularity');
  skills.addCharge(ACTION_CHARGE_MAX);
  deck.ram = 20;
  mockGear.shield = 50;
  const f0 = { id: 'r0', type: 'jackal', dead: false, hp: 100, maxHp: 100, pos: v(10, 0, -12), charge: 0.6 };
  encounters.foes.push(f0);
  const sgRes = skills.activate({
    playerPos: v(0, 0, 0),
    aimDir: v(0, 0, -1),
    ground: () => 0,
    breachDeck: deck,
  });
  assert.equal(sgRes.ok, true, 'Choir Singularity Well spawns ahead of player');
  assert.ok(deck.ram >= 65, 'Singularity Well immediately grants +45 Suit RAM');
  const distBefore = f0.pos.distanceTo(skills.well.pos);
  skills.update(0.2, 0.2, {
    outdoors: true,
    gear: mockGear,
    wardens,
    encounters,
    visorScanner: visor,
    breachDeck: deck,
  });
  const distAfter = f0.pos.distanceTo(skills.well.pos);
  assert.ok(distAfter < distBefore, `Singularity Well pulls Raiders inward (${distBefore.toFixed(2)} -> ${distAfter.toFixed(2)})`);
  assert.equal(visor.isTagged(f0), true, 'Singularity pulse auto-tags caught hostiles');
  assert.ok(mockGear.shield > 50, 'Singularity pulse siphons Suit Shield per caught foe');
  skills.dispose();
}

// 2. Split-Fiction Harmonic Phase Rifts + 7th Kestrel Trophy Relic + Codex Persistence
{
  const scene = new THREE.Scene();
  const mats = makeMats();
  const rifts = new PhaseRiftSystem(scene, { mats, ground: () => 0 });
  assert.equal(rifts.rifts.length, 3, '3 Harmonic Phase Rift portals built on Serath');
  assert.equal(PHASE_RIFT_SITES.length, 3);
  assert.equal(rifts.harmonizedCount, 0);

  const run = rifts.startTrial('rift-solar');
  assert.ok(run && run.shards.length === 5, 'Starting a Phase Rift spawns 5 Split-Polarity shards');
  assert.equal(rifts.trialActive, true);

  let shardCount = 0;
  let completed = null;
  // Walk/fly through each of the 5 shards
  for (let i = 0; i < run.shards.length; i++) {
    const sh = run.shards[i];
    rifts.update(0.25, i * 0.25, {
      visible: true,
      playerPos: sh.pos.clone(),
      onShard: () => { shardCount++; },
      onComplete: (ev) => { completed = ev; },
    });
  }
  assert.equal(shardCount, 5, 'All 5 Split-Polarity shards collected cleanly');
  assert.ok(completed && completed.firstTime === true, 'Collecting 5/5 shards completes and harmonizes the Phase Rift');
  assert.deepEqual(completed.reward, RIFT_REWARD);
  assert.equal(rifts.trialActive, false, 'Trial clears after completion');
  assert.equal(rifts.resonanceActive, true, '12s Phase Resonance combat buff activates on completion');
  assert.ok(rifts.phaseFx > 0, 'Phase optical FX intensity rises during/after Rift Run');
  assert.equal(rifts.harmonizedCount, 1);

  // Verify Codex persistence, Pilot XP, and 7th Kestrel Trophy Pedestal Relic ("Phase Prism")
  const codex = new Codex({ persist: false });
  const xpBefore = computePilotProgress(codex).xp;
  assert.equal(codex.harmonizeRift('rift-solar'), true);
  assert.equal(codex.harmonizeRift('rift-solar'), false, 'Idempotent harmonization');
  codex.setActionSkill('singularity');
  const xpAfter = computePilotProgress(codex).xp;
  assert.equal(xpAfter - xpBefore, 110, 'Harmonizing a Phase Rift grants +110 Pilot XP');

  const ped = new TrophyPedestal(scene, { mats });
  assert.equal(TROPHY_SPECS.length, 18, 'Kestrel Trophy Pedestal hosts 18 Expedition Relics including Phase Prism, Astral Spire, Rail Crest, Aether Crown, Choir Key, Glimmer Crest, Titan Crest, Dreadnought Core, Crucible Crown, Admiral Astrolabe, Convoy Crest & Equinox Prism');
  assert.equal(ped.sync(codex), 1, 'Phase Prism Relic lights up on Kestrel Pedestal after harmonizing a Rift');
  assert.match(ped.summary(), /Phase Prism/);

  // PackView Deploy tab shows Action Skill selector alongside PIP-1 Wingman
  const pack = new Pack(codex);
  const html = packPage(pack, 'tech', null, {});
  assert.match(html, /data-action-skill="singularity"[^>]*aria-pressed="true"/, 'Field Pack Deploy tab reflects selected Action Skill');
}

// 3. Frontier Bounties & Dynamic Contract Board (progress, streak multiplier, reroll, Codex backup)
{
  const codex = new Codex({ persist: false });
  const pack = new Pack(codex);
  const completedList = [];
  const board = new BountyBoard(codex, pack, { onComplete: (d) => completedList.push(d) });

  assert.equal(BOUNTY_SPECS.length, 12, '12 rotating Frontier Contracts defined');
  assert.equal(board.activeContracts.length, 3, '3 active contracts always live (combat, mobility, frontier)');
  assert.equal(bountyStreakMultiplier(0), 1.0);
  assert.equal(bountyStreakMultiplier(1), 1.25);
  assert.equal(bountyStreakMultiplier(2), 1.5);
  assert.equal(bountyStreakMultiplier(4), 2.0);
  assert.deepEqual(scaleBountyReward({ sungold: 20, core: 1 }, 4), { sungold: 40, core: 2 }, 'Streak 4 doubles minerals & adds +1 Core');

  // Complete first active contract via live event recording
  const first = board.activeContracts[0];
  const xp0 = computePilotProgress(codex).xp;
  const done = board.record(first.event, first.goal);
  assert.equal(done.length, 1, 'Recording target event completes matching contract');
  assert.equal(completedList.length, 1);
  assert.equal(codex.bounties.completedCount, 1);
  assert.equal(codex.bounties.streak, 1);
  assert.equal(board.activeContracts.length, 3, 'Completed slot rotates in a fresh contract automatically');
  assert.notEqual(board.activeContracts[0].id, first.id, 'Fresh contract replaces completed one');
  assert.equal(computePilotProgress(codex).xp - xp0, 85, 'Completing a contract awards +85 Pilot XP');
  assert.ok(pack.slots.length > 0, 'Contract completion deposits rewards directly into Field Pack');

  // Reroll rotates active contracts cleanly while preserving completedCount
  const beforeIds = board.activeContracts.map((c) => c.id);
  board.reroll();
  const afterIds = board.activeContracts.map((c) => c.id);
  assert.equal(codex.bounties.completedCount, 1, 'Reroll preserves completedCount');
  assert.ok(afterIds.some((id, i) => id !== beforeIds[i]), 'Reroll rotates active contracts');

  // Backup validation round-trip for actionSkill, phaseRifts & bounties
  const validBackup = validateCodexBackup({
    actionSkill: 'sandevistan',
    phaseRifts: ['rift-solar', 'rift-void'],
    bounties: codex.bounties,
  });
  assert.equal(validBackup.ok, true, 'Codex backup validator accepts actionSkill, phaseRifts & bounties');
  assert.equal(validBackup.hasProgress, true);
  assert.equal(validateCodexBackup({ actionSkill: 'invalid' }).ok, false, 'Rejects invalid actionSkill');
  assert.equal(validateCodexBackup({ bounties: 'bad' }).ok, false, 'Rejects malformed bounties');
}

// 4. Starship Harmonic EMP Nova + Deep-Space Wormhole Slipstream Rings + uPhase shader
{
  const scene = new THREE.Scene();
  const deepSpace = new DeepSpace(scene);
  const cinder = STAR_SYSTEMS.find((s) => s.id === 'cinder-verge');
  deepSpace.enter(cinder);
  assert.equal(deepSpace.rings.length, 2, 'Deep Space sector spawns 2 Quantum Wormhole Slipstream Rings');
  assert.ok(deepSpace.rings.every((r) => Boolean(r.lens)), 'Slipstream Rings include shimmering Wormhole lens core');

  const miner = new SpaceMiner(scene, { space: deepSpace, combat: deepSpace.combat });
  const frigate = deepSpace.combat.units.find((u) => u.kind === 'frigate');
  assert.ok(frigate && frigate.shield > 0, 'Sector Frigate begins with shields up');
  const shieldBefore = frigate.shield;

  // Place shuttle within EMP range of the Frigate and fire Harmonic EMP Nova
  const fakeShuttle = { group: { position: frigate.pos.clone().add(v(0, 0, 40)) } };
  const empRes = miner.triggerEmp(fakeShuttle, { combat: deepSpace.combat, deepSpace });
  assert.equal(empRes.ok, true, 'Harmonic EMP Nova fires cleanly');
  assert.ok(empRes.affected >= 1 && empRes.shieldsStripped > 0, 'EMP Nova strips Frigate shields and disrupts hostile units');
  assert.ok(frigate.shield < shieldBefore, `Frigate shield dropped (${shieldBefore} -> ${frigate.shield})`);
  assert.equal(miner.empReady, false, 'EMP enters 18s cooldown after firing');
  const cdBefore = miner.empCooldown;
  miner.refundEmp(0.5);
  assert.ok(miner.empCooldown < cdBefore - 8, 'Wormhole Slipstream Ring pass refunds 50% EMP cooldown');
  miner.update(1.2, { active: false });
  assert.equal(miner.empSphere.visible, false, 'EMP sphere hides cleanly after pulse ends');

  // Verify uPhase shader uniform exists in src/post.js
  const postSrc = readFileSync(new URL('../src/post.js', import.meta.url), 'utf8');
  assert.match(postSrc, /uPhase:\s*\{\s*value:\s*0\s*\}/, 'ToonPost declares uPhase shader uniform');
  assert.match(postSrc, /if \(uPhase > 0\.01\)/, 'ToonPost composite shader renders prismatic uPhase effect');
}

// 5. Sky Run Polarity Twist, Rifts Scenery Kit, Prism Rift Course & All 9 New Audio Cues
{
  assert.ok(TWISTS.polarity, 'Sky Run defines polarity twist');
  assert.equal(TWISTS.polarity.kit, 'rifts');
  const prismIdx = COURSES.findIndex((c) => c.name === 'Prism Rift');
  assert.ok(prismIdx >= 0 && COURSES[prismIdx].twist === 'polarity', 'Prism Rift course uses polarity twist');
  assert.equal(polarityAt(0).x, POLARITY.shear);
  assert.equal(polarityAt(1).x, -POLARITY.shear);

  const skyScene = new THREE.Scene();
  const track = new Raceway(skyScene);
  track.setCourse(prismIdx, COURSES[prismIdx].look.canyon, 'rifts');
  assert.equal(track.blocks.length, 3, 'Raceway builds 3 custom rifts scenery blocks for Prism Rift');

  for (const cueName of ['skillSupernova', 'skillChrono', 'skillSingularity', 'riftStart', 'riftShard', 'riftComplete', 'bountyComplete', 'shipEmp', 'polarity']) {
    assert.equal(typeof CUES[cueName], 'function', `Audio cue "${cueName}" registered in CUES`);
  }
}

console.log('phaseFrontier: all Action Skills, Phase Rifts, Frontier Bounties, Starship EMP, uPhase & Sky Run Polarity tests passed');
