#!/usr/bin/env node
// Discovers and runs every pure-Node (.mjs) and Python (test_*.py) unit test
// in test/ in parallel, then runs test/speedrun.mjs as the browser E2E phase
// (unless --unit is passed).
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { isMainEntry } from './cli.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const DEFAULT_TEST_DIR = join(ROOT, 'test');

// Non-test modules placed directly in test/ that must never be executed or
// counted as unit test suites. Shared helpers should live under test/helpers/
// or use the *.helper.mjs, *-loader.mjs, or *E2E.mjs filename suffixes.
export const EXCLUDED_UNIT_FILES = new Set([
  'speedrun.mjs',
  'helpers.mjs',
  'three-loader.mjs',
]);

export const EXCLUDED_UNIT_SUFFIXES = [
  'E2E.mjs',
  '.helper.mjs',
  '-loader.mjs',
];

export function isUnitTestFile(name) {
  if (EXCLUDED_UNIT_FILES.has(name)) return false;
  if (name.startsWith('test_') && name.endsWith('.py')) return true;
  if (!name.endsWith('.mjs')) return false;
  return !EXCLUDED_UNIT_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

export function discoverUnitTests(testDir = DEFAULT_TEST_DIR) {
  return readdirSync(testDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isUnitTestFile(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function parseArgs(argv) {
  let unitOnly = false;
  let testDir = DEFAULT_TEST_DIR;
  const speedrunArgs = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--unit') {
      unitOnly = true;
    } else if (arg === '--test-dir') {
      const next = argv[++i];
      if (!next) throw new Error('--test-dir requires a directory path');
      testDir = resolve(next);
    } else if (arg.startsWith('--test-dir=')) {
      const value = arg.slice('--test-dir='.length);
      if (!value) throw new Error('--test-dir requires a directory path');
      testDir = resolve(value);
    } else {
      speedrunArgs.push(arg);
    }
  }

  return { unitOnly, testDir, speedrunArgs };
}

function resolveConcurrency() {
  const raw = process.env.TEST_CONCURRENCY?.trim();
  if (raw && /^\d+$/.test(raw)) {
    const parsed = Number(raw);
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
  }
  return Math.max(1, Math.min(4, availableParallelism()));
}

function formatFailure(result) {
  if (result.error) return `error: ${result.error.message}`;
  if (result.signal) return `signal ${result.signal}`;
  return `exit ${result.code}`;
}

function runUnitTest(testDir, file) {
  return new Promise((resolveRun) => {
    const start = performance.now();
    const isPython = file.endsWith('.py');
    const command = isPython ? 'python3' : process.execPath;
    const args = isPython
      ? ['-B', '-m', 'unittest', 'discover', '-s', testDir, '-p', file, '-v']
      : [join(testDir, file)];
    const child = spawn(command, args, {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    let settled = false;

    child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk) => stderrChunks.push(chunk));

    const finish = (code, signal, error = null) => {
      if (settled) return;
      settled = true;
      resolveRun({
        file,
        code,
        signal,
        error,
        ok: !error && code === 0 && signal === null,
        durationMs: Math.round(performance.now() - start),
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    };

    child.on('error', (error) => finish(null, null, error));
    child.on('close', (code, signal) => finish(code, signal));
  });
}

// Known heavy unit suites dispatched first in runUnitPool so multi-worker runs
// avoid long serial tails, while discoverUnitTests stays alphabetically sorted.
export const HEAVY_UNIT_TESTS = [
  'hooksPreCommit.mjs',
  'hooksPreCommitAssets.mjs',
  'hooksPreCommitSecurity.mjs',
  'hooksPrePush.mjs',
  'hooksInstaller.mjs',
  'check.mjs',
  'wildlife.mjs',
  'lazyBoot.mjs',
  'field.mjs',
  'bundle.mjs',
];

const HEAVY_UNIT_PRIORITY = new Map(
  HEAVY_UNIT_TESTS.map((name, index) => [name, index]),
);

export function orderUnitTestsForExecution(files) {
  const heavy = [];
  const regular = [];
  for (const file of files) {
    if (HEAVY_UNIT_PRIORITY.has(file)) {
      heavy.push(file);
    } else {
      regular.push(file);
    }
  }
  heavy.sort((a, b) => HEAVY_UNIT_PRIORITY.get(a) - HEAVY_UNIT_PRIORITY.get(b));
  return [...heavy, ...regular];
}

async function runUnitPool(testDir, files, concurrency) {
  const queue = orderUnitTestsForExecution(files);
  const results = [];
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < queue.length) {
      const file = queue[nextIndex++];
      const result = await runUnitTest(testDir, file);
      results.push(result);
      if (result.ok) {
        console.log(`PASS test/${result.file} (${result.durationMs}ms)`);
      } else {
        console.error(`FAIL test/${result.file} (${formatFailure(result)}, ${result.durationMs}ms)`);
      }
    }
  }

  const workerCount = Math.min(concurrency, queue.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function runSpeedrun(testDir, extraArgs) {
  return new Promise((resolveRun) => {
    const start = performance.now();
    const child = spawn(process.execPath, [join(testDir, 'speedrun.mjs'), ...extraArgs], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    let settled = false;

    const finish = (code, signal, error = null) => {
      if (settled) return;
      settled = true;
      resolveRun({
        file: 'speedrun.mjs',
        code,
        signal,
        error,
        ok: !error && code === 0 && signal === null,
        durationMs: Math.round(performance.now() - start),
      });
    };

    child.on('error', (error) => finish(null, null, error));
    child.on('close', (code, signal) => finish(code, signal));
  });
}

async function main() {
  const { unitOnly, testDir, speedrunArgs } = parseArgs(process.argv.slice(2));
  const unitFiles = discoverUnitTests(testDir);

  const concurrency = resolveConcurrency();
  console.log(`Running ${unitFiles.length} unit tests (concurrency ${concurrency})...`);

  const unitStart = performance.now();
  const unitResults = await runUnitPool(testDir, unitFiles, concurrency);
  const unitElapsedMs = Math.round(performance.now() - unitStart);

  const failedUnits = unitResults
    .filter((result) => !result.ok)
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

  for (const result of failedUnits) {
    console.error(`\n--- FAIL test/${result.file} (${formatFailure(result)}, ${result.durationMs}ms) ---`);
    if (result.stdout) process.stderr.write(result.stdout.endsWith('\n') ? result.stdout : `${result.stdout}\n`);
    if (result.stderr) process.stderr.write(result.stderr.endsWith('\n') ? result.stderr : `${result.stderr}\n`);
  }

  const passedUnits = unitFiles.length - failedUnits.length;
  console.log(
    `${passedUnits}/${unitFiles.length} unit tests passed in ${(unitElapsedMs / 1000).toFixed(2)}s`,
  );

  const failedSuites = failedUnits.map((result) => `test/${result.file}`);

  if (!unitOnly) {
    console.log('\nRunning test/speedrun.mjs...');
    const e2eResult = await runSpeedrun(testDir, speedrunArgs);
    if (e2eResult.ok) {
      console.log(`PASS test/speedrun.mjs (${(e2eResult.durationMs / 1000).toFixed(2)}s)`);
    } else {
      console.error(
        `FAIL test/speedrun.mjs (${formatFailure(e2eResult)}, ${(e2eResult.durationMs / 1000).toFixed(2)}s)`,
      );
      failedSuites.push('test/speedrun.mjs');
    }
  }

  if (failedSuites.length > 0) {
    console.error(`\nFailed suites (${failedSuites.length}):`);
    for (const suite of failedSuites) console.error(`- ${suite}`);
    process.exit(1);
  }

  process.exit(0);
}

const isMain = isMainEntry(process.argv[1], import.meta.url);
if (isMain) {
  main().catch((error) => {
    console.error(error?.message || error);
    process.exit(1);
  });
}
