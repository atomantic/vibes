// Shared temporary repository setup, clean git environment, and assertion
// helpers for the parallel git hook unit test suites.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '..');
export const INSTALLER = join(ROOT, 'scripts', 'install-hooks.mjs');
export const CHECK_SRC = join(ROOT, 'scripts', 'check.mjs');
export const PRE_COMMIT_SRC = join(ROOT, '.githooks', 'pre-commit');
export const PRE_PUSH_SRC = join(ROOT, '.githooks', 'pre-push');
export const EDITORCONFIG_SRC = join(ROOT, '.editorconfig');

export function createHookTestContext(prefix = 'solistation-hooks-') {
  const base = mkdtempSync(join(tmpdir(), prefix));
  const emptyGlobalConfig = join(base, 'empty.gitconfig');
  writeFileSync(emptyGlobalConfig, '');

  const cleanEnv = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: emptyGlobalConfig,
  };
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

  const writePkg = (repo, checkCmd, verifySiteCmd, testCmd) => {
    writeFileSync(
      join(repo, 'package.json'),
      `${JSON.stringify({
        name: 'hook-test',
        type: 'module',
        scripts: { check: checkCmd, 'verify:site': verifySiteCmd, test: testCmd },
      })}\n`,
    );
  };

  const setupHookRepo = ({
    name = 'repo',
    withRemote = false,
    executableHooks = true,
    configureHooksPath = true,
    bootstrap = false,
  } = {}) => {
    const repo = join(base, name);
    mkdirSync(join(repo, '.githooks'), { recursive: true });
    mkdirSync(join(repo, 'scripts'), { recursive: true });
    copyFileSync(PRE_COMMIT_SRC, join(repo, '.githooks', 'pre-commit'));
    copyFileSync(PRE_PUSH_SRC, join(repo, '.githooks', 'pre-push'));
    copyFileSync(CHECK_SRC, join(repo, 'scripts', 'check.mjs'));
    copyFileSync(EDITORCONFIG_SRC, join(repo, '.editorconfig'));
    if (process.platform !== 'win32') {
      const mode = executableHooks ? 0o755 : 0o644;
      chmodSync(join(repo, '.githooks', 'pre-commit'), mode);
      chmodSync(join(repo, '.githooks', 'pre-push'), mode);
    }
    git(repo, ['init', '-b', 'main']);

    let remote = null;
    if (withRemote) {
      remote = join(base, `${name}-remote.git`);
      git(base, ['init', '--bare', remote]);
      git(repo, ['remote', 'add', 'origin', remote]);
    }

    if (configureHooksPath) {
      git(repo, ['config', 'core.hooksPath', '.githooks']);
    }

    if (bootstrap) {
      writePkg(repo, 'node -e "process.exit(0)"', 'node -e "process.exit(0)"', 'node -e "process.exit(0)"');
      writeFileSync(join(repo, 'README.md'), '# test\n');
      writeFileSync(join(repo, 'ok.mjs'), 'export const answer = 42;\n');
      git(repo, ['add', 'package.json', 'README.md', 'ok.mjs', '.editorconfig', '.githooks', 'scripts/check.mjs']);
      const res = git(repo, ['commit', '--no-verify', '-m', 'chore: bootstrap committed validator']);
      if (res.status !== 0) {
        throw new Error(`Failed to bootstrap hook test repo: ${res.stderr}`);
      }
    }

    return { repo, remote };
  };

  const cleanup = () => {
    rmSync(base, { recursive: true, force: true });
  };

  const finish = () => {
    if (failed) {
      console.error(`${failed} hook check(s) failed`);
      process.exit(1);
    }
  };

  return {
    base,
    cleanEnv,
    run,
    git,
    check,
    writePkg,
    setupHookRepo,
    cleanup,
    finish,
  };
}
