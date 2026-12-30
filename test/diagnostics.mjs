// Pure-Node unit tests for E2E failure diagnostics helpers.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildDiagnosticsReport,
  captureFailureScreenshot,
  describeDownstreamSkipReason,
  E2E_SUITES,
  emitGitHubDiagnostics,
  escapeAnnotationMessage,
  escapeAnnotationProperty,
  formatAnnotations,
  formatStepSummary,
  formatSuiteLabel,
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

  console.log('PASS: diagnostics helpers (16/16 checks)');
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
