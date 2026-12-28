#!/usr/bin/env node
// Zero-dependency deploy helper: walks static ES module imports from src/main.js
// and injects <link rel="modulepreload"> hints into index.html (e.g. _site/index.html).
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const START_MARKER = '  <!-- modulepreload:start -->';
const END_MARKER = '  <!-- modulepreload:end -->';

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

export function collectModuleGraph(siteDir, entryRel = 'src/main.js', importMap = {}) {
  const root = resolve(siteDir);
  const entryAbs = resolve(root, entryRel);
  if (!existsSync(entryAbs)) {
    throw new Error(`Entry module not found: ${entryAbs}`);
  }

  const visited = new Set();
  const bareTargets = new Set();
  const queue = [entryAbs];

  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current)) continue;
    visited.add(current);

    const source = readFileSync(current, 'utf8');
    for (const spec of extractStaticSpecifiers(source)) {
      if (Object.prototype.hasOwnProperty.call(importMap, spec)) {
        const mapped = resolve(root, importMap[spec]);
        if (!existsSync(mapped)) {
          throw new Error(`Import map target not found for "${spec}": ${mapped}`);
        }
        bareTargets.add(mapped);
        continue;
      }
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const target = resolve(dirname(current), spec);
        if (!existsSync(target)) {
          throw new Error(`Static import "${spec}" from ${relative(root, current)} not found: ${target}`);
        }
        if (!visited.has(target)) queue.push(target);
      }
    }
  }

  const toHref = (absPath) => './' + relative(root, absPath).split(sep).join('/');
  const ordered = [];
  const seenHref = new Set();
  const add = (absPath) => {
    const href = toHref(absPath);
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

export function injectModulePreloads(html, hrefs) {
  const block = [
    START_MARKER,
    ...hrefs.map((href) => `  <link rel="modulepreload" href="${href}" />`),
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

export function injectIntoSite(siteDir, entryRel = 'src/main.js') {
  const indexPath = resolve(siteDir, 'index.html');
  const html = readFileSync(indexPath, 'utf8');
  const importMap = parseImportMap(html);
  const hrefs = collectModuleGraph(siteDir, entryRel, importMap);
  const updated = injectModulePreloads(html, hrefs);
  writeFileSync(indexPath, updated, 'utf8');
  return hrefs;
}

const isMainEntry = (argv1, metaUrl) => {
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  try {
    return realpathSync(argv1) === realpathSync(selfPath);
  } catch {
    return resolve(argv1) === selfPath;
  }
};

if (isMainEntry(process.argv[1], import.meta.url)) {
  const siteDir = process.argv[2] || '_site';
  const entryRel = process.argv[3] || 'src/main.js';
  const hrefs = injectIntoSite(siteDir, entryRel);
  console.log(`Injected ${hrefs.length} modulepreload hints into ${resolve(siteDir, 'index.html')}`);
}
