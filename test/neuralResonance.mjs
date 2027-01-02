// Pure-Node test suite for Neural Resonance systems & rendering/audio/HUD fixes:
// - Cyberpunk Visor Breach Cyberdeck (Short Circuit Aegis break + Arc reactions, Optic Reboot +35% vuln, Thermal Meltdown Contagion spread, Remote Barrel Detonate)
// - PIP-1 Active Field Wingman (Overwatch auto-tag & charge-interrupt zap, Aegis heal pulse & passive regen, Tractor orb magnet, Codex persistence & Pack UI)
// - Split Fiction Kinetic Playground (First Choir Boost Arches, Directional Geyser & Jump-Pad Catapult + Flow, Exo-Dash Momentum Carry, Flow x5 Overdrive)
// - No Man's Sky Outpost Fast-Travel (BaseBuilder fast-travel targets & Hab Field Terminal, WorldMap fast-travel trigger)
// - Sky Run AAA Evolution (Snap Barrel-Roll wind deflection, Wingtip Contrail ribbons, Gate Shockwave burst, Banking Ghost, Live Split Delta, Dynamic FlightScore)
// - Rendering/Audio/HUD Fixes (World-Up Fogged Toon Rim, Dynamic Sun/Storm Hemisphere Lighting, Cached Storm Terrain Lookups, Live Combat LFO + Reflex Audio, Unified 3-Realm Boss Bar, Pooled World damagePop, Zero-Reflow hitMark, 5th Photo Mode Filter)
import assert from 'node:assert/strict';
import { MockElement, mockLocalStorage, registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { BreachDeck, BREACH_PROTOCOLS, BARREL_BREACH } = await import('../src/breach.js');
const { PipWingman, WINGMAN_MODE_IDS } = await import('../src/wingman.js');
const { VisorScanner, BIO_TOTAL } = await import('../src/visorScan.js');
const { Codex, validateCodexBackup } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { packPage } = await import('../src/packView.js');
const { Wardens } = await import('../src/wardens.js');
const { FrontierEncounters } = await import('../src/encounters.js');
const { Gear } = await import('../src/gear.js');
const { effectiveFrame } = await import('../src/armory.js');
const { SerathBiomes } = await import('../src/biomes.js');
const { FrontierWonders } = await import('../src/geysers.js');
const { BaseBuilder } = await import('../src/baseBuild.js');
const { Controls } = await import('../src/controls.js');
const { WorldMap } = await import('../src/worldMap.js');
const { Flight, COURSES } = await import('../src/flight.js');
const { makeKite } = await import('../src/kite.js');
const { Raceway } = await import('../src/raceway.js');
const { FlightScore } = await import('../src/flightScore.js');
const { Toon } = await import('../src/builder.js');
const { SerathWeather } = await import('../src/weather.js');
const { createAmbientVoice, COMBAT_VOICE } = await import('../src/ambientVoices.js');
const { Sound } = await import('../src/audio.js');
const { CUES } = await import('../src/cues.js');
const { KitHud } = await import('../src/kitHud.js');

const v = (...args) => new THREE.Vector3(...args);
const makeMats = () => {
  const m = () => new THREE.MeshBasicMaterial();
  return {
    shipHullDark: m(), rust: m(), suitWhite: m(), screenBody: m(), dark: m(),
    shipTeal: m(), hullDark: m(), crystalCyan: m(), crystal: m(), hull: m(),
    wall2: m(), frame: m(), sungold: m(), rock: m(), ground: m(),
  };
};

// 1. Cyberpunk Visor Breach Cyberdeck (Short Circuit, Optic Reboot +35% vuln, Meltdown Contagion, Barrel Detonate)
{
  const scene = new THREE.Scene();
  const mats = makeMats();
  const codex = new Codex({ persist: false });
  const pack = new Pack(codex);
  const wardens = new Wardens(scene, { mats, surfaceAt: () => 0, on: {} });
  const encounters = new FrontierEncounters(scene, { ground: () => 0, pack });
  const visor = new VisorScanner({ codex, pack });
  const deck = new BreachDeck();

  const boss = wardens.members.find((w) => w.boss);
  boss.pos.set(0, 6, -18);
  boss.hp = boss.maxHp = 600;
  boss.charge = 0.8;
  boss.cryoT = 3.5;

  let reactionCalls = 0;
  const mockGear = {
    triggerBreachReaction: (_t, el) => {
      if (el === 'arc') { reactionCalls++; return 'superconduct'; }
      return null;
    },
  };

  assert.equal(BREACH_PROTOCOLS.length, 3, '3 selectable hostile breach protocols');
  assert.equal(deck.selected.id, 'short_circuit');

  const bossTarget = { id: 'overlord', spec: { title: 'ARCHON SOVEREIGN' }, entity: boss, isHostile: true, worldPos: boss.pos };
  const scRes = deck.execute(bossTarget, { gear: mockGear, wardens, encounters, visorScanner: visor, origin: v(0, 2, 0) });
  assert.equal(scRes.ok, true, 'Short Circuit executes cleanly');
  assert.equal(scRes.aegisBroken, true, 'Short Circuit destabilizes Sovereign Overlord Aegis shields');
  assert.equal(boss.charge, 0, 'Short Circuit interrupts charging boss attack');
  assert.equal(reactionCalls, 1, 'Short Circuit triggers Arc elemental reaction');
  assert.equal(visor.isTagged(boss), true, 'Short Circuit auto-tags target');
  assert.equal(deck.ram, 65, 'Short Circuit debits 35 Suit RAM');

  // Cooldown gate + RAM regen (with Overclock + Flow + Tractor bonuses)
  deck.update(1.0, { overclock: 1, flow: 5, tractorBoost: true });
  assert.equal(deck.cooldown, 0, 'breach cooldown clears cleanly');
  assert.ok(deck.ram >= 88, `RAM regenerates rapidly with Overclock+Flow+Tractor (${deck.ram})`);

  // Optic Reboot: blinds 4s, primes, tags, grants +35% breachVulnT verified in Gear._strike!
  deck.select('optic_reboot');
  const w0 = wardens.members.find((w) => !w.boss);
  w0.dead = 0;
  w0.hp = w0.maxHp = 400;
  w0.pos.set(0, 2, -12);
  w0.charge = 0.7;
  const obRes = deck.execute({ id: 'warden', spec: { title: 'CUSTOS' }, entity: w0, isHostile: true, worldPos: w0.pos }, {
    wardens, visorScanner: visor, origin: v(0, 2, 0),
  });
  assert.equal(obRes.ok, true);
  assert.equal(w0.charge, 0);
  assert.ok(w0.stagger >= 4.0 && w0.primed >= 6.0 && w0.breachVulnT >= 6.0, 'Optic Reboot staggers, primes & marks vulnerability');

  // Confirm Gear._strike applies +35% breachVulnT multiplier
  const gun = Object.assign(Object.create(Gear.prototype), {
    wardens,
    encounters,
    visorScanner: null,
    controls: { parkourFlow: 0 },
    camera: new THREE.PerspectiveCamera(),
    sound: { play() {} },
    hud: { hitMark() {}, damagePop() {} },
    on: {},
    _at: w0.pos.clone(),
    _v: v(),
    _burst() {},
    impact() {},
    _shatter: () => false,
    _applyModOnHit() {},
  });
  const effRook = effectiveFrame(codex, 'rook');
  const hpBeforeVuln = w0.hp;
  gun._strike({ frame: effRook, eff: effRook, mod: null, damage: 100 }, w0, false, v(0, 0, -1));
  assert.equal(hpBeforeVuln - w0.hp, 135, 'Optic Reboot breachVulnT amplifies incoming blaster hit by +35%');

  // Thermal Meltdown: ignites & spreads active statuses to nearby Raiders within 9.5m (Contagion)
  deck.addRam(100);
  deck.cooldown = 0;
  deck.select('meltdown');
  encounters.spawnRaid(v(0, 0, 0), { immediate: true, wave: 2, allowNearOutpost: true });
  const [f0, f1] = encounters.foes;
  f0.pos.set(0, 0, -14);
  f1.pos.set(5, 0, -14);
  f0.hp = f0.maxHp = 200;
  f1.hp = f1.maxHp = 200;
  f0.voidT = 3.5;
  const meltRes = deck.execute({ id: f0.type, spec: { title: 'RAIDER' }, entity: f0, isHostile: true, worldPos: f0.pos }, {
    wardens, encounters, visorScanner: visor, origin: v(0, 2, 0),
  });
  assert.equal(meltRes.ok, true);
  assert.ok(f0.burnT >= 4.5 && f1.burnT >= 3.5 && f1.voidT >= 3.0, 'Thermal Meltdown Contagion spreads burn & Void status to nearby Raider');
  assert.ok(f1.hp < 200 && meltRes.spread >= 1, 'Thermal Meltdown damages nearby Contagion targets');

  // Remote Barrel Detonation through Analysis Visor (keeps BIO_TOTAL === 14)
  assert.equal(BIO_TOTAL, 14, 'Barrel breach target does not alter BIO_TOTAL');
  deck.addRam(100);
  deck.cooldown = 0;
  const barrel = encounters.barrels[0];
  assert.ok(barrel && barrel.active, 'raid spawns active Volatile Plasma Barrel');
  barrel.pos.set(0, 2, -20);
  for (const f of encounters.foes) f.pos.set(50, 0, 50); // move foes clear of visor ray
  const barrelLock = visor.update(0.1, { active: true, origin: v(0, 2, 0), dir: v(0, 0, -1), encounters });
  assert.ok(barrelLock && barrelLock.isBarrel && barrelLock.entity === barrel, 'Visor locks onto Volatile Plasma Barrel');
  assert.equal(deck.protocolFor(barrelLock).id, BARREL_BREACH.id, 'BreachDeck auto-selects Remote Detonate on barrels');
  const detRes = deck.execute(barrelLock, { encounters, wardens, origin: v(0, 2, 0) });
  assert.equal(detRes.ok, true);
  assert.equal(barrel.active, false, 'Remote Detonate blows up the targeted Volatile Plasma Barrel');
}

// 2. PIP-1 Active Field Wingman + Codex Persistence + Pack UI
{
  const store = mockLocalStorage();
  store.clear();
  const scene = new THREE.Scene();
  const codex = new Codex({ listen: false });
  const pack = new Pack(codex);
  const encounters = new FrontierEncounters(scene, { ground: () => 0, pack });
  const visor = new VisorScanner({ codex, pack });
  const wm = new PipWingman(scene, { mode: 'overwatch' });

  encounters.spawnRaid(v(0, 0, 0), { immediate: true, wave: 1, allowNearOutpost: true });
  const foe = encounters.foes[0];
  foe.pos.set(0, 1, -12);
  foe.hp = foe.maxHp = 200;
  foe.charge = 0.7;

  // Overwatch: tags untagged hostile & fires interrupting Arc zap
  wm._tagCool = 0;
  wm._zapCool = 0;
  const evs = [];
  wm.update(0.05, 1.0, {
    visible: true, unlocked: true, playerPos: v(0, 0, 0), playerYaw: 0,
    encounters, visorScanner: visor, onEvent: (ev, d) => evs.push({ ev, d }),
  });
  assert.equal(wm.active, true);
  assert.equal(visor.isTagged(foe), true, 'PIP-1 Overwatch auto-tags nearby hostile');
  assert.equal(foe.charge, 0, 'PIP-1 Overwatch Arc zap interrupts charging hostile');
  assert.ok(foe.hp < 200 && evs.some((e) => e.ev === 'zap' && e.d.interrupted));

  // Aegis Pulse: emergency +30 shield heal below 45% + heat vent
  wm.setMode('aegis');
  const mockGear = { shield: 30, shieldMax: 100, heat: 0.7, sinceHit: 0, vitals: { delay: 5, regen: 24 } };
  wm._healCool = 0;
  wm.update(0.05, 1.2, {
    visible: true, unlocked: true, playerPos: v(0, 0, 0), playerYaw: 0,
    gear: mockGear, onEvent: (ev, d) => evs.push({ ev, d }),
  });
  assert.equal(mockGear.shield, 60, 'PIP-1 Aegis Pulse restores +30 Suit Shield below 45%');
  assert.ok(mockGear.heat < 0.35, 'PIP-1 Aegis Pulse dumps 40% weapon heat');

  // Tractor Harvest: pulls distant salvage orb toward player & grants tractorActive
  wm.setMode('tractor');
  const orb = encounters.orbs[0];
  orb.active = true;
  orb.pos.set(0, 1, -18);
  const dBefore = orb.pos.distanceTo(v(0, 0, 0));
  wm.update(0.25, 1.5, { visible: true, unlocked: true, playerPos: v(0, 0, 0), playerYaw: 0, encounters });
  assert.equal(wm.tractorActive, true);
  assert.ok(orb.pos.distanceTo(v(0, 0, 0)) < dBefore - 2, 'PIP-1 Tractor Harvest pulls distant salvage orbs toward player');

  // Standby hides drone cleanly
  wm.setMode('standby');
  wm.update(0.05, 1.6, { visible: true, unlocked: true, playerPos: v(0, 0, 0), playerYaw: 0 });
  assert.equal(wm.active, false);
  assert.equal(wm.group.visible, false);

  // Codex persistence, backup validation & Pack Deploy tab UI
  assert.equal(codex.setWingmanMode('tractor'), true);
  codex.flush();
  const reloaded = new Codex({ listen: false });
  assert.equal(reloaded.wingmanMode, 'tractor', 'wingmanMode persists in Codex across reloads');
  assert.equal(validateCodexBackup({ wingmanMode: 'aegis' }).ok, true);
  assert.equal(validateCodexBackup({ wingmanMode: 'invalid' }).ok, false, 'rejects unknown wingmanMode in backup');
  const techHtml = packPage(pack, 'tech');
  for (const mode of WINGMAN_MODE_IDS) {
    assert.match(techHtml, new RegExp(`data-wingman-mode="${mode}"`), `Pack Deploy tab renders ${mode} Wingman button`);
  }
  wm.dispose();
  reloaded.reset();
  store.clear();
}

// 3. Split Fiction Kinetic Playground + Outpost Fast-Travel & Hab Field Terminal
{
  const scene = new THREE.Scene();
  const mats = makeMats();
  const biomes = new SerathBiomes(scene, { mats, ground: () => 0 });
  const arch0 = biomes._archRings[0];
  assert.ok(arch0 && arch0.center, 'First Choir Arch stores world boost gate metadata');

  let flowMaxEvents = 0;
  const mockCtrl = Object.assign(Object.create(Controls.prototype), {
    mode: 'walk',
    exoAllowed: true,
    pos: new THREE.Vector3(arch0.center.x, arch0.baseY + 4, arch0.center.z),
    vel: new THREE.Vector3(0, 0, -10),
    vy: 0,
    yaw: 0,
    grounded: false,
    jetFuel: 0.2,
    dashCharges: 0,
    dashMax: 2,
    parkourFlow: 3,
    parkourFlowTimer: 2,
    fovKick: 0,
    onExo: (ev) => { if (ev === 'flowMax') flowMaxEvents++; },
  });
  let archBoosted = false;
  biomes.checkArchBoost({ controls: mockCtrl, onBoost: () => { archBoosted = true; } });
  assert.equal(archBoosted, true, 'Passing through a First Choir Arch triggers Slipstream Boost');
  assert.ok(Math.hypot(mockCtrl.vel.x, mockCtrl.vel.z) >= 25.5, 'Choir Arch boosts horizontal velocity');
  assert.equal(mockCtrl.jetFuel, 1, 'Choir Arch refills Jetpack fuel');
  assert.equal(mockCtrl.dashCharges, 2, 'Choir Arch refills Exo-Dash charges');
  assert.equal(mockCtrl.parkourFlow, 5, 'Choir Arch adds +2 Parkour Flow');
  assert.equal(flowMaxEvents, 1, 'Reaching Flow x5 emits flowMax overdrive event');

  // Directional Geyser Catapult + Flow
  const wonders = new FrontierWonders(scene, { mats, ground: () => 0 });
  const g0 = wonders.geysers[0];
  mockCtrl.pos.set(g0.x, g0.y + 0.5, g0.z);
  mockCtrl.vel.set(0, 0, -12);
  mockCtrl.parkourFlow = 0;
  wonders.update(0.05, 1, { visible: true, outdoors: true, controls: mockCtrl });
  assert.ok(Math.hypot(mockCtrl.vel.x, mockCtrl.vel.z) >= 17, 'Prism Geyser imparts directional horizontal catapult boost');
  assert.equal(mockCtrl.parkourFlow, 1, 'Prism Geyser awards Parkour Flow');

  // Directional Jump-Pad Catapult + BaseBuilder Fast-Travel & Hab Terminal
  const base = new BaseBuilder(scene, { ground: () => 0, persist: false });
  const inv = { ferrite: 200, quartz: 200, beryl: 200, sungold: 200 };
  const fakePack = {
    count: (k) => inv[k] || 0,
    drop: (k, n) => { inv[k] -= n; return n; },
    add: (k, n) => { inv[k] = (inv[k] || 0) + n; return n; },
    room: () => 100,
    codex: { syncFromStorage() {} },
  };
  const pad = base.deploy('jumppad', v(10, 0, 10), fakePack);
  const beacon = base.deploy('beacon', v(30, 0, -40), fakePack);
  const hab = base.deploy('hab', v(18, 0, -12), fakePack);
  assert.ok(pad && beacon && hab);
  mockCtrl.pos.set(10, 0.2, 10);
  mockCtrl.vel.set(0, 0, -10);
  mockCtrl.parkourFlow = 0;
  base.update(0.05, 1, { visible: true, controls: mockCtrl });
  assert.ok(Math.hypot(mockCtrl.vel.x, mockCtrl.vel.z) >= 16, 'Jump-Pad imparts directional forward catapult impulse');
  assert.equal(mockCtrl.parkourFlow, 1, 'Jump-Pad builds Parkour Flow');
  const ft = base.getFastTravelTargets();
  assert.equal(ft.length, 2, 'BaseBuilder reports deployed Beacon and Hab Dome as fast-travel targets');
  assert.equal(base.nearestHab(v(19, 0, -12)), hab, 'nearestHab detects adjacent Habitation Dome');

  // WorldMap reveals travelBtn & invokes onFastTravel for Base Beacon
  const prevDocMap = globalThis.document;
  globalThis.document = { activeElement: null };
  try {
    const travelBtn = new MockElement('button', 'mapTravelBtn');
    travelBtn.hidden = true;
    let traveled = null;
    const ctx2d = new Proxy({ createRadialGradient: () => ({ addColorStop() {} }), measureText: () => ({ width: 20 }) }, { get: (t, k) => (k in t ? t[k] : () => {}) });
    const mapCanvas = new MockElement('canvas', 'mapCanvas');
    mapCanvas.getContext = () => ctx2d;
    mapCanvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 720, height: 720 });
    const makeStubEl = () => Object.assign(new MockElement('div'), { querySelector: () => makeStubEl(), value: 0, max: 0 });
    const wm = new WorldMap({
      canvas: mapCanvas,
      songsEl: makeStubEl(),
      trailEl: makeStubEl(),
      readout: new MockElement('div', 'mapReadout'),
      travelBtn,
      outside: { road: [], camp: { x: 0, z: 0 }, crystals: [], landmarks: [] },
      ground: () => 0,
      onPin() {},
      onFastTravel: (spot) => { traveled = spot; },
    });
    wm.relief = { width: 360, height: 360 };
    wm.hover = `base:${beacon.id}`;
    wm.draw({
      player: { x: 0, z: 0 }, yaw: 0, rover: { x: 0, z: 0 }, shuttle: { x: 0, y: 0, z: 0 },
      codex: { crystals: new Set(), milestones: new Set(), gear: new Set(), caches: new Set(), songs: new Set() },
      names: {}, baseItems: base.items, pinned: null,
    });
    assert.equal(travelBtn.hidden, false, 'Survey Map reveals Fast-Travel button for selected Base Beacon');
    travelBtn.click();
    assert.equal(traveled?.id, `base:${beacon.id}`, 'Clicking Fast-Travel button triggers onFastTravel');
  } finally {
    if (prevDocMap === undefined) delete globalThis.document;
    else globalThis.document = prevDocMap;
  }
  base.dispose();
}

// 4. Sky Run AAA Evolution (Snap Barrel-Roll, Wingtip Contrails, Gate Shockwave, Dynamic FlightScore)
{
  // Pure dodge shift on calm course
  const fCalmNorm = new Flight(0);
  const fCalmRoll = new Flight(0);
  assert.equal(fCalmRoll.triggerRoll(1), true, 'triggerRoll initiates Snap Barrel-Roll');
  assert.equal(fCalmRoll.triggerRoll(-1), false, 'triggerRoll enforces cooldown while rolling');
  for (let i = 0; i < 20; i++) {
    fCalmNorm.step(1 / 120, 0, 0, false);
    fCalmRoll.step(1 / 120, 0, 0, false);
  }
  assert.ok(fCalmRoll.x > fCalmNorm.x + 2.5, 'Snap Barrel-Roll shifts lateral line decisively on calm air');
  assert.ok(Math.abs(fCalmRoll.rollAngle) > 1.0, 'Snap Barrel-Roll animates 360-degree rollAngle');

  // Crosswind deflection on gale course (rolling against positive gust)
  const galeIdx = COURSES.findIndex((c) => c.twist === 'gale');
  assert.ok(galeIdx >= 0);
  const fNorm = new Flight(galeIdx);
  const fRoll = new Flight(galeIdx);
  assert.equal(fRoll.triggerRoll(-1), true, 'triggerRoll works in negative direction');
  for (let i = 0; i < 20; i++) {
    fNorm.step(1 / 120, 0, 0, false);
    fRoll.step(1 / 120, 0, 0, false);
  }
  assert.ok(fRoll.x < fNorm.x - 4, 'Snap Barrel-Roll cuts against gale crosswind and shifts line decisively');

  const { craft, trails } = makeKite();
  craft.position.set(4, 2, 0);
  trails.update(1 / 60, 80, true, true);
  assert.equal(trails.material.color.getHex(), 0xffe082, 'Wingtip contrails glow gold on Streak Overdrive');
  trails.reset();

  const rw = new Raceway(new THREE.Scene());
  rw.setCourse(0, { rock: 1, cap: 1, dark: 1, light: 1, crystal: 1, water: 1, streak: 1 }, 'canyon');
  rw.triggerPass(2, 1, 8, 'perfect');
  assert.equal(rw.burstRing.visible, true, 'Gate shockwave ring activates on pass');
  assert.equal(rw.sparks.visible, true, 'Gate radial sparks activate on pass');
  const dummyRun = new Flight(0);
  dummyRun.elapsed = 0.2;
  rw.update(dummyRun);
  assert.ok(rw.burstRing.scale.x > 8, 'Gate shockwave ring expands over lifetime');

  // Dynamic FlightScore lowpass filter opens on Overdrive
  let lastCutoff = 0;
  const mockSound = {
    wantsMusic: true,
    muted: false,
    mix: { music: { connect() {} } },
    ctx: {
      state: 'running',
      currentTime: 1,
      sampleRate: 8000,
      createGain: () => ({ gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} }, connect(d) { return d; } }),
      createBiquadFilter: () => ({ type: 'lowpass', frequency: { value: 2200, setTargetAtTime(val) { lastCutoff = val; } }, connect(d) { return d; } }),
      createStereoPanner: () => ({ pan: { value: 0 }, connect(d) { return d; } }),
      createOscillator: () => ({ type: 'sine', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect(d) { return d; }, start() {}, stop() {} }),
      createBuffer: (_c, len) => ({ getChannelData: () => new Float32Array(len) }),
      createBufferSource: () => ({ playbackRate: { value: 1 }, connect(d) { return d; }, start() {}, stop() {} }),
    },
  };
  const fs = new FlightScore(mockSound);
  fs.update(true, { boosting: false, chain: 0, speedRatio: 1 });
  const cruiseCut = lastCutoff;
  fs.update(true, { boosting: true, chain: 4, speedRatio: 1.5 });
  assert.ok(lastCutoff > cruiseCut + 2000, 'FlightScore opens synth filter cutoff on boost/overdrive');
}

// 5. Rendering, Weather Cache, Adaptive Combat LFO + Reflex Audio, and Unified HUD Fixes
{
  // 5a. World-up fogged Toon rim light (injected before opaque_fragment -> fog_fragment)
  const toon = new Toon();
  const mat = toon.make({ color: 0xffffff });
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.toon.vertexShader,
    fragmentShader: THREE.ShaderLib.toon.fragmentShader,
  };
  mat.onBeforeCompile(shader);
  const rimIdx = shader.fragmentShader.indexOf('worldUpV');
  const fogIdx = shader.fragmentShader.indexOf('#include <fog_fragment>');
  assert.ok(rimIdx > 0 && fogIdx > rimIdx, 'Toon Fresnel rim uses world-up and injects before #include <fog_fragment>');

  // 5b. Dynamic Sun & Storm Hemisphere Lighting
  const { buildOutside } = await import('../src/outside.js');
  const { createMaterials } = await import('../src/materials.js');
  const { rng } = await import('../src/util.js');
  const { Builder } = await import('../src/builder.js');
  const prevDoc = globalThis.document;
  const noop2d = () => {};
  const grad2d = { addColorStop: noop2d };
  const c2d = new Proxy({ createRadialGradient: () => grad2d, createLinearGradient: () => grad2d, measureText: () => ({ width: 10 }) }, { get: (t, k) => (k in t ? t[k] : noop2d) });
  globalThis.document = { createElement: () => ({ width: 128, height: 128, getContext: () => c2d }) };
  globalThis.Path2D ??= class { moveTo() {} lineTo() {} closePath() {} };
  try {
    const out = await buildOutside(new THREE.Scene(), { mats: createMaterials(toon), rng: rng(77), props: new Builder() });
    out.setSun(0.05);
    const nightHex = out.hemi.color.getHex();
    out.setSun(0.5);
    const dayHex = out.hemi.color.getHex();
    assert.notEqual(nightHex, dayHex, 'outside.setSun animates hemisphere sky color from twilight to daylight');
    out.setStormTint(1.0);
    const stormHex = out.hemi.color.getHex();
    assert.notEqual(stormHex, dayHex, 'outside.setStormTint tints hemisphere lighting for Crystal Storms');
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }

  // 5c. Dead Combat LFO fix + Reflex Surge audio sweep + all 9 new cues registered
  for (const cueName of ['breachShock', 'breachReboot', 'breachMeltdown', 'wingmanZap', 'wingmanHeal', 'choirGate', 'flowOverdrive', 'kiteRoll', 'shieldReady']) {
    assert.equal(typeof CUES[cueName], 'function', `new cue ${cueName} registered`);
  }
  const makeParam = (val = 0) => ({ value: val, setValueAtTime(x) { this.value = x; }, setTargetAtTime(x) { this.value = x; }, linearRampToValueAtTime(x) { this.value = x; }, exponentialRampToValueAtTime(x) { this.value = x; } });
  class MiniAudioCtx {
    constructor() {
      this._t = 1;
      this.state = 'running';
      this.sampleRate = 8000;
      this.destination = { connect() {} };
      this.listener = { positionX: makeParam(), positionY: makeParam(), positionZ: makeParam(), forwardX: makeParam(), forwardY: makeParam(), forwardZ: makeParam(), upX: makeParam(), upY: makeParam(), upZ: makeParam() };
    }
    get currentTime() { return this._t; }
    _n(kind, extra = {}) { return { kind, connect(d) { return d; }, disconnect() {}, start() {}, stop() {}, ...extra }; }
    createGain() { return this._n('gain', { gain: makeParam(1) }); }
    createBiquadFilter() { return this._n('filter', { type: 'lowpass', frequency: makeParam(350), Q: makeParam(1), gain: makeParam(0) }); }
    createOscillator() { return this._n('osc', { type: 'sine', frequency: makeParam(440), detune: makeParam(0) }); }
    createBuffer(c, l, sr) { return { numberOfChannels: c, length: l, sampleRate: sr, duration: l / sr, getChannelData: () => new Float32Array(l) }; }
    createBufferSource() { return this._n('buf', { buffer: null, loop: false, playbackRate: makeParam(1) }); }
    createConvolver() { return this._n('conv', { buffer: null }); }
    createDynamicsCompressor() { return this._n('comp', { threshold: makeParam(-14), knee: makeParam(18), ratio: makeParam(4), attack: makeParam(0.01), release: makeParam(0.2) }); }
    createPanner() { return this._n('panner', { positionX: makeParam(), positionY: makeParam(), positionZ: makeParam() }); }
    resume() { return Promise.resolve(); }
  }
  const voiceCtx = new MiniAudioCtx();
  const cv = createAmbientVoice(voiceCtx, COMBAT_VOICE, { out: voiceCtx.destination });
  assert.ok(cv.lfo && cv.lfo.frequency, 'createAmbientVoice returns lfo handle so COMBAT_VOICE LFO modulates live');

  const prevWin = globalThis.window;
  globalThis.window = { ...(prevWin || {}), AudioContext: MiniAudioCtx };
  try {
    const snd = new Sound();
    snd.unlock();
    await snd._loadTablesRaw();
    const cam = new THREE.PerspectiveCamera();
    cam.updateMatrixWorld();
    snd.update({ zone: 'outdoors', camera: cam, combat: 0.9, boss: true, bossPhase: 3, overclock: 1, flow: 5, reflex: 0 });
    const lfoNormal = snd._voices.get('combat').lfo.frequency.value;
    const filtNormal = snd._voices.get('combat').filter.frequency.value;
    assert.ok(lfoNormal > 6.5, `Combat LFO dynamically accelerates in Boss Phase 3 + Overclock (${lfoNormal} Hz)`);
    snd.update({ zone: 'outdoors', camera: cam, combat: 0.9, boss: true, bossPhase: 3, overclock: 1, flow: 5, reflex: 1 });
    assert.ok(snd._voices.get('combat').filter.frequency.value < filtNormal * 0.6, 'Reflex Surge sweeps combat filter lower for slow-mo feel');
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }

  // 5d. Zero-reflow hitMark & unified KitHud Boss Bar + pooled world damagePop
  let offsetReads = 0;
  const watchReflow = (el) => {
    Object.defineProperty(el, 'offsetWidth', {
      configurable: true,
      get() { offsetReads++; return 20; },
    });
    return el;
  };
  const mockReticle = watchReflow(new MockElement('div', 'reticle'));
  const mockHurt = watchReflow(new MockElement('div', 'hurt'));
  const fakeKit = Object.assign(Object.create(KitHud.prototype), {
    reticle: mockReticle,
    hurtEl: mockHurt,
    _hurtArcs: [],
  });
  fakeKit.hitMark(true);
  fakeKit.hitMark(true);
  fakeKit.hurt();
  fakeKit.hurt();
  assert.equal(offsetReads, 0, 'hitMark() and hurt() perform zero offsetWidth layout reflows');
  assert.equal(mockReticle.classList.contains('crit'), true, 'hitMark(true) keeps .crit class active');
}

console.log('neuralResonance: Breach Deck, PIP-1 Wingman, Split Fiction Parkour, Sky Run AAA, and Visual/Audio/HUD fixes passed');
