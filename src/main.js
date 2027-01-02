import * as THREE from 'three';
import { rng, damp, lerp, clamp, keyBlockedByTarget } from './util.js';
import {
  DEFAULTS, loadSettings, saveSettings, resetSettings, showFaultOverlay, clearFaultOverlay,
  setLoadingProgress, finishLoadingOverlay, isSkyRouteHash, predictLaunchPlan, sanitizeDiagnosticText,
  nextHudMode, createHudInertiaState, stepHudInertia, prefersReducedMotion,
} from './bootUi.js';
import { Sound, ensureAudioAvailable, createSoundToggle } from './audio.js';
import { storage, STORAGE_STATES, CODEX_BACKUP_KEY, clearSkyRunStorage } from './storage.js';
import { Menu } from './menu.js';
import { GamepadInput, PAD_GLYPHS, padFlightGalaxyLabel, padPromptKey, padSeatLabel } from './gamepad.js';
import { isTouch, keyText } from './touchText.js';
import { keepOffline } from './offline.js';
import { ActionLock } from './actionLock.js';
import { createPositionRestoreGate, createPoseSaveCache } from './positionRestore.js';
import { createTerminalLoader, renderOptionalStatus } from './optionalView.js';

// This module ran, so the startup guard in index.html steps aside; the error handlers below take over.
window.removeEventListener('error', window.__solistationStartupGuard, true);

// Expedition-only module bindings populated on demand by ensureExpeditionReady()
// (and codex/missions bindings also populated on demand by ensureCodexHydrated()).
let Toon, Builder, createMaterials, buildRoom, ROOM, AIRLOCK, DOOR;
let Intro, Dawn, Comms, Companion, Crew;
let WAKING, CREW_TALK, CREW_REACTS, LOG_EXCERPTS, DRONE_HELLO, PIP_WRENCH, DAWN;
let buildHallway, HALL, buildPod, POD, getShipClass, SHIP_CLASS_IDS, SHIP_MOD_BY_ID, effectiveShipSpec, craftShipMod, toggleShipMod;
let ToonPost, Controls, FLOW_SECONDS, UI;
let performPhotoCapture, ScreenManager, createWorldScreens, Interactables;
let landmarkPoint, surveyTrail, Router, nextStop, extractGoalRoute, worthDriving, gap, NEEDS, ABOARD;
let SunShadow, createDynamicCasterTracker, isSurfaceShadowVisible;
let Pack, GEAR, TOOLS, UPGRADES, ITEMS, CACHES, LOCKERS, VAULTS, PlayerRig, SUIT_PRESETS;
let unlockSkill, refundSkill, respecSkills, computePilotProgress, computeSkillMods, skillUnlockBlockReason, SKILL_BY_ID;
let CYBERWARE_BY_ID, computeCyberwareMods, craftCyberware, equipCyberware, equippedCyberwareIds;
let RELIC_BY_ID, computeRelicMods, craftRelic, grantRelic, equipRelic, equippedRelicIds;
let CONTRABAND_BY_ID, computeContrabandMods, craftContraband, equipContraband, rollAnointment, grantAnointment;
let SentinelWantedSystem, WANTED_HEAT_SOURCES;
let CombatFlow, STYLE_RANKS, CrucibleRunner, CRUCIBLE_AUGMENTS, CRUCIBLE_AUGMENT_BY_ID, computeCrucibleMods;
let MASTERY_STATS, MASTERY_CAPSTONES, computeMasteryProgress, computeMasteryMods, spendMasteryToken, grantMasteryXp;
let FRIGATE_ROSTER, FRIGATE_BY_ID, readFleet, recruitFrigate, dispatchFrigate, tickFleetExpeditions, claimFrigateExpedition;
let DynamicScore;
let TacticalQuickWheel, WHEEL_SLICES, applyLoadout;
let FRAMES, KitHud, createWarmupQueue, prioritizeWarmupStages, PointLightPool, DEFAULT_POOL_SIZE;
let ORBIT, DECK, ZONES, VAULT, LIFT, BODY_BY_ID, SYSTEM_BY_ID, HULL_NODE_IDS, TETHER_MAX, TROPHY_POS, TECH_RECIPES;
let SONGS, GEYSER_SITES, MONOLITH_SITE, OBSERVATORY_SITE, PHASE_RIFT_SITES, PHASE_SANCTUM_SITES, BIOME_SITES, PAD, CRUCIBLE_SITE, COMPANION_BY_ID;
let ActionSkillSystem, ACTION_SKILLS, ACTION_SKILL_IDS, normalizeActionSkill, PhaseRiftSystem, RIFT_REWARD, SkyRailNetwork, SKY_RAIL_LINES, SkyIslandNetwork, SKY_ISLAND_SITES, ChoirVaultNetwork, CHOIR_VAULT_SITES, computeExocraftMods, BountyBoard, BOUNTY_SPECS, BOUNTY_BY_ID, bountyStreakMultiplier, FieldDispatchSystem;
let OPERATIONS, OPERATION_BY_ID, DIFFICULTIES, DIFFICULTY_IDS, DIFFICULTY_BY_ID, MUTATORS, mutatorRewardBonus, computeMutatorEffects, MEDAL_LABELS, formatOperationTime, OperationRunner;
let LANDMARK_HUM_DEFS, MAX_RETIRING_DUSK_SKY_VOICES, buildDuskSkyPayloads;
let Codex, MILESTONES, ZONE_TITLES, CREW_LOGS, CRYSTAL_HZ, CRYSTAL_TYPES, crystalName, radarSamples, validateCodexBackup;
let MissionManager, CHAPTERS, buildTitleSummary;
let LANDMARK_HUM_RANGE = {};
let _orbitCenterFallback = null;
let EVA_BAY_SPOT = null;
let CAMPAIGN = [];
let expeditionModulesLoaded = false;
let expeditionBuildState = 'idle'; // 'idle' | 'loading' | 'building' | 'ready' | 'failed'
let expeditionBuildError = null;
let expeditionReady = false;

const canvas = document.getElementById('scene');
const settings = loadSettings();
// Values written to storage. The live sun (day cycle) and the auto-quality
// render scale are session-only and must never overwrite the player's choice.
const persisted = { sun: settings.sun, resolution: settings.resolution };
const params = new URLSearchParams(location.search);
const srMode = params.get('speedrun');
// An automated speedrun never touches the player's saved expedition, position or settings.
let speedrunActive = srMode === '1' || srMode === 'fast';
// Diagnostic ?debug=1 visits start in the bay and must not overwrite a player's saved position.
const debugNoSave = params.get('debug') === '1' && params.get('title') !== '1';
const positionRestore = createPositionRestoreGate(
  params.get('title') === '0' && !srMode && params.get('debug') !== '1' && settings.mode === 'walk',
);
// The loading overlay covers pointer input, but global UI/keyboard handlers
// can otherwise fire while the destination module is still being downloaded.
// Keep the fault's reload/copy controls usable; browser reload shortcuts retain
// their default behavior even while world input is gated.
if (positionRestore.pending) {
  const blockRestoreInput = (e) => {
    if (!positionRestore.blocked) return;
    const fault = document.getElementById('fault');
    if (fault && !fault.hidden && e.target?.nodeType && fault.contains(e.target)) return;
    e.stopImmediatePropagation();
    if (!(e.type === 'keydown' && (e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)))) e.preventDefault();
  };
  for (const type of ['keydown', 'keyup', 'pointerdown', 'pointerup', 'click', 'wheel']) {
    window.addEventListener(type, blockRestoreInput, { capture: true, passive: false });
  }
}
const autoQuality = params.get('autoquality') !== '0';
const renderScaleParam = clamp(parseFloat(params.get('renderscale')) || 1, 0.1, 1);
// rAF is suspended in hidden tabs, so boot would stall forever there; yield via
// a timer instead, and cap the visible-tab wait so a missed frame can't hang boot.
const nextFrame = () => new Promise((r) => {
  if (document.hidden) { setTimeout(r, 0); return; }
  let done = false;
  const finish = () => { if (!done) { done = true; r(); } };
  requestAnimationFrame(finish);
  setTimeout(finish, 50);
});
const SPACE_AT = 300;
const STATION_LIGHT_RANGE = 160; // metres from the bay, across or up, at which its lamps go out
const ABOARD_AT = 2000;
const SAVE_MAX_RADIUS = 1500; // saved surface positions farther from the origin are rejected
const FADE_DUR = 0.45;

let renderer, scene, camera, toon, mats, room, pod, ship, roverParts, outside, space, starship, orbitBackdrop, post, controls, ui, sound;
let codex, screenMgr, screens, interactables, life, missions, orbs, circuit, finale, synth, echoShards, bell;
let menu, gamepad, eva, skyRun, vault, intro, dawn, comms, pip, crew, toggleSound;
let meadow, sunShadow, fauna, leviathan, wildlife, skySong, worldMap, minimap, flightObstacles;
let surfaceAtFn, terrainAtFn;
let groundHeight = () => -2.75;
let signalTint = () => 0xff9ce9;
let lastLightMod = null;
let swRecovery = null;
let hangarPreloaded = false, exteriorTriggered = false, exteriorLoaded = false, exteriorTerminalError = null;
let surfaceWorldLoaded = false, surfaceWorldTerminalError = null;
let pendingActionGen = 0;
const beginPendingAction = () => ++pendingActionGen;
const isCurrentAction = (gen) => gen === pendingActionGen;
function createLazyLoader(getCached, load, onHit, onError) {
  let pending = null;
  const ensure = () => {
    const cached = getCached();
    if (cached) {
      onHit?.(cached);
      return Promise.resolve(cached);
    }
    pending ??= Promise.resolve().then(load).then((value) => {
      pending = null;
      return value;
    }).catch((err) => {
      pending = null;
      onError?.(err);
      throw err;
    });
    return pending;
  };
  ensure.isPending = () => pending !== null;
  return ensure;
}
const createModuleLoader = (getCached, load, onHit) => createLazyLoader(
  getCached,
  load,
  onHit,
  (err) => { void swRecovery?.recoverOnFailure(err); },
);
// Pure dynamic-import fetcher: single-flight, idempotent, and retry-safe without
// triggering swRecovery on speculative prefetches (the authoritative ensure*
// loader reports failures and invokes swRecovery when a stage is actually needed).
const createModuleFetcher = (load) => {
  let cached = null;
  return createLazyLoader(
    () => cached,
    () => Promise.resolve().then(load).then((value) => {
      cached = value;
      return value;
    }),
  );
};
// Background and optional UI callers may keep playing without these features.
// Cache the failed attempt for the document, instead of retrying rejected
// imports every frame. Required restore/transit/build paths keep using the
// rejecting ensure* functions so missing realms or saved data cannot be ignored.
const unavailableMessage = (label) => `${label} unavailable. Reload Vibes to try again.`;
const optionalLoader = (factory, label, onUnavailable = () => ui?.flash(unavailableMessage(label))) =>
  createTerminalLoader(factory, label, onUnavailable);
const loadExterior = optionalLoader(ensureExterior, 'Exterior systems');
const loadLeviathan = optionalLoader(ensureLeviathan, 'Leviathan');
const loadSkySong = optionalLoader(ensureSkySong, 'Sky song');
const loadBaseBuild = optionalLoader(ensureBaseBuild, 'Field tech');
const loadOrbital = optionalLoader(ensureOrbital, 'Orbital systems');
const loadTrophies = optionalLoader(ensureTrophies, 'Expedition relics');
const loadLastLight = optionalLoader(ensureLastLight, 'Last Light');
const loadWorldMap = optionalLoader(ensureWorldMap, 'Survey map', () => {
  const readout = document.getElementById('mapReadout');
  if (readout) readout.textContent = unavailableMessage('Survey map');
});
const loadGalaxyMap = optionalLoader(ensureGalaxyMap, 'Galaxy map', () => {
  renderOptionalStatus(document.getElementById('galaxyInspect'), unavailableMessage('Galaxy map'));
});

const getLastLightOp = () => {
  if (lastLightMod) return lastLightMod.operation(codex);
  return {
    received: [],
    next: null,
    channel: null,
    complete: Boolean(codex?.dispatches?.has('last-light')),
    tracking: false,
  };
};
const preloadLastLightModules = createModuleFetcher(() => import('./lastLight.js'));
const lastLightLoader = createModuleLoader(
  () => lastLightMod,
  () => preloadLastLightModules().then((m) => {
    lastLightMod = m;
    return m;
  }),
);
function ensureLastLight() {
  return lastLightLoader();
}
function withLastLight(fn) {
  if (lastLightMod) return fn(lastLightMod);
  return loadLastLight().then((mod) => { if (mod) return fn(mod); });
}
const compiledRealms = new Set();
let bootCompiled = false;
let dynamicShadowCasters;
let nurseryHinted = false;
let pack, deposits, wardens, gear, playerRig, visorScanner, breachDeck, wingman, actionSkills, phaseRifts, skyRails, skyIslands, choirVaults, bountyBoard, fieldDispatches, biomes, baseBuild, galaxyMap, exoFx, frontier, weather, worldEvents, trophies, kitHud;
let lastFaunaDisturbAt = -Infinity;

function disturbFauna(origin, radius, intensity = 1) {
  if (!origin || !outside?.group.visible || camera.position.y > SPACE_AT) return;
  if (fieldDispatches?.status === 'active' && fieldDispatches.active?.archetype === 'escort') {
    fieldDispatches.clearHazardNear(origin, Math.max(18, radius * 0.45));
  }
  if (!fauna) return;
  const now = Number.isFinite(simTime) ? simTime : performance.now() / 1000;
  if (now - lastFaunaDisturbAt < 0.5) return;
  lastFaunaDisturbAt = now;
  fauna.disturb(origin, radius, intensity);
}
let roverTurretCool = 0, roverRamCool = 0;
let duskMix = 0; // the Leviathan brings the dusk with her: 0 the player's sun, 1 hers
let shake = 0, screenFlash = 0, damagePulse = 0, impactPulse = 0, speedFx = 0, visorFx = 0, warpFx = 0, overclockFx = 0, reflexFx = 0, phaseFx = 0, empPhasePulse = 0, singularityFx = 0;
let reflexT = 0, hitstopT = 0, slideRamCool = 0, baseStormSurgeT = 0;
let encounterHudEl = null, lastSquallBody = false, lastStormBody = false, lastWarpingBody = false;
const triggerHitstop = (dur = 0.038) => {
  if (!reducedMotion && !speedrunActive) hitstopT = Math.max(hitstopT, dur);
};
const hudInertiaState = createHudInertiaState();
let appRootEl = null;
let lastHudLagX = 0;
let lastHudLagY = 0;
function syncHudInertiaDom(x, y) {
  const qx = Math.round(x * 20) / 20;
  const qy = Math.round(y * 20) / 20;
  if (qx === lastHudLagX && qy === lastHudLagY) return;
  lastHudLagX = qx;
  lastHudLagY = qy;
  appRootEl ??= document.getElementById('app');
  if (!appRootEl) return;
  appRootEl.style.setProperty('--hud-lag-x', `${qx.toFixed(2)}px`);
  appRootEl.style.setProperty('--hud-lag-y', `${qy.toFixed(2)}px`);
}
let photoOverrides = null; // { sun, fov } saved while Photo Mode scrubs them
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let kitHinted = false, toolHinted = null, songHinted = false;
let slideJumpHinted = false;
let arrowHinted = false; // whether the player knows that a tap on an arrow turns to it
let summaryIn = 0; // seconds until the summary of a finished campaign comes up
let litFor = null; // vehicle and daylight state last used by automatic headlights
let nextTask = null, goalText = '';
let firstEntry = false; // true until the expedition is first entered
let expeditionGen = 0; // increments on expedition reset/replay/title return/external clear to cancel stale async actions
const isStaleExpeditionAction = (startGen) =>
  expeditionGen !== startGen || Boolean(menu?.titleOpen || saveClearedExternally || faulted);
let wasLocked = false;
let arcadeCam = null; // { pos, look } while seated at an in-station arcade cabinet
let saveAcc = 0;
const savedPoseCache = createPoseSaveCache();
let saveClearedExternally = false; // another tab erased the expedition: see codex.onReload and build()'s storage listener
const CODEX_KEY = 'solistation-codex-v1';
const SAVE_KEY = 'solistation-save-v1';
const BASE_SAVE_KEY = 'solistation-base-v1';
let roomGroup, hallGroup, propsGroup, stationLights, lightPool, trophyLight, evaLampLight, lightningLight;
let rover, speeder, speederParts, shuttle, spaceMiner, spaceCombat, deepSpace, fieldSurvey, buildMode, encounters, patrols, operationRunner, operationArena, dispatchProps, glimmerCompanion, colossus, wanted, combatFlow, crucibleRunner, crucibleArena, quickWheel, lootBeams, convoy, phaseShift, fleetFormation, dynamicScore;
let medStimTimer = 0;
const FIELD_START = new THREE.Vector3(0, 1100, 0);
const FIELD_RADIUS = 455;
let fade = null, lastPad = null, lastDockReady = false;
let photoCount = 0;
let lastZoneId = null;
let stage = 'init';
let rafId = 0;
let faulted = false;
let contextLost = false;
let startupFinalized = false;
let warmupQueue = null;
let warmupPriorityRealm = null;
const realmWarmWaiters = new Map();
let speedrunCtx = null; // set in build(); finalizeStartup() may run later from webglcontextrestored
let dayPhase = 0;
const userSet = new Set();

function progress(p, label) {
  if (stage !== 'running') stage = label;
  if (ui) ui.setProgress(p, label);
  else setLoadingProgress(p, label);
}

function hasWebGL2() {
  try {
    if (renderer?.capabilities) return Boolean(renderer.capabilities.isWebGL2);
    if (typeof WebGL2RenderingContext === 'undefined') return false;
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function formatDiagnostics(err) {
  const dpr = window.devicePixelRatio || 1;
  const lines = [
    `stage: ${stage}`,
    `viewport: ${window.innerWidth}x${window.innerHeight} @ ${dpr}x (render scale ${settings.resolution.toFixed(2)})`,
    `webgl2: ${hasWebGL2() ? 'yes' : 'no'}`,
    `userAgent: ${navigator.userAgent}`,
  ];
  if (err) {
    const isObj = typeof err === 'object';
    const name = isObj && err.name ? String(err.name) : 'Error';
    const message = sanitizeDiagnosticText(isObj && err.message ? String(err.message) : String(err));
    const header = `${name}: ${message}`;
    const stack = sanitizeDiagnosticText(isObj && err.stack ? String(err.stack) : '');
    lines.push('');
    if (stack && stack.startsWith(header)) lines.push(stack);
    else {
      lines.push(header);
      if (stack) lines.push(stack);
    }
  }
  return lines.join('\n');
}

function showFault(title, err, message) {
  const detail = formatDiagnostics(err);
  if (ui) ui.fault(title, detail, message);
  else showFaultOverlay(title, detail, message);
  syncBuildHud();
}

function clearFault() {
  if (ui) ui.clearFault();
  else clearFaultOverlay();
  syncBuildHud();
}

function scheduleLoop() {
  if (rafId || faulted || contextLost) return;
  rafId = requestAnimationFrame(loop);
}

function stopLoop() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

const CINEMATIC = [
  [3, 0, 6, 0.25, 0.04],
  [0.5, 0, 1.5, 0.0, 0.0],
  [-2.5, 0, -4.5, -0.5, 0.08],
  [-6.5, 0, -2, -1.3, 0.0],
  [-6, 0, 4, -2.3, 0.06],
  [-1, 0, 6.5, -3.2, 0.02],
  [5, 0, 4.5, -4.4, 0.04],
  [6.5, 0, -3, -5.3, 0.06],
  [3, 0, 6, 0.25 - Math.PI * 2, 0.04],
];

function stationExterior(hw, hd) {
  // Wall tops, roof decks and lintels share the exterior collision volume.
  // Leave the lift shaft below -6 m and the actual door openings clear.
  const bay = ROOM.H + 0.4, hall = HALL.h + 0.35, podRoof = POD.H + 0.4;
  const o = [
    { x0: -hw - 0.5, x1: hw + 0.5, z0: -hd - 0.5, z1: hd + 0.5, y0: ROOM.H },
    { x0: HALL.x0 - 0.8, x1: -hw, z0: HALL.z0 - 0.4, z1: HALL.z1 + 0.4, y0: HALL.h, y1: hall },
    { x: POD.cx, z: POD.cz, r: POD.R + 0.7, y0: POD.H, y1: podRoof },
    { x0: -hw - 0.5, x1: -hw, z0: HALL.z0, z1: HALL.z1, y0: DOOR.h },
    { x0: HALL.x0 - 0.5, x1: HALL.x0 + 0.5, z0: HALL.z0, z1: HALL.z1, y0: 2.9, y1: podRoof },
  ];
  o.push({ x0: -hw - 1.2, x1: AIRLOCK.x0, z0: -hd - 1.4, z1: -hd + 0.2 });
  o.push({ x0: AIRLOCK.x1, x1: hw + 1.2, z0: -hd - 1.4, z1: -hd + 0.2 });
  o.push({ x0: -hw - 1.2, x1: hw + 1.2, z0: hd - 0.2, z1: hd + 1.4 });
  o.push({ x0: hw - 0.2, x1: hw + 1.2, z0: -hd - 1.4, z1: hd + 1.4 });
  o.push({ x0: -hw - 1.2, x1: -hw + 0.2, z0: -hd - 1.4, z1: HALL.z0 - 0.4 });
  o.push({ x0: -hw - 1.2, x1: -hw + 0.2, z0: HALL.z1 + 0.4, z1: hd + 1.4 });
  o.push({ y1: hall, x0: HALL.x0 - 0.8, x1: -hw + 0.2, z0: HALL.z0 - 0.9, z1: HALL.z0 - 0.1 });
  o.push({ y1: hall, x0: HALL.x0 - 0.8, x1: -hw + 0.2, z0: HALL.z1 + 0.1, z1: HALL.z1 + 0.9 });
  o.push({ y1: podRoof, x: POD.cx, z: POD.cz, rIn: POD.R + 0.1, rOut: POD.R + 1.5, except: { x0: HALL.x0 - 2.5, x1: HALL.x0 + 2.8, z0: HALL.z0 - 0.2, z1: HALL.z1 + 0.2 } });
  for (const [x, z, radius] of [[-22, -22, 4.5], [20, -26, 3.6], [-46, 12, 5.2]]) {
    o.push({
      x, z, r: radius + 0.6, y1: radius - 2.75,
      span: (px, pz, margin) => {
        const d = Math.max(0, Math.hypot(px - x, pz - z) - margin);
        return { y0: -6, y1: -2.75 + Math.sqrt(Math.max(0.25, radius ** 2 - d ** 2)) };
      },
    });
  }
  for (const [x, z, r, y1] of [[17, -13, 1.6, 3.25], [20, -11, 1.6, 3.25], [23, -13, 1.6, 3.25],
    [-12.5, -13, 0.4, 4.6], [11, -14.5, 0.4, 6.6], [-40, -12, 0.4, 9.6], [12, -16, 1.2, 1]]) o.push({ x, z, r, y1 });
  o.push({ x0: -33.6, x1: -26.4, z0: -2.8, z1: -1.2, y0: -4, y1: -1.4 });
  o.push({ x0: AIRLOCK.x0 - 0.6, x1: AIRLOCK.x1 + 0.6, z0: AIRLOCK.rampEnd - 1, z1: -hd + 0.4, vehicleOnly: true });
  o.push({ x0: -hw - 1.2, x1: -hw + 0.2, z0: HALL.z0 - 0.4, z1: HALL.z1 + 0.4, vehicleOnly: true });
  return o.map((item) => ({ y0: -6, y1: bay, zone: 'outdoors', surface: 'hull', ...item }));
}

function activePad() {
  if (!controls || controls.mode !== 'walk' || fade) return null;
  if (vault ? vault.ready(controls.pos) : (Math.abs(controls.pos.y) < 0.8 && Math.hypot(controls.pos.x - LIFT.x, controls.pos.z - LIFT.z) <= LIFT.r)) return 'lift';
  if (controls.pos.y > ABOARD_AT && starship) {
    if (Math.abs(controls.pos.y - ORBIT.y) < 1.2 && Math.hypot(controls.pos.x - starship.pad.x, controls.pos.z - starship.pad.z) <= starship.pad.r) return 'starship';
  } else if (Math.abs(controls.pos.y) < 1.0 && pod) {
    if (Math.hypot(controls.pos.x - pod.pad.x, controls.pos.z - pod.pad.z) <= pod.pad.r) return 'pod';
  }
  return null;
}

const SURFACE_OUTLINE_FAR = 150;

function setRealm(camY) {
  const aboard = camY > ABOARD_AT;
  const home = !deepSpace?.active;
  const surfaceVis = home && camY < 540;
  if (post) post.outlineFar = surfaceVis ? SURFACE_OUTLINE_FAR : Infinity;
  const deep = controls && vault ? vault.level(controls.pos) : 0; // see Vault.level(): 1 is sealed in, 2 can see up the shaft
  const bayVis = surfaceVis && deep !== 1;
  const outVis = bayVis && deep !== 2;
  roomGroup.visible = bayVis;
  if (trophies) trophies.group.visible = bayVis;
  crew.group.visible = bayVis && crew.up;
  hallGroup.visible = bayVis;
  if (propsGroup) propsGroup.visible = bayVis;
  // Their longest range is 18 m, so far from the station they only cost frame time.
  // The vault borrows them, and the lit bay shows through its windows from nearby.
  stationLights.visible = surfaceVis && camY < STATION_LIGHT_RANGE
    && Math.hypot(camera.position.x, camera.position.z) < STATION_LIGHT_RANGE;
  for (const dr of room.doors) dr.mesh.visible = bayVis;
  pod.holo.visible = bayVis;
  if (outside) {
    if (!outVis && outside.group.visible) interactables?.clearSignals();
    outside.group.visible = outVis;
    outside.skyRig.visible = home && (!surfaceVis || outVis);
  }
  if (roverParts) {
    roverParts.group.visible = outVis;
    if (roverParts.dustMesh) roverParts.dustMesh.visible = outVis;
  }
  if (speederParts) {
    speederParts.group.visible = outVis;
    if (speederParts.dustMesh) speederParts.dustMesh.visible = outVis;
  }
  if (exoFx) exoFx.group.visible = outVis;
  if (frontier) frontier.group.visible = outVis;
  if (weather) weather.group.visible = outVis;
  if (worldEvents) worldEvents.group.visible = outVis;
  if (biomes) biomes.group.visible = outVis;
  if (baseBuild) baseBuild.group.visible = outVis;
  if (buildMode) buildMode.group.visible = outVis && buildMode.active;
  if (encounters) encounters.group.visible = outVis;
  if (patrols) patrols.group.visible = outVis;
  if (operationArena) operationArena.group.visible = outVis && Boolean(operationRunner?.isRunning());
  if (dispatchProps) dispatchProps.group.visible = outVis && Boolean(fieldDispatches?.active);
  if (glimmerCompanion) glimmerCompanion.group.visible = outVis && Boolean(glimmerCompanion.active);
  if (colossus) colossus.root.visible = outVis && Boolean(colossus.alive);
  if (crucibleArena) crucibleArena.root.visible = outVis;
  if (lootBeams) lootBeams.group.visible = outVis;
  if (convoy) convoy.root.visible = outVis;
  if (phaseShift) phaseShift.group.visible = outVis;
  const orbitVis = home && !aboard && camY > SPACE_AT;
  if (fleetFormation) {
    fleetFormation.group.visible = orbitVis || Boolean(fleetFormation.support?.active && !aboard && camY > SPACE_AT);
    fleetFormation.supportGroup.visible = Boolean(fleetFormation.support?.active && !aboard && camY > SPACE_AT);
  }
  if (space) space.group.visible = orbitVis;
  if (spaceMiner) {
    const minerVis = !aboard && (camY > SPACE_AT || spaceMiner.hasActiveEffects);
    spaceMiner.boltMesh.visible = minerVis;
    spaceMiner.missileMesh.visible = minerVis;
    spaceMiner.shardMesh.visible = minerVis;
    spaceMiner.ringMesh.visible = minerVis;
    if (aboard && spaceMiner.beamGroup) spaceMiner.beamGroup.visible = false;
  }
  if (spaceCombat) spaceCombat.group.visible = orbitVis;

  if (ship) {
    const shuttleHigh = ship.group.position.y > ABOARD_AT;
    ship.group.visible = controls?.mode === 'fly' || (aboard ? shuttleHigh : !shuttleHigh && (!surfaceVis || outVis));
  }

  if (orbitBackdrop) orbitBackdrop.visible = home && (camY > 180);
  if (starship) {
    starship.group.visible = home && (camY > SPACE_AT);
    starship.interior.visible = aboard && controls?.mode !== 'outside' && controls?.mode !== 'fly' && controls?.mode !== 'eva';
  }

  if (bootCompiled && post) {
    const realmKey = aboard ? 'aboard' : camY >= 540 ? 'orbit' : 'surface';
    if (!compiledRealms.has(realmKey) && (realmKey !== 'aboard' || (starship?.interiorReady && starship.interior?.visible))) {
      compiledRealms.add(realmKey);
      const skip = new Set();
      if (starship?.interior && !starship.interior.visible) skip.add(starship.interior);
      if (orbitBackdrop && !orbitBackdrop.visible) skip.add(orbitBackdrop);
      post.compile({ visibleRoots: true, skip });
    }
  }
}

function toggleOutsideView() {
  if (!controls || fade) return;
  if (controls.mode === 'outside') {
    controls.setMode('walk');
    ui.setHint(hintText());
    return;
  }
  if (camera.position.y > ABOARD_AT && controls.mode === 'walk') {
    controls.setMode('outside');
    ui.setHint(hintText());
  }
}

function applyStationMood(mood) {
  if (!room?.bayLights) return;
  const presets = {
    standard: { color: 0xe3f1ff, power: 20, strip: 0xd8f6ff },
    amber: { color: 0xffcf8a, power: 18, strip: 0xffe4a8 },
    night: { color: 0xa488ff, power: 12, strip: 0x9988ff },
  };
  const p = presets[mood] || presets.standard;
  for (const l of room.bayLights) {
    l.color.setHex(p.color);
    l.intensity = p.power;
  }
  mats.light.color.setHex(p.strip);
  screenMgr?.markAllDirty();
}

const inOpen = () => controls.zone === 'outdoors' || controls.zone === 'miningCamp';
// Where the Analysis Visor can scan: on foot, outdoors, with the view free.
const visorAllowed = () => controls.mode === 'walk' && !fade && !ui.photoMode && inOpen() && camera.position.y < SPACE_AT;
const ventTool = () => { if (controls && !controls.frozen && controls.mode === 'walk' && gear) gear.thermalVent(); };
const exoMelee = () => { if (controls && !controls.frozen && controls.mode === 'walk' && gear && !buildMode?.active) gear.exoMelee(); };
const LEVIATHAN_SUN = 0.05;
const sunNow = () => lerp(settings.sun, Math.min(settings.sun, LEVIATHAN_SUN), duskMix * duskMix * (3 - 2 * duskMix));

// Lights the sky for the sun as it stands now, dusk included.
const _atmoDay = new THREE.Color(0xf5c9a4);
const _atmoDusk = new THREE.Color(0xe4a8cc);
const _atmoNight = new THREE.Color(0x3e4c7a);
const _rimDay = new THREE.Color(0xffe3b0);
const _rimNight = new THREE.Color(0x8ef4ff);
function applySky() {
  if (!outside) return null;
  const s = sunNow();
  const horizon = outside.setSun(s);
  if (orbitBackdrop) orbitBackdrop.userData.uSunDir.value.copy(outside.sunDir);
  if (post?.uniforms?.uAtmoColor) {
    if (s >= 0.35) post.uniforms.uAtmoColor.value.lerpColors(_atmoDusk, _atmoDay, clamp((s - 0.35) / 0.55, 0, 1));
    else post.uniforms.uAtmoColor.value.lerpColors(_atmoNight, _atmoDusk, clamp(s / 0.35, 0, 1));
  }
  if (toon?.uniforms?.uRimColor) {
    toon.uniforms.uRimColor.value.lerpColors(_rimNight, _rimDay, clamp(s / 0.35, 0, 1));
  }
  return horizon;
}

// What each held tool does: gamepad(g), keyboard and mouse, touch.
const TOOL_HINT = {
  multitool: [(g) => `Hold ${g.RT} to mine · ${g.LT} zoom`, 'Hold LMB or X to mine · RMB or 4 aim · R vent', 'Hold MINE on a crystal or boulder · drag to aim'],
  blaster: [(g) => `${g.RT} fire · ${g.LT} aim · ${g.LT} + ←/→ swap`, 'LMB or X fire · RMB + fire for lance · R vent · [ ] swap · hold + 1–8', 'Hold FIRE · drag to aim · FRAME to swap'],
  grapple: [(g) => `Hold ${g.RT} to hook & reel, release to fling`, 'Hold left mouse or X to reel in · let go to fling', 'Hold HOOK to reel in · let go to fling'],
};
function hintText() {
  if (!controls) return '';
  const g = PAD_GLYPHS[gamepad?.profile || 'xbox'] || PAD_GLYPHS.xbox;
  if (buildMode?.active) {
    if (gamepad?.active) return `3D Build Mode · ${g.LB}/${g.RB} cycle · ${g.Y} rotate · ${g.RT} place · ${g.X} scrap · ${g.B} exit`;
    if (isTouch) return '3D Build Mode · aim to place holographic piece · tap ROT, PLACE, or SCRAP';
    return '3D Build Mode · Q/E cycle · R rotate · LMB/F place · RMB/X scrap · 5 or Esc exit';
  }
  const m = controls.mode;
  if (m === 'ride') {
    if (gamepad?.active) return `Left stick steer and surge · right stick look · ${g.A} climb · ${g.LT} dive · D-pad left view · ${g.Y} to leap off`;
    return isTouch ? 'Left thumb steer and surge · right thumb look · UP / DOWN · LEAP to jump off' : 'A/D steer · W/S surge · Space/Shift climb and dive · mouse look · V view · E to leap off';
  }
  if (gamepad?.active) {
    if (m === 'sit') return `Command Chair · right stick to look · ${g.A} or left stick to stand up`;
    if (m === 'drive') return `Left stick steer · ${g.RT} accel/turbo · ${g.LT} brake · ${g.B} drift · ${g.A} jump · ${g.RB} turret · ${g.X} exit`;
    if (m === 'fly') {
      if (shuttle.autopilot) return shuttle.autopilot.kind === 'dock' ? 'Docking autopilot engaged · approaching Shearwater Flight Deck…' : 'Undocking autopilot engaged · clearing Flight Deck…';
      if (shuttle.landed) return '';
      if (shuttle.inDockCorridor()) return `Shearwater Flight Deck corridor · press ${g.Y} to engage docking autopilot`;
      return `Left stick fly · ${g.A}/↓ climb/dive · ${g.LT} brake · ${g.B} boost · ${g.RB} roll · ${g.RT} fire · ← missile · ${g.X} link/swap · ${padFlightGalaxyLabel(gamepad.profile)} galaxy`;
    }
    if (m === 'eva') return `Left stick thrust · right stick look · ${g.A}/${g.RT} up · ${g.LT} down · ${g.RB} lamp · ${g.X} align · ${g.LB} ping · ${g.Y} airlock`;
    if (m === 'outside') return `Outside view · right stick to orbit · ${g.B} to go back inside`;
    if (m === 'walk') {
      const padZone = activePad();
      if (padZone === 'pod') return `${g.RB} to transit to the Shearwater · ${g.View} for skills`;
      if (padZone === 'starship') return `${g.RB} to return to Kestrel Outpost · D-pad left for outside view`;
      if (padZone === 'lift') return `${g.RB} to ride the lift ${vault?.below ? 'up to the bay' : 'down to the cryo vault'}`;
      if (gear?.ready) return `${TOOL_HINT[gear.tool][0](g)} · ${g.Y} vent/swap · ${g.RB} dash · ${g.B} slide/slam · ↑ pack · ${g.LT} + ↑ codex`;
      return inOpen()
        ? `Left stick move · ${g.L3} sprint · ${g.A} jump/jet · ${g.RB} dash · ${g.B} slide · ${g.X} interact · ${g.R3} view · ${g.View} skills · ${g.Menu} Command Hub`
        : `Left stick move · ${g.L3} sprint · ${g.R3} view · ${g.X} interact · ${g.LB} radar · ${g.View} skills · ${g.Menu} Command Hub`;
    }
  }
  if (m === 'sit') return isTouch ? 'Command Chair · drag to look · STAND to get up' : 'Command Chair · arrows or mouse to look · WASD or E to stand up';
  if (m === 'drive') return isTouch ? 'Left thumb drives, push further to boost · tap a marker to steer for it · EXIT to get out' : 'W/S drive · A/D steer · Shift turbo · X drift · Space jump · Q radar · L lights · E exit';
  if (m === 'fly') {
    if (shuttle.autopilot) return shuttle.autopilot.kind === 'dock' ? 'Docking autopilot engaged · approaching Shearwater Flight Deck…' : 'Undocking autopilot engaged · clearing Flight Deck…';
    if (shuttle.landed) return '';
    if (shuttle.inDockCorridor()) return 'Shearwater Flight Deck corridor · press F to engage docking autopilot';
    return isTouch
      ? 'Left thumb flies, push further to boost · right thumb aims · tap a marker to turn to it · PING marks what is near'
      : 'WASD fly · Space/Shift ↑↓ · R boost · X brake · Z roll · LMB fire · RMB missile · C swap · V view · Y galaxy';
  }
  if (m === 'eva') return isTouch ? 'Left thumb flies · right thumb looks · tap a marker to turn to it' : 'WASD thrust · arrows or mouse look · Space/Shift up/down · L helmet lamp · E calibrate node · Q ping nodes · F return to the airlock';
  if (m === 'outside') return isTouch ? 'Outside view · drag to orbit · INSIDE to go back' : 'Outside view · drag or use arrows to orbit · scroll to zoom · O to go back inside';
  if (m === 'cinematic') return 'Drifting through the bay · change the view mode to take control';
  if (m === 'gaze') return isTouch ? 'Drag to look out over the frontier · scroll to zoom' : 'Drag or use arrows to look · scroll to zoom';
  const pad = activePad();
  if (pad === 'pod') return isTouch ? 'TRANSIT to beam up to the Shearwater · SURVEY for the Field Survey Codex' : 'T to transit to the Shearwater · K for Field Survey Codex';
  if (pad === 'starship') return isTouch ? 'TRANSIT to return to Kestrel Outpost · explore Deck 01 & Deck 02' : 'T to return to Kestrel Outpost · O for outside view · explore Deck 01 & Deck 02';
  if (pad === 'lift') return `${isTouch ? 'LIFT' : 'T'} to ride ${vault?.below ? 'up to the bay' : 'down to the cryo vault'}`;
  if (gear?.ready) return isTouch ? TOOL_HINT[gear.tool][2] : `${TOOL_HINT[gear.tool][1]} · ${GEAR[gear.tool].tool} holster · B pack`;
  const fly = pack?.has('jetpack');
  if (isTouch) return `Left thumb walks, push further to run · right thumb looks · ${!inOpen() ? 'tap a thing to use it' : fly ? 'JUMP, then hold to fly' : 'PING finds crystals'}`;
  if (controls.locked) return inOpen() ? `WASD move · Space jump${fly ? ', hold to fly' : ''} · E interact · 1–3 tools · 5 build · 6 speeder · Z dash · G grenade · ? help` : 'WASD move · arrows look · E interact / board · Q radar · N map · J missions · ? help · K codex · Esc release';
  if (controls.lockUnavailable) return 'Arrows or drag to look · WASD move · E interact · Q radar · ? help · K codex';
  return 'Click for mouse look · arrows look · WASD move · E interact · N map · ? help · K codex';
}

function apply(key, value, { persist = true } = {}) {
  switch (key) {
    case 'mode':
      if (controls.mode === 'fly' && !shuttle.landed) {
        settings.mode = 'walk';
        ui.sync();
        ui.flash('Land your ship before changing mode');
        return;
      }
      if (controls.mode === 'eva') endEva({ instant: true });
      if (controls.mode === 'drive' || controls.mode === 'fly') leaveVehicle();
      if (controls.mode === 'ride') leapOff();
      if (intro?.running && value !== controls.mode) intro.finish(true);
      if (controls.mode === 'sit') controls.standUp();
      controls.setMode(value);
      break;
    case 'stationMood': applyStationMood(value); break;
    case 'weather': if (weather) weather.setMode(value); break;
    case 'thirdPerson':
      if (controls) controls.thirdPerson = Boolean(value);
      if (value) playerRig?.ensureGLBLoaded();
      break;
    case 'suitTheme':
      if (playerRig?.setPreset(value)) vault?.frost.glove.setPalette(SUIT_PRESETS[value]);
      break;
    case 'shipClass':
      applyShipClass(value, { notify: persist, load: persist });
      ui?.renderStarshipHangar?.();
      break;
    case 'shipTheme':
      if (ship) ship.setTheme(value);
      ui?.renderStarshipHangar?.();
      break;
    case 'dayCycle': case 'guide': break;
    case 'minimap': {
      if (value === 'off') minimap?.setVisible(false);
      else if (!minimap) ensureMinimap().then(() => drawMinimap(performance.now()));
      else drawMinimap(performance.now());
      break;
    }
    case 'exposure': post.uniforms.uExposure.value = value; break;
    case 'sun': {
      persisted.sun = value;
      const horizon = applySky();
      if (horizon) {
        scene.fog.color.copy(horizon);
        post.clearScene.copy(horizon);
      }
      break;
    }
    case 'outline': post.uniforms.uOutline.value = value; break;
    case 'lineWeight': post.uniforms.uThickness.value = value; break;
    case 'steps': toon.setSteps(value); break;
    case 'halftone': toon.uniforms.uHalftone.value = value; break;
    case 'grain': post.uniforms.uGrain.value = value; break;
    case 'glow': post.uniforms.uBloom.value = value; break;
    case 'vignette': post.uniforms.uVignette.value = value; break;
    case 'volume': sound?.setVolume(value); break;
    case 'music': sound?.setMusic(value); break;
    case 'musicLevel': case 'effectsLevel': case 'ambienceLevel': sound?.setLevel(key, value); break;
    case 'muted':
      sound?.setMuted(value);
      syncTitleSoundButton();
      skyRun?.syncSound();
      break;
    case 'fov': controls.fov = value; break;
    case 'resolution': persisted.resolution = value; resize(); break;
    case 'fps': ui.showFps(value); break;
    case 'devTelemetry': ui.refreshFps(); break;
    case 'sensitivity': controls.sensitivity = value; break;
    case 'deadzone': if (gamepad) gamepad.deadzone = value; break;
    case 'vibration': if (gamepad) gamepad.vibration = value; break;
    case 'invertY': controls.invertY = value; break;
    case 'headBob': controls.headBob = value; break;
    case 'hudMode': ui?.setHudMode?.(value); break;
    case 'hudInertia':
      if (!value || reducedMotion || prefersReducedMotion()) {
        stepHudInertia(hudInertiaState, { enabled: false }, 0);
        syncHudInertiaDom(0, 0);
      }
      break;
    case 'shadows': sunShadow?.setEnabled(value); break;
    case 'meadow': meadow?.setAmount(value * (speedrunActive ? 0.25 : isTouch ? 0.55 : 1)); break;
  }
  if (ui) ui.setHint(hintText());
  if (persist && !speedrunActive) saveSettings({ ...settings, ...persisted });
}

function resize() {
  if (!renderer || contextLost) return;
  const w = window.innerWidth, h = window.innerHeight;
  // A collapsed viewport (0 wide or tall) would make camera.aspect NaN or
  // Infinity; keep the last valid size until the window is restored.
  if (w < 1 || h < 1) return;
  const dpr = Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 2);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  if (!post || !camera) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const scale = dpr * settings.resolution * renderScaleParam;
  post.setSize(Math.round(w * scale), Math.round(h * scale));
  toon.uniforms.uDotScale.value = 5.5 * scale;
}

// --- vehicles
const yawFacing = (f) => Math.atan2(-f.x, -f.z);

function applyShipClass(classId, { notify = false, load = false } = {}) {
  const spec = effectiveShipSpec ? effectiveShipSpec(classId, codex) : getShipClass(classId);
  if (ship) {
    ship.setClass(spec.id);
    if (load) ship.ensureClassLoaded(spec.id);
  }
  if (shuttle) shuttle.setShipSpec(spec);
  if (spaceMiner) spaceMiner.setShipSpec(spec);
  if (spaceCombat) spaceCombat.setShipSpec(spec);
  if (pack) pack.setShipCargoBonus(spec.mods.extraSlots);
  screenMgr?.markAllDirty(); // bridge and bay displays carry the ship name
  if (notify && ui) {
    sound?.play('craft', { gain: 0.72, pitch: 1.05 });
    ui.showToast('STARSHIP COMMISSIONED', `${spec.name} · ${spec.classLabel}`, 'cyan');
  }
}

function preloadHangarShips() {
  if (!ship || hangarPreloaded) return;
  hangarPreloaded = true;
  for (const cid of SHIP_CLASS_IDS) ship.ensureClassLoaded(cid);
}

function triggerExteriorAssets() {
  if (exteriorTriggered) return;
  exteriorTriggered = true;
  loadExterior();
  ship?.ensureClassLoaded(settings.shipClass);
  loadLeviathan();
  loadSkySong();
  loadBaseBuild();
  kitHud?.preload?.();
}

function boardShip() {
  const p = ship.group.localToWorld(ship.boardLocal.clone());
  const fwd = shuttle ? shuttle.forward : _shipFwd.set(1, 0, 0).applyQuaternion(ship.group.quaternion);
  controls.teleport(p, yawFacing(fwd), 0);
}
const _shipFwd = new THREE.Vector3();
const _cockpitPos = new THREE.Vector3();
function inCockpit() {
  if (!ship?.group?.visible) return false;
  const v = ship.group.worldToLocal(_cockpitPos.copy(controls.pos));
  return v.x > ship.cockpitLocal.x0 && v.x < ship.cockpitLocal.x1 && Math.abs(v.z) < 2.5 && Math.abs(v.y - 0.4) < 1.5;
}
function inShip() {
  if (!ship?.group?.visible) return false;
  const v = ship.group.worldToLocal(_cockpitPos.copy(controls.pos));
  return v.x > -8.2 && v.x < 8.7 && Math.abs(v.z) < 2.65 && Math.abs(v.y - 0.4) < 1.8;
}
function nearRover(maxDist = 5.5) {
  return Boolean(rover && controls && controls.pos.y < ABOARD_AT && controls.pos.distanceTo(rover.group.position) < maxDist);
}
function nearSpeeder(maxDist = 5.0) {
  return Boolean(speeder && controls && controls.pos.y < ABOARD_AT && controls.pos.distanceTo(speeder.group.position) < maxDist);
}
function activeGroundVehicle() {
  return controls?.vehicle === speeder && speeder ? speeder : rover;
}
function surveyPosition() {
  return controls?.mode === 'drive' ? activeGroundVehicle().group.position : controls?.pos;
}
function enterSpeeder() {
  const gen = beginPendingAction();
  if (!speeder) {
    const startAboard = Boolean(controls && controls.pos.y > ABOARD_AT);
    ensureExterior().then(() => {
      if (!isCurrentAction(gen)) return;
      if (!speeder || !controls || fade || menu?.titleOpen || menu?.open || ui?.hasOpenModal?.() || controls.frozen) return;
      if (controls.mode !== 'walk' || (controls.pos.y > ABOARD_AT) !== startAboard) return;
      if (!nearSpeeder(6.5)) return;
      enterSpeeder();
    }, (err) => {
      console.warn('Exterior systems load failed:', err);
      if (isCurrentAction(gen) && !menu?.titleOpen && !fade) ui.flash('Could not load speeder controls — try again.');
    });
    return;
  }
  settings.mode = 'walk'; ui.sync();
  controls.setMode('drive', speeder);
  ui.setHint(hintText());
  ui.flash('Zephyr-9 Speeder online · boost, carve-drift, repulsor hop & twin pulse cannons ready');
}
function summonSpeeder() {
  if (!controls || controls.frozen || fade || menu?.titleOpen || menu?.open || ui?.hasOpenModal?.()) return;
  if (controls.mode !== 'walk' || camera.position.y > SPACE_AT || !inOpen()) {
    ui.flash('Step outside on Serath to summon the Zephyr-9 Speeder');
    return;
  }
  const gen = beginPendingAction();
  if (!speeder) {
    ensureExterior().then(() => {
      if (!isCurrentAction(gen) || !speeder) return;
      summonSpeeder();
    }, (err) => {
      console.warn('Speeder load failed:', err);
      ui.flash('Could not load Zephyr-9 Speeder — try again.');
    });
    return;
  }
  const fx = -Math.sin(controls.yaw), fz = -Math.cos(controls.yaw);
  let sx = controls.pos.x + fx * 6.5;
  let sz = controls.pos.z + fz * 6.5;
  if (!controls.free(sx, sz, 1.5, speeder.group)) {
    sx = controls.pos.x + fx * 4.0;
    sz = controls.pos.z + fz * 4.0;
  }
  const heading = Math.atan2(-fz, fx) + Math.PI * 0.5;
  speeder.summon(sx, sz, heading);
  sound?.play('speederSummon', { gain: 0.85 });
  gamepad?.rumble(0.3, 0.55, 140);
  ui.flash('Zephyr-9 Speeder materialized ahead');
}
function nearShipOutside(maxDist = 14) {
  if (!ship?.group?.visible || !controls || inShip()) return false;
  return Math.abs(controls.pos.y - ship.group.position.y) < 8
    && controls.pos.distanceTo(ship.group.position) < maxDist;
}
function takeControls() {
  const gen = beginPendingAction();
  if (!shuttle) {
    const startAboard = Boolean(controls && controls.pos.y > ABOARD_AT);
    ensureExterior().then(() => {
      if (!isCurrentAction(gen)) return;
      if (!shuttle || !controls || fade || menu?.titleOpen || menu?.open || ui?.hasOpenModal?.() || controls.frozen) return;
      if (controls.mode !== 'walk' || (controls.pos.y > ABOARD_AT) !== startAboard) return;
      if (!inShip()) return;
      takeControls();
    }, (err) => {
      console.warn('Exterior systems load failed:', err);
      if (isCurrentAction(gen) && !menu?.titleOpen && !fade) ui.flash('Could not load flight controls — try again.');
    });
    return;
  }
  ship?.ensureClassLoaded(settings.shipClass);
  loadOrbital();
  settings.mode = 'walk'; ui.sync();
  controls.setMode('fly', shuttle);
  ui.setHint(hintText());
}
function enterRover() {
  const gen = beginPendingAction();
  if (!rover) {
    const startAboard = Boolean(controls && controls.pos.y > ABOARD_AT);
    ensureExterior().then(() => {
      if (!isCurrentAction(gen)) return;
      if (!rover || !controls || fade || menu?.titleOpen || menu?.open || ui?.hasOpenModal?.() || controls.frozen) return;
      if (controls.mode !== 'walk' || (controls.pos.y > ABOARD_AT) !== startAboard) return;
      if (!nearRover(6.5)) return;
      enterRover();
    }, (err) => {
      console.warn('Exterior systems load failed:', err);
      if (isCurrentAction(gen) && !menu?.titleOpen && !fade) ui.flash('Could not load rover controls — try again.');
    });
    return;
  }
  settings.mode = 'walk'; ui.sync();
  controls.setMode('drive', rover);
  ui.setHint(hintText());
}
// Other star systems have nowhere to land or dock: the only way back is the map.
function wayHomeText() {
  const open = gamepad?.active
    ? `use ${padFlightGalaxyLabel(gamepad.profile)} for the Galaxy map`
    : isTouch ? 'tap MAP, then System & Galaxy' : 'press Y for the Galaxy map';
  return `Return to Serath first · ${open}`;
}
function leaveVehicle() {
  if (controls.mode === 'drive') {
    const veh = activeGroundVehicle();
    const isBike = Boolean(veh?.isSpeeder);
    const launchSpd = isBike ? veh.speed : 0;
    const fwd = veh.forward;
    const spot = veh.exitSpot();
    spot.y = controls.floorAt(spot.x, spot.z, { vehicle: true, near: veh.group.position.y }) ?? veh.group.position.y;
    veh.park();
    ui.setRoverGauge(null);
    controls.setMode('walk');
    if (isBike && launchSpd > 10) {
      const carry = Math.min(20, launchSpd * 0.65);
      controls.launch(spot, yawFacing(fwd), fwd.x * carry, 8.2, fwd.z * carry);
      controls.addParkourFlow?.('SPEEDER LAUNCH', 2);
      exoFx?.triggerDash(spot, fwd.x, fwd.z);
      sound?.play('exoSlideJump', { gain: 0.85, pitch: 1.12 });
      ui.showStyle('SPEEDER LAUNCH', '+AERIAL MOMENTUM', 'cyan');
    } else {
      controls.teleport(spot, yawFacing(fwd), 0);
    }
  } else if (controls.mode === 'fly') {
    if (shuttle.autopilot) return;
    if (!shuttle.landed) { ui.flash(deepSpace?.active ? wayHomeText() : 'Land first: slow down and settle onto the pad or dock at the Shearwater'); return; }
    if (ship.group.position.y > ABOARD_AT && !ensureStarshipInterior()) return;
    controls.setMode('walk');
    boardShip();
  }
  ui.setHint(hintText());
}

// --- the cryo vault
function rideLift() {
  if (intro.running) { intro.rideUp(); return; }
  if (fade || controls.mode !== 'walk') return;
  const start = (v) => {
    if (!v || fade || controls.mode !== 'walk' || !v.ride(v.below ? 1 : -1)) return;
    sound.play('liftStart', { gain: 0.9 });
    ui.setHint(hintText());
  };
  if (vault) start(vault);
  else ensureVault().then(start, (err) => {
    console.warn('Cryo vault load failed:', err);
    ui.flash('Could not load cryo vault — try again.');
  });
}

// Moves the lift and the light with the player. The bay's lamps go down to the
// vault while it is sealed, and come back to the bay's own mood after.
function updateVault(dt, t) {
  if (vault) {
    const pipPos = life.drones[0].worldPos;
    if (vault.update(dt, t, controls.pos, pipPos) && !vault.borrowed) applyStationMood(settings.stationMood);
    wakeCrew();
    controls.confined = vault.riding ? [vault.deck] : null;
    if (vault.riding) vault.carry(controls.pos, dt);
    outside.setShade(vault.sunK, vault.skyK);
    post.veiled = vault.group.visible;
  } else {
    wakeCrew();
    outside.setShade(1, 1);
    post.veiled = false;
  }
  if (crew.group.visible) crew.update(t, dt, camera.position);
}

// Once the campaign is over the pods stand empty and the crew are in the bay.
// While the opening is replayed they sleep again, until the hatch parts.
function wakeCrew() {
  const up = codex.finaleCompleted && !(intro?.running && (vault?.hatch ?? 0) <= 0);
  if (crew.up === up) return;
  vault?.setAwake(up);
  crew.setUp(up);
}

function talkTo(id) {
  const extra = [];
  const reacts = CREW_REACTS[id];
  if (reacts) {
    for (const [key, text] of Object.entries(reacts)) {
      const ok = key === 'trophies'
        ? (trophies?.unlockedCount ?? 0) >= 3
        : key === 'circuit'
          ? codex.roverBestSec !== null
          : codex.milestones.has(key);
      if (ok) extra.push(text);
    }
  }
  const base = CREW_TALK[id].filter((line, idx) => (
    !(id === 'vane' && idx === 3 && codex.milestones.has('leviathan'))
    && !(id === 'tenzin' && idx === 3 && codex.roverBestSec !== null)
  ));
  const { who, face, line } = crew.talk(id, pip.reunion(id, base, extra));
  comms.say(line, { who: who.name, kind: 'crew', now: true, pitch: who.voice, at: face });
  if (id === 'lindqvist' && line.includes('torque wrenches')) {
    pip.say(PIP_WRENCH, { wait: 0.35 });
  }
  if (!crew.strangers.length && codex.markFlag('crewMet')) pip.allMet();
}

// --- the story
const INTRO = params.get('intro') !== '0';

function openChapter(ch, kicker = `CHAPTER ${ch.num}`) {
  comms?.announce(kicker, ch.title, ch.subtitle);
}

// The surveyor is standing in the bay, with the opening behind them.
function arriveInBay(skipped) {
  if (skipped || controls.pos.y < -1) controls.reset();
  lastZoneId = null; // name the bay as they step into it
  const { active, allDone } = missions.evaluate();
  if (!allDone) openChapter(active);
  if (pip.met()) resumeExpedition(); // they have only been watching it again
  else {
    pip.next(nextTask, { quiet: true });
    pip.say(WAKING.welcome, { topic: 'task' });
  }
  ui.setHint(hintText());
}

const resumeExpedition = () => pip.resume(nextTask, codex.finaleCompleted && !codex.crewMet);

// PIP-1 chirps as it talks: from where it is, or over the suit radio.
function speak({ kind, pitch, at }) {
  if (kind === 'pip' || kind === 'gull') life.chirp(kind, at);
  const isVoice = kind === 'crew' || kind === 'archive';
  const from = at ?? life.drones[0].worldPos, near = kind === 'crew' || (kind === 'pip' && from.distanceTo(camera.position) < 14);
  sound.play(isVoice ? 'crewTalk' : 'pipTalk', { gain: near ? 0.5 : 0.3, pitch: pitch * (0.92 + Math.random() * 0.18), ...(near && { at: from }) });
}

// --- the Leviathan
function rideLeviathan() {
  if (controls.mode !== 'walk' || !leviathan?.near) return;
  settings.mode = 'walk'; ui.sync();
  leviathan.mount();
  controls.setMode('ride', leviathan);
  sound.play('leviathanSong', { gain: 0.6 });
  codex.unlockLog('leviathan');
  if (!codex.unlockMilestone('leviathan')) ui.flash('She remembers you');
  pip?.react('leviathanRide');
  ui.setHint(hintText());
}

// Off her back and into the open air, jetpack first.
function leapOff() {
  if (controls.mode !== 'ride' || !leviathan) return;
  const p = leviathan.seat.clone(), f = leviathan.forward.clone();
  p.addScaledVector(leviathan.seatUp, 1.4);
  if (inOutpost(p.x, p.z)) { ui.flash('Not over the outpost: steer out over the plains, then leap'); return; }
  leviathan.dismount();
  controls.setMode('walk');
  controls.launch(p, Math.atan2(-f.x, -f.z) + leviathan.lookYaw, f.x * 14, 5, f.z * 14);
  sound.play('gate', { gain: 0.6, pitch: 0.7 });
  if (pack.has('jetpack')) ui.flash(gamepad?.active ? `Hold ${padPromptKey('Space', gamepad.profile)} to slow your fall` : isTouch ? 'Hold JUMP to slow your fall' : 'Hold Space to slow your fall');
  ui.setHint(hintText());
}
const inOutpost = (x, z) => x > HALL.x0 - 24 && x < ROOM.W / 2 + 14 && z > -ROOM.D / 2 - 12 && z < ROOM.D / 2 + 14;

function recordSong(id) {
  const song = SONGS.find((s) => s.id === id);
  const at = songSource(id);
  sound.play(`${id}Call`, { at, ref: 30, gain: 0.9 });
  fauna?.answer(id);
  meadow?.ripple(at.x, at.z);
  const { count, isNew } = codex.recordSong(id, SONGS.length);
  if (!isNew) return;
  if (codex.pinnedWaypoint === `song:${id}`) codex.pinnedWaypoint = null;
  const all = count >= SONGS.length;
  ui.showToast(`${song.name.toUpperCase()} SONG RECORDED`, all
    ? 'The song is whole. Play it at the Choir Spire and watch the sky.'
    : `${song.part} · ${count}/${SONGS.length} parts of a far larger song`, 'cyan');
  if (all) { codex.pinnedWaypoint = 'lm:spire'; pip?.react('songbookFull'); }
  else pip?.react('songFirst');
  refreshProgress();
}

// Where each singer can be found right now.
const _source = new THREE.Vector3();
function songSource(id) {
  if (!fauna) return _source.set(0, groundHeight(0, -40), -40);
  if (id === 'strider') return _source.copy(fauna.herd.members[0].pos);
  if (id === 'skyray') return _source.copy(fauna.flock.members[0].pos);
  const h = fauna.warren.home;
  return _source.set(h.x, groundHeight(h.x, h.y), h.y);
}

function callLeviathan() {
  if (codex.songs.size < SONGS.length || leviathan?.near) return false;
  if (!leviathan) {
    loadLeviathan().then((loaded) => {
      if (loaded) callLeviathan();
      else ui.flash(unavailableMessage('Leviathan'));
    });
    return true;
  }
  leviathan.summon(controls.pos);
  if (codex.pinnedWaypoint === 'lm:spire') codex.pinnedWaypoint = null;
  ui.showToast('THE SONG GOES OUT', 'The light is changing. Something answers from beyond the mesas.', 'cyan');
  pip?.react('leviathanCall');
  refreshProgress();
  return true;
}

function drawMap() {
  if (!ui.mapModal || ui.mapModal.hidden || ui.mapMode === 'galaxy') return;
  if (!worldMap) {
    loadWorldMap();
    return;
  }
  const aboard = controls.pos.y > ABOARD_AT;
  worldMap.draw({
    player: aboard ? (starship?.center ?? _orbitCenterFallback) : surveyPosition(),
    yaw: controls.mode === 'ride' ? (leviathan?.yaw ?? 0) - Math.PI / 2 : controls.mode === 'drive' ? yawFacing(activeGroundVehicle().forward) : controls.mode === 'fly' && shuttle ? yawFacing(shuttle.forward) : controls.yaw,
    rover: roverParts.group.position,
    speeder: speeder?.group?.position ?? null,
    shuttle: ship.group.position,
    codex,
    names: MILESTONES,
    herd: fauna?.herd.members ?? [],
    flock: fauna?.flock.members ?? [],
    warren: fauna?.warren.home ?? null,
    leviathan,
    wardens,
    patrols: patrols?.getMapData?.() ?? null,
    worldEvent: worldEvents?.active ?? null,
    baseItems: baseBuild?.items ?? null,
    pinned: codex.pinnedWaypoint,
  });
}

function drawMinimap(now = performance.now()) {
  if (!controls || !ui) return;
  const aboard = controls.pos.y > ABOARD_AT;
  const flying = controls.mode === 'fly' && Boolean(shuttle);
  let context = null;
  if (controls.mode === 'eva') {
    context = 'eva';
  } else if (flying) {
    context = (shuttle.space < 0.35 && shuttle.group.position.y < 300) ? 'surface' : 'space';
  } else if (aboard) {
    context = controls.mode === 'walk' ? 'starship' : null;
  } else if (controls.mode === 'drive' || controls.mode === 'ride') {
    context = 'surface';
  } else if (controls.mode === 'walk') {
    context = (controls.zone === 'outdoors' || controls.zone === 'miningCamp' || controls.zone === 'cabin' || controls.zone === 'cockpit')
      ? 'surface'
      : 'station';
  }
  const show = settings.minimap !== 'off'
    && !isTouch
    && Boolean(context)
    && !menu?.titleOpen
    && !menu?.open
    && !intro?.running
    && !skyRun?.active
    && !ui.photoMode
    && !ui.hasOpenModal()
    && !fade;
  if (!show) {
    minimap?.setVisible(false);
    return;
  }
  if (!minimap) {
    ensureMinimap();
    return;
  }
  if (outside) minimap.setOutside(outside);
  const playerPos = flying ? shuttle.group.position : surveyPosition();
  if (!playerPos) return;

  let pinnedTarget = null;
  if (codex?.pinnedWaypoint) {
    const wp = getWaypoints().find((w) => w.id === codex.pinnedWaypoint && (context === 'space' ? true : w.realm !== 'space'));
    if (wp?.pos) pinnedTarget = { id: wp.id, name: wp.label, x: wp.pos.x, y: wp.pos.y, z: wp.pos.z };
  }

  let goalTarget = null;
  if (operationRunner?.isRunning?.()) {
    const opGoal = operationRunner.getGoalState?.({ hostilesRemaining: encounters?.livingCount?.() ?? 0 });
    const targetPos = operationArena?.nearestActiveTarget?.(controls.pos)?.pos ?? opGoal?.anchor;
    if (targetPos && Number.isFinite(targetPos.x) && Number.isFinite(targetPos.z)) {
      goalTarget = {
        id: `op:${opGoal?.text || 'active'}`,
        name: opGoal?.text || 'OPERATION',
        x: targetPos.x,
        y: targetPos.y ?? playerPos.y,
        z: targetPos.z,
        dist: Math.hypot(targetPos.x - playerPos.x, targetPos.z - playerPos.z),
      };
    }
  } else if (way?.pos && Number.isFinite(way.pos.x) && Number.isFinite(way.pos.z)) {
    goalTarget = {
      id: way.id || 'goal',
      name: way.name || 'OBJECTIVE',
      x: way.pos.x,
      y: way.pos.y,
      z: way.pos.z,
      dist: way.left ?? way.dist,
    };
  }

  let allies = null;
  if ((context === 'station' || context === 'starship') && life?.drones?.length) {
    const wantRealm = context === 'starship' ? 'aboard' : 'surface';
    allies = [];
    for (let i = 0; i < life.drones.length; i++) {
      const d = life.drones[i];
      if (!d?.worldPos || d.realm !== wantRealm) continue;
      allies.push({ x: d.worldPos.x, y: d.worldPos.y, z: d.worldPos.z });
    }
  }

  let spaceTargets = null;
  if (context === 'eva' || context === 'space') {
    spaceTargets = [];
    if (context === 'eva' && eva) {
      for (let i = 0; i < (eva.nodes?.length ?? 0); i++) {
        const n = eva.nodes[i];
        if (!n || n.done || !n.world) continue;
        spaceTargets.push({ x: n.world.x, y: n.world.y, z: n.world.z, hostile: false });
      }
      if (eva.hatchWorld) {
        spaceTargets.push({ x: eva.hatchWorld.x, y: eva.hatchWorld.y, z: eva.hatchWorld.z, hostile: false });
      }
    } else {
      const orbTargets = orbitalTargets?.() ?? [];
      for (let i = 0; i < orbTargets.length; i++) {
        const t = orbTargets[i];
        if (!t?.pos) continue;
        spaceTargets.push({ x: t.pos.x, y: t.pos.y, z: t.pos.z, hostile: false });
      }
      if (spaceCombat?.raiders?.length) {
        for (let i = 0; i < spaceCombat.raiders.length; i++) {
          const r = spaceCombat.raiders[i];
          if (!r?.alive || !r.mesh?.position) continue;
          const p = r.mesh.position;
          spaceTargets.push({ x: p.x, y: p.y, z: p.z, hostile: true });
        }
      }
      if (spaceCombat?.flagship?.alive && spaceCombat.flagship.pos) {
        const fp = spaceCombat.flagship.pos;
        spaceTargets.push({ x: fp.x, y: fp.y, z: fp.z, hostile: true });
      }
    }
  }

  const yaw = controls.mode === 'ride'
    ? (leviathan?.yaw ?? 0) - Math.PI / 2
    : controls.mode === 'drive'
      ? yawFacing(activeGroundVehicle().forward)
      : flying
        ? yawFacing(shuttle.forward)
        : controls.yaw;
  const activeOpAnchor = operationRunner?.isRunning?.() && operationRunner.stage?.perimeterRadius
    ? operationRunner.activeAnchor
    : null;
  const operationPerimeter = activeOpAnchor
    ? { x: activeOpAnchor.x, z: activeOpAnchor.z, radius: operationRunner.stage.perimeterRadius }
    : null;
  const dispatchWp = fieldDispatches?.activeWaypoint?.() ?? null;
  const dispatchTarget = dispatchWp ? { x: dispatchWp.x, z: dispatchWp.z, label: dispatchWp.label } : null;
  minimap.setVisible(true);
  minimap.draw({
    context,
    player: playerPos,
    yaw,
    mode: settings.minimap,
    driving: controls.mode === 'drive' || (flying && context === 'surface'),
    rover: roverParts?.group?.position ?? null,
    speeder: speeder?.group?.position ?? null,
    shuttle: ship?.group?.position ?? null,
    wingman,
    companion: glimmerCompanion,
    colossus,
    convoy,
    lootDrops: lootBeams?.activeDrops ?? null,
    encounters,
    wardens,
    patrols: patrols?.getMapData?.() ?? null,
    operationPerimeter,
    dispatchTarget,
    baseItems: baseBuild?.items ?? null,
    worldEvent: worldEvents?.active ?? null,
    pinnedTarget,
    goalTarget,
    goalRoute: (context === 'station' || context === 'starship') ? wayRoute : null,
    stationPad: pod?.pad ?? null,
    allies,
    spaceTargets,
    now,
  });
}

// The helmet lamp toggle is shared by the L key, the gamepad RB binding and the
// touch LAMP button, so the HUD flash and sound stay identical on every path.
function toggleHelmetLamp() {
  if (controls.mode !== 'eva' || !eva) return false;
  const on = eva.toggleLamp();
  sound.play('chime', { gain: 0.5, pitch: on ? 1.2 : 0.8 });
  ui.flash(on ? 'Helmet lamp ON' : 'Helmet lamp OFF');
  return on;
}

function toggleVehicle(kind) {
  if (controls.mode === 'sit') { controls.standUp(); return; }
  if (controls.mode === 'drive') { leaveVehicle(); return; }
  if (controls.mode === 'fly') {
    if (kind === 'ship' && shuttle.inDockCorridor()) {
      shuttle.startDock();
      return;
    }
    leaveVehicle();
    return;
  }
  if (controls.mode !== 'walk') return;
  if (kind === 'rover') {
    if (nearSpeeder(5.0)) enterSpeeder();
    else if (nearRover(5.5)) enterRover();
    else if (inShip()) takeControls();
    else if (nearShipOutside(12)) {
      sound.play('door', { gain: 0.7 });
      boardShip();
      ui.flash('Aboard Ibis-7 · walk into the cockpit ahead and press E or F to pilot');
    } else {
      ui.flash('Walk up to the rover (east of the pad) or press ? for Mission Help');
    }
  } else if (kind === 'ship') {
    if (inShip()) takeControls();
    else if (nearShipOutside(15)) {
      sound.play('door', { gain: 0.7 });
      boardShip();
      ui.flash('Aboard Ibis-7 · press F or E to take pilot controls');
    } else {
      ui.flash('Walk up to the Ibis-7 Shuttle on the landing pad (or press ? for Help)');
    }
  }
}

function capturePhoto({ download = true } = {}) {
  return performPhotoCapture({
    ready: Boolean(renderer && post && !faulted && !contextLost),
    render: () => post.render(simTime),
    toDataURL: () => canvas.toDataURL('image/png'),
    download,
    downloadUrl: (url) => {
      const a = document.createElement('a');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.href = url;
      a.download = `vibes-${stamp}.png`;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return true;
    },
    onSuccess: () => {
      photoCount += 1;
      ui?.setPhotoCount?.(photoCount);
      sound?.play('shutter', { gain: 0.9 });
    },
    ui,
  });
}

// Starcatch: while a shooting star is live, the reticle on its head offers the
// catch — the same key path whether or not the player is on the ground, aboard
// or in orbit. Checked before walk/fly fallback prompts since it is the one
// prompt that is about the world rather than the fixture in front of the player.
function starcatchTarget() {
  if (!life?.cosmicSky?.meteorActive?.()) return null;
  const head = life.cosmicSky.meteorHead(_starHead);
  const fwd = camera.getWorldDirection(_camFwd);
  const dir = _starDir.copy(head).sub(camera.position).normalize();
  if (fwd.angleTo(dir) > STARCATCH_CONE) return null;
  return { key: 'G', label: 'STARCATCH' };
}

function catchMeteor() {
  if (!controls || fade || ui?.hasOpenModal()) return false;
  if (!starcatchTarget()) {
    if (life?.cosmicSky?.meteorActive?.()) ui.flash('Starcatch needs the reticle on the comet head');
    return false;
  }
  const etch = life.cosmicSky.etchFromMeteor();
  if (!etch) return false;
  const res = codex.recordStarCatch();
  sound?.play('starCatch', { gain: 0.85 });
  const total = res.count;
  ui.showToast(
    'STAR CAUGHT',
    total <= 3
      ? `${total}/3 caught — ${total < 3 ? 'watch the sky and keep your eye on the next comet' : 'the sky is yours!'}`
      : `${total} comets caught this expedition`,
    'cyan',
  );
  return true;
}

// Fallback prompts that name a second key, reworded for a pad or the touch buttons.
const padKeys = (label, touch) => (gamepad?.active ? padSeatLabel(label, gamepad.profile) : (isTouch && touch ? touch : keyText(label)));

function fallbackPrompt() {
  if (!controls || fade || ui?.hasOpenModal()) return null;
  const waking = intro.prompt();
  if (waking !== undefined) return waking;
  const starcatch = starcatchTarget();
  if (starcatch) return starcatch;
  if (controls.mode === 'walk') {
    if (inCockpit()) return { key: 'F', label: padKeys('PILOT IBIS-7 SHUTTLE (OR E)') };
    if (inShip()) return { key: 'F', label: 'TAKE IBIS-7 PILOT SEAT' };
    if (nearSpeeder(5.0)) return { key: 'E', label: 'MOUNT ZEPHYR-9 SPEEDER' };
    if (nearRover(5.0)) return { key: 'E', label: 'BOARD & DRIVE ROVER' };
    if (inOpen() && fieldDispatches?.active?.archetype === 'triage' && fieldDispatches.active.phase === 'choice') {
      return { key: 'E', label: 'STABILIZE RELIC (+2 CORES) · [R] DISMANTLE' };
    }
    if (inOpen() && baseBuild?.nearestTeleporter?.(controls.pos)) {
      return { key: 'E', label: 'HARMONIC WARP GATE · FAST TRAVEL' };
    }
    if (inOpen() && baseBuild?.nearestSilo?.(controls.pos)) {
      return { key: 'E', label: 'RESOURCE SILO · CLAIM STOCKPILE' };
    }
    if (inOpen() && baseBuild?.nearestHab?.(controls.pos)) return { key: 'E', label: 'HAB FIELD TERMINAL · RESUPPLY' };
    if (inOpen() && glimmerCompanion?.isNearPlayer?.(controls.pos)) {
      return { key: 'E', label: 'PET MEADOW GLIMMER · HARMONIC LUCK' };
    }
    const pad = activePad();
    if (pad === 'pod') return { key: 'T', label: 'TRANSIT TO SHEARWATER' };
    if (pad === 'starship') return { key: 'T', label: 'RETURN TO KESTREL OUTPOST' };
    if (pad === 'lift') return { key: 'T', label: vault?.below ? 'RIDE UP TO THE BAY' : 'RIDE DOWN TO THE CRYO VAULT' };
    return null;
  }
  if (controls.mode === 'fly' && !shuttle.autopilot) {
    const touchOnly = isTouch && !gamepad?.active;
    if (shuttle.inDockCorridor()) return { key: touchOnly ? null : 'F', label: 'ENGAGE SHEARWATER DOCKING AUTOPILOT' };
    if (shuttle.landed && shuttle.docked) return { key: touchOnly ? null : 'F', label: padKeys('DISEMBARK TO FLIGHT DECK · SPACE TO UNDOCK', 'LEAVE TO DISEMBARK · UP TO UNDOCK') };
    if (shuttle.landed) return { key: touchOnly ? null : 'Space', label: padKeys('LIFT OFF · F TO EXIT PILOT SEAT', 'UP TO LIFT OFF · LEAVE TO EXIT PILOT SEAT') };
  }
  return null;
}

function surveyPulse(origin, samples, sites = []) {
  const surface = !reducedMotion && (controls.mode === 'drive' || inOpen());
  const pingTargets = sites.map((s) => ({ ...s, tint: 0xffc677 }));
  for (const c of samples) {
    if (pingTargets.length >= 6) break;
    pingTargets.push({
      x: c.x, y: c.y, z: c.z, typeIndex: c.typeIndex, index: c.index, fresh: c.fresh,
      tint: signalTint(c.typeIndex), bearing: new THREE.Vector3(c.x, c.y + 1.4, c.z),
    });
  }
  navPingedUntil = performance.now() + 8000;
  interactables.triggerPulse(origin, { surface, pingTargets });
  meadow?.ripple(origin.x, origin.z);
}

function triggerVisorBreach(target = visorScanner?.target) {
  if (!breachDeck || !target) return false;
  const res = breachDeck.execute(target, {
    gear,
    wardens,
    encounters,
    patrols,
    visorScanner,
    fx: gear?.fx,
    sound,
    origin: camera.position,
    onEvent: (ev) => {
      triggerHitstop(0.032);
      screenFlash = Math.max(screenFlash, 0.2);
      gamepad?.rumble(0.42, 0.72, 130);
      if (ev.aegisBroken) {
        ui.showStyle('AEGIS BREACHED', 'CHEST CORE EXPOSED · ×2.25', 'amber');
      } else if (ev.proto.id === 'detonate') {
        ui.showStyle('REMOTE DETONATE', ev.hits > 0 ? `${ev.hits} BLASTED` : 'BARREL BREACHED', 'amber');
      } else if (ev.proto.id === 'meltdown') {
        ui.showStyle('THERMAL MELTDOWN', ev.spread > 0 ? `CONTAGION ×${ev.spread + 1}` : 'IGNITED', 'amber');
      } else if (ev.proto.id === 'optic_reboot') {
        ui.showStyle('OPTIC REBOOT', ev.blinded ? 'SEARCHLIGHT BLINDED · 8s' : 'STUNNED 4s · +35% VULN', 'cyan');
      } else if (ev.proto.id === 'neural_hijack') {
        ui.showStyle(
          'NEURAL HIJACK',
          ev.hijacked
            ? 'RAIDER TURNED ROGUE · 9s'
            : ev.blinded
              ? `SENTINEL REWIRED · ${ev.spread || 0} ZAPPED`
              : 'AEGIS STRIPPED · 5s',
          'crimson',
        );
      } else if (ev.proto.id === 'choir_ping') {
        ui.showStyle('CHOIR PING', `${ev.pinged || 0} TAGGED · +${ev.ramRefund || 0} RAM`, 'cyan');
      } else {
        ui.showStyle('SHORT CIRCUIT', ev.reaction ? `${ev.reaction.toUpperCase()} CHAIN` : 'ARC DISRUPT', 'cyan');
      }
      actionSkills?.addCharge(14 + (gear?.cyberMods?.breachSkillRefund || 0));
      bountyBoard?.record('breach', 1);
    },
  });
  if (!res.ok && res.reason === 'low-ram') {
    ui.flash(`Suit RAM low (${Math.floor(res.ram)}/${res.need} needed for ${res.proto.name})`);
  }
  return Boolean(res.ok);
}

function triggerActionSkill() {
  if (!actionSkills || !controls || controls.mode !== 'walk' || !inOpen() || fade) return false;
  const aim = new THREE.Vector3();
  camera.getWorldDirection(aim);
  const res = actionSkills.activate({
    playerPos: controls.pos,
    aimDir: aim,
    ground: (x, z) => outside?.field?.height(x, z) ?? groundHeight(x, z),
    gear,
    controls,
    wardens,
    encounters,
    worldEvents,
    visorScanner,
    breachDeck,
    fx: gear?.fx,
    sound,
    pack,
    onGain: (it, q) => kitHud?.gain?.(it, q),
    onEvent: (ev) => {
      gear?.notifyActionSkill?.();
      triggerHitstop(0.045);
      screenFlash = Math.max(screenFlash, 0.42);
      shake = Math.max(shake, 0.24);
      empPhasePulse = Math.max(empPhasePulse, 0.85);
      gamepad?.rumble(0.75, 0.9, 240);
      if (ev.skill.id === 'supernova') {
        const parts = [ev.hits > 0 && `${ev.hits} HIT`, ev.aegisBroken && 'AEGIS BROKEN', ev.restored > 0 && `+${ev.restored} SHIELD`].filter(Boolean);
        ui.showStyle('SOLAR SUPERNOVA', parts.join(' · ') || 'SOLAR SURGE', 'amber');
      } else if (ev.skill.id === 'sandevistan') {
        ui.showStyle('CHRONO OVERDRIVE', 'TIME DILATION · ZERO HEAT · +50% CRIT', 'cyan');
      } else {
        ui.showStyle('CHOIR SINGULARITY', 'GRAVITON WELL · +45 RAM', 'cyan');
      }
      bountyBoard?.record('actionSkill', 1);
      refreshProgress();
    },
  });
  if (!res.ok && res.reason === 'charging') {
    ui.flash(`${actionSkills.spec.name} charging (${Math.floor(actionSkills.charge)}%)`);
  }
  return Boolean(res.ok);
}

function triggerShipEmp() {
  if (!spaceMiner || !shuttle || controls?.mode !== 'fly' || shuttle.landed || fade) return false;
  const activeCombat = deepSpace?.active ? deepSpace.combat : spaceCombat;
  const res = spaceMiner.triggerEmp(shuttle, { combat: activeCombat, deepSpace });
  if (!res.ok) {
    ui.flash(`Harmonic EMP recharging (${Math.ceil(res.cooldown ?? 0)}s)`);
    return false;
  }
  sound?.play('shipEmp', { gain: 0.95 });
  screenFlash = Math.max(screenFlash, 0.45);
  shake = Math.max(shake, 0.22);
  empPhasePulse = Math.max(empPhasePulse, 0.95);
  gamepad?.rumble(0.7, 0.85, 220);
  const details = [
    res.affected > 0 && `${res.affected} DISRUPTED`,
    res.shieldsStripped > 0 && `−${res.shieldsStripped} SHIELD`,
    res.boltsCleared > 0 && `${res.boltsCleared} BOLTS CLEARED`,
    res.minesCleared > 0 && `${res.minesCleared} MINES CLEARED`,
  ].filter(Boolean);
  ui.showStyle('HARMONIC EMP NOVA', details.join(' · ') || 'SECTOR PULSE', 'cyan');
  return true;
}

function togglePhaseShift(preferred = null) {
  if (!phaseShift || !controls || fade) return null;
  if (controls.mode !== 'walk' && controls.mode !== 'drive') return null;
  const res = phaseShift.toggle(preferred);
  if (!res) return null;
  const isVoid = res.polarity === 'void';
  sound?.play(isVoid ? 'phaseShiftVoid' : 'phaseShiftSolar', { gain: 0.82 });
  gamepad?.rumble(0.22, 0.36, 90);
  phaseFx = Math.max(phaseFx, 0.88);
  ui?.showStyle(res.spec.name, res.spec.perk, isVoid ? 'cyan' : 'amber');
  ui?.setPhaseShift?.({ visible: true, polarity: res.polarity, claimed: phaseShift.claimedCount });
  return res;
}

function callFleetSupport(preferred = null) {
  if (!fleetFormation || !shuttle || !codex || fade) return null;
  if (controls?.mode !== 'fly' || shuttle.landed) return null;
  const fl = readFleet?.(codex.fleet);
  const res = fleetFormation.deploySupport(shuttle.pos, fl, { preferred });
  if (!res) {
    if (fleetFormation.support?.active) ui?.flash('Escort Frigate is already on station');
    else if ((fleetFormation.support?.cooldown || 0) > 0) ui?.flash(`Fleet warp recharging (${Math.ceil(fleetFormation.support.cooldown)}s)`);
    else ui?.flash('Commission a Shearwater Escort Frigate in Pilot → Fleet first');
    return null;
  }
  const ship = FRIGATE_BY_ID?.[res.shipId];
  sound?.play('fleetWarpIn', { gain: 0.96 });
  screenFlash = Math.max(screenFlash, 0.38);
  shake = Math.max(shake, 0.2);
  gamepad?.rumble(0.55, 0.78, 220);
  ui?.showStyle(
    `${(ship?.name || res.shipId).toUpperCase()} WARPED IN`,
    res.role === 'repair' ? 'AEGIS REPAIR AURA & DEFENSE ACTIVE (45s)' : 'ORBITAL RAILGUN BROADSIDE ONLINE (45s)',
    res.role === 'repair' ? 'cyan' : 'amber',
  );
  return res;
}

function triggerRadarPulse() {
  if (!controls || fade) return;
  const aboard = camera.position.y > ABOARD_AT;
  const isSpace = controls.mode === 'fly' && shuttle.space > 0.35;
  if (controls.mode === 'walk' && controls.adsActive && visorScanner?.target) {
    if (visorScanner.target.isHostile && !visorScanner.target.tagged && visorScanner.tagCurrent()) {
      // Immediate Kiroshi Visor Tactical Tag on Q while aiming at an untagged hostile
      return;
    }
    if ((visorScanner.target.isHostile || visorScanner.target.isBarrel) && triggerVisorBreach(visorScanner.target)) {
      return;
    }
  }
  sound.play('radar', { gain: 0.9 });
  playerRig?.triggerScanPulse?.();

  if (controls.mode === 'eva' && eva) {
    const next = eva.nearestOpenNode(controls.pos);
    interactables.triggerPulse(controls.pos, { space: true, pingTargets: next ? [{ x: next.node.world.x, y: next.node.world.y - 9, z: next.node.world.z }] : [] });
    ui.flash(next
      ? `Suit ping · ${next.node.name} sensor node ${Math.round(next.dist)} m · ${codex.hullNodes.size}/${HULL_NODE_IDS.length} aligned`
      : 'Suit ping · all hull sensor nodes aligned');
    return;
  }

  if (aboard && controls.mode !== 'fly') {
    interactables.triggerPulse(controls.pos, { space: false });
    ui.flash(`Deck scan: ${ZONE_TITLES[controls.zone]?.title || controls.zone}`);
    return;
  }

  if (isSpace) {
    interactables.triggerPulse(shuttle.group.position, { space: true });
    navPingedUntil = performance.now() + (isTouch ? 8000 : 2600); // time to tap one
    const from = shuttle.group.position;
    const lines = orbitalTargets().map((t) => `${t.name} ${Math.round(from.distanceTo(t.pos))} m, ${vertCue(t.pos.y - from.y)}`);
    ui.flash(isTouch ? 'Orbital pulse · everything near is marked · tap a marker to turn to it' : `Orbital pulse · ${lines.join(' · ')} · follow the on-screen ◆ markers`);
    if (!deepSpace?.active && space?.relay && !codex.milestones.has('relay')) {
      ui.showToast('ORBITAL PULSE', `Relay KSO-R4 ${Math.round(from.distanceTo(space.relay.position))} m away — follow the pink ◆ marker, slow down within 100 m, then press E`, 'cyan');
    }
    return;
  }

  const origin = surveyPosition();
  // Kiroshi Oracle Optics: Radar pulse outdoors auto-tags all nearby hostiles within 42 m
  const oracleRadius = computeCyberwareMods?.(codex)?.autoTagRadius ?? 0;
  if (oracleRadius > 0 && visorScanner && !isSpace && !aboard) {
    let tagged = 0;
    const tryTag = (e, id, spec) => {
      if (!e || e.dead || e.alive === false || !e.pos || visorScanner.isTagged?.(e)) return;
      if (e.pos.distanceTo(origin) <= oracleRadius) {
        visorScanner.tagEntity?.(e, { id, spec });
        tagged += 1;
      }
    };
    if (wardens?.members) {
      for (const w of wardens.members) tryTag(w, w.boss ? 'overlord' : 'warden', BIO_SPECIES?.[w.boss ? 'overlord' : 'warden']);
    }
    if (encounters?.foes) {
      for (const f of encounters.foes) tryTag(f, f.type || 'jackal', BIO_SPECIES?.[f.type || 'jackal']);
    }
    if (tagged > 0) ui.showStyle('KIROSHI ORACLE', `${tagged} HOSTILE${tagged === 1 ? '' : 'S'} TAGGED`, 'cyan');
  }
  const unscanned = radarSamples(outside.crystals, codex, origin);
  const first = unscanned[0];
  const lead = first && `${first.fresh ? 'NEW · ' : ''}${crystalName(first.typeIndex)} ${metres(first.dist)}`;

  // Rover Exocraft Geoscan Radar reaches 360 m for Vaults, Salvage Pods & Frontier Wonders!
  if (controls.mode === 'drive') {
    const geoTargets = [];
    const cache = gear?.nearestCache(origin, 360);
    if (cache) geoTargets.push(cache);
    const nearestVault = VAULTS
      .map((v) => ({ x: v.x, y: groundHeight(v.x, v.z), z: v.z, name: v.name, dist: Math.hypot(v.x - origin.x, v.z - origin.z) }))
      .filter((v) => v.dist <= 360)
      .sort((a, b) => a.dist - b.dist)[0];
    if (nearestVault) geoTargets.push(nearestVault);
    const wonders = [
      { x: MONOLITH_SITE.x, y: groundHeight(MONOLITH_SITE.x, MONOLITH_SITE.z), z: MONOLITH_SITE.z, name: 'Obsidian Monolith' },
      { x: OBSERVATORY_SITE.x, y: groundHeight(OBSERVATORY_SITE.x, OBSERVATORY_SITE.z), z: OBSERVATORY_SITE.z, name: 'Sunken Observatory' },
      ...PHASE_RIFT_SITES.map((rf) => ({ x: rf.x, y: groundHeight(rf.x, rf.z), z: rf.z, name: rf.shortName })),
      ...GEYSER_SITES.map((g) => ({ x: g.x, y: groundHeight(g.x, g.z), z: g.z, name: g.name })),
    ].map((w) => ({ ...w, dist: Math.hypot(w.x - origin.x, w.z - origin.z) })).filter((w) => w.dist <= 360).sort((a, b) => a.dist - b.dist);
    if (wonders[0]) geoTargets.push(wonders[0]);
    surveyPulse(origin, unscanned, geoTargets);
    const tags = [];
    if (cache) tags.push(`Cache ${Math.round(Math.hypot(cache.x - origin.x, cache.z - origin.z))} m`);
    if (nearestVault) tags.push(`${nearestVault.name} ${Math.round(nearestVault.dist)} m`);
    if (wonders[0]) tags.push(`${wonders[0].name} ${Math.round(wonders[0].dist)} m`);
    if (lead) tags.push(lead);
    ui.flash(tags.length ? `Exocraft Geoscan · ${tags.join(' · ')}` : 'Exocraft Geoscan · sector clear within 360 m');
    return;
  }

  // The nearest unopened locker or salvage pod always gets one of the pillars.
  const cache = gear?.nearestCache(origin, 90);
  surveyPulse(origin, unscanned, cache ? [cache] : []);
  // Crystals within hearing answer the pulse with a resonant shimmer pitched to
  // their species frequency — the radar is a question; the crystals answer it.
  // Hearing range matches the crystal hum's 40 m, so a marked cluster is only
  // "heard" where it would also hum.
  for (let i = 0; i < unscanned.length; i++) {
    const c = unscanned[i];
    if (c.dist > 40) continue;
    sound.play('crystalPing', {
      at: { x: c.x, y: c.y + 2.2, z: c.z },
      freq: CRYSTAL_HZ[c.typeIndex % CRYSTAL_HZ.length],
      gain: clamp(0.62 - c.dist / 120, 0.2, 0.5),
      delay: i * 0.14,
    });
  }
  if (controls.mode === 'fly' && !shuttle.landed && !codex.milestones.has('relay')) {
    ui.flash(`Ground radar · climb above ${SPACE_AT + 100} m into the orbital belt, then press Q to locate Relay KSO-R4 (now at ${Math.round(shuttle.group.position.y)} m)`);
  } else if (unscanned.length) {
    ui.flash(`Radar · ${lead}`);
  } else {
    ui.flash('Radar pulse · all Serath crystal signatures catalogued!');
  }
}

const actionLock = new ActionLock();
const TRANSITION_SLOW_LOAD_SEC = 8;
const TRANSITION_SLOW_LOAD_MSG = 'Still loading — slow connection detected. Please wait…';
const TRANSITION_LABELS = {
  starship: 'Transiting to Shearwater…',
  bridge: 'Transiting to Shearwater Bridge…',
  engineering: 'Transiting to Shearwater Engineering…',
  hydroponics: 'Transiting to Shearwater Hydroponics…',
  flightDeck: 'Transiting to Flight Deck…',
  podPad: 'Transiting to Transit Pod…',
  pod: 'Transiting to Transit Pod…',
  bay: 'Returning to Kestrel Bay…',
  hall: 'Transiting to Observation Hall…',
  camp: 'Transiting to Camp 04…',
  ship: 'Boarding Ibis-7…',
  fly: 'Boarding Ibis-7…',
  rover: 'Boarding Rover…',
};

function startFade(teleport, readyPromise = null, { onError = null, label = '', warmRealm = null } = {}) {
  if (fade) return;
  const state = {
    phase: 'out',
    t: 0,
    teleport,
    ready: !readyPromise,
    failed: false,
    warmRealm,
    label: label || 'Loading destination…',
    waitTime: 0,
    overlayShown: false,
    slowShown: false,
  };
  fade = state;
  if (readyPromise) {
    Promise.resolve(readyPromise).then(
      () => {
        state.ready = true;
        if (fade === state && state.overlayShown) {
          state.overlayShown = false;
          ui?.hideTransition?.();
        }
      },
      (err) => {
        state.failed = true;
        state.ready = true;
        if (fade === state && state.overlayShown) {
          state.overlayShown = false;
          ui?.hideTransition?.();
        }
        onError?.(err);
      },
    );
  }
  controls.frozen = true;
  controls?.resetInput();
  ui?.releaseHeldTouch();
  syncBuildHud();
}

const STARCATCH_ACTION = { label: 'STARCATCH', run: () => catchMeteor() };

function actionFor() {
  if (!controls || fade) return null;
  const waking = intro.prompt();
  if (waking !== undefined) return waking && { label: waking.action, run: () => intro.use() };
  if (controls.mode === 'sit') return { label: 'STAND', run: () => controls.standUp() };
  if (controls.mode === 'drive') {
    if (interactables?.active) return { label: interactables.active.action || 'SCAN', run: () => interactables.triggerActive() };
    if (starcatchTarget()) return STARCATCH_ACTION;
    return { label: 'EXIT', run: leaveVehicle };
  }
  if (controls.mode === 'fly') {
    if (shuttle.autopilot) return null;
    if (shuttle.inDockCorridor()) return { label: 'DOCK', run: () => shuttle.startDock() };
    if (interactables?.active) return { label: interactables.active.action || 'SCAN', run: () => interactables.triggerActive() };
    if (starcatchTarget()) return STARCATCH_ACTION;
    return shuttle.landed ? { label: 'LEAVE', run: leaveVehicle } : null;
  }
  if (controls.mode === 'ride') return { label: 'LEAP', run: leapOff };
  if (controls.mode === 'outside') return { label: 'INSIDE', run: toggleOutsideView };
  if (controls.mode === 'eva') {
    if (interactables?.active) return { label: interactables.active.action || 'USE', run: () => interactables.triggerActive() };
    if (starcatchTarget()) return STARCATCH_ACTION;
    return { label: 'AIRLOCK', run: () => endEva() };
  }
  if (controls.mode !== 'walk') return null;
  if (interactables?.active) return { label: interactables.active.action || 'USE', run: () => interactables.triggerActive() };
  if (starcatchTarget()) return STARCATCH_ACTION;
  const pad = activePad();
  if (pad === 'pod') return { label: 'TRANSIT', run: () => goTo('starship') };
  if (pad === 'starship') return { label: 'TRANSIT', run: () => goTo('podPad') };
  if (pad === 'lift') return { label: 'LIFT', run: rideLift };
  if (nearSpeeder(5.2)) return { label: 'MOUNT', run: () => enterSpeeder() };
  if (nearRover(5.5)) return { label: 'ENTER', run: () => toggleVehicle('rover') };
  if (inCockpit() || inShip()) return { label: 'SEAT', run: () => toggleVehicle('ship') };
  return null;
}

// A tap on a thing uses it, so nobody has to line it up with the reticle first.
// One on the prompt does what the prompt says, and one on a marker turns to it.
const tapRay = new THREE.Raycaster(), tapAt = new THREE.Vector2();
function tap(x, y) {
  if (fade || ui.hasOpenModal() || ui.photoMode) return;
  if (intro.running) {
    intro.hurry();
    if (intro.prompt() !== undefined) { intro.use(); return; }
  }
  const { left, top, width, height } = canvas.getBoundingClientRect();
  tapRay.setFromCamera(tapAt.set((x - left) / width * 2 - 1, 1 - (y - top) / height * 2), camera);
  const marker = ui.markerAt(x, y);
  // An edge arrow or a survey label owns its tap. A nearby crystal behind
  // the next return would otherwise steal the tap and scan itself again.
  const turn = marker && (marker.edge || marker.id === 'crystal' || marker.id.startsWith('crystal-'));
  const item = turn ? null : interactables.pick(tapRay.ray, reach());
  if (!item && !marker && !ui.onPrompt(x, y)) return;
  ui.tapRing(x, y);
  if (item) interactables.trigger(item);
  else if (marker) {
    arrowHinted = true;
    controls.faceTo({ halt: haltFor(marker.id), get pos() { return marked.get(marker.id); } }); // which may move on
  }
  else actionFor()?.run();
}

// What interactables need to know to tell what is within reach (compensating for 3rd-person pullback!).
const reach = () => ({
  mode: controls.mode,
  zone: controls.zone,
  offworld: deepSpace?.active || Boolean(shuttle?.warp),
  aboard: camera.position.y > ABOARD_AT,
  visibleZones: starship?.visibleZones,
  extraDist: controls.thirdPerson ? (controls._tpDist || 0) : 0,
});

function relock() {
  if (skyRun?.inStation) return;
  if (isTouch || gamepad?.active || (controls.mode !== 'walk' && controls.mode !== 'sit' && controls.mode !== 'eva' && controls.mode !== 'fly' && controls.mode !== 'ride')) return;
  try {
    const p = canvas.requestPointerLock();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch { /* the next click on the scene retries */ }
}

function setPaused(on, { lock = true } = {}) {
  if (positionRestore.blocked || !menu || menu.titleOpen || faulted || menu.pauseOpen === on) return;
  if (skyRun?.inStation && skyRun.mode !== 'title') return;
  if (on && fade) return;
  if (on) {
    codex?.flush?.();
    savePosition();
    controls?.resetInput();
    ui?.releaseHeldTouch();
    if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  }
  document.getElementById('pauseBay').textContent = intro.running ? 'Skip to the bay' : 'Return to the bay';
  menu.showPause(on); // closing hands focus back to whatever opened the menu
  if (!on && lock) relock();
}

// --- where you left off
let pendingPoseSaveId = null;
let pendingPoseSaveKind = null;

function cancelScheduledPositionSave() {
  if (pendingPoseSaveId === null) return;
  if (pendingPoseSaveKind === 'idle' && typeof cancelIdleCallback === 'function') {
    cancelIdleCallback(pendingPoseSaveId);
  } else {
    clearTimeout(pendingPoseSaveId);
  }
  pendingPoseSaveId = null;
  pendingPoseSaveKind = null;
}

function schedulePositionSave() {
  if (pendingPoseSaveId !== null) return;
  if (positionRestore.blocked || speedrunActive || debugNoSave || saveClearedExternally || storage.writeLocked || !controls || fade || menu?.titleOpen || controls.mode !== 'walk' || !controls.grounded) return;
  if (controls.regionAt(controls.pos.x, controls.pos.z, controls.pos.y)?.frame) return; // the shuttle can move between saves
  if (vault?.riding || intro.running) return;
  const pose = { x: controls.pos.x, y: controls.pos.y, z: controls.pos.z, yaw: controls.yaw, pitch: controls.pitch };
  if (savedPoseCache.matches(pose)) return;
  const run = () => {
    pendingPoseSaveId = null;
    pendingPoseSaveKind = null;
    savePosition();
  };
  if (typeof requestIdleCallback === 'function') {
    pendingPoseSaveKind = 'idle';
    pendingPoseSaveId = requestIdleCallback(run, { timeout: 1000 });
  } else {
    pendingPoseSaveKind = 'timeout';
    const timer = setTimeout(run, 0);
    timer?.unref?.();
    pendingPoseSaveId = timer;
  }
}

function savePosition() {
  cancelScheduledPositionSave();
  if (positionRestore.blocked || speedrunActive || debugNoSave || saveClearedExternally || storage.writeLocked || !controls || fade || menu?.titleOpen || controls.mode !== 'walk' || !controls.grounded) return;
  if (controls.regionAt(controls.pos.x, controls.pos.z, controls.pos.y)?.frame) return; // the shuttle can move between saves
  if (vault?.riding || intro.running) return;
  const pose = { x: controls.pos.x, y: controls.pos.y, z: controls.pos.z, yaw: controls.yaw, pitch: controls.pitch };
  if (savedPoseCache.matches(pose)) return;
  // A pagehide can beat another tab's storage events: read the codex now so a
  // new expedition started there (codex.onReload) stops this stale write.
  codex?.syncFromStorage();
  if (saveClearedExternally) return;
  const res = storage.setJSON(SAVE_KEY, pose);
  if (res.ok) savedPoseCache.remember(pose);
}

function readSavedPosition(res = storage.getJSON(SAVE_KEY)) {
  try {
    const d = res.ok ? res.value : null;
    if (!d || ![d.x, d.y, d.z, d.yaw, d.pitch].every(Number.isFinite)) return null;
    return d;
  } catch { return null; }
}

function savedPositionNeedsRealm(d) {
  if (!d) return null;
  if (d.y > ABOARD_AT) return 'orbital';
  if (d.y < -4.6 && Math.hypot(d.x - VAULT.x, d.z - VAULT.z) < VAULT.r) return 'vault';
  const reg = controls?.regionAt(d.x, d.z, d.y);
  if (reg && (reg.zone === 'bay' || reg.zone === 'hallway' || reg.zone === 'pod')) return null;
  return 'exterior';
}

async function ensureRealmForPosition(d) {
  const realm = savedPositionNeedsRealm(d);
  if (realm === 'orbital') {
    await ensureOrbital();
    ensureStarshipInterior({ throwOnError: true, flashOnError: false });
  } else if (realm === 'vault') await ensureVault();
  else if (realm === 'exterior') await ensureExterior();
}

function loadPosition(d = readSavedPosition()) {
  try {
    if (!d) return null;
    // Saves from before the wreck had a floor may be inside its buried bow.
    // Keep the original horizontal position and any open space under the stern.
    const apron = biomes?.wreckFloor.span(d.x, d.z);
    const near = apron && Math.abs(d.y - groundHeight(d.x, d.z)) <= 0.6
      ? controls.clearanceHeight(d.x, Math.max(apron.y1, d.y), d.z) : d.y;
    const floor = controls.floorAt(d.x, d.z, { near });
    if (floor === null || Math.abs(floor - near) > 0.6) return null;
    if (floor <= ABOARD_AT && Math.hypot(d.x, d.z) > SAVE_MAX_RADIUS) return null;
    if (!controls.canStandAt(d.x, floor, d.z, false, { restoring: true })) return null;
    const zone = controls.regionAt(d.x, d.z, floor)?.zone;
    if (!zone || zone === 'cabin' || zone === 'cockpit') return null;
    return { pos: new THREE.Vector3(d.x, floor, d.z), yaw: d.yaw, pitch: clamp(d.pitch, -1.45, 1.45) };
  } catch { return null; }
}

function titleSummary() {
  if (codex && missions && buildTitleSummary) {
    return buildTitleSummary({ codex, missions, storage, saveKey: SAVE_KEY });
  }
  if (hasStoredExpeditionSave()) {
    return {
      provisional: true,
      state: codexHydrationState === 'error' ? 'error' : 'pending',
    };
  }
  return null;
}

function onAudioUnavailable(reason) {
  ui?.setAudioAvailable(false, reason);
  syncTitleSoundButton();
  skyRun?.syncSound();
}

function onAudioTablesError(reason) {
  syncTitleSoundButton();
  skyRun?.syncSound();
  if (reason) {
    ui?.showToast('AUDIO CUES UNAVAILABLE', 'Sound effects could not load — interact again to retry or reload the page.', 'amber');
  } else {
    ui?.flash('Audio cues restored');
  }
}

function syncTitleSoundButton() {
  const button = document.getElementById('titleSound');
  if (!button) return;
  const unavailable = Boolean(sound?.disabled);
  const reason = sound?.unavailableReason || '';
  const tablesError = !unavailable && Boolean(sound?.tablesError);
  button.disabled = unavailable;
  if (button.dataset) {
    if (tablesError) button.dataset.tablesError = 'true';
    else delete button.dataset.tablesError;
  }
  if (unavailable) {
    button.removeAttribute('aria-pressed');
    button.setAttribute('aria-label', 'Audio unavailable');
    button.title = reason ? `Audio unavailable (${reason})` : 'Audio unavailable';
  } else if (tablesError) {
    button.setAttribute('aria-pressed', String(!sound?.muted));
    button.setAttribute('aria-label', 'Sound (cues failed to load — click or reload to retry)');
    button.title = 'Audio cues could not load — click again to retry or reload the page';
  } else {
    button.setAttribute('aria-pressed', String(!sound?.muted));
    button.setAttribute('aria-label', 'Sound');
    button.title = 'Toggle sound (M)';
  }
}

// Ensure the Sky Run arcade instance exists (used by both the landing screen and in-station cabinets).
const skyRunLoader = createModuleLoader(
  () => skyRun,
  () => import('./skyRun.js').then(({ SkyRun }) => {
    skyRun ??= new SkyRun(
      renderer,
      sound,
      toggleSound,
      (s, w, d) => gamepad?.rumble(s, w, d),
    );
    skyRun.syncSound();
    return skyRun;
  }),
  (instance) => instance.syncSound(),
);
function ensureSkyRun() {
  return skyRunLoader();
}

const preloadVaultModules = createModuleFetcher(() => import('./vault.js'));
const vaultLoader = createModuleLoader(
  () => vault,
  () => preloadVaultModules().then(({ Vault }) => {
    vault = new Vault(scene, {
      mats, toon, lamps: room.bayLights,
      on: { cue: (name, opts) => sound?.play(name, opts) },
    });
    SunShadow.mark(vault.lift);
    vault.frost.glove.setPalette(SUIT_PRESETS[settings.suitTheme]);
    if (intro) intro.vault = vault;
    vault.settle();
    if (controls) {
      controls.allowed.splice(Math.max(0, controls.allowed.length - 1), 0, vault.allowed);
      controls.obstacles.push(...vault.obstacles);
    }
    if (interactables) {
      const addItem = (item) => {
        interactables.add(item);
        things.set(item.id, item);
      };
      addItem({
        id: 'vaultBreaker',
        pos: vault.breaker,
        radius: 0.6, maxDist: 3.6, realm: 'surface',
        enabled: () => !vault.power,
        label: 'THROW THE MAIN BREAKER', action: 'POWER',
        onInteract: () => intro.power(),
      });
      for (const podItem of vault.pods) {
        if (!podItem.who) continue;
        addItem({
          id: `berth-${podItem.who.id}`,
          pos: podItem.face,
          radius: 0.7, maxDist: 3.4, realm: 'surface',
          enabled: () => vault.power && !vault.awake,
          label: `LOOK IN ON ${podItem.who.name}`, action: 'LOOK',
          onInteract: () => {
            sound.play('heartbeat', { at: podItem.face, gain: 0.5 });
            pip.lookIn(podItem.who.id);
          },
        });
      }
    }
    if (startupFinalized && !speedrunActive) scheduleLazyWarmup();
    return vault;
  }),
);
function ensureVault() {
  return vaultLoader();
}

const trophiesLoader = createModuleLoader(
  () => trophies,
  () => import('./trophies.js').then(({ TrophyPedestal }) => {
    trophies = new TrophyPedestal(scene, { mats, light: trophyLight });
    room?.obstacles.push(trophies.obstacle);
    controls?.obstacles.push(trophies.obstacle);
    trophies.sync(codex);
    return trophies;
  }),
);
function ensureTrophies() {
  return trophiesLoader();
}

const worldMapLoader = createModuleLoader(
  () => worldMap,
  () => import('./worldMap.js').then(({ WorldMap }) => {
    worldMap = new WorldMap({
      canvas: document.getElementById('mapCanvas'), songsEl: document.getElementById('mapSongs'), readout: document.getElementById('mapReadout'),
      trailEl: document.getElementById('mapTrail'),
      travelBtn: document.getElementById('mapTravelBtn'),
      outside, ground: groundHeight,
      onPin: (id) => {
        codex.pinnedWaypoint = codex.pinnedWaypoint === id ? null : id;
        refreshProgress();
        drawMap();
      },
      onFastTravel: (spot) => {
        if (!spot?.worldPos || fade) return;
        ui.toggleMap(false);
        sound?.play('fastTravel', { gain: 0.72 });
        const destPos = spot.worldPos;
        startFade(() => {
          if (controls.mode === 'drive' || controls.mode === 'fly') controls.setMode('walk');
          settings.mode = 'walk';
          ui.sync();
          apply('mode', 'walk');
          const isElevatedDeck = spot.kind === 'skyIsland' && Number.isFinite(destPos.y);
          const tx = isElevatedDeck ? destPos.x : destPos.x + 2.4;
          const tz = isElevatedDeck ? destPos.z : destPos.z + 2.4;
          const ty = isElevatedDeck ? destPos.y : groundHeight(tx, tz);
          controls.teleport(new THREE.Vector3(tx, ty, tz), isElevatedDeck ? 0 : Math.atan2(destPos.x - tx, destPos.z - tz), 0);
          if (playerRig) {
            playerRig.bodyYaw = controls.yaw;
            playerRig._moveBlend = 0;
          }
          const transitBanner = spot.kind === 'skyIsland'
            ? 'AETHER TRANSIT'
            : spot.kind === 'choirVault'
              ? 'SANCTUARY TRANSIT'
              : 'OUTPOST TRANSIT';
          ui.showStyle(transitBanner, spot.name.toUpperCase(), 'cyan');
        }, null, { label: `Transiting to ${spot.name}…`, warmRealm: 'surface' });
      },
    });
    drawMap();
    return worldMap;
  }),
);
function ensureWorldMap() {
  return worldMapLoader();
}

const minimapLoader = createModuleLoader(
  () => minimap,
  () => import('./minimap.js').then(({ TacticalMinimap, nextMinimapMode }) => {
    minimap = new TacticalMinimap({
      root: document.getElementById('minimapHud'),
      canvas: document.getElementById('minimapCanvas'),
      badge: document.getElementById('minimapBadge'),
      goalRoot: document.getElementById('minimapGoal'),
      goalName: document.getElementById('minimapGoalName'),
      goalDist: document.getElementById('minimapGoalDist'),
      outside,
      ground: (x, z) => groundHeight(x, z),
      onCycleMode: () => {
        const next = nextMinimapMode(settings.minimap);
        settings.minimap = next;
        ui?.sync?.();
        apply('minimap', next);
        saveSettings(settings);
        const label = next === 'recon' ? 'Recon (180 m)' : next === 'tactical' ? 'Tactical (90 m)' : 'Off';
        ui?.flash?.(`Minimap: ${label}`);
      },
    });
    return minimap;
  }),
);
function ensureMinimap() {
  return minimapLoader();
}

const galaxyMapLoader = createModuleLoader(
  () => galaxyMap,
  () => Promise.all([import('./galaxyMap.js'), import('./deepSpace.js')]).then(([{ GalaxyMap }, { SURVEYS, ANOMALY_SPECS }]) => {
    galaxyMap = new GalaxyMap(document.getElementById('galaxyCanvas'), {
      onSelect: () => ui.renderGalaxyInspector(galaxyMap),
      onWarp: (sel) => engageGalaxyJump(sel),
    });
    galaxyMap.visitedSystems = codex.visitedSystems;
    galaxyMap.fieldSurveys = codex.fieldSurveys;
    galaxyMap.clearedSectors = codex.clearedSectors;
    galaxyMap.anomalies = codex.anomalies;
    galaxyMap.surveys = SURVEYS;
    galaxyMap.anomalySpecs = ANOMALY_SPECS;
    ui.renderGalaxyInspector(galaxyMap);
    galaxyMap.render(0.016, { shipPos: shuttle?.group?.position });
    return galaxyMap;
  }),
);
function ensureGalaxyMap() {
  return galaxyMapLoader();
}

const preloadBaseBuildModules = createModuleFetcher(() => Promise.all([
  import('./baseBuild.js'),
  import('./buildMode.js'),
]));
let baseBuildTerminalError = null;
const baseBuildLoader = createModuleLoader(
  () => (baseBuild && buildMode ? baseBuild : null),
  async () => {
    if (baseBuildTerminalError) throw baseBuildTerminalError;
    const [{ BaseBuilder }, { BuildMode }] = await preloadBaseBuildModules();
    if (!surfaceWorldLoaded || typeof surfaceAtFn !== 'function' || faulted) {
      throw new Error('Surface terrain is not ready for saved base structures');
    }
    try {
      // Legacy saved structures without y must use the published terrain.
      const baseGround = (x, z) => surfaceAtFn(x, z);
      baseBuild = new BaseBuilder(scene, {
        mats,
        // Mesa summits included: the pads check height, and tech below the rock is lost.
        ground: baseGround,
        persist: !speedrunActive,
        obstacles: controls?.obstacles || null,
        onObstaclesChange: () => { if (controls) controls._obstacleIndex = null; },
      });
      buildMode = new BuildMode(scene, baseBuild, {
        ground: baseGround,
        onEvent: (ev, data) => {
          if (ev === 'place') {
            sound?.play('buildPlace', { gain: 0.85 });
            gamepad?.rumble(0.32, 0.52, 110);
            refreshProgress();
          } else if (ev === 'scrap') {
            sound?.play('buildScrap', { gain: 0.78 });
            gamepad?.rumble(0.28, 0.4, 90);
            if (data?.refunded) {
              for (const [it, q] of Object.entries(data.refunded)) kitHud?.gain?.(it, q);
            }
            refreshProgress();
          } else if (ev === 'rotate') {
            sound?.play('buildRotate', { gain: 0.45 });
          } else if (ev === 'blocked') {
            sound?.play('overheat', { gain: 0.4, pitch: 1.3 });
            ui.flash(data?.affordable === false ? 'Need more resources for this structure'
              : data?.atCap ? `Base limit reached (${data.maxItems}/${data.maxItems}) — scrap a structure first`
                : 'Cannot place here — move slightly clear');
          }
          syncBuildHud();
          if (ev === 'toggle') ui.setHint(hintText()); // the hint names this mode's keys
        },
      });
      return baseBuild;
    } catch (err) {
      // Constructors register scene objects/obstacles and storage listeners.
      // A partial mount cannot safely be repeated; require a fresh page.
      baseBuildTerminalError = Object.assign(
        new Error('Saved base failed to initialize cleanly. Reload Vibes to try again.', { cause: err }),
        { baseMountPartial: true },
      );
      throw baseBuildTerminalError;
    }
  },
);
async function ensureBaseBuild() {
  // BaseBuilder hydrates storage in its constructor. Never mount it against
  // provisional ground, even if an optional UI request arrives during boot.
  if (!surfaceWorldLoaded) await ensureSurfaceWorld();
  if (!surfaceWorldLoaded || typeof surfaceAtFn !== 'function' || faulted) {
    throw new Error('Surface terrain is not ready for saved base structures');
  }
  return baseBuildLoader();
}
function isWorldHudSuppressed() {
  return Boolean(
    faulted
    || fade
    || menu?.open
    || ui?.hasOpenModal?.()
    || ui?.photoMode,
  );
}
function syncBuildHud() {
  const hud = document.getElementById('buildHud');
  if (!hud) return;
  if (!buildMode?.active || isWorldHudSuppressed()) {
    hud.hidden = true;
    return;
  }
  const st = buildMode.getHudState(pack);
  hud.hidden = false;
  const nameEl = document.getElementById('buildPieceName');
  const metaEl = document.getElementById('buildPieceMeta');
  const countEl = document.getElementById('buildCount');
  const scrapBtn = document.getElementById('buildScrapBtn');
  const scrapLabel = document.getElementById('buildScrapLabel');
  if (nameEl) nameEl.textContent = `${st.name}${st.snapped ? ' · SNAP' : ''}`;
  if (metaEl) {
    const parts = [Object.entries(st.cost).map(([it, n]) => `${n} ${ITEMS[it]?.name || it}`).join(' · ')];
    if (st.powerLinks > 0) parts.push(`⚡ ${st.powerLinks} POWER LINK${st.powerLinks > 1 ? 'S' : ''}`);
    if (st.kind === 'miner' && st.hotspotPct > 100) parts.push(`HOTSPOT ${st.hotspotPct}%`);
    metaEl.textContent = parts.filter(Boolean).join(' · ');
  }
  if (countEl) countEl.textContent = `${st.count}/${st.maxItems}`;
  if (scrapBtn) {
    scrapBtn.hidden = !st.aimedName;
    if (st.aimedName && scrapLabel) scrapLabel.textContent = `SCRAP ${st.aimedName.toUpperCase()}`;
  }
}
function toggleBuildMode(force) {
  const canUseBuildMode = () => Boolean(
    controls && !controls.frozen && !fade && !menu?.titleOpen && !menu?.open && !ui?.hasOpenModal(),
  );
  if (!canUseBuildMode()) return;
  if (controls.mode !== 'walk' || camera.position.y > SPACE_AT || !inOpen()) {
    if (buildMode?.active) { buildMode.toggle(false); syncBuildHud(); return; }
    ui.flash('Step outside on Serath to enter 3D Build Mode');
    return;
  }
  if (!buildMode) {
    if (force === false) return;
    const gen = beginPendingAction();
    const startGen = expeditionGen;
    ensureBaseBuild().then(() => {
      if (
        !buildMode
        || !isCurrentAction(gen)
        || isStaleExpeditionAction(startGen)
        || !canUseBuildMode()
        || controls.mode !== 'walk'
        || camera.position.y > SPACE_AT
        || !inOpen()
      ) return;
      const on = buildMode.toggle(force ?? true);
      syncBuildHud();
      if (on) ui.flash('3D Build Mode active · rotate, snap & place structures anywhere on Serath');
    }).catch((err) => {
      console.warn('Build Mode load failed:', err);
      if (isCurrentAction(gen) && !isStaleExpeditionAction(startGen) && canUseBuildMode()) {
        ui.flash('Could not load Build Mode — try again.');
      }
    });
    return;
  }
  const on = buildMode.toggle(force);
  syncBuildHud();
  if (on) ui.flash('3D Build Mode active · rotate, snap & place structures anywhere on Serath');
}

const leviathanLoader = createModuleLoader(
  () => leviathan,
  () => import('./leviathan.js').then(({ Leviathan }) => {
    leviathan = new Leviathan(scene, {
      toon, mats, surfaceAt: surfaceAtFn,
      on: {
        arrive: () => ui.showToast('THE LEVIATHAN', gamepad?.active ? `She has come. Look up at her and press ${padPromptKey('E', gamepad.profile)} to ride.` : isTouch ? 'She has come. Look up at her and tap RIDE.' : 'She has come. Look up at her and press E to ride.', 'amber'),
        leave: () => ui.flash('The Leviathan turns for the horizon. Sing at the Choir Spire to call her again.'),
        song: (p, near) => {
          if (camera.position.y > SPACE_AT) return;
          sound.play('leviathanSong', { at: p, ref: near ? 60 : 150, gain: (near ? 0.85 : 0.4) * (inOpen() ? 1 : 0.4) });
          if (!near && !songHinted && inOpen() && !codex.milestones.has('leviathan')) {
            songHinted = true;
            pip?.react('leviathanDistant');
            ui.showToast('A SONG BEYOND THE MESAS', `Something vast is singing out there. ${gamepad?.active ? `Press ${padPromptKey('N', gamepad.profile)} for the survey map` : isTouch ? 'Open the MAP' : 'Press N for the survey map'} to follow it.`, 'cyan');
          }
        },
        ripple: (p) => meadow?.ripple(p.x, p.z, { reach: 260, speed: 58, strength: 1 }),
      },
    });
    for (const m of leviathan.rider.children) m.castShadow = true;
    wildlife?.push(...leviathan.obstacles);
    flightObstacles?.push(...leviathan.obstacles);
    controls?.obstacles.push(...leviathan.obstacles);
    loadSkySong();
    return leviathan;
  }),
);
function ensureLeviathan() {
  return leviathanLoader();
}

const skySongLoader = createModuleLoader(
  () => skySong,
  () => import('./skySong.js').then(({ SkySong }) => {
    skySong = new SkySong((name, opts) => sound.play(name, opts));
    return skySong;
  }),
);
function ensureSkySong() {
  return skySongLoader();
}

const orbitalBundle = () => ({ space, starship, orbitBackdrop, eva, spaceCombat, spaceMiner, deepSpace, fieldSurvey, bell, fleetFormation });
const preloadOrbitalModules = createModuleFetcher(() => Promise.all([
  import('./space.js'),
  import('./starship.js'),
  import('./spaceCombat.js'),
  import('./spaceMining.js'),
  import('./eva.js'),
  import('./deepSpace.js'),
  import('./fieldSurvey.js'),
  import('./toys.js'),
  import('./fleetProps.js'),
]));
const orbitalLoader = createModuleLoader(
  () => (starship ? orbitalBundle() : null),
  () => preloadOrbitalModules().then(([{ buildSpace, buildOrbitBackdrop }, { buildStarship }, { SpaceCombat }, { SpaceMiner }, { EvaSystem }, { DeepSpace }, { FieldSurvey }, { SignalBell }, { CapitalFleetFormation }]) => {
    space = buildSpace(scene, { mats, rng: rng(9001), floor: SPACE_AT + 180, ceiling: SPACE_AT + 700 });
    starship = buildStarship(scene, { mats, rng: rng(4040), screens, lightPool, deferInterior: true }, ORBIT);
    orbitBackdrop = buildOrbitBackdrop(rng(73));
    outside?.skyRig?.add(orbitBackdrop);
    flushHorizonStages();
    bell = new SignalBell(starship.interior, { origin: ORBIT, mats });
    eva = new EvaSystem(starship, { mats, origin: ORBIT, hatchLocal: { x: 8.6, y: DECK.lower + 1.5, z: 4.55 }, scene, lampLight: evaLampLight });
    fleetFormation = new CapitalFleetFormation(scene, { anchor: ORBIT });

    if (life) {
      life.starship = starship;
      if (life.aboardGroup) starship.interior.add(life.aboardGroup);
    }
    orbs?.attachStarshipInterior?.(starship.interior);

    spaceCombat = new SpaceCombat(scene, {
      space,
      mats,
      pack,
      onEvent: (ev, data) => {
        if (ev === 'combatCue') {
          ui.showStyle(data.title, data.detail, data.tone);
        } else if (ev === 'railCharge') {
          sound.play('wardenAlert', { at: data.pos, ref: 300, gain: 0.9, pitch: 1.5 });
          gamepad?.rumble(0.65, 0.45, 200);
          ui.showStyle('RAILGUN LOCK', gamepad?.active ? `${PAD_GLYPHS[gamepad.profile].RB} · ROLL NOW` : isTouch ? 'ROLL NOW' : 'Z · ROLL NOW', 'crimson');
        } else if (ev === 'raiderFire') {
          sound?.play('raiderFire', { at: data.pos, ref: 65, gain: 0.55 });
        } else if (ev === 'raiderHit') {
          sound?.play('asteroidHit', { gain: 0.72, pitch: 1.25 });
          gamepad?.rumble(0.3, 0.5, 80);
          kitHud?.hitMark?.(true);
        } else if (ev === 'raiderDown') {
          sound?.play('raiderDown', { gain: 0.95 });
          bountyBoard?.record('spaceKill', 1);
          gamepad?.rumble(0.8, 0.9, 260);
          shake = Math.max(shake, data?.isAce ? 0.3 : 0.22);
          screenFlash = Math.max(screenFlash, data?.isAce ? 0.65 : 0.5);
          kitHud?.hitMark?.(true);
          const salvage = Object.entries(data.deposited).map(([id, n]) => `+${n} ${id.toUpperCase()}`).join(' · ');
          ui.showStyle(data.isFlagship ? 'BELLWETHER SILENCED' : data.isAce ? 'SOVEREIGN ACE DOWN' : 'RAIDER DOWN', salvage || 'PACK FULL', 'crimson');
          if (data.isFlagship) {
            withLastLight((ll) => {
              if (ll.dispatch(codex, 'bellwether')) {
                if (codex.pinnedWaypoint === 'bellwether') codex.pinnedWaypoint = null;
                ui.showToast('FLEET UPGRADE', 'Missiles reload in 2.7 seconds across all ships.', 'amber');
                hearSignal('bellwether');
              }
            });
          }
          codex.unlockLog('raider');
          if (data?.isAce) pip?.react('sovereignAce');
          else pip?.react('acePilot');
          if (codex.unlockMilestone('acePilot')) refreshProgress();
        } else if (ev === 'rollEvade') {
          sound?.play('shieldDeflect', { gain: 0.85 });
          gamepad?.rumble(0.25, 0.65, 110);
          ui.showStyle('BARREL ROLL EVADE', '+25% PULSE', 'cyan');
        } else if (ev === 'cryoShatter') {
          sound?.play('shipCryoShatter', { gain: 0.92 });
          gamepad?.rumble(0.55, 0.72, 160);
          shake = Math.max(shake, 0.16);
          screenFlash = Math.max(screenFlash, 0.34);
        } else if (ev === 'aegisNova') {
          sound?.play('shipAegisNova', { gain: 0.9 });
          gamepad?.rumble(0.45, 0.75, 170);
          screenFlash = Math.max(screenFlash, 0.3);
        } else if (ev === 'shieldHit') {
          sound?.play('shieldHit', { gain: 0.82 });
          gamepad?.rumble(0.55, 0.45, 150);
          shake = Math.min(0.2, shake + 0.12);
          damagePulse = Math.min(1, damagePulse + 0.78);
        } else if (ev === 'shieldBreak') {
          sound?.play('overheat', { gain: 0.95 });
          gamepad?.rumble(0.9, 0.8, 280);
          shake = Math.max(shake, 0.24);
          screenFlash = Math.max(screenFlash, 0.5);
          ui.flash('Deflector depleted! Hull integrity exposed — barrel-roll to evade!');
        } else if (ev === 'hullHit') {
          sound?.play('shieldHit', { gain: 0.92, pitch: 0.72 });
          gamepad?.rumble(0.75, 0.65, 200);
          shake = Math.min(0.24, shake + 0.16);
          damagePulse = Math.min(1, damagePulse + 0.92);
        } else if (ev === 'hullBreach') {
          sound?.play('overheat', { gain: 1.0, pitch: 0.75 });
          gamepad?.rumble(0.95, 0.95, 320);
          shake = Math.max(shake, 0.3);
          screenFlash = Math.max(screenFlash, 0.62);
          ui.flash('Hull critical · emergency nano-stabilizer engaged!');
        }
      },
      onHarvest: (deposited) => {
        for (const [item, qty] of Object.entries(deposited)) kitHud?.gain?.(item, qty);
        refreshProgress();
      },
    });
    deepSpace = new DeepSpace(scene);
    fieldSurvey = new FieldSurvey(deepSpace, pack);
    spaceMiner = new SpaceMiner(scene, {
      space,
      combat: spaceCombat,
      pack,
      onEvent: (ev, data) => {
        if (ev === 'cannon') {
          const cue = data?.tachyon ? 'shipTachyon' : data?.scatter ? 'shipScatter' : 'shuttleCannon';
          sound?.play(cue, { gain: 0.82, pitch: 0.96 + Math.random() * 0.08 });
          gamepad?.rumble(0.18, 0.32, 60);
        } else if (ev === 'beamVent') {
          sound?.play('shipVent', { gain: 0.9 });
          gamepad?.rumble(0.32, 0.68, 150);
          screenFlash = Math.max(screenFlash, 0.28);
          ui.showStyle('PHASE OVERCLOCK', `${data.duration.toFixed(1)}s SUPERCHARGE`, 'cyan');
        } else if (ev === 'volatileBoom') {
          sound?.play('volatileBoom', { gain: 0.98 });
          gamepad?.rumble(0.85, 0.9, 280);
          shake = Math.max(shake, 0.28);
          screenFlash = Math.max(screenFlash, 0.56);
          ui.showStyle('DEEP-CORE DETONATION', data?.chained ? `${data.chained} CHAIN FRACTURED · +1 CORE` : '+12 SUNGOLD · +1 CORE', 'amber');
        } else if (ev === 'missile') {
          sound?.play('shuttleBoost', { gain: 0.76, pitch: data?.quad ? 1.24 : 1.12 });
          gamepad?.rumble(0.42, 0.65, 140);
          ui.showStyle(data?.quad ? 'SWARM QUAD-SALVO' : 'MICRO-MISSILES', data?.target ? `LOCK: ${data.target.name}` : 'HOMING SALVO', 'cyan');
        }
        else if (ev === 'beamMine') {
          sound?.play('mineBeam', { gain: 0.52, pitch: 0.94 + Math.random() * 0.12 });
          gamepad?.rumble(0.14, 0.28, 50);
          kitHud?.hitMark?.(false);
        } else if (ev === 'asteroidHit') {
          sound?.play('asteroidHit', { gain: 0.72, pitch: 0.92 + Math.random() * 0.16 });
          gamepad?.rumble(0.25, 0.4, 75);
          kitHud?.hitMark?.(false);
        } else if (ev === 'freighterPodCrack') {
          sound?.play('freighterPodCrack', { gain: 0.92 });
          gamepad?.rumble(0.55, 0.78, 175);
          shake = Math.max(shake, 0.16);
          screenFlash = Math.max(screenFlash, 0.34);
          ui.showStyle('CARGO POD BREACHED', data?.remaining > 0 ? `${data.remaining} POD${data.remaining === 1 ? '' : 'S'} REMAINING` : 'REACTOR CORE EXPOSED!', 'amber');
        } else if (ev === 'freighterCoreCrack') {
          sound?.play('freighterCore', { gain: 0.98 });
          gamepad?.rumble(0.85, 0.95, 320);
          shake = Math.max(shake, 0.3);
          screenFlash = Math.max(screenFlash, 0.58);
          shuttle?.boost?.();
          if (grantRelic?.(codex, 'solaris_core')) {
            sound?.play('relicDrop', { gain: 0.92 });
            ui.showToast('MYTHIC RELIC RECOVERED · HELIOS HEART', 'Equipped Solaris Vanguard Core (+12% Weapon Dmg) from the shattered freighter core!', 'amber');
          }
          ui.showStyle('FREIGHTER CORE SHATTERED', '+35 SUNGOLD · +2 CORES · FULL SHIELD', 'amber');
          refreshProgress();
        } else if (ev === 'anomalyComplete') {
          const sys = data?.system;
          const spec = data?.spec;
          if (sys && spec && codex.recordAnomaly(sys.id)) {
            for (const [item, qty] of Object.entries(spec.reward || {})) {
              const took = pack?.add(item, qty) ?? 0;
              if (took > 0) kitHud?.gain?.(item, took);
            }
            sound?.play('milestone', { gain: 0.95 });
            ui.showToast(`ANOMALY LOGGED · ${spec.name.toUpperCase()}`, spec.lore, 'cyan');
            refreshProgress();
          }
        } else if (ev === 'asteroidCrack') {
          sound?.play('asteroidCrack', { gain: 0.95 });
          bountyBoard?.record('asteroidCrack', 1);
          gamepad?.rumble(0.7, 0.85, 220);
          kitHud?.hitMark?.(Boolean(data?.ore));
          if (fieldSurvey.sample(data?.asteroid)) {
            ui.showStyle('SAMPLE SECURED', 'FLY TO THE RELIC', 'cyan');
            refreshProgress();
          } else if (data?.viaBeam) ui.showStyle('PHASE EXTRACTION', '+50% ORE · PULSE FUEL RECHARGED', 'amber');
          shake = Math.max(shake, 0.14);
          screenFlash = Math.max(screenFlash, 0.35);
        }
      },
      onHarvest: (deposited) => {
        for (const [item, qty] of Object.entries(deposited)) kitHud?.gain?.(item, qty);
        refreshProgress();
      },
    });
    if (controls) {
      controls.allowed.unshift(...starship.allowed);
      controls.obstacles.push(...starship.obstacles, bell.obstacle);
      controls.eva = eva;
      controls.outsideCenter = starship.center;
    }
    if (shuttle) {
      shuttle.asteroids = [...space.asteroids, spaceCombat.flagship.mesh];
      shuttle.bumpers = starship.bumpers;
      shuttle.docking = starship.docking;
    }
    const spec = effectiveShipSpec ? effectiveShipSpec(settings.shipClass, codex) : getShipClass(settings.shipClass);
    spaceMiner.setShipSpec(spec);
    spaceCombat.setShipSpec(spec);

    if (interactables) {
      const addItem = (item) => {
        interactables.add(item);
        things.set(item.id, item);
      };
      addItem({
        id: 'derelictRelay',
        pos: () => space.relay.position,
        radius: 36, maxDist: 135, minDot: 0.45, realm: 'surface', modes: ['fly'],
        label: 'DOWNLOAD KSO-R4 BLACK-BOX TELEMETRY', action: 'LINK',
        onInteract: () => {
          sound.play('relay', { gain: 1.0 });
          codex.unlockLog('relay');
          if (codex.unlockMilestone('relay')) hearSignal('relay');
          setRelayRecovered(true);
          screenMgr.markAllDirty();
          ui.showToast('KSO-R4 SIGNAL RECOVERED', 'Black-box archive decoded — read full entry in Codex (K)');
        },
      });
      if (space.vespera) {
        addItem({
          id: 'vesperaBeacon',
          pos: () => space.vespera.beaconPos,
          radius: 65, maxDist: 185, minDot: 0.4, realm: 'surface', modes: ['fly'],
          label: 'SYNC VESPERA SHARD MONOLITH', action: 'SYNC',
          onInteract: () => {
            const claim = claimDiscovery(
              (c) => c.milestones.has('vespera'),
              { sungold: 25, beryl: 20 },
              { log: 'vespera', milestone: 'vespera' },
            );
            if (claim === 'full') return;
            const fresh = claim === 'paid';
            if (!fresh) codex.unlockLog('vespera');
            space.vespera.setSynced(true);
            sound.play('vesperaSync', { gain: 1.0 });
            gamepad?.rumble(0.45, 0.75, 220);
            screenMgr.markAllDirty();
            refreshProgress();
            pip?.react('vespera');
            ui.showToast('VESPERA SHARD SYNCED', fresh ? 'Moonlet monolith locked · +25 Sungold & +20 Cyan Beryl beamed to Field Pack!' : 'Vespera Shard harmonic arch resonates cleanly with Serath.');
          },
        });
      }
      if (space.halcyon) {
        addItem({
          id: 'halcyonCore',
          pos: () => space.halcyon.corePos,
          radius: 58, maxDist: 185, minDot: 0.4, realm: 'surface', modes: ['fly'],
          label: 'SCAN CRYO-COMET HALCYON CORE', action: 'SCAN',
          onInteract: () => {
            const claim = claimDiscovery(
              (c) => c.milestones.has('halcyon'),
              { beryl: 25, sungold: 15 },
              { log: 'halcyon', milestone: 'halcyon' },
            );
            if (claim === 'full') return;
            const fresh = claim === 'paid';
            if (!fresh) codex.unlockLog('halcyon');
            space.halcyon.setSynced(true);
            sound.play('halcyonScan', { gain: 1.0 });
            gamepad?.rumble(0.45, 0.72, 210);
            screenMgr.markAllDirty();
            refreshProgress();
            pip?.react('halcyon');
            ui.showToast('COMET HALCYON SCANNED', fresh ? 'Volatile cryo-core ignited · +25 Cyan Beryl & +15 Sungold collected!' : 'Comet Halcyon’s cyan-gold aurora tail streams across the belt.');
          },
        });
      }
      addItem({
        id: 'evaReturn',
        pos: eva.hatchWorld,
        radius: 1.8, maxDist: 7, modes: ['eva'],
        label: 'RE-ENTER AIRLOCK', action: 'AIRLOCK',
        onInteract: () => endEva(),
      });
      for (const node of eva.nodes) {
        addItem({
          id: `hullNode:${node.id}`,
          pos: node.world,
          radius: 1.5, maxDist: 6.5, modes: ['eva'],
          enabled: () => !node.done,
          label: `RECALIBRATE SENSOR · ${node.name.toUpperCase()}`, action: 'ALIGN',
          onInteract: () => {
            if (!codex.calibrateHullNode(node.id, node.name, HULL_NODE_IDS.length)) return;
            eva.setDone(codex.hullNodes);
            sound.play('scan', { gain: 0.85 });
            sound.play('chime', { gain: 0.6, pitch: 0.9 + codex.hullNodes.size * 0.08 });
            screenMgr.markAllDirty();
            if (codex.hullNodes.size >= HULL_NODE_IDS.length) {
              sound.play('goalScore', { gain: 0.9 });
              ui.showToast('HULL SURVEY COMPLETE', 'All five sensor nodes aligned · head back to the airlock', 'amber');
            }
          },
        });
      }
      for (const pod of eva.pods) {
        addItem({
          id: `evaPod:${pod.id}`,
          pos: () => pod.world,
          radius: 1.8, maxDist: 7.5, modes: ['eva'],
          enabled: () => !pod.collected,
          label: `SALVAGE ${pod.name.toUpperCase()}`, action: 'SALVAGE',
          onInteract: () => {
            if (!codex.recordEvaPod(pod.id)) return;
            eva.setPodsCollected(codex.evaPods);
            for (const [item, qty] of Object.entries(pod.reward || {})) {
              const took = pack?.add(item, qty) ?? 0;
              if (took > 0) kitHud?.gain?.(item, took);
            }
            sound.play('freighterPodCrack', { gain: 0.88 });
            gamepad?.rumble(0.32, 0.56, 130);
            ui.showToast('EVA SALVAGE RECOVERED', `${pod.name} extracted · ${codex.evaPods.size}/${eva.pods.length} hull caches recovered.`, 'cyan');
            refreshProgress();
          },
        });
      }
      eva.setPodsCollected(codex.evaPods);
      addItem({
        id: 'signalBell',
        pos: () => bell.worldPos,
        radius: 1.25, maxDist: 3.6, realm: 'aboard', zone: 'hangar',
        label: 'RING THE SERATH SIGNAL BELL', action: 'RING',
        onInteract: () => {
          const missing = [0, 1, 2, 3, 4].filter((i) => !codex.resonance.has(i));
          const species = missing.length ? missing[0] : codex.bellStrikes % 5;
          const res = codex.recordBellRing(species);
          sound?.play('bell', { gain: 0.95, freq: CRYSTAL_HZ[species] });
          bell.ring(species);
          bell.setRungs(codex.resonance);
          if (res.count >= 5) pip?.react('carillon');
          screenMgr.markAllDirty();
          ui.showToast(
            res.isNew ? 'SIGNAL BELL — NEW SPECIES!' : 'SIGNAL BELL',
            `${CRYSTAL_TYPES[species].name.toUpperCase()} · ${res.count}/5 species · ${res.strikes} strike${res.strikes === 1 ? '' : 's'}${res.count >= 5 ? ' · CARILLON ✦' : ''}`,
            res.isNew ? 'cyan' : 'amber',
          );
        },
      });
    }
    syncWorldFromCodex();
    if (startupFinalized && !speedrunActive) scheduleLazyWarmup();
    setRealm(camera.position.y);
    return orbitalBundle();
  }),
);
function ensureOrbital() {
  return orbitalLoader();
}

function ensureStarshipInterior({ throwOnError = false, flashOnError = true } = {}) {
  if (!starship) return false;
  if (starship.interiorReady) return true;
  let res;
  try {
    res = starship.ensureInterior();
  } catch (err) {
    console.warn('Starship interior build failed:', err);
    if (flashOnError) ui?.flash?.('Could not prepare Shearwater interior — try again.');
    if (throwOnError) throw err;
    return false;
  }
  if (!res?.built) return Boolean(starship.interiorReady);
  if (controls) {
    if (res.allowed?.length) controls.allowed.unshift(...res.allowed);
    if (res.obstacles?.length) controls.obstacles.push(...res.obstacles);
  }
  if (startupFinalized && !speedrunActive) scheduleLazyWarmup();
  setRealm(camera.position.y);
  return true;
}

const exteriorBundle = () => ({
  meadow, deposits, wardens, patrols, fauna, worldEvents, gear, frontier, biomes, visorScanner, breachDeck, wingman, actionSkills, phaseRifts, skyRails, skyIslands, choirVaults, weather, exoFx, rover, shuttle, dispatchProps, glimmerCompanion, colossus, wanted, crucibleArena, lootBeams, convoy, phaseShift,
});

const preloadExteriorModules = createModuleFetcher(() => Promise.all([
  import('./flora.js'),
  import('./deposits.js'),
  import('./wardens.js'),
  import('./fauna.js'),
  import('./worldEvents.js'),
  import('./gear.js'),
  import('./geysers.js'),
  import('./biomes.js'),
  import('./visorScan.js'),
  import('./breach.js'),
  import('./wingman.js'),
  import('./weather.js'),
  import('./exoFx.js'),
  import('./vehicles.js'),
  import('./speeder.js'),
  import('./encounters.js'),
  import('./patrols.js'),
  import('./operationProps.js'),
  import('./dispatchProps.js'),
  import('./companions.js'),
  import('./colossus.js'),
  import('./crucibleProps.js'),
  import('./lootBeams.js'),
  import('./convoy.js'),
  import('./phaseShift.js'),
  import('./stagedMount.js'),
]));
const exteriorLoader = createModuleLoader(
  () => (exteriorLoaded ? exteriorBundle() : null),
  () => {
    if (exteriorTerminalError) return Promise.reject(exteriorTerminalError);
    return preloadExteriorModules().then(([
    { Meadow },
    { Deposits },
    { Wardens },
    { Fauna },
    { WorldEvents },
    { Gear },
    { FrontierWonders },
    { SerathBiomes },
    { VisorScanner },
    { BreachDeck },
    { PipWingman },
    { SerathWeather },
    { ExoFx },
    { Rover, Shuttle },
    { buildSpeeder, SpeederBike },
    { FrontierEncounters },
    { SentinelPatrols },
    { OperationArena },
    { DispatchWorldProps },
    { GlimmerCompanion },
    { SiegeColossus },
    { CrucibleArena },
    { LootBeamSystem },
    { ArmoredConvoy },
    { PhaseShiftSystem },
    { runStagedExteriorMount },
  ]) => {
    runStagedExteriorMount({
      scene,
      controls,
      wildlife,
      flightObstacles,
      interactables,
      things,
      pack,
      preservedObjects: [playerRig?.fpArms],
      sharedMaterials: Object.values(mats ?? {}),
      sharedTextures: [toon?.gradientMap],
      compiledRealms,
      lightPool,
      stage: () => {
        const world = {
          floorAt: (x, z, near) => controls.floorAt(x, z, { vehicle: true, near }),
          free: (x, z, m, skip) => controls.free(x, z, m, skip),
          flightObstacles: () => deepSpace?.active ? null : flightObstacles,
        };
        const nextSpeederParts = buildSpeeder(scene, mats, new THREE.Vector3(-12, groundHeight(-12, -24), -24), { lightPool });
        SunShadow.mark(nextSpeederParts.group);
        const nextSpeeder = new SpeederBike(nextSpeederParts, world, {
          onEvent: (ev, data) => {
            if (ev === 'jump') { sound?.play('speederHop', { gain: 0.85 }); gamepad?.rumble(0.32, 0.5, 110); }
            else if (ev === 'land') {
              const g = clamp(0.45 + (data?.impact ?? 6) * 0.045, 0.4, 0.9);
              sound?.play('roverLand', { gain: g, pitch: 1.2 });
              gamepad?.rumble(g * 0.5, g * 0.35, 95);
            } else if (ev === 'boostStart') { sound?.play('speederBoost', { gain: 0.82 }); gamepad?.rumble(0.35, 0.6, 130); }
            else if (ev === 'driftBoost') {
              sound?.play('roverDriftBoost', { gain: 0.9, pitch: 1.15 + (data?.power ?? 0.5) * 0.22 });
              gamepad?.rumble(0.55, 0.72, 165);
              if ((data?.shieldGain ?? 0) > 0 && gear) {
                gear.shield = Math.min(gear.shieldMax, gear.shield + data.shieldGain);
              }
              ui.showStyle('SLINGSHOT BOOST', data?.shieldGain ? `+48 M/S · +${data.shieldGain} SHIELD` : '+48 M/S TURBO SURGE', 'amber');
            } else if (ev === 'driftShockwave' && data?.pos) {
              sound?.play('driftShockwave', { gain: 0.92 });
              exoFx?.triggerSlam(data.pos, 1.05);
              gamepad?.rumble(0.68, 0.85, 195);
              shake = Math.max(shake, 0.18);
              const r = data.radius ?? 8.0;
              const dmg = Math.round(36 * (data.dmgMul ?? 1));
              let hits = 0;
              if (encounters?.shatterNear) hits += encounters.shatterNear(data.pos, r, dmg, { element: 'arc', wardens: null });
              if (wardens?.members) {
                for (const w of wardens.members) {
                  if (w.dead || w.pos.distanceTo(data.pos) > r) continue;
                  wardens.damage(w, dmg, { crit: true });
                  w.primed = 6.0;
                  hits++;
                }
              }
              if (worldEvents?.shatterNear) worldEvents.shatterNear(data.pos, r, Math.round(45 * (data.dmgMul ?? 1)), pack, (it, q) => kitHud?.gain?.(it, q));
              if (hits > 0) {
                kitHud?.hitMark?.(true);
                ui.showStyle('DRIFT SHOCKWAVE', `${hits} HIT · PRIMED`, 'cyan');
              }
            } else if (ev === 'cannonVent') {
              sound?.play('speederVent', { gain: 0.85 });
              gamepad?.rumble(0.32, 0.55, 110);
              screenFlash = Math.max(screenFlash, 0.22);
              ui.showStyle('CANNON VENT', 'OVERCLOCK 4.0s · +45% ROF', 'cyan');
            } else if (ev === 'cannonOverheat') {
              sound?.play('overheat', { gain: 0.75 });
              ui.flash('Zephyr-9 cannons overheated · vent into Overclock!');
            } else if (ev === 'fire' && gear && data?.origin && data?.dir) {
              const exoMods = speeder?.exocraftMods || {};
              const ocMul = (data.overclocked ? 1.35 : 1) * (exoMods.weaponDmgMul ?? 1);
              const cryoSec = exoMods.weaponCryoSec ?? 0;
              const boostGain = exoMods.shatterBoostGain ?? 0;
              const { foe, encHit, geoHit, dep, point: endPt, obstacle, hit } = gear.traceShot(data.origin, data.dir, data.origin, 85, 0.14);
              gear.fx.lance(data.origin, endPt, data.overclocked ? 'lance' : 'speeder', data.overclocked ? 1.25 : 0.95);
              if (hit) gear.impact(endPt, data.dir, 'speeder', obstacle, (foe || encHit) ? 'armor' : 'ground', 0.95);
              sound?.play('speederCannon', { gain: 0.52, pitch: (data.overclocked ? 1.16 : 0.95) + Math.random() * 0.14 });
              gamepad?.rumble(0.14, 0.22, 45);
              if (encHit?.barrel) {
                encounters?.detonateBarrel(encHit.barrel, { wardens });
                if (boostGain > 0) speeder.boostFuel = Math.min(1, speeder.boostFuel + boostGain);
                kitHud?.hitMark?.(true);
              } else if (encHit?.foe) {
                const dmg = encounters.damage(encHit.foe, Math.round(18 * ocMul), { crit: Boolean(encHit.crit), dir: data.dir, element: cryoSec > 0 ? 'cryo' : undefined });
                if (cryoSec > 0) encHit.foe.cryoT = Math.max(encHit.foe.cryoT || 0, cryoSec);
                kitHud?.hitMark?.(Boolean(encHit.crit));
                kitHud?.damagePop?.(dmg, { crit: Boolean(encHit.crit), element: cryoSec > 0 ? 'cryo' : null, worldPos: endPt, camera });
                if (encHit.foe.primed > 0) gear._shatter?.(encHit.foe);
              } else if (foe) {
                const dmg = Math.round((foe.crit ? 26 : 16) * ocMul);
                wardens.damage(foe.warden, dmg, { crit: Boolean(foe.crit), dir: data.dir, point: endPt });
                if (cryoSec > 0) foe.warden.cryoT = Math.max(foe.warden.cryoT || 0, cryoSec);
                kitHud?.hitMark?.(Boolean(foe.crit));
                kitHud?.damagePop?.(dmg, { crit: Boolean(foe.crit), element: cryoSec > 0 ? 'cryo' : null });
                if (foe.warden.primed > 0) gear._shatter?.(foe.warden);
              } else if (geoHit) {
                worldEvents.damageGeode(geoHit.geode, Math.round(18 * ocMul), pack, (it, q) => kitHud?.gain?.(it, q));
                if (boostGain > 0) speeder.boostFuel = Math.min(1, speeder.boostFuel + boostGain);
                kitHud?.hitMark?.(true);
              } else if (dep) {
                if (dep.vault) wardens.provoke(dep.vault);
                const take = Math.min(3, pack.room(dep.item));
                if (take > 0) {
                  const got = deposits.take(dep, take);
                  if (got > 0) {
                    gear.bankOre(dep.item, got);
                    if (boostGain > 0) speeder.boostFuel = Math.min(1, speeder.boostFuel + boostGain * 0.5);
                  }
                }
              } else if (obstacle?.barricade && encounters?.damageBarricade) {
                encounters.damageBarricade(obstacle.barricade, Math.round(18 * ocMul));
                kitHud?.hitMark?.(false);
              }
            }
          },
        });
        const nextRover = new Rover(roverParts.group, roverParts.wheels, world, {
          headlightGroup: roverParts.headlights,
          headLight: roverParts.headLight,
          steerPivots: roverParts.steerPivots,
          boostPlumes: roverParts.boostPlumes,
          boostOuterMat: roverParts.boostOuterMat,
          jumpPlumes: roverParts.jumpPlumes,
          jumpMat: roverParts.jumpMat,
          brakeLamps: roverParts.brakeLamps,
          dustMesh: roverParts.dustMesh,
          onEvent: (ev, data) => {
            if (ev === 'jump') { sound?.play('roverJump', { gain: 0.85 }); gamepad?.rumble(0.35, 0.5, 110); }
            else if (ev === 'land') {
              const g = clamp(0.45 + (data?.impact ?? 6) * 0.05, 0.45, 0.95);
              sound?.play('roverLand', { gain: g });
              gamepad?.rumble(g * 0.6, g * 0.4, 100);
            } else if (ev === 'boostStart') { sound?.play('roverBoost', { gain: 0.78 }); gamepad?.rumble(0.3, 0.55, 130); }
            else if (ev === 'driftBoost') {
              sound?.play('roverDriftBoost', { gain: 0.88, pitch: 0.95 + (data?.power ?? 0.5) * 0.2 });
              gamepad?.rumble(0.55, 0.7, 160);
              if ((data?.shieldGain ?? 0) > 0 && gear) {
                gear.shield = Math.min(gear.shieldMax, gear.shield + data.shieldGain);
              }
              ui.showStyle('DRIFT BOOST', data?.shieldGain ? `+TURBO · +${data.shieldGain} SHIELD` : '+TURBO SURGE', 'amber');
            }
          },
        });
        const nextShuttle = new Shuttle(ship.group, world, {
          spaceAt: SPACE_AT,
          maxAlt: ORBIT.y + 450,
          spotlightGroup: ship.spotlight,
          onEvent: (ev, data) => {
            if (ev === 'surfaceContact') {
              const force = clamp(data.speed / 42, 0.25, 1);
              if (data.obstacle.fungal) biomes?.pulseCap(data.obstacle, data.point, force);
              sound?.play('roverLand', { gain: 0.6 * force, pitch: 0.68 });
              gamepad?.rumble(force * 0.65, force * 0.45, 120);
            }
            if (ev === 'boostStart') { sound?.play('shuttleBoost', { gain: 0.85 }); gamepad?.rumble(0.45, 0.65, 160); }
            else if (ev === 'roll') {
              sound?.play('shuttleRoll', { gain: 0.78 });
              gamepad?.rumble(0.25, 0.55, 120);
              if (spaceMiner?.triggerRollSurge?.()) {
                ui.showStyle('CHRONO ROLL SURGE', '+35% FIRE RATE · 2.5 s', 'cyan');
              }
            }
          },
          onDockEvent: (ev) => {
            if (ev === 'dockStart') {
              if (!ensureStarshipInterior()) return false;
              starship.setDockOpen(true);
              sound.play('dock', { gain: 0.9 });
              ui.flash('Docking autopilot engaged · lowering mag-field barrier…');
            } else if (ev === 'dockComplete') {
              if (!ensureStarshipInterior()) return false;
              starship.setDockOpen(false);
              sound.play('landing', { gain: 1.0 });
              codex.unlockMilestone('dock');
              screenMgr.markAllDirty();
              ui.showToast('DOCKED · SHEARWATER FLIGHT DECK', 'Press F to disembark and walk aboard Deck 02!');
            } else if (ev === 'undockStart') {
              starship.setDockOpen(true);
              sound.play('dock', { gain: 0.85 });
              sound.play('liftoff', { gain: 0.9 });
            } else if (ev === 'undockComplete') {
              starship.setDockOpen(false);
              ui.flash('Cleared Flight Deck · full flight controls restored');
            }
            ui.setHint(hintText());
          },
        });
        nextShuttle.setShipSpec(effectiveShipSpec ? effectiveShipSpec(settings.shipClass, codex) : getShipClass(settings.shipClass));
        if (space && spaceCombat) {
          nextShuttle.asteroids = [...space.asteroids, spaceCombat.flagship.mesh];
        }
        if (starship) {
          nextShuttle.bumpers = starship.bumpers;
          nextShuttle.docking = starship.docking;
        }
        const nextMeadow = new Meadow(scene, toon, outside.fieldUniforms);
        const nextDeposits = new Deposits(scene, { mats, outside, ground: groundHeight });
        const nextWardens = new Wardens(scene, {
          mats, surfaceAt: surfaceAtFn,
          on: {
            warn: () => ui.flash('Wardens are watching. Leave the Sungold alone and they will leave you alone.'),
            burn: (w, dmg) => kitHud?.damagePop?.(dmg, { element: 'solar', worldPos: w.pos, camera }),
            alert: (v) => {
              sound.play('wardenAlert', { at: v.home, ref: 30, gain: 0.9 });
              if (v.boss) pip?.react('overlordEngage', { front: true });
              ui.showToast('WARDENS AWAKE', pack.has('blaster') ? 'Fire during a charge to interrupt. Aim for the eye.' : 'Run, or come back with a blaster', 'amber');
            },
            cover: (origin, dir, distance) => gear.cover(origin, dir, distance),
            impact: (point, obstacle, dir) => gear.impact(point, dir, 'enemy', obstacle, 'hull', 0.85),
            shot: (at) => sound.play('wardenShot', { at, ref: 14, gain: 0.7 }),
            hit: (n, hitPos, sourcePos) => {
              if (!gear.takeWardenHit(n)) return;
              kitHud?.hurtFrom?.(sourcePos ?? hitPos, camera);
              shake = Math.min(0.18, shake + 0.11);
              damagePulse = Math.min(1, damagePulse + 0.72);
            },
            down: (w) => {
              gear.wardenDown(w);
              actionSkills?.addCharge(22);
              bountyBoard?.record('hostileKill', 1);
            },
            phase: (_, phase) => {
              triggerHitstop(0.045);
              ui.showStyle(phase === 2 ? 'FORKED SALVO' : 'SOLAR NOVA', phase === 2 ? 'SLIP BETWEEN BURSTS' : 'JUMP THE WAVE', 'crimson');
            },
            nova: (at) => {
              sound.play('wardenAlert', { at, ref: 36, gain: 0.9, pitch: 0.72 });
              gamepad?.rumble(0.45, 0.7, 140);
              disturbFauna(at, 75, 1.6);
            },
            cleared: (v) => {
              sound.play('vaultCleared', { at: v.home, ref: 45, gain: 0.9 });
              ui.showToast('VAULT CLEARED', 'The Sungold is yours', 'amber');
              if (codex.pinnedWaypoint === `gear:${v.id}`) codex.pinnedWaypoint = null;
              if (codex.unlockMilestone('vaultbreaker')) {
                pip?.react('vaultFirst');
                hearSignal('vault');
              }
            },
          },
        });
        const nextFauna = new Fauna(scene, {
          camera,
          toon, ground: groundHeight, field: outside.field, mesas: outside.blockers.filter((b) => b.mesa), gate: outside.gate,
          on: {
            step: (p, size) => {
              const d = p.distanceTo(controls.pos);
              if (d > 90) return;
              sound.play('stomp', { at: p, ref: 9, gain: 0.8 * size, pitch: 1.1 - size * 0.2 });
              if (d < 34 && settings.headBob) shake = Math.max(shake, (1 - d / 34) * 0.07 * size);
            },
            call: (species, p) => {
              if (camera.position.y > SPACE_AT) return;
              if (species === 'striderStartle') {
                sound.play('striderStartle', { at: p, ref: 28, gain: inOpen() ? 0.72 : 0.25 });
                return;
              }
              sound.play(`${species}Call`, { at: p, ref: { strider: 20, skyray: 14, glimmer: 3 }[species], gain: inOpen() ? 0.55 : 0.2 });
            },
          },
        });
        const nextWorldEvents = new WorldEvents(scene, {
          mats,
          ground: groundHeight,
          isClear: (x, z) => !Number.isFinite(outside.mesaTop(x, z)) && controls.free(x, z, 5),
          onEvent: (ev, data) => {
            if (ev === 'spawn') {
              sound?.play(data.kind === 'stormCrystal' ? 'stormStrike' : 'alert', { gain: 0.74, pitch: 1.15 });
              if (data.kind !== 'stormCrystal') pip?.react(data.kind === 'geode' ? 'worldGeode' : 'worldPod');
              ui.showToast(
                data.kind === 'geode'
                  ? '⚡ STORM-FUSED GEODE DETECTED'
                  : data.kind === 'stormCrystal'
                    ? '⚡ STORM-CHARGED ARC SPIRE'
                    : '📡 ORBITAL CRASH-POD DETECTED',
                data.kind === 'geode'
                  ? 'Follow the golden flare on your compass — shatter it with Blaster, Lance, or Rover Turret!'
                  : data.kind === 'stormCrystal'
                    ? 'Lightning fused an unstable crystal spire nearby — shatter it within 45s for rich ore + Overclock!'
                    : 'Follow the cyan flare on your compass — approach or drive up to claim its salvage!',
                data.kind === 'geode' ? 'amber' : 'cyan',
              );
            } else if (ev === 'complete') {
              sound?.play('asteroidCrack', { gain: 0.9 });
              actionSkills?.addCharge(18);
              bountyBoard?.record('worldEvent', 1);
              gamepad?.rumble(0.65, 0.8, 220);
              screenFlash = Math.max(screenFlash, 0.42);
              if (data?.event?.kind === 'pod' && data.rewards) {
                for (const [item, qty] of Object.entries(data.rewards)) {
                  const took = pack.add(item, qty);
                  if (took > 0) kitHud?.gain?.(item, took);
                }
              } else if (data?.event?.kind === 'stormCrystal' && gear) {
                gear._overclockT = Math.max(gear._overclockT || 0, 4.0);
                gear._overclockMax = Math.max(gear._overclockMax || 3.5, 4.0);
              }
              ui.showStyle(
                data?.event?.kind === 'geode'
                  ? 'GEODE SHATTERED'
                  : data?.event?.kind === 'stormCrystal'
                    ? 'ARC SPIRE SHATTERED'
                    : 'CRASH-POD SALVAGED',
                data?.event?.kind === 'geode'
                  ? '+25 GOLD · +20 BERYL · +1 CORE'
                  : data?.event?.kind === 'stormCrystal'
                    ? '+28 BERYL · +22 GOLD · OVERCLOCK'
                    : '+20 QUARTZ · +15 GOLD · +1 CORE',
                data?.event?.kind === 'stormCrystal' ? 'cyan' : 'amber',
              );
              refreshProgress();
            }
          },
        });
        const nextEncounters = new FrontierEncounters(scene, {
          mats, reducedMotion, pack,
          ground: surfaceAtFn,
          cover: (origin, dir, distance) => gear?.cover(origin, dir, distance),
          obstacles: controls?.obstacles || null,
          onObstaclesChange: () => { if (controls) controls._obstacleIndex = null; },
          isClear: (x, z) => !Number.isFinite(outside.mesaTop(x, z)) && controls.free(x, z, 3.5),
          onEvent: (ev, data) => {
            if (ev === 'podIncoming') {
              const dash = gamepad?.active ? PAD_GLYPHS[gamepad.profile].RB : isTouch ? 'DASH' : 'Z';
              const tactic = controls.mode === 'drive' ? 'Steer clear of the red strike zone.' : `Shoot the glowing core to stop an attack. Press ${dash} at impact for Overclock.`;
              const title = data.nightfall
                ? 'NIGHTFALL RAID · 2× LOOT'
                : data.elite
                  ? 'ELITE DROP-POD INCOMING'
                  : 'ORBITAL DROP-POD INCOMING';
              ui.showToast(title, tactic, data.nightfall ? 'cyan' : 'amber');
            } else if (ev === 'podImpact') {
              shake = Math.max(shake, 0.22);
              screenFlash = Math.max(screenFlash, 0.36);
              sound?.play(data.nightfall ? 'stalkerHowl' : 'dropPodImpact', { gain: 0.9 });
              gamepad?.rumble(0.55, 0.72, 180);
              exoFx?.triggerSlam(data.pos, 1.15);
              disturbFauna(data.pos, 58, 1.4);
            } else if (ev === 'charge') {
              sound?.play('wardenAlert', { at: data.pos, ref: 20, gain: 0.42, pitch: data.ranged ? 0.78 : 1.3 });
            } else if (ev === 'flanking') {
              sound?.play('raidFlank', { at: data.pos, ref: 28, gain: 0.46 });
              ui.showStyle('FLANKING', data.side < 0 ? 'LEFT FLANK' : 'RIGHT FLANK', 'amber');
            } else if (ev === 'suppressing') {
              sound?.play('raidSuppress', { at: data.pos, ref: 30, gain: 0.5 });
              ui.showStyle('SUPPRESSING', 'GOLIATH PINNING', 'amber');
            } else if (ev === 'smokeOut') {
              sound?.play('raidSmoke', { at: data.pos, ref: 32, gain: 0.62 });
              ui.showStyle('SMOKE OUT', 'VISOR SEES THROUGH', 'cyan');
            } else if (ev === 'coverBroken') {
              sound?.play('coverBreak', { at: data.pos, ref: 28, gain: 0.72 });
              shake = Math.max(shake, 0.14);
              ui.showStyle('COVER BROKEN', 'BARRICADE SHATTERED', 'amber');
            } else if (ev === 'interrupt') {
              sound?.play('arcChain', { at: data.pos, ref: 24, gain: 0.88 });
              const ready = Math.floor(controls.dashCharges);
              controls.dashCharges = Math.min(controls.dashMax, controls.dashCharges + 1);
              triggerHitstop(0.036);
              ui.showStyle('CORE BREAK', ready < controls.dashMax ? 'ATTACK STOPPED · +1 DASH' : 'ATTACK STOPPED', 'cyan');
              gamepad?.rumble(0.22, 0.4, 75);
            } else if (ev === 'barrelBlast') {
              shake = Math.max(shake, 0.28);
              screenFlash = Math.max(screenFlash, 0.45);
              sound?.play('barrelBlast', { at: data.pos, ref: 30, gain: 0.96 });
              exoFx?.triggerSlam(data.pos, 1.3);
              disturbFauna(data.pos, 52, 1.35);
              const opHits = operationArena?.shatterNear?.(data.pos, 10, 75) ?? 0;
              ui.showStyle('VOLATILE DETONATION', (data.hits + opHits) > 0 ? `${data.hits + opHits} HIT` : 'BOOM', 'amber');
            } else if (ev === 'lootHeld') {
              ui.showStyle('PACK FULL', `LOOT HELD · ${data.seconds}s TO MAKE ROOM`, 'amber');
            } else if (ev === 'lootExpired') {
              ui.showStyle('UNCLAIMED LOOT EXPIRED', 'PACK FULL', 'amber');
            } else if (ev === 'pickup') {
              sound?.play('lootPickup', { gain: 0.72 });
              if (data.kind === 'shield' && gear) {
                const gain = Math.min(gear.shieldMax - gear.shield, 28);
                gear.shield += gain;
                ui.showStyle('SHIELD ORB', gain >= 0.5 ? `+${Math.round(gain)} SHIELD` : 'SHIELD FULL', 'cyan');
              } else if (data.kind === 'overclock' && gear) {
                gear._overclockT = Math.max(gear._overclockT || 0, 3.0);
                const dash = controls && controls.dashCharges < controls.dashMax;
                if (controls) controls.dashCharges = Math.min(controls.dashMax, (controls.dashCharges || 0) + 1);
                ui.showStyle('OVERCLOCK ORB', dash ? '3s PWR · +1 DASH' : '3s PWR', 'amber');
              } else if (data.item && data.qty > 0) {
                kitHud?.gain?.(data.item, data.qty);
              }
              refreshProgress();
            } else if (ev === 'kill') {
              actionSkills?.addCharge(22);
              bountyBoard?.record('hostileKill', 1);
              operationRunner?.recordKill();
              if (gear?.skillMods?.siphonShield) {
                gear.shield = Math.min(gear.shieldMax, gear.shield + gear.skillMods.siphonShield);
              }
              if (operationRunner?.isRunning() && operationRunner.mutatorEffects?.volatileBurst > 0 && data?.foe?.pos) {
                const vDmg = operationRunner.mutatorEffects.volatileBurst;
                nextEncounters.shatterNear(data.foe.pos, 9.0, vDmg, { element: 'solar', wardens: nextWardens });
                sound?.play('volatileBoom', { at: data.foe.pos, ref: 28, gain: 0.72, pitch: 1.18 });
              }
              if (data?.elite) {
                shake = Math.max(shake, 0.2);
                sound?.play('wardenDown', { at: data.foe?.pos, ref: 24, gain: 0.9, pitch: 0.88 });
                ui.showStyle('CHAMPION FELLED', `${data.foe?.spec?.name || 'ELITE'} · +CORE ORB`, 'amber');
              }
            } else if (ev === 'waveClear') {
              sound?.play('vaultCleared', { gain: 0.92 });
              const gains = [];
              if (data.sungold) gains.push(`+${data.sungold} SUNGOLD`);
              if (data.core) gains.push(`+${data.core} CORE${data.core > 1 ? 'S' : ''}`);
              if (data.sungold) kitHud?.gain?.('sungold', data.sungold);
              if (data.core) kitHud?.gain?.('core', data.core);
              ui.showStyle(data.nightfall ? 'NIGHTFALL CLEARED' : 'RAID CLEARED', gains.join(' · '), 'amber');
              refreshProgress();
            } else if (ev === 'hijackStrike') {
              sound?.play('arcChain', { at: data?.pos, ref: 26, gain: 0.46, pitch: 1.18 });
            } else if (ev === 'hitPlayer' && gear?.takeRaidHit(data.damage || 10)) {
              kitHud?.hurtFrom?.(data.origin ?? data.pos, camera);
              damagePulse = Math.min(1, damagePulse + 0.65);
            }
          },
        });
        const nextPatrols = new SentinelPatrols(scene, {
          mats,
          ground: terrainAtFn,
          mesaTop: outside.mesaTop,
          reducedMotion,
          onEvent: (ev, data) => {
            if (ev === 'sonar') {
              sound.play('patrolSonar', { at: data.pos, ref: 50, gain: 0.45, pitch: data.pitch });
            } else if (ev === 'alerted') {
              sound.play('patrolAlert', { at: data.pos, ref: 60, gain: 0.8 });
              ui.showStyle('SENTINEL ALERT', 'RAID UPLINK · 3.5s · SHOOT OR REBOOT', 'amber');
            } else if (ev === 'raidTriggered') {
              nextEncounters.spawnRaid(data.targetPos, { night: Boolean(data.night), allowNearOutpost: false });
            } else if (ev === 'destroyed') {
              sound.play('patrolDestroy', { at: data.pos, ref: 60, gain: 0.92 });
              screenFlash = Math.max(screenFlash, 0.25);
              shake = Math.max(shake, 0.16);
              gamepad?.rumble(0.5, 0.8, 160);
              for (const drop of data.salvage) {
                nextEncounters.spawnSalvageOrb(data.pos, drop);
              }
              wanted?.addHeat?.(WANTED_HEAT_SOURCES.patrol, {
                source: 'patrol',
                minTier: 1,
                heatMul: computeContrabandMods?.(codex)?.heatGainMul ?? 1,
                pos: data.pos,
              });
              ui.showStyle('SENTINEL DOWN', 'SUNGOLD & CORE SALVAGE', 'amber');
            }
          },
        });
        const nextGear = new Gear(scene, {
          mats, camera, controls, pack, deposits: nextDeposits, wardens: nextWardens, encounters: nextEncounters, patrols: nextPatrols, worldEvents: nextWorldEvents, player: playerRig, outside, sound, hud: kitHud, reducedMotion, lightPool,
          solids: [propsGroup, outside.group, nextDeposits.group, roomGroup, hallGroup, ship.group, roverParts.group, nextSpeederParts.group],
          ground: terrainAtFn,
          flash: (text) => ui.flash(text),
          on: {
            milestone: (key) => codex.unlockMilestone(key),
            haptic: (s, w, d) => gamepad?.rumble(s, w, d),
            hitstop: (dur) => triggerHitstop(dur),
            combatCharge: (amt) => actionSkills?.addCharge(amt),
            reaction: () => {
              actionSkills?.addCharge(16);
              bountyBoard?.record('reaction', 1);
              operationRunner?.recordReaction();
            },
            crit: () => {
              operationRunner?.recordCrit();
              const ramRefund = computeCyberwareMods?.(codex)?.critRamRefund ?? 0;
              if (ramRefund > 0) breachDeck?.addRam?.(ramRefund);
            },
            mined: (qty) => bountyBoard?.record('mine', qty),
            disturb: (pos, radius, intensity) => disturbFauna(pos, radius, intensity),
            reflex: (dur) => {
              if (!reducedMotion && !speedrunActive) reflexT = Math.max(reflexT, dur || 1.15);
            },
            spore: (o, point, force) => biomes?.pulseCap(o, point, force),
            melee: (data) => {
              exoFx?.triggerMeleeArc(data.pos, data.dir, data.parried);
              if (data.parried) {
                shake = Math.max(shake, 0.22);
                screenFlash = Math.max(screenFlash, 0.34);
              } else if (data.hits > 0) {
                shake = Math.max(shake, 0.1);
              }
            },
            style: (title, bonus, tone) => {
              ui.showStyle(title, bonus, tone);
              sound.play('styleCombo', { gain: 0.32, pitch: tone === 'crimson' ? 1.18 : tone === 'amber' ? 1.08 : 1 });
              if (title === 'PLASMA LANCE' || title === 'LANCE EYE CRIT') screenFlash = Math.max(screenFlash, 0.34);
              if (title === 'THERMAL SHOCK' || title === 'SUPERCONDUCT' || title === 'SINGULARITY' || title === 'RESONANCE OVERLOAD' || title === 'FRACTURE ECLIPSE' || title === 'PLASMA ARC') {
                shake = Math.max(shake, 0.16);
                screenFlash = Math.max(screenFlash, 0.24);
                triggerHitstop(0.038);
              }
              if (title === 'OVERLORD FELLED') {
                shake = Math.max(shake, 0.28);
                screenFlash = Math.max(screenFlash, 0.6);
                triggerHitstop(0.055);
                codex.unlockLog('overlord');
                pip?.react('overlordDown');
              }
            },
            recall: () => {
              if (crucibleRunner?.active) {
                const res = crucibleRunner.fail();
                if (res?.reward && pack) {
                  if (res.reward.sungold) pack.add('sungold', res.reward.sungold);
                  if (res.reward.beryl) pack.add('beryl', res.reward.beryl);
                  if (res.reward.quartz) pack.add('quartz', res.reward.quartz);
                  if (res.reward.masteryXp) grantMasteryXp?.(codex, res.reward.masteryXp);
                }
                if (gear) gear.crucibleMods = null;
                ui.setCrucible?.(null);
              }
              if (operationRunner?.isRunning()) {
                operationRunner.onPlayerDown();
                return;
              }
              pip?.react('shieldRecall');
              wanted?.reset?.();
              ui.setWanted?.(null);
              ui.setLastStand?.(null);
              ui.showToast('SUIT SHIELD DOWN', 'Emergency recall to Kestrel. Your pack is safe.', 'amber');
              goTo('bay');
            },
            hostileKilled: () => {
              if (crucibleRunner?.phase === 'wave') {
                crucibleRunner.recordKill(1);
                ui.setCrucible?.(crucibleRunner.state());
              }
              const styleBoost = (combatFlow?.rankIndex ?? 0) >= 4 && computeMasteryMods?.(codex)?.apexSingularity ? 2 : 1;
              const xpRes = grantMasteryXp?.(codex, 18 * styleBoost);
              if (xpRes?.rankedUp) {
                sound.play('masteryLevelUp', { gain: 0.9 });
                ui.showStyle('APEX MASTERY RANK UP', `RANK ${xpRes.rank} · +1 MASTERY TOKEN`, 'amber');
              }
            },
            execution: (info) => {
              codex.recordExecution();
              combatFlow?.addAction?.('execution', { isKill: true });
              const sw = combatFlow?.trySecondWind?.('Execution');
              if (sw) gear?.applySecondWind?.(sw);
              bountyBoard?.record('melee', 1);
              wanted?.addHeat?.(WANTED_HEAT_SOURCES.raider, {
                source: 'execution',
                heatMul: computeContrabandMods?.(codex)?.heatGainMul ?? 1,
                pos: info?.pos,
              });
              refreshProgress();
            },
            impactPulse: (v = 0.6) => {
              impactPulse = Math.max(impactPulse, v);
            },
            opened: cacheOpened,
          },
        });
        controls.obstacles.push(...nextDeposits.obstacles, ...nextGear.obstacles, nextSpeederParts.obstacle);
        for (const root of [nextDeposits.group, nextGear.sites]) SunShadow.mark(root);
        const nextFrontier = new FrontierWonders(scene, { mats, ground: groundHeight });
        controls.obstacles.push(...nextFrontier.obstacles);
        SunShadow.mark(nextFrontier.group);
        const nextBiomes = new SerathBiomes(scene, {
          field: outside.field, camera, reducedMotion, roosts: codex.roosts,
          mats,
          ground: groundHeight,
          isClear: (x, z) => !Number.isFinite(outside.mesaTop(x, z)) && controls.free(x, z, 4),
        });
        wildlife.push(...nextFauna.obstacles);
        flightObstacles.push(...nextFauna.obstacles, ...nextBiomes.obstacles.filter((o) => o.fungal || o.wreck));
        controls.obstacles.push(...nextBiomes.obstacles, ...nextFauna.obstacles);
        SunShadow.mark(nextBiomes.group);
        const nextVisorScanner = new VisorScanner({
          codex,
          pack,
          onTick: (p) => {
            sound.play('chime', { gain: 0.22, pitch: 0.9 + p * 0.65 });
            playerRig?.triggerScanPulse?.();
          },
          onTag: ({ spec }) => {
            sound.play('visorTag', { gain: 0.8 });
            gamepad?.rumble(0.18, 0.36, 65);
            ui.showStyle('TARGET TAGGED', `${spec?.title || 'HOSTILE'} · +20% CRIT`, 'amber');
          },
          onFull: () => ui.flash('No room in your pack. Drop something first.'),
          onComplete: ({ spec, deposited, count, total }) => {
            gear?.scanSurge();
            sound.play('scan', { gain: 0.92, pitch: 1.15 });
            gamepad?.rumble(0.4, 0.7, 170);
            for (const [it, q] of Object.entries(deposited)) kitHud?.gain?.(it, q);
            ui.showToast(`DISCOVERY LOGGED · ${spec.title} (${count}/${total})`, `${spec.stats} — ${spec.note}`, 'cyan');
            refreshProgress();
          },
        });
        nextGear.visorScanner = nextVisorScanner;
        const nextBreachDeck = new BreachDeck();
        const nextWingman = new PipWingman(scene, { mode: codex.wingmanMode || 'overwatch' });
        const nextActionSkills = new ActionSkillSystem(scene, { selected: codex.actionSkill || 'supernova' });
        const nextPhaseRifts = new PhaseRiftSystem(scene, {
          mats,
          ground: (x, z) => outside.field.height(x, z) ?? groundHeight(x, z),
        });
        const nextSkyRails = new SkyRailNetwork(scene, {
          mats,
          ground: (x, z) => outside.field.height(x, z) ?? groundHeight(x, z),
        });
        const nextSkyIslands = new SkyIslandNetwork(scene, {
          mats,
          ground: (x, z) => outside.field.height(x, z) ?? groundHeight(x, z),
        });
        const nextChoirVaults = new ChoirVaultNetwork(scene, {
          mats,
          ground: terrainAtFn,
          onPylonCrack: ({ pylon, crackedCount, total, polarityMatch }) => {
            sound.play('vaultPylon', { at: pylon.pos, ref: 34, gain: 0.85, pitch: 0.92 + crackedCount * 0.14 });
            gamepad?.rumble(0.32, 0.52, 110);
            ui.showStyle('VAULT PYLON CRACKED', `${crackedCount}/${total}${polarityMatch ? ' · 2× POLARITY' : ''}`, 'cyan');
          },
          onUnseal: ({ vault, reward }) => {
            const first = codex.recordChoirVault(vault.id);
            trophies?.sync(codex);
            if (first && reward) {
              for (const [it, q] of Object.entries(reward)) {
                const took = pack.add(it, q);
                if (took > 0) kitHud?.gain?.(it, took);
              }
              if (grantRelic?.(codex, 'choir_core')) {
                sound.play('relicDrop', { gain: 0.9 });
                ui.showToast('RELIC UNSEALED · TUNING PRISM', 'Choir Resonance Core (+22% Elemental Alchemy Dmg) acquired!', 'cyan');
              }
              lootBeams?.spawnBurst(vault.pos || vault.center, [
                { rarity: 'relic', label: `${vault.shortName.toUpperCase()} RELIQUARY`, rewards: { sungold: 16, core: 1 }, masteryXp: 70 },
                { rarity: 'rare', label: 'CHOIR CRYSTALS', rewards: { beryl: 14 }, masteryXp: 35 },
              ], { spread: 4.5, lift: 8.5 });
            }
            if (gear) gear.shield = gear.shieldMax;
            breachDeck?.addRam?.(100);
            actionSkills?.addCharge?.(40);
            bountyBoard?.record('flow', 1);
            sound.play('vaultUnseal', { gain: 0.98 });
            gamepad?.rumble(0.68, 0.88, 260);
            screenFlash = Math.max(screenFlash, 0.45);
            shake = Math.max(shake, 0.22);
            ui.showToast(
              `${vault.name.toUpperCase()} UNSEALED`,
              first
                ? `${vault.desc} · Choir Key Relic lit at Kestrel & Sanctuary Fast-Travel active!`
                : 'Sanctuary harmonic pulse · Shield, Suit RAM & Action Skill recharged!',
              'cyan',
            );
            refreshProgress();
          },
        });
        nextGear.breachDeck = nextBreachDeck;
        nextGear.wingman = nextWingman;
        nextGear.actionSkills = nextActionSkills;
        nextGear.phaseRifts = nextPhaseRifts;
        nextGear.skyRails = nextSkyRails;
        nextGear.skyIslands = nextSkyIslands;
        nextGear.choirVaults = nextChoirVaults;
        controls.obstacles.push(...nextPhaseRifts.obstacles, ...nextSkyRails.obstacles, ...nextSkyIslands.obstacles, ...nextChoirVaults.obstacles);
        controls.onRailLaunch = () => {
          skyRails?.dismount({
            launch: true,
            controls,
            sound,
            actionSkills,
            onStyle: (t1, t2, tone) => ui.showStyle(t1, t2, tone),
          });
        };
        const nextWeather = new SerathWeather(scene, {
          ground: (x, z) => outside.field.height(x, z) ?? groundHeight(x, z),
        });
        const nextExoFx = new ExoFx(scene);
        const nextOperationArena = new OperationArena(scene, {
          ground: terrainAtFn,
          reducedMotion,
          onTargetDestroyed: () => {
            operationRunner?.recordTargetDestroyed();
          },
        });
        nextGear.operationArena = nextOperationArena;
        const nextDispatchProps = new DispatchWorldProps(scene, {
          ground: terrainAtFn,
          mats,
          onJammerDestroyed: (_slot, info) => {
            fieldDispatches?.clearHazardNear?.(info.pos, 48);
            shake = Math.max(shake, 0.16);
            screenFlash = Math.max(screenFlash, 0.24);
            sound.play('dispatchJammer', { at: info.pos, ref: 30, gain: 0.9 });
            ui.showStyle('JAMMER SHATTERED', 'ESCORT CONVOY RESUMING', 'cyan');
          },
        });
        nextGear.dispatchProps = nextDispatchProps;
        const nextGlimmerCompanion = new GlimmerCompanion(scene, {
          ground: terrainAtFn,
          onSenseFind: (find) => {
            sound.play('glimmerChirp', { at: nextGlimmerCompanion.pos, ref: 24, gain: 0.45 });
            if (inOpen() && !ui.hasOpenModal()) {
              ui.flash(`Glimmer sensed ${find.label} ${find.dist} m away`);
            }
          },
          onThreatWarn: (warn) => {
            sound.play('glimmerChirp', { at: nextGlimmerCompanion.pos, ref: 24, gain: 0.58, pitch: 1.25 });
            if (inOpen() && !ui.hasOpenModal()) {
              ui.flash(`Glimmer chirps a warning · Sentinel Patrol ${warn.dist} m away`);
            }
          },
        });
        const nextWanted = new SentinelWantedSystem({
          onEscalate: (tierSpec, info) => {
            sound.play('wantedEscalate', { gain: 0.88, pitch: 0.92 + tierSpec.tier * 0.06 });
            shake = Math.max(shake, 0.14);
            ui.showToast(`SENTINEL THREAT TIER ${tierSpec.tier} · ${tierSpec.name}`, tierSpec.desc, tierSpec.tier >= 4 ? 'crimson' : 'amber');
            if (tierSpec.rallyColossus && controls?.pos) {
              colossus?.rallyTo?.(controls.pos.x, controls.pos.z);
            }
            if (!speedrunActive && nextEncounters?.spawnNear && controls?.pos && !operationRunner?.isRunning?.()) {
              nextEncounters.spawnNear(controls.pos, {
                count: tierSpec.raidCount,
                champions: tierSpec.champions,
                source: info?.source || 'wanted',
              });
            }
          },
          onEvadeClear: (info) => {
            sound.play('wantedPurge', { gain: 0.8 });
            ui.showStyle('SENTINELS EVADED', `TIER ${info.peakTier} CLEARED · +${info.bonusXp} XP`, 'cyan');
          },
          onPurge: (reward) => {
            codex.recordWantedPurge(reward.peakTier);
            if (pack) {
              if (reward.sungold) { pack.add('sungold', reward.sungold); kitHud?.gain?.('sungold', reward.sungold); }
              if (reward.core) { pack.add('core', reward.core); kitHud?.gain?.('core', reward.core); }
            }
            sound.play('wantedPurge', { gain: 0.95 });
            ui.showToast('SENTINEL NETWORK PURGED', `Planetary threat cleared! +${reward.sungold} Sungold · +${reward.core} Warden Core`, 'cyan');
            refreshProgress();
          },
          onChange: (st) => ui.setWanted?.(st),
        });
        const nextColossus = new SiegeColossus(scene, {
          ground: terrainAtFn,
          onEvent: (ev, data) => {
            if (ev === 'colossusRally' || ev === 'colossusPhase') {
              sound.play('colossusRoar', { at: data?.pos, ref: 75, gain: 0.95 });
              shake = Math.max(shake, 0.24);
              ui.showStyle('SIEGE COLOSSUS', ev === 'colossusPhase' ? `PHASE ${data.phase} · OVERDRIVE` : 'CONVERGING ON YOUR POSITION', 'crimson');
            } else if (ev === 'colossusVentBreak') {
              sound.play('colossusVent', { at: data?.pos, ref: 50, gain: 0.92 });
              impactPulse = Math.max(impactPulse, 0.65);
              shake = Math.max(shake, 0.2);
              ui.showStyle('THERMAL VENT RUPTURED', data.remaining > 0 ? '1 VENT REMAINING' : 'BOTH VENTS BROKEN!', 'amber');
            } else if (ev === 'colossusKneel') {
              sound.play('colossusRoar', { at: data?.pos, ref: 60, gain: 0.9, pitch: 0.78 });
              impactPulse = Math.max(impactPulse, 0.85);
              ui.showStyle('COLOSSUS STAGGERED', 'DORSAL CHOIR CORE EXPOSED (2.75× CRIT) · GRAPPLE READY', 'cyan');
            } else if (ev === 'colossusDown') {
              codex.recordColossusKill();
              trophies?.sync(codex);
              sound.play('colossusRoar', { gain: 0.95, pitch: 0.65 });
              sound.play('vaultCleared', { gain: 0.95 });
              sound.play('lootMythic', { gain: 0.92 });
              impactPulse = Math.max(impactPulse, 1.0);
              screenFlash = Math.max(screenFlash, 0.62);
              shake = Math.max(shake, 0.36);
              if (pack && data?.reward) {
                for (const [it, q] of Object.entries(data.reward)) {
                  const took = pack.add(it, q);
                  if (took) kitHud?.gain?.(it, took);
                }
              }
              lootBeams?.spawnBurst(data?.pos || colossus?.pos, [
                { rarity: 'mythic', label: 'COLOSSUS CORE SPOILS', rewards: { sungold: 20, core: 1 }, masteryXp: 150 },
                { rarity: 'relic', label: 'TITAN BERYL CACHE', rewards: { beryl: 18 }, masteryXp: 60 },
                { rarity: 'rare', label: 'ARMOR PLATING', rewards: { ferrite: 20 }, masteryXp: 40 },
              ]);
              const activeFrameId = codex?.armory?.equipped || 'rook';
              const rolled = rollAnointment?.(Date.now(), { guaranteeMinRarity: 'apex' });
              const anointed = rolled ? grantAnointment?.(codex, activeFrameId, rolled) : null;
              wanted?.purgeNetwork?.({ reason: 'colossus' });
              ui.showToast(
                'SIEGE COLOSSUS VANQUISHED',
                anointed
                  ? `Titan Crest Trophy lit! APEX Anointment calibrated: ${anointed.spec.name} (${anointed.label})`
                  : 'Titan Crest Trophy lit on Kestrel Pedestal! Massive Sungold & Warden Core cache recovered.',
                'amber',
              );
              refreshProgress();
            }
          },
        });
        const nextCrucibleArena = new CrucibleArena(scene, {
          ground: terrainAtFn,
          mats,
          onLaunch: () => {
            sound.play('geyserLaunch', { gain: 0.85, pitch: 1.15 });
            ui.showStyle('CRUCIBLE LAUNCH PAD', 'AERIAL VANTAGE', 'cyan');
          },
        });
        controls.obstacles.push(...nextCrucibleArena.obstacles);
        const nextLootBeams = new LootBeamSystem(scene, { ground: terrainAtFn });
        const nextConvoy = new ArmoredConvoy(scene, {
          ground: terrainAtFn,
          onEvent: (ev, data) => {
            if (ev === 'engage') {
              sound.play('convoyAlert', { gain: 0.86 });
              ui.showStyle('ARMORED CONVOY ENGAGED', `${data.locksLeft} CARGO LOCKS · SHATTER FOR MYTHIC LOOT`, 'amber');
            } else if (ev === 'escortDown') {
              combatFlow?.addAction?.('kill', { isKill: true, label: 'ESCORT DESTROYED' });
              sound.play('killConfirm', { gain: 0.88 });
              nextLootBeams.spawnBurst(data.pos, [
                { rarity: 'rare', label: 'ESCORT SALVAGE', rewards: data.reward, masteryXp: 45 },
              ]);
              sound.play('lootDrop', { gain: 0.72 });
              ui.showStyle('CONVOY ESCORT DOWN', '+RARE LOOT PILLAR DROPPED', 'cyan');
            } else if (ev === 'lockBreak') {
              combatFlow?.addAction?.('convoyLock', { label: 'CARGO LOCK SHATTERED' });
              sound.play('convoyLock', { gain: 0.94 });
              impactPulse = Math.max(impactPulse, 0.58);
              shake = Math.max(shake, 0.18);
              nextLootBeams.spawnBurst(data.pos, [
                { rarity: 'relic', label: data.label.toUpperCase(), rewards: data.reward, masteryXp: 60 },
              ]);
              sound.play('lootDrop', { gain: 0.82 });
              ui.showStyle('CARGO LOCK SHATTERED', data.locksLeft > 0 ? `${data.locksLeft} LOCK${data.locksLeft === 1 ? '' : 'S'} LEFT` : 'FINAL VAULT UNSEALED!', 'amber');
            } else if (ev === 'breached') {
              codex.recordConvoyBreach();
              trophies?.sync(codex);
              combatFlow?.addAction?.('convoyBreach', { isKill: true, label: 'CONVOY BREACHED' });
              sound.play('convoyBreach', { gain: 0.98 });
              sound.play('lootMythic', { gain: 0.94 });
              impactPulse = Math.max(impactPulse, 0.96);
              screenFlash = Math.max(screenFlash, 0.54);
              shake = Math.max(shake, 0.3);
              nextLootBeams.spawnBurst(data.pos, data.drops || [], { spread: 6.4, lift: 10.5 });
              ui.showToast('ARMORED CONVOY BREACHED', 'Convoy Crest Trophy lit! Collect the 5-pillar Mythic Lootsplosion!', 'amber');
              refreshProgress();
            }
          },
        });
        const nextPhaseShift = new PhaseShiftSystem(scene, { mats, ground: terrainAtFn });
        controls.obstacles.push(...nextPhaseShift.obstacles);
        nextGear.colossus = nextColossus;
        nextGear.convoy = nextConvoy;
        nextGear.phaseShift = nextPhaseShift;
        nextGear.combatFlow = combatFlow;
        if (nextGear.on) {
          nextGear.on.phaseParry = () => {
            codex.recordPhaseParry();
            impactPulse = Math.max(impactPulse, 0.62);
            phaseFx = Math.max(phaseFx, 0.95);
            ui.showStyle('PHASE PARRY', '+20 SHIELD · POLARITY COUNTER', 'cyan');
          };
        }
        registerExteriorInteractables({ gear: nextGear, fauna: nextFauna, frontier: nextFrontier, biomes: nextBiomes, phaseRifts: nextPhaseRifts, skyRails: nextSkyRails, skyIslands: nextSkyIslands, choirVaults: nextChoirVaults, crucibleArena: nextCrucibleArena, phaseShift: nextPhaseShift, lootBeams: nextLootBeams });
        nextMeadow.setAmount(settings.meadow * (speedrunActive ? 0.25 : isTouch ? 0.55 : 1));
        nextWeather.setMode(settings.weather);
        return {
          rover: nextRover, speeder: nextSpeeder, speederParts: nextSpeederParts, shuttle: nextShuttle, meadow: nextMeadow, deposits: nextDeposits,
          wardens: nextWardens, encounters: nextEncounters, patrols: nextPatrols, fauna: nextFauna, worldEvents: nextWorldEvents, gear: nextGear,
          frontier: nextFrontier, biomes: nextBiomes, visorScanner: nextVisorScanner, breachDeck: nextBreachDeck, wingman: nextWingman,
          actionSkills: nextActionSkills, phaseRifts: nextPhaseRifts, skyRails: nextSkyRails, skyIslands: nextSkyIslands, choirVaults: nextChoirVaults,
          weather: nextWeather, exoFx: nextExoFx, operationArena: nextOperationArena, dispatchProps: nextDispatchProps, glimmerCompanion: nextGlimmerCompanion,
          colossus: nextColossus, wanted: nextWanted, crucibleArena: nextCrucibleArena, lootBeams: nextLootBeams, convoy: nextConvoy, phaseShift: nextPhaseShift,
        };
      },
      publish: (staged) => {
        ({
          rover, speeder, speederParts, shuttle, meadow, deposits, wardens, encounters, patrols, fauna, worldEvents, gear,
          frontier, biomes, visorScanner, breachDeck, wingman, actionSkills, phaseRifts, skyRails, skyIslands, choirVaults, weather, exoFx, operationArena, dispatchProps, glimmerCompanion, colossus, wanted, crucibleArena, lootBeams, convoy, phaseShift,
        } = staged);
      },
      sync: () => {
        syncWorldFromCodex();
        syncSkills();
        if (biomes) biomes.groundLink = codex.dispatches.has('ground-link');
        compiledRealms.delete('surface-far');
        setRealm(camera.position.y);
      },
      markReady: () => {
        exteriorLoaded = true;
      },
      unpublish: () => {
        if (speederParts) {
          scene.remove(speederParts.group);
          if (speederParts.dustMesh) scene.remove(speederParts.dustMesh);
        }
        wingman?.dispose?.();
        actionSkills?.dispose?.();
        skyIslands?.dispose?.();
        choirVaults?.dispose?.();
        patrols?.dispose?.();
        dispatchProps?.dispose?.();
        glimmerCompanion?.dispose?.();
        colossus?.dispose?.();
        crucibleArena?.dispose?.();
        lootBeams?.dispose?.();
        convoy?.dispose?.();
        phaseShift?.dispose?.();
        wanted?.reset?.();
        rover = speeder = speederParts = shuttle = meadow = deposits = wardens = encounters = patrols = fauna = worldEvents = null;
        gear = frontier = biomes = visorScanner = breachDeck = wingman = actionSkills = phaseRifts = skyRails = skyIslands = choirVaults = weather = exoFx = operationArena = dispatchProps = glimmerCompanion = colossus = wanted = crucibleArena = lootBeams = convoy = phaseShift = null;
        exteriorLoaded = false;
      },
      onTerminalRollbackError: (terminalErr) => {
        exteriorLoaded = false;
        exteriorTerminalError = terminalErr;
      },
    });
    if (startupFinalized && !speedrunActive) scheduleLazyWarmup();
    return exteriorBundle();
  });
  },
);
function ensureExterior() {
  return exteriorLoader();
}

const surfaceWorldBundle = () => ({
  ship, roverParts, outside, propsGroup, life, orbs, circuit, echoShards, finale, synth, sunShadow,
});
const preloadSurfaceWorldModules = createModuleFetcher(() => Promise.all([
  import('./outside.js'),
  import('./field.js'),
  import('./life.js'),
  import('./ship.js'),
  import('./rover.js'),
  import('./toys.js'),
  import('./stagedMount.js'),
]));
const surfaceWorldLoader = createModuleLoader(
  () => (surfaceWorldLoaded ? surfaceWorldBundle() : null),
  async () => {
    if (surfaceWorldTerminalError) throw surfaceWorldTerminalError;
    const [
      { buildOutside, buildStars, groundHeight: nextGroundHeight },
      { signalTint: nextSignalTint },
      { LivingWorld },
      { buildShip },
      { buildRover },
      { GravOrbSystem, RoverCircuit, HarmonicFinale, HarmonicSynth, EchoShardSystem },
      { runStagedSurfaceWorldMount },
    ] = await preloadSurfaceWorldModules();
    if (faulted) return null;
    const prevGroundHeight = groundHeight;
    const prevSignalTint = signalTint;
    const prevTerrainAtFn = terrainAtFn;
    const prevSurfaceAtFn = surfaceAtFn;
    const prevPipLife = pip ? pip.life : null;
    const prevIntroLife = intro ? intro.life : null;
    const prevDawnFinale = dawn ? dawn.finale : null;
    const prevSynth = synth ?? null;

    const mounted = await runStagedSurfaceWorldMount({
      scene,
      controls,
      interactables,
      things,
      preservedObjects: [starship?.interior],
      sharedMaterials: Object.values(mats ?? {}),
      sharedTextures: [toon?.gradientMap],
      compiledRealms,
      lightPool,
      renderer,
      post,
      toon,
      stage: async () => {
        const nextShip = buildShip(scene, {
          builder: new Builder({ asyncInk: true }),
          mats,
          toon,
          rng: rng(2024),
          screens,
          shipClass: settings.shipClass,
          shipTheme: settings.shipTheme,
          lightPool,
        }, new THREE.Vector3(PAD.x, PAD.top + 1.3, PAD.z));
        const nextRoverParts = buildRover(scene, mats, new THREE.Vector3(8, -2.25, -22), { lightPool });

        const props = new Builder({ asyncInk: true });
        const nextOutside = await buildOutside(scene, { mats, rng: rng(4242), props });
        if (faulted) return null;
        pod?.setSurface(nextOutside);
        const nextPropsGroup = props.finish(scene);
        nextOutside.skyRig.add(buildStars(rng(55)));

        const nextLife = new LivingWorld(scene, {
          mats, reducedMotion, outside: nextOutside, pod, starship: starship ?? null, skyRig: nextOutside.skyRig, rng: rng(8080),
        });
        if (starship && nextLife.aboardGroup) starship.interior.add(nextLife.aboardGroup);
        const nextOrbs = new GravOrbSystem(scene, starship?.interior ?? null, {
          // Mining Camp 04's clear apron region — an extra Striker toy outside the station.
          camp: { x: nextOutside.camp.x, y: nextOutside.camp.y, z: nextOutside.camp.z },
          groundHeight: nextGroundHeight,
          onBounce: (o, vol) => sound?.play('orbBounce', { at: o.worldPos, gain: 0.55 * vol, pitch: 0.9 + Math.random() * 0.25 }),
          onScore: (orb, streak, golden) => {
            const res = codex.recordOrbGoal(streak, golden);
            // A golden bonus window — the break in the chain earned a triple-point
            // goal. Its own fanfare and toast, in place of the goal/cascade/dynasty
            // rewards (and it is a distinct record, not a long streak).
            if (golden) {
              sound?.play('solar', { gain: 0.95, pitch: 1 + Math.min(Math.max(0, streak - 1) * 0.03, 0.25) });
              ui.showToast('GOLDEN GOAL!', `Triple-point bonus · Score ${res.score} · Best ${res.best} · Golden ×${codex.goldenGoals}${res.isBest ? ' · NEW BEST!' : ''}`, 'amber');
              return;
            }
            // A long streak earns its own distinct cascade fanfare (brighter the longer
            // the chain) in place of the quick goalScore arpeggio.
            if (streak >= 6) {
              sound?.play('dynasty', { gain: 0.95, pitch: 1 + Math.min((streak - 6) * 0.05, 0.35) });
              ui.showToast(`GRAV-ORB DYNASTY ×${streak}!`, `Score ${res.score} · Personal Best: ${res.best} · Best Streak: ×${res.bestStreak}`, 'cyan');
            } else if (streak >= 3) {
              sound?.play('streak', { gain: 0.9, pitch: 1 + Math.min((streak - 3) * 0.06, 0.4) });
              ui.showToast(`GRAV-ORB STREAK ×${streak}!`, `Score ${res.score} · Personal Best: ${res.best} · Best Streak: ×${res.bestStreak}`, 'cyan');
            } else if (res.isBest) {
              // A plain goal that sets a new best score — the orb's own record moment,
              // in place of the quick goalScore arpeggio.
              sound?.play('orbBest', { gain: 0.9, pitch: 1 + Math.min((streak - 1) * 0.05, 0.35) });
              const streakBit = streak >= 2 ? ` · Streak ×${streak}` : '';
              ui.showToast('NEW GRAV-ORB RECORD!', `Score ${res.score} · Personal Best: ${res.best}${streakBit}${res.bestStreak > 1 ? ` · Best Streak: ×${res.bestStreak}` : ''}`, 'cyan');
            } else {
              sound?.play('goalScore', { gain: 0.9, pitch: 1 + Math.min((streak - 1) * 0.05, 0.35) });
              const streakBit = streak >= 2 ? ` · Streak ×${streak}` : '';
              ui.showToast('GRAV-ORB GOAL!', `Score ${res.score} · Personal Best: ${res.best}${streakBit}${res.bestStreak > 1 ? ` · Best Streak: ×${res.bestStreak}` : ''}`, 'amber');
            }
          },
        });
        const nextCircuit = new RoverCircuit(scene, nextGroundHeight, {
          onGate: (idx, total, isStart) => {
            sound?.play('gate', { gain: 0.75, pitch: 0.9 + idx * 0.1 });
            if (isStart) ui.showToast('ROVER CIRCUIT STARTED', `Race through all ${total} glowing apron gates!`, 'cyan');
          },
          onLapComplete: (sec) => {
            const res = codex.recordRoverLap(sec);
            circuit.bestSec = res.best;
            // A medal ceremony — the first lap to earn a tier — is the headliner:
            // it replaces the record fanfare and is its own toast. Ordinary record
            // laps keep the sparkling new-record fanfare; a plain completed lap keeps
            // the quick goal cue.
            if (res.isNewMedal && res.medal) {
              sound?.play('medal', { gain: 0.95, pitch: res.medal.id === 'gold' ? 1.25 : res.medal.id === 'silver' ? 1.1 : 1.0 });
              ui.showToast(
                `NEW CIRCUIT MEDAL — ${res.medal.label}!`,
                `Lap time ${sec.toFixed(2)}s · Best: ${res.best.toFixed(2)}s`,
                'cyan',
              );
              return;
            }
            const medalBit = res.medal ? ` · ${res.medal.label}` : '';
            if (res.isBest) sound?.play('newRecord', { gain: 0.9 });
            else sound?.play('goalScore', { gain: 0.95 });
            ui.showToast(
              res.isBest ? 'NEW ROVER CIRCUIT RECORD!' : 'ROVER CIRCUIT COMPLETE',
              `Lap time ${sec.toFixed(2)}s · Best: ${res.best.toFixed(2)}s${medalBit}`,
              'amber',
            );
          },
        });
        const nextEchoShards = new EchoShardSystem(scene, {
          onCollect: (shard) => {
            const res = codex.recordEchoShard(shard.id);
            if (!res.isNew) return;
            sound?.play('shard', { gain: 0.9, freq: CRYSTAL_HZ[shard.speciesIdx % CRYSTAL_HZ.length] });
            if (res.count === 5) pip?.react('echoAll');
            ui.showToast(
              'ECHO SHARD RECOVERED',
              `${CRYSTAL_TYPES[shard.speciesIdx % CRYSTAL_TYPES.length].name} · ${res.count}/5 recovered${res.count === 5 ? ' · BELT SWEPT CLEAN!' : ''}`,
              'cyan',
            );
          },
        });
        const nextFinale = new HarmonicFinale(scene, nextOutside.skyRig);
        const nextSynth = new HarmonicSynth({
          sound,
          codex,
          onCalibrated: () => {
            screenMgr.markAllDirty();
            refreshProgress();
            ui.showToast('CHOIR CALIBRATION COMPLETE', 'Harmonic Array locked at 100% — Serath resonance ready!', 'amber');
          },
          onState: (ev) => ui.updateSynthUI(ev),
        });

        const nextSunShadow = new SunShadow(renderer, nextOutside.sun, { size: isTouch ? 1024 : 2048, every: isTouch ? 3 : 2 });
        const nextDynamicShadowCasters = createDynamicCasterTracker([
          nextRoverParts.group,
          nextShip.group,
          ...room.doors.filter((d) => d.exterior).map((d) => d.mesh),
        ]);
        for (const root of [nextPropsGroup, nextOutside.group, nextShip.group, nextRoverParts.group]) SunShadow.mark(root);
        nextOutside.ground.castShadow = false;

        // The impact apron slopes up from the plains. Walkers and vehicles can
        // cross it to reach the recorder between the two halves of the Albatross.
        const nextTerrainAt = (x, z) => Math.max(nextGroundHeight(x, z), biomes?.wreckFloor.span(x, z)?.y1 ?? -Infinity);
        const nextSurfaceAt = (x, z) => Math.max(nextTerrainAt(x, z), nextOutside.mesaTop(x, z) ?? -Infinity);

        if (controls) {
          controls.allowed.unshift(...nextShip.allowed);
          controls.allowed.push(
            { x: nextOutside.camp.x, z: nextOutside.camp.z, r: 22, y: (x, z) => nextGroundHeight(x, z), zone: 'miningCamp', surface: 'pad' },
            { all: true, y: nextTerrainAt, zone: 'outdoors', surface: 'dust' },
          );
          controls.obstacles.push(...nextShip.obstacles, nextRoverParts.obstacle, ...nextOutside.blockers);
          controls._obstacleIndex = null;
          controls.mesaTop = nextOutside.mesaTop;
        }

        registerSurfaceInteractables({
          outside: nextOutside,
          life: nextLife,
          orbs: nextOrbs,
          roverParts: nextRoverParts,
          ship: nextShip,
        });

        return {
          groundHeight: nextGroundHeight,
          signalTint: nextSignalTint,
          terrainAtFn: nextTerrainAt,
          surfaceAtFn: nextSurfaceAt,
          ship: nextShip,
          roverParts: nextRoverParts,
          outside: nextOutside,
          propsGroup: nextPropsGroup,
          life: nextLife,
          orbs: nextOrbs,
          circuit: nextCircuit,
          echoShards: nextEchoShards,
          finale: nextFinale,
          synth: nextSynth,
          sunShadow: nextSunShadow,
          dynamicShadowCasters: nextDynamicShadowCasters,
        };
      },
      publish: (staged) => {
        ({
          groundHeight,
          signalTint,
          terrainAtFn,
          surfaceAtFn,
          ship,
          roverParts,
          outside,
          propsGroup,
          life,
          orbs,
          circuit,
          echoShards,
          finale,
          synth,
          sunShadow,
          dynamicShadowCasters,
        } = staged);
        ui?.bindSynth(synth);
        if (pip) pip.life = life;
        if (intro) intro.life = life;
        if (dawn) dawn.finale = finale;
      },
      sync: () => {
        sunShadow.setEnabled(settings.shadows);
        applyShipClass(settings.shipClass, { notify: false, load: false });
        outside.setSpace(0);
        const horizon = applySky();
        if (horizon) {
          scene.fog.color.copy(horizon);
          post.clearScene.copy(horizon);
        }
        outside.skyRig.position.copy(camera.position);
        syncWorldFromCodex();
        refreshProgress();
        if (bootCompiled && post) {
          compiledRealms.delete('surface');
          setRealm(camera.position.y);
        }
      },
      markReady: () => {
        surfaceWorldLoaded = true;
      },
      unpublish: () => {
        ship = roverParts = outside = propsGroup = life = orbs = circuit = echoShards = finale = synth = sunShadow = dynamicShadowCasters = null;
        groundHeight = prevGroundHeight;
        signalTint = prevSignalTint;
        terrainAtFn = prevTerrainAtFn;
        surfaceAtFn = prevSurfaceAtFn;
        ui?.bindSynth?.(prevSynth);
        if (pip) pip.life = prevPipLife;
        if (intro) intro.life = prevIntroLife;
        if (dawn) dawn.finale = prevDawnFinale;
        surfaceWorldLoaded = false;
      },
      onTerminalRollbackError: (terminalErr) => {
        surfaceWorldLoaded = false;
        surfaceWorldTerminalError = terminalErr;
      },
    });
    if (!mounted) return null;
    if (startupFinalized && !speedrunActive) scheduleLazyWarmup();
    return surfaceWorldBundle();
  },
);
function ensureSurfaceWorld() {
  return surfaceWorldLoader();
}

let codexHydrationState = 'idle'; // 'idle' | 'pending' | 'ready' | 'error'

function hasStoredExpeditionSave() {
  if (speedrunActive) return false;
  const codexRaw = storage.getItem(CODEX_KEY);
  if (codexRaw.ok && codexRaw.value) return true;
  const posRaw = storage.getItem(SAVE_KEY);
  if (posRaw.ok && posRaw.value) return true;
  return false;
}

function initCodexAndMissions() {
  if (codex && missions) {
    if (buildTitleSummary) codexHydrationState = 'ready';
    return;
  }
  codex = new Codex({ persist: !speedrunActive });
  missions = new MissionManager(codex, {
    onChapterComplete: (ch, state, completed) => {
      if (!expeditionReady) return;
      const last = completed[completed.length - 1];
      if (ch !== last) return;
      sound?.play('chapterComplete', { gain: 0.85 });
      if (!state.allDone) {
        const first = completed[0];
        const heading = first === last ? `CHAPTER ${ch.num}` : `CHAPTERS ${first.num}–${last.num}`;
        openChapter(state.active, `${heading} COMPLETE · UP NEXT`);
      }
    },
    onFinaleReady: () => {
      if (!expeditionReady) return;
      ui?.showToast('FINALE UNLOCKED', 'Head to the Shearwater Bridge Astrogation Table to initiate Harmonic Dawn!', 'amber');
    },
  });
  codex.onNotify = (kicker, body) => {
    const isMilestone = kicker.includes('MILESTONE');
    // Milestone toasts are surveys' biggest rewards — give them their own fanfare
    // rather than falling back to silence (chapters get chapterComplete separately).
    if (isMilestone) sound?.play('milestone', { gain: 0.85 });
    ui?.showToast(kicker, body, isMilestone ? 'amber' : 'default');
  };
  codex.onChange = () => refreshProgress();
  // Another tab rewrote or erased the codex (Codex.reload ran): adopt its
  // chapters and world state silently (syncWorldFromCodex) and refresh the
  // title's Continue summary; onChange then refreshes the HUD and Codex panel.
  // An erase means a new expedition began elsewhere: removing an already absent
  // SAVE_KEY fires no storage event, so stop saving this tab's stale spot here too.
  codex.onReload = ({ erased }) => {
    if (erased && !speedrunActive) {
      cancelScheduledPositionSave();
      saveClearedExternally = true;
      savedPoseCache.clear();
      beginPendingAction();
      expeditionGen++;
    }
    ui?.pilotGains?.reset();
    if (erased && codex.pinnedWaypoint?.startsWith('trail:')) codex.pinnedWaypoint = null;
    kitHud?.clearPackUndo?.();
    syncWorldFromCodex();
    screenMgr?.markAllDirty();
    if (menu?.titleOpen) menu.updateTitleSave(titleSummary());
  };
  if (buildTitleSummary) codexHydrationState = 'ready';
}

const codexLoader = createModuleLoader(
  () => (codex && missions && validateCodexBackup ? { codex, missions } : null),
  async () => {
    codexHydrationState = 'pending';
    try {
      if (!Codex || !MissionManager || !validateCodexBackup || !buildTitleSummary) {
        const [codexMod, missionsMod] = await Promise.all([
          import('./codex.js'),
          import('./missions.js'),
        ]);
        ({
          Codex, MILESTONES, ZONE_TITLES, CREW_LOGS, CRYSTAL_HZ, CRYSTAL_TYPES, crystalName, radarSamples, validateCodexBackup,
        } = codexMod);
        ({ MissionManager, CHAPTERS, buildTitleSummary } = missionsMod);
        CAMPAIGN = CHAPTERS.flatMap((ch) => ch.tasks.map((t) => t.id));
      }
      initCodexAndMissions();
      codexHydrationState = 'ready';
      return { codex, missions };
    } catch (err) {
      if (!codex || !missions || !buildTitleSummary) codexHydrationState = 'error';
      throw err;
    }
  },
);
function ensureCodexHydrated() {
  if (!codex || !missions || !buildTitleSummary) codexHydrationState = 'pending';
  return codexLoader();
}

const preloadExpeditionModules = createModuleFetcher(() => import('./expeditionModules.js'));
async function loadExpeditionModules() {
  if (expeditionModulesLoaded) return;
  const mod = await preloadExpeditionModules();
  ({
    Toon, Builder, createMaterials, buildRoom, ROOM, AIRLOCK, DOOR,
    Intro, Dawn, Comms, Companion, Crew,
    WAKING, CREW_TALK, CREW_REACTS, LOG_EXCERPTS, DRONE_HELLO, PIP_WRENCH, DAWN,
    buildHallway, HALL, buildPod, POD, getShipClass, SHIP_CLASS_IDS, SHIP_MOD_BY_ID, effectiveShipSpec, craftShipMod, toggleShipMod,
    ToonPost, Controls, FLOW_SECONDS, UI,
    performPhotoCapture, ScreenManager, createWorldScreens, Interactables,
    landmarkPoint, surveyTrail, Router, nextStop, extractGoalRoute, worthDriving, gap, NEEDS, ABOARD,
    SunShadow, createDynamicCasterTracker, isSurfaceShadowVisible,
    Pack, GEAR, TOOLS, UPGRADES, ITEMS, CACHES, LOCKERS, VAULTS, PlayerRig, SUIT_PRESETS,
    unlockSkill, refundSkill, respecSkills, computePilotProgress, computeSkillMods, skillUnlockBlockReason, SKILL_BY_ID,
    CYBERWARE_BY_ID, computeCyberwareMods, craftCyberware, equipCyberware, equippedCyberwareIds,
    RELIC_BY_ID, computeRelicMods, craftRelic, grantRelic, equipRelic, equippedRelicIds,
    CONTRABAND_BY_ID, computeContrabandMods, craftContraband, equipContraband, rollAnointment, grantAnointment,
    SentinelWantedSystem, WANTED_HEAT_SOURCES,
    CombatFlow, STYLE_RANKS, CrucibleRunner, CRUCIBLE_AUGMENTS, CRUCIBLE_AUGMENT_BY_ID, computeCrucibleMods,
    MASTERY_STATS, MASTERY_CAPSTONES, computeMasteryProgress, computeMasteryMods, spendMasteryToken, grantMasteryXp,
    FRIGATE_ROSTER, FRIGATE_BY_ID, readFleet, recruitFrigate, dispatchFrigate, tickFleetExpeditions, claimFrigateExpedition,
    DynamicScore,
    TacticalQuickWheel, WHEEL_SLICES, applyLoadout,
    FRAMES, KitHud, createWarmupQueue, prioritizeWarmupStages, PointLightPool, DEFAULT_POOL_SIZE,
    ORBIT, DECK, ZONES, VAULT, LIFT, BODY_BY_ID, SYSTEM_BY_ID, HULL_NODE_IDS, TETHER_MAX, TROPHY_POS, TECH_RECIPES,
    SONGS, GEYSER_SITES, MONOLITH_SITE, OBSERVATORY_SITE, PHASE_RIFT_SITES, PHASE_SANCTUM_SITES, BIOME_SITES, PAD, CRUCIBLE_SITE, COMPANION_BY_ID,
    ActionSkillSystem, ACTION_SKILLS, ACTION_SKILL_IDS, normalizeActionSkill, PhaseRiftSystem, RIFT_REWARD, SkyRailNetwork, SKY_RAIL_LINES, SkyIslandNetwork, SKY_ISLAND_SITES, ChoirVaultNetwork, CHOIR_VAULT_SITES, computeExocraftMods, BountyBoard, BOUNTY_SPECS, BOUNTY_BY_ID, bountyStreakMultiplier, FieldDispatchSystem,
    OPERATIONS, OPERATION_BY_ID, DIFFICULTIES, DIFFICULTY_IDS, DIFFICULTY_BY_ID, MUTATORS, mutatorRewardBonus, computeMutatorEffects, MEDAL_LABELS, formatOperationTime, OperationRunner,
    LANDMARK_HUM_DEFS, MAX_RETIRING_DUSK_SKY_VOICES, buildDuskSkyPayloads,
    Codex, MILESTONES, ZONE_TITLES, CREW_LOGS, CRYSTAL_HZ, CRYSTAL_TYPES, crystalName, radarSamples, validateCodexBackup,
    MissionManager, CHAPTERS, buildTitleSummary,
  } = mod);
  // A landmark hum is gathered only inside its voice's audible range.
  LANDMARK_HUM_RANGE = Object.fromEntries(LANDMARK_HUM_DEFS.map((d) => [d.id, d.range]));
  _orbitCenterFallback = new THREE.Vector3(ORBIT.x, ORBIT.y + 0.5, ORBIT.z + 2.0);
  EVA_BAY_SPOT = new THREE.Vector3(ORBIT.x + 8.6, ORBIT.y + DECK.lower, ORBIT.z + 2.7);
  CAMPAIGN = CHAPTERS.flatMap((ch) => ch.tasks.map((t) => t.id));
  initCodexAndMissions();
  expeditionModulesLoaded = true;
}

const expeditionLoader = createModuleLoader(
  () => (expeditionBuildState === 'ready' ? true : null),
  async () => {
    if (expeditionBuildState === 'failed') {
      throw expeditionBuildError || new Error('Expedition build failed');
    }
    if (faulted) {
      throw new Error('Expedition build aborted after fault');
    }
    expeditionBuildState = 'loading';
    try {
      await loadExpeditionModules();
    } catch (err) {
      expeditionBuildState = 'idle';
      throw err;
    }
    if (faulted) {
      expeditionBuildState = 'idle';
      throw new Error('Expedition build aborted after fault');
    }
    expeditionBuildState = 'building';
    try {
      await buildExpeditionWorld();
    } catch (err) {
      expeditionBuildState = 'failed';
      expeditionBuildError = err;
      if (stage === 'running' && !faulted) {
        faulted = true;
        stopLoop();
        cancelWarmup();
        controls?.resetInput();
        ui?.releaseHeldTouch();
        sound?.fadeWorld();
        showFault(
          'Could not start expedition',
          err,
          'Vibes hit a problem while preparing the expedition. Reload the page to try again.',
        );
      }
      throw err;
    }
    if (!expeditionReady || faulted) {
      expeditionBuildState = 'failed';
      expeditionBuildError = new Error('Expedition build did not complete');
      throw expeditionBuildError;
    }
    expeditionBuildState = 'ready';
    return true;
  },
);
function ensureExpeditionReady() {
  return expeditionLoader();
}

async function ensureAllSubsystems() {
  await ensureExpeditionReady();
  await ensureSurfaceWorld();
  await Promise.all([
    ensureExterior(),
    ensureSkyRun(),
    ensureVault(),
    ensureTrophies(),
    ensureOrbital().then(() => ensureStarshipInterior({ throwOnError: true, flashOnError: false })),
    ensureWorldMap(),
    ensureGalaxyMap(),
    ensureLeviathan(),
    ensureSkySong(),
    ensureBaseBuild(),
    ensureLastLight(),
    kitHud?.preload?.(),
    ui?.preloadReceiver?.(),
    ship?.ensureClassLoaded(settings.shipClass),
  ]);
}

// Launch Sky Run directly from an in-station arcade cabinet, keeping the player's
// expedition position frozen, framing the 3D cabinet in the background, and
// rewarding medal runs into their Field Pack.
function openArcadeCabinet(locationName, camTarget = null) {
  if (fade || menu?.open || ui.hasOpenModal() || skyRun?.inStation) return;
  const launch = (sr) => {
    if (!sr || fade || menu?.open || ui.hasOpenModal() || sr.inStation) return;
    sr.syncSound();
    // Mark inStation & clear wasLocked BEFORE releasing pointer lock so the
    // async pointerlockchange event never pops the expedition Pause menu over the cabinet!
    sr.inStation = true;
    wasLocked = false;
    if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
    controls.resetInput();
    controls.frozen = true;
    arcadeCam = camTarget;
    sound.fadeWorld();
    sound.play('arcadeStart', { gain: 0.85 });
    gamepad?.rumble(0.25, 0.45, 110);
    codex.unlockMilestone('arcade');
    pip?.react('arcadeFirst');
    let earnedGold = false;
    let completedRuns = 0;
    sr.openFromStation({
      locationName,
      onFinish: ({ course, medal }) => {
        completedRuns++;
        if (medal?.name === 'Gold') earnedGold = true;
        const rewardQuartz = pack.add('quartz', 15);
        const rewardGold = medal?.name === 'Gold' ? pack.add('sungold', 15) : 0;
        if (rewardQuartz) kitHud?.gain?.('quartz', rewardQuartz);
        if (rewardGold) kitHud?.gain?.('sungold', rewardGold);
        if (medal) sound.play('arcadeMedal', { gain: 0.9 });
        gamepad?.rumble(0.45, 0.7, 160);
        screenMgr?.markAllDirty();
        refreshProgress();
        if (course) ui.flash(`${course.name} · ${medal ? `${medal.name} medal!` : 'Run logged'}`);
      },
      onExit: () => {
        arcadeCam = null;
        controls.frozen = false;
        controls.update(0);
        last = performance.now();
        sound.play('arcadeExit', { gain: 0.75 });
        screenMgr?.markAllDirty();
        ui.setHint(hintText());
        if (completedRuns > 0) {
          ui.showToast(
            'ARCADE TELEMETRY LOGGED',
            earnedGold ? `${locationName}: Gold run bonus added to your Field Pack!` : `${locationName}: Flight sim rewards transferred to Field Pack.`,
            earnedGold ? 'amber' : 'cyan',
          );
        }
        canvas.focus();
      },
    });
  };
  if (skyRun) launch(skyRun);
  else ensureSkyRun().then(launch, (err) => {
    console.warn('Sky Run load failed:', err);
    ui.flash('Could not load Sky Run — try again.');
  });
}

// The title and arcade render their own scene while the expedition stays frozen.
function openTitle({ initial = false } = {}) {
  if (positionRestore.blocked || fade || !menu) return;
  beginPendingAction();
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  if (!initial) {
    codex?.flush?.();
    savePosition();
  }
  expeditionGen++;
  firstEntry = initial;
  ui?.closeAllOverlays();
  sound?.fadeWorld();
  controls?.resetInput();
  menu.showTitle(titleSummary());
  syncTitleSoundButton();
  return ensureSkyRun().then(() => undefined, (err) => {
    console.warn('Sky Run title load failed:', err);
  });
}

// KSO-R4 shows cyan once its black box is recovered and red SOS otherwise.
function setRelayRecovered(on) {
  const ru = space?.relay?.userData;
  if (!ru) return;
  if (on) ru.lampMat.color.setHex(0x8ef4ff);
  else ru.lampMat.color.copy(mats.redLamp.color);
  ru.beaconRing.material.color.setHex(on ? 0x8ef4ff : 0xff6a6a);
}

// Every world object that keeps its own copy of something saved in the codex,
function refreshOperationsUi() {
  if (!ui || !codex) return;
  const activeOpId = operationRunner?.isRunning() ? operationRunner.op?.id ?? null : null;
  const activeDifficulty = operationRunner?.isRunning() ? operationRunner.difficulty?.id ?? null : null;
  const activeMutators = operationRunner?.isRunning() ? operationRunner.mutators : null;
  const gateReason = !pack?.has('blaster')
    ? 'Collect your field blaster from the locker outside Kestrel Bay to deploy.'
    : '';
  ui.renderOperations({ codex, activeOpId, activeDifficulty, activeMutators, gateReason });
}

function teleportToOperationStaging(op) {
  if (!op || !controls) return;
  const st = {
    x: op.anchor.x + op.stagingOffset.x,
    z: op.anchor.z + op.stagingOffset.z,
  };
  const gy = outside?.field?.height?.(st.x, st.z) ?? groundHeight(st.x, st.z);
  const yaw = Math.atan2(op.anchor.x - st.x, op.anchor.z - st.z);
  controls.teleport(new THREE.Vector3(st.x, gy + 0.15, st.z), yaw, 0);
  if (gear) {
    gear.shield = gear.shieldMax;
    gear.heat = 0;
    gear.jammed = false;
    if (pack?.has('blaster')) gear.setTool?.('blaster');
  }
  controls.jetFuel = 1;
  controls.dashCharges = controls.dashMax ?? 2;
  setRealm(controls.pos.y);
}

async function launchOperation(opId, diffId = 'standard', mutators = []) {
  if (!operationRunner || speedrunActive || intro?.running || fade || positionRestore.blocked) return false;
  if (!pack?.has('blaster')) {
    ui?.showToast('BLASTER REQUIRED', 'Collect your field blaster from the locker outside Kestrel Bay before deploying.', 'amber');
    return false;
  }
  const op = OPERATION_BY_ID?.[opId];
  if (!op) return false;
  if (operationRunner.isRunning()) {
    ui?.flash('Abort the current operation before launching another.');
    return false;
  }
  if (controls.mode === 'sit') controls.standUp();
  if (controls.mode === 'eva') endEva({ instant: true });
  if (controls.mode === 'ride') { leviathan?.dismount(); controls.setMode('walk'); }
  if (controls.mode === 'fly') {
    if (!shuttle?.landed) {
      ui?.flash('Land or dock the shuttle before deploying to a ground operation.');
      return false;
    }
    leaveVehicle();
  }
  if (controls.mode === 'drive') {
    activeGroundVehicle()?.park?.();
    ui?.setRoverGauge?.(null);
    controls.setMode('walk');
  }
  if (!exteriorLoaded) {
    try {
      await ensureExterior();
    } catch {
      ui?.flash('Surface arena unavailable right now.');
      return false;
    }
  }
  if (!encounters || !operationArena) return false;
  settings.mode = 'walk';
  ui?.sync?.();
  apply('mode', 'walk');
  teleportToOperationStaging(op);
  operationRunner.start(opId, diffId, mutators);
  const eff = operationRunner.mutatorEffects;
  if (controls) controls.gravityMul = eff?.gravityMul || 1;
  if (gear) gear.opMutators = eff?.count ? eff : null;
  if (weather && eff?.forceStorm) weather.setMode('storm');
  return true;
}

function retryOperationCheckpoint() {
  if (!operationRunner || operationRunner.state !== 'downed') return false;
  teleportToOperationStaging(operationRunner.op);
  return operationRunner.retryCheckpoint();
}

function abortOperation({ returnToBay = false } = {}) {
  if (!operationRunner?.isRunning()) return false;
  const ok = operationRunner.abort();
  if (ok && returnToBay) goTo('bay');
  return ok;
}

// switched on or off to match it. build() restores a saved expedition with this
// and codex.onReload adopts another tab's saves, several times a second while
// that tab mines: it replays no fanfare and leaves a matching object alone.
// Optional chaining covers a reload that lands while the world is still building.
function syncWorldFromCodex() {
  missions?.syncFromCodex();
  if (!expeditionReady) return;
  eva?.setDone(codex.hullNodes);
  eva?.setPodsCollected?.(codex.evaPods);
  bell?.setRungs(codex.resonance);
  applyShipClass(settings.shipClass);
  refreshSuit();
  if (crew) wakeCrew();
  echoShards?.setCollected(codex.echoShards);
  if (circuit) circuit.bestSec = codex.roverBestSec;
  for (const lm of outside?.landmarks ?? []) {
    if (lm.persistent) lm.obj.hold(codex.milestones.has(lm.milestone));
  }
  setRelayRecovered(codex.logs.has('relay'));
  space?.vespera?.setSynced(codex.logs.has('vespera'));
  space?.halcyon?.setSynced(codex.logs.has('halcyon'));
  frontier?.setAwakened(codex.logs.has('monolith'));
  frontier?.setObservatoryAwake(codex.logs.has('observatory'));
  biomes?.setWreckSalvaged(codex.wreckSalvaged);
  wingman?.setMode(codex.wingmanMode || 'overwatch');
  actionSkills?.select(codex.actionSkill || 'supernova');
  phaseRifts?.syncHarmonized(codex.phaseRifts);
  phaseShift?.syncClaimed(codex.phaseSanctums);
  skyRails?.syncTraversed(codex.skyRails);
  skyIslands?.syncClaimed(codex.skyIslands);
  choirVaults?.syncUnsealed(codex.choirVaults);
  glimmerCompanion?.setState({
    active: Boolean(codex.companion?.bonded && codex.companion?.summoned),
    variant: codex.companion?.variant || 'amber',
    snapNear: controls?.pos,
  });
  const exoMods = computeExocraftMods?.(codex);
  rover?.setExocraftMods?.(exoMods);
  speeder?.setExocraftMods?.(exoMods);
  // Harmonic Dawn restarts its own animation and music, so only on a change.
  const dawned = codex.finaleCompleted;
  if (finale && finale.active !== dawned) {
    if (dawned) finale.ignite();
    else finale.reset();
  }
  if (starship && starship.harmonicDawn !== dawned) starship.setHarmonicDawn(dawned);
  if (sound && sound.finaleActive !== dawned) sound.setFinale?.(dawned, { restored: true });
  refreshOperationsUi();
}

// Vehicles must be put back where they parked at boot — a New expedition that
// leaves the shuttle mid-air (or the rover on the far side of the apron with
// its headlights on) is worse than a missing reset, not better.
function parkVehicles() {
  rover?.reset();
  speeder?.reset();
  shuttle?.reset();
  ship?.resetFlightFx?.();
  ship?.setDeployed(shuttle?.gearOpen ?? 1);
  starship?.setDockOpen(false);
}

function resetExpedition() {
  expeditionGen++;
  if (positionRestore.blocked || storage.writeLocked) return;
  beginPendingAction();
  ui?.closeAllOverlays();
  intro?.stop();
  dawn?.stop();
  comms?.reset();
  interactables?.clearSignals();
  navPingedUntil = 0;
  if (controls) controls.echoTime = 0;
  ui?.pilotGains?.reset();
  if (codex) codex.reset();
  else if (!speedrunActive) storage.removeItem('solistation-codex-v1');
  savedPoseCache.clear();
  kitHud?.clearPackUndo?.();
  if (crew) wakeCrew();
  missions?.reset();
  finale?.reset();
  sound?.setFinale?.(false);
  starship?.setHarmonicDawn(false);
  if (!speedrunActive) storage.removeItem(SAVE_KEY);
  circuit?.reset();
  encounters?.reset();
  patrols?.reset();
  operationRunner?.reset();
  operationArena?.reset();
  dispatchProps?.clear();
  glimmerCompanion?.setState({ active: false });
  colossus?.reset();
  convoy?.reset();
  lootBeams?.clear();
  phaseShift?.toggle('solar', { force: true });
  phaseShift?.syncClaimed?.(codex?.phaseSanctums);
  fleetFormation?.recallSupport?.();
  wanted?.reset();
  combatFlow?.reset();
  crucibleRunner?.reset();
  quickWheel?.close();
  medStimTimer = 0;
  if (gear) { gear.crucibleMods = null; gear.medStimTimer = 0; }
  ui?.setWanted?.(null);
  ui?.setStyleRank?.(null);
  ui?.setLastStand?.(null);
  ui?.setCrucible?.(null);
  ui?.setPhaseShift?.(null);
  ui?.setConvoyHud?.(null);
  ui?.setFleetSupportHud?.(null);
  impactPulse = 0;
  if (controls) controls.gravityMul = 1;
  if (gear) gear.opMutators = null;
  if (ui) ui.opsMutators = [];
  ui?.hideOpDownModal?.();
  echoShards?.reset();
  bell?.reset();
  setRelayRecovered(false);
  synth?.reset();
  gear?.reset();
  exoFx?.reset();
  frontier?.reset();
  weather?.reset();
  worldEvents?.reset();
  biomes?.reset();
  nurseryHinted = false;
  visorScanner?.reset();
  breachDeck?.reset();
  wingman?.reset();
  wingman?.setMode('overwatch');
  actionSkills?.reset();
  actionSkills?.select('supernova');
  phaseRifts?.reset();
  skyRails?.reset(controls);
  skyIslands?.reset();
  choirVaults?.reset();
  empPhasePulse = 0;
  singularityFx = 0;
  if (baseBuild) baseBuild.clearAll();
  else if (!speedrunActive) storage.removeItem(BASE_SAVE_KEY);
  roverTurretCool = 0;
  roverRamCool = 0;
  ui?.setWeather?.(null);
  ui?.setExoGauge?.(null);
  if (deepSpace?.active) switchField(null);
  if (typeof applyShipClass === 'function') applyShipClass(settings.shipClass);
  spaceMiner?.reset();
  spaceCombat?.reset();
  ui?.setFlightLock?.(null);
  kitHinted = false;
  slideJumpHinted = false;
  litFor = null;
  summaryIn = 0;
  orbs?.resetAll();
  life?.reset();
  if (controls?.mode === 'ride') controls.setMode('walk');
  leviathan?.reset();
  fauna?.reset();
  fieldDispatches?.reset();
  lastFaunaDisturbAt = -Infinity;
  ui?.setDispatchSummary?.(null);
  meadow?.reset();
  skySong?.stop();
  if (duskMix > 0) { duskMix = 0; applySky(); }
  eva?.setDone(codex.hullNodes);
  eva?.setPodsCollected?.(codex.evaPods);
  // Every surface landmark resets on a fresh expedition. The persistent ones
  // (the beacon, the spire, the lens and the Hollow Spire) drop their held
  // signal; the derived ones only drop their one-shot ring, glow and bursts —
  // their shapes and their sun- or wind-derived state re-derive themselves.
  // The Gale Horn's gust settles on its own clock, so a fresh expedition
  // cancels any in-flight swell outright.
  life?.swellWind?.(0);
  for (const lm of outside?.landmarks ?? []) lm.obj.reset?.();
  outside?.landmarkUpdater?.reset();
  parkVehicles();
  photoCount = 0;
  ui?.setPhotoCount?.(0);
  ui?.clearToasts?.();
  lastPad = null;
  lastZoneId = null;
  refreshProgress();
}

// --- spacewalk
function beginEva() {
  if (fade || controls.mode !== 'walk') return;
  const startGen = expeditionGen;
  const startAboard = controls.pos.y > ABOARD_AT;
  let gen = 0;
  const task = actionLock.run('eva:enter', () => {
    gen = beginPendingAction();
    const start = () => {
      if (!isCurrentAction(gen) || isStaleExpeditionAction(startGen)) return;
      if (fade || controls.mode !== 'walk' || (controls.pos.y > ABOARD_AT) !== startAboard || !eva) return;
      eva.setLamp(false);
      sound.play('dockDoor', { gain: 0.9 });
      ui.flash('Airlock cycling · suit sealed · tether clipped');
      startFade(() => {
        controls.setMode('eva');
        controls.teleport(eva.startPos, Math.PI, 0);
        codex.unlockMilestone('eva');
        pip?.react('evaFirst');
        ui.setHint(hintText());
      });
    };
    if (eva) {
      if (!ensureStarshipInterior()) return;
      start();
      return;
    }
    ui.flash('Loading EVA airlock…');
    return ensureOrbital().then(() => {
      ensureStarshipInterior({ throwOnError: true, flashOnError: false });
      start();
    });
  });
  return task?.catch((err) => {
    console.warn('EVA load failed:', err);
    if (isCurrentAction(gen) && !isStaleExpeditionAction(startGen)) ui.flash('Could not load EVA airlock — try again.');
  }) ?? null;
}
function endEva({ instant = false } = {}) {
  if (controls.mode !== 'eva') return;
  eva?.setLamp(false);
  const back = () => {
    controls.setMode('walk');
    controls.teleport(EVA_BAY_SPOT, 0, 0);
    ui.setHint(hintText());
  };
  if (instant) { back(); return; }
  if (fade) return;
  sound.play('dockDoor', { gain: 0.9 });
  ui.flash('Airlock cycling · welcome back aboard');
  startFade(back);
}

function reportLaunchFailure(err, { terminal = false, title, message, retryMessage }) {
  if (terminal) {
    menu?.setLaunchError?.(message);
    faulted = true;
    stopLoop();
    cancelWarmup();
    showFault(title, err, message);
    return;
  }
  if (menu?.titleOpen && typeof menu.setLaunchError === 'function') {
    menu.setLaunchError(retryMessage);
  } else {
    ui?.flash?.(retryMessage);
  }
}

let pendingRouteSync = false;
const hasQueuedSkyRoute = () => pendingRouteSync && isSkyRouteHash(location.hash);

function runTitleLaunch(fn, { label = 'Loading expedition…' } = {}) {
  const task = actionLock.run('expedition:launch', fn, {
    onStateChange: (busy) => menu?.setLaunchBusy?.(busy, label),
  });
  if (!task) return null;
  return task.finally(() => {
    if (pendingRouteSync && !faulted && !actionLock.isLocked('expedition:launch')) {
      pendingRouteSync = false;
      void followSkyRoute();
    }
  });
}

function hasSavedBase() {
  return !speedrunActive && Boolean(storage.getItem(BASE_SAVE_KEY).value);
}

async function hydrateSavedBaseForLaunch(gen, startedFromTitle) {
  const current = () => !faulted && isCurrentAction(gen) && !positionRestore.blocked
    && !storage.writeLocked && (!startedFromTitle || menu?.titleOpen);
  if (!current()) return false;
  try {
    await ensureBaseBuild();
  } catch (err) {
    console.warn('Could not restore saved base:', err);
    if (current()) reportLaunchFailure(err, {
      terminal: Boolean(err?.baseMountPartial),
      title: 'Saved base failed to initialize',
      message: 'Saved base failed to initialize cleanly. Reload Vibes to try again.',
      retryMessage: 'Could not load saved base — try again.',
    });
    return false;
  }
  return current();
}

const fireModulePrefetch = (fetch) => {
  if (typeof fetch !== 'function') return;
  try {
    void Promise.resolve(fetch()).catch(() => {});
  } catch {}
};

function prefetchLaunchModules(action) {
  const plan = predictLaunchPlan({
    action,
    introEnabled: INTRO,
    hasTitleSummary: action === 'operation' ? Boolean(titleSummary()) : false,
    savedBase: hasSavedBase(),
    savedPosition: (action === 'continue' || action === 'operation') ? readSavedPosition() : null,
    settingsMode: settings.mode,
    speedrun: speedrunActive,
    firstEntry,
    introRunning: Boolean(intro?.running),
    fadeActive: Boolean(fade),
    controls,
    aboardAt: ABOARD_AT,
  });
  if (plan.expedition && (typeof expeditionReady === 'undefined' || !expeditionReady) && (typeof expeditionModulesLoaded === 'undefined' || !expeditionModulesLoaded)) {
    fireModulePrefetch(typeof preloadExpeditionModules === 'function' ? preloadExpeditionModules : null);
  }
  if (plan.surfaceWorld && !surfaceWorldLoaded && !surfaceWorldTerminalError) {
    fireModulePrefetch(typeof preloadSurfaceWorldModules === 'function' ? preloadSurfaceWorldModules : null);
  }
  if (plan.baseBuild && !(baseBuild && buildMode) && (typeof baseBuildTerminalError === 'undefined' || !baseBuildTerminalError)) {
    fireModulePrefetch(typeof preloadBaseBuildModules === 'function' ? preloadBaseBuildModules : null);
  }
  if (plan.exterior && !exteriorLoaded && !exteriorTerminalError) {
    fireModulePrefetch(typeof preloadExteriorModules === 'function' ? preloadExteriorModules : null);
  }
  if (plan.orbital && !starship) {
    fireModulePrefetch(typeof preloadOrbitalModules === 'function' ? preloadOrbitalModules : null);
  }
  if (plan.vault && (typeof vault === 'undefined' || !vault)) {
    fireModulePrefetch(typeof preloadVaultModules === 'function' ? preloadVaultModules : null);
  }
  if (plan.lastLight && (typeof lastLightMod === 'undefined' || !lastLightMod)) {
    fireModulePrefetch(typeof preloadLastLightModules === 'function' ? preloadLastLightModules : null);
  }
  return plan;
}

// `kind`: continue, new, or replay for the opening over again with all progress kept.
// Last Light can be played in the same expedition from the first frame. The
// combat start leaves a returning player's save and location intact.
function startOperation() {
  if (faulted || storage.writeLocked || positionRestore.blocked) return;
  return runTitleLaunch(async () => {
    if (faulted || storage.writeLocked || positionRestore.blocked) return;
    const gen = beginPendingAction();
    const startedFromTitle = Boolean(menu?.titleOpen);
    prefetchLaunchModules('operation');
    if (typeof ensureExpeditionReady === 'function' && !expeditionReady) {
      try {
        await ensureExpeditionReady();
      } catch (err) {
        console.warn('Could not load expedition for Last Light:', err);
        if (!faulted && expeditionBuildState !== 'failed' && isCurrentAction(gen) && menu?.titleOpen) {
          menu?.setLaunchError?.('Could not load expedition — check your connection and try again.');
        }
        return;
      }
      if (!expeditionReady || faulted || !isCurrentAction(gen) || storage.writeLocked || positionRestore.blocked) return;
      if (startedFromTitle && (!menu?.titleOpen || hasQueuedSkyRoute())) return;
    }
    const fresh = !titleSummary();
    const finishOp = (opGen) => withLastLight((ll) => {
      if (!isCurrentAction(opGen)) return;
      if (ll.operation(codex).complete) {
        ui.openReceiver();
        return;
      }
      receiverCommand('tracking');
      pip.say('I’ve got a landing request. From a freighter that crashed before we went under. Think you can find its recorder?', { now: true });
    });
    if (fresh) {
      const startFresh = () => {
        if (!isCurrentAction(gen)) return;
        if (storage.writeLocked || positionRestore.blocked || fade || !gear || titleSummary()) return;
        if (startedFromTitle && (!menu?.titleOpen || hasQueuedSkyRoute())) return;
        intro.stop();
        if (controls.mode !== 'walk') { settings.mode = 'walk'; apply('mode', 'walk'); }
        const cache = gear.caches.find((c) => c.gear === 'blaster');
        const x = cache.x - 2.2, z = cache.z + 2.2;
        controls.teleport(new THREE.Vector3(x, groundHeight(x, z), z), -Math.PI / 4, -0.27);
        firstEntry = false;
        menu.hideTitle();
        canvas.focus();
        relock();
        ui.setHint(hintText());
        return finishOp(gen);
      };
      if (!surfaceWorldLoaded) {
        try {
          await ensureSurfaceWorld();
        } catch (err) {
          console.warn('Could not load surface world for Last Light:', err);
          if (isCurrentAction(gen) && !positionRestore.blocked && !storage.writeLocked && (!startedFromTitle || menu?.titleOpen)) {
            reportLaunchFailure(surfaceWorldTerminalError || err, {
              terminal: Boolean(surfaceWorldTerminalError),
              title: 'Surface world failed to initialize',
              message: 'Surface world failed to initialize cleanly and could not roll back. Reload Vibes to try again.',
              retryMessage: 'Could not load surface world — try again.',
            });
          }
          return;
        }
      }
      if (!surfaceWorldLoaded || faulted || (hasSavedBase() && !await hydrateSavedBaseForLaunch(gen, startedFromTitle))) return;
      if (!gear) {
        try {
          await ensureExterior();
        } catch (err) {
          console.warn('Could not load exterior for Last Light:', err);
          if (isCurrentAction(gen) && !positionRestore.blocked && !storage.writeLocked && (!startedFromTitle || menu?.titleOpen)) {
            reportLaunchFailure(exteriorTerminalError || err, {
              terminal: Boolean(exteriorTerminalError),
              title: 'Surface systems failed to initialize',
              message: 'Surface systems failed to initialize cleanly and could not roll back. Reload Vibes to try again.',
              retryMessage: 'Could not load surface systems — try again.',
            });
          }
          return;
        }
      }
      return startFresh();
    }
    const started = await runStartExpedition('continue');
    if (started) return finishOp(pendingActionGen);
  });
}

function hearSignal(id) {
  return withLastLight((ll) => {
    const signal = ll.SIGNALS.find((s) => s.id === id);
    if (!signal) return;
    const op = ll.operation(codex);
    if (op.tracking) {
      comms.say(signal.message, { who: signal.source, kind: 'archive', front: true, pitch: 1.15 });
      if (op.next.id === 'dial') ui.showToast('ALL SIGNALS RECOVERED', 'Open Last Light in the Codex to rebuild the beacon.', 'amber');
    } else if (id === 'locker') {
      ui.showToast('LAST LIGHT · NEW TRANSMISSION', 'A crashed freighter is calling for help. Open Last Light in the Codex.', 'amber');
    }
    refreshProgress();
  });
}

function receiverCommand(action, index) {
  return withLastLight((ll) => {
    if (action === 'dial') {
      if (!ll.turnDial(codex, index)) return;
      const locked = codex.dials[index] === ll.DIALS[index];
      sound.play(locked ? 'chime' : 'toolReady', { gain: 0.46, pitch: 0.85 + index * 0.15 });
      if (locked) gamepad?.rumble(0.14, 0.35, 90);
      ui.setCodexTab('lastLight');
      return;
    }
    const before = ll.operation(codex);
    if (action === 'tracking') {
      if (codex.pinnedWaypoint?.startsWith('gear:')) codex.pinnedWaypoint = null;
      if (!isTouch) ui.toggleMissionCard(true);
    }
    const changed = ll.dispatch(codex, action);
    const link = ll.CHANNELS.find((c) => c.id === action);
    if (link && !changed) return;
    ui.toggleCodex(false);
    if (link) {
      if (!before.complete) kitHud.frameGain(FRAMES.find((f) => f.id === 'afterglow'));
      sound.play('chapterComplete', { gain: 0.85 });
      gamepad?.rumble(0.65, 0.85, 270);
      ui.showToast(before.complete ? 'BEACON REROUTED' : 'AFTERGLOW UNLOCKED · FIELD PACK', link.perk, 'amber');
      comms.say(link.reply, { who: 'MOTH · BEACON ONLINE', kind: 'archive', front: true });
    } else {
      sound.play('chime', { gain: 0.6 });
      ui.flash(action === 'tracking' ? 'Tracking Last Light · open the Codex to switch missions' : 'Tracking Operation Harmonic Dawn');
    }
    updateGoal();
  });
}

function vaultTargets() {
  if (!wardens) {
    return VAULTS.map((v) => ({
      id: v.id, name: v.boss ? 'SOVEREIGN VAULT' : 'WARDEN VAULT',
      pos: new THREE.Vector3(v.x, groundHeight(v.x, v.z), v.z), zone: 'outdoors',
    }));
  }
  return wardens.sites.filter((v) => !v.cleared).map((v) => ({
    id: v.id, name: v.boss ? 'SOVEREIGN VAULT' : 'WARDEN VAULT', pos: v.home, zone: 'outdoors',
  }));
}

function signalGoals(id, flying) {
  switch (id) {
    case 'locker': {
      if (things.has('cache-blaster')) return [place('cache-blaster', 'BLASTER LOCKER')];
      const l = LOCKERS.find((c) => c.id === 'blaster');
      return l ? [{ id: 'cache-blaster', name: 'BLASTER LOCKER', pos: new THREE.Vector3(l.x, groundHeight(l.x, l.z) + 0.6, l.z), zone: 'outdoors' }] : [];
    }
    case 'vault': return vaultTargets();
    case 'wreck':
      if (things.has('wreckSalvage')) return [place('wreckSalvage', 'ALBATROSS POD')];
      return [{ id: 'wreckSalvage', name: 'ALBATROSS POD', pos: new THREE.Vector3(BIOME_SITES.freighter.x, groundHeight(BIOME_SITES.freighter.x, BIOME_SITES.freighter.z) + 2, BIOME_SITES.freighter.z), zone: 'outdoors' }];
    case 'relay':
    case 'bellwether':
      if (!flying) return [place('shuttlePilot', ship.spec.shortName.toUpperCase())];
      if (!space || !spaceCombat) { loadOrbital(); return []; }
      return id === 'relay'
        ? [{ id, name: 'RELAY KSO-R4', pos: space.relay.position }]
        : [{ id, name: 'BELLWETHER', pos: spaceCombat.flagship.pos }];
    default: return [];
  }
}

async function runStartExpedition(kind, { confirmedErase = false } = {}) {
  if (faulted || positionRestore.blocked || storage.writeLocked) return false;
  let gen = beginPendingAction();
  const startedFromTitle = Boolean(menu?.titleOpen);
  prefetchLaunchModules(kind);
  if (typeof ensureExpeditionReady === 'function' && !expeditionReady) {
    try {
      await ensureExpeditionReady();
    } catch (err) {
      console.warn('Could not load expedition world:', err);
      if (!faulted && expeditionBuildState !== 'failed' && isCurrentAction(gen) && menu?.titleOpen) {
        menu?.setLaunchError?.('Could not load expedition — check your connection and try again.');
      }
      return false;
    }
    if (!expeditionReady || faulted || !isCurrentAction(gen) || positionRestore.blocked || storage.writeLocked) return false;
    if (startedFromTitle && (!menu?.titleOpen || hasQueuedSkyRoute())) return false;
  }
  if (!surfaceWorldLoaded) {
    try {
      await ensureSurfaceWorld();
    } catch (err) {
      console.warn('Could not load surface world:', err);
      if (!isCurrentAction(gen) || positionRestore.blocked || storage.writeLocked || (startedFromTitle && !menu?.titleOpen)) return false;
      reportLaunchFailure(surfaceWorldTerminalError || err, {
        terminal: Boolean(surfaceWorldTerminalError),
        title: 'Surface world failed to initialize',
        message: 'Surface world failed to initialize cleanly and could not roll back. Reload Vibes to try again.',
        retryMessage: 'Could not load surface world — try again.',
      });
      return false;
    }
    if (!isCurrentAction(gen) || positionRestore.blocked || storage.writeLocked || (startedFromTitle && !menu?.titleOpen)) return false;
  }
  if (!surfaceWorldLoaded || faulted || (hasSavedBase() && !await hydrateSavedBaseForLaunch(gen, startedFromTitle))) return false;
  const left = kind === 'continue' && intro.running; // quit in the middle of a replay
  const restore = kind === 'continue' && (firstEntry || left);
  if (restore && settings.mode === 'walk') {
    const rawSaved = readSavedPosition();
    if (savedPositionNeedsRealm(rawSaved)) {
      try {
        await ensureRealmForPosition(rawSaved);
      } catch (err) {
        console.warn('Could not load saved realm:', err);
        if (!isCurrentAction(gen) || positionRestore.blocked || storage.writeLocked || (startedFromTitle && !menu?.titleOpen)) return false;
        reportLaunchFailure(err, {
          terminal: false,
          retryMessage: 'Could not load saved destination — try Continue again.',
        });
        return false;
      }
    }
  }
  if (!isCurrentAction(gen) || positionRestore.blocked || storage.writeLocked) return false;
  if (startedFromTitle && (!menu?.titleOpen || hasQueuedSkyRoute())) return false;
  if (kind === 'new' && !confirmedErase) {
    const currentSave = titleSummary();
    if (currentSave) {
      if (menu?.titleOpen) {
        menu.setStorageStatus?.(storage.status);
        menu.updateTitleSave?.(currentSave);
        menu.setLaunchError?.('Saved expedition found — click Continue, or click New expedition again to erase it.');
      }
      return false;
    }
  }
  firstEntry = false;
  if (kind === 'new') {
    resetExpedition();
    gen = pendingActionGen;
  }
  if (kind === 'replay') {
    expeditionGen++;
    savedPoseCache.clear();
    dawn.stop();
    summaryIn = 0;
    if (controls.mode === 'ride') leviathan?.dismount();
    if (deepSpace?.active) switchField(null);
    parkVehicles();
  }
  if (left) intro.stop();
  if (restore) {
    controls.setMode(settings.mode);
    if (settings.mode === 'walk') {
      const saved = loadPosition();
      if (saved) {
        controls.teleport(saved.pos, saved.yaw, saved.pitch);
        savedPoseCache.remember({ x: controls.pos.x, y: controls.pos.y, z: controls.pos.z, yaw: controls.yaw, pitch: controls.pitch });
      } else {
        savedPoseCache.clear();
        controls.reset();
      }
    } else {
      savedPoseCache.clear();
    }
  } else if (kind !== 'continue') {
    savedPoseCache.clear();
    if (controls.mode === 'sit') controls.standUp();
    if (controls.mode === 'drive' || controls.mode === 'fly') controls.setMode('walk');
    if (controls.mode === 'outside') controls.setMode('walk');
    if (controls.mode === 'eva') endEva({ instant: true });
    // cinematic/gaze have no in-world exit, so a fresh run always starts on foot.
    if (controls.mode !== 'walk') controls.setMode('walk');
    if (settings.mode !== 'walk') {
      settings.mode = 'walk';
      ui.sync();
      if (!speedrunActive) saveSettings({ ...settings, ...persisted });
    }
    controls.reset();
  }
  if (!isCurrentAction(gen) || positionRestore.blocked || storage.writeLocked) return false;
  const needsCryoIntro = kind !== 'continue' && controls.mode === 'walk' && !speedrunActive && !fade && (INTRO || kind === 'replay');
  if (needsCryoIntro) {
    try {
      await ensureVault();
      if (!isCurrentAction(gen) || positionRestore.blocked || storage.writeLocked || fade || (startedFromTitle && (!menu?.titleOpen || hasQueuedSkyRoute()))) return false;
      lastZoneId = null;
      intro.start();
      menu.hideTitle();
    } catch (err) {
      console.warn('Cryo vault load failed:', err);
      if (!isCurrentAction(gen) || positionRestore.blocked || storage.writeLocked || fade || (startedFromTitle && (!menu?.titleOpen || hasQueuedSkyRoute()))) return false;
      lastZoneId = null;
      menu.hideTitle();
      ui.flash('Could not load cryo vault — starting in observation bay.');
      arriveInBay(false);
    }
  } else {
    menu.hideTitle();
    lastZoneId = null;
    if (kind === 'continue') {
      resumeExpedition();
    } else if (controls.mode === 'walk' && !speedrunActive && !fade) {
      arriveInBay(false);
    }
  }
  canvas.focus();
  relock();
  ui.setHint(hintText());
  scheduleExpeditionUiPrefetch(gen);
  return true;
}

function scheduleExpeditionUiPrefetch(gen) {
  if (speedrunActive) return;
  const run = () => {
    if (speedrunActive || !isCurrentAction(gen) || positionRestore.blocked || storage.writeLocked || menu?.titleOpen) return;
    void Promise.allSettled([loadBaseBuild(), kitHud?.preload?.(), loadWorldMap()]);
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 0);
}

function startExpedition(kind, opts) {
  if (faulted || positionRestore.blocked || storage.writeLocked) return;
  return runTitleLaunch(() => runStartExpedition(kind, opts));
}

function startSkyRun() {
  if (faulted) return;
  return runTitleLaunch(async () => {
    if (faulted || !menu?.titleOpen) return false;
    const gen = beginPendingAction();
    let sr = skyRun;
    if (!sr) {
      try {
        sr = await ensureSkyRun();
      } catch (err) {
        console.warn('Sky Run load failed:', err);
        if (!faulted && isCurrentAction(gen) && menu?.titleOpen) {
          reportLaunchFailure(err, {
            retryMessage: 'Could not load Sky Run — try again.',
          });
        }
        return false;
      }
    }
    if (!sr || faulted || !isCurrentAction(gen) || !menu?.titleOpen || pendingRouteSync) return false;
    sr.show('select');
    return true;
  }, { label: 'Loading Sky Run…' });
}

function followSkyRoute() {
  if (faulted || !menu) return null;
  if (actionLock.isLocked('expedition:launch')) {
    pendingRouteSync = true;
    return null;
  }
  const initialHash = location.hash;
  const skyRoute = isSkyRouteHash(initialHash);
  if (!menu.titleOpen && !skyRoute) return null;
  if (menu.titleOpen && !skyRoute && (!skyRun || skyRun.mode === 'title')) return null;
  return runTitleLaunch(async () => {
    if (faulted || !menu) return false;
    const currentHash = location.hash;
    const currentSkyRoute = isSkyRouteHash(currentHash);
    if (!menu.titleOpen) {
      if (!currentSkyRoute || positionRestore.blocked || fade) return false;
      if (menu.pauseOpen) menu.showPause(false);
      openTitle();
      if (!menu.titleOpen) return false;
    } else if (!currentSkyRoute && (!skyRun || skyRun.mode === 'title')) {
      return false;
    }
    const gen = beginPendingAction();
    let sr = skyRun;
    if (!sr) {
      try {
        sr = await ensureSkyRun();
      } catch (err) {
        console.warn('Sky Run route load failed:', err);
        if (!faulted && isCurrentAction(gen) && menu?.titleOpen && isSkyRouteHash(location.hash)) {
          reportLaunchFailure(err, {
            retryMessage: 'Could not load Sky Run — try again.',
          });
        }
        return false;
      }
    }
    if (!sr || faulted || !isCurrentAction(gen) || !menu?.titleOpen) return false;
    sr.route(location.hash);
    return true;
  }, { label: 'Loading Sky Run…' });
}

// Direct jumps that sound like the transit beam (the Pod/Concourse pads and
// the mission "Transit to Shearwater" action) vs the fast travel panel and
// mission guides (hallway, pod, camp, bridge, engineering, hydroponics, flight
// deck, back-to-bay) — the two read as different kinds of jumps.
const TRANSIT_DESTS = new Set(['starship', 'podPad']);
const FAST_TRAVEL_DESTS = new Set(['bay', 'hall', 'pod', 'camp', 'bridge', 'engineering', 'hydroponics', 'flightDeck']);

// One active field owns the ship's collision and weapon targets. Keep the
// home belt intact when jumping, including partially mined veins and loot.
function awardSignalBounty(system) {
  if (!system || !galaxyMap || !pack) return false;
  const sig = galaxyMap.getActiveSignals?.()?.get(system.id);
  if (!sig) return false;
  const bonus = { sungold: 20, core: 1 };
  for (const [item, qty] of Object.entries(bonus)) {
    const took = pack.add(item, qty);
    if (took > 0) kitHud?.gain?.(item, took);
  }
  ui.showStyle('GALACTIC SIGNAL BOUNTY', `${sig.label} · +20 SUNGOLD · +1 CORE`, 'amber');
  sound?.play('milestone', { gain: 0.9 });
  return true;
}

function switchField(system) {
  if (!spaceMiner || !fieldSurvey || !deepSpace || !space || !spaceCombat) return;
  spaceMiner.clearProjectiles();
  fieldSurvey.reset();
  if (deepSpace.active) deepSpace.leave();
  if (system) {
    deepSpace.enter(system);
    deepSpace.surveyed = fieldSurvey.logged;
    deepSpace.combat?.bind({
      ownerCombat: spaceCombat,
      pack,
      onEvent: (ev, data) => {
        if (ev === 'sniperLock') {
          sound?.play('sniperLock', { at: data.pos, ref: 180, gain: 0.8 });
          gamepad?.rumble(0.45, 0.35, 140);
          ui.showStyle('RAIL-DRONE LOCK', 'SIDESTEP OR ROLL', 'crimson');
        } else if (ev === 'frigateShieldBreak') {
          sound?.play('frigateShieldBreak', { gain: 0.95 });
          gamepad?.rumble(0.75, 0.85, 220);
          shake = Math.max(shake, 0.22);
          screenFlash = Math.max(screenFlash, 0.45);
        } else if (ev === 'cryoShatter') {
          sound?.play('shipCryoShatter', { gain: 0.92 });
          gamepad?.rumble(0.55, 0.72, 160);
          shake = Math.max(shake, 0.16);
          screenFlash = Math.max(screenFlash, 0.34);
        } else if (ev === 'raiderFire') {
          sound?.play('raiderFire', { at: data.pos, ref: 90, gain: 0.55, pitch: data.sniper ? 1.38 : 1.0 });
        } else if (ev === 'raiderHit') {
          sound?.play('asteroidHit', { gain: 0.72, pitch: 1.25 });
          gamepad?.rumble(0.3, 0.5, 80);
          kitHud?.hitMark?.(true);
        } else if (ev === 'raiderDown') {
          sound?.play('raiderDown', { gain: 0.95 });
          bountyBoard?.record('spaceKill', 1);
          gamepad?.rumble(0.8, 0.9, 260);
          shake = Math.max(shake, data?.isBoss ? 0.32 : 0.22);
          screenFlash = Math.max(screenFlash, data?.isBoss ? 0.65 : 0.48);
          kitHud?.hitMark?.(true);
          const salvage = Object.entries(data.deposited).map(([id, n]) => `+${n} ${id.toUpperCase()}`).join(' · ');
          ui.showStyle(data?.isBoss ? 'SECTOR FRIGATE DESTROYED' : 'HOSTILE DOWN', salvage || 'PACK FULL', 'crimson');
        }
      },
      onHarvest: (deposited) => {
        for (const [item, qty] of Object.entries(deposited)) kitHud?.gain?.(item, qty);
        refreshProgress();
      },
      onSectorClear: (sys) => {
        const wasNew = !codex.clearedSectors.has(sys.id);
        awardSignalBounty(sys);
        if (wasNew) {
          codex.edit(() => { codex.clearedSectors.add(sys.id); });
          codex.onChange?.();
        }
        sound?.play('vaultCleared', { gain: 0.95 });
        ui.showToast('SECTOR SECURED', `${sys.name} hostile squadron neutralized.`, 'cyan');
        refreshProgress();
      },
    });
    if (deepSpace.dreadnought?.active) {
      sound?.play('dreadnoughtHorn', { gain: 0.85 });
      deepSpace.dreadnought.bind({
        ownerCombat: spaceCombat,
        pack,
        onEvent: (ev, data) => {
          if (ev === 'dreadnoughtHit') {
            sound?.play('asteroidHit', { gain: 0.72, pitch: 1.15 });
            kitHud?.hitMark?.(true);
          } else if (ev === 'dreadnoughtShieldGenDown') {
            sound?.play('frigateShieldBreak', { gain: 0.9 });
            impactPulse = Math.max(impactPulse, 0.55);
            shake = Math.max(shake, 0.2);
            ui.showStyle('SHIELD GENERATOR DOWN', data.remaining > 0 ? '1 DOME REMAINING' : 'AEGIS COLLAPSING!', 'cyan');
          } else if (ev === 'dreadnoughtShieldsDown') {
            sound?.play('dreadnoughtHorn', { gain: 0.92, pitch: 0.85 });
            impactPulse = Math.max(impactPulse, 0.8);
            screenFlash = Math.max(screenFlash, 0.45);
            ui.showToast('DREADNOUGHT AEGIS COLLAPSED', `${data.spec.name} Main Reactor Citadel is now exposed!`, 'amber');
          } else if (ev === 'dreadnoughtEngineDown') {
            sound?.play('raiderDown', { gain: 0.85 });
            ui.showStyle('WARP ENGINE DISABLED', data.remaining === 0 ? 'WARP LOCKED · +35% CITADEL DMG' : '1 ENGINE REMAINING', 'amber');
          } else if (ev === 'dreadnoughtLanceLock') {
            sound?.play('sniperLock', { gain: 0.9, pitch: 0.78 });
            ui.showStyle('CAPITAL PLASMA LANCE', 'BARREL-ROLL EVADE!', 'crimson');
          }
        },
        onHarvest: (deposited) => {
          for (const [item, qty] of Object.entries(deposited)) kitHud?.gain?.(item, qty);
          refreshProgress();
        },
        onDestroyed: (spec, sys, deposited) => {
          codex.recordDreadnought(sys.id);
          trophies?.sync(codex);
          bountyBoard?.record('spaceKill', 3);
          sound?.play('dreadnoughtHorn', { gain: 0.95, pitch: 0.6 });
          sound?.play('vaultCleared', { gain: 0.95 });
          impactPulse = Math.max(impactPulse, 1.0);
          screenFlash = Math.max(screenFlash, 0.75);
          shake = Math.max(shake, 0.38);
          const activeFrameId = codex?.armory?.equipped || 'rook';
          const rolled = rollAnointment?.(Date.now() + 7, { guaranteeMinRarity: sys.id === 'galactic-core' ? 'apex' : 'overclocked' });
          const anointed = rolled ? grantAnointment?.(codex, activeFrameId, rolled) : null;
          const loot = Object.entries(deposited || {}).map(([k, q]) => `+${q} ${k.toUpperCase()}`).join(' · ');
          ui.showToast(
            `${spec.name.toUpperCase()} DESTROYED`,
            `${loot}${anointed ? ` · ${anointed.raritySpec.label} Anointment: ${anointed.spec.name}` : ''} · Dreadnought Core Trophy lit!`,
            'amber',
          );
          refreshProgress();
        },
      });
    }
    if (galaxyMap) codex.edit(() => galaxyMap.markVisited(system.id));
  }
  if (galaxyMap) galaxyMap.currentSystemId = system?.id ?? 'solis-iv';
  spaceMiner.space = system ? deepSpace : space;
  spaceMiner.combat = system ? (deepSpace.combat?.units?.length ? deepSpace.combat : null) : spaceCombat;
  shuttle.asteroids = system ? deepSpace.solids : [...space.asteroids, spaceCombat.flagship.mesh];
  shuttle.goal = null;
  interactables?.clearSignals();
  navPingedUntil = 0;
  refreshProgress();
  updateGoal();
}

function flySurvey(dt, t) {
  if (!deepSpace || !fieldSurvey || !spaceCombat) return;
  const pos = shuttle.group.position;
  const damage = deepSpace.update(dt, t, camera.position, pos, {
    shuttle: shuttle.warp ? null : shuttle,
    camera,
    onRingPass: () => {
      shuttle.boost();
      shuttle.refillPulse?.(1);
      spaceMiner?.refundEmp?.(0.5);
      spaceCombat.shield = Math.min(spaceCombat.maxShield, spaceCombat.shield + 25);
      empPhasePulse = Math.max(empPhasePulse, 0.72);
      sound?.play('boostRing', { gain: 0.88 });
      gamepad?.rumble(0.32, 0.55, 130);
      ui.showStyle('WORMHOLE SLIPSTREAM', 'FUEL FULL · +25 SHIELD · EMP −50%', 'cyan');
    },
    onJellyAttune: (spec, info) => {
      spaceCombat.shield = spaceCombat.maxShield;
      spaceCombat.hull = spaceCombat.maxHull;
      shuttle.refillPulse?.(1);
      if (spaceMiner) spaceMiner._empCool = 0;
      empPhasePulse = Math.max(empPhasePulse, 0.85);
      sound?.play('astralJelly', { gain: 0.95 });
      gamepad?.rumble(0.35, 0.62, 180);
      ui.showStyle('ASTRAL HARMONY', 'SHIELD · HULL · PULSE · EMP RESTORED', 'cyan');
      if (info?.first && info.system && codex.recordAnomaly(info.system.id)) {
        for (const [item, qty] of Object.entries(spec.reward || {})) {
          const took = pack?.add(item, qty) ?? 0;
          if (took > 0) kitHud?.gain?.(item, took);
        }
        ui.showToast(`ANOMALY LOGGED · ${spec.name.toUpperCase()}`, spec.lore, 'cyan');
        refreshProgress();
      }
    },
    onWormholeSlingshot: (spec, info) => {
      shuttle.boost();
      shuttle.vel.addScaledVector(shuttle.forward, 210);
      shuttle.refillPulse?.(1);
      spaceCombat.shield = Math.min(spaceCombat.maxShield, spaceCombat.shield + 45);
      singularityFx = 1.0;
      empPhasePulse = Math.max(empPhasePulse, 0.9);
      shake = Math.max(shake, 0.22);
      screenFlash = Math.max(screenFlash, 0.42);
      sound?.play('wormholeJump', { gain: 0.98 });
      gamepad?.rumble(0.65, 0.9, 260);
      const linkedSys = info?.linkSystem && SYSTEM_BY_ID?.[info.linkSystem];
      ui.showStyle('SINGULARITY SLINGSHOT', linkedSys ? `WARP CONDUIT → ${linkedSys.name.toUpperCase()}` : '2.8× GRAVITY IMPULSE · +45 SHIELD', 'amber');
      if (info?.first && info.system && codex.recordAnomaly(info.system.id)) {
        for (const [item, qty] of Object.entries(spec.reward || {})) {
          const took = pack?.add(item, qty) ?? 0;
          if (took > 0) kitHud?.gain?.(item, took);
        }
        ui.showToast(`ANOMALY LOGGED · ${spec.name.toUpperCase()}`, spec.lore, 'cyan');
        refreshProgress();
      }
      if (linkedSys && !shuttle.warp && !fade) {
        const firstTransit = codex.unlockMilestone('wormholeRider');
        if (firstTransit) {
          const sg = pack?.add('sungold', 15) ?? 0;
          const cr = pack?.add('core', 1) ?? 0;
          if (sg) kitHud?.gain?.('sungold', sg);
          if (cr) kitHud?.gain?.('core', cr);
          if (grantRelic?.(codex, 'aether_core')) {
            sound?.play('relicDrop', { gain: 0.9 });
            ui.showToast('RELIC RECOVERED · ZEPHYR GYRE', 'Aether Strider Core (+14% Speed & +15% Dash) synced from the wormhole wake!', 'cyan');
          }
          refreshProgress();
        }
        engageGalaxyJump({ view: 'galaxy', item: linkedSys });
      }
    },
    onSlipstreamRing: (_ring, info) => {
      shuttle.boost();
      shuttle.vel.addScaledVector(shuttle.forward, 120);
      shuttle.refillPulse?.(0.45);
      spaceCombat.shield = Math.min(spaceCombat.maxShield, spaceCombat.shield + (info.completed ? spaceCombat.maxShield : 25));
      empPhasePulse = Math.max(empPhasePulse, info.completed ? 0.85 : 0.45);
      screenFlash = Math.max(screenFlash, info.completed ? 0.34 : 0.16);
      sound?.play('slipstreamRing', { gain: info.completed ? 0.95 : 0.82, pitch: 0.94 + info.passed * 0.12 });
      gamepad?.rumble(0.32, 0.56, 130);
      if (info.completed && info.reward) {
        for (const [item, qty] of Object.entries(info.reward)) {
          const took = pack?.add(item, qty) ?? 0;
          if (took > 0) kitHud?.gain?.(item, took);
        }
        ui.showStyle('SOLAR SLIPSTREAM CHAIN', '3/3 RINGS · +15 SUNGOLD · +15 BERYL · FULL SHIELD', 'amber');
        refreshProgress();
      } else {
        ui.showStyle(`SLIPSTREAM RING ${info.passed}/${info.total}`, '+45% PULSE · +25 SHIELD', 'cyan');
      }
    },
    onBeaconClaim: (_beacon, info) => {
      if (spaceCombat) {
        spaceCombat.hull = Math.min(spaceCombat.maxHull, spaceCombat.hull + Math.round(spaceCombat.maxHull * (info.hullRestore ?? 0.4)));
        spaceCombat.shield = spaceCombat.maxShield;
      }
      if (spaceMiner && info.empReset) spaceMiner._empCool = 0;
      for (const [item, qty] of Object.entries(info.reward || {})) {
        const took = pack?.add(item, qty) ?? 0;
        if (took > 0) kitHud?.gain?.(item, took);
      }
      empPhasePulse = Math.max(empPhasePulse, 0.72);
      screenFlash = Math.max(screenFlash, 0.3);
      sound?.play('anomalyBeacon', { gain: 0.94 });
      gamepad?.rumble(0.42, 0.68, 180);
      ui.showStyle('HARMONIC BEACON CLAIMED', '+40% HULL · FULL SHIELD · EMP RESET · +1 PATCH', 'cyan');
      refreshProgress();
    },
  });
  if (!dt || shuttle.warp) return;
  if (damage) spaceCombat.incoming(shuttle, null, damage);
  if (pos.distanceTo(FIELD_START) > FIELD_RADIUS) {
    engageGalaxyJump({ view: 'system', item: BODY_BY_ID['serath-orbit'] });
    return;
  }
  const outcome = fieldSurvey.update(pos);
  if (!outcome) return;
  if (outcome === 'logged') {
    const { name, observation, reward } = deepSpace.target;
    for (const [item, qty] of Object.entries(reward)) kitHud.gain(item, qty);
    awardSignalBounty(deepSpace.system);
    ui.showToast(name.toUpperCase(), observation, 'cyan');
    gamepad.rumble(0.32, 0.65, 360);
    sound.play('gate', { gain: 0.9, pitch: 1.25 });
  } else if (outcome === 'full') ui.flash('Cargo full · Free a slot, then approach the relic again');
  refreshProgress();
}

function engageGalaxyJump(sel) {
  if (!sel?.item || !controls || fade || shuttle?.warp || shuttle?.autopilot) return;
  const startGen = expeditionGen;
  const performJump = (gen) => {
    if (!isCurrentAction(gen) || isStaleExpeditionAction(startGen) || !sel?.item || !shuttle || !controls || fade || shuttle.warp || shuttle.autopilot) return;
    ship.ensureClassLoaded(settings.shipClass);
    intro.finish(true);
    dawn.stop();
    const remote = sel.view === 'galaxy' && sel.item.id !== 'solis-iv' ? sel.item : null;
    ui.toggleMap(false);
    ui.togglePanel(false);
    // Ensure player is in the Ibis-7 flight controls (board/undock automatically if needed)
    if (controls.mode !== 'fly') {
      if (controls.mode === 'drive') leaveVehicle();
      if (controls.mode === 'ride') { leviathan?.dismount(); controls.setMode('walk'); }
      if (controls.mode === 'eva') endEva({ instant: true });
      if (controls.mode === 'sit') controls.standUp();
      if (controls.pos.y > ABOARD_AT && !shuttle.docked) {
        // Bring shuttle to orbital launch staging if player was walking aboard Shearwater
        ship.group.position.set(ORBIT.x - 95, ORBIT.y - 12, ORBIT.z - 220);
      }
      boardShip();
      takeControls();
    }
    if (shuttle.docked) {
      shuttle.docked = false;
      shuttle.landed = false;
      shuttle.autopilot = null;
      ship.group.position.set(ORBIT.x - 85, ORBIT.y - 8, ORBIT.z - 240);
    }
    if (shuttle.landed) {
      shuttle.landed = false;
      ship.group.position.y = Math.max(ship.group.position.y + 45, 90);
    }

    const destPos = new THREE.Vector3(165, 680, -180);
    let destYaw = 0;
    const arrivalTitle = sel.item.name.toUpperCase();
    let arrivalSub = sel.item.kind || sel.item.spectral || 'ORBITAL ARRIVAL';

    if (sel.view === 'system') {
      const id = sel.item.id;
      if (id === 'serath-orbit') {
        destPos.set(0, 260, 140);
        destYaw = Math.PI / 2;
      } else if (id === 'prism-belt') {
        const targetAst = space?.crystalAsteroids?.find((a) => !a.userData.cracked) || space?.crystalAsteroids?.[0];
        if (targetAst) {
          destPos.copy(targetAst.position).add(new THREE.Vector3(-125, 16, 40));
          destYaw = Math.atan2(-(targetAst.position.z - destPos.z), targetAst.position.x - destPos.x);
        }
        if (spaceMiner && spaceMiner.weapon !== 'beam') spaceMiner.toggleWeapon();
        arrivalSub = 'Phase Mining Beam armed · Hold LMB / R2 on crystal asteroids!';
      } else if (id === 'bellwether') {
        destPos.copy(spaceCombat.flagship.pos).add(new THREE.Vector3(0, 0, 205));
        destYaw = Math.PI / 2;
        if (spaceMiner.weapon !== 'cannon') spaceMiner.toggleWeapon();
        arrivalSub = spaceCombat.flagship.alive ? 'Destroy three relays · Roll through the charged shot' : 'The hold is empty. The moths are free.';
      } else if (id === 'relay-r4' && space?.relay) {
        destPos.copy(space.relay.position).add(new THREE.Vector3(-76, 4, 38));
        destYaw = Math.atan2(-(space.relay.position.z - destPos.z), space.relay.position.x - destPos.x);
      } else if (id === 'vespera' && space?.vespera) {
        destPos.copy(space.vespera.pos).add(new THREE.Vector3(115, 28, 105));
        destYaw = Math.atan2(-(space.vespera.pos.z - destPos.z), space.vespera.pos.x - destPos.x);
      } else if (id === 'halcyon' && space?.halcyon) {
        destPos.copy(space.halcyon.pos).add(new THREE.Vector3(-135, 22, 90));
        destYaw = Math.atan2(-(space.halcyon.pos.z - destPos.z), space.halcyon.pos.x - destPos.x);
      } else if (id === 'shearwater' && starship?.docking) {
        destPos.copy(starship.docking.corridorCenter).add(new THREE.Vector3(0, 0, -145));
        destYaw = -Math.PI / 2;
        arrivalSub = 'Approaching Shearwater Flight Deck docking corridor';
      }
    } else if (remote) {
      destPos.copy(FIELD_START);
      destYaw = Math.PI / 2;
      if (spaceMiner.weapon !== 'beam') spaceMiner.toggleWeapon();
      arrivalSub = `${remote.spectral} · ${remote.economy} · Phase beam armed`;
    } else {
      destPos.set(0, 260, 140);
      destYaw = Math.PI / 2;
      arrivalSub = 'Serath · Home orbit';
    }

    sound?.play('transit', { gain: 0.9 });
    gamepad?.rumble(0.55, 0.75, 420);
    ui.showStyle('HYPER-PULSE ENGAGED', arrivalTitle, 'cyan');
    shuttle.startWarp(destPos, destYaw, {
      dur: sel.view === 'galaxy' ? 2.5 : 1.9,
      label: sel.item.name,
      onArrive: () => {
        switchField(remote);
        sound?.play('dock', { gain: 0.55, pitch: 0.95 });
        ui.setZoneBanner(arrivalTitle, arrivalSub);
        ui.setHint(hintText());
      },
    });
  };
  let gen = 0;
  const task = actionLock.run('galaxy:warp', () => {
    gen = beginPendingAction();
    if (starship && galaxyMap && shuttle) {
      performJump(gen);
      return;
    }
    return Promise.all([ensureExterior(), ensureOrbital(), ensureGalaxyMap(), ship.ensureClassLoaded(settings.shipClass)]).then(() => {
      if (starship && galaxyMap && shuttle) performJump(gen);
    });
  }, { onStateChange: (busy) => ui?.setGalaxyWarpBusy?.(busy) });
  return task?.catch((err) => {
    console.warn('Galaxy jump load failed:', err);
    if (isCurrentAction(gen) && !isStaleExpeditionAction(startGen)) ui.flash('Could not load orbital systems — try again.');
  }) ?? null;
}

function goTo(dest) {
  if (positionRestore.blocked || fade || actionLock.isLocked('transit:orbital')) return;
  intro.finish(true);
  dawn.stop();
  if (controls.mode === 'sit') controls.standUp();
  if (controls.mode === 'eva') endEva({ instant: true });
  if (controls.mode === 'ride') { leviathan?.dismount(); controls.setMode('walk'); }
  const shipIsAboard = ship.group.position.y > ABOARD_AT;
  if ((dest === 'starship' || dest === 'bay') && (controls.mode === 'drive' || controls.mode === 'fly')) {
    if (controls.mode === 'fly' && !shuttle.landed) {
      ui.flash(deepSpace?.active ? wayHomeText() : 'Land or dock the shuttle first');
      return;
    }
    leaveVehicle();
    if (controls.mode === 'fly') return;
  }
  if (controls.mode === 'fly' && !shuttle.landed && dest !== 'fly') { ui.flash(deepSpace?.active ? wayHomeText() : 'Land the shuttle first'); return; }
  if (controls.mode === 'drive') { activeGroundVehicle().park(); ui.setRoverGauge(null); }

  const aboard = controls.pos.y > ABOARD_AT;
  const aboardDests = new Set(['starship', 'bridge', 'engineering', 'hydroponics', 'flightDeck']);
  const targetAboard = aboardDests.has(dest) || ((dest === 'ship' || dest === 'fly') && shipIsAboard);
  const exteriorDests = new Set(['camp', 'rover', 'ship', 'fly']);
  const targetExterior = !targetAboard && exteriorDests.has(dest);
  const readyTasks = [];
  if (targetAboard) {
    if (!starship) readyTasks.push(ensureOrbital().then(() => { ensureStarshipInterior({ throwOnError: true, flashOnError: false }); }));
    else if (!starship.interiorReady) readyTasks.push(Promise.resolve().then(() => { ensureStarshipInterior({ throwOnError: true, flashOnError: false }); }));
  }
  if (targetExterior && !exteriorLoaded) readyTasks.push(ensureExterior());
  const ready = readyTasks.length ? Promise.all(readyTasks) : null;
  if (dest === 'ship' || dest === 'fly') ship.ensureClassLoaded(settings.shipClass);
  if (targetAboard || dest === 'camp' || dest === 'rover' || dest === 'ship' || dest === 'fly') {
    flushHorizonStages();
  }
  if (targetExterior) triggerExteriorAssets();
  if (fade) return;
  const gen = beginPendingAction();

  const teleport = () => {
    interactables?.clearSignals();
    navPingedUntil = 0;
    if (controls.mode === 'drive' || controls.mode === 'fly') controls.setMode('walk');
    settings.mode = 'walk';
    ui.sync();
    apply('mode', 'walk');
    const zc = (HALL.z0 + HALL.z1) / 2;
    if (dest === 'starship') controls.teleport(starship.arrival.pos, starship.arrival.yaw, -0.4);
    else if (dest === 'bridge') controls.teleport(new THREE.Vector3(ORBIT.x + 20.9, ORBIT.y, ORBIT.z), -Math.PI / 2, 0);
    else if (dest === 'engineering') controls.teleport(new THREE.Vector3(ORBIT.x - 8.2, ORBIT.y + DECK.lower, ORBIT.z), Math.PI / 2, 0.12);
    else if (dest === 'hydroponics') controls.teleport(new THREE.Vector3(ORBIT.x + 15.8, ORBIT.y + DECK.lower, ORBIT.z - 2.0), 0, 0);
    else if (dest === 'flightDeck') controls.teleport(new THREE.Vector3(ORBIT.x - 1.0, ORBIT.y + DECK.lower, ORBIT.z + 5.6), Math.PI, 0);
    else if (dest === 'camp') controls.teleport(new THREE.Vector3(outside.camp.x - 14, outside.camp.y + 0.2, outside.camp.z - 8), -Math.PI * 0.72, 0.08);
    else if (dest === 'hall') controls.teleport(new THREE.Vector3(-ROOM.W / 2 - 1.6, 0, zc), Math.PI / 2, 0);
    else if (dest === 'pod') controls.teleport(new THREE.Vector3(POD.cx + 3.2, 0, POD.cz), Math.PI / 2, 0.05);
    else if (dest === 'podPad') controls.teleport(new THREE.Vector3(pod.pad.x, 0, pod.pad.z), Math.atan2(pod.pad.x - POD.cx, pod.pad.z - POD.cz), 0);
    else if (dest === 'ship') boardShip();
    else if (dest === 'fly') { boardShip(); takeControls(); }
    else if (dest === 'rover') enterRover();
    else controls.reset();
    if (playerRig) {
      playerRig.bodyYaw = controls.yaw;
      playerRig._moveBlend = 0;
      playerRig._airBlend = 0;
      playerRig._slideBlend = 0;
    }
    lastPad = activePad();
    ui.setHint(hintText());
  };

  // The cue fires at the start of the transition (with the fade), not at the
  // teleport itself, so it lands under the world fade instead of lagging it.
  if (TRANSIT_DESTS.has(dest)) sound?.play('transit', { gain: 0.8 });
  else if (FAST_TRAVEL_DESTS.has(dest)) sound?.play('fastTravel', { gain: 0.7 });

  const transitLabel = TRANSITION_LABELS[dest] || 'Loading destination…';
  const onTransitFail = (err) => {
    console.warn(`Transit to ${dest} failed:`, err);
    ui.flash('Transit failed — could not load destination. Try again.');
  };
  const targetRealm = targetAboard ? 'aboard' : 'surface';
  const needsWarm = !speedrunActive && bootCompiled && post && !faulted && !contextLost && !compiledRealms.has(targetRealm);
  if (aboard !== targetAboard) {
    const readyPromise = ready
      ? (needsWarm ? ready.then(() => warmRealmForFade(targetRealm)) : ready)
      : (needsWarm ? warmRealmForFade(targetRealm) : null);
    startFade(teleport, readyPromise, {
      onError: onTransitFail,
      label: transitLabel,
      warmRealm: needsWarm ? targetRealm : null,
    });
  } else if (ready) {
    const startGen = expeditionGen;
    const runSameRealm = () => {
      ui.flash(transitLabel);
      return ready.then(() => {
        if (!isCurrentAction(gen) || isStaleExpeditionAction(startGen)) return;
        if (fade || storage.writeLocked || positionRestore.blocked) return;
        if ((controls.pos.y > ABOARD_AT) !== aboard) return;
        if (controls.mode === 'fly' && shuttle && !shuttle.landed && dest !== 'fly') return;
        if (targetExterior && !exteriorLoaded) return;
        if (targetAboard && !starship?.interiorReady) return;
        teleport();
      });
    };
    const task = targetAboard ? actionLock.run('transit:orbital', runSameRealm) : runSameRealm();
    task?.catch((err) => {
      if (!isCurrentAction(gen) || isStaleExpeditionAction(startGen)) {
        console.warn(`Stale transit to ${dest} failed:`, err);
        return;
      }
      onTransitFail(err);
    });
  } else teleport();
}

function getWaypoints() {
  if (deepSpace?.active) return orbitalTargets().map((o) => ({ ...o, label: o.name, realm: 'space' }));
  if (!outside) return [];
  const pts = [
    { id: 'outpost', label: 'KESTREL PAD', pos: new THREE.Vector3(PAD.x, PAD.top, PAD.z), kind: 'poi', realm: 'surface' },
    { id: 'camp', label: 'CAMP 04', pos: new THREE.Vector3(outside.camp.x, outside.camp.y, outside.camp.z), kind: 'poi', realm: 'surface' },
    { id: 'rover', label: 'ROVER', pos: roverParts.group.position, kind: 'poi', realm: 'surface' },
    ...(speeder ? [{ id: 'speeder', label: 'ZEPHYR-9', pos: speeder.group.position, kind: 'poi', realm: 'surface' }] : []),
    { id: 'shuttle', label: 'IBIS-7', pos: ship.group.position, kind: 'poi', realm: 'both' },
    ...(spaceCombat?.flagship.alive ? [{ id: 'bellwether', label: 'THE BELLWETHER', pos: spaceCombat.flagship.pos, kind: 'crystal', realm: 'space' }] : []),
    ...(space?.relay ? [{ id: 'relay', label: 'RELAY R4', pos: space.relay.position, kind: 'crystal', realm: 'space' }] : []),
    ...(space?.vespera ? [{ id: 'vespera', label: 'VESPERA SHARD', pos: space.vespera.beaconPos, kind: 'poi', realm: 'space' }] : []),
    ...(space?.halcyon ? [{ id: 'halcyon', label: 'COMET HALCYON', pos: space.halcyon.corePos, kind: 'crystal', realm: 'space' }] : []),
    ...(starship?.docking ? [{ id: 'shearwater', label: 'SHEARWATER', pos: starship.docking.corridorCenter, kind: 'poi', realm: 'space' }] : []),
  ];
  // Add nearest unscanned crystal cluster on Serath
  const ref = surveyPosition();
  let best = null, bestD = Infinity;
  for (const c of outside.crystals) {
    if (codex.crystals.has(c.index)) continue;
    const d = Math.hypot(c.x - ref.x, c.z - ref.z);
    if (d < bestD) { bestD = d; best = c; }
  }
  if (best) {
    pts.push({ id: 'crystal', label: `CRYSTAL ${Math.round(bestD)}m`, pos: new THREE.Vector3(best.x, best.y, best.z), kind: 'crystal', realm: 'surface' });
  }
  if (worldEvents?.active) {
    pts.push({ id: 'worldEvent', label: worldEvents.active.label, pos: worldEvents.active.pos, kind: 'crystal', realm: 'surface' });
  }
  const dispatchWp = fieldDispatches?.activeWaypoint?.();
  if (dispatchWp) {
    pts.push({ id: 'dispatch', label: dispatchWp.label, pos: new THREE.Vector3(dispatchWp.x, groundHeight(dispatchWp.x, dispatchWp.z) + 2.5, dispatchWp.z), kind: 'crystal', realm: 'surface' });
  }
  if (biomes) {
    pts.push({ id: 'biome:fungal', label: 'FUNGAL GROVE', pos: new THREE.Vector3(BIOME_SITES.fungal.x, groundHeight(BIOME_SITES.fungal.x, BIOME_SITES.fungal.z) + 4, BIOME_SITES.fungal.z), kind: 'crystal', realm: 'surface' });
    pts.push({ id: 'biome:freighter', label: 'KSS ALBATROSS', pos: biomes.wreckSalvagePos, kind: 'poi', realm: 'surface' });
    if (BIOME_SITES.arches?.[0]) {
      const a = BIOME_SITES.arches[0];
      pts.push({ id: 'biome:arches', label: 'CHOIR ARCHES', pos: new THREE.Vector3(a.x, groundHeight(a.x, a.z) + 5, a.z), kind: 'poi', realm: 'surface' });
    }
  }
  if (speeder?.group?.position) {
    pts.push({ id: 'speeder', label: 'ZEPHYR-9', pos: speeder.group.position, kind: 'poi', realm: 'surface' });
  }
  if (baseBuild) {
    for (const o of baseBuild.items) {
      if (o.kind === 'beacon') pts.push({ id: o.id, label: 'CUSTOM BEACON', pos: o.pos, kind: 'crystal', realm: 'surface' });
      if (codex.pinnedWaypoint === `base:${o.id}`) {
        pts.push({ id: `base:${o.id}`, label: (TECH_RECIPES[o.kind]?.name || 'BASE NODE').toUpperCase(), pos: o.pos, kind: 'crystal', realm: 'surface' });
      }
    }
  }
  // Landmarks and singers join the compass only once they are pinned on the map.
  const [kind, key] = (codex.pinnedWaypoint ?? '').split(':');
  const lm = (kind === 'lm' || kind === 'trail') && outside.landmarks.find((l) => l.key === key);
  if (lm) {
    const at = landmarkPoint(lm);
    const label = kind === 'trail' ? 'SURVEY TRAIL'
      : codex.milestones.has(lm.milestone) ? MILESTONES[lm.milestone].title.toUpperCase() : 'UNSURVEYED SIGNAL';
    const pos = new THREE.Vector3(at.x, at.y + (lm.interact.anchor ? 0 : 2), at.z);
    pts.push({ id: codex.pinnedWaypoint, label, pos, kind: 'poi', realm: 'surface' });
  }
  const song = kind === 'song' && SONGS.find((s) => s.id === key);
  const site = kind === 'gear' && ((gear?.caches ?? CACHES).find((c) => c.id === key) ?? VAULTS.find((v) => v.id === key));
  if (site) pts.push({ id: codex.pinnedWaypoint, label: site.gear ? `${GEAR[site.gear].name.toUpperCase()} LOCKER` : site.give ? 'SALVAGE POD' : 'WARDEN VAULT', pos: new THREE.Vector3(site.x, groundHeight(site.x, site.z) + 2, site.z), kind: 'poi', realm: 'surface' });
  if (kind === 'wonder') {
    const gs = GEYSER_SITES.find((g) => g.id === key);
    const rf = PHASE_RIFT_SITES.find((r) => r.id === key);
    if (gs) pts.push({ id: codex.pinnedWaypoint, label: `GEYSER · ${gs.name.toUpperCase()}`, pos: new THREE.Vector3(gs.x, groundHeight(gs.x, gs.z) + 2, gs.z), kind: 'crystal', realm: 'surface' });
    else if (rf) pts.push({ id: codex.pinnedWaypoint, label: rf.name.toUpperCase(), pos: new THREE.Vector3(rf.x, groundHeight(rf.x, rf.z) + 4, rf.z), kind: 'crystal', realm: 'surface' });
    else if (key === 'monolith') pts.push({ id: codex.pinnedWaypoint, label: 'OBSIDIAN MONOLITH', pos: new THREE.Vector3(MONOLITH_SITE.x, groundHeight(MONOLITH_SITE.x, MONOLITH_SITE.z) + 4, MONOLITH_SITE.z), kind: 'crystal', realm: 'surface' });
    else if (key === 'observatory') pts.push({ id: codex.pinnedWaypoint, label: 'SUNKEN OBSERVATORY', pos: new THREE.Vector3(OBSERVATORY_SITE.x, groundHeight(OBSERVATORY_SITE.x, OBSERVATORY_SITE.z) + 3, OBSERVATORY_SITE.z), kind: 'poi', realm: 'surface' });
  }
  if (kind === 'island' && SKY_ISLAND_SITES) {
    const isl = SKY_ISLAND_SITES.find((s) => s.id === key);
    if (isl) pts.push({ id: codex.pinnedWaypoint, label: isl.name.toUpperCase(), pos: new THREE.Vector3(isl.x, groundHeight(isl.x, isl.z) + isl.alt + 2, isl.z), kind: 'crystal', realm: 'surface' });
  }
  if (kind === 'vault' && CHOIR_VAULT_SITES) {
    const v = CHOIR_VAULT_SITES.find((s) => s.id === key);
    if (v) pts.push({ id: codex.pinnedWaypoint, label: v.name.toUpperCase(), pos: new THREE.Vector3(v.x, groundHeight(v.x, v.z) + 3.5, v.z), kind: 'crystal', realm: 'surface' });
  }
  if (song && fauna) pts.push({ id: codex.pinnedWaypoint, label: `${song.name.toUpperCase()} SONG`, pos: songSource(key).clone(), kind: 'poi', realm: 'surface' });
  return pts;
}

// Points the compass at the next locker, unless the player pinned something else.
function pinNextLocker() {
  const pin = codex.pinnedWaypoint, next = gear?.nextLocker ?? null;
  if (pin && !pin.startsWith('gear:')) return next;
  codex.pinnedWaypoint = next ? `gear:${next.id}` : null;
  refreshProgress();
  return next;
}

const FOUND = {
  multitool: {
    pad: (g) => `Hold ${g.RT} on a crystal or boulder. ${g.Y} switches tools.`,
    touch: 'Hold MINE on a crystal or boulder.',
    keys: 'Hold the mouse button or X on a crystal or boulder. 1 puts it away.',
  },
  blaster: {
    pad: (g) => `${g.RT} fires · Hold ${g.LT} + ${g.RT} for piercing Plasma Lance.`,
    touch: 'FIRE shoots. Wardens guard the richest Sungold.',
    keys: 'Left-click fires · Hold Right-click + Left-click for piercing Plasma Lance.',
  },
  grapple: {
    pad: (g) => `Aim at rock, hold ${g.RT} to reel in, release to fling.`,
    touch: 'Aim at rock, hold HOOK to reel in, let go to fling.',
    keys: 'Aim at rock, hold the mouse button or X to reel in, let go to fling.',
  },
  jetpack: {
    pad: (g) => `Press ${g.A} to jump, then hold it to fly. Try a Prism Geyser or mesa top.`,
    touch: 'Tap JUMP, then hold it to fly. Try for a mesa top.',
    keys: 'Press Space to jump, then hold it to fly. Try a Prism Geyser or mesa top.',
  },
};
function cacheOpened(cache, fresh) {
  interactables.triggerScanBeam(new THREE.Vector3(cache.x, cache.y, cache.z), cache.gear ? 0x8ef4ff : 0xffc94d);
  screenMgr.markAllDirty();
  if (fresh) {
    const g = PAD_GLYPHS[gamepad?.profile || 'xbox'] || PAD_GLYPHS.xbox;
    pip?.found(cache.gear);
    const tip = gamepad?.active ? FOUND[cache.gear].pad(g) : isTouch ? FOUND[cache.gear].touch : FOUND[cache.gear].keys;
    ui.showToast(`${GEAR[cache.gear].name.toUpperCase()} FOUND`, tip, 'cyan');
    if (cache.gear === 'blaster') hearSignal('locker');
    const next = getLastLightOp().tracking ? null : pinNextLocker();
    if (!next || codex.pinnedWaypoint !== `gear:${next.id}`) refreshProgress();
    else ui.flash(`Next locker marked: ${GEAR[next.gear].name}, ${Math.round(Math.hypot(next.x - cache.x, next.z - cache.z))} m away`);
  } else {
    if (codex.pinnedWaypoint === `gear:${cache.id}`) codex.pinnedWaypoint = null;
    ui.flash(cache.gear ? 'You already carry this one. Spare parts recovered.' : 'Salvage recovered. Open your pack to build with it.');
    refreshProgress();
  }
}

// The FIRE button also aims: a thumb held on it looks around as it drags.
function bindFireButton() {
  const btn = document.getElementById('fireBtn');
  let id = null, x = 0, y = 0;
  const release = () => {
    if (id !== null) id = null;
    btn.classList.remove('pressed');
    if (controls) controls.triggerTouch = false;
  };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    id = e.pointerId; x = e.clientX; y = e.clientY;
    btn.classList.add('pressed');
    if (!controls.frozen) controls.triggerTouch = true;
  });
  btn.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    if (!controls.frozen) controls._look(e.clientX - x, e.clientY - y, 0.005);
    x = e.clientX; y = e.clientY;
  });
  const up = (e) => { if (e.pointerId === id) release(); };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(type, up);
  ui?.setFireRelease?.(release);
}

function renderHelpState() {
  if (!missions || !ui || !codex) return;
  const st = missions.evaluate();
  ui.renderHelp(st, {
    zone: controls?.zone || '',
    mode: controls?.mode || 'walk',
    aboard: Boolean(camera && camera.position.y > ABOARD_AT),
    shuttleDocked: Boolean(shuttle?.docked),
    codex,
    survey: fieldSurvey?.card ?? null,
    op: getLastLightOp(),
  });
}

function refreshProgress() {
  if (!expeditionReady || !missions || !ui || !codex) return;
  // Milestones may be logged here or adopted from another tab. Proximity
  // alone never advances a trail, and replacing the pin ends it.
  if (codex.pinnedWaypoint?.startsWith('trail:') && outside && controls) {
    codex.pinnedWaypoint = surveyTrail(outside.landmarks, codex.milestones, controls.pos, codex.pinnedWaypoint).pin;
  }
  const st = missions.checkProgress(), was = nextTask;
  const task = st.active.tasks.find(t => !t.done);
  nextTask = task?.id ?? null;
  goalText = task ? task.short + (task.progress ? ` (${task.progress})` : '') : codex.crewMet ? '' : 'Come home and meet the crew';
  if (nextTask !== was && stage === 'running' && expeditionReady) taskChanged(was);
  ui.setSongs(codex.songs.size, SONGS.length);
  const lit = trophies?.sync(codex) ?? 0;
  if (lit >= 3) pip?.react('trophiesThree');
  refreshOperationsUi();
  const op = getLastLightOp();
  if (biomes) biomes.groundLink = codex.dispatches.has('ground-link');
  const progress = computePilotProgress(codex);
  const playing = stage === 'running' && !menu?.titleOpen && !intro?.running && !speedrunActive;
  const last = ui.pilotGains.last;
  if (playing && last && progress.level > last.level) {
    sound?.play('milestone', { gain: 0.52, pitch: 1.25 });
    gamepad?.rumble(0.25, 0.4, 140);
  }
  ui.pilotGains.sync(progress, playing);
  ui.renderMission(st, op, fieldSurvey?.card);
  ui.renderCodex(codex, controls ? getWaypoints() : [], (wpId) => {
    codex.pinnedWaypoint = codex.pinnedWaypoint === wpId ? null : wpId;
    refreshProgress();
  }, st);
  if (ui.helpModal && !ui.helpModal.hidden) renderHelpState();
  syncSkills();
}

// Gear applies upgrades and skills to the suit, but it mounts with the exterior.
// Until then the open Field Pack and the walking pace still follow the codex.
function refreshSuit() {
  if (!expeditionReady) return;
  const cw = computeCyberwareMods?.(codex) || null;
  const rm = computeRelicMods?.(codex) || null;
  const cb = computeContrabandMods?.(codex, codex?.armory?.equipped) || null;
  const exoMods = computeExocraftMods?.(codex) || null;
  rover?.setExocraftMods?.(exoMods);
  speeder?.setExocraftMods?.(exoMods);
  if (spaceMiner) spaceMiner.contrabandFireRateMul = cb?.shipFireRateMul || 1;
  if (controls) {
    if (cw) {
      controls.cyberDoubleJump = Boolean(cw.doubleJump);
      controls.cyberJumpMul = cw.jumpMul || 1;
      controls.cyberSlideMul = cw.slideMul || 1;
      controls.cyberSpeedMul = (cw.speedMul || 1) * (rm?.speedMul || 1) * (cb?.dashSpeedMul || 1);
    } else {
      controls.cyberSpeedMul = (rm?.speedMul || 1) * (cb?.dashSpeedMul || 1);
    }
  }
  if (breachDeck) {
    breachDeck.setCyberware({
      bonusRam: (cw?.bonusRam || 0) + (rm?.ramMaxBonus || 0),
      ramRegenMul: (cw?.ramRegenMul || 1) * (rm?.ramRegenMul || 1) * (cb?.ramRegenMul || 1),
      breachDmgMul: (rm?.breachDmgMul || 1) * (cb?.breachDmgMul || 1),
    });
  }
  if (gear) {
    gear.cyberMods = cw;
    gear.relicMods = rm;
    gear.refresh();
    if (controls && (rm || cb)) {
      controls.dashRecharge = (gear.dashRecharge || 1.65) / (rm?.dashRecoveryMul || 1);
      controls.jetBurn = (gear.jetBurn || 3.6) * (rm?.jetEfficiencyMul || 1) * (cb?.jetpackMul || 1);
    }
    return;
  }
  if (controls) controls.paceMul = computeSkillMods(codex).speedMul;
  kitHud?.refresh();
}

function toolsHolstered() {
  ui.flash(pack.tools.length ? 'Tools stay holstered until you are outside.' : 'No tools yet. Look for the locker by the airlock ramp.');
}

function selectTool(id) {
  if (gear) gear.select(id);
  else toolsHolstered();
}

function cycleTool(dir) {
  if (gear) gear.cycle(dir);
  else toolsHolstered();
}

function syncSkills() {
  if (!expeditionReady || !codex || !ui) return;
  const sk = computeSkillMods(codex);
  const cw = computeCyberwareMods?.(codex);
  refreshSuit();
  if (visorScanner) {
    visorScanner.skillSpeedMul = sk.visorSpeedMul * (cw?.visorSpeedMul || 1);
    visorScanner.skillRangeMul = sk.visorRangeMul;
    visorScanner.skillYieldMul = sk.yieldMul;
  }
  if (weather) weather.skillBonus = sk.stormMul;
  ui.renderHub(codex, { pack });
}

// PIP-1 introduces the next task, unless the expedition is only being set up.
function taskChanged(was) {
  if (!expeditionReady || !pip) return;
  if (!was || !nextTask || menu?.titleOpen || intro?.running) { pip.next(nextTask, { quiet: true }); return; }
  pip.next(nextTask, { early: CAMPAIGN.indexOf(nextTask) > CAMPAIGN.indexOf(was) + 1 });
}

function triggerHarmonicDawn({ showModal = true } = {}) {
  if (!finale || !starship || !codex) return;
  // Record first here and in the discoveries below: a record can adopt another
  // tab's save, and syncWorldFromCodex would switch an unrecorded object off.
  codex.markFlag('finaleCompleted');
  codex.unlockMilestone('finale');
  finale.ignite();
  starship.setHarmonicDawn(true);
  sound.setFinale?.(true);
  sound.play('finaleFanfare', { gain: 0.95 });
  interactables.triggerPulse(new THREE.Vector3(ORBIT.x + 24.0, ORBIT.y + 0.6, ORBIT.z), { space: true });
  interactables.triggerScanBeam(new THREE.Vector3(ORBIT.x + 24.0, ORBIT.y + 0.6, ORBIT.z), 0xf5d27a);
  screenMgr.markAllDirty();
  refreshProgress();
  // The sky goes first, seen from outside, and the summary waits until it is over.
  dawn.news = !crew.up;
  dawn.summary = showModal;
  wakeCrew();
  ui.clearToasts(); // the card says it
  if (controls.mode === 'walk' && camera.position.y > ABOARD_AT) dawn.start();
  else watchDawn();
}

function watchDawn() {
  comms.announce(...DAWN);
  sound.play('dawnChorus', { delay: 1.2 }); // as the lights come up
  if (dawn.news) pip.finale();
}

// Pays a one-time discovery reward and atomically persists its milestone/log/flag
// record in the same Pack.payOnce edit so another tab cannot double-claim before
// a deferred flush. On 'full' the discovery stays unclaimed so the player can
// make room and come back.
function claimDiscovery(done, give, { log = null, milestone = null, flag = null } = {}) {
  let logAdded = false;
  let milestoneAdded = false;
  let flagAdded = false;
  const record = (log || milestone || flag)
    ? (c) => {
      if (log && CREW_LOGS[log] && !c.logs.has(log)) {
        c.logs.add(log);
        logAdded = true;
      }
      if (milestone && MILESTONES[milestone] && !c.milestones.has(milestone)) {
        c.milestones.add(milestone);
        milestoneAdded = true;
      }
      if (flag && !c[flag]) {
        c[flag] = true;
        flagAdded = true;
      }
    }
    : undefined;
  const result = pack.payOnce(done, give, record);
  if (result === 'full') ui.flash('No room in your pack. Drop something first.');
  if (result === 'paid') {
    for (const [item, n] of Object.entries(give)) kitHud?.gain?.(item, n);
    if (logAdded) {
      const entry = CREW_LOGS[log];
      codex.onNotify('LOG RECOVERED', `${entry.title} — ${entry.author}`);
    }
    if (milestoneAdded) codex.onNotify('SURVEY MILESTONE', MILESTONES[milestone].title);
    if (logAdded || milestoneAdded || flagAdded) codex.onChange();
  }
  return result;
}

function registerExteriorInteractables(refs = { gear, fauna, frontier, biomes, phaseRifts, skyRails, skyIslands, choirVaults, crucibleArena, phaseShift, lootBeams }) {
  if (!interactables) return;
  const { gear: extGear, fauna: extFauna, frontier: extFrontier, biomes: extBiomes, phaseRifts: extRifts, skyRails: extRails, skyIslands: extIslands, choirVaults: extVaults, crucibleArena: extCrucible, phaseShift: extPhaseShift, lootBeams: extLoot } = refs;
  const addItem = (item) => {
    interactables.add(item);
    things.set(item.id, item);
  };
  if (extGear) {
    if (speederParts) {
      const _spPos = new THREE.Vector3();
      addItem({
        id: 'speederBoard',
        pos: () => speederParts.group.localToWorld(_spPos.set(0, 1.15, 0)),
        radius: 2.2, maxDist: 5.5, minDot: 0.7, realm: 'surface', modes: ['walk'],
        key: 'E',
        label: 'MOUNT ZEPHYR-9 SPEEDER', action: 'MOUNT',
        onInteract: () => enterSpeeder(),
      });
    }
    for (const c of extGear.caches) {
      addItem({
        id: `cache-${c.id}`,
        pos: new THREE.Vector3(c.x, c.y + 0.6, c.z),
        radius: 1.1, maxDist: 4.6, minDot: 0.8, realm: 'surface', modes: ['walk'],
        enabled: () => !c.isOpen,
        label: c.gear ? 'OPEN EXPEDITION LOCKER' : 'OPEN SALVAGE POD', action: 'OPEN',
        onInteract: () => gear.openCache(c.id),
      });
    }
  }
  if (extFauna) {
    const listen = { strider: { radius: 9, maxDist: 48, near: 12 }, skyray: { radius: 8, maxDist: 78, near: 12 }, glimmer: { radius: 1.6, maxDist: 9 } };
    const _gaze = new THREE.Vector3();
    for (const song of SONGS) {
      addItem({
        id: `song-${song.id}`,
        pos: () => fauna.spot(song.id, camera.position, camera.getWorldDirection(_gaze)),
        ...listen[song.id], realm: 'surface', modes: song.id === 'glimmer' ? ['walk'] : ['walk', 'drive'],
        enabled: () => !codex.songs.has(song.id) && camera.position.y < SPACE_AT && inOpen(),
        label: `RECORD THE ${song.name.toUpperCase()} SONG`, action: 'RECORD',
        onInteract: () => recordSong(song.id),
      });
    }
  }
  if (extFrontier) {
    addItem({
      id: 'obsidianMonolith',
      pos: extFrontier.monolithPos,
      radius: 4.5, maxDist: 12, realm: 'surface',
      label: 'AWAKEN OBSIDIAN MONOLITH', action: 'AWAKEN',
      onInteract: () => {
        const claim = claimDiscovery(
          (c) => c.milestones.has('monolith'),
          { sungold: 15, quartz: 15 },
          { log: 'monolith', milestone: 'monolith' },
        );
        if (claim === 'full') return;
        const fresh = claim === 'paid';
        if (!fresh) codex.unlockLog('monolith');
        frontier.awaken();
        sound.play('monolithWake', { gain: 1.0 });
        gamepad?.rumble(0.6, 0.8, 240);
        shake = Math.max(shake, 0.22);
        if (gear) gear.shield = gear.shieldMax;
        controls.dashCharges = controls.dashMax;
        const nearCache = gear?.nearestCache(controls.pos, 400);
        if (nearCache) codex.pinnedWaypoint = `gear:${nearCache.id}`;
        triggerRadarPulse();
        refreshProgress();
        pip?.react('monolith');
        ui.showToast(
          'OBSIDIAN MONOLITH AWAKENED',
          fresh
            ? 'Suit shield restored · +15 Sungold & +15 Quartz · nearest cache pinned on compass!'
            : 'Harmonic pulse swept the plains · suit shield & exo-thrusters recharged.',
          'cyan',
        );
      },
    });
    addItem({
      id: 'sunkenObservatory',
      pos: extFrontier.observatoryPos,
      radius: 3.4, maxDist: 10.5, realm: 'surface',
      label: 'SYNC SUNKEN OBSERVATORY ASTROLABE', action: 'CHART',
      onInteract: () => {
        const claim = claimDiscovery(
          (c) => c.milestones.has('observatory'),
          { quartz: 15, sungold: 5 },
          { log: 'observatory', milestone: 'observatory' },
        );
        if (claim === 'full') return;
        const fresh = claim === 'paid';
        if (!fresh) codex.unlockLog('observatory');
        frontier.awakenObservatory();
        sound.play('observatorySync', { gain: 0.95 });
        gamepad?.rumble(0.35, 0.65, 180);
        controls.dashCharges = controls.dashMax;
        controls.jetFuel = 1;
        refreshProgress();
        pip?.react('observatory');
        ui.showToast(
          'STAR-CHART ASTROLABE SYNCED',
          fresh
            ? 'Serath, Vespera & Halcyon orbits aligned · +15 Quartz & +5 Sungold collected!'
            : 'The ancient astrolabe spins cleanly beneath the cracked geodesic dome.',
          'cyan',
        );
      },
    });
  }
  if (extBiomes) {
    addItem({
      id: 'wreckSalvage',
      pos: extBiomes.wreckSalvagePos,
      radius: 2.6, maxDist: 6.5, realm: 'surface', modes: ['walk', 'drive'],
      enabled: () => !codex.wreckSalvaged,
      label: 'SALVAGE KSS ALBATROSS CARGO POD', action: 'SALVAGE',
      onInteract: () => {
        if (claimDiscovery((c) => c.wreckSalvaged, { ferrite: 25, core: 2 }, { flag: 'wreckSalvaged' }) !== 'paid') return;
        biomes.claimWreckSalvage();
        hearSignal('wreck');
        sound.play('asteroidCrack', { gain: 0.9 });
        gamepad?.rumble(0.6, 0.75, 200);
        ui.showToast('KSS ALBATROSS CARGO RECOVERED', 'Sol-122 emergency supply cache (+25 Ferrite, +2 Cores) transferred to your Field Pack!', 'amber');
        refreshProgress();
      },
    });
  }
  if (extRifts) {
    for (const rf of extRifts.rifts) {
      addItem({
        id: `phaseRift-${rf.id}`,
        pos: rf.interactPos,
        radius: 4.4, maxDist: 12, realm: 'surface', modes: ['walk', 'drive'],
        enabled: () => !extRifts.trialActive,
        label: rf.harmonized ? `REPLAY ${rf.shortName.toUpperCase()} TRIAL` : `ATTUNE ${rf.shortName.toUpperCase()}`,
        action: 'ATTUNE',
        onInteract: () => {
          const run = phaseRifts?.startTrial(rf);
          if (!run) return;
          controls.dashCharges = controls.dashMax;
          controls.jetFuel = 1;
          sound.play('riftStart', { gain: 0.92 });
          gamepad?.rumble(0.45, 0.72, 180);
          screenFlash = Math.max(screenFlash, 0.28);
          ui.showStyle(`${rf.shortName.toUpperCase()} OPEN`, 'COLLECT 5 PHASE SHARDS · +35% LIFT', 'cyan');
        },
      });
    }
  }
  if (extRails) {
    for (const term of extRails.terminals) {
      addItem({
        id: `skyRail-${term.id}`,
        pos: term.pos,
        radius: 3.6, maxDist: 9, realm: 'surface', modes: ['walk'],
        enabled: () => !extRails.riding,
        label: `BOARD ${term.line.shortName}`,
        action: 'GRIND',
        onInteract: () => {
          skyRails?.board(term.line, {
            u: term.u,
            dir: term.dir,
            controls,
            sound,
            onStyle: (t1, t2, tone) => ui.showStyle(t1, t2, tone),
          });
          gamepad?.rumble(0.35, 0.6, 130);
        },
      });
    }
  }
  if (extIslands) {
    for (const isl of extIslands.islands) {
      addItem({
        id: `skyIsland-${isl.id}`,
        pos: isl.interactPos,
        radius: 4.2, maxDist: 10, realm: 'surface', modes: ['walk', 'fly'],
        label: isl.claimed ? `RESONATE ${isl.shortName.toUpperCase()} BEACON` : `CLAIM ${isl.shortName.toUpperCase()} BEACON`,
        action: 'ATTUNE',
        onInteract: () => {
          const res = skyIslands?.claim(isl);
          if (!res) return;
          const first = codex.recordSkyIsland(isl.id);
          trophies?.sync(codex);
          if (first && res.reward) {
            for (const [it, q] of Object.entries(res.reward)) {
              const took = pack.add(it, q);
              if (took > 0) kitHud?.gain?.(it, took);
            }
          }
          if (gear) gear.shield = gear.shieldMax;
          controls.jetFuel = 1;
          controls.dashCharges = controls.dashMax;
          actionSkills?.addCharge(35);
          bountyBoard?.record('flow', 1);
          sound.play('aetherBeacon', { gain: 0.96 });
          gamepad?.rumble(0.65, 0.85, 240);
          screenFlash = Math.max(screenFlash, 0.42);
          shake = Math.max(shake, 0.18);
          ui.showToast(
            `${isl.name.toUpperCase()} HARMONIZED`,
            first
              ? `${isl.desc} · Aether Crown Relic lit at Kestrel & Glacier unlocked!`
              : 'Summit harmonic surge · Suit Shield, Jetpack & Action Skill recharged!',
            'cyan',
          );
          refreshProgress();
        },
      });
    }
  }
  if (extVaults) {
    for (const v of extVaults.vaults) {
      addItem({
        id: `choirVault-${v.id}`,
        pos: v.interactPos || v.pos,
        radius: 4.2, maxDist: 10, realm: 'surface', modes: ['walk', 'drive'],
        get label() { return v.unsealed ? `OVERCHARGE AT ${v.shortName.toUpperCase()}` : `UNSEAL ${v.shortName.toUpperCase()}`; },
        get action() { return v.unsealed ? 'SURGE' : 'UNSEAL'; },
        onInteract: () => {
          if (!v.unsealed) {
            choirVaults?.unseal(v);
            return;
          }
          if (gear) gear.shield = gear.shieldMax;
          breachDeck?.addRam?.(100);
          actionSkills?.addCharge?.(25);
          sound.play('vaultOvercharge', { gain: 0.9 });
          gamepad?.rumble(0.35, 0.55, 140);
          ui.showStyle('SANCTUARY OVERCHARGE', 'FULL SHIELD · FULL RAM · +25% SKILL', 'cyan');
        },
      });
    }
  }
  if (extCrucible) {
    addItem({
      id: 'crucibleObelisk',
      pos: extCrucible.obeliskPos,
      radius: 3.4, maxDist: 10.5, realm: 'surface', modes: ['walk', 'drive'],
      get label() {
        return crucibleRunner?.active
          ? `EXTRACT CRUCIBLE LOOT (WAVE ${crucibleRunner.wavesCleared} CLEARED)`
          : 'ENTER FIRST-CHOIR CRUCIBLE (ENDLESS WAVES)';
      },
      get action() { return crucibleRunner?.active ? 'EXTRACT' : 'CRUCIBLE'; },
      onInteract: () => {
        if (!crucibleRunner) return;
        if (crucibleRunner.active) {
          crucibleRunner.extract();
          return;
        }
        crucibleRunner.start({ seed: Date.now() % 10000 + 1 });
        ui.setCrucible?.(crucibleRunner.state());
      },
    });
  }
  if (extPhaseShift) {
    for (const s of extPhaseShift.sanctums) {
      addItem({
        id: `sanctum:${s.id}`,
        pos: s.interactPos,
        radius: 3.2, maxDist: 9.5, realm: 'surface', modes: ['walk', 'drive'],
        get label() {
          return s.claimed
            ? `${s.shortName.toUpperCase()} · HARMONIZED EQUINOX BEACON`
            : `CLAIM ${s.shortName.toUpperCase()} EQUINOX BEACON`;
        },
        get action() { return s.claimed ? 'RESONATE' : 'CLAIM'; },
        onInteract: () => {
          const res = extPhaseShift.claim(s);
          if (!res) return;
          const rec = codex.recordPhaseSanctum(s.id);
          trophies?.sync(codex);
          sound.play('sanctumClaim', { gain: 0.96 });
          gamepad?.rumble(0.45, 0.72, 190);
          impactPulse = Math.max(impactPulse, 0.82);
          phaseFx = Math.max(phaseFx, 1.0);
          if (rec.first && res.reward) {
            for (const [it, q] of Object.entries(res.reward)) {
              const took = pack?.add(it, q) ?? 0;
              if (took > 0) kitHud?.gain?.(it, took);
            }
            grantMasteryXp?.(codex, 140);
            extLoot?.spawnBurst(s.interactPos, [
              { rarity: 'mythic', label: `${s.shortName.toUpperCase()} RELIC`, rewards: { sungold: 16, core: 1 }, masteryXp: 80 },
              { rarity: 'relic', label: 'EQUINOX BERYL', rewards: { beryl: 14 }, masteryXp: 40 },
            ], { spread: 3.4, lift: 7.5 });
            sound.play('lootMythic', { gain: 0.86 });
            ui.showToast(`${s.name.toUpperCase()} HARMONIZED`, 'Equinox Prism Trophy lit · Fast Travel unlocked · +4% global Polarity Dmg!', 'cyan');
          } else {
            if (gear) gear.shield = gear.shieldMax;
            ui.showStyle(`${s.shortName.toUpperCase()} SURGE`, 'FULL SHIELD · EQUINOX RESONANCE', 'cyan');
          }
          refreshProgress();
        },
      });
    }
  }
}

function registerWorldInteractables() {
  const hw = ROOM.W / 2, hd = ROOM.D / 2;

  // 1. Bay Command Console -> Cycle Station Lighting Mood
  interactables.add({
    id: 'bayConsole',
    pos: new THREE.Vector3(hw - 0.85, 1.3, -5.0),
    radius: 1.2, maxDist: 4.0, realm: 'surface',
    label: 'CYCLE STATION LIGHTING MOOD', action: 'MOOD',
    onInteract: () => {
      const order = ['standard', 'amber', 'night'];
      const next = order[(order.indexOf(settings.stationMood) + 1) % order.length];
      settings.stationMood = next;
      ui.sync();
      apply('stationMood', next);
      sound.play('alert', { gain: 0.7 });
      ui.showToast('STATION LIGHTING', `Outpost shifted to ${next.toUpperCase()} mode`);
    },
  });

  // 1a. Kestrel Bay Tactical Operations Console -> Frontier Combat Operations
  interactables.add({
    id: 'bayOpsConsole',
    pos: new THREE.Vector3(hw - 0.85, 1.3, -1.6),
    radius: 1.2, maxDist: 4.0, realm: 'surface',
    label: 'OPEN FRONTIER COMBAT OPERATIONS', action: 'OPS',
    onInteract: () => {
      sound.play('holo', { gain: 0.72 });
      refreshOperationsUi();
      ui.openOperationsHub();
    },
  });

  // 1b. Kestrel Bay Field Dispatch Radio Console (on-demand spatial contracts)
  interactables.add({
    id: 'bayDispatch',
    pos: new THREE.Vector3(hw - 0.85, 1.3, 1.6),
    radius: 1.0, maxDist: 3.4, realm: 'surface',
    get label() {
      if (fieldDispatches?.status === 'offered') return `ACCEPT DISPATCH · ${fieldDispatches.offer.title.toUpperCase()}`;
      if (fieldDispatches?.status === 'active') return `DISPATCH ACTIVE · ${fieldDispatches.active.title.toUpperCase()}`;
      return 'REQUEST FIELD DISPATCH CONTRACT';
    },
    action: 'RADIO',
    onInteract: () => {
      if (!fieldDispatches) return;
      if (fieldDispatches.status === 'offered') {
        fieldDispatches.acceptOffer({ currentWaypoint: codex.pinnedWaypoint });
      } else if (fieldDispatches.status === 'active') {
        const s = fieldDispatches.hudSummary();
        ui.showToast('ACTIVE FIELD DISPATCH', s?.subtitle || fieldDispatches.active.title, 'cyan');
      } else {
        const res = fieldDispatches.requestDispatch({
          anchor: controls?.pos ?? null,
          currentWaypoint: codex.pinnedWaypoint,
          autoAccept: true,
          ctx: {
            inCutscene: Boolean(dawn?.running || comms?.carding),
            activeOperation: Boolean(getLastLightOp()?.tracking || operationRunner?.isRunning?.()),
            activeRaid: Boolean(encounters?.active),
            cryoIntro: Boolean(intro?.running),
            skyRun: Boolean(skyRun?.active),
            speedrun: Boolean(speedrunActive),
          },
        });
        if (!res.ok) ui.flash('Field Dispatch channel busy right now.');
      }
      sound.play('chime', { gain: 0.6, pitch: 1.18 });
      ui.setDispatchSummary?.(fieldDispatches.hudSummary());
      refreshProgress();
    },
  });

  // 1b. Crew members (vault interactables register lazily when ensureVault() mounts).
  for (const { who, face } of crew.members) {
    interactables.add({
      id: `crew-${who.id}`,
      pos: face,
      radius: 0.7, maxDist: 3.8, realm: 'surface',
      enabled: () => crew.up,
      label: `TALK TO ${who.name}`, action: 'TALK',
      onInteract: () => talkTo(who.id),
    });
  }

  // 2. Bay Sealed Bulkhead Hatch
  interactables.add({
    id: 'bayHatch',
    pos: new THREE.Vector3(0, 1.7, hd - 0.35),
    radius: 1.2, maxDist: 3.6, realm: 'surface',
    enabled: () => activePad() !== 'lift', // on the lift, the lift comes first
    label: 'INSPECT SEALED BULKHEAD', action: 'KNOCK',
    onInteract: () => {
      sound.play('knock', { gain: 0.9 });
      ui.flash('Bulkhead sealed · Sub-level core storage pressurized');
    },
  });

  // 2b. Kestrel Bay In-Station Sky Run Arcade Cabinet
  if (room.arcadePos) {
    interactables.add({
      id: 'bayArcade',
      pos: new THREE.Vector3(room.arcadePos.x, 1.35, room.arcadePos.z),
      radius: 1.0, maxDist: 3.4, realm: 'surface',
      label: 'PLAY SKY RUN ARCADE', action: 'ARCADE',
      onInteract: () => openArcadeCabinet('Kestrel Bay Arcade', {
        pos: new THREE.Vector3(room.arcadePos.x, 1.56, room.arcadePos.z - 1.6),
        look: new THREE.Vector3(room.arcadePos.x, 1.44, room.arcadePos.z),
      }),
    });
  }

  // 2c. Kestrel Bay Expedition Trophy & Relic Pedestal (loads lazily on approach or interact)
  interactables.add({
    id: 'bayTrophies',
    pos: new THREE.Vector3(TROPHY_POS.x, 1.25, TROPHY_POS.z),
    radius: 1.2, maxDist: 3.6, realm: 'surface',
    label: 'INSPECT EXPEDITION RELICS', action: 'RELICS',
    onInteract: () => {
      const inspect = (tr) => {
        tr.sync(codex);
        sound.play('holo', { gain: 0.72 });
        ui.showToast('EXPEDITION RELIC PEDESTAL', tr.summary(), tr.unlockedCount > 0 ? 'amber' : 'cyan');
      };
      if (trophies) inspect(trophies);
      else loadTrophies().then((loaded) => {
        if (loaded) inspect(loaded);
        else ui.flash(unavailableMessage('Expedition relics'));
      });
    },
  });

  // 3. Observation Pod Interactive Holo Table (4 switchable 3D models!)
  interactables.add({
    id: 'podHolo',
    pos: new THREE.Vector3(POD.cx, 1.35, POD.cz),
    radius: 1.4, maxDist: 4.2, realm: 'surface',
    label: 'CYCLE HOLOGRAPHIC PROJECTION', action: 'HOLO',
    onInteract: () => {
      const name = life.podHolo.cycle();
      const first = codex.markFlag('podHoloCycled');
      sound.play('holo', { gain: 0.75 });
      if (first && !codex.skills.size && computePilotProgress(codex).availablePoints > 0) {
        const key = gamepad?.active ? PAD_GLYPHS[gamepad.profile].View : isTouch || innerWidth <= 760 ? 'Pause' : 'U';
        ui.showToast(name, `${key} → Skills · Boost shields, speed or scanning before you head out.`, 'cyan');
      } else {
        ui.showToast('HOLOGRAPHIC TABLE', name, 'cyan');
      }
    },
  });

  // 4-6 & 18-21: Surface world interactables (miningRig, crystals, landmarks, drones, orbs, rover, shuttle)
  // register lazily in registerSurfaceInteractables() when ensureSurfaceWorld() resolves.

  // 5b. Wildlife song interactables register lazily in ensureExterior().
  const _levFallback = new THREE.Vector3();
  interactables.add({
    id: 'leviathan',
    pos: () => leviathan?.seat ?? _levFallback,
    radius: 34, maxDist: 130, minDot: 0.8, realm: 'surface', modes: ['walk'],
    enabled: () => leviathan?.state === 'circle' && inOpen(),
    label: 'RIDE THE LEVIATHAN', action: 'RIDE',
    onInteract: () => rideLeviathan(),
  });

  // 7. Orbital interactables (derelictRelay, vesperaBeacon, halcyonCore) register lazily in ensureOrbital().
  // 7c-7e. Frontier wonders & Albatross wreck salvage register lazily in ensureExterior().

  // 8. Shearwater Bridge Command Chair (Sit down!)
  interactables.add({
    id: 'commandChair',
    pos: new THREE.Vector3(ORBIT.x + 22.1, ORBIT.y + 1.1, ORBIT.z),
    radius: 1.0, maxDist: 3.4, realm: 'aboard', zone: 'bridge',
    label: 'TAKE COMMAND CHAIR', action: 'SIT',
    onInteract: () => {
      sound.play('chime', { gain: 0.55 });
      controls.sitAt(
        new THREE.Vector3(ORBIT.x + 22.25, ORBIT.y + 1.58, ORBIT.z),
        -Math.PI / 2,
        new THREE.Vector3(ORBIT.x + 21.1, ORBIT.y, ORBIT.z),
      );
      ui.setHint(hintText());
    },
  });

  // 9. Shearwater Bridge Astrogation Table (also triggers Grand Finale once Chapters 1–6 are complete!)
  interactables.add({
    id: 'astrogation',
    pos: new THREE.Vector3(ORBIT.x + 24.0, ORBIT.y + 1.25, ORBIT.z),
    radius: 1.2, maxDist: 3.6, realm: 'aboard', zone: 'bridge',
    get label() {
      const st = missions?.evaluate();
      if (st?.finaleReady) return 'INITIATE HARMONIC DAWN (GRAND FINALE)';
      if (codex?.finaleCompleted) return 'PULSE HARMONIC AURORA BEACON';
      return 'PULSE ORBITAL SURVEY PLOT';
    },
    get action() {
      const st = missions?.evaluate();
      if (st?.finaleReady) return 'IGNITE';
      if (codex?.finaleCompleted) return 'AURORA';
      return 'PLOT';
    },
    onInteract: () => {
      const st = missions?.evaluate();
      if (st?.finaleReady) {
        triggerHarmonicDawn({ showModal: true });
        return;
      }
      if (codex?.finaleCompleted) {
        triggerHarmonicDawn({ showModal: true });
        return;
      }
      sound.play('radar', { gain: 0.75 });
      interactables.triggerScanBeam(new THREE.Vector3(ORBIT.x + 24.0, ORBIT.y + 0.6, ORBIT.z), 0x8ef4ff);
      screenMgr.markAllDirty();
      const s = codex.summary();
      ui.showToast('ASTROGATION SUMMARY', `Serath survey ${s.crystals} clusters · ${s.gates}/6 belt gates · Ibis-7 ${shuttle?.docked ? 'DOCKED' : 'SURFACE'}`, 'cyan');
    },
  });

  // 9b. Shearwater Bridge Ship Lighting / Alert Mode Console
  interactables.add({
    id: 'bridgeMood',
    pos: new THREE.Vector3(ORBIT.x + 20.6, ORBIT.y + 1.15, ORBIT.z - 2.55),
    radius: 1.0, maxDist: 3.4, realm: 'aboard', zone: 'bridge',
    label: 'CYCLE SHEARWATER LIGHTING MODE', action: 'LIGHTS',
    onInteract: () => {
      const mode = starship.cycleShipMood();
      sound.play('alert', { gain: 0.7, pitch: mode === 'ALERT' ? 0.85 : 1.15 });
      ui.showToast('SHEARWATER LIGHTING', `Deck lighting shifted to ${mode} mode`, mode === 'ALERT' ? 'amber' : 'cyan');
    },
  });

  // 9c. Shearwater Bridge Capital Fleet Command Console (starboard aft console)
  interactables.add({
    id: 'bridgeFleet',
    pos: new THREE.Vector3(ORBIT.x + 20.6, ORBIT.y + 1.15, ORBIT.z + 2.55),
    radius: 1.0, maxDist: 3.4, realm: 'aboard', zone: 'bridge',
    label: 'OPEN CAPITAL FLEET COMMAND', action: 'FLEET',
    onInteract: () => {
      codex.unlockLog('fleetCommand');
      sound.play('fleetDispatch', { gain: 0.75 });
      ui._pilotFleetOpen = true;
      ui.togglePanel(true);
      ui.setHubTab?.('skills');
      refreshProgress();
    },
  });

  // 9d. Shearwater Cargo Hold Fleet Manifest & Trade Console
  interactables.add({
    id: 'cargoFleetManifest',
    pos: new THREE.Vector3(ORBIT.x + 7.55, ORBIT.y + DECK.lower + 1.15, ORBIT.z - 2.4),
    radius: 1.1, maxDist: 3.6, realm: 'aboard', zone: 'cargoHold',
    label: 'ACCESS FLEET CARGO MANIFEST', action: 'MANIFEST',
    onInteract: () => {
      codex.unlockLog('fleetCommand');
      const fl = readFleet?.(codex.fleet);
      const ready = fl?.active?.filter((e) => e.elapsed >= e.duration) || [];
      if (ready.length > 0 && ui.handlers?.onClaimFrigate) {
        for (const r of ready) ui.handlers.onClaimFrigate(r.frigateId);
        return;
      }
      sound.play('chime', { gain: 0.72, pitch: 1.08 });
      ui._pilotFleetOpen = true;
      ui.togglePanel(true);
      ui.setHubTab?.('skills');
      refreshProgress();
    },
  });

  // 10. Wardroom Galley: Coffee Machine & Food Printer
  interactables.add({
    id: 'coffeeStation',
    pos: new THREE.Vector3(ORBIT.x + 7.55, ORBIT.y + 1.15, ORBIT.z - 2.45),
    radius: 0.9, maxDist: 3.2, realm: 'aboard', zone: 'wardroom',
    label: 'BREW SERATH ROAST', action: 'BREW',
    onInteract: () => {
      life.spawnCoffee();
      sound.play('coffee', { gain: 0.85 });
      ui.showToast('WARDROOM GALLEY', 'Fresh steaming mug of Serath Roast poured on the counter');
    },
  });
  interactables.add({
    id: 'foodPrinter',
    pos: new THREE.Vector3(ORBIT.x + 7.55, ORBIT.y + 1.2, ORBIT.z - 3.85),
    radius: 0.9, maxDist: 3.2, realm: 'aboard', zone: 'wardroom',
    label: 'PRINT VIOLET-ALGAE RATION', action: 'PRINT',
    onInteract: () => {
      sound.play('print', { gain: 0.85 });
      ui.showToast('GALLEY PRINTER', 'Warm hydroponic violet-kale & citrus flatbread dispensed');
    },
  });
  interactables.add({
    id: 'wardroomArcade',
    pos: new THREE.Vector3(ORBIT.x + 13.34, ORBIT.y + 1.35, ORBIT.z - 3.74),
    radius: 1.0, maxDist: 3.4, realm: 'aboard', zone: 'wardroom',
    label: 'PLAY SKY RUN ARCADE', action: 'ARCADE',
    onInteract: () => openArcadeCabinet('Shearwater Wardroom Arcade', {
      pos: new THREE.Vector3(ORBIT.x + 13.34 - 1.6, ORBIT.y + 1.56, ORBIT.z - 3.74),
      look: new THREE.Vector3(ORBIT.x + 13.34, ORBIT.y + 1.44, ORBIT.z - 3.74),
    }),
  });

  // 11. Survey Lab Assay Scanner Arch
  interactables.add({
    id: 'assayArch',
    pos: new THREE.Vector3(ORBIT.x + 17.0, ORBIT.y + 1.25, ORBIT.z - 3.65),
    radius: 1.2, maxDist: 3.8, realm: 'aboard', zone: 'surveyLab',
    label: 'RUN HARMONIC CRYSTAL ASSAY', action: 'ASSAY',
    onInteract: () => {
      life.triggerAssay();
      sound.play('assay', { gain: 0.85 });
      codex.unlockMilestone('assay');
      screenMgr.markAllDirty();
      const sp = codex.lastCrystal;
      ui.showToast('CRYSTAL ASSAY COMPLETE', sp ? `${sp.name}: ${sp.band}` : 'Baseline Lilac Quartz verified · scan outdoor clusters for new spectra!');
    },
  });

  // 12. Medbay Overhead Bioscan Arch
  interactables.add({
    id: 'medBioscan',
    pos: new THREE.Vector3(ORBIT.x + 8.15, ORBIT.y + 1.2, ORBIT.z + 3.55),
    radius: 1.2, maxDist: 3.8, realm: 'aboard', zone: 'medbay',
    label: 'ACTIVATE MEDBAY BIOSCAN', action: 'SCAN',
    onInteract: () => {
      life.triggerBioscan();
      codex.markFlag('medScanned');
      sound.play('bioscan', { gain: 0.8 });
      screenMgr.markAllDirty();
      ui.showToast('MEDBAY BIOSCAN', 'Vitals nominal · 0.72 G acclimation 100% · radiation clear');
    },
  });
  // 12b. Medbay Field Combat Stim Synthesizer
  interactables.add({
    id: 'medStimDispenser',
    pos: new THREE.Vector3(ORBIT.x + 9.74, ORBIT.y + 1.15, ORBIT.z + 2.65),
    radius: 1.0, maxDist: 3.4, realm: 'aboard', zone: 'medbay',
    label: 'SYNTHESIZE FIELD COMBAT STIM (+20% SHIELD · 120s)', action: 'STIM',
    onInteract: () => {
      medStimTimer = 120;
      if (gear) {
        gear.medStimTimer = medStimTimer;
        gear.refresh();
        gear.shield = gear.shieldMax;
      }
      sound.play('wingmanHeal', { gain: 0.88, pitch: 1.12 });
      ui.showToast('MEDBAY COMBAT STIM ACTIVE', '+20% Max Suit Shield & full recharge for 120 seconds!', 'cyan');
    },
  });

  // 13. Crew Cabins 1–4 Personal Log Terminals
  const cabinZones = ['cabin1', 'cabin2', 'cabin3', 'cabin4'];
  cabinZones.forEach((cid, i) => {
    const z = ZONES.find((x) => x.id === cid);
    interactables.add({
      id: `log-${cid}`,
      pos: new THREE.Vector3(ORBIT.x + z.bounds.x1 - 0.25, ORBIT.y + 1.32, ORBIT.z + z.bounds.z0 + 1.55),
      radius: 0.9, maxDist: 3.2, realm: 'aboard', zone: cid,
      label: `READ ${CREW_LOGS[cid].author.toUpperCase()} LOG`, action: 'READ',
      onInteract: () => {
        sound.play('chime', { gain: 0.8, pitch: 1.0 + i * 0.08 });
        const { entry } = codex.unlockLog(cid);
        const excerpt = LOG_EXCERPTS[cid];
        const voicePitch = [0.86, 1.22, 0.95, 1.1][i] ?? 1;
        if (excerpt) comms.say(excerpt, { who: entry.author.toUpperCase(), kind: 'archive', pitch: voicePitch, front: true, topic: 'archive' });
        pip?.readLog(cid);
        ui.showToast(entry.title, `${entry.author} · Full archive saved in Field Survey Codex`);
      },
    });
  });

  // 14. Engineering Harmonic Drive Core Console (Deck 02)
  interactables.add({
    id: 'driveCoreConsole',
    pos: new THREE.Vector3(ORBIT.x - 9.4, ORBIT.y + DECK.lower + 1.15, ORBIT.z),
    radius: 1.2, maxDist: 3.8, realm: 'aboard', zone: 'engineering',
    label: 'MODULATE HARMONIC DRIVE CORE', action: 'CORE',
    onInteract: () => {
      const mode = starship.cycleCoreMode();
      const pitch = mode === 'OVERDRIVE' ? 1.4 : mode === 'STANDBY' ? 0.7 : 1.0;
      sound.play('coreShift', { gain: 0.95, pitch });
      codex.unlockMilestone('overdrive');
      screenMgr.markAllDirty();
      ui.showToast('HARMONIC DRIVE CORE', `Containment field shifted to ${mode}`);
    },
  });

  // 15. Hydroponics Botanical Mist System (Deck 02)
  interactables.add({
    id: 'hydroMist',
    pos: new THREE.Vector3(ORBIT.x + 13.72, ORBIT.y + DECK.lower + 1.15, ORBIT.z - 2.95),
    radius: 1.1, maxDist: 3.6, realm: 'aboard', zone: 'hydroponics',
    label: 'ACTIVATE BOTANICAL MIST', action: 'MIST',
    onInteract: () => {
      life.triggerHydroMist();
      codex.markFlag('hydroMisted');
      sound.play('mist', { gain: 0.8 });
      screenMgr.markAllDirty();
      ui.showToast('HYDROPONICS BAY', 'Nutrient mist sprayers engaged · humidity rising to 88%');
    },
  });

  // 16. EVA Bay Airlock Hatch (Deck 02)
  interactables.add({
    id: 'evaHatch',
    pos: new THREE.Vector3(ORBIT.x + 8.6, ORBIT.y + DECK.lower + 1.5, ORBIT.z + 3.7),
    radius: 1.1, maxDist: 3.4, realm: 'aboard', zone: 'evaBay',
    label: 'SUIT UP · BEGIN SPACEWALK', action: 'EVA',
    onInteract: () => {
      sound.play('knock', { gain: 0.8 });
      ui.showToast('EVA AIRLOCK', 'Exterior vacuum 0.00 kPa · suit charged · five hull sensor nodes await recalibration');
      beginEva();
    },
  });

  // 16b. Spacewalk interactables (evaReturn, hullNode:*) register lazily in ensureOrbital().

  // 17. Survey Lab Crystal Harmonic Synth Console (opens playable 5-crystal synth & tuner!)
  interactables.add({
    id: 'labSynth',
    pos: new THREE.Vector3(ORBIT.x + 19.45, ORBIT.y + 1.15, ORBIT.z - 2.05),
    radius: 1.0, maxDist: 3.4, realm: 'aboard', zone: 'surveyLab',
    label: 'OPEN CRYSTAL HARMONIC SYNTH', action: 'TUNE',
    onInteract: () => {
      sound.play('chime', { gain: 0.7, pitch: 1.2 });
      ui.toggleSynth(true);
    },
  });

  // 18c. Serath Signal Bell registers lazily in ensureOrbital().
}

function registerSurfaceInteractables({
  outside: targetOutside = outside,
  life: targetLife = life,
  orbs: targetOrbs = orbs,
  roverParts: targetRoverParts = roverParts,
  ship: targetShip = ship,
} = {}) {
  if (!interactables || !targetOutside || !targetLife || !targetOrbs || !targetRoverParts || !targetShip) return;
  const addItem = (item) => {
    interactables.add(item);
    things.set(item.id, item);
  };

  // 4. Mining Camp 04 Deep-Core Extractor Toggle
  addItem({
    id: 'miningRig',
    pos: new THREE.Vector3(targetOutside.camp.x, targetOutside.camp.y + 2.4, targetOutside.camp.z),
    radius: 3.4, maxDist: 16.0, realm: 'surface', modes: ['walk', 'drive'],
    label: 'TOGGLE DEEP-CORE EXTRACTOR', action: 'RIG',
    onInteract: () => {
      const active = life.toggleMining();
      sound.play('coreShift', { gain: 0.9, pitch: active ? 1.25 : 0.75 });
      if (active) codex.unlockMilestone('mining');
      screenMgr.markAllDirty();
      ui.showToast('MINING CAMP 04', active ? 'Deep-core laser extractor ONLINE · ore conveyor moving' : 'Deep-core extractor placed on STANDBY');
    },
  });

  // 5. All Serath Crystal Clusters (Interactive Field Sampling!)
  for (const c of targetOutside.crystals) {
    addItem({
      id: `crystal-${c.index}`,
      pos: new THREE.Vector3(c.x, c.y + 1.4, c.z),
      radius: 2.2, maxDist: 11.5, realm: 'surface', modes: ['walk', 'drive'],
      get label() {
        const verb = codex.crystals.has(c.index) ? 'RE-SCAN' : codex.crystalTypes.has(CRYSTAL_TYPES[c.typeIndex].id) ? 'SCAN' : 'SCAN NEW';
        return `${verb} · ${crystalName(c.typeIndex)}`;
      },
      action: 'SCAN',
      onInteract: () => {
        const res = codex.scanCrystal(c.index, c.typeIndex);
        const pitch = 0.85 + (c.typeIndex % 5) * 0.12;
        sound.play('scan', { gain: 0.85, pitch });
        const point = new THREE.Vector3(c.x, c.y, c.z);
        interactables.triggerScanBeam(point, signalTint(c.typeIndex));
        if (res.isNewCluster) {
          // Relay the signal from the specimen. A re-scan cannot farm energy.
          surveyPulse(point, radarSamples(outside.crystals, codex, point));
          if (controls.mode === 'drive') {
            const veh = activeGroundVehicle();
            veh.boostFuel = 1;
            veh.boostLock = false;
            veh.boostRegenDelay = 0;
            ui.showStyle('RESONANCE', 'BOOST REFILLED', 'cyan');
          } else if (controls.chargeEcho()) {
            ui.showStyle('ECHO DASH', 'JUMP THEN DASH · FREE BURST', 'cyan');
          }
        }
        screenMgr.markAllDirty();
        if (!res.isNewType && !res.isNewCluster) {
          ui.flash(`Harmonic signature confirmed: ${res.type.name} (${res.type.band})`);
        }
      },
    });
  }

  // 5a. The surface landmarks (src/landmarks.js)
  for (const lm of targetOutside.landmarks) {
    const it = lm.interact;
    const at = landmarkPoint(lm);
    addItem({
      id: it.id,
      pos: new THREE.Vector3(at.x, at.y + (it.y ?? 0), at.z),
      radius: it.radius, maxDist: it.maxDist, realm: 'surface', modes: ['walk'],
      get label() { return lm.key === 'spire' && codex.songs.size >= SONGS.length && !leviathan?.near ? 'SING TO THE LEVIATHAN' : it.label; },
      action: it.action,
      onInteract: () => {
        sound.play(it.cue, { gain: it.gain });
        lm.obj.pulse();
        for (const key of it.answers ?? []) outside[key]?.pulse?.();
        const isNew = codex.unlockMilestone(lm.milestone);
        if (lm.persistent) lm.obj.hold(true);
        const flash = it.onInteract?.({ life, codex }, isNew);
        if (lm.key === 'well') pip?.react('wellMystery');
        if (lm.key === 'spire' && callLeviathan()) return;
        ui.flash(flash ?? (isNew ? it.flashNew : it.flashRepeat));
      },
    });
  }

  // 6. Autonomous Drones (PIP-1, TERN-2, GULL-3)
  for (const d of targetLife.drones) {
    addItem({
      id: `drone-${d.id}`,
      pos: () => d.worldPos,
      radius: 1.2, focusRadius: 0.51, maxDist: 6.5, realm: d.realm,
      enabled: () => !intro.running && !(d.id === 'pip' && pip.busy), // not while it shows the way
      get label() { return `GREET ${d.id === 'pip' ? pip.name : `${d.name} DRONE`}`; }, action: 'GREET',
      onInteract: () => {
        life.greetDrone(d.id, controls.pos);
        sound.play('drone', { at: d.worldPos, gain: 0.9 });
        codex.unlockMilestone('drone');
        const hello = DRONE_HELLO[d.id];
        if (hello) {
          comms.say(hello, { who: d.name, kind: d.id === 'gull' ? 'gull' : 'pip', pitch: d.id === 'gull' ? 1.28 : 1.08, front: true, at: d.worldPos });
        } else {
          ui.flash(`${d.name} chirps happily and tilts its optical ring at you!`);
        }
      },
    });
  }

  // 18. Playable Harmonic Grav-Orbs (Kestrel Bay, Shearwater Concourse & Mining Camp 04)
  for (const orb of targetOrbs.orbs) {
    addItem({
      id: orb.id,
      pos: () => orb.worldPos,
      radius: 0.9, maxDist: 4.5, realm: orb.realm, zone: orb.realm === 'aboard' ? orb.zone : undefined,
      label: 'LAUNCH HARMONIC GRAV-ORB', action: 'KICK',
      onInteract: () => {
        camera.getWorldDirection(_camFwd);
        orbs.kick(orb.id, _camFwd, 9.6);
      },
    });
  }

  // 19. Surface Rover Boarding (Apron & Serath frontier)
  const _roverPos = new THREE.Vector3();
  addItem({
    id: 'roverBoard',
    pos: () => roverParts.group.localToWorld(_roverPos.set(0.4, 1.55, 0)),
    radius: 2.8, maxDist: 6.5, minDot: 0.72, realm: 'surface', modes: ['walk'],
    key: 'E',
    label: 'BOARD & DRIVE ROVER', action: 'ENTER',
    onInteract: () => enterRover(),
  });

  // 20. Ibis-7 Shuttle Boarding Hatch (exterior starboard ramp / doorway)
  const _hatchPos = new THREE.Vector3();
  addItem({
    id: 'shuttleHatch',
    pos: () => ship.group.localToWorld(_hatchPos.set(1.3, 1.35, 3.6)),
    radius: 3.4, maxDist: 9.0, minDot: 0.65, modes: ['walk'],
    enabled: () => Boolean(ship?.group?.visible && controls && !inShip() && Math.abs(controls.pos.y - ship.group.position.y) < 10),
    key: 'E',
    label: 'BOARD IBIS-7 SHUTTLE', action: 'BOARD',
    onInteract: () => {
      sound.play('door', { gain: 0.7 });
      boardShip();
      ui.flash('Aboard Ibis-7 · walk into the cockpit ahead and press E or F to pilot');
    },
  });

  // 21. Ibis-7 Shuttle Cockpit Pilot Controls (inside cabin / cockpit)
  const _pilotPos = new THREE.Vector3();
  addItem({
    id: 'shuttlePilot',
    pos: () => ship.group.localToWorld(_pilotPos.set(7.1, 1.45, 0)),
    radius: 2.5, maxDist: 6.0, minDot: 0.65, modes: ['walk'],
    enabled: () => Boolean(ship?.group?.visible && controls && inShip() && Math.abs(controls.pos.y - ship.group.position.y) < 10),
    key: 'E',
    get label() { return padKeys('PILOT IBIS-7 SHUTTLE (OR F)'); }, action: 'SEAT',
    onInteract: () => takeControls(),
  });
}

async function buildExpeditionWorld() {
  if (expeditionReady || faulted) return;
  initCodexAndMissions();
  sound?.registerZones(ZONES);
  ui = new UI(settings, {
    onChange: (k, v) => {
      if (fade && k === 'mode') {
        const mode = controls.mode;
        settings.mode = mode === 'cinematic' || mode === 'gaze' ? mode : 'walk';
        ui.sync();
        return;
      }
      userSet.add(k);
      apply(k, v);
    },
    onGo: goTo,
    onOutside: toggleOutsideView,
    onScanPulse: triggerRadarPulse,
    onHintExpire: () => ui.setHint(hintText()),
    onModalChange: (open) => {
      if (controls && !fade) {
        if (open !== controls.frozen) sound?.playEffect(open ? 'click' : 'lock', .16);
        controls.frozen = open;
        if (open) controls.resetInput();
      }
      syncBuildHud();
    },
    onPanel: (open) => {
      if (open && document.pointerLockElement === canvas) document.exitPointerLock?.();
      if (controls && !fade) {
        controls.frozen = open || ui.hasOpenModal();
        if (open) controls.resetInput();
      }
      syncBuildHud();
    },
    onPhotoMode: () => syncBuildHud(),
    onRefreshHub: () => syncSkills(),
    onOpenPause: () => { if (!fade) setPaused(true); },
    onCheckAudio: () => ensureAudioAvailable(sound, onAudioUnavailable),
    onUnlockSkill: (id) => {
      if (!unlockSkill(codex, id)) {
        const reason = skillUnlockBlockReason(codex, id);
        if (reason) {
          sound?.playEffect('lock', 0.2);
          ui.showSkillFeedback(reason, { skillId: id });
        }
        return;
      }
      const sk = SKILL_BY_ID[id];
      ui.clearSkillFeedback();
      sound?.play('craft', { gain: 0.85 });
      gamepad?.rumble(0.35, 0.55, 110);
      if (sk) ui.announceSkillChange(`${sk.name} active · ${sk.short}`);
    },
    onRefundSkill: (id) => {
      if (!refundSkill(codex, id)) return;
      ui.clearSkillFeedback();
      sound?.playEffect('click', 0.35);
      ui.announceSkillChange(`${SKILL_BY_ID[id].name} refunded · 1 point returned`);
    },
    onRespecSkills: () => {
      if (!respecSkills(codex)) return;
      ui.clearSkillFeedback();
      sound?.playEffect('click', 0.35);
      ui.announceSkillChange('All skill points refunded');
    },
    onCraftCyberware: (id) => {
      if (!pack || !craftCyberware?.(pack, id)) return;
      const spec = CYBERWARE_BY_ID?.[id];
      if (equippedCyberwareIds?.(codex).length >= 3) codex.unlockMilestone('cyberVanguard');
      sound?.play('cyberEquip', { gain: 0.9 });
      gamepad?.rumble(0.36, 0.62, 135);
      if (spec) ui.showToast('CYBERWARE FABRICATED', `${spec.name} · ${spec.short}`, 'cyan');
      refreshProgress();
    },
    onEquipCyberware: (id) => {
      if (!pack || !equipCyberware?.(pack, id)) return;
      const spec = CYBERWARE_BY_ID?.[id];
      if (equippedCyberwareIds?.(codex).length >= 3) codex.unlockMilestone('cyberVanguard');
      sound?.play('cyberEquip', { gain: 0.82 });
      gamepad?.rumble(0.24, 0.45, 90);
      if (spec) ui.flash(`${spec.name} updated in Cyberware Bay`);
      refreshProgress();
    },
    onCraftRelic: (id) => {
      if (!pack || !craftRelic?.(pack, id)) return;
      const spec = RELIC_BY_ID?.[id];
      sound?.play('relicDrop', { gain: 0.9 });
      gamepad?.rumble(0.36, 0.62, 135);
      if (spec) ui.showToast('ASPECT RELIC FORGED', `${spec.name} · ${spec.short}`, 'amber');
      refreshProgress();
    },
    onEquipRelic: (id) => {
      if (!pack || !equipRelic?.(pack, id)) return;
      const spec = RELIC_BY_ID?.[id];
      sound?.play('relicEquip', { gain: 0.85 });
      gamepad?.rumble(0.24, 0.45, 90);
      if (spec) ui.flash(`${spec.name} attuned in Exo-Suit Reliquary`);
      refreshProgress();
    },
    onCraftContraband: (id) => {
      if (!pack || !craftContraband?.(pack, id)) return;
      const spec = CONTRABAND_BY_ID?.[id];
      sound?.play('contrabandForge', { gain: 0.9 });
      gamepad?.rumble(0.36, 0.62, 140);
      if (spec) ui.showToast('CONTRABAND PROTOCOL LIVE', `${spec.name} · ${spec.upside}`, 'amber');
      refreshProgress();
    },
    onEquipContraband: (id) => {
      if (!pack || !equipContraband?.(pack, id)) return;
      const spec = CONTRABAND_BY_ID?.[id];
      sound?.play('relicEquip', { gain: 0.82, pitch: 0.92 });
      gamepad?.rumble(0.22, 0.4, 85);
      if (spec) ui.flash(`${spec.name} toggled in Black-Market bay`);
      refreshProgress();
    },
    onSpendMastery: (statId) => {
      if (!codex || !spendMasteryToken?.(codex, statId)) return;
      sound?.play('masteryLevelUp', { gain: 0.86, pitch: 1.08 });
      gamepad?.rumble(0.24, 0.45, 100);
      gear?.refresh?.();
      syncSkills();
      refreshProgress();
    },
    onRecruitFrigate: (frigateId) => {
      const res = recruitFrigate?.(codex, pack, frigateId);
      if (!res?.ok) return;
      codex.unlockLog('fleetCommand');
      sound?.play('fleetDispatch', { gain: 0.88, pitch: 1.08 });
      gamepad?.rumble(0.32, 0.56, 130);
      ui.showToast('FRIGATE COMMISSIONED', `${res.frigate.name} (${res.frigate.role}) joined Shearwater Fleet Command!`, 'cyan');
      refreshProgress();
    },
    onDispatchFrigate: (frigateId, systemId) => {
      const res = dispatchFrigate?.(codex, frigateId, systemId);
      if (!res?.ok) return;
      sound?.play('fleetDispatch', { gain: 0.9 });
      gamepad?.rumble(0.28, 0.5, 110);
      ui.showToast('EXPEDITION LAUNCHED', `${res.frigate.name} en route to ${res.system.name} (${res.expedition.duration}s)`, 'amber');
      refreshProgress();
    },
    onClaimFrigate: (frigateId) => {
      const res = claimFrigateExpedition?.(codex, pack, frigateId);
      if (!res?.ok) return;
      if (res.reward?.masteryXp) grantMasteryXp?.(codex, res.reward.masteryXp);
      if (res.reward?.grantAnointment) {
        const rolled = rollAnointment?.(Date.now(), { guaranteeMinRarity: 'apex' });
        if (rolled) grantAnointment?.(codex, codex.armory?.equipped || 'rook', rolled);
      }
      trophies?.sync(codex);
      sound?.play('fleetComplete', { gain: 0.92 });
      gamepad?.rumble(0.35, 0.62, 140);
      const promo = res.promoted ? ` · PROMOTED TO ${res.promoted}-CLASS!` : '';
      ui.showToast(
        `DEBRIEF: ${res.frigate.name}${promo}`,
        `+${res.reward.sungold} Sungold · +${res.reward.beryl} Beryl · +${res.reward.core} Core · ${res.log?.[0] || ''}`,
        'amber',
      );
      refreshProgress();
    },
    onCrucibleAugment: (augId) => {
      const res = crucibleRunner?.chooseAugment?.(augId);
      if (!res) return;
      sound?.play('crucibleAugment', { gain: 0.9 });
      gamepad?.rumble(0.28, 0.5, 115);
      if (gear) {
        gear.crucibleMods = res.mods;
        gear.refresh();
      }
      ui.showStyle('CRUCIBLE AUGMENT', `${res.augment.name.toUpperCase()} · WAVE ${res.nextSpec.wave}`, 'amber');
      ui.setCrucible?.(crucibleRunner.state());
    },
    onCrucibleExtract: () => {
      const res = crucibleRunner?.extract?.();
      if (!res) return;
      ui.setCrucible?.(null);
    },
    onTogglePhaseShift: () => togglePhaseShift(),
    onCallFleetSupport: () => callFleetSupport(),
    onToggleCompanion: () => {
      if (!codex) return;
      if (!codex.companion?.bonded) {
        const res = codex.bondCompanion(codex.companion?.variant || 'amber');
        trophies?.sync(codex);
        glimmerCompanion?.setState({ active: true, variant: res.companion.variant, snapNear: controls?.pos });
        sound?.play('glimmerBond', { gain: 0.94 });
        gamepad?.rumble(0.34, 0.56, 160);
        if (grantRelic?.(codex, 'aether_conduit')) {
          sound?.play('relicDrop', { gain: 0.85 });
          ui.showToast('MEADOW BOND & RELIC', 'Glimmer companion bonded! Gifted Gale Capacitor (+22% Jet & +20% Yield).', 'amber');
        } else {
          ui.showToast('MEADOW GLIMMER BONDED', 'Your Glimmer companion will trot beside you outdoors and sense hidden finds!', 'amber');
        }
      } else {
        const next = !codex.companion.summoned;
        codex.setCompanionSummoned(next);
        glimmerCompanion?.setState({ active: next, variant: codex.companion.variant, snapNear: controls?.pos });
        sound?.play('glimmerChirp', { gain: 0.72, pitch: next ? 1.12 : 0.86 });
        ui.flash(next ? 'Meadow Glimmer summoned to Serath' : 'Meadow Glimmer resting at the meadow');
      }
      refreshProgress();
    },
    onSetCompanionVariant: (variant) => {
      if (!codex?.setCompanionVariant?.(variant)) return;
      glimmerCompanion?.setState({
        active: Boolean(codex.companion?.bonded && codex.companion?.summoned),
        variant,
        snapNear: controls?.pos,
      });
      sound?.play('glimmerChirp', { gain: 0.65 });
      refreshProgress();
    },
    onPetCompanion: () => {
      if (!codex?.companion?.bonded) return;
      codex.recordCompanionPet();
      glimmerCompanion?.pet();
      sound?.play('glimmerPet', { gain: 0.85 });
      gamepad?.rumble(0.22, 0.42, 110);
      ui.showStyle('HARMONIC LUCK', 'GLIMMER HAPPY · +25% YIELD · +15% SHIELD REGEN (45s)', 'amber');
      refreshProgress();
    },
    onMutatorToggle: () => {
      sound?.play('mutatorToggle', { gain: 0.62 });
    },
    onHangarOpen: () => preloadHangarShips(),
    getPack: () => pack,
    onCraftShipMod: (id) => {
      if (!pack || !craftShipMod?.(pack, id)) return;
      applyShipClass(settings.shipClass);
      const m = SHIP_MOD_BY_ID?.[id];
      sound?.play('shipModCraft', { gain: 0.9 });
      gamepad?.rumble(0.38, 0.6, 130);
      if (m) ui.showToast('STARSHIP MODULE CRAFTED', `${m.name} · ${m.short}`, 'cyan');
      refreshProgress();
    },
    onToggleShipMod: (id) => {
      if (!pack || !toggleShipMod?.(pack, id)) return;
      applyShipClass(settings.shipClass);
      sound?.play('shipModFit', { gain: 0.85 });
      gamepad?.rumble(0.24, 0.42, 85);
      refreshProgress();
    },
    onGalaxyOpen: () => {
      if (galaxyMap) {
        ui.renderGalaxyInspector(galaxyMap);
        galaxyMap.render(0.016, { shipPos: shuttle?.group?.position });
      } else {
        loadGalaxyMap();
      }
    },
    onGalaxyView: (v) => {
      if (!galaxyMap) return;
      galaxyMap.setView(v);
      ui.renderGalaxyInspector(galaxyMap);
      galaxyMap.render(0.016, { shipPos: shuttle?.group?.position });
    },
    onGalaxyStep: (dir) => {
      if (!galaxyMap) return;
      if (dir) galaxyMap.cycleSelection(dir);
      else galaxyMap.setView(galaxyMap.view === 'system' ? 'galaxy' : 'system');
      document.getElementById('galWarpBtn')?.focus();
    },
    onGalaxyFilter: (f) => {
      if (!galaxyMap) return;
      galaxyMap.setFilter(f);
      ui.renderGalaxyInspector(galaxyMap);
      galaxyMap.render(0.016, { shipPos: shuttle?.group?.position });
    },
    onGalaxyCam: (action) => {
      if (!galaxyMap) return;
      if (action === 'zoomIn') galaxyMap.zoomBy(1.18);
      else if (action === 'zoomOut') galaxyMap.zoomBy(0.84);
      else if (action === 'reset') galaxyMap.resetCamera();
      galaxyMap.render(0.016, { shipPos: shuttle?.group?.position });
    },
    onGalaxyWarp: (sel) => engageGalaxyJump(sel),
    onReplayFinale: () => {
      ui.toggleFinale(false);
      triggerHarmonicDawn({ showModal: false });
    },
    onCodexToggle: (open) => {
      if (open) refreshProgress();
    },
    onHelpOpen: () => renderHelpState(),
    onMapOpen: () => drawMap(),
    getDefaultMapMode: () => ((controls?.pos.y > ABOARD_AT || (controls?.mode === 'fly' && shuttle?.space > 0.35) || deepSpace?.active) ? 'galaxy' : 'surface'),
    onPackOpen: () => kitHud.render(),
    onReceiver: receiverCommand,
    onPinWaypoint: (wpId) => {
      codex.pinnedWaypoint = wpId;
      refreshProgress();
      const wp = controls ? getWaypoints().find((w) => w.id === wpId) : null;
      ui.showToast('WAYPOINT PINNED', `Follow ◆ ${wp?.label || wpId.toUpperCase()} on your top compass`, 'amber');
    },
    onRerollBounties: () => {
      if (!bountyBoard) return;
      bountyBoard.reroll();
      sound.play('chime', { gain: 0.55, pitch: 1.2 });
      refreshProgress();
      ui.flash('Frontier Contracts rotated to a fresh board.');
    },
    onRequestDispatch: () => {
      if (!fieldDispatches) return;
      const res = fieldDispatches.requestDispatch({
        anchor: controls?.pos ?? null,
        currentWaypoint: codex.pinnedWaypoint,
        autoAccept: true,
        ctx: {
          inCutscene: Boolean(dawn?.running || comms?.carding),
          activeOperation: Boolean(getLastLightOp()?.tracking),
          activeRaid: Boolean(encounters?.active),
          cryoIntro: Boolean(intro?.running),
          skyRun: Boolean(skyRun?.active),
          speedrun: Boolean(speedrunActive),
        },
      });
      if (!res.ok) ui.flash(res.reason === 'already-active' ? 'A Field Dispatch is already active.' : 'Field Dispatch channel unavailable right now.');
      sound.play('chime', { gain: 0.58, pitch: 1.16 });
      ui.setDispatchSummary?.(fieldDispatches.hudSummary());
      refreshProgress();
    },
    onDispatchAction: (act) => {
      if (!fieldDispatches) return;
      if (act === 'accept') fieldDispatches.acceptOffer({ currentWaypoint: codex.pinnedWaypoint });
      else if (act === 'decline') fieldDispatches.declineOffer();
      else if (act === 'abandon') fieldDispatches.abandon();
      else if (act === 'stabilize' || act === 'dismantle') fieldDispatches.chooseTriage(act);
      ui.setDispatchSummary?.(fieldDispatches.hudSummary());
      refreshProgress();
    },
    onJump: () => {
      if (controls.mode === 'drive') leaveVehicle();
      else controls.jump();
    },
    onLamp: () => {
      if (controls?.mode === 'drive' && activeGroundVehicle()) {
        const veh = activeGroundVehicle(), on = veh.toggleHeadlights();
        sound.play('chime', { gain: 0.5, pitch: on ? 1.2 : 0.8 });
        ui.flash(`${veh.isSpeeder ? 'Speeder' : 'Rover'} headlights ${on ? 'ON' : 'OFF'}`);
        return on;
      }
      return toggleHelmetLamp();
    },
    onClimb: (on) => { if (controls) controls.touchClimb = on; },
    onDescend: (on) => { if (controls) controls.touchDescend = on; },
    onDash: () => { if (controls && !controls.frozen && controls.mode === 'walk') controls.dashQueued = true; },
    onSlam: () => {
      if (!controls || controls.frozen || controls.mode !== 'walk') return;
      if (controls.sliding && controls.touchSlideActive) {
        controls.sliding = false;
        controls.touchSlideActive = false;
        controls.touchSlideQueued = false;
        controls.slamQueued = false;
        return;
      }
      controls.slamQueued = true;
      controls.touchSlideQueued = true;
    },
    onVent: ventTool,
    onMelee: exoMelee,
    onSummonBike: summonSpeeder,
    onToggleBuild: () => toggleBuildMode(),
    onGrenade: () => gear?.throwGrenade?.(),
    onCycleFrame: () => gear?.cycleFrame?.(1, 'touch'),
    onVisor: () => { if (controls && !controls.frozen && visorAllowed()) controls.adsTouch = !controls.adsTouch; },
    onDrift: (on) => { if (controls) controls.touchDrift = Boolean(on) && !controls.frozen; },
    onMissile: (on) => { if (controls) controls.touchMissile = Boolean(on) && !controls.frozen; },
    onRoll: () => { if (controls?.mode === 'fly' && !controls.frozen) shuttle?.startRoll(); },
    onCam: () => {
      if (controls?.mode === 'fly' && !controls.frozen && shuttle) {
        shuttle.cockpit = !shuttle.cockpit;
        shuttle.cam.reset();
        sound.play('shutter', { gain: 0.35, pitch: shuttle.cockpit ? 1.08 : 0.92 });
        ui.flash(shuttle.cockpit ? `${ship.spec.shortName} Cockpit View` : `${ship.spec.shortName} Chase Cam`);
      }
    },
    onSwapWeapon: () => {
      if (controls?.mode === 'fly' && !controls.frozen && !shuttle?.landed && spaceMiner) {
        const w = spaceMiner.toggleWeapon();
        sound.play('toolReady', { gain: 0.42, pitch: w === 'beam' ? 1.12 : 0.94 });
        ui.showStyle(w === 'beam' ? 'PHASE MINING BEAM' : 'TWIN PULSE CANNON', w === 'beam' ? '+50% ORE YIELD · TRITIUM REFILL' : 'HIGH-RATE ORBITAL COMBAT', w === 'beam' ? 'amber' : 'cyan');
      }
    },
    onResetPos: () => goTo('bay'),
    onLaunchOperation: (opId, diffId, mutators) => launchOperation(opId, diffId, mutators),
    onRetryOperation: () => retryOperationCheckpoint(),
    onAbortOperation: () => abortOperation({ returnToBay: operationRunner?.state === 'downed' }),
    onCapture: () => capturePhoto(),
    onPhotoStudio: (action, value) => {
      if (!post || !controls) return;
      if (action === 'reset') {
        post.uniforms.uFilter.value = 0;
        if (photoOverrides) {
          settings.sun = photoOverrides.sun;
          controls.fov = photoOverrides.fov;
          applySky();
          photoOverrides = null;
        }
        return;
      }
      if (!photoOverrides) photoOverrides = { sun: settings.sun, fov: controls.fov };
      if (action === 'filter') post.uniforms.uFilter.value = value;
      else if (action === 'sun') {
        settings.sun = clamp(value, 0, 1);
        const horizon = applySky();
        scene.fog.color.copy(horizon);
        post.clearScene.copy(horizon);
      } else if (action === 'fov') {
        controls.fov = clamp(value, 32, 95);
      }
    },
    onResetSettings: () => {
      Object.assign(settings, resetSettings());
      persisted.sun = DEFAULTS.sun;
      persisted.resolution = DEFAULTS.resolution;
      userSet.clear();
      ui.sync();
      for (const k of Object.keys(DEFAULTS)) {
        if (k === 'mode' && (intro?.running || !['walk', 'cinematic', 'gaze'].includes(controls.mode))) continue;
        apply(k, settings[k], { persist: false });
      }
      ui.flash('Settings restored to defaults');
    },
    onResetAll: () => {
      if (fade) return;
      Object.assign(settings, resetSettings());
      persisted.sun = DEFAULTS.sun;
      persisted.resolution = DEFAULTS.resolution;
      if (skyRun) skyRun.clearSavedProgress();
      else clearSkyRunStorage();
      if (storage.writeLocked) storage.clearCorrupt();
      else storage.removeItem(CODEX_BACKUP_KEY);
      resetExpedition();
      userSet.clear();
      ui.sync();
      if (controls.mode === 'drive' || controls.mode === 'fly') controls.setMode('walk');
      if (controls.mode === 'sit') controls.standUp();
      for (const k of Object.keys(DEFAULTS)) apply(k, settings[k], { persist: false });
      if (INTRO) {
        ui.togglePanel(false);
        const gen = beginPendingAction();
        ensureVault().then(
          () => { if (isCurrentAction(gen) && !fade && !menu?.titleOpen) intro.start(); },
          () => { if (isCurrentAction(gen)) controls.reset(); },
        );
      } // it all starts again
      else if (controls.pos.y > ABOARD_AT) goTo('bay');
      else controls.reset();
    },
  });
  if (sound?.disabled) ui.setAudioAvailable(false, sound.unavailableReason);
  else if (sound?.tablesError) ui.showToast('AUDIO CUES UNAVAILABLE', 'Sound effects could not load — interact again to retry or reload the page.', 'amber');

  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xd3c2ec, 180, 820);
  camera = new THREE.PerspectiveCamera(settings.fov, 1, parseFloat(params.get('near')) || 0.1, 2600);
  camera.layers.enable(1);

  progress(0.14, 'Mixing violet pigments & live displays…');
  await nextFrame();
  if (faulted) return;
  toon = new Toon({ stock: params.get('stocktoon') === '1' });
  mats = createMaterials(toon);
  screenMgr = new ScreenManager({ maxRedrawsPerSec: 4 });
  screens = createWorldScreens(screenMgr, ZONES);

  progress(0.24, 'Assembling the observation bay…');
  await nextFrame();
  if (faulted) return;
  // Single fixed-size global PointLight pool permanently mounted at the scene
  // root keeps NUM_POINT_LIGHTS constant across every realm and distance threshold.
  lightPool = new PointLightPool(scene, { size: DEFAULT_POOL_SIZE });
  stationLights = new THREE.Group();
  // Register lazy subsystem light descriptors at intensity 0 on the global pool.
  trophyLight = lightPool.register({
    position: [TROPHY_POS.x, 1.85, TROPHY_POS.z - 0.6],
    color: 0x8ef4ff,
    intensity: 0,
    distance: 4.8,
    decay: 2,
    priority: 2,
    group: stationLights,
  });
  evaLampLight = lightPool.register({
    color: 0xffe6c0,
    intensity: 0,
    distance: 34,
    decay: 1.7,
    priority: 9,
    snap: true,
  });
  lightningLight = lightPool.register({
    color: 0xc8f4ff,
    intensity: 0,
    distance: 185,
    decay: 1.4,
    priority: 8,
    snap: true,
  });
  const rb = new Builder({ asyncInk: true });
  const rsb = new Builder({ asyncInk: true });
  room = buildRoom(scene, { builder: rb, shellBuilder: rsb, mats, rng: rng(1337), lights: stationLights, lightPool, screens });
  roomGroup = rb.finish(scene);
  const roomShellGroup = rsb.finish(roomGroup);
  crew = new Crew(scene, { mats, toon });

  progress(0.35, 'Running the hallway and pod…');
  await nextFrame();
  if (faulted) return;
  const hb = new Builder({ asyncInk: true });
  const hsb = new Builder({ asyncInk: true });
  buildHallway(scene, { builder: hb, shellBuilder: hsb, mats, rng: rng(99), lights: stationLights, lightPool });
  pod = buildPod(scene, { builder: hb, shellBuilder: hsb, mats, rng: rng(777), lights: stationLights, lightPool, screens });
  hallGroup = hb.finish(scene);
  const hallShellGroup = hsb.finish(hallGroup);

  progress(0.55, 'Lighting the station…');
  await nextFrame();
  if (faulted) return;
  interactables = new Interactables(scene);
  for (const root of [roomGroup, hallGroup]) SunShadow.mark(root, { cast: false });
  for (const root of [roomShellGroup, hallShellGroup]) SunShadow.mark(root);
  for (const d of room.doors) SunShadow.mark(d.mesh, { cast: !!d.exterior });
  pack = new Pack(codex);
  bountyBoard = new BountyBoard(codex, pack, {
    onComplete: (done) => {
      sound?.play('bountyComplete', { gain: 0.9 });
      gamepad?.rumble(0.42, 0.72, 180);
      for (const [it, q] of Object.entries(done.paid || {})) if (q > 0) kitHud?.gain?.(it, q);
      const xpGain = done.pilotXp ?? 85;
      ui?.showToast(
        `${done.isDispatch ? 'DISPATCH COMPLETE' : 'CONTRACT COMPLETE'} · ${done.spec.title.toUpperCase()}`,
        `${done.multiplier.toFixed(2).replace(/\.00$/, '.0')}× Streak Payout (+${xpGain} Pilot XP) · Streak ${done.streak}`,
        'amber',
      );
      ui?.showStyle(done.isDispatch ? 'DISPATCH CLEARED' : 'CONTRACT CLEARED', `${done.spec.discipline} · STREAK ${done.streak}`, 'amber');
      refreshProgress();
    },
  });
  fieldDispatches = new FieldDispatchSystem({
    bountyBoard,
    onOffer: (job) => {
      comms?.say(job.offerLine, { who: 'PIP-1 · DISPATCH', kind: 'pip', pitch: 1.08 });
      ui?.showToast('FIELD DISPATCH · INCOMING', `${job.title} — Open Contracts (K) or Kestrel Radio to accept`, 'cyan');
      ui?.setDispatchSummary?.(fieldDispatches.hudSummary());
    },
    onStart: (job) => {
      codex.pinnedWaypoint = 'dispatch';
      sound?.play('radar', { gain: 0.7 });
      ui?.showToast('FIELD DISPATCH ACTIVE', job.title, 'amber');
      ui?.setDispatchSummary?.(fieldDispatches.hudSummary());
      refreshProgress();
    },
    onProgress: ({ job, event }) => {
      if (event === 'hazardSpawned') ui?.showToast('ESCORT HAZARD', 'Clear the hostile interference along the escort path!', 'amber');
      else if (event === 'hazardCleared') ui?.showStyle('HAZARD CLEARED', `${job.unitLabel.toUpperCase()} ADVANCING`, 'cyan');
      else if (event === 'pickedUp') ui?.showToast('CRYO-CORE COLLECTED', `Sprint to ${job.destination.name} — keep stability above 50% for bonus payout!`, 'amber');
      else if (event === 'reachedSignal') ui?.showToast('ERRATIC RELIC REACHED', 'Open Contracts (K) to Stabilize (+XP/Core, shield drain) or Dismantle (+Gold/Beryl)', 'cyan');
      ui?.setDispatchSummary?.(fieldDispatches.hudSummary());
    },
    onShieldDrain: (amount) => {
      if (gear) gear.shield = Math.max(1, gear.shield - amount);
    },
    onWaypointRestore: (prev) => {
      if (codex.pinnedWaypoint === 'dispatch') codex.pinnedWaypoint = prev ?? null;
      refreshProgress();
    },
    onComplete: (done) => {
      comms?.say(done.radioLine, { who: 'PIP-1 · DISPATCH', kind: 'pip', now: true, pitch: 1.12 });
      ui?.setDispatchSummary?.(null);
      refreshProgress();
    },
    onFail: (fail) => {
      comms?.say(fail.radioLine, { who: 'PIP-1 · DISPATCH', kind: 'pip', pitch: 0.96 });
      ui?.showToast('FIELD DISPATCH ENDED', fail.reason, 'amber');
      ui?.setDispatchSummary?.(null);
      refreshProgress();
    },
  });

  dynamicScore = new DynamicScore(sound);
  combatFlow = new CombatFlow({
    onRankChange: ({ to, up, score }) => {
      if (up) {
        codex.recordStylePeak(to.id, score);
        sound?.play(to.id === 'SSS' ? 'styleMax' : 'styleRankUp', { gain: 0.84, pitch: 0.94 + STYLE_RANKS.indexOf(to) * 0.05 });
        if (to.id === 'S' || to.id === 'SS' || to.id === 'SSS') {
          ui.showStyle(`STYLE RANK ${to.id}`, `${to.title} · ${Math.round((to.dmgMul - 1) * 100)}% DMG · ${to.xpMul}× XP`, 'amber');
        }
      }
    },
    onLastStandEnter: ({ duration }) => {
      sound?.play('lastStandEnter', { gain: 0.95 });
      gamepad?.rumble(0.85, 0.95, 280);
      shake = Math.max(shake, 0.28);
      ui.showStyle('LAST STAND!', `ELIMINATE A HOSTILE IN ${duration.toFixed(1)}s FOR SECOND WIND`, 'crimson');
    },
    onSecondWind: () => {
      codex.recordSecondWind();
      grantMasteryXp?.(codex, 65);
      impactPulse = Math.max(impactPulse, 1.0);
      screenFlash = Math.max(screenFlash, 0.55);
      shake = Math.max(shake, 0.24);
      gamepad?.rumble(0.65, 0.85, 240);
      refreshProgress();
    },
    onBleedout: () => {
      gear?.finishRecall?.();
    },
  });

  crucibleRunner = new CrucibleRunner({
    onWaveStart: (spec, mods) => {
      sound?.play('crucibleHorn', { gain: 0.92, pitch: spec.bossWave ? 0.88 : 1.0 });
      if (gear) {
        gear.crucibleMods = mods;
        gear.refresh();
      }
      if (encounters && crucibleArena) {
        const roster = [];
        for (let i = 0; i < spec.raiders; i++) {
          roster.push(i === 0 && spec.bossWave ? 'goliath' : i % 3 === 1 ? 'vanguard' : 'jackal');
        }
        encounters.spawnOperationWave(crucibleArena.center, {
          roster,
          eliteIndices: spec.wave >= 2 ? [0, Math.min(2, roster.length - 1)] : [],
          affinities: ['solar', 'cryo', 'void'],
          bossIndex: spec.bossWave ? 0 : -1,
          bossName: spec.bossWave ? spec.title : null,
          bossHpMul: spec.bossWave ? 1.85 : 1,
          difficultyMod: { hp: spec.hpMul, damage: spec.dmgMul, fireRate: 1 + (spec.wave - 1) * 0.05 },
          spread: 14,
        });
      }
      ui.showStyle(`CRUCIBLE WAVE ${spec.wave}`, spec.bossWave ? `${spec.title} · BOSS` : `${spec.raiders} HOSTILES INBOUND`, spec.bossWave ? 'crimson' : 'amber');
      ui.setCrucible?.(crucibleRunner.state());
    },
    onWaveClear: ({ wave }) => {
      combatFlow?.addAction?.('crucibleWave', { label: `WAVE ${wave} CLEARED` });
      sound?.play('crucibleWaveClear', { gain: 0.92 });
      impactPulse = Math.max(impactPulse, 0.72);
      ui.showStyle(`WAVE ${wave} CLEARED`, 'CHOOSE 1 OF 3 CRUCIBLE AUGMENTS OR EXTRACT', 'cyan');
      ui.setCrucible?.(crucibleRunner.state());
    },
    onExtract: ({ wavesCleared, reward }) => {
      if (gear) {
        gear.crucibleMods = null;
        gear.refresh();
      }
      encounters?.clearOperationWave?.();
      if (wavesCleared > 0) {
        codex.recordCrucibleRun(wavesCleared);
        if (pack && reward) {
          if (reward.sungold) { pack.add('sungold', reward.sungold); kitHud?.gain?.('sungold', reward.sungold); }
          if (reward.beryl) { pack.add('beryl', reward.beryl); kitHud?.gain?.('beryl', reward.beryl); }
          if (reward.quartz) { pack.add('quartz', reward.quartz); kitHud?.gain?.('quartz', reward.quartz); }
          if (reward.core) { pack.add('core', reward.core); kitHud?.gain?.('core', reward.core); }
        }
        if (reward?.masteryXp) grantMasteryXp?.(codex, reward.masteryXp);
        if (reward?.anointmentRarity) {
          const rolled = rollAnointment?.(Date.now(), { guaranteeMinRarity: reward.anointmentRarity });
          if (rolled) grantAnointment?.(codex, codex.armory?.equipped || 'rook', rolled);
        }
        trophies?.sync(codex);
        sound?.play('crucibleVictory', { gain: 0.94 });
        ui.showToast(
          `CRUCIBLE EXTRACTED · ${wavesCleared} WAVES`,
          `+${reward.sungold} Sungold · +${reward.core} Core · +${reward.masteryXp} Mastery XP`,
          'amber',
        );
        refreshProgress();
      }
      ui.setCrucible?.(null);
    },
    onFail: () => {
      encounters?.clearOperationWave?.();
      ui.setCrucible?.(null);
    },
  });

  quickWheel = new TacticalQuickWheel(ui.$('quickWheel'), {
    getSubtitles: () => ({
      'loadout-1': codex?.loadouts?.['1']?.name || 'Slot 1',
      'loadout-2': codex?.loadouts?.['2']?.name || 'Slot 2',
      'loadout-3': codex?.loadouts?.['3']?.name || 'Slot 3',
      ordnance: (codex?.ordnance?.equipped || 'frag').toUpperCase(),
      skill: ACTION_SKILLS?.[codex?.actionSkill || 'supernova']?.shortName || 'SUPERNOVA',
      wingman: (codex?.wingmanMode || 'overwatch').toUpperCase(),
      speeder: inOpen() ? 'Summon Zephyr-9' : 'Outdoors Only',
      companion: codex?.companion?.bonded ? (codex.companion.summoned ? 'Pet Glimmer' : 'Call Glimmer') : 'Bond Glimmer',
    }),
    onToggle: (open) => {
      sound?.play(open ? 'wheelOpen' : 'wheelSelect', { gain: 0.65 });
      if (open && document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
    },
    onSelect: (slice) => {
      sound?.play('wheelSelect', { gain: 0.78 });
      if (slice.id.startsWith('loadout-')) {
        const slot = slice.id.slice('loadout-'.length);
        const res = applyLoadout?.(codex, pack, slot);
        if (res?.ok) {
          wingman?.setMode(codex.wingmanMode || 'overwatch');
          actionSkills?.select(codex.actionSkill || 'supernova');
          syncSkills();
          ui.showStyle('LOADOUT SWAPPED', (res.preset?.name || `SLOT ${slot}`).toUpperCase(), 'cyan');
          refreshProgress();
        } else {
          ui.flash(`Save a preset into Loadout Slot ${slot} in Field Pack → Armory first`);
        }
      } else if (slice.id === 'ordnance') {
        gear?.cycleOrdnance?.(1);
      } else if (slice.id === 'skill') {
        const cur = codex?.actionSkill || 'supernova';
        const idx = ACTION_SKILL_IDS.indexOf(cur);
        const nextId = ACTION_SKILL_IDS[(idx + 1) % ACTION_SKILL_IDS.length];
        codex.setActionSkill?.(nextId);
        const spec = actionSkills?.select(nextId);
        ui.showStyle('ACTION SKILL', spec?.name || nextId.toUpperCase(), 'amber');
        refreshProgress();
      } else if (slice.id === 'wingman') {
        const modes = ['overwatch', 'aegis', 'tractor', 'echo', 'standby'];
        const cur = codex?.wingmanMode || 'overwatch';
        const nextMode = modes[(modes.indexOf(cur) + 1) % modes.length];
        codex.setWingmanMode?.(nextMode);
        wingman?.setMode(nextMode);
        ui.showStyle('PIP-1 PROTOCOL', nextMode.toUpperCase(), 'cyan');
        refreshProgress();
      } else if (slice.id === 'speeder') {
        summonSpeeder();
      } else if (slice.id === 'companion') {
        if (codex?.companion?.bonded && codex.companion.summoned) ui.handlers?.onPetCompanion?.();
        else ui.handlers?.onToggleCompanion?.();
      }
    },
  });

  operationRunner = new OperationRunner({
    onEvent: (ev, data) => {
      if (ev === 'stageStart') {
        if (encounters) {
          encounters.suppressAutoRaids = true;
          encounters.clearOperationWave();
        }
        operationArena?.configureStage({ anchor: data.anchor, stage: data.stage, difficulty: data.difficulty });
        if (data.wave && encounters) {
          encounters.spawnOperationWave(data.anchor, { ...data.wave, difficultyMod: data.difficulty });
        }
        comms?.chapter?.(
          `${data.op.shortTitle} · ${data.difficulty.label.toUpperCase()}`,
          `Stage ${data.stageIndex + 1}/${data.stageCount} · ${data.stage.title}`,
          data.stage.objective,
        );
        sound?.play('dropPodImpact', { gain: 0.72 });
        ui?.showStyle(
          data.isRetry ? `CHECKPOINT RETRY · S${data.stageIndex + 1}` : `STAGE ${data.stageIndex + 1}/${data.stageCount}`,
          data.stage.title.toUpperCase(),
          'cyan',
        );
        refreshOperationsUi();
      } else if (ev === 'spawnWave') {
        if (data.wave && encounters) {
          encounters.spawnOperationWave(data.anchor, { ...data.wave, difficultyMod: data.difficulty });
        }
        sound?.play('dropPodImpact', { gain: 0.85 });
        ui?.showStyle('REINFORCEMENTS', `WAVE ${data.waveIndex + 1} INBOUND`, 'amber');
      } else if (ev === 'relayHop') {
        operationArena?.repositionBeacon(data.anchor);
        if (data.wave && encounters) {
          encounters.spawnOperationWave(data.anchor, { ...data.wave, difficultyMod: data.difficulty });
        }
        sound?.play('choirGate', { gain: 0.85 });
        ui?.showStyle('BEACON RELAY HOP', `HOP ${data.hopIndex + 1}/${data.hopCount} · MOVE TO NEW PERIMETER`, 'cyan');
      } else if (ev === 'targetDestroyed') {
        shake = Math.max(shake, 0.22);
        screenFlash = Math.max(screenFlash, 0.34);
        sound?.play('barrelBlast', { gain: 0.9 });
        ui?.showStyle(`${data.stage.targetLabel} DESTROYED`, `${data.destroyed}/${data.total}`, 'amber');
      } else if (ev === 'stageClear') {
        encounters?.clearOperationWave();
        operationArena?.clearProps();
        sound?.play('vaultCleared', { gain: 0.88 });
        ui?.showStyle(`STAGE ${data.stageIndex + 1} CLEAR`, `NEXT: ${data.nextStage.title.toUpperCase()}`, 'cyan');
      } else if (ev === 'playerDown') {
        encounters?.clearOperationWave();
        operationArena?.clearProps();
        sound?.play('overheat', { gain: 0.9 });
        ui?.showOpDownModal({
          opTitle: data.op.title,
          stageNumber: data.stageIndex + 1,
          stageTitle: data.stage.title,
          difficultyLabel: data.difficulty.label,
        });
        refreshOperationsUi();
      } else if (ev === 'completed') {
        encounters?.clearOperationWave();
        if (encounters) encounters.suppressAutoRaids = false;
        operationArena?.reset();
        if (controls) controls.gravityMul = 1;
        if (gear) gear.opMutators = null;
        if (weather) weather.setMode(settings.weather);
        const r = data.result;
        const sg = pack?.add?.('sungold', r.rewards.sungold) ?? 0;
        const cr = pack?.add?.('core', r.rewards.core) ?? 0;
        if (sg) kitHud?.gain?.('sungold', sg);
        if (cr) kitHud?.gain?.('core', cr);
        codex?.recordOperationClear(data.op.id, data.difficulty.id, r.medal, r.elapsedSec, r.mutators);
        if (grantRelic?.(codex, (r.mutators?.length || 0) >= 2 ? 'choir_crown' : 'solaris_crown')) {
          sound?.play('relicDrop', { gain: 0.9 });
        }
        sound?.play('vaultCleared', { gain: 0.98 });
        screenFlash = Math.max(screenFlash, 0.42);
        gamepad?.rumble(0.55, 0.85, 220);
        const timeStr = formatOperationTime(r.elapsedSec);
        const bonusNote = r.noDownBonus ? ' · No-Down Bonus' : ` · ${r.downs} Down${r.downs === 1 ? '' : 's'}`;
        const mutNote = r.mutators?.length ? ` · ${r.mutators.length} Mutators (${r.mutatorMul}×)` : '';
        ui?.showToast(
          `${data.op.title.toUpperCase()} · ${r.medalLabel.toUpperCase()} MEDAL`,
          `${data.difficulty.label}${mutNote} cleared in ${timeStr}${bonusNote} · +${r.rewards.sungold} Sungold, +${r.rewards.core} Cores`,
          r.medal === 'gold' ? 'amber' : 'cyan',
        );
        ui?.showStyle(`${r.medalLabel.toUpperCase()} MEDAL`, `${data.op.shortTitle} · ${timeStr}`, r.medal === 'gold' ? 'amber' : 'cyan');
        refreshProgress();
        refreshOperationsUi();
      } else if (ev === 'aborted') {
        encounters?.clearOperationWave();
        if (encounters) encounters.suppressAutoRaids = false;
        operationArena?.reset();
        if (controls) controls.gravityMul = 1;
        if (gear) gear.opMutators = null;
        if (weather) weather.setMode(settings.weather);
        ui?.hideOpDownModal?.();
        ui?.showToast('OPERATION ABORTED', 'Returned cleanly to Serath free-roam.', 'amber');
        refreshOperationsUi();
      }
    },
  });

  progress(0.72, 'Inking the outlines…');
  await nextFrame();
  if (faulted) return;
  post = new ToonPost(renderer, scene, camera, {
    samples: params.get('nomsaa') === '1' ? 0 : 4,
    stencil: params.get('depth') === '24',
    outlineFar: SURFACE_OUTLINE_FAR,
  });

  progress(0.84, 'Tuning the acoustics…');
  await nextFrame();
  if (faulted) return;

  const hw = ROOM.W / 2, hd = ROOM.D / 2;
  controls = new Controls(camera, canvas, {
    allowed: [
      ...room.outdoor.allowed.map((r) => ({ ...r, indoor: true })),
      { x: PAD.x, z: PAD.z, r: PAD.r - 0.3, y: PAD.top, zone: 'outdoors', surface: 'pad' },
      { x0: -hw + 0.45, x1: hw - 0.45, z0: -hd + 0.45, z1: hd - 0.45, y: 0, indoor: true, zone: 'bay', surface: 'deck' },
      { x0: HALL.x0 - 0.8, x1: -hw + 0.9, z0: HALL.z0 + 0.4, z1: HALL.z1 - 0.4, y: 0, indoor: true, zone: 'hallway', surface: 'deck' },
      { ...pod.allowed, y: 0, indoor: true, zone: 'pod', surface: 'deck' },
      { x0: -73, x1: 41, z0: -45, z1: 29, y: -2.75, zone: 'outdoors', surface: 'dust' },
    ],
    obstacles: [...room.obstacles, ...crew.obstacles, ...pod.obstacles, ...room.outdoor.obstacles, ...stationExterior(hw, hd)],
    start: { pos: new THREE.Vector3(0, 0, 5.5), yaw: 0, pitch: 0 },
    gaze: { pos: new THREE.Vector3(0, 0, -5.4), yaw: 0, pitch: 0.02 },
    cinematic: CINEMATIC,
    spaceAt: SPACE_AT,
    outsideCenter: _orbitCenterFallback,
  });
  comms = new Comms({
    voice: speak,
    instant: matchMedia('(prefers-reduced-motion: reduce)').matches,
    onCaptionChange: () => ui?.notifications?.syncCommsState(),
  });
  ui.attachComms(comms);
  pip = new Companion({ life: null, comms, met: () => codex.milestones.has('drone'), codex });
  intro = new Intro({
    controls, camera, vault: null, life: null, comms, pip, wake: post.uniforms.uWake.value,
    on: {
      cue: (name, opts) => sound.play(name, opts),
      input: () => (gamepad.active ? 'pad' : isTouch ? 'touch' : controls.locked ? 'mouse' : 'drag'),
      fade: startFade,
      done: arriveInBay,
    },
  });
  dawn = new Dawn({
    controls, finale: null,
    on: { fade: startFade, open: watchDawn, done: () => { if (dawn.summary) summaryIn = 0.7; } },
  });
  controls.onTap = tap;
  controls.onStateChange = () => {
    ui.setHint(hintText());
    ui.setMode(controls.mode);
  };
  controls.onJoystick = (...args) => ui.joystickEvent(...args);
  controls.onStep = (surface, kind, opts) => {
    sound.playFootstep(surface, kind, opts);
    if (kind === 'land' && opts.obstacle?.fungal) {
      biomes?.pulseCap(opts.obstacle, controls.pos, clamp(opts.impact / 13, 0.3, 1));
      gamepad?.rumble(0.22, 0.32, 90);
      if (codex.recordRoost(opts.obstacle.roost)) {
        controls.jetFuel = 1;
        const n = codex.roosts.size;
        sound.play('milestone', { gain: n === 3 ? 0.86 : 0.51, pitch: 0.78 + n * 0.13 });
        if (n === 3) {
          ui.showToast('WARM WINGS · FLIGHT RECORDER', '−20% blaster heat in flight · “I woke to eleven grams of hot feet on my face.” Read Warm wings in the Codex archive.', 'amber');
        } else {
          ui.showToast('WARM WINGS · ' + n + '/3', n === 1 ? 'Jet refilled · “That’s where she slept on her first night.” Land on the other two amber rings.' : 'Jet refilled · “A whole week to make that jump.” Find the last amber ring.', 'amber');
        }
      }
    }
  };

  wildlife = [];
  flightObstacles = [];
  // Rover and Shuttle physics controllers load lazily in ensureExterior() while
  // roverParts and ship remain mounted at boot for the Observation Bay vista.

  kitHud = new KitHud(pack, {
    vent: ventTool,
    select: selectTool,
    visorPulse: ({ critical } = {}) => sound?.playVisorPulse?.({ critical }),
    pack: () => ui.togglePack(true),
    openBuildMode: () => { ui.togglePack(false); toggleBuildMode(true); },
    wingmanMode: (mode) => {
      const spec = wingman?.setMode(mode);
      sound.play('chime', { gain: 0.55, pitch: 1.15 });
      ui.showStyle('PIP-1 WINGMAN', spec?.name || mode.toUpperCase(), 'cyan');
    },
    actionSkill: () => triggerActionSkill(),
    actionSkillSelect: (id) => {
      const spec = actionSkills?.select(id);
      sound.play('chime', { gain: 0.6, pitch: 1.22 });
      ui.showStyle('ACTION SKILL', spec?.name || id.toUpperCase(), 'amber');
    },
    loadoutChanged: (action, info) => {
      wingman?.setMode(codex.wingmanMode || 'overwatch');
      actionSkills?.select(codex.actionSkill || 'supernova');
      syncSkills();
      sound.play('loadoutSwap', { gain: 0.86, pitch: action === 'save' ? 0.92 : 1.08 });
      gamepad?.rumble(0.22, 0.42, 90);
      ui.showStyle(
        action === 'save' ? 'LOADOUT SAVED' : 'LOADOUT EQUIPPED',
        (info?.name || 'EXO-SUIT PRESET').toUpperCase(),
        'cyan',
      );
    },
    build: (id) => {
      if (!pack.build(id)) return;
      refreshProgress();
      sound.play('craft', { gain: 0.9 });
      if (Object.keys(UPGRADES).every((u) => pack.built(u))) codex.unlockMilestone('tinkerer');
    },
    fabricated: () => {
      sound.play('craft', { gain: 0.8 });
      gamepad?.rumble(0.2, 0.4, 110);
    },
    trackLocker: (id) => {
      codex.pinnedWaypoint = `gear:${id}`;
      ui.togglePack(false);
      ui.flash(`${GEAR[id].name} locker marked`);
      refreshProgress();
    },
    deployState: () => {
      baseBuild?.syncFromStorage?.();
      const items = baseBuild?.items ?? [];
      const maxItems = baseBuild?.maxItems ?? 48;
      const playerPos = surveyPosition() ?? null;
      const systemId = galaxyMap?.currentSystemId || 'solis-iv';
      if (!inOpen() || camera.position.y >= SPACE_AT || deepSpace?.active) {
        return {
          canDeploy: false,
          reason: 'surface',
          reasonLabel: 'Surface only',
          reasonDetail: 'Step outside onto Serath’s surface to deploy field tech.',
          items,
          maxItems,
          playerPos,
          systemId,
        };
      }
      if (controls.mode !== 'walk') {
        const sitting = controls.mode === 'sit';
        return {
          canDeploy: false,
          reason: 'vehicle',
          reasonLabel: sitting ? 'On foot only' : 'Exit vehicle',
          reasonDetail: sitting
            ? 'Stand up to deploy field tech on foot.'
            : 'Exit your vehicle to deploy field tech on foot.',
          items,
          maxItems,
          playerPos,
          systemId,
        };
      }
      return { canDeploy: true, reason: null, reasonLabel: null, reasonDetail: null, items, maxItems, playerPos, systemId };
    },
    loadDeploy: () => {
      if (baseBuild) return;
      ensureBaseBuild().then(() => { kitHud?.view?.draw?.(); }).catch(() => {});
    },
    dismantle: (id) => {
      if (!baseBuild) return;
      const res = baseBuild.dismantle(id, pack);
      if (!res?.item) return;
      sound.play('buildScrap', { gain: 0.62 });
      const refunded = Object.entries(res.refund || {}).map(([it, n]) => `+${n} ${ITEMS[it]?.name ?? it}`).join(', ');
      kitHud.showPackNotice(
        `Dismantled ${TECH_RECIPES[res.item.kind]?.name ?? 'device'}${refunded ? ` (refunded ${refunded})` : ''}.`,
        'info',
      );
      refreshProgress();
    },
    deploy: (kind, opts = {}) => {
      const deployBlockMessage = () => {
        if (!inOpen() || camera.position.y >= SPACE_AT || deepSpace?.active) {
          return 'Step outside onto Serath’s surface to deploy field tech.';
        }
        if (controls.mode !== 'walk') {
          return controls.mode === 'sit'
            ? 'Stand up to deploy field tech on foot.'
            : 'Exit your vehicle to deploy field tech on foot.';
        }
        return null;
      };
      const initialBlock = deployBlockMessage();
      if (initialBlock) {
        kitHud.showPackNotice(initialBlock, 'warn');
        return;
      }
      const startGen = expeditionGen;
      const runDeploy = (bb) => {
        if (!bb || isStaleExpeditionAction(startGen) || fade) return;
        const delayedBlock = deployBlockMessage();
        if (delayedBlock) {
          kitHud.showPackNotice(delayedBlock, 'warn');
          return;
        }
        bb.syncFromStorage();
        const fwd = new THREE.Vector3();
        camera.getWorldDirection(fwd);
        fwd.y = 0;
        if (fwd.lengthSq() < 0.01) fwd.set(0, 0, -1);
        fwd.normalize();
        const onMesaSummit = Number.isFinite(outside.mesaTop(controls.pos.x, controls.pos.z));
        const at = controls.pos.clone().addScaledVector(fwd, 4.2);
        if (onMesaSummit) {
          at.copy(controls.pos);
        } else if (Number.isFinite(outside.mesaTop(at.x, at.z)) || !controls.free(at.x, at.z, 2)) {
          kitHud.showPackNotice('Placement spot ahead is blocked. Move to open ground and try again.', 'warn');
          return;
        }
        if (bb.items.length >= bb.maxItems) {
          if (!opts.replaceOldest) {
            if (!kitHud.promptDeployReplace(kind, { stale: true })) {
              kitHud.showPackNotice(`All ${bb.maxItems} field tech slots are in use. Dismantle a device or confirm replacing the oldest one.`, 'warn');
            }
            return;
          }
          if (opts.expectedOldestId != null && bb.items[0]?.id !== opts.expectedOldestId) {
            kitHud.promptDeployReplace(kind, { stale: true });
            return;
          }
        }
        pack.codex?.syncFromStorage?.();
        if (!bb.canAfford(kind, pack)) {
          kitHud.showPackNotice('Not enough resources to deploy that.', 'warn');
          return;
        }
        const placed = bb.deploy(kind, at, pack, {
          replaceOldest: Boolean(opts.replaceOldest),
          expectedOldestId: opts.expectedOldestId ?? null,
        });
        if (!placed) {
          if (bb.items.length >= bb.maxItems) {
            kitHud.promptDeployReplace(kind, { stale: true });
          } else {
            kitHud.showPackNotice('Could not deploy field tech right now.', 'warn');
          }
          return;
        }
        sound.play('craft', { gain: 0.95, pitch: 1.08 });
        bountyBoard?.record('baseDeploy', 1);
        gamepad?.rumble(0.45, 0.65, 160);
        ui.togglePack(false);
        ui.showStyle('TECH DEPLOYED', `${kind.toUpperCase()} · PERSISTS`, 'cyan');
        refreshProgress();
      };
      const task = actionLock.run('kit:deploy', () => {
        if (baseBuild) {
          runDeploy(baseBuild);
          return;
        }
        return ensureBaseBuild().then(runDeploy);
      });
      if (!task) return null;
      return task.catch((err) => {
        console.warn('Base build module load failed:', err);
        if (!isStaleExpeditionAction(startGen)) {
          kitHud.showPackNotice('Could not load field tech module. Try again.', 'error');
        }
      });
    },
    drop: (item, n) => {
      const result = pack.dropWithUndo(item, n);
      if (result.dropped > 0) sound.play('mineChip', { gain: 0.4, pitch: 0.6 });
      return result;
    },
    undoDrop: (item, n, tx) => {
      const res = pack.restoreDrop(item, n, tx);
      if (res.restored > 0) sound.play('mineChip', { gain: 0.45, pitch: 1.05 });
      return res;
    },
  });
  pack.onChange = refreshSuit; // until Gear mounts and takes over
  applyShipClass(settings.shipClass, { notify: false, load: false });
  playerRig = new PlayerRig(scene, { toon, preset: settings.suitTheme });
  controls.onExo = (ev, data) => {
    if (ev === 'dash') {
      if (gear?.recoverDashFuel(data.airborne) && !data.echo) ui.showStyle('RAMJET', 'FUEL RECOVERED', 'cyan');
      exoFx?.triggerDash(data.pos, data.dirX, data.dirZ);
      if (data.echo) {
        exoFx?.triggerSlam(data.pos, 0.7);
        const gain = Math.min(2, 5 - controls.parkourFlow);
        ui.showStyle('ECHO DASH', gain > 0 ? `+${gain} FLOW` : 'MAX FLOW', 'cyan');
      }
      if ((gear?.cyberMods?.kerenzikovSec || 0) > 0 && (data.airborne || controls.adsActive)) {
        reflexT = Math.max(reflexT, gear.cyberMods.kerenzikovSec);
        singularityFx = Math.max(singularityFx, 0.65);
        sound.play('kerenzikov', { gain: 0.85 });
        ui.showStyle('KERENZIKOV', 'REFLEX DILATION · +25% CRIT', 'cyan');
      }
      if ((gear?.cyberMods?.camoSec || 0) > 0) {
        gear.camoTimer = gear.cyberMods.camoSec;
        sound.play('phaseCloak', { gain: 0.75 });
        ui.showStyle('PHASE CLOAK', '+45% SHIELD REGEN · STEALTH', 'cyan');
      }
      sound.play('exoDash', { gain: 0.72, pitch: data.airborne ? 1.12 : 1 });
      gamepad?.rumble(0.28, 0.55, 95);
    } else if (ev === 'doubleJump') {
      exoFx?.triggerDoubleJump(data.pos);
      sound.play('doubleJump', { gain: 0.78 });
      gamepad?.rumble(0.28, 0.48, 95);
      ui.showStyle('AIR KICK', 'THRUSTER DOUBLE-JUMP', 'cyan');
    } else if (ev === 'evaSurge') {
      sound.play('evaSurge', { gain: 0.82 });
      gamepad?.rumble(0.32, 0.52, 110);
      ui.showStyle('RCS SURGE', 'EVA THRUSTER BURST', 'cyan');
    } else if (ev === 'evaReel') {
      sound.play('evaReel', { gain: 0.7 });
      gamepad?.rumble(0.18, 0.3, 75);
    } else if (ev === 'slideStart') {
      sound.play('exoSlide', { gain: 0.58 });
      gamepad?.rumble(0.22, 0.35, 90);
      if (!slideJumpHinted) {
        const jump = gamepad?.active ? padPromptKey('Space', gamepad.profile) : isTouch ? 'JUMP' : 'SPACE';
        ui.showStyle('SLIDE', `${jump} TO LEAP · BUILD FLOW`, 'cyan');
        slideJumpHinted = true;
      }
    } else if (ev === 'slideJump') {
      exoFx?.triggerDash(data.pos, controls.slideDirX, controls.slideDirZ);
      sound.play('exoSlideJump', { gain: 0.75 });
      gamepad?.rumble(0.32, 0.5, 100);
      ui.showStyle('SLIDE JUMP', '+MOMENTUM', 'cyan');
    } else if (ev === 'slamStart') {
      sound.play('exoSlamStart', { gain: 0.7 });
      gamepad?.rumble(0.3, 0.25, 80);
    } else if (ev === 'mantle') {
      exoFx?.triggerWallSpark(data.pos, 1);
      sound.play(data.vault ? 'parkourVault' : 'parkourMantle', { gain: 0.72 });
      gamepad?.rumble(0.24, 0.35, 85);
      ui.showStyle(data.vault ? 'VAULT' : 'MANTLE', '+FLOW', 'cyan');
    } else if (ev === 'wallRunStart') {
      exoFx?.triggerWallSpark(data.pos, data.side);
      sound.play('wallRunStep', { gain: 0.65, pitch: 1.05 });
      gamepad?.rumble(0.2, 0.35, 70);
    } else if (ev === 'wallStep') {
      exoFx?.triggerWallSpark(data.pos, data.side);
      sound.play('wallRunStep', { gain: 0.45, pitch: 0.94 + Math.random() * 0.16 });
    } else if (ev === 'wallKick') {
      exoFx?.triggerDash(data.pos, -Math.sin(controls.yaw), -Math.cos(controls.yaw));
      sound.play('wallKick', { gain: 0.8 });
      gamepad?.rumble(0.36, 0.55, 110);
      ui.showStyle('WALL-KICK', '+AERIAL FLOW', 'cyan');
    } else if (ev === 'flow' && data.previous < 5 && data.flow === 5) {
      ui.showStyle('FLOW ×5', 'MAX SPEED · +40% CRIT · +25 RAM', 'amber');
    } else if (ev === 'flowMax') {
      breachDeck?.addRam(25);
      actionSkills?.addCharge(12);
      bountyBoard?.record('flow', 1);
      sound.play('flowOverdrive', { gain: 0.78 });
      screenFlash = Math.max(screenFlash, 0.22);
      gamepad?.rumble(0.38, 0.65, 130);
    } else if (ev === 'flow' && data.previous < 3 && data.flow >= 3) {
      actionSkills?.addCharge(8);
      bountyBoard?.record('flow', 1);
      ui.showStyle(`FLOW ×${data.flow}`, 'FASTER COOLING · +SPEED · +CRIT', 'cyan');
    } else if (ev === 'slamLand') {
      exoFx?.triggerSlam(data.pos, data.power);
      shake = Math.max(shake, 0.24 * Math.min(1.5, data.power));
      screenFlash = Math.max(screenFlash, 0.45 * Math.min(1.2, data.power));
      sound.play('exoSlam', { gain: 0.92 });
      gamepad?.rumble(Math.min(1, 0.65 * data.power), Math.min(1, 0.85 * data.power), 220);
      const res = gear?.kineticSlam(data.pos, data.power);
      if (res && (res.wardensHit > 0 || res.depositsHit > 0)) {
        if (res.wardensHit > 0) gear.shield = Math.min(gear.shieldMax, gear.shield + 12 * res.wardensHit);
        ui.showStyle('KINETIC SLAM', res.wardensHit > 0 ? `${res.wardensHit} HIT · +SHIELD` : `${res.depositsHit} SHATTERED`, 'amber');
        refreshProgress();
      }
    }
  };
  controls.onWheel = (dir) => { if (!gear?.scrollFrames?.(dir)) cycleTool(dir); };
  bindFireButton();

  document.getElementById('buildPrevBtn')?.addEventListener('click', () => buildMode?.cycle(-1));
  document.getElementById('buildNextBtn')?.addEventListener('click', () => buildMode?.cycle(1));
  document.getElementById('buildRotBtn')?.addEventListener('click', () => buildMode?.rotate());
  document.getElementById('buildPlaceBtn')?.addEventListener('click', () => buildMode?.place(pack));
  document.getElementById('buildScrapBtn')?.addEventListener('click', () => buildMode?.scrapAimed(pack));
  document.getElementById('buildExitBtn')?.addEventListener('click', () => toggleBuildMode(false));
  canvas.addEventListener('mousedown', (e) => {
    if (!buildMode?.active) return;
    if (e.button === 0) { buildMode.place(pack); }
    else if (e.button === 2) { buildMode.scrapAimed(pack); }
  });
  canvas.addEventListener('mousedown', (e) => {
    if (e.button === 1 && controls?.mode === 'walk' && inOpen() && !buildMode?.active && gear) {
      e.preventDefault();
      gear.throwGrenade?.();
    }
  });
  baseBuild?.setObstacles?.(controls.obstacles, () => { controls._obstacleIndex = null; });
  registerWorldInteractables();
  buildRouter();

  if (gamepad) {
    gamepad.controls = controls;
    gamepad.ui = ui;
    if (gamepad.connected) ui.updatePadProfileUI(gamepad.profile);
    if (gamepad.active) {
      ui.padPrompts = true;
      ui.refreshWording();
      kitHud?.refreshWording({ padPrompts: true, padProfile: gamepad.profile });
    }
  }

  // Esc pauses. With the mouse captured the browser swallows Esc and only
  // releases the pointer, so losing the capture pauses too.
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || e.repeat || faulted || contextLost || !menu || menu.titleOpen) return;
    if (skyRun?.inStation && skyRun.mode !== 'title') return;
    // Closing Pause with Esc must not request pointer lock: Esc is also the
    // browser's own pointer-lock exit key, so requesting lock here races with
    // Chromium dropping lock and firing pointerlockchange -> setPaused(true).
    if (menu.pauseOpen) {
      if (menu.closeControls()) { e.preventDefault(); return; }
      setPaused(false, { lock: false });
      return;
    }
    if (ui.hasOpenModal() || fade) return;
    if (ui.photoMode) { e.preventDefault(); ui.togglePhotoMode(false); return; }
    if (buildMode?.active) { e.preventDefault(); toggleBuildMode(false); return; }
    if (controls.mode === 'outside') return;
    setPaused(true);
  }, true);
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (wasLocked && !locked && !gamepad?.active && stage === 'running' && !fade && !ui.hasOpenModal() && ui.panel.hidden && !skyRun?.inStation
      && (controls.mode === 'walk' || controls.mode === 'sit' || controls.mode === 'eva' || controls.mode === 'fly' || controls.mode === 'ride')) {
      if (ui.photoMode) ui.togglePhotoMode(false);
      else setPaused(true);
    }
    wasLocked = locked;
  });
  document.getElementById('pauseBtn')?.addEventListener('click', () => {
    if (ui.hasOpenModal() || fade) return;
    setPaused(true);
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'BracketRight' || e.code === 'BracketLeft') gear?.releaseFrame();
  });
  window.addEventListener('keydown', (e) => {
    if (faulted || contextLost) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || fade) return;
    if (skyRun?.inStation && skyRun.mode !== 'title') return;
    if (quickWheel?.open && !e.repeat) {
      if (quickWheel.handleKey(e.code)) {
        e.preventDefault();
        return;
      }
    }
    if (ui.hasOpenModal() || !ui.panel.hidden || e.defaultPrevented) return;
    if ((e.code === 'Digit8' || e.code === 'Backquote') && !e.repeat && !buildMode?.active && controls.mode === 'walk') {
      quickWheel?.toggle();
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyJ' && !e.repeat && !buildMode?.active && (controls.mode === 'walk' || controls.mode === 'drive') && inOpen()) {
      togglePhaseShift();
      return;
    }
    if (e.code === 'KeyB' && !e.repeat && controls.mode === 'fly' && !shuttle?.landed && (shuttle.space > 0.35 || deepSpace?.active)) {
      callFleetSupport();
      return;
    }
    if (crucibleRunner?.phase === 'augment' && /^Digit[123]$/.test(e.code) && !e.repeat && controls.mode === 'walk') {
      const idx = Number(e.code[5]) - 1;
      const aug = crucibleRunner.draft?.[idx];
      if (aug) {
        ui.handlers?.onCrucibleAugment?.(aug.id);
        e.preventDefault();
        return;
      }
    }
    if (combatFlow?.lastStand && e.code === 'KeyR' && !e.repeat) {
      combatFlow.surrenderLastStand();
      return;
    }
    // Enter skips the opening unless it is aimed at a button (Pause, Skip) that will take it.
    if (e.code === 'Enter' && !e.repeat && !keyBlockedByTarget(e.target, e.code)) intro.skip();
    if (buildMode?.active) {
      if (e.code === 'KeyR' && !e.repeat) { buildMode.rotate(); return; }
      if (e.code === 'KeyQ' && !e.repeat) { buildMode.cycle(-1); return; }
      if (e.code === 'KeyE' && !e.repeat) { buildMode.cycle(1); return; }
      if (e.code === 'KeyF' && !e.repeat) { buildMode.place(pack); return; }
      if (e.code === 'KeyX' && !e.repeat) { buildMode.scrapAimed(pack); return; }
    }
    if (e.code === 'KeyE' && !e.repeat) {
      if (intro.use()) return;
      if (controls.mode === 'sit') { controls.standUp(); return; }
      if (controls.mode === 'ride') { leapOff(); return; }
      if (interactables.active) { interactables.triggerActive(); return; }
      if (controls.mode === 'walk' && controls.adsActive && (visorScanner?.target?.isHostile || visorScanner?.target?.isBarrel)) {
        if (triggerVisorBreach(visorScanner.target)) return;
      }
      if (controls.mode === 'walk' && inOpen() && fieldDispatches?.active?.archetype === 'triage' && fieldDispatches.active.phase === 'choice') {
        if (fieldDispatches.chooseTriage('stabilize')) {
          sound.play('dispatchStabilize', { gain: 0.88 });
          ui.showStyle('STABILIZING RELIC', 'HARMONIC CHANNEL ACTIVE (2.5s)', 'cyan');
          return;
        }
      }
      if (controls.mode === 'walk' && inOpen() && baseBuild?.nearestTeleporter?.(controls.pos)) {
        const gate = baseBuild.nearestTeleporter(controls.pos);
        const allGates = baseBuild.items.filter((it) => it.kind === 'teleporter' && it.id !== gate.id);
        sound.play('teleporterWarp', { gain: 0.92 });
        phaseFx = Math.max(phaseFx, 1.0);
        screenFlash = Math.max(screenFlash, 0.36);
        if (allGates.length > 0) {
          const dest = allGates[0];
          const gy = outside?.field?.height?.(dest.pos.x, dest.pos.z) ?? groundHeight(dest.pos.x, dest.pos.z);
          controls.teleport(new THREE.Vector3(dest.pos.x + 2.2, gy + 0.15, dest.pos.z), controls.yaw, 0);
          setRealm(controls.pos.y);
          ui.showStyle('HARMONIC WARP GATE', 'LINKED OUTPOST TELEPORT COMPLETE', 'cyan');
        } else {
          goTo('apron');
          ui.showStyle('HARMONIC WARP GATE', 'WARPED TO KESTREL APRON', 'cyan');
        }
        return;
      }
      if (controls.mode === 'walk' && inOpen() && baseBuild?.nearestSilo?.(controls.pos)) {
        const got = baseBuild.collectSilos(pack, { nearPos: controls.pos, maxDist: 6.5 });
        if (got.quartz > 0 || got.sungold > 0) {
          if (got.quartz > 0) kitHud?.gain?.('quartz', got.quartz);
          if (got.sungold > 0) kitHud?.gain?.('sungold', got.sungold);
          sound.play('siloCollect', { gain: 0.85 });
          ui.showStyle('RESOURCE SILO CLAIMED', `+${got.quartz} QUARTZ · +${got.sungold} SUNGOLD`, 'amber');
          refreshProgress();
          return;
        }
      }
      if (controls.mode === 'walk' && inOpen() && baseBuild?.nearestHab?.(controls.pos)) {
        if (gear) {
          gear.shield = gear.shieldMax;
          gear.heat = 0;
          gear.jammed = false;
        }
        controls.jetFuel = 1;
        controls.dashCharges = controls.dashMax ?? 2;
        breachDeck?.addRam(100);
        actionSkills?.addCharge(100);
        const siloGot = baseBuild.collectSilos(pack);
        if (siloGot.quartz > 0) kitHud?.gain?.('quartz', siloGot.quartz);
        if (siloGot.sungold > 0) kitHud?.gain?.('sungold', siloGot.sungold);
        sound.play('wingmanHeal', { gain: 0.85 });
        const extra = (siloGot.quartz || siloGot.sungold) ? ` · +${siloGot.quartz}Q/+${siloGot.sungold}G SILOS` : '';
        ui.showStyle('HAB FIELD TERMINAL', `SHIELD · FUEL · RAM · SKILL FULL${extra}`, 'cyan');
        if (siloGot.quartz || siloGot.sungold) refreshProgress();
        return;
      }
      if (controls.mode === 'walk' && inOpen() && glimmerCompanion?.isNearPlayer?.(controls.pos)) {
        codex.recordCompanionPet();
        glimmerCompanion.pet();
        sound.play('glimmerPet', { gain: 0.88 });
        gamepad?.rumble(0.24, 0.44, 120);
        ui.showStyle('HARMONIC LUCK', 'GLIMMER HAPPY · +25% YIELD · +15% SHIELD REGEN', 'amber');
        refreshProgress();
        return;
      }
      toggleVehicle('rover');
    }
    if (!buildMode?.active && controls.mode === 'walk' && gear?.pickFrameKey?.(e.code, e.repeat)) {
      e.preventDefault();
      return;
    }
    if (/^Digit[123]$/.test(e.code) && !e.repeat && controls.mode === 'walk') selectTool(TOOLS[e.code[5] - 1]);
    if (e.code === 'KeyR' && !e.repeat && controls.mode === 'walk') {
      if (inOpen() && fieldDispatches?.active?.archetype === 'triage' && fieldDispatches.active.phase === 'choice') {
        if (fieldDispatches.chooseTriage('dismantle')) {
          sound.play('dispatchJammer', { gain: 0.82 });
          ui.showStyle('DISMANTLING RELIC', 'SALVAGE EXTRACTION (0.8s)', 'amber');
          return;
        }
      }
      if (!gear?.thermalVent()) cycleTool();
    }
    if (e.code === 'KeyX' && !e.repeat && controls.mode === 'walk' && !buildMode?.active && gamepad?._held?.get(7) !== 'KeyX') {
      exoMelee();
    }
    if (e.code === 'KeyR' && !e.repeat && controls.mode === 'drive' && activeGroundVehicle()?.isSpeeder) {
      speeder?.ventCannons?.();
    }
    if (e.code === 'KeyR' && !e.repeat && controls.mode === 'fly' && !shuttle?.landed && spaceMiner?.weapon === 'beam') {
      spaceMiner.ventBeam();
    }
    if (e.code === 'KeyG' && !e.repeat) {
      if (e.shiftKey && controls.mode === 'walk' && inOpen() && gear) {
        gear.cycleOrdnance?.(1);
      } else if (starcatchTarget()) catchMeteor();
      else if (controls.mode === 'walk' && inOpen() && gear) gear.throwGrenade?.();
      else catchMeteor();
    }
    if (e.code === 'Digit5' && !e.repeat) toggleBuildMode();
    if (e.code === 'BracketRight' && !buildMode?.active && !e.repeat && controls.mode === 'walk') gear?.cycleFrame?.(1, gamepad?.active ? 'pad' : 'keys');
    if (e.code === 'BracketLeft' && !buildMode?.active && !e.repeat && controls.mode === 'walk') gear?.cycleFrame?.(-1, gamepad?.active ? 'pad' : 'keys');
    if (e.code === 'Digit6' && !e.repeat) summonSpeeder();
    if (e.code === 'Digit7' && !e.repeat) {
      if (controls.mode === 'fly' && !shuttle?.landed) triggerShipEmp();
      else triggerActionSkill();
      return;
    }
    if (e.code === 'KeyF' && !e.repeat) {
      if (controls.mode === 'eva') endEva();
      else if (controls.mode === 'ride') leapOff();
      else toggleVehicle('ship');
    }
    if (e.code === 'KeyQ' && !e.repeat) triggerRadarPulse();
    if (e.code === 'KeyL' && !e.repeat) {
      if (controls.mode === 'drive') {
        const veh = activeGroundVehicle();
        const on = veh.toggleHeadlights();
        sound.play('chime', { gain: 0.5, pitch: on ? 1.2 : 0.8 });
        ui.flash(`${veh.isSpeeder ? 'Speeder' : 'Rover'} headlights ${on ? 'ON' : 'OFF'}`);
      } else if (controls.mode === 'fly') {
        const on = shuttle.toggleSpotlight();
        sound.play('shutter', { gain: 0.35, pitch: on ? 1.1 : 0.88 });
        ui.flash(`${ship.spec.shortName} spotlight ${on ? 'ON' : 'OFF'}`);
      } else if (controls.mode === 'eva') {
        toggleHelmetLamp();
      }
    }
    if (e.code === 'KeyV' && controls.mode === 'fly' && !e.repeat) {
      shuttle.cockpit = !shuttle.cockpit;
      shuttle.cam.reset();
      sound.play('shutter', { gain: 0.35, pitch: shuttle.cockpit ? 1.08 : 0.92 });
      ui.flash(shuttle.cockpit ? `${ship.spec.shortName} Cockpit View` : `${ship.spec.shortName} Chase Cam`);
    }
    if (e.code === 'KeyC' && controls.mode === 'fly' && !shuttle.landed && !e.repeat && spaceMiner) {
      const w = spaceMiner.toggleWeapon();
      sound.play('toolReady', { gain: 0.42, pitch: w === 'beam' ? 1.12 : 0.94 });
      ui.showStyle(w === 'beam' ? 'PHASE MINING BEAM' : 'TWIN PULSE CANNON', w === 'beam' ? '+50% ORE YIELD · TRITIUM REFILL' : 'HIGH-RATE ORBITAL COMBAT', w === 'beam' ? 'amber' : 'cyan');
    }
    if (e.code === 'KeyV' && controls.mode === 'ride' && !e.repeat) { leviathan.chase = !leviathan.chase; leviathan.lookPitch = -0.12; }
    if (e.code === 'KeyV' && (controls.mode === 'walk' || controls.mode === 'eva') && !e.repeat) {
      settings.thirdPerson = !settings.thirdPerson;
      apply('thirdPerson', settings.thirdPerson);
      ui.sync();
      sound.play('chime', { gain: 0.45, pitch: settings.thirdPerson ? 1.18 : 0.92 });
      ui.flash(settings.thirdPerson ? 'Third-person Exo-Suit view' : 'First-person visor view');
    }
    if (e.code === 'KeyO' && !e.repeat) toggleOutsideView();
    if (e.code === 'Escape' && !e.repeat && controls.mode === 'outside') toggleOutsideView();
    if (e.code === 'KeyH' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat) {
      settings.hudMode = nextHudMode(settings.hudMode);
      apply('hudMode', settings.hudMode);
      ui?.sync?.();
      ui?.showHudModeToast?.(settings.hudMode);
      sound?.play?.('chime', {
        gain: 0.28,
        pitch: settings.hudMode === 'full' ? 1.12 : settings.hudMode === 'minimal' ? 0.96 : 0.82,
      });
      return;
    }
    if (e.code === 'KeyT' && !e.repeat) {
      if (controls.mode === 'walk' && controls.adsActive && !activePad() && breachDeck) {
        const nextProto = breachDeck.cycle(1);
        sound.play('chime', { gain: 0.48, pitch: 1.25 });
        ui.showStyle('BREACH DECK', `${nextProto.name} (${nextProto.cost} RAM)`, 'cyan');
        return;
      }
      if (controls.mode === 'fly' && !shuttle?.landed && (shuttle.space > 0.35 || deepSpace?.active)) {
        triggerShipEmp();
        return;
      }
      if (controls.mode === 'drive' || controls.mode === 'fly') {
        ui.flash(controls.mode === 'drive' ? 'Leave the rover first' : 'Land and leave the pilot seat first');
        return;
      }
      const pad = activePad();
      if (pad === 'pod') goTo('starship');
      else if (pad === 'starship') goTo('podPad');
      else if (pad === 'lift') rideLift();
      else if (controls.mode === 'walk' && inOpen() && actionSkills) triggerActionSkill();
    }
  });

  for (const k of Object.keys(DEFAULTS)) apply(k, settings[k], { persist: false });
  ui.setMode(controls.mode);
  resize();

  if (!wantsInitialTitle()) {
    progress(0.92, 'Raising the mesas and crystal fields…');
    await nextFrame();
    if (faulted) return;
    await ensureSurfaceWorld();
    if (faulted) return;
    // Direct boot has no title launch boundary. Hydrate before first frame
    // and before build() validates/restores the saved player position.
    if (hasSavedBase()) await ensureBaseBuild();
    if (faulted) return;
  }

  // Precompile the active starting realm once against ToonPost's render targets
  // (not the canvas) so cached programs match live frames. Other realms compile
  // lazily on first entry via setRealm() with their exact active light setup.
  if (outside) outside.setSpace(0);
  controls.update(0);
  if (outside) outside.skyRig.position.copy(camera.position);
  setRealm(camera.position.y);
  lightPool.update(0, camera.position, { immediate: true });
  if (outside) {
    const bootRealm = camera.position.y > ABOARD_AT ? 'aboard' : camera.position.y >= 540 ? 'orbit' : 'surface';
    if (bootRealm !== 'aboard' || (starship?.interiorReady && starship.interior?.visible)) {
      compiledRealms.add(bootRealm);
    }
  }
  post.compile();
  bootCompiled = true;
  renderer.setRenderTarget(null);

  speedrunCtx = () => ({
    scene, mats, screens,
    get skyRun() { return skyRun; },
    get starship() { return starship; },
    get vault() { return vault; },
    get space() { return space; },
    get orbitBackdrop() { return orbitBackdrop; },
    get spaceMiner() { return spaceMiner; },
    get spaceCombat() { return spaceCombat; },
    get baseBuild() { return baseBuild; },
    get trophies() { return trophies; },
    get leviathan() { return leviathan; },
    get bell() { return bell; },
    get eva() { return eva; },
    get worldMap() { return worldMap; },
    get galaxyMap() { return galaxyMap; },
    get deepSpace() { return deepSpace; },
    get fieldSurvey() { return fieldSurvey; },
    get meadow() { return meadow; },
    get deposits() { return deposits; },
    get wardens() { return wardens; },
    get patrols() { return patrols; },
    get fauna() { return fauna; },
    get worldEvents() { return worldEvents; },
    get gear() { return gear; },
    get frontier() { return frontier; },
    get biomes() { return biomes; },
    get visorScanner() { return visorScanner; },
    get breachDeck() { return breachDeck; },
    get wingman() { return wingman; },
    get actionSkills() { return actionSkills; },
    get phaseRifts() { return phaseRifts; },
    get skyRails() { return skyRails; },
    get skyIslands() { return skyIslands; },
    get choirVaults() { return choirVaults; },
    get crucibleArena() { return crucibleArena; },
    get crucibleRunner() { return crucibleRunner; },
    get combatFlow() { return combatFlow; },
    get quickWheel() { return quickWheel; },
    get lootBeams() { return lootBeams; },
    get convoy() { return convoy; },
    get phaseShift() { return phaseShift; },
    get fleetFormation() { return fleetFormation; },
    get dynamicScore() { return dynamicScore; },
    togglePhaseShift,
    callFleetSupport,
    get bountyBoard() { return bountyBoard; },
    get fieldDispatches() { return fieldDispatches; },
    triggerVisorBreach,
    triggerActionSkill,
    triggerShipEmp,
    get weather() { return weather; },
    get exoFx() { return exoFx; },
    get rover() { return rover; },
    get shuttle() { return shuttle; },
    get ship() { return ship; },
    get outside() { return outside; },
    get life() { return life; },
    get groundHeight() { return groundHeight; },
    get sunShadow() { return sunShadow; },
    get orbs() { return orbs; },
    get circuit() { return circuit; },
    get finale() { return finale; },
    get synth() { return synth; },
    get echoShards() { return echoShards; },
    controls, camera, room, rideLift, intro, dawn, comms, pip, crew, pod, sound,
    interactables, codex, ui, settings,
    missions, pack, playerRig, kitHud, leapOff, drawMap, getSun: sunNow,
    beginEva, endEva, triggerHarmonicDawn,
    goTo, actionFor, triggerRadarPulse, toggleOutsideView, leaveVehicle,
    capturePhoto, getPhotoCount: () => photoCount,
    resetExpedition,
    setRealm, stationLights, lightPool,
    ensureSurfaceWorld, ensureAllSubsystems,
    tickWorld: (dt) => {
      if (fade && !fade.ready && !fade.failed && fade.warmRealm) {
        const assetsReady = fade.warmRealm !== 'aboard' || Boolean(starship?.interiorReady && space && orbitBackdrop);
        if (assetsReady) {
          if (!compiledRealms.has(fade.warmRealm) && warmupQueue?.active && warmupQueue.hasStageFor?.(fade.warmRealm)) {
            warmupQueue.stepSync();
          }
          if (compiledRealms.has(fade.warmRealm) || !warmupQueue?.active || !warmupQueue.hasStageFor?.(fade.warmRealm)) {
            fade.ready = true;
          }
        }
      }
      simTime += dt;
      stepSimulation(dt, dt, simTime);
    },
    isFading: () => Boolean(fade),
    stopLoop: () => stopLoop(),
    restartLoop: () => scheduleLoop(),
  });

  if (faulted) return;
  expeditionReady = true;
  expeditionBuildState = 'ready';
  syncWorldFromCodex(); // restore the saved expedition
  refreshProgress();
  if (codex.dispatches.has('tracking')) loadLastLight().then((loaded) => { if (loaded) refreshProgress(); });
  if (startupFinalized && !faulted && !contextLost && !speedrunActive) startWarmup();
}

async function build() {
  if (!speedrunActive) storage.probe();

  menu = new Menu({
    onStart: startExpedition,
    onOperation: startOperation,
    onSkyRun: startSkyRun,
    onClearCorruptSave: () => {
      storage.clearCorrupt();
      resetExpedition();
      menu.setStorageStatus(storage.status);
      menu.updateTitleSave(titleSummary());
    },
    onRestoreCorruptSave: (raw, opts) => {
      const run = () => {
        const res = storage.restoreCorrupt(raw, { ...opts, validate: validateCodexBackup });
        if (!res.ok) {
          if (res.error === 'stale-quarantine' || res.error === 'not-corrupt') {
            codex.reload();
            menu.setStorageStatus(storage.status);
            menu.updateTitleSave(titleSummary());
          }
          return res;
        }
        codex.reload();
        savedPoseCache.clear();
        menu.setStorageStatus(storage.status);
        menu.updateTitleSave(titleSummary());
        return res;
      };
      if (codex && missions && validateCodexBackup) return run();
      return ensureCodexHydrated().then(run);
    },
    onMap: () => { menu.showPause(false); ui?.openMap(); },
    onSynth: () => { menu.showPause(false); ui?.toggleSynth(true); },
    onResume: () => setPaused(false),
    onPilot: () => { menu.showPause(false); ui?.openHub('skills'); },
    pauseStatus: () => computePilotProgress?.(codex),
    onSettings: () => { menu.showPause(false); ui?.openHub('settings'); },
    onHelp: () => { menu.showPause(false); ui?.toggleHelp(true); },
    onCodex: () => { menu.showPause(false); ui?.setCodexTab('missions'); ui?.toggleCodex(true); },
    onPack: () => { menu.showPause(false); ui?.togglePack(true); },
    onPhoto: () => { menu.showPause(false); ui?.togglePhotoMode(true); },
    onBay: () => { menu.showPause(false); canvas.focus(); goTo('bay'); },
    onTitle: () => { menu.showPause(false); openTitle(); },
    onChange: () => { ui?._notifyModal(); syncBuildHud(); },
  });
  storage.subscribe(({ status }) => {
    menu?.setStorageStatus(status);
  });
  storage.onWriteWarning(({ status }) => {
    if (speedrunActive) return;
    if (status === STORAGE_STATES.QUOTA_EXCEEDED) {
      ui?.showToast('STORAGE FULL', 'Browser storage is full — new progress is kept for this session only.', 'amber');
    } else {
      ui?.showToast('SESSION ONLY', 'Browser storage is unavailable — progress lasts for this session only.', 'amber');
    }
  });
  menu.setStorageStatus(storage.status);

  // Only load codex.js and missions.js at boot when saved data already exists
  // in localStorage; first-time Title Screen and Sky Run visits skip them.
  if (hasStoredExpeditionSave()) {
    try {
      await ensureCodexHydrated();
      menu.setStorageStatus(storage.status);
    } catch (err) {
      console.warn('Deferred codex load failed:', err);
    }
  }

  progress(0.05, 'Warming up the renderer…');
  await nextFrame();
  if (faulted) return;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: params.get('nomsaa') !== '1', powerPreference: 'high-performance' });
  } catch (err) {
    const webglErr = err instanceof Error ? err : new Error(String(err));
    webglErr.isWebGLInitError = true;
    throw webglErr;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.info.autoReset = false;

  sound = new Sound();
  sound.setUnavailableHandler(onAudioUnavailable);
  sound.setTablesErrorHandler(onAudioTablesError);
  if (!window.AudioContext) sound.unlock();
  sound.setVolume(settings.volume);
  sound.setMusic(settings.music);
  sound.setLevel('musicLevel', settings.musicLevel);
  sound.setLevel('effectsLevel', settings.effectsLevel);
  sound.setLevel('ambienceLevel', settings.ambienceLevel);
  sound.setMuted(settings.muted);
  toggleSound = createSoundToggle({
    sound,
    settings,
    applyMuted: (muted) => apply('muted', muted),
    syncUI: () => ui?.sync(),
    syncSkyRun: () => {
      syncTitleSoundButton();
      skyRun?.syncSound();
    },
    onUnavailable: onAudioUnavailable,
    flash: (msg) => ui?.flash(msg),
  });
  document.getElementById('titleSound').onclick = toggleSound;

  gamepad = new GamepadInput({
    controls: null,
    menu,
    ui: null,
    onPause: setPaused,
    onCommandMenu: (tab) => {
      if (fade || menu?.open || !ui) return;
      if (!ui.panel.hidden && ui.hubTab === tab) ui.togglePanel(false);
      else ui.openHub(tab);
    },
    arcade: (...args) => {
      if (!skyRun || skyRun.mode === 'title') return false;
      skyRun.gamepad(...args);
      return true;
    },
    toolReady: () => Boolean(gear?.ready),
    canInteract: () => Boolean(interactables?.active),
    canStarcatch: () => Boolean(controls && starcatchTarget()),
    buildActive: () => Boolean(buildMode?.active),
    onMelee: exoMelee,
    nearMeleeTarget: () => Boolean(gear?.allowed && gear?.hasNearbyHostile?.(6)),
    exoReady: () => Boolean(controls?.exoAllowed),
    onPad: () => Boolean(activePad()),
    nearPilot: () => Boolean(inCockpit() || nearShipOutside(6)),
    aboard: () => Boolean(controls && controls.pos.y > ABOARD_AT),
    shuttleAirborne: () => Boolean(shuttle) && controls?.mode === 'fly' && !shuttle.landed && !shuttle.autopilot,
    onProfile: (profile, name) => {
      ui?.updatePadProfileUI(profile);
      document.body.classList.toggle('pad-ps', profile === 'playstation');
      menu.setPadProfile(profile, name);
      ui?.refreshWording();
      kitHud?.refreshWording({ padPrompts: Boolean(ui?.padPrompts), padProfile: profile });
      screenMgr?.markAllDirty(); // in-world prompts switch glyphs
      if (ui) ui.setHint(hintText());
    },
    onActive: (on) => {
      if (ui) ui.padPrompts = on;
      document.body.classList.toggle('pad-active', on);
      if (on) ui?.updatePadProfileUI(gamepad.profile);
      ui?.refreshWording();
      kitHud?.refreshWording({ padPrompts: on, padProfile: gamepad.profile });
      screenMgr?.markAllDirty(); // in-world prompts switch glyphs
      if (ui) ui.setHint(hintText());
    },
  });
  gamepad.deadzone = settings.deadzone;
  gamepad.vibration = settings.vibration;

  // Another tab created, updated, or erased the saved expedition or spot:
  // keep Title Screen Continue controls accurate (hydrating codex on demand if
  // this tab booted with no save), and do not write stale coordinates back on hide.
  let storageSyncGen = 0;
  window.addEventListener('storage', (e) => {
    if (speedrunActive || (e.key !== SAVE_KEY && e.key !== CODEX_KEY && e.key !== null)) return;
    const syncGen = ++storageSyncGen;
    if (e.key === SAVE_KEY || e.key === null) {
      cancelScheduledPositionSave();
      savedPoseCache.clear();
      if (e.newValue === null) {
        saveClearedExternally = true;
        beginPendingAction();
        expeditionGen++;
      }
    }
    if (!codex) {
      if (e.newValue !== null || hasStoredExpeditionSave()) {
        const hydration = ensureCodexHydrated();
        if (menu?.titleOpen) {
          menu.updateTitleSave(titleSummary());
        }
        void hydration.then(() => {
          if (syncGen !== storageSyncGen) return;
          menu?.setStorageStatus(storage.status);
          if (menu?.titleOpen) {
            menu.updateTitleSave(titleSummary());
          }
        }).catch(() => {
          if (syncGen !== storageSyncGen) return;
          if (menu?.titleOpen) {
            menu.updateTitleSave(titleSummary());
          }
        });
      } else if (menu?.titleOpen) {
        menu.updateTitleSave(null);
      }
      return;
    }
    if ((e.key === SAVE_KEY || e.key === null) && menu?.titleOpen) {
      menu.updateTitleSave(titleSummary());
    }
  });
  const resumeSaving = () => { saveClearedExternally = false; };
  window.addEventListener('keydown', resumeSaving, true);
  window.addEventListener('pointerdown', resumeSaving, true);
  window.addEventListener('pagehide', () => codex?.flush?.());
  window.addEventListener('pagehide', savePosition);
  document.addEventListener('visibilitychange', () => { if (document.hidden) codex?.flush?.(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) savePosition(); });

  // Safari on iOS only lets sound start as a touch ends, and stops it again
  // after a call or a locked screen, so every gesture may (re)start it.
  // Also retry deferred cue/ambient table loading if a prior import failed.
  const unlockSound = () => {
    if (!sound.disabled && (sound.ctx?.state !== 'running' || !sound.tablesLoaded)) sound.unlock();
  };
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) window.addEventListener(type, unlockSound, { passive: true });

  resize();
  window.addEventListener('resize', resize);
  screen.orientation?.addEventListener?.('change', () => setTimeout(resize, 200));

  if (params.get('debug') === '1') {
    window.__lilac = {
      get tickWorld() { return speedrunCtx?.().tickWorld; },
      get fading() { return Boolean(fade); },
      get warmup() { return warmupQueue; },
      get expeditionReady() { return expeditionReady; },
      get expeditionBuildState() { return expeditionBuildState; },
      compiledRealms,
      get lightPool() { return lightPool; },
      get skyRun() { return skyRun; },
      get space() { return space; },
      get orbitBackdrop() { return orbitBackdrop; },
      get spaceMiner() { return spaceMiner; },
      get spaceCombat() { return spaceCombat; },
      get starship() { return starship; },
      get vault() { return vault; },
      get baseBuild() { return baseBuild; },
      get buildMode() { return buildMode; },
      get encounters() { return encounters; },
      get patrols() { return patrols; },
      get operationRunner() { return operationRunner; },
      get operationArena() { return operationArena; },
      get dispatchProps() { return dispatchProps; },
      get glimmerCompanion() { return glimmerCompanion; },
      get colossus() { return colossus; },
      get wanted() { return wanted; },
      get combatFlow() { return combatFlow; },
      get crucibleRunner() { return crucibleRunner; },
      get crucibleArena() { return crucibleArena; },
      get quickWheel() { return quickWheel; },
      get lootBeams() { return lootBeams; },
      get convoy() { return convoy; },
      get phaseShift() { return phaseShift; },
      get fleetFormation() { return fleetFormation; },
      get dynamicScore() { return dynamicScore; },
      togglePhaseShift,
      callFleetSupport,
      launchOperation: (opId, diffId, mutators) => launchOperation(opId, diffId, mutators),
      abortOperation: () => abortOperation({ returnToBay: false }),
      retryOperationCheckpoint: () => retryOperationCheckpoint(),
      get speeder() { return speeder; },
      toggleBuildMode,
      summonSpeeder,
      enterSpeeder,
      get galaxyMap() { return galaxyMap; },
      get deepSpace() { return deepSpace; },
      get fieldSurvey() { return fieldSurvey; },
      get trophies() { return trophies; },
      get leviathan() { return leviathan; },
      get bell() { return bell; },
      get eva() { return eva; },
      get worldMap() { return worldMap; },
      get meadow() { return meadow; },
      get deposits() { return deposits; },
      get wardens() { return wardens; },
      get fauna() { return fauna; },
      get worldEvents() { return worldEvents; },
      get gear() { return gear; },
      get frontier() { return frontier; },
      get biomes() { return biomes; },
      get visorScanner() { return visorScanner; },
      get breachDeck() { return breachDeck; },
      get wingman() { return wingman; },
      get actionSkills() { return actionSkills; },
      get phaseRifts() { return phaseRifts; },
    get skyRails() { return skyRails; },
    get skyIslands() { return skyIslands; },
    get choirVaults() { return choirVaults; },
    get crucibleArena() { return crucibleArena; },
    get crucibleRunner() { return crucibleRunner; },
    get combatFlow() { return combatFlow; },
    get quickWheel() { return quickWheel; },
      get bountyBoard() { return bountyBoard; },
    get fieldDispatches() { return fieldDispatches; },
      triggerVisorBreach,
      triggerActionSkill,
      triggerShipEmp,
      get weather() { return weather; },
      get exoFx() { return exoFx; },
      get rover() { return rover; },
      get shuttle() { return shuttle; },
      get controls() { return controls; },
      renderer,
      get scene() { return scene; },
      get camera() { return camera; },
      settings,
      get mats() { return mats; },
      get toon() { return toon; },
      get post() { return post; },
      get outside() { return outside; },
      THREE,
      get ship() { return ship; },
      get roverParts() { return roverParts; },
      get pod() { return pod; },
      rideLift,
      get intro() { return intro; },
      get dawn() { return dawn; },
      get comms() { return comms; },
      get pip() { return pip; },
      get crew() { return crew; },
      wakeCrew, sound,
      get codex() { return codex; },
      get screens() { return screens; },
      get interactables() { return interactables; },
      get life() { return life; },
      get missions() { return missions; },
      get pack() { return pack; },
      get playerRig() { return playerRig; },
      get kitHud() { return kitHud; },
      get sunShadow() { return sunShadow; },
      leapOff, drawMap, getSun: sunNow,
      get orbs() { return orbs; },
      get circuit() { return circuit; },
      get finale() { return finale; },
      get synth() { return synth; },
      get echoShards() { return echoShards; },
      get groundHeight() { return groundHeight; },
      get ui() { return ui; },
      menu, storage, gamepad, setPaused, openTitle, beginEva, endEva,
      goTo, actionFor, triggerRadarPulse, toggleOutsideView, leaveVehicle, triggerHarmonicDawn,
      ensureExpeditionReady, ensureSurfaceWorld,
      ensureExterior, ensureOrbital, ensureVault, ensureTrophies, ensureWorldMap, ensureGalaxyMap, ensureLeviathan, ensureBaseBuild, ensureAllSubsystems,
      updateGoal, get way() { return way; }, get pinned() { return pinned; },
      capturePhoto, getPhotoCount: () => photoCount, resetExpedition,
      runSpeedrun: async (opts = {}) => {
        speedrunActive = true;
        if (codex) codex.persist = false;
        await ensureAllSubsystems();
        if (baseBuild) baseBuild.persist = false;
        const m = await import('./speedrun.js');
        // The in-memory world is no longer the player's expedition; saving resumes on reload.
        return await m.runSpeedrun(speedrunCtx(), opts);
      },
    };
  }
  const deferExpeditionBoot = wantsInitialTitle() && params.get('debug') !== '1' && !srMode;
  if (!deferExpeditionBoot) {
    await ensureExpeditionReady();
    if (faulted) return;
    // Restore before the first simulation frame, while loading still covers
    // the world. Visibility/pagehide handlers are already bound; the gate was
    // armed before build began, so none may save default bay coordinates.
    if (positionRestore.pending) {
      controls.frozen = true;
      controls.resetInput();
      ui.releaseHeldTouch();
      progress(0.99, 'Restoring saved location…');
      const raw = storage.getJSON(SAVE_KEY);
      const captured = readSavedPosition(raw);
      try {
        await positionRestore.restore(captured, {
          needsRealm: savedPositionNeedsRealm,
          ensureRealm: ensureRealmForPosition,
          isCurrent: () => {
            const current = storage.getItem(SAVE_KEY);
            return !faulted && !storage.writeLocked && !saveClearedExternally
              && raw.ok && current.ok && raw.raw === current.value;
          },
          validate: loadPosition,
          teleport: (saved) => {
            controls.teleport(saved.pos, saved.yaw, saved.pitch);
            savedPoseCache.remember({ x: controls.pos.x, y: controls.pos.y, z: controls.pos.z, yaw: controls.yaw, pitch: controls.pitch });
          },
        });
      } catch (err) {
        console.warn('Could not restore saved destination:', err);
        faulted = true;
        stopLoop();
        cancelWarmup();
        showFault('Could not restore saved destination', err,
          'Your saved location was not replaced. Reload to retry, or open Vibes without title=0 to return to the title screen.');
        return;
      }
      controls.resetInput();
      controls.frozen = false;
    }
    progress(1, 'Ready');
    await nextFrame();
    if (faulted) return;
  } else {
    finishLoadingOverlay();
  }
  stage = 'running';
  last = performance.now();
  simTime = last / 1000;
  // Open the title (and any #/sky route) before the first frame: with the title
  // up, loop() renders Sky Run instead of stepping the expedition, so a cold
  // load never logs the bay zone or writes the codex before the player starts.
  if (wantsInitialTitle() && !contextLost) openInitialTitle();
  loop(last);
  if (!faulted && !contextLost) finalizeStartup();
}

// Automated runs and debug sessions go straight into the world; ?title=1 forces the title.
function wantsInitialTitle() {
  const wantTitle = params.get('title');
  return wantTitle === '1' || (wantTitle !== '0' && !srMode && params.get('debug') !== '1');
}

function openInitialTitle() {
  openTitle({ initial: true });
  if (menu?.titleOpen && isSkyRouteHash(location.hash)) {
    void followSkyRoute();
  }
}

function resolveWarmWaiters(realmKey = null) {
  if (realmKey) {
    const set = realmWarmWaiters.get(realmKey);
    if (!set) return;
    realmWarmWaiters.delete(realmKey);
    for (const resolve of set) resolve();
    return;
  }
  for (const set of realmWarmWaiters.values()) {
    for (const resolve of set) resolve();
  }
  realmWarmWaiters.clear();
}

function scheduleLazyWarmup() {
  if (faulted || contextLost || speedrunActive) return;
  // Run incremental warmup immediately even during a transition fade so target
  // realms finish compiling behind the fade instead of stalling on arrival.
  startWarmup();
}

function warmRealmForFade(realmKey) {
  if (!realmKey || !bootCompiled || !post || speedrunActive || faulted || contextLost || compiledRealms.has(realmKey)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let set = realmWarmWaiters.get(realmKey);
    if (!set) {
      set = new Set();
      realmWarmWaiters.set(realmKey, set);
    }
    set.add(resolve);
    warmupPriorityRealm = realmKey;
    startWarmup();
    // If no stage existed for realmKey (e.g. already done or unavailable), resolve immediately.
    if (compiledRealms.has(realmKey) || !warmupQueue?.active || !warmupQueue.hasStageFor?.(realmKey)) {
      resolveWarmWaiters(realmKey);
    }
  });
}

function cancelWarmup({ keepWaiters = false } = {}) {
  warmupQueue?.cancel();
  if (!keepWaiters) {
    warmupPriorityRealm = null;
    resolveWarmWaiters();
  }
}

function getHorizonStages() {
  return [
    ...(outside?.horizonStages ?? []),
    ...(life?.horizonStages ?? []),
  ];
}

function flushHorizonStages() {
  for (const stage of getHorizonStages()) stage.flush();
}

// Compile the lazily mounted setups across frame-budgeted animation/idle slices,
// so none of them freezes the title screen or stalls a realm arrival: the cryo
// vault, orbital flight, and the starship interior ('aboard'). Because the
// global PointLightPool keeps NUM_POINT_LIGHTS constant across all realms,
// light-count-only variants (surface-far, climb, duplicate orbit) are no longer
// needed. Scene flags are snapshotted and restored around every atomic slice so
// live frames never render staged warmup geometry.
function startWarmup() {
  cancelWarmup({ keepWaiters: true });
  if (faulted || contextLost || !expeditionReady) {
    warmupPriorityRealm = null;
    resolveWarmWaiters();
    return;
  }
  const stationGroups = [
    roomGroup, hallGroup, propsGroup,
    ...(room?.doors ?? []).map((dr) => dr.mesh),
    trophies?.group, crew?.group, pod?.holo,
  ].filter(Boolean);
  const surfaceGroups = [
    outside?.group, ...(roverParts ? [roverParts.group, roverParts.dustMesh] : []),
    biomes?.group, fauna?.group, wardens?.meshes, meadow?.group,
    frontier?.group, weather?.group, worldEvents?.group, exoFx?.group,
    baseBuild?.group, leviathan?.meshes,
  ].filter(Boolean);
  const minerMeshes = spaceMiner
    ? [spaceMiner.boltMesh, spaceMiner.missileMesh, spaceMiner.shardMesh, spaceMiner.ringMesh].filter(Boolean)
    : [];
  const orbitalGroups = [
    space?.group, spaceCombat?.group, ...minerMeshes, spaceMiner?.beamGroup,
  ].filter(Boolean);
  const toggled = [
    ...stationGroups,
    ...surfaceGroups,
    ...orbitalGroups,
    outside?.skyRig, starship?.group, starship?.interior, ship?.group, orbitBackdrop,
  ].filter(Boolean);

  const withStagedState = ({ shown, surfaceFade, vaultAllVisible = false, veiled }, fn) => {
    const was = toggled.map((o) => o.visible);
    const shownSet = new Set(shown);
    const prevRT = renderer.getRenderTarget();
    const prevFace = renderer.getActiveCubeFace();
    const prevMip = renderer.getActiveMipmapLevel();
    const prevVeiled = post.veiled;
    let vaultWas = null;
    try {
      if (surfaceFade !== undefined) outside?.setSurfaceFade(surfaceFade);
      if (vaultAllVisible && vault) {
        vaultWas = [];
        vault.group.traverse((o) => {
          vaultWas.push([o, o.visible, o.frustumCulled]);
          o.visible = true;
          o.frustumCulled = false;
        });
      }
      for (const o of toggled) o.visible = shownSet.has(o);
      if (veiled !== undefined) post.veiled = veiled;
      return fn();
    } finally {
      renderer.setRenderTarget(prevRT, prevFace, prevMip);
      if (veiled !== undefined) post.veiled = prevVeiled;
      if (vaultWas) {
        for (const [o, visible, culled] of vaultWas) Object.assign(o, { visible, frustumCulled: culled });
      }
      if (surfaceFade !== undefined) outside?.setSurfaceFade(clamp((camera.position.y - 260) / 260, 0, 1));
      toggled.forEach((o, i) => { o.visible = was[i]; });
    }
  };

  const makeCompileStage = ({ name, shown, visibleOnly = true, visibleRoots = false, surfaceFade, vaultAllVisible = false, realmKey, onComplete }) => {
    let batch = null;
    const shownSet = new Set(shown);
    const skip = visibleRoots ? new Set(toggled.filter((o) => !shownSet.has(o))) : null;
    return {
      name,
      realmKey,
      step(opts) {
        return withStagedState({ shown, surfaceFade, vaultAllVisible }, () => {
          if (!batch) batch = post.createCompileBatch({ visibleOnly, visibleRoots, skip });
          return post.compileSlice(batch, opts);
        });
      },
      onComplete,
    };
  };

  const horizonStages = getHorizonStages().filter((stage) => !stage.done);
  const stages = [...horizonStages];

  if (vault) {
    const vaultShown = [];
    stages.push(
      // Show everything down in the cryo vault, including steam and veils.
      makeCompileStage({ name: 'vault-compile', shown: vaultShown, vaultAllVisible: true, visibleOnly: true, realmKey: 'vault' }),
      {
        name: 'vault-normals',
        realmKey: 'vault',
        step() {
          withStagedState({ shown: vaultShown, vaultAllVisible: true, veiled: true }, () => {
            if (outside?.sun) outside.sun.shadow.needsUpdate = true;
            try { post.drawNormals(); } finally { sunShadow?.markDirty(); }
          });
          return true;
        },
        onComplete: () => {
          compiledRealms.add('vault');
          resolveWarmWaiters('vault');
        },
      },
    );
  }

  if (starship && space && orbitBackdrop) {
    const orbitAll = [
      outside?.skyRig, starship.group, orbitBackdrop, space.group, spaceCombat?.group,
      ...minerMeshes, ship?.group, spaceMiner?.beamGroup,
    ].filter(Boolean);
    stages.push(
      // Hidden descendants inside active orbital roots too (raiders, bolts, beam),
      // in place of setRealm()'s own compile on the first arrival.
      makeCompileStage({
        name: 'orbit-all-compile',
        shown: orbitAll,
        visibleOnly: false,
        visibleRoots: true,
        realmKey: 'orbit',
        onComplete: () => {
          compiledRealms.add('orbit');
          resolveWarmWaiters('orbit');
        },
      }),
    );
    if (starship.interiorReady) {
      const aboardShown = [outside?.skyRig, starship.group, starship.interior, orbitBackdrop].filter(Boolean);
      stages.push(
        // Starship interior ('aboard'): stage starship.interior and starship.group
        // visible while hiding surface and space groups to match setRealm().
        makeCompileStage({
          name: 'aboard-compile',
          shown: aboardShown,
          visibleOnly: false,
          visibleRoots: true,
          realmKey: 'aboard',
          onComplete: () => {
            compiledRealms.add('aboard');
            if (warmupPriorityRealm === 'aboard') warmupPriorityRealm = null;
            resolveWarmWaiters('aboard');
          },
        }),
      );
    }
  }

  // Prioritize the target realm requested by an active transition fade so its
  // slices finish before background stages.
  const priorityRealm = warmupPriorityRealm || (fade && !fade.ready && !fade.failed ? fade.warmRealm : null);
  if (priorityRealm && !prioritizeWarmupStages(stages, priorityRealm)) {
    if (warmupPriorityRealm === priorityRealm) warmupPriorityRealm = null;
    resolveWarmWaiters(priorityRealm);
  }

  const isFadeTargetStage = (stage) => Boolean(
    fade && !fade.ready && !fade.failed && fade.warmRealm && stage?.realmKey === fade.warmRealm,
  );

  warmupQueue = createWarmupQueue({
    stages,
    compiledRealms,
    shouldContinue: () => !faulted && !contextLost && !renderer?.getContext?.().isContextLost?.(),
    shouldDefer: (stage) => Boolean(menu?.pauseOpen || (fade && !isFadeTargetStage(stage))),
    onError: (err) => {
      warmupPriorityRealm = null;
      resolveWarmWaiters();
      if (!renderer?.getContext?.().isContextLost?.()) console.error(err);
    },
    onDone: () => {
      warmupPriorityRealm = null;
      resolveWarmWaiters();
    },
  });
  warmupQueue.start();
}

// One-shot post-build setup; deferred to webglcontextrestored if the context was lost mid-build.
function finalizeStartup() {
  if (startupFinalized || positionRestore.blocked) return;
  startupFinalized = true;
  if (ui) ui.finishLoading();
  else finishLoadingOverlay();
  // A context lost mid-build skipped the early title in build(): open it now,
  // before the loop restored alongside this call draws its first frame.
  const showTitle = wantsInitialTitle();
  if (showTitle && !menu.titleOpen) openInitialTitle();
  if (!menu.titleOpen) canvas.focus(); // the title focuses its own first button
  if (srMode === '1' || srMode === 'fast') {
    flushHorizonStages();
    ensureAllSubsystems().then(() => import('./speedrun.js')).then((m) => m.runSpeedrun(speedrunCtx(), { fast: srMode === 'fast', overlay: true }));
  }
  if (showTitle) {
    // Arcade links (#/sky, #/sky/<course>) and Back/Forward drive Sky Run
    // through the same title launch lock as button clicks.
    const followRoute = () => { void followSkyRoute(); };
    addEventListener('popstate', followRoute);
    addEventListener('hashchange', followRoute);
  }
  registerServiceWorker();
  startWarmup();
}

// Offline play: once the world has rendered its first frame, hand the worker
// the list of files it took during idle time so startup stays uncontended.
function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || params.get('nosw') === '1' || params.get('debug') === '1') return;
  const listUrls = () => {
    const urls = [location.href.split('#')[0], ...performance.getEntriesByType('resource').map((e) => e.name)];
    return [...new Set(urls.filter((u) => u.startsWith(location.origin)))];
  };
  const scheduleIdle = (run) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2000 });
    else setTimeout(run, 200);
  };
  swRecovery = keepOffline(navigator.serviceWorker, listUrls, (run) => {
    requestAnimationFrame(() => requestAnimationFrame(() => scheduleIdle(run)));
  });
}

let lastLanded = true;
let last = performance.now(), simTime = last / 1000, fpsAcc = 0, fpsFrames = 0, qualityAcc = 0, qualityFrames = 0, qualityChecks = 0, hudAcc = 0;
const darkSky = new THREE.Color(0x0b0914);
const fogColor = new THREE.Color();
const _camFwd = new THREE.Vector3();
const _navV = new THREE.Vector3();
const _starHead = new THREE.Vector3();
const _starDir = new THREE.Vector3();
const STARCATCH_CONE = 0.23; // ~13 deg — a reticle near the comet head catches it
let navPingedUntil = 0;

// Orbital targets the pilot can steer toward: the relay until its telemetry is
// recovered, the Shearwater dock, and any pinned space waypoint.
function orbitalTargets() {
  if (deepSpace?.active && fieldSurvey) return fieldSurvey.targets(shuttle.group.position);
  const out = [];
  if (space?.relay && !codex.milestones.has('relay')) out.push({ id: 'relay', name: 'RELAY KSO-R4', pos: space.relay.position, kind: 'crystal' });
  if (space?.vespera && !codex.milestones.has('vespera')) out.push({ id: 'vespera', name: 'VESPERA SHARD', pos: space.vespera.beaconPos, kind: 'poi' });
  if (space?.halcyon && !codex.milestones.has('halcyon')) out.push({ id: 'halcyon', name: 'COMET HALCYON', pos: space.halcyon.corePos, kind: 'crystal' });
  const openShard = echoShards?.nextOpen();
  if (openShard) out.push({ id: 'echo', name: 'ECHO SHARD', pos: openShard.pos, kind: 'crystal' });
  if (starship?.docking) out.push({ id: 'shearwater', name: 'SHEARWATER DOCK', pos: starship.docking.corridorCenter, kind: 'poi' });
  return out;
}

function vertCue(dy) {
  if (Math.abs(dy) < 25) return 'level';
  return `${Math.round(Math.abs(dy))} m ${dy > 0 ? 'above' : 'below'}`;
}

// --- the way to the next goal
// Doors, stairs, the lift and the transit pads, joined up for the router: it
// leads through doorways, not straight through the walls.
const things = new Map(); // everything with a prompt, by id
let router = null;
let way = null; // the next stop on the mission, from findWay()
let wayRoute = null; // ordered doorway/lift/pad polyline for indoor/starship minimap
let pinned = null; // the place pinned on the map or in the codex, if it can be pointed at
const marked = new Map(); // where the markers on screen point, by id

function buildRouter() {
  for (const item of interactables.items) things.set(item.id, item);
  const spot = (x, y, z) => new THREE.Vector3(x, y, z);
  const door = (a, b, pos) => ({ id: `${a}|${b}`, a: { zone: a, pos }, b: { zone: b, pos } });
  const north = (AIRLOCK.x0 + AIRLOCK.x1) / 2, seat = new THREE.Vector3();
  const ways = [
    door('bay', 'hallway', spot(HALL.x1, 1.6, POD.cz)),
    door('hallway', 'pod', spot(HALL.x0, 1.6, POD.cz)),
    door('bay', 'airlock', spot(north, 1.6, AIRLOCK.zIn)),
    door('airlock', 'outdoors', spot(north, 1.4, AIRLOCK.zOut)),
    { id: 'lift', act: 'LIFT', cost: 8, a: { zone: 'cryo', pos: spot(LIFT.x, VAULT.y + 0.8, LIFT.z) }, b: { zone: 'bay', pos: spot(LIFT.x, 0.8, LIFT.z) } },
    { id: 'pad', act: 'TRANSIT PAD', cost: 60, a: { zone: 'pod', pos: spot(pod.pad.x, 0.9, pod.pad.z) }, b: { zone: 'concourse', pos: spot(ORBIT.x - 3.8, ORBIT.y + 0.9, ORBIT.z + 1.4) } },
    { id: 'shuttleHatch', a: { get zone() { return shuttle?.docked ? 'flightDeck' : 'outdoors'; }, get pos() { return things.get('shuttleHatch').pos(); } }, b: { zone: 'cabin', get pos() { return things.get('shuttleHatch').pos(); } } },
    { id: 'cabin|cockpit', a: { zone: 'cabin', get pos() { return ship.group.localToWorld(seat.set(3.2, 1.6, 0)); } }, b: { zone: 'cockpit', get pos() { return ship.group.localToWorld(seat.set(3.2, 1.6, 0)); } } },
    door('stairwell', 'stairLower', spot(ORBIT.x + 12.5, ORBIT.y - 1, ORBIT.z + 4.45)),
  ];
  for (const z of ZONES) {
    for (const d of z.doors) if (z.id < d.to) ways.push(door(z.id, d.to, spot(ORBIT.x + (d.x0 + d.x1) / 2, ORBIT.y + z.floorY + 1.5, ORBIT.z + (d.z0 + d.z1) / 2)));
  }
  router = new Router(ways);
}

const openAir = (zone) => (zone === 'miningCamp' ? 'outdoors' : zone);

// Something with a prompt, as a place to go.
function place(id, name) {
  const item = things.get(id), pos = typeof item.pos === 'function' ? item.pos() : item.pos;
  return { id, name, pos, zone: item.zone ?? openAir(controls.regionAt(pos.x, pos.z, pos.y)?.zone) };
}

// Everything that would do for a task. The router takes the nearest.
function goalsFor(task) {
  const driving = controls.mode === 'drive';
  switch (task) {
    case 't_drone': return life.drones.filter((d) => d.realm === (controls.pos.y > ABOARD_AT ? 'aboard' : 'surface')).map((d) => place(`drone-${d.id}`, d.id === 'pip' ? pip.name : d.name));
    case 't_out': return [{ id: 'outside', name: 'AIRLOCK', zone: 'outdoors', pos: { x: (AIRLOCK.x0 + AIRLOCK.x1) / 2, y: -1.4, z: AIRLOCK.rampEnd } }];
    case 't_crystals': // of a kind that is still missing
      return outside.crystals.filter((c) => !codex.crystalTypes.has(CRYSTAL_TYPES[c.typeIndex].id)).map((c) => place(`crystal-${c.index}`, `NEW ${crystalName(c.typeIndex)}`));
    case 't_survey': return outside.landmarks.filter((lm) => !codex.milestones.has(lm.milestone)).map((lm) => place(lm.interact.id, 'LANDMARK'));
    case 't_toy': {
      const gate = circuit.gates[circuit.active ? circuit.nextIndex : 0];
      const lap = driving && { id: 'gate', name: circuit.active ? `GATE ${gate.index + 1}` : 'START GATE', zone: 'outdoors', pos: { x: gate.pos.x, y: gate.pos.y + 2.4, z: gate.pos.z } };
      if (lap && circuit.active) return [lap];
      const orb = orbs.orbs.find((o) => o.worldPos.distanceTo(controls.pos) < 4.4);
      if (orb && !driving) return [{ ...place(orb.id, 'HOOP'), id: 'hoop', pos: orb.hoopMesh.getWorldPosition(new THREE.Vector3()) }];
      const vaults = !driving && pack.has('blaster') ? vaultTargets() : [];
      return [...NEEDS.t_toy.slice(1).map((id) => place(id, NEEDS.t_toy[0])), ...(lap ? [lap] : []), ...vaults];
    }
    case null: return codex.crewMet || !crew.up ? [] : crew.strangers.map((m) => place(`crew-${m.who.id}`, m.who.name));
    default: {
      const [name, ...ids] = NEEDS[task] ?? [];
      return ids.filter((id) => !(task === 't_logs' && codex.logs.has(id.slice(4)))).map((id) => place(id, name));
    }
  }
}

// Where a pilot is heading.
function flightGoal() {
  const { position } = shuttle.group;
  const nearest = (list) => list.reduce((a, b) => (gap(position, b.pos) < gap(position, a.pos) ? b : a));
  if (nextTask === 't_liftoff') return null;
  if (nextTask === 't_gates') return nearest(life.orbitalGates.gates.filter((g) => !codex.gates.has(g.index)).map((g) => ({ id: `beltGate:${g.index}`, name: 'GATE', pos: g.pos })));
  if (nextTask === 't_relay') return space?.relay ? { id: 'relay', name: 'RELAY KSO-R4', pos: space.relay.position } : null;
  if (ABOARD.has(nextTask)) return starship?.docking ? { id: 'shearwater', name: 'SHEARWATER DOCK', pos: starship.docking.corridorCenter } : null;
  const goals = goalsFor(nextTask);
  return goals.length ? nearest(goals) : null;
}

// How far short of a target the shuttle comes to rest. Rings and shards are for flying through.
const haltFor = (id) => (/^(beltGate|echo)/.test(id) ? 0 : id === 'shearwater' ? 18 : id === 'bellwether' ? 205 : 40);

// Works out what the markers and the goal line point at, a few times a second.
function findWay() {
  const { mode, pos } = controls;
  way = pinned = wayRoute = null;
  if (shuttle) shuttle.goal = null;
  if (intro.running) { way = intro.guide(); return; }
  if (fade || vault?.riding || shuttle?.autopilot || shuttle?.docked && mode === 'fly') return;
  const pin = codex.pinnedWaypoint, flying = mode === 'fly' && shuttle ? shuttle.group.position : null;
  if (pin && !(flying && pin.startsWith('gear:')) && (flying || mode === 'drive' || mode === 'ride' || (mode === 'walk' && openAir(controls.zone) === 'outdoors'))) {
    const wp = getWaypoints().find((w) => w.id === pin);
    if (wp && (flying || wp.pos.y < SPACE_AT)) pinned = { id: pin, name: pin === 'crystal' ? 'CRYSTAL' : wp.label, pos: wp.pos, dist: gap(flying ?? surveyPosition(), wp.pos) };
  }
  if (mode === 'eva') {
    way = eva?.wayFrom(pos) ?? null;
    return;
  }
  const op = getLastLightOp();
  const side = op.tracking && !deepSpace?.active ? signalGoals(op.next.id, flying) : null;
  if (flying) {
    if (deepSpace?.active) way = fieldSurvey?.logged ? null : orbitalTargets()[0];
    else way = side ? side.sort((a, b) => gap(flying, a.pos) - gap(flying, b.pos))[0] : flightGoal();
    if (!way) return;
    way.dist = gap(flying, way.pos);
    if (settings.guide && (isTouch || gamepad?.active)) shuttle.goal = { ...way, halt: deepSpace?.active ? 54 : haltFor(way.id) };
    return;
  }
  if (!['walk', 'drive', 'ride'].includes(mode)) return;
  const from = surveyPosition(), zone = mode === 'walk' ? openAir(controls.zone) : 'outdoors';
  const found = router.find(zone, from, side ?? goalsFor(nextTask));
  if (!found) return;
  way = nextStop(from, found);
  const startOutdoor = zone === 'outdoors';
  const wheels = roverParts?.group?.position;
  const roverOverride = Boolean(wheels) && mode === 'walk' && zone === 'outdoors' && worthDriving(from, wheels, way.pos);
  // Too far to walk, with the rover standing by.
  if (roverOverride) {
    way = { id: 'roverBoard', name: 'ROVER', pos: { x: wheels.x, y: wheels.y + 1.6, z: wheels.z }, dist: gap(from, wheels), left: found.dist };
    wayRoute = null;
  } else if (startOutdoor && found.path.length === 0) {
    wayRoute = null;
  } else {
    wayRoute = extractGoalRoute(from, found);
  }
}

// A pin comes off once its place is reached.
function arriveAtPin() {
  const { id } = pinned;
  if (!/^(outpost|camp|rover|shuttle|lm:)/.test(id) || pinned.dist > (id === 'camp' ? 22 : 9)) return;
  const lm = id.startsWith('lm:') && outside.landmarks.find((l) => `lm:${l.key}` === id);
  if (lm && !codex.milestones.has(lm.milestone)) return; // still something to log here
  codex.pinnedWaypoint = pinned = null;
  refreshProgress();
}

const metres = (d) => (d < 995 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1)} km`);

function updateGoal() {
  findWay();
  if (pinned) arriveAtPin();
  if (operationRunner?.isRunning()) {
    const opGoal = operationRunner.getGoalState({ hostilesRemaining: encounters?.livingCount?.() ?? 0 });
    if (opGoal) {
      const targetPos = operationArena?.nearestActiveTarget?.(controls?.pos)?.pos ?? opGoal.anchor;
      const d = targetPos && controls ? Math.hypot(targetPos.x - controls.pos.x, targetPos.z - controls.pos.z) : 0;
      ui.setGoal(intro.running ? '' : opGoal.text, d > 4 ? metres(d) : '');
      return;
    }
  }
  const left = way?.left ?? way?.dist ?? 0;
  const op = getLastLightOp();
  const text = deepSpace?.active ? (deepSpace.warning || fieldSurvey?.card?.objective || '') : op.tracking ? op.next.objective : goalText;
  ui.setGoal(intro.running ? '' : text, left > 2 ? metres(left) : '');
}

function updateNavMarkers(now) {
  if (fade || ui.hasOpenModal() || ui.photoMode || shuttle?.autopilot || shuttle?.warp) {
    ui.updateNavMarkers([]);
    return;
  }
  const flying = controls.mode === 'fly' && Boolean(shuttle), orbital = flying && shuttle.space > 0.35;
  // A closed mission card hides the guide too, except where the goal line stands in for it.
  const wanted = settings.guide && (isTouch || !ui.goalBar?.hidden || intro.running || controls.mode === 'eva' || !ui.missionCard.hidden);
  // What the prompt already offers needs no marker.
  const inHand = (t) => interactables.active?.id === t.id || ((t.id === 'pad' || t.id === 'lift') && !intro.running && activePad());
  const targets = [];
  const add = (t) => { if (t && !inHand(t) && !targets.some((o) => o.id === t.id || gap(o.pos, t.pos) < 4)) targets.push(t); };
  const inCombat = orbital && Boolean(spaceCombat?.flagship.engaged);
  if (wanted && !inCombat) add(way);
  add(pinned);
  if (!flying && !intro.running && (controls.mode === 'drive' || controls.mode === 'ride' || controls.canDrop)) {
    // The pulse lends a single bearing, never a cloud of six overlapping
    // labels. Steering it doesn't overwrite a deliberately pinned landmark.
    const b = interactables.pingBeacons.find((p) => p.mesh.visible && p.target?.typeIndex != null && !codex.crystals.has(p.target.index));
    if (b) {
      const c = b.target;
      add({ id: `crystal-${c.index}`, name: `${c.fresh ? 'NEW ' : ''}${crystalName(c.typeIndex)}`, pos: c.bearing, kind: 'crystal' });
    }
  }
  if (orbital && !inCombat) orbitalTargets().forEach(add);
  marked.clear();
  for (const t of targets) marked.set(t.id, t.pos);
  if (!targets.length) { ui.updateNavMarkers([]); return; }
  const w = window.innerWidth, h = window.innerHeight;
  const from = flying ? shuttle.group.position : surveyPosition();
  const markers = [];
  for (const t of targets) {
    const near = gap(from, t.pos), dist = t.dist ?? near;
    if (t.id === 'shearwater' && shuttle.inDockCorridor()) continue;
    if (t.id === 'vein' && spaceMiner?.target?.asteroid?.position === t.pos) continue;
    if (!flying && near < 2) continue;
    const v = _navV.copy(t.pos).applyMatrix4(camera.matrixWorldInverse);
    const behind = v.z >= 0;
    v.z = Math.min(-.01, -Math.abs(v.z));
    v.applyMatrix4(camera.projectionMatrix);
    let nx = v.x, ny = v.y;
    if (behind && Math.abs(nx) < .1) nx = nx < 0 ? -.1 : .1;
    const margin = 0.88;
    const edge = behind || Math.abs(nx) > margin || Math.abs(ny) > margin;
    if (edge) {
      const k = margin / Math.max(Math.abs(nx), Math.abs(ny), 1e-4);
      nx *= k; ny *= k;
    }
    // One arrow is plenty on a small screen: the rest show up when they are in
    // view or have just been pinged. The compass is enough for a locker anywhere.
    if (edge && t !== way && wanted && way && (t === pinned ? t.id.startsWith('gear:') : isTouch && now >= navPingedUntil)) continue;
    if (edge && t === way && isTouch && !arrowHinted && controls.mode === 'walk' && !intro.running && !comms.carding) {
      arrowHinted = true;
      ui.flash('Tap the arrow to turn that way');
    }
    const x = (nx * 0.5 + 0.5) * w, y = (-ny * 0.5 + 0.5) * h;
    markers.push({
      id: t.id,
      x, y,
      edge,
      angle: Math.atan2(x - w / 2, -(y - h / 2)),
      kind: t === pinned || codex.pinnedWaypoint === t.id ? 'pinned' : t === way ? 'guide' : t.kind,
      pinged: now < navPingedUntil,
      label: `${t.name} · ${metres(dist)}${flying ? ` · ${vertCue(t.pos.y - from.y)}` : ''}`,
    });
  }
  ui.updateNavMarkers(markers);
}

// The living surface: animals, the Leviathan, the grass and everything that
// parts it, and the sun's shadows.
const _faunaColliders = [];
function updateSurface(dt, t) {
  const onSurface = camera.position.y < 260 && (vault ? vault.level(controls.pos) !== 1 : true);
  if (onSurface && meadow) {
    const p = controls.pos;
    if (controls.mode === 'walk') meadow.push(p.x, p.z, 1.5, controls.grounded ? 1 : 0.5);
    if (roverParts) meadow.push(roverParts.group.position.x, roverParts.group.position.z, 3, 1);
    const alt = !shuttle || shuttle.landed ? Infinity : shuttle.altitude;
    if (alt < 26 && ship) {
      meadow.push(ship.group.position.x, ship.group.position.z, 9 + (26 - alt) * 0.5, 1 - alt / 26);
      disturbFauna(ship.group.position, 44, clamp(1 - alt / 26, 0.4, 1.2));
    }
    if (speeder && controls.vehicle === speeder && Math.abs(speeder.speed) > 14) {
      disturbFauna(speeder.group.position, 32, clamp(Math.abs(speeder.speed) / 28, 0.5, 1.1));
    }
  }
  const night = clamp((0.3 - sunNow()) / 0.25, 0, 1), riding = controls.mode === 'ride';
  const inAir = camera.position.y < 540 && (vault ? vault.level(controls.pos) !== 1 : true), awake = inAir && !controls.frozen;
  if (leviathan) {
    if (awake) leviathan.roam(dt);
    leviathan.meshes.visible = inAir;
    leviathan.shine(t, night);
  }
  const faunaVisible = Boolean(outside?.group.visible);
  const outdoors = inOpen();
  const collide = faunaVisible && (outdoors || controls.mode === 'drive' || controls.mode === 'fly');
  _faunaColliders.length = 0;
  if (collide) {
    if (outdoors) _faunaColliders.push(controls.pos);
    if (rover && (controls.vehicle === rover || Math.abs(rover.speed) > 0.05 || rover.airborne)) _faunaColliders.push(rover.group.position);
    if (speeder && (controls.vehicle === speeder || Math.abs(speeder.speed) > 0.05 || speeder.airborne)) _faunaColliders.push(speeder.group.position);
    if (shuttle && (controls.mode === 'fly' || !shuttle.landed)) _faunaColliders.push(shuttle.group.position);
  }
  fauna?.update(awake && faunaVisible ? dt : 0, t, {
    visible: faunaVisible, viewer: controls.pos, night, facing: controls.yaw, outdoors,
    collide, colliders: _faunaColliders,
    speed: controls.mode === 'walk' ? controls.vel.length() : 20,
    calm: Boolean(leviathan?.near) && !riding, leader: leviathan?.near ? leviathan : null,
    storm: weather?.intensity ?? 0,
  });
  if (awake && !deepSpace?.active && wildlife?.length) controls.followWildlife(wildlife);
  if (onSurface && fauna && meadow) {
    let near = null, best = 80;
    for (const m of fauna.herd.members) { const d = m.pos.distanceTo(camera.position); if (d < best) { best = d; near = m; } }
    if (near) for (const f of near.feet) if (f.t >= 1) meadow.push(f.at.x, f.at.z, 2.4 * near.s, 1);
  }
  const wantDusk = inAir && Boolean(leviathan?.near) ? 1 : 0;
  if (duskMix !== wantDusk) {
    duskMix = clamp(duskMix + (wantDusk ? dt / 12 : -dt / 14), 0, 1);
    applySky();
  }
  skySong?.update(dt, inAir && settings.music && !controls.frozen ? (riding ? 1 : leviathan?.state === 'circle' ? 0.45 : 0) : 0);
  if (shake > 0.001) {
    shake *= Math.exp(-7.5 * dt);
    if (!reducedMotion && (controls.mode === 'walk' || controls.mode === 'drive' || controls.mode === 'fly')) {
      const k = shake * (controls.mode === 'walk' ? 1 : 0.75);
      camera.position.y -= Math.abs(Math.sin(t * 36)) * k;
      camera.rotation.z += Math.sin(t * 53) * k * 0.085;
    }
  }

  // The jetpack, and the ground it opens up.
  controls.canDrop = controls.mode === 'walk' && camera.position.y < SPACE_AT && inOpen();
  controls.jetAllowed = controls.canDrop && pack.has('jetpack');
  controls.exoAllowed = controls.canDrop && !fade;
  if (biomes && controls.jetAllowed && awake && !fade && !ui.photoMode && codex.roosts.size < 3) {
    const d2 = biomes.groveCenter.distanceToSquared(controls.pos);
    if (d2 > 110 ** 2) nurseryHinted = false;
    if (!nurseryHinted && d2 < 43 ** 2) {
      nurseryHinted = true;
      ui.showToast('WARM WINGS · ' + codex.roosts.size + '/3', 'Follow the amber moths. Land on the three ringed caps to recover Moth’s flight notes.', 'amber');
    }
  }
  if (gear && controls.canDrop && !kitHinted && controls.grounded && !fade && !controls.frozen) {
    kitHinted = true;
    const next = gear.nextLocker;
    if (next?.id === 'multitool' && !getLastLightOp().tracking) {
      if (!codex.pinnedWaypoint) pinNextLocker();
      pip.kit(() => gear?.nextLocker?.id === 'multitool' && controls.mode === 'walk' && inOpen());
    }
  }
  if (controls.canDrop && controls.grounded && outside && !codex.milestones.has('summit') && (outside.mesaTop(controls.pos.x, controls.pos.z) ?? -Infinity) > groundHeight(controls.pos.x, controls.pos.z) + 6) codex.unlockMilestone('summit');
  ui.setJet(controls.jetAllowed && (controls.jetFlight || controls.jetFuel < 0.98) ? controls.jetFuel : null);
  const exoShow = controls.exoAllowed && (
    controls.dashTimer > 0
    || controls.echoTime > 0
    || controls.sliding
    || controls.slamming
    || controls.mantling
    || (controls.wallRunSide || 0) !== 0
    || (controls.parkourFlow || 0) > 0
    || controls.jetting
    || controls.jetFlight
    || controls.dashCharges < controls.dashMax - 0.02
  );
  const exoState = controls.slamming
    ? { tag: 'SLAM', kind: 'slam' }
    : controls.mantling
      ? { tag: 'VAULT', kind: 'dash' }
      : (controls.wallRunSide || 0) !== 0
        ? { tag: 'WALL-RUN', kind: 'slide' }
        : controls.dashTimer > 0
          ? { tag: controls.echoDash ? 'ECHO DASH' : 'DASH', kind: 'dash' }
          : controls.sliding
            ? { tag: 'SLIDE', kind: 'slide' }
            : controls.jetting
              ? { tag: 'JET', kind: 'slide' }
              : { tag: '', kind: '' };
  ui.setExoGauge(exoShow ? {
    charges: controls.dashCharges,
    max: controls.dashMax,
    hot: controls.dashTimer > 0 || controls.slamming || controls.sliding || (controls.wallRunSide || 0) !== 0,
    flow: controls.parkourFlow || 0,
    remaining: controls.parkourFlowTimer / FLOW_SECONDS,
    ...exoState,
    tag: controls.echoTime > 0 && !exoState.tag ? `ECHO · ${Math.ceil(controls.echoTime)}s` : exoState.tag,
  } : null);
  exoFx?.update(awake && !fade ? dt : 0, {
    visible: inAir,
    pos: controls.pos,
    vel: controls.vel,
    sliding: controls.sliding,
    jetting: controls.jetting,
  });
  const outdoorFx = outdoors || controls.mode === 'drive' || controls.mode === 'fly' || controls.mode === 'ride';
  frontier?.update(awake && !fade ? dt : 0, t, {
    visible: outside.group.visible,
    outdoors: outdoorFx,
    camera,
    controls: awake && !fade ? controls : null,
    rover: awake && !fade && controls.mode === 'drive' ? activeGroundVehicle() : null,
    onLaunch: (g, meta) => {
      exoFx?.triggerSlam(new THREE.Vector3(g.x, g.y + 0.3, g.z), meta?.overcharged ? 1.15 : 0.75);
      actionSkills?.addCharge(10);
      bountyBoard?.record('flow', 1);
      sound.play('geyserLaunch', { gain: 0.9, pitch: meta?.overcharged ? 1.15 : 1 });
      gamepad?.rumble(0.5, 0.75, 190);
      if (meta?.overcharged && gear) {
        gear._overclockT = Math.max(gear._overclockT || 0, 4.0);
        gear._overclockMax = Math.max(gear._overclockMax || 3.5, 4.0);
      }
      const isNew = codex.unlockMilestone('geyser');
      if (isNew) refreshProgress();
      pip?.react('geyserFirst');
      ui.showStyle(meta?.overcharged ? 'SUPER-GEYSER LAUNCH' : 'THERMAL LAUNCH', meta?.overcharged ? 'OVERCLOCK + JET & DASH FULL' : 'JET & DASH FULL', meta?.overcharged ? 'amber' : 'cyan');
      ui.flash(`${g.name} ${meta?.overcharged ? 'overcharged ' : ''}updraft! Jetpack & Exo-Dash recharged`);
    },
    onRoverLaunch: (g, meta) => {
      exoFx?.triggerSlam(new THREE.Vector3(g.x, g.y + 0.4, g.z), meta?.overcharged ? 1.2 : 0.95);
      sound.play('geyserLaunch', { gain: 0.95, pitch: meta?.isSpeeder ? 1.08 : 0.85 });
      gamepad?.rumble(0.65, 0.85, 220);
      shake = Math.max(shake, 0.16);
      const isNew = codex.unlockMilestone('geyser');
      if (isNew) refreshProgress();
      pip?.react('geyserFirst');
      const title = meta?.overcharged
        ? 'SUPER-GEYSER LAUNCH'
        : meta?.isSpeeder
          ? 'SPEEDER GEYSER LAUNCH'
          : 'ROVER GEYSER LAUNCH';
      ui.showStyle(title, 'TURBO FULL · AIRBORNE!', 'amber');
    },
  });
  if (worldEvents) {
    const outEvt = outside.group.visible && inOpen() && camera.position.y < SPACE_AT;
    worldEvents.update(awake && !fade ? dt : 0, t, {
      enabled: outEvt && !speedrunActive && (controls.mode === 'walk' || controls.mode === 'drive'),
      visible: outside.group.visible,
      anchor: controls.mode === 'drive' ? activeGroundVehicle().group.position : controls.pos,
      storm: weather?.state === 'storm',
    });
  }
  if (fieldDispatches && outside) {
    const playerPos = controls.mode === 'drive' ? activeGroundVehicle().group.position : controls.pos;
    fieldDispatches.update(awake && !fade ? dt : 0, {
      outdoors: outside.group.visible && inOpen() && camera.position.y < SPACE_AT && (controls.mode === 'walk' || controls.mode === 'drive'),
      playerPos,
      inCutscene: Boolean(dawn?.running || comms?.carding),
      activeOperation: Boolean(getLastLightOp()?.tracking),
      activeRaid: Boolean(encounters?.active),
      cryoIntro: Boolean(intro?.running),
      skyRun: Boolean(skyRun?.active),
      modalOpen: Boolean(ui?.hasOpenModal?.() || ui?.codexOpen || ui?.helpOpen || ui?.menuOpen),
      speedrun: Boolean(speedrunActive),
      inSpace: camera.position.y >= SPACE_AT || Boolean(deepSpace?.active),
    });
    ui?.setDispatchSummary?.(fieldDispatches.hudSummary());
  }
  // Exocraft Rover Roof-Mounted Pulse/Mining Turret & Turbo Ram!
  if (roverTurretCool > 0) roverTurretCool = Math.max(0, roverTurretCool - dt);
  if (roverRamCool > 0) roverRamCool = Math.max(0, roverRamCool - dt);
  if (controls.mode === 'drive' && !activeGroundVehicle()?.isSpeeder && awake && !fade && !ui.photoMode && roverParts?.turretYaw) {
    camera.getWorldDirection(_camFwd);
    const desiredWorldYaw = Math.atan2(-_camFwd.z, _camFwd.x);
    const roverYaw = (rover.heading ?? 0) + (rover.driftAngle ?? 0);
    let relYaw = desiredWorldYaw - roverYaw;
    if (Number.isFinite(relYaw)) {
      while (relYaw > Math.PI) relYaw -= Math.PI * 2;
      while (relYaw < -Math.PI) relYaw += Math.PI * 2;
      roverParts.turretYaw.rotation.y = damp(roverParts.turretYaw.rotation.y, relYaw, 10, dt);
    }
    roverParts.turretPitch.rotation.z = damp(roverParts.turretPitch.rotation.z, clamp(Math.asin(clamp(_camFwd.y, -0.5, 0.65)), -0.35, 0.6), 10, dt);

    // Rover Turbo Ram: boosting at speed into Wardens, Frontier Raiders, or explosive barrels deals 38 kinetic dmg!
    if ((rover.boosting || rover.surgeTimer > 0) && Math.abs(rover.speed) > 15 && roverRamCool <= 0) {
      let rammed = false;
      if (wardens?.members) {
        for (const w of wardens.members) {
          if (w.dead) continue;
          const d = Math.hypot(w.pos.x - rover.group.position.x, w.pos.z - rover.group.position.z);
          if (d < 4.0 && Math.abs(w.pos.y - rover.group.position.y) < 4.0) {
            roverRamCool = 0.65;
            wardens.damage(w, 38, { crit: true });
            w.primed = 6.0;
            w.vel.addScaledVector(rover.forward, 18);
            exoFx?.triggerSlam(w.pos, 0.85);
            sound.play('exoSlamHit', { gain: 0.95 });
            gamepad?.rumble(0.75, 0.85, 200);
            shake = Math.max(shake, 0.18);
            kitHud?.hitMark?.(true);
            kitHud?.damagePop?.(38, { crit: true });
            ui.showStyle('ROVER TURBO RAM', '38 DMG · WARDEN PRIMED', 'amber');
            rammed = true;
            break;
          }
        }
      }
      if (!rammed && encounters?.foes) {
        for (const f of encounters.foes) {
          if (f.dead) continue;
          const d = Math.hypot(f.pos.x - rover.group.position.x, f.pos.z - rover.group.position.z);
          if (d < 4.2 && Math.abs(f.pos.y - rover.group.position.y) < 4.0) {
            roverRamCool = 0.65;
            const dmg = encounters.damage(f, 38, { crit: true, dir: rover.forward });
            f.primed = 6.0;
            f.vel?.addScaledVector?.(rover.forward, 18);
            exoFx?.triggerSlam(f.pos, 0.85);
            sound.play('exoSlamHit', { gain: 0.95 });
            gamepad?.rumble(0.75, 0.85, 200);
            shake = Math.max(shake, 0.18);
            kitHud?.hitMark?.(true);
            kitHud?.damagePop?.(dmg, { crit: true, worldPos: f.pos, camera });
            ui.showStyle('ROVER TURBO RAM', `${dmg} CRIT · RAIDER PRIMED`, 'amber');
            rammed = true;
            break;
          }
        }
      }
      if (!rammed && encounters?.barrels) {
        for (const b of encounters.barrels) {
          if (!b.active) continue;
          const d = Math.hypot(b.pos.x - rover.group.position.x, b.pos.z - rover.group.position.z);
          if (d < 3.6 && Math.abs(b.pos.y - rover.group.position.y) < 3.8) {
            roverRamCool = 0.65;
            encounters.detonateBarrel(b, { wardens });
            shake = Math.max(shake, 0.22);
            break;
          }
        }
      }
    }

    // Rover Roof Turret Fire (LMB / touch fire / Digit1 / PS5 R1 while driving)
    if (controls.turretFire && roverTurretCool <= 0 && gear) {
      const rMods = rover?.exocraftMods || {};
      const rDmgMul = rMods.weaponDmgMul ?? 1;
      const rCryoSec = rMods.weaponCryoSec ?? 0;
      const rBoostGain = rMods.shatterBoostGain ?? 0;
      roverTurretCool = 0.24 * (rMods.weaponHeatMul ?? 1);
      roverParts.turretPitch.updateMatrixWorld(true);
      const origin = new THREE.Vector3(0.95, 0, 0).applyMatrix4(roverParts.turretPitch.matrixWorld);
      const aimDir = _camFwd.clone().normalize();
      const { foe, encHit, geoHit, dep, point: endPt, obstacle, hit } = gear.traceShot(camera.position, aimDir, origin, 75, 0.1);
      gear.fx.lance(origin, endPt, 'rover', 1.2);
      if (hit) gear.impact(endPt, aimDir, 'rover', obstacle, (foe || encHit) ? 'armor' : 'ground', 1.2);
      sound.play('blaster', { gain: 0.65, pitch: 0.82 + Math.random() * 0.1 });
      gamepad?.rumble(0.22, 0.35, 65);
      if (encHit?.barrel) {
        encounters?.detonateBarrel(encHit.barrel, { wardens });
        if (rBoostGain > 0 && rover) rover.boostFuel = Math.min(1, rover.boostFuel + rBoostGain);
        kitHud?.hitMark?.(true);
      } else if (encHit?.foe) {
        const dmg = encounters.damage(encHit.foe, Math.round(24 * rDmgMul), { crit: Boolean(encHit.crit), dir: aimDir, element: rCryoSec > 0 ? 'cryo' : undefined });
        if (rCryoSec > 0) encHit.foe.cryoT = Math.max(encHit.foe.cryoT || 0, rCryoSec);
        kitHud?.hitMark?.(Boolean(encHit.crit));
        kitHud?.damagePop?.(dmg, { crit: Boolean(encHit.crit), element: rCryoSec > 0 ? 'cryo' : null, worldPos: endPt, camera });
        if (encHit.foe.primed > 0) gear._shatter?.(encHit.foe);
      } else if (foe) {
        const dmg = Math.round((foe.crit ? 36 : 24) * rDmgMul);
        wardens.damage(foe.warden, dmg, { crit: Boolean(foe.crit), dir: aimDir, point: endPt });
        if (rCryoSec > 0) foe.warden.cryoT = Math.max(foe.warden.cryoT || 0, rCryoSec);
        kitHud?.hitMark?.(Boolean(foe.crit));
        kitHud?.damagePop?.(dmg, { crit: Boolean(foe.crit), element: rCryoSec > 0 ? 'cryo' : null });
        if (foe.warden.primed > 0) gear._shatter?.(foe.warden);
      } else if (geoHit) {
        worldEvents.damageGeode(geoHit.geode, Math.round(25 * rDmgMul), pack, (it, q) => kitHud?.gain?.(it, q));
        if (rBoostGain > 0 && rover) rover.boostFuel = Math.min(1, rover.boostFuel + rBoostGain);
        kitHud?.hitMark?.(true);
      } else if (dep) {
        if (dep.vault) wardens.provoke(dep.vault);
        const take = Math.min(4, pack.room(dep.item));
        if (take > 0) {
          const got = deposits.take(dep, take);
          if (got > 0) {
            gear.bankOre(dep.item, got);
            if (rBoostGain > 0 && rover) rover.boostFuel = Math.min(1, rover.boostFuel + rBoostGain * 0.5);
            sound.play('mineChip', { gain: 0.55, pitch: 1.05 });
          }
        }
      } else if (obstacle?.barricade && encounters?.damageBarricade) {
        encounters.damageBarricade(obstacle.barricade, Math.round(24 * rDmgMul));
        kitHud?.hitMark?.(false);
      }
    }
    // Exocraft Grav-Scoop Ore Magnet pulls nearby frontier loot orbs while driving
    const vehActive = activeGroundVehicle();
    const magRange = vehActive?.exocraftMods?.magnetRange ?? 0;
    if (magRange > 0 && encounters?.orbs && vehActive?.group?.position) {
      const vp = vehActive.group.position;
      for (const orb of encounters.orbs) {
        if (!orb.active || !orb.pos) continue;
        const dx = vp.x - orb.pos.x, dy = vp.y + 1.0 - orb.pos.y, dz = vp.z - orb.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < magRange && dist > 1.0) {
          const pull = (18 + (magRange - dist) * 0.7) * dt / dist;
          orb.pos.x += dx * pull;
          orb.pos.y += dy * pull;
          orb.pos.z += dz * pull;
        }
      }
    }
  }
  if (baseStormSurgeT > 0) baseStormSurgeT = Math.max(0, baseStormSurgeT - dt);
  if (slideRamCool > 0) slideRamCool = Math.max(0, slideRamCool - dt);
  if (hitstopT > 0) hitstopT = Math.max(0, hitstopT - dt);
  if (reflexT > 0) reflexT = Math.max(0, reflexT - dt);
  if (awake && !fade && controls.mode === 'walk' && controls.sliding && slideRamCool <= 0 && gear && inOpen()) {
    const ramHit = gear.slideRam(controls.pos, controls.slideDirX, controls.slideDirZ);
    if (ramHit) {
      slideRamCool = 0.55;
      exoFx?.triggerSlam(ramHit.pos, 0.72);
      shake = Math.max(shake, 0.14);
    }
  }
  if (weather) {
    const outNow = outside.group.visible && inOpen() && camera.position.y < SPACE_AT;
    const strikeTargets = [];
    if (frontier?.awakened && frontier.monolithPos) {
      strikeTargets.push({ kind: 'monolith', pos: frontier.monolithPos, target: frontier });
    }
    if (frontier?.geysers) {
      for (const g of frontier.geysers) strikeTargets.push({ kind: 'geyser', pos: { x: g.x, y: g.y, z: g.z }, target: g });
    }
    if (baseBuild?.items) {
      for (const item of baseBuild.items) {
        if (item.kind === 'reactor') strikeTargets.push({ kind: 'reactor', pos: item.pos, target: item });
      }
    }
    weather.update(awake && !fade ? dt : 0, t, {
      visible: outside.group.visible,
      outdoors: outNow,
      anchor: controls.pos,
      targets: strikeTargets,
      onEvent: (ev, data) => {
        if (ev === 'state') {
          sound.play('stormWarn', { gain: 0.75 });
          if (data.state === 'storm') { codex.unlockLog('storm'); pip?.react('stormFirst'); }
          ui.showToast(
            data.state === 'storm' ? '⚡ CRYSTAL STORM ACTIVE' : '⚡ ION SQUALL INCOMING',
            data.state === 'storm'
              ? `Supercharged atmosphere: +${weather.peakBonusPct.jetpack}% jetpack efficiency & +${weather.peakBonusPct.mining}% mining speed!`
              : 'Charged dust rising across Serath · jetpack & mining bonuses active.',
            data.state === 'storm' ? 'amber' : 'cyan',
          );
          screenMgr?.markAllDirty();
        } else if (ev === 'thunder') {
          sound.play('stormThunder', { gain: 0.55 + data.intensity * 0.35 });
          gamepad?.rumble(0.35 * data.intensity, 0.25 * data.intensity, 180);
        } else if (ev === 'strike' && data?.pos) {
          if (data.targetKind === 'monolith' && frontier?.triggerMonolithSurge?.(12)) {
            sound.play('stormStrike', { at: data.pos, ref: 40, gain: 0.9 });
            ui.showStyle('MONOLITH STORM SURGE', 'BASE GRIDS SUPERCHARGED · 12s', 'amber');
          } else if (data.targetKind === 'geyser' && frontier?.overchargeGeyser?.(data.target, 16)) {
            sound.play('stormStrike', { at: data.pos, ref: 32, gain: 0.78 });
          } else if (data.targetKind === 'reactor') {
            baseStormSurgeT = Math.max(baseStormSurgeT, 10);
            sound.play('stormStrike', { at: data.pos, ref: 36, gain: 0.85 });
            ui.showStyle('REACTOR OVERCHARGED', 'ARC TURRETS ACTIVE · 10s', 'cyan');
          } else if (data.targetKind === 'terrain' && weather.state === 'storm' && !speedrunActive && worldEvents && !worldEvents.active) {
            worldEvents.spawn('stormCrystal', controls.pos, { exactPos: data.pos });
          }
        }
      },
    });
    controls.stormIntensity = outNow ? weather.intensity : 0;
    outside?.setStormTint?.(outNow ? weather.intensity : 0);
    if (lightningLight) {
      const boltPower = outNow && weather.flash > 0.02 && weather.lastStrike?.pos ? weather.flash * 42 : 0;
      if (boltPower > 0) {
        lightningLight.position.set(weather.lastStrike.pos.x, weather.lastStrike.pos.y + 18, weather.lastStrike.pos.z);
      }
      lightningLight.intensity = boltPower;
    }
    if (gear) {
      controls.jetBurn = gear.jetBurn * (outNow ? weather.jetpackMul : 1);
      controls.dashRecharge = gear.dashRecharge / (outNow ? weather.dashMul : 1);
      gear.stormMiningMul = outNow ? weather.miningMul : 1;
    }
    const wantSquallBody = Boolean(outNow && weather.state === 'squall');
    if (wantSquallBody !== lastSquallBody) {
      lastSquallBody = wantSquallBody;
      document.body.classList.toggle('weather-squall', wantSquallBody);
    }
    const wantStormBody = Boolean(outNow && weather.state === 'storm');
    if (wantStormBody !== lastStormBody) {
      lastStormBody = wantStormBody;
      document.body.classList.toggle('weather-storm', wantStormBody);
    }
    if (outNow && weather.intensity >= 0.4 && controls.jetting && !codex.milestones.has('stormrider')) {
      codex.unlockMilestone('stormrider');
      refreshProgress();
    }
    ui.setWeather(outNow && weather.intensity >= 0.22 ? {
      state: weather.state,
      label: weather.label,
      jetpackMul: weather.jetpackMul,
    } : null);
  }
  ui.setRoverGauge(controls.mode === 'drive' ? (() => {
    const veh = activeGroundVehicle();
    return {
      isSpeeder: Boolean(veh.isSpeeder),
      speed: veh.speed,
      fuel: veh.boostFuel,
      hot: veh.boosting || veh.surgeTimer > 0,
      low: veh.boostLock || veh.boostFuel < 0.22,
      drift: veh.drifting ? veh.driftCharge : 0,
      driftReady: veh.drifting && veh.driftCharge >= (veh.isSpeeder ? 0.4 : 0.45),
      cannonHeat: veh.isSpeeder ? veh.cannonHeat : 0,
      cannonOverheated: veh.isSpeeder ? veh.cannonOverheated : false,
      cannonOverclock: veh.isSpeeder ? veh.cannonOverclock : 0,
      canVent: veh.isSpeeder ? veh.canVentCannons : false,
    };
  })() : null);

  // The field kit & Wardens (Wardens engage both on foot AND when you roll up in the Exocraft Rover!)
  const live = awake && !fade && (controls.mode === 'walk' || controls.mode === 'drive' || controls.mode === 'ride');
  const wardenTarget = controls.mode === 'drive' ? activeGroundVehicle().group.position : controls.pos;
  const wardensInRealm = inAir && !deepSpace?.active;
  const wardensVisible = outside.group.visible;
  const combatDt = hitstopT > 0 ? 0
    : quickWheel?.open ? dt * 0.22
      : (reflexT > 0 || actionSkills?.chronoActive) ? dt * 0.38
        : dt;
  wardens?.update(awake && !fade && wardensInRealm ? combatDt : 0, t, {
    target: wardenTarget,
    exposed: live && (controls.canDrop || controls.mode === 'drive'),
    visible: wardensVisible,
    simulate: wardensInRealm,
    outdoors: outdoors || controls.mode !== 'walk',
  });
  if (encounters) {
    const outEnc = outside.group.visible && inOpen() && camera.position.y < SPACE_AT;
    const opActive = Boolean(operationRunner?.isRunning());
    if (opActive && awake && !fade && wardensInRealm && !controls.frozen) {
      operationRunner.tick(combatDt, {
        playerPos: controls.mode === 'drive' ? activeGroundVehicle().group.position : controls.pos,
        hostilesRemaining: encounters.livingCount(),
      });
    }
    operationArena?.update(awake && !fade && wardensInRealm ? combatDt : 0, t, {
      visible: outside.group.visible && Boolean(operationRunner?.isRunning()),
      outOfPerimeter: Boolean(operationRunner?.outOfPerimeter),
    });
    dispatchProps?.update(awake && !fade && wardensInRealm ? dt : 0, t, {
      visible: outside.group.visible && camera.position.y < SPACE_AT && Boolean(fieldDispatches?.active),
      job: fieldDispatches?.active || null,
      playerPos: controls.mode === 'drive' ? activeGroundVehicle().group.position : controls.pos,
    });
    if (glimmerCompanion) {
      glimmerCompanion.update(awake && !fade && wardensInRealm ? dt : 0, t, {
        visible: outside.group.visible && inOpen() && camera.position.y < SPACE_AT,
        playerPos: controls.mode === 'drive' ? activeGroundVehicle().group.position : controls.pos,
        playerYaw: controls.yaw,
        deposits,
        patrols,
        worldEvents,
      });
      if (gear) gear.companionLuck = Boolean(glimmerCompanion.hasLuck);
    }
    encounters.update(awake && !fade && wardensInRealm ? combatDt : 0, t, {
      visible: outside.group.visible,
      enabled: outEnc && !speedrunActive && pack.has('blaster') && (controls.mode === 'walk' || controls.mode === 'drive'),
      anchor: controls.mode === 'drive' ? activeGroundVehicle().group.position : controls.pos,
      night,
      baseCount: baseBuild?.items.length ?? 0,
      visor: Boolean(outEnc && controls.mode === 'walk' && controls.adsActive && !buildMode?.active),
      eyePos: camera.position,
    });
    if (patrols) {
      const patrolPos = controls.mode === 'drive' ? activeGroundVehicle().group.position : controls.pos;
      const crouching = controls.mode === 'walk' && (controls.keys.has('KeyC') || controls.sliding || controls.touchSlideActive);
      patrols.update(awake && !fade && wardensInRealm ? combatDt : 0, t, {
        visible: outside.group.visible,
        enabled: outEnc && !speedrunActive && (controls.mode === 'walk' || controls.mode === 'drive'),
        playerPos: patrolPos,
        playerEyePos: controls.mode === 'walk' ? camera.position : patrolPos,
        crouching,
        obstacles: controls._getObstacleIndex?.() ?? controls.obstacles,
        night,
        reducedMotion,
      });
    }
    encounterHudEl ??= document.getElementById('encounterHud');
    const ehud = encounterHudEl;
    if (ehud) {
      const hudAllowed = !controls.frozen && !isWorldHudSuppressed() && (controls.mode === 'walk' || controls.mode === 'drive');
      const opHud = opActive ? operationRunner.getHudState({ hostilesRemaining: encounters.livingCount() }) : null;
      const est = hudAllowed ? (opHud ?? encounters.getHudState(camera)) : null;
      const pst = !est && hudAllowed ? patrols?.getHudState?.() : null;
      const hideEnc = (!est && !pst) || !outEnc;
      if (ehud.hidden !== hideEnc) ehud.hidden = hideEnc;
      if (!hideEnc) {
        const nextLabel = est ? est.label : pst.label;
        if (ehud.textContent !== nextLabel) ehud.textContent = nextLabel;
        const isNight = Boolean(est?.nightfall);
        const isSusp = Boolean(pst && pst.state === 'suspicious');
        const isAlert = Boolean(pst && pst.state === 'alerted');
        if (ehud.classList.contains('night') !== isNight) ehud.classList.toggle('night', isNight);
        if (ehud.classList.contains('patrol-suspicious') !== isSusp) ehud.classList.toggle('patrol-suspicious', isSusp);
        if (ehud.classList.contains('patrol-alerted') !== isAlert) ehud.classList.toggle('patrol-alerted', isAlert);
        if (pst) ehud.style.setProperty('--patrol-fill', `${Math.round(pst.fill * 100)}%`);
        else ehud.style.removeProperty('--patrol-fill');
      }
    }
  }
  biomes?.update(awake && !fade ? dt : 0, t, outside.group.visible, sunNow(), outdoorFx);
  if (biomes && awake && !fade && outside.group.visible && inOpen()) {
    biomes.checkArchBoost({
      controls,
      vehicle: controls.mode === 'drive' ? activeGroundVehicle() : null,
      onBoost: (_ar, meta) => {
        if (gear) {
          gear._overclockT = Math.max(gear._overclockT || 0, 3.0);
          gear._overclockMax = Math.max(gear._overclockMax || 3.5, 3.0);
        }
        breachDeck?.addRam(20);
        actionSkills?.addCharge(12);
        bountyBoard?.record('archBoost', 1);
        speedFx = Math.max(speedFx, 0.95);
        screenFlash = Math.max(screenFlash, 0.28);
        sound.play('choirGate', { gain: 0.88 });
        gamepad?.rumble(0.45, 0.8, 160);
        ui.showStyle('CHOIR SLIPSTREAM', meta?.isVehicle ? 'TURBO FULL · OVERCLOCK' : '+2 FLOW · OVERCLOCK · FULL JET', 'cyan');
      },
    });
  }
  const stormSurgeActive = Boolean(frontier?.stormSurgeActive || baseStormSurgeT > 0);
  baseBuild?.update(awake && !fade ? dt : 0, t, {
    visible: outside.group.visible,
    controls: awake && !fade ? controls : null,
    gear,
    rover: controls.vehicle === rover ? rover : null,
    speeder: controls.vehicle === speeder ? speeder : null,
    wardens,
    encounters,
    deposits,
    geysers: frontier,
    visorScanner,
    stormSurge: stormSurgeActive,
    turretElement: gear?.frame?.element || null,
    pack,
    onTurretFire: (muzzle, targetPos, _turret, meta) => {
      gear?.fx?.lance(muzzle, targetPos, meta?.stormArc ? 'lance' : 'turret', meta?.stormArc ? 1.3 : 1.1);
      if (meta?.arcChainPos) gear?.fx?.lance(targetPos, meta.arcChainPos, 'lance', 0.9);
      sound?.play(meta?.stormArc ? 'arcChain' : 'turretFire', { at: muzzle, ref: 30, gain: 0.65 });
    },
    onLaunch: (_o, isVeh) => {
      sound.play('geyserLaunch', { gain: 0.9, pitch: isVeh ? 0.88 : 1.1 });
      gamepad?.rumble(0.5, 0.75, 170);
      ui.showStyle('JUMP-PAD LAUNCH', isVeh ? 'VEHICLE AIRBORNE' : 'JET & DASH FULL', 'cyan');
    },
    onHarvest: (deposited) => {
      sound.play('mineChip', { gain: 0.6, pitch: 1.15 });
      for (const [it, q] of Object.entries(deposited)) if (q > 0) kitHud?.gain?.(it, q);
      const banked = [
        deposited.quartz > 0 && `+${deposited.quartz} QUARTZ`,
        deposited.sungold > 0 && `+${deposited.sungold} GOLD`,
      ].filter(Boolean).join(' · ');
      ui.showStyle('AUTO-HARVESTER', banked, 'amber');
    },
    onPackFull: () => {
      ui.flash('Auto-Harvester ready · Field Pack full. Free a slot to collect.');
    },
    onDoorSlide: (door, opening) => {
      sound.play('doorSlide', { at: door.pos, ref: 18, gain: 0.45, pitch: opening ? 1.08 : 0.9 });
    },
    onSiloFill: (added, silo) => {
      sound.play('siloCollect', { at: silo.pos, ref: 24, gain: 0.42, pitch: 1.15 });
    },
  });
  if (buildMode?.active) {
    if (!inOpen() || controls.mode !== 'walk') {
      buildMode.toggle(false);
    } else {
      buildMode.update(dt, t, { camera, controls, pack, deposits, geysers: frontier });
    }
    syncBuildHud();
  }
  breachDeck?.update(awake && !fade ? dt : 0, {
    overclock: gear?.overclock ?? 0,
    flow: controls.parkourFlow ?? 0,
    tractorBoost: Boolean(wingman?.tractorActive || phaseRifts?.resonanceActive),
    mutatorRamMul: operationRunner?.isRunning() ? (operationRunner.mutatorEffects?.ramRegenMul || 1) : 1,
  });
  actionSkills?.update(awake && !fade ? dt : 0, t, {
    visible: outside.group.visible && !ui.photoMode,
    outdoors: Boolean(outside.group.visible && inOpen() && camera.position.y < SPACE_AT),
    gear,
    controls,
    wardens,
    encounters,
    visorScanner,
    breachDeck,
    fx: gear?.fx,
    sound,
  });
  if (controls) {
    controls.chronoSpeedMul = actionSkills?.speedBonus ?? 1;
    controls.phaseLiftMul = phaseRifts?.trialActive ? 1.35 : 1;
  }
  if (phaseRifts) {
    const riftActorPos = controls.mode === 'drive' ? activeGroundVehicle()?.group?.position : controls.pos;
    phaseRifts.update(awake && !fade ? dt : 0, t, {
      visible: outside.group.visible && camera.position.y < SPACE_AT,
      playerPos: awake && !fade && inOpen() ? riftActorPos : null,
      onShard: ({ shard, collected, total }) => {
        controls.dashCharges = controls.dashMax;
        controls.jetFuel = Math.min(1, (controls.jetFuel ?? 0) + 0.35);
        controls.parkourFlow = Math.min(5, (controls.parkourFlow || 0) + 1);
        controls.parkourFlowTimer = Math.max(controls.parkourFlowTimer || 0, FLOW_SECONDS);
        actionSkills?.addCharge(15);
        bountyBoard?.record('riftShard', 1);
        sound.play('riftShard', { gain: 0.85, pitch: 0.92 + collected * 0.1 });
        gamepad?.rumble(0.28, 0.52, 95);
        screenFlash = Math.max(screenFlash, 0.18);
        ui.showStyle(`${shard.polarity.toUpperCase()} SHARD ${collected}/${total}`, 'DASH & JET REFILLED · +FLOW', shard.polarity === 'solar' ? 'amber' : 'cyan');
      },
      onComplete: ({ rift, firstTime, clearTime, reward }) => {
        codex.harmonizeRift(rift.id);
        codex.unlockLog('phaseRift');
        codex.unlockMilestone('phaseRift');
        if (codex.phaseRifts.size >= PHASE_RIFT_SITES.length) codex.unlockMilestone('riftMaster');
        trophies?.sync(codex);
        if (firstTime && reward) {
          for (const [it, q] of Object.entries(reward)) {
            const took = pack.add(it, q);
            if (took > 0) kitHud?.gain?.(it, took);
          }
        }
        sound.play('riftComplete', { gain: 0.98 });
        gamepad?.rumble(0.7, 0.9, 280);
        screenFlash = Math.max(screenFlash, 0.5);
        shake = Math.max(shake, 0.24);
        ui.showToast(
          `${rift.shortName.toUpperCase()} HARMONIZED (${clearTime.toFixed(1)}s)`,
          firstTime
            ? 'Split-Polarity Rift stabilized · +25 Sungold, +20 Beryl, +1 Core · Phase Prism Relic lit at Kestrel!'
            : `Phase Resonance active for 12s (+25% fire rate · +4/s Suit RAM).`,
          'cyan',
        );
        refreshProgress();
      },
      onFail: ({ rift, collected }) => {
        ui.flash(`${rift.shortName} collapsed (${collected}/5 shards) — return to the gate to retry.`);
      },
      onResonancePass: (rift) => {
        breachDeck?.addRam(20);
        actionSkills?.addCharge(15);
        sound.play('choirGate', { gain: 0.8, pitch: 1.12 });
        ui.showStyle('PHASE RESONANCE', `${rift.shortName.toUpperCase()} · +25% FIRE RATE · 12s`, 'cyan');
      },
    });
  }
  if (skyRails) {
    skyRails.update(awake && !fade ? dt : 0, t, {
      visible: outside.group.visible && camera.position.y < SPACE_AT,
      controls,
      sound,
      actionSkills,
      onStyle: (t1, t2, tone) => ui.showStyle(t1, t2, tone),
      onTraverse: (line) => {
        const first = codex.recordSkyRail(line.id);
        trophies?.sync(codex);
        bountyBoard?.record('flow', 1);
        gamepad?.rumble(0.55, 0.8, 220);
        screenFlash = Math.max(screenFlash, 0.34);
        ui.showToast(
          `${line.shortName} TRAVERSED`,
          first
            ? `${line.route} logged · Rail Crest Relic lit at Kestrel Outpost!`
            : `${line.route} · Sky-Rail Launch active!`,
          'cyan',
        );
        refreshProgress();
      },
    });
  }
  if (skyIslands) {
    skyIslands.update(awake && !fade ? dt : 0, t, {
      visible: outside.group.visible && camera.position.y < SPACE_AT,
      controls: awake && !fade && inOpen() ? controls : null,
      sound,
      onUpdraft: (isl) => {
        ui.showStyle('AETHER UPDRAFT', `ASCENDING TO ${isl.shortName.toUpperCase()}`, 'cyan');
        gamepad?.rumble(0.28, 0.5, 110);
      },
    });
  }
  if (choirVaults) {
    choirVaults.update(awake && !fade ? dt : 0, t, {
      visible: outside.group.visible && camera.position.y < SPACE_AT,
      playerPos: awake && !fade && inOpen() ? controls.pos : null,
      onOvercharge: (v) => {
        if (gear) gear.shield = gear.shieldMax;
        breachDeck?.addRam?.(100);
        actionSkills?.addCharge?.(25);
        wanted?.update?.(0.016, { shrineReset: true });
        sound.play('vaultOvercharge', { gain: 0.88 });
        gamepad?.rumble(0.28, 0.48, 120);
        ui.showStyle(`${v.shortName.toUpperCase()} SURGE`, 'FULL SHIELD · FULL RAM · +25% SKILL', 'cyan');
      },
    });
  }
  if (colossus) {
    const outCol = outside.group.visible && camera.position.y < SPACE_AT && !speedrunActive;
    colossus.update(awake && !fade && wardensInRealm ? combatDt : 0, t, {
      visible: outCol,
      playerPos: awake && !fade && inOpen() && controls.mode === 'walk' ? controls.pos : null,
      playerAirborne: Boolean(controls && !controls.grounded),
      wantedTier: wanted?.tier ?? 0,
      onAttackHit: (hit) => {
        if (gear && !fade && inOpen()) {
          gear.hurt(hit.dmg);
          damagePulse = Math.max(damagePulse, 0.72);
          shake = Math.max(shake, 0.28);
          ui.showStyle('COLOSSUS IMPACT', hit.kind === 'stomp' ? 'JUMP THE SHOCKWAVE!' : hit.kind === 'lance' ? 'DASH / JUMP LANCE!' : 'EVADE MORTARS!', 'crimson');
        }
      },
    });
  }
  if (wanted) {
    const outWanted = outside.group.visible && inOpen() && camera.position.y < SPACE_AT && !speedrunActive;
    const safeHub = !inOpen() || Boolean(baseBuild?.isInsideHab?.(controls?.pos));
    const cloaked = Boolean((gear?.camoTimer ?? 0) > 0);
    const activeHostiles = Boolean(colossus?.engaged || (encounters?.foes?.some((f) => !f.dead && controls?.pos && f.pos.distanceTo(controls.pos) < 38)));
    wanted.update(awake && !fade ? dt : 0, {
      outdoors: outWanted,
      safeZone: safeHub,
      cloaked,
      inCombatLos: activeHostiles,
    });
  }
  if (medStimTimer > 0 && awake && !fade && !menu.pauseOpen) {
    medStimTimer = Math.max(0, medStimTimer - dt);
    if (gear) {
      gear.medStimTimer = medStimTimer;
      if (medStimTimer <= 0) gear.refresh();
    }
  }
  if (combatFlow) {
    const flowSnap = combatFlow.update(awake && !fade ? dt : 0, { paused: menu.pauseOpen });
    ui.setStyleRank?.(flowSnap);
    ui.setLastStand?.(flowSnap);
    if (flowSnap.heartbeat) sound.play('lastStandBeat', { gain: 0.72 });
  }
  if (crucibleRunner) {
    crucibleRunner.update(awake && !fade ? dt : 0, { paused: menu.pauseOpen });
    crucibleArena?.update(awake && !fade ? dt : 0, t, {
      visible: outside.group.visible && camera.position.y < SPACE_AT,
      crucibleState: crucibleRunner.state(),
      playerPos: awake && !fade && inOpen() ? controls.pos : null,
      controls,
    });
  }
  if (phaseShift) {
    const outPhase = outside.group.visible && camera.position.y < SPACE_AT;
    phaseShift.update(awake && !fade ? dt : 0, t, { visible: outPhase });
    const showPhaseHud = outPhase && inOpen() && !ui.photoMode && !speedrunActive && !buildMode?.active && !isTouch && (controls.mode === 'walk' || controls.mode === 'drive');
    ui.setPhaseShift?.(showPhaseHud ? { visible: true, polarity: phaseShift.polarity, claimed: phaseShift.claimedCount } : null);
    if (controls && inOpen() && controls.mode === 'walk') {
      const mutGrav = operationRunner?.isRunning() ? (computeMutatorEffects?.(operationRunner.mutators)?.gravityMul ?? 1) : 1;
      controls.gravityMul = mutGrav * (phaseShift.combatModifiers().gravityMul || 1);
    }
  }
  if (convoy) {
    const outConvoy = outside.group.visible && camera.position.y < SPACE_AT && !speedrunActive;
    const convPlayerPos = awake && !fade && inOpen()
      ? (controls.mode === 'drive' ? activeGroundVehicle()?.group?.position : controls.mode === 'walk' ? controls.pos : null)
      : null;
    convoy.update(awake && !fade && wardensInRealm ? combatDt : 0, t, {
      visible: outConvoy,
      playerPos: convPlayerPos,
      onHitPlayer: (hit) => {
        if (gear && !fade && inOpen() && controls.mode === 'walk') {
          gear.hurt(hit.damage);
          damagePulse = Math.max(damagePulse, 0.55);
          shake = Math.max(shake, 0.16);
        }
      },
    });
    ui.setConvoyHud?.(outConvoy && !ui.photoMode ? convoy.status() : null);
  }
  if (lootBeams) {
    const outLoot = outside.group.visible && camera.position.y < SPACE_AT;
    const lootPlayerPos = awake && !fade && inOpen()
      ? (controls.mode === 'drive' ? activeGroundVehicle()?.group?.position : controls.pos)
      : null;
    const tractorBonus = codex?.wingmanMode === 'tractor' ? 7 : 0;
    const scannerBonus = baseBuild?.items?.some((it) => it.kind === 'scanner' && it.powered) ? 6 : 0;
    const exoMagnet = controls?.mode === 'drive' ? (computeExocraftMods?.(codex)?.magnetRange || 0) * 0.45 : 0;
    lootBeams.update(awake && !fade ? dt : 0, t, {
      visible: outLoot,
      playerPos: lootPlayerPos,
      magnetBonus: tractorBonus + scannerBonus + exoMagnet,
      onCollect: (drop) => {
        if (pack && drop.rewards) {
          for (const [it, q] of Object.entries(drop.rewards)) {
            const took = pack.add(it, q);
            if (took > 0) kitHud?.gain?.(it, took);
          }
        }
        if (drop.masteryXp) grantMasteryXp?.(codex, drop.masteryXp);
        if (drop.anointment) {
          const rolled = rollAnointment?.(Date.now(), { guaranteeMinRarity: 'overclocked' });
          if (rolled) grantAnointment?.(codex, codex.armory?.equipped || 'rook', rolled);
        }
        sound.play(drop.rarity?.cue || 'lootCollect', { gain: drop.rarity?.id === 'mythic' ? 0.94 : 0.78 });
        ui.showStyle(`${drop.rarity?.label || 'LOOT'} COLLECTED`, drop.label || 'EXOTIC CACHE', drop.rarity?.id === 'mythic' ? 'amber' : 'cyan');
        refreshProgress();
      },
    });
  }
  if (fleetFormation) {
    const inOrbitFlight = controls.mode === 'fly' && !shuttle?.landed && (shuttle.space > 0.35 || deepSpace?.active);
    const orbitShow = !deepSpace?.active && camera.position.y > SPACE_AT && camera.position.y <= ABOARD_AT + 40;
    const fl = readFleet?.(codex?.fleet);
    const hostiles = [];
    if (deepSpace?.active) {
      if (deepSpace.dreadnought?.alive) {
        for (const sub of deepSpace.dreadnought.activeTargets?.() || []) {
          if (sub.alive && sub.exposed && sub.pos) hostiles.push({ kind: 'dreadnought', sub, pos: sub.pos, alive: true });
        }
      }
      for (const r of deepSpace.combat?.raiders || []) {
        if (r.alive && r.pos) hostiles.push({ kind: 'deepRaider', target: r, pos: r.pos, alive: true });
      }
    } else if (spaceCombat) {
      for (const rel of spaceCombat.flagship?.relays || []) {
        if (rel.alive && rel.pos) hostiles.push({ kind: 'relay', target: rel, pos: rel.pos, alive: true });
      }
      for (const r of spaceCombat.raiders || []) {
        if (r.alive && r.pos) hostiles.push({ kind: 'raider', target: r, pos: r.pos, alive: true });
      }
    }
    fleetFormation.update(awake && !fade ? dt : 0, t, {
      orbitVisible: orbitShow,
      supportVisible: inOrbitFlight,
      fleetState: fl,
      shuttlePos: shuttle?.pos ?? null,
      hostiles,
      onBroadside: ({ shipId, target, damage }) => {
        sound.play('fleetBroadside', { gain: 0.9 });
        if (target.kind === 'dreadnought' && deepSpace?.dreadnought) {
          deepSpace.dreadnought.hitSubsystem?.(target.sub, damage);
        } else if (target.kind === 'deepRaider' && deepSpace?.combat) {
          deepSpace.combat.hitRaider?.(target.target, damage);
        } else if ((target.kind === 'relay' || target.kind === 'raider') && spaceCombat) {
          spaceCombat.hitRaider?.(target.target, damage);
        }
        const ship = FRIGATE_BY_ID?.[shipId];
        ui.showStyle(`${(ship?.name || 'FRIGATE').toUpperCase()} BROADSIDE`, `ORBITAL RAILGUN SALVO · ${damage} DMG`, 'amber');
      },
      onRepair: ({ shield, hull }) => {
        if (spaceCombat) {
          spaceCombat.shield = Math.min(spaceCombat.maxShield, spaceCombat.shield + shield);
          spaceCombat.hull = Math.min(spaceCombat.maxHull, spaceCombat.hull + hull);
        }
      },
    });
    const availId = fleetFormation.availableSupportShip(fl);
    const activeId = fleetFormation.support.active ? fleetFormation.support.shipId : availId;
    const activeShip = activeId ? FRIGATE_BY_ID?.[activeId] : null;
    ui.setFleetSupportHud?.(inOrbitFlight && !ui.photoMode && (fleetFormation.support.active || Boolean(availId)) ? {
      visible: true,
      active: fleetFormation.support.active,
      shipName: activeShip?.name || 'Escort Frigate',
      role: fleetFormation.support.shipId === 'aegis' ? 'repair' : 'broadside',
      timer: fleetFormation.support.timer,
      cooldown: fleetFormation.support.cooldown,
    } : null);
  }
  if (dynamicScore) {
    const scoreActive = awake && !fade && !menu.pauseOpen && !speedrunActive && !(skyRun?.inStation && skyRun.mode !== 'title');
    dynamicScore.update(scoreActive, {
      styleRankIndex: combatFlow?.rankIndex ?? 0,
      bossActive: Boolean(colossus?.engaged || wardens?.bossActive),
      dreadnoughtEngaged: Boolean(deepSpace?.dreadnought?.engaged),
      crucibleActive: Boolean(crucibleRunner?.active),
      crucibleBoss: Boolean(crucibleRunner?.bossWave),
      convoyEngaged: Boolean(convoy?.engaged),
      inCombat: Boolean(encounters?.active || spaceCombat?.engaged || deepSpace?.combat?.engaged),
      polarity: phaseShift?.polarity || 'solar',
    });
  }
  if (awake && !fade && !menu.pauseOpen && codex?.fleet?.active?.length) {
    const returned = tickFleetExpeditions?.(codex, dt) || [];
    for (const fid of returned) {
      const fr = FRIGATE_BY_ID?.[fid];
      sound.play('fleetComplete', { gain: 0.85 });
      ui.showToast('FRIGATE RETURNED', `${fr?.name || fid} docked at Shearwater — claim debrief in Pilot → Fleet or Cargo Hold!`, 'cyan');
    }
  }
  if (wingman) {
    const outWing = outside.group.visible && inOpen() && camera.position.y < SPACE_AT && !speedrunActive
      && (controls.mode === 'walk' || controls.mode === 'drive');
    const wingPos = controls.mode === 'drive' ? activeGroundVehicle()?.group?.position : controls.pos;
    wingman.update(awake && !fade && wardensInRealm ? combatDt : 0, t, {
      visible: outWing && !ui.photoMode,
      unlocked: Boolean(codex.milestones.has('drone') || codex.gear.has('blaster')),
      playerPos: wingPos,
      playerYaw: controls.yaw,
      gear,
      wardens,
      encounters,
      visorScanner,
      fx: gear?.fx,
      sound,
      onEvent: (ev, data) => {
        if (ev === 'heal' && data?.restored > 0) {
          ui.showStyle('PIP-1 AEGIS', `+${data.restored} SHIELD`, 'cyan');
        } else if (ev === 'zap' && data?.interrupted) {
          ui.showStyle('PIP-1 OVERWATCH', 'CHARGE INTERRUPTED', 'amber');
        }
      },
    });
  }
  const visorOn = visorAllowed() && awake && controls.adsActive && !buildMode?.active;
  let bioHit = null;
  if (visorScanner) {
    camera.getWorldDirection(_camFwd);
    bioHit = visorScanner.update(awake && !fade ? dt : 0, {
      active: visorOn,
      origin: camera.position,
      dir: _camFwd,
      fauna,
      leviathan,
      wardens,
      biomes,
      encounters,
      patrols,
      wonders: frontier,
    });
  }
  if (bioHit?.worldPos && visorOn && !ui.photoMode && !fade && !isWorldHudSuppressed()) {
    const p3 = _navV.copy(bioHit.worldPos).applyMatrix4(camera.matrixWorldInverse);
    if (p3.z < -1.2) {
      p3.applyMatrix4(camera.projectionMatrix);
      if (Math.abs(p3.x) < 0.9 && Math.abs(p3.y) < 0.9) {
        let breachInfo = null;
        if (breachDeck && (bioHit.isHostile || bioHit.isBarrel)) {
          const proto = breachDeck.protocolFor(bioHit);
          breachInfo = {
            ram: breachDeck.ram,
            maxRam: breachDeck.maxRam,
            name: proto.name,
            cost: proto.cost,
            ready: breachDeck.canExecute(bioHit),
            canCycle: !bioHit.isBarrel,
          };
        }
        ui.setVisorBracket({
          x: (p3.x * 0.5 + 0.5) * window.innerWidth,
          y: (-p3.y * 0.5 + 0.5) * window.innerHeight,
          title: bioHit.spec.title,
          kind: bioHit.spec.kind,
          stats: bioHit.spec.stats,
          tactical: bioHit.tactical,
          dist: bioHit.dist,
          progress: bioHit.progress,
          scanned: bioHit.scanned,
          isHostile: bioHit.isHostile,
          tagged: bioHit.tagged,
          hp: bioHit.hp,
          maxHp: bioHit.maxHp,
          breach: breachInfo,
        });
      } else ui.setVisorBracket(null);
    } else ui.setVisorBracket(null);
  } else {
    ui.setVisorBracket(null);
  }
  // Update playable Exo-Suit character rig BEFORE gear so 3rd-person right-hand weapon socket is fresh!
  // Always step with real dt whenever not frozen/fading — works on Serath, Cryo Vault, Shearwater (y=2400) & Orbital EVA!
  if (playerRig) {
    const showRig = !ui.photoMode || controls.thirdPerson;
    const rigDt = !controls.frozen && !fade ? dt : 0;
    playerRig.update(rigDt, t, {
      controls,
      thirdPerson: controls.thirdPerson,
      visible: showRig && !fade && !intro.running,
      tool: gear?.ready ? gear.tool : null,
      ads: controls.adsActive,
      recoil: gear?._kick || 0,
      shieldFrac: gear ? gear.shield / Math.max(1, gear.shieldMax) : 1,
      fuelFrac: controls.jetFuel ?? 1,
      scanning: Boolean(bioHit && !bioHit.scanned),
      meleeProgress: gear?.meleeProgress ?? 0,
      ventHand: gear?.ventState?.hand ?? 0,
    });
  }
  if (gear) {
    let bossOverride = null;
    if (!ui.photoMode && !fade && !controls.frozen && controls.mode === 'fly') {
      if (deepSpace?.active && deepSpace.combat?.bossActive) {
        const frig = deepSpace.combat.units?.find((u) => u.kind === 'frigate' && u.alive);
        if (frig) {
          const shUp = (frig.shield || 0) > 0;
          bossOverride = {
            title: shUp ? 'SECTOR FRIGATE · SHIELDS UP' : 'SECTOR FRIGATE · HULL BREACH',
            label: 'Sector Frigate',
            hp: shUp ? frig.shield : frig.hp,
            maxHp: shUp ? (frig.maxShield || 10) : (frig.maxHp || 14),
            hpText: shUp
              ? `SHIELD ${Math.ceil(frig.shield)}/${frig.maxShield || 10} · HULL ${Math.ceil(frig.hp)}/${frig.maxHp || 14}`
              : `HULL ${Math.ceil(frig.hp)}/${frig.maxHp || 14}`,
            hostile: true,
            phase: shUp ? 1 : 2,
          };
        }
      } else if (!deepSpace?.active && spaceCombat?.flagship?.engaged && spaceCombat.flagship.alive) {
        const fl = spaceCombat.flagship;
        const rem = fl.remaining ?? 0;
        bossOverride = {
          title: rem > 0 ? `BELLWETHER FLAGSHIP · ${rem}/3 RELAYS` : 'BELLWETHER · CORE EXPOSED',
          label: 'Bellwether Flagship',
          hp: fl.hp,
          maxHp: fl.maxHp || 26,
          hpText: rem > 0 ? `${rem} RELAYS · ${Math.ceil(fl.hp)}/${fl.maxHp || 26}` : `CORE · ${Math.ceil(fl.hp)}/${fl.maxHp || 26}`,
          hostile: true,
          phase: 3 - rem,
        };
      }
    }
    gear.bossOverride = bossOverride;
    gear.visorScan = bioHit;
    gear.update(dt, t, {
      allowed: controls.canDrop && !fade && !ui.photoMode && !buildMode?.active, paused: controls.frozen, visible: inAir,
      assist: isTouch || Boolean(gamepad?.active),
    });
  }
  const held = gear?.ready ? gear.tool : null;
  if (held !== toolHinted && !controls.frozen) { toolHinted = held; ui.setHint(hintText()); }

  meadow?.update(dt, { camera, sun: sunNow(), gust: clamp((life?.windSwellT ?? 0) / 2.2, 0, 1), visible: onSurface });
  const shadowActive = onSurface && isSurfaceShadowVisible(camera, controls.zone);
  const dynamicMoved = shadowActive && dynamicShadowCasters ? dynamicShadowCasters.poll() : false;
  if (sunShadow && outside) {
    sunShadow.update(camera.position, outside.lightDir, {
      active: shadowActive,
      strength: clamp(0.35 + sunNow() * 5, 0, 1),
      dynamicMoved,
    });
  }
}

function stepSimulation(dt, fadeDt, t) {
  if (fade) {
    if (fade.phase === 'hold') {
      fade.phase = 'in';
      fade.t = 0;
    }
    if (fade.phase === 'out') {
      fade.t += fadeDt;
      const p = Math.min(1, fade.t / FADE_DUR);
      post.uniforms.uFade.value = p;
      if (fade.failed) {
        if (fade.overlayShown) {
          fade.overlayShown = false;
          ui?.hideTransition?.();
        }
        fade.phase = 'in';
        fade.t = Math.max(0, FADE_DUR - fade.t);
      } else if (p >= 1 && fade.ready) {
        if (fade.overlayShown) {
          fade.overlayShown = false;
          ui?.hideTransition?.();
        }
        fade.teleport();
        fade.phase = 'hold';
      } else if (p >= 1 && !fade.ready) {
        fade.waitTime += fadeDt;
        if (!fade.overlayShown) {
          fade.overlayShown = true;
          ui?.showTransition?.(fade.label);
        }
        if (!fade.slowShown && fade.waitTime >= TRANSITION_SLOW_LOAD_SEC) {
          fade.slowShown = true;
          ui?.showTransition?.(fade.label, TRANSITION_SLOW_LOAD_MSG);
        }
      }
    } else if (fade.phase === 'in') {
      fade.t += fadeDt;
      const p = Math.min(1, fade.t / FADE_DUR);
      post.uniforms.uFade.value = 1 - p;
      if (p >= 1) {
        post.uniforms.uFade.value = 0;
        fade = null;
        ui?.hideTransition?.();
        controls.frozen = ui.hasOpenModal();
        syncBuildHud();
        updateGoal();
      }
    }
  }

  // Pause the living sky while Photo Mode overrides the lighting.
  if (settings.dayCycle && !photoOverrides) {
    dayPhase += dt * 0.055;
    const sunVal = 0.04 + 0.88 * (0.5 + 0.5 * Math.sin(dayPhase));
    settings.sun = Math.round(sunVal * 100) / 100;
    applySky();
  }

  const live = controls.frozen ? 0 : dt;
  intro.update(live, t);
  dawn.update(live);
  post.uniforms.uExposure.value = settings.exposure + intro.flash;
  // On short touch screens the transmission would cover both the core
  // and the sight. Resume the same line after the fight.
  const deferFeed = isTouch && window.innerHeight <= 760 && encounters?.active
    && document.getElementById('encounterHud')?.hidden === false;
  if (!deferFeed) {
    comms.update(live);
    ui.updateNotifications(live);
    if (!intro.running && !fade && !ui.photoMode) ui.pilotGains.tick(live);
  }
  if (summaryIn > 0 && (summaryIn -= live) <= 0) ui.showFinale(missions.evaluate(), codex);
  if (!intro.running) pip.update(controls.pos, controls.zone);
  updateVault(live, t);
  controls.update(dt);
  const aboard = camera.position.y > ABOARD_AT;
  setRealm(camera.position.y);

  // Lazy-trigger deferred assets & subsystems as the player approaches them.
  if (!exteriorTriggered && (controls.zone === 'airlock' || inOpen())) {
    flushHorizonStages();
    triggerExteriorAssets();
  }
  if (!starship && !orbitalLoader.isPending() && (camera.position.y > 120 || (controls.mode === 'fly' && shuttle && !shuttle.landed))) {
    loadOrbital();
  }
  if (!trophies && !trophiesLoader.isPending() && roomGroup?.visible && Math.hypot(controls.pos.x - TROPHY_POS.x, controls.pos.z - TROPHY_POS.z) < 4.5) {
    loadTrophies();
  }

  // Zone transitions & Codex discovery tracking
  if (controls.zone !== lastZoneId && !fade) {
    lastZoneId = controls.zone;
    codex.visitZone(controls.zone);
    const zt = ZONE_TITLES[controls.zone];
    if (zt && !shuttle?.warp && !deepSpace?.active) ui.setZoneBanner(zt.title, zt.sub);
    if (controls.mode === 'walk') ui.setHint(hintText());
  }

  // Flight milestones
  if (controls.mode === 'fly' && shuttle && !shuttle.landed) {
    codex.unlockMilestone('liftoff');
    if (shuttle.group.position.y > SPACE_AT + 120) {
      codex.unlockMilestone('orbit');
      pip?.react('orbitFirst');
    }
  }

  // Animated lamps, strobes, nozzles
  const pulse = 0.65 + 0.35 * Math.sin(t * 2.5);
  mats.redLamp.color.setRGB(1, 0.25 + 0.2 * pulse, 0.25 + 0.2 * pulse);
  mats.greenLamp.color.setRGB(0.3 + 0.2 * pulse, 1, 0.45);
  const strobePhase = (t % 1.6) / 1.6;
  const strobeOn = strobePhase < 0.08 || (strobePhase > 0.14 && strobePhase < 0.2);
  mats.strobeLamp.color.setRGB(strobeOn ? 1 : 0.14, strobeOn ? 1 : 0.15, strobeOn ? 1 : 0.2);
  const engPulse = 0.8 + 0.2 * Math.sin(t * 1.4);
  mats.engineGlow.color.setRGB(engPulse, 0.66 * engPulse, 0.39 * engPulse);

  // Automatic sliding doors (station & Shearwater Deck 01 + Deck 02!)
  const activeDoors = aboard ? (starship?.doors ?? []) : room.doors;
  const guide = !aboard && pip?.leading ? life?.drones?.[0]?.worldPos : null;
  for (const dr of activeDoors) {
    if (dr.update(dt, controls.pos, controls.zone, guide)) sound.play('door', { at: dr.worldPos, gain: 0.7 });
  }

  // Update shuttle boarding ramp, landing gear, dual-core ion plumes & slipstream streaks!
  if (ship) {
    ship.setDeployed(shuttle?.gearOpen ?? 1);
    ship.updateFlightFx(live, t, {
      thrust: shuttle?.thrust ?? 0,
      boosting: Boolean(shuttle?.boosting),
      surge: (shuttle?.boostTimer ?? 0) > 0,
      speed: shuttle?.speed ?? 0,
      space: shuttle?.space ?? 0,
      landed: shuttle ? shuttle.landed : true,
    });
  }

  // Orbital pulse cannon, Homing Micro-Missiles, Raider dogfighting & crystalline asteroid harvesting
  const shuttleAirborne = Boolean(shuttle) && controls.mode === 'fly' && !shuttle.landed && !shuttle.autopilot && !shuttle.warp;
  const shuttleFiring = shuttleAirborne && !controls.frozen && !fade && !ui.photoMode
    && (controls.triggerMouse || controls.triggerTouch || controls.keys.has('Digit1'));
  const shuttleMissile = shuttleAirborne && !controls.frozen && !fade && !ui.photoMode
    && (controls.adsActive || controls.touchMissile || controls.keys.has('Digit2'));
  const visorReady = visorAllowed();
  if (!visorReady) controls.adsTouch = false; // walked indoors, say: the button goes, so the visor closes with it
  // Update combat once before deriving the touch context (the orbital
  // subsystem is absent on a cold surface boot). Keep the current-frame
  // combat state for the missile/docking affordances.
  if (deepSpace?.active) flySurvey(shuttleAirborne ? live : 0, t);
  spaceCombat?.update(live, {
    active: shuttleAirborne && !deepSpace?.active && !aboard && shuttle.space > 0.35,
    shuttle,
    camera,
  });
  ui.setTouchContext({
    visorReady: visorReady && !controls.frozen,
    visorOn: controls.adsTouch,
    exo: controls.exoAllowed && !controls.frozen && !fade && !ui.photoMode,
    airborne: !controls.grounded,
    canVent: Boolean(gear?.canVent) && !controls.frozen && !fade && !ui.photoMode,
    canMelee: Boolean(gear?.allowed && gear?.hasNearbyHostile?.(6)) && !controls.frozen && !fade && !ui.photoMode,
    tool: gear?.ready ? gear.tool : null,
    roverLights: Boolean(activeGroundVehicle()?.headlights),
    shuttleAirborne: shuttleAirborne && !controls.frozen && !fade && !ui.photoMode,
    shuttleWeapon: spaceMiner?.weapon || 'cannon',
    shuttleCockpit: Boolean(shuttle?.cockpit),
    shuttleCombat: Boolean(spaceCombat?.engaged),
  });
  if (spaceCombat?.engaged && !spaceCombat.flagship.engaged) pip?.react('raiderAlert');
  spaceMiner?.update(live, {
    active: shuttleAirborne && !shuttle.warp && !aboard,
    firing: shuttleFiring,
    missile: shuttleMissile,
    shuttle,
    camera,
  });
  if (!aboard && spaceMiner?.hasActiveEffects && !spaceMiner.boltMesh.visible) {
    spaceMiner.boltMesh.visible = true;
    spaceMiner.missileMesh.visible = true;
    spaceMiner.shardMesh.visible = true;
    spaceMiner.ringMesh.visible = true;
  }

  // Project 3D target lock-on HUD bracket for Raiders & crystalline asteroids
  if (shuttleAirborne && !aboard && spaceMiner?.target && !ui.photoMode) {
    const tgt = spaceMiner.target;
    const p3 = _navV.copy(tgt.leadPos || tgt.pos).applyMatrix4(camera.matrixWorldInverse);
    if (p3.z < -2) {
      p3.applyMatrix4(camera.projectionMatrix);
      if (Math.abs(p3.x) < 0.92 && Math.abs(p3.y) < 0.92) {
        ui.setFlightLock({
          x: (p3.x * 0.5 + 0.5) * window.innerWidth,
          y: (-p3.y * 0.5 + 0.5) * window.innerHeight,
          isRaider: tgt.isRaider,
          name: tgt.name,
          dist: tgt.dist,
          hp: tgt.hp,
          maxHp: tgt.maxHp,
          shield: tgt.shield ?? 0,
          maxShield: tgt.maxShield ?? 0,
          chilled: Boolean(tgt.chilled),
        });
      } else ui.setFlightLock(null);
    } else ui.setFlightLock(null);
  } else {
    ui.setFlightLock(null);
  }

  ui.setFlightGauge(controls.mode === 'fly' ? {
    fuel: shuttle.boostFuel,
    shield: spaceCombat ? spaceCombat.shield / spaceCombat.maxShield : 1,
    hull: spaceCombat ? spaceCombat.hull / spaceCombat.maxHull : 1,
    missileReady: Boolean(spaceMiner?.missileReady),
    engaged: Boolean(spaceCombat?.engaged || deepSpace?.combat?.engaged),
    hot: shuttle.boosting || shuttle.boostTimer > 0,
    low: shuttle.boostLock || shuttle.boostFuel < 0.22,
    speed: shuttle.speed,
    altitude: shuttle.altitude,
    offworld: Boolean(deepSpace?.active),
    orbit: shuttle.space > 0.35,
    dockReady: shuttle.inDockCorridor(),
    regime: shuttle.warp ? 'HYPER-PULSE'
      : shuttle.autopilot ? 'AUTOPILOT'
        : shuttle.docked ? 'DOCKED'
          : shuttle.landed ? 'LANDED'
            : shuttle.inDockCorridor() ? 'DOCK READY'
              : (spaceCombat?.engaged || deepSpace?.combat?.engaged)
                ? (spaceCombat?.flagship?.status || (deepSpace?.combat?.bossActive ? 'FRIGATE · COMBAT' : (spaceMiner?.missileReady ? 'COMBAT · MSL' : 'COMBAT')))
                : shuttle.space > 0.35 ? (spaceMiner?.missileReady ? 'ORBIT · MSL' : 'ORBIT') : 'ATMO',
    weapon: spaceMiner?.weapon || 'cannon',
    beamHeat: spaceMiner?.beamHeat ?? 0,
    beamOverheated: Boolean(spaceMiner?.beamOverheated),
    beamOverclock: spaceMiner?.beamOverclock ?? 0,
    emp: spaceMiner ? { ready: spaceMiner.empReady, cooldown: spaceMiner.empCooldown, ratio: spaceMiner.empRatio } : null,
    target: spaceMiner?.target ?? null,
  } : null);
  const wantWarpingBody = Boolean(shuttle?.warp);
  if (wantWarpingBody !== lastWarpingBody) {
    lastWarpingBody = wantWarpingBody;
    document.body.classList.toggle('warping', wantWarpingBody);
  }
  ui.setCockpitHud(controls.mode === 'fly' && shuttle?.cockpit && !ui.photoMode ? {
    roll: shuttle.roll,
    pitch: shuttle.pitch,
  } : null);
  if (galaxyMap && ui.mapModal && !ui.mapModal.hidden && ui.mapMode === 'galaxy') {
    galaxyMap.render(dt, { shipPos: ship.group.position });
  }

  // Update Shearwater (active whenever visible above SPACE_AT so chevrons/core animate on approach!)
  if (starship?.group.visible) {
    starship.setDockChevronsVisible(controls.mode === 'fly' && !shuttle?.docked);
    starship.update(dt, controls.pos, controls.zone, t);
  }

  if (orbitBackdrop?.visible && orbitBackdrop.userData.planet) {
    orbitBackdrop.userData.planet.rotation.y += dt * 0.008;
  }
  if (!aboard) {
    if (outside?.group.visible) {
      pod.holo.rotation.y = t * 0.25;
      pod.holo.position.y = 1.05 + Math.sin(t * 1.3) * 0.03;
      // Kestrel Bay's window dust only reads near the bay; skip updating and
      // drawing anywhere else.
      const nearBay = Math.abs(controls.pos.x) < 24 && controls.pos.z > -26 && controls.pos.z < 20;
      outside.motes.visible = nearBay;
      if (nearBay) outside.motes.userData.uniforms.uTime.value = t;
    }
    if (space?.group.visible) {
      space.updateAsteroids(dt, { camera });
      space.vespera?.update(dt, t);
      space.halcyon?.update(dt, t);

      // Derelict relay KSO-R4: the lamp blinks and the beacon ring breathes. A
      // frozen SOS reads as a crash, not a derelict — and the screens list R4 as
      // SOS until its black-box is recovered (the lamp then turns cyan and still
      // blinks, so the beacon keeps reading as a live signal).
      if (space.relay) {
        const ru = space.relay.userData;
        const rPulse = 0.5 + 0.5 * Math.sin(t * 2.4);
        if (ru.lampMat) ru.lampMat.opacity = 0.25 + 0.75 * Math.pow(rPulse, 2.5);
        if (ru.beaconRing) {
          ru.beaconRing.material.opacity = 0.14 + rPulse * 0.3;
          ru.beaconRing.scale.setScalar(1 + rPulse * 0.35);
        }
      }
    }
  }

  // Sky, twilight stars, and seamless curved planet transition into space
  const spaceMix = clamp((camera.position.y - SPACE_AT) / 250, 0, 1);
  const sm = spaceMix * spaceMix * (3 - 2 * spaceMix);
  if (outside) {
    outside.skyRig.position.copy(camera.position);
    outside.setSpace(sm);
    outside.setSurfaceFade(clamp((camera.position.y - 260) / 260, 0, 1));
    const twilightStars = clamp((0.24 - sunNow()) / 0.22, 0, 1) * 0.72;
    outside.skyRig.children.forEach((c) => { if (c.isPoints) c.material.opacity = Math.max(sm, twilightStars); });

    fogColor.copy(outside.horizon).lerp(darkSky, sm);
    scene.fog.color.copy(fogColor);
    post.clearScene.copy(fogColor);
    scene.fog.near = lerp(180, 1200, sm);
    scene.fog.far = lerp(820, 4200, sm);
  }
  orbitBackdrop?.userData.setOrbitView?.(
    clamp((camera.position.y - 180) / 240, 0, 1),
    clamp((camera.position.y - 240) / 1260, 0, 1),
  );

  // Living world update (drones, cosmic sky, mining rig, sparks, dust, orbital gates!)
  life?.update(dt, t, {
    aboard: aboard || Boolean(deepSpace?.active),
    spaceMix: deepSpace?.active ? 0 : sm,
    sunHeight: sunNow(),
    rover,
    shuttle: deepSpace?.active || shuttle?.warp ? null : shuttle,
    visibleZones: starship?.visibleZones,
    playerPos: controls.pos, eye: camera.position, paused: controls.frozen,
    groundY: groundHeight(controls.pos.x, controls.pos.z),
    surface: !aboard && (controls.zone === 'outdoors' || controls.zone === 'miningCamp'),
    zone: controls.zone,
    onGatePass: (gate) => {
      shuttle.boost();
      sound.play('gate', { gain: 0.9, pitch: 0.92 + gate.index * 0.08 });
      codex.passGate(gate.index);
      screenMgr.markAllDirty();
    },
    // Shooting-star wake: a soft falling glass shimmer when the sky fires a
    // meteor. Sealed Shearwater interiors get no cue — the sky is not visible
    // from inside the ship.
    onMeteor: () => {
      if (aboard) return;
      sound?.play('comet', { gain: 0.5 });
    },
  });

  if (eva) {
    const wasTaut = eva.taut;
    eva.update(dt, t, { active: controls.mode === 'eva', camera });
    if (controls.mode === 'eva' && !wasTaut && eva.taut) {
      sound.play('alert', { gain: 0.4, pitch: 0.9 });
    }
  }

  // Playable toys & Grand Finale spectacle
  orbs?.update(dt, t, { aboard, playerPos: controls.pos, playerVel: controls.vel, visibleZones: starship?.visibleZones, paused: controls.frozen });
  circuit?.update(dt, t, { aboard, mode: controls.mode, rover: activeGroundVehicle(), paused: controls.frozen });
  echoShards?.update(dt, t, { shuttle, aboard: aboard || Boolean(deepSpace?.active) || Boolean(shuttle?.warp), spaceMix: deepSpace?.active || shuttle?.warp ? 0 : sm });
  bell?.update(dt, t);
  // Surface landmarks are invisible (and unreachable) while aboard in orbit.
  if (outside?.group.visible) {
    outside.landmarkUpdater.update(dt, {
      t,
      sun: sunNow(),
      windSwell: life?.windSwellT ?? 0,
      player: controls?.pos ?? null,
      camera,
      outdoors: inOpen(),
    });
  } else {
    outside?.landmarkUpdater?.markHidden();
  }
  if (trophies) trophies.update(dt, t, roomGroup.visible);
  finale?.update(dt, t);
  updateSurface(dt, t);
  lightPool?.update(dt, camera.position, { immediate: Boolean(fade?.phase === 'hold') });

  // AAA screen-space post juice (zero extra render passes): speed lines &
  // chromatic punch, tactical Analysis Visor scanlines, lightning/impact flash,
  // and shield damage crimson fringe.
  const wantSpeedFx = reducedMotion || ui.photoMode ? 0
    : controls.mode === 'walk'
      ? Math.max(controls.dashTimer > 0 ? 0.92 : 0, controls.sliding ? 0.48 : 0, controls.slamming ? 0.75 : 0, (controls.wallRunSide || 0) !== 0 ? 0.42 : 0, controls.vel.y > 14 ? 0.65 : 0, skyRails?.speedFx ?? 0)
      : controls.mode === 'drive'
        ? (() => {
            const veh = activeGroundVehicle();
            return veh?.isSpeeder
              ? Math.max(veh.boosting || veh.surgeTimer > 0 ? 0.88 : 0, clamp((Math.abs(veh.speed) - 24) / 22, 0, 0.72))
              : Math.max(veh.boosting || veh.surgeTimer > 0 ? 0.72 : 0, clamp((Math.abs(veh.speed) - 18) / 14, 0, 0.45));
          })()
        : controls.mode === 'fly' && !shuttle.landed
          ? Math.max(shuttle.boosting || shuttle.boostTimer > 0 ? 0.95 : 0, clamp((shuttle.speed - 95) / 160, 0, 0.55))
          : 0;
  speedFx = damp(speedFx, wantSpeedFx, 9, dt);
  const wantWarpFx = reducedMotion || ui.photoMode || !shuttle?.warp ? 0 : Math.sin(clamp(shuttle.warp.t, 0, 1) * Math.PI);
  warpFx = damp(warpFx, wantWarpFx, 8, dt);
  const wantOverclockFx = reducedMotion || ui.photoMode ? 0
    : Math.max(
      (gear?.overclock ?? 0) > 0 ? 0.95 : 0,
      (speeder?.cannonOverclock ?? 0) > 0 ? 0.9 : 0,
      (spaceMiner?.beamOverclock ?? 0) > 0 ? 0.9 : 0,
      (!aboard && inOpen() && weather?.state === 'storm' ? 0.36 * (weather?.intensity ?? 0) : 0),
    );
  overclockFx = damp(overclockFx, wantOverclockFx, 6, dt);
  const wantReflexFx = reducedMotion || ui.photoMode ? 0
    : Math.max(reflexT > 0 ? clamp(reflexT / 0.45, 0, 1) : 0, actionSkills?.chronoStrength ?? 0);
  reflexFx = damp(reflexFx, wantReflexFx, 10, dt);
  empPhasePulse = Math.max(0, empPhasePulse - dt * 1.45);
  singularityFx = Math.max(0, singularityFx - dt * 1.15);
  const wantPhaseFx = reducedMotion || ui.photoMode ? 0
    : Math.max(phaseRifts?.phaseFx ?? 0, phaseShift?.shiftFlash ?? 0, actionSkills?.well ? 0.48 : 0, empPhasePulse);
  phaseFx = damp(phaseFx, wantPhaseFx, 7.5, dt);
  const wantAtmo = camera.position.y < SPACE_AT && (inOpen() || controls.mode === 'drive' || controls.mode === 'fly' || controls.mode === 'ride')
    ? 0.36 + (weather?.intensity ?? 0) * 0.24
    : 0;
  if (post.uniforms.uAtmo) post.uniforms.uAtmo.value = damp(post.uniforms.uAtmo.value, wantAtmo, 3.5, dt);
  if (toon?.uniforms?.uRim) toon.uniforms.uRim.value = damp(toon.uniforms.uRim.value, wantAtmo > 0.05 ? 0.42 : 0.18, 4.0, dt);
  const wantVisor = !ui.photoMode && controls.mode === 'walk' && controls.canDrop ? clamp(controls.adsZoom || 0, 0, 1) : 0;
  visorFx = damp(visorFx, wantVisor, 12, dt);
  screenFlash = Math.max(0, screenFlash - dt * 2.8);
  damagePulse = Math.max(0, damagePulse - dt * 2.4);
  impactPulse = Math.max(0, impactPulse - dt * 3.1);
  const critShieldRatio = gear && gear.shieldMax > 0 && inOpen() && !ui.photoMode ? gear.shield / gear.shieldMax : 1;
  const wantCritPulse = critShieldRatio > 0 && critShieldRatio < 0.16 ? clamp((0.16 - critShieldRatio) / 0.14, 0, 1) : 0;
  post.uniforms.uSpeedFx.value = speedFx;
  if (post.uniforms.uWarp) post.uniforms.uWarp.value = warpFx;
  if (post.uniforms.uOverclock) post.uniforms.uOverclock.value = overclockFx;
  if (post.uniforms.uReflex) post.uniforms.uReflex.value = reflexFx;
  if (post.uniforms.uPhase) post.uniforms.uPhase.value = phaseFx;
  if (post.uniforms.uSingularity) post.uniforms.uSingularity.value = reducedMotion || ui.photoMode ? 0 : singularityFx;
  post.uniforms.uVisor.value = visorFx;
  post.uniforms.uFlash.value = Math.min(1, Math.max(screenFlash, (weather?.flash ?? 0) * (outside?.group.visible && inOpen() ? 0.85 : 0)));
  post.uniforms.uDamage.value = damagePulse;
  if (post.uniforms.uCritPulse) post.uniforms.uCritPulse.value = reducedMotion ? 0 : wantCritPulse;
  if (post.uniforms.uImpactPulse) post.uniforms.uImpactPulse.value = reducedMotion || ui.photoMode ? 0 : impactPulse;
  if (post.uniforms.uLastStand) post.uniforms.uLastStand.value = reducedMotion || ui.photoMode ? 0 : (combatFlow?.lastStand ? 1 : 0);
  if (post.uniforms.uRain) {
    const wantRain = !reducedMotion && !ui.photoMode && !aboard && inOpen() && outside?.group.visible && camera.position.y < SPACE_AT
      ? clamp(((weather?.intensity ?? 0) - 0.15) / 0.85, 0, 1)
      : 0;
    post.uniforms.uRain.value = damp(post.uniforms.uRain.value, wantRain, 3.0, dt);
  }

  // Gaze interactables & center reticle prompt
  camera.updateMatrixWorld();
  const activeTarget = interactables.update(dt, t, camera, reach());
  const sweep = post.uniforms.uSweep.value, echoWave = interactables.pulse;
  if (echoWave?.surface && !ui.photoMode && !fade) {
    sweep.set(camera.position.x - echoWave.origin.x, camera.position.y - echoWave.origin.y, camera.position.z - echoWave.origin.z, echoWave.radius);
  } else sweep.w = 0;
  ui.setInteractPrompt(activeTarget || fallbackPrompt());
  return { aboard, sm };
}

function loop(now) {
  rafId = 0;
  if (faulted || contextLost || positionRestore.blocked) return;
  const warmupSliceRan = Boolean(warmupQueue?.consumeSliceRan());
  try {
    const rawDt = Math.max(0, (now - last) / 1000);
    const dt = Math.min(0.05, rawDt);
    const fadeDt = Math.min(0.1, rawDt);
    last = now;
    gamepad.update(dt);
    if (menu.titleOpen) {
      renderer.info.reset();
      skyRun?.render(dt);
      scheduleLoop();
      return;
    }
    if (!expeditionReady) {
      scheduleLoop();
      return;
    }
    if (skyRun?.inStation && skyRun.mode !== 'title') {
      renderer.info.reset();
      if (skyRun.mode === 'race') {
        skyRun.render(dt);
      } else {
        // Keep the live 3D station world framed on the arcade cabinet behind
        // the diegetic CRT console menu!
        simTime += dt;
        if (arcadeCam) {
          camera.position.lerp(arcadeCam.pos, 1 - Math.exp(-8 * dt));
          camera.lookAt(arcadeCam.look);
          camera.updateMatrixWorld();
        }
        post.render(simTime);
      }
      scheduleLoop();
      return;
    }
    simTime += dt;
    const t = simTime;
    const { aboard, sm } = stepSimulation(dt, fadeDt, t);
    if (!controls.frozen) {
      saveAcc += dt;
      if (saveAcc > 3) { saveAcc = 0; schedulePositionSave(); }
    }

    // Live throttled canvas displays (<= 4 uploads/sec total, visibility-gated!)
    screenMgr.update(t, {
      aboard,
      shipName: ship?.spec?.shortName,
      padProfile: gamepad?.active ? gamepad.profile : null,
      zone: controls.zone,
      visibleZones: starship?.visibleZones,
      shuttle,
      rover,
      sun: sunNow(),
      stationMood: settings.stationMood,
      coreMode: starship?.coreMode ?? 'NOMINAL',
      miningActive: Boolean(life?.miningActive),
      mistActive: (life?.mistTimer ?? 0) > 0,
      assayActive: (life?.assayTimer ?? 0) > 0,
      bioscanActive: (life?.bioscanTimer ?? 0) > 0,
      crystalsScanned: codex.crystals.size,
      lastCrystal: codex.lastCrystal,
      gatesPassed: codex.gates.size,
      relayRecovered: codex.logs.has('relay'),
      arcadeMedals: skyRun?.medalStats?.() ?? null,
      weatherState: weather?.state ?? 'clear',
      weatherIntensity: weather?.intensity ?? 0,
      weatherPeakPct: weather?.peakBonusPct,
    });

    camera.updateMatrixWorld();
    // Nearest Serath crystal cluster drives a quiet spatial resonance hum (and
    // its distance gates the level). Scanned clusters hum as a lower shimmer.
    let crystalHum = null;
    if (!aboard && outside) {
      let best = null;
      let bestD = Infinity;
      for (const c of outside.crystals) {
        const d = Math.hypot(c.x - controls.pos.x, c.z - controls.pos.z);
        if (d < bestD) { bestD = d; best = c; }
      }
      if (best && bestD <= 40) {
        crystalHum = {
          x: best.x,
          y: best.y + 2,
          z: best.z,
          freq: CRYSTAL_HZ[best.typeIndex % CRYSTAL_HZ.length],
          scanned: codex.crystals.has(best.index),
          dist: bestD,
        };
      }
    }
    // The Mining Camp 04 extractor breathes while it runs: a low grind that
    // fades as you walk away, so the world's deepest machine is audible from
    // the road before you reach the rig. No hum over an orbiting flight.
    let miningHum = null;
    if (!aboard && life?.miningActive && outside) {
      const d = Math.hypot(outside.camp.x - controls.pos.x, outside.camp.z - controls.pos.z);
      if (d <= 46) {
        miningHum = { x: outside.camp.x, y: outside.camp.y + 2, z: outside.camp.z, active: true, dist: d };
      }
    }
    // Surface landmark hums (src/landmarks.js), keyed by their voice in
    // ambientVoices.js: always on near a derived landmark, gated on the hold
    // (or the cavity's sun-derived resonance) for the rest, and silent beyond
    // the voice's own range. No hum over an orbiting flight.
    const landmarkHums = {};
    if (!aboard && outside) {
      const humCtx = { windSwell: life?.windSwellT ?? 0 };
      for (const lm of outside.landmarks) {
        const { hum, obj } = lm;
        if (hum.when && !hum.when(obj)) continue;
        const d = Math.hypot(obj.x - controls.pos.x, obj.z - controls.pos.z);
        if (d > LANDMARK_HUM_RANGE[hum.key]) continue;
        landmarkHums[hum.key] = { x: obj.x, y: obj.y + hum.y, z: obj.z, active: true, dist: d, ...hum.extra?.(obj, humCtx) };
      }
    }
    // Dusk shimmer for each sky body + the Ember Comet: derived from sun height
    // (no stored hold, no proximity gate). Not heard while aboard or indoors.
    const { cometHum, skyHumPayloads } = buildDuskSkyPayloads({
      aboard,
      zone: controls.zone,
      cosmicSky: life?.cosmicSky,
      sun: sunNow(),
      cameraDir: camera.getWorldDirection(_camFwd),
      cameraPos: camera.position,
    });
    const combatIntensity = clamp(
      (wardens?.fighting ? 0.78 : 0)
      + (encounters?.active ? 0.85 : 0)
      + (spaceCombat?.engaged ? 0.88 : 0)
      + (deepSpace?.combat?.engaged ? 0.92 : 0),
      0,
      1,
    );
    const bossCombat = Boolean(wardens?.activeBoss || spaceCombat?.flagship?.engaged || deepSpace?.combat?.bossActive);
    const inHab = Boolean(baseBuild?.items?.some((b) => b.kind === 'hab' && b.pos
      && Math.hypot(b.pos.x - controls.pos.x, b.pos.z - controls.pos.z) < 4.8));
    const speederAudio = controls.mode === 'drive' && activeGroundVehicle()?.isSpeeder
      ? {
        mounted: true,
        speed: speeder.speed,
        boosting: speeder.boosting,
        surgeTimer: speeder.surgeTimer,
        drifting: speeder.drifting,
      }
      : null;
    sound.update({
      ...skyHumPayloads,
      maxRetiringSkyVoices: MAX_RETIRING_DUSK_SKY_VOICES,
      zone: controls.zone,
      camera,
      rover,
      speeder: speederAudio,
      shuttle,
      spaceMix: sm,
      coreMode: starship?.coreMode ?? 'NOMINAL',
      aboard,
      sun: sunNow(),
      gust: clamp((life?.windSwellT ?? 0) / 2.2, 0, 1),
      jetting: controls.jetting,
      riding: controls.mode === 'ride',
      listening: !ui.synthModal.hidden || (skySong?.level ?? 0) > .03 || intro.hush,
      paused: menu.pauseOpen,
      combat: combatIntensity,
      boss: bossCombat,
      bossPhase: wardens?.activeBoss?.phase ?? 0,
      overclock: Math.max(gear?.overclock ?? 0, (speeder?.cannonOverclock ?? 0) > 0 ? 1 : 0, (spaceMiner?.beamOverclock ?? 0) > 0 ? 1 : 0),
      flow: controls.parkourFlow ?? 0,
      styleRank: combatFlow?.rankIndex ?? 0,
      lastStand: combatFlow?.lastStand ? 1 : 0,
      reflex: Math.max(reflexFx, actionSkills?.chronoStrength || 0, quickWheel?.open ? 0.65 : 0),
      stormIntensity: !aboard && outside?.group.visible && camera.position.y < SPACE_AT ? (weather?.intensity ?? 0) : 0,
      sheltered: Boolean(!inOpen() || controls.mode === 'drive' || controls.mode === 'fly' || inHab),
      evaThrust: controls.mode === 'eva' ? (controls.evaThrust || 0) : controls.jetting ? 0.8 : 0,
      crystal: crystalHum,
      mining: miningHum,
      landmarks: landmarkHums,
      comet: cometHum,
    });

    renderer.info.reset();
    post.render(t);
    ui.drawSynthWave(dt);

    // Subtle visor turn inertia (.hud-lag) for peripheral HUD clusters.
    if (controls && camera) {
      camera.getWorldDirection(_camFwd);
      const camYaw = Math.atan2(-_camFwd.x, -_camFwd.z);
      const camPitch = Math.asin(clamp(_camFwd.y, -1, 1));
      const m = camera.matrixWorld.elements;
      const vx = controls.vel?.x ?? 0;
      const vy = controls.vel?.y ?? 0;
      const vz = controls.vel?.z ?? 0;
      const strafe = vx * m[0] + vz * m[2];
      const inertiaActive = Boolean(
        settings.hudInertia
        && !reducedMotion
        && !prefersReducedMotion()
        && !controls.frozen
        && !ui.photoMode
        && !ui.hasOpenModal(),
      );
      const lag = stepHudInertia(hudInertiaState, {
        enabled: inertiaActive,
        reducedMotion: reducedMotion || prefersReducedMotion(),
        activeMode: controls.mode === 'walk' || controls.mode === 'drive' || controls.mode === 'fly',
        yaw: camYaw,
        pitch: camPitch,
        strafe,
        vertical: vy,
      }, dt);
      syncHudInertiaDom(lag.x, lag.y);
    }

    // HUD, Compass & contextual prompts
    hudAcc += dt;
    ui.setAction(actionFor());
    const outsideEnabled = aboard && !fade && (controls.mode === 'walk' || controls.mode === 'outside');
    ui.setOutsideState(
      outsideEnabled,
      controls.mode === 'outside',
      outsideEnabled ? '' : 'Available while walking aboard the Shearwater.',
    );

    const pad = activePad();
    if (controls.mode === 'walk' && pad !== lastPad) { lastPad = pad; ui.setHint(hintText()); }
    if (controls.mode === 'fly') {
      const dockReady = shuttle.inDockCorridor();
      if (shuttle.landed !== lastLanded || dockReady !== lastDockReady) {
        lastLanded = shuttle.landed;
        lastDockReady = dockReady;
        ui.setHint(hintText());
      }
    }

    if (hudAcc > 0.14) updateGoal();
    updateNavMarkers(performance.now());
    drawMinimap(performance.now());

    if (hudAcc > 0.14) {
      hudAcc = 0;
      drawMap();
      // Compass (outdoors, driving, or flying)
      const showCompass = controls.mode === 'ride' || controls.mode === 'drive' || controls.mode === 'fly'
        || (controls.mode === 'walk' && !aboard && (controls.zone === 'outdoors' || controls.zone === 'miningCamp'));
      if (showCompass) {
        camera.getWorldDirection(_camFwd);
        const heading = Math.atan2(_camFwd.x, -_camFwd.z);
        const wps = getWaypoints().filter((w) => {
          if (controls.mode === 'fly' && shuttle.space > 0.35) return w.realm === 'space' || (w.id === codex.pinnedWaypoint && !w.id.startsWith('gear:'));
          return w.realm !== 'space' || w.id === codex.pinnedWaypoint;
        }).map((w) => ({
          label: w.label,
          kind: codex.pinnedWaypoint === w.id ? 'pinned' : w.kind,
          bearing: Math.atan2(w.pos.x - camera.position.x, -(w.pos.z - camera.position.z)),
        }));
        ui.updateCompass(true, heading, wps);
      } else {
        ui.updateCompass(false, 0);
      }

      if (controls.mode === 'fly') {
        const tag = shuttle.autopilot
          ? (shuttle.autopilot.kind === 'dock' ? ' · DOCKING' : ' · UNDOCKING')
          : '';
        const echoRemaining = echoShards ? echoShards.shards.filter((s) => !s.collected).length : 0;
        const echoTag = echoRemaining > 0 ? ` · ECHO ${5 - echoRemaining}/5` : '';
        if (deepSpace?.active) {
          const left = Math.max(0, Math.round(FIELD_RADIUS - shuttle.group.position.distanceTo(FIELD_START)));
          const back = gamepad?.active ? padFlightGalaxyLabel(gamepad.profile) : isTouch ? 'MAP → System & Galaxy' : 'Y';
          ui.setHud(left < 110 ? `Auto-return in ${left} m` : deepSpace.warning || `${back} · Choose next jump`);
        } else ui.setHud(spaceCombat?.flagship.engaged ? 'BELLWETHER · ' + spaceCombat.flagship.status : (tag + echoTag).replace(/^ · /, ''));
      } else if (controls.mode === 'drive') {
        const veh = activeGroundVehicle();
        const name = veh.isSpeeder ? 'ZEPHYR-9' : 'ROVER';
        const circuitTag = circuit.statusText ? ` · ${circuit.statusText}` : '';
        // Follow a change in daylight, leaving manual overrides intact.
        const dark = sunNow() < 0.16, lightKey = name + dark;
        if (isTouch && lightKey !== litFor) { litFor = lightKey; if (veh.headlights !== dark) veh.toggleHeadlights(); }
        const lights = veh.headlights ? ' · LIGHTS ON' : isTouch ? '' : ' · [L] LIGHTS';
        const stateTag = veh.airborne ? ' · AIR' : veh.drifting ? ' · DRIFT' : (veh.boosting || veh.surgeTimer > 0) ? ' · TURBO' : '';
        const boostTag = ` · BOOST ${Math.round(veh.boostFuel * 100)}%`;
        ui.setHud(`${name} · ${Math.abs(veh.speed).toFixed(0)} m/s${stateTag}${boostTag}${lights}${isTouch ? '' : ' · [Q] RADAR'}${circuitTag}`);
      } else if (controls.mode === 'ride' && leviathan) {
        ui.setHud(`THE LEVIATHAN · ${Math.max(0, leviathan.pos.y - groundHeight(leviathan.pos.x, leviathan.pos.z)).toFixed(0)} m up · ${leviathan.speed.toFixed(0)} m/s`);
      } else if (controls.mode === 'eva' && eva) {
        const next = eva.nearestOpenNode(controls.pos);
        const tether = `${Math.round(eva.tetherLength || 0)}/${TETHER_MAX} m${eva.taut ? ' TAUT' : ''}`;
        ui.setLampState(eva.lampOn);
        if (isTouch) ui.setHud(`TETHER ${tether} · ${controls.vel.length().toFixed(1)} m/s`); // the goal line and the LAMP button say the rest
        else ui.setHud(`EVA · TETHER ${tether} · ${controls.vel.length().toFixed(1)} m/s · NODES ${codex.hullNodes.size}/${HULL_NODE_IDS.length} · LAMP ${eva.lampOn ? 'ON' : '[L] OFF'}${next ? ` · NEXT ${next.node.name.toUpperCase()} ${Math.round(next.dist)} m` : ' · ALL ALIGNED'}`);
      } else {
        ui.setHud('');
      }
    }

    fpsAcc += dt; fpsFrames++;
    if (!warmupSliceRan) {
      qualityAcc += dt; qualityFrames++;
    }
    if (fpsAcc >= 0.5) {
      if (settings.fps) ui.setFps(fpsFrames / fpsAcc, renderer.info.render.calls);
      fpsAcc = 0; fpsFrames = 0;
    }
    if (autoQuality && qualityAcc >= 3 && qualityChecks < 3) {
      const fps = qualityFrames / qualityAcc;
      qualityAcc = 0; qualityFrames = 0; qualityChecks++;
      // iOS Low Power Mode holds every page at 30 fps, which is not a slow GPU.
      const slow = fps < (isTouch ? 27 : 40);
      if (slow && qualityChecks === 1 && !userSet.has('meadow') && settings.meadow > 0.5 && meadow) {
        meadow.setAmount(meadow.amount * 0.5); // session-only, like the render scale below
      }
      if (slow && !userSet.has('resolution') && settings.resolution > 0.55) {
        // Session-only: bypass apply() so the saved render scale is untouched.
        settings.resolution = Math.max(0.5, Math.round((settings.resolution - 0.15) * 100) / 100);
        ui.sync();
        resize();
        ui.flash(`Render scale lowered to ${settings.resolution.toFixed(2)} to keep things smooth`);
      }
    }
  } catch (err) {
    // A frame can run on a lost context before its event arrives. The event
    // handlers below recover from that, so it must not fault the game for good.
    if (renderer.getContext().isContextLost()) return;
    faulted = true;
    stopLoop();
    cancelWarmup();
    controls?.resetInput();
    ui?.releaseHeldTouch();
    sound?.fadeWorld();
    console.error(err);
    showFault(
      'The scene stopped after an error',
      err,
      'Rendering stopped unexpectedly. Reload the page to restart.',
    );
    return;
  }
  scheduleLoop();
}

canvas?.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  contextLost = true;
  stopLoop();
  cancelWarmup();
  compiledRealms.clear(); // WebGL context loss invalidates cached GPU programs
  controls?.resetInput();
  ui?.releaseHeldTouch();
  sound?.fadeWorld();
  if (faulted) return;
  showFault(
    'The graphics device was lost',
    new Error(e.statusMessage || 'WebGL context lost'),
    'Your browser or GPU reset the graphics context. Waiting to restore, or reload the page.',
  );
});

canvas?.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  // A mid-build compile can have marked a realm after the loss event.
  compiledRealms.clear();
  sunShadow?.markDirty();
  if (faulted) return;
  clearFault();
  if (menu?.titleOpen && !menu.titleEl?.contains(document.activeElement)) {
    const target = storage.writeLocked
      ? (menu.recoveryCopyBtn || menu.recoveryResetBtn)
      : (menu.continueBtn && !menu.continueBtn.hidden ? menu.continueBtn : menu.newBtn);
    target?.focus({ preventScroll: true });
  }
  if (stage === 'running') {
    resize();
    last = performance.now();
    scheduleLoop();
    const wasFinalized = startupFinalized;
    finalizeStartup();
    if (wasFinalized) startWarmup(); // even a completed queue belonged to the old context
  }
});

function isWebGLStartupFault(err, webgl2) {
  if (err?.isWebGLInitError) return true;
  if (!renderer && !webgl2) return true;
  return /\bwebgl\b/i.test(String(err?.message || err || ''));
}

function handleStartupFault(err) {
  console.error(err);
  if (stage === 'running' || faulted) return;
  faulted = true;
  stopLoop();
  cancelWarmup();
  const webgl2 = hasWebGL2();
  if (isWebGLStartupFault(err, webgl2)) {
    const message = webgl2
      ? 'Vibes could not initialize WebGL graphics. Enable hardware acceleration in your browser settings, close other 3D tabs, or try another browser.'
      : 'WebGL is unavailable in this browser. Enable hardware acceleration in your browser settings or try another browser.';
    showFault('WebGL is unavailable', err, message);
    return;
  }
  showFault(
    'Vibes could not start',
    err,
    'Vibes hit a problem while loading. Reload to try again.',
  );
}

window.addEventListener('error', (e) => {
  handleStartupFault(e.error || new Error(e.message || 'Unknown error'));
});
window.addEventListener('unhandledrejection', (e) => {
  handleStartupFault(e.reason instanceof Error ? e.reason : new Error(e.reason?.message || String(e.reason)));
});

build().catch((err) => {
  handleStartupFault(err);
});
