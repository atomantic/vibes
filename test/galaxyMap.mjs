// Pure-Node unit tests for the 3D Universe / Galaxy Map & Serath System Orrery (src/galaxyMap.js).
import assert from 'node:assert/strict';
import {
  GalaxyMap, STAR_SYSTEMS, SYSTEM_BODIES, GALAXY_FILTERS,
  SYSTEM_BY_ID, BODY_BY_ID, computeHyperRoute,
} from '../src/galaxyMap.js';

assert.ok(STAR_SYSTEMS.length >= 14, '14 charted First Choir star systems');
assert.ok(SYSTEM_BODIES.length >= 6, '6 orbital destinations in Serath system');
assert.ok(SYSTEM_BY_ID['solis-iv'] && BODY_BY_ID['prism-belt']);

const selections = [];
const map = new GalaxyMap(null, { onSelect: (s) => selections.push(s) });

assert.equal(map.view, 'system');
assert.equal(map.currentSystemId, 'solis-iv');
assert.equal(map.getSelected().item.id, 'prism-belt');

// Cycle orbital bodies cleanly
map.cycleSelection(1);
assert.equal(map.getSelected().item.id, 'relay-r4');
assert.ok(selections.length >= 1);

// Switch to 3D Galaxy view & test NMS filters
map.setView('galaxy');
assert.equal(map.view, 'galaxy');
assert.equal(map.getSelected().item.id, 'vespera-prime');

map.setFilter('choir');
const choirStars = STAR_SYSTEMS.filter((s) => map.matchesFilter(s));
assert.ok(choirStars.length >= 5 && choirStars.every((s) => s.choirPath), 'Choir Path filter isolates golden hyperlane stars');

map.setFilter('peaceful');
assert.ok(STAR_SYSTEMS.filter((s) => map.matchesFilter(s)).every((s) => s.conflictTier === 1), 'Peaceful filter isolates low-conflict stars');

map.setFilter('all');
assert.equal(map.select('galactic-core'), true);
assert.equal(map.getSelected().item.name, 'Galactic Core Relay');
assert.equal(map.select('no-such-star'), false);

// Shortest-path BFS multi-hop hyperlane route planner & discovery tracking
const coreRoute = computeHyperRoute('solis-iv', 'galactic-core');
assert.equal(coreRoute.ids[0], 'solis-iv');
assert.equal(coreRoute.ids[coreRoute.ids.length - 1], 'galactic-core');
assert.equal(coreRoute.jumps, 3, 'Solis-IV -> Halcyon Gate -> Choir Nexus -> Galactic Core is 3 jumps');
assert.ok(coreRoute.totalLy > 400, 'Route computes cumulative light-years');
assert.equal(map.visitedSystems.has('solis-iv'), true);
map.markVisited('vespera-prime');
assert.equal(map.visitedSystems.size, 2);

// Camera zoom & reset controls
const z0 = map._targetZoom;
map.zoomBy(1.2);
assert.ok(map._targetZoom > z0);
map.resetCamera();
assert.ok(map._targetFocus.x === 0 && map._targetFocus.y === 0 && map._targetFocus.z === 0);

// Every hyperlane link points to a valid star system
for (const s of STAR_SYSTEMS) {
  for (const l of s.links) assert.ok(SYSTEM_BY_ID[l], `valid hyperlane ${s.id} -> ${l}`);
}
assert.deepEqual(GALAXY_FILTERS, ['all', 'choir', 'economy', 'peaceful']);

// Reduced motion: freezes orbital time, snaps camera easing, and responds live to toggles.
{
  const listeners = [];
  const mq = {
    matches: true,
    addEventListener(type, fn) { if (type === 'change') listeners.push(fn); },
  };
  const prevMatchMedia = globalThis.matchMedia;
  globalThis.matchMedia = () => mq;
  try {
    const rmMap = new GalaxyMap(null);
    assert.equal(rmMap.reducedMotion, true);
    rmMap.setView('galaxy');
    rmMap.select('galactic-core');
    assert.deepEqual(rmMap._focus, rmMap._targetFocus, 'reduced motion snaps focus immediately');
    rmMap.zoomBy(1.25);
    assert.equal(rmMap.zoom, rmMap._targetZoom, 'reduced motion snaps zoom immediately');
    rmMap.render(0.5);
    assert.equal(rmMap._t, 0, 'orbital time stays frozen under reduced motion');

    // Toggle reduced motion off live (without reload)
    mq.matches = false;
    for (const fn of listeners) fn({ matches: false });
    assert.equal(rmMap.reducedMotion, false);
    rmMap.render(0.5);
    assert.equal(rmMap._t, 0.5, 'orbital time resumes immediately when reduced motion is disabled');

    // Toggle reduced motion back on live
    rmMap._targetZoom = 1.6;
    mq.matches = true;
    for (const fn of listeners) fn({ matches: true });
    assert.equal(rmMap.reducedMotion, true);
    assert.equal(rmMap.zoom, 1.6, 'camera snaps immediately when reduced motion is enabled live');
    rmMap.render(0.5);
    assert.equal(rmMap._t, 0.5, 'orbital time freezes immediately again');

    // Partial matchMedia mock without addEventListener constructs cleanly
    globalThis.matchMedia = () => ({ matches: true });
    const partialMap = new GalaxyMap(null);
    assert.equal(partialMap.reducedMotion, true, 'initial reducedMotion is read even when addEventListener is omitted');
  } finally {
    globalThis.matchMedia = prevMatchMedia;
  }
}

// A swipe the browser takes over to scroll (pointercancel) never selects; a tap still does (#420).
{
  const on = {};
  const canvas = {
    style: {},
    addEventListener: (type, fn) => { on[type] = fn; },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  };
  const touchMap = new GalaxyMap(canvas);
  const picks = [];
  touchMap.pickAt = (x, y) => picks.push([x, y]);
  const at = { pointerId: 1, clientX: 40, clientY: 60 };
  on.pointerdown(at);
  on.pointercancel(at);
  on.pointerup(at);
  assert.deepEqual(picks, [], 'cancelled swipe picks nothing');
  on.pointerdown(at);
  on.pointerup(at);
  assert.deepEqual(picks, [[40, 60]], 'tap still picks');
}

console.log('galaxyMap: 3D system orrery, 14-star galaxy cluster, BFS routes, filters & selection passed');
