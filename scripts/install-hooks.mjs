#!/usr/bin/env node
// Configures git core.hooksPath to .githooks with zero external dependencies.
// Exits cleanly (code 0) in CI or outside a git working tree.
// Preserves an existing different core.hooksPath or active executable hooks in
// Git's default hooks directory unless --force / -f is passed.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

function isTruthy(val) {
  return Boolean(val) && val !== '0' && val.toLowerCase() !== 'false';
}

function findActiveDefaultHooks(dirPath) {
  if (!existsSync(dirPath)) return [];
  let dirStat;
  try {
    dirStat = statSync(dirPath);
  } catch {
    return [];
  }
  if (!dirStat.isDirectory()) return [];

  const active = [];
  for (const name of readdirSync(dirPath)) {
    if (name.startsWith('.') || name.endsWith('.sample')) continue;
    const entryPath = join(dirPath, name);
    let st;
    try {
      st = statSync(entryPath);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    if (process.platform !== 'win32' && (st.mode & 0o111) === 0) continue;
    active.push(name);
  }
  return active.sort();
}

const args = new Set(process.argv.slice(2));
const force = args.has('--force') || args.has('-f');

if (isTruthy(process.env.CI) || isTruthy(process.env.GITHUB_ACTIONS)) {
  console.log('Skipping git hooks install in CI.');
  process.exit(0);
}

const top = spawnSync('git', ['rev-parse', '--show-toplevel'], {
  cwd: process.cwd(),
  encoding: 'utf8',
  env: { ...process.env, LC_ALL: 'C' },
});

if (top.error?.code === 'ENOENT') {
  console.log('git not found; skipping git hooks install.');
  process.exit(0);
}

if (top.error || top.status !== 0) {
  const stderr = top.stderr?.trim() || '';
  if (!top.error && /not a git repository|must be run in a work tree/i.test(stderr)) {
    console.log('Not inside a git repository; skipping git hooks install.');
    process.exit(0);
  }
  const detail = top.error?.message || stderr || `exit ${top.status}`;
  console.error(`Failed to inspect git repository: ${detail}`);
  process.exit(top.status || 1);
}

const repoRoot = top.stdout.trim();
const hooksDir = join(repoRoot, '.githooks');
if (!existsSync(hooksDir)) {
  console.log('No .githooks directory found; skipping git hooks install.');
  process.exit(0);
}

const existing = spawnSync('git', ['config', '--get', 'core.hooksPath'], {
  cwd: repoRoot,
  encoding: 'utf8',
});
if (existing.error || (existing.status !== 0 && existing.status !== 1)) {
  const detail =
    existing.error?.message || existing.stderr?.trim() || `exit ${existing.status}`;
  console.error(`Failed to read git core.hooksPath: ${detail}`);
  process.exit(existing.status || 1);
}
const existingPath = existing.status === 0 ? existing.stdout.trim() : '';
const alreadyConfigured =
  Boolean(existingPath) && resolve(repoRoot, existingPath) === resolve(hooksDir);

if (existingPath && !alreadyConfigured && !force) {
  console.warn(
    `Existing git core.hooksPath (${existingPath}) detected; leaving it unchanged.\n` +
      'Run `npm run hooks:install -- --force` to replace it with .githooks.'
  );
  process.exit(0);
}

if (!existingPath && !force) {
  const defaultHooks = spawnSync('git', ['rev-parse', '--git-path', 'hooks'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (defaultHooks.error || defaultHooks.status !== 0) {
    const detail =
      defaultHooks.error?.message ||
      defaultHooks.stderr?.trim() ||
      `exit ${defaultHooks.status}`;
    console.error(`Failed to resolve default git hooks directory: ${detail}`);
    process.exit(defaultHooks.status || 1);
  }
  const defaultHooksDir = resolve(repoRoot, defaultHooks.stdout.trim());
  if (defaultHooksDir !== resolve(hooksDir)) {
    const activeDefaultHooks = findActiveDefaultHooks(defaultHooksDir);
    if (activeDefaultHooks.length > 0) {
      console.warn(
        `Existing executable hook(s) found in ${defaultHooksDir} (${activeDefaultHooks.join(', ')}); leaving core.hooksPath unchanged.\n` +
          'Run `npm run hooks:install -- --force` to switch to .githooks.'
      );
      process.exit(0);
    }
  }
}

if (process.platform !== 'win32') {
  for (const name of readdirSync(hooksDir)) {
    if (name.startsWith('.')) continue;
    const hookPath = join(hooksDir, name);
    const st = statSync(hookPath);
    if (st.isFile()) {
      chmodSync(hookPath, (st.mode | 0o755) & 0o777);
    }
  }
}

if (alreadyConfigured) {
  console.log(`Git hooks already configured (core.hooksPath = ${existingPath}).`);
  process.exit(0);
}

const cfg = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], {
  cwd: repoRoot,
  stdio: 'inherit',
});

if (cfg.error) {
  console.error(`Failed to configure git hooks: ${cfg.error.message}`);
  process.exit(1);
}
if (cfg.status !== 0) {
  process.exit(cfg.status ?? 1);
}

console.log(
  existingPath
    ? `Replaced git core.hooksPath (${existingPath}) with .githooks.`
    : 'Installed git hooks (core.hooksPath = .githooks).'
);
