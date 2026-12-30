import { CRYSTAL_TYPES, CREW_LOGS, MILESTONES, ZONE_TITLES } from './codex.js';
import { STAR_SYSTEMS } from './worldData.js';
import { SYNTH_CHANNELS } from './toys.js';
import { CIRCUIT_MEDALS } from './circuitMedal.js';
import { createTerminalLoader, renderOptionalStatus } from './optionalView.js';
import { getContextualNote } from './missions.js';
import { MIX_LEVELS } from './soundscape.js';
import { trapFocus, releaseFocus, keepFocus, syncScrollFade } from './focusTrap.js';
import { isTouch, keyText, padText } from './touchText.js';
import { BLASTER_DAMAGE, JET_BURN_SECONDS, UPGRADES } from './inventory.js';
import { CACHES } from './gearSites.js';
import { BUILD_GLYPHS, PAD_GLYPHS, padPromptKey } from './gamepad.js';
import { SUIT_PRESETS, SUIT_PRESET_IDS } from './player.js';
import { SHIP_CLASSES, SHIP_CLASS_IDS, SHIP_THEMES, SHIP_THEME_IDS, SHIP_STAT_META, getShipClass } from './ships.js';
import { SKILL_BRANCHES, SKILLS, computePilotProgress, skillState, computeSkillMods } from './skills.js';
import {
  INPUT_MODES,
  MENU_LABELS,
  getHelpControlRows,
  getHubControlCards,
  getInitialHint,
  getGalaxyHint,
  getSurveyMapAriaLabel,
  getSurveyMapNavigationHint,
} from './controlsRegistry.js';
import { storage } from './storage.js';
import { HudNotificationCoordinator, HINT_FADE_WALK_SEC, HINT_FADE_OTHER_SEC } from './notifications.js';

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

export const VISUAL_PRESET_KEYS = ['outline', 'lineWeight', 'steps', 'halftone', 'glow', 'vignette', 'grain'];
export const VISUAL_PRESETS = {
  'classic-cel': {
    label: 'Classic Cel',
    values: { outline: 0.85, lineWeight: 1.2, steps: 3, halftone: 0.3, glow: 0.7, vignette: 0.22, grain: 0.02 },
  },
  'crisp-ink': {
    label: 'Crisp Ink',
    values: { outline: 1, lineWeight: 1.8, steps: 2, halftone: 0.45, glow: 0.35, vignette: 0.18, grain: 0.01 },
  },
  'soft-atmospheric': {
    label: 'Soft Atmospheric',
    values: { outline: 0.4, lineWeight: 0.8, steps: 5, halftone: 0.05, glow: 1.15, vignette: 0.28, grain: 0.03 },
  },
  'high-contrast': {
    label: 'High Contrast',
    values: { outline: 1, lineWeight: 2.2, steps: 2, halftone: 0.65, glow: 0.95, vignette: 0.42, grain: 0.045 },
  },
};

export function detectVisualPreset(s) {
  if (!s) return 'custom';
  for (const [id, preset] of Object.entries(VISUAL_PRESETS)) {
    const matches = VISUAL_PRESET_KEYS.every((k) => Math.abs((s[k] ?? DEFAULTS[k]) - preset.values[k]) < 1e-4);
    if (matches) return id;
  }
  return 'custom';
}
const percent = (v) => Math.round(v * 100) + '%';
const FORMAT = {
  pace: (v) => v.toFixed(1), exposure: (v) => v.toFixed(2), sun: (v) => v.toFixed(2),
  outline: (v) => v.toFixed(2), lineWeight: (v) => v.toFixed(1), steps: (v) => String(v),
  halftone: (v) => v.toFixed(2), grain: (v) => v.toFixed(3), volume: percent,
  musicLevel: percent, effectsLevel: percent, ambienceLevel: percent,
  glow: (v) => v.toFixed(2), vignette: (v) => v.toFixed(2), sensitivity: (v) => v.toFixed(2),
  deadzone: (v) => v.toFixed(2),
  meadow: (v) => v.toFixed(2),
  fov: (v) => String(Math.round(v)), resolution: (v) => v.toFixed(2),
};
const STORAGE_KEY = 'lilac-frontier-settings-v1';
const HOME_SYSTEM_NAME = STAR_SYSTEMS.find((s) => s.id === 'solis-iv')?.name || 'Solis-IV (Serath)';
const LAST_LIGHT_SIGNAL_COUNT = 5;

export function getTaskPinId(task) {
  return task?.guide?.waypoint || task?.guide?.actions?.find((a) => a.pin)?.pin || null;
}

export function resolveActiveMission(missionState, op = null, survey = null) {
  if (survey) {
    const count = survey.count ?? 0;
    const total = survey.total ?? 0;
    const pct = total > 0 ? (100 * count) / total : 0;
    return {
      mode: 'survey',
      badge: `FIRST CHOIR ${count}/${total}`,
      kicker: `FIRST CHOIR  /  ${count} OF ${total}`,
      title: survey.name || 'First Choir Survey',
      objective: survey.objective || '',
      progressPct: pct,
      trackerSummary: `FIRST CHOIR · ${(survey.name || 'SURVEY').toUpperCase()} (${count}/${total})`,
      trackingSignal: false,
      finaleReady: false,
      allDone: false,
      helpContext: { mode: 'survey', survey, op: null },
    };
  }
  if (op?.tracking) {
    const receivedCount = op.received?.length ?? 0;
    const next = op.next || {};
    const title = next.title || 'Last Light';
    return {
      mode: 'lastLight',
      badge: `LAST LIGHT ${receivedCount}/${LAST_LIGHT_SIGNAL_COUNT}`,
      kicker: `LAST LIGHT  /  ${receivedCount} OF ${LAST_LIGHT_SIGNAL_COUNT}`,
      title,
      objective: next.objective || '',
      hint: next.hint || '',
      place: next.place || '',
      receivedCount,
      totalSignals: LAST_LIGHT_SIGNAL_COUNT,
      progressPct: receivedCount * 20,
      trackerSummary: `LAST LIGHT · ${title.toUpperCase()} (${receivedCount}/${LAST_LIGHT_SIGNAL_COUNT})`,
      trackingSignal: true,
      finaleReady: false,
      allDone: false,
      helpContext: { mode: 'lastLight', survey: null, op },
    };
  }
  if (!missionState) return null;
  const ch = missionState.active;
  const badge = missionState.allDone
    ? '★ COMPLETE'
    : missionState.finaleReady
      ? '★ FINALE READY'
      : `CH ${ch.num}/${missionState.totalChapters}`;
  const kicker = missionState.allDone
    ? 'EXPEDITION COMPLETE'
    : missionState.finaleReady
      ? 'FINAL OBJECTIVE · BRIDGE'
      : `CHAPTER ${ch.num} OF ${missionState.totalChapters}`;
  const title = missionState.allDone ? 'Serath Aurora Awake' : ch.title;
  const progressPct = missionState.allDone
    ? 100
    : Math.round(((missionState.completedCount + ch.doneCount / Math.max(1, ch.totalCount)) / missionState.totalChapters) * 100);
  const trackerSummary = missionState.allDone
    ? 'EXPEDITION COMPLETE · SERATH AURORA AWAKE'
    : missionState.finaleReady
      ? `FINAL OBJECTIVE · ${ch.title.toUpperCase()}`
      : `CHAPTER ${ch.num} OF ${missionState.totalChapters} · ${ch.title.toUpperCase()}`;
  return {
    mode: 'campaign',
    badge,
    kicker,
    title,
    progressPct,
    trackerSummary,
    trackingSignal: false,
    finaleReady: Boolean(missionState.finaleReady),
    allDone: Boolean(missionState.allDone),
    helpContext: { mode: 'campaign', survey: null, op: null },
  };
}
const AUDIO_INPUT_KEYS = ['volume', 'effectsLevel', 'ambienceLevel', 'musicLevel', 'music', 'muted'];

const ZONE_GO_MAP = {
  bay: 'bay',
  hallway: 'hall',
  pod: 'pod',
  miningCamp: 'camp',
  cabin: 'ship',
  cockpit: 'fly',
  concourse: 'starship',
  bridge: 'bridge',
  engineering: 'engineering',
  hydroponics: 'hydroponics',
  flightDeck: 'flightDeck',
};

const ZONE_GROUPS = [
  {
    title: 'Kestrel Outpost & Serath Frontier',
    ids: ['bay', 'cryo', 'hallway', 'pod', 'airlock', 'outdoors', 'miningCamp', 'cabin', 'cockpit', 'space'],
  },
  {
    title: 'Shearwater KSO-1 · Deck 01 (Habitation & Bridge)',
    ids: ['concourse', 'spineAft', 'spineFore', 'wardroom', 'surveyLab', 'medbay', 'stairwell', 'quarters', 'cabin1', 'cabin2', 'cabin3', 'cabin4', 'bridge'],
  },
  {
    title: 'Shearwater KSO-1 · Deck 02 (Operations & Engineering)',
    ids: ['stairLower', 'lowerSpine', 'cargoHold', 'hydroponics', 'evaBay', 'eva', 'hangar', 'engineering', 'flightDeck'],
  },
];

const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const freshSettings = () => ({ ...DEFAULTS, headBob: !prefersReducedMotion() });

// Arrow keys, Home and End move focus and activate tabs in either dialog.
function bindTabs(strip, selector, activate) {
  if (!strip) return;
  const tabs = [...strip.querySelectorAll(selector)];
  for (const tab of tabs) tab.addEventListener('click', () => activate(tab));
  strip.addEventListener('keydown', (e) => {
    const index = tabs.indexOf(e.target);
    if (index < 0) return;
    let next;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else return;
    e.preventDefault();
    activate(tabs[next]);
    tabs[next].focus();
  });
}

function setPressed(button, pressed) {
  button?.classList.toggle('active', pressed);
  button?.setAttribute('aria-pressed', String(pressed));
}

const ENUMS = {
  mode: ['walk', 'cinematic', 'gaze'],
  stationMood: ['standard', 'amber', 'night'],
  weather: ['auto', 'clear', 'squall', 'storm'],
  suitTheme: SUIT_PRESET_IDS,
  shipClass: SHIP_CLASS_IDS,
  shipTheme: SHIP_THEME_IDS,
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
function bindFaultActions() {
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
    for (const id of ['joystick', 'camBtn', 'jumpBtn', 'downBtn', 'lampBtn', 'scanBtn', 'fireBtn', 'dashBtn', 'slamBtn', 'bikeBtn', 'buildBtn', 'fragBtn', 'frameBtn', 'ventBtn', 'driftBtn', 'missileBtn', 'swapWeaponBtn', 'rollBtn', 'visorBtn', 'actionBtn']) {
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

function syncTabStripScroll({ root, tabs, tabSelector, prevBtn, nextBtn, track, thumb, fallbackFocus }) {
  if (!tabs || !root || root.hidden) return;
  const maxScroll = Math.max(0, tabs.scrollWidth - tabs.clientWidth);
  const canLeft = maxScroll > 2 && tabs.scrollLeft > 2;
  const canRight = maxScroll > 2 && tabs.scrollLeft < maxScroll - 2;
  tabs.classList.toggle('fade-left', canLeft);
  tabs.classList.toggle('fade-right', canRight);
  if (prevBtn && canLeft) prevBtn.hidden = false;
  if (nextBtn && canRight) nextBtn.hidden = false;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const hidingPrev = Boolean(prevBtn && !canLeft && (active === prevBtn || prevBtn.contains?.(active)));
  const hidingNext = Boolean(nextBtn && !canRight && (active === nextBtn || nextBtn.contains?.(active)));
  if (hidingPrev || hidingNext) {
    const isTabVisible = (tab) => {
      if (!tab || tab.hidden || tab.disabled) return false;
      if (typeof tabs.getBoundingClientRect !== 'function' || typeof tab.getBoundingClientRect !== 'function') {
        return false;
      }
      const tabsRect = tabs.getBoundingClientRect();
      const tabRect = tab.getBoundingClientRect();
      if (tabsRect.width <= 0 || tabsRect.height <= 0 || tabRect.width <= 0 || tabRect.height <= 0) return false;
      if (tabRect.left < tabsRect.left - 1 || tabRect.right > tabsRect.right + 1) return false;
      if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerHeight > 0) {
        return tabRect.left >= 0 && tabRect.right <= window.innerWidth
          && tabRect.top >= 0 && tabRect.bottom <= window.innerHeight;
      }
      return true;
    };
    const selectedTab = tabs.querySelector(`${tabSelector}[aria-selected="true"]`) || tabs.querySelector(`${tabSelector}.active`);
    const opposite = hidingPrev
      ? (canRight && nextBtn && !nextBtn.hidden && !nextBtn.disabled ? nextBtn : null)
      : (canLeft && prevBtn && !prevBtn.hidden && !prevBtn.disabled ? prevBtn : null);
    const target = (isTabVisible(selectedTab) ? selectedTab : null)
      || opposite
      || Array.from(tabs.querySelectorAll?.(tabSelector) || []).find(isTabVisible)
      || fallbackFocus
      || root;
    target?.focus?.({ preventScroll: true });
  }
  if (prevBtn && !canLeft) prevBtn.hidden = true;
  if (nextBtn && !canRight) nextBtn.hidden = true;
  if (track) track.hidden = maxScroll <= 2;
  if (thumb && maxScroll > 2 && tabs.scrollWidth > 0) {
    const thumbPct = Math.max(18, Math.min(100, (tabs.clientWidth / tabs.scrollWidth) * 100));
    const posPct = (tabs.scrollLeft / maxScroll) * (100 - thumbPct);
    thumb.style.width = `${thumbPct.toFixed(1)}%`;
    thumb.style.left = `${posPct.toFixed(1)}%`;
  }
}

function stepTabStripScroll({ root, tabs, dir, onSync }) {
  if (!tabs || !root || root.hidden) return;
  const maxScroll = Math.max(0, tabs.scrollWidth - tabs.clientWidth);
  if (maxScroll <= 2) return;
  const delta = Math.max(120, Math.round(tabs.clientWidth * 0.65)) * dir;
  const left = Math.max(0, Math.min(maxScroll, tabs.scrollLeft + delta));
  if (prefersReducedMotion() || typeof tabs.scrollTo !== 'function') {
    tabs.scrollLeft = left;
  } else {
    tabs.scrollTo({ left, behavior: 'smooth' });
  }
  onSync();
}

function scrollActiveTabIntoView({ root, tabs, activeTab, instant = false, onSync }) {
  if (!root || root.hidden || !activeTab || !tabs) return;
  // Stepper visibility can resize the strip after alignment.
  for (let pass = 0; pass < 2; pass++) {
    const width = tabs.clientWidth;
    const maxScroll = tabs.scrollWidth - width;
    if (maxScroll > 1 && typeof tabs.getBoundingClientRect === 'function' && typeof activeTab.getBoundingClientRect === 'function') {
      const tabsRect = tabs.getBoundingClientRect();
      const btnRect = activeTab.getBoundingClientRect();
      const target = tabs.scrollLeft + (btnRect.left - tabsRect.left) - (tabsRect.width - btnRect.width) / 2;
      const left = Math.max(0, Math.min(maxScroll, target));
      if (instant || prefersReducedMotion() || typeof tabs.scrollTo !== 'function') {
        tabs.scrollLeft = left;
      } else {
        tabs.scrollTo({ left, behavior: 'smooth' });
      }
    }
    onSync();
    if (tabs.clientWidth === width) break;
  }
}

// Markers are anchored 12px below their top edge. Try their projected
// bearing first. At a fixed x the nearest free y must either be the original
// one or sit against the edge of a HUD element or a higher-priority marker.
const MARKER_Y = 12;
const MARKER_GAP = 8;
function fitMarker(x, y, half, height, bounds, blocked) {
  const left = bounds.left + half, right = bounds.right - half;
  const top = bounds.top + MARKER_Y, bottom = bounds.bottom - height + MARKER_Y;
  if (left > right || top > bottom) return null;
  const aimX = Math.max(left, Math.min(right, x)), aimY = Math.max(top, Math.min(bottom, y));
  let best = null, distance = Infinity;
  function column(cx) {
    const dx = Math.abs(cx - aimX);
    if (cx < left || cx > right || dx >= distance) return;
    let up = aimY, down = aimY, moved;
    // Jump past whole overlapping intervals. Each pass either finds a gap
    // or passes at least one more obstacle, even with a stack of notices.
    do {
      moved = false;
      for (const r of blocked) {
        if (cx + half <= r.left - MARKER_GAP || cx - half >= r.right + MARKER_GAP) continue;
        const above = r.top - MARKER_GAP - height + MARKER_Y, below = r.bottom + MARKER_GAP + MARKER_Y;
        if (up > above && up < below) { up = above; moved = true; }
        if (down > above && down < below) { down = below; moved = true; }
      }
    } while (moved && (up >= top || down <= bottom));
    const cy = up >= top && (down > bottom || aimY - up <= down - aimY) ? up : down;
    const cost = dx + Math.abs(cy - aimY);
    if (cy <= bottom && cost < distance) {
      best = { x: cx, y: cy, half, height };
      distance = cost;
    }
  }
  column(aimX);
  if (distance > 0) {
    for (const r of blocked) {
      column(r.left - MARKER_GAP - half);
      column(r.right + MARKER_GAP + half);
    }
  }
  return best;
}

export class UI {
  constructor(settings, handlers) {
    this.settings = settings;
    this.handlers = handlers;
    this._loadReceiver = createTerminalLoader(async () => {
      const { renderReceiver } = await import('./receiver.js');
      return typeof renderReceiver === 'function' ? renderReceiver : null;
    }, 'Last Light receiver');
    this._receiverFn = null;
    this._receiverUnavailable = false;
    this._receiverRenderPromise = null;
    this.$ = (id) => document.getElementById(id);
    this.panel = this.$('panel');
    this.hubBtn = this.$('hubBtn');
    this._availableSkillPoints = 0;
    this.hint = this.$('hint');
    this.statusEl = this.$('status');
    this.keysBox = this.$('keys');
    this.fpsBox = this.$('fpsBox');
    this.joystick = this.$('joystick');
    this.loading = this.$('loading');
    this.transitionOverlay = this.$('transitionOverlay');
    this.transitionLabel = this.$('transitionLabel');
    this.transitionSub = this.$('transitionSub');
    this._galaxyWarpBusy = false;
    this.faultEl = this.$('fault');
    this.reticle = this.$('reticle');
    this.interactPrompt = this.$('interactPrompt');
    this.promptKey = this.$('promptKey');
    this.promptText = this.$('promptText');
    this.zoneTag = this.$('zoneTag');
    this.zoneBanner = this.$('zoneBanner');
    this.zoneBannerTitle = this.$('zoneBannerTitle');
    this.zoneBannerSub = this.$('zoneBannerSub');
    this.compass = this.$('compass');
    this.compassTrack = this.$('compassTrack');
    this.toast = this.$('toast');
    this.toastKicker = this.$('toastKicker');
    this.toastBody = this.$('toastBody');
    this.toastDismiss = this.$('toastDismiss');

    this.codexModal = this.$('codexModal');
    this.codexBadge = this.$('codexBadge');
    this.codexRankBadge = this.$('codexRankBadge');
    this.codexStats = this.$('codexStats');
    this.codexBody = this.$('codexBody');
    this.codexTab = 'missions';

    this.missionCard = this.$('missionCard');
    this.missionBtn = this.$('missionBtn');
    this.missionBadge = this.$('missionBadge');
    this.mcKicker = this.$('mcKicker');
    this.mcTitle = this.$('mcTitle');
    this.mcBarFill = this.$('mcBarFill');
    this.mcTasks = this.$('mcTasks');

    this.synthModal = this.$('synthModal');
    this.synthWave = this.$('synthWave');
    this.synthStatus = this.$('synthStatus');
    this.synthPads = this.$('synthPads');

    this.finaleModal = this.$('finaleModal');
    this.finaleRankBox = this.$('finaleRankBox');
    this.finaleStats = this.$('finaleStats');

    this.helpModal = this.$('helpModal');
    this.mapModal = this.$('mapModal');
    this.packModal = this.$('packModal');
    this.jetGauge = this.$('jetGauge');
    this.exoGauge = this.$('exoGauge');
    this.weatherPill = this.$('weatherPill');
    this.exoDashWrap = this.exoGauge?.querySelector('.eg-dash') ?? null;
    this.exoDashFill = this.$('exoDashFill');
    this.exoDashLabel = this.$('exoDashLabel');
    this.exoState = this.$('exoState');
    this.exoFlow = this.$('exoFlow');
    this.roverGauge = this.$('roverGauge');
    this.roverBoostWrap = this.roverGauge?.querySelector('.rg-boost') ?? null;
    this.roverBoostFill = this.$('roverBoostFill');
    this.roverDriftWrap = this.$('roverDriftWrap');
    this.roverDriftFill = this.$('roverDriftFill');
    this.flightGauge = this.$('flightGauge');
    this.flightBoostWrap = this.flightGauge?.querySelector('.fg-boost') ?? null;
    this.flightBoostFill = this.$('flightBoostFill');
    this.flightShieldWrap = this.$('flightShieldWrap');
    this.flightShieldLabel = this.flightShieldWrap?.querySelector('b') ?? null;
    this.flightShieldFill = this.$('flightShieldFill');
    this.flightSpeed = this.$('flightSpeed');
    this.flightAlt = this.$('flightAlt');
    this.flightRegime = this.$('flightRegime');
    this.flightWeapon = this.$('flightWeapon');
    this.flightTarget = this.$('flightTarget');
    this.cockpitHud = this.$('cockpitHud');
    this.ckHorizon = this.$('ckHorizon');
    this.flightLock = this.$('flightLock');
    this.flightLockTag = this.$('flightLockTag');
    this.styleFeed = this.$('styleFeed');
    this.helpBody = this.$('helpBody');
    this._helpTaskId = null;

    this.padPrompts = false;
    this.padProfile = 'xbox';
    this.photoMode = false;
    this.photoFilter = 0;
    this.photoCount = this.$('photoCount');
    this.photoStatus = this.$('photoStatus');
    this.photoCaptureStrip = this.$('photoCapture');
    this.photoFilterBtn = this.$('photoFilterBtn');
    this.photoSunInput = this.$('photoSun');
    this.photoFovInput = this.$('photoFov');
    if (this.photoCaptureStrip) this.photoCaptureStrip.setAttribute('aria-hidden', 'true');
    for (const id of ['photoCaptureBtn', 'photoExitBtn', 'photoFilterBtn', 'photoSun', 'photoFov']) {
      const el = this.$(id);
      if (el) el.tabIndex = -1;
    }
    this.notifications = new HudNotificationCoordinator({
      zoneTag: this.zoneTag,
      zoneBanner: this.zoneBanner,
      zoneBannerTitle: this.zoneBannerTitle,
      zoneBannerSub: this.zoneBannerSub,
      toast: this.toast,
      toastKicker: this.toastKicker,
      toastBody: this.toastBody,
      styleFeed: this.styleFeed,
      hint: this.hint,
      statusEl: this.statusEl,
      photoStatus: this.photoStatus,
      words: (t) => this.words(t),
      isPhotoMode: () => this.photoMode,
      onHintExpire: () => this.handlers.onHintExpire?.(),
    });
    this.toastDismiss?.addEventListener?.('pointerdown', (e) => e.stopPropagation());
    this.toastDismiss?.addEventListener?.('click', (e) => {
      e.stopPropagation();
      if (e.detail > 0) e.currentTarget.blur?.();
      this.dismissToast();
    });
    this._synthRef = null;
    this._synthPhase = 0;
    this._lastCodexArgs = null;
    this.audioUnavailable = false;
    this.audioMixCard = this.$('audioMixCard');
    this.audioUnavailableNote = this.$('audioUnavailableNote');

    this.inputs = {};
    for (const key of Object.keys(DEFAULTS)) {
      const el = this.$(key);
      if (!el) continue;
      this.inputs[key] = el;
      el.addEventListener('input', () => {
        if (el.disabled) return;
        const v = el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' ? el.value : parseFloat(el.value);
        this.settings[key] = v;
        this._refreshOutput(key);
        if (VISUAL_PRESET_KEYS.includes(key)) this._syncVisualPreset();
        handlers.onChange(key, v);
      });
    }
    this.visualPresetGrid = this.$('visualPresetGrid');
    this.visualPresetCustom = this.$('visualPresetCustom');
    this.visualPresetButtons = [...(this.visualPresetGrid?.querySelectorAll('[data-visual-preset]') ?? [])];
    for (const btn of this.visualPresetButtons) {
      btn.addEventListener('click', () => {
        const preset = VISUAL_PRESETS[btn.dataset.visualPreset];
        if (!preset) return;
        for (const key of VISUAL_PRESET_KEYS) {
          const val = preset.values[key];
          this.settings[key] = val;
          const input = this.inputs[key];
          if (input) input.value = String(val);
          this._refreshOutput(key);
          handlers.onChange(key, val);
        }
        this._syncVisualPreset();
      });
    }

    // Pointer clicks (detail > 0) must not strand focus on a HUD button, or
    // Space would re-click it instead of jumping. Keyboard activation keeps focus.
    const bindClick = (id, fn) => this.$(id)?.addEventListener('click', (e) => {
      if (e.detail > 0) e.currentTarget.blur();
      fn(e);
    });
    const bindTravel = (id, dest) => bindClick(id, () => {
      if (this.panel && !this.panel.hidden) this.togglePanel(false);
      handlers.onGo(dest);
    });
    bindTravel('enterHall', 'hall');
    bindTravel('enterPod', 'pod');
    bindTravel('boardShip', 'ship');
    bindTravel('driveRover', 'rover');
    bindTravel('transitShip', 'starship');
    bindTravel('flyShip', 'fly');
    bindTravel('hangarFlyBtn', 'fly');
    bindTravel('hangarBoardBtn', 'ship');
    bindTravel('goCamp', 'camp');
    bindTravel('goBridge', 'bridge');
    bindTravel('goEngineering', 'engineering');
    bindTravel('goHydro', 'hydroponics');
    bindTravel('goHangar', 'flightDeck');
    bindClick('resetPos', () => {
      if (this.panel && !this.panel.hidden) this.togglePanel(false);
      handlers.onResetPos?.();
    });
    this.outsideBtn = this.$('outsideView');
    this.outsideHint = this.$('outsideViewHint');
    this._outsideState = null;
    this.skillFeedback = this.$('skillFeedback');
    this._skillRejectTimer = null;
    this.outsideBtn?.addEventListener('click', (e) => {
      if (e.detail > 0) this.outsideBtn.blur();
      handlers.onOutside?.();
    });

    this.missionBtn?.setAttribute('aria-expanded', String(!!this.missionCard && !this.missionCard.hidden));
    bindClick('missionBtn', () => this.toggleMissionCard());
    bindClick('mcCollapse', () => this.toggleMissionCard(false));
    bindClick('mcHelp', () => this.toggleHelp(true));
    bindClick('mcReceiver', () => this.openReceiver());
    bindClick('mcOpenCodex', () => { this.setCodexTab('missions'); this.toggleCodex(true); });
    bindClick('openHelpPanel', () => this.toggleHelp(true));
    bindClick('helpClose', () => this.toggleHelp(false));
    this.helpModal?.addEventListener('click', (e) => {
      if (e.target === this.helpModal) this.toggleHelp(false);
    });
    bindClick('mapBtn', () => this.toggleMap());
    bindClick('mapClose', () => this.toggleMap(false));
    this.mapModal?.addEventListener('click', (e) => { if (e.target === this.mapModal) this.toggleMap(false); });
    bindClick('packBtn', () => this.togglePack());
    bindClick('packClose', () => this.togglePack(false));
    bindClick('openPackPanel', () => this.togglePack(true));
    this.packModal?.addEventListener('click', (e) => { if (e.target === this.packModal) this.togglePack(false); });
    bindClick('openSynthPanel', () => this.toggleSynth(true));
    bindClick('synthClose', () => this.toggleSynth(false));
    bindClick('synthCalibrateBtn', () => {
      this._clearSynthChord();
      this._synthRef?.startCalibration();
    });
    bindClick('synthChordBtn', () => {
      const synth = this._synthRef;
      if (!synth || this.synthModal?.hidden || ['playing', 'listening'].includes(synth.mode)) return;
      this._clearSynthChord();
      this._chordTimers = [0, 2, 4].map((idx, i) => setTimeout(() => synth.pressPad(idx), i * 110));
    });
    this.synthModal?.addEventListener('click', (e) => {
      if (e.target === this.synthModal) this.toggleSynth(false);
    });

    bindClick('codexBtn', () => this.toggleCodex());
    bindClick('openCodexPanel', () => this.toggleCodex(true));
    bindClick('codexClose', () => this.toggleCodex(false));
    // Page the focused Codex body directly. Native animated keyboard scrolling
    // can stall behind expensive WebGL frames; keep a little reading overlap.
    // Leave child controls, shortcuts, and non-scrolling (short viewport) bodies alone.
    this.codexBody?.addEventListener('keydown', (e) => {
      const body = this.codexBody;
      if (e.target !== body || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const dir = e.key === 'PageDown' ? 1 : e.key === 'PageUp' ? -1 : 0;
      if (!dir || body.scrollHeight <= body.clientHeight) return;
      e.preventDefault();
      body.scrollTop += dir * Math.max(1, body.clientHeight - 40);
    });
    this.$('photoExitBtn')?.addEventListener('click', () => this.togglePhotoMode(false));
    bindClick('photoFilterBtn', () => {
      this.photoFilter = (this.photoFilter + 1) % 4;
      const names = ['STANDARD', 'NOIR INK', 'VIOLET DREAM', 'AMBER DUSK'];
      this.photoFilterBtn.textContent = `FILTER: ${names[this.photoFilter]}`;
      this.handlers.onPhotoStudio?.('filter', this.photoFilter);
    });
    this.photoSunInput?.addEventListener('input', () => {
      this.handlers.onPhotoStudio?.('sun', parseFloat(this.photoSunInput.value));
    });
    this.photoFovInput?.addEventListener('input', () => {
      this.handlers.onPhotoStudio?.('fov', parseFloat(this.photoFovInput.value));
    });
    bindClick('photoCaptureBtn', () => {
      this.handlers.onCapture?.();
    });
    this.codexModal?.addEventListener('click', (e) => {
      if (e.target === this.codexModal) this.toggleCodex(false);
    });
    bindTabs(document.querySelector('.codex-tabs'), '.codex-tab',
      (btn) => this.setCodexTab(btn.dataset.tab));

    bindClick('finaleContinue', () => this.toggleFinale(false));
    bindClick('finaleReplay', () => handlers.onReplayFinale?.());
    bindClick('finaleCodex', () => { this.toggleFinale(false); this.setCodexTab('missions'); this.toggleCodex(true); });
    this.finaleModal?.addEventListener('click', (e) => {
      if (e.target === this.finaleModal) this.toggleFinale(false);
    });

    this._buildSynthPads();

    this.hud = this.$('hud');
    // resetPos is bound above with auto-close Command Hub.
    const resetAllBtn = this.$('resetAll');
    const disarmResetAll = () => {
      if (!resetAllBtn || !this._confirmResetAll) return;
      this._confirmResetAll = false;
      resetAllBtn.textContent = this._resetAllLabel;
      resetAllBtn.classList.remove('danger');
    };
    this._disarmResetAll = disarmResetAll;
    if (resetAllBtn) this._resetAllLabel = resetAllBtn.textContent;
    resetAllBtn?.addEventListener('blur', disarmResetAll);
    resetAllBtn?.addEventListener('click', () => {
      if (!this._confirmResetAll) {
        this._confirmResetAll = true;
        resetAllBtn.textContent = 'Erase all progress, settings & Sky Run records?';
        resetAllBtn.classList.add('danger');
        return;
      }
      disarmResetAll();
      handlers.onResetAll();
    });
    bindClick('resetSettings', () => {
      disarmResetAll();
      handlers.onResetSettings?.();
    });
    bindClick('hubBtn', () => {
      if (!this.panel.hidden) {
        this.togglePanel(false);
      } else {
        const targetTab = this._availableSkillPoints > 0 ? 'skills' : (this.hubTab || 'skills');
        this.openHub(targetTab);
      }
    });
    this.$('galViewSystem')?.addEventListener('click', () => this.handlers.onGalaxyView?.('system'));
    this.$('galViewGalaxy')?.addEventListener('click', () => this.handlers.onGalaxyView?.('galaxy'));
    this.$('galZoomIn')?.addEventListener('click', () => this.handlers.onGalaxyCam?.('zoomIn'));
    this.$('galZoomOut')?.addEventListener('click', () => this.handlers.onGalaxyCam?.('zoomOut'));
    this.$('galCamReset')?.addEventListener('click', () => this.handlers.onGalaxyCam?.('reset'));
    this.panel?.querySelectorAll('[data-gal-filter]').forEach((btn) => {
      btn.addEventListener('click', () => this.handlers.onGalaxyFilter?.(btn.dataset.galFilter));
    });
    this.hubTab = 'skills';
    this.panel?.addEventListener('click', (e) => {
      if (e.target === this.panel) this.togglePanel(false);
    });
    const hubTabsEl = this.panel?.querySelector('.hub-tabs');
    bindTabs(hubTabsEl, '.hub-tab', (btn) => this.setHubTab(btn.dataset.hubTab));
    hubTabsEl?.addEventListener('scroll', () => this._syncHubTabFades(), { passive: true });
    hubTabsEl?.addEventListener('scrollend', () => this._syncHubTabFades(), { passive: true });
    this.$('hubTabPrev')?.addEventListener('click', () => this._stepHubTabScroll(-1));
    this.$('hubTabNext')?.addEventListener('click', () => this._stepHubTabScroll(1));
    const codexTabsEl = this.codexModal?.querySelector('.codex-tabs');
    codexTabsEl?.addEventListener('scroll', () => this._syncCodexTabFades(), { passive: true });
    codexTabsEl?.addEventListener('scrollend', () => this._syncCodexTabFades(), { passive: true });
    this.$('codexTabPrev')?.addEventListener('click', () => this._stepCodexTabScroll(-1));
    this.$('codexTabNext')?.addEventListener('click', () => this._stepCodexTabScroll(1));
    const hubBodyEl = this.$('hubBody');
    hubBodyEl?.addEventListener('scroll', () => this._syncHubBodyFade(), { passive: true });
    this.codexBody?.addEventListener('scroll', () => this._syncCodexBodyFade(), { passive: true });
    window.addEventListener('resize', () => {
      this._syncHubTabFades();
      this._syncHubBodyFade();
      this._syncCodexTabFades();
      this._syncCodexBodyFade();
    });
    if (typeof ResizeObserver !== 'undefined') {
      this._scrollFadeRO = new ResizeObserver(() => {
        this._syncHubTabFades();
        this._syncHubBodyFade();
        this._syncCodexTabFades();
        this._syncCodexBodyFade();
      });
      if (hubTabsEl) this._scrollFadeRO.observe(hubTabsEl);
      if (hubBodyEl) this._scrollFadeRO.observe(hubBodyEl);
      if (codexTabsEl) this._scrollFadeRO.observe(codexTabsEl);
      if (this.codexBody) this._scrollFadeRO.observe(this.codexBody);
    }
    this.$('respecSkillsBtn')?.addEventListener('click', () => this.handlers.onRespecSkills?.());
    this.$('hubPauseMenuBtn')?.addEventListener('click', () => {
      this.togglePanel(false);
      this.handlers.onOpenPause?.();
    });

    this.isTouch = isTouch;
    this._hubControlsMode = null;
    const initMode = isTouch ? 'touch' : 'keyboard';
    if (this.hint) this.hint.textContent = getInitialHint(initMode);
    const initGalHint = this.panel?.querySelector('.galaxy-canvas-hint');
    if (initGalHint) initGalHint.textContent = getGalaxyHint(initMode);
    if (isTouch) {
      // Buttons written as "Field Pack (B)" and the like lose their key.
      for (const el of document.querySelectorAll('#panel .btn, #synthStatus')) {
        if (!el.childElementCount) el.textContent = keyText(el.textContent);
      }
    }
    this._navBlocks = [];
    this._chapterCard = this.$('chapterCard');
    this._fg = {};
    this._ck = {};
    this._flightLockTransform = '';
    this._flightLockRaider = null;
    this._flightLockTag = '';
    this._compassPool = [];
    if (typeof ResizeObserver !== 'undefined') {
      const tools = this.$('touchUtility');
      if (tools) {
        this._toolsRO = new ResizeObserver(([entry]) => {
          this.$('app')?.style.setProperty('--tools-h', `${entry.contentRect.height}px`);
        });
        this._toolsRO.observe(tools);
      }
      const boxWidth = (entry) => entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect?.width ?? 0;
      // A new caption can move a toast without resizing it. Snapshot the
      // occupied rectangles together, after layout, never in the render loop.
      const hud = ['caption', 'toast', 'zoneBanner', 'missionCard', 'goalBar', 'compass',
        'hint', 'gearAim', 'encounterHud', 'coach', 'toolbelt', 'gains', 'styleFeed', 'keys',
        'flightGauge', 'roverGauge', 'exoGauge', 'shield', 'bossBar', 'buildHud'].map(this.$).filter(Boolean);
      // A strip with just PING still spans the viewport. Reserve only the
      // actual controls, so a marker can use the space on either side.
      for (const strip of [this.$('touchUtility'), this.$('touchCluster')]) {
        if (strip) hud.push(...(strip.children.length ? strip.children : [strip]));
      }
      this._hudBoundsRO = new ResizeObserver(() => {
        const blocks = [];
        for (const el of hud) {
          if (el.hidden) continue;
          const rect = el.getBoundingClientRect();
          if (!rect.width || !rect.height || getComputedStyle(el).visibility === 'hidden') continue;
          // Allow for the slot name above the belt and caption entry motion.
          const extra = el.id === 'toolbelt' ? 22 : el.id === 'toast' || el.id === 'caption' ? 10 : 0;
          blocks.push(extra ? { left: rect.left, right: rect.right, top: rect.top - extra, bottom: rect.bottom } : rect);
        }
        this._navBlocks = blocks;
      });
      for (const el of [...hud, this.$('navMarkers')]) if (el) this._hudBoundsRO.observe(el);
      if (this.interactPrompt) {
        this._promptRO = new ResizeObserver(([entry]) => {
          this._promptHalfW = boxWidth(entry) / 2;
          this._promptH = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect?.height;
        });
        this._promptRO.observe(this.interactPrompt);
      }
      this._navMarkerRO = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = boxWidth(entry);
          if (w > 0) entry.target._halfW = w / 2;
          const h = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect?.height;
          if (h > 0) entry.target._markerH = h;
        }
      });
    }
    // the notch, whichever side it is on
    const insets = () => {
      const css = getComputedStyle(document.documentElement);
      this._sides = ['--sl', '--sr', '--st', '--sb'].map((side) => parseFloat(css.getPropertyValue(side)) || 0);
    };
    insets();
    window.addEventListener('resize', insets);
    this.goalBar = this.$('goalBar');
    this.goalText = this.$('goalText');
    this.goalDist = this.$('goalDist');
    bindClick('goalBar', () => this.toggleMissionCard(true));
    bindClick('panelClose', () => this.togglePanel(false));
    this._compactMq = window.matchMedia('(max-width: 760px)');
    this._compactHud = this._isCompactHud();
    if (this._compactHud) this.toggleMissionCard(false);
    const syncCompactHud = () => {
      const compact = this._isCompactHud();
      if (compact && !this._compactHud) this.toggleMissionCard(false);
      this._compactHud = compact;
      this._showGoal();
    };
    this._compactMq.addEventListener?.('change', syncCompactHud);
    window.addEventListener('resize', syncCompactHud);
    this.jumpBtn = this.$('jumpBtn');
    this.downBtn = this.$('downBtn');
    this.camBtn = this.$('camBtn');
    this.lampBtn = this.$('lampBtn');
    this.scanBtn = this.$('scanBtn');
    this.fireBtn = this.$('fireBtn');
    this.dashBtn = this.$('dashBtn');
    this.slamBtn = this.$('slamBtn');
    this.bikeBtn = this.$('bikeBtn');
    this.buildBtn = this.$('buildBtn');
    this.fragBtn = this.$('fragBtn');
    this.frameBtn = this.$('frameBtn');
    this.ventBtn = this.$('ventBtn');
    this.driftBtn = this.$('driftBtn');
    this.missileBtn = this.$('missileBtn');
    this.swapWeaponBtn = this.$('swapWeaponBtn');
    this.rollBtn = this.$('rollBtn');
    this.visorBtn = this.$('visorBtn');
    this.actionBtn = this.$('actionBtn');
    this._lamp = false;
    this._action = null;
    this._mode = 'walk';
    this._touchCtx = {};
    this._releaseFire = () => {};
    this._releaseJump = this._bindHold(this.jumpBtn, () => { handlers.onClimb?.(true); handlers.onJump?.(); }, () => handlers.onClimb?.(false));
    this._releaseDown = this._bindHold(this.downBtn, () => handlers.onDescend?.(true), () => handlers.onDescend?.(false));
    this._releaseDrift = this._bindHold(this.driftBtn, () => handlers.onDrift?.(true), () => handlers.onDrift?.(false));
    this._releaseMissile = this._bindHold(this.missileBtn, () => handlers.onMissile?.(true), () => handlers.onMissile?.(false));
    window.addEventListener('blur', () => this.releaseHeldTouch());
    this._bindTap(this.lampBtn, () => {
      const on = this.handlers.onLamp?.();
      if (typeof on === 'boolean') this.setLampState(on);
    });
    this._bindTap(this.scanBtn, () => handlers.onScanPulse?.());
    this._bindTap(this.dashBtn, () => handlers.onDash?.());
    this._bindTap(this.slamBtn, () => handlers.onSlam?.());
    this._bindTap(this.bikeBtn, () => handlers.onSummonBike?.());
    this._bindTap(this.buildBtn, () => handlers.onToggleBuild?.());
    this._bindTap(this.fragBtn, () => handlers.onGrenade?.());
    this._bindTap(this.frameBtn, () => handlers.onCycleFrame?.());
    this._bindTap(this.ventBtn, () => handlers.onVent?.());
    this._bindTap(this.visorBtn, () => handlers.onVisor?.());
    this._bindTap(this.swapWeaponBtn, () => handlers.onSwapWeapon?.());
    this._bindTap(this.rollBtn, () => handlers.onRoll?.());
    this._bindTap(this.camBtn, () => handlers.onCam?.());
    this._bindTap(this.actionBtn, () => this._action?.run());
    this.setMode('walk');

    bindFaultActions();

    window.addEventListener('keydown', (e) => {
      if (this.faultEl && !this.faultEl.hidden) return;
      if (e.code !== 'Escape' && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      if (document.body.classList.contains('menu-open') || document.body.classList.contains('arcade-station')) return;

      // Crystal Synth number key playing (1..5)
      if (this.synthModal && !this.synthModal.hidden) {
        if (e.code === 'Escape' || (e.code === 'KeyH' && !e.repeat)) {
          e.preventDefault();
          this.toggleSynth(false);
          return;
        }
        const digit = e.code.startsWith('Digit') ? parseInt(e.code.slice(5), 10) : NaN;
        if (digit >= 1 && digit <= 5 && !e.repeat) {
          e.preventDefault();
          this._synthRef?.pressPad(digit - 1);
          return;
        }
        return;
      }

      if (this.finaleModal && !this.finaleModal.hidden) {
        if (e.code === 'Escape') this.toggleFinale(false);
        return;
      }

      if (this.mapModal && !this.mapModal.hidden) {
        if (e.code === 'Escape' || (e.code === 'KeyN' && !e.repeat)) { e.preventDefault(); this.toggleMap(false); }
        return;
      }

      if (this.packModal && !this.packModal.hidden) {
        if (e.code === 'Escape' || (e.code === 'KeyB' && !e.repeat)) { e.preventDefault(); this.togglePack(false); }
        return;
      }

      if (this.helpModal && !this.helpModal.hidden) {
        if (e.code === 'Escape' || ((e.code === 'Slash' || e.key === '?' || e.code === 'F1') && !e.repeat)) {
          e.preventDefault();
          this.toggleHelp(false);
        }
        return;
      }

      if (this.panel && !this.panel.hidden) {
        if (e.code === 'Escape') {
          e.preventDefault();
          this.togglePanel(false);
          return;
        }
        if (!['KeyU','KeyI','KeyY','Digit1','Digit2','Digit3','Digit4','Digit5','Digit6'].includes(e.code)) return;
      }
      if (e.code === 'KeyK' && !e.repeat) {
        e.preventDefault();
        this.toggleCodex();
        return;
      }
      // Tab is a Codex shortcut only while the mouse is captured for looking,
      // when nothing else can hold focus. Otherwise it stays the browser's own
      // focus navigation so keyboard users can reach the HUD, panel and dialogs.
      if (e.code === 'Tab' && document.pointerLockElement && !e.repeat
        && this.codexModal?.hidden && this.panel?.hidden) {
        e.preventDefault();
        this.toggleCodex(true);
        return;
      }
      if (e.code === 'Escape' && this.codexModal && !this.codexModal.hidden) {
        this.toggleCodex(false);
        return;
      }
      if (this.codexModal && !this.codexModal.hidden) return;

      if ((e.code === 'Slash' || e.key === '?' || e.code === 'F1') && !e.repeat) {
        e.preventDefault();
        this.toggleHelp();
        return;
      }

      if (e.code === 'KeyH' && !e.repeat) {
        this.toggleSynth();
        return;
      }
      if (e.code === 'KeyN' && !e.repeat) {
        this.toggleMap();
        return;
      }
      if (e.code === 'KeyB' && !e.repeat) {
        this.togglePack();
        return;
      }
      if (e.code === 'KeyJ' && !e.repeat) {
        this.toggleMissionCard();
        return;
      }
      if (e.code === 'Enter' && this.photoMode && !e.repeat) {
        // Let focused Photo Mode buttons handle Enter themselves;
        // everywhere else capture through the handler exactly once.
        if (e.target?.closest?.('#photoCapture button')) return;
        e.preventDefault();
        this.handlers.onCapture?.();
        return;
      }
      if (e.code === 'KeyP' && !e.repeat) {
        this.togglePhotoMode();
        return;
      }
      if (e.code === 'KeyY' && !e.repeat && !this.photoMode) {
        if (!this.panel.hidden && this.hubTab === 'galaxy') this.togglePanel(false);
        else this.openHub('galaxy');
        return;
      }
      if (e.code === 'KeyI' && !e.repeat) {
        if (this.panel.hidden) this.openHub('settings');
        else this.togglePanel(false);
      }
      if (e.code === 'KeyU' && !e.repeat && !this.photoMode) {
        if (!this.panel.hidden && this.hubTab === 'skills') this.togglePanel(false);
        else this.openHub('skills');
        return;
      }
      if (!this.panel.hidden && !e.repeat && ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'].includes(e.code)) {
        const idx = Number(e.code.slice(-1)) - 1;
        const tabIds = ['skills', 'starship', 'galaxy', 'world', 'settings', 'controls'];
        if (tabIds[idx]) this.setHubTab(tabIds[idx]);
        return;
      }
      if (e.code === 'KeyM' && !e.repeat) {
        if (this.audioUnavailable || handlers.onCheckAudio?.() === false) {
          if (!this.audioUnavailable) this.setAudioAvailable(false);
          this.flash('Audio unavailable');
        } else {
          this.settings.muted = !this.settings.muted;
          this.sync();
          handlers.onChange('muted', this.settings.muted);
          this.flash(this.settings.muted ? 'Sound muted' : 'Sound on');
        }
      }
      const k = this.keysBox.querySelector(`[data-key="${e.code}"]`);
      if (k) k.classList.add('on');
    });
    window.addEventListener('keyup', (e) => {
      const k = this.keysBox.querySelector(`[data-key="${e.code}"]`);
      if (k) k.classList.remove('on');
    });
    const resetAll = () => {
      this.keysBox.querySelectorAll('.on').forEach((k) => k.classList.remove('on'));
      this.resetTouchButtons();
    };
    window.addEventListener('blur', resetAll);
    document.addEventListener('visibilitychange', () => { if (document.hidden) resetAll(); });
    this.sync();
  }

  hasOpenModal() {
    return Boolean(
      document.body.classList.contains('menu-open')
      || (this.panel && !this.panel.hidden)
      || (this.codexModal && !this.codexModal.hidden)
      || (this.synthModal && !this.synthModal.hidden)
      || (this.helpModal && !this.helpModal.hidden)
      || (this.mapModal && !this.mapModal.hidden)
      || (this.packModal && !this.packModal.hidden)
      || (this.finaleModal && !this.finaleModal.hidden),
    );
  }

  // Show or hide one of the HUD modals (including Command Hub), moving keyboard
  // focus with it. Opening one hides the others, and the new one inherits their
  // saved trigger, so closing it returns focus to whatever opened the first.
  _setModal(el, open, { initial } = {}) {
    const wasOpen = !el.hidden;
    if (!open) {
      el.hidden = true;
      if (el === this.synthModal) this._stopSynth();
      if (el === this.panel) {
        this._hubControlsMode = null;
        this._disarmResetAll?.();
      }
      if (wasOpen) releaseFocus(el);
      return;
    }
    let returnTo;
    for (const m of [this.codexModal, this.synthModal, this.helpModal, this.mapModal, this.packModal, this.finaleModal, this.panel]) {
      if (!m || m === el || m.hidden) continue;
      m.hidden = true;
      if (m === this.synthModal) this._stopSynth();
      if (m === this.panel) {
        this._hubControlsMode = null;
        this._disarmResetAll?.();
        this._syncHubExpanded();
        this.handlers.onPanel?.(false);
      }
      returnTo ??= releaseFocus(m, { restore: false }) ?? undefined;
    }
    if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
    el.hidden = false;
    if (!wasOpen) trapFocus(el, { initial, returnTo });
  }

  _notifyModal() {
    this.handlers.onModalChange?.(this.hasOpenModal());
  }

  _buildSynthPads() {
    if (!this.synthPads) return;
    this.synthPads.innerHTML = SYNTH_CHANNELS.map((ch) => `
      <button class="synth-pad" data-pad="${ch.idx}" style="--pad-color:${ch.color}" type="button">
        <span class="synth-pad-key">${ch.key}</span>
        <span class="synth-pad-hz">${ch.label}</span>
        <span class="synth-pad-name">${ch.name}</span>
      </button>
    `).join('');
    this.synthPads.querySelectorAll('.synth-pad').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this._synthRef?.pressPad(parseInt(btn.getAttribute('data-pad'), 10));
      });
      // Keyboard activation (Enter/Space) fires a click with detail 0 and no
      // pointerdown, so only handle clicks that were not pointer-initiated.
      btn.addEventListener('click', (e) => {
        if (e.detail !== 0) return;
        this._synthRef?.pressPad(parseInt(btn.getAttribute('data-pad'), 10));
      });
    });
  }

  bindSynth(synth) {
    this._synthRef = synth;
  }

  updateSynthUI({ highlight = -1 } = {}) {
    if (!this._synthRef) return;
    if (this.synthStatus) this.synthStatus.textContent = this.words(this._synthRef.status);
    if (this.synthPads) {
      this.synthPads.querySelectorAll('.synth-pad').forEach((btn) => {
        const idx = parseInt(btn.getAttribute('data-pad'), 10);
        btn.classList.toggle('lit', idx === highlight);
      });
      if (highlight >= 0 && this._synthRef.mode !== 'playing') {
        clearTimeout(this._padUnlitTimer);
        this._padUnlitTimer = setTimeout(() => {
          this.synthPads?.querySelectorAll('.synth-pad.lit').forEach((b) => b.classList.remove('lit'));
        }, 220);
      }
    }
  }

  drawSynthWave(dt) {
    if (!this.synthModal || this.synthModal.hidden || !this.synthWave || !this._synthRef) return;
    const c = this.synthWave;
    const ctx = c.getContext('2d');
    const w = c.width, h = c.height;
    if (!prefersReducedMotion()) this._synthPhase += dt * 7;
    this._synthRef.waveAmp = Math.max(0.08, this._synthRef.waveAmp * Math.exp(-2.8 * dt));

    ctx.fillStyle = '#0d101c';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(127, 227, 200, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const freqScale = (this._synthRef.lastHz || 412) / 140;
    const amp = this._synthRef.waveAmp * (h * 0.36);
    ctx.strokeStyle = this._synthRef.lastColor || '#8ef4ff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 4) {
      const u = x / w;
      const env = Math.sin(u * Math.PI);
      const y = h / 2 + Math.sin(u * Math.PI * 2 * freqScale + this._synthPhase) * amp * env
        + Math.sin(u * Math.PI * 4 * freqScale - this._synthPhase * 1.4) * amp * 0.25 * env;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  _clearSynthChord() {
    for (const id of this._chordTimers ?? []) clearTimeout(id);
    this._chordTimers = [];
  }

  _stopSynth() {
    this._clearSynthChord();
    clearTimeout(this._padUnlitTimer);
    this._synthRef?.stop();
  }

  toggleSynth(force) {
    if (!this.synthModal) return;
    const open = force ?? this.synthModal.hidden;
    if (open && this.photoMode) this.togglePhotoMode(false);
    this._setModal(this.synthModal, open);
    if (open) this.updateSynthUI();
    this._notifyModal();
  }

  toggleMap(force) {
    if (!this.mapModal) return;
    const open = force ?? this.mapModal.hidden;
    if (open && this.photoMode) this.togglePhotoMode(false);
    this._setModal(this.mapModal, open);
    if (open) {
      const canvas = this.$('mapCanvas');
      const mode = this.padPrompts ? 'gamepad' : isTouch ? 'touch' : 'keyboard';
      canvas.dataset.navigation = getSurveyMapNavigationHint(mode, this.padProfile);
      canvas.setAttribute('aria-label', getSurveyMapAriaLabel(mode, this.padProfile));
      this.handlers.onMapOpen?.();
      canvas.focus({ preventScroll: true });
    }
    this._notifyModal();
  }

  togglePack(force) {
    if (!this.packModal) return;
    const open = force ?? this.packModal.hidden;
    if (open && this.photoMode) this.togglePhotoMode(false);
    this._setModal(this.packModal, open);
    if (open) this.handlers.onPackOpen?.();
    this._notifyModal();
  }

  setSongs(count, total) {
    const el = this.$('mapBadge');
    if (el) el.textContent = `♪ ${count}/${total}`;
  }

  // Jetpack fuel, 0..1; null hides the gauge.
  setJet(fuel) {
    if (!this.jetGauge) return;
    const hide = fuel === null;
    if (this.jetGauge.hidden !== hide) this.jetGauge.hidden = hide;
    if (hide) return;
    this.jetGauge.firstElementChild.style.transform = `scaleX(${fuel.toFixed(3)})`;
    this.jetGauge.classList.toggle('low', fuel < 0.25);
  }

  // Planetary weather status pill (only shown outdoors during active squall/storm).
  setWeather(state) {
    if (!this.weatherPill) return;
    const hide = !state;
    if (this.weatherPill.hidden !== hide) this.weatherPill.hidden = hide;
    if (hide) return;
    const text = `⚡ ${state.label} · +${Math.round((state.jetpackMul - 1) * 100)}% JET & MINE`;
    if (this.weatherPill.textContent !== text) this.weatherPill.textContent = text;
    this.weatherPill.classList.toggle('storm', state.state === 'storm');
  }

  // Exo-suit tactical mobility gauge (dash charges & active maneuver pill); null hides it cleanly.
  setExoGauge(state) {
    if (!this.exoGauge) return;
    const hide = !state;
    if (this.exoGauge.hidden !== hide) this.exoGauge.hidden = hide;
    if (hide) return;
    const max = Math.max(1, state.max ?? 2);
    const charges = Math.max(0, Math.min(max, state.charges ?? 0));
    const ratio = charges / max;
    if (this.exoDashFill) this.exoDashFill.style.transform = `scaleX(${ratio.toFixed(3)})`;
    const ready = Math.floor(charges + 1e-4);
    const label = `EXO DASH · ${ready}/${max}`;
    if (this.exoDashLabel && this.exoDashLabel.textContent !== label) this.exoDashLabel.textContent = label;
    if (this.exoDashWrap) {
      this.exoDashWrap.classList.toggle('hot', Boolean(state.hot));
      this.exoDashWrap.classList.toggle('low', ready < 1);
    }
    if (this.exoState) {
      const tag = state.tag || '';
      const show = Boolean(tag);
      if (this.exoState.hidden === show) this.exoState.hidden = !show;
      if (show && this.exoState.textContent !== tag) this.exoState.textContent = tag;
      this.exoState.classList.toggle('dash', state.kind === 'dash');
      this.exoState.classList.toggle('slide', state.kind === 'slide');
      this.exoState.classList.toggle('slam', state.kind === 'slam');
    }
    if (this.exoFlow) {
      const flow = state.flow || 0;
      const showFlow = flow > 0;
      if (this.exoFlow.hidden === showFlow) this.exoFlow.hidden = !showFlow;
      if (showFlow) {
        const flowText = `FLOW ×${flow}`;
        if (this.exoFlow.textContent !== flowText) this.exoFlow.textContent = flowText;
        this.exoFlow.style.setProperty('--remaining', Math.max(0, Math.min(1, state.remaining ?? 1)).toFixed(3));
        this.exoFlow.classList.toggle('max', flow >= 5);
      }
    }
  }

  // Rover turbo/drift bar while driving; null hides it cleanly.
  setRoverGauge(state) {
    if (!this.roverGauge) return;
    const hide = !state;
    if (this.roverGauge.hidden !== hide) this.roverGauge.hidden = hide;
    if (hide) return;
    const fuel = Math.max(0, Math.min(1, state.fuel ?? 0));
    if (this.roverBoostFill) this.roverBoostFill.style.transform = `scaleX(${fuel.toFixed(3)})`;
    if (this.roverBoostWrap) {
      this.roverBoostWrap.classList.toggle('hot', Boolean(state.hot));
      this.roverBoostWrap.classList.toggle('low', Boolean(state.low));
    }
    const showDrift = (state.drift ?? 0) > 0.01;
    if (this.roverDriftWrap) {
      if (this.roverDriftWrap.hidden === showDrift) this.roverDriftWrap.hidden = !showDrift;
      this.roverDriftWrap.classList.toggle('ready', Boolean(state.driftReady));
    }
    if (showDrift && this.roverDriftFill) {
      this.roverDriftFill.style.transform = `scaleX(${Math.max(0, Math.min(1, state.drift)).toFixed(3)})`;
    }
  }

  // Ibis-7 flight telemetry HUD (pulse cell, speed, altitude, regime & asteroid lock); null hides it cleanly.
  setFlightGauge(state) {
    if (!this.flightGauge) return;
    const hide = !state;
    if (this.flightGauge.hidden !== hide) this.flightGauge.hidden = hide;
    if (hide) return;
    const fg = this._fg ??= {};
    const fuel = Math.max(0, Math.min(1, state.fuel ?? 0));
    const fuelTransform = `scaleX(${fuel.toFixed(3)})`;
    if (this.flightBoostFill && fg.fuelTransform !== fuelTransform) {
      this.flightBoostFill.style.transform = fuelTransform;
      fg.fuelTransform = fuelTransform;
    }
    if (this.flightBoostWrap) {
      const hot = Boolean(state.hot);
      if (fg.hot !== hot) { this.flightBoostWrap.classList.toggle('hot', hot); fg.hot = hot; }
      const low = Boolean(state.low);
      if (fg.low !== low) { this.flightBoostWrap.classList.toggle('low', low); fg.low = low; }
    }
    if (this.flightSpeed) {
      const speedText = `${Math.round(state.speed ?? 0)} m/s`;
      if (fg.speedText !== speedText) { this.flightSpeed.textContent = speedText; fg.speedText = speedText; }
    }
    if (this.flightAlt) {
      const altHidden = Boolean(state.offworld);
      if (this.flightAlt.hidden !== altHidden) this.flightAlt.hidden = altHidden;
      if (!altHidden) {
        const altText = `ALT ${Math.max(0, Math.round(state.altitude ?? 0))} m`;
        if (fg.altText !== altText) { this.flightAlt.textContent = altText; fg.altText = altText; }
      }
    }
    if (this.flightWeapon) {
      const weaponText = state.weapon === 'beam'
        ? (state.beamOverheated ? 'PHASE BEAM · COOLING' : 'PHASE BEAM · +50% ORE')
        : 'PULSE CANNON';
      if (fg.weaponText !== weaponText) { this.flightWeapon.textContent = weaponText; fg.weaponText = weaponText; }
    }
    if (this.flightRegime) {
      const regimeText = state.regime || 'ATMO';
      if (fg.regimeText !== regimeText) { this.flightRegime.textContent = regimeText; fg.regimeText = regimeText; }
      const isOrbit = Boolean(state.orbit && !state.dockReady);
      if (fg.isOrbit !== isOrbit) { this.flightRegime.classList.toggle('orbit', isOrbit); fg.isOrbit = isOrbit; }
      const isDock = Boolean(state.dockReady);
      if (fg.isDock !== isDock) { this.flightRegime.classList.toggle('dock', isDock); fg.isDock = isDock; }
    }
    if (this.flightShieldWrap) {
      const sh = Math.max(0, Math.min(1, state.shield ?? 1));
      const hull = Math.max(0, Math.min(1, state.hull ?? 1));
      const showShield = state.shield !== undefined && state.shield !== null && (state.engaged || sh < 0.995 || hull < 0.995);
      if (this.flightShieldWrap.hidden === showShield) this.flightShieldWrap.hidden = !showShield;
      if (showShield) {
        const displayVal = sh > 0.01 ? sh : hull;
        const shieldTransform = `scaleX(${displayVal.toFixed(3)})`;
        if (this.flightShieldFill && fg.shieldTransform !== shieldTransform) {
          this.flightShieldFill.style.transform = shieldTransform;
          fg.shieldTransform = shieldTransform;
        }
        const shieldLow = sh < 0.35 || hull < 0.995;
        if (fg.shieldLow !== shieldLow) {
          this.flightShieldWrap.classList.toggle('low', shieldLow);
          fg.shieldLow = shieldLow;
        }
        if (this.flightShieldLabel) {
          const shieldLabel = sh > 0.01 ? 'SHIELD' : `HULL ${Math.round(hull * 100)}%`;
          if (fg.shieldLabel !== shieldLabel) {
            this.flightShieldLabel.textContent = shieldLabel;
            fg.shieldLabel = shieldLabel;
          }
        }
      }
    }
    if (this.flightTarget) {
      const tgt = state.target;
      const show = Boolean(tgt);
      if (this.flightTarget.hidden === show) this.flightTarget.hidden = !show;
      if (show) {
        const targetText = `${tgt.name.toUpperCase()} · ${Math.round(tgt.dist)} m (${Math.max(0, Math.ceil(tgt.hp))}/${tgt.maxHp})`;
        if (fg.targetText !== targetText) { this.flightTarget.textContent = targetText; fg.targetText = targetText; }
        const isCrystal = Boolean(tgt.isCrystal);
        if (fg.isCrystal !== isCrystal) { this.flightTarget.classList.toggle('crystal', isCrystal); fg.isCrystal = isCrystal; }
        const isRaider = Boolean(tgt.isRaider);
        if (fg.isRaider !== isRaider) { this.flightTarget.classList.toggle('raider', isRaider); fg.isRaider = isRaider; }
      }
    }
  }

  // Screen-projected 3D lock-on bracket for orbital targets (Raiders / crystal veins).
  setFlightLock(lock) {
    if (!this.flightLock) return;
    const hide = !lock;
    if (this.flightLock.hidden !== hide) this.flightLock.hidden = hide;
    if (hide) return;
    const transform = `translate3d(${lock.x.toFixed(1)}px, ${lock.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
    if (this._flightLockTransform !== transform) {
      this.flightLock.style.transform = transform;
      this._flightLockTransform = transform;
    }
    const isRaider = Boolean(lock.isRaider);
    if (this._flightLockRaider !== isRaider) {
      this.flightLock.classList.toggle('raider', isRaider);
      this._flightLockRaider = isRaider;
    }
    if (this.flightLockTag) {
      const label = `${isRaider ? 'LOCK · ' : ''}${lock.name.toUpperCase()} · ${Math.round(lock.dist)}m (${Math.max(0, Math.ceil(lock.hp))}/${lock.maxHp})`;
      if (this._flightLockTag !== label) {
        this.flightLockTag.textContent = label;
        this._flightLockTag = label;
      }
    }
  }

  attachComms(comms) {
    this.notifications.attachComms(comms);
  }

  updateNotifications(dt) {
    this.notifications.update(dt);
  }

  dismissToast() {
    return this.notifications.dismissToast();
  }

  // Borderlands-style micro action/style combo ticker (auto-fades, max 3 visible).
  showStyle(title, bonus = '', tone = 'cyan') {
    this.notifications.showStyle(title, bonus, tone);
  }

  toggleHelp(force, taskId = null) {
    if (!this.helpModal) return;
    const open = force ?? this.helpModal.hidden;
    if (open && this.photoMode) this.togglePhotoMode(false);
    if (taskId) this._helpTaskId = taskId;
    else if (open) this._helpTaskId = null;
    this._setModal(this.helpModal, open);
    if (open) this.handlers.onHelpOpen?.();
    this._notifyModal();
  }

  renderHelp(missionState, { zone = '', mode = 'walk', aboard = false, shuttleDocked = false, codex = null, survey = this._activeMissionSurvey ?? null, op = this._activeMissionOp ?? null } = {}) {
    if (!this.helpBody || !missionState) return;
    const active = resolveActiveMission(missionState, op, survey);
    const ch = missionState.active;
    let task = null;
    if (!missionState.allDone) {
      task = ch.tasks.find((t) => t.id === this._helpTaskId)
        || ch.tasks.find((t) => !t.done)
        || ch.tasks[0];
    }

    let spotlightHtml = '';
    if (missionState.allDone) {
      const sum = codex?.summary?.();
      const totalLogs = sum ? sum.totalLogs : Object.keys(CREW_LOGS).length;
      spotlightHtml = `
        <div class="help-spotlight">
          <div class="help-spot-top">
            <div>
              <div class="help-spot-kicker">OPERATION HARMONIC DAWN · COMPLETE</div>
              <div class="help-spot-title">All ${missionState.totalChapters} Campaign Chapters Finished!</div>
              <div class="help-spot-where">Current Rank: ${missionState.rank.tier} · ${missionState.rank.title}</div>
            </div>
          </div>
          <ol class="help-steps">
            <li>Scan any remaining Serath crystal clusters (${sum ? `${sum.crystalTypes}/${sum.totalCrystalTypes} species` : '5 species'}) — press Q outdoors to ping them.</li>
            <li>Collect all ${sum ? `${sum.logs}/${sum.totalLogs}` : totalLogs} Crew Logs &amp; Field Archives and fly through all ${sum ? `${sum.gates}/${sum.totalGates}` : '6'} Orbital Belt Gates.</li>
            <li>Beat your Grav-Orb high score, set a faster Rover Circuit lap, or replay the Aurora resonance pulse from the Bridge!</li>
          </ol>
          <div class="help-actions">
            <button class="btn accent" data-help-go="rover" type="button">Drive Rover</button>
            <button class="btn accent" data-help-go="fly" type="button">Fly Ibis-7</button>
            <button class="btn" data-help-go="bridge" type="button">Go to Bridge</button>
            <button class="btn" data-help-cmd="codex" type="button">Open Survey Codex</button>
          </div>
        </div>
      `;
    } else if (task) {
      const g = task.guide || {};
      const ctxNote = getContextualNote(task.id, { zone, mode, aboard, shuttleDocked });
      const pillsHtml = ch.tasks.length > 1
        ? `<div class="help-task-pills">${ch.tasks.map((t) => `
            <button class="help-task-pill${t.id === task.id ? ' active' : ''}${t.done ? ' done' : ''}" aria-pressed="${t.id === task.id}" data-help-task="${t.id}" type="button">
              ${t.done ? '✓ ' : '○ '}${t.label}${t.progress ? ` (${t.progress})` : ''}
            </button>`).join('')}</div>`
        : '';
      const stepsHtml = (g.steps || [ch.hint]).map((s) => `<li>${s}</li>`).join('');
      const actionsHtml = (g.actions || []).map((a, idx) => {
        const cls = idx === 0 ? 'btn accent' : 'btn';
        if (a.pin) return `<button class="${cls}" data-help-pin="${a.pin}" type="button">★ ${a.label}</button>`;
        if (a.go) return `<button class="${cls}" data-help-go="${a.go}" type="button">${a.label}</button>`;
        if (a.cmd) return `<button class="${cls}" data-help-cmd="${a.cmd}" type="button">${a.label}</button>`;
        return '';
      }).join('');

      spotlightHtml = `
        <div class="help-spotlight">
          <div class="help-spot-top">
            <div>
              <div class="help-spot-kicker">NEXT GOAL · CHAPTER ${ch.num} OF ${missionState.totalChapters} (${ch.title.toUpperCase()})</div>
              <div class="help-spot-title">${task.label}${task.progress ? ` · ${task.progress}` : ''}</div>
              ${g.where ? `<div class="help-spot-where">Location: ${g.where}</div>` : ''}
            </div>
          </div>
          ${pillsHtml}
          ${ctxNote ? `<div class="help-spot-ctx"><strong>Right now:</strong> ${ctxNote}</div>` : ''}
          <ol class="help-steps">${stepsHtml}</ol>
          ${actionsHtml ? `<div class="help-actions">${actionsHtml}</div>` : ''}
        </div>
      `;
    }

    // Away from Serath the campaign goal is out of reach until the ship is home.
    const surveyBlock = active?.mode === 'survey' ? `
      <div class="help-spotlight">
        <div>
          <div class="help-spot-kicker">FIRST CHOIR SURVEY</div>
          <div class="help-spot-title">${survey.name}</div>
        </div>
        <div class="help-spot-ctx">${survey.objective}</div>
        <div class="help-spot-where">To go home, open Galaxy, choose ${HOME_SYSTEM_NAME} and jump.</div>
        <div class="help-actions">
          <button class="btn accent" data-help-cmd="galaxy" type="button">Open Galaxy</button>
        </div>
      </div>` : '';

    const lastLightBlock = active?.mode === 'lastLight' ? `
      <div class="help-spotlight help-spotlight-signal">
        <div class="help-spot-top">
          <div>
            <div class="help-spot-kicker">LAST LIGHT · ${active.receivedCount} OF ${active.totalSignals} SIGNALS</div>
            <div class="help-spot-title">${active.title}</div>
            ${active.place ? `<div class="help-spot-where">Location: ${active.place}</div>` : ''}
          </div>
        </div>
        <div class="help-spot-ctx"><strong>Current signal:</strong> ${active.objective}</div>
        ${active.hint ? `<div class="help-spot-where">${this.words(active.hint)}</div>` : ''}
        <div class="help-actions">
          <button class="btn accent" data-help-cmd="receiver" type="button">Open Last Light Receiver</button>
        </div>
      </div>` : '';

    const pad = this.padPrompts ? PAD_GLYPHS[this.padProfile] || PAD_GLYPHS.xbox : null;
    const controlRows = pad
      ? getHelpControlRows('controller', this.padProfile)
      : getHelpControlRows(isTouch ? 'touch' : 'keyboard');
    const html = `
      ${surveyBlock}
      ${lastLightBlock}
      ${this.words(spotlightHtml)}
      <div class="codex-sec">
        <h3>Boarding Vehicles &amp; Orbital Travel</h3>
        <div class="help-grid">
          <div class="help-tile">
            <div class="help-tile-title">SURFACE ROVER</div>
            ${pad
              ? `Parked outside Kestrel Airlock, east of the landing pad. Walk up until <strong>BOARD &amp; DRIVE ROVER</strong> appears and press <strong>${pad.X}</strong>. Steer with the <strong>left stick</strong>, drive with <strong>${pad.RT}</strong> (full pull boosts), brake or reverse with <strong>${pad.LT}</strong>, scan crystals with <strong>${pad.LB}</strong> / <strong>${pad.X}</strong>, headlights <strong>${pad.Y}</strong>, exit <strong>${pad.X}</strong>.`
              : isTouch
              ? `Parked outside Kestrel Airlock, east of the landing pad. Walk up until <strong>BOARD &amp; DRIVE ROVER</strong> appears and tap <strong>ENTER</strong>. Drive with your left thumb, look with your right, scan crystals with <strong>PING</strong> and <strong>SCAN</strong>, and get out with <strong>EXIT</strong>.`
              : `Parked outside Kestrel Airlock, east of the landing pad. Walk up until <strong>[E] BOARD &amp; DRIVE ROVER</strong> appears and press <strong>E</strong>. Drive with <strong>WASD</strong>, boost with <strong>Shift</strong>, scan crystals with <strong>Q</strong> / <strong>E</strong>, headlights <strong>L</strong>, exit <strong>E</strong>.`}
          </div>
          <div class="help-tile">
            <div class="help-tile-title">IBIS-7 SHUTTLE</div>
            ${pad
              ? `Parked on the lit circular Landing Pad outside the Airlock. Walk up its <strong>starboard ramp</strong> (facing the outpost) or press <strong>${pad.X}</strong> at the hatch to step inside, then press <strong>${pad.X}</strong> or <strong>${pad.Y}</strong> in the cockpit to pilot. Press <strong>${pad.A}</strong> to lift off, fly with the <strong>left stick</strong>, aim with the <strong>right stick</strong>, <strong>${pad.LT}</strong> to brake/hover, <strong>${pad.Y}</strong> to dock or disembark.`
              : isTouch
              ? `Parked on the lit circular Landing Pad outside the Airlock. Walk up its <strong>starboard ramp</strong> (facing the outpost) or tap <strong>BOARD</strong> at the hatch to step inside, then tap <strong>SEAT</strong> in the cockpit to pilot. Hold <strong>UP</strong> to lift off, thrust and turn with your left thumb, pitch with your right, <strong>DOWN</strong> to descend, <strong>DOCK</strong> to dock and <strong>LEAVE</strong> to disembark.`
              : `Parked on the lit circular Landing Pad outside the Airlock. Walk up its <strong>starboard ramp</strong> (facing the outpost) or press <strong>E</strong> at the hatch to step inside, then press <strong>E</strong> or <strong>F</strong> in the cockpit to pilot. Press <strong>Space</strong> to lift off, steer with <strong>mouse</strong> or <strong>A/D + ↑/↓</strong>, <strong>X</strong> to brake/hover, <strong>F</strong> to dock or disembark.`}
          </div>
          <div class="help-tile">
            <div class="help-tile-title">TRANSIT PADS &amp; FAST TRAVEL</div>
            ${pad
              ? `Step onto the glowing teal pad in the <strong>Observation Pod</strong> (west hallway from Bay) or <strong>Shearwater Concourse</strong> and press <strong>${pad.RB}</strong> to beam between planet and orbit. You can also jump directly from <strong>${MENU_LABELS.commandHub}</strong> (<strong>${pad.Menu}</strong>) or the Codex (<strong>${pad.LT} + D-pad ${pad.DUp}</strong> outdoors).`
              : isTouch
              ? `Step onto the glowing teal pad in the <strong>Observation Pod</strong> (west hallway from Bay) or <strong>Shearwater Concourse</strong> and tap <strong>TRANSIT</strong> to beam between planet and orbit. You can also travel from <strong>PAUSE</strong>, then <strong>${MENU_LABELS.commandHub}</strong>, then <strong>WORLD &amp; TRAVEL</strong>, or from the <strong>SURVEY</strong> codex.`
              : `Step onto the glowing teal pad in the <strong>Observation Pod</strong> (west hallway from Bay) or <strong>Shearwater Concourse</strong> and press <strong>T</strong> to beam between planet and orbit. You can also jump directly from <strong>${MENU_LABELS.commandHub}</strong> (<strong>I</strong>) or Codex (<strong>K</strong>).`}
          </div>
        </div>
      </div>
      <div class="codex-sec">
        <h3>Essential Controls</h3>
        <div class="help-keys">
          ${controlRows.map(([key, what]) => `<div class="help-key-row"><kbd>${key}</kbd><span>${what}</span></div>`).join('')}
        </div>
      </div>
    `;
    // Survey progress re-renders Help while it is open. Leave an unchanged body
    // alone, and keep keyboard focus on the same button when it did change.
    if (html === this._helpHtml) return;
    const focusedAt = [...this.helpBody.querySelectorAll('button')].indexOf(document.activeElement);
    this._helpHtml = html;
    this.helpBody.innerHTML = html;
    if (focusedAt >= 0) {
      const buttons = this.helpBody.querySelectorAll('button');
      buttons[Math.min(focusedAt, buttons.length - 1)]?.focus({ preventScroll: true });
    }

    this.helpBody.querySelectorAll('[data-help-task]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._helpTaskId = btn.getAttribute('data-help-task');
        this.handlers.onHelpOpen?.();
      });
    });
    this.helpBody.querySelectorAll('[data-help-pin]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const wpId = btn.getAttribute('data-help-pin');
        this.handlers.onPinWaypoint?.(wpId);
        this.toggleHelp(false);
      });
    });
    this.helpBody.querySelectorAll('[data-help-go]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dest = btn.getAttribute('data-help-go');
        this.toggleHelp(false);
        this.handlers.onGo?.(dest);
      });
    });
    this.helpBody.querySelectorAll('[data-help-cmd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cmd = btn.getAttribute('data-help-cmd');
        this.toggleHelp(false);
        if (cmd === 'synth') this.toggleSynth(true);
        else if (cmd === 'codex') { this.setCodexTab('missions'); this.toggleCodex(true); }
        else if (cmd === 'receiver') this.openReceiver();
        else if (cmd === 'radar') this.handlers.onScanPulse?.();
        else if (cmd === 'galaxy') this.openHub('galaxy');
      });
    });
  }

  toggleFinale(force) {
    if (!this.finaleModal) return;
    const open = force ?? this.finaleModal.hidden;
    if (open && this.photoMode) this.togglePhotoMode(false);
    this._setModal(this.finaleModal, open);
    this._notifyModal();
  }

  showFinale(missionState, codex) {
    if (!this.finaleModal) return;
    const sum = codex.summary();
    if (this.finaleRankBox) {
      this.finaleRankBox.textContent = `RANK ${missionState.rank.tier} · ${missionState.rank.title} (${sum.score}/${sum.maxScore})`;
    }
    if (this.finaleStats) {
      this.finaleStats.innerHTML = [
        [sum.zones, sum.totalZones, 'ZONES'],
        [sum.crystalTypes, sum.totalCrystalTypes, 'SPECIES'],
        [sum.logs, sum.totalLogs, 'LOGS'],
        [sum.gates, sum.totalGates, 'GATES'],
        [sum.milestones, sum.totalMilestones, 'GOALS'],
      ].map(([a, b, lbl]) => `<div class="stat-box"><div class="stat-num">${a}/${b}</div><div class="stat-lbl">${lbl}</div></div>`).join('');
    }
    this.toggleFinale(true);
  }

  toggleMissionCard(force) {
    if (!this.missionCard) return;
    const open = force ?? this.missionCard.hidden;
    this.missionCard.hidden = !open;
    this.missionBtn?.setAttribute('aria-expanded', String(open));
    this._showGoal();
  }

  // The goal bar stands in for the mission card on a touch screen.
  setGoal(text, dist = '') {
    if (!this.goalBar) return;
    if (this.goalText.textContent !== text) this.goalText.textContent = text;
    if (this.goalDist.textContent !== dist) this.goalDist.textContent = dist;
    this._showGoal();
  }

  _isCompactHud() {
    return this.isTouch || this._compactMq?.matches || window.innerWidth <= 760;
  }

  _showGoal() {
    if (!this.goalBar) return;
    const hide = !this._isCompactHud() || !this.goalText.textContent || !this.missionCard.hidden;
    if (this.goalBar.hidden !== hide) this.goalBar.hidden = hide;
  }

  preloadReceiver() {
    if (this._receiverUnavailable) return Promise.resolve(null);
    if (this._receiverFn) return Promise.resolve(this._receiverFn);
    return this._loadReceiver().then((receiver) => {
      if (receiver) this._receiverFn = receiver;
      else this._receiverUnavailable = true;
      return receiver;
    });
  }

  _renderReceiverPanel(codex) {
    const unavailable = 'Last Light receiver unavailable. Reload Vibes to try again.';
    const fail = (err) => {
      if (!this._receiverUnavailable && err) console.warn('Last Light receiver render unavailable:', err);
      this._receiverUnavailable = true;
      this._receiverFn = null;
      renderOptionalStatus(this.codexBody, unavailable);
    };
    const render = (state) => {
      try { this._receiverFn(this.codexBody, state, this.handlers.onReceiver); }
      catch (err) { fail(err); }
    };
    if (this._receiverUnavailable) { renderOptionalStatus(this.codexBody, unavailable); return; }
    if (this._receiverFn) { render(codex); return; }
    renderOptionalStatus(this.codexBody, 'Loading Last Light receiver…');
    if (this._receiverRenderPromise) return this._receiverRenderPromise;
    this._receiverRenderPromise = this.preloadReceiver().then((receiver) => {
      if (this.codexTab !== 'lastLight' || this.codexModal?.hidden !== false) return;
      keepFocus(this.codexBody, () => {
        if (receiver) render(this._lastCodexArgs?.codex || codex);
        else fail();
      });
      this._syncCodexBodyFade();
    }).finally(() => { this._receiverRenderPromise = null; });
    return this._receiverRenderPromise;
  }

  openReceiver() {
    this.setCodexTab('lastLight');
    this.toggleCodex(true);
    this.codexBody.scrollTop = 0;
  }

  renderMission(state, op, survey) {
    const active = resolveActiveMission(state, op, survey);
    if (!active) return;
    this._activeMission = active;
    this._activeMissionOp = op || null;
    this._activeMissionSurvey = survey || null;
    if (this.missionBadge) {
      this.missionBadge.textContent = active.badge;
    }
    if (this.missionBtn) {
      this.missionBtn.classList.toggle('ready', active.finaleReady || active.allDone);
    }
    if (!this.missionCard) return;
    this.trackingSignal = active.trackingSignal;
    this.missionCard.classList.toggle('tracking-signal', active.trackingSignal);
    this.missionCard.classList.toggle('finale-ready', active.finaleReady);
    this.missionCard.classList.toggle('completed', active.allDone);
    if (this.mcKicker) this.mcKicker.textContent = active.kicker;
    if (this.mcTitle) this.mcTitle.textContent = active.title;
    if (this.mcBarFill) this.mcBarFill.style.width = `${active.progressPct}%`;
    if (!this.mcTasks) return;
    if (active.mode === 'survey') {
      this.mcTasks.innerHTML = '<li><button type="button" class="mc-task-btn"><span class="mc-ico">◆</span><span></span></button></li>';
      this.mcTasks.querySelector('span:last-child').textContent = active.objective;
      this.mcTasks.querySelector('button').onclick = () => this.openHub('galaxy');
      return;
    }
    if (active.mode === 'lastLight') {
      this.mcTasks.innerHTML = '<li><button type="button" class="mc-task-btn"><span class="mc-ico">◆</span><span></span></button></li>';
      this.mcTasks.querySelector('span:last-child').textContent = active.objective;
      this.mcTasks.querySelector('button').onclick = () => this.openReceiver();
      return;
    }

    const ch = state.active;
    this.mcTasks.innerHTML = ch.tasks.map((t) => {
      const inner = `
        <span class="mc-ico">${t.done ? '✓' : '○'}</span>
        <span>${this.words(t.label)}</span>
        ${t.progress ? `<span class="mc-prog">${t.progress}</span>` : ''}`;
      return t.done
        ? `<li class="done" data-task-id="${t.id}">${inner}</li>`
        : `<li data-task-id="${t.id}"><button type="button" class="mc-task-btn" data-task-id="${t.id}" title="Click for step-by-step hint">${inner}</button></li>`;
    }).join('');
    this.mcTasks.querySelectorAll('.mc-task-btn').forEach((btn) => {
      btn.addEventListener('click', () => this.toggleHelp(true, btn.getAttribute('data-task-id')));
    });
  }

  setCodexTab(tab) {
    this.codexTab = tab || 'missions';
    document.querySelectorAll('.codex-tab').forEach((btn) => {
      const active = btn.getAttribute('data-tab') === this.codexTab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
      if (active) this.codexBody?.setAttribute('aria-labelledby', btn.id);
    });
    this._scrollActiveCodexTab();
    if (this._lastCodexArgs) {
      const { codex, waypoints, onPin, missionState } = this._lastCodexArgs;
      this.renderCodex(codex, waypoints, onPin, missionState);
    }
    this._syncCodexTabFades();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => this._syncCodexTabFades());
    }
  }

  // The strip scrolls on phones with its scrollbar hidden.
  _scrollActiveCodexTab({ instant = false } = {}) {
    const btn = this.codexModal?.querySelector('.codex-tab.active');
    scrollActiveTabIntoView({
      root: this.codexModal,
      tabs: btn?.parentElement,
      activeTab: btn,
      instant,
      onSync: () => this._syncCodexTabFades(),
    });
  }

  _bindTap(btn, onTap) {
    if (!btn) return;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onTap();
    });
    // Keyboard and screen-reader activation arrive as a click with no pointer press.
    btn.addEventListener('click', (e) => {
      if (e.detail === 0) onTap();
    });
  }

  _bindHold(btn, onDown, onUp) {
    if (!btn) return () => {};
    let activeId = null;
    const release = () => {
      if (activeId === null) return;
      activeId = null;
      btn.classList.remove('pressed');
      onUp();
    };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (activeId !== null) return;
      activeId = e.pointerId;
      btn.classList.add('pressed');
      try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      onDown();
    });
    const end = (e) => { if (e.pointerId === activeId) release(); };
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointercancel', end);
    btn.addEventListener('lostpointercapture', end);
    return release;
  }

  // Presentational only: the helmet lamp state lives in eva.js, so main.js
  // refreshes this every frame to keep the button honest for every toggle path.
  setLampState(on) {
    this._lamp = !!on;
    this.lampBtn?.setAttribute('aria-pressed', String(this._lamp));
  }

  setFireRelease(fn) {
    this._releaseFire = typeof fn === 'function' ? fn : () => {};
  }

  releaseHeldTouch() {
    this._releaseJump?.();
    this._releaseDown?.();
    this._releaseDrift?.();
    this._releaseMissile?.();
    this._releaseFire?.();
  }

  setMode(mode) {
    this._mode = mode;
    this._touchCtx = {};
    this.releaseHeldTouch();
    const controllable = mode === 'walk' || mode === 'drive' || mode === 'fly' || mode === 'eva' || mode === 'ride';
    const climbs = mode === 'fly' || mode === 'eva' || mode === 'ride';
    if (this.jumpBtn) {
      this.jumpBtn.hidden = !this.isTouch || !controllable;
      this.jumpBtn.textContent = mode === 'drive' ? 'EXIT' : climbs ? 'UP' : 'JUMP';
    }
    if (this.downBtn) this.downBtn.hidden = !this.isTouch || !climbs;
    if (this.camBtn) {
      const showCam = this.isTouch && mode === 'fly';
      this.camBtn.hidden = !showCam;
      if (!showCam) this.camBtn.setAttribute('aria-pressed', 'false');
    }
    if (this.lampBtn) {
      const showLamp = this.isTouch && (mode === 'eva' || mode === 'drive');
      this.lampBtn.hidden = !showLamp;
      this.lampBtn.textContent = mode === 'drive' ? 'LIGHTS' : 'LAMP';
      // never show a stale pressed state from a previous spacewalk or drive
      if (!showLamp) this.setLampState(false);
    }
    if (this.driftBtn) this.driftBtn.hidden = !this.isTouch || mode !== 'drive';
    if (this.dashBtn) this.dashBtn.hidden = true;
    if (this.slamBtn) this.slamBtn.hidden = true;
    if (this.bikeBtn) this.bikeBtn.hidden = true;
    if (this.buildBtn) this.buildBtn.hidden = true;
    if (this.fragBtn) this.fragBtn.hidden = true;
    if (this.frameBtn) this.frameBtn.hidden = true;
    if (this.ventBtn) this.ventBtn.hidden = true;
    if (this.missileBtn) this.missileBtn.hidden = true;
    if (this.swapWeaponBtn) this.swapWeaponBtn.hidden = true;
    if (this.rollBtn) this.rollBtn.hidden = true;
    if (this.visorBtn) this.visorBtn.hidden = true;
    if (this.fireBtn && (!this.isTouch || (mode !== 'walk' && mode !== 'drive' && mode !== 'fly'))) {
      this.fireBtn.hidden = true;
    }
    document.body.classList.toggle('eva-active', mode === 'eva');
    document.body.classList.toggle('drive-active', mode === 'drive');
    if (this.scanBtn) this.scanBtn.hidden = !this.isTouch || !controllable;
    if (this.reticle) {
      this.reticle.classList.toggle('hidden', mode !== 'walk' && mode !== 'eva');
    }
  }

  _syncFlyActionSlot() {
    const air = this._mode === 'fly' && Boolean(this._touchCtx.air);
    const action = this.isTouch ? this._action : null;
    // Keep MISSILE available during active orbital combat unless docking in the corridor.
    const keepMissile = air && Boolean(this._touchCtx.combat) && action?.label !== 'DOCK';
    const showAction = Boolean(action) && !keepMissile;
    if (this.actionBtn) {
      if (this.actionBtn.hidden === showAction) this.actionBtn.hidden = !showAction;
      if (showAction && this.actionBtn.textContent !== action.label) this.actionBtn.textContent = action.label;
    }
    if (this.missileBtn) {
      const showMissile = air && !showAction;
      if (this.missileBtn.hidden === showMissile) {
        this.missileBtn.hidden = !showMissile;
        if (!showMissile) this._releaseMissile?.();
      }
    }
  }

  // Updates mode-scoped touch buttons each frame, touching the DOM only on change.
  setTouchContext({
    exo = false,
    airborne = false,
    canVent = false,
    visorReady = false,
    visorOn = false,
    tool = null,
    roverLights = false,
    shuttleAirborne = false,
    shuttleWeapon = 'cannon',
    shuttleCockpit = false,
    shuttleCombat = false,
  } = {}) {
    if (!this.isTouch) return;
    const prev = this._touchCtx;
    const set = (k, v, fn) => { if (prev[k] !== v) { prev[k] = v; fn(v); } };
    const mode = this._mode;
    const showExo = mode === 'walk' && Boolean(exo);
    const showVent = mode === 'walk' && Boolean(canVent);
    const showAir = mode === 'fly' && Boolean(shuttleAirborne);
    const showFire = (mode === 'walk' && Boolean(tool)) || mode === 'drive' || showAir;
    const fireLabel = mode === 'walk'
      ? (tool === 'multitool' ? 'MINE' : tool === 'grapple' ? 'HOOK' : 'FIRE')
      : (mode === 'fly' && shuttleWeapon === 'beam' ? 'BEAM' : 'FIRE');

    set('exo', showExo, (v) => {
      if (this.dashBtn) this.dashBtn.hidden = !v;
      if (this.slamBtn) this.slamBtn.hidden = !v;
      if (this.bikeBtn) this.bikeBtn.hidden = !v;
      if (this.buildBtn) this.buildBtn.hidden = !v;
    });
    const showBlasterTouch = mode === 'walk' && tool === 'blaster';
    set('blasterTouch', showBlasterTouch, (v) => {
      if (this.fragBtn) this.fragBtn.hidden = !v;
      if (this.frameBtn) this.frameBtn.hidden = !v;
    });
    set('slamLabel', airborne ? 'SLAM' : 'SLIDE', (label) => {
      if (this.slamBtn) this.slamBtn.textContent = label;
    });
    set('vent', showVent, (v) => {
      if (this.ventBtn) this.ventBtn.hidden = !v;
    });
    set('visor', mode === 'walk' && Boolean(visorReady), (v) => {
      if (this.visorBtn) this.visorBtn.hidden = !v;
    });
    set('visorOn', Boolean(visorOn), (v) => this.visorBtn?.setAttribute('aria-pressed', String(v)));
    set('air', showAir, (v) => {
      this._syncFlyActionSlot();
      if (this.swapWeaponBtn) this.swapWeaponBtn.hidden = !v;
      if (this.rollBtn) this.rollBtn.hidden = !v;
      if (!v && mode === 'fly') this._releaseFire?.();
    });
    set('combat', showAir && Boolean(shuttleCombat), () => {
      this._syncFlyActionSlot();
    });
    set('shuttleCockpit', mode === 'fly' && Boolean(shuttleCockpit), (v) => {
      this.camBtn?.setAttribute('aria-pressed', String(v));
    });
    set('fire', showFire, (v) => {
      if (this.fireBtn) this.fireBtn.hidden = !v;
      if (!v) this._releaseFire?.();
    });
    set('fireLabel', fireLabel, (label) => {
      if (this.fireBtn) this.fireBtn.textContent = label;
    });
    if (mode === 'drive') this.setLampState(roverLights);
  }

  setAction(action) {
    this._action = action;
    if (!this.actionBtn) return;
    if (this._mode === 'fly') {
      this._syncFlyActionSlot();
      return;
    }
    if (!this.isTouch || !action || (this._mode === 'drive' && action.label === 'EXIT')) { // JUMP already says EXIT
      if (!this.actionBtn.hidden) this.actionBtn.hidden = true;
      return;
    }
    if (this.actionBtn.hidden) this.actionBtn.hidden = false;
    if (this.actionBtn.textContent !== action.label) this.actionBtn.textContent = action.label;
  }

  // Whether a point is on the prompt, give or take a fingertip.
  onPrompt(x, y) {
    if (!this.interactPrompt || this.interactPrompt.hidden) return false;
    const r = this.interactPrompt.getBoundingClientRect();
    return r.width > 0 && x > r.left - 14 && x < r.right + 14 && y > r.top - 40 && y < r.bottom + 14;
  }

  // A ring under the finger that just used something.
  tapRing(x, y) {
    const ring = this._ring ??= document.body.appendChild(Object.assign(document.createElement('i'), { className: 'tap-ring' }));
    ring.style.left = `${x}px`;
    ring.style.top = `${y}px`;
    ring.classList.remove('on');
    void ring.offsetWidth; // start over
    ring.classList.add('on');
  }

  setInteractPrompt(target) {
    if (!this.reticle || !this.interactPrompt) return;
    if (!target) {
      this.reticle.classList.remove('targeted');
      if (this._mode !== 'walk' && this._mode !== 'eva') this.reticle.classList.add('hidden');
      if (!this.interactPrompt.hidden) this.interactPrompt.hidden = true;
      return;
    }
    this.reticle.classList.remove('hidden');
    this.reticle.classList.add('targeted');
    this.interactPrompt.hidden = false;
    // On touch the action button beside it already names the action; explicit null/empty key also omits the keycap.
    const hideKey = target.key === null || target.key === '' || (this.isTouch && !this.padPrompts);
    this.promptKey.hidden = hideKey;
    if (!hideKey) {
      const key = this.padPrompts ? padPromptKey(target.key || 'E', this.padProfile) : (target.key || 'E');
      if (this.promptKey.textContent !== key) this.promptKey.textContent = key;
      this.promptKey.classList.toggle('ps-glyph', Boolean(this.padPrompts && this.padProfile === 'playstation'));
    }
    if (this.promptText.textContent !== target.label) this.promptText.textContent = target.label;
  }

  setZoneBanner(title, sub) {
    this.notifications.setZoneBanner(title, sub);
  }

  // Hide any toast and drop everything queued/in-flight — a New expedition must
  // not keep the previous expedition's celebratory toasts on screen.
  clearToasts() {
    this.notifications.clearToasts();
  }

  showToast(kicker, body, tone = 'default') {
    this.notifications.showToast(kicker, body, tone);
  }

  // markers: [{ id, x, y (px), label, kind, edge, angle (rad, arrow direction when edge), pinged }]
  updateNavMarkers(markers = []) {
    const root = this.navMarkers || (this.navMarkers = document.getElementById('navMarkers'));
    if (!root) return;
    this._navEls ??= new Map();
    const vw = window.innerWidth, vh = window.innerHeight;
    const [left, right, top = 0, bottom = 0] = this._sides || [0, 0];
    const bounds = { left: left + 8, right: vw - right - 8, top: top + 60, bottom: vh - bottom - 18 };
    const seen = new Set(), prompt = this.interactPrompt, placed = [];
    // Keep the reticle visible even when nothing is in range. A prompt also
    // needs its touch target clear, including the space above its text.
    const blocked = this._navBlocks.slice();
    blocked.push({ left: vw / 2 - 24, right: vw / 2 + 24, top: vh / 2 - 24, bottom: vh / 2 + 24 });
    if (prompt && !prompt.hidden) {
      const w = (this._promptHalfW || 90) + 14;
      blocked.push({ left: vw / 2 - w, right: vw / 2 + w, top: vh / 2 - 20, bottom: vh / 2 + Math.max(34, Math.min(96, vh * 0.1) + 10) + (this._promptH || 34) });
    }
    for (const m of markers) {
      seen.add(m.id);
      let el = this._navEls.get(m.id);
      if (!el) {
        el = document.createElement('div');
        el.innerHTML = '<div class="nm-icon"></div><div class="nm-label"></div>';
        const label = el.lastChild.style;
        label.maxWidth = 'calc(100vw - var(--sl) - var(--sr) - 16px)';
        label.overflow = 'hidden';
        label.textOverflow = 'ellipsis';
        root.appendChild(el);
        this._navEls.set(m.id, el);
        this._navMarkerRO?.observe(el);
      }
      const cls = `nav-marker ${m.kind || 'poi'}${m.edge ? ' edge' : ''}${m.pinged ? ' pinged' : ''}`;
      if (el.className !== cls) el.className = cls;
      const icon = el.firstChild;
      const iconCls = m.edge ? 'nm-icon nm-arrow' : 'nm-icon nm-diamond';
      if (icon.className !== iconCls) icon.className = iconCls;
      const iconTransform = m.edge ? `rotate(${m.angle}rad)` : '';
      if (el._iconTransform !== iconTransform) {
        icon.style.transform = iconTransform;
        el._iconTransform = iconTransform;
      }
      if (el.lastChild.textContent !== m.label) el.lastChild.textContent = m.label;
      // Keep a stationary arrow under the fingertip when a notice fades
      // between touch-down and touch-up. Turning away releases the anchor.
      const arrow = m.edge && this.isTouch;
      const held = arrow && !el.hidden && el._anchor && el._anchor.width === el._halfW
        && Math.abs(el._anchor.x - m.x) < 8 && Math.abs(el._anchor.y - m.y) < 8;
      const wantedX = held ? el._anchor.screenX : m.x;
      const wantedY = held ? el._anchor.screenY : arrow ? Math.max(vh * 0.36, Math.min(vh * 0.58, m.y))
        : m.kind === 'guide' && !m.edge ? m.y - 46 : m.y;
      // On a crowded phone keep the bearing and its tap target even when
      // there's no room for text. Visibility keeps the full size observable.
      const full = fitMarker(wantedX, wantedY, el._halfW || 60, el._markerH || 41, bounds, blocked);
      const spot = full || fitMarker(wantedX, wantedY, 12, 22, bounds, blocked);
      if (el.hidden !== !spot) el.hidden = !spot;
      if (!spot) continue;
      if (el._compact !== !full) {
        el._compact = !full;
        el.lastChild.style.visibility = full ? '' : 'hidden';
      }
      const { x, y, half, height } = spot;
      if (!held) el._anchor = arrow ? { x: m.x, y: m.y, width: el._halfW } : null;
      if (arrow) { el._anchor.screenX = x; el._anchor.screenY = y; }
      blocked.push({ left: x - half, right: x + half, top: y - MARKER_Y, bottom: y - MARKER_Y + height });
      placed.push({ id: m.id, edge: m.edge, x, y, half, height });
      const transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -${MARKER_Y}px)`;
      if (el._transform !== transform) {
        el.style.transform = transform;
        el._transform = transform;
      }
    }
    for (const [id, el] of this._navEls) if (!seen.has(id) && !el.hidden) el.hidden = true;
    this._placed = placed;
  }

  // The marker at a point, give or take a fingertip.
  markerAt(x, y) {
    if (this._chapterCard?.classList.contains('show')) return;
    return this._placed?.find((p) => Math.abs(x - p.x) < Math.max(22, p.half + 8)
      && y > p.y - MARKER_Y - 8 && y < p.y - MARKER_Y + Math.max(36, p.height + 8));
  }

  updateCompass(show, headingRad, markers = []) {
    if (!this.compass || !this.compassTrack) return;
    if (!show) {
      if (!this.compass.hidden) this.compass.hidden = true;
      return;
    }
    if (this.compass.hidden) this.compass.hidden = false;
    const span = 1.65;
    const norm = (a) => {
      let d = ((a + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (d < -Math.PI) d += Math.PI * 2;
      return d;
    };
    const cardinals = [
      { label: 'N', ang: 0 },
      { label: 'E', ang: Math.PI / 2 },
      { label: 'S', ang: Math.PI },
      { label: 'W', ang: -Math.PI / 2 },
    ];
    const items = [];
    for (const c of cardinals) {
      const diff = norm(c.ang - headingRad);
      if (Math.abs(diff) > span) continue;
      items.push({ pct: 50 + (diff / span) * 46, cls: 'cardinal', text: c.label, prio: 2 });
    }
    for (const m of markers) {
      const diff = norm(m.bearing - headingRad);
      if (Math.abs(diff) > span) continue;
      const prio = m.kind === 'pinned' ? 3 : m.kind === 'crystal' ? 1 : 0;
      items.push({ pct: 50 + (diff / span) * 46, cls: m.kind || 'poi', text: `◆ ${m.label}`, prio });
    }
    items.sort((a, b) => b.prio - a.prio);
    const placed = [];
    for (const it of items) {
      const crowded = placed.some((p) => Math.abs(p.pct - it.pct) < (it.cls === 'cardinal' ? 8 : 18));
      if (crowded) {
        if (it.cls !== 'cardinal' && !placed.some((p) => Math.abs(p.pct - it.pct) < 5)) {
          placed.push({ ...it, text: '◆' });
        }
        continue;
      }
      placed.push(it);
    }
    const pool = this._compassPool ??= [];
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      const cls = `compass-item ${p.cls}`;
      const left = `${p.pct.toFixed(1)}%`;
      const text = p.text;
      let slot = pool[i];
      if (!slot) {
        const el = document.createElement('span');
        this.compassTrack.appendChild(el);
        slot = { el, cls: '', left: '', text: '', hidden: false };
        pool.push(slot);
      }
      if (slot.hidden) { slot.el.hidden = false; slot.hidden = false; }
      if (slot.cls !== cls) { slot.el.className = cls; slot.cls = cls; }
      if (slot.left !== left) { slot.el.style.left = left; slot.left = left; }
      if (slot.text !== text) { slot.el.textContent = text; slot.text = text; }
    }
    for (let i = placed.length; i < pool.length; i++) {
      const slot = pool[i];
      if (!slot.hidden) { slot.el.hidden = true; slot.hidden = true; }
    }
  }

  renderCodex(codex, waypoints = [], onPin = null, missionState = null) {
    keepFocus(this.codexBody, () => this._renderCodex(codex, waypoints, onPin, missionState));
    this._syncCodexBodyFade();
  }

  _renderCodex(codex, waypoints, onPin, missionState) {
    if (!codex) return;
    this._lastCodexArgs = { codex, waypoints, onPin, missionState };
    const sum = codex.summary();
    if (this.codexBadge) this.codexBadge.textContent = `${sum.score}/${sum.maxScore}`;
    if (missionState && this.codexRankBadge) {
      this.codexRankBadge.textContent = `RANK ${missionState.rank.tier} · ${missionState.rank.title}`;
    }
    if (!this.codexModal || this.codexModal.hidden) return;

    this.codexStats.innerHTML = [
      [sum.zones, sum.totalZones, 'ZONES'],
      [sum.crystalTypes, sum.totalCrystalTypes, 'SPECIES'],
      [sum.logs, sum.totalLogs, 'LOGS'],
      [sum.gates, sum.totalGates, 'GATES'],
      [sum.milestones, sum.totalMilestones, 'GOALS'],
    ].map(([a, b, lbl]) => `<div class="stat-box"><div class="stat-num">${a}/${b}</div><div class="stat-lbl">${lbl}</div></div>`).join('');

    if (this.codexTab === 'lastLight') {
      this._renderReceiverPanel(codex);
      return;
    }
    if (this.codexTab === 'missions' && missionState) {
      const active = this._activeMission || resolveActiveMission(missionState, this._activeMissionOp, this._activeMissionSurvey);
      const trackerStrip = active ? `
        <div class="codex-tracker-strip">
          <span class="codex-tracker-text">ACTIVE TRACKER: ${active.trackerSummary}</span>
          <button type="button" class="codex-tracker-help" data-codex-help="1">Open Step-by-Step Help (?)</button>
        </div>` : '';
      const chHtml = missionState.chapters.map((ch) => {
        if (ch.locked) return `<div class="chapter-card">
          <div class="ch-top">
            <div class="ch-name">Chapter ${ch.num}: ${ch.title}</div>
            <div class="ch-status">LOCKED</div>
          </div>
          <div class="ch-hint">Finish Chapter ${ch.num - 1} to unlock.</div>
        </div>`;
        const cls = ch.done ? 'done' : (ch.id === missionState.active.id ? 'active' : '');
        const tasksHtml = ch.tasks.map((t) => {
          if (t.done) {
            return `<li class="done" data-task-id="${t.id}">
              <span class="mc-ico">✓</span>
              <span>${this.words(t.label)}</span>
              ${t.progress ? `<span class="mc-prog">${t.progress}</span>` : ''}
            </li>`;
          }
          const pinId = getTaskPinId(t);
          const isPinned = Boolean(pinId && codex.pinnedWaypoint === pinId);
          return `<li class="codex-task-row" data-task-id="${t.id}">
            <button type="button" class="mc-task-btn" data-task-id="${t.id}" title="Open step-by-step hint">
              <span class="mc-ico">○</span>
              <span class="codex-task-label">${this.words(t.label)}</span>
              ${t.progress ? `<span class="mc-prog">${t.progress}</span>` : ''}
              <span class="codex-task-hint-pill" aria-hidden="true">HINT</span>
            </button>
            ${pinId ? `<button type="button" class="codex-task-pin${isPinned ? ' active' : ''}" data-pin-task="${t.id}" data-codex-pin="${pinId}" aria-pressed="${isPinned}" title="${isPinned ? 'Unpin compass waypoint' : 'Pin compass waypoint'}">${isPinned ? '★ PINNED' : '★ PIN'}</button>` : ''}
          </li>`;
        }).join('');
        return `<div class="chapter-card ${cls}">
          <div class="ch-top">
            <div class="ch-name">Chapter ${ch.num}: ${ch.title}</div>
            <div class="ch-status">${ch.done ? '✓ COMPLETE' : `${ch.doneCount}/${ch.totalCount}`}</div>
          </div>
          <div class="ch-hint">${this.words(ch.hint)}</div>
          <ul class="mc-tasks codex-mc-tasks">${tasksHtml}</ul>
        </div>`;
      }).join('');
      this.codexBody.innerHTML = `
        <div class="codex-sec">
          <h3>Operation Harmonic Dawn (${missionState.completedCount}/${missionState.totalChapters} Chapters)</h3>
          ${trackerStrip}
          <div style="display:grid;gap:10px">${chHtml}</div>
        </div>
      `;
      this.codexBody.querySelector('[data-codex-help]')?.addEventListener('click', () => {
        this.toggleCodex(false);
        this.toggleHelp(true);
      });
      this.codexBody.querySelectorAll('.mc-task-btn[data-task-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const taskId = btn.getAttribute('data-task-id');
          this.toggleCodex(false);
          this.toggleHelp(true, taskId);
        });
      });
      this.codexBody.querySelectorAll('[data-codex-pin]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const wpId = btn.getAttribute('data-codex-pin');
          if (onPin) onPin(wpId);
          else this.handlers.onPinWaypoint?.(wpId);
        });
      });
      return;
    }

    if (this.codexTab === 'zones') {
      const wpHtml = waypoints.map((w) =>
        `<button class="wp-btn${codex.pinnedWaypoint === w.id ? ' active' : ''}" data-wp="${w.id}" aria-pressed="${codex.pinnedWaypoint === w.id}" type="button">${codex.pinnedWaypoint === w.id ? '<span aria-hidden="true">★ </span>' : ''}${w.label}</button>`
      ).join('');
      const groupsHtml = ZONE_GROUPS.map((grp) => {
        const chips = grp.ids.map((id) => {
          const z = ZONE_TITLES[id];
          if (!z) return '';
          const vis = codex.zones.has(id);
          const goKey = ZONE_GO_MAP[id];
          return `<div class="zone-chip ${vis ? 'visited' : 'unvisited'}">
            <span>${vis ? '✓ ' : '○ '}${z.title}</span>
            ${goKey ? `<button class="zone-go" data-go="${goKey}" type="button">GO</button>` : ''}
          </div>`;
        }).join('');
        return `<div class="codex-sec"><h3>${grp.title}</h3><div class="zone-list">${chips}</div></div>`;
      }).join('');
      this.codexBody.innerHTML = `
        <div class="codex-sec"><h3>Pin Compass Waypoint</h3><div class="wp-row">${wpHtml}</div></div>
        ${groupsHtml}
      `;
      this.codexBody.querySelectorAll('[data-wp]').forEach((btn) => {
        btn.addEventListener('click', () => onPin?.(btn.getAttribute('data-wp')));
      });
      this.codexBody.querySelectorAll('[data-go]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const dest = btn.getAttribute('data-go');
          this.toggleCodex(false);
          this.handlers.onGo?.(dest);
        });
      });
      return;
    }

    if (this.codexTab === 'archive') {
      const crewIds = new Set(['cabin1', 'cabin2', 'cabin3', 'cabin4', 'relay']);
      const fieldHints = {
        vespera: 'Sync the Vespera Shard orbital monolith in the belt',
        halcyon: 'Scan Cryo-Comet Halcyon’s volatile core in orbit',
        monolith: 'Awaken the Obsidian Monolith on the northern frontier',
        observatory: 'Sync the Sunken Observatory astrolabe on Serath',
        overlord: 'Defeat the Sovereign Warden Overlord at the Sovereign Vault, far northwest of Kestrel',
        raider: 'Engage and down a crimson orbital Raider in the belt',
        leviathan: 'Call and ride the Sky Leviathan above Serath',
        storm: 'Weather a live Crystal Storm on the Serath plains',
        canopy: 'Land on the three amber rings in the Fungal Grove · ' + codex.roosts.size + '/3',
      };
      const renderLog = (log) => {
        const found = codex.logs.has(log.id);
        const zoneTitle = ZONE_TITLES[log.id]?.title;
        const cabinHint = zoneTitle ? `Explore Shearwater ${zoneTitle} to recover` : 'Explore Shearwater Crew Quarters to recover';
        const hint = fieldHints[log.id] || (log.id === 'relay' ? 'Recover Derelict Relay KSO-R4 in the belt' : cabinHint);
        return `<div class="codex-item ${found ? 'found' : 'locked'}">
          <div class="codex-item-title">${found ? log.title : (crewIds.has(log.id) ? 'ENCRYPTED CREW LOG' : 'UNLOGGED FIELD ARCHIVE')}</div>
          <div class="codex-item-sub">${found ? `${log.author} · ${log.role}` : hint}</div>
          <p>${found ? log.body : (crewIds.has(log.id) ? 'Inspect the terminal screen to unlock this entry.' : 'Complete this frontier discovery to record the archive.')}</p>
        </div>`;
      };
      const allLogs = Object.values(CREW_LOGS);
      const crewLogs = allLogs.filter((l) => crewIds.has(l.id));
      const choirLogs = allLogs.filter((l) => !crewIds.has(l.id));
      const crewFound = crewLogs.filter((l) => codex.logs.has(l.id)).length;
      const choirFound = choirLogs.filter((l) => codex.logs.has(l.id)).length;
      const crystalsHtml = CRYSTAL_TYPES.map((c) => {
        const found = codex.crystalTypes.has(c.id);
        return `<div class="codex-item ${found ? 'found' : 'locked'}">
          <div class="codex-item-title">${found ? c.name : 'UNSCANNED SIGNATURE'}</div>
          <div class="codex-item-sub">${found ? c.band : this.words('Press Q on Serath to ping crystal fields')}</div>
          <p>${found ? c.note : this.words('Approach a glowing crystal formation on Serath and press E to scan.')}</p>
        </div>`;
      }).join('');
      this.codexBody.innerHTML = `
        <div class="codex-sec"><h3>Sol 125–126 Crew Logs &amp; Black Box (${crewFound}/${crewLogs.length})</h3><div class="codex-grid">${crewLogs.map(renderLog).join('')}</div></div>
        <div class="codex-sec"><h3>First Choir &amp; Field Archives (${choirFound}/${choirLogs.length})</h3><div class="codex-grid">${choirLogs.map(renderLog).join('')}</div></div>
        <div class="codex-sec"><h3>Crystal Resonance Catalogue (${sum.crystals} clusters · ${sum.crystalTypes}/${sum.totalCrystalTypes} species)</h3><div class="codex-grid">${crystalsHtml}</div></div>
      `;
      return;
    }

    // 'toys' tab
    const meds = CIRCUIT_MEDALS.filter((m) => codex.circuitMedals?.has(m.id));
    const mileHtml = Object.entries(MILESTONES).map(([key, m]) => {
      const found = codex.milestones.has(key);
      return `<div class="codex-item ${found ? 'found' : 'locked'}">
        <div class="codex-item-title">${found ? '✓ ' : '○ '}${m.title}</div>
        <p>${m.desc}</p>
      </div>`;
    }).join('');
    this.codexBody.innerHTML = this.words(`
      <div class="codex-sec">
        <h3>Playable World Toys &amp; Personal Records</h3>
        <div class="codex-grid">
          <div class="codex-item found">
            <div class="codex-item-title">HARMONIC GRAV-ORBS</div>
            <div class="codex-item-sub">BEST SCORE: ${codex.orbBest} GOAL${codex.orbBest === 1 ? '' : 'S'} · BEST STREAK: ×${codex.orbBestStreak} · GOLDEN: ×${codex.goldenGoals}</div>
            <p>Walk into or press E to launch the glowing 0.72G orbs in Kestrel Bay, the Shearwater Concourse or Mining Camp 04 through the floating holo-hoops. Chain goals without the orb settling to build a streak — ×3 earns the streak cascade, ×6 the grand dynasty flourish. A plain goal that sets a new personal best earns its own crystal-chime record fanfare and a NEW GRAV-ORB RECORD! banner. Break the chain and the next goal is worth triple in a golden window.</p>
          </div>
          <div class="codex-item found">
            <div class="codex-item-title">FIELD KIT</div>
            <div class="codex-item-sub">GEAR: ${codex.gear.size}/4 · UPGRADES: ${codex.upgrades.size}/${Object.keys(UPGRADES).length} · CACHES: ${codex.caches.size}/${CACHES.length}</div>
            <p>Four lockers on the surface hold a mining beam, a jetpack, a blaster and a grappling hook; each one marks the next on your compass. Feather the mining beam hot for faster cuts, and aim the blaster at a Warden's glowing eye to land critical interrupts. Mine crystals, boulders and Sungold for the workbench in your pack (B).</p>
          </div>
          <div class="codex-item found">
            <div class="codex-item-title">SERATH ROVER CIRCUIT</div>
            <div class="codex-item-sub">BEST LAP: ${codex.roverBestSec !== null ? `${codex.roverBestSec.toFixed(2)} s` : 'NOT YET SET'} · MEDALS: ${meds.length ? meds.map((m) => m.label).join(' · ') : 'NONE YET'}</div>
            <p>Board the Rover on the apron and drive through the glowing golden Start Gate to race all 5 checkpoint arches. The HUD shows your live medal pace — GOLD, SILVER or BRONZE — alongside the elapsed time and your best lap, and the next gate pulses in the projected medal's color while you race. A finished lap stamps a medal for its tier — GOLD at 13 s or better, SILVER at 19 s or better, BRONZE at 30 s or better — recorded under MEDALS above, and the first lap to earn a tier gets its own fanfare.</p>
          </div>
          <div class="codex-item found">
            <div class="codex-item-title">ECHO SHARDS OF RELAY KSO-R4</div>
            <div class="codex-item-sub">RECOVERED: ${codex.echoShards?.size ?? 0}/5</div>
            <p>Fly the Ibis-7 through the asteroid belt and slip within range of the five drifting holographic shards, one per Serath crystal species. Each recovery plays its species hum as a bright bell strike and is logged here — sweep all five for the Echo Hunter milestone.</p>
          </div>
          <div class="codex-item found">
            <div class="codex-item-title">STARCATCH — SHOOTING STARS</div>
            <div class="codex-item-sub">CAUGHT: ${Math.min(codex.starCatches?.size ?? 0, 3)}/3${codex.milestones?.has('skywatch') ? ' · SKYWATCHER ✦' : ''}</div>
            <p>Watch the sky for shooting stars streaking across it, aim the reticle at the comet's glowing head, and press <b>G</b> to catch it: a rising glass arpeggio, a persistent constellation etched along its path, and a counter here. Catch three comets for the Skywatcher milestone.</p>
          </div>
          <div class="codex-item found">
            <div class="codex-item-title">SERATH SIGNAL BELL</div>
            <div class="codex-item-sub">SPECIES: ${codex.resonance?.size ?? 0}/5 · STRIKES: ${codex.bellStrikes ?? 0}${codex.milestones?.has('carillon') ? ' · CARILLON ✦' : ''}</div>
            <p>Ring the glass signal bell in the Hangar Bay to sound the five Serath crystal species in order. Each strike lights the totem dot, swells the bell and sends a shimmer ring across the deck. Strike all five species for the Carillon milestone.</p>
          </div>
          <div class="codex-item found">
            <div class="codex-item-title">CRYSTAL HARMONIC SYNTH</div>
            <div class="codex-item-sub">STATUS: ${codex.synthCalibrated ? '✓ CALIBRATED' : 'UNCALIBRATED'}</div>
            <p>Press H anywhere (or visit Survey Lab) to jam on Serath’s 5 crystal frequencies and lock the 4-round harmonic signal.</p>
            <button class="btn accent" id="codexOpenSynth" style="margin-top:8px" type="button">Open Crystal Synth</button>
          </div>
          <div class="codex-item found">
            <div class="codex-item-title">HULL SENSOR SPACEWALK</div>
            <div class="codex-item-sub">ALIGNED: ${codex.hullNodes.size}/5 NODES</div>
            <p>Cycle the EVA airlock on Deck 02 (Life Support &amp; EVA) to float outside on a tether, then recalibrate the five amber sensor nodes around the hull. Q pings the nearest one.</p>
          </div>
          <div class="codex-item found">
            <div class="codex-item-title">ORBITAL BELT GATES</div>
            <div class="codex-item-sub">LOGGED: ${sum.gates}/${sum.totalGates} GATES</div>
            <p>Fly the Ibis-7 shuttle through the luminous boost rings ascending through Serath’s asteroid belt toward Shearwater.</p>
          </div>
        </div>
      </div>
      <div class="codex-sec"><h3>Expedition Milestones (${sum.milestones}/${sum.totalMilestones})</h3><div class="codex-grid">${mileHtml}</div></div>
    `);
    this.$('codexOpenSynth')?.addEventListener('click', () => {
      this.toggleCodex(false);
      this.toggleSynth(true);
    });
  }

  toggleCodex(force) {
    if (!this.codexModal) return;
    const open = force ?? this.codexModal.hidden;
    if (open && this.photoMode) this.togglePhotoMode(false);
    const wasOpen = !this.codexModal.hidden;
    this._setModal(this.codexModal, open);
    this.handlers.onCodexToggle?.(open);
    this._scrollActiveCodexTab({ instant: !wasOpen });
    this._syncCodexTabFades();
    this._syncCodexBodyFade();
    if (open && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        this._syncCodexTabFades();
        this._syncCodexBodyFade();
      });
    }
    this._notifyModal();
  }

  togglePhotoMode(force) {
    const active = document.activeElement;
    this.photoMode = force ?? !this.photoMode;
    document.body.classList.toggle('photo-mode', this.photoMode);
    // Photo Mode hides the HUD with visibility, and exiting hides #photoCapture;
    // move focus to the scene before hiding so focus is never stranded on an invisible control.
    if (this.photoMode && active && active !== document.body && getComputedStyle(active).visibility === 'hidden') {
      active.blur();
      this.$('scene')?.focus({ preventScroll: true });
    } else if (!this.photoMode && active && this.photoCaptureStrip?.contains(active)) {
      active.blur();
      this.$('scene')?.focus({ preventScroll: true });
    }
    if (this.photoCaptureStrip) this.photoCaptureStrip.setAttribute('aria-hidden', String(!this.photoMode));
    for (const id of ['photoCaptureBtn', 'photoExitBtn', 'photoFilterBtn', 'photoSun', 'photoFov']) {
      const el = this.$(id);
      if (el) el.tabIndex = this.photoMode ? 0 : -1;
    }
    if (this.photoMode) {
      if (this.photoSunInput) this.photoSunInput.value = String(this.settings.sun);
      if (this.photoFovInput) this.photoFovInput.value = String(this.settings.fov);
    } else {
      this.clearPhotoStatus();
      this.photoFilter = 0;
      if (this.photoFilterBtn) this.photoFilterBtn.textContent = 'FILTER: STANDARD';
      this.handlers.onPhotoStudio?.('reset', 0);
    }
  }

  showPhotoStatus(message, opts) {
    return this.notifications.showPhotoStatus(message, opts);
  }

  clearPhotoStatus() {
    this.notifications.clearPhotoStatus();
  }

  setPhotoCount(n) {
    const count = Math.max(0, Math.round(Number(n) || 0));
    if (!this.photoCount) return;
    this.photoCount.textContent = `${count} ${count === 1 ? 'PHOTO' : 'PHOTOS'}`;
  }

  setOutsideState(enabled, active, disabledReason = '') {
    if (!this.outsideBtn) return;
    const wantDisabled = !enabled;
    const label = active ? 'Back inside' : 'Outside view';
    const hint = wantDisabled ? (disabledReason || 'Available while walking aboard the Shearwater.') : '';
    const prev = this._outsideState;
    if (prev && prev.disabled === wantDisabled && prev.label === label && prev.hint === hint) return;
    this._outsideState = { disabled: wantDisabled, label, hint };
    if (this.outsideBtn.disabled !== wantDisabled) this.outsideBtn.disabled = wantDisabled;
    if (this.outsideBtn.textContent !== label) this.outsideBtn.textContent = label;
    if (wantDisabled) {
      if (this.outsideBtn.title !== hint) this.outsideBtn.title = hint;
    } else if (this.outsideBtn.title || this.outsideBtn.getAttribute?.('title')) {
      if (this.outsideBtn.removeAttribute) this.outsideBtn.removeAttribute('title');
      else this.outsideBtn.title = '';
    }
    if (this.outsideHint) {
      if (this.outsideHint.hidden !== !wantDisabled) this.outsideHint.hidden = !wantDisabled;
      if (hint && this.outsideHint.textContent !== hint) this.outsideHint.textContent = hint;
    }
  }

  showSkillFeedback(message, { skillId = '' } = {}) {
    if (this.skillFeedback) {
      const text = message ? String(message) : '';
      this.skillFeedback.textContent = text;
      this.skillFeedback.hidden = !text;
    }
    if (this._skillRejectTimer) {
      clearTimeout(this._skillRejectTimer);
      this._skillRejectTimer = null;
    }
    const grid = this.$('skillTreeGrid');
    if (!grid) return;
    const nodes = Array.from(grid.querySelectorAll('.skill-node'));
    for (const el of nodes) el.classList.remove('is-rejected');
    if (!skillId) return;
    const target = nodes.find((el) => el.dataset?.skillId === skillId);
    if (!target) return;
    void target.offsetWidth;
    target.classList.add('is-rejected');
    this._skillRejectTimer = setTimeout(() => {
      target.classList.remove('is-rejected');
      this._skillRejectTimer = null;
    }, 450);
  }

  clearSkillFeedback() {
    if (this._skillRejectTimer) {
      clearTimeout(this._skillRejectTimer);
      this._skillRejectTimer = null;
    }
    if (this.skillFeedback) {
      this.skillFeedback.textContent = '';
      this.skillFeedback.hidden = true;
    }
    const grid = this.$('skillTreeGrid');
    if (grid) {
      grid.querySelectorAll('.skill-node.is-rejected').forEach((el) => el.classList.remove('is-rejected'));
    }
  }

  resetTouchButtons() {
    this._releaseJump();
    this._releaseDown();
  }

  _refreshOutput(key) {
    const out = this.$(`${key}-out`);
    if (out && FORMAT[key]) out.value = FORMAT[key](this.settings[key]);
  }

  _syncVisualPreset() {
    const active = detectVisualPreset(this.settings);
    if (this.visualPresetGrid) this.visualPresetGrid.dataset.activePreset = active;
    if (this.visualPresetCustom) this.visualPresetCustom.hidden = active !== 'custom';
    for (const btn of this.visualPresetButtons ?? []) {
      setPressed(btn, btn.dataset.visualPreset === active);
    }
  }

  setAudioAvailable(available, reason = '') {
    this.audioUnavailable = !available;
    if (this.audioUnavailableNote) {
      this.audioUnavailableNote.hidden = available;
      this.audioUnavailableNote.textContent = reason
        ? `Browser audio is unavailable in this session (${reason}).`
        : 'Browser audio is unavailable in this session.';
    }
    this.audioMixCard?.classList.toggle('is-disabled', this.audioUnavailable);
    for (const key of AUDIO_INPUT_KEYS) {
      const el = this.inputs[key];
      if (el) el.disabled = this.audioUnavailable;
    }
  }

  sync() {
    for (const [key, el] of Object.entries(this.inputs)) {
      if (el.type === 'checkbox') el.checked = !!this.settings[key];
      else el.value = String(this.settings[key]);
      if (AUDIO_INPUT_KEYS.includes(key)) el.disabled = this.audioUnavailable;
      this._refreshOutput(key);
    }
    this._syncVisualPreset();
  }

  _syncHubExpanded() {
    const open = Boolean(this.panel && !this.panel.hidden);
    this.hubBtn?.setAttribute('aria-expanded', String(open));
  }

  _syncHubBodyFade() {
    const body = this.$('hubBody');
    if (!body || !this.panel || this.panel.hidden) return;
    const { canDown } = syncScrollFade(body);
    const hint = this.$('hubScrollHint');
    if (hint) hint.hidden = !canDown;
  }

  _syncCodexBodyFade() {
    if (!this.codexBody || !this.codexModal || this.codexModal.hidden) return;
    syncScrollFade(this.codexBody);
  }

  _syncHubTabFades() {
    syncTabStripScroll({
      root: this.panel,
      tabs: this.panel?.querySelector('.hub-tabs'),
      tabSelector: '.hub-tab',
      prevBtn: this.$('hubTabPrev'),
      nextBtn: this.$('hubTabNext'),
      track: this.$('hubTabsTrack'),
      thumb: this.$('hubTabsThumb'),
      fallbackFocus: this.$('panelClose'),
    });
  }

  _syncCodexTabFades() {
    syncTabStripScroll({
      root: this.codexModal,
      tabs: this.codexModal?.querySelector('.codex-tabs'),
      tabSelector: '.codex-tab',
      prevBtn: this.$('codexTabPrev'),
      nextBtn: this.$('codexTabNext'),
      track: this.$('codexTabsTrack'),
      thumb: this.$('codexTabsThumb'),
      fallbackFocus: this.$('codexClose'),
    });
  }

  _stepHubTabScroll(dir) {
    stepTabStripScroll({
      root: this.panel,
      tabs: this.panel?.querySelector('.hub-tabs'),
      dir,
      onSync: () => this._syncHubTabFades(),
    });
  }

  _stepCodexTabScroll(dir) {
    stepTabStripScroll({
      root: this.codexModal,
      tabs: this.codexModal?.querySelector('.codex-tabs'),
      dir,
      onSync: () => this._syncCodexTabFades(),
    });
  }

  _scrollActiveHubTab({ instant = false } = {}) {
    const btn = this.panel?.querySelector('.hub-tab.active');
    scrollActiveTabIntoView({
      root: this.panel,
      tabs: btn?.parentElement,
      activeTab: btn,
      instant,
      onSync: () => this._syncHubTabFades(),
    });
  }

  setHubTab(tab) {
    const valid = ['skills', 'starship', 'galaxy', 'world', 'settings', 'controls'];
    if (!valid.includes(tab)) return;
    if (tab !== 'settings') this._disarmResetAll?.();
    const focusedPane = document.activeElement?.closest('.hub-pane');
    const focusLeavesPane = focusedPane && focusedPane.dataset.hubPane !== tab;
    this.hubTab = tab;
    const focusedTab = document.activeElement?.closest('.hub-tab');
    const body = this.$('hubBody');
    this.panel?.querySelectorAll('.hub-tab').forEach((btn) => {
      const active = btn.dataset.hubTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
      if (active) {
        body?.setAttribute('aria-labelledby', btn.id);
        if ((focusedTab && this.panel.contains(focusedTab)) || focusLeavesPane) {
          btn.focus({ preventScroll: true });
        }
      }
    });
    this.panel?.querySelectorAll('.hub-pane').forEach((pane) => {
      pane.hidden = pane.dataset.hubPane !== tab;
    });
    this._syncHubExpanded();
    this._scrollActiveHubTab();
    const shell = this.panel?.querySelector('.hub-shell');
    if (shell) shell.scrollTop = 0;
    if (body) body.scrollTop = 0;
    if (tab === 'starship') {
      this.renderStarshipHangar();
      this.handlers.onHangarOpen?.();
    }
    if (tab === 'galaxy') this.handlers.onGalaxyOpen?.();
    if (tab === 'settings') this.handlers.onCheckAudio?.();
    this._syncHubBodyFade();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        this._syncHubTabFades();
        this._syncHubBodyFade();
      });
    }
  }

  openHub(tab = 'skills') {
    this.setHubTab(tab);
    this.togglePanel(true);
  }

  stepHubTab(dir) {
    const tabs = ['skills', 'starship', 'galaxy', 'world', 'settings', 'controls'];
    const i = tabs.indexOf(this.hubTab);
    this.setHubTab(tabs[(i + dir + tabs.length) % tabs.length]);
  }

  renderStarshipHangar() {
    keepFocus(this.panel, () => this._renderStarshipHangar());
  }

  _renderStarshipHangar() {
    const curClass = this.settings.shipClass || 'fighter';
    const curTheme = this.settings.shipTheme || 'kestrel';
    const spec = getShipClass(curClass);
    const nameEl = this.$('shipHeroName');
    const roleEl = this.$('shipHeroRole');
    const descEl = this.$('shipHeroDesc');
    const rankEl = this.$('shipHeroRank');
    if (nameEl) nameEl.textContent = spec.name;
    if (roleEl) roleEl.textContent = spec.role;
    if (descEl) descEl.textContent = spec.summary;
    if (rankEl) {
      rankEl.textContent = spec.classLabel;
      rankEl.classList.toggle('rank-a', spec.classCode === 'A');
    }

    const grid = this.$('shipClassGrid');
    if (grid) {
      const shortStatLabels = {
        damage: 'Damage',
        shield: 'Shield',
        hyperdrive: 'Warp',
        maneuver: 'Agility',
        cargo: 'Cargo',
      };
      grid.innerHTML = SHIP_CLASS_IDS.map((id) => {
        const sc = SHIP_CLASSES[id];
        const active = id === curClass;
        const mini = SHIP_STAT_META.map((m) => {
          const lbl = shortStatLabels[m.key] || m.label;
          const val = sc.stats[m.key] ?? 0;
          return `
          <div class="scc-mini-row" title="${m.label}: ${val} / 100" aria-label="${m.label}: ${val} out of 100">
            <span>${lbl}</span>
            <span class="scc-mini-track" aria-hidden="true"><i style="width:${val}%;background:${m.color}"></i></span>
            <span>${val}</span>
          </div>
        `;
        }).join('');
        return `<button type="button" class="ship-class-card ${active ? 'active' : ''}" data-ship-class="${id}">
          <div class="scc-top">
            <span class="scc-badge ${sc.classCode === 'A' ? 'rank-a' : ''}">${sc.classCode}</span>
            <span class="scc-tag">${active ? 'ACTIVE SHIP' : sc.classLabel}</span>
          </div>
          <div class="scc-name">${sc.name}</div>
          <div class="scc-role">${sc.role}</div>
          <div class="scc-mini-bars">${mini}</div>
        </button>`;
      }).join('');
      grid.querySelectorAll('.ship-class-card').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.shipClass;
          this.settings.shipClass = id;
          this.sync();
          this.handlers.onChange?.('shipClass', id);
          this.renderStarshipHangar();
        });
      });
    }

    const statsEl = this.$('shipStatsGrid');
    if (statsEl) {
      statsEl.innerHTML = SHIP_STAT_META.map((m) => {
        const val = spec.stats[m.key] ?? 0;
        return `<div class="ship-stat-row">
          <span class="ship-stat-lbl">${m.label}</span>
          <span class="ship-stat-val">${val} / 100</span>
          <span class="ship-stat-track"><i style="width:${val}%;background:${m.color}"></i></span>
        </div>`;
      }).join('');
    }

    const perksEl = this.$('shipPerksList');
    if (perksEl) {
      perksEl.innerHTML = spec.perks.map((p) => `<li>${p}</li>`).join('');
    }

    const sw = this.$('shipSwatches');
    if (sw) {
      sw.innerHTML = SHIP_THEME_IDS.map((id) => {
        const t = SHIP_THEMES[id];
        return `<button type="button" class="suit-swatch ${id === curTheme ? 'active' : ''}" aria-pressed="${id === curTheme}" data-ship-theme="${id}" title="${t.name}" aria-label="${t.name}">
          <i style="background:${t.swatch[0]}"></i>
          <i style="background:${t.swatch[1]}"></i>
          <i style="background:${t.swatch[2]}"></i>
        </button>`;
      }).join('');
      sw.querySelectorAll('.suit-swatch').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.shipTheme;
          this.settings.shipTheme = id;
          this.sync();
          this.handlers.onChange?.('shipTheme', id);
          this.renderStarshipHangar();
        });
      });
    }
  }

  renderGalaxyInspector(gal) {
    if (!gal) return;
    const isSys = gal.view === 'system';
    const hint = this.panel.querySelector('.galaxy-canvas-hint');
    if (hint) {
      const mode = this.padPrompts ? 'gamepad' : this.isTouch ? 'touch' : 'keyboard';
      hint.textContent = getGalaxyHint(mode, this.padProfile);
    }
    setPressed(this.$('galViewSystem'), isSys);
    setPressed(this.$('galViewGalaxy'), !isSys);
    const filtGrp = this.$('galFilterGroup');
    if (filtGrp) filtGrp.hidden = isSys;
    this.panel?.querySelectorAll('[data-gal-filter]').forEach((b) => {
      setPressed(b, b.dataset.galFilter === gal.filter);
    });

    const sel = gal.getSelected();
    const it = sel.item;
    const shipSpec = getShipClass(this.settings.shipClass || 'fighter');
    const box = this.$('galaxyInspect');
    if (box && it) {
      const isHere = !isSys && it.id === gal.currentSystemId;
      const visited = !isSys && gal.visitedSystems?.has(it.id);
      const route = sel.route;
      const relic = !isSys && gal.surveys?.[it.id];
      const resolved = relic && gal.fieldSurveys.has(it.id);
      const surveyHtml = relic ? `<div class="gal-route-box"><b>${resolved ? '✓ ' : ''}${relic.name}</b><br/>${resolved ? relic.observation : 'Mine a crystal vein and approach the relic within 85 m.'}</div>` : '';
      const meta = isSys
        ? [
          ['CLASS', it.kind],
          ['THREAT', it.threat],
          ['DRIVE', `${shipSpec.shortName} · Warp ${shipSpec.stats.hyperdrive}`],
        ]
        : [
          ['DISTANCE', it.ly === 0 ? 'HOME SYSTEM' : `${it.ly} LY`],
          ['PLANETS', `${it.planets} ${it.planets === 1 ? 'WORLD' : 'WORLDS'}`],
          ['ECONOMY', it.economy],
          ['CONFLICT', it.conflict],
        ];
      const routeHtml = !isSys && route && route.jumps > 0
        ? `<div class="gal-route-box">HYPERLANE ROUTE: <b>${route.jumps} ${route.jumps === 1 ? 'JUMP' : 'JUMPS'} · ${route.totalLy} LY</b><br/>${route.ids.map((id) => gal._starSystems.find((s) => s.id === id)?.name || id).join(' → ')}<br/>ACTIVE DRIVE: ${shipSpec.shortName.toUpperCase()} (${shipSpec.stats.hyperdrive}/100 HYPERDRIVE)</div>`
        : '';
      const cta = isSys
        ? `${gal.currentSystemId === 'solis-iv' ? 'PULSE JUMP' : 'RETURN TO SERATH'} · ${it.name.toUpperCase()}`
        : isHere
          ? '★ CURRENT SYSTEM · ENTER ORBIT'
          : `⚡ HYPER-WARP TO ${it.name.toUpperCase()}`;
      box.innerHTML = `
        <div class="hub-sec-kicker">${isSys ? 'ORBITAL TELEMETRY' : `STELLAR TELEMETRY · ${gal.visitedSystems?.size ?? 1}/${gal._starSystems.length} CHARTED`}</div>
        <div class="gal-title">${it.name}${visited ? '<span class="gal-visited-pill">CHARTED</span>' : ''}</div>
        <div class="gal-sub">${isSys ? it.kind : it.spectral}</div>
        <div class="gal-meta">${meta.map(([k, v]) => `<div class="gal-kv"><small>${k}</small><b>${v}</b></div>`).join('')}</div>
        ${surveyHtml}
        ${routeHtml}
        <div class="gal-tags">${(it.resources || []).map((r) => `<span class="gal-tag">${r}</span>`).join('')}</div>
        <p class="gal-desc">${it.desc}</p>
        <button id="galWarpBtn" class="btn accent" type="button" data-orig-label="${cta}"${this._galaxyWarpBusy ? ' disabled aria-busy="true"' : ''}>${this._galaxyWarpBusy ? 'LOADING ORBITAL SYSTEMS…' : cta}</button>
      `;
      this.$('galWarpBtn')?.addEventListener('click', () => {
        if (this._galaxyWarpBusy) return;
        this.handlers.onGalaxyWarp?.(sel);
      });
    }

    const qList = this.$('galaxyQuickList');
    if (qList) {
      const items = isSys ? gal._systemBodies : gal._starSystems.filter((s) => gal.matchesFilter(s));
      if (!items.length) {
        qList.innerHTML = `<div class="gal-empty-state">
          <p class="gal-empty-msg">No charted star systems match this filter.</p>
          <button type="button" id="galFilterResetBtn" class="gal-chip active">SHOW ALL STARS</button>
        </div>`;
        qList.querySelector('#galFilterResetBtn')?.addEventListener('click', () => {
          this.handlers.onGalaxyFilter?.('all');
        });
      } else {
        qList.innerHTML = items.map((o) => {
          const active = o.id === gal.selectedId;
          const visited = !isSys && gal.visitedSystems?.has(o.id);
          const tag = !isSys && o.id === gal.currentSystemId
            ? 'HERE'
            : isSys
              ? o.kind.split('·')[0].trim()
              : `${visited ? '✓ ' : ''}${o.ly} LY`;
          return `<button type="button" class="gal-quick-btn ${active ? 'active' : ''}" aria-pressed="${active}" data-gal-id="${o.id}">
            <span>${o.name}</span><small>${tag}</small>
          </button>`;
        }).join('');
        qList.querySelectorAll('[data-gal-id]').forEach((b) => {
          b.addEventListener('click', () => {
            gal.select(b.dataset.galId);
            this.$('galWarpBtn')?.focus();
          });
        });
      }
    }
    this._syncHubBodyFade?.();
  }

  setCockpitHud(data) {
    if (!this.cockpitHud) return;
    const hide = !data;
    if (this.cockpitHud.hidden !== hide) this.cockpitHud.hidden = hide;
    if (hide) return;
    const ck = this._ck ??= {};
    if (this.ckHorizon) {
      const deg = ((data.roll || 0) * 180) / Math.PI;
      const py = Math.max(-90, Math.min(90, (data.pitch || 0) * 120));
      const transform = `translateY(${py.toFixed(1)}px) rotate(${(-deg).toFixed(1)}deg)`;
      if (ck.horizon !== transform) {
        this.ckHorizon.style.transform = transform;
        ck.horizon = transform;
      }
    }
  }

  updatePadProfileUI(profile = 'xbox') {
    this.padProfile = profile;
    const g = PAD_GLYPHS[profile] || PAD_GLYPHS.xbox;
    const name = profile === 'playstation' ? 'PS5 DUALSENSE' : profile === 'nintendo' ? 'PRO CONTROLLER' : 'XBOX CONTROLLER';
    const pill = this.$('padPillText');
    if (pill) pill.textContent = `${name} · ${g.Menu.toUpperCase()} COMMAND HUB · ${g.View.toUpperCase()} SKILLS · ${g.R3} VIEW`;
    const closeGlyph = this.$('hubCloseGlyph');
    if (closeGlyph) closeGlyph.textContent = g.B;
    const photoCaptureGlyph = this.$('photoCaptureGlyph');
    if (photoCaptureGlyph) photoCaptureGlyph.textContent = g.A;
    const photoExitGlyph = this.$('photoExitGlyph');
    if (photoExitGlyph) photoExitGlyph.textContent = g.B;
    for (const [id, button] of Object.entries(BUILD_GLYPHS)) {
      const glyph = this.$(id);
      if (glyph) glyph.textContent = g[button];
    }
    const bL = this.$('hubBumperL');
    const bR = this.$('hubBumperR');
    if (bL) bL.textContent = g.LB;
    if (bR) bR.textContent = g.RB;
    const footPad = this.$('hubFootPad');
    if (footPad) footPad.textContent = `${g.LB} / ${g.RB} Switch Tabs · ${g.A} Select / Unlock · ${g.B} / ${g.Menu} / ${g.View} Close`;
    this._renderHubControls(profile);
  }

  _ensureHubControlsSwitcher(switcher) {
    if (!switcher || switcher.dataset.hubControlsBound === '1') return;
    switcher.dataset.hubControlsBound = '1';
    switcher.innerHTML = '';
    for (const m of INPUT_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `hubControlsTab-${m.id}`;
      btn.setAttribute('role', 'tab');
      btn.className = 'hub-ctrl-pill';
      btn.setAttribute('aria-controls', 'hubControlsBody');
      btn.setAttribute('aria-selected', 'false');
      btn.tabIndex = -1;
      btn.dataset.inputMode = m.id;
      btn.textContent = m.label;
      switcher.appendChild(btn);
    }
    const activate = (mode, { focus = false } = {}) => {
      if (!mode) return;
      this._hubControlsMode = mode;
      this._renderHubControls(this.padProfile || 'xbox');
      if (focus) switcher.querySelector(`[role="tab"][data-input-mode="${mode}"]`)?.focus();
    };
    switcher.addEventListener('click', (e) => {
      const btn = e.target.closest?.('[role="tab"][data-input-mode]');
      if (!btn || !switcher.contains(btn)) return;
      activate(btn.dataset.inputMode);
    });
    // WAI-ARIA tablist keyboard model: arrows/Home/End move focus and activate.
    switcher.addEventListener('keydown', (e) => {
      const tabs = [...switcher.querySelectorAll('[role="tab"][data-input-mode]')];
      const idx = tabs.indexOf(e.target);
      if (idx < 0) return;
      const n = tabs.length;
      let next;
      if (e.key === 'ArrowRight') next = (idx + 1) % n;
      else if (e.key === 'ArrowLeft') next = (idx - 1 + n) % n;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = n - 1;
      else return;
      e.preventDefault();
      activate(tabs[next].dataset.inputMode, { focus: true });
    });
  }

  _renderHubControls(profile = this.padProfile || 'xbox') {
    const box = this.$('hubControlsBody');
    if (!box) return;
    if (!box.hasAttribute('role')) box.setAttribute('role', 'tabpanel');
    const activeMode = this._hubControlsMode || (this.isTouch ? 'touch' : this.padPrompts ? 'controller' : 'keyboard');
    const switcher = this.$('hubControlsSwitcher');
    if (switcher) {
      this._ensureHubControlsSwitcher(switcher);
      const focusedInside = switcher.contains(document.activeElement);
      let activeBtn = null;
      for (const btn of switcher.querySelectorAll('[role="tab"][data-input-mode]')) {
        const active = btn.dataset.inputMode === activeMode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
        btn.tabIndex = active ? 0 : -1;
        if (active) {
          activeBtn = btn;
          box.setAttribute('aria-labelledby', btn.id);
        }
      }
      if (focusedInside && activeBtn && document.activeElement !== activeBtn) {
        activeBtn.focus();
      }
    }
    const renderBinding = (row) => {
      if (Array.isArray(row.keys)) {
        return `<span class="ctrl-keys">${row.keys.map((tok) => (
          tok === '/' ? '<span class="ctrl-sep">/</span>' : `<kbd class="ctrl-key">${tok}</kbd>`
        )).join('')}</span>`;
      }
      return `<span class="ctrl-key">${row.value}</span>`;
    };
    const cards = getHubControlCards(activeMode, profile);
    const html = cards.map((c) => (
      `<div class="hub-card"><div class="hub-sec-kicker">${c.title}</div>${c.rows.map((r) => (
        `<div class="ctrl-row"><span>${r.action}</span>${renderBinding(r)}</div>`
      )).join('')}</div>`
    )).join('');
    if (this._hubControlsHtml !== html) {
      this._hubControlsHtml = html;
      box.innerHTML = html;
    }
  }

  renderHub(codex, { pack } = {}) {
    keepFocus(this.panel, () => this._renderHub(codex, { pack }));
  }

  _renderHub(codex, { pack }) {
    if (!codex) return;
    const prog = computePilotProgress(codex);
    const mods = computeSkillMods(codex);
    const rankEl = this.$('hubRankTitle');
    const lvlEl = this.$('hubLevelPill');
    const spEl = this.$('hubSpPill');
    const spTop = this.$('skillsSpBadge');
    const xpTxt = this.$('hubXpText');
    const xpFill = this.$('hubXpFill');
    const respecBtn = this.$('respecSkillsBtn');

    if (rankEl) rankEl.textContent = prog.rank;
    if (lvlEl) lvlEl.textContent = `LVL ${prog.level}`;
    const ptUnit = prog.availablePoints === 1 ? 'Skill Pt' : 'Skill Pts';
    if (spEl) {
      spEl.textContent = prog.availablePoints > 0 ? `${prog.availablePoints} ${ptUnit} Ready` : `${prog.spentPoints}/${SKILLS.length} SKILLS`;
      spEl.classList.toggle('sp', prog.availablePoints > 0);
    }
    this._availableSkillPoints = prog.availablePoints;
    const hideSp = prog.availablePoints <= 0;
    const fullSpText = `${prog.availablePoints} ${ptUnit}`;
    const compactSpText = `${prog.availablePoints} ${prog.availablePoints === 1 ? 'Pt' : 'Pts'}`;
    for (const [badge, text] of [
      [spTop, fullSpText],
      [this.$('pauseSkillsSpBadge'), fullSpText],
      [this.$('pauseSpBadge'), compactSpText],
    ]) {
      if (!badge) continue;
      badge.hidden = hideSp;
      badge.textContent = text;
    }
    if (xpTxt) xpTxt.textContent = `${prog.xpInLevel} / ${prog.xpForNext} XP (${prog.xp} TOTAL)`;
    if (xpFill) xpFill.style.width = `${Math.min(100, Math.round((prog.xpInLevel / Math.max(1, prog.xpForNext)) * 100))}%`;
    if (respecBtn) respecBtn.disabled = prog.spentPoints === 0;

    // Render 3-Branch Interactive Skill Tree
    const grid = this.$('skillTreeGrid');
    if (grid) {
      grid.innerHTML = SKILL_BRANCHES.map((br) => {
        const nodes = SKILLS.filter((s) => s.branch === br.id).map((s) => {
          const st = skillState(codex, s.id);
          const badge = st === 'unlocked' ? 'ACTIVE' : st === 'available' ? 'UNLOCK · 1 PT' : st === 'need-sp' ? 'NEED 1 PT' : `REQUIRES TIER ${s.tier - 1}`;
          const badgeAria = st === 'unlocked'
            ? 'Skill unlocked'
            : st === 'available'
              ? 'Unlock for 1 skill point'
              : st === 'need-sp'
                ? 'Requires 1 skill point'
                : `Requires Tier ${s.tier - 1} skill in ${br.name}`;
          return `<button type="button" class="skill-node ${st}" data-skill-id="${s.id}" ${st === 'locked' || st === 'need-sp' ? 'aria-disabled="true"' : ''}>
            <div class="sn-top"><span class="sn-name">${s.name}</span><span class="sn-badge" aria-label="${badgeAria}">${badge}</span></div>
            <div class="sn-short">${s.short}</div>
            <div class="sn-desc">${s.desc}</div>
          </button>`;
        }).join('');
        return `<div class="skill-branch" style="--branch-color:${br.color}">
          <div class="sb-head"><div><div class="sb-title">${br.icon} ${br.name}</div><div class="sb-sub">${br.subtitle}</div></div></div>
          <div class="skill-nodes">${nodes}</div>
        </div>`;
      }).join('');
      grid.querySelectorAll('.skill-node').forEach((btn) => {
        btn.addEventListener('click', () => this.handlers.onUnlockSkill?.(btn.dataset.skillId));
      });
    }

    // Render Suit Theme Swatch Cards
    const sw = this.$('suitSwatches');
    if (sw) {
      const cur = this.settings.suitTheme || 'kestrel';
      sw.innerHTML = SUIT_PRESET_IDS.map((id) => {
        const p = SUIT_PRESETS[id];
        const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
        return `<button type="button" class="suit-swatch ${id === cur ? 'active' : ''}" aria-pressed="${id === cur}" data-suit-preset="${id}" title="${p.name}" aria-label="${p.name}">
          <i style="background:${hex(p.primary)}"></i>
          <i style="background:${hex(p.accent)}"></i>
          <i style="background:${hex(p.visor)}"></i>
        </button>`;
      }).join('');
      sw.querySelectorAll('.suit-swatch').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.suitPreset;
          this.settings.suitTheme = id;
          this.sync();
          this.handlers.onChange?.('suitTheme', id);
          this.renderHub(codex, { pack });
        });
      });
    }

    // Render Live Suit Telemetry Stats
    const stBox = this.$('suitStatsGrid');
    if (stBox) {
      const maxShield = (pack?.built('weave') ? 175 : 100) + mods.shieldBonus;
      const pacePct = Math.round(mods.speedMul * 100);
      const jetPct = Math.round((pack?.built('tanks') ? JET_BURN_SECONDS.tanks / JET_BURN_SECONDS.base : 1) * 100 * mods.jetMul);
      const blastPct = Math.round((pack?.built('coil') ? BLASTER_DAMAGE.coil / BLASTER_DAMAGE.base : 1) * 100 * mods.blasterDmgMul);
      const visorPct = Math.round(mods.visorSpeedMul * 100);
      const yieldPct = Math.round(mods.yieldMul * 100);
      const rows = [
        ['MAX SUIT SHIELD', `${maxShield} HP`, Math.min(100, (maxShield / 210) * 100)],
        ['EXO-SERVOS PACE', `${pacePct}%`, Math.min(100, pacePct / 1.3)],
        ['JETPACK ENDURANCE', `${jetPct}%`, Math.min(100, jetPct / 2.0)],
        ['BLASTER OUTPUT', `${blastPct}%`, Math.min(100, blastPct / 2.0)],
        ['ANALYSIS VISOR', `${visorPct}%`, Math.min(100, visorPct / 1.5)],
        ['RESOURCE YIELD', `${yieldPct}%`, Math.min(100, yieldPct / 1.5)],
      ];
      stBox.innerHTML = rows.map(([l, v, pct]) => `
        <div class="suit-stat-row">
          <span class="suit-stat-lbl">${l}</span>
          <span class="suit-stat-val">${v}</span>
          <span class="suit-stat-bar"><i style="width:${Math.round(pct)}%"></i></span>
        </div>
      `).join('');
    }
    this.renderStarshipHangar();
    this._renderHubControls(this.padProfile);
  }

  togglePanel(force) {
    if (!this.panel) return;
    const open = force ?? this.panel.hidden;
    if (open && this.photoMode) this.togglePhotoMode(false);
    const wasOpen = !this.panel.hidden;
    this._setModal(this.panel, open, { initial: this.panel.querySelector('.hub-tab.active') });
    if (open) {
      this._renderHubControls(this.padProfile);
      this.handlers.onRefreshHub?.();
      this._scrollActiveHubTab({ instant: !wasOpen });
      this._syncHubBodyFade();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          this._syncHubTabFades();
          this._syncHubBodyFade();
        });
      }
    } else {
      this.clearSkillFeedback();
    }
    this._syncHubExpanded();
    this._notifyModal();
    this.handlers.onPanel?.(open);
  }

  // Tear down every overlay and Photo Mode so a Title/New expedition
  // transition never carries a hidden HUD or stale modal into the next run.
  closeAllOverlays() {
    if (this.codexModal && !this.codexModal.hidden) this.toggleCodex(false);
    if (this.synthModal && !this.synthModal.hidden) this.toggleSynth(false);
    if (this.helpModal && !this.helpModal.hidden) this.toggleHelp(false);
    if (this.mapModal && !this.mapModal.hidden) this.toggleMap(false);
    if (this.packModal && !this.packModal.hidden) this.togglePack(false);
    if (this.finaleModal && !this.finaleModal.hidden) this.toggleFinale(false);
    if (this.panel && !this.panel.hidden) this.togglePanel(false);
    if (this.photoMode) this.togglePhotoMode(false);
  }

  // Instructions are written for the keyboard. Reword them for what is in use.
  words(text) {
    return this.padPrompts ? padText(text, this.padProfile) : keyText(text);
  }

  // The player picked up a controller, put it down or swapped it: reword what is open.
  refreshWording() {
    if (this.helpModal && !this.helpModal.hidden) this.handlers.onHelpOpen?.();
    if (this.codexModal && !this.codexModal.hidden && this._lastCodexArgs) {
      const { codex, waypoints, onPin, missionState } = this._lastCodexArgs;
      this.renderCodex(codex, waypoints, onPin, missionState);
    }
    if (this.synthStatus && this._synthRef) this.synthStatus.textContent = this.words(this._synthRef.status);
  }

  // On a phone the hint sits between the thumbs, so it bows out once it has
  // been read. New words bring it back; the same ones do not.
  setHint(text, { passing = false } = {}) {
    text = this.words(text);
    const hide = !text;
    if (this.hint.hidden !== hide) this.hint.hidden = hide;
    if (this.hint.textContent === text) return;
    this.hint.textContent = text;
    if (!this.isTouch || hide) return;
    const read = !passing && text === this._readHint;
    this.hint.classList.toggle('faded', read);
    this.notifications.cancelHintFade();
    if (!read && !passing) {
      this.notifications.scheduleHintFade(
        text,
        this._mode === 'walk' ? HINT_FADE_WALK_SEC : HINT_FADE_OTHER_SEC,
        (readText) => {
          this._readHint = readText;
          this.hint.classList.add('faded');
        },
      );
    }
  }
  setHud(text) {
    text = this.words(text);
    if (this.hud.textContent !== text) { this.hud.textContent = text; this.hud.hidden = !text; }
  }
  showFps(on) { this.fpsBox.hidden = !on; }
  setFps(n, calls) {
    this._lastFps = n;
    this._lastCalls = calls;
    const base = `${Math.round(n)} fps`;
    this.fpsBox.textContent = this.settings?.devTelemetry ? `${base} · ${calls} draw calls` : base;
  }
  refreshFps() {
    if (this._lastFps !== undefined) this.setFps(this._lastFps, this._lastCalls ?? 0);
  }
  flash(text) {
    this.notifications.flash(text, (worded, opts) => this.setHint(worded, opts));
  }

  joystickEvent(kind, x, y, dx, dy, run = false) {
    if (kind === 'hide') { this.joystick.hidden = true; return; }
    this.joystick.classList.toggle('run', run);
    this.joystick.dataset.far = { walk: 'RUN', drive: 'BOOST' }[this._mode] ?? ''; // what going past the ring does
    this.joystick.hidden = false;
    this.joystick.style.left = `${x}px`;
    this.joystick.style.top = `${y}px`;
    this.joystick.firstElementChild.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }

  setProgress(p, text) {
    const bar = this.$('loadingBar');
    if (bar) bar.style.width = `${Math.round(p * 100)}%`;
    const sub = this.$('loadingText');
    if (text && sub) sub.textContent = text;
  }
  setGalaxyWarpBusy(busy) {
    this._galaxyWarpBusy = Boolean(busy);
    const btn = this.$('galWarpBtn');
    if (!btn) return;
    if (this._galaxyWarpBusy) {
      if (!btn.dataset.origLabel) btn.dataset.origLabel = btn.textContent;
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.textContent = 'LOADING ORBITAL SYSTEMS…';
    } else {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      if (btn.dataset.origLabel) btn.textContent = btn.dataset.origLabel;
    }
  }

  showTransition(label = 'Loading destination…', subText = '') {
    if (!this.transitionOverlay) return;
    if (this.transitionLabel) this.transitionLabel.textContent = label || 'Loading destination…';
    if (this.transitionSub) {
      this.transitionSub.textContent = subText || '';
      this.transitionSub.hidden = !subText;
    }
    this.transitionOverlay.hidden = false;
  }

  hideTransition() {
    if (!this.transitionOverlay) return;
    this.transitionOverlay.hidden = true;
    if (this.transitionSub) {
      this.transitionSub.textContent = '';
      this.transitionSub.hidden = true;
    }
  }

  finishLoading() {
    if (!this.loading) return;
    this.loading.classList.add('done');
    const el = this.loading;
    setTimeout(() => el.remove(), 800);
  }
  fault(title, detail, message) {
    showFaultOverlay(title, detail, message);
  }
  clearFault() {
    const faultEl = this.$?.('fault') || this.faultEl;
    if (faultEl) {
      faultEl.hidden = true;
      releaseFocus(faultEl);
    }
    this.setMode(this._mode || 'walk');
    this.setAction(this._action);
  }
}
