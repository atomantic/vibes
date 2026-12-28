import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  checkCssFile,
  checkEsModules,
  checkJsonFile,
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

console.log('check.mjs static export checker regressions ok');
