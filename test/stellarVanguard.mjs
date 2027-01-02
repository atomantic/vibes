// Pure-Node test suite for the Stellar Vanguard AAA Expansion:
// 1. No Man's Sky Deep-Space Anomalies across all 13 star systems (Derelict Freighters + 3 cargo pods,
//    Astral Choir Jellyfish attunement, Quantum Singularity Wormhole Gates + clean GPU disposal)
// 2. 8th Kestrel Observation Bay Trophy Relic ("Astral Spire"), codex.anomalies & anomalyHunter milestone
// 3. Cyberpunk 2077 Exo-Suit Cyberware Implant Bay (3 anatomical slots, 6 implants, BreachDeck RAM boost,
//    Controls midair Double-Jump Air-Kick, Gear Reactive Discharge & Slam boost, Codex backup validation)
// 4. Borderlands 4 Mythic Blaster Frames (Solaris Helios Melt Lance ramping, Tempest Tesla Arc Chain),
//    Foundry badges, 2 Exotic Mod Chips (Singularity Matrix & Amped Overcharger), 3D frameModels & SVG art
// 5. 2 Starship Tech Modules (Hyper-Rail Accelerator & Grav-Salvage Array)
// 6. Shearwater EVA Upgrade (3 drifting salvage pods, RCS Thruster Surge & Tether Quick-Reel)
// 7. Sky Run Gravity Well twist, wells scenery kit, Event Horizon course, uSingularity shader & 11 cues
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mockLocalStorage, registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { Codex, validateCodexBackup } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { computePilotProgress } = await import('../src/skills.js');
const { STAR_SYSTEMS } = await import('../src/worldData.js');
const { DeepSpace } = await import('../src/deepSpace.js');
const { ANOMALY_SPECS, ANOMALY_SYSTEM_IDS } = await import('../src/deepSpaceAnomalies.js');
const { TrophyPedestal, TROPHY_SPECS } = await import('../src/trophies.js');
const {
  CYBERWARE_SLOTS, CYBERWARE_IMPLANTS, CYBERWARE_BY_ID,
  readCyberware, craftCyberware, craftCyberwareBlocked, equipCyberware,
  equippedCyberwareIds, computeCyberwareMods,
} = await import('../src/cyberware.js');
const { BreachDeck } = await import('../src/breach.js');
const { Controls } = await import('../src/controls.js');
const { ExoFx } = await import('../src/exoFx.js');
const { FRAMES, MOD_CHIPS, frameRecovered, craftMod, fitMod } = await import('../src/armory.js');
const { buildFrameModel } = await import('../src/frameModels.js');
const { frameArt } = await import('../src/packArt.js');
const { Gear } = await import('../src/gear.js');
const { Wardens } = await import('../src/wardens.js');
const { Deposits } = await import('../src/deposits.js');
const { SHIP_MODS, craftShipMod, toggleShipMod, effectiveShipSpec } = await import('../src/ships.js');
const { SpaceMiner } = await import('../src/spaceMining.js');
const { SpaceCombat } = await import('../src/spaceCombat.js');
const { EvaSystem, EVA_POD_SPECS } = await import('../src/eva.js');
const { Flight, COURSES, TWISTS, GRAVITY, gravityWellAt, gravityWindAt, gravityRideAt } = await import('../src/flight.js');
const { Raceway } = await import('../src/raceway.js');
const { CUES } = await import('../src/cues.js');

const makeMats = () => {
  const m = (color = 0x8888aa) => new THREE.MeshBasicMaterial({ color });
  return new Proxy({
    beam: new THREE.MeshBasicMaterial({ color: 0xffe6c0, transparent: true, opacity: 0.2 }),
  }, {
    get(target, prop) {
      if (!(prop in target)) target[prop] = m();
      return target[prop];
    },
  });
};

function makeControls(pos = new THREE.Vector3(0, 0, 0)) {
  const ctl = Object.create(Controls.prototype);
  const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 200);
  Object.assign(ctl, {
    camera: cam,
    mode: 'walk',
    frozen: false,
    allowed: [{ all: true, y: () => 0, zone: 'outdoors', surface: 'dust' }],
    confined: null,
    obstacles: [],
    pos: pos.clone(),
    vel: new THREE.Vector3(),
    yaw: 0,
    pitch: 0,
    eye: 1.65,
    pace: 3.4,
    paceMul: 1,
    fov: 70,
    vy: 0,
    grounded: true,
    jumpQueued: false,
    jumpBuffer: 0,
    ledgeGrace: 0,
    keys: new Set(),
    taps: new Map(),
    pinchPointers: new Map(),
    joy: null,
    pad: null,
    hurry: false,
    touchClimb: false,
    touchDescend: false,
    headBob: true,
    bobPhase: 0,
    bobAmp: 0,
    exoAllowed: true,
    canDrop: true,
    exoPower: 1,
    jetAllowed: false,
    jetBurn: 3.6,
    jetPower: 1,
    jetFuel: 1,
    jetArm: 0,
    jetFlight: false,
    jetting: false,
    dashMax: 2,
    dashCharges: 2,
    dashRecharge: 1.65,
    dashTimer: 0,
    dashQueued: false,
    slamQueued: false,
    sliding: false,
    slamming: false,
    mantling: false,
    wallRunSide: 0,
    fovKick: 0,
    eyeOffset: 0,
    landKick: 0,
    exoRoll: 0,
    evaRoll: 0,
    evaThrust: 0,
    evaSurgeTimer: 0,
    evaSurgeCool: 0,
    evaReeling: false,
    cyberDoubleJump: false,
    cyberJumpMul: 1,
    cyberSlideMul: 1,
    cyberSpeedMul: 1,
    _doubleJumpUsed: false,
    parkourFlow: 0,
    parkourFlowTimer: 0,
    _tpBlend: 0,
    thirdPerson: false,
    tether: null,
    onStateChange: () => {},
  });
  return ctl;
}

// 1. Deep-Space Anomalies across all 13 remote star systems + clean GPU disposal
{
  const remoteSystems = STAR_SYSTEMS.filter((s) => s.id !== 'solis-iv');
  assert.deepEqual([...ANOMALY_SYSTEM_IDS].sort(), remoteSystems.map((s) => s.id).sort(), 'every remote star system hosts a Deep-Space Anomaly');
  const kinds = new Set(Object.values(ANOMALY_SPECS).map((a) => a.kind));
  assert.deepEqual([...kinds].sort(), ['freighter', 'jelly', 'wormhole'], 'all three anomaly archetypes are represented');

  const scene = new THREE.Scene();
  const ds = new DeepSpace(scene);
  const eye = new THREE.Vector3(0, 1108, 22);

  // 1a. Derelict Freighter: 3 cargo lock pods, ray hit, pod cracking & anomaly completion
  const cinder = STAR_SYSTEMS.find((s) => s.id === 'cinder-verge');
  ds.enter(cinder);
  assert.equal(ds.anomaly?.active, true);
  assert.equal(ds.anomaly.kind, 'freighter');
  assert.equal(ds.anomaly.pods.length, 3, 'freighter spawns 3 destructible cargo pods');
  const pod0 = ds.anomaly.pods[0];
  const origin = pod0.pos.clone().add(new THREE.Vector3(0, 0, 30));
  const hit = ds.anomaly.rayHitPod(origin, new THREE.Vector3(0, 0, -1), 60);
  assert.equal(hit?.pod, pod0, 'rayHitPod detects intact cargo lock pods');
  let cracked = 0;
  let completed = false;
  for (const pod of ds.anomaly.pods) {
    ds.anomaly.hitPod(pod, 10, {
      onPodCrack: () => { cracked++; },
      onComplete: () => { completed = true; },
    });
  }
  assert.equal(cracked, 3, 'all 3 freighter cargo pods crack cleanly');
  assert.equal(completed, true, 'breaking all 3 pods completes freighter anomaly');
  assert.equal(ds.anomaly.remainingPods, 0);

  // 1b. Astral Choir Jellyfish attunement
  const vespera = STAR_SYSTEMS.find((s) => s.id === 'vespera-prime');
  ds.enter(vespera);
  assert.equal(ds.anomaly.kind, 'jelly');
  let jellyAttuned = false;
  ds.update(1 / 60, 1, eye, ds.anomaly.pos.clone().add(new THREE.Vector3(30, 0, 0)), {
    onJellyAttune: (_spec, info) => { jellyAttuned = Boolean(info.first); },
  });
  assert.equal(jellyAttuned, true, 'approaching Astral Choir Jellyfish triggers attunement');

  // 1c. Quantum Singularity Wormhole Gate slingshot + GPU disposal verification
  const nexus = STAR_SYSTEMS.find((s) => s.id === 'choir-nexus');
  ds.enter(nexus);
  assert.equal(ds.anomaly.kind, 'wormhole');
  let slingshot = null;
  ds.update(1 / 60, 1, eye, ds.anomaly.pos.clone().add(new THREE.Vector3(0, 0, 15)), {
    onWormholeSlingshot: (_spec, info) => { slingshot = info; },
  });
  assert.ok(slingshot?.first && slingshot.linkSystem === 'galactic-core', 'flying into Wormhole Gate triggers gravitational slingshot');

  const assets = new Set();
  ds.group.traverse((o) => {
    if (o.geometry) assets.add(o.geometry);
    if (o.material) assets.add(o.material);
  });
  const disposed = new Set();
  for (const a of assets) a.addEventListener('dispose', () => disposed.add(a));
  ds.leave();
  assert.equal(disposed.size, assets.size, 'DeepSpace.leave() disposes every anomaly geometry & shader cleanly');
}

// 2. Codex Anomalies, EVA Pods & 8th Kestrel Trophy Pedestal Relic ("Astral Spire")
{
  const store = mockLocalStorage();
  store.clear();
  const codex = new Codex({ listen: false });
  const xpBefore = computePilotProgress(codex).xp;
  const pedestal = new TrophyPedestal(new THREE.Scene(), { mats: makeMats() });
  assert.equal(TROPHY_SPECS.length, 18, '18 Expedition Relics including Astral Spire, Rail Crest, Aether Crown, Choir Key, Glimmer Crest, Titan Crest, Dreadnought Core, Crucible Crown, Admiral Astrolabe, Convoy Crest & Equinox Prism');
  assert.equal(pedestal.slots.length, 18);
  assert.equal(pedestal.slots.find((s) => s.id === 'anomaly').unlocked, false);

  assert.equal(codex.recordAnomaly('vespera-prime'), true);
  assert.equal(codex.recordAnomaly('vespera-prime'), false, 'duplicate anomaly ignored');
  assert.equal(codex.logs.has('anomaly'), true, 'first anomaly unlocks Astrometrics Log');
  assert.ok(computePilotProgress(codex).xp > xpBefore + 100, 'recording anomaly grants Pilot XP');
  pedestal.sync(codex);
  assert.equal(pedestal.slots.find((s) => s.id === 'anomaly').unlocked, true, '8th Astral Spire relic lights up on pedestal');

  codex.recordAnomaly('cinder-verge');
  codex.recordAnomaly('choir-nexus');
  assert.equal(codex.milestones.has('anomalyHunter'), true, '3 anomalies unlock Astral Pathfinder milestone');

  assert.equal(codex.recordEvaPod('eva-dorsal'), true);
  codex.flush();
  const reloaded = new Codex({ listen: false });
  assert.equal(reloaded.anomalies.size, 3, 'anomalies persist across reloads');
  assert.equal(reloaded.evaPods.has('eva-dorsal'), true, 'evaPods persist across reloads');
  assert.equal(validateCodexBackup({ anomalies: ['vespera-prime'], evaPods: ['eva-dorsal'] }).ok, true);
  assert.equal(validateCodexBackup({ anomalies: [42] }).ok, false, 'rejects malformed anomalies');
}

// 3. Cyberpunk Exo-Suit Cyberware Implant Bay + Controls Double-Jump + BreachDeck RAM
{
  const store = mockLocalStorage();
  store.clear();
  const codex = new Codex({ listen: false });
  const pack = new Pack(codex);
  assert.equal(CYBERWARE_SLOTS.length, 5);
  assert.equal(CYBERWARE_IMPLANTS.length, 10);
  assert.equal(craftCyberwareBlocked(pack, 'kerenzikov'), 'cost');

  pack.add('ferrite', 100);
  pack.add('beryl', 100);
  pack.add('quartz', 100);
  pack.add('sungold', 100);
  pack.add('core', 10);

  const xp0 = computePilotProgress(codex).xp;
  assert.equal(craftCyberware(pack, 'ram_overclock'), true, 'crafts Netrunner RAM Array');
  assert.equal(codex.cyberware.equipped.neural, 'ram_overclock', 'auto-installs into empty Neural slot');
  assert.equal(computePilotProgress(codex).xp, xp0 + 75, 'crafting Cyberware grants +75 Pilot XP');

  assert.equal(craftCyberware(pack, 'fortified_ankles'), true);
  assert.equal(craftCyberware(pack, 'reactive_plating'), true);
  assert.equal(equippedCyberwareIds(codex).length, 3, 'all 3 anatomical slots equipped');

  const cwMods = computeCyberwareMods(codex);
  assert.equal(cwMods.bonusRam, 40);
  assert.equal(cwMods.ramRegenMul, 1.45);
  assert.equal(cwMods.doubleJump, true);
  assert.equal(cwMods.dischargeRadius, 11);

  const deck = new BreachDeck();
  deck.setCyberware(cwMods);
  assert.equal(deck.maxRam, 140, 'Netrunner RAM Array expands BreachDeck capacity to 140');
  deck.ram = 50;
  deck.update(1.0);
  assert.ok(deck.ram > 62.5, 'Netrunner RAM Array boosts BreachDeck regeneration by 45%');

  // Swapping within a slot & persistence
  assert.equal(craftCyberware(pack, 'kerenzikov'), true);
  assert.equal(codex.cyberware.equipped.neural, 'ram_overclock', 'occupied slot is not overwritten on craft');
  assert.equal(equipCyberware(pack, 'kerenzikov', { install: true }), true);
  assert.equal(codex.cyberware.equipped.neural, 'kerenzikov', 'swaps Neural implant cleanly');
  codex.flush();
  const reloaded = new Codex({ listen: false });
  assert.deepEqual(reloaded.cyberware, readCyberware(codex.cyberware));
  assert.equal(validateCodexBackup({ cyberware: { owned: ['kerenzikov'], equipped: { neural: 'kerenzikov', subdermal: null, legs: null } } }).ok, true);
  assert.equal(validateCodexBackup({ cyberware: { equipped: { badSlot: 'kerenzikov' } } }).ok, false);

  // Controls midair Double-Jump Air-Kick with Fortified Thruster Ankles
  const ctrl = makeControls(new THREE.Vector3(0, 3.0, 0));
  ctrl.cyberDoubleJump = true;
  ctrl.cyberJumpMul = 1.24;
  const events = [];
  ctrl.onExo = (ev) => events.push(ev);
  ctrl.grounded = false;
  ctrl.vy = -2.0;
  ctrl.jumpQueued = true;
  ctrl.update(1 / 60);
  assert.ok(events.includes('doubleJump'), 'Fortified Thruster Ankles trigger midair Double-Jump');
  assert.ok(ctrl.vy > 5, 'Double-Jump restores strong upward vertical velocity');
  const fx = new ExoFx(new THREE.Scene());
  fx.triggerDoubleJump(ctrl.pos);
  fx.update(1 / 60, { visible: true });
  assert.ok(fx.mesh.count > 0, 'ExoFx renders Double-Jump thruster sparks');
}

// 4. Borderlands 4 Mythic Frames (Solaris & Tempest), Foundry Badges & 2 Exotic Mod Chips
{
  assert.equal(FRAMES.length, 12, '12 blaster frames including Solaris, Tempest, Glacier & Eclipse');
  assert.equal(MOD_CHIPS.length, 8, '8 Mod Chips including Singularity Matrix & Amped Overcharger');
  for (const f of FRAMES) {
    assert.ok(typeof f.foundry === 'string' && f.foundry.length > 0, `${f.id} has Foundry badge`);
    assert.ok(frameArt(f.id).includes('<svg'), `${f.id} renders SVG art`);
    const model = buildFrameModel(makeMats(), f);
    assert.ok(model.userData.tip && model.userData.muzzles?.length >= 1, `${f.id} builds 3D model cleanly`);
  }

  const scene = new THREE.Scene();
  const mats = makeMats();
  const codex = new Codex({ persist: false });
  const pack = new Pack(codex);
  codex.gear.add('blaster');
  codex.phaseRifts.add('rift-solar');
  codex.clearedSectors.add('cinder-verge');
  assert.equal(frameRecovered(codex, 'solaris'), true, 'Phase Rift unlocks Mythic Solaris');
  assert.equal(frameRecovered(codex, 'tempest'), true, 'Cleared Deep-Space sector unlocks Mythic Tempest');

  pack.add('core', 6);
  pack.add('beryl', 60);
  pack.add('sungold', 60);
  pack.add('quartz', 60);
  assert.equal(craftMod(pack, 'singularity_cell'), true);
  assert.equal(craftMod(pack, 'chain_amp'), true);
  assert.equal(fitMod(pack, 'solaris', 'chain_amp'), true);
  assert.equal(fitMod(pack, 'tempest', 'singularity_cell'), true);

  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 100);
  camera.position.set(0, 1.6, 0);
  const ground = () => 0;
  const outside = { crystals: [], boulders: [], blockers: [], mesaTop: () => undefined };
  const wardens = new Wardens(scene, { mats, surfaceAt: ground, on: {} });
  const deposits = new Deposits(scene, { mats, outside, ground });
  const controls = { pos: new THREE.Vector3(0, 0, 0), grounded: true, adsZoom: 0, parkourFlow: 0, tether: null, trigger: false };
  const hud = { damagePop() {}, hitMark() {}, hurt() {}, gain() {}, refresh() {}, update() {} };
  const sound = { play() {} };
  const gear = new Gear(scene, {
    pack, camera, controls, outside, ground, mats, deposits, wardens, hud, sound, flash() {},
    on: { opened() {}, milestone() {}, style() {}, haptic() {}, recall() {} },
  });
  gear.cyberMods = { dischargeRadius: 11, dischargeDmg: 45, slamMul: 1.35, critBonus: 0.25 };

  // Test Solaris Solar Melt ramping on consecutive hits
  const w0 = wardens.members[0];
  const w1 = wardens.members[1];
  w0.pos.set(0, 1.6, -8);
  w1.pos.set(4, 1.6, -8);
  w0.hp = w0.maxHp = 500;
  w1.hp = w1.maxHp = 500;
  const solarisFrame = FRAMES.find((f) => f.id === 'solaris');
  const shot = { frame: solarisFrame, eff: solarisFrame, mod: null, damage: 20 };
  gear._at.copy(w0.pos);
  gear._strike(shot, w0, false, new THREE.Vector3(0, 0, -1));
  const hit1Dmg = 500 - w0.hp;
  gear._strike({ ...shot }, w0, false, new THREE.Vector3(0, 0, -1));
  const hit2Dmg = (500 - hit1Dmg) - w0.hp;
  assert.ok(hit2Dmg > hit1Dmg, `Solaris Melt ramps damage on consecutive hits (${hit1Dmg} -> ${hit2Dmg})`);
  assert.ok(w0.burnT > 0, 'Solaris Melt ignites Scorch DoT');

  // Test Tempest Tesla 2-target Chain-Lightning
  w1.hp = 500;
  const tempestFrame = FRAMES.find((f) => f.id === 'tempest');
  const chained = gear._tempestChain({ frame: tempestFrame }, w0, w0.pos, 40);
  assert.ok(chained >= 1 && w1.hp < 500, 'Tempest chains Tesla arc lightning to nearby hostile');

  // Test Reactive Plating Kinetic Discharge when shield drops to critical / breaks
  w0.hp = 500;
  gear.shield = 28;
  gear.hurt(18);
  assert.ok(w0.hp < 500, 'Reactive Plating emits 11 m Arc Shockwave on critical shield hit');
}

// 5. Starship Tech Modules (Hyper-Rail Accelerator & Grav-Salvage Array)
{
  const codex = new Codex({ persist: false });
  const pack = new Pack(codex);
  pack.add('ferrite', 80);
  pack.add('beryl', 80);
  pack.add('sungold', 80);
  pack.add('core', 6);
  assert.equal(SHIP_MODS.length, 10);
  assert.equal(craftShipMod(pack, 'rail_capacitor'), true);
  assert.equal(craftShipMod(pack, 'tractor_magnet'), true);
  toggleShipMod(pack, 'rail_capacitor', { equip: true });
  toggleShipMod(pack, 'tractor_magnet', { equip: true });
  const spec = effectiveShipSpec('fighter', codex);
  assert.equal(spec.mods.bossDmgMul, 1.45, 'Hyper-Rail Accelerator boosts Boss/Relay damage +45%');
  assert.equal(spec.mods.empRadiusMul, 1.25, 'Hyper-Rail Accelerator expands EMP Nova radius +25%');
  assert.equal(spec.mods.empCdMul, 0.75, 'Hyper-Rail Accelerator cuts EMP cooldown 25%');
  assert.equal(spec.mods.yieldMul, 1.35, 'Grav-Salvage Array boosts ore yield +35%');
  assert.equal(spec.mods.crackShield, 12, 'Grav-Salvage Array restores +12 shield on crack');

  const scene = new THREE.Scene();
  const combat = new SpaceCombat(scene, { space: { vespera: { pos: new THREE.Vector3(0, 800, 0) } }, pack });
  combat.shield = 50;
  const rock = { position: new THREE.Vector3(0, 0, -50), visible: true, userData: { r: 10, hp: 1, maxHp: 1, cracked: false } };
  const miner = new SpaceMiner(scene, { space: { asteroids: [rock] }, combat, pack });
  miner.setShipSpec(spec);
  miner._crackAsteroid(rock);
  assert.equal(combat.shield, 62, 'Grav-Salvage Array restores +12 Deflector Shield when cracking asteroid');
}

// 6. Shearwater EVA Salvage Pods, Thruster Surge & Tether Quick-Reel
{
  assert.equal(EVA_POD_SPECS.length, 3, '3 exterior EVA salvage pods');
  const starshipStub = { group: new THREE.Group(), interior: new THREE.Group() };
  const eva = new EvaSystem(starshipStub, {
    mats: makeMats(),
    origin: { x: 0, y: 3000, z: 0 },
    hatchLocal: { x: 0, y: 0, z: 5 },
    scene: new THREE.Scene(),
  });
  assert.equal(eva.pods.length, 3);
  assert.ok(eva.nearestOpenPod(eva.origin)?.pod, 'finds nearest uncollected EVA salvage pod');
  eva.setPodsCollected(new Set(['eva-dorsal']));
  assert.equal(eva.pods[0].collected, true);
  assert.equal(eva.pods[0].group.visible, false);

  const ctrl = makeControls(eva.startPos.clone());
  ctrl.eva = eva;
  ctrl.setMode('eva');
  const evaEvs = [];
  ctrl.onExo = (ev) => evaEvs.push(ev);
  ctrl.keys.add('KeyZ');
  ctrl.update(1 / 60);
  assert.ok(evaEvs.includes('evaSurge') && ctrl.evaSurgeTimer > 0, 'KeyZ fires EVA RCS Thruster Surge');
  ctrl.keys.delete('KeyZ');
  ctrl.pos.copy(eva.hatchWorld).add(new THREE.Vector3(0, 0, 15));
  ctrl.keys.add('KeyR');
  for (let i = 0; i < 4; i++) ctrl.update(1 / 60);
  assert.ok(evaEvs.includes('evaReel') && ctrl.vel.z < -1, 'KeyR reels astronaut smoothly toward Shearwater airlock');
}

// 7. Sky Run Gravity Well twist, wells scenery kit, Event Horizon course, uSingularity shader & 11 new cues
{
  assert.ok(TWISTS.gravity, 'Gravity Well twist registered in TWISTS');
  assert.equal(TWISTS.gravity.kit, 'wells');
  const idx = COURSES.findIndex((c) => c.name === 'Event Horizon');
  assert.ok(idx >= 0 && COURSES[idx].twist === 'gravity', 'Event Horizon course uses gravity twist');
  const wPos = gravityWellAt(1.5, idx);
  assert.ok(Number.isFinite(wPos.x) && Number.isFinite(wPos.y));
  const pull = gravityWindAt(0, 0, 1.5, idx);
  assert.ok(Math.hypot(pull.x, pull.y) > 0, 'Gravity Well exerts radial pull');
  const nearRide = gravityRideAt(wPos.x, wPos.y, 1.5, idx);
  assert.ok(Math.abs(nearRide - (1 + GRAVITY.boost)) < 1e-6, 'skimming Gravity Well core grants full +22% slingshot surge');
  const farRide = gravityRideAt(-wPos.x, -wPos.y, 1.5, idx);
  assert.equal(farRide, 1, 'far from Gravity Well yields baseline cruise pace');

  const fl = new Flight(idx);
  fl.step(1 / 60, 0, 0, false);
  assert.ok(Math.hypot(fl.wind.x, fl.wind.y) > 0, 'Flight simulation applies Gravity Well radial pull');
  const skyScene = new THREE.Scene();
  const rw = new Raceway(skyScene);
  rw.setCourse(idx, COURSES[idx].look.canyon, 'wells');
  assert.equal(rw.blocks.length, 3, 'Raceway builds 3 custom wells scenery blocks for Event Horizon');

  const postSrc = readFileSync(new URL('../src/post.js', import.meta.url), 'utf8');
  assert.match(postSrc, /uSingularity:\s*\{\s*value:\s*0\s*\}/, 'ToonPost declares uSingularity uniform');
  assert.match(postSrc, /if \(uSingularity > 0\.01\)/, 'ToonPost renders gravitational lensing shader block');

  for (const cue of [
    'tempestArc', 'cyberEquip', 'kerenzikov', 'phaseCloak', 'doubleJump',
    'freighterPodCrack', 'astralJelly', 'wormholeJump', 'evaSurge', 'evaReel', 'gravityWell',
  ]) {
    assert.equal(typeof CUES[cue], 'function', `Audio cue "${cue}" registered in CUES`);
  }
}

console.log('stellarVanguard: all Deep-Space Anomalies, Cyberware Bay, Mythic Armory, EVA, Gravity Well & uSingularity tests passed');
