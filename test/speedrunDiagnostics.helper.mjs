// Zero-dependency failure diagnostics helpers for test/speedrun.mjs:
// bounded-timeout CDP screenshot capture, structured JSON reports,
// GitHub Actions ::error:: annotations (capped), and $GITHUB_STEP_SUMMARY.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_FAILURE_SCREENSHOT_MS = 15000;
export const DEFAULT_SIGNAL_SCREENSHOT_MS = 3000;
export const MAX_GITHUB_ANNOTATIONS = 10;
export const E2E_SUITES = [
  'speedrun-world',
  'speedrun-surface',
  'speedrun-campaign',
  'lifecycle-core',
  'lifecycle-recovery',
  'touch',
  'skyrun',
  'startup-fault',
];
const VALID_SUITE_SET = new Set(E2E_SUITES);
const SUITE_ALIASES = {
  speedrun: ['speedrun-world', 'speedrun-surface', 'speedrun-campaign'],
  lifecycle: ['lifecycle-core', 'lifecycle-recovery'],
};
const VALID_SUITE_HINT = `all, speedrun, lifecycle, ${E2E_SUITES.join(', ')}`;
const MAX_SUMMARY_ITEMS = 50;

/**
 * Parses `--suite <value>` / `--suite=<value>` CLI arguments with an `E2E_SUITE`
 * environment variable fallback. Supports `all` (default) or a comma-separated
 * list of suite names (`speedrun-world`, `speedrun-surface`, `speedrun-campaign`,
 * `lifecycle-core`, `lifecycle-recovery`, `touch`, `skyrun`, `startup-fault`,
 * plus `speedrun` and `lifecycle` as convenience aliases).
 */
export function parseSuiteSelection(argv = [], env = {}) {
  const rawTokens = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--suite') {
      const next = argv[++i];
      if (!next || next.startsWith('--')) {
        throw new Error(`--suite requires a value (${VALID_SUITE_HINT})`);
      }
      rawTokens.push(next);
    } else if (arg.startsWith('--suite=')) {
      const value = arg.slice('--suite='.length);
      if (!value.trim()) {
        throw new Error(`--suite requires a value (${VALID_SUITE_HINT})`);
      }
      rawTokens.push(value);
    }
  }

  if (rawTokens.length === 0) {
    const envRaw = String(env?.E2E_SUITE || '').trim();
    if (!envRaw) {
      return { suites: [...E2E_SUITES], suiteArg: 'all', isAll: true };
    }
    rawTokens.push(envRaw);
  }

  const names = [];
  let includeAll = false;
  for (const token of rawTokens) {
    const parts = token.split(',').map((s) => s.trim().toLowerCase());
    for (const part of parts) {
      if (!part) {
        throw new Error(`Invalid empty suite in --suite value "${token}" (valid: ${VALID_SUITE_HINT})`);
      }
      if (part === 'all') {
        includeAll = true;
      } else if (SUITE_ALIASES[part]) {
        for (const expanded of SUITE_ALIASES[part]) {
          if (!names.includes(expanded)) names.push(expanded);
        }
      } else if (VALID_SUITE_SET.has(part)) {
        if (!names.includes(part)) names.push(part);
      } else {
        throw new Error(`Unknown E2E suite "${part}" (valid: ${VALID_SUITE_HINT})`);
      }
    }
  }

  if (includeAll || names.length === 0) {
    return { suites: [...E2E_SUITES], suiteArg: 'all', isAll: true };
  }
  const isAll = names.length === E2E_SUITES.length && E2E_SUITES.every((s) => names.includes(s));
  return {
    suites: names,
    suiteArg: isAll ? 'all' : names.join(','),
    isAll,
  };
}

// Primary and downstream suites must return concrete, well-formed checks.
export function hasSuiteChecks(checks) {
  return Array.isArray(checks) && checks.length > 0 &&
    Array.from(checks).every((check) => check && typeof check.name === 'string' && check.name.length > 0 &&
      typeof check.ok === 'boolean');
}

export function requireSuiteChecks(suite, checks) {
  if (!hasSuiteChecks(checks)) throw new Error(`${suite}: suite returned no valid checks`);
  return checks;
}

export function formatSuiteLabel({ shard = null, suite = null } = {}) {
  const cleanShard = shard ? String(shard).trim() : '';
  const cleanSuite = suite ? String(suite).trim() : '';
  if (cleanShard && cleanSuite && cleanShard !== cleanSuite) {
    return `${cleanShard} (${cleanSuite})`;
  }
  return cleanShard || cleanSuite || '';
}

export function escapeAnnotationMessage(value) {
  return String(value ?? '')
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A');
}

export function escapeAnnotationProperty(value) {
  return escapeAnnotationMessage(value)
    .replace(/:/g, '%3A')
    .replace(/,/g, '%2C');
}

export function isChromeAlive(chrome) {
  return Boolean(chrome && chrome.exitCode === null && chrome.signalCode === null);
}

export function isFatalRunnerError(err) {
  return Boolean(
    err && (
      err.fatal === true ||
      err.code === 'E2E_TIMEOUT' ||
      err.code === 'E2E_CHROME_EXITED' ||
      err.code === 'E2E_SIGNAL'
    )
  );
}

export function capSignalScreenshotTimeoutMs(requestedMs, fallbackMs = DEFAULT_FAILURE_SCREENSHOT_MS) {
  const parsed = Number(requestedMs);
  const candidate = Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackMs;
  return Math.min(DEFAULT_SIGNAL_SCREENSHOT_MS, candidate);
}

/**
 * Tracks a single run-level timeout budget from `runStart` across all selected
 * suites and post-suite checks.
 */
export function createRunDeadline({ runStart = Date.now(), timeoutMs, now = Date.now } = {}) {
  const budgetMs = Number(timeoutMs);
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) {
    throw new Error(`Invalid run deadline timeoutMs: ${timeoutMs}`);
  }
  const deadlineAt = runStart + budgetMs;
  const remainingMs = () => Math.max(0, deadlineAt - now());
  const isExpired = () => now() >= deadlineAt;
  const makeTimeoutError = (label) => {
    const err = new Error(`${label} timed out after ${budgetMs}ms`);
    err.code = 'E2E_TIMEOUT';
    err.fatal = true;
    err.timeoutMs = budgetMs;
    return err;
  };
  const race = async (promise, label = 'E2E run') => {
    const guarded = Promise.resolve(promise);
    guarded.catch(() => {});
    const left = remainingMs();
    if (left <= 0) {
      throw makeTimeoutError(label);
    }
    let timer;
    const timeoutPromise = new Promise((_, rej) => {
      timer = setTimeout(() => rej(makeTimeoutError(label)), Math.min(left, 2147483647));
    });
    timeoutPromise.catch(() => {});
    try {
      return await Promise.race([guarded, timeoutPromise]);
    } finally {
      clearTimeout(timer);
    }
  };
  return { runStart, timeoutMs: budgetMs, deadlineAt, remainingMs, isExpired, race };
}

/**
 * Ensures failure diagnostics capture and emission run at most once even when
 * a timeout/error path and a termination signal overlap.
 */
export function createSingleFlightDiagnostics(recordFn) {
  let pending = null;
  return (options) => {
    if (!pending) {
      pending = Promise.resolve().then(() => recordFn(options));
    }
    return pending;
  };
}

export function describeDownstreamSkipReason({ chrome, pageErrors = [] } = {}) {
  const reasons = [];
  if (!isChromeAlive(chrome)) {
    if (!chrome) {
      reasons.push('Chrome process unavailable');
    } else if (chrome.signalCode) {
      reasons.push(`Chrome exited with signal ${chrome.signalCode}`);
    } else {
      reasons.push(`Chrome exited with code ${chrome.exitCode}`);
    }
  }
  if (pageErrors.length > 0) {
    reasons.push(`${pageErrors.length} page error(s) recorded`);
  }
  return reasons.length ? `skipped: ${reasons.join('; ')}` : null;
}

/**
 * Runs required downstream E2E suites (Sky Run, Startup Fault) when Chrome is
 * alive and no page errors were recorded. Explicitly tracks completion for each
 * required suite so any skipped or empty suite is recorded as a failure with
 * its skip reason rather than silently passing.
 */
export async function runRequiredDownstreamSuites({
  suites = [],
  chrome,
  pageErrors = [],
  report = null,
  onPhase = () => {},
  onSuiteResult = () => {},
}) {
  const checks = [];
  const suiteStatus = {};
  let allSuitesOk = true;

  for (const suite of suites) {
    const skipReason = describeDownstreamSkipReason({ chrome, pageErrors });
    if (skipReason) {
      const skippedCheck = {
        name: `${suite.label}: suite completed`,
        ok: false,
        detail: skipReason,
      };
      checks.push(skippedCheck);
      if (report) {
        report.total += 1;
        report.failed += 1;
      }
      suiteStatus[suite.id] = {
        completed: false,
        ok: false,
        skipReason,
        checks: [skippedCheck],
      };
      allSuitesOk = false;
      onSuiteResult({
        suite,
        completed: false,
        ok: false,
        skipReason,
        checks: [skippedCheck],
        elapsedMs: 0,
      });
      continue;
    }

    onPhase(suite.phase);
    const result = await suite.run();
    const suiteChecks = Array.isArray(result?.checks) ? result.checks : [];
    const hasChecks = hasSuiteChecks(suiteChecks);
    const recordedChecks = hasChecks
      ? suiteChecks
      : [{ name: `${suite.label}: suite completed`, ok: false, detail: 'suite returned no checks' }];
    const passedCount = recordedChecks.filter((c) => c.ok).length;
    const failedCount = recordedChecks.length - passedCount;
    const suiteOk = hasChecks && failedCount === 0;

    checks.push(...recordedChecks);
    if (report) {
      report.total += recordedChecks.length;
      report.passed += passedCount;
      report.failed += failedCount;
    }
    suiteStatus[suite.id] = {
      completed: hasChecks,
      ok: suiteOk,
      skipReason: hasChecks ? null : 'suite returned no checks',
      checks: recordedChecks,
    };
    if (!suiteOk) allSuitesOk = false;
    onSuiteResult({
      suite,
      completed: hasChecks,
      ok: suiteOk,
      skipReason: hasChecks ? null : 'suite returned no checks',
      checks: recordedChecks,
      elapsedMs: result?.elapsedMs ?? 0,
    });
  }

  const allCompleted = suites.every((suite) => suiteStatus[suite.id]?.completed === true);
  return {
    ok: allCompleted && allSuitesOk,
    allCompleted,
    checks,
    suiteStatus,
  };
}

/**
 * Best-effort PNG screenshot via CDP with a strict timeout.
 * Never throws and never hangs teardown if Chrome exited or is wedged.
 */
export async function captureFailureScreenshot({
  cdp,
  chrome,
  chromeExited,
  diagnosticsDir,
  timeoutMs = DEFAULT_FAILURE_SCREENSHOT_MS,
  fileName = 'failure.png',
}) {
  if (!diagnosticsDir) {
    return { screenshot: null, screenshotError: null };
  }
  if (!cdp) {
    return { screenshot: null, screenshotError: 'CDP session unavailable' };
  }
  if (!isChromeAlive(chrome)) {
    return { screenshot: null, screenshotError: 'Chrome already exited' };
  }

  let timer;
  const timeoutPromise = new Promise((_, rej) => {
    timer = setTimeout(() => rej(new Error(`Screenshot capture timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  const exitPromise = chromeExited
    ? chromeExited.then(() => { throw new Error('Chrome exited during screenshot capture'); })
    : new Promise(() => {});

  const capturePromise = Promise.resolve().then(() =>
    cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })
  );
  // Prevent unhandled rejections if the timeout or exit wins the race.
  capturePromise.catch(() => {});
  exitPromise.catch(() => {});

  try {
    const shot = await Promise.race([capturePromise, timeoutPromise, exitPromise]);
    if (!shot?.data) {
      return { screenshot: null, screenshotError: 'CDP returned empty screenshot data' };
    }
    mkdirSync(diagnosticsDir, { recursive: true });
    writeFileSync(join(diagnosticsDir, fileName), Buffer.from(shot.data, 'base64'));
    return { screenshot: fileName, screenshotError: null };
  } catch (err) {
    return { screenshot: null, screenshotError: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

export function buildDiagnosticsReport({
  reason = 'checks_failed',
  phase = 'unknown',
  suite = null,
  shard = null,
  error = null,
  report = null,
  skyChecks = [],
  pageErrors = [],
  httpErrors = [],
  stderrTail = '',
  elapsedMs = 0,
  screenshot = null,
  screenshotError = null,
}) {
  const allChecks = [...(report?.checks || []), ...(skyChecks || [])];
  const failedChecks = allChecks
    .filter((c) => !c.ok)
    .map((c) => ({ name: String(c.name || 'unnamed check'), detail: c.detail ? String(c.detail) : '' }));

  const total = typeof report?.total === 'number' ? report.total : allChecks.length;
  const passed = typeof report?.passed === 'number' ? report.passed : allChecks.filter((c) => c.ok).length;
  const failed = typeof report?.failed === 'number' ? report.failed : failedChecks.length;
  const cleanSuite = suite ? String(suite).trim() : null;
  const cleanShard = shard ? String(shard).trim() : null;

  return {
    ok: false,
    reason,
    phase,
    ...(cleanShard ? { shard: cleanShard } : {}),
    ...(cleanSuite ? { suite: cleanSuite } : {}),
    timestamp: new Date().toISOString(),
    elapsedMs: Math.max(0, Math.round(elapsedMs)),
    error: error ? String(error) : null,
    summary: { total, passed, failed },
    failedChecks,
    pageErrors: [...pageErrors],
    httpErrors: [...httpErrors],
    stderrTail: String(stderrTail || ''),
    screenshot,
    screenshotError,
  };
}

export function writeDiagnosticsJson(diagnosticsDir, payload, fileName = 'diagnostics.json') {
  if (!diagnosticsDir) return null;
  try {
    mkdirSync(diagnosticsDir, { recursive: true });
    const outPath = join(diagnosticsDir, fileName);
    writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    return outPath;
  } catch (err) {
    console.warn(`Warning: failed to write diagnostics JSON: ${err?.message || err}`);
    return null;
  }
}

export function formatAnnotations(payload, maxAnnotations = MAX_GITHUB_ANNOTATIONS) {
  const items = [];
  if (payload.error) {
    const label = payload.reason === 'timeout'
      ? 'E2E Timeout'
      : payload.reason === 'signal'
        ? 'E2E Signal'
        : 'E2E Runner Error';
    items.push({ title: label, message: `[${payload.phase}] ${payload.error}` });
  }
  for (const c of payload.failedChecks || []) {
    items.push({
      title: 'E2E Check Failed',
      message: `${c.name}${c.detail ? ` (${c.detail})` : ''}`,
    });
  }
  for (const e of payload.pageErrors || []) {
    items.push({ title: 'E2E Page Error', message: String(e) });
  }
  for (const e of payload.httpErrors || []) {
    items.push({ title: 'E2E HTTP Error', message: `HTTP ${e}` });
  }

  if (items.length === 0) {
    items.push({ title: 'E2E Failure', message: `Speedrun failed during phase "${payload.phase}"` });
  }

  const limit = Math.max(1, maxAnnotations);
  let selected = items;
  if (items.length > limit) {
    const keep = limit - 1;
    const omitted = items.length - keep;
    selected = [
      ...items.slice(0, keep),
      {
        title: 'E2E Failure Summary',
        message: `${omitted} additional failure(s) omitted; inspect the step summary and uploaded diagnostics artifact.`,
      },
    ];
  }

  return selected.map(
    ({ title, message }) => `::error title=${escapeAnnotationProperty(title)}::${escapeAnnotationMessage(message)}`
  );
}

function formatBulletList(items, formatItem) {
  const lines = [];
  const shown = items.slice(0, MAX_SUMMARY_ITEMS);
  for (const item of shown) lines.push(`- ${formatItem(item)}`);
  if (items.length > shown.length) {
    lines.push(`- _...and ${items.length - shown.length} more (see \`diagnostics.json\`)._`);
  }
  return lines.join('\n');
}

export function formatStepSummary(payload) {
  const label = formatSuiteLabel({ shard: payload.shard, suite: payload.suite });
  const heading = label
    ? `## Vibes E2E Failure Summary (${label})`
    : '## Vibes E2E Failure Summary';
  const lines = [
    heading,
    '',
    ...(label ? [`- **Shard / Suite:** \`${label}\``] : []),
    `- **Reason:** \`${payload.reason}\` (phase: \`${payload.phase}\`)`,
    `- **Elapsed:** ${payload.elapsedMs} ms`,
    `- **Checks:** ${payload.summary.passed}/${payload.summary.total} passed, ${payload.summary.failed} failed`,
    `- **Errors:** ${payload.pageErrors.length} page error(s), ${payload.httpErrors.length} HTTP error(s)`,
  ];

  if (payload.screenshot) {
    lines.push(`- **Failure screenshot:** \`${payload.screenshot}\` (uploaded in failure diagnostics artifact)`);
  } else if (payload.screenshotError) {
    lines.push(`- **Failure screenshot:** unavailable (${payload.screenshotError})`);
  }

  if (payload.error) {
    lines.push('', '### Runner Error', '', '```text', String(payload.error).replace(/```/g, '~~~'), '```');
  }

  if (payload.failedChecks.length) {
    lines.push(
      '',
      `### Failed Checks (${payload.failedChecks.length})`,
      '',
      formatBulletList(payload.failedChecks, (c) => `\`${c.name}\`${c.detail ? ` — ${c.detail}` : ''}`)
    );
  }

  if (payload.pageErrors.length) {
    lines.push(
      '',
      `### Page / Console Errors (${payload.pageErrors.length})`,
      '',
      formatBulletList(payload.pageErrors, (e) => `\`${String(e).replace(/`/g, "'")}\``)
    );
  }

  if (payload.httpErrors.length) {
    lines.push(
      '',
      `### HTTP Errors (${payload.httpErrors.length})`,
      '',
      formatBulletList(payload.httpErrors, (e) => `\`HTTP ${String(e).replace(/`/g, "'")}\``)
    );
  }

  if (payload.stderrTail && payload.stderrTail.trim()) {
    const safeStderr = payload.stderrTail.trim().replace(/```/g, '~~~');
    lines.push(
      '',
      '<details>',
      '<summary>Chrome stderr tail</summary>',
      '',
      '```text',
      safeStderr,
      '```',
      '',
      '</details>'
    );
  }

  lines.push('');
  return `${lines.join('\n')}\n`;
}

export function emitGitHubDiagnostics(
  payload,
  {
    env = process.env,
    log = console.log,
    appendFile = appendFileSync,
    maxAnnotations = MAX_GITHUB_ANNOTATIONS,
  } = {}
) {
  const annotations = env.GITHUB_ACTIONS === 'true' ? formatAnnotations(payload, maxAnnotations) : [];
  for (const line of annotations) log(line);

  let wroteSummary = false;
  if (env.GITHUB_STEP_SUMMARY) {
    try {
      appendFile(env.GITHUB_STEP_SUMMARY, formatStepSummary(payload), 'utf8');
      wroteSummary = true;
    } catch (err) {
      console.warn(`Warning: failed to append to GITHUB_STEP_SUMMARY: ${err?.message || err}`);
    }
  }
  return { annotations, wroteSummary };
}
