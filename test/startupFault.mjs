// Static contract for the startup error card: the inline guard in index.html must sit
// before the module entry, and src/main.js must retire it as its first statement after imports.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { registerThreeLoader } from './helpers.mjs';
import { sanitizeDiagnosticText } from '../src/bootUi.js';

registerThreeLoader();

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
assert.equal(
  sanitizeDiagnosticText('at file:///Users/src/private/vibes/src/main.js?token=secret#boot'),
  'at file://<local>/src/main.js',
  'runtime diagnostic text redacts local paths and URL suffixes',
);
assert.equal(
  sanitizeDiagnosticText('https://name:password@[::1]/src/main.js?token=secret(private)#boot'),
  'https://[::1]/src/main.js',
  'runtime diagnostic text strips query and fragment while preserving the clean URL',
);

const guardAt = html.indexOf('window.addEventListener(\'error\', onStartupError, true)');
const moduleAt = html.indexOf('<script type="module" src="./src/main.js"></script>');
assert.ok(guardAt > 0, 'index.html registers the startup error listener in capture phase');
assert.ok(moduleAt > guardAt, 'the startup guard runs before the module entry script');
assert.match(html, /window\.__solistationStartupGuard = onStartupError;/, 'guard handler is exposed for main.js to remove');
for (const id of ['loading', 'faultTitle', 'faultMessage', 'faultDetail', 'faultReload', 'faultCopy', 'fault']) {
  assert.ok(html.includes(`getElementById('${id}')`), `guard uses #${id}`);
}

// Run the guard as the parser would, with no module tag in the document yet.
const guard = html.slice(html.lastIndexOf('<script>', guardAt) + '<script>'.length, html.indexOf('</script>', guardAt));
const createGuardHarness = ({ clipboard, protocol } = {}) => {
  const nodes = {};
  const focusLog = [];
  const keydownListeners = [];
  const faultChildIds = ['faultPlay', 'faultReload', 'faultCopy'];
  const node = (id) => (nodes[id] ??= {
    id,
    hidden: id === 'fault' || id === 'faultPlay',
    focus() {
      this.focused = true;
      focusLog.push(this.id);
      document.activeElement = this;
    },
    textContent: '',
    listeners: {},
    addEventListener(type, fn) {
      (this.listeners[type] ??= []).push(fn);
    },
    click() {
      for (const fn of this.listeners.click || []) fn();
    },
    contains: id === 'fault' ? (el) => faultChildIds.some((cid) => nodes[cid] === el) : undefined,
  });
  let listener;
  let selectedNode = null;
  let addedRange = null;
  let reloadCount = 0;
  const window = {
    addEventListener: (_type, f) => { listener = f; },
    getSelection: () => ({
      removeAllRanges() { addedRange = null; },
      addRange(r) { addedRange = r; },
    }),
  };
  const document = {
    activeElement: null,
    getElementById: node,
    querySelector: () => null,
    createRange: () => ({
      selectNodeContents(el) { selectedNode = el; },
    }),
    addEventListener: (type, f) => { if (type === 'keydown') keydownListeners.push(f); },
  };
  const location = { protocol, reload() { reloadCount++; } };
  const sandbox = { window, document, location };
  if (clipboard !== undefined) sandbox.navigator = { userAgent: 'TestAgent/1.0', clipboard };
  vm.runInNewContext(guard, sandbox);
  return {
    window,
    document,
    node,
    fire: (ev) => listener(ev),
    // Dispatches a keydown to the guard's document listeners and reports whether it prevented default.
    press(key, { shiftKey = false } = {}) {
      const ev = { key, shiftKey, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      for (const fn of keydownListeners) fn(ev);
      return ev.defaultPrevented;
    },
    focusLog,
    getSelectedNode: () => selectedNode,
    getAddedRange: () => addedRange,
    getReloadCount: () => reloadCount,
  };
};

const shownFor = (target) => {
  const h = createGuardHarness();
  h.fire({ target: target === 'window' ? h.window : target });
  return !h.node('fault').hidden;
};
assert.ok(shownFor({ tagName: 'SCRIPT', type: 'module' }), 'a module that fails to download shows the card');
assert.ok(shownFor('window'), 'a module that fails to link shows the card');
assert.ok(!shownFor({ tagName: 'IMG' }), 'an unrelated resource error does not');

{
  const h = createGuardHarness({ protocol: 'file:' });
  h.fire({
    target: { tagName: 'SCRIPT', type: 'module', src: 'file:///Users/alice/private/vibes/src/main.js?secret=yes#entry' },
    filename: 'file:///Users/src/private/vibes/src/bootUi.js?token=private#load',
    message: 'Failed at file:///Users/alice/private/vibes/vendor/three/three.module.js?secret=yes#module',
  });
  const details = h.node('faultDetail').textContent;
  assert.match(details, /file:\/\/<local>\/src\/main\.js/, 'startup script file URL retains its source tail');
  assert.match(details, /file:\/\/<local>\/src\/bootUi\.js/, 'startup filename is redacted');
  assert.match(details, /file:\/\/<local>\/vendor\/three\/three\.module\.js/, 'file URLs embedded in startup messages are redacted');
  assert.doesNotMatch(details, /Users|alice|private|secret|token=|#entry|#load|#module/, 'startup details omit local path and URL suffixes');
  assert.match(h.node('faultMessage').textContent, /npm run dev/);
  assert.equal(h.node('faultReload').hidden, true);
  assert.equal(h.node('faultPlay').hidden, false);
  assert.ok(h.node('faultPlay').focused);
}

{
  const h = createGuardHarness({ protocol: 'https:' });
  h.fire({
    target: { tagName: 'SCRIPT', type: 'module', src: 'https://example.test/src/main.js?token=secret#startup' },
    filename: 'https://example.test/src/bootUi.js?private=1#guard',
    message: 'Failed at https://name:password@example.test/src/main.js?embedded=secret(hidden)#trace',
  });
  const details = h.node('faultDetail').textContent;
  assert.match(details, /https:\/\/example\.test\/src\/main\.js/, 'startup keeps clean HTTP(S) URL paths');
  assert.match(details, /https:\/\/example\.test\/src\/bootUi\.js/, 'startup filename keeps origin and pathname');
  assert.doesNotMatch(details, /token=|private=|embedded=|#startup|#guard|#trace|password|hidden/, 'startup details strip credentials, query and fragment values');
}

// Module download error populates #faultDetail with script URL and wires #faultCopy (clipboard path).
{
  let copied = null;
  const h = createGuardHarness({
    clipboard: {
      writeText(text) {
        copied = text;
        return Promise.resolve();
      },
    },
  });
  h.fire({ target: { tagName: 'SCRIPT', type: 'module', src: 'https://example.test/src/main.js' } });
  const detailText = h.node('faultDetail').textContent;
  assert.match(detailText, /https:\/\/example\.test\/src\/main\.js/, 'script URL is recorded in #faultDetail');
  assert.equal(h.window.__solistationFaultActionsBound, true, 'guard marks fault actions as bound');
  h.node('faultCopy').click();
  await Promise.resolve();
  assert.equal(copied, detailText, '#faultCopy copies #faultDetail text via clipboard');
  assert.equal(h.node('faultCopy').textContent, 'Copied', '#faultCopy flashes Copied feedback');

  // Second error must not attach duplicate click listeners.
  h.fire({ target: h.window, message: 'Duplicate error', filename: 'https://example.test/src/fauna.js', lineno: 12, colno: 3 });
  assert.match(h.node('faultDetail').textContent, /Duplicate error/, 'window error message is recorded in #faultDetail');
  assert.match(h.node('faultDetail').textContent, /fauna\.js:12:3/, 'window error location is recorded in #faultDetail');
  assert.equal(h.node('faultReload').listeners.click.length, 1, 'repeated startup errors do not duplicate #faultReload listener');
  assert.equal(h.node('faultCopy').listeners.click.length, 1, 'repeated startup errors do not duplicate #faultCopy listener');
  h.node('faultReload').click();
  assert.equal(h.getReloadCount(), 1, 'clicking #faultReload reloads once');
}

// Selection fallback works when navigator.clipboard is unavailable.
{
  const h = createGuardHarness();
  h.fire({ target: h.window, message: 'SyntaxError: Unexpected token' });
  assert.match(h.node('faultDetail').textContent, /Unexpected token/, 'error message is written to #faultDetail');
  h.node('faultCopy').click();
  assert.equal(h.getSelectedNode(), h.node('faultDetail'), 'selection fallback selects #faultDetail');
  assert.ok(h.getAddedRange(), 'selection fallback adds range to selection');
  assert.equal(h.node('faultCopy').textContent, 'Selected', '#faultCopy flashes Selected on fallback');
}

// Tab trap on file: wraps strictly between #faultPlay and #faultCopy; hidden #faultReload is never focused.
{
  const h = createGuardHarness({ protocol: 'file:' });
  h.fire({ target: { tagName: 'SCRIPT', type: 'module' } });
  const play = h.node('faultPlay');
  const reload = h.node('faultReload');
  const copy = h.node('faultCopy');
  assert.equal(reload.hidden, true, 'file: hides #faultReload');
  assert.equal(play.hidden, false, 'file: shows #faultPlay');

  h.document.activeElement = copy;
  assert.equal(h.press('Tab'), true, 'Tab on last target is trapped');
  assert.equal(h.document.activeElement, play, 'Tab from #faultCopy wraps to #faultPlay');

  h.document.activeElement = play;
  assert.equal(h.press('Tab', { shiftKey: true }), true, 'Shift+Tab on first target is trapped');
  assert.equal(h.document.activeElement, copy, 'Shift+Tab from #faultPlay wraps to #faultCopy');

  h.document.activeElement = copy;
  assert.equal(h.press('Tab', { shiftKey: true }), false, 'Shift+Tab from #faultCopy is left to the browser');
  h.document.activeElement = play;
  assert.equal(h.press('Tab'), false, 'Tab from #faultPlay is left to the browser');
  assert.ok(!h.focusLog.includes('faultReload'), '#faultReload is never focused by the file: trap');
}

// Tab trap on http:/https: wraps strictly between #faultReload and #faultCopy; hidden #faultPlay is never focused.
for (const protocol of ['http:', 'https:']) {
  const h = createGuardHarness({ protocol });
  h.fire({ target: { tagName: 'SCRIPT', type: 'module' } });
  const play = h.node('faultPlay');
  const reload = h.node('faultReload');
  const copy = h.node('faultCopy');
  assert.equal(play.hidden, true, `${protocol} keeps #faultPlay hidden`);
  assert.ok(reload.focused, `${protocol} focuses #faultReload on startup`);

  h.document.activeElement = copy;
  assert.equal(h.press('Tab'), true, `${protocol} Tab on last target is trapped`);
  assert.equal(h.document.activeElement, reload, `${protocol} Tab from #faultCopy wraps to #faultReload`);

  h.document.activeElement = reload;
  assert.equal(h.press('Tab', { shiftKey: true }), true, `${protocol} Shift+Tab on first target is trapped`);
  assert.equal(h.document.activeElement, copy, `${protocol} Shift+Tab from #faultReload wraps to #faultCopy`);
  assert.ok(!h.focusLog.includes('faultPlay'), `${protocol}: #faultPlay is never focused by the trap`);
}

// UI.clearFault() releases the #fault focus trap and restores focus off document.body,
// and bindFaultActions() does not double-bind when the startup guard already bound the buttons.
{
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  try {
    const body = {
      id: 'body',
      isConnected: true,
      classList: { contains: () => false },
      contains(el) { return el === body; },
    };
    const makeEl = (id, { parent = null } = {}) => {
      const el = {
        id,
        hidden: id === 'fault',
        isConnected: true,
        tabIndex: 0,
        dataset: {},
        textContent: '',
        listeners: {},
        children: [],
        addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
        hasAttribute: () => true,
        setAttribute() {},
        matches: () => false,
        closest: () => null,
        checkVisibility() { return !this.hidden; },
        querySelectorAll() { return this.children; },
        contains(target) { return target === this || this.children.includes(target); },
        focus() { globalThis.document.activeElement = this; },
      };
      if (parent) parent.children.push(el);
      return el;
    };
    const faultEl = makeEl('fault');
    const faultReload = makeEl('faultReload', { parent: faultEl });
    const faultCopy = makeEl('faultCopy', { parent: faultEl });
    const faultTitle = makeEl('faultTitle', { parent: faultEl });
    const faultMessage = makeEl('faultMessage', { parent: faultEl });
    const faultDetail = makeEl('faultDetail', { parent: faultEl });
    const sceneEl = makeEl('scene');
    const byIdMap = {
      fault: faultEl,
      faultReload,
      faultCopy,
      faultTitle,
      faultMessage,
      faultDetail,
      scene: sceneEl,
    };

    // Simulate the inline guard already having bound #faultReload and #faultCopy.
    faultReload.addEventListener('click', () => {});
    faultCopy.addEventListener('click', () => {});

    globalThis.window = {
      __solistationFaultActionsBound: true,
      addEventListener() {},
      removeEventListener() {},
    };
    globalThis.document = {
      body,
      activeElement: body,
      getElementById: (id) => byIdMap[id] || null,
    };

    const { UI } = await import('../src/ui.js');
    const { showFaultOverlay } = await import('../src/bootUi.js');
    showFaultOverlay('The graphics device was lost', 'detail', 'msg');
    assert.equal(faultEl.hidden, false, 'showFaultOverlay displays #fault');
    assert.equal(globalThis.document.activeElement, faultReload, 'showFaultOverlay traps focus on #faultReload');
    assert.equal(faultReload.listeners.click.length, 1, 'bindFaultActions does not duplicate #faultReload listener');
    assert.equal(faultCopy.listeners.click.length, 1, 'bindFaultActions does not duplicate #faultCopy listener');

    // Simulate browser dropping focus to body when #fault is hidden before releaseFocus runs.
    Object.defineProperty(faultEl, 'hidden', {
      get() { return this._hidden; },
      set(v) {
        this._hidden = Boolean(v);
        if (this._hidden && faultEl.contains(globalThis.document.activeElement)) {
          globalThis.document.activeElement = body;
        }
      },
      configurable: true,
    });
    faultEl._hidden = false;

    UI.prototype.clearFault.call({
      $: (id) => byIdMap[id] || null,
      _mode: 'walk',
      _action: null,
      setMode() {},
      setAction() {},
    });
    assert.equal(faultEl.hidden, true, 'clearFault hides #fault');
    assert.equal('focusQuiet' in faultEl.dataset, false, 'clearFault clears dataset.focusQuiet via releaseFocus');
    assert.equal(globalThis.document.activeElement, sceneEl, 'clearFault restores focus off body to #scene');

    // Boot-level clearFaultOverlay() also hides #fault and releases focus trap when UI is null (title-first boot).
    const { clearFaultOverlay } = await import('../src/bootUi.js');
    showFaultOverlay('The graphics device was lost', 'detail', 'msg');
    assert.equal(faultEl.hidden, false, 'showFaultOverlay displays #fault again');
    assert.equal(globalThis.document.activeElement, faultReload, 'showFaultOverlay focuses #faultReload');
    clearFaultOverlay();
    assert.equal(faultEl.hidden, true, 'clearFaultOverlay hides #fault without UI instance');
    assert.equal('focusQuiet' in faultEl.dataset, false, 'clearFaultOverlay clears dataset.focusQuiet via releaseFocus');
    assert.equal(globalThis.document.activeElement, sceneEl, 'clearFaultOverlay restores focus off body to #scene');
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
}

// Static contracts for src/main.js recovery handlers.
const lastImport = main.lastIndexOf('\nimport ');
const removeAt = main.indexOf("window.removeEventListener('error', window.__solistationStartupGuard, true);");
assert.ok(removeAt > lastImport, 'main.js removes the guard after its imports');
assert.ok(main.slice(lastImport, removeAt).split('\n').slice(1).every((l) => l.trim() === '' || l.startsWith('//') || l.startsWith('import ')),
  'main.js removes the guard before any other statement');

const lostIdx = main.indexOf("canvas?.addEventListener('webglcontextlost'");
const restoredIdx = main.indexOf("canvas?.addEventListener('webglcontextrestored'");
const startupIdx = main.indexOf('function handleStartupFault(err)');
assert.ok(lostIdx > 0 && restoredIdx > lostIdx && startupIdx > restoredIdx, 'recovery handlers exist in expected order');

const lostBlock = main.slice(lostIdx, restoredIdx);
for (const call of ['controls?.resetInput()', 'ui?.releaseHeldTouch()', 'sound?.fadeWorld()']) {
  assert.ok(lostBlock.includes(call), `webglcontextlost invokes ${call}`);
}

const catchIdx = main.lastIndexOf('} catch (err) {', lostIdx);
const catchBlock = main.slice(catchIdx, lostIdx);
for (const call of ['controls?.resetInput()', 'ui?.releaseHeldTouch()', 'sound?.fadeWorld()']) {
  assert.ok(catchBlock.includes(call), `render-loop catch invokes ${call}`);
}

const restoredBlock = main.slice(restoredIdx, startupIdx);
assert.ok(restoredBlock.includes('sunShadow?.markDirty()'), 'webglcontextrestored marks sunShadow dirty');
assert.ok(restoredBlock.includes('clearFault();'), 'webglcontextrestored clears boot fault overlay even when ui is null');

const startupBlock = main.slice(startupIdx);
assert.ok(startupBlock.includes('hasWebGL2()'), 'handleStartupFault classifies WebGL errors using hasWebGL2()');
assert.match(startupBlock, /hardware acceleration/i, 'handleStartupFault provides hardware-acceleration guidance');
assert.match(main, /isWebGLInitError\s*=\s*true/, 'WebGLRenderer init errors are tagged for startup classification');

console.log('startupFault tests passed');
