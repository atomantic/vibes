#!/usr/bin/env node
// Zero-dependency static checker:
// - Dynamic root + recursive `node --check` syntax check across root, src/, test/, scripts/ (.js/.mjs/.cjs)
// - ES module import resolution, import-map validation, named export verification,
//   unused named import detection, and unreferenced src/*.js export detection
// - Service worker deploy cache marker check (`const CACHE = 'vibes-dev';`)
// - Dynamic root JSON/webmanifest validation and manifest local asset path validation
// - Local asset path validation in index.html
// - Static CSS validation (unmatched braces, unclosed comments/strings)
// - Python syntax validation (`python3 -m py_compile`) across the repository
// - Shell hook and script syntax validation (`sh -n`) for .githooks/* and *.sh,
//   plus POSIX executable mode enforcement for .githooks/*
// - Zero-dependency YAML and GitHub Actions workflow validation (.github/**/*.yml/.yaml)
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
import { dirname, extname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');
const SKIP_DIRS = new Set(['vendor', 'node_modules', '.git', '_site', '__pycache__']);
export const REQUIRED_JSON_FILES = ['package.json', 'manifest.webmanifest', '.quality.json'];
const REQUIRED_CORE_FILES = new Set([
  ...REQUIRED_JSON_FILES,
  'index.html',
  'sw.js',
  '.editorconfig',
  'scripts/check.mjs',
  '.githooks/pre-commit',
  '.githooks/pre-push',
]);
const BINARY_EXTENSIONS = new Set([
  '.glb', '.mp4', '.webm', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.ico',
  '.avif', '.bmp', '.mp3', '.ogg', '.wav', '.woff', '.woff2', '.ttf', '.otf',
  '.zip', '.gz', '.tar', '.pdf', '.bin', '.wasm', '.pyc',
]);
const SW_CACHE_MARKER = "const CACHE = 'vibes-dev';";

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

export function discoverYamlFiles(root = ROOT) {
  const githubDir = join(root, '.github');
  if (!isRealDirectory(githubDir)) return [];
  return walkFiles(githubDir, /\.(yml|yaml)$/i).sort();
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

function validateIndexHtmlContent(
  html,
  { checkLocalPath, onFail, missingTargetSuffix = 'does not exist on disk' },
) {
  const importMap = {};

  const mapMatch = html.match(/<script\s+type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!mapMatch) {
    onFail('missing <script type="importmap">');
  } else {
    try {
      const parsed = JSON.parse(mapMatch[1]);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        onFail('importmap JSON must be an object');
      } else if (!parsed.imports || typeof parsed.imports !== 'object' || Array.isArray(parsed.imports)) {
        onFail('importmap JSON is missing a valid "imports" object');
      } else {
        for (const [spec, target] of Object.entries(parsed.imports)) {
          importMap[spec] = target;
          if (typeof target === 'string' && !/^(https?:|\/\/|data:)/i.test(target)) {
            if (!checkLocalPath(target)) {
              onFail(`importmap target "${spec}" -> "${target}" ${missingTargetSuffix}`);
            }
          }
        }
      }
    } catch (err) {
      onFail(`invalid importmap JSON: ${err.message}`);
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
      if (!checkLocalPath(ref)) {
        onFail(`referenced local asset "${ref}" ${missingTargetSuffix}`);
      }
    }
  }

  return importMap;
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
  const importMap = validateIndexHtmlContent(html, {
    checkLocalPath: (ref) => {
      const clean = ref.split(/[?#]/)[0];
      const resolved = resolve(root, clean);
      return existsSync(resolved);
    },
    onFail: (msg) => onFail(htmlPath, msg),
  });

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

const MATCHING_CLOSE = { '(': ')', '[': ']', '{': '}' };
const MATCHING_OPEN = { ')': '(', ']': '[', '}': '{' };

function isEscapedAt(code, idx) {
  let backslashes = 0;
  for (let k = idx - 1; k >= 0 && code[k] === '\\'; k--) backslashes++;
  return (backslashes & 1) === 1;
}

function findMatchingBracket(code, startIdx, dir, isMasked) {
  const startCh = code[startIdx];
  const stack = [startCh];
  const n = code.length;
  for (let i = startIdx + dir; i >= 0 && i < n; i += dir) {
    const ch = code[i];
    if (!isMasked && (ch === "'" || ch === '"')) {
      const quote = ch;
      if (dir === 1) {
        i++;
        while (i < n && code[i] !== quote) {
          if (code[i] === '\\' && i + 1 < n) i += 2;
          else i++;
        }
      } else {
        i--;
        while (i >= 0 && (code[i] !== quote || isEscapedAt(code, i))) i--;
      }
      continue;
    }
    if (!isMasked && (ch === '`' || ch === '/')) return -1;
    if (dir === 1) {
      if (ch === '(' || ch === '[' || ch === '{') {
        stack.push(ch);
      } else if (ch === ')' || ch === ']' || ch === '}') {
        if (MATCHING_CLOSE[stack[stack.length - 1]] !== ch) return -1;
        stack.pop();
        if (stack.length === 0) return i;
      }
    } else {
      if (ch === ')' || ch === ']' || ch === '}') {
        stack.push(ch);
      } else if (ch === '(' || ch === '[' || ch === '{') {
        if (MATCHING_OPEN[stack[stack.length - 1]] !== ch) return -1;
        stack.pop();
        if (stack.length === 0) return i;
      }
    }
  }
  return -1;
}

function splitTopLevelElements(code, startIdx, endIdx, isMasked) {
  const elements = [];
  const stack = [];
  let elemStart = startIdx;
  for (let i = startIdx; i < endIdx; i++) {
    const ch = code[i];
    if (!isMasked && (ch === "'" || ch === '"')) {
      const quote = ch;
      i++;
      while (i < endIdx && code[i] !== quote) {
        if (code[i] === '\\' && i + 1 < endIdx) i += 2;
        else i++;
      }
      continue;
    }
    if (!isMasked && (ch === '`' || ch === '/')) return null;
    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push(ch);
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (stack.length === 0 || MATCHING_CLOSE[stack[stack.length - 1]] !== ch) return null;
      stack.pop();
    } else if (ch === ',' && stack.length === 0) {
      elements.push({ text: code.slice(elemStart, i), start: elemStart, end: i });
      elemStart = i + 1;
    }
  }
  if (stack.length !== 0) return null;
  const tail = code.slice(elemStart, endIdx);
  if (tail.trim() !== '' || elements.length === 0) {
    elements.push({ text: tail, start: elemStart, end: endIdx });
  }
  return elements;
}

function recordDestructuredSlot(slotText, target, markExport, markWildcard) {
  const trimmed = slotText.trim();
  const objMatch = trimmed.match(/^\{([^{}]*)\}$/);
  if (!objMatch) {
    markWildcard(target);
    return;
  }
  const { names, hasDynamic } = parseDestructuredProps(objMatch[1]);
  if (hasDynamic || names.length === 0) markWildcard(target);
  else for (const name of names) markExport(target, name);
}

function tryRecordPromiseAllImport(code, matchStart, matchEnd, target, markExport, markWildcard, isMasked) {
  // Quick check: import(...) must be a direct element of an array literal (bounded by `[` or `,` and `,` or `]`).
  let left = matchStart - 1;
  while (left >= 0 && /\s/.test(code[left])) left--;
  if (left < 0 || (code[left] !== '[' && code[left] !== ',')) return false;

  let right = matchEnd;
  while (right < code.length && /\s/.test(code[right])) right++;
  if (right >= code.length || (code[right] !== ',' && code[right] !== ']')) return false;

  // Scan backwards to find the enclosing `[` at depth 0.
  const stack = [];
  let arrayOpenIdx = -1;
  for (let i = matchStart - 1; i >= 0; i--) {
    const ch = code[i];
    if (!isMasked && (ch === "'" || ch === '"')) {
      const quote = ch;
      i--;
      while (i >= 0 && (code[i] !== quote || isEscapedAt(code, i))) i--;
      continue;
    }
    if (!isMasked && (ch === '`' || ch === '/')) return false;
    if (ch === ')' || ch === ']' || ch === '}') {
      stack.push(ch);
    } else if (ch === '(' || ch === '[' || ch === '{') {
      if (stack.length === 0) {
        if (ch === '[') arrayOpenIdx = i;
        break;
      }
      if (MATCHING_OPEN[stack[stack.length - 1]] !== ch) return false;
      stack.pop();
    } else if (ch === ';' && stack.length === 0) {
      return false;
    }
  }
  if (arrayOpenIdx === -1) return false;

  const beforeArray = code.slice(0, arrayOpenIdx);
  const promiseAllMatch = beforeArray.match(/(?<![.\w$])Promise\s*\.\s*all\s*\(\s*$/);
  if (!promiseAllMatch) return false;
  const promiseAllStart = beforeArray.length - promiseAllMatch[0].length;

  const arrayCloseIdx = findMatchingBracket(code, arrayOpenIdx, 1, isMasked);
  if (arrayCloseIdx === -1) {
    markWildcard(target);
    return true;
  }

  let callCloseIdx = arrayCloseIdx + 1;
  while (callCloseIdx < code.length && /\s/.test(code[callCloseIdx])) callCloseIdx++;
  if (code[callCloseIdx] === ',') {
    callCloseIdx++;
    while (callCloseIdx < code.length && /\s/.test(code[callCloseIdx])) callCloseIdx++;
  }
  if (code[callCloseIdx] !== ')') {
    markWildcard(target);
    return true;
  }

  const arrayElems = splitTopLevelElements(code, arrayOpenIdx + 1, arrayCloseIdx, isMasked);
  if (!arrayElems) {
    markWildcard(target);
    return true;
  }

  let elemIdx = -1;
  for (let i = 0; i < arrayElems.length; i++) {
    const el = arrayElems[i];
    if (matchStart >= el.start && matchEnd <= el.end) {
      if (code.slice(el.start, matchStart).trim() !== '' || code.slice(matchEnd, el.end).trim() !== '') {
        markWildcard(target);
        return true;
      }
      elemIdx = i;
      break;
    }
    if (el.text.trim().startsWith('...')) {
      markWildcard(target);
      return true;
    }
  }
  if (elemIdx === -1) {
    markWildcard(target);
    return true;
  }

  let destrOpenIdx = -1;
  let destrCloseIdx = -1;
  const afterCall = code.slice(callCloseIdx + 1);
  const hasCallChainedAccess = /^\s*(?:\??\.|\[)/.test(afterCall);

  const thenArrayMatch = afterCall.match(/^\s*\.then\s*\(\s*(?:async\s*)?(?:\(\s*\[|function\s*\(\s*\[)/);
  if (thenArrayMatch) {
    destrOpenIdx = callCloseIdx + 1 + thenArrayMatch[0].length - 1;
    destrCloseIdx = findMatchingBracket(code, destrOpenIdx, 1, isMasked);
    if (destrCloseIdx === -1) {
      markWildcard(target);
      return true;
    }
    const afterDestr = code.slice(destrCloseIdx + 1);
    if (!/^\s*\)\s*(?:=>|\{)/.test(afterDestr)) {
      markWildcard(target);
      return true;
    }
  } else if (!hasCallChainedAccess) {
    const beforeCall = code.slice(0, promiseAllStart);
    const awaitAssignMatch = beforeCall.match(/=\s*await\s+$/);
    if (awaitAssignMatch) {
      const eqIdx = promiseAllStart - awaitAssignMatch[0].length;
      let prevIdx = eqIdx - 1;
      while (prevIdx >= 0 && /\s/.test(code[prevIdx])) prevIdx--;
      if (prevIdx >= 0 && code[prevIdx] === ']') {
        destrCloseIdx = prevIdx;
        destrOpenIdx = findMatchingBracket(code, destrCloseIdx, -1, isMasked);
      }
    }
  }

  if (destrOpenIdx === -1 || destrCloseIdx === -1) {
    markWildcard(target);
    return true;
  }

  const destrElems = splitTopLevelElements(code, destrOpenIdx + 1, destrCloseIdx, isMasked);
  if (!destrElems || elemIdx >= destrElems.length) {
    markWildcard(target);
    return true;
  }
  for (let i = 0; i <= elemIdx; i++) {
    if (destrElems[i].text.trim().startsWith('...')) {
      markWildcard(target);
      return true;
    }
  }

  recordDestructuredSlot(destrElems[elemIdx].text, target, markExport, markWildcard);
  return true;
}

function classifyBlockHeader(code, openBraceIdx, isMasked) {
  let prevIdx = openBraceIdx - 1;
  while (prevIdx >= 0 && /\s/.test(code[prevIdx])) prevIdx--;
  if (prevIdx < 0) return 'block';

  // Arrow function block body: `=> {`
  if (code[prevIdx] === '>' && prevIdx > 0 && code[prevIdx - 1] === '=') {
    return 'function';
  }

  // Parenthesized header: `(...) {`
  if (code[prevIdx] === ')') {
    const openParenIdx = findMatchingBracket(code, prevIdx, -1, isMasked);
    if (openParenIdx === -1) return 'ambiguous';
    const beforeParen = code.slice(Math.max(0, openParenIdx - 64), openParenIdx);
    if (/(?:^|[^.\w$])(?:if|while|with|switch|catch|for(?:\s+await)?)\s*$/.test(beforeParen)) {
      return 'block';
    }
    if (/(?:^|[^.\w$])function(?:\s*\*)?(?:\s+[A-Za-z_$][\w$]*)?\s*$/.test(beforeParen)) {
      return 'function';
    }
    if (
      /(?:^|[^.\w$])(?:async|get|set)\s+(?:\*\s*)?(?:[A-Za-z_$][\w$]*|['"][^'"]*['"]|\d+)\s*$/.test(beforeParen)
      || /(?:^|[;{}\n,])\s*\*\s*(?:[A-Za-z_$][\w$]*|['"][^'"]*['"]|\d+)\s*$/.test(beforeParen)
    ) {
      return 'function';
    }
    const hasNewline = /[\r\n]/.test(code.slice(prevIdx + 1, openBraceIdx));
    if (
      !hasNewline
      && /(?:^|[;{}\n,])\s*(?:(?:async|get|set)\s+)?(?:\*\s*)?(?:[A-Za-z_$][\w$]*|\]|['"][^'"]*['"]|\d+)\s*$/.test(beforeParen)
    ) {
      return 'function';
    }
    return 'ambiguous';
  }

  const beforeBrace = code.slice(Math.max(0, openBraceIdx - 32), openBraceIdx);
  if (/(?:^|[^.\w$])static\s*$/.test(beforeBrace)) return 'function';
  if (
    /(?:^|[^.\w$])(?:try|else|do|finally|catch)\s*$/.test(beforeBrace)
    || /(?:^|[;{}\n:])\s*$/.test(beforeBrace)
  ) {
    return 'block';
  }
  return 'ambiguous';
}

function findEnclosingScopeBounds(code, fromIdx, declKind, isMasked) {
  const n = code.length;
  const stack = [];
  for (let i = fromIdx; i < n; i++) {
    const ch = code[i];
    if (!isMasked && (ch === "'" || ch === '"')) {
      const quote = ch;
      i++;
      while (i < n && code[i] !== quote) {
        if (code[i] === '\\' && i + 1 < n) i += 2;
        else i++;
      }
      continue;
    }
    if (!isMasked && (ch === '`' || ch === '/')) return null;
    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push(ch);
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (stack.length === 0) {
        if (ch !== '}') return null;
        const openBraceIdx = findMatchingBracket(code, i, -1, isMasked);
        if (openBraceIdx === -1) return null;
        if (declKind !== 'var') return { start: openBraceIdx + 1, end: i };
        const headerKind = classifyBlockHeader(code, openBraceIdx, isMasked);
        if (headerKind === 'function') return { start: openBraceIdx + 1, end: i };
        if (headerKind === 'ambiguous') return null;
        continue;
      }
      if (MATCHING_CLOSE[stack[stack.length - 1]] !== ch) return null;
      stack.pop();
    }
  }
  return { start: 0, end: n };
}

function tryRecordVariableBoundImport(code, matchStart, matchEnd, target, markExport, markWildcard, isMasked) {
  const before = code.slice(Math.max(0, matchStart - 200), matchStart);
  const varMatch = before.match(/((?:^|[;{}\n])\s*)(const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*await\s+$/);
  if (!varMatch) return false;

  const after = code.slice(matchEnd);
  if (!/^\s*(?:[;\n}]|$)/.test(after)) {
    markWildcard(target);
    return true;
  }

  const declKind = varMatch[2];
  const ident = varMatch[3];
  const declStart = matchStart - varMatch[0].length + varMatch[1].length;
  const scope = findEnclosingScopeBounds(code, matchEnd, declKind, isMasked);
  if (!scope) {
    markWildcard(target);
    return true;
  }

  const scopeSlices = [
    code.slice(scope.start, declStart),
    code.slice(matchEnd, scope.end),
  ];
  const refRe = new RegExp(`(?<!(?<!\\.\\.)\\.|[\\w$])${escapeRegExp(ident)}(?![\\w$])`, 'g');
  const props = [];
  let allResolved = true;
  let matchCount = 0;

  for (const scopeBody of scopeSlices) {
    for (const pm of scopeBody.matchAll(refRe)) {
      const beforeRef = scopeBody.slice(0, pm.index);
      if (/(?<!\.\.)\.\s*$/.test(beforeRef)) continue;

      matchCount++;
      const afterRef = scopeBody.slice(pm.index + ident.length);

      // 1. Dot or optional-chaining property access: `ident.prop` or `ident?.prop`
      const dotMatch = afterRef.match(/^\s*\??\.\s*([A-Za-z_$][\w$]*)/);
      if (dotMatch) {
        props.push(dotMatch[1]);
        continue;
      }

      // 2. Object destructuring declaration: `const|let|var { ... } = ident`
      const declDestrMatch = beforeRef.match(/(?:^|[;{}\n])\s*(?:export\s+)?(?:const|let|var)\s+\{([^{}]*)\}\s*=\s*$/);
      if (declDestrMatch && /^\s*(?:[;\n}]|$)/.test(afterRef)) {
        const { names, hasDynamic } = parseDestructuredProps(declDestrMatch[1]);
        if (hasDynamic || names.length === 0) {
          allResolved = false;
          break;
        }
        props.push(...names);
        continue;
      }

      // 3. Parenthesized object destructuring assignment: `({ ... } = ident)`
      const assignDestrMatch = beforeRef.match(/(?:^|[;{}\n])\s*\(\s*\{([^{}]*)\}\s*=\s*$/);
      if (assignDestrMatch && /^\s*\)\s*(?:[;\n}]|$)/.test(afterRef)) {
        const { names, hasDynamic } = parseDestructuredProps(assignDestrMatch[1]);
        if (hasDynamic || names.length === 0) {
          allResolved = false;
          break;
        }
        props.push(...names);
        continue;
      }

      // Any other use (reassignment, argument, return, spread, bracket access, shadowing) escapes conservatively.
      allResolved = false;
      break;
    }
    if (!allResolved) break;
  }

  if (matchCount > 0 && allResolved) {
    for (const p of props) markExport(target, p);
  } else {
    markWildcard(target);
  }
  return true;
}

function recordDynamicImport(code, matchStart, matchEnd, target, markExport, markWildcard, isMasked = false) {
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

  let thenAfter = after;
  if (!hasChainedAccess && /\.then\s*\(\s*(?:async\s*)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>\s*$/.test(before)) {
    const passThrough = after.match(/^\s*\)\s*(?=\.then\s*\()/);
    if (passThrough) thenAfter = after.slice(passThrough[0].length);
  }

  const thenDestr = thenAfter.match(/^\s*\.then\s*\(\s*(?:async\s*)?\(\s*\{([^{}]*)\}\s*\)\s*=>/);
  if (thenDestr) {
    const { names, hasDynamic } = parseDestructuredProps(thenDestr[1]);
    if (hasDynamic || names.length === 0) markWildcard(target);
    else for (const name of names) markExport(target, name);
    return;
  }

  const thenParam = thenAfter.match(/^\s*\.then\s*\(\s*(?:async\s*)?(?:\(\s*([A-Za-z_$][\w$]*)\s*\)|([A-Za-z_$][\w$]*))\s*=>/);
  if (thenParam) {
    const param = thenParam[1] || thenParam[2];
    const openIdx = thenAfter.indexOf('(');
    let depth = 0;
    let braceDepth = 0;
    let bracketDepth = 0;
    let endIdx = -1;
    for (let i = openIdx; i < thenAfter.length; i++) {
      const ch = thenAfter[i];
      if (ch === "'" || ch === '"') {
        const quote = ch;
        i++;
        while (i < thenAfter.length && thenAfter[i] !== quote) {
          if (thenAfter[i] === '\\' && i + 1 < thenAfter.length) i += 2;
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
    const body = thenAfter.slice(thenParam[0].length, endIdx);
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

  if (!hasChainedAccess) {
    if (tryRecordPromiseAllImport(code, matchStart, matchEnd, target, markExport, markWildcard, isMasked)) return;
    if (tryRecordVariableBoundImport(code, matchStart, matchEnd, target, markExport, markWildcard, isMasked)) return;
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
        true,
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
          false,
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

// 8. Shell hook and script syntax check via `sh -n` (or `bash -n` for bash shebangs), plus POSIX executable mode check for .githooks/*.
const BASH_SHEBANG_RE = /^#!\s*(?:\/usr\/bin\/env\s+(?:-S\s+)?bash\b|\/\S*\/bash\b)/;

export function checkShellFiles({
  root = ROOT,
  report,
  ci = Boolean(process.env.CI),
  shellBin = 'sh',
  bashBin = 'bash',
  platform = process.platform,
} = {}) {
  const localErrors = [];
  const onFail = report || ((file, msg) => localErrors.push(`${relative(root, file)}: ${msg}`));
  const shellFiles = discoverShellFiles(root);
  if (shellFiles.length === 0) return { count: 0, errors: localErrors };

  const missingBins = new Set();
  for (const shellFile of shellFiles) {
    if (!isContainedRegularFile(shellFile, root)) continue;
    const relPath = relative(root, shellFile).replace(/\\/g, '/');
    if (relPath.startsWith('.githooks/') && platform !== 'win32') {
      const st = lstatSync(shellFile);
      if ((st.mode & 0o111) === 0) {
        onFail(shellFile, 'git hook must be executable (expected POSIX execute permission)');
      }
    }
    const src = readFileSync(shellFile, 'utf8');
    const bin = BASH_SHEBANG_RE.test(src) ? bashBin : shellBin;
    if (missingBins.has(bin)) continue;

    const res = spawnSync(bin, ['-n', '--', shellFile], {
      encoding: 'utf8',
    });

    if (res.error) {
      if (res.error.code === 'ENOENT' && !ci) {
        missingBins.add(bin);
        console.warn(`WARN: ${bin} not found; skipping shell syntax check outside CI`);
        continue;
      }
      missingBins.add(bin);
      onFail(shellFile, `${bin} failed to run: ${res.error.message}`);
      continue;
    }

    if (res.status !== 0) {
      const detail = (res.stderr || res.stdout || `${bin} -n failed`).trim();
      onFail(shellFile, `Shell syntax error:\n${detail}`);
    }
  }
  return { count: shellFiles.length, errors: localErrors };
}

// 9. Zero-dependency YAML parser and GitHub Actions workflow validator.
const WORKFLOW_SHA_PIN_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/;
const LOCAL_ACTION_USES_RE = /^\.\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/;
const LOCAL_WORKFLOW_USES_RE = /^\.\/\.github\/workflows\/[A-Za-z0-9_.-]+\.(?:yml|yaml)$/;
const BLOCK_SCALAR_HEADER_RE = /^[|>](?:[+-]?[1-9]?|[1-9]?[+-]?)$/;
const WORKFLOW_PERMISSION_SCOPES = new Set([
  'actions',
  'artifact-metadata',
  'attestations',
  'checks',
  'contents',
  'deployments',
  'discussions',
  'id-token',
  'issues',
  'models',
  'packages',
  'pages',
  'pull-requests',
  'repository-projects',
  'security-events',
  'statuses',
]);
const WORKFLOW_PERMISSION_LEVELS = new Set(['read', 'write', 'none']);
const WORKFLOW_TOP_LEVEL_PERMISSION_LEVELS = new Set(['read', 'none']);
const UNTRUSTED_WORKFLOW_CONTEXT_PATHS = [
  ['github', 'head_ref'],
  ['github', 'event', 'issue'],
  ['github', 'event', 'comment'],
  ['github', 'event', 'review'],
  ['github', 'event', 'review_comment'],
  ['github', 'event', 'discussion'],
  ['github', 'event', 'commits'],
  ['github', 'event', 'head_commit'],
  ['github', 'event', 'pages'],
  ['github', 'event', 'pull_request', 'title'],
  ['github', 'event', 'pull_request', 'body'],
  ['github', 'event', 'pull_request', 'head', 'ref'],
  ['github', 'event', 'pull_request', 'head', 'label'],
  ['github', 'event', 'pull_request', 'head', 'repo', 'default_branch'],
  ['github', 'event', 'workflow_run', 'head_branch'],
  ['github', 'event', 'workflow_run', 'head_commit'],
];

function isValidLocalActionUses(ref) {
  if (!LOCAL_ACTION_USES_RE.test(ref)) return false;
  return !ref.slice(2).split('/').some((seg) => seg === '.' || seg === '..');
}

function isValidLocalWorkflowUses(ref) {
  if (!LOCAL_WORKFLOW_USES_RE.test(ref)) return false;
  const filename = ref.slice('./.github/workflows/'.length);
  const stem = filename.replace(/\.(?:yml|yaml)$/, '');
  return stem.length > 0 && stem !== '.' && stem !== '..';
}

function stripYamlInlineComment(text) {
  let inSingle = false;
  let inDouble = false;
  let flowDepth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inSingle) {
      if (ch === "'") {
        if (text[i + 1] === "'") { i++; continue; }
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '\\' && i + 1 < text.length) { i++; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'" && (i === 0 || /[\s\[{,:]/.test(text[i - 1]))) {
      inSingle = true;
      continue;
    }
    if (ch === '"' && (i === 0 || /[\s\[{,:]/.test(text[i - 1]))) {
      inDouble = true;
      continue;
    }
    if (ch === '[' || ch === '{') {
      flowDepth++;
      continue;
    }
    if ((ch === ']' || ch === '}') && flowDepth > 0) {
      flowDepth--;
      continue;
    }
    if (ch === '#' && flowDepth === 0 && (i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t')) {
      return text.slice(0, i).trimEnd();
    }
  }
  return text.trimEnd();
}

function unquoteYamlString(raw, lineNum, errors) {
  const quote = raw[0];
  if (quote === "'") {
    let out = '';
    let i = 1;
    while (i < raw.length) {
      if (raw[i] === "'") {
        if (raw[i + 1] === "'") {
          out += "'";
          i += 2;
          continue;
        }
        const trailing = stripYamlInlineComment(raw.slice(i + 1)).trim();
        if (trailing.length > 0) {
          errors.push(`line ${lineNum}: unexpected trailing content after single-quoted string`);
        }
        return { value: out, ok: true };
      }
      out += raw[i];
      i++;
    }
    errors.push(`line ${lineNum}: unbalanced single quote`);
    return { value: out, ok: false };
  }
  if (quote === '"') {
    let out = '';
    let i = 1;
    while (i < raw.length) {
      if (raw[i] === '\\') {
        if (i + 1 >= raw.length) {
          errors.push(`line ${lineNum}: unbalanced double quote`);
          return { value: out, ok: false };
        }
        const esc = raw[i + 1];
        if (esc === 'n') out += '\n';
        else if (esc === 'r') out += '\r';
        else if (esc === 't') out += '\t';
        else if (esc === '"' || esc === '\\' || esc === '/') out += esc;
        else out += esc;
        i += 2;
        continue;
      }
      if (raw[i] === '"') {
        const trailing = stripYamlInlineComment(raw.slice(i + 1)).trim();
        if (trailing.length > 0) {
          errors.push(`line ${lineNum}: unexpected trailing content after double-quoted string`);
        }
        return { value: out, ok: true };
      }
      out += raw[i];
      i++;
    }
    errors.push(`line ${lineNum}: unbalanced double quote`);
    return { value: out, ok: false };
  }
  return { value: raw, ok: true };
}

function splitYamlMappingLine(text, lineNum, errors) {
  if (!text) return null;
  if (text[0] === "'" || text[0] === '"') {
    const quote = text[0];
    let i = 1;
    let keyVal = '';
    while (i < text.length) {
      if (quote === "'") {
        if (text[i] === "'") {
          if (text[i + 1] === "'") { keyVal += "'"; i += 2; continue; }
          break;
        }
      } else {
        if (text[i] === '\\' && i + 1 < text.length) {
          keyVal += text[i + 1];
          i += 2;
          continue;
        }
        if (text[i] === '"') break;
      }
      keyVal += text[i];
      i++;
    }
    if (i >= text.length || text[i] !== quote) {
      errors.push(`line ${lineNum}: unbalanced ${quote === "'" ? 'single' : 'double'} quote in mapping key`);
      return { key: null, rest: '', malformed: true };
    }
    let j = i + 1;
    while (j < text.length && text[j] === ' ') j++;
    if (text[j] === ':' && (j + 1 === text.length || text[j + 1] === ' ' || text[j + 1] === '\t')) {
      return { key: keyVal, rest: text.slice(j + 1).trimStart(), malformed: false };
    }
    return null;
  }

  let flowDepth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '[' || ch === '{') { flowDepth++; continue; }
    if ((ch === ']' || ch === '}') && flowDepth > 0) { flowDepth--; continue; }
    if (flowDepth > 0) continue;
    if (ch === '#' && (i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t')) break;
    if (ch === ':' && (i + 1 === text.length || text[i + 1] === ' ' || text[i + 1] === '\t')) {
      const key = text.slice(0, i).trim();
      if (!key) {
        errors.push(`line ${lineNum}: empty mapping key`);
        return { key: null, rest: '', malformed: true };
      }
      return { key, rest: text.slice(i + 1).trimStart(), malformed: false };
    }
  }
  return null;
}

function parseYamlFlowValue(rawText, startLine, errors) {
  const src = rawText.trim();
  let pos = 0;
  let line = startLine;

  const skipWs = () => {
    while (pos < src.length) {
      const ch = src[pos];
      if (ch === '\n') { line++; pos++; continue; }
      if (ch === ' ' || ch === '\t' || ch === '\r') { pos++; continue; }
      if (ch === '#') {
        while (pos < src.length && src[pos] !== '\n') pos++;
        continue;
      }
      break;
    }
  };

  const parseQuoted = () => {
    const qLine = line;
    const quote = src[pos++];
    let out = '';
    while (pos < src.length) {
      const ch = src[pos++];
      if (ch === '\n') line++;
      if (quote === "'") {
        if (ch === "'") {
          if (src[pos] === "'") { out += "'"; pos++; continue; }
          return { kind: 'scalar', line: qLine, value: out, style: 'single' };
        }
        out += ch;
      } else {
        if (ch === '\\') {
          if (pos >= src.length) break;
          const esc = src[pos++];
          if (esc === '\n') line++;
          if (esc === 'n') out += '\n';
          else if (esc === 'r') out += '\r';
          else if (esc === 't') out += '\t';
          else out += esc;
          continue;
        }
        if (ch === '"') {
          return { kind: 'scalar', line: qLine, value: out, style: 'double' };
        }
        out += ch;
      }
    }
    errors.push(`line ${qLine}: unbalanced ${quote === "'" ? 'single' : 'double'} quote in flow collection`);
    return { kind: 'scalar', line: qLine, value: out, style: quote === "'" ? 'single' : 'double' };
  };

  const parseNode = (stopChars) => {
    skipWs();
    if (pos >= src.length) return null;
    const ch = src[pos];
    if (ch === '[') return parseSeq();
    if (ch === '{') return parseMap();
    if (ch === "'" || ch === '"') return parseQuoted();
    const sLine = line;
    let start = pos;
    while (pos < src.length) {
      const c = src[pos];
      if (stopChars.includes(c)) break;
      if (c === '\n') line++;
      pos++;
    }
    const val = src.slice(start, pos).trim();
    return { kind: 'scalar', line: sLine, value: val, style: 'plain' };
  };

  const parseSeq = () => {
    const seqLine = line;
    pos++; // consume '['
    const items = [];
    skipWs();
    if (src[pos] === ']') {
      pos++;
      return { kind: 'seq', style: 'flow', line: seqLine, items };
    }
    while (pos < src.length) {
      skipWs();
      if (pos >= src.length) break;
      if (src[pos] === ']') {
        pos++;
        return { kind: 'seq', style: 'flow', line: seqLine, items };
      }
      if (src[pos] === '}') {
        errors.push(`line ${line}: unbalanced flow bracket (unexpected "}")`);
        pos++;
        return { kind: 'seq', style: 'flow', line: seqLine, items };
      }
      const item = parseNode(',]}');
      if (item) items.push(item);
      skipWs();
      if (src[pos] === ',') {
        pos++;
        continue;
      }
      if (src[pos] === ']') {
        pos++;
        return { kind: 'seq', style: 'flow', line: seqLine, items };
      }
      if (src[pos] === '}') {
        errors.push(`line ${line}: unbalanced flow bracket (expected "]", got "}")`);
        pos++;
        return { kind: 'seq', style: 'flow', line: seqLine, items };
      }
      if (pos < src.length) {
        errors.push(`line ${line}: expected "," or "]" in flow sequence, got "${src[pos]}"`);
        return { kind: 'seq', style: 'flow', line: seqLine, items };
      }
    }
    errors.push(`line ${seqLine}: unbalanced flow bracket (unclosed "[")`);
    return { kind: 'seq', style: 'flow', line: seqLine, items };
  };

  const parseMap = () => {
    const mapLine = line;
    pos++; // consume '{'
    const entries = new Map();
    skipWs();
    if (src[pos] === '}') {
      pos++;
      return { kind: 'map', line: mapLine, entries };
    }
    while (pos < src.length) {
      skipWs();
      if (pos >= src.length) break;
      if (src[pos] === '}') {
        pos++;
        return { kind: 'map', line: mapLine, entries };
      }
      if (src[pos] === ']') {
        errors.push(`line ${line}: unbalanced flow bracket (unexpected "]")`);
        pos++;
        return { kind: 'map', line: mapLine, entries };
      }
      const kLine = line;
      const keyNode = (src[pos] === "'" || src[pos] === '"') ? parseQuoted() : parseNode(':,}]');
      skipWs();
      if (src[pos] !== ':') {
        errors.push(`line ${kLine}: invalid flow mapping entry (missing ":")`);
        return { kind: 'map', line: mapLine, entries };
      }
      pos++; // consume ':'
      const valNode = parseNode(',}]') || { kind: 'scalar', line: kLine, value: null, style: 'plain' };
      const keyStr = keyNode ? String(keyNode.value ?? '') : '';
      if (entries.has(keyStr)) {
        errors.push(`line ${kLine}: duplicate key "${keyStr}" (first defined on line ${entries.get(keyStr).line})`);
      } else {
        entries.set(keyStr, { key: keyStr, line: kLine, value: valNode });
      }
      skipWs();
      if (src[pos] === ',') {
        pos++;
        continue;
      }
      if (src[pos] === '}') {
        pos++;
        return { kind: 'map', line: mapLine, entries };
      }
      if (src[pos] === ']') {
        errors.push(`line ${line}: unbalanced flow bracket (expected "}", got "]")`);
        pos++;
        return { kind: 'map', line: mapLine, entries };
      }
      if (pos < src.length) {
        errors.push(`line ${line}: expected "," or "}" in flow mapping, got "${src[pos]}"`);
        return { kind: 'map', line: mapLine, entries };
      }
    }
    errors.push(`line ${mapLine}: unbalanced flow bracket (unclosed "{")`);
    return { kind: 'map', line: mapLine, entries };
  };

  const node = parseNode('');
  skipWs();
  if (pos < src.length) {
    errors.push(`line ${line}: unexpected trailing token "${src.slice(pos).trim()}" after flow collection`);
  }
  return node;
}

function countFlowBracketDelta(text) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inSingle) {
      if (ch === "'") {
        if (text[i + 1] === "'") { i++; continue; }
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '\\' && i + 1 < text.length) { i++; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'" && (i === 0 || /[\s\[{,:]/.test(text[i - 1]))) { inSingle = true; continue; }
    if (ch === '"' && (i === 0 || /[\s\[{,:]/.test(text[i - 1]))) { inDouble = true; continue; }
    if (ch === '#' && depth === 0 && (i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t')) break;
    if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
  }
  return depth;
}

export function parseYamlDocument(src) {
  const errors = [];
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const stack = [];
  let root = null;
  let lastScalarParent = null;

  const setPendingValue = (frame, node) => {
    if (frame.type === 'map' && frame.pendingKey !== null) {
      frame.node.entries.get(frame.pendingKey).value = node;
      frame.pendingKey = null;
    } else if (frame.type === 'seq' && frame.pendingItem) {
      frame.node.items[frame.node.items.length - 1] = node;
      frame.pendingItem = false;
    }
  };

  const hasPendingSlot = (frame) => (
    (frame.type === 'map' && frame.pendingKey !== null)
    || (frame.type === 'seq' && frame.pendingItem)
  );

  const finalizePendingAsNull = (frame, lineNum) => {
    if (frame.type === 'map' && frame.pendingKey !== null) {
      const entry = frame.node.entries.get(frame.pendingKey);
      if (entry.value === null) {
        entry.value = { kind: 'scalar', line: entry.line, value: null, style: 'plain' };
      }
      frame.pendingKey = null;
    } else if (frame.type === 'seq' && frame.pendingItem) {
      frame.node.items[frame.node.items.length - 1] = {
        kind: 'scalar',
        line: lineNum,
        value: null,
        style: 'plain',
      };
      frame.pendingItem = false;
    }
  };

  let idx = 0;

  const parseBlockScalar = (headerText, parentIndent, headerLine) => {
    const cleanHeader = stripYamlInlineComment(headerText).trim();
    if (!BLOCK_SCALAR_HEADER_RE.test(cleanHeader)) {
      errors.push(`line ${headerLine}: malformed block scalar header "${cleanHeader}"`);
      return { kind: 'scalar', line: headerLine, contentLine: headerLine + 1, value: '', style: 'block' };
    }
    const styleChar = cleanHeader[0];
    const chomp = cleanHeader.includes('-') ? 'strip' : cleanHeader.includes('+') ? 'keep' : 'clip';
    const indentDigitMatch = cleanHeader.match(/[1-9]/);
    let blockIndent = indentDigitMatch ? parentIndent + Number(indentDigitMatch[0]) : null;
    const rawBlockLines = [];
    let firstContentLine = headerLine + 1;
    let sawContent = false;

    while (idx + 1 < lines.length) {
      const nextRaw = lines[idx + 1];
      const nextLineNum = idx + 2;
      if (nextRaw.trim() === '') {
        rawBlockLines.push({ empty: true, raw: nextRaw, lineNum: nextLineNum });
        idx++;
        continue;
      }
      // Check leading whitespace for tabs before blockIndent
      let leadingSpaces = 0;
      let tabBeforeContent = false;
      for (let k = 0; k < nextRaw.length; k++) {
        if (nextRaw[k] === ' ') {
          leadingSpaces++;
        } else if (nextRaw[k] === '\t') {
          if (blockIndent === null || leadingSpaces < blockIndent) {
            tabBeforeContent = true;
          }
          break;
        } else {
          break;
        }
      }
      if (tabBeforeContent) {
        errors.push(`line ${nextLineNum}: tab indentation is not allowed in YAML`);
        idx++;
        continue;
      }
      if (blockIndent === null) {
        if (leadingSpaces <= parentIndent) break;
        blockIndent = leadingSpaces;
      } else if (leadingSpaces < blockIndent) {
        break;
      }
      if (!sawContent) {
        sawContent = true;
        firstContentLine = nextLineNum;
      }
      rawBlockLines.push({ empty: false, raw: nextRaw.slice(blockIndent), lineNum: nextLineNum });
      idx++;
    }

    // Trim trailing empty lines according to chomping indicator
    let trailingEmpty = 0;
    while (rawBlockLines.length > 0 && rawBlockLines[rawBlockLines.length - 1].empty) {
      rawBlockLines.pop();
      trailingEmpty++;
    }

    const contentLines = rawBlockLines.map((entry) => (entry.empty ? '' : entry.raw));
    let value;
    if (styleChar === '>') {
      value = contentLines.join(' ');
    } else {
      value = contentLines.join('\n');
    }
    if (chomp === 'clip' && contentLines.length > 0) value += '\n';
    else if (chomp === 'keep') value += '\n'.repeat(trailingEmpty + (contentLines.length > 0 ? 1 : 0));

    return {
      kind: 'scalar',
      line: headerLine,
      contentLine: firstContentLine,
      value,
      style: 'block',
    };
  };

  const parseInlineValue = (rawRest, parentIndent, lineNum) => {
    const trimmed = rawRest.trimStart();
    if (!trimmed || trimmed.startsWith('#')) {
      return null;
    }
    if (trimmed[0] === '|' || trimmed[0] === '>') {
      return parseBlockScalar(trimmed, parentIndent, lineNum);
    }
    if (trimmed[0] === '[' || trimmed[0] === '{') {
      let flowBuf = trimmed;
      let delta = countFlowBracketDelta(flowBuf);
      while (delta > 0 && idx + 1 < lines.length) {
        idx++;
        const contRaw = lines[idx];
        const contLineNum = idx + 1;
        if (/^ *\t/.test(contRaw)) {
          errors.push(`line ${contLineNum}: tab indentation is not allowed in YAML`);
        }
        flowBuf += `\n${contRaw}`;
        delta += countFlowBracketDelta(contRaw);
      }
      return parseYamlFlowValue(flowBuf, lineNum, errors);
    }
    if (trimmed[0] === "'" || trimmed[0] === '"') {
      const { value } = unquoteYamlString(trimmed, lineNum, errors);
      return {
        kind: 'scalar',
        line: lineNum,
        value,
        style: trimmed[0] === "'" ? 'single' : 'double',
      };
    }
    const clean = stripYamlInlineComment(trimmed);
    // Catch stray unmatched closing flow brackets at end of unquoted scalar only if clearly broken
    // while allowing valid GitHub Actions expressions like ${{ ... }}
    if (clean.includes('${{')) {
      const opens = (clean.match(/\$\{\{/g) || []).length;
      const closes = (clean.match(/\}\}/g) || []).length;
      if (opens !== closes) {
        errors.push(`line ${lineNum}: unbalanced GitHub expression braces "\${{ ... }}"`);
      }
    }
    return { kind: 'scalar', line: lineNum, value: clean, style: 'plain' };
  };

  for (idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const lineNum = idx + 1;

    if (raw.trim() === '') continue;

    // Detect tab indentation before non-whitespace
    if (/^ *\t/.test(raw)) {
      errors.push(`line ${lineNum}: tab indentation is not allowed in YAML`);
      continue;
    }

    let indent = 0;
    while (indent < raw.length && raw[indent] === ' ') indent++;
    const content = raw.slice(indent);

    if (content.startsWith('#')) continue;
    if (indent === 0 && (content === '---' || content === '...')) continue;

    const isSeqItem = content === '-' || content.startsWith('- ');

    // Pop stack frames with greater indentation
    while (stack.length > 0 && indent < stack[stack.length - 1].indent) {
      finalizePendingAsNull(stack[stack.length - 1], lineNum);
      stack.pop();
    }

    // If we're at the same indent as a sequence frame, but this line is NOT a sequence item,
    // pop the sequence frame (handles zero-indented sequences under a mapping key).
    if (stack.length > 0 && stack[stack.length - 1].type === 'seq' && indent === stack[stack.length - 1].indent && !isSeqItem) {
      finalizePendingAsNull(stack[stack.length - 1], lineNum);
      stack.pop();
    }

    // Check if this is a multi-line plain scalar continuation
    if (
      stack.length > 0
      && indent > stack[stack.length - 1].indent
      && !hasPendingSlot(stack[stack.length - 1])
    ) {
      if (
        lastScalarParent
        && lastScalarParent.frame === stack[stack.length - 1]
        && lastScalarParent.node.style === 'plain'
        && !isSeqItem
        && !splitYamlMappingLine(content, lineNum, [])
      ) {
        const contClean = stripYamlInlineComment(content);
        lastScalarParent.node.value = `${lastScalarParent.node.value} ${contClean}`;
        continue;
      }
      errors.push(`line ${lineNum}: bad indentation (unexpected indent at column ${indent + 1})`);
      continue;
    }

    lastScalarParent = null;

    // Check dedent alignment against stack top
    if (stack.length > 0 && indent !== stack[stack.length - 1].indent) {
      const top = stack[stack.length - 1];
      if (!(indent > top.indent && hasPendingSlot(top))) {
        errors.push(`line ${lineNum}: bad indentation (expected column ${top.indent + 1}, got ${indent + 1})`);
        continue;
      }
    }

    if (isSeqItem) {
      let seqFrame;
      if (stack.length === 0) {
        const seqNode = { kind: 'seq', line: lineNum, items: [] };
        root = seqNode;
        seqFrame = { type: 'seq', indent, node: seqNode, pendingItem: false };
        stack.push(seqFrame);
      } else {
        const top = stack[stack.length - 1];
        if (top.type === 'seq' && top.indent === indent) {
          finalizePendingAsNull(top, lineNum);
          seqFrame = top;
        } else if (hasPendingSlot(top) && (indent > top.indent || (top.type === 'map' && indent === top.indent))) {
          const seqNode = { kind: 'seq', line: lineNum, items: [] };
          setPendingValue(top, seqNode);
          seqFrame = { type: 'seq', indent, node: seqNode, pendingItem: false };
          stack.push(seqFrame);
        } else {
          errors.push(`line ${lineNum}: unexpected sequence item "-"`);
          continue;
        }
      }

      const afterDashRaw = content.slice(1);
      const afterDashSpaces = afterDashRaw.length - afterDashRaw.trimStart().length;
      const afterDash = afterDashRaw.trimStart();

      if (!afterDash || afterDash.startsWith('#')) {
        seqFrame.node.items.push(null);
        seqFrame.pendingItem = true;
        continue;
      }

      // Check for inline mapping inside sequence item: `- key: value`
      const inlineMap = splitYamlMappingLine(afterDash, lineNum, errors);
      if (inlineMap && inlineMap.malformed) {
        seqFrame.node.items.push({ kind: 'scalar', line: lineNum, value: null, style: 'plain' });
        continue;
      }
      if (inlineMap) {
        const itemMapIndent = indent + 1 + afterDashSpaces;
        const itemMapNode = { kind: 'map', line: lineNum, entries: new Map() };
        seqFrame.node.items.push(itemMapNode);
        const itemMapFrame = { type: 'map', indent: itemMapIndent, node: itemMapNode, pendingKey: null };
        stack.push(itemMapFrame);

        const valNode = parseInlineValue(inlineMap.rest, itemMapIndent, lineNum);
        itemMapNode.entries.set(inlineMap.key, { key: inlineMap.key, line: lineNum, value: valNode });
        if (valNode === null) {
          itemMapFrame.pendingKey = inlineMap.key;
        } else if (valNode.kind === 'scalar' && valNode.style === 'plain') {
          lastScalarParent = { frame: itemMapFrame, node: valNode };
        }
        continue;
      }

      // Otherwise it's a scalar or flow collection sequence item
      const valNode = parseInlineValue(afterDash, indent, lineNum);
      seqFrame.node.items.push(valNode || { kind: 'scalar', line: lineNum, value: null, style: 'plain' });
      continue;
    }

    // Mapping entry
    const mapSplit = splitYamlMappingLine(content, lineNum, errors);
    if (mapSplit && mapSplit.malformed) continue;
    if (!mapSplit) {
      errors.push(`line ${lineNum}: invalid mapping entry "${content}"`);
      continue;
    }

    let mapFrame;
    if (stack.length === 0) {
      const mapNode = { kind: 'map', line: lineNum, entries: new Map() };
      root = mapNode;
      mapFrame = { type: 'map', indent, node: mapNode, pendingKey: null };
      stack.push(mapFrame);
    } else {
      const top = stack[stack.length - 1];
      if (top.type === 'map' && top.indent === indent) {
        finalizePendingAsNull(top, lineNum);
        mapFrame = top;
      } else if (hasPendingSlot(top) && indent > top.indent) {
        const mapNode = { kind: 'map', line: lineNum, entries: new Map() };
        setPendingValue(top, mapNode);
        mapFrame = { type: 'map', indent, node: mapNode, pendingKey: null };
        stack.push(mapFrame);
      } else {
        errors.push(`line ${lineNum}: bad indentation for mapping key "${mapSplit.key}"`);
        continue;
      }
    }

    if (mapFrame.node.entries.has(mapSplit.key)) {
      const prevLine = mapFrame.node.entries.get(mapSplit.key).line;
      errors.push(`line ${lineNum}: duplicate key "${mapSplit.key}" (first defined on line ${prevLine})`);
      // Still parse the inline value (e.g. block scalar) so its body doesn't cause cascading errors
      parseInlineValue(mapSplit.rest, indent, lineNum);
      continue;
    }

    const valNode = parseInlineValue(mapSplit.rest, indent, lineNum);
    mapFrame.node.entries.set(mapSplit.key, { key: mapSplit.key, line: lineNum, value: valNode });
    if (valNode === null) {
      mapFrame.pendingKey = mapSplit.key;
    } else if (valNode.kind === 'scalar' && valNode.style === 'plain') {
      lastScalarParent = { frame: mapFrame, node: valNode };
    }
  }

  while (stack.length > 0) {
    finalizePendingAsNull(stack[stack.length - 1], lines.length);
    stack.pop();
  }

  return { ast: root, errors };
}

function getYamlMapValue(node, key) {
  if (!node || node.kind !== 'map') return null;
  const entry = node.entries.get(key);
  return entry ? entry.value : null;
}

function getYamlMapEntry(node, key) {
  if (!node || node.kind !== 'map') return null;
  return node.entries.get(key) || null;
}

function normalizeWorkflowPathIgnorePattern(pattern) {
  // In GitHub Actions `paths-ignore`, `*` does not cross `/` while `**` does,
  // so preserve `dir/*` vs `dir/**` distinctly.
  return pattern.trim().replace(/^['"]|['"]$/g, '');
}

function normalizeCasePathPattern(pattern) {
  // In POSIX/bash `case`, `*` matches across `/`, so `dir/*` has recursive
  // semantics equivalent to Actions `dir/**`.
  return pattern.trim().replace(/^['"]|['"]$/g, '').replace(/\/\*+$/, '/**');
}

function extractFreshnessCasePatterns(script) {
  const caseMatch = script.match(/case\s+[^\n]+\s+in\b([\s\S]*?)\besac\b/);
  if (!caseMatch) return null;
  const body = caseMatch[1];
  const patterns = [];
  // Match case arms like `pattern1|pattern2)` before the wildcard `*)`
  const armRe = /^\s*([^#\n]+?)\)\s*(?:;;\s*)?(?:#.*)?$/gm;
  for (const m of body.matchAll(armRe)) {
    const rawArm = m[1].trim();
    if (rawArm === '*') continue;
    for (const part of rawArm.split('|')) {
      const norm = normalizeCasePathPattern(part);
      if (norm) patterns.push(norm);
    }
  }
  return patterns;
}

function extractGithubExpressions(script) {
  const expressions = [];
  let i = 0;
  while (i < script.length) {
    const start = script.indexOf('${{', i);
    if (start === -1) break;
    let j = start + 3;
    let closed = false;
    while (j < script.length) {
      if (script[j] === "'") {
        j++;
        while (j < script.length) {
          if (script[j] === "'") {
            if (script[j + 1] === "'") {
              j += 2;
              continue;
            }
            j++;
            break;
          }
          j++;
        }
        continue;
      }
      if (script[j] === '}' && script[j + 1] === '}') {
        expressions.push({ body: script.slice(start + 3, j), index: start });
        i = j + 2;
        closed = true;
        break;
      }
      j++;
    }
    if (!closed) break;
  }
  return expressions;
}

function tokenizeGithubExpression(expr) {
  const tokens = [];
  let i = 0;
  const n = expr.length;
  while (i < n) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "'") {
      const start = i;
      i++;
      let value = '';
      while (i < n) {
        if (expr[i] === "'") {
          if (expr[i + 1] === "'") {
            value += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        value += expr[i];
        i++;
      }
      tokens.push({ type: 'string', value, raw: expr.slice(start, i), start, end: i });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      i++;
      while (i < n && /[A-Za-z0-9_-]/.test(expr[i])) i++;
      const value = expr.slice(start, i);
      tokens.push({ type: 'ident', value, raw: value, start, end: i });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const start = i;
      if (ch === '0' && (expr[i + 1] === 'x' || expr[i + 1] === 'X')) {
        i += 2;
        while (i < n && /[0-9a-fA-F]/.test(expr[i])) i++;
      } else {
        while (i < n && /[0-9]/.test(expr[i])) i++;
        if (expr[i] === '.' && /[0-9]/.test(expr[i + 1] || '')) {
          i++;
          while (i < n && /[0-9]/.test(expr[i])) i++;
        }
        if ((expr[i] === 'e' || expr[i] === 'E') && /^[+-]?[0-9]/.test(expr.slice(i + 1, i + 3))) {
          i++;
          if (expr[i] === '+' || expr[i] === '-') i++;
          while (i < n && /[0-9]/.test(expr[i])) i++;
        }
      }
      const value = expr.slice(start, i);
      tokens.push({ type: 'number', value, raw: value, start, end: i });
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (two === '&&' || two === '||' || two === '==' || two === '!=' || two === '<=' || two === '>=') {
      tokens.push({ type: 'punct', value: two, raw: two, start: i, end: i + 2 });
      i += 2;
      continue;
    }
    tokens.push({ type: 'punct', value: ch, raw: ch, start: i, end: i + 1 });
    i++;
  }
  return tokens;
}

function isUntrustedContextChain(segments) {
  if (segments.length === 0 || segments[0].kind !== 'prop') return false;
  for (const target of UNTRUSTED_WORKFLOW_CONTEXT_PATHS) {
    let matched = true;
    for (let i = 0; i < target.length; i++) {
      if (i >= segments.length) {
        // Reading a parent object (e.g. `github`, `github.event`, `github.event.pull_request`)
        // exposes untrusted descendants (for instance via `toJSON(github.event)`).
        return true;
      }
      const seg = segments[i];
      if (seg.kind === 'dynamic' || seg.kind === 'wildcard') {
        // Dynamic index (`github.event[key]`) or wildcard (`github.event.*`) on a parent
        // object can evaluate to untrusted descendants.
        return true;
      }
      if (seg.kind !== 'prop' || seg.value.toLowerCase() !== target[i]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

function formatContextChain(segments) {
  let out = '';
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (i === 0) {
      out += seg.value;
    } else if (seg.kind === 'prop') {
      if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(seg.value)) {
        out += `.${seg.value}`;
      } else {
        out += `['${seg.value.replace(/'/g, "''")}']`;
      }
    } else if (seg.kind === 'index') {
      out += `[${seg.value}]`;
    } else if (seg.kind === 'wildcard') {
      out += '.*';
    } else if (seg.kind === 'dynamic') {
      out += `[${seg.raw}]`;
    }
  }
  return out;
}

function collectUntrustedChainsFromTokens(tokens, expr, out) {
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok.type !== 'ident') {
      i++;
      continue;
    }
    // Function call (e.g. `toJSON(...)`, `format(...)`): skip function name and inspect arguments.
    if (tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '(') {
      i++;
      continue;
    }

    const segments = [{ kind: 'prop', value: tok.value }];
    i++;

    while (i < tokens.length) {
      const next = tokens[i];
      if (next.type === 'punct' && next.value === '.') {
        const after = tokens[i + 1];
        if (after && after.type === 'ident') {
          segments.push({ kind: 'prop', value: after.value });
          i += 2;
          continue;
        }
        if (after && after.type === 'punct' && after.value === '*') {
          segments.push({ kind: 'wildcard' });
          i += 2;
          continue;
        }
        break;
      }

      if (next.type === 'punct' && next.value === '[') {
        let depth = 1;
        let j = i + 1;
        while (j < tokens.length && depth > 0) {
          if (tokens[j].type === 'punct' && tokens[j].value === '[') depth++;
          else if (tokens[j].type === 'punct' && tokens[j].value === ']') depth--;
          if (depth > 0) j++;
        }
        const innerTokens = tokens.slice(i + 1, j);
        const closed = j < tokens.length && tokens[j].type === 'punct' && tokens[j].value === ']';
        if (closed && innerTokens.length === 1 && innerTokens[0].type === 'string') {
          segments.push({ kind: 'prop', value: innerTokens[0].value });
        } else if (closed && innerTokens.length === 1 && innerTokens[0].type === 'number') {
          segments.push({ kind: 'index', value: innerTokens[0].value });
        } else {
          const rawStart = innerTokens.length > 0 ? innerTokens[0].start : next.end;
          const rawEnd = innerTokens.length > 0 ? innerTokens[innerTokens.length - 1].end : next.end;
          const rawInner = expr.slice(rawStart, rawEnd).trim();
          segments.push({ kind: 'dynamic', raw: rawInner || '...' });
          if (innerTokens.length > 0) {
            collectUntrustedChainsFromTokens(innerTokens, expr, out);
          }
        }
        i = closed ? j + 1 : j;
        continue;
      }

      break;
    }

    if (isUntrustedContextChain(segments)) {
      out.push(formatContextChain(segments));
    }
  }
}

function findUntrustedRunExpressions(script, baseLine) {
  const findings = [];
  for (const { body, index } of extractGithubExpressions(script)) {
    const lineOffset = (script.slice(0, index).match(/\n/g) || []).length;
    const exprLine = baseLine + lineOffset;
    const tokens = tokenizeGithubExpression(body);
    const matched = [];
    collectUntrustedChainsFromTokens(tokens, body, matched);
    const seen = new Set();
    for (const expr of matched) {
      const key = expr.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({ expr, line: exprLine });
    }
  }
  return findings;
}

function validateWorkflowPermissions(permEntry, { level, jobId, absFile, onFail }) {
  const isTopLevel = level === 'workflow';
  const label = isTopLevel ? 'top-level "permissions:"' : `job "${jobId}" "permissions:"`;

  if (!permEntry) {
    if (isTopLevel) {
      onFail(
        absFile,
        'workflow is missing required top-level "permissions:" declaration (add e.g. "permissions: { contents: read }" or "permissions: {}")',
      );
    }
    return;
  }

  const permNode = permEntry.value;
  if (!permNode || (permNode.kind === 'scalar' && permNode.value === null)) {
    onFail(
      absFile,
      `line ${permEntry.line}: ${label} must not be empty/null (use "permissions: {}", "permissions: read-all", or a mapping of scopes)`,
    );
    return;
  }

  if (permNode.kind === 'scalar') {
    const val = String(permNode.value).trim();
    if (val === 'write-all') {
      onFail(
        absFile,
        `line ${permNode.line}: ${label} must not use "write-all" (grant only the minimum required scopes per job)`,
      );
    } else if (val !== 'read-all') {
      onFail(
        absFile,
        `line ${permNode.line}: ${label} has invalid scalar value "${val}" (expected "read-all", "{}", or a mapping of permission scopes)`,
      );
    }
    return;
  }

  if (permNode.kind !== 'map') {
    onFail(
      absFile,
      `line ${permNode.line}: ${label} must be "read-all", "{}", or a mapping of permission scopes`,
    );
    return;
  }

  const expectedLevels = isTopLevel ? '"read" or "none"' : '"read", "write", or "none"';
  for (const [scope, scopeEntry] of permNode.entries) {
    if (!WORKFLOW_PERMISSION_SCOPES.has(scope)) {
      onFail(
        absFile,
        `line ${scopeEntry.line}: ${label} contains unknown permission scope "${scope}"`,
      );
    }
    const valNode = scopeEntry.value;
    if (!valNode || valNode.kind !== 'scalar' || valNode.value === null) {
      onFail(
        absFile,
        `line ${scopeEntry.line}: ${label} scope "${scope}" must have an access level of ${expectedLevels}`,
      );
      continue;
    }
    const access = String(valNode.value).trim();
    if (!WORKFLOW_PERMISSION_LEVELS.has(access)) {
      onFail(
        absFile,
        `line ${valNode.line}: ${label} scope "${scope}" has invalid access level "${access}" (expected ${expectedLevels})`,
      );
    } else if (isTopLevel && !WORKFLOW_TOP_LEVEL_PERMISSION_LEVELS.has(access)) {
      onFail(
        absFile,
        `line ${valNode.line}: top-level "permissions:" must not grant "${scope}: ${access}" (restrict top-level permissions to "read"/"none" or "{}" and grant "write" only on specific jobs)`,
      );
    }
  }
}

function neutralizeGithubExpressions(script) {
  const expressions = extractGithubExpressions(script);
  if (expressions.length === 0) return script;
  let out = '';
  let lastEnd = 0;
  for (const expr of expressions) {
    const end = expr.index + 3 + expr.body.length + 2;
    out += script.slice(lastEnd, expr.index);
    const newlines = (expr.body.match(/\n/g) || []).length;
    out += `__GHA_EXPR__${'\n'.repeat(newlines)}`;
    lastEnd = end;
  }
  out += script.slice(lastEnd);
  return out;
}

function getEffectiveShellName(stepNode, jobNode, rootNode) {
  const stepShell = getYamlMapValue(stepNode, 'shell');
  const jobDefaults = getYamlMapValue(jobNode, 'defaults');
  const jobRunDefaults = getYamlMapValue(jobDefaults, 'run');
  const jobShell = getYamlMapValue(jobRunDefaults, 'shell');
  const wfDefaults = getYamlMapValue(rootNode, 'defaults');
  const wfRunDefaults = getYamlMapValue(wfDefaults, 'run');
  const wfShell = getYamlMapValue(wfRunDefaults, 'shell');

  const rawShell = stepShell?.kind === 'scalar' && stepShell.value
    ? String(stepShell.value)
    : jobShell?.kind === 'scalar' && jobShell.value
      ? String(jobShell.value)
      : wfShell?.kind === 'scalar' && wfShell.value
        ? String(wfShell.value)
        : 'bash';

  return rawShell.trim().split(/\s+/)[0].toLowerCase();
}

const SHARED_FRESHNESS_SCRIPT = 'scripts/check-deploy-freshness.sh';
const SHARED_FRESHNESS_RUN_RE = /^(?:bash\s+)?(?:\.\/)?scripts\/check-deploy-freshness\.sh$/;

function isSupportedFreshnessPathIgnorePattern(pattern) {
  if (typeof pattern !== 'string' || pattern.length === 0) return false;
  const literalPart = pattern.endsWith('/**') ? pattern.slice(0, -3) : pattern;
  if (!literalPart || literalPart.startsWith('/') || literalPart.endsWith('/') || literalPart.includes('//')) {
    return false;
  }
  if (literalPart.startsWith('!')) return false;
  if (/[*?[\]+\\]/.test(literalPart)) return false;
  return true;
}

function validateWorkflowAst(ast, absFile, relPath, { root = ROOT, onFail, env, ci, bashBin, shBin, shellState }) {
  if (!ast || ast.kind !== 'map') {
    onFail(absFile, 'workflow file must have a top-level YAML mapping');
    return;
  }

  const onEntry = getYamlMapEntry(ast, 'on');
  if (!onEntry || !onEntry.value || (onEntry.value.kind === 'scalar' && onEntry.value.value === null)) {
    onFail(absFile, 'workflow is missing required top-level "on:" trigger configuration');
  }

  validateWorkflowPermissions(getYamlMapEntry(ast, 'permissions'), {
    level: 'workflow',
    absFile,
    onFail,
  });

  const jobsEntry = getYamlMapEntry(ast, 'jobs');
  if (!jobsEntry || !jobsEntry.value || jobsEntry.value.kind !== 'map' || jobsEntry.value.entries.size === 0) {
    onFail(absFile, 'workflow is missing required top-level "jobs:" mapping');
    return;
  }

  const jobsNode = jobsEntry.value;
  const declaredJobs = new Set(jobsNode.entries.keys());
  const freshnessSteps = [];

  for (const [jobId, jobEntry] of jobsNode.entries) {
    const jobNode = jobEntry.value;
    if (!jobNode || jobNode.kind !== 'map') continue;

    // Validate optional job-level `permissions:`
    const jobPermEntry = getYamlMapEntry(jobNode, 'permissions');
    if (jobPermEntry) {
      validateWorkflowPermissions(jobPermEntry, {
        level: 'job',
        jobId,
        absFile,
        onFail,
      });
    }

    // Validate `needs:` references
    const needsNode = getYamlMapValue(jobNode, 'needs');
    if (needsNode) {
      const neededRefs = [];
      if (needsNode.kind === 'scalar' && needsNode.value) {
        neededRefs.push({ id: String(needsNode.value), line: needsNode.line });
      } else if (needsNode.kind === 'seq') {
        for (const item of needsNode.items) {
          if (item && item.kind === 'scalar' && item.value) {
            neededRefs.push({ id: String(item.value), line: item.line });
          }
        }
      }
      for (const ref of neededRefs) {
        if (!declaredJobs.has(ref.id)) {
          onFail(absFile, `line ${ref.line}: job "${jobId}" references unknown job "${ref.id}" in "needs"`);
        }
      }
    }

    // Validate job-level `uses:` (reusable workflows)
    const jobUses = getYamlMapValue(jobNode, 'uses');
    if (jobUses && jobUses.kind === 'scalar' && jobUses.value) {
      const ref = String(jobUses.value).trim();
      if (ref.startsWith('./')) {
        if (!isValidLocalWorkflowUses(ref)) {
          onFail(
            absFile,
            `line ${jobUses.line}: local reusable workflow reference "${ref}" must be a safe "./.github/workflows/<file>.yml" or ".yaml" path without "@ref"`,
          );
        }
      } else if (!WORKFLOW_SHA_PIN_RE.test(ref)) {
        onFail(absFile, `line ${jobUses.line}: action/workflow reference "${ref}" must be pinned to a 40-character lowercase hex commit SHA`);
      }
    }

    // Validate steps
    const stepsNode = getYamlMapValue(jobNode, 'steps');
    if (!stepsNode || stepsNode.kind !== 'seq') continue;

    for (let stepIdx = 0; stepIdx < stepsNode.items.length; stepIdx++) {
      const stepNode = stepsNode.items[stepIdx];
      if (!stepNode || stepNode.kind !== 'map') continue;

      const stepNameNode = getYamlMapValue(stepNode, 'name');
      const stepName = stepNameNode && stepNameNode.kind === 'scalar' && stepNameNode.value
        ? String(stepNameNode.value)
        : `step #${stepIdx + 1} in job "${jobId}"`;

      if (stepName === 'Check commit freshness') {
        freshnessSteps.push({ jobId, stepNode });
      }

      // Validate step `uses:` SHA pinning (remote actions) or safe relative path (local actions)
      const usesNode = getYamlMapValue(stepNode, 'uses');
      if (usesNode && usesNode.kind === 'scalar' && usesNode.value) {
        const ref = String(usesNode.value).trim();
        if (ref.startsWith('./')) {
          if (!isValidLocalActionUses(ref)) {
            onFail(
              absFile,
              `line ${usesNode.line}: local action reference "${ref}" must be a safe "./<path>" relative path without ".." or "@ref"`,
            );
          }
        } else if (!WORKFLOW_SHA_PIN_RE.test(ref)) {
          onFail(absFile, `line ${usesNode.line}: action reference "${ref}" must be pinned to a 40-character lowercase hex commit SHA`);
        }
      }

      // Validate inline `run:` steps (plain, quoted, and block scalars)
      const runNode = getYamlMapValue(stepNode, 'run');
      if (runNode && runNode.kind === 'scalar' && typeof runNode.value === 'string') {
        const baseLine = runNode.style === 'block' ? (runNode.contentLine || runNode.line) : runNode.line;
        for (const finding of findUntrustedRunExpressions(runNode.value, baseLine)) {
          onFail(
            absFile,
            `line ${finding.line}: untrusted GitHub expression "${finding.expr}" in "run:" step "${stepName}" (pass untrusted values through step "env:" and reference the environment variable instead)`,
          );
        }

        const shellName = getEffectiveShellName(stepNode, jobNode, ast);
        if (shellName !== 'bash' && shellName !== 'sh') continue;

        const bin = shellName === 'sh' ? shBin : bashBin;
        if (shellState.missingBins.has(bin)) continue;

        const script = neutralizeGithubExpressions(runNode.value);
        const res = spawnSync(bin, ['-n'], {
          input: script,
          encoding: 'utf8',
          env,
        });

        if (res.error) {
          if (res.error.code === 'ENOENT' && !ci) {
            shellState.missingBins.add(bin);
            console.warn(`WARN: ${bin} not found; skipping workflow inline shell check outside CI`);
            continue;
          }
          shellState.missingBins.add(bin);
          onFail(absFile, `line ${runNode.line}: ${bin} failed to run: ${res.error.message}`);
          continue;
        }

        if (res.status !== 0) {
          const detail = (res.stderr || res.stdout || `${bin} -n failed`).trim();
          onFail(absFile, `line ${runNode.line}: inline ${shellName} syntax error in "${stepName}":\n${detail}`);
        }
      }
    }
  }

  // Validate `paths-ignore` parity in `.github/workflows/ci.yml`
  if (relPath === '.github/workflows/ci.yml') {
    const pushNode = getYamlMapValue(onEntry?.value, 'push');
    const pathsIgnoreEntry = getYamlMapEntry(pushNode, 'paths-ignore');
    if (!pathsIgnoreEntry || !pathsIgnoreEntry.value || pathsIgnoreEntry.value.kind !== 'seq') {
      onFail(absFile, 'missing "on.push.paths-ignore" sequence in .github/workflows/ci.yml');
      return;
    }

    const ignoredPatterns = new Set();
    for (const item of pathsIgnoreEntry.value.items) {
      if (item && item.kind === 'scalar' && item.value) {
        const norm = normalizeWorkflowPathIgnorePattern(String(item.value));
        if (norm) ignoredPatterns.add(norm);
      }
    }

    if (freshnessSteps.length === 0) {
      onFail(absFile, 'missing "Check commit freshness" step with inline "run:" script in .github/workflows/ci.yml');
      return;
    }

    let sharedScriptCheckResult = null;
    let validatedSharedPatterns = false;
    for (const { jobId, stepNode } of freshnessSteps) {
      const freshnessRun = getYamlMapValue(stepNode, 'run');
      if (!freshnessRun || freshnessRun.kind !== 'scalar' || typeof freshnessRun.value !== 'string') {
        onFail(
          absFile,
          `line ${stepNode.line}: job "${jobId}" "Check commit freshness" step is missing an inline "run:" script`,
        );
        continue;
      }

      if (SHARED_FRESHNESS_RUN_RE.test(freshnessRun.value.trim())) {
        if (!validatedSharedPatterns) {
          validatedSharedPatterns = true;
          if (pathsIgnoreEntry.value.style === 'flow') {
            onFail(
              absFile,
              `line ${pathsIgnoreEntry.value.line}: "on.push.paths-ignore" must be a YAML block sequence for "${SHARED_FRESHNESS_SCRIPT}"`,
            );
          } else if (pathsIgnoreEntry.value.items.length === 0) {
            onFail(
              absFile,
              `line ${pathsIgnoreEntry.value.line}: "on.push.paths-ignore" must not be empty for "${SHARED_FRESHNESS_SCRIPT}"`,
            );
          } else {
            for (const item of pathsIgnoreEntry.value.items) {
              if (!item || item.kind !== 'scalar' || item.style === 'block' || typeof item.value !== 'string' || !item.value.trim()) {
                onFail(
                  absFile,
                  `line ${item?.line ?? pathsIgnoreEntry.value.line}: unsupported YAML entry in "on.push.paths-ignore" for "${SHARED_FRESHNESS_SCRIPT}"`,
                );
                continue;
              }
              const pat = normalizeWorkflowPathIgnorePattern(item.value);
              if (!isSupportedFreshnessPathIgnorePattern(pat)) {
                onFail(
                  absFile,
                  `line ${item.line}: unsupported "on.push.paths-ignore" pattern "${pat}" for "${SHARED_FRESHNESS_SCRIPT}" (only exact literal paths and trailing "/**" directory globs are supported)`,
                );
              }
            }
          }
        }

        const scriptAbs = resolve(root, SHARED_FRESHNESS_SCRIPT);
        if (!isContainedRegularFile(scriptAbs, root)) {
          onFail(
            absFile,
            `line ${freshnessRun.line}: job "${jobId}" "Check commit freshness" references missing script "${SHARED_FRESHNESS_SCRIPT}"`,
          );
          continue;
        }
        if (shellState.missingBins.has(bashBin)) continue;
        if (!sharedScriptCheckResult) {
          sharedScriptCheckResult = spawnSync(bashBin, ['-n', '--', scriptAbs], {
            encoding: 'utf8',
            env,
          });
        }
        if (sharedScriptCheckResult.error) {
          if (sharedScriptCheckResult.error.code === 'ENOENT' && !ci) {
            shellState.missingBins.add(bashBin);
            console.warn(`WARN: ${bashBin} not found; skipping workflow freshness script check outside CI`);
            continue;
          }
          shellState.missingBins.add(bashBin);
          onFail(absFile, `line ${freshnessRun.line}: ${bashBin} failed to run: ${sharedScriptCheckResult.error.message}`);
          continue;
        }
        if (sharedScriptCheckResult.status !== 0) {
          const detail = (sharedScriptCheckResult.stderr || sharedScriptCheckResult.stdout || `${bashBin} -n failed`).trim();
          onFail(
            absFile,
            `line ${freshnessRun.line}: job "${jobId}" bash syntax error in "${SHARED_FRESHNESS_SCRIPT}":\n${detail}`,
          );
        }
        continue;
      }

      const caseList = extractFreshnessCasePatterns(freshnessRun.value);
      if (!caseList || caseList.length === 0) {
        onFail(
          absFile,
          `line ${freshnessRun.line}: job "${jobId}" could not extract "case" patterns from "Check commit freshness" step`,
        );
        continue;
      }
      const casePatterns = new Set(caseList);

      const missingInCase = [...ignoredPatterns].filter((p) => !casePatterns.has(p)).sort();
      const extraInCase = [...casePatterns].filter((p) => !ignoredPatterns.has(p)).sort();

      if (missingInCase.length > 0) {
        onFail(
          absFile,
          `line ${freshnessRun.line}: job "${jobId}" "Check commit freshness" case patterns missing on.push.paths-ignore entries: ${missingInCase.join(', ')}`,
        );
      }
      if (extraInCase.length > 0) {
        onFail(
          absFile,
          `line ${freshnessRun.line}: job "${jobId}" "Check commit freshness" case patterns have extra entries not in on.push.paths-ignore: ${extraInCase.join(', ')}`,
        );
      }
    }
  }
}

export function checkYamlFile(
  filePath,
  {
    root = ROOT,
    report,
    env = process.env,
    ci = Boolean(env.CI),
    bashBin = 'bash',
    shBin = 'sh',
    shellState = { missingBins: new Set() },
  } = {},
) {
  const localErrors = [];
  const onFail = report || ((f, msg) => localErrors.push(`${relative(root, f)}: ${msg}`));
  const absFile = resolve(root, filePath);
  if (!isContainedRegularFile(absFile, root)) {
    onFail(absFile, 'YAML file does not exist or is not a contained regular file');
    return localErrors;
  }

  const src = readFileSync(absFile, 'utf8');
  const { ast, errors: parseErrors } = parseYamlDocument(src);
  for (const err of parseErrors) {
    onFail(absFile, err);
  }

  const relPath = relative(root, absFile).replace(/\\/g, '/');
  if (relPath.startsWith('.github/workflows/') && parseErrors.length === 0) {
    validateWorkflowAst(ast, absFile, relPath, {
      root,
      onFail,
      env,
      ci,
      bashBin,
      shBin,
      shellState,
    });
  }

  return localErrors;
}

export function checkYamlFiles(yamlFilesOrOpts, maybeOpts) {
  const hasExplicitFiles = Array.isArray(yamlFilesOrOpts);
  const opts = hasExplicitFiles ? (maybeOpts || {}) : (yamlFilesOrOpts || {});
  const {
    root = ROOT,
    report,
    env = process.env,
    ci = Boolean(env.CI),
    bashBin = 'bash',
    shBin = 'sh',
  } = opts;
  const localErrors = [];
  const onFail = report || ((f, msg) => localErrors.push(`${relative(root, f)}: ${msg}`));
  const yamlFiles = hasExplicitFiles ? yamlFilesOrOpts : discoverYamlFiles(root);
  if (yamlFiles.length === 0) return { count: 0, errors: localErrors };

  const shellState = { missingBins: new Set() };
  for (const yamlFile of yamlFiles) {
    checkYamlFile(yamlFile, {
      root,
      report: onFail,
      env,
      ci,
      bashBin,
      shBin,
      shellState,
    });
  }
  return { count: yamlFiles.length, errors: localErrors };
}

// 10. Zero-dependency .editorconfig parser and validator.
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

// 11. Shared single-file dispatcher and staged-only pre-commit validator.
export async function validateFiles(
  files,
  {
    root = ROOT,
    report,
    pycachePrefix,
    env = process.env,
    ci = Boolean(env.CI),
    pythonBin = 'python3',
    bashBin = 'bash',
    shBin = 'sh',
  } = {},
) {
  const localErrors = [];
  const onFail = report || ((f, msg) => localErrors.push(`${relative(root, f)}: ${msg}`));

  const jsList = [];
  const jsonList = [];
  const cssList = [];
  const pyList = [];
  const yamlList = [];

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
    } else if (lower.endsWith('.yml') || lower.endsWith('.yaml')) {
      yamlList.push(file);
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
    checkPythonFiles(pyList, { root, report: onFail, pycachePrefix, env, ci, pythonBin });
  }
  if (yamlList.length > 0) {
    checkYamlFiles(yamlList, { root, report: onFail, env, ci, bashBin, shBin });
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
    lower.endsWith('.py') ||
    lower.endsWith('.yml') ||
    lower.endsWith('.yaml')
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

function normalizeIndexAssetPath(rawRef) {
  const clean = rawRef.split(/[?#]/)[0];
  if (!clean || clean.startsWith('/')) return null;
  const normalized = posix.normalize(clean.replace(/\\/g, '/'));
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    return null;
  }
  return normalized;
}

function isRegularIndexFile(indexMap, indexPath) {
  if (!indexPath) return false;
  const entries = indexMap.get(indexPath);
  if (!entries || entries.length !== 1 || entries[0].stage !== '0') return false;
  return REGULAR_FILE_MODES.has(entries[0].mode);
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
  bashBin = 'bash',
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
    ['diff', '--cached', '--name-status', '-z', '--no-renames'],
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
  const deletedPaths = [];
  const deletedPathSet = new Set();
  const diffTokens = splitNulBuffer(diffRes.stdout);
  for (let i = 0; i < diffTokens.length; ) {
    const status = diffTokens[i++];
    if (!status) continue;
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldPath = diffTokens[i++];
      const newPath = diffTokens[i++];
      if (status.startsWith('R') && oldPath && !deletedPathSet.has(oldPath)) {
        deletedPathSet.add(oldPath);
        deletedPaths.push(oldPath);
      }
      if (newPath && !stagedPathSet.has(newPath)) {
        stagedPathSet.add(newPath);
        stagedPaths.push(newPath);
      }
      continue;
    }
    const p = diffTokens[i++];
    if (!p) continue;
    if (status === 'D') {
      if (!deletedPathSet.has(p)) {
        deletedPathSet.add(p);
        deletedPaths.push(p);
      }
    } else if (!stagedPathSet.has(p)) {
      stagedPathSet.add(p);
      stagedPaths.push(p);
    }
  }
  if (stagedPaths.length === 0 && deletedPaths.length === 0) return localErrors;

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

    // Preserve index scripts/check-deploy-freshness.sh when .github/workflows/ci.yml is staged alone.
    if (stagedPathSet.has('.github/workflows/ci.yml') && !stagedPathSet.has(SHARED_FRESHNESS_SCRIPT)) {
      const freshnessEntries = indexMap.get(SHARED_FRESHNESS_SCRIPT);
      if (freshnessEntries && freshnessEntries.length === 1 && freshnessEntries[0].stage === '0'
        && REGULAR_FILE_MODES.has(freshnessEntries[0].mode)) {
        const blob = readBlob(freshnessEntries[0].oid);
        if (blob.ok) {
          const dest = join(stagedDir, SHARED_FRESHNESS_SCRIPT);
          mkdirSync(dirname(dest), { recursive: true });
          writeFileSync(dest, blob.data);
        }
      }
    }

    for (const relPath of deletedPaths) {
      if (REQUIRED_CORE_FILES.has(relPath)) {
        localErrors.push(`${relPath}: cannot delete required core file`);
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
    let stagedIndexHtml = null;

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
      const isSwMarkerTarget = relPath === 'sw.js';
      const isIndexHtmlTarget = relPath === 'index.html';

      if (!needsEditorConfig && !isShellScript && !needsCodeSyntax && !isSwMarkerTarget && !isIndexHtmlTarget) {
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

      if (isSwMarkerTarget) {
        const swSrc = blob.data.toString('utf8');
        if (!swSrc.includes(SW_CACHE_MARKER)) {
          localErrors.push(`sw.js: missing required deploy cache marker: ${SW_CACHE_MARKER}`);
        }
      }

      if (isIndexHtmlTarget) {
        stagedIndexHtml = blob.data.toString('utf8');
      }

      if (isShellScript) {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, blob.data);
        const bin = BASH_SHEBANG_RE.test(blob.data.toString('utf8')) ? bashBin : shBin;
        const shRes = spawnSync(bin, ['-n', '--', target], {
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

    if (stagedPathSet.has('index.html') || deletedPaths.length > 0) {
      let htmlToValidate = stagedIndexHtml;
      if (htmlToValidate === null && !stagedPathSet.has('index.html')) {
        const htmlEntries = indexMap.get('index.html');
        if (htmlEntries && htmlEntries.length > 0) {
          if (htmlEntries.length !== 1 || htmlEntries[0].stage !== '0') {
            localErrors.push('index.html: unmerged index entry (resolve conflicts before committing)');
          } else if (!REGULAR_FILE_MODES.has(htmlEntries[0].mode)) {
            localErrors.push(
              `index.html: unsupported index mode ${htmlEntries[0].mode} (expected regular file 100644 or 100755)`,
            );
          } else {
            const htmlBlob = readBlob(htmlEntries[0].oid);
            if (!htmlBlob.ok) {
              localErrors.push(`index.html: failed to read index blob ${htmlEntries[0].oid}: ${htmlBlob.error}`);
            } else {
              htmlToValidate = htmlBlob.data.toString('utf8');
            }
          }
        }
      }
      if (htmlToValidate !== null) {
        validateIndexHtmlContent(htmlToValidate, {
          checkLocalPath: (ref) => isRegularIndexFile(indexMap, normalizeIndexAssetPath(ref)),
          onFail: (msg) => localErrors.push(`index.html: ${msg}`),
          missingTargetSuffix: 'does not exist as a regular file in git index',
        });
      }
    }

    if (targetsToValidate.length > 0) {
      const report = (file, msg) => localErrors.push(`${relative(stagedDir, file)}: ${msg}`);
      await validateFiles(targetsToValidate, {
        root: stagedDir,
        report,
        env,
        pythonBin,
        bashBin,
        shBin,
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
  const { count: yamlCount } = checkYamlFiles({ root: ROOT, report: fail });
  const { count: editorConfigCount } = checkEditorConfig({ root: ROOT, report: fail });

  if (errors.length > 0) {
    for (const err of errors) console.error(`FAIL ${err}`);
    console.error(`Static check failed with ${errors.length} error(s)`);
    process.exit(1);
  }

  console.log(
    `${jsFiles.length - syntaxFailed}/${jsFiles.length} JS/MJS/CJS files, `
    + `${jsonCount} JSON files, ${cssCount} CSS files, ${pyCount} Python files, `
    + `${shellCount} shell scripts, ${yamlCount} YAML files, ${editorConfigCount} EditorConfig-checked files, `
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
