#!/usr/bin/env node
// Discovers and runs every pure-Node unit test in test/ in parallel,
// then runs test/speedrun.mjs as the browser E2E phase (unless --unit is passed).
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const TEST_DIR = join(ROOT, 'test');

const args = process.argv.slice(2);
const unitOnly = args.includes('--unit');
const speedrunArgs = args.filter((arg) => arg !== '--unit');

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

function runUnitTest(file) {
  return new Promise((resolveRun) => {
    const start = performance.now();
    const child = spawn(process.execPath, [join(TEST_DIR, file)], {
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

async function runUnitPool(files, concurrency) {
  const results = [];
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < files.length) {
      const file = files[nextIndex++];
      const result = await runUnitTest(file);
      results.push(result);
      if (result.ok) {
        console.log(`PASS test/${result.file} (${result.durationMs}ms)`);
      } else {
        console.error(`FAIL test/${result.file} (${formatFailure(result)}, ${result.durationMs}ms)`);
      }
    }
  }

  const workerCount = Math.min(concurrency, files.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function runSpeedrun(extraArgs) {
  return new Promise((resolveRun) => {
    const start = performance.now();
    const child = spawn(process.execPath, [join(TEST_DIR, 'speedrun.mjs'), ...extraArgs], {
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

const unitFiles = readdirSync(TEST_DIR, { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
  .map((entry) => entry.name)
  .filter((name) => name !== 'speedrun.mjs' && !name.endsWith('E2E.mjs'))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

const concurrency = resolveConcurrency();
console.log(`Running ${unitFiles.length} unit tests (concurrency ${concurrency})...`);

const unitStart = performance.now();
const unitResults = await runUnitPool(unitFiles, concurrency);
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
  const e2eResult = await runSpeedrun(speedrunArgs);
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
