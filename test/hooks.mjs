// Pure-Node checks for scripts/install-hooks.mjs and .githooks/{pre-commit,pre-push}.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const INSTALLER = join(ROOT, 'scripts', 'install-hooks.mjs');
const PRE_COMMIT_SRC = join(ROOT, '.githooks', 'pre-commit');
const PRE_PUSH_SRC = join(ROOT, '.githooks', 'pre-push');

const cleanEnv = { ...process.env };
delete cleanEnv.CI;
delete cleanEnv.GITHUB_ACTIONS;
delete cleanEnv.CHROME_PATH;

const run = (cmd, args, opts = {}) =>
  spawnSync(cmd, args, {
    encoding: 'utf8',
    env: cleanEnv,
    ...opts,
  });

const git = (cwd, args, opts = {}) =>
  run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd,
    ...opts,
  });

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? ` — ${detail}` : ''}`);
};

const base = mkdtempSync(join(tmpdir(), 'solistation-hooks-'));

try {
  // 1. Installer exits 0 in CI without touching git config
  const ciRepo = join(base, 'ci-repo');
  mkdirSync(join(ciRepo, '.githooks'), { recursive: true });
  git(ciRepo, ['init', '-b', 'main']);
  const ciRes = run(process.execPath, [INSTALLER], {
    cwd: ciRepo,
    env: { ...cleanEnv, CI: 'true' },
  });
  const ciCfg = git(ciRepo, ['config', '--local', '--get', 'core.hooksPath']);
  check('installer exits 0 in CI', ciRes.status === 0 && ciCfg.status !== 0, `status=${ciRes.status} cfg=${ciCfg.stdout.trim()}`);

  // 2. Installer exits 0 outside a git repository
  const nonGit = join(base, 'non-git');
  mkdirSync(nonGit, { recursive: true });
  const nonGitRes = run(process.execPath, [INSTALLER], { cwd: nonGit });
  check('installer exits 0 outside a git repo', nonGitRes.status === 0);

  // 3. Installer sets core.hooksPath and makes hook files executable
  const repo = join(base, 'repo');
  const remote = join(base, 'remote.git');
  mkdirSync(join(repo, '.githooks'), { recursive: true });
  copyFileSync(PRE_COMMIT_SRC, join(repo, '.githooks', 'pre-commit'));
  copyFileSync(PRE_PUSH_SRC, join(repo, '.githooks', 'pre-push'));
  if (process.platform !== 'win32') {
    chmodSync(join(repo, '.githooks', 'pre-commit'), 0o644);
    chmodSync(join(repo, '.githooks', 'pre-push'), 0o644);
  }
  git(repo, ['init', '-b', 'main']);
  git(base, ['init', '--bare', remote]);
  git(repo, ['remote', 'add', 'origin', remote]);

  const installRes = run(process.execPath, [INSTALLER], { cwd: repo });
  const hooksPath = git(repo, ['config', '--get', 'core.hooksPath']).stdout.trim();
  const preCommitExec =
    process.platform === 'win32' || (statSync(join(repo, '.githooks', 'pre-commit')).mode & 0o111) !== 0;
  const prePushExec =
    process.platform === 'win32' || (statSync(join(repo, '.githooks', 'pre-push')).mode & 0o111) !== 0;
  check(
    'installer configures core.hooksPath and chmods hooks',
    installRes.status === 0 && hooksPath === '.githooks' && preCommitExec && prePushExec,
    `status=${installRes.status} hooksPath=${hooksPath}`
  );

  // 4. pre-commit passes on valid .js/.mjs and non-JS files
  const writePkg = (checkCmd, testCmd) => {
    writeFileSync(
      join(repo, 'package.json'),
      JSON.stringify({ name: 'hook-test', type: 'module', scripts: { check: checkCmd, test: testCmd } })
    );
  };
  writePkg('node -e "process.exit(0)"', 'node -e "process.exit(0)"');
  writeFileSync(join(repo, 'ok.mjs'), 'export const answer = 42;\n');
  writeFileSync(join(repo, 'README.md'), '# test\n');
  git(repo, ['add', 'package.json', 'ok.mjs', 'README.md', '.githooks']);
  const okCommit = git(repo, ['commit', '-m', 'chore: initial commit']);
  check('pre-commit allows valid staged .mjs files', okCommit.status === 0, okCommit.stderr);

  // 5. pre-commit blocks staged .js/.mjs syntax error
  writeFileSync(join(repo, 'broken.js'), 'export const x = (\n');
  git(repo, ['add', 'broken.js']);
  const badCommit = git(repo, ['commit', '-m', 'test: broken syntax']);
  check('pre-commit blocks staged syntax error', badCommit.status !== 0);
  git(repo, ['reset', 'HEAD', 'broken.js']);
  rmSync(join(repo, 'broken.js'));

  // 6. pre-push fails loudly on main when CHROME_PATH is missing
  const missingChrome = git(repo, ['push', 'origin', 'main'], {
    env: { ...cleanEnv, CHROME_PATH: join(base, 'no-such-chrome') },
  });
  check(
    'pre-push fails loudly on main when Chrome is missing',
    missingChrome.status !== 0 && missingChrome.stderr.includes('CHROME_PATH'),
    missingChrome.stderr
  );

  // Use a real executable stub for CHROME_PATH in subsequent push tests
  const fakeChrome = join(base, 'fake-chrome');
  writeFileSync(fakeChrome, '#!/usr/bin/env sh\nexit 0\n');
  if (process.platform !== 'win32') chmodSync(fakeChrome, 0o755);
  const chromeEnv = { ...cleanEnv, CHROME_PATH: fakeChrome };

  // 7. pre-push aborts main push when npm run check fails
  writePkg('node -e "process.exit(1)"', 'node -e "process.exit(0)"');
  git(repo, ['add', 'package.json']);
  git(repo, ['commit', '-m', 'test: failing check']);
  const failCheckPush = git(repo, ['push', 'origin', 'main'], { env: chromeEnv });
  check('pre-push aborts main push when npm run check fails', failCheckPush.status !== 0);

  // 8. pre-push aborts main push when npm test fails
  writePkg('node -e "process.exit(0)"', 'node -e "process.exit(1)"');
  git(repo, ['add', 'package.json']);
  git(repo, ['commit', '-m', 'test: failing test']);
  const failTestPush = git(repo, ['push', 'origin', 'main'], { env: chromeEnv });
  check('pre-push aborts main push when npm test fails', failTestPush.status !== 0);

  // 9. pre-push allows feature branch push with npm run check only (even if npm test fails)
  git(repo, ['checkout', '-b', 'feature/fast-push']);
  const featPush = git(repo, ['push', 'origin', 'feature/fast-push'], { env: chromeEnv });
  check('pre-push allows non-main branch when npm run check passes', featPush.status === 0, featPush.stderr);

  // 10. pre-push skips checks on branch deletion
  const deletePush = git(repo, ['push', 'origin', '--delete', 'feature/fast-push'], { env: chromeEnv });
  check('pre-push skips checks on branch deletion', deletePush.status === 0, deletePush.stderr);

  // 11. pre-push succeeds on main when both npm run check and npm test pass
  git(repo, ['checkout', 'main']);
  const marker = join(base, 'test-ran');
  writeFileSync(
    join(repo, 'mark.mjs'),
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, '1');\n`
  );
  writePkg('node -e "process.exit(0)"', 'node mark.mjs');
  git(repo, ['add', 'package.json', 'mark.mjs']);
  git(repo, ['commit', '-m', 'test: passing check and test']);
  const okMainPush = git(repo, ['push', 'origin', 'main'], { env: chromeEnv });
  check(
    'pre-push passes on main and runs npm test',
    okMainPush.status === 0 && existsSync(marker),
    okMainPush.stderr
  );
} finally {
  rmSync(base, { recursive: true, force: true });
}

if (failed) {
  console.error(`${failed} hook check(s) failed`);
  process.exit(1);
}
