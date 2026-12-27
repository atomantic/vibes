#!/usr/bin/env node
// Zero-dependency static checker:
// - Recursive `node --check` syntax check across src/, test/, scripts/ + root scripts
// - ES module import resolution, import-map validation, named export verification,
//   and unused named import detection (comment/string/template-aware)
// - Service worker deploy cache marker check (`const CACHE = 'solistation-dev';`)
// - JSON validation (package.json, manifest.webmanifest, .quality.json)
// - Local asset path validation in index.html and manifest.webmanifest
// - Static CSS validation (unmatched braces, unclosed comments/strings)
// - Python syntax validation (`python3 -m py_compile`) for scripts/*.py
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SKIP_DIRS = new Set(['vendor', 'node_modules', '.git']);
const ROOT_SCRIPTS = ['serve.js', 'serve-handler.js', 'sw.js', 'ecosystem.config.cjs'];
const JSON_FILES = ['package.json', 'manifest.webmanifest', '.quality.json'];
const SW_CACHE_MARKER = "const CACHE = 'solistation-dev';";

const errors = [];
const rel = (p) => relative(ROOT, p);
const fail = (file, msg) => errors.push(`${rel(file)}: ${msg}`);

function walkFiles(dir, pattern, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, pattern, out);
    else if (pattern.test(entry.name)) out.push(full);
  }
  return out;
}

function lineAt(src, idx) {
  let line = 1;
  for (let i = 0; i < idx; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

// Offset-preserving JS masker: replaces comments, regex bodies, string contents,
// and static template-literal text with spaces (preserving newlines and quotes),
// while keeping `${...}` template interpolation expressions intact.
const REGEX_PREV_WORDS = new Set([
  'return', 'case', 'throw', 'in', 'of', 'typeof', 'void', 'delete',
  'yield', 'await', 'else', 'do', 'new', 'export', 'default',
]);
const REGEX_PREV_CHARS = new Set([...'([,{;:!&=|?+-*%^~<>']);

function maskJs(src) {
  const out = [];
  const n = src.length;
  const tplBraceStack = [];
  let braceDepth = 0;
  let prevChar = '';
  let prevWord = '';
  let i = 0;

  const pushSpace = (ch) => out.push(ch === '\n' ? '\n' : ' ');

  function scanTemplateText() {
    while (i < n) {
      const ch = src[i];
      if (ch === '\\' && i + 1 < n) {
        pushSpace(src[i]);
        pushSpace(src[i + 1]);
        i += 2;
        continue;
      }
      if (ch === '`') {
        out.push('`');
        i++;
        prevChar = '`';
        prevWord = '';
        return;
      }
      if (ch === '$' && src[i + 1] === '{') {
        out.push('$', '{');
        i += 2;
        tplBraceStack.push(braceDepth);
        braceDepth++;
        prevChar = '{';
        prevWord = '';
        return;
      }
      pushSpace(ch);
      i++;
    }
  }

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    // Single-line comment
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') { out.push(' '); i++; }
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      out.push(' ', ' ');
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        pushSpace(src[i]);
        i++;
      }
      if (i < n) { out.push(' ', ' '); i += 2; }
      continue;
    }

    // Quoted string literal
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out.push(quote);
      i++;
      while (i < n && src[i] !== quote) {
        if (src[i] === '\\' && i + 1 < n) {
          pushSpace(src[i]);
          pushSpace(src[i + 1]);
          i += 2;
        } else {
          pushSpace(src[i]);
          i++;
        }
      }
      if (i < n) { out.push(quote); i++; }
      prevChar = quote;
      prevWord = '';
      continue;
    }

    // Template literal
    if (ch === '`') {
      out.push('`');
      i++;
      scanTemplateText();
      continue;
    }

    // Regex literal vs division operator
    if (ch === '/' && (prevChar === '' || REGEX_PREV_CHARS.has(prevChar) || REGEX_PREV_WORDS.has(prevWord))) {
      out.push(' ');
      i++;
      let inClass = false;
      while (i < n) {
        const rc = src[i];
        if (rc === '\\' && i + 1 < n) {
          pushSpace(src[i]);
          pushSpace(src[i + 1]);
          i += 2;
          continue;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        else if (rc === '/' && !inClass) {
          out.push(' ');
          i++;
          while (i < n && /[a-z]/i.test(src[i])) { out.push(' '); i++; }
          break;
        } else if (rc === '\n') {
          break;
        }
        pushSpace(rc);
        i++;
      }
      prevChar = '/';
      prevWord = '';
      continue;
    }

    // Track braces for template literal `${ ... }` resumption
    if (ch === '{') {
      braceDepth++;
      out.push(ch);
      i++;
      prevChar = '{';
      prevWord = '';
      continue;
    }
    if (ch === '}') {
      braceDepth--;
      out.push(ch);
      i++;
      if (tplBraceStack.length && braceDepth === tplBraceStack[tplBraceStack.length - 1]) {
        tplBraceStack.pop();
        scanTemplateText();
      } else {
        prevChar = '}';
        prevWord = '';
      }
      continue;
    }

    // Identifier word tracking (for regex-preceding keyword detection)
    if (/[A-Za-z_$]/.test(ch)) {
      let word = '';
      while (i < n && /[A-Za-z0-9_$]/.test(src[i])) {
        word += src[i];
        out.push(src[i]);
        i++;
      }
      prevWord = word;
      prevChar = word[word.length - 1];
      continue;
    }

    out.push(ch);
    if (!/\s/.test(ch)) {
      prevChar = ch;
      prevWord = '';
    }
    i++;
  }

  return out.join('');
}

// 1. Collect JS/MJS/CJS files and run `node --check` in a bounded worker pool.
const rootJsFiles = ROOT_SCRIPTS.map((f) => join(ROOT, f));
const nestedJsFiles = [
  ...walkFiles(join(ROOT, 'src'), /\.(js|mjs)$/),
  ...walkFiles(join(ROOT, 'test'), /\.(js|mjs)$/),
  ...walkFiles(join(ROOT, 'scripts'), /\.(js|mjs)$/),
].sort();
const jsFiles = [...rootJsFiles, ...nestedJsFiles];

async function checkJsSyntax(files) {
  let idx = 0;
  let failed = 0;
  const concurrency = 16;

  async function worker() {
    while (idx < files.length) {
      const file = files[idx++];
      const status = await new Promise((res) => {
        const child = spawn(process.execPath, ['--check', file], { stdio: 'inherit' });
        child.on('close', (code) => res(code ?? 1));
        child.on('error', () => res(1));
      });
      if (status !== 0) {
        failed++;
        fail(file, 'JavaScript syntax check failed');
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
  return failed;
}

// 2. Parse import map & validate HTML local asset references.
function checkIndexHtmlAndImportMap() {
  const htmlPath = join(ROOT, 'index.html');
  const html = readFileSync(htmlPath, 'utf8');
  const importMap = {};

  const mapMatch = html.match(/<script\s+type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!mapMatch) {
    fail(htmlPath, 'missing <script type="importmap">');
  } else {
    try {
      const parsed = JSON.parse(mapMatch[1]);
      if (parsed && typeof parsed.imports === 'object') {
        for (const [spec, target] of Object.entries(parsed.imports)) {
          importMap[spec] = target;
          if (typeof target === 'string' && !/^(https?:|\/\/|data:)/i.test(target)) {
            const clean = target.split(/[?#]/)[0];
            const resolved = resolve(ROOT, clean);
            if (!existsSync(resolved)) {
              fail(htmlPath, `importmap target "${spec}" -> "${target}" does not exist on disk`);
            }
          }
        }
      }
    } catch (err) {
      fail(htmlPath, `invalid importmap JSON: ${err.message}`);
    }
  }

  // Strip HTML comments before scanning asset attributes
  const strippedHtml = html.replace(/<!--[\s\S]*?-->/g, '');
  const assetPatterns = [
    /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi,
    /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi,
  ];
  for (const re of assetPatterns) {
    for (const m of strippedHtml.matchAll(re)) {
      const ref = m[1].trim();
      if (!ref || /^(https?:|\/\/|data:|#|mailto:|javascript:)/i.test(ref)) continue;
      const clean = ref.split(/[?#]/)[0];
      const resolved = resolve(ROOT, clean);
      if (!existsSync(resolved)) {
        fail(htmlPath, `referenced local asset "${ref}" does not exist on disk`);
      }
    }
  }

  return importMap;
}

// 3. Validate JSON files and manifest.webmanifest local asset paths.
function checkJsonAndManifest() {
  for (const name of JSON_FILES) {
    const filePath = join(ROOT, name);
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    } catch (err) {
      fail(filePath, `invalid JSON: ${err.message}`);
      continue;
    }

    if (name === 'manifest.webmanifest' && parsed && typeof parsed === 'object') {
      const refs = [];
      if (typeof parsed.start_url === 'string') refs.push(parsed.start_url);
      if (typeof parsed.scope === 'string') refs.push(parsed.scope);
      if (Array.isArray(parsed.icons)) {
        for (const icon of parsed.icons) {
          if (icon && typeof icon.src === 'string') refs.push(icon.src);
        }
      }
      for (const ref of refs) {
        if (!ref || /^(https?:|\/\/|data:)/i.test(ref)) continue;
        const clean = ref.split(/[?#]/)[0];
        const resolved = resolve(ROOT, clean);
        if (!existsSync(resolved)) {
          fail(filePath, `referenced local path "${ref}" does not exist on disk`);
        }
      }
    }
  }
}

// 4. ES module import/export and unused named import checks.
const fileCache = new Map();
function getJsData(filePath) {
  let data = fileCache.get(filePath);
  if (!data) {
    const src = readFileSync(filePath, 'utf8');
    data = { src, masked: maskJs(src) };
    fileCache.set(filePath, data);
  }
  return data;
}

function parseNamedList(listText) {
  const items = [];
  for (const raw of listText.split(',')) {
    const part = raw.trim();
    if (!part) continue;
    const asMatch = part.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
    if (asMatch) items.push({ exported: asMatch[1], local: asMatch[2] });
    else if (/^[A-Za-z_$][\w$]*$/.test(part)) items.push({ exported: part, local: part });
  }
  return items;
}

const exportCache = new Map();
function getModuleExports(filePath, visiting = new Set()) {
  if (exportCache.has(filePath)) return exportCache.get(filePath);
  if (visiting.has(filePath)) return { names: new Set(), hasDefault: false, hasDynamicStar: false };
  visiting.add(filePath);

  const { src, masked } = getJsData(filePath);
  const names = new Set();
  let hasDefault = false;
  let hasDynamicStar = false;

  // export default ...
  if (/(?:^|[;\n])\s*export\s+default\b/.test(masked)) hasDefault = true;

  // export [async] function[*]? Name | export class Name
  for (const m of masked.matchAll(/(?:^|[;\n])\s*export\s+(?:async\s+)?(?:function\s*\*?|class)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(m[1]);
  }

  // export const|let|var Name (including simple comma-separated or destructured top-level declarations)
  for (const m of masked.matchAll(/(?:^|[;\n])\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(m[1]);
  }
  for (const m of masked.matchAll(/(?:^|[;\n])\s*export\s+(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
    for (const part of m[1].split(',')) {
      const cleaned = part.trim().split('=')[0].trim();
      const colon = cleaned.split(':');
      const ident = (colon[1] || colon[0]).trim();
      if (/^[A-Za-z_$][\w$]*$/.test(ident)) names.add(ident);
    }
  }

  // export { a, b as c } [from '...']
  for (const m of masked.matchAll(/(?:^|[;\n])\s*export\s*\{([^}]*)\}/g)) {
    for (const item of parseNamedList(m[1])) {
      if (item.local === 'default') hasDefault = true;
      else names.add(item.local);
    }
  }

  // export * as ns from '...'
  for (const m of masked.matchAll(/(?:^|[;\n])\s*export\s*\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+(['"])([^'"]*)\2/g)) {
    names.add(m[1]);
  }

  // export * from '...'
  for (const m of masked.matchAll(/(?:^|[;\n])\s*export\s*\*\s+from\s+(['"])([^'"]*)\1/g)) {
    const qStart = m.index + m[0].indexOf(m[1]);
    const qEnd = qStart + m[2].length + 1;
    const spec = src.slice(qStart + 1, qEnd);
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const target = resolve(dirname(filePath), spec);
      if (existsSync(target) && statSync(target).isFile()) {
        const sub = getModuleExports(target, visiting);
        for (const n of sub.names) names.add(n);
        if (sub.hasDynamicStar) hasDynamicStar = true;
      }
    } else {
      hasDynamicStar = true;
    }
  }

  const result = { names, hasDefault, hasDynamicStar };
  exportCache.set(filePath, result);
  return result;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function checkEsModules(files, importMap) {
  const srcRoot = join(ROOT, 'src') + '/';
  const importMapKeys = Object.keys(importMap);

  const isBareAllowed = (spec, isBrowserModule) => {
    if (spec in importMap) return true;
    for (const k of importMapKeys) {
      if (k.endsWith('/') && spec.startsWith(k)) return true;
    }
    if (!isBrowserModule && spec.startsWith('node:')) return true;
    return false;
  };

  for (const file of files) {
    if (file.endsWith('.cjs')) continue;
    const { src, masked } = getJsData(file);
    const isBrowserModule = file.startsWith(srcRoot);

    const importSpans = [];
    const namedBindings = [];

    // Match static `import ... from '...'`, `import '...'`, and `export ... from '...'`
    const stmtRe = /(?:^|[;\n])\s*(import|export)\s+((?:[\s\S]*?\bfrom\s+)?)(['"])([^'"]*)\3/g;
    for (const m of masked.matchAll(stmtRe)) {
      const kind = m[1];
      const clauseRaw = m[2];
      const quote = m[3];
      const maskedSpec = m[4];
      const fullStart = m.index;
      const fullEnd = m.index + m[0].length;

      // Guard against non-import statements that happen to contain `from` inside braces/parens
      if (kind === 'export' && !/\bfrom\s*$/.test(clauseRaw)) continue;
      if (kind === 'import' && clauseRaw.trim() !== '' && !/\bfrom\s*$/.test(clauseRaw)) continue;

      const qEnd = fullEnd - 1;
      const qStart = qEnd - maskedSpec.length - 1;
      const spec = src.slice(qStart + 1, qEnd);
      const line = lineAt(src, fullStart + m[0].indexOf(kind));

      if (kind === 'import') {
        importSpans.push([fullStart, fullEnd]);
      }

      // Resolve & validate specifier
      let localTarget = null;
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const resolved = resolve(dirname(file), spec);
        if (!existsSync(resolved) || !statSync(resolved).isFile()) {
          fail(file, `line ${line}: broken relative ${kind} "${spec}"`);
        } else {
          localTarget = resolved;
        }
      } else if (!isBareAllowed(spec, isBrowserModule)) {
        fail(file, `line ${line}: unmapped bare specifier "${spec}"`);
      }

      // Extract named imports / re-exports from `{ ... }`
      const clause = clauseRaw.replace(/\bfrom\s*$/, '').trim();
      const braceMatch = clause.match(/\{([\s\S]*?)\}/);
      if (braceMatch) {
        const items = parseNamedList(braceMatch[1]);
        if (localTarget) {
          const targetExports = getModuleExports(localTarget);
          for (const item of items) {
            const exists = item.exported === 'default'
              ? targetExports.hasDefault
              : targetExports.names.has(item.exported) || targetExports.hasDynamicStar;
            if (!exists) {
              fail(file, `line ${line}: "${spec}" does not export "${item.exported}"`);
            }
          }
        }
        if (kind === 'import') {
          for (const item of items) {
            namedBindings.push({ local: item.local, exported: item.exported, spec, line });
          }
        }
      }

      // Check default import against local target
      if (kind === 'import' && localTarget && clause && !clause.startsWith('{') && !clause.startsWith('*')) {
        const targetExports = getModuleExports(localTarget);
        if (!targetExports.hasDefault) {
          fail(file, `line ${line}: "${spec}" does not have a default export`);
        }
      }
    }

    // Check unused named imports against masked code with static import statements blanked out
    if (namedBindings.length > 0) {
      let body = masked;
      for (const [start, end] of importSpans) {
        body = body.slice(0, start) + ' '.repeat(end - start) + body.slice(end);
      }
      for (const b of namedBindings) {
        // Match identifier references (including `...ident`), excluding property accesses like `obj.ident`
        const usageRe = new RegExp(`(?<!(?<!\\.\\.)\\.|[\\w$])${escapeRegExp(b.local)}(?![\\w$])`);
        if (!usageRe.test(body)) {
          fail(file, `line ${b.line}: unused named import "${b.local}" from "${b.spec}"`);
        }
      }
    }
  }
}

// 5. Service worker deploy cache marker check.
function checkServiceWorkerMarker() {
  const swPath = join(ROOT, 'sw.js');
  const swSrc = readFileSync(swPath, 'utf8');
  if (!swSrc.includes(SW_CACHE_MARKER)) {
    fail(swPath, `missing required deploy cache marker: ${SW_CACHE_MARKER}`);
  }
}

// 6. Static CSS validation: unmatched braces, unclosed comments, unclosed strings.
function checkCssFiles() {
  const cssFiles = [
    join(ROOT, 'styles.css'),
    ...walkFiles(join(ROOT, 'src'), /\.css$/).sort(),
  ];

  for (const file of cssFiles) {
    if (!existsSync(file)) {
      fail(file, 'CSS file does not exist');
      continue;
    }
    const css = readFileSync(file, 'utf8');
    let depth = 0;
    let i = 0;
    const n = css.length;

    while (i < n) {
      const ch = css[i];
      const next = css[i + 1];

      // Comment
      if (ch === '/' && next === '*') {
        const start = i;
        i += 2;
        let closed = false;
        while (i < n) {
          if (css[i] === '*' && css[i + 1] === '/') {
            i += 2;
            closed = true;
            break;
          }
          i++;
        }
        if (!closed) {
          fail(file, `line ${lineAt(css, start)}: unclosed CSS comment`);
          break;
        }
        continue;
      }

      // String literal
      if (ch === "'" || ch === '"') {
        const quote = ch;
        const start = i;
        i++;
        let closed = false;
        while (i < n) {
          if (css[i] === '\\' && i + 1 < n) {
            i += 2;
            continue;
          }
          if (css[i] === quote) {
            i++;
            closed = true;
            break;
          }
          if (css[i] === '\n') {
            break;
          }
          i++;
        }
        if (!closed) {
          fail(file, `line ${lineAt(css, start)}: unclosed CSS string`);
        }
        continue;
      }

      if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth < 0) {
          fail(file, `line ${lineAt(css, i)}: unexpected closing brace "}"`);
          depth = 0;
        }
      }
      i++;
    }

    if (depth > 0) {
      fail(file, `unclosed CSS brace (${depth} unclosed "{")`);
    }
  }
  return cssFiles.length;
}

// 7. Python syntax check via `python3 -m py_compile`.
function checkPythonFiles() {
  const pyFiles = walkFiles(join(ROOT, 'scripts'), /\.py$/).sort();
  if (pyFiles.length === 0) return 0;

  const pycachePrefix = join(process.env.TMPDIR || '/tmp', 'solistation-pycache');
  const env = { ...process.env, PYTHONPYCACHEPREFIX: pycachePrefix };
  for (const pyFile of pyFiles) {
    const res = spawnSync('python3', ['-m', 'py_compile', pyFile], {
      encoding: 'utf8',
      env,
    });

    if (res.error) {
      if (res.error.code === 'ENOENT' && !process.env.CI) {
        console.warn('WARN: python3 not found; skipping Python syntax check outside CI');
        return 0;
      }
      fail(pyFile, `python3 failed to run: ${res.error.message}`);
      return pyFiles.length;
    }

    if (res.status !== 0) {
      const detail = (res.stderr || res.stdout || 'py_compile failed').trim();
      fail(pyFile, `Python syntax error:\n${detail}`);
    }
  }
  return pyFiles.length;
}

// Execute all checks
const syntaxFailed = await checkJsSyntax(jsFiles);
const importMap = checkIndexHtmlAndImportMap();
checkJsonAndManifest();
checkEsModules(jsFiles, importMap);
checkServiceWorkerMarker();
const cssCount = checkCssFiles();
const pyCount = checkPythonFiles();

if (errors.length > 0) {
  for (const err of errors) console.error(`FAIL ${err}`);
  console.error(`Static check failed with ${errors.length} error(s)`);
  process.exit(1);
}

console.log(
  `${jsFiles.length - syntaxFailed}/${jsFiles.length} JS/MJS files, `
  + `${JSON_FILES.length} JSON files, ${cssCount} CSS files, ${pyCount} Python files, `
  + `HTML/manifest assets, and sw.js deploy marker passed static checks`,
);
