#!/usr/bin/env node
// Shared zero-dependency site builder for GitHub Pages (_site/).
// Copies the single manifest of deployable files and stamps _site/sw.js with
// the target commit SHA so every deploy rotates the offline cache key.
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { injectIntoSite } from './inject-modulepreload.mjs';

export const REPO_ROOT = resolve(import.meta.dirname, '..');

export const SITE_ENTRIES = [
  'index.html',
  'styles.css',
  'sw.js',
  'manifest.webmanifest',
  'icon.svg',
  'LICENSE',
  'src',
  'vendor',
];

const SITE_ENTRY_SET = new Set(SITE_ENTRIES);
const DEV_CACHE_LINE = "const CACHE = 'solistation-dev';";
const STAMPED_CACHE_RE = /const CACHE = 'solistation-[0-9a-f]{12}';/;

function isSameOrInside(parent, candidate) {
  const rel = relative(parent, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function isStrictlyInside(parent, candidate) {
  const rel = relative(parent, candidate);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function resolveCanonicalPath(targetPath) {
  const abs = resolve(targetPath);
  const missingSegments = [];
  let current = abs;
  while (true) {
    try {
      const real = realpathSync(current);
      return missingSegments.length > 0 ? join(real, ...missingSegments.reverse()) : real;
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
      const parent = dirname(current);
      if (parent === current) return abs;
      missingSegments.push(basename(current));
      current = parent;
    }
  }
}

function isGeneratedSiteDir(dirPath) {
  const entries = readdirSync(dirPath);
  if (entries.length === 0) return true;
  for (const name of entries) {
    if (!SITE_ENTRY_SET.has(name)) return false;
  }
  const swPath = join(dirPath, 'sw.js');
  try {
    const st = lstatSync(swPath);
    if (!st.isFile()) return false;
    const swSrc = readFileSync(swPath, 'utf8');
    return STAMPED_CACHE_RE.test(swSrc);
  } catch {
    return false;
  }
}

export function validateOutDir(rootDir, outDir) {
  const realRoot = realpathSync(resolve(rootDir));
  const resolvedOut = resolve(outDir);
  const realTmp = realpathSync(tmpdir());

  let existingStat = null;
  try {
    existingStat = lstatSync(resolvedOut);
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }

  if (existingStat) {
    if (existingStat.isSymbolicLink()) {
      throw new Error(`Unsafe output directory "${resolvedOut}": symlinks are not allowed`);
    }
    if (!existingStat.isDirectory()) {
      throw new Error(`Unsafe output directory "${resolvedOut}": path exists and is not a directory`);
    }
  }

  const realOut = resolveCanonicalPath(resolvedOut);

  if (isSameOrInside(realOut, realRoot)) {
    throw new Error(
      `Unsafe output directory "${resolvedOut}": cannot be the repository root or an ancestor of it`
    );
  }

  if (!isStrictlyInside(realRoot, realOut) && !isStrictlyInside(realTmp, realOut)) {
    throw new Error(
      `Unsafe output directory "${resolvedOut}": must be strictly inside "${realRoot}" or "${realTmp}"`
    );
  }

  const protectedPaths = ['.git', ...SITE_ENTRIES];
  for (const entry of protectedPaths) {
    const protectedReal = resolveCanonicalPath(join(realRoot, entry));
    if (isSameOrInside(protectedReal, realOut) || isSameOrInside(realOut, protectedReal)) {
      throw new Error(
        `Unsafe output directory "${resolvedOut}": overlaps protected source path "${entry}"`
      );
    }
  }

  if (existingStat && !isGeneratedSiteDir(resolvedOut)) {
    throw new Error(
      `Unsafe output directory "${resolvedOut}": refusing to remove unrelated non-empty directory`
    );
  }

  return { realRoot, resolvedOut };
}

export function resolveShortSha(explicitSha, rootDir = REPO_ROOT) {
  let raw = explicitSha || process.env.GITHUB_SHA || '';
  if (!raw) {
    const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: rootDir, encoding: 'utf8' });
    if (git.status === 0) raw = git.stdout.trim();
  }
  const shortSha = raw.trim().slice(0, 12).toLowerCase();
  if (!/^[0-9a-f]{12}$/.test(shortSha)) {
    throw new Error(`Invalid commit SHA "${raw}": expected at least 12 hexadecimal characters`);
  }
  return shortSha;
}

export function buildSite({
  rootDir = REPO_ROOT,
  outDir = join(rootDir, '_site'),
  sha,
} = {}) {
  const resolvedRoot = resolve(rootDir);
  const resolvedOut = resolve(outDir);
  const shortSha = resolveShortSha(sha, resolvedRoot);
  const cacheName = `solistation-${shortSha}`;

  validateOutDir(resolvedRoot, resolvedOut);

  // Validate all required source entries and sw.js stamping before deleting anything.
  for (const entry of SITE_ENTRIES) {
    const srcPath = join(resolvedRoot, entry);
    try {
      statSync(srcPath);
    } catch {
      throw new Error(`Missing required site entry: ${entry}`);
    }
  }

  const srcSwPath = join(resolvedRoot, 'sw.js');
  const swSrc = readFileSync(srcSwPath, 'utf8');
  const matches = swSrc.split(DEV_CACHE_LINE).length - 1;
  if (matches !== 1) {
    throw new Error(`Expected exactly 1 occurrence of "${DEV_CACHE_LINE}" in sw.js, found ${matches}`);
  }
  const stampedLine = `const CACHE = '${cacheName}';`;
  const stampedSrc = swSrc.replace(DEV_CACHE_LINE, stampedLine);
  if (!stampedSrc.includes(stampedLine)) {
    throw new Error(`Failed to stamp "${stampedLine}" into sw.js`);
  }

  rmSync(resolvedOut, { recursive: true, force: true });
  mkdirSync(resolvedOut, { recursive: true });

  for (const entry of SITE_ENTRIES) {
    cpSync(join(resolvedRoot, entry), join(resolvedOut, entry), { recursive: true });
  }

  const swPath = join(resolvedOut, 'sw.js');
  writeFileSync(swPath, stampedSrc, 'utf8');

  const syntax = spawnSync(process.execPath, ['--check', swPath], { encoding: 'utf8' });
  if (syntax.status !== 0) {
    throw new Error(`Syntax check failed for ${swPath}: ${syntax.stderr || syntax.stdout}`);
  }

  const modulePreloads = injectIntoSite(resolvedOut);

  return { outDir: resolvedOut, shortSha, cacheName, entries: [...SITE_ENTRIES], modulePreloads };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--sha' && i + 1 < argv.length) opts.sha = argv[++i];
    else if (arg === '--out' && i + 1 < argv.length) opts.outDir = argv[++i];
    else if (arg === '--root' && i + 1 < argv.length) opts.rootDir = argv[++i];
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
    const result = buildSite(parseArgs(process.argv.slice(2)));
    console.log(`Built ${result.outDir} (${result.entries.length} entries, cache=${result.cacheName})`);
  } catch (err) {
    console.error(`build-site failed: ${err.message}`);
    process.exit(1);
  }
}
