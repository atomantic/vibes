import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  checkCssFile,
  checkEditorConfig,
  checkEsModules,
  checkIndexHtmlAndImportMap,
  checkJsonAndManifest,
  checkJsonFile,
  checkJsSyntax,
  checkPythonFiles,
  checkShellFiles,
  checkStagedFiles,
  checkYamlFile,
  checkYamlFiles,
  discoverJsFiles,
  discoverJsonFiles,
  discoverShellFiles,
  discoverYamlFiles,
  matchEditorConfigGlob,
  parseEditorConfig,
  parseYamlDocument,
  resolveEditorConfigRules,
  STAGED_VALIDATOR_PROTOCOL,
  validateFiles,
} from '../scripts/check.mjs';

async function withFixture(files, run) {
  const root = mkdtempSync(join(tmpdir(), 'solistation-check-'));
  try {
    const paths = [];
    for (const [relPath, content] of Object.entries(files)) {
      const absPath = join(root, relPath);
      mkdirSync(join(absPath, '..'), { recursive: true });
      if (Buffer.isBuffer(content)) writeFileSync(absPath, content);
      else writeFileSync(absPath, content, 'utf8');
      paths.push(absPath);
    }
    return await run({ root, paths });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// 1. Mixed simple-dot and computed property access in `.then(mod => ...)` must not report `second` unused.
await withFixture(
  {
    'src/fixture.js': 'export const first = 1;\nexport const second = 2;\n',
    'test/consumer.mjs': [
      "import assert from 'node:assert/strict';",
      "export async function run() {",
      "  await import('../src/fixture.js').then(mod => assert.equal(mod.first + mod['second'], 3));",
      '}',
      '',
    ].join('\n'),
  },
  async ({ root, paths }) => {
    const consumer = await import(pathToFileURL(join(root, 'test/consumer.mjs')).href);
    await consumer.run();
    const errs = checkEsModules(paths, {}, { root });
    assert.deepEqual(errs, [], `expected 0 errors for mixed dot + computed access, got:\n${errs.join('\n')}`);
  },
);

// 2. Mixed simple-dot and passed-through / escaped namespace in `.then(mod => ...)` must mark wildcard.
await withFixture(
  {
    'src/fixture.js': 'export const first = 1;\nexport const second = 2;\n',
    'test/consumer.mjs': [
      "import assert from 'node:assert/strict';",
      'function sumValues(ns) { return Object.values(ns).reduce((a, b) => a + b, 0); }',
      'export async function run() {',
      "  await import('../src/fixture.js').then((mod) => {",
      '    assert.equal(mod.first, 1);',
      '    assert.equal(sumValues(mod), 3);',
      '  });',
      '}',
      '',
    ].join('\n'),
  },
  async ({ root, paths }) => {
    const consumer = await import(pathToFileURL(join(root, 'test/consumer.mjs')).href);
    await consumer.run();
    const errs = checkEsModules(paths, {}, { root });
    assert.deepEqual(errs, [], `expected 0 errors for passed-through namespace, got:\n${errs.join('\n')}`);
  },
);

// 3. Mixed simple-dot and destructured / spread namespace inside `.then(mod => ...)` must mark wildcard.
await withFixture(
  {
    'src/destructured.js': 'export const first = 1;\nexport const second = 2;\n',
    'src/spread.js': 'export const first = 1;\nexport const second = 2;\n',
    'test/consumer.mjs': [
      "export const a = import('../src/destructured.js').then(mod => { const { second } = mod; return mod.first + second; });",
      "export const b = import('../src/spread.js').then(mod => ({ a: mod.first, ...mod }));",
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.deepEqual(errs, [], `expected 0 errors for destructured/spread namespace, got:\n${errs.join('\n')}`);
  },
);

// 4. Pure simple-dot access in `.then(mod => ...)` (including browser-evaluated `/src/...` strings)
//    still flags genuinely unreferenced exports while marking accessed ones as referenced.
await withFixture(
  {
    'src/fixture.js': 'export const first = 1;\nexport const second = 2;\n',
    'src/browserFixture.js': 'export function focusableIn() {}\nexport function isVisible() {}\n',
    'test/consumer.mjs': [
      "export const p = import('../src/fixture.js').then((mod) => mod.first + 1);",
      "export const ev = (code) => code;",
      "export const q = ev(`import('/src/browserFixture.js').then((m) => m.focusableIn())`);",
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.equal(errs.length, 2, `expected 2 unreferenced export errors, got:\n${errs.join('\n')}`);
    assert.ok(errs.some((e) => e.includes('src/fixture.js') && e.includes('unreferenced export "second"')), errs.join('\n'));
    assert.ok(errs.some((e) => e.includes('src/browserFixture.js') && e.includes('unreferenced export "isVisible"')), errs.join('\n'));
  },
);

// 5. Computed/rest destructuring, chained `.then(...)` destructuring, and `import def, * as ns` are all conservative.
await withFixture(
  {
    'src/computedDestr.js': 'export const first = 1;\nexport const second = 2;\n',
    'src/chainedThen.js': 'export const first = 1;\nexport const second = 2;\n',
    'src/defaultAndStar.js': 'export default 0;\nexport const first = 1;\nexport const second = 2;\n',
    'test/consumer.mjs': [
      "import def, * as ns from '../src/defaultAndStar.js';",
      "export async function run() {",
      "  const { first, ['second']: s } = await import('../src/computedDestr.js');",
      "  const { total } = await import('../src/chainedThen.js').then(mod => ({ total: mod.first + mod['second'] }));",
      '  return def + ns.first + first + s + total;',
      '}',
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.deepEqual(errs, [], `expected 0 errors for conservative destructuring/namespace cases, got:\n${errs.join('\n')}`);
  },
);

// 6. Browser-evaluated code can contain a template with literal commas or
//    parentheses inside a promise callback. The lightweight callback scanner
//    must not truncate at that punctuation and declare used exports dead.
await withFixture(
  {
    'src/numbers.js': 'export const first = 1;\nexport const second = 2;\n',
    'src/nestedTemplate.js': 'export const first = 1;\nexport const second = 2;\n',
    'src/regex.js': 'export const first = 1;\nexport const second = 2;\n',
    'test/consumer.mjs': [
      'export const ev = (code) => code;',
      `ev("import('/src/numbers.js').then(mod => \`\${mod.first}, \${mod.second}\`)");`,
      `ev("import('/src/nestedTemplate.js').then(mod => \`\${mod.first}) (, \${mod.second}\`)");`,
      `ev("import('/src/regex.js').then(mod => mod.first + /[,)]/.source.length + mod.second)");`,
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.deepEqual(errs, [], `ambiguous browser callback must preserve used exports:\n${errs.join('\n')}`);
  },
);

// 7. Dynamic discovery finds root JS/MJS/CJS, nested .cjs, root JSON/webmanifest, and shell scripts,
//    while skipping vendor/, node_modules/, .git/, and _site/.
await withFixture(
  {
    'custom-root.mjs': 'export const ok = 1;\n',
    'root-cjs.cjs': 'module.exports = 1;\n',
    'extra.json': '{"ok": true}\n',
    'package.json': '{"name": "test"}\n',
    '.quality.json': '{"version": 1}\n',
    'manifest.webmanifest': '{"name": "Test"}\n',
    'src/nested.cjs': 'module.exports = 2;\n',
    'test/helper.cjs': 'module.exports = 3;\n',
    'scripts/tool.cjs': 'module.exports = 4;\n',
    '.githooks/pre-commit': '#!/usr/bin/env sh\nexit 0\n',
    '.githooks/pre-push': '#!/usr/bin/env sh\nexit 0\n',
    'scripts/deploy.sh': '#!/usr/bin/env sh\necho ok\n',
    'vendor/ignored.js': 'syntax error ((\n',
    '_site/ignored.sh': 'if [;\n',
    'node_modules/pkg/index.cjs': 'module.exports = 0;\n',
  },
  ({ root }) => {
    const { rootJsFiles, nestedJsFiles, jsFiles } = discoverJsFiles(root);
    assert.deepEqual(
      rootJsFiles.map((p) => p.slice(root.length + 1)),
      ['custom-root.mjs', 'root-cjs.cjs'],
    );
    assert.deepEqual(
      nestedJsFiles.map((p) => p.slice(root.length + 1)),
      ['scripts/tool.cjs', 'src/nested.cjs', 'test/helper.cjs'],
    );
    assert.equal(jsFiles.length, 5);

    const jsonFiles = discoverJsonFiles(root);
    assert.deepEqual(
      jsonFiles.map((p) => p.slice(root.length + 1)),
      ['.quality.json', 'extra.json', 'manifest.webmanifest', 'package.json'],
    );
    const jsonCheck = checkJsonAndManifest({ root });
    assert.equal(jsonCheck.count, 4);
    assert.deepEqual(jsonCheck.errors, []);

    const shellFiles = discoverShellFiles(root);
    assert.deepEqual(
      shellFiles.map((p) => p.slice(root.length + 1)),
      ['.githooks/pre-commit', '.githooks/pre-push', 'scripts/deploy.sh'],
    );
  },
);

// 8. Nested .cjs syntax errors are caught by checkJsSyntax with the failing file path.
await withFixture(
  {
    'src/broken.cjs': 'module.exports = (\n',
  },
  async ({ root }) => {
    const { jsFiles } = discoverJsFiles(root);
    const { failed, errors } = await checkJsSyntax(jsFiles, { root, stdio: 'ignore' });
    assert.equal(failed, 1);
    assert.equal(errors.length, 1);
    assert.ok(errors[0].includes('src/broken.cjs'), errors[0]);
  },
);

// 9. Python discovery checks test/*.py and scripts/*.py and reports syntax errors with file path.
await withFixture(
  {
    'scripts/ok.py': 'def ok():\n    return 1\n',
    'test/test_broken.py': 'def broken(:\n    pass\n',
    'vendor/ignored.py': 'def ignored(:\n',
  },
  ({ root }) => {
    const { count, errors } = checkPythonFiles({ root, ci: true });
    assert.equal(count, 2);
    assert.equal(errors.length, 1, `expected 1 Python error, got:\n${errors.join('\n')}`);
    assert.ok(errors[0].includes('test/test_broken.py'), errors[0]);
  },
);

// 10. Shell hook check validates .githooks/* and *.sh with `sh -n`, enforces POSIX execute bit on .githooks/*,
//     catches syntax errors, and fails in CI if sh is missing.
await withFixture(
  {
    '.githooks/pre-commit': '#!/usr/bin/env sh\nset -eu\necho ok\n',
    '.githooks/pre-push': '#!/usr/bin/env sh\nif [ -n "x" ]; then\n  echo ok\nfi\n',
    'scripts/helper.sh': '#!/usr/bin/env sh\necho helper\n',
  },
  ({ root }) => {
    if (process.platform !== 'win32') {
      // Non-executable .githooks/* must fail on POSIX, while non-executable *.sh is allowed.
      const nonExecRes = checkShellFiles({ root, ci: true });
      assert.equal(nonExecRes.count, 3);
      assert.equal(nonExecRes.errors.length, 2, `expected 2 non-executable hook errors, got:\n${nonExecRes.errors.join('\n')}`);
      assert.ok(nonExecRes.errors.some((e) => e.includes('.githooks/pre-commit') && e.includes('executable')));
      assert.ok(nonExecRes.errors.some((e) => e.includes('.githooks/pre-push') && e.includes('executable')));

      // Mode bit check must be skipped on win32.
      const win32Res = checkShellFiles({ root, ci: true, platform: 'win32' });
      assert.equal(win32Res.count, 3);
      assert.deepEqual(win32Res.errors, []);

      chmodSync(join(root, '.githooks/pre-commit'), 0o755);
      chmodSync(join(root, '.githooks/pre-push'), 0o755);
    }

    const okRes = checkShellFiles({ root, ci: true });
    assert.equal(okRes.count, 3);
    assert.deepEqual(okRes.errors, []);

    const missingBinRes = checkShellFiles({ root, ci: true, shellBin: 'nonexistent-sh-binary-xyz' });
    assert.equal(missingBinRes.errors.length, 1);
    assert.ok(missingBinRes.errors[0].includes('failed to run'), missingBinRes.errors[0]);
  },
);

// 10b. checkShellFiles uses bash -n for *.sh scripts with a bash shebang.
await withFixture(
  {
    'scripts/bash-helper.sh': '#!/usr/bin/env bash\nset -euo pipefail\narr=(a b)\n[[ "${arr[0]}" =~ ^[a-z]+$ ]] && echo ok\n',
  },
  ({ root }) => {
    const res = checkShellFiles({ root, ci: true });
    assert.equal(res.count, 1);
    assert.deepEqual(res.errors, [], `expected bash script to pass via bash -n, got:\n${res.errors.join('\n')}`);
  },
);

await withFixture(
  {
    '.githooks/pre-commit': '#!/usr/bin/env sh\nif [ -n "x" ]; then\n  echo missing fi\n',
  },
  ({ root }) => {
    if (process.platform !== 'win32') chmodSync(join(root, '.githooks/pre-commit'), 0o755);
    const badRes = checkShellFiles({ root, ci: true });
    assert.equal(badRes.count, 1);
    assert.equal(badRes.errors.length, 1);
    assert.ok(badRes.errors[0].includes('.githooks/pre-commit'), badRes.errors[0]);
  },
);

// 11. checkIndexHtmlAndImportMap handles missing, null, and non-object `imports` with structured errors (no TypeError).
await withFixture(
  {
    'index.html': '<!doctype html><script type="importmap">{}</script>\n',
  },
  ({ root }) => {
    const { errors } = checkIndexHtmlAndImportMap({ root });
    assert.equal(errors.length, 1);
    assert.ok(errors[0].includes('missing a valid "imports" object'), errors[0]);
  },
);

await withFixture(
  {
    'index.html': '<!doctype html><script type="importmap">{"imports": null}</script>\n',
  },
  ({ root }) => {
    const { errors } = checkIndexHtmlAndImportMap({ root });
    assert.equal(errors.length, 1);
    assert.ok(errors[0].includes('missing a valid "imports" object'), errors[0]);
    assert.ok(!errors[0].includes('TypeError') && !errors[0].includes('Cannot convert'), errors[0]);
  },
);

await withFixture(
  {
    'index.html': '<!doctype html><script type="importmap">{"imports": ["three"]}</script>\n',
  },
  ({ root }) => {
    const { errors } = checkIndexHtmlAndImportMap({ root });
    assert.equal(errors.length, 1);
    assert.ok(errors[0].includes('missing a valid "imports" object'), errors[0]);
  },
);

// 12. checkEsModules classifies root sw.js as a browser module and rejects `node:*` imports,
//     while allowing `node:*` imports in Node scripts like serve.js.
await withFixture(
  {
    'sw.js': "import fs from 'node:fs';\nconsole.log(fs);\n",
    'serve.js': "import fs from 'node:fs';\nconsole.log(fs);\n",
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.equal(errs.length, 1, `expected 1 error for sw.js node:fs import, got:\n${errs.join('\n')}`);
    assert.ok(errs[0].includes('sw.js') && errs[0].includes('unmapped bare specifier "node:fs"'), errs[0]);
  },
);

// 13. .editorconfig parser, glob matching, rule precedence, and formatting violation checks.
{
  const parsed = parseEditorConfig([
    'root = true',
    '# comment',
    '[*]',
    'charset = utf-8',
    'end_of_line = lf',
    'insert_final_newline = true',
    'trim_trailing_whitespace = true',
    '[*.{js,mjs,cjs}]',
    'indent_style = space',
    'indent_size = 2',
    '[*.md]',
    'trim_trailing_whitespace = false',
  ].join('\n'));
  assert.equal(matchEditorConfigGlob('*', 'src/main.js'), true);
  assert.equal(matchEditorConfigGlob('*.{js,mjs,cjs}', 'scripts/check.mjs'), true);
  assert.equal(matchEditorConfigGlob('*.{js,mjs,cjs}', 'README.md'), false);
  assert.equal(matchEditorConfigGlob('*.md', 'docs/DEVELOPMENT.md'), true);

  const mdRules = resolveEditorConfigRules(parsed, 'docs/DEVELOPMENT.md');
  assert.equal(mdRules.trim_trailing_whitespace, 'false');
  assert.equal(mdRules.end_of_line, 'lf');
  const jsRules = resolveEditorConfigRules(parsed, 'src/main.js');
  assert.equal(jsRules.trim_trailing_whitespace, 'true');
  assert.equal(jsRules.indent_style, 'space');
}

const SAMPLE_EDITORCONFIG = [
  'root = true',
  '',
  '[*]',
  'charset = utf-8',
  'end_of_line = lf',
  'insert_final_newline = true',
  'trim_trailing_whitespace = true',
  '',
  '[*.{js,mjs,cjs,css,html,json,webmanifest,yml,yaml}]',
  'indent_style = space',
  'indent_size = 2',
  '',
  '[*.py]',
  'indent_style = space',
  'indent_size = 4',
  '',
  '[*.md]',
  'trim_trailing_whitespace = false',
  '',
].join('\n');

await withFixture(
  {
    '.editorconfig': SAMPLE_EDITORCONFIG,
    'src/clean.js': 'export const ok = 1;\n',
    'README.md': 'Line with markdown hard break  \n',
    'media/model.glb': Buffer.from([0x67, 0x6c, 0x54, 0x46, 0x00, 0xff]),
    'vendor/dirty.js': '\tbad\r\n',
    '_site/dirty.js': '\tbad\r\n',
  },
  ({ root }) => {
    const { count, errors } = checkEditorConfig({ root });
    assert.equal(count, 3);
    assert.deepEqual(errors, [], `expected 0 errors for clean fixture, got:\n${errors.join('\n')}`);
  },
);

await withFixture(
  {
    '.editorconfig': SAMPLE_EDITORCONFIG,
    'src/crlf.js': 'const a = 1;\r\nconst b = 2;\n',
    'src/no-newline.js': 'const a = 1;\nconst b = 2;',
    'src/trailing.js': 'const a = 1;\nconst b = 2;   \n',
    'src/tabs.py': 'def ok():\n\treturn 1\n',
    'src/bad-utf8.txt': Buffer.from([0xff, 0xfe, 0x80]),
    'src/bom.js': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('const a = 1;\n')]),
  },
  ({ root }) => {
    const { errors } = checkEditorConfig({ root });
    assert.ok(errors.some((e) => e.includes('src/crlf.js: line 1: CRLF line ending')), errors.join('\n'));
    assert.ok(errors.some((e) => e.includes('src/no-newline.js: line 2: missing final newline')), errors.join('\n'));
    assert.ok(errors.some((e) => e.includes('src/trailing.js: line 2: trailing whitespace')), errors.join('\n'));
    assert.ok(errors.some((e) => e.includes('src/tabs.py: line 2: tab indentation')), errors.join('\n'));
    assert.ok(errors.some((e) => e.includes('src/bad-utf8.txt: invalid UTF-8 encoding')), errors.join('\n'));
    assert.ok(errors.some((e) => e.includes('src/bom.js: line 1: unexpected UTF-8 BOM')), errors.join('\n'));
  },
);

// 14. Required root JSON files (package.json, manifest.webmanifest, .quality.json) must exist as regular files.
await withFixture(
  {
    'extra.json': '{"ok": true}\n',
  },
  ({ root }) => {
    const { errors } = checkJsonAndManifest({ root });
    assert.equal(errors.length, 3, `expected 3 missing required JSON errors, got:\n${errors.join('\n')}`);
    assert.ok(errors.some((e) => e.includes('package.json') && e.includes('does not exist')), errors.join('\n'));
    assert.ok(errors.some((e) => e.includes('manifest.webmanifest') && e.includes('does not exist')), errors.join('\n'));
    assert.ok(errors.some((e) => e.includes('.quality.json') && e.includes('does not exist')), errors.join('\n'));
  },
);

await withFixture(
  {
    'manifest.webmanifest': '{"name": "Test"}\n',
    '.quality.json': '{"version": 1}\n',
  },
  async ({ root }) => {
    await withFixture(
      {
        'outside-package.json': '{"name": "outside"}\n',
      },
      ({ root: outsideRoot }) => {
        symlinkSync(join(outsideRoot, 'outside-package.json'), join(root, 'package.json'));
        const { errors } = checkJsonAndManifest({ root });
        assert.equal(errors.length, 1, `expected 1 symlinked required JSON error, got:\n${errors.join('\n')}`);
        assert.ok(errors[0].includes('package.json') && errors[0].includes('must be a regular file'), errors[0]);
      },
    );
  },
);

// 15. Symlinks (outside-pointing files and symlinked subtree roots like src/ and .githooks/) are never followed.
await withFixture(
  {
    'dirty.txt': 'bad line   \r\n\tindented',
    'broken.js': 'const x = (\r\n',
    'broken.py': 'def bad(:\r\n',
    'broken.sh': 'if [;\r\n',
    'linked-hooks/pre-commit': '#!/usr/bin/env sh\nif [;\n',
    'linked-src/evil.js': 'const y = (\r\n',
  },
  async ({ root: outsideRoot }) => {
    await withFixture(
      {
        '.editorconfig': SAMPLE_EDITORCONFIG,
        'clean.js': 'export const ok = 1;\n',
      },
      ({ root }) => {
        symlinkSync(join(outsideRoot, 'dirty.txt'), join(root, 'outside-text.txt'));
        symlinkSync(join(outsideRoot, 'broken.js'), join(root, 'outside-root.js'));
        symlinkSync(join(outsideRoot, 'broken.py'), join(root, 'outside.py'));
        symlinkSync(join(outsideRoot, 'broken.sh'), join(root, 'outside.sh'));
        symlinkSync(join(outsideRoot, 'linked-src'), join(root, 'src'));
        symlinkSync(join(outsideRoot, 'linked-hooks'), join(root, '.githooks'));
        symlinkSync(outsideRoot, join(root, 'docs'));

        const { jsFiles } = discoverJsFiles(root);
        assert.deepEqual(
          jsFiles.map((p) => p.slice(root.length + 1)),
          ['clean.js'],
        );

        assert.deepEqual(discoverShellFiles(root), []);

        const pyRes = checkPythonFiles({ root, ci: true });
        assert.equal(pyRes.count, 0);
        assert.deepEqual(pyRes.errors, []);

        const shRes = checkShellFiles({ root, ci: true });
        assert.equal(shRes.count, 0);
        assert.deepEqual(shRes.errors, []);

        const ecRes = checkEditorConfig({ root });
        assert.equal(ecRes.count, 2);
        assert.deepEqual(ecRes.errors, [], `symlinks must not be followed by EditorConfig:\n${ecRes.errors.join('\n')}`);
      },
    );

    // Symlinked .editorconfig itself is rejected instead of followed.
    await withFixture({}, ({ root }) => {
      symlinkSync(join(outsideRoot, 'dirty.txt'), join(root, '.editorconfig'));
      const ecRes = checkEditorConfig({ root });
      assert.equal(ecRes.count, 0);
      assert.equal(ecRes.errors.length, 1);
      assert.ok(ecRes.errors[0].includes('.editorconfig must be a regular file'), ecRes.errors[0]);
    });
  },
);

// 16. FIFOs (named pipes) with matching extensions are skipped without blocking readFileSync or subprocesses.
if (process.platform !== 'win32') {
  await withFixture(
    {
      '.editorconfig': SAMPLE_EDITORCONFIG,
      'src/ok.js': 'export const ok = 1;\n',
      'package.json': '{"name": "fifo-test"}\n',
      'manifest.webmanifest': '{"name": "fifo-test"}\n',
      '.quality.json': '{"version": 1}\n',
    },
    async ({ root }) => {
      mkdirSync(join(root, '.githooks'), { recursive: true });
      const fifoPaths = [
        join(root, 'src/hang.js'),
        join(root, 'pipe.txt'),
        join(root, 'pipe.json'),
        join(root, 'pipe.py'),
        join(root, 'pipe.sh'),
        join(root, '.githooks/pre-commit'),
      ];
      for (const fifoPath of fifoPaths) {
        const res = spawnSync('mkfifo', [fifoPath], { encoding: 'utf8' });
        assert.equal(res.status, 0, `mkfifo failed for ${fifoPath}: ${res.stderr}`);
      }

      const { jsFiles } = discoverJsFiles(root);
      assert.deepEqual(
        jsFiles.map((p) => p.slice(root.length + 1)),
        ['src/ok.js'],
      );

      const syntaxRes = await checkJsSyntax(jsFiles, { root, stdio: 'ignore' });
      assert.equal(syntaxRes.failed, 0);
      assert.deepEqual(syntaxRes.errors, []);

      const jsonRes = checkJsonAndManifest({ root });
      assert.equal(jsonRes.count, 3);
      assert.deepEqual(jsonRes.errors, []);

      assert.deepEqual(discoverShellFiles(root), []);
      const shRes = checkShellFiles({ root, ci: true });
      assert.equal(shRes.count, 0);
      assert.deepEqual(shRes.errors, []);

      const pyRes = checkPythonFiles({ root, ci: true });
      assert.equal(pyRes.count, 0);
      assert.deepEqual(pyRes.errors, []);

      const ecRes = checkEditorConfig({ root });
      assert.equal(ecRes.count, 5);
      assert.deepEqual(ecRes.errors, [], `FIFOs must be skipped by EditorConfig:\n${ecRes.errors.join('\n')}`);
    },
  );
}

// 17. Shared single-file validators (JSON, CSS, Python, and combined validateFiles)
await withFixture(
  {
    'ok.json': '{"valid": true}\n',
    'bad.json': '{"valid": }\n',
    'ok.webmanifest': '{"name": "Test"}\n',
    'ok.css': '/* comment */ body { content: "hi"; }\n',
    'bad-brace.css': 'body { color: red;\n',
    'bad-close.css': 'body { color: red; }}\n',
    'bad-comment.css': '/* unclosed\n',
    'bad-string.css': 'body { content: "unclosed\n; }\n',
    'ok.cjs': 'module.exports = { ok: true };\n',
    'bad.cjs': 'module.exports = {\n',
    'ok.py': 'def ok():\n    return 42\n',
    'bad.py': 'def bad(:\n    pass\n',
  },
  async ({ root }) => {
    // JSON
    const okJson = checkJsonFile(join(root, 'ok.json'), { root });
    assert.deepEqual(okJson.errors, []);
    assert.equal(okJson.parsed.valid, true);
    const badJson = checkJsonFile(join(root, 'bad.json'), { root });
    assert.equal(badJson.parsed, null);
    assert.equal(badJson.errors.length, 1);
    assert.ok(badJson.errors[0].includes('invalid JSON'), badJson.errors[0]);

    // CSS
    assert.deepEqual(checkCssFile(join(root, 'ok.css'), { root }), []);
    assert.ok(checkCssFile(join(root, 'bad-brace.css'), { root })[0].includes('unclosed CSS brace'));
    assert.ok(checkCssFile(join(root, 'bad-close.css'), { root })[0].includes('unexpected closing brace'));
    assert.ok(checkCssFile(join(root, 'bad-comment.css'), { root })[0].includes('unclosed CSS comment'));
    assert.ok(checkCssFile(join(root, 'bad-string.css'), { root })[0].includes('unclosed CSS string'));

    // Python missing binary handling
    const missingNonCi = checkPythonFiles([join(root, 'ok.py')], {
      root,
      env: { ...process.env, CI: '' },
      pythonBin: 'solistation-no-such-python3',
      pycachePrefix: join(root, '.pycache'),
    });
    assert.deepEqual(missingNonCi.errors, []);

    const missingCi = checkPythonFiles([join(root, 'ok.py')], {
      root,
      env: { ...process.env, CI: 'true' },
      pythonBin: 'solistation-no-such-python3',
      pycachePrefix: join(root, '.pycache'),
    });
    assert.equal(missingCi.errors.length, 1);
    assert.ok(missingCi.errors[0].includes('python3 failed to run'));

    // Combined validateFiles
    const validErrs = await validateFiles(
      ['ok.cjs', 'ok.json', 'ok.webmanifest', 'ok.css', 'ok.py'].map((f) => join(root, f)),
      { root, pycachePrefix: join(root, '.pycache') },
    );
    assert.deepEqual(validErrs, []);

    const invalidErrs = await validateFiles(
      ['bad.cjs', 'bad.json', 'bad-brace.css', 'bad.py'].map((f) => join(root, f)),
      { root, pycachePrefix: join(root, '.pycache') },
    );
    assert.equal(invalidErrs.length, 4, `expected 4 errors, got:\n${invalidErrs.join('\n')}`);
  },
);

// 18. Python isolated mode (-I -S) sentinel, flags verification, and separately owned pycache prefix
await withFixture(
  {
    'py_compile.py': 'raise RuntimeError("shadow executed")\n',
    'ok.py': 'def ok():\n    return 1\n',
  },
  ({ root }) => {
    const sentinel = join(root, 'shadow-ran');
    writeFileSync(
      join(root, 'py_compile.py'),
      `import pathlib\npathlib.Path(${JSON.stringify(sentinel)}).write_text("ran")\nraise RuntimeError("shadow")\n`,
    );
    const prevCwd = process.cwd();
    process.chdir(root);
    try {
      const res = checkPythonFiles([join(root, 'ok.py')], {
        root,
        env: { ...process.env, PYTHONPATH: root, PYTHONSTARTUP: join(root, 'py_compile.py') },
      });
      assert.deepEqual(res.errors, []);
      assert.equal(existsSync(sentinel), false, 'shadow py_compile.py must not execute');
      assert.equal(existsSync(join(root, '__pycache__')), false, 'must not create __pycache__ in root');
      assert.equal(existsSync(join(root, '.pycache')), false, 'must not create .pycache in root');

      if (process.platform !== 'win32') {
        const argsLog = join(root, 'py-args.txt');
        const pyWrapper = join(root, 'py-wrapper.sh');
        writeFileSync(
          pyWrapper,
          `#!/usr/bin/env sh\nprintf '%s\\n' "$@" > ${JSON.stringify(argsLog)}\nexec python3 "$@"\n`,
        );
        chmodSync(pyWrapper, 0o755);
        const wrapRes = checkPythonFiles([join(root, 'ok.py')], {
          root,
          pythonBin: pyWrapper,
        });
        assert.deepEqual(wrapRes.errors, []);
        const loggedArgs = spawnSync('cat', [argsLog], { encoding: 'utf8' }).stdout.trim().split('\n');
        assert.equal(loggedArgs[0], '-I', `expected -I flag, got ${loggedArgs.join(' ')}`);
        assert.equal(loggedArgs[1], '-S', `expected -S flag, got ${loggedArgs.join(' ')}`);
      }
    } finally {
      process.chdir(prevCwd);
    }
  },
);

// 19. STAGED_VALIDATOR_PROTOCOL marker & fail-closed unreadable index package.json blob
assert.equal(STAGED_VALIDATOR_PROTOCOL, 'SOLISTATION_STAGED_VALIDATOR_V1');
{
  const gitRoot = mkdtempSync(join(tmpdir(), 'solistation-check-badpkg-'));
  try {
    const g = (args) =>
      spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
        cwd: gitRoot,
        encoding: 'utf8',
      });
    assert.equal(g(['init', '-b', 'main']).status, 0);
    writeFileSync(join(gitRoot, 'package.json'), '{"type":"module"}\n');
    assert.equal(g(['add', 'package.json']).status, 0);
    assert.equal(g(['commit', '-m', 'init']).status, 0);
    // Delete the loose object for committed package.json so it is present in the index
    // (not in git diff --cached) but unreadable via git cat-file blob.
    const pkgOid = g(['rev-parse', 'HEAD:package.json']).stdout.trim();
    const looseObj = join(gitRoot, '.git', 'objects', pkgOid.slice(0, 2), pkgOid.slice(2));
    rmSync(looseObj, { force: true });

    writeFileSync(join(gitRoot, 'staged.js'), 'export const ok = 1;\n');
    assert.equal(g(['add', 'staged.js']).status, 0);
    const errs = await checkStagedFiles({ cwd: gitRoot });
    assert.ok(
      errs.some((e) => e.includes('package.json:') && e.includes('failed to read index blob')),
      `expected fail-closed unreadable package.json error, got:\n${errs.join('\n')}`,
    );
  } finally {
    rmSync(gitRoot, { recursive: true, force: true });
  }
}

// 20. Importing check.mjs or invoking --files mode must not eagerly walk unrelated checkout directories
if (process.platform !== 'win32') {
  const iso = mkdtempSync(join(tmpdir(), 'solistation-check-lazy-'));
  const unreadableSrc = join(iso, 'src', 'unreadable');
  try {
    mkdirSync(join(iso, 'scripts'), { recursive: true });
    mkdirSync(unreadableSrc, { recursive: true });
    mkdirSync(join(iso, 'staged'), { recursive: true });
    copyFileSync(resolve(import.meta.dirname, '..', 'scripts', 'check.mjs'), join(iso, 'scripts', 'check.mjs'));
    writeFileSync(join(iso, 'staged', 'ok.js'), 'export const a = 1;\n');
    chmodSync(unreadableSrc, 0o000);

    const res = spawnSync(
      process.execPath,
      [join(iso, 'scripts', 'check.mjs'), '--files', join(iso, 'staged'), '--', 'ok.js'],
      { encoding: 'utf8' },
    );
    assert.equal(
      res.status,
      0,
      `--files mode must not eagerly walk sibling src/: status=${res.status} stderr=${res.stderr}`,
    );
  } finally {
    chmodSync(unreadableSrc, 0o755);
    rmSync(iso, { recursive: true, force: true });
  }
}

// 21. Shared single-file validators reject symlinks, FIFOs, and outside-root paths fail-closed
//     without following symlinks or blocking on named pipes.
await withFixture(
  {
    'outside.js': 'export const ok = 1;\n',
    'outside.json': '{"ok": true}\n',
    'outside.css': 'body { color: red; }\n',
    'outside.py': 'def ok():\n    return 1\n',
  },
  async ({ root: outsideRoot }) => {
    await withFixture(
      {
        'ok.js': 'export const ok = 1;\n',
      },
      async ({ root }) => {
        symlinkSync(join(outsideRoot, 'outside.js'), join(root, 'sym.js'));
        symlinkSync(join(outsideRoot, 'outside.json'), join(root, 'sym.json'));
        symlinkSync(join(outsideRoot, 'outside.css'), join(root, 'sym.css'));
        symlinkSync(join(outsideRoot, 'outside.py'), join(root, 'sym.py'));

        const symErrs = await validateFiles(
          ['sym.js', 'sym.json', 'sym.css', 'sym.py'].map((f) => join(root, f)),
          { root },
        );
        assert.equal(symErrs.length, 4, `expected 4 symlink containment errors, got:\n${symErrs.join('\n')}`);
        for (const err of symErrs) {
          assert.ok(err.includes('not a contained regular file'), err);
        }

        const outsideErrs = await validateFiles(
          [
            join(outsideRoot, 'outside.js'),
            join(outsideRoot, 'outside.json'),
            join(outsideRoot, 'outside.css'),
            join(outsideRoot, 'outside.py'),
          ],
          { root },
        );
        assert.equal(outsideErrs.length, 4, `expected 4 outside-root containment errors, got:\n${outsideErrs.join('\n')}`);
        for (const err of outsideErrs) {
          assert.ok(err.includes('not a contained regular file'), err);
        }

        if (process.platform !== 'win32') {
          const fifoFiles = ['pipe.js', 'pipe.json', 'pipe.css', 'pipe.py'].map((f) => join(root, f));
          for (const fifoPath of fifoFiles) {
            const mk = spawnSync('mkfifo', [fifoPath], { encoding: 'utf8' });
            assert.equal(mk.status, 0, `mkfifo failed for ${fifoPath}: ${mk.stderr}`);
          }
          const fifoErrs = await validateFiles(fifoFiles, { root });
          assert.equal(fifoErrs.length, 4, `expected 4 FIFO containment errors, got:\n${fifoErrs.join('\n')}`);
          for (const err of fifoErrs) {
            assert.ok(err.includes('not a contained regular file'), err);
          }
        }
      },
    );
  },
);

// 22. ES module import and re-export resolution requires root-contained paths with no symlinked ancestors
//     and never opens outside targets (including regular children behind a symlinked directory or ../ escapes).
await withFixture(
  {
    'linked-dir/child.js': 'export const fromLinkedDir = 1;\nexport default 1;\n',
    'outside-mod.js': 'export const fromOutside = 2;\nexport default 2;\n',
  },
  async ({ root: outsideRoot }) => {
    await withFixture({}, async ({ root }) => {
      const outsideRel = relative(join(root, 'src'), join(outsideRoot, 'outside-mod.js')).replace(/\\/g, '/');
      mkdirSync(join(root, 'src'), { recursive: true });
      symlinkSync(join(outsideRoot, 'linked-dir'), join(root, 'src/linked'));

      const reexporterPath = join(root, 'src/reexporter.js');
      const importerPath = join(root, 'src/importer.js');
      writeFileSync(
        reexporterPath,
        [
          "export * from './linked/child.js';",
          `export * from '${outsideRel}';`,
          '',
        ].join('\n'),
        'utf8',
      );
      writeFileSync(
        importerPath,
        [
          "import { fromLinkedDir } from './linked/child.js';",
          `import { fromOutside } from '${outsideRel}';`,
          "import { fromLinkedDir as reLinked, fromOutside as reOutside } from './reexporter.js';",
          "export const dyn = () => Promise.all([import('./linked/child.js'), import('" + outsideRel + "'), import('/src/linked/child.js')]);",
          'export const sum = fromLinkedDir + fromOutside + reLinked + reOutside;',
          '',
        ].join('\n'),
        'utf8',
      );

      const { jsFiles } = discoverJsFiles(root);
      assert.deepEqual(
        jsFiles.map((p) => p.slice(root.length + 1)),
        ['src/importer.js', 'src/reexporter.js'],
      );
      const errs = checkEsModules(jsFiles, {}, { root });
      assert.ok(
        errs.some((e) => e.includes('src/importer.js') && e.includes('broken relative import "./linked/child.js"')),
        `expected broken relative import for symlinked directory child, got:\n${errs.join('\n')}`,
      );
      assert.ok(
        errs.some((e) => e.includes('src/importer.js') && e.includes(`broken relative import "${outsideRel}"`)),
        `expected broken relative import for outside-relative path, got:\n${errs.join('\n')}`,
      );
      assert.ok(
        errs.some((e) => e.includes('src/reexporter.js') && e.includes('broken relative export "./linked/child.js"')),
        `expected broken relative export for symlinked directory child, got:\n${errs.join('\n')}`,
      );
      assert.ok(
        errs.some((e) => e.includes('src/reexporter.js') && e.includes(`broken relative export "${outsideRel}"`)),
        `expected broken relative export for outside-relative path, got:\n${errs.join('\n')}`,
      );
      assert.ok(
        errs.some((e) => e.includes('src/importer.js') && e.includes('"./reexporter.js" does not export "fromLinkedDir"')),
        `expected reexporter not to read symlinked directory child exports, got:\n${errs.join('\n')}`,
      );
      assert.ok(
        errs.some((e) => e.includes('src/importer.js') && e.includes('"./reexporter.js" does not export "fromOutside"')),
        `expected reexporter not to read outside-relative exports, got:\n${errs.join('\n')}`,
      );
    });

    // Prove outside targets are never opened by pointing both paths at FIFOs (opening a FIFO without a writer blocks).
    if (process.platform !== 'win32') {
      await withFixture({}, async ({ root: fifoOutsideRoot }) => {
        const linkedFifoDir = join(fifoOutsideRoot, 'fifo-linked-dir');
        mkdirSync(linkedFifoDir, { recursive: true });
        const linkedFifo = join(linkedFifoDir, 'child.js');
        const outsideFifo = join(fifoOutsideRoot, 'outside-pipe.js');
        for (const fifoPath of [linkedFifo, outsideFifo]) {
          const res = spawnSync('mkfifo', [fifoPath], { encoding: 'utf8' });
          assert.equal(res.status, 0, `mkfifo failed for ${fifoPath}: ${res.stderr}`);
        }

        await withFixture({}, ({ root }) => {
          const outsideFifoRel = relative(join(root, 'src'), outsideFifo).replace(/\\/g, '/');
          mkdirSync(join(root, 'src'), { recursive: true });
          symlinkSync(linkedFifoDir, join(root, 'src/linked'));

          writeFileSync(
            join(root, 'src/reexporter.js'),
            [
              "export * from './linked/child.js';",
              `export * from '${outsideFifoRel}';`,
              '',
            ].join('\n'),
            'utf8',
          );
          writeFileSync(
            join(root, 'src/importer.js'),
            [
              "import { a } from './linked/child.js';",
              `import { b } from '${outsideFifoRel}';`,
              "import { c } from './reexporter.js';",
              'export const value = a + b + c;',
              '',
            ].join('\n'),
            'utf8',
          );

          const { jsFiles } = discoverJsFiles(root);
          const errs = checkEsModules(jsFiles, {}, { root });
          assert.ok(errs.some((e) => e.includes('src/importer.js') && e.includes('broken relative import "./linked/child.js"')), errs.join('\n'));
          assert.ok(errs.some((e) => e.includes('src/importer.js') && e.includes(`broken relative import "${outsideFifoRel}"`)), errs.join('\n'));
          assert.ok(errs.some((e) => e.includes('src/reexporter.js') && e.includes('broken relative export "./linked/child.js"')), errs.join('\n'));
          assert.ok(errs.some((e) => e.includes('src/reexporter.js') && e.includes(`broken relative export "${outsideFifoRel}"`)), errs.join('\n'));
        });
      });
    }
  },
);

// CLI invocation through a symlinked directory path must still trigger isMain
// (e.g. macOS /tmp -> /private/tmp or /var -> /private/var).
if (process.platform !== 'win32') {
  await withFixture(
    {
      'broken.mjs': 'export const x = (\n',
      'valid.mjs': 'export const x = 1;\n',
    },
    ({ root }) => {
      const scriptsLink = join(root, 'scripts-link');
      symlinkSync(resolve(import.meta.dirname, '..', 'scripts'), scriptsLink);
      const linkedChecker = join(scriptsLink, 'check.mjs');

      const brokenRes = spawnSync(
        process.execPath,
        [linkedChecker, '--files', root, '--', 'broken.mjs'],
        { cwd: root, encoding: 'utf8' },
      );
      assert.equal(
        brokenRes.status,
        1,
        `expected symlinked check.mjs --files to reject broken.mjs, got status=${brokenRes.status} stderr=${brokenRes.stderr}`,
      );
      assert.ok(
        brokenRes.stderr.includes('broken.mjs') && brokenRes.stderr.includes('JavaScript syntax check failed'),
        `expected syntax error output for broken.mjs, got:\n${brokenRes.stderr}`,
      );

      const validRes = spawnSync(
        process.execPath,
        [linkedChecker, '--files', root, '--', 'valid.mjs'],
        { cwd: root, encoding: 'utf8' },
      );
      assert.equal(
        validRes.status,
        0,
        `expected symlinked check.mjs --files to accept valid.mjs, got status=${validRes.status} stderr=${validRes.stderr}`,
      );
    },
  );
}

// 23. Zero-dependency YAML discovery, syntax, workflow structure, SHA pinning, inline bash,
//     ci.yml paths-ignore parity, missing bash handling, containment, and staged .yml commits.
const PINNED_CHECKOUT = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1';
const VALID_CI_WORKFLOW = [
  'name: CI',
  'on:',
  '  push:',
  '    branches: [main]',
  '    paths-ignore:',
  "      - 'README.md'",
  "      - 'docs/**'",
  "      - '.github/ISSUE_TEMPLATE/**'",
  '  pull_request:',
  '    types: [opened, synchronize]',
  'permissions:',
  '  contents: read',
  'jobs:',
  '  unit:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  `      - uses: ${PINNED_CHECKOUT} # v7.0.1`,
  '      - name: Run check',
  '        run: npm run check',
  '  deploy:',
  '    needs: [unit]',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - name: Check commit freshness',
  '        shell: bash',
  '        run: |',
  '          set -euo pipefail',
  '          changed_path="README.md"',
  '          case "$changed_path" in',
  '            README.md|docs/*|.github/ISSUE_TEMPLATE/*)',
  '              ;;',
  '            *)',
  '              echo "deploy"',
  '              ;;',
  '          esac',
  '      - name: Non-bash script skipped',
  '        shell: python',
  '        run: |',
  '          if True:',
  '              print("not bash")',
  '',
].join('\n');

// 23a. Valid .github/ YAML files (workflow, dependabot, issue template) and discovery containment.
await withFixture(
  {
    'outside.yml': 'name: outside\n',
  },
  async ({ root: outsideRoot }) => {
    await withFixture(
      {
        '.github/workflows/ci.yml': VALID_CI_WORKFLOW,
        '.github/dependabot.yml': 'version: 2\nupdates:\n  - package-ecosystem: "github-actions"\n    directory: "/"\n',
        '.github/ISSUE_TEMPLATE/bug.yaml': 'name: Bug\ndescription: Report a bug\nlabels: [bug]\n',
        'ignored-root.yml': 'bad: [\n',
      },
      ({ root }) => {
        symlinkSync(join(outsideRoot, 'outside.yml'), join(root, '.github/symlink.yml'));
        const discovered = discoverYamlFiles(root);
        assert.deepEqual(
          discovered.map((p) => relative(root, p).replace(/\\/g, '/')),
          [
            '.github/ISSUE_TEMPLATE/bug.yaml',
            '.github/dependabot.yml',
            '.github/workflows/ci.yml',
          ],
        );

        const res = checkYamlFiles({ root, ci: true });
        assert.equal(res.count, 3);
        assert.deepEqual(res.errors, [], `expected 0 errors for valid .github YAML files, got:\n${res.errors.join('\n')}`);
      },
    );
  },
);

// 23b. Malformed YAML: tab indentation, bad indentation, unbalanced quotes/brackets,
//      duplicate sibling keys, invalid mapping entries, malformed block scalar headers.
{
  const cases = [
    {
      label: 'tab indentation',
      src: 'name: test\n\tchild: 1\n',
      match: /tab indentation/i,
    },
    {
      label: 'bad indentation step',
      src: 'on:\n    push:\n  pull_request:\n',
      match: /bad indentation/i,
    },
    {
      label: 'unbalanced single quote',
      src: "name: 'unterminated\n",
      match: /unbalanced single quote/i,
    },
    {
      label: 'unbalanced double quote',
      src: 'name: "unterminated\n',
      match: /unbalanced double quote/i,
    },
    {
      label: 'unbalanced flow bracket',
      src: 'labels: [bug, enhancement\n',
      match: /unbalanced flow bracket/i,
    },
    {
      label: 'mismatched flow bracket',
      src: 'labels: [bug}\n',
      match: /unbalanced flow bracket/i,
    },
    {
      label: 'duplicate sibling keys',
      src: 'name: one\nname: two\n',
      match: /duplicate key "name"/i,
    },
    {
      label: 'duplicate flow mapping keys',
      src: 'obj: { a: 1, a: 2 }\n',
      match: /duplicate key "a"/i,
    },
    {
      label: 'invalid mapping entry',
      src: 'name: ok\nnot a valid mapping line\n',
      match: /invalid mapping entry/i,
    },
    {
      label: 'malformed block scalar header',
      src: 'run: |++\n  echo hi\n',
      match: /malformed block scalar header/i,
    },
  ];

  for (const tc of cases) {
    const { errors } = parseYamlDocument(tc.src);
    assert.ok(
      errors.some((e) => tc.match.test(e)),
      `expected ${tc.label} error matching ${tc.match}, got:\n${errors.join('\n')}`,
    );
  }
}

// 23c. Workflow structure: missing on:/jobs:, unknown needs: job ID, and unpinned uses: refs.
await withFixture(
  {
    '.github/workflows/missing-on-jobs.yml': 'name: Empty\n',
    '.github/workflows/bad-needs.yml': [
      'name: Bad Needs',
      'on: [push]',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  build:',
      '    needs: [ghost-job]',
      '    runs-on: ubuntu-latest',
      '    steps:',
      `      - uses: ${PINNED_CHECKOUT}`,
      '',
    ].join('\n'),
    '.github/workflows/unpinned.yml': [
      'name: Unpinned',
      'on: [push]',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  remote-reusable:',
      '    uses: org/repo/.github/workflows/reusable.yml@main',
      '  build:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@v4',
      '      - uses: actions/setup-node@MAIN',
      '      - uses: actions/upload-artifact@CF430E030DDBB5B0ABF93D22962F4752F3646CD9',
      '      - uses: actions/cache@1234567',
      '',
    ].join('\n'),
    '.github/workflows/local-uses-valid.yml': [
      'name: Local Uses Valid',
      'on: [push]',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  call-local-yml:',
      '    uses: ./.github/workflows/reusable.yml',
      '  call-local-yaml:',
      '    uses: ./.github/workflows/helper.yaml',
      '  call-remote-pinned:',
      '    uses: org/repo/.github/workflows/reusable.yml@3d3c42e5aac5ba805825da76410c181273ba90b1',
      '  local-steps:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      `      - uses: ${PINNED_CHECKOUT}`,
      '      - uses: ./.github/actions/test',
      '      - uses: ./actions/helper',
      '',
    ].join('\n'),
    '.github/workflows/local-uses-invalid.yml': [
      'name: Local Uses Invalid',
      'on: [push]',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  bad-local-wf-dir:',
      '    uses: ./.github/actions/test',
      '  bad-local-wf-ref:',
      '    uses: ./.github/workflows/reusable.yml@main',
      '  bad-local-wf-subdir:',
      '    uses: ./.github/workflows/sub/reusable.yml',
      '  bad-local-steps:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: ./.github/actions/../outside',
      '      - uses: ./.github/actions/test@v1',
      '      - uses: ./',
      '',
    ].join('\n'),
  },
  ({ root }) => {
    const missingErrs = checkYamlFile(join(root, '.github/workflows/missing-on-jobs.yml'), { root, ci: true });
    assert.ok(missingErrs.some((e) => e.includes('missing required top-level "on:"')), missingErrs.join('\n'));
    assert.ok(missingErrs.some((e) => e.includes('missing required top-level "jobs:"')), missingErrs.join('\n'));

    const needsErrs = checkYamlFile(join(root, '.github/workflows/bad-needs.yml'), { root, ci: true });
    assert.equal(needsErrs.length, 1, needsErrs.join('\n'));
    assert.ok(needsErrs[0].includes('unknown job "ghost-job"'), needsErrs[0]);

    const unpinnedErrs = checkYamlFile(join(root, '.github/workflows/unpinned.yml'), { root, ci: true });
    assert.equal(unpinnedErrs.length, 5, `expected 5 unpinned uses errors, got:\n${unpinnedErrs.join('\n')}`);
    for (const err of unpinnedErrs) {
      assert.ok(err.includes('40-character lowercase hex commit SHA'), err);
    }

    const localValidErrs = checkYamlFile(join(root, '.github/workflows/local-uses-valid.yml'), { root, ci: true });
    assert.deepEqual(
      localValidErrs,
      [],
      `expected 0 errors for valid local actions and reusable workflows, got:\n${localValidErrs.join('\n')}`,
    );

    const localInvalidErrs = checkYamlFile(join(root, '.github/workflows/local-uses-invalid.yml'), { root, ci: true });
    assert.equal(
      localInvalidErrs.length,
      6,
      `expected 6 invalid local uses errors, got:\n${localInvalidErrs.join('\n')}`,
    );
    assert.equal(
      localInvalidErrs.filter((e) => e.includes('local reusable workflow reference')).length,
      3,
      localInvalidErrs.join('\n'),
    );
    assert.equal(
      localInvalidErrs.filter((e) => e.includes('local action reference')).length,
      3,
      localInvalidErrs.join('\n'),
    );
  },
);

// 23d. Inline bash syntax error detection and missing bash binary handling (outside CI vs CI).
await withFixture(
  {
    '.github/workflows/bad-bash.yml': [
      'name: Bad Bash',
      'on: [push]',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  test:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      `      - uses: ${PINNED_CHECKOUT}`,
      '      - name: Broken shell',
      '        run: |',
      '          if [ -n "x" ]; then',
      '            echo "missing fi"',
      '',
    ].join('\n'),
    '.github/workflows/unpinned-and-bash.yml': [
      'name: Unpinned And Bash',
      'on: [push]',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  test:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@v4',
      '      - name: Valid bash',
      '        run: |',
      '          echo "ok"',
      '',
    ].join('\n'),
  },
  ({ root }) => {
    const badBashErrs = checkYamlFile(join(root, '.github/workflows/bad-bash.yml'), { root, ci: true });
    assert.equal(badBashErrs.length, 1, `expected 1 inline bash error, got:\n${badBashErrs.join('\n')}`);
    assert.ok(badBashErrs[0].includes('inline bash syntax error'), badBashErrs[0]);

    // Missing bash outside CI warns & skips bash -n, while still reporting pure-Node SHA pinning errors.
    const missingNonCi = checkYamlFiles([join(root, '.github/workflows/unpinned-and-bash.yml')], {
      root,
      env: { ...process.env, CI: '' },
      bashBin: 'solistation-no-such-bash',
    });
    assert.equal(missingNonCi.errors.length, 1, missingNonCi.errors.join('\n'));
    assert.ok(missingNonCi.errors[0].includes('40-character lowercase hex commit SHA'), missingNonCi.errors[0]);

    // Missing bash in CI fails closed.
    const missingCi = checkYamlFiles([join(root, '.github/workflows/bad-bash.yml')], {
      root,
      env: { ...process.env, CI: 'true' },
      bashBin: 'solistation-no-such-bash',
    });
    assert.equal(missingCi.errors.length, 1, missingCi.errors.join('\n'));
    assert.ok(missingCi.errors[0].includes('solistation-no-such-bash failed to run'), missingCi.errors[0]);
  },
);

// 23e. ci.yml paths-ignore parity: catches missing and extra patterns.
await withFixture(
  {
    '.github/workflows/ci.yml': VALID_CI_WORKFLOW.replace(
      "      - '.github/ISSUE_TEMPLATE/**'",
      "      - '.github/ISSUE_TEMPLATE/**'\n      - 'CHANGELOG.md'",
    ),
  },
  ({ root }) => {
    const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
    assert.equal(errs.length, 1, `expected 1 paths-ignore drift error, got:\n${errs.join('\n')}`);
    assert.ok(errs[0].includes('missing on.push.paths-ignore entries: CHANGELOG.md'), errs[0]);
  },
);

await withFixture(
  {
    '.github/workflows/ci.yml': VALID_CI_WORKFLOW.replace(
      'README.md|docs/*|.github/ISSUE_TEMPLATE/*',
      'README.md|docs/*|.github/ISSUE_TEMPLATE/*|EXTRA.md',
    ),
  },
  ({ root }) => {
    const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
    assert.equal(errs.length, 1, `expected 1 extra case pattern error, got:\n${errs.join('\n')}`);
    assert.ok(errs[0].includes('extra entries not in on.push.paths-ignore: EXTRA.md'), errs[0]);
  },
);

// 23e (cont). Direct vs nested doc glob semantics: Actions `docs/*` does not cross `/`
// whereas shell `case docs/*)` does, so `paths-ignore: ['docs/*']` with `case docs/*)` must fail.
await withFixture(
  {
    '.github/workflows/ci.yml': VALID_CI_WORKFLOW.replace(
      "      - 'docs/**'",
      "      - 'docs/*'",
    ),
  },
  ({ root }) => {
    const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
    assert.equal(errs.length, 2, `expected 2 parity errors for docs/* vs shell docs/*, got:\n${errs.join('\n')}`);
    assert.ok(
      errs.some((e) => e.includes('job "deploy"') && e.includes('missing on.push.paths-ignore entries: docs/*')),
      errs.join('\n'),
    );
    assert.ok(
      errs.some((e) => e.includes('job "deploy"') && e.includes('extra entries not in on.push.paths-ignore: docs/**')),
      errs.join('\n'),
    );
  },
);

// 23e (cont). Multi-gate freshness parity: when multiple jobs define "Check commit freshness"
// (like check-deploy-freshness and deploy in .github/workflows/ci.yml), mutating only the first
// gate must fail with per-job diagnostics instead of being overwritten by the last gate.
{
  const TWO_GATE_CI_WORKFLOW = [
    'name: CI',
    'on:',
    '  push:',
    '    branches: [main]',
    '    paths-ignore:',
    "      - 'README.md'",
    "      - 'docs/**'",
    "      - '.github/ISSUE_TEMPLATE/**'",
    'permissions:',
    '  contents: read',
    'jobs:',
    '  check-deploy-freshness:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - name: Check commit freshness',
    '        shell: bash',
    '        run: |',
    '          set -euo pipefail',
    '          changed_path="README.md"',
    '          case "$changed_path" in',
    '            README.md|docs/*|.github/ISSUE_TEMPLATE/*)',
    '              ;;',
    '            *)',
    '              echo "skip"',
    '              ;;',
    '          esac',
    '  deploy:',
    '    needs: [check-deploy-freshness]',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - name: Check commit freshness',
    '        shell: bash',
    '        run: |',
    '          set -euo pipefail',
    '          changed_path="README.md"',
    '          case "$changed_path" in',
    '            README.md|docs/*|.github/ISSUE_TEMPLATE/*)',
    '              ;;',
    '            *)',
    '              echo "deploy"',
    '              ;;',
    '          esac',
    '',
  ].join('\n');

  // Both gates valid -> 0 errors.
  await withFixture({ '.github/workflows/ci.yml': TWO_GATE_CI_WORKFLOW }, ({ root }) => {
    const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
    assert.deepEqual(errs, [], `expected 0 errors for valid two-gate workflow, got:\n${errs.join('\n')}`);
  });

  // First-only mutation (only first gate docs/* -> docs2/*) -> fails on check-deploy-freshness only.
  await withFixture(
    {
      '.github/workflows/ci.yml': TWO_GATE_CI_WORKFLOW.replace('|docs/*|', '|docs2/*|'),
    },
    ({ root }) => {
      const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
      assert.equal(errs.length, 2, `expected 2 errors for first-gate-only mutation, got:\n${errs.join('\n')}`);
      assert.ok(
        errs.some((e) => e.includes('job "check-deploy-freshness"') && e.includes('missing on.push.paths-ignore entries: docs/**')),
        errs.join('\n'),
      );
      assert.ok(
        errs.some((e) => e.includes('job "check-deploy-freshness"') && e.includes('extra entries not in on.push.paths-ignore: docs2/**')),
        errs.join('\n'),
      );
      assert.ok(
        errs.every((e) => !e.includes('job "deploy"')),
        `did not expect errors for intact deploy gate:\n${errs.join('\n')}`,
      );
    },
  );

  // Shared freshness script invocation: passes when script exists and is valid bash,
  // fails with per-job diagnostics when script is missing or has a bash syntax error.
  const SHARED_SCRIPT_CI_WORKFLOW = [
    'name: CI',
    'on:',
    '  push:',
    '    branches: [main]',
    '    paths-ignore:',
    "      - 'README.md'",
    "      - 'docs/**'",
    'permissions:',
    '  contents: read',
    'jobs:',
    '  check-deploy-freshness:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    `      - uses: ${PINNED_CHECKOUT}`,
    '        with:',
    '          persist-credentials: false',
    '          fetch-depth: 1',
    '          sparse-checkout: |',
    '            scripts/check-deploy-freshness.sh',
    '            .github/workflows/ci.yml',
    '          sparse-checkout-cone-mode: false',
    '      - name: Check commit freshness',
    '        shell: bash',
    '        run: bash scripts/check-deploy-freshness.sh',
    '  deploy:',
    '    needs: [check-deploy-freshness]',
    '    runs-on: ubuntu-latest',
    '    steps:',
    `      - uses: ${PINNED_CHECKOUT}`,
    '        with:',
    '          persist-credentials: false',
    '          fetch-depth: 1',
    '          sparse-checkout: |',
    '            scripts/check-deploy-freshness.sh',
    '            .github/workflows/ci.yml',
    '          sparse-checkout-cone-mode: false',
    '      - name: Check commit freshness',
    '        shell: bash',
    '        run: bash scripts/check-deploy-freshness.sh',
    '',
  ].join('\n');

  await withFixture(
    {
      '.github/workflows/ci.yml': SHARED_SCRIPT_CI_WORKFLOW,
      'scripts/check-deploy-freshness.sh': '#!/usr/bin/env bash\nset -euo pipefail\necho ok\n',
    },
    ({ root }) => {
      const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
      assert.deepEqual(errs, [], `expected 0 errors for valid shared-script workflow, got:\n${errs.join('\n')}`);
    },
  );

  // Missing shared script -> fails on both check-deploy-freshness and deploy.
  await withFixture(
    {
      '.github/workflows/ci.yml': SHARED_SCRIPT_CI_WORKFLOW,
    },
    ({ root }) => {
      const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
      assert.equal(errs.length, 2, `expected 2 missing-script errors, got:\n${errs.join('\n')}`);
      assert.ok(
        errs.some((e) => e.includes('job "check-deploy-freshness"') && e.includes('missing script "scripts/check-deploy-freshness.sh"')),
        errs.join('\n'),
      );
      assert.ok(
        errs.some((e) => e.includes('job "deploy"') && e.includes('missing script "scripts/check-deploy-freshness.sh"')),
        errs.join('\n'),
      );
    },
  );

  // Syntax error in shared script -> fails via bash -n.
  await withFixture(
    {
      '.github/workflows/ci.yml': SHARED_SCRIPT_CI_WORKFLOW,
      'scripts/check-deploy-freshness.sh': '#!/usr/bin/env bash\nif [ -n "x" ]; then\n  echo missing fi\n',
    },
    ({ root }) => {
      const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
      assert.ok(
        errs.some((e) => e.includes('job "check-deploy-freshness"') && e.includes('bash syntax error in "scripts/check-deploy-freshness.sh"')),
        errs.join('\n'),
      );
      assert.ok(
        errs.some((e) => e.includes('job "deploy"') && e.includes('bash syntax error in "scripts/check-deploy-freshness.sh"')),
        errs.join('\n'),
      );
    },
  );

  // Unsupported single-star glob, negation, or flow-sequence paths-ignore with shared script -> fails static check.
  await withFixture(
    {
      '.github/workflows/ci.yml': SHARED_SCRIPT_CI_WORKFLOW.replace("      - 'docs/**'", "      - 'docs/*.md'"),
      'scripts/check-deploy-freshness.sh': '#!/usr/bin/env bash\nset -euo pipefail\necho ok\n',
    },
    ({ root }) => {
      const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
      assert.equal(errs.length, 1, `expected 1 error for unsupported docs/*.md pattern, got:\n${errs.join('\n')}`);
      assert.ok(
        errs[0].includes('unsupported "on.push.paths-ignore" pattern "docs/*.md"'),
        errs.join('\n'),
      );
    },
  );

  await withFixture(
    {
      '.github/workflows/ci.yml': SHARED_SCRIPT_CI_WORKFLOW.replace("      - 'docs/**'", "      - '!docs/keep.md'"),
      'scripts/check-deploy-freshness.sh': '#!/usr/bin/env bash\nset -euo pipefail\necho ok\n',
    },
    ({ root }) => {
      const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
      assert.equal(errs.length, 1, `expected 1 error for unsupported negation pattern, got:\n${errs.join('\n')}`);
      assert.ok(
        errs[0].includes('unsupported "on.push.paths-ignore" pattern "!docs/keep.md"'),
        errs.join('\n'),
      );
    },
  );

  await withFixture(
    {
      '.github/workflows/ci.yml': SHARED_SCRIPT_CI_WORKFLOW.replace(
        "    paths-ignore:\n      - 'README.md'\n      - 'docs/**'",
        "    paths-ignore: ['docs/*.md']",
      ),
      'scripts/check-deploy-freshness.sh': '#!/usr/bin/env bash\nset -euo pipefail\necho ok\n',
    },
    ({ root }) => {
      const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
      assert.equal(errs.length, 1, `expected 1 error for flow-sequence paths-ignore, got:\n${errs.join('\n')}`);
      assert.ok(
        errs[0].includes('"on.push.paths-ignore" must be a YAML block sequence'),
        errs.join('\n'),
      );
    },
  );

  // Real repository .github/workflows/ci.yml + scripts/check-deploy-freshness.sh passes with 0 errors.
  const realCiSrc = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const realFreshnessSrc = readFileSync(new URL('../scripts/check-deploy-freshness.sh', import.meta.url), 'utf8');
  await withFixture(
    {
      '.github/workflows/ci.yml': realCiSrc,
      'scripts/check-deploy-freshness.sh': realFreshnessSrc,
    },
    ({ root }) => {
      const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
      assert.deepEqual(errs, [], `expected real ci.yml + shared script to pass, got:\n${errs.join('\n')}`);
    },
  );

  // Missing run: in first gate reports per-job diagnostic and still validates second gate.
  await withFixture(
    {
      '.github/workflows/ci.yml': [
        'name: CI',
        'on:',
        '  push:',
        '    branches: [main]',
        '    paths-ignore:',
        "      - 'README.md'",
        'permissions:',
        '  contents: read',
        'jobs:',
        '  check-deploy-freshness:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - name: Check commit freshness',
        `        uses: ${PINNED_CHECKOUT}`,
        '  deploy:',
        '    needs: [check-deploy-freshness]',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - name: Check commit freshness',
        '        shell: bash',
        '        run: |',
        '          case "$changed_path" in',
        '            OTHER.md)',
        '              ;;',
        '          esac',
        '',
      ].join('\n'),
    },
    ({ root }) => {
      const errs = checkYamlFile(join(root, '.github/workflows/ci.yml'), { root, ci: true });
      assert.ok(
        errs.some((e) => e.includes('job "check-deploy-freshness"') && e.includes('missing an inline "run:" script')),
        errs.join('\n'),
      );
      assert.ok(
        errs.some((e) => e.includes('job "deploy"') && e.includes('missing on.push.paths-ignore entries: README.md')),
        errs.join('\n'),
      );
      assert.ok(
        errs.some((e) => e.includes('job "deploy"') && e.includes('extra entries not in on.push.paths-ignore: OTHER.md')),
        errs.join('\n'),
      );
    },
  );
}

// 23f. validateFiles rejects YAML symlinks, outside-root paths, and FIFOs fail-closed.
await withFixture(
  {
    'outside.yml': 'name: outside\n',
  },
  async ({ root: outsideRoot }) => {
    await withFixture({}, async ({ root }) => {
      symlinkSync(join(outsideRoot, 'outside.yml'), join(root, 'sym.yml'));
      const symErrs = await validateFiles([join(root, 'sym.yml')], { root });
      assert.equal(symErrs.length, 1);
      assert.ok(symErrs[0].includes('not a contained regular file'), symErrs[0]);

      const outsideErrs = await validateFiles([join(outsideRoot, 'outside.yml')], { root });
      assert.equal(outsideErrs.length, 1);
      assert.ok(outsideErrs[0].includes('not a contained regular file'), outsideErrs[0]);

      if (process.platform !== 'win32') {
        const fifoPath = join(root, 'pipe.yml');
        const mk = spawnSync('mkfifo', [fifoPath], { encoding: 'utf8' });
        assert.equal(mk.status, 0, `mkfifo failed: ${mk.stderr}`);
        const fifoErrs = await validateFiles([fifoPath], { root });
        assert.equal(fifoErrs.length, 1);
        assert.ok(fifoErrs[0].includes('not a contained regular file'), fifoErrs[0]);
      }
    });
  },
);

// 23g. checkStagedFiles validates staged .yml/.yaml commits (valid and invalid).
{
  const gitRoot = mkdtempSync(join(tmpdir(), 'solistation-check-yaml-staged-'));
  try {
    const g = (args) =>
      spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
        cwd: gitRoot,
        encoding: 'utf8',
      });
    assert.equal(g(['init', '-b', 'main']).status, 0);
    writeFileSync(join(gitRoot, '.editorconfig'), SAMPLE_EDITORCONFIG);
    mkdirSync(join(gitRoot, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(gitRoot, '.github', 'workflows', 'ci.yml'), VALID_CI_WORKFLOW);
    assert.equal(g(['add', '.editorconfig', '.github/workflows/ci.yml']).status, 0);
    assert.equal(g(['commit', '-m', 'init']).status, 0);

    // Stage a valid workflow edit -> 0 errors
    writeFileSync(join(gitRoot, '.github', 'workflows', 'ci.yml'), `${VALID_CI_WORKFLOW}# valid edit\n`);
    assert.equal(g(['add', '.github/workflows/ci.yml']).status, 0);
    const okErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.deepEqual(okErrs, [], `expected 0 errors for valid staged ci.yml, got:\n${okErrs.join('\n')}`);

    // Stage an invalid workflow edit (broken bash + unpinned uses) -> fails
    const brokenWorkflow = VALID_CI_WORKFLOW
      .replace(PINNED_CHECKOUT, 'actions/checkout@v4')
      .replace('echo "deploy"', 'if [ -n "x" ]; then');
    writeFileSync(join(gitRoot, '.github', 'workflows', 'ci.yml'), brokenWorkflow);
    assert.equal(g(['add', '.github/workflows/ci.yml']).status, 0);
    const badErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.ok(
      badErrs.some((e) => e.includes('.github/workflows/ci.yml') && e.includes('40-character lowercase hex commit SHA')),
      `expected SHA pinning error in staged ci.yml, got:\n${badErrs.join('\n')}`,
    );
    assert.ok(
      badErrs.some((e) => e.includes('.github/workflows/ci.yml') && e.includes('inline bash syntax error')),
      `expected inline bash error in staged ci.yml, got:\n${badErrs.join('\n')}`,
    );

    // Stage workflow edits with single-line run: syntax error, untrusted expression, and write-all permissions -> fails
    const extendedBrokenWorkflow = VALID_CI_WORKFLOW
      .replace('permissions:\n  contents: read', 'permissions: write-all')
      .replace('run: npm run check', 'run: if [ -n "${{ github.event.pull_request.title }}" ]; then');
    writeFileSync(join(gitRoot, '.github', 'workflows', 'ci.yml'), extendedBrokenWorkflow);
    assert.equal(g(['add', '.github/workflows/ci.yml']).status, 0);
    const extBadErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.ok(
      extBadErrs.some((e) => e.includes('.github/workflows/ci.yml') && e.includes('must not use "write-all"')),
      `expected write-all permissions error in staged ci.yml, got:\n${extBadErrs.join('\n')}`,
    );
    assert.ok(
      extBadErrs.some((e) => e.includes('.github/workflows/ci.yml') && e.includes('untrusted GitHub expression "github.event.pull_request.title"')),
      `expected untrusted expression error in staged ci.yml, got:\n${extBadErrs.join('\n')}`,
    );
    assert.ok(
      extBadErrs.some((e) => e.includes('.github/workflows/ci.yml') && e.includes('inline bash syntax error in "Run check"')),
      `expected single-line run: bash error in staged ci.yml, got:\n${extBadErrs.join('\n')}`,
    );

    // Stage workflow edits with indexed/bracketed untrusted expressions, whole-event reads, and dynamic parent reads -> fails
    const stagedExprWorkflow = [
      'name: Staged Untrusted Expr',
      'on: [pull_request]',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  triage:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - name: Indexed and parent reads',
      '        run: |',
      "          echo \"${{ github['event']['pull_request']['title'] }}\"",
      "          echo \"${{ github.event.pull_request.head['ref'] }}\"",
      '          echo "${{ github.event.pull_request }}"',
      '          echo "${{ toJSON(github.event) }}"',
      '          echo "${{ github.event.pull_request[matrix.field] }}"',
      '',
    ].join('\n');
    writeFileSync(join(gitRoot, '.github', 'workflows', 'triage.yml'), stagedExprWorkflow);
    assert.equal(g(['reset', 'HEAD', '.github/workflows/ci.yml']).status, 0);
    assert.equal(g(['checkout', '--', '.github/workflows/ci.yml']).status, 0);
    assert.equal(g(['add', '.github/workflows/triage.yml']).status, 0);
    const stagedExprErrs = await checkStagedFiles({ cwd: gitRoot });
    for (const expectedExpr of [
      'github.event.pull_request.title',
      'github.event.pull_request.head.ref',
      'github.event.pull_request',
      'github.event',
      'github.event.pull_request[matrix.field]',
    ]) {
      assert.ok(
        stagedExprErrs.some((e) => e.includes('.github/workflows/triage.yml') && e.includes(`untrusted GitHub expression "${expectedExpr}"`)),
        `expected staged untrusted expression "${expectedExpr}", got:\n${stagedExprErrs.join('\n')}`,
      );
    }

    // Stage workflow with standalone quoted strings and safe indexed contexts -> 0 errors
    const stagedSafeExprWorkflow = [
      'name: Staged Safe Expr',
      'on: [pull_request]',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  triage:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - name: Safe quoted and indexed',
      '        run: |',
      "          echo \"${{ 'github.event.pull_request.title' }}\"",
      "          echo \"${{ github['sha'] }}\"",
      "          echo \"${{ github['event']['pull_request']['number'] }}\"",
      '',
    ].join('\n');
    writeFileSync(join(gitRoot, '.github', 'workflows', 'triage.yml'), stagedSafeExprWorkflow);
    assert.equal(g(['add', '.github/workflows/triage.yml']).status, 0);
    const stagedSafeErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.deepEqual(stagedSafeErrs, [], `expected 0 errors for safe staged expressions, got:\n${stagedSafeErrs.join('\n')}`);
  } finally {
    rmSync(gitRoot, { recursive: true, force: true });
  }
}

// 23h. Single-line and multi-line run: shell syntax checks (plain, single-quoted, double-quoted, block, sh).
await withFixture(
  {
    '.github/workflows/single-line-broken.yml': [
      'name: Single Line Broken',
      'on: [push]',
      'permissions: {}',
      'jobs:',
      '  test:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - name: Plain broken',
      '        run: if [ -n "x" ]; then',
      '      - name: Single quoted broken',
      "        run: 'for x in 1 2; do'",
      '      - name: Double quoted broken',
      '        run: "while true; do"',
      '      - name: Sh broken',
      '        shell: sh',
      '        run: case "$x" in',
      '      - name: Block broken',
      '        run: |',
      '          if true; then',
      '            echo "no fi"',
      '',
    ].join('\n'),
    '.github/workflows/single-line-valid.yml': [
      'name: Single Line Valid',
      'on: [push]',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  test:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - name: Plain valid with safe expression',
      '        run: npm run test:e2e -- --suite ${{ matrix.suite }}',
      '      - name: Single quoted valid',
      "        run: 'echo ok'",
      '      - name: Double quoted valid',
      '        run: "test -n \\"$HOME\\""',
      '      - name: Sh valid',
      '        shell: sh',
      '        run: echo "sh ok"',
      '',
    ].join('\n'),
  },
  ({ root }) => {
    const brokenErrs = checkYamlFile(join(root, '.github/workflows/single-line-broken.yml'), { root, ci: true });
    assert.equal(brokenErrs.length, 5, `expected 5 shell syntax errors, got:\n${brokenErrs.join('\n')}`);
    assert.ok(brokenErrs.some((e) => e.includes('line 9:') && e.includes('inline bash syntax error in "Plain broken"')), brokenErrs.join('\n'));
    assert.ok(brokenErrs.some((e) => e.includes('line 11:') && e.includes('inline bash syntax error in "Single quoted broken"')), brokenErrs.join('\n'));
    assert.ok(brokenErrs.some((e) => e.includes('line 13:') && e.includes('inline bash syntax error in "Double quoted broken"')), brokenErrs.join('\n'));
    assert.ok(brokenErrs.some((e) => e.includes('line 16:') && e.includes('inline sh syntax error in "Sh broken"')), brokenErrs.join('\n'));
    assert.ok(brokenErrs.some((e) => e.includes('line 18:') && e.includes('inline bash syntax error in "Block broken"')), brokenErrs.join('\n'));

    const validErrs = checkYamlFile(join(root, '.github/workflows/single-line-valid.yml'), { root, ci: true });
    assert.deepEqual(validErrs, [], `expected 0 errors for valid single-line run: steps, got:\n${validErrs.join('\n')}`);
  },
);

// 23i. Untrusted GitHub event expressions in run: scripts vs safe contexts and env: indirection.
await withFixture(
  {
    '.github/workflows/untrusted-expr.yml': [
      'name: Untrusted Expr',
      'on: [pull_request, issue_comment]',
      'permissions: read-all',
      'jobs:',
      '  triage:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - name: Direct PR title',
      '        run: echo "${{ github.event.pull_request.title }}"',
      '      - name: Direct head ref',
      '        run: echo "${{ github.head_ref }}"',
      '      - name: Multi-line untrusted',
      '        run: |',
      '          echo "safe line"',
      '          echo "${{ github.event.issue.body }}"',
      '          echo "${{ github.event.pull_request.body }}"',
      '          echo "${{ github.event.pull_request.head.ref }}"',
      '          echo "${{ github.event.pull_request.head.label }}"',
      '          echo "${{ github.event.comment.body }}"',
      '          echo "${{ github.event.review.body }}"',
      '          echo "${{ github.event.discussion.title }}"',
      '          echo "${{ github.event.commits[0].message }}"',
      '          echo "${{ github.event.head_commit.message }}"',
      '      - name: Indexed and parent reads',
      '        run: |',
      "          echo \"${{ github['event']['pull_request']['title'] }}\"",
      "          echo \"${{ github.event.pull_request['title'] }}\"",
      "          echo \"${{ github.event.pull_request.head['ref'] }}\"",
      "          echo \"${{ github['head_ref'] }}\"",
      "          echo \"${{ github['event']['commits'][0]['message'] }}\"",
      "          echo \"${{ GitHub[ 'Event' ].pull_request[ 'body' ] }}\"",
      '          echo "${{ github.event.pull_request }}"',
      '          echo "${{ toJSON(github.event) }}"',
      '          echo "${{ toJSON(github) }}"',
      "          echo \"${{ github['event']['pull_request']['head'] }}\"",
      '          echo "${{ github.event.workflow_run }}"',
      '          echo "${{ github.event[matrix.field] }}"',
      '          echo "${{ github.event.pull_request[inputs.prop] }}"',
      '          echo "${{ github.event.pull_request.* }}"',
      '          echo "${{ github[matrix.key] }}"',
      "          echo \"${{ vars[github.event.pull_request['title']] }}\"",
      "          echo \"${{ format('}} {0}', github.event.pull_request['title']) }}\"",
      '',
    ].join('\n'),
    '.github/workflows/safe-expr-and-env.yml': [
      'name: Safe Expr And Env',
      'on: [pull_request]',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  triage:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - name: Safe env indirection',
      '        env:',
      '          PR_TITLE: ${{ github.event.pull_request.title }}',
      '          HEAD_REF: ${{ github.head_ref }}',
      '          ISSUE_BODY: ${{ github.event.issue.body }}',
      '        run: |',
      '          printf "%s %s %s\\n" "$PR_TITLE" "$HEAD_REF" "$ISSUE_BODY"',
      '      - name: Safe contexts in run',
      '        run: |',
      '          echo "${{ matrix.shard }}"',
      '          echo "${{ github.sha }}"',
      '          echo "${{ github.run_id }}"',
      '          echo "${{ github.run_attempt }}"',
      '          echo "${{ runner.temp }}"',
      '          echo "${{ steps.build.outputs.url }}"',
      '          echo "${{ github.event.pull_request.number }}"',
      "          echo \"${{ github['sha'] }}\"",
      "          echo \"${{ github['event']['pull_request']['number'] }}\"",
      "          echo \"${{ github.event.pull_request.head['sha'] }}\"",
      "          echo \"${{ github.event['action'] }}\"",
      "          echo \"${{ 'github.event.pull_request.title' }}\"",
      "          echo \"${{ format('github.event.pull_request.title={0}', github.sha) }}\"",
      "          echo \"${{ format('}} {0}', github['sha']) }}\"",
      '          echo "${{ matrix.github.event.pull_request.title }}"',
      '',
    ].join('\n'),
  },
  ({ root }) => {
    const untrustedErrs = checkYamlFile(join(root, '.github/workflows/untrusted-expr.yml'), { root, ci: true });
    const expectedContexts = [
      { line: 9, ctx: 'github.event.pull_request.title', step: 'Direct PR title' },
      { line: 11, ctx: 'github.head_ref', step: 'Direct head ref' },
      { line: 15, ctx: 'github.event.issue.body', step: 'Multi-line untrusted' },
      { line: 16, ctx: 'github.event.pull_request.body', step: 'Multi-line untrusted' },
      { line: 17, ctx: 'github.event.pull_request.head.ref', step: 'Multi-line untrusted' },
      { line: 18, ctx: 'github.event.pull_request.head.label', step: 'Multi-line untrusted' },
      { line: 19, ctx: 'github.event.comment.body', step: 'Multi-line untrusted' },
      { line: 20, ctx: 'github.event.review.body', step: 'Multi-line untrusted' },
      { line: 21, ctx: 'github.event.discussion.title', step: 'Multi-line untrusted' },
      { line: 22, ctx: 'github.event.commits[0].message', step: 'Multi-line untrusted' },
      { line: 23, ctx: 'github.event.head_commit.message', step: 'Multi-line untrusted' },
      { line: 26, ctx: 'github.event.pull_request.title', step: 'Indexed and parent reads' },
      { line: 27, ctx: 'github.event.pull_request.title', step: 'Indexed and parent reads' },
      { line: 28, ctx: 'github.event.pull_request.head.ref', step: 'Indexed and parent reads' },
      { line: 29, ctx: 'github.head_ref', step: 'Indexed and parent reads' },
      { line: 30, ctx: 'github.event.commits[0].message', step: 'Indexed and parent reads' },
      { line: 31, ctx: 'GitHub.Event.pull_request.body', step: 'Indexed and parent reads' },
      { line: 32, ctx: 'github.event.pull_request', step: 'Indexed and parent reads' },
      { line: 33, ctx: 'github.event', step: 'Indexed and parent reads' },
      { line: 34, ctx: 'github', step: 'Indexed and parent reads' },
      { line: 35, ctx: 'github.event.pull_request.head', step: 'Indexed and parent reads' },
      { line: 36, ctx: 'github.event.workflow_run', step: 'Indexed and parent reads' },
      { line: 37, ctx: 'github.event[matrix.field]', step: 'Indexed and parent reads' },
      { line: 38, ctx: 'github.event.pull_request[inputs.prop]', step: 'Indexed and parent reads' },
      { line: 39, ctx: 'github.event.pull_request.*', step: 'Indexed and parent reads' },
      { line: 40, ctx: 'github[matrix.key]', step: 'Indexed and parent reads' },
      { line: 41, ctx: 'github.event.pull_request.title', step: 'Indexed and parent reads' },
      { line: 42, ctx: 'github.event.pull_request.title', step: 'Indexed and parent reads' },
    ];
    assert.equal(
      untrustedErrs.length,
      expectedContexts.length,
      `expected ${expectedContexts.length} untrusted expression errors, got:\n${untrustedErrs.join('\n')}`,
    );
    for (const exp of expectedContexts) {
      assert.ok(
        untrustedErrs.some(
          (e) => e.includes(`line ${exp.line}:`)
            && e.includes(`untrusted GitHub expression "${exp.ctx}"`)
            && e.includes(`"${exp.step}"`)
            && e.includes('step "env:"'),
        ),
        `missing expected error for ${exp.ctx} on line ${exp.line}, got:\n${untrustedErrs.join('\n')}`,
      );
    }

    const safeErrs = checkYamlFile(join(root, '.github/workflows/safe-expr-and-env.yml'), { root, ci: true });
    assert.deepEqual(safeErrs, [], `expected 0 errors for safe env: indirection and safe contexts, got:\n${safeErrs.join('\n')}`);
  },
);

// 23j. Workflow and job permissions validation.
await withFixture(
  {
    '.github/workflows/missing-perms.yml': [
      'name: Missing Perms',
      'on: [push]',
      'jobs:',
      '  build:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - run: echo ok',
      '',
    ].join('\n'),
    '.github/workflows/top-write-all.yml': [
      'name: Top Write All',
      'on: [push]',
      'permissions: write-all',
      'jobs:',
      '  build:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - run: echo ok',
      '',
    ].join('\n'),
    '.github/workflows/top-write-scope.yml': [
      'name: Top Write Scope',
      'on: [push]',
      'permissions:',
      '  contents: write',
      '  unknown-scope: read',
      '  issues: admin',
      'jobs:',
      '  build:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - run: echo ok',
      '',
    ].join('\n'),
    '.github/workflows/job-bad-perms.yml': [
      'name: Job Bad Perms',
      'on: [push]',
      'permissions: {}',
      'jobs:',
      '  bad-write-all:',
      '    runs-on: ubuntu-latest',
      '    permissions: write-all',
      '    steps:',
      '      - run: echo ok',
      '  bad-scope-and-level:',
      '    runs-on: ubuntu-latest',
      '    permissions:',
      '      bogus-scope: write',
      '      pages: full',
      '    steps:',
      '      - run: echo ok',
      '',
    ].join('\n'),
    '.github/workflows/valid-perms-scoped-job.yml': [
      'name: Valid Scoped Perms',
      'on: [push]',
      'permissions:',
      '  contents: read',
      '  packages: none',
      'jobs:',
      '  build:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - run: echo build',
      '  deploy:',
      '    needs: [build]',
      '    runs-on: ubuntu-latest',
      '    permissions:',
      '      contents: read',
      '      pages: write',
      '      id-token: write',
      '      attestations: write',
      '    steps:',
      '      - run: echo deploy',
      '',
    ].join('\n'),
    '.github/workflows/valid-perms-empty.yml': [
      'name: Valid Empty Perms',
      'on: [push]',
      'permissions: {}',
      'jobs:',
      '  build:',
      '    runs-on: ubuntu-latest',
      '    permissions: read-all',
      '    steps:',
      '      - run: echo ok',
      '',
    ].join('\n'),
  },
  ({ root }) => {
    const missingErrs = checkYamlFile(join(root, '.github/workflows/missing-perms.yml'), { root, ci: true });
    assert.equal(missingErrs.length, 1, missingErrs.join('\n'));
    assert.ok(missingErrs[0].includes('missing required top-level "permissions:"'), missingErrs[0]);

    const topWriteAllErrs = checkYamlFile(join(root, '.github/workflows/top-write-all.yml'), { root, ci: true });
    assert.equal(topWriteAllErrs.length, 1, topWriteAllErrs.join('\n'));
    assert.ok(topWriteAllErrs[0].includes('line 3:') && topWriteAllErrs[0].includes('must not use "write-all"'), topWriteAllErrs[0]);

    const topWriteScopeErrs = checkYamlFile(join(root, '.github/workflows/top-write-scope.yml'), { root, ci: true });
    assert.equal(topWriteScopeErrs.length, 3, `expected 3 top-level permissions errors, got:\n${topWriteScopeErrs.join('\n')}`);
    assert.ok(topWriteScopeErrs.some((e) => e.includes('line 4:') && e.includes('must not grant "contents: write"')), topWriteScopeErrs.join('\n'));
    assert.ok(topWriteScopeErrs.some((e) => e.includes('line 5:') && e.includes('unknown permission scope "unknown-scope"')), topWriteScopeErrs.join('\n'));
    assert.ok(topWriteScopeErrs.some((e) => e.includes('line 6:') && e.includes('invalid access level "admin"')), topWriteScopeErrs.join('\n'));

    const jobBadErrs = checkYamlFile(join(root, '.github/workflows/job-bad-perms.yml'), { root, ci: true });
    assert.equal(jobBadErrs.length, 3, `expected 3 job permissions errors, got:\n${jobBadErrs.join('\n')}`);
    assert.ok(jobBadErrs.some((e) => e.includes('line 7:') && e.includes('job "bad-write-all"') && e.includes('must not use "write-all"')), jobBadErrs.join('\n'));
    assert.ok(jobBadErrs.some((e) => e.includes('line 13:') && e.includes('unknown permission scope "bogus-scope"')), jobBadErrs.join('\n'));
    assert.ok(jobBadErrs.some((e) => e.includes('line 14:') && e.includes('invalid access level "full"')), jobBadErrs.join('\n'));

    const validScopedErrs = checkYamlFile(join(root, '.github/workflows/valid-perms-scoped-job.yml'), { root, ci: true });
    assert.deepEqual(validScopedErrs, [], `expected 0 errors for valid scoped job permissions, got:\n${validScopedErrs.join('\n')}`);

    const validEmptyErrs = checkYamlFile(join(root, '.github/workflows/valid-perms-empty.yml'), { root, ci: true });
    assert.deepEqual(validEmptyErrs, [], `expected 0 errors for valid empty/read-all permissions, got:\n${validEmptyErrs.join('\n')}`);
  },
);

// 24. checkStagedFiles enforces .editorconfig (from git index), *.sh syntax, and .githooks/* executable mode.
{
  const gitRoot = mkdtempSync(join(tmpdir(), 'solistation-check-staged-parity-'));
  try {
    const g = (args, opts = {}) =>
      spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
        cwd: gitRoot,
        encoding: 'utf8',
        ...opts,
      });
    assert.equal(g(['init', '-b', 'main']).status, 0);
    writeFileSync(join(gitRoot, 'package.json'), '{"type":"module"}\n');
    writeFileSync(join(gitRoot, '.editorconfig'), SAMPLE_EDITORCONFIG);
    assert.equal(g(['add', 'package.json', '.editorconfig']).status, 0);
    assert.equal(g(['commit', '-m', 'init']).status, 0);

    // Staged formatting violations across .js, .py, .yml, and .md
    writeFileSync(join(gitRoot, 'dirty.js'), 'export const a = 1;  \r\n\tconst b = 2;');
    writeFileSync(join(gitRoot, 'dirty.py'), 'def f():\n\treturn 1\n');
    writeFileSync(join(gitRoot, 'dirty.yml'), 'key: value   \n');
    writeFileSync(join(gitRoot, 'dirty.md'), '# Title  \r\nno final newline');
    assert.equal(g(['add', 'dirty.js', 'dirty.py', 'dirty.yml', 'dirty.md']).status, 0);
    const ecErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.ok(ecErrs.some((e) => e.includes('dirty.js: line 1: CRLF line ending')), ecErrs.join('\n'));
    assert.ok(ecErrs.some((e) => e.includes('dirty.js: line 1: trailing whitespace')), ecErrs.join('\n'));
    assert.ok(ecErrs.some((e) => e.includes('dirty.js: line 2: tab indentation')), ecErrs.join('\n'));
    assert.ok(ecErrs.some((e) => e.includes('dirty.js: line 2: missing final newline')), ecErrs.join('\n'));
    assert.ok(ecErrs.some((e) => e.includes('dirty.py: line 2: tab indentation')), ecErrs.join('\n'));
    assert.ok(ecErrs.some((e) => e.includes('dirty.yml: line 1: trailing whitespace')), ecErrs.join('\n'));
    assert.ok(ecErrs.some((e) => e.includes('dirty.md: line 1: CRLF line ending')), ecErrs.join('\n'));
    assert.ok(ecErrs.some((e) => e.includes('dirty.md: line 2: missing final newline')), ecErrs.join('\n'));
    assert.ok(!ecErrs.some((e) => e.includes('dirty.md:') && e.includes('trailing whitespace')), ecErrs.join('\n'));
    assert.equal(g(['reset', 'HEAD']).status, 0);

    // Binary files (.glb, .png, NUL-byte file) and vendor/ files do not trigger false .editorconfig errors
    mkdirSync(join(gitRoot, 'vendor'), { recursive: true });
    writeFileSync(join(gitRoot, 'model.glb'), Buffer.from([0x67, 0x6c, 0x54, 0x46, 0x00, 0x0d, 0x0a]));
    writeFileSync(join(gitRoot, 'icon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));
    writeFileSync(join(gitRoot, 'data.dat'), Buffer.from([0x01, 0x00, 0x0d, 0x0a]));
    writeFileSync(join(gitRoot, 'vendor/dirty.js'), 'export const v = 1;  \r\n\t// vendored');
    writeFileSync(join(gitRoot, 'vendor/broken.sh'), 'if [;\n');
    assert.equal(g(['add', 'model.glb', 'icon.png', 'data.dat', 'vendor/dirty.js', 'vendor/broken.sh']).status, 0);
    const skipErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.deepEqual(skipErrs, [], `binary and vendor files must not fail EditorConfig/sh:\n${skipErrs.join('\n')}`);
    assert.equal(g(['reset', 'HEAD']).status, 0);

    // Staged .editorconfig updates apply immediately
    writeFileSync(join(gitRoot, '.editorconfig'), `${SAMPLE_EDITORCONFIG}[*.txt]\nindent_style = tab\n`);
    writeFileSync(join(gitRoot, 'notes.txt'), '  spaces\n');
    assert.equal(g(['add', '.editorconfig', 'notes.txt']).status, 0);
    const stagedEcErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.ok(
      stagedEcErrs.some((e) => e.includes('notes.txt: line 1: space indentation (expected tabs)')),
      `expected staged .editorconfig rule to apply immediately, got:\n${stagedEcErrs.join('\n')}`,
    );
    assert.equal(g(['reset', 'HEAD']).status, 0);
    assert.equal(g(['checkout', '--', '.editorconfig']).status, 0);

    // Staged *.sh syntax check uses index blob (not working tree)
    mkdirSync(join(gitRoot, 'scripts'), { recursive: true });
    writeFileSync(join(gitRoot, 'scripts/deploy.sh'), '#!/usr/bin/env sh\nif [ 1 = 1 ]; then\n');
    assert.equal(g(['add', 'scripts/deploy.sh']).status, 0);
    const badShErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.ok(
      badShErrs.some((e) => e.includes('scripts/deploy.sh: shell syntax check failed')),
      `expected staged *.sh syntax error, got:\n${badShErrs.join('\n')}`,
    );
    writeFileSync(join(gitRoot, 'scripts/deploy.sh'), '#!/usr/bin/env sh\necho ok\n');
    assert.equal(g(['add', 'scripts/deploy.sh']).status, 0);
    writeFileSync(join(gitRoot, 'scripts/deploy.sh'), '#!/usr/bin/env sh\nif [ 1 = 1 ]; then\n');
    const goodStagedShErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.deepEqual(goodStagedShErrs, [], `valid staged *.sh must pass despite broken worktree:\n${goodStagedShErrs.join('\n')}`);
    assert.equal(g(['reset', 'HEAD']).status, 0);

    // Staged .githooks/* mode 100644 fails on POSIX and is skipped on win32
    if (process.platform !== 'win32') {
      mkdirSync(join(gitRoot, '.githooks'), { recursive: true });
      const hookPath = join(gitRoot, '.githooks/commit-msg');
      writeFileSync(hookPath, '#!/usr/bin/env sh\necho ok\n');
      chmodSync(hookPath, 0o644);
      assert.equal(g(['add', '.githooks/commit-msg']).status, 0);

      const nonExecHookErrs = await checkStagedFiles({ cwd: gitRoot, platform: 'linux' });
      assert.ok(
        nonExecHookErrs.some((e) => e.includes('.githooks/commit-msg') && e.includes('100755')),
        `expected 100755 mode error on POSIX, got:\n${nonExecHookErrs.join('\n')}`,
      );

      const win32HookErrs = await checkStagedFiles({ cwd: gitRoot, platform: 'win32' });
      assert.deepEqual(win32HookErrs, [], `win32 must skip POSIX hook mode check:\n${win32HookErrs.join('\n')}`);

      chmodSync(hookPath, 0o755);
      assert.equal(g(['add', '.githooks/commit-msg']).status, 0);
      const execHookErrs = await checkStagedFiles({ cwd: gitRoot, platform: 'linux' });
      assert.deepEqual(execHookErrs, [], `executable 100755 hook must pass:\n${execHookErrs.join('\n')}`);
      assert.equal(g(['reset', 'HEAD']).status, 0);
    }

    // Fail closed when .editorconfig is missing, symlinked, unmerged, or unreadable in git index
    writeFileSync(join(gitRoot, 'ok.md'), '# ok\n');
    assert.equal(g(['add', 'ok.md']).status, 0);

    // Unmerged .editorconfig
    const ecOid = g(['rev-parse', 'HEAD:.editorconfig']).stdout.trim();
    assert.equal(g(['rm', '--cached', '.editorconfig']).status, 0);
    const missingEcErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.ok(
      missingEcErrs.some((e) => e.includes('.editorconfig: missing from git index')),
      `expected missing .editorconfig error, got:\n${missingEcErrs.join('\n')}`,
    );

    assert.equal(
      g(['update-index', '--index-info'], {
        input: `100644 ${ecOid} 2\t.editorconfig\n100644 ${ecOid} 3\t.editorconfig\n`,
      }).status,
      0,
    );
    const unmergedEcErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.ok(
      unmergedEcErrs.some((e) => e.includes('.editorconfig: unmerged index entry')),
      `expected unmerged .editorconfig error, got:\n${unmergedEcErrs.join('\n')}`,
    );

    // Non-regular .editorconfig (symlink mode 120000)
    assert.equal(g(['reset', 'HEAD', '.editorconfig']).status, 0);
    assert.equal(
      g(['update-index', '--cacheinfo', `120000,${ecOid},.editorconfig`]).status,
      0,
    );
    const symlinkEcErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.ok(
      symlinkEcErrs.some((e) => e.includes('.editorconfig: unsupported index mode 120000')),
      `expected symlink .editorconfig error, got:\n${symlinkEcErrs.join('\n')}`,
    );

    // Unreadable .editorconfig blob
    assert.equal(g(['reset', 'HEAD', '.editorconfig']).status, 0);
    const looseEcObj = join(gitRoot, '.git', 'objects', ecOid.slice(0, 2), ecOid.slice(2));
    rmSync(looseEcObj, { force: true });
    const unreadableEcErrs = await checkStagedFiles({ cwd: gitRoot });
    assert.ok(
      unreadableEcErrs.some((e) => e.includes('.editorconfig: failed to read index blob')),
      `expected unreadable .editorconfig error, got:\n${unreadableEcErrs.join('\n')}`,
    );
  } finally {
    rmSync(gitRoot, { recursive: true, force: true });
  }
}

// 24. checkStagedFiles skips git cat-file blob reads for binary extensions and skipped dirs
//     that need no code/shell/EditorConfig validation, avoiding ENOBUFS on oversized assets
//     while retaining mode validation and code/shell/EditorConfig checks.
{
  const gitRoot = mkdtempSync(join(tmpdir(), 'solistation-check-oversized-blob-'));
  try {
    const g = (args, opts = {}) =>
      spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
        cwd: gitRoot,
        encoding: 'utf8',
        ...opts,
      });
    assert.equal(g(['init', '-b', 'main']).status, 0);
    writeFileSync(join(gitRoot, 'package.json'), '{"type":"module"}\n');
    writeFileSync(join(gitRoot, '.editorconfig'), SAMPLE_EDITORCONFIG);
    assert.equal(g(['add', 'package.json', '.editorconfig']).status, 0);
    assert.equal(g(['commit', '-m', 'init']).status, 0);

    mkdirSync(join(gitRoot, 'media'), { recursive: true });
    mkdirSync(join(gitRoot, 'vendor'), { recursive: true });
    mkdirSync(join(gitRoot, 'src'), { recursive: true });

    // Create blobs larger than our test blobMaxBuffer (1024 bytes) to simulate >64 MiB assets.
    const oversizedPayload = Buffer.alloc(4096, 0x41);
    writeFileSync(join(gitRoot, 'media/huge.mp4'), oversizedPayload);
    writeFileSync(join(gitRoot, 'media/HUGE.GLB'), oversizedPayload);
    writeFileSync(join(gitRoot, 'vendor/huge.dat'), oversizedPayload);
    writeFileSync(join(gitRoot, 'vendor/huge.sh'), `#!/usr/bin/env sh\n# ${'x'.repeat(4096)}\nif [;\n`);
    writeFileSync(join(gitRoot, 'src/ok.js'), 'export const ok = 1;\n');
    assert.equal(
      g(['add', 'media/huge.mp4', 'media/HUGE.GLB', 'vendor/huge.dat', 'vendor/huge.sh', 'src/ok.js']).status,
      0,
    );

    const oversizedSkipErrs = await checkStagedFiles({ cwd: gitRoot, blobMaxBuffer: 1024 });
    assert.deepEqual(
      oversizedSkipErrs,
      [],
      `oversized binary/skipped blobs must not trigger ENOBUFS:\n${oversizedSkipErrs.join('\n')}`,
    );

    // Also prove git cat-file is never invoked for binary/skipped blobs by removing their loose objects.
    for (const relPath of ['media/huge.mp4', 'media/HUGE.GLB', 'vendor/huge.dat', 'vendor/huge.sh']) {
      const oid = g(['rev-parse', `:${relPath}`]).stdout.trim();
      rmSync(join(gitRoot, '.git', 'objects', oid.slice(0, 2), oid.slice(2)), { force: true });
    }
    const noReadErrs = await checkStagedFiles({ cwd: gitRoot, blobMaxBuffer: 1024 });
    assert.deepEqual(
      noReadErrs,
      [],
      `binary/skipped blobs must not be loaded from git object store:\n${noReadErrs.join('\n')}`,
    );

    // Confirm mode validation is still enforced on binary/skipped paths (reject symlink mode 120000).
    const dummyOid = g(['rev-parse', 'HEAD:package.json']).stdout.trim();
    assert.equal(
      g(['update-index', '--add', '--cacheinfo', `120000,${dummyOid},media/link.glb`]).status,
      0,
    );
    assert.equal(
      g(['update-index', '--add', '--cacheinfo', `120000,${dummyOid},vendor/link.dat`]).status,
      0,
    );
    const modeErrs = await checkStagedFiles({ cwd: gitRoot, blobMaxBuffer: 1024 });
    assert.ok(
      modeErrs.some((e) => e.includes('media/link.glb: unsupported index mode 120000')),
      `expected symlink mode error for media/link.glb, got:\n${modeErrs.join('\n')}`,
    );
    assert.ok(
      modeErrs.some((e) => e.includes('vendor/link.dat: unsupported index mode 120000')),
      `expected symlink mode error for vendor/link.dat, got:\n${modeErrs.join('\n')}`,
    );
    assert.equal(g(['rm', '--cached', 'media/link.glb', 'vendor/link.dat']).status, 0);

    // Confirm our blobMaxBuffer harness genuinely hits ENOBUFS when a path DOES require content.
    writeFileSync(join(gitRoot, 'src/oversized.txt'), `${'a'.repeat(4096)}\n`);
    assert.equal(g(['add', 'src/oversized.txt']).status, 0);
    const enobufsErrs = await checkStagedFiles({ cwd: gitRoot, blobMaxBuffer: 1024 });
    assert.ok(
      enobufsErrs.some((e) => e.includes('src/oversized.txt: failed to read index blob') && e.includes('ENOBUFS')),
      `expected ENOBUFS for oversized text file requiring EditorConfig, got:\n${enobufsErrs.join('\n')}`,
    );
  } finally {
    rmSync(gitRoot, { recursive: true, force: true });
  }
}

// Batched `await Promise.all([ ... ])` dynamic import resolution and dead-export reporting.
await withFixture(
  {
    'src/alpha.js': 'export const a = 1;\nexport const deadA = 2;\n',
    'src/beta.js': 'export const b = 3;\nexport const bRenamed = 4;\nexport const deadB = 5;\n',
    'test/consumer.mjs': [
      'export async function load() {',
      '  const [',
      '    { a },',
      '    { b, bRenamed: renamed },',
      '  ] = await Promise.all([',
      "    import('../src/alpha.js'),",
      "    import('../src/beta.js'),",
      '  ]);',
      '  return a + b + renamed;',
      '}',
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.equal(errs.length, 2, `expected 2 unreferenced export errors, got:\n${errs.join('\n')}`);
    assert.ok(errs.some((e) => e.includes('src/alpha.js') && e.includes('unreferenced export "deadA"')), errs.join('\n'));
    assert.ok(errs.some((e) => e.includes('src/beta.js') && e.includes('unreferenced export "deadB"')), errs.join('\n'));
  },
);

// Batched `Promise.all([ ... ]).then(([ ... ]) => ...)` dynamic import resolution and dead-export reporting.
await withFixture(
  {
    'src/one.js': 'export const first = 1;\nexport const unusedOne = 2;\n',
    'src/two.js': 'export const second = 3;\nexport const unusedTwo = 4;\n',
    'test/consumer.mjs': [
      'export function load() {',
      '  return Promise.all([',
      "    import('../src/one.js'),",
      "    import('../src/two.js'),",
      '  ]).then(async ([{ first }, { second: s }]) => first + s);',
      '}',
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.equal(errs.length, 2, `expected 2 unreferenced export errors, got:\n${errs.join('\n')}`);
    assert.ok(errs.some((e) => e.includes('src/one.js') && e.includes('unreferenced export "unusedOne"')), errs.join('\n'));
    assert.ok(errs.some((e) => e.includes('src/two.js') && e.includes('unreferenced export "unusedTwo"')), errs.join('\n'));
  },
);

// `Promise.all` elements with missing, non-object, empty, rest, computed, or spread-shifted slots
// must fall back conservatively to wildcard (0 errors).
await withFixture(
  {
    'src/missingSlot.js': 'export const a = 1;\nexport const b = 2;\n',
    'src/nonObjSlot.js': 'export const a = 1;\nexport const b = 2;\n',
    'src/emptySlot.js': 'export const a = 1;\nexport const b = 2;\n',
    'src/restSlot.js': 'export const a = 1;\nexport const b = 2;\n',
    'src/computedSlot.js': 'export const a = 1;\nexport const b = 2;\n',
    'src/spreadArgs.js': 'export const a = 1;\nexport const b = 2;\n',
    'src/arrayRest.js': 'export const a = 1;\nexport const b = 2;\n',
    'test/consumer.mjs': [
      'export async function load(extra) {',
      '  const [ns, {}, { a, ...rest }, { ["a"]: c }] = await Promise.all([',
      "    import('../src/nonObjSlot.js'),",
      "    import('../src/emptySlot.js'),",
      "    import('../src/restSlot.js'),",
      "    import('../src/computedSlot.js'),",
      "    import('../src/missingSlot.js'),",
      '  ]);',
      '  const [{ a: sa }] = await Promise.all([...extra, import("../src/spreadArgs.js")]);',
      '  const [...all] = await Promise.all([import("../src/arrayRest.js")]);',
      '  return [ns, a, rest, c, sa, all];',
      '}',
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.deepEqual(errs, [], `expected 0 errors for conservative Promise.all fallbacks, got:\n${errs.join('\n')}`);
  },
);

// Variable-bound dynamic imports (`const|let|var mod = await import(...)`) with dot access,
// optional chaining, and destructuring assignments report dead exports accurately.
await withFixture(
  {
    'src/dotMod.js': 'export const used = 1;\nexport const optUsed = 2;\nexport const deadDot = 3;\n',
    'src/destrDecl.js': 'export const alpha = 1;\nexport const deadDecl = 2;\n',
    'src/destrAssign.js': 'export const beta = 1;\nexport const gamma = 2;\nexport const deadAssign = 3;\n',
    'src/varHoisted.js': 'export const hoisted = 1;\nexport const deadVar = 2;\n',
    'test/consumer.mjs': [
      'let beta, gamma;',
      'export async function run(cond) {',
      "  const m = await import('../src/dotMod.js');",
      '  const x = m.used + (m?.optUsed ?? 0);',
      "  let d = await import('../src/destrDecl.js');",
      '  const { alpha } = d;',
      "  const a = await import('../src/destrAssign.js');",
      '  ({ beta, gamma } = a);',
      '  if (cond) {',
      "    var v = await import('../src/varHoisted.js');",
      '  }',
      '  return x + alpha + beta + gamma + v.hoisted;',
      '}',
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.equal(errs.length, 4, `expected 4 unreferenced export errors, got:\n${errs.join('\n')}`);
    assert.ok(errs.some((e) => e.includes('src/dotMod.js') && e.includes('unreferenced export "deadDot"')), errs.join('\n'));
    assert.ok(errs.some((e) => e.includes('src/destrDecl.js') && e.includes('unreferenced export "deadDecl"')), errs.join('\n'));
    assert.ok(errs.some((e) => e.includes('src/destrAssign.js') && e.includes('unreferenced export "deadAssign"')), errs.join('\n'));
    assert.ok(errs.some((e) => e.includes('src/varHoisted.js') && e.includes('unreferenced export "deadVar"')), errs.join('\n'));
  },
);

// Variable-bound dynamic imports whose namespace escapes (reassigned, passed as argument,
// returned, spread, bracket-accessed, shadowed, or exported) fall back to wildcard (0 errors).
await withFixture(
  {
    'src/passed.js': 'export const a = 1;\nexport const b = 2;\n',
    'src/returned.js': 'export const a = 1;\nexport const b = 2;\n',
    'src/spreadVar.js': 'export const a = 1;\nexport const b = 2;\n',
    'src/bracketVar.js': 'export const a = 1;\nexport const b = 2;\n',
    'src/reassigned.js': 'export const a = 1;\nexport const b = 2;\n',
    'src/shadowed.js': 'export const a = 1;\nexport const b = 2;\n',
    'src/exportedVar.js': 'export const a = 1;\nexport const b = 2;\n',
    'test/consumer.mjs': [
      'function inspect(ns) { return Object.values(ns); }',
      "export const exportedNs = await import('../src/exportedVar.js');",
      'export async function run(other) {',
      "  const passed = await import('../src/passed.js');",
      '  inspect(passed);',
      "  const spreadMod = await import('../src/spreadVar.js');",
      '  const copy = { ...spreadMod };',
      "  const bracketMod = await import('../src/bracketVar.js');",
      "  const val = bracketMod['a'];",
      "  let reassigned = await import('../src/reassigned.js');",
      '  reassigned = other;',
      "  const shadowed = await import('../src/shadowed.js');",
      '  const inner = (shadowed) => shadowed.a;',
      "  const ret = await import('../src/returned.js');",
      '  return { copy, val, reassigned, inner: inner(shadowed), ret };',
      '}',
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.deepEqual(errs, [], `expected 0 errors for escaped variable namespaces, got:\n${errs.join('\n')}`);
  },
);

// Pass-through `.then(() => import(...)).then((m) => m.used())` chains resolve named exports.
await withFixture(
  {
    'src/chained.js': 'export function used() { return 1; }\nexport function unused() { return 2; }\n',
    'test/consumer.mjs': [
      'export function run(ready) {',
      "  return ready().then(() => import('../src/chained.js')).then((m) => m.used());",
      '}',
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.equal(errs.length, 1, `expected 1 unreferenced export error, got:\n${errs.join('\n')}`);
    assert.ok(errs[0].includes('src/chained.js') && errs[0].includes('unreferenced export "unused"'), errs[0]);
  },
);

// Hoisted `var` dynamic imports inside control headers with nested parentheses (`if (cond())`,
// `for (let i = 0; i < cond(); i++)`), nested `try`/`for`/`if`/`catch`/`finally` blocks,
// and pre-declaration hoisted closure references must not falsely flag used exports.
await withFixture(
  {
    'src/ifCall.js': 'export const inside = 1;\nexport const outside = 2;\nexport const deadIf = 3;\n',
    'src/forCall.js': 'export const a = 1;\nexport const b = 2;\nexport const deadFor = 3;\n',
    'src/nestedVar.js': 'export const beforeDecl = 1;\nexport const inIf = 2;\nexport const inCatch = 3;\nexport const afterAll = 4;\nexport const deadNested = 5;\n',
    'src/catchVar.js': 'export const fromCatch = 1;\nexport const afterCatch = 2;\nexport const deadCatch = 3;\n',
    'test/consumer.mjs': [
      'export async function runIf(cond) {',
      '  if (cond()) {',
      "    var m = await import('../src/ifCall.js');",
      '    console.log(m.inside);',
      '  }',
      '  return m.outside;',
      '}',
      'export async function runFor(cond) {',
      '  for (let i = 0; i < cond(); i++) {',
      "    var m = await import('../src/forCall.js');",
      '    const x = m.a;',
      '    console.log(x);',
      '  }',
      '  return m.b;',
      '}',
      'export async function runNested(cond, getItems) {',
      '  const readBefore = () => n.beforeDecl;',
      '  try {',
      '    for await (const item of getItems()) {',
      '      if (cond(item)) {',
      "        var n = await import('../src/nestedVar.js');",
      '        console.log(n.inIf);',
      '      }',
      '    }',
      '  } catch (err) {',
      '    console.log(n?.inCatch, err);',
      '  }',
      '  return readBefore() + n.afterAll;',
      '}',
      'export async function runCatch(check, getCode) {',
      '  try {',
      '    throw new Error("x");',
      '  } catch ({ code = getCode() }) {',
      '    if (check(code)) {',
      "      var c = await import('../src/catchVar.js');",
      '      console.log(c.fromCatch);',
      '    }',
      '  }',
      '  return c.afterCatch;',
      '}',
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.equal(errs.length, 4, `expected 4 unreferenced export errors, got:\n${errs.join('\n')}`);
    assert.ok(errs.some((e) => e.includes('src/ifCall.js') && e.includes('unreferenced export "deadIf"')), errs.join('\n'));
    assert.ok(errs.some((e) => e.includes('src/forCall.js') && e.includes('unreferenced export "deadFor"')), errs.join('\n'));
    assert.ok(errs.some((e) => e.includes('src/nestedVar.js') && e.includes('unreferenced export "deadNested"')), errs.join('\n'));
    assert.ok(errs.some((e) => e.includes('src/catchVar.js') && e.includes('unreferenced export "deadCatch"')), errs.join('\n'));
  },
);

// Ambiguous block headers (e.g. ASI call followed by a bare block) must fall back
// conservatively to wildcard rather than stopping `var` scope early.
await withFixture(
  {
    'src/asiVar.js': 'export const inside = 1;\nexport const outside = 2;\nexport const other = 3;\n',
    'test/consumer.mjs': [
      'export async function runAsi(foo) {',
      '  foo()',
      '  {',
      "    var m = await import('../src/asiVar.js');",
      '    console.log(m.inside);',
      '  }',
      '  return m.outside;',
      '}',
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.deepEqual(errs, [], `expected 0 errors for ambiguous var block header, got:\n${errs.join('\n')}`);
  },
);

// Pre-declaration lexical closure capture for `const` dynamic import bindings must record
// referenced exports captured before initialization and still flag dead exports.
await withFixture(
  {
    'src/fixture.js': 'export const inside = 1;\nexport const outside = 2;\nexport const unused = 3;\n',
    'test/consumer.mjs': [
      'export async function runConstCapture() {',
      '  const get = () => m.inside;',
      "  const m = await import('../src/fixture.js');",
      '  return get() + m.outside;',
      '}',
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.equal(errs.length, 1, `expected 1 unreferenced export error, got:\n${errs.join('\n')}`);
    assert.ok(errs[0].includes('src/fixture.js') && errs[0].includes('unreferenced export "unused"'), errs[0]);
  },
);

// Pre-declaration lexical closure capture for `let` dynamic import bindings must record
// referenced exports captured before initialization and still flag dead exports.
await withFixture(
  {
    'src/fixture.js': 'export const inside = 1;\nexport const outside = 2;\nexport const unused = 3;\n',
    'test/consumer.mjs': [
      'export async function runLetCapture() {',
      '  const get = () => m.inside;',
      "  let m = await import('../src/fixture.js');",
      '  return get() + m.outside;',
      '}',
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.equal(errs.length, 1, `expected 1 unreferenced export error, got:\n${errs.join('\n')}`);
    assert.ok(errs[0].includes('src/fixture.js') && errs[0].includes('unreferenced export "unused"'), errs[0]);
  },
);

// Escaping pre-declaration lexical closure capture (`() => m`) must fall back conservatively to wildcard.
await withFixture(
  {
    'src/fixture.js': 'export const inside = 1;\nexport const outside = 2;\n',
    'test/consumer.mjs': [
      'export async function runEscapedCapture() {',
      '  const get = () => m;',
      "  const m = await import('../src/fixture.js');",
      '  return get().inside;',
      '}',
      '',
    ].join('\n'),
  },
  ({ root, paths }) => {
    const errs = checkEsModules(paths, {}, { root });
    assert.deepEqual(errs, [], `expected 0 errors for escaping pre-declaration capture, got:\n${errs.join('\n')}`);
  },
);

console.log('check.mjs static checker tests ok');
