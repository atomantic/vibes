import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { discoverUnitTests, isUnitTestFile, orderUnitTestsForExecution } from '../scripts/test.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const RUNNER_PATH = join(ROOT, 'scripts', 'test.mjs');

// Direct contract checks for helper exclusions
assert.equal(isUnitTestFile('flight.mjs'), true);
assert.equal(isUnitTestFile('helpers.mjs'), false);
assert.equal(isUnitTestFile('hooks.helper.mjs'), false);
assert.equal(isUnitTestFile('three-loader.mjs'), false);
assert.equal(isUnitTestFile('custom-loader.mjs'), false);
assert.equal(isUnitTestFile('fixture.helper.mjs'), false);
assert.equal(isUnitTestFile('skyRunE2E.mjs'), false);
assert.equal(isUnitTestFile('speedrun.mjs'), false);
assert.equal(isUnitTestFile('notes.md'), false);
assert.equal(isUnitTestFile('test_blender_glb_helpers.py'), true);
assert.equal(isUnitTestFile('py_helper.py'), false);
assert.equal(isUnitTestFile('blender_glb_helpers.py'), false);
assert.equal(isUnitTestFile('helper_test.py'), false);

// Real test/ directory discovery excludes E2E and helper modules
const repoTests = discoverUnitTests();
assert.ok(repoTests.includes('flight.mjs'), 'should discover real unit tests');
assert.ok(repoTests.includes('testRunner.mjs'), 'should discover testRunner.mjs');
assert.ok(repoTests.includes('test_blender_glb_helpers.py'), 'should discover Python unit tests');
assert.ok(repoTests.includes('hooksInstaller.mjs'), 'should discover hooksInstaller.mjs');
assert.ok(repoTests.includes('hooksPreCommit.mjs'), 'should discover hooksPreCommit.mjs');
assert.ok(repoTests.includes('hooksPreCommitAssets.mjs'), 'should discover hooksPreCommitAssets.mjs');
assert.ok(repoTests.includes('hooksPreCommitSecurity.mjs'), 'should discover hooksPreCommitSecurity.mjs');
assert.ok(repoTests.includes('hooksPrePush.mjs'), 'should discover hooksPrePush.mjs');
assert.ok(!repoTests.includes('hooks.helper.mjs'), 'should exclude hooks.helper.mjs');
assert.ok(!repoTests.includes('speedrun.mjs'), 'should exclude speedrun.mjs');
assert.ok(!repoTests.includes('helpers.mjs'), 'should exclude helpers.mjs');
assert.ok(!repoTests.includes('three-loader.mjs'), 'should exclude three-loader.mjs');
assert.ok(
  repoTests.every((file) => !file.endsWith('E2E.mjs')),
  'should exclude *E2E.mjs helpers',
);

// Execution ordering prioritizes split hook suites ahead of fast alphabetical tests
// without mutating or changing discoverUnitTests()'s alphabetical order.
const sampleAlphabetical = [
  'actionLock.mjs',
  'audio.mjs',
  'hooksInstaller.mjs',
  'hooksPreCommit.mjs',
  'hooksPreCommitAssets.mjs',
  'hooksPreCommitSecurity.mjs',
  'hooksPrePush.mjs',
  'util.mjs',
];
const ordered = orderUnitTestsForExecution(sampleAlphabetical);
assert.deepEqual(
  ordered,
  [
    'hooksPreCommit.mjs',
    'hooksPreCommitAssets.mjs',
    'hooksPreCommitSecurity.mjs',
    'hooksPrePush.mjs',
    'hooksInstaller.mjs',
    'actionLock.mjs',
    'audio.mjs',
    'util.mjs',
  ],
);
assert.deepEqual(
  sampleAlphabetical,
  [
    'actionLock.mjs',
    'audio.mjs',
    'hooksInstaller.mjs',
    'hooksPreCommit.mjs',
    'hooksPreCommitAssets.mjs',
    'hooksPreCommitSecurity.mjs',
    'hooksPrePush.mjs',
    'util.mjs',
  ],
  'orderUnitTestsForExecution must not mutate its input array',
);

// End-to-end regression fixture proving imported helpers are never executed or counted,
// while real test failures still produce a non-zero exit code and buffered output.
const fixtureDir = mkdtempSync(join(tmpdir(), 'solistation-test-runner-'));
try {
  mkdirSync(join(fixtureDir, 'helpers'));

  // Helper modules matching PR #384 and the documented helper contract.
  // Each throws if executed directly as a top-level script, so accidental execution fails loudly.
  const guardMain = `import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const isMainEntry = (argv1, metaUrl) => {
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  try {
    return realpathSync(argv1) === realpathSync(selfPath);
  } catch {
    return resolve(argv1) === selfPath;
  }
};
if (isMainEntry(process.argv[1], import.meta.url)) {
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
  writeFileSync(
    join(fixtureDir, 'py_helper.py'),
    `if __name__ == '__main__':\n    raise SystemExit('Helper module must not be executed as a standalone test')\n\n\ndef python_helper_value():\n    return 41\n`,
  );

  // Real unit tests that import from the helper modules above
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
  writeFileSync(
    join(fixtureDir, 'test_passing.py'),
    `import unittest
from py_helper import python_helper_value


class PassingPythonTest(unittest.TestCase):
    def test_helper_value(self):
        self.assertEqual(python_helper_value() + 1, 42)
`,
  );

  assert.deepEqual(discoverUnitTests(fixtureDir), ['passing.mjs', 'test_passing.py']);

  const passRun = spawnSync(
    process.execPath,
    [RUNNER_PATH, '--unit', '--test-dir', fixtureDir],
    { cwd: ROOT, encoding: 'utf8' },
  );
  assert.equal(passRun.status, 0, `expected exit 0, got ${passRun.status}\n${passRun.stdout}\n${passRun.stderr}`);
  assert.match(passRun.stdout, /Running 2 unit tests/);
  assert.match(passRun.stdout, /PASS test\/passing\.mjs/);
  assert.match(passRun.stdout, /PASS test\/test_passing\.py/);
  assert.match(passRun.stdout, /2\/2 unit tests passed/);
  assert.equal(existsSync(join(fixtureDir, '__pycache__')), false, 'python3 -B should not write __pycache__');
  const excludedHelpers = [
    'helpers.mjs',
    'three-loader.mjs',
    'fixture.helper.mjs',
    'sampleE2E.mjs',
    'speedrun.mjs',
    'nested.mjs',
    'py_helper.py',
  ];
  for (const excluded of excludedHelpers) {
    assert.ok(
      !passRun.stdout.includes(excluded),
      `excluded helper ${excluded} must not appear in runner output:\n${passRun.stdout}`,
    );
  }

  // Add actual failing unit tests (JS and Python) and verify non-zero exit + buffered output + accurate count
  writeFileSync(
    join(fixtureDir, 'failing.mjs'),
    `console.log('diagnostic stdout from failing test');
console.error('boom: deliberate failure');
process.exit(1);
`,
  );
  writeFileSync(
    join(fixtureDir, 'test_failing.py'),
    `import unittest


class FailingPythonTest(unittest.TestCase):
    def test_deliberate_failure(self):
        print('diagnostic stdout from failing python test')
        self.fail('boom: deliberate python failure')
`,
  );

  assert.deepEqual(
    discoverUnitTests(fixtureDir),
    ['failing.mjs', 'passing.mjs', 'test_failing.py', 'test_passing.py'],
  );

  const failRun = spawnSync(
    process.execPath,
    [RUNNER_PATH, '--unit', '--test-dir', fixtureDir],
    { cwd: ROOT, encoding: 'utf8' },
  );
  assert.equal(failRun.status, 1, `expected exit 1, got ${failRun.status}`);
  assert.match(failRun.stdout, /Running 4 unit tests/);
  assert.match(failRun.stdout, /PASS test\/passing\.mjs/);
  assert.match(failRun.stdout, /PASS test\/test_passing\.py/);
  assert.match(failRun.stdout, /2\/4 unit tests passed/);
  assert.match(failRun.stderr, /FAIL test\/failing\.mjs/);
  assert.match(failRun.stderr, /diagnostic stdout from failing test/);
  assert.match(failRun.stderr, /boom: deliberate failure/);
  assert.match(failRun.stderr, /FAIL test\/test_failing\.py/);
  assert.match(failRun.stderr, /diagnostic stdout from failing python test/);
  assert.match(failRun.stderr, /boom: deliberate python failure/);
  assert.match(failRun.stderr, /Failed suites \(2\):\n- test\/failing\.mjs\n- test\/test_failing\.py/);
  for (const excluded of excludedHelpers) {
    assert.ok(
      !failRun.stdout.includes(excluded) && !failRun.stderr.includes(excluded),
      `excluded helper ${excluded} must not be counted during failing run`,
    );
  }

  // Without --unit, speedrun.mjs still runs after unit failures and all failures are reported
  const fullRun = spawnSync(
    process.execPath,
    [RUNNER_PATH, '--test-dir', fixtureDir],
    { cwd: ROOT, encoding: 'utf8' },
  );
  assert.equal(fullRun.status, 1, `expected exit 1, got ${fullRun.status}`);
  assert.match(fullRun.stdout, /Running test\/speedrun\.mjs\.\.\./);
  assert.match(fullRun.stderr, /FAIL test\/speedrun\.mjs/);
  assert.match(
    fullRun.stderr,
    /Failed suites \(3\):\n- test\/failing\.mjs\n- test\/test_failing\.py\n- test\/speedrun\.mjs/,
  );
} finally {
  rmSync(fixtureDir, { recursive: true, force: true });
}

console.log('testRunner: all checks passed');
