// PlayStation DualSense, Xbox and Nintendo gamepads. Bind actions by context
// so each mode can use the full set of sticks, triggers and face buttons.
import { activateControl, adjustControl, focusables, moveFocus, stepFocus } from './focusNav.js';
import { CLOSE_BTN, getOverlayFocusables } from './overlayRegistry.js';

export { CLOSE_BTN };

const DEFAULT_DEADZONE = 0.16;
const TRIGGER_PRESS = 0.25; // hair-trigger threshold for analog L2 / R2
const TURBO_PRESS = 0.9; // cruise on a partial pull, boost at full travel
const LOOK_PX_PER_SEC = 1050; // right stick at full tilt, in mouse-pixel equivalents

export function detectPadProfile(id = '') {
  const s = String(id || '').toLowerCase();
  if (/xbox|xinput|microsoft|\b045e\b/.test(s)) return 'xbox';
  if (/nintendo|joy-con|pro controller|\b057e\b|switch/.test(s)) return 'nintendo';
  if (/dualsense|dualshock|playstation|sony|\b054c\b|\bps5\b|\bps4\b|^wireless controller\b/.test(s)) return 'playstation';
  return 'xbox';
}

export const PAD_GLYPHS = {
  playstation: {
    A: '×', B: '○', X: '□', Y: '△',
    LB: 'L1', RB: 'R1', LT: 'L2', RT: 'R2',
    L3: 'L3', R3: 'R3',
    View: 'Create', Menu: 'Options', Guide: 'PS', Touch: 'Touchpad',
    DUp: '↑', DDown: '↓', DLeft: '←', DRight: '→',
  },
  xbox: {
    A: 'A', B: 'B', X: 'X', Y: 'Y',
    LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT',
    L3: 'L3', R3: 'R3',
    View: 'View', Menu: 'Menu', Guide: 'Guide', Touch: 'View',
    DUp: '↑', DDown: '↓', DLeft: '←', DRight: '→',
  },
  nintendo: {
    A: 'B', B: 'A', X: 'Y', Y: 'X',
    LB: 'L', RB: 'R', LT: 'ZL', RT: 'ZR',
    L3: 'L3', R3: 'R3',
    View: '−', Menu: '+', Guide: 'Home', Touch: '−',
    DUp: '↑', DDown: '↓', DLeft: '←', DRight: '→',
  },
};

export function padFlightGalaxyLabel(profile = 'xbox') {
  const g = PAD_GLYPHS[profile] || PAD_GLYPHS.xbox;
  return profile === 'playstation' ? g.Touch : `${g.LT}+${g.DUp}`;
}

export function padPromptKey(key, profile = 'xbox') {
  const g = PAD_GLYPHS[profile] || PAD_GLYPHS.xbox;
  switch (key || 'E') {
    case 'E': return g.X;
    case 'F': return g.Y;
    case 'T': return g.RB;
    case 'Space': return g.A;
    case 'G': return g.R3;
    case 'V': return g.R3;
    case 'Q': return g.LB;
    case 'Z': return g.RB;
    case 'C': return g.B;
    case 'B': return `D-pad ${g.DUp}`;
    case 'N': return profile === 'playstation' ? g.Touch : `D-pad ${g.DLeft}`;
    case 'L': return g.Y; // rover headlights, toggled while driving (drive map)
    default: return key;
  }
}

// Pilot-seat prompts name a second keyboard key; reword it for the controller.
export function padSeatLabel(label, profile = 'xbox') {
  const g = PAD_GLYPHS[profile] || PAD_GLYPHS.xbox;
  return label
    .replace('(OR E)', `(OR ${g.X})`)
    .replace('(OR F)', `(OR ${g.Y})`)
    .replace('SPACE TO UNDOCK', `${g.A} TO UNDOCK`)
    .replace('F TO EXIT', `${g.Y} TO EXIT`);
}

// button index -> key code, per controls mode. Holdable keys get a keyup on release.
const COMMON = {
  2: 'KeyE', // □ / X — interact, scan, board, exit rover
  3: 'KeyF', // △ / Y — pilot seat, dock, disembark
  4: 'KeyQ', // L1 / LB — radar pulse
  8: 'KeyK', // Create / View — fallback Codex when onCommandMenu is unset
  10: 'ShiftLeft', // L3 — Sprint / Hurry
  16: 'Slash', // PS / Guide — Mission Help
  17: 'KeyN', // PS5 DualSense Touchpad click — Survey Map
  11: 'KeyV', // R3 — Toggle 1st / 3rd-Person Camera (on foot & EVA!)
  12: 'KeyJ', // d-pad up — Missions (upgraded to Field Pack KeyB outdoors)
  13: 'Shift+KeyH', // d-pad down — Crystal Synth
  15: 'KeyP', // d-pad right — Photo mode
};
const BY_MODE = {
  walk: { 0: 'Space', 1: 'KeyR', 6: 'KeyB', 7: 'ShiftLeft', 5: 'KeyT', 14: 'KeyO' }, // context-upgraded in update()
  sit: { 0: 'Space', 1: 'Enter', 14: 'KeyO' }, // ○ / B skips the opening
  drive: { 0: 'Space', 1: 'KeyX', 3: 'KeyL', 7: 'ShiftLeft', 14: 'KeyN' },
  fly: { 0: 'Space', 7: 'Space', 6: 'ShiftLeft', 1: 'ShiftLeft', 5: 'KeyL', 14: 'KeyV' },
  ride: { 0: 'Space', 7: 'Space', 6: 'ShiftLeft', 1: 'ShiftLeft', 14: 'KeyV' },
  outside: { 14: 'KeyO', 1: 'KeyO' },
  eva: { 0: 'Space', 7: 'Space', 6: 'ShiftLeft', 1: 'ShiftLeft', 5: 'KeyL' },
};
// Laid over the walk map while 3D Build Mode is open. × / A stays on jump, to
// climb onto what was just placed. BUILD_GLYPHS labels the same buttons.
const BUILD_MAP = {
  4: 'KeyQ', // L1 / LB — previous piece
  5: 'KeyE', // R1 / RB — next piece
  3: 'KeyR', // △ / Y — rotate
  7: 'KeyF', // R2 / RT — place
  2: 'KeyX', // □ / X — scrap the aimed piece
  1: 'Escape', // ○ / B — leave Build Mode
};
// #buildHud glyph element id -> PAD_GLYPHS button
export const BUILD_GLYPHS = {
  buildPrevGlyph: 'LB', buildNextGlyph: 'RB', buildRotGlyph: 'Y',
  buildPlaceGlyph: 'RT', buildScrapGlyph: 'X', buildExitGlyph: 'B',
};

// Synth pads, in □ △ × L1 R1 (X Y A LB RB) order: Digit1..5 play the five crystals.
const SYNTH_PADS = [2, 3, 0, 4, 5];
const SCROLLER = '.codex-body, .help-body, .synth-body, .finale-card, .pack-body, .map-body';

// Apply one circular dead zone around the centre. Rescaling components
// independently snaps a shallow diagonal onto an axis, especially when aiming.
function stick(x, y, dead) {
  const r = Math.min(1, Math.hypot(x, y));
  if (r <= dead) return [0, 0];
  const scale = (r - dead) / ((1 - dead) * r);
  return [x * scale, y * scale];
}

// Some digital triggers report pressed with value 0. Suppress slight
// electrical noise on analog triggers so a parked rover stays put.
function travel(button) {
  if (!button?.value) return button?.pressed ? 1 : 0;
  return button.value < 0.04 ? 0 : Math.min(1, button.value);
}

// Pick the first overflowing scroll candidate inside root, falling back to root.
function findScroller(root, selectors) {
  if (!root) return null;
  for (const selector of selectors) {
    const el = root.querySelector?.(selector);
    if (el && el.scrollHeight > el.clientHeight) return el;
  }
  return root;
}

export class GamepadInput {
  constructor({
    controls, menu, ui, onPause, onCommandMenu, onActive, onProfile, arcade,
    toolReady, exoReady, onPad, nearPilot, aboard, shuttleAirborne, canInteract, canStarcatch, buildActive,
    onMelee, nearMeleeTarget,
  }) {
    this.controls = controls;
    this.menu = menu;
    this.ui = ui;
    this.onPause = onPause;
    this.onCommandMenu = onCommandMenu || null; // (tab: 'settings' | 'skills') => void
    this.arcade = arcade;
    this.onActive = onActive;
    this.onProfile = onProfile;
    this.onMelee = onMelee || null;
    this.nearMeleeTarget = nearMeleeTarget || null;
    this.toolReady = toolReady; // true while a held tool can fire
    this.exoReady = exoReady; // true while outdoors with exo-suit mobility active
    this.onPad = onPad; // true while standing on a transit pad or cryo lift
    this.nearPilot = nearPilot; // true while in/near the shuttle pilot seat
    this.aboard = aboard; // true while aboard Shearwater in orbit
    this.shuttleAirborne = shuttleAirborne; // true while flying Ibis-7 in the air/orbit
    this.canInteract = canInteract; // orbital scan/link takes priority over weapon swap
    this.canStarcatch = canStarcatch;
    this.buildActive = buildActive; // true while 3D Build Mode is open
    this.active = false; // true while the pad is the most recently used input
    this.connected = false;
    this.profile = 'xbox';
    this.padName = '';
    this.deadzone = DEFAULT_DEADZONE;
    this.vibration = true;
    this._prev = [];
    this._held = new Map(); // button index -> key code currently held down
    this._photoCaptureHeld = false;
    this._navCooldown = 0;
    this._index = null;
    this._unavailable = false; // set once navigator.getGamepads() throws (e.g. Permissions-Policy)

    window.addEventListener('gamepadconnected', (e) => {
      if (this._index !== e.gamepad.index) this._disconnect();
      this.connected = true;
      this._index = e.gamepad.index;
      this._adoptProfile(e.gamepad);
      const label = this.profile === 'playstation' ? 'DualSense / PlayStation' : this.padName || 'Gamepad';
      this.ui?.flash?.(`${label} connected`);
      this.rumble(0.25, 0.4, 90);
    });
    window.addEventListener('gamepaddisconnected', (e) => {
      if (e.gamepad.index === this._index) this._disconnect();
    });
    window.addEventListener('blur', () => {
      this._blurred = true;
      this._releaseAll();
      if (this._prev.length) this.arcade?.(0, 0, false, () => false, 0);
    });
    window.addEventListener('focus', () => { this._blurred = false; });
    const yieldToKeys = (e) => { if (e.isTrusted) this._setActive(false); };
    window.addEventListener('keydown', yieldToKeys);
    window.addEventListener('mousedown', yieldToKeys);
  }

  _adoptProfile(pad) {
    if (!pad) return;
    const nextProfile = detectPadProfile(pad.id);
    const cleanName = String(pad.id || '').split('(')[0].trim().slice(0, 40);
    if (nextProfile !== this.profile || cleanName !== this.padName) {
      this.profile = nextProfile;
      this.padName = cleanName;
      this.onProfile?.(this.profile, this.padName);
    }
  }

  _setActive(on) {
    if (this.active === on) return;
    this.active = on;
    this.onActive?.(on);
  }

  _key(type, code) {
    // dispatched on the body, not the window, so capture-phase listeners on the
    // window run before bubble-phase ones exactly as they do for a real key
    const shift = typeof code === 'string' && code.startsWith('Shift+');
    const raw = shift ? code.slice(6) : code;
    document.body.dispatchEvent(new KeyboardEvent(type, {
      code: raw,
      key: shift ? 'H' : raw,
      shiftKey: shift,
      bubbles: true,
      cancelable: true,
    }));
  }

  _releasePhotoCapture() {
    if (!this._photoCaptureHeld) return;
    this._photoCaptureHeld = false;
    this._key('keyup', 'Enter');
  }

  _releaseAll() {
    if (this._held.size) {
      for (const code of new Set(this._held.values())) this._key('keyup', code);
      this._held.clear();
    }
    this._releasePhotoCapture();
    if (this.controls) {
      this.controls.pad = this.controls.padDrive = null;
      if ('ads' in this.controls) this.controls.ads = false;
    }
  }

  _disconnect() {
    this._releaseAll();
    this._index = null;
    this._setActive(false);
    if (!this.connected) return;
    this.connected = false;
    this.padName = '';
    this.onProfile?.(this.profile, '');
  }

  _pad() {
    if (this._unavailable || !navigator.getGamepads) return null;
    let pads;
    try {
      pads = navigator.getGamepads();
    } catch {
      // restricted contexts (Permissions-Policy gamepad=(), cross-origin iframes) throw SecurityError
      this._unavailable = true;
      return null;
    }
    if (!pads) return null;
    if (this._index !== null) {
      if (pads[this._index]?.connected) return pads[this._index];
      this._disconnect();
    }
    for (const p of pads) if (p && p.connected && p.mapping === 'standard') { this._index = p.index; return p; }
    for (const p of pads) if (p && p.connected) { this._index = p.index; return p; }
    return null;
  }

  // DualSense / standard gamepad haptic pulse (safe no-op when unsupported or muted).
  rumble(strong = 0.4, weak = 0.4, duration = 120) {
    if (!this.vibration || this._blurred || document.hidden) return false;
    const pad = this._pad();
    const act = pad?.vibrationActuator ?? pad?.hapticActuators?.[0];
    if (!act) return false;
    try {
      const ms = Math.max(15, Math.min(1000, duration));
      const strongMagnitude = Math.max(0, Math.min(1, strong));
      const weakMagnitude = Math.max(0, Math.min(1, weak));
      let p;
      if (typeof act.playEffect === 'function') {
        p = act.playEffect('dual-rumble', { startDelay: 0, duration: ms, strongMagnitude, weakMagnitude });
      } else if (typeof act.pulse === 'function') {
        p = act.pulse(Math.max(strongMagnitude, weakMagnitude), ms);
      } else return false;
      if (p && typeof p.catch === 'function') p.catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  update(dt) {
    const pad = this._pad();
    if (!pad) {
      if (this.connected) this._disconnect();
      if (this._prev.length) {
        this.arcade?.(0, 0, false, () => false, 0);
        this._prev = [];
      }
      return;
    }
    if (!this.connected) {
      this.connected = true;
      this._adoptProfile(pad);
    } else if (pad.id && !this.padName) {
      this._adoptProfile(pad);
    }

    const down = pad.buttons.map((b, i) => i === 6 || i === 7
      ? travel(b) > TRIGGER_PRESS : Boolean(b.pressed || b.value > 0.5));
    if (document.hidden || this._blurred) {
      this._releaseAll();
      this._prev = down;
      return;
    }
    const pressed = (i) => Boolean(down[i] && !this._prev[i]);
    const dead = this.deadzone;
    const [lx, ly] = stick(pad.axes[0] || 0, pad.axes[1] || 0, dead);
    const [rx, ry] = stick(pad.axes[2] || 0, pad.axes[3] || 0, dead);
    if (lx || ly || rx || ry || down.some(Boolean)) this._setActive(true);

    const menuOpen = this.menu.open;
    const panelOpen = Boolean(this.ui?.panel && !this.ui.panel.hidden);
    const modalOpen = !menuOpen && !panelOpen && Boolean(this.ui?.hasOpenModal?.());
    const navCooldown = Math.max(0, this._navCooldown - dt);
    const dpadStep = pressed(12) ? -1 : pressed(13) ? 1 : 0;
    const stickStep = navCooldown > 0 ? 0 : ly < -0.6 ? -1 : ly > 0.6 ? 1 : 0;
    const step = dpadStep || stickStep;
    if (menuOpen || modalOpen || panelOpen) {
      this._navCooldown = navCooldown;
    }

    if (menuOpen || modalOpen) this._releaseAll();

    if (menuOpen) {
      if (this.arcade?.(lx, -ly, Boolean(down[0] || down[7]), pressed, step)) {
        if (step) this._navCooldown = .22;
        this._prev = down;
        return;
      }
      if (ry) {
        const page = this.menu.titleOpen
          ? this.menu.titleEl?.classList?.contains('show-controls')
            ? findScroller(this.menu.titleEl, ['#titleControls', '.title-controls .ctl-table'])
            : this.menu.titleEl
          : this.menu.pauseOpen
            ? findScroller(
                this.menu.pauseEl,
                this.menu.pauseEl?.classList?.contains('show-controls')
                  ? ['#pauseControls']
                  : ['#pauseControls', '.pause-col'],
              )
            : this.menu.pauseEl;
        if (page) page.scrollTop += ry * 900 * dt;
      }
      const [dx, dy] = this._navDir(pressed, lx, ly);
      if (dy || dx) this.menu.moveFocus(dy || dx);
      if (pressed(0)) this.menu.activate();
      // ○ / B backs out of a Controls drawer before it leaves the menu itself
      if (pressed(1) && this.menu.closeControls?.()) {
        this._prev = down;
        return;
      }
      if ((pressed(1) || pressed(9)) && this.menu.pauseOpen) this.onPause(false);
    } else if (modalOpen) {
      this._modal(pressed, lx, ly, ry, dt);
    } else if (this.active && panelOpen) {
      this._releaseAll();
      this._panel(pressed, lx, ly, ry, dt);
    } else if (this.ui?.photoMode) {
      this._photoMode(down, pressed, lx, ly, rx, ry, dt);
    } else {
      this._releasePhotoCapture();
      // Check if Sky Run is running in-station (outside the title menu)
      if (this.arcade?.(lx, -ly, Boolean(down[0] || down[7]), pressed, step)) {
        this._navCooldown = step ? .22 : navCooldown;
        this._releaseAll();
        this._prev = down;
        return;
      }

      if (pressed(9) || (pressed(8) && this.onCommandMenu)) {
        this._releaseAll();
        if (this.onCommandMenu) this.onCommandMenu(pressed(9) ? 'settings' : 'skills');
        else this.onPause(true);
        this._prev = down;
        return;
      }

      const c = this.controls;
      if (!c) {
        this._prev = down;
        return;
      }
      const toolOut = c.mode === 'walk' && Boolean(this.toolReady?.());
      const exoOut = c.mode === 'walk' && Boolean(this.exoReady?.());
      const adsHeld = (toolOut || exoOut) && Boolean(down[6]);
      if ('ads' in c) c.ads = adsHeld;
      if (c.mode === 'drive') {
        c.padDrive = {
          throttle: travel(pad.buttons[7]),
          brake: travel(pad.buttons[6]),
          fire: Boolean(pressed(5) || (down[5] && c.padDrive?.fire)),
        };
        down[7] = c.padDrive.throttle >= TURBO_PRESS;
      } else if (c.padDrive) {
        c.padDrive = null;
      }

      c.pad = lx || ly ? { x: lx, y: -ly } : null;
      if (rx || ry) {
        // Quadratic radial response for fine adjustments around the centre.
        const gain = Math.min(1, Math.hypot(rx, ry)) * LOOK_PX_PER_SEC * dt * (adsHeld ? 0.48 : 1);
        c._look(
          rx * gain,
          ry * gain * 0.8,
          c.mode === 'outside' ? 0.0042 : 0.0022,
        );
      }
      const map = { ...COMMON, ...(BY_MODE[c.mode] || {}) };
      if (down[11] && this.canStarcatch?.()) map[11] = 'KeyG';
      if (this.onCommandMenu) delete map[8]; // handled directly above for Skills & Suit Command Hub
      if (c.mode === 'walk') {
        if (toolOut) {
          map[7] = 'KeyX'; // R2 / RT fires or mines
          delete map[6]; // L2 / LT holds precision ADS zoom
        }
        if (exoOut) {
          map[1] = 'KeyC'; // ○ / B slides or ground-slams
          if (!this.onPad?.()) map[5] = 'KeyZ'; // R1 / RB fires Exo-Dash outdoors
          if (!this.nearPilot?.()) map[3] = 'KeyR'; // △ / Y cycles multitool / blaster / grapple
          // D-pad up opens the pack. Hold precision aim first to check the Codex.
          map[12] = adsHeld && this._prev[6] ? 'KeyK' : 'KeyB';
          delete map[6]; // L2 holds the visor even empty-handed
          // R3 triggers close-quarters Exo-Melee when a hostile is near or while aiming.
          if (this.onMelee && !this.buildActive?.() && !this.canStarcatch?.() && (adsHeld || this.nearMeleeTarget?.())) {
            delete map[11];
            if (pressed(11)) this.onMelee();
          }
        }
        if (this.aboard && !this.aboard()) map[14] = 'KeyN'; // D-pad left opens Survey Map on surface
        if (this.buildActive?.()) Object.assign(map, BUILD_MAP); // last, so it wins over tools and exo moves
        else if (adsHeld) {
          if (exoOut && this._prev[6]) {
            map[4] = 'KeyG'; // Hold aim first for Starcatch or a Resonance Grenade.
            map[13] = 'Digit6'; // Hold aim first to summon the Zephyr-9.
          }
          if (toolOut && c.blasterOut) {
            map[14] = 'BracketLeft'; // aim + D-pad left / right cycles fitted frames
            map[15] = 'BracketRight';
          }
        }
      } else if (c.mode === 'drive') {
        // A brake pull alone must be able to reverse. Both triggers together
        // still engage drift as does the dedicated ○ / B handbrake.
        if (c.padDrive.throttle > TRIGGER_PRESS) map[6] = 'KeyX';
      } else if (c.mode === 'eva') {
        map[14] = 'KeyV'; // D-pad left also toggles 1st / 3rd-person EVA camera (alongside R3)
      } else if (c.mode === 'fly' && this.shuttleAirborne?.()) {
        map[7] = 'Digit1';
        map[14] = 'Digit2'; // homing missiles
        map[13] = 'ShiftLeft'; // descend independently of the hover brake
        map[1] = 'KeyR';
        map[5] = 'KeyZ';
        map[10] = 'KeyL';
        map[2] = this.canInteract?.() ? 'KeyE' : 'KeyC';
        map[6] = 'KeyX';
        map[17] = 'KeyY';
        // Hold the brake first to open the Galaxy Map on pads without a touchpad.
        map[12] = this.profile !== 'playstation' && down[6] && this._prev[6] ? 'KeyY' : 'KeyB';
      }

      // Simultaneous L1 + R1 (LB + RB) outdoors or in space flight unleashes
      // the Exo-Suit Action Skill (on foot) or Starship Harmonic EMP Nova (orbit).
      if (!this.buildActive?.() && !adsHeld && down[4] && down[5] && (pressed(4) || pressed(5))
        && ((c.mode === 'walk' && exoOut) || (c.mode === 'fly' && this.shuttleAirborne?.()))) {
        this._key('keydown', 'Digit7');
        this._key('keyup', 'Digit7');
      }

      // Never turn an already-held button into a new action when changing
      // modes. Shared keys stay down until the last owning button lets go.
      const before = new Set(this._held.values());
      for (const [idx, code] of this._held) {
        if (!down[idx] || map[idx] !== code) {
          this._held.delete(idx);
        }
      }
      for (let i = 0; i < down.length; i++) {
        if (pressed(i) && map[i]) this._held.set(i, map[i]);
      }
      const after = new Set(this._held.values());
      for (const code of before) if (!after.has(code)) this._key('keyup', code);
      for (const code of after) if (!before.has(code)) this._key('keydown', code);
    }
    this._prev = down;
  }

  // One focus/adjust step per D-pad press, or per stick tilt past 0.6 with a
  // short repeat delay. Returns [dx, dy] in -1..1.
  _navDir(pressed, lx, ly) {
    const dpad = [pressed(14) ? -1 : pressed(15) ? 1 : 0, pressed(12) ? -1 : pressed(13) ? 1 : 0];
    if (dpad[0] || dpad[1]) {
      this._navCooldown = .22;
      return dpad;
    }
    if (this._navCooldown > 0) return [0, 0];
    const dir = Math.abs(ly) >= Math.abs(lx)
      ? [0, ly < -0.6 ? -1 : ly > 0.6 ? 1 : 0]
      : [lx < -0.6 ? -1 : lx > 0.6 ? 1 : 0, 0];
    if (dir[0] || dir[1]) this._navCooldown = .22;
    return dir;
  }

  _modal(pressed, lx, ly, ry, dt) {
    const root = document.querySelector('.codex-modal:not([hidden])');
    if (pressed(1) || pressed(9) || pressed(8) || (root?.id === 'mapModal' && pressed(17))) {
      this._key('keydown', 'Escape');
      this._key('keyup', 'Escape');
      return;
    }
    if (!root) return;
    if (root.id === 'mapModal') {
      if (this.ui?.mapMode === 'galaxy') {
        if (pressed(2) || pressed(6) || pressed(7)) {
          this.ui.handlers.onGalaxyStep?.(pressed(2) ? 0 : pressed(6) ? -1 : 1);
          return;
        }
        if (pressed(4) || pressed(5)) {
          this.ui.setMapMode?.('surface', { focusContent: true });
          return;
        }
      } else if (pressed(4) || pressed(5) || pressed(2)) {
        const canvas = root.querySelector('#mapCanvas');
        if (canvas) {
          const code = pressed(4) ? 'ArrowLeft' : pressed(5) ? 'ArrowRight' : 'Enter';
          canvas.focus();
          canvas.dispatchEvent(new KeyboardEvent('keydown', { code }));
        }
        return;
      }
    }
    if (root.id === 'packModal' && (pressed(4) || pressed(5))) {
      const tabs = focusables(root, '.pack-body button[data-pack-tab]');
      const i = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
      if (tabs.length) {
        const next = tabs[(i + (pressed(4) ? -1 : 1) + tabs.length) % tabs.length];
        next.click();
        const selected = root.querySelector?.('.pack-body button[data-pack-tab][aria-selected="true"]');
        const target = selected && selected.isConnected !== false ? selected : next;
        if (target && target.isConnected !== false && document.activeElement !== target) {
          target.focus?.({ preventScroll: true });
        }
      }
      return;
    }
    const [dx, dy] = this._navDir(pressed, lx, ly);
    // Avoid a style/layout query for every focusable control on idle frames.
    if (!dx && !dy && !ry && !ly && ![0, 2, 3, 4, 5].some(pressed)) return;
    const items = getOverlayFocusables(root, root.id);
    const current = () => (items.includes(document.activeElement) ? document.activeElement : null);
    const tab = current()?.classList.contains('codex-tab') ? current() : null;
    if (root.id === 'synthModal' && (dx || dy)) {
      // the actions are a short list; stepping off either end drops focus so
      // × / A goes back to playing pad 3
      const next = items.indexOf(current()) + (dx || dy);
      if (current() && (next < 0 || next >= items.length)) current().blur();
      else stepFocus(items, dx || dy);
    } else if (dx && tab) this._codexTab(dx, tab);
    else if (dx || dy) moveFocus(items, dx, dy);
    if (root.id === 'codexModal' && (pressed(4) || pressed(5))) this._codexTab(pressed(4) ? -1 : 1);
    // read focus after navigating, so × / A in the same frame acts on the new highlight
    const focused = current();
    const body = root.querySelector(SCROLLER);
    // Galaxy moved from the Hub into a dual-mode modal. Its visible pane owns
    // overflow in a bounded card; short viewports instead scroll the backdrop.
    const scroller = root.id === 'mapModal'
      ? findScroller(root, ['.map-pane:not([hidden]) .map-body', '.map-pane:not([hidden])'])
      : body && body.scrollHeight <= body.clientHeight ? root : body;
    const scroll = ry || (items.length ? 0 : ly);
    if (scroller && scroll) scroller.scrollTop += scroll * 900 * dt;

    if (root.id === 'synthModal') {
      // × / A on a focused action button activates it; otherwise every face
      // button plays its crystal pad.
      if (focused && pressed(0)) {
        focused.click();
        // calibration wants all five pads at once, so give × / A back to pad 3
        if (focused.id === 'synthCalibrateBtn') focused.blur();
      }
      SYNTH_PADS.forEach((b, i) => {
        if (pressed(b) && !(b === 0 && focused)) this._key('keydown', `Digit${i + 1}`);
      });
      return;
    }
    if (pressed(0)) {
      if (focused?.id === 'mapCanvas' || focused?.id === 'galaxyCanvas') focused.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter' }));
      else if (focused) activateControl(focused);
      else stepFocus(items, 1);
    }
  }

  // Switch Codex tab: from the focused tab for D-pad moves, from the active
  // one for the bumpers.
  _codexTab(dir, from = null) {
    const tabs = focusables(document, '.codex-tab');
    if (!tabs.length) return;
    const idx = tabs.findIndex((t) => (from ? t === from : t.classList.contains('active')));
    const next = tabs[(idx + dir + tabs.length) % tabs.length];
    next.click();
    next.focus({ preventScroll: true });
  }

  _panel(pressed, lx, ly, ry, dt) {
    const panel = this.ui?.panel;
    if (!panel) return;
    if (pressed(1) || pressed(9) || pressed(8)) {
      if (panel.contains(document.activeElement)) document.activeElement.blur();
      this.ui.togglePanel(false);
      return;
    }
    // Follow the new tab when switching pages, even if the old page is hidden.
    if (pressed(4) || pressed(5)) {
      this.ui.stepHubTab?.(pressed(4) ? -1 : 1);
      panel.querySelector?.('.hub-tab.active')?.focus?.();
      return;
    }
    if (ry) {
      const scroller = findScroller(panel, ['#hubBody', '.hub-shell']);
      if (scroller) scroller.scrollTop += ry * 900 * dt;
    }
    const [dx, dy] = this._navDir(pressed, lx, ly);
    if (!dx && !dy && !pressed(0)) return;
    const items = getOverlayFocusables(panel, 'panel');
    const current = () => (items.includes(document.activeElement) ? document.activeElement : null);
    if (dx && current() && adjustControl(current(), dx)) return;
    if ((dx || dy) && !this.ui.stepPilot?.(current(), dx, dy)) moveFocus(items, dx, dy);
    const focused = current();
    if (pressed(0)) {
      if (focused) activateControl(focused);
      else stepFocus(items, 1);
    }
  }

  _photoMode(down, pressed, lx, ly, rx, ry, dt) {
    const c = this.controls;
    if (!c || !this.ui) return;
    if (this._held.size || c.padDrive || c.ads) this._releaseAll();
    if (!down[0]) this._releasePhotoCapture();

    c.pad = lx || ly ? { x: lx, y: -ly } : null;
    if (rx || ry) {
      const gain = Math.min(1, Math.hypot(rx, ry)) * LOOK_PX_PER_SEC * dt;
      c._look(
        rx * gain,
        ry * gain * 0.8,
        c.mode === 'outside' ? 0.0042 : 0.0022,
      );
    }

    if (pressed(1)) {
      this._releasePhotoCapture();
      this.ui.togglePhotoMode(false);
      return;
    }

    this._navCooldown = Math.max(0, this._navCooldown - dt);
    const root = this.ui.photoCaptureStrip || document.querySelector('#photoCapture');
    const items = root ? focusables(root) : [];
    const current = () => (items.includes(document.activeElement) ? document.activeElement : null);

    const dy = pressed(12) ? -1 : pressed(13) ? 1 : 0;
    const dxEdge = pressed(14) ? -1 : pressed(15) ? 1 : 0;
    const active = current();
    const isRange = active?.tagName === 'INPUT' && active.type === 'range';
    const dxHold = !dxEdge && isRange && this._navCooldown === 0
      ? (down[14] ? -1 : down[15] ? 1 : 0) : 0;

    if (dy) {
      stepFocus(items, dy);
    } else if (dxEdge || dxHold) {
      const dx = dxEdge || dxHold;
      if (isRange) {
        const min = Number(active.min || 0), max = Number(active.max || 100);
        const step = Number(active.step);
        const span = step > 0 ? (max - min) / step : 0;
        const mult = span > 25 ? Math.max(1, Math.round(span / 20)) : 1;
        adjustControl(active, dx * mult);
        this._navCooldown = dxEdge ? 0.22 : 0.08;
      } else if (dxEdge && (!active || !adjustControl(active, dxEdge))) {
        stepFocus(items, dxEdge);
      }
    }

    const focused = current();
    if (pressed(0)) {
      if (focused) {
        activateControl(focused);
      } else {
        this._key('keydown', 'Enter');
        this._photoCaptureHeld = true;
      }
    }
  }
}
