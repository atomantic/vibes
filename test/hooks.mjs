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
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const INSTALLER = join(ROOT, 'scripts', 'install-hooks.mjs');
const CHECK_SRC = join(ROOT, 'scripts', 'check.mjs');
const PRE_COMMIT_SRC = join(ROOT, '.githooks', 'pre-commit');
const PRE_PUSH_SRC = join(ROOT, '.githooks', 'pre-push');

const base = mkdtempSync(join(tmpdir(), 'solistation-hooks-'));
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
  mkdirSync(join(repo, 'scripts'), { recursive: true });
  copyFileSync(PRE_COMMIT_SRC, join(repo, '.githooks', 'pre-commit'));
  copyFileSync(PRE_PUSH_SRC, join(repo, '.githooks', 'pre-push'));
  copyFileSync(CHECK_SRC, join(repo, 'scripts', 'check.mjs'));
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

  // 3b. Installer preserves an existing different local core.hooksPath unless --force is passed
  const customLocalRepo = join(base, 'custom-local-repo');
  mkdirSync(join(customLocalRepo, '.githooks'), { recursive: true });
  git(customLocalRepo, ['init', '-b', 'main']);
  git(customLocalRepo, ['config', 'core.hooksPath', '.custom-hooks']);
  const keepLocalRes = run(process.execPath, [INSTALLER], { cwd: customLocalRepo });
  const keptLocalPath = git(customLocalRepo, ['config', '--get', 'core.hooksPath']).stdout.trim();
  check(
    'installer retains existing different local core.hooksPath by default',
    keepLocalRes.status === 0 && keptLocalPath === '.custom-hooks' && keepLocalRes.stderr.includes('--force'),
    `status=${keepLocalRes.status} hooksPath=${keptLocalPath} stderr=${keepLocalRes.stderr}`
  );
  const forceLocalRes = run(process.execPath, [INSTALLER, '--force'], { cwd: customLocalRepo });
  const forcedLocalPath = git(customLocalRepo, ['config', '--get', 'core.hooksPath']).stdout.trim();
  check(
    'installer replaces existing core.hooksPath when --force is passed',
    forceLocalRes.status === 0 && forcedLocalPath === '.githooks',
    `status=${forceLocalRes.status} hooksPath=${forcedLocalPath}`
  );

  // 3c. Installer preserves an existing different global core.hooksPath unless --force is passed
  const customGlobalCfg = join(base, 'custom-global.gitconfig');
  writeFileSync(customGlobalCfg, '[core]\n\thooksPath = /etc/security-hooks\n');
  const customGlobalEnv = { ...cleanEnv, GIT_CONFIG_GLOBAL: customGlobalCfg };
  const customGlobalRepo = join(base, 'custom-global-repo');
  mkdirSync(join(customGlobalRepo, '.githooks'), { recursive: true });
  git(customGlobalRepo, ['init', '-b', 'main'], { env: customGlobalEnv });
  const keepGlobalRes = run(process.execPath, [INSTALLER], {
    cwd: customGlobalRepo,
    env: customGlobalEnv,
  });
  const keptGlobalLocal = git(customGlobalRepo, ['config', '--local', '--get', 'core.hooksPath'], {
    env: customGlobalEnv,
  });
  const keptGlobalEffective = git(customGlobalRepo, ['config', '--get', 'core.hooksPath'], {
    env: customGlobalEnv,
  }).stdout.trim();
  check(
    'installer retains existing global core.hooksPath by default',
    keepGlobalRes.status === 0 && keptGlobalLocal.status !== 0 && keptGlobalEffective === '/etc/security-hooks',
    `status=${keepGlobalRes.status} effective=${keptGlobalEffective}`
  );
  const forceGlobalRes = run(process.execPath, [INSTALLER, '--force'], {
    cwd: customGlobalRepo,
    env: customGlobalEnv,
  });
  const forcedGlobalEffective = git(customGlobalRepo, ['config', '--get', 'core.hooksPath'], {
    env: customGlobalEnv,
  }).stdout.trim();
  check(
    'installer overrides global core.hooksPath locally when --force is passed',
    forceGlobalRes.status === 0 && forcedGlobalEffective === '.githooks',
    `status=${forceGlobalRes.status} effective=${forcedGlobalEffective}`
  );

  // 3d. Installer preserves active executable hooks in Git's default hooks dir unless --force is passed
  const defaultHooksRepo = join(base, 'default-hooks-repo');
  mkdirSync(join(defaultHooksRepo, '.githooks'), { recursive: true });
  git(defaultHooksRepo, ['init', '-b', 'main']);
  const defaultPreCommit = join(defaultHooksRepo, '.git', 'hooks', 'pre-commit');
  writeFileSync(defaultPreCommit, '#!/usr/bin/env sh\nexit 0\n');
  if (process.platform !== 'win32') chmodSync(defaultPreCommit, 0o755);
  const keepDefaultRes = run(process.execPath, [INSTALLER], { cwd: defaultHooksRepo });
  const keptDefaultCfg = git(defaultHooksRepo, ['config', '--local', '--get', 'core.hooksPath']);
  check(
    'installer retains active executable hooks in default .git/hooks by default',
    keepDefaultRes.status === 0 &&
      keptDefaultCfg.status !== 0 &&
      keepDefaultRes.stderr.includes('pre-commit') &&
      keepDefaultRes.stderr.includes('--force'),
    `status=${keepDefaultRes.status} cfgStatus=${keptDefaultCfg.status} stderr=${keepDefaultRes.stderr}`
  );
  const forceDefaultRes = run(process.execPath, [INSTALLER, '--force'], { cwd: defaultHooksRepo });
  const forcedDefaultPath = git(defaultHooksRepo, ['config', '--get', 'core.hooksPath']).stdout.trim();
  check(
    'installer switches to .githooks over active default hooks when --force is passed',
    forceDefaultRes.status === 0 && forcedDefaultPath === '.githooks',
    `status=${forceDefaultRes.status} hooksPath=${forcedDefaultPath}`
  );

  // 3e. Installer ignores non-executable files (and .sample files) in Git's default hooks dir
  if (process.platform !== 'win32') {
    const nonExecHooksRepo = join(base, 'non-exec-default-hooks-repo');
    mkdirSync(join(nonExecHooksRepo, '.githooks'), { recursive: true });
    git(nonExecHooksRepo, ['init', '-b', 'main']);
    const disabledHook = join(nonExecHooksRepo, '.git', 'hooks', 'pre-commit');
    writeFileSync(disabledHook, '#!/usr/bin/env sh\nexit 0\n');
    chmodSync(disabledHook, 0o644);
    const nonExecRes = run(process.execPath, [INSTALLER], { cwd: nonExecHooksRepo });
    const nonExecPath = git(nonExecHooksRepo, ['config', '--get', 'core.hooksPath']).stdout.trim();
    check(
      'installer ignores non-executable files and .sample files in default .git/hooks',
      nonExecRes.status === 0 && nonExecPath === '.githooks',
      `status=${nonExecRes.status} hooksPath=${nonExecPath} stderr=${nonExecRes.stderr}`
    );
  }

  // 3f. Installer fails closed on unexpected git config read errors
  const brokenCfg = join(base, 'broken.gitconfig');
  writeFileSync(brokenCfg, '[core\n\thooksPath = broken\n');
  const brokenCfgRepo = join(base, 'broken-cfg-repo');
  mkdirSync(join(brokenCfgRepo, '.githooks'), { recursive: true });
  git(brokenCfgRepo, ['init', '-b', 'main']);
  const brokenCfgRes = run(process.execPath, [INSTALLER], {
    cwd: brokenCfgRepo,
    env: { ...cleanEnv, GIT_CONFIG: brokenCfg },
  });
  const brokenLocalCfg = git(brokenCfgRepo, ['config', '--local', '--get', 'core.hooksPath']);
  check(
    'installer fails closed on unexpected git config read error',
    brokenCfgRes.status !== 0 &&
      brokenLocalCfg.status !== 0 &&
      brokenCfgRes.stderr.includes('Failed to read git core.hooksPath'),
    `status=${brokenCfgRes.status} localCfgStatus=${brokenLocalCfg.status} stderr=${brokenCfgRes.stderr}`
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

  // 5b. pre-commit checks staged index blob (invalid staged + valid worktree must fail)
  writeFileSync(join(repo, 'partial-bad.js'), 'export const broken = (\n');
  git(repo, ['add', 'partial-bad.js']);
  writeFileSync(join(repo, 'partial-bad.js'), 'export const broken = 1;\n');
  const partialBadCommit = git(repo, ['commit', '-m', 'test: invalid staged blob with valid worktree']);
  check(
    'pre-commit blocks invalid staged JS even when worktree is valid',
    partialBadCommit.status !== 0,
    partialBadCommit.stderr
  );
  git(repo, ['reset', 'HEAD', 'partial-bad.js']);
  rmSync(join(repo, 'partial-bad.js'));

  // 5c. pre-commit checks staged index blob (valid staged + invalid worktree must pass)
  writeFileSync(join(repo, 'partial-good.js'), 'export const good = 1;\n');
  git(repo, ['add', 'partial-good.js']);
  writeFileSync(join(repo, 'partial-good.js'), 'export const good = (\n');
  const partialGoodCommit = git(repo, ['commit', '-m', 'test: valid staged blob with invalid worktree']);
  check(
    'pre-commit allows valid staged JS even when worktree has syntax error',
    partialGoodCommit.status === 0,
    partialGoodCommit.stderr
  );
  git(repo, ['checkout', '--', 'partial-good.js']);

  // 5d. pre-commit validates non-JS files (.cjs, .json, .webmanifest, .css, .py, .githooks/*)
  //     including valid, invalid, and both partial-staging directions
  const nonJsCases = [
    {
      label: '.cjs',
      filePath: 'ecosystem.config.cjs',
      valid: 'module.exports = { apps: [] };\n',
      invalid: 'module.exports = {\n',
    },
    {
      label: '.json',
      filePath: '.quality.json',
      valid: '{"ok": true}\n',
      invalid: '{"ok": }\n',
    },
    {
      label: '.webmanifest',
      filePath: 'manifest.webmanifest',
      valid: '{"name": "Hook Test", "start_url": "./"}\n',
      invalid: '{"name": "Hook Test",}\n',
    },
    {
      label: '.css',
      filePath: 'src/sample.css',
      valid: 'body { color: #fff; }\n',
      invalid: 'body { color: #fff;\n',
    },
    {
      label: '.py',
      filePath: 'scripts/sample.py',
      valid: 'def ok():\n    return 1\n',
      invalid: 'def broken(:\n    pass\n',
    },
    {
      label: '.githooks/*',
      filePath: '.githooks/custom-hook',
      valid: '#!/usr/bin/env sh\necho ok\n',
      invalid: '#!/usr/bin/env sh\nif [ 1 = 1 ]; then\n',
    },
  ];

  for (const tc of nonJsCases) {
    const absPath = join(repo, tc.filePath);
    mkdirSync(dirname(absPath), { recursive: true });

    // Invalid staged file must fail
    writeFileSync(absPath, tc.invalid);
    git(repo, ['add', tc.filePath]);
    const invalidRes = git(repo, ['commit', '-m', `test: invalid ${tc.label}`]);
    check(
      `pre-commit blocks invalid staged ${tc.label}`,
      invalidRes.status !== 0 && invalidRes.stderr.includes('pre-commit: syntax check failed'),
      `status=${invalidRes.status} stderr=${invalidRes.stderr}`
    );
    git(repo, ['reset', 'HEAD', tc.filePath]);

    // Valid staged file must succeed
    writeFileSync(absPath, tc.valid);
    git(repo, ['add', tc.filePath]);
    const validRes = git(repo, ['commit', '-m', `test: valid ${tc.label}`]);
    check(
      `pre-commit allows valid staged ${tc.label}`,
      validRes.status === 0,
      `status=${validRes.status} stderr=${validRes.stderr}`
    );

    // Partial staging: invalid staged + valid worktree must fail
    writeFileSync(absPath, tc.invalid);
    git(repo, ['add', tc.filePath]);
    writeFileSync(absPath, tc.valid);
    const partialInvalidRes = git(repo, ['commit', '-m', `test: partial invalid ${tc.label}`]);
    check(
      `pre-commit blocks invalid staged ${tc.label} even when worktree is valid`,
      partialInvalidRes.status !== 0,
      `status=${partialInvalidRes.status} stderr=${partialInvalidRes.stderr}`
    );
    git(repo, ['reset', 'HEAD', tc.filePath]);

    // Partial staging: valid staged + invalid worktree must pass
    writeFileSync(absPath, `${tc.valid}\n`);
    git(repo, ['add', tc.filePath]);
    writeFileSync(absPath, tc.invalid);
    const partialValidRes = git(repo, ['commit', '-m', `test: partial valid ${tc.label}`]);
    check(
      `pre-commit allows valid staged ${tc.label} even when worktree is invalid`,
      partialValidRes.status === 0,
      `status=${partialValidRes.status} stderr=${partialValidRes.stderr}`
    );
    git(repo, ['checkout', '--', tc.filePath]);
  }

  // Python commits must never leave __pycache__ in the working tree
  check(
    'pre-commit Python validation leaves no __pycache__ in working tree',
    !existsSync(join(repo, 'scripts', '__pycache__')) && !existsSync(join(repo, '__pycache__'))
  );

  // 5e. Missing python3 warns without failing outside CI, and fails when CI is set
  if (process.platform !== 'win32') {
    const noPyBin = join(base, 'no-py-bin');
    mkdirSync(noPyBin, { recursive: true });
    const requiredTools = ['git', 'sh', 'mktemp', 'mkdir', 'dirname', 'rm'];
    let symlinksReady = true;
    symlinkSync(process.execPath, join(noPyBin, 'node'));
    for (const tool of requiredTools) {
      const found = run('sh', ['-c', `command -v ${tool}`]);
      const resolvedTool = found.stdout.trim();
      if (found.status !== 0 || !resolvedTool) {
        symlinksReady = false;
        break;
      }
      symlinkSync(resolvedTool, join(noPyBin, tool));
    }
    if (symlinksReady) {
      const noPyEnv = { ...cleanEnv, PATH: noPyBin };
      const pyNoBinFile = join(repo, 'scripts', 'no_py_test.py');
      writeFileSync(pyNoBinFile, 'x = 1\n');
      git(repo, ['add', 'scripts/no_py_test.py']);
      const warnCommit = git(repo, ['commit', '-m', 'test: python3 missing outside CI'], {
        env: noPyEnv,
      });
      check(
        'pre-commit warns and passes when python3 is missing outside CI',
        warnCommit.status === 0 && warnCommit.stderr.includes('python3 not found'),
        `status=${warnCommit.status} stderr=${warnCommit.stderr}`
      );

      writeFileSync(pyNoBinFile, 'x = 2\n');
      git(repo, ['add', 'scripts/no_py_test.py']);
      const ciFailCommit = git(repo, ['commit', '-m', 'test: python3 missing in CI'], {
        env: { ...noPyEnv, CI: 'true' },
      });
      check(
        'pre-commit fails when python3 is missing in CI',
        ciFailCommit.status !== 0 && ciFailCommit.stderr.includes('python3'),
        `status=${ciFailCommit.status} stderr=${ciFailCommit.stderr}`
      );
      git(repo, ['reset', 'HEAD', 'scripts/no_py_test.py']);
      git(repo, ['checkout', '--', 'scripts/no_py_test.py']);
    }
  }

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
