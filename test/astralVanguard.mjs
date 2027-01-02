// Astral Vanguard expansion regression suite:
// 1. Borderlands 4 3D Lootsplosion Pillars & Magnetic Drop Collector (src/lootBeams.js)
// 2. Armored Sentinel Cargo Convoy Heist (3 Locks, 2 Escorts, Quickhack Breach) (src/convoy.js)
// 3. Split-Fiction Real-Time Dual-Polarity Reality Shifter, Phase Parry & 3 Vertical Sanctuaries (src/phaseShift.js)
// 4. Live 3D Capital Fleet Formation & Orbital Frigate Broadside/Repair Warp-In (src/fleetProps.js)
// 5. Adaptive Procedural Combat & Polarity Synth Engine (src/dynamicScore.js)
// 6. Exocraft Geobay & Planetary Signal Dish Base Tech (src/baseBuild.js, src/worldData.js)
// 7. 18-Relic Kestrel Trophy Gallery (Convoy Crest + Equinox Prism) (src/trophies.js)
// 8. Rare-Slot Sky Run Split Phase Twist (`phaseShift`) & Twin Horizon (Easy) / Paradox Divide (Expert)
// 9. Codex Persistence, Backup Validation & 12 Bespoke Cues
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';
registerThreeLoader();

import assert from 'node:assert/strict';

const THREE = await import('three');
const { Codex, CREW_LOGS, validateCodexBackup } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { PHASE_SANCTUM_SITES, FRONTIER_EXCLUSIONS, TECH_RECIPES } = await import('../src/worldData.js');
const { LOOT_RARITIES, LOOT_RARITY_IDS, LootBeamSystem } = await import('../src/lootBeams.js');
const {
  CONVOY_LOCK_HP, CONVOY_ESCORT_HP, CONVOY_ROUTE, ArmoredConvoy,
} = await import('../src/convoy.js');
const {
  POLARITIES, PHASE_SHIFT_COOLDOWN, PHASE_PARRY_WINDOW, PhaseShiftSystem,
} = await import('../src/phaseShift.js');
const {
  FLEET_SUPPORT_DURATION, CapitalFleetFormation,
} = await import('../src/fleetProps.js');
const {
  POLARITY_SCALES, computeScoreIntensity, DynamicScore,
} = await import('../src/dynamicScore.js');
const { BaseBuilder, POWERED_KINDS } = await import('../src/baseBuild.js');
const { TrophyPedestal, TROPHY_SPECS } = await import('../src/trophies.js');
const {
  COURSES, TWISTS, courseDifficulty, PHASE_SHIFT, phaseShiftRideAt, phaseShiftRadius, Flight,
} = await import('../src/flight.js');
const { Raceway } = await import('../src/raceway.js');
const { CUES } = await import('../src/cues.js');

mockLocalStorage();

// --- 1. Borderlands 4 3D Lootsplosion Pillars & Magnetic Drop Collector ---
{
  assert.deepEqual(LOOT_RARITY_IDS, ['field', 'rare', 'relic', 'mythic']);
  assert.ok(LOOT_RARITIES.mythic.beamHeight > LOOT_RARITIES.rare.beamHeight);

  const scene = new THREE.Scene();
  const loot = new LootBeamSystem(scene, { ground: () => 0 });
  let lights = 0;
  loot.group.traverse((o) => { if (o.isLight) lights++; });
  assert.equal(lights, 0, 'LootBeamSystem adds 0 dynamic lights');

  const spawned = loot.spawnBurst(new THREE.Vector3(10, 2, 10), [
    { rarity: 'mythic', label: 'APEX VAULT', rewards: { sungold: 30, core: 2 }, masteryXp: 150, anointment: true },
    { rarity: 'rare', label: 'BERYL CACHE', rewards: { beryl: 15 }, masteryXp: 40 },
  ]);
  assert.equal(spawned.length, 2);
  assert.equal(loot.activeCount, 2);

  // Step physics until both drops bounce and settle on terrain
  for (let i = 0; i < 60; i++) loot.update(0.05, i * 0.05, { visible: true });
  assert.ok(spawned.every((d) => d.settled), 'loot drops settle cleanly on ground');

  // Move player within magnetic range and collect
  const collected = [];
  const collectorPos = spawned[0].pos.clone();
  for (let i = 0; i < 20; i++) {
    loot.update(0.05, 4 + i * 0.05, {
      visible: true,
      playerPos: collectorPos,
      magnetBonus: 8,
      onCollect: (d) => collected.push(d),
    });
  }
  assert.ok(collected.some((d) => d.rarity.id === 'mythic' && d.rewards.sungold === 30), 'mythic pillar magnetically collected');
  loot.dispose();
}

// --- 2. Armored Sentinel Cargo Convoy Heist ---
{
  assert.equal(CONVOY_ROUTE.length, 7);
  const scene = new THREE.Scene();
  const events = [];
  const convoy = new ArmoredConvoy(scene, {
    ground: () => -1.5,
    onEvent: (ev, data) => events.push({ ev, data }),
  });

  let lights = 0;
  convoy.root.traverse((o) => { if (o.isLight) lights++; });
  assert.equal(lights, 0, 'ArmoredConvoy adds 0 dynamic lights');
  assert.equal(convoy.alive, true);
  assert.equal(convoy.locksRemaining, 3);
  assert.equal(convoy.escortsAlive, 2);

  const startPos = convoy.pos.clone();
  convoy.update(0.1, 1.0, { visible: true });
  assert.ok(convoy.pos.distanceTo(startPos) > 0.05, 'convoy moves along western-southern frontier highway');

  // Quickhack breach strips escort shields & marks locks vulnerable
  assert.equal(convoy.breach(), true);
  assert.ok(convoy.breachT > 0);
  assert.ok(convoy.escorts.every((e) => !e.shielded && e.stunT > 0));

  // Destroy an escort via rayHit
  const esc = convoy.escorts[0];
  const dirToEsc = esc.pos.clone().sub(new THREE.Vector3(esc.pos.x, esc.pos.y, esc.pos.z + 10)).normalize();
  const escHit = convoy.rayHit(new THREE.Vector3(esc.pos.x, esc.pos.y, esc.pos.z + 10), dirToEsc, 40);
  assert.ok(escHit && escHit.kind === 'escort');
  convoy.damage(escHit, CONVOY_ESCORT_HP * 2);
  assert.equal(convoy.escortsAlive, 1);
  assert.ok(events.some((e) => e.ev === 'escortDown'));

  // Shatter all 3 Cargo Locks -> triggers breached event & 5-pillar Mythic Lootsplosion
  for (const lock of convoy.locks) {
    convoy.damage({ kind: 'lock', target: lock, crit: true }, CONVOY_LOCK_HP * 2);
  }
  assert.equal(convoy.alive, false);
  assert.equal(convoy.locksRemaining, 0);
  const breached = events.find((e) => e.ev === 'breached');
  assert.ok(breached && breached.data.drops.length === 5 && breached.data.drops[0].rarity === 'mythic');

  convoy.reset();
  assert.equal(convoy.alive, true);
  assert.equal(convoy.locksRemaining, 3);
  convoy.dispose();
}

// --- 3. Split-Fiction Real-Time Dual-Polarity Reality Shifter & 3 Vertical Sanctuaries ---
{
  assert.equal(PHASE_SANCTUM_SITES.length, 3);
  for (const s of PHASE_SANCTUM_SITES) {
    const excl = FRONTIER_EXCLUSIONS.find((e) => e.name === s.id);
    assert.ok(excl && excl.scatter === 0, `${s.id} exclusion uses scatter: 0 to preserve crystal save indices`);
  }

  const scene = new THREE.Scene();
  const ps = new PhaseShiftSystem(scene, { ground: () => -1.5 });
  let lights = 0;
  ps.group.traverse((o) => { if (o.isLight) lights++; });
  assert.equal(lights, 0, 'PhaseShiftSystem adds 0 dynamic lights');
  assert.equal(ps.polarity, 'solar');

  const s0 = ps.sanctums[0];
  const solarPlat = s0.platforms.find((p) => p.polarity === 'solar');
  const voidPlat = s0.platforms.find((p) => p.polarity === 'void');
  assert.equal(solarPlat.obstacle.active, true, 'Solar platforms are solid in Solar Materia');
  assert.equal(voidPlat.obstacle.active, false, 'Void platforms are intangible in Solar Materia');
  assert.equal(ps.combatModifiers().dmgMul, POLARITIES.solar.dmgMul);

  // Snap to Void Astral -> flips collision flags & enables low-G + Phase Parry window
  const shifted = ps.toggle();
  assert.equal(shifted?.polarity, 'void');
  assert.equal(solarPlat.obstacle.active, false, 'Solar platforms dematerialize in Void Astral');
  assert.equal(voidPlat.obstacle.active, true, 'Void platforms materialize solid in Void Astral');
  assert.ok(ps.combatModifiers().gravityMul < 0.85, 'Void Astral lowers gravity for aerial glide');
  assert.ok(ps.parryTimer > 0 && ps.parryTimer <= PHASE_PARRY_WINDOW);

  // Phase Parry consumes window and restores shield
  const parry = ps.checkParry();
  assert.ok(parry?.parried && parry.shieldGain === 20 && parry.dmgMul === 0.4);
  assert.equal(ps.checkParry(), null, 'Phase Parry triggers once per shift window');

  // Cooldown prevents rapid spam until time elapses
  assert.equal(ps.toggle(), null, 'cooldown guards instant double toggle');
  for (let i = 0; i < 6; i++) ps.update(0.1, i * 0.1, { visible: true });
  assert.equal(ps.toggle()?.polarity, 'solar');

  // Claiming Summit Equinox Beacon permanently harmonizes Sanctuary & scales polarity damage
  const res = ps.claim('sanctum-solar');
  assert.ok(res && res.firstTime && ps.claimedCount === 1);
  assert.ok(ps.combatModifiers().dmgMul > POLARITIES.solar.dmgMul, 'claimed Sanctuary boosts Polarity Dmg');

  // Idempotent syncClaimed turns off as well as on
  ps.syncClaimed(new Set());
  assert.equal(ps.claimedCount, 0);
  ps.dispose();
}

// --- 4. Live 3D Capital Fleet Formation & Orbital Frigate Broadside/Repair Warp-In ---
{
  const scene = new THREE.Scene();
  const fleet = new CapitalFleetFormation(scene, { anchor: { x: 0, y: 3000, z: 0 } });
  let lights = 0;
  fleet.group.traverse((o) => { if (o.isLight) lights++; });
  fleet.supportGroup.traverse((o) => { if (o.isLight) lights++; });
  assert.equal(lights, 0, 'CapitalFleetFormation adds 0 dynamic lights');
  assert.equal(fleet.ships.size, 4);

  const fleetState = {
    owned: ['meridian', 'halberd', 'aegis'],
    missions: { meridian: 1, halberd: 6, aegis: 3 },
    active: [{ frigateId: 'meridian', systemId: 'vespera-prime', duration: 50, elapsed: 10 }],
  };

  // In orbital formation: owned idle ships visible, dispatched ship shows berth marker
  fleet.update(0.05, 1.0, { orbitVisible: true, supportVisible: false, fleetState });
  assert.equal(fleet.ships.get('halberd').root.visible, true);
  assert.equal(fleet.ships.get('meridian').root.visible, false);
  assert.equal(fleet.berths.get('meridian').mesh.visible, true);

  // Deploy tactical broadside support (prefers Halberd when idle)
  const shuttlePos = new THREE.Vector3(0, 1100, 0);
  const dep = fleet.deploySupport(shuttlePos, fleetState);
  assert.ok(dep && dep.shipId === 'halberd' && dep.duration === FLEET_SUPPORT_DURATION);

  const broadsides = [];
  const fakeHostile = { alive: true, pos: new THREE.Vector3(90, 1120, -120) };
  for (let i = 0; i < 30; i++) {
    fleet.update(0.1, 2 + i * 0.1, {
      orbitVisible: false,
      supportVisible: true,
      fleetState,
      shuttlePos,
      hostiles: [fakeHostile],
      onBroadside: (b) => broadsides.push(b),
    });
  }
  assert.ok(broadsides.length >= 1 && broadsides[0].damage >= 12, 'S-Class Halberd fires amplified orbital railgun broadsides');

  // Recall and test Aegis Carrier repair aura
  fleet.recallSupport();
  fleet.support.cooldown = 0;
  const aegisDep = fleet.deploySupport(shuttlePos, fleetState, { preferred: 'aegis' });
  assert.equal(aegisDep?.role, 'repair');
  let repairedShield = 0;
  fleet.update(0.1, 5.0, {
    orbitVisible: false,
    supportVisible: true,
    fleetState,
    shuttlePos: fleet.support.pos.clone(),
    onRepair: ({ shield }) => { repairedShield += shield; },
  });
  assert.ok(repairedShield > 0, 'KSV Aegis projects Shield Repair Aura within range');
  fleet.dispose();
}

// --- 5. Adaptive Procedural Combat & Polarity Synth Engine ---
{
  assert.equal(POLARITY_SCALES.solar.length, 4);
  assert.equal(POLARITY_SCALES.void.length, 4);
  assert.equal(computeScoreIntensity({ styleRankIndex: 0, inCombat: false }), 0);
  assert.equal(computeScoreIntensity({ styleRankIndex: 1, inCombat: true }), 1);
  assert.equal(computeScoreIntensity({ styleRankIndex: 3, inCombat: true }), 2);
  assert.equal(computeScoreIntensity({ styleRankIndex: 6, inCombat: true }), 3);
  assert.equal(computeScoreIntensity({ bossActive: true }), 3);

  // Stays completely silent when audio is muted
  let oscCreated = 0;
  const fakeSound = {
    muted: true,
    wantsMusic: true,
    mix: { music: {} },
    ctx: {
      state: 'running',
      currentTime: 1.0,
      createGain: () => ({ gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} }, connect() { return this; } }),
      createOscillator: () => { oscCreated++; return { type: 'sine', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return this; }, start() {}, stop() {} }; },
    },
  };
  const score = new DynamicScore(fakeSound);
  score.update(true, { bossActive: true, polarity: 'void' });
  assert.equal(oscCreated, 0, 'DynamicScore produces 0 oscillators when muted');
  assert.equal(score.intensity, 3);
  assert.equal(score.polarity, 'void');

  // Unmuted schedules layered voices cleanly
  fakeSound.muted = false;
  score.update(true, { bossActive: true, polarity: 'solar' });
  assert.ok(oscCreated >= 6, 'unmuted Apex intensity schedules layered bass + chord + arpeggio voices');
}

// --- 6. Exocraft Geobay & Planetary Signal Dish Base Tech ---
{
  assert.ok(TECH_RECIPES.geobay && TECH_RECIPES.scanner);
  assert.ok(POWERED_KINDS.has('geobay') && POWERED_KINDS.has('scanner'));
  const scene = new THREE.Scene();
  const base = new BaseBuilder(scene, { persist: false, ground: () => 0 });
  const gb = base.deploy('geobay', new THREE.Vector3(10, 0, 10));
  const sc = base.deploy('scanner', new THREE.Vector3(16, 0, 10));
  assert.ok(gb && sc);
  const fakeVeh = { group: { position: new THREE.Vector3(10, 0, 10) }, boostFuel: 0.2 };
  base.update(0.25, 1.0, {
    visible: true,
    controls: { mode: 'drive', vehicle: fakeVeh, pos: fakeVeh.group.position, jetFuel: 0.2 },
    rover: fakeVeh,
  });
  assert.ok(fakeVeh.boostFuel > 0.4, 'Exocraft Geobay rapidly recharges vehicle boost');
  base.dispose();
}

// --- 7. 18-Relic Stepped Kestrel Trophy Gallery ---
{
  assert.equal(TROPHY_SPECS.length, 18);
  assert.ok(TROPHY_SPECS.some((s) => s.id === 'convoy'));
  assert.ok(TROPHY_SPECS.some((s) => s.id === 'sanctum'));

  const codex = new Codex({ persist: false, listen: false });
  const ped = new TrophyPedestal(new THREE.Scene(), {});
  assert.equal(ped.slots.length, 18);

  codex.recordConvoyBreach();
  codex.recordPhaseSanctum('sanctum-solar');
  ped.sync(codex);
  assert.ok(ped.slots.find((s) => s.id === 'convoy')?.unlocked, 'Convoy Crest relic lights on breach');
  assert.ok(ped.slots.find((s) => s.id === 'sanctum')?.unlocked, 'Equinox Prism relic lights on Sanctuary claim');
  assert.ok(CREW_LOGS.convoy && CREW_LOGS.sanctum);
}

// --- 8. Rare-Slot Sky Run Split Phase Twist (`phaseShift`) ---
{
  assert.equal(Object.keys(TWISTS).length, 43);
  assert.equal(COURSES.length, 77);
  assert.ok(TWISTS.phaseShift && TWISTS.phaseShift.kit === 'splitMonoliths');

  const twinIdx = COURSES.findIndex((c) => c.name === 'Twin Horizon');
  const paraIdx = COURSES.findIndex((c) => c.name === 'Paradox Divide');
  assert.ok(twinIdx >= 0 && paraIdx >= 0);
  assert.equal(COURSES[twinIdx].twist, 'drift');
  assert.equal(courseDifficulty(COURSES[twinIdx]).name, 'Easy', 'Twin Horizon fills the 0-count Easy drift slot');
  assert.equal(COURSES[paraIdx].twist, 'phaseShift');
  assert.equal(courseDifficulty(COURSES[paraIdx]).name, 'Expert', 'Paradox Divide fills Expert Split-Phase slot');

  assert.ok(phaseShiftRideAt(1) > phaseShiftRideAt(0));
  assert.ok(phaseShiftRadius(COURSES[paraIdx], 1) > phaseShiftRadius(COURSES[paraIdx], 0));
  assert.ok(PHASE_SHIFT.paceBonus > 0.15);

  const fl = new Flight(paraIdx);
  const startSync = fl.phaseSync;
  for (let i = 0; i < 60; i++) fl.step(1 / 120, 1, 0, false);
  assert.notEqual(fl.phaseSync, startSync, 'phaseShift modifies phaseSync live during flight');

  // Verify 0 dynamic lights in splitMonoliths scenery kit
  const rwScene = new THREE.Scene();
  const rw = new Raceway(rwScene);
  rw.setCourse(paraIdx, COURSES[paraIdx].look.canyon, TWISTS.phaseShift.kit);
  let rwLights = 0;
  rwScene.traverse((o) => { if (o.isLight) rwLights++; });
  assert.equal(rwLights, 0, 'splitMonoliths Raceway kit adds 0 dynamic lights');
}

// --- 9. Codex Persistence, Backup Validation & 12 New Cues ---
{
  const newCues = [
    'phaseShiftSolar', 'phaseShiftVoid', 'phaseParry', 'sanctumClaim',
    'lootDrop', 'lootMythic', 'lootCollect',
    'convoyAlert', 'convoyLock', 'convoyBreach',
    'fleetWarpIn', 'fleetBroadside',
  ];
  for (const name of newCues) {
    assert.equal(typeof CUES[name], 'function', `cue ${name} registered in CUES`);
  }

  const c1 = new Codex({ persist: true, listen: false, flushDelayMs: 0 });
  c1.reset();
  c1.recordConvoyBreach();
  c1.recordPhaseSanctum('sanctum-equinox');
  c1.recordPhaseParry();
  c1.flush();

  const c2 = new Codex({ persist: true, listen: false });
  assert.equal(c2.convoyBreaches, 1);
  assert.equal(c2.phaseParries, 1);
  assert.equal(c2.phaseSanctums.has('sanctum-equinox'), true);

  const valid = validateCodexBackup({
    phaseSanctums: ['sanctum-solar'],
    convoyBreaches: 2,
    phaseParries: 4,
  });
  assert.equal(valid.ok, true, 'validateCodexBackup accepts Astral Vanguard fields');
  assert.equal(valid.hasProgress, true);

  const bad = validateCodexBackup({ convoyBreaches: -3 });
  assert.equal(bad.ok, false, 'validateCodexBackup rejects negative convoyBreaches');
}

console.log('PASS: Astral Vanguard expansion (Lootsplosion, Convoy Heist, Dual-Polarity Sanctuaries, 3D Capital Fleet, Dynamic Score, Base Geobay/Scanner, 18 Trophies & Sky Run Split Phase)');
