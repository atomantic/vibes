import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerThreeLoader } from './helpers.mjs';
registerThreeLoader();
const THREE = await import('three');
const { PlayerRig } = await import('../src/player.js');
const { KitHud } = await import('../src/kitHud.js');
const { UI } = await import('../src/ui.js');
const { createTerminalLoader, renderOptionalStatus } = await import('../src/optionalView.js');
const { scheduleInkEdges } = await import('../src/glbLoader.js');

class El {
  constructor() { this.dataset = {}; this.attrs = {}; this.children = []; this.textContent = ''; this.hidden = false; }
  setAttribute(key, value) { this.attrs[key] = value; }
  replaceChildren(...children) { this.children = children; }
  get firstElementChild() { return this.children[0]; }
  contains() { return false; }
}
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const orig = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch, warn: console.warn };
const warnings = [];
console.warn = (...args) => warnings.push(args);
const packModal = new El();
globalThis.document = { activeElement: null, createElement: () => new El(), getElementById: (id) => id === 'packModal' ? packModal : null };
function expectStatus(body, phrase) {
  const note = body.firstElementChild;
  assert.equal(note.attrs.role, 'status');
  assert.match(note.textContent, phrase);
}
try {
  // The real rig update used to clear its rejected promise every network failure,
  // resulting in a new network request on each subsequent frame.
  globalThis.window = {};
  let fetches = 0;
  globalThis.fetch = async () => { fetches++; throw new Error('permanent GLB failure'); };
  const rig = new PlayerRig(new THREE.Scene(), { glbUrl: 'https://example.invalid/failure.glb' });
  const controls = { mode: 'walk', pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: 0, pitch: 0, grounded: true, sliding: false, slamming: false, jetting: false, dashTimer: 0, evaThrust: 0 };
  const opts = { controls, thirdPerson: true, visible: true, tool: 'blaster' };
  rig.update(0.016, 0, opts);
  assert.equal(await rig.ensureGLBLoaded(), false);
  for (let frame = 0; frame < 60; frame++) {
    rig.update(0.016, frame * 0.016, opts);
    await Promise.resolve();
  }
  await tick();
  assert.equal(fetches, 1, 'permanent GLB rejection is terminal across simulation frames');
  assert.equal(rig.glbLoaded, false);
  assert.equal(rig.root.visible, true);
  assert.equal(rig.upperBody.visible, true, 'procedural suit remains visible');
  rig.update(0.016, 1, { ...opts, thirdPerson: false });
  assert.equal(rig.fpArms.visible, true, 'procedural first-person arms remain visible');
  assert.equal(await rig.ensureGLBLoaded(), false, 'view toggles do not retry rejected GLB');
  assert.equal(fetches, 1);
  if (orig.window === undefined) delete globalThis.window; else globalThis.window = orig.window;

  // Exercise production KitHud.preload/render and actual terminal factory.
  const packBody = new El();
  let packAttempts = 0;
  const packGate = deferred();
  const kit = Object.assign(Object.create(KitHud.prototype), {
    view: null, _packArgs: [packBody], _packUnavailable: false, _packRenderPromise: null,
    _loadPackView: createTerminalLoader(() => { packAttempts++; return packGate.promise; }, 'Field Pack test'),
  });
  const first = kit.render();
  assert.equal(kit.render(), first, 'concurrent pack open shares one rendering promise');
  expectStatus(packBody, /Loading Field Pack/);
  packGate.reject(new Error('module unavailable'));
  await first;
  expectStatus(packBody, /unavailable.*Reload/);
  assert.equal(await kit.preload(), null, 'background preload also resolves safely');
  for (let i = 0; i < 10; i++) await kit.render();
  assert.equal(packAttempts, 1, 'permanently unavailable pack is not retried');
  expectStatus(packBody, /unavailable.*Reload/);

  // Healthy pack keeps its original view.open behavior, including later opens.
  let opens = 0;
  let healthyAttempts = 0;
  const healthy = Object.assign(Object.create(KitHud.prototype), {
    view: null, _packArgs: [new El()], _packUnavailable: false, _packRenderPromise: null,
    _loadPackView: createTerminalLoader(() => { healthyAttempts++; return { open() { opens++; } }; }, 'Healthy Pack'),
  });
  await healthy.render();
  healthy.render();
  assert.equal(opens, 2);
  assert.equal(healthyAttempts, 1);

  // Receiver asynchronous open must not leave stale or blank tab content.
  // Test the real UI panel renderer and terminal module loader without a DOM browser.
  function receiverFixture(factory) {
    const body = new El();
    const stale = new El(); stale.textContent = 'previous tab'; body.replaceChildren(stale);
    return Object.assign(Object.create(UI.prototype), {
      codexBody: body, codexModal: new El(), codexTab: 'lastLight', handlers: {},
      _receiverFn: null, _receiverUnavailable: false, _receiverRenderPromise: null,
      _loadReceiver: createTerminalLoader(factory, 'Last Light receiver test'),
      _syncCodexBodyFade() {},
    });
  }
  let receiverAttempts = 0;
  const receiverGate = deferred();
  const ui = receiverFixture(() => { receiverAttempts++; return receiverGate.promise; });
  const p = ui._renderReceiverPanel({});
  assert.equal(ui._renderReceiverPanel({}), p);
  expectStatus(ui.codexBody, /Loading Last Light receiver/);
  receiverGate.reject(new Error('receiver module unavailable'));
  await p;
  expectStatus(ui.codexBody, /unavailable.*Reload/);
  assert.equal(await ui.preloadReceiver(), null);
  for (let i = 0; i < 10; i++) await ui._renderReceiverPanel({});
  assert.equal(receiverAttempts, 1);
  expectStatus(ui.codexBody, /unavailable.*Reload/);

  // A delayed receiver load cannot overwrite a different selected tab. A later
  // explicit open uses the loaded renderer, not stale captured state.
  const goodGate = deferred();
  const good = receiverFixture(() => goodGate.promise);
  const opened = good._renderReceiverPanel({ name: 'old' });
  good.codexTab = 'missions';
  const missions = new El(); missions.textContent = 'missions'; good.codexBody.replaceChildren(missions);
  const states = [];
  goodGate.resolve((body, state) => { states.push(state.name); const e = new El(); e.textContent = state.name; body.replaceChildren(e); });
  await opened;
  assert.equal(good.codexBody.firstElementChild.textContent, 'missions');
  assert.deepEqual(states, []);
  good.codexTab = 'lastLight';
  good._renderReceiverPanel({ name: 'new' });
  assert.deepEqual(states, ['new']);
  assert.equal(good.codexBody.firstElementChild.textContent, 'new');

  // A thrown deferred contour callback must settle (without uncaught async
  // error), dispose its owned temporary geometry, and process later contours.
  const geometries = [new THREE.BoxGeometry(), new THREE.BoxGeometry()];
  let disposed = 0, processed = 0;
  for (const geo of geometries) geo.addEventListener('dispose', () => disposed++);
  await scheduleInkEdges(geometries.map((geo) => ({ geo, inkAngle: 40, disposeGeo: true })), {
    budgetMs: 0,
    onEdge(edges) {
      if (++processed === 1) throw new Error('optional contour failed');
      edges.dispose();
    },
  });
  assert.equal(processed, 2);
  assert.equal(disposed, 2);
  assert.equal(warnings.filter(a => String(a[0]).includes('Exo-Suit GLB unavailable')).length, 1);
  assert.equal(warnings.filter(a => String(a[0]).includes('Field Pack test unavailable')).length, 1);
  assert.equal(warnings.filter(a => String(a[0]).includes('Last Light receiver test unavailable')).length, 1);
  assert.equal(warnings.filter(a => String(a[0]).includes('Optional GLB ink unavailable')).length, 1);
} finally {
  for (const [key, value] of Object.entries(orig)) {
    if (key === 'warn') { console.warn = value; continue; }
    if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
  }
}
// Exercise the exact orbital update/touch-context production block from
// stepSimulation. A merge had retained the eager update alongside the new
// lazy-safe update; cold title=0 then crashed before orbital modules existed.
{
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const start = src.indexOf('  // Orbital pulse cannon, Homing Micro-Missiles');
  const end = src.indexOf('  if (spaceCombat?.engaged', start);
  assert.ok(start >= 0 && end > start);
  const vehicles = src.slice(src.indexOf('function activeGroundVehicle()'), src.indexOf('function enterSpeeder()'));
  const block = vehicles + src.slice(start, end) + '\nreturn surveyPosition();';
  const step = new Function('deepSpace', 'spaceCombat', 'flySurvey', 'controls', 'shuttle',
    'ui', 'fade', 'visorAllowed', 'gear', 'rover', 'speeder', 'spaceMiner', 'live', 'aboard', 'camera', 't', block);
  const controls = { mode: 'walk', keys: new Set(), grounded: true, frozen: false };
  const shuttle = { landed: true, autopilot: false, warp: false, space: 1, cockpit: true };
  const context = [];
  const ui = { photoMode: false, setTouchContext: (value) => context.push(value) };
  let surveyCalls = 0;
  let rover = null, speeder = null;
  const run = (deep, combat) => step(deep, combat, () => { surveyCalls++; }, controls, shuttle,
    ui, null, () => true, null, rover, speeder, null, 0.016, false, {}, 1);
  run(undefined, undefined);
  assert.equal(context[0].shuttleCombat, false, 'cold surface tick has no orbital subsystem');
  assert.equal(context[0].shuttleCockpit, true);
  const updates = [];
  const combat = { engaged: false, update(dt, opts) { updates.push(opts.active); this.engaged = true; } };
  controls.mode = 'fly'; shuttle.landed = false;
  run({ active: false }, combat);
  assert.deepEqual(updates, [true], 'one home-orbit combat update, not two');
  assert.equal(context[1].shuttleCombat, true, 'touch context reads current-frame combat state');
  run({ active: true }, combat);
  assert.deepEqual(updates, [true, false], 'one off-world combat update with home combat disabled');
  assert.equal(surveyCalls, 1, 'deep-space survey ticks exactly once');
  rover = { headlights: false, group: { position: { x: 118, z: 4 } } };
  speeder = { headlights: true, group: { position: { x: 40, z: 6 } } };
  controls.mode = 'drive';
  for (const vehicle of [speeder, rover]) {
    controls.vehicle = vehicle;
    assert.equal(run(null, null), vehicle.group.position, 'survey originates at the occupied vehicle');
    assert.equal(context.at(-1).roverLights, vehicle.headlights);
  }
}
console.log('optionalView: terminal GLB/module failures, visible fallback, healthy opens, stale tab guard, async contour failure and cold orbital tick verified');

// The actual main.js optional wiring must absorb rejected imports even when
// invoked fire-and-forget by the exterior trigger, map UI and every frame.
// Required restore/debug startup paths must still call rejecting ensure*.
{
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const piece = (start, end) => {
    const a = src.indexOf(start), b = src.indexOf(end, a);
    assert.ok(a >= 0 && b > a, `production block ${start}`);
    return src.slice(a, b);
  };
  const names = ['Exterior', 'Leviathan', 'SkySong', 'BaseBuild', 'Orbital', 'Trophies', 'LastLight', 'WorldMap', 'GalaxyMap'];
  const attempts = Object.fromEntries(names.map(name => [name, 0]));
  const pending = Object.fromEntries(names.map(name => [name, deferred()]));
  const ensure = Object.fromEntries(names.map(name => [name, () => { attempts[name]++; return pending[name].promise; }]));
  const alerts = [], warnings = [], unhandled = [];
  const world = new El(), galaxy = new El();
  const doc = { createElement: () => new El(), getElementById: id => id === 'mapReadout' ? world : galaxy };
  const original = { document: globalThis.document, warn: console.warn };
  globalThis.document = doc;
  console.warn = (...args) => warnings.push(args);
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const wire = new Function('createTerminalLoader', 'renderOptionalStatus', 'ui', 'document',
      ...names.map(name => 'ensure' + name),
      `let exteriorTriggered = false, ship = null, kitHud = null, settings = {}, worldMap = null,
        lastLightMod = null;
        ${piece('const unavailableMessage =', 'const getLastLightOp =')}
        ${piece('function triggerExteriorAssets()', 'function boardShip()')}
        ${piece('function drawMap()', '// The helmet lamp toggle')}
        ${piece('function withLastLight(fn)', 'const compiledRealms')}
        return { triggerExteriorAssets, drawMap, withLastLight,
          ${names.map(name => 'load' + name).join(',')} };`);
    const ui = { mapModal: { hidden: false }, flash: message => alerts.push(message) };
    const wired = wire(createTerminalLoader, renderOptionalStatus, ui, doc, ...names.map(name => ensure[name]));
    wired.triggerExteriorAssets(); // no awaiting or caller-installed catch
    wired.drawMap();
    wired.loadGalaxyMap();
    wired.loadOrbital();
    wired.loadTrophies();
    let receiverAction = 0;
    wired.withLastLight(() => receiverAction++);
    await Promise.resolve();
    for (const name of names) pending[name].reject(new Error(name + ' module missing'));
    await tick();
    // Real frame/UI callers repeat after permanent failure; no new import,
    // duplicate failure notice, unhandled rejection, or callback on null.
    for (let frame = 0; frame < 60; frame++) {
      wired.triggerExteriorAssets();
      wired.drawMap();
      wired.loadOrbital();
      wired.loadTrophies();
      wired.loadGalaxyMap();
    }
    await tick();
    assert.deepEqual(Object.values(attempts), names.map(() => 1));
    assert.equal(warnings.length, names.length);
    assert.equal(alerts.length, names.length - 2);
    assert.equal(receiverAction, 0);
    assert.deepEqual(unhandled, []);
    assert.match(world.textContent, /Survey map unavailable.*Reload/);
    expectStatus(galaxy, /Galaxy map unavailable.*Reload/);
    for (const name of names) assert.equal(await wired['load' + name](), null);
    // Healthy completion still returns actual module instance, no failure UI.
    const healthy = {};
    const load = createTerminalLoader(async () => healthy, 'healthy', () => assert.fail('healthy loader failed'));
    assert.equal(await load(), healthy);
    assert.equal(await load(), healthy);
    // Required orbital saved-position restoration and persisted base mount
    // intentionally still reject; only the optional background call is safe.
    assert.match(piece('async function ensureRealmForPosition(', '\n}'), /await ensureOrbital\(\)/);
    assert.match(piece('function hasSavedBase()', '\n}'), /return !speedrunActive && Boolean\(storage\.getItem\(BASE_SAVE_KEY\)\.value\)/);
    assert.match(piece('if (!wantsInitialTitle()) {\n    progress(0.92', '\n  }'), /await ensureSurfaceWorld\(\);[\s\S]*?if \(hasSavedBase\(\)\) await ensureBaseBuild\(\);/);
    assert.match(piece('async function hydrateSavedBaseForLaunch(', '\n}'), /await ensureBaseBuild\(\);[\s\S]*?catch \(err\)[\s\S]*?return false;/);
    assert.match(piece('function startOperation()', '\n}'), /hasSavedBase\(\) && !await hydrateSavedBaseForLaunch\(gen, startedFromTitle\)/);
    assert.match(piece('async function runStartExpedition(', '\n}'), /hasSavedBase\(\) && !await hydrateSavedBaseForLaunch\(gen, startedFromTitle\)/);
    const requiredBase = new Function('surfaceWorldLoaded', 'surfaceAtFn', 'faulted', 'ensureSurfaceWorld', 'baseBuildLoader',
      piece('async function ensureBaseBuild()', '\n}') + '\n} return ensureBaseBuild;')(
      true, () => 1, false, () => assert.fail('surface is already ready'), ensure.BaseBuild);
    await assert.rejects(requiredBase(), /module missing/);
    await assert.rejects(ensure.Orbital(), /module missing/);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    console.warn = original.warn;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
  }
}
console.log('optionalView: actual exterior/map/optional preloads have terminal failure and no unhandled rejections; required restore remains rejecting');
