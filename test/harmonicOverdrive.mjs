// Pure-Node unit tests for the Harmonic Overdrive AAA expansion:
// 1. Armory Parity (12-frame SIGHTS & keys 1-=), Foundry Weapon Mastery & complete 6-pair Elemental Alchemy
// 2. Cyberpunk Netrunner 2.0 (Neural Hijack friendly-fire & Choir Ping) + Time-Dilation Audio Low-Pass Muffle
// 3. Borderlands 4 / Cyberpunk 3-Slot Exo-Suit Loadout Presets (capture, save, atomic apply, Codex persistence & UI)
// 4. First Choir Resonance Vault Sanctuaries (3-pylon polarity lock, Choir Key 11th Relic, Overcharge Shrine) & Deep-Space Harmonic Beacon
// 5. Tactical Minimap (Patrol cones, Operation perimeter, Dispatch, Hijacked Raiders) & Survey Map (Albatross fix, Sky-Rails, Fast-Travel)
// 6. Sky Run "Resonance" Harmonic Tempo Twist, "Choir Harmonics" Easy-tier Course, Resonators Kit & 15 New Audio Cues
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';
registerThreeLoader();

import assert from 'node:assert/strict';

const THREE = await import('three');
const { Codex, validateCodexBackup } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');
const {
  FRAMES, FRAME_KEYS, FRAME_KEY_CODES, FOUNDRY_TRAITS, foundryTrait,
  equipFrame, effectiveFrame, frameUnlocked,
} = await import('../src/armory.js');
const { SIGHTS } = await import('../src/kitHud.js');
const {
  Gear, detectElementalReaction,
} = await import('../src/gear.js');
const { Wardens } = await import('../src/wardens.js');
const { FrontierEncounters } = await import('../src/encounters.js');
const { BreachDeck, BREACH_PROTOCOLS } = await import('../src/breach.js');
const { VisorScanner } = await import('../src/visorScan.js');
const { craftCyberware, equipCyberware } = await import('../src/cyberware.js');
const { craftOrdnance } = await import('../src/ordnance.js');
const {
  LOADOUT_SLOTS, LOADOUT_SLOT_IDS, LOADOUT_BY_ID,
  readLoadouts, captureLoadout, saveLoadout, applyLoadout, loadoutSummary,
} = await import('../src/loadouts.js');
const { packPage } = await import('../src/packView.js');
const {
  ChoirVaultNetwork, VAULT_PYLON_HP, VAULT_PYLON_RADIUS,
  VAULT_OVERCHARGE_RADIUS, VAULT_OVERCHARGE_COOLDOWN,
} = await import('../src/choirVaults.js');
const {
  CHOIR_VAULT_SITES, CHOIR_VAULT_EXCLUSIONS, FRONTIER_EXCLUSIONS, SKY_ISLAND_SITES,
} = await import('../src/worldData.js');
const { TrophyPedestal, TROPHY_SPECS } = await import('../src/trophies.js');
const { computePilotProgress } = await import('../src/skills.js');
const { DeepSpaceAnomaly, ANOMALY_BEACON_REWARD } = await import('../src/deepSpaceAnomalies.js');
const { TacticalMinimap } = await import('../src/minimap.js');
const { WorldMap } = await import('../src/worldMap.js');
const {
  Flight, COURSES, TWISTS, courseDifficulty,
  RESONANCE, resonanceRideAt, resonanceRadius,
} = await import('../src/flight.js');
const { Raceway } = await import('../src/raceway.js');
const { CUES } = await import('../src/cues.js');

mockLocalStorage();

const makeDummyMats = () => {
  const mat = new THREE.MeshBasicMaterial({ color: 0x888888 });
  return new Proxy({}, {
    get(_, prop) {
      if (prop === 'suitWhite' || prop === 'shipHullDark' || prop === 'screenBody') {
        return new THREE.MeshBasicMaterial({ color: 0xcccccc });
      }
      return mat;
    },
  });
};

const makeMockCanvas2D = () => {
  const ops = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    font: '10px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    imageSmoothingEnabled: true,
    save() {},
    restore() {},
    scale() {},
    translate() {},
    rotate() {},
    clearRect() {},
    fillRect(...a) { ops.push(['fillRect', ...a]); },
    strokeRect(...a) { ops.push(['strokeRect', ...a]); },
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    rect() {},
    roundRect() {},
    ellipse() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    arc(...a) { ops.push(['arc', ...a]); },
    fill() { ops.push(['fill', this.fillStyle]); },
    stroke() { ops.push(['stroke', this.strokeStyle]); },
    clip() {},
    setLineDash() {},
    drawImage() {},
    fillText(t) { ops.push(['fillText', t]); },
    strokeText(t) { ops.push(['strokeText', t]); },
    measureText(t) { return { width: String(t).length * 6 }; },
    createRadialGradient() { return { addColorStop() {} }; },
    createLinearGradient() { return { addColorStop() {} }; },
  };
  const listeners = Object.create(null);
  const canvas = {
    width: 720,
    height: 720,
    clientWidth: 720,
    style: {},
    dataset: {},
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 720, height: 720 }),
    setAttribute() {},
    hasAttribute: () => false,
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    ops,
  };
  return canvas;
};

// 1. Armory Parity (12-frame reticles & hotkeys), Foundry Weapon Mastery & 6-pair Elemental Alchemy
{
  assert.equal(FRAMES.length, 12, '12 total blaster frames');
  assert.equal(FRAME_KEYS.length, 12, 'FRAME_KEYS maps all 12 frames (1-9, 0, -, =)');
  assert.equal(FRAME_KEY_CODES.length, 12, 'FRAME_KEY_CODES maps Digit1-Equal');

  for (const frame of FRAMES) {
    assert.ok(typeof SIGHTS[frame.id] === 'string' && SIGHTS[frame.id].length > 10, `SIGHTS has SVG path for ${frame.id}`);
    const trait = foundryTrait(frame);
    assert.ok(trait && trait.name && trait.short, `foundryTrait defined for ${frame.id} (${frame.foundry})`);
  }
  assert.equal(Object.keys(FOUNDRY_TRAITS).length, 4, '4 weapon foundries with signature passive traits');

  // Hotkey mapping works cleanly for all 12 frames including Mythic frames 9-12
  assert.equal(FRAME_KEY_CODES[8], 'Digit9');
  assert.equal(FRAME_KEY_CODES[9], 'Digit0');
  assert.equal(FRAME_KEY_CODES[10], 'Minus');
  assert.equal(FRAME_KEY_CODES[11], 'Equal');

  // All 6 elemental reaction pairs are recognized symmetrically
  assert.equal(detectElementalReaction('solar', { cryoT: 3 }), 'thermal');
  assert.equal(detectElementalReaction('cryo', { burnT: 3 }), 'thermal');
  assert.equal(detectElementalReaction('arc', { cryoT: 3 }), 'superconduct');
  assert.equal(detectElementalReaction('void', { burnT: 3 }), 'singularity');
  assert.equal(detectElementalReaction('solar', { voidT: 3 }), 'singularity');
  assert.equal(detectElementalReaction('void', { cryoT: 3 }), 'fracture');
  assert.equal(detectElementalReaction('cryo', { voidT: 3 }), 'fracture');
  assert.equal(detectElementalReaction('arc', { burnT: 3 }), 'plasmaArc');
  assert.equal(detectElementalReaction('solar', { arcT: 3 }), 'plasmaArc');
  assert.equal(detectElementalReaction('arc', { primed: 3 }), 'overload');

  // Live Gear test for Fracture (Cryo + Void), Plasma Arc (Solar + Arc) & Foundry Mastery hooks
  const codex = new Codex();
  codex.gear.add('blaster');
  codex.milestones.add('overlord');
  codex.milestones.add('vaultbreaker');
  codex.dispatches.add('last-light');
  codex.anomalies.add('vespera');
  codex.skyIslands.add('aether-solar');
  codex.skyRails.add('rail-grove');
  codex.phaseRifts.add('rift-amber');
  codex.armory.finds.push('kestrel');
  assert.equal(frameUnlocked(codex, 'eclipse'), true);
  assert.equal(frameUnlocked(codex, 'solaris'), true);
  assert.equal(frameUnlocked(codex, 'vortex'), true);
  assert.equal(frameUnlocked(codex, 'kestrel'), true);
  const pack = new Pack(codex);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 500);
  camera.position.set(0, 2, 0);
  const controls = {
    mode: 'walk', pos: new THREE.Vector3(0, 0, 0), vel: new THREE.Vector3(),
    grounded: true, sliding: false, railRiding: false, sprint: false,
    keys: new Set(['BracketRight']),
    obstacles: [], free: () => true,
  };
  const wardens = new Wardens(scene, { mats: makeDummyMats(), surfaceAt: () => 0, on: {} });
  const encounters = new FrontierEncounters(scene, { ground: () => 0, pack });
  const breachDeck = new BreachDeck();
  const cues = [];
  const styles = [];
  const sound = { play: (id) => cues.push(id) };
  const hud = { refresh() {}, hitMark() {}, damagePop() {}, hurt() {}, frameGain() {} };
  const gear = new Gear(scene, {
    mats: makeDummyMats(), camera, controls, pack, deposits: { group: new THREE.Group(), nodes: [], hit: () => null },
    wardens, encounters, outside: { group: new THREE.Group(), field: { height: () => 0 } },
    solids: [], ground: () => 0, sound, hud, flash: () => {},
    on: { style: (t, b) => styles.push([t, b]) },
  });
  gear.breachDeck = breachDeck;

  // Fracture reaction: Void on Cryo-chilled Warden -> implosion, +18 RAM, reactionFracture cue
  const wA = wardens.members.find((w) => !w.boss);
  const wB = wardens.members.find((w) => !w.boss && w !== wA);
  wA.dead = wB.dead = 0;
  wA.hp = wA.maxHp = 500;
  wB.hp = wB.maxHp = 500;
  wA.pos.set(0, 2, -10);
  wB.pos.set(4, 2, -10);
  wA.cryoT = 4.0;
  breachDeck.ram = 40;
  equipFrame(pack, 'eclipse');
  gear._strike({ frame: gear.frame, eff: effectiveFrame(codex, 'eclipse'), mod: null, damage: 24 }, wA, false, new THREE.Vector3(0, 0, -1));
  assert.equal(wA.cryoT, 0, 'Fracture consumes cryo');
  assert.ok(wB.hp < 500, 'Fracture implosion damages nearby Warden');
  assert.ok(breachDeck.ram >= 58, `Fracture restores +18 Breach RAM (got ${breachDeck.ram})`);
  assert.ok(cues.includes('reactionFracture'), 'reactionFracture bespoke cue fires');
  assert.ok(styles.some(([t]) => t === 'FRACTURE ECLIPSE'), 'FRACTURE ECLIPSE style banner fires');

  // Plasma Arc reaction: Solar on Arc-charged Warden -> chains to nearby, bleeds heat, grants Overclock
  wA.dead = wB.dead = 0;
  wA.hp = wA.maxHp = 500;
  wB.hp = wB.maxHp = 500;
  wA.cryoT = wA.burnT = wA.voidT = 0;
  wA.arcT = 3.5;
  gear.heat = 0.6;
  equipFrame(pack, 'solaris');
  gear._strike({ frame: gear.frame, eff: effectiveFrame(codex, 'solaris'), mod: null, damage: 25 }, wA, false, new THREE.Vector3(0, 0, -1));
  assert.equal(wA.arcT, 0, 'Plasma Arc consumes arc');
  assert.ok(wB.burnT > 0 && wB.hp < 500, 'Plasma Arc chains solar scorch to nearby hostile');
  assert.ok(gear.heat < 0.5, 'Plasma Arc bleeds weapon heat');
  assert.ok(gear._overclockT >= 2.4, 'Plasma Arc grants 2.5s Overclock');
  assert.ok(cues.includes('reactionPlasmaArc'), 'reactionPlasmaArc bespoke cue fires');
  assert.ok(styles.some(([t]) => t === 'PLASMA ARC'), 'PLASMA ARC style banner fires');

  // Verify Gear.pickFrameKey resolves Mythic frames 9-12 via Digit9/Digit0/Minus/Equal
  gear._pendingFrame = FRAMES[0];
  assert.equal(gear.pickFrameKey('Digit9', false), true);
  assert.equal(gear._pendingFrame.id, FRAMES[8].id);
  assert.equal(gear.pickFrameKey('Digit0', false), true);
  assert.equal(gear._pendingFrame.id, FRAMES[9].id);
  assert.equal(gear.pickFrameKey('Minus', false), true);
  assert.equal(gear._pendingFrame.id, FRAMES[10].id);
  assert.equal(gear.pickFrameKey('Equal', false), true);
  assert.equal(gear._pendingFrame.id, FRAMES[11].id);
  assert.equal(gear.pickFrameKey('KeyQ', false), false);
  gear._pendingFrame = null;

  // Foundry Mastery: Aegis Tactical (Finch) airborne shield restore + Choir Reliquary RAM restore
  gear.shield = 60;
  controls.grounded = false;
  equipFrame(pack, 'finch');
  gear._applyFoundryOnHit({ frame: gear.frame }, false);
  assert.ok(gear.shield > 60, 'AEGIS TACTICAL restores suit shield on airborne hit');
  controls.grounded = true;

  breachDeck.ram = 50;
  equipFrame(pack, 'vortex');
  gear._applyFoundryOnHit({ frame: gear.frame }, true);
  assert.ok(breachDeck.ram > 50, 'CHOIR RELIQUARY restores Breach RAM on critical hit');

  // Kestrel Precision (Rook): consecutive crits stack Deadeye Telemetry up to 3
  equipFrame(pack, 'rook');
  wA.hp = wA.maxHp;
  assert.equal(gear._foundryCritBonus({ frame: gear.frame }, wA, true), 0, 'Fresh full-HP target starts at +0 bonus');
  wA.hp = wA.maxHp - 50;
  assert.ok(gear._foundryCritBonus({ frame: gear.frame }, wA, true) >= 0.14, 'Second consecutive crit scales Deadeye Telemetry');

  // Helios Foundry (Solaris): Thermal Overdrive gives +25% dmg above 50% heat
  equipFrame(pack, 'solaris');
  gear.heat = 0.2;
  assert.equal(gear._foundryThermalMul({ frame: gear.frame }), 1);
  gear.heat = 0.65;
  assert.equal(gear._foundryThermalMul({ frame: gear.frame }), 1.25, 'HELIOS FOUNDRY deals +25% dmg above 50% heat');
}

// 2. Cyberpunk Netrunner 2.0 (Neural Hijack + Choir Ping) & Time-Dilation Audio Low-Pass Muffle
{
  assert.equal(BREACH_PROTOCOLS.length, 5, '5 hostile breach protocols including neural_hijack & choir_ping');
  const codex = new Codex();
  const pack = new Pack(codex);
  const scene = new THREE.Scene();
  const wardens = new Wardens(scene, { mats: makeDummyMats(), surfaceAt: () => 0, on: {} });
  const encounters = new FrontierEncounters(scene, { ground: () => 0, pack });
  const visor = new VisorScanner({ codex, pack });
  const deck = new BreachDeck();
  const cues = [];
  const sound = { play: (id) => cues.push(id) };

  // Spawn 2 raiders side-by-side and hijack the first one -> friendly-fire AI strikes squadmate!
  encounters.spawnRaid(new THREE.Vector3(0, 0, -14), { allowNearOutpost: true });
  // Step pod drop so raiders materialize
  for (let i = 0; i < 40; i++) encounters.update(0.1, i * 0.1, { playerPos: new THREE.Vector3(0, 0, 0), visible: true });
  assert.ok(encounters.foes.length >= 2, 'Raid spawns at least 2 raiders');
  const [r1, r2] = encounters.foes;
  r1.dead = r2.dead = false;
  r1.hp = r1.maxHp;
  r2.hp = r2.maxHp;
  r1.pos.set(0, 0, -12);
  r2.pos.set(2.5, 0, -12);

  deck.select('neural_hijack');
  const hjRes = deck.execute(
    { id: 'raider', spec: { title: 'JACKAL' }, entity: r1, isHostile: true, worldPos: r1.pos },
    { wardens, encounters, visorScanner: visor, sound, origin: new THREE.Vector3(0, 2, 0) },
  );
  assert.equal(hjRes.ok, true, 'Neural Hijack executes cleanly on Frontier Raider');
  assert.equal(hjRes.hijacked, true);
  assert.ok(r1.hijackT >= 8.5, 'Raider stays hijacked for ~9s');
  assert.ok(cues.includes('breachHijack'), 'breachHijack cue fires');

  const r2HpBefore = r2.hp;
  let hijackStrikes = 0;
  encounters.onEvent = (ev) => { if (ev === 'hijackStrike') hijackStrikes++; };
  for (let i = 0; i < 20; i++) {
    encounters.update(0.1, 10 + i * 0.1, { playerPos: new THREE.Vector3(0, 0, 0), visible: true });
  }
  assert.ok(r2.hp < r2HpBefore || hijackStrikes > 0, 'Hijacked Raider attacks its own squadmate');

  // Neural Hijack on Warden Overlord strips Aegis shields
  deck.ram = 100;
  deck.cooldown = 0;
  const boss = wardens.members.find((w) => w.boss);
  boss.dead = 0;
  boss.hp = boss.maxHp = 800;
  boss.aegisBroken = 0;
  const bossHj = deck.execute(
    { id: 'overlord', spec: { title: 'OVERLORD' }, entity: boss, isHostile: true, worldPos: boss.pos },
    { wardens, encounters, visorScanner: visor, sound, origin: new THREE.Vector3(0, 2, 0) },
  );
  assert.equal(bossHj.ok, true);
  assert.equal(bossHj.aegisBroken, true, 'Neural Hijack strips Warden Overlord Aegis');

  // Choir Ping: tags nearby Wardens + Raiders and refunds Suit RAM
  deck.ram = 100;
  deck.cooldown = 0;
  deck.select('choir_ping');
  const w0 = wardens.members.find((w) => !w.boss);
  w0.dead = 0;
  w0.pos.set(0, 2, -12);
  const pingRes = deck.execute(
    { id: 'warden', spec: { title: 'CUSTOS' }, entity: w0, isHostile: true, worldPos: w0.pos },
    { wardens, encounters, visorScanner: visor, sound, origin: new THREE.Vector3(0, 2, 0) },
  );
  assert.equal(pingRes.ok, true, 'Choir Ping executes cleanly');
  assert.ok(pingRes.pinged >= 2, `Choir Ping tags multiple nearby hostiles (${pingRes.pinged})`);
  assert.ok(pingRes.ramRefund > 0, `Choir Ping refunds RAM (${pingRes.ramRefund})`);
  assert.ok(cues.includes('breachPing'), 'breachPing cue fires');

  // Time-Dilation Audio Muffle in src/audio.js
  function mockParam(value) {
    return {
      value,
      last: value,
      setTargetAtTime(v) { this.last = v; this.value = v; },
      setValueAtTime(v) { this.last = v; this.value = v; },
      linearRampToValueAtTime(v) { this.last = v; this.value = v; },
      exponentialRampToValueAtTime(v) { this.last = v; this.value = v; },
      cancelScheduledValues() {},
    };
  }
  class MiniAudioCtx {
    constructor() {
      this.currentTime = 1;
      this.sampleRate = 8000;
      this.state = 'running';
      this.destination = { connect() {} };
      this.listener = {
        positionX: mockParam(0), positionY: mockParam(0), positionZ: mockParam(0),
        forwardX: mockParam(0), forwardY: mockParam(0), forwardZ: mockParam(-1),
        upX: mockParam(0), upY: mockParam(1), upZ: mockParam(0),
      };
    }
    resume() { return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
    _n(params = []) {
      const n = { connect(d) { return d; }, disconnect() {}, start() {}, stop() {} };
      for (const p of params) n[p] = mockParam(p === 'gain' || p === 'playbackRate' ? 1 : 0);
      return n;
    }
    createGain() { return this._n(['gain']); }
    createOscillator() { return this._n(['frequency', 'detune']); }
    createBufferSource() { return this._n(['playbackRate', 'detune']); }
    createBiquadFilter() { return this._n(['frequency', 'Q', 'gain']); }
    createPanner() { return this._n(['positionX', 'positionY', 'positionZ']); }
    createConvolver() { return this._n(); }
    createDynamicsCompressor() { return this._n(['threshold', 'knee', 'ratio', 'attack', 'release']); }
    createBuffer(ch, len, sr) {
      const data = Array.from({ length: ch }, () => new Float32Array(len));
      return { duration: len / sr, length: len, getChannelData: (i) => data[i] };
    }
  }
  const prevWin = globalThis.window;
  globalThis.window = { AudioContext: MiniAudioCtx };
  try {
    const { Sound } = await import('../src/audio.js');
    const snd = new Sound();
    snd.unlock();
    const cam = new THREE.PerspectiveCamera();
    snd.update({ camera: cam, zone: 'outdoors', reflex: 0 });
    assert.ok(snd.dilationHz > 20000, `Normal audio cutoff is open (${snd.dilationHz} Hz)`);
    snd.update({ camera: cam, zone: 'outdoors', reflex: 1 });
    assert.ok(snd.dilationHz <= 1100, `Time-Dilation sweeps low-pass cutoff down (${snd.dilationHz} Hz)`);
    snd.update({ camera: cam, zone: 'outdoors', reflex: 0 });
    assert.ok(snd.dilationHz > 20000, `Cutoff recovers cleanly when reflex ends (${snd.dilationHz} Hz)`);
  } finally {
    globalThis.window = prevWin;
  }
}

// 3. Borderlands 4 / Cyberpunk 3-Slot Exo-Suit Loadout Presets + Armory DOM Markup
{
  assert.equal(LOADOUT_SLOTS.length, 3);
  assert.deepEqual(LOADOUT_SLOT_IDS, ['slot1', 'slot2', 'slot3']);
  assert.ok(LOADOUT_BY_ID.slot1 && LOADOUT_BY_ID.slot2 && LOADOUT_BY_ID.slot3);

  const codex = new Codex();
  codex.gear.add('blaster');
  codex.milestones.add('overlord');
  codex.phaseRifts.add('rift-amber');
  codex.skyIslands.add('aether-solar');
  const pack = new Pack(codex);
  pack.add('ferrite', 80);
  pack.add('quartz', 80);
  pack.add('beryl', 80);
  pack.add('sungold', 80);
  pack.add('core', 10);
  craftOrdnance(pack, 'mirv');
  craftCyberware(pack, 'kerenzikov');
  equipCyberware(pack, 'kerenzikov', { install: true });
  equipFrame(pack, 'solaris');
  codex.setActionSkill('supernova');
  codex.setWingmanMode('aegis');

  const snap = captureLoadout(codex);
  assert.equal(snap.frame, 'solaris');
  assert.equal(snap.ordnance, 'mirv');
  assert.equal(snap.actionSkill, 'supernova');
  assert.equal(snap.wingman, 'aegis');
  assert.equal(snap.cyberware.neural, 'kerenzikov');

  assert.equal(saveLoadout(pack, 'slot1'), true, 'Saves live build into slot1');
  assert.ok(readLoadouts(codex.loadouts).slot1, 'Persisted in codex.loadouts');
  assert.equal(loadoutSummary(codex, 'slot1').saved, true);

  // Apply archetype slot2 (Neural Phantom -> swaps to owned/available parts and reports locked ones cleanly)
  const res2 = applyLoadout(pack, 'slot2');
  assert.equal(res2.ok, true);
  assert.equal(codex.actionSkill, 'singularity', 'Slot 2 swaps Action Skill to Choir Singularity Well');
  assert.equal(codex.wingmanMode, 'echo', 'Slot 2 swaps PIP-1 Wingman to Harmonic Echo');

  // Re-apply saved slot1 -> restores Solaris, Solar MIRV, Supernova, Aegis & Kerenzikov atomically!
  const res1 = applyLoadout(pack, 'slot1');
  assert.equal(res1.ok, true);
  assert.equal(codex.armory.equipped, 'solaris');
  assert.equal(codex.ordnance.equipped, 'mirv');
  assert.equal(codex.actionSkill, 'supernova');
  assert.equal(codex.wingmanMode, 'aegis');
  assert.equal(codex.cyberware.equipped.neural, 'kerenzikov');

  // Codex backup validation & persistence round-trip
  assert.equal(validateCodexBackup({ loadouts: { slot1: snap } }).ok, true);
  assert.equal(validateCodexBackup({ loadouts: 'bad' }).ok, false);
  codex.flush();
  const reloaded = new Codex();
  assert.equal(reloaded.loadouts.slot1.frame, 'solaris', 'Loadout survives Codex storage reload');

  // Armory tab renders Foundry Trait badge, 1-= hotkeys & Exo-Suit Loadout Presets bay
  const html = packPage(pack, 'armory', 'solaris');
  assert.ok(html.includes('kit-foundry-trait'), 'Armory renders Foundry Mastery Trait badge');
  assert.ok(html.includes('kit-loadouts'), 'Armory renders Exo-Suit Loadout Presets bay');
  assert.ok(html.includes('data-apply-loadout="slot1"'), 'Armory renders Load button for slot1');
  assert.ok(html.includes('data-save-loadout="slot1"'), 'Armory renders Save button for slot1');
  assert.ok(html.includes('<kbd class="keys-only">=</kbd>'), 'Armory renders "=" hotkey badge for 12th frame');
}

// 4. First Choir Resonance Vault Sanctuaries, 11th Choir Key Relic, Pilot XP & Deep-Space Harmonic Beacon
{
  assert.equal(CHOIR_VAULT_SITES.length, 3, '3 First Choir Resonance Vault Sanctuaries');
  assert.equal(CHOIR_VAULT_EXCLUSIONS.length, 3);
  for (const ex of CHOIR_VAULT_EXCLUSIONS) {
    assert.ok(FRONTIER_EXCLUSIONS.includes(ex), `FRONTIER_EXCLUSIONS includes ${ex.x},${ex.z}`);
    assert.equal(ex.scatter, 0, 'scatter: 0 preserves saved crystal indices');
  }
  assert.equal(VAULT_PYLON_HP, 75);
  assert.equal(VAULT_PYLON_RADIUS, 1.9);
  assert.equal(VAULT_OVERCHARGE_RADIUS, 8.5);
  assert.equal(VAULT_OVERCHARGE_COOLDOWN, 25);
  assert.equal(TROPHY_SPECS.length, 18, '18 Expedition Relics including Choir Key, Glimmer Crest, Titan Crest, Dreadnought Core, Crucible Crown, Admiral Astrolabe, Convoy Crest & Equinox Prism');
  assert.ok(TROPHY_SPECS.some((s) => s.id === 'choirVault' && s.name === 'Choir Key'));

  const scene = new THREE.Scene();
  const crackedEvents = [];
  const unsealedEvents = [];
  const vaults = new ChoirVaultNetwork(scene, {
    mats: makeDummyMats(),
    ground: () => 2,
    onPylonCrack: (ev) => crackedEvents.push(ev),
    onUnseal: (ev) => unsealedEvents.push(ev),
  });
  assert.equal(vaults.vaults.length, 3);
  assert.equal(vaults.obstacles.length, 12, 'each sanctuary registers 1 central dais + 3 outer pylon obstacles');

  const v0 = vaults.vaults[0];
  assert.equal(v0.pylons.length, 3, 'each sanctuary has 3 outer elemental lock pylons');
  // Test ray-hit + 2x polarity-match damage on pylon 0
  const p0 = v0.pylons[0];
  const rayOrigin = p0.pos.clone().add(new THREE.Vector3(0, 0, 8));
  const rayHit = vaults.hitPylonRay(rayOrigin, new THREE.Vector3(0, 0, -1), 20);
  assert.ok(rayHit && rayHit.pylon === p0, 'hitPylonRay hits outer lock pylon cleanly');
  const resMatch = vaults.damagePylon(v0, p0, 40, { element: p0.polarity });
  assert.equal(resMatch.polarityMatch, true, 'matching element triggers 2x polarity bonus');
  assert.equal(resMatch.dealt, 80, '40 * 2 = 80 cracks 75 HP pylon in one shot');
  assert.equal(resMatch.cracked, true);
  assert.equal(crackedEvents.length, 1);

  // Shatter remaining 2 pylons -> auto-unseals sanctuary!
  vaults.shatterNear(v0.pylons[1].pos, 3, 80);
  vaults.shatterNear(v0.pylons[2].pos, 3, 80);
  assert.equal(v0.unsealed, true, 'cracking all 3 pylons unseals the sanctuary');
  assert.equal(unsealedEvents.length, 1);

  // Overcharge Shrine triggers once when stepping inside unsealed sanctuary, then respects cooldown
  let overcharges = 0;
  vaults.update(0.1, 1.0, {
    visible: true,
    playerPos: new THREE.Vector3(v0.x, v0.gy + 0.2, v0.z),
    onOvercharge: () => overcharges++,
  });
  vaults.update(0.1, 1.1, {
    visible: true,
    playerPos: new THREE.Vector3(v0.x, v0.gy + 0.2, v0.z),
    onOvercharge: () => overcharges++,
  });
  assert.equal(overcharges, 1, 'Overcharge Shrine triggers once then respects cooldown');

  // Codex persistence, Pilot XP, Trophy Pedestal lighting & reset
  const codex = new Codex();
  const xpBefore = computePilotProgress(codex).xp;
  assert.equal(codex.recordChoirVault('vault-embers'), true);
  assert.equal(codex.recordChoirVault('vault-embers'), false, 'duplicate record is idempotent');
  assert.ok(codex.milestones.has('choirVault'), 'first vault unlocks choirVault milestone');
  assert.ok(codex.logs.has('choirVault'), 'first vault unlocks choirVault lore log');
  const xpAfterFirst = computePilotProgress(codex).xp;
  assert.ok(xpAfterFirst >= xpBefore + 120, 'First Choir Vault grants vault + milestone + log Pilot XP');
  codex.recordChoirVault('vault-frost');
  assert.equal(computePilotProgress(codex).xp, xpAfterFirst + 120, 'Each additional Choir Vault grants +120 Pilot XP');
  codex.recordChoirVault('vault-echoes');
  assert.ok(codex.milestones.has('vaultMaster'), 'unsealing all 3 unlocks vaultMaster milestone');
  assert.equal(validateCodexBackup({ choirVaults: ['vault-embers'] }).ok, true);
  assert.equal(validateCodexBackup({ choirVaults: [42] }).ok, false);

  const pedestal = new TrophyPedestal(scene, { mats: makeDummyMats() });
  pedestal.sync(codex);
  assert.equal(pedestal.slots.length, 18);
  assert.ok(pedestal.slots.some((s) => s.id === 'choirVault' && s.unlocked), '11th Choir Key Relic lights up');

  vaults.reset();
  assert.equal(vaults.unsealedCount, 0);
  vaults.syncUnsealed(codex.choirVaults);
  assert.equal(vaults.unsealedCount, 3);
  vaults.dispose();

  // Deep-Space Anomaly Harmonic Survey Beacon
  assert.ok(ANOMALY_BEACON_REWARD.patch >= 1 && ANOMALY_BEACON_REWARD.sungold > 0);
  const anom = new DeepSpaceAnomaly(scene, { id: 'vespera-prime', name: 'Vespera Prime' });
  assert.ok(anom.beacon && !anom.beaconClaimed, 'remote system spawns orbiting Harmonic Survey Beacon');
  let beaconClaimInfo = null;
  anom.update(0.1, 2.0, anom.beacon.pos.clone(), {
    onBeaconClaim: (_b, info) => { beaconClaimInfo = info; },
  });
  assert.ok(anom.beaconClaimed && beaconClaimInfo, 'flying through Harmonic Beacon claims it');
  assert.equal(beaconClaimInfo.hullRestore, 0.4);
  assert.equal(beaconClaimInfo.shieldRestore, 1.0);
  assert.equal(beaconClaimInfo.empReset, true);
}

// 5. Tactical Minimap Overhaul & World Map Bug Fix + Fast-Travel
{
  const outsideStub = {
    camp: { x: 40, y: 0, z: -30 },
    crystals: [],
    landmarks: [],
    mesas: [],
    road: [[0, 0], [40, -30]],
    mesaTop: () => -Infinity,
  };
  const mmCanvas = makeMockCanvas2D();
  const minimap = new TacticalMinimap({
    root: { hidden: false, addEventListener() {} },
    canvas: mmCanvas,
    badge: { textContent: '' },
    outside: outsideStub,
    ground: () => 0,
  });
  minimap.relief = {}; // skip relief paint in mock
  minimap.draw({
    player: { x: 0, z: 0 },
    yaw: 0,
    mode: 'recon',
    patrols: [{ id: 'p1', x: 20, z: -20, coneX: 25, coneZ: -30, coneRadius: 12, state: 'alerted', blind: false }],
    operationPerimeter: { x: 40, z: 10, radius: 28 },
    dispatchTarget: { x: -30, z: -40, label: 'COURIER' },
    encounters: { foes: [{ dead: false, pos: { x: 10, z: -10 }, hijackT: 6, charge: 0 }], barrels: [] },
    now: 1000,
  });
  assert.ok(mmCanvas.ops.some(([op, c]) => op === 'fill' && c === '#f29eff'), 'Minimap tints hijacked Raiders magenta');
  assert.ok(mmCanvas.ops.some(([op, c]) => op === 'stroke' && c === '#ffd266'), 'Minimap draws Operation perimeter ring');

  // Survey Map: fixes BIOME_SITES.freighter & enables Fast-Travel on claimed Sky-Islands + unsealed Choir Vaults
  const wmCanvas = makeMockCanvas2D();
  const mapEl = { innerHTML: '', addEventListener() {}, contains: () => false };
  const trailBtn = { textContent: '', innerHTML: '', setAttribute() {}, addEventListener() {}, hidden: false, contains: () => false };
  const trailEl = { hidden: false, querySelector: () => trailBtn, querySelectorAll: () => [], contains: () => false };
  const readoutEl = { textContent: '' };
  const travelBtn = { hidden: true, disabled: true, textContent: '', addEventListener() {} };
  const worldMap = new WorldMap({
    canvas: wmCanvas,
    songsEl: mapEl,
    readout: readoutEl,
    trailEl,
    travelBtn,
    outside: outsideStub,
    ground: () => 4,
    onPin() {},
    onFastTravel() {},
  });
  worldMap.relief = {};
  const codex = new Codex();
  codex.skyIslands.add(SKY_ISLAND_SITES[0].id);
  codex.choirVaults.add(CHOIR_VAULT_SITES[0].id);
  const prevDoc = globalThis.document;
  globalThis.document = { activeElement: null };
  try {
    worldMap.draw({
      player: { x: 0, z: 0 },
      yaw: 0,
      rover: { x: 10, z: 0 },
      shuttle: { x: 0, y: 0, z: 10 },
      codex,
      names: {},
      herd: [],
      flock: [],
      warren: null,
    });
  } finally {
    globalThis.document = prevDoc;
  }
  assert.ok(worldMap.spots.some((s) => s.id === 'biome:freighter'), 'Survey Map renders KSS Albatross Wreck (BIOME_SITES.freighter fix)');
  const ftIsland = worldMap.spots.find((s) => s.id === `island:${SKY_ISLAND_SITES[0].id}`);
  assert.ok(ftIsland?.fastTravel && ftIsland.kind === 'skyIsland' && ftIsland.worldPos.y > 4, 'Claimed Sky-Island enables elevated Fast-Travel');
  const ftVault = worldMap.spots.find((s) => s.id === `vault:${CHOIR_VAULT_SITES[0].id}`);
  assert.ok(ftVault?.fastTravel && ftVault.kind === 'choirVault', 'Unsealed Choir Vault enables Fast-Travel');
}

// 6. Sky Run "Resonance" Twist, "Choir Harmonics" Course, Resonators Kit & 15 New Audio Cues
{
  assert.ok(TWISTS.resonance, 'TWISTS.resonance registered');
  assert.equal(RESONANCE.chordEvery, 3, 'Choir Chord fires every 3rd consecutive clean gate');
  assert.ok(resonanceRideAt(0.5, 0) > 1 && resonanceRideAt(0, 1) === RESONANCE.missFloor, 'resonanceRideAt accelerates on pulse and damps on miss');

  const idx = COURSES.findIndex((c) => c.name === 'Choir Harmonics');
  assert.ok(idx >= 0, 'Course #70 "Choir Harmonics" present in COURSES');
  const course = COURSES[idx];
  assert.equal(course.twist, 'resonance');
  assert.equal(TWISTS[course.twist].kit, 'resonators');
  assert.equal(courseDifficulty(course).name, 'Easy', 'Choir Harmonics targets the rare Easy tier');
  assert.ok(resonanceRadius(course, true) > course.radius && resonanceRadius(course, false) === course.radius, 'resonanceRadius expands rings when chord-charged');

  const flight = new Flight(idx);
  assert.equal(flight.resonance, 0);
  // Step straight through the first 3 gates -> builds resonance and triggers a Choir Chord!
  let maxRes = 0;
  let chords = 0;
  for (let i = 0; i < 600 && flight.next < 4; i++) {
    const g = flight.gates[flight.next];
    if (g) {
      flight.x = g.x;
      flight.y = g.y;
    }
    flight.step(1 / 60, 0, 0, false);
    maxRes = Math.max(maxRes, flight.resonance);
    chords = Math.max(chords, flight.chords);
  }
  assert.ok(maxRes > 0.5, `Clean gates build harmonic resonance (${maxRes.toFixed(2)})`);
  assert.ok(chords >= 1, '3 consecutive clean gates trigger a Choir Chord boost refill');

  // Scenery kit builds cleanly with zero extra lights
  const raceScene = new THREE.Scene();
  const raceway = new Raceway(raceScene);
  raceway.setCourse(idx, course.look.canyon, 'resonators');
  let lights = 0;
  raceScene.traverse((o) => { if (o.isLight) lights++; });
  assert.equal(lights, 0, 'resonators scenery kit adds zero lights');
  assert.equal(raceway.blocks.length, 3, 'resonators scenery kit builds 3 track blocks cleanly');

  // All 15 new procedural audio cues registered in CUES
  const expectedCues = [
    'reactionThermal', 'reactionSuperconduct', 'reactionSingularity',
    'reactionOverload', 'reactionFracture', 'reactionPlasmaArc',
    'breachHijack', 'breachPing', 'loadoutSwap',
    'vaultPylon', 'vaultUnseal', 'vaultOvercharge',
    'anomalyBeacon', 'resonanceChord', 'resonanceBreak',
  ];
  for (const id of expectedCues) {
    assert.equal(typeof CUES[id], 'function', `CUES.${id} procedural audio cue is defined`);
  }
}

console.log('PASS: Harmonic Overdrive (6-pair Alchemy, Foundry Mastery, Netrunner 2.0, Audio Dilation, Loadouts, Choir Vaults, Maps & Sky Run Resonance)');
