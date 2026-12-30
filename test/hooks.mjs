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
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const INSTALLER = join(ROOT, 'scripts', 'install-hooks.mjs');
const CHECK_SRC = join(ROOT, 'scripts', 'check.mjs');
const PRE_COMMIT_SRC = join(ROOT, '.githooks', 'pre-commit');
const PRE_PUSH_SRC = join(ROOT, '.githooks', 'pre-push');
const EDITORCONFIG_SRC = join(ROOT, '.editorconfig');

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
  copyFileSync(EDITORCONFIG_SRC, join(repo, '.editorconfig'));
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

  // 4. pre-commit fails closed on unborn repo (no HEAD validator), then passes on valid staged .mjs
  const writePkg = (checkCmd, verifySiteCmd, testCmd) => {
    writeFileSync(
      join(repo, 'package.json'),
      `${JSON.stringify({
        name: 'hook-test',
        type: 'module',
        scripts: { check: checkCmd, 'verify:site': verifySiteCmd, test: testCmd },
      })}\n`
    );
  };
  writePkg('node -e "process.exit(0)"', 'node -e "process.exit(0)"', 'node -e "process.exit(0)"');
  writeFileSync(join(repo, 'README.md'), '# test\n');
  git(repo, ['add', 'package.json', 'README.md', '.editorconfig', '.githooks', 'scripts/check.mjs']);
  const unbornCommit = git(repo, ['commit', '-m', 'chore: unborn commit must fail closed']);
  check(
    'pre-commit fails closed when HEAD does not exist yet',
    unbornCommit.status !== 0 && unbornCommit.stderr.includes('HEAD does not exist'),
    `status=${unbornCommit.status} stderr=${unbornCommit.stderr}`
  );
  const bootstrapCommit = git(repo, ['commit', '--no-verify', '-m', 'chore: bootstrap committed validator']);
  check('bootstrap initial commit succeeds with --no-verify', bootstrapCommit.status === 0, bootstrapCommit.stderr);

  writeFileSync(join(repo, 'ok.mjs'), 'export const answer = 42;\n');
  git(repo, ['add', 'ok.mjs']);
  const okCommit = git(repo, ['commit', '-m', 'chore: add valid ok.mjs']);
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
      label: '.sh',
      filePath: 'scripts/helper.sh',
      valid: '#!/usr/bin/env sh\necho ok\n',
      invalid: '#!/usr/bin/env sh\nif [ 1 = 1 ]; then\n',
    },
    {
      label: '.githooks/*',
      filePath: '.githooks/custom-hook',
      valid: '#!/usr/bin/env sh\necho ok\n',
      invalid: '#!/usr/bin/env sh\nif [ 1 = 1 ]; then\n',
      executable: true,
    },
  ];

  for (const tc of nonJsCases) {
    const absPath = join(repo, tc.filePath);
    mkdirSync(dirname(absPath), { recursive: true });

    // Invalid staged file must fail
    writeFileSync(absPath, tc.invalid);
    if (tc.executable && process.platform !== 'win32') chmodSync(absPath, 0o755);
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
    if (tc.executable && process.platform !== 'win32') chmodSync(absPath, 0o755);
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

  // 5d-1b. pre-commit enforces .editorconfig across text files, skips binary/vendor files,
  //        and rejects non-executable .githooks/* on POSIX.
  const editorConfigViolationCases = [
    { label: 'CRLF in .js', filePath: 'ec-crlf.js', content: 'export const x = 1;\r\n', expect: 'CRLF line ending' },
    { label: 'trailing whitespace in .yml', filePath: 'ec-ws.yml', content: 'key: value   \n', expect: 'trailing whitespace' },
    { label: 'tab indentation in .py', filePath: 'scripts/ec_tab.py', content: 'def f():\n\treturn 1\n', expect: 'tab indentation' },
    { label: 'missing final newline in .md', filePath: 'ec-nl.md', content: '# Missing newline', expect: 'missing final newline' },
  ];
  for (const ecCase of editorConfigViolationCases) {
    const absPath = join(repo, ecCase.filePath);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, ecCase.content);
    git(repo, ['add', ecCase.filePath]);
    const ecRes = git(repo, ['commit', '-m', `test: ${ecCase.label}`]);
    check(
      `pre-commit blocks EditorConfig violation (${ecCase.label})`,
      ecRes.status !== 0 && ecRes.stderr.includes(ecCase.expect),
      `status=${ecRes.status} stderr=${ecRes.stderr}`
    );
    git(repo, ['reset', 'HEAD', ecCase.filePath]);
    rmSync(absPath, { force: true });
  }

  // Markdown trailing whitespace (hard line breaks) is allowed per .editorconfig
  writeFileSync(join(repo, 'ec-md-break.md'), 'Line with hard break  \n');
  git(repo, ['add', 'ec-md-break.md']);
  const mdBreakCommit = git(repo, ['commit', '-m', 'test: allow markdown trailing spaces']);
  check('pre-commit allows markdown trailing whitespace per .editorconfig', mdBreakCommit.status === 0, mdBreakCommit.stderr);

  // Binary files (.glb, .png) and vendor/ files do not trigger false .editorconfig errors
  mkdirSync(join(repo, 'vendor'), { recursive: true });
  writeFileSync(join(repo, 'asset.glb'), Buffer.from([0x67, 0x6c, 0x54, 0x46, 0x00, 0x0d, 0x0a]));
  writeFileSync(join(repo, 'icon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));
  writeFileSync(join(repo, 'vendor/thirdparty.js'), 'export const v = 1;  \r\n\t// vendored');
  git(repo, ['add', 'asset.glb', 'icon.png', 'vendor/thirdparty.js']);
  const binVendorCommit = git(repo, ['commit', '-m', 'test: binary and vendor files skip EditorConfig']);
  check(
    'pre-commit skips EditorConfig for binary files and vendor/',
    binVendorCommit.status === 0,
    binVendorCommit.stderr
  );

  // Non-executable .githooks/* (mode 100644) must fail pre-commit on POSIX
  if (process.platform !== 'win32') {
    const nonExecHook = join(repo, '.githooks', 'commit-msg');
    writeFileSync(nonExecHook, '#!/usr/bin/env sh\nexit 0\n');
    chmodSync(nonExecHook, 0o644);
    git(repo, ['add', '.githooks/commit-msg']);
    const nonExecHookCommit = git(repo, ['commit', '-m', 'test: non-executable hook']);
    check(
      'pre-commit blocks non-executable .githooks/* (mode 100644) on POSIX',
      nonExecHookCommit.status !== 0 && nonExecHookCommit.stderr.includes('100755'),
      `status=${nonExecHookCommit.status} stderr=${nonExecHookCommit.stderr}`
    );
    git(repo, ['reset', 'HEAD', '.githooks/commit-msg']);
    rmSync(nonExecHook, { force: true });
  }

  // 5d-2. pre-commit is independent of mutable unstaged scripts/check.mjs and unrelated checkout files
  const unreadableDir = join(repo, 'src', 'unreadable-dir');
  mkdirSync(unreadableDir, { recursive: true });
  writeFileSync(join(repo, 'src', 'unstaged-broken.js'), 'export const broken = (\n');
  if (process.platform !== 'win32') chmodSync(unreadableDir, 0o000);
  try {
    // Unstaged syntax damage in scripts/check.mjs must NOT block a valid staged file
    writeFileSync(join(repo, 'scripts', 'check.mjs'), 'export const broken = (\n');
    writeFileSync(join(repo, 'staged-valid-despite-checker-damage.js'), 'export const ok = 1;\n');
    git(repo, ['add', 'staged-valid-despite-checker-damage.js']);
    const validDespiteDamage = git(repo, ['commit', '-m', 'test: valid staged despite unstaged checker damage']);
    check(
      'pre-commit ignores unstaged syntax damage in working-tree scripts/check.mjs',
      validDespiteDamage.status === 0,
      `status=${validDespiteDamage.status} stderr=${validDespiteDamage.stderr}`
    );

    // Unstaged bypass (process.exit(0)) in scripts/check.mjs must NOT allow invalid staged files
    writeFileSync(join(repo, 'scripts', 'check.mjs'), '#!/usr/bin/env node\nprocess.exit(0);\n');
    writeFileSync(join(repo, 'staged-invalid-despite-bypass.js'), 'export const bad = (\n');
    git(repo, ['add', 'staged-invalid-despite-bypass.js']);
    const blockedJsBypass = git(repo, ['commit', '-m', 'test: invalid staged JS despite unstaged bypass']);
    check(
      'pre-commit blocks invalid staged JS despite unstaged working-tree checker bypass',
      blockedJsBypass.status !== 0,
      `status=${blockedJsBypass.status} stderr=${blockedJsBypass.stderr}`
    );
    git(repo, ['reset', 'HEAD', 'staged-invalid-despite-bypass.js']);
    rmSync(join(repo, 'staged-invalid-despite-bypass.js'));

    writeFileSync(join(repo, 'staged-invalid-despite-bypass.json'), '{"bad": }\n');
    git(repo, ['add', 'staged-invalid-despite-bypass.json']);
    const blockedJsonBypass = git(repo, ['commit', '-m', 'test: invalid staged JSON despite unstaged bypass']);
    check(
      'pre-commit blocks invalid staged JSON despite unstaged working-tree checker bypass',
      blockedJsonBypass.status !== 0,
      `status=${blockedJsonBypass.status} stderr=${blockedJsonBypass.stderr}`
    );
    git(repo, ['reset', 'HEAD', 'staged-invalid-despite-bypass.json']);
    rmSync(join(repo, 'staged-invalid-despite-bypass.json'));
  } finally {
    if (process.platform !== 'win32') chmodSync(unreadableDir, 0o755);
    rmSync(unreadableDir, { recursive: true, force: true });
    rmSync(join(repo, 'src', 'unstaged-broken.js'), { force: true });
    git(repo, ['checkout', '--', 'scripts/check.mjs']);
  }

  // 5d-2b. Staged-checker sentinel regression: never execute candidate staged scripts/check.mjs;
  //        syntax-check it as data and fail closed if HEAD validator is missing/incompatible/non-regular.
  const stagedCheckerSentinel = join(base, 'staged-checker-ran');
  const maliciousChecker = [
    "import { writeFileSync } from 'node:fs';",
    `writeFileSync(${JSON.stringify(stagedCheckerSentinel)}, 'ran');`,
    'process.exit(0);',
    '',
  ].join('\n');

  // Staging a malicious bypass checker alongside a broken JS file must NOT execute the staged checker
  // and must still block the broken JS file using the trusted committed HEAD validator.
  writeFileSync(join(repo, 'scripts', 'check.mjs'), maliciousChecker);
  writeFileSync(join(repo, 'broken-with-staged-checker.js'), 'export const bad = (\n');
  git(repo, ['add', 'scripts/check.mjs', 'broken-with-staged-checker.js']);
  const stagedBypassRes = git(repo, ['commit', '-m', 'test: staged checker bypass attempt']);
  check(
    'pre-commit never executes staged scripts/check.mjs and still blocks invalid staged files',
    stagedBypassRes.status !== 0 && !existsSync(stagedCheckerSentinel),
    `status=${stagedBypassRes.status} sentinel=${existsSync(stagedCheckerSentinel)} stderr=${stagedBypassRes.stderr}`
  );
  git(repo, ['reset', 'HEAD', 'broken-with-staged-checker.js']);
  rmSync(join(repo, 'broken-with-staged-checker.js'));

  // Staging a syntactically valid modified scripts/check.mjs alone is syntax-checked as data
  // without executing it.
  const stagedCheckerValidRes = git(repo, ['commit', '-m', 'test: staged checker syntax-checked as data']);
  check(
    'pre-commit syntax-checks valid staged scripts/check.mjs as data without executing it',
    stagedCheckerValidRes.status === 0 && !existsSync(stagedCheckerSentinel),
    `status=${stagedCheckerValidRes.status} sentinel=${existsSync(stagedCheckerSentinel)} stderr=${stagedCheckerValidRes.stderr}`
  );
  // Restore HEAD to the real committed validator
  git(repo, ['reset', '--hard', 'HEAD~1']);

  // Staging a syntax-broken scripts/check.mjs must be rejected by HEAD validator's node --check.
  writeFileSync(join(repo, 'scripts', 'check.mjs'), 'export const broken = (\n');
  git(repo, ['add', 'scripts/check.mjs']);
  const stagedCheckerBrokenRes = git(repo, ['commit', '-m', 'test: staged broken checker']);
  check(
    'pre-commit rejects syntactically invalid staged scripts/check.mjs',
    stagedCheckerBrokenRes.status !== 0,
    `status=${stagedCheckerBrokenRes.status} stderr=${stagedCheckerBrokenRes.stderr}`
  );
  git(repo, ['reset', 'HEAD', 'scripts/check.mjs']);
  git(repo, ['checkout', '--', 'scripts/check.mjs']);

  // Missing committed HEAD validator must fail closed even if scripts/check.mjs is staged.
  const missingHeadRepo = join(base, 'missing-head-validator');
  mkdirSync(join(missingHeadRepo, '.githooks'), { recursive: true });
  mkdirSync(join(missingHeadRepo, 'scripts'), { recursive: true });
  copyFileSync(PRE_COMMIT_SRC, join(missingHeadRepo, '.githooks', 'pre-commit'));
  if (process.platform !== 'win32') chmodSync(join(missingHeadRepo, '.githooks', 'pre-commit'), 0o755);
  git(missingHeadRepo, ['init', '-b', 'main']);
  git(missingHeadRepo, ['config', 'core.hooksPath', '.githooks']);
  writeFileSync(join(missingHeadRepo, 'README.md'), '# init\n');
  git(missingHeadRepo, ['add', 'README.md', '.githooks/pre-commit']);
  git(missingHeadRepo, ['commit', '--no-verify', '-m', 'chore: init without validator']);
  copyFileSync(CHECK_SRC, join(missingHeadRepo, 'scripts', 'check.mjs'));
  writeFileSync(join(missingHeadRepo, 'a.js'), 'export const a = 1;\n');
  git(missingHeadRepo, ['add', 'scripts/check.mjs', 'a.js']);
  const missingHeadRes = git(missingHeadRepo, ['commit', '-m', 'test: missing HEAD validator']);
  check(
    'pre-commit fails closed when scripts/check.mjs is missing from HEAD',
    missingHeadRes.status !== 0 && missingHeadRes.stderr.includes('missing from HEAD'),
    `status=${missingHeadRes.status} stderr=${missingHeadRes.stderr}`
  );

  // Incompatible committed HEAD validator (no SOLISTATION_STAGED_VALIDATOR_V1 marker) must fail closed
  // without executing it.
  const incompatRepo = join(base, 'incompat-head-validator');
  const incompatSentinel = join(base, 'incompat-head-ran');
  mkdirSync(join(incompatRepo, '.githooks'), { recursive: true });
  mkdirSync(join(incompatRepo, 'scripts'), { recursive: true });
  copyFileSync(PRE_COMMIT_SRC, join(incompatRepo, '.githooks', 'pre-commit'));
  if (process.platform !== 'win32') chmodSync(join(incompatRepo, '.githooks', 'pre-commit'), 0o755);
  writeFileSync(
    join(incompatRepo, 'scripts', 'check.mjs'),
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(incompatSentinel)}, 'ran');\nprocess.exit(0);\n`
  );
  git(incompatRepo, ['init', '-b', 'main']);
  git(incompatRepo, ['config', 'core.hooksPath', '.githooks']);
  git(incompatRepo, ['add', '.githooks/pre-commit', 'scripts/check.mjs']);
  git(incompatRepo, ['commit', '--no-verify', '-m', 'chore: incompatible old validator']);
  writeFileSync(join(incompatRepo, 'a.js'), 'export const a = 1;\n');
  git(incompatRepo, ['add', 'a.js']);
  const incompatRes = git(incompatRepo, ['commit', '-m', 'test: incompatible HEAD validator']);
  check(
    'pre-commit fails closed without executing incompatible committed HEAD validator',
    incompatRes.status !== 0 &&
      incompatRes.stderr.includes('incompatible with --staged mode') &&
      !existsSync(incompatSentinel),
    `status=${incompatRes.status} sentinel=${existsSync(incompatSentinel)} stderr=${incompatRes.stderr}`
  );

  // Non-regular committed HEAD validator (symlink mode 120000) must fail closed.
  if (process.platform !== 'win32') {
    const symlinkHeadRepo = join(base, 'symlink-head-validator');
    mkdirSync(join(symlinkHeadRepo, '.githooks'), { recursive: true });
    mkdirSync(join(symlinkHeadRepo, 'scripts'), { recursive: true });
    copyFileSync(PRE_COMMIT_SRC, join(symlinkHeadRepo, '.githooks', 'pre-commit'));
    chmodSync(join(symlinkHeadRepo, '.githooks', 'pre-commit'), 0o755);
    writeFileSync(join(symlinkHeadRepo, 'real.mjs'), 'export const ok = 1;\n');
    symlinkSync('../real.mjs', join(symlinkHeadRepo, 'scripts', 'check.mjs'));
    git(symlinkHeadRepo, ['init', '-b', 'main']);
    git(symlinkHeadRepo, ['config', 'core.hooksPath', '.githooks']);
    git(symlinkHeadRepo, ['add', '.githooks/pre-commit', 'real.mjs', 'scripts/check.mjs']);
    git(symlinkHeadRepo, ['commit', '--no-verify', '-m', 'chore: symlink validator in HEAD']);
    writeFileSync(join(symlinkHeadRepo, 'a.js'), 'export const a = 1;\n');
    git(symlinkHeadRepo, ['add', 'a.js']);
    const symlinkHeadRes = git(symlinkHeadRepo, ['commit', '-m', 'test: symlink HEAD validator']);
    check(
      'pre-commit fails closed when HEAD scripts/check.mjs is a symlink (mode 120000)',
      symlinkHeadRes.status !== 0 && symlinkHeadRes.stderr.includes('unsupported HEAD entry'),
      `status=${symlinkHeadRes.status} stderr=${symlinkHeadRes.stderr}`
    );
  }

  // 5d-3. Python isolated mode (-I) sentinel: repo-root py_compile.py / PYTHONPATH must not execute
  const pyShadowSentinel = join(base, 'py-shadow-ran');
  const shadowCode = [
    'import pathlib',
    `pathlib.Path(${JSON.stringify(pyShadowSentinel)}).write_text("shadow")`,
    'raise RuntimeError("shadow module executed")',
    '',
  ].join('\n');
  writeFileSync(join(repo, 'py_compile.py'), shadowCode);
  writeFileSync(join(repo, 'sitecustomize.py'), shadowCode);
  const shadowEnv = {
    ...cleanEnv,
    PYTHONPATH: repo,
    PYTHONSTARTUP: join(repo, 'py_compile.py'),
  };
  try {
    writeFileSync(join(repo, 'scripts', 'isolated_ok.py'), 'def isolated():\n    return 7\n');
    git(repo, ['add', 'scripts/isolated_ok.py']);
    const isolatedOk = git(repo, ['commit', '-m', 'test: isolated python valid'], { env: shadowEnv });
    check(
      'pre-commit runs python3 in isolated mode without executing repo py_compile.py shadow',
      isolatedOk.status === 0 && !existsSync(pyShadowSentinel),
      `status=${isolatedOk.status} sentinel=${existsSync(pyShadowSentinel)} stderr=${isolatedOk.stderr}`
    );

    writeFileSync(join(repo, 'scripts', 'isolated_bad.py'), 'def broken(:\n    pass\n');
    git(repo, ['add', 'scripts/isolated_bad.py']);
    const isolatedBad = git(repo, ['commit', '-m', 'test: isolated python invalid'], { env: shadowEnv });
    check(
      'pre-commit catches invalid Python in isolated mode without shadow execution',
      isolatedBad.status !== 0 && !existsSync(pyShadowSentinel),
      `status=${isolatedBad.status} sentinel=${existsSync(pyShadowSentinel)} stderr=${isolatedBad.stderr}`
    );
    git(repo, ['reset', 'HEAD', 'scripts/isolated_bad.py']);
    rmSync(join(repo, 'scripts', 'isolated_bad.py'));
  } finally {
    rmSync(join(repo, 'py_compile.py'), { force: true });
    rmSync(join(repo, 'sitecustomize.py'), { force: true });
  }

  // 5d-4. Symlinks (new and converted type-change T), unmerged entries, and unusual filenames
  if (process.platform !== 'win32') {
    // New symlink (.js and .json) must be rejected
    symlinkSync('ok.mjs', join(repo, 'new-symlink.js'));
    git(repo, ['add', 'new-symlink.js']);
    const newJsLinkRes = git(repo, ['commit', '-m', 'test: new js symlink']);
    check(
      'pre-commit rejects newly staged JS symlink (mode 120000)',
      newJsLinkRes.status !== 0 && newJsLinkRes.stderr.includes('120000'),
      `status=${newJsLinkRes.status} stderr=${newJsLinkRes.stderr}`
    );
    git(repo, ['reset', 'HEAD', 'new-symlink.js']);
    unlinkSync(join(repo, 'new-symlink.js'));

    symlinkSync('package.json', join(repo, 'new-symlink.json'));
    git(repo, ['add', 'new-symlink.json']);
    const newJsonLinkRes = git(repo, ['commit', '-m', 'test: new json symlink']);
    check(
      'pre-commit rejects newly staged JSON symlink (mode 120000)',
      newJsonLinkRes.status !== 0 && newJsonLinkRes.stderr.includes('120000'),
      `status=${newJsonLinkRes.status} stderr=${newJsonLinkRes.stderr}`
    );
    git(repo, ['reset', 'HEAD', 'new-symlink.json']);
    unlinkSync(join(repo, 'new-symlink.json'));

    // Converted symlink (regular file -> symlink, type change T) must be rejected
    writeFileSync(join(repo, 'convertible.js'), 'export const regular = true;\n');
    writeFileSync(join(repo, 'convertible.css'), 'body { color: #000; }\n');
    git(repo, ['add', 'convertible.js', 'convertible.css']);
    const convInit = git(repo, ['commit', '-m', 'test: add convertible files']);
    check('pre-commit allows initial regular convertible files', convInit.status === 0, convInit.stderr);

    unlinkSync(join(repo, 'convertible.js'));
    symlinkSync('ok.mjs', join(repo, 'convertible.js'));
    git(repo, ['add', 'convertible.js']);
    const convJsLinkRes = git(repo, ['commit', '-m', 'test: convert js to symlink']);
    check(
      'pre-commit rejects regular JS file converted to symlink (type change T)',
      convJsLinkRes.status !== 0 && convJsLinkRes.stderr.includes('120000'),
      `status=${convJsLinkRes.status} stderr=${convJsLinkRes.stderr}`
    );
    git(repo, ['reset', 'HEAD', 'convertible.js']);
    git(repo, ['checkout', '--', 'convertible.js']);

    unlinkSync(join(repo, 'convertible.css'));
    symlinkSync('README.md', join(repo, 'convertible.css'));
    git(repo, ['add', 'convertible.css']);
    const convCssLinkRes = git(repo, ['commit', '-m', 'test: convert css to symlink']);
    check(
      'pre-commit rejects regular CSS file converted to symlink (type change T)',
      convCssLinkRes.status !== 0 && convCssLinkRes.stderr.includes('120000'),
      `status=${convCssLinkRes.status} stderr=${convCssLinkRes.stderr}`
    );
    git(repo, ['reset', 'HEAD', 'convertible.css']);
    git(repo, ['checkout', '--', 'convertible.css']);

    // Unmerged index entry must be rejected fail-closed by the hook itself
    const blobOid = git(repo, ['hash-object', '-w', '--stdin'], { input: 'export const x = 1;\n' }).stdout.trim();
    git(repo, ['update-index', '--index-info'], {
      input: `100644 ${blobOid} 2\tunmerged.js\n100644 ${blobOid} 3\tunmerged.js\n`,
    });
    const unmergedHookRes = run(join(repo, '.githooks', 'pre-commit'), [], { cwd: repo });
    check(
      'pre-commit rejects unmerged index entries fail-closed',
      unmergedHookRes.status !== 0 && unmergedHookRes.stderr.includes('unmerged'),
      `status=${unmergedHookRes.status} stderr=${unmergedHookRes.stderr}`
    );
    git(repo, ['reset', 'HEAD', 'unmerged.js']);

    // Unusual NUL-safe filenames (leading dash, spaces/quotes, glob chars, embedded newline)
    const unusualCases = [
      { label: 'leading-dash .js', name: '-dash.js', valid: 'export const d = 1;\n', invalid: 'export const d = (\n' },
      { label: 'spaces & quotes .json', name: 'space \'q\' "d".json', valid: '{"ok": true}\n', invalid: '{"ok": }\n' },
      { label: 'glob chars .py', name: 'glob[1]*?.py', valid: 'def f():\n    return 1\n', invalid: 'def f(:\n    pass\n' },
      { label: 'newline in filename .mjs', name: 'line1\nline2.mjs', valid: 'export const nl = 1;\n', invalid: 'export const nl = (\n' },
    ];
    for (const uc of unusualCases) {
      const absPath = join(repo, uc.name);
      writeFileSync(absPath, uc.invalid);
      git(repo, ['--literal-pathspecs', 'add', '--', uc.name]);
      const badUnusual = git(repo, ['commit', '-m', `test: invalid ${uc.label}`]);
      check(
        `pre-commit blocks invalid unusual filename (${uc.label})`,
        badUnusual.status !== 0,
        `status=${badUnusual.status} stderr=${badUnusual.stderr}`
      );
      git(repo, ['--literal-pathspecs', 'reset', 'HEAD', '--', uc.name]);

      writeFileSync(absPath, uc.valid);
      git(repo, ['--literal-pathspecs', 'add', '--', uc.name]);
      const goodUnusual = git(repo, ['commit', '-m', `test: valid ${uc.label}`]);
      check(
        `pre-commit allows valid unusual filename (${uc.label})`,
        goodUnusual.status === 0,
        `status=${goodUnusual.status} stderr=${goodUnusual.stderr}`
      );
    }

    // 5d-4b. Fail closed when index package.json has invalid mode (symlink) or is unmerged
    const badPkgRepo = join(base, 'bad-pkg-repo');
    mkdirSync(join(badPkgRepo, '.githooks'), { recursive: true });
    mkdirSync(join(badPkgRepo, 'scripts'), { recursive: true });
    copyFileSync(PRE_COMMIT_SRC, join(badPkgRepo, '.githooks', 'pre-commit'));
    copyFileSync(CHECK_SRC, join(badPkgRepo, 'scripts', 'check.mjs'));
    copyFileSync(EDITORCONFIG_SRC, join(badPkgRepo, '.editorconfig'));
    chmodSync(join(badPkgRepo, '.githooks', 'pre-commit'), 0o755);
    writeFileSync(join(badPkgRepo, 'pkg-target.json'), '{"type":"module"}\n');
    symlinkSync('pkg-target.json', join(badPkgRepo, 'package.json'));
    git(badPkgRepo, ['init', '-b', 'main']);
    git(badPkgRepo, ['config', 'core.hooksPath', '.githooks']);
    git(badPkgRepo, ['add', '.githooks/pre-commit', 'scripts/check.mjs', '.editorconfig', 'pkg-target.json', 'package.json']);
    git(badPkgRepo, ['commit', '--no-verify', '-m', 'chore: init with symlink package.json']);

    writeFileSync(join(badPkgRepo, 'esm.js'), 'export const x = 1;\n');
    git(badPkgRepo, ['add', 'esm.js']);
    const symlinkPkgRes = git(badPkgRepo, ['commit', '-m', 'test: symlink package.json must fail closed']);
    check(
      'pre-commit fails closed when index package.json is a symlink (mode 120000)',
      symlinkPkgRes.status !== 0 &&
        symlinkPkgRes.stderr.includes('package.json') &&
        symlinkPkgRes.stderr.includes('120000'),
      `status=${symlinkPkgRes.status} stderr=${symlinkPkgRes.stderr}`
    );
    git(badPkgRepo, ['reset', 'HEAD', 'esm.js']);

    // Unmerged package.json in index must fail closed
    const pkgOid = git(badPkgRepo, ['hash-object', '-w', '--stdin'], { input: '{"type":"module"}\n' }).stdout.trim();
    git(badPkgRepo, ['rm', '--cached', 'package.json']);
    git(badPkgRepo, ['update-index', '--index-info'], {
      input: `100644 ${pkgOid} 2\tpackage.json\n100644 ${pkgOid} 3\tpackage.json\n`,
    });
    git(badPkgRepo, ['add', 'esm.js']);
    const unmergedPkgRes = run(join(badPkgRepo, '.githooks', 'pre-commit'), [], { cwd: badPkgRepo });
    check(
      'pre-commit fails closed when index package.json is unmerged',
      unmergedPkgRes.status !== 0 &&
        unmergedPkgRes.stderr.includes('package.json') &&
        unmergedPkgRes.stderr.includes('unmerged'),
      `status=${unmergedPkgRes.status} stderr=${unmergedPkgRes.stderr}`
    );
  }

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
  const noChromeEnv = { ...cleanEnv, CHROME_PATH: join(base, 'no-such-chrome') };
  const missingChrome = git(repo, ['push', 'origin', 'main'], { env: noChromeEnv });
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
  writePkg('node -e "process.exit(1)"', 'node -e "process.exit(0)"', 'node -e "process.exit(0)"');
  git(repo, ['add', 'package.json']);
  git(repo, ['commit', '-m', 'test: failing check']);
  const failCheckPush = git(repo, ['push', 'origin', 'main'], { env: chromeEnv });
  check('pre-push aborts main push when npm run check fails', failCheckPush.status !== 0);

  // 7b. pre-push aborts main push when npm run verify:site fails (before running npm test)
  const skippedTestMarker = join(base, 'skipped-test-ran');
  writeFileSync(
    join(repo, 'mark-skipped-test.mjs'),
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(skippedTestMarker)}, '1');\n`
  );
  writePkg('node -e "process.exit(0)"', 'node -e "process.exit(1)"', 'node mark-skipped-test.mjs');
  git(repo, ['add', 'package.json', 'mark-skipped-test.mjs']);
  git(repo, ['commit', '-m', 'test: failing verify:site']);
  const failVerifyMainPush = git(repo, ['push', 'origin', 'main'], { env: chromeEnv });
  check(
    'pre-push aborts main push when npm run verify:site fails before running npm test',
    failVerifyMainPush.status !== 0 &&
      failVerifyMainPush.stderr.includes('verify:site') &&
      !existsSync(skippedTestMarker),
    failVerifyMainPush.stderr
  );

  // 8. pre-push aborts main push when npm test fails
  writePkg('node -e "process.exit(0)"', 'node -e "process.exit(0)"', 'node -e "process.exit(1)"');
  git(repo, ['add', 'package.json']);
  git(repo, ['commit', '-m', 'test: failing test']);
  const failTestPush = git(repo, ['push', 'origin', 'main'], { env: chromeEnv });
  check('pre-push aborts main push when npm test fails', failTestPush.status !== 0);

  // 9. pre-push aborts non-main branch push when npm run verify:site fails
  git(repo, ['checkout', '-b', 'feature/fast-push']);
  writePkg('node -e "process.exit(0)"', 'node -e "process.exit(1)"', 'node -e "process.exit(1)"');
  git(repo, ['add', 'package.json']);
  git(repo, ['commit', '-m', 'test: failing verify:site on feature branch']);
  const failVerifyFeatPush = git(repo, ['push', 'origin', 'feature/fast-push'], { env: noChromeEnv });
  check(
    'pre-push aborts non-main branch when npm run verify:site fails',
    failVerifyFeatPush.status !== 0 && failVerifyFeatPush.stderr.includes('verify:site'),
    failVerifyFeatPush.stderr
  );

  // 9b. pre-push allows feature branch push when check and verify:site pass (without Chrome, even if npm test fails)
  const featVerifyMarker = join(base, 'feat-verify-ran');
  writeFileSync(
    join(repo, 'mark-feat-verify.mjs'),
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(featVerifyMarker)}, '1');\n`
  );
  writePkg('node -e "process.exit(0)"', 'node mark-feat-verify.mjs', 'node -e "process.exit(1)"');
  git(repo, ['add', 'package.json', 'mark-feat-verify.mjs']);
  git(repo, ['commit', '-m', 'test: passing check and verify:site on feature branch']);
  const featPush = git(repo, ['push', 'origin', 'feature/fast-push'], { env: noChromeEnv });
  check(
    'pre-push allows non-main branch when npm run check and verify:site pass without Chrome',
    featPush.status === 0 && existsSync(featVerifyMarker),
    featPush.stderr
  );

  // 10. pre-push skips checks on branch deletion (even when scripts would fail)
  writePkg('node -e "process.exit(1)"', 'node -e "process.exit(1)"', 'node -e "process.exit(1)"');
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
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(verifyMarker)}, '1');\n`
  );
  writeFileSync(
    join(repo, 'mark.mjs'),
    `import assert from 'node:assert/strict';\nimport { writeFileSync } from 'node:fs';\nassert.deepEqual(process.argv.slice(2), ['--suite', 'all']);\nassert.equal(process.env.E2E_SUITE, 'touch');\nwriteFileSync(${JSON.stringify(testMarker)}, '1');\n`
  );
  writePkg('node -e "process.exit(0)"', 'node mark-verify.mjs', 'node mark.mjs');
  git(repo, ['add', 'package.json', 'mark-verify.mjs', 'mark.mjs']);
  git(repo, ['commit', '-m', 'test: passing check, verify:site, and test']);
  const okMainPush = git(repo, ['push', 'origin', 'main'], { env: { ...chromeEnv, E2E_SUITE: 'touch' } });
  check(
    'pre-push passes on main and explicitly runs all E2E despite inherited partial-suite env',
    okMainPush.status === 0 && existsSync(verifyMarker) && existsSync(testMarker),
    okMainPush.stderr
  );

  // 12. pre-commit blocks staged syntax errors even when TMPDIR traverses a symlink
  if (process.platform !== 'win32') {
    const realTmp = join(base, 'real-tmpdir');
    const linkTmp = join(base, 'link-tmpdir');
    mkdirSync(realTmp, { recursive: true });
    symlinkSync(realTmp, linkTmp, 'dir');
    writeFileSync(join(repo, 'broken-symlink-tmp.js'), 'const x = (;\n');
    git(repo, ['add', 'broken-symlink-tmp.js']);
    const symlinkTmpCommit = git(repo, ['commit', '-m', 'test: broken js under symlinked TMPDIR'], {
      env: { ...cleanEnv, TMPDIR: linkTmp },
    });
    const symlinkTmpOutput = `${symlinkTmpCommit.stdout}\n${symlinkTmpCommit.stderr}`;
    check(
      'pre-commit blocks staged syntax error when TMPDIR traverses a symlink',
      symlinkTmpCommit.status !== 0 && symlinkTmpOutput.includes('broken-symlink-tmp.js'),
      `status=${symlinkTmpCommit.status} stderr=${symlinkTmpCommit.stderr}`
    );
    git(repo, ['reset', 'HEAD', '--', 'broken-symlink-tmp.js']);
    unlinkSync(join(repo, 'broken-symlink-tmp.js'));
  }

  // 13. Minimal repo without index.html/sw.js still allows safe deletion-only commits
  writeFileSync(join(repo, 'deletable.txt'), 'safe to delete\n');
  git(repo, ['add', 'deletable.txt']);
  const addDeletable = git(repo, ['commit', '-m', 'test: add deletable file']);
  check('minimal repo commits deletable file', addDeletable.status === 0, addDeletable.stderr);
  git(repo, ['rm', 'deletable.txt']);
  const minimalDeleteOnly = git(repo, ['commit', '-m', 'test: deletion-only commit in minimal repo']);
  check(
    'pre-commit allows safe deletion-only commit in minimal repo without index.html/sw.js',
    minimalDeleteOnly.status === 0,
    `status=${minimalDeleteOnly.status} stderr=${minimalDeleteOnly.stderr}`
  );

  // 14. Deletion-only required-file checks, sw.js deploy marker checks, index.html importmap/asset
  //     checks, referenced asset deletion checks, and partial-staging isolation
  const fullRepo = join(base, 'full-asset-repo');
  mkdirSync(join(fullRepo, '.githooks'), { recursive: true });
  mkdirSync(join(fullRepo, 'scripts'), { recursive: true });
  mkdirSync(join(fullRepo, 'src'), { recursive: true });
  mkdirSync(join(fullRepo, 'vendor', 'three'), { recursive: true });
  copyFileSync(PRE_COMMIT_SRC, join(fullRepo, '.githooks', 'pre-commit'));
  copyFileSync(PRE_PUSH_SRC, join(fullRepo, '.githooks', 'pre-push'));
  copyFileSync(CHECK_SRC, join(fullRepo, 'scripts', 'check.mjs'));
  copyFileSync(EDITORCONFIG_SRC, join(fullRepo, '.editorconfig'));
  if (process.platform !== 'win32') {
    chmodSync(join(fullRepo, '.githooks', 'pre-commit'), 0o755);
    chmodSync(join(fullRepo, '.githooks', 'pre-push'), 0o755);
  }
  const validSw = "const CACHE = 'vibes-dev';\nself.addEventListener('install', () => self.skipWaiting());\n";
  const brokenSw = "const CACHE = 'vibes-broken';\nself.addEventListener('install', () => self.skipWaiting());\n";
  const validHtml = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '  <link rel="stylesheet" href="./styles.css" />',
    '  <script type="importmap">',
    '  {',
    '    "imports": {',
    '      "three": "./vendor/three/three.module.min.js"',
    '    }',
    '  }',
    '  </script>',
    '</head>',
    '<body>',
    '  <script type="module" src="./src/main.js"></script>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
  writeFileSync(join(fullRepo, 'package.json'), '{"name": "asset-test", "type": "module"}\n');
  writeFileSync(join(fullRepo, 'manifest.webmanifest'), '{"name": "Asset Test", "start_url": "./"}\n');
  writeFileSync(join(fullRepo, '.quality.json'), '{"ok": true}\n');
  writeFileSync(join(fullRepo, 'sw.js'), validSw);
  writeFileSync(join(fullRepo, 'index.html'), validHtml);
  writeFileSync(join(fullRepo, 'styles.css'), 'body { margin: 0; }\n');
  writeFileSync(join(fullRepo, 'src', 'main.js'), 'export const booted = true;\n');
  writeFileSync(join(fullRepo, 'vendor', 'three', 'three.module.min.js'), 'export const VERSION = 1;\n');
  writeFileSync(join(fullRepo, 'unused.txt'), 'unused\n');

  git(fullRepo, ['init', '-b', 'main']);
  git(fullRepo, ['config', 'core.hooksPath', '.githooks']);
  git(fullRepo, ['add', '.']);
  const fullBoot = git(fullRepo, ['commit', '--no-verify', '-m', 'chore: bootstrap full asset repo']);
  check('bootstrap full asset test repo succeeds', fullBoot.status === 0, fullBoot.stderr);

  // 14a. Deletion-only commits of required core files must fail
  const requiredCoreDeletions = [
    { path: '.editorconfig', cachedOnly: false },
    { path: 'sw.js', cachedOnly: false },
    { path: 'index.html', cachedOnly: false },
    { path: 'package.json', cachedOnly: false },
    { path: 'manifest.webmanifest', cachedOnly: false },
    { path: '.quality.json', cachedOnly: false },
    { path: 'scripts/check.mjs', cachedOnly: false },
    { path: '.githooks/pre-commit', cachedOnly: true },
    { path: '.githooks/pre-push', cachedOnly: false },
  ];
  for (const item of requiredCoreDeletions) {
    const rmArgs = item.cachedOnly ? ['rm', '--cached', item.path] : ['rm', item.path];
    git(fullRepo, rmArgs);
    const delRes = git(fullRepo, ['commit', '-m', `test: delete required ${item.path}`]);
    check(
      `pre-commit blocks deletion-only commit removing required file ${item.path}`,
      delRes.status !== 0 && delRes.stderr.includes(item.path),
      `status=${delRes.status} stderr=${delRes.stderr}`
    );
    git(fullRepo, ['reset', 'HEAD', '--', item.path]);
    if (!item.cachedOnly) git(fullRepo, ['checkout', '--', item.path]);
  }

  // 14b. Deletion-only commit of a local asset referenced by index.html must fail even when index.html is unchanged
  for (const assetPath of ['styles.css', 'src/main.js', 'vendor/three/three.module.min.js']) {
    git(fullRepo, ['rm', assetPath]);
    const delAssetRes = git(fullRepo, ['commit', '-m', `test: delete referenced asset ${assetPath}`]);
    check(
      `pre-commit blocks deletion-only commit removing index.html asset ${assetPath}`,
      delAssetRes.status !== 0 &&
        delAssetRes.stderr.includes('index.html') &&
        delAssetRes.stderr.includes(assetPath),
      `status=${delAssetRes.status} stderr=${delAssetRes.stderr}`
    );
    git(fullRepo, ['reset', 'HEAD', '--', assetPath]);
    git(fullRepo, ['checkout', '--', assetPath]);
  }

  // 14c. Deletion-only commit of an unreferenced non-required file must succeed
  git(fullRepo, ['rm', 'unused.txt']);
  const delUnusedRes = git(fullRepo, ['commit', '-m', 'test: delete unreferenced unused.txt']);
  check(
    'pre-commit allows deletion-only commit of unreferenced non-required file',
    delUnusedRes.status === 0,
    `status=${delUnusedRes.status} stderr=${delUnusedRes.stderr}`
  );

  // 14d. sw.js deploy cache marker checks + partial-staging isolation
  writeFileSync(join(fullRepo, 'sw.js'), brokenSw);
  git(fullRepo, ['add', 'sw.js']);
  const badSwCommit = git(fullRepo, ['commit', '-m', 'test: broken sw.js marker']);
  check(
    'pre-commit blocks staged sw.js missing deploy cache marker',
    badSwCommit.status !== 0 && badSwCommit.stderr.includes("const CACHE = 'vibes-dev';"),
    `status=${badSwCommit.status} stderr=${badSwCommit.stderr}`
  );

  // Partial staging: invalid staged sw.js + valid worktree must still fail
  writeFileSync(join(fullRepo, 'sw.js'), validSw);
  const partialBadSw = git(fullRepo, ['commit', '-m', 'test: invalid staged sw.js with valid worktree']);
  check(
    'pre-commit blocks invalid staged sw.js even when worktree restores marker',
    partialBadSw.status !== 0 && partialBadSw.stderr.includes("const CACHE = 'vibes-dev';"),
    `status=${partialBadSw.status} stderr=${partialBadSw.stderr}`
  );
  git(fullRepo, ['reset', 'HEAD', 'sw.js']);
  git(fullRepo, ['checkout', '--', 'sw.js']);

  // Partial staging: valid staged sw.js + invalid worktree must pass
  writeFileSync(join(fullRepo, 'sw.js'), `${validSw}// staged comment\n`);
  git(fullRepo, ['add', 'sw.js']);
  writeFileSync(join(fullRepo, 'sw.js'), brokenSw);
  const partialGoodSw = git(fullRepo, ['commit', '-m', 'test: valid staged sw.js with broken worktree']);
  check(
    'pre-commit allows valid staged sw.js even when worktree omits marker',
    partialGoodSw.status === 0,
    `status=${partialGoodSw.status} stderr=${partialGoodSw.stderr}`
  );
  git(fullRepo, ['checkout', '--', 'sw.js']);

  // 14e. index.html importmap JSON & local asset checks + partial-staging isolation
  const invalidHtmlCases = [
    {
      label: 'invalid importmap JSON',
      html: validHtml.replace('"three": "./vendor/three/three.module.min.js"', '"three": '),
      expect: 'invalid importmap JSON',
    },
    {
      label: 'missing importmap target',
      html: validHtml.replace('./vendor/three/three.module.min.js', './vendor/three/missing.js'),
      expect: 'importmap target',
    },
    {
      label: 'missing link href asset',
      html: validHtml.replace('./styles.css', './missing.css'),
      expect: 'referenced local asset',
    },
    {
      label: 'missing script src asset',
      html: validHtml.replace('./src/main.js', './src/missing.js'),
      expect: 'referenced local asset',
    },
  ];
  for (const tc of invalidHtmlCases) {
    writeFileSync(join(fullRepo, 'index.html'), tc.html);
    git(fullRepo, ['add', 'index.html']);
    const badHtmlRes = git(fullRepo, ['commit', '-m', `test: ${tc.label}`]);
    check(
      `pre-commit blocks staged index.html with ${tc.label}`,
      badHtmlRes.status !== 0 && badHtmlRes.stderr.includes(tc.expect),
      `status=${badHtmlRes.status} stderr=${badHtmlRes.stderr}`
    );
    git(fullRepo, ['reset', 'HEAD', 'index.html']);
    git(fullRepo, ['checkout', '--', 'index.html']);
  }

  // Partial staging: invalid staged index.html + valid worktree must fail
  writeFileSync(join(fullRepo, 'index.html'), validHtml.replace('./styles.css', './missing-partial.css'));
  git(fullRepo, ['add', 'index.html']);
  writeFileSync(join(fullRepo, 'index.html'), validHtml);
  const partialBadHtml = git(fullRepo, ['commit', '-m', 'test: invalid staged index.html with valid worktree']);
  check(
    'pre-commit blocks invalid staged index.html even when worktree is valid',
    partialBadHtml.status !== 0 && partialBadHtml.stderr.includes('missing-partial.css'),
    `status=${partialBadHtml.status} stderr=${partialBadHtml.stderr}`
  );
  git(fullRepo, ['reset', 'HEAD', 'index.html']);
  git(fullRepo, ['checkout', '--', 'index.html']);

  // Partial staging: valid staged index.html + invalid worktree must pass
  writeFileSync(join(fullRepo, 'index.html'), validHtml.replace('<body>', '<body><!-- valid -->'));
  git(fullRepo, ['add', 'index.html']);
  writeFileSync(join(fullRepo, 'index.html'), validHtml.replace('./styles.css', './broken-worktree.css'));
  const partialGoodHtml = git(fullRepo, ['commit', '-m', 'test: valid staged index.html with broken worktree']);
  check(
    'pre-commit allows valid staged index.html even when worktree is broken',
    partialGoodHtml.status === 0,
    `status=${partialGoodHtml.status} stderr=${partialGoodHtml.stderr}`
  );
  git(fullRepo, ['checkout', '--', 'index.html']);
} finally {
  rmSync(base, { recursive: true, force: true });
}

if (failed) {
  console.error(`${failed} hook check(s) failed`);
  process.exit(1);
}
