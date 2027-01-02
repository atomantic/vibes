import * as THREE from 'three';
import { clamp, damp, keyBlockedByTarget } from './util.js';
import { ObstacleIndex } from './obstacleIndex.js';

const BODY_HEIGHT = 1.8, BODY_RADIUS = 0.35;
const STEP = 0.7;
const OUTSIDE_MAX_PITCH = (80 * Math.PI) / 180;
const OUTSIDE_MIN_DIST = 40;
const OUTSIDE_MAX_DIST = 180;
const OUTSIDE_IDLE_DELAY = 3;
const STICK = 48; // px from the touch stick's centre to its ring
const RUN = 1.55; // drag this many rings out to run
const TAP_MS = 280, TAP_PX = 12;
const WIDE = 57; // degrees a tall screen shows across at the default field of view
const KEY_LOOK_RATE = 1.8; // radians per second at default sensitivity
const ADS_FOV = 14; // degrees removed at full zoom; adsZoom also drives the visor shader
const JUMP_BUFFER = 0.11, LEDGE_GRACE = 0.09; // seconds before landing and after walking off an edge
const DASH_SECONDS = 0.22, COUNTER_WINDOW = 0.12;
const ECHO_SECONDS = 12;
export const FLOW_SECONDS = 4.5;

// Metres between successive heel strikes. Keep the sound and suit in step
// even when camera bob is disabled or the surveyor changes speed.
export function stepLength(speed) {
  return (Math.PI / 2.1) * clamp(speed / 5.5, 0.5, 1);
}

export class Controls {
  static _tmp = new THREE.Vector3();
  static _shoveSlots = [];

  constructor(camera, canvas, { allowed, obstacles, start, gaze, cinematic, spaceAt = 300, outsideCenter = null }) {
    this.camera = camera;
    this.canvas = canvas;
    this.allowed = allowed;
    this.obstacles = obstacles;
    this.start = start;
    this.gazeSpot = gaze;
    this.spaceAt = spaceAt;
    this.outsideCenter = outsideCenter ? outsideCenter.clone() : new THREE.Vector3(0, 3000, 0);

    this.pos = start.pos.clone();
    this.yaw = start.yaw;
    this.pitch = start.pitch;
    this.vel = new THREE.Vector3();
    this.eye = 1.65;
    this.pace = 3.4;
    this.paceMul = 1;
    this.chronoSpeedMul = 1;
    this.phaseLiftMul = 1;
    this.fov = 70;
    this.mode = 'walk';

    this.keys = new Set();
    this.locked = false;
    this.lockUnavailable = false;
    this.drag = null;
    this.touchLook = null;
    this.joy = null;
    this.bobPhase = 0;
    this.stepPhase = 0;
    this.bobAmp = 0;
    this.gazeZoom = 1;
    this.gazeYaw = 0;
    this.gazePitch = 0;
    this.outsideYaw = 0.72;
    this.outsidePitch = 0.28;
    this.outsideDist = 88;
    this.outsideIdle = 0;
    this.outsideSaved = null;
    this.sitState = null;
    this.pinchPointers = new Map();
    this.pinchDist = null;
    this.cinT = 0;
    this.moving = false;
    this.vy = 0;
    this.grounded = true;
    this._clearJump();
    this.dashQueued = false;
    this.slamQueued = false;
    this._prevDashKey = false;
    this._prevCrouchKey = false;
    this.touchClimb = false;
    this.touchDescend = false;
    this.touchDrift = false;
    this.touchMissile = false;
    this.hurry = false;
    this.triggerMouse = false; // left button while the mouse is captured
    this.triggerTouch = false;
    this.adsMouse = false; // right mouse button precision zoom
    this.adsKey = false; // keyboard precision aim / Analysis Visor fallback (Alt)
    this.ads = false; // gamepad precision aim (L2)
    this.adsTouch = false; // touch VISOR toggle; its own flag, as the gamepad rewrites ads every frame
    this.adsZoom = 0;
    this.lookDX = 0;
    this.lookDY = 0;
    this.vehicle = null;
    this.frozen = false;
    this.sensitivity = 1;
    this.invertY = false;
    this.headBob = true;
    this.thirdPerson = false;
    this._tpBlend = 0;
    this._tpDist = 3.25;
    this.pad = null; // gamepad left stick, { x, y } in -1..1
    this.padDrive = null; // analog rover triggers and turret
    this.zone = this.regionAt(this.pos.x, this.pos.z, this.pos.y)?.zone || 'outdoors';
    this.evaRoll = 0;
    this.evaThrust = 0;
    this.evaSurgeTimer = 0;
    this.evaSurgeCool = 0;
    this.evaReeling = false;
    // Cyberware mobility modifiers synced from Codex Cyberware Bay
    this.cyberDoubleJump = false;
    this.cyberJumpMul = 1;
    this.cyberSlideMul = 1;
    this.cyberSpeedMul = 1;
    this.gravityMul = 1;
    this._doubleJumpUsed = false;
    this.skyRail = null;
    this.onRailLaunch = null;
    // Jetpack: hold Space (or JUMP) in the air. The owner allows it outdoors,
    // once the pack has been found, and sets what its upgrades are worth.
    this.jetAllowed = false;
    this.canDrop = false; // may step off a rim: true anywhere in the open
    this.jetBurn = 3.6; // seconds of thrust in a full tank
    this.jetPower = 1;
    // Exo-suit tactical mobility outdoors: Exo-Dash (KeyZ), Power Slide &
    // Kinetic Ground Slam (KeyC), plus Slide-Jump momentum carry.
    this.exoAllowed = false;
    this.exoPower = 1;
    this.dashMax = 2;
    this.dashCharges = 2;
    this.dashRecharge = 1.65;
    this.echoTime = 0;
    this.echoDash = false;
    this.echoLift = 0;
    this.dashTimer = 0;
    this.dashGuard = false;
    this.dashDirX = 0;
    this.dashDirZ = 0;
    this.dashQueued = false;
    this._prevDashKey = false;
    this.sliding = false;
    this.touchSlideQueued = false;
    this.touchSlideActive = false;
    this.slideTimer = 0;
    this.slideDirX = 0;
    this.slideDirZ = 0;
    this.slideSpeed = 0;
    this.slamming = false;
    this.slamStartY = 0;
    this.slamQueued = false;
    this._prevCrouchKey = false;
    this.fovKick = 0;
    this.eyeOffset = 0;
    this.landKick = 0;
    this._doubleJumpUsed = false;
    this.evaSurgeTimer = 0;
    this.evaSurgeCool = 0;
    this.evaReeling = false;
    this.exoRoll = 0;
    // Dying Light parkour: ledge mantle, auto-vault, wall-run, wall-kick & Flow chain.
    this.mantling = false;
    this.mantleTimer = 0;
    this.mantleDur = 0.22;
    this.mantleFrom = new THREE.Vector3();
    this.mantleTo = new THREE.Vector3();
    this.mantleBoost = 0;
    this.wallRunSide = 0;
    this.wallRunTimer = 0;
    this.wallRunCool = 0;
    this.wallDirX = 0;
    this.wallDirZ = 0;
    this.wallNormalX = 0;
    this.wallNormalZ = 0;
    this._wallStepAcc = 0;
    this.parkourFlow = 0;
    this.parkourFlowTimer = 0;
    this.parkourMove = '';
    this.onExo = () => {};
    // The grappling hook's anchor while it reels: { x, y, z, climbTo }.
    this.tether = null;
    this.reelSpeed = 24;
    this.jetFuel = 1;
    this.jetting = false;
    this.jetFlight = false; // true from the first burn until the feet touch down
    this.jetArm = 0;
    this.mesaTop = null; // (x, z) => rock height, -Infinity off the rock, undefined off the map
    this.isTouch = matchMedia('(pointer: coarse)').matches;
    this.confined = null; // [region]: the only floor there is, while a lift moves
    this.touchGlass = null; // (x, y) => {}: takes touches instead of the view
    this.facing = null; // { pos }: what the view is turning to
    this.taps = new Map(); // touches that may still turn out to be taps
    this.onTap = () => {}; // (x, y) in client pixels
    this.onStateChange = () => {};
    this.onJoystick = () => {};
    this.onStep = () => {};
    this.onWheel = () => {}; // (+1 | -1) while walking with the mouse captured

    this._buildCinematic(cinematic);
    this._bind();
  }

  _buildCinematic(keys) {
    const pts = keys.map((k) => new THREE.Vector3(k[0], 0, k[2]));
    const ang = keys.map((k) => new THREE.Vector3(k[3], k[4], 0));
    this.cinPos = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    this.cinAng = new THREE.CatmullRomCurve3(ang, false, 'centripetal');
    this.cinLength = this.cinPos.getLength();
  }

  _bind() {
    const canvas = this.canvas;
    window.addEventListener('keydown', (e) => {
      if (keyBlockedByTarget(e.target, e.code) || this.frozen) return;
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.code === 'AltLeft' || e.code === 'AltRight') {
        if (this.mode === 'walk' || this.mode === 'fly') e.preventDefault();
        this.adsKey = true;
      }
      if (e.code === 'Space' && !e.repeat) this.jumpQueued = true;
      if (e.code === 'KeyZ' && !e.repeat) this.dashQueued = true;
      if (e.code === 'KeyC' && !e.repeat) this.slamQueued = true;
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'KeyZ') this._prevDashKey = false;
      if (e.code === 'KeyC') this._prevCrouchKey = false;
      if (e.code === 'AltLeft' || e.code === 'AltRight') this.adsKey = false;
    });
    window.addEventListener('blur', () => this.resetInput());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.resetInput(); });

    canvas.addEventListener('click', () => {
      if ((this.mode !== 'walk' && this.mode !== 'sit' && this.mode !== 'eva' && this.mode !== 'fly' && this.mode !== 'ride') || this.frozen || this.isTouch || this.locked) return;
      try {
        const p = canvas.requestPointerLock();
        if (p && typeof p.catch === 'function') p.catch(() => this._lockFailed());
      } catch { this._lockFailed(); }
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) this.lockUnavailable = false;
      else this.triggerMouse = this.adsMouse = false;
      this.onStateChange();
    });
    document.addEventListener('pointerlockerror', () => this._lockFailed());

    canvas.addEventListener('mousedown', (e) => {
      if ((this.locked || this.mode === 'drive') && e.button === 0 && !this.frozen) this.triggerMouse = true;
      if (e.button === 2 && !this.frozen && (this.locked || this.mode === 'walk' || this.mode === 'drive' || this.mode === 'fly')) this.adsMouse = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.triggerMouse = false;
      if (e.button === 2) this.adsMouse = false;
    });
    canvas.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // Keep a given mouse movement close to the same distance on screen
      // while zooming in. Flight and vehicle input use their own sensitivities.
      const scale = this.mode === 'walk' ? 1 - 0.28 * this.adsZoom : 1;
      this._look(e.movementX, e.movementY, 0.0022 * scale);
    });

    canvas.addEventListener('pointerdown', (e) => {
      canvas.focus();
      if (this.frozen) return;
      if (e.pointerType === 'touch') {
        this.taps.set(e.pointerId, { x: e.clientX, y: e.clientY, at: e.timeStamp });
        if (this.touchGlass) {
          this.touchLook = { id: e.pointerId, lx: e.clientX, ly: e.clientY };
          this.touchGlass(e.clientX, e.clientY);
        } else if (this.mode === 'outside') {
          this.pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (this.pinchPointers.size === 1) {
            this.touchLook = { id: e.pointerId, lx: e.clientX, ly: e.clientY };
          } else if (this.pinchPointers.size === 2) {
            this.touchLook = null;
            const [a, b] = [...this.pinchPointers.values()];
            this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
          }
        } else {
          const rect = canvas.getBoundingClientRect();
          const controllable = this.mode === 'walk' || this.mode === 'drive' || this.mode === 'fly' || this.mode === 'eva' || this.mode === 'ride';
          if (controllable && !this.joy && e.clientX - rect.left < rect.width * 0.45) {
            this.joy = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: 0, y: 0 };
            this.onJoystick('show', e.clientX, e.clientY, 0, 0);
          } else if (!this.touchLook) {
            this.touchLook = { id: e.pointerId, lx: e.clientX, ly: e.clientY };
          }
        }
      } else if (!this.locked) {
        this.drag = { id: e.pointerId, lx: e.clientX, ly: e.clientY };
        this.touchGlass?.(e.clientX, e.clientY);
      }
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (this.mode === 'outside' && this.pinchPointers.has(e.pointerId)) {
        this.pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pinchPointers.size >= 2) {
          const [a, b] = [...this.pinchPointers.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (this.pinchDist && d > 1) {
            this.outsideDist = clamp(this.outsideDist * (this.pinchDist / d), OUTSIDE_MIN_DIST, OUTSIDE_MAX_DIST);
            this.outsideIdle = 0;
          }
          this.pinchDist = d;
          return;
        }
      }
      const tap = this.taps.get(e.pointerId);
      if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TAP_PX) this.taps.delete(e.pointerId);
      if (this.joy && e.pointerId === this.joy.id) {
        let dx = e.clientX - this.joy.ox, dy = e.clientY - this.joy.oy;
        const out = Math.hypot(dx, dy) / STICK;
        // past the ring the walk breaks into a run (or rover/shuttle boosts) until the thumb comes well back
        this.joy.run = (this.mode === 'walk' || this.mode === 'drive' || this.mode === 'fly') && out > (this.joy.run ? RUN * 0.8 : RUN);
        if (out > 1) { dx /= out; dy /= out; }
        this.joy.x = dx / STICK; this.joy.y = -dy / STICK;
        this.onJoystick('move', this.joy.ox, this.joy.oy, dx, dy, this.joy.run);
      } else if (this.touchLook && e.pointerId === this.touchLook.id) {
        if (this.touchGlass) this.touchGlass(e.clientX, e.clientY);
        else this._look(e.clientX - this.touchLook.lx, e.clientY - this.touchLook.ly, 0.005);
        this.touchLook.lx = e.clientX; this.touchLook.ly = e.clientY;
      } else if (this.drag && e.pointerId === this.drag.id) {
        if (this.touchGlass) this.touchGlass(e.clientX, e.clientY);
        else this._look(e.clientX - this.drag.lx, e.clientY - this.drag.ly, 0.0042);
        this.drag.lx = e.clientX; this.drag.ly = e.clientY;
      }
    });
    const end = (e) => {
      if (this.pinchPointers.has(e.pointerId)) {
        this.pinchPointers.delete(e.pointerId);
        this.pinchDist = null;
        if (this.mode === 'outside' && this.pinchPointers.size === 1) {
          const [id, pt] = [...this.pinchPointers.entries()][0];
          this.touchLook = { id, lx: pt.x, ly: pt.y };
        }
      }
      if (this.joy && e.pointerId === this.joy.id) { this.joy = null; this.onJoystick('hide'); }
      if (this.touchLook && e.pointerId === this.touchLook.id) this.touchLook = null;
      if (this.drag && e.pointerId === this.drag.id) this.drag = null;
      const tap = this.taps.get(e.pointerId);
      this.taps.delete(e.pointerId);
      if (tap && e.type === 'pointerup' && !this.frozen && e.timeStamp - tap.at < TAP_MS) this.onTap(e.clientX, e.clientY);
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('wheel', (e) => {
      if (this.mode === 'gaze') {
        e.preventDefault();
        this.gazeZoom = clamp(this.gazeZoom * Math.exp(-e.deltaY * 0.0012), 1, 2.6);
      } else if (this.mode === 'outside') {
        e.preventDefault();
        this.outsideDist = clamp(this.outsideDist * Math.exp(e.deltaY * 0.0012), OUTSIDE_MIN_DIST, OUTSIDE_MAX_DIST);
        this.outsideIdle = 0;
      } else if (this.mode === 'walk' && this.locked && e.deltaY) {
        e.preventDefault();
        this.onWheel(Math.sign(e.deltaY));
      }
    }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // Hands touches and drags to `fn` instead of the view, or back again with null.
  // One that is still going on does not end up swinging the view round.
  takeTouches(fn) {
    this.touchGlass = fn;
    if (!fn) this.touchLook = this.drag = null;
  }

  _lockFailed() {
    this.locked = false;
    this.lockUnavailable = true;
    this.onStateChange();
  }

  _look(dx, dy, sens) {
    if (this.frozen || this.mode === 'cinematic') return;
    dx *= this.sensitivity;
    dy *= this.sensitivity * (this.invertY ? -1 : 1);
    if (this.inVehicle) { this.lookDX += dx; this.lookDY += dy; return; }
    if (this.mode === 'outside') {
      this.outsideYaw -= dx * sens;
      this.outsidePitch = clamp(this.outsidePitch + dy * sens, -OUTSIDE_MAX_PITCH, OUTSIDE_MAX_PITCH);
      this.outsideIdle = 0;
      return;
    }
    if (this.mode === 'gaze') {
      this.gazeYaw = clamp(this.gazeYaw - dx * sens, -0.75, 0.75);
      this.gazePitch = clamp(this.gazePitch - dy * sens, -0.45, 0.45);
      return;
    }
    if (this.mode === 'sit' && this.sitState) {
      const { reach, tilt } = this.sitState;
      this.sitState.lookYaw = clamp(this.sitState.lookYaw - dx * sens, -reach, reach);
      this.sitState.lookPitch = clamp(this.sitState.lookPitch - dy * sens, -tilt, tilt);
      return;
    }
    this.yaw -= dx * sens;
    this.pitch = clamp(this.pitch - dy * sens, -1.45, 1.45);
    this.facing = null;
  }

  // Turns the view, or the nose of what is being driven, to a target's `pos`.
  // A vehicle holds that heading until the player steers.
  faceTo(target) { (this.inVehicle ? this.vehicle : this).facing = target; }

  // On foot it is one turn of the head. Floating, it follows the target.
  _turn(dt) {
    const at = this.facing?.pos;
    if (!at) { this.facing = null; return; }
    const walking = this.mode === 'walk', reach = walking ? 0.6 : 1.4;
    const dx = at.x - this.pos.x, dy = at.y - this.pos.y - (walking ? this.eye : 0), dz = at.z - this.pos.z;
    const off = Math.atan2(-dx, -dz) - this.yaw, turn = Math.atan2(Math.sin(off), Math.cos(off));
    const tilt = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -reach, reach) - this.pitch;
    const k = 1 - Math.exp(-(walking ? 7 : 3) * dt);
    this.yaw += turn * k;
    this.pitch += tilt * k;
    if (walking && Math.abs(turn) < 0.02 && Math.abs(tilt) < 0.02) this.facing = null;
  }

  get turretFire() {
    return Boolean(this.triggerMouse || this.triggerTouch || this.keys.has('Digit1') || this.padDrive?.fire);
  }

  // Held tools fire while this is true: mouse, FIRE button, X or a pad trigger.
  get trigger() { return !this.frozen && this.mode === 'walk' && (this.triggerMouse || this.triggerTouch || this.keys.has('KeyX')); }

  // Precision aim / Analysis Visor / starship missiles: gamepad LT, right mouse (locked or unlocked), Alt, or 4 outdoors on foot.
  get adsActive() {
    const keyboardAim = this.mode === 'walk' && this.canDrop && this.keys.has('Digit4');
    return !this.frozen && Boolean(this.ads || this.adsTouch || this.adsMouse || this.adsKey || keyboardAim);
  }

  get aiming() { return this.adsActive; }

  get inVehicle() { return this.mode === 'drive' || this.mode === 'fly' || this.mode === 'ride'; }

  // The field of view setting is a vertical angle, which on a phone held upright
  // is a keyhole. A tall screen looks up and down further so it can look wider.
  get view() {
    const half = Math.tan(WIDE * Math.PI / 360) * Math.tan(this.fov * Math.PI / 360) / Math.tan(70 * Math.PI / 360);
    return clamp(Math.atan(half / this.camera.aspect) * 360 / Math.PI, this.fov, Math.max(this.fov, 100));
  }

  setMode(mode, vehicle = null) {
    if (mode === this.mode && vehicle === this.vehicle) return;
    if (mode !== 'walk') this.skyRail = null;
    const prev = this.mode;
    if (mode === 'outside' && prev !== 'outside') {
      this.outsideSaved = { pos: this.pos.clone(), yaw: this.yaw, pitch: this.pitch };
      this.outsideYaw = 0.72;
      this.outsidePitch = 0.28;
      this.outsideDist = 88;
      this.outsideIdle = 0;
    } else if (prev === 'outside' && mode === 'walk' && this.outsideSaved) {
      this.pos.copy(this.outsideSaved.pos);
      this.yaw = this.outsideSaved.yaw;
      this.pitch = this.outsideSaved.pitch;
      this.outsideSaved = null;
    } else if (prev === 'outside') {
      this.outsideSaved = null;
    }
    if (prev === 'sit' && mode === 'walk' && this.sitState) {
      this.pos.copy(this.sitState.returnPos);
      this.yaw = this.sitState.baseYaw + this.sitState.lookYaw;
      this.pitch = this.sitState.lookPitch;
      this.sitState = null;
    } else if (prev === 'sit') {
      this.sitState = null;
    }
    this.facing = null;
    if (this.vehicle) this.vehicle.facing = null;
    this.mode = mode;
    this.vehicle = vehicle;
    this.triggerMouse = this.triggerTouch = this.adsMouse = this.adsKey = this.ads = this.adsTouch = false;
    this.adsZoom = 0;
    this.padDrive = null;
    this.lookDX = 0; this.lookDY = 0;
    this.touchLook = null;
    this.drag = null;
    this.pinchPointers.clear();
    this.pinchDist = null;
    this.touchClimb = false;
    this.touchDescend = false;
    this.touchDrift = false;
    this.touchMissile = false;
    if (vehicle?.cam) vehicle.cam.reset();
    if (mode !== 'walk' && mode !== 'sit' && mode !== 'eva' && mode !== 'fly' && mode !== 'ride' && this.locked && document.exitPointerLock) document.exitPointerLock();
    if (mode === 'walk' || mode === 'eva') this.vel.set(0, 0, 0);
    this._resetExo();
    this.evaRoll = 0;
    this.evaThrust = 0;
    this.evaSurgeTimer = 0;
    this.evaSurgeCool = 0;
    this.evaReeling = false;
    // Cyberware mobility modifiers synced from Codex Cyberware Bay
    this.cyberDoubleJump = false;
    this.cyberJumpMul = 1;
    this.cyberSlideMul = 1;
    this.cyberSpeedMul = 1;
    this.gravityMul = 1;
    this._doubleJumpUsed = false;
    this.skyRail = null;
    this.onRailLaunch = null;
    if (mode === 'gaze') { this.gazeYaw = 0; this.gazePitch = 0; this.gazeZoom = 1; }
    if (this.joy) { this.joy = null; this.onJoystick('hide'); }
    this.onStateChange();
  }

  resetInput() {
    this.keys.clear();
    this.taps.clear();
    if (this.joy) { this.joy = null; this.onJoystick('hide'); }
    this.touchLook = null;
    this.drag = null;
    this.pinchPointers.clear();
    this.pinchDist = null;
    this.lookDX = 0;
    this.lookDY = 0;
    this._clearJump();
    this.dashQueued = false;
    this.slamQueued = false;
    this.touchSlideQueued = false;
    this.touchSlideActive = false;
    this._prevDashKey = false;
    this._prevCrouchKey = false;
    this.touchClimb = false;
    this.touchDescend = false;
    this.touchDrift = false;
    this.touchMissile = false;
    this.hurry = false;
    this.triggerMouse = false;
    this.triggerTouch = false;
    this.adsMouse = false;
    this.adsKey = false;
    this.ads = false;
    this.adsTouch = false;
    this.adsZoom = 0;
    this.evaThrust = 0;
    this.jetting = false;
    this.pad = null;
    this.padDrive = null;
  }

  // `locked` keeps the player seated until the owner lets them up; `reach` and
  // `tilt` are how far they can turn their head, and lift or drop it.
  sitAt(seatEyePos, baseYaw, returnPos = null, { locked = false, reach = 1.45, tilt = 0.75 } = {}) {
    this.sitState = {
      eyePos: seatEyePos.clone(),
      baseYaw,
      lookYaw: 0,
      lookPitch: 0,
      returnPos: (returnPos || this.pos).clone(),
      locked,
      reach,
      tilt,
    };
    this.setMode('sit');
  }

  standUp() {
    if (this.mode === 'sit' && !this.sitState?.locked) this.setMode('walk');
  }

  _placeSeated(cam, dt) {
    const seat = this.sitState;
    cam.position.lerp(seat.eyePos, 1 - Math.exp(-10 * dt));
    this.yaw = seat.baseYaw + seat.lookYaw;
    this.pitch = seat.lookPitch;
    cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    this.moving = false;
  }

  _resetExo({ full = false } = {}) {
    this._clearJump();
    this.echoTime = 0;
    this.echoDash = false;
    this.echoLift = 0;
    this.dashTimer = 0;
    this.dashGuard = false;
    this.dashQueued = false;
    this._prevDashKey = false;
    this.sliding = false;
    this.touchSlideQueued = false;
    this.touchSlideActive = false;
    this.slideTimer = 0;
    this.slideSpeed = 0;
    this.slamming = false;
    this.slamQueued = false;
    this._prevCrouchKey = false;
    this.fovKick = 0;
    this.eyeOffset = 0;
    this.landKick = 0;
    this._doubleJumpUsed = false;
    this.evaSurgeTimer = 0;
    this.evaSurgeCool = 0;
    this.evaReeling = false;
    this.exoRoll = 0;
    this.mantling = false;
    this.mantleTimer = 0;
    this.wallRunSide = 0;
    this.wallRunTimer = 0;
    this.wallRunCool = 0;
    this._wallStepAcc = 0;
    if (full) {
      this.dashCharges = this.dashMax;
      this.parkourFlow = 0;
      this.parkourFlowTimer = 0;
      this.parkourMove = '';
    }
  }

  // A fresh specimen stores a single impulse. The surveyor chooses when
  // to launch by dashing in the air. A ground dodge leaves it intact.
  chargeEcho() {
    if (this.mode !== 'walk' || !this.exoAllowed) return false;
    this.echoTime = ECHO_SECONDS;
    return true;
  }

  // Shape the takeoff once, using the actual glass in the chosen direction.
  // Reach the lip before accelerating across it. Motion still goes through
  // the normal swept wall, floor and head-clearance checks on every step.
  _echoTakeoff(dx, dz) {
    const { x, y, z } = this.pos;
    let lift = 0, room = Infinity;
    this._getObstacleIndex()?.forEachNear(x, z, 14, y, y + 4.5, o => {
      if (!o.crystal || y >= o.y1) return;
      const rx = o.x - x, rz = o.z - z;
      const along = rx * dx + rz * dz, across = rx * dz - rz * dx;
      const r = o.r + BODY_RADIUS + 0.12;
      if (along <= 0 || along > 13 || Math.abs(across) >= r) return;
      room = Math.min(room, along - Math.sqrt(r * r - across * across));
      lift = Math.max(lift, o.y1 + 0.28 - y);
    }, true);
    if (!lift || lift > 4.5) return 0;
    const duration = Math.max(0.08, lift / 13);
    this.echoApproach = clamp(room * 0.88 / duration, 0, 18);
    return duration;
  }

  addParkourFlow(move, gain = 1) {
    const previous = this.parkourFlow || 0;
    this.parkourFlow = Math.min(5, previous + gain);
    this.parkourFlowTimer = FLOW_SECONDS;
    this.parkourMove = move;
    this.onExo?.('flow', { previous, flow: this.parkourFlow, move });
    if (previous < 5 && this.parkourFlow === 5) {
      this.onExo?.('flowMax', { pos: this.pos?.clone?.() ?? null, flow: 5, move });
    }
  }

  // A deliberately late dash can catch a single raid strike. The rest
  // of the burst is movement only, including a second hit on this tick.
  tryPerfectDash() {
    if (!this.dashGuard || this.dashTimer < DASH_SECONDS + (this.echoLift || 0) - COUNTER_WINDOW
      || this.frozen || this.mode !== 'walk' || !this.exoAllowed) return false;
    this.dashGuard = false;
    this.addParkourFlow('PERFECT DASH');
    return true;
  }

  _hasWallAt(x, y, z) {
    if (!this.canStandAt(x, y, z, true)) return true;
    const fy = this.floorAt(x, z, { near: y + 2.6 });
    if (fy !== null && fy > y + 1.85) return true;
    const mt = this.mesaTop?.(x, z);
    return Number.isFinite(mt) && mt > y + 1.85;
  }

  teleport(pos, yaw, pitch = 0) {
    this._perch = null;
    this.skyRail = null;
    this.pos.copy(pos);
    this.vy = 0;
    this.grounded = true;
    this.yaw = yaw;
    this.pitch = pitch;
    this.vel.set(0, 0, 0);
    this.jetting = this.jetFlight = false;
    this.tether = null;
    this._resetExo();
  }

  // Leaves a perch in mid-air, carrying speed, with the jetpack ready to catch the fall.
  launch(pos, yaw, vx, vy, vz) {
    this.teleport(pos, yaw, -0.25);
    this.vel.set(vx, 0, vz);
    this.vy = vy;
    this.grounded = false;
    this.jetFlight = true;
    this.jetArm = 0.35;
    this.jetFuel = 1;
  }

  reset() {
    this.teleport(this.start.pos, this.start.yaw, this.start.pitch);
    this._resetExo({ full: true });
    this.gazeYaw = 0; this.gazePitch = 0; this.gazeZoom = 1; this.cinT = 0;
  }

  // Regions are rectangles {x0,x1,z0,z1}, circles {x,z,r}, rings {x,z,rIn,rOut}
  // or {all:true}. A region with a `frame` (an Object3D) is defined in that
  // object's local space and moves with it. Walkable regions carry a floor
  // height: a number or a function of (x, z) in the region's own space.
  static toLocal(s, x, z) {
    if (!s.frame) return [x, z];
    const v = Controls._tmp.set(x, 0, z);
    s.frame.worldToLocal(v);
    return [v.x, v.z];
  }

  static inRegion(s, x, z, m = 0) {
    if (s.all) return true;
    if (s.frame) {
      const v = Controls._tmp.set(x, 0, z);
      s.frame.worldToLocal(v);
      x = v.x;
      z = v.z;
    }
    if (s.rIn !== undefined) { const d = Math.hypot(x - s.x, z - s.z); return d >= s.rIn - m && d <= s.rOut + m; }
    if (s.r !== undefined) return s.r + m >= 0 && (x - s.x) ** 2 + (z - s.z) ** 2 <= (s.r + m) ** 2;
    return x >= s.x0 - m && x <= s.x1 + m && z >= s.z0 - m && z <= s.z1 + m;
  }

  // Storey-aware floor query. Without `near`, returns the first matching region's
  // floor (used by vehicle queries and callers without a reference height). When
  // `near` (the walker's feet height) is given, every containing region is tested:
  // if any candidate lies in (near + 0.7, near + 2.0) — too high to step onto and
  // too low to walk under — returns the lowest such blocker so _free rejects the
  // move; otherwise returns the highest floor <= near + 0.7, or null if none.
  floorAt(x, z, { vehicle = false, near } = {}) {
    const checkHeight = near !== undefined && near !== null;
    let best = null;
    let blocker = null;
    for (const s of this.confined ?? this.allowed) {
      if (vehicle && (s.frame || (s.indoor && !s.vehicleFloor))) continue;
      if (!vehicle && s.vehicleOnly) continue;
      if (!Controls.inRegion(s, x, z)) continue;
      let lx = x, lz = z;
      if (s.frame && typeof s.y === 'function') {
        const v = Controls._tmp.set(x, 0, z);
        s.frame.worldToLocal(v);
        lx = v.x;
        lz = v.z;
      }
      const base = s.frame ? s.frame.position.y : 0;
      let h = base + (typeof s.y === 'function' ? s.y(lx, lz) : (s.y || 0));
      if (vehicle) {
        if (s.vehicleFloor && checkHeight && Math.abs(h - near) > 80) continue;
        if (s.vehicleFloor && !checkHeight && h > 100) continue;
        return h;
      }
      if (!checkHeight) return h;
      if (s.all && this.mesaTop) h = Math.max(h, this.mesaTop(x, z) ?? h);
      if (h > near + STEP && h < near + 2.0) {
        if (blocker === null || h < blocker) blocker = h;
      } else if (h <= near + STEP) {
        if (best === null || h > best) best = h;
      }
    }
    if (blocker !== null) return blocker;
    if (!checkHeight || vehicle || this.confined) return best;
    return this._supportAt(x, z, near, best ?? -Infinity)?.top ?? best;
  }

  regionAt(x, z, y, { vehicle = false } = {}) {
    const checkHeight = y !== undefined && y !== null;
    let best = null;
    let bestH = -Infinity;
    for (const s of this.confined ?? this.allowed) {
      if (vehicle && (s.frame || s.indoor)) continue;
      if (!vehicle && s.vehicleOnly) continue;
      if (!Controls.inRegion(s, x, z)) continue;
      if (!checkHeight) return s;
      let lx = x, lz = z;
      if (s.frame && typeof s.y === 'function') {
        const v = Controls._tmp.set(x, 0, z);
        s.frame.worldToLocal(v);
        lx = v.x;
        lz = v.z;
      }
      const base = s.frame ? s.frame.position.y : 0;
      const h = base + (typeof s.y === 'function' ? s.y(lx, lz) : (s.y || 0));
      if (h <= y + STEP && h > bestH) {
        best = s;
        bestH = h;
      }
    }
    if (checkHeight && !vehicle && !this.confined) {
      const roof = this._supportAt(x, z, y, bestH)?.obstacle;
      if (roof?.zone) return roof;
    }
    return best;
  }

  // One footprint for lateral movement, feet, head and camera. A profiled
  // obstacle (e.g. a wing) can vary in both height and thickness across it.
  static _spanAt(o, x, z, margin) {
    if (o.active === false) return null;
    if (o.except && Controls.inRegion(o.except, x, z)) return null;
    if (!Controls.inRegion(o, x, z, margin)) return null;
    let span;
    if (o.span) {
      let lx = x, lz = z;
      if (o.frame) {
        const v = Controls._tmp.set(x, 0, z);
        o.frame.worldToLocal(v);
        lx = v.x;
        lz = v.z;
      }
      span = o.span(lx, lz, margin);
    } else {
      span = o;
    }
    if (!span || !o.frame) return span;
    const base = o.frame.position.y;
    return { y0: base + (span.y0 ?? -Infinity), y1: base + (span.y1 ?? Infinity) };
  }

  static _intersects(o, x, y, z, margin, height) {
    if (o.active === false) return false;
    const base = o.frame?.position.y ?? 0;
    if (y >= base + o.y1 || y + height <= base + o.y0) return false;
    const span = Controls._spanAt(o, x, z, margin);
    return span && y < (span.y1 ?? Infinity) && y + height > (span.y0 ?? -Infinity) + 1e-6;
  }

  _getObstacleIndex() {
    const list = this.obstacles;
    if (!list) return null;
    if (!this._obstacleIndex || this._obstacleIndex.source !== list || this._obstacleIndex.length !== list.length) {
      this._obstacleIndex = new ObstacleIndex(list);
    }
    return this._obstacleIndex;
  }

  // Catch a descent on the highest obstacle under the feet. Only exterior
  // surfaces allow a step up. Mesa and low scenery have their own terrain rules.
  _supportAt(x, z, y, floor) {
    const index = this._getObstacleIndex();
    if (!index) return undefined;
    let obstacle, top = floor, bestSlot = Infinity;
    index.forEachNear(x, z, BODY_RADIUS, floor, y + STEP, (o, slot) => {
      if (o.active === false || o.vehicleOnly || o.low || o.mesa) return;
      const limit = o.zone ? y + STEP : y;
      const base = o.frame?.position.y ?? 0;
      if ((obstacle === undefined ? base + o.y1 <= top : base + o.y1 < top)
        || base + o.y0 > limit || (!o.span && base + o.y1 > limit)) return;
      const span = Controls._spanAt(o, x, z, BODY_RADIUS);
      if (span && span.y1 <= limit && (span.y1 > top || (obstacle !== undefined && span.y1 === top && slot < bestSlot))) {
        obstacle = o;
        top = span.y1;
        bestSlot = slot;
      }
    });
    return obstacle && { top, obstacle };
  }

  // A new hull can surround a stationary walker or an old save. Resolve
  // stacked plates in any draw order. Stop at the first gap with headroom.
  clearanceHeight(x, y, z) {
    const index = this._getObstacleIndex();
    if (!index) return y;
    let top = y, previous;
    do {
      previous = top;
      index.forEachNear(x, z, BODY_RADIUS, top, top + BODY_HEIGHT, (o) => {
        if (o.zone !== 'outdoors' || o.vehicleOnly || o.wildlife) return;
        if (!Controls._intersects(o, x, top, z, BODY_RADIUS, BODY_HEIGHT)) return;
        top = Controls._spanAt(o, x, z, BODY_RADIUS).y1;
      }, true);
    } while (top > previous);
    return top;
  }

  _clearOverlap() {
    const { x, y, z } = this.pos;
    const top = this.clearanceHeight(x, y, z);
    if (top > y && this.canStandAt(x, top, z)) this.pos.y = top;
  }

  // Called once, after the herd/flock animation advances. A planted boot
  // follows its patch of hide. A shoulder brushing past a hovering player
  // should nudge them aside, never teleport them onto the animal's back.
  followWildlife(parts) {
    if (this.mode !== 'walk' || this.confined || this.frozen) return;
    const p = this.pos, { x, y, z } = p, perch = this._perch;
    if (perch?.active && this.grounded) {
      const nx = x + perch.dx, nz = z + perch.dz;
      const h = this.floorAt(nx, nz, { near: y + perch.dy });
      if (h != null && Math.abs(h - y - perch.dy) < STEP && this.canStandAt(nx, h, nz)) p.set(nx, h, nz);
    }
    for (const o of parts) {
      if (!Controls._intersects(o, p.x, p.y, p.z, BODY_RADIUS, BODY_HEIGHT)) continue;
      const span = Controls._spanAt(o, p.x, p.z, BODY_RADIUS);
      const up = span.y1 - p.y, down = p.y + BODY_HEIGHT - span.y0;
      const floor = this.floorAt(p.x, p.z, { near: p.y }) ?? -Infinity;
      // Choose the nearest clear exit, including underneath a descending
      // wing. Test the whole body against the rest of the rig and scenery.
      let best = Infinity, bx = p.x, by = p.y, bz = p.z;
      if (up <= STEP && this.canStandAt(p.x, span.y1, p.z)) {
        by = span.y1;
        best = up;
      }
      if (down < best && p.y - down >= floor && this.canStandAt(p.x, p.y - down, p.z)) {
        by = p.y - down;
        best = down;
      }
      const angle = Math.atan2(p.z - o.z, p.x - o.x);
      for (let d = 0.055; d < best && d <= o.r * 2 + 1; d *= 1.55) {
        for (let i = 0; i < 8; i++) {
          const a = angle + (i % 2 ? i + 1 : -i) * Math.PI / 8;
          const nx = p.x + Math.cos(a) * d, nz = p.z + Math.sin(a) * d;
          if (Controls._intersects(o, nx, p.y, nz, BODY_RADIUS, BODY_HEIGHT)) continue;
          const h = this.floorAt(nx, nz, { near: p.y });
          if (h == null || h > p.y + STEP || !this.canStandAt(nx, Math.max(h, p.y), nz)) continue;
          bx = nx; by = Math.max(p.y, h); bz = nz;
          best = d;
          break;
        }
      }
      if (best < Infinity) {
        if ((by - p.y) * this.vy < 0) this.vy = 0;
        p.set(bx, by, bz);
      }
      break;
    }
    this.camera.position.x += p.x - x;
    this.camera.position.y += p.y - y;
    this.camera.position.z += p.z - z;
  }

  // Sweep the whole ascent, including a fast grapple or jump under a thin wing.
  _ceiling(from, to) {
    const index = this._getObstacleIndex();
    if (!index) return to;
    const { x, z } = this.pos;
    index.forEachNear(x, z, BODY_RADIUS, from - 1e-6, to, (o) => {
      if (o.vehicleOnly || o.low || o.mesa) return;
      const base = o.frame?.position.y ?? 0;
      if (base + o.y0 >= to || base + o.y1 < from) return;
      const span = Controls._spanAt(o, x, z, BODY_RADIUS);
      if (span && span.y0 >= from - 1e-6 && span.y0 < to) to = span.y0;
    });
    return to;
  }

  // Obstacle test for vehicles: bigger margin, skips the vehicle's own frame.
  free(x, z, margin = 1.5, skipFrame = null) {
    const floor = this.floorAt(x, z, { vehicle: true });
    if (floor === null) return false;
    const index = this._getObstacleIndex();
    if (!index) return true;
    return !index.forEachNear(x, z, margin, floor, floor + 3.0, (o) => {
      if (o.frame && o.frame === skipFrame) return false;
      return Boolean(Controls._intersects(o, x, floor, z, margin, 3.0));
    });
  }

  // True when a walker standing on the floor at (x, y, z) clears every on-foot obstacle.
  canStandAt(x, y, z, ignoreLow = false, options = null) {
    const index = this._getObstacleIndex();
    if (!index) return true;
    return !index.forEachNear(x, z, BODY_RADIUS, y, y + BODY_HEIGHT, (o) => {
      if (o.vehicleOnly) return false;
      if (ignoreLow && o.low) return false;
      if (options?.restoring && o.slidingDoor) return false; // opens around the restored pilot
      if (!Controls._intersects(o, x, y, z, BODY_RADIUS, BODY_HEIGHT)) return false;
      // On foot the rock itself is solid (see floorAt), not the circle round it.
      if (o.mesa && this.mesaTop && this.mesaTop(x, z) !== undefined) return false;
      // Crystals, boulders and landmarks can be flown over.
      if (this.jetFlight && o.low && y > (this.floorAt(x, z, { near: y }) ?? y) + 9) return false;
      return true;
    });
  }

  _freeFloor(x, z, hereFloor) {
    const floor = this.floorAt(x, z, { near: this.pos.y });
    if (floor === null) return null;
    if (floor - this.pos.y > STEP) return null; // too tall a step
    if (!this.canDrop) {
      const here = hereFloor !== undefined ? (hereFloor ?? this.pos.y) : (this.floorAt(this.pos.x, this.pos.z, { near: this.pos.y }) ?? this.pos.y);
      if (here - floor > 1.0) return null; // never step onto a floor a storey below (gaps between regions)
    }
    return this.canStandAt(x, Math.max(this.pos.y, floor), z) ? floor : null;
  }

  _free(x, z, hereFloor) {
    return this._freeFloor(x, z, hereFloor) !== null;
  }

  // Coming down beside or on top of something solid slides the walker off it.
  _shove() {
    const index = this._getObstacleIndex();
    if (!index) return;
    const slots = Controls._shoveSlots;
    slots.length = 0;
    const py = this.pos.y;
    index.forEachNear(this.pos.x, this.pos.z, 1.5, py, py + BODY_HEIGHT, (o, slot) => {
      if (!o.low || py >= o.y1 || py + BODY_HEIGHT <= o.y0) return;
      slots.push(slot);
    }, true);
    if (slots.length === 0) return;
    if (slots.length > 1) slots.sort((a, b) => a - b);
    const list = this.obstacles;
    for (let i = 0; i < slots.length; i++) {
      const o = list[slots[i]];
      if (!o.low || this.pos.y >= o.y1 || this.pos.y + BODY_HEIGHT <= o.y0) continue;
      const dx = this.pos.x - o.x, dz = this.pos.z - o.z, d = Math.hypot(dx, dz), room = o.r + 0.4;
      if (d >= room || this.pos.y > (this.floorAt(o.x, o.z, { near: this.pos.y }) ?? this.pos.y) + 9) continue;
      const step = Math.min(0.5, room - d), k = d > 0.01 ? step / d : 0;
      const x = this.pos.x + (k ? dx * k : step), z = this.pos.z + dz * k;
      if (this.canStandAt(x, this.pos.y, z, true)) this.pos.set(x, this.pos.y, z);
    }
    slots.length = 0;
  }

  jump() { if (!this.frozen) this.jumpQueued = true; }

  _clearJump() {
    this.jumpQueued = false;
    this.jumpBuffer = 0;
    this.ledgeGrace = 0;
  }

  // Only a fresh press can start a buffer. Held buttons still drive the jet.
  // Resolve it on the first grounded step so touchdown keeps its own feedback.
  _takeJump(dt) {
    if (this.tether || this.slamming || this.mantling || this.wallRunSide) {
      this._clearJump();
      return false;
    }
    if (this.jetFlight || this.grounded) this.ledgeGrace = 0;
    if ((this.jumpQueued || this.jumpBuffer > 0) && (this.grounded || this.ledgeGrace > 0)) {
      this._clearJump();
      return true;
    }
    if (this.jumpQueued && this.vy <= 0) this.jumpBuffer = JUMP_BUFFER;
    this.jumpQueued = false;
    if (this.jumpBuffer > 0) this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    if (this.ledgeGrace > 0) this.ledgeGrace = Math.max(0, this.ledgeGrace - dt);
    return false;
  }

  update(dt) {
    const cam = this.camera;
    if (this.frozen) {
      this._clearJump();
      if (this.inVehicle && this.vehicle) {
        this.vehicle.update(0, { keys: new Set(), lookDX: 0, lookDY: 0, jump: false }, cam);
        this.pos.copy(this.vehicle.group.position);
      } else if (this.mode === 'sit' && this.sitState) {
        this._placeSeated(cam, dt);
      } else if (this.mode === 'outside') {
        this._placeOutsideCam(cam);
      } else if (this.mode === 'eva') {
        cam.position.copy(this.pos);
        cam.rotation.set(this.pitch, this.yaw, this.evaRoll || 0, 'YXZ');
      } else if (this.mode === 'walk') {
        cam.position.set(this.pos.x, this.pos.y + this.eye, this.pos.z);
        cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
      }
      cam.fov = this.view;
      cam.updateProjectionMatrix();
      return;
    }
    if (this.inVehicle && this.vehicle) {
      const input = {
        keys: this.keys,
        lookDX: this.lookDX,
        lookDY: this.lookDY,
        jump: this.jumpQueued,
        axis: this.joy ? { x: this.joy.x, y: this.joy.y } : this.pad ? { x: this.pad.x, y: this.pad.y } : { x: 0, y: 0 },
        climb: this.touchClimb,
        descend: this.touchDescend,
        drift: this.touchDrift,
        boost: Boolean(this.joy?.run),
        padDrive: this.padDrive || null,
        fire: this.mode === 'drive' && this.turretFire,
        aimOrigin: cam.position,
        aimDir: cam.getWorldDirection(Controls._tmp),
        storm: this.stormIntensity || 0,
      };
      this.lookDX = 0; this.lookDY = 0; this.jumpQueued = false;
      this.vehicle.update(dt, input, cam);
      this.pos.copy(this.vehicle.group.position);
      this.moving = true;
      this.zone = this.mode !== 'fly' ? 'outdoors' : (this.pos.y > this.spaceAt ? 'space' : 'cockpit');
      cam.fov = this.view + (this.vehicle.fovKick || 0);
      cam.updateProjectionMatrix();
      return;
    }
    const k = this.keys;
    if (this.mode === 'walk' || this.mode === 'eva' || this.mode === 'sit' || this.mode === 'outside' || this.mode === 'gaze') {
      const dx = Number(k.has('ArrowRight')) - Number(k.has('ArrowLeft'));
      const dy = Number(k.has('ArrowDown')) - Number(k.has('ArrowUp'));
      if (dx || dy) this._look(dx, dy * 0.8, KEY_LOOK_RATE * dt);
    }
    this._turn(dt);
    if (this.mode === 'eva') {
      // Thruster pack: thrust follows the view, Space and Shift go up and down,
      // and the suit's stabilisers bleed off speed when the sticks are released.
      let f = Number(k.has('KeyW')) - Number(k.has('KeyS'));
      let s = Number(k.has('KeyD')) - Number(k.has('KeyA'));
      if (this.joy) { f += this.joy.y; s += this.joy.x; }
      if (this.pad) { f += this.pad.y; s += this.pad.x; }
      const u = ((k.has('Space') || this.touchClimb) ? 1 : 0) - ((k.has('ShiftLeft') || k.has('ShiftRight') || this.touchDescend) ? 1 : 0);
      this.jumpQueued = false;
      if (this.evaSurgeCool > 0) this.evaSurgeCool = Math.max(0, this.evaSurgeCool - dt);
      if (this.evaSurgeTimer > 0) this.evaSurgeTimer = Math.max(0, this.evaSurgeTimer - dt);
      const evaDashKey = k.has('KeyZ');
      const evaSurgeEdge = this.dashQueued || (evaDashKey && !this._prevDashKey);
      this._prevDashKey = evaDashKey;
      this.dashQueued = false;
      if (evaSurgeEdge && this.evaSurgeCool <= 0 && this.evaSurgeTimer <= 0) {
        this.evaSurgeTimer = 0.6;
        this.evaSurgeCool = 2.4;
        this.onExo?.('evaSurge', { pos: this.pos.clone() });
      }
      const surging = this.evaSurgeTimer > 0;
      const len = Math.hypot(f, s, u);
      if (len > 1) { f /= len; s /= len; }
      const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
      const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
      const thrust = surging ? 11.4 : 6.5;
      this.vel.x += (-sy * cp * f + cy * s) * thrust * dt;
      this.vel.y += (sp * f + u) * thrust * dt;
      this.vel.z += (-cy * cp * f - sy * s) * thrust * dt;
      const reeling = Boolean(this.eva && k.has('KeyR'));
      if (reeling && !this.evaReeling) this.onExo?.('evaReel', { pos: this.pos.clone() });
      this.evaReeling = reeling;
      if (reeling && this.eva?.hatchWorld) {
        const rx = this.eva.hatchWorld.x - this.pos.x;
        const ry = this.eva.hatchWorld.y - this.pos.y;
        const rz = this.eva.hatchWorld.z - this.pos.z;
        const rd = Math.hypot(rx, ry, rz);
        if (rd > 2.2) {
          const pull = Math.min(11.5, rd * 2.4) / rd;
          this.vel.x = damp(this.vel.x, rx * pull, 4.5, dt);
          this.vel.y = damp(this.vel.y, ry * pull, 4.5, dt);
          this.vel.z = damp(this.vel.z, rz * pull, 4.5, dt);
        }
      } else {
        this.vel.multiplyScalar(Math.exp(-(len > 0.05 ? 0.35 : 1.3) * dt));
      }
      const maxSpd = surging ? 15.8 : reeling ? 12.2 : 9;
      const speed = this.vel.length();
      if (speed > maxSpd) this.vel.multiplyScalar(maxSpd / speed);
      if (this.eva) this.eva.resolve(this.pos, this.vel, dt);
      else this.pos.addScaledVector(this.vel, dt);
      this.evaThrust = surging ? 1 : Math.min(1, len);
      this.evaRoll = damp(this.evaRoll || 0, -s * 0.07, 4, dt);
      this.fovKick = damp(this.fovKick || 0, surging ? 5.5 : 0, 8, dt);
      this._tpBlend = damp(this._tpBlend, this.thirdPerson ? 1 : 0, 10, dt);
      if (this._tpBlend > 0.005) {
        const b = this._tpBlend;
        const fx = -sy * cp, fy = sp, fz = -cy * cp;
        const rx = cy, rz = -sy;
        const d = 3.6 * b;
        cam.position.set(
          this.pos.x - fx * d + rx * 0.52 * b,
          this.pos.y - fy * d + 0.32 * b,
          this.pos.z - fz * d + rz * 0.52 * b,
        );
      } else {
        cam.position.copy(this.pos);
      }
      cam.rotation.set(this.pitch, this.yaw, this.evaRoll, 'YXZ');
      cam.fov = this.view + (this.fovKick || 0);
      this.moving = false;
      this.zone = 'eva';
      cam.updateProjectionMatrix();
      return;
    }
    let hasWalkRegion = false;
    let walkRegion = null;
    if (this.mode === 'walk') {
      if (this.skyRail) {
        const dashKey = k.has('KeyZ');
        const dashEdge = this.dashQueued || (dashKey && !this._prevDashKey);
        this._prevDashKey = dashKey;
        this.dashQueued = false;
        if (this.jumpQueued || dashEdge) {
          this._clearJump();
          this.onRailLaunch?.();
        } else {
          const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
          const wantAds = Boolean(this.adsActive);
          this.adsZoom = damp(this.adsZoom || 0, wantAds ? 1 : 0, 14, dt);
          this.eyeOffset = damp(this.eyeOffset, 0, 12, dt);
          this.landKick = damp(this.landKick, 0, 11, dt);
          this.fovKick = damp(this.fovKick, this.skyRail.overdrive ? 9.5 : 4.5, 9, dt);
          this.exoRoll = damp(this.exoRoll, this.skyRail.bank || 0, 10, dt);
          this.moving = false;
          this.zone = 'outdoors';
          const fpX = this.pos.x;
          const fpY = this.pos.y + this.eye + this.eyeOffset + this.landKick;
          const fpZ = this.pos.z;
          this._tpBlend = damp(this._tpBlend, this.thirdPerson ? 1 : 0, 12, dt);
          if (this._tpBlend > 0.005) {
            const b = this._tpBlend;
            const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
            const fx = -sy * cp, fy = sp, fz = -cy * cp;
            const rx = cy, rz = -sy;
            const d = (wantAds ? 2.1 : 3.9) * b;
            cam.position.set(fpX - fx * d + rx * 0.65 * b, fpY - fy * d + 0.32 * b, fpZ - fz * d + rz * 0.65 * b);
          } else {
            cam.position.set(fpX, fpY, fpZ);
          }
          cam.rotation.set(this.pitch, this.yaw, this.exoRoll, 'YXZ');
          cam.fov = Math.max(36, this.view + this.fovKick - this.adsZoom * ADS_FOV);
          cam.updateProjectionMatrix();
          return;
        }
      }
      const walkIndex = this._getObstacleIndex();
      walkIndex?.beginWildlifePass?.();
      try {
        if (!this.confined) this._clearOverlap();
      let f = Number(k.has('KeyW')) - Number(k.has('KeyS'));
      let s = Number(k.has('KeyD')) - Number(k.has('KeyA'));
      if (this.joy) { f += this.joy.y; s += this.joy.x; }
      if (this.pad) { f += this.pad.y; s += this.pad.x; }
      const len = Math.hypot(f, s);
      if (len > 1) { f /= len; s /= len; }
      const hurrying = k.has('ShiftLeft') || k.has('ShiftRight') || this.hurry || Boolean(this.joy?.run);
      const flowMul = (this.parkourFlow || 0) > 0 ? 1 + (this.parkourFlow || 0) * 0.05 : 1;
      const lift = this.jetPower * (this.phaseLiftMul || 1);
      const speed = this.pace * (this.jetFlight ? 2.7 * lift : this.paceMul * (this.cyberSpeedMul || 1) * (this.chronoSpeedMul || 1) * flowMul) * (hurrying ? (this.jetFlight ? 1.45 : 1.8) : 1);
      const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
      const tx = (-sy * f + cy * s) * speed;
      const tz = (-cy * f - sy * s) * speed;
      const line = this.tether;
      const exoPower = this.exoPower || 1;
      const dashKey = k.has('KeyZ');
      const crouchKey = k.has('KeyC');
      const slamQueued = this.slamQueued;
      const touchSlideQueued = this.touchSlideQueued;
      const dashEdge = this.dashQueued || (dashKey && !this._prevDashKey);
      if (this.echoTime > 0) this.echoTime = this.exoAllowed ? Math.max(0, this.echoTime - dt) : 0;
      const crouchEdge = slamQueued || (crouchKey && !this._prevCrouchKey);
      this._prevDashKey = dashKey;
      this._prevCrouchKey = crouchKey;
      this.dashQueued = false;
      this.slamQueued = false;
      this.touchSlideQueued = false;

      if (this.dashTimer <= 0) {
        this.dashCharges = Math.min(this.dashMax, this.dashCharges + dt / (this.dashRecharge || 1.65));
      }
      let cachedFloor;
      const getFloorBefore = () => {
        if (cachedFloor === undefined) {
          cachedFloor = this.floorAt(this.pos.x, this.pos.z, { near: this.pos.y });
        }
        return cachedFloor ?? this.pos.y;
      };
      if ((this.parkourFlowTimer || 0) > 0) {
        this.parkourFlowTimer = Math.max(0, this.parkourFlowTimer - dt);
        if (this.parkourFlowTimer <= 0) {
          this.parkourFlow = 0;
          this.parkourMove = '';
        }
      }
      if ((this.wallRunCool || 0) > 0) {
        this.wallRunCool = Math.max(0, this.wallRunCool - dt);
      }

      if (!this.exoAllowed || line) {
        this.sliding = false;
        this.touchSlideActive = false;
        this.slamming = false;
        this.dashTimer = 0;
        this.mantling = false;
        this.wallRunSide = 0;
      } else {
        // --- Active Ledge Mantle / Auto-Vault progression
        if (this.mantling) {
          this.mantleTimer = (this.mantleTimer || 0) + dt;
          const dur = this.mantleDur || 0.22;
          const u = clamp(this.mantleTimer / dur, 0, 1);
          const ease = u * u * (3 - 2 * u);
          this.pos.lerpVectors(this.mantleFrom, this.mantleTo, ease);
          this.pos.y += Math.sin(u * Math.PI) * 0.28;
          this.vy = 0;
          this.grounded = false;
          this.jetting = false;
          this._clearJump();
          if (u >= 1) {
            this.pos.copy(this.mantleTo);
            this.mantling = false;
            this.grounded = true;
            this.jetFlight = false;
            const boost = this.mantleBoost || 5.5 * exoPower;
            this.vel.set(-sy * boost, 0, -cy * boost);
          }
          this.eyeOffset = damp(this.eyeOffset, 0, 12, dt);
          this.landKick = damp(this.landKick, 0, 11, dt);
          this.fovKick = damp(this.fovKick, 4.5, 9, dt);
          this.exoRoll = damp(this.exoRoll, 0, 10, dt);
          this.moving = true;
          walkRegion = this.regionAt(this.pos.x, this.pos.z, this.pos.y);
          hasWalkRegion = true;
          cam.position.set(this.pos.x, this.pos.y + this.eye + this.eyeOffset + this.landKick, this.pos.z);
          cam.rotation.set(this.pitch, this.yaw, this.exoRoll, 'YXZ');
          cam.fov = Math.max(36, this.view + this.fovKick);
          this.zone = walkRegion?.zone || 'outdoors';
          cam.updateProjectionMatrix();
          return;
        }
        // --- Ledge Mantle & Auto-Vault detection (0.9m ahead along look vector)
        if (!this.slamming && (f > 0.25 || this.jumpQueued)) {
          const ax = this.pos.x - sy * 0.9;
          const az = this.pos.z - cy * 0.9;
          const probeFloor = this.floorAt(ax, az, { near: this.pos.y + 2.6 });
          const baseFloor = getFloorBefore();
          const supTop = this._supportAt(ax, az, this.pos.y + 2.6, baseFloor)?.top;
          const mtTop = this.mesaTop?.(ax, az);
          let ledgeY = -Infinity;
          for (const cand of [probeFloor, supTop, mtTop]) {
            if (Number.isFinite(cand) && cand > ledgeY) ledgeY = cand;
          }
          const rise = ledgeY - this.pos.y;
          const isVault = rise >= 0.72 && rise <= 1.55;
          const isMantle = rise > 1.55 && rise <= 2.65;
          const wantsVault = isVault && f > 0.25 && (hurrying || !this.grounded || this.sliding);
          const wantsMantle = isMantle && f > 0.25 && (this.jumpQueued || k.has('Space') || this.touchClimb);
          if ((wantsVault || wantsMantle) && this.canStandAt(ax, ledgeY, az)) {
            this.mantling = true;
            this.mantleTimer = 0;
            this.mantleDur = isVault ? 0.18 : 0.26;
            (this.mantleFrom ??= new THREE.Vector3()).copy(this.pos);
            (this.mantleTo ??= new THREE.Vector3()).set(ax, ledgeY, az);
            this.mantleBoost = isVault ? Math.max(9.5 * exoPower, Math.hypot(this.vel.x, this.vel.z)) : 5.5 * exoPower;
            this.sliding = false;
            this.touchSlideActive = false;
            this.wallRunSide = 0;
            this.vy = 0;
            this._clearJump();
            this.landKick = -0.14;
            this.fovKick = Math.max(this.fovKick, 4.5);
            this.onExo?.('mantle', { vault: isVault, pos: this.pos.clone(), height: rise });
            this.addParkourFlow(isVault ? 'VAULT' : 'MANTLE');
          }
        }
        // --- Wall-Run detection & Wall-Kick leap
        if (!this.grounded && !this.slamming && !this.mantling) {
          if ((this.wallRunSide || 0) === 0 && (this.wallRunCool || 0) <= 0 && f > 0.2 && Math.hypot(this.vel.x, this.vel.z) >= 3.8) {
            const rx = cy, rz = -sy;
            const fwdClear = !this._hasWallAt(this.pos.x - sy * 0.7, this.pos.y, this.pos.z - cy * 0.7);
            if (fwdClear) {
              const rightWall = this._hasWallAt(this.pos.x + rx * 0.92, this.pos.y, this.pos.z + rz * 0.92);
              const leftWall = this._hasWallAt(this.pos.x - rx * 0.92, this.pos.y, this.pos.z - rz * 0.92);
              const side = rightWall ? 1 : leftWall ? -1 : 0;
              if (side !== 0) {
                this.wallRunSide = side;
                this.wallRunTimer = 1.55;
                this.wallNormalX = -side * cy;
                this.wallNormalZ = side * sy;
                this.wallDirX = -sy;
                this.wallDirZ = -cy;
                this.vy = Math.max(this.vy, 1.4);
                this.jetFlight = false;
                this._wallStepAcc = 0;
                this.onExo?.('wallRunStart', { side, pos: this.pos.clone() });
                this.addParkourFlow('WALL-RUN');
              }
            }
          } else if ((this.wallRunSide || 0) !== 0) {
            const side = this.wallRunSide;
            const stillWall = this._hasWallAt(this.pos.x - this.wallNormalX * 0.98, this.pos.y, this.pos.z - this.wallNormalZ * 0.98);
            this.wallRunTimer -= dt;
            if (!stillWall || this.wallRunTimer <= 0 || f <= 0.1) {
              this.wallRunSide = 0;
              this.wallRunCool = 0.22;
            } else if (this.jumpQueued) {
              this.vel.x = this.wallNormalX * 9.2 + (-sy) * 10.5 * exoPower;
              this.vel.z = this.wallNormalZ * 9.2 + (-cy) * 10.5 * exoPower;
              this.vy = 8.4;
              this.wallRunSide = 0;
              this.wallRunCool = 0.28;
              this.jetArm = 0.16;
              this.jetFlight = true;
              this.fovKick = Math.max(this.fovKick, 7.5);
              this._clearJump();
              this.onExo?.('wallKick', { pos: this.pos.clone() });
              this.addParkourFlow('WALL-KICK');
            } else {
              this._wallStepAcc = (this._wallStepAcc || 0) + dt;
              if (this._wallStepAcc >= 0.22) {
                this._wallStepAcc -= 0.22;
                this.onExo?.('wallStep', { side, pos: this.pos.clone() });
              }
            }
          }
        } else if ((this.wallRunSide || 0) !== 0) {
          this.wallRunSide = 0;
        }
        // --- Exo-Dash (KeyZ): crisp directional thruster burst (grounded or mid-air)
        // A jump and a burst can arrive in one simulation step on a phone.
        // Launch together, before ground dashing can debit a regular charge.
        const jumping = (this.jumpQueued || this.jumpBuffer > 0) && !line && !this.wallRunSide;
        const echo = this.echoTime > 0 && (!this.grounded || jumping);
        if (!this.mantling && dashEdge && (echo || this.dashCharges >= 1) && this.dashTimer <= 0 && !this.slamming) {
          this.echoDash = echo;
          if (echo) {
            this.echoTime = 0;
            if (this.grounded) {
              this._clearJump();
              this.grounded = false;
              this.jetArm = 0.2;
            }
          } else this.dashCharges = Math.max(0, this.dashCharges - 1);
          this.sliding = false;
          this.touchSlideActive = false;
          this.wallRunSide = 0;
          this.slideTimer = 0;
          let dx = -sy, dz = -cy;
          if (len > 0.1) {
            dx = -sy * f + cy * s;
            dz = -cy * f - sy * s;
            const dLen = Math.hypot(dx, dz) || 1;
            dx /= dLen; dz /= dLen;
          }
          this.dashDirX = dx;
          this.dashDirZ = dz;
          this.echoLift = echo ? this._echoTakeoff(dx, dz) : 0;
          this.dashTimer = DASH_SECONDS + this.echoLift;
          this.dashGuard = true;
          const dashSpd = (echo ? 31 : 21) * exoPower;
          // Preserve existing higher forward speed from Grapple Flings, Choir Arches, or downhill Slide-Jumps
          const alongVel = (this.vel?.x || 0) * dx + (this.vel?.z || 0) * dz;
          const carrySpd = Math.min(38, Math.max(dashSpd, alongVel * 0.96));
          this.vel.x = dx * carrySpd;
          this.vel.z = dz * carrySpd;
          if (!this.grounded) {
            this.vy = Math.max(this.vy, echo ? 6.2 : 1.8);
            this.jetFlight = true;
          }
          this.fovKick = Math.max(this.fovKick, 8.5);
          this.onExo?.('dash', { pos: this.pos.clone(), dirX: dx, dirZ: dz, airborne: !this.grounded, echo, charges: this.dashCharges });
          this.addParkourFlow(echo ? 'ECHO DASH' : 'EXO-DASH', echo ? 2 : 1);
        }
        // --- Kinetic Ground Slam (KeyC while airborne >= 2.2 m above surface)
        if (crouchEdge && !this.grounded && !this.slamming) {
          const floorBefore = getFloorBefore();
          if ((this.pos.y - floorBefore) >= 2.2) {
            this.slamming = true;
            this.slamStartY = this.pos.y;
            this.dashTimer = 0;
            this.sliding = false;
            this.touchSlideActive = false;
            this.jetting = false;
            this.vy = -26 * exoPower;
            this.vel.x *= 0.35;
            this.vel.z *= 0.35;
            this.fovKick = Math.max(this.fovKick, 6);
            this.onExo?.('slamStart', { pos: this.pos.clone(), height: this.pos.y - floorBefore });
          }
        }
        // --- Power Slide (KeyC held or touch SLIDE tap while moving on ground)
        if (touchSlideQueued && !crouchKey && this.sliding && this.touchSlideActive) {
          this.sliding = false;
          this.touchSlideActive = false;
        } else if (this.grounded && !this.slamming && this.dashTimer <= 0 && !this.sliding && (crouchKey || touchSlideQueued)) {
          const curSpd = Math.hypot(this.vel.x, this.vel.z);
          if (curSpd >= 2.6 || len > 0.3) {
            let dx, dz;
            if (curSpd >= 2.0) { dx = this.vel.x / curSpd; dz = this.vel.z / curSpd; }
            else {
              dx = -sy * f + cy * s; dz = -cy * f - sy * s;
              const dLen = Math.hypot(dx, dz) || 1;
              dx /= dLen; dz /= dLen;
            }
            this.sliding = true;
            this.touchSlideActive = touchSlideQueued && !crouchKey;
            this.slideTimer = 0;
            this.slideDirX = dx;
            this.slideDirZ = dz;
            this.slideSpeed = Math.max(curSpd + 3.8, 11.2 * exoPower * (this.cyberSlideMul || 1));
            this.fovKick = Math.max(this.fovKick, 4.5);
            this.onExo?.('slideStart', { pos: this.pos.clone(), dirX: dx, dirZ: dz });
          }
        }
      }

      let pullY = 0;
      if (line) {
        let pullX = line.x - this.pos.x, pullZ = line.z - this.pos.z;
        pullY = line.y - this.pos.y - 1.1;
        const d = Math.hypot(pullX, pullY, pullZ) || 1, reel = Math.min(this.reelSpeed, d * 4) / d;
        pullX *= reel; pullY *= reel; pullZ *= reel;
        this.vel.x = damp(this.vel.x, pullX + tx * 0.3, 5, dt);
        this.vel.z = damp(this.vel.z, pullZ + tz * 0.3, 5, dt);
      } else if (this.dashTimer > 0) {
        const rising = this.echoLift > 0 && this.dashTimer > DASH_SECONDS;
        this.dashTimer = Math.max(0, this.dashTimer - dt);
        const taper = 0.65 + 0.35 * (this.dashTimer / DASH_SECONDS);
        const dashSpd = rising ? this.echoApproach : (this.echoDash ? 31 : 21) * exoPower * taper;
        if (rising) {
          const remaining = Math.max(0, this.dashTimer - DASH_SECONDS);
          this.vy = 6.2 + 13.6 * (remaining + dt * 0.5) / this.echoLift;
        } else if (this.echoLift) this.vy = 6.2;
        this.vel.x = this.dashDirX * dashSpd;
        this.vel.z = this.dashDirZ * dashSpd;
      } else if (this.sliding) {
        if ((!crouchKey && !this.touchSlideActive) || !this.grounded) {
          this.sliding = false;
          this.touchSlideActive = false;
        } else {
          this.slideTimer += dt;
          if (Math.abs(s) > 0.05) {
            const turn = -s * 1.35 * dt;
            const ct = Math.cos(turn), st = Math.sin(turn);
            const nxDir = this.slideDirX * ct - this.slideDirZ * st;
            const nzDir = this.slideDirX * st + this.slideDirZ * ct;
            const nLen = Math.hypot(nxDir, nzDir) || 1;
            this.slideDirX = nxDir / nLen;
            this.slideDirZ = nzDir / nLen;
          }
          const aheadY = this.floorAt(this.pos.x + this.slideDirX * 1.2, this.pos.z + this.slideDirZ * 1.2, { near: this.pos.y });
          const slope = aheadY !== null ? (aheadY - getFloorBefore()) / 1.2 : 0;
          if (slope < -0.05) {
            this.slideSpeed = Math.min(17.5 * exoPower, this.slideSpeed + (-slope * 14) * dt);
          } else {
            this.slideSpeed = Math.max(0, this.slideSpeed - (7.8 + Math.max(0, slope) * 14) * dt);
          }
          this.vel.x = this.slideDirX * this.slideSpeed;
          this.vel.z = this.slideDirZ * this.slideSpeed;
          if (this.slideSpeed < 2.6 || this.slideTimer > 2.4) {
            this.sliding = false;
            this.touchSlideActive = false;
          }
        }
      } else if ((this.wallRunSide || 0) !== 0) {
        this.vel.x = this.wallDirX * 12.2 * exoPower;
        this.vel.z = this.wallDirZ * 12.2 * exoPower;
      } else {
        const curSpd = Math.hypot(this.vel.x, this.vel.z);
        const grip = this.slamming ? 5.5 : (!this.grounded && curSpd > speed + 0.5) ? 1.4 : this.jetFlight ? 2.6 : 11;
        this.vel.x = damp(this.vel.x, tx, grip, dt);
        this.vel.z = damp(this.vel.z, tz, grip, dt);
      }
      // Even at full dash/reel speed a single step cannot skip a thin wall.
      let open = true;
      let currentFloor = cachedFloor;
      if (this.vel.x !== 0 || this.vel.z !== 0 || line) {
        if (!this.canDrop && currentFloor === undefined) {
          currentFloor = this.floorAt(this.pos.x, this.pos.z, { near: this.pos.y });
        }
        const steps = Math.max(1, Math.ceil(Math.hypot(this.vel.x, this.vel.z) * dt / BODY_RADIUS));
        for (let i = 0; i < steps; i++) {
          const nx = this.pos.x + this.vel.x * dt / steps, nz = this.pos.z + this.vel.z * dt / steps;
          const nextFloor = this._freeFloor(nx, nz, currentFloor);
          if (nextFloor !== null) {
            this.pos.x = nx; this.pos.z = nz; currentFloor = nextFloor;
          } else {
            open = false;
            const fx = nx !== this.pos.x ? this._freeFloor(nx, this.pos.z, currentFloor) : null;
            if (fx !== null) { this.pos.x = nx; this.vel.z = 0; currentFloor = fx; }
            else {
              const fz = nz !== this.pos.z ? this._freeFloor(this.pos.x, nz, currentFloor) : null;
              if (fz !== null) { this.pos.z = nz; this.vel.x = 0; currentFloor = fz; }
              else { this.vel.set(0, 0, 0); this.sliding = false; this.touchSlideActive = false; this.dashTimer = 0; break; }
            }
          }
        }
      }
      if (this.jetFlight) {
        const sx = this.pos.x, sz = this.pos.z;
        this._shove();
        if (this.pos.x !== sx || this.pos.z !== sz) currentFloor = undefined;
      }

      const floorY = (currentFloor !== undefined ? currentFloor : this.floorAt(this.pos.x, this.pos.z, { near: this.pos.y })) ?? this.pos.y;
      // Follow small steps smoothly, but never leave the feet inside a solid.
      if (floorY > this.pos.y && !this.canStandAt(this.pos.x, this.pos.y, this.pos.z)) this.pos.y = floorY;
      const beforeY = this.pos.y;
      const wasGrounded = this.grounded;
      let impactSpeed = 0;
      const airJumpQueued = this.jumpQueued;
      if (this._takeJump(dt)) {
        if (this.sliding) {
          // Slide-Jump: convert slide speed into a boosted low-G forward leap
          this.sliding = false;
          this.touchSlideActive = false;
          const launchSpd = (this.launchMul ?? 1) * (this.cyberSlideMul || 1) * Math.min(18.5 * exoPower, Math.max(Math.hypot(this.vel.x, this.vel.z) + 3.2, 12.5 * exoPower));
          this.vel.x = this.slideDirX * launchSpd;
          this.vel.z = this.slideDirZ * launchSpd;
          this.vy = 6.2 * (this.cyberJumpMul || 1);
          this.grounded = false;
          this.jetArm = 0.12;
          this.jetFlight = true;
          this.fovKick = Math.max(this.fovKick, 6.5);
          this.onExo?.('slideJump', { pos: this.pos.clone(), speed: launchSpd });
          this.addParkourFlow('SLIDE JUMP');
        } else {
          this.vy = 4.4 * (this.cyberJumpMul || 1);
          this.grounded = false;
          this.jetArm = 0.2;
        }
      } else if (!this.grounded && !this.slamming && !this.mantling && !(this.wallRunSide) && this.exoAllowed && this.cyberDoubleJump && !this._doubleJumpUsed && airJumpQueued) {
        // Cyberpunk Fortified Thruster Ankles: crisp midair Double-Jump Air-Kick
        this._doubleJumpUsed = true;
        this._clearJump();
        this.vy = Math.max(this.vy, 6.2 * (this.cyberJumpMul || 1));
        this.jetArm = 0.14;
        this.jetFlight = true;
        this.fovKick = Math.max(this.fovKick, 5.5);
        this.onExo?.('doubleJump', { pos: this.pos.clone() });
        this.addParkourFlow('AIR KICK');
      }
      if (line) {
        // Reeling in: the line carries the weight, and a rock face in the way is climbed.
        const climb = !open && this.pos.y < line.climbTo;
        this.vy = damp(this.vy, climb ? Math.max(pullY, 8) : pullY, 7, dt);
        this.pos.y = Math.max(floorY, this.pos.y + this.vy * dt);
        this.grounded = this.jetting = false;
        this.jetFlight = true;
        if (Math.hypot(line.x - this.pos.x, line.z - this.pos.z) < 1.6 && this.pos.y - floorY < 0.6) this.tether = null; // arrived
      } else if (!this.grounded) {
        if (this.slamming) {
          this.vy = Math.min(this.vy, -26 * exoPower);
          this.jetting = false;
        } else if ((this.wallRunSide || 0) !== 0) {
          this.vy = Math.max(this.vy - 2.4 * dt, -1.6);
          this.jetting = false;
        } else {
          if (this.dashTimer <= 0) this.vy -= 13 * (this.gravityMul || 1) * dt;
          this.jetArm -= dt;
          this.jetting = this.jetAllowed && this.jetFuel > 0 && this.jetArm <= 0 && (k.has('Space') || this.touchClimb);
          if (this.jetting) {
            this.jetFlight = true;
            this.jetFuel = Math.max(0, this.jetFuel - dt / this.jetBurn);
            // full thrust near the ground, easing to a hover at the ceiling
            const lift = this.jetPower * (this.phaseLiftMul || 1);
            this.vy = Math.min(this.vy + 31 * (this.phaseLiftMul || 1) * dt, 9 * lift * clamp((floorY + 38 * lift - this.pos.y) / 8, 0, 1));
          } else this.jetFuel = Math.min(1, this.jetFuel + dt / 9);
          if (this.jetFlight) this.vy = Math.max(this.vy, -26);
        }
        this.pos.y += this.vy * dt;
        if (this.pos.y <= floorY) {
          impactSpeed = Math.abs(this.vy);
          this.pos.y = floorY;
          this.vy = 0;
          this.grounded = true;
          this._doubleJumpUsed = false;
          this.jetting = this.jetFlight = false;
          if (this.slamming) {
            const dropHeight = Math.max(2.2, this.slamStartY - floorY);
            const power = clamp(dropHeight / 10, 0.5, 1.6) * exoPower;
            this.slamming = false;
            this.landKick = -0.34 * Math.min(1.4, power);
            this.fovKick = Math.max(this.fovKick, 5.5);
            this.onExo?.('slamLand', { pos: this.pos.clone(), power, dropHeight });
            this.addParkourFlow('KINETIC SLAM');
          }
        }
      } else if (floorY - this.pos.y < -0.45) {
        this.grounded = false; // walked off an edge
        this.ledgeGrace = LEDGE_GRACE;
        this.sliding = false;
        this.touchSlideActive = false;
        this.vy = 0;
        this.jetArm = 0;
      } else {
        this.pos.y = damp(this.pos.y, floorY, 24, dt); // ramps and small steps
        if (Math.abs(floorY - this.pos.y) < 0.005) this.pos.y = floorY;
      }
      if (this.pos.y > beforeY) {
        const head = this.pos.y + BODY_HEIGHT;
        const ceiling = this._ceiling(beforeY + BODY_HEIGHT, head);
        if (ceiling < head) {
          this.pos.y = ceiling - BODY_HEIGHT;
          this.vy = 0;
          this.jetting = false;
        }
      }
      if (this.grounded) this.jetFuel = Math.min(1, this.jetFuel + dt / 1.4);

      this.eyeOffset = damp(this.eyeOffset, this.sliding ? -0.72 : 0, 12, dt);
      this.landKick = damp(this.landKick, 0, 11, dt);
      const targetFovKick = this.dashTimer > 0 ? 8.5 : this.slamming ? 6 : this.sliding ? 4.5 : this.jetting ? 3.5 : 0;
      this.fovKick = damp(this.fovKick, targetFovKick, 9, dt);
      const wantAds = Boolean(this.adsActive && !this.sliding && !this.slamming);
      this.adsZoom = damp(this.adsZoom || 0, wantAds ? 1 : 0, 14, dt);
      const targetRoll = (this.wallRunSide || 0) !== 0
        ? -this.wallRunSide * 0.22
        : this.sliding ? clamp(-s * 0.065, -0.08, 0.08) : this.dashTimer > 0 ? clamp(-s * 0.045, -0.06, 0.06) : 0;
      this.exoRoll = damp(this.exoRoll, targetRoll, 10, dt);

      const v = Math.hypot(this.vel.x, this.vel.z);
      this.moving = v > 0.15 && this.grounded && !this.sliding;
      const prevStep = this.stepPhase ?? 0;
      this.stepPhase = prevStep + v * dt / stepLength(v);
      this.bobPhase += v * dt * 2.1;
      this.bobAmp = damp(this.bobAmp, this.moving && this.headBob ? 0.035 : 0, 8, dt);

      const region = this.regionAt(this.pos.x, this.pos.z, this.pos.y);
      walkRegion = region;
      hasWalkRegion = true;
      this._perch = this.grounded && region?.wildlife ? region : null;
      const surface = region?.surface || 'dust';
      const landed = !wasGrounded && this.grounded;
      if (landed) {
        this.onStep(surface, 'land', { impact: impactSpeed, hurry: hurrying, obstacle: region });
      } else if (this.moving && this.dashTimer <= 0 && Math.floor(this.stepPhase) > Math.floor(prevStep)) {
        this.onStep(surface, 'step', { hurry: hurrying });
      }

      const fpX = this.pos.x;
      const fpY = this.pos.y + this.eye + this.eyeOffset + this.landKick + Math.sin(this.bobPhase) * this.bobAmp;
      const fpZ = this.pos.z;
      this._tpBlend = damp(this._tpBlend, this.thirdPerson ? 1 : 0, 12, dt);
      if (this._tpBlend > 0.005) {
        const b = this._tpBlend;
        const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
        const fx = -sy * cp, fy = sp, fz = -cy * cp;
        const rx = cy, rz = -sy;
        const indoors = Boolean(region?.indoor);
        const wantDist = wantAds ? 1.85 : (this.jetting || this.dashTimer > 0 || this.sliding) ? 4.1 : (indoors ? 2.45 : 3.3);
        // Keep the sight clear of the right shoulder, even at full zoom.
        const overShoulder = this.blasterOut && !indoors;
        const wantSide = overShoulder ? (wantAds ? 0.85 : 1.02) : wantAds ? 0.56 : 0.62;
        const wantUp = overShoulder ? (wantAds ? 0.34 : 0.54) : wantAds ? 0.14 : 0.34;
        const pivotY = this.pos.y + 1.56 + this.eyeOffset * 0.65;
        // Spring-arm obstacle & indoor region check so the 3rd-person camera never clips walls!
        const index = this._getObstacleIndex();
        let safeFrac = 1;
        const steps = 8;
        for (let i = 1; i <= steps; i++) {
          const frac = i / steps;
          const tx = fpX + (-fx * wantDist + rx * wantSide) * frac;
          const ty = pivotY + (-fy * wantDist + wantUp) * frac;
          const tz = fpZ + (-fz * wantDist + rz * wantSide) * frac;
          let blocked = index ? index.forEachNear(tx, tz, 0.28, ty - 0.25, ty + 0.25, (o) => {
            if (o.vehicleOnly) return false;
            if (o.mesa && this.mesaTop && (this.mesaTop(tx, tz) ?? -Infinity) <= ty - 0.35) return false;
            return Boolean(Controls._intersects(o, tx, ty - 0.25, tz, 0.28, 0.5));
          }) : false;
          if (!blocked && indoors) {
            const regAt = this.regionAt(tx, tz, this.pos.y);
            if (!regAt || Math.abs((this.floorAt(tx, tz, { near: this.pos.y }) ?? this.pos.y) - this.pos.y) > 1.2) blocked = true;
          }
          if (blocked) { safeFrac = (i - 1) / steps; break; }
        }
        const safeDist = wantDist * safeFrac;
        this._tpDist = safeDist < this._tpDist ? safeDist : damp(this._tpDist, safeDist, 9, dt);
        const d = this._tpDist * b;
        const sideScale = safeFrac * b;
        const cx = fpX - fx * d + rx * wantSide * sideScale;
        const cz = fpZ - fz * d + rz * wantSide * sideScale;
        const fl = this.floorAt(cx, cz, { near: this.pos.y });
        const rawY = pivotY - fy * d + wantUp * sideScale;
        const minY = (fl !== null ? fl : this.pos.y) + 0.35;
        const maxY = indoors ? this.pos.y + 3.1 : Infinity;
        const tpY = clamp(rawY, minY, maxY);
        cam.position.set(fpX + (cx - fpX) * b, fpY + (tpY - fpY) * b, fpZ + (cz - fpZ) * b);
      } else {
        cam.position.set(fpX, fpY, fpZ);
      }
      cam.rotation.set(this.pitch, this.yaw, this.exoRoll, 'YXZ');
      cam.fov = Math.max(36, this.view + this.fovKick - ADS_FOV * this.adsZoom);
      } finally {
        walkIndex?.endWildlifePass?.();
      }
    } else if (this.mode === 'sit' && this.sitState) {
      if (this.jumpQueued || k.has('KeyW') || k.has('KeyS') || k.has('KeyA') || k.has('KeyD') || (this.pad && Math.hypot(this.pad.x, this.pad.y) > 0.6)) {
        this.jumpQueued = false;
        this.standUp();
      }
      if (this.sitState) this._placeSeated(cam, dt);
      cam.fov = this.view;
    } else if (this.mode === 'outside') {
      this.jumpQueued = false;
      this.outsideIdle += dt;
      if (this.outsideIdle > OUTSIDE_IDLE_DELAY && !this.drag && !this.touchLook && this.pinchPointers.size === 0) {
        this.outsideYaw += dt * 0.12;
      }
      this._placeOutsideCam(cam);
      cam.fov = this.view;
      this.moving = false;
      this.zone = 'space';
      cam.updateProjectionMatrix();
      return;
    } else if (this.mode === 'cinematic') {
      this.cinT = (this.cinT + (dt * 0.9) / this.cinLength) % 1;
      const p = this.cinPos.getPointAt(this.cinT);
      const a = this.cinAng.getPointAt(this.cinT);
      this.pos.set(p.x, 0, p.z);
      this.yaw = a.x; this.pitch = a.y;
      cam.position.set(p.x, this.eye + 0.05, p.z);
      cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
      cam.fov = this.view;
      this.moving = true;
    } else {
      const g = this.gazeSpot;
      this.pos.copy(g.pos);
      this.yaw = g.yaw + this.gazeYaw;
      this.pitch = g.pitch + this.gazePitch;
      cam.position.set(g.pos.x, g.pos.y + this.eye, g.pos.z);
      cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
      cam.fov = this.view / this.gazeZoom;
      this.moving = false;
    }
    this.zone = (hasWalkRegion ? walkRegion : this.regionAt(this.pos.x, this.pos.z, this.pos.y))?.zone || 'outdoors';
    cam.updateProjectionMatrix();
  }

  _placeOutsideCam(cam) {
    const cp = Math.cos(this.outsidePitch);
    const sp = Math.sin(this.outsidePitch);
    const sy = Math.sin(this.outsideYaw);
    const cy = Math.cos(this.outsideYaw);
    cam.position.set(
      this.outsideCenter.x + this.outsideDist * cp * sy,
      this.outsideCenter.y + this.outsideDist * sp,
      this.outsideCenter.z + this.outsideDist * cp * cy,
    );
    cam.lookAt(this.outsideCenter);
  }
}
