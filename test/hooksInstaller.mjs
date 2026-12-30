// Pure-Node checks for scripts/install-hooks.mjs (sections 1 through 3f).
import { chmodSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHookTestContext, INSTALLER } from './hooks.helper.mjs';

const { base, cleanEnv, run, git, check, setupHookRepo, cleanup, finish } =
  createHookTestContext('solistation-hooks-installer-');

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
  check(
    'installer exits 0 in CI',
    ciRes.status === 0 && ciCfg.status !== 0,
    `status=${ciRes.status} cfg=${ciCfg.stdout.trim()}`,
  );

  // 2. Installer exits 0 outside a git repository
  const nonGit = join(base, 'non-git');
  mkdirSync(nonGit, { recursive: true });
  const nonGitRes = run(process.execPath, [INSTALLER], { cwd: nonGit });
  check('installer exits 0 outside a git repo', nonGitRes.status === 0);

  // 3. Installer sets core.hooksPath and makes hook files executable
  const { repo } = setupHookRepo({
    withRemote: true,
    executableHooks: false,
    configureHooksPath: false,
    bootstrap: false,
  });

  const installRes = run(process.execPath, [INSTALLER], { cwd: repo });
  const hooksPath = git(repo, ['config', '--get', 'core.hooksPath']).stdout.trim();
  const preCommitExec =
    process.platform === 'win32' || (statSync(join(repo, '.githooks', 'pre-commit')).mode & 0o111) !== 0;
  const prePushExec =
    process.platform === 'win32' || (statSync(join(repo, '.githooks', 'pre-push')).mode & 0o111) !== 0;
  check(
    'installer configures core.hooksPath and chmods hooks',
    installRes.status === 0 && hooksPath === '.githooks' && preCommitExec && prePushExec,
    `status=${installRes.status} hooksPath=${hooksPath}`,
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
    `status=${keepLocalRes.status} hooksPath=${keptLocalPath} stderr=${keepLocalRes.stderr}`,
  );
  const forceLocalRes = run(process.execPath, [INSTALLER, '--force'], { cwd: customLocalRepo });
  const forcedLocalPath = git(customLocalRepo, ['config', '--get', 'core.hooksPath']).stdout.trim();
  check(
    'installer replaces existing core.hooksPath when --force is passed',
    forceLocalRes.status === 0 && forcedLocalPath === '.githooks',
    `status=${forceLocalRes.status} hooksPath=${forcedLocalPath}`,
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
    `status=${keepGlobalRes.status} effective=${keptGlobalEffective}`,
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
    `status=${forceGlobalRes.status} effective=${forcedGlobalEffective}`,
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
    `status=${keepDefaultRes.status} cfgStatus=${keptDefaultCfg.status} stderr=${keepDefaultRes.stderr}`,
  );
  const forceDefaultRes = run(process.execPath, [INSTALLER, '--force'], { cwd: defaultHooksRepo });
  const forcedDefaultPath = git(defaultHooksRepo, ['config', '--get', 'core.hooksPath']).stdout.trim();
  check(
    'installer switches to .githooks over active default hooks when --force is passed',
    forceDefaultRes.status === 0 && forcedDefaultPath === '.githooks',
    `status=${forceDefaultRes.status} hooksPath=${forcedDefaultPath}`,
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
      `status=${nonExecRes.status} hooksPath=${nonExecPath} stderr=${nonExecRes.stderr}`,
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
    `status=${brokenCfgRes.status} localCfgStatus=${brokenLocalCfg.status} stderr=${brokenCfgRes.stderr}`,
  );
} finally {
  cleanup();
}

finish();
