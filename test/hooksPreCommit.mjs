// Pure-Node checks for .githooks/pre-commit syntax and EditorConfig validation
// (sections 4 through 5d-1b).
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHookTestContext } from './hooks.helper.mjs';

const { git, check, writePkg, setupHookRepo, cleanup, finish } =
  createHookTestContext('solistation-hooks-pre-commit-');

try {
  const { repo } = setupHookRepo({
    withRemote: false,
    executableHooks: true,
    configureHooksPath: true,
    bootstrap: false,
  });

  // 4. pre-commit fails closed on unborn repo (no HEAD validator), then passes on valid staged .mjs
  writePkg(repo, 'node -e "process.exit(0)"', 'node -e "process.exit(0)"', 'node -e "process.exit(0)"');
  writeFileSync(join(repo, 'README.md'), '# test\n');
  git(repo, ['add', 'package.json', 'README.md', '.editorconfig', '.githooks', 'scripts/check.mjs']);
  const unbornCommit = git(repo, ['commit', '-m', 'chore: unborn commit must fail closed']);
  check(
    'pre-commit fails closed when HEAD does not exist yet',
    unbornCommit.status !== 0 && unbornCommit.stderr.includes('HEAD does not exist'),
    `status=${unbornCommit.status} stderr=${unbornCommit.stderr}`,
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
    partialBadCommit.stderr,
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
    partialGoodCommit.stderr,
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
      `status=${invalidRes.status} stderr=${invalidRes.stderr}`,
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
      `status=${validRes.status} stderr=${validRes.stderr}`,
    );

    // Partial staging: invalid staged + valid worktree must fail
    writeFileSync(absPath, tc.invalid);
    git(repo, ['add', tc.filePath]);
    writeFileSync(absPath, tc.valid);
    const partialInvalidRes = git(repo, ['commit', '-m', `test: partial invalid ${tc.label}`]);
    check(
      `pre-commit blocks invalid staged ${tc.label} even when worktree is valid`,
      partialInvalidRes.status !== 0,
      `status=${partialInvalidRes.status} stderr=${partialInvalidRes.stderr}`,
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
      `status=${partialValidRes.status} stderr=${partialValidRes.stderr}`,
    );
    git(repo, ['checkout', '--', tc.filePath]);
  }

  // Python commits must never leave __pycache__ in the working tree
  check(
    'pre-commit Python validation leaves no __pycache__ in working tree',
    !existsSync(join(repo, 'scripts', '__pycache__')) && !existsSync(join(repo, '__pycache__')),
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
      `status=${ecRes.status} stderr=${ecRes.stderr}`,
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
    binVendorCommit.stderr,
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
      `status=${nonExecHookCommit.status} stderr=${nonExecHookCommit.stderr}`,
    );
    git(repo, ['reset', 'HEAD', '.githooks/commit-msg']);
    rmSync(nonExecHook, { force: true });
  }
} finally {
  cleanup();
}

finish();
