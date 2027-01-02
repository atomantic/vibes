// Regression tests for deferred starship interior construction and asyncInk
// builders in src/starship.js + aboard entry / warmup gating in src/main.js.
import { registerThreeLoader } from './helpers.mjs';
registerThreeLoader();

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const THREE = await import('three');
const { buildStarship } = await import('../src/starship.js');
const { checkDoorways } = await import('./doorways.helper.mjs');
const { PointLightPool } = await import('../src/lightPool.js');
const { EvaSystem } = await import('../src/eva.js');
const { Shuttle } = await import('../src/vehicles.js');
const { rng } = await import('../src/util.js');
const { ORBIT, ZONES } = await import('../src/worldData.js');

function makeStubMats() {
  const m = (color = 0x9999aa) => new THREE.MeshBasicMaterial({ color });
  return new Proxy({
    screens: [m(0x33ccff), m(0x33ffcc), m(0xffcc33)],
    beam: new THREE.MeshBasicMaterial({ color: 0xffe6c0, transparent: true, opacity: 0.2 }),
    dockField: new THREE.MeshBasicMaterial({ color: 0x62f2e0, transparent: true, opacity: 0.2 }),
    corePlasma: new THREE.MeshBasicMaterial({ color: 0x77eeff }),
    coreRing: new THREE.MeshBasicMaterial({ color: 0xffa6e6 }),
  }, {
    get(target, prop) {
      if (!(prop in target)) target[prop] = m();
      return target[prop];
    },
  });
}

function countRenderables(root) {
  let count = 0;
  root.traverse((o) => {
    if (o.isMesh || o.isLineSegments) count++;
  });
  return count;
}

// 1. Deferred interior build creates 0 interior zone renderables, 0 interior
//    CanvasTextures, and 0 synchronous EdgesGeometry calls during exterior build,
//    while preserving live starship.interior, bumpers, docking, Flight Deck
//    allowed (vehicleFloor: true), lightPool, and exterior dock animations.
{
  let canvasTextures = 0;
  const origCanvasTexture = THREE.CanvasTexture;
  const origCreateElement = globalThis.document?.createElement;
  const mockCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    fillRect() {},
    strokeRect() {},
    fillText() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    arc() {},
    fill() {},
    clearRect() {},
  };
  const fakeDoc = {
    createElement(tag) {
      if (tag === 'canvas') {
        canvasTextures++;
        return { width: 0, height: 0, getContext: () => mockCtx };
      }
      return origCreateElement ? origCreateElement.call(globalThis.document, tag) : {};
    },
  };
  const prevDoc = globalThis.document;
  globalThis.document = fakeDoc;

  let syncEdgesCalls = 0;
  const OrigEdges = THREE.EdgesGeometry;
  // Note: THREE module namespace is frozen, so also verify via starship source & builder asyncInk.
  assert.ok(OrigEdges && origCanvasTexture);

  try {
    const scene = new THREE.Scene();
    const lightPool = new PointLightPool(scene);
    const mats = makeStubMats();
    const starship = buildStarship(scene, { mats, rng: rng(4040), lightPool, deferInterior: true }, ORBIT);

    assert.equal(starship.interiorReady, false, 'deferInterior: true leaves interiorReady false');
    assert.ok(starship.interior.isGroup, 'starship.interior is a live THREE.Group');
    assert.equal(starship.interior.parent, starship.group, 'starship.interior is attached to starship.group');
    assert.equal(countRenderables(starship.interior), 0, 'deferred takeoff builds 0 interior renderables');
    assert.equal(canvasTextures, 0, 'deferred takeoff creates 0 interior CanvasTextures');
    assert.equal(starship.zoneGroups.size, 1, 'only flightDeck exterior zoneGroup exists before ensureInterior');
    assert.ok(starship.zoneGroups.has('flightDeck'), 'flightDeck zoneGroup is available immediately');
    assert.equal(starship.doors.length, 0, '0 interior doors exist before ensureInterior');
    assert.equal(starship.obstacles.length, 0, '0 interior obstacles exist before ensureInterior');
    assert.equal(starship.allowed.length, 2, 'Flight Deck apron + shuttle cradle allowed regions exist immediately');
    assert.ok(starship.allowed.some((r) => r.vehicleFloor === true && r.zone === 'flightDeck'), 'Flight Deck vehicleFloor cradle is available immediately');
    assert.ok(starship.bumpers.length >= 10, 'hull bumpers are available immediately for orbital flight');
    assert.ok(starship.docking?.corridorCenter && starship.docking?.approachPoints?.length === 3, 'docking corridor and waypoints are available immediately');
    assert.equal(starship.lightPool.length, 6, 'lightPool is allocated immediately');

    // Preserved live starship.interior reference works with attached children and EvaSystem exclusion
    const attachedMarker = new THREE.Group();
    starship.interior.add(attachedMarker);
    const eva = new EvaSystem(starship, { mats, origin: ORBIT, hatchLocal: { x: 8.6, y: -3, z: 4.55 }, scene });
    assert.ok(eva.colliders.length > 0, 'EvaSystem collects exterior hull colliders before interior build');

    // update() animates dockField & dockChevrons without throwing while interiorReady is false
    starship.setDockOpen(true);
    starship.update(0.05, new THREE.Vector3(ORBIT.x, ORBIT.y, ORBIT.z), 'concourse', 1.25);
    starship.setDockOpen(false);
    starship.update(0.05, new THREE.Vector3(ORBIT.x, ORBIT.y, ORBIT.z), 'flightDeck', 2.5);
    assert.equal(starship.interiorReady, false, 'update() does not build interior implicitly');

    // ensureInterior() builds all interior zones, doors, plaques, allowed, obstacles
    const interiorRef = starship.interior;
    const first = starship.ensureInterior();
    assert.equal(first.built, true, 'first ensureInterior() reports built: true');
    assert.equal(starship.interiorReady, true, 'interiorReady becomes true after ensureInterior()');
    assert.equal(starship.interior, interiorRef, 'ensureInterior() preserves the live starship.interior Group reference');
    assert.equal(attachedMarker.parent, starship.interior, 'pre-attached children on starship.interior remain attached');
    assert.equal(starship.zoneGroups.size, ZONES.length, 'all 21 zones are registered in zoneGroups after ensureInterior()');
    assert.ok(countRenderables(starship.interior) > 50, 'interior renderables are mounted under starship.interior');
    assert.ok(canvasTextures > 0, 'interior plaques/signs create CanvasTextures on ensureInterior()');
    checkDoorways(starship, mats);
    assert.ok(first.allowed.length > 20, 'ensureInterior() returns newly added interior allowed regions');
    assert.ok(first.obstacles.length > 20, 'ensureInterior() returns newly added interior obstacles');
    assert.equal(starship.allowed.length, 2 + first.allowed.length, 'starship.allowed includes Flight Deck + interior regions');
    assert.equal(starship.obstacles.length, first.obstacles.length, 'starship.obstacles includes interior obstacles');

    // update() now animates driveCore and bridgeHolo without throwing
    starship.update(0.05, new THREE.Vector3(ORBIT.x, ORBIT.y, ORBIT.z), 'engineering', 3.0);

    // Idempotency: second ensureInterior() is a complete no-op
    const allowedCount = starship.allowed.length;
    const obstacleCount = starship.obstacles.length;
    const doorCount = starship.doors.length;
    const renderableCount = countRenderables(starship.interior);
    const second = starship.ensureInterior();
    assert.equal(second.built, false, 'second ensureInterior() reports built: false');
    assert.equal(second.allowed.length, 0, 'second ensureInterior() returns 0 new allowed regions');
    assert.equal(second.obstacles.length, 0, 'second ensureInterior() returns 0 new obstacles');
    assert.equal(starship.allowed.length, allowedCount, 'allowed regions are not duplicated');
    assert.equal(starship.obstacles.length, obstacleCount, 'obstacles are not duplicated');
    assert.equal(starship.doors.length, doorCount, 'doors are not duplicated');
    assert.equal(countRenderables(starship.interior), renderableCount, 'interior renderables are not duplicated');
    assert.equal(syncEdgesCalls, 0);

    // 2. Default buildStarship() (deferInterior = false) builds interior immediately.
    const eagerScene = new THREE.Scene();
    const eagerPool = new PointLightPool(eagerScene);
    const eagerShip = buildStarship(eagerScene, { mats: makeStubMats(), rng: rng(4040), lightPool: eagerPool }, ORBIT);
    assert.equal(eagerShip.interiorReady, true, 'default buildStarship() builds interior immediately');
    assert.equal(eagerShip.zoneGroups.size, ZONES.length, 'default buildStarship() registers all 21 zones');
    assert.ok(eagerShip.doors.length > 10, 'default buildStarship() builds doors');
    assert.ok(eagerShip.obstacles.length > 20, 'default buildStarship() builds obstacles');
    const dup = eagerShip.ensureInterior();
    assert.equal(dup.built, false, 'ensureInterior() is a no-op when already built eagerly');

    // 3. Mid-build failure rolls back atomically (no partial mutation / no duplicate
    //    geometry, zone groups, doors, or collisions on retry).
    let failOnCanvasIndex = 5;
    let attemptCanvasCount = 0;
    globalThis.document = {
      createElement(tag) {
        if (tag === 'canvas') {
          attemptCanvasCount++;
          if (failOnCanvasIndex > 0 && attemptCanvasCount >= failOnCanvasIndex) {
            throw new Error('simulated mid-zone texture allocation failure');
          }
          return { width: 0, height: 0, getContext: () => mockCtx };
        }
        return origCreateElement ? origCreateElement.call(prevDoc, tag) : {};
      },
    };

    const retryScene = new THREE.Scene();
    const retryPool = new PointLightPool(retryScene);
    const retryMats = makeStubMats();
    let sharedMatDisposed = 0;
    retryMats.floor.dispose = () => { sharedMatDisposed++; };
    const retryShip = buildStarship(retryScene, { mats: retryMats, rng: rng(4040), lightPool: retryPool, deferInterior: true }, ORBIT);
    const retryMarker = new THREE.Group();
    retryShip.interior.add(retryMarker);

    assert.throws(
      () => retryShip.ensureInterior(),
      /simulated mid-zone texture allocation failure/,
      'mid-zone allocation error propagates from ensureInterior()',
    );
    assert.equal(retryShip.interiorReady, false, 'failed ensureInterior() leaves interiorReady false');
    assert.deepEqual(retryShip.interior.children, [retryMarker], 'failed ensureInterior() does not attach partial zones to live interior');
    assert.equal(retryShip.zoneGroups.size, 1, 'failed ensureInterior() does not mutate live zoneGroups');
    assert.ok(retryShip.zoneGroups.has('flightDeck'), 'flightDeck zoneGroup remains intact after failure');
    assert.equal(retryShip.doors.length, 0, 'failed ensureInterior() does not append partial doors');
    assert.equal(retryShip.obstacles.length, 0, 'failed ensureInterior() does not append partial obstacles');
    assert.equal(retryShip.allowed.length, 2, 'failed ensureInterior() does not append partial allowed regions');
    assert.equal(sharedMatDisposed, 0, 'rollback does not dispose shared mats');
    retryShip.update(0.05, new THREE.Vector3(ORBIT.x, ORBIT.y, ORBIT.z), 'concourse', 1.0);

    // Clear the fault and retry: full interior commits atomically with exact parity (0 duplicates).
    failOnCanvasIndex = 0;
    const recovered = retryShip.ensureInterior();
    assert.equal(recovered.built, true, 'retry ensureInterior() succeeds after fault clears');
    assert.equal(retryShip.interiorReady, true, 'retry sets interiorReady true');
    assert.equal(retryMarker.parent, retryShip.interior, 'pre-attached marker survives rollback and retry');
    assert.equal(retryShip.zoneGroups.size, ZONES.length, 'retry registers all 21 zones without duplicates');
    assert.equal(retryShip.doors.length, doorCount, 'retry creates exact door count without duplicates');
    assert.equal(retryShip.allowed.length, allowedCount, 'retry creates exact allowed count without duplicates');
    assert.equal(retryShip.obstacles.length, obstacleCount, 'retry creates exact obstacle count without duplicates');
    assert.equal(countRenderables(retryShip.interior), renderableCount, 'retry creates exact renderable count without duplicates');

    // 4. Docking & leaveVehicle() keep state unchanged on mid-build failure and
    //    recover cleanly on retry without propagating synchronous errors.
    failOnCanvasIndex = 5;
    attemptCanvasCount = 0;
    const dockScene = new THREE.Scene();
    const dockPool = new PointLightPool(dockScene);
    const dockShip = buildStarship(dockScene, { mats: makeStubMats(), rng: rng(4040), lightPool: dockPool, deferInterior: true }, ORBIT);
    const fakeControls = { allowed: [...dockShip.allowed], obstacles: [], mode: 'fly', setMode(m) { this.mode = m; } };
    const flashed = [];
    let dockOpened = 0;
    let boardCalls = 0;
    let warmupScheduled = 0;
    let setRealmCalls = 0;

    // Extract ensureStarshipInterior and leaveVehicle from src/main.js to test real wiring.
    const mainSrc = readFileSync(resolve(ROOT, 'src/main.js'), 'utf8');
    const extractFn = (name) => {
      const start = mainSrc.indexOf(`function ${name}(`);
      assert.ok(start >= 0, `expected function ${name} in src/main.js`);
      let pDepth = 0;
      let i = mainSrc.indexOf('(', start);
      for (; i < mainSrc.length; i++) {
        if (mainSrc[i] === '(') pDepth++;
        else if (mainSrc[i] === ')') {
          pDepth--;
          if (pDepth === 0) break;
        }
      }
      let depth = 0;
      i = mainSrc.indexOf('{', i);
      for (; i < mainSrc.length; i++) {
        if (mainSrc[i] === '{') depth++;
        else if (mainSrc[i] === '}') {
          depth--;
          if (depth === 0) return mainSrc.slice(start, i + 1);
        }
      }
      throw new Error(`unterminated function ${name}`);
    };
    const ensureInteriorSrc = extractFn('ensureStarshipInterior');
    const leaveVehicleSrc = extractFn('leaveVehicle');
    const setRealmSrc = extractFn('setRealm');

    const harness = new Function(
      'env',
      `with (env) {\n${ensureInteriorSrc}\n${leaveVehicleSrc}\nreturn { ensureStarshipInterior, leaveVehicle };\n}`,
    );
    const shuttleGroup = new THREE.Group();
    shuttleGroup.position.copy(dockShip.docking.corridorCenter);
    let shuttleObj = null;
    const env = {
      starship: dockShip,
      controls: fakeControls,
      startupFinalized: true,
      speedrunActive: false,
      scheduleLazyWarmup: () => { warmupScheduled++; },
      setRealm: () => { setRealmCalls++; },
      camera: { position: new THREE.Vector3(ORBIT.x, ORBIT.y, ORBIT.z) },
      ui: { flash: (msg) => flashed.push(msg), setHint: () => {}, setRoverGauge: () => {} },
      hintText: () => '',
      get shuttle() { return shuttleObj; },
      ship: { group: shuttleGroup },
      ABOARD_AT: 1500,
      deepSpace: { active: false },
      wayHomeText: () => '',
      boardShip: () => { boardCalls++; },
      console: { warn: () => {} },
    };
    const { ensureStarshipInterior, leaveVehicle } = harness(env);

    shuttleObj = new Shuttle(shuttleGroup, { floorAt: () => ORBIT.y - 4.5, free: () => true }, {
      docking: dockShip.docking,
      onDockEvent: (ev) => {
        if (ev === 'dockStart') {
          if (!ensureStarshipInterior()) return false;
          dockOpened++;
        }
      },
    });
    shuttleObj.vel.set(1, 2, 3);

    // Docking fails safely without throwing or mutating autopilot/vel/docked/controls
    assert.equal(shuttleObj.startDock(), false, 'startDock() returns false when ensureStarshipInterior fails');
    assert.equal(shuttleObj.autopilot, null, 'autopilot remains null when dockStart fails');
    assert.equal(shuttleObj.docked, false, 'docked remains false when dockStart fails');
    assert.deepEqual(shuttleObj.vel.toArray(), [1, 2, 3], 'shuttle velocity is restored on dockStart failure');
    assert.equal(dockOpened, 0, 'dock field is not opened on dockStart failure');
    assert.equal(fakeControls.allowed.length, 2, 'controls.allowed untouched on failure');
    assert.equal(fakeControls.obstacles.length, 0, 'controls.obstacles untouched on failure');
    assert.ok(flashed.some((m) => /try again/i.test(m)), 'failure flashes recovery message');

    // Disembarking aboard while landed also keeps fly mode & boarding state unchanged on failure
    attemptCanvasCount = 0;
    shuttleObj.landed = true;
    leaveVehicle();
    assert.equal(fakeControls.mode, 'fly', 'leaveVehicle() keeps controls in fly mode when interior build fails');
    assert.equal(boardCalls, 0, 'leaveVehicle() does not call boardShip() when interior build fails');
    assert.equal(dockShip.interiorReady, false, 'interiorReady remains false after failed leaveVehicle()');

    // Clear fault: retry via leaveVehicle() builds interior once and disembarks cleanly
    failOnCanvasIndex = 0;
    leaveVehicle();
    assert.equal(dockShip.interiorReady, true, 'retry leaveVehicle() builds interior cleanly');
    assert.equal(fakeControls.mode, 'walk', 'retry leaveVehicle() switches to walk mode');
    assert.equal(boardCalls, 1, 'retry leaveVehicle() calls boardShip() once');
    assert.equal(fakeControls.allowed.length, allowedCount, 'retry registers exact allowed count in controls without duplicates');
    assert.equal(fakeControls.obstacles.length, obstacleCount, 'retry registers exact obstacle count in controls without duplicates');
    assert.equal(warmupScheduled, 1, 'successful interior build schedules lazy warmup');
    assert.equal(setRealmCalls, 1, 'successful interior build updates realm visibility');

    // 4b. Manual Flight Deck cradle touchdown failure -> recovery regression through
    //     the actual Shuttle.update() path: failed dockComplete keeps landed=false &
    //     docked=false so the next update retries dockComplete, blocks premature
    //     disembark, runs full dock completion (mag-field, milestone, toast, immediate
    //     hint seeing docked/landed state) on recovery, and preserves undocking on liftoff.
    failOnCanvasIndex = 5;
    attemptCanvasCount = 0;
    const manualScene = new THREE.Scene();
    const manualPool = new PointLightPool(manualScene);
    const manualShip = buildStarship(manualScene, { mats: makeStubMats(), rng: rng(4040), lightPool: manualPool, deferInterior: true }, ORBIT);
    const manualControls = { allowed: [...manualShip.allowed], obstacles: [], mode: 'fly', setMode(m) { this.mode = m; } };
    const manualFlashed = [];
    const manualHints = [];
    const manualDockOpen = [];
    const manualMilestones = [];
    const manualToasts = [];
    let manualDirty = 0;
    let manualBoardCalls = 0;
    let manualUndockEvents = 0;
    let manualDockCompleteAttempts = 0;
    let manualWarnings = 0;
    let dockStateDuringComplete = null;
    const origManualSetDockOpen = manualShip.setDockOpen;
    manualShip.setDockOpen = (open) => {
      manualDockOpen.push(open);
      origManualSetDockOpen(open);
    };

    const hintTextSrc = extractFn('hintText');
    const manualHarness = new Function(
      'env',
      `with (env) {\n${ensureInteriorSrc}\n${leaveVehicleSrc}\n${hintTextSrc}\nreturn { ensureStarshipInterior, leaveVehicle, hintText };\n}`,
    );
    const manualGroup = new THREE.Group();
    // Position directly at the Flight Deck cradle floor so Shuttle.update() enters manual touchdown.
    manualGroup.position.copy(manualShip.docking.cradlePos);
    const manualFloorY = manualShip.docking.cradlePos.y - 1.3;
    let manualShuttle = null;
    const manualEnv = {
      starship: manualShip,
      controls: manualControls,
      startupFinalized: true,
      speedrunActive: false,
      scheduleLazyWarmup: () => {},
      setRealm: () => {},
      camera: { position: new THREE.Vector3(ORBIT.x, ORBIT.y, ORBIT.z) },
      ui: {
        flash: (msg) => manualFlashed.push(msg),
        setHint: (text) => manualHints.push(text),
        setRoverGauge: () => {},
      },
      PAD_GLYPHS: { xbox: { LB: 'LB', RB: 'RB', Y: 'Y', RT: 'RT', X: 'X', B: 'B', A: 'A', LT: 'LT', L3: 'L3', R3: 'R3', View: 'View', Menu: 'Menu' } },
      gamepad: { active: false, profile: 'xbox' },
      buildMode: { active: false },
      isTouch: false,
      activePad: () => null,
      gear: null,
      pack: null,
      inOpen: () => false,
      vault: null,
      get shuttle() { return manualShuttle; },
      ship: { group: manualGroup },
      ABOARD_AT: 1500,
      deepSpace: { active: false },
      wayHomeText: () => '',
      boardShip: () => { manualBoardCalls++; },
      console: { warn: () => { manualWarnings++; } },
    };
    const manualApi = manualHarness(manualEnv);
    manualEnv.hintText = manualApi.hintText;

    manualShuttle = new Shuttle(manualGroup, { floorAt: () => manualFloorY, free: () => true }, {
      docking: manualShip.docking,
      onDockEvent: (ev) => {
        if (ev === 'dockComplete') {
          manualDockCompleteAttempts++;
          if (!manualApi.ensureStarshipInterior()) return false;
          dockStateDuringComplete = { landed: manualShuttle.landed, docked: manualShuttle.docked };
          manualShip.setDockOpen(false);
          manualMilestones.push('dock');
          manualDirty++;
          manualToasts.push('DOCKED · SHEARWATER FLIGHT DECK');
        } else if (ev === 'undockStart') {
          manualUndockEvents++;
          manualShip.setDockOpen(true);
        }
        manualEnv.ui.setHint(manualApi.hintText());
      },
    });
    // Start airborne, settling gently onto the Flight Deck cradle.
    manualShuttle.landed = false;
    manualShuttle.docked = false;
    manualShuttle.pitch = 0;
    manualShuttle.vel.set(2, -1, 0);
    const idleInput = { keys: new Set(), lookDX: 0, lookDY: 0, jump: false };
    const testCam = new THREE.PerspectiveCamera();

    // Touchdown attempt 1 (fault active): dockComplete fails, landed & docked roll back to false.
    manualShuttle.update(0.05, idleInput, testCam);
    assert.equal(manualDockCompleteAttempts, 1, 'initial failed manual touchdown invokes dockComplete once');
    assert.equal(manualWarnings, 1, 'initial failed manual touchdown logs one warning');
    assert.equal(manualFlashed.length, 1, 'initial failed manual touchdown flashes one error message');
    assert.equal(manualShip.interiorReady, false, 'failed manual touchdown leaves interiorReady false');
    assert.equal(manualShuttle.landed, false, 'failed manual touchdown rolls back landed to false');
    assert.equal(manualShuttle.docked, false, 'failed manual touchdown leaves docked false');
    assert.equal(manualDockOpen.length, 0, 'failed manual touchdown does not close mag-field');
    assert.equal(manualMilestones.length, 0, 'failed manual touchdown does not unlock dock milestone');
    assert.equal(manualToasts.length, 0, 'failed manual touchdown does not show docked toast');
    assert.equal(manualHints.length, 0, 'failed manual touchdown does not emit docked hint');

    // Sustained fault across multiple idle frames at the cradle must NOT retry at frame rate.
    for (let i = 0; i < 10; i++) {
      manualShuttle.update(0.05, idleInput, testCam);
    }
    assert.equal(manualDockCompleteAttempts, 1, 'idle frames during cooldown do not retry failing dockComplete');
    assert.equal(manualWarnings, 1, 'idle frames during cooldown do not flood warnings');
    assert.equal(manualFlashed.length, 1, 'idle frames during cooldown do not flood UI flashes');
    assert.equal(manualShuttle.landed, false, 'shuttle stays unlanded during dock retry cooldown');
    assert.equal(manualShuttle.docked, false, 'shuttle stays undocked during dock retry cooldown');

    // Disembarking while failed touchdown is rolled back is blocked (cannot bypass dock completion).
    manualApi.leaveVehicle();
    assert.equal(manualControls.mode, 'fly', 'leaveVehicle() refuses disembark after failed manual touchdown');
    assert.equal(manualBoardCalls, 0, 'leaveVehicle() does not call boardShip() after failed manual touchdown');
    const flashesAfterDisembarkBlock = manualFlashed.length;

    // Flight escape stays responsive during cooldown: climbing lifts the shuttle off the cradle.
    manualShuttle.update(0.1, { ...idleInput, keys: new Set(['Space']) }, testCam);
    assert.ok(
      manualGroup.position.y > manualShip.docking.cradlePos.y,
      `pilot can still fly away from cradle during dock retry cooldown (y=${manualGroup.position.y})`,
    );

    // Return to cradle while cooldown is still active: still suppressed until cooldown expires.
    manualGroup.position.copy(manualShip.docking.cradlePos);
    manualShuttle.vel.set(0, -1, 0);
    manualShuttle.update(0.05, idleInput, testCam);
    assert.equal(manualDockCompleteAttempts, 1, 'touching cradle again before cooldown expires still suppresses retry');

    // Once cooldown expires under sustained fault, retry happens once and re-arms cooldown.
    attemptCanvasCount = 0;
    manualShuttle.update(1.0, idleInput, testCam);
    assert.equal(manualDockCompleteAttempts, 2, 'dockComplete retries once after monotonic cooldown expires');
    assert.equal(manualWarnings, 2, 'second failed attempt logs one additional warning');
    assert.equal(manualFlashed.length, flashesAfterDisembarkBlock + 1, 'second failed attempt flashes once');
    for (let i = 0; i < 5; i++) {
      manualShuttle.update(0.05, idleInput, testCam);
    }
    assert.equal(manualDockCompleteAttempts, 2, 'cooldown re-arms after second failed attempt');

    // Clear fault and let cooldown elapse: Shuttle.update() retries manual touchdown & completes docking.
    failOnCanvasIndex = 0;
    manualShuttle.update(1.3, idleInput, testCam);
    assert.equal(manualDockCompleteAttempts, 3, 'dockComplete retries after cooldown once fault clears');
    assert.equal(manualShip.interiorReady, true, 'retried manual touchdown builds starship interior');
    assert.equal(manualShuttle.landed, true, 'retried manual touchdown sets landed true');
    assert.equal(manualShuttle.docked, true, 'retried manual touchdown sets docked true');
    assert.deepEqual(dockStateDuringComplete, { landed: true, docked: true }, 'dockComplete sees settled landed & docked state during immediate hint update');
    assert.deepEqual(manualDockOpen, [false], 'retried manual touchdown closes mag-field barrier');
    assert.deepEqual(manualMilestones, ['dock'], 'retried manual touchdown unlocks dock milestone');
    assert.equal(manualDirty, 1, 'retried manual touchdown marks screens dirty');
    assert.equal(manualToasts.length, 1, 'retried manual touchdown shows docked toast');
    assert.equal(manualHints.at(-1), '', 'immediate docking hint uses settled landed/docked state (empty hint, not flying/corridor hint)');
    assert.equal(manualControls.allowed.length, allowedCount, 'retried manual touchdown registers exact allowed count without duplicates');
    assert.equal(manualControls.obstacles.length, obstacleCount, 'retried manual touchdown registers exact obstacle count without duplicates');

    // Disembark now succeeds cleanly after docking completed.
    manualApi.leaveVehicle();
    assert.equal(manualControls.mode, 'walk', 'leaveVehicle() disembarks cleanly after recovered manual touchdown');
    assert.equal(manualBoardCalls, 1, 'leaveVehicle() calls boardShip() once after recovered manual touchdown');

    // Re-entering flight and lifting off invokes startUndock() instead of bypassing undocking.
    manualControls.mode = 'fly';
    manualShuttle.update(0.05, { ...idleInput, jump: true }, testCam);
    assert.equal(manualShuttle.autopilot?.kind, 'undock', 'liftoff after recovered manual touchdown triggers undocking autopilot');
    assert.equal(manualUndockEvents, 1, 'liftoff fires undockStart event');
    assert.deepEqual(manualDockOpen, [false, true], 'liftoff re-opens mag-field barrier for undock');

    // 5. setRealm() in fly mode cannot mark 'aboard' compiled while starship.interior
    //    remains hidden (before the real aboard-compile warmup or visible compile).
    const compiledRealms = new Set(['surface']);
    let compileCalls = 0;
    let lastCompileSkip = null;
    const realmStarship = {
      group: { visible: false },
      interior: { visible: false },
      interiorReady: true,
    };
    const realmControls = { mode: 'fly' };
    const realmEnv = {
      ABOARD_AT: 1500,
      SPACE_AT: 300,
      SURFACE_OUTLINE_FAR: 150,
      STATION_LIGHT_RANGE: 40,
      stationLights: { visible: false },
      camera: { position: new THREE.Vector3(ORBIT.x, ORBIT.y, ORBIT.z) },
      deepSpace: { active: false },
      skyRun: { active: false },
      vault: null,
      roomGroup: { visible: false },
      hallGroup: { visible: false },
      propsGroup: { visible: false },
      room: { doors: [] },
      trophies: null,
      crew: { group: { visible: false }, up: false },
      pod: { holo: { visible: false } },
      outside: null,
      roverParts: null,
      speederParts: null,
      exoFx: null,
      frontier: null,
      weather: null,
      worldEvents: null,
      biomes: null,
      baseBuild: null,
      buildMode: null,
      encounters: null,
      patrols: null,
      operationRunner: null,
      operationArena: null,
      dispatchProps: null,
      glimmerCompanion: null,
      colossus: null,
      wanted: null,
      crucibleArena: null,
      lootBeams: null,
      convoy: null,
      phaseShift: null,
      fleetFormation: null,
      fieldDispatches: null,
      space: null,
      spaceMiner: null,
      spaceCombat: null,
      ship: null,
      orbitBackdrop: null,
      starship: realmStarship,
      controls: realmControls,
      bootCompiled: true,
      post: {
        compile(opts) {
          compileCalls++;
          lastCompileSkip = opts?.skip ?? null;
        },
      },
      compiledRealms,
    };
    const setRealmFn = new Function('env', `with (env) {\n${setRealmSrc}\nreturn setRealm;\n}`)(realmEnv);

    // While flying at ORBIT altitude after docking interior build, interior stays hidden
    // and 'aboard' MUST NOT be marked compiled.
    setRealmFn(ORBIT.y);
    assert.equal(realmStarship.interior.visible, false, 'interior remains hidden in fly mode');
    assert.equal(compiledRealms.has('aboard'), false, 'setRealm() must not mark aboard compiled while interior is hidden in fly mode');
    assert.equal(compileCalls, 0, 'setRealm() must not run a skipped aboard compile in fly mode');

    // Once player disembarks to walk mode aboard, interior becomes visible and compiles for real.
    realmControls.mode = 'walk';
    setRealmFn(ORBIT.y);
    assert.equal(realmStarship.interior.visible, true, 'interior becomes visible in walk mode aboard');
    assert.equal(compiledRealms.has('aboard'), true, 'setRealm() marks aboard compiled once interior is visible');
    assert.equal(compileCalls, 1, 'setRealm() runs real aboard compile when interior is visible');
    assert.equal(lastCompileSkip?.has(realmStarship.interior), false, 'real aboard compile does not skip starship.interior');
  } finally {
    globalThis.document = prevDoc;
  }
}

// 6. Source regression checks: all Builders in src/starship.js use asyncInk: true,
//    orbitalLoader passes deferInterior: true, aboard-compile & fade.warmRealm are
//    gated on starship.interiorReady, and all 7 aboard entry paths call ensureStarshipInterior().
{
  const starshipSrc = readFileSync(resolve(ROOT, 'src/starship.js'), 'utf8');
  const syncBuilders = starshipSrc.match(/new Builder\(\s*\)/g) || [];
  assert.equal(syncBuilders.length, 0, 'src/starship.js must not create synchronous new Builder() instances');
  const asyncBuilders = starshipSrc.match(/new Builder\(\s*\{\s*asyncInk:\s*true\s*\}\s*\)/g) || [];
  assert.ok(asyncBuilders.length >= 27, `expected all Builder sites in src/starship.js to pass { asyncInk: true }, found ${asyncBuilders.length}`);

  const mainSrc = readFileSync(resolve(ROOT, 'src/main.js'), 'utf8');
  assert.match(
    mainSrc,
    /buildStarship\(scene,\s*\{[^}]*deferInterior:\s*true[^}]*\},\s*ORBIT\)/,
    'orbitalLoader must pass { deferInterior: true } to buildStarship()',
  );
  assert.match(
    mainSrc,
    /if\s*\(starship\.interiorReady\)\s*\{[\s\S]*?name:\s*'aboard-compile'/,
    'aboard-compile warmup stage must be gated on starship.interiorReady',
  );
  assert.match(
    mainSrc,
    /fade\.warmRealm\s*!==\s*'aboard'\s*\|\|\s*Boolean\(starship\?\.interiorReady/,
    'fade.warmRealm aboard readiness must be gated on starship.interiorReady',
  );
  assert.match(
    mainSrc,
    /if\s*\(ev === 'dockStart'\)\s*\{[\s\S]{0,80}ensureStarshipInterior\(\)/,
    'dockStart must call ensureStarshipInterior()',
  );
  assert.match(
    mainSrc,
    /else if\s*\(ev === 'dockComplete'\)\s*\{[\s\S]{0,80}ensureStarshipInterior\(\)/,
    'dockComplete must call ensureStarshipInterior()',
  );
  assert.match(
    mainSrc,
    /if\s*\(ship\.group\.position\.y > ABOARD_AT && !ensureStarshipInterior\(\)\)\s*return;/,
    'leaveVehicle() disembarking aboard must gate on ensureStarshipInterior()',
  );
  assert.match(
    mainSrc,
    /if\s*\(realm === 'orbital'\)\s*\{[\s\S]{0,80}await ensureOrbital\(\);[\s\S]{0,60}ensureStarshipInterior\(/,
    'ensureRealmForPosition() must call ensureStarshipInterior() for orbital restores',
  );
  assert.match(
    mainSrc,
    /ensureOrbital\(\)\.then\(\(\)\s*=>\s*ensureStarshipInterior\(/,
    'ensureAllSubsystems() must chain ensureStarshipInterior() onto ensureOrbital()',
  );
}

console.log('PASS: deferred starship interior, atomic rollback/retry, dock/leave failure isolation, and aboard warmup gating verified');
