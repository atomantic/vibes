// Pure-Node unit tests for the 3D Universe / Galaxy Map & Serath System Orrery (src/galaxyMap.js).
import assert from 'node:assert/strict';
import { GalaxyMap, computeHyperRoute } from '../src/galaxyMap.js';
import {
  STAR_SYSTEMS, SYSTEM_BODIES, GALAXY_FILTERS, SYSTEM_BY_ID, BODY_BY_ID,
} from '../src/worldData.js';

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

// Keyboard parity on #galaxyCanvas: tabIndex, ARIA linkage, arrows, Enter/Space, +/-, 0, V.
{
  const on = {};
  const attrs = {};
  const canvas = {
    style: {},
    addEventListener: (type, fn) => { on[type] = fn; },
    getAttribute: (k) => attrs[k] ?? null,
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  };
  const warps = [];
  const kbMap = new GalaxyMap(canvas, { onWarp: (sel) => warps.push(sel) });
  assert.equal(canvas.tabIndex, 0, '#galaxyCanvas sets tabIndex = 0');
  assert.ok(attrs['aria-label']?.length > 0, '#galaxyCanvas sets aria-label');
  assert.equal(attrs['aria-describedby'], 'galaxyCanvasHint', '#galaxyCanvas links aria-describedby to hint');

  const sendKey = (evt) => {
    let prevented = false;
    on.keydown({ preventDefault() { prevented = true; }, ...evt });
    return prevented;
  };

  const initialId = kbMap.selectedId;
  assert.equal(sendKey({ code: 'ArrowRight', key: 'ArrowRight' }), true);
  assert.notEqual(kbMap.selectedId, initialId, 'ArrowRight cycles selection forward');
  assert.equal(sendKey({ code: 'ArrowLeft', key: 'ArrowLeft' }), true);
  assert.equal(kbMap.selectedId, initialId, 'ArrowLeft cycles selection backward');

  const zStart = kbMap._targetZoom;
  assert.equal(sendKey({ code: 'Equal', key: '+' }), true);
  assert.ok(kbMap._targetZoom > zStart, '+ zooms in');
  const zIn = kbMap._targetZoom;
  assert.equal(sendKey({ code: 'Minus', key: '-' }), true);
  assert.ok(kbMap._targetZoom < zIn, '- zooms out');

  kbMap._targetYaw = 2.0;
  assert.equal(sendKey({ code: 'Digit0', key: '0' }), true);
  assert.equal(kbMap._targetYaw, 0.42, '0 resets camera');

  assert.equal(sendKey({ code: 'KeyV', key: 'v' }), true);
  assert.equal(kbMap.view, 'galaxy', 'V switches from system to galaxy view');
  assert.equal(sendKey({ code: 'KeyV', key: 'v', repeat: true }), true);
  assert.equal(kbMap.view, 'galaxy', 'repeated V does not flicker views');
  assert.equal(sendKey({ code: 'KeyV', key: 'V' }), true);
  assert.equal(kbMap.view, 'system', 'V switches back to system view');

  assert.equal(sendKey({ code: 'Enter', key: 'Enter' }), true);
  assert.equal(sendKey({ code: 'Enter', key: 'Enter', repeat: true }), true);
  assert.equal(sendKey({ code: 'Space', key: ' ' }), true);
  assert.equal(warps.length, 2, 'Enter and Space each trigger onWarp once (ignoring repeat)');

  // Modifier-held shortcuts are ignored so browser zoom/commands are not hijacked
  const zBeforeCtrl = kbMap._targetZoom;
  assert.equal(sendKey({ code: 'Equal', key: '+', ctrlKey: true }), false);
  assert.equal(kbMap._targetZoom, zBeforeCtrl, 'Ctrl++ does not hijack browser zoom');
}

// Filter reconciliation: switching filters in galaxy view auto-selects a matching system.
{
  const events = [];
  const fMap = new GalaxyMap(null, { onSelect: (sel) => events.push(sel) });
  fMap.setView('galaxy');
  assert.equal(fMap.select('cinder-verge'), true, 'select non-choir high-conflict star');
  events.length = 0;
  fMap.setFilter('choir');
  const selAfterChoir = fMap.getSelected().item;
  assert.equal(fMap.matchesFilter(selAfterChoir), true, 'setFilter reconciles selectedId to a choir-matching system');
  assert.ok(events.length >= 1, 'reconciliation emits onSelect');

  // Keeping an already-matching selection does not jump unnecessarily
  const alreadyId = fMap.selectedId;
  events.length = 0;
  fMap.setFilter('all');
  assert.equal(fMap.selectedId, alreadyId, 'matching selection stays pinned when filter widens');
  assert.equal(events.length, 0, 'no redundant onSelect when selection already matches');
}

// Obstacle-aware label placement: zero collisions with icons/reticles/YOU or other labels at desktop & mobile sizes.
{
  const intersects = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  const makeMockCtx = () => {
    const strokes = [];
    const grad = { addColorStop() {} };
    return {
      strokes,
      font: '600 10px ui-monospace, monospace',
      save() {},
      restore() {},
      scale() {},
      createRadialGradient: () => grad,
      fillRect() {},
      strokeRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      arc() {},
      ellipse() {},
      closePath() {},
      fill() {},
      stroke() {},
      setLineDash() {},
      translate() {},
      rotate() {},
      measureText: (txt) => ({ width: String(txt).length * 6.2 }),
      strokeText(txt, x, y) { strokes.push({ txt, x, y }); },
      fillText() {},
    };
  };

  const prevWindow = globalThis.window;
  globalThis.window = { devicePixelRatio: 1 };
  try {
    for (const [label, cw, ch] of [['desktop', 860, 500], ['mobile', 350, 340]]) {
      const ctx = makeMockCtx();
      const canvas = {
        clientWidth: cw,
        clientHeight: ch,
        width: cw,
        height: ch,
        style: {},
        addEventListener() {},
        getContext: () => ctx,
      };
      const rMap = new GalaxyMap(canvas);

      // System view (Serath Orrery)
      rMap.render(0.016, { shipPos: { x: 0, y: 400, z: 0 } });
      const sysPlaced = rMap._lastPlacedLabels;
      const sysObs = rMap._lastLabelObstacles;
      assert.equal(sysPlaced.length, SYSTEM_BODIES.length + 1, `${label} system places all bodies + YOU`);
      assert.ok(sysPlaced.slice(0, 2).every((p) => p.priority === 0), `${label} system prioritizes YOU & selected`);
      assert.ok(ctx.strokes.length >= sysPlaced.length, `${label} system strokes labels for contrast`);
      for (let i = 0; i < sysPlaced.length; i++) {
        for (let j = i + 1; j < sysPlaced.length; j++) {
          assert.equal(
            intersects(sysPlaced[i].box, sysPlaced[j].box),
            false,
            `${label} system label "${sysPlaced[i].text}" overlaps "${sysPlaced[j].text}"`,
          );
        }
        for (const o of sysObs) {
          assert.equal(
            intersects(sysPlaced[i].box, o),
            false,
            `${label} system label "${sysPlaced[i].text}" overlaps icon/reticle/YOU obstacle`,
          );
        }
      }

      // Galaxy view (First Choir 14-star cluster)
      rMap.setView('galaxy');
      rMap._snapCamera();
      rMap.render(0.016);
      const galPlaced = rMap._lastPlacedLabels;
      const galObs = rMap._lastLabelObstacles;
      const onScreenStars = rMap._projected.filter((p) => p.x >= -24 && p.x <= cw + 24 && p.y >= -24 && p.y <= ch + 24);
      assert.equal(galPlaced.length, onScreenStars.length, `${label} galaxy places all on-screen star labels`);
      assert.ok(galPlaced.length >= 13, `${label} galaxy labels nearly all charted stars`);
      for (let i = 0; i < galPlaced.length; i++) {
        for (let j = i + 1; j < galPlaced.length; j++) {
          assert.equal(
            intersects(galPlaced[i].box, galPlaced[j].box),
            false,
            `${label} galaxy label "${galPlaced[i].text}" overlaps "${galPlaced[j].text}"`,
          );
        }
        for (const o of galObs) {
          assert.equal(
            intersects(galPlaced[i].box, o),
            false,
            `${label} galaxy label "${galPlaced[i].text}" overlaps star/reticle obstacle`,
          );
        }
      }
    }
  } finally {
    globalThis.window = prevWindow;
  }
}

// Empty-state rendering in renderGalaxyInspector when zero systems match the active filter.
{
  const { registerThreeLoader } = await import('./helpers.mjs');
  registerThreeLoader();
  const { UI } = await import('../src/ui.js');
  let resetFilterArg = null;
  let resetHandler = null;
  const qList = {
    innerHTML: '',
    querySelector(sel) {
      if (sel !== '#galFilterResetBtn') return null;
      return { addEventListener: (type, fn) => { if (type === 'click') resetHandler = fn; } };
    },
    querySelectorAll: () => [],
  };
  const fakeUi = {
    panel: { querySelector: () => null, querySelectorAll: () => [] },
    settings: { shipClass: 'fighter' },
    handlers: { onGalaxyFilter: (f) => { resetFilterArg = f; } },
    $: (id) => (id === 'galaxyQuickList' ? qList : null),
  };
  const emptyGal = new GalaxyMap(null);
  emptyGal.setView('galaxy');
  emptyGal._starSystems = [];
  UI.prototype.renderGalaxyInspector.call(fakeUi, emptyGal);
  assert.match(qList.innerHTML, /gal-empty-state/, 'renders empty-state container when zero systems match');
  assert.match(qList.innerHTML, /SHOW ALL STARS/, 'renders reset filter CTA when zero systems match');
  assert.equal(typeof resetHandler, 'function', 'binds click handler to reset button');
  resetHandler();
  assert.equal(resetFilterArg, 'all', 'clicking empty-state reset button restores ALL STARS filter');
}

console.log('galaxyMap: 3D system orrery, 14-star galaxy cluster, BFS routes, filters, label solver & keyboard parity passed');
