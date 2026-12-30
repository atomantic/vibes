#!/usr/bin/env node
// Zero-dependency automated speedrun test runner using headless Chrome + CDP.
// Usage:
//   npm test                                    # unit tests + all E2E suites
//   npm run test:e2e -- --suite speedrun        # run a single E2E suite
//   npm run test:e2e -- --suite skyrun,startup-fault
//   node test/speedrun.mjs --headed             # visible Chrome window (watch it live!)
//   node test/speedrun.mjs --audio              # unmute (tests are silent by default)
//   CHROME_PATH=/path/to/chrome npm test
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHandler } from '../serve-handler.js';
import { runLifecycle } from './lifecycleE2E.mjs';
import { runSkyRunE2E } from './skyRunE2E.mjs';
import { runStartupFaultE2E } from './startupFaultE2E.mjs';
import { runTouch } from './touchE2E.mjs';
import {
  buildDiagnosticsReport,
  captureFailureScreenshot,
  DEFAULT_FAILURE_SCREENSHOT_MS,
  emitGitHubDiagnostics,
  formatSuiteLabel,
  parseSuiteSelection,
  requireSuiteChecks,
  runRequiredDownstreamSuites,
  writeDiagnosticsJson,
} from './speedrunDiagnostics.helper.mjs';

const ROOT = resolve(process.cwd());
let SUITE_SELECTION;
try {
  SUITE_SELECTION = parseSuiteSelection(process.argv.slice(2), process.env);
} catch (err) {
  console.error(err?.message || String(err));
  process.exit(1);
}
const SELECTED_SUITES = new Set(SUITE_SELECTION.suites);
const SHARD = (process.env.E2E_SHARD || '').trim() || null;
const SUITE_LABEL = formatSuiteLabel({ shard: SHARD, suite: SUITE_SELECTION.suiteArg });
const HEADED = process.argv.includes('--headed');
const WATCH = HEADED || process.argv.includes('--watch');
// Tests run silently; pass --audio to hear the game (e.g. with --headed).
const AUDIO = process.argv.includes('--audio');
const ssIdx = process.argv.indexOf('--screenshots');
const SCREENSHOT_DIR = ssIdx >= 0 ? resolve(process.argv[ssIdx + 1] || 'screenshots') : null;
const rawDiagnosticsDir = (process.env.SPEEDRUN_DIAGNOSTICS_DIR || '').trim();
const DIAGNOSTICS_DIR = rawDiagnosticsDir ? resolve(rawDiagnosticsDir) : null;
const TIMEOUT_MS = Number(process.env.SPEEDRUN_TIMEOUT_MS) || 180000;
const FAILURE_SCREENSHOT_MS = Number(process.env.SPEEDRUN_FAILURE_SCREENSHOT_MS) || DEFAULT_FAILURE_SCREENSHOT_MS;
const CODEX_KEY = 'solistation-codex-v1';
const BASE_KEY = 'solistation-base-v1';
const SEEDED_STORAGE = {
  codex: JSON.stringify({ expedition: 'issue-341-preserved', zones: ['bay', 'outdoors'], milestones: ['relay'] }),
  base: JSON.stringify([{ kind: 'beacon', x: 3.25, z: -4.5 }]),
};

function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const p of candidates) if (existsSync(p)) return p;
  throw new Error('Could not find Chrome/Chromium. Set CHROME_PATH=/path/to/chrome and re-run.');
}

function startServer() {
  // Every 403/404/500 served during the run, so a missing stylesheet, icon or manifest fails the test.
  const httpErrors = [];
  const srv = http.createServer(createHandler(ROOT, {
    onError: (status, path) => httpErrors.push(`${status} ${path}`),
  }));
  return new Promise((res, rej) => {
    srv.once('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      srv.removeListener('error', rej);
      res({ srv, port: srv.address().port, httpErrors });
    });
  });
}

function connectCDP(wsUrl) {
  return new Promise((resolveConn, rejectConn) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 0;
    const pending = new Map();
    const listeners = new Map();
    let opened = false;
    // Reject every in-flight command so a dead socket fails fast instead of hanging.
    const failPending = (reason) => {
      const err = new Error(reason);
      for (const { rej } of pending.values()) rej(err);
      pending.clear();
    };

    ws.addEventListener('open', () => {
      opened = true;
      resolveConn({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            if (ws.readyState !== WebSocket.OPEN) return rej(new Error(`CDP connection is closed (${method})`));
            const id = ++nextId;
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        on(event, fn) {
          if (!listeners.has(event)) listeners.set(event, []);
          listeners.get(event).push(fn);
        },
        close() {
          try { ws.close(); } catch { /* ignore */ }
        },
      });
    });
    ws.addEventListener('error', (err) => {
      if (!opened) rejectConn(err);
      else failPending('CDP WebSocket error');
    });
    ws.addEventListener('close', () => {
      if (!opened) rejectConn(new Error('CDP WebSocket closed before opening'));
      failPending('CDP WebSocket closed (Chrome crashed or the page target went away)');
    });
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      } else if (msg.method && listeners.has(msg.method)) {
        for (const fn of listeners.get(msg.method)) fn(msg.params);
      }
    });
  });
}

async function main() {
  const runStart = Date.now();
  const chromeBin = findChrome();
  const { srv, port, httpErrors } = await startServer();
  const profileDir = mkdtempSync(join(tmpdir(), 'solistation-speedrun-'));
  // Headless runs render in software, so draw a quarter of the pixels without MSAA;
  // the checks are about simulation and layout, not image quality.
  const url = `http://127.0.0.1:${port}/?debug=1&autoquality=0${HEADED ? '' : '&nomsaa=1&renderscale=0.5'}`;

  const args = [
    ...(HEADED ? ['--window-size=1280,800'] : ['--headless=new', '--window-size=1280,800']),
    '--remote-debugging-port=0',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required',
    ...(AUDIO ? [] : ['--mute-audio']),
    '--no-first-run',
    // Prevent macOS/headless occlusion from marking the page hidden and pausing rAF.
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    // Keep the throwaway profile tiny: no component/model downloads or telemetry.
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-sync',
    '--metrics-recording-only',
    '--no-pings',
    '--disable-domain-reliability',
    '--no-default-browser-check',
    // Chrome's sandbox cannot start as root or on most CI runners.
    ...(process.env.CI || process.env.SPEEDRUN_NO_SANDBOX || process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    `--user-data-dir=${profileDir}`,
    // Open a blank page and navigate once CDP listeners are attached, so early boot errors are seen.
    'about:blank',
  ];

  const chrome = spawn(chromeBin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const chromeExited = new Promise((res) => chrome.once('exit', res));
  let cdp = null;
  let phase = 'startup';
  const pageErrors = [];
  let report = { ok: true, checks: [], total: 0, passed: 0, failed: 0, elapsedMs: 0 };
  let skyChecks = [];
  // Bounded stderr tail kept for diagnostics once the DevTools banner has been seen.
  let stderrTail = '';
  chrome.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk).slice(-4000); });
  let chromeGone = false;
  // Fails fast when Chrome dies mid-run; the noop catch avoids an unhandled rejection after cleanup.
  const chromeDied = chromeExited.then((code) => {
    if (chromeGone) return new Promise(() => {});
    throw new Error(`Chrome exited unexpectedly (code ${code}).\n${stderrTail}`);
  });
  chromeDied.catch(() => {});
  const guard = (p) => Promise.race([p, chromeDied]);

  let cleanupPromise = null;
  const cleanup = () => (cleanupPromise ??= doCleanup());
  const onSignal = (sig, code) => {
    cleanup().finally(() => process.exit(code));
  };
  const onSigint = () => onSignal('SIGINT', 130);
  const onSigterm = () => onSignal('SIGTERM', 143);
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);

  const doCleanup = async () => {
    chromeGone = true;
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigterm);
    if (cdp) {
      // A quit through DevTools lets Chrome remove its own temp folder; SIGTERM on macOS leaves it behind.
      let quitTimer;
      await Promise.race([
        cdp.send('Browser.close').catch(() => {}).then(() => chromeExited),
        new Promise((r) => { quitTimer = setTimeout(r, 2000); }),
      ]);
      clearTimeout(quitTimer);
      cdp.close();
    }
    if (chrome.exitCode === null) {
      chrome.kill('SIGTERM');
      await Promise.race([chromeExited, new Promise((r) => setTimeout(r, 2000))]);
      if (chrome.exitCode === null) {
        chrome.kill('SIGKILL');
        await Promise.race([chromeExited, new Promise((r) => setTimeout(r, 1000))]);
      }
    }
    srv.close();
    try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* ignore */ }
  };

  const recordFailureDiagnostics = async ({ reason, error = null }) => {
    const { screenshot, screenshotError } = await captureFailureScreenshot({
      cdp,
      chrome,
      chromeExited,
      diagnosticsDir: DIAGNOSTICS_DIR,
      timeoutMs: FAILURE_SCREENSHOT_MS,
    });
    if (screenshotError && DIAGNOSTICS_DIR) {
      console.warn(`Warning: failure screenshot skipped (${screenshotError})`);
    }
    const payload = buildDiagnosticsReport({
      reason,
      phase,
      suite: SUITE_SELECTION.suiteArg,
      shard: SHARD,
      error,
      report,
      skyChecks,
      pageErrors,
      httpErrors,
      stderrTail,
      elapsedMs: Date.now() - runStart,
      screenshot,
      screenshotError,
    });
    const jsonPath = writeDiagnosticsJson(DIAGNOSTICS_DIR, payload);
    if (jsonPath) {
      console.error(`Saved failure diagnostics to ${DIAGNOSTICS_DIR}`);
    }
    emitGitHubDiagnostics(payload);
  };

  try {
    const devToolsWs = await new Promise((res, rej) => {
      let buf = '';
      const START_MS = Number(process.env.SPEEDRUN_START_MS) || 30000;
      const timer = setTimeout(() => rej(new Error(`Chrome DevTools did not start within ${Math.round(START_MS / 1000)}s.\n${buf}`)), START_MS);
      chrome.stderr.on('data', (chunk) => {
        buf += chunk;
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) { clearTimeout(timer); res(m[1]); }
      });
      chrome.once('exit', (code) => {
        clearTimeout(timer);
        rej(new Error(`Chrome exited early (${code}).\n${buf}`));
      });
    });

    const dbgPort = new URL(devToolsWs).port;
    let pageTarget = null;
    for (let i = 0; i < 30 && !pageTarget; i++) {
      try {
        const resp = await guard(fetch(`http://127.0.0.1:${dbgPort}/json/list`));
        if (resp.ok) {
          const list = await resp.json();
          pageTarget = list.find((t) => t.type === 'page' && t.url.startsWith('about:blank'));
        }
      } catch (err) {
        if (/Chrome exited/.test(err?.message)) throw err;
        // Transient DevTools startup error: retry within the attempt budget.
      }
      if (!pageTarget) await new Promise((r) => setTimeout(r, 100));
    }
    if (!pageTarget) throw new Error('Could not find the blank Chrome page target');

    cdp = await guard(connectCDP(pageTarget.webSocketDebuggerUrl));
    if (SCREENSHOT_DIR) mkdirSync(SCREENSHOT_DIR, { recursive: true });

    // Listeners attach before the domains are enabled: enabling Runtime and Log
    // replays events that already happened.
    cdp.on('Runtime.exceptionThrown', (params) => {
      const ex = params.exceptionDetails;
      pageErrors.push(ex.exception?.description || ex.text || 'Uncaught exception');
    });
    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        const text = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        pageErrors.push(`console.error: ${text}`);
      }
    });
    // Failed resource loads, WebGL and security errors arrive here, not as console calls.
    cdp.on('Log.entryAdded', (params) => {
      const entry = params.entry;
      if (entry?.level === 'error') {
        pageErrors.push(`log: ${entry.text}${entry.url ? ` (${entry.url})` : ''}`);
      }
    });
    await cdp.send('Page.enable');
    // A connected pad can steer the scripted player even in headless Chrome.
    // Frontier supplies its own pad on navigator and deletes it after the test.
    if (!HEADED) await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: "Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, writable: true, value: () => [] });",
    });
    await cdp.send('Page.bringToFront');
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');

    const LOAD_MS = Number(process.env.SPEEDRUN_LOAD_MS) || 120000;
    const recordCheck = (c) => {
      report.checks.push(c);
      report.total++;
      if (c.ok) report.passed++;
      else { report.failed++; report.ok = false; }
    };

    const SPEEDRUN_SHARDS = [
      { suite: 'speedrun-world', shard: 'world', postRunChecks: true },
      { suite: 'speedrun-surface', shard: 'surface', postRunChecks: false },
      { suite: 'speedrun-campaign', shard: 'campaign', postRunChecks: false },
    ];
    let ranSpeedrunShard = false;

    for (const { suite: speedrunSuite, shard: speedrunShard, postRunChecks } of SPEEDRUN_SHARDS) {
      if (!SELECTED_SUITES.has(speedrunSuite)) continue;
      ranSpeedrunShard = true;

      // Page.navigate reports failures in errorText rather than rejecting.
      phase = `load:${speedrunSuite}`;
      const nav = await cdp.send('Page.navigate', { url });
      if (nav.errorText) throw new Error(`Navigation to Vibes failed: ${nav.errorText}`);

      // Wait for Vibes scene & debug hooks to finish loading. The budget is
      // generous because software-rendered headless runs can spend tens of seconds
      // loading the world (and RAF-starved machines can spend longer), but a hard
      // budget is still better than hanging forever.
      const loadStart = Date.now();
      let ready = false;
      while (Date.now() - loadStart < LOAD_MS) {
        const res = await guard(cdp.send('Runtime.evaluate', {
          expression: 'Boolean(window.__lilac && typeof window.__lilac.runSpeedrun === "function")',
          returnByValue: true,
        }));
        if (res.result?.value) { ready = true; break; }
        if (pageErrors.length) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      if (!ready) {
        throw new Error(`Vibes failed to initialize within ${Math.round((Date.now() - loadStart) / 1000)}s.${pageErrors.length ? `\n${pageErrors.join('\n')}` : ''}`);
      }

      if (postRunChecks) {
        // Give the existing debug run realistic saved records to protect, without
        // adding another full expedition run to the test.
        await guard(cdp.send('Runtime.evaluate', {
          expression: `localStorage.setItem(${JSON.stringify(CODEX_KEY)}, ${JSON.stringify(SEEDED_STORAGE.codex)});
            localStorage.setItem(${JSON.stringify(BASE_KEY)}, ${JSON.stringify(SEEDED_STORAGE.base)}); true`,
          returnByValue: true,
        }));
      }

      // Run the in-world speedrun shard
      phase = speedrunSuite;
      const evalPromise = cdp.send('Runtime.evaluate', {
        expression: `window.__lilac.runSpeedrun({ fast: ${!WATCH}, overlay: ${HEADED}, shard: ${JSON.stringify(speedrunShard)} })`,
        awaitPromise: true,
        returnByValue: true,
      });
      let timeoutTimer;
      const timeoutPromise = new Promise((_, rej) => {
        timeoutTimer = setTimeout(() => rej(new Error(`Speedrun (${speedrunSuite}) timed out after ${TIMEOUT_MS}ms`)), TIMEOUT_MS);
      });
      evalPromise.catch(() => {});
      timeoutPromise.catch(() => {});
      let evalRes;
      try {
        evalRes = await guard(Promise.race([evalPromise, timeoutPromise]));
      } finally {
        clearTimeout(timeoutTimer);
      }
      const shardReport = evalRes.result?.value;
      if (!shardReport) throw new Error(`Speedrun (${speedrunSuite}) did not return a valid report: ${JSON.stringify(evalRes)}`);
      requireSuiteChecks(speedrunSuite, shardReport.checks);
      const actualPassed = shardReport.checks.filter((c) => c.ok).length;
      if (shardReport.total !== shardReport.checks.length || shardReport.passed !== actualPassed ||
          shardReport.failed !== shardReport.total - actualPassed || shardReport.ok !== (shardReport.failed === 0)) {
        throw new Error(`Speedrun (${speedrunSuite}) returned inconsistent check counts`);
      }
      for (const c of shardReport.checks) recordCheck(c);
      report.elapsedMs += shardReport.elapsedMs || 0;

      if (!postRunChecks) {
        await guard(cdp.send('Runtime.evaluate', {
          expression: 'localStorage.clear(); true',
          returnByValue: true,
        }));
        continue;
      }

      const afterRun = await guard(cdp.send('Runtime.evaluate', {
        expression: `(() => {
          window.__lilac.codex.recordStarCatch();
          const deployed = window.__lilac.baseBuild.deploy('beacon', { x: 7, z: -8 });
          return JSON.stringify({
            records: [localStorage.getItem(${JSON.stringify(CODEX_KEY)}), localStorage.getItem(${JSON.stringify(BASE_KEY)})],
            deployed: Boolean(deployed), baseItems: window.__lilac.baseBuild.items.length,
          });
        })()`,
        returnByValue: true,
      }));
      const expectedRaw = JSON.stringify([SEEDED_STORAGE.codex, SEEDED_STORAGE.base]);
      const afterRunData = JSON.parse(afterRun.result?.value || 'null');
      const runStoragePreserved = JSON.stringify(afterRunData?.records) === expectedRaw && afterRunData.deployed && afterRunData.baseItems === 1;
      recordCheck({ name: 'debug speedrun and later discovery/deployment leave saved expedition and tech unchanged', ok: runStoragePreserved });

      // Another star system has nowhere to land: every exit names the map, and Help leads back (#422).
      const stranded = await guard(cdp.send('Runtime.evaluate', {
        expression: `(async () => {
          const l = window.__lilac;
          const said = () => l.ui.statusEl.textContent;
          const run = (until) => { for (let i = 0; i < 600 && !until(); i++) l.tickWorld(1 / 30); return until(); };
          const help = () => { l.ui.toggleHelp(true); return l.ui.helpBody; };
          const out = {};
          run(() => !l.fading && !l.shuttle.warp);
          l.galaxyMap.setView('galaxy');
          l.galaxyMap.select('vespera-prime');
          l.ui.handlers.onGalaxyWarp(l.galaxyMap.getSelected());
          out.arrived = run(() => l.deepSpace.active && !l.shuttle.warp);
          out.flashes = [() => l.goTo('bay'), () => l.goTo('hall'), () => l.leaveVehicle()].map((go) => { go(); return said(); });
          const body = help();
          out.helpFirst = body.firstElementChild.textContent.replace(/\\s+/g, ' ').trim();
          body.querySelector('[data-help-cmd="galaxy"]').click();
          out.tab = l.ui.hubTab;
          document.getElementById('galViewSystem').click();
          l.galaxyMap.select('serath-orbit');
          document.getElementById('galWarpBtn').click();
          out.home = run(() => !l.deepSpace.active && !l.shuttle.warp);
          l.goTo('bay');
          out.serathFlash = said();
          return JSON.stringify(out);
        })()`,
        awaitPromise: true,
        returnByValue: true,
      }));
      const away = typeof stranded.result?.value === 'string' ? JSON.parse(stranded.result.value) : null;
      const strandedOk = Boolean(away?.arrived && away.home && away.tab === 'galaxy') &&
        away.flashes.every((t) => t === 'Return to Serath first · press Y for the Galaxy map') &&
        /Vespera Prime.*crystal asteroid.*choose Solis-IV \(Serath\) and jump/.test(away.helpFirst) &&
        away.serathFlash === 'Land or dock the shuttle first';
      recordCheck({ name: 'another star system names the way home and Help leads back to Serath', ok: strandedOk, detail: strandedOk ? undefined : JSON.stringify(away ?? stranded) });

      // Reload the same Chrome profile to the title screen and verify the real
      // storage state left by runSpeedrun without any synthetic replacement seed.
      const reloadUrl = url.replace('?debug=1&', '?debug=1&title=1&');
      const reloadNav = await cdp.send('Page.navigate', { url: reloadUrl });
      if (reloadNav.errorText) throw new Error(`Post-speedrun reload navigation failed: ${reloadNav.errorText}`);
      const reloadStart = Date.now();
      let titleReady = false;
      while (Date.now() - reloadStart < LOAD_MS) {
        const res = await guard(cdp.send('Runtime.evaluate', {
          expression: 'Boolean(window.__lilac?.menu?.titleOpen)',
          returnByValue: true,
        }));
        if (res.result?.value) { titleReady = true; break; }
        if (pageErrors.length) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      if (!titleReady) {
        throw new Error(`Post-speedrun reload timed out waiting for Title screen within ${Math.round((Date.now() - reloadStart) / 1000)}s.${pageErrors.length ? `\n${pageErrors.join('\n')}` : ''}`);
      }
      const titleStorageEval = await guard(cdp.send('Runtime.evaluate', {
        expression: `JSON.stringify({
          baseLoaded: Boolean(window.__lilac.baseBuild),
          codexRaw: localStorage.getItem(${JSON.stringify(CODEX_KEY)}),
          baseRaw: localStorage.getItem(${JSON.stringify(BASE_KEY)}),
        })`,
        returnByValue: true,
      }));
      const titleStorage = JSON.parse(titleStorageEval.result?.value || 'null');
      const titlePreserved = titleStorage && !titleStorage.baseLoaded &&
        titleStorage.codexRaw === SEEDED_STORAGE.codex && titleStorage.baseRaw === SEEDED_STORAGE.base;
      recordCheck({ name: 'debug reload leaves exact saved records untouched on lazy Title', ok: Boolean(titlePreserved), detail: titlePreserved ? undefined : JSON.stringify(titleStorage) });
      await guard(cdp.send('Runtime.evaluate', {
        expression: "document.getElementById('titleContinue').click()",
        returnByValue: true,
      }));
      const continueStart = Date.now();
      let continued = false;
      while (Date.now() - continueStart < LOAD_MS) {
        const res = await guard(cdp.send('Runtime.evaluate', {
          expression: 'Boolean(window.__lilac && !window.__lilac.menu.titleOpen && window.__lilac.baseBuild)',
          returnByValue: true,
        }));
        if (res.result?.value) { continued = true; break; }
        if (pageErrors.length) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      if (!continued) throw new Error('Post-speedrun Continue did not restore the saved base');
      const restoredEval = await guard(cdp.send('Runtime.evaluate', {
        expression: `(() => {
          const l = window.__lilac;
          const beacon = l.baseBuild.items[0];
          const { x, y, z } = beacon.pos;
          return JSON.stringify({
            expedition: l.codex._expedition,
            zone: l.codex.zones.has('outdoors'),
            baseItems: l.baseBuild.items.length,
            kind: beacon.kind, x, y, z, meshY: beacon.mesh.position.y,
            terrainY: Math.max(l.groundHeight(x, z), l.outside.mesaTop(x, z) ?? -Infinity),
            baseRaw: localStorage.getItem(${JSON.stringify(BASE_KEY)}),
          });
        })()`,
        returnByValue: true,
      }));
      const restored = JSON.parse(restoredEval.result?.value || 'null');
      const reloadRestored = Boolean(restored) && restored.expedition === 'issue-341-preserved' && restored.zone && restored.baseItems === 1 &&
        restored.baseRaw === SEEDED_STORAGE.base;
      const legacyGrounded = Boolean(restored) && restored.kind === 'beacon' && restored.x === 3.25 && restored.z === -4.5 &&
        Number.isFinite(restored.terrainY) && Math.abs(restored.terrainY) > 0.01 &&
        Math.abs(restored.y - restored.terrainY) < 0.01 && Math.abs(restored.meshY - restored.terrainY) < 0.01;
      recordCheck({ name: 'Continue restores legacy base tech missing y on published terrain', ok: legacyGrounded, detail: legacyGrounded ? undefined : JSON.stringify(restored) });
      recordCheck({ name: 'debug reload restores the original expedition and deployed tech', ok: reloadRestored, detail: reloadRestored ? undefined : JSON.stringify(restored) });
      if (!reloadRestored || !legacyGrounded || !titlePreserved) {
        recordCheck({ name: 'debug reload resumes expedition and deployed tech persistence', ok: false, detail: 'saved records were not restored' });
      } else {
        const resumedEval = await guard(cdp.send('Runtime.evaluate', {
          expression: `(() => {
            window.__lilac.codex.recordStarCatch();
            window.__lilac.baseBuild.deploy('beacon', { x: 7, z: -8 });
            return JSON.stringify({ codex: JSON.parse(localStorage.getItem(${JSON.stringify(CODEX_KEY)})), base: JSON.parse(localStorage.getItem(${JSON.stringify(BASE_KEY)})) });
          })()`,
          returnByValue: true,
        }));
        const data = JSON.parse(resumedEval.result?.value || 'null');
        const resumedPersistence = data?.codex?.starCatches?.length === 1 && data?.base?.length === 2;
        recordCheck({ name: 'debug reload resumes expedition and deployed tech persistence', ok: resumedPersistence, detail: resumedPersistence ? undefined : JSON.stringify(data) });
      }
      await guard(cdp.send('Runtime.evaluate', {
        expression: 'localStorage.clear(); true',
        returnByValue: true,
      }));
    }

    // Boot -> Title -> save -> reload -> Continue -> Pause -> Reset all (sections 1-4).
    if (SELECTED_SUITES.has('lifecycle-core')) {
      phase = 'lifecycle-core';
      try {
        const lifecycleCore = await runLifecycle(cdp, url.replace('?debug=1&', '?debug=1&title=1&'), {
          loadMs: LOAD_MS,
          pageErrors,
          shard: 'core',
        });
        for (const c of requireSuiteChecks('lifecycle-core', lifecycleCore)) recordCheck(c);
      } catch (err) {
        recordCheck({ name: 'lifecycle-core: completed', ok: false, detail: err?.message || String(err) });
      }
    }

    // Corrupt save recovery, Frontier/Last Light, cold realm restores, transient import failure, and walk-mode reset (sections 5-8).
    if (SELECTED_SUITES.has('lifecycle-recovery')) {
      phase = 'lifecycle-recovery';
      try {
        const lifecycleRecovery = await runLifecycle(cdp, url.replace('?debug=1&', '?debug=1&title=1&'), {
          loadMs: LOAD_MS,
          pageErrors,
          shard: 'recovery',
        });
        for (const c of requireSuiteChecks('lifecycle-recovery', lifecycleRecovery)) recordCheck(c);
      } catch (err) {
        recordCheck({ name: 'lifecycle-recovery: completed', ok: false, detail: err?.message || String(err) });
      }
    }

    // Touch play: stick, look, tap and on-screen buttons, as a phone held sideways.
    if (SELECTED_SUITES.has('touch')) {
      phase = 'touch';
      const touch = await guard(runTouch(cdp, url, { loadMs: LOAD_MS }));
      for (const c of requireSuiteChecks('touch', touch)) recordCheck(c);
    }

    // Print primary suite results when any ran.
    if (report.checks.length > 0) {
      if (!ranSpeedrunShard) {
        report.elapsedMs = Date.now() - runStart;
      }
      const headerLabel = SUITE_SELECTION.isAll ? 'Speedrun' : `E2E (${SUITE_LABEL})`;
      console.log(`\nVibes ${headerLabel} Verification (${report.elapsedMs} ms)\n${'─'.repeat(64)}`);
      for (const c of report.checks) {
        const mark = c.ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m';
        console.log(`  [${mark}] ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
      }
    }

    // Selected downstream suites (Sky Run, Startup Fault) run via runRequiredDownstreamSuites
    // so earlier check failures never skip them silently and Chrome/page-error skips fail explicitly.
    const allDownstreamSuites = [
      {
        id: 'skyrun',
        label: 'Sky Run',
        phase: 'skyrun',
        run: async () => {
          let skyTimeoutTimer;
          const skyPromise = runSkyRunE2E({ cdp, baseUrl: `http://127.0.0.1:${port}`, pageErrors });
          const skyTimeoutPromise = new Promise((_, rej) => {
            skyTimeoutTimer = setTimeout(() => rej(new Error(`Sky Run checks timed out after ${TIMEOUT_MS}ms`)), TIMEOUT_MS);
          });
          skyPromise.catch(() => {});
          skyTimeoutPromise.catch(() => {});
          try {
            return await guard(Promise.race([skyPromise, skyTimeoutPromise]));
          } finally {
            clearTimeout(skyTimeoutTimer);
          }
        },
      },
      {
        id: 'startup-fault',
        label: 'Startup Fault',
        phase: 'startup-fault',
        run: () => guard(runStartupFaultE2E({ cdp, baseUrl: `http://127.0.0.1:${port}`, pageErrors })),
      },
    ];
    const selectedDownstreamSuites = allDownstreamSuites.filter((suite) => SELECTED_SUITES.has(suite.id));

    const downstream = await runRequiredDownstreamSuites({
      chrome,
      pageErrors,
      report,
      onPhase: (nextPhase) => { phase = nextPhase; },
      onSuiteResult: ({ suite, completed, checks, elapsedMs }) => {
        skyChecks = [...skyChecks, ...checks];
        const header = completed
          ? `\n${suite.label} Verification (${elapsedMs} ms)\n${'─'.repeat(64)}`
          : `\n${suite.label} Verification (SKIPPED)\n${'─'.repeat(64)}`;
        console.log(header);
        for (const c of checks) {
          console.log(`  [${c.ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}] ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
        }
      },
      suites: selectedDownstreamSuites,
    });
    phase = 'complete';
    // Non-200 asset responses count as page errors so they fail the run.
    const allPageErrors = [...pageErrors, ...httpErrors.map((e) => `HTTP ${e}`)];
    if (allPageErrors.length) {
      console.log(`\n\x1b[31mPage/Console Errors (${allPageErrors.length}):\x1b[0m`);
      for (const e of allPageErrors) console.log(`  - ${e}`);
    }
    console.log(`${'─'.repeat(64)}`);
    console.log(`Summary (${SUITE_LABEL}): ${report.passed}/${report.total} checks passed, ${report.failed} failed, ${allPageErrors.length} page error(s).\n`);

    const allOk = report.ok && downstream.allCompleted && downstream.ok && allPageErrors.length === 0;

    if (SCREENSHOT_DIR && allOk) {
      const snap = async (file, setupExpr) => {
        if (setupExpr) {
          await cdp.send('Runtime.evaluate', { expression: setupExpr, awaitPromise: true });
          await new Promise((r) => setTimeout(r, 260));
        }
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(SCREENSHOT_DIR, file), Buffer.from(shot.data, 'base64'));
      };
      // 1. Shearwater Main Spine hallway (fixed hallway + fixed Medbay culling + Mission Card!)
      await snap('01-spine-hallway.png', `(async () => {
        const l = window.__lilac;
        l.ui.toggleCodex(false); l.ui.toggleSynth(false); l.ui.toggleFinale(false);
        l.controls.teleport(new l.THREE.Vector3(7.1, 3000, 0), -Math.PI / 2, 0.06);
        l.controls.update(0.02);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
      // 2. Kestrel Observation Bay + Grav-Orb + Mission HUD
      await snap('02-bay-orb-hud.png', `(async () => {
        const l = window.__lilac;
        l.goTo('bay');
        await new Promise(r => setTimeout(r, 1200));
        l.orbs.resetOrb('orb-bay');
        l.controls.teleport(new l.THREE.Vector3(2.2, 0, 4.4), 0.55, -0.05);
        l.controls.update(0.02);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
      // 3. Tabbed Field Survey Codex (Missions tab)
      await snap('03-codex-missions.png', `(async () => {
        const l = window.__lilac;
        l.ui.setCodexTab('missions');
        l.ui.toggleCodex(true);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
      // 4. Playable Crystal Harmonic Synth
      await snap('04-crystal-synth.png', `(async () => {
        const l = window.__lilac;
        l.ui.toggleCodex(false);
        l.ui.toggleSynth(true);
        l.synth.pressPad(2);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
      // 5. Grand Finale Victory Modal over Aurora Sky!
      await snap('05-finale-aurora.png', `(async () => {
        const l = window.__lilac;
        l.ui.toggleSynth(false);
        l.controls.teleport(new l.THREE.Vector3(-4, -2.25, -18), 0, 0.25);
        l.controls.update(0.02);
        l.triggerHarmonicDawn({ showModal: false });
        l.ui.showFinale(l.missions.evaluate(), l.codex);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
      // 6. Photo Mode capture strip over the bay (new Photo Capture feature)
      await snap('06-photo-capture.png', `(async () => {
        const l = window.__lilac;
        l.ui.toggleCodex(false); l.ui.toggleSynth(false); l.ui.toggleFinale(false);
        l.goTo('bay');
        await new Promise(r => setTimeout(r, 1200));
        l.ui.togglePhotoMode(true);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
      console.log(`Saved 6 UI verification screenshots to ${SCREENSHOT_DIR}`);
    }

    if (!allOk) {
      await recordFailureDiagnostics({ reason: 'checks_failed' });
    }

    await cleanup();
    process.exit(allOk ? 0 : 1);
  } catch (err) {
    const message = err?.message || String(err);
    console.error('\nSpeedrun runner error:', message);
    const reason = /timed out|did not start|failed to initialize/i.test(message) ? 'timeout' : 'error';
    await recordFailureDiagnostics({ reason, error: message });
    await cleanup();
    process.exit(1);
  }
}

main();
