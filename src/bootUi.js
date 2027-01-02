// Lightweight settings, loading-overlay, and fault-overlay helpers used by the
// title-first boot path without pulling in the full expedition HUD (src/ui.js).
import { MIX_LEVELS } from './soundscape.js';
import { trapFocus, releaseFocus } from './focusTrap.js';
import { storage } from './storage.js';

export const DEFAULTS = {
  mode: 'walk', stationMood: 'standard', weather: 'auto', dayCycle: false,
  thirdPerson: false, suitTheme: 'kestrel',
  shipClass: 'fighter', shipTheme: 'kestrel',
  exposure: 0, sun: 0.3,
  outline: 0.85, lineWeight: 1.2, steps: 3, halftone: 0.3, grain: 0.02, glow: 0.7, vignette: 0.22,
  volume: 0.6, ...MIX_LEVELS, music: true, muted: false,
  fov: 70, resolution: 1, fps: false, devTelemetry: false,
  sensitivity: 1, invertY: false, headBob: true, guide: true, minimap: 'recon',
  hudMode: 'full', hudInertia: true,
  deadzone: 0.16, vibration: true,
  shadows: true, meadow: 1,
};

const STORAGE_KEY = 'lilac-frontier-settings-v1';
export const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const freshSettings = () => ({ ...DEFAULTS, headBob: !prefersReducedMotion() });

const ENUMS = {
  mode: ['walk', 'cinematic', 'gaze'],
  stationMood: ['standard', 'amber', 'night'],
  weather: ['auto', 'clear', 'squall', 'storm'],
  hudMode: ['full', 'minimal', 'immersive'],
  suitTheme: ['kestrel', 'vanguard', 'solar', 'aurora', 'nomad'],
  shipClass: ['fighter', 'explorer', 'hauler'],
  shipTheme: ['kestrel', 'crimson', 'solar', 'cobalt', 'emerald'],
  minimap: ['recon', 'tactical', 'off'],
};

export const HUD_MODES = Object.freeze(['full', 'minimal', 'immersive']);

export function nextHudMode(mode) {
  const idx = HUD_MODES.indexOf(mode);
  return HUD_MODES[(idx >= 0 ? idx + 1 : 1) % HUD_MODES.length];
}

export function createHudInertiaState() {
  return { x: 0, y: 0, prevYaw: null, prevPitch: null };
}

// Damped visor turn inertia for peripheral HUD clusters, clamped to ±6 px X / ±4 px Y.
export function stepHudInertia(state, {
  enabled = true,
  reducedMotion = false,
  activeMode = false,
  yaw = 0,
  pitch = 0,
  strafe = 0,
  vertical = 0,
} = {}, dt = 0) {
  if (!state) return { x: 0, y: 0 };
  if (!enabled || reducedMotion) {
    state.x = 0;
    state.y = 0;
    state.prevYaw = Number.isFinite(yaw) ? yaw : null;
    state.prevPitch = Number.isFinite(pitch) ? pitch : null;
    return state;
  }
  const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
  let targetX = 0;
  let targetY = 0;
  if (activeMode && safeDt > 0 && Number.isFinite(yaw) && Number.isFinite(pitch)) {
    if (state.prevYaw !== null && state.prevPitch !== null) {
      let dYaw = yaw - state.prevYaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const dPitch = pitch - state.prevPitch;
      const yawRate = Math.max(-8, Math.min(8, dYaw / safeDt));
      const pitchRate = Math.max(-6, Math.min(6, dPitch / safeDt));
      const lat = Number.isFinite(strafe) ? Math.max(-15, Math.min(15, strafe)) : 0;
      const vert = Number.isFinite(vertical) ? Math.max(-15, Math.min(15, vertical)) : 0;
      targetX = Math.max(-6, Math.min(6, -yawRate * 1.45 - lat * 0.35));
      targetY = Math.max(-4, Math.min(4, pitchRate * 1.15 - vert * 0.2));
    }
    state.prevYaw = yaw;
    state.prevPitch = pitch;
  } else {
    state.prevYaw = Number.isFinite(yaw) ? yaw : null;
    state.prevPitch = Number.isFinite(pitch) ? pitch : null;
  }
  if (safeDt > 0) {
    const k = 1 - Math.exp(-12 * safeDt);
    state.x = Math.max(-6, Math.min(6, state.x + (targetX - state.x) * k));
    state.y = Math.max(-4, Math.min(4, state.y + (targetY - state.y) * k));
    if (targetX === 0 && Math.abs(state.x) < 0.02) state.x = 0;
    if (targetY === 0 && Math.abs(state.y) < 0.02) state.y = 0;
  }
  return state;
}

// Exertion & shield-stress pulse cadence in BPM (clamped to [58, 168]).
export function computeSuitPulseBpm({
  sprinting = false,
  jetting = false,
  sliding = false,
  sinceHit = 99,
  shieldFrac = 1,
  inCombat = false,
} = {}) {
  let bpm = 64;
  if (sprinting) bpm += 28;
  if (jetting) bpm += 38;
  if (sliding) bpm += 18;
  const frac = Number.isFinite(shieldFrac) ? Math.max(0, Math.min(1, shieldFrac)) : 1;
  if (frac < 0.15) bpm += 38;
  else if (frac < 0.35) bpm += 24;
  else if (frac < 0.7) bpm += 8;
  if (Number.isFinite(sinceHit) && sinceHit >= 0 && sinceHit < 3) {
    bpm += Math.round(26 * (1 - sinceHit / 3));
  }
  if (inCombat) bpm += 10;
  bpm = Math.round(Math.max(58, Math.min(168, bpm)));
  const zone = frac < 0.15 ? 'critical' : (bpm >= 102 || frac < 0.35) ? 'exertion' : 'normal';
  return { bpm, zone };
}
const RANGES = {
  exposure: [-2, 2], sun: [0, 1], outline: [0, 1], lineWeight: [0.5, 3],
  steps: [2, 5], halftone: [0, 1], grain: [0, 0.12], glow: [0, 1.5], vignette: [0, 0.6],
  volume: [0, 1], musicLevel: [0, 1], effectsLevel: [0, 1], ambienceLevel: [0, 1],
  fov: [50, 100], resolution: [0.5, 1], sensitivity: [0.3, 2.5], deadzone: [0.05, 0.35], meadow: [0, 1],
};

// Coerce one persisted value to something the renderer can safely consume;
// anything of the wrong type, off-enum or non-finite falls back to the default.
function sanitizeSetting(k, v) {
  const def = DEFAULTS[k];
  if (typeof v !== typeof def) return def;
  if (ENUMS[k]) return ENUMS[k].includes(v) ? v : def;
  if (typeof def === 'number') {
    if (!Number.isFinite(v)) return def;
    const [lo, hi] = RANGES[k] || [-Infinity, Infinity];
    const c = Math.min(hi, Math.max(lo, v));
    return k === 'steps' ? Math.round(c) : c;
  }
  return v;
}

export function loadSettings() {
  const res = storage.getJSON(STORAGE_KEY);
  if (!res.ok) return { ...DEFAULTS };
  if (res.raw === null || res.raw === '') return freshSettings();
  const parsed = res.value;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ...DEFAULTS };
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) if (k in parsed) out[k] = sanitizeSetting(k, parsed[k]);
  return out;
}

export function saveSettings(s) {
  storage.setJSON(STORAGE_KEY, s);
}

export function resetSettings() {
  // Clearing persisted settings is best effort. Reset the live session to fresh
  // defaults even if storage is readable but refuses removal.
  storage.removeItem(STORAGE_KEY);
  return freshSettings();
}

// Module-scoped so the fallback overlay (shown before UI exists) has working buttons;
// the flag keeps UI's constructor from binding them a second time.
let faultActionsBound = false;
let copyTimer = 0;
export function sanitizeDiagnosticText(value) {
  return String(value).replace(/(?:file:\/\/|https?:\/\/)[^\s"'<>]+/gi, (raw) => {
    const clean = raw.split(/[?#]/, 1)[0];
    if (/^file:\/\//i.test(clean)) {
      const path = clean.replace(/^file:\/\/[^/\\]*/i, '').replace(/\\/g, '/');
      const segments = path.split('/').filter(Boolean);
      const anchor = Math.max(segments.lastIndexOf('src'), segments.lastIndexOf('vendor'));
      const tail = anchor >= 0 ? segments.slice(anchor).join('/') : (segments.at(-1) || '');
      return `file://<local>${tail ? `/${tail}` : ''}`;
    }
    return clean.replace(/^(https?:\/\/)[^/\\]*@/i, '$1');
  });
}

export function bindFaultActions() {
  if (faultActionsBound || (typeof window !== 'undefined' && window.__solistationFaultActionsBound)) {
    faultActionsBound = true;
    return;
  }
  const byId = (id) => document.getElementById(id);
  const reload = byId('faultReload');
  const faultCopy = byId('faultCopy');
  if (!reload && !faultCopy) return;
  faultActionsBound = true;
  if (typeof window !== 'undefined') window.__solistationFaultActionsBound = true;
  reload?.addEventListener('click', () => location.reload());
  faultCopy?.addEventListener('click', () => {
    const pre = byId('faultDetail');
    const text = pre?.textContent || '';
    const flashBtn = (label) => {
      faultCopy.textContent = label;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { faultCopy.textContent = 'Copy details'; }, 2000);
    };
    const selectFallback = () => {
      if (!pre) return;
      const range = document.createRange();
      range.selectNodeContents(pre);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      flashBtn('Selected');
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => flashBtn('Copied'), selectFallback);
    } else {
      selectFallback();
    }
  });
}

export function showFaultOverlay(title, detail, message = 'Reload the page to try again.') {
  try {
    bindFaultActions();
    const byId = (id) => document.getElementById(id);
    const loading = byId('loading');
    if (loading) loading.hidden = true;
    for (const id of ['joystick', 'buildHud', 'encounterHud', 'minimapHud', 'camBtn', 'jumpBtn', 'downBtn', 'lampBtn', 'scanBtn', 'fireBtn', 'dashBtn', 'slamBtn', 'bikeBtn', 'buildBtn', 'fragBtn', 'frameBtn', 'ventBtn', 'driftBtn', 'missileBtn', 'swapWeaponBtn', 'rollBtn', 'visorBtn', 'actionBtn']) {
      const el = byId(id);
      if (el) el.hidden = true;
    }
    if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
    const titleEl = byId('faultTitle');
    if (titleEl) titleEl.textContent = title || 'Vibes encountered an error';
    const msgEl = byId('faultMessage');
    if (msgEl) msgEl.textContent = message || '';
    const detailEl = byId('faultDetail');
    if (detailEl) detailEl.textContent = detail || '';
    const copyBtn = byId('faultCopy');
    if (copyBtn) copyBtn.textContent = 'Copy details';
    const faultEl = byId('fault');
    if (faultEl) {
      faultEl.hidden = false;
      trapFocus(faultEl, { initial: byId('faultReload') });
    }
  } catch {
    /* never throw from fault path */
  }
}

export function clearFaultOverlay() {
  try {
    const faultEl = document.getElementById('fault');
    if (faultEl) {
      faultEl.hidden = true;
      releaseFocus(faultEl);
    }
  } catch {
    /* never throw from fault path */
  }
}

export function setLoadingProgress(p, text) {
  const bar = document.getElementById('loadingBar');
  if (bar) bar.style.width = `${Math.round(p * 100)}%`;
  const sub = document.getElementById('loadingText');
  if (text && sub) sub.textContent = text;
}

export function finishLoadingOverlay() {
  const el = document.getElementById('loading');
  if (!el || el.classList.contains('done')) return;
  el.classList.add('done');
  setTimeout(() => el.remove(), 800);
}

// Sky Run URL hash matcher (also exported from src/worldData.js for compatibility).
export const isSkyRouteHash = (hash) => /^#\/sky(?:\/([^/?#]*))?\/?$/.test(hash);

// Cryo vault & station interior bounds (re-exported by src/worldData.js) so
// pre-boot launch prediction stays decoupled from the full worldData module.
export const LIFT = { x: 0, z: 5, r: 1.5 };
export const VAULT = { x: LIFT.x, z: LIFT.z, r: 6.4, y: -8.2, h: 4.2 };
export const ROOM = { W: 18, D: 16, H: 5.2, T: 0.4 };
export const AIRLOCK = { x0: -8.6, x1: -6.8, h: 2.8, zIn: -8, zOut: -10.9, rampEnd: -18.9 };
export const DOOR = { z0: 1.0, z1: 3.4, h: 2.8, x: -9 };
export const HALL = { x0: -25.6, x1: -ROOM.W / 2, z0: DOOR.z0, z1: DOOR.z1, h: 3.0 };
export const POD = { R: 6.5, H: 5.0, N: 12, cx: HALL.x0 - 6.5 - 0.2, cz: (HALL.z0 + HALL.z1) / 2 };

export function isStationInteriorPosition(d) {
  if (!d || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.z)) return false;
  if (d.y < -0.7) return false;
  const hw = ROOM.W / 2;
  const hd = ROOM.D / 2;
  if (d.y < ROOM.H && d.x >= -hw + 0.45 && d.x <= hw - 0.45 && d.z >= -hd + 0.45 && d.z <= hd - 0.45) {
    return true;
  }
  if (d.y < HALL.h && d.x >= HALL.x0 - 0.8 && d.x <= -hw + 0.9 && d.z >= HALL.z0 + 0.4 && d.z <= HALL.z1 - 0.4) {
    return true;
  }
  const podR = POD.R - 0.55;
  if (d.y < POD.H && (d.x - POD.cx) ** 2 + (d.z - POD.cz) ** 2 <= podR * podR) {
    return true;
  }
  return false;
}

export function predictSavedPositionRealm(d, { aboardAt = 2000, vault = VAULT, controls = null } = {}) {
  if (!d) return null;
  if (d.y > aboardAt) return 'orbital';
  if (d.y < -4.6 && Math.hypot(d.x - vault.x, d.z - vault.z) < vault.r) return 'vault';
  if (typeof controls?.regionAt === 'function') {
    const reg = controls.regionAt(d.x, d.z, d.y);
    if (reg && (reg.zone === 'bay' || reg.zone === 'hallway' || reg.zone === 'pod')) return null;
    return 'exterior';
  }
  return isStationInteriorPosition(d) ? null : 'exterior';
}

export function predictLaunchPlan({
  action,
  introEnabled = true,
  hasTitleSummary = false,
  savedBase = false,
  savedPosition = null,
  settingsMode = 'walk',
  speedrun = false,
  firstEntry = true,
  introRunning = false,
  fadeActive = false,
  controls = null,
  aboardAt = 2000,
  vault = VAULT,
} = {}) {
  const plan = {
    expedition: true,
    surfaceWorld: true,
    baseBuild: Boolean(savedBase),
    exterior: false,
    orbital: false,
    vault: false,
    lastLight: action === 'operation',
  };
  if (action === 'operation' && !hasTitleSummary) {
    plan.exterior = true;
    return plan;
  }
  const kind = action === 'operation' ? 'continue' : action;
  if (kind === 'continue') {
    const restore = Boolean(firstEntry || introRunning);
    if (restore && settingsMode === 'walk') {
      const realm = predictSavedPositionRealm(savedPosition, { aboardAt, vault, controls });
      if (realm === 'orbital') plan.orbital = true;
      else if (realm === 'vault') plan.vault = true;
      else if (realm === 'exterior') plan.exterior = true;
    }
  } else if (!speedrun && !fadeActive && (introEnabled || kind === 'replay')) {
    plan.vault = true;
  }
  return plan;
}
