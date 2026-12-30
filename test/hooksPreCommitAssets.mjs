// Pure-Node checks for .githooks/pre-commit deletion-only, required-file,
// sw.js deploy marker, and index.html asset/importmap validation (sections 13 and 14).
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CHECK_SRC,
  createHookTestContext,
  EDITORCONFIG_SRC,
  PRE_COMMIT_SRC,
  PRE_PUSH_SRC,
} from './hooks.helper.mjs';

const { base, git, check, setupHookRepo, cleanup, finish } =
  createHookTestContext('solistation-hooks-pre-commit-assets-');

try {
  const { repo } = setupHookRepo({
    withRemote: false,
    executableHooks: true,
    configureHooksPath: true,
    bootstrap: true,
  });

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
    `status=${minimalDeleteOnly.status} stderr=${minimalDeleteOnly.stderr}`,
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
      `status=${delRes.status} stderr=${delRes.stderr}`,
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
      `status=${delAssetRes.status} stderr=${delAssetRes.stderr}`,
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
    `status=${delUnusedRes.status} stderr=${delUnusedRes.stderr}`,
  );

  // 14d. sw.js deploy cache marker checks + partial-staging isolation
  writeFileSync(join(fullRepo, 'sw.js'), brokenSw);
  git(fullRepo, ['add', 'sw.js']);
  const badSwCommit = git(fullRepo, ['commit', '-m', 'test: broken sw.js marker']);
  check(
    'pre-commit blocks staged sw.js missing deploy cache marker',
    badSwCommit.status !== 0 && badSwCommit.stderr.includes("const CACHE = 'vibes-dev';"),
    `status=${badSwCommit.status} stderr=${badSwCommit.stderr}`,
  );

  // Partial staging: invalid staged sw.js + valid worktree must still fail
  writeFileSync(join(fullRepo, 'sw.js'), validSw);
  const partialBadSw = git(fullRepo, ['commit', '-m', 'test: invalid staged sw.js with valid worktree']);
  check(
    'pre-commit blocks invalid staged sw.js even when worktree restores marker',
    partialBadSw.status !== 0 && partialBadSw.stderr.includes("const CACHE = 'vibes-dev';"),
    `status=${partialBadSw.status} stderr=${partialBadSw.stderr}`,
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
    `status=${partialGoodSw.status} stderr=${partialGoodSw.stderr}`,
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
      `status=${badHtmlRes.status} stderr=${badHtmlRes.stderr}`,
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
    `status=${partialBadHtml.status} stderr=${partialBadHtml.stderr}`,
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
    `status=${partialGoodHtml.status} stderr=${partialGoodHtml.stderr}`,
  );
  git(fullRepo, ['checkout', '--', 'index.html']);
} finally {
  cleanup();
}

finish();
