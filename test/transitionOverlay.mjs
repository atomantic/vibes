// Pure-Node unit tests for persistent transition overlay and async busy UI states.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerThreeLoader, mockLocalStorage } from './helpers.mjs';

registerThreeLoader();
mockLocalStorage();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
const css = readFileSync(resolve(ROOT, 'styles.css'), 'utf8');
const mainSrc = readFileSync(resolve(ROOT, 'src/main.js'), 'utf8');

const { UI } = await import('../src/ui.js');
const { Menu } = await import('../src/menu.js');
const { PackView, packPage } = await import('../src/packView.js');
const { Codex } = await import('../src/codex.js');
const { Pack } = await import('../src/inventory.js');

class MockEl {
  constructor(id = '') {
    this.id = id;
    this.hidden = false;
    this.disabled = false;
    this.textContent = '';
    this.innerHTML = '';
    this.dataset = {};
    this.attrs = {};
    this.isConnected = true;
    this.classList = {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      contains(c) { return this._set.has(c); },
      toggle(c, on) { if (on) this._set.add(c); else this._set.delete(c); },
    };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  remove() { this.isConnected = false; }
  closest() { return null; }
}

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};

// 1. Markup and CSS requirements for persistent transition overlay and reduced-motion.
{
  const overlayMatch = html.match(/<div\b[^>]*id="transitionOverlay"[^>]*>/);
  assert.ok(overlayMatch, 'index.html contains #transitionOverlay');
  assert.match(overlayMatch[0], /role="status"/, '#transitionOverlay has role="status"');
  assert.match(overlayMatch[0], /aria-live="polite"/, '#transitionOverlay has aria-live="polite"');
  assert.match(overlayMatch[0], /\bhidden\b/, '#transitionOverlay starts hidden');
  assert.match(html, /id="transitionLabel"/, 'index.html contains #transitionLabel');
  assert.match(html, /id="transitionSub"/, 'index.html contains #transitionSub');
  assert.match(css, /\.transition-overlay\b/, 'styles.css styles .transition-overlay');
  assert.match(css, /body\.title-open\s+#app\s*>\s*:not\([^)]*#transitionOverlay[^)]*\)/, 'styles.css keeps #transitionOverlay visible when title-open is active');
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.transition-spinner\s*\{[^}]*animation:\s*none/, 'styles.css disables transition spinner animation under prefers-reduced-motion');
}

// 2. UI transition overlay lifecycle stays independent of #loading removal.
{
  const loading = new MockEl('loading');
  const overlay = new MockEl('transitionOverlay');
  overlay.hidden = true;
  const label = new MockEl('transitionLabel');
  const sub = new MockEl('transitionSub');
  sub.hidden = true;

  const ui = Object.assign(Object.create(UI.prototype), {
    loading,
    transitionOverlay: overlay,
    transitionLabel: label,
    transitionSub: sub,
  });

  ui.finishLoading();
  assert.equal(loading.classList.contains('done'), true, 'finishLoading marks #loading done');
  assert.equal(overlay.isConnected, true, '#transitionOverlay remains in DOM after finishLoading');

  ui.showTransition('Transiting to Shearwater…');
  assert.equal(overlay.hidden, false, 'showTransition reveals #transitionOverlay');
  assert.equal(label.textContent, 'Transiting to Shearwater…');
  assert.equal(sub.hidden, true, 'sub-message stays hidden until slow-load text is provided');

  ui.showTransition('Transiting to Shearwater…', 'Still loading — slow connection detected. Please wait…');
  assert.equal(sub.hidden, false, 'slow-load sub-message is revealed');
  assert.match(sub.textContent, /Still loading/);

  ui.hideTransition();
  assert.equal(overlay.hidden, true, 'hideTransition hides #transitionOverlay');
  assert.equal(sub.hidden, true, 'hideTransition hides #transitionSub');
  assert.equal(sub.textContent, '');
}

// 3. UI galaxy warp busy state disables #galWarpBtn, updates label, and restores cleanly.
{
  const warpBtn = new MockEl('galWarpBtn');
  warpBtn.textContent = '⚡ HYPER-WARP TO VELA';
  const ui = Object.assign(Object.create(UI.prototype), {
    _galaxyWarpBusy: false,
    $: (id) => (id === 'galWarpBtn' ? warpBtn : null),
  });

  ui.setGalaxyWarpBusy(true);
  assert.equal(warpBtn.disabled, true);
  assert.equal(warpBtn.getAttribute('aria-busy'), 'true');
  assert.equal(warpBtn.textContent, 'LOADING ORBITAL SYSTEMS…');

  // Even if the panel was closed (btn detached or hidden), clearing busy restores it.
  ui.setGalaxyWarpBusy(false);
  assert.equal(warpBtn.disabled, false);
  assert.equal(warpBtn.getAttribute('aria-busy'), null);
  assert.equal(warpBtn.textContent, '⚡ HYPER-WARP TO VELA');
}

// 4. Menu launch busy state disables title controls with aria-busy and restores them.
{
  const continueBtn = new MockEl('titleContinue');
  const newBtn = new MockEl('titleNew');
  const operationBtn = new MockEl('titleOperation');
  const replayBtn = new MockEl('titleReplay');
  const skyRunBtn = new MockEl('titleRun');
  const titleStatus = new MockEl('titleStatus');
  titleStatus.textContent = 'Chapter 1 · Wake';

  const menu = Object.assign(Object.create(Menu.prototype), {
    continueBtn,
    newBtn,
    operationBtn,
    replayBtn,
    skyRunBtn,
    titleStatus,
    _launchBusy: false,
    _savedTitleStatus: null,
  });

  menu.setLaunchBusy(true);
  for (const btn of [continueBtn, newBtn, operationBtn, replayBtn, skyRunBtn]) {
    assert.equal(btn.disabled, true, `${btn.id} disabled while launching`);
    assert.equal(btn.getAttribute('aria-busy'), 'true', `${btn.id} exposes aria-busy="true"`);
  }
  assert.equal(titleStatus.textContent, 'Loading expedition…');

  menu.setLaunchBusy(false);
  for (const btn of [continueBtn, newBtn, operationBtn, replayBtn, skyRunBtn]) {
    assert.equal(btn.disabled, false, `${btn.id} re-enabled after launch settles`);
    assert.equal(btn.getAttribute('aria-busy'), null, `${btn.id} clears aria-busy`);
  }
  assert.equal(titleStatus.textContent, 'Chapter 1 · Wake', 'title status text restored');

  menu.setLaunchBusy(true, 'Loading Sky Run…');
  for (const btn of [continueBtn, newBtn, operationBtn, replayBtn, skyRunBtn]) {
    assert.equal(btn.disabled, true, `${btn.id} disabled while launching Sky Run`);
    assert.equal(btn.getAttribute('aria-busy'), 'true', `${btn.id} exposes aria-busy="true" while launching Sky Run`);
  }
  assert.equal(titleStatus.textContent, 'Loading Sky Run…');

  menu.setLaunchBusy(false);
  assert.equal(titleStatus.textContent, 'Chapter 1 · Wake', 'title status text restored after Sky Run busy clears');

  menu._syncLaunchButtons(true);
  for (const btn of [continueBtn, newBtn, operationBtn, replayBtn]) {
    assert.equal(btn.disabled, true, `${btn.id} disabled when writeLocked`);
    assert.equal(btn.getAttribute('aria-disabled'), 'true');
  }
  assert.equal(skyRunBtn.disabled, false, 'titleRun stays enabled when only writeLocked is active');
  assert.equal(skyRunBtn.getAttribute('aria-disabled'), null);
}

// 5. PackView deploy button marks busy/disabled, deduplicates clicks, and restores on resolve/reject/close.
{
  const pack = new Pack(new Codex({ persist: false }));
  pack.add('ferrite', 30);
  pack.add('quartz', 30);
  const busyHtml = packPage(pack, 'tech', null, { deploying: 'beacon' });
  assert.match(busyHtml, /data-deploy="beacon"[^>]*aria-busy="true"[^>]*disabled>Deploying…<\/button>/, 'packPage renders busy state for deploying Field Tech button');

  const modal = new MockEl('packModal');
  const body = new MockEl('packBody');
  body.closest = () => modal;
  let drawCount = 0;
  let deployCalls = 0;
  const gate = deferred();

  const view = Object.assign(Object.create(PackView.prototype), {
    body,
    pack,
    tab: 'tech',
    deploying: null,
    notice: null,
    confirmReplace: null,
    on: {
      deploy: () => {
        deployCalls++;
        return gate.promise;
      },
    },
    draw: () => { drawCount++; },
  });

  const btn = new MockEl();
  btn.dataset = { deploy: 'beacon' };
  btn.textContent = 'Deploy';
  btn.setAttribute('aria-label', 'Deploy · Waypoint Beacon');

  view.activate(btn);
  assert.equal(deployCalls, 1);
  assert.equal(view.deploying, 'beacon');
  assert.equal(btn.disabled, true);
  assert.equal(btn.getAttribute('aria-busy'), 'true');
  assert.equal(btn.textContent, 'Deploying…');

  // Repeated click while pending is ignored.
  view.activate(btn);
  assert.equal(deployCalls, 1, 'duplicate Field Tech click ignored while pending');

  // Closing the modal mid-load still clears deploying and restores button state on settle.
  modal.hidden = true;
  gate.resolve();
  await gate.promise;
  await Promise.resolve();
  assert.equal(view.deploying, null, 'deploying state cleared after resolve');
  assert.equal(btn.disabled, false);
  assert.equal(btn.getAttribute('aria-busy'), null);
  assert.equal(btn.textContent, 'Deploy');
  assert.equal(drawCount, 0, 'closed modal is not redrawn unnecessarily');

  // Actual rejecting promise while modal is open: consumes rejection (no unhandledRejection),
  // clears busy/disabled state, records actionable error, notifies host, and redraws.
  modal.hidden = false;
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const failGate = deferred();
    const deployErrors = [];
    view.notice = null;
    view.on.deploy = () => failGate.promise;
    view.on.deployError = (err) => deployErrors.push(err);

    const tracked = view.activate(btn);
    assert.ok(tracked && typeof tracked.then === 'function', 'activate returns tracked promise');
    assert.equal(view.deploying, 'beacon');
    failGate.reject(new Error('load failed'));
    await tracked;
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(unhandled.length, 0, 'rejecting deploy promise must not emit unhandledRejection');
    assert.equal(view.deploying, null, 'deploying cleared after rejection');
    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute('aria-busy'), null);
    assert.equal(btn.textContent, 'Deploy');
    assert.equal(drawCount, 1, 'open modal redraws after failure');
    assert.equal(deployErrors.length, 1, 'on.deployError invoked on rejection');
    assert.equal(view.notice?.tone, 'error', 'actionable error tone recorded on Pack notice');
    assert.match(view.notice?.text ?? '', /Could not deploy field tech/, 'actionable error recorded');
    const errHtml = packPage(pack, 'tech', null, { notice: view.notice });
    assert.match(errHtml, /role="alert"><p>Could not deploy field tech\. Try again\.<\/p><\/div>/, 'packPage renders actionable role="alert" deploy error');

    // Immediate unawaited Promise.reject (matching DOM click handler + ActionLock sync-throw release)
    // is consumed cleanly without emitting unhandledRejection.
    view.on.deploy = () => Promise.reject(new Error('isolated reject'));
    view.activate(btn);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(unhandled.length, 0, 'unawaited isolated Promise.reject must not emit unhandledRejection');
    assert.equal(view.deploying, null);
    assert.equal(btn.disabled, false);
    assert.equal(deployErrors.length, 2);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
}

// 6. Verify src/main.js wires ActionLock, tracked-action consumption, stale delayed deploy guards, and transition overlay.
{
  assert.match(mainSrc, /new ActionLock\(\)/, 'main.js creates shared ActionLock');
  assert.match(mainSrc, /TRANSITION_SLOW_LOAD_SEC\s*=\s*8/, 'main.js defines 8s slow-load threshold');
  assert.match(mainSrc, /actionLock\.run\('expedition:launch'/, 'startExpedition/startOperation use expedition:launch lock');
  assert.match(mainSrc, /actionLock\.run\('galaxy:warp'/, 'engageGalaxyJump uses galaxy:warp lock');
  assert.match(mainSrc, /const isStaleExpeditionAction\s*=\s*\(startGen\)\s*=>[\s\S]*?expeditionGen\s*!==\s*startGen/, 'main.js defines shared expeditionGen stale-action guard');
  assert.match(mainSrc, /function beginEva\(\)[\s\S]*?const startGen = expeditionGen;[\s\S]*?isStaleExpeditionAction\(startGen\)/, 'delayed beginEva guards against stale expedition generation');
  assert.match(mainSrc, /function engageGalaxyJump\(sel\)[\s\S]*?const startGen = expeditionGen;[\s\S]*?isStaleExpeditionAction\(startGen\)/, 'delayed engageGalaxyJump guards against stale expedition generation');
  assert.match(mainSrc, /actionLock\.run\('transit:orbital'[\s\S]*?isStaleExpeditionAction\(startGen\)/, 'delayed same-realm orbital transit guards against stale expedition generation');
  assert.match(mainSrc, /actionLock\.run\('kit:deploy'/, 'kitHud.deploy uses kit:deploy lock');
  assert.doesNotMatch(mainSrc, /actionLock\.isLocked\('kit:deploy'\)\s*\?\s*task\s*:\s*undefined/, 'kitHud.deploy always returns/consumes tracked task even after lock release');
  assert.match(mainSrc, /const runDeploy = \(bb\) => \{\s*if \(!bb \|\| isStaleExpeditionAction\(startGen\) \|\| fade\) return;/, 'delayed kitHud.deploy guards against stale expedition generation');
  assert.match(mainSrc, /controls\.mode\s*!==\s*'walk'/, 'kitHud.deploy enforces walk-mode guard before and after async load');
  assert.match(mainSrc, /deepSpace\?\.active/, 'kitHud.deploy enforces surface guard against deep space');
  assert.match(mainSrc, /actionLock\.run\('eva:enter'/, 'beginEva uses eva:enter lock');
  assert.match(mainSrc, /actionLock\.run\('transit:orbital'/, 'goTo same-realm orbitalReady uses transit:orbital lock');
  assert.match(mainSrc, /ui\?\.showTransition\?\.\(fade\.label\)/, 'stepSimulation shows transition overlay when fade waits on ready');
  assert.match(mainSrc, /ui\?\.hideTransition\?\.\(\)/, 'fade clears transition overlay on ready/error/complete');
}

console.log('transitionOverlay: persistent overlay, busy states, and lock wiring passed');
