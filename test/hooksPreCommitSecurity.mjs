// Pure-Node checks for .githooks/pre-commit security, isolation, symlinks,
// and edge cases (sections 5d-2 through 5e and 12).
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  CHECK_SRC,
  createHookTestContext,
  EDITORCONFIG_SRC,
  PRE_COMMIT_SRC,
} from './hooks.helper.mjs';

const { base, cleanEnv, run, git, check, setupHookRepo, cleanup, finish } =
  createHookTestContext('solistation-hooks-pre-commit-sec-');

try {
  const { repo } = setupHookRepo({
    withRemote: false,
    executableHooks: true,
    configureHooksPath: true,
    bootstrap: true,
  });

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
      `status=${validDespiteDamage.status} stderr=${validDespiteDamage.stderr}`,
    );

    // Unstaged bypass (process.exit(0)) in scripts/check.mjs must NOT allow invalid staged files
    writeFileSync(join(repo, 'scripts', 'check.mjs'), '#!/usr/bin/env node\nprocess.exit(0);\n');
    writeFileSync(join(repo, 'staged-invalid-despite-bypass.js'), 'export const bad = (\n');
    git(repo, ['add', 'staged-invalid-despite-bypass.js']);
    const blockedJsBypass = git(repo, ['commit', '-m', 'test: invalid staged JS despite unstaged bypass']);
    check(
      'pre-commit blocks invalid staged JS despite unstaged working-tree checker bypass',
      blockedJsBypass.status !== 0,
      `status=${blockedJsBypass.status} stderr=${blockedJsBypass.stderr}`,
    );
    git(repo, ['reset', 'HEAD', 'staged-invalid-despite-bypass.js']);
    rmSync(join(repo, 'staged-invalid-despite-bypass.js'));

    writeFileSync(join(repo, 'staged-invalid-despite-bypass.json'), '{"bad": }\n');
    git(repo, ['add', 'staged-invalid-despite-bypass.json']);
    const blockedJsonBypass = git(repo, ['commit', '-m', 'test: invalid staged JSON despite unstaged bypass']);
    check(
      'pre-commit blocks invalid staged JSON despite unstaged working-tree checker bypass',
      blockedJsonBypass.status !== 0,
      `status=${blockedJsonBypass.status} stderr=${blockedJsonBypass.stderr}`,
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
    `status=${stagedBypassRes.status} sentinel=${existsSync(stagedCheckerSentinel)} stderr=${stagedBypassRes.stderr}`,
  );
  git(repo, ['reset', 'HEAD', 'broken-with-staged-checker.js']);
  rmSync(join(repo, 'broken-with-staged-checker.js'));

  // Staging a syntactically valid modified scripts/check.mjs alone is syntax-checked as data
  // without executing it.
  const stagedCheckerValidRes = git(repo, ['commit', '-m', 'test: staged checker syntax-checked as data']);
  check(
    'pre-commit syntax-checks valid staged scripts/check.mjs as data without executing it',
    stagedCheckerValidRes.status === 0 && !existsSync(stagedCheckerSentinel),
    `status=${stagedCheckerValidRes.status} sentinel=${existsSync(stagedCheckerSentinel)} stderr=${stagedCheckerValidRes.stderr}`,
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
    `status=${stagedCheckerBrokenRes.status} stderr=${stagedCheckerBrokenRes.stderr}`,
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
    `status=${missingHeadRes.status} stderr=${missingHeadRes.stderr}`,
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
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(incompatSentinel)}, 'ran');\nprocess.exit(0);\n`,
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
    `status=${incompatRes.status} sentinel=${existsSync(incompatSentinel)} stderr=${incompatRes.stderr}`,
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
      `status=${symlinkHeadRes.status} stderr=${symlinkHeadRes.stderr}`,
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
      `status=${isolatedOk.status} sentinel=${existsSync(pyShadowSentinel)} stderr=${isolatedOk.stderr}`,
    );

    writeFileSync(join(repo, 'scripts', 'isolated_bad.py'), 'def broken(:\n    pass\n');
    git(repo, ['add', 'scripts/isolated_bad.py']);
    const isolatedBad = git(repo, ['commit', '-m', 'test: isolated python invalid'], { env: shadowEnv });
    check(
      'pre-commit catches invalid Python in isolated mode without shadow execution',
      isolatedBad.status !== 0 && !existsSync(pyShadowSentinel),
      `status=${isolatedBad.status} sentinel=${existsSync(pyShadowSentinel)} stderr=${isolatedBad.stderr}`,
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
      `status=${newJsLinkRes.status} stderr=${newJsLinkRes.stderr}`,
    );
    git(repo, ['reset', 'HEAD', 'new-symlink.js']);
    unlinkSync(join(repo, 'new-symlink.js'));

    symlinkSync('package.json', join(repo, 'new-symlink.json'));
    git(repo, ['add', 'new-symlink.json']);
    const newJsonLinkRes = git(repo, ['commit', '-m', 'test: new json symlink']);
    check(
      'pre-commit rejects newly staged JSON symlink (mode 120000)',
      newJsonLinkRes.status !== 0 && newJsonLinkRes.stderr.includes('120000'),
      `status=${newJsonLinkRes.status} stderr=${newJsonLinkRes.stderr}`,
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
      `status=${convJsLinkRes.status} stderr=${convJsLinkRes.stderr}`,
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
      `status=${convCssLinkRes.status} stderr=${convCssLinkRes.stderr}`,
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
      `status=${unmergedHookRes.status} stderr=${unmergedHookRes.stderr}`,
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
        `status=${badUnusual.status} stderr=${badUnusual.stderr}`,
      );
      git(repo, ['--literal-pathspecs', 'reset', 'HEAD', '--', uc.name]);

      writeFileSync(absPath, uc.valid);
      git(repo, ['--literal-pathspecs', 'add', '--', uc.name]);
      const goodUnusual = git(repo, ['commit', '-m', `test: valid ${uc.label}`]);
      check(
        `pre-commit allows valid unusual filename (${uc.label})`,
        goodUnusual.status === 0,
        `status=${goodUnusual.status} stderr=${goodUnusual.stderr}`,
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
      `status=${symlinkPkgRes.status} stderr=${symlinkPkgRes.stderr}`,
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
      `status=${unmergedPkgRes.status} stderr=${unmergedPkgRes.stderr}`,
    );
  }

  // 5e. Missing python3 warns without failing outside CI, and fails when CI is set
  if (process.platform !== 'win32') {
    const noPyBin = join(base, 'no-py-bin');
    mkdirSync(noPyBin, { recursive: true });
    const requiredTools = ['git', 'sh', 'mktemp', 'mkdir', 'dirname', 'rm', 'grep'];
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
        `status=${warnCommit.status} stderr=${warnCommit.stderr}`,
      );

      writeFileSync(pyNoBinFile, 'x = 2\n');
      git(repo, ['add', 'scripts/no_py_test.py']);
      const ciFailCommit = git(repo, ['commit', '-m', 'test: python3 missing in CI'], {
        env: { ...noPyEnv, CI: 'true' },
      });
      check(
        'pre-commit fails when python3 is missing in CI',
        ciFailCommit.status !== 0 && ciFailCommit.stderr.includes('python3'),
        `status=${ciFailCommit.status} stderr=${ciFailCommit.stderr}`,
      );
      git(repo, ['reset', 'HEAD', 'scripts/no_py_test.py']);
      git(repo, ['checkout', '--', 'scripts/no_py_test.py']);
    }
  }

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
      `status=${symlinkTmpCommit.status} stderr=${symlinkTmpCommit.stderr}`,
    );
    git(repo, ['reset', 'HEAD', '--', 'broken-symlink-tmp.js']);
    unlinkSync(join(repo, 'broken-symlink-tmp.js'));
  }
} finally {
  cleanup();
}

finish();
