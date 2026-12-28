#!/usr/bin/env node
// Pre-upload verification for the packaged _site/ directory.
// Checks that every local asset referenced by _site/index.html and
// _site/manifest.webmanifest uses a relative URL and exists inside _site/,
// then serves _site/ under /solistation/ and verifies HTTP 200 responses and
// expected Content-Type headers for core entrypoints and referenced assets.
import http from 'node:http';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandler } from '../serve-handler.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const IGNORED_SCHEMES = /^(?:https?:|data:|mailto:|tel:|javascript:|blob:)/i;

function isInside(root, candidate) {
  return candidate === root || candidate.startsWith(root + sep);
}

function stripQueryAndHash(ref) {
  return ref.split(/[?#]/, 1)[0];
}

export function extractHtmlReferences(html) {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');
  const refs = [];

  const attrRe = /\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  for (const match of withoutComments.matchAll(attrRe)) {
    const value = (match[1] ?? match[2] ?? '').trim();
    if (value) refs.push({ source: 'index.html', value });
  }

  const importMapRe = /<script\b[^>]*\btype\s*=\s*(?:"importmap"|'importmap')[^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of withoutComments.matchAll(importMapRe)) {
    let parsed;
    try {
      parsed = JSON.parse(match[1]);
    } catch (err) {
      throw new Error(`Invalid importmap JSON in index.html: ${err.message}`);
    }
    if (parsed.imports && typeof parsed.imports === 'object') {
      for (const [specifier, target] of Object.entries(parsed.imports)) {
        if (typeof target === 'string' && target.trim()) {
          refs.push({ source: `index.html (importmap "${specifier}")`, value: target.trim() });
        }
      }
    }
    if (parsed.scopes && typeof parsed.scopes === 'object') {
      for (const [scopeKey, mapping] of Object.entries(parsed.scopes)) {
        if (!mapping || typeof mapping !== 'object') continue;
        for (const [specifier, target] of Object.entries(mapping)) {
          if (typeof target === 'string' && target.trim()) {
            refs.push({ source: `index.html (importmap scope "${scopeKey}" "${specifier}")`, value: target.trim() });
          }
        }
      }
    }
  }

  return refs;
}

export function extractManifestReferences(manifestText) {
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch (err) {
    throw new Error(`Invalid JSON in manifest.webmanifest: ${err.message}`);
  }
  const refs = [];
  if (typeof manifest.start_url === 'string' && manifest.start_url.trim()) {
    refs.push({ source: 'manifest.webmanifest (start_url)', value: manifest.start_url.trim(), allowDirectory: true });
  }
  if (typeof manifest.scope === 'string' && manifest.scope.trim()) {
    refs.push({ source: 'manifest.webmanifest (scope)', value: manifest.scope.trim(), allowDirectory: true });
  }
  if (Array.isArray(manifest.icons)) {
    manifest.icons.forEach((icon, idx) => {
      if (typeof icon?.src === 'string' && icon.src.trim()) {
        refs.push({ source: `manifest.webmanifest (icons[${idx}].src)`, value: icon.src.trim() });
      }
    });
  }
  if (Array.isArray(manifest.screenshots)) {
    manifest.screenshots.forEach((shot, idx) => {
      if (typeof shot?.src === 'string' && shot.src.trim()) {
        refs.push({ source: `manifest.webmanifest (screenshots[${idx}].src)`, value: shot.src.trim() });
      }
    });
  }
  return refs;
}

function validateReferences(siteDir, refs) {
  const errors = [];
  const localAssetPaths = new Set();

  for (const ref of refs) {
    const { source, value, allowDirectory = false } = ref;
    if (!value || value.startsWith('#') || IGNORED_SCHEMES.test(value)) continue;

    if (value.startsWith('/')) {
      errors.push(`Root-absolute URL not allowed in ${source}: "${value}"`);
      continue;
    }

    const clean = stripQueryAndHash(value);
    if (!clean) continue;

    const resolved = resolve(siteDir, clean);
    if (!isInside(siteDir, resolved)) {
      errors.push(`Reference escapes site root in ${source}: "${value}"`);
      continue;
    }

    let st;
    try {
      st = statSync(resolved);
    } catch {
      errors.push(`Missing asset referenced by ${source}: "${value}"`);
      continue;
    }

    if (st.isDirectory()) {
      if (!allowDirectory) {
        errors.push(`Asset reference points to directory instead of file in ${source}: "${value}"`);
        continue;
      }
      const indexFile = join(resolved, 'index.html');
      try {
        if (!statSync(indexFile).isFile()) errors.push(`Directory reference missing index.html in ${source}: "${value}"`);
      } catch {
        errors.push(`Directory reference missing index.html in ${source}: "${value}"`);
      }
      continue;
    }

    if (!st.isFile()) {
      errors.push(`Asset reference is not a regular file in ${source}: "${value}"`);
      continue;
    }

    const rel = relative(siteDir, resolved).split(sep).join('/');
    localAssetPaths.add(rel);
  }

  return { errors, localAssetPaths };
}

function createSubpathServer(siteDir, subpath) {
  const prefix = subpath.endsWith('/') ? subpath.slice(0, -1) : subpath;
  const handler = createHandler(siteDir);
  return http.createServer((req, res) => {
    const url = req.url || '/';
    if (url === prefix) {
      res.writeHead(302, { Location: `${prefix}/` });
      return res.end();
    }
    if (!url.startsWith(`${prefix}/`)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    req.url = url.slice(prefix.length) || '/';
    return handler(req, res);
  });
}

export async function verifySite({
  siteDir = join(REPO_ROOT, '_site'),
  subpath = '/solistation',
  expectedSha = process.env.GITHUB_SHA || '',
} = {}) {
  const resolvedSite = resolve(siteDir);
  const errors = [];

  let indexHtml = '';
  let manifestText = '';
  try {
    indexHtml = readFileSync(join(resolvedSite, 'index.html'), 'utf8');
  } catch {
    errors.push(`Missing required file: ${join(resolvedSite, 'index.html')}`);
  }
  try {
    manifestText = readFileSync(join(resolvedSite, 'manifest.webmanifest'), 'utf8');
  } catch {
    errors.push(`Missing required file: ${join(resolvedSite, 'manifest.webmanifest')}`);
  }

  const allRefs = [];
  if (indexHtml) {
    try {
      allRefs.push(...extractHtmlReferences(indexHtml));
    } catch (err) {
      errors.push(err.message);
    }
  }
  if (manifestText) {
    try {
      allRefs.push(...extractManifestReferences(manifestText));
    } catch (err) {
      errors.push(err.message);
    }
  }

  const { errors: refErrors, localAssetPaths } = validateReferences(resolvedSite, allRefs);
  errors.push(...refErrors);

  const normalizedSubpath = subpath.startsWith('/') ? subpath.replace(/\/+$/, '') : `/${subpath.replace(/\/+$/, '')}`;
  const server = createSubpathServer(resolvedSite, normalizedSubpath);
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });

  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}${normalizedSubpath}/`;

  const coreChecks = [
    { path: '', typePattern: /text\/html/i },
    { path: 'manifest.webmanifest', typePattern: /application\/manifest\+json/i },
    { path: 'styles.css', typePattern: /text\/css/i },
    { path: 'sw.js', typePattern: /javascript/i, checkSwStamp: true },
    { path: 'src/main.js', typePattern: /javascript/i },
    { path: 'vendor/three/three.module.min.js', typePattern: /javascript/i },
    { path: 'icon.svg', typePattern: /image\/svg\+xml/i },
  ];

  const checkedPaths = new Set();
  try {
    // Confirm requests outside the subpath 404 (matches subpath hosting).
    const rootRes = await fetch(`http://127.0.0.1:${port}/styles.css`);
    if (rootRes.status !== 404) {
      errors.push(`Expected 404 outside subpath for /styles.css, got ${rootRes.status}`);
    }

    for (const check of coreChecks) {
      checkedPaths.add(check.path);
      const url = new URL(check.path, baseUrl);
      const res = await fetch(url);
      const contentType = res.headers.get('content-type') || '';
      if (res.status !== 200) {
        errors.push(`Expected HTTP 200 for ${url.pathname}, got ${res.status}`);
        continue;
      }
      if (!check.typePattern.test(contentType)) {
        errors.push(`Unexpected Content-Type for ${url.pathname}: "${contentType}"`);
      }
      if (check.checkSwStamp) {
        const body = await res.text();
        const stampMatch = body.match(/const CACHE = '(solistation-[0-9a-f]{12})';/);
        if (!stampMatch) {
          errors.push(`Stamped cache constant (solistation-<12-hex>) not found in ${url.pathname}`);
        } else if (expectedSha) {
          const want = `solistation-${expectedSha.trim().slice(0, 12).toLowerCase()}`;
          if (stampMatch[1] !== want) {
            errors.push(`Expected cache constant "${want}" in ${url.pathname}, found "${stampMatch[1]}"`);
          }
        }
      }
    }

    for (const relPath of localAssetPaths) {
      if (checkedPaths.has(relPath)) continue;
      const url = new URL(relPath, baseUrl);
      const res = await fetch(url);
      if (res.status !== 200) {
        errors.push(`Expected HTTP 200 for referenced asset ${url.pathname}, got ${res.status}`);
      }
    }
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }

  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }

  return {
    siteDir: resolvedSite,
    subpath: normalizedSubpath,
    checkedAssets: localAssetPaths.size,
  };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dir' && i + 1 < argv.length) opts.siteDir = argv[++i];
    else if (arg === '--subpath' && i + 1 < argv.length) opts.subpath = argv[++i];
    else if (arg === '--sha' && i + 1 < argv.length) opts.expectedSha = argv[++i];
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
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
  try {
    const result = await verifySite(parseArgs(process.argv.slice(2)));
    console.log(`verify-site ok (${result.siteDir} under ${result.subpath}/, ${result.checkedAssets} referenced assets verified)`);
  } catch (err) {
    console.error(`verify-site failed:\n${err.message}`);
    process.exit(1);
  }
}
