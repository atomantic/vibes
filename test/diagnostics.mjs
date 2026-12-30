// Pure-Node unit tests for E2E failure diagnostics helpers.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDiagnosticsReport,
  capSignalScreenshotTimeoutMs,
  captureFailureScreenshot,
  createRunDeadline,
  createSingleFlightDiagnostics,
  DEFAULT_SIGNAL_SCREENSHOT_MS,
  describeDownstreamSkipReason,
  E2E_SUITES,
  emitGitHubDiagnostics,
  escapeAnnotationMessage,
  escapeAnnotationProperty,
  formatAnnotations,
  formatStepSummary,
  formatSuiteLabel,
  isFatalRunnerError,
  parseSuiteSelection,
  requireSuiteChecks,
  runRequiredDownstreamSuites,
  writeDiagnosticsJson,
} from './speedrunDiagnostics.helper.mjs';

const workDir = mkdtempSync(join(tmpdir(), 'solistation-diag-test-'));

try {
  // 1. Escaping special workflow command characters
  assert.equal(
    escapeAnnotationMessage('100% failed\r\nnext line'),
    '100%25 failed%0D%0Anext line'
  );
  assert.equal(
    escapeAnnotationProperty('a:b,c%d\ne'),
    'a%3Ab%2Cc%25d%0Ae'
  );

  // 2. Annotation prioritization and capping at 10 lines
  const manyFailed = Array.from({ length: 12 }, (_, i) => ({
    name: `Check ${i + 1}`,
    ok: false,
    detail: `detail ${i + 1}`,
  }));
  const cappedPayload = buildDiagnosticsReport({
    reason: 'timeout',
    phase: 'speedrun',
    error: 'Speedrun timed out after 1000ms',
    report: { checks: manyFailed, total: 12, passed: 0, failed: 12 },
    pageErrors: ['TypeError: boom'],
    httpErrors: ['404 /missing.js'],
    stderrTail: 'chrome stderr line',
    elapsedMs: 1234.6,
    screenshot: 'failure.png',
    screenshotError: null,
  });

  assert.equal(cappedPayload.elapsedMs, 1235);
  assert.equal(cappedPayload.failedChecks.length, 12);
  assert.deepEqual(cappedPayload.pageErrors, ['TypeError: boom']);
  assert.deepEqual(cappedPayload.httpErrors, ['404 /missing.js']);

  const annotations = formatAnnotations(cappedPayload, 10);
  assert.equal(annotations.length, 10, 'must cap emitted ::error:: lines at 10');
  assert.match(annotations[0], /^::error title=E2E Timeout::\[speedrun\] Speedrun timed out after 1000ms$/);
  assert.match(annotations[1], /^::error title=E2E Check Failed::Check 1 \(detail 1\)$/);
  assert.match(annotations[9], /^::error title=E2E Failure Summary::6 additional failure\(s\) omitted/);

  // 3. Sky Run failed checks are merged with speedrun checks
  const skyPayload = buildDiagnosticsReport({
    reason: 'checks_failed',
    phase: 'skyrun',
    report: { checks: [{ name: 'Main check', ok: true }], total: 2, passed: 1, failed: 1 },
    skyChecks: [{ name: 'Sky: canyon twist', ok: false, detail: 'missed gate' }],
    elapsedMs: 500,
  });
  assert.equal(skyPayload.failedChecks.length, 1);
  assert.equal(skyPayload.failedChecks[0].name, 'Sky: canyon twist');

  // 4. Step summary formatting
  const md = formatStepSummary(cappedPayload);
  assert.match(md, /## Vibes E2E Failure Summary/);
  assert.match(md, /`timeout` \(phase: `speedrun`\)/);
  assert.match(md, /Speedrun timed out after 1000ms/);
  assert.match(md, /`Check 1` — detail 1/);
  assert.match(md, /TypeError: boom/);
  assert.match(md, /HTTP 404 \/missing\.js/);
  assert.match(md, /`failure\.png`/);
  assert.match(md, /<summary>Chrome stderr tail<\/summary>/);

  // 5. emitGitHubDiagnostics respects GITHUB_ACTIONS and GITHUB_STEP_SUMMARY
  const summaryFile = join(workDir, 'summary.md');
  const emittedLines = [];
  const resOff = emitGitHubDiagnostics(skyPayload, {
    env: {},
    log: (line) => emittedLines.push(line),
  });
  assert.equal(resOff.annotations.length, 0);
  assert.equal(resOff.wroteSummary, false);
  assert.equal(emittedLines.length, 0);

  const resOn = emitGitHubDiagnostics(skyPayload, {
    env: { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summaryFile },
    log: (line) => emittedLines.push(line),
  });
  assert.equal(resOn.annotations.length, 1);
  assert.equal(resOn.wroteSummary, true);
  assert.match(readFileSync(summaryFile, 'utf8'), /Sky: canyon twist/);

  // 6. Writing diagnostics JSON
  const jsonDir = join(workDir, 'json-out');
  const jsonPath = writeDiagnosticsJson(jsonDir, cappedPayload);
  assert.ok(jsonPath && existsSync(jsonPath));
  const parsed = JSON.parse(readFileSync(jsonPath, 'utf8'));
  assert.equal(parsed.reason, 'timeout');
  assert.equal(parsed.failedChecks.length, 12);
  assert.equal(parsed.stderrTail, 'chrome stderr line');

  // 7. Bounded screenshot capture: success
  const shotDir = join(workDir, 'shot-ok');
  const fakePng = Buffer.from([137, 80, 78, 71]).toString('base64');
  const okShot = await captureFailureScreenshot({
    cdp: { send: async () => ({ data: fakePng }) },
    chrome: { exitCode: null, signalCode: null },
    chromeExited: new Promise(() => {}),
    diagnosticsDir: shotDir,
    timeoutMs: 500,
  });
  assert.equal(okShot.screenshot, 'failure.png');
  assert.equal(okShot.screenshotError, null);
  assert.ok(existsSync(join(shotDir, 'failure.png')));

  // 8. Bounded screenshot capture: skips cleanly when Chrome already exited
  let cdpCalled = false;
  const exitedShot = await captureFailureScreenshot({
    cdp: { send: async () => { cdpCalled = true; return { data: fakePng }; } },
    chrome: { exitCode: 1, signalCode: null },
    chromeExited: Promise.resolve(1),
    diagnosticsDir: join(workDir, 'shot-exited'),
    timeoutMs: 500,
  });
  assert.equal(cdpCalled, false, 'must not call CDP when Chrome already exited');
  assert.equal(exitedShot.screenshot, null);
  assert.match(exitedShot.screenshotError, /exited/i);

  // 9. Bounded screenshot capture: times out cleanly without hanging when CDP is wedged
  const t0 = Date.now();
  const hungShot = await captureFailureScreenshot({
    cdp: { send: () => new Promise(() => {}) },
    chrome: { exitCode: null, signalCode: null },
    chromeExited: new Promise(() => {}),
    diagnosticsDir: join(workDir, 'shot-timeout'),
    timeoutMs: 80,
  });
  assert.ok(Date.now() - t0 < 1000, 'bounded screenshot timeout must not hang');
  assert.equal(hungShot.screenshot, null);
  assert.match(hungShot.screenshotError, /timed out/i);

  // 10. Bounded screenshot capture: catches CDP errors cleanly
  const errShot = await captureFailureScreenshot({
    cdp: { send: async () => { throw new Error('Target closed'); } },
    chrome: { exitCode: null, signalCode: null },
    chromeExited: new Promise(() => {}),
    diagnosticsDir: join(workDir, 'shot-err'),
    timeoutMs: 500,
  });
  assert.equal(errShot.screenshot, null);
  assert.match(errShot.screenshotError, /Target closed/);

  // 11. Structured Codex focus/scroll diagnostics survive report serialization and summaries
  const codexDetail = JSON.stringify({
    activeElement: 'codexBody',
    focusVisible: true,
    scrollTop: 0,
    scrollHeight: 920,
    clientHeight: 410,
    activeTab: 'missions',
  });
  const codexPayload = buildDiagnosticsReport({
    reason: 'checks_failed',
    phase: 'complete',
    report: {
      checks: [
        { name: 'lifecycle: Tab reaches the Codex and PageDown scrolls it', ok: false, detail: codexDetail },
      ],
      total: 3,
      passed: 2,
      failed: 1,
    },
    skyChecks: [
      { name: 'Sky Run: #/sky opens the picker', ok: true, detail: '' },
      { name: 'Startup fault: error card shows when a startup module is blocked', ok: true, detail: '' },
    ],
    elapsedMs: 4200,
  });
  const codexJsonPath = writeDiagnosticsJson(join(workDir, 'codex-out'), codexPayload);
  const codexParsed = JSON.parse(readFileSync(codexJsonPath, 'utf8'));
  assert.equal(codexParsed.failedChecks.length, 1);
  const parsedDetail = JSON.parse(codexParsed.failedChecks[0].detail);
  assert.deepEqual(parsedDetail, {
    activeElement: 'codexBody',
    focusVisible: true,
    scrollTop: 0,
    scrollHeight: 920,
    clientHeight: 410,
    activeTab: 'missions',
  });
  assert.match(formatStepSummary(codexPayload), /"activeTab":"missions"/);
  assert.match(formatAnnotations(codexPayload)[0], /"scrollHeight":920/);

  // 12. Browser exit after successful lifecycle/touch fails missing required downstream suites with skip reasons
  const exitAfterTouchReport = { ok: true, checks: [{ name: 'touch: ok', ok: true }], total: 1, passed: 1, failed: 0 };
  const exitedChrome = { exitCode: 0, signalCode: null };
  let skyRanOnExit = false;
  let faultRanOnExit = false;
  const exitAfterTouch = await runRequiredDownstreamSuites({
    chrome: exitedChrome,
    pageErrors: [],
    report: exitAfterTouchReport,
    suites: [
      { id: 'skyrun', label: 'Sky Run', phase: 'skyrun', run: async () => { skyRanOnExit = true; return { checks: [] }; } },
      { id: 'startup-fault', label: 'Startup Fault', phase: 'startup-fault', run: async () => { faultRanOnExit = true; return { checks: [] }; } },
    ],
  });
  assert.equal(skyRanOnExit, false, 'Sky Run must not run when Chrome already exited');
  assert.equal(faultRanOnExit, false, 'Startup Fault must not run when Chrome already exited');
  assert.equal(exitAfterTouch.allCompleted, false, 'missing suites must mark allCompleted false');
  assert.equal(exitAfterTouch.ok, false, 'missing suites must fail overall downstream result even when report.ok is true and pageErrors is empty');
  assert.equal(exitAfterTouch.suiteStatus.skyrun.completed, false);
  assert.equal(exitAfterTouch.suiteStatus['startup-fault'].completed, false);
  assert.match(exitAfterTouch.suiteStatus.skyrun.skipReason, /Chrome exited with code 0/);
  assert.match(exitAfterTouch.suiteStatus['startup-fault'].skipReason, /Chrome exited with code 0/);
  assert.equal(exitAfterTouchReport.total, 3);
  assert.equal(exitAfterTouchReport.passed, 1);
  assert.equal(exitAfterTouchReport.failed, 2);
  const exitDiag = buildDiagnosticsReport({
    reason: 'checks_failed',
    phase: 'complete',
    report: exitAfterTouchReport,
    skyChecks: exitAfterTouch.checks,
    elapsedMs: 1200,
  });
  assert.equal(exitDiag.failedChecks.length, 2);
  assert.equal(exitDiag.failedChecks[0].name, 'Sky Run: suite completed');
  assert.match(exitDiag.failedChecks[0].detail, /skipped: Chrome exited with code 0/);
  assert.equal(exitDiag.failedChecks[1].name, 'Startup Fault: suite completed');
  assert.match(formatStepSummary(exitDiag), /Sky Run: suite completed.*Chrome exited with code 0/);

  // 13. Browser exit after Sky Run passes still fails missing Startup Fault suite
  const midChrome = { exitCode: null, signalCode: null };
  const midReport = { ok: true, checks: [], total: 0, passed: 0, failed: 0 };
  let midFaultRan = false;
  const midExit = await runRequiredDownstreamSuites({
    chrome: midChrome,
    pageErrors: [],
    report: midReport,
    suites: [
      {
        id: 'skyrun',
        label: 'Sky Run',
        phase: 'skyrun',
        run: async () => {
          midChrome.signalCode = 'SIGKILL';
          return { checks: [{ name: 'Sky Run: picker', ok: true }], elapsedMs: 50 };
        },
      },
      {
        id: 'startup-fault',
        label: 'Startup Fault',
        phase: 'startup-fault',
        run: async () => { midFaultRan = true; return { checks: [{ name: 'Startup fault: card', ok: true }], elapsedMs: 20 }; },
      },
    ],
  });
  assert.equal(midFaultRan, false);
  assert.equal(midExit.suiteStatus.skyrun.completed, true);
  assert.equal(midExit.suiteStatus.skyrun.ok, true);
  assert.equal(midExit.suiteStatus['startup-fault'].completed, false);
  assert.match(midExit.suiteStatus['startup-fault'].skipReason, /signal SIGKILL/);
  assert.equal(midExit.allCompleted, false);
  assert.equal(midExit.ok, false);

  // 14. Downstream suites still run after non-fatal lifecycle failure when Chrome is alive and pageErrors is empty
  const isolatedReport = { ok: false, checks: [{ name: 'lifecycle: codex', ok: false }], total: 1, passed: 0, failed: 1 };
  const phases = [];
  const isolated = await runRequiredDownstreamSuites({
    chrome: { exitCode: null, signalCode: null },
    pageErrors: [],
    report: isolatedReport,
    onPhase: (p) => phases.push(p),
    suites: [
      { id: 'skyrun', label: 'Sky Run', phase: 'skyrun', run: async () => ({ checks: [{ name: 'Sky Run: ok', ok: true }], elapsedMs: 10 }) },
      { id: 'startup-fault', label: 'Startup Fault', phase: 'startup-fault', run: async () => ({ checks: [{ name: 'Startup fault: ok', ok: true }], elapsedMs: 10 }) },
    ],
  });
  assert.deepEqual(phases, ['skyrun', 'startup-fault']);
  assert.equal(isolated.allCompleted, true);
  assert.equal(isolated.ok, true);
  assert.equal(isolatedReport.total, 3);
  assert.equal(isolatedReport.passed, 2);
  assert.equal(isolatedReport.failed, 1);
  assert.match(
    describeDownstreamSkipReason({ chrome: { exitCode: null, signalCode: null }, pageErrors: ['Boom'] }),
    /skipped: 1 page error\(s\) recorded/
  );

  // 15. Suite selection CLI & E2E_SUITE env parsing
  assert.deepEqual(E2E_SUITES, [
    'speedrun-world',
    'speedrun-surface',
    'speedrun-campaign',
    'lifecycle-core',
    'lifecycle-recovery',
    'touch',
    'skyrun',
    'startup-fault',
  ]);
  assert.deepEqual(parseSuiteSelection([], {}), { suites: E2E_SUITES, suiteArg: 'all', isAll: true });
  assert.deepEqual(parseSuiteSelection(['--suite', 'speedrun'], {}), {
    suites: ['speedrun-world', 'speedrun-surface', 'speedrun-campaign'],
    suiteArg: 'speedrun-world,speedrun-surface,speedrun-campaign',
    isAll: false,
  });
  assert.deepEqual(parseSuiteSelection(['--suite', 'speedrun-world'], {}), { suites: ['speedrun-world'], suiteArg: 'speedrun-world', isAll: false });
  assert.deepEqual(parseSuiteSelection(['--suite', 'speedrun-surface'], {}), { suites: ['speedrun-surface'], suiteArg: 'speedrun-surface', isAll: false });
  assert.deepEqual(parseSuiteSelection(['--suite', 'speedrun-campaign'], {}), { suites: ['speedrun-campaign'], suiteArg: 'speedrun-campaign', isAll: false });
  assert.deepEqual(parseSuiteSelection(['--suite', 'speedrun-campaign,speedrun'], {}), {
    suites: ['speedrun-campaign', 'speedrun-world', 'speedrun-surface'],
    suiteArg: 'speedrun-campaign,speedrun-world,speedrun-surface',
    isAll: false,
  });
  assert.deepEqual(parseSuiteSelection(['--suite', 'lifecycle-core'], {}), { suites: ['lifecycle-core'], suiteArg: 'lifecycle-core', isAll: false });
  assert.deepEqual(parseSuiteSelection(['--suite', 'lifecycle-recovery'], {}), { suites: ['lifecycle-recovery'], suiteArg: 'lifecycle-recovery', isAll: false });
  assert.deepEqual(parseSuiteSelection(['--suite=touch'], {}), { suites: ['touch'], suiteArg: 'touch', isAll: false });
  assert.deepEqual(parseSuiteSelection(['--suite', 'skyrun,startup-fault'], {}), {
    suites: ['skyrun', 'startup-fault'],
    suiteArg: 'skyrun,startup-fault',
    isAll: false,
  });
  assert.deepEqual(parseSuiteSelection(['--suite', 'skyrun', '--suite=startup-fault', '--suite', 'skyrun'], {}), {
    suites: ['skyrun', 'startup-fault'],
    suiteArg: 'skyrun,startup-fault',
    isAll: false,
  });
  assert.deepEqual(parseSuiteSelection(['--suite', 'all'], {}), { suites: E2E_SUITES, suiteArg: 'all', isAll: true });
  assert.deepEqual(parseSuiteSelection([], { E2E_SUITE: 'lifecycle' }), {
    suites: ['lifecycle-core', 'lifecycle-recovery'],
    suiteArg: 'lifecycle-core,lifecycle-recovery',
    isAll: false,
  });
  assert.deepEqual(parseSuiteSelection([], { E2E_SUITE: 'speedrun' }), {
    suites: ['speedrun-world', 'speedrun-surface', 'speedrun-campaign'],
    suiteArg: 'speedrun-world,speedrun-surface,speedrun-campaign',
    isAll: false,
  });
  assert.deepEqual(parseSuiteSelection(['--suite', 'lifecycle-recovery,lifecycle'], {}), {
    suites: ['lifecycle-recovery', 'lifecycle-core'],
    suiteArg: 'lifecycle-recovery,lifecycle-core',
    isAll: false,
  });
  assert.deepEqual(parseSuiteSelection(['--suite', 'touch'], { E2E_SUITE: 'lifecycle' }), {
    suites: ['touch'],
    suiteArg: 'touch',
    isAll: false,
  });
  assert.throws(() => parseSuiteSelection(['--suite'], {}), /--suite requires a value/);
  assert.throws(() => parseSuiteSelection(['--suite='], {}), /--suite requires a value/);
  assert.throws(() => parseSuiteSelection(['--suite', '--headed'], {}), /--suite requires a value/);
  assert.throws(() => parseSuiteSelection(['--suite', 'unknown-suite'], {}), /Unknown E2E suite "unknown-suite"/);
  assert.throws(() => parseSuiteSelection(['--suite', 'speedrun,'], {}), /Invalid empty suite/);
  assert.deepEqual(parseSuiteSelection(['--suite', 'lifecycle,speedrun'], {}), {
    suites: ['lifecycle-core', 'lifecycle-recovery', 'speedrun-world', 'speedrun-surface', 'speedrun-campaign'],
    suiteArg: 'lifecycle-core,lifecycle-recovery,speedrun-world,speedrun-surface,speedrun-campaign',
    isAll: false,
  });
  assert.deepEqual(parseSuiteSelection(['--suite', 'speedrun,lifecycle,touch,skyrun,startup-fault'], {}), {
    suites: [
      'speedrun-world',
      'speedrun-surface',
      'speedrun-campaign',
      'lifecycle-core',
      'lifecycle-recovery',
      'touch',
      'skyrun',
      'startup-fault',
    ],
    suiteArg: 'all',
    isAll: true,
  });
  assert.deepEqual(parseSuiteSelection(['--suite', 'all'], { E2E_SUITE: 'touch' }), {
    suites: E2E_SUITES, suiteArg: 'all', isAll: true,
  });

  // Every selected primary suite requires real, nonempty checks. Truthy but
  // malformed results are not enough; downstream uses the same validation.
  for (const suite of ['speedrun-world', 'speedrun-surface', 'speedrun-campaign', 'lifecycle-core', 'lifecycle-recovery', 'touch']) {
    for (const invalid of [null, [], new Array(1), [{}], [{ name: 'wrong', ok: 'true' }]]) {
      assert.throws(() => requireSuiteChecks(suite, invalid), /suite returned no valid checks/);
    }
    const valid = [{ name: 'real check', ok: false }];
    assert.equal(requireSuiteChecks(suite, valid), valid);
  }


  // A stable required-check job must aggregate the matrix rather than
  // silently changing the existing e2e context to one context per shard.
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const shardBlock = workflow.slice(workflow.indexOf('  e2e-shards:'), workflow.indexOf('  e2e:\n'));
  const aggregateBlock = workflow.slice(workflow.indexOf('  e2e:\n'), workflow.indexOf('\n  check-deploy-freshness:\n'));
  const shardNames = [...shardBlock.matchAll(/^\s+- shard: ([^\n]+)$/gm)].map((m) => m[1]);
  const shardSuites = [...shardBlock.matchAll(/^\s+suite: ([^\n]+)$/gm)].flatMap((m) => m[1].split(','));
  assert.deepEqual(shardNames, [
    'speedrun-world',
    'speedrun-surface',
    'speedrun-campaign',
    'lifecycle-core',
    'lifecycle-recovery',
    'touch',
    'skyrun-fault',
  ]);
  assert.deepEqual(shardSuites, E2E_SUITES);
  assert.doesNotMatch(shardBlock, /speedrun-lifecycle/);
  assert.match(shardBlock, /suite: speedrun-world\n/);
  assert.match(shardBlock, /suite: speedrun-surface\n/);
  assert.match(shardBlock, /suite: speedrun-campaign\n/);
  assert.match(shardBlock, /suite: lifecycle-core\n/);
  assert.match(shardBlock, /suite: lifecycle-recovery\n/);
  assert.match(shardBlock, /fail-fast: false/);
  assert.match(
    shardBlock,
    /- name: Upload failure diagnostics\n\s+if: failure\(\) \|\| cancelled\(\)\n/,
    'Upload failure diagnostics must run on both failed and cancelled shard runs'
  );
  assert.match(aggregateBlock, /needs: \[e2e-shards\]/);
  assert.match(aggregateBlock, /always\(\)/);
  assert.match(aggregateBlock, /run: test "\$SHARDS_RESULT" = success/);
  assert.match(workflow, /check-deploy-freshness:\n *needs: \[unit, e2e-shards, e2e\]/);
  assert.match(workflow, /deploy:\n *needs: \[unit, e2e-shards, e2e, check-deploy-freshness\]/);
  const runnerSource = readFileSync(new URL('./speedrun.mjs', import.meta.url), 'utf8');
  const speedrunBlock = runnerSource.slice(
    runnerSource.indexOf('const SPEEDRUN_SHARDS = ['),
    runnerSource.indexOf("if (SELECTED_SUITES.has('lifecycle-core'))")
  );
  const postSpeedrunReloadBlock = speedrunBlock.slice(
    speedrunBlock.indexOf('another star system names the way home')
  );
  assert.doesNotMatch(postSpeedrunReloadBlock, /localStorage\.setItem|Page\.addScriptToEvaluateOnNewDocument/);
  assert.match(postSpeedrunReloadBlock, /debug reload restores the original expedition and deployed tech/);
  assert.match(postSpeedrunReloadBlock, /debug reload resumes expedition and deployed tech persistence/);
  const lifecycleBlocks = runnerSource.slice(
    runnerSource.indexOf("if (SELECTED_SUITES.has('lifecycle-core'))"),
    runnerSource.indexOf("if (SELECTED_SUITES.has('touch'))")
  );
  assert.doesNotMatch(lifecycleBlocks, /localStorage\.setItem|Page\.addScriptToEvaluateOnNewDocument/);

  // 16. Shard and suite labels appear in diagnostics JSON and step summary
  assert.equal(formatSuiteLabel({ shard: 'skyrun-fault', suite: 'skyrun,startup-fault' }), 'skyrun-fault (skyrun,startup-fault)');
  assert.equal(formatSuiteLabel({ shard: 'speedrun', suite: 'speedrun' }), 'speedrun');
  assert.equal(formatSuiteLabel({ shard: null, suite: 'touch' }), 'touch');
  const shardPayload = buildDiagnosticsReport({
    reason: 'checks_failed',
    phase: 'skyrun',
    shard: 'skyrun-fault',
    suite: 'skyrun,startup-fault',
    report: { checks: [], total: 1, passed: 0, failed: 1 },
    skyChecks: [{ name: 'Sky Run: picker', ok: false, detail: 'missing card' }],
    elapsedMs: 900,
  });
  assert.equal(shardPayload.shard, 'skyrun-fault');
  assert.equal(shardPayload.suite, 'skyrun,startup-fault');
  const shardSummary = formatStepSummary(shardPayload);
  assert.match(shardSummary, /## Vibes E2E Failure Summary \(skyrun-fault \(skyrun,startup-fault\)\)/);
  assert.match(shardSummary, /- \*\*Shard \/ Suite:\*\* `skyrun-fault \(skyrun,startup-fault\)`/);

  // 17. Run-level deadline tracks cumulative remaining time and rejects hung promises fatally
  let fakeNow = 1000;
  const deadline = createRunDeadline({ runStart: 1000, timeoutMs: 200, now: () => fakeNow });
  assert.equal(deadline.remainingMs(), 200);
  assert.equal(deadline.isExpired(), false);
  fakeNow = 1125;
  assert.equal(deadline.remainingMs(), 75);
  assert.equal(await deadline.race(Promise.resolve('ok'), 'speedrun'), 'ok');
  fakeNow = 1200;
  assert.equal(deadline.remainingMs(), 0);
  assert.equal(deadline.isExpired(), true);
  await assert.rejects(
    () => deadline.race(new Promise(() => {}), 'startup-fault'),
    (err) => err.code === 'E2E_TIMEOUT' && err.fatal === true && isFatalRunnerError(err) && /startup-fault timed out after 200ms/.test(err.message)
  );

  const liveDeadline = createRunDeadline({ runStart: Date.now(), timeoutMs: 60 });
  const deadlineStart = Date.now();
  await assert.rejects(
    () => liveDeadline.race(new Promise(() => {}), 'lifecycle-core'),
    (err) => err.code === 'E2E_TIMEOUT' && err.fatal === true && /lifecycle-core timed out after 60ms/.test(err.message)
  );
  assert.ok(Date.now() - deadlineStart < 1000, 'live run deadline must abort promptly');
  assert.throws(() => createRunDeadline({ timeoutMs: 0 }), /Invalid run deadline timeoutMs/);
  assert.equal(isFatalRunnerError(new Error('non-fatal check failure')), false);
  assert.equal(isFatalRunnerError(Object.assign(new Error('chrome died'), { code: 'E2E_CHROME_EXITED' })), true);
  assert.equal(isFatalRunnerError(Object.assign(new Error('sigterm'), { code: 'E2E_SIGNAL' })), true);

  // 18. Signal-triggered diagnostics capture is bounded and deduplicated across overlapping timeout/signal paths
  assert.equal(DEFAULT_SIGNAL_SCREENSHOT_MS, 3000);
  assert.equal(capSignalScreenshotTimeoutMs(undefined, 15000), 3000);
  assert.equal(capSignalScreenshotTimeoutMs(8000, 15000), 3000);
  assert.equal(capSignalScreenshotTimeoutMs(1200, 15000), 1200);
  assert.equal(capSignalScreenshotTimeoutMs('bad', 2000), 2000);

  let recordCalls = 0;
  const recordedPayloads = [];
  const signalDir = join(workDir, 'signal-out');
  const recordOnce = createSingleFlightDiagnostics(async ({ reason, phase, error, screenshotTimeoutMs }) => {
    recordCalls += 1;
    const { screenshot, screenshotError } = await captureFailureScreenshot({
      cdp: { send: async () => ({ data: fakePng }) },
      chrome: { exitCode: null, signalCode: null },
      chromeExited: new Promise(() => {}),
      diagnosticsDir: signalDir,
      timeoutMs: screenshotTimeoutMs,
    });
    const payload = buildDiagnosticsReport({
      reason,
      phase,
      shard: 'touch',
      suite: 'touch',
      error,
      elapsedMs: 4321,
      screenshot,
      screenshotError,
    });
    writeDiagnosticsJson(signalDir, payload);
    recordedPayloads.push(payload);
    return payload;
  });

  const [firstResult, secondResult] = await Promise.all([
    recordOnce({
      reason: 'signal',
      phase: 'touch',
      error: 'Process received SIGTERM during phase "touch"',
      screenshotTimeoutMs: capSignalScreenshotTimeoutMs(undefined, 15000),
    }),
    recordOnce({
      reason: 'timeout',
      phase: 'touch',
      error: 'touch timed out after 240000ms',
      screenshotTimeoutMs: 15000,
    }),
  ]);
  assert.equal(recordCalls, 1, 'overlapping signal and timeout diagnostics must execute only once');
  assert.equal(firstResult, secondResult);
  assert.equal(recordedPayloads.length, 1);
  const signalJson = JSON.parse(readFileSync(join(signalDir, 'diagnostics.json'), 'utf8'));
  assert.equal(signalJson.reason, 'signal');
  assert.equal(signalJson.phase, 'touch');
  assert.equal(signalJson.screenshot, 'failure.png');
  assert.match(formatAnnotations(signalJson)[0], /^::error title=E2E Signal::\[touch\] Process received SIGTERM/);
  assert.match(formatStepSummary(signalJson), /`signal` \(phase: `touch`\)/);

  // Verify speedrun.mjs wires the shared deadline, lifecycle guards, and signal diagnostics
  assert.match(runnerSource, /createRunDeadline\(/);
  assert.match(runnerSource, /createSingleFlightDiagnostics\(/);
  assert.match(runnerSource, /reason: 'signal'/);
  assert.match(lifecycleBlocks, /await guard\(runLifecycle\([\s\S]*shard: 'core'/);
  assert.match(lifecycleBlocks, /await guard\(runLifecycle\([\s\S]*shard: 'recovery'/);
  assert.match(lifecycleBlocks, /if \(isFatalRunnerError\(err\)\) throw err;/);

  // 19-22. Subprocess fake-Chrome transport regressions against actual test/speedrun.mjs
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const speedrunScript = fileURLToPath(new URL('./speedrun.mjs', import.meta.url));
  const fakeChromePath = join(workDir, 'fake-chrome.mjs');
  writeFileSync(fakeChromePath, `#!/usr/bin/env node
import http from 'node:http';
import { createHash } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';

const mode = process.env.FAKE_CHROME_MODE || 'stalled-json-list';
const readyFile = process.env.FAKE_CHROME_READY_FILE || '';
const logFile = process.env.FAKE_CHROME_LOG_FILE || '';
const fakePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
const SEEDED_CODEX = JSON.stringify({ expedition: 'issue-341-preserved', zones: ['bay', 'outdoors'], milestones: ['relay'] });
const SEEDED_BASE = JSON.stringify([{ kind: 'beacon', x: 3.25, z: -4.5 }]);
const openResponses = new Set();

function logEvent(line) {
  if (logFile) appendFileSync(logFile, line + '\\n', 'utf8');
}

function sendWsText(socket, text) {
  if (socket.destroyed) return;
  const payload = Buffer.from(text, 'utf8');
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

function reply(socket, id, result = {}) {
  sendWsText(socket, JSON.stringify({ id, result }));
}

function handleRuntimeEvaluate(expr) {
  if (expr.includes('typeof window.__lilac.runSpeedrun')) {
    return { result: { value: true } };
  }
  if (expr.includes('localStorage.setItem')) {
    return { result: { value: true } };
  }
  if (expr.includes('window.__lilac.runSpeedrun(')) {
    return {
      result: {
        value: {
          ok: true,
          checks: [{ name: 'fake speedrun check', ok: true }],
          total: 1,
          passed: 1,
          failed: 0,
          elapsedMs: 12,
        },
      },
    };
  }
  if (expr.includes('deployed: Boolean(deployed)')) {
    return {
      result: {
        value: JSON.stringify({
          records: [SEEDED_CODEX, SEEDED_BASE],
          deployed: true,
          baseItems: 1,
        }),
      },
    };
  }
  if (expr.includes('vespera-prime')) {
    return {
      result: {
        value: JSON.stringify({
          arrived: true,
          home: true,
          mapOpen: true,
          mapMode: 'galaxy',
          flashes: [
            'Return to Serath first · press Y for the Galaxy map',
            'Return to Serath first · press Y for the Galaxy map',
            'Return to Serath first · press Y for the Galaxy map',
          ],
          helpFirst: 'Vespera Prime crystal asteroid choose Solis-IV (Serath) and jump',
          serathFlash: 'Land or dock the shuttle first',
        }),
      },
    };
  }
  if (expr.includes('window.__lilac?.menu?.titleOpen')) {
    return { result: { value: true } };
  }
  if (expr.includes('baseLoaded: Boolean(window.__lilac.baseBuild)')) {
    return {
      result: {
        value: JSON.stringify({
          baseLoaded: false,
          codexRaw: SEEDED_CODEX,
          baseRaw: SEEDED_BASE,
        }),
      },
    };
  }
  if (expr.includes('titleContinue')) {
    return { result: { value: true } };
  }
  if (expr.includes('!window.__lilac.menu.titleOpen && window.__lilac.baseBuild')) {
    return { result: { value: true } };
  }
  if (expr.includes('terrainY: Math.max')) {
    return {
      result: {
        value: JSON.stringify({
          expedition: 'issue-341-preserved',
          zone: true,
          baseItems: 1,
          kind: 'beacon',
          x: 3.25,
          y: 1.5,
          z: -4.5,
          meshY: 1.5,
          terrainY: 1.5,
          baseRaw: SEEDED_BASE,
        }),
      },
    };
  }
  if (expr.includes('codex: JSON.parse(localStorage.getItem')) {
    return {
      result: {
        value: JSON.stringify({
          codex: { starCatches: [1] },
          base: [{ kind: 'beacon' }, { kind: 'beacon' }],
        }),
      },
    };
  }
  return { result: { value: true } };
}

const server = http.createServer((req, res) => {
  if (req.url === '/json/list') {
    if (mode === 'stalled-json-list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('[');
      openResponses.add(res);
      res.on('close', () => openResponses.delete(res));
      return;
    }
    const addr = server.address();
    const body = JSON.stringify([
      {
        id: 'fake-page',
        type: 'page',
        url: 'about:blank',
        webSocketDebuggerUrl: \`ws://127.0.0.1:\${addr.port}/devtools/page/fake-page\`,
      },
    ]);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(body);
    return;
  }
  res.writeHead(404);
  res.end();
});

let pendingResumed = null;
let sawFailureScreenshot = false;

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  const accept = createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\\r\\n' +
    'Upgrade: websocket\\r\\n' +
    'Connection: Upgrade\\r\\n' +
    \`Sec-WebSocket-Accept: \${accept}\\r\\n\\r\\n\`
  );

  let buf = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + len) return;
      const mask = masked ? buf.subarray(offset, offset + 4) : null;
      const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + len));
      buf = buf.subarray(offset + maskLen + len);
      if (mask) {
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      }
      if (opcode === 0x8) {
        socket.end();
        return;
      }
      if (opcode !== 0x1) continue;
      const msg = JSON.parse(payload.toString('utf8'));
      const { id, method, params = {} } = msg;
      if (sawFailureScreenshot && method !== 'Browser.close') {
        logEvent(\`post-signal:\${method}\`);
      }
      if (method === 'Browser.close') {
        reply(socket, id, {});
        setTimeout(() => process.exit(0), 10);
        return;
      }
      if (method === 'Runtime.evaluate') {
        const expr = String(params.expression || '');
        if (mode === 'stalled-screenshot-setup' && expr.includes('l.controls.teleport(new l.THREE.Vector3(7.1, 3000, 0)')) {
          return;
        }
        if (mode === 'signal-race-success' && expr.includes('codex: JSON.parse(localStorage.getItem')) {
          pendingResumed = { socket, id, result: handleRuntimeEvaluate(expr) };
          if (readyFile) writeFileSync(readyFile, 'ready\\n', 'utf8');
          return;
        }
        reply(socket, id, handleRuntimeEvaluate(expr));
        return;
      }
      if (method === 'Page.captureScreenshot') {
        if (mode === 'stalled-screenshot-capture' && !params.optimizeForSpeed) {
          return;
        }
        if (mode === 'signal-race-success' && params.optimizeForSpeed) {
          sawFailureScreenshot = true;
          if (pendingResumed) {
            const p = pendingResumed;
            pendingResumed = null;
            reply(p.socket, p.id, p.result);
          }
          setTimeout(() => reply(socket, id, { data: fakePng }), 200);
          return;
        }
        reply(socket, id, { data: fakePng });
        return;
      }
      reply(socket, id, {});
    }
  });
});

process.on('SIGTERM', () => {
  for (const res of openResponses) res.destroy();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 50).unref();
});

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  process.stderr.write(\`DevTools listening on ws://127.0.0.1:\${port}/devtools/browser/fake\\n\`);
});
`, 'utf8');
  chmodSync(fakeChromePath, 0o755);

  const runFakeRunner = ({ args = ['--suite', 'speedrun-world'], env = {}, hardKillMs = 6000, onSpawn = null }) =>
    new Promise((resolveRun, rejectRun) => {
      const start = Date.now();
      const child = spawn(process.execPath, [speedrunScript, ...args], {
        cwd: repoRoot,
        env: {
          ...process.env,
          CHROME_PATH: fakeChromePath,
          SPEEDRUN_NO_SANDBOX: '1',
          ...env,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let killedByHarness = false;
      child.stdout.on('data', (c) => { stdout += c; });
      child.stderr.on('data', (c) => { stderr += c; });
      const watchdog = setTimeout(() => {
        killedByHarness = true;
        child.kill('SIGTERM');
      }, hardKillMs);
      watchdog.unref?.();
      if (onSpawn) onSpawn(child);
      child.on('error', (err) => {
        clearTimeout(watchdog);
        rejectRun(err);
      });
      child.on('exit', (code, signal) => {
        clearTimeout(watchdog);
        resolveRun({
          code,
          signal,
          stdout,
          stderr,
          elapsedMs: Date.now() - start,
          killedByHarness,
        });
      });
    });

  // 19. Stalled /json/list HTTP 200 body with partial '[' must trip run deadline as timeout, not hang until SIGTERM
  const stalledBodyDiagDir = join(workDir, 'sub-stalled-body');
  const stalledBodyRun = runFakeRunner({
    args: ['--suite', 'touch'],
    env: {
      FAKE_CHROME_MODE: 'stalled-json-list',
      SPEEDRUN_TIMEOUT_MS: '500',
      SPEEDRUN_DIAGNOSTICS_DIR: stalledBodyDiagDir,
      E2E_SHARD: 'touch',
    },
    hardKillMs: 6000,
  });

  // 20. Stalled optional screenshot setupExpr must trip run deadline during phase "screenshots"
  const stalledSetupDiagDir = join(workDir, 'sub-stalled-ss-setup-diag');
  const stalledSetupShotsDir = join(workDir, 'sub-stalled-ss-setup-out');
  const stalledSetupRun = runFakeRunner({
    args: ['--suite', 'speedrun-world', '--screenshots', stalledSetupShotsDir],
    env: {
      FAKE_CHROME_MODE: 'stalled-screenshot-setup',
      SPEEDRUN_TIMEOUT_MS: '2500',
      SPEEDRUN_DIAGNOSTICS_DIR: stalledSetupDiagDir,
      E2E_SHARD: 'speedrun-world',
    },
    hardKillMs: 8000,
  });

  // 21. Stalled optional screenshot capture (after setup + 260ms sleep) must trip run deadline during phase "screenshots"
  const stalledCaptureDiagDir = join(workDir, 'sub-stalled-ss-cap-diag');
  const stalledCaptureShotsDir = join(workDir, 'sub-stalled-ss-cap-out');
  const stalledCaptureRun = runFakeRunner({
    args: ['--suite', 'speedrun-world', '--screenshots', stalledCaptureShotsDir],
    env: {
      FAKE_CHROME_MODE: 'stalled-screenshot-capture',
      SPEEDRUN_TIMEOUT_MS: '2800',
      SPEEDRUN_DIAGNOSTICS_DIR: stalledCaptureDiagDir,
      E2E_SHARD: 'speedrun-world',
    },
    hardKillMs: 8000,
  });

  // 22. SIGTERM during in-flight speedrun must reject/stop dispatch, capture onset phase, and fence main() from exiting 0
  const signalRaceDiagDir = join(workDir, 'sub-signal-race-diag');
  const signalRaceReadyFile = join(workDir, 'signal-race-ready');
  const signalRaceLogFile = join(workDir, 'signal-race-cdp.log');
  const signalRaceRun = runFakeRunner({
    args: ['--suite', 'speedrun-world'],
    env: {
      FAKE_CHROME_MODE: 'signal-race-success',
      FAKE_CHROME_READY_FILE: signalRaceReadyFile,
      FAKE_CHROME_LOG_FILE: signalRaceLogFile,
      SPEEDRUN_TIMEOUT_MS: '10000',
      SPEEDRUN_DIAGNOSTICS_DIR: signalRaceDiagDir,
      E2E_SHARD: 'speedrun-world',
    },
    hardKillMs: 10000,
    onSpawn: (child) => {
      const poll = setInterval(() => {
        if (existsSync(signalRaceReadyFile)) {
          clearInterval(poll);
          child.kill('SIGTERM');
        }
      }, 15);
      poll.unref?.();
      child.once('exit', () => clearInterval(poll));
    },
  });

  const [stalledBodyRes, stalledSetupRes, stalledCaptureRes, signalRaceRes] = await Promise.all([
    stalledBodyRun,
    stalledSetupRun,
    stalledCaptureRun,
    signalRaceRun,
  ]);

  // Assert 19: stalled /json/list body
  assert.equal(stalledBodyRes.killedByHarness, false, `stalled /json/list body hung until watchdog (${stalledBodyRes.elapsedMs}ms): ${stalledBodyRes.stderr}`);
  assert.equal(stalledBodyRes.code, 1, `expected exit code 1 for stalled /json/list body, got ${stalledBodyRes.code}: ${stalledBodyRes.stderr}`);
  const stalledBodyDiag = JSON.parse(readFileSync(join(stalledBodyDiagDir, 'diagnostics.json'), 'utf8'));
  assert.equal(stalledBodyDiag.reason, 'timeout');
  assert.equal(stalledBodyDiag.phase, 'startup');
  assert.match(stalledBodyDiag.error, /startup timed out after 500ms/);

  // Assert 20: stalled optional screenshot setup
  assert.equal(stalledSetupRes.killedByHarness, false, `stalled screenshot setup hung until watchdog (${stalledSetupRes.elapsedMs}ms): ${stalledSetupRes.stderr}`);
  assert.equal(stalledSetupRes.code, 1, `expected exit code 1 for stalled screenshot setup, got ${stalledSetupRes.code}: ${stalledSetupRes.stderr}`);
  const stalledSetupDiag = JSON.parse(readFileSync(join(stalledSetupDiagDir, 'diagnostics.json'), 'utf8'));
  assert.equal(stalledSetupDiag.reason, 'timeout');
  assert.equal(stalledSetupDiag.phase, 'screenshots');
  assert.equal(stalledSetupDiag.screenshot, 'failure.png');
  assert.ok(existsSync(join(stalledSetupDiagDir, 'failure.png')));

  // Assert 21: stalled optional screenshot capture
  assert.equal(stalledCaptureRes.killedByHarness, false, `stalled screenshot capture hung until watchdog (${stalledCaptureRes.elapsedMs}ms): ${stalledCaptureRes.stderr}`);
  assert.equal(stalledCaptureRes.code, 1, `expected exit code 1 for stalled screenshot capture, got ${stalledCaptureRes.code}: ${stalledCaptureRes.stderr}`);
  const stalledCaptureDiag = JSON.parse(readFileSync(join(stalledCaptureDiagDir, 'diagnostics.json'), 'utf8'));
  assert.equal(stalledCaptureDiag.reason, 'timeout');
  assert.equal(stalledCaptureDiag.phase, 'screenshots');
  assert.equal(stalledCaptureDiag.screenshot, 'failure.png');
  assert.ok(existsSync(join(stalledCaptureDiagDir, 'failure.png')));

  // Assert 22: SIGTERM racing main() toward success exit
  assert.equal(signalRaceRes.killedByHarness, false, `signal race hung until watchdog (${signalRaceRes.elapsedMs}ms): ${signalRaceRes.stderr}`);
  assert.equal(signalRaceRes.code, 143, `expected exit code 143 on SIGTERM race (not 0), got ${signalRaceRes.code}: ${signalRaceRes.stderr}`);
  const signalRaceDiag = JSON.parse(readFileSync(join(signalRaceDiagDir, 'diagnostics.json'), 'utf8'));
  assert.equal(signalRaceDiag.reason, 'signal');
  assert.equal(signalRaceDiag.phase, 'speedrun-world', `expected onset phase "speedrun-world", got "${signalRaceDiag.phase}"`);
  assert.equal(signalRaceDiag.screenshot, 'failure.png');
  assert.ok(existsSync(join(signalRaceDiagDir, 'failure.png')));
  const postSignalLog = existsSync(signalRaceLogFile) ? readFileSync(signalRaceLogFile, 'utf8').trim() : '';
  assert.equal(postSignalLog, '', `unexpected post-signal CDP dispatch: ${postSignalLog}`);

  console.log('PASS: diagnostics helpers (22/22 checks)');
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
