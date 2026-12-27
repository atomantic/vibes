// Node test for src/controls.js: saved positions inside on-foot obstacles must
// be rejected (vehicle-only ones do not count), the lift, the pod's seat, and
// turning to a tapped marker, keyboard look, and precision aim.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    const root = ${JSON.stringify(new URL('../vendor/three/', import.meta.url).href)};
    if (spec === 'three') return { url: root + 'three.module.min.js', shortCircuit: true };
    if (spec.startsWith('three/addons/')) return { url: root + 'addons/' + spec.slice(13), shortCircuit: true };
    return next(spec, ctx);
  }
`));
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

  // Mode change and resetInput clear held touch and keyboard aim states.
  c.adsKey = true;
  c.touchDrift = true;
  c.touchMissile = true;
  c.triggerTouch = true;
  c.setMode('drive', { group: { position: new THREE.Vector3() }, update() {} });
  assert.equal(c.adsKey || c.touchDrift || c.touchMissile || c.triggerTouch, false, 'setMode resets held touch and keyboard aim');

  let seenDrift = false;
  c.vehicle = { group: { position: new THREE.Vector3() }, update(_dt, input) { seenDrift = Boolean(input.drift); } };
  c.touchDrift = true;
  c.update(1 / 60);
  assert.equal(seenDrift, true, 'touchDrift passes drift flag to rover');
  c.resetInput();
  assert.equal(c.touchDrift, false, 'resetInput clears touchDrift');

  const press = (code) => handlers.keydown({ code, preventDefault() {} });
  const release = (code) => handlers.keyup({ code });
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
}
console.log('controls: ok');
