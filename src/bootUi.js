// Lightweight settings, loading-overlay, and fault-overlay helpers used by the
// title-first boot path without pulling in the full expedition HUD (src/ui.js).
import { MIX_LEVELS } from './soundscape.js';
import { trapFocus, releaseFocus } from './focusTrap.js';
import { storage } from './storage.js';

export const DEFAULTS = {
  mode: 'walk', stationMood: 'standard', weather: 'auto', dayCycle: false,
  thirdPerson: false, suitTheme: 'kestrel',
  shipClass: 'fighter', shipTheme: 'kestrel',
  pace: 3.4, exposure: 0, sun: 0.3,
  outline: 0.85, lineWeight: 1.2, steps: 3, halftone: 0.3, grain: 0.02, glow: 0.7, vignette: 0.22,
  volume: 0.6, ...MIX_LEVELS, music: true, muted: false,
  fov: 70, resolution: 1, fps: false, devTelemetry: false,
  sensitivity: 1, invertY: false, headBob: true, guide: true,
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
  suitTheme: ['kestrel', 'vanguard', 'solar', 'aurora', 'nomad'],
  shipClass: ['fighter', 'explorer', 'hauler'],
  shipTheme: ['kestrel', 'crimson', 'solar', 'cobalt', 'emerald'],
};
const RANGES = {
  pace: [1, 6], exposure: [-2, 2], sun: [0, 1], outline: [0, 1], lineWeight: [0.5, 3],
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
    for (const id of ['joystick', 'buildHud', 'encounterHud', 'camBtn', 'jumpBtn', 'downBtn', 'lampBtn', 'scanBtn', 'fireBtn', 'dashBtn', 'slamBtn', 'bikeBtn', 'buildBtn', 'fragBtn', 'frameBtn', 'ventBtn', 'driftBtn', 'missileBtn', 'swapWeaponBtn', 'rollBtn', 'visorBtn', 'actionBtn']) {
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
