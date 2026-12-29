#!/usr/bin/env node
// Zero-dependency static checker:
// - Dynamic root + recursive `node --check` syntax check across root, src/, test/, scripts/ (.js/.mjs/.cjs)
// - ES module import resolution, import-map validation, named export verification,
//   unused named import detection, and unreferenced src/*.js export detection
// - Service worker deploy cache marker check (`const CACHE = 'solistation-dev';`)
// - Dynamic root JSON/webmanifest validation and manifest local asset path validation
// - Local asset path validation in index.html
// - Static CSS validation (unmatched braces, unclosed comments/strings)
// - Python syntax validation (`python3 -m py_compile`) across the repository
// - Shell hook and script syntax validation (`sh -n`) for .githooks/* and *.sh,
//   plus POSIX executable mode enforcement for .githooks/*
// - .editorconfig formatting validation across non-binary text files
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');
const SKIP_DIRS = new Set(['vendor', 'node_modules', '.git', '_site', '__pycache__']);
export const REQUIRED_JSON_FILES = ['package.json', 'manifest.webmanifest', '.quality.json'];
const BINARY_EXTENSIONS = new Set([
  '.glb', '.mp4', '.webm', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.ico',
  '.avif', '.bmp', '.mp3', '.ogg', '.wav', '.woff', '.woff2', '.ttf', '.otf',
  '.zip', '.gz', '.tar', '.pdf', '.bin', '.wasm', '.pyc',
]);
const SW_CACHE_MARKER = "const CACHE = 'solistation-dev';";

const errors = [];
const rel = (p, root = ROOT) => relative(root, p);
const fail = (file, msg) => errors.push(`${rel(file)}: ${msg}`);

function isRealDirectory(filePath) {
  try {
    const st = lstatSync(filePath);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

function isRegularFile(filePath) {
  try {
    const st = lstatSync(filePath);
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

function isContainedRegularFile(filePath, root = ROOT) {
  const resolvedRoot = resolve(root);
  const resolvedPath = resolve(filePath);
  const relPath = relative(resolvedRoot, resolvedPath);
  if (!relPath || relPath === '..' || relPath.startsWith(`..${sep}`) || isAbsolute(relPath)) {
    return false;
  }
  if (!isRealDirectory(resolvedRoot)) return false;
  const parts = relPath.split(sep);
  let current = resolvedRoot;
  for (let i = 0; i < parts.length - 1; i++) {
    current = join(current, parts[i]);
    if (!isRealDirectory(current)) return false;
  }
  current = join(current, parts[parts.length - 1]);
  return isRegularFile(current);
}

function walkFiles(dir, pattern, out = []) {
  if (!isRealDirectory(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    if (entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);
    let st;
    try {
      st = lstatSync(full);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) walkFiles(full, pattern, out);
    else if (st.isFile() && (!pattern || pattern.test(entry.name))) out.push(full);
  }
  return out;
}

export function discoverRootFiles(root = ROOT, pattern) {
  if (!isRealDirectory(root)) return [];
  const files = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = join(root, entry.name);
    if (!isRegularFile(full)) continue;
    if (!pattern || pattern.test(entry.name)) files.push(full);
  }
  return files.sort();
}

export function discoverJsFiles(root = ROOT) {
  const jsPattern = /\.(js|mjs|cjs)$/;
  const rootJsFiles = discoverRootFiles(root, jsPattern);
  const nestedJsFiles = [
    ...walkFiles(join(root, 'src'), jsPattern),
    ...walkFiles(join(root, 'test'), jsPattern),
    ...walkFiles(join(root, 'scripts'), jsPattern),
  ].sort();
  return {
    rootJsFiles,
    nestedJsFiles,
    jsFiles: [...rootJsFiles, ...nestedJsFiles],
  };
}

export function discoverJsonFiles(root = ROOT) {
  return discoverRootFiles(root, /\.(json|webmanifest)$/);
}

export function discoverShellFiles(root = ROOT) {
  const files = new Set();
  const hooksDir = join(root, '.githooks');
  if (isRealDirectory(hooksDir)) {
    for (const entry of readdirSync(hooksDir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const full = join(hooksDir, entry.name);
      if (isRegularFile(full)) files.add(full);
    }
  }
  for (const shFile of walkFiles(root, /\.sh$/)) {
    files.add(shFile);
  }
  return [...files].sort();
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

// 1. Run `node --check` on JS/MJS/CJS files in a bounded worker pool.
export async function checkJsSyntax(files, { root = ROOT, report, stdio = 'inherit' } = {}) {
  const localErrors = [];
  const onFail = report || ((file, msg) => localErrors.push(`${relative(root, file)}: ${msg}`));
  let idx = 0;
  let failed = 0;
  const concurrency = 16;

  async function worker() {
    while (idx < files.length) {
      const file = files[idx++];
      const absFile = resolve(root, file);
      if (!isContainedRegularFile(absFile, root)) {
        failed++;
        onFail(absFile, 'JavaScript file does not exist or is not a contained regular file');
        continue;
      }
      const status = await new Promise((res) => {
        const child = spawn(process.execPath, ['--check', absFile], { stdio });
        child.on('close', (code) => res(code ?? 1));
        child.on('error', () => res(1));
      });
      if (status !== 0) {
        failed++;
        onFail(absFile, 'JavaScript syntax check failed');
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
  return { failed, errors: localErrors };
}

// 2. Parse import map & validate HTML local asset references.
export function checkIndexHtmlAndImportMap({ root = ROOT, report } = {}) {
  const localErrors = [];
  const onFail = report || ((file, msg) => localErrors.push(`${relative(root, file)}: ${msg}`));
  const htmlPath = join(root, 'index.html');
  if (!isRegularFile(htmlPath)) {
    onFail(htmlPath, 'index.html does not exist or is not a regular file');
    return { importMap: {}, errors: localErrors };
  }
  const html = readFileSync(htmlPath, 'utf8');
  const importMap = {};

  const mapMatch = html.match(/<script\s+type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!mapMatch) {
    onFail(htmlPath, 'missing <script type="importmap">');
  } else {
    try {
      const parsed = JSON.parse(mapMatch[1]);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        onFail(htmlPath, 'importmap JSON must be an object');
      } else if (!parsed.imports || typeof parsed.imports !== 'object' || Array.isArray(parsed.imports)) {
        onFail(htmlPath, 'importmap JSON is missing a valid "imports" object');
      } else {
        for (const [spec, target] of Object.entries(parsed.imports)) {
          importMap[spec] = target;
          if (typeof target === 'string' && !/^(https?:|\/\/|data:)/i.test(target)) {
            const clean = target.split(/[?#]/)[0];
            const resolved = resolve(root, clean);
            if (!existsSync(resolved)) {
              onFail(htmlPath, `importmap target "${spec}" -> "${target}" does not exist on disk`);
            }
          }
        }
      }
    } catch (err) {
      onFail(htmlPath, `invalid importmap JSON: ${err.message}`);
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
      const resolved = resolve(root, clean);
      if (!existsSync(resolved)) {
        onFail(htmlPath, `referenced local asset "${ref}" does not exist on disk`);
      }
    }
  }

  return { importMap, errors: localErrors };
}

// 3. Validate JSON files and manifest.webmanifest local asset paths.
export function checkJsonFile(filePath, { root = ROOT, report } = {}) {
  const localErrors = [];
  const onFail = report || ((file, msg) => localErrors.push(`${relative(root, file)}: ${msg}`));
  const absFile = resolve(root, filePath);
  if (!isContainedRegularFile(absFile, root)) {
    onFail(absFile, 'JSON file does not exist or is not a contained regular file');
    return { parsed: null, errors: localErrors };
  }
  try {
    return { parsed: JSON.parse(readFileSync(absFile, 'utf8')), errors: localErrors };
  } catch (err) {
    onFail(absFile, `invalid JSON: ${err.message}`);
    return { parsed: null, errors: localErrors };
  }
}

export function checkJsonAndManifest({ root = ROOT, report, requiredFiles = REQUIRED_JSON_FILES } = {}) {
  const localErrors = [];
  const onFail = report || ((file, msg) => localErrors.push(`${relative(root, file)}: ${msg}`));
  const jsonFiles = discoverJsonFiles(root);
  const discoveredSet = new Set(jsonFiles);

  for (const reqName of requiredFiles) {
    const reqPath = join(root, reqName);
    if (!discoveredSet.has(reqPath)) {
      let detail = 'required JSON file does not exist';
      try {
        lstatSync(reqPath);
        detail = 'required JSON file must be a regular file';
      } catch {
        // ENOENT — file is missing
      }
      onFail(reqPath, detail);
    }
  }

  for (const filePath of jsonFiles) {
    if (!isRegularFile(filePath)) continue;
    const name = relative(root, filePath);
    const { parsed } = checkJsonFile(filePath, { root, report: onFail });
    if (parsed === null) continue;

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
        const resolved = resolve(root, clean);
        if (!existsSync(resolved)) {
          onFail(filePath, `referenced local path "${ref}" does not exist on disk`);
        }
      }
    }
  }
  return { count: jsonFiles.length, errors: localErrors };
}

// 4. ES module import/export and unused named import checks.
const fileCache = new Map();
function getJsData(filePath, root = ROOT) {
  const normalized = resolve(filePath);
  if (!isContainedRegularFile(normalized, root)) return null;
  let data = fileCache.get(normalized);
  if (!data) {
    const src = readFileSync(normalized, 'utf8');
    data = { src, masked: maskJs(src) };
    fileCache.set(normalized, data);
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

function parseDestructuredProps(listText) {
  const names = [];
  let hasDynamic = false;
  for (const raw of listText.split(',')) {
    const part = raw.trim();
    if (!part) continue;
    if (part.startsWith('...')) {
      hasDynamic = true;
      continue;
    }
    const propMatch = part.match(/^([A-Za-z_$][\w$]*)(?:\s*:\s*[A-Za-z_$][\w$]*)?(?:\s*=[\s\S]*)?$/);
    if (propMatch) names.push(propMatch[1]);
    else hasDynamic = true;
  }
  return { names, hasDynamic };
}

function stripJsComments(src) {
  const out = [];
  const n = src.length;
  let i = 0;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') { out.push(' '); i++; }
      continue;
    }
    if (ch === '/' && next === '*') {
      out.push(' ', ' ');
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out.push(src[i] === '\n' ? '\n' : ' ');
        i++;
      }
      if (i < n) { out.push(' ', ' '); i += 2; }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out.push(ch);
      i++;
      while (i < n && src[i] !== quote) {
        if (src[i] === '\\' && i + 1 < n) {
          out.push(src[i], src[i + 1]);
          i += 2;
        } else {
          out.push(src[i]);
          i++;
        }
      }
      if (i < n) { out.push(src[i]); i++; }
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join('');
}

const exportCache = new Map();
function getModuleExports(filePath, visiting = new Set(), root = ROOT) {
  const empty = { names: new Set(), hasDefault: false, hasDynamicStar: false, lines: new Map() };
  const normalized = resolve(filePath);
  if (!isContainedRegularFile(normalized, root)) return empty;
  if (exportCache.has(normalized)) return exportCache.get(normalized);
  if (visiting.has(normalized)) return empty;
  visiting.add(normalized);

  const jsData = getJsData(normalized, root);
  if (!jsData) return empty;
  const { src, masked } = jsData;
  const names = new Set();
  const lines = new Map();
  let hasDefault = false;
  let hasDynamicStar = false;

  const recordName = (name, idx) => {
    names.add(name);
    if (!lines.has(name)) lines.set(name, lineAt(src, idx));
  };

  // export default ...
  const defaultMatch = masked.match(/(?:^|[;\n])\s*export\s+default\b/);
  if (defaultMatch) {
    hasDefault = true;
    lines.set('default', lineAt(src, defaultMatch.index + defaultMatch[0].indexOf('export')));
  }

  // export [async] function[*]? Name | export class Name
  for (const m of masked.matchAll(/(?:^|[;\n])\s*export\s+(?:async\s+)?(?:function\s*\*?|class)\s+([A-Za-z_$][\w$]*)/g)) {
    recordName(m[1], m.index + m[0].indexOf('export'));
  }

  // export const|let|var Name (including simple comma-separated or destructured top-level declarations)
  for (const m of masked.matchAll(/(?:^|[;\n])\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) {
    recordName(m[1], m.index + m[0].indexOf('export'));
  }
  for (const m of masked.matchAll(/(?:^|[;\n])\s*export\s+(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
    const idx = m.index + m[0].indexOf('export');
    for (const part of m[1].split(',')) {
      const cleaned = part.trim().split('=')[0].trim();
      const colon = cleaned.split(':');
      const ident = (colon[1] || colon[0]).trim();
      if (/^[A-Za-z_$][\w$]*$/.test(ident)) recordName(ident, idx);
    }
  }

  // export { a, b as c } [from '...']
  for (const m of masked.matchAll(/(?:^|[;\n])\s*export\s*\{([^}]*)\}/g)) {
    const idx = m.index + m[0].indexOf('export');
    for (const item of parseNamedList(m[1])) {
      if (item.local === 'default') {
        hasDefault = true;
        if (!lines.has('default')) lines.set('default', lineAt(src, idx));
      } else {
        recordName(item.local, idx);
      }
    }
  }

  // export * as ns from '...'
  for (const m of masked.matchAll(/(?:^|[;\n])\s*export\s*\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+(['"])([^'"]*)\2/g)) {
    recordName(m[1], m.index + m[0].indexOf('export'));
  }

  // export * from '...'
  for (const m of masked.matchAll(/(?:^|[;\n])\s*export\s*\*\s+from\s+(['"])([^'"]*)\1/g)) {
    const qStart = m.index + m[0].indexOf(m[1]);
    const qEnd = qStart + m[2].length + 1;
    const spec = src.slice(qStart + 1, qEnd);
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const target = resolve(dirname(normalized), spec);
      if (isContainedRegularFile(target, root)) {
        const sub = getModuleExports(target, visiting, root);
        for (const n of sub.names) recordName(n, m.index + m[0].indexOf('export'));
        if (sub.hasDynamicStar) hasDynamicStar = true;
      }
    } else {
      hasDynamicStar = true;
    }
  }

  const result = { names, hasDefault, hasDynamicStar, lines };
  exportCache.set(normalized, result);
  return result;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function recordDynamicImport(code, matchStart, matchEnd, target, markExport, markWildcard) {
  const before = code.slice(Math.max(0, matchStart - 1000), matchStart);
  const after = code.slice(matchEnd);
  const hasChainedAccess = /^\s*(?:\??\.|\[)/.test(after);
  if (!hasChainedAccess) {
    const destrMatch = before.match(/\{([^{}]*)\}\s*=\s*(?:await\s+)?$/);
    if (destrMatch) {
      const { names, hasDynamic } = parseDestructuredProps(destrMatch[1]);
      if (hasDynamic || names.length === 0) markWildcard(target);
      else for (const name of names) markExport(target, name);
      return;
    }
  }

  const thenDestr = after.match(/^\s*\.then\s*\(\s*(?:async\s*)?\(\s*\{([^{}]*)\}\s*\)\s*=>/);
  if (thenDestr) {
    const { names, hasDynamic } = parseDestructuredProps(thenDestr[1]);
    if (hasDynamic || names.length === 0) markWildcard(target);
    else for (const name of names) markExport(target, name);
    return;
  }

  const thenParam = after.match(/^\s*\.then\s*\(\s*(?:async\s*)?(?:\(\s*([A-Za-z_$][\w$]*)\s*\)|([A-Za-z_$][\w$]*))\s*=>/);
  if (thenParam) {
    const param = thenParam[1] || thenParam[2];
    const openIdx = after.indexOf('(');
    let depth = 0;
    let braceDepth = 0;
    let bracketDepth = 0;
    let endIdx = -1;
    for (let i = openIdx; i < after.length; i++) {
      const ch = after[i];
      if (ch === "'" || ch === '"') {
        const quote = ch;
        i++;
        while (i < after.length && after[i] !== quote) {
          if (after[i] === '\\' && i + 1 < after.length) i += 2;
          else i++;
        }
        continue;
      }
      // The raw browser-eval path can contain template/regex punctuation that
      // looks like callback delimiters. Rather than infer a partial body and
      // misclassify a live export, conservatively consider the namespace used.
      // A slash may instead be division; wildcard is safe in that case too.
      if (ch === '`' || ch === '/') {
        markWildcard(target);
        return;
      }
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) { endIdx = i; break; }
      } else if (depth === 1) {
        if (ch === '{') braceDepth++;
        else if (ch === '}') braceDepth--;
        else if (ch === '[') bracketDepth++;
        else if (ch === ']') bracketDepth--;
        else if (ch === ',' && braceDepth === 0 && bracketDepth === 0) {
          endIdx = i;
          break;
        }
      }
    }
    if (endIdx === -1) {
      markWildcard(target);
      return;
    }
    const body = after.slice(thenParam[0].length, endIdx);
    // Match every identifier reference to `param` (including `...param`), excluding property accesses like `obj.param`.
    const refRe = new RegExp(`(?<!(?<!\\.\\.)\\.|[\\w$])${escapeRegExp(param)}(?![\\w$])`, 'g');
    const props = [];
    let allSimpleDot = true;
    let matchCount = 0;
    for (const pm of body.matchAll(refRe)) {
      matchCount++;
      const rest = body.slice(pm.index + param.length);
      const dotMatch = rest.match(/^\s*\??\.\s*([A-Za-z_$][\w$]*)/);
      if (dotMatch) {
        props.push(dotMatch[1]);
      } else {
        allSimpleDot = false;
        break;
      }
    }
    if (matchCount > 0 && allSimpleDot) {
      for (const p of props) markExport(target, p);
    } else {
      markWildcard(target);
    }
    return;
  }

  markWildcard(target);
}

export function checkEsModules(files, importMap = {}, { root = ROOT, report } = {}) {
  fileCache.clear();
  exportCache.clear();
  const localErrors = [];
  const onFail = report || ((file, msg) => localErrors.push(`${relative(root, file)}: ${msg}`));
  const srcRoot = join(root, 'src') + '/';
  const swPath = join(root, 'sw.js');
  const importMapKeys = Object.keys(importMap);
  const referencedExports = new Map();
  const wildcardReferenced = new Set();

  const markExport = (target, name, importer) => {
    if (!target || target === importer || !target.startsWith(srcRoot)) return;
    let set = referencedExports.get(target);
    if (!set) {
      set = new Set();
      referencedExports.set(target, set);
    }
    set.add(name);
  };
  const markWildcard = (target, importer) => {
    if (!target || target === importer || !target.startsWith(srcRoot)) return;
    wildcardReferenced.add(target);
  };

  const resolveDynamicTarget = (file, spec) => {
    let resolved = null;
    if (spec.startsWith('./') || spec.startsWith('../')) {
      resolved = resolve(dirname(file), spec);
    } else if (spec.startsWith('/src/')) {
      resolved = resolve(root, spec.slice(1));
    }
    if (resolved && isContainedRegularFile(resolved, root)) return resolved;
    return null;
  };

  const isBareAllowed = (spec, isBrowserModule) => {
    if (spec in importMap) return true;
    for (const k of importMapKeys) {
      if (k.endsWith('/') && spec.startsWith(k)) return true;
    }
    if (!isBrowserModule && spec.startsWith('node:')) return true;
    return false;
  };

  for (const file of files) {
    if (file.endsWith('.cjs') || !isContainedRegularFile(file, root)) continue;
    const jsData = getJsData(file, root);
    if (!jsData) continue;
    const { src, masked } = jsData;
    const isBrowserModule = file.startsWith(srcRoot) || file === swPath;

    const importSpans = [];
    const namedBindings = [];

    // Match static `import ... from '...'`, `import '...'`, and `export ... from '...'`
    const stmtRe = /(?:^|[;\n])\s*(import|export)\s+((?:[\s\S]*?\bfrom\s+)?)(['"])([^'"]*)\3/g;
    for (const m of masked.matchAll(stmtRe)) {
      const kind = m[1];
      const clauseRaw = m[2];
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
        if (!isContainedRegularFile(resolved, root)) {
          onFail(file, `line ${line}: broken relative ${kind} "${spec}"`);
        } else {
          localTarget = resolved;
        }
      } else if (!isBareAllowed(spec, isBrowserModule)) {
        onFail(file, `line ${line}: unmapped bare specifier "${spec}"`);
      }

      // Extract named imports / re-exports from `{ ... }`
      const clause = clauseRaw.replace(/\bfrom\s*$/, '').trim();
      if (localTarget && /(?:^|,)\s*\*/.test(clause)) {
        markWildcard(localTarget, file);
      }
      const braceMatch = clause.match(/\{([\s\S]*?)\}/);
      if (braceMatch) {
        const items = parseNamedList(braceMatch[1]);
        if (localTarget) {
          const targetExports = getModuleExports(localTarget, new Set(), root);
          for (const item of items) {
            markExport(localTarget, item.exported, file);
            const exists = item.exported === 'default'
              ? targetExports.hasDefault
              : targetExports.names.has(item.exported) || targetExports.hasDynamicStar;
            if (!exists) {
              onFail(file, `line ${line}: "${spec}" does not export "${item.exported}"`);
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
        markExport(localTarget, 'default', file);
        const targetExports = getModuleExports(localTarget, new Set(), root);
        if (!targetExports.hasDefault) {
          onFail(file, `line ${line}: "${spec}" does not have a default export`);
        }
      }
    }

    // Track dynamic `import(...)` calls in JS code (destructured, `.then(...)`, and namespace imports)
    const dynImportRe = /(?<![.\w$])import\s*\(\s*(['"])([^'"]*)\1\s*\)/g;
    for (const m of masked.matchAll(dynImportRe)) {
      const qStart = m.index + m[0].indexOf(m[1]);
      const qEnd = qStart + m[2].length + 1;
      const spec = src.slice(qStart + 1, qEnd);
      const target = resolveDynamicTarget(file, spec);
      if (!target) continue;
      recordDynamicImport(
        masked,
        m.index,
        m.index + m[0].length,
        target,
        (t, name) => markExport(t, name, file),
        (t) => markWildcard(t, file),
      );
    }

    // Track browser-evaluated `import('/src/...')` calls embedded in strings/templates (e.g. E2E tests)
    if (src.includes('/src/')) {
      const uncommented = stripJsComments(src);
      const browserImportRe = /(?<![.\w$])import\s*\(\s*(['"])(\/src\/[^'"]+)\1\s*\)/g;
      for (const m of uncommented.matchAll(browserImportRe)) {
        // Skip matches already handled in live JS code above
        if (masked[m.index] === 'i') continue;
        const target = resolveDynamicTarget(file, m[2]);
        if (!target) continue;
        recordDynamicImport(
          uncommented,
          m.index,
          m.index + m[0].length,
          target,
          (t, name) => markExport(t, name, file),
          (t) => markWildcard(t, file),
        );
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
          onFail(file, `line ${b.line}: unused named import "${b.local}" from "${b.spec}"`);
        }
      }
    }
  }

  // Flag unreferenced exports in src/*.js modules
  for (const file of files) {
    if (!file.startsWith(srcRoot) || !file.endsWith('.js') || !isContainedRegularFile(file, root)) continue;
    if (wildcardReferenced.has(file)) continue;
    const exports = getModuleExports(file, new Set(), root);
    const refs = referencedExports.get(file);
    for (const name of exports.names) {
      if (!refs || !refs.has(name)) {
        const line = exports.lines.get(name);
        onFail(file, `${line ? `line ${line}: ` : ''}unreferenced export "${name}"`);
      }
    }
    if (exports.hasDefault && (!refs || !refs.has('default'))) {
      const line = exports.lines.get('default');
      onFail(file, `${line ? `line ${line}: ` : ''}unreferenced default export`);
    }
  }

  return localErrors;
}

// 5. Service worker deploy cache marker check.
function checkServiceWorkerMarker() {
  const swPath = join(ROOT, 'sw.js');
  if (!isRegularFile(swPath)) {
    fail(swPath, 'sw.js does not exist or is not a regular file');
    return;
  }
  const swSrc = readFileSync(swPath, 'utf8');
  if (!swSrc.includes(SW_CACHE_MARKER)) {
    fail(swPath, `missing required deploy cache marker: ${SW_CACHE_MARKER}`);
  }
}

// 6. Static CSS validation: unmatched braces, unclosed comments, unclosed strings.
export function checkCssFile(file, { root = ROOT, report } = {}) {
  const localErrors = [];
  const onFail = report || ((f, msg) => localErrors.push(`${relative(root, f)}: ${msg}`));
  const absFile = resolve(root, file);
  if (!isContainedRegularFile(absFile, root)) {
    onFail(absFile, 'CSS file does not exist or is not a contained regular file');
    return localErrors;
  }
  const css = readFileSync(absFile, 'utf8');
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
        onFail(absFile, `line ${lineAt(css, start)}: unclosed CSS comment`);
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
        onFail(absFile, `line ${lineAt(css, start)}: unclosed CSS string`);
      }
      continue;
    }

    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth < 0) {
        onFail(absFile, `line ${lineAt(css, i)}: unexpected closing brace "}"`);
        depth = 0;
      }
    }
    i++;
  }

  if (depth > 0) {
    onFail(absFile, `unclosed CSS brace (${depth} unclosed "{")`);
  }
  return localErrors;
}

function checkCssFiles() {
  const cssFiles = [
    join(ROOT, 'styles.css'),
    ...walkFiles(join(ROOT, 'src'), /\.css$/).sort(),
  ];

  for (const file of cssFiles) {
    checkCssFile(file, { root: ROOT, report: fail });
  }
  return cssFiles.length;
}

// 7. Python syntax check via isolated `python3 -I -S -X pycache_prefix=... -m py_compile`.
export function checkPythonFiles(pyFilesOrOpts, maybeOpts) {
  const hasExplicitFiles = Array.isArray(pyFilesOrOpts);
  const opts = hasExplicitFiles ? (maybeOpts || {}) : (pyFilesOrOpts || {});
  const {
    root = ROOT,
    report,
    pycachePrefix,
    env = process.env,
    ci = Boolean(env.CI),
    pythonBin = 'python3',
  } = opts;
  const localErrors = [];
  const onFail = report || ((f, msg) => localErrors.push(`${relative(root, f)}: ${msg}`));
  const pyFiles = hasExplicitFiles ? pyFilesOrOpts : walkFiles(root, /\.py$/).sort();
  if (pyFiles.length === 0) return { count: 0, errors: localErrors };

  const ownedPycache = !pycachePrefix;
  const effectivePycache = pycachePrefix
    ? resolve(pycachePrefix)
    : mkdtempSync(join(tmpdir(), 'solistation-pycache-'));
  if (!ownedPycache) {
    mkdirSync(effectivePycache, { recursive: true });
  }

  try {
    for (const pyFile of pyFiles) {
      const absPyFile = resolve(root, pyFile);
      if (!isContainedRegularFile(absPyFile, root)) {
        onFail(absPyFile, 'Python file does not exist or is not a contained regular file');
        continue;
      }
      const res = spawnSync(
        pythonBin,
        ['-I', '-S', '-X', `pycache_prefix=${effectivePycache}`, '-m', 'py_compile', absPyFile],
        {
          cwd: effectivePycache,
          encoding: 'utf8',
          env,
        },
      );

      if (res.error) {
        if (res.error.code === 'ENOENT' && !ci) {
          console.warn('WARN: python3 not found; skipping Python syntax check outside CI');
          return { count: 0, errors: localErrors };
        }
        onFail(absPyFile, `python3 failed to run: ${res.error.message}`);
        return { count: pyFiles.length, errors: localErrors };
      }

      if (res.status !== 0) {
        const detail = (res.stderr || res.stdout || 'py_compile failed').trim();
        onFail(absPyFile, `Python syntax error:\n${detail}`);
      }
    }
    return { count: pyFiles.length, errors: localErrors };
  } finally {
    if (ownedPycache) {
      rmSync(effectivePycache, { recursive: true, force: true });
    }
  }
}

// 8. Shell hook and script syntax check via `sh -n`, plus POSIX executable mode check for .githooks/*.
export function checkShellFiles({
  root = ROOT,
  report,
  ci = Boolean(process.env.CI),
  shellBin = 'sh',
  platform = process.platform,
} = {}) {
  const localErrors = [];
  const onFail = report || ((file, msg) => localErrors.push(`${relative(root, file)}: ${msg}`));
  const shellFiles = discoverShellFiles(root);
  if (shellFiles.length === 0) return { count: 0, errors: localErrors };

  for (const shellFile of shellFiles) {
    if (!isContainedRegularFile(shellFile, root)) continue;
    const relPath = relative(root, shellFile).replace(/\\/g, '/');
    if (relPath.startsWith('.githooks/') && platform !== 'win32') {
      const st = lstatSync(shellFile);
      if ((st.mode & 0o111) === 0) {
        onFail(shellFile, 'git hook must be executable (expected POSIX execute permission)');
      }
    }
    const res = spawnSync(shellBin, ['-n', '--', shellFile], {
      encoding: 'utf8',
    });

    if (res.error) {
      if (res.error.code === 'ENOENT' && !ci) {
        console.warn(`WARN: ${shellBin} not found; skipping shell syntax check outside CI`);
        return { count: 0, errors: localErrors };
      }
      onFail(shellFile, `${shellBin} failed to run: ${res.error.message}`);
      return { count: shellFiles.length, errors: localErrors };
    }

    if (res.status !== 0) {
      const detail = (res.stderr || res.stdout || `${shellBin} -n failed`).trim();
      onFail(shellFile, `Shell syntax error:\n${detail}`);
    }
  }
  return { count: shellFiles.length, errors: localErrors };
}

// 9. Zero-dependency .editorconfig parser and validator.
export function parseEditorConfig(content) {
  const sections = [];
  let current = null;
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      current = { pattern: trimmed.slice(1, -1), rules: {} };
      sections.push(current);
      continue;
    }
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
    const value = trimmed.slice(eqIdx + 1).trim().toLowerCase();
    if (current) {
      current.rules[key] = value;
    }
  }
  return sections;
}

function editorConfigPatternToRegex(pattern) {
  let out = '^';
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '\\' && i + 1 < pattern.length) {
      out += escapeRegExp(pattern[i + 1]);
      i += 2;
      continue;
    }
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        out += '.*';
        i += 2;
      } else {
        out += '[^/]*';
        i++;
      }
      continue;
    }
    if (ch === '?') {
      out += '[^/]';
      i++;
      continue;
    }
    if (ch === '{') {
      const closeIdx = pattern.indexOf('}', i + 1);
      if (closeIdx !== -1) {
        const inner = pattern.slice(i + 1, closeIdx);
        const parts = inner.split(',').map((part) => escapeRegExp(part));
        out += `(?:${parts.join('|')})`;
        i = closeIdx + 1;
        continue;
      }
    }
    if (ch === '[') {
      const closeIdx = pattern.indexOf(']', i + 1);
      if (closeIdx !== -1) {
        let cls = pattern.slice(i + 1, closeIdx);
        if (cls.startsWith('!')) cls = '^' + cls.slice(1);
        out += `[${cls}]`;
        i = closeIdx + 1;
        continue;
      }
    }
    out += escapeRegExp(ch);
    i++;
  }
  out += '$';
  return new RegExp(out);
}

export function matchEditorConfigGlob(pattern, relPath) {
  const normalized = relPath.replace(/\\/g, '/');
  if (!pattern.includes('/')) {
    const base = normalized.slice(normalized.lastIndexOf('/') + 1);
    return editorConfigPatternToRegex(pattern).test(base);
  }
  const cleanPattern = pattern.startsWith('/') ? pattern.slice(1) : pattern;
  return editorConfigPatternToRegex(cleanPattern).test(normalized);
}

export function resolveEditorConfigRules(sections, relPath) {
  const resolved = {};
  for (const section of sections) {
    if (!matchEditorConfigGlob(section.pattern, relPath)) continue;
    for (const [key, value] of Object.entries(section.rules)) {
      if (value === 'unset') delete resolved[key];
      else resolved[key] = value;
    }
  }
  return resolved;
}

function isInSkipDir(relPath) {
  return relPath.replace(/\\/g, '/').split('/').some((part) => SKIP_DIRS.has(part));
}

const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });

export function validateEditorConfigBuffer(buf, relPath, sections, onViolation) {
  const normalized = relPath.replace(/\\/g, '/');
  const ext = extname(normalized).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) return false;
  if (buf.includes(0)) return false;

  const rules = resolveEditorConfigRules(sections, normalized);
  const maxViolationsPerRule = 10;

  let text;
  if (rules.charset === 'utf-8') {
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      onViolation('line 1: unexpected UTF-8 BOM (expected utf-8 without BOM)');
    }
    try {
      text = UTF8_FATAL_DECODER.decode(buf);
    } catch {
      onViolation('invalid UTF-8 encoding');
      return true;
    }
  } else {
    text = buf.toString('utf8');
  }

  if (rules.end_of_line === 'lf') {
    let eolErrors = 0;
    let lineNum = 1;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '\r') {
        const kind = text[i + 1] === '\n' ? 'CRLF' : 'CR';
        if (eolErrors < maxViolationsPerRule) {
          onViolation(`line ${lineNum}: ${kind} line ending (expected LF)`);
        }
        eolErrors++;
        if (kind === 'CRLF') i++;
        lineNum++;
      } else if (ch === '\n') {
        lineNum++;
      }
    }
  } else if (rules.end_of_line === 'crlf') {
    let eolErrors = 0;
    let lineNum = 1;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\n') {
        if (text[i - 1] !== '\r' && eolErrors < maxViolationsPerRule) {
          onViolation(`line ${lineNum}: LF line ending (expected CRLF)`);
          eolErrors++;
        }
        lineNum++;
      }
    }
  }

  const rawLines = text.split('\n');
  const hasTrailingNewline = text.endsWith('\n');
  const logicalLineCount = hasTrailingNewline ? rawLines.length - 1 : rawLines.length;

  if (rules.insert_final_newline === 'true' && text.length > 0 && !hasTrailingNewline) {
    onViolation(`line ${logicalLineCount}: missing final newline`);
  }

  if (rules.trim_trailing_whitespace === 'true') {
    let wsErrors = 0;
    for (let i = 0; i < logicalLineCount; i++) {
      const line = rawLines[i].endsWith('\r') ? rawLines[i].slice(0, -1) : rawLines[i];
      if (/[ \t]+$/.test(line)) {
        if (wsErrors < maxViolationsPerRule) {
          onViolation(`line ${i + 1}: trailing whitespace`);
        }
        wsErrors++;
      }
    }
  }

  if (rules.indent_style === 'space') {
    let indentErrors = 0;
    for (let i = 0; i < logicalLineCount; i++) {
      const line = rawLines[i].endsWith('\r') ? rawLines[i].slice(0, -1) : rawLines[i];
      if (/^ *\t/.test(line)) {
        if (indentErrors < maxViolationsPerRule) {
          onViolation(`line ${i + 1}: tab indentation (expected spaces)`);
        }
        indentErrors++;
      }
    }
  } else if (rules.indent_style === 'tab') {
    let indentErrors = 0;
    for (let i = 0; i < logicalLineCount; i++) {
      const line = rawLines[i].endsWith('\r') ? rawLines[i].slice(0, -1) : rawLines[i];
      if (/^\t* +/.test(line)) {
        if (indentErrors < maxViolationsPerRule) {
          onViolation(`line ${i + 1}: space indentation (expected tabs)`);
        }
        indentErrors++;
      }
    }
  }

  return true;
}

export function checkEditorConfig({ root = ROOT, report } = {}) {
  const localErrors = [];
  const onFail = report || ((file, msg) => localErrors.push(`${relative(root, file)}: ${msg}`));
  const configPath = join(root, '.editorconfig');
  if (!isRegularFile(configPath)) {
    let detail = 'missing .editorconfig';
    try {
      lstatSync(configPath);
      detail = '.editorconfig must be a regular file';
    } catch {
      // ENOENT
    }
    onFail(configPath, detail);
    return { count: 0, errors: localErrors };
  }

  const sections = parseEditorConfig(readFileSync(configPath, 'utf8'));
  const allFiles = walkFiles(root).sort();
  let checkedCount = 0;

  for (const file of allFiles) {
    const ext = extname(file).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) continue;
    if (!isContainedRegularFile(file, root)) continue;

    const buf = readFileSync(file);
    const relPath = relative(root, file).replace(/\\/g, '/');
    if (validateEditorConfigBuffer(buf, relPath, sections, (msg) => onFail(file, msg))) {
      checkedCount++;
    }
  }

  return { count: checkedCount, errors: localErrors };
}

// 10. Shared single-file dispatcher and staged-only pre-commit validator.
export async function validateFiles(
  files,
  {
    root = ROOT,
    report,
    pycachePrefix,
    env = process.env,
    pythonBin = 'python3',
  } = {},
) {
  const localErrors = [];
  const onFail = report || ((f, msg) => localErrors.push(`${relative(root, f)}: ${msg}`));

  const jsList = [];
  const jsonList = [];
  const cssList = [];
  const pyList = [];

  for (const file of files) {
    const lower = file.toLowerCase();
    if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
      jsList.push(file);
    } else if (lower.endsWith('.json') || lower.endsWith('.webmanifest')) {
      jsonList.push(file);
    } else if (lower.endsWith('.css')) {
      cssList.push(file);
    } else if (lower.endsWith('.py')) {
      pyList.push(file);
    }
  }

  if (jsList.length > 0) {
    await checkJsSyntax(jsList, { root, report: onFail });
  }
  for (const file of jsonList) {
    checkJsonFile(file, { root, report: onFail });
  }
  for (const file of cssList) {
    checkCssFile(file, { root, report: onFail });
  }
  if (pyList.length > 0) {
    checkPythonFiles(pyList, { root, report: onFail, pycachePrefix, env, pythonBin });
  }

  return localErrors;
}

export const STAGED_VALIDATOR_PROTOCOL = 'SOLISTATION_STAGED_VALIDATOR_V1';
const REGULAR_FILE_MODES = new Set(['100644', '100755']);

function isCodeSyntaxFile(relPath) {
  const lower = relPath.toLowerCase();
  return (
    lower.endsWith('.js') ||
    lower.endsWith('.mjs') ||
    lower.endsWith('.cjs') ||
    lower.endsWith('.json') ||
    lower.endsWith('.webmanifest') ||
    lower.endsWith('.css') ||
    lower.endsWith('.py')
  );
}

function splitNulBuffer(buf) {
  const out = [];
  let start = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0) {
      if (i > start) out.push(buf.subarray(start, i).toString('utf8'));
      start = i + 1;
    }
  }
  if (start < buf.length) out.push(buf.subarray(start).toString('utf8'));
  return out;
}

function resolveInside(baseDir, relPath) {
  const target = resolve(baseDir, relPath);
  const relPathFromBase = relative(baseDir, target);
  if (!relPathFromBase || relPathFromBase.startsWith('..') || isAbsolute(relPathFromBase)) {
    return null;
  }
  return target;
}

export async function checkStagedFiles({
  cwd = process.cwd(),
  env = process.env,
  pythonBin = 'python3',
  shBin = 'sh',
  platform = process.platform,
  blobMaxBuffer = 64 * 1024 * 1024,
} = {}) {
  const localErrors = [];

  const topRes = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd,
    encoding: 'utf8',
    env,
  });
  if (topRes.error || topRes.status !== 0) {
    const detail = topRes.error
      ? topRes.error.message
      : (topRes.stderr || 'git rev-parse --show-toplevel failed').trim();
    return [`git: ${detail}`];
  }
  const repoRoot = topRes.stdout.trim();

  const diffRes = spawnSync(
    'git',
    ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRTU'],
    {
      cwd: repoRoot,
      env,
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (diffRes.error || diffRes.status !== 0) {
    const detail = diffRes.error
      ? diffRes.error.message
      : (diffRes.stderr?.toString('utf8') || 'git diff --cached failed').trim();
    return [`git: ${detail}`];
  }

  const stagedPaths = [];
  const stagedPathSet = new Set();
  for (const p of splitNulBuffer(diffRes.stdout)) {
    if (!stagedPathSet.has(p)) {
      stagedPathSet.add(p);
      stagedPaths.push(p);
    }
  }
  if (stagedPaths.length === 0) return localErrors;

  const lsRes = spawnSync('git', ['ls-files', '-s', '-z'], {
    cwd: repoRoot,
    env,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (lsRes.error || lsRes.status !== 0) {
    const detail = lsRes.error
      ? lsRes.error.message
      : (lsRes.stderr?.toString('utf8') || 'git ls-files -s failed').trim();
    return [`git: ${detail}`];
  }

  const indexMap = new Map();
  for (const record of splitNulBuffer(lsRes.stdout)) {
    const tabIdx = record.indexOf('\t');
    if (tabIdx === -1) continue;
    const meta = record.slice(0, tabIdx).split(' ');
    if (meta.length < 3) continue;
    const [mode, oid, stage] = meta;
    const entryPath = record.slice(tabIdx + 1);
    let list = indexMap.get(entryPath);
    if (!list) {
      list = [];
      indexMap.set(entryPath, list);
    }
    list.push({ mode, oid, stage });
  }

  const readBlob = (oid) => {
    const catRes = spawnSync('git', ['cat-file', 'blob', oid], {
      cwd: repoRoot,
      env,
      maxBuffer: blobMaxBuffer,
    });
    if (catRes.error || catRes.status !== 0) {
      const detail = catRes.error
        ? catRes.error.message
        : (catRes.stderr?.toString('utf8') || `git cat-file blob ${oid} failed`).trim();
      return { ok: false, data: null, error: detail };
    }
    return { ok: true, data: catRes.stdout, error: '' };
  };

  const stagedDir = mkdtempSync(join(tmpdir(), 'solistation-staged-'));
  try {
    // Preserve index package.json for Node ESM/CJS resolution when not already staged.
    // If package.json is present in the index with an invalid mode, unmerged state, or
    // unreadable blob, fail closed rather than silently dropping ESM context.
    if (!stagedPathSet.has('package.json')) {
      const pkgEntries = indexMap.get('package.json');
      if (pkgEntries && pkgEntries.length > 0) {
        if (pkgEntries.length !== 1 || pkgEntries[0].stage !== '0') {
          localErrors.push('package.json: unmerged index entry (resolve conflicts before committing)');
          return localErrors;
        }
        const { mode, oid } = pkgEntries[0];
        if (!REGULAR_FILE_MODES.has(mode)) {
          localErrors.push(`package.json: unsupported index mode ${mode} (expected regular file 100644 or 100755)`);
          return localErrors;
        }
        const blob = readBlob(oid);
        if (!blob.ok) {
          localErrors.push(`package.json: failed to read index blob ${oid}: ${blob.error}`);
          return localErrors;
        }
        writeFileSync(join(stagedDir, 'package.json'), blob.data);
      }
    }

    // Load .editorconfig from the git index so staged .editorconfig updates apply immediately.
    // Fail closed if .editorconfig is missing, unmerged, non-regular, or unreadable.
    const ecEntries = indexMap.get('.editorconfig');
    if (!ecEntries || ecEntries.length === 0) {
      localErrors.push('.editorconfig: missing from git index');
      return localErrors;
    }
    if (ecEntries.length !== 1 || ecEntries[0].stage !== '0') {
      localErrors.push('.editorconfig: unmerged index entry (resolve conflicts before committing)');
      return localErrors;
    }
    if (!REGULAR_FILE_MODES.has(ecEntries[0].mode)) {
      localErrors.push(
        `.editorconfig: unsupported index mode ${ecEntries[0].mode} (expected regular file 100644 or 100755)`,
      );
      return localErrors;
    }
    const ecBlob = readBlob(ecEntries[0].oid);
    if (!ecBlob.ok) {
      localErrors.push(`.editorconfig: failed to read index blob ${ecEntries[0].oid}: ${ecBlob.error}`);
      return localErrors;
    }
    const editorConfigSections = parseEditorConfig(ecBlob.data.toString('utf8'));

    const targetsToValidate = [];

    for (const relPath of stagedPaths) {
      const entries = indexMap.get(relPath);
      if (!entries || entries.length === 0) {
        localErrors.push(`${relPath}: missing from git index`);
        continue;
      }
      if (entries.length !== 1 || entries[0].stage !== '0') {
        localErrors.push(`${relPath}: unmerged index entry (resolve conflicts before committing)`);
        continue;
      }
      const { mode, oid } = entries[0];
      if (!REGULAR_FILE_MODES.has(mode)) {
        localErrors.push(`${relPath}: unsupported index mode ${mode} (expected regular file 100644 or 100755)`);
        continue;
      }

      const target = resolveInside(stagedDir, relPath);
      if (!target) {
        localErrors.push(`${relPath}: unsafe staged path`);
        continue;
      }

      const isHook = relPath.startsWith('.githooks/');
      if (isHook && platform !== 'win32' && mode !== '100755') {
        localErrors.push(`${relPath}: git hook must be executable (index mode ${mode}, expected 100755)`);
      }

      const skippedDir = isInSkipDir(relPath);
      const isBinaryExt = BINARY_EXTENSIONS.has(extname(relPath.replace(/\\/g, '/')).toLowerCase());
      const needsEditorConfig = !skippedDir && !isBinaryExt;
      const isShellScript = isHook || (!skippedDir && relPath.toLowerCase().endsWith('.sh'));
      const needsCodeSyntax = !isShellScript && isCodeSyntaxFile(relPath);

      if (!needsEditorConfig && !isShellScript && !needsCodeSyntax) {
        continue;
      }

      const blob = readBlob(oid);
      if (!blob.ok) {
        localErrors.push(`${relPath}: failed to read index blob ${oid}: ${blob.error}`);
        continue;
      }

      if (needsEditorConfig) {
        validateEditorConfigBuffer(blob.data, relPath, editorConfigSections, (msg) => {
          localErrors.push(`${relPath}: ${msg}`);
        });
      }

      if (isShellScript) {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, blob.data);
        const shRes = spawnSync(shBin, ['-n', '--', target], {
          encoding: 'utf8',
          env,
        });
        if (shRes.error || shRes.status !== 0) {
          const detail = shRes.error
            ? shRes.error.message
            : (shRes.stderr || shRes.stdout || '').trim();
          localErrors.push(`${relPath}: shell syntax check failed${detail ? `\n${detail}` : ''}`);
        }
      } else if (needsCodeSyntax) {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, blob.data);
        targetsToValidate.push(target);
      }
    }

    if (targetsToValidate.length > 0) {
      const report = (file, msg) => localErrors.push(`${relative(stagedDir, file)}: ${msg}`);
      await validateFiles(targetsToValidate, {
        root: stagedDir,
        report,
        env,
        pythonBin,
      });
    }

    return localErrors;
  } finally {
    rmSync(stagedDir, { recursive: true, force: true });
  }
}

async function runFilesMode(args) {
  const rootDir = args[0];
  if (!rootDir) {
    console.error('Usage: node scripts/check.mjs --files <rootDir> [--] <file...>');
    process.exit(2);
  }
  const resolvedRoot = resolve(rootDir);
  let rest = args.slice(1);
  if (rest[0] === '--') rest = rest.slice(1);
  const absFiles = rest.map((f) => resolve(resolvedRoot, f));
  const localErrors = [];
  const report = (file, msg) => localErrors.push(`${relative(resolvedRoot, file)}: ${msg}`);
  await validateFiles(absFiles, {
    root: resolvedRoot,
    report,
  });
  if (localErrors.length > 0) {
    for (const err of localErrors) console.error(`FAIL ${err}`);
    process.exit(1);
  }
}

async function runStagedMode() {
  const localErrors = await checkStagedFiles();
  if (localErrors.length > 0) {
    for (const err of localErrors) console.error(`FAIL ${err}`);
    process.exit(1);
  }
}

// Execute all checks when invoked as a CLI script
async function main() {
  const { jsFiles } = discoverJsFiles(ROOT);
  const { failed: syntaxFailed } = await checkJsSyntax(jsFiles, { root: ROOT, report: fail });
  const { importMap } = checkIndexHtmlAndImportMap({ root: ROOT, report: fail });
  const { count: jsonCount } = checkJsonAndManifest({ root: ROOT, report: fail });
  checkEsModules(jsFiles, importMap, { root: ROOT, report: fail });
  checkServiceWorkerMarker();
  const cssCount = checkCssFiles();
  const { count: pyCount } = checkPythonFiles({ root: ROOT, report: fail });
  const { count: shellCount } = checkShellFiles({ root: ROOT, report: fail });
  const { count: editorConfigCount } = checkEditorConfig({ root: ROOT, report: fail });

  if (errors.length > 0) {
    for (const err of errors) console.error(`FAIL ${err}`);
    console.error(`Static check failed with ${errors.length} error(s)`);
    process.exit(1);
  }

  console.log(
    `${jsFiles.length - syntaxFailed}/${jsFiles.length} JS/MJS/CJS files, `
    + `${jsonCount} JSON files, ${cssCount} CSS files, ${pyCount} Python files, `
    + `${shellCount} shell scripts, ${editorConfigCount} EditorConfig-checked files, `
    + `HTML/manifest assets, and sw.js deploy marker passed static checks`,
  );
}

// Keep inline instead of importing ./cli.mjs: .githooks/pre-commit extracts
// scripts/check.mjs alone into a temporary directory without sibling files.
const isMainEntry = (argv1, metaUrl) => {
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  try {
    return realpathSync(argv1) === realpathSync(selfPath);
  } catch {
    return resolve(argv1) === selfPath;
  }
};
const isMain = isMainEntry(process.argv[1], import.meta.url);
if (isMain) {
  if (process.argv[2] === '--files') {
    await runFilesMode(process.argv.slice(3));
  } else if (process.argv[2] === '--staged') {
    await runStagedMode();
  } else {
    await main();
  }
}
