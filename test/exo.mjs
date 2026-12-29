// Pure-Node unit tests for Exo-Suit tactical mobility (src/controls.js),
// 3D traversal VFX (src/exoFx.js), and kinetic ground slam world interactions (src/gear.js).
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { Controls } = await import('../src/controls.js');
const { ExoFx } = await import('../src/exoFx.js');
const { Gear } = await import('../src/gear.js');
const { Pack } = await import('../src/inventory.js');
const { Codex } = await import('../src/codex.js');

const DT = 1 / 60;

function makeControls({ floorFn = () => 0 } = {}) {
  const ctl = Object.create(Controls.prototype);
  const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 200);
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
    jetAllowed: true,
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
    onStep() {},
    onExo() {},
  });
  return { ctl, cam };
}

// Strider Servos changes walking and sprinting pace, while jet flight keeps
// its existing thrust multiplier. Gear refresh also applies respecs live.
{
  const topSpeed = ({ paceMul = 1, sprint = false, jetFlight = false } = {}) => {
    const { ctl } = makeControls();
    ctl.paceMul = paceMul;
    ctl.jetFlight = jetFlight;
    ctl.keys.add('KeyW');
    if (sprint) ctl.keys.add('ShiftLeft');
    for (let i = 0; i < 60; i++) ctl.update(DT);
    return Math.hypot(ctl.vel.x, ctl.vel.z);
  };
  for (const sprint of [false, true]) {
    const base = topSpeed({ sprint });
    const boosted = topSpeed({ paceMul: 1.15, sprint });
    assert.ok(Math.abs(boosted / base - 1.15) < 1e-9, `${sprint ? 'sprint' : 'walk'} speed gains 15%`);
  }
  assert.equal(topSpeed({ paceMul: 1, jetFlight: true }), topSpeed({ paceMul: 1.15, jetFlight: true }), 'pace skill does not change jet flight speed');
}

// 1. Exo-Dash (KeyZ): directional burst, FOV kick, charge consumption & recharge, indoors disabled
{
  const { ctl, cam } = makeControls();
  const events = [];
  ctl.onExo = (ev, data) => events.push({ ev, data });

  // Indoors (exoAllowed = false): KeyZ does nothing.
  ctl.exoAllowed = false;
  ctl.keys.add('KeyZ');
  ctl.update(DT);
  ctl.keys.delete('KeyZ');
  ctl.update(DT);
  assert.equal(ctl.dashCharges, 2, 'indoors dash does not fire');
  assert.equal(events.length, 0);

  // Outdoors: KeyZ dashes forward (-z when yaw = 0).
  ctl.exoAllowed = true;
  const z0 = ctl.pos.z;
  ctl.keys.add('KeyZ');
  ctl.update(DT);
  ctl.keys.delete('KeyZ');
  assert.equal(events[0]?.ev, 'dash', 'fires dash event');
  assert.ok(ctl.dashCharges < 1.1, `consumes one dash charge (${ctl.dashCharges.toFixed(2)})`);
  assert.ok(ctl.dashTimer > 0.15, 'dash timer active');
  assert.ok(ctl.fovKick > 5, `dash kicks camera FOV (${ctl.fovKick.toFixed(1)})`);
  for (let i = 0; i < 16; i++) ctl.update(DT);
  assert.ok(ctl.pos.z < z0 - 2.5, `dash propels player forward (${(z0 - ctl.pos.z).toFixed(2)} m)`);
  assert.ok(cam.fov >= 70, 'camera FOV updated cleanly');

  // Recharges back to 2 charges over time.
  for (let i = 0; i < 130; i++) ctl.update(DT);
  assert.ok(ctl.dashCharges > 1.95, `dash charges recharge (${ctl.dashCharges.toFixed(2)})`);
}

// 2. Power Slide (KeyC while moving) & Slide-Jump momentum carry
{
  const { ctl } = makeControls();
  const events = [];
  ctl.onExo = (ev, data) => events.push({ ev, data });

  // Build walking speed first
  ctl.keys.add('KeyW');
  for (let i = 0; i < 20; i++) ctl.update(DT);
  ctl.keys.add('KeyC');
  for (let i = 0; i < 15; i++) ctl.update(DT);
  assert.equal(ctl.sliding, true, 'enters Power Slide while moving');
  assert.ok(events.some((e) => e.ev === 'slideStart'), 'fires slideStart event');
  assert.ok(ctl.eyeOffset < -0.45, `camera drops during slide (${ctl.eyeOffset.toFixed(2)})`);
  assert.ok(Math.hypot(ctl.vel.x, ctl.vel.z) > 8, 'slide boosts horizontal speed');

  // Slide-Jump launches higher & faster than a normal jump
  ctl.jumpQueued = true;
  ctl.update(DT);
  ctl.keys.delete('KeyC');
  ctl.keys.delete('KeyW');
  assert.equal(ctl.sliding, false, 'slide ends on slide-jump');
  assert.equal(ctl.touchSlideActive, false, 'keyboard slide never latches touchSlideActive');
  assert.equal(ctl.grounded, false, 'player is airborne');
  assert.ok(ctl.vy > 5.5, `slide-jump grants boosted vertical impulse (${ctl.vy.toFixed(2)})`);
  assert.ok(Math.hypot(ctl.vel.x, ctl.vel.z) > 10, 'slide-jump carries forward momentum');
  assert.ok(events.some((e) => e.ev === 'slideJump'), 'fires slideJump event');

  // Releasing KeyC still ends keyboard slide immediately (hold-to-slide preserved)
  ctl.teleport(new THREE.Vector3(0, 0, 0), 0);
  ctl.keys.add('KeyW');
  for (let i = 0; i < 20; i++) ctl.update(DT);
  ctl.keys.add('KeyC');
  ctl.update(DT);
  assert.equal(ctl.sliding, true, 'keyboard KeyC starts slide');
  assert.equal(ctl.touchSlideActive, false, 'keyboard KeyC does not set touchSlideActive');
  ctl.keys.delete('KeyC');
  ctl.update(DT);
  assert.equal(ctl.sliding, false, 'releasing KeyC ends keyboard slide immediately');
  ctl.keys.delete('KeyW');

  // Regression: short keyboard/gamepad KeyC tap (keydown + keyup between frames)
  // leaves slamQueued=true with KeyC released; must NOT latch a touch slide on ground,
  // while still triggering Kinetic Ground Slam when airborne.
  {
    const { ctl: tapCtl } = makeControls();
    const tapEvents = [];
    tapCtl.onExo = (ev, data) => tapEvents.push({ ev, data });
    tapCtl.keys.add('KeyW');
    for (let i = 0; i < 20; i++) tapCtl.update(DT);
    // Simulate KeyC keydown then keyup before the next simulation tick
    tapCtl.slamQueued = true;
    tapCtl.keys.add('KeyC');
    tapCtl.keys.delete('KeyC');
    tapCtl._prevCrouchKey = false;
    tapCtl.update(DT);
    assert.equal(tapCtl.sliding, false, 'between-frames KeyC tap does not start or latch a slide');
    assert.equal(tapCtl.touchSlideActive, false, 'between-frames KeyC tap never sets touchSlideActive');
    assert.equal(tapCtl.slamQueued, false, 'slamQueued is consumed on the tick');
    assert.equal(tapCtl.touchSlideQueued, false, 'touchSlideQueued remains false for keyboard/gamepad');
    assert.equal(tapEvents.some((e) => e.ev === 'slideStart'), false, 'between-frames KeyC tap does not emit slideStart');
    for (let i = 0; i < 10; i++) tapCtl.update(DT);
    assert.equal(tapCtl.sliding, false, 'between-frames KeyC tap never latches across subsequent frames');
    assert.equal(tapCtl.touchSlideActive, false);

    // Same between-frames KeyC tap while airborne >= 2.2m still triggers Kinetic Ground Slam
    tapCtl.pos.y = 10;
    tapCtl.grounded = false;
    tapCtl.vy = 0;
    tapCtl.slamQueued = true;
    tapCtl.keys.add('KeyC');
    tapCtl.keys.delete('KeyC');
    tapCtl._prevCrouchKey = false;
    tapCtl.update(DT);
    assert.equal(tapCtl.slamming, true, 'between-frames KeyC tap while airborne still triggers Kinetic Ground Slam');
    assert.equal(tapCtl.touchSlideActive, false, 'airborne between-frames KeyC tap does not set touchSlideActive');
  }
}

// 2b. Touch Power Slide latch (touchSlideQueued from onSlam): sustain, Slide-Jump, cancel, airborne slam, and auto-clear
{
  const startTouchSlide = (ctl) => {
    ctl.joy = { id: 1, ox: 0, oy: 0, x: 0, y: 1, run: true };
    for (let i = 0; i < 15; i++) ctl.update(DT);
    ctl.slamQueued = true;
    ctl.touchSlideQueued = true;
    ctl.update(DT);
  };

  // Single tap latches Power Slide across frames and chains into Slide-Jump
  {
    const { ctl } = makeControls();
    const events = [];
    let launchVy = 0;
    ctl.onExo = (ev, data) => {
      events.push({ ev, data });
      if (ev === 'slideJump') launchVy = ctl.vy;
    };
    startTouchSlide(ctl);
    assert.equal(ctl.sliding, true, 'touch slamQueued starts Power Slide');
    assert.equal(ctl.touchSlideActive, true, 'touch Power Slide sets touchSlideActive latch');
    for (let i = 0; i < 15; i++) ctl.update(DT);
    assert.equal(ctl.sliding, true, 'latched touch slide sustains across frames without KeyC');
    assert.equal(ctl.touchSlideActive, true, 'touchSlideActive remains latched during slide');
    assert.ok(ctl.eyeOffset < -0.45, `latched touch slide drops camera (${ctl.eyeOffset.toFixed(2)})`);
    assert.ok(Math.hypot(ctl.vel.x, ctl.vel.z) > 7, 'latched touch slide maintains speed');

    ctl.jumpQueued = true;
    ctl.update(DT);
    assert.equal(ctl.sliding, false, 'touch Slide-Jump ends slide');
    assert.equal(ctl.touchSlideActive, false, 'touch Slide-Jump clears latch');
    assert.equal(ctl.grounded, false, 'touch Slide-Jump launches airborne');
    assert.equal(launchVy, 6.2, 'touch Slide-Jump sets vy === 6.2 on launch');
    assert.ok(Math.abs(ctl.vy - (6.2 - 13 * DT)) < 1e-9, `touch Slide-Jump applies gravity cleanly (${ctl.vy.toFixed(3)})`);
    assert.ok(events.some((e) => e.ev === 'slideJump'), 'touch Slide-Jump fires slideJump event');
  }

  // Second tap cancels latched touch slide immediately without re-queuing
  {
    const { ctl } = makeControls();
    startTouchSlide(ctl);
    for (let i = 0; i < 5; i++) ctl.update(DT);
    assert.equal(ctl.sliding, true);
    assert.equal(ctl.touchSlideActive, true);
    ctl.slamQueued = true;
    ctl.touchSlideQueued = true;
    ctl.update(DT);
    assert.equal(ctl.sliding, false, 'second touch slide tap cancels latched slide');
    assert.equal(ctl.touchSlideActive, false, 'second touch slide tap clears latch');
    assert.equal(ctl.touchSlideQueued, false, 'touchSlideQueued is consumed on cancel tick');
    ctl.update(DT);
    assert.equal(ctl.sliding, false, 'cancelled slide does not restart on next tick');
  }

  // Airborne touch tap triggers Kinetic Ground Slam and does not latch a slide on landing
  {
    const { ctl } = makeControls();
    const events = [];
    ctl.onExo = (ev, data) => events.push({ ev, data });
    ctl.pos.y = 10;
    ctl.grounded = false;
    ctl.vy = 0;
    ctl.joy = { id: 1, ox: 0, oy: 0, x: 0, y: 1, run: true };
    ctl.slamQueued = true;
    ctl.touchSlideQueued = true;
    ctl.update(DT);
    assert.equal(ctl.slamming, true, 'airborne touch tap triggers Kinetic Ground Slam');
    assert.equal(ctl.touchSlideActive, false, 'airborne slam never sets touchSlideActive');
    assert.equal(ctl.touchSlideQueued, false, 'airborne touch tap consumes touchSlideQueued on the same tick');
    for (let i = 0; i < 60 && !ctl.grounded; i++) ctl.update(DT);
    ctl.update(DT);
    assert.equal(ctl.grounded, true, 'slam lands');
    assert.equal(ctl.slamming, false, 'slamming clears on landing');
    assert.equal(ctl.sliding, false, 'landing from airborne slam does not start a slide');
    assert.equal(ctl.touchSlideActive, false, 'landing from airborne slam leaves latch clear');
    assert.ok(events.some((e) => e.ev === 'slamLand'), 'airborne slam fires slamLand');
  }

  // Automatic latch clearing on speed decay (< 2.6)
  {
    const { ctl } = makeControls();
    startTouchSlide(ctl);
    for (let i = 0; i < 120 && ctl.sliding; i++) ctl.update(DT);
    assert.equal(ctl.sliding, false, 'flat touch slide ends on speed decay');
    assert.equal(ctl.touchSlideActive, false, 'speed decay clears touchSlideActive');
  }

  // Automatic latch clearing on max duration (> 2.4s downhill)
  {
    const { ctl } = makeControls({ floorFn: (_x, z) => z * 0.25 });
    startTouchSlide(ctl);
    for (let i = 0; i < 180 && ctl.sliding; i++) ctl.update(DT);
    assert.equal(ctl.sliding, false, 'downhill touch slide ends at max duration');
    assert.equal(ctl.touchSlideActive, false, 'max duration clears touchSlideActive');
  }

  // Automatic latch clearing on wall collision
  {
    const { ctl } = makeControls();
    ctl.obstacles.push({ x0: -2, x1: 2, z0: -3.5, z1: -3.0, y0: -1, y1: 4 });
    ctl.vel.set(0, 0, -5);
    ctl.slamQueued = true;
    ctl.touchSlideQueued = true;
    ctl.update(DT);
    assert.equal(ctl.touchSlideActive, true);
    for (let i = 0; i < 30 && ctl.sliding; i++) ctl.update(DT);
    assert.equal(ctl.sliding, false, 'wall collision ends latched slide');
    assert.equal(ctl.touchSlideActive, false, 'wall collision clears touchSlideActive');
  }

  // Automatic latch clearing on Exo-Dash, tether pull, airborne edge drop, teleport, and resetInput
  {
    const { ctl } = makeControls();
    ctl.taps = new Map();
    ctl.pinchPointers = new Map();
    ctl.onJoystick = () => {};
    ctl.onStateChange = () => {};

    startTouchSlide(ctl);
    ctl.dashQueued = true;
    ctl.update(DT);
    assert.equal(ctl.sliding, false, 'Exo-Dash ends latched slide');
    assert.equal(ctl.touchSlideActive, false, 'Exo-Dash clears touchSlideActive');

    ctl.dashTimer = 0;
    startTouchSlide(ctl);
    ctl.tether = { x: 0, y: 10, z: -20, climbTo: 10 };
    ctl.update(DT);
    assert.equal(ctl.sliding, false, 'tether pull ends latched slide');
    assert.equal(ctl.touchSlideActive, false, 'tether pull clears touchSlideActive');
    ctl.tether = null;

    ctl.teleport(new THREE.Vector3(0, 0, 0), 0);
    startTouchSlide(ctl);
    ctl.teleport(new THREE.Vector3(0, 0, 0), 0);
    assert.equal(ctl.sliding, false, 'teleport ends latched slide');
    assert.equal(ctl.touchSlideActive, false, 'teleport clears touchSlideActive');

    startTouchSlide(ctl);
    ctl.setMode('drive', null);
    assert.equal(ctl.sliding, false, 'mode change ends latched slide');
    assert.equal(ctl.touchSlideActive, false, 'mode change clears touchSlideActive');
    ctl.setMode('walk');

    startTouchSlide(ctl);
    ctl.touchSlideQueued = true;
    ctl.resetInput();
    assert.equal(ctl.touchSlideQueued, false, 'resetInput clears touchSlideQueued immediately');
    assert.equal(ctl.touchSlideActive, false, 'resetInput clears touchSlideActive immediately');
    ctl.update(DT);
    assert.equal(ctl.sliding, false, 'resetInput stops latched slide on next tick');
  }

  // Automatic latch clearing on walking/sliding off an edge into airborne transition
  {
    const { ctl } = makeControls({ floorFn: (_x, z) => (z > -4 ? 0 : -5) });
    ctl.vel.set(0, 0, -5);
    ctl.slamQueued = true;
    ctl.touchSlideQueued = true;
    ctl.update(DT);
    assert.equal(ctl.touchSlideActive, true);
    for (let i = 0; i < 40 && ctl.grounded; i++) ctl.update(DT);
    assert.equal(ctl.grounded, false, 'sliding off cliff becomes airborne');
    assert.equal(ctl.sliding, false, 'airborne edge drop ends latched slide');
    assert.equal(ctl.touchSlideActive, false, 'airborne edge drop clears touchSlideActive');
  }
}

// 3. Downhill Power Slide accelerates along descending slope
{
  const { ctl } = makeControls({ floorFn: (_x, z) => z * 0.25 }); // sloping down toward -z
  ctl.keys.add('KeyW');
  for (let i = 0; i < 20; i++) ctl.update(DT);
  ctl.keys.add('KeyC');
  ctl.update(DT);
  const vStart = ctl.slideSpeed;
  for (let i = 0; i < 40; i++) ctl.update(DT);
  assert.equal(ctl.sliding, true, 'sustains slide downhill');
  assert.ok(ctl.slideSpeed > vStart + 0.8, `downhill slide accelerates (${vStart.toFixed(1)} -> ${ctl.slideSpeed.toFixed(1)})`);
}

// 4. Kinetic Ground Slam (KeyC while high in air)
{
  const { ctl } = makeControls();
  const events = [];
  ctl.onExo = (ev, data) => events.push({ ev, data });

  // Too close to ground (< 2.2 m): should not slam
  ctl.pos.y = 1.2;
  ctl.grounded = false;
  ctl.keys.add('KeyC');
  ctl.update(DT);
  ctl.keys.delete('KeyC');
  ctl.update(DT);
  assert.equal(ctl.slamming, false, 'ignores slam below 2.2 m');

  // High in air: triggers Kinetic Ground Slam and lands with impact event
  ctl.pos.y = 10;
  ctl.vy = 0;
  ctl.grounded = false;
  ctl.keys.add('KeyC');
  ctl.update(DT);
  ctl.keys.delete('KeyC');
  assert.equal(ctl.slamming, true, 'enters Kinetic Ground Slam');
  assert.ok(events.some((e) => e.ev === 'slamStart'), 'fires slamStart');
  for (let i = 0; i < 60 && !ctl.grounded; i++) ctl.update(DT);
  assert.equal(ctl.grounded, true, 'slam lands quickly');
  assert.equal(ctl.slamming, false, 'slamming clears on touchdown');
  const land = events.find((e) => e.ev === 'slamLand');
  assert.ok(land && land.data.power >= 0.9, `fires slamLand with scaled power (${land?.data?.power?.toFixed(2)})`);
  assert.ok(ctl.landKick < -0.1, 'applies camera landing impact punch');
}

// A thin overhead surface stops a burn or grapple from below and a slam from above.
{
  const { ctl } = makeControls();
  ctl.obstacles.push({ x0: -3, x1: 3, z0: -3, z1: 3, y0: 3, y1: 3.12, zone: 'outdoors' });
  ctl.jump();
  ctl.keys.add('Space');
  for (let i = 0; i < 15; i++) ctl.update(0.05);
  assert.ok(Math.abs(ctl.pos.y - 1.2) < 1e-6 && ctl.vy === 0, 'jet stops at helmet clearance');
  ctl.keys.clear();
  ctl.tether = { x: 0, y: 15, z: 0, climbTo: 15 };
  for (let i = 0; i < 8; i++) ctl.update(0.05);
  assert.ok(ctl.pos.y <= 1.2, 'grappling cannot push through the ceiling');
  ctl.tether = null;
  ctl.pos.y = 9;
  ctl.keys.add('KeyC');
  for (let i = 0; i < 10; i++) ctl.update(0.05);
  assert.equal(ctl.pos.y, 3.12);
  assert.ok(ctl.grounded && !ctl.slamming && ctl.canStandAt(0, ctl.pos.y, 0));
  ctl.keys.clear();
  ctl.keys.add('KeyW');
  for (let i = 0; i < 44; i++) ctl.update(0.05);
  assert.ok(ctl.pos.z < -5 && ctl.grounded && ctl.pos.y === 0, 'can walk off and land normally');
}

{
  const { ctl } = makeControls();
  ctl.obstacles.push({ x0: -1, x1: 1, z0: -0.53, z1: -0.5, y0: -1, y1: 4 });
  ctl.dashQueued = true;
  ctl.update(0.05);
  assert.ok(ctl.pos.z > -0.5, 'a low-frame-rate dash cannot tunnel through a thin wall');
}

// 5. ExoFx 3D shockwave rings & pooled particles
{
  const scene = new THREE.Scene();
  const fx = new ExoFx(scene);
  assert.equal(fx.mesh.count, 0, 'starts idle with zero particles');

  fx.triggerDash(new THREE.Vector3(0, 0, 0), 0, -1);
  fx.update(DT, { visible: true });
  assert.ok(fx.mesh.count > 0, 'dash spawns thruster particles');

  fx.triggerSlam(new THREE.Vector3(4, 0, -6), 1.2);
  assert.equal(fx.innerRing.visible, true, 'slam shows inner shockwave ring');
  assert.equal(fx.outerRing.visible, true, 'slam shows outer shockwave ring');
  fx.update(0.2, { visible: true });
  assert.ok(fx.outerRing.scale.x > 3, `shockwave ring expands (${fx.outerRing.scale.x.toFixed(1)})`);
  for (let i = 0; i < 40; i++) fx.update(0.05, { visible: true });
  assert.equal(fx.innerRing.visible, false, 'shockwave retires cleanly after fade');

  fx.update(0.1, { visible: true, pos: new THREE.Vector3(), vel: new THREE.Vector3(0, 0, -10), sliding: true, jetting: true });
  assert.ok(fx.mesh.count > 0, 'slide & jetpack emit wake particles');

  fx.reset();
  assert.equal(fx.mesh.count, 0, 'reset clears particles');
  assert.equal(fx.innerRing.visible, false, 'reset hides shockwave');
}

// 6. Gear.prototype.kineticSlam damages Wardens (with Capacitor shield restore) & fractures deposits
{
  const codex = new Codex({ persist: false });
  const pack = new Pack(codex);
  codex.upgrades.add('capacitor');
  const damaged = [];
  const provoked = [];
  const gained = [];
  const hits = [];
  const cues = [];
  const nearWarden = { pos: new THREE.Vector3(4, 2, 0), dead: false };
  const farWarden = { pos: new THREE.Vector3(35, 2, 0), dead: false };
  const depNear = { id: 'b1', item: 'ferrite', x: -3, y: 0, z: 2, lift: 0.8, size: 1, r: 1.5, left: 20, vault: 'vault-road' };
  const depFar = { id: 'b2', item: 'quartz', x: 30, y: 0, z: 0, lift: 1, size: 1, r: 1.5, left: 20, vault: null };

  const g = Object.create(Gear.prototype);
  Object.assign(g, {
    pack,
    shield: 60,
    shieldMax: 100,
    _at: new THREE.Vector3(),
    _v: new THREE.Vector3(),
    _burst() {},
    _gain(item, n) { const t = pack.add(item, n); gained.push({ item, t }); return t; },
    on: { milestone() {} },
    hud: { hitMark(c) { hits.push(c); }, gain() {} },
    sound: { play(name) { cues.push(name); } },
    wardens: {
      members: [nearWarden, farWarden],
      damage(w, n, opts) { damaged.push({ w, n, opts }); },
      provoke(id) { provoked.push(id); },
    },
    deposits: {
      list: [depNear, depFar],
      take(d, n) { const got = Math.min(d.left, n); d.left -= got; return got; },
    },
  });

  const res = g.kineticSlam(new THREE.Vector3(0, 0, 0), 1.2);
  assert.equal(res.wardensHit, 1, 'hits only the nearby Warden');
  assert.equal(damaged[0].w, nearWarden);
  assert.equal(damaged[0].opts.crit, true, 'slam applies critical stagger');
  assert.equal(g.shield, 75, 'Harmonic Capacitor restores +15 shield on Warden slam hit');
  assert.equal(res.depositsHit, 1, 'fractures only the nearby deposit');
  assert.equal(provoked[0], 'vault-road', 'fracturing vault deposit provokes vault Wardens');
  assert.ok(pack.count('ferrite') >= 6, `deposits ferrite into pack (${pack.count('ferrite')})`);
  assert.equal(hits[0], true, 'triggers crit hit marker');
  assert.ok(cues.includes('exoSlamHit'), 'plays exoSlamHit cue');

  // Pack upgrades enhance exo-suit mobility parameters on Gear.refresh()
  const ctl = { jetBurn: 0, jetPower: 0, dashRecharge: 0, exoPower: 0 };
  const g2 = Object.create(Gear.prototype);
  Object.assign(g2, { pack, controls: ctl, caches: [], shield: 100, shieldMax: 100, hud: { refresh() {} } });
  g2.refresh();
  assert.equal(ctl.dashRecharge, 1.65);
  assert.equal(ctl.exoPower, 1);
  assert.equal(ctl.paceMul, 1);
  pack.codex.skills.add('sur_servos');
  g2.refresh();
  assert.equal(ctl.paceMul, 1.15, 'Strider Servos updates walking pace on gear refresh');
  pack.codex.respecSkills();
  g2.refresh();
  assert.equal(ctl.paceMul, 1, 'respec restores base walking pace immediately');
  codex.upgrades.add('tanks');
  codex.upgrades.add('nozzles');
  g2.refresh();
  assert.equal(ctl.dashRecharge, 1.15, 'Twin Tanks speeds up Exo-Dash recharge');
  assert.equal(g2.dashRecharge, ctl.dashRecharge, 'main.js reads the dash rate from Gear for weather scaling');
  assert.equal(g2.jetBurn, ctl.jetBurn, 'main.js reads the burn time from Gear for weather scaling');
  assert.equal(ctl.exoPower, 1.22, 'Sungold Nozzles boosts Exo-Suit maneuver power');
}


// A landmark under a mushroom must not shove the player off its crown.
{
  const { ctl } = makeControls();
  ctl.obstacles = [
    { x: 0, z: 0, r: 2, y0: 0, y1: 3, low: true },
    { x: 0, z: 0, r: 4, y0: 6, y1: 7, zone: 'outdoors' },
  ];
  ctl.jetFlight = true;
  ctl.pos.y = 7;
  ctl._shove();
  assert.equal(ctl.pos.x, 0);
  assert.ok(ctl.canStandAt(0, 7, 0));
  ctl.pos.y = 2;
  assert.ok(!ctl.canStandAt(0, 2, 0));
  ctl._shove();
  assert.ok(ctl.pos.x > 0);
}

// Keep a walker planted on a moving back without dragging a jumping player
// along. When a shoulder moves in from the side, step out at the same height.
{
  const { ctl, cam } = makeControls();
  const shoulder = {
    x: 0, z: 0, r: 2, y0: 2, y1: 5, dx: 0.28, dy: 0.03, dz: 0.16,
    wildlife: true, active: true, zone: 'outdoors', surface: 'hull',
  };
  const parts = [shoulder];
  const advance = () => {
    shoulder.x += shoulder.dx; shoulder.z += shoulder.dz;
    shoulder.y0 += shoulder.dy; shoulder.y1 += shoulder.dy;
    ctl.followWildlife(parts);
  };
  ctl.obstacles = parts;
  ctl.teleport(new THREE.Vector3(0, 5, 0), 0);
  for (let i = 0; i < 30; i++) {
    ctl.update(DT);
    advance();
    assert.equal(ctl.pos.x, shoulder.x);
    assert.equal(ctl.pos.y, shoulder.y1);
    assert.equal(cam.position.z, shoulder.z);
    assert.ok(ctl.grounded);
  }
  ctl.jump();
  ctl.update(DT);
  const launched = ctl.pos.clone();
  advance();
  assert.ok(!ctl.grounded && ctl.pos.equals(launched));
  ctl.teleport(new THREE.Vector3(shoulder.x + 2.4, shoulder.y0, shoulder.z), 0);
  ctl.grounded = false;
  const before = ctl.pos.clone();
  advance();
  assert.ok(ctl.pos.x > before.x && ctl.pos.y === before.y);
  assert.ok(ctl.canStandAt(...ctl.pos.toArray()));
  shoulder.active = false;
  assert.ok(ctl.canStandAt(shoulder.x, shoulder.y0, shoulder.z));
  assert.equal(ctl.floorAt(shoulder.x, shoulder.z, { near: 20 }), 0);
}

console.log('exo: ok');
