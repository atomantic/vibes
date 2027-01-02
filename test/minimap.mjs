// Pure-Node unit tests for src/minimap.js and shared relief caching in src/worldMap.js.
import assert from 'node:assert/strict';
import {
  MINIMAP_SIZE,
  MINIMAP_MODES,
  MINIMAP_RADII,
  MINIMAP_CONTEXT_RADII,
  nextMinimapMode,
  resolveMinimapRadius,
  formatMinimapDistance,
  elevationDir,
  clampToRim,
  projectToRadar,
  pointToPolylineDist,
  buildWalkabilityGrid,
  smoothRoute,
  findRoute,
  TacticalMinimap,
} from '../src/minimap.js';
import { paintReliefCanvas } from '../src/worldMap.js';
import { DEFAULTS, loadSettings } from '../src/bootUi.js';
import { ORBIT } from '../src/worldData.js';
import { mockLocalStorage, registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const { UI } = await import('../src/ui.js');

const approx = (a, b, eps = 1e-4, msg = '') => {
  assert.ok(Math.abs(a - b) <= eps, `${msg} (expected ${b}, got ${a})`);
};

// -----------------------------------------------------------------------------
// 1. Zoom mode cycling & radius resolution
// -----------------------------------------------------------------------------
{
  assert.deepEqual(MINIMAP_MODES, ['recon', 'tactical', 'off']);
  assert.equal(nextMinimapMode('recon'), 'tactical');
  assert.equal(nextMinimapMode('tactical'), 'off');
  assert.equal(nextMinimapMode('off'), 'recon');
  assert.equal(nextMinimapMode('invalid'), 'recon');

  assert.equal(resolveMinimapRadius('tactical', false), 90);
  assert.equal(resolveMinimapRadius('recon', false), 180);
  assert.equal(resolveMinimapRadius('recon', true), 320);
  assert.equal(resolveMinimapRadius('tactical', true), 320);
  assert.equal(resolveMinimapRadius('off', false), 0);
  assert.equal(resolveMinimapRadius('off', true), 0);
  assert.equal(MINIMAP_RADII.tactical, 90);
  assert.equal(MINIMAP_RADII.recon, 180);
  assert.equal(MINIMAP_RADII.vehicle, 320);

  // Multi-context radii
  assert.equal(resolveMinimapRadius('tactical', false, 'station'), MINIMAP_CONTEXT_RADII.station.tactical);
  assert.equal(resolveMinimapRadius('recon', false, 'station'), MINIMAP_CONTEXT_RADII.station.recon);
  assert.equal(resolveMinimapRadius('tactical', false, 'starship'), MINIMAP_CONTEXT_RADII.starship.tactical);
  assert.equal(resolveMinimapRadius('recon', false, 'starship'), MINIMAP_CONTEXT_RADII.starship.recon);
  assert.equal(resolveMinimapRadius('tactical', false, 'eva'), MINIMAP_CONTEXT_RADII.eva.tactical);
  assert.equal(resolveMinimapRadius('recon', false, 'eva'), MINIMAP_CONTEXT_RADII.eva.recon);
  assert.equal(resolveMinimapRadius('tactical', false, 'space'), MINIMAP_CONTEXT_RADII.space.tactical);
  assert.equal(resolveMinimapRadius('recon', false, 'space'), MINIMAP_CONTEXT_RADII.space.recon);
  assert.equal(resolveMinimapRadius('off', false, 'station'), 0);
  assert.equal(resolveMinimapRadius('off', false, 'space'), 0);

  // Distance & elevation helpers
  assert.equal(formatMinimapDistance(0), '0 m');
  assert.equal(formatMinimapDistance(42.4), '42 m');
  assert.equal(formatMinimapDistance(994), '994 m');
  assert.equal(formatMinimapDistance(1250), '1.3 km');
  assert.equal(formatMinimapDistance(NaN), '');
  assert.equal(elevationDir(10, 0, 2.5), 1);
  assert.equal(elevationDir(-10, 0, 2.5), -1);
  assert.equal(elevationDir(1, 0, 2.5), 0);
  assert.equal(elevationDir(NaN, 0, 2.5), 0);
}

// -----------------------------------------------------------------------------
// 2. World-to-radar projection & rim clamping
// -----------------------------------------------------------------------------
{
  const radarR = 75;
  const radiusM = 150; // 0.5 px per meter

  // Facing North (yaw = 0): due North (-Z) is straight UP (-Y), due East (+X) is RIGHT (+X)
  const north = projectToRadar(0, -50, 0, 0, 0, radiusM, radarR);
  assert.equal(north.clamped, false);
  approx(north.x, 0, 1e-4, 'due North x');
  approx(north.y, -25, 1e-4, 'due North y');
  approx(north.distMeters, 50, 1e-4, 'due North dist');

  const east = projectToRadar(60, 0, 0, 0, 0, radiusM, radarR);
  assert.equal(east.clamped, false);
  approx(east.x, 30, 1e-4, 'due East x');
  approx(east.y, 0, 1e-4, 'due East y');

  // Facing West (yaw = +PI/2): due West (-X) is straight UP (-Y), due North (-Z) is RIGHT (+X)
  const westAhead = projectToRadar(-80, 0, 0, 0, Math.PI / 2, radiusM, radarR);
  assert.equal(westAhead.clamped, false);
  approx(westAhead.x, 0, 1e-4, 'west ahead x');
  approx(westAhead.y, -40, 1e-4, 'west ahead y');

  const northRight = projectToRadar(0, -80, 0, 0, Math.PI / 2, radiusM, radarR);
  assert.equal(northRight.clamped, false);
  approx(northRight.x, 40, 1e-4, 'north right x');
  approx(northRight.y, 0, 1e-4, 'north right y');

  // Facing South (yaw = PI): due South (+Z) is straight UP (-Y)
  const southAhead = projectToRadar(0, 100, 0, 0, Math.PI, radiusM, radarR);
  assert.equal(southAhead.clamped, false);
  approx(southAhead.x, 0, 1e-4, 'south ahead x');
  approx(southAhead.y, -50, 1e-4, 'south ahead y');

  // Rim clamping: target 300 m away at 45 deg NE exceeds 150 m radius
  const far = projectToRadar(210, -210, 0, 0, 0, radiusM, radarR);
  assert.equal(far.clamped, true, 'far target is clamped to rim');
  approx(Math.hypot(far.x, far.y), radarR, 1e-4, 'clamped vector sits on rim');
  approx(far.angle, Math.atan2(-210, 210), 1e-4, 'clamped angle preserves bearing');

  const inRim = clampToRim(10, -20, 50);
  assert.equal(inRim.clamped, false);
  assert.equal(inRim.x, 10);
  assert.equal(inRim.y, -20);
}

// -----------------------------------------------------------------------------
// 3. Smoothed route-finding over a mesa-avoidance grid
// -----------------------------------------------------------------------------
{
  // Create a synthetic mesa wall blocking the straight line from (-80, -100) to (40, -100)
  const inMesa = (x, z) => x >= -35 && x <= -5 && z >= -145 && z <= -55;
  const mockOutside = {
    field: {
      height: () => 0,
      drift: () => 0.5,
      density: () => 0.4,
    },
    mesaTop: (x, z) => (inMesa(x, z) ? 14 : -10),
    road: [[-80, -100], [-60, -40], [0, -40], [40, -100]],
  };

  const grid = buildWalkabilityGrid(mockOutside, () => 0, { size: 48 });
  assert.equal(grid.size, 48);
  assert.equal(grid.costs.length, 48 * 48);

  const route = findRoute(grid, -80, -100, 40, -100);
  assert.ok(route.length >= 4, `route has multiple smoothed waypoints (got ${route.length})`);
  approx(route[0].x, -80, 1e-4, 'route starts at player X');
  approx(route[0].z, -100, 1e-4, 'route starts at player Z');
  approx(route[route.length - 1].x, 40, 1e-4, 'route ends at goal X');
  approx(route[route.length - 1].z, -100, 1e-4, 'route ends at goal Z');

  // Verify the route detours around the mesa wall instead of cutting straight through
  const mesaHits = route.filter((pt) => inMesa(pt.x, pt.z)).length;
  assert.equal(mesaHits, 0, 'smoothed route avoids mesa cells');

  // Smoothness check: Laplacian smoothing preserves endpoints and reduces zigzag length
  const zigzag = [
    { x: 0, z: 0 },
    { x: 10, z: 12 },
    { x: 20, z: -12 },
    { x: 30, z: 12 },
    { x: 40, z: 0 },
  ];
  const polyLen = (pts) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i].x, p.z - pts[i].z), 0);
  const smoothed = smoothRoute(zigzag, { iterations: 3, alpha: 0.4 });
  assert.deepEqual(smoothed[0], zigzag[0], 'smoothRoute pins start point');
  assert.deepEqual(smoothed[smoothed.length - 1], zigzag[zigzag.length - 1], 'smoothRoute pins end point');
  assert.ok(polyLen(smoothed) < polyLen(zigzag), 'smoothRoute shortens jagged polylines');

  // Polyline deviation distance
  approx(pointToPolylineDist(20, 0, [{ x: 0, z: 0 }, { x: 40, z: 0 }]), 0, 1e-4, 'on-route distance is 0');
  approx(pointToPolylineDist(20, 22, [{ x: 0, z: 0 }, { x: 40, z: 0 }]), 22, 1e-4, 'off-route deviation is 22 m');
}

// -----------------------------------------------------------------------------
// 4. Shared relief cache, idle redraw throttling, route cache & reduced motion
// -----------------------------------------------------------------------------
{
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevMatchMedia = globalThis.matchMedia;

  let drawCalls = 0;
  let reliefCreated = 0;
  const makeCtx = () => ({
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    save() { drawCalls++; },
    restore() { drawCalls++; },
    scale() { drawCalls++; },
    translate() { drawCalls++; },
    rotate() { drawCalls++; },
    clearRect() { drawCalls++; },
    fillRect() { drawCalls++; },
    strokeRect() { drawCalls++; },
    beginPath() { drawCalls++; },
    closePath() { drawCalls++; },
    moveTo() { drawCalls++; },
    lineTo() { drawCalls++; },
    arc() { drawCalls++; },
    clip() { drawCalls++; },
    fill() { drawCalls++; },
    stroke() { drawCalls++; },
    setLineDash() { drawCalls++; },
    drawImage() { drawCalls++; },
    fillText() { drawCalls++; },
    createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
    putImageData() {},
  });

  try {
    let reduced = true;
    globalThis.window = { devicePixelRatio: 3 }; // should cap at 2
    globalThis.matchMedia = () => ({ matches: reduced });
    globalThis.document = {
      createElement(tag) {
        if (tag === 'canvas') reliefCreated++;
        return { width: 0, height: 0, getContext: () => makeCtx() };
      },
    };

    const mockOutside = {
      field: { height: () => 0, drift: () => 0.3, density: () => 0.5 },
      mesaTop: () => -10,
      road: [[0, 0], [0, -80]],
    };

    // Shared relief canvas is painted once and reused by both WorldMap and TacticalMinimap
    const r1 = paintReliefCanvas(mockOutside, () => 0);
    const r2 = paintReliefCanvas(mockOutside, () => 0);
    assert.equal(r1, r2, 'paintReliefCanvas caches per outside instance');
    assert.equal(reliefCreated, 1, 'paintReliefCanvas rasterizes only once');

    const canvas = { width: 0, height: 0, getContext: () => makeCtx() };
    const root = { hidden: true, addEventListener() {} };
    const badge = { textContent: '' };
    const mm = new TacticalMinimap({ root, canvas, badge, outside: mockOutside, ground: () => 0 });

    const baseFrame = {
      player: { x: 0, z: 0 },
      yaw: 0,
      mode: 'recon',
      driving: false,
      rover: { x: 20, z: -20 },
      speeder: { x: -15, z: -10 },
      shuttle: { x: 40, y: 10, z: -30 },
      wingman: { active: true, pos: { x: 4, z: -4 } },
      encounters: {
        foes: [{ pos: { x: 18, z: -35 }, dead: false, charge: 0.6 }],
        barrels: [{ pos: { x: 14, z: -28 }, active: true }],
      },
      wardens: {
        members: [{ pos: { x: -40, z: -60 }, dead: false, boss: true }],
      },
      baseItems: [
        { kind: 'turret', pos: { x: 10, z: -10 } },
        { kind: 'hab', pos: { x: -12, z: -14 } },
      ],
      worldEvent: { kind: 'geode', pos: { x: 55, z: -55 } },
      pinnedTarget: { id: 'lm:spire', x: 0, z: -140 },
      now: 1000,
    };

    mm.draw(baseFrame);
    assert.equal(canvas.width, MINIMAP_SIZE * 2, 'DPR is capped at 2');
    assert.equal(canvas.height, MINIMAP_SIZE * 2, 'DPR height is capped at 2');
    assert.equal(badge.textContent, 'RECON · 180m');
    assert.equal(reliefCreated, 1, 'TacticalMinimap reuses cached relief canvas');
    assert.ok(drawCalls > 0, 'initial frame draws');
    const cachedRoute = mm._route;
    assert.ok(cachedRoute && cachedRoute.length >= 2, 'route computed for pinned target');

    // Reduced motion: advancing `now` with unchanged entity state skips redraws completely
    drawCalls = 0;
    mm.draw({ ...baseFrame, now: 1500 });
    assert.equal(drawCalls, 0, 'idle reduced-motion frame performs zero canvas draw calls');
    assert.equal(mm._route, cachedRoute, 'route is reused without recomputing');

    // Small movement (< 18 m off route) redraws canvas but keeps cached route
    drawCalls = 0;
    mm.draw({ ...baseFrame, player: { x: 4, z: -6 }, now: 1600 });
    assert.ok(drawCalls > 0, 'player movement triggers redraw');
    assert.equal(mm._route, cachedRoute, 'small movement does not recompute route');

    // Large deviation (> 18 m off route) recomputes route
    mm.draw({ ...baseFrame, player: { x: 45, z: 0 }, now: 1700 });
    assert.notEqual(mm._route, cachedRoute, 'deviation > 18 m recomputes route');

    // Driving auto-selects 320 m radius badge
    mm.draw({ ...baseFrame, driving: true, now: 1800 });
    assert.equal(badge.textContent, 'DRIVE · 320m');

    // Normal motion with active pulse redraws when time bucket advances
    reduced = false;
    mm.draw({ ...baseFrame, now: 2000 });
    drawCalls = 0;
    mm.draw({ ...baseFrame, now: 2200 });
    assert.ok(drawCalls > 0, 'normal motion redraws pulsing threat/event across time buckets');
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
    if (prevMatchMedia === undefined) delete globalThis.matchMedia;
    else globalThis.matchMedia = prevMatchMedia;
  }
}

// -----------------------------------------------------------------------------
// 5. Settings persistence for settings.minimap
// -----------------------------------------------------------------------------
{
  const store = mockLocalStorage();
  const KEY = 'lilac-frontier-settings-v1';
  assert.equal(DEFAULTS.minimap, 'recon');
  store.set(KEY, JSON.stringify({ minimap: 'tactical' }));
  assert.equal(loadSettings().minimap, 'tactical');
  store.set(KEY, JSON.stringify({ minimap: 'off' }));
  assert.equal(loadSettings().minimap, 'off');
  store.set(KEY, JSON.stringify({ minimap: 'bogus' }));
  assert.equal(loadSettings().minimap, 'recon');
}

// -----------------------------------------------------------------------------
// 6. Multi-realm blueprints, Borderlands-style gold goal navigation & UI toggle
// -----------------------------------------------------------------------------
{
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevMatchMedia = globalThis.matchMedia;

  let drawCalls = 0;
  let strokeColors = [];
  let fillColors = [];
  const makeCtx = () => ({
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    lineDashOffset: 0,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    save() { drawCalls++; },
    restore() { drawCalls++; },
    scale() { drawCalls++; },
    translate() { drawCalls++; },
    rotate() { drawCalls++; },
    clearRect() { drawCalls++; },
    fillRect() { drawCalls++; fillColors.push(this.fillStyle); },
    strokeRect() { drawCalls++; strokeColors.push(this.strokeStyle); },
    beginPath() { drawCalls++; },
    closePath() { drawCalls++; },
    moveTo() { drawCalls++; },
    lineTo() { drawCalls++; },
    arc() { drawCalls++; },
    clip() { drawCalls++; },
    fill() { drawCalls++; fillColors.push(this.fillStyle); },
    stroke() { drawCalls++; strokeColors.push(this.strokeStyle); },
    setLineDash() { drawCalls++; },
    drawImage() { drawCalls++; },
    fillText() { drawCalls++; },
    createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
    putImageData() {},
  });

  try {
    globalThis.window = { devicePixelRatio: 1 };
    globalThis.matchMedia = () => ({ matches: true });
    globalThis.document = {
      createElement: () => ({ width: 0, height: 0, getContext: () => makeCtx() }),
    };

    const classSet = new Set();
    const goalRoot = {
      hidden: true,
      classList: {
        toggle(cls, force) {
          if (force) classSet.add(cls);
          else classSet.delete(cls);
        },
        contains(cls) { return classSet.has(cls); },
      },
    };
    const goalName = { textContent: '' };
    const goalDist = { textContent: '' };
    const badge = { textContent: '' };
    const canvas = { width: 0, height: 0, getContext: () => makeCtx() };
    const root = { hidden: true, addEventListener() {} };

    // Starts indoors with outside = null (deferred exterior load)
    const mm = new TacticalMinimap({
      root, canvas, badge, goalRoot, goalName, goalDist,
      outside: null, ground: () => 0,
    });

    const stationFrame = {
      context: 'station',
      player: { x: 0, y: 0, z: 0 },
      yaw: 0,
      mode: 'recon',
      goalTarget: { id: 'airlock', name: 'AIRLOCK', x: -7.7, y: 0, z: -18.9, dist: 21 },
      goalRoute: [{ x: 0, y: 0, z: 0 }, { x: -7.7, y: 0, z: -8 }, { x: -7.7, y: 0, z: -18.9 }],
      allies: [{ x: -2, y: 1, z: -3 }],
      now: 1000,
    };
    mm.draw(stationFrame);
    assert.equal(badge.textContent, 'KESTREL · 38m');
    assert.equal(goalRoot.hidden, false);
    assert.equal(goalRoot.classList.contains('is-pin'), false);
    assert.equal(goalName.textContent, 'AIRLOCK');
    assert.equal(goalDist.textContent, '21 m');
    assert.ok(strokeColors.includes('#ffd45a'), 'gold goal route line drawn indoors');
    assert.ok(fillColors.includes('#ffd45a'), 'gold goal objective marker drawn indoors');

    // Idle reduced-motion frame indoors performs zero draw calls
    drawCalls = 0;
    mm.draw({ ...stationFrame, now: 2000 });
    assert.equal(drawCalls, 0, 'idle reduced-motion station frame performs zero draw calls');

    // Cryo Vault badge + elevation arrow
    mm.draw({ ...stationFrame, player: { x: 0, y: -8.2, z: 5 }, goalTarget: { id: 'lift', name: 'LIFT', x: 0, y: 0, z: 5, dist: 8 }, now: 2100 });
    assert.equal(badge.textContent, 'VAULT · 38m');
    assert.equal(goalDist.textContent, '8 m ▲');

    // Fallback to cyan pinnedTarget readout when no goalTarget is present
    mm.draw({
      context: 'station',
      player: { x: 0, y: 0, z: 0 },
      yaw: 0,
      mode: 'recon',
      pinnedTarget: { id: 'camp', name: 'Camp 04', x: 0, y: 0, z: -120, dist: 120 },
      now: 2200,
    });
    assert.equal(goalRoot.hidden, false);
    assert.equal(goalRoot.classList.contains('is-pin'), true);
    assert.equal(goalName.textContent, 'CAMP 04');
    assert.equal(goalDist.textContent, '120 m');

    // Hidden readout when neither goal nor pin exists
    mm.draw({ context: 'station', player: { x: 0, y: 0, z: 0 }, yaw: 0, mode: 'recon', now: 2300 });
    assert.equal(goalRoot.hidden, true);

    // Starship Deck 01 / Deck 02 switching
    mm.draw({ context: 'starship', player: { x: ORBIT.x, y: ORBIT.y, z: ORBIT.z }, yaw: 0, mode: 'tactical', now: 2400 });
    assert.equal(badge.textContent, 'DECK 01 · 24m');
    mm.draw({ context: 'starship', player: { x: ORBIT.x, y: ORBIT.y - 4.5, z: ORBIT.z }, yaw: 0, mode: 'tactical', now: 2500 });
    assert.equal(badge.textContent, 'DECK 02 · 24m');

    // EVA and Space radar badges + rim-clamped gold arrow for distant space goal
    fillColors = [];
    mm.draw({
      context: 'eva',
      player: { x: ORBIT.x, y: ORBIT.y, z: ORBIT.z },
      yaw: 0,
      mode: 'recon',
      spaceTargets: [{ x: ORBIT.x + 12, y: ORBIT.y + 20, z: ORBIT.z - 10, hostile: false }],
      now: 2600,
    });
    assert.equal(badge.textContent, 'EVA · 90m');

    fillColors = [];
    mm.draw({
      context: 'space',
      player: { x: 0, y: 1200, z: 0 },
      yaw: 0,
      mode: 'recon',
      goalTarget: { id: 'relay', name: 'RELAY KSO-R4', x: 1800, y: 1250, z: -400, dist: 1844 },
      spaceTargets: [{ x: 200, y: 1200, z: -150, hostile: true }],
      now: 2700,
    });
    assert.equal(badge.textContent, 'ORBIT · 900m');
    assert.equal(goalDist.textContent, '1.8 km ▲');
    assert.ok(fillColors.includes('#ffd45a'), 'clamped gold rim chevron drawn for far space goal');
    assert.ok(fillColors.includes('#ff4558'), 'hostile space target drawn in red');

    // setOutside() attaches deferred exterior terrain cleanly
    const mockOutside = { field: { height: () => 0, drift: () => 0.2, density: () => 0.5 }, mesaTop: () => -10, road: [] };
    mm.setOutside(mockOutside);
    assert.equal(mm.outside, mockOutside);
    mm.draw({
      context: 'surface',
      player: { x: 0, y: 0, z: 0 },
      yaw: 0,
      mode: 'recon',
      goalTarget: { id: 'spire', name: 'CHOIR SPIRE', x: 0, y: 0, z: -140, dist: 140 },
      now: 2800,
    });
    assert.ok(mm._goalRoute && mm._goalRoute.length >= 2, 'surface goal route uses cached Dijkstra path');
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
    if (prevMatchMedia === undefined) delete globalThis.matchMedia;
    else globalThis.matchMedia = prevMatchMedia;
  }

  // UI.prototype.toggleMinimap remembers last active zoom mode and flips aria-pressed
  const attrs = new Map();
  const fakeBtn = { setAttribute: (k, v) => attrs.set(k, v) };
  const changes = [];
  const flashes = [];
  const fakeUi = Object.assign(Object.create(UI.prototype), {
    settings: { minimap: 'tactical' },
    minimapBtn: fakeBtn,
    inputs: {},
    _lastMinimapMode: 'recon',
    _syncSuit() {},
    _syncVisualPreset() {},
    _refreshOutput() {},
    handlers: { onChange: (k, v) => changes.push([k, v]) },
    flash: (msg) => flashes.push(msg),
  });
  fakeUi.sync();
  assert.equal(attrs.get('aria-pressed'), 'true');
  assert.equal(fakeUi._lastMinimapMode, 'tactical');

  assert.equal(fakeUi.toggleMinimap(), 'off');
  assert.equal(attrs.get('aria-pressed'), 'false');
  assert.equal(fakeUi.settings.minimap, 'off');

  assert.equal(fakeUi.toggleMinimap(), 'tactical', 're-enabling restores last active zoom mode');
  assert.equal(attrs.get('aria-pressed'), 'true');
  assert.equal(fakeUi.settings.minimap, 'tactical');
  assert.deepEqual(changes, [['minimap', 'off'], ['minimap', 'tactical']]);
  assert.deepEqual(flashes, ['Minimap: Off', 'Minimap: Tactical']);
}

console.log('minimap tests passed');
