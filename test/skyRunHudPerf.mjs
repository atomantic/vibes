// Pure-Node regression tests for Sky Run hot-path HUD and allocation optimizations:
// - Zero document.getElementById calls during active race frames (advance, updatePace, fly)
// - Zero redundant DOM writes on HUD fields and TWIST_UI gauges across 600 Aurora gale frames
// - Zero redundant camera.updateProjectionMatrix() calls on steady cruise / reduced motion / preview
// - Zero Array.prototype.map allocations in SkyRun.fly ghost interpolation and Flight.step sampling
// - Full HUD cache reset on course restart and twist switch
import assert from 'node:assert/strict';
import { MockElement, mockLocalStorage, registerThreeLoader } from './helpers.mjs';
import { COURSES, Flight, SAMPLE_RATE, parseBest } from '../src/flight.js';

registerThreeLoader();
mockLocalStorage();

const counters = {
  getElementByIdCalls: 0,
  totalDomWrites: 0,
  redundantDomWrites: 0,
  redundantByTarget: Object.create(null),
  writesByTarget: Object.create(null),
};

function recordWrite(label, prev, next) {
  counters.totalDomWrites++;
  counters.writesByTarget[label] = (counters.writesByTarget[label] ?? 0) + 1;
  if (prev === next) {
    counters.redundantDomWrites++;
    counters.redundantByTarget[label] = (counters.redundantByTarget[label] ?? 0) + 1;
  }
}

function resetCounters() {
  counters.getElementByIdCalls = 0;
  counters.totalDomWrites = 0;
  counters.redundantDomWrites = 0;
  counters.redundantByTarget = Object.create(null);
  counters.writesByTarget = Object.create(null);
}

function makeCanvas2DContext(canvas) {
  const noop = () => {};
  return {
    canvas,
    fillStyle: '',
    strokeStyle: '',
    filter: 'none',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    drawImage: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    fillRect: noop,
    clearRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    arc: noop,
    ellipse: noop,
    rect: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    setLineDash: noop,
    strokeRect: noop,
    fillText: noop,
    strokeText: noop,
  };
}

class CountingElement extends MockElement {
  constructor(tag = 'div', id = '') {
    super(tag, id);
    this.width = 0;
    this.height = 0;
    this._ctx = null;
    const labelPrefix = id || tag.toLowerCase();
    this._styleStore = Object.create(null);
    this.style = new Proxy(this._styleStore, {
      set(target, prop, value) {
        const next = String(value);
        const prev = target[prop] ?? '';
        recordWrite(`${labelPrefix}.style.${String(prop)}`, prev, next);
        target[prop] = next;
        return true;
      },
      get(target, prop) {
        if (prop === 'setProperty') {
          return (k, v) => {
            const next = String(v);
            const prev = target[k] ?? '';
            recordWrite(`${labelPrefix}.style.${k}`, prev, next);
            target[k] = next;
          };
        }
        if (prop === 'removeProperty') {
          return (k) => {
            delete target[k];
          };
        }
        return target[prop] ?? '';
      },
    });
    this._datasetStore = Object.create(null);
    this.dataset = new Proxy(this._datasetStore, {
      set(target, prop, value) {
        const next = String(value);
        const prev = target[prop];
        recordWrite(`${labelPrefix}.dataset.${String(prop)}`, prev, next);
        target[prop] = next;
        return true;
      },
      get(target, prop) {
        return target[prop];
      },
    });
  }
  get parentElement() { return this.parent; }
  get hidden() { return super.hidden; }
  set hidden(v) {
    const next = Boolean(v);
    recordWrite(`${this.id || this.tagName.toLowerCase()}.hidden`, this._hidden, next);
    super.hidden = next;
  }
  get textContent() { return super.textContent; }
  set textContent(v) {
    const next = String(v);
    recordWrite(`${this.id || this.tagName.toLowerCase()}.textContent`, this._textContent, next);
    super.textContent = next;
  }
  append(...nodes) {
    for (const n of nodes) {
      if (n && typeof n === 'object') this.appendChild(n);
      else this.children.push(String(n));
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  getContext(type) {
    if (type !== '2d') return null;
    this._ctx ??= makeCanvas2DContext(this);
    return this._ctx;
  }
  querySelector(sel) {
    if (sel === '.race-menu') return byId.get('__raceMenu') ?? null;
    if (sel === '.telemetry') return byId.get('__telemetry') ?? null;
    if (sel === 'i' || sel === 'small' || sel === 'b' || sel === 'em') {
      const tag = sel.toUpperCase();
      return this.children.find((c) => typeof c === 'object' && c.tagName === tag) ?? null;
    }
    return null;
  }
}

const byId = new Map();
function reg(id, tag = 'div', hidden = false) {
  const el = new CountingElement(tag, id);
  el._hidden = hidden;
  byId.set(id, el);
  return el;
}

const flightEl = reg('flight', 'section', true);
const raceMenu = reg('__raceMenu', 'div', true);
const telemetry = reg('__telemetry', 'div', true);
flightEl.append(telemetry, raceMenu);

const twistGauge = reg('twistGauge', 'div', true);
const twistIcon = new CountingElement('i', 'twistGauge.icon');
const twistLabel = new CountingElement('small', 'twistGauge.label');
const twistValue = new CountingElement('b', 'twistGauge.value');
twistGauge.append(twistIcon, twistLabel, twistValue);

for (const id of [
  'titleScreen', 'titleRun', 'exitRun', 'routes', 'titleSound', 'raceSound',
  'hold', 'resumeRun', 'nextCourse', 'retry', 'courses', 'filters', 'clearFilters',
  'progress', 'noMatch', 'filterStatus', 'picker', 'medalReport',
  'raceTitle', 'summary', 'targets', 'medalNote', 'route', 'twistTip',
  'medalPace', 'cue', 'bearing', 'clock', 'gates', 'nextGate', 'velocity',
  'fuel', 'burn', 'fault',
]) {
  reg(id, id.includes('Run') || id === 'retry' || id === 'routes' || id === 'hold' ? 'button' : 'div');
}
const fuelWrap = new CountingElement('div', 'fuelWrap');
fuelWrap.append(byId.get('fuel'));

const reducedMedia = { matches: false };
globalThis.Path2D = class MockPath2D {
  moveTo() {}
  lineTo() {}
  quadraticCurveTo() {}
  bezierCurveTo() {}
  arc() {}
  ellipse() {}
  rect() {}
  closePath() {}
};
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.matchMedia = (q) => (q.includes('prefers-reduced-motion') ? reducedMedia : { matches: false });
globalThis.location = { hash: '', pathname: '/', search: '' };
globalThis.history = { state: null, pushState() {}, replaceState() {}, go() {} };
globalThis.innerWidth = 1280;
globalThis.innerHeight = 720;
globalThis.window = {
  addEventListener() {},
  matchMedia: globalThis.matchMedia,
};
globalThis.document = {
  title: 'Vibes',
  hidden: false,
  activeElement: { blur() {} },
  body: new CountingElement('body', 'body'),
  getElementById(id) {
    counters.getElementByIdCalls++;
    return byId.get(id) ?? null;
  },
  createElement: (tag) => new CountingElement(tag),
  addEventListener() {},
};

const { SkyRun } = await import('../src/skyRun.js');

const renderer = {
  setRenderTarget() {},
  render() {},
};
const sound = {
  muted: false,
  disabled: false,
  play() {},
  playEffect() { return false; },
  updateArcade() { return false; },
};

const sr = new SkyRun(renderer, sound, () => {});
sr.syncPreviewObservation = () => {};

// Track camera.updateProjectionMatrix calls.
let projectionUpdates = 0;
const origUpdateProjectionMatrix = sr.camera.updateProjectionMatrix.bind(sr.camera);
sr.camera.updateProjectionMatrix = () => {
  projectionUpdates++;
  return origUpdateProjectionMatrix();
};

// Verify Aurora gale exists and seed a realistic ghost replay with samples.
const auroraIndex = COURSES.findIndex((c) => c.name === 'Aurora' && c.twist === 'gale');
assert.ok(auroraIndex >= 0, 'Aurora gale course must exist');

// Record a ghost trajectory using Flight.step() while verifying zero .map() calls.
const ghostRun = new Flight(auroraIndex);
let flightMapCalls = 0;
const origMap = Array.prototype.map;
Array.prototype.map = function (...args) {
  flightMapCalls++;
  return origMap.apply(this, args);
};
try {
  for (let i = 0; i < 120 * 15 && !ghostRun.finished; i++) {
    ghostRun.step(1 / 120, 0.35, -0.2, false);
  }
} finally {
  Array.prototype.map = origMap;
}
assert.equal(flightMapCalls, 0, 'Flight.step() trajectory sampling must not call Array.prototype.map');
assert.ok(ghostRun.samples.length > 150, `expected >150 ghost samples, got ${ghostRun.samples.length}`);
const serializedBest = JSON.stringify({ time: 28.5, samples: ghostRun.samples });
const parsedBest = parseBest(serializedBest);
assert.ok(parsedBest, 'Flight.samples must serialize into valid parseBest format');
assert.deepEqual(parsedBest.samples[1], ghostRun.samples[1]);
for (const sample of ghostRun.samples) {
  assert.equal(sample.length, 3);
  for (const v of sample) {
    assert.equal(v, Math.round(v * 100) / 100, 'sample coordinates rounded to 2 decimal places');
  }
}

sr.best[auroraIndex] = parsedBest;

// ---------------------------------------------------------------------------
// 1. 600-frame Aurora gale race audit with active ghost replay
// ---------------------------------------------------------------------------
sr.start(auroraIndex);
// Advance through countdown so active flight begins, and prime the initial race projection.
while (sr.countdown > 0) sr.render(1 / 60);
// Prime one active frame so initial HUD values and race FOV/aspect are established.
sr.render(1 / 60);

resetCounters();
projectionUpdates = 0;
let raceMapCalls = 0;
Array.prototype.map = function (...args) {
  raceMapCalls++;
  return origMap.apply(this, args);
};
try {
  for (let f = 0; f < 600 && sr.mode === 'race'; f++) {
    sr.render(1 / 60);
  }
} finally {
  Array.prototype.map = origMap;
}

assert.equal(sr.mode, 'race', 'Aurora gale should remain in active race across 600 frames');
assert.equal(counters.getElementByIdCalls, 0, 'zero document.getElementById calls during 600 active race frames');
assert.equal(counters.redundantDomWrites, 0,
  `zero redundant DOM writes during 600 active race frames (got ${counters.redundantDomWrites}: ${JSON.stringify(counters.redundantByTarget)})`);
assert.equal(projectionUpdates, 0, 'zero redundant camera.updateProjectionMatrix calls during steady cruise');
assert.equal(raceMapCalls, 0, 'zero Array.prototype.map allocations during 600 race frames with ghost');

// Confirm HUD state actually updated accurately during the race.
assert.equal(byId.get('twistTip').textContent, '', 'twistTip cleared after 0.5s');
assert.equal(byId.get('velocity').textContent, String(Math.round(sr.run.speed)));
assert.equal(byId.get('fuel').style.transform, `scaleX(${sr.run.charge})`);
assert.equal(byId.get('gates').textContent, `${sr.run.hits} / ${sr.run.gates.length}`);
assert.ok(byId.get('clock').textContent.length > 0, 'clock formatted and rendered');
assert.ok(twistValue.textContent.length > 0, 'gale wind gauge updated');

// Confirm ghost interpolation matches direct scalar lerp without .map().
const expectedFrame = sr.run.elapsed * SAMPLE_RATE;
const idx = Math.floor(expectedFrame);
const frac = expectedFrame - idx;
const s0 = parsedBest.samples[idx];
const s1 = parsedBest.samples[idx + 1];
assert.ok(s0 && s1, 'ghost samples cover 600-frame window');
assert.ok(Math.abs(sr.ghost.position.x - (s0[0] + (s1[0] - s0[0]) * frac)) < 1e-6);
assert.ok(Math.abs(sr.ghost.position.y - (s0[1] + (s1[1] - s0[1]) * frac)) < 1e-6);
assert.ok(Math.abs(sr.ghost.position.z - (sr.run.d - (s0[2] + (s1[2] - s0[2]) * frac))) < 1e-6);

// ---------------------------------------------------------------------------
// 2. prefers-reduced-motion: reduce, viewport resize, and preview() transitions
// ---------------------------------------------------------------------------
reducedMedia.matches = true;
projectionUpdates = 0;
sr.keys.add('Space'); // boost changes speed, but reduced motion holds FOV at 59
for (let f = 0; f < 30; f++) sr.render(1 / 60);
sr.keys.delete('Space');
assert.equal(projectionUpdates, 0, 'zero updateProjectionMatrix calls under prefers-reduced-motion when aspect is unchanged');

// Viewport resize must trigger exactly one updateProjectionMatrix call.
globalThis.innerWidth = 960;
globalThis.innerHeight = 540;
sr.render(1 / 60); // same aspect 16:9 -> 0
assert.equal(projectionUpdates, 0, 'same aspect ratio resize does not recompute projection matrix');
globalThis.innerWidth = 800;
globalThis.innerHeight = 600; // aspect changes from 16:9 to 4:3
sr.render(1 / 60);
assert.equal(projectionUpdates, 1, 'aspect ratio change updates projection matrix once');
sr.render(1 / 60);
assert.equal(projectionUpdates, 1, 'subsequent frame at new aspect does not recompute projection matrix');

// Returning to select -> preview() sets camera.fov = 46, requiring exactly one updateProjectionMatrix call.
reducedMedia.matches = false;
sr.show('select');
assert.equal(sr.camera.fov, 46);
projectionUpdates = 0;
sr.render(1 / 60);
assert.equal(projectionUpdates, 1, 'preview() updates projection matrix once after show(select) resets FOV to 46');
for (let f = 0; f < 20; f++) sr.render(1 / 60);
assert.equal(projectionUpdates, 1, 'steady preview() frames do not call updateProjectionMatrix');

// ---------------------------------------------------------------------------
// 3. Restart and twist-switch cache reset + TWIST_UI steady-state diffing
// ---------------------------------------------------------------------------
// Restart Aurora gale after twistTip was cleared to '': twistTip and cue must refresh.
sr.start(auroraIndex);
assert.ok(byId.get('twistTip').textContent.length > 0, 'restarting gale course restores twistTip');
sr.render(1 / 60);
assert.equal(byId.get('cue').textContent, '3', 'restarting course renders countdown cue');

// Exercise representative TWIST_UI updaters (including rideGauge, bloom, siphon, ledger, reversal, swell, beat, snag, spring, gyre, downdraft).
const twistsToCheck = ['classic', 'downdraft', 'thermal', 'swell', 'gyre', 'stall', 'snag', 'weight', 'beat', 'spring', 'siphon', 'bloom', 'ledger', 'reversal'];
for (const twist of twistsToCheck) {
  const idxCourse = COURSES.findIndex((c) => (c.twist ?? 'classic') === twist);
  assert.ok(idxCourse >= 0, `course for twist ${twist} exists`);
  sr.start(idxCourse);
  // Prime one frame while paused so flight state is frozen, then verify a second identical frame does 0 DOM writes.
  sr.mode = 'paused';
  sr.fly(1 / 60);
  resetCounters();
  sr.fly(1 / 60);
  assert.equal(counters.getElementByIdCalls, 0, `${twist}: zero getElementById calls in fly()`);
  assert.equal(counters.totalDomWrites, 0,
    `${twist}: zero DOM writes on identical steady frame (got ${counters.totalDomWrites}: ${JSON.stringify(counters.writesByTarget)})`);
}

console.log('skyRunHudPerf: all 600-frame HUD caching, diffing, projection, and allocation checks passed');
