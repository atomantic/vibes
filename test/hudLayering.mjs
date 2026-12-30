// Unit tests for semantic z-index tokens, #app scoping of world HUD effects,
// and unified visibility gating across menus, modals, Photo Mode, transitions, and faults.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerThreeLoader } from './helpers.mjs';

registerThreeLoader();

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const { KitHud } = await import('../src/kitHud.js');
const { UI } = await import('../src/ui.js');
const { showFaultOverlay } = await import('../src/bootUi.js');

// 1. Semantic z-index tokens in :root follow strict monotonic ordering.
{
  const rootMatch = css.match(/:root\s*\{([^}]*)\}/s);
  assert.ok(rootMatch, ':root block must exist in styles.css');
  const rootBody = rootMatch[1];

  const orderedTokens = [
    '--z-hud-base',
    '--z-hud-world',
    '--z-hud-interactive',
    '--z-photo',
    '--z-menu-title',
    '--z-loading',
    '--z-flight',
    '--z-menu-pause',
    '--z-modal',
    '--z-modal-hub',
    '--z-transition',
    '--z-fault',
  ];

  const values = {};
  for (const token of orderedTokens) {
    const m = rootBody.match(new RegExp(`${token}:\\s*(\\d+)\\s*;`));
    assert.ok(m, `:root must define numeric token ${token}`);
    values[token] = Number(m[1]);
  }

  for (let i = 1; i < orderedTokens.length; i++) {
    const prev = orderedTokens[i - 1];
    const curr = orderedTokens[i];
    assert.ok(
      values[prev] < values[curr],
      `z-index tokens must be strictly monotonic: ${prev} (${values[prev]}) < ${curr} (${values[curr]})`,
    );
  }

  // Verify selectors map to the expected semantic tokens.
  const selectorTokens = [
    ['.dmg-pop.world-pop', '--z-hud-world'],
    ['.encounter-hud', '--z-hud-world'],
    ['.tap-ring', '--z-hud-interactive'],
    ['.build-hud', '--z-hud-interactive'],
    ['.photo-capture', '--z-photo'],
    ['.title-screen', '--z-menu-title'],
    ['.loading', '--z-loading'],
    ['.flight', '--z-flight'],
    ['.pause-menu', '--z-menu-pause'],
    ['.codex-modal', '--z-modal'],
    ['.panel.cmd-hub', '--z-modal-hub'],
    ['.transition-overlay', '--z-transition'],
    ['.fault', '--z-fault'],
  ];

  for (const [selector, token] of selectorTokens) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`${escaped}\\s*\\{[^}]*z-index:\\s*var\\(${token}\\)\\s*;`, 's');
    assert.match(css, re, `${selector} must use z-index: var(${token})`);
  }
}

// 2. Photo mode, open panel/modal, fault, and title-open CSS suppression rules cover world HUD layers.
{
  for (const cls of ['.build-hud', '.encounter-hud', '.dmg-pop.world-pop', '.tap-ring']) {
    const escaped = cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(
      css,
      new RegExp(`body\\.photo-mode\\s+${escaped}[,\\s][^{]*\\{[^}]*opacity:\\s*0\\s*!important;[^}]*pointer-events:\\s*none\\s*!important;`, 's'),
      `body.photo-mode must suppress opacity and pointer-events on ${cls}`,
    );
    assert.match(
      css,
      new RegExp(`body\\.photo-mode\\s+:is\\([^)]*${escaped}[^)]*\\)\\s*\\{[^}]*visibility:\\s*hidden;`, 's'),
      `body.photo-mode must set visibility: hidden on ${cls}`,
    );
    assert.match(
      css,
      new RegExp(`body\\.title-open\\s+${escaped}[,\\s][^{]*\\{[^}]*opacity:\\s*0\\s*!important;[^}]*pointer-events:\\s*none\\s*!important;`, 's'),
      `body.title-open must suppress opacity and pointer-events on ${cls}`,
    );
    assert.match(
      css,
      new RegExp(`body:has\\(\\.fault:not\\(\\[hidden\\]\\)\\)\\s*:is\\([^)]*${escaped}[^)]*\\)\\s*\\{[^}]*display:\\s*none;`, 's'),
      `fault CSS rule must hide ${cls}`,
    );
  }

  for (const cls of ['.build-hud', '.encounter-hud']) {
    const escaped = cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(
      css,
      new RegExp(`\\.panel:not\\(\\[hidden\\]\\)\\s*~\\s*${escaped}[,\\s][^{]*\\{[^}]*visibility:\\s*hidden;`, 's'),
      `open .panel rule must hide ${cls}`,
    );
    assert.match(
      css,
      new RegExp(`\\.codex-modal:not\\(\\[hidden\\]\\)\\s*~\\s*${escaped}[,\\s][^{]*\\{[^}]*visibility:\\s*hidden;`, 's'),
      `open .codex-modal rule must hide ${cls}`,
    );
  }

  // Mobile responsive breakpoint for .build-hud remains intact.
  const compactMedia = css.match(/@media\s*\(max-width:\s*900px\)\s*and\s*\(max-height:\s*460px\)\s*and\s*\(orientation:\s*landscape\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(compactMedia, 'mobile landscape @media block must exist');
  assert.match(
    compactMedia[1],
    /\.build-hud\s*\{/,
    'mobile landscape .build-hud breakpoint must remain intact',
  );
}

// 3. KitHud.damagePop appends .dmg-pop.world-pop inside #app instead of document.body.
{
  const appChildren = [];
  const bodyChildren = [];
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevSetTimeout = globalThis.setTimeout;
  const appEl = { append(el) { appChildren.push(el); } };
  const bodyEl = { append(el) { bodyChildren.push(el); } };

  globalThis.window = { innerWidth: 1280, innerHeight: 720 };
  globalThis.document = {
    body: bodyEl,
    getElementById: (id) => (id === 'app' ? appEl : null),
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      className: '',
      style: {},
      textContent: '',
      remove() {},
    }),
  };
  globalThis.setTimeout = () => 0;

  try {
    const hud = Object.assign(Object.create(KitHud.prototype), {
      dmgPops: { children: [], append() {} },
      volley: new Map(),
    });
    const worldPos = {
      clone() {
        return { project() { return { x: 0, y: 0, z: 0.2 }; } };
      },
    };
    hud.damagePop(42, { crit: true, worldPos, camera: {} });
    assert.equal(appChildren.length, 1, 'world damagePop must append into #app');
    assert.equal(bodyChildren.length, 0, 'world damagePop must not append directly to document.body');
    assert.match(appChildren[0].className, /\bdmg-pop world-pop\b/);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.setTimeout = prevSetTimeout;
  }
}

// 4. UI.tapRing appends .tap-ring inside #app instead of document.body.
{
  const appChildren = [];
  const bodyChildren = [];
  const prevDocument = globalThis.document;
  const appEl = {
    appendChild(el) {
      appChildren.push(el);
      return el;
    },
  };
  const bodyEl = {
    appendChild(el) {
      bodyChildren.push(el);
      return el;
    },
  };

  globalThis.document = {
    body: bodyEl,
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      className: '',
      style: {},
      offsetWidth: 64,
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); },
      },
    }),
  };

  try {
    const ui = Object.assign(Object.create(UI.prototype), {
      $: (id) => (id === 'app' ? appEl : null),
    });
    ui.tapRing(120, 240);
    assert.equal(appChildren.length, 1, 'tapRing must append into #app');
    assert.equal(bodyChildren.length, 0, 'tapRing must not append directly to document.body');
    assert.equal(appChildren[0].className, 'tap-ring');
    assert.equal(appChildren[0].classList.contains('on'), true);
  } finally {
    globalThis.document = prevDocument;
  }
}

// 5. showFaultOverlay hides #buildHud and #encounterHud along with touch controls.
{
  const nodes = {};
  const makeNode = (id) => (nodes[id] ??= {
    id,
    hidden: id === 'fault',
    textContent: '',
    listeners: {},
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
    focus() {},
    contains: () => false,
    querySelectorAll: () => [],
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  globalThis.window = { __solistationFaultActionsBound: true };
  globalThis.document = {
    activeElement: null,
    pointerLockElement: null,
    getElementById: makeNode,
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    makeNode('buildHud').hidden = false;
    makeNode('encounterHud').hidden = false;
    showFaultOverlay('Test Fault', 'stack trace', 'Reload to recover.');
    assert.equal(nodes.buildHud.hidden, true, 'showFaultOverlay must hide #buildHud');
    assert.equal(nodes.encounterHud.hidden, true, 'showFaultOverlay must hide #encounterHud');
    assert.equal(nodes.fault.hidden, false, 'showFaultOverlay must show #fault');
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
}

// 6. src/main.js gates syncBuildHud on isWorldHudSuppressed() and invokes it on transitions.
{
  assert.match(
    mainSrc,
    /function isWorldHudSuppressed\(\)\s*\{[\s\S]*?faulted[\s\S]*?fade[\s\S]*?menu\?\.open[\s\S]*?ui\?\.hasOpenModal\?\.\(\)[\s\S]*?ui\?\.photoMode[\s\S]*?\}/,
    'isWorldHudSuppressed must cover faulted, fade, menu?.open, ui?.hasOpenModal?.(), and ui?.photoMode',
  );
  assert.match(
    mainSrc,
    /function syncBuildHud\(\)\s*\{[\s\S]*?if\s*\(!buildMode\?\.active\s*\|\|\s*isWorldHudSuppressed\(\)\)\s*\{\s*hud\.hidden\s*=\s*true;\s*return;\s*\}/,
    'syncBuildHud must gate visibility on isWorldHudSuppressed()',
  );
  assert.match(mainSrc, /onPhotoMode:\s*\(\)\s*=>\s*syncBuildHud\(\)/, 'main.js must wire onPhotoMode to syncBuildHud');
  assert.match(mainSrc, /onModalChange:\s*\(open\)\s*=>\s*\{[\s\S]*?syncBuildHud\(\);[\s\S]*?\},/, 'onModalChange must call syncBuildHud');
  assert.match(mainSrc, /onChange:\s*\(\)\s*=>\s*\{\s*ui\?\._notifyModal\(\);\s*syncBuildHud\(\);\s*\}/, 'Menu onChange must call syncBuildHud');
}

console.log('hudLayering OK');
