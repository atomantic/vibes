// Pure-Node unit tests for the Prism Horizon AAA expansion:
// 1. Borderlands 4 Tactical Ordnance Arsenal (Frag, Solar MIRV, Cryo Stasis Dome, Void Seeker Swarm)
// 2. Serath Harmonic Sky-Rail Network (3 lines, boarding, overdrive, reverse, launch, traversal & 9th Relic)
// 3. Cyberpunk Cyberware 4th Anatomical Slot (Tactical Optics: Kiroshi Oracle & Smart-Link Ballistic)
// 4. Starship Tech Modules #9 & #10 (Prismatic Phase Splitter & Chrono-Vector Afterburners)
// 5. Deep-Space Anomaly Solar Slipstream Boost Rings (3-ring chain bonus)
// 6. Sky Run "Prism" Chord-Conduit Twist & "Prism Conduit" Course + 9 Procedural Audio Cues
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';
registerThreeLoader();

import assert from 'node:assert/strict';

const THREE = await import('three');
const { Codex, validateCodexBackup } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const {
  ORDNANCE_SPECS, ORDNANCE_IDS, ORDNANCE_BY_ID,
  readOrdnance, ordnanceOwned, equippedOrdnance,
  craftOrdnanceBlocked, craftOrdnance, equipOrdnance, cycleOrdnance,
} = await import('../src/ordnance.js');
const { ordnanceArt } = await import('../src/packArt.js');
const { packPage } = await import('../src/packView.js');
const { Gear } = await import('../src/gear.js');
const {
  SkyRailNetwork, SKY_RAIL_LINES,
  RAIL_CRUISE_SPEED, RAIL_OVERDRIVE_SPEED, RAIL_ATTACH_DIST,
} = await import('../src/skyRails.js');
const { SKY_RAIL_PYLON_EXCLUSIONS, FRONTIER_EXCLUSIONS } = await import('../src/worldData.js');
const { TrophyPedestal, TROPHY_SPECS } = await import('../src/trophies.js');
const {
  CYBERWARE_SLOTS, CYBERWARE_IMPLANTS, CYBERWARE_BY_ID,
  computeCyberwareMods, craftCyberware, equipCyberware, equippedCyberwareIds,
} = await import('../src/cyberware.js');
const { pilotStats } = await import('../src/pilot.js');
const {
  SHIP_MODS, craftShipMod, toggleShipMod, effectiveShipSpec,
} = await import('../src/ships.js');
const { SpaceMiner } = await import('../src/spaceMining.js');
const { DeepSpaceAnomaly, SLIPSTREAM_RING_REWARD } = await import('../src/deepSpaceAnomalies.js');
const { Flight, COURSES, TWISTS, PRISM, prismChordAt, prismRideAt } = await import('../src/flight.js');
const { CUES } = await import('../src/cues.js');

mockLocalStorage();

// 1. Tactical Ordnance Arsenal: pure catalog, crafting, swapping, Armory UI & live 3D simulation
{
  assert.equal(ORDNANCE_SPECS.length, 4, '4 distinct Tactical Ordnance payloads');
  assert.deepEqual(ORDNANCE_IDS, ['frag', 'mirv', 'stasis', 'seeker']);
  for (const o of ORDNANCE_SPECS) {
    assert.ok(ORDNANCE_BY_ID[o.id] === o);
    assert.doesNotMatch(ordnanceArt(o.id), /undefined/);
  }
  assert.equal(new Set(ORDNANCE_IDS.map((id) => ordnanceArt(id))).size, 4, 'distinct SVG art per ordnance');

  const codex = new Codex({ persist: false, listen: false });
  const pack = new Pack(codex);
  assert.equal(ordnanceOwned(codex, 'frag'), true, 'Resonance Frag owned by default');
  assert.equal(equippedOrdnance(codex).id, 'frag');
  assert.equal(craftOrdnanceBlocked(pack, 'mirv'), 'cost');

  pack.add('sungold', 90);
  pack.add('ferrite', 90);
  pack.add('beryl', 90);
  pack.add('quartz', 90);
  pack.add('core', 6);
  pack.grant('blaster');

  assert.equal(craftOrdnance(pack, 'mirv'), true, 'fabricates Solar MIRV Cluster');
  assert.equal(equippedOrdnance(codex).id, 'mirv', 'crafting auto-equips newly fabricated ordnance');
  assert.equal(craftOrdnance(pack, 'stasis'), true, 'fabricates Cryo Stasis Dome');
  assert.equal(craftOrdnance(pack, 'seeker'), true, 'fabricates Void Seeker Swarm');
  assert.equal(equippedOrdnance(codex).id, 'seeker');

  assert.equal(equipOrdnance(pack, 'frag'), true);
  assert.equal(cycleOrdnance(pack, 1).id, 'mirv', 'cycleOrdnance advances through owned payloads');
  assert.equal(cycleOrdnance(pack, 1).id, 'stasis');
  assert.equal(cycleOrdnance(pack, 1).id, 'seeker');
  assert.equal(cycleOrdnance(pack, 1).id, 'frag');

  const armoryHtml = packPage(pack, 'armory', 'rook');
  assert.match(armoryHtml, /Tactical Ordnance/);
  assert.match(armoryHtml, /Solar MIRV Cluster/);
  assert.match(armoryHtml, /Cryo Stasis Dome/);
  assert.match(armoryHtml, /Void Seeker Swarm/);

  // Codex persistence & backup validation round-trip
  assert.equal(validateCodexBackup({ ordnance: { owned: ['frag', 'mirv'], equipped: 'mirv' } }).ok, true);
  assert.equal(validateCodexBackup({ ordnance: { owned: [42] } }).ok, false, 'rejects malformed ordnance');
  assert.deepEqual(readOrdnance({ owned: ['mirv', 'bogus'], equipped: 'mirv' }), { owned: ['frag', 'mirv'], equipped: 'mirv' });

  // Live 3D Gear execution of MIRV, Cryo Stasis Dome, Void Seeker Swarm & Smart-Link cooldown cut
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 500);
  camera.position.set(0, 2, 0);
  camera.lookAt(0, 2, -10);
  camera.updateMatrixWorld(true);
  const mat = new THREE.MeshBasicMaterial({ color: 0x888888 });
  const mats = new Proxy({}, { get: () => mat });
  const played = [];
  const foeA = { pos: new THREE.Vector3(0, 1.2, -12), vel: new THREE.Vector3(4, 0, 0), hp: 200, maxHp: 200, dead: false, cryoT: 0, burnT: 0 };
  const patrolA = { pos: new THREE.Vector3(2, 6, -15), hp: 100, alive: true };
  let aegisBroken = false;
  const bossA = { pos: new THREE.Vector3(-2, 3, -14), hp: 500, maxHp: 500, dead: false, boss: true, cryoT: 0, burnT: 0, voidT: 0 };
  const controls = { pos: new THREE.Vector3(0, 0, -10), vel: new THREE.Vector3(), yaw: 0, pitch: 0, tether: null, trigger: false, adsActive: false, parkourFlow: 0, keys: new Set() };
  const hud = { update() {}, refresh() {}, hitMark() {}, damagePop() {}, gain() {} };
  const gear = new Gear(scene, {
    mats, camera, controls, pack,
    deposits: { list: [], update() {}, reset() {} },
    wardens: {
      members: [bossA],
      damage(w, d) { w.hp = Math.max(0, w.hp - d); },
      destabilizeAegis() { aegisBroken = true; return true; },
      reset() {},
    },
    encounters: {
      foes: [foeA],
      _sheltered: false,
      damage(f, d) { f.hp = Math.max(0, f.hp - d); return d; },
      shatterNear(pos, r, dmg, { element } = {}) {
        let n = 0;
        for (const f of [foeA]) {
          if (!f.dead && f.pos.distanceTo(pos) <= r) {
            f.hp -= dmg;
            if (element === 'cryo') f.cryoT = 4;
            if (element === 'solar') f.burnT = 4;
            n++;
          }
        }
        return n;
      },
    },
    patrols: {
      drones: [patrolA],
      damage(dr, d) { dr.hp -= d; if (dr.hp <= 0) dr.alive = false; },
    },
    outside: { mesaTop: () => null },
    solids: [],
    ground: () => 0,
    sound: { play(name) { played.push(name); } },
    hud,
    flash() {},
    on: { style() {}, haptic() {}, disturb() {}, milestone() {} },
  });
  gear.allowed = true;

  // Test Solar MIRV Cluster
  equipOrdnance(pack, 'mirv');
  gear.grenadeCool = 0;
  assert.equal(gear.throwGrenade(), true, 'MIRV throws');
  gear.grenadeState.pos.set(0, 1.5, -12);
  gear._detonateGrenade();
  assert.ok(played.includes('mirvSplit'), 'MIRV plays mirvSplit cue');
  assert.equal(gear.mirvBombs.filter((m) => m.active).length, 4, 'MIRV spawns 4 active sub-munitions');
  for (let i = 0; i < 40; i++) gear._stepGrenade(0.05);
  assert.equal(gear.mirvBombs.filter((m) => m.active).length, 0, 'all MIRV sub-munitions detonate cleanly');

  // Test Cryo Stasis Dome
  equipOrdnance(pack, 'stasis');
  gear.grenadeCool = 0;
  gear.shield = 50;
  gear.shieldMax = 100;
  assert.equal(gear.throwGrenade(), true, 'Cryo Stasis Dome throws');
  gear.grenadeState.pos.set(0, 0.5, -11);
  gear._detonateGrenade();
  assert.equal(gear.stasisField.active, true, 'Cryo Stasis geodesic dome activates');
  assert.ok(played.includes('stasisDeploy'), 'Cryo Stasis plays stasisDeploy cue');
  const shieldBeforeStasis = gear.shield;
  const foeSpeedBefore = foeA.vel.length();
  gear._stepGrenade(0.5);
  assert.ok(gear.shield > shieldBeforeStasis, 'player restores Suit Shield inside Cryo Stasis Dome');
  assert.ok(foeA.vel.length() < foeSpeedBefore, 'Raiders inside Cryo Stasis Dome are slowed');
  assert.ok(foeA.cryoT > 0, 'Raiders inside Cryo Stasis Dome receive Cryo chill');

  // Test Void Seeker Swarm (hits Wardens, cracks Sovereign Aegis, and hits Aerial Patrols)
  equipOrdnance(pack, 'seeker');
  gear.grenadeCool = 0;
  patrolA.hp = 100;
  patrolA.alive = true;
  bossA.hp = 500;
  bossA.dead = false;
  const patrolHpBefore = patrolA.hp;
  assert.equal(gear.throwGrenade(), true, 'Void Seeker Swarm launches');
  assert.ok(played.includes('seekerLaunch'), 'Seekers play seekerLaunch cue');
  assert.equal(gear.seekers.filter((s) => s.active).length, 3, '3 homing Void Seekers launch');
  for (let i = 0; i < 80; i++) gear._stepGrenade(0.05);
  assert.equal(gear.seekers.filter((s) => s.active).length, 0, 'all 3 Void Seekers detonate cleanly');
  assert.ok(played.includes('seekerImpact'), 'Seekers play seekerImpact cue');
  assert.equal(aegisBroken, true, 'Void Seeker destabilizes Sovereign Overlord Aegis');
  assert.ok(patrolA.hp < patrolHpBefore, 'Void Seeker tracks and damages Aerial Sentinel Patrol');

  // Smart-Link Ballistic Optics cuts ordnance cooldown by 28%
  craftCyberware(pack, 'smart_link');
  gear.refresh();
  equipOrdnance(pack, 'frag');
  gear.grenadeCool = 0;
  gear.throwGrenade();
  assert.ok(gear.grenadeCool < 5.2, `Smart-Link cuts Frag cooldown (~5.04s), got ${gear.grenadeCool}`);
  gear.reset();
  assert.equal(gear.stasisField.active, false, 'gear.reset() clears stasis field');
}

// 2. Serath Harmonic Sky-Rail Network + 9th Kestrel Trophy Relic ("Rail Crest")
{
  assert.equal(SKY_RAIL_LINES.length, 3, '3 Harmonic Sky-Rail lines across Serath');
  assert.equal(SKY_RAIL_PYLON_EXCLUSIONS.length, 15, '15 pylon exclusion footprints (5 per line)');
  assert.ok(SKY_RAIL_PYLON_EXCLUSIONS.every((e) => e.scatter === 0), 'Sky-Rail pylons keep scatter:0 so crystal indices stay stable');
  assert.ok(FRONTIER_EXCLUSIONS.length >= SKY_RAIL_PYLON_EXCLUSIONS.length);
  assert.equal(TROPHY_SPECS.length, 18, '18 Expedition Relics including Rail Crest, Aether Crown, Choir Key, Glimmer Crest, Titan Crest, Dreadnought Core, Crucible Crown, Admiral Astrolabe, Convoy Crest & Equinox Prism');

  const scene = new THREE.Scene();
  const rails = new SkyRailNetwork(scene, { ground: () => 0 });
  assert.equal(rails.lines.length, 3);
  assert.equal(rails.terminals.length, 6, '2 boarding terminals per Sky-Rail line');
  assert.equal(rails.obstacles.length, 15, 'solid obstacle footprint per pylon');

  const controls = {
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    vy: 0,
    yaw: 0,
    grounded: true,
    mode: 'walk',
    keys: new Set(),
    dashCharges: 0,
    dashMax: 2,
    jetFuel: 0.2,
    skyRail: null,
    flow: 0,
    addParkourFlow() { this.flow++; },
  };
  const cues = [];
  const sound = { play(name) { cues.push(name); } };
  let skillGain = 0;
  const actionSkills = { addCharge(n) { skillGain += n; } };

  // Mid-air proximity latch within RAIL_ATTACH_DIST
  const samplePt = rails.lines[0].samples[10].pos;
  controls.pos.copy(samplePt).add(new THREE.Vector3(0, RAIL_ATTACH_DIST * 0.5, 0));
  const latched = rails.attachNearest(controls.pos, { controls, sound });
  assert.ok(latched, 'mid-air proximity latch boards nearest rail');
  assert.equal(rails.riding, true);
  assert.ok(cues.includes('railLatch'));

  // Overdrive grind accelerates above RAIL_CRUISE_SPEED toward RAIL_OVERDRIVE_SPEED
  controls.keys.add('ShiftLeft');
  for (let i = 0; i < 20; i++) rails.update(0.05, i * 0.05, { controls, sound, actionSkills });
  assert.ok(rails.activeRide.speed > RAIL_CRUISE_SPEED + 4 && rails.activeRide.speed <= RAIL_OVERDRIVE_SPEED + 0.1,
    `Overdrive speed climbs toward ${RAIL_OVERDRIVE_SPEED} m/s (got ${rails.activeRide.speed.toFixed(1)})`);
  assert.ok(rails.speedFx > 0.5, 'Overdrive drives uSpeedFx speed-lines');
  controls.keys.delete('ShiftLeft');

  // Mid-rail direction reversal via KeyS
  const dirBefore = rails.activeRide.dir;
  rails.activeRide.reverseCool = 0;
  controls.keys.add('KeyS');
  rails.update(0.05, 1.5, { controls, sound, actionSkills });
  controls.keys.delete('KeyS');
  assert.equal(rails.activeRide.dir, -dirBefore, 'KeyS reverses Sky-Rail travel direction');

  // Sky-Rail Launch refills dash/jetpack, adds Parkour Flow & +12% Action Skill
  assert.equal(rails.dismount({ launch: true, controls, sound, actionSkills }), true);
  assert.equal(rails.riding, false);
  assert.equal(controls.dashCharges, 2, 'Sky-Rail Launch refills Exo-Dash');
  assert.ok(controls.jetFuel > 0.5, 'Sky-Rail Launch boosts jetpack fuel');
  assert.equal(controls.flow, 1, 'Sky-Rail Launch grants Parkour Flow');
  assert.equal(skillGain, 12, 'Sky-Rail Launch grants +12% Action Skill charge');
  assert.ok(cues.includes('railLaunch'));

  // Full traversal from start terminal to end logs codex.skyRails & lights 9th Relic
  const codex = new Codex({ persist: false, listen: false });
  const pedestal = new TrophyPedestal(new THREE.Scene(), {});
  let traversedLine = null;
  rails.board(rails.lines[0], { u: 0.015, dir: 1, controls, sound });
  for (let i = 0; i < 400 && rails.riding; i++) {
    rails.update(0.05, i * 0.05, {
      controls, sound, actionSkills,
      onTraverse: (line) => {
        traversedLine = line;
        codex.recordSkyRail(line.id);
      },
    });
  }
  assert.ok(traversedLine?.id === 'rail-grove', 'full ride triggers onTraverse at opposite terminal');
  assert.equal(codex.skyRails.has('rail-grove'), true, 'codex records traversed Sky-Rail');
  assert.equal(codex.milestones.has('skyRail'), true, 'unlocks Rail Rider milestone');
  assert.equal(codex.logs.has('skyRail'), true, 'unlocks Sky-Rail transit log');
  assert.ok(cues.includes('railFinish'), 'plays railFinish fanfare');
  pedestal.sync(codex);
  assert.equal(pedestal.slots.find((s) => s.id === 'skyRail').unlocked, true, '9th Rail Crest Relic lights up');
  assert.equal(validateCodexBackup({ skyRails: ['rail-grove'] }).ok, true, 'backup validator accepts skyRails');
}

// 3. Cyberpunk Cyberware 4th Anatomical Slot (Tactical Optics)
{
  assert.equal(CYBERWARE_SLOTS.length, 5, '5 anatomical Cyberware slots including Tactical Optics & Cyber-Arms');
  assert.equal(CYBERWARE_IMPLANTS.length, 10, '10 total Cyberware implants');
  assert.ok(CYBERWARE_BY_ID.kiroshi_oracle && CYBERWARE_BY_ID.smart_link);

  const codex = new Codex({ persist: false, listen: false });
  const pack = new Pack(codex);
  pack.add('quartz', 80);
  pack.add('beryl', 80);
  pack.add('sungold', 80);
  pack.add('ferrite', 80);
  pack.add('core', 6);

  assert.equal(craftCyberware(pack, 'kiroshi_oracle'), true);
  assert.equal(equippedCyberwareIds(codex).includes('kiroshi_oracle'), true);
  const oracleMods = computeCyberwareMods(codex);
  assert.equal(oracleMods.visorSpeedMul, 1.4, 'Kiroshi Oracle boosts Visor scan speed +40%');
  assert.equal(oracleMods.taggedCritBonus, 0.3, 'Kiroshi Oracle adds +30% tagged crit damage');
  assert.equal(oracleMods.autoTagRadius, 42, 'Kiroshi Oracle enables 42 m radar auto-tag');
  assert.equal(pilotStats(pack)['Scan speed'], '140%', 'Pilot sheet reflects Kiroshi Oracle scan speed');

  assert.equal(craftCyberware(pack, 'smart_link'), true);
  assert.equal(equipCyberware(pack, 'smart_link', { install: true }), true);
  const smartMods = computeCyberwareMods(codex);
  assert.equal(smartMods.ordnanceCdMul, 0.72, 'Smart-Link cuts Ordnance cooldown 28%');
  assert.equal(smartMods.critRamRefund, 12, 'Smart-Link refunds +12 RAM per crit');
  assert.equal(validateCodexBackup({
    cyberware: { owned: ['kiroshi_oracle'], equipped: { neural: null, subdermal: null, legs: null, optics: 'kiroshi_oracle' } },
  }).ok, true, 'Codex backup accepts optics slot');
}

// 4. Starship Tech Modules #9 & #10 (Prismatic Phase Splitter & Chrono-Vector Afterburners)
{
  assert.equal(SHIP_MODS.length, 10, '10 craftable Starship Tech Modules');
  const codex = new Codex({ persist: false, listen: false });
  const pack = new Pack(codex);
  pack.add('quartz', 80);
  pack.add('beryl', 80);
  pack.add('sungold', 80);
  pack.add('ferrite', 80);
  pack.add('core', 6);

  assert.equal(craftShipMod(pack, 'prism_beams'), true);
  assert.equal(craftShipMod(pack, 'chrono_thrusters'), true);
  const spec = effectiveShipSpec('fighter', codex);
  assert.equal(spec.mods.beamPowerMul, 1.3);
  assert.equal(spec.mods.beamHeatMul, 0.75);
  assert.equal(spec.mods.beamChainRadius, 34);
  assert.equal(spec.mods.rollSurgeSec, 2.5);
  assert.ok(spec.mods.rollCdMul < 0.6, 'Chrono-Vector stacks with Fighter roll agility');

  // Verify live Chrono Roll Surge & Prismatic Phase Splitter chain arc in SpaceMining
  const r1 = { alive: true, shielded: false, pos: new THREE.Vector3(0, 0, -60), vel: new THREE.Vector3(), hitRadius: 12, hp: 10, maxHp: 10, name: 'Raider 1' };
  const r2 = { alive: true, shielded: false, pos: new THREE.Vector3(14, 0, -60), vel: new THREE.Vector3(), hitRadius: 12, hp: 10, maxHp: 10, name: 'Raider 2' };
  const hitLog = [];
  const miner = new SpaceMiner(new THREE.Scene(), {
    space: { asteroids: [] },
    combat: { targets: [r1, r2], raiders: [r1, r2], hitRaider(r, d) { hitLog.push([r.name, d]); r.hp -= d; } },
    pack,
  });
  miner.setShipSpec(spec);
  assert.equal(miner.triggerRollSurge(), true, 'Chrono-Vector Afterburners triggers Roll Surge');
  assert.ok(miner.beamOverclock >= 2.5, 'Roll Surge activates 2.5s Overdrive');

  miner.weapon = 'beam';
  const shuttle = {
    group: new THREE.Group(),
    forward: new THREE.Vector3(0, 0, -1),
  };
  miner._beamTick = 0.2;
  miner.update(0.05, { active: true, firing: true, shuttle });
  assert.ok(hitLog.some(([n]) => n === 'Raider 1') && hitLog.some(([n]) => n === 'Raider 2'),
    `Prismatic Phase Splitter chains beam hit onto nearby Raider 2: ${JSON.stringify(hitLog)}`);

  toggleShipMod(pack, 'prism_beams', { equip: false });
  assert.equal(effectiveShipSpec('fighter', codex).mods.beamChainRadius, 0);
}

// 5. Deep-Space Anomaly Solar Slipstream Boost Rings (3-ring chain bonus)
{
  const parent = new THREE.Group();
  const sys = { id: 'vespera-prime', name: 'Vespera Prime', tintHex: 0x68ecff };
  const anomaly = new DeepSpaceAnomaly(parent, sys);
  assert.equal(anomaly.slipstreamRings.length, 3, '3 Solar Slipstream Boost Rings spawn per anomaly sector');
  const events = [];
  for (const ring of anomaly.slipstreamRings) {
    anomaly.update(0.05, 1.0, ring.pos.clone(), {
      onSlipstreamRing: (_r, info) => events.push(info),
    });
  }
  assert.equal(events.length, 3, 'all 3 Slipstream Rings trigger cleanly');
  assert.equal(events[2].completed, true, '3rd ring completes Solar Slipstream Chain');
  assert.deepEqual(events[2].reward, SLIPSTREAM_RING_REWARD, 'awards +15 Sungold & +15 Beryl');
  assert.equal(anomaly.slipstreamCompleted, true);
}

// 6. Sky Run "Prism" Chord-Conduit Twist & 9 Procedural Audio Cues
{
  assert.ok(TWISTS.prism, 'TWISTS.prism exists');
  assert.equal(TWISTS.prism.kit, 'prisms');
  const idx = COURSES.findIndex((c) => c.twist === 'prism');
  assert.ok(idx >= 0, 'Prism Conduit course exists');
  assert.equal(COURSES[idx].name, 'Prism Conduit');

  const mid = prismChordAt({ x: 0, y: 0, d: 0 }, { x: 10, y: 4, d: 100 }, 50);
  assert.deepEqual(mid, { x: 5, y: 2 }, 'prismChordAt interpolates live gate-to-gate chord');
  assert.ok(prismRideAt(0) === PRISM.floor && prismRideAt(1) === PRISM.peak);

  const run = new Flight(idx);
  const dt = 1 / 120;
  // Flying right along the chord builds Prism Resonance > 0.5 and pace > 1.0
  for (let i = 0; i < 60; i++) {
    const chord = prismChordAt(null, run.gates[0], run.d);
    run.x = chord.x;
    run.y = chord.y;
    run.step(dt, 0, 0, false);
  }
  assert.ok(run.prism > 0.5 && run.ride > 1.05, `riding chord locks Prism Resonance (prism=${run.prism.toFixed(2)}, ride=${run.ride.toFixed(2)})`);

  // Verify all 9 new Prism Horizon procedural Web Audio cues exist
  for (const cueName of [
    'mirvSplit', 'stasisDeploy', 'seekerLaunch', 'seekerImpact',
    'railLatch', 'railLaunch', 'railFinish', 'slipstreamRing', 'prismLock',
  ]) {
    assert.equal(typeof CUES[cueName], 'function', `audio cue ${cueName} registered in CUES`);
  }
}

console.log('prismHorizon: all Tactical Ordnance, Sky-Rails, Cyberware Optics, Starship Mods, Slipstream Rings & Prism Conduit tests passed');
