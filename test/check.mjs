import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  checkCssFile,
  checkEsModules,
  checkIndexHtmlAndImportMap,
  checkJsonFile,
  checkJsSyntax,
  checkPythonFiles,
  checkStagedFiles,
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
      writeFileSync(absPath, content, 'utf8');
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

// 7. Shared single-file validators (JSON, CSS, Python, and combined validateFiles)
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

// 8. Python isolated mode (-I -S) sentinel, flags verification, and separately owned pycache prefix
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

// 8b. STAGED_VALIDATOR_PROTOCOL marker & fail-closed unreadable index package.json blob
assert.equal(STAGED_VALIDATOR_PROTOCOL, 'SOLISTATION_STAGED_VALIDATOR_V1');
{
  const gitRoot = mkdtempSync(join(tmpdir(), 'solistation-check-badpkg-'));
  try {
    const g = (args) =>
      spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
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

// 9. Importing check.mjs or invoking --files mode must not eagerly walk unrelated checkout directories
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

// 10. Reconciled filesystem containment: symlinks, FIFOs, and outside-root paths are rejected fail-closed
//     without following symlinks or blocking on named pipes across all shared single-file validators.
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

// 11. ES module import and re-export resolution requires root-contained paths with no symlinked ancestors
//     and never opens outside targets (including regular children behind a symlinked directory, ../ escapes, or FIFOs).
await withFixture(
  {
    'linked-dir/child.js': 'export const fromLinkedDir = 1;\n',
    'outside.js': 'export const fromOutside = 2;\n',
  },
  async ({ root: outsideRoot }) => {
    await withFixture({}, ({ root }) => {
      const outsideRel = relative(join(root, 'src'), join(outsideRoot, 'outside.js')).replace(/\\/g, '/');
      mkdirSync(join(root, 'src'), { recursive: true });
      symlinkSync(join(outsideRoot, 'linked-dir'), join(root, 'src/linked'));

      writeFileSync(
        join(root, 'src/reexporter.js'),
        [
          "export * from './linked/child.js';",
          `export * from '${outsideRel}';`,
          '',
        ].join('\n'),
        'utf8',
      );
      writeFileSync(
        join(root, 'src/importer.js'),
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

      const jsFiles = [join(root, 'src/importer.js'), join(root, 'src/reexporter.js')];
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

    if (process.platform !== 'win32') {
      await withFixture({}, async ({ root: fifoOutsideRoot }) => {
        const linkedFifoDir = join(fifoOutsideRoot, 'fifo-linked-dir');
        mkdirSync(linkedFifoDir, { recursive: true });
        const linkedFifo = join(linkedFifoDir, 'child.js');
        const outsideFifo = join(fifoOutsideRoot, 'outside-pipe.js');
        for (const fifoPath of [linkedFifo, outsideFifo]) {
          const mk = spawnSync('mkfifo', [fifoPath], { encoding: 'utf8' });
          assert.equal(mk.status, 0, `mkfifo failed for ${fifoPath}: ${mk.stderr}`);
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

          const jsFiles = [join(root, 'src/importer.js'), join(root, 'src/reexporter.js')];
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

// 12. checkIndexHtmlAndImportMap validates missing/null/array imports & non-regular index.html;
//     checkEsModules classifies sw.js as a browser module rejecting node:* imports; checkJsSyntax honors stdio option.
await withFixture(
  {
    'index.html': '<!doctype html><script type="importmap">{"imports": null}</script>\n',
    'sw.js': "import fs from 'node:fs';\nconsole.log(fs);\n",
    'serve.js': "import fs from 'node:fs';\nconsole.log(fs);\n",
    'broken.js': 'const x = (\n',
  },
  async ({ root }) => {
    const { errors: htmlErrs } = checkIndexHtmlAndImportMap({ root });
    assert.equal(htmlErrs.length, 1);
    assert.ok(htmlErrs[0].includes('missing a valid "imports" object'), htmlErrs[0]);

    const esErrs = checkEsModules([join(root, 'sw.js'), join(root, 'serve.js')], {}, { root });
    assert.equal(esErrs.length, 1, `expected 1 error for sw.js node:fs import, got:\n${esErrs.join('\n')}`);
    assert.ok(esErrs[0].includes('sw.js') && esErrs[0].includes('unmapped bare specifier "node:fs"'), esErrs[0]);

    const syntaxErrs = [];
    const failed = await checkJsSyntax([join(root, 'broken.js')], {
      root,
      report: (f, msg) => syntaxErrs.push(`${relative(root, f)}: ${msg}`),
      stdio: 'ignore',
    });
    assert.equal(failed, 1);
    assert.equal(syntaxErrs.length, 1);
  },
);

console.log('check.mjs static export checker regressions ok');
