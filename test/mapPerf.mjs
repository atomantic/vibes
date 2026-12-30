// Pure-Node regression tests for map canvas dimension caching and idle redraw skipping
// in src/galaxyMap.js and src/worldMap.js.
import assert from 'node:assert/strict';
import { GalaxyMap } from '../src/galaxyMap.js';
import { WorldMap } from '../src/worldMap.js';

function makeCountingCtx() {
  const counts = {
    calls: 0,
    gradients: 0,
    measureText: 0,
    drawImage: 0,
    fillRect: 0,
    strokeText: 0,
  };
  const grad = { addColorStop() { counts.calls++; } };
  const ctx = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    lineDashOffset: 0,
    imageSmoothingEnabled: true,
    save() { counts.calls++; },
    restore() { counts.calls++; },
    scale() { counts.calls++; },
    translate() { counts.calls++; },
    rotate() { counts.calls++; },
    createRadialGradient() { counts.calls++; counts.gradients++; return grad; },
    fillRect() { counts.calls++; counts.fillRect++; },
    strokeRect() { counts.calls++; },
    rect() { counts.calls++; },
    beginPath() { counts.calls++; },
    closePath() { counts.calls++; },
    moveTo() { counts.calls++; },
    lineTo() { counts.calls++; },
    quadraticCurveTo() { counts.calls++; },
    arc() { counts.calls++; },
    ellipse() { counts.calls++; },
    fill() { counts.calls++; },
    stroke() { counts.calls++; },
    setLineDash() { counts.calls++; },
    drawImage() { counts.calls++; counts.drawImage++; },
    measureText(t) { counts.calls++; counts.measureText++; return { width: String(t).length * 6.2 }; },
    strokeText() { counts.calls++; counts.strokeText++; },
    fillText() { counts.calls++; },
  };
  const reset = () => {
    for (const k of Object.keys(counts)) counts[k] = 0;
  };
  return { ctx, counts, reset };
}

class MockResizeObserver {
  constructor(cb) {
    this._cb = cb;
    this.observed = [];
    MockResizeObserver.instances.push(this);
  }
  observe(target) {
    this.observed.push(target);
  }
  disconnect() {
    this.observed.length = 0;
  }
  trigger(target, width, height = width) {
    this._cb([{ target, contentRect: { width, height } }]);
  }
}
MockResizeObserver.instances = [];

const prevWindow = globalThis.window;
const prevDocument = globalThis.document;
const prevMatchMedia = globalThis.matchMedia;
const prevResizeObserver = globalThis.ResizeObserver;

try {
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.document = { activeElement: null };

  // ---------------------------------------------------------------------------
  // 1. GalaxyMap: ResizeObserver caching, zero layout reads, reducedMotion idle skip
  // ---------------------------------------------------------------------------
  {
    MockResizeObserver.instances.length = 0;
    globalThis.ResizeObserver = MockResizeObserver;
    const mqListeners = [];
    const mq = {
      matches: true,
      addEventListener(type, fn) { if (type === 'change') mqListeners.push(fn); },
    };
    globalThis.matchMedia = () => mq;

    let widthReads = 0;
    let heightReads = 0;
    const listeners = {};
    const { ctx, counts, reset } = makeCountingCtx();
    const canvas = {
      width: 0,
      height: 0,
      style: {},
      get clientWidth() { widthReads++; return 820; },
      get clientHeight() { heightReads++; return 460; },
      addEventListener(type, fn) { listeners[type] = fn; },
      setAttribute() {},
      getAttribute: () => null,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 820, height: 460 }),
      getContext: () => ctx,
    };

    const gm = new GalaxyMap(canvas);
    assert.equal(widthReads, 0, 'GalaxyMap does not read clientWidth when ResizeObserver is available');
    assert.equal(heightReads, 0, 'GalaxyMap does not read clientHeight when ResizeObserver is available');
    const ro = MockResizeObserver.instances.find((o) => o.observed.includes(canvas));
    assert.ok(ro, 'GalaxyMap registers ResizeObserver on canvas');

    // Every background star caches a static rgba fillStyle string
    assert.equal(gm._bgStars.length, 260);
    assert.ok(gm._bgStars.every((st) => typeof st.fillStyle === 'string' && st.fillStyle.startsWith('rgba(')));

    // Trigger resize before initial render
    ro.trigger(canvas, 820, 460);
    assert.equal(gm._cssWidth, 820);
    assert.equal(gm._cssHeight, 460);

    gm.render(0.016, { shipPos: { x: 0, y: 400, z: 0 } });
    assert.equal(canvas.width, 820);
    assert.equal(canvas.height, 460);
    assert.ok(counts.calls > 0, 'initial reducedMotion frame renders');
    assert.equal(widthReads, 0, 'zero clientWidth reads during initial render');
    assert.equal(heightReads, 0, 'zero clientHeight reads during initial render');

    // Consecutive idle frames under reducedMotion perform zero canvas draw calls
    reset();
    for (let i = 0; i < 10; i++) gm.render(0.016, { shipPos: { x: 0, y: 400, z: 0 } });
    assert.equal(counts.calls, 0, 'reducedMotion idle frames perform zero canvas draw calls');
    assert.equal(widthReads, 0, 'zero clientWidth reads across idle frames');
    assert.equal(heightReads, 0, 'zero clientHeight reads across idle frames');

    // Each state mutation marks _dirty and redraws immediately
    const expectRedraw = (label, fn, shipPos = { x: 0, y: 400, z: 0 }) => {
      reset();
      fn();
      gm.render(0.016, { shipPos });
      assert.ok(counts.calls > 0, `reducedMotion redraws immediately after ${label}`);
      reset();
      gm.render(0.016, { shipPos });
      assert.equal(counts.calls, 0, `reducedMotion returns to idle after ${label}`);
    };

    expectRedraw('select()', () => gm.select('shearwater'));
    expectRedraw('cycleSelection()', () => gm.cycleSelection(1));
    expectRedraw('zoomBy()', () => gm.zoomBy(1.15));
    expectRedraw('resetCamera()', () => gm.resetCamera());
    expectRedraw('ship altitude change', () => {}, { x: 0, y: 1200, z: 0 });
    expectRedraw('hover change (direct)', () => { gm.hoveredId = 'prism-belt'; }, { x: 0, y: 1200, z: 0 });
    expectRedraw('pointerleave', () => listeners.pointerleave(), { x: 0, y: 1200, z: 0 });
    expectRedraw('pointer drag', () => {
      listeners.pointerdown({ pointerId: 1, clientX: 100, clientY: 100 });
      listeners.pointermove({ pointerId: 1, clientX: 120, clientY: 110 });
      listeners.pointerup({ pointerId: 1, clientX: 120, clientY: 110 });
    }, { x: 0, y: 1200, z: 0 });
    expectRedraw('pickAt()', () => {
      const target = gm._projected.find((p) => p.id !== gm.selectedId);
      assert.ok(target);
      gm.pickAt(target.x, target.y);
    }, { x: 0, y: 1200, z: 0 });
    expectRedraw('ResizeObserver resize', () => ro.trigger(canvas, 640, 400), { x: 0, y: 1200, z: 0 });
    assert.equal(canvas.width, 640);
    assert.equal(canvas.height, 400);
    expectRedraw('setView("galaxy")', () => gm.setView('galaxy'));
    expectRedraw('setFilter("choir")', () => gm.setFilter('choir'));
    expectRedraw('markVisited()', () => gm.markVisited('vespera-prime'));

    // Live reducedMotion toggle marks dirty and resumes ambient rendering
    reset();
    mq.matches = false;
    for (const fn of mqListeners) fn({ matches: false });
    gm.render(0.016);
    assert.ok(counts.calls > 0, 'toggling reducedMotion off redraws immediately');

    // Settled normal-motion ambient throttling: 60 frames @ 1/60s draws ~12 times, not 60
    gm._snapCamera();
    gm.render(1 / 60); // flush dirty
    reset();
    for (let i = 0; i < 60; i++) gm.render(1 / 60);
    assert.ok(counts.fillRect >= 10 && counts.fillRect <= 15, `settled normal motion caps ambient redraws (got ${counts.fillRect} of 60)`);
    assert.equal(counts.measureText, 0, 'measureText widths are cached across settled ambient redraws');
    // Backdrop gradient is cached across frames of the same size & view
    const cachedBg = gm._bgCache;
    gm.render(1 / 10);
    assert.equal(gm._bgCache, cachedBg, 'backdrop gradient is reused for same canvas size and view');

    // User interaction while settled redraws immediately without waiting for ambient interval
    reset();
    gm.select('galactic-core');
    gm.render(1 / 60);
    assert.equal(counts.fillRect, 1, 'interaction redraws immediately on the very next frame');
    assert.equal(widthReads, 0);
    assert.equal(heightReads, 0);
  }

  // ---------------------------------------------------------------------------
  // 2. GalaxyMap fallback when ResizeObserver is unavailable (reads once in ctor)
  // ---------------------------------------------------------------------------
  {
    globalThis.ResizeObserver = undefined;
    globalThis.matchMedia = () => ({ matches: false });
    let widthReads = 0;
    let heightReads = 0;
    const { ctx } = makeCountingCtx();
    const canvas = {
      width: 0,
      height: 0,
      style: {},
      get clientWidth() { widthReads++; return 700; },
      get clientHeight() { heightReads++; return 400; },
      addEventListener() {},
      getContext: () => ctx,
    };
    const gm = new GalaxyMap(canvas);
    assert.equal(widthReads, 1, 'fallback reads clientWidth once during initialization');
    assert.equal(heightReads, 1, 'fallback reads clientHeight once during initialization');
    for (let i = 0; i < 20; i++) gm.render(0.1);
    assert.equal(widthReads, 1, 'zero clientWidth reads during repeated render() calls');
    assert.equal(heightReads, 1, 'zero clientHeight reads during repeated render() calls');
  }

  // ---------------------------------------------------------------------------
  // 3. WorldMap: ResizeObserver caching, zero layout reads, signature skip, instant hover redraw
  // ---------------------------------------------------------------------------
  {
    MockResizeObserver.instances.length = 0;
    globalThis.ResizeObserver = MockResizeObserver;

    let widthReads = 0;
    const listeners = {};
    const { ctx, counts, reset } = makeCountingCtx();
    const canvas = {
      width: 720,
      height: 720,
      style: {},
      dataset: { navigation: '←/→ select' },
      get clientWidth() { widthReads++; return 540; },
      addEventListener(type, fn) { listeners[type] = fn; },
      setAttribute() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 540, height: 540 }),
      getContext: () => ctx,
    };
    const makeEl = () => ({
      textContent: '',
      innerHTML: '',
      hidden: false,
      value: 0,
      max: 0,
      addEventListener() {},
      contains: () => false,
      querySelector() { return this; },
    });
    const outside = {
      road: [[0, 0], [50, -50], [100, -100]],
      camp: { x: 100, z: -100 },
      crystals: [
        { x: -20, z: -40, index: 0 },
        { x: 15, z: -55, index: 1 },
      ],
      landmarks: [
        { key: 'beacon', milestone: 'beacon', interact: {}, obj: { x: 12, z: -40 } },
        { key: 'spire', milestone: 'spire', interact: {}, obj: { x: -60, z: -90 } },
      ],
    };
    const wm = new WorldMap({
      canvas,
      songsEl: makeEl(),
      trailEl: makeEl(),
      readout: { id: 'mapReadout', textContent: '' },
      outside,
      ground: () => 0,
      onPin() {},
    });
    wm.relief = { width: 360, height: 360 };

    const ro = MockResizeObserver.instances.find((o) => o.observed.includes(canvas));
    assert.ok(ro, 'WorldMap registers ResizeObserver on canvas');
    assert.equal(widthReads, 0, 'WorldMap does not read clientWidth when ResizeObserver is available');

    ro.trigger(canvas, 540, 540);
    assert.equal(wm._width, 540);
    assert.equal(widthReads, 0);

    const frame = {
      player: { x: 10, z: -20 },
      yaw: 0.5,
      rover: { x: 5, z: -25 },
      shuttle: { x: -10, y: 12, z: -30 },
      codex: {
        crystals: new Set([0]),
        milestones: new Set(['beacon']),
        gear: new Set(),
        caches: new Set(),
        songs: new Set(),
      },
      names: {
        beacon: { title: 'Signal Ridge' },
        spire: { title: 'Choir Spire' },
      },
      herd: [{ pos: { x: 30, z: -70 }, s: 1 }],
      flock: [{ pos: { x: -20, z: -80 } }],
      warren: { x: -50, y: -60 },
      leviathan: { pos: { x: 20, z: -110 }, yaw: 0.4 },
      wardens: { sites: [{ id: 'vault-1', cleared: false, hostile: false }] },
      pinned: null,
    };

    wm.draw(frame);
    assert.equal(counts.drawImage, 1, 'initial WorldMap.draw() blits relief');
    assert.ok(counts.measureText > 0, 'initial WorldMap.draw() measures labels');
    assert.equal(widthReads, 0, 'zero clientWidth reads during initial WorldMap.draw()');
    const spotsAfterFirst = wm.spots;

    // Repeated draws with identical state skip relief blit, measureText, spots rebuild/sort, and placeLabels
    reset();
    for (let i = 0; i < 15; i++) wm.draw(frame);
    assert.equal(counts.drawImage, 0, 'identical WorldMap.draw() skips drawImage()');
    assert.equal(counts.measureText, 0, 'identical WorldMap.draw() skips measureText()');
    assert.equal(counts.calls, 0, 'identical WorldMap.draw() performs zero canvas calls');
    assert.equal(wm.spots, spotsAfterFirst, 'identical WorldMap.draw() skips rebuilding/sorting spots');
    assert.equal(widthReads, 0, 'zero clientWidth reads during repeated WorldMap.draw()');

    // Immediate redraw on focus, ArrowRight/ArrowLeft, and pointermove hover changes
    reset();
    listeners.focus();
    assert.equal(counts.drawImage, 1, 'focus hover change triggers immediate WorldMap.draw()');
    assert.equal(counts.measureText, 0, 'measureText widths remain cached at same width');

    reset();
    listeners.keydown({ code: 'ArrowRight', preventDefault() {} });
    assert.equal(counts.drawImage, 1, 'ArrowRight hover change triggers immediate WorldMap.draw()');

    reset();
    listeners.keydown({ code: 'ArrowLeft', preventDefault() {} });
    assert.equal(counts.drawImage, 1, 'ArrowLeft hover change triggers immediate WorldMap.draw()');

    // Pointermove to a different spot triggers immediate redraw
    const otherSpot = wm.spots.find((s) => s.id !== wm.hover);
    assert.ok(otherSpot);
    reset();
    listeners.pointermove({
      clientX: (otherSpot.x / 720) * 540,
      clientY: (otherSpot.y / 720) * 540,
    });
    assert.equal(wm.hover, otherSpot.id);
    assert.equal(counts.drawImage, 1, 'pointermove hover change triggers immediate WorldMap.draw()');

    // ResizeObserver change updates _width and immediately redraws
    reset();
    ro.trigger(canvas, 360, 360);
    assert.equal(wm._width, 360);
    assert.equal(counts.drawImage, 1, 'ResizeObserver resize triggers immediate WorldMap.draw()');

    // State signature detects pinned, entity coordinates, codex progress, and warden site state
    const expectWorldRedraw = (label, mutate) => {
      reset();
      mutate();
      wm.draw(frame);
      assert.equal(counts.drawImage, 1, `WorldMap.draw() redraws when ${label} changes`);
      reset();
      wm.draw(frame);
      assert.equal(counts.drawImage, 0, `WorldMap.draw() skips idle redraw after ${label}`);
    };

    expectWorldRedraw('pinned', () => { frame.pinned = 'outpost'; });
    expectWorldRedraw('player position', () => { frame.player.x += 5; });
    expectWorldRedraw('player yaw', () => { frame.yaw += 0.25; });
    expectWorldRedraw('rover position', () => { frame.rover.z -= 4; });
    expectWorldRedraw('shuttle position', () => { frame.shuttle.x += 6; });
    expectWorldRedraw('herd position', () => { frame.herd[0].pos.x += 3; });
    expectWorldRedraw('flock position', () => { frame.flock[0].pos.z += 3; });
    expectWorldRedraw('leviathan position', () => { frame.leviathan.pos.x -= 4; });
    expectWorldRedraw('codex progress', () => { frame.codex.crystals.add(1); });
    expectWorldRedraw('warden site state', () => { frame.wardens.sites[0].hostile = true; });
    assert.equal(widthReads, 0, 'zero clientWidth reads across all WorldMap interactions');
  }
} finally {
  globalThis.window = prevWindow;
  globalThis.document = prevDocument;
  globalThis.matchMedia = prevMatchMedia;
  globalThis.ResizeObserver = prevResizeObserver;
}

console.log('mapPerf: GalaxyMap & WorldMap dimension caching and idle redraw skipping passed');
