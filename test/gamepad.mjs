// Pure-node unit tests for src/gamepad.js polling. navigator.getGamepads() can
// throw SecurityError (Permissions-Policy gamepad=()) or return null; the render
// loop calls _pad() every frame, so it must never throw and must stop polling.
import assert from 'node:assert/strict';
import { GamepadInput, detectPadProfile, padPromptKey, padSeatLabel, PAD_GLYPHS, CLOSE_BTN } from '../src/gamepad.js';
import { adjustControl, focusables, moveFocus } from '../src/focusNav.js';

globalThis.window = { addEventListener() {} };
globalThis.document = { querySelector: () => null };

function withNavigator(getGamepads, fn) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { getGamepads }, configurable: true });
  try { return fn(); } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  }
}

const make = () => new GamepadInput({
  controls: { pad: null }, menu: null, ui: { flash() {} }, onPause() {}, onActive() {}, arcade: null,
});

// restricted context: getGamepads throws, _pad() returns null and disables polling
{
  let calls = 0;
  const input = make();
  withNavigator(() => { calls++; throw new DOMException('blocked', 'SecurityError'); }, () => {
    assert.equal(input._pad(), null);
    assert.equal(input._pad(), null);
    assert.equal(input._pad(), null);
  });
  assert.equal(calls, 1, 'a throwing getGamepads is called once, then polling is disabled');
  assert.equal(input._unavailable, true);
}

// null return value is tolerated
{
  const input = make();
  withNavigator(() => null, () => assert.equal(input._pad(), null));
  assert.equal(input._unavailable, false, 'null is not treated as a permission failure');
}

// a connected standard pad is still found
{
  const input = make();
  const pad = { index: 2, connected: true, mapping: 'standard' };
  withNavigator(() => [null, null, pad], () => assert.equal(input._pad(), pad));
}

// Photo Mode: A captures (Enter) without jumping, B exits
{
  const keys = []; let exited = null;
  const btn = (n) => Array.from({ length: 16 }, (_, i) => ({ pressed: i === n, value: 0 }));
  const idle = btn(-1);
  let buttons = idle;
  const pad = { index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], get buttons() { return buttons; } };
  const input = new GamepadInput({
    controls: { pad: null, mode: 'walk', _look() {} }, menu: { open: false },
    ui: { photoMode: true, hasOpenModal: () => false, togglePhotoMode: (v) => { exited = v; } },
    onPause() {}, onActive() {}, arcade: null,
  });
  input._key = (type, code) => keys.push(`${type}:${code}`);
  withNavigator(() => [pad], () => {
    input.update(0.016);
    buttons = btn(0); input.update(0.016);
    assert.deepEqual(keys, ['keydown:Enter'], 'A captures and does not jump');
    buttons = idle; input.update(0.016);
    buttons = btn(1); input.update(0.016);
  });
  assert.equal(exited, false, 'B exits Photo Mode');
}

// ---- harness for update()-driven scenarios ----
function rig({ mode = 'walk', menu = { open: false }, modal = false, arcade = null } = {}) {
  const listeners = {};
  globalThis.window = { addEventListener: (t, f) => { listeners[t] = f; } };
  const log = { keys: [], looks: [], active: [], arcade: [], menu: [], pause: [], flash: [] };
  const state = { buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] };
  const pad = { index: 0, connected: true, mapping: 'standard', axes: state.axes, get buttons() { return state.buttons; } };
  const controls = { pad: null, mode, _look: (...a) => log.looks.push(a) };
  const ui = { hasOpenModal: () => ui.modal, modal, flash: (m) => log.flash.push(m) };
  const m = menu && {
    ...menu,
    moveFocus: (s) => log.menu.push(`move:${s}`),
    activate: () => log.menu.push('activate'),
  };
  const input = new GamepadInput({
    controls, menu: m, ui,
    onPause: (v) => log.pause.push(v), onActive: (v) => log.active.push(v),
    arcade: arcade && ((...a) => { log.arcade.push(a.slice(0, 3)); return arcade(...a); }),
  });
  input._key = (t, c) => log.keys.push(`${t}:${c}`);
  const hold = (...ns) => { state.buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: ns.includes(i), value: 0 })); };
  const stick = (...a) => { state.axes = a; pad.axes = a; };
  let present = true;
  const step = (dt = 0.016) => withNavigator(() => [present ? pad : null], () => input.update(dt));
  return { input, controls, ui, m, log, listeners, hold, stick, step, state, gone: () => { present = false; } };
}

// deadzone and look scaling
{
  const r = rig();
  r.stick(0.1, -0.1, 0.1, 0.1);
  r.step();
  assert.equal(r.controls.pad, null, 'sticks inside the deadzone leave pad null');
  assert.equal(r.log.looks.length, 0);
  assert.equal(r.log.active.length, 0, 'deadzone motion does not claim active');
  r.stick(1, 0, 1, 1);
  r.step(1);
  assert.deepEqual(r.controls.pad, { x: 1, y: -0 });
  assert.equal(r.log.looks.length, 1);
  assert.equal(r.log.looks[0][0], 1050);
  assert.ok(Math.abs(r.log.looks[0][1] - 840) < 1e-9);
  assert.equal(r.log.looks[0][2], 0.0022);
  const o = rig({ mode: 'outside' });
  o.stick(0, 0, 1, 0); o.step(1);
  assert.equal(o.log.looks[0][2], 0.0042, 'outside mode uses its own sensitivity');
}

// active handoff: pad claims, trusted input yields, untrusted does not
{
  const r = rig();
  r.stick(1, 0, 0, 0); r.step();
  assert.equal(r.input.active, true);
  assert.deepEqual(r.log.active, [true]);
  r.listeners.keydown({ isTrusted: false });
  assert.equal(r.input.active, true, 'synthetic key events do not yield');
  r.listeners.keydown({ isTrusted: true });
  assert.equal(r.input.active, false);
  r.stick(1, 0, 0, 0); r.step();
  r.listeners.mousedown({ isTrusted: true });
  assert.deepEqual(r.log.active, [true, false, true, false]);
}

// shared-key reference counting and mode-switch release
{
  const r = rig({ mode: 'fly' });
  r.hold(0); r.step();
  r.hold(0, 7); r.step();
  assert.deepEqual(r.log.keys, ['keydown:Space'], 'Space goes down once for two buttons');
  r.hold(7); r.step();
  assert.deepEqual(r.log.keys, ['keydown:Space'], 'no keyup while another button holds Space');
  r.hold(); r.step();
  assert.deepEqual(r.log.keys, ['keydown:Space', 'keyup:Space']);
}
{
  const r = rig({ mode: 'walk' });
  r.hold(5); r.step();
  r.controls.mode = 'drive'; r.step();
  assert.deepEqual(r.log.keys, ['keydown:KeyT', 'keyup:KeyT']);
}

// menu / modal transitions
{
  const r = rig({ menu: { open: false, pauseOpen: true } });
  r.hold(2); r.step();
  r.stick(1, 0, 0, 0); r.step();
  assert.ok(r.controls.pad);
  r.m.open = true; r.step();
  assert.ok(r.log.keys.includes('keyup:KeyE'), 'opening the menu releases held keys');
  assert.equal(r.controls.pad, null);
  r.hold(0); r.step();
  assert.ok(r.log.menu.includes('activate'));
  r.hold(1); r.step();
  assert.deepEqual(r.log.pause, [false]);
  r.hold(13); r.step();
  assert.ok(r.log.menu.includes('move:1'));
}
// Right stick routes to the visible #titleControls table when Title Controls is open
{
  const table = {
    id: 'titleControls',
    hidden: false,
    offsetParent: {},
    scrollTop: 0,
    scrollHeight: 774,
    clientHeight: 280,
    checkVisibility: () => true,
  };
  const titleClasses = new Set();
  const titleEl = {
    scrollTop: 0,
    classList: { contains: (c) => titleClasses.has(c) },
    querySelector: (sel) => (sel.includes('#titleControls') ? table : null),
  };
  const r = rig({ menu: { open: true, titleOpen: true, titleEl } });
  r.stick(0, 0, 0, 1); r.step(0.5);
  assert.ok(titleEl.scrollTop > 0, 'right stick scrolls #titleScreen when Controls overlay is closed');
  assert.equal(table.scrollTop, 0, 'closed #titleControls does not capture right-stick scroll');

  titleEl.scrollTop = 0;
  titleClasses.add('show-controls');
  r.stick(0, 0, 0, 1); r.step(0.5);
  assert.ok(table.scrollTop > 0, 'right stick scrolls visible #titleControls when Controls overlay is open');
  assert.equal(titleEl.scrollTop, 0, '#titleScreen stays stationary while #titleControls scrolls');

  table.scrollTop = 0;
  table.scrollHeight = 280;
  r.stick(0, 0, 0, 1); r.step(0.5);
  assert.equal(table.scrollTop, 0, 'non-overflowing #titleControls does not capture scroll');
  assert.ok(titleEl.scrollTop > 0, 'falls back to #titleScreen when #titleControls does not overflow');
}
{
  let handled = true;
  const r = rig({ menu: { open: true }, arcade: () => handled });
  r.hold(0); r.step();
  assert.equal(r.log.arcade.length, 1);
  assert.deepEqual(r.log.menu, [], 'arcade consumes input when it handles it');
  handled = false;
  r.hold(); r.step(); r.hold(0); r.step();
  assert.ok(r.log.menu.includes('activate'));
}
// In-station Sky Run throttles held stick navigation, while D-pad edges stay immediate.
{
  const steps = [];
  const r = rig({ arcade: (...args) => { steps.push(args[4]); return true; } });
  r.stick(0, -1, 0, 0); r.step();
  assert.equal(steps.at(-1), -1, 'the first held stick tilt navigates');
  r.step(0.016);
  assert.equal(steps.at(-1), 0, 'held stick navigation is suppressed during the repeat delay');
  r.hold(12); r.step(0.016);
  assert.equal(steps.at(-1), -1, 'a D-pad up edge navigates immediately during the delay');
  r.hold(13); r.step(0.016);
  assert.equal(steps.at(-1), 1, 'D-pad down overrides an opposing held up stick');
  r.hold(); r.step(0.25);
  assert.equal(steps.at(-1), -1, 'held stick navigation repeats after the delay expires');
}
// Stick repeat is available on the exact frame the cooldown reaches zero.
{
  const steps = [];
  const r = rig({ arcade: (...args) => { steps.push(args[4]); return true; } });
  r.stick(0, -1, 0, 0); r.step();
  r.step(0.11);
  assert.equal(steps.at(-1), 0);
  r.step(0.11);
  assert.equal(steps.at(-1), -1, 'the cooldown expiry frame emits the held stick step');
}
// Normal gameplay leaves the arcade navigation cooldown untouched.
{
  const r = rig({ arcade: () => false });
  r.input._navCooldown = 0.1;
  r.stick(0, -1, 0, 0); r.step(0.05);
  assert.equal(r.input._navCooldown, 0.1);
}
{
  const r = rig();
  r.hold(3); r.step();
  r.ui.modal = true; r.hold(); r.step();
  assert.ok(r.log.keys.includes('keyup:KeyF'), 'opening a modal releases held keys');
  assert.equal(r.controls.pad, null);
  r.hold(1); r.step();
  r.hold(); r.step();
  assert.deepEqual(r.log.keys.filter((k) => k.startsWith('keydown:') && k !== 'keydown:KeyF'), ['keydown:Escape']);
}

// ---- a tiny fake DOM for modal / panel focus navigation ----
function el(id, { tag = 'BUTTON', type = '', cls = [], ...rest } = {}) {
  const e = {
    id, tagName: tag, type, disabled: false, hidden: false, clicks: 0, events: [],
    classList: { contains: (c) => cls.includes(c), add: (c) => cls.push(c), remove: (c) => cls.splice(cls.indexOf(c) >>> 0, 1) },
    closest: () => null, getClientRects: () => [1], scrollIntoView() {}, matches: (sel) => {
      if (sel === ':disabled') return e.disabled;
      return sel.split(/\s+/).every((part) => !part.startsWith('.') || cls.includes(part.slice(1)));
    },
    focus() { globalThis.document.activeElement = e; },
    blur() { if (globalThis.document.activeElement === e) globalThis.document.activeElement = null; },
    click() { e.clicks++; e.onclick?.(); },
    dispatchEvent(ev) { e.events.push(ev.type); },
    ...rest,
  };
  return e;
}
function dom({ modal = null, tabs = [] } = {}) {
  globalThis.document = {
    activeElement: null,
    querySelector: (sel) => (sel === '.codex-modal:not([hidden])' ? modal : null),
    querySelectorAll: (sel) => (sel === '.codex-tab' ? tabs : []),
  };
}
const box = (id, items, scroller = { scrollTop: 0 }) => ({
  id, scroller, contains: (e) => items.includes(e),
  querySelectorAll: () => items, querySelector: () => scroller,
});

// Crystal Synth: face buttons play pads; D-pad reaches the actions, A starts
// calibration and then hands A back to pad 3
{
  const cal = el('synthCalibrateBtn'), chord = el('synthChordBtn'), close = el('synthClose');
  dom({ modal: box('synthModal', [cal, chord, close]) });
  const r = rig({ modal: true });
  const downs = () => r.log.keys.filter((k) => k.startsWith('keydown:Digit'));
  for (const b of [2, 3, 0, 4, 5]) { r.hold(b); r.step(); r.hold(); r.step(); }
  assert.deepEqual(downs(), ['keydown:Digit1', 'keydown:Digit2', 'keydown:Digit3', 'keydown:Digit4', 'keydown:Digit5']);
  r.hold(13); r.step(); r.hold(); r.step();
  assert.equal(document.activeElement, cal, 'D-pad down focuses the first synth action');
  r.hold(0); r.step(); r.hold(); r.step();
  assert.equal(cal.clicks, 1, 'A starts calibration');
  assert.equal(downs().length, 5, 'A on a focused action does not also play pad 3');
  assert.equal(document.activeElement, null, 'calibration clears focus');
  r.hold(0); r.step(); r.hold(); r.step();
  assert.equal(downs().at(-1), 'keydown:Digit3', 'A plays pad 3 again during calibration');
  r.hold(13); r.step(); r.hold(); r.step();
  r.hold(13); r.step(); r.hold(); r.step();
  assert.equal(document.activeElement, chord);
  r.hold(0); r.step(); r.hold(); r.step();
  assert.equal(chord.clicks, 1, 'A plays the harmony chord');
  r.hold(13); r.step(); r.hold(); r.step();
  r.hold(13); r.step(); r.hold(); r.step();
  assert.equal(document.activeElement, null, 'stepping past the last action drops focus');
  r.hold(0); r.step(); r.hold(); r.step();
  assert.equal(downs().at(-1), 'keydown:Digit3', 'so A plays pad 3 again');
  assert.equal(close.clicks, 0);
}

// Codex: stick/D-pad focus, LB/RB and D-pad left/right on a tab switch tabs,
// A activates, right stick scrolls, B closes
{
  const tabs = ['missions', 'zones', 'archive', 'toys'].map((t, i) => {
    const tab = el(`tab-${t}`, { cls: i === 0 ? ['codex-tab', 'active'] : ['codex-tab'] });
    tab.onclick = () => tabs.forEach((x) => (x === tab ? x.classList.add('active') : x.classList.remove('active')));
    return tab;
  });
  const pin = el('pin'), closeBtn = el('codexClose');
  const modal = box('codexModal', [closeBtn, ...tabs, pin]);
  dom({ modal, tabs });
  const r = rig({ modal: true });
  const active = () => tabs.findIndex((t) => t.classList.contains('active'));
  r.hold(5); r.step(); r.hold(); r.step();
  assert.equal(active(), 1, 'RB moves to the next tab');
  r.hold(4); r.step(); r.hold(); r.step();
  r.hold(4); r.step(); r.hold(); r.step();
  assert.equal(active(), 3, 'LB wraps to the last tab');
  assert.equal(document.activeElement, tabs[3]);
  r.hold(15); r.step(); r.hold(); r.step();
  assert.equal(active(), 0, 'D-pad right on a focused tab switches tab');
  r.hold(13); r.step(); r.hold(); r.step();
  assert.equal(document.activeElement, tabs[1], 'D-pad down steps focus without switching tab');
  r.hold(15); r.step(); r.hold(); r.step();
  assert.equal(active(), 2, 'D-pad right moves on from the focused tab, not the active one');
  tabs[0].onclick(); tabs[0].focus();
  r.step(0.3);
  r.stick(0, 1, 0, 0); r.step(0.3);
  assert.equal(document.activeElement, tabs[1], 'left stick steps focus');
  r.step(0.01);
  assert.equal(document.activeElement, tabs[1], 'a held stick waits before repeating');
  r.stick(0, 0, 0, 0); r.step(0.3);
  r.hold(13); r.step(); r.hold(); r.step();
  r.hold(13); r.step(); r.hold(); r.step();
  r.hold(13); r.step(); r.hold(); r.step();
  assert.equal(document.activeElement, pin);
  r.hold(0); r.step(); r.hold(); r.step();
  assert.equal(pin.clicks, 1, 'A pins the focused waypoint');
  r.stick(0, 0, 0, 1); r.step(0.5);
  assert.ok(modal.scroller.scrollTop > 0, 'right stick scrolls the codex body');
  r.stick(0, 0, 0, 0);
  r.hold(1); r.step();
  assert.ok(r.log.keys.includes('keydown:Escape'), 'B closes the codex');
  assert.ok(!r.log.keys.some((k) => k.startsWith('keydown:Digit')), 'no synth digits outside the synth');
}

// Header close buttons come last, and directional moves pick the nearest
// control that way on screen (a tab row's D-pad down lands in the body)
{
  dom();
  const at = (e, x, y) => Object.assign(e, { getBoundingClientRect: () => ({ left: x, right: x + 10, top: y, bottom: y + 10 }) });
  const close = at(el('helpClose', { cls: ['codex-head', 'modal-close-btn'] }), 300, 0), t1 = at(el('t1'), 0, 40), t2 = at(el('t2'), 100, 40), body = at(el('b'), 10, 120);
  const items = focusables({ querySelectorAll: () => [close, t1, t2, body] }, 'button', CLOSE_BTN);
  assert.deepEqual(items.map((e) => e.id), ['t1', 't2', 'b', 'helpClose']);
  t2.focus();
  moveFocus(items, 0, 1);
  assert.equal(document.activeElement, body, 'down from a tab goes into the body');
  moveFocus(items, 0, 1);
  assert.equal(document.activeElement, close, 'with nothing below, step on through the list');
}

// A pressed in the same frame as a D-pad move acts on the new highlight;
// disabled and hidden controls are skipped; dropdowns skip disabled options;
// a range without a step moves by the native default of 1
{
  const a = el('a'), b = el('b'), off = el('off', { disabled: true }), gone = el('gone', { checkVisibility: () => false });
  dom({ modal: box('finaleModal', [a, off, gone, b]) });
  const r = rig({ modal: true });
  a.focus();
  r.hold(13, 0); r.step();
  assert.equal(document.activeElement, b, 'disabled and visibility:hidden controls are skipped');
  assert.deepEqual([a.clicks, b.clicks], [0, 1], 'A acts on the control just moved to');
  const sel = el('s', { tag: 'SELECT', selectedIndex: 0, options: [{}, { disabled: true }, { parentElement: { disabled: true } }, {}] });
  adjustControl(sel, 1);
  assert.equal(sel.selectedIndex, 3, 'disabled options and optgroups are skipped');
  const none = el('n', { tag: 'SELECT', selectedIndex: -1, options: [{ disabled: true }] });
  assert.equal(adjustControl(none, 1), true, 'a dropdown with no usable option is left alone');
  assert.equal(none.selectedIndex, -1);
  const unset = el('u', { tag: 'SELECT', selectedIndex: -1, options: [{}, {}, {}] });
  adjustControl(unset, -1);
  assert.equal(unset.selectedIndex, 2, 'cycling back from no selection lands on the last option');
  const range = el('r', { tag: 'INPUT', type: 'range', min: '0', max: '10', step: '', value: '5' });
  adjustControl(range, -1);
  assert.equal(range.value, '4');
}

// Mission Help: with nothing focusable the left stick scrolls .help-body
{
  const modal = box('helpModal', []);
  dom({ modal });
  const r = rig({ modal: true });
  r.stick(0, 1, 0, 0); r.step(0.5);
  assert.ok(modal.scroller.scrollTop > 0, 'left stick scrolls the help body');
}

// Settings panel opened from Pause: the pad drives the panel, not the walker
{
  const range = el('sun', { tag: 'INPUT', type: 'range', min: '0', max: '1', step: '0.25', value: '0.5' });
  const check = el('dayCycle', { tag: 'INPUT', type: 'checkbox' });
  const select = el('mode', { tag: 'SELECT', selectedIndex: 0, options: [1, 2, 3] });
  const go = el('enterHall');
  const panel = { hidden: false, scrollTop: 0, ...box('panel', [range, check, select, go]) };
  panel.querySelectorAll = () => [range, check, select, go];
  dom();
  const r = rig();
  let closed = null;
  r.ui.panel = panel;
  r.ui.togglePanel = (v) => { closed = v; panel.hidden = !v; };
  r.stick(1, 0, 0, 0); r.step();
  assert.equal(r.controls.pad, null, 'the stick does not walk behind the open panel');
  assert.equal(document.activeElement, range, 'and moves focus into the panel instead');
  r.stick(0, 0, 0, 0); r.step(0.3);
  r.hold(15); r.step(); r.hold(); r.step();
  assert.equal(range.value, '0.75', 'D-pad right steps a slider');
  assert.deepEqual(range.events, ['input', 'change']);
  r.hold(15); r.step(); r.hold(); r.step();
  r.hold(15); r.step(); r.hold(); r.step();
  assert.equal(range.value, '1', 'sliders clamp at their max');
  assert.equal(document.activeElement, range, 'left/right on a slider adjusts instead of moving focus');
  r.hold(13); r.step(); r.hold(); r.step();
  r.hold(0); r.step(); r.hold(); r.step();
  assert.equal(check.clicks, 1, 'A toggles a checkbox');
  r.hold(13); r.step(); r.hold(); r.step();
  r.hold(14); r.step(); r.hold(); r.step();
  assert.equal(select.selectedIndex, 2, 'D-pad left cycles a dropdown backwards');
  r.hold(15); r.step(); r.hold(); r.step();
  r.hold(13); r.step(); r.hold(); r.step();
  r.hold(15); r.step(); r.hold(); r.step();
  assert.equal(document.activeElement, range, 'D-pad right on a button steps focus, wrapping past the end');
  assert.equal(range.events.length, 4, 'a slider at its max fires no further events');
  r.stick(0, 0, 0, 1); r.step(0.5); r.stick(0, 0, 0, 0);
  assert.ok(panel.scrollTop > 0, 'right stick scrolls the panel');
  r.hold(8); r.step();
  assert.equal(closed, false, 'View closes the panel');
  panel.hidden = false; closed = null; r.hold(); r.step();
  r.hold(1); r.step();
  assert.equal(closed, false, 'B closes the panel');
  assert.equal(r.log.keys.length, 0, 'no gameplay keys fire while the panel has the pad');
}

// Keyboard players keep walking with the panel open: an inactive pad is ignored
{
  dom();
  const r = rig();
  r.ui.panel = { hidden: false };
  r.input._setActive(false);
  r.step();
  assert.equal(r.input.active, false);
}

// Title / Pause Controls drawer: B closes the drawer before leaving the menu
{
  dom();
  let drawer = true;
  const r = rig({ menu: { open: true, pauseOpen: true } });
  r.m.closeControls = () => { const was = drawer; drawer = false; return was; };
  r.hold(1); r.step(); r.hold(); r.step();
  assert.equal(drawer, false, 'B closes the Controls drawer');
  assert.deepEqual(r.log.pause, [], 'and does not resume yet');
  r.hold(1); r.step();
  assert.deepEqual(r.log.pause, [false], 'a second B resumes');
}

// disconnect and missing pad
{
  const r = rig({ arcade: () => false });
  r.hold(2); r.stick(1, 0, 0, 0); r.step();
  r.listeners.gamepaddisconnected({ gamepad: { index: 0 } });
  assert.ok(r.log.keys.includes('keyup:KeyE'));
  assert.equal(r.controls.pad, null);
  assert.equal(r.input.active, false);
  r.input._prev = [true];
  r.gone(); r.step(); r.step();
  assert.equal(r.log.arcade.filter((a) => a[0] === 0 && a[1] === 0 && a[2] === false).length, 1, 'arcade notified once on disappearance');
}

// RT hurries on foot, and works the held tool once one is ready to fire
{
  const sent = [];
  globalThis.KeyboardEvent ??= class { constructor(type, o) { Object.assign(this, o, { type }); } };
  document.body = { dispatchEvent: (e) => sent.push(`${e.type} ${e.code}`) };
  let ready = false;
  const input = new GamepadInput({
    controls: { pad: null, mode: 'walk' }, menu: { open: false }, onPause() {}, onActive() {}, arcade: null,
    ui: { flash() {}, hasOpenModal: () => false }, toolReady: () => ready,
  });
  const frame = (...held) => withNavigator(() => [{ index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: held.includes(i), value: 0 })) }], () => input.update(0.016));
  frame(7);
  frame();
  ready = true;
  frame(7);
  ready = false; // stepped indoors with the trigger down
  frame(7);
  frame();
  frame(1);
  assert.deepEqual(sent, ['keydown ShiftLeft', 'keyup ShiftLeft', 'keydown KeyX', 'keyup KeyX', 'keydown KeyR']);
}

// Drive mode: A jumps (Space), LT drifts (KeyX), RT boosts (ShiftLeft)
{
  const r = rig({ mode: 'drive' });
  r.hold(0, 6, 7);
  r.step();
  assert.ok(r.log.keys.includes('keydown:Space'), 'A jumps in drive mode');
  assert.ok(r.log.keys.includes('keydown:KeyX'), 'LT drifts in drive mode');
  assert.ok(r.log.keys.includes('keydown:ShiftLeft'), 'RT boosts in drive mode');
  r.hold();
  r.step();
  assert.ok(r.log.keys.includes('keyup:KeyX'), 'releasing LT ends drift');
}

// PS5 DualSense detection, native PlayStation glyphs, and haptics
{
  assert.equal(detectPadProfile('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'), 'playstation');
  assert.equal(detectPadProfile('Sony Interactive Entertainment Wireless Controller'), 'playstation');
  assert.equal(detectPadProfile('Xbox Wireless Controller (STANDARD GAMEPAD)'), 'xbox');
  assert.equal(detectPadProfile('Nintendo Switch Pro Controller'), 'nintendo');
  assert.equal(padPromptKey('E', 'playstation'), '□');
  assert.equal(padPromptKey('F', 'playstation'), '△');
  assert.equal(padPromptKey('Space', 'playstation'), '×');
  assert.equal(padPromptKey('T', 'playstation'), 'R1');
  assert.equal(padPromptKey('N', 'playstation'), 'Touchpad');
  assert.equal(padPromptKey('E', 'xbox'), 'X');
  assert.equal(PAD_GLYPHS.playstation.RT, 'R2');

  const rumbles = [];
  const profiles = [];
  const psPad = {
    index: 0, connected: true, mapping: 'standard',
    id: 'DualSense Wireless Controller (054c)',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })),
    vibrationActuator: { playEffect: (type, params) => { rumbles.push({ type, params }); return Promise.resolve(); } },
  };
  const sent = [];
  const controls = { pad: null, mode: 'walk', ads: false, _look() {} };
  const input = new GamepadInput({
    controls, menu: { open: false }, ui: { flash() {}, hasOpenModal: () => false },
    onPause() {}, onActive() {}, onProfile: (p, n) => profiles.push([p, n]),
    arcade: null,
    toolReady: () => true,
    exoReady: () => true,
    onPad: () => false,
    nearPilot: () => false,
    aboard: () => false,
  });
  input._key = (t, c) => sent.push(`${t}:${c}`);
  const run = (downIdx = []) => {
    psPad.buttons = Array.from({ length: 18 }, (_, i) => ({ pressed: downIdx.includes(i), value: downIdx.includes(i) ? 1 : 0 }));
    withNavigator(() => [psPad], () => input.update(0.016));
  };
  run();
  assert.equal(input.profile, 'playstation', 'detects DualSense profile');
  assert.equal(profiles.at(-1)[0], 'playstation');

  // Borderlands 4 / NMS walk bindings on DualSense:
  // L3=Sprint (ShiftLeft), R3=1st/3rd View (KeyV), R1=Exo-Dash (KeyZ), ○=Slide/Slam (KeyC), △=Cycle Tool (KeyR), L2=ADS zoom, Touchpad=Map (KeyN), D-Pad Up=Field Pack (KeyB)
  const hubCalls = [];
  input.onCommandMenu = (tab) => hubCalls.push(tab);
  run([5, 1, 3, 6, 10, 11, 12, 17]);
  assert.ok(sent.includes('keydown:ShiftLeft'), 'L3 sprints outdoors (Borderlands 4)');
  assert.ok(sent.includes('keydown:KeyV'), 'R3 toggles 1st/3rd-person camera');
  assert.ok(sent.includes('keydown:KeyZ'), 'R1 fires Exo-Dash outdoors');
  assert.ok(sent.includes('keydown:KeyC'), 'Circle triggers Power Slide / Ground Slam outdoors');
  assert.ok(sent.includes('keydown:KeyR'), 'Triangle cycles tool outdoors');
  assert.ok(sent.includes('keydown:KeyB'), 'D-Pad Up opens Field Pack outdoors');
  assert.ok(sent.includes('keydown:KeyN'), 'DualSense Touchpad opens Survey Map');
  assert.equal(controls.ads, true, 'L2 activates precision ADS zoom when a tool is ready');
  run();
  assert.equal(controls.ads, false, 'releasing L2 exits ADS zoom');

  // Options (9) opens Settings Hub, Create/Share (8) opens Skills Hub
  run([9]); run();
  run([8]); run();
  assert.deepEqual(hubCalls, ['settings', 'skills'], 'Options opens settings hub and Create/Share opens skills hub');

  // DualSense haptic rumble respects vibration setting
  withNavigator(() => [psPad], () => {
    assert.equal(input.rumble(0.5, 0.8, 120), true);
    assert.equal(rumbles.length, 1);
    assert.equal(rumbles[0].type, 'dual-rumble');
    input.vibration = false;
    assert.equal(input.rumble(0.5, 0.8, 120), false);
    assert.equal(rumbles.length, 1);
    input.vibration = true;
    delete psPad.vibrationActuator;
    psPad.hapticActuators = [{ pulse: (...args) => rumbles.push(args) }];
    assert.equal(input.rumble(0.35, 0.7, 125), true);
    assert.deepEqual(rumbles.at(-1), [0.7, 125], 'single motor falls back to the strongest pulse');
  });
}

// 3D Build Mode owns the face buttons, bumpers and R2 on foot outdoors, whether
// or not a tool is drawn. A keeps jumping and the rest of the pad is unchanged.
for (const tool of [false, true]) {
  let building = true;
  const r = rig();
  r.input.exoReady = () => true;
  r.input.toolReady = () => tool;
  r.input.nearPilot = r.input.onPad = r.input.aboard = () => false;
  r.input.buildActive = () => building;
  const tap = (i) => {
    r.log.keys.length = 0;
    r.hold(i); r.step(); r.step();
    r.hold(); r.step();
    return r.log.keys.join(' ');
  };
  const label = tool ? 'tool drawn' : 'empty-handed';
  for (const [i, code, action] of [
    [4, 'KeyQ', 'L1 / LB picks the previous piece'],
    [5, 'KeyE', 'R1 / RB picks the next piece'],
    [3, 'KeyR', '△ / Y rotates'],
    [7, 'KeyF', 'R2 / RT places once per pull'],
    [2, 'KeyX', '□ / X scraps the aimed piece'],
    [1, 'Escape', '○ / B leaves Build Mode'],
    [0, 'Space', '× / A still jumps'],
    [12, 'KeyB', 'D-pad up still opens the pack'],
  ]) assert.equal(tap(i), `keydown:${code} keyup:${code}`, `${action} (${label})`);

  // near the shuttle or on a transit pad the build bindings still win
  r.input.nearPilot = r.input.onPad = () => true;
  assert.equal(tap(3), 'keydown:KeyR keyup:KeyR', `△ / Y rotates beside the shuttle (${label})`);
  assert.equal(tap(5), 'keydown:KeyE keyup:KeyE', `R1 / RB cycles on a transit pad (${label})`);
  r.input.nearPilot = r.input.onPad = () => false;

  // leaving Build Mode with ○ / B still held must not slide
  r.log.keys.length = 0;
  r.hold(1); r.step();
  building = false; r.step(); r.step();
  assert.deepEqual(r.log.keys, ['keydown:Escape', 'keyup:Escape'], `the exit press does not become a slide (${label})`);
  r.hold(); r.step();

  // a trigger held since before Build Mode opened must not place a piece
  r.log.keys.length = 0;
  r.hold(7); r.step();
  building = true; r.step(); r.step();
  assert.ok(!r.log.keys.includes('keydown:KeyF'), `a trigger already held does not place (${label})`);
  r.hold(); r.step();

  building = false;
  assert.equal(tap(1), 'keydown:KeyC keyup:KeyC', `○ / B slides again after Build Mode (${label})`);
  assert.equal(tap(7), tool ? 'keydown:KeyX keyup:KeyX' : 'keydown:ShiftLeft keyup:ShiftLeft', `R2 / RT is restored after Build Mode (${label})`);
}

// Airborne Shuttle flight bindings on DualSense (NMS starship feel)
{
  const sent = [];
  const controls = { pad: null, mode: 'fly', _look() {} };
  const pad = {
    index: 0, connected: true, mapping: 'standard', id: 'DualSense (054c)',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })),
  };
  const input = new GamepadInput({
    controls, menu: { open: false }, ui: { flash() {}, hasOpenModal: () => false },
    onPause() {}, onActive() {}, arcade: null,
    shuttleAirborne: () => true,
  });
  input._key = (t, c) => sent.push(`${t}:${c}`);
  const run = (downIdx = []) => {
    pad.buttons = Array.from({ length: 18 }, (_, i) => ({ pressed: downIdx.includes(i), value: downIdx.includes(i) ? 1 : 0 }));
    withNavigator(() => [pad], () => input.update(0.016));
  };
  run([7, 1, 5, 10]);
  assert.ok(sent.includes('keydown:Digit1'), 'R2 fires twin pulse cannon in flight');
  assert.ok(sent.includes('keydown:KeyR'), 'Circle triggers Shuttle Pulse Boost in flight');
  assert.ok(sent.includes('keydown:KeyZ'), 'R1 executes Shuttle Barrel Roll in flight');
  assert.ok(sent.includes('keydown:KeyL'), 'L3 toggles Shuttle spotlight in flight');
}

// Preserve shallow diagonals and precise aim while moving. Release aim and
// fire when the controller hides without a disconnect event.
{
  const r = rig();
  r.input.exoReady = r.input.toolReady = () => true;
  r.controls.ads = false;
  r.stick(0.6, -0.06, 0.6, 0.06);
  r.step();
  const { x, y } = r.controls.pad;
  assert.ok(Math.abs(y / x - 0.1) < 1e-8, 'radial dead zone preserves move direction');
  const [dx, dy] = r.log.looks[0];
  assert.ok(Math.abs(dy / dx - 0.08) < 1e-8, 'aim keeps the small vertical component');
  r.hold(6, 7); r.step();
  assert.equal(r.controls.ads, true);
  assert.ok(Math.abs(r.log.looks[1][0] / dx - 0.48) < 1e-8, 'L2 slows aim');
  r.hold(6, 7, 12); r.step();
  assert.ok(r.log.keys.includes('keydown:KeyK'), 'hold aim then D-pad up for Codex');
  r.gone(); r.step(); r.step();
  assert.equal(r.controls.ads, false);
  assert.equal(r.input.active, false);
  assert.equal(r.log.keys.filter((k) => k === 'keyup:KeyX').length, 1, 'fire released on polling loss');
}

// The same action can have multiple owners. Remapping R2 to fire must
// neither start a shot nor release an independently held sprint.
{
  const r = rig();
  r.hold(7, 10); r.step();
  r.input.toolReady = () => true;
  r.step();
  assert.deepEqual(r.log.keys, ['keydown:ShiftLeft']);
  r.hold(7); r.step();
  assert.deepEqual(r.log.keys, ['keydown:ShiftLeft', 'keyup:ShiftLeft']);
  r.hold(7, 11); r.input.canStarcatch = () => true; r.step();
  assert.equal(r.log.keys.at(-1), 'keydown:KeyG', 'can catch a meteor without changing camera');
}

// Separate analog cruising / reversing from digital handbrake and lights.
{
  const r = rig({ mode: 'drive' });
  r.hold(5);
  r.state.buttons[6].value = 0.61; r.step();
  assert.equal(r.controls.padDrive.brake, 0.61);
  assert.equal(r.controls.padDrive.fire, true);
  assert.deepEqual(r.log.keys, [], 'reversing and firing do not latch drift or toggle the lights');
  r.hold(5);
  r.state.buttons[7].value = 0.72; r.step();
  assert.equal(r.controls.padDrive.throttle, 0.72);
  assert.deepEqual(r.log.keys, [], 'cruise without boosting');
  r.state.buttons[7].value = 0.93; r.step();
  assert.equal(r.log.keys.at(-1), 'keydown:ShiftLeft', 'full pull boosts');
  r.listeners.gamepaddisconnected({ gamepad: { index: 4 } });
  assert.equal(r.controls.padDrive.fire, true, 'losing another controller leaves the active pad alone');
  r.ui.modal = true; r.step();
  assert.equal(r.controls.padDrive, null, 'modal releases throttle and turret');
  assert.equal(r.log.keys.at(-1), 'keyup:ShiftLeft');
  r.ui.modal = false; r.step();
  assert.equal(r.controls.padDrive.fire, false, 'held bumper from menu cannot fire the turret');
  r.listeners.blur(); r.step();
  assert.equal(r.controls.padDrive, null, 'no throttle while the tab is in the background');
  r.listeners.focus(); r.step();
  assert.equal(r.controls.padDrive.throttle, 0.93);
}

{
  const r = rig({ mode: 'fly' });
  r.input.shuttleAirborne = () => true;
  r.input.canInteract = () => true;
  r.hold(2, 13, 14); r.step();
  assert.deepEqual(r.log.keys, ['keydown:KeyE', 'keydown:ShiftLeft', 'keydown:Digit2'], 'scan, descend and shoot missiles');
  r.hold(); r.step();
  r.input.canInteract = () => false;
  r.hold(2); r.step();
  assert.equal(r.log.keys.at(-1), 'keydown:KeyC', 'swap guns away from orbital terminals');
}

{
  const tabs = [0, 1, 2].map((i) => el('pack' + i, { getAttribute: () => i === 0 ? 'true' : 'false' }));
  dom({ modal: box('packModal', tabs) });
  const r = rig({ modal: true });
  r.hold(4); r.step(); r.hold(5); r.step();
  assert.deepEqual(tabs.map((t) => t.clicks), [0, 1, 1], 'bumpers wrap through pack tabs');
  const canvas = el('mapCanvas', { dispatchEvent(e) { canvas.events.push(e.code); } });
  dom({ modal: box('mapModal', [canvas], canvas) });
  r.hold(4); r.step(); r.hold(5); r.step(); r.hold(2); r.step();
  assert.deepEqual(canvas.events, ['ArrowLeft', 'ArrowRight', 'Enter'], 'map supports bumpers and pin without stealing song controls');
  assert.equal(document.activeElement, canvas);
}
// Pilot-seat prompts use each controller's own button names.
{
  const seat = (profile) => [
    'PILOT IBIS-7 SHUTTLE (OR E)',
    'PILOT IBIS-7 SHUTTLE (OR F)',
    'DISEMBARK TO FLIGHT DECK · SPACE TO UNDOCK',
    'LIFT OFF · F TO EXIT PILOT SEAT',
  ].map((label) => padSeatLabel(label, profile));
  const expected = (x, y, a) => [
    `PILOT IBIS-7 SHUTTLE (OR ${x})`,
    `PILOT IBIS-7 SHUTTLE (OR ${y})`,
    `DISEMBARK TO FLIGHT DECK · ${a} TO UNDOCK`,
    `LIFT OFF · ${y} TO EXIT PILOT SEAT`,
  ];
  assert.deepEqual(seat('playstation'), expected('□', '△', '×'));
  assert.deepEqual(seat('xbox'), expected('X', 'Y', 'A'));
  assert.deepEqual(seat('nintendo'), expected('Y', 'X', 'B'));
}

// Photo Mode isolation: releases held gameplay keys/state, blocks COMMON & BY_MODE
// bindings, keeps analog sticks active, navigates #photoCapture via D-pad, adjusts
// #photoSun / #photoFov responsively, and activates/exits with buttons 0 and 1.
{
  const filterBtn = el('photoFilterBtn');
  const sun = el('photoSun', { tag: 'INPUT', type: 'range', min: '0', max: '1', step: '0.01', value: '0.3' });
  const fov = el('photoFov', { tag: 'INPUT', type: 'range', min: '32', max: '95', step: '1', value: '70' });
  const captureBtn = el('photoCaptureBtn');
  const exitBtn = el('photoExitBtn');
  const strip = box('photoCapture', [filterBtn, sun, fov, captureBtn, exitBtn]);
  globalThis.document = {
    activeElement: null,
    querySelector: (sel) => (sel === '#photoCapture' ? strip : null),
    querySelectorAll: () => [],
  };

  let exited = null;
  const hubCalls = [];
  const r = rig({ mode: 'walk' });
  r.controls.ads = true;
  r.controls.padDrive = { throttle: 0.5, brake: 0, fire: true };
  r.input.onCommandMenu = (tab) => hubCalls.push(tab);
  r.input.exoReady = () => true;
  r.input.toolReady = () => true;
  r.ui.photoMode = false;
  r.ui.photoCaptureStrip = strip;
  r.ui.togglePhotoMode = (v) => { exited = v; r.ui.photoMode = Boolean(v); };

  // Hold gameplay keys before entering Photo Mode
  r.hold(2, 10); r.step();
  assert.ok(r.log.keys.includes('keydown:KeyE') && r.log.keys.includes('keydown:ShiftLeft'));
  r.log.keys.length = 0;

  // Enter Photo Mode: held gameplay keys, ads, and padDrive are released immediately
  r.ui.photoMode = true;
  r.step();
  assert.ok(r.log.keys.includes('keyup:KeyE'), 'Photo Mode releases held interact key on entry');
  assert.ok(r.log.keys.includes('keyup:ShiftLeft'), 'Photo Mode releases held sprint key on entry');
  assert.equal(r.controls.ads, false, 'Photo Mode clears ADS on entry');
  assert.equal(r.controls.padDrive, null, 'Photo Mode clears padDrive on entry');
  r.log.keys.length = 0;

  // Release and press every non-Photo-Mode button (triggers, bumpers, face X/Y, sticks, View/Menu)
  r.hold(); r.step();
  for (const b of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
    r.hold(b); r.step();
    r.hold(); r.step();
  }
  assert.deepEqual(r.log.keys, [], 'stray gameplay and modal buttons emit no keys in Photo Mode');
  assert.deepEqual(r.log.pause, [], 'Menu button does not pause during Photo Mode');
  assert.deepEqual(hubCalls, [], 'View/Menu buttons do not open Command Hub during Photo Mode');

  // Left and right analog sticks stay active for framing shots
  r.stick(0.5, -0.5, 0.5, 0.25); r.step(0.5);
  assert.ok(r.controls.pad && r.controls.pad.x > 0 && r.controls.pad.y > 0, 'left stick moves camera in Photo Mode');
  assert.equal(r.log.looks.length, 1, 'right stick aims camera in Photo Mode');
  r.stick(0, 0, 0, 0);

  // D-pad Down steps through all five studio controls in order and wraps
  const expectedOrder = [filterBtn, sun, fov, captureBtn, exitBtn, filterBtn];
  for (const target of expectedOrder) {
    r.hold(13); r.step();
    r.hold(); r.step();
    assert.equal(document.activeElement, target, `D-pad down focuses ${target.id}`);
  }
  assert.deepEqual(r.log.keys, [], 'D-pad down does not trigger Crystal Synth (KeyH)');

  // Button 0 activates #photoFilterBtn when focused without dispatching Enter
  r.hold(0); r.step();
  r.hold(); r.step();
  assert.equal(filterBtn.clicks, 1, 'Button 0 activates focused #photoFilterBtn');
  assert.deepEqual(r.log.keys, [], 'activating a focused button does not dispatch Enter');

  // D-pad Right on a button steps focus to #photoSun
  r.hold(15); r.step();
  r.hold(); r.step();
  assert.equal(document.activeElement, sun, 'D-pad right on a button moves focus to #photoSun');

  // D-pad Right on #photoSun adjusts responsively (0.05 per step) and supports hold-repeat
  r.hold(15); r.step(0.016);
  assert.ok(Math.abs(Number(sun.value) - 0.35) < 1e-9, 'single tap adjusts #photoSun by 0.05');
  assert.deepEqual(sun.events, ['input', 'change'], 'adjusting #photoSun dispatches input and change');
  assert.equal(document.activeElement, sun, 'D-pad right keeps focus on #photoSun');
  r.step(0.1);
  assert.ok(Math.abs(Number(sun.value) - 0.35) < 1e-9, 'hold waits for initial repeat delay');
  r.step(0.15);
  assert.ok(Math.abs(Number(sun.value) - 0.4) < 1e-9, 'holding D-pad right repeats #photoSun adjustment');
  r.step(0.09);
  assert.ok(Math.abs(Number(sun.value) - 0.45) < 1e-9, 'held repeat continues at fast cadence');
  r.hold(); r.step(0.016);

  // D-pad Down moves to #photoFov, D-pad Left adjusts it smoothly
  r.hold(13); r.step();
  r.hold(); r.step();
  assert.equal(document.activeElement, fov, 'D-pad down focuses #photoFov');
  r.hold(14); r.step(0.016);
  assert.equal(Number(fov.value), 67, 'D-pad left adjusts #photoFov by 3 degrees');
  assert.deepEqual(fov.events, ['input', 'change'], 'adjusting #photoFov dispatches input and change');
  r.hold(); r.step(0.016);

  // D-pad Down -> #photoCaptureBtn -> Button 0 clicks capture button
  r.hold(13); r.step();
  r.hold(); r.step();
  assert.equal(document.activeElement, captureBtn);
  r.hold(0); r.step();
  r.hold(); r.step();
  assert.equal(captureBtn.clicks, 1, 'Button 0 activates focused #photoCaptureBtn');
  assert.deepEqual(r.log.keys, [], 'focused #photoCaptureBtn clicks directly without Enter key');

  // D-pad Down -> #photoExitBtn -> Button 0 clicks exit button
  r.hold(13); r.step();
  r.hold(); r.step();
  assert.equal(document.activeElement, exitBtn);
  r.hold(0); r.step();
  r.hold(); r.step();
  assert.equal(exitBtn.clicks, 1, 'Button 0 activates focused #photoExitBtn');

  // D-pad Up moves backwards to #photoCaptureBtn
  r.hold(12); r.step();
  r.hold(); r.step();
  assert.equal(document.activeElement, captureBtn, 'D-pad up steps focus backwards');

  // Unfocused Button 0 dispatches Enter keydown and keyup on release
  captureBtn.blur();
  r.hold(0); r.step();
  assert.deepEqual(r.log.keys, ['keydown:Enter'], 'unfocused Button 0 captures via Enter');
  r.hold(); r.step();
  assert.deepEqual(r.log.keys, ['keydown:Enter', 'keyup:Enter'], 'releasing Button 0 releases Enter');

  // Button 1 exits Photo Mode cleanly
  filterBtn.focus();
  r.hold(1); r.step();
  assert.equal(exited, false, 'Button 1 exits Photo Mode');
  r.hold(); r.step();

  // Regression: unfocused A held while exiting Photo Mode externally (e.g. P/Escape/#photoExitBtn)
  // releases Enter exactly once before gameplay input, with no stale photo action or stray jump.
  r.ui.photoMode = true;
  filterBtn.blur();
  r.log.keys.length = 0;
  const clicksBefore = { filter: filterBtn.clicks, capture: captureBtn.clicks, exit: exitBtn.clicks };
  r.hold(0); r.step();
  assert.deepEqual(r.log.keys, ['keydown:Enter'], 'unfocused A in Photo Mode dispatches Enter keydown');
  r.log.keys.length = 0;

  // External exit while A is still held
  r.ui.togglePhotoMode(false);
  r.step();
  assert.deepEqual(r.log.keys, ['keyup:Enter'], 'leaving Photo Mode releases held Enter once before gameplay input');

  // Releasing A in gameplay emits no duplicate Enter keyup and no stale photo action
  r.hold(); r.step();
  assert.deepEqual(r.log.keys, ['keyup:Enter'], 'releasing A after external exit emits no second Enter keyup or stray keys');
  assert.deepEqual(
    { filter: filterBtn.clicks, capture: captureBtn.clicks, exit: exitBtn.clicks },
    clicksBefore,
    'external exit while A held triggers no stale photo control clicks',
  );

  // Subsequent gameplay A press/release preserves normal Jump semantics
  r.log.keys.length = 0;
  r.hold(0); r.step();
  r.hold(); r.step();
  assert.deepEqual(r.log.keys, ['keydown:Space', 'keyup:Space'], 'normal gameplay A press/release works after external Photo Mode exit');
}

// UI.updatePadProfileUI updates Photo Mode and Build Mode glyphs across profiles
{
  const { registerThreeLoader } = await import('./helpers.mjs');
  registerThreeLoader();
  const { UI } = await import('../src/ui.js');
  const nodes = {
    padPillText: { textContent: '' },
    hubCloseGlyph: { textContent: '' },
    photoCaptureGlyph: { textContent: '' },
    photoExitGlyph: { textContent: '' },
    hubBumperL: { textContent: '' },
    hubBumperR: { textContent: '' },
    hubFootPad: { textContent: '' },
    buildPrevGlyph: { textContent: '' },
    buildNextGlyph: { textContent: '' },
    buildRotGlyph: { textContent: '' },
    buildPlaceGlyph: { textContent: '' },
    buildScrapGlyph: { textContent: '' },
    buildExitGlyph: { textContent: '' },
  };
  const mockUi = {
    $: (id) => nodes[id] || null,
    _renderHubControls() {},
  };
  for (const [profile, captureGlyph, exitGlyph, build] of [
    ['xbox', 'A', 'B', 'LB RB Y RT X B'],
    ['playstation', '×', '○', 'L1 R1 △ R2 □ ○'],
    ['nintendo', 'B', 'A', 'L R X ZR Y A'],
  ]) {
    UI.prototype.updatePadProfileUI.call(mockUi, profile);
    assert.equal(nodes.photoCaptureGlyph.textContent, captureGlyph, `${profile} capture glyph`);
    assert.equal(nodes.photoExitGlyph.textContent, exitGlyph, `${profile} exit glyph`);
    assert.equal(
      ['Prev', 'Next', 'Rot', 'Place', 'Scrap', 'Exit'].map((n) => nodes[`build${n}Glyph`].textContent).join(' '),
      build, `${profile} Build Mode glyphs`);
  }
  // every glyph has its slot in the page, next to the keyboard key it replaces
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const buildHud = html.slice(html.indexOf('id="buildHud"'), html.indexOf('id="touchCluster"'));
  for (const n of ['Prev', 'Next', 'Rot', 'Place', 'Scrap', 'Exit']) {
    assert.match(buildHud, new RegExp(`id="build${n}Btn".*<kbd class="keys-only">.*<kbd class="pad-only" id="build${n}Glyph">`), `build${n}Btn shows a controller glyph`);
  }
}

// Pause Menu and Command Hub right-stick scrolling resolves the active overflowing pane.
{
  dom();
  const pane = (scrollHeight, clientHeight) => ({ scrollTop: 0, scrollHeight, clientHeight });

  // Pause Menu: standard viewport prefers overflowing #pauseControls, then .pause-col, then pauseEl.
  {
    const pauseControls = pane(800, 300);
    const pauseCol = pane(600, 300);
    let showControls = false;
    const pauseEl = {
      scrollTop: 0,
      classList: { contains: (c) => c === 'show-controls' && showControls },
      querySelector: (sel) => (sel === '#pauseControls' ? pauseControls : sel === '.pause-col' ? pauseCol : null),
    };
    const titleEl = { scrollTop: 0 };
    const r = rig({ menu: { open: true, titleOpen: true, pauseOpen: false, titleEl, pauseEl } });

    // Title Screen keeps scrolling titleEl directly.
    r.stick(0, 0, 0, 1); r.step(0.5);
    assert.ok(titleEl.scrollTop > 0, 'right stick scrolls titleEl on the Title Screen');
    assert.equal(pauseControls.scrollTop, 0);

    // Pause Menu: #pauseControls overflows -> scrolls #pauseControls.
    r.m.titleOpen = false;
    r.m.pauseOpen = true;
    r.step(0.5);
    assert.ok(pauseControls.scrollTop > 0, 'right stick scrolls overflowing #pauseControls in Pause Menu');
    assert.equal(pauseCol.scrollTop, 0);
    assert.equal(pauseEl.scrollTop, 0);

    // Narrow viewport (<= 640px): #pauseControls is hidden (0x0) -> scrolls .pause-col.
    pauseControls.scrollHeight = 0;
    pauseControls.clientHeight = 0;
    const prevControlsScroll = pauseControls.scrollTop;
    r.step(0.5);
    assert.equal(pauseControls.scrollTop, prevControlsScroll, 'hidden #pauseControls is skipped');
    assert.ok(pauseCol.scrollTop > 0, 'right stick scrolls overflowing .pause-col when #pauseControls does not overflow');
    assert.equal(pauseEl.scrollTop, 0);

    // Narrow viewport with show-controls open: #pauseControls overflows -> scrolls #pauseControls, ignores .pause-col.
    showControls = true;
    pauseControls.scrollHeight = 700;
    pauseControls.clientHeight = 250;
    const prevColScroll = pauseCol.scrollTop;
    r.step(0.5);
    assert.ok(pauseControls.scrollTop > prevControlsScroll, 'show-controls scrolls overflowing #pauseControls');
    assert.equal(pauseCol.scrollTop, prevColScroll);
    assert.equal(pauseEl.scrollTop, 0);

    // Short viewport (<= 520px) with show-controls open: #pauseControls has overflow: visible -> falls back to pauseEl.
    pauseControls.scrollHeight = 400;
    pauseControls.clientHeight = 400;
    r.step(0.5);
    assert.ok(pauseEl.scrollTop > 0, 'show-controls falls back to pauseEl when #pauseControls does not overflow');

    // Short viewport (<= 520px) normal pause view: neither inner pane overflows -> falls back to pauseEl.
    showControls = false;
    pauseCol.scrollHeight = 400;
    pauseCol.clientHeight = 400;
    const prevPauseScroll = pauseEl.scrollTop;
    r.step(0.5);
    assert.ok(pauseEl.scrollTop > prevPauseScroll, 'Pause Menu falls back to pauseEl when no inner pane overflows');
  }

  // Command Hub: scrolls #hubBody when it overflows, .hub-shell below 520px, and panel as final fallback.
  {
    const hubBody = pane(900, 400);
    const hubShell = pane(400, 400);
    const panel = {
      hidden: false,
      scrollTop: 0,
      contains: () => false,
      querySelectorAll: () => [],
      querySelector: (sel) => (sel === '#hubBody' ? hubBody : sel === '.hub-shell' ? hubShell : null),
    };
    const r = rig();
    r.ui.panel = panel;
    r.stick(0, 0, 0, 1); r.step(0.5);
    assert.ok(hubBody.scrollTop > 0, 'Command Hub right stick scrolls overflowing #hubBody');
    assert.equal(hubShell.scrollTop, 0);
    assert.equal(panel.scrollTop, 0);

    // Short viewport (<= 520px): #hubBody switches to overflow: visible and .hub-shell overflows.
    hubBody.scrollHeight = 900;
    hubBody.clientHeight = 900;
    hubShell.scrollHeight = 900;
    hubShell.clientHeight = 420;
    const prevBodyScroll = hubBody.scrollTop;
    r.step(0.5);
    assert.equal(hubBody.scrollTop, prevBodyScroll, 'non-overflowing #hubBody is skipped');
    assert.ok(hubShell.scrollTop > 0, 'Command Hub right stick scrolls overflowing .hub-shell below 520px');
    assert.equal(panel.scrollTop, 0);

    // Neither overflows -> falls back to panel.
    hubShell.scrollHeight = 420;
    hubShell.clientHeight = 420;
    const prevShellScroll = hubShell.scrollTop;
    r.step(0.5);
    assert.equal(hubShell.scrollTop, prevShellScroll);
    assert.ok(panel.scrollTop > 0, 'Command Hub falls back to panel when neither #hubBody nor .hub-shell overflows');
  }

  // Dual-mode #mapModal Galaxy right-stick scrolling: skips hidden 0x0 .map-body,
  // scrolls visible overflowing .map-pane-galaxy on desktop, and falls back to #mapModal on short viewports.
  {
    const hiddenMapBody = pane(0, 0);
    const galaxyPane = pane(960, 420);
    const mapModal = {
      id: 'mapModal',
      scrollTop: 0,
      scrollHeight: 420,
      clientHeight: 420,
      contains: () => false,
      querySelectorAll: () => [],
      querySelector: (sel) => {
        if (sel === '.map-pane:not([hidden]) .map-body') return hiddenMapBody;
        if (sel === '.map-pane:not([hidden])') return galaxyPane;
        return null;
      },
    };
    dom({ modal: mapModal });
    const r = rig({ modal: true });
    r.ui.mapMode = 'galaxy';
    r.stick(0, 0, 0, 1); r.step(0.5);
    assert.equal(hiddenMapBody.scrollTop, 0, 'hidden 0x0 .map-body is skipped in Galaxy mode');
    assert.ok(galaxyPane.scrollTop > 0, 'right stick scrolls visible overflowing .map-pane-galaxy on desktop');
    assert.equal(mapModal.scrollTop, 0, 'outer #mapModal does not capture scroll while .map-pane-galaxy overflows');

    // Short viewport (844x390): inner .map-pane-galaxy expands (scrollHeight === clientHeight) -> outer #mapModal scrolls.
    galaxyPane.scrollHeight = 960;
    galaxyPane.clientHeight = 960;
    mapModal.scrollHeight = 960;
    mapModal.clientHeight = 390;
    const prevGalaxyScroll = galaxyPane.scrollTop;
    r.step(0.5);
    assert.equal(galaxyPane.scrollTop, prevGalaxyScroll, 'non-overflowing .map-pane-galaxy is skipped on short viewports');
    assert.ok(mapModal.scrollTop > 0, 'outer #mapModal scrolls as responsive fallback on short viewports');
  }
}

// Behavioral Xbox controller path: Gameplay -> Menu -> Command Hub -> Pause & Title Menu -> Pause Maps & Controls.
{
  dom();
  let hubOpen = false;
  let hubTab = 'skills';
  let pauseOpen = false;
  let controlsOpen = false;
  let mapOpen = false;
  let mapMode = 'surface';
  let activeMenuBtn = 'pauseMap';
  const pauseControls = { scrollTop: 0, scrollHeight: 800, clientHeight: 280 };
  const pauseEl = {
    scrollTop: 0,
    classList: { contains: (c) => c === 'show-controls' && controlsOpen },
    querySelector: (sel) => (sel === '#pauseControls' ? pauseControls : null),
  };
  const hubPauseBtn = el('hubPauseMenuBtn', {
    click() {
      this.clicks++;
      hubOpen = false;
      panel.hidden = true;
      pauseOpen = true;
    },
  });
  const panel = {
    hidden: true,
    scrollTop: 0,
    contains: (e) => e === hubPauseBtn,
    querySelectorAll: () => [hubPauseBtn],
    querySelector: () => null,
  };
  const mapModal = box('mapModal', []);
  globalThis.document.querySelector = (sel) => (sel === '.codex-modal:not([hidden])' && mapOpen ? mapModal : null);
  const state = {
    buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })),
    axes: [0, 0, 0, 0],
  };
  const xboxPad = {
    index: 0,
    id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02ea)',
    connected: true,
    mapping: 'standard',
    axes: state.axes,
    get buttons() { return state.buttons; },
  };
  const menu = {
    get open() { return pauseOpen; },
    titleOpen: false,
    get pauseOpen() { return pauseOpen; },
    pauseEl,
    moveFocus(dir) { activeMenuBtn = dir > 0 ? 'pauseControlsBtn' : 'pauseMap'; },
    activate() {
      if (activeMenuBtn === 'pauseMap') {
        pauseOpen = false;
        mapOpen = true;
        mapMode = 'surface';
      } else if (activeMenuBtn === 'pauseControlsBtn') {
        controlsOpen = true;
      }
    },
    closeControls() {
      if (!controlsOpen) return false;
      controlsOpen = false;
      return true;
    },
  };
  const ui = {
    panel,
    get mapMode() { return mapMode; },
    setMapMode(next) { mapMode = next; },
    hasOpenModal: () => mapOpen,
    togglePanel(on) { hubOpen = Boolean(on); panel.hidden = !hubOpen; },
    flash() {},
  };
  const input = new GamepadInput({
    controls: { pad: null, mode: 'walk', _look() {} },
    menu,
    ui,
    onPause(on) { pauseOpen = Boolean(on); },
    onCommandMenu(tab) { hubTab = tab; hubOpen = true; panel.hidden = false; },
    onActive() {},
    arcade: null,
  });
  input._key = (type, code) => {
    if (type === 'keydown' && code === 'Escape' && mapOpen) mapOpen = false;
  };
  const hold = (...ns) => { state.buttons = Array.from({ length: 18 }, (_, i) => ({ pressed: ns.includes(i), value: 0 })); };
  const stick = (...a) => { state.axes = a; xboxPad.axes = a; };
  const step = (dt = 0.016) => withNavigator(() => [xboxPad], () => input.update(dt));

  // 1. Xbox Menu button (9) opens Command Hub on Settings tab.
  hold(9); step(); hold(); step();
  assert.equal(input.profile, 'xbox', 'Xbox pad profile is detected');
  assert.equal(hubOpen, true, 'Xbox Menu opens Command Hub');
  assert.equal(hubTab, 'settings');

  // 2. Focus #hubPauseMenuBtn and press A (0) -> opens Pause Menu.
  hubPauseBtn.focus();
  hold(0); step(); hold(); step();
  assert.equal(hubOpen, false, 'activating Pause & Title Menu closes Command Hub');
  assert.equal(pauseOpen, true, 'activating Pause & Title Menu opens Pause Menu');

  // 3. Activate Pause Maps with A (0) -> opens #mapModal, B (1) closes it.
  activeMenuBtn = 'pauseMap';
  hold(0); step(); hold(); step();
  assert.equal(pauseOpen, false, 'Pause Maps closes Pause Menu');
  assert.equal(mapOpen, true, 'Pause Maps opens #mapModal');
  hold(1); step(); hold(); step();
  assert.equal(mapOpen, false, 'Xbox B closes #mapModal');

  // 4. Hub -> Pause -> Controls: open Controls drawer, right-stick scroll, B backs out to Pause, second B resumes.
  hold(9); step(); hold(); step();
  hubPauseBtn.focus();
  hold(0); step(); hold(); step();
  assert.equal(pauseOpen, true);
  hold(13); step(); hold(); step(); // D-pad down moves focus to pauseControlsBtn
  hold(0); step(); hold(); step(); // A opens Pause Controls
  assert.equal(controlsOpen, true, 'Pause Controls drawer opens via Xbox A');
  stick(0, 0, 0, 1); step(0.5); stick(0, 0, 0, 0);
  assert.ok(pauseControls.scrollTop > 0, 'Xbox right stick scrolls #pauseControls');
  hold(1); step(); hold(); step();
  assert.equal(controlsOpen, false, 'first Xbox B closes Controls drawer');
  assert.equal(pauseOpen, true, 'first Xbox B keeps Pause Menu open');
  hold(1); step(); hold(); step();
  assert.equal(pauseOpen, false, 'second Xbox B resumes gameplay');
}
console.log('gamepad tests passed');
