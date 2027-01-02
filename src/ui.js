import { CRYSTAL_TYPES, CREW_LOGS, MILESTONES, ZONE_TITLES } from './codex.js';
import { STAR_SYSTEMS, SYNTH_CHANNELS, BOUNTY_BY_ID } from './worldData.js';
import { bountyStreakMultiplier, scaleBountyReward } from './bounties.js';
import {
  OPERATIONS, DIFFICULTIES, DIFFICULTY_IDS, DIFFICULTY_BY_ID,
  MUTATORS, mutatorRewardBonus, MEDAL_LABELS, formatOperationTime,
} from './operations.js';
import { CIRCUIT_MEDALS } from './circuitMedal.js';
import { createTerminalLoader, renderOptionalStatus } from './optionalView.js';
import { getContextualNote } from './missions.js';
import { bindTabs, trapFocus, releaseFocus, keepFocus, syncScrollFade } from './focusTrap.js';
import { createOverlayRegistry, MODAL_CLOSE_GLYPHS } from './overlayRegistry.js';
import { isTouch, keyText, padText } from './touchText.js';
import { UPGRADES, ITEMS } from './inventory.js';
import { CACHES } from './gearSites.js';
import { BUILD_GLYPHS, PAD_GLYPHS, padPromptKey } from './gamepad.js';
import { SUIT_PRESETS, SUIT_PRESET_IDS } from './player.js';
import {
  SHIP_CLASSES, SHIP_CLASS_IDS, SHIP_THEMES, SHIP_THEME_IDS, SHIP_STAT_META,
  SHIP_MODS, MAX_EQUIPPED_SHIP_MODS, effectiveShipSpec,
  shipModOwned, equippedShipModIds, craftShipModBlocked,
} from './ships.js';
import { computePilotProgress } from './skills.js';
import { renderPilot, PilotGains } from './pilot.js';
import {
  MENU_LABELS,
  getHelpControlRows,
  getInitialHint,
  getGalaxyHint,
  getSurveyMapAriaLabel,
  getSurveyMapNavigationHint,
} from './controlsRegistry.js';
import { HudNotificationCoordinator, HINT_FADE_WALK_SEC, HINT_FADE_OTHER_SEC } from './notifications.js';
import {
  DEFAULTS,
  bindFaultActions,
  showFaultOverlay,
  clearFaultOverlay,
  prefersReducedMotion,
} from './bootUi.js';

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
  exposure: (v) => v.toFixed(2), sun: (v) => v.toFixed(2),
  outline: (v) => v.toFixed(2), lineWeight: (v) => v.toFixed(1), steps: (v) => String(v),
  halftone: (v) => v.toFixed(2), grain: (v) => v.toFixed(3), volume: percent,
  musicLevel: percent, effectsLevel: percent, ambienceLevel: percent,
  glow: (v) => v.toFixed(2), vignette: (v) => v.toFixed(2), sensitivity: (v) => v.toFixed(2),
  deadzone: (v) => v.toFixed(2),
  meadow: (v) => v.toFixed(2),
  fov: (v) => String(Math.round(v)), resolution: (v) => v.toFixed(2),
};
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
const WORDED_TITLE_IDS = ['missionBtn', 'codexBtn', 'mapBtn', 'minimapBtn', 'packBtn', 'hubBtn', 'pauseBtn', 'mcCollapse', 'mcHelp'];

// Single canonical fast-travel destination list rendered in Command Hub WORLD & TRAVEL.
export const FAST_TRAVEL_DESTINATIONS = Object.freeze([
  { zoneId: 'bay', dest: 'bay', id: 'goBay', label: 'Kestrel Bay' },
  { zoneId: 'hallway', dest: 'hall', id: 'enterHall', label: 'Outpost Hallway' },
  { zoneId: 'pod', dest: 'pod', id: 'enterPod', label: 'Observation Pod' },
  { zoneId: 'miningCamp', dest: 'camp', id: 'goCamp', label: 'Mining Camp 04' },
  { zoneId: 'cabin', dest: 'ship', id: 'goShuttleCabin', label: 'Shuttle · Cabin' },
  { zoneId: 'cockpit', dest: 'fly', id: 'goShuttleCockpit', label: 'Shuttle · Cockpit' },
  { zoneId: 'concourse', dest: 'starship', id: 'goConcourse', label: 'Shearwater · Concourse' },
  { zoneId: 'bridge', dest: 'bridge', id: 'goBridge', label: 'Shearwater · Bridge' },
  { zoneId: 'engineering', dest: 'engineering', id: 'goEngineering', label: 'Shearwater · Drive Core' },
  { zoneId: 'hydroponics', dest: 'hydroponics', id: 'goHydro', label: 'Shearwater · Hydroponics' },
  { zoneId: 'flightDeck', dest: 'flightDeck', id: 'goHangar', label: 'Shearwater · Flight Deck' },
]);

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

function setPressed(button, pressed) {
  button?.classList.toggle('active', pressed);
  button?.setAttribute('aria-pressed', String(pressed));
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
    this.missionCard?.classList?.add('hud-lag');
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
    this.opDownModal = this.$('opDownModal');
    this.opsDiff = 'standard';
    this.opsMutators = [];
    this.overlays = createOverlayRegistry([
      {
        id: 'opDownModal',
        root: this.opDownModal,
        close: () => {
          this.hideOpDownModal();
          this.handlers.onAbortOperation?.();
        },
      },
      {
        id: 'synthModal',
        root: this.synthModal,
        close: () => this.toggleSynth(false),
        onKeydown: (e) => {
          const digit = e.code.startsWith('Digit') ? parseInt(e.code.slice(5), 10) : NaN;
          if (digit >= 1 && digit <= 5 && !e.repeat) {
            e.preventDefault();
            this._synthRef?.pressPad(digit - 1);
            return true;
          }
          return false;
        },
      },
      { id: 'finaleModal', root: this.finaleModal, close: () => this.toggleFinale(false) },
      {
        id: 'mapModal', root: this.mapModal, close: () => this.toggleMap(false),
        onKeydown: (e) => {
          if (e.repeat || (e.code !== 'KeyN' && e.code !== 'KeyY')) return false;
          if (e.code === 'KeyY' && this.photoMode) return false;
          const mode = e.code === 'KeyY' ? 'galaxy' : 'surface';
          e.preventDefault();
          if (this.mapMode === mode) this.toggleMap(false);
          else this.setMapMode(mode, { focusContent: true });
          return true;
        },
      },
      { id: 'packModal', root: this.packModal, close: () => this.togglePack(false) },
      { id: 'helpModal', root: this.helpModal, close: () => this.toggleHelp(false) },
      { id: 'panel', root: this.panel, close: () => this.togglePanel(false) },
      { id: 'codexModal', root: this.codexModal, close: () => this.toggleCodex(false) },
    ]);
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
    this.roverBoostLabel = this.$('roverBoostLabel');
    this.roverBoostFill = this.$('roverBoostFill');
    this.roverDriftWrap = this.$('roverDriftWrap');
    this.roverDriftFill = this.$('roverDriftFill');
    this.roverHeatWrap = this.$('roverHeatWrap');
    this.roverHeatFill = this.$('roverHeatFill');
    this.roverHeatLabel = this.$('roverHeatLabel');
    this.roverSpeed = this.$('roverSpeed');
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
    this.flightEmp = this.$('flightEmp');
    this.flightTarget = this.$('flightTarget');
    this.cockpitHud = this.$('cockpitHud');
    this.ckHorizon = this.$('ckHorizon');
    this.flightLock = this.$('flightLock');
    this.flightLockTag = this.$('flightLockTag');
    this.visorBracket = this.$('visorBracket');
    this.visorBracketKind = this.$('visorBracketKind');
    this.visorBracketDist = this.$('visorBracketDist');
    this.visorBracketTitle = this.$('visorBracketTitle');
    this.visorBracketMeta = this.$('visorBracketMeta');
    this.visorBracketFill = this.$('visorBracketFill');
    this.visorBracketTag = this.$('visorBracketTag');
    this.visorBracketBreach = this.$('visorBracketBreach');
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
        if (key === 'suitTheme') this._syncSuit();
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
    const travelList = this.$('hubTravelList');
    if (travelList) {
      travelList.innerHTML = FAST_TRAVEL_DESTINATIONS.map((d) => (
        `<button id="${d.id}" class="btn" data-travel-dest="${d.dest}" type="button">${d.label}</button>`
      )).join('');
      for (const d of FAST_TRAVEL_DESTINATIONS) bindTravel(d.id, d.dest);
    }
    bindTravel('driveRover', 'rover');
    bindTravel('transitShip', 'starship');
    bindTravel('hangarFlyBtn', 'fly');
    bindTravel('hangarBoardBtn', 'ship');
    bindClick('resetPos', () => {
      if (this.panel && !this.panel.hidden) this.togglePanel(false);
      handlers.onResetPos?.();
    });
    bindClick('opRetryBtn', () => {
      this.hideOpDownModal();
      handlers.onRetryOperation?.();
    });
    bindClick('opAbortBtn', () => {
      this.hideOpDownModal();
      handlers.onAbortOperation?.();
    });
    this.outsideBtn = this.$('outsideView');
    this.outsideHint = this.$('outsideViewHint');
    this._outsideState = null;
    this.skillFeedback = this.$('skillFeedback');
    this.pilotGains = new PilotGains(this);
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
    bindClick('helpClose', () => this.toggleHelp(false));
    this.helpModal?.addEventListener('click', (e) => {
      if (e.target === this.helpModal) this.toggleHelp(false);
    });
    this.mapMode = 'surface';
    this._lastMapMode = null;
    bindClick('mapBtn', () => this.toggleMap());
    this.minimapBtn = this.$('minimapBtn');
    this._lastMinimapMode = settings?.minimap && settings.minimap !== 'off' ? settings.minimap : 'recon';
    bindClick('minimapBtn', () => this.toggleMinimap());
    bindClick('mapClose', () => this.toggleMap(false));
    this.mapModal?.addEventListener('click', (e) => { if (e.target === this.mapModal) this.toggleMap(false); });
    const mapTabsEl = this.mapModal?.querySelector('.map-mode-tabs');
    bindTabs(mapTabsEl, '.map-mode-tab', (btn) => this.setMapMode(btn.dataset.mapMode));
    bindClick('packBtn', () => this.togglePack());
    bindClick('packClose', () => this.togglePack(false));
    this.packModal?.addEventListener('click', (e) => { if (e.target === this.packModal) this.togglePack(false); });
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
      this.photoFilter = (this.photoFilter + 1) % 5;
      const names = ['STANDARD', 'NOIR INK', 'VIOLET DREAM', 'AMBER DUSK', 'MOEBIUS INK'];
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

    bindClick('finaleClose', () => this.toggleFinale(false));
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
    this.mapModal?.querySelectorAll('[data-gal-filter]').forEach((btn) => {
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
    this.$('skillTreeGrid')?.parentElement?.addEventListener('keydown', e => {
      if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
    });
    const pilotDown = (e) => {
      if (e.key === 'ArrowDown' && this.stepPilot?.(e.currentTarget, 0, 1)) e.preventDefault();
    };
    this.$('hubTabSkills')?.addEventListener('keydown', pilotDown);
    this.$('skillAction')?.addEventListener('keydown', e => {
      if (e.key === 'ArrowUp' && this.stepPilot?.(e.currentTarget, 0, -1)) e.preventDefault();
    });
    this.$('respecSkillsBtn')?.addEventListener('click', () => this.handlers.onRespecSkills?.());
    this.$('hubPauseMenuBtn')?.addEventListener('click', () => {
      this.togglePanel(false);
      this.handlers.onOpenPause?.();
    });

    this.isTouch = isTouch;
    const initMode = isTouch ? 'touch' : 'keyboard';
    if (this.hint) this.hint.textContent = getInitialHint(initMode);
    const initGalHint = this.mapModal?.querySelector('.galaxy-canvas-hint');
    if (initGalHint) initGalHint.textContent = getGalaxyHint(initMode);
    if (isTouch) {
      // Buttons written as "Field Pack (B)" and the like lose their key.
      for (const el of document.querySelectorAll('#panel .btn, #synthStatus')) {
        if (!el.childElementCount) el.textContent = keyText(el.textContent);
      }
    }
    this._refreshHudTitles();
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
    this.meleeBtn = this.$('meleeBtn');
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
    this._bindTap(this.meleeBtn, () => handlers.onMelee?.());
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

      if (this.overlays?.handleKeydown(e)) return;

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

      if ((e.code === 'Slash' || e.key === '?' || e.code === 'F1') && !e.repeat) {
        e.preventDefault();
        this.toggleHelp();
        return;
      }

      if (e.code === 'KeyH' && e.shiftKey && !e.repeat) {
        this.toggleSynth();
        return;
      }
      if (e.code === 'KeyN' && !e.repeat) {
        this.openMap('surface');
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
        this.openMap('galaxy');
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
      if (!this.panel.hidden && !e.repeat && ['Digit1', 'Digit2', 'Digit3', 'Digit4'].includes(e.code)) {
        const idx = Number(e.code.slice(-1)) - 1;
        const tabIds = ['skills', 'starship', 'world', 'settings'];
        if (tabIds[idx]) this.setHubTab(tabIds[idx]);
        return;
      }
      if (e.code === 'Comma' && !e.repeat && !this.photoMode) {
        const order = ['recon', 'tactical', 'off'];
        const cur = order.indexOf(this.settings.minimap);
        const next = order[(cur < 0 ? 0 : cur + 1) % order.length];
        this.settings.minimap = next;
        this.sync();
        handlers.onChange('minimap', next);
        const label = next === 'recon' ? 'Recon (180 m)' : next === 'tactical' ? 'Tactical (90 m)' : 'Off';
        this.flash(`Minimap: ${label}`);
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
      this.keysBox?.querySelectorAll('.on').forEach((k) => k.classList.remove('on'));
      this.resetTouchButtons();
    };
    window.addEventListener('blur', resetAll);
    window.addEventListener('pagehide', resetAll);
    document.addEventListener('visibilitychange', () => { if (document.hidden) resetAll(); });
    this.sync();
  }

  hasOpenModal() {
    return Boolean(
      document.body.classList.contains('menu-open')
      || this.overlays?.hasOpen(),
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
        this._disarmResetAll?.();
      }
      if (wasOpen) releaseFocus(el);
      return;
    }
    let returnTo;
    const roots = this.overlays
      ? this.overlays.list().map((entry) => entry.root)
      : [this.codexModal, this.synthModal, this.helpModal, this.mapModal, this.packModal, this.finaleModal, this.panel];
    for (const m of roots) {
      if (!m || m === el || m.hidden) continue;
      m.hidden = true;
      if (m === this.synthModal) this._stopSynth();
      if (m === this.panel) {
        this._disarmResetAll?.();
        this._syncHubExpanded();
        this.handlers.onPanel?.(false);
      }
      returnTo ??= releaseFocus(m, { restore: false }) ?? undefined;
    }
    if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
    this.releaseHeldTouch();
    el.hidden = false;
    const initialTarget = this.overlays ? this.overlays.resolveInitialFocus(el, initial) : initial;
    if (!wasOpen) trapFocus(el, { initial: initialTarget, returnTo });
  }

  _notifyModal() {
    const open = this.hasOpenModal();
    document.body.classList.toggle('modal-open', open);
    this.handlers.onModalChange?.(open);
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

  openOperationsHub() {
    this.setHubTab?.('world');
    this.togglePanel?.(true);
    this.$('hubOpsCard')?.scrollIntoView?.({ block: 'nearest' });
  }

  showOpDownModal({ opTitle = 'Frontier Operation', stageNumber = 1, stageTitle = '', difficultyLabel = 'Standard' } = {}) {
    if (!this.opDownModal) return;
    const kicker = this.$('opDownKicker');
    const title = this.$('opDownTitle');
    const body = this.$('opDownBody');
    const retryBtn = this.$('opRetryBtn');
    if (kicker) kicker.textContent = `${opTitle.toUpperCase()} · ${difficultyLabel.toUpperCase()} // STAGE ${stageNumber} CHECKPOINT`;
    if (title) title.textContent = 'Suit Shield Collapsed';
    if (body) body.textContent = `Stage ${stageNumber} (${stageTitle}) checkpoint is locked. Retry from this stage without losing earlier progress, or abort back to Kestrel Bay.`;
    if (retryBtn) retryBtn.textContent = `Retry Stage ${stageNumber}`;
    if (this.photoMode) this.togglePhotoMode(false);
    this._setModal(this.opDownModal, true, { initial: retryBtn });
    this._notifyModal();
  }

  hideOpDownModal() {
    if (!this.opDownModal || this.opDownModal.hidden) return;
    this._setModal(this.opDownModal, false);
    this._notifyModal();
  }

  renderOperations({ codex = null, activeOpId = null, activeDifficulty = null, activeMutators = null, gateReason = '' } = {}) {
    const diffBar = this.$('opsDiffBar');
    const mutBar = this.$('opsMutatorBar');
    const grid = this.$('opsGrid');
    const note = this.$('opsStatusNote');
    if (!diffBar || !grid) return;
    const selectedDiff = activeDifficulty || this.opsDiff || 'standard';
    const diffSpec = DIFFICULTY_BY_ID[selectedDiff] || DIFFICULTIES[0];
    const selectedMutators = Array.isArray(activeMutators) ? activeMutators : this.opsMutators;
    const mutBonus = mutatorRewardBonus(selectedMutators);
    const totalMul = Number((diffSpec.rewardMul * mutBonus.rewardMul).toFixed(2));

    diffBar.innerHTML = DIFFICULTIES.map((d) => {
      const active = d.id === selectedDiff;
      return `<button type="button" class="ops-diff-btn${active ? ' active' : ''}" role="radio" aria-checked="${active}" data-op-diff="${d.id}" title="${d.desc}">${d.label} (${d.rewardMul}×)</button>`;
    }).join('');
    diffBar.querySelectorAll('[data-op-diff]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        if (e.detail > 0) btn.blur();
        this.opsDiff = btn.dataset.opDiff;
        this.renderOperations({ codex, activeOpId, activeDifficulty, activeMutators, gateReason });
      });
    });

    if (mutBar) {
      const locked = Boolean(activeOpId);
      const chips = MUTATORS.map((m) => {
        const active = selectedMutators.includes(m.id);
        return `<button type="button" class="ops-mut-btn${active ? ' active' : ''}" aria-pressed="${active}" data-op-mutator="${m.id}" style="--mut-col:${m.color}" title="${m.desc}" ${locked ? 'disabled' : ''}>${m.short}</button>`;
      }).join('');
      const badge = mutBonus.count > 0
        ? `<span class="ops-mut-summary">MUTATORS ${mutBonus.count}/${MUTATORS.length} · ${totalMul}× PAYOUT${mutBonus.bonusCores > 0 ? ` · +${mutBonus.bonusCores} CORE${mutBonus.bonusCores > 1 ? 'S' : ''}` : ''}</span>`
        : `<span class="ops-mut-summary">TACTICAL MUTATORS (+25% PAYOUT EACH)</span>`;
      mutBar.innerHTML = `${badge}<div class="ops-mut-chips">${chips}</div>`;
      if (!locked) {
        mutBar.querySelectorAll('[data-op-mutator]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            if (e.detail > 0) btn.blur();
            const id = btn.dataset.opMutator;
            const idx = this.opsMutators.indexOf(id);
            if (idx >= 0) this.opsMutators.splice(idx, 1);
            else this.opsMutators.push(id);
            this.handlers.onMutatorToggle?.(id, idx < 0);
            this.renderOperations({ codex, activeOpId, activeDifficulty, activeMutators, gateReason });
          });
        });
      }
    }

    if (note) {
      note.textContent = activeOpId
        ? `Active operation in progress (${diffSpec.label}${mutBonus.count ? ` · ${mutBonus.count} mutator${mutBonus.count > 1 ? 's' : ''}` : ''}). Abort anytime to return cleanly to free-roam.`
        : gateReason || `${diffSpec.label}: ${diffSpec.desc}`;
    }

    const records = codex?.operations || {};
    grid.innerHTML = OPERATIONS.map((op) => {
      const rec = records[op.id] || null;
      const isActive = activeOpId === op.id;
      const medalsHtml = DIFFICULTY_IDS.map((did) => {
        const tier = rec?.tiers?.[did];
        const short = DIFFICULTY_BY_ID[did].short;
        const medal = tier?.medal || null;
        const cls = medal ? `op-medal-pill ${medal}` : 'op-medal-pill';
        const label = medal ? `${short} ${MEDAL_LABELS[medal][0]}` : `${short} —`;
        return `<span class="${cls}" title="${DIFFICULTY_BY_ID[did].label}: ${medal ? MEDAL_LABELS[medal] : 'Not cleared'}">${label}</span>`;
      }).join('');
      const bestTime = rec?.bestSec ? formatOperationTime(rec.bestSec) : '—';
      const stagesHtml = op.stages.map((s) => `<li>${s.title}</li>`).join('');
      const deployLabel = mutBonus.count > 0 ? `Deploy (${diffSpec.short} +${mutBonus.count}M)` : `Deploy (${diffSpec.short})`;
      const btnHtml = isActive
        ? `<button type="button" class="btn" data-op-abort="${op.id}">Abort Operation</button>`
        : `<button type="button" class="btn accent" data-op-launch="${op.id}" ${activeOpId ? 'disabled' : ''}>${deployLabel}</button>`;
      return `<article class="op-card${isActive ? ' active' : ''}" data-op-id="${op.id}">
        <div class="op-card-head">
          <span class="op-card-title">${op.title}</span>
          <span class="op-card-sector">${op.sector}</span>
        </div>
        <p class="op-card-desc">${op.tagline}</p>
        <ol class="op-stages">${stagesHtml}</ol>
        <div class="op-medals">${medalsHtml}<span class="op-best-time">Best ${bestTime}</span></div>
        <div class="op-card-actions">${btnHtml}</div>
      </article>`;
    }).join('');

    grid.querySelectorAll('[data-op-launch]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        if (e.detail > 0) btn.blur();
        const opId = btn.dataset.opLaunch;
        if (this.panel && !this.panel.hidden) this.togglePanel(false);
        this.handlers.onLaunchOperation?.(opId, this.opsDiff, [...this.opsMutators]);
      });
    });
    grid.querySelectorAll('[data-op-abort]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        if (e.detail > 0) btn.blur();
        if (this.panel && !this.panel.hidden) this.togglePanel(false);
        this.handlers.onAbortOperation?.();
      });
    });
  }

  setMapMode(mode = 'surface', { focusContent = false } = {}) {
    if (mode !== 'surface' && mode !== 'galaxy') return;
    const focusedPane = document.activeElement?.closest?.('.map-pane');
    const focusLeavesPane = focusedPane && focusedPane.dataset.mapPane !== mode;
    const focusedTab = document.activeElement?.closest?.('.map-mode-tab');
    this.mapMode = mode;
    this._lastMapMode = mode;
    const titleEl = this.$('mapTitle');
    const kickerEl = this.$('mapKicker');
    if (titleEl) titleEl.textContent = mode === 'galaxy' ? 'System & Galaxy Map' : 'Survey Map';
    if (kickerEl) kickerEl.textContent = mode === 'galaxy' ? 'FIRST CHOIR SECTOR · 3D ASTROGATION' : 'SERATH FRONTIER · LIVE SURVEY';
    this.mapModal?.querySelectorAll('.map-mode-tab').forEach((btn) => {
      const active = btn.dataset.mapMode === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
      if (active && !focusContent && ((focusedTab && this.mapModal.contains(focusedTab)) || focusLeavesPane)) {
        btn.focus({ preventScroll: true });
      }
    });
    this.mapModal?.querySelectorAll('.map-pane').forEach((pane) => {
      pane.hidden = pane.dataset.mapPane !== mode;
    });
    if (this.mapModal && !this.mapModal.hidden) {
      if (mode === 'surface') {
        const canvas = this.$('mapCanvas');
        if (canvas) {
          const inputMode = this.padPrompts ? 'gamepad' : isTouch ? 'touch' : 'keyboard';
          canvas.dataset.navigation = getSurveyMapNavigationHint(inputMode, this.padProfile);
          canvas.setAttribute('aria-label', getSurveyMapAriaLabel(inputMode, this.padProfile));
          this.handlers.onMapOpen?.();
          if (focusContent) canvas.focus({ preventScroll: true });
        }
      } else {
        this.handlers.onGalaxyOpen?.();
        if (focusContent) this.$('galaxyCanvas')?.focus({ preventScroll: true });
      }
    }
  }

  openMap(mode = null) {
    const resolved = mode || this.handlers.getDefaultMapMode?.() || this._lastMapMode || 'surface';
    this.toggleMap(true, { mode: resolved });
  }

  toggleMap(force, { mode = null } = {}) {
    if (!this.mapModal) return;
    const open = force ?? this.mapModal.hidden;
    if (open && this.photoMode) this.togglePhotoMode(false);
    const targetMode = mode || this.handlers.getDefaultMapMode?.() || this._lastMapMode || 'surface';
    const wasHidden = this.mapModal.hidden;
    if (open && wasHidden) this.setMapMode(targetMode);
    const initial = this.$(targetMode === 'galaxy' ? 'galaxyCanvas' : 'mapCanvas');
    this._setModal(this.mapModal, open, { initial: open ? initial : undefined });
    if (open) this.setMapMode(targetMode, { focusContent: !wasHidden });
    this._notifyModal();
  }

  togglePack(force) {
    if (!this.packModal) return;
    const open = force ?? this.packModal.hidden;
    if (open && this.photoMode) this.togglePhotoMode(false);
    const pending = open ? this.handlers.onPackOpen?.() : null;
    const resolveTab = () => this.packModal.querySelector?.('[data-pack-tab][aria-selected="true"]') ?? null;
    this._setModal(this.packModal, open, { initial: open ? resolveTab() : undefined });
    if (open && pending && typeof pending.then === 'function') {
      pending.then(() => {
        if (!this.packModal.hidden) {
          const initial = resolveTab();
          const active = typeof document !== 'undefined' ? document.activeElement : null;
          if (initial && (!active || active === document.body || active === this.packModal || active.id === 'packClose')) {
            trapFocus(this.packModal, { initial });
          }
        }
      });
    }
    this._notifyModal();
  }

  setSongs(count, total) {
    const el = this.$('mapBadge');
    if (el) el.textContent = `♪ ${count}/${total}`;
  }

  // Jetpack fuel, 0..1; null hides the gauge (dirty-checked for zero redundant writes).
  setJet(fuel) {
    if (!this.jetGauge) return;
    const hide = fuel === null;
    if (this.jetGauge.hidden !== hide) this.jetGauge.hidden = hide;
    if (hide) return;
    const jg = this._jg ??= {};
    const transform = `scaleX(${fuel.toFixed(3)})`;
    if (jg.transform !== transform) {
      this.jetGauge.firstElementChild.style.transform = transform;
      jg.transform = transform;
    }
    const low = fuel < 0.25;
    if (jg.low !== low) {
      this.jetGauge.classList.toggle('low', low);
      jg.low = low;
    }
  }

  // Planetary weather status pill (only shown outdoors during active squall/storm).
  setWeather(state) {
    if (!this.weatherPill) return;
    const hide = !state;
    if (this.weatherPill.hidden !== hide) this.weatherPill.hidden = hide;
    if (hide) return;
    const text = `⚡ ${state.label} · +${Math.round((state.jetpackMul - 1) * 100)}% JET & MINE`;
    if (this.weatherPill.textContent !== text) this.weatherPill.textContent = text;
    const isStorm = state.state === 'storm';
    if (this._weatherStorm !== isStorm) {
      this.weatherPill.classList.toggle('storm', isStorm);
      this._weatherStorm = isStorm;
    }
  }

  // Exo-suit tactical mobility gauge (dash charges & active maneuver pill); null hides it cleanly.
  setExoGauge(state) {
    if (!this.exoGauge) return;
    const hide = !state;
    if (this.exoGauge.hidden !== hide) this.exoGauge.hidden = hide;
    if (hide) return;
    const eg = this._eg ??= {};
    const max = Math.max(1, state.max ?? 2);
    const charges = Math.max(0, Math.min(max, state.charges ?? 0));
    const ratio = charges / max;
    const fillTransform = `scaleX(${ratio.toFixed(3)})`;
    if (this.exoDashFill && eg.fillTransform !== fillTransform) {
      this.exoDashFill.style.transform = fillTransform;
      eg.fillTransform = fillTransform;
    }
    const ready = Math.floor(charges + 1e-4);
    const label = `EXO DASH · ${ready}/${max}`;
    if (this.exoDashLabel && eg.label !== label) {
      this.exoDashLabel.textContent = label;
      eg.label = label;
    }
    if (this.exoDashWrap) {
      const hot = Boolean(state.hot);
      if (eg.hot !== hot) { this.exoDashWrap.classList.toggle('hot', hot); eg.hot = hot; }
      const low = ready < 1;
      if (eg.low !== low) { this.exoDashWrap.classList.toggle('low', low); eg.low = low; }
    }
    if (this.exoState) {
      const tag = state.tag || '';
      const show = Boolean(tag);
      if (this.exoState.hidden === show) this.exoState.hidden = !show;
      if (show && eg.tag !== tag) { this.exoState.textContent = tag; eg.tag = tag; }
      const isDash = state.kind === 'dash';
      const isSlide = state.kind === 'slide';
      const isSlam = state.kind === 'slam';
      if (eg.isDash !== isDash) { this.exoState.classList.toggle('dash', isDash); eg.isDash = isDash; }
      if (eg.isSlide !== isSlide) { this.exoState.classList.toggle('slide', isSlide); eg.isSlide = isSlide; }
      if (eg.isSlam !== isSlam) { this.exoState.classList.toggle('slam', isSlam); eg.isSlam = isSlam; }
    }
    if (this.exoFlow) {
      const flow = state.flow || 0;
      const showFlow = flow > 0;
      if (this.exoFlow.hidden === showFlow) this.exoFlow.hidden = !showFlow;
      if (showFlow) {
        const flowText = `FLOW ×${flow}`;
        if (eg.flowText !== flowText) { this.exoFlow.textContent = flowText; eg.flowText = flowText; }
        const rem = Math.max(0, Math.min(1, state.remaining ?? 1)).toFixed(3);
        if (eg.rem !== rem) { this.exoFlow.style.setProperty('--remaining', rem); eg.rem = rem; }
        const isMax = flow >= 5;
        if (eg.isMax !== isMax) { this.exoFlow.classList.toggle('max', isMax); eg.isMax = isMax; }
      }
    }
  }

  // Rover / Zephyr-9 telemetry bar while driving; null hides it cleanly.
  setRoverGauge(state) {
    if (!this.roverGauge) return;
    const hide = !state;
    if (this.roverGauge.hidden !== hide) this.roverGauge.hidden = hide;
    if (hide) return;
    const rg = this._rg ??= {};
    const fuel = Math.max(0, Math.min(1, state.fuel ?? 0));
    const fuelTransform = `scaleX(${fuel.toFixed(3)})`;
    if (this.roverBoostFill && rg.fuelTransform !== fuelTransform) {
      this.roverBoostFill.style.transform = fuelTransform;
      rg.fuelTransform = fuelTransform;
    }
    if (this.roverBoostWrap) {
      const hot = Boolean(state.hot);
      if (rg.hot !== hot) { this.roverBoostWrap.classList.toggle('hot', hot); rg.hot = hot; }
      const low = Boolean(state.low);
      if (rg.low !== low) { this.roverBoostWrap.classList.toggle('low', low); rg.low = low; }
    }
    if (this.roverBoostLabel) {
      const bLabel = state.isSpeeder ? 'ZEPHYR' : 'TURBO';
      if (rg.bLabel !== bLabel) { this.roverBoostLabel.textContent = bLabel; rg.bLabel = bLabel; }
    }
    const showDrift = (state.drift ?? 0) > 0.01;
    if (this.roverDriftWrap) {
      if (this.roverDriftWrap.hidden === showDrift) this.roverDriftWrap.hidden = !showDrift;
      const driftReady = Boolean(state.driftReady);
      if (rg.driftReady !== driftReady) { this.roverDriftWrap.classList.toggle('ready', driftReady); rg.driftReady = driftReady; }
    }
    if (showDrift && this.roverDriftFill) {
      const driftTransform = `scaleX(${Math.max(0, Math.min(1, state.drift)).toFixed(3)})`;
      if (rg.driftTransform !== driftTransform) { this.roverDriftFill.style.transform = driftTransform; rg.driftTransform = driftTransform; }
    }
    if (this.roverSpeed) {
      const hasSpeed = Number.isFinite(state.speed);
      if (this.roverSpeed.hidden === hasSpeed) this.roverSpeed.hidden = !hasSpeed;
      if (hasSpeed) {
        const speedText = `${Math.round(Math.abs(state.speed))} m/s`;
        if (rg.speedText !== speedText) { this.roverSpeed.textContent = speedText; rg.speedText = speedText; }
      }
    }
    if (this.roverHeatWrap) {
      const showHeat = Boolean(state.isSpeeder && ((state.cannonHeat ?? 0) > 0.02 || (state.cannonOverclock ?? 0) > 0.02 || state.cannonOverheated));
      if (this.roverHeatWrap.hidden === showHeat) this.roverHeatWrap.hidden = !showHeat;
      if (showHeat) {
        const oc = (state.cannonOverclock ?? 0) > 0.02;
        const val = oc ? Math.min(1, state.cannonOverclock / 4) : Math.max(0, Math.min(1, state.cannonHeat ?? 0));
        const heatTransform = `scaleX(${val.toFixed(3)})`;
        if (this.roverHeatFill && rg.heatTransform !== heatTransform) {
          this.roverHeatFill.style.transform = heatTransform;
          rg.heatTransform = heatTransform;
        }
        const overheated = Boolean(state.cannonOverheated);
        const canVent = Boolean(state.canVent);
        if (rg.oc !== oc) { this.roverHeatWrap.classList.toggle('overclock', oc); rg.oc = oc; }
        if (rg.overheated !== overheated) { this.roverHeatWrap.classList.toggle('jammed', overheated); rg.overheated = overheated; }
        if (rg.canVent !== canVent) { this.roverHeatWrap.classList.toggle('can-vent', canVent); rg.canVent = canVent; }
        if (this.roverHeatLabel) {
          const hLabel = oc ? 'OVERCLOCK' : overheated ? 'OVERHEAT · [R]' : canVent ? 'VENT [R]' : 'CANNONS';
          if (rg.hLabel !== hLabel) { this.roverHeatLabel.textContent = hLabel; rg.hLabel = hLabel; }
        }
      }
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
        ? (state.beamOverclock > 0
          ? 'PHASE BEAM · OVERCLOCK'
          : state.beamOverheated
            ? 'PHASE BEAM · COOLING'
            : (state.beamHeat ?? 0) >= 0.35
              ? 'PHASE BEAM · VENT [R]'
              : 'PHASE BEAM · +50% ORE')
        : (state.beamOverclock > 0 ? 'PULSE CANNON · OVERCLOCK' : 'PULSE CANNON');
      if (fg.weaponText !== weaponText) { this.flightWeapon.textContent = weaponText; fg.weaponText = weaponText; }
    }
    if (this.flightEmp) {
      const showEmp = Boolean(state.emp !== undefined && state.emp !== null && (state.orbit || state.offworld));
      if (this.flightEmp.hidden === showEmp) this.flightEmp.hidden = !showEmp;
      if (showEmp) {
        const empReady = Boolean(state.emp.ready);
        const empText = empReady ? 'EMP READY [T]' : `EMP ${Math.ceil(state.emp.cooldown ?? 0)}s`;
        if (fg.empText !== empText) { this.flightEmp.textContent = empText; fg.empText = empText; }
        if (fg.empReady !== empReady) { this.flightEmp.classList.toggle('ready', empReady); fg.empReady = empReady; }
      }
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
        const shPart = (tgt.shield ?? 0) > 0 ? ` · SHIELD ${Math.ceil(tgt.shield)}/${tgt.maxShield}` : '';
        const cryoPart = tgt.chilled ? ' · CHILLED' : '';
        const targetText = `${tgt.name.toUpperCase()} · ${Math.round(tgt.dist)} m (${Math.max(0, Math.ceil(tgt.hp))}/${tgt.maxHp})${shPart}${cryoPart}`;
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
      const shPart = (lock.shield ?? 0) > 0 ? ` · SHIELD ${Math.ceil(lock.shield)}/${lock.maxShield}` : '';
      const cryoPart = lock.chilled ? ' · CHILLED' : '';
      const label = `${isRaider ? 'LOCK · ' : ''}${lock.name.toUpperCase()} · ${Math.round(lock.dist)}m (${Math.max(0, Math.ceil(lock.hp))}/${lock.maxHp})${shPart}${cryoPart}`;
      if (this._flightLockTag !== label) {
        this.flightLockTag.textContent = label;
        this._flightLockTag = label;
      }
    }
  }

  // Screen-projected 3D Kiroshi Analysis Visor telemetry bracket for surface targets.
  setVisorBracket(lock) {
    if (!this.visorBracket) return;
    const hide = !lock;
    if (this.visorBracket.hidden !== hide) this.visorBracket.hidden = hide;
    if (hide) return;
    const vb = this._vb ??= {};
    const transform = `translate3d(${lock.x.toFixed(1)}px, ${lock.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
    if (vb.transform !== transform) {
      this.visorBracket.style.transform = transform;
      vb.transform = transform;
    }
    const hostile = Boolean(lock.isHostile);
    if (vb.hostile !== hostile) { this.visorBracket.classList.toggle('hostile', hostile); vb.hostile = hostile; }
    const scanned = Boolean(lock.scanned);
    if (vb.scanned !== scanned) { this.visorBracket.classList.toggle('scanned', scanned); vb.scanned = scanned; }
    const tagged = Boolean(lock.tagged);
    if (vb.tagged !== tagged) { this.visorBracket.classList.toggle('tagged', tagged); vb.tagged = tagged; }
    if (this.visorBracketKind) {
      const kind = lock.kind || 'BIOMETRIC';
      if (vb.kind !== kind) { this.visorBracketKind.textContent = kind; vb.kind = kind; }
    }
    if (this.visorBracketDist) {
      const dist = `${Math.round(lock.dist ?? 0)}m`;
      if (vb.dist !== dist) { this.visorBracketDist.textContent = dist; vb.dist = dist; }
    }
    if (this.visorBracketTitle) {
      const title = lock.title || '';
      if (vb.title !== title) { this.visorBracketTitle.textContent = title; vb.title = title; }
    }
    if (this.visorBracketMeta) {
      const hpPart = lock.hp != null && lock.maxHp ? `HP ${lock.hp}/${lock.maxHp} · ` : '';
      const meta = `${hpPart}${lock.tactical || lock.stats || ''}`;
      if (vb.meta !== meta) { this.visorBracketMeta.textContent = meta; vb.meta = meta; }
    }
    if (this.visorBracketFill) {
      const fillTransform = `scaleX(${Math.max(0.02, Math.min(1, lock.progress ?? 0)).toFixed(3)})`;
      if (vb.fillTransform !== fillTransform) { this.visorBracketFill.style.transform = fillTransform; vb.fillTransform = fillTransform; }
    }
    if (this.visorBracketTag) {
      const tagText = tagged ? '★ TAGGED · +20% CRIT · TURRET LOCK' : hostile ? 'HOLD VISOR OR PING TO TAG' : '';
      const showTag = Boolean(tagText);
      if (this.visorBracketTag.hidden === showTag) this.visorBracketTag.hidden = !showTag;
      if (showTag && vb.tagText !== tagText) { this.visorBracketTag.textContent = tagText; vb.tagText = tagText; }
    }
    if (this.visorBracketBreach) {
      const b = lock.breach;
      const showBreach = Boolean(b);
      if (this.visorBracketBreach.hidden === showBreach) this.visorBracketBreach.hidden = !showBreach;
      if (showBreach) {
        const bText = `RAM ${Math.floor(b.ram)}/${b.maxRam} · ${b.name} (${b.cost})${b.canCycle ? ' · [T] CYCLE' : ''}`;
        if (vb.breachText !== bText) { this.visorBracketBreach.textContent = bText; vb.breachText = bText; }
        const ready = Boolean(b.ready);
        if (vb.breachReady !== ready) { this.visorBracketBreach.classList.toggle('ready', ready); vb.breachReady = ready; }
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
        else if (cmd === 'galaxy') this.openMap('galaxy');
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
      this.mcTasks.querySelector('button').onclick = () => this.openMap('galaxy');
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

  _isScrollableUtility(btn) {
    const strip = this.$('touchUtility');
    if (!strip || !btn || (btn.parentElement !== strip && !strip.contains?.(btn))) return false;
    if ((strip.scrollWidth ?? 0) > (strip.clientWidth ?? 0) + 1) return true;
    const style = typeof getComputedStyle === 'function' ? getComputedStyle(strip) : null;
    const overflowX = style?.overflowX || style?.getPropertyValue?.('overflow-x') || '';
    return overflowX === 'auto' || overflowX === 'scroll';
  }

  _bindTap(btn, onTap) {
    if (!btn) return;
    let pending = null;
    const strip = this.$('touchUtility');
    const clearPending = (e) => {
      if (!pending) return;
      if (e?.pointerId !== undefined && pending.id !== e.pointerId) return;
      pending = null;
    };
    btn.addEventListener('pointerdown', (e) => {
      if (!this._isScrollableUtility(btn)) {
        e.preventDefault();
        onTap();
        return;
      }
      pending = {
        id: e.pointerId ?? 0,
        x: e.clientX ?? 0,
        y: e.clientY ?? 0,
        scrollLeft: strip?.scrollLeft ?? 0,
        cancelled: false,
      };
    });
    btn.addEventListener('pointermove', (e) => {
      if (!pending || pending.id !== (e.pointerId ?? 0)) return;
      const dx = (e.clientX ?? pending.x) - pending.x;
      const dy = (e.clientY ?? pending.y) - pending.y;
      const scrolled = Math.abs((strip?.scrollLeft ?? 0) - pending.scrollLeft);
      if (Math.hypot(dx, dy) > 10 || scrolled > 2) pending.cancelled = true;
    });
    btn.addEventListener('pointercancel', clearPending);
    btn.addEventListener('pointerup', (e) => {
      if (!pending || pending.id !== (e.pointerId ?? 0)) return;
      const dx = (e.clientX ?? pending.x) - pending.x;
      const dy = (e.clientY ?? pending.y) - pending.y;
      const scrolled = Math.abs((strip?.scrollLeft ?? 0) - pending.scrollLeft);
      const ok = !pending.cancelled && Math.hypot(dx, dy) <= 10 && scrolled <= 2;
      pending = null;
      if (ok) onTap();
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
    if (this.meleeBtn) this.meleeBtn.hidden = true;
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
    canMelee = false,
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
    const showMelee = mode === 'walk' && Boolean(canMelee);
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
    set('melee', showMelee, (v) => {
      if (this.meleeBtn) this.meleeBtn.hidden = !v;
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
    const host = this.$('app') || document.body;
    const ring = this._ring ??= host.appendChild(Object.assign(document.createElement('i'), { className: 'tap-ring' }));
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

  setDispatchSummary(summary) {
    this._dispatchSummary = summary || null;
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

    this.codexStats.hidden = this.codexTab === 'lastLight';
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
          <button type="button" class="codex-tracker-help" data-codex-help="1">${this.words('Open Step-by-Step Help (?)')}</button>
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
      const bountyBoardHtml = codex.bounties?.active?.length ? (() => {
        const st = codex.bounties;
        const mul = bountyStreakMultiplier(st.streak);
        const cards = st.active.map((entry) => {
          const spec = BOUNTY_BY_ID[entry.id];
          if (!spec) return '';
          const scaled = scaleBountyReward(spec.reward, st.streak);
          const rewardStr = Object.entries(scaled).map(([k, v]) => `+${v} ${ITEMS[k]?.name || k}`).join(' · ');
          const pct = Math.min(1, (entry.progress || 0) / spec.goal);
          return `<article class="bounty-card" style="--bc:${spec.color}" data-bounty-id="${spec.id}">
            <div class="bounty-card-top"><span>${spec.discipline}</span><span>${entry.progress || 0}/${spec.goal}</span></div>
            <strong>${spec.title}</strong>
            <p>${spec.desc}</p>
            <div class="bounty-bar"><i style="transform:scaleX(${pct.toFixed(3)})"></i></div>
            <div class="bounty-reward">${rewardStr}</div>
          </article>`;
        }).join('');
        const ds = this._dispatchSummary;
        const dispatchBanner = ds ? `<div class="bounty-dispatch-strip" style="margin-bottom:8px;padding:8px 10px;border-radius:8px;border:1px solid rgba(126,246,255,0.32);background:rgba(16,28,44,0.68);display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between">
          <div>
            <strong style="color:#8ef4ff;font-size:12px;letter-spacing:0.06em">FIELD DISPATCH · ${ds.title.toUpperCase()}</strong>
            <div style="font-size:11px;opacity:0.86">${ds.subtitle}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${ds.status === 'offered' ? '<button type="button" class="codex-tracker-help" data-dispatch-act="accept">Accept</button><button type="button" class="codex-tracker-help" data-dispatch-act="decline">Decline</button>' : ''}
            ${ds.choiceReady ? '<button type="button" class="codex-tracker-help" data-dispatch-act="stabilize">Stabilize (+XP/Core)</button><button type="button" class="codex-tracker-help" data-dispatch-act="dismantle">Dismantle (+Gold/Beryl)</button>' : ''}
            ${ds.status === 'active' ? '<button type="button" class="codex-tracker-help" data-dispatch-act="abandon">Stand Down</button>' : ''}
          </div>
        </div>` : '';
        return `<section class="bounty-board" aria-label="Frontier Contracts and Bounties">
          <div class="bounty-head">
            <h4>Frontier Contracts</h4>
            <div class="bounty-meta">
              <span class="bounty-streak">${mul.toFixed(2).replace(/\.00$/, '.0')}× PAYOUT · STREAK ${st.streak}</span>
              <span>${st.completedCount} CLEARED</span>
              <button type="button" class="codex-tracker-help" data-request-dispatch="1">Field Dispatch</button>
              <button type="button" class="codex-tracker-help" data-reroll-bounties="1">Refresh Board</button>
            </div>
          </div>
          ${dispatchBanner}
          <div class="bounty-grid">${cards}</div>
        </section>`;
      })() : '';
      this.codexBody.innerHTML = `
        <div class="codex-sec">
          ${bountyBoardHtml}
          <h3>Operation Harmonic Dawn (${missionState.completedCount}/${missionState.totalChapters} Chapters)</h3>
          ${trackerStrip}
          <div style="display:grid;gap:10px">${chHtml}</div>
        </div>
      `;
      this.codexBody.querySelector('[data-reroll-bounties]')?.addEventListener('click', () => {
        this.handlers.onRerollBounties?.();
      });
      this.codexBody.querySelector('[data-request-dispatch]')?.addEventListener('click', () => {
        this.handlers.onRequestDispatch?.();
      });
      this.codexBody.querySelectorAll('[data-dispatch-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.handlers.onDispatchAction?.(btn.getAttribute('data-dispatch-act'));
        });
      });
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
          return `<div class="zone-chip ${vis ? 'visited' : 'unvisited'}">
            <span>${vis ? '✓ ' : '○ '}${z.title}</span>
          </div>`;
        }).join('');
        return `<div class="codex-sec"><h3>${grp.title}</h3><div class="zone-list">${chips}</div></div>`;
      }).join('');
      this.codexBody.innerHTML = `
        <div class="codex-sec">
          <h3>Pin Compass Waypoint</h3>
          <div class="wp-row">${wpHtml}</div>
          <button id="codexOpenTravel" class="btn accent" style="margin-top:10px" type="button">Open Command Hub Fast Travel →</button>
        </div>
        ${groupsHtml}
      `;
      this.codexBody.querySelectorAll('[data-wp]').forEach((btn) => {
        btn.addEventListener('click', () => onPin?.(btn.getAttribute('data-wp')));
      });
      this.$('codexOpenTravel')?.addEventListener('click', () => {
        this.toggleCodex(false);
        this.openHub('world');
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
        phaseRift: 'Harmonize a Split-Polarity Phase Rift portal across the Serath frontier',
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
    this.handlers.onPhotoMode?.(this.photoMode);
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

  announceSkillChange(text) {
    this.showSkillFeedback(text);
    clearTimeout(this._skillMessageTimer);
    this._skillMessageTimer = setTimeout(() => this.clearSkillFeedback(), 2300);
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
    clearTimeout(this._skillMessageTimer);
    this._skillMessageTimer = setTimeout(() => this.clearSkillFeedback(), 2300);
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
    clearTimeout(this._skillMessageTimer);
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
    this.releaseHeldTouch();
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

  _syncSuit() {
    const cur = this.settings.suitTheme || 'kestrel';
    const app = this.$('app');
    if (app) app.dataset.suit = cur;
    for (const swatch of this.$('suitSwatches')?.children ?? []) {
      const selected = swatch.dataset.suitPreset === cur;
      swatch.classList.toggle('active', selected);
      swatch.setAttribute('aria-pressed', String(selected));
    }
  }

  toggleMinimap() {
    const cur = this.settings?.minimap;
    let next;
    if (cur === 'off') {
      next = this._lastMinimapMode || 'recon';
    } else {
      if (cur === 'recon' || cur === 'tactical') this._lastMinimapMode = cur;
      next = 'off';
    }
    if (this.settings) this.settings.minimap = next;
    this.sync?.();
    this.handlers?.onChange?.('minimap', next);
    const label = next === 'off' ? 'Off' : next === 'tactical' ? 'Tactical' : 'Recon';
    this.flash?.(`Minimap: ${label}`);
    return next;
  }

  sync() {
    this._syncSuit();
    if (this.settings?.minimap === 'recon' || this.settings?.minimap === 'tactical') {
      this._lastMinimapMode = this.settings.minimap;
    }
    this.minimapBtn?.setAttribute?.('aria-pressed', String(this.settings?.minimap !== 'off'));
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
    const valid = ['skills', 'starship', 'world', 'settings'];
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
    const tabs = ['skills', 'starship', 'world', 'settings'];
    const i = tabs.indexOf(this.hubTab);
    this.setHubTab(tabs[(i + dir + tabs.length) % tabs.length]);
  }

  renderStarshipHangar() {
    keepFocus(this.panel, () => this._renderStarshipHangar());
  }

  _renderStarshipHangar() {
    const curClass = this.settings.shipClass || 'fighter';
    const curTheme = this.settings.shipTheme || 'kestrel';
    const pack = this.handlers.getPack?.() ?? null;
    const codex = pack?.codex ?? null;
    const spec = effectiveShipSpec(curClass, codex);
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

    const modGrid = this.$('shipModsGrid');
    const modCountEl = this.$('shipModsCount');
    if (modGrid) {
      const fittedIds = codex ? equippedShipModIds(codex) : [];
      if (modCountEl) modCountEl.textContent = `${fittedIds.length} / ${MAX_EQUIPPED_SHIP_MODS} FITTED`;
      modGrid.innerHTML = SHIP_MODS.map((m) => {
        const owned = codex ? shipModOwned(codex, m.id) : false;
        const fitted = fittedIds.includes(m.id);
        const blocked = !owned && pack ? craftShipModBlocked(pack, m.id) : 'cost';
        const costHtml = !owned
          ? `<div class="ship-mod-costs">${Object.entries(m.cost).map(([item, need]) => {
            const have = pack ? pack.count(item) : 0;
            return `<span class="${have < need ? 'short' : ''}">${ITEMS[item]?.name ?? item} ${have}/${need}</span>`;
          }).join(' · ')}</div>`
          : '';
        const btn = owned
          ? `<button type="button" class="btn ship-mod-btn${fitted ? ' accent' : ''}" data-ship-mod-toggle="${m.id}" aria-pressed="${fitted}">${fitted ? 'Remove' : 'Fit'}</button>`
          : `<button type="button" class="btn ship-mod-btn" data-ship-mod-craft="${m.id}"${blocked ? ' disabled' : ''}>${blocked ? 'Need parts' : 'Craft'}</button>`;
        return `<article class="ship-mod-card${fitted ? ' fitted' : ''}" style="--swatch:${m.color}" title="${m.perk}">
          <div class="ship-mod-copy">
            <h4>${m.name}</h4>
            <p>${m.short}</p>
            ${costHtml}
          </div>
          ${btn}
        </article>`;
      }).join('');
      modGrid.querySelectorAll('[data-ship-mod-craft]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.handlers.onCraftShipMod?.(btn.dataset.shipModCraft);
          this.renderStarshipHangar();
        });
      });
      modGrid.querySelectorAll('[data-ship-mod-toggle]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.handlers.onToggleShipMod?.(btn.dataset.shipModToggle);
          this.renderStarshipHangar();
        });
      });
    }
  }

  renderGalaxyInspector(gal) {
    if (!gal) return;
    const isSys = gal.view === 'system';
    const hint = this.mapModal?.querySelector('.galaxy-canvas-hint');
    if (hint) {
      const mode = this.padPrompts ? 'gamepad' : this.isTouch ? 'touch' : 'keyboard';
      hint.textContent = getGalaxyHint(mode, this.padProfile);
    }
    setPressed(this.$('galViewSystem'), isSys);
    setPressed(this.$('galViewGalaxy'), !isSys);
    const filtGrp = this.$('galFilterGroup');
    if (filtGrp) filtGrp.hidden = isSys;
    this.mapModal?.querySelectorAll('[data-gal-filter]').forEach((b) => {
      setPressed(b, b.dataset.galFilter === gal.filter);
    });

    const sel = gal.getSelected();
    const it = sel.item;
    const pack = this.handlers.getPack?.() ?? null;
    const shipSpec = effectiveShipSpec(this.settings.shipClass || 'fighter', pack?.codex ?? null);
    const signals = gal.getActiveSignals?.() ?? null;
    const box = this.$('galaxyInspect');
    if (box && it) {
      const isHere = !isSys && it.id === gal.currentSystemId;
      const visited = !isSys && gal.visitedSystems?.has(it.id);
      const cleared = !isSys && gal.clearedSectors?.has(it.id);
      const sig = !isSys ? signals?.get(it.id) : null;
      const route = sel.route;
      const relic = !isSys && gal.surveys?.[it.id];
      const resolved = relic && gal.fieldSurveys.has(it.id);
      const anomalySpec = !isSys && gal.anomalySpecs?.[it.id];
      const anomalyDone = Boolean(anomalySpec && gal.anomalies?.has(it.id));
      const signalHtml = sig ? `<div class="gal-signal-box ${sig.kind === 'surge' ? 'surge' : ''}">⚡ ${sig.label}<br/>${sig.detail}</div>` : '';
      const surveyHtml = relic ? `<div class="gal-route-box"><b>${resolved ? '✓ ' : ''}${relic.name}</b><br/>${resolved ? relic.observation : 'Mine a crystal vein and approach the relic within 85 m.'}</div>` : '';
      const anomalyHtml = anomalySpec
        ? `<div class="gal-route-box"><b>${anomalyDone ? '✓ ' : '✦ '}${anomalySpec.name}</b> (${anomalySpec.kind === 'freighter' ? 'DERELICT WRECK' : anomalySpec.kind === 'jelly' ? 'ASTRAL MEGAFAUNA' : 'SINGULARITY GATE'})<br/>${anomalySpec.lore}</div>`
        : '';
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
        <div class="gal-title">${it.name}${visited ? '<span class="gal-visited-pill">CHARTED</span>' : ''}${cleared ? '<span class="gal-visited-pill">SECURED</span>' : ''}</div>
        <div class="gal-sub">${isSys ? it.kind : it.spectral}</div>
        <div class="gal-meta">${meta.map(([k, v]) => `<div class="gal-kv"><small>${k}</small><b>${v}</b></div>`).join('')}</div>
        ${signalHtml}
        ${surveyHtml}
        ${anomalyHtml}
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
          const hasSig = !isSys && Boolean(signals?.has(o.id));
          const tag = !isSys && o.id === gal.currentSystemId
            ? 'HERE'
            : isSys
              ? o.kind.split('·')[0].trim()
              : `${hasSig ? '⚡ ' : ''}${visited ? '✓ ' : ''}${o.ly} LY`;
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
    for (const id of MODAL_CLOSE_GLYPHS) {
      const closeGlyph = this.$(id);
      if (closeGlyph) closeGlyph.textContent = g.B;
    }
    const skipIntroGlyph = this.$('skipIntroGlyph');
    if (skipIntroGlyph) skipIntroGlyph.textContent = g.B;
    const photoCaptureGlyph = this.$('photoCaptureGlyph');
    if (photoCaptureGlyph) photoCaptureGlyph.textContent = g.A;
    const photoExitGlyph = this.$('photoExitGlyph');
    if (photoExitGlyph) photoExitGlyph.textContent = g.B;
    for (const [id, button] of Object.entries(BUILD_GLYPHS)) {
      const glyph = this.$(id);
      if (glyph) glyph.textContent = g[button];
    }
    this.pilotKey = g.View;
    const bL = this.$('hubBumperL');
    const bR = this.$('hubBumperR');
    if (bL) bL.textContent = g.LB;
    if (bR) bR.textContent = g.RB;
    const footPad = this.$('hubFootPad');
    if (footPad) footPad.textContent = `${g.LB} / ${g.RB} Switch Tabs · ${g.A} Select / Unlock · ${g.B} / ${g.Menu} / ${g.View} Close`;
  }

  renderHub(codex, { pack } = {}) {
    keepFocus(this.panel, () => this._renderHub(codex, { pack }));
  }

  _renderHub(codex, { pack }) {
    if (!codex) return;
    const prog = computePilotProgress(codex);
    const rankEl = this.$('hubRankTitle');
    const lvlEl = this.$('hubLevelPill');
    const spEl = this.$('hubSpPill');
    const spTop = this.$('skillsSpBadge');
    const respecBtn = this.$('respecSkillsBtn');

    if (rankEl) rankEl.textContent = prog.rank;
    if (lvlEl) lvlEl.textContent = `LVL ${prog.level}`;
    const ptUnit = prog.availablePoints === 1 ? 'Skill Pt' : 'Skill Pts';
    if (spEl) {
      spEl.textContent = prog.availablePoints > 0 ? `${prog.availablePoints} ${ptUnit} Ready` : `${prog.spentPoints}/${prog.totalPoints} SPENT`;
      spEl.classList.toggle('sp', prog.availablePoints > 0);
    }
    this._availableSkillPoints = prog.availablePoints;
    const hideSp = prog.availablePoints <= 0;
    const fullSpText = `${prog.availablePoints} ${ptUnit}`;
    const compactSpText = `${prog.availablePoints} ${prog.availablePoints === 1 ? 'Pt' : 'Pts'}`;
    for (const [badge, text] of [
      [spTop, fullSpText],
      [this.$('pauseHubSpBadge'), compactSpText],
      [this.$('pauseSpBadge'), compactSpText],
    ]) {
      if (!badge) continue;
      badge.hidden = hideSp;
      badge.textContent = text;
    }
    // Keep the always-visible point badges live without rebuilding an entire
    // hidden skill tree and hangar on every discovery.
    if (this.panel?.hidden) return;
    if (respecBtn) respecBtn.disabled = prog.spentPoints === 0;
    renderPilot(this, pack, prog);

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

    this.renderStarshipHangar();
  }

  togglePanel(force) {
    if (!this.panel) return;
    const open = force ?? this.panel.hidden;
    if (open && this.photoMode) this.togglePhotoMode(false);
    const wasOpen = !this.panel.hidden;
    this._setModal(this.panel, open, { initial: this.panel.querySelector('.hub-tab.active') });
    if (open) {
      if (!wasOpen) {
        this._pilotPinned = false;
        this._pilotStatsOpen = false;
      }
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
    this.overlays?.closeAll();
    if (this.photoMode) this.togglePhotoMode(false);
  }

  // Instructions are written for the keyboard. Reword them for what is in use.
  words(text) {
    return this.padPrompts ? padText(text, this.padProfile) : keyText(text);
  }

  _refreshHudTitles() {
    for (const id of WORDED_TITLE_IDS) {
      const el = this.$(id);
      if (!el) continue;
      const base = el.dataset?.titleBase ?? el.getAttribute?.('title') ?? el.title ?? '';
      if (!base) continue;
      if (el.dataset && !el.dataset.titleBase) el.dataset.titleBase = base;
      const next = this.words(base);
      if ((el.getAttribute?.('title') ?? el.title) !== next) {
        el.setAttribute?.('title', next);
        el.title = next;
      }
    }
  }

  // The player picked up a controller, put it down or swapped it: reword what is open.
  refreshWording() {
    this._refreshHudTitles();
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

  setHudMode(mode = 'full') {
    const normalized = mode === 'minimal' || mode === 'immersive' ? mode : 'full';
    document.body.dataset.hudMode = normalized;
    document.body.classList.toggle('hud-minimal', normalized === 'minimal');
    document.body.classList.toggle('hud-immersive', normalized === 'immersive');
  }

  showHudModeToast(mode = 'full') {
    const el = this.$('hudModeToast');
    const labels = {
      full: ['HUD · FULL', 'Standard visor & telemetry · H to cycle'],
      minimal: ['HUD · MINIMAL', 'Contextual kit & combat only · H to cycle'],
      immersive: ['HUD · IMMERSIVE', 'Visor chrome hidden · H to restore'],
    };
    const [title, sub] = labels[mode] || labels.full;
    if (this.statusEl) this.statusEl.textContent = `${title}: ${sub}`;
    if (!el) {
      this.flash(`${title} — ${sub}`);
      return;
    }
    el.innerHTML = `<strong>${title}</strong><span>${sub}</span>`;
    el.hidden = false;
    el.classList.add('show');
    clearTimeout(this._hudModeToastTimer);
    this._hudModeToastTimer = setTimeout(() => {
      el.classList.remove('show');
      clearTimeout(this._hudModeToastHideTimer);
      this._hudModeToastHideTimer = setTimeout(() => {
        if (!el.classList.contains('show')) el.hidden = true;
      }, 240);
    }, 1800);
  }

  joystickEvent(kind, x, y, dx, dy, run = false) {
    if (kind === 'hide') { this.joystick.hidden = true; return; }
    this.joystick.classList.toggle('run', run);
    this.joystick.dataset.far = { walk: 'RUN', drive: 'BOOST', fly: 'BOOST' }[this._mode] ?? ''; // what going past the ring does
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

  setWanted(state) {
    const el = this.$?.('wantedHud');
    if (!el) return;
    const on = Boolean(state && state.tier > 0);
    const key = on
      ? `${state.tier}|${state.evading ? 1 : 0}|${Math.round((state.evadeProgress || 0) * 20)}|${state.short}`
      : 'off';
    if (this._wantedKey === key) return;
    this._wantedKey = key;
    el.hidden = !on;
    if (!on) return;
    el.style.setProperty('--wanted-col', state.color || '#ffcf66');
    el.classList.toggle('evading', Boolean(state.evading));
    const pips = el.querySelectorAll('.wanted-pips i');
    for (let i = 0; i < pips.length; i++) pips[i].classList.toggle('lit', i < state.tier);
    const lbl = this.$('wantedLabel');
    const sub = this.$('wantedSub');
    const fill = this.$('wantedEvadeFill');
    if (lbl) lbl.textContent = state.name || state.short || `TIER ${state.tier}`;
    if (sub) sub.textContent = state.evading ? 'EVADING' : `THREAT TIER ${state.tier}`;
    if (fill) fill.style.transform = `scaleX(${state.evading ? Math.max(0, Math.min(1, state.evadeProgress || 0)) : 0})`;
  }

  setStyleRank(snap) {
    const el = this.$?.('styleRankHud');
    if (!el) return;
    const on = Boolean(snap && snap.score > 0);
    const key = on
      ? `${snap.rank}|${Math.round((snap.fill || 0) * 20)}|${snap.lastTag || ''}`
      : 'off';
    if (this._styleRankKey === key) return;
    this._styleRankKey = key;
    el.hidden = !on;
    if (!on) return;
    el.style.setProperty('--style-col', snap.color || '#7ef6ff');
    const badge = this.$('styleRankBadge');
    const title = this.$('styleRankTitle');
    const tag = this.$('styleRankTag');
    const fill = this.$('styleRankFill');
    if (badge) badge.textContent = snap.rank;
    if (title) title.textContent = snap.title || 'COMBAT';
    if (tag) tag.textContent = snap.lastTag || `SCORE ${snap.score}`;
    if (fill) fill.style.transform = `scaleX(${Math.max(0, Math.min(1, snap.fill || 0))})`;
  }

  setLastStand(snap) {
    const el = this.$?.('lastStandHud');
    if (!el) return;
    const on = Boolean(snap && snap.lastStand);
    const key = on ? `${Math.round((snap.lastStandTimer || 0) * 10)}` : 'off';
    if (this._lastStandKey === key) return;
    this._lastStandKey = key;
    el.hidden = !on;
    if (!on) return;
    const sec = this.$('lastStandSec');
    const fill = this.$('lastStandFill');
    if (sec) sec.textContent = `${Math.max(0, snap.lastStandTimer || 0).toFixed(1)}s`;
    if (fill) fill.style.transform = `scaleX(${Math.max(0, Math.min(1, snap.lastStandFrac || 0))})`;
  }

  setCrucible(state) {
    const el = this.$?.('crucibleHud');
    if (!el) return;
    const on = Boolean(state && state.active);
    const draftSig = on && state.phase === 'augment' ? (state.draft || []).map((a) => a.id).join(',') : '';
    const key = on
      ? `${state.phase}|${state.wave}|${state.remaining}|${state.picked?.length || 0}|${draftSig}`
      : 'off';
    if (this._crucibleKey === key) return;
    this._crucibleKey = key;
    el.hidden = !on;
    if (!on) return;
    const title = this.$('crucibleTitle');
    const meta = this.$('crucibleMeta');
    const draftEl = this.$('crucibleDraft');
    if (title) title.textContent = `FIRST-CHOIR CRUCIBLE · WAVE ${state.wave}${state.bossWave ? ' · BOSS SURGE' : ''}`;
    if (meta) {
      meta.textContent = state.phase === 'augment'
        ? `WAVE CLEARED · PICK 1 AUGMENT (1–3) OR EXTRACT`
        : `HOSTILES: ${state.remaining}/${state.totalInWave} · AUGMENTS: ${state.picked?.length || 0}`;
    }
    if (draftEl) {
      const showDraft = state.phase === 'augment' && (state.draft?.length || 0) > 0;
      draftEl.hidden = !showDraft;
      if (showDraft) {
        const rp = state.rewardPreview || {};
        draftEl.innerHTML = `<div class="cr-cards">${state.draft.map((a, idx) => `<button type="button" class="cr-card" style="--aug-col:${a.color}" data-crucible-augment="${a.id}">
          <small>[${idx + 1}] ${a.tag}</small>
          <b>${a.name}</b>
          <span>${a.short}</span>
        </button>`).join('')}</div>
        <div class="cr-extract-row">
          <span>BANKED: +${rp.sungold || 0} Sungold · +${rp.core || 0} Core · +${rp.masteryXp || 0} Mastery XP</span>
          <button type="button" class="btn accent" data-crucible-extract>Extract &amp; Bank Loot</button>
        </div>`;
        for (const btn of draftEl.querySelectorAll('[data-crucible-augment]')) {
          btn.onclick = () => this.handlers.onCrucibleAugment?.(btn.dataset.crucibleAugment);
        }
        const exBtn = draftEl.querySelector('[data-crucible-extract]');
        if (exBtn) exBtn.onclick = () => this.handlers.onCrucibleExtract?.();
      }
    }
  }

  setPhaseShift(state) {
    const el = this.$?.('phaseShiftHud');
    if (!el) return;
    const on = Boolean(state && state.visible);
    const key = on ? `${state.polarity}|${state.claimed || 0}` : 'off';
    if (this._phaseShiftKey === key) return;
    this._phaseShiftKey = key;
    el.hidden = !on;
    if (!on) return;
    const isVoid = state.polarity === 'void';
    const col = isVoid ? '#d49bff' : '#ffcf66';
    el.style.setProperty('--phase-col', col);
    const glyph = this.$('phaseShiftGlyph');
    const title = this.$('phaseShiftTitle');
    const sub = this.$('phaseShiftSub');
    if (glyph) glyph.textContent = isVoid ? '☾' : '☀';
    if (title) title.textContent = isVoid ? 'VOID ASTRAL' : 'SOLAR MATERIA';
    if (sub) sub.textContent = isVoid ? 'LOW-G GLIDE · [J] SHIFT' : '+18% DMG · [J] SHIFT';
    if (!el._boundPhase) {
      el._boundPhase = true;
      el.onclick = () => this.handlers.onTogglePhaseShift?.();
    }
  }

  setConvoyHud(state) {
    const el = this.$?.('convoyHud');
    if (!el) return;
    const on = Boolean(state && state.alive && state.engaged);
    const key = on ? `${state.locksRemaining}|${state.escortsAlive}|${state.breached ? 1 : 0}` : 'off';
    if (this._convoyHudKey === key) return;
    this._convoyHudKey = key;
    el.hidden = !on;
    if (!on) return;
    const title = this.$('convoyTitle');
    const sub = this.$('convoySub');
    const fill = this.$('convoyFill');
    if (title) title.textContent = `ARMORED CONVOY · ${state.locksRemaining}/${state.locksTotal || 3} LOCKS`;
    if (sub) {
      sub.textContent = state.breached
        ? `BREACHED (+35% DMG) · ${state.escortsAlive} ESCORTS`
        : `${state.escortsAlive} ESCORTS · SHATTER CARGO LOCKS FOR MYTHIC LOOT`;
    }
    if (fill) fill.style.transform = `scaleX(${Math.max(0, Math.min(1, state.locksRemaining / Math.max(1, state.locksTotal || 3)))})`;
  }

  setFleetSupportHud(state) {
    const el = this.$?.('fleetSupportHud');
    if (!el) return;
    const on = Boolean(state && state.visible);
    const key = on ? `${state.active ? 'a' : 'r'}|${state.shipName || ''}|${Math.ceil(state.timer || 0)}|${Math.ceil(state.cooldown || 0)}` : 'off';
    if (this._fleetHudKey === key) return;
    this._fleetHudKey = key;
    el.hidden = !on;
    if (!on) return;
    const title = this.$('fleetSupportTitle');
    const sub = this.$('fleetSupportSub');
    if (state.active) {
      if (title) title.textContent = `${(state.shipName || 'FRIGATE').toUpperCase()} ON STATION`;
      if (sub) sub.textContent = `${state.role === 'repair' ? 'AEGIS REPAIR AURA' : 'ORBITAL BROADSIDE'} · ${Math.ceil(state.timer || 0)}s`;
    } else if ((state.cooldown || 0) > 0) {
      if (title) title.textContent = 'FLEET WARP RECHARGING';
      if (sub) sub.textContent = `READY IN ${Math.ceil(state.cooldown)}s`;
    } else {
      if (title) title.textContent = `${(state.shipName || 'ESCORT').toUpperCase()} READY`;
      if (sub) sub.textContent = '[B] WARP IN ORBITAL SUPPORT';
    }
    if (!el._boundFleet) {
      el._boundFleet = true;
      el.onclick = () => this.handlers.onCallFleetSupport?.();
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
    } else {
      clearFaultOverlay();
    }
    this.setMode(this._mode || 'walk');
    this.setAction(this._action);
  }
}
