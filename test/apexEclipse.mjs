// Apex Eclipse expansion regression suite:
// 1. 5-Tier Dynamic Sentinel Wanted Heat & MaxTac Apex Purger Escalation (src/wanted.js)
// 2. 16-Meter Articulated Roaming First-Choir Siege Colossus World Boss (src/colossus.js)
// 3. Kinetic Stagger Execution Finishers (src/gear.js)
// 4. Procedural Weapon Anointments, 6 Black-Market Contraband Protocols, Loadouts & Orbital Trade Exchange (src/contraband.js)
// 5. Deep-Space Pirate Dreadnought & Galactic Core Singularity Sovereign Boss (src/dreadnought.js + src/deepSpace.js + src/spaceMining.js)
// 6. Upgraded 2-Row Stepped 14-Relic Kestrel Trophy Gallery (src/trophies.js)
// 7. Sky Run Carve (Easy/line) & Overburn (Expert/pace) Twists + 0-Light Kits (src/flight.js, src/raceway.js)
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';
registerThreeLoader();

import assert from 'node:assert/strict';

const THREE = await import('three');
const { Codex, validateCodexBackup } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { STAR_SYSTEMS } = await import('../src/worldData.js');
const {
  WANTED_MAX_HEAT, WANTED_TIERS, WANTED_HEAT_SOURCES, tierForHeat, SentinelWantedSystem,
} = await import('../src/wanted.js');
const {
  COLOSSUS_MAX_HP, COLOSSUS_VENT_HP, COLOSSUS_CORE_CRIT, COLOSSUS_PATROL_POINTS, SiegeColossus,
} = await import('../src/colossus.js');
const {
  ANOINTMENT_RARITIES, ANOINTMENT_RARITY_IDS, ANOINTMENT_SPECS, ANOINTMENT_IDS, ANOINTMENT_BY_ID, ANOINTMENT_FORGE_COST,
  CONTRABAND_PROTOCOLS, CONTRABAND_IDS, CONTRABAND_BY_ID,
  readContraband, contrabandOwned, equippedContraband, frameAnointment,
  craftContrabandBlocked, craftContraband, equipContraband,
  rollAnointment, forgeAnointmentBlocked, forgeAnointment, grantAnointment,
  computeContrabandMods, getSystemMarket, executeOrbitalTrade,
} = await import('../src/contraband.js');
const { saveLoadout, applyLoadout, loadoutSummary } = await import('../src/loadouts.js');
const { findExecutionTarget, EXECUTION_HP_RATIO, EXECUTION_RANGE, EXECUTION_ARM_RANGE } = await import('../src/gear.js');
const { DREADNOUGHT_SYSTEMS, DREADNOUGHT_SYSTEM_IDS, DREADNOUGHT_ENGAGE_RANGE, SectorDreadnought } = await import('../src/dreadnought.js');
const { DeepSpace } = await import('../src/deepSpace.js');
const { SpaceMiner } = await import('../src/spaceMining.js');
const { TrophyPedestal, TROPHY_SPECS } = await import('../src/trophies.js');
const { COURSES, TWISTS, courseDifficulty, CARVE, carveRideAt, OVERBURN, overburnRideAt } = await import('../src/flight.js');
const { Raceway } = await import('../src/raceway.js');

mockLocalStorage();

// --- 1. 5-Tier Dynamic Sentinel Wanted Heat & Evade / Purge Lifecycle ---
{
  assert.equal(WANTED_MAX_HEAT, 100);
  assert.equal(WANTED_TIERS.length, 5);
  assert.equal(tierForHeat(0), 0);
  assert.equal(tierForHeat(WANTED_TIERS[0].minHeat), 1);
  assert.equal(tierForHeat(WANTED_TIERS[4].minHeat), 5);
  assert.ok(WANTED_HEAT_SOURCES.patrol >= 20);

  const escalations = [];
  let evaded = null;
  let purged = null;
  const wanted = new SentinelWantedSystem({
    onEscalate: (spec) => escalations.push(spec.tier),
    onEvadeClear: (info) => { evaded = info; },
    onPurge: (reward) => { purged = reward; },
  });
  assert.equal(wanted.active, false);
  assert.equal(wanted.tier, 0);

  wanted.addHeat(WANTED_HEAT_SOURCES.patrol, { source: 'patrol', minTier: 1 });
  assert.equal(wanted.tier, 1);
  assert.deepEqual(escalations, [1]);

  wanted.addHeat(34, { source: 'raider' });
  assert.equal(wanted.tier, 3);
  assert.deepEqual(escalations, [1, 3]);

  // Evading inside safeZone accelerates decay down to 0 and awards Evasion Bonus XP
  for (let i = 0; i < 160 && wanted.active; i++) {
    wanted.update(0.1, { outdoors: true, safeZone: true });
  }
  assert.equal(wanted.tier, 0);
  assert.ok(evaded && evaded.peakTier === 3 && evaded.bonusXp === WANTED_TIERS[2].evadeBonusXp);

  // Escalate to Tier 5 Siege Lockdown -> rallies Colossus & clears cleanly via purgeNetwork()
  wanted.addHeat(100, { source: 'colossus', heatMul: 1.35 });
  assert.equal(wanted.tier, 5);
  assert.equal(wanted.state().rallyColossus, true);
  assert.ok(wanted.patrolRangeMul > 1.4);
  const reward = wanted.purgeNetwork({ reason: 'colossus' });
  assert.ok(reward && purged && reward.peakTier === 5 && reward.core >= 2);
  assert.equal(wanted.tier, 0);
  assert.equal(wanted.active, false);

  const codex = new Codex({ persist: false, listen: false });
  const pr = codex.recordWantedPurge(5);
  assert.equal(pr.first, true);
  assert.equal(codex.wantedPurges, 1);
  assert.equal(codex.milestones.has('apexPurger'), true);
}

// --- 2. 16-Meter Articulated Roaming First-Choir Siege Colossus ---
{
  assert.equal(COLOSSUS_MAX_HP, 850);
  assert.equal(COLOSSUS_VENT_HP, 160);
  assert.equal(COLOSSUS_CORE_CRIT, 2.75);
  for (const pt of COLOSSUS_PATROL_POINTS) {
    assert.ok(Math.hypot(pt.x, pt.z) > 100, `Colossus patrol point (${pt.x}, ${pt.z}) clears Kestrel apron (>100 m)`);
  }

  const scene = new THREE.Scene();
  const events = [];
  const col = new SiegeColossus(scene, {
    ground: () => -1.5,
    onEvent: (ev, data) => events.push({ ev, data }),
  });

  // 0 dynamic lights invariant
  let lightCount = 0;
  col.root.traverse((o) => { if (o.isLight) lightCount++; });
  assert.equal(lightCount, 0, 'Siege Colossus adds 0 dynamic lights');

  // Verify patrol stride motion and engage/attack loop
  const startPos = col.pos.clone();
  for (let i = 0; i < 40; i++) {
    col.update(0.1, i * 0.1, { visible: true, playerPos: new THREE.Vector3(0, -1.5, 0) });
  }
  assert.ok(col.pos.distanceTo(startPos) > 1.5, 'Colossus strides smoothly along outer canyon circuit');
  assert.equal(col.engaged, false, 'Colossus stays unengaged while player is at Kestrel Outpost');

  // Ray hit tests dorsal core & active vents
  const coreOrigin = col.corePos.clone().add(new THREE.Vector3(0, 0, 14));
  const coreDir = col.corePos.clone().sub(coreOrigin).normalize();
  const hitCore = col.rayHit(coreOrigin, coreDir, 60);
  assert.ok(hitCore && hitCore.part === 'core' && hitCore.crit === true);

  // Break both Leg Thermal Vents -> triggers 10s KNEEL exposing 2.75x Dorsal Choir Core!
  const v0 = col.damage(COLOSSUS_VENT_HP + 10, { part: 'vent', ventIdx: 0 });
  assert.equal(v0.ventBroken, true);
  assert.equal(col.ventsAlive, 1);
  assert.equal(col.kneeling, false);

  const v1 = col.damage(COLOSSUS_VENT_HP + 10, { part: 'vent', ventIdx: 1 });
  assert.equal(v1.ventBroken, true);
  assert.equal(v1.knelt, true);
  assert.equal(col.kneeling, true);
  assert.ok(events.some((e) => e.ev === 'colossusKneel'));

  // Dorsal Core strike during kneel deals 2.75x crit damage and finishes the Colossus
  const killRes = col.damage(400, { part: 'core', element: 'solar', breached: true });
  assert.equal(killRes.killed, true);
  assert.equal(col.alive, false);
  assert.ok(events.some((e) => e.ev === 'colossusDown'));

  // Rally wakes Colossus cleanly & keeps clear of Kestrel origin
  col.rallyTo(0, 0);
  assert.equal(col.alive, true);
  assert.ok(Math.hypot(col.ralliedTarget.x, col.ralliedTarget.z) >= 78);
  col.dispose();
}

// --- 3. Kinetic Stagger Execution Finisher Detection & Codex Recording ---
{
  assert.equal(EXECUTION_HP_RATIO, 0.28);
  assert.ok(EXECUTION_ARM_RANGE > EXECUTION_RANGE);
  const origin = new THREE.Vector3(0, 1.15, 0);
  const fwd = new THREE.Vector3(0, 0, -1);

  const healthyFoe = { hp: 70, maxHp: 75, dead: false, stagger: 0, pos: new THREE.Vector3(0, 1.15, -4) };
  const lowFoe = { hp: 15, maxHp: 75, dead: false, stagger: 0, pos: new THREE.Vector3(0, 1.15, -5) };
  const staggeredWarden = { hp: 80, maxHp: 90, dead: false, boss: false, stagger: 0.8, pos: new THREE.Vector3(0, 1.15, -3.5) };
  const bossWarden = { hp: 10, maxHp: 600, dead: false, boss: true, stagger: 1.0, pos: new THREE.Vector3(0, 1.15, -2.5) };

  assert.equal(findExecutionTarget(origin, fwd, [healthyFoe], [bossWarden]), null, 'healthy foes and bosses cannot be instant-executed');
  const pickLow = findExecutionTarget(origin, fwd, [healthyFoe, lowFoe], []);
  assert.ok(pickLow && pickLow.entity === lowFoe && !pickLow.isWarden);
  const pickStagger = findExecutionTarget(origin, fwd, [lowFoe], [staggeredWarden]);
  assert.ok(pickStagger && pickStagger.entity === staggeredWarden && pickStagger.isWarden && pickStagger.staggered);

  const codex = new Codex({ persist: false, listen: false });
  const ex = codex.recordExecution();
  assert.equal(ex.first, true);
  assert.equal(codex.executions, 1);
  assert.equal(codex.milestones.has('kineticFinisher'), true);
}

// --- 4. Procedural Anointments, 6 Black-Market Contraband Protocols, Loadouts & Orbital Trade ---
{
  assert.equal(ANOINTMENT_RARITY_IDS.length, 3);
  assert.equal(ANOINTMENT_SPECS.length, 8);
  assert.equal(ANOINTMENT_IDS.length, 8);
  assert.equal(CONTRABAND_PROTOCOLS.length, 6);
  assert.equal(CONTRABAND_IDS.length, 6);
  assert.ok(ANOINTMENT_RARITIES.apex.mul > ANOINTMENT_RARITIES.overclocked.mul);
  assert.ok(ANOINTMENT_BY_ID.exec_fury && CONTRABAND_BY_ID.blackwall_daemon);
  assert.ok(ANOINTMENT_FORGE_COST.sungold > 0 && ANOINTMENT_FORGE_COST.core > 0);

  const codex = new Codex({ persist: false, listen: false });
  const pack = new Pack(codex);
  assert.ok(craftContrabandBlocked(pack, 'blackwall_daemon'));
  assert.ok(forgeAnointmentBlocked(pack, 'rook'));

  pack.add('sungold', 120);
  pack.add('beryl', 100);
  pack.add('quartz', 100);
  pack.add('ferrite', 120);
  pack.add('core', 10);

  assert.equal(craftContraband(pack, 'blackwall_daemon'), true);
  assert.equal(contrabandOwned(codex, 'blackwall_daemon'), true);
  assert.equal(equippedContraband(codex)?.id, 'blackwall_daemon');

  const bwMods = computeContrabandMods(codex, 'rook');
  assert.ok(bwMods.breachDmgMul > 1.4 && bwMods.ramRegenMul > 1.35 && bwMods.shieldMaxMul < 0.85);

  // Forge procedural Anointment on Rook + verify deterministic seeded roll & grantAnointment
  const forged = forgeAnointment(pack, 'rook', { seed: 42, guaranteeMinRarity: 'apex' });
  assert.ok(forged && forged.rarity === 'apex' && frameAnointment(codex, 'rook')?.id === forged.id);
  assert.equal(codex.contraband.forgeCount, 1);

  const detA = rollAnointment(1337);
  const detB = rollAnointment(1337);
  assert.deepEqual(detA, detB, 'rollAnointment is deterministic for equal seeds');

  grantAnointment(codex, 'rook', { id: 'exec_fury', rarity: 'apex', roll: 1.0 });
  const activeFury = computeContrabandMods(codex, 'rook', { execBuffT: 4.0 });
  assert.ok(activeFury.fireRateMul > 1.35 && activeFury.heatMul < 0.8);

  // Loadouts snapshot & restore Contraband Protocol atomically
  assert.equal(craftContraband(pack, 'kinetic_vampire'), true);
  assert.equal(saveLoadout(pack, 'slot1', { name: 'VAMPIRE' }), true);
  assert.equal(equipContraband(pack, 'blackwall_daemon'), true);
  assert.equal(equippedContraband(codex)?.id, 'blackwall_daemon');
  const swapped = applyLoadout(pack, 'slot1');
  assert.equal(swapped.ok, true);
  assert.equal(equippedContraband(codex)?.id, 'kinetic_vampire');
  assert.equal(loadoutSummary(codex, 'slot1').contrabandName, 'Kinetic Vampire');

  // Orbital Trade Exchange across different economies
  const mMining = getSystemMarket('solis-iv', codex);
  const mRelic = getSystemMarket('choir-nexus', codex);
  assert.equal(mMining.offers.length, 6);
  assert.equal(mRelic.offers.length, 6);
  const sgBefore = pack.count('sungold');
  const trade = executeOrbitalTrade(pack, 'choir-nexus', 'sell_beryl');
  assert.equal(trade.ok, true);
  assert.ok(pack.count('sungold') > sgBefore, 'selling Beryl pays Sungold');
  assert.equal(codex.contraband.trades, 1);

  // Backup validation
  assert.equal(validateCodexBackup({
    contraband: { ownedProtocols: ['blackwall_daemon'], equippedProtocol: 'blackwall_daemon', anointments: { rook: { id: 'exec_fury', rarity: 'apex', roll: 1.0 } }, forgeCount: 2, trades: 3 },
  }).ok, true);
  assert.equal(validateCodexBackup({ contraband: { ownedProtocols: ['not-real'] } }).ok, false);
  assert.deepEqual(readContraband({ ownedProtocols: ['blackwall_daemon', 'bad'], equippedProtocol: 'bad', forgeCount: -1 }).ownedProtocols, ['blackwall_daemon']);
}

// --- 5. Deep-Space Pirate Dreadnought & Galactic Core Singularity Sovereign ---
{
  assert.equal(DREADNOUGHT_SYSTEM_IDS.length, 4);
  assert.ok(DREADNOUGHT_SYSTEMS['galactic-core'] && DREADNOUGHT_SYSTEMS['cinder-verge']);
  assert.equal(DREADNOUGHT_ENGAGE_RANGE, 230);

  const scene = new THREE.Scene();
  const field = new DeepSpace(scene);
  const coreSys = STAR_SYSTEMS.find((s) => s.id === 'galactic-core');
  field.enter(coreSys);
  const dread = field.dreadnought;
  assert.ok(dread instanceof SectorDreadnought && dread.active && dread.alive);
  assert.equal(dread.subsystems.length, 5);
  assert.equal(dread.shieldsRemaining, 2);
  assert.equal(dread.enginesRemaining, 2);
  assert.equal(dread.citadel.exposed, false);

  let dreadLights = 0;
  dread.group.traverse((o) => { if (o.isLight) dreadLights++; });
  assert.equal(dreadLights, 0, 'Dreadnought uses 0 dynamic lights');

  // SpaceMiner locks onto Shield Generators and breaks them -> exposes Citadel Core!
  const codex = new Codex({ persist: false, listen: false });
  const pack = new Pack(codex);
  let destroyedSpec = null;
  dread.bind({ pack, onDestroyed: (spec) => { destroyedSpec = spec; } });
  const miner = new SpaceMiner(new THREE.Scene(), { space: field, pack });

  const gen0 = dread.activeTargets()[0];
  const origin = gen0.pos.clone().add(new THREE.Vector3(0, 0, 50));
  const fwd = gen0.pos.clone().sub(origin).normalize();
  const locked = miner.findTarget(origin, fwd);
  assert.ok(locked && locked.isDreadSub && locked.dreadSub === gen0);

  for (const s of dread.subsystems) {
    if (s.kind === 'shieldGen') dread.hitSubsystem(s, 99);
  }
  assert.equal(dread.shieldsRemaining, 0);
  assert.equal(dread.citadel.exposed, true, 'breaking both Shield Generators collapses Aegis and exposes Citadel Core');

  for (const s of dread.subsystems) {
    if (s.kind === 'warpEngine') dread.hitSubsystem(s, 99);
  }
  assert.equal(dread.enginesRemaining, 0);
  dread.hitSubsystem(dread.citadel, 200);
  assert.equal(dread.alive, false);
  assert.ok(destroyedSpec && destroyedSpec.id === 'galactic-core');
  assert.ok(pack.count('sungold') >= 40 && pack.count('core') >= 4);

  const rec = codex.recordDreadnought('galactic-core');
  assert.equal(rec.first, true);
  assert.equal(codex.milestones.has('dreadnoughtSlayer'), true);
  field.leave();
}

// --- 6. Upgraded 2-Row Stepped 14-Relic Kestrel Trophy Gallery ---
{
  assert.equal(TROPHY_SPECS.length, 14);
  const codex = new Codex({ persist: false, listen: false });
  codex.recordColossusKill();
  codex.recordDreadnought('galactic-core');
  const pedestal = new TrophyPedestal(new THREE.Scene());
  pedestal.sync(codex);
  assert.equal(pedestal.slots.length, 14);
  assert.ok(pedestal.slots.find((s) => s.id === 'colossus')?.unlocked, '13th Titan Crest relic lights up');
  assert.ok(pedestal.slots.find((s) => s.id === 'dreadnought')?.unlocked, '14th Dreadnought Core relic lights up');

  const front = pedestal.slots.filter((s) => s.lz < 0);
  const rear = pedestal.slots.filter((s) => s.lz > 0);
  assert.equal(front.length, 7);
  assert.equal(rear.length, 7);
  for (const s of pedestal.slots) {
    assert.ok(Math.abs(s.lx) <= 1.11, `socket ${s.id} fits inside plinth width (${s.lx})`);
  }
  // Verify zero physical socket overlap (adjacent center-to-center spacing > pad diameter 0.26 m)
  for (const row of [front, rear]) {
    for (let i = 1; i < row.length; i++) {
      assert.ok(Math.abs(row[i].lx - row[i - 1].lx) > 0.28, 'adjacent sockets have crisp non-overlapping spacing');
    }
  }
  pedestal.update(0.016, 1.0, true);
  assert.ok(rear[0].relic.position.y > front[0].relic.position.y, 'rear gallery row floats higher than front row');
}

// --- 7. Sky Run Carve (Easy/line) & Overburn (Expert/pace) Twists + 0-Light Kits ---
{
  assert.equal(TWISTS.carve.group, 'line');
  assert.equal(TWISTS.overburn.group, 'pace');
  const carveIdx = COURSES.findIndex((c) => c.twist === 'carve');
  const overburnIdx = COURSES.findIndex((c) => c.twist === 'overburn');
  assert.ok(carveIdx >= 0 && overburnIdx >= 0);
  assert.equal(courseDifficulty(COURSES[carveIdx]).tier, 0, 'Ribbon Drift fills Easy line-group slot');
  assert.equal(courseDifficulty(COURSES[overburnIdx]).tier, 3, 'Crucible Burn fills Expert pace-group slot');
  assert.ok(carveRideAt(1) === 1 + CARVE.paceBonus && overburnRideAt(1, 0) === 1 + OVERBURN.paceBonus);

  for (const idx of [carveIdx, overburnIdx]) {
    const rwScene = new THREE.Scene();
    const rw = new Raceway(rwScene);
    const c = COURSES[idx];
    rw.setCourse(idx, c.look.canyon, TWISTS[c.twist].kit);
    assert.equal(rw.blocks.length, 3);
    let lights = 0;
    rw.root.traverse((o) => { if (o.isLight) lights++; });
    assert.equal(lights, 0, `${c.twist} scenery kit adds 0 lights`);
  }
}

console.log('apexEclipse: 5-tier wanted heat, 16m siege colossus, kinetic executions, contraband/anointments/trade, deep-space dreadnoughts, 14-relic gallery & carve/overburn sky run passed');
