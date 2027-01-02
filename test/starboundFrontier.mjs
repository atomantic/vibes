// Pure-Node test suite for Starbound Frontier:
// - Starship Tech Modules (crafting, equipping, effectiveShipSpec, Codex persistence & backup validation)
// - Active Phase-Beam Thermal Vent Overclock, Scatter Array, Tachyon Lance, Cryo Shatter, Swarm Pod, Aegis Nova
// - Deep Space Sector Combat (Interceptors, Rail-Drone Snipers, Shielded Frigates), Slipstream Rings, Volatile Lodes & Galactic Signals
// - Adaptive lazy audio voices (combat/boss pulse, crystal storm bed, Zephyr-9 speeder turbine)
// - Expanded Analysis Visor taxonomy (Wonders & Frontier Raiders) & ToonPost Warp/Overclock uniforms
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mockLocalStorage, registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { Codex, validateCodexBackup } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { computePilotProgress } = await import('../src/skills.js');
const {
  SHIP_CLASSES, SHIP_MODS, MAX_EQUIPPED_SHIP_MODS,
  craftShipMod, craftShipModBlocked, toggleShipMod, equippedShipModIds, effectiveShipSpec, readShipArmory,
} = await import('../src/ships.js');
const { SpaceCombat } = await import('../src/spaceCombat.js');
const { SpaceMiner } = await import('../src/spaceMining.js');
const { DeepSpace } = await import('../src/deepSpace.js');
const { activeGalaxySignals } = await import('../src/galaxyMap.js');
const { STAR_SYSTEMS } = await import('../src/worldData.js');
const { VisorScanner, BIO_SPECIES, BIO_TOTAL } = await import('../src/visorScan.js');
const { Sound } = await import('../src/audio.js');
const { VOICE_GRACE_SEC } = await import('../src/ambientVoices.js');

// 1. Starship Tech Modules: crafting, slot cap, effective specs, XP, and persistence
{
  const store = mockLocalStorage();
  store.clear();
  const codex = new Codex({ listen: false });
  const pack = new Pack(codex);
  const xpBefore = computePilotProgress(codex).xp;

  assert.equal(SHIP_MODS.length, 10, '10 craftable Starship Tech Modules');
  assert.equal(craftShipModBlocked(pack, 'scatter_array'), 'cost', 'cannot craft without parts');
  assert.equal(craftShipMod(pack, 'scatter_array'), false);

  pack.add('ferrite', 80);
  pack.add('beryl', 120);
  pack.add('sungold', 100);
  pack.add('quartz', 90);
  pack.add('core', 10);

  assert.equal(craftShipModBlocked(pack, 'scatter_array'), null);
  assert.equal(craftShipMod(pack, 'scatter_array'), true, 'crafts Positron Scatter Array');
  assert.equal(craftShipModBlocked(pack, 'scatter_array'), 'owned');
  assert.deepEqual(equippedShipModIds(codex), ['scatter_array'], 'auto-fits into open bay slot');
  assert.equal(computePilotProgress(codex).xp, xpBefore + 60, 'crafting a ship module awards +60 Pilot XP');

  assert.equal(craftShipMod(pack, 'tachyon_lance'), true);
  assert.deepEqual(equippedShipModIds(codex), ['scatter_array', 'tachyon_lance'], 'fills second bay slot');

  assert.equal(craftShipMod(pack, 'aegis_core'), true);
  assert.equal(equippedShipModIds(codex).length, MAX_EQUIPPED_SHIP_MODS, '3rd crafted module does not exceed 2 equipped slots');

  // Toggle fit rotates oldest slot cleanly
  assert.equal(toggleShipMod(pack, 'aegis_core', { equip: true }), true);
  assert.deepEqual(equippedShipModIds(codex), ['tachyon_lance', 'aegis_core']);

  const eff = effectiveShipSpec('fighter', codex);
  assert.equal(SHIP_CLASSES.fighter.mods.shieldMax, 100, 'base SHIP_CLASSES stays unmutated');
  assert.equal(eff.mods.shieldMax, 140, 'Aegis Core raises fighter max shield by 40%');
  assert.ok(eff.mods.boltSpeedMul > 1.5, 'Tachyon Lance accelerates bolts by 55%');
  assert.ok(eff.mods.shieldDmgMul === 1.5, 'Tachyon Lance adds +50% damage vs shields');
  assert.ok(eff.stats.shield > SHIP_CLASSES.fighter.stats.shield);

  // Persistence round-trip & validateCodexBackup
  codex.edit(() => { codex.clearedSectors.add('cinder-verge'); });
  codex.flush();
  const reloaded = new Codex({ listen: false });
  assert.deepEqual(reloaded.shipArmory, readShipArmory(codex.shipArmory));
  assert.equal(reloaded.clearedSectors.has('cinder-verge'), true);
  assert.equal(reloaded.visitedSystems.has('cinder-verge'), true);
  assert.equal(validateCodexBackup({ shipArmory: { mods: ['aegis_core'], equipped: ['aegis_core'] } }).ok, true);
  assert.equal(validateCodexBackup({ shipArmory: { mods: [42] } }).ok, false, 'rejects malformed shipArmory');
  assert.equal(validateCodexBackup({ clearedSectors: ['cinder-verge'] }).ok, true);
  assert.equal(validateCodexBackup({ clearedSectors: [123] }).ok, false, 'rejects malformed clearedSectors');

  reloaded.reset();
  assert.deepEqual(reloaded.shipArmory, { mods: [], equipped: [] });
  assert.equal(reloaded.clearedSectors.size, 0);
}

// 2. Combat & Mining Mechanics: Scatter, Cryo Shatter, Swarm Pod, Aegis Nova, Beam Vent, Volatile Lode
{
  const scene = new THREE.Scene();
  const codex = new Codex({ persist: false });
  const pack = new Pack(codex);
  pack.add('ferrite', 100);
  pack.add('beryl', 200);
  pack.add('sungold', 150);
  pack.add('quartz', 150);
  pack.add('core', 10);
  for (const m of SHIP_MODS) craftShipMod(pack, m.id);

  // 2a. Scatter Array + Swarm Pod
  toggleShipMod(pack, 'swarm_pod', { equip: true });
  toggleShipMod(pack, 'scatter_array', { equip: true });
  const specScatter = effectiveShipSpec('fighter', codex);
  const events = [];
  const shuttle = {
    group: new THREE.Group(),
    forward: new THREE.Vector3(1, 0, 0),
    vel: new THREE.Vector3(),
    rollTimer: 0,
    boostFuel: 0.5,
    refillPulse(v) { this.boostFuel = Math.min(1, this.boostFuel + v); },
  };
  shuttle.group.updateMatrixWorld(true);
  const miner = new SpaceMiner(scene, { space: { asteroids: [] }, pack, onEvent: (ev, d) => events.push({ ev, d }) });
  miner.setShipSpec(specScatter);
  assert.equal(miner.fire(shuttle), true);
  const liveBolts = miner._bolts.filter((b) => b.life > 0).length;
  assert.equal(liveBolts, 6, 'Positron Scatter Array fires 3-bolt spread per wing pod (6 bolts)');
  assert.equal(miner.fireMissile(shuttle), true);
  const liveMissiles = miner._missiles.filter((m) => m.life > 0).length;
  assert.equal(liveMissiles, 4, 'Swarm Micro-Pod launches 4 homing micro-missiles');

  // 2b. Active Phase-Beam Thermal Vent & Phase Overdrive Siphon
  toggleShipMod(pack, 'phase_overdrive', { equip: true });
  miner.setShipSpec(effectiveShipSpec('fighter', codex));
  assert.equal(miner.ventBeam(), false, 'cannot vent cold beam');
  miner.beamHeat = 0.62;
  miner.beamOverheated = true;
  assert.equal(miner.ventBeam(), true, 'vents warm/overheated beam');
  assert.equal(miner.beamHeat, 0);
  assert.equal(miner.beamOverheated, false);
  assert.equal(miner.beamOverclock, 5.0, 'Phase Overdrive extends beam overclock to 5.0s');
  assert.ok(events.some((e) => e.ev === 'beamVent'));

  // 2c. Cryo-Phase Disruptor + Cryo Shatter & Aegis Reactive Nova
  toggleShipMod(pack, 'cryo_disruptor', { equip: true });
  toggleShipMod(pack, 'aegis_core', { equip: true });
  const specCryoAegis = effectiveShipSpec('fighter', codex);
  const combatEvents = [];
  const combat = new SpaceCombat(scene, {
    space: { vespera: { pos: new THREE.Vector3(0, 800, 0) } },
    pack,
    onEvent: (ev, d) => combatEvents.push({ ev, d }),
  });
  combat.setShipSpec(specCryoAegis);
  assert.equal(combat.maxShield, 140);
  combat.shield = 100;
  const r0 = combat.raiders[0];
  r0.hp = 10;
  r0.maxHp = 10;
  combat.hitRaider(r0, 1, { cryoSec: 4.0, hitShield: 4 });
  assert.ok(r0.cryoT > 0, 'Cryo Disruptor chills Raider');
  assert.equal(combat.shield, 104, 'Cryo Disruptor siphons +4 shield on hit');
  combat.hitRaider(r0, 3, { isMissile: true, shatterMul: 1.55 });
  assert.equal(r0.cryoT, 0, 'Missile consumes Cryo Chill for Shatter');
  assert.ok(combatEvents.some((e) => e.ev === 'cryoShatter'), 'Cryo Shatter event fires');
  assert.ok(r0.hp < 5, 'Cryo Shatter amplifies missile damage (+55%)');

  // Aegis Nova triggers on barrel-roll counter
  shuttle.group.position.copy(r0.pos).add(new THREE.Vector3(15, 0, 0));
  shuttle.rollTimer = 0.4;
  combat.evaded = false;
  combat.incoming(shuttle, r0, 16);
  assert.ok(combatEvents.some((e) => e.ev === 'aegisNova'), 'Aegis Core triggers Aegis Nova on barrel-roll counter');

  // 2d. Volatile Deep-Core Lode chain detonation
  const volAst = new THREE.Object3D();
  volAst.position.set(100, 800, 0);
  volAst.userData = {
    r: 12, hp: 1, maxHp: 1, cracked: false, volatile: true,
    ore: { name: 'Volatile Beryl', item: 'beryl', color: 0x7ef6ff, yield: { beryl: 8 } },
  };
  const nearAst = new THREE.Object3D();
  nearAst.position.set(140, 800, 0);
  nearAst.userData = {
    r: 10, hp: 3, maxHp: 3, cracked: false,
    ore: { name: 'Quartz', item: 'quartz', color: 0xd9a4ff, yield: { quartz: 6 } },
  };
  const volEvents = [];
  const volMiner = new SpaceMiner(scene, {
    space: { asteroids: [volAst, nearAst] },
    pack,
    onEvent: (ev, d) => volEvents.push({ ev, d }),
  });
  volMiner._crackAsteroid(volAst, { shuttle });
  assert.equal(nearAst.userData.cracked, true, 'Volatile Deep-Core blast chain-fractures adjacent asteroid');
  assert.ok(volEvents.some((e) => e.ev === 'volatileBoom' && e.d.chained === 1));
}

// 3. Deep Space Sector Combat, Slipstream Rings, and Galactic Signals
{
  const scene = new THREE.Scene();
  const deep = new DeepSpace(scene);
  const eye = new THREE.Vector3(0, 1108, 22);
  const home = new THREE.Vector3(0, 1100, 0);

  // Low conflict: Slipstream Rings pass & cooldown
  const vespera = STAR_SYSTEMS.find((s) => s.id === 'vespera-prime');
  deep.enter(vespera);
  assert.equal(deep.combat.units.length, 0, 'low-conflict star has 0 sector hostiles');
  assert.equal(deep.rings.length, 2, 'remote sector spawns 2 Harmonic Slipstream Rings');
  let ringPasses = 0;
  deep.update(0.05, 1, eye, deep.rings[0].pos, { onRingPass: () => { ringPasses += 1; } });
  deep.update(0.05, 1.05, eye, deep.rings[0].pos, { onRingPass: () => { ringPasses += 1; } });
  assert.equal(ringPasses, 1, 'Slipstream Ring fires once and enters cooldown');

  // Moderate conflict: Interceptor + Rail-Drone Sniper
  const aurelia = STAR_SYSTEMS.find((s) => s.id === 'aurelia-drift');
  deep.enter(aurelia);
  const sniper = deep.combat.units.find((u) => u.kind === 'sniper');
  assert.ok(sniper && sniper.laserMesh, 'conflictTier 2 sector spawns Rail-Drone Sniper with laser sightline');
  const mockShuttle = { group: { position: sniper.pos.clone().add(new THREE.Vector3(0, 0, 80)) }, vel: new THREE.Vector3(), rollTimer: 0 };
  sniper.fireCool = 0;
  let sniperLocked = false;
  deep.combat.bind({ onEvent: (ev) => { if (ev === 'sniperLock') sniperLocked = true; } });
  deep.update(0.1, 2, eye, mockShuttle.group.position, { shuttle: mockShuttle });
  deep.update(0.1, 2.1, eye, mockShuttle.group.position, { shuttle: mockShuttle });
  assert.equal(sniperLocked, true, 'Rail-Drone emits sniperLock telegraph');
  assert.equal(sniper.laserMesh.visible, true, 'Rail-Drone shows targeting laser during lock');

  // High conflict: Shielded Sector Frigate + Sector Clear
  const cinder = STAR_SYSTEMS.find((s) => s.id === 'cinder-verge');
  deep.enter(cinder);
  const frigate = deep.combat.units.find((u) => u.kind === 'frigate');
  assert.ok(frigate && frigate.shield === 10 && frigate.shieldMesh?.visible, 'conflictTier 3 spawns Shielded Sector Frigate');
  let shieldBroke = false;
  let sectorCleared = false;
  deep.combat.bind({
    onEvent: (ev) => { if (ev === 'frigateShieldBreak') shieldBroke = true; },
    onSectorClear: () => { sectorCleared = true; },
  });
  deep.combat.hitRaider(frigate, 8, { shieldDmgMul: 1.5 }); // 12 shield dmg breaks 10 shield -> 2 overflow to hull
  assert.equal(shieldBroke, true, 'breaking Frigate shield triggers frigateShieldBreak');
  assert.equal(frigate.shield, 0);
  assert.equal(frigate.shieldMesh.visible, false);
  assert.equal(frigate.hp, 12, 'shield overflow carries into Frigate hull');
  for (const u of deep.combat.units) deep.combat.hitRaider(u, 100);
  assert.equal(sectorCleared, true, 'defeating all sector hostiles triggers onSectorClear');
  deep.leave();

  // Galactic Signals rotate deterministically
  const sigA = activeGalaxySignals(new Set(), new Set());
  assert.equal(sigA.size, 2, '2 active Galactic Sector Signals');
  const sigB = activeGalaxySignals(new Set([...sigA.keys()]), new Set());
  assert.equal(sigB.size, 2);
  assert.notDeepEqual([...sigA.keys()], [...sigB.keys()], 'Galactic Signals rotate after clearing sectors');
}

// 4. Adaptive Lazy Audio Voices (combat/boss, storm, speeder) & idle oscillator budget
{
  function makeParam(initial = 0) {
    return { value: initial, setValueAtTime(v) { this.value = v; }, setTargetAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; }, exponentialRampToValueAtTime(v) { this.value = v; } };
  }
  class MockAudioContext {
    constructor() {
      this._t = 1;
      this.state = 'running';
      this.sampleRate = 48000;
      this.nodes = [];
      this.listener = { positionX: makeParam(), positionY: makeParam(), positionZ: makeParam(), forwardX: makeParam(), forwardY: makeParam(), forwardZ: makeParam(), upX: makeParam(), upY: makeParam(), upZ: makeParam() };
      this.destination = this._node('dest');
    }
    get currentTime() { return this._t; }
    advance(dt) { this._t += dt; }
    _node(kind, extra = {}) {
      const n = {
        kind, disconnected: false, stopped: false,
        connect(dest) { return dest; },
        disconnect() { this.disconnected = true; },
        start() {},
        stop() { this.stopped = true; },
        ...extra,
      };
      this.nodes.push(n);
      return n;
    }
    createGain() { return this._node('gain', { gain: makeParam(1) }); }
    createBiquadFilter() { return this._node('filter', { type: 'lowpass', frequency: makeParam(350), Q: makeParam(1), gain: makeParam(0) }); }
    createOscillator() { return this._node('osc', { type: 'sine', frequency: makeParam(440), detune: makeParam(0) }); }
    createBuffer(ch, len, sr) { return { numberOfChannels: ch, length: len, sampleRate: sr, duration: len / sr, getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return this._node('buf', { buffer: null, loop: false, playbackRate: makeParam(1) }); }
    createConvolver() { return this._node('convolver', { buffer: null }); }
    createDynamicsCompressor() { return this._node('comp', { threshold: makeParam(-14), knee: makeParam(18), ratio: makeParam(4), attack: makeParam(0.01), release: makeParam(0.2) }); }
    createPanner() { return this._node('panner', { positionX: makeParam(), positionY: makeParam(), positionZ: makeParam() }); }
    resume() { return Promise.resolve(); }
  }

  const prevWin = globalThis.window;
  globalThis.window = { ...(prevWin || {}), AudioContext: MockAudioContext };
  try {
    const sound = new Sound();
    sound.unlock();
    await sound._loadTablesRaw();
    const ctx = sound.ctx;
    const cam = new THREE.PerspectiveCamera();
    cam.updateMatrixWorld();

    sound.update({ zone: 'bay', camera: cam });
    assert.deepEqual(sound.ambientStats().voices, [], 'idle bay spawns 0 lazy voices');
    assert.equal(sound.combatHum, null);
    assert.equal(sound.stormHum, null);
    assert.equal(sound.speederHum, null);

    ctx.advance(0.1);
    sound.update({
      zone: 'outdoors',
      camera: cam,
      combat: 0.9,
      boss: true,
      stormIntensity: 0.85,
      sheltered: false,
      speeder: { mounted: true, speed: 36, boosting: true, drifting: true },
    });
    const activeVoices = sound.ambientStats().voices;
    assert.ok(activeVoices.includes('combat'), 'combat lazy voice builds during combat');
    assert.ok(activeVoices.includes('storm'), 'storm lazy voice builds during crystal storm');
    assert.ok(activeVoices.includes('speeder'), 'speeder lazy voice builds when riding Zephyr-9');
    assert.equal(sound.combatHum.boss, true);
    assert.equal(sound.stormHum.sheltered, false);
    assert.equal(sound.speederHum.boosting, true);

    // Clear all three and advance past VOICE_GRACE_SEC + 6*gainTc to verify full teardown
    ctx.advance(0.1);
    sound.update({ zone: 'outdoors', camera: cam, combat: 0, boss: false, stormIntensity: 0, speeder: null });
    ctx.advance(VOICE_GRACE_SEC + 2.0);
    sound.update({ zone: 'outdoors', camera: cam, combat: 0, boss: false, stormIntensity: 0, speeder: null });
    assert.deepEqual(sound.ambientStats().voices, [], 'combat, storm, and speeder voices retire completely after silence');
    assert.equal(sound.combatHum, null);
    assert.equal(sound.stormHum, null);
    assert.equal(sound.speederHum, null);
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
}

// 5. Expanded Analysis Visor (14 species including Wonders & Frontier Raiders)
{
  assert.equal(BIO_TOTAL, 14, '14 scannable biometric entries (fauna, constructs, wonders, raiders)');
  assert.ok(BIO_SPECIES.monolith && BIO_SPECIES.observatory && BIO_SPECIES.jackal && BIO_SPECIES.stalker && BIO_SPECIES.goliath);
  const codex = new Codex({ persist: false });
  const pack = new Pack(codex);
  const visor = new VisorScanner({ codex, pack });
  const origin = new THREE.Vector3(0, 2, 20);
  const dir = new THREE.Vector3(0, 0, -1);

  const goliathScan = visor.update(1.2, {
    active: true,
    origin,
    dir,
    encounters: { foes: [{ alive: true, kind: 'goliath', pos: new THREE.Vector3(0, 2, 0) }] },
  });
  assert.ok(goliathScan && goliathScan.id === 'goliath' && goliathScan.scanned, 'Visor scans Raider Goliath');
  assert.equal(pack.count('sungold'), BIO_SPECIES.goliath.reward.sungold);

  const monoScan = visor.update(1.2, {
    active: true,
    origin,
    dir,
    wonders: { monolithPos: new THREE.Vector3(0, 2, 0) },
  });
  assert.ok(monoScan && monoScan.id === 'monolith' && monoScan.scanned, 'Visor scans Obsidian Monolith');
}

// 6. ToonPost Warp & Overclock shader uniforms
{
  const postSrc = await readFile(new URL('../src/post.js', import.meta.url), 'utf8');
  assert.match(postSrc, /uWarp:\s*\{\s*value:\s*0\s*\}/, 'ToonPost declares uWarp uniform');
  assert.match(postSrc, /uOverclock:\s*\{\s*value:\s*0\s*\}/, 'ToonPost declares uOverclock uniform');
  assert.match(postSrc, /if\s*\(uWarp\s*>\s*0\.01\)/, 'ToonPost composite shader renders hyper-warp tunnel');
  assert.match(postSrc, /if\s*\(uOverclock\s*>\s*0\.01\)/, 'ToonPost composite shader renders overclock fringe');
}

console.log('starboundFrontier: Starship Tech Modules, Deep Space Sector Combat, Adaptive Audio, Visor & Post-FX passed');
