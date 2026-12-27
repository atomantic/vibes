#!/usr/bin/env node
// Shared zero-dependency site builder for GitHub Pages (_site/).
// Copies the single manifest of deployable files and stamps _site/sw.js with
// the target commit SHA so every deploy rotates the offline cache key.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

const DEV_CACHE_LINE = "const CACHE = 'solistation-dev';";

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

  rmSync(resolvedOut, { recursive: true, force: true });
  mkdirSync(resolvedOut, { recursive: true });

  for (const entry of SITE_ENTRIES) {
    const srcPath = join(resolvedRoot, entry);
    try {
      statSync(srcPath);
    } catch {
      throw new Error(`Missing required site entry: ${entry}`);
    }
    cpSync(srcPath, join(resolvedOut, entry), { recursive: true });
  }

  const swPath = join(resolvedOut, 'sw.js');
  const swSrc = readFileSync(swPath, 'utf8');
  const matches = swSrc.split(DEV_CACHE_LINE).length - 1;
  if (matches !== 1) {
    throw new Error(`Expected exactly 1 occurrence of "${DEV_CACHE_LINE}" in sw.js, found ${matches}`);
  }
  const stampedLine = `const CACHE = '${cacheName}';`;
  const stampedSrc = swSrc.replace(DEV_CACHE_LINE, stampedLine);
  if (!stampedSrc.includes(stampedLine)) {
    throw new Error(`Failed to stamp "${stampedLine}" into ${swPath}`);
  }
  writeFileSync(swPath, stampedSrc, 'utf8');

  const syntax = spawnSync(process.execPath, ['--check', swPath], { encoding: 'utf8' });
  if (syntax.status !== 0) {
    throw new Error(`Syntax check failed for ${swPath}: ${syntax.stderr || syntax.stdout}`);
  }

  return { outDir: resolvedOut, shortSha, cacheName, entries: [...SITE_ENTRIES] };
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = buildSite(parseArgs(process.argv.slice(2)));
    console.log(`Built ${result.outDir} (${result.entries.length} entries, cache=${result.cacheName})`);
  } catch (err) {
    console.error(`build-site failed: ${err.message}`);
    process.exit(1);
  }
}
