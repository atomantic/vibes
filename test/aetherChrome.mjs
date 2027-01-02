// Pure-Node unit tests for the Aether Chrome AAA expansion:
// 1. Cyberpunk 2077 5th Cyberware Slot: Cyber-Arms (Harmonic Mantis Blades & Choir Monowire Whip)
// 2. No Man's Sky Floating Harmonic Aether Sky-Islands (3 floating monoliths, updrafts, beacons & 10th Trophy Relic)
// 3. Borderlands 4 Mythic Armory Quartet completion (Glacier Cryo Shard-Lance & Eclipse Void Prism Carbine)
// 4. Split-Fiction PIP-1 Wingman 4th Protocol: Harmonic Echo Twin (dual-polarity mirror reactions)
// 5. No Man's Sky Exocraft Tech Module Bay (Rover & Zephyr-9 upgrades + Field Pack Deploy UI)
// 6. Sky Run "Aether" Updraft-Glide Twist & "Aether Spires" Easy-tier Course + 8 Procedural Audio Cues
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';
registerThreeLoader();

import assert from 'node:assert/strict';

const THREE = await import('three');
const { Codex, validateCodexBackup } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const {
  CYBERWARE_SLOTS, CYBERWARE_IMPLANTS, CYBERWARE_BY_ID,
  computeCyberwareMods, craftCyberware, equipCyberware, equippedCyberwareIds, readCyberware,
} = await import('../src/cyberware.js');
const { pilotStats } = await import('../src/pilot.js');
const {
  SkyIslandNetwork, SKY_ISLAND_SITES, AETHER_UPDRAFT_RADIUS, AETHER_UPDRAFT_VY,
} = await import('../src/skyIslands.js');
const { SKY_ISLAND_EXCLUSIONS, FRONTIER_EXCLUSIONS, WINGMAN_MODES, WINGMAN_MODE_IDS } = await import('../src/worldData.js');
const { TrophyPedestal, TROPHY_SPECS } = await import('../src/trophies.js');
const { FRAMES, equipFrame, frameUnlocked } = await import('../src/armory.js');
const { buildFrameModel } = await import('../src/frameModels.js');
const { frameArt } = await import('../src/packArt.js');
const { Gear } = await import('../src/gear.js');
const { BreachDeck } = await import('../src/breach.js');
const { PipWingman } = await import('../src/wingman.js');
const {
  EXOCRAFT_MODS, EXOCRAFT_MOD_IDS, EXOCRAFT_MOD_BY_ID, MAX_EQUIPPED_EXOCRAFT_MODS,
  readExocraftMods, exocraftModOwned, equippedExocraftModIds, computeExocraftMods,
  craftExocraftModBlocked, craftExocraftMod, toggleExocraftMod,
} = await import('../src/exocraftMods.js');
const { packPage } = await import('../src/packView.js');
const { buildSpeeder, SpeederBike } = await import('../src/speeder.js');
const { buildRover } = await import('../src/rover.js');
const { Rover } = await import('../src/vehicles.js');
const {
  Flight, COURSES, TWISTS, courseDifficulty, AETHER, aetherWindAt, aetherRideAt, aetherRadius,
} = await import('../src/flight.js');
const { Raceway } = await import('../src/raceway.js');
const { CUES } = await import('../src/cues.js');

mockLocalStorage();

const makeDummyMats = () => {
  const mat = new THREE.MeshBasicMaterial({ color: 0x888888 });
  return new Proxy({}, {
    get(_, prop) {
      if (prop === 'suitWhite' || prop === 'shipHullDark' || prop === 'screenBody') {
        const m = new THREE.MeshBasicMaterial({ color: 0xcccccc });
        return m;
      }
      return mat;
    },
  });
};

// 1. Cyber-Arms 5th Cyberware Slot: Harmonic Mantis Blades & Choir Monowire Whip
{
  assert.equal(CYBERWARE_SLOTS.length, 5, '5 anatomical Cyberware slots including Cyber-Arms');
  assert.equal(CYBERWARE_IMPLANTS.length, 10, '10 Cyberware implants total');
  assert.ok(CYBERWARE_BY_ID.mantis_blades?.slot === 'arms');
  assert.ok(CYBERWARE_BY_ID.monowire?.slot === 'arms');

  const legacy = readCyberware({ owned: ['kerenzikov'], equipped: { neural: 'kerenzikov' } });
  assert.equal(legacy.equipped.arms, null, 'legacy cyberware saves initialize arms slot to null');

  const codex = new Codex({ persist: false, listen: false });
  const pack = new Pack(codex);
  pack.grant('blaster');
  pack.add('sungold', 90);
  pack.add('ferrite', 90);
  pack.add('quartz', 90);
  pack.add('beryl', 90);
  pack.add('core', 6);

  assert.equal(pilotStats(pack)['Cyber-Arm'], 'Gauntlet');
  assert.equal(craftCyberware(pack, 'mantis_blades'), true, 'fabricates & installs Mantis Blades');
  assert.equal(pilotStats(pack)['Cyber-Arm'], 'Mantis Blades');
  const mMods = computeCyberwareMods(codex);
  assert.equal(mMods.meleeArm, 'mantis');
  assert.equal(mMods.meleeDmgMul, 1.8);
  assert.equal(mMods.meleeLunge, 6.5);
  assert.equal(mMods.meleeKillDashRefill, true);

  // Live 3D exoMelee() with Mantis Blades: forward magnetic lunge, Solar burn, kill dash refill & 3D arcs
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 300);
  camera.position.set(0, 2, 0);
  camera.lookAt(0, 2, -10);
  camera.updateMatrixWorld(true);
  const mats = makeDummyMats();
  const played = [];
  const breachDeck = new BreachDeck();
  breachDeck.ram = 20;
  const wingman = new PipWingman(scene, { mode: 'echo' });
  wingman.active = true;
  wingman.pos.set(1, 2, 0);
  const controls = {
    pos: new THREE.Vector3(0, 0, 0),
    vel: new THREE.Vector3(),
    yaw: 0,
    pitch: 0,
    dashCharges: 0,
    dashMax: 2,
    tether: null,
    trigger: false,
    adsActive: false,
    parkourFlow: 0,
    keys: new Set(),
  };
  const foeFar = { pos: new THREE.Vector3(0, 1.2, -7.2), vel: new THREE.Vector3(), hp: 40, maxHp: 120, dead: false, burnT: 0, cryoT: 0, voidT: 0, primed: 0 };
  const foeSide = { pos: new THREE.Vector3(4.5, 1.2, -6.0), vel: new THREE.Vector3(), hp: 180, maxHp: 180, dead: false, burnT: 0, cryoT: 3.5, voidT: 0, primed: 0 };
  let aegisBroken = false;
  const boss = { pos: new THREE.Vector3(-3.0, 1.5, -7.5), vel: new THREE.Vector3(), hp: 400, maxHp: 400, dead: false, boss: true, burnT: 0, cryoT: 0, voidT: 0, primed: 0 };
  const gear = new Gear(scene, {
    mats, camera, controls, pack,
    deposits: { list: [], update() {}, reset() {} },
    wardens: {
      members: [boss],
      damage(w, d) { w.hp = Math.max(0, w.hp - d); if (w.hp <= 0) w.dead = 1; },
      destabilizeAegis() { aegisBroken = true; return true; },
      reset() {},
    },
    encounters: {
      foes: [foeFar, foeSide],
      _sheltered: false,
      damage(f, d) { f.hp = Math.max(0, f.hp - d); if (f.hp <= 0) f.dead = true; return d; },
      pullFoe(f, to, amt) { f.pos.lerp(to, Math.min(0.5, amt * 0.08)); },
    },
    outside: { mesaTop: () => null },
    solids: [],
    ground: () => 0,
    sound: { play(name) { played.push(name); } },
    hud: { update() {}, refresh() {}, hitMark() {}, damagePop() {}, gain() {} },
    flash() {},
    on: { style() {}, haptic() {}, disturb() {}, milestone() {} },
  });
  gear.allowed = true;
  gear.breachDeck = breachDeck;
  gear.wingman = wingman;
  gear.cyberMods = computeCyberwareMods(codex);

  const mantisRes = gear.exoMelee();
  assert.equal(mantisRes.ok, true);
  assert.equal(mantisRes.arm, 'mantis');
  assert.equal(mantisRes.lunged, true, 'Mantis Blades magnetically lunge into range');
  assert.ok(controls.pos.z < -2, 'player position advances forward on Mantis lunge');
  assert.equal(foeFar.dead, true, 'high-damage Mantis Solar slash eliminates target');
  assert.equal(controls.dashCharges, 1, 'Mantis Blade takedown refills 1 Exo-Dash charge');
  assert.equal(gear.meleeArcGroup.visible, true, 'Mantis 3D slash arc activates');
  assert.ok(played.includes('mantisSlash'), 'Mantis slash plays mantisSlash audio cue');

  // Switch to Choir Monowire Whip: 11.5 m wide cleave, RAM siphon, Aegis crack & status spread!
  assert.equal(craftCyberware(pack, 'monowire'), true);
  assert.equal(equipCyberware(pack, 'monowire', { install: true }), true);
  assert.equal(pilotStats(pack)['Cyber-Arm'], 'Monowire Whip');
  gear.cyberMods = computeCyberwareMods(codex);
  controls.pos.set(0, 0, 0);
  gear._meleeCool = 0;
  const ramBefore = breachDeck.ram;
  const whipRes = gear.exoMelee();
  assert.equal(whipRes.arm, 'monowire');
  assert.equal(whipRes.hits, 2, 'Monowire cleaves both wide-angle Raider & distant Warden Overlord');
  assert.equal(whipRes.ramSiphoned, 40, 'Monowire siphons +20 Breach RAM per struck hostile');
  assert.equal(breachDeck.ram, ramBefore + 58, 'Monowire (+40) + Cryo-Void Fracture Echo (+18) refills Suit RAM');
  assert.equal(whipRes.aegisBroken, true, 'Monowire destabilizes Sovereign Overlord Aegis');
  assert.ok(boss.cryoT > 0 && foeSide.voidT > 0 && played.includes('reactionFracture'), 'Monowire spreads Cryo & Void Tether across squad and detonates Cryo-Void Fracture');
  assert.ok(played.includes('monowireWhip'), 'Monowire plays monowireWhip audio cue');
  assert.ok(wingman.echoCount >= 1, 'PIP-1 Harmonic Echo Twin mirrored the Cyber-Arm strike');
  assert.ok(played.includes('wingmanEcho'), 'PIP-1 Echo played wingmanEcho audio cue');
  gear.reset();
  assert.equal(gear.meleeArcGroup.visible, false, 'gear.reset() hides melee arc FX');
}

// 2. Floating Harmonic Aether Sky-Islands + 10th Kestrel Trophy Relic (Aether Crown)
{
  assert.equal(SKY_ISLAND_SITES.length, 3, '3 Floating Harmonic Aether Sky-Islands defined');
  assert.equal(SKY_ISLAND_EXCLUSIONS.length, 3);
  assert.ok(FRONTIER_EXCLUSIONS.length >= 16, 'Sky-Island exclusions registered in FRONTIER_EXCLUSIONS');
  assert.equal(TROPHY_SPECS.length, 18, '18 Expedition Relics including Aether Crown, Choir Key, Glimmer Crest, Titan Crest, Dreadnought Core, Crucible Crown, Admiral Astrolabe, Convoy Crest & Equinox Prism');

  const scene = new THREE.Scene();
  const skyIslands = new SkyIslandNetwork(scene, { mats: makeDummyMats(), ground: () => 2 });
  assert.equal(skyIslands.islands.length, 3);
  assert.equal(skyIslands.obstacles.length, 3, 'every floating island provides a walkable summit deck obstacle');
  for (const isl of skyIslands.islands) {
    assert.ok(isl.deckY >= 28, `${isl.id} floats high above Serath terrain`);
    assert.ok(isl.deckObstacle.y0 > 20, `${isl.id} deck obstacle sits high above ground traffic`);
  }

  // Ascension Updraft Column lifts Exo-Suit smoothly upward and refills jetpack fuel
  const controls = {
    mode: 'walk',
    pos: skyIslands.islands[0].updraftPos.clone().add(new THREE.Vector3(0, 1, 0)),
    vel: new THREE.Vector3(),
    vy: 0,
    grounded: true,
    jetFlight: false,
    jetFuel: 0.2,
    addParkourFlow() {},
  };
  let updraftHits = 0;
  const sounds = [];
  skyIslands.update(0.1, 1.0, {
    visible: true,
    controls,
    sound: { play(n) { sounds.push(n); } },
    onUpdraft: () => { updraftHits++; },
  });
  assert.ok(controls.vy >= AETHER_UPDRAFT_VY, 'Ascension Updraft imparts strong upward lift');
  assert.ok(controls.jetFuel > 0.2 && controls.jetFlight, 'Ascension Updraft refills jetpack and engages flight');
  assert.equal(updraftHits, 1);
  assert.ok(sounds.includes('aetherLift'));
  assert.ok(AETHER_UPDRAFT_RADIUS >= 5);

  // Claiming all 3 beacons records codex.skyIslands, milestones, lore log & lights 10th Relic
  const codex = new Codex({ persist: false, listen: false });
  const pedestal = new TrophyPedestal(scene, { mats: makeDummyMats() });
  assert.equal(pedestal.sync(codex), 0);

  for (const isl of skyIslands.islands) {
    const claim = skyIslands.claim(isl.id);
    assert.equal(claim.first, true);
    assert.equal(codex.recordSkyIsland(isl.id), true);
  }
  assert.equal(codex.skyIslands.size, 3);
  assert.equal(codex.logs.has('aetherIsles'), true);
  assert.equal(codex.milestones.has('aetherWalker'), true);
  assert.equal(codex.milestones.has('aetherMaster'), true);
  assert.equal(pedestal.slots.find((s) => s.id === 'skyIsland')?.unlocked, false);
  pedestal.sync(codex);
  assert.equal(pedestal.slots.find((s) => s.id === 'skyIsland')?.unlocked, true, '10th Aether Crown Relic lights up');

  // Backup validation & idempotent reset/sync
  assert.equal(validateCodexBackup({ skyIslands: ['aether-solar'] }).ok, true);
  assert.equal(validateCodexBackup({ skyIslands: [123] }).ok, false);
  skyIslands.reset();
  assert.equal(skyIslands.claimedCount, 0);
  skyIslands.syncClaimed(codex.skyIslands);
  assert.equal(skyIslands.claimedCount, 3);
  skyIslands.dispose();
}

// 3. Complete 4-Element Mythic Armory Quartet: Glacier (Cryo) & Eclipse (Void)
{
  assert.equal(FRAMES.length, 12, '12 total blaster frames including Mythic Glacier & Eclipse');
  const glacier = FRAMES.find((f) => f.id === 'glacier');
  const eclipse = FRAMES.find((f) => f.id === 'eclipse');
  assert.ok(glacier && glacier.tier === 'Mythic' && glacier.element === 'cryo');
  assert.ok(eclipse && eclipse.tier === 'Mythic' && eclipse.element === 'void');

  const mats = makeDummyMats();
  assert.ok(buildFrameModel(mats, glacier).userData.tip, 'Glacier 3D weapon model builds cleanly');
  assert.ok(buildFrameModel(mats, eclipse).userData.tip, 'Eclipse 3D weapon model builds cleanly');
  assert.doesNotMatch(frameArt('glacier'), /undefined/);
  assert.doesNotMatch(frameArt('eclipse'), /undefined/);
  assert.notEqual(frameArt('glacier'), frameArt('eclipse'));

  const codex = new Codex({ persist: false, listen: false });
  const pack = new Pack(codex);
  pack.grant('blaster');
  assert.equal(frameUnlocked(codex, 'glacier'), false);
  assert.equal(frameUnlocked(codex, 'eclipse'), false);
  codex.recordSkyIsland('aether-solar');
  codex.recordSkyRail('rail-grove');
  assert.equal(frameUnlocked(codex, 'glacier'), true, 'Aether Sky-Island unlocks Mythic Glacier');
  assert.equal(frameUnlocked(codex, 'eclipse'), true, 'Sky-Rail traversal unlocks Mythic Eclipse');

  // Live Glacier 8 m Glacial Shatter Nova & Eclipse Void Crit Implode + Shield/RAM siphon
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 300);
  const played = [];
  const breachDeck = new BreachDeck();
  breachDeck.ram = 40;
  const wA = { pos: new THREE.Vector3(0, 2, -10), vel: new THREE.Vector3(), hp: 300, maxHp: 300, dead: 0, cryoT: 0, burnT: 0, voidT: 0, primed: 0 };
  const wB = { pos: new THREE.Vector3(4, 2, -10), vel: new THREE.Vector3(), hp: 300, maxHp: 300, dead: 0, cryoT: 0, burnT: 0, voidT: 0, primed: 0 };
  const gear = new Gear(scene, {
    mats, camera,
    controls: { pos: new THREE.Vector3(0, 0, 0), vel: new THREE.Vector3(), tether: null, trigger: false, parkourFlow: 0 },
    pack,
    deposits: { list: [], update() {}, reset() {} },
    wardens: {
      members: [wA, wB],
      damage(w, d) { w.hp = Math.max(0, w.hp - d); },
      reset() {},
    },
    outside: { mesaTop: () => null },
    solids: [],
    ground: () => 0,
    sound: { play(name) { played.push(name); } },
    hud: { update() {}, refresh() {}, hitMark() {}, damagePop() {}, gain() {} },
    flash() {},
    on: { style() {}, haptic() {}, disturb() {}, milestone() {} },
  });
  gear.breachDeck = breachDeck;

  // Glacier first hit chills, second hit triggers 8 m Glacial Shatter Nova hitting wB
  equipFrame(pack, 'glacier');
  gear._strike({ frame: glacier, damage: 40 }, wA, false, new THREE.Vector3(0, 0, -1));
  assert.ok(wA.cryoT > 0, 'Glacier chills target on first hit');
  assert.equal(wB.hp, 300, 'no nova before target is chilled');
  gear._strike({ frame: glacier, damage: 40 }, wA, false, new THREE.Vector3(0, 0, -1));
  assert.ok(wB.hp < 300 && wB.cryoT > 0, 'Glacier Shatter Nova damages and chills nearby warden');
  assert.ok(played.includes('glacierShatter'));

  // Eclipse weakpoint crit implodes wB inward and siphons +8 Shield & +6 Breach RAM
  equipFrame(pack, 'eclipse');
  gear.shield = 50;
  gear.shieldMax = 100;
  wB.pos.set(4.5, 2, -10);
  const distBefore = wB.pos.distanceTo(wA.pos);
  const ramBefore = breachDeck.ram;
  gear._strike({ frame: eclipse, damage: 30 }, wA, true, new THREE.Vector3(0, 0, -1));
  assert.ok(wB.pos.distanceTo(wA.pos) < distBefore, 'Eclipse crit pulls nearby foe inward');
  assert.equal(gear.shield, 58, 'Eclipse crit siphons +8 Suit Shield');
  assert.equal(breachDeck.ram, ramBefore + 14, 'Eclipse crit siphons +6 Breach RAM (+8 Choir Reliquary Harmonic Conduit)');
  assert.ok(played.includes('eclipsePulse'));
}

// 4. Split-Fiction PIP-1 Wingman 4th Protocol: Harmonic Echo Twin
{
  assert.ok(WINGMAN_MODES.echo && WINGMAN_MODE_IDS.includes('echo'), 'echo protocol registered in WINGMAN_MODES');
  const scene = new THREE.Scene();
  const wm = new PipWingman(scene, { mode: 'echo' });
  wm.active = true;
  wm.pos.set(0, 2, 0);
  assert.equal(wm.echoActive, true);
  assert.equal(wm.echoReady, true);

  const target = { pos: new THREE.Vector3(0, 2, -12), hp: 200, dead: false, voidT: 0, burnT: 0, cryoT: 0, primed: 0 };
  const hitLog = [];
  const res = wm.echoStrike(target, {
    sourceElement: 'solar',
    damage: 60,
    isWarden: false,
    encounters: { damage(f, d, opts) { f.hp -= d; hitLog.push({ d, el: opts.element }); } },
    sound: { play() {} },
  });
  assert.equal(res.mirrorElement, 'void', 'Solar strike mirrors to Void');
  assert.equal(res.damage, 27);
  assert.equal(hitLog[0].el, 'void');
  assert.ok(target.voidT > 0 && target.primed > 0);
  assert.equal(wm.echoReady, false, 'Echo respects cooldown');
  wm.update(2.0, 2.0, { visible: true, unlocked: true, playerPos: new THREE.Vector3(0, 0, 0), playerYaw: 0 });
  assert.equal(wm.echoReady, true, 'Echo recovers after cooldown');
  const resCryo = wm.echoStrike(target, {
    sourceElement: 'cryo',
    damage: 50,
    isWarden: false,
    encounters: { damage(f, d, opts) { f.hp -= d; hitLog.push({ d, el: opts.element }); } },
  });
  assert.equal(resCryo.mirrorElement, 'arc', 'Cryo strike mirrors to Arc');
  wm.dispose();
}

// 5. No Man's Sky Exocraft Tech Module Bay + Live SpeederBike & Rover Mods
{
  assert.equal(EXOCRAFT_MODS.length, 4);
  assert.equal(EXOCRAFT_MOD_IDS.length, 4);
  assert.equal(MAX_EQUIPPED_EXOCRAFT_MODS, 2);
  for (const m of EXOCRAFT_MODS) assert.equal(EXOCRAFT_MOD_BY_ID[m.id], m);

  const codex = new Codex({ persist: false, listen: false });
  const pack = new Pack(codex);
  assert.equal(craftExocraftModBlocked(pack, 'repulsor_overdrive'), 'cost');
  pack.add('ferrite', 90);
  pack.add('beryl', 90);
  pack.add('quartz', 90);
  pack.add('sungold', 90);
  pack.add('core', 4);

  assert.equal(craftExocraftMod(pack, 'repulsor_overdrive'), true);
  assert.equal(craftExocraftMod(pack, 'cryo_turret'), true);
  assert.equal(craftExocraftMod(pack, 'drift_capacitor'), true);
  assert.equal(exocraftModOwned(codex, 'drift_capacitor'), true);
  assert.deepEqual(equippedExocraftModIds(codex), ['repulsor_overdrive', 'cryo_turret'], '2-slot cap auto-fits first 2 mods');
  assert.equal(toggleExocraftMod(pack, 'drift_capacitor', { equip: true }), true, 'fitting 3rd mod swaps oldest slot cleanly');
  assert.deepEqual(equippedExocraftModIds(codex), ['cryo_turret', 'drift_capacitor']);

  const mods = computeExocraftMods(codex);
  assert.equal(mods.weaponDmgMul, 1.3);
  assert.equal(mods.weaponHeatMul, 0.75);
  assert.equal(mods.weaponCryoSec, 4.0);
  assert.equal(mods.driftChargeMul, 1.45);
  assert.equal(mods.shockwaveRadius, 13.0);
  assert.equal(mods.driftShield, 20);

  // Field Pack Deploy tab renders Exocraft Tech Bay & backup validator accepts exocraftMods
  const techHtml = packPage(pack, 'tech', null);
  assert.match(techHtml, /Exocraft Tech Bay/);
  assert.match(techHtml, /Repulsor Overdrive Coils/);
  assert.match(techHtml, /data-toggle-exocraft="cryo_turret"/);
  assert.equal(validateCodexBackup({ exocraftMods: { owned: ['repulsor_overdrive'], equipped: ['repulsor_overdrive'] } }).ok, true);
  assert.equal(validateCodexBackup({ exocraftMods: { owned: [99] } }).ok, false);
  assert.deepEqual(readExocraftMods({ owned: ['cryo_turret', 'fake'], equipped: ['cryo_turret', 'drift_capacitor'] }), {
    owned: ['cryo_turret'],
    equipped: ['cryo_turret'],
  });

  // Live SpeederBike & Rover apply Exocraft Tech Mods to hop lift, heat & top speed
  const scene = new THREE.Scene();
  const mats = makeDummyMats();
  const world = { floorAt: () => 0, free: () => true };
  const spParts = buildSpeeder(scene, mats, new THREE.Vector3(0, 0, 0));
  const speeder = new SpeederBike(spParts, world);
  const rvParts = buildRover(scene, mats, new THREE.Vector3(8, 0, 0));
  const rover = new Rover(rvParts.group, rvParts.wheels, world);
  const cam = new THREE.PerspectiveCamera(70, 1, 0.1, 300);

  toggleExocraftMod(pack, 'repulsor_overdrive', { equip: true });
  const overMods = computeExocraftMods(codex);
  speeder.setExocraftMods(overMods);
  rover.setExocraftMods(overMods);
  speeder.update(0.016, { keys: new Set(['Space']) }, cam);
  assert.ok(speeder.vy > 13, `Repulsor Overdrive boosts Speeder hop lift (${speeder.vy})`);
  rover.update(0.016, { keys: new Set(['Space']) }, cam);
  assert.ok(rover.vy > 9.5, `Repulsor Overdrive boosts Rover hop lift (${rover.vy})`);
}

// 6. Sky Run "Aether" Updraft-Glide Twist, "Aether Spires" Easy Course & 8 New Audio Cues
{
  assert.ok(TWISTS.aether && TWISTS.aether.kit === 'aethers');
  const idx = COURSES.findIndex((c) => c.name === 'Aether Spires');
  assert.ok(idx >= 0, 'Aether Spires course registered');
  const course = COURSES[idx];
  assert.equal(course.twist, 'aether');
  assert.equal(courseDifficulty(course).name, 'Easy', 'Aether Spires fills rare Easy tier');
  assert.ok(aetherWindAt(0, idx).y > 0, 'Aether updraft lifts kite');
  assert.equal(aetherRideAt(0), AETHER.floor);
  assert.equal(aetherRideAt(1), AETHER.peak);
  assert.ok(aetherRadius(course, 1) > course.radius, 'Aether Glide expands gate catch radius');

  const r = new Flight(idx);
  r.y = 4;
  for (let i = 0; i < 60; i++) r.step(1 / 120, 0, 0.4, false);
  assert.ok(r.aether > 0.3 && r.ride > 1, 'flying high charges Aether Glide pace');

  const raceScene = new THREE.Scene();
  const rw = new Raceway(raceScene);
  rw.setCourse(idx, course.look.canyon, 'aethers');
  assert.equal(rw.blocks.length, 3, 'aethers scenery kit builds 3 track blocks cleanly');

  for (const cueName of ['mantisSlash', 'monowireWhip', 'aetherLift', 'aetherBeacon', 'glacierShatter', 'eclipsePulse', 'wingmanEcho', 'exocraftMod']) {
    assert.equal(typeof CUES[cueName], 'function', `${cueName} audio cue registered`);
  }
}

console.log('aetherChrome: all Cyber-Arms, Aether Sky-Islands, Mythic Glacier/Eclipse, PIP-1 Echo, Exocraft Mods & Sky Run Aether tests passed');
