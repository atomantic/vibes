// Pure-Node checks for .githooks/pre-push (sections 6 through 11).
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHookTestContext } from './hooks.helper.mjs';

const { base, cleanEnv, git, check, writePkg, setupHookRepo, cleanup, finish } =
  createHookTestContext('solistation-hooks-pre-push-');

try {
  const { repo } = setupHookRepo({
    withRemote: true,
    executableHooks: true,
    configureHooksPath: true,
    bootstrap: true,
  });

  // 6. pre-push fails loudly on main when CHROME_PATH is missing
  const noChromeEnv = { ...cleanEnv, CHROME_PATH: join(base, 'no-such-chrome') };
  const missingChrome = git(repo, ['push', 'origin', 'main'], { env: noChromeEnv });
  check(
    'pre-push fails loudly on main when Chrome is missing',
    missingChrome.status !== 0 && missingChrome.stderr.includes('CHROME_PATH'),
    missingChrome.stderr,
  );

  // Use a real executable stub for CHROME_PATH in subsequent push tests
  const fakeChrome = join(base, 'fake-chrome');
  writeFileSync(fakeChrome, '#!/usr/bin/env sh\nexit 0\n');
  if (process.platform !== 'win32') chmodSync(fakeChrome, 0o755);
  const chromeEnv = { ...cleanEnv, CHROME_PATH: fakeChrome };

  // 7. pre-push aborts main push when npm run check fails
  writePkg(repo, 'node -e "process.exit(1)"', 'node -e "process.exit(0)"', 'node -e "process.exit(0)"');
  git(repo, ['add', 'package.json']);
  git(repo, ['commit', '-m', 'test: failing check']);
  const failCheckPush = git(repo, ['push', 'origin', 'main'], { env: chromeEnv });
  check('pre-push aborts main push when npm run check fails', failCheckPush.status !== 0);

  // 7b. pre-push aborts main push when npm run verify:site fails (before running npm test)
  const skippedTestMarker = join(base, 'skipped-test-ran');
  writeFileSync(
    join(repo, 'mark-skipped-test.mjs'),
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(skippedTestMarker)}, '1');\n`,
  );
  writePkg(repo, 'node -e "process.exit(0)"', 'node -e "process.exit(1)"', 'node mark-skipped-test.mjs');
  git(repo, ['add', 'package.json', 'mark-skipped-test.mjs']);
  git(repo, ['commit', '-m', 'test: failing verify:site']);
  const failVerifyMainPush = git(repo, ['push', 'origin', 'main'], { env: chromeEnv });
  check(
    'pre-push aborts main push when npm run verify:site fails before running npm test',
    failVerifyMainPush.status !== 0 &&
      failVerifyMainPush.stderr.includes('verify:site') &&
      !existsSync(skippedTestMarker),
    failVerifyMainPush.stderr,
  );

  // 8. pre-push aborts main push when npm test fails
  writePkg(repo, 'node -e "process.exit(0)"', 'node -e "process.exit(0)"', 'node -e "process.exit(1)"');
  git(repo, ['add', 'package.json']);
  git(repo, ['commit', '-m', 'test: failing test']);
  const failTestPush = git(repo, ['push', 'origin', 'main'], { env: chromeEnv });
  check('pre-push aborts main push when npm test fails', failTestPush.status !== 0);

  // 9. pre-push aborts non-main branch push when npm run verify:site fails
  git(repo, ['checkout', '-b', 'feature/fast-push']);
  writePkg(repo, 'node -e "process.exit(0)"', 'node -e "process.exit(1)"', 'node -e "process.exit(1)"');
  git(repo, ['add', 'package.json']);
  git(repo, ['commit', '-m', 'test: failing verify:site on feature branch']);
  const failVerifyFeatPush = git(repo, ['push', 'origin', 'feature/fast-push'], { env: noChromeEnv });
  check(
    'pre-push aborts non-main branch when npm run verify:site fails',
    failVerifyFeatPush.status !== 0 && failVerifyFeatPush.stderr.includes('verify:site'),
    failVerifyFeatPush.stderr,
  );

  // 9b. pre-push allows feature branch push when check and verify:site pass (without Chrome, even if npm test fails)
  const featVerifyMarker = join(base, 'feat-verify-ran');
  writeFileSync(
    join(repo, 'mark-feat-verify.mjs'),
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(featVerifyMarker)}, '1');\n`,
  );
  writePkg(repo, 'node -e "process.exit(0)"', 'node mark-feat-verify.mjs', 'node -e "process.exit(1)"');
  git(repo, ['add', 'package.json', 'mark-feat-verify.mjs']);
  git(repo, ['commit', '-m', 'test: passing check and verify:site on feature branch']);
  const featPush = git(repo, ['push', 'origin', 'feature/fast-push'], { env: noChromeEnv });
  check(
    'pre-push allows non-main branch when npm run check and verify:site pass without Chrome',
    featPush.status === 0 && existsSync(featVerifyMarker),
    featPush.stderr,
  );

  // 10. pre-push skips checks on branch deletion (even when scripts would fail)
  writePkg(repo, 'node -e "process.exit(1)"', 'node -e "process.exit(1)"', 'node -e "process.exit(1)"');
  git(repo, ['add', 'package.json']);
  git(repo, ['commit', '-m', 'test: failing scripts before branch deletion']);
  const deletePush = git(repo, ['push', 'origin', '--delete', 'feature/fast-push'], { env: noChromeEnv });
  check('pre-push skips checks on branch deletion', deletePush.status === 0, deletePush.stderr);

  // 11. pre-push succeeds on main when check, verify:site, and npm test all pass
  git(repo, ['checkout', 'main']);
  const verifyMarker = join(base, 'verify-site-ran');
  const testMarker = join(base, 'test-ran');
  writeFileSync(
    join(repo, 'mark-verify.mjs'),
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(verifyMarker)}, '1');\n`,
  );
  writeFileSync(
    join(repo, 'mark.mjs'),
    `import assert from 'node:assert/strict';\nimport { writeFileSync } from 'node:fs';\nassert.deepEqual(process.argv.slice(2), ['--suite', 'all']);\nassert.equal(process.env.E2E_SUITE, 'touch');\nwriteFileSync(${JSON.stringify(testMarker)}, '1');\n`,
  );
  writePkg(repo, 'node -e "process.exit(0)"', 'node mark-verify.mjs', 'node mark.mjs');
  git(repo, ['add', 'package.json', 'mark-verify.mjs', 'mark.mjs']);
  git(repo, ['commit', '-m', 'test: passing check, verify:site, and test']);
  const okMainPush = git(repo, ['push', 'origin', 'main'], { env: { ...chromeEnv, E2E_SUITE: 'touch' } });
  check(
    'pre-push passes on main and explicitly runs all E2E despite inherited partial-suite env',
    okMainPush.status === 0 && existsSync(verifyMarker) && existsSync(testMarker),
    okMainPush.stderr,
  );
} finally {
  cleanup();
}

finish();
