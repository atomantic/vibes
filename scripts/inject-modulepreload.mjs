#!/usr/bin/env node
// Zero-dependency deploy helper: walks static ES module imports from src/main.js
// and injects <link rel="modulepreload"> hints into index.html (e.g. _site/index.html).
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { isMainEntry } from './cli.mjs';

const START_MARKER = '  <!-- modulepreload:start -->';
const END_MARKER = '  <!-- modulepreload:end -->';
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const UNSAFE_HREF_RE = /[\x00-\x20\x7f"'<>`\\]/;
// Additional entry modules preloaded alongside src/main.js so the default
// title-first Sky Run boot fetches skyRun.js and its static graph in one wave.
export const TITLE_PRELOAD_ENTRIES = ['src/skyRun.js'];

const isInsideRoot = (realRoot, candidate) => candidate === realRoot || candidate.startsWith(realRoot + sep);
const hasDotSegment = (relPath) => relPath.split(sep).some((seg) => seg.startsWith('.'));

function validateRelativeSpec(spec, label) {
  if (typeof spec !== 'string' || !spec || spec.includes('\0') || SCHEME_RE.test(spec) || spec.startsWith('//')) {
    throw new Error(`Unsafe module specifier (${label}): ${String(spec)}`);
  }
}

function escapeHtmlAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isSafePreloadHref(href) {
  return typeof href === 'string'
    && (href.startsWith('./') || (href.startsWith('/') && !href.startsWith('//')))
    && !SCHEME_RE.test(href)
    && !UNSAFE_HREF_RE.test(href);
}

function toSafeHref(realRoot, absRealPath) {
  const rel = relative(realRoot, absRealPath);
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || hasDotSegment(rel)) {
    throw new Error(`Module path outside root boundary: ${absRealPath}`);
  }
  return './' + rel.split(sep).map(encodeURIComponent).join('/');
}

function resolveConfinedSync(realRoot, baseDir, specPath, label) {
  validateRelativeSpec(specPath, label);
  const candidate = resolve(baseDir, specPath);
  if (!isInsideRoot(realRoot, candidate) || !existsSync(candidate)) {
    throw new Error(`Module path not found or outside root (${label}): ${specPath}`);
  }
  const real = realpathSync(candidate);
  const rel = relative(realRoot, real);
  if (!isInsideRoot(realRoot, real) || !rel || hasDotSegment(rel)) {
    throw new Error(`Module realpath escapes root boundary (${label}): ${specPath}`);
  }
  return real;
}

async function resolveConfinedAsync(realRoot, baseDir, specPath, label) {
  validateRelativeSpec(specPath, label);
  const candidate = resolve(baseDir, specPath);
  if (!isInsideRoot(realRoot, candidate)) {
    throw new Error(`Module path outside root (${label}): ${specPath}`);
  }
  const real = await realpath(candidate);
  const rel = relative(realRoot, real);
  if (!isInsideRoot(realRoot, real) || !rel || hasDotSegment(rel)) {
    throw new Error(`Module realpath escapes root boundary (${label}): ${specPath}`);
  }
  const st = await stat(real);
  if (!st.isFile()) {
    throw new Error(`Module target is not a file (${label}): ${specPath}`);
  }
  return { real, st };
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

export function parseImportMap(html) {
  const match = html.match(/<script\s+type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match) return {};
  try {
    const parsed = JSON.parse(match[1]);
    return parsed && typeof parsed.imports === 'object' && parsed.imports !== null ? parsed.imports : {};
  } catch {
    return {};
  }
}

export function extractStaticSpecifiers(source) {
  const cleaned = stripComments(source);
  const specs = [];
  const re = /(?:^|[;\n])\s*(?:import\s+(?:[^'"`;]*?\s+from\s+)?|export\s+[^'"`;]*?\s+from\s+)['"]([^'"]+)['"]/g;
  for (const m of cleaned.matchAll(re)) {
    specs.push(m[1]);
  }
  return specs;
}

function orderModuleHrefs(realRoot, bareTargets, visited) {
  const ordered = [];
  const seenHref = new Set();
  const add = (absPath) => {
    const href = toSafeHref(realRoot, absPath);
    if (!seenHref.has(href)) {
      seenHref.add(href);
      ordered.push(href);
    }
  };
  // Preload import-map dependencies (e.g. three.module.min.js) and the entry module first.
  for (const absPath of bareTargets) add(absPath);
  for (const absPath of visited) add(absPath);
  return ordered;
}

export function collectModuleGraph(siteDir, entryRel = 'src/main.js', importMap = {}, options = {}) {
  const realRoot = realpathSync(resolve(siteDir));
  const entries = Array.isArray(entryRel) ? entryRel : [entryRel];
  const queue = entries.map((rel) => resolveConfinedSync(realRoot, realRoot, rel, 'entry'));
  const extraEntries = Array.isArray(options?.extraEntries) ? options.extraEntries : [];
  for (const extraRel of extraEntries) {
    validateRelativeSpec(extraRel, 'extra-entry');
    const candidate = resolve(realRoot, extraRel);
    if (!isInsideRoot(realRoot, candidate)) {
      throw new Error(`Module path outside root (extra-entry): ${extraRel}`);
    }
    if (!existsSync(candidate)) continue;
    queue.push(resolveConfinedSync(realRoot, realRoot, extraRel, 'extra-entry'));
  }

  const visited = new Set();
  const bareTargets = new Set();

  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current)) continue;
    visited.add(current);

    const source = readFileSync(current, 'utf8');
    for (const spec of extractStaticSpecifiers(source)) {
      if (Object.prototype.hasOwnProperty.call(importMap, spec)) {
        const mapped = resolveConfinedSync(realRoot, realRoot, importMap[spec], `importmap:${spec}`);
        bareTargets.add(mapped);
        continue;
      }
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const target = resolveConfinedSync(realRoot, dirname(current), spec, relative(realRoot, current));
        if (!visited.has(target)) queue.push(target);
      }
    }
  }

  return orderModuleHrefs(realRoot, bareTargets, visited);
}

export async function collectModuleGraphAsync(siteDir, entryRel = 'src/main.js', importMap = {}, options = {}) {
  const realRoot = await realpath(resolve(siteDir));
  const entries = Array.isArray(entryRel) ? entryRel : [entryRel];
  const queue = [];
  for (const rel of entries) {
    queue.push(await resolveConfinedAsync(realRoot, realRoot, rel, 'entry'));
  }
  const extraEntries = Array.isArray(options?.extraEntries) ? options.extraEntries : [];
  for (const extraRel of extraEntries) {
    try {
      queue.push(await resolveConfinedAsync(realRoot, realRoot, extraRel, 'extra-entry'));
    } catch (err) {
      if (err?.code === 'ENOENT') continue;
      throw err;
    }
  }

  const visited = new Set();
  const bareTargets = new Set();
  const fileStats = new Map();

  while (queue.length > 0) {
    const { real: current, st } = queue.shift();
    if (visited.has(current)) continue;
    visited.add(current);
    fileStats.set(current, { real: current, size: st.size, mtimeMs: st.mtimeMs });

    const source = await readFile(current, 'utf8');
    for (const spec of extractStaticSpecifiers(source)) {
      if (Object.prototype.hasOwnProperty.call(importMap, spec)) {
        const mapped = await resolveConfinedAsync(realRoot, realRoot, importMap[spec], `importmap:${spec}`);
        bareTargets.add(mapped.real);
        fileStats.set(mapped.real, { real: mapped.real, size: mapped.st.size, mtimeMs: mapped.st.mtimeMs });
        continue;
      }
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const target = await resolveConfinedAsync(realRoot, dirname(current), spec, relative(realRoot, current));
        if (!visited.has(target.real)) queue.push(target);
      }
    }
  }

  return {
    hrefs: orderModuleHrefs(realRoot, bareTargets, visited),
    files: [...fileStats.values()],
  };
}

export function injectModulePreloads(html, hrefs) {
  const safeHrefs = hrefs.map((href) => {
    if (!isSafePreloadHref(href)) {
      throw new Error(`Unsafe modulepreload href: ${String(href)}`);
    }
    return escapeHtmlAttr(href);
  });
  const block = [
    START_MARKER,
    ...safeHrefs.map((href) => `  <link rel="modulepreload" href="${href}" />`),
    END_MARKER,
  ].join('\n');

  const markerRe = /\s*<!-- modulepreload:start -->[\s\S]*?<!-- modulepreload:end -->/;
  if (markerRe.test(html)) {
    return html.replace(markerRe, `\n${block}`);
  }

  const importMapEnd = html.match(/(<script\s+type=["']importmap["'][^>]*>[\s\S]*?<\/script>)/i);
  if (importMapEnd) {
    return html.replace(importMapEnd[1], `${importMapEnd[1]}\n${block}`);
  }

  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${block}\n</head>`);
  }

  throw new Error('Could not find <script type="importmap"> or </head> in index.html');
}

export function injectIntoSite(siteDir, entryRel = 'src/main.js', options = { extraEntries: TITLE_PRELOAD_ENTRIES }) {
  const indexPath = resolve(siteDir, 'index.html');
  const html = readFileSync(indexPath, 'utf8');
  const importMap = parseImportMap(html);
  const hrefs = collectModuleGraph(siteDir, entryRel, importMap, options);
  const updated = injectModulePreloads(html, hrefs);
  writeFileSync(indexPath, updated, 'utf8');
  return hrefs;
}

if (isMainEntry(process.argv[1], import.meta.url)) {
  const siteDir = process.argv[2] || '_site';
  const entryRel = process.argv[3] || 'src/main.js';
  const hrefs = injectIntoSite(siteDir, entryRel);
  console.log(`Injected ${hrefs.length} modulepreload hints into ${resolve(siteDir, 'index.html')}`);
}
