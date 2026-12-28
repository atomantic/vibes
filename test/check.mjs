import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkEsModules } from '../scripts/check.mjs';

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

console.log('check.mjs static export checker regressions ok');
