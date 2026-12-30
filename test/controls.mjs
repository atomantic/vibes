// Node test for src/controls.js: saved positions inside on-foot obstacles must
// be rejected (vehicle-only ones do not count), the lift, the pod's seat, and
// turning to a tapped marker, keyboard look, and precision aim.
import assert from 'node:assert/strict';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const THREE = await import('three');
const { Controls } = await import('../src/controls.js');

const ctl = Object.create(Controls.prototype);
ctl.obstacles = [
  { x0: 5.9, x1: 10.1, z0: -23.5, z1: -20.5, y0: -3, y1: 0 },
  { x0: 20, x1: 22, z0: 0, z1: 2, vehicleOnly: true },
];
assert.equal(ctl.canStandAt(8, -2.75, -22), false, 'inside the rover obstacle');
assert.equal(ctl.canStandAt(5.7, -2.75, -22), false, 'inside the walker margin');
assert.equal(ctl.canStandAt(0, -2.75, 0), true, 'open ground');
assert.equal(ctl.canStandAt(21, -2.75, 1), true, 'vehicle-only obstacles do not trap walkers');

// A lift is the only floor there is while it moves (Controls.confined).
const upstairs = { x0: -5, x1: 5, z0: -5, z1: 5, y: 0, zone: 'bay' };
const platform = { x: 0, z: 0, r: 1, y: () => -4, zone: 'cryo' };
ctl.allowed = [upstairs, platform];
ctl.confined = null;
assert.equal(ctl.floorAt(0, 0, { near: 0 }), 0, 'the room has its own floor');
assert.equal(ctl.regionAt(0, 0, 0).zone, 'bay');
ctl.confined = [platform];
assert.equal(ctl.floorAt(0, 0, { near: -4 }), -4, 'the platform carries whoever is on it');
assert.equal(ctl.floorAt(3, 0, { near: -4 }), null, 'and there is nothing to step off onto');
assert.equal(ctl.regionAt(0, 0, 0).zone, 'cryo');

// The pod keeps the player in until it opens, and their head inside it.
const sitter = Object.assign(Object.create(Controls.prototype), {
  mode: 'walk', pos: new THREE.Vector3(), vel: new THREE.Vector3(), keys: new Set(), sensitivity: 1, invertY: false,
  pinchPointers: new Map(), onStateChange() {}, isTouch: true,
});
sitter.sitAt(new THREE.Vector3(0, 1.7, 0), 0, new THREE.Vector3(0, 0, 1), { locked: true, reach: 0.8, tilt: 0.5 });
sitter._look(-9000, -9000, 0.002);
assert.deepEqual([sitter.sitState.lookYaw, sitter.sitState.lookPitch], [0.8, 0.5], 'the head turns only so far');
sitter.standUp();
assert.equal(sitter.mode, 'sit', 'a locked seat holds the player');
sitter.sitState.locked = false;
sitter.standUp();
assert.equal(sitter.mode, 'walk');
assert.deepEqual(sitter.pos.toArray(), [0, 0, 1], 'and stands them up where it was told to');

// On foot a tapped marker is one turn of the head, dropped as soon as they look round themselves.
sitter.yaw = sitter.pitch = 0;
sitter.eye = 1.65;
sitter.faceTo({ pos: new THREE.Vector3(10, 1.65, 1) });
for (let i = 0; i < 90; i++) sitter._turn(1 / 30);
assert.ok(Math.abs(sitter.yaw + Math.PI / 2) < 0.02, `turned to ${sitter.yaw}`);
assert.equal(sitter.facing, null, 'done once it is ahead');
sitter.faceTo({ pos: new THREE.Vector3(-10, 1.65, 1) });
sitter._look(5, 0, 0.002);
assert.equal(sitter.facing, null, 'a look round cancels it');

// The same normalized amount drives the visor shader, FOV and mouse response.
{
  const handlers = {}, events = { addEventListener(type, fn) { handlers[type] = fn; } };
  globalThis.window = globalThis.document = events;
  globalThis.matchMedia = () => ({ matches: false });
  const controls = () => new Controls(new THREE.PerspectiveCamera(70, 1.6, 0.1, 100), events, {
    allowed: [{ all: true, y: 0 }], obstacles: [],
    start: { pos: new THREE.Vector3(), yaw: 0, pitch: 0 },
    cinematic: [[0, 0, 0, 0, 0], [1, 0, 0, 0, 0]],
  });
  const c = controls(), cam = c.camera;
  c.locked = true;
  handlers.mousedown({ button: 2 });
  for (let i = 0; i < 60; i++) c.update(1 / 60);
  assert.ok(c.adsZoom > 0.99 && c.adsZoom <= 1, 'visor overlay reaches full intensity');
  assert.ok(Math.abs(cam.fov - 56) < 0.01, 'zoom narrows the lens by 14 degrees');
  handlers.mousemove({ movementX: 100, movementY: 0 });
  assert.ok(c.yaw < -0.15 && c.yaw > -0.16, 'precision mouse zoom slows the turn');
  handlers.mousedown({ button: 0 });
  handlers.pointerlockchange();
  assert.equal(c.triggerMouse || c.adsMouse, false, 'lost capture releases both buttons');
  c.padDrive = { fire: true, throttle: 1 };
  c.resetInput();
  assert.equal(c.padDrive, null);
  assert.equal(c.adsZoom, 0);

  // Unlocked desktop right-click and Alt keyboard fallback activate Analysis Visor / ADS.
  c.locked = false;
  c.mode = 'walk';
  handlers.mousedown({ button: 2 });
  assert.equal(c.adsMouse, true, 'unlocked canvas right-click activates adsMouse');
  assert.equal(c.adsActive, true);
  for (let i = 0; i < 60; i++) c.update(1 / 60);
  assert.ok(c.adsZoom > 0.99, 'unlocked right-click reaches full visor zoom');
  handlers.mouseup({ button: 2 });
  assert.equal(c.adsMouse, false);

  let prevented = false;
  handlers.keydown({ code: 'AltLeft', target: null, preventDefault() { prevented = true; } });
  assert.equal(prevented, true, 'AltLeft prevents browser menu activation while walking');
  assert.equal(c.adsKey, true);
  assert.equal(c.adsActive, true, 'AltLeft activates Analysis Visor / ADS without pointer lock');
  handlers.keyup({ code: 'AltLeft' });
  assert.equal(c.adsKey, false);
  assert.equal(c.adsActive, false);

  // The touch VISOR toggle aims like any other, and closes with the mode or a modal.
  c.adsTouch = true;
  assert.equal(c.adsActive, true);
  c.resetInput();
  assert.equal(c.adsTouch, false, 'resetInput closes the touch visor');
  c.adsTouch = true;

  // Mode change and resetInput clear held touch and keyboard aim states.
  c.adsKey = true;
  c.touchDrift = true;
  c.touchMissile = true;
  c.triggerTouch = true;
  c.setMode('drive', { group: { position: new THREE.Vector3() }, update() {} });
  assert.equal(c.adsKey || c.adsTouch || c.touchDrift || c.touchMissile || c.triggerTouch, false, 'setMode resets held touch and keyboard aim');

  let seenDrift = false;
  c.vehicle = { group: { position: new THREE.Vector3() }, update(_dt, input) { seenDrift = Boolean(input.drift); } };
  c.touchDrift = true;
  c.update(1 / 60);
  assert.equal(seenDrift, true, 'touchDrift passes drift flag to rover');
  c.evaThrust = 0.85;
  c.jetting = true;
  c.resetInput();
  assert.equal(c.touchDrift, false, 'resetInput clears touchDrift');
  assert.equal(c.evaThrust, 0, 'resetInput clears evaThrust');
  assert.equal(c.jetting, false, 'resetInput clears jetting');

  const press = (code) => handlers.keydown({ code, preventDefault() {} });
  const release = (code) => handlers.keyup({ code });

  // Keyboard and gamepad both send Space. Touch holds climb and calls jump().
  for (const touch of [false, true]) {
    const player = controls();
    player.grounded = false;
    player.pos.y = 0.1;
    player.vy = -3;
    if (touch) { player.touchClimb = true; player.jump(); }
    else press('Space');
    for (let i = 0; i < 5; i++) player.update(1 / 60);
    assert.ok(player.vy > 0, 'a press just before landing launches on the next step');
    for (let i = 0; i < 60; i++) {
      if (!touch) handlers.keydown({ code: 'Space', repeat: true, preventDefault() {} });
      player.update(1 / 60);
    }
    assert.ok(player.grounded, 'holding jump does not retrigger the buffer');
    if (touch) player.touchClimb = false;
    else release('Space');
    player.jetAllowed = true;
    if (touch) { player.touchClimb = true; player.jump(); }
    else press('Space');
    for (let i = 0; i < 20; i++) player.update(1 / 60);
    assert.ok(player.jetting && player.jetFuel < 1, 'holding jump still ignites the jet');
  }

  for (const interrupt of ['pause', 'blur', 'teleport', 'mode']) {
    const player = controls();
    player.grounded = false;
    player.pos.y = 0.1;
    player.vy = -3;
    press('Space');
    release('Space');
    player.update(1 / 60);
    assert.ok(player.jumpBuffer > 0);
    if (interrupt === 'pause') {
      player.frozen = true;
      player.update(1 / 60);
      player.frozen = false;
    } else if (interrupt === 'blur') handlers.blur();
    else if (interrupt === 'teleport') player.teleport(new THREE.Vector3(), 0);
    else { player.setMode('eva'); player.setMode('walk'); }
    for (let i = 0; i < 6; i++) player.update(1 / 60);
    assert.ok(player.grounded, `${interrupt} cancels pending jump`);
  }

  const turn = (mode, fps, { dx = 'ArrowRight', dy = 'ArrowUp', sensitivity = 1, invertY = false } = {}) => {
    const player = controls();
    Object.assign(player, { mode, sensitivity, invertY });
    press(dx);
    press(dy);
    for (let step = 0; step < fps / 2; step++) player.update(1 / fps);
    assert.deepEqual(player.pos.toArray(), [0, 0, 0], mode + ': arrow keys leave the player in place');
    return [player.yaw, player.pitch];
  };
  for (const mode of ['walk', 'eva']) {
    const [yaw, pitch] = turn(mode, 30);
    assert.ok(yaw < 0 && pitch > 0, mode + ': right and up turn the view right and up');
    const [left, down] = turn(mode, 30, { dx: 'ArrowLeft', dy: 'ArrowDown' });
    assert.ok(left > 0 && down < 0, mode + ': left and down turn the view left and down');
    const [fastYaw, fastPitch] = turn(mode, 120);
    assert.ok(Math.abs(yaw - fastYaw) < 1e-9 && Math.abs(pitch - fastPitch) < 1e-9, mode + ': turn rate is frame independent');
    const [adjustedYaw, adjustedPitch] = turn(mode, 30, { sensitivity: 0.5, invertY: true });
    assert.ok(Math.abs(adjustedYaw - yaw / 2) < 1e-9 && Math.abs(adjustedPitch + pitch / 2) < 1e-9, mode + ': sensitivity and invert apply');
  }

  const seated = controls();
  seated.sitAt(new THREE.Vector3(0, 1.7, 0), 0, new THREE.Vector3(0, 0, 1));
  press('ArrowUp');
  seated.update(1 / 30);
  assert.equal(seated.mode, 'sit', 'looking up keeps an unlocked seat occupied');
  assert.ok(seated.sitState.lookPitch > 0, 'arrows turn the seated view');
  seated.frozen = true;
  const seatedPitch = seated.sitState.lookPitch;
  seated.update(1 / 30);
  assert.equal(seated.sitState.lookPitch, seatedPitch, 'frozen controls ignore held arrows');

  const keyboard = controls();
  press('Digit4');
  keyboard.update(1 / 60);
  assert.equal(keyboard.camera.fov, keyboard.view, '4 leaves the field of view unchanged indoors');
  keyboard.canDrop = true;
  assert.ok(keyboard.aiming, 'outdoor keyboard aim does not require pointer lock');
  for (let i = 0; i < 60; i++) keyboard.update(1 / 60);
  assert.ok(keyboard.adsZoom > 0.99, '4 drives the same precision zoom as the right mouse button');
  keyboard.mode = 'fly';
  assert.equal(keyboard.aiming, false, '4 is only a precision aim key on foot');
  keyboard.mode = 'walk';
  release('Digit4');
  assert.equal(keyboard.aiming, false, 'releasing 4 ends keyboard aim');
}

// A weapon swap has no altitude cost. Replay a one-second stick turn across
// different device frame rates and compare headings after inertia settles.
{
  const { Shuttle } = await import('../src/vehicles.js');
  const turn = (fps) => {
    const cam = new THREE.PerspectiveCamera();
    const ship = new Shuttle(new THREE.Group(), { floorAt: () => 0 }, {});
    ship.group.position.set(0, 800, 0);
    ship.landed = false;
    for (let i = 0; i < 2 * fps; i++) {
      ship.update(1 / fps, { keys: new Set(['KeyC']), lookDX: i < fps ? 450 / fps : 0, lookDY: 0 }, cam);
    }
    assert.equal(ship.group.position.y, 800, 'KeyC does not double as descend');
    return ship.yaw;
  };
  assert.ok(Math.abs(turn(30) - turn(120)) < 0.01, 'right-stick turn rate does not depend on refresh');
}

// The survey canvas offers the same destinations to keyboard and pointer.
{
  const { WorldMap } = await import('../src/worldMap.js');
  const { placeLabels } = await import('../src/labelSolver.js');
  const listeners = {}, pins = [];
  const canvas = {
    addEventListener(type, fn) { listeners[type] = fn; },
    getContext() {}, setAttribute() {}, dataset: { navigation: '←/→ select · Enter to pin' },
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 360, height: 360 }),
  };
  const readout = { id: 'mapReadout' };
  const map = new WorldMap({ canvas, readout, songsEl: { addEventListener() {} }, onPin: (id) => pins.push(id) });
  map.spots = [
    { id: 'outpost', name: 'Home', x: 20, y: 40, distance: 10 },
    { id: 'gear:blaster', name: 'Blaster locker', x: 160, y: 180, distance: 60 },
  ];
  listeners.focus();
  assert.ok(readout.textContent.includes('Home · 10 m'));
  const key = (code, repeat = false) => listeners.keydown({ code, repeat, preventDefault() {} });
  key('ArrowLeft');
  assert.ok(readout.textContent.includes('Blaster locker · 60 m'), 'wrap back to the last signal');
  key('Enter'); key('Enter', true);
  key('ArrowRight'); key('Space');
  listeners.click({ clientX: 80, clientY: 90 });
  assert.deepEqual(pins, ['gear:blaster', 'outpost', 'gear:blaster'], 'pin once per press on a scaled canvas');

  // A small canvas widens the tap radius to 22 CSS px; the nearer spot wins.
  canvas.clientWidth = 180; // 4 canvas units per CSS px
  canvas.getBoundingClientRect = () => ({ top: 0, left: 0, width: 180, height: 180 });
  map.spots = [{ id: 'a', x: 200, y: 200 }, { id: 'b', x: 260, y: 200 }];
  pins.length = 0;
  listeners.click({ clientX: 50, clientY: 29 }); // 21 CSS px above a
  listeners.click({ clientX: 59, clientY: 50 }); // between them, nearer b
  listeners.click({ clientX: 50, clientY: 27 }); // 23 CSS px: a miss
  assert.deepEqual(pins, ['a', 'b'], 'tap radius is measured on screen');

  // Collision-aware label placement separates the Kestrel Outpost cluster and
  // keeps every label clear of marker icons, the player arrow, and the 16px selection ring.
  const intersects = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  const cluster = [
    { id: 'outpost', text: 'Kestrel Outpost', x: 351, y: 482, width: 96, priority: 1, radius: 6 },
    { id: 'shuttle', text: 'Ibis-7', x: 340, y: 480, width: 38, priority: 2, radius: 6 },
    { id: 'gear:multitool', text: 'Mining Beam', x: 338, y: 501, width: 80, priority: 3, radius: 6 },
    { id: 'rover', text: 'Rover', x: 369, y: 498, width: 38, priority: 0, radius: 16 },
  ];
  const obstacles = [
    { x0: 344, y0: 475, x1: 358, y1: 489 }, // Kestrel Outpost dot
    { x0: 333, y0: 473, x1: 347, y1: 487 }, // Ibis-7 dot
    { x0: 331, y0: 494, x1: 345, y1: 508 }, // Mining Beam locker
    { x0: 352, y0: 481, x1: 386, y1: 515 }, // Rover 16px selection ring (+1px pad)
    { x0: 347, y0: 518, x1: 367, y1: 543 }, // Player arrow
  ];
  const placed = placeLabels(cluster, obstacles);
  assert.equal(placed[0].id, 'rover', 'selected/pinned spot places first');
  assert.equal(placed[0].leader, true, 'selected spot shifted clear of 16px ring gets a leader line');
  for (let i = 0; i < placed.length; i++) {
    const a = placed[i].box;
    assert.ok(a.x0 >= 4 && a.x1 <= 716 && a.y0 >= 4 && a.y1 <= 716, `${placed[i].text} stays inside 720px canvas`);
    for (let j = i + 1; j < placed.length; j++) {
      assert.equal(intersects(a, placed[j].box), false, `${placed[i].text} must not overlap ${placed[j].text}`);
    }
    for (const o of obstacles) {
      assert.equal(intersects(a, o), false, `${placed[i].text} must not overlap marker/ring obstacle`);
    }
  }

  // Edge clamping keeps labels near all four canvas borders inside [4, 716].
  const edged = placeLabels([
    { id: 'nw', text: 'Corner NW', x: 4, y: 4, width: 70, priority: 1 },
    { id: 'se', text: 'Corner SE', x: 716, y: 716, width: 70, priority: 1 },
  ]);
  for (const item of edged) {
    assert.ok(item.box.x0 >= 4 && item.box.x1 <= 716 && item.box.y0 >= 4 && item.box.y1 <= 716, `${item.text} clamped inside canvas`);
  }

  // When every candidate has some overlap, pick minimum overlap area rather than defaulting to [px + 10, py].
  const wall = [
    { x0: 300, y0: 250, x1: 440, y1: 350 }, // completely covers [px + 10, py]
    { x0: 220, y0: 250, x1: 295, y1: 350 }, // leaves a narrow gap around x=295..300
  ];
  const crowded = placeLabels([{ id: 'c', text: 'Crowded', x: 300, y: 300, width: 50, priority: 1 }], wall);
  const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const chosenOverlap = wall.reduce((s, o) => s + overlap(crowded[0].box, o), 0);
  const defaultBox = { x0: 310, y0: 292.5, x1: 360, y1: 307.5 };
  const defaultOverlap = wall.reduce((s, o) => s + overlap(defaultBox, o), 0);
  assert.ok(chosenOverlap < defaultOverlap, 'dense fallback chooses lower overlap than [px + 10, py]');
}
console.log('controls: ok');
