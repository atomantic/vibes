// Pure-Node unit tests for Issue #687:
// - 3-state HUD declutter cycle, settings defaults & sanitization, UI mode classes & toast
// - Visor turn inertia (.hud-lag) damping, ±6px/±4px clamping, and reduced-motion suppression
// - Suit-pulse ECG BPM bounds & exertion/combat/low-shield responsiveness
// - Segmented shield break FX (.cracked + --drop-to/--drop-span), dynamic minimal visibility, and visorPulse cue
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MockElement, mockLocalStorage, registerThreeLoader } from './helpers.mjs';

registerThreeLoader();
const store = mockLocalStorage();

const {
  DEFAULTS,
  HUD_MODES,
  loadSettings,
  nextHudMode,
  createHudInertiaState,
  stepHudInertia,
  computeSuitPulseBpm,
} = await import('../src/bootUi.js');

const KEY = 'lilac-frontier-settings-v1';
const loadWith = (obj) => {
  store.set(KEY, JSON.stringify(obj));
  return loadSettings();
};

// 1. Defaults, persistence sanitization, and 3-state mode cycling
assert.equal(DEFAULTS.hudMode, 'full', 'hudMode defaults to full');
assert.equal(DEFAULTS.hudInertia, true, 'hudInertia defaults to true');
assert.deepEqual(HUD_MODES, ['full', 'minimal', 'immersive']);

assert.equal(nextHudMode('full'), 'minimal');
assert.equal(nextHudMode('minimal'), 'immersive');
assert.equal(nextHudMode('immersive'), 'full');
assert.equal(nextHudMode('bogus'), 'minimal');

for (const mode of HUD_MODES) {
  assert.equal(loadWith({ hudMode: mode }).hudMode, mode, `hudMode "${mode}" persists`);
}
assert.equal(loadWith({ hudMode: 'ultra' }).hudMode, 'full', 'invalid hudMode falls back to full');
assert.equal(loadWith({ hudMode: 42 }).hudMode, 'full', 'non-string hudMode falls back to full');
assert.equal(loadWith({ hudInertia: false }).hudInertia, false, 'hudInertia=false persists');
assert.equal(loadWith({ hudInertia: 'nope' }).hudInertia, true, 'non-boolean hudInertia falls back to true');

// 2. Visor turn inertia damping, clamping (±6 px X / ±4 px Y), and reduced-motion suppression
{
  const state = createHudInertiaState();
  stepHudInertia(state, { enabled: true, activeMode: true, yaw: 0, pitch: 0, strafe: 0 }, 0.016);
  assert.equal(state.x, 0);
  assert.equal(state.y, 0);

  // Extreme yaw/pitch rates and strafe must clamp strictly within ±6px X / ±4px Y.
  for (let i = 1; i <= 25; i++) {
    stepHudInertia(
      state,
      { enabled: true, activeMode: true, yaw: i * 0.4, pitch: i * 0.25, strafe: -20, vertical: -20 },
      0.016,
    );
    assert.ok(Math.abs(state.x) <= 6, `inertia X clamped (${state.x})`);
    assert.ok(Math.abs(state.y) <= 4, `inertia Y clamped (${state.y})`);
  }
  assert.ok(Math.abs(state.x) > 1, 'sustained turning/strafe builds measurable X lag');
  assert.ok(Math.abs(state.y) > 0.5, 'sustained pitch/vertical motion builds measurable Y lag');

  // Settling when stationary damps cleanly back to 0.
  for (let i = 0; i < 60; i++) {
    stepHudInertia(state, { enabled: true, activeMode: true, yaw: 10, pitch: 6.25, strafe: 0, vertical: 0 }, 0.03);
  }
  assert.equal(state.x, 0, 'X inertia damps back to 0 when idle');
  assert.equal(state.y, 0, 'Y inertia damps back to 0 when idle');

  // Reduced motion or disabled toggle zeroes offsets immediately.
  stepHudInertia(state, { enabled: true, activeMode: true, yaw: 0, pitch: 0, strafe: 0 }, 0.016);
  stepHudInertia(state, { enabled: true, activeMode: true, yaw: 0.5, pitch: 0.3, strafe: 6 }, 0.016);
  assert.notEqual(state.x, 0);
  stepHudInertia(state, { enabled: true, reducedMotion: true, activeMode: true, yaw: 1.0, pitch: 0.6, strafe: 6 }, 0.016);
  assert.equal(state.x, 0, 'reducedMotion immediately zeroes X inertia');
  assert.equal(state.y, 0, 'reducedMotion immediately zeroes Y inertia');

  stepHudInertia(state, { enabled: true, activeMode: true, yaw: 1.4, pitch: 0.9, strafe: -6 }, 0.016);
  assert.notEqual(state.x, 0);
  stepHudInertia(state, { enabled: false, activeMode: true, yaw: 1.8, pitch: 1.1, strafe: -6 }, 0.016);
  assert.equal(state.x, 0, 'hudInertia=false immediately zeroes X inertia');
  assert.equal(state.y, 0, 'hudInertia=false immediately zeroes Y inertia');
}

// 3. Suit-pulse ECG BPM bounds & exertion/combat/low-shield responsiveness
{
  const rest = computeSuitPulseBpm();
  assert.equal(rest.bpm, 64);
  assert.equal(rest.zone, 'normal');

  const sprint = computeSuitPulseBpm({ sprinting: true });
  assert.ok(sprint.bpm > rest.bpm && sprint.bpm <= 168, `sprint raises BPM (${sprint.bpm})`);

  const jet = computeSuitPulseBpm({ jetting: true });
  assert.ok(jet.bpm > sprint.bpm && jet.bpm <= 168, `jetpack raises BPM (${jet.bpm})`);

  const hit = computeSuitPulseBpm({ sinceHit: 0.2, shieldFrac: 0.5 });
  assert.ok(hit.bpm > rest.bpm + 20, `recent combat hit raises BPM (${hit.bpm})`);

  const crit = computeSuitPulseBpm({ sprinting: true, jetting: true, sliding: true, sinceHit: 0, shieldFrac: 0.05, inCombat: true });
  assert.equal(crit.zone, 'critical');
  assert.ok(crit.bpm >= 58 && crit.bpm <= 168, `extreme exertion BPM stays bounded (${crit.bpm})`);
}

// 4. KitHud shield-break FX, suitPulse ECG DOM updates, visorPulse cue, and minimal dynamic show
{
  class HudMock extends MockElement {
    constructor(tag, id = '') {
      super(tag, id);
      this.style.setProperty = (k, v) => { this.style[k] = String(v); };
    }
    set innerHTML(v) {
      this._innerHTML = String(v);
      this.children = [];
      if (this.id === 'toolbelt') {
        for (const m of this._innerHTML.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) {
          const attrs = m[1];
          const btn = new HudMock('button');
          btn.dataset.tool = attrs.match(/data-tool="([^"]*)"/)?.[1] || '';
          btn.closest = (sel) => (sel === '[data-tool]' ? btn : null);
          this.appendChild(btn);
        }
      } else if (this.id === 'suitPulse') {
        this._bpmEl = new HudMock('span');
      }
    }
    get innerHTML() { return this._innerHTML; }
    querySelector(sel) {
      if (sel === '.ecg-bpm') return this._bpmEl ?? null;
      return this[`_${sel}`] ?? null;
    }
    querySelectorAll(sel) {
      if (sel === '.tool-slot') return this.children.filter((c) => c.dataset.tool);
      return [];
    }
    insertAdjacentHTML() {}
    replaceChildren(...nodes) { this.children = nodes; }
  }

  const nodes = new Map();
  const reg = (id, tag = 'div', hidden = false) => {
    const el = new HudMock(tag, id);
    el.hidden = hidden;
    nodes.set(id, el);
    return el;
  };
  const belt = reg('toolbelt', 'div', true);
  const heat = reg('toolHeat', 'div', true);
  heat.appendChild(new HudMock('i'));
  const shield = reg('shield', 'div', true);
  const suitPulse = reg('suitPulse', 'div', true);
  reg('gains', 'div');
  const reticle = reg('reticle', 'div');
  reticle['_.sight-pattern'] = new HudMock('path');
  reticle['_.sight-charge'] = new HudMock('path');
  reticle['_.hit-marker'] = new HudMock('path');
  reg('gearAim', 'div', true);
  reg('hurt', 'div');
  reg('packBody', 'div');
  reg('packModal', 'div', true);
  reg('bagFill', 'b');
  reg('combatStatusLive', 'div');

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = {
    body: new HudMock('body'),
    getElementById: (id) => nodes.get(id) ?? null,
    createElement: (tag) => new HudMock(tag),
  };
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    innerWidth: 1280,
    innerHeight: 720,
  };

  try {
    const { KitHud } = await import('../src/kitHud.js');
    const { UI } = await import('../src/ui.js');
    const { Sound } = await import('../src/audio.js');

    let visorPulseCalls = 0;
    const pack = {
      slots: [],
      capacity: 8,
      codex: { gear: new Set(['blaster']) },
      has: (id) => id === 'blaster',
      count: () => 1,
    };
    const hud = new KitHud(pack, {
      select() {},
      pack() {},
      visorPulse() { visorPulseCalls++; },
    });
    hud.refresh();

    assert.equal(belt.classList.contains('hud-lag'), true, 'toolbelt receives .hud-lag');

    // Full shield at rest: dynamic shield show is off, pulse is 64 BPM
    hud.update({ allowed: true, ready: false, tool: null, shield: 1, heat: 0, overclock: 0, dt: 0.016, sinceHit: 10 });
    assert.equal(shield.hidden, false);
    assert.equal(suitPulse.hidden, false);
    assert.equal(suitPulse._bpmEl.textContent, '64');
    assert.equal(shield.classList.contains('hud-dynamic-show'), false, 'full idle shield stays hidden in minimal mode');
    assert.equal(belt.classList.contains('hud-dynamic-show'), false, 'idle toolbelt stays hidden in minimal mode');

    // Hit drops shield from 100% -> 70%: triggers cracked shard drop, dynamic shield show, and elevated BPM
    hud.update({
      allowed: true, ready: true, tool: 'blaster', firing: true, shield: 0.7, heat: 0.2,
      overclock: 0, dt: 0.016, sinceHit: 0.05, exertion: { sprinting: true },
    });
    assert.equal(hud.gauge.track.classList.contains('cracked'), true, 'shield drop triggers .cracked shard animation');
    assert.equal(hud.gauge.shards.style['--drop-to'], '0.7');
    assert.ok(Number(hud.gauge.shards.style['--drop-span']) > 0.29, 'lost bar span matches drop');
    assert.equal(shield.classList.contains('hud-dynamic-show'), true, 'damaged shield shows dynamically in minimal mode');
    assert.equal(belt.classList.contains('hud-dynamic-show'), true, 'firing/switching shows toolbelt dynamically in minimal mode');
    assert.ok(Number(suitPulse._bpmEl.textContent) > 90, 'sprint + hit elevates ECG BPM');

    // Critical shield triggers visorPulse cue
    hud.update({ allowed: true, ready: true, tool: 'blaster', shield: 0.1, heat: 0, overclock: 0, dt: 0.016, sinceHit: 0.1 });
    assert.equal(visorPulseCalls, 1, 'critical shield triggers low-gain visorPulse audio cue');
    assert.equal(suitPulse.classList.contains('critical'), true, 'critical shield marks ECG critical');

    // Holstering refreshes timer, then idle toolbelt timer expires after 2.6s without further action
    hud.update({ allowed: true, ready: false, tool: null, firing: false, shield: 1, heat: 0, overclock: 0, dt: 0.016, sinceHit: 10 });
    assert.equal(belt.classList.contains('hud-dynamic-show'), true, 'holstering tool briefly keeps toolbelt visible');
    hud.update({ allowed: true, ready: false, tool: null, firing: false, shield: 1, heat: 0, overclock: 0, dt: 3.0, sinceHit: 10 });
    assert.equal(belt.classList.contains('hud-dynamic-show'), false, 'toolbelt fades back out once idle timer elapses');
    assert.equal(shield.classList.contains('hud-dynamic-show'), false, 'shield fades back out once full and idle');

    // UI setHudMode & showHudModeToast
    const toastEl = reg('hudModeToast', 'div', true);
    const statusEl = reg('status', 'div');
    const fakeUi = Object.assign(Object.create(UI.prototype), {
      $: (id) => nodes.get(id) ?? null,
      statusEl,
    });
    fakeUi.setHudMode('minimal');
    assert.equal(document.body.dataset.hudMode, 'minimal');
    assert.equal(document.body.classList.contains('hud-minimal'), true);
    assert.equal(document.body.classList.contains('hud-immersive'), false);
    fakeUi.setHudMode('immersive');
    assert.equal(document.body.classList.contains('hud-minimal'), false);
    assert.equal(document.body.classList.contains('hud-immersive'), true);
    fakeUi.showHudModeToast('immersive');
    assert.equal(toastEl.hidden, false);
    assert.equal(toastEl.classList.contains('show'), true);
    assert.match(statusEl.textContent, /HUD · IMMERSIVE/);

    // Sound.playVisorPulse exists and is safe when audio context is disabled/muted
    assert.equal(typeof Sound.prototype.playVisorPulse, 'function');
    Sound.prototype.playVisorPulse.call({ disabled: true }, { critical: true });
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
}

// 5. Static CSS / HTML / main.js wiring sanity checks
{
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const vitalsCss = readFileSync(new URL('../src/vitals.css', import.meta.url), 'utf8');
  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(css, /\.hud-lag\s*\{[^}]*translate3d\(var\(--hud-lag-x/, '.hud-lag uses GPU-composited translate3d');
  assert.match(css, /body\.hud-minimal:not\(\.menu-open\)/, 'minimal HUD CSS rules present');
  assert.match(css, /body\.hud-immersive:not\(\.menu-open\)/, 'immersive HUD CSS rules present');
  assert.match(vitalsCss, /shield-shard-drop\s+0\.35s/, 'shield shard break drop animation runs 0.35s');
  assert.match(vitalsCss, /\.suit-pulse/, 'suit-pulse ECG styling present');
  assert.match(mainSrc, /e\.code === 'KeyH' && !e\.shiftKey/, 'main.js binds KeyH to HUD declutter cycle');
}

console.log('hudMode: 3-state HUD declutter, visor inertia, shield-break FX, and suit-pulse ECG passed');
