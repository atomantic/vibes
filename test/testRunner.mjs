import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { discoverUnitTests, isUnitTestFile } from '../scripts/test.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const RUNNER_PATH = join(ROOT, 'scripts', 'test.mjs');

// Direct contract checks for helper exclusions
assert.equal(isUnitTestFile('flight.mjs'), true);
assert.equal(isUnitTestFile('helpers.mjs'), false);
assert.equal(isUnitTestFile('three-loader.mjs'), false);
assert.equal(isUnitTestFile('custom-loader.mjs'), false);
assert.equal(isUnitTestFile('fixture.helper.mjs'), false);
assert.equal(isUnitTestFile('skyRunE2E.mjs'), false);
assert.equal(isUnitTestFile('speedrun.mjs'), false);
assert.equal(isUnitTestFile('notes.md'), false);

// Real test/ directory discovery excludes E2E and helper modules
const repoTests = discoverUnitTests();
assert.ok(repoTests.includes('flight.mjs'), 'should discover real unit tests');
assert.ok(repoTests.includes('testRunner.mjs'), 'should discover testRunner.mjs');
assert.ok(!repoTests.includes('speedrun.mjs'), 'should exclude speedrun.mjs');
assert.ok(!repoTests.includes('helpers.mjs'), 'should exclude helpers.mjs');
assert.ok(!repoTests.includes('three-loader.mjs'), 'should exclude three-loader.mjs');
assert.ok(
  repoTests.every((file) => !file.endsWith('E2E.mjs')),
  'should exclude *E2E.mjs helpers',
);

// End-to-end regression fixture proving imported helpers are never executed or counted,
// while real test failures still produce a non-zero exit code and buffered output.
const fixtureDir = mkdtempSync(join(tmpdir(), 'solistation-test-runner-'));
try {
  mkdirSync(join(fixtureDir, 'helpers'));

  // Helper modules matching PR #384 and the documented helper contract.
  // Each throws if executed directly as a top-level script, so accidental execution fails loudly.
  const guardMain = `import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  throw new Error('Helper module must not be executed as a standalone test');
}
`;

  writeFileSync(
    join(fixtureDir, 'helpers.mjs'),
    `${guardMain}export function mockHelperValue() { return 40; }\n`,
  );
  writeFileSync(
    join(fixtureDir, 'three-loader.mjs'),
    `${guardMain}export function resolve(specifier, ctx, next) { return next(specifier, ctx); }\n`,
  );
  writeFileSync(
    join(fixtureDir, 'fixture.helper.mjs'),
    `${guardMain}export function addOne(n) { return n + 1; }\n`,
  );
  writeFileSync(
    join(fixtureDir, 'sampleE2E.mjs'),
    `${guardMain}export function runE2E() {}\n`,
  );
  writeFileSync(
    join(fixtureDir, 'speedrun.mjs'),
    `process.exit(1);\n`,
  );
  writeFileSync(
    join(fixtureDir, 'helpers', 'nested.mjs'),
    `${guardMain}export function nestedBonus() { return 1; }\n`,
  );

  // Real unit test that imports from the helper modules above
  writeFileSync(
    join(fixtureDir, 'passing.mjs'),
    `import assert from 'node:assert/strict';
import { mockHelperValue } from './helpers.mjs';
import { addOne } from './fixture.helper.mjs';
import { nestedBonus } from './helpers/nested.mjs';
assert.equal(addOne(mockHelperValue()) + nestedBonus(), 42);
console.log('passing fixture ok');
`,
  );

  assert.deepEqual(discoverUnitTests(fixtureDir), ['passing.mjs']);

  const passRun = spawnSync(
    process.execPath,
    [RUNNER_PATH, '--unit', '--test-dir', fixtureDir],
    { cwd: ROOT, encoding: 'utf8' },
  );
  assert.equal(passRun.status, 0, `expected exit 0, got ${passRun.status}\n${passRun.stdout}\n${passRun.stderr}`);
  assert.match(passRun.stdout, /Running 1 unit tests/);
  assert.match(passRun.stdout, /PASS test\/passing\.mjs/);
  assert.match(passRun.stdout, /1\/1 unit tests passed/);
  for (const excluded of ['helpers.mjs', 'three-loader.mjs', 'fixture.helper.mjs', 'sampleE2E.mjs', 'speedrun.mjs', 'nested.mjs']) {
    assert.ok(
      !passRun.stdout.includes(excluded),
      `excluded helper ${excluded} must not appear in runner output:\n${passRun.stdout}`,
    );
  }

  // Add an actual failing unit test and verify non-zero exit + buffered output + accurate count
  writeFileSync(
    join(fixtureDir, 'failing.mjs'),
    `console.log('diagnostic stdout from failing test');
console.error('boom: deliberate failure');
process.exit(1);
`,
  );

  assert.deepEqual(discoverUnitTests(fixtureDir), ['failing.mjs', 'passing.mjs']);

  const failRun = spawnSync(
    process.execPath,
    [RUNNER_PATH, '--unit', '--test-dir', fixtureDir],
    { cwd: ROOT, encoding: 'utf8' },
  );
  assert.equal(failRun.status, 1, `expected exit 1, got ${failRun.status}`);
  assert.match(failRun.stdout, /Running 2 unit tests/);
  assert.match(failRun.stdout, /PASS test\/passing\.mjs/);
  assert.match(failRun.stdout, /1\/2 unit tests passed/);
  assert.match(failRun.stderr, /FAIL test\/failing\.mjs/);
  assert.match(failRun.stderr, /diagnostic stdout from failing test/);
  assert.match(failRun.stderr, /boom: deliberate failure/);
  assert.match(failRun.stderr, /Failed suites \(1\):\n- test\/failing\.mjs/);
  for (const excluded of ['helpers.mjs', 'three-loader.mjs', 'fixture.helper.mjs', 'sampleE2E.mjs', 'speedrun.mjs', 'nested.mjs']) {
    assert.ok(
      !failRun.stdout.includes(excluded) && !failRun.stderr.includes(excluded),
      `excluded helper ${excluded} must not be counted during failing run`,
    );
  }

  // Without --unit, speedrun.mjs still runs after unit failures and both failures are reported
  const fullRun = spawnSync(
    process.execPath,
    [RUNNER_PATH, '--test-dir', fixtureDir],
    { cwd: ROOT, encoding: 'utf8' },
  );
  assert.equal(fullRun.status, 1, `expected exit 1, got ${fullRun.status}`);
  assert.match(fullRun.stdout, /Running test\/speedrun\.mjs\.\.\./);
  assert.match(fullRun.stderr, /FAIL test\/speedrun\.mjs/);
  assert.match(fullRun.stderr, /Failed suites \(2\):\n- test\/failing\.mjs\n- test\/speedrun\.mjs/);
} finally {
  rmSync(fixtureDir, { recursive: true, force: true });
}

console.log('testRunner: all checks passed');
