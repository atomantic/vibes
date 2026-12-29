// Pure-Node unit tests for Dying Light Parkour overhaul (src/controls.js)
// and Flow combat synergy (src/gear.js).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { Controls, FLOW_SECONDS, stepLength } = await import('../src/controls.js');
const { Gear } = await import('../src/gear.js');
const { Pack } = await import('../src/inventory.js');
const { Codex } = await import('../src/codex.js');
const { Wardens } = await import('../src/wardens.js');
const { Deposits } = await import('../src/deposits.js');
const { equipFrame, frameStats } = await import('../src/armory.js');

const DT = 1 / 60;

function makeControls({ floorFn = () => 0, wallTest = null, canStand = null } = {}) {
  const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 200);
  const ctl = Object.create(Controls.prototype);
  Object.assign(ctl, {
    camera: cam,
    mode: 'walk',
    frozen: false,
    allowed: [{ all: true, y: floorFn, zone: 'outdoors', surface: 'dust' }],
    confined: null,
    obstacles: [],
    pos: new THREE.Vector3(0, floorFn(0, 0), 0),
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
    keys: new Set(),
    joy: null,
    pad: null,
    hurry: false,
    touchClimb: false,
    touchDescend: false,
    headBob: true,
    bobPhase: 0,
    bobAmp: 0,
    moving: false,
    facing: null,
    jetAllowed: false,
    canDrop: true,
    jetBurn: 3.6,
    jetPower: 1,
    jetFuel: 1,
    jetting: false,
    jetFlight: false,
    jetArm: 0,
    tether: null,
    reelSpeed: 24,
    mesaTop: null,
    exoAllowed: true,
    exoPower: 1,
    dashMax: 2,
    dashCharges: 2,
    dashRecharge: 1.65,
    dashTimer: 0,
    dashDirX: 0,
    dashDirZ: 0,
    dashQueued: false,
    _prevDashKey: false,
    sliding: false,
    touchSlideQueued: false,
    touchSlideActive: false,
    slideTimer: 0,
    slideDirX: 0,
    slideDirZ: 0,
    slideSpeed: 0,
    slamming: false,
    slamStartY: 0,
    slamQueued: false,
    _prevCrouchKey: false,
    fovKick: 0,
    eyeOffset: 0,
    landKick: 0,
    exoRoll: 0,
    mantling: false,
    mantleTimer: 0,
    mantleDur: 0.22,
    mantleFrom: new THREE.Vector3(),
    mantleTo: new THREE.Vector3(),
    mantleBoost: 0,
    wallRunSide: 0,
    wallRunTimer: 0,
    wallRunCool: 0,
    wallDirX: 0,
    wallDirZ: 0,
    wallNormalX: 0,
    wallNormalZ: 0,
    _wallStepAcc: 0,
    parkourFlow: 0,
    parkourFlowTimer: 0,
    parkourMove: '',
    onStep() {},
    onExo() {},
  });
  if (canStand) ctl.canStandAt = canStand;
  if (wallTest) ctl._hasWallAt = wallTest;
  return { ctl, cam };
}

// On a slow frame both buttons may land on the same step.
for (const charges of [0, 2]) {
  const { ctl } = makeControls();
  ctl.chargeEcho();
  ctl.dashCharges = charges;
  ctl.jumpQueued = ctl.dashQueued = true;
  ctl.update(DT);
  assert.ok(ctl.echoDash && !ctl.grounded && !ctl.jumpQueued && ctl.vy > 5);
  assert.equal(ctl.parkourFlow, 2);
  assert.equal(ctl.echoTime, 0);
  assert.ok(ctl.dashCharges >= charges);
}

// Launching toward the next return must clear the deposit just scanned,
// while the same inputs facing a solid wall stop in front of it.
for (const fps of [20, 30, 60, 120]) {
  for (const wall of [false, true]) {
    const { ctl } = makeControls();
    ctl.obstacles.push({ crystal: true, low: true, x: 0, z: -4, r: 2, y0: -20, y1: 3.2 });
    if (wall) ctl.obstacles.push({ x0: -12, x1: 12, z0: -8.1, z1: -8, y0: 0, y1: 20 });
    ctl.chargeEcho();
    ctl.jumpQueued = ctl.dashQueued = true;
    for (let i = 0; i < fps; i++) {
      ctl.update(1 / fps);
      if (Math.abs(ctl.pos.z + 4) < 2.3) assert.ok(ctl.pos.y >= 3.2, 'feet clear the tallest facet');
      if (i === Math.ceil(fps * 0.14)) assert.ok(!ctl.tryPerfectDash(), 'rise does not extend the counter window');
    }
    if (wall) assert.ok(ctl.pos.z > -8 && ctl.pos.z < -6.4, 'the wall stops the burst');
    else assert.ok(ctl.pos.z < -11, 'the burst continues over the glass');
  }
}

// Scan rewards are single-use and may be saved through a ground dodge.
{
  const { ctl } = makeControls();
  assert.equal(ctl.chargeEcho(), true);
  assert.equal(ctl.echoTime, 12);
  ctl.dashQueued = true;
  ctl.update(DT);
  assert.ok(ctl.echoTime > 11 && ctl.dashCharges < 1.1, 'ordinary ground dash spends the ordinary charge');
  ctl.dashCharges = 0;
  for (let i = 0; i < 21; i++) ctl.update(DT);
  ctl.jumpQueued = true;
  for (let i = 0; i < 9; i++) ctl.update(DT);
  const start = ctl.dashCharges, flow = ctl.parkourFlow;
  ctl.dashQueued = true;
  ctl.update(DT);
  assert.ok(ctl.echoDash && ctl.dashTimer > 0 && ctl.vy > 5 && ctl.vel.length() > 27);
  assert.equal(ctl.echoTime, 0);
  assert.equal(ctl.parkourFlow, flow + 2);
  assert.ok(ctl.dashCharges >= start && ctl.dashCharges < 1, 'no regular charge spent or required');
  ctl.chargeEcho();
  ctl._resetExo();
  assert.equal(ctl.echoTime, 0);
  assert.ok(!ctl.echoDash);
  ctl.chargeEcho();
  for (let i = 0; i < 721; i++) ctl.update(DT);
  assert.equal(ctl.echoTime, 0);
  ctl.exoAllowed = false;
  assert.equal(ctl.chargeEcho(), false);
}

// The audio and rig share a footfall phase, separate from head movement.
{
  const { ctl } = makeControls();
  const strikes = [];
  ctl.headBob = false;
  ctl.keys.add('KeyW');
  ctl.onStep = (_, event) => { if (event === 'step') strikes.push(-ctl.pos.z); };
  for (let frame = 0; frame < 180; frame++) ctl.update(DT);
  assert.ok(strikes.length >= 10 && strikes.length <= 11);
  assert.equal(strikes.length, Math.floor(ctl.stepPhase));
  assert.ok(Math.abs(strikes.at(-1) - strikes.at(-2) - stepLength(ctl.pace)) < ctl.pace * DT);
  assert.equal(ctl.bobAmp, 0);
}

// An opening dash can turn one raid hit into a counterattack, including
// at low frame rates. It does not consume or shorten an existing overclock.
for (const dt of [1 / 30, DT, 1 / 120]) {
  const { ctl } = makeControls();
  const kit = Object.create(Gear.prototype);
  const events = [];
  Object.assign(kit, {
    controls: ctl, shield: 100, _overclockT: 0, sound: { play() {} },
    hud: { hurt() {} }, on: { style: (title) => events.push(title) },
  });
  ctl.dashQueued = true;
  ctl.update(dt);
  assert.equal(kit.takeRaidHit(18), false);
  assert.equal(kit.shield, 100);
  assert.equal(kit._overclockT, 2);
  assert.equal(ctl.parkourFlow, 2, 'one point each for the dash and the counter');
  assert.equal(kit.takeRaidHit(18), true, 'a second strike on the same tick still lands');
  assert.equal(kit.shield, 82);
  assert.deepEqual(events, ['PERFECT DASH']);
  for (let t = 0; t < 0.3; t += dt) ctl.update(dt);
  ctl.dashQueued = true;
  kit._overclockT = 3;
  ctl.update(dt);
  assert.equal(kit.takeRaidHit(18), false, 'the next dash rearms the counter');
  assert.equal(kit._overclockT, 3);
  const { ctl: early } = makeControls();
  early.dashQueued = true;
  for (let t = 0; t < 0.14; t += dt) early.update(dt);
  assert.ok(early.dashTimer > 0 && !early.tryPerfectDash(), 'late in a dash a hit cannot be countered');
  early.dashTimer = 0;
  early.dashQueued = true;
  early.update(dt);
  early._resetExo();
  assert.equal(early.tryPerfectDash(), false, 'mode changes cancel the window');
}

// 1. Auto-vault over 1.2m ledge while sprinting
{
  const floorFn = (x, z) => (z < -0.5 ? 1.2 : 0);
  const { ctl } = makeControls({ floorFn });
  const events = [];
  ctl.onExo = (ev, data) => events.push({ ev, data });
  ctl.keys.add('KeyW');
  ctl.keys.add('ShiftLeft');
  ctl.update(DT);
  assert.equal(ctl.mantling, true, 'sprinting toward 1.2m ledge triggers auto-vault');
  assert.ok(events.some((e) => e.ev === 'mantle' && e.data.vault), 'mantle event flagged as vault');
  assert.ok(ctl.parkourFlow >= 1, 'vault builds parkour flow');
  for (let i = 0; i < 20; i++) ctl.update(DT);
  assert.equal(ctl.mantling, false, 'vault finishes cleanly');
  assert.ok(ctl.pos.y >= 1.15, `expected player on top of ledge, got y=${ctl.pos.y.toFixed(2)}`);
}

// 2. Ledge mantle onto 1.9m ledge with Space
{
  const floorFn = (x, z) => (z < -0.5 ? 1.9 : 0);
  const { ctl } = makeControls({ floorFn });
  const events = [];
  ctl.onExo = (ev, data) => events.push({ ev, data });
  ctl.keys.add('KeyW');
  ctl.jumpQueued = true;
  ctl.update(DT);
  assert.equal(ctl.mantling, true, 'jumping toward 1.9m ledge triggers mantle');
  assert.ok(events.some((e) => e.ev === 'mantle' && !e.data.vault), 'mantle event flagged as climb mantle');
  for (let i = 0; i < 25; i++) ctl.update(DT);
  assert.ok(ctl.pos.y >= 1.85, `expected player atop 1.9m ledge, got y=${ctl.pos.y.toFixed(2)}`);
  assert.ok(ctl.grounded, 'the mantle press does not jump a second time on top');
}

// 3. Wall-run beside vertical right wall + camera roll bank + Wall-Kick leap
{
  const wallTest = (x) => x > 0.65;
  const { ctl } = makeControls({ wallTest });
  const events = [];
  ctl.onExo = (ev, data) => events.push({ ev, data });
  ctl.grounded = false;
  ctl.pos.y = 2.0;
  ctl.vy = 0.5;
  ctl.vel.set(0, 0, -6.5);
  ctl.keys.add('KeyW');
  for (let i = 0; i < 12; i++) ctl.update(DT);
  assert.equal(ctl.wallRunSide, 1, 'airborne run along right wall engages wall-run');
  assert.ok(ctl.exoRoll < -0.05, `expected wall-run roll bank left away from right wall, got ${ctl.exoRoll.toFixed(3)}`);
  assert.ok(events.some((e) => e.ev === 'wallRunStart'), 'wallRunStart event emitted');

  // Wall-Kick leap away from the wall
  ctl.jumpQueued = true;
  ctl.update(DT);
  assert.equal(ctl.wallRunSide, 0, 'wall-kick exits wall-run');
  assert.ok(ctl.vel.x < -5, `expected wall-kick lateral velocity < -5, got ${ctl.vel.x.toFixed(2)}`);
  assert.ok(ctl.vy > 7, `expected wall-kick vertical boost > 7, got ${ctl.vy.toFixed(2)}`);
  assert.ok(events.some((e) => e.ev === 'wallKick'), 'wallKick event emitted');
  assert.equal(ctl.jumpBuffer, 0, 'wall-kick consumes the press');
}

// 4. Parkour Flow builds to cap 5 and decays after 4.5s
{
  const { ctl } = makeControls();
  const transitions = [];
  ctl.onExo = (event, { previous, flow }) => {
    if (event === 'flow') transitions.push([previous, flow]);
  };
  for (let i = 0; i < 8; i++) ctl.addParkourFlow('VAULT');
  assert.equal(ctl.parkourFlow, 5, 'flow caps at 5');
  assert.equal(ctl.parkourFlowTimer, FLOW_SECONDS);
  assert.deepEqual(transitions.slice(4, 6), [[4, 5], [5, 5]], 'HUD can distinguish reaching max flow from sustaining it');
  for (let i = 0; i < 300; i++) ctl.update(DT);
  assert.equal(ctl.parkourFlow, 0, 'flow decays to 0 after timer expires');
  ctl.addParkourFlow('SPEEDER LAUNCH', 2);
  assert.deepEqual(transitions.at(-1), [0, 2], 'a fresh chain starts from zero');
}

// 5. Indoor suppression disables mantle and wall-run
{
  const floorFn = (x, z) => (z < -0.5 ? 1.2 : 0);
  const { ctl } = makeControls({ floorFn });
  ctl.exoAllowed = false;
  ctl.keys.add('KeyW');
  ctl.keys.add('ShiftLeft');
  ctl.update(DT);
  assert.equal(ctl.mantling, false, 'mantle disabled indoors');
  assert.equal(ctl.wallRunSide, 0, 'wall-run disabled indoors');
}

// 6. Flow crit bonus in Gear: 0% at flow=0, +40% at flow=5
{
  const mats = {};
  for (const k of ['shipHullDark', 'rust', 'suitWhite', 'screenBody', 'dark', 'shipTeal', 'hullDark', 'crystalCyan', 'hull', 'wall2', 'frame', 'sungold', 'rock']) {
    mats[k] = new THREE.MeshBasicMaterial();
  }
  const scene = new THREE.Scene(), ground = () => 0;
  const outside = { crystals: [], boulders: [], blockers: [], mesaTop: () => undefined };
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 300);
  const controls = { pos: new THREE.Vector3(), tether: null, trigger: false, parkourFlow: 0 };
  const codex = new Codex({ persist: false }), pack = new Pack(codex);
  pack.grant('blaster');
  equipFrame(pack, 'rook');
  const deposits = new Deposits(scene, { mats, outside, ground });
  const wardens = new Wardens(scene, { mats, surfaceAt: ground, on: {} });
  const gear = new Gear(scene, {
    pack, camera, controls, outside, ground, mats, deposits, wardens,
    hud: { refresh() {}, gain() {}, hitMark() {}, update() {}, hurt() {}, damagePop() {} },
    sound: { play() {} }, flash() {}, on: { opened() {}, milestone() {} },
  });
  const w = wardens.members[0];
  const baseDmg = frameStats(codex, 'rook').damage;
  const shot0 = { frame: gear.frame, damage: baseDmg };
  w.hp = 500; w.dead = 0;
  gear._strike(shot0, w, true, new THREE.Vector3(0, 0, -1));
  const dealt0 = 500 - w.hp;

  controls.parkourFlow = 5;
  const shot5 = { frame: gear.frame, damage: baseDmg };
  w.hp = 500; w.dead = 0;
  gear._strike(shot5, w, true, new THREE.Vector3(0, 0, -1));
  const dealt5 = 500 - w.hp;
  assert.ok(dealt5 > dealt0, `expected flow x5 crit (${dealt5}) > flow 0 crit (${dealt0})`);
  assert.equal(dealt5, Math.round(baseDmg * 1.75 * 1.4), 'flow x5 adds +40% crit damage');
}

// Jump timing uses simulation seconds, independent of the display rate.
for (const fps of [30, 60, 120]) {
  const dt = 1 / fps;
  const walkOff = () => {
    const { ctl } = makeControls({ floorFn: (_, z) => z < -0.1 ? -3 : 0 });
    ctl.keys.add('KeyW');
    for (let i = 0; i < fps && ctl.grounded; i++) ctl.update(dt);
    assert.ok(!ctl.grounded && ctl.vy === 0, 'walked off the ledge');
    return ctl;
  };
  for (const late of [false, true]) {
    const ctl = walkOff();
    for (let i = 0; i < fps * (late ? 0.1 : 1 / 15); i++) ctl.update(dt);
    ctl.jump();
    ctl.update(dt);
    assert.equal(ctl.vy > 0, !late, `ledge grace at ${fps} fps`);
    const vy = ctl.vy;
    ctl.jump();
    ctl.update(dt);
    assert.ok(ctl.vy < vy, 'no second jump in mid-air');
  }
  for (const early of [false, true]) {
    const { ctl } = makeControls();
    ctl.grounded = false;
    ctl.pos.y = early ? 1 : 0.23;
    ctl.vy = -3;
    const steps = [];
    ctl.onStep = (_, kind) => steps.push(kind);
    ctl.jump();
    for (let i = 0; i < fps && !ctl.grounded; i++) ctl.update(dt);
    assert.deepEqual(steps, ['land'], 'buffering preserves the landing feedback');
    ctl.update(dt);
    assert.equal(ctl.vy > 0, !early, `jump buffer at ${fps} fps`);
    for (let i = 0; i < fps; i++) ctl.update(dt);
    assert.ok(ctl.grounded, 'one press cannot keep bouncing');
  }
}

// Special traversal takes priority over a buffered landing.
for (const action of ['slam', 'tether', 'wall-run']) {
  const { ctl } = makeControls();
  ctl.grounded = false;
  ctl.pos.y = 3;
  ctl.vy = -1;
  ctl.jump();
  ctl.update(DT);
  assert.ok(ctl.jumpBuffer > 0);
  if (action === 'slam') ctl.slamQueued = true;
  if (action === 'tether') ctl.tether = { x: 0, y: 6, z: -6, climbTo: 6 };
  if (action === 'wall-run') {
    ctl._hasWallAt = (x) => x > 0.65;
    ctl.vel.z = -6;
    ctl.keys.add('KeyW');
  }
  ctl.update(DT);
  assert.equal(ctl.jumpBuffer, 0, `${action} clears jump buffer`);
}

console.log('parkour tests passed');
