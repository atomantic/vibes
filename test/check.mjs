import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  checkEditorConfig,
  checkEsModules,
  checkIndexHtmlAndImportMap,
  checkJsonAndManifest,
  checkJsSyntax,
  checkPythonFiles,
  checkShellFiles,
  discoverJsFiles,
  discoverJsonFiles,
  discoverShellFiles,
  matchEditorConfigGlob,
  parseEditorConfig,
  resolveEditorConfigRules,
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

// 10. Shell hook check validates .githooks/* and *.sh with `sh -n`, catches syntax errors, and fails in CI if sh is missing.
await withFixture(
  {
    '.githooks/pre-commit': '#!/usr/bin/env sh\nset -eu\necho ok\n',
    '.githooks/pre-push': '#!/usr/bin/env sh\nif [ -n "x" ]; then\n  echo ok\nfi\n',
  },
  ({ root }) => {
    const okRes = checkShellFiles({ root, ci: true });
    assert.equal(okRes.count, 2);
    assert.deepEqual(okRes.errors, []);

    const missingBinRes = checkShellFiles({ root, ci: true, shellBin: 'nonexistent-sh-binary-xyz' });
    assert.equal(missingBinRes.errors.length, 1);
    assert.ok(missingBinRes.errors[0].includes('failed to run'), missingBinRes.errors[0]);
  },
);

await withFixture(
  {
    '.githooks/pre-commit': '#!/usr/bin/env sh\nif [ -n "x" ]; then\n  echo missing fi\n',
  },
  ({ root }) => {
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

// 17. ES module import and re-export resolution requires root-contained paths with no symlinked ancestors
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

console.log('check.mjs static checker tests ok');
