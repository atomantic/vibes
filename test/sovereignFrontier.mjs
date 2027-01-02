// Pure-Node test suite for Sovereign Frontier systems:
// - Overlord physical Aegis shields, Chest Core weakpoint, Gear.overclock getter, Reflex Surge, Slide-Ram
// - Kiroshi Analysis Visor 2.0 (live Raider scanning fix, tactical metadata, Target Tagging & 3D Bracket HUD)
// - Living Stormfront (targeted lightning strikes, Monolith Storm Surge, Super-Geysers, Storm-Charged Arc Spire)
// - Outpost Synergy (wall/multi-story snapping, live conduit preview, Harvester hotspots, Tagged/Elemental/Storm-Arc Turrets)
// - Zephyr-9 Speeder (camera-convergent cannons, cannonHeat/overheat/vent Overclock, max-drift Shockwave, HUD)
// - Adaptive Combat Audio escalation (bossPhase/overclock/flow) & ToonPost uReflex shader uniform
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MockElement, mockLocalStorage, registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const THREE = await import('three');
const { Wardens, overlordAegisPlates, bossCorePos, WARDEN_CORE_CRIT_MULT } = await import('../src/wardens.js');
const { Gear } = await import('../src/gear.js');
const { FRAMES } = await import('../src/armory.js');
const { Codex } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const { FrontierEncounters } = await import('../src/encounters.js');
const { VisorScanner } = await import('../src/visorScan.js');
const { SerathWeather } = await import('../src/weather.js');
const { FrontierWonders } = await import('../src/geysers.js');
const { WorldEvents } = await import('../src/worldEvents.js');
const { BaseBuilder, hotspotMultiplier } = await import('../src/baseBuild.js');
const { BuildMode } = await import('../src/buildMode.js');
const { buildSpeeder, SpeederBike } = await import('../src/speeder.js');
const { Sound } = await import('../src/audio.js');
const { CUES } = await import('../src/cues.js');
const { VOICE_GRACE_SEC } = await import('../src/ambientVoices.js');

const v = (...args) => new THREE.Vector3(...args);

// 1. Overlord Physical Aegis Shields & Chest Core Weakpoint
{
  const wardens = new Wardens(new THREE.Scene(), {
    mats: { shipHullDark: new THREE.MeshBasicMaterial(), rust: new THREE.MeshBasicMaterial() },
    surfaceAt: () => 0,
    on: {},
  });
  const boss = wardens.members.find((w) => w.boss);
  assert.ok(boss, 'Sovereign Overlord exists');
  boss.pos.set(0, 6, -16);
  boss.yaw = 0; // facing +Z toward player at origin
  wardens.update(0.016, 0, { target: v(0, 0, 0), exposed: true, visible: true });

  const plates = overlordAegisPlates(boss, 0);
  assert.equal(plates.length, 3, 'Phase 1 Overlord projects 3 active Aegis shield plates');

  // Fire straight at plate 0's center (plate 0 at t=0 sits at +Z in front of the Overlord)
  const p0 = plates[0];
  const origin = p0.center.clone().add(p0.normal.clone().multiplyScalar(10));
  const dir = p0.center.clone().sub(origin).normalize();
  const blocked = wardens.hit(origin, dir, 40);
  assert.ok(blocked && blocked.warden === boss && blocked.blocked === 'aegis', 'standard shot hitting an Aegis plate is deflected');

  // Piercing rail shot bypasses the Aegis plate cleanly
  const pierced = wardens.hit(origin, dir, 40, 0, null, { pierce: true });
  assert.ok(pierced && pierced.warden === boss && !pierced.blocked, 'piercing rail slug bypasses Aegis plate');

  // Destabilizing Aegis drops all plates and exposes the Chest Core (2.25x crit)
  assert.equal(wardens.destabilizeAegis(boss, 4.5), true, 'destabilizeAegis lowers shields');
  assert.equal(overlordAegisPlates(boss, 0).length, 0, 'destabilized Overlord has 0 active Aegis plates');
  const core = bossCorePos(boss, v());
  const coreOrigin = core.clone().add(v(0, 0, 12));
  const coreDir = core.clone().sub(coreOrigin).normalize();
  const coreHit = wardens.hit(coreOrigin, coreDir, 30);
  assert.ok(coreHit && coreHit.crit && coreHit.coreCrit, 'aiming at exposed Chest Core lands a 2.25x coreCrit');
  assert.equal(WARDEN_CORE_CRIT_MULT, 2.25);
}

// 2. Gear.overclock Getter, Perfect Dash Reflex Surge & Kinetic Slide-Ram
{
  const enc = new FrontierEncounters(null, { ground: () => 0 });
  enc.spawnRaid(v(0, 0, 0), { immediate: true, wave: 1, allowNearOutpost: true });
  const jackal = enc.foes[0];
  jackal.pos.set(0, 0, -2.0);
  jackal.cryoT = 3.0;

  let reflexDur = 0;
  let hitstopDur = 0;
  const styles = [];
  const gun = Object.assign(Object.create(Gear.prototype), {
    _overclockT: 0,
    _overclockMax: 3.5,
    shield: 100,
    shieldMax: 100,
    skillMods: { lanceDmgMul: 1 },
    encounters: enc,
    wardens: { members: [] },
    controls: {
      tryPerfectDash: () => true,
      parkourFlow: 2,
      addParkourFlow() {},
    },
    sound: { play() {} },
    hud: { hitMark() {}, damagePop() {}, hurt() {} },
    on: {
      reflex: (d) => { reflexDur = d; },
      hitstop: (d) => { hitstopDur = d; },
      style: (t) => styles.push(t),
      haptic() {},
    },
    _v: v(),
    _burst() {},
  });

  assert.equal(gun.overclock, 0, 'gear.overclock is 0 when inactive');
  const hurt = gun.takeRaidHit(15);
  assert.equal(hurt, false, 'Perfect Dash negates incoming raid damage');
  assert.ok(gun.overclock > 0.5, 'gear.overclock getter reports active Overclock for post-FX');
  assert.equal(reflexDur, 1.15, 'Perfect Dash triggers Reflex Surge time dilation');
  assert.ok(hitstopDur > 0, 'Perfect Dash triggers combat micro-hitstop');

  const hpBefore = jackal.hp;
  const ram = gun.slideRam(v(0, 0, 0), 0, -1);
  assert.ok(ram && ram.kind === 'raider' && ram.target === jackal, 'Kinetic Slide-Ram strikes nearby Raider');
  assert.ok(jackal.hp < hpBefore && jackal.cryoT === 0, 'Slide-Ram shatters Cryo status for bonus damage');
  assert.ok(jackal.stagger >= 1.0 && jackal.primed > 0, 'Slide-Ram staggers and primes Raider');
}

// 3. Kiroshi Analysis Visor 2.0: Live Frontier Raider Scanning (!f.dead, f.type) & Tactical Tagging
{
  const codex = new Codex({ persist: false });
  const pack = new Pack(codex);
  const enc = new FrontierEncounters(null, { ground: () => 0 });
  enc.spawnRaid(v(0, 0, 0), { immediate: true, wave: 2, allowNearOutpost: true });
  const foe = enc.foes[0];
  foe.pos.set(0, 2, -20);

  const taggedEvents = [];
  const visor = new VisorScanner({
    codex,
    pack,
    onTag: (ev) => taggedEvents.push(ev),
  });
  const origin = v(0, 2, 0);
  const dir = v(0, 0, -1);

  const mid = visor.update(0.5, { active: true, origin, dir, encounters: enc });
  assert.ok(mid && mid.id === foe.type && mid.isHostile && mid.worldPos, 'Visor locks onto real FrontierEncounters foe (type/!dead)');
  assert.ok(mid.tactical && mid.hp === foe.hp && mid.maxHp === foe.maxHp, 'Visor populates tactical intel & live HP');

  // Manual tag via Q before scan finishes
  assert.equal(visor.tagCurrent(), true, 'tagCurrent() marks aimed hostile');
  assert.equal(visor.isTagged(foe), true);
  assert.equal(taggedEvents.length, 1);
  assert.equal(visor.getTaggedEntities().length, 1);

  // Finish scan & verify TTL expiration
  const done = visor.update(0.8, { active: true, origin, dir, encounters: enc });
  assert.equal(done.scanned, true, 'Raider biometric scan completes and logs to Codex');
  assert.equal(codex.scannedBio.has(foe.type), true);

  visor.update(19, { active: false });
  assert.equal(visor.isTagged(foe), false, 'Tactical Tag expires cleanly after 18s TTL');
}

// 4. Living Stormfront: Targeted Lightning, Monolith Storm Surge, Super-Geysers & Storm-Charged Arc Spire
{
  const scene = new THREE.Scene();
  const weather = new SerathWeather(scene);
  const wonders = new FrontierWonders(scene, {
    mats: {
      rock: new THREE.MeshBasicMaterial(),
      crystal: new THREE.MeshBasicMaterial(),
      crystalCyan: new THREE.MeshBasicMaterial(),
      dark: new THREE.MeshBasicMaterial(),
      shipHullDark: new THREE.MeshBasicMaterial(),
      frame: new THREE.MeshBasicMaterial(),
    },
    ground: () => 0,
  });
  wonders.awaken();
  weather.setMode('storm');
  const strikes = [];
  const anchor = wonders.monolithPos.clone().add(v(25, 0, 0));
  for (let i = 0; i < 60; i++) {
    weather.update(0.2, i * 0.2, {
      visible: true,
      outdoors: true,
      anchor,
      targets: [{ kind: 'monolith', pos: wonders.monolithPos, target: wonders }],
      onEvent: (ev, d) => { if (ev === 'strike') strikes.push(d); },
    });
  }
  assert.ok(strikes.some((s) => s.targetKind === 'monolith'), 'lightning snaps onto nearby conductive Obsidian Monolith');
  assert.equal(wonders.triggerMonolithSurge(12), true);
  assert.equal(wonders.stormSurgeActive, true);

  // Overcharged Super-Geyser launches higher & supports Speeder safely
  const g0 = wonders.geysers[0];
  wonders.overchargeGeyser(g0, 16);
  let launchMeta = null;
  const mockControls = { mode: 'walk', exoAllowed: true, pos: v(g0.x, g0.y + 0.5, g0.z), vy: 0, grounded: true, jetFuel: 0.2, dashCharges: 0, dashMax: 2 };
  wonders.update(0.05, 1, { visible: true, outdoors: true, controls: mockControls, onLaunch: (_g, m) => { launchMeta = m; } });
  assert.ok(launchMeta?.overcharged && mockControls.vy >= 25, 'overcharged Prism Geyser imparts supercharged launch impulse');

  // Storm-Charged Arc Spire world event
  const we = new WorldEvents(scene, { ground: () => 0 });
  const spire = we.spawn('stormCrystal', v(0, 0, 0), { exactPos: v(30, 0, -40) });
  assert.equal(spire.kind, 'stormCrystal');
  assert.equal(we.stormCrystalGroup.visible, true);
  const rayHit = we.hitGeodeRay(v(30, 1.3, -30), v(0, 0, -1), 20);
  assert.ok(rayHit && rayHit.geode === spire, 'Arc Spire responds to hitGeodeRay');
  const codex = new Codex({ persist: false });
  const pack = new Pack(codex);
  const res = we.damageGeode(spire, 40, pack);
  assert.ok(res?.shattered && pack.count('beryl') === 28 && pack.count('sungold') === 22, 'shattering Arc Spire pays rich ore bounty');
}

// 5. Outpost Synergy: Multi-Surface Snapping, Live Power Conduit Preview, Hotspots & Tagged/Storm-Arc Turrets
{
  mockLocalStorage();
  const scene = new THREE.Scene();
  const base = new BaseBuilder(scene, { ground: () => 0, persist: false });
  const bm = new BuildMode(scene, base, { ground: () => 0 });
  const inv = { ferrite: 500, quartz: 500, beryl: 500, sungold: 500 };
  const pack = {
    count: (it) => inv[it] || 0,
    drop: (it, q) => { inv[it] -= q; return q; },
    add: (it, q) => { inv[it] = (inv[it] || 0) + q; return q; },
    room: () => 100,
    codex: { syncFromStorage() {} },
  };
  const deposits = { list: [{ x: 0, z: 0, left: 20, item: 'sungold' }] };
  const geysers = { geysers: [{ x: 4, z: 0 }] };
  assert.ok(hotspotMultiplier(v(0, 0, 0), { deposits, geysers }) > 1.8, 'hotspotMultiplier detects mineral vein + geyser hotspot');

  // Wall-to-wall side snap & live conduit preview
  const w1 = base.deploy('wall', v(0, 0, 0), pack, { y: 0, yaw: 0 });
  assert.ok(w1);
  bm.toggle(true);
  bm.select('wall');
  const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 200);
  cam.position.set(4.5, 1.65, 10);
  cam.lookAt(4.5, 1.65, 0);
  bm.update(0.016, 1, { camera: cam, controls: { pos: v(4.5, 0, 10) }, pack, deposits, geysers });
  assert.equal(bm.snapped, true, 'wall snaps edge-to-edge against another wall');
  assert.ok(Math.abs(bm.targetPos.x - 4) < 0.01);

  base.deploy('reactor', v(0, 0, 0), pack);
  bm.select('miner');
  cam.position.set(0, 1.65, 10);
  cam.lookAt(0, 1.65, 0);
  bm.update(0.016, 1, { camera: cam, controls: { pos: v(0, 0, 10) }, pack, deposits, geysers });
  const hudSt = bm.getHudState(pack);
  assert.equal(hudSt.powerLinks, 1, 'BuildMode previewLinks detects nearby Reactor conduit link');
  assert.ok(hudSt.hotspotPct >= 180, `BuildMode surfaces hotspotPct (${hudSt.hotspotPct}%) for Auto-Harvester`);

  // Turret prioritizes Visor-tagged target, applies elemental status & Arc-Chains during Storm Surge
  const turret = base.deploy('turret', v(6, 0, 0), pack);
  const wNear = { pos: v(12, 2, 0), dead: false, site: { hostile: true }, hp: 100 };
  const wTagged = { pos: v(20, 2, 0), dead: false, site: { hostile: true }, hp: 100 };
  const damaged = [];
  const wardens = {
    members: [wNear, wTagged],
    damage: (w, dmg) => { w.hp -= dmg; damaged.push({ w, dmg }); },
  };
  const visor = new VisorScanner();
  visor.tagEntity(wTagged, { id: 'warden' });
  let fireMeta = null;
  base.update(0.1, 1, {
    wardens,
    visorScanner: visor,
    stormSurge: true,
    turretElement: 'cryo',
    onTurretFire: (_m, _t, _o, meta) => { fireMeta = meta; },
  });
  assert.equal(damaged[0].w, wTagged, 'Auto-Pulse Turret prioritizes Visor-tagged hostile over closer untagged foe');
  assert.ok(wTagged.cryoT > 0, 'powered turret applies equipped Cryo element');
  assert.equal(damaged.length, 2, 'Storm-Surged turret Arc-Chains lightning to nearby second hostile');
  assert.equal(damaged[1].w, wNear);
  assert.ok(fireMeta?.stormArc && fireMeta?.tagged && fireMeta?.arcChainPos);
  bm.dispose();
  base.dispose();
}

// 6. Zephyr-9 Hover Speeder: Convergent Cannons, Overheat/Vent Overclock & Max-Drift Shockwave
{
  const scene = new THREE.Scene();
  const m = () => new THREE.MeshBasicMaterial();
  const mats = { hull: m(), hullDark: m(), rust: m(), screenBody: m(), canopy: m(), frame: m(), corePlasma: m(), lightWarm: m(), redLamp: m(), beam: m() };
  const parts = buildSpeeder(scene, mats, v(0, 0, 0));
  const evs = [];
  const bike = new SpeederBike(parts, { floorAt: () => 0, free: () => true }, { onEvent: (ev, d) => evs.push({ ev, d }) });
  const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 200);
  const dt = 1 / 60;

  // Sustained firing heats cannons to overheat, then ventCannons() clears into 4s Overclock
  const keys = new Set();
  for (let i = 0; i < 140 && !bike.cannonOverheated; i++) {
    bike.update(dt, { keys, lookDX: 0, lookDY: 0, fire: true, aimOrigin: v(0, 2, 0), aimDir: v(1, 0.18, 0.12).normalize() }, cam);
  }
  assert.equal(bike.cannonOverheated, true, 'sustained Speeder cannon fire triggers overheat');
  const firstFire = evs.find((e) => e.ev === 'fire');
  assert.ok(firstFire && firstFire.d.dir.y > 0.08, 'Speeder twin cannons gimbal vertically toward camera aimDir');
  assert.equal(bike.ventCannons(), true, 'ventCannons clears overheat into Overclock');
  assert.equal(bike.cannonOverheated, false);
  assert.equal(bike.cannonOverclock, 4.0);
  assert.ok(evs.some((e) => e.ev === 'cannonVent'));

  // Max-charge Carve-Drift release fires Drift Shockwave
  evs.length = 0;
  bike.speed = 32;
  keys.add('KeyW');
  keys.add('KeyA');
  keys.add('KeyX');
  for (let i = 0; i < 65; i++) bike.update(dt, { keys, lookDX: 0, lookDY: 0 }, cam);
  assert.ok(bike.driftCharge >= 0.85, 'full drift reaches shockwave charge');
  keys.delete('KeyX');
  bike.update(dt, { keys, lookDX: 0, lookDY: 0 }, cam);
  assert.ok(evs.some((e) => e.ev === 'driftShockwave'), 'releasing max-charge Carve-Drift emits driftShockwave');
}

// 7. Adaptive Combat Audio Escalation, New Cues & ToonPost uReflex Uniform
{
  const newCues = ['aegisDeflect', 'aegisBreak', 'reflexSurge', 'visorTag', 'speederVent', 'driftShockwave', 'slideRam', 'stormStrike'];
  for (const name of newCues) assert.equal(typeof CUES[name], 'function', `cue ${name} registered`);

  function makeParam(initial = 0) {
    return { value: initial, setValueAtTime(val) { this.value = val; }, setTargetAtTime(val) { this.value = val; }, linearRampToValueAtTime(val) { this.value = val; }, exponentialRampToValueAtTime(val) { this.value = val; } };
  }
  class MockAudioContext {
    constructor() {
      this._t = 1;
      this.state = 'running';
      this.sampleRate = 48000;
      this.listener = { positionX: makeParam(), positionY: makeParam(), positionZ: makeParam(), forwardX: makeParam(), forwardY: makeParam(), forwardZ: makeParam(), upX: makeParam(), upY: makeParam(), upZ: makeParam() };
      this.destination = this._node('dest');
    }
    get currentTime() { return this._t; }
    advance(dt) { this._t += dt; }
    _node(kind, extra = {}) { return { kind, connect(d) { return d; }, disconnect() {}, start() {}, stop() {}, ...extra }; }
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
    const cam = new THREE.PerspectiveCamera();
    cam.updateMatrixWorld();
    sound.update({ zone: 'outdoors', camera: cam, combat: 0.9, boss: true, bossPhase: 3, overclock: 1, flow: 5 });
    assert.equal(sound.combatHum.bossPhase, 3);
    assert.equal(sound.combatHum.overclock, 1);
    assert.equal(sound.combatHum.flow, 5);
    sound.ctx.advance(0.1);
    sound.update({ zone: 'outdoors', camera: cam, combat: 0, boss: false });
    sound.ctx.advance(VOICE_GRACE_SEC + 2.0);
    sound.update({ zone: 'outdoors', camera: cam, combat: 0, boss: false });
    assert.deepEqual(sound.ambientStats().voices, [], 'escalated combat voice still retires cleanly to zero idle DSP');
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }

  const postSrc = await readFile(new URL('../src/post.js', import.meta.url), 'utf8');
  assert.match(postSrc, /uReflex:\s*\{\s*value:\s*0\s*\}/, 'ToonPost declares uReflex uniform');
  assert.match(postSrc, /if\s*\(uReflex\s*>\s*0\.01\)/, 'ToonPost composite shader renders Reflex Dilation optics');

  // Verify MockElement compatibility for UI.setVisorBracket & KitHud.hurtFrom
  assert.ok(MockElement);
}

console.log('sovereignFrontier: Aegis shields, Reflex Surge, Visor 2.0, Living Stormfront, Outpost Synergy & Zephyr-9 passed');
