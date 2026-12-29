// The opening. The surveyor wakes in the cryo vault, wipes the ice off the
// glass, puts the power back on and rides the lift up into the bay. It runs on
// the game clock from stepSimulation(), so pausing holds it.
import * as THREE from 'three';
import { VAULT, LIFT } from './worldData.js';
import { TERMINAL, WAKING } from './story.js';
import { clamp, damp, lerp } from './util.js';

const spot = (x, y, z) => new THREE.Vector3(VAULT.x + x, VAULT.y + y, VAULT.z + z);
const FEET = spot(0, 0, 3.6); // where the pod lets the player out
const IN_POD = spot(0, 1.78, 5.03);
const OUT_OF_POD = spot(0, 1.65, 3.6);
const BY_BREAKER = spot(-1.05, 1.75, -1.9); // where PIP-1 waits for a pair of hands
const UP_AHEAD = spot(0, 9.8, -9); // what it looks at on the way up

// How far shut the eyelids are, by seconds.
const LIDS = [[0, 1], [0.45, 0.7], [0.95, 1], [1.6, 0.5], [2.1, 0.93], [3.1, 0.14], [3.45, 0.55], [4.3, 0]];
const TYPED = 44; // letters of the terminal per second
const SETTLE = 0.7; // let the last wipe retract before the lid rises
const CLEAR = 0.36; // how much of the glass has to be wiped before the pod opens

const COACH = {
  wipe: { touch: 'Swipe across the center', mouse: 'Move the mouse across the center', drag: 'Drag across the center', pad: 'Right stick · Wipe across the center' },
  walk: { touch: 'Left thumb walks, right thumb looks', mouse: 'W A S D to walk, arrows or mouse to look', drag: 'W A S D to walk, arrows or drag to look', pad: 'Left stick walks, right stick looks' },
  lift: { touch: 'Step onto the lift' },
};

const ease = (u) => u * u * (3 - 2 * u);
const between = (keys, t) => {
  for (let i = 1; i < keys.length; i++) {
    const [t0, a] = keys[i - 1], [t1, b] = keys[i];
    if (t <= t1) return lerp(a, b, ease(clamp((t - t0) / (t1 - t0), 0, 1)));
  }
  return keys[keys.length - 1][1];
};

export class Intro {
  // `wake` is the shader's eyelids, blur and chill (see post.js). `on` has
  // cue(name, opts), input() -> touch | mouse | drag | pad, fade(fn) and done(skipped).
  constructor({ controls, camera, vault, life, comms, pip, wake, on }) {
    Object.assign(this, { controls, camera, vault, life, comms, pip, wake, on });
    this.running = false;
    this.stage = '';
    this.t = 0; // seconds into the stage
    this.flash = 0; // stops of extra exposure while the eyes adjust to daylight
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.ray = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    const $ = (id) => document.getElementById(id);
    this.screen = $('wake');
    this.text = $('wakeText');
    this.coach = $('coach');
    this.skipBtn = $('skipIntro');
    this.skipBtn.addEventListener('click', () => { this.skipBtn.blur(); this.skip(); });
  }

  start() {
    const { controls, vault } = this;
    this.running = true;
    document.body.classList.add('cinema');
    this.comms.reset();
    vault.seal();
    controls.setMode('walk');
    controls.teleport(FEET, 0, 0);
    controls.sitAt(IN_POD, 0, FEET, { locked: true, reach: 0.8, tilt: 0.5 });
    this.camera.position.copy(IN_POD);
    this.wake.set(1, this.reduced ? 0 : 1, 1);
    this.flash = 0;
    this.life.sendPip(spot(0.45, 1.72, 2.8), IN_POD, { now: true });
    this.typed = this.line = this.beat = this.steps = 0;
    this.text.textContent = '';
    this.screen.classList.remove('gone', 'selected');
    this.screen.hidden = this.skipBtn.hidden = false;
    this._go('dark');
  }

  _go(stage) {
    this.stage = stage;
    this.t = 0;
    this.steps = 0;
    this.coach.hidden = true;
    this.coach.classList.toggle('deicing', stage === 'wipe' || stage === 'ready');
  }

  // Runs `fn` once, when the stage is `t` seconds old. Steps come in order.
  _once(step, t, fn) {
    if (this.steps !== step || this.t < t) return;
    this.steps++;
    fn();
  }

  _teach(what) {
    const text = COACH[what][this.on.input()] ?? COACH[what].touch;
    if (this.coach.textContent !== text) this.coach.textContent = text;
    this.coach.hidden = false;
  }

  // Music waits for the lights.
  get hush() { return this.running && !this.vault.power; }

  update(dt, t) {
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 0.42);
    if (!this.running || dt <= 0) return;
    this.t += dt;
    this[`_${this.stage}`](dt, t);
  }

  // A tap or a press of jump finishes the typing.
  hurry() {
    if (this.stage !== 'dark') return;
    this.screen.classList.add('selected');
    this.line = TERMINAL.length;
    this.text.textContent = TERMINAL.join('\n');
    this.restAt = this.t + 0.6;
  }

  _dark(dt) {
    this.beat -= dt;
    if (this.beat <= 0) { this.beat = 1.25; this.on.cue('heartbeat', { gain: 0.75 }); }
    if (this.controls.jumpQueued) this.hurry();
    if (this.line < TERMINAL.length) {
      if (this.t < 0.35) return;
      this.typed += dt * TYPED;
      const text = TERMINAL[this.line];
      this.text.textContent = [...TERMINAL.slice(0, this.line), text.slice(0, Math.max(0, Math.floor(this.typed)))].join('\n');
      if (this.typed < text.length) return;
      this.line++;
      this.typed = -0.19 * TYPED; // a beat between lines
      if (this.line === 3) this.on.cue('cryoWarn', { gain: 0.8 });
      if (this.line === TERMINAL.length - 1) this.screen.classList.add('selected');
      this.restAt = this.t + 1.1;
    } else if (this.t > this.restAt) {
      this.screen.classList.add('gone');
      this._go('lids');
    }
  }

  _lids() {
    const duration = this.reduced ? 1.9 : 3.4;
    const u = clamp(this.t / duration, 0, 1);
    this.wake.x = this.reduced ? clamp(1 - this.t / 1.4, 0, 1) : between(LIDS, u * 4.3);
    if (!this.reduced) this.wake.y = lerp(1, 0.3, u);
    this.wake.z = lerp(1, 0.4, u);
    this._once(0, 0.9, () => { this.pip.say(WAKING.meet); this.on.cue('heartbeat', { gain: 0.4 }); });
    if (u < 1) return;
    this.screen.hidden = true;
    this.pip.say(WAKING.wipe);
    this.wiped = 0;
    this.waved = false;
    this.look = null;
    this.controls.takeTouches((x, y) => this._wipeAt(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2));
    this._go('wipe');
  }

  _wipeAt(x, y) {
    this.camera.updateMatrixWorld();
    this.ray.setFromCamera(this.ndc.set(x, y), this.camera);
    const run = this.vault.frost.wipe(this.ray.ray);
    if (run === null) return;
    this.wake.y = 0;
    this.life.watchPip(this.vault.frost.contact);
    // The first wave through the ice gets a little salute in return.
    const drone = this.life.drones[0];
    if (!this.waved && this.ray.ray.distanceSqToPoint(drone.worldPos) < 0.19 ** 2) {
      this.waved = true;
      this.life.greetDrone('pip', this.camera.position);
      this.life.chirp('pip');
      this.on.cue('drone', { at: drone.worldPos, gain: 0.38 });
    }
    if (!run) return;
    this.wiped += run;
    if (this.wiped < 0.16) return;
    this.wiped = 0;
    this.on.cue('wipe', { gain: 0.5, pitch: 0.85 + Math.random() * 0.4 });
  }

  _wipe(dt) {
    const { frost } = this.vault, { yaw, pitch } = this.controls;
    this.wake.y = Math.max(0, this.wake.y - dt * 0.17);
    this.wake.z = Math.max(0.25, this.wake.z - dt * 0.05);
    this._teach('wipe');
    // with a captured mouse or a stick the hand goes wherever the eyes do
    const moved = this.look ? Math.abs(yaw - this.look[0]) + Math.abs(pitch - this.look[1]) : 0;
    this.look = [yaw, pitch];
    if (moved > 0.0015 && this.on.input() !== 'touch') this._wipeAt(0, 0);
    // and if nobody wipes it, it melts
    frost.rate = this.t < 7 ? 0.4 : this.t < 13 ? 5 : 16;
    const progress = Math.min(1, frost.cleared / CLEAR);
    this.coach.style.setProperty('--clear', progress.toFixed(3));
    if (progress < 1 && this.t < 24) return;
    this.controls.takeTouches(null);
    this.pip.say(WAKING.open, { now: true });
    this.life.sendPip(spot(0.85, 1.8, 2.2), IN_POD);
    this._go('ready');
    this.coach.textContent = 'Glass clear';
    this.coach.style.setProperty('--clear', '1');
    this.coach.hidden = false;
  }

  _ready(dt) {
    if (this.t > SETTLE) this.coach.hidden = true;
    this.wake.y = Math.max(0, this.wake.y - dt * 0.25);
    this.vault.frost.rate = 3;
    this._faceFront(dt);
    // pushing forward is as good as pressing the button
    const { keys, joy, jumpQueued } = this.controls;
    if (this.t > 1.2 && (jumpQueued || joy || keys.has('KeyW'))) this._open();
  }

  // Wiping with a mouse or a stick swings the head round: bring it back.
  _faceFront(dt) {
    const seat = this.controls.sitState;
    seat.lookYaw = damp(seat.lookYaw, 0, 1.4, dt);
    seat.lookPitch = damp(seat.lookPitch, 0, 1.4, dt);
  }

  _open() {
    const { vault } = this;
    this.on.cue('podOpen', { gain: 0.9 });
    vault.pods[0].open = true;
    vault.frost.rate = 40;
    vault.vent(spot(0, 0.5, 4.2), 7, new THREE.Vector3(0, 0.2, -1.2), 1.1);
    vault.vent(spot(0, 2.3, 4.2), 6, new THREE.Vector3(0, -0.5, -0.8), 1.2);
    for (const s of [-1, 1]) vault.vent(spot(s * 0.75, 1.3, 4.4), 4, new THREE.Vector3(s * 1.1, 0, -0.5), 0.5);
    this.pip.say(WAKING.chose, { wait: 0.5, now: true });
    this._go('opening');
  }

  _opening(dt) {
    const seat = this.controls.sitState, u = clamp((this.t - 1.35) / 2, 0, 1);
    this.wake.y = this.reduced ? 0 : 0.35 * Math.sin(Math.PI * clamp((this.t - 0.2) / 1.6, 0, 1)); // steam in the eyes
    this.wake.z = lerp(0.25, 0, clamp(this.t / 2.5, 0, 1));
    this._once(0, 1, () => this.life.sendPip(BY_BREAKER, OUT_OF_POD));
    seat.eyePos.lerpVectors(IN_POD, OUT_OF_POD, ease(u));
    seat.eyePos.y -= Math.sin(Math.PI * u) * 0.09; // stiff knees
    this._faceFront(dt);
    if (u < 1) return;
    this.vault.frost.gone();
    seat.locked = false;
    this.controls.standUp();
    this.wake.set(0, 0, 0);
    this.pip.say(WAKING.breaker);
    this._go('breaker');
  }

  _breaker() {
    const { pos } = this.controls;
    this.life.sendPip(BY_BREAKER, pos);
    if (Math.hypot(pos.x - FEET.x, pos.z - FEET.z) < 1.3) this._teach('walk');
    else this.coach.hidden = true;
    if (this.t > 26) { this.pip.say(WAKING.breaker); this.t = 0; }
  }

  // The player has pulled the breaker.
  power() {
    this.on.cue('breaker');
    this.vault.setPower(true);
    this.life.greetDrone('pip', this.controls.pos);
    if (!this.running) return;
    this.comms.clear(); // not a word until the lights are on
    this._go('lights');
  }

  _lights() {
    for (let n = 0; n < 3; n++) this._once(n, 0.55 + n * 0.42, () => this.on.cue('lampOn', { gain: 0.6, pitch: 0.9 + n * 0.12 }));
    this._once(3, 1.9, () => {
      this.pip.say(WAKING.lights, { now: true });
      this.pip.say(WAKING.others);
      this.pip.say(WAKING.lift, { topic: 'ride' });
    });
    if (!this.lit || !this.comms.done('ride')) return;
    if (this.vault.onLift(this.controls.pos)) this.rideUp();
    else this._teach('lift');
  }

  // Up to the bay, slowly enough for a story. Nobody has to hear PIP-1 out first.
  rideUp() {
    if (!this.lit || !this.vault.ride(1, 10.5)) return;
    this.on.cue('liftStart', { gain: 0.9 });
    this.pip.say(WAKING.why, { now: true });
    this.looked = this.controls.yaw;
    this.still = 0;
    this._go('ride');
  }

  _ride(dt) {
    const { controls, vault } = this;
    this.life.sendPip(spot(-0.86, vault.y - VAULT.y + 2.3, -0.8), UP_AHEAD, { now: this.t > 1.2 });
    if (vault.hatch > 0) this._once(0, 0, () => this.on.cue('hatchOpen', { gain: 0.8 }));
    if (vault.y > -3.4) this._once(1, 0, () => this.pip.say(WAKING.bright));
    if (vault.y > -1.3 && vault.riding) this.flash = Math.min(1.15, this.flash + dt * 1.5);
    // Turn them gently towards the window, unless they are looking at something.
    this.still = Math.abs(controls.yaw - this.looked) > 0.002 ? 0 : this.still + dt;
    if (vault.y > -4.5 && this.still > 0.7) {
      const off = Math.atan2(Math.sin(controls.yaw), Math.cos(controls.yaw));
      controls.yaw += damp(off, 0, 1.6, dt) - off;
      controls.pitch = damp(controls.pitch, 0.02, 1.6, dt);
    }
    this.looked = controls.yaw;
    if (!vault.riding) this.finish();
  }

  // The interact key, or its button.
  use() {
    if (!this.running || this.stage === 'breaker' || this.stage === 'lights') return false;
    if (this.stage === 'ready' && this.t > SETTLE) this._open();
    return true;
  }

  // Whether the lamps are up, and the lift with them.
  get lit() { return this.stage === 'lights' && this.steps > 3; }

  // What the prompt offers. Undefined leaves that to the game.
  prompt() {
    if (!this.running || this.stage === 'breaker' || this.lit) return undefined;
    return this.stage === 'ready' && this.t > SETTLE ? { key: 'E', label: 'OPEN THE POD', action: 'OPEN' } : null;
  }

  // Where the marker points while the player finds their feet.
  guide() {
    if (this.stage === 'breaker') return { id: 'vaultBreaker', name: 'MAIN BREAKER', pos: this.vault.breaker };
    if (this.lit) return { id: 'lift', name: 'LIFT', pos: this.onLift ??= new THREE.Vector3(LIFT.x, VAULT.y + 0.08, LIFT.z) };
    return null;
  }

  skip() { if (this.running) this.on.fade(() => this.finish(true)); }

  // Leaves the world as the ride up would have. Skipping and transits end it early.
  finish(skipped = false) {
    if (!this.running) return;
    this.stop(skipped);
    this.on.done(skipped);
  }

  stop(skipped = true) {
    if (!this.running) return;
    this.running = false;
    this.stage = '';
    document.body.classList.remove('cinema');
    this.screen.hidden = this.coach.hidden = this.skipBtn.hidden = true;
    this.wake.set(0, 0, 0);
    this.controls.takeTouches(null);
    this.vault.settle();
    if (skipped) {
      this.flash = 0;
      this.comms.clear();
      if (this.controls.sitState) this.controls.sitState.locked = false;
      this.controls.standUp();
    }
  }
}
